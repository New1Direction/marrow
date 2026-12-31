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
| `blood_mcp_proxy.mjs` Overhead | Direct median `0.04 ms` vs proxied `0.08 ms` (added `0.04 ms/call` over 30 calls); proxy Node processes excluded in exact-PID memory remeasurement ([`memory_remeasure_results.json`](./memory_remeasure_results.json)) |
| Chrome `@playwright/mcp` | `Google Chrome 159.0.8154.113` + `@playwright/mcp Version 0.0.88` · **25 tools / 21,901 B** · Chrome `e0c92936cb30` |

## 2. Headline Scorecard (15 Local Workflows × 5 Repeats — Median & Range)

Every failed run is included in total spend and in `Cost / Completed Task`. Values show **median (min–max)** across the repeats or per run as labeled.

| Metric | Marrow (`--profile core`) | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) |
|---|---:|---:|---:|
| **Verified Pass Rate (All Runs)** | **74/75 (98.67%)** | **68/75 (90.67%)** *(5/7 failures are Blood Browser's password-field policy on `T08`)* | **75/75 (100%)** |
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
| **Peak Memory (Exact-PID Phys Footprint, `$0` Remeasure)** | **10.67 MiB (9.19–13.25 MiB)** | 184.64 MiB (**4.52**–188.78 MiB) | 291.38 MiB (285.66–298.55 MiB) |
| Peak RSS (Exact-PID; max procs) | 18.55 MiB (16.84–21.22 MiB) (2p) | 205.13 MiB (20.91–209.48 MiB) (2p) | 993.45 MiB (986.55–1004.11 MiB) (11p) |

> **Memory Accounting Correction (Zero-API-Cost Exact-PID Remeasurement):** During the original paid run, `findMcpChildPids` substring-matched full command lines containing `"marrow"` / `"blood-browser"`, which matched our worktree directory path and charged Node's `blood_mcp_proxy.mjs --client` (`~12.5 MiB` phys footprint / `~42 MiB` RSS, `3p` instead of `2p`) onto Blood Browser (producing `16.9–17.5 MiB` on the 10 `markdown` runs and `106.7–128.3 MiB` on the 65 `tree` runs). `findMcpChildPids` is now fixed to match exact executable PIDs, and all 15 tasks were remeasured deterministically over MCP with zero LLM calls ([`memory_remeasure_results.json`](./memory_remeasure_results.json), `node eval/agent-eval/remeasure_memory_exact.mjs`). Under exact-PID accounting (`2p`), **Blood Browser beats Marrow on `T05` and `T12` (`markdown`: `4.52–4.56 MiB` vs Marrow `9.19–10.03 MiB`)**, while Blood Browser's `tree` tool allocates a `MALLOC_LARGE` region that sits at `140.7–188.8 MiB` under zero host memory pressure (`~154 MiB` `MALLOC_LARGE (empty)` retained by macOS `libmalloc`, dropping to `~95–97 MiB` once macOS purges empty large blocks).

> **Separate `T08` (`--secret`) Row (Modified Prompt):** All 5 `T08` failures in the unmodified 75-run table above occurred because Blood Browser refuses raw `fill` on `<input type="password">` unless granted `--secret NAME=ORIGIN`. Running `T08` separately with `--secret ADMIN_PW=<origin>` and a **modified prompt** instructing the agent to use the `ADMIN_PW` secret handle ([`run_t08_secret_eval.mjs`](./run_t08_secret_eval.mjs) → [`t08_secret_blood_browser_results.json`](./t08_secret_blood_browser_results.json)) passes **5/5** (`$0.02642` cached / `$0.20000` uncached per pass · med `11` turns · `11.0s` · `185.8 MiB`, `2p`). The standard unmodified-prompt score remains `68/75`.

## 3. Per-Task Breakdown (Across 5 Repeats per Task; Exact-PID Memory from `memory_remeasure_results.json`)

| Task ID | Marrow (`--profile core`) (Pass · Med Cached USD · Med Turns · Med Wall · Exact-PID RAM) | Blood Browser (`v0.1.14`) (Pass · Med Cached USD · Med Turns · Med Wall · Exact-PID RAM) | Chrome (`@playwright/mcp`) (Pass · Med Cached USD · Med Turns · Med Wall · Exact-PID RAM) |
|---|---|---|---|
| `T01_ecom_search_filter_sort` | **5/5** · $0.0141 · 4t · 4.3s · 11.0 MiB | **5/5** · $0.0216 · 8t · 5.6s · 188.8 MiB | **5/5** · $0.0334 · 8t · 5.9s · 294.5 MiB |
| `T02_ecom_variant_cart_promo` | **5/5** · $0.0212 · 9t · 9s · 10.7 MiB | **5/5** · $0.0335 · 15t · 10.8s · 185.1 MiB | **5/5** · $0.0413 · 13t · 10.4s · 290.6 MiB |
| `T03_ecom_order_history` | **5/5** · $0.0131 · 6t · 5.8s · 10.7 MiB | **5/5** · $0.0170 · 6t · 5s · 185.6 MiB | **5/5** · $0.0208 · 6t · 5.2s · 291.4 MiB |
| `T04_ecom_interactive_diff_loop` | **5/5** · $0.0218 · 8t · 6.7s · 11.1 MiB | **5/5** · $0.0328 · 11t · 8.1s · 184.5 MiB | **5/5** · $0.0421 · 10t · 8.6s · 294.4 MiB |
| `T05_ecom_markdown_compare` | **5/5** · $0.0085 · 2t · 3s · 9.2 MiB | **5/5** · $0.0110 · 3t · 3.7s · **4.5 MiB** | **5/5** · $0.0141 · 3t · 3.6s · 291.7 MiB |
| `T06_saas_idb_persist_reload` | **4/5** · $0.0279 · 14t · 13.8s · 11.3 MiB | **3/5** · $0.0381 · 16t · 12.2s · 185.6 MiB | **5/5** · $0.0518 · 18t · 21.5s · 291.8 MiB |
| `T07_saas_bulk_table_filter` | **5/5** · $0.0152 · 4t · 4.5s · 11.3 MiB | **5/5** · $0.0282 · 6t · 6.7s · 185.6 MiB | **5/5** · $0.0382 · 7t · 6.3s · 298.6 MiB |
| `T08_saas_semantic_form_entry` | **5/5** · $0.0119 · 4t · 4.4s · 11.0 MiB | **0/5** *(password policy)* · $0.0233 · 8t · 10.3s · 184.6 MiB | **5/5** · $0.0220 · 6t · 5.9s · 291.0 MiB |
| `T09_repo_browse_files` | **5/5** · $0.0138 · 6t · 7.8s · 10.6 MiB | **5/5** · $0.0185 · 8t · 6.9s · 140.7 MiB | **5/5** · $0.0234 · 8t · 7.1s · 288.5 MiB |
| `T10_repo_filter_comment_issue` | **5/5** · $0.0181 · 8t · 8.5s · 10.5 MiB | **5/5** · $0.0324 · 13t · 12.9s · 184.3 MiB | **5/5** · $0.0328 · 11t · 12.3s · 286.5 MiB |
| `T11_repo_label_triage` | **5/5** · $0.0106 · 4t · 5.2s · 10.6 MiB | **5/5** · $0.0194 · 8t · 7.6s · 184.2 MiB | **5/5** · $0.0229 · 8t · 6.7s · 290.5 MiB |
| `T12_repo_markdown_readme` | **5/5** · $0.0074 · 2t · 3.6s · 10.0 MiB | **5/5** · $0.0107 · 4t · 4s · **4.6 MiB** | **5/5** · $0.0129 · 3t · 3.9s · 294.4 MiB |
| `T13_forum_search_upvote_reply` | **5/5** · $0.0170 · 8t · 7.1s · 10.5 MiB | **5/5** · $0.0246 · 11t · 7.8s · 185.4 MiB | **5/5** · $0.0324 · 11t · 9.2s · 285.7 MiB |
| `T14_shadow_slotted_checkout` | **5/5** · $0.0082 · 4t · 4s · 13.3 MiB | **5/5** · $0.0144 · 6t · 5s · 183.3 MiB | **5/5** · $0.0161 · 6t · 4.9s · 288.1 MiB |
| `T15_iframe_same_origin_payment` | **5/5** · $0.0104 · 4t · 6.9s · 13.1 MiB | **5/5** · $0.0222 · 9t · 8.2s · 186.2 MiB | **5/5** · $0.0193 · 6t · 5s · 295.5 MiB |
| `T08` *(separate: `--secret ADMIN_PW`, prompt changed)* | — *(standard `T08` above: 5/5 · $0.0119)* | **5/5** · $0.0264 · 11t · 11.0s · 185.8 MiB (2p) | — *(standard `T08` above: 5/5 · $0.0220)* |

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
node eval/agent-eval/remeasure_memory_exact.mjs   # zero-API-cost exact-PID memory verification
```
