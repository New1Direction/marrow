# Native Apple M4 (`darwin/arm64`) Reproducible Benchmark Report

> Generated directly from [`m4_air_results.json`](./m4_air_results.json) · Run mode: `full` · Started: `2026-12-29T09:37:19.449Z` · Finished: `2026-12-29T09:44:33.942Z`

## 1. Native Apple Silicon Hardware & Binary Provenance

| Property | Value |
|---|---|
| Silicon / Machine | **Apple M4** · Mac mini (`Mac16,10`) · 10 cores (4P + 6E) |
| Memory & Page Size | 16 GiB Unified Memory · **16 KiB** macOS ARM64 pages (`hw.pagesize=16384`) |
| OS / Kernel | macOS 26.5.1 (25F80) · Darwin `25.5.0` (`darwin/arm64`, ZERO Docker / ZERO Colima active) |
| Driver Runtime | Node.js v22.22.3 (local `127.0.0.1` HTTP, `Cache-Control: no-store`) |
| Marrow Native | `marrow 0.4.0 (f2fc720)` · Mach-O arm64 · `marrow` `1236f80cd02f` · `marrowd` `1974d1572168` |
| Lightpanda Native | `Lightpanda 1.0.11` (official `lightpanda-aarch64-macos` release) · SHA-256 `0abcfce928da` |
| Google Chrome Native | `Google Chrome 159.0.8154.113` (`--headless=new`) · SHA-256 `e0c92936cb30` |
| Playwright MCP | `@playwright/mcp Version 0.0.88` (stdio JSON-RPC MCP, out-of-tree) |
| Rounds & Concurrencies | 4 interleaved rounds per concurrency (1, 50) · 3-round 15-task workflow suite |

## 2. Cold Boot & Idle Memory Footprint (Native `darwin/arm64`)

| Engine | Cold Boot to Ready (ms, med / min–max) | Cold Start -> First Verified Page (ms) | Idle Phys Footprint (MiB) | Idle RSS (MiB) | Idle Procs |
|---|---:|---:|---:|---:|---:|
| Marrow Native `darwin/arm64` (MCP) | 11.8 (11.3–12.9) | 16.1 (14.9–17.7) | 11.0 (10.9–11.0) | 15.2 (15.2–15.3) | 1 |
| Marrow Native `darwin/arm64` (CDP) | 16.4 (15.8–18.6) | 20.7 (19.5–26.9) | 10.9 (10.9–11.0) | 15.3 (15.3–15.3) | 1 |
| Lightpanda 1.0.11 `aarch64-macos` (CDP) | 13.4 (12.9–14.2) | 18.4 (17.8–19.0) | 7.0 (7.0–7.2) | 16.6 (16.4–16.7) | 1 |
| Google Chrome Headless `darwin/arm64` (CDP) | 246.1 (204.2–322.0) | 353.6 (310.8–431.7) | 175.4 (171.4–176.9) | 658.2 (654.3–659.6) | 7 |

## 3a. Core Workloads at 50 Concurrent Agents (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live Phys Footprint (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Page Reads (Static Extract) | Marrow Native `darwin/arm64` (MCP) | 800/800 | 9238.8 (8939.3–9555.9) | 5.0 | 6.3 | 7.0 | 162.8 (158.5–166.5) | 232.4 | 51 | 0.80 |
| 1. Page Reads (Static Extract) | Marrow Native `darwin/arm64` (CDP) | 800/800 | 9033.5 (8129.3–9341.7) | 5.2 | 7.1 | 7.9 | 110.8 (109.7–111.2) | 117.4 | 1 | 0.76 |
| 1. Page Reads (Static Extract) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 800/800 | 3322.9 (3188.6–3373.0) | 13.5 | 21.3 | 24.9 | 125.5 (120.9–126.7) | 174.6 | 1 | 2.59 |
| 1. Page Reads (Static Extract) | Google Chrome Headless `darwin/arm64` (CDP) | 800/800 | 58.4 (30.3–80.8) | 663.4 | 2112.0 | 2113.3 | 4035.6 (4030.4–4038.3) | 15284.8 | 161 | 74.14 |
| 2. Shopping Checkout (Form / Cart) | Marrow Native `darwin/arm64` (MCP) | 600/600 | 4736.4 (4587.7–5027.1) | 10.2 | 12.2 | 12.9 | 170.5 (170.2–180.8) | 240.1 | 51 | 1.62 |
| 2. Shopping Checkout (Form / Cart) | Marrow Native `darwin/arm64` (CDP) | 600/600 | 5549.5 (5178.5–5787.3) | 8.4 | 11.1 | 12.4 | 120.0 (116.0–122.1) | 126.7 | 1 | 1.25 |
| 2. Shopping Checkout (Form / Cart) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 600/600 | 2913.3 (2872.9–3023.8) | 16.6 | 21.8 | 24.8 | 130.2 (125.1–131.1) | 180.6 | 1 | 2.88 |
| 2. Shopping Checkout (Form / Cart) | Google Chrome Headless `darwin/arm64` (CDP) | 600/600 | 28.0 (27.6–28.1) | 736.5 | 3956.3 | 3957.4 | 4658.8 (4643.1–4664.3) | 15486.1 | 161 | 74.38 |
| 3. Save & Reload (Cookies + localStorage) | Marrow Native `darwin/arm64` (MCP) | 600/600 | 4387.4 (4152.2–4563.5) | 10.9 | 12.8 | 14.9 | 173.4 (172.4–181.3) | 243.0 | 51 | 1.78 |
| 3. Save & Reload (Cookies + localStorage) | Marrow Native `darwin/arm64` (CDP) | 600/600 | 4363.0 (4232.8–4671.3) | 10.6 | 14.1 | 15.0 | 121.6 (118.6–124.6) | 128.3 | 1 | 1.62 |
| 3. Save & Reload (Cookies + localStorage) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 600/600 | 1624.7 (1592.3–1665.4) | 28.7 | 37.5 | 41.9 | 131.1 (126.4–132.1) | 181.7 | 1 | 5.27 |
| 3. Save & Reload (Cookies + localStorage) | Google Chrome Headless `darwin/arm64` (CDP) | 600/600 | 41.4 (40.4–42.5) | 1208.1 | 1282.0 | 1285.2 | 4571.7 (4568.0–4572.5) | 15149.2 | 161 | 108.58 |
| 4. React Interaction (100-Item SPA) | Marrow Native `darwin/arm64` (MCP) | 400/400 | 1457.8 (1424.1–1490.7) | 31.0 | 43.5 | 47.5 | 280.8 (275.9–282.5) | 350.6 | 51 | 5.49 |
| 4. React Interaction (100-Item SPA) | Marrow Native `darwin/arm64` (CDP) | 400/400 | 1615.5 (1603.4–1648.1) | 28.3 | 35.7 | 43.4 | 223.6 (222.3–224.7) | 230.4 | 1 | 5.07 |
| 4. React Interaction (100-Item SPA) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 400/400 | 591.2 (571.0–608.2) | 69.1 | 111.5 | 136.4 | 216.7 (214.0–218.5) | 260.3 | 1 | 14.32 |
| 4. React Interaction (100-Item SPA) | Google Chrome Headless `darwin/arm64` (CDP) | 400/400 | 51.9 (50.5–54.0) | 963.1 | 992.5 | 992.8 | 5110.6 (5086.0–5123.2) | 15402.0 | 161 | 101.95 |

## 3b. Core Workloads at 1 Concurrent Agent (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live Phys Footprint (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Page Reads (Static Extract) | Marrow Native `darwin/arm64` (MCP) | 400/400 | 1873.3 (1765.0–1952.3) | 0.5 | 0.7 | 1.0 | 14.5 (13.9–15.1) | 21.9 | 2 | 0.43 |
| 1. Page Reads (Static Extract) | Marrow Native `darwin/arm64` (CDP) | 400/400 | 1654.1 (1565.2–1790.9) | 0.6 | 0.8 | 1.3 | 13.3 (12.8–13.8) | 19.4 | 1 | 0.47 |
| 1. Page Reads (Static Extract) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 400/400 | 867.3 (831.2–880.4) | 1.1 | 1.5 | 1.8 | 11.4 (11.3–11.5) | 31.1 | 1 | 2.20 |
| 1. Page Reads (Static Extract) | Google Chrome Headless `darwin/arm64` (CDP) | 400/400 | 173.8 (171.5–175.6) | 5.8 | 6.8 | 7.1 | 378.1 (376.4–379.9) | 1314.5 | 14 | 13.37 |
| 2. Shopping Checkout (Form / Cart) | Marrow Native `darwin/arm64` (MCP) | 200/200 | 898.4 (864.4–916.0) | 1.1 | 1.6 | 2.0 | 15.1 (14.1–15.3) | 22.6 | 2 | 0.95 |
| 2. Shopping Checkout (Form / Cart) | Marrow Native `darwin/arm64` (CDP) | 200/200 | 903.1 (856.7–946.3) | 1.0 | 1.6 | 2.0 | 13.8 (13.3–14.4) | 20.0 | 1 | 0.81 |
| 2. Shopping Checkout (Form / Cart) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 200/200 | 665.8 (618.2–685.7) | 1.5 | 1.8 | 2.1 | 11.7 (11.6–11.8) | 32.1 | 1 | 2.28 |
| 2. Shopping Checkout (Form / Cart) | Google Chrome Headless `darwin/arm64` (CDP) | 200/200 | 111.3 (109.5–112.3) | 8.8 | 10.0 | 16.2 | 412.5 (373.0–415.2) | 1356.9 | 14 | 19.53 |
| 3. Save & Reload (Cookies + localStorage) | Marrow Native `darwin/arm64` (MCP) | 160/160 | 834.5 (808.3–866.6) | 1.1 | 1.5 | 1.9 | 15.2 (14.2–15.3) | 22.7 | 2 | 0.99 |
| 3. Save & Reload (Cookies + localStorage) | Marrow Native `darwin/arm64` (CDP) | 160/160 | 787.2 (755.6–808.3) | 1.2 | 1.6 | 1.9 | 14.2 (13.4–14.5) | 20.4 | 1 | 1.00 |
| 3. Save & Reload (Cookies + localStorage) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 160/160 | 426.4 (419.4–432.7) | 2.3 | 2.6 | 3.1 | 12.0 (11.8–12.0) | 32.5 | 1 | 4.37 |
| 3. Save & Reload (Cookies + localStorage) | Google Chrome Headless `darwin/arm64` (CDP) | 160/160 | 78.7 (78.3–79.2) | 12.6 | 14.4 | 15.3 | 406.9 (364.6–409.8) | 1353.5 | 14 | 30.92 |
| 4. React Interaction (100-Item SPA) | Marrow Native `darwin/arm64` (MCP) | 64/64 | 277.2 (275.3–279.6) | 3.5 | 3.9 | 4.2 | 19.2 (18.8–19.4) | 26.9 | 2 | 3.30 |
| 4. React Interaction (100-Item SPA) | Marrow Native `darwin/arm64` (CDP) | 64/64 | 278.0 (264.0–284.7) | 3.5 | 4.1 | 4.2 | 18.5 (17.5–18.9) | 24.9 | 1 | 3.22 |
| 4. React Interaction (100-Item SPA) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 64/64 | 56.2 (54.4–56.7) | 17.9 | 18.7 | 18.9 | 14.7 (14.6–14.9) | 38.0 | 1 | 11.20 |
| 4. React Interaction (100-Item SPA) | Google Chrome Headless `darwin/arm64` (CDP) | 64/64 | 86.0 (73.7–90.2) | 10.0 | 19.4 | 19.6 | 406.3 (388.3–423.9) | 1364.0 | 14 | 22.32 |

## 4. Web Capability Compatibility Matrix (8 Probes, Native `darwin/arm64`)

| Probe | Marrow Native `darwin/arm64` (CDP) | Lightpanda 1.0.11 `aarch64-macos` (CDP) | Google Chrome Headless `darwin/arm64` (CDP) |
|---|---|---|---|
| 1. Page Reads (Static Extract) | PASS | PASS | PASS |
| 2. Shopping Checkout (Form / Cart) | PASS | PASS | PASS |
| 3. Save & Reload (Cookies + localStorage) | PASS | PASS | PASS |
| 4. React Interaction (100-Item SPA) | PASS | PASS | PASS |
| 5. ES Module Graph + `import()` | PASS | PASS | PASS |
| 6. CSS Box Layout | PASS | PASS | PASS |
| 7. BigInt + Modern Web APIs | PASS (8/8) | PASS (8/8) | PASS (8/8) |
| 8. WebAssembly + Linear Memory | PASS | PASS | PASS |
| **Total Passed** | **8/8** | **8/8** | **8/8** |

## 5. Modern Web Capability Timed Benchmarks (N=1, 4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s) | p50 (ms) | p95 (ms) | Live Phys Footprint (MiB) | Live RSS (MiB) | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 5. ES Module Graph + `import()` | Marrow Native `darwin/arm64` (CDP) | 160/160 | 1190.0 (1113.1–1267.6) | 0.8 | 1.0 | 13.1 | 19.2 | 0.60 |
| 5. ES Module Graph + `import()` | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 160/160 | 680.5 (672.3–692.1) | 1.4 | 1.9 | 11.3 | 31.0 | 2.38 |
| 5. ES Module Graph + `import()` | Google Chrome Headless `darwin/arm64` (CDP) | 160/160 | 162.3 (159.3–163.0) | 6.3 | 7.1 | 342.2 | 1278.1 | 14.73 |
| 6. CSS Box Layout | Marrow Native `darwin/arm64` (CDP) | 160/160 | 1630.3 (1566.3–1636.1) | 0.6 | 0.7 | 13.4 | 19.7 | 0.49 |
| 6. CSS Box Layout | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 160/160 | 835.1 (828.4–878.4) | 1.1 | 1.5 | 11.7 | 32.6 | 2.19 |
| 6. CSS Box Layout | Google Chrome Headless `darwin/arm64` (CDP) | 160/160 | 172.0 (169.9–173.3) | 5.8 | 6.7 | 366.0 | 1303.8 | 13.47 |
| 7. BigInt + Modern Web APIs | Marrow Native `darwin/arm64` (CDP) | 160/160 | 744.0 (736.8–757.7) | 1.3 | 1.6 | 14.3 | 20.7 | 1.16 |
| 7. BigInt + Modern Web APIs | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 160/160 | 662.5 (599.0–670.1) | 1.5 | 2.0 | 17.1 | 42.1 | 2.64 |
| 7. BigInt + Modern Web APIs | Google Chrome Headless `darwin/arm64` (CDP) | 160/160 | 159.2 (154.2–164.3) | 6.3 | 7.3 | 449.2 | 1397.3 | 15.91 |
| 8. WebAssembly + Linear Memory | Marrow Native `darwin/arm64` (CDP) | 160/160 | 1320.0 (1287.7–1357.1) | 0.7 | 1.1 | 14.4 | 20.9 | 0.60 |
| 8. WebAssembly + Linear Memory | Lightpanda 1.0.11 `aarch64-macos` (CDP) | 160/160 | 85.8 (85.1–86.1) | 11.8 | 12.2 | 17.3 | 43.1 | 3.07 |
| 8. WebAssembly + Linear Memory | Google Chrome Headless `darwin/arm64` (CDP) | 160/160 | 160.3 (157.9–168.8) | 6.1 | 7.4 | 459.7 | 1405.2 | 15.14 |

## 6. Native Apple M4 15-Task WebArena-Style Workflow Suite (3-Round Interleaved Medians)

### 6a. CDP vs. CDP (Common 14/15 Passing Subset & Full 15/15)

| CDP Engine / Extraction | Pass Rate | Common 14-Task Wall (ms) | Full 15-Task Wall (ms) | Active Phys Footprint / RSS (MiB) | Peak Footprint (MiB) | Procs | Common Payload | Est. Tokens | Cost / 1k Runs ($3/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Marrow Native CDP (DOM) | **15/15** (100%) | 54.85 | 71.74 | 16.44 / 22.8 | 18.47 | 1 | 124,536 B | **31,140** | **$93.42** |
| Marrow Native CDP (AX) | **15/15** (100%) | 51.11 | 66.04 | 15.89 / 22.34 | 17.95 | 1 | 325,710 B | **81,433** | **$244.30** |
| Lightpanda 1.0.11 CDP (DOM) | **14/15** (93.33%) | 70.37 | — | 12.2 / 35.81 | 12.89 | 1 | 125,138 B | **31,290** | **$93.87** |
| Lightpanda 1.0.11 CDP (AX) | **14/15** (93.33%) | 68.19 | — | 12.19 / 36.23 | 12.91 | 1 | 739,640 B | **184,915** | **$554.75** |
| Google Chrome Headless CDP (DOM) | **15/15** (100%) | 1004.78 | 1038.85 | 321.25 / 1269.28 | 324.61 | 14 | 124,531 B | **31,138** | **$93.41** |
| Google Chrome Headless CDP (AX) | **15/15** (100%) | 763.76 | 801.63 | 324.2 / 1271.98 | 329.38 | 14 | 1,453,109 B | **363,284** | **$1,089.85** |

### 6b. MCP vs. MCP (All 15 WebArena-Style Workflows)

| MCP Engine / Mode | Pass Rate | 15-Task Wall (ms) | Median Task Wall (ms) | Active Phys Footprint / RSS (MiB) | Peak Footprint (MiB) | Procs | 15-Task Payload | Est. Tokens | vs. Marrow Compact | Cost / 1k Runs ($3/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Marrow Native MCP (`-i --diff` / `markdown` / `tables` / `act --settled`) | **15/15** (100%) | 150.79 | 2.84 | 16.74 / 24.56 | 18.44 | 2 | 70,986 B | **17,752** | 1.0x | **$53.26** |
| Marrow Native MCP (Default Snapshot) | **15/15** (100%) | 47.25 | 3.17 | 16.75 / 24.55 | 18.92 | 2 | 133,371 B | **33,347** | 1.9x | **$100.04** |
| Google Chrome Headless via `@playwright/mcp` | **15/15** (100%) | 20640.2 | 1131.62 | 442.66 / 1041.36 | 468.05 | 10 | 97,172 B | **24,300** | 1.4x | **$72.90** |
| Lightpanda 1.0.11 via `@playwright/mcp --cdp-endpoint` | **0/15** (0%) | 53.58* | — | 97.6 / 144.78 | 97.76 | 2 | 3,814 B (errors) | — (0/15 pass) | N/A (FAIL) | N/A |

#### Observed Native M4 Workflow Failures (Honest Root Causes)

- **`lightpanda-pw-mcp`** (All 15/15 tasks): `Error: browserBackend.callTool: Protocol error (Page.navigate): No page on the STARTUP session; create a real target with Target.createTarget`
- **`lightpanda-cdp-dom`** (`T15_iframe_same_origin_payment`): `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`
- **`lightpanda-cdp-ax`** (`T15_iframe_same_origin_payment`): `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`

## 7. Marrow Native Capabilities on Apple M4 (`marrow batch` & `marrow checkpoint`)

- **Streaming JSONL Batch (`marrow batch`)**: 256/256 verified (`--max-inflight 32`) in **8.7 ms** (**29561.2 ops/s**, p50 1.00 ms, Phys Footprint 20.7 MiB / RSS 26.6 MiB, offline `--record`/`--replay` byte-identical: PASS).
- **Live Checkpoint & 4x Speculative Forking**: create **3.18 ms** (1,419,306 B), restore **2.05 ms** (verified: PASS), 4x parallel fork **3.36 ms**, 4x branch exploration **11.48 ms**, mutation firewall **PASS (0 POSTs reached server)**, Phys Footprint before/+4 forks/after: 12.7 / 23.3 / 23.3 MiB.

## 8. macOS Memory Accounting & Methodology Notes

- **Hardware Transparency**: Measured natively on **Apple M4** (Mac mini, `Mac16,10`, 10 cores: 4 Performance + 6 Efficiency, 16 GiB unified memory, macOS 26.5.1 (25F80)) with Colima idle (0 active Linux VM workloads).
- **macOS 16 KiB Pages & `phys_footprint` vs. `RSS`**: Unlike Linux ARM64 (4 KiB pages, `/proc/<pid>/smaps_rollup` `Pss`), macOS ARM64 uses **16 KiB virtual memory pages** (`hw.pagesize=16384`) and does not expose `/proc`. This runner samples every process in each engine's full descendant tree (daemon + stdio MCP clients + Chrome renderer/GPU/network helpers) via macOS kernel `proc_pid_rusage(pid, RUSAGE_INFO_V4)` (reporting BOTH `ri_phys_footprint` — the exact physical dirty+compressed memory metric reported by Apple's `footprint` tool and Activity Monitor — AND `ri_resident_size` / `ps -o rss=`).
- **CPU Accounting**: Per-process user + kernel CPU time is computed from `proc_pid_rusage(RUSAGE_INFO_V4)` (`ri_user_time + ri_child_user_time + ri_system_time + ri_child_system_time`) scaled by `mach_timebase_info`.
- **Reproduce**: Run `bash tools/m4_bench.sh` natively on macOS Apple Silicon.
