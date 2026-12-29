# Marrow Benchmarks & Evaluation Index

Every figure in this index comes directly from committed machine-generated JSON and Markdown reports with zero fabricated or interpolated metrics. Benchmarks were recorded on the `v0.5.0` engine (`f2fc720`, identical engine code to tag `v0.5.0`) against Lightpanda `1.0.11` and Headless Chromium `161.0.8219.4` / Google Chrome `159.0.8154.113` (`@playwright/mcp 0.0.88`).

## Full Report Index

| Report | Scope & Environment | Reproduce Command |
|---|---|---|
| [`bench/compare/RESULTS.md`](../bench/compare/RESULTS.md) | 50-agent & 1-agent Linux ARM64 head-to-head (Marrow MCP & CDP vs. Lightpanda `1.0.11` vs. Chromium `161`), 8-probe matrix, 5-step token efficiency, `batch` & `checkpoint` | `bash tools/compare_bench.sh` |
| [`bench/compare/M4_AIR_RESULTS.md`](../bench/compare/M4_AIR_RESULTS.md) | Native Apple M4 (`darwin/arm64`) 50-agent, 1-agent, 8-probe, and 15-task WebArena workflow benchmark (`phys_footprint` + RSS) | `bash tools/m4_bench.sh` |
| [`eval/agent-eval/AGENT_EVAL_REPORT.md`](../eval/agent-eval/AGENT_EVAL_REPORT.md) | Real autonomous **`claude-sonnet-5-6`** 15-task benchmark: Marrow Native MCP (`--profile core`) vs. Headless Chrome `@playwright/mcp` | `bash tools/agent_eval.sh` |
| [`eval/agent-eval/RELIABILITY_EVAL_REPORT.md`](../eval/agent-eval/RELIABILITY_EVAL_REPORT.md) | 30-task real-world autonomous reliability eval on **`claude-sonnet-5-6`** (20 hostile SPA + Adaptive Toolsmith Agent A->B + 10 live public web) | `bash tools/reliability_llm_eval.sh` |
| [`eval/reliability-1000/RELIABILITY_1000_REPORT.md`](../eval/reliability-1000/RELIABILITY_1000_REPORT.md) | 1,000-task multi-domain reliability gauntlet (10 concurrent profiles × 100 tasks across 12 hostile classes, Linux ARM64) | `bash tools/reliability1000_gate.sh` |
| [`eval/agent-eval/COMPARE_REPORT.md`](../eval/agent-eval/COMPARE_REPORT.md) | Protocol-matched 15-task WebArena benchmark (CDP-vs-CDP & MCP-vs-MCP on 8-vCPU Linux ARM64) | `bash tools/compare_eval.sh` |
| [`eval/agent-eval/EVAL_REPORT.md`](../eval/agent-eval/EVAL_REPORT.md) | 40-task offline-verified agent eval bundle (30 deterministic WebArena/Mind2Web + 10 live public web + 40 `.marrowtrace` files) | `bash tools/eval_bundle.sh --verify-offline` |
| [`docs/web_audit.md`](web_audit.md) | Live honest-UA (`Marrow/0.1`) open-web compatibility audit across public sites | `node tools/web_audit.mjs` |

---

## 1. 50-Concurrent-Agent Head-to-Head (4-Round Medians)

### Linux ARM64 (`8 vCPU`, `7.74 GiB` RAM, `/proc/<pid>/smaps_rollup` PSS)

Source: [`bench/compare/RESULTS.md`](../bench/compare/RESULTS.md).

| Workload | Marrow (MCP) | Marrow (CDP) | Lightpanda `1.0.11` (CDP) | Headless Chromium `161` (CDP) |
|---|---|---|---|---|
| 1. Static Read (800/800) | 5,364.7/s · p50 8.2 ms · 115.8 MiB PSS | **6,562.8/s** · p50 6.6 ms · **99.6 MiB PSS** | 1,684.2/s · p50 21.9 ms · 143.9 MiB PSS | 345.7/s · p50 144.3 ms · 936.3 MiB PSS (5,363.7 RSS) |
| 2. Form / Cart (600/600) | 2,968.6/s · p50 16.1 ms · 119.0 MiB PSS | **4,080.3/s** · p50 10.9 ms · **100.9 MiB PSS** | 1,514.4/s · p50 27.7 ms · 152.0 MiB PSS | 268.0/s · p50 185.8 ms · 1,214.7 MiB PSS (5,861.6 RSS) |
| 3. Cookies + Storage (600/600) | 3,472.6/s · p50 13.4 ms · 117.3 MiB PSS | **3,711.9/s** · p50 12.5 ms · **100.9 MiB PSS** | 789.0/s · p50 58.1 ms · 153.8 MiB PSS | 159.5/s · p50 311.4 ms · 1,315.5 MiB PSS (5,867.9 RSS) |
| 4. React 100-Item SPA (400/400) | **1,092.7/s** · p50 39.0 ms · 194.7 MiB PSS | **1,133.7/s** · p50 38.0 ms · **172.8 MiB PSS** | 367.0/s · p50 109.3 ms · 232.2 MiB PSS | 178.7/s · p50 277.4 ms · 1,789.2 MiB PSS (6,648.8 RSS) |

### Native Apple M4 (`darwin/arm64`, 10 cores, `proc_pid_rusage` `phys_footprint`)

Source: [`bench/compare/M4_AIR_RESULTS.md`](../bench/compare/M4_AIR_RESULTS.md).

| Workload (`N=50`) | Marrow Native (MCP) | Marrow Native (CDP) | Lightpanda `1.0.11` (CDP) | Google Chrome `159` Headless (CDP) |
|---|---|---|---|---|
| 1. Static Read (800/800) | **9,238.8/s** · p50 5.0 ms · 162.8 MiB FP | 9,033.5/s · p50 5.2 ms · **110.8 MiB FP** | 3,322.9/s · p50 13.5 ms · 125.5 MiB FP | 58.4/s · p50 663.4 ms · 4,035.6 MiB FP (15,284.8 RSS) |
| 2. Form / Cart (600/600) | 4,736.4/s · p50 10.2 ms · 170.5 MiB FP | **5,549.5/s** · p50 8.4 ms · **120.0 MiB FP** | 2,913.3/s · p50 16.6 ms · 130.2 MiB FP | 28.0/s · p50 736.5 ms · 4,658.8 MiB FP (15,486.1 RSS) |
| 3. Cookies + Storage (600/600) | **4,387.4/s** · p50 10.9 ms · 173.4 MiB FP | 4,363.0/s · p50 10.6 ms · **121.6 MiB FP** | 1,624.7/s · p50 28.7 ms · 131.1 MiB FP | 41.4/s · p50 1,208.1 ms · 4,571.7 MiB FP (15,149.2 RSS) |
| 4. React 100-Item SPA (400/400) | **1,457.8/s** · p50 31.0 ms · 280.8 MiB FP | **1,615.5/s** · p50 28.3 ms · **223.6 MiB FP** | 591.2/s · p50 69.1 ms · 216.7 MiB FP | 51.9/s · p50 963.1 ms · 5,110.6 MiB FP (15,402.0 RSS) |

### Cold Boot, 8-Probe Single-Agent Matrix & Native Capabilities

- **Cold boot & idle footprint:** Linux ARM64 — Marrow MCP `14.7 ms` / `9.7 MiB PSS` · Marrow CDP `20.2 ms` / `15.8 MiB PSS` · Lightpanda `15.3 ms` / `11.2 MiB PSS` · Chromium `35.3 ms` / `106.4 MiB PSS` (`256.9 MiB RSS`). Apple M4 — Marrow MCP `11.8 ms` / `11.0 MiB FP` · Marrow CDP `16.4 ms` / `10.9 MiB FP` · Lightpanda `13.4 ms` / `7.0 MiB FP` · Chrome `246.1 ms` / `175.4 MiB FP` (`658.2 MiB RSS`).
- **8-probe capability sweep (1-agent Linux ARM64 medians, 8/8 PASS on all 3 engines):**
  - React 100-Item SPA: Marrow **259.1/s** (`3.8 ms`, `21.3 MiB`) vs. Lightpanda `53.8/s` (`18.2 ms`, `32.1 MiB`) vs. Chromium `84.8/s` (`10.1 ms`, `298.5 MiB`).
  - ES Modules + `import()`: Marrow **1,227.3/s** (`17.9 MiB`) vs. Lightpanda `569.7/s` (`24.0 MiB`) vs. Chromium `161.5/s` (`201.4 MiB`).
  - CSS Box Layout: Marrow **1,610.8/s** (`18.1 MiB`) vs. Lightpanda `692.1/s` (`26.0 MiB`) vs. Chromium `206.5/s` (`239.2 MiB`).
  - BigInt + 8 Web APIs: Marrow **717.6/s** (`1.4 ms`, `18.9 MiB`) vs. Lightpanda `543.1/s` (`1.8 ms`, `36.8 MiB`) vs. Chromium `124.1/s` (`5.9 ms`, `307.4 MiB`).
  - WebAssembly + linear memory: Marrow **1,367.9/s** (`0.7 ms`, `18.7 MiB`) vs. Lightpanda `84.4/s` (`11.2 ms`, `37.8 MiB`) vs. Chromium `89.1/s` (`14.0 ms`, `272.1 MiB`).
- **5-step agent token efficiency (verified identical final state):** `marrow-no-snapshot` **6,337 B** (~1,585 tok — **7.2×** vs. Chromium DOM, **49.1×** vs. Chromium AX); `marrow-interactive-diff` **8,527 B** (~2,132 tok — **5.4×** vs. DOM, **36.5×** vs. AX); Lightpanda DOM `45,868 B` / AX `161,460 B`; Chromium DOM `45,863 B` / AX `311,173 B`.
- **Marrow native workflows:** `marrow batch` executes `256/256` verified ops in `17.8 ms` (**14,390.1 ops/s**, `23.3 MiB` PSS on Linux; **29,561.2 ops/s** / `8.7 ms` on Apple M4) with byte-identical offline replay; `marrow checkpoint` creates in `3.04 ms`, restores in `3.08 ms`, forks 4 parallel speculative branches in `4.82 ms`, and explores all 4 in `18.66 ms` with `0/4` escaped POSTs.

---

## 2. Protocol-Matched 15-Task WebArena Benchmark (CDP & MCP)

Source: [`eval/agent-eval/COMPARE_REPORT.md`](../eval/agent-eval/COMPARE_REPORT.md) (3-round interleaved medians, Linux ARM64).

| Protocol / Engine Mode | Pass Rate | Wall (ms, med) | Active PSS / RSS (MiB) | Procs | Est. Tokens | Cost / 1k Runs ($3/1M) |
|---|---:|---:|---:|---:|---:|---:|
| **MCP** Marrow Native Compact (`-i --diff`/`markdown`/`tables`/`act --settled`) | **15/15 (100%)** | **158.78** | **23.34 / 28.02** | 2 | **17,752** | **$53.26** |
| **MCP** Marrow Native Default Snapshot | **15/15 (100%)** | **53.51** | **23.35 / 28.03** | 2 | 33,347 | $100.04 |
| **MCP** Headless Chromium 161 (`@playwright/mcp 0.0.88`) | **15/15 (100%)** | 21,148.67 | 327.10 / 673.46 | 8 | 24,146 | $72.44 |
| **MCP** Lightpanda 1.0.11 (`@playwright/mcp --cdp-endpoint`) | **0/15 (0%)** | 57.01* | 118.41 / 141.91 | 2 | FAIL (`STARTUP session`) | N/A |
| **CDP** Marrow Native DOM / AX (full 15/15) | **15/15 (100%)** | **94.15 / 86.12** | **21.00 / 20.83** PSS | 1 | 31,925 / **82,582** | $95.78 / **$247.75** |
| **CDP** Lightpanda 1.0.11 DOM / AX (14/15; `T15` iframe FAIL) | 14/15 (93.3%) | 81.33 / 79.84 (14t) | 31.77 / 32.21 PSS | 1 | 31,290 / 184,915 (14t) | $93.87 / $554.75 |
| **CDP** Headless Chromium 161 DOM / AX (full 15/15) | **15/15 (100%)** | 403.03 / 412.05 | 171.17 / 172.22 PSS | 6 | 31,925 / 368,378 | $95.78 / $1,105.13 |

---

## 3. Real Autonomous Frontier-LLM Eval (`claude-sonnet-5-6`, 15 Tasks)

Source: [`eval/agent-eval/AGENT_EVAL_REPORT.md`](../eval/agent-eval/AGENT_EVAL_REPORT.md) (Apple M4 `darwin/arm64`, identical system & task prompts, `--tools ""`, `--strict-mcp-config`, independent live DOM/IDB/server verification after every task, verified `modelUsage` key `claude-sonnet-5-6`).

**Cost & footprint summary:** Marrow uses **2.74× fewer effective input tokens** (`252k` vs `692k`) and **29.3× less RAM** (`10.1` vs `295.6 MiB`), saving **2.33× uncached (`$0.63` vs `$1.47`)** and **1.8% (`$0.389` vs `$0.396`) with 1h prompt caching** (under 1h caching, `$0.10/1M` cache reads heavily discount repeated input context relative to `$4.00/1M` cache writes and `$10.00/1M` output tokens).

| Metric (15 Autonomous Tasks) | Marrow Native MCP (`--profile core`) | Headless Chrome `159` (`@playwright/mcp 0.0.88`) | Marrow Advantage |
|---|---:|---:|---:|
| Verified Autonomous Pass Rate | **15/15 (100%)** | **15/15 (100%)** | 100% parity |
| MCP `tools/list` Schema | **5 tools / 2,718 B** | 25 tools / 21,901 B | **8.06× smaller** |
| LLM Turns / Tool Calls (Errors) | **101 / 86** (1 err) | 106 / 91 (0 errs) | **1.05× fewer turns** |
| Real Provider Effective Input Tokens (`in+cw+cr`) | **252,360** | 692,396 | **2.74× fewer** |
| Real Provider Output Tokens (Total) | **12,584** (**264,944**) | 8,447 (700,843) | **2.65× fewer total** |
| Uncached List-Price USD (`$2/$10`, 15 Tasks) | **$0.6306** ($42.04 / 1k) | $1.4693 ($97.95 / 1k) | **2.33× lower uncached** |
| Exact Provider-Billed USD (15 Tasks, 1h Prompt Caching) | **$0.3893** ($25.76 / 1k warm) | $0.3963 ($26.56 / 1k warm) | **1.8% lower cached** |
| Wall-Clock Time (Local Browser + MCP Overhead) | **114.0 s** (**3.65 s** local) | 114.1 s (25.69 s local) | **1.00×** (**7.03×** local) |
| Browser + MCP Memory (Med / Peak `phys_footprint`) | **10.09 / 12.61 MiB** (2 procs) | 295.56 / 358.07 MiB (14 procs) | **29.29× less RAM** (**57.96×** RSS) |

---

## 4. 1,000-Task Reliability Gauntlet & 30-Task `claude-sonnet-5-6` Real-World Reliability Eval

- **1,000-Task Multi-Domain Reliability Gauntlet** ([`eval/reliability-1000/RELIABILITY_1000_REPORT.md`](../eval/reliability-1000/RELIABILITY_1000_REPORT.md), Linux ARM64): **1,000/1,000 (100%)** across all 12 real-world hostile classes (`10` concurrent profiles × `100` parameterized tasks: cookie-modal occlusion, popups, dialogs, SHA-256 downloads, `contenteditable`/Radix portals, HTML5 validation, `act --settled`/`observe api`, `429 Retry-After`/`502` + `--idempotency-key`, CoW + cross-origin iframe 6-part `safe_ref`, Shadow DOM + IDB across `evict`, prompt-injection + Firewall `0` evil bytes, Adaptive Toolsmith discovery/0-probe reuse/auto-repair/CAPTCHA stop). Wall **15.64 s** (**63.93 tasks/s**), p50 **15.72 ms** / p95 **650.24 ms**, PSS `17.52 -> 72.44 peak -> 39.04 MiB end`, **`fd_delta=0`**, **`thread_delta=0`**, `0` crashes/hangs.
- **30-Task `claude-sonnet-5-6` Real-World Reliability Eval** ([`eval/agent-eval/RELIABILITY_EVAL_REPORT.md`](../eval/agent-eval/RELIABILITY_EVAL_REPORT.md), Apple M4 `darwin/arm64`, Marrow Native MCP `--profile full`): **30/30 (100%)** (`20/20` hostile SPA & Adaptive Toolsmith Agent A -> Agent B `0`-probe reuse + `10/10` live public web under honest `Marrow/0.1` UA), **102 turns / 72 tool calls (`0` errors)**, **6** tracked autonomous recoveries (popups, 502 retry, taint-wrap injection defense, 403 Toolsmith adaptation & 0-probe reuse), **$0.6869** total (**$0.0229**/completed task), **10.18 MiB** active med `phys_footprint` (`10.06 MiB` med / `15.74 MiB` peak on hostile SPAs).

---

## 5. 40-Task Offline-Verified Agent Eval Bundle

Source: [`eval/agent-eval/EVAL_REPORT.md`](../eval/agent-eval/EVAL_REPORT.md).
- **40/40 PASS** (`0` FAIL, `0` CHALLENGE): **30/30** WebArena/Online-Mind2Web multi-step workflows (median wall **3.97 ms**) + **10/10** live public-web tasks under honest `Marrow/0.1` UA (median wall **279.85 ms**).
- **Token efficiency:** `119,208` Marrow tokens vs. `458,466` raw HTML tokens (**3.85× smaller**; **4.54×** on live web) and `211,349` full a11y tokens (**1.77× smaller**; **2.12×** on live web).
- **Offline verification:** `bash tools/eval_bundle.sh --verify-offline` validates all 40 committed `.marrowtrace` files (**869.7 KB**, `282/282 PASS`, `0` secret leaks, zero network, zero Chromium).

---

## 6. Methodology & Fair Context

- **Memory accounting:** Linux reports `/proc/<pid>/smaps_rollup` `Pss` + `Rss` across the entire descendant process tree; macOS reports kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size` (16 KiB pages).
- **Persistence & engine differences:** Marrow runs a zero-JIT Blood/C11 VM and encrypts dirty profile state to AES-256-GCM SQLite WAL (`0600`); Lightpanda runs V8 in memory only; Chromium runs V8 + Blink/Skia full pixel rendering and multi-process isolation.
