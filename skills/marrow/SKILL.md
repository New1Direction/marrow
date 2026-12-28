---
name: marrow
description: Drive Marrow (`marrow` CLI and `marrow mcp`), a headless agent browser with isolated AES-256-GCM encrypted profiles, compact interactive/diff accessibility snapshots, cooperative `wait`, Tier 1 `fetch`, and actionable error diagnostics. Use when automating web tasks, inspecting pages, managing multi-profile sessions, or calling Marrow MCP tools.
---

# Marrow

Marrow is a headless browser built specifically for AI agents. `marrowd` runs the daemon over a private Unix socket (`0600`) with sharded worker lanes and an AES-256-GCM encrypted SQLite vault; `marrow` is the CLI client and concurrent stdio MCP server (`marrow mcp`).

Results are JSON on stdout; errors are JSON on stderr with non-zero exit status.

## Starting the Daemon

```sh
export MARROW_MASTER_KEY='at-least-16-chars-stored-safely'
marrowd --socket /tmp/marrowd.sock --vault ~/.marrow/vault.db &
```

There is no key recovery. Pass `--socket PATH` (or `MARROW_SOCKET`) to `marrow` when using a non-default socket.

## Recommended Low-Token Agent Loop

Minimize tokens and avoid polling loops by combining `-i` (`--interactive`), `--no-snapshot`, `--diff`, and `wait`:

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

3. **Act with minimal payload:**
   - Intermediate form inputs (no snapshot needed yet):
     ```sh
     marrow act p1 type @e1 "Ada" --no-snapshot
     marrow act p1 type @e2 "secret" --no-snapshot
     ```
     Returns compact `{"ok":true,"url":"...","changed":true,"events":[]}`.
   - Final action or state transition with delta output (80–90% fewer tokens on multi-step loops):
     ```sh
     marrow act p1 click @e3 --diff
     marrow act p1 click @e3 -i --diff
     ```
     Returns `{"url","title","status","diff":true,"changed":true|false,"delta":{"added":[...],"removed":[...],"changed":[...]}}` compared against the tab's previous snapshot.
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
   - Returns `{"ok":true,"matched":"selector","elapsed_ms":42,"url":"..."}` (or `{"ok":false,"matched":null,"elapsed_ms":...,"url":"...","reason":"timeout"}`).
   - Add `--snapshot`, `-i`, or `--diff` to embed the updated snapshot in the same round-trip.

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
   marrow fetch p1 POST https://example.com/api/items --json '{"name":"book"}'
   ```
   Uses the profile's cookies and proxy directly without mounting a DOM or JS engine. Response headers omit `set-cookie` and `authorization`.

7. **Lifecycle & diagnostics:**
   - `marrow console p1` — inspect page console and script error lines.
   - `marrow evict p1` — flush dirty state to the encrypted vault and unmount the live tab to free memory.
   - `marrow stats` — live RSS/heap, mounted workers, evictions, and swap latency.

## MCP Server (`marrow mcp`)

Run `marrow [--socket PATH] mcp` over stdio. Requests are multiplexed concurrently by id without head-of-line blocking.

| Tool | Key Arguments |
|---|---|
| `profile_create` | `count`, `proxies?` |
| `profile_get` | `profile` |
| `open` | `profile`, `url`, `tier?`, `snapshot?`, `interactive?`, `diff?` |
| `snapshot` | `profile`, `interactive?`, `diff?` |
| `act` | `profile`, `action` (`click`\|`type`\|`select`\|`submit`\|`eval`), `ref`, `value?`, `snapshot?`, `interactive?`, `diff?` |
| `wait` | `profile`, `selector?`, `text?`, `url?`, `idle?`, `timeout_ms?`, `snapshot?`, `interactive?`, `diff?` |
| `fetch` | `profile`, `url`, `method?`, `headers?`, `body?`, `json?` |
| `stats` | `{}` |

## Self-Correcting on `act` Errors

Failed `act` calls return structured diagnostics (in `error.data` on CLI/RPC, or top-level JSON fields in MCP error content):
- `reason: "stale_ref"` (`stale_ref: true`): DOM node was detached, page navigated, or profile was evicted and reloaded. Call `snapshot -i` (or `snapshot`) to obtain fresh `@eN` refs.
- `reason: "selector_unmatched"`: no element matched the CSS selector. Use `wait --selector ...` or inspect `snapshot -i`.
- `reason: "element_hidden"` / `"element_disabled"`: wait for the control to become visible/enabled or satisfy prerequisite form fields.
- `reason: "script_error"`: check `recent_errors` (sanitized excerpts from the page's runtime error log) or run `console P`.

## Tiers, Identity & Security

- **Tiers (`open --tier`):**
  - `auto` (default): skips JS engine startup on script-free pages; boots JS only when scripts or actions need it.
  - `1`: plain HTTP only (no DOM/JS).
  - `2`: explicitly runs the page with the JS engine.
  - `3`: delegates to a custom `HeavyBrowserAdapter` (none is bundled by default).
- **Zero-write clean reads:** pure reads (`snapshot`, clean `open`/`wait`) never re-encrypt or touch SQLite; only dirty mutations commit through the batched WAL writer.
- **Privacy & vault invariants:** cookies, storage, proxies, and last URLs are encrypted at rest with AES-256-GCM (`0600` files); password fields render as `"•••"` in all snapshots and diffs; cookie values and proxy credentials are never logged or returned.
- **Honest identity:** Marrow identifies itself as `Marrow/0.1` with `navigator.webdriver === true` and has no impersonation presets (`--preset` is rejected). Responses containing bot-check gates include `"challenge": true`.
