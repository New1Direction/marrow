#!/usr/bin/env bash
# Marrow Enforceable Verification Gate CLI (Astra 6.3 Section 8).
#
# Subcommands:
#   tools/verify_gate.sh doctor [--base-dir DIR] [--t262 DIR] [--html5lib DIR] [--json]
#   tools/verify_gate.sh quick  --base REF --head REF [--dry-run] [--include-worktree]
#   tools/verify_gate.sh full   --base REF --head REF [--bundle DIR] [--base-dir DIR] [--t262 DIR] [--html5lib DIR] [--claim-opt METRIC]
#   tools/verify_gate.sh replay --case CASE_ID [--marrowd BIN] [--marrow BIN] [--chromium BIN] [--out FILE]
#   tools/verify_gate.sh audit  --bundle DIR [--expected-head SHA]
#
# Deterministic exit codes (PASS is the ONLY exit 0!):
#   0 = PASS
#   1 = FAIL (demonstrated violation)
#   2 = INCONCLUSIVE (inadequate evidence / noisy / uncalibrated)
#   3 = BLOCKED (missing prerequisite or unrecognized target)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_LOCK="${MARROW_BUILD_LOCK:-/tmp/marrow-build.lock}"
CHROMIUM_BIN="${CHROMIUM:-/usr/local/bin/chrome-headless-shell}"
LIGHTPANDA_BIN="${LIGHTPANDA:-/usr/local/bin/lightpanda}"

usage() {
  cat <<'EOF'
Usage:
  tools/verify_gate.sh doctor [--base-dir DIR] [--t262 DIR] [--html5lib DIR] [--json]
  tools/verify_gate.sh quick  --base REF [--head REF] [--dry-run] [--include-worktree]
  tools/verify_gate.sh full   --base REF [--head REF] [--bundle DIR] [--base-dir DIR] [--t262 DIR] [--html5lib DIR] [--claim-opt METRIC]
  tools/verify_gate.sh replay --case CASE_ID [--marrowd BIN] [--marrow BIN] [--chromium BIN] [--out FILE]
  tools/verify_gate.sh audit  --bundle DIR [--expected-head SHA]

Exit codes:
  0 = PASS | 1 = FAIL | 2 = INCONCLUSIVE | 3 = BLOCKED
EOF
}

cmd_doctor() {
  local base_dir=""
  local t262_dir="${TEST262_DIR:-}"
  local html5lib_dir="${HTML5LIB_DIR:-}"
  local as_json=0

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --base-dir) base_dir="$2"; shift 2 ;;
      --t262) t262_dir="$2"; shift 2 ;;
      --html5lib) html5lib_dir="$2"; shift 2 ;;
      --json) as_json=1; shift ;;
      -h|--help) usage; return 0 ;;
      *) echo "doctor: unknown option '$1'" >&2; return 2 ;;
    esac
  done

  if [[ -z "$base_dir" && -d "$ROOT/../verify-base" ]]; then
    base_dir="$(cd "$ROOT/../verify-base" && pwd)"
  fi
  if [[ -z "$t262_dir" ]]; then
    for cand in "$HOME/.marrow-verify/corpora/test262" "/tmp/t262"; do
      if [[ -d "$cand/test/language" ]]; then t262_dir="$cand"; break; fi
    done
  fi
  if [[ -z "$html5lib_dir" ]]; then
    for cand in "$HOME/.marrow-verify/corpora/html5lib-tests" "/tmp/html5lib-tests"; do
      if [[ -d "$cand/tree-construction" ]]; then html5lib_dir="$cand"; break; fi
    done
  fi

  node - "$ROOT" "$base_dir" "$t262_dir" "$html5lib_dir" "$CHROMIUM_BIN" "$LIGHTPANDA_BIN" "$as_json" <<'NODE'
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [repo, baseDir, t262Dir, html5libDir, chromiumBin, lightpandaBin, asJsonFlag] = process.argv.slice(2);
const asJson = asJsonFlag === '1';

const sha256File = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const run = (cmd, args) => {
  try { return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() }; }
  catch (e) { return { ok: false, out: (e.stdout || '').toString().trim(), err: (e.stderr || e.message || '').toString().trim() }; }
};
const which = name => {
  const r = run('which', [name]);
  return r.ok && r.out ? r.out.split('\n')[0] : null;
};

const checks = [];
const add = (id, required, ok, detail, recovery = null) => checks.push({ id, required, ok, detail, recovery });

const bloodPath = which('blood');
const bloodVer = bloodPath ? run('blood', ['--version']).out : '';
add('blood_0_0_25', true, Boolean(bloodPath && bloodVer.includes('0.0.25')),
  bloodPath ? `${bloodVer} (${bloodPath}, sha256=${sha256File(bloodPath).slice(0, 12)})` : 'blood not found in PATH',
  'Install pinned Blood 0.0.25 into /usr/local/bin/blood');

const lockTxt = fs.existsSync(path.join(repo, 'package.lock')) ? fs.readFileSync(path.join(repo, 'package.lock'), 'utf8') : '';
const pkgTxt = fs.existsSync(path.join(repo, 'package.blood')) ? fs.readFileSync(path.join(repo, 'package.blood'), 'utf8') : '';
const verifyPinned = pkgTxt.includes('test_deps:') && pkgTxt.includes('name: "verify"') && lockTxt.includes('test_only: true') && lockTxt.includes('refs/tags/v0.0.25');
add('pkg_verify_test_only', true, verifyPinned,
  verifyPinned ? 'official pkg/verify @ v0.0.25 pinned in test_deps (test_only: true)' : 'pkg/verify pin missing or not test_only',
  'Run blood pkg add --test verify with v0.0.25');

const nodePath = which('node');
add('node', true, Boolean(nodePath),
  nodePath ? `${process.version} (${nodePath})` : 'node not found',
  'Install Node.js >= 20');

const ccPath = which('cc');
add('c11_compiler', true, Boolean(ccPath),
  ccPath ? `${run('cc', ['--version']).out.split('\n')[0]} (${ccPath})` : 'cc not found',
  'Install gcc or clang');

const hasChromium = fs.existsSync(chromiumBin);
const crVer = hasChromium ? run(chromiumBin, ['--version']).out : '';
add('pinned_chromium', true, hasChromium,
  hasChromium ? `${crVer} (${chromiumBin}, sha256=${sha256File(chromiumBin).slice(0, 12)})` : `missing: ${chromiumBin}`,
  'Set CHROMIUM=/path/to/chrome-headless-shell');

const hasLp = fs.existsSync(lightpandaBin);
const lpVer = hasLp ? run(lightpandaBin, ['version']).out : '';
add('lightpanda', false, hasLp,
  hasLp ? `${lpVer} (${lightpandaBin}, sha256=${sha256File(lightpandaBin).slice(0, 12)})` : `not installed at ${lightpandaBin} (needed only for 3-engine compare_bench/compare_eval)`,
  'Install lightpanda 1.0.11 into /usr/local/bin/lightpanda');

const headSha = run('git', ['-C', repo, 'rev-parse', 'HEAD']).out;
const branch = run('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD']).out;
const dirty = run('git', ['-C', repo, 'status', '--porcelain']).out;
add('git_worktree', true, Boolean(headSha),
  `branch=${branch} head=${headSha.slice(0, 12)} dirty=${dirty ? dirty.split('\n').length : 0}`);

const baseOk = Boolean(baseDir && fs.existsSync(path.join(baseDir, '.git')));
const baseHead = baseOk ? run('git', ['-C', baseDir, 'rev-parse', 'HEAD']).out : '';
add('clean_baseline_worktree', false, baseOk,
  baseOk ? `${baseDir} @ ${baseHead.slice(0, 12)}` : 'no pre-existing sibling verify-base worktree (full mode will create a temporary detached baseline worktree)',
  'git worktree add --detach ../verify-base <BASE_SHA>');

const hasT262 = Boolean(t262Dir && fs.existsSync(path.join(t262Dir, 'test/language')));
const t262Sha = hasT262 ? run('git', ['-C', t262Dir, 'rev-parse', 'HEAD']).out : '';
add('test262_corpus', false, hasT262,
  hasT262 ? `${t262Dir} @ ${t262Sha.slice(0, 12)}` : 'not found (required for full gate Test262 shard audit)',
  'git clone --depth 1 https://github.com/tc39/test262.git <DIR> && git -C <DIR> fetch --depth 1 origin 3bdf15a6e251c469fea90cc613486b84272785a7 && git -C <DIR> checkout FETCH_HEAD');

const hasHtml5 = Boolean(html5libDir && fs.existsSync(path.join(html5libDir, 'tree-construction')));
const html5Sha = hasHtml5 ? run('git', ['-C', html5libDir, 'rev-parse', 'HEAD']).out : '';
add('html5lib_corpus', false, hasHtml5,
  hasHtml5 ? `${html5libDir} @ ${html5Sha.slice(0, 12)}` : 'not found (required for full gate html5lib 3,549/3,549 check)',
  'git clone --depth 1 https://github.com/html5lib/html5lib-tests.git <DIR> && git -C <DIR> fetch --depth 1 origin 9329e64 && git -C <DIR> checkout FETCH_HEAD');

const dfOut = run('df', ['-BG', repo]).out.split('\n').pop() || '';
add('host_resources', true, true,
  `${os.platform()} ${os.arch()} ${os.release()} | ${os.availableParallelism()} vCPU | ${(os.totalmem() / (1024 ** 3)).toFixed(2)} GiB RAM | df: ${dfOut}`);

const blocked = checks.some(c => c.required && !c.ok);
const report = {
  schemaVersion: 'marrow.verify.doctor.v1',
  verdict: blocked ? 'BLOCKED' : 'PASS',
  exitCode: blocked ? 3 : 0,
  checks,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`=== verify_gate.sh doctor (${report.verdict}) ===`);
  for (const c of checks) {
    const tag = c.ok ? 'OK  ' : (c.required ? 'MISS' : 'WARN');
    console.log(`[${tag}] ${c.id}: ${c.detail}`);
    if (!c.ok && c.recovery) console.log(`       recovery: ${c.recovery}`);
  }
}
process.exit(report.exitCode);
NODE
}

cmd_quick() {
  local base_ref="328b7fa"
  local head_ref="HEAD"
  local dry_run=0
  local include_wt=0

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --base) base_ref="$2"; shift 2 ;;
      --head) head_ref="$2"; shift 2 ;;
      --dry-run) dry_run=1; shift ;;
      --include-worktree) include_wt=1; shift ;;
      -h|--help) usage; return 0 ;;
      *) echo "quick: unknown option '$1'" >&2; return 2 ;;
    esac
  done

  local router_args=(--repo "$ROOT" --base "$base_ref" --head "$head_ref" --contract-map "$ROOT/tools/verify/contract_map.json")
  if [[ "$include_wt" -eq 1 ]]; then
    router_args+=(--include-worktree)
  fi

  local route_json
  set +e
  route_json="$(node "$ROOT/tools/verify/diff_router.mjs" "${router_args[@]}")"
  local router_rc=$?
  set -e

  echo "$route_json"

  if [[ "$router_rc" -ne 0 ]]; then
    echo "FAIL [quick]: uncovered production file(s) changed — add a reviewed contract in tools/verify/contract_map.json and run tools/verify_gate.sh full." >&2
    return 1
  fi

  local is_docs_only
  is_docs_only="$(printf '%s' "$route_json" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.isDocsOnly ? "1" : "0");')"
  local is_empty
  is_empty="$(printf '%s' "$route_json" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.isEmptyDiff ? "1" : "0");')"
  local run_oracle
  run_oracle="$(printf '%s' "$route_json" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.runOracleSelfTests ? "1" : "0");')"
  local run_embed
  run_embed="$(printf '%s' "$route_json" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.runEmbedDeterminismCheck ? "1" : "0");')"
  local run_c11
  run_c11="$(printf '%s' "$route_json" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.runStrictC11Check ? "1" : "0");')"

  if [[ "$dry_run" -eq 1 ]]; then
    echo "NOTE [quick --dry-run]: releaseAuthorized=false. Quick check can NEVER authorize release."
    return 0
  fi

  if [[ "$is_empty" -eq 1 ]]; then
    echo "PASS [quick]: empty diff between $base_ref and $head_ref (releaseAuthorized=false)."
    return 0
  fi

  if [[ "$is_docs_only" -eq 1 ]]; then
    echo "[quick] Docs-only change detected — running cheap hygiene & syntax checks only..."
    node - "$ROOT" <<'NODE'
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const root = process.argv[2];
const files = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const bad = [new RegExp('/' + 'Users/', 'i'), new RegExp('/' + 'home/', 'i'), /BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/];
for (const f of files) {
  const abs = `${root}/${f}`;
  if (!fs.existsSync(abs)) continue;
  const buf = fs.readFileSync(abs);
  if (buf.includes(0)) continue;
  const txt = buf.toString('utf8');
  for (const rx of bad) {
    if (rx.test(txt)) { console.error(`Hygiene violation in ${f}: ${rx}`); process.exit(1); }
  }
}
console.log(`ok   hygiene clean (${files.length} tracked files)`);
NODE
    echo "PASS [quick]: docs-only checks green (releaseAuthorized=false)."
    return 0
  fi

  if [[ "$run_oracle" -eq 1 ]]; then
    echo "[quick] Oracle/gate/lock change detected — running trusted verification self-tests..."
    node "$ROOT/tools/verify/observe.test.mjs"
    node "$ROOT/tools/verify/stats.test.mjs"
    node "$ROOT/tools/verify/diff_router.test.mjs"
    node "$ROOT/tools/verify/shrink.mjs" --self-test >/dev/null
    node "$ROOT/tools/verify/tamper_tests.mjs" >/dev/null
    echo "ok   oracle & gate self-tests (observer, stats, router, shrinker, 15/15 tamper)"
  fi

  if ! command -v blood >/dev/null 2>&1; then
    echo "BLOCKED [quick]: blood 0.0.25 not in PATH (needed for engine checks)." >&2
    return 3
  fi

  if [[ "$run_embed" -eq 1 ]]; then
    echo "[quick] Checking deterministic tools/embed.sh regeneration..."
    local before_hash after_hash
    before_hash="$(sha256sum "$ROOT"/dom/*.blood | sha256sum)"
    (cd "$ROOT" && sh tools/embed.sh >/dev/null)
    after_hash="$(sha256sum "$ROOT"/dom/*.blood | sha256sum)"
    if [[ "$before_hash" != "$after_hash" ]]; then
      echo "FAIL [quick]: tools/embed.sh changed generated dom/*.blood files — regenerate and commit!" >&2
      return 1
    fi
    echo "ok   tools/embed.sh deterministic"
  fi

  if [[ "$run_c11" -eq 1 ]]; then
    echo "[quick] Running strict C11 checks..."
    local tmp_o
    tmp_o="$(mktemp /tmp/vg_quick_c11_XXXXXX.o)"
    trap 'rm -f "$tmp_o"' RETURN
    for cf in native/shim.c native/net.c native/heavy.c; do
      cc -std=c11 -Wall -Wextra -Werror -O2 "-I$ROOT/native" "-I$ROOT/native/vendor/include" -c "$ROOT/$cf" -o "$tmp_o"
    done
    cc -std=c11 -Wall -Wextra -Werror -pedantic -O2 "-I$ROOT/native" "-I$ROOT/native/vendor/include" -c "$ROOT/native/wasm.c" -o "$tmp_o"
    rm -f "$tmp_o"
    echo "ok   strict C11 (-Wall -Wextra -Werror + -pedantic wasm.c)"
  fi

  echo "[quick] Running blood check & affected release build (BLOOD_CPU=generic)..."
  flock "$BUILD_LOCK" bash -lc "cd \"$ROOT\" && blood check && BLOOD_CPU=generic sh tools/build.sh"

  # Run affected Blood pkg/verify suites
  local blood_lines
  blood_lines="$(printf '%s' "$route_json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0,"utf8"));
    for (const s of d.plan.bloodVerifySuites || []) console.log(s.target + "\t" + s.filter);
  ')"
  while IFS=$'\t' read -r tgt flt; do
    [[ -z "$tgt" ]] && continue
    echo "[quick] BLOOD_NO_VERDICT_CACHE=1 blood test $tgt -k \"$flt\"..."
    flock "$BUILD_LOCK" bash -lc "cd \"$ROOT\" && BLOOD_NO_VERDICT_CACHE=1 blood test \"$tgt\" -k \"$flt\""
  done <<< "$blood_lines"

  # Run affected live Chromium parity suites (if Chromium available, else BLOCKED!)
  local parity_lines
  parity_lines="$(printf '%s' "$route_json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0,"utf8"));
    for (const s of d.plan.chromiumParitySuites || []) console.log(s);
  ')"
  if [[ -n "$parity_lines" ]]; then
    if [[ ! -x "$CHROMIUM_BIN" ]]; then
      echo "BLOCKED [quick]: pinned Chromium not found at $CHROMIUM_BIN" >&2
      return 3
    fi
    while IFS= read -r ps; do
      [[ -z "$ps" ]] && continue
      echo "[quick] Live Chromium parity: $ps..."
      case "$ps" in
        *dom_moves_parity.mjs)
          (cd "$ROOT" && node "$ps" --candidate-marrowd "$ROOT/build/marrowd" --chromium "$CHROMIUM_BIN")
          ;;
        *state_isolation_parity.mjs|*extra_paths_parity.mjs)
          (cd "$ROOT" && node "$ps" --marrow "$ROOT/build/marrow" --marrowd "$ROOT/build/marrowd" --chromium "$CHROMIUM_BIN")
          ;;
        *)
          (cd "$ROOT" && node "$ps" --marrowd "$ROOT/build/marrowd" --chromium "$CHROMIUM_BIN")
          ;;
      esac
    done <<< "$parity_lines"
  fi

  local extra_lines
  extra_lines="$(printf '%s' "$route_json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0,"utf8"));
    for (const s of d.plan.extraChecks || []) console.log(s);
  ')"
  while IFS= read -r ec; do
    [[ -z "$ec" ]] && continue
    echo "[quick] Extra check: $ec..."
    flock "$BUILD_LOCK" bash "$ROOT/$ec"
  done <<< "$extra_lines"

  echo "PASS [quick]: affected suites passed (releaseAuthorized=false; run tools/verify_gate.sh full for merge/release decision)."
  return 0
}

cmd_full() {
  if ! command -v blood >/dev/null 2>&1; then
    echo "BLOCKED [full]: blood 0.0.25 not in PATH" >&2
    return 3
  fi
  if [[ ! -x "$CHROMIUM_BIN" ]]; then
    echo "BLOCKED [full]: pinned Chromium not found at $CHROMIUM_BIN" >&2
    return 3
  fi
  exec node "$ROOT/tools/verify/full_runner.mjs" --repo "$ROOT" --lock "$BUILD_LOCK" --chromium "$CHROMIUM_BIN" --lightpanda "$LIGHTPANDA_BIN" "$@"
}

cmd_replay() {
  exec node "$ROOT/tools/verify/replay_case.mjs" "$@"
}

cmd_audit() {
  exec node "$ROOT/tools/verify/audit_bundle.mjs" "$@"
}

if [[ $# -lt 1 ]]; then
  usage >&2
  exit 2
fi

SUBCMD="$1"
shift
case "$SUBCMD" in
  doctor) cmd_doctor "$@" ;;
  quick)  cmd_quick "$@" ;;
  full)   cmd_full "$@" ;;
  replay) cmd_replay "$@" ;;
  audit)  cmd_audit "$@" ;;
  -h|--help) usage ;;
  *) echo "Unknown subcommand: $SUBCMD" >&2; usage >&2; exit 2 ;;
esac
