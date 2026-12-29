# Marrow Verification Gate & Chromium Conformance

Marrow ships an enforceable local verification gate (`tools/verify_gate.sh`) combining Blood `pkg/verify` formal proofs, live Tier-2 vs pinned Headless Chromium differential parity, 10-mutant + 1-control mutation testing, 15-condition bundle tamper resistance, full 42-gate accounting, and controlled paired A/A + A/B release performance testing.

## Exit Codes

Every `tools/verify_gate.sh` subcommand uses deterministic exit codes. **`0` (`PASS`) is the only successful full exit.**

| Exit | Verdict | Meaning |
|---:|---|---|
| `0` | `PASS` | Every required proof, parity check, mutant kill, existing gate, and statistical bound passed. |
| `1` | `FAIL` | Demonstrated violation (test failure, Chromium parity mismatch, survived mutant, confirmed perf regression, failed primary win claim, uncovered production change, or tampered bundle). |
| `2` | `INCONCLUSIVE` | Inadequate evidence (noisy A/A exceeding resolution ceiling, upper 95% confidence limit outside locked bound, missing counter, or usage error). |
| `3` | `BLOCKED` | Missing prerequisite (absent Blood `0.0.25`, pinned Chromium, Test262/html5lib corpus, or unknown case ID). |

## CLI Reference & Examples

### 1. `doctor` — Environment & Toolchain Readiness

```sh
tools/verify_gate.sh doctor
tools/verify_gate.sh doctor --base-dir ../verify-base --t262 /tmp/t262 --html5lib /tmp/html5lib-tests --json
```

Verifies pinned Blood `0.0.25`, test-only `pkg/verify` lock entry (`test_only: true`), Node.js, C11 compiler, pinned Chromium, Lightpanda, worktree cleanliness, disk space, and corpora availability, printing exact recovery commands for anything missing.

### 2. `quick` — Fast Diff-Routed Development Loop

```sh
tools/verify_gate.sh quick --base 328b7fa --head HEAD
tools/verify_gate.sh quick --base 328b7fa --head HEAD --dry-run
```

Computes the full merge-base diff (`git diff --name-status -M`), including renames (checking both old and new paths), deletions, generator inputs (`dom/*.js`, `tools/gen/**`), native C sources, `package.blood`/`package.lock`, and oracle/gate edits via [`tools/verify/contract_map.json`](../tools/verify/contract_map.json):

- Docs-only edits stay cheap (excluding executable `docs/install.sh`).
- Oracle/gate/budget edits force trusted self-tests (`observe.test.mjs`, `stats.test.mjs`, `diff_router.test.mjs`, `shrink.mjs --self-test`, `tamper_tests.mjs`) and full validation.
- Unknown production paths route to `full` validation and **fail closed** until mapped to an executable verification contract.
- `quick` **never authorizes a release** (`releaseAuthorized: false`).

### 3. `full` — Enforceable Merge & Release Decision

```sh
tools/verify_gate.sh full \
  --base 328b7fa \
  --head HEAD \
  --base-dir ../verify-base \
  --t262 /tmp/t262 \
  --html5lib /tmp/html5lib-tests \
  --bundle /tmp/marrow-verify-bundle
```

For an optimization claim, predeclare a single primary win metric with `--claim-opt` (e.g. `--claim-opt react_50_cdp.throughput_per_s`). The full gate:

1. Builds clean baseline and candidate separately (`BLOOD_CPU=generic`), verifies strict C11 (`-Wall -Wextra -Werror` + `-pedantic` on `native/wasm.c`), checks clean-vs-incremental reproducibility, and runs `tools/verify/binary_audit.mjs` (verifying zero verifier/trace/counter leakage into release binaries).
2. Runs `BLOOD_NO_VERDICT_CACHE=1 blood test` (all formal `pkg/verify` proofs) and `tools/verify/rat_stack_check.sh`.
3. Runs all 5-family live Tier-2 vs pinned Chromium parity suites plus the 49-state / 1,470-pair DOM moves pilot (auto-escalation and Tier 3 disabled; single-PID native Tier-2 verified).
4. Runs the 10-mutant + 1-control mutation harness (`tools/verify/run_mutants.mjs`) and 15-condition tamper self-test (`tools/verify/tamper_tests.mjs`).
5. Accounts for all existing repository gates including `LIMIT_MB=260 tools/scale_gate.sh` (checking both `peak_rss_mb` and `sampled_peak_rss_mb` against `260`), `tools/budget_gate.sh`, per-shard tested Test262 Core (`34,250` exact tested denominator with `3,665` unsupported skipped via `tools/verify/t262_audit.mjs`), `build/htmltests` (`3,549/3,549`), 40-task offline eval, 15-workflow `compare_eval.sh`, and 4-round `compare_bench.sh`.
6. Executes controlled paired A/A calibration (`12` balanced pairs) and fresh A/B validation (`24` balanced pairs) via `tools/verify/ab_bench.mjs` with locked resolution bounds (`1%` throughput/PSS, `2%` p50/p95/CPU, `3%` p99/startup).
7. Emits raw logs, `bundle.json`, and `REPORT.md` outside the git tree and delegates its final exit code strictly to `audit`.

### 4. `replay` — Deterministic Standalone Case Replay

```sh
tools/verify_gate.sh replay --case s01_a00
tools/verify_gate.sh replay --case pqa_probe
tools/verify_gate.sh replay --case ic_05_getter_counted_side_effects_never_double_invoked
tools/verify_gate.sh replay --case path/to/witness.repro.json
```

Replays any recorded DOM moves case (`s00_a00`–`s48_a29`, `mh_01_*`–`mh_08_*`, `pqa_probe`), Family 1–5 case ID (`ic_*`, `dom2_*`, `ev3_*`, `st4_*`, `ep5_*`), shrunk `.repro.json` witness, or Blood `bt1_*` token against live Tier-2 Marrow and pinned Chromium.

### 5. `audit` — Independent Bundle Verdict Recomputation

```sh
tools/verify_gate.sh audit --bundle /tmp/marrow-verify-bundle --expected-head "$(git rev-parse HEAD)"
```

Recomputes `PASS` / `FAIL` / `INCONCLUSIVE` / `BLOCKED` strictly from raw bundle evidence, checking artifact SHA-256 hashes, binary identities, seed freeze, single-PID Tier-2 proof, exhaustive graph completeness, parity case sets, Test262 shard completeness, Rat Stack virtual-time guard, mutation ledger, existing gates, and statistical confidence limits.

## CI Integration & Owner-Required Remote Branch Protections

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs three unprivileged jobs (`permissions: { contents: read }`, zero secrets, zero publishing) on `ubuntu-latest`: `validate` (installer, hygiene, expanded Markdown links, shellcheck, C11 `wasm.c -pedantic`, connectors/SDKs), `engine-regression` (SHA-256-pinned Blood `0.0.25`, cached BoringSSL, strict C11 across `native/*.c`, `blood check`, `tools/build.sh`, `BLOOD_NO_VERDICT_CACHE=1 blood test`, and 15 core loopback browser engine regression gates), and `verify-pr` (verification script syntax, contract map integrity, deterministic self-tests including 15/15 `tamper`, and PR diff-to-contract coverage).

**Important enforcement boundary:** local workflow edits alone do **not** enforce remote repository protections, and a self-authored JSON file can never authorize a release. To make the full decision enforceable remotely on GitHub, a repository owner must manually configure:

1. **Branch protection / ruleset on `main`**:
   - Require pull requests with at least one approving review before merging; dismiss stale approvals on new commits.
   - Require status checks to pass before merging: `validate`, `engine-regression`, `verify-pr`, and (once attached) a trusted dedicated Linux ARM64 self-hosted full-gate runner running `tools/verify_gate.sh full` on isolated ephemeral VMs.
   - Require branches to be up to date with `main` before merging; disable force pushes and branch deletions; enforce rules for administrators.
2. **Release tag protection (`v*`)**:
   - Restrict tag creation/push matching `v*` to release maintainers or a trusted merge queue after a trusted `verify_gate.sh full` run passes for the exact target commit SHA and architecture.
3. **Privileged runner isolation**:
   - Keep untrusted PR code strictly off privileged or secret-bearing runners (`contents: read` only on PR workflows; never expose publish tokens or signing keys to `pull_request` / `pull_request_target`).
