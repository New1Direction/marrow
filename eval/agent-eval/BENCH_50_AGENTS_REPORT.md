# 50-Agent Concurrency, Fault-Isolation, Real-Crash & Valid-2s-Script Benchmark

> Generated directly from [`bench_50_agents_throughput_results.json`](./bench_50_agents_throughput_results.json) (sustained 31s × 5 rotated rounds) and [`bench_50_agents_results.json`](./bench_50_agents_results.json) (idle, limits, 2s script, fault isolation & real crash) · Reproduce: `node eval/agent-eval/bench_50_agents_throughput.mjs && node eval/agent-eval/bench_50_agents.mjs`

## 1. Sustained 50-Agent Concurrent Throughput & Total Memory (31s × 5 Rotated Rounds)

All 50 isolated BrowserContexts run continuously for **31 seconds per round × 5 rounds in rotated engine order** (`(round + workloadIdx) % 3`) against identical local fixtures with 100% DOM receipt verification (`0` failures across >2.19M verified tasks). Memory is sampled out-of-process without blocking the CDP event loop. Values show **median (min–max)** across the 5 rotated rounds.

| Metric | Marrow (`marrow 0.7.0`) | Blood Browser (`blood-browser 0.1.14`) | Headless Chrome (`Google Chrome 159.0.8154.113`) |
|---|---:|---:|---:|
| Idle Daemon Memory (Phys Footprint / RSS) | 7.81 / 12.42 MiB (1p) | **4.42** / 15.17 MiB (2p) | 144.56 / 656.69 MiB (8p) |
| **50-Agent Cart Throughput** (5 × 31s rotated) | **6,713.2 tasks/s** (6,487.8–7,051.5/s; 1,046,857 ok, 0 fail) | 5,027.9 tasks/s (4,604.5–5,303.3/s; 771,309 ok, 0 fail) | 69.7 tasks/s (60.9–74.0/s; 10,773 ok, 0 fail) |
| Cart Median Latency (med, range across 5 rounds) | **7.11 ms** (6.75–7.47 ms) | 9.63 ms (9.16–10.07 ms) | 680.75 ms (663.15–749.21 ms) |
| Cart Peak Memory (Phys Footprint, med, range; procs) | **203.81 MiB** (202.94–210.13 MiB, 1p) | 476.11 MiB (473.68–480.77 MiB, 51p) | 5,865.37 MiB (5,686.43–6,144.85 MiB, 208p) |
| **50-Agent React Throughput** (5 × 31s rotated) | **1,334.0 tasks/s** (778.1–1,454.3/s; 191,826 ok, 0 fail) | 1,078.0 tasks/s (985.6–1,143.4/s; 167,313 ok, 0 fail) | 57.4 tasks/s (18.7–58.6/s; 7,700 ok, 0 fail) |
| React Median Latency (med, range across 5 rounds) | **35.93 ms** (32.85–48.53 ms) | 43.07 ms (41.27–47.03 ms) | 852.59 ms (827.94–2,808.10 ms) |
| React Peak Memory (Phys Footprint, med, range; procs) | **261.02 MiB** (253.97–281.83 MiB, 1p) | 765.61 MiB (758.96–767.94 MiB, 51p) | 7,601.66 MiB (5,227.67–7,668.81 MiB, 210p) |

## 2. Engine Script Time, Fuel & Memory Limits + Heavy Valid 2-Second Script

| Limit / Workload | Marrow (`0.7.0`) | Blood Browser (`0.1.14`) | Headless Chrome (`159`) |
|---|---|---|---|
| Script Wall-Clock Limit | No direct wall-clock script cap (load_ms=30,000 ms, settle_ms=1,500 ms; governed by bytecode fuel) | ~5,000 ms per-script execution cap (empirically stops infinite loop at ~5,001 ms; CDP --timeout default 30,000 ms) | None by default (runs until caller CDP timeout or manual termination) |
| Script Instruction Fuel Limit | 600,000,000 bytecode instructions per task (dom/tab.blood Limits.fuel) | None exposed | None |
| Per-Tab / Process Memory Limit | Adaptive 32–96 MiB JS heap per tab (--js-heap-mb / --max-tab-heap-mb); 450 MiB daemon RSS target (--max-rss-mb) | 768 MiB per-page memory budget default (--page-memory-mb=768, configurable 768–1536 MiB) | V8 per-isolate heap limit (~4 GiB default on 64-bit) |
| Process Isolation Model | Single multi-lane OS process (1p for all 50 tabs) + AES-256-GCM SQLite vault | 1 coordinator + 1 isolated OS process per active page (51p for 50 tabs) | Multi-process browser + GPU/network + per-site/context renderers (~200p for 50 BrowserContexts) |
| **Heavy Valid 2-Second Script** | **KILLED / FAIL** (1305.64 ms, CDP Runtime.evaluate: {"code":-32000,"message":"this page's scripts were stopped; reload it first"}) | **PASS** (2001.4 ms, 67,998,000 iters) | **PASS** (2017.47 ms, 201,536,000 iters) |

## 3. Fault Isolation: 1 Hostile Script vs. 49 Healthy Agents

Agent #1 opens a hostile page (`while (true) {}` or 1 MiB/iter memory bomb); 150 ms later Agents #2..#50 concurrently execute & verify `/cart.html` (20 s deadline). Afterwards, a fresh 51st agent runs `/cart.html`.

| Fault Scenario / Metric | Marrow | Blood Browser | Headless Chrome |
|---|---|---|---|
| **Infinite JS Loop** — Healthy 49 Passed | **49/49** | **49/49** | **49/49** |
| Infinite Loop — Healthy Latency (med / p95 / max) | 7.85 / 26.97 / 39.66 ms | 11.09 / **11.14 / 11.28 ms** | 1894.83 / 1903.14 / 1905.58 ms |
| Infinite Loop — Faulty Agent #1 | `stopped_or_unresponsive` (190.06 ms) | `loaded_with_script_stopped` (5001.48 ms) | `timed_out_in_faulty_tab` (8004.27 ms) |
| Infinite Loop — Daemon Survived / Post-Fault Recovery | yes / PASS | yes / PASS | yes / PASS |
| Infinite Loop — Peak Memory (Phys Footprint) | **115.84 MiB** (1p) | 356.33 MiB (51p) | 4106.51 MiB (208p) |
| **Memory Bomb** — Healthy 49 Passed | **49/49** | **49/49** | **49/49** |
| Memory Bomb — Healthy Latency (med / p95 / max) | **7.84 / 8.87 / 8.93 ms** | 19.66 / 20.13 / 20.19 ms | 13570.48 / 13597.53 / 13614.19 ms |
| Memory Bomb — Faulty Agent #1 | `loaded_with_script_stopped` (148.98 ms) | `stopped_or_unresponsive` (2242.57 ms) | `timed_out_in_faulty_tab` (8044.12 ms) |
| Memory Bomb — Daemon Survived / Post-Fault Recovery | yes / PASS | yes / PASS | yes / PASS |
| Memory Bomb — Peak Memory (Phys Footprint) | **149.44 MiB** (1p) | 2418.76 MiB (51p) | 8025.25 MiB (210p) |

## 4. REAL CRASH Isolation (1 Killed Process / Worker Panic vs. 49 Active Agents)

All 50 isolated agents hold live DOM state (`window.__memTok`, `#status = "Items: 1"`) and `localStorage`. Victim #0 is killed with `SIGKILL` (Blood Browser page worker / Chrome renderer) or a real Blood out-of-bounds panic inside one worker lane (test-only `marrowd-crash-test` build).

| Real Crash Metric | Marrow (`marrowd-crash-test`, 1p) | Blood Browser (`0.1.14`, 51p) | Headless Chrome (`159`, ~200p) |
|---|---|---|---|
| Crash Trigger | Real Blood out-of-bounds panic inside one worker lane (test-only build `marrowd-crash-test`) | SIGKILL Blood Browser page process (pid=15178) | SIGKILL Chrome renderer process (pid=52423, isolated=true) |
| Daemon / Browser Process Survived | **NO (exit code 101)** | **yes** | **yes** |
| **Other 49 Agents Surviving** | **0/49** *(Marrow loses — single process)* | **49/49** | **49/49** |
| Live DOM & JS Heap Preserved on Survivors | 0/49 | **49/49** | **49/49** |
| `localStorage` Preserved Live on Survivors | 0/49 | **49/49** | **49/49** |
| Recovery Time to Fresh Verified Task | 283.15 ms (full daemon restart) | 260.06 ms (in-place) | 375.62 ms (in-place) |
| State Lost | ALL 49/49 sibling tabs died with the single marrow daemon process (exit code 101): 100% of live DOM, JS heap, open CDP sessions, and uncommitted localStorage across all 50 tabs were lost; only on-disk SQLite vault survived restart (intact). | Victim tab #0 only (lost its live DOM, JS heap, and unsaved state); all 49/49 sibling tabs kept live DOM, JS heap, and localStorage intact. | Victim tab #0 only (lost its live DOM, JS heap, and unsaved state); all 49/49 sibling tabs kept live DOM, JS heap, and localStorage intact. |
