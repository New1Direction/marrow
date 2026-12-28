# Marrow vs. Lightpanda vs. Headless Chromium — Reproducible Benchmark Report

> Generated directly from [`results.json`](./results.json) · Run mode: `full` · Started: `2026-12-28T17:26:06.999Z` · Finished: `2026-12-28T17:27:09.676Z`

## 1. Test Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | linux arm64, Linux `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU (arm64), 7.74 GiB RAM, `CLK_TCK=100` |
| Driver Runtime | Node.js v24.24.0 (zero npm dependencies, local `127.0.0.1` HTTP, `Cache-Control: no-store`) |
| Marrow | `Marrow/0.1 (aae1395)` · `marrow` SHA-256 `cb8302180aec` · `marrowd` SHA-256 `921049ce952b` |
| Lightpanda | `Lightpanda 1.0.11` · SHA-256 `8b0f4797f8a9` |
| Headless Chromium | `Google Chrome for Testing 161.0.8219.4` · SHA-256 `bbef7a14b8e2` |
| Rounds & Concurrencies | 4 interleaved rounds per concurrency (1, 50), 100% DOM outcome verification |

## 2. Cold Start & Idle Memory Footprint

| Engine | Cold Boot to Ready (ms, med / min–max) | Cold Start -> First Verified Page (ms) | Idle PSS (MiB) | Idle RSS (MiB) | Idle Procs |
|---|---:|---:|---:|---:|---:|
| Marrow (MCP) | 15.2 (14.5–36.0) | 24.5 (24.4–47.2) | 10.4 (9.0–11.9) | 12.4 (11.1–14.0) | 1 |
| Marrow (CDP) | 20.3 (19.6–22.8) | 25.4 (23.7–35.4) | 12.5 (12.5–12.5) | 14.5 (14.5–14.5) | 1 |
| Lightpanda (CDP) | 16.1 (15.2–16.4) | 22.2 (20.8–22.6) | 11.0 (11.0–11.1) | 12.4 (12.4–12.4) | 1 |
| Headless Chromium (CDP) | 34.7 (24.4–36.5) | 57.9 (47.5–59.8) | 105.7 (105.0–105.8) | 258.4 (245.5–259.4) | 5 |

## 3a. Core Workloads at 50 Concurrent Agents (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 800/800 | 5711.0 (3398.1–5978.2) | 7.3 | 12.9 | 15.1 | 106.8 (106.5–107.1) | 299.0 | 51 | 0.72 |
| 1. Static Read & Extract | Marrow (CDP) | 800/800 | 6308.8 (5644.1–6889.6) | 6.8 | 12.0 | 13.1 | 93.3 (93.1–93.5) | 95.5 | 1 | 0.75 |
| 1. Static Read & Extract | Lightpanda (CDP) | 800/800 | 1608.1 (1568.3–1798.3) | 23.5 | 55.5 | 65.3 | 143.7 (143.4–144.2) | 145.3 | 1 | 3.45 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 800/800 | 320.0 (291.8–332.0) | 155.4 | 164.4 | 170.7 | 941.5 (930.7–946.9) | 5376.8 | 55 | 14.28 |
| 2. Interactive Form / Cart | Marrow (MCP) | 600/600 | 2797.7 (2576.5–2838.9) | 16.1 | 24.6 | 28.4 | 111.3 (111.0–111.7) | 303.5 | 51 | 1.57 |
| 2. Interactive Form / Cart | Marrow (CDP) | 600/600 | 3811.6 (3326.6–4039.6) | 11.6 | 17.8 | 19.8 | 92.8 (92.2–93.3) | 95.0 | 1 | 1.20 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 600/600 | 1423.9 (1312.2–1687.4) | 28.5 | 56.8 | 71.0 | 151.7 (151.5–152.1) | 153.4 | 1 | 4.03 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 600/600 | 240.3 (224.3–246.0) | 207.7 | 226.1 | 238.4 | 1197.5 (1185.2–1207.2) | 5832.1 | 55 | 20.30 |
| 3. Cookies + localStorage | Marrow (MCP) | 600/600 | 3040.4 (2905.2–3079.9) | 15.1 | 20.4 | 23.2 | 111.1 (111.0–111.3) | 303.3 | 51 | 1.67 |
| 3. Cookies + localStorage | Marrow (CDP) | 600/600 | 3228.1 (3190.3–3402.0) | 14.5 | 18.8 | 21.8 | 92.5 (92.2–93.5) | 94.8 | 1 | 1.57 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 600/600 | 780.9 (730.5–817.9) | 55.9 | 100.0 | 116.6 | 153.6 (153.6–154.0) | 155.2 | 1 | 7.10 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 600/600 | 150.5 (140.8–153.1) | 330.7 | 346.8 | 348.7 | 1313.6 (1301.4–1314.0) | 5867.3 | 55 | 31.07 |
| 4. React 100-Item SPA | Marrow (MCP) | 400/400 | 615.9 (614.0–627.1) | 68.9 | 90.1 | 98.8 | 224.0 (223.5–224.8) | 416.2 | 51 | 10.55 |
| 4. React 100-Item SPA | Marrow (CDP) | 400/400 | 606.3 (562.9–639.3) | 68.0 | 92.1 | 99.8 | 203.7 (203.2–206.5) | 205.9 | 1 | 10.50 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 400/400 | 333.1 (316.4–357.6) | 124.5 | 204.8 | 226.4 | 229.1 (228.0–229.8) | 230.8 | 1 | 18.05 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 400/400 | 173.3 (142.7–184.7) | 286.4 | 314.0 | 315.7 | 1786.7 (1772.4–1788.3) | 6646.2 | 55 | 31.00 |

## 3b. Core Workloads at 1 Concurrent Agent (4-Round Medians)

| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live PSS (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Static Read & Extract | Marrow (MCP) | 400/400 | 1435.4 (1383.3–1478.2) | 0.6 | 1.0 | 1.5 | 16.4 (16.4–16.4) | 21.3 | 2 | 0.45 |
| 1. Static Read & Extract | Marrow (CDP) | 400/400 | 1679.8 (1562.2–1785.9) | 0.6 | 0.8 | 0.9 | 14.8 (14.8–14.8) | 17.1 | 1 | 0.50 |
| 1. Static Read & Extract | Lightpanda (CDP) | 400/400 | 693.9 (638.5–709.0) | 1.4 | 1.7 | 2.1 | 23.8 (23.7–24.0) | 25.4 | 1 | 2.55 |
| 1. Static Read & Extract | Headless Chromium (CDP) | 400/400 | 194.8 (190.5–195.6) | 5.1 | 6.0 | 6.6 | 281.3 (281.2–281.4) | 520.5 | 6 | 12.40 |
| 2. Interactive Form / Cart | Marrow (MCP) | 200/200 | 606.0 (546.8–651.9) | 1.5 | 2.5 | 2.6 | 16.6 (16.5–16.7) | 21.5 | 2 | 1.10 |
| 2. Interactive Form / Cart | Marrow (CDP) | 200/200 | 898.0 (836.0–959.7) | 1.1 | 1.4 | 1.8 | 14.9 (14.9–14.9) | 17.1 | 1 | 0.80 |
| 2. Interactive Form / Cart | Lightpanda (CDP) | 200/200 | 534.9 (488.6–550.1) | 1.8 | 2.2 | 2.5 | 25.8 (25.8–25.8) | 27.4 | 1 | 2.70 |
| 2. Interactive Form / Cart | Headless Chromium (CDP) | 200/200 | 135.6 (132.0–139.5) | 7.1 | 8.2 | 17.5 | 298.2 (297.8–360.0) | 555.4 | 6 | 15.30 |
| 3. Cookies + localStorage | Marrow (MCP) | 160/160 | 619.0 (532.0–669.6) | 1.5 | 2.3 | 2.6 | 16.6 (16.6–16.7) | 21.5 | 2 | 1.38 |
| 3. Cookies + localStorage | Marrow (CDP) | 160/160 | 774.1 (758.2–877.4) | 1.2 | 1.9 | 2.3 | 14.9 (14.8–14.9) | 17.1 | 1 | 1.00 |
| 3. Cookies + localStorage | Lightpanda (CDP) | 160/160 | 332.4 (324.1–342.7) | 2.9 | 3.5 | 3.7 | 26.2 (26.2–26.2) | 27.8 | 1 | 5.13 |
| 3. Cookies + localStorage | Headless Chromium (CDP) | 160/160 | 89.9 (81.0–91.3) | 10.9 | 14.0 | 14.8 | 281.5 (277.0–285.1) | 535.5 | 6 | 26.75 |
| 4. React 100-Item SPA | Marrow (MCP) | 64/64 | 131.9 (119.9–133.9) | 7.5 | 8.0 | 8.1 | 19.5 (19.1–19.5) | 24.4 | 2 | 6.88 |
| 4. React 100-Item SPA | Marrow (CDP) | 64/64 | 139.4 (135.3–141.3) | 7.2 | 7.5 | 7.6 | 18.0 (17.9–18.5) | 20.2 | 1 | 6.56 |
| 4. React 100-Item SPA | Lightpanda (CDP) | 64/64 | 54.7 (53.5–54.9) | 18.4 | 19.3 | 19.6 | 32.0 (31.9–32.1) | 33.6 | 1 | 12.50 |
| 4. React 100-Item SPA | Headless Chromium (CDP) | 64/64 | 73.1 (58.3–93.3) | 11.6 | 21.3 | 21.5 | 286.4 (283.5–294.4) | 537.3 | 6 | 26.25 |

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
| 5. ES Module Graph + `import()` | Marrow (CDP) | 160/160 | 1260.5 (1164.4–1346.7) | 0.7 | 1.4 | 14.9 | 0.75 |
| 5. ES Module Graph + `import()` | Lightpanda (CDP) | 160/160 | 562.3 (439.1–575.2) | 1.7 | 2.3 | 23.8 | 2.63 |
| 5. ES Module Graph + `import()` | Headless Chromium (CDP) | 160/160 | 156.9 (147.0–160.9) | 6.2 | 7.9 | 200.7 | 15.00 |
| 6. CSS Box Layout | Marrow (CDP) | 160/160 | 1590.4 (954.1–1687.7) | 0.6 | 1.0 | 15.0 | 0.50 |
| 6. CSS Box Layout | Lightpanda (CDP) | 160/160 | 686.6 (576.3–695.4) | 1.4 | 1.7 | 25.9 | 2.63 |
| 6. CSS Box Layout | Headless Chromium (CDP) | 160/160 | 205.4 (195.7–209.1) | 4.8 | 5.7 | 238.5 | 11.50 |
| 7. BigInt + Modern Web APIs | Marrow (CDP) | 160/160 | 641.2 (579.0–696.0) | 1.5 | 2.0 | 15.5 | 1.50 |
| 7. BigInt + Modern Web APIs | Lightpanda (CDP) | 160/160 | 540.0 (504.1–554.1) | 1.8 | 2.2 | 36.6 | 3.00 |
| 7. BigInt + Modern Web APIs | Headless Chromium (CDP) | 160/160 | 116.5 (102.5–133.2) | 6.2 | 15.3 | 303.6 | 15.38 |
| 8. WebAssembly + Linear Memory | Marrow (CDP) | 160/160 | 1321.4 (1198.6–1365.8) | 0.7 | 0.9 | 15.4 | 0.50 |
| 8. WebAssembly + Linear Memory | Lightpanda (CDP) | 160/160 | 89.0 (87.4–90.0) | 11.0 | 12.4 | 37.6 | 3.25 |
| 8. WebAssembly + Linear Memory | Headless Chromium (CDP) | 160/160 | 87.4 (83.1–96.1) | 14.1 | 16.6 | 262.8 | 17.00 |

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
| Throughput | 24662.8 ops/s (10.4 ms total) |
| Latency (p50 / p95 / p99) | 1.00 / 3.00 / 3.45 ms |
| Live Memory (PSS / RSS) | 15.6 MiB / 17.8 MiB (1 proc) |
| CPU per Op | 0.117 ms/op (30.0 ms total) |
| Offline `--record` / `--replay` Determinism | PASS (byte-identical) |

### 7b. Live State Checkpoint & Speculative Forking (`marrow checkpoint`)

| Metric | Value |
|---|---|
| Checkpoint Create Latency | 2.47 ms (1,236,903 bytes) |
| Checkpoint Restore Latency & Rollback | 2.41 ms · Verified: PASS (`[1,"1","step-1"]`) |
| 4x Speculative Fork Time | 4.70 ms (all OK: true) |
| 4x Speculative Branch Exploration | 17.04 ms · Parent untouched: PASS |
| External Mutation Firewall | PASS (0 POSTs reached server) |
| Memory PSS (before / +4 forks / after cleanup) | 14.7 / 22.8 / 18.5 MiB |

## 8. Methodology & Fair Architectural Context

- **Memory Accounting**: Proportional Set Size (`Pss`) and Resident Set Size (`Rss`) are summed directly from Linux `/proc/<pid>/smaps_rollup` across every root process and all descendant processes (including Chromium renderer/utility processes and Marrow `marrow mcp` stdio processes) at the quiescent boundary immediately after each batch while all concurrent contexts remain live.
- **CPU Accounting**: User + kernel CPU time is computed from `/proc/<pid>/stat` (`utime + stime + cutime + cstime`) across the full process tree before and after each timed batch, scaled by `sysconf(_SC_CLK_TCK)` and divided by verified task count.
- **Optimal Per-Engine CDP Topology**: Headless Chromium uses 1 shared browser WebSocket multiplexing isolated `BrowserContext` flattened sessions (empirically faster than 50 separate WebSockets); Lightpanda uses 1 WebSocket per `BrowserContext` (`--cdp-max-connections 64`, required because Lightpanda permits one `BrowserContext` per WebSocket); Marrow CDP uses 1 WebSocket per context.
- **Architectural Trade-offs**:
  - **JS Engine**: Lightpanda and Headless Chromium run V8 (JIT); Marrow runs a zero-JIT bytecode VM written in Blood + C11.
  - **Persistence & Encryption**: Marrow persists dirty profile state (cookies, `localStorage`, history) into an AES-256-GCM encrypted SQLite WAL vault (`0600`) on state-mutating workloads (`state`, `cart`); Lightpanda holds session state in memory only.
  - **Rendering**: Headless Chromium runs full Blink/Skia pixel rendering and multi-process site isolation; Marrow Tier 1/2 and Lightpanda are headless DOM/JS engines without pixel painting (Marrow provides opt-in `--tier 3` when pixel rendering or screenshots are needed).
- **Reproduce**: Run `bash tools/compare_bench.sh` inside the Linux ARM64 environment.
