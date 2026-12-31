# Marrow Architecture

Marrow is a headless browser designed from scratch for AI agents and multi-agent swarms in Pure Blood `0.0.25` and strict ISO C11 (`-std=c11 -Wall -Wextra -Werror`), running natively on Linux (`x86_64` / `aarch64`) and macOS Apple Silicon (`darwin/arm64`).

```text
  CLI / MCP / SDKs / CDP / Remote TLS+mTLS
                      │
              ┌───────▼───────┐
              │  marrowd      │  Single non-blocking reactor (Unix 0600 + optional TLS/mTLS + CDP + /metrics)
              │  Reactor Hub  │  Atomic Leases · Policy · Swarm Firewall · CoW Seeds · Shared Asset & Unit Caches
              └───────┬───────┘
        hash(profile) % N worker lanes (thread-local DOM / JS VM / Wasm, zero cross-lane locks)
      ┌───────────────┼───────────────┐
      ▼               ▼               ▼
  [Lane 0]        [Lane 1]  ...   [Lane N-1]    Cooperative poll loop: HTTP/1.1+H2, Brotli, WS, SSE, Iframes, Workers
      └───────────────┬───────────────┘
                      ▼
          Batched SQLite WAL Writer (AES-256-GCM encrypted vault.db, mode 0600, 10,000+ profiles)
```

---

## 1. Execution Tiers & Auto-Escalation

| Tier | Runtime | Purpose & Overhead |
|---|---|---|
| **Tier 1** | Pure Blood HTTP/1.1 + pooled HTTP/2 (`net/`) | Direct `fetch` RPCs and script-free pages. Zero DOM/JS allocation; full cookies, proxy, Brotli, and policy enforcement. |
| **Tier 2** | Native Blood + C11 HTML5/DOM/CSS/JS/Wasm (`dom/`, `js/`, `native/`) | Executes modern SPAs (React 18/19 SSR hydration, Vue/Svelte/Lit, Shadow DOM, nested/cross-origin iframes, WebSocket, SSE, encrypted `IndexedDB`, cooperative Web Workers, Wasm SIMD128, Tier-2 Visual SoM) with **zero Chromium**. |
| **Tier 3** *(opt-in)* | Native Blood + C11 CDP supervisor (`daemon/heavy.blood`, `daemon/heavy_parity.blood`, `native/heavy.c`) | Strictly opt-in (`--tier3-bin` or `--tier3-cdp`) for full pixel painting, WebGL, inline PDFs, screenshots, or human-interactive `auth mint`. Adds zero overhead when unconfigured. |

### Tier-2 <-> Tier-3 Auto-Escalation & Parity
- With `--auto-escalate` (or `--tier auto-escalate`, `--require-visual`, `--escalate-domains`), `daemon/escalate.blood` detects WebGL/canvas-heavy UIs (`canvas_ui`), nested iframes exceeding Tier-2's depth-4 cap or inside cross-origin frames (`nested_iframe`), cross-origin/opaque `<script type="module">` child frames (`module_iframe`), `application/pdf`, `challenge: true` bot gates, and configured domains.
- Escalated Tier-3 tabs sync cookies and storage bidirectionally with the AES-256-GCM vault and preserve Marrow's full Tier-2 CLI/MCP surface via `daemon/heavy_parity.blood` (`--sanitize`, `--untrusted-boundaries`, semantic locators piercing open `ShadowRoot`s & recursive same-origin iframes, `--format markdown|tables`, `-i`, and cross-tier `--diff`).
- On the next ordinary navigation, `--auto-demote` (default `on`) automatically tears down the Tier-3 subprocess (via `PR_SET_PDEATHSIG` on Linux or an async-signal-safe `kqueue` + parent-death pipe watchdog on macOS) and returns to zero-Chromium Tier 2.

---

## 2. Multi-Process Crash Isolation, Worker Pool & Daemon Reactor

- **Coordinator + isolated worker processes (`daemon/pool.blood`, `--worker-procs`, `--isolate-tabs`):**
  - By default (`--worker-procs 8`), `marrowd` runs a lightweight Coordinator parent (handling external sockets, SQLite WAL commits, Tier-1 fetches, and global single-use approvals / firewall / leases / profile locks / origin rate limits) plus a lazy pool of isolated worker child processes: `1` idle worker at startup (`< 16 MiB` Linux PSS), scaling up to `8` as tabs open (`50` React tabs `< 300 MiB` Linux PSS, `>= 43/49` survival on a worker crash). Pass `--isolate-tabs` to dedicate one worker process per tab (`49/49` survival, automatically reclaiming empty workers on `evict`), or `--worker-procs 0` for legacy single-process mode.
  - **What is preserved vs. lost in a crash:** When a worker dies (`SIGKILL`, OOM, or panic), every in-flight request fails immediately with `-32025` (`replayed: false`) — Marrow **never** automatically replays clicks, form submits, or purchases. **Preserved from the encrypted vault:** last URL, cookies, and committed `localStorage`/`sessionStorage`/`IndexedDB`. **Lost in a crash:** unsaved in-memory JS variables/closures, unsaved form field drafts, uncommitted DOM mutations, and in-flight network/action state. The agent's next reply explicitly sets `tab_restored: true`, `unsaved_state_lost: true`, and `recovery_notice` (and prepends a `[WARNING: ...]` banner in MCP).
  - **Crash-loop protection & culprit isolation:** Innocent neighboring tabs from a dead worker restore immediately onto healthy shared worker(s), away from the running tab that crashed. The culprit tab is moved to its own dedicated isolated worker and reopened after increasing exponential backoff (`500 ms -> 1.5 s -> 4 s -> 10 s`). If it crashes **twice within 60 seconds**, Marrow stops automatic reopens, quarantines the tab with `-32026` (`crash_loop_quarantined`) explaining why, and clears quarantine once the agent calls `open` with a different URL.
- **Single non-blocking reactor (`daemon/reactor.blood`):** Services the private `0600` Unix socket, optional fail-closed BoringSSL TLS/mTLS + Bearer listener (`--listen`, `0` extra threads), loopback RFC 6455 WebSocket CDP (`--cdp-port`), and optional loopback Prometheus `/metrics` + `/healthz` (`--metrics-port`, `0` extra threads).
- **CPU-pinned worker lanes (`daemon/worker.blood`):** Profiles shard deterministically across `N` worker lanes (`hash(profile) % N`). Each mounted tab's DOM, CSS layout, JS VM, and Wasm instance stay strictly thread-local with zero cross-lane lock contention.
- **Cooperative async multiplexing:** HTTP subresources, `WebSocket`, `EventSource`, child iframes, cooperative Web Workers, `wait`, and `act --settled` share one per-lane event loop (`Sys.poll`), so waiting or slow pages never block sibling profiles on the same lane. Cooperative cancellation (`cancel` RPC / `notifications/cancelled`) aborts in-flight work cleanly.
- **Adaptive memory governance (`daemon/state.blood`):** `--max-tab-heap-mb` (default `96` MiB on light loads) scales smoothly down to `--js-heap-mb` (default `32` MiB) as live tabs or daemon RSS increase, paired with post-compile script-source release, 60% relief GC, dead-pool trimming, and LRU eviction of idle vaulted tabs above `--max-rss-mb` (default `450` MiB).

---

## 3. Dirty-Tracked Encrypted WAL Vault & CoW Auth Forking

- **Single SQLite WAL vault (`vault/store.blood`):** Stores 10,000+ isolated profiles in one `0600` database (`journal_mode=WAL`, `synchronous=NORMAL`). Pure reads and snapshots never re-encrypt or touch SQLite. Dirty profile snapshots (cookies, `localStorage`, `sessionStorage`, `IndexedDB`, proxy config, last URL, durable checkpoints, durable idempotency receipts) are AES-256-GCM encrypted and group-committed by a dedicated WAL writer before replying, with explicit flush on `evict` and `SIGTERM`.
- **Copy-on-Write Auth/Session Forking (`vault/cow_session.blood`):** `marrow session freeze` captures an authenticated profile into an immutable AES-256-GCM `SessionSeed` (`MRWSEED\0`, mode `0600`). `marrow session fork` spawns isolated per-worker `CowOverlay` instances in O(1) (**`0.45 µs`/worker**), enforcing `VerbScope` (`readonly` vs `write_allowed`) and optional `origin_scope` while isolating all writes from the frozen seed and sibling workers.
- **Portable `.marrowprofile` Bundles (`vault/portable.blood`):** Exports/imports complete profile state across independent pods with distinct `MARROW_MASTER_KEY`s using an independent PBKDF2-HMAC-SHA256 passphrase (`100,000` iters) + 32-byte authenticated header AAD + AES-256-GCM.

---

## 4. Networking, Pure-Blood Brotli & Shared Caches

- **Pooled HTTP/2 & HTTP/1.1 (`net/client.blood`, `net/hpack.blood`, `daemon/fetcher.blood`):** Reuses pooled multiplexed HTTP/2 connections (RFC 7541 HPACK with `SETTINGS_HEADER_TABLE_SIZE=0`, flow control, `GOAWAY`/`RST_STREAM`, idempotent `GET`/`HEAD` retry) alongside HTTP/1.1 keep-alive pools (shared Tier-1 cap: 2,048 connections).
- **Pure-Blood RFC 7932 Brotli (`net/brotli.blood`, `net/brotli_dict.blood`):** Zero-C-dependency Brotli (`br`) decoder with the exact 122,784 B Appendix A static dictionary, all 121 transforms, 32 MiB decompression-bomb cap, and zero-progress loop guards, negotiating `Accept-Encoding: gzip, deflate, br` over HTTP/1.1 and HTTP/2.
- **Bounded Subresource Deadlines:** Prevents stalled third-party scripts from blocking page open (`subresource_ms=4000`, `subresource_budget_ms=10000`).
- **Shared Public Asset Cache & Origin Rate-Limiter (`net/shared_cache.blood`):** Content-addressed RFC 9111 cache for public static `GET 200 OK` assets (JS/CSS/Wasm, keyed by `(canonical_url, etag_or_sha256)`). Strictly checks SSRF/policy before lookup and refuses private, cookie-bearing, or uncacheable responses (`95%` hit rate, `0` private leaks). Paired with an adaptive per-origin rate-limit scheduler honoring `429` / `Retry-After`.
- **Authenticated Proxies & Real-Time Transports (`net/proxy.blood`, `net/ws.blood`, `net/sse.blood`):** HTTP, HTTPS, and SOCKS5 proxies (always forwarding hostnames, fail-closed on errors); cooperative in-page RFC 6455 `WebSocket` and W3C `EventSource` (SSE).

---

## 5. Zero-JIT PIC Bytecode VM, `UnitCache` & ES2025 Runtime

- **Script-free fast path & `BootSnap`:** Script-free pages allocate a zero-overhead VM shell. Scripted pages clone a pre-booted, GC-compacted `BootSnap` (`~210 µs`).
- **2-Tier Polymorphic Inline Caches (`js/ic.blood`, `js/vm.blood`):** Monomorphic inline slots upgrade to 4-way `PolyPic` and megamorphic fallback, invalidated by shape and prototype-epoch counters, alongside super-op bytecode fusions, pre-sized allocations, fast `BigInt` limbs, and safe deep call-stack execution (`MAX_DEPTH=300`, `MAX_FRAMES=6000`, zero-C-stack iterative trampoline for `.Bound`/`call`/`apply`).
- **Content-Addressed Immutable `UnitCache` (`js/unit_cache.blood`):** Bounded `<= 16 MiB` LRU cache keyed strictly on `(SHA-256(source_bytes), strict_mode, is_module)`, storing **only immutable compiled bytecode/constant templates** (`92.7%` hit rate). Zero closures, heap objects, inline caches, or profile pointers are shared; each tab binds into its own isolated `Heap` / `Vm`.
- **100% of Tested Test262 Core & Expanded ES2025:** Passes **34,250/34,250** tested Core (`3,665` unsupported skipped) and **35,844/35,844** tested Expanded ES2025 (`2,071` unsupported skipped — `UNSUPPORTED` in [`bench/test262.blood`](../bench/test262.blood)), with complete ES Modules (`js/module.blood`: ECMA-262 circular ESM SCC `cycle_root` + hoisted exports, `<script type="importmap">`, dynamic `import()`, top-level `await`), GC-swept `WeakRef`/`FinalizationRegistry`, static `.rodata` Unicode 17.0.0 tables (`js/unicode_data.blood`, 0 B per-VM heap), RegExp `/d` & `/v` `unicodeSets`, mapped `arguments`, Proxy invariants, `AsyncGenerator`/`for-await-of`, ES2025 `Set`/`Object.groupBy`/`Promise.try`/`Array.fromAsync`/`RegExp.escape`/`Math.sumPrecise`, and direct/indirect `eval`.

---

## 6. HTML5 Parser, Modern DOM, CSS Layout & Tier-2 Visual SoM

- **100.00% `html5lib` & React 18/19 SSR Hydration (`dom/token.blood`, `dom/parse.blood`, `dom/tree.blood`):** `3,549/3,549` live `html5lib` tree construction, comment-split text nodes + `normalize()`/`wholeText`, SVG/MathML side-table namespaces, inert `<template>` + `import_from()`, `TreeWalker`/`NodeIterator`, WHATWG local-name validation, and raw `<noscript>` serialization.
- **Modern Platform APIs:** Lazy Custom Elements v1 + `attachInternals()`/`CustomStateSet`/ARIAMixin (`dom/custom_elements.blood`), Constructable `CSSStyleSheet`/`adoptedStyleSheets` (`dom/cssom.blood`) + O(1) `HTMLStyleElement.sheet`, `URLPattern` (`dom/url_pattern.blood`), `CompressionStream`/`DecompressionStream`, `<dialog>` + Popover API, nested & cross-origin iframes (`dom/iframe.blood`, `MAX_FRAME_DEPTH=4`, `MAX_FRAMES=64`, `postMessage`), Shadow DOM `<slot>` projection & `composedPath()`, encrypted `IndexedDB` (`vault/idb.blood`, `dom/idb.js`) + `BroadcastChannel`, and firewall-enforced cooperative Web Workers (`dom/worker_api.blood`, `MAX_WORKERS=8`, `0` extra OS threads).
- **Lazy CSS Layout, Occlusion & Tier-2 Visual SoM (`dom/layout.blood`, `dom/canvas.blood`, `dom/visual.blood`):** Geometry-only CSS cascade (`<style>`, Shadow DOM `:host`, `@media`, specificity, `!important`, `calc()`) and block/inline/Flex/Grid/positioned layout cached by `(dom.version, viewport)` — zero cost when geometry or `--sanitize` is unused. Powers `getBoundingClientRect()`, `getComputedStyle()`, `elementFromPoint()`/`elementsFromPoint()`, `check_occlusion`, `DOM.getBoxModel`, headless Canvas 2D metrics & framebuffer, and `<4 ms` zero-Chromium Set-of-Marks SVG (`~2.0 ms`) & RFC 2083 PNG (`~3.4–3.8 ms`) capture.
- **Agent Grounding Primitives:** Semantic locators (`dom/locator.blood`), safe `snap-ref:` guards (`dom/snapshot.blood`), zero-JS CommonMark & structured JSON tables (`dom/markdown.blood`), deterministic `act --settled` quiescence (`dom/quiesce.blood`), and network-first `observe api` (`dom/api_observe.blood`).

---

## 7. Checkpoints, Speculative Fan-Out, Replay & Multi-Agent Traces

- **Live & Durable Checkpoints (`dom/checkpoint.blood`):** Live checkpoints snapshot DOM, refs, JS heap, `IndexedDB`, relative timers, cookies, storage, and Wasm memory/tables/globals; `--durable` persists encrypted serializable state in `vault.db` (16/profile LRU) across `SIGKILL`.
- **1-to-N Speculative Fan-Out:** `checkpoint fork --count N` clones `1..32` branches round-robin across worker lanes in one atomic call (`0` SQLite writes) under a `readonly` or `offline` egress mutation firewall (`-32015`).
- **Offline Replay & Causal Swarm Traces (`net/replay.blood`, `cli/trace.blood`, `cli/swarm_trace.blood`):** Mode-`0600` secret-scrubbed tapes replay byte-identically with `0` `AF_INET`/`AF_INET6` sockets. `trace swarm-merge` combines multi-worker `.marrowtrace` files into one tamper-evident SHA-256 causal DAG with an offline self-contained HTML/SVG timeline inspector.

---

## 8. Native CDP & Optional WebAssembly (+ SIMD128)

- **Chrome DevTools Protocol (`daemon/cdp.blood`):** Loopback RFC 6455 WebSocket server (`127.0.0.1`, secret path in mode-`0600` `<socket>.cdp`) with `/json/version`, `/json/list`, `/json/new`, `/json/close`, `Target`/`BrowserContext` flattened `sessionId` routing, async push events, and 10 domains (`Browser`, `Target`, `Page`, `Runtime`, `DOM`, `Input`, `Network`, `Emulation`, `Accessibility`, `Storage`), backing Marrow's `playwright-core` and `puppeteer-core` adapters ([`connectors/README.md`](../connectors/README.md)).
- **Optional WebAssembly (`native/wasm.c`, `js/wasm.blood`):** Pure ISO C11 (`-pedantic`) interpreter implementing Core 1.0 + sign-extension, non-trapping float-to-int, bulk memory, multi-value, reference types, Fixed-Width SIMD128 (`v128`/`0xFD`), and JS/Streaming APIs. Lazily initialized (`0` idle overhead on non-Wasm pages), resource-bounded (16 MiB module, 256 pages, 65,536 stack, 512 depth, cooperative fuel), checkpoint-isolated, and disableable via `--no-wasm` / `MARROW_NO_WASM=1`. See [`docs/wasm.md`](wasm.md).
