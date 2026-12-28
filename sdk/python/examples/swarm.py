"""Multi-agent async Marrow swarm example using `marrow-browser`."""

from __future__ import annotations

import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
from urllib.parse import parse_qs, urlparse

from marrow_browser import AsyncMarrow


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        agent = parse_qs(parsed.query).get("agent", ["0"])[0]
        body = (
            f"<!doctype html><html><head><title>Agent {agent}</title></head>"
            f"<body><main><h1>Workspace {agent}</h1>"
            f"<button id='go'>Run Task {agent}</button></main></body></html>"
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


async def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"

    try:
        # Zero processes spawned until the first RPC call runs.
        async with AsyncMarrow(spawn=True, threads=4, max_workers=16) as m:
            agents = 8
            await m.create_profiles(agents)

            pages = await asyncio.gather(
                *(
                    m.session(f"p{i}").open(
                        f"{base_url}/?agent={i}",
                        format="markdown",
                        main_only=True,
                        sanitize=True,
                    )
                    for i in range(1, agents + 1)
                )
            )
            for idx, page in enumerate(pages, start=1):
                print(f"p{idx}: {page.get('title')}")

            stats = await m.stats()
            print(
                f"Completed {agents} parallel agents over {m.socket_connect_count} persistent socket "
                f"(live_workers={stats['live_workers']}, rss_mb={stats['rss_bytes'] / 1048576:.1f})"
            )
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    asyncio.run(main())
