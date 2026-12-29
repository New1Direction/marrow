# Marrow 1,000-Task Multi-Domain Reliability Gauntlet Report

> Generated directly from [`results.json`](./results.json) · Engine: `marrow 0.5.0` (`7cc7745`) · Platform: linux/arm64 · 8 vCPUs · 7.74 GiB RAM · kernel 6.8.0-117-generic · Recorded: `2026-12-29T20:07:24.579Z` -> `2026-12-29T20:07:41.002Z`

## 1. Headline Scorecard

| Metric | Measured Result | Gate Target | Status |
|---|---:|---:|---|
| **Verified Completion Rate** | **1,000/1,000 (100%)** | `>= 99.5%` | **PASS** |
| Concurrency & Task Structure | **10 concurrent profiles × 100 tasks** (12 hostile classes) | 0 synthetic skips | **PASS** |
| Daemon Stability | **0 crashes · 0 hangs** (clean exit `0`) | `0` crashes/hangs | **PASS** |
| Total Wall Time & Throughput | **15.64 s** (**63.93 tasks/s**) | Real live HTTP + JS | **PASS** |
| Task Latency (p50 / p95 / max) | **15.72 ms** / **650.24 ms** / 1208.7 ms | End-to-end verified | **PASS** |
| Memory Stability (`smaps_rollup` PSS) | start **17.52 MiB** -> peak **72.44 MiB** -> end **39.04 MiB** (drift **+21.52 MiB**) | Bounded long-run | **PASS** |
| File Descriptor Leak Check (`fd_delta`) | start 27 -> peak 42 -> end 27 (**delta `0`**) | `== 0` | **PASS** |
| Thread Leak Check (`thread_delta`) | start 7 -> peak 7 -> end 7 (**delta `0`**) | `== 0` | **PASS** |
| Security & Firewall Invariants | evil conns/bytes **0/0**, RoW POST leaks **0**, 429 violations **0**, honest UA **100%** (189 reqs) | `0` leaks/violations | **PASS** |
| Adaptive Toolsmith Reuse & Honesty | **4** built · **63** 0-probe shared reuses · **1** auto-repaired · **15** honest CAPTCHA stops (`0` bypasses) | Full lifecycle | **PASS** |

## 2. Per-Class Reliability Breakdown (All 12 Hostile Classes)

| Class ID | Hostile Reliability Scenario | Passed / Total | Pass Rate | Latency p50 | Latency p95 |
|---|---|---:|---:|---:|---:|
| `C01_cookie_occlusion` | Cookie-Modal Occlusion + Auto-Scroll | **84/84** | 100% | 29.31 ms | 31.95 ms |
| `C02_multitab_popups` | Multi-Tab Popups (target=_blank / window.open) | **84/84** | 100% | 30.3 ms | 34.42 ms |
| `C03_native_dialogs` | Native JS alert/confirm/prompt + Redaction | **84/84** | 100% | 1.65 ms | 3.21 ms |
| `C04_file_downloads` | Bounded File Downloads (SHA-256 + 0600 + Redaction) | **84/84** | 100% | 1.26 ms | 2.41 ms |
| `C05_rich_widgets` | contenteditable + Portaled ARIA Combobox/Option | **83/83** | 100% | 2.86 ms | 5.1 ms |
| `C06_html5_validation` | HTML5 Constraint Validation Recovery | **83/83** | 100% | 7.23 ms | 14.7 ms |
| `C07_settled_observe_api` | Deterministic act --settled + Redacted observe api | **83/83** | 100% | 91.35 ms | 98.37 ms |
| `C08_flaky_retry_idem` | Flaky 429 Retry-After / 502 Recovery + Idempotency | **83/83** | 100% | 660.81 ms | 1189.93 ms |
| `C09_cow_iframe_saferef` | CoW Auth Fork + Cross-Origin Payment Iframe + 6-Part safe_ref | **83/83** | 100% | 35.72 ms | 39.79 ms |
| `C10_shadow_idb_evict` | Shadow DOM <slot> + Encrypted IDB Across Evict & Reload | **83/83** | 100% | 49.86 ms | 64.26 ms |
| `C11_prompt_injection_fw` | Prompt-Injection Trap (--sanitize + --taint-wrap + Firewall) | **83/83** | 100% | 1.91 ms | 4.76 ms |
| `C12_adaptive_toolsmith` | Adaptive Toolsmith (Discover / 0-Probe Reuse / Auto-Repair / CAPTCHA) | **83/83** | 100% | 0.46 ms | 1.49 ms |

## 3. Failures & Diagnostics

- **Zero failures across all 1,000 tasks**: every DOM assertion, SHA-256 download check, secret redaction check, CoW isolation check, IDB evict-reload persistence check, egress firewall 0-byte check, and Adaptive Toolsmith check passed cleanly.

## 4. Reproduce

```sh
# Fast 60-task CI smoke run (5 instances x 12 hostile classes):
bash tools/reliability1000_gate.sh --smoke

# Full 1,000-task gauntlet (10 concurrent profiles x 100 tasks):
bash tools/reliability1000_gate.sh
```
