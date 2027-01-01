#!/usr/bin/env bash
# One-command reproducible verification workflow for Marrow's ecosystem & conformance gates:
#   1. Four standalone pure-Blood libraries (standalone tests, external consumers, zero-FFI purity)
#   2. Pinned Bloodwright integration (build, native identity smoke test with Chromium poisoned,
#      baseline & optional extended conformance — tracked on its OWN separate scoreboard)
#   3. Official Microsoft Playwright conformance (Tier 2 native, authoritative compatibility scoreboard)
#   4. Optional differential comparison against Chromium and Blood Browser
#   5. Machine-readable JSON + human-readable Markdown report (fails closed on 0 executed tests
#      or any silent Chromium fallback)
#
# Usage:
#   tools/verify/run_ecosystem_conformance.sh [options]
#
# Options:
#   --marrowd PATH             Path to native marrowd binary (default: ./build/marrowd)
#   --bloodwright-dir PATH     Path to Bloodwright checkout (default: clone pinned rev into out-dir)
#   --blood-bin PATH           Blood compiler for Marrow libraries (default: blood)
#   --bw-blood-bin PATH        Blood compiler for Bloodwright (default: same as --blood-bin)
#   --out-dir PATH             Output directory for JSON + Markdown report (default: build/verify/ecosystem)
#   --skip-libs                Skip the 4-library standalone/consumer/purity suite
#   --skip-bloodwright         Skip Bloodwright checks
#   --skip-playwright          Skip Official Microsoft Playwright suite
#   --bw-extended              Also run `./pw conformance --browser marrow --extended`
#   --pw-suite SUITE           Official Playwright suite: page | library | all | regression (default: regression)
#   --pw-reuse-chrome JSON     Reuse pinned Chrome control JSON for Official Playwright run
#   --compare-chromium         Also run Bloodwright baseline against Chromium
#   --compare-blood-browser    Also run Bloodwright baseline against Blood Browser
#   --workers N                Playwright worker count (default: 4)
#   --timeout SEC              Per-test timeout seconds (default: 30)
#   -h, --help                 Show this help
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BLOODWRIGHT_REPO="https://github.com/Thimorrow/bloodwright.git"
BLOODWRIGHT_REV="989301e4a16a2a4d886c6492b03297f381061e29"
BLOODWRIGHT_PATCH="$ROOT/tools/verify/patches/bloodwright-marrow-backend.patch"

MARROWD_BIN="$ROOT/build/marrowd"
BLOODWRIGHT_DIR=""
BLOOD_BIN="${BLOOD:-blood}"
BW_BLOOD_BIN=""
OUT_DIR="$ROOT/build/verify/ecosystem"
RUN_LIBS=1
RUN_BW=1
RUN_PW=1
BW_EXTENDED=0
PW_SUITE="regression"
PW_REUSE_CHROME=""
COMPARE_CHROMIUM=0
COMPARE_BLOOD_BROWSER=0
WORKERS=4
TIMEOUT_SEC=30

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --marrowd) MARROWD_BIN="$2"; shift 2 ;;
    --bloodwright-dir) BLOODWRIGHT_DIR="$2"; shift 2 ;;
    --blood-bin) BLOOD_BIN="$2"; shift 2 ;;
    --bw-blood-bin) BW_BLOOD_BIN="$2"; shift 2 ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --skip-libs) RUN_LIBS=0; shift ;;
    --skip-bloodwright) RUN_BW=0; shift ;;
    --skip-playwright) RUN_PW=0; shift ;;
    --bw-extended) BW_EXTENDED=1; shift ;;
    --pw-suite) PW_SUITE="$2"; shift 2 ;;
    --pw-reuse-chrome) PW_REUSE_CHROME="$2"; shift 2 ;;
    --compare-chromium) COMPARE_CHROMIUM=1; shift ;;
    --compare-blood-browser) COMPARE_BLOOD_BROWSER=1; shift ;;
    --workers) WORKERS="$2"; shift 2 ;;
    --timeout) TIMEOUT_SEC="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "run_ecosystem_conformance.sh: unknown option '$1'" >&2; usage; exit 2 ;;
  esac
done

if [[ -z "$BW_BLOOD_BIN" ]]; then
  BW_BLOOD_BIN="$BLOOD_BIN"
fi

mkdir -p "$OUT_DIR"
MARROWD_ABS="$(cd "$(dirname "$MARROWD_BIN")" && pwd)/$(basename "$MARROWD_BIN")"
if [[ ! -x "$MARROWD_ABS" ]]; then
  echo "FAIL: marrowd binary not found or not executable: $MARROWD_ABS" >&2
  exit 2
fi

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    sha256sum "$1" | awk '{print $1}'
  fi
}

MARROW_GIT_SHA="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
MARROWD_SHA256="$(sha256_file "$MARROWD_ABS")"
BLOOD_VER="$("$BLOOD_BIN" --version 2>&1 | head -n 1 || echo unknown)"
NODE_VER="$(node --version 2>&1 || echo unknown)"
STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

LIBS_STATUS="skipped"
BW_SMOKE_STATUS="skipped"
BW_BASELINE_STATUS="skipped"
BW_EXTENDED_STATUS="skipped"
PW_STATUS="skipped"
PW_JSON_PATH=""
BW_BASELINE_LOG="$OUT_DIR/bloodwright_baseline.log"
BW_EXTENDED_LOG="$OUT_DIR/bloodwright_extended.log"
BW_SMOKE_LOG="$OUT_DIR/bloodwright_smoke.log"

echo "=== Marrow Ecosystem & Conformance Verification ==="
echo "timestamp:      $STAMP"
echo "marrow commit:  $MARROW_GIT_SHA"
echo "marrowd:        $MARROWD_ABS ($MARROWD_SHA256)"
echo "blood:          $BLOOD_VER"
echo "node:           $NODE_VER"
echo "out-dir:        $OUT_DIR"

# ---------------------------------------------------------------------------
# 1. Four standalone pure-Blood libraries (standalone + external consumers + purity)
# ---------------------------------------------------------------------------
if [[ "$RUN_LIBS" -eq 1 ]]; then
  echo ""
  echo "=== [1/3] Four Standalone Pure-Blood Libraries ==="
  BLOOD="$BLOOD_BIN" bash "$ROOT/tools/verify/run_four_libs.sh" --suite standalone --out-dir "$OUT_DIR/four-libs"
  BLOOD="$BLOOD_BIN" bash "$ROOT/tools/verify/run_four_libs.sh" --suite consumers --out-dir "$OUT_DIR/four-libs"
  BLOOD="$BLOOD_BIN" bash "$ROOT/tools/verify/run_four_libs.sh" --suite purity --out-dir "$OUT_DIR/four-libs"
  LIBS_STATUS="passed"
fi

# ---------------------------------------------------------------------------
# 2. Pinned Bloodwright integration (SEPARATE scoreboard; Chromium poisoned)
# ---------------------------------------------------------------------------
if [[ "$RUN_BW" -eq 1 ]]; then
  echo ""
  echo "=== [2/3] Bloodwright Optional Backend (Chromium Poisoned; Separate Scoreboard) ==="
  if [[ -z "$BLOODWRIGHT_DIR" ]]; then
    BLOODWRIGHT_DIR="$OUT_DIR/bloodwright-src"
    if [[ ! -d "$BLOODWRIGHT_DIR/.git" ]]; then
      git clone --depth 1 "$BLOODWRIGHT_REPO" "$BLOODWRIGHT_DIR"
      git -C "$BLOODWRIGHT_DIR" fetch --depth 1 origin "$BLOODWRIGHT_REV"
      git -C "$BLOODWRIGHT_DIR" checkout "$BLOODWRIGHT_REV"
    fi
    if [[ -f "$BLOODWRIGHT_PATCH" ]] && ! grep -q "marrow-browser-native" "$BLOODWRIGHT_DIR/client/test/marrow-browser-native.test.js" 2>/dev/null; then
      git -C "$BLOODWRIGHT_DIR" apply "$BLOODWRIGHT_PATCH"
    fi
  fi
  if [[ ! -x "$BLOODWRIGHT_DIR/pw" ]]; then
    echo "FAIL: Bloodwright checkout missing executable ./pw at $BLOODWRIGHT_DIR" >&2
    exit 1
  fi

  BW_ENV=(
    "MARROW_BROWSER=$MARROWD_ABS"
    "CHROMIUM=/nonexistent/chromium-disabled-for-marrow-verification"
    "BLOOD_CHROMIUM_FULL=/nonexistent/chromium-disabled-for-marrow-verification"
    "CHROMIUM_HEADED=/nonexistent/chromium-disabled-for-marrow-verification"
    "BLOOD=$BW_BLOOD_BIN"
  )

  echo "--- Bloodwright native Marrow identity & zero-fallback smoke test ---"
  (
    cd "$BLOODWRIGHT_DIR"
    env "${BW_ENV[@]}" node --test client/test/marrow-browser-native.test.js
  ) 2>&1 | tee "$BW_SMOKE_LOG"
  if ! grep -qE "pass [1-9]" "$BW_SMOKE_LOG"; then
    echo "FAIL: Bloodwright native Marrow smoke test did not execute required tests!" >&2
    exit 1
  fi
  BW_SMOKE_STATUS="passed"

  echo "--- Bloodwright baseline conformance (--browser marrow, Chromium poisoned) ---"
  (
    cd "$BLOODWRIGHT_DIR"
    env "${BW_ENV[@]}" ./pw conformance --browser marrow
  ) 2>&1 | tee "$BW_BASELINE_LOG"
  if ! grep -qE "[1-9][0-9]*/[1-9][0-9]*|passed" "$BW_BASELINE_LOG"; then
    echo "FAIL: Bloodwright baseline conformance reported no executed tests!" >&2
    exit 1
  fi
  BW_BASELINE_STATUS="passed"

  if [[ "$BW_EXTENDED" -eq 1 ]]; then
    echo "--- Bloodwright extended conformance (--browser marrow --extended, Chromium poisoned) ---"
    if (
      cd "$BLOODWRIGHT_DIR"
      env "${BW_ENV[@]}" ./pw conformance --browser marrow --extended
    ) 2>&1 | tee "$BW_EXTENDED_LOG"; then
      BW_EXTENDED_STATUS="passed"
    else
      BW_EXTENDED_STATUS="completed_with_failures"
    fi
  fi

  if [[ "$COMPARE_CHROMIUM" -eq 1 ]]; then
    echo "--- Bloodwright baseline comparison: Chromium ---"
    (cd "$BLOODWRIGHT_DIR" && ./pw conformance --browser chromium) 2>&1 | tee "$OUT_DIR/bloodwright_chromium_baseline.log"
  fi
  if [[ "$COMPARE_BLOOD_BROWSER" -eq 1 ]]; then
    echo "--- Bloodwright baseline comparison: Blood Browser ---"
    (cd "$BLOODWRIGHT_DIR" && ./pw conformance --browser blood) 2>&1 | tee "$OUT_DIR/bloodwright_blood_baseline.log"
  fi
fi

# ---------------------------------------------------------------------------
# 3. Official Microsoft Playwright conformance (AUTHORITATIVE scoreboard)
# ---------------------------------------------------------------------------
if [[ "$RUN_PW" -eq 1 ]]; then
  echo ""
  echo "=== [3/3] Official Microsoft Playwright Conformance (Authoritative Scoreboard) ==="
  if [[ "$PW_SUITE" == "regression" ]]; then
    MARROW_DAEMON="$MARROWD_ABS" PW_WORKERS="$WORKERS" bash "$ROOT/tools/playwright_regression_gate.sh" --ci
    PW_STATUS="passed"
  else
    PW_JSON_PATH="$OUT_DIR/official_playwright_${PW_SUITE}.json"
    PW_ARGS=(
      "$ROOT/eval/playwright/run_playwright_cdp.mjs"
      --suite "$PW_SUITE"
      --marrow "$MARROWD_ABS"
      --workers "$WORKERS"
      --timeout "$TIMEOUT_SEC"
      --out-json "$PW_JSON_PATH"
      --no-md
    )
    if [[ -n "$PW_REUSE_CHROME" ]]; then
      PW_ARGS+=(--engine marrow --reuse-chrome "$PW_REUSE_CHROME")
    else
      PW_ARGS+=(--engine both)
    fi
    node "${PW_ARGS[@]}"
    if [[ ! -s "$PW_JSON_PATH" ]]; then
      echo "FAIL: Official Playwright run produced no JSON report at $PW_JSON_PATH" >&2
      exit 1
    fi
    PW_STATUS="completed"
  fi
fi

# ---------------------------------------------------------------------------
# 4. Emit machine-readable JSON & human-readable Markdown (separate scoreboards)
# ---------------------------------------------------------------------------
REPORT_JSON="$OUT_DIR/ecosystem_conformance.json"
REPORT_MD="$OUT_DIR/ecosystem_conformance.md"

node - "$REPORT_JSON" "$REPORT_MD" \
  "$STAMP" "$MARROW_GIT_SHA" "$MARROWD_ABS" "$MARROWD_SHA256" "$BLOOD_VER" "$NODE_VER" \
  "$BLOODWRIGHT_REV" "$LIBS_STATUS" "$BW_SMOKE_STATUS" "$BW_BASELINE_STATUS" "$BW_EXTENDED_STATUS" \
  "$PW_STATUS" "$PW_SUITE" "$PW_JSON_PATH" "$BW_BASELINE_LOG" "$BW_EXTENDED_LOG" <<'NODE'
const fs = require('node:fs');
const [
  reportJson, reportMd,
  stamp, commit, marrowdPath, marrowdSha, bloodVer, nodeVer,
  bwRev, libsStatus, bwSmoke, bwBase, bwExt,
  pwStatus, pwSuite, pwJsonPath, bwBaseLog, bwExtLog,
] = process.argv.slice(2);

let officialPw = null;
if (pwJsonPath && fs.existsSync(pwJsonPath)) {
  const raw = JSON.parse(fs.readFileSync(pwJsonPath, 'utf8'));
  officialPw = {
    source_json: pwJsonPath,
    combined: raw.combined || null,
    suites: Object.fromEntries(
      Object.entries(raw.suites || {}).map(([k, v]) => [k, v.score || v.summary || null])
    ),
  };
}

const tailLine = p => {
  if (!p || !fs.existsSync(p)) return null;
  const lines = fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-3).join(' | ');
};

const doc = {
  schema_version: 'marrow.ecosystem_conformance.v1',
  timestamp_utc: stamp,
  marrow: { commit, marrowd_sha256: marrowdSha },
  toolchain: { blood: bloodVer, node: nodeVer },
  four_libraries: { status: libsStatus },
  bloodwright_separate_scoreboard: {
    pinned_rev: bwRev,
    chromium_poisoned: true,
    native_smoke_status: bwSmoke,
    baseline_status: bwBase,
    baseline_tail: tailLine(bwBaseLog),
    extended_status: bwExt,
    extended_tail: tailLine(bwExtLog),
  },
  official_microsoft_playwright_authoritative_scoreboard: {
    suite: pwSuite,
    status: pwStatus,
    summary: officialPw,
  },
};

fs.writeFileSync(reportJson, JSON.stringify(doc, null, 2) + '\n');

const md = [
  '# Marrow Ecosystem & Conformance Verification Report',
  '',
  `- **Timestamp (UTC):** \`${stamp}\``,
  `- **Marrow commit:** \`${commit}\``,
  `- **marrowd SHA-256:** \`${marrowdSha}\``,
  `- **Blood compiler:** \`${bloodVer}\``,
  `- **Node.js:** \`${nodeVer}\``,
  '',
  '## 1. Four Standalone Pure-Blood Libraries',
  `- Status: **${libsStatus}**`,
  '',
  '## 2. Bloodwright Compatibility (Separate Scoreboard — Chromium Poisoned)',
  `- Pinned Bloodwright rev: \`${bwRev}\``,
  `- Native identity smoke test: **${bwSmoke}**`,
  `- Baseline conformance: **${bwBase}**${doc.bloodwright_separate_scoreboard.baseline_tail ? ` (\`${doc.bloodwright_separate_scoreboard.baseline_tail}\`)` : ''}`,
  `- Extended conformance: **${bwExt}**${doc.bloodwright_separate_scoreboard.extended_tail ? ` (\`${doc.bloodwright_separate_scoreboard.extended_tail}\`)` : ''}`,
  '',
  '## 3. Official Microsoft Playwright Compatibility (Authoritative Scoreboard)',
  `- Suite: \`${pwSuite}\``,
  `- Status: **${pwStatus}**`,
  officialPw && officialPw.combined
    ? `- Combined: \`${JSON.stringify(officialPw.combined)}\``
    : '- (See JSON report / regression gate log for full per-test breakdown.)',
  '',
  '_Note: Official Microsoft Playwright and Bloodwright scores are reported separately and never combined._',
  '',
].join('\n');

fs.writeFileSync(reportMd, md);
console.log(`Wrote:\n  ${reportJson}\n  ${reportMd}`);
NODE
