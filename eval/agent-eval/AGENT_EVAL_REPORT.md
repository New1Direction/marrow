# Real Autonomous Frontier-LLM Agent Benchmark: Marrow Native MCP vs. Chrome `@playwright/mcp`

> Generated directly from [`agent_eval_results.json`](./agent_eval_results.json) · Model: `claude-sonnet-4-6` · CLI: `2.1.358 (Claude Code)` · Recorded: `2026-12-29T10:10:56.573Z` -> `2026-12-29T10:18:28.765Z`

## 1. Environment, Model & Binary Provenance

| Property | Value |
|---|---|
| Frontier LLM Model | `claude-sonnet-4-6` (100% autonomous tool calling, identical system & task prompts, `--tools ""`, `--strict-mcp-config`, `--max-turns 15`, `90s` cap) |
| Agent Harness CLI | 2.1.358 (Claude Code) (exact first-party `usage` & `total_cost_usd` JSON telemetry) |
| Published List Pricing | Input `$3.00/1M` · 1h Cache Write `$6.00/1M` · Cache Read `$0.30/1M` · Output `$15.00/1M` |
| Host Silicon / OS | Apple M4 · Mac16,10 · 10 cores · 16 GiB RAM · 16384B pages · macOS 26.5.1 (`darwin/arm64`) |
| Memory Metric | macOS kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size` (Browser + MCP server process tree; excludes `claude` CLI itself) |
| Marrow Native MCP | `marrow 0.4.0 (f2fc720)` (`marrow mcp --profile core`: **5 tools**, **2,718 B** `tools/list`) · `marrow` `1236f80cd02f` · `marrowd` `1974d1572168` |
| Chrome `@playwright/mcp` | `Google Chrome 159.0.8154.113` + `@playwright/mcp Version 0.0.88` (**25 tools**, **21,901 B** `tools/list`) · Chrome SHA-256 `e0c92936cb30` |
| Lightpanda `1.0.11` Note | Excluded from live MCP LLM run because Lightpanda fails **0/15** under `@playwright/mcp --cdp-endpoint` (`Protocol error (Page.navigate): No page on the STARTUP session`) and ships no native MCP server (documented in [`COMPARE_REPORT.md`](./COMPARE_REPORT.md) & [`M4_AIR_RESULTS.md`](../../bench/compare/M4_AIR_RESULTS.md)). |
| Verification Standard | Independent ground-truth live DOM / `localStorage` / `IndexedDB` eval + `server.mjs` POST state check + final answer accuracy check after EVERY task (never trusting LLM self-report). |

## 2. Headline Results — All 15 Autonomous WebArena-Style Tasks

| Metric | Marrow Native MCP (`--profile core`) | Headless Chrome (`@playwright/mcp`) | Marrow Advantage |
|---|---:|---:|---:|
| **Verified Autonomous Pass Rate** | **15/15 (100%)** | **15/15 (100%)** | Parity / Ahead |
| MCP Tool Schema (`tools/list`) | **5 tools / 2,718 B** | 25 tools / 21,901 B | **8.06x smaller schema** |
| Total LLM Turns / Tool Calls | **96** turns / **81** calls (4 errs) | 115 turns / 100 calls (10 errs) | 1.20x fewer turns |
| Total Effective Input Tokens (`in+cw+cr`) | **410,245** | 927,827 | **2.26x fewer input tok** |
| ├─ Uncached Input Tokens | 126 | 145 | — |
| ├─ Cache Creation Tokens (1h write) | **71,155** | 54,331 | 0.76x fewer writes |
| └─ Cache Read Tokens | **338,964** | 873,351 | 2.58x fewer reads |
| Total Output Tokens (incl. thinking) | **12,557** (1,444 thinking) | 10,992 (932 thinking) | 0.88x |
| **Total Effective Tokens (Input + Output)** | **422,802** | 938,819 | **2.22x fewer tokens** |
| **Exact Provider-Billed USD (15 Tasks, Cached)** | **$0.7174** | $0.7533 | **1.05x cheaper** |
| Uncached API List-Price USD (15 Tasks) | **$1.4191** | $2.9484 | **2.08x cheaper** |
| Total Wall-Clock Time (All 15 Tasks) | **191.7 s** (med 12.57 s) | 210.3 s (med 13.30 s) | **1.10x faster** |
| Local Browser + MCP Overhead (Non-API Time) | **2.80 s** | 14.11 s | **5.03x lower overhead** |
| Browser + MCP Memory (Active Med / Peak Phys Footprint) | **9.76 / 11.84 MiB** (2 procs) | 321.05 / 352.56 MiB (14 procs) | **32.89x less RAM** |
| Browser + MCP RSS (Active Med / Peak RSS) | **17.33 / 19.73 MiB** | 1202.63 / 1239.22 MiB | **69.40x less RSS** |

## 3. Strict Apples-to-Apples Common-Passing Subset (15/15 Tasks Passed by Both)

| Engine | Common Tasks | Turns / Calls | Effective Input Tok | Output Tok | Provider USD | Uncached List USD | Wall Time | Active Med Phys Footprint |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** (`--profile core`) | **15/15** | 96 / 81 | **410,245** | 12,557 | **$0.7174** | **$1.4191** | **191.7 s** | **9.76 MiB** |
| **Headless Chrome** (`@playwright/mcp`) | **15/15** | 115 / 100 | 927,827 | 10,992 | $0.7533 | $2.9484 | 210.3 s | 321.05 MiB |

## 4. Projected Real Autonomous Dollar Cost at Scale

> Computed directly from measured per-task `claude-sonnet-4-6` usage above: **Warm-Cache Provider** uses the steady-state per-task average across Tasks 2..N (where the 1-time MCP schema cache write is amortized across a real agent fleet), while **Uncached API** applies published list pricing (`$3.00/1M` input + `$15.00/1M` output) for stateless/non-cached callers.

| Engine | Avg Provider USD / Task (All) | Steady-State Warm USD / Task | Cost / 1,000 Tasks (Warm Cached) | Cost / 100,000 Tasks (Warm Cached) | Cost / 1,000 Tasks (Uncached API) | Cost / 100,000 Tasks (Uncached API) |
|---|---:|---:|---:|---:|---:|---:|
| **Marrow Native MCP** | **$0.04782** | **$0.04675** | **$46.75** | **$4,675.10** | **$94.61** | **$9,460.60** |
| **Headless Chrome (`@playwright/mcp`)** | $0.05022 | $0.05028 | $50.28 | $5,028.03 | $196.56 | $19,655.74 |
| **Net Marrow Savings** | — | — | **$3.53** | **$352.93** | **$101.95** | **$10,195.14** |

## 5. Per-Task Breakdown (All 15 Autonomous Tasks)

| Task ID | Domain | Marrow MCP (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) | Chrome `@playwright/mcp` (Result · Turns/Calls · Eff In / Out · USD · Wall · Phys Footprint) |
|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | **PASS** · 6t/5c · 27,634 / 768 · $0.0628 · 12.6s · 9.97 MiB | **PASS** · 7t/6c · 57,852 / 607 · $0.0494 · 13.3s · 319.62 MiB |
| `T02_ecom_variant_cart_promo` | E-Commerce | **PASS** · 10t/9c · 49,763 / 1,249 · $0.0724 · 20.3s · 9.67 MiB | **PASS** · 11t/10c · 91,839 / 1,004 · $0.0681 · 21.0s · 320.73 MiB |
| `T03_ecom_order_history` | E-Commerce | **PASS** · 6t/5c · 18,965 / 797 · $0.0390 · 13.2s · 9.5 MiB | **PASS** · 10t/9c · 84,367 / 1,101 · $0.0686 · 20.3s · 317.18 MiB |
| `T04_ecom_interactive_diff_loop` | E-Commerce | **PASS** · 7t/6c · 36,547 / 890 · $0.0653 · 15.5s · 9.84 MiB | **PASS** · 8t/7c · 68,085 / 695 · $0.0560 · 15.0s · 325.49 MiB |
| `T05_ecom_markdown_compare` | E-Commerce | **PASS** · 2t/1c · 4,427 / 316 · $0.0142 · 4.6s · 8.03 MiB | **PASS** · 3t/2c · 21,441 / 298 · $0.0242 · 7.0s · 263.22 MiB |
| `T06_saas_idb_persist_reload` | SaaS Admin | **PASS** · 14t/13c · 85,545 / 2,184 · $0.1114 · 33.5s · 10.52 MiB | **PASS** · 10t/9c · 82,822 / 1,098 · $0.0653 · 21.0s · 321.05 MiB |
| `T07_saas_bulk_table_filter` | SaaS Admin | **PASS** · 4t/3c · 16,578 / 632 · $0.0422 · 9.1s · 9.77 MiB | **PASS** · 5t/4c · 45,720 / 459 · $0.0539 · 9.4s · 329.16 MiB |
| `T08_saas_semantic_form_entry` | SaaS Admin | **PASS** · 8t/7c · 37,544 / 1,017 · $0.0635 · 14.4s · 9.76 MiB | **PASS** · 8t/7c · 63,217 / 1,162 · $0.0573 · 16.8s · 325.45 MiB |
| `T09_repo_browse_files` | Code Repo | **PASS** · 5t/4c · 16,483 / 573 · $0.0335 · 8.7s · 9.49 MiB | **PASS** · 9t/8c · 68,617 / 692 · $0.0479 · 12.6s · 335.12 MiB |
| `T10_repo_filter_comment_issue` | Code Repo | **PASS** · 8t/7c · 32,420 / 986 · $0.0524 · 14.5s · 9.7 MiB | **PASS** · 13t/12c · 109,370 / 1,177 · $0.0763 · 21.7s · 321.85 MiB |
| `T11_repo_label_triage` | Code Repo | **PASS** · 6t/5c · 18,755 / 690 · $0.0349 · 9.7s · 10.45 MiB | **PASS** · 5t/4c · 36,600 / 500 · $0.0325 · 12.6s · 315.58 MiB |
| `T12_repo_markdown_readme` | Code Repo | **PASS** · 2t/1c · 4,415 / 260 · $0.0133 · 3.8s · 8.06 MiB | **PASS** · 3t/2c · 21,239 / 274 · $0.0226 · 4.7s · 277.16 MiB |
| `T13_forum_search_upvote_reply` | Community Forum | **PASS** · 8t/7c · 30,141 / 1,049 · $0.0511 · 15.1s · 9.7 MiB | **PASS** · 13t/12c · 104,216 / 1,029 · $0.0696 · 18.1s · 333.83 MiB |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | **PASS** · 4t/3c · 10,203 / 393 · $0.0213 · 5.9s · 10.56 MiB | **PASS** · 5t/4c · 35,936 / 355 · $0.0283 · 7.2s · 274.25 MiB |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | **PASS** · 6t/5c · 20,825 / 753 · $0.0401 · 10.8s · 11.8 MiB | **PASS** · 5t/4c · 36,506 / 541 · $0.0334 · 9.7s · 324.4 MiB |

## 6. Honest Failure Diagnostics

- **Zero failures on either engine**: both Marrow Native MCP and Headless Chrome `@playwright/mcp` achieved **15/15 (100%)** independently verified autonomous completion on `claude-sonnet-4-6`.

## 7. Methodology & Reproducibility

- **Strictly Autonomous, Zero Cheating**: Both engines receive the identical frontier LLM model (`claude-sonnet-4-6`), identical system prompt, identical concise task goal prompts (URL + objective only; zero CSS selectors, zero `@eN` refs, zero scripted steps), identical `--max-turns 15` cap, and identical `90s` timeout. All built-in Claude Code tools (`Bash`, `Read`, `WebFetch`, etc.) are disabled (`--tools ""`) and user/project settings are disabled (`--setting-sources ""`, `--disable-slash-commands`, `--strict-mcp-config`), forcing 100% browser-only MCP execution.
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
