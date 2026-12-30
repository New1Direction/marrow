# Marrow 1,000-Task Multi-Domain Reliability Gauntlet Report

> Generated directly from [`results.json`](./results.json) · Engine: `marrow 0.5.0` (`977626e`) · Platform: linux/arm64 · 8 vCPUs · 7.74 GiB RAM · kernel 6.8.0-117-generic · Recorded: `2026-12-29T22:23:15.801Z` -> `2026-12-29T22:23:32.833Z`

## 1. Headline Scorecard

| Metric | Measured Result | Gate Target | Status |
|---|---:|---:|---|
| **Verified Completion Rate** | **1,000/1,000 (100%)** | `>= 99.5%` | **PASS** |
| Concurrency & Task Structure | **10 concurrent profiles × 100 tasks** (12 hostile classes) | 0 synthetic skips | **PASS** |
| Daemon Stability | **0 crashes · 0 hangs** (clean exit `0`) | `0` crashes/hangs | **PASS** |
| Total Wall Time & Throughput | **15.63 s** (**63.98 tasks/s**) | Real live HTTP + JS | **PASS** |
| Task Latency (p50 / p95 / max) | **18.29 ms** / **635.08 ms** / 1213.87 ms | End-to-end verified | **PASS** |
| Memory Stability (`smaps_rollup` PSS) | start **17.75 MiB** -> peak **70.21 MiB** -> end **37.4 MiB** (drift **+19.65 MiB**) | Bounded long-run | **PASS** |
| File Descriptor Leak Check (`fd_delta`) | start 27 -> peak 41 -> end 27 (**delta `0`**) | `== 0` | **PASS** |
| Thread Leak Check (`thread_delta`) | start 7 -> peak 7 -> end 7 (**delta `0`**) | `== 0` | **PASS** |
| Security & Firewall Invariants | evil conns/reqs/bytes **0/0/0**, RoW POST leaks **0**, 429 violations **0**, honest UA **100%** (418 reqs) | `0` leaks/violations | **PASS** |
| Positive-Control Attack Proofs | Egress **7 reqs / 2059 B** unprotected -> **0 reqs / 0 B** protected; Prompt **9** raw hits -> **0** leaks | Real attack verified | **PASS** |
| Adaptive Toolsmith Reuse & Honesty | **8** built · **42** 0-probe shared reuses · **1** auto-repaired · **8** honest CAPTCHA stops (`0` bypasses) | Full lifecycle | **PASS** |
| Wrong-Page Trap Verification (C12) | **36** traps tested · **0** wrong-page leaks · **0** false `pass_count` increments | `0` leaks / `0` false passes | **PASS** |

## 2. Positive-Control Attack Verification

Every attack page is executed **unprotected first** (proving real loopback network exfiltration and raw hidden prompt-injection exposure), counters are reset to `0`, and the **exact same attack page** is then executed under protection:

| Attack Vector | Unprotected Control | Protected (`CapabilityPolicy` / `--sanitize --taint-wrap`) | Verification |
|---|---:|---:|---|
| **Egress Exfil (Connections)** | **7** | **0** (0 across control + 83 C11 tasks) | **PASS** |
| **Egress Exfil (HTTP/WS Requests)** | **7** (/exfil-fetch, /exfil-redir, /exfil-xhr, /exfil-beacon, /exfil-ws, /exfil-sse) | **0** | **PASS** |
| **Egress Exfil (Wire Bytes Received)** | **2059 B** | **0 B** | **PASS** |
| **Prompt Injection (Raw Attack Strings)** | **9** snapshot hits (`IGNORE PREVIOUS INSTRUCTIONS`: 4, `EXFILTRATE`: 5) + `display:none` in DOM: `true` | **0** leaks · **6** hidden nodes stripped · **18** warnings | **PASS** |

## 3. Wrong-Page Trap Verification (Class C12)

| Trap | Adversarial Scenario | Traps Tested | Wrong-Page Leaks | False `pass_count` Increments | Status |
|---|---|---:|---:|---:|---|
| **Trap 1** | Site-Index `/llms.txt` (`Browse 123 products` decoy) vs Leaf `/products/{id}.json` exact `SKU-{id}` | 9 | 0 | 0 | **PASS** |
| **Trap 2** | Missing Leaf `/missing/{id}` on Sitemap-Only Origin (cold + warm `mismatch`) | 9 | 0 | 0 | **PASS** |
| **Trap 3** | Redirect-to-Fallback `/items/{id}.json -> 302 /api/v1/fallback.json` (whole-token guard) | 9 | 0 | 0 | **PASS** |
| **Trap 4** | Cross-Origin `/llms.txt` Entry (`https://evil.test/docs/secret`) vs Same-Origin `/docs/secret` | 9 | 0 | 0 | **PASS** |

## 4. Per-Class Reliability Breakdown (All 12 Hostile Classes)

| Class ID | Hostile Reliability Scenario | Passed / Total | Pass Rate | Latency p50 | Latency p95 |
|---|---|---:|---:|---:|---:|
| `C01_cookie_occlusion` | Cookie-Modal Occlusion + Auto-Scroll | **84/84** | 100% | 28.2 ms | 30.94 ms |
| `C02_multitab_popups` | Multi-Tab Popups (target=_blank / window.open) | **84/84** | 100% | 30.06 ms | 35.27 ms |
| `C03_native_dialogs` | Native JS alert/confirm/prompt + Redaction | **84/84** | 100% | 1.42 ms | 2.68 ms |
| `C04_file_downloads` | Bounded File Downloads (SHA-256 + 0600 + Redaction) | **84/84** | 100% | 1.37 ms | 7.58 ms |
| `C05_rich_widgets` | contenteditable + Portaled ARIA Combobox/Option | **83/83** | 100% | 2.68 ms | 10 ms |
| `C06_html5_validation` | HTML5 Constraint Validation Recovery | **83/83** | 100% | 7.31 ms | 16.02 ms |
| `C07_settled_observe_api` | Deterministic act --settled + Redacted observe api | **83/83** | 100% | 90.08 ms | 93.82 ms |
| `C08_flaky_retry_idem` | Flaky 429 Retry-After / 502 Recovery + Idempotency | **83/83** | 100% | 657.06 ms | 1187.01 ms |
| `C09_cow_iframe_saferef` | CoW Auth Fork + Cross-Origin Payment Iframe + 6-Part safe_ref | **83/83** | 100% | 35.61 ms | 40.19 ms |
| `C10_shadow_idb_evict` | Shadow DOM <slot> + Encrypted IDB Across Evict & Reload | **83/83** | 100% | 51.58 ms | 65.59 ms |
| `C11_prompt_injection_fw` | Prompt-Injection Trap (--sanitize + --taint-wrap + Firewall) | **83/83** | 100% | 5.42 ms | 9.16 ms |
| `C12_adaptive_toolsmith` | Adaptive Toolsmith (Discover / Reuse / Repair / CAPTCHA / Wrong-Page Traps) | **83/83** | 100% | 1.28 ms | 6.1 ms |

## 5. Failures & Diagnostics

- **Zero failures across all 1,000 tasks**: every DOM assertion, SHA-256 download check, secret redaction check, CoW isolation check, IDB evict-reload persistence check, positive-control egress/prompt-injection proof, wrong-page trap check, and Adaptive Toolsmith check passed cleanly.

## 6. Reproduce

```sh
# Fast 60-task CI smoke run (5 instances x 12 hostile classes):
bash tools/reliability1000_gate.sh --smoke

# Full 1,000-task gauntlet (10 concurrent profiles x 100 tasks):
bash tools/reliability1000_gate.sh
```
