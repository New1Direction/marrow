<p align="center">
  <img src="assets/marrow-logo.png" alt="Marrow" width="140" />
</p>

<h1 align="center">Marrow</h1>

<p align="center">
  A headless browser for AI agents, written in <a href="https://github.com/anomalyco/blood">Blood</a>.<br/>
  10,000 encrypted profiles at rest. Own HTML parser, DOM, CSS box layout, ES-module JS engine, and multiplexed HTTP/2 stack. No Chromium.
</p>

---

Marrow keeps 10,000 isolated browser profiles in a single encrypted vault and mounts a profile into
memory only while an agent uses it.

- `marrowd` is the daemon. It listens on a private Unix socket (`0600`) and shards profiles across
  CPU-pinned worker lanes.
- `marrow` is the CLI client and a concurrent, multiplexed MCP server (`marrow mcp`).
- [`skills/marrow/SKILL.md`](skills/marrow/SKILL.md) teaches coding and autonomous agents Marrow's
  low-token CLI and MCP workflows.

## Build

Needs Linux (x86-64 or ARM64), Blood 0.0.25, clang, and SQLite headers (`libsqlite3-dev`).

```sh
tools/vendor_boringssl.sh   # once: builds the pinned BoringSSL (also needs cmake, ninja, and go)
tools/build.sh              # writes build/marrow and build/marrowd
```

## Use

```sh
export MARROW_MASTER_KEY='at least 16 characters, kept somewhere safe'
build/marrowd &
build/marrow profile create --count 10000 --proxies proxies.txt
build/marrow open p1 https://example.com -i
build/marrow act p1 click @e1 --diff
build/marrow act p1 type @e2 "hello" --no-snapshot
build/marrow wait p1 --text "Saved" --timeout-ms 5000 --diff
build/marrow stats
```

There is no way to recover a vault without its key.

| Command | What it does |
|---|---|
| `profile create --count N [--proxies FILE]` | Creates profiles. Proxies are assigned round-robin |
| `profile show P` | Settings and state counts (never prints cookie values or proxy secrets) |
| `open P URL [--tier auto\|1\|2\|3] [-i] [--diff] [--no-snapshot]` | Opens a page and returns a full, interactive-only, or delta snapshot |
| `snapshot P [-i] [--diff]` | Returns the current page tree, interactive controls only (`-i`), or delta vs. prior snapshot (`--diff`) |
| `act P click\|submit REF [-i] [--diff] [--no-snapshot]` | Clicks or submits; returns a snapshot, delta, or compact `{ok,url,changed,events}` |
| `act P type\|select REF VALUE [-i] [--diff] [--no-snapshot]` | Types or selects; returns structured diagnostics on stale refs, hidden/disabled targets, or script errors |
| `act P eval EXPR` | Runs JavaScript, waits for promises, and returns JSON |
| `wait P [--selector S] [--text T] [--url U] [--idle] [--timeout-ms MS]` | Cooperatively waits without polling or blocking sibling profiles (supports `--snapshot`, `-i`, `--diff`) |
| `fetch P METHOD URL [--json J]` | Sends one HTTP request with the profile's cookies and proxy |
| `evict P`, `console P`, `stats`, `mcp` | Unmount profile, console log, live stats, concurrent MCP server |

Results are JSON on stdout. Errors are JSON on stderr, with exit status 1.

**MCP (`marrow mcp`).** Reads JSON-RPC requests concurrently without head-of-line blocking,
multiplexes in-flight calls by request id over a single persistent Unix socket to `marrowd`, and
streams responses as they complete. Exposes 8 tools (`profile_create`, `profile_get`, `open`,
`snapshot`, `act`, `wait`, `fetch`, `stats`), with `"interactive": true`, `"diff": true`, and
`"snapshot": false` options plus actionable error diagnostics on failed actions.

**Tiers.** Tier 1 is HTTP only. Tier 2 runs the page. `auto` starts a JavaScript engine only when the
page has scripts or when an action needs one. Tier 3 hands the URL to a `HeavyBrowserAdapter`
(`daemon/heavy.blood`); **none is included**, so `--tier 3` returns an error until you write one.

**CDP.** `marrowd --cdp-port N` serves DevTools commands on loopback. The address contains a secret
and is written to `<socket>.cdp`. It answers commands but sends no events, so Puppeteer and
Playwright cannot attach to it.

## Architecture

- **Sharded worker lanes.** `marrowd` shards profiles across `N` CPU-pinned worker lanes
  (`hash(profile) % N`) with cooperative per-lane async I/O and non-blocking `wait`. Each mounted
  profile's DOM and JS VM stay thread-local with zero cross-lane lock contention.
- **Dirty tracking & batched WAL writer.** Pure read and snapshot operations never re-encrypt or
  touch SQLite. Dirty profile snapshots are AES-256-GCM encrypted and group-committed by a dedicated
  WAL writer (`journal_mode=WAL`, `synchronous=NORMAL`) before replying, with explicit flush on
  eviction and clean shutdown.
- **Pooled HTTP/2 multiplexing.** Concurrent HTTPS requests to the same origin share pooled HTTP/2
  connections with stream multiplexing, flow control, and `GOAWAY`/`RST_STREAM` handling, alongside
  HTTP/1.1 keep-alive connection reuse.
- **Native ES modules & bytecode VM.** Script-free pages use a zero-allocation VM shell. Scripted
  pages clone a pre-booted, GC-compacted VM snapshot (`BootSnap`) and run on a custom bytecode VM
  with versioned shape/dictionary caches, inline transition caching, an O(1) compiler binding table,
  and full ES Modules (`import`/`export`, live bindings, cycles, top-level `await`, dynamic
  `import()`, `<script type="module">`, and `<script type="importmap">` with parallel graph fetch).
- **Lazy CSS cascade & box layout.** Geometry-only CSS parser/cascade (`<style>`, `@media`,
  specificity, `!important`, `calc()`) and block/inline/flex/grid/positioned box layout cached by
  `(dom.version, viewport)` — zero CPU/RAM when geometry is not queried — powering
  `getBoundingClientRect()`, `offset*`/`client*`, `getComputedStyle()`, `elementFromPoint()`, and
  overlay occlusion checks.
- **Modern Web APIs.** Shared `ArrayBuffer`-backed `TypedArray`/`DataView`, streaming
  `TextEncoder`/`TextDecoder`, `FormData`/`Blob`/`File` with binary/multipart `fetch()` & `XHR`,
  spec `AbortController`/`AbortSignal`, BoringSSL-backed `crypto.randomUUID()`/`getRandomValues()`,
  `structuredClone`, `ResizeObserver`/`IntersectionObserver`, `matchMedia`, `requestAnimationFrame`,
  `ShadowRoot`, and zero-boot-cost lazy `Intl`.

## Marrow says what it is

Its user agent is `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`,
`navigator.webdriver` is `true`, and its TLS and HTTP/2 settings are its own. It has no browser
impersonation presets, no invented fingerprints, and no harvesting of bot-check clearance cookies.
When a site answers with a bot check, the result has `"challenge": true`. Sites that block automated
browsers will block this one.

## Security

- Cookies, storage, proxy addresses, and last pages are encrypted with AES-256-GCM.
- The vault, socket, CDP file, and any redirected log are mode `0600`. Core dumps are off.
- Cookie values and proxy credentials are never printed or exposed in error diagnostics. Snapshots
  mask password fields. Code run with `eval` can read whatever a page's own scripts can.
- Proxies always receive host names, never resolved IP addresses. A failing proxy returns an error
  and never falls back to a direct connection.
- Pages are held to the same-origin policy, CORS, and `SameSite`. A script that loops forever or
  exceeds its memory cap is stopped while the page stays readable.

## Performance (50 Concurrent Agents)

Measured with 50 concurrent stdio MCP clients against local fixtures on an 8-core Linux ARM64 host
(4-round medians, 2,200/2,200 tasks verified, zero errors):

| Workload | Throughput (median) | p50 latency | p95 latency | 50-agent live PSS |
|---|---:|---:|---:|---:|
| Reading pages | 8,547/s | 5.2 ms | 8.7 ms | 93.7 MiB |
| Shopping checkout | 5,059/s | 9.0 ms | 13.7 ms | 95.8 MiB |
| Save & reload state | 3,827/s | 11.6 ms | 17.8 ms | 96.0 MiB |
| React interaction (100-item SPA) | 760/s | 57.7 ms | 79.3 ms | 217.8–221.0 MiB |

## Checks

| Gate | Command | Last result |
|---|---|---|
| Unit tests | `blood test` | 79 of 79 |
| 1. Vault | `build/vault_gate` | 10,000 profiles; read p50 12 µs / p95 16 µs, write p50 20 µs / p95 27 µs; mode `0600` |
| 1. Transport | `tools/net_gate.sh` | 19 of 19 (HTTP/1.1, pooled HTTP/2 mux, TLS, SOCKS5 & HTTP proxies) |
| 2. JavaScript | `tools/t262_core.sh TEST262_DIR` | 95.53%: 32,427 of 33,945 run, no crashes, 3,893 skipped |
| 2b. ES Modules | `tools/esm_gate.sh` | 11 of 11 (parallel graph, cycles, live bindings, importmap, dynamic `import()`, TLA, CORS) |
| 3. DOM and SPA | `tools/dom_gate.sh` | 42 of 42 |
| 3b. Web APIs | `tools/webapi_gate.sh` | 13 of 13 (shared typed arrays, FormData/multipart, Abort, Blob, observers, Intl, matchMedia) |
| 3. HTML parsing | `build/htmltests FILES` | 3,531 of 3,549 (99.49%, html5lib tree-construction) |
| 4. Scale | `tools/scale_gate.sh` | 249.8 MB peak RSS, 18.0 MB idle, 8,727 clicks, 0 errors; report in `build/scale_report.json` |
| Daemon, CLI, MCP, CDP | `tools/control_gate.sh` | 75 of 75 (incl. `-i`/`--diff` snapshots, cooperative `wait`, actionable diagnostics) |

The scale gate fills a vault with 10,000 profiles (~24 KB each), then runs 50 concurrent React tabs,
500 simultaneous HTTP/2 requests, and 1,000+ mount/evict cycles at the same time while reading
memory from `/proc`. Peak RSS was 249.8 MB (18.0 MB idle, `-4,899 KB` net delta across rounds), with
8,727 checked clicks and 0 errors.

`test262` percentages leave out tests for features Marrow does not have. The list is `UNSUPPORTED` in
`bench/test262.blood`.

## Known gaps

- No pixel painting, font rasterization, or screenshots — CSS layout computes box geometry and
  occlusion only.
- No `BigInt`, `WebAssembly`, Web Workers, or `<canvas>` rendering. Direct `eval` cannot see local
  variables.
- Some very large sites still log non-fatal script errors for unimplemented niche APIs.
- 50 heavy pages can need more than 500 MB: react.dev alone took about 46 MB. Above `--max-rss-mb`
  (450 by default) idle tabs are saved and unmounted, and reload when next used. That can lose page
  state that lives only in memory.

## Layout

`assets/` logo · `skills/marrow/SKILL.md` agent skill · `vault/` encrypted profiles and cookies ·
`net/` HTTP/1.1, multiplexed HTTP/2, TLS, and proxies · `js/` bytecode VM and ES modules · `dom/`
HTML parser, DOM, lazy CSS layout, and snapshots · `daemon/` sharded `marrowd` · `cli/` client and
concurrent MCP · `native/` C bindings · `bench/`, `tools/` checks.
`js/lib_*.blood` and `dom/bridge.blood` are generated from `tools/gen/*.spec`, and
`dom/prelude.blood` / `dom/intl.blood` from `dom/prelude.js` / `dom/intl.js` via `tools/embed.sh`.
