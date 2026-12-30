# Real-Site 100-Agent Toolsmith Learning Curve ("Agent #100 vs. Agent #1")

> Generated directly from [`results.json`](./results.json) · Engine: `marrow 0.5.0 (a02ea7f)` · Honest UA: `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)` · Recorded: `2026-12-30T00:50:44.963Z` -> `2026-12-30T00:51:40.463Z`

## 1. Headline Learning Curve: Cold Baseline vs. Agent #1 vs. Agents #2..10 vs. Agent #50 vs. Agent #100

100 distinct isolated profiles (`agent-1`..`agent-100`) sharing ONE encrypted `marrowd` daemon (`OriginScheduler` polite rate-limiting: `5 req/s`, burst `8`, concurrency `4`) executing **6 live public-website queries per agent** across **6 real public origins** (`en.wikipedia.org`, `rubygems.org`, `hacker-news.firebaseio.com`, `lobste.rs`, `pypi.org`, `vite.dev`) with live leaf-path relevance verification.

| Cohort | Agents | Verified Ops Passed | Failures / Retries | Discovery Probes (Total / Per Agent) | Shared Tool Reuses | Agent Wall Mean / p50 (ms) | Per-Query p50 / p95 (ms) | Wrong-Page Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Cold Baseline (`--no-shared-tools`)** | 10 | **51/60 (85%)** | 9 / 0 | **116** (11.6/agent) | 0 | 2692.87 / 2661.83 ms | 311.98 / 1107.89 ms | **0** |
| **Warm Agent #1 (Cold Builder / Discoverer)** | 1 | **6/6 (100%)** | 0 / 0 | **7** (7/agent) | 2 | 1838.47 / 1838.47 ms | 299.4 / 452.62 ms | **0** |
| **Warm Agents #2..10 (Early Inheritors)** | 9 | **54/54 (100%)** | 0 / 0 | **0** (0/agent) | 54 | 634.29 / 410.18 ms | 67.9 / 251.5 ms | **0** |
| **Warm Agent #50 (Mid-Swarm Snapshot)** | 1 | **6/6 (100%)** | 0 / 0 | **0** (0/agent) | 6 | 354.6 / 354.6 ms | 55.88 / 110.7 ms | **0** |
| **Warm Agent #100 (End-of-Swarm Snapshot)** | 1 | **6/6 (100%)** | 0 / 0 | **0** (0/agent) | 6 | 350.46 / 350.46 ms | 58.54 / 106.86 ms | **0** |
| **All Warm Inheritors (Agents #2..100)** | 99 | **594/594 (100%)** | 0 / 0 | **0** (0/agent) | 594 | 374.66 / 346.48 ms | 57.77 / 146.03 ms | **0** |
| **Full 100-Agent Shared Swarm (Agents #1..100)** | 100 | **600/600 (100%)** | 0 / 0 | **7** (0.07/agent) | 596 | 389.3 / 347.21 ms | 57.81 / 150.38 ms | **0** |

## 2. Discovery Traffic Saved, Security, Isolation & Memory Invariants

| Metric | Measured Value | Status |
|---|---:|:---:|
| **Discovery Probes Saved Across 100 Agents** | Cold projected **1160** vs. Shared actual **7** (**-1153** probes, **-99.4%**) | **PASS** |
| **Agent #1 -> Inheritors (#2..100) Probe Drop** | **7 probes -> 0 probes/agent** | **PASS** |
| **Agent #1 -> Inheritors (#2..100) Wall Speedup** | **1838.47 ms -> 346.48 ms p50** (**5.31×** faster) | **PASS** |
| **Live Negative Wrong-Page Traps (`vite.dev/llms.txt`)** | **20/20** blocked (`ok: false, relevance: "mismatch"`), **0** false `pass_count` increments | **PASS** |
| **Cross-Profile Cookie Isolation** | **0** leaks across 100 isolated profiles (`p1` canary cookie never seen by `p2..p100` or Toolsmith) | **PASS** |
| **Encrypted Shared Vault (`vault.db`)** | Mode `0600` · **0** plaintext leaks on disk (`vault.db/-wal/-shm`) | **PASS** |
| **Live `SharedAssetCache` + `UnitCache` (Real Public Pages)** | Asset Cache: **40** hits / **51** misses (**43.96%** hit rate, `0` private leaks) · JS `UnitCache`: **50** hits | **PASS** |
| **`OriginScheduler` Polite Rate-Limiter** | Enabled (`5 req/s`, burst `8`) · Allowed **55** · Throttled bucket **2** · Observed HTTP 429 **0** | **PASS** |
| **Daemon Memory (Phys Footprint / RSS, 100 Profiles)** | Start **8.5 MiB** -> Swarm Peak **20.47 MiB** -> End **68.14 MiB** (Swarm Peak RSS **34.02 MiB**) | **PASS** |
| **Total 100-Agent Swarm Wall Time** | **25.58 s** (`0` daemon crashes) | **PASS** |

## 3. Per-Site Live Breakdown (All 6 Real Public Origins)

| Origin | Toolsmith Scope & Strategy | Cold Pass / Probes | Warm Swarm Pass / Probes | Warm Reuses | Warm p50 / p95 (ms) | Retries | Wrong-Page Leaks |
|---|---|---:|---:|---:|---:|---:|---:|
| `en.wikipedia.org` | `parameterized_path` / `json_api` | 10/10 (20p) | **100/100** (**2p**) | **99** | 71.64 / 143.87 ms | 0 | **0** |
| `rubygems.org` | `parameterized_path` / `json_api` | 10/10 (10p) | **100/100** (**1p**) | **99** | 16.61 / 26.94 ms | 0 | **0** |
| `hacker-news.firebaseio.com` | `parameterized_path` / `json_api` | 10/10 (10p) | **100/100** (**1p**) | **99** | 79.12 / 164.19 ms | 0 | **0** |
| `lobste.rs` | `exact_path` / `rss_atom` | 10/10 (10p) | **100/100** (**1p**) | **99** | 43.97 / 98.27 ms | 0 | **0** |
| `pypi.org` | `parameterized_path` / `json_api` | 1/10 (56p) | **100/100** (**0p**) | **100** | 36.47 / 72.28 ms | 0 | **0** |
| `vite.dev` | `site_index` / `llms_txt` | 10/10 (10p) | **100/100** (**0p**) | **100** | 60.01 / 149.44 ms | 0 | **0** |

## 4. Honest Failure & Retry Accounting

- **Zero failures and zero retries** across all 600 live public-website operations in the 100-agent shared swarm.
- Cold `--no-shared-tools` baseline recorded **9/60** failed operations (notably `pypi.org`, where cold unadapted discovery cannot synthesize the `/project/{slug} -> /pypi/{slug}/json` schema automatically while PyPI HTML returns a JS challenge to honest bots).

## 5. Reproduce

```sh
# Fast 10-agent real-site smoke run (writes to /tmp):
bash tools/toolsmith_100_experiment.sh --smoke

# Full 100-agent real-site learning curve experiment:
bash tools/toolsmith_100_experiment.sh
```
