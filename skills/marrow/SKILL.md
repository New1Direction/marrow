---
name: marrow
description: Drive Marrow (`marrow` CLI, `marrow batch`, `marrow checkpoint`, `marrow connect`, and `marrow mcp`), a headless agent browser with isolated AES-256-GCM encrypted profiles, compact interactive/diff accessibility snapshots, state effects ledger, idempotency keys, live state checkpointing & speculative exploration, streaming JSONL batch & offline replay, cooperative `wait`, Tier 1 `fetch`, opt-in Tier 3 `screenshot`, and actionable error diagnostics. Use when automating web tasks, inspecting pages, managing multi-profile sessions, running speculative branches, or calling Marrow MCP/connector tools.
---

# Marrow

Marrow is a headless browser built specifically for AI agents. `marrowd` runs the daemon over a private Unix socket (`0600`) with sharded worker lanes and an AES-256-GCM encrypted SQLite vault; `marrow` is the CLI client, streaming JSONL batch runner (`marrow batch`), and unified connector entrypoint (`marrow connect mcp|recodeing|cdp`, alias `marrow mcp`).

Results are JSON on stdout; errors are JSON on stderr with non-zero exit status.

## Starting the Daemon

```sh
export MARROW_MASTER_KEY='at-least-16-chars-stored-safely'
marrowd --socket /tmp/marrowd.sock --vault ~/.marrow/vault.db \
  [--cdp-port 9222] [--max-checkpoints 64] [--max-checkpoint-mb 128] \
  [--max-speculative 64] [--tier3-bin PATH | --tier3-cdp WS_URL] \
  [--no-wasm] [--record TAPE.jsonl | --replay TAPE.jsonl] &
```

There is no key recovery. Pass `--socket PATH` (or `MARROW_SOCKET`) to `marrow` when using a non-default socket.

## Recommended Low-Token Agent Loop

Minimize tokens and avoid polling loops by combining `-i` (`--interactive`), `--no-snapshot`, `--diff`, `--effects`, `--idempotency-key`, and `wait`:

1. **Create or inspect profiles:**
   ```sh
   marrow profile create --count 10 [--proxies proxies.txt]
   marrow profile show p1
   ```
   Profiles (`p1`, `p2`, ...) have isolated cookies, `localStorage`, `sessionStorage`, and optional proxy. `profile show` reports counts and settings only—never cookie values or proxy credentials.

2. **Open a page:**
   - Need page prose + controls: `marrow open p1 https://example.com`
   - Only need clickable/input controls (`@eN` refs): `marrow open p1 https://example.com -i`
   - Need only status/URL without a tree: `marrow open p1 https://example.com --no-snapshot`

3. **Act with minimal payload, exact state effects, and idempotency:**
   - Intermediate form inputs (no snapshot needed yet):
     ```sh
     marrow act p1 type @e1 "Ada" --no-snapshot
     marrow act p1 type @e2 "secret" --no-snapshot
     ```
     Returns compact `{"ok":true,"url":"...","changed":true,"events":[],"effects":{...}}`.
   - Final action or state transition with delta output (80–90% fewer tokens on multi-step loops):
     ```sh
     marrow act p1 click @e3 --diff --effects --idempotency-key checkout-submit-1
     marrow act p1 click @e3 -i --diff
     ```
     - `--effects` attaches an exact per-action ledger (`dom`, `navigation`, `storage`, `cookies`, `network`, `persistence`) with cookie/storage values redacted and a truthful `changed` flag.
     - `--idempotency-key KEY` prevents duplicate side effects on retries (`"deduplicated": true` replays the original response without re-running the action; reusing the same key with different parameters fails closed with error code `-32009`).
   - Supported actions: `click`, `type`, `select`, `submit`, `eval`. Target either an `@eN` ref from a snapshot or a CSS selector.
   - `act p1 eval "EXPR"` runs JavaScript, awaits returned promises, and outputs `{"value": ...}`.

4. **Wait cooperatively instead of polling:**
   ```sh
   marrow wait p1 --selector ".results li" --timeout-ms 5000
   marrow wait p1 --text "Order confirmed" --timeout-ms 5000 --diff
   marrow wait p1 --url "/checkout/done" --idle --timeout-ms 5000 -i
   ```
   - Conditions (`--selector`, `--text`, `--url`, `--idle`) combine with AND semantics; omitting all defaults to `--idle`.
   - Runs cooperatively inside the lane event loop without blocking other profiles.
   - Add `--snapshot`, `-i`, `--diff`, `--effects`, or `--idempotency-key` in the same round-trip.

5. **Inspect or refresh snapshots:**
   ```sh
   marrow snapshot p1            # full accessibility tree
   marrow snapshot p1 -i         # interactive controls only (same @eN refs)
   marrow snapshot p1 --diff     # delta vs previous snapshot on this tab
   marrow snapshot p1 -i --diff  # interactive-only delta
   ```

6. **Tier 1 HTTP with profile session (`fetch`):**
   ```sh
   marrow fetch p1 GET https://example.com/api/me
   marrow fetch p1 POST https://example.com/api/items --json '{"name":"book"}' --idempotency-key add-book-1
   ```
   Uses the profile's cookies and proxy directly without mounting a DOM or JS engine. Response headers omit `set-cookie` and `authorization`.

7. **Tier 3 visual fallback & screenshots:**
   When `marrowd` is configured with `--tier3-bin` (`MARROW_TIER3_BIN`) or `--tier3-cdp` (`MARROW_TIER3_CDP`):
   ```sh
   marrow open p1 https://example.com --tier 3 -i
   marrow screenshot p1 --out /tmp/page.png [--full-page]
   ```
   Writes a mode-`0600` PNG file (or returns base64 when `--out` is omitted) while syncing cookies/storage with Marrow's encrypted vault.

8. **Lifecycle & diagnostics:**
   - `marrow console p1` — inspect page console and script error lines.
   - `marrow evict p1 [--effects]` — flush dirty state to the encrypted vault and unmount the live tab to free memory.
   - `marrow stats` — live RSS/heap, mounted workers, evictions, and swap latency.

## Live State Checkpointing & Speculative Exploration (`marrow checkpoint`)

Capture complete live tab state (DOM, `@eN` refs, JS heap, closures, `Map`/`Set`, `TypedArray`, `BigInt`, ES module bindings, relative timers, cookies, storage, and WebAssembly linear memory/globals/tables) and explore parallel branches safely:

```sh
marrow checkpoint create p1 --label before-checkout         # -> {"checkpoint_id":"cp1",...}
marrow checkpoint list [p1]
marrow checkpoint restore p1 cp1                            # atomic rollback
marrow checkpoint delete cp1

# Parallel speculative branches (in-memory only, never write SQLite!)
marrow checkpoint fork p1 [cp1] --speculative --net-policy readonly --into try-a
marrow checkpoint fork p1 [cp1] --speculative --net-policy offline  --into try-b
marrow act try-a click @e4 --diff                           # mutating POST/PUT/PATCH/DELETE -> -32015 SpeculativeBlocked
marrow checkpoint promote try-a [--into p1]                 # atomically commit winner to vaulted parent & discard branch
marrow checkpoint discard try-b                             # immediately free RAM without touching SQLite
```

- `--net-policy readonly` (default for `--speculative`): allows `GET`/`HEAD` only; blocks `POST`/`PUT`/`PATCH`/`DELETE` across page navigations, `fetch()`, `XHR`, and RPC `fetch` with `-32015` (`SpeculativeBlocked`).
- `--net-policy offline`: blocks all network requests.
- `--net-policy live`: permits all HTTP methods (explicit opt-in).

## Streaming JSONL Batch & Offline Replay (`marrow batch` / `marrow jsonl`)

Stream high-throughput multi-profile workflows over one pipelined Unix socket with bounded memory backpressure:

```sh
marrow batch --input jobs.jsonl --output results.jsonl \
  --max-inflight 32 [--ordered] [--stop-on-error] [--timeout-ms 10000]

# Deterministic offline record & replay (mode-0600 secret-scrubbed tape, zero network sockets on replay)
marrow batch --input jobs.jsonl --record tape.jsonl
marrow batch --input jobs.jsonl --replay tape.jsonl
```

- Input JSONL lines support `id`, `method`, `params`, optional `timeout_ms`, and `depends_on: ["id1", ...]` (failed dependencies cascade-skip downstream jobs without hitting the network).
- Inline control lines (`{"op":"cancel","id":"..."}` and `{"op":"cancel_all"}`) cooperatively cancel in-flight JS execution and HTTP requests; `SIGTERM`/`SIGINT` triggers a clean drain and flushes valid JSONL.

## Connectors (`marrow connect` & `marrow mcp`)

All native connectors share one canonical Blood interface (`cli/connector.blood`) with 16 tools, safety annotations, secret redaction, and non-blocking multiplexed I/O:

```sh
marrow connect mcp [--socket PATH]                        # MCP 2025-06-18 over stdio (alias: marrow mcp)
marrow connect recodeing [--socket PATH] [--manifest]     # Recodeing native connector / manifest
marrow connect cdp --print-url [--http] [--json]          # Loopback CDP discovery from mode-0600 <socket>.cdp
```

Drop-in `playwright-core` and `puppeteer-core` adapters (`connectMarrow` / `launchMarrow`) are documented in `connectors/README.md`.

### Canonical 16 MCP Tools

| Tool | Key Arguments |
|---|---|
| `profile_create` | `count`, `proxies?` |
| `profile_get` | `profile` |
| `open` | `profile`, `url`, `tier?`, `snapshot?`, `interactive?`, `diff?`, `effects?`, `idempotency_key?` |
| `snapshot` | `profile`, `interactive?`, `diff?` |
| `act` | `profile`, `action` (`click`\|`type`\|`select`\|`submit`\|`eval`), `ref`, `value?`, `snapshot?`, `interactive?`, `diff?`, `effects?`, `idempotency_key?` |
| `wait` | `profile`, `selector?`, `text?`, `url?`, `idle?`, `timeout_ms?`, `snapshot?`, `interactive?`, `diff?`, `effects?`, `idempotency_key?` |
| `fetch` | `profile`, `url`, `method?`, `headers?`, `body?`, `json?`, `effects?`, `idempotency_key?` |
| `screenshot` | `profile`, `out?`, `full_page?` (requires Tier 3) |
| `checkpoint_create` | `profile`, `label?` |
| `checkpoint_list` | `profile?` |
| `checkpoint_restore` | `profile`, `checkpoint_id` |
| `checkpoint_delete` | `checkpoint_id` |
| `checkpoint_fork` | `profile`, `checkpoint_id?`, `into?`, `speculative?`, `net_policy?` (`readonly`\|`offline`\|`live`) |
| `checkpoint_promote` | `profile`, `into?` |
| `checkpoint_discard` | `profile` |
| `stats` | `{}` |

MCP 2025-06-18 also supports `ping`, `notifications/cancelled`, and read-only secret-redacted resources:
- `marrow://stats`
- `marrow://profile/{id}/snapshot`
- `marrow://profile/{id}/console`

## Self-Correcting on Errors

Failed calls return structured diagnostics (in `error.data` on CLI/RPC, or JSON error content in MCP):
- `reason: "stale_ref"` (`stale_ref: true`): DOM node was detached, page navigated, or profile was evicted and reloaded. Call `snapshot -i` to obtain fresh `@eN` refs.
- `reason: "selector_unmatched"`: no element matched the CSS selector. Use `wait --selector ...` or inspect `snapshot -i`.
- `reason: "element_hidden"` / `"element_disabled"`: wait for the control to become visible/enabled or satisfy prerequisite form fields.
- `reason: "script_error"`: check `recent_errors` (sanitized excerpts from the page's runtime error log) or run `console P`.
- `reason: "speculative_blocked"` (`-32015`): speculative branch tried an external mutation disallowed by its `net_policy`; promote the branch or fork with `--net-policy live`.
- `-32009`: `--idempotency-key` reused with different parameters; mint a fresh key for the new operation.

## Tiers, Identity & Security

- **Tiers (`open --tier`):** `auto` (default, skips JS on script-free pages), `1` (HTTP only), `2` (Marrow native DOM/JS/Wasm engine), `3` (opt-in heavy browser via `--tier3-bin`/`--tier3-cdp` for visual rendering and screenshots).
- **Zero-write clean reads:** pure reads never re-encrypt or touch SQLite; only dirty mutations commit through the batched WAL writer.
- **Privacy & vault invariants:** cookies, storage, proxies, and last URLs are encrypted at rest with AES-256-GCM (`0600` files); password fields render as `"•••"` in all snapshots and diffs; cookie values and proxy credentials are never logged, emitted in effects/tapes, or returned on CDP reads.
- **Honest identity:** Marrow identifies itself as `Marrow/0.1` with `navigator.webdriver === true` and has no impersonation presets (`--preset` is rejected). Responses containing bot-check gates include `"challenge": true`.
