#!/usr/bin/env python3
"""OpenAI Agents / Tool-Calling starter (Python) with lease-isolated multi-agent fan-out.

Demonstrates:
  - `m.as_openai_tools(profile="core", default_profile=...)`
  - `await m.execute_tool(name, args_json, default_profile=..., lease_token=...)`
  - Atomic profile pool leases (`acquire_lease(..., auto_create=True)`) with `-32018` fencing
  - 4 concurrent agents running in parallel over 1 persistent multiplexed Unix socket
"""

from __future__ import annotations

import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
from typing import Any
from urllib.parse import parse_qs, urlparse

# Support running directly from a repo checkout without `pip install -e sdk/python`.
_REPO_ROOT = Path(__file__).resolve().parents[2]
_SDK_PY = _REPO_ROOT / "sdk" / "python"
if _SDK_PY.is_dir() and str(_SDK_PY) not in sys.path:
    sys.path.insert(0, str(_SDK_PY))

from marrow_browser import AsyncMarrow, ErrorCode, MarrowError  # noqa: E402


def _resolve_binary(env_key: str, rel_path: str) -> str | None:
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
    return None


class _WorkspaceHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)
        tenant = params.get("tenant", ["unknown"])[0]
        cookie_hdr = self.headers.get("Cookie", "")

        if parsed.path == "/login":
            body = (
                f"<!doctype html><html><head><title>Login {tenant}</title></head>"
                f"<body><main><h1>Signed in as {tenant}</h1>"
                f"<label for='note'>Status Note</label>"
                f"<input id='note' type='text' placeholder='Enter note'>"
                f"<button id='save' type='button'>Save Note</button>"
                f"<div id='out'>ready:{tenant}</div></main>"
                f"<script>"
                f"document.getElementById('save').addEventListener('click', () => {{"
                f"  const v = document.getElementById('note').value;"
                f"  localStorage.setItem('tenant_note', v);"
                f"  document.getElementById('out').textContent = 'saved:' + {json.dumps(tenant)} + ':' + v;"
                f"}});"
                f"</script></body></html>"
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", f"tenant_sid={tenant}; Path=/; HttpOnly; SameSite=Lax")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/whoami":
            body = (
                f"<!doctype html><html><head><title>WhoAmI</title></head>"
                f"<body><main><h1>Session Verification</h1>"
                f"<p id='cookie'>cookie={cookie_hdr}</p>"
                f"<p id='ls'></p></main>"
                f"<script>document.getElementById('ls').textContent = 'ls=' + (localStorage.getItem('tenant_note') || '');</script>"
                f"</body></html>"
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_response(404)
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


def _mock_openai_plan(base_url: str, tenant: str) -> list[dict[str, Any]]:
    """Deterministic sequence mimicking OpenAI `message.tool_calls` payloads."""
    return [
        {
            "id": f"call_{tenant}_1",
            "function": {
                "name": "open",
                "arguments": json.dumps({"url": f"{base_url}/login?tenant={tenant}", "interactive": True}),
            },
        },
        {
            "id": f"call_{tenant}_2",
            "function": {
                "name": "act",
                "arguments": json.dumps(
                    {
                        "action": "type",
                        "ref": 'label="Status Note"',
                        "value": f"ticket-{tenant}",
                        "snapshot": False,
                    }
                ),
            },
        },
        {
            "id": f"call_{tenant}_3",
            "function": {
                "name": "act",
                "arguments": json.dumps(
                    {
                        "action": "click",
                        "ref": 'role=button[name="Save Note"]',
                        "diff": True,
                    }
                ),
            },
        },
        {
            "id": f"call_{tenant}_4",
            "function": {
                "name": "open",
                "arguments": json.dumps(
                    {
                        "url": f"{base_url}/whoami",
                        "format": "markdown",
                        "main_only": True,
                    }
                ),
            },
        },
    ]


async def run_leased_agent(m: AsyncMarrow, base_url: str, tenant: str, check_fencing: bool = False) -> dict[str, Any]:
    leased = await m.acquire_lease(
        pool="openai-workers",
        owner=f"openai-agent-{tenant}",
        ttl_ms=30000,
        auto_create=True,
    )
    try:
        # Build standard OpenAI function-calling tool schemas for this leased profile.
        tools = m.as_openai_tools(profile="core", default_profile=leased.profile)
        tool_names = [t["function"]["name"] for t in tools]
        assert tool_names == ["open", "act", "snapshot", "wait", "fetch"], tool_names

        if check_fencing:
            # Verify another caller without the fencing token fails closed with -32018.
            fenced = False
            try:
                await m.session(leased.profile).open(f"{base_url}/whoami", snapshot=False)
            except MarrowError as exc:
                assert exc.code == ErrorCode.PROFILE_LEASED, f"expected -32018, got {exc.code}"
                fenced = True
            assert fenced, "expected PROFILE_LEASED (-32018) without fencing token"

        last_res: dict[str, Any] = {}
        for call in _mock_openai_plan(base_url, tenant):
            last_res = await m.execute_tool(
                call["function"]["name"],
                call["function"]["arguments"],
                default_profile=leased.profile,
                lease_token=leased.lease_token,
            )

        md = str(last_res.get("markdown", ""))
        assert f"cookie=tenant_sid={tenant}" in md, f"missing tenant cookie in {md!r}"
        assert f"ls=ticket-{tenant}" in md, f"missing tenant localStorage in {md!r}"
        return {"tenant": tenant, "profile": leased.profile, "markdown": md}
    finally:
        await leased.release(evict=True)


async def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _WorkspaceHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"

    try:
        async with AsyncMarrow(
            spawn=True,
            threads=4,
            max_workers=16,
            marrowd_bin=_resolve_binary("MARROW_DAEMON_BIN", "build/marrowd"),
            marrow_bin=_resolve_binary("MARROW_BIN", "build/marrow"),
        ) as m:
            tenants = ["alpha", "beta", "gamma", "delta"]
            await m.create_profiles(len(tenants))
            results = await asyncio.gather(
                *(
                    run_leased_agent(m, base_url, tenant, check_fencing=(idx == 0))
                    for idx, tenant in enumerate(tenants)
                )
            )
            # Confirm distinct isolated profiles and zero cross-tenant leakage.
            profiles = [r["profile"] for r in results]
            assert len(set(profiles)) == len(tenants), f"expected unique profiles, got {profiles}"
            for r in results:
                for other in tenants:
                    if other != r["tenant"]:
                        assert f"tenant_sid={other}" not in r["markdown"], "cross-tenant cookie leak"

            # Verify all leases were released cleanly.
            active = await m.list_leases(pool="openai-workers")
            assert len(active.get("leases", [])) == 0, f"leaked leases: {active}"
            assert m.socket_connect_count == 1, f"expected 1 multiplexed socket, got {m.socket_connect_count}"

            print(
                f"ok   [openai-agents/python] 4 lease-isolated OpenAI agents verified over "
                f"{m.socket_connect_count} socket (profiles={','.join(profiles)}, fencing=-32018 ok, 0 leaks)"
            )
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    asyncio.run(main())
