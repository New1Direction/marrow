# Protocol-Matched 15-Task WebArena-Style Agent Benchmark: CDP-vs-CDP & MCP-vs-MCP

> Generated directly from [`compare_results.json`](./compare_results.json) · Mode: `final` · Interleaved rounds: `3` · Recorded: `2026-12-29T09:30:55.489Z` -> `2026-12-29T09:32:13.446Z`

## 1. Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / OS | `linux` `arm64`, kernel `6.8.0-117-generic` |
| CPU & Memory | 8 cores, 7.74 GiB RAM, `CLK_TCK=100`, Node.js `v24.24.0` |
| Memory Metric | Linux `/proc/<pid>/smaps_rollup` (`Pss` + `Rss` across full process tree, 4 KiB pages) |
| Fixture Server | Local `127.0.0.1` [`eval/agent-eval/server.mjs`](./server.mjs) (15 multi-step WebArena/Mind2Web workflows across 5 domains, `Cache-Control: no-store`) |
| Marrow | `marrow 0.4.0 (f2fc720)` · `marrow` `ba1455a7b930` · `marrowd` `70959060936a` |
| Lightpanda | `Lightpanda 1.0.11` · `/usr/local/bin/lightpanda` · SHA-256 `8b0f4797f8a9` |
| Chromium / Chrome | `Google Chrome for Testing 161.0.8219.4` · `/usr/local/bin/chrome-headless-shell` · SHA-256 `bbef7a14b8e2` |
| Playwright MCP | `@playwright/mcp Version 0.0.88` (stdio JSON-RPC MCP, installed out-of-tree) |
| Token & Cost Formula | `ceil(utf8_bytes / 4)` per step · Frontier: $3.00 / 1M input tokens (frontier-tier uncached) · Fast: $0.50 / 1M input tokens (fast-tier uncached) |

## 2. Protocol-Matched Suite A — CDP vs. CDP (All 15 WebArena-Style Workflows)

> **Strict apples-to-apples CDP parity**: Every engine drives the exact same 15 workflows over raw Chrome DevTools Protocol (`DOM.getDocument`+`DOM.getOuterHTML` for DOM mode; `Accessibility.getFullAXTree` for AX mode). Common-passing subset below covers the **14/15** tasks passed by all CDP engines (full 15/15 Marrow CDP vs. Chromium CDP totals follow immediately).

| CDP Engine / Extraction | Verified Pass Rate | Common 14-Task Wall (ms, med) | Median Task Wall (ms) | Active PSS / RSS (MiB) | Peak PSS (MiB) | Procs | Common 14-Task Payload | Est. Tokens | vs. Marrow CDP DOM | Cost / 1,000 Runs ($3/1M) | Cost / 1,000 Runs ($0.50/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Marrow Native CDP (DOM) | **15/15** (100%) | 76.02 | 4.64 | 21 / 23.11 | 25.7 | 1 | 124,536 B | **31,140** | 1.0x | **$93.42** | $15.57 |
| Marrow Native CDP (AX) | **15/15** (100%) | 68.04 | 4.27 | 20.83 / 22.93 | 25.68 | 1 | 325,710 B | **81,433** | 2.6x | **$244.30** | $40.72 |
| Lightpanda 1.0.11 CDP (DOM) | **14/15** (93.33%) | 81.33 | 4.45 | 31.77 / 33.16 | 33.06 | 1 | 125,138 B | **31,290** | 1.0x | **$93.87** | $15.65 |
| Lightpanda 1.0.11 CDP (AX) | **14/15** (93.33%) | 79.84 | 4.64 | 32.21 / 33.6 | 33.23 | 1 | 739,640 B | **184,915** | 5.9x | **$554.75** | $92.46 |
| Headless Chromium CDP (DOM) | **15/15** (100%) | 369.97 | 26.76 | 171.17 / 398.76 | 174.6 | 6 | 124,536 B | **31,140** | 1.0x | **$93.42** | $15.57 |
| Headless Chromium CDP (AX) | **15/15** (100%) | 380.3 | 27.06 | 172.22 / 402.03 | 176.64 | 6 | 1,454,312 B | **363,584** | 11.7x | **$1,090.75** | $181.79 |

### Full 15/15 CDP Totals (Marrow Native CDP vs. Headless Chromium CDP)

| CDP Engine / Extraction | Verified | Total 15-Task Wall (ms, med) | Active PSS / RSS (MiB) | Total 15-Task Payload | Est. Tokens | Cost / 1,000 15-Task Runs ($3/1M) | Cost / 100,000 Tasks ($3/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Marrow Native CDP (DOM) | **15/15** | 94.15 | 21 / 23.11 | 127,674 B | **31,925** | **$95.78** | $638.40 |
| Marrow Native CDP (AX) | **15/15** | 86.12 | 20.83 / 22.93 | 330,306 B | **82,582** | **$247.75** | $1,651.50 |
| Headless Chromium CDP (DOM) | **15/15** | 403.03 | 171.17 / 398.76 | 127,674 B | **31,925** | **$95.78** | $638.40 |
| Headless Chromium CDP (AX) | **15/15** | 412.05 | 172.22 / 402.03 | 1,473,488 B | **368,378** | **$1,105.13** | $7,367.70 |

## 3. Protocol-Matched Suite B — MCP vs. MCP (All 15 WebArena-Style Workflows)

> **Strict apples-to-apples MCP parity**: Every engine is driven over stdio JSON-RPC Model Context Protocol (MCP 2025-06-18). Marrow runs native `marrow mcp --profile core` in BOTH low-token compact mode (`-i --diff` / `markdown` / `tables` / `act --settled`) and out-of-the-box default snapshot mode. Headless Chromium and Lightpanda are driven via official `@playwright/mcp Version 0.0.88` over stdio JSON-RPC. Every MCP tool response byte delivered to the client is counted identically across all engines. Common-passing subset below covers the **15/15** tasks passed by all passing MCP engines (failing engines are reported honestly with 0 fabricated numbers).

| MCP Engine / Mode | Verified Pass Rate | 15-Task Wall (ms, med) | Median Task Wall (ms) | Active PSS / RSS (MiB) | Peak PSS (MiB) | Procs | 15-Task MCP Payload | Est. Input Tokens | vs. Marrow Compact | Cost / 1,000 Runs ($3/1M) | Cost / 1,000 Runs ($0.50/1M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Marrow Native MCP (`-i --diff` / `markdown` / `tables` / `act --settled`) | **15/15** (100%) | 158.78 | 3.29 | 23.34 / 28.02 | 25.96 | 2 | 70,985 B | **17,752** | 1.0x | **$53.26** | $8.88 |
| Marrow Native MCP (Default Snapshot) | **15/15** (100%) | 53.51 | 3.23 | 23.35 / 28.03 | 26.08 | 2 | 133,371 B | **33,347** | 1.9x | **$100.04** | $16.67 |
| Headless Chromium via `@playwright/mcp` | **15/15** (100%) | 21148.67 | 1176.54 | 327.1 / 673.46 | 343.93 | 8 | 96,552 B | **24,146** | 1.4x | **$72.44** | $12.07 |
| Lightpanda 1.0.11 via `@playwright/mcp --cdp-endpoint` | **0/15** (0%) | 57.01* | — | 118.41 / 141.91 | 118.52 | 2 | 3,814 B (errors) | — (0/15 pass) | N/A (FAIL) | N/A | N/A |

### Projected MCP Dollar Impact at Scale (100,000 Agent Tasks — Passing MCP Engines)

| MCP Engine / Mode | Avg Bytes / Task | Avg Est. Tokens / Task | Cost / 1,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($0.50/1M) |
|---|---:|---:|---:|---:|---:|
| Marrow Native MCP (`-i --diff` / `markdown` / `tables` / `act --settled`) | 4,732 B | **1,183** | $3.55 | **$354.90** | $59.15 |
| Marrow Native MCP (Default Snapshot) | 8,891 B | **2,223** | $6.67 | **$666.90** | $111.15 |
| Headless Chromium via `@playwright/mcp` | 6,437 B | **1,610** | $4.83 | **$483.00** | $80.50 |

## 4. Per-Task Breakdown — CDP vs. CDP (3-Round Medians)

| Task ID | Domain | Marrow CDP DOM (Pass / ms / Tok) | Marrow CDP AX (Pass / ms / Tok) | Lightpanda DOM (Pass / ms / Tok) | Lightpanda AX (Pass / ms / Tok) | Chromium DOM (Pass / ms / Tok) | Chromium AX (Pass / ms / Tok) |
|---|---|---|---|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | PASS · 4.63 ms · **3,545** | PASS · 4.15 ms · **7,018** | PASS · 4.52 ms · **3,545** | PASS · 4.43 ms · **18,733** | PASS · 25.33 ms · **3,545** | PASS · 26.02 ms · **35,527** |
| `T02_ecom_variant_cart_promo` | E-Commerce | PASS · 6.59 ms · **2,166** | PASS · 5.26 ms · **3,348** | PASS · 6.14 ms · **2,166** | PASS · 6.01 ms · **9,677** | PASS · 29.03 ms · **2,166** | PASS · 28.5 ms · **16,874** |
| `T03_ecom_order_history` | E-Commerce | PASS · 3.87 ms · **2,372** | PASS · 3.53 ms · **8,171** | PASS · 3.79 ms · **2,373** | PASS · 3.65 ms · **15,690** | PASS · 21.42 ms · **2,372** | PASS · 23.66 ms · **32,609** |
| `T04_ecom_interactive_diff_loop` | E-Commerce | PASS · 6.95 ms · **8,096** | PASS · 4.54 ms · **12,899** | PASS · 5.45 ms · **8,098** | PASS · 4.84 ms · **36,948** | PASS · 29.41 ms · **8,096** | PASS · 32.96 ms · **67,199** |
| `T05_ecom_markdown_compare` | E-Commerce | PASS · 2.67 ms · **694** | PASS · 2.62 ms · **4,200** | PASS · 2.46 ms · **694** | PASS · 2.48 ms · **7,069** | PASS · 15.83 ms · **694** | PASS · 19.15 ms · **15,838** |
| `T06_saas_idb_persist_reload` | SaaS Admin | PASS · 8.17 ms · **1,955** | PASS · 7.63 ms · **2,557** | PASS · 23.68 ms · **1,955** | PASS · 22.82 ms · **7,621** | PASS · 47.13 ms · **1,955** | PASS · 47.49 ms · **12,727** |
| `T07_saas_bulk_table_filter` | SaaS Admin | PASS · 3.85 ms · **2,535** | PASS · 4.29 ms · **21,338** | PASS · 4.37 ms · **2,536** | PASS · 4.91 ms · **32,426** | PASS · 28.64 ms · **2,535** | PASS · 30.96 ms · **79,938** |
| `T08_saas_semantic_form_entry` | SaaS Admin | PASS · 4.1 ms · **1,279** | PASS · 3.71 ms · **2,584** | PASS · 3.33 ms · **1,280** | PASS · 3.6 ms · **6,790** | PASS · 21.8 ms · **1,279** | PASS · 21.18 ms · **14,223** |
| `T09_repo_browse_files` | Code Repo | PASS · 4.65 ms · **1,282** | PASS · 4.24 ms · **3,378** | PASS · 6.8 ms · **1,281** | PASS · 6.93 ms · **9,074** | PASS · 31.28 ms · **1,282** | PASS · 31.64 ms · **15,551** |
| `T10_repo_filter_comment_issue` | Code Repo | PASS · 10.79 ms · **2,343** | PASS · 10.42 ms · **4,447** | PASS · 6.56 ms · **2,344** | PASS · 5.59 ms · **12,052** | PASS · 36.63 ms · **2,343** | PASS · 32.74 ms · **21,787** |
| `T11_repo_label_triage` | Code Repo | PASS · 3.5 ms · **1,070** | PASS · 3.24 ms · **2,183** | PASS · 3.21 ms · **1,070** | PASS · 4.08 ms · **6,430** | PASS · 18.95 ms · **1,070** | PASS · 19.83 ms · **10,336** |
| `T12_repo_markdown_readme` | Code Repo | PASS · 2.9 ms · **576** | PASS · 2.71 ms · **3,149** | PASS · 2.42 ms · **576** | PASS · 2.43 ms · **5,865** | PASS · 16.93 ms · **576** | PASS · 18.19 ms · **11,837** |
| `T13_forum_search_upvote_reply` | Community Forum | PASS · 5.17 ms · **2,125** | PASS · 4.72 ms · **4,349** | PASS · 6.28 ms · **2,126** | PASS · 5.96 ms · **10,961** | PASS · 28.18 ms · **2,125** | PASS · 28.1 ms · **19,998** |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | PASS · 6.25 ms · **1,102** | PASS · 5.91 ms · **1,812** | PASS · 3.09 ms · **1,246** | PASS · 2.96 ms · **5,579** | PASS · 18.98 ms · **1,102** | PASS · 18.83 ms · **9,140** |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | PASS · 18.97 ms · **785** | PASS · 18.08 ms · **1,149** | **FAIL** (3.01 ms) | **FAIL** (2.69 ms) | PASS · 33.06 ms · **785** | PASS · 32.01 ms · **4,794** |

## 5. Per-Task Breakdown — MCP vs. MCP (3-Round Medians)

| Task ID | Domain | Marrow MCP Compact (Pass / ms / Tok) | Marrow MCP Default (Pass / ms / Tok) | Chromium `@playwright/mcp` (Pass / ms / Tok) | Lightpanda `@playwright/mcp` (Pass / ms / Tok) |
|---|---|---|---|---|---|
| `T01_ecom_search_filter_sort` | E-Commerce | PASS · 4.1 ms · **1,268** | PASS · 3.96 ms · **3,887** | PASS · 587.9 ms · **1,868** | **FAIL** (25.83 ms) |
| `T02_ecom_variant_cart_promo` | E-Commerce | PASS · 4.49 ms · **1,686** | PASS · 4.79 ms · **3,124** | PASS · 2238.6 ms · **2,008** | **FAIL** (5.55 ms) |
| `T03_ecom_order_history` | E-Commerce | PASS · 2.35 ms · **897** | PASS · 2.72 ms · **1,724** | PASS · 1109.13 ms · **1,455** | **FAIL** (3.45 ms) |
| `T04_ecom_interactive_diff_loop` | E-Commerce | PASS · 3.29 ms · **1,539** | PASS · 3.14 ms · **3,420** | PASS · 1652.85 ms · **2,455** | **FAIL** (2.52 ms) |
| `T05_ecom_markdown_compare` | E-Commerce | PASS · 1.32 ms · **407** | PASS · 1.17 ms · **649** | PASS · 536.73 ms · **994** | **FAIL** (1.95 ms) |
| `T06_saas_idb_persist_reload` | SaaS Admin | PASS · 6.99 ms · **3,068** | PASS · 7.24 ms · **4,396** | PASS · 2251.57 ms · **2,468** | **FAIL** (1.45 ms) |
| `T07_saas_bulk_table_filter` | SaaS Admin | PASS · 2.29 ms · **1,529** | PASS · 2.31 ms · **3,700** | PASS · 584.2 ms · **3,269** | **FAIL** (1.46 ms) |
| `T08_saas_semantic_form_entry` | SaaS Admin | PASS · 2.88 ms · **1,487** | PASS · 3.09 ms · **2,913** | PASS · 1109.79 ms · **883** | **FAIL** (1.82 ms) |
| `T09_repo_browse_files` | Code Repo | PASS · 3.21 ms · **1,047** | PASS · 3.67 ms · **1,616** | PASS · 1685.55 ms · **1,589** | **FAIL** (1.79 ms) |
| `T10_repo_filter_comment_issue` | Code Repo | PASS · 56.83 ms · **1,303** | PASS · 3.61 ms · **2,077** | PASS · 2202.17 ms · **1,773** | **FAIL** (1.83 ms) |
| `T11_repo_label_triage` | Code Repo | PASS · 2.46 ms · **991** | PASS · 2.26 ms · **1,626** | PASS · 2175.55 ms · **1,216** | **FAIL** (1.99 ms) |
| `T12_repo_markdown_readme` | Code Repo | PASS · 1.29 ms · **288** | PASS · 1.12 ms · **502** | PASS · 537.92 ms · **791** | **FAIL** (1.73 ms) |
| `T13_forum_search_upvote_reply` | Community Forum | PASS · 3.34 ms · **1,155** | PASS · 3.23 ms · **1,710** | PASS · 2201.85 ms · **1,712** | **FAIL** (1.66 ms) |
| `T14_shadow_slotted_checkout` | Iframes & Shadow DOM | PASS · 5.19 ms · **474** | PASS · 4.93 ms · **731** | PASS · 1092.94 ms · **651** | **FAIL** (1.59 ms) |
| `T15_iframe_same_origin_payment` | Iframes & Shadow DOM | PASS · 57.08 ms · **613** | PASS · 5.14 ms · **1,272** | PASS · 1176.54 ms · **1,014** | **FAIL** (1.43 ms) |

## 6. Observed Failures (Exact Live Root Causes)

- **`lightpanda-pw-mcp`** (All 15/15 tasks (`T01_ecom_search_filter_sort` .. `T15_iframe_same_origin_payment`)): `Error: browserBackend.callTool: Protocol error (Page.navigate): No page on the STARTUP session; create a real target with Target.createTarget`
- **`lightpanda-cdp-dom`** (`T15_iframe_same_origin_payment`): `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`
- **`lightpanda-cdp-ax`** (`T15_iframe_same_origin_payment`): `Error: iframe #pay-iframe contentDocument is null (sub-document not loaded)`

## 7. Native Agent Browser Capability Matrix

| Capability | Marrow | Lightpanda 1.0.11 | Headless Chromium / Chrome |
|---|---|---|---|
| Native MCP 2025-06-18 server (zero Node/Playwright wrapper) | **Native** (`marrow mcp`) | None (fails `@playwright/mcp --cdp-endpoint`) | Via external `@playwright/mcp` |
| Deterministic `act --settled` quiescence + redacted semantic diff | **Native** | None | Heuristic settle timer only |
| Prompt-injection CSS/layout/bidi sanitizer &amp; `--taint-wrap` | **Native** (Tier 2 &amp; Tier 3) | None | None |
| Speculative dry-run action preview (`preview` / `act --dry-run`) | **Native** | None | None |
| Live + AES-256-GCM durable checkpoints &amp; 1-to-N speculative forks | **Native** | None | None |
| 10,000 isolated encrypted profiles in single `vault.db` (`AES-256-GCM`) | **Native** | In-memory contexts only | Unencrypted `user-data-dir` per profile |
| Same-origin &amp; cross-origin `<iframe>` sub-document execution &amp; `postMessage` | **Native** (Tier 2) | Not loaded (`contentDocument === null`) | **Native** |
| Low-token native read modes (`-i --diff`, `--format markdown --main-only`, `--format tables`) | **Native** | Raw CDP DOM / AX only | Full YAML snapshots via `@playwright/mcp` |
| Always-on pixel / GPU / WebGL visual rendering | Opt-in Tier-3 auto-escalation | None | **Native** |

## 8. Methodology & Reproducibility

- **True Protocol Parity (CDP-vs-CDP and MCP-vs-MCP)**:
  - **CDP-vs-CDP**: Marrow Native CDP (`marrowd --cdp-port`), Lightpanda 1.0.11 CDP, and Headless Chromium CDP execute the identical 15 workflows using `Page.navigate`, `Runtime.evaluate`, `DOM.getDocument`+`DOM.getOuterHTML` (DOM mode), and `Accessibility.getFullAXTree` (AX mode). On blind (`observe: false`) steps, all three CDP engines pay **0 observation bytes**.
  - **MCP-vs-MCP**: Marrow Native MCP (`marrow mcp --profile core`, tested in both compact low-token mode and out-of-the-box default snapshot mode) is compared directly against official `@playwright/mcp` driving Headless Chromium (and honestly tested against Lightpanda via `--cdp-endpoint`) over stdio JSON-RPC. Because `@playwright/mcp` v0.0.88 writes full navigation snapshots to `.playwright-mcp/*.yml` file links instead of inline text, on `observe: true` steps where an action returns only a file pointer (no inline YAML or `### Snapshot changes since` diff), the driver invokes `browser_snapshot` (scoped with `target` where applicable, e.g., `#shop-summary` on `T01`) so the LLM actually receives the observation over MCP without double-counting when `@playwright/mcp` already emits an inline diff. Every MCP tool response byte is counted identically across all engines.
- **Full Process-Tree Memory**: Live memory is sampled while each task's tab/context/profile is mounted across the entire descendant process tree (Linux `/proc/<pid>/smaps_rollup` `Pss` + `Rss` summing daemon + MCP server + all browser/renderer/utility children).
- **Interleaved Rounds**: Execution order across all modes is rotated every round to eliminate thermal or OS page-cache drift.
- **Zero Fabricated Metrics**: Every figure in this document is generated programmatically from `compare_results.json`.

### Reproduce

```sh
# Optional: install official @playwright/mcp out-of-tree for MCP-vs-MCP comparison:
mkdir -p /tmp/pw-mcp-bench && (cd /tmp/pw-mcp-bench && npm init -y && npm install @playwright/mcp)

# Fast 1-round smoke run:
bash tools/compare_eval.sh --smoke

# Full 3-round interleaved benchmark regenerating compare_results.json & COMPARE_REPORT.md:
bash tools/compare_eval.sh
```
