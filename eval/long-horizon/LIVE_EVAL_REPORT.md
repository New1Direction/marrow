# Long-Horizon Live Autonomous `claude-sonnet-5-6` Eval: `main` vs `experiment/act-steps-long-eval`

> Generated directly from [`live_sonnet56_results.json`](./live_sonnet56_results.json) · Model: `claude-sonnet-5-6` · Harness: `tools/agent_eval.sh --suite long-horizon` · `3 runs × 10 tasks` per build (`60` live autonomous tasks total, interleaved order `main-r1 -> branch-r1 -> branch-r2 -> main-r2 -> main-r3 -> branch-r3`).

## Merge Gate Verdict: **HOLD AS DRAFT (DO NOT MERGE YET)**

- **Pass rate held & improved:** `30/30 (100.0%)` on branch vs `29/30 (96.7%)` on `main` (`main` failed `T01` in Run 2).
- **Tokens & cost dropped clearly (including added schema overhead):** Total tokens `-31.2%` (`2,933,661` vs `4,261,073`), cached provider USD `-19.5%` (`$2.6259` vs `$3.2622`, winning 3/3 runs), uncached list USD `-29.5%` (`$6.5185` vs `$9.2433`, winning 3/3 runs), wall time `-15.3%` (`742.4s` vs `876.8s`, winning 3/3 runs).
- **Turns did NOT drop clearly enough to pass the merge gate:** Total turns dropped only **`-9.4%`** (`465` vs `513` across 30 tasks; Run 1 `142` vs `180`, Run 2 `144` vs `163`, **Run 3 regressed `179` vs `170`**) because `claude-sonnet-5-6` emitted **`22` invalid `steps` programs** (`0` on `main`), burning recovery turns on `T04`, `T05`, `T08`, and `T02`.

## 1. Provenance & Added MCP Schema Accounting

| Property | `main` (`a99ac57`, v0.6.0) | `experiment/act-steps-long-eval` (`632926c`) | Delta |
|---|---:|---:|---:|
| Harness & Caps | `tools/agent_eval.sh --suite long-horizon --max-turns 60 --timeout-ms 300000` | Identical | Identical |
| Prompting | Goal-only prompts (zero selectors, zero `steps` programs, identical system prompt) | Identical | Identical |
| MCP `--profile core` `tools/list` | `5` tools · **2,839 B** (`~710` tok) | `5` tools · **3,326 B** (`~832` tok) | **+487 B (+~122 tok/turn)** |
| MCP `act` tool schema | `864 B` | `1,351 B` | `+487 B` |
| Added schema tokens across branch turns | `0` | `+~56,730` est tok (`465` turns × `122` tok) | Already billed inside provider `effIn` & USD |

## 2. Headline 3-Run Aggregate (`3 × 10 = 30` Tasks Each)

| Metric | `main` (30 tasks) | `branch` (30 tasks) | Delta (Branch vs Main) |
|---|---:|---:|---:|
| **Verified Pass Rate** | 29/30 (96.67%) | **30/30 (100.0%)** | +1 task |
| **Total Turns** (avg / median) | 513 (17.1 / 16.0) | 465 (15.5 / 15.0) | **-9.4%** |
| Total Tool Calls | 483 | 435 | -9.9% |
| `act` calls using `steps` (extended ops) | 192 (0) | 206 (129) | — |
| **Invalid `steps` Programs** (all `steps` errors) | **0** (33) | **22** (46) | **+22** |
| **Effective Input Tokens** (`in + cw + cr`, incl. schema) | 4,170,931 | **2,852,263** | **-31.6%** |
| ├─ Uncached Input / Cache Write / Cache Read | 728 / 498,022 / 3,672,181 | 638 / 391,137 / 2,460,488 | — |
| **Output Tokens** (incl. thinking) | 90,142 (13,983) | **81,398** (8,780) | **-9.7%** |
| **Total Tokens** (Input + Output, incl. schema) | 4,261,073 | **2,933,661** | **-31.2%** |
| **Provider-Billed Cached Cost (30 tasks)** | $3.2622 ($1.0874/run) | **$2.6259** ($0.8753/run) | **-19.5%** |
| **Uncached API List Cost (30 tasks)** | $9.2433 ($3.0811/run) | **$6.5185** ($2.1728/run) | **-29.5%** |
| **Total Wall Time** (avg/run) | 876.8s (292.3s) | **742.4s** (247.4s) | **-15.3%** |
| Median Browser+MCP Footprint (`phys_footprint`) | 11.97 MiB | 11.79 MiB | -1.5% |

## 3. Per-Run Stability (`main` vs `branch`)

| Run | Main Pass | Main Turns | Main Eff In | Main Cached $ | Main Wall | Branch Pass | Branch Turns | Branch Eff In | Branch Cached $ | Branch Wall | Branch Inv Prog |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run 1 | 10/10 | 180 | 1,535,055 | $1.1242 | 281.4s | 10/10 | 142 | 836,469 | $0.8115 | 236.1s | 6 |
| Run 2 | 9/10 | 163 | 1,299,423 | $1.0400 | 284.7s | 10/10 | 144 | 853,946 | $0.8565 | 238.4s | 8 |
| Run 3 | 10/10 | 170 | 1,336,453 | $1.0979 | 310.6s | 10/10 | 179 | 1,161,848 | $0.9579 | 267.9s | 8 |

## 4. Per-Task 3-Run Averages

| Task | Main Pass | Main Avg Turns | Main Avg Cached $ | Main Avg Wall | Branch Pass | Branch Avg Turns | Branch Avg Cached $ | Branch Avg Wall | Branch Inv Prog (3 runs) | Turns Δ | Cost Δ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `T01` | 2/3 | 33.0 | $0.1915 | 56.5s | 3/3 | 19.0 | $0.1156 | 36.5s | 4 | -42.4% | -39.6% |
| `T02` | 3/3 | 15.3 | $0.0858 | 18.3s | 3/3 | 16.7 | $0.0919 | 24.5s | 2 | +8.7% | +7.1% |
| `T03` | 3/3 | 5.3 | $0.0406 | 8.0s | 3/3 | 5.7 | $0.0376 | 8.1s | 0 | +6.3% | -7.5% |
| `T04` | 3/3 | 8.0 | $0.0619 | 13.8s | 3/3 | 11.7 | $0.0806 | 18.5s | 2 | +45.8% | +30.3% |
| `T05` | 3/3 | 9.7 | $0.0421 | 17.7s | 3/3 | 13.7 | $0.0517 | 24.0s | 1 | +41.4% | +22.7% |
| `T06` | 3/3 | 15.3 | $0.0955 | 18.9s | 3/3 | 15.7 | $0.0887 | 18.9s | 0 | +2.2% | -7.1% |
| `T07` | 3/3 | 16.0 | $0.1151 | 24.2s | 3/3 | 13.3 | $0.0801 | 19.7s | 4 | -16.7% | -30.4% |
| `T08` | 3/3 | 17.3 | $0.1245 | 46.7s | 3/3 | 20.7 | $0.1047 | 34.0s | 3 | +19.2% | -15.9% |
| `T09` | 3/3 | 22.0 | $0.1454 | 41.6s | 3/3 | 15.3 | $0.0938 | 24.4s | 4 | -30.3% | -35.5% |
| `T10` | 3/3 | 29.0 | $0.1849 | 46.5s | 3/3 | 23.3 | $0.1305 | 38.8s | 2 | -19.5% | -29.4% |

## 5. Root Cause of All 22 Invalid `steps` Programs on Branch

Every single one of the 22 invalid `steps` programs fell into 3 concrete schema/parser ergonomics gaps:

1. **13/22 (`59%`) — `steps[i].target (or ref) is required for 'eval'`:** The model passed `{ op: "eval", value: "..." }` instead of putting the JS expression in `target`.
2. **5/22 (`23%`) — `invalid locator 'text=...': expected quoted string in locator`:** The `core` schema exposed `target` and `selector` on `steps` items without listing `text` for `wait`, causing the model to pass unquoted `text=EXPENSE_ID` / `text=Next Page` into `target`.
3. **4/22 (`18%`) — `steps[i].when/until must specify at least one condition (...)`:** The `core` schema declared `"when":{"type":"object"},"until":{"type":"object"}` without naming the supported condition keys (`exists`, `visible`, `enabled`, `text_contains`, etc.), forcing the model to guess on its first loop attempt.

## 6. Honest Takeaways

- On `main`, `claude-sonnet-5-6` already leveraged Marrow's existing linear `act { steps }` (`192` calls) and averaged `17.1` turns/task (not 24–40 turns as in purely imperative scripts).
- Even with 22 invalid programs and `+487 B` (`~122` tok/turn) of extra schema, the branch cut effective input tokens by **31.6%**, cached cost by **19.5%** (winning 3/3 runs), uncached cost by **29.5%**, and wall time by **15.3%** (winning 3/3 runs), with strong wins on pagination/loop tasks (`T01` `-42.4%` turns / `-39.6%` cost, `T09` `-30.3%` / `-35.5%`, `T10` `-19.5%` / `-29.4%`, `T07` `-16.7%` / `-30.4%`).
- However, because total turns only dropped **9.4%** (with Run 3 regressing `179` vs `170`) and 22 invalid programs caused regressions on `T04` (`+45.8%` turns), `T05` (`+41.4%`), `T08` (`+19.2%`), and `T02` (`+8.7%`), PR #7 remains a **draft** until those 3 schema/parser gaps are fixed and re-evaluated.
