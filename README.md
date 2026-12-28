<p align="center">
  <img src="assets/marrow-logo.png" alt="Marrow" width="140" />
</p>

<h1 align="center">Marrow</h1>

<p align="center">
  A headless browser for AI agents, written in <a href="https://github.com/anomalyco/blood">Blood</a> &amp; C11.<br/>
  10,000 encrypted profiles at rest. Own HTML parser, DOM, CSS box layout, ES-module + BigInt + WebAssembly engine, live state checkpointing &amp; speculative forks, streaming JSONL batch &amp; offline replay, state effects &amp; idempotency, unified MCP/Recodeing/Playwright/Puppeteer connectors, full WebSocket CDP, multiplexed HTTP/2, and opt-in Tier-3 fallback.
</p>

---

Marrow keeps 10,000 isolated browser profiles in a single encrypted vault and mounts a profile into
memory only while an agent uses it. Tier 1 and Tier 2 contain zero Chromium.

- `marrowd` is the daemon. It listens on a private Unix socket (`0600`) and shards profiles across
  CPU-pinned worker lanes.
- `marrow` is the CLI client, streaming JSONL batch runner (`marrow batch`), and unified connector
  entrypoint (`marrow connect mcp|recodeing|cdp`, with `marrow mcp` as a backwards-compatible alias).
- [`skills/marrow/SKILL.md`](skills/marrow/SKILL.md) teaches coding and autonomous agents Marrow's
  low-token CLI, batch, checkpointing, and MCP workflows.

## Build

Needs Linux (x86-64 or ARM64), Blood 0.0.25, clang/gcc, and SQLite headers (`libsqlite3-dev`).

```sh
tools/vendor_boringssl.sh   # once: builds the pinned BoringSSL (also needs cmake, ninja, and go)
tools/build.sh              # writes build/marrow and build/marrowd
```

## Use

```sh
export MARROW_MASTER_KEY='at least 16 characters, kept somewhere safe'
build/marrowd &
build/marrow profile create --count 10000 --proxies proxies.txt
build/marrow open p1 https://example.com -i --effects
build/marrow act p1 click @e1 --diff --idempotency-key step-1
build/marrow act p1 type @e2 "hello" --no-snapshot
build/marrow wait p1 --text "Saved" --timeout-ms 5000 --diff
build/marrow checkpoint create p1 --label before-submit
build/marrow checkpoint fork p1 --speculative --net-policy readonly --into branch-a
build/marrow stats
```

There is no way to recover a vault without its key.

| Command | What it does |
|---|---|
| `profile create --count N [--proxies FILE]` | Creates profiles. Proxies are assigned round-robin |
| `profile show P` | Settings and state counts (never prints cookie values or proxy secrets) |
| `open P URL [--tier auto\|1\|2\|3] [-i] [--diff] [--no-snapshot] [--effects] [--idempotency-key K]` | Opens a page and returns a full, interactive-only, or delta snapshot |
| `snapshot P [-i] [--diff]` | Returns the current page tree, interactive controls only (`-i`), or delta vs. prior snapshot (`--diff`) |
| `act P click\|submit REF [-i] [--diff] [--no-snapshot] [--effects] [--idempotency-key K]` | Clicks or submits; returns a snapshot, delta, or compact `{ok,url,changed,events,effects}` |
| `act P type\|select REF VALUE [-i] [--diff] [--no-snapshot] [--effects] [--idempotency-key K]` | Types or selects; returns structured diagnostics on stale refs, hidden/disabled targets, or script errors |
| `act P eval EXPR [--effects] [--idempotency-key K]` | Runs JavaScript, waits for promises, and returns JSON |
| `wait P [--selector S] [--text T] [--url U] [--idle] [--timeout-ms MS] [--snapshot\|-i\|--diff] [--effects] [--idempotency-key K]` | Cooperatively waits without polling or blocking sibling profiles |
| `screenshot P [--out FILE] [--full-page]` | Captures a mode-`0600` PNG screenshot (or base64) on a Tier-3-mounted profile |
| `fetch P METHOD URL [--json J \| --body T] [--header 'K: V'] [--effects] [--idempotency-key K]` | Sends one HTTP request with the profile's cookies and proxy |
| `checkpoint create\|list\|restore\|delete\|fork\|promote\|discard` | Captures, restores, or speculatively forks live DOM, JS heap, timers, ES modules, and WebAssembly state |
| `batch` / `jsonl [--input F] [--output F] [--max-inflight N] [--ordered] [--stop-on-error] [--timeout-ms MS] [--record T] [--replay T]` | High-throughput streaming JSONL batch executor with bounded backpressure, cancellation, and offline deterministic replay |
| `connect mcp\|recodeing\|cdp` | Unified connector CLI for MCP 2025-06-18 (`marrow mcp`), Recodeing, and loopback CDP discovery |
| `evict P [--effects] [--idempotency-key K]`, `console P`, `stats` | Unmount profile, console log, live stats |

Results are JSON on stdout. Errors are JSON on stderr, with exit status 1.

## Phase 3 Capabilities

- **State Effects Ledger & Idempotency.** Pass `--effects` (or `"effects": true`) on `open`, `act`,
  `wait`, `fetch`, or `evict` to attach an exact per-action effects ledger (`dom`, `navigation`,
  `storage`, `cookies`, `network`, `persistence`) and truthful `changed` boolean — with cookie
  values, storage values, and credentials redacted. Pass `--idempotency-key KEY` (or
  `"idempotency_key"`) to deduplicate retries safely (`"deduplicated": true` returns the original
  result without re-executing side effects; reusing a key with different parameters fails closed
  with `-32009`).
- **Streaming JSONL Batch & Deterministic Offline Replay.** `marrow batch` (alias `marrow jsonl`)
  streams newline-delimited commands over a single pipelined Unix socket with bounded memory
  backpressure (`--max-inflight`, `--ordered`, `--stop-on-error`, `depends_on` dependency skipping,
  per-request `timeout_ms`, inline `cancel`/`cancel_all`, and graceful `SIGTERM`/`SIGINT` drain).
  `--record TAPE.jsonl` writes a mode-`0600`, secret-scrubbed deterministic execution tape (HTTP
  fixtures, PRNG seed, virtual clock, and output SHA-256 digest); `--replay TAPE.jsonl` (and
  `marrowd --replay`) replays byte-for-byte deterministically offline with zero network sockets
  (`0` `AF_INET`/`AF_INET6` syscalls) and SQLite vault isolation.
- **Unified Connectors (MCP 2025-06-18, Recodeing, Playwright, Puppeteer).** `marrow connect mcp`
  (alias `marrow mcp`), `marrow connect recodeing`, and `marrow connect cdp` share one Blood
  connector core (`cli/connector.blood`) exposing 16 canonical tools (`profile_create`,
  `profile_get`, `open`, `snapshot`, `act`, `wait`, `fetch`, `screenshot`, `checkpoint_create`,
  `checkpoint_list`, `checkpoint_restore`, `checkpoint_delete`, `checkpoint_fork`,
  `checkpoint_promote`, `checkpoint_discard`, `stats`) with safety annotations, secret redaction,
  and non-blocking multiplexed I/O. MCP 2025-06-18 adds read-only resources (`marrow://stats`,
  `marrow://profile/{id}/snapshot`, `marrow://profile/{id}/console`) and `notifications/cancelled`.
  Drop-in `playwright-core` and `puppeteer-core` adapters live in [`connectors/README.md`](connectors/README.md).
- **Live State Checkpointing & Speculative Exploration.** `marrow checkpoint` captures and restores
  complete live tab state — DOM tree, `@eN` refs, JS heap (closures, `Map`/`Set`, `TypedArray`,
  `BigInt`, generators, ES module live bindings), relative `setTimeout` timers, cookies, storage,
  and live WebAssembly linear memory/globals/tables — inside a bounded daemon store
  (`--max-checkpoints`, `--max-checkpoint-mb`, `--max-speculative`). `checkpoint fork --speculative`
  spins up parallel branches across CPU lanes under an egress mutation firewall (`readonly` blocks
  mutating `POST`/`PUT`/`PATCH`/`DELETE` with `-32015 SpeculativeBlocked`; `offline` blocks all
  network; `live` allows all) and never writes to SQLite until explicitly promoted via
  `checkpoint promote` (or discarded cleanly via `checkpoint discard`).
- **Optional Zero-Idle-Overhead WebAssembly Runtime.** Pure C11 + Blood WebAssembly runtime
  (`native/wasm.c`, `js/wasm.blood`) implementing Core 1.0 + sign-extension, non-trapping
  float-to-int, bulk memory, multi-value, reference types, shared `ArrayBuffer` linear memory, and
  JS/Streaming APIs (`WebAssembly.validate`, `compile`, `instantiate`, `compileStreaming`,
  `instantiateStreaming`, `Module`, `Instance`, `Memory`, `Table`, `Global`). Lazily initialized on
  first access (`0` idle overhead on non-Wasm pages), resource-bounded (memory pages, table size,
  call depth, cooperative fuel + cancel), isolated across checkpoints/forks with zero C11 handle
  leaks, and disableable via `--no-wasm` or `MARROW_NO_WASM=1`. Full compatibility matrix and gaps:
  [`docs/wasm.md`](docs/wasm.md).

**Tiers.** Tier 1 is HTTP only. Tier 2 runs the page natively in Marrow with zero Chromium. `auto`
starts a JavaScript engine only when the page has scripts or when an action needs one. Tier 3 is a
strictly opt-in native Blood + C11 heavy browser adapter (`--tier3-bin PATH` / `MARROW_TIER3_BIN` or
`--tier3-cdp WS_URL` / `MARROW_TIER3_CDP`) for pages that require pixel rendering or screenshots:
it launches an isolated ephemeral `0700` profile with fail-closed proxy auth, syncs cookies and
storage bidirectionally with Marrow's AES-256-GCM vault, serves Marrow's `@eN` snapshots and `act`
commands, and tears down cleanly on `evict` or shutdown. When unconfigured, `--tier 3` returns a
clear error and adds zero overhead to Tier 1/2.

**CDP.** `marrowd --cdp-port N` serves full RFC 6455 WebSocket Chrome DevTools Protocol on loopback
(`127.0.0.1`), authenticated by a secret path written to `<socket>.cdp` (`mode 0600`). It supports
HTTP discovery (`/json/version`, `/json/list`, `/json/new`, `/json/close`), `Target` /
`BrowserContext` lifecycle with flattened `sessionId` routing, async push events (`Page`, `Runtime`,
`DOM`, `Network`, `Target`), and `Browser`, `Target`, `Page`, `Runtime`, `DOM` (including
`getBoxModel`), `Input`, `Network`, `Emulation`, `Accessibility`, and `Storage` domains.

## Architecture

- **Sharded worker lanes.** `marrowd` shards profiles across `N` CPU-pinned worker lanes
  (`hash(profile) % N`) with cooperative per-lane async I/O, non-blocking `wait`, and cooperative
  cancellation. Each mounted profile's DOM, JS VM, and Wasm runtime stay thread-local with zero
  cross-lane lock contention.
- **Dirty tracking & batched WAL writer.** Pure read and snapshot operations never re-encrypt or
  touch SQLite. Dirty profile snapshots are AES-256-GCM encrypted and group-committed by a dedicated
  WAL writer (`journal_mode=WAL`, `synchronous=NORMAL`) before replying, with explicit flush on
  eviction and clean shutdown.
- **Pooled HTTP/2 multiplexing.** Concurrent HTTPS requests to the same origin share pooled HTTP/2
  connections with stream multiplexing, flow control, and `GOAWAY`/`RST_STREAM` handling, alongside
  HTTP/1.1 keep-alive connection reuse.
- **Native ES modules, BigInt, WebAssembly & bytecode VM.** Script-free pages use a zero-allocation
  VM shell. Scripted pages clone a pre-booted, GC-compacted VM snapshot (`BootSnap`) and run on a
  custom bytecode VM with versioned shape/dictionary caches, inline transition caching, an O(1)
  compiler binding table, arbitrary-precision `BigInt` (`BigInt64Array`/`BigUint64Array`), optional
  resource-limited WebAssembly, and full ES Modules (`import`/`export`, live bindings, cycles,
  top-level `await`, dynamic `import()`, `<script type="module">`, and `<script type="importmap">`
  with parallel graph fetch).
- **Lazy CSS cascade & box layout.** Geometry-only CSS parser/cascade (`<style>`, `@media`,
  specificity, `!important`, `calc()`) and block/inline/flex/grid/positioned box layout cached by
  `(dom.version, viewport)` — zero CPU/RAM when geometry is not queried — powering
  `getBoundingClientRect()`, `offset*`/`client*`, `getComputedStyle()`, `elementFromPoint()`,
  `DOM.getBoxModel`, and overlay occlusion checks.
- **Modern Web APIs.** Shared `ArrayBuffer`-backed `TypedArray`/`DataView`, streaming
  `TextEncoder`/`TextDecoder`, `FormData`/`Blob`/`File` with binary/multipart `fetch()` & `XHR`,
  spec `AbortController`/`AbortSignal`, BoringSSL-backed `crypto.randomUUID()`/`getRandomValues()`,
  `structuredClone`, `ReadableStream`/`WritableStream`/`TransformStream`, `Range`/`Selection`,
  `XPathEvaluator`, `ResizeObserver`/`IntersectionObserver`, `matchMedia`, `requestAnimationFrame`,
  `ShadowRoot`, and zero-boot-cost lazy `Intl` & DOM extras.

## Marrow says what it is

Its user agent is `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`,
`navigator.webdriver` is `true`, and its TLS and HTTP/2 settings are its own. It has no browser
impersonation presets, no invented fingerprints, and no harvesting of bot-check clearance cookies.
When a site answers with a bot check, the result has `"challenge": true`. Sites that block automated
browsers will block this one.

## Security

- Cookies, storage, proxy addresses, and last pages are encrypted with AES-256-GCM.
- The vault, socket, CDP file, screenshots, replay tapes, JSONL outputs, and redirected logs are
  mode `0600`. Core dumps are off.
- Cookie values and proxy credentials are never printed or exposed in effects ledgers, error
  diagnostics, replay tapes, connector logs, CDP cookie reads/network events, or Tier-3 process
  argv. Snapshots mask password fields. Code run with `eval` can read whatever a page's own scripts
  can.
- Speculative branches are isolated from SQLite and enforce their configured egress firewall
  (`readonly` / `offline`) across page navigations, `fetch()`, `XHR`, and direct `fetch` RPCs.
- Proxies always receive host names, never resolved IP addresses. A failing proxy returns an error
  and never falls back to a direct connection.
- Pages are held to the same-origin policy, CORS, and `SameSite`. A script or WebAssembly call that
  loops forever or exceeds its memory/depth cap is stopped while the page stays readable.

## Performance (Marrow vs. Lightpanda vs. Headless Chromium)

Reproducible 4-round interleaved benchmark (`bash tools/compare_bench.sh`, full data and
methodology in [`bench/compare/RESULTS.md`](bench/compare/RESULTS.md)) on an idle 8-vCPU Linux
ARM64 VM (7.74 GiB RAM, `Cache-Control: no-store`, 100% DOM outcome verification, zero errors)
comparing integrated Marrow (`bdeac1e`), Lightpanda `1.0.11`, and Headless Chromium `161.0.8219.4`:

### 50 Concurrent Agents (4-Round Medians)

| Workload | Marrow (MCP) | Marrow (CDP) | Lightpanda `1.0.11` (CDP) | Headless Chromium `161.0.8219.4` (CDP) |
|---|---|---|---|---|
| 1. Static Read (800/800) | 5,968/s · p50 7.2 ms · 107.5 MiB PSS | **6,498/s** · p50 6.8 ms · **96.4 MiB PSS** | 1,681/s · p50 22.6 ms · 143.6 MiB PSS | 325/s · p50 151.8 ms · 944.3 MiB PSS (5,383 RSS) |
| 2. Form / Cart (600/600) | 2,776/s · p50 16.8 ms · 111.6 MiB PSS | **3,565/s** · p50 12.5 ms · **96.1 MiB PSS** | 1,384/s · p50 29.2 ms · 151.7 MiB PSS | 251/s · p50 202.9 ms · 1,206.1 MiB PSS (5,848 RSS) |
| 3. Cookies + Storage (600/600) | 3,183/s · p50 13.8 ms · 111.8 MiB PSS | **3,268/s** · p50 13.8 ms · **95.8 MiB PSS** | 735/s · p50 61.6 ms · 153.7 MiB PSS | 156/s · p50 321.6 ms · 1,314.4 MiB PSS (5,870 RSS) |
| 4. React 100-Item SPA (400/400) | **662/s** · p50 66.3 ms · 241.5 MiB PSS | 654/s · p50 65.0 ms · **221.2 MiB PSS** | 375/s · p50 108.4 ms · 229.9 MiB PSS | 178/s · p50 278.9 ms · 1,787.0 MiB PSS (6,649 RSS) |

### Cold Start, Compatibility, Token Efficiency & Native Capabilities

- **Cold start & idle**: Marrow MCP `15.3 ms` boot / `7.6 MiB` idle PSS · Marrow CDP `20.8 ms` /
  `11.6 MiB` PSS · Lightpanda `17.5 ms` / `11.0 MiB` PSS · Headless Chromium `36.3 ms` / `105.7 MiB`
  PSS (`259.3 MiB` RSS).
- **8-probe capability matrix & modern web (1-agent medians)**: **8/8 PASS** on all three engines
  (ESM + `import()`: Marrow **1,218/s** vs. Lightpanda 573/s vs. Chromium 162/s; CSS box layout:
  Marrow **1,753/s** vs. Lightpanda 686/s vs. Chromium 207/s; BigInt + 8 WebAPIs: Marrow 363/s @
  14.5 MiB vs. Lightpanda **530/s** @ 36.6 MiB vs. Chromium 120/s @ 304.2 MiB; WebAssembly + linear
  memory: Marrow **1,188/s** @ 14.5 MiB vs. Lightpanda 90/s @ 37.6 MiB vs. Chromium 84/s @ 269.9 MiB).
- **5-step agent token efficiency** (all 9 modes verified identical final state):
  `marrow-no-snapshot` **4,915 B** (~1,229 tok — **9.3x** vs. Chromium DOM, **63.3x** vs. Chromium
  AX); `marrow-interactive-diff` **5,264 B** (~1,316 tok); Lightpanda DOM 45,868 B / AX 161,460 B;
  Chromium DOM 45,863 B / AX 311,173 B.
- **Marrow native workflows**: `marrow batch` executes 256/256 verified commands in `10.8 ms`
  (**23,792 ops/s**, `14.0 MiB` PSS) with byte-identical offline `--record`/`--replay`;
  `marrow checkpoint` creates in `3.03 ms` (`1.29 MB`), restores in `2.43 ms`, forks 4 parallel
  speculative branches in `4.65 ms`, and explores all 4 in `16.37 ms` with `0/4` mutating `POST`s
  reaching the server.

## Checks

All 20 gates verified green on integrated `main`:

| # | Gate | Command | Last result |
|---|---|---|---|
| 1 | Build & C11 strict | `tools/build.sh` + `gcc -std=c11 -Wall -Wextra -Werror` | PASS (0 warnings, `-pedantic` on `native/wasm.c`) |
| 2 | Unit tests | `blood test` | 119 of 119 (incl. live Wasm checkpoint/fork zero-leak) |
| 3 | Vault | `build/vault_gate` | 10,000 profiles; read p50 13 µs / p95 24 µs, write p50 22 µs / p95 27 µs; mode `0600` |
| 4 | Transport | `tools/net_gate.sh` | 19 of 19 (HTTP/1.1, pooled HTTP/2 mux, TLS, SOCKS5 & HTTP proxies) |
| 5 | DOM and SPA | `tools/dom_gate.sh` | 42 of 42 |
| 6 | Daemon, CLI, MCP | `tools/control_gate.sh` | 75 of 75 (`-i`/`--diff` snapshots, cooperative `wait`, diagnostics) |
| 7 | Web APIs | `tools/webapi_gate.sh` | 13 of 13 (shared typed arrays, FormData/multipart, Abort, Blob, observers, Intl) |
| 8 | ES Modules | `tools/esm_gate.sh` | 11 of 11 (parallel graph, cycles, live bindings, importmap, dynamic `import()`, TLA, CORS) |
| 9 | Real-site gauntlet | `tools/gauntlet_gate.sh` | 28 of 28 (Wiki, HN, GitHub, Next.js, Vue/Svelte/Alpine, HTMX, BigInt fixtures) |
| 10 | Full CDP | `tools/cdp_gate.sh` | 80 of 80 (HTTP discovery, RFC 6455 WS, Target/Session lifecycle, push events, domains) |
| 11 | Opt-in Tier-3 | `tools/tier3_gate.sh` | 61 of 61 (subprocess supervisor, WS client, vault sync, `@eN` masking, `0600` screenshot) |
| 12 | State Effects & Idempotency | `tools/effects_gate.sh` | 49 of 49 (effects ledger, accurate `changed`, idempotency dedup & `-32009` conflict) |
| 13 | Streaming JSONL & Replay | `tools/jsonl_gate.sh` | 21 of 21 (31,579 cmds/s, 4.5 MiB backpressure RSS, byte-identical replay, 0 `AF_INET`/`AF_INET6`) |
| 14 | Unified Connectors | `tools/connectors_gate.sh` | 61 of 61 (MCP 2025-06-18, Recodeing, real `playwright-core` 1.66.1 & `puppeteer-core` 26.3.0) |
| 15 | Checkpointing & Speculative | `tools/checkpoint_gate.sh` | 71 of 71 (live restore, 4-lane parallel fork `288 ms`, mutation firewall, vault isolation) |
| 16 | WebAssembly | `tools/wasm_gate.sh` | 56 of 56 (`idle_rss_mb: 14.23`, `gc_rss_delta_mb: 2.37`, OOB/fuel/depth bounds, `--no-wasm`) |
| 17 | Scale | `tools/scale_gate.sh` | 257.8 MB peak RSS (258.8 MB sampled `< 260 MB`), 19.1 MB idle, `-5,141 KB` delta, 7,451 clicks, 0 errors |
| 18 | JavaScript (Test262 core) | `tools/t262_core.sh TEST262_DIR` | 95.96%: 32,867 of 34,250 run (incl. `BigInt`), no crashes |
| 19 | HTML parsing (html5lib) | `build/htmltests OUT FILES` | 3,531 of 3,549 (99.49%, html5lib tree-construction @ `9329e64`) |
| 20 | 50-agent MCP stress | 50-agent `duel.mjs` (4 rounds) | 2,200 of 2,200 verified, React PSS 237.0–241.9 MiB (`< 250 MiB`), `module` PASS, `box` PASS |

`test262` percentages leave out tests for features Marrow does not have. The list is `UNSUPPORTED` in
`bench/test262.blood`.

## Known gaps

- **Pixel rendering & media.** Tier 1/2 have no pixel painting, font rasterization, WebGL, video
  codecs, `<canvas>` rendering, or screenshots — use opt-in `--tier 3` when a page requires visual
  rendering or PNG capture.
- **WebAssembly post-MVP proposals.** Marrow's optional Wasm runtime implements Core 1.0 +
  sign-extension, non-trapping float-to-int, bulk memory, multi-value, reference types, and the JS /
  Streaming APIs under fuel/memory/depth bounds, and intentionally omits SIMD128, threads/atomics,
  WasmGC, exception handling, tail calls, memory64, and JIT compilation. See [`docs/wasm.md`](docs/wasm.md).
- **Zero-JIT bytecode VM trade-off.** Marrow's zero-JIT Blood/C11 VM trades peak single-thread
  compute throughput on tight JS microbenchmarks (e.g., single-agent BigInt + WebAPI loop: 363/s vs.
  V8-based Lightpanda 530/s) for much lower memory footprint, faster startup/Wasm instantiation,
  encrypted durability, and higher 50-agent concurrency.
- **Engine & parser edges.** Test262 core passes 95.96% (1,383 remaining edge failures); html5lib
  tree-construction passes 99.49% (18 remaining edge failures). No Web Workers in Tier 2, and direct
  `eval` cannot read caller local variables.
- **Checkpoint boundaries.** Checkpoints capture resting tabs at safe points; live OS sockets and
  in-flight network requests are intentionally not serialized across checkpoints (and are cancelled
  cleanly on restore).
- **CDP cookie redaction.** `Network.getCookies` and `Storage.getCookies` return full cookie
  metadata with `value: ""` and `redacted: true` so plaintext cookie secrets stay sealed in the
  AES-256-GCM vault.
- **Memory eviction.** 50 heavy pages can exceed 500 MB (e.g., react.dev alone takes ~46 MB). Above
  `--max-rss-mb` (450 by default), idle vaulted tabs are saved and unmounted, and reload on next
  use, which drops non-persisted in-memory JS state unless explicitly checkpointed.

## Layout

`assets/` logo · `skills/marrow/SKILL.md` agent skill · `vault/` encrypted profiles and cookies ·
`net/` HTTP/1.1, multiplexed HTTP/2, TLS, proxies, and offline replay tape · `js/` bytecode VM,
`BigInt`, ES modules, and WebAssembly bridge · `dom/` HTML parser, DOM, lazy CSS layout, state
effects, live checkpointing, and snapshots · `daemon/` sharded `marrowd`, full CDP, and opt-in
Tier-3 adapter · `cli/` CLI client, streaming JSONL batch, and unified connector core (MCP,
Recodeing, CDP) · `connectors/` Recodeing manifest and Playwright/Puppeteer drop-in adapters ·
`native/` C11 bindings, Wasm interpreter (`wasm.c`), and Tier-3 supervisor · `docs/wasm.md` Wasm
compatibility report · `bench/` & `bench/compare/` reproducible benchmarks · `tools/` gates.
`js/lib_*.blood` and `dom/bridge.blood` are generated from `tools/gen/*.spec`, and
`dom/prelude.blood` / `dom/intl.blood` / `dom/extras.blood` from `dom/*.js` via `tools/embed.sh`.
