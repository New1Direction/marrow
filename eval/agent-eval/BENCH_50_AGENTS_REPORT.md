# 50-Agent Concurrency & Fault-Isolation Benchmark: Marrow vs. Blood Browser vs. Chrome

> Generated directly from [`bench_50_agents_results.json`](./bench_50_agents_results.json) · Recorded: `2026-12-31T11:19:34.402Z` · Reproduce: `node eval/agent-eval/bench_50_agents.mjs`

## 1. 50-Agent Concurrent Throughput & Total Memory

All 50 isolated BrowserContexts run concurrently against identical local fixtures with 100% DOM receipt verification. Memory is sampled out-of-process every 120 ms without blocking the CDP event loop.

| Metric | Marrow (`marrow 0.7.0`) | Blood Browser (`blood-browser 0.1.14`) | Headless Chrome (`Google Chrome 159.0.8154.113`) |
|---|---:|---:|---:|
| Idle Daemon Memory (Phys Footprint / RSS) | 7.73 / 12.34 MiB (1p) | 4.42 / 15.17 MiB (2p) | 174.57 / 807.98 MiB (10p) |
| **50-Agent Cart Throughput** (200 tasks) | **5395.2 tasks/s** (200/200) | **4633.92 tasks/s** (200/200) | **77.07 tasks/s** (200/200) |
| Cart Latency (med / p95 / max) | 9 / 12.35 / 13.94 ms | 9.83 / 13.54 / 14.99 ms | 600.83 / 807.79 / 816.13 ms |
| Cart Peak Memory (Phys Footprint / RSS / procs) | **128.3 / 134.84 MiB** (1p) | 406.43 / 1185.59 MiB (51p) | 4325.62 / 18298.8 MiB (210p) |
| **50-Agent React Throughput** (100 tasks) | **1182.59 tasks/s** (100/100) | **817.53 tasks/s** (100/100) | **65.74 tasks/s** (100/100) |
| React Latency (med / p95 / max) | 40.85 / 49.7 / 51.31 ms | 56.16 / 89.94 / 90.43 ms | 760.34 / 825.7 / 826.19 ms |
| React Peak Memory (Phys Footprint / RSS / procs) | **210.5 / 217.3 MiB** (1p) | 563.58 / 1397.45 MiB (51p) | 4993.73 / 18591.78 MiB (206p) |

## 2. Fault Isolation: 1 Hostile Agent vs. 49 Healthy Agents

Agent #1 opens a hostile page (`while (true) {}` or 1 MiB/iter memory bomb); 150 ms later Agents #2..#50 concurrently execute & verify `/cart.html` (20 s deadline). Afterwards, a fresh 51st agent runs `/cart.html` to verify server recovery.

| Fault Scenario / Metric | Marrow | Blood Browser | Headless Chrome |
|---|---|---|---|
| **Infinite JS Loop** — Healthy 49 Passed | **49/49** | **49/49** | **49/49** |
| Infinite Loop — Healthy Latency (med / p95 / max) | 8.18 / 28.04 / 41.24 ms | 9.9 / 9.96 / 9.98 ms | 1030.29 / 1035.89 / 1036.75 ms |
| Infinite Loop — Faulty Agent #1 | `stopped_or_unresponsive` (192.14 ms) | `loaded_with_script_stopped` (5001.3 ms) | `timed_out_in_faulty_tab` (8002.77 ms) |
| Infinite Loop — Daemon Survived / Post-Fault Recovery | yes / PASS | yes / PASS | yes / PASS |
| Infinite Loop — Peak Memory (Phys Footprint) | 115.73 MiB (1p) | 357.52 MiB (51p) | 4100.51 MiB (209p) |
| **Memory Bomb / Crash** — Healthy 49 Passed | **49/49** | **49/49** | **49/49** |
| Memory Bomb — Healthy Latency (med / p95 / max) | 5.64 / 6.35 / 6.44 ms | 10.35 / 11.11 / 11.15 ms | 2484.97 / 2513.38 / 2514.73 ms |
| Memory Bomb — Faulty Agent #1 | `loaded_with_script_stopped` (127.38 ms) | `stopped_or_unresponsive` (2192.63 ms) | `timed_out_in_faulty_tab` (8002.62 ms) |
| Memory Bomb — Daemon Survived / Post-Fault Recovery | yes / PASS | yes / PASS | yes / PASS |
| Memory Bomb — Peak Memory (Phys Footprint) | 150.88 MiB (1p) | 2417.98 MiB (51p) | 8498.75 MiB (203p) |
