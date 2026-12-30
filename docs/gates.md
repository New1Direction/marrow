# Marrow Verification Gates (`v0.5.0`)

All **62 verification gates** verified green on integrated `main`, grouped by subsystem. For the enforceable merge/release verifier combining Blood `pkg/verify` formal proofs with live pinned Chromium differential parity, see [`docs/verification.md`](verification.md).

---

## 1. Build, Unit Tests & Platform Portability

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 1 | Build & C11 strict | `tools/build.sh` + `cc -std=c11 -Wall -Wextra -Werror` (`-pedantic` on `wasm.c`) | PASS (`0` warnings across all 4 `native/*.c`) |
| 2 | Unit & `pkg/verify` tests | `blood test` | **317 of 317** (Linux ARM64 & native macOS Apple Silicon `darwin/arm64`) |
| 29 | Onboarding & Progressive MCP | `tools/onboarding_gate.sh` | **27 of 27** (`marrow doctor` read-only/0 leaks/`mode_ok`, MCP `core` `-91.4%` (`2,839 B`) / `standard` `-55.3%` + `marrow://tools/catalog`, `docs/install.sh` live tarball + fail-closed SHA-256 tamper) |
| 37 | Multi-Arch Distro & OCI Container | `tools/distro_gate.sh` | **10 of 10** (`release.yml` 6 jobs & 25 pinned refs, `@marrow/sdk` & `@marrow/connectors` `npm pack`, `marrow-browser` PEP 639 sdist, live non-root `--read-only` distroless OCI container) |
| 44 | Native macOS Apple Silicon | `tools/darwin_gate.sh` | **30 of 30** native `darwin/arm64` checks (`Mach-O arm64`, BoringSSL H2 + `/etc/ssl/cert.pem`, `kqueue` Tier-3 `SIGKILL` watchdog, `0` FD leaks) |

---

## 2. JavaScript VM, Test262, ES Modules & WebAssembly

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 8 | ES Modules | `tools/esm_gate.sh` | **11 of 11** (parallel graph, cycles, live bindings, importmap, dynamic `import()`, TLA, CORS) |
| 16 | WebAssembly (+ SIMD128) | `tools/wasm_gate.sh` | **56 of 56** (`idle_rss_mb: 16.83`, `gc_rss_delta_mb: 2.24`, OOB/fuel/depth bounds, `--no-wasm`) |
| 18 | JavaScript (Tested Test262 Core & ES2025) | `tools/t262_core.sh TEST262_DIR` & `tools/t262max_gate.sh` | **100.00% of tested Core** (`34,250/34,250`; `3,665` unsupported skipped), **100.00% of tested Expanded ES2025** (`35,844/35,844`; `2,071` unsupported skipped), `0` fail, `0` crashes |
| 21 | Zero-JIT VM Opt & PICs | `tools/vmopt_gate.sh` | PASS (`138/138` `marrow.js`, `mono_1M: 26 ms`, `poly4_1M: 24 ms`, `typed_512k: 14 ms`, `bigint_250k: 16 ms`, `snap_clone: 219 µs`) |
| 42 | Pure-Blood JS Engine Mastery | `tools/jsengine_gate.sh` | PASS (`138/138` `marrow.js` suites + live `marrowd` circular ESM, 1200+ frame recursion/trampoline + `RangeError`, strict `ArraySetLength`/sparse, `WeakRef`/`FinalizationRegistry`, ES2025 `Set`/`groupBy`/`Promise.try`/`fromAsync`, RegExp `/d`/`/v`/dup-groups, `Symbol.*`, direct `eval`) |
| 46 | Tested Test262 Core & ES2025 (100% of tested) | `tools/t262max_gate.sh` | PASS (**34,250/34,250** tested Core / `3,665` unsupported skipped; **35,844/35,844** tested Expanded ES2025 / `2,071` unsupported skipped; TypedArray intrinsic/GC/detached-buffer hardening, Unicode 17.0.0 `.rodata`) |

*Note: `test262` percentages measure the tested subset (`34,250` Core with `3,665` unsupported skipped; `35,844` Expanded ES2025 with `2,071` unsupported skipped out of `37,915` files) and omit unimplemented proposals explicitly listed in `UNSUPPORTED` inside [`bench/test262.blood`](../bench/test262.blood).*

---

## 3. HTML Parser, DOM, Web APIs & Open-Web Compatibility

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 5 | DOM and SPA | `tools/dom_gate.sh` | **42 of 42** |
| 7 | Web APIs | `tools/webapi_gate.sh` | **13 of 13** (shared typed arrays, FormData/multipart, Abort, Blob, observers, Intl) |
| 9 | Real-site gauntlet | `tools/gauntlet_gate.sh` | **28 of 28** (Wiki, HN, GitHub, Next.js, Vue/Svelte/Alpine, HTMX, BigInt fixtures) |
| 19 | HTML parsing (`html5lib`) | `build/htmltests OUT FILES` | **3,549 of 3,549 (100.00%)** verified live against `html5lib-tests` `tree-construction/*.dat` @ `9329e64` |
| 22 | Web Compatibility | `tools/webcompat_gate.sh` | **117 of 117** (iframes, Shadow DOM slots/events, in-page WS & SSE, encrypted IndexedDB, offline corpus) |
| 35 | Open-Web Expansion & SIMD128 | `tools/openweb_gate.sh` | **20 of 20** (Wasm SIMD128, cooperative Web Workers + firewalls, depth-4 nested & module iframes, `<dialog>` + Popover API; see [`docs/web_audit.md`](web_audit.md)) |
| 40 | React 18/19 SSR Hydration Fidelity | `tools/hydration_gate.sh` | **21 of 21** (real React 18.3.1 `hydrateRoot`, `0` `#418`/`#423` errors, in-place DOM reuse, Suspense/text comments, SVG/MathML namespaces, inert `<template>` + clone script exec, `TreeWalker`/`NodeIterator`, WHATWG `'_'` validation, raw `<noscript>`) |
| 41 | Custom Elements v1, CSSOM & Platform APIs | `tools/customelem_gate.sh` | **21 of 21** (PCEN + shadow-including upgrade/lifecycle, `attachInternals()`/`:state()`/FormData/ARIA, `CSSStyleSheet`/`adoptedStyleSheets` + `:host` + `--sanitize`, writable `Element.part`, `CSS.supports`/`escape`, `URLPattern`, `CompressionStream`/`DecompressionStream`, `scheduler`, `PerformanceObserver`, checkpoint isolation) |
| 45 | Open-Web H2/Canvas/WebAPI Burn-Down | `tools/sitezero_gate.sh` | PASS (RFC 7541 `SETTINGS_HEADER_TABLE_SIZE=0`, idempotent GET/HEAD retry, headless Canvas 2D metrics, O(1) `HTMLStyleElement.sheet`, WebAPI globals) |
| 50 | Stage-3 Platform (Iframes, IDB, Workers) | `tools/platform_gate.sh` | **73 of 73** (nested/cross-origin iframes, encrypted IDB + `BroadcastChannel`, firewall-enforced Web Workers, `evilConns=0`) |
| 51 | Tier-2 Visual SoM & Occlusion | `tools/visual_gate.sh` | **15 of 15** (CSS Flex/Grid occlusion, Canvas framebuffer, SVG `~2.0 ms` / PNG `~3.4–3.8 ms`, `visual` MCP tool, `0` Tier-3 escalations) |
| 54 | 250-Site Honest-UA WebFit | `tools/webfit250_gate.sh` | **44 of 44** offline (incl. Check #40 cross-origin `MessagePort` spoof/hijack isolation) + live 250-site audit (**246/250** opened, **0** crashes, **173/221 = 78.3%** clean 2xx; [`docs/web_audit.md`](web_audit.md)) |
| 60 | 20-Site Live Operating Suite | `node tools/web_operate_audit.mjs` | **20 of 20 (100%)** distinct live public domains operated end-to-end (`73/73` multi-step workflows, `0` crashes, honest `Marrow/0.1` UA; [`docs/web_operate.md`](web_operate.md)) |

---

## 4. Networking, Vault, Adaptive Heap & Swarm Scale

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 3 | Vault | `build/vault_gate 10000` | 10,000 profiles; read p50 `14 µs` / p95 `28 µs`, write p50 `22 µs` / p95 `29 µs`; mode `0600` |
| 4 | Transport | `tools/net_gate.sh` | **19 of 19** (HTTP/1.1, pooled HTTP/2 mux, TLS, SOCKS5 & HTTP proxies) |
| 17 | Scale | `LIMIT_MB=260 tools/scale_gate.sh` | **235.3 MB peak RSS** (`236.1 MB` sampled `< 260 MB`), `20.8 MB` idle, `-5,070 KB` delta, 11 threads, `0` errors |
| 30 | Swarm Ops & Durable State | `tools/swarmops_gate.sh` | **29 of 29** (16-way atomic lease race & `-32018` fencing, 1-to-10 auth fan-out `7 ms` / `0` escaped POSTs / `discard-all`, `SIGKILL` durable AES-256-GCM checkpoints & idempotency, `0` plaintext secrets) |
| 32 | 1,000-Step Marathon | `tools/marathon_gate.sh` | **1,000 of 1,000** verified (`2,415.5 steps/s`, `+0.09 MiB` PSS drift, `18.28 MiB` peak PSS, `0` FD/thread leaks, `0` errors) |
| 33 | 64×10 Swarm Capacity | `tools/swarm_capacity_gate.sh` | **640 of 640** (`64/64` barrier × 10 waves, `0` cross-profile leaks, `110.81 MiB` peak PSS, `0` FD/thread leaks) |
| 34 | Startup, Footprint & Clone Budgets | `tools/budget_gate.sh` | PASS (`marrow --version` `1.41 ms`, `doctor` `1.65 ms`, cold boot `15.27 ms`, idle `15.88 MiB` PSS, stripped `3.94`/`9.82 MiB`, `snap_clone` `210 µs`) |
| 36 | Cluster TLS/mTLS & Portable Profiles | `tools/cluster_gate.sh` | **31 of 31** (fail-closed BoringSSL TLS/mTLS + constant-time Bearer, HTTP/1.1 `/rpc`, CLI/JS/Python remote mux, Pod A -> Pod B cross-master-key `.marrowprofile` hydration, tamper/symlink/env-oracle fail-closed, `0` leaks) |
| 39 | Adaptive Heap, Deadlines & Pure-Blood Brotli | `tools/heapnet_gate.sh` | **30 of 30** (45 MiB SPA `17 ms` under 96 MiB ceiling, 26-tab scale-down to 32 MiB, 30 s stalled subresource `< 8.1 s`, Sentry re-entrancy `2 ms`, H1+H2 RFC 7932 `br` q0..q11 + static dict + 34 MiB bomb/corrupt/loop rejection) |
| 47 | CoW Sessions, Shared Cache & Rate-Limiter | `tools/cowcache_gate.sh` | PASS (95% public asset hits, 92.7% JS unit hits, 40 bypassed private, `0.45 µs`/worker, `0600`) |

---

## 5. Control Plane, Quiescence, Effects, Batch, Traces & Connectors

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 6 | Daemon, CLI, MCP | `tools/control_gate.sh` | **76 of 76** (`-i`/`--diff` snapshots, atomic `act --steps` batching, cooperative `wait`, diagnostics) |
| 10 | Full CDP | `tools/cdp_gate.sh` | **80 of 80** (HTTP discovery, RFC 6455 WS, Target/Session lifecycle, push events, 10 domains) |
| 12 | State Effects & Idempotency | `tools/effects_gate.sh` | **49 of 49** (effects ledger, accurate `changed`, idempotency dedup & `-32009` conflict) |
| 13 | Streaming JSONL & Replay | `tools/jsonl_gate.sh` | **21 of 21** (pipelined batch, bounded backpressure RSS, byte-identical replay, `0` `AF_INET`/`AF_INET6`) |
| 14 | Unified Connectors | `tools/connectors_gate.sh` | **71 of 71** (31-tool MCP 2025-06-18, active-profile stickiness & concise output defaults, Recodeing manifest parity, real `playwright-core` & `puppeteer-core`) |
| 15 | Checkpointing & Speculative | `tools/checkpoint_gate.sh` | **71 of 71** (live restore incl. IDB, 4-lane parallel fork `290 ms`, `22 MB` RSS, mutation firewall, vault isolation) |
| 25 | Agent Ergonomics & Ops | `tools/agentops_gate.sh` | **34 of 34** (semantic locators, Markdown/tables, `.marrowtrace` offline replay/fork, loopback `/metrics` + `/healthz`, `release.sh`) |
| 31 | Native SDKs (JS & Python) | `tools/sdk_gate.sh` | **115 of 115** (`@marrow/sdk` 54/54 + `marrow-browser` sync+async 61/61, `0` skipped, `0` runtime deps, 16-way 1-socket mux, live `doctor`/leases/fan-out/durable restart, OpenAI/Anthropic/Vercel tools) |
| 48 | Quiescence & Network-First API Observer | `tools/quiesce_gate.sh` | **32 of 32** (`act --settled`, `api_subscribe`/`api_drain`/`api_clear`, secret redaction) |
| 52 | Multi-Agent Causal Swarm Trace Hub | `tools/tracehub_gate.sh` | **39 of 39** (5-worker causal DAG merge, SHA-256 verifier, 36 secrets redacted, offline HTML inspector) |
| 55 | Actionability & Anti-Stuck Engine | `tools/actionable_gate.sh` | **45 of 45** (auto-scroll, occlusion/`--force`, popups/`marrow tab`, dialogs/`marrow dialog`, `--download-dir` + 16 MiB `data:` cap, `contenteditable`, ARIA comboboxes, HTML5 validation diagnostics, speculative/remote-TLS guards) |
| 56 | Adaptive Toolsmith & Shared Registry | `tools/toolsmith_gate.sh` | **32 of 32** (`open --auto-adapt`, `marrow tool`, honest `Marrow/0.1` `total_uas_checked=154`, `ssrf_bytes=0`, leaf-path relevance verification & wrong-page traps, AES-256-GCM shared registry, `marrow://tools/registry`) |
| 59 | Saved Workflow Recipes (`login`/`search`/`checkout`) | `tools/flows_gate.sh` | **30 of 30** (`marrow flow`, AES-256-GCM `workflow_registry` `0` plaintext leaks, `secret_env`-only scrubbing, `SIGKILL` survival, mandatory checkout `--approve` + durable `--idempotency-key`, `0` canary bytes, CoW/speculative isolation, `marrow://flows/registry`) |

---

## 6. Security, Firewall, Tier-3 Parity & Auth Mint

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 11 | Opt-in Tier-3 | `tools/tier3_gate.sh` | **61 of 61** (subprocess supervisor, WS client, vault sync, `@eN` masking, `0600` screenshot) |
| 23 | Guardian Security & Dry-Run | `tools/guardian_gate.sh` | **36 of 36 + 11 of 11** (positive-control attack proofs: unprotected `7 reqs / 1,976 B` & `10` raw prompt hits -> protected `0/0` & `0` leaks, declarative policy `-32016`/`-32017` + SSRF DNS, `--dry-run`/`preview`) |
| 24 | Auto-Escalation & Demotion | `tools/escalate_gate.sh` | **52 of 52** (`real_chromium: true`, WebGL/canvas/PDF/challenge/visual escalation, auto-demotion, policy/speculative guards) |
| 26 | Tier-3 Security & Parity | `tools/t3parity_gate.sh` | **57 of 57** (`real_chromium: true`, 18-vector Tier-3 `--sanitize`, semantic locators, Markdown/tables, cross-tier `--diff`, depth>4 `nested_iframe` & opaque `module_iframe` escalation) |
| 27 | Honest Auth Mint | `tools/authmint_gate.sh` | **36 of 36** (`real_chromium: true`, attach `--cdp` & managed `--bin`/`--headed`/`--user-data-dir`, 4-store origin-scoped vault import, Tier-2 demotion, restart survival, `0` leaks) |
| 49 | Swarm Egress Firewall & Taint Wrap | `tools/firewall_gate.sh` | **69 of 69** (positive-control attack proofs: unprotected `9 reqs / 2,493 B` & `8` raw prompt hits -> protected `0/0` & `0` leaks, transactional dry-run/idempotency, `--taint-wrap`, 31 MCP tools) |

---

## 7. Formal Conformance, Ecosystem Starters & Benchmarks

| # | Gate | Command | Verified Result (`v0.5.0`) |
|---:|---|---|---|
| 20 | 50-agent MCP & CDP stress | `bash tools/compare_bench.sh` & `bash tools/m4_bench.sh` | 2,400/2,400 verified; Linux React **1,133.7/s @ 172.8 MiB PSS** (CDP) & **1,092.7/s @ 194.7 MiB** (MCP); Apple M4 React **1,615.5/s** (CDP) & **1,457.8/s** (MCP) |
| 28 | 40-Task Eval Bundle (Offline) | `tools/eval_bundle.sh --verify-offline` | **282 of 282** (40/40 live PASS in [`EVAL_REPORT.md`](../eval/agent-eval/EVAL_REPORT.md), 40/40 offline `trace inspect`, 40/40 zero-network `trace replay`, `869.7 KB`, `0` leaks) |
| 38 | Ecosystem Starters & 3-Engine Eval | `tools/ecosystem_gate.sh` + `tools/compare_eval.sh` | **5 of 5** framework starters PASS + 15/15 WebArena benchmark ([`COMPARE_REPORT.md`](../eval/agent-eval/COMPARE_REPORT.md)) |
| 43 | Chromium Conformance & `pkg/verify` | `tools/verify_gate.sh quick\|full` | PASS (Blood `pkg/verify` `test_only: true`, zero verifier leakage in release binaries, live Chromium parity `1,470/1,470` `dom_moves_parity`, 10/10 mutants killed, 15/15 tamper checks) |
| 53 | Real Autonomous Frontier-LLM Eval | `tools/agent_eval.sh` | **15 of 15** PASS on `claude-sonnet-5-6` (`a02ea7f`: **3.20×** fewer input tokens [`211k` vs `677k`], **1.15×** fewer output tokens [`6,980` vs `8,035`], **1.53×** lower cached USD [`$0.2515` vs `$0.3846`], **2.91×** lower uncached USD [`$0.4926` vs `$1.4336`], **1.26×** faster wall [`92.3` vs `116.2 s`], **26.4×** less RAM [`11.1` vs `293.8 MiB`]; [`AGENT_EVAL_REPORT.md`](../eval/agent-eval/AGENT_EVAL_REPORT.md)) |
| 57 | 1,000-Task Multi-Domain Reliability Gauntlet | `tools/reliability1000_gate.sh` | **1,000 of 1,000 (100%)** across all 12 hostile classes (`63.98 tasks/s`, `18.29 ms` p50, `fd_delta=0`, `thread_delta=0`, `36/36` wrong-page traps blocked, positive-control attack proofs `7 reqs / 2,059 B -> 0/0` & `9 raw hits -> 0 leaks`; [`RELIABILITY_1000_REPORT.md`](../eval/reliability-1000/RELIABILITY_1000_REPORT.md)) |
| 58 | 30-Task `claude-sonnet-5-6` Reliability Eval | `tools/reliability_llm_eval.sh` | **30 of 30 (100%)** (`20/20` hostile SPA & Adaptive Toolsmith Agent A -> B 0-probe reuse + `10/10` live public web under honest `Marrow/0.1` UA; `$0.0229`/task, `0` tool errors, `10.18 MiB` med FP; [`RELIABILITY_EVAL_REPORT.md`](../eval/agent-eval/RELIABILITY_EVAL_REPORT.md)) |
| 61 | Real-Site 100-Agent Toolsmith Learning Curve | `tools/toolsmith_100_experiment.sh` | **600 of 600 (100%)** across `100` isolated profiles on 6 live public origins (Agent #1 `1,838 ms / 7p` -> Agents #2..100 `346 ms p50 / 0p` [**5.31× faster, -99.4% probes**], `20/20` live negative wrong-page traps blocked, `0` cookie leaks, `20.5 MiB` swarm peak FP; [`TOOLSMITH_100_REPORT.md`](../eval/toolsmith-100/TOOLSMITH_100_REPORT.md)) |
| 62 | Live `claude-sonnet-5-6` Real-Site Cost-Per-Task Eval | `tools/real_site_swarm_eval.sh` | **10 of 10 (100%)** Cold vs. Warm on unseen targets across 10 real public domains (all failures/retries counted: Warm **`$0.0149/task`** cached vs `$0.0218` Cold [**1.46× cheaper**], `$0.0230` vs `$0.0267` uncached, `20t/10c` vs `24t/14c`, `37.5 s` vs `52.9 s`, `33.9` vs `84.7 MiB` med FP; [`REAL_SITE_SWARM_REPORT.md`](../eval/agent-eval/REAL_SITE_SWARM_REPORT.md)) |
