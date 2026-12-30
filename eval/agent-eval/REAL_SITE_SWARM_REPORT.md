# Live `claude-sonnet-5-6` Real-Site Cost-Per-Successfully-Completed-Task Eval (Cold vs. Warm Shared Toolsmith & Saved Search Flows)

> Generated directly from [`real_site_swarm_results.json`](./real_site_swarm_results.json) · Model: `claude-sonnet-5-6` · Engine: `marrow 0.5.0 (a02ea7f)` · Honest UA: `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)` · Recorded: `2026-12-30T00:59:11.708Z` -> `2026-12-30T01:01:01.884Z`

## 1. Headline Scorecard — Honest All-Attempt Cost-Per-Successfully-Completed-Task

Every autonomous `claude-sonnet-5-6` agent ran under `--setting-sources "" --tools "" --strict-mcp-config` against **10 live public websites** (verified against live programmatic ground truth fetched at run time). Warm agents run on fresh isolated profiles inheriting verified Toolsmith recipes (`5`) and Saved `search` Flows (`5`) built on **different seed targets** (genuine generalization, zero answer caching). **Every failure, timeout, and retry is included in `total_cost_usd_all_attempts`.**

| Metric | Arm A — Cold (`--no-shared-tools`, 0 Flows) | Arm B — Warm (Shared Toolsmith + Saved Flows) | Warm Advantage |
|---|---:|---:|---:|
| **Verified Passed Tasks** | **10/10 (100%)** | **10/10 (100%)** | +0 tasks |
| Total Attempts / Failed Attempts / Retries | 10 / 0 / 0 | **10** / **0** / **0** | 0 fewer failed attempts |
| Total LLM Turns / Tool Calls (All Attempts) | 24t / 14c (1 errs) | **20t / 10c** (0 errs) | **1.20× fewer turns** |
| Total Effective Input Tokens (All Attempts) | 115,716 | **99,740** | **1.16× fewer input tok** |
| Total Output Tokens (All Attempts) | 3,564 | **3,073** | **1.16× fewer output tok** |
| Total Wall Time (All Attempts) | 52.9 s (med 5.0 s) | **37.5 s** (med 3.6 s) | **1.41× faster** |
| Total Provider-Billed USD (All Attempts, Cached) | $0.2179 | **$0.1494** | **1.46× lower total** |
| Total Uncached API USD (`$2/$10`, All Attempts) | $0.2671 | **$0.2302** | **1.16× lower total** |
| **Cost / Successfully Completed Task (Cached USD)** | **$0.02179** ($21.79/1k) | **$0.01494** ($14.94/1k) | **1.46× cheaper / pass** |
| **Cost / Successfully Completed Task (Uncached `$2/$10`)** | **$0.02671** ($26.71/1k) | **$0.02302** ($23.02/1k) | **1.16× cheaper / pass** |
| Active Median Memory (Phys Footprint) | 84.73 MiB | 33.91 MiB | Shared daemon |

## 2. Per-Task Live Public-Website Breakdown (All Attempts Accounted)

| Task ID | Real Domain | Seed -> Unseen Eval Target | Arm A — Cold (Pass · Att · Turns · In/Out · Cached / Uncached USD · Wall) | Arm B — Warm (Pass · Att · Turns · In/Out · Cached / Uncached USD · Wall · Mechanism) |
|---|---|---|---|---|
| `S01_wikipedia_wasm` | `en.wikipedia.org` | `SQLite` -> `WebAssembly` | **PASS** · 1a · 3t · 15,438/463 · $0.0250 / $0.0355 · 8.2s | **PASS** · 1a · 2t · 9,662/328 · $0.0179 / $0.0226 · 3.4s · `tool_run`/`auto_adapt` |
| `S02_pypi_flask` | `pypi.org` | `requests` -> `flask` | **PASS** · 1a · 2t · 7,100/235 · $0.0082 / $0.0165 · 6.1s | **PASS** · 1a · 2t · 9,189/292 · $0.0112 / $0.0213 · 3.9s · `tool_run`/`auto_adapt` |
| `S03_rubygems_sinatra` | `rubygems.org` | `rack` -> `sinatra` | **PASS** · 1a · 2t · 7,331/217 · $0.0089 / $0.0168 · 3.6s | **PASS** · 1a · 2t · 9,545/238 · $0.0120 / $0.0215 · 3.8s · `tool_run`/`auto_adapt` |
| `S04_lobsters_top` | `lobste.rs` | `/rss` -> `live top stories` | **PASS** · 1a · 2t · 14,691/320 · $0.0382 / $0.0326 · 4.8s | **PASS** · 1a · 2t · 15,681/342 · $0.0377 / $0.0348 · 3.6s · `tool_run`/`auto_adapt` |
| `S05_vite_ssr_docs` | `vite.dev` | `/` -> `/guide/ssr` | **PASS** · 1a · 2t · 12,541/306 · $0.0306 / $0.0281 · 5.1s | **PASS** · 1a · 2t · 8,770/384 · $0.0104 / $0.0214 · 3.7s · `tool_run`/`auto_adapt` |
| `S06_docsrs_tokio` | `docs.rs` | `serde` -> `tokio` | **PASS** · 1a · 2t · 9,111/291 · $0.0156 / $0.0211 · 3.8s | **PASS** · 1a · 2t · 11,232/276 · $0.0193 / $0.0252 · 3.4s · `flow_run` |
| `S07_arxiv_attention` | `arxiv.org` | `1512.03385` -> `1706.03762` | **PASS** · 1a · 2t · 10,279/362 · $0.0223 / $0.0242 · 4.3s | **PASS** · 1a · 2t · 8,897/288 · $0.0101 / $0.0207 · 3.2s · `flow_run` |
| `S08_github_curl` | `github.com` | `sqlite/sqlite` -> `curl/curl` | **PASS** · 1a · 2t · 14,423/383 · $0.0390 / $0.0327 · 5.3s | **PASS** · 1a · 2t · 9,054/376 · $0.0115 / $0.0219 · 5.4s · `flow_run` |
| `S09_w3c_webdriver` | `www.w3.org` | `web-share` -> `webdriver2` | **PASS** · 1a · 5t · 17,699/766 · $0.0219 / $0.0431 · 7.4s | **PASS** · 1a · 2t · 8,888/311 · $0.0101 / $0.0209 · 3.7s · `flow_run` |
| `S10_ietf_rfc9110` | `datatracker.ietf.org` | `8259` -> `9110` | **PASS** · 1a · 2t · 7,103/221 · $0.0082 / $0.0164 · 4.2s | **PASS** · 1a · 2t · 8,822/238 · $0.0093 / $0.0200 · 3.3s · `flow_run` |

## 3. Honest Failure & Retry Taxonomy (Every Non-Passing Attempt Accounted)

| Failure Category | Arm A (Cold) Attempts | Arm B (Warm) Attempts | Notes |
|---|---:|---:|---|
| *(Zero failed attempts on either arm)* | 0 | 0 | Both arms passed every task on Attempt 1. |

## 4. Reproduce

```sh
# Fast 2-task Cold vs. Warm smoke eval (writes to /tmp):
bash tools/real_site_swarm_eval.sh --smoke

# Full 10-task Cold vs. Warm real-site cost-per-completed-task eval:
bash tools/real_site_swarm_eval.sh
```
