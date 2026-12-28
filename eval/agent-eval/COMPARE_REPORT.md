# Multi-Engine WebArena-Style Agent Benchmark: Marrow vs. Lightpanda vs. Headless Chromium

> Generated directly from [`compare_results.json`](./compare_results.json) · Mode: `final` · Interleaved rounds: `3` · Recorded: `2026-12-28T20:43:56.434Z` -> `2026-12-28T20:44:05.914Z`

## 1. Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | `linux` `arm64`, Linux `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU, 7.74 GiB RAM, `CLK_TCK=100`, Node.js `v24.24.0` |
| Fixture Server | Local `127.0.0.1` [`eval/agent-eval/server.mjs`](./server.mjs) (15 multi-step WebArena/Mind2Web workflows across 5 domains, `Cache-Control: no-store`) |
| Marrow | `marrow 0.2.0 (c9bf882)` · `marrow` `ad08c3e11daa` · `marrowd` `610cfad43005` |
| Lightpanda | `Lightpanda 1.0.11` · `/usr/local/bin/lightpanda` · SHA-256 `8b0f4797f8a9` |
| Headless Chromium | `Google Chrome for Testing 161.0.8219.4` · `/usr/local/bin/chrome-headless-shell` · SHA-256 `bbef7a14b8e2` |
| Token & Cost Formula | `ceil(utf8_bytes / 4)` per step · Frontier: $3.00 / 1M input tokens (frontier-tier uncached) · Fast: $0.50 / 1M input tokens (fast-tier uncached) |

## 2. Executive Summary — All 15 Tasks & Apples-to-Apples Common Subset

> **Strict apples-to-apples fairness**: Lightpanda 1.0.11 passed **14/15** tasks (failing `T15_iframe_same_origin_payment` because Lightpanda 1.0.11 does not load child `<iframe>` documents). To ensure failed tasks never artificially reduce a failing engine's byte/token/time totals, cost and token comparisons below are computed over the exact **14/15 common-passing tasks** passed by ALL three engines (with full 15/15 Marrow vs. Chromium totals also shown in Section 3).

| Engine / Mode | Verified Pass Rate | Common 14-Task Wall (ms, med) | Median Task Wall (ms) | Active PSS / RSS (MiB) | Peak PSS (MiB) | Procs | Common 14-Task Payload | Est. Input Tokens | vs. Marrow Tokens | Projected Cost / 1,000 Suite Runs ($3/1M) | Projected Cost / 1,000 Suite Runs ($0.50/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Marrow (`-i --diff` / `markdown` / `tables`) | **15/15** (100%) | 50.43 | 3.47 | 20.17 / 25.07 | 21.36 | 2 | 59,099 B | **14,779** | 1.0x | **$44.34** | $7.39 |
| Lightpanda 1.0.11 (CDP DOM) | **14/15** (93.33%) | 114.97 | 6.27 | 31.48 / 33 | 32.65 | 1 | 125,138 B | **31,290** | 2.1x | **$93.87** | $15.65 |
| Lightpanda 1.0.11 (CDP AX) | **14/15** (93.33%) | 100.44 | 5.29 | 31.92 / 33.44 | 32.93 | 1 | 739,640 B | **184,915** | 12.5x | **$554.75** | $92.46 |
| Headless Chromium (CDP DOM) | **15/15** (100%) | 415.55 | 30.72 | 170.21 / 401.47 | 173.59 | 6 | 124,536 B | **31,140** | 2.1x | **$93.42** | $15.57 |
| Headless Chromium (CDP AX) | **15/15** (100%) | 422.9 | 30.34 | 171.59 / 401.98 | 175.67 | 6 | 1,454,312 B | **363,584** | 24.6x | **$1,090.75** | $181.79 |

### Projected Dollar Impact at Scale (100,000 Agent Tasks = 100k Single-Task Runs)

Using the exact per-task average across the 14 common-passing multi-step workflows (conservative linear sum; real uncached multi-turn LLM histories grow super-linearly with step count):

| Engine / Mode | Avg Bytes / Task | Avg Est. Tokens / Task | Cost / 1,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($0.50/1M) |
|---|---:|---:|---:|---:|---:|
| Marrow (`-i --diff` / `markdown` / `tables`) | 4,221 B | **1,056** | $3.17 | **$316.80** | $52.80 |
| Lightpanda 1.0.11 (CDP DOM) | 8,938 B | **2,235** | $6.71 | **$670.50** | $111.75 |
| Lightpanda 1.0.11 (CDP AX) | 52,831 B | **13,208** | $39.62 | **$3,962.40** | $660.40 |
| Headless Chromium (CDP DOM) | 8,895 B | **2,224** | $6.67 | **$667.20** | $111.20 |
| Headless Chromium (CDP AX) | 103,879 B | **25,970** | $77.91 | **$7,791.00** | $1,298.50 |

## 3. Full 15/15 Marrow vs. Headless Chromium Totals (Including Embedded Iframes)

| Engine / Mode | Verified | Total 15-Task Wall (ms, med) | Active PSS / RSS (MiB) | Total 15-Task Bytes | Total Est. Tokens | Cost / 1,000 15-Task Runs ($3/1M) | Cost / 1,000 15-Task Runs ($0.50/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Marrow (`-i --diff` / `markdown` / `tables`) | **15/15** | 54.93 | 20.17 / 25.07 | 61,591 B | **15,402** | **$46.21** | $7.70 |
| Headless Chromium (CDP DOM) | **15/15** | 451.57 | 170.21 / 401.47 | 127,674 B | **31,925** | **$95.78** | $15.96 |
| Headless Chromium (CDP AX) | **15/15** | 458.94 | 171.59 / 401.98 | 1,473,488 B | **368,378** | **$1,105.13** | $184.19 |

## 4. Per-Task Breakdown (All 15 WebArena-Style Workflows, 3-Round Medians)

| Task ID | Domain | Marrow (Pass / ms / Tok) | Lightpanda DOM (Pass / ms / Tok) | Lightpanda AX (Pass / ms / Tok) | Chromium DOM (Pass / ms / Tok) | Chromium AX (Pass / ms / Tok) |
|---|---|---|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | PASS · 4.43 ms · **978** | PASS · 6.83 ms · **3,545** | PASS · 4.93 ms · **18,733** | PASS · 32.83 ms · **3,545** | PASS · 30.03 ms · **35,527** |
| `T02_ecom_variant_cart_promo` | E-Commerce | PASS · 4.7 ms · **1,517** | PASS · 7.3 ms · **2,166** | PASS · 6.75 ms · **9,677** | PASS · 32.28 ms · **2,166** | PASS · 30.82 ms · **16,874** |
| `T03_ecom_order_history` | E-Commerce | PASS · 2.97 ms · **728** | PASS · 4.59 ms · **2,373** | PASS · 4.65 ms · **15,690** | PASS · 23.37 ms · **2,372** | PASS · 25.9 ms · **32,609** |
| `T04_ecom_interactive_diff_loop` | E-Commerce | PASS · 3.57 ms · **1,025** | PASS · 6.04 ms · **8,098** | PASS · 6.53 ms · **36,948** | PASS · 33.73 ms · **8,096** | PASS · 36.81 ms · **67,199** |
| `T05_ecom_markdown_compare` | E-Commerce | PASS · 1.23 ms · **407** | PASS · 3.38 ms · **694** | PASS · 3.09 ms · **7,069** | PASS · 20.07 ms · **694** | PASS · 19.66 ms · **15,838** |
| `T06_saas_idb_persist_reload` | SaaS Admin | PASS · 8.06 ms · **2,860** | PASS · 35.54 ms · **1,955** | PASS · 32.42 ms · **7,621** | PASS · 52.79 ms · **1,955** | PASS · 52.55 ms · **12,727** |
| `T07_saas_bulk_table_filter` | SaaS Admin | PASS · 3.02 ms · **1,067** | PASS · 4.2 ms · **2,536** | PASS · 5.65 ms · **32,426** | PASS · 30.58 ms · **2,535** | PASS · 34.58 ms · **79,938** |
| `T08_saas_semantic_form_entry` | SaaS Admin | PASS · 2.7 ms · **1,305** | PASS · 4.36 ms · **1,280** | PASS · 3.54 ms · **6,790** | PASS · 24.52 ms · **1,279** | PASS · 23.66 ms · **14,223** |
| `T09_repo_browse_files` | Code Repo | PASS · 4.39 ms · **865** | PASS · 9.25 ms · **1,281** | PASS · 9.09 ms · **9,074** | PASS · 34.43 ms · **1,282** | PASS · 36.52 ms · **15,551** |
| `T10_repo_filter_comment_issue` | Code Repo | PASS · 4.11 ms · **1,509** | PASS · 9.3 ms · **2,344** | PASS · 6.86 ms · **12,052** | PASS · 38.31 ms · **2,343** | PASS · 42.83 ms · **21,787** |
| `T11_repo_label_triage` | Code Repo | PASS · 2.23 ms · **874** | PASS · 3.69 ms · **1,070** | PASS · 4.08 ms · **6,430** | PASS · 20.89 ms · **1,070** | PASS · 20.84 ms · **10,336** |
| `T12_repo_markdown_readme` | Code Repo | PASS · 2.01 ms · **288** | PASS · 4.71 ms · **576** | PASS · 3.13 ms · **5,865** | PASS · 18.73 ms · **576** | PASS · 22.63 ms · **11,837** |
| `T13_forum_search_upvote_reply` | Community Forum | PASS · 3.37 ms · **934** | PASS · 6.66 ms · **2,126** | PASS · 6.93 ms · **10,961** | PASS · 30.86 ms · **2,125** | PASS · 30.64 ms · **19,998** |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | PASS · 4.83 ms · **422** | PASS · 6.5 ms · **1,246** | PASS · 3.44 ms · **5,579** | PASS · 21.02 ms · **1,102** | PASS · 20.93 ms · **9,140** |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | PASS · 4.5 ms · **623** | **FAIL** (3.22 ms) | **FAIL** (3.49 ms) | PASS · 36.02 ms · **785** | PASS · 34.1 ms · **4,794** |

### Observed Failures (Honest Root Cause)

- `T15_iframe_same_origin_payment` on `lightpanda-dom`: `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`
- `T15_iframe_same_origin_payment` on `lightpanda-ax`: `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`

## 5. Native Agent-Browser Capability Matrix

Beyond raw tokens, wall time, and RAM, agentic production systems require security, reversibility, session durability, and observability primitives:

| Capability | Marrow | Lightpanda 1.0.11 | Headless Chromium 161 |
|---|---|---|---|
| Prompt-injection CSS/layout/bidi sanitizer (`--sanitize`, `--untrusted-boundaries`) | **Native** (Tier 2 &amp; Tier 3) | None | None |
| Speculative dry-run action preview (`preview` / `act --dry-run`, 0 server mutations) | **Native** | None | None |
| Live + AES-256-GCM durable checkpoints &amp; 1-to-N speculative forks (`checkpoint fork --count N`) | **Native** | None | None |
| Human-interactive session handoff ("Mint Once, Vault Forever" `auth mint`) | **Native** | None | Manual CDP wiring |
| 10,000 isolated encrypted profiles at rest in single `vault.db` (`AES-256-GCM`, `< 260 MB` RSS) | **Native** | In-memory contexts only | Unencrypted `user-data-dir` per profile |
| Tamper-evident offline `.marrowtrace` flight recorder &amp; zero-socket deterministic replay | **Native** | None | None |
| Same-origin &amp; cross-origin `<iframe>` sub-document execution &amp; `postMessage` | **Native** (Tier 2) | Not loaded (`contentDocument === null`) | **Native** |
| Low-token native read modes (`-i --diff`, `--format markdown --main-only`, `--format tables`) | **Native** | Raw CDP DOM / AX only | Raw CDP DOM / AX only |
| Always-on pixel / GPU / WebGL visual rendering | Opt-in Tier-3 auto-escalation | None | **Native** |

## 6. Methodology & Reproducibility

- **Strict Step-Level Observation Parity**: Every engine executes identical steps against the exact same local `eval/agent-eval/server.mjs` (resetting server state before every task). On intermediate `observe: false` steps (`snapshot: false`), Lightpanda and Chromium pay **0 observation bytes** while Marrow still counts its full JSON acknowledgement payload (~90–140 B). On static comparison/README tasks (`T05`, `T12`), Lightpanda and Chromium observe **once** while Marrow counts both its `--format markdown --main-only` and `--format tables` calls.
- **Full Process-Tree Memory**: Live memory is read directly from Linux `/proc/<pid>/smaps_rollup` (`Pss` and `Rss`) across the entire descendant process tree while each task tab/context is live (summing `marrowd` + `marrow mcp` for Marrow, `lightpanda` for Lightpanda, and browser + renderer + network + utility processes for Headless Chromium).
- **Interleaved Rounds**: Execution order of the 5 engine/mode configurations is rotated across rounds to eliminate thermal or OS cache bias.
- **Zero Fabricated Metrics**: Every figure in this document is generated programmatically from `compare_results.json`.

### Reproduce

```sh
# Fast 1-round smoke run:
bash tools/compare_eval.sh --smoke

# Full 3-round interleaved benchmark regenerating compare_results.json & COMPARE_REPORT.md:
bash tools/compare_eval.sh
```
