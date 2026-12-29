# Real Autonomous Frontier-LLM Agent Benchmark: Marrow Native MCP vs. Chrome `@playwright/mcp`

> Generated directly from [`agent_eval_results.json`](./agent_eval_results.json) · Model: `claude-sonnet-5-6` · CLI: `2.1.358 (Claude Code)` · Recorded: `2026-12-29T20:20:32.654Z` -> `2026-12-29T20:24:57.938Z`

## 1. Environment, Model & Binary Provenance

| Property | Value |
|---|---|
| Frontier LLM Model | `claude-sonnet-5-6` (100% autonomous tool calling, identical system & task prompts, `--tools ""`, `--strict-mcp-config`, `--max-turns 15`, `90s` cap) |
| Agent Harness CLI | 2.1.358 (Claude Code) (exact first-party `usage` & `total_cost_usd` JSON telemetry) |
| Published List Pricing | Input `$2.00/1M` · 1h Cache Write `$4.00/1M` · Cache Read `$0.10/1M` · Output `$10.00/1M` |
| Host Silicon / OS | Apple M4 · Mac16,10 · 10 cores · 16 GiB RAM · 16384B pages · macOS 26.5.1 (`darwin/arm64`) |
| Memory Metric | macOS kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size` (Browser + MCP server process tree; excludes `claude` CLI itself) |
| Marrow Native MCP | `marrow 0.5.0 (7cc7745)` (`marrow mcp --profile core`: **5 tools**, **2,718 B** `tools/list`) · `marrow` `981b94806840` · `marrowd` `c97ce3fce3aa` |
| Chrome `@playwright/mcp` | `Google Chrome 159.0.8154.113` + `@playwright/mcp Version 0.0.88` (**25 tools**, **21,901 B** `tools/list`) · Chrome SHA-256 `e0c92936cb30` |
| Lightpanda `1.0.11` Note | Excluded from live MCP LLM run because Lightpanda fails **0/15** under `@playwright/mcp --cdp-endpoint` (`Protocol error (Page.navigate): No page on the STARTUP session`) and ships no native MCP server (documented in [`COMPARE_REPORT.md`](./COMPARE_REPORT.md) & [`M4_AIR_RESULTS.md`](../../bench/compare/M4_AIR_RESULTS.md)). |
| Verification Standard | Independent ground-truth live DOM / `localStorage` / `IndexedDB` eval + `server.mjs` POST state check + final answer accuracy check after EVERY task (never trusting LLM self-report). |

## 2. Headline Results — All 15 Autonomous WebArena-Style Tasks

| Metric | Marrow Native MCP (`--profile core`) | Headless Chrome (`@playwright/mcp`) | Marrow Advantage |
|---|---:|---:|---:|
| **Verified Autonomous Pass Rate** | **15/15 (100%)** | **15/15 (100%)** | Parity / Ahead |
| MCP Tool Schema (`tools/list`) | **5 tools / 2,718 B** | 25 tools / 21,901 B | **8.06x smaller schema** |
| Total LLM Turns / Tool Calls | **101** turns / **86** calls (1 errs) | 106 turns / 91 calls (0 errs) | 1.05x fewer turns |
| Total Effective Input Tokens (`in+cw+cr`) | **252,360** | 692,396 | **2.74x fewer input tok** |
| ├─ Uncached Input Tokens | 120 | 138 | — |
| ├─ Cache Creation Tokens (1h write) | **61,034** | 62,148 | 1.02x fewer writes |
| └─ Cache Read Tokens | **191,206** | 630,110 | 3.30x fewer reads |
| Total Output Tokens (incl. thinking) | **12,584** (404 thinking) | 8,447 (277 thinking) | 0.67x |
| **Total Effective Tokens (Input + Output)** | **264,944** | 700,843 | **2.65x fewer tokens** |
| **Exact Provider-Billed USD (15 Tasks, Cached)** | **$0.3893** | $0.3963 | **1.02x cheaper** |
| Uncached API List-Price USD (15 Tasks) | **$0.6306** | $1.4693 | **2.33x cheaper** |
| Total Wall-Clock Time (All 15 Tasks) | **114.0 s** (med 7.39 s) | 114.1 s (med 5.94 s) | **1.00x faster** |
| Local Browser + MCP Overhead (Non-API Time) | **3.65 s** | 25.69 s | **7.03x lower overhead** |
| Browser + MCP Memory (Active Med / Peak Phys Footprint) | **10.09 / 12.61 MiB** (2 procs) | 295.56 / 358.07 MiB (14 procs) | **29.29x less RAM** |
| Browser + MCP RSS (Active Med / Peak RSS) | **17.15 / 19.94 MiB** | 994.09 / 1241.72 MiB | **57.96x less RSS** |

## 3. Strict Apples-to-Apples Common-Passing Subset (15/15 Tasks Passed by Both)

| Engine | Common Tasks | Turns / Calls | Effective Input Tok | Output Tok | Provider USD | Uncached List USD | Wall Time | Active Med Phys Footprint |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** (`--profile core`) | **15/15** | 101 / 86 | **252,360** | 12,584 | **$0.3893** | **$0.6306** | **114.0 s** | **10.09 MiB** |
| **Headless Chrome** (`@playwright/mcp`) | **15/15** | 106 / 91 | 692,396 | 8,447 | $0.3963 | $1.4693 | 114.1 s | 295.56 MiB |

## 4. Projected Real Autonomous Dollar Cost at Scale

> Computed directly from measured per-task `claude-sonnet-5-6` usage above: **Warm-Cache Provider** uses the steady-state per-task average across Tasks 2..N (where the 1-time MCP schema cache write is amortized across a real agent fleet), while **Uncached API** applies published list pricing (`$2.00/1M` input + `$10.00/1M` output) for stateless/non-cached callers.

| Engine | Avg Provider USD / Task (All) | Steady-State Warm USD / Task | Cost / 1,000 Tasks (Warm Cached) | Cost / 100,000 Tasks (Warm Cached) | Cost / 1,000 Tasks (Uncached API) | Cost / 100,000 Tasks (Uncached API) |
|---|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** | **$0.02596** | **$0.02576** | **$25.76** | **$2,576.31** | **$42.04** | **$4,203.73** |
| **Headless Chrome (`@playwright/mcp`)** | $0.02642 | $0.02656 | $26.56 | $2,656.00 | $97.95 | $9,795.08 |
| **Net Marrow Savings** | — | — | **$0.80** | **$79.69** | **$55.91** | **$5,591.35** |

## 5. Per-Task Breakdown (All 15 Autonomous Tasks)

| Task ID | Domain | Marrow MCP (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) | Chrome `@playwright/mcp` (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) |
|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | **PASS** · 7t/6c · 12,641 / 847 · $0.0287 · 5.9s · 10.41 MiB | **PASS** · 6t/5c · 39,434 / 449 · $0.0245 · 5.2s · 295.77 MiB |
| `T02_ecom_variant_cart_promo` | E-Commerce | **PASS** · 10t/9c · 30,645 / 1,273 · $0.0375 · 10.2s · 10.11 MiB | **PASS** · 13t/12c · 77,107 / 911 · $0.0415 · 9.9s · 315.94 MiB |
| `T03_ecom_order_history` | E-Commerce | **PASS** · 8t/7c · 19,125 / 882 · $0.0260 · 7.4s · 10.12 MiB | **PASS** · 6t/5c · 38,143 / 388 · $0.0219 · 4.8s · 295.56 MiB |
| `T04_ecom_interactive_diff_loop` | E-Commerce | **PASS** · 7t/6c · 24,990 / 862 · $0.0305 · 7.3s · 10.19 MiB | **PASS** · 10t/9c · 68,321 / 633 · $0.0420 · 8.0s · 334.52 MiB |
| `T05_ecom_markdown_compare` | E-Commerce | **PASS** · 2t/1c · 5,396 / 289 · $0.0093 · 2.8s · 8.52 MiB | **PASS** · 3t/2c · 27,318 / 293 · $0.0154 · 3.7s · 275.4 MiB |
| `T06_saas_idb_persist_reload` | SaaS Admin | **PASS** · 12t/11c · 40,281 / 1,588 · $0.0481 · 14.8s · 10.74 MiB | **PASS** · 6t/5c · 48,816 / 879 · $0.0274 · 22.7s · 332.95 MiB |
| `T07_saas_bulk_table_filter` | SaaS Admin | **PASS** · 5t/4c · 13,069 / 653 · $0.0255 · 6.4s · 10.02 MiB | **PASS** · 6t/5c · 44,076 / 678 · $0.0361 · 6.6s · 300.14 MiB |
| `T08_saas_semantic_form_entry` | SaaS Admin | **PASS** · 9t/8c · 11,954 / 1,184 · $0.0322 · 7.7s · 10.09 MiB | **PASS** · 6t/5c · 37,744 / 588 · $0.0232 · 5.7s · 294.1 MiB |
| `T09_repo_browse_files` | Code Repo | **PASS** · 5t/4c · 14,182 / 624 · $0.0197 · 8.9s · 9.8 MiB | **PASS** · 8t/7c · 48,762 / 487 · $0.0247 · 6.2s · 293.1 MiB |
| `T10_repo_filter_comment_issue` | Code Repo | **PASS** · 9t/8c · 21,477 / 1,105 · $0.0332 · 10.4s · 9.93 MiB | **PASS** · 12t/11c · 73,401 / 834 · $0.0374 · 12.9s · 338.56 MiB |
| `T11_repo_label_triage` | Code Repo | **PASS** · 6t/5c · 10,700 / 706 · $0.0229 · 8.5s · 9.81 MiB | **PASS** · 4t/3c · 36,005 / 415 · $0.0155 · 5.9s · 295.54 MiB |
| `T12_repo_markdown_readme` | Code Repo | **PASS** · 2t/1c · 5,206 / 302 · $0.0087 · 3.6s · 8.55 MiB | **PASS** · 3t/2c · 26,968 / 300 · $0.0141 · 3.5s · 268.57 MiB |
| `T13_forum_search_upvote_reply` | Community Forum | **PASS** · 8t/7c · 18,781 / 1,003 · $0.0286 · 8.6s · 9.77 MiB | **PASS** · 11t/10c · 60,883 / 744 · $0.0340 · 9.4s · 343.66 MiB |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | **PASS** · 5t/4c · 8,928 / 546 · $0.0157 · 4.6s · 12.43 MiB | **PASS** · 6t/5c · 36,641 / 385 · $0.0180 · 4.8s · 292.32 MiB |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | **PASS** · 6t/5c · 14,985 / 720 · $0.0228 · 6.9s · 12.56 MiB | **PASS** · 6t/5c · 28,777 / 463 · $0.0204 · 4.6s · 283.22 MiB |

## 6. Honest Failure Diagnostics

- **Zero failures on either engine**: both Marrow Native MCP and Headless Chrome `@playwright/mcp` achieved **15/15 (100%)** independently verified autonomous completion on `claude-sonnet-5-6`.

## 7. Methodology & Reproducibility

- **Strictly Autonomous, Zero Cheating**: Both engines receive the identical frontier LLM model (`claude-sonnet-5-6`), identical system prompt, identical concise task goal prompts (URL + objective only; zero CSS selectors, zero `@eN` refs, zero scripted steps), identical `--max-turns 15` cap, and identical `90s` timeout. All built-in Claude Code tools (`Bash`, `Read`, `WebFetch`, etc.) are disabled (`--tools ""`) and user/project settings are disabled (`--setting-sources ""`, `--disable-slash-commands`, `--strict-mcp-config`), forcing 100% browser-only MCP execution.
- **Interleaved Execution & Fresh State**: Before every single task run, `server.mjs` resets server state and a brand-new isolated browser instance starts (`marrowd` with fresh AES-256-GCM vault + profile `p1`, or fresh Headless Chrome with fresh `--user-data-dir`). Execution order alternates per task (`T01: Marrow -> Chrome`, `T02: Chrome -> Marrow`, ...) to prevent API latency bias.
- **Independent Ground-Truth Verification**: After `claude -p` exits while the browser remains live, the harness independently evaluates each task's live DOM / `localStorage` / `IndexedDB` state (via `marrow act p1 eval` on Marrow and direct CDP `Runtime.evaluate` on Chrome), checks server-side POST persistence (`T10`) and reload execution (`T06`), and verifies the LLM's final answer includes the exact requested facts.
- **Zero Fabricated Metrics**: Every token count, USD figure, wall-clock duration, and memory sample is recorded directly from live `claude` CLI JSON output and OS kernel `proc_pid_rusage` / `/proc` process-tree measurements.

### Reproduce

```sh
# Fast 2-task smoke run (writes to /tmp):
bash tools/agent_eval.sh --smoke

# Full 15-task real autonomous LLM benchmark regenerating agent_eval_results.json & AGENT_EVAL_REPORT.md:
bash tools/agent_eval.sh
```
