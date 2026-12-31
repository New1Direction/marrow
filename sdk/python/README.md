# `marrow-browser` (Python SDK)

Zero-dependency native Python 3.10+ SDK (sync `Marrow` + async `AsyncMarrow`) for [Marrow](../../README.md) — a headless browser for AI agents.

- **Zero runtime dependencies** — pure Python standard library (`socket`, `asyncio`, `subprocess`, `secrets`, `json`).
- **Zero-side-effect import & lazy startup** — `import marrow_browser` and `Marrow()` / `AsyncMarrow()` touch zero files, sockets, or processes until the first operation runs. Connects to an existing `socket` / `MARROW_SOCKET` or lazily spawns a managed `marrowd` with a private `0700` temp vault and random master key, tearing down cleanly on `close()` / context manager exit.
- **Persistent multiplexed Unix socket** — thread-safe multiplexed socket in sync `Marrow` and true concurrent `asyncio.gather` multiplexing in `AsyncMarrow` over a single socket, with daemon `cancel` RPC propagation on timeout / task cancellation.
- **AI framework tool adapters** — `as_openai_tools()`, `as_anthropic_tools()` (`core`, `standard`, `full` profiles), and `execute_tool(name, args)`.

## Install

Install directly from GitHub Releases (verify checksums against [`SHA256SUMS`](https://github.com/New1Direction/marrow/releases/download/v0.7.0/SHA256SUMS)):

```sh
python3 -m pip install https://github.com/New1Direction/marrow/releases/download/v0.7.0/marrow-browser-0.7.0.tar.gz
```

Requires `marrow` and `marrowd` installed on `PATH` (see [root Install](../../README.md#install)).

## Quickstart (Sync)

```python
from marrow_browser import Marrow

with Marrow() as m:  # lazy — zero processes spawned yet
    m.create_profiles(1)
    s = m.session("p1")

    page = s.open("https://example.com", format="markdown", main_only=True, sanitize=True)
    print(page["markdown"])

    # Speculative dry-run preview (0 server POSTs, 0 live mutations)
    preview = s.preview("click", 'role=link[name="Learn more"]')
    print(preview["intercepted_requests"])
```

## Quickstart (Async Swarm)

```python
import asyncio
from marrow_browser import AsyncMarrow

async def main():
    async with AsyncMarrow(threads=4, max_workers=32) as m:
        await m.create_profiles(16)
        pages = await asyncio.gather(
            *(m.session(f"p{i}").open("https://example.com", format="markdown") for i in range(1, 17))
        )
        print(f"Fetched {len(pages)} pages over {m.socket_connect_count} socket")

asyncio.run(main())
```

## Checkpoints, Fan-Out & Leases

```python
cp = await s.checkpoint(label="before-checkout", durable=True)
fanout = await cp.fork(count=6, policy="readonly")
await m.discard_all_branches("p1")

async with await m.acquire_lease(pool="workers", owner="agent-1", ttl_ms=30000) as leased:
    await leased.open("https://example.com", interactive=True)
```

## OpenAI & Anthropic Tool Integration

```python
tools = m.as_openai_tools(profile="core", default_profile="p1")
# or: tools = m.as_anthropic_tools(profile="core", default_profile="p1")
result = m.execute_tool("snapshot", {"format": "markdown"}, default_profile="p1")
```
