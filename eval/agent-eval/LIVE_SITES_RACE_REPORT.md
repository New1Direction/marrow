# 10 Live Public-Website Autonomous Agent Race: Marrow (Cold Headline + Warm Separate) vs. Blood Browser vs. Chrome

> Generated directly from [`live_sites_race_results.json`](./live_sites_race_results.json) · Model: `claude-sonnet-5-6` · 10 live public sites × 5 repeat(s) · Recorded: `2026-12-31T19:04:32.901Z` -> `2026-12-31T19:24:21.248Z`

## 1. Headline Comparison (Marrow Cold vs. Blood Browser vs. Chrome — Zero Engine Hints)

| Metric | Marrow Cold *(Headline)* | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) |
|---|---:|---:|---:|
| **Verified Pass Rate** | **50/50 (100%)** | **50/50 (100%)** | **50/50 (100%)** |
| **Cost / Completed Task (Cached USD)** | **$0.01516** | **$0.01476** | **$0.01899** |
| **Cost / Completed Task (Uncached USD)** | **$0.02088** | **$0.05893** | **$0.06596** |
| Total Spend All Runs (Cached / Uncached) | $0.7581 / $1.0439 | $0.7382 / $2.9465 | $0.9494 / $3.2981 |
| Effective Input Tokens / Run (med, range) | 6,768 (5,178–18,702) | 27,791 (17,483–48,863) | 29,086 (16,975–58,598) |
| Output Tokens / Run (med, range) | 263 (182–505) | 291 (173–470) | 353 (206–1,004) |
| Turns / Run (med, range) | 2 (2–4) | 3 (2–5) | 3 (2–7) |
| Wall Time / Run (med, range) | 4.04s (2.95s–7.65s) | 4.4s (3.29s–6.64s) | 4.87s (3.24s–21.36s) |
| Peak Memory (Phys Footprint) / Run (med, range) | 75.88 MiB (14.08 MiB–186.81 MiB) | 220.5 MiB (69.13 MiB–473.1 MiB) | 420.56 MiB (335.55 MiB–712.09 MiB) |

## 2. Marrow Warm (Reported Separately — Shared Toolsmith Recipes & Saved Flows Built on Distinct Seed Targets)

| Metric | Marrow Cold *(Headline)* | Marrow Warm *(Shared Toolsmith + Flows, Reported Separately)* |
|---|---:|---:|
| **Verified Pass Rate** | **50/50 (100%)** | **50/50 (100%)** |
| **Cost / Completed Task (Cached USD)** | **$0.01516** | **$0.01743** |
| **Cost / Completed Task (Uncached USD)** | **$0.02088** | **$0.02497** |
| Total Spend All Runs (Cached / Uncached) | $0.7581 / $1.0439 | $0.8715 / $1.2486 |
| Effective Input Tokens / Run (med, range) | 6,768 (5,178–18,702) | 8,039 (6,989–18,329) |
| Output Tokens / Run (med, range) | 263 (182–505) | 286 (223–463) |
| Turns / Run (med, range) | 2 (2–4) | 2 (2–4) |
| Wall Time / Run (med, range) | 4.04s (2.95s–7.65s) | 3.8s (3.07s–5.39s) |
| Peak Memory (Phys Footprint) / Run (med, range) | 75.88 MiB (14.08 MiB–186.81 MiB) | 126.26 MiB (21 MiB–296.22 MiB) |

## 3. Per-Site Breakdown

| Site Task | Marrow Cold *(Headline)* | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) | Marrow Warm *(Shared Toolsmith + Flows, Reported Separately)* |
|---|---|---|---|---|
| `S01_wikipedia_wasm` | **5/5** · $0.0232 · 4t · 6.3s | **5/5** · $0.0168 · 4t · 5s | **5/5** · $0.0141 · 4t · 6.8s | **5/5** · $0.0118 · 2t · 3.3s |
| `S02_pypi_flask` | **5/5** · $0.0118 · 2t · 4s | **5/5** · $0.0252 · 3t · 5s | **5/5** · $0.0142 · 3t · 4.1s | **5/5** · $0.0275 · 3t · 4.1s |
| `S03_rubygems_sinatra` | **5/5** · $0.0128 · 2t · 3.2s | **5/5** · $0.0163 · 3t · 4s | **5/5** · $0.0300 · 3t · 3.6s | **5/5** · $0.0106 · 2t · 3.6s |
| `S04_lobsters_top` | **5/5** · $0.0211 · 2t · 3.5s | **5/5** · $0.0103 · 3t · 4.4s | **5/5** · $0.0544 · 3t · 4.6s | **5/5** · $0.0178 · 2t · 3.3s |
| `S05_vite_ssr_docs` | **5/5** · $0.0079 · 2t · 4s | **5/5** · $0.0089 · 3t · 4.8s | **5/5** · $0.0092 · 3t · 4.9s | **5/5** · $0.0361 · 3t · 5.2s |
| `S06_docsrs_tokio` | **5/5** · $0.0219 · 3t · 4.5s | **5/5** · $0.0200 · 5t · 5.7s | **5/5** · $0.0198 · 5t · 6.1s | **5/5** · $0.0203 · 3t · 4.5s |
| `S07_arxiv_attention` | **5/5** · $0.0100 · 2t · 3.7s | **5/5** · $0.0089 · 3t · 4.3s | **5/5** · $0.0116 · 3t · 3.7s | **5/5** · $0.0103 · 2t · 3.5s |
| `S08_github_curl` | **5/5** · $0.0113 · 2t · 4.3s | **5/5** · $0.0062 · 2t · 3.8s | **5/5** · $0.0075 · 2t · 3.5s | **5/5** · $0.0115 · 2t · 4s |
| `S09_w3c_webdriver` | **5/5** · $0.0102 · 2t · 3.9s | **5/5** · $0.0161 · 3t · 4.1s | **5/5** · $0.0116 · 3t · 5.8s | **5/5** · $0.0103 · 2t · 3.6s |
| `S10_ietf_rfc9110` | **5/5** · $0.0251 · 3t · 4.3s | **5/5** · $0.0118 · 3t · 4.1s | **5/5** · $0.0203 · 5t · 19.2s | **5/5** · $0.0253 · 3t · 4.4s |

## 4. Honest Failure Log

- Zero failed runs across all engines and sites.

## 5. Reproduce

```sh
node eval/agent-eval/run_live_sites_race.mjs --repeats 5 --model claude-sonnet-5-6
```
