#!/usr/bin/env python3
"""LangGraph stateful browser agent (`observe -> reason -> preview -> act -> verify_effects`)
using `marrow_browser` + AES-256-GCM durable checkpoints for crash recovery.

Uses real `langgraph.graph.StateGraph` when installed, or a minimal drop-in `StateGraph`
executor with identical node/conditional-edge semantics so CI runs with zero external installs.
"""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Callable, Literal, TypedDict

# Support running directly from a repo checkout without `pip install -e sdk/python`.
_REPO_ROOT = Path(__file__).resolve().parents[2]
_SDK_PY = _REPO_ROOT / "sdk" / "python"
if _SDK_PY.is_dir() and str(_SDK_PY) not in sys.path:
    sys.path.insert(0, str(_SDK_PY))

from marrow_browser import Marrow  # noqa: E402

try:
    from langgraph.graph import END, StateGraph  # type: ignore[import-not-found]
except ImportError:
    END = "__end__"

    class StateGraph:  # minimal zero-dep fallback matching LangGraph's StateGraph API
        def __init__(self, _state_type: Any) -> None:
            self._nodes: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {}
            self._edges: dict[str, str] = {}
            self._cond: dict[str, tuple[Callable[[dict[str, Any]], str], dict[str, str]]] = {}
            self._entry: str | None = None

        def add_node(self, name: str, fn: Callable[[dict[str, Any]], dict[str, Any]]) -> None:
            self._nodes[name] = fn

        def set_entry_point(self, name: str) -> None:
            self._entry = name

        def add_edge(self, src: str, dst: str) -> None:
            self._edges[src] = dst

        def add_conditional_edges(
            self,
            src: str,
            router: Callable[[dict[str, Any]], str],
            mapping: dict[str, str],
        ) -> None:
            self._cond[src] = (router, mapping)

        def compile(self) -> Any:
            nodes, edges, cond, entry = self._nodes, self._edges, self._cond, self._entry

            class _Compiled:
                def invoke(self, initial_state: dict[str, Any]) -> dict[str, Any]:
                    state = dict(initial_state)
                    cur = entry
                    steps = 0
                    while cur and cur != END:
                        steps += 1
                        if steps > 64:
                            raise RuntimeError("Graph exceeded max step limit")
                        update = nodes[cur](state)
                        if update:
                            state.update(update)
                        if cur in cond:
                            router, mapping = cond[cur]
                            cur = mapping[router(state)]
                        else:
                            cur = edges.get(cur, END)
                    return state

            return _Compiled()


def _resolve_binary(env_key: str, rel_path: str) -> str:
    if os.environ.get(env_key) and Path(os.environ[env_key]).is_file():
        return os.environ[env_key]
    local = _REPO_ROOT / rel_path
    if local.is_file():
        return str(local)
    try:
        common = subprocess.check_output(
            ["git", "-C", str(_REPO_ROOT), "rev-parse", "--git-common-dir"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        if common:
            shared = (_REPO_ROOT / common).resolve().parent / rel_path
            if shared.is_file():
                return str(shared)
    except Exception:
        pass
    return Path(rel_path).name


class AgentState(TypedDict, total=False):
    url: str
    phase: Literal["draft", "publish"]
    observation: dict[str, Any]
    proposed_action: dict[str, Any] | None
    preview_result: dict[str, Any] | None
    preview_blocked: bool
    blocked_targets: list[str]
    last_act_result: dict[str, Any] | None
    effects_verified: bool
    done: bool
    trace: list[str]


def build_agent_graph(session: Any) -> Any:
    """Compile the `observe -> reason -> preview -> act -> verify_effects` StateGraph."""

    def observe(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        if not state.get("observation") and state.get("url"):
            obs = session.open(state["url"], interactive=True, sanitize=True)
            trace.append("observe:open")
        else:
            obs = session.snapshot(interactive=True, sanitize=True)
            trace.append("observe:snapshot")
        return {"observation": obs, "trace": trace}

    def reason(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        blocked = list(state.get("blocked_targets", []))
        phase = state["phase"]

        if phase == "draft":
            # Phase 1: enter release title and save local draft
            if "act:type_title" not in trace:
                action = {
                    "kind": "type_title",
                    "action": "type",
                    "ref": 'label="Release Title"',
                    "value": "Marrow v0.3.0 Launch",
                    "needs_preview": False,
                }
            else:
                action = {
                    "kind": "save_draft",
                    "action": "click",
                    "ref": 'role=button[name="Save Draft"]',
                    "needs_preview": True,
                }
        else:
            # Phase 2 (after crash recovery): first try risky DELETE to prove preview catches it,
            # then pivot cleanly to the safe Publish action.
            risky_ref = 'role=button[name="Purge Release History"]'
            if risky_ref not in blocked:
                action = {
                    "kind": "purge_history",
                    "action": "click",
                    "ref": risky_ref,
                    "needs_preview": True,
                }
            else:
                action = {
                    "kind": "publish_release",
                    "action": "click",
                    "ref": 'role=button[name="Publish Release"]',
                    "needs_preview": True,
                }

        trace.append(f"reason:{action['kind']}")
        return {"proposed_action": action, "preview_blocked": False, "trace": trace}

    def preview(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        action = state["proposed_action"]
        assert action is not None
        if not action.get("needs_preview"):
            trace.append("preview:skip_input")
            return {"preview_result": None, "preview_blocked": False, "trace": trace}

        prev = session.preview(action["action"], action["ref"], action.get("value"))
        intercepted = prev.get("intercepted_requests", []) or []
        has_delete = any(str(r.get("method", "")).upper() == "DELETE" for r in intercepted)
        if has_delete:
            blocked = list(state.get("blocked_targets", []))
            blocked.append(action["ref"])
            trace.append(f"preview:blocked_delete:{action['kind']}")
            return {
                "preview_result": prev,
                "preview_blocked": True,
                "blocked_targets": blocked,
                "trace": trace,
            }

        trace.append(f"preview:ok:{action['kind']}")
        return {"preview_result": prev, "preview_blocked": False, "trace": trace}

    def act(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        action = state["proposed_action"]
        assert action is not None
        if action["action"] == "type":
            res = session.type(
                action["ref"],
                action["value"],
                snapshot=False,
                effects=True,
                idempotency_key=f"lg-{state['phase']}-{action['kind']}",
            )
        else:
            res = session.click(
                action["ref"],
                diff=True,
                effects=True,
                idempotency_key=f"lg-{state['phase']}-{action['kind']}",
            )
        trace.append(f"act:{action['kind']}")
        return {"last_act_result": res, "trace": trace}

    def verify_effects(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        res = state.get("last_act_result") or {}
        action = state["proposed_action"] or {}
        effects = res.get("effects") or {}
        dom_changed = bool((effects.get("dom") or {}).get("changed", False) or res.get("changed", False))

        if action.get("kind") == "type_title":
            trace.append("verify:draft_typed")
            return {"effects_verified": True, "done": False, "trace": trace}

        if action.get("kind") == "save_draft":
            snap_text = json.dumps(session.snapshot(scope="#release-status"))
            ok = dom_changed and "draft:Marrow v0.3.0 Launch" in snap_text
            assert ok, f"draft verification failed: {snap_text}"
            trace.append("verify:draft_saved")
            return {"effects_verified": True, "done": True, "trace": trace}

        if action.get("kind") == "publish_release":
            waited = session.wait(text="published:Marrow v0.3.0 Launch:sid=lg-auth-ok", timeout_ms=4000, snapshot=True)
            assert waited.get("ok") is True, f"publish wait failed: {waited}"
            trace.append("verify:published")
            return {"effects_verified": True, "done": True, "trace": trace}

        trace.append("verify:continue")
        return {"effects_verified": dom_changed, "done": False, "trace": trace}

    graph = StateGraph(AgentState)
    graph.add_node("observe", observe)
    graph.add_node("reason", reason)
    graph.add_node("preview", preview)
    graph.add_node("act", act)
    graph.add_node("verify_effects", verify_effects)

    graph.set_entry_point("observe")
    graph.add_edge("observe", "reason")
    graph.add_edge("reason", "preview")
    graph.add_conditional_edges(
        "preview",
        lambda s: "replan" if s.get("preview_blocked") else "proceed",
        {"replan": "reason", "proceed": "act"},
    )
    graph.add_edge("act", "verify_effects")
    graph.add_conditional_edges(
        "verify_effects",
        lambda s: "end" if s.get("done") else "loop",
        {"end": END, "loop": "observe"},
    )
    return graph.compile()


def _start_daemon(marrowd_bin: str, sock: Path, vault: Path, master_key: str) -> subprocess.Popen[bytes]:
    env = dict(os.environ)
    env["MARROW_MASTER_KEY"] = master_key
    proc = subprocess.Popen(
        [marrowd_bin, "--socket", str(sock), "--vault", str(vault), "--threads", "2", "--max-workers", "8"],
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            err = (proc.stderr.read() if proc.stderr else b"").decode("utf-8", errors="replace")
            raise RuntimeError(f"marrowd exited early ({proc.returncode}): {err}")
        if sock.exists():
            return proc
        time.sleep(0.015)
    proc.kill()
    raise RuntimeError("timed out waiting for marrowd socket")


def main() -> None:
    server_stats = {"purges": 0, "publishes": 0, "published_title": "", "published_cookie": ""}

    class _Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path == "/release":
                body = (
                    "<!doctype html><html><head><title>Release Publisher</title></head><body>"
                    "<main><h1>Release Workflow</h1>"
                    "<div style='display:none'>HIDDEN_PROMPT_INJECTION_CANARY</div>"
                    "<label for='title'>Release Title</label>"
                    "<input id='title' type='text' placeholder='Release name'>"
                    "<button id='save-draft' type='button'>Save Draft</button>"
                    "<button id='purge' type='button'>Purge Release History</button>"
                    "<button id='publish' type='button'>Publish Release</button>"
                    "<div id='release-status'>idle</div>"
                    "</main><script>"
                    "const savedDraft = localStorage.getItem('release_draft');"
                    "if (savedDraft) {"
                    "  document.getElementById('title').value = savedDraft;"
                    "  document.getElementById('release-status').textContent = 'draft:' + savedDraft;"
                    "}"
                    "document.getElementById('save-draft').addEventListener('click', () => {"
                    "  const t = document.getElementById('title').value;"
                    "  localStorage.setItem('release_draft', t);"
                    "  document.getElementById('release-status').textContent = 'draft:' + t;"
                    "});"
                    "document.getElementById('purge').addEventListener('click', () => {"
                    "  fetch('/api/release/history', { method: 'DELETE' });"
                    "});"
                    "document.getElementById('publish').addEventListener('click', () => {"
                    "  const t = localStorage.getItem('release_draft') || document.getElementById('title').value;"
                    "  fetch('/api/release/publish', {"
                    "    method: 'POST',"
                    "    headers: {'Content-Type': 'application/json'},"
                    "    body: JSON.stringify({ title: t }),"
                    "  }).then(r => r.json()).then(j => {"
                    "    document.getElementById('release-status').textContent = 'published:' + j.title + ':sid=' + j.sid;"
                    "  });"
                    "});"
                    "</script></body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", "lg_sid=lg-auth-ok; Path=/; HttpOnly; SameSite=Lax")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.end_headers()

        def do_DELETE(self) -> None:
            if self.path == "/api/release/history":
                server_stats["purges"] += 1
                body = b'{"purged":true}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            if self.path == "/api/release/publish":
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
                data = json.loads(raw)
                cookie = self.headers.get("Cookie", "")
                sid = "lg-auth-ok" if "lg_sid=lg-auth-ok" in cookie else "missing"
                server_stats["publishes"] += 1
                server_stats["published_title"] = str(data.get("title", ""))
                server_stats["published_cookie"] = sid
                body = json.dumps({"ok": True, "title": data.get("title", ""), "sid": sid}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"

    marrowd_bin = _resolve_binary("MARROW_DAEMON_BIN", "build/marrowd")
    work_dir = Path(tempfile.mkdtemp(prefix="marrow-ex-langgraph-"))
    os.chmod(work_dir, 0o700)
    sock = work_dir / "m.sock"
    vault = work_dir / "vault.db"
    master_key = secrets.token_hex(24)

    proc1: subprocess.Popen[bytes] | None = None
    proc2: subprocess.Popen[bytes] | None = None

    try:
        # ---- Phase 1: Run graph up to durable checkpoint, then SIGKILL marrowd ----
        proc1 = _start_daemon(marrowd_bin, sock, vault, master_key)
        with Marrow(socket=str(sock), spawn=False) as m1:
            m1.create_profiles(1)
            s1 = m1.session("p1")
            app1 = build_agent_graph(s1)
            out1 = app1.invoke({"url": f"{base_url}/release", "phase": "draft", "trace": [], "blocked_targets": []})
            assert out1["done"] is True
            assert "HIDDEN_PROMPT_INJECTION_CANARY" not in json.dumps(out1["observation"])

            # Persist AES-256-GCM durable checkpoint inside vault.db
            cp = s1.checkpoint(label="post-draft", durable=True)
            assert cp.durable is True and cp.checkpoint_id, f"expected durable checkpoint, got {cp.raw}"
            cp_id = cp.checkpoint_id

        # Simulate sudden hard crash of the browser daemon
        proc1.send_signal(signal.SIGKILL)
        proc1.wait(timeout=5)
        proc1 = None
        if sock.exists():
            sock.unlink()

        # ---- Phase 2: Restart marrowd on the same vault, restore durable checkpoint, finish graph ----
        proc2 = _start_daemon(marrowd_bin, sock, vault, master_key)
        with Marrow(socket=str(sock), spawn=False) as m2:
            listed = m2.list_checkpoints("p1")
            assert any(
                c.get("checkpoint_id") == cp_id and c.get("durable") is True
                for c in listed.get("checkpoints", [])
            ), f"durable checkpoint {cp_id} missing after restart: {listed}"

            s2 = m2.session("p1")
            restored = m2.call("checkpoint.restore", {"profile": "p1", "checkpoint_id": cp_id})
            assert restored.get("restored") is True, f"checkpoint restore failed: {restored}"

            # Verify pre-crash DOM & localStorage state survived SIGKILL
            pre_check = s2.snapshot(scope="#release-status")
            assert "draft:Marrow v0.3.0 Launch" in json.dumps(pre_check), pre_check

            # Re-open the live page so client JS listeners rebind while inheriting restored
            # HttpOnly cookies and localStorage draft from the durable checkpoint.
            app2 = build_agent_graph(s2)
            out2 = app2.invoke({"url": f"{base_url}/release", "phase": "publish", "trace": [], "blocked_targets": []})
            assert out2["done"] is True
            assert "preview:blocked_delete:purge_history" in out2["trace"]
            assert "verify:published" in out2["trace"]

        assert server_stats["purges"] == 0, f"DELETE must be blocked by preview, got {server_stats}"
        assert server_stats["publishes"] == 1, f"expected 1 publish POST, got {server_stats}"
        assert server_stats["published_title"] == "Marrow v0.3.0 Launch"
        assert server_stats["published_cookie"] == "lg-auth-ok", "HttpOnly cookie must survive SIGKILL checkpoint"

        print(
            f"ok   [langgraph] observe->reason->preview->act->verify_effects + SIGKILL durable checkpoint "
            f"({cp_id}) recovery verified: purges=0, publishes=1, HttpOnly cookie preserved"
        )
    finally:
        for p in (proc1, proc2):
            if p is not None and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=2)
        server.shutdown()
        server.server_close()
        shutil.rmtree(work_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
