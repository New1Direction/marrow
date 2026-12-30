# Marrow Benchmarks & Evaluation Index

Every figure in this index comes directly from committed machine-generated JSON and Markdown reports with zero fabricated or interpolated metrics. Benchmarks were recorded on the `v0.5.0` engine (`f2fc720`, identical engine code to tag `v0.5.0`) against Lightpanda `1.0.11` and Headless Chromium `161.0.8219.4` / Google Chrome `159.0.8154.113` (`@playwright/mcp 0.0.88`).

## Full Report Index

| Report | Scope & Environment | Reproduce Command |
|---|---|---|
| [`bench/compare/RESULTS.md`](../bench/compare/RESULTS.md) | 50-agent & 1-agent Linux ARM64 head-to-head (Marrow MCP & CDP vs. Lightpanda `1.0.11` vs. Chromium `161`), 8-probe matrix, 5-step token efficiency, `batch` & `checkpoint` | `bash tools/compare_bench.sh` |
| [`bench/compare/M4_AIR_RESULTS.md`](../bench/compare/M4_AIR_RESULTS.md) | Native Apple M4 (`darwin/arm64`) 50-agent, 1-agent, 8-probe, and 15-task WebArena workflow benchmark (`phys_footprint` + RSS) | `bash tools/m4_bench.sh` |
| [`eval/agent-eval/AGENT_EVAL_REPORT.md`](../eval/agent-eval/AGENT_EVAL_REPORT.md) | Real autonomous **`claude-sonnet-5-6`** 15-task benchmark on unified `a02ea7f`: Marrow Native MCP (`--profile core`) vs. Headless Chrome `@playwright/mcp` | `bash tools/agent_eval.sh` |
| [`eval/toolsmith-100/TOOLSMITH_100_REPORT.md`](../eval/toolsmith-100/TOOLSMITH_100_REPORT.md) | Real-site 100-agent Toolsmith learning curve ("Agent #100 vs. Agent #1") across 6 live public origins + 20 wrong-page traps | `bash tools/toolsmith_100_experiment.sh` |
| [`eval/agent-eval/REAL_SITE_SWARM_REPORT.md`](../eval/agent-eval/REAL_SITE_SWARM_REPORT.md) | Live **`claude-sonnet-5-6`** 10-site Cold vs. Warm Shared Toolsmith & Saved Search Flows cost-per-completed-task eval (all failures/retries counted) | `bash tools/real_site_swarm_eval.sh` |
| [`eval/agent-eval/RELIABILITY_EVAL_REPORT.md`](../eval/agent-eval/RELIABILITY_EVAL_REPORT.md) | 30-task real-world autonomous reliability eval on **`claude-sonnet-5-6`** (20 hostile SPA + Adaptive Toolsmith Agent A->B + 10 live public web) | `bash tools/reliability_llm_eval.sh` |
| [`eval/reliability-1000/RELIABILITY_1000_REPORT.md`](../eval/reliability-1000/RELIABILITY_1000_REPORT.md) | 1,000-task multi-domain reliability gauntlet (10 concurrent profiles × 100 tasks across 12 hostile classes, positive-control attack proofs & 36 wrong-page traps) | `bash tools/reliability1000_gate.sh` |
| [`eval/agent-eval/COMPARE_REPORT.md`](../eval/agent-eval/COMPARE_REPORT.md) | Protocol-matched 15-task WebArena benchmark (CDP-vs-CDP & MCP-vs-MCP on 8-vCPU Linux ARM64) | `bash tools/compare_eval.sh` |
| [`eval/agent-eval/EVAL_REPORT.md`](../eval/agent-eval/EVAL_REPORT.md) | 40-task offline-verified agent eval bundle (30 deterministic WebArena/Mind2Web + 10 live public web + 40 `.marrowtrace` files) | `bash tools/eval_bundle.sh --verify-offline` |
| [`docs/web_audit.md`](web_audit.md) & [`docs/web_operate.md`](web_operate.md) | Live honest-UA (`Marrow/0.1`) 250-site compatibility audit (`246/250`, `173/221` clean 2xx) + 20-site multi-step operating suite (`20/20`, `73/73` steps) | `node tools/web_audit.mjs` / `node tools/web_operate_audit.mjs` |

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

Source: [`eval/agent-eval/AGENT_EVAL_REPORT.md`](../eval/agent-eval/AGENT_EVAL_REPORT.md) (unified `a02ea7f` binary on Apple M4 `darwin/arm64`, identical system & task prompts, `--tools ""`, `--strict-mcp-config`, independent live DOM/IDB/server verification after every task, verified `modelUsage` key `claude-sonnet-5-6`).

**Cost & footprint summary:** With atomic `act steps` batching, active-profile stickiness, and concise interactive/diff MCP defaults, Marrow beats Headless Chrome on **every metric** — **3.20× fewer effective input tokens** (`211k` vs `677k`), **1.15× fewer output tokens** (`6,980` vs `8,035`), **1.53× (34.6%) lower cached provider USD** (`$0.2515` vs `$0.3846`), **2.91× lower uncached list USD** (`$0.4926` vs `$1.4336`), **1.26× faster wall time** (`92.3 s` vs `116.2 s`), and **26.4× less RAM** (`11.13` vs `293.83 MiB`).

| Metric (15 Autonomous Tasks) | Marrow Native MCP (`--profile core`) | Headless Chrome `159` (`@playwright/mcp 0.0.88`) | Marrow Advantage |
|---|---:|---:|---:|
| Verified Autonomous Pass Rate | **15/15 (100%)** | **15/15 (100%)** | 100% parity |
| MCP `tools/list` Schema | **5 tools / 2,839 B** | 25 tools / 21,901 B | **7.71× smaller** |
| LLM Turns / Tool Calls (Errors) | **69 / 54** (1 err) | 102 / 87 (0 errs) | **1.48× fewer turns** |
| Real Provider Effective Input Tokens (`in+cw+cr`) | **211,395** | 676,643 | **3.20× fewer** |
| Real Provider Output Tokens (Total) | **6,980** (**218,375**) | 8,035 (684,678) | **1.15× out · 3.14× total** |
| Uncached List-Price USD (`$2/$10`, 15 Tasks) | **$0.4926** ($32.84 / 1k) | $1.4336 ($95.58 / 1k) | **2.91× lower uncached** |
| Exact Provider-Billed USD (15 Tasks, 1h Prompt Caching) | **$0.2515** ($16.67 / 1k warm) | $0.3846 ($25.88 / 1k warm) | **1.53× (34.6%) lower cached** |
| Wall-Clock Time (Local Browser + MCP Overhead) | **92.3 s** (**4.10 s** local) | 116.2 s (28.01 s local) | **1.26× wall** (**6.83×** local) |
| Browser + MCP Memory (Med / Peak `phys_footprint`) | **11.13 / 13.75 MiB** (2 procs) | 293.83 / 360.59 MiB (14 procs) | **26.40× less RAM** (**54.69×** RSS) |

---

## 4. Real-Site 100-Agent Toolsmith Learning Curve, Live Cost-Per-Completed-Task & 1,000-Task Gauntlet

- **Real-Site 100-Agent Toolsmith Learning Curve ("Agent #100 vs. Agent #1")** ([`eval/toolsmith-100/TOOLSMITH_100_REPORT.md`](../eval/toolsmith-100/TOOLSMITH_100_REPORT.md), 6 live public origins under honest `Marrow/0.1` UA + polite `OriginScheduler`): **600/600 (100%)** across 100 distinct isolated profiles (`agent-1`..`agent-100`) vs. Cold `--no-shared-tools` (`51/60`, `11.6` probes/agent, `2,693 ms` mean). Agent #1 (`1,838.5 ms`, `7` probes) -> Agents #2..100 (**`346.5 ms` p50**, **`0` probes/agent**, **`57.8 ms` per-query p50**; **5.31× faster**, **-99.4% discovery probes** [`1,160` projected -> `7` actual]), **20/20** live negative wrong-page traps blocked (`0` leaks, `0` false `pass_count` increments), `0` cross-profile cookie leaks, `0600` vault with `0` plaintext leaks, `40` real `SharedAssetCache` hits + `50` JS `UnitCache` hits, and **20.47 MiB** peak swarm `phys_footprint` in **25.58 s**.
- **Live `claude-sonnet-5-6` Real-Site Cost-Per-Successfully-Completed-Task Eval** ([`eval/agent-eval/REAL_SITE_SWARM_REPORT.md`](../eval/agent-eval/REAL_SITE_SWARM_REPORT.md), 10 diverse real public websites on unseen parameterized targets, counting every failure & retry): Warm agents inheriting 5 Shared Toolsmith recipes + 5 Saved `search` Flows completed **10/10 (100%)** in **20 turns / 10 tool calls (`0` errs)** vs. Cold **24t/14c (`1` err)**, cutting cost-per-completed-task to **`$0.01494`** cached (`$14.94/1k`) vs **`$0.02179`** Cold (**1.46× cheaper**), **`$0.02302`** vs **`$0.02671`** uncached (**1.16× cheaper**), **37.5 s** vs **52.9 s** wall (**1.41× faster**), and **33.91 MiB** vs **84.73 MiB** med `phys_footprint` (**2.50× less RAM**).
- **1,000-Task Multi-Domain Reliability Gauntlet** ([`eval/reliability-1000/RELIABILITY_1000_REPORT.md`](../eval/reliability-1000/RELIABILITY_1000_REPORT.md), Linux ARM64): **1,000/1,000 (100%)** across all 12 hostile classes (`10` concurrent profiles × `100` parameterized tasks), **15.63 s** (**63.98 tasks/s**), p50 **18.29 ms** / p95 **635.08 ms**, PSS `17.75 -> 70.21 peak -> 37.40 MiB end`, **`fd_delta=0`**, **`thread_delta=0`**, `36/36` wrong-page traps blocked (`0` leaks, `0` false `pass_count` increments), and positive-control attack proofs (egress `7 reqs / 2,059 B -> 0/0`; prompt-injection `9 raw hits -> 0 leaks`).
- **20-Site Live Operating Suite & 30-Task `claude-sonnet-5-6` Real-World Reliability Eval**: **20/20 (100%)** distinct live public domains operated end-to-end ([`docs/web_operate.md`](web_operate.md), `73/73` multi-step workflows, `0` crashes) + **30/30 (100%)** `claude-sonnet-5-6` reliability eval ([`eval/agent-eval/RELIABILITY_EVAL_REPORT.md`](../eval/agent-eval/RELIABILITY_EVAL_REPORT.md), `$0.0229`/task, `0` tool errors, `10.18 MiB` med FP).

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
