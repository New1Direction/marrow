# MCP Reply-Size Benchmark: Marrow vs. Blood Browser (`v0.1.13` & `v0.1.14`) vs. Chrome `@playwright/mcp`

> Generated directly from [`mcp_reply_size_results.json`](./mcp_reply_size_results.json) · Recorded: `2026-12-31T19:31:46.105Z` · Reproduce: `node eval/agent-eval/bench_mcp_reply_size.mjs`

## 1. Provenance & Tool Schema Overhead

| Engine | Version | Archive / Binary SHA-256 | MCP Tools | `tools/list` Bytes |
|---|---|---|---:|---:|
| **Marrow** (`--profile core`) | `marrow 0.7.0` | `03c095874e4b` / `712252593d3c` | **5** | **3,196 B** |
| **Blood Browser `v0.1.13`** | `blood-browser 0.1.13` | `6674566a99cc` / `abc9d36c7c8b` | 24 | 19,772 B |
| **Blood Browser `v0.1.14`** | `blood-browser 0.1.14` | `3b7034b0e16f` / `9bc5de89aa49` | 24 | 19,772 B |
| **Chrome + `@playwright/mcp`** | `Google Chrome 159.0.8154.113` + `Version 0.0.88` | — | 25 | 21,901 B |

## 2. Per-Operation MCP Text Reply Size (UTF-8 Bytes)

Negative delta means Marrow is smaller; positive delta means Marrow is larger (Marrow loses that row).

| Page / Operation | Marrow (`core`) | Blood Browser `v0.1.13` | Delta vs `v0.1.13` | Blood Browser `v0.1.14` | Delta vs `v0.1.14` | Chrome `@playwright/mcp` |
|---|---:|---:|---:|---:|---:|---:|
| `/read.html` interactive (`open` vs `elements`) | 78 B | 104 B | -25% | 104 B | -25% | — |
| `/read.html` full (`snapshot` vs `tree`) | 162 B | 312 B | -48.08% | 312 B | -48.08% | 444 B |
| `/cart.html` interactive (`open` vs `elements`) | 121 B | 204 B | -40.69% | 204 B | -40.69% | — |
| `/cart.html` full (`snapshot` vs `tree`) | 170 B | 368 B | -53.8% | 368 B | -53.8% | 369 B |
| `/cart.html` type/fill (`Order note`) | 84 B | 120 B | -30% | 120 B | -30% | 123 B |
| `/cart.html` click (`Add to cart`) | 73 B | 113 B | -35.4% | 113 B | -35.4% | 124 B |
| `/state.html` interactive (`open` vs `elements`) | 71 B | 100 B | -29% | 100 B | -29% | — |
| `/state.html` full (`snapshot` vs `tree`) | 84 B | 190 B | -55.79% | 190 B | -55.79% | 208 B |
| `/agent-app.html` interactive (`open` vs `elements`) | 1,163 B | 2,025 B | -42.57% | 2,025 B | -42.57% | — |
| `/agent-app.html` full (`snapshot` vs `tree`) | 4,546 B | 7,028 B | -35.32% | 7,028 B | -35.32% | 7,543 B |
| Live Hacker News total reply (default call) | 8,000 B (142 els, 8KB cap) | 8,056 B (105 els, 8KB cap) | -0.7% | 8,056 B (105 els, 8KB cap) | -0.7% | 44,913 B |
| Live Hacker News total reply (untruncated) | 11,268 B (200 els) | 15,117 B (200 els) | -25.46% | 15,117 B (200 els) | -25.46% | 44,913 B |
| Live Hacker News bytes per interactive element | 56.34 B/el | 76.72 B/el | -26.56% | 76.72 B/el | -26.56% | 76.51 B |

- **Local fixture summary (10 deterministic operations vs Blood Browser `v0.1.13`):** Marrow replies range from **25%** to **55.79%** smaller (exact delta range `-55.79%` to `-25%`).
- **Live Hacker News note:** On default calls, both Marrow (`8,192 B` cap -> `8,000 B`, `142` elements + `[more:...]` footer) and Blood Browser (`8,000 B` cap -> `8,056 B`, `105` elements + `nextOffset`) cap page-1 replies (Marrow `-0.7%` total bytes, `26.56%` smaller per element). Untruncated (`max_bytes: 0` vs `limit: 64000`), Marrow is `11,268 B` (`200` els) vs Blood Browser `15,117 B` (`200` els), `-25.46%`.
