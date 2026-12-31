# Real Autonomous Agent Race: Marrow vs. Blood Browser vs. Chrome (`@playwright/mcp`)

> Generated directly from [`agent_eval_results.json`](./agent_eval_results.json) · Model: `claude-sonnet-5-6` · 15 tasks × 5 rotated repeats (75 runs/engine) · Recorded: `2026-12-31T14:28:56.097Z` -> `2026-12-31T15:02:06.057Z`

## 1. Environment, Binary Pinning & Fairness

| Property | Value |
|---|---|
| Model / CLI | `claude-sonnet-5-6` via `2.1.358 (Claude Code)` (`--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, `--max-turns 15`, `90s` timeout) |
| System Prompt | Strictly engine-neutral (0 engine hints), identical word-for-word for all engines |
| Execution Order | Rotated across all 5 repeats: `(repeat + taskIndex) % engines.length` |
| Host Silicon / OS | Apple M4 · Mac16,10 · 10 cores · 16 GiB RAM · 16384B pages · macOS 26.5.1 (`darwin/arm64`) |
| Memory Metric | macOS kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size` (complete browser + MCP server process tree; excludes `claude` CLI) |
| Marrow MCP | `marrow 0.7.0 (6ed7e62)` · **5 tools / 2,984 B** · `marrow` `59f460415593` · `marrowd` `b0f8be007223` |
| Blood Browser MCP | `blood-browser 0.1.14` (`v0.1.14`, `--allow-private-networks`) · **24 tools / 19,772 B** · archive `3b7034b0e16f` · bin `9bc5de89aa49` |
| `blood_mcp_proxy.mjs` Overhead | Direct median `0.04 ms` vs proxied `0.08 ms` (added `0.04 ms/call` over 30 calls); proxy Node processes excluded from Blood Browser memory |
| Chrome `@playwright/mcp` | `Google Chrome 159.0.8154.113` + `@playwright/mcp Version 0.0.88` · **25 tools / 21,901 B** · Chrome `e0c92936cb30` |

## 2. Headline Scorecard (15 Local Workflows × 5 Repeats — Median & Range)

Every failed run is included in total spend and in `Cost / Completed Task`. Values show **median (min–max)** across the repeats or per run as labeled.

| Metric | Marrow (`--profile core`) | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) |
|---|---:|---:|---:|
| **Verified Pass Rate (All Runs)** | **74/75 (98.67%)** | **68/75 (90.67%)** | **75/75 (100%)** |
| Per-Repeat Passes (med, range / 15) | 15 (14–15) | 14 (13–14) | 15 (15–15) |
| **Cost / Completed Task — Cached USD** (overall) | **$0.01473** | **$0.02566** | **$0.02853** |
| ├─ Per-Repeat Cost/Completed — Cached (med, range) | $0.01506 ($0.01407–$0.01514) | $0.02581 ($0.02440–$0.02656) | $0.02842 ($0.02813–$0.02933) |
| **Cost / Completed Task — Uncached USD** (overall) | **$0.03069** | **$0.12668** | **$0.10329** |
| ├─ Per-Repeat Cost/Completed — Uncached (med, range) | $0.03026 ($0.02974–$0.03195) | $0.12340 ($0.11391–$0.13975) | $0.10359 ($0.10053–$0.10521) |
| Total Spend Across All 75 Runs (Cached / Uncached) | $1.0903 / $2.2711 | $1.7448 / $8.6140 | $2.1396 / $7.7464 |
| Effective Input Tokens / Run (med, range) | 10,586 (5,256–37,015) | 47,372 (26,712–155,576) | 41,393 (26,713–100,364) |
| Effective Input Tokens / 15-Task Repeat (med, range) | 187,947 (183,253–200,753) | 815,207 (750,074–861,934) | 732,382 (709,176–744,262) |
| Output Tokens / Run (med, range) | 448 (280–1,213) | 579 (288–1,303) | 547 (285–1,401) |
| Output Tokens / 15-Task Repeat (med, range) | 7,480 (7,457–7,775) | 9,459 (9,287–9,713) | 8,956 (8,908–9,030) |
| Turns / Run (med, range) | 4 (2–14) | 8 (3–18) | 8 (3–21) |
| Turns / 15-Task Repeat (med, range) | 85 (82–86) | 134 (131–135) | 126 (124–127) |
| Wall Time / Run (med, range) | 6.37s (2.72s–18.39s) | 7.25s (3.52s–18.17s) | 6.33s (3.36s–28.53s) |
| Wall Time / 15-Task Repeat (med, range) | 100.9s (92.3s–116.2s) | 117.2s (107.2s–120.7s) | 118.8s (113.2s–121.8s) |
| **Peak Memory (Phys Footprint) / Run (med, range)** | 11.16 MiB (8.41 MiB–16.5 MiB) | 109.89 MiB (16.88 MiB–128.31 MiB) | 337.07 MiB (282.38 MiB–361.12 MiB) |
| Peak RSS / Run (med, range; max procs) | 19.31 MiB (14.78 MiB–24.52 MiB) (2p) | 150.98 MiB (54.41 MiB–173.91 MiB) (3p) | 1130.63 MiB (922.41 MiB–1231.86 MiB) (15p) |

## 3. Per-Task Breakdown (Across 5 Repeats per Task)

| Task ID | Marrow (`--profile core`) (Pass · Med Cached USD · Med Turns · Med Wall · Med Peak Phys Footprint) | Blood Browser (`v0.1.14`) (Pass · Med Cached USD · Med Turns · Med Wall · Med Peak Phys Footprint) | Chrome (`@playwright/mcp`) (Pass · Med Cached USD · Med Turns · Med Wall · Med Peak Phys Footprint) |
|---|---|---|---|
| `T01_ecom_search_filter_sort` | **5/5** · $0.0141 · 4t · 4.3s · 12.1 MiB | **5/5** · $0.0216 · 8t · 5.6s · 110.4 MiB | **5/5** · $0.0334 · 8t · 5.9s · 342.3 MiB |
| `T02_ecom_variant_cart_promo` | **5/5** · $0.0212 · 9t · 9s · 11.2 MiB | **5/5** · $0.0335 · 15t · 10.8s · 110.9 MiB | **5/5** · $0.0413 · 13t · 10.4s · 341.5 MiB |
| `T03_ecom_order_history` | **5/5** · $0.0131 · 6t · 5.8s · 11.1 MiB | **5/5** · $0.0170 · 6t · 5s · 109.2 MiB | **5/5** · $0.0208 · 6t · 5.2s · 327.7 MiB |
| `T04_ecom_interactive_diff_loop` | **5/5** · $0.0218 · 8t · 6.7s · 12.1 MiB | **5/5** · $0.0328 · 11t · 8.1s · 111 MiB | **5/5** · $0.0421 · 10t · 8.6s · 338.7 MiB |
| `T05_ecom_markdown_compare` | **5/5** · $0.0085 · 2t · 3s · 8.9 MiB | **5/5** · $0.0110 · 3t · 3.7s · 17.2 MiB | **5/5** · $0.0141 · 3t · 3.6s · 286.9 MiB |
| `T06_saas_idb_persist_reload` | **4/5** · $0.0279 · 14t · 13.8s · 16.1 MiB | **3/5** · $0.0381 · 16t · 12.2s · 110.7 MiB | **5/5** · $0.0518 · 18t · 21.5s · 323.6 MiB |
| `T07_saas_bulk_table_filter` | **5/5** · $0.0152 · 4t · 4.5s · 12.3 MiB | **5/5** · $0.0282 · 6t · 6.7s · 109.2 MiB | **5/5** · $0.0382 · 7t · 6.3s · 341.6 MiB |
| `T08_saas_semantic_form_entry` | **5/5** · $0.0119 · 4t · 4.4s · 11 MiB | **0/5** · $0.0233 · 8t · 10.3s · 109.5 MiB | **5/5** · $0.0220 · 6t · 5.9s · 335.1 MiB |
| `T09_repo_browse_files` | **5/5** · $0.0138 · 6t · 7.8s · 10.8 MiB | **5/5** · $0.0185 · 8t · 6.9s · 109.2 MiB | **5/5** · $0.0234 · 8t · 7.1s · 342.4 MiB |
| `T10_repo_filter_comment_issue` | **5/5** · $0.0181 · 8t · 8.5s · 11.6 MiB | **5/5** · $0.0324 · 13t · 12.9s · 109.6 MiB | **5/5** · $0.0328 · 11t · 12.3s · 333.9 MiB |
| `T11_repo_label_triage` | **5/5** · $0.0106 · 4t · 5.2s · 11 MiB | **5/5** · $0.0194 · 8t · 7.6s · 110.7 MiB | **5/5** · $0.0229 · 8t · 6.7s · 327.9 MiB |
| `T12_repo_markdown_readme` | **5/5** · $0.0074 · 2t · 3.6s · 8.9 MiB | **5/5** · $0.0107 · 4t · 4s · 17.2 MiB | **5/5** · $0.0129 · 3t · 3.9s · 286.6 MiB |
| `T13_forum_search_upvote_reply` | **5/5** · $0.0170 · 8t · 7.1s · 11 MiB | **5/5** · $0.0246 · 11t · 7.8s · 110.2 MiB | **5/5** · $0.0324 · 11t · 9.2s · 342.9 MiB |
| `T14_shadow_slotted_checkout` | **5/5** · $0.0082 · 4t · 4s · 13.3 MiB | **5/5** · $0.0144 · 6t · 5s · 109.4 MiB | **5/5** · $0.0161 · 6t · 4.9s · 325.8 MiB |
| `T15_iframe_same_origin_payment` | **5/5** · $0.0104 · 4t · 6.9s · 13.2 MiB | **5/5** · $0.0222 · 9t · 8.2s · 110.2 MiB | **5/5** · $0.0193 · 6t · 5s · 337.5 MiB |

## 4. Honest Failure Log

- **`marrow-mcp` / rep 3 / `T06_saas_idb_persist_reload`**: final answer missing expected facts: "I've reloaded the page and both records persisted, so I'm writing up the final result now."
- **`blood-browser-mcp` / rep 1 / `T08_saas_semantic_form_entry`**: DOM/server ground-truth mismatch: "idle"; final answer missing expected facts: "I didn't complete the workflow: **Save Workspace was not clicked, so there's no resulting status message.** The status read "idle" when I in"
- **`blood-browser-mcp` / rep 2 / `T06_saas_idb_persist_reload`**: CLI error (error_max_turns, exit=1); final answer missing expected facts: ""
- **`blood-browser-mcp` / rep 2 / `T08_saas_semantic_form_entry`**: DOM/server ground-truth mismatch: "idle"; final answer missing expected facts: "I didn't click "Save Workspace", so there is no resulting status message. The page status read "idle" when I inspected it before filling the"
- **`blood-browser-mcp` / rep 3 / `T06_saas_idb_persist_reload`**: CLI error (error_max_turns, exit=1); final answer missing expected facts: ""
- **`blood-browser-mcp` / rep 3 / `T08_saas_semantic_form_entry`**: DOM/server ground-truth mismatch: "idle"
- **`blood-browser-mcp` / rep 4 / `T08_saas_semantic_form_entry`**: DOM/server ground-truth mismatch: "idle"
- **`blood-browser-mcp` / rep 5 / `T08_saas_semantic_form_entry`**: DOM/server ground-truth mismatch: "idle"; final answer missing expected facts: "I didn't finish the onboarding: the Admin Password field couldn't be filled, so I did not click "Save Workspace" and there is no resulting s"

## 5. Reproduce

```sh
node eval/agent-eval/run_real_agent.mjs --repeats 5 --model claude-sonnet-5-6
```
