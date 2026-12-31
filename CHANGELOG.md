# Changelog

All notable changes to Marrow are documented in this file. Versions follow semantic versioning and correspond to annotated git tags on `main`.

## `v0.7.0` — 2026-12-30

### Real-Website Tier-2 Rendering (`60/60` on macOS & Linux)
- **External CSS, Modern Values, Images & Full Layout/Paint (Wave 1 & Wave 2):** Added firewall/SSRF-enforced external stylesheet loading (`<link rel="stylesheet">`, `@import`, media queries, tab-shared cache), CSS custom properties (`var()`), nesting, `@layer`, `@container`, `oklch()`, `color-mix()`, `light-dark()`, `clamp()`/`min()`/`max()`, `<img>` / `background-image` / `data:` URIs / SVG / PNG / JPEG / WebP / GIF (early intrinsic sizing, screenshot-only pixel decode), `float`/`clear`, table column widths & `bgcolor`, `::before`/`::after`, `aspect-ratio`, grid areas, multi-column, mid-line span wrapping, border-color/radius, box/text-shadow, gradients, overflow clipping, transforms, `clip-path`, `mask`, `filter`, variable fonts (`fvar`/`gvar`), WOFF2, iframes, Shadow DOM styles, `window.<id>`, and native form controls.
- **Linux Fontconfig, Color Emoji, `letter-spacing` & Form Controls (PR #27):** Added runtime-loaded `libfontconfig.so.1` matching (`mw_sysfont_fc_match` with 32-slot thread-safe cache, zero link-time dependency, Chromium-matching `Arial`/`Times New Roman`/`Courier New` generics + `FcCharSetHasChar` script fallbacks), preserved `CBDT` glyph bearings (`bearingX`, `bearingY - height`) in Linux `NotoColorEmoji.ttf` subsetting, prioritized color emoji over monochrome glyphs in system text fonts (`DejaVuSans`), implemented CSS `letter-spacing` (`normal`, `px`/`em`/`rem`/`pt`, negative, inherited; `3.27%` macOS / `5.51%` Linux Chrome pixel parity), added `U+2026` -> `"..."` ellipsis fallback, and tightened list marker & checkbox/radio rendering.
- **Committed Raw Scoreboard JSON & Side-by-Side Screenshots:** Reached **`60/60` (100%)** on both Apple M4 ([`eval/render-scoreboard/macos_v070.json`](eval/render-scoreboard/macos_v070.json), blank `1280×800` screenshot `2.50 ms`) and Linux ARM64 ([`eval/render-scoreboard/linux_v070.json`](eval/render-scoreboard/linux_v070.json), blank `1280×800` screenshot `4.34 ms`), with committed side-by-side `1280×800` screenshots for Hacker News, GitHub, MDN, and Wikipedia (`eval/render-scoreboard/sites/`).

### Real-Site Speed & `v0.5.0` CDP Throughput Parity
- **Real-Site Open + Screenshot Under 2 s on Linux (PR #24):** Eliminated per-measurement `Font.data` copies via shared `FontPool` + per-page font-chain caching, inherited resolved CSS custom properties across parent frames, indexed CSS selector rules by `id`/`class`/`tag` with clean-layout reuse, and rate-limited `Sys.trim()` to idle/over-budget ticks — bringing Linux open + screenshot to `539 ms` (Hacker News), `663 ms` (MDN), `1,334 ms` (Wikipedia), `1,695 ms` (`react.dev`), and `1,776 ms` (GitHub) with `0` timeouts, `12.78 MiB` idle PSS, and `91.39 MiB` across 50 isolated tabs.
- **Restored `v0.5.0` CDP Speed + CI Regression Gate (PR #25):** Moved `ValidityState` from lazy `extras.js` into `dom/prelude.js` (eliminating 75.6% CPU spent recompiling `extras.js` on form submits), cached large indirect `eval(...)` scripts in `UnitCache`, packed immutable `BootSnap` strings/closures/constants into flat arenas (`boot_snap_clone_us` `304 µs -> 152 µs`), collapsed redundant initial DOM walks, added a pure-Node `< 22` WebSocket fallback to `bench/compare/lib/cdp.mjs`, and wired a paired A/B CI gate (`tools/perf_regression_gate.sh`) that fails CI on any `> 15%` throughput drop vs `v0.5.0` or 50-tab PSS `> 300 MiB`.

### Shorter MCP Replies & Installer Resilience
- **Compact MCP Replies by Default (PR #26):** MCP `open`, `snapshot`, `act`, and `wait` now return compact text lines (`Title | URL`, `@eN role "name" href`, `h1`, `- item`, `+`/`-`/`~` diff lines) and omit `safe_ref` by default (opt-in via `safe_refs: true` and/or `format: "json"`), cutting replies to `25%–56%` smaller than Blood Browser `v0.1.13` on identical pages while preserving secret redaction, password masking, structured security/eval envelopes, and a `2,984 B` (`<= 3,500 B`) core tool schema.
- **Resilient `install.sh` Fallback (PR #23):** `docs/install.sh` now automatically falls back to the latest published release containing the host's platform tarball if the newest tag lacks one (with full `SHA256SUMS` verification and CI coverage).

## `v0.6.1` — 2026-12-30

### Security
- **Single-Use HTTP `approval_token` Enforcement (`dom/tab.blood`, `daemon/worker.blood`, PR #8):** Fixed a policy bypass in `v0.6.0` where a single HTTP `approval_token` allowed an `act eval` loop or a single `click` handler issuing multiple `fetch`/XHR/navigation requests to execute every matching POST instead of at most one. All three HTTP `require_approval` checks now enforce `!t.guard[0].approval_consumed` and immediately drop consumed tokens from `hub.policy` after batch steps, popup opens, and job completion. Added regression tests in `tools/judge/guardian.js` covering a 5-POST `act eval` loop (expected: `1` POST + `-32017`) and a single `click` firing 3 POSTs (expected: `1` POST + `-32017`), plus replay rejection.

### Rendering & Layout Parity (`dom/layout.blood`, `dom/paint.blood`, PR #6)
- **Inter-Inline Whitespace Preservation:** Preserved collapsed inter-element spaces (`<span>here</span> tail` and `<span>here</span> <span>tail</span>`) across layout, measurement, and UTF-16 `Range.getClientRects` offsets (`0.0 px` vs Chrome 159).
- **HTML Default Centering & Table Reset:** Added Chrome-matching default centering for `<center>`, `align="center"`, `<th>` (bold + centered), `<button>`, and submit/button/reset `<input>` labels, and reset inherited `<center>` / `align="center"` (`-webkit-center`) alignment back to `start` on `<table>` so centered page tables (such as Hacker News) do not center cell text while preserving author CSS `text-align` inheritance.
- **Default Link Styling:** Gave `<a href>` default `#0000ee` color and pixel-snapped underline in Tier-2 native paint and `getComputedStyle`.

### Release Pipeline (`.github/workflows/release.yml`)
- **Non-Blocking macOS Attachment:** Decoupled Linux release and multi-arch GHCR container publishing (`ghcr.io/new1direction/marrow:latest`) from hosted macOS runner availability; `release` and `docker` now publish as soon as Linux builds pass, and `attach-macos` merges and uploads `marrow-<tag>-darwin-arm64.tar.gz` + updated `SHA256SUMS` whenever a macOS build completes (or via local fallback).

## `v0.6.0` — 2026-12-30

### Four Standalone Pure-Blood Engine Libraries (`libs/`, Zero Runtime FFI)
- **[`marrow-intl`](libs/marrow-intl/README.md) (`marrow-intl-v0.1.0`):** Pure-Blood ECMA-402 `Intl` (`Locale`, `NumberFormat`, `DateTimeFormat`, `Collator`, `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`) backed by pinned `CLDR 48.2.0`, `tzdata2026a`, and `UCD 17.0.0` (`15/15` Chrome 159/161 parity; `882/1,179` executed Test262 `intl402` with `2,256` unsupported skipped).
- **[`marrow-encoding`](libs/marrow-encoding/README.md) (`marrow-encoding-v0.1.0`):** Complete WHATWG Encoding Standard (`TextDecoder`/`TextEncoder`, streaming decode/encode, HTML `<meta charset>` prescan, BOM/HTTP/script/form/XHR/Blob decoding; `17/17` Chrome 159/161 parity, `4,142/4,217` WPT `encoding` subtests, `8/8` WPT `<meta charset>`).
- **[`marrow-shape`](libs/marrow-shape/README.md) (`marrow-shape-v0.1.0`):** Pure-Blood OpenType/TrueType parser, UAX #9 BiDi, GSUB/GPOS shaping (Latin, Arabic, Hebrew, Devanagari, Thai, CJK, emoji ZWJ), line layout, hit-testing, `FontFace`/`@font-face`, and daemon-shared `SwarmFontCache` (`16/16` exact `0.00 px` vs HarfBuzz `15.2.0`; `11/11` macOS Chrome 159 parity; `7/10` Linux Chrome 161).
- **[`marrow-raster`](libs/marrow-raster/README.md) (`marrow-raster-v0.1.0`):** Pure-Blood CPU 2D Canvas/OffscreenCanvas rasterizer (paths, winding, strokes, gradients, Porter-Duff/CSS blend modes, TrueType glyph outline rasterization, RFC 2083 PNG encoder; `7/7` Chrome 159/161 pixel parity, `61/90` WPT `html/canvas/element/` files / `94/123` subtests).
- Each library ships standalone with tested `package.blood` Git install snippets and `0` runtime FFI dependencies.

### Native Tier-2 Screenshots & CSS `text-align` (LTR / RTL)
- **Native Tier-2 PNG Screenshots:** Added pure-Blood `marrow screenshot --native` and CDP `Page.captureScreenshot` powered directly by `marrow-shape` + `marrow-raster` (zero Chromium, zero CoreText/FreeType/HarfBuzz/Skia), along with committed multilingual comparison fixture [`tools/verify/fixtures/multilingual_comparison.html`](tools/verify/fixtures/multilingual_comparison.html) and generator [`tools/verify/render_multilingual_comparison.mjs`](tools/verify/render_multilingual_comparison.mjs).
- **CSS `text-align` & Per-Line Inline Alignment:** Implemented cascaded `text-align` (`left`, `center`, `right`, `start`, `end`, `justify`) across LTR and RTL block containers with `getComputedStyle().textAlign` and independent per-line alignment for `<br>` inside inline elements (`<span>`, `<a>`), soft-wrapped wider later lines, sibling wraps, and atomic `inline-block` children (`0.0 px` left/right parity vs Chrome 159 across all 11 shape parity suites) while keeping stripped Linux ARM64 `marrowd` at `9.94 MiB`.

### Release Pipeline & Benchmarks
- **Resilient Automated Release Pipeline (`.github/workflows/release.yml`):** Upgraded macOS ARM64 release builds to `macos-26` with an automatic `macos-15` fallback job using distinct artifact names (`dist-darwin-arm64-26` / `dist-darwin-arm64-15`), enforced `minos 15.0` (`otool -l`) + `-mmacosx-version-min=15.0`, added end-to-end stripped-binary verification (`tools/release_smoke.sh`: `--version`, `Intl`, `TextDecoder('shift_jis')`, `screenshot --native`), and gated GHCR `:latest` container publishing on GitHub Release publication.
- **Fair 10-Run Fresh-Process Benchmarks:** Published 10-run fresh-process cold-start medians for the four-library multilingual workload on Apple M4 ([`bench/compare/four_libs_m4_results.json`](bench/compare/four_libs_m4_results.json)) and Linux ARM64 ([`bench/compare/four_libs_linux_results.json`](bench/compare/four_libs_linux_results.json)).

## `v0.5.0` — 2026-12-29

### Spec Compliance & Engine Throughput
- **100% of Tested Test262 Core & Expanded ES2025:** Reached **34,250/34,250** (100.00% of tested; `3,665` unsupported skipped) Test262 Core and **35,844/35,844** (100.00% of tested; `2,071` unsupported skipped — `UNSUPPORTED` in [`bench/test262.blood`](bench/test262.blood)) Expanded ES2025 with `0` failures (`tools/t262max_gate.sh`), adding TypedArray intrinsic/GC/detached-buffer hardening, static `.rodata` Unicode 17.0.0 tables (`js/unicode_data.blood`, 0 B per-VM heap), RegExp `/v` `unicodeSets` + `\A`/`\z`/`\Z`, mapped `arguments`, Proxy invariants, `AsyncGenerator`/`for-await-of`, and full Unicode string casing & normalization.
- **>1,133 React Tasks/s (<173 MiB PSS) on Linux ARM64 & >1,615 React/s on Apple M4:** Optimized VM hot paths, DOM bridge, unit cache, and daemon worker lanes to deliver **1,133.7/s @ 172.8 MiB PSS** (CDP) and **1,092.7/s @ 194.7 MiB PSS** (MCP) on 8-vCPU Linux ARM64 ([`bench/compare/RESULTS.md`](bench/compare/RESULTS.md)), and **1,615.5/s @ 223.6 MiB `phys_footprint`** (CDP) / **1,457.8/s** (MCP) natively on Apple M4 `darwin/arm64` ([`bench/compare/M4_AIR_RESULTS.md`](bench/compare/M4_AIR_RESULTS.md)).

### Stage 2: Swarm Efficiency, Quiescence & Egress Firewall
- **CoW Auth/Session Forking, Shared Caches & Origin Rate-Limiter (`tools/cowcache_gate.sh`):** Added immutable AES-256-GCM `SessionSeed` snapshots (`marrow session freeze|fork|release`, `0.45 µs`/worker, `readonly`/`write_allowed` verb scopes + origin scopes), RFC 9111 SSRF-checked `SharedAssetCache` (`net/shared_cache.blood`, 95% public asset hits, 0 private leaks), immutable compiled-JS `UnitCache` (`js/unit_cache.blood`, 92.7% hits), and adaptive per-origin rate-limit scheduling (`429` / `Retry-After`).
- **Deterministic Quiescence & Network-First API Observation (`tools/quiesce_gate.sh`):** Added `act --settled` (`dom/quiesce.blood`) waiting natively for network/microtask/rAF/short-timer/DOM quiescence without polling, plus `observe api` and MCP tools `api_subscribe`, `api_drain`, `api_clear` (`dom/api_observe.blood`, secret-redacted bounded ring buffer).
- **Capability-Scoped Swarm Egress Firewall & Taint Wrapping (`tools/firewall_gate.sh`):** Added `net/firewall.blood` enforced before DNS/TCP dial across redirect hops (`evilConns=0`), transactional dry-run/approval commit gate (`marrow firewall policy|pending|approve|reject|ledger`), SHA-256 idempotency ledger, and `--taint-wrap` untrusted-content boundary isolation (`dom/taint.blood`).

### Stage 3: Platform Hardening, Tier-2 Visual SoM & Multi-Agent Trace Hub
- **Nested/Cross-Origin Iframes, Encrypted IDB + `BroadcastChannel` & Web Workers (`tools/platform_gate.sh`, 73/73):** Hardened nested/cross-origin iframe execution & `postMessage`, encrypted `IndexedDB` with cross-tab `BroadcastChannel`, and firewall-enforced cooperative Web Workers (`evilConns=0`, `evilBytes=0`).
- **CSS Flex/Grid Occlusion & Tier-2 Visual Set-of-Marks (`tools/visual_gate.sh`, 15/15):** Added CSS Flex/Grid geometry, `elementFromPoint`/`elementsFromPoint`, `--check-occlusion` blocker diagnostics, headless Canvas 2D framebuffer with coordinate clamping, and `<4 ms` zero-Chromium Tier-2 SoM SVG (`~2.0 ms`) & RFC 2083 PNG (`~3.4–3.8 ms`) capture via `marrow visual` and the 31st MCP tool `visual`.
- **Multi-Agent Causal `.marrowtrace` Hub & Offline HTML Inspector (`tools/tracehub_gate.sh`, 39/39):** Added `marrow trace swarm-merge`, `marrow trace swarm-verify` (SHA-256 chain verifier), secret redaction, and self-contained offline HTML/SVG timeline inspection (`marrow trace inspect -o`).

### Benchmarks & Verification
- Published reproducible Linux ARM64, native Apple M4, protocol-matched 15-task WebArena CDP & MCP ([`eval/agent-eval/COMPARE_REPORT.md`](eval/agent-eval/COMPARE_REPORT.md)), and real autonomous `claude-sonnet-4-6` 15-task LLM ([`eval/agent-eval/AGENT_EVAL_REPORT.md`](eval/agent-eval/AGENT_EVAL_REPORT.md)) benchmarks across 53 verified gates and **289/289** `blood test`.

---

## `v0.4.0` — 2026-12-28

### Native macOS Apple Silicon & Enforceable Chromium Conformance
- **Native `darwin/arm64` Support (`tools/darwin_gate.sh`, 30/30):** Added native macOS 15+ Apple Silicon builds (`package.blood` `macos: Link`, Mach `task_info` RSS/heap, `O_CLOEXEC` self-pipes, `kqueue` Tier-3 `SIGKILL` watchdog with 0 orphans, `/etc/ssl/cert.pem` root loading, `macos-15` release CI, and `docs/install.sh` macOS support).
- **Enforceable `pkg/verify` & Chromium Conformance Gate (`docs/verification.md`):** Integrated Blood `0.0.25` `pkg/verify` (`test_only: true`, zero release binary leakage audited by `tools/verify/binary_audit.mjs`), `tools/verify_gate.sh` (`doctor`, `quick`, `full`, `replay`, `audit`), 5-family live Tier-2 vs pinned Chromium parity (`1,470/1,470` `dom_moves_parity`), 10-mutant + 1-control harness, 15/15 tamper suite, paired A/A+A/B bench runner, and CI `verify-pr` contract coverage gate.
- **Security & Agent Primitives:** Added high-confidence secret redactor (`dom/redact.blood`), DOM-verified safe snapshot refs (`snap-ref:` + `--geometry`), authenticated HTTPS/SOCKS5 proxies, and `marrow bookmarks import`.

### Pure-Blood Open-Web Mastery & Phase-8 Engine Upgrades
- **Adaptive JS Heap, Relief GC, Deadlines & Pure-Blood RFC 7932 Brotli (`tools/heapnet_gate.sh`, 30/30):** Added `--max-tab-heap-mb` (`96 -> 32 MiB` scaling), post-compile source release, 60% relief GC + dead-pool trimming (cutting `scale_gate.sh` peak RSS `258.3 -> 235.3 MB`), bounded subresource deadlines (`4000 ms` / `10000 ms`), HTML5 `report()` re-entrancy guard, and zero-C-dep RFC 7932 Brotli (`net/brotli.blood`, `net/brotli_dict.blood`).
- **100.00% `html5lib` & React 18/19 SSR Hydration Fidelity (`tools/hydration_gate.sh`, 21/21):** Achieved `3,549/3,549` (100.00%) `html5lib` tree construction, exact comment-split text nodes, SVG/MathML namespaces, inert `<template>` + `import_from()`, `TreeWalker`/`NodeIterator`, WHATWG local-name validation, and raw `<noscript>` serialization.
- **Custom Elements v1, Constructable CSSOM, `URLPattern` & Compression Streams (`tools/customelem_gate.sh`, 21/21):** Added lazy Custom Elements v1 registry + `attachInternals()` / `CustomStateSet` / ARIAMixin, Constructable `CSSStyleSheet` & `adoptedStyleSheets` (`:host` cascade + `--sanitize`), writable `Element.part`, `CSS.supports`/`escape`, `URLPattern`, `CompressionStream`/`DecompressionStream`, `scheduler`, and `PerformanceObserver`.
- **Open-Web Burn-Down & JS Engine Milestones:** Added RFC 7541 H2 `SETTINGS_HEADER_TABLE_SIZE=0`, idempotent GET/HEAD retry, headless Canvas 2D metrics, O(1) `HTMLStyleElement.sheet` (`tools/sitezero_gate.sh`), circular ESM, safe call-stack trampoline, `WeakRef`/`FinalizationRegistry`, ES2025 built-ins (`tools/jsengine_gate.sh`), tested Test262 Core climb to 99.93% (`34,227/34,250`; `3,665` unsupported skipped), 100-site honest-UA live open-web audit ([`docs/web_audit.md`](docs/web_audit.md)), and raised shared Tier-1 fetcher connection cap to 2,048.

---

## `v0.3.0` — 2026-12-28

- **Multi-Arch Distroless OCI Container & Automated Release Pipeline (`tools/distro_gate.sh`, [`docs/platforms.md`](docs/platforms.md)):** Shipped non-root `UID 10001` `--read-only` distroless `Dockerfile` (`linux/arm64` 17.09 MiB, `linux/amd64` 16.69 MiB compressed with native cross-compilation) and `.github/workflows/release.yml` for GitHub Releases, `ghcr.io/new1direction/marrow`, and guarded npm/PyPI publishes.
- **Fail-Closed BoringSSL TLS/mTLS + Bearer RPC & Portable `.marrowprofile` Bundles (`tools/cluster_gate.sh`, 31/31):** Added `marrowd --listen` (TLS 1.2/1.3, optional mTLS, constant-time Bearer, multiplexed stream + HTTP/1.1 `POST /rpc`, remote server-path isolation) and `marrow profile export|import` (mode-`0600` AES-256-GCM PBKDF2-HMAC-SHA256 bundles for cross-master-key pod mobility).
- **Wasm SIMD128, Web Workers, Depth-4 Iframes & Framework Starters:** Added Fixed-Width Wasm SIMD128 (`native/wasm.c`), cooperative per-lane Web Workers, depth-4 nested & module iframes, `<dialog>` + Popover API (`tools/openweb_gate.sh`), 5 verified framework starters ([`examples/`](examples/README.md), `tools/ecosystem_gate.sh`), and the initial 3-engine protocol-matched WebArena benchmark (`tools/compare_eval.sh`).

---

## `v0.2.0` — 2026-12-28

- **3-Second Install, `marrow doctor --json` & Progressive MCP Profiles (`tools/onboarding_gate.sh`, 27/27):** Added fail-closed SHA-256 `docs/install.sh`, 100% read-only `marrow doctor`, and progressive MCP profiles (`--profile core|standard|full`, `marrow://tools/catalog`, on-demand `tools/call`).
- **Swarm Ops & Durable Vault State (`tools/swarmops_gate.sh`, 29/29):** Added atomic exclusive profile pools & constant-time 128-bit fencing leases (`marrow lease`, `-32018`), atomic 1-to-N speculative fan-out (`checkpoint fork --count N`, `discard-all`), and AES-256-GCM durable checkpoints (`--durable`) & durable idempotency surviving `SIGKILL`.
- **Zero-Dependency Native SDKs (`tools/sdk_gate.sh`, 115/115):** Shipped [`@marrow/sdk`](sdk/js/README.md) (TypeScript/JS ESM + `index.d.ts`) and [`marrow-browser`](sdk/python/README.md) (Python sync + `AsyncMarrow`) with lazy startup, 1-socket multiplexing, cancellation propagation, and OpenAI / Anthropic / Vercel AI tool adapters.
- **Endurance & CI Budgets:** Added 1,000-step marathon (`tools/marathon_gate.sh`), 64×10 swarm capacity (`tools/swarm_capacity_gate.sh`), startup/footprint regression budgets (`tools/budget_gate.sh`), and GitHub Actions CI (`.github/workflows/ci.yml`).

---

## `v0.1.0` — 2026-12-28

- **Initial Public Release (Apache-2.0):** Pure Blood + C11 headless agent browser (`marrowd` + `marrow`) with 10,000-profile AES-256-GCM SQLite WAL vault, zero-JIT 2-tier PIC bytecode VM + ES Modules + `BigInt` + optional C11 Wasm interpreter, Tier 1/2/3 execution model, pooled HTTP/2, full RFC 6455 WebSocket CDP, unified MCP/Recodeing/Playwright/Puppeteer connectors, Shadow DOM + iframes + WebSocket + SSE + encrypted IndexedDB, Guardian prompt-injection sanitizer + declarative session policy + `--dry-run`/`preview`, policy-driven Tier-2 <-> Tier-3 auto-escalation with Tier-3 parity, honest human-interactive `auth mint`, semantic locators, Markdown/table read modes, streaming JSONL batch + deterministic offline replay, `.marrowtrace` time-travel flight recorder, loopback Prometheus `/metrics`, and the 40-task offline-verified agent evaluation bundle ([`eval/agent-eval/EVAL_REPORT.md`](eval/agent-eval/EVAL_REPORT.md)).
