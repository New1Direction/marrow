# 10 Live Public-Website Autonomous Agent Race: Marrow (Cold Headline + Warm Separate) vs. Blood Browser vs. Chrome

> Generated directly from [`live_sites_race_results.json`](./live_sites_race_results.json) · Model: `claude-sonnet-5-6` · 10 live public sites × 5 repeat(s) · Recorded: `2026-12-31T15:02:22.691Z` -> `2026-12-31T15:24:08.099Z`

## 1. Headline Comparison (Marrow Cold vs. Blood Browser vs. Chrome — Zero Engine Hints)

| Metric | Marrow Cold *(Headline)* | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) |
|---|---:|---:|---:|
| **Verified Pass Rate** | **50/50 (100%)** | **50/50 (100%)** | **50/50 (100%)** |
| **Cost / Completed Task (Cached USD)** | **$0.02995** | **$0.01432** | **$0.01520** |
| **Cost / Completed Task (Uncached USD)** | **$0.03195** | **$0.05903** | **$0.06395** |
| Total Spend All Runs (Cached / Uncached) | $1.4973 / $1.5977 | $0.7159 / $2.9514 | $0.7600 / $3.1977 |
| Effective Input Tokens / Run (med, range) | 11,331 (6,742–36,644) | 27,995 (17,483–39,018) | 26,934 (16,971–58,560) |
| Output Tokens / Run (med, range) | 292 (190–1,334) | 289 (201–445) | 353 (203–941) |
| Turns / Run (med, range) | 2 (2–8) | 3 (2–5) | 3 (2–7) |
| Wall Time / Run (med, range) | 4.37s (2.86s–13.16s) | 4.75s (3.75s–6.42s) | 5.08s (3.39s–21.79s) |
| Peak Memory (Exact-PID Phys Footprint, `$0` Remeasure) | **101.87 MiB** (15.39–487.39 MiB, 2p) | 225.69 MiB (69.16–**408.35 MiB**, 2p) | 368.92 MiB (309.38–659.53 MiB, 11–12p) |
| Peak Memory During Paid Run (already `2p` for Cold & BB) | **57.21 MiB** (13.95–647.5 MiB, 2p) | 133.78 MiB (67.5–**425.13 MiB**, 2p) | 405.68 MiB (319.05–711.44 MiB, 11–15p) |

## 2. Marrow Warm (Reported Separately — Shared Toolsmith Recipes & Saved Flows Built on Distinct Seed Targets)

| Metric | Marrow Cold *(Headline)* | Marrow Warm *(Shared Toolsmith + Flows, Reported Separately)* |
|---|---:|---:|
| **Verified Pass Rate** | **50/50 (100%)** | **50/50 (100%)** |
| **Cost / Completed Task (Cached USD)** | **$0.02995** | **$0.02995** |
| **Cost / Completed Task (Uncached USD)** | **$0.03195** | **$0.03749** |
| Total Spend All Runs (Cached / Uncached) | $1.4973 / $1.5977 | $1.4976 / $1.8744 |
| Effective Input Tokens / Run (med, range) | 11,331 (6,742–36,644) | 12,563 (8,182–48,367) |
| Output Tokens / Run (med, range) | 292 (190–1,334) | 277 (191–1,652) |
| Turns / Run (med, range) | 2 (2–8) | 2 (2–10) |
| Wall Time / Run (med, range) | 4.37s (2.86s–13.16s) | 4.45s (2.76s–16.44s) |
| Peak Memory (Exact-PID Phys Footprint, `$0` Remeasure) | **101.87 MiB** (15.39–487.39 MiB, 2p) | 266.80 MiB (52.97–661.36 MiB, 2p) |

> **Warm-Arm Node Bridge Correction:** In the original paid run, `marrow-cold` (`2p`) and `blood-browser-mcp` (`2p`) already excluded Node shims, but `marrow-warm` (`3p`, `224.94 MiB`) inadvertently included `node swarm_mcp_bridge.mjs` (`~13 MiB`) because `findMcpChildPids` substring-matched the worktree path. `findMcpChildPids` is now fixed to match exact executable PIDs (`marrow`/`marrowd` only), and all 4 arms were remeasured deterministically over MCP with zero LLM calls ([`memory_remeasure_results.json`](./memory_remeasure_results.json), `2p` for both `marrow-cold` and `marrow-warm`). Note that Marrow's peak memory still spikes to `487–648 MiB` on `github.com`/`vite.dev` (higher than Blood Browser's `408–425 MiB` max).

## 3. Per-Site Breakdown

| Site Task | Marrow Cold *(Headline)* | Blood Browser (`v0.1.14`) | Chrome (`@playwright/mcp`) | Marrow Warm *(Shared Toolsmith + Flows, Reported Separately)* |
|---|---|---|---|---|
| `S01_wikipedia_wasm` | **5/5** · $0.0227 · 3t · 5.6s | **5/5** · $0.0168 · 4t · 5.7s | **5/5** · $0.0141 · 4t · 6.8s | **5/5** · $0.0227 · 3t · 6s |
| `S02_pypi_flask` | **5/5** · $0.0126 · 2t · 3.8s | **5/5** · $0.0254 · 3t · 5.1s | **5/5** · $0.0138 · 3t · 4.4s | **5/5** · $0.0129 · 2t · 4.3s |
| `S03_rubygems_sinatra` | **5/5** · $0.0142 · 2t · 3.3s | **5/5** · $0.0152 · 3t · 4.3s | **5/5** · $0.0299 · 3t · 3.5s | **5/5** · $0.0140 · 2t · 3.2s |
| `S04_lobsters_top` | **5/5** · $0.0271 · 2t · 3s | **5/5** · $0.0102 · 3t · 4.4s | **5/5** · $0.0097 · 3t · 4.8s | **5/5** · $0.0270 · 2t · 3s |
| `S05_vite_ssr_docs` | **5/5** · $0.0385 · 2t · 4s | **5/5** · $0.0087 · 3t · 4.8s | **5/5** · $0.0091 · 3t · 4.9s | **5/5** · $0.0385 · 2t · 4s |
| `S06_docsrs_tokio` | **5/5** · $0.0685 · 3t · 4.7s | **5/5** · $0.0202 · 5t · 5.8s | **5/5** · $0.0196 · 5t · 5.9s | **5/5** · $0.0329 · 3t · 4.8s |
| `S07_arxiv_attention` | **5/5** · $0.0217 · 2t · 3.8s | **5/5** · $0.0090 · 3t · 4.5s | **5/5** · $0.0117 · 3t · 3.8s | **5/5** · $0.0218 · 2t · 3.6s |
| `S08_github_curl` | **5/5** · $0.0316 · 2t · 4.5s | **5/5** · $0.0068 · 2t · 4.6s | **5/5** · $0.0073 · 2t · 4s | **5/5** · $0.0306 · 2t · 4.5s |
| `S09_w3c_webdriver` | **5/5** · $0.0245 · 7t · 10.4s | **5/5** · $0.0162 · 3t · 4s | **5/5** · $0.0107 · 3t · 5.7s | **5/5** · $0.0250 · 7t · 11.2s |
| `S10_ietf_rfc9110` | **5/5** · $0.0419 · 3t · 5.3s | **5/5** · $0.0120 · 3t · 5s | **5/5** · $0.0201 · 5t · 19s | **5/5** · $0.0696 · 4t · 7.2s |

## 4. Honest Failure Log

- Zero failed runs across all engines and sites.

## 5. Reproduce

```sh
node eval/agent-eval/run_live_sites_race.mjs --repeats 5 --model claude-sonnet-5-6
node eval/agent-eval/remeasure_memory_exact.mjs   # zero-API-cost exact-PID memory verification
```
