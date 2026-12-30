"""End-to-end verification suite for `marrow-browser` (sync + async) against live & managed marrowd."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

SDK_PY_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SDK_PY_ROOT.parent.parent
if str(SDK_PY_ROOT) not in sys.path:
    sys.path.insert(0, str(SDK_PY_ROOT))

from marrow_browser import AsyncMarrow, ErrorCode, Marrow, MarrowError, TOOL_PROFILES  # noqa: E402

DAEMON_BIN = os.environ.get("MARROW_DAEMON_BIN") or str(REPO_ROOT / "build" / "marrowd")
CLI_BIN = os.environ.get("MARROW_BIN") or str(REPO_ROOT / "build" / "marrow")
REQUIRE_PHASE6 = os.environ.get("MARROW_SDK_REQUIRE_PHASE6") != "0"

passed = 0
failed = 0
skipped = 0


def check(name: str, got: Any, want: Any) -> None:
    global passed, failed
    if got == want:
        passed += 1
        print(f"ok   [py] {name}")
    else:
        failed += 1
        print(f"FAIL [py] {name}\n  want: {want!r}\n  got:  {got!r}", file=sys.stderr)


def skip(name: str, reason: str) -> None:
    global skipped
    skipped += 1
    print(f"skip [py] {name} ({reason})")


def pid_alive(pid: int | None) -> bool:
    if not pid:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


APP_HTML = """<!doctype html>
<html>
<head><title>Py SDK App</title></head>
<body>
  <header><nav><a href="/nav">Nav Chrome</a></nav></header>
  <main>
    <h1>Marrow Python Workbench</h1>
    <div style="display:none">PROMPT_INJECT_PY_HIDDEN_SECRET</div>
    <p id="status">ready</p>
    <p id="timerOut">waiting</p>
    <form id="orderForm" action="/api/mutate" method="post">
      <label for="emailIn">Email</label>
      <input id="emailIn" type="email" value="">
      <label for="planSel">Plan</label>
      <select id="planSel">
        <option value="starter">Starter</option>
        <option value="pro">Pro</option>
      </select>
      <button id="submitBtn" type="submit">Place Order</button>
    </form>
    <button id="updateBtn" type="button" onclick="doUpdate()">Update Note</button>
    <button id="postBtn" type="button" onclick="doPost()">Send Mutation</button>
    <button id="timerBtn" type="button" onclick="armTimer()">Arm Timer</button>
  </main>
  <script>
    console.log('py-sdk-booted');
    window.clicks = 0;
    window.doUpdate = () => {
      window.clicks += 1;
      const email = document.getElementById('emailIn').value;
      const plan = document.getElementById('planSel').value;
      document.getElementById('status').textContent = 'updated:' + window.clicks + ':' + email + ':' + plan;
    };
    window.doPost = () => {
      fetch('/api/mutate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from: 'py-btn', clicks: window.clicks }),
      });
    };
    window.armTimer = () => {
      setTimeout(() => {
        document.getElementById('timerOut').textContent = 'py-timer-ready';
      }, 140);
    };
  </script>
</body>
</html>"""


class _State:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.posts = 0
        self.hang_aborted = 0
        self.stop_hangs = threading.Event()


def _start_http_server(state: _State) -> tuple[ThreadingHTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            u = urlparse(self.path)
            qs = parse_qs(u.query)
            if u.path == "/app":
                body = APP_HTML.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", "sid=py_sdk_secret_cookie_888; Path=/; HttpOnly")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if u.path == "/page":
                idx = qs.get("i", ["0"])[0]
                body = f"<!doctype html><html><head><title>PyPage-{idx}</title></head><body><h1>Item {idx}</h1></body></html>".encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if u.path == "/delay":
                ms = min(int(qs.get("ms", ["150"])[0]), 2000)
                tag = qs.get("tag", ["d"])[0]
                time.sleep(ms / 1000.0)
                body = f"<!doctype html><html><head><title>Delay-{tag}</title></head><body><p>{tag}</p></body></html>".encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if u.path == "/hang":
                self.connection.settimeout(0.05)
                deadline = time.monotonic() + 10.0
                while time.monotonic() < deadline and not state.stop_hangs.is_set():
                    try:
                        data = self.connection.recv(1)
                        if data == b"":
                            with state.lock:
                                state.hang_aborted += 1
                            return
                    except TimeoutError:
                        continue
                    except OSError:
                        with state.lock:
                            state.hang_aborted += 1
                        return
                return
            if u.path == "/api/echo":
                ck = self.headers.get("Cookie", "")
                payload = json.dumps(
                    {
                        "ok": True,
                        "method": "GET",
                        "hasCookie": "sid=py_sdk_secret_cookie_888" in ck,
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            _ = self.rfile.read(length) if length > 0 else b""
            with state.lock:
                state.posts += 1
                posts = state.posts
            payload = json.dumps({"mutated": True, "posts": posts}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_DELETE(self) -> None:
            payload = json.dumps({"deleted": True}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


def test_lazy_import_and_managed_spawn() -> None:
    code = f"""
import asyncio, json, os, stat, sys
sys.path.insert(0, {str(SDK_PY_ROOT)!r})
from marrow_browser import Marrow, AsyncMarrow

# Sync lazy check
m = Marrow(spawn=True, marrowd_bin={DAEMON_BIN!r}, marrow_bin={CLI_BIN!r}, threads=2, max_workers=8, settle_ms=150)
sync_before = (m.connected, m.managed, m.managed_pid, m.managed_dir, m.socket_connect_count)
st = m.stats()
pid = m.managed_pid
mdir = m.managed_dir
mode = oct(stat.S_IMODE(os.stat(mdir).st_mode)) if mdir else None
sync_during = (m.connected, m.managed, bool(pid and pid > 0), mode, m.socket_connect_count, st["max_workers"] == 8)
m.close()
alive_sync = False
try:
    os.kill(pid, 0)
    alive_sync = True
except OSError:
    pass
sync_after = (alive_sync, os.path.exists(mdir) if mdir else False, m.connected)

# Async lazy check
async def run_async():
    am = AsyncMarrow(spawn=True, marrowd_bin={DAEMON_BIN!r}, marrow_bin={CLI_BIN!r}, threads=2, max_workers=8, settle_ms=150)
    before = (am.connected, am.managed, am.managed_pid, am.managed_dir, am.socket_connect_count)
    ast = await am.stats()
    apid = am.managed_pid
    adir = am.managed_dir
    amode = oct(stat.S_IMODE(os.stat(adir).st_mode)) if adir else None
    during = (am.connected, am.managed, bool(apid and apid > 0), amode, am.socket_connect_count, ast["max_workers"] == 8)
    await am.close()
    alive_async = False
    try:
        os.kill(apid, 0)
        alive_async = True
    except OSError:
        pass
    after = (alive_async, os.path.exists(adir) if adir else False, am.connected)
    return before, during, after

async_before, async_during, async_after = asyncio.run(run_async())
print(json.dumps({{
    "sync_before": list(sync_before),
    "sync_during": list(sync_during),
    "sync_after": list(sync_after),
    "async_before": list(async_before),
    "async_during": list(async_during),
    "async_after": list(async_after),
}}))
"""
    env = dict(os.environ)
    env.pop("MARROW_SOCKET", None)
    cp = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=30, env=env)
    check("lazy subprocess exits 0", (cp.returncode, cp.stderr.strip()), (0, ""))
    res = json.loads(cp.stdout.strip())
    check("sync zero-process lazy construct", res["sync_before"], [False, False, None, None, 0])
    check("sync managed auto-spawn 0700 dir", res["sync_during"], [True, True, True, "0o700", 1, True])
    check("sync close() tears down process and dir", res["sync_after"], [False, False, False])
    check("async zero-process lazy construct", res["async_before"], [False, False, None, None, 0])
    check("async managed auto-spawn 0700 dir", res["async_during"], [True, True, True, "0o700", 1, True])
    check("async close() tears down process and dir", res["async_after"], [False, False, False])


def test_sync_client(sock: str, site: str, state: _State) -> None:
    with Marrow(socket=sock, spawn=False, marrow_bin=CLI_BIN) as m:
        cr = m.create_profiles(16)
        check("sync create_profiles(16)", cr["count"], 16)

        # Multi-threaded concurrency over 1 persistent Unix socket
        def _open_one(idx: int) -> str:
            r = m.session(f"p{idx}").open(f"{site}/page?i={idx}")
            return str(r.get("title"))

        with ThreadPoolExecutor(max_workers=16) as pool:
            titles = list(pool.map(_open_one, range(1, 17)))
        check(
            "sync 16-thread ThreadPoolExecutor shares 1 persistent socket",
            (titles == [f"PyPage-{i}" for i in range(1, 17)], m.socket_connect_count),
            (True, 1),
        )

        s1 = m.session("p1")
        page_i = s1.open(f"{site}/app", interactive=True, sanitize=True)
        check(
            "sync open(interactive=True, sanitize=True) returns @eN refs without hidden injection",
            ("@e" in json.dumps(page_i), "PROMPT_INJECT_PY_HIDDEN_SECRET" in json.dumps(page_i)),
            (True, False),
        )
        page = s1.open(f"{site}/app", format="markdown", main_only=True, sanitize=True, untrusted_boundaries=True)
        check(
            "sync open markdown + sanitize strips hidden injection",
            (
                page.get("title"),
                "Marrow Python Workbench" in page.get("markdown", ""),
                "PROMPT_INJECT_PY_HIDDEN_SECRET" in page.get("markdown", ""),
            ),
            ("Py SDK App", True, False),
        )

        snap_md = s1.snapshot(format="markdown", sanitize=True)
        check(
            "sync snapshot(format='markdown', sanitize=True)",
            ("Marrow Python Workbench" in snap_md.get("markdown", ""), "PROMPT_INJECT_PY_HIDDEN_SECRET" in snap_md.get("markdown", "")),
            (True, False),
        )

        # act + semantic locators + diff + idempotency
        s1.type('label="Email"', "grace@example.com", snapshot=False)
        s1.select("#planSel", "pro", snapshot=False)
        act_res = s1.click('role=button[name="Update Note"]', diff=True, idempotency_key="py-sync-click-1")
        check(
            "sync act semantic locator + diff",
            (s1.eval("document.getElementById('status').textContent")["value"], bool(act_res)),
            ("updated:1:grace@example.com:pro", True),
        )
        dedup_res = s1.click('role=button[name="Update Note"]', diff=True, idempotency_key="py-sync-click-1")
        check("sync idempotency_key deduplicates retry", (dedup_res.get("deduplicated"), s1.eval("window.clicks")["value"]), (True, 1))

        idem_err: MarrowError | None = None
        try:
            s1.click("#timerBtn", idempotency_key="py-sync-click-1")
        except MarrowError as err:
            idem_err = err
        check("sync mismatched idempotency_key raises MarrowError(-32009)", (idem_err is not None, idem_err.code if idem_err else 0, idem_err.is_idempotency_conflict if idem_err else False), (True, ErrorCode.IDEMPOTENCY_CONFLICT, True))

        # preview: 0 server POSTs!
        posts_before = state.posts
        prev1 = s1.preview("click", "#postBtn")
        prev2 = s1.preview("submit", "#orderForm")
        check("sync preview() sends 0 server POSTs", (prev1.get("dry_run"), prev1.get("ok"), prev2.get("dry_run"), state.posts - posts_before), (True, True, True, 0))

        # wait, fetch, console
        s1.click("#timerBtn", snapshot=False)
        w = s1.wait(text="py-timer-ready", timeout_ms=3000)
        check("sync wait() resolves cooperatively", w.get("ok"), True)

        f = s1.fetch("GET", f"{site}/api/echo")
        echo = json.loads(f.get("body", "{}"))
        check("sync fetch() carries HttpOnly cookie", (f.get("status"), echo.get("ok"), echo.get("hasCookie")), (200, True, True))

        con = s1.console()
        check("sync console() returns log lines", "py-sdk-booted" in con.get("lines", []), True)

        # checkpoint / restore / fork (readonly -32015) / promote / discard / delete
        cp = s1.checkpoint(label="py-cp-1")
        s1.eval("window.clicks = 777")
        rest = cp.restore()
        check("sync checkpoint restore", (rest.get("restored"), s1.eval("window.clicks")["value"]), (True, 1))

        fk = cp.fork(policy="readonly")
        posts_fk = state.posts
        spec_err: MarrowError | None = None
        try:
            m.session(fk["profile"]).fetch("POST", f"{site}/api/mutate", json={"x": 1})
        except MarrowError as err:
            spec_err = err
        check(
            "sync speculative readonly blocks POST (-32015) with 0 server hits",
            (spec_err is not None, spec_err.code if spec_err else 0, spec_err.is_speculative_blocked if spec_err else False, state.posts - posts_fk),
            (True, ErrorCode.SPECULATIVE_BLOCKED, True, 0),
        )
        check("sync discard_branch", m.discard_branch(fk["profile"]).get("discarded"), True)

        fk2 = cp.fork(policy="readonly")
        m.session(fk2["profile"]).eval("document.getElementById('status').textContent = 'py-promoted'")
        prom = m.promote_branch(fk2["profile"])
        check(
            "sync promote_branch merges winning branch into parent",
            (prom.get("promoted"), s1.eval("document.getElementById('status').textContent")["value"]),
            (True, "py-promoted"),
        )
        check("sync checkpoint delete", cp.delete().get("deleted"), True)

        ev = m.session("p5").evict()
        check("sync evict()", isinstance(ev.get("evicted"), bool), True)

        # policy
        s1.policy_set({"deny_methods": ["DELETE"]})
        pol_err: MarrowError | None = None
        try:
            s1.fetch("DELETE", f"{site}/api/echo")
        except MarrowError as err:
            pol_err = err
        check("sync policy_set blocks DELETE (-32016)", (pol_err is not None, pol_err.is_policy_blocked if pol_err else False), (True, True))
        s1.policy_clear()

        # batch (64 commands) + ordered depends_on
        cmds = [
            {"id": f"sb-{i}", "method": "fetch", "params": {"profile": f"p{((i - 1) % 16) + 1}", "method": "GET", "url": f"{site}/page?i={i}"}}
            for i in range(1, 65)
        ]
        bres = m.batch(cmds, max_inflight=16)
        check(
            "sync batch(64 commands) succeeds over 1 socket",
            (len(bres), all(r["ok"] and r["status"] == "ok" and r["result"]["status"] == 200 for r in bres), m.socket_connect_count),
            (64, True, 1),
        )

        ord_res = list(
            m.batch_stream(
                [
                    {"id": "s1", "method": "open", "params": {"profile": "p2", "url": f"{site}/delay?ms=160&tag=s1", "snapshot": False}},
                    {"id": "s2", "method": "open", "params": {"profile": "p3", "url": f"{site}/page?i=2", "snapshot": False}},
                    {"id": "bad", "method": "open", "params": {"profile": "p99999", "url": f"{site}/page?i=3"}},
                    {"id": "dep", "method": "stats", "params": {}, "depends_on": ["bad"]},
                ],
                max_inflight=4,
                ordered=True,
            )
        )
        check(
            "sync batch_stream(ordered + depends_on)",
            [(r["id"], r["status"]) for r in ord_res],
            [("s1", "ok"), ("s2", "ok"), ("bad", "error"), ("dep", "skipped")],
        )

        stop_res = m.batch(
            [
                {"id": "e1", "method": "open", "params": {"profile": "p99999", "url": f"{site}/page?i=0"}},
                {"id": "after", "method": "stats", "params": {}},
            ],
            max_inflight=1,
            ordered=True,
            stop_on_error=True,
        )
        check(
            "sync batch(stop_on_error=True) skips queued commands",
            [(r["id"], r["status"]) for r in stop_res],
            [("e1", "error"), ("after", "skipped")],
        )

        secret_m = Marrow(master_key="py-secret-never-leak-key-999", spawn=False)
        check("sync Marrow repr never leaks master_key", "py-secret-never-leak-key-999" in repr(secret_m), False)
        secret_m.close()

        # sync timeout cancel
        hangs_before = state.hang_aborted
        t_err: MarrowError | None = None
        try:
            m.session("p4").open(f"{site}/hang", timeout_ms=100)
        except MarrowError as err:
            t_err = err
        for _ in range(30):
            if state.hang_aborted > hangs_before:
                break
            time.sleep(0.02)
        check(
            "sync timeout_ms sends cancel RPC and aborts /hang",
            (t_err is not None, t_err.is_cancelled if t_err else False, state.hang_aborted > hangs_before),
            (True, True, True),
        )

        # OpenAI / Anthropic tool adapters + execute_tool
        oa_core = m.as_openai_tools(profile="core", default_profile="p1")
        an_core = m.as_anthropic_tools(profile="core", default_profile="p1")
        oa_full = m.as_openai_tools(profile="full")
        check(
            "sync as_openai_tools + as_anthropic_tools counts",
            (len(oa_core), len(an_core), len(oa_full)),
            (5, 5, len(TOOL_PROFILES["full"])),
        )
        ex1 = m.execute_tool("snapshot", {"format": "markdown"}, default_profile="p1")
        ex2 = m.execute_tool("act", json.dumps({"action": "eval", "ref": "3 * 14"}), default_profile="p1")
        check("sync execute_tool() live RPCs", (isinstance(ex1.get("markdown"), str), ex2.get("value")), (True, 42))

        # Sync Phase-6 cross-feature checks (doctor, lease fencing, 1-to-6 fan-out + discard_all)
        sdoc = m.doctor()
        check(
            "sync doctor() returns structured diagnostics with live daemon",
            (isinstance(sdoc.get("ok"), bool), sdoc.get("version"), sdoc.get("socket", {}).get("daemon_reachable")),
            (True, "0.6.1", True),
        )
        with m.acquire_lease(pool="py-sync-pool", profile="p9", owner="py-sync-1", ttl_ms=15000) as sleased:
            sfence: MarrowError | None = None
            try:
                m.session("p9").open(f"{site}/page?i=fenced", snapshot=False)
            except MarrowError as err:
                sfence = err
            check(
                "sync lease fencing rejects unleased access (-32018)",
                (sfence is not None, sfence.is_profile_leased if sfence else False),
                (True, True),
            )
            sleased.open(f"{site}/page?i=sync-leased", snapshot=False)
            sleased.renew(ttl_ms=20000)
        check("sync lease context manager released", sleased.released, True)

        scp_fan = s1.checkpoint(label="py-sync-fan")
        sfan = scp_fan.fork(count=6, policy="readonly")
        check("sync fork(count=6, policy='readonly') fans out 6 branches", len(sfan.get("branches", [])), 6)
        sdisc = m.discard_all_branches("p1")
        check("sync discard_all_branches clears all 6 branches", (bool(sdisc.get("ok")), sdisc.get("discarded")), (True, 6))
        scp_fan.delete()

        check("sync total socket connects == 1", m.socket_connect_count, 1)


async def test_async_client(sock: str, site: str, state: _State) -> None:
    async with AsyncMarrow(socket=sock, spawn=False, marrow_bin=CLI_BIN) as m:
        # 16 parallel asyncio.gather sessions over 1 persistent Unix socket!
        pages = await asyncio.gather(
            *(m.session(f"p{i}").open(f"{site}/page?i={i}") for i in range(1, 17))
        )
        check(
            "async asyncio.gather across 16 parallel sessions shares 1 persistent socket",
            (len(pages), all(p.get("title") == f"PyPage-{i}" for i, p in enumerate(pages, start=1)), m.socket_connect_count),
            (16, True, 1),
        )

        s1 = m.session("p1")
        await s1.open(f"{site}/app", format="markdown", main_only=True, sanitize=True)
        snap = await s1.snapshot(format="markdown", sanitize=True)
        check(
            "async snapshot(format='markdown', sanitize=True)",
            ("Marrow Python Workbench" in snap.get("markdown", ""), "PROMPT_INJECT_PY_HIDDEN_SECRET" in snap.get("markdown", "")),
            (True, False),
        )

        # act + preview (0 server POSTs!)
        await s1.type('label="Email"', "alan@example.com", snapshot=False)
        await s1.click('role=button[name="Update Note"]', snapshot=False)
        check("async act semantic locator updates DOM", (await s1.eval("document.getElementById('status').textContent"))["value"], "updated:1:alan@example.com:starter")

        posts_before = state.posts
        prev = await s1.preview("click", "#postBtn")
        check("async preview() sends 0 server POSTs", (prev.get("dry_run"), prev.get("ok"), state.posts - posts_before), (True, True, 0))

        # wait + fetch + checkpoint/fork/discard
        await s1.click("#timerBtn", snapshot=False)
        w = await s1.wait(text="py-timer-ready", timeout_ms=3000)
        check("async wait() resolves cooperatively", w.get("ok"), True)

        f = await s1.fetch("GET", f"{site}/api/echo")
        check("async fetch() carries HttpOnly cookie", (f.get("status"), json.loads(f.get("body", "{}")).get("hasCookie")), (200, True))

        cp = await s1.checkpoint(label="async-cp")
        fk = await cp.fork(policy="readonly")
        posts_fk = state.posts
        fk_err: MarrowError | None = None
        try:
            await m.session(fk["profile"]).fetch("POST", f"{site}/api/mutate", json={"z": 1})
        except MarrowError as err:
            fk_err = err
        check("async speculative readonly blocks POST (-32015)", (fk_err is not None, fk_err.is_speculative_blocked if fk_err else False, state.posts - posts_fk), (True, True, 0))
        await m.discard_branch(fk["profile"])
        await cp.delete()

        # batch (64 commands) + ordered batch_stream
        cmds = [
            {"id": f"ab-{i}", "method": "fetch", "params": {"profile": f"p{((i - 1) % 16) + 1}", "method": "GET", "url": f"{site}/page?i={i}"}}
            for i in range(1, 65)
        ]
        bres = await m.batch(cmds, max_inflight=16)
        check(
            "async batch(64 commands) succeeds over 1 socket",
            (len(bres), all(r["ok"] and r["status"] == "ok" and r["result"]["status"] == 200 for r in bres), m.socket_connect_count),
            (64, True, 1),
        )

        # asyncio.Task cancellation -> sends cancel RPC and aborts /hang!
        hangs_before = state.hang_aborted
        task = asyncio.create_task(m.session("p7").open(f"{site}/hang"))
        await asyncio.sleep(0.08)
        task.cancel()
        cancelled_ok = False
        try:
            await task
        except asyncio.CancelledError:
            cancelled_ok = True
        for _ in range(30):
            if state.hang_aborted > hangs_before:
                break
            await asyncio.sleep(0.02)
        check("async task.cancel() sends daemon cancel RPC and aborts /hang", (cancelled_ok, state.hang_aborted > hangs_before), (True, True))

        # OpenAI + Anthropic tools + async execute_tool
        oa = m.as_openai_tools(profile="core", default_profile="p1")
        an = m.as_anthropic_tools(profile="core", default_profile="p1")
        ex = await m.execute_tool("snapshot", {"format": "markdown"}, default_profile="p1")
        check("async as_openai_tools + as_anthropic_tools + execute_tool", (len(oa), len(an), isinstance(ex.get("markdown"), str)), (5, 5, True))

        # Unconditional Phase-6 Cross-Feature Checks (doctor, leases/fencing, 1-to-N fan-out, durable checkpoint + durable idempotency across restart)
        doc = await m.doctor()
        check(
            "async doctor() returns structured diagnostics with live daemon",
            (isinstance(doc.get("ok"), bool), doc.get("version"), doc.get("socket", {}).get("daemon_reachable")),
            (True, "0.6.1", True),
        )

        async with await m.acquire_lease(pool="py-pool", profile="p8", owner="py-agent-1", ttl_ms=15000) as leased:
            fence_err: MarrowError | None = None
            try:
                await m.session("p8").open(f"{site}/page?i=fenced", snapshot=False)
            except MarrowError as err:
                fence_err = err
            check(
                "async lease fencing rejects unleased access (-32018)",
                (fence_err is not None, fence_err.is_profile_leased if fence_err else False),
                (True, True),
            )
            await leased.open(f"{site}/page?i=ok", snapshot=False)
            await leased.renew(ttl_ms=20000)
            leases = await m.list_leases(pool="py-pool")
            check("async list_leases hides lease_token", (leased.lease_token or "") not in json.dumps(leases), True)
        check("async lease context manager released", leased.released, True)

        cp_fan = await s1.checkpoint(label="py-fan-base")
        fan_res = await cp_fan.fork(count=6, policy="readonly")
        check("async fork(count=6, policy='readonly') fans out 6 branches", len(fan_res.get("branches", [])), 6)
        disc_all = await m.discard_all_branches("p1")
        check("async discard_all_branches clears all 6 branches", (bool(disc_all.get("ok")), disc_all.get("discarded")), (True, 6))
        await cp_fan.delete()

        # Durable checkpoint + durable idempotency across daemon restart on same encrypted vault
        dur_dir = tempfile.mkdtemp(prefix="marrow-py-dur-")
        os.chmod(dur_dir, 0o700)
        dur_vault = os.path.join(dur_dir, "dur.db")
        dur_key = "py-sdk-durable-restart-key-12345"
        posts_before_dur = state.posts
        try:
            async with AsyncMarrow(
                spawn=True,
                vault=dur_vault,
                master_key=dur_key,
                marrowd_bin=DAEMON_BIN,
                marrow_bin=CLI_BIN,
                threads=2,
                max_workers=8,
                settle_ms=150,
            ) as dm1:
                await dm1.create_profiles(1)
                ds1 = dm1.session("p1")
                await ds1.open(f"{site}/app", snapshot=False)
                await ds1.type('label="Email"', "durable-py@example.com", snapshot=False)
                cp_dur = await ds1.checkpoint(label="py-durable", durable=True)
                dur_cp_id = cp_dur.checkpoint_id
                check("async checkpoint(durable=True) persists durable checkpoint", (cp_dur.durable, dur_cp_id.startswith("dcp_")), (True, True))
                p1_res = await ds1.fetch("POST", f"{site}/api/mutate", json={"durable": "py"}, idempotency_key="py-dur-idem-1")
                check("async initial durable idempotent POST executes once", (p1_res.get("status"), state.posts - posts_before_dur), (200, 1))

            async with AsyncMarrow(
                spawn=True,
                vault=dur_vault,
                master_key=dur_key,
                marrowd_bin=DAEMON_BIN,
                marrow_bin=CLI_BIN,
                threads=2,
                max_workers=8,
                settle_ms=150,
            ) as dm2:
                ds2 = dm2.session("p1")
                cps = await ds2.checkpoints()
                found_dur = next((c for c in cps.get("checkpoints", []) if c.get("checkpoint_id") == dur_cp_id), None)
                rest_dur = await dm2.call("checkpoint.restore", {"profile": "p1", "checkpoint_id": dur_cp_id})
                email_val = (await ds2.eval("document.getElementById('emailIn').value")).get("value")
                check(
                    "async durable checkpoint survives daemon restart & restores form state",
                    (bool(found_dur and found_dur.get("durable") is True), rest_dur.get("restored"), rest_dur.get("durable"), email_val),
                    (True, True, True, "durable-py@example.com"),
                )
                retry_res = await ds2.fetch("POST", f"{site}/api/mutate", json={"durable": "py"}, idempotency_key="py-dur-idem-1")
                dur_conflict: MarrowError | None = None
                try:
                    await ds2.fetch("POST", f"{site}/api/mutate", json={"durable": "DIFFERENT"}, idempotency_key="py-dur-idem-1")
                except MarrowError as err:
                    dur_conflict = err
                check(
                    "async durable idempotency survives restart (deduplicated:True, 0 dup POSTs, -32009 mismatch)",
                    (
                        retry_res.get("deduplicated"),
                        state.posts - posts_before_dur,
                        dur_conflict is not None,
                        dur_conflict.code if dur_conflict else 0,
                    ),
                    (True, 1, True, ErrorCode.IDEMPOTENCY_CONFLICT),
                )
                await dm2.delete_checkpoint(dur_cp_id)
        finally:
            shutil.rmtree(dur_dir, ignore_errors=True)

        check("async total socket connects == 1", m.socket_connect_count, 1)


def main() -> None:
    test_lazy_import_and_managed_spawn()

    state = _State()
    server, site = _start_http_server(state)
    work_dir = tempfile.mkdtemp(prefix="marrow-py-gate-")
    os.chmod(work_dir, 0o700)
    sock = os.path.join(work_dir, "live.sock")
    vault = os.path.join(work_dir, "live.db")
    log_path = os.path.join(work_dir, "marrowd.log")
    log_fd = os.open(log_path, os.O_CREAT | os.O_WRONLY | os.O_APPEND, 0o600)
    env = dict(os.environ)
    env["MARROW_MASTER_KEY"] = "py-sdk-gate-master-key-123456"
    proc = subprocess.Popen(
        [DAEMON_BIN, "--socket", sock, "--vault", vault, "--max-workers", "32", "--threads", "4", "--settle-ms", "150"],
        stdin=subprocess.DEVNULL,
        stdout=log_fd,
        stderr=log_fd,
        env=env,
    )
    os.close(log_fd)

    try:
        for _ in range(150):
            if os.path.exists(sock):
                break
            time.sleep(0.02)
        time.sleep(0.04)

        test_sync_client(sock, site, state)
        asyncio.run(test_async_client(sock, site, state))
    finally:
        state.stop_hangs.set()
        server.shutdown()
        server.server_close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=2)
        check("external marrowd stopped cleanly", pid_alive(proc.pid), False)
        shutil.rmtree(work_dir, ignore_errors=True)

    print(f"\nmarrow-browser gate summary: {passed} passed, {failed} failed, {skipped} skipped")
    if failed > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
