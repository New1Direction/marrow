# MCP Reply-Size Benchmark: Marrow vs. Blood Browser (`v0.1.13` & `v0.1.14`) vs. Chrome `@playwright/mcp`

> Generated directly from [`mcp_reply_size_results.json`](./mcp_reply_size_results.json) · Recorded: `2026-12-31T11:11:38.647Z` · Reproduce: `node eval/agent-eval/bench_mcp_reply_size.mjs`

## 1. Provenance & Tool Schema Overhead

| Engine | Version | Archive / Binary SHA-256 | MCP Tools | `tools/list` Bytes |
|---|---|---|---:|---:|
| **Marrow** (`--profile core`) | `marrow 0.7.0` | `59f460415593` / `b0f8be007223` | **5** | **2,984 B** |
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
| Live Hacker News total reply (default call) | 11,097 B (199 els, full) | 8,056 B (108 els, 8KB cap) | +37.75% | 8,056 B (108 els, 8KB cap) | +37.75% | 44,521 B |
| Live Hacker News total reply (untruncated) | 11,097 B (199 els) | 15,009 B (199 els) | -26.06% | 15,009 B (199 els) | -26.06% | 44,521 B |
| Live Hacker News bytes per interactive element | 55.76 B/el | 74.59 B/el | -25.24% | 74.59 B/el | -25.24% | 76.23 B |

- **Local fixture summary (10 deterministic operations vs Blood Browser `v0.1.13`):** Marrow replies range from **25%** to **55.79%** smaller (exact delta range `-55.79%` to `-25%`).
- **Live Hacker News note:** On default calls, Blood Browser caps `elements` at 8,000 B (`108` elements returned, truncated with `nextOffset`), while Marrow returns all `199` elements in one reply (`11,097 B`, larger total than Blood Browser's capped page-1 slice, but `26.06%` smaller untruncated and `25.24%` smaller per element).
