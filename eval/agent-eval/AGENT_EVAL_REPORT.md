# Real Autonomous Frontier-LLM Agent Benchmark: Marrow Native MCP vs. Chrome `@playwright/mcp`

> Generated directly from [`agent_eval_results.json`](./agent_eval_results.json) · Model: `claude-sonnet-5-6` · CLI: `2.1.358 (Claude Code)` · Recorded: `2026-12-30T00:39:56.125Z` -> `2026-12-30T00:44:05.942Z`

## 1. Environment, Model & Binary Provenance

| Property | Value |
|---|---|
| Frontier LLM Model | `claude-sonnet-5-6` (100% autonomous tool calling, identical system & task prompts, `--tools ""`, `--strict-mcp-config`, `--max-turns 15`, `90s` cap) |
| Agent Harness CLI | 2.1.358 (Claude Code) (exact first-party `usage` & `total_cost_usd` JSON telemetry) |
| Published List Pricing | Input `$2.00/1M` · 1h Cache Write `$4.00/1M` · Cache Read `$0.10/1M` · Output `$10.00/1M` |
| Host Silicon / OS | Apple M4 · Mac16,10 · 10 cores · 16 GiB RAM · 16384B pages · macOS 26.5.1 (`darwin/arm64`) |
| Memory Metric | macOS kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size` (Browser + MCP server process tree; excludes `claude` CLI itself) |
| Marrow Native MCP | `marrow 0.5.0 (a02ea7f)` (`marrow mcp --profile core`: **5 tools**, **2,839 B** `tools/list`) · `marrow` `2ef623b7ef13` · `marrowd` `b58c5c141385` |
| Chrome `@playwright/mcp` | `Google Chrome 159.0.8154.113` + `@playwright/mcp Version 0.0.88` (**25 tools**, **21,901 B** `tools/list`) · Chrome SHA-256 `e0c92936cb30` |
| Lightpanda `1.0.11` Note | Excluded from live MCP LLM run because Lightpanda fails **0/15** under `@playwright/mcp --cdp-endpoint` (`Protocol error (Page.navigate): No page on the STARTUP session`) and ships no native MCP server (documented in [`COMPARE_REPORT.md`](./COMPARE_REPORT.md) & [`M4_AIR_RESULTS.md`](../../bench/compare/M4_AIR_RESULTS.md)). |
| Verification Standard | Independent ground-truth live DOM / `localStorage` / `IndexedDB` eval + `server.mjs` POST state check + final answer accuracy check after EVERY task (never trusting LLM self-report). |

## 2. Headline Results — All 15 Autonomous WebArena-Style Tasks

| Metric | Marrow Native MCP (`--profile core`) | Headless Chrome (`@playwright/mcp`) | Marrow Advantage |
|---|---:|---:|---:|
| **Verified Autonomous Pass Rate** | **15/15 (100%)** | **15/15 (100%)** | Parity / Ahead |
| MCP Tool Schema (`tools/list`) | **5 tools / 2,839 B** | 25 tools / 21,901 B | **7.71x smaller schema** |
| Total LLM Turns / Tool Calls | **69** turns / **54** calls (1 errs) | 102 turns / 87 calls (0 errs) | 1.48x fewer turns |
| Total Effective Input Tokens (`in+cw+cr`) | **211,395** | 676,643 | **3.20x fewer input tok** |
| ├─ Uncached Input Tokens | 118 | 136 | — |
| ├─ Cache Creation Tokens (1h write) | **41,116** | 60,586 | 1.47x fewer writes |
| └─ Cache Read Tokens | **170,161** | 615,921 | 3.62x fewer reads |
| Total Output Tokens (incl. thinking) | **6,980** (323 thinking) | 8,035 (229 thinking) | 1.15x |
| **Total Effective Tokens (Input + Output)** | **218,375** | 684,678 | **3.14x fewer tokens** |
| **Exact Provider-Billed USD (15 Tasks, Cached)** | **$0.2515** | $0.3846 | **1.53x cheaper** |
| Uncached API List-Price USD (15 Tasks) | **$0.4926** | $1.4336 | **2.91x cheaper** |
| Total Wall-Clock Time (All 15 Tasks) | **92.3 s** (med 5.56 s) | 116.2 s (med 6.22 s) | **1.26x faster** |
| Local Browser + MCP Overhead (Non-API Time) | **4.10 s** | 28.01 s | **6.83x lower overhead** |
| Browser + MCP Memory (Active Med / Peak Phys Footprint) | **11.13 / 13.75 MiB** (2 procs) | 293.83 / 360.59 MiB (14 procs) | **26.40x less RAM** |
| Browser + MCP RSS (Active Med / Peak RSS) | **18.42 / 21.23 MiB** | 1007.3 / 1238.11 MiB | **54.69x less RSS** |

## 3. Strict Apples-to-Apples Common-Passing Subset (15/15 Tasks Passed by Both)

| Engine | Common Tasks | Turns / Calls | Effective Input Tok | Output Tok | Provider USD | Uncached List USD | Wall Time | Active Med Phys Footprint |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** (`--profile core`) | **15/15** | 69 / 54 | **211,395** | 6,980 | **$0.2515** | **$0.4926** | **92.3 s** | **11.13 MiB** |
| **Headless Chrome** (`@playwright/mcp`) | **15/15** | 102 / 87 | 676,643 | 8,035 | $0.3846 | $1.4336 | 116.2 s | 293.83 MiB |

## 4. Projected Real Autonomous Dollar Cost at Scale

> Computed directly from measured per-task `claude-sonnet-5-6` usage above: **Warm-Cache Provider** uses the steady-state per-task average across Tasks 2..N (where the 1-time MCP schema cache write is amortized across a real agent fleet), while **Uncached API** applies published list pricing (`$2.00/1M` input + `$10.00/1M` output) for stateless/non-cached callers.

| Engine | Avg Provider USD / Task (All) | Steady-State Warm USD / Task | Cost / 1,000 Tasks (Warm Cached) | Cost / 100,000 Tasks (Warm Cached) | Cost / 1,000 Tasks (Uncached API) | Cost / 100,000 Tasks (Uncached API) |
|---|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** | **$0.01677** | **$0.01666** | **$16.67** | **$1,666.54** | **$32.84** | **$3,283.93** |
| **Headless Chrome (`@playwright/mcp`)** | $0.02564 | $0.02588 | $25.88 | $2,587.75 | $95.58 | $9,557.57 |
| **Net Marrow Savings** | — | — | **$9.21** | **$921.21** | **$62.74** | **$6,273.64** |

## 5. Per-Task Breakdown (All 15 Autonomous Tasks)

| Task ID | Domain | Marrow MCP (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) | Chrome `@playwright/mcp` (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) |
|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | **PASS** · 4t/3c · 11,292 / 378 · $0.0182 · 4.8s · 9.95 MiB | **PASS** · 4t/3c · 38,835 / 465 · $0.0223 · 7.4s · 279.09 MiB |
| `T02_ecom_variant_cart_promo` | E-Commerce | **PASS** · 7t/6c · 23,158 / 679 · $0.0223 · 8.1s · 11.2 MiB | **PASS** · 13t/12c · 77,107 / 902 · $0.0414 · 10.3s · 316.38 MiB |
| `T03_ecom_order_history` | E-Commerce | **PASS** · 6t/5c · 13,882 / 491 · $0.0181 · 6.0s · 10.92 MiB | **PASS** · 6t/5c · 38,151 / 390 · $0.0220 · 5.5s · 266.82 MiB |
| `T04_ecom_interactive_diff_loop` | E-Commerce | **PASS** · 5t/4c · 21,859 / 516 · $0.0220 · 6.7s · 11.45 MiB | **PASS** · 10t/9c · 67,491 / 660 · $0.0406 · 8.8s · 301.51 MiB |
| `T05_ecom_markdown_compare` | E-Commerce | **PASS** · 2t/1c · 5,460 / 322 · $0.0097 · 3.4s · 9.31 MiB | **PASS** · 3t/2c · 27,318 / 290 · $0.0154 · 3.7s · 277.9 MiB |
| `T06_saas_idb_persist_reload` | SaaS Admin | **PASS** · 9t/8c · 33,227 / 918 · $0.0281 · 13.3s · 11.44 MiB | **PASS** · 5t/4c · 37,815 / 710 · $0.0230 · 20.6s · 322.08 MiB |
| `T07_saas_bulk_table_filter` | SaaS Admin | **PASS** · 4t/3c · 12,750 / 395 · $0.0211 · 4.8s · 11.52 MiB | **PASS** · 6t/5c · 44,662 / 495 · $0.0366 · 5.7s · 300.44 MiB |
| `T08_saas_semantic_form_entry` | SaaS Admin | **PASS** · 3t/2c · 9,254 / 358 · $0.0130 · 4.1s · 10.46 MiB | **PASS** · 6t/5c · 37,770 / 575 · $0.0232 · 6.2s · 293.83 MiB |
| `T09_repo_browse_files` | Code Repo | **PASS** · 4t/3c · 13,072 / 433 · $0.0153 · 6.6s · 10.84 MiB | **PASS** · 8t/7c · 48,767 / 479 · $0.0247 · 7.0s · 288.76 MiB |
| `T10_repo_filter_comment_issue` | Code Repo | **PASS** · 7t/6c · 19,149 / 623 · $0.0227 · 8.9s · 11.13 MiB | **PASS** · 11t/10c · 60,697 / 782 · $0.0327 · 11.7s · 330.01 MiB |
| `T11_repo_label_triage` | Code Repo | **PASS** · 4t/3c · 8,893 / 379 · $0.0128 · 5.3s · 10.06 MiB | **PASS** · 4t/3c · 36,099 / 415 · $0.0156 · 6.0s · 293.48 MiB |
| `T12_repo_markdown_readme` | Code Repo | **PASS** · 2t/1c · 5,270 / 343 · $0.0092 · 4.2s · 8.84 MiB | **PASS** · 3t/2c · 26,968 / 312 · $0.0142 · 3.5s · 290.62 MiB |
| `T13_forum_search_upvote_reply` | Community Forum | **PASS** · 6t/5c · 17,892 / 532 · $0.0197 · 6.6s · 11.25 MiB | **PASS** · 11t/10c · 60,889 / 720 · $0.0338 · 9.1s · 331.98 MiB |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | **PASS** · 3t/2c · 7,920 / 254 · $0.0085 · 4.0s · 12.86 MiB | **PASS** · 6t/5c · 36,735 / 374 · $0.0180 · 5.1s · 278.67 MiB |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | **PASS** · 3t/2c · 8,317 / 359 · $0.0107 · 5.6s · 12.63 MiB | **PASS** · 6t/5c · 37,339 / 466 · $0.0211 · 5.6s · 296.38 MiB |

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
