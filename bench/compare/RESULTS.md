# Marrow vs. Lightpanda vs. Headless Chromium — Reproducible Benchmark Report

> Generated directly from [`results.json`](./results.json) · Run mode: `full` · Started: `2026-12-29T09:04:52.749Z` · Finished: `2026-12-29T09:05:50.031Z`

## 1. Test Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | linux arm64, Linux `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU (arm64), 7.74 GiB RAM, `CLK_TCK=100` |
| Driver Runtime | Node.js v24.24.0 (zero npm dependencies, local `127.0.0.1` HTTP, `Cache-Control: no-store`) |
| Marrow | `marrow 0.4.0 (f2fc720)` · `marrow` SHA-256 `ba1455a7b930` · `marrowd` SHA-256 `70959060936a` |
| Lightpanda | `Lightpanda 1.0.11` · SHA-256 `8b0f4797f8a9` |
| Headless Chromium | `Google Chrome for Testing 161.0.8219.4` · SHA-256 `bbef7a14b8e2` |
| Rounds & Concurrencies | 4 interleaved rounds per concurrency (1, 50), 100% DOM outcome verification |

## 2. Cold Start & Idle Memory Footprint

| Engine | Cold Boot to Ready (ms, med / min–max) | Cold Start -> First Verified Page (ms) | Idle PSS (MiB) | Idle RSS (MiB) | Idle Procs |
|---|---:|---:|---:|---:|---:|
| Marrow (MCP) | 14.7 (13.5–15.9) | 23.8 (22.1–26.8) | 9.7 (8.5–10.5) | 11.6 (10.4–12.4) | 1 |
| Marrow (CDP) | 20.2 (19.2–20.7) | 24.6 (24.6–35.0) | 15.8 (15.8–15.8) | 17.7 (17.7–17.7) | 1 |
| Lightpanda (CDP) | 15.3 (15.0–15.7) | 21.1 (20.6–21.5) | 11.2 (11.1–11.2) | 12.3 (12.3–12.4) | 1 |
| Headless Chromium (CDP) | 35.3 (20.6–52.0) | 55.6 (45.0–79.6) | 106.4 (105.7–106.5) | 256.9 (236.0–258.9) | 5 |

## 3a. Core Workloads at 50 Concurrent Agents (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 800/800 | 5364.7 (5102.1–5572.9) | 8.2 | 13.4 | 14.4 | 115.8 (115.7–116.0) | 322.6 | 51 | 0.85 |
| 1. Static Read & Extract | Marrow (CDP) | 800/800 | 6562.8 (6051.2–6722.5) | 6.6 | 10.6 | 12.6 | 99.6 (99.0–100.4) | 101.7 | 1 | 0.75 |
| 1. Static Read & Extract | Lightpanda (CDP) | 800/800 | 1684.2 (1572.9–1761.2) | 21.9 | 56.9 | 69.8 | 143.9 (143.5–144.0) | 145.3 | 1 | 3.38 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 800/800 | 345.7 (333.9–349.7) | 144.3 | 151.8 | 153.6 | 936.3 (922.8–947.5) | 5363.7 | 55 | 13.63 |
| 2. Interactive Form / Cart | Marrow (MCP) | 600/600 | 2968.6 (2860.3–3009.9) | 16.1 | 21.7 | 23.7 | 119.0 (118.5–120.1) | 326.1 | 51 | 1.57 |
| 2. Interactive Form / Cart | Marrow (CDP) | 600/600 | 4080.3 (3881.3–4152.7) | 10.9 | 15.4 | 19.7 | 100.9 (99.5–101.4) | 103.0 | 1 | 1.20 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 600/600 | 1514.4 (1459.3–1555.2) | 27.7 | 56.9 | 69.8 | 152.0 (151.7–152.1) | 153.4 | 1 | 3.80 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 600/600 | 268.0 (263.0–270.1) | 185.8 | 195.2 | 205.6 | 1214.7 (1214.3–1219.3) | 5861.6 | 55 | 18.13 |
| 3. Cookies + localStorage | Marrow (MCP) | 600/600 | 3472.6 (3368.1–3708.9) | 13.4 | 18.5 | 20.5 | 117.3 (116.9–117.7) | 324.3 | 51 | 1.53 |
| 3. Cookies + localStorage | Marrow (CDP) | 600/600 | 3711.9 (3219.1–3945.1) | 12.5 | 18.6 | 20.7 | 100.9 (100.5–101.2) | 102.9 | 1 | 1.43 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 600/600 | 789.0 (766.0–830.2) | 58.1 | 94.6 | 108.4 | 153.8 (153.6–153.9) | 155.2 | 1 | 7.10 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 600/600 | 159.5 (159.3–160.3) | 311.4 | 323.1 | 326.8 | 1315.5 (1314.9–1316.4) | 5867.9 | 55 | 29.63 |
| 4. React 100-Item SPA | Marrow (MCP) | 400/400 | 1092.7 (987.4–1131.2) | 39.0 | 59.6 | 63.9 | 194.7 (191.1–211.9) | 401.5 | 51 | 6.10 |
| 4. React 100-Item SPA | Marrow (CDP) | 400/400 | 1133.7 (1109.6–1201.1) | 38.0 | 54.0 | 60.3 | 172.8 (171.9–176.9) | 174.8 | 1 | 5.70 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 400/400 | 367.0 (351.7–376.9) | 109.3 | 204.3 | 220.7 | 232.2 (228.2–235.9) | 233.6 | 1 | 17.10 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 400/400 | 178.7 (147.0–183.6) | 277.4 | 298.5 | 311.5 | 1789.2 (1782.4–1793.5) | 6648.8 | 55 | 30.45 |

## 3b. Core Workloads at 1 Concurrent Agent (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 400/400 | 1523.3 (1414.2–1555.5) | 0.6 | 0.8 | 1.0 | 20.0 (20.0–20.0) | 24.6 | 2 | 0.45 |
| 1. Static Read & Extract | Marrow (CDP) | 400/400 | 1648.8 (1616.5–1675.7) | 0.6 | 0.8 | 0.9 | 17.9 (17.9–17.9) | 19.9 | 1 | 0.50 |
| 1. Static Read & Extract | Lightpanda (CDP) | 400/400 | 714.0 (702.1–728.1) | 1.4 | 1.6 | 1.9 | 23.9 (23.9–23.9) | 25.4 | 1 | 2.40 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 400/400 | 204.5 (203.5–206.7) | 4.8 | 5.8 | 6.2 | 282.0 (281.9–282.1) | 521.2 | 6 | 11.80 |
| 2. Interactive Form / Cart | Marrow (MCP) | 200/200 | 655.1 (647.9–667.1) | 1.5 | 1.8 | 2.1 | 20.0 (20.0–20.0) | 24.7 | 2 | 1.00 |
| 2. Interactive Form / Cart | Marrow (CDP) | 200/200 | 881.1 (864.2–886.3) | 1.1 | 1.5 | 1.9 | 18.2 (18.2–18.2) | 20.3 | 1 | 0.90 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 200/200 | 560.1 (551.8–566.6) | 1.7 | 2.1 | 2.4 | 26.0 (25.9–26.0) | 27.4 | 1 | 2.60 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 200/200 | 140.2 (139.6–142.8) | 6.7 | 7.9 | 17.0 | 296.7 (296.4–299.5) | 552.5 | 6 | 14.90 |
| 3. Cookies + localStorage | Marrow (MCP) | 160/160 | 662.3 (624.0–676.1) | 1.4 | 2.0 | 2.6 | 20.1 (20.1–20.1) | 24.7 | 2 | 1.25 |
| 3. Cookies + localStorage | Marrow (CDP) | 160/160 | 792.2 (758.9–826.8) | 1.2 | 1.6 | 2.0 | 18.3 (18.3–18.3) | 20.3 | 1 | 1.00 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 160/160 | 353.0 (339.1–360.1) | 2.8 | 3.3 | 3.4 | 26.4 (26.4–26.4) | 27.8 | 1 | 5.13 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 160/160 | 93.5 (92.6–95.9) | 10.5 | 12.3 | 14.5 | 289.0 (284.6–299.3) | 541.0 | 6 | 25.63 |
| 4. React 100-Item SPA | Marrow (MCP) | 64/64 | 229.0 (225.7–241.5) | 4.1 | 5.3 | 5.9 | 24.7 (24.7–24.7) | 29.3 | 2 | 3.75 |
| 4. React 100-Item SPA | Marrow (CDP) | 64/64 | 259.1 (254.3–264.9) | 3.8 | 4.5 | 4.7 | 21.3 (20.7–22.9) | 23.3 | 1 | 3.75 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 64/64 | 53.8 (51.2–54.3) | 18.2 | 20.9 | 21.2 | 32.1 (32.0–32.2) | 33.5 | 1 | 12.19 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 64/64 | 84.8 (81.1–100.8) | 10.1 | 19.1 | 19.8 | 298.5 (279.9–308.8) | 550.6 | 6 | 22.19 |

## 4. Web Capability Compatibility Matrix (8 Probes)

| Probe | Marrow (CDP) | Lightpanda (CDP) | Headless Chromium (CDP) |
|---|---|---|---|
| 1. Static Read & Extract | PASS | PASS | PASS |
| 2. Interactive Form / Cart | PASS | PASS | PASS |
| 3. Cookies + localStorage | PASS | PASS | PASS |
| 4. React 100-Item SPA | PASS | PASS | PASS |
| 5. ES Module Graph + `import()` | PASS | PASS | PASS |
| 6. CSS Box Layout | PASS | PASS | PASS |
| 7. BigInt + Modern Web APIs | PASS (8/8) | PASS (8/8) | PASS (8/8) |
| 8. WebAssembly + Linear Memory | PASS | PASS | PASS |
| **Total Passed** | **8/8** | **8/8** | **8/8** |

### Modern Web API Sub-Checks (Probe 7 Breakdown)

| API | Marrow (CDP) | Lightpanda (CDP) | Headless Chromium (CDP) |
|---|---|---|---|
| `bigint` | PASS | PASS | PASS |
| `shared_arraybuffer` | PASS | PASS | PASS |
| `text_codec` | PASS | PASS | PASS |
| `formdata` | PASS | PASS | PASS |
| `abort` | PASS | PASS | PASS |
| `crypto` | PASS | PASS | PASS |
| `structuredClone` | PASS | PASS | PASS |
| `intl` | PASS | PASS | PASS |

## 5. Modern Web Capability Timed Benchmarks (Single Agent, 4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s) | p50 (ms) | p95 (ms) | Live PSS (MiB) | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|
| 5. ES Module Graph + `import()` | Marrow (CDP) | 160/160 | 1227.3 (1202.2–1252.6) | 0.8 | 1.1 | 17.9 | 0.63 |
| 5. ES Module Graph + `import()` | Lightpanda (CDP) | 160/160 | 569.7 (550.7–591.9) | 1.7 | 2.1 | 24.0 | 2.63 |
| 5. ES Module Graph + `import()` | Headless Chromium (CDP) | 160/160 | 161.5 (153.7–170.6) | 5.9 | 7.5 | 201.4 | 14.13 |
| 6. CSS Box Layout | Marrow (CDP) | 160/160 | 1610.8 (1548.0–1725.2) | 0.6 | 0.8 | 18.1 | 0.50 |
| 6. CSS Box Layout | Lightpanda (CDP) | 160/160 | 692.1 (686.9–716.2) | 1.4 | 1.8 | 26.0 | 2.63 |
| 6. CSS Box Layout | Headless Chromium (CDP) | 160/160 | 206.5 (196.9–213.2) | 4.7 | 5.9 | 239.2 | 11.50 |
| 7. BigInt + Modern Web APIs | Marrow (CDP) | 160/160 | 717.6 (704.1–749.9) | 1.4 | 1.7 | 18.9 | 1.25 |
| 7. BigInt + Modern Web APIs | Lightpanda (CDP) | 160/160 | 543.1 (523.8–551.6) | 1.8 | 2.2 | 36.8 | 3.13 |
| 7. BigInt + Modern Web APIs | Headless Chromium (CDP) | 160/160 | 124.1 (113.8–132.9) | 5.9 | 15.3 | 307.4 | 15.00 |
| 8. WebAssembly + Linear Memory | Marrow (CDP) | 160/160 | 1367.9 (1239.3–1390.2) | 0.7 | 0.9 | 18.7 | 0.50 |
| 8. WebAssembly + Linear Memory | Lightpanda (CDP) | 160/160 | 84.4 (82.4–85.3) | 11.2 | 14.3 | 37.8 | 3.25 |
| 8. WebAssembly + Linear Memory | Headless Chromium (CDP) | 160/160 | 89.1 (83.6–92.7) | 14.0 | 15.8 | 272.1 | 16.38 |

## 6. Multi-Step Agent Token Efficiency (5-Step E-Commerce Workflow)

Fixture: `/agent-app.html (20-product catalog + search + category filter + cart + checkout)` · Token estimate: `ceil(utf8_bytes / 4)` · All modes verified identical final DOM state (`Order confirmed: 1 item ($89)`).

| Mode | Step 1 (open) | Step 2 (type) | Step 3 (select) | Step 4 (add) | Step 5 (checkout) | 5-Step Total Bytes | Est. Tokens | vs. Chromium DOM | vs. Chromium AX |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `marrow-full` | 7,910 B | 3,265 B | 2,635 B | 2,659 B | 2,652 B | **19,121** | **4,781** | 2.4x | 16.3x |
| `marrow-interactive` | 3,450 B | 1,630 B | 1,376 B | 1,376 B | 1,367 B | **9,199** | **2,300** | 5.0x | 33.8x |
| `marrow-diff` | 7,910 B | 6,219 B | 1,735 B | 320 B | 247 B | **16,431** | **4,108** | 2.8x | 18.9x |
| `marrow-interactive-diff` | 3,450 B | 3,363 B | 1,328 B | 198 B | 188 B | **8,527** | **2,132** | 5.4x | 36.5x |
| `marrow-no-snapshot` | 3,450 B | 724 B | 723 B | 720 B | 720 B | **6,337** | **1,585** | 7.2x | 49.1x |
| `lightpanda-dom` | 12,969 B | 8,645 B | 8,071 B | 8,095 B | 8,088 B | **45,868** | **11,467** | 1.0x | 6.8x |
| `lightpanda-ax` | 57,599 B | 28,859 B | 24,987 B | 25,011 B | 25,004 B | **161,460** | **40,365** | 0.3x | 1.9x |
| `chromium-dom` | 12,968 B | 8,644 B | 8,070 B | 8,094 B | 8,087 B | **45,863** | **11,466** | 1.0x | 6.8x |
| `chromium-ax` | 120,425 B | 54,479 B | 45,379 B | 45,451 B | 45,439 B | **311,173** | **77,794** | 0.1x | 1.0x |

## 7. Marrow Native Capabilities (Streaming JSONL Batch & Speculative Checkpointing)

### 7a. Streaming JSONL Batch (`marrow batch`)

| Metric | Value |
|---|---|
| Verified Commands | 256/256 (`--max-inflight 32`, exit 0) |
| Throughput | 14390.1 ops/s (17.8 ms total) |
| Latency (p50 / p95 / p99) | 1.00 / 9.00 / 12.00 ms |
| Live Memory (PSS / RSS) | 23.3 MiB / 25.4 MiB (1 proc) |
| CPU per Op | 0.117 ms/op (30.0 ms total) |
| Offline `--record` / `--replay` Determinism | PASS (byte-identical) |

### 7b. Live State Checkpoint & Speculative Forking (`marrow checkpoint`)

| Metric | Value |
|---|---|
| Checkpoint Create Latency | 3.04 ms (1,419,306 bytes) |
| Checkpoint Restore Latency & Rollback | 3.08 ms · Verified: PASS (`[1,"1","step-1"]`) |
| 4x Speculative Fork Time | 4.82 ms (all OK: true) |
| 4x Speculative Branch Exploration | 18.66 ms · Parent untouched: PASS |
| External Mutation Firewall | PASS (0 POSTs reached server) |
| Memory PSS (before / +4 forks / after cleanup) | 19.3 / 29.1 / 23.3 MiB |

## 8. Methodology & Fair Architectural Context

- **Memory Accounting**: Proportional Set Size (`Pss`) and Resident Set Size (`Rss`) are summed directly from Linux `/proc/<pid>/smaps_rollup` across every root process and all descendant processes (including Chromium renderer/utility processes and Marrow `marrow mcp` stdio processes) at the quiescent boundary immediately after each batch while all concurrent contexts remain live.
- **CPU Accounting**: User + kernel CPU time is computed from `/proc/<pid>/stat` (`utime + stime + cutime + cstime`) across the full process tree before and after each timed batch, scaled by `sysconf(_SC_CLK_TCK)` and divided by verified task count.
- **Optimal Per-Engine CDP Topology**: Headless Chromium uses 1 shared browser WebSocket multiplexing isolated `BrowserContext` flattened sessions (empirically faster than 50 separate WebSockets); Lightpanda uses 1 WebSocket per `BrowserContext` (`--cdp-max-connections 64`, required because Lightpanda permits one `BrowserContext` per WebSocket); Marrow CDP uses 1 WebSocket per context.
- **Architectural Trade-offs**:
  - **JS Engine**: Lightpanda and Headless Chromium run V8 (JIT); Marrow runs a zero-JIT bytecode VM written in Blood + C11.
  - **Persistence & Encryption**: Marrow persists dirty profile state (cookies, `localStorage`, history) into an AES-256-GCM encrypted SQLite WAL vault (`0600`) on state-mutating workloads (`state`, `cart`); Lightpanda holds session state in memory only.
  - **Rendering**: Headless Chromium runs full Blink/Skia pixel rendering and multi-process site isolation; Marrow Tier 1/2 and Lightpanda are headless DOM/JS engines without pixel painting (Marrow provides opt-in `--tier 3` when pixel rendering or screenshots are needed).
- **Reproduce**: Run `bash tools/compare_bench.sh` inside the Linux ARM64 environment.
