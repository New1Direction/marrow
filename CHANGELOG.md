# Changelog

All notable changes to Marrow are documented in this file. Versions follow semantic versioning and correspond to annotated git tags on `main`.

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
