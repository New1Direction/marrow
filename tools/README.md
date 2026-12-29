# Marrow `tools/` Guide

Build scripts, code generators, formal Chromium conformance harnesses, end-to-end verification gates, and reproducible benchmark runners.

## 1. Build, Codegen & Release

| Script / Dir | Purpose |
|---|---|
| `tools/vendor_boringssl.sh [DEST]` | Builds pinned BoringSSL (`libssl.a`, `libcrypto.a`) into `native/vendor` (Linux & macOS Apple Silicon). |
| `tools/build.sh` | Compiles `build/marrow`, `build/marrowd`, and helper test/gate binaries via `blood build`. |
| `tools/embed.sh` | Regenerates `dom/{prelude,intl,extras,idb,platform}.blood` from `dom/*.js` (run after any `dom/*.js` edit). |
| `tools/gen/` | Spec inputs and code generator for `js/lib_*.blood` and `dom/bridge.blood`. |
| `tools/release.sh [--check]` | Packages stripped release tarballs (`linux-x86_64`, `linux-arm64`, `darwin-arm64`), `SHA256SUMS`, `@marrow/sdk`, `@marrow/connectors`, and `marrow-browser` sdist. |

## 2. Enforceable Verification & Chromium Conformance (`tools/verify/`)

See [`docs/verification.md`](../docs/verification.md) for exit codes and release-gating semantics.

| Path | Purpose |
|---|---|
| `tools/verify_gate.sh` | Top-level verifier CLI: `doctor`, `quick` (diff-routed), `full` (enforceable release decision), `replay`, and `audit`. |
| `tools/verify/contract_map.json` | Reviewed path/symbol ledger mapping every source file to `pkg/verify` suites, Chromium parity scripts, and gates. |
| `tools/verify/base_discrepancies.json` | Audited baseline discrepancy inventory for live Tier-2 vs pinned Chromium parity. |
| `tools/verify/*_parity.mjs` | Live Tier-2 vs pinned Headless Chromium differential parity harnesses across all 5 contract families + 1,470-pair DOM moves. |
| `tools/verify/run_mutants.mjs` & `tamper_tests.mjs` | 10-mutant + 1-control mutation suite and 15-condition bundle tamper self-tests. |
| `tools/verify/binary_audit.mjs` & `ab_bench.mjs` | Audits release binaries for zero verifier leakage and runs paired A/A + A/B statistical benchmarks. |

## 3. End-to-End Verification Gates (`tools/*_gate.sh` & `tools/judge/`)

All 58 gates and their verified results are indexed by subsystem in [`docs/gates.md`](../docs/gates.md).

- **JS / Spec / Open-Web:** `t262.sh`, `t262_core.sh`, `t262max_gate.sh`, `vmopt_gate.sh`, `jsengine_gate.sh`, `esm_gate.sh`, `wasm_gate.sh`, `dom_gate.sh`, `webapi_gate.sh`, `gauntlet_gate.sh`, `webcompat_gate.sh`, `openweb_gate.sh`, `hydration_gate.sh`, `customelem_gate.sh`, `sitezero_gate.sh`, `webfit250_gate.sh`, `platform_gate.sh`, `visual_gate.sh`.
- **Network / Vault / Swarm Scale:** `net_gate.sh`, `heapnet_gate.sh`, `cowcache_gate.sh`, `swarmops_gate.sh`, `cluster_gate.sh`, `scale_gate.sh`, `marathon_gate.sh`, `swarm_capacity_gate.sh`, `budget_gate.sh`.
- **Control Plane / Actionability / Toolsmith / Connectors / SDKs:** `control_gate.sh`, `actionable_gate.sh`, `toolsmith_gate.sh`, `reliability1000_gate.sh`, `effects_gate.sh`, `jsonl_gate.sh`, `checkpoint_gate.sh`, `agentops_gate.sh`, `quiesce_gate.sh`, `tracehub_gate.sh`, `cdp_gate.sh`, `connectors_gate.sh`, `sdk_gate.sh`, `onboarding_gate.sh`.
- **Security / Tier 3 / Platforms:** `guardian_gate.sh`, `firewall_gate.sh`, `tier3_gate.sh`, `escalate_gate.sh`, `t3parity_gate.sh`, `authmint_gate.sh`, `darwin_gate.sh`, `distro_gate.sh`, `ecosystem_gate.sh`.
- **`tools/judge/`:** Local loopback HTTP/WS/SSE/CDP fixture servers and assertion drivers invoked by the `*_gate.sh` scripts.

## 4. Benchmarks, Agent Evals & Open-Web Audit

See [`docs/benchmarks.md`](../docs/benchmarks.md) for measured results and methodology.

| Script | Purpose |
|---|---|
| `tools/compare_bench.sh` | Reproducible 4-round Linux ARM64 head-to-head benchmark (`bench/compare/RESULTS.md`). |
| `tools/m4_bench.sh` | Native Apple M4 (`darwin/arm64`) head-to-head & 15-task benchmark (`bench/compare/M4_AIR_RESULTS.md`). |
| `tools/compare_eval.sh` | Protocol-matched 15-task WebArena CDP-vs-CDP & MCP-vs-MCP benchmark (`eval/agent-eval/COMPARE_REPORT.md`). |
| `tools/agent_eval.sh` | Real autonomous `claude-sonnet-5-6` 15-task MCP benchmark (`eval/agent-eval/AGENT_EVAL_REPORT.md`). |
| `tools/reliability_llm_eval.sh` | Real autonomous `claude-sonnet-5-6` 30-task SPA & live-web reliability eval (`eval/agent-eval/RELIABILITY_EVAL_REPORT.md`). |
| `tools/reliability1000_gate.sh` | 1,000-task multi-domain hostile reliability gauntlet (`--smoke` runs 60 tasks fast; `eval/reliability-1000/RELIABILITY_1000_REPORT.md`). |
| `tools/eval_bundle.sh` | `--verify-offline` (zero-network CI check of all 40 `.marrowtrace` files) or `--run` (full live regeneration of `eval/agent-eval/EVAL_REPORT.md`). |
| `tools/web_audit.mjs` | Live honest-UA (`Marrow/0.1`) public-web compatibility audit (`docs/web_audit.md`). |
