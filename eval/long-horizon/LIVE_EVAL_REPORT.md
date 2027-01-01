# Long-Horizon Live Autonomous `claude-sonnet-5-6` Eval: `main` (`88dd7fe`) vs `experiment/act-steps-long-eval` (`e1c926e`)

> Generated directly from [`live_sonnet56_results.json`](./live_sonnet56_results.json) · Model: `claude-sonnet-5-6` · Harness: `tools/agent_eval.sh --suite long-horizon` · `3 runs × 10 tasks` per build (`60` live autonomous tasks total, balanced interleaved order `main-r1 -> branch-r1 -> branch-r2 -> main-r2 -> main-r3 -> branch-r3`) · Total spend: **$4.3199 USD** (under `$8.00` cap).

## Merge Gate Verdict: **DO NOT MERGE (FAILED COST & INVALID-PROGRAM GATES)**

Against current `main` (`88dd7fe`, v0.8.1 with compact `~8 KB` MCP replies and `safe_refs: false` default), the extended control-flow `act --steps` DSL **fails the merge gate decisively**:

- **Pass rate held:** `30/30 (100%)` on branch vs `29/30 (96.67%)` on `main` (`main` failed `T04` in Run 1).
- **Cached cost FAILED (required ≥ 15% lower):** Branch cost **`+17.0%` MORE** (`$2.3290` vs `$1.9909`; `$/completed task` **`+13.1%` higher**, losing **3/3 runs**). Uncached list cost was **`+21.7%` higher** (`$6.1524` vs `$5.0560`).
- **Invalid `steps` programs FAILED (required ≤ 3):** Dropped from `22` to **`8`** after the 3 schema/parser fixes, still exceeding `≤ 3` (`0` on `main`).
- **Tokens & wall time regressed:** Total tokens **`+20.4%`** (`2,743,226` vs `2,279,226`), output tokens **`+33.9%`** (`83,247` vs `62,193`), wall time **`+31.9%`** (`845.1s` vs `640.7s`).
- **Why:** Current `main`'s compact `~8 KB` MCP replies already slashed `main`'s 3×10 cost by **-39.0%** vs v0.6.0 (`$3.2622 -> $1.9909`) and total tokens by **-46.5%** (`4.26M -> 2.28M`). On top of compact `main`, writing/debugging control-flow `steps` programs caused **3.5× more `steps` tool errors** (`45` vs `13`), **+33.9% more output tokens**, larger uncompacted `eval_results`/`extracted` JSON replies (`435,034 B` vs `393,145 B`), and **+31.9% slower wall time**, outweighing the `-11.1%` turn reduction (`450` vs `506`).

## 1. Provenance & Added MCP Schema Accounting

| Property | `main` (`88dd7fe`, v0.8.1) | `experiment/act-steps-long-eval` (`e1c926e`) | Delta |
|---|---:|---:|---:|
| Harness & Caps | `tools/agent_eval.sh --suite long-horizon --max-turns 60 --timeout-ms 300000` | Identical | Identical |
| Prompting | Goal-only prompts (zero selectors, zero `steps` programs, identical system prompt) | Identical | Identical |
| MCP `--profile core` `tools/list` | `5` tools · **3,233 B** (`~809` tok) | `5` tools · **3,448 B** (`~862` tok) | **+215 B (+~53 tok/turn)** |
| MCP `act` tool schema | `865 B` | `1,453 B` | `+588 B` |
| Added schema tokens across branch turns | `0` | `+~23,850` est tok (`450` turns × `53` tok) | Already billed inside provider `effIn` & USD |

## 2. Headline 3-Run Aggregate (`3 × 10 = 30` Tasks Each)

| Metric | `main` (30 tasks) | `branch` (30 tasks) | Delta (Branch vs Main) |
|---|---:|---:|---:|
| **Verified Pass Rate** | 29/30 (96.67%) | **30/30 (100%)** | +1 task |
| **Total Turns** (avg / median) | 506 (16.87 / 16) | **450 (15 / 14)** | **-11.1%** |
| Total Tool Calls | 476 | 420 | -11.8% |
| `act` calls using `steps` (extended ops) | 182 (0) | 232 (104) | — |
| **Invalid `steps` Programs** (all `steps` errors) | **0** (13) | **8** (45) | **+8** |
| **Effective Input Tokens** (`in + cw + cr`, incl. schema) | **2,217,033** | 2,659,979 | **+20.0%** |
| ├─ Uncached Input / Cache Write / Cache Read | 630 / 293,858 / 1,922,545 | 654 / 315,212 / 2,344,113 | — |
| **Output Tokens** (incl. thinking) | **62,193** (6,564) | 83,247 (11,976) | **+33.9%** |
| **Total Tokens** (Input + Output, incl. schema) | **2,279,226** | 2,743,226 | **+20.4%** |
| **Provider-Billed Cached Cost (30 tasks)** | **$1.9909** ($0.6636/run) | $2.3290 ($0.7763/run) | **+17.0%** |
| **Cost / Completed Task — Cached USD** | **$0.06865** | $0.07763 | **+13.1%** |
| **Uncached API List Cost (30 tasks)** | **$5.0560** ($1.6853/run) | $6.1524 ($2.0508/run) | **+21.7%** |
| **Total Wall Time** (avg/run) | **640.7s** (213.6s) | 845.1s (281.7s) | **+31.9%** |
| Median Peak Browser+MCP Footprint (`phys_footprint`) | **13.46 MiB** | 14.13 MiB | +5.0% |

## 3. Per-Run Stability (`main` vs `branch`)

| Run | Main Pass | Main Turns | Main Eff In | Main Cached $ | Main Wall | Branch Pass | Branch Turns | Branch Eff In | Branch Cached $ | Branch Wall | Branch Inv Prog |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run 1 | 9/10 | 171 | 755,553 | $0.6808 | 215.4s | 10/10 | 153 | 847,892 | $0.7450 | 268.0s | 2 |
| Run 2 | 10/10 | 176 | 740,831 | $0.6587 | 212.2s | 10/10 | 156 | 953,862 | $0.7910 | 284.2s | 3 |
| Run 3 | 10/10 | 159 | 720,649 | $0.6514 | 213.2s | 10/10 | 141 | 858,225 | $0.7930 | 293.0s | 3 |

## 4. Per-Task 3-Run Averages

| Task | Main Pass | Main Avg Turns | Main Avg Cached $ | Main Avg Wall | Branch Pass | Branch Avg Turns | Branch Avg Cached $ | Branch Avg Wall | Branch Inv Prog (3 runs) | Turns Δ | Cost Δ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `T01` | 3/3 | 28.0 | $0.1077 | 38.4s | 3/3 | 22.3 | $0.1046 | 42.9s | 2 | -20.2% | -2.9% |
| `T02` | 3/3 | 16.0 | $0.0518 | 17.2s | 3/3 | 13.0 | $0.0535 | 17.8s | 0 | -18.8% | +3.3% |
| `T03` | 3/3 | 7.0 | $0.0426 | 11.6s | 3/3 | 6.3 | $0.0346 | 9.3s | 0 | -9.5% | -18.8% |
| `T04` | 2/3 | 11.7 | $0.0603 | 21.1s | 3/3 | 9.7 | $0.0498 | 17.7s | 0 | -17.1% | -17.5% |
| `T05` | 3/3 | 10.7 | $0.0299 | 16.3s | 3/3 | 9.3 | $0.0306 | 17.1s | 0 | -12.5% | +2.1% |
| `T06` | 3/3 | 16.3 | $0.0808 | 20.3s | 3/3 | 19.7 | $0.1022 | 31.5s | 0 | +20.4% | +26.5% |
| `T07` | 3/3 | 18.7 | $0.0929 | 25.1s | 3/3 | 19.0 | $0.0931 | 34.3s | 6 | +1.8% | +0.2% |
| `T08` | 3/3 | 25.0 | $0.0815 | 26.8s | 3/3 | 16.0 | $0.0987 | 35.9s | 0 | -36.0% | +21.2% |
| `T09` | 3/3 | 15.3 | $0.0512 | 16.8s | 3/3 | 9.3 | $0.0777 | 26.6s | 0 | -39.1% | +51.6% |
| `T10` | 3/3 | 20.0 | $0.0650 | 19.8s | 3/3 | 25.3 | $0.1317 | 48.5s | 0 | +26.7% | +102.6% |

## 5. Remaining 8 Invalid `steps` Programs on Branch

1. **Run 1 / `T01`**: `{"error":"invalid locator 'text=Next Page': expected quoted string in locator","code":-32602,"reason":"bad_action","stale_ref":false,"url":"http://127.0.0.1:63093/t01?run=r1-T01","hint":"pass a valid @eN ref, CSS selecto`
2. **Run 1 / `T07`**: `steps[0] loop max_iters/count must be 1..64`
3. **Run 2 / `T07`**: `steps[0] loop max_iters/count must be 1..64`
4. **Run 2 / `T07`**: `steps[0].steps must be non-empty for while`
5. **Run 2 / `T07`**: `preview / --dry-run supports linear click/type/clear/select/submit/eval steps only`
6. **Run 3 / `T01`**: `{"error":"invalid locator 'text=Dismiss Offer': expected quoted string in locator","code":-32602,"reason":"bad_action","stale_ref":false,"url":"http://127.0.0.1:64918/t01?run=r1-T01","hint":"pass a valid @eN ref, CSS sel`
7. **Run 3 / `T07`**: `steps[0] loop max_iters/count must be 1..64`
8. **Run 3 / `T07`**: `steps[0].when must specify at least one condition (exists, not_exists, visible, not_visible, enabled, text_contains, url_contains, or count_gt)`
