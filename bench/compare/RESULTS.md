# Marrow vs. Lightpanda vs. Headless Chromium — Reproducible Benchmark Report

> Generated directly from [`results.json`](./results.json) · Run mode: `full` · Started: `2026-12-28T15:00:01.164Z` · Finished: `2026-12-28T15:01:02.167Z`

## 1. Test Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | linux arm64, Linux `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU (arm64), 7.74 GiB RAM, `CLK_TCK=100` |
| Driver Runtime | Node.js v24.24.0 (zero npm dependencies, local `127.0.0.1` HTTP, `Cache-Control: no-store`) |
| Marrow | `Marrow/0.1 (bdeac1e)` · `marrow` SHA-256 `2ffda5461c13` · `marrowd` SHA-256 `e3b4f5020598` |
| Lightpanda | `Lightpanda 1.0.11` · SHA-256 `8b0f4797f8a9` |
| Headless Chromium | `Google Chrome for Testing 161.0.8219.4` · SHA-256 `bbef7a14b8e2` |
| Rounds & Concurrencies | 4 interleaved rounds per concurrency (1, 50), 100% DOM outcome verification |

## 2. Cold Start & Idle Memory Footprint

| Engine | Cold Boot to Ready (ms, med / min–max) | Cold Start -> First Verified Page (ms) | Idle PSS (MiB) | Idle RSS (MiB) | Idle Procs |
|---|---:|---:|---:|---:|---:|
| Marrow (MCP) | 15.3 (15.1–17.1) | 24.4 (23.3–28.9) | 7.6 (7.1–10.7) | 9.7 (9.1–12.8) | 1 |
| Marrow (CDP) | 20.8 (19.3–21.6) | 28.8 (24.5–32.7) | 11.6 (11.6–11.6) | 13.7 (13.7–13.7) | 1 |
| Lightpanda (CDP) | 17.5 (15.8–18.7) | 23.8 (23.0–24.8) | 11.0 (11.0–11.1) | 12.4 (12.4–12.4) | 1 |
| Headless Chromium (CDP) | 36.3 (35.0–36.8) | 58.4 (57.9–63.3) | 105.7 (105.7–105.8) | 259.3 (257.3–259.4) | 5 |

## 3a. Core Workloads at 50 Concurrent Agents (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 800/800 | 5968.3 (5747.2–6492.4) | 7.2 | 11.4 | 12.9 | 107.5 (107.3–108.4) | 284.9 | 51 | 0.70 |
| 1. Static Read & Extract | Marrow (CDP) | 800/800 | 6498.2 (6219.2–7186.9) | 6.8 | 10.4 | 12.8 | 96.4 (96.2–98.9) | 98.6 | 1 | 0.72 |
| 1. Static Read & Extract | Lightpanda (CDP) | 800/800 | 1680.8 (1564.8–1769.3) | 22.6 | 54.7 | 65.9 | 143.6 (143.5–143.8) | 145.2 | 1 | 3.33 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 800/800 | 325.1 (242.7–342.7) | 151.8 | 168.0 | 169.5 | 944.3 (937.8–947.2) | 5382.7 | 55 | 14.13 |
| 2. Interactive Form / Cart | Marrow (MCP) | 600/600 | 2775.6 (2670.4–2908.3) | 16.8 | 23.2 | 26.3 | 111.6 (111.1–112.0) | 288.7 | 51 | 1.53 |
| 2. Interactive Form / Cart | Marrow (CDP) | 600/600 | 3565.3 (3399.4–3854.8) | 12.5 | 19.5 | 22.6 | 96.1 (95.3–96.7) | 98.3 | 1 | 1.30 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 600/600 | 1383.6 (1369.4–1532.7) | 29.2 | 59.6 | 74.0 | 151.7 (151.4–151.8) | 153.3 | 1 | 4.13 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 600/600 | 250.8 (220.1–258.4) | 202.9 | 223.5 | 244.9 | 1206.1 (1185.2–1215.2) | 5847.8 | 55 | 19.63 |
| 3. Cookies + localStorage | Marrow (MCP) | 600/600 | 3182.8 (2979.3–3399.9) | 13.8 | 19.7 | 21.3 | 111.8 (111.5–112.3) | 289.0 | 51 | 1.57 |
| 3. Cookies + localStorage | Marrow (CDP) | 600/600 | 3267.6 (2869.8–3331.5) | 13.8 | 20.3 | 23.2 | 95.8 (95.3–96.5) | 98.0 | 1 | 1.60 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 600/600 | 735.4 (700.5–767.9) | 61.6 | 102.7 | 125.7 | 153.7 (153.4–153.8) | 155.3 | 1 | 7.37 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 600/600 | 155.9 (153.1–159.7) | 321.6 | 332.7 | 334.0 | 1314.4 (1313.2–1315.4) | 5869.5 | 55 | 30.33 |
| 4. React 100-Item SPA | Marrow (MCP) | 400/400 | 662.1 (630.4–689.1) | 66.3 | 87.8 | 106.6 | 241.5 (237.0–244.7) | 418.4 | 51 | 10.30 |
| 4. React 100-Item SPA | Marrow (CDP) | 400/400 | 654.1 (628.8–683.7) | 65.0 | 86.3 | 96.7 | 221.2 (220.9–221.3) | 223.4 | 1 | 10.25 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 400/400 | 374.6 (324.4–376.2) | 108.4 | 206.7 | 229.9 | 229.9 (227.6–232.7) | 231.6 | 1 | 16.65 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 400/400 | 178.0 (165.1–180.3) | 278.9 | 289.0 | 293.5 | 1787.0 (1786.9–1788.3) | 6648.7 | 55 | 31.10 |

## 3b. Core Workloads at 1 Concurrent Agent (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 400/400 | 1508.8 (1404.4–1667.3) | 0.6 | 0.9 | 1.1 | 15.1 (15.1–15.1) | 19.9 | 2 | 0.50 |
| 1. Static Read & Extract | Marrow (CDP) | 400/400 | 1814.2 (1672.3–1883.8) | 0.5 | 0.7 | 1.0 | 13.9 (13.8–13.9) | 16.1 | 1 | 0.40 |
| 1. Static Read & Extract | Lightpanda (CDP) | 400/400 | 697.0 (669.6–721.2) | 1.4 | 1.8 | 2.2 | 23.4 (23.4–23.8) | 25.1 | 1 | 2.50 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 400/400 | 199.1 (197.9–203.5) | 5.0 | 5.8 | 6.1 | 281.4 (281.1–281.5) | 521.3 | 6 | 12.15 |
| 2. Interactive Form / Cart | Marrow (MCP) | 200/200 | 668.1 (636.0–692.8) | 1.5 | 1.8 | 1.9 | 15.3 (15.2–15.3) | 20.1 | 2 | 1.00 |
| 2. Interactive Form / Cart | Marrow (CDP) | 200/200 | 920.1 (764.3–937.0) | 1.1 | 1.3 | 1.5 | 13.9 (13.9–14.0) | 16.2 | 1 | 0.80 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 200/200 | 549.9 (525.0–561.9) | 1.8 | 2.1 | 2.4 | 25.5 (25.2–25.8) | 27.2 | 1 | 2.80 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 200/200 | 136.0 (134.5–137.0) | 6.9 | 8.2 | 18.1 | 297.0 (295.4–298.5) | 554.0 | 6 | 15.40 |
| 3. Cookies + localStorage | Marrow (MCP) | 160/160 | 672.1 (655.3–740.0) | 1.4 | 2.0 | 2.2 | 15.3 (15.2–15.3) | 20.1 | 2 | 1.13 |
| 3. Cookies + localStorage | Marrow (CDP) | 160/160 | 842.4 (779.9–858.2) | 1.1 | 1.4 | 1.5 | 13.9 (13.9–14.0) | 16.2 | 1 | 1.00 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 160/160 | 337.4 (332.9–346.8) | 2.9 | 3.5 | 3.5 | 26.1 (25.9–26.2) | 27.7 | 1 | 5.25 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 160/160 | 91.1 (88.8–92.4) | 10.9 | 13.1 | 14.8 | 281.9 (279.8–284.2) | 535.3 | 6 | 26.88 |
| 4. React 100-Item SPA | Marrow (MCP) | 64/64 | 133.9 (130.4–140.9) | 7.4 | 8.2 | 8.6 | 18.9 (18.9–18.9) | 23.8 | 2 | 6.25 |
| 4. React 100-Item SPA | Marrow (CDP) | 64/64 | 142.2 (140.5–147.4) | 6.9 | 7.7 | 8.1 | 17.4 (17.3–17.6) | 19.6 | 1 | 6.56 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 64/64 | 55.1 (53.5–55.9) | 18.1 | 19.4 | 19.4 | 31.7 (31.5–32.0) | 33.4 | 1 | 13.13 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 64/64 | 83.2 (77.7–88.2) | 10.1 | 20.0 | 20.4 | 290.9 (288.8–292.1) | 543.6 | 6 | 23.44 |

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
| 5. ES Module Graph + `import()` | Marrow (CDP) | 160/160 | 1218.4 (1118.9–1294.2) | 0.8 | 1.2 | 13.9 | 0.63 |
| 5. ES Module Graph + `import()` | Lightpanda (CDP) | 160/160 | 573.1 (530.3–574.9) | 1.7 | 2.1 | 23.8 | 2.50 |
| 5. ES Module Graph + `import()` | Headless Chromium (CDP) | 160/160 | 162.3 (156.6–169.0) | 6.1 | 7.1 | 200.9 | 14.88 |
| 6. CSS Box Layout | Marrow (CDP) | 160/160 | 1752.8 (1722.3–1827.9) | 0.5 | 0.7 | 13.9 | 0.38 |
| 6. CSS Box Layout | Lightpanda (CDP) | 160/160 | 685.9 (645.2–716.6) | 1.4 | 1.7 | 25.9 | 2.50 |
| 6. CSS Box Layout | Headless Chromium (CDP) | 160/160 | 206.7 (196.8–211.4) | 4.9 | 5.8 | 238.5 | 12.00 |
| 7. BigInt + Modern Web APIs | Marrow (CDP) | 160/160 | 362.9 (356.6–376.1) | 2.7 | 3.1 | 14.5 | 2.50 |
| 7. BigInt + Modern Web APIs | Lightpanda (CDP) | 160/160 | 530.0 (506.5–551.9) | 1.9 | 2.3 | 36.6 | 3.13 |
| 7. BigInt + Modern Web APIs | Headless Chromium (CDP) | 160/160 | 120.0 (101.7–122.9) | 6.1 | 15.3 | 304.2 | 15.25 |
| 8. WebAssembly + Linear Memory | Marrow (CDP) | 160/160 | 1187.9 (1119.3–1283.0) | 0.8 | 1.1 | 14.5 | 0.63 |
| 8. WebAssembly + Linear Memory | Lightpanda (CDP) | 160/160 | 89.5 (87.8–91.0) | 10.9 | 12.3 | 37.6 | 3.63 |
| 8. WebAssembly + Linear Memory | Headless Chromium (CDP) | 160/160 | 83.8 (78.2–89.6) | 14.3 | 15.7 | 269.9 | 17.50 |

## 6. Multi-Step Agent Token Efficiency (5-Step E-Commerce Workflow)

Fixture: `/agent-app.html (20-product catalog + search + category filter + cart + checkout)` · Token estimate: `ceil(utf8_bytes / 4)` · All modes verified identical final DOM state (`Order confirmed: 1 item ($89)`).

| Mode | Step 1 (open) | Step 2 (type) | Step 3 (select) | Step 4 (add) | Step 5 (checkout) | 5-Step Total Bytes | Est. Tokens | vs. Chromium DOM | vs. Chromium AX |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `marrow-full` | 6,488 B | 2,638 B | 2,114 B | 2,138 B | 2,131 B | **15,509** | **3,878** | 3.0x | 20.1x |
| `marrow-interactive` | 2,028 B | 1,003 B | 855 B | 855 B | 846 B | **5,587** | **1,397** | 8.2x | 55.7x |
| `marrow-diff` | 6,488 B | 4,848 B | 1,265 B | 320 B | 247 B | **13,168** | **3,292** | 3.5x | 23.6x |
| `marrow-interactive-diff` | 2,028 B | 1,992 B | 858 B | 198 B | 188 B | **5,264** | **1,316** | 8.7x | 59.1x |
| `marrow-no-snapshot` | 2,028 B | 724 B | 723 B | 720 B | 720 B | **4,915** | **1,229** | 9.3x | 63.3x |
| `lightpanda-dom` | 12,969 B | 8,645 B | 8,071 B | 8,095 B | 8,088 B | **45,868** | **11,467** | 1.0x | 6.8x |
| `lightpanda-ax` | 57,599 B | 28,859 B | 24,987 B | 25,011 B | 25,004 B | **161,460** | **40,365** | 0.3x | 1.9x |
| `chromium-dom` | 12,968 B | 8,644 B | 8,070 B | 8,094 B | 8,087 B | **45,863** | **11,466** | 1.0x | 6.8x |
| `chromium-ax` | 120,425 B | 54,479 B | 45,379 B | 45,451 B | 45,439 B | **311,173** | **77,794** | 0.1x | 1.0x |

## 7. Marrow Native Capabilities (Streaming JSONL Batch & Speculative Checkpointing)

### 7a. Streaming JSONL Batch (`marrow batch`)

| Metric | Value |
|---|---|
| Verified Commands | 256/256 (`--max-inflight 32`, exit 0) |
| Throughput | 23791.8 ops/s (10.8 ms total) |
| Latency (p50 / p95 / p99) | 1.00 / 2.00 / 3.00 ms |
| Live Memory (PSS / RSS) | 14.0 MiB / 16.2 MiB (1 proc) |
| CPU per Op | 0.078 ms/op (20.0 ms total) |
| Offline `--record` / `--replay` Determinism | PASS (byte-identical) |

### 7b. Live State Checkpoint & Speculative Forking (`marrow checkpoint`)

| Metric | Value |
|---|---|
| Checkpoint Create Latency | 3.03 ms (1,287,176 bytes) |
| Checkpoint Restore Latency & Rollback | 2.43 ms · Verified: PASS (`[1,"1","step-1"]`) |
| 4x Speculative Fork Time | 4.65 ms (all OK: true) |
| 4x Speculative Branch Exploration | 16.37 ms · Parent untouched: PASS |
| External Mutation Firewall | PASS (0 POSTs reached server) |
| Memory PSS (before / +4 forks / after cleanup) | 13.6 / 21.8 / 17.2 MiB |

## 8. Methodology & Fair Architectural Context

- **Memory Accounting**: Proportional Set Size (`Pss`) and Resident Set Size (`Rss`) are summed directly from Linux `/proc/<pid>/smaps_rollup` across every root process and all descendant processes (including Chromium renderer/utility processes and Marrow `marrow mcp` stdio processes) at the quiescent boundary immediately after each batch while all concurrent contexts remain live.
- **CPU Accounting**: User + kernel CPU time is computed from `/proc/<pid>/stat` (`utime + stime + cutime + cstime`) across the full process tree before and after each timed batch, scaled by `sysconf(_SC_CLK_TCK)` and divided by verified task count.
- **Optimal Per-Engine CDP Topology**: Headless Chromium uses 1 shared browser WebSocket multiplexing isolated `BrowserContext` flattened sessions (empirically faster than 50 separate WebSockets); Lightpanda uses 1 WebSocket per `BrowserContext` (`--cdp-max-connections 64`, required because Lightpanda permits one `BrowserContext` per WebSocket); Marrow CDP uses 1 WebSocket per context.
- **Architectural Trade-offs**:
  - **JS Engine**: Lightpanda and Headless Chromium run V8 (JIT); Marrow runs a zero-JIT bytecode VM written in Blood + C11.
  - **Persistence & Encryption**: Marrow persists dirty profile state (cookies, `localStorage`, history) into an AES-256-GCM encrypted SQLite WAL vault (`0600`) on state-mutating workloads (`state`, `cart`); Lightpanda holds session state in memory only.
  - **Rendering**: Headless Chromium runs full Blink/Skia pixel rendering and multi-process site isolation; Marrow Tier 1/2 and Lightpanda are headless DOM/JS engines without pixel painting (Marrow provides opt-in `--tier 3` when pixel rendering or screenshots are needed).
- **Reproduce**: Run `bash tools/compare_bench.sh` inside the Linux ARM64 environment.
