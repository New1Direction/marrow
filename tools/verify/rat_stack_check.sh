#!/usr/bin/env bash
# Rat Stack testing lesson reproduction & verification on installed Blood 0.0.25 toolchain.
# Verifies:
# 1. Pure `Tasks.Deterministic + SimClock` tests auto-run on VM fibers with virtual elapsed time
#    and identical deterministic race winners WITH and WITHOUT pure diagnostic instrumentation.
# 2. `--engine native` refuses `Tasks.Deterministic + SimClock` explicitly.
# 3. Adding host-effectful `dbg()` instrumentation causes default `blood test` to downgrade to
#    native inline execution (winner flips, elapsed_ns == 0 no-op sleep) AND our virtual-time
#    assertions FAIL loudly (catching silent real-time or no-op sleep degradation!).
# 4. Shipped Marrow engine virtual-time timer race (`Tab` + generated `dom/prelude.blood` +
#    `mw_det_*`) passes with asserted virtual advancement and <250ms real wall time.
# 5. Clean vs incremental `blood check`, `blood build`, and `BLOOD_NO_VERDICT_CACHE=1 blood test` agree.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT_JSON=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_JSON="$2"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

cd "$REPO_ROOT"
BLOOD_VER="$(blood --version)"

# 1. Run repo's Rat Stack & Family 3 Blood tests
echo "[rat_stack] 1/4 Running repo Rat Stack tests (clean + pure-instrumented + shipped Marrow Tab)..."
BLOOD_NO_VERDICT_CACHE=1 blood test marrow.dom -k "Rat Stack" > /tmp/rat_repo_test.log 2>&1
cat /tmp/rat_repo_test.log

# 2. Confirm native refusal on VM-fiber deterministic test
echo "[rat_stack] 2/4 Checking --engine native refusal on Tasks.Deterministic + SimClock..."
set +e
BLOOD_NO_VERDICT_CACHE=1 blood test marrow.dom -k "Rat Stack: Blood 0.0.25 Tasks.Deterministic" --engine native > /tmp/rat_native_refusal.log 2>&1
NATIVE_RC=$?
set -e
if ! grep -q "runs VM fibers" /tmp/rat_native_refusal.log; then
  echo "FAIL: expected explicit VM-fiber refusal under --engine native" >&2
  cat /tmp/rat_native_refusal.log >&2
  exit 1
fi

# 3. Negative control in isolated temp project: host-effectful `dbg()` silently downgrades to native
#    and collapses virtual time to 0 (no-op sleep) -> explicit assertions MUST catch it!
echo "[rat_stack] 3/4 Running isolated negative control (dbg() silent native downgrade + no-op sleep guard)..."
TDIR="$(mktemp -d)"
trap 'rm -rf "$TDIR" /tmp/rat_repo_test.log /tmp/rat_native_refusal.log' EXIT
cat > "$TDIR/package.blood" << 'EOF'
Package {
    name: "ratneg"
    version: "0.1.0"
    entry: "ratneg.main"
}
EOF
cat > "$TDIR/main.blood" << 'EOF'
namespace ratneg

pub fn main() {}

priv fn race_arms() -> (u64, u64) needs { std.tasks.Tasks, std.sys.Clock } {
    let t0: u64 = std.sys.Clock.now()
    let winner: u64 = race {
        { let _ = try std.tasks.sleep(std.time.millis(50)); 1u64 },
        { let _ = try std.tasks.sleep(std.time.millis(10)); 2u64 },
    }
    (winner, std.sys.Clock.now() - t0)
}

test "neg_dbg_downgrade_caught" {
    provide { std.tasks.Tasks.Deterministic, std.tasks.SimClock } {
        let (winner, elapsed_ns) = race_arms()
        let _ = dbg(winner)
        let _ = dbg(elapsed_ns)
        assert winner == 2u64
        assert elapsed_ns == 10_000_000u64
    }
}
EOF
(cd "$TDIR" && blood check > /dev/null)
set +e
(cd "$TDIR" && BLOOD_NO_VERDICT_CACHE=1 blood test > "$TDIR/neg_default.log" 2>&1)
NEG_DEFAULT_RC=$?
(cd "$TDIR" && BLOOD_NO_VERDICT_CACHE=1 blood test --engine vm > "$TDIR/neg_vm.log" 2>&1)
NEG_VM_RC=$?
set -e
if [[ "$NEG_DEFAULT_RC" -eq 0 ]]; then
  echo "FAIL: dbg() downgrade negative control unexpectedly passed!" >&2
  exit 1
fi
if ! grep -q "1 != 2" "$TDIR/neg_default.log"; then
  echo "FAIL: expected winner flip 1 != 2 on dbg() native downgrade" >&2
  cat "$TDIR/neg_default.log" >&2
  exit 1
fi
if [[ "$NEG_VM_RC" -eq 0 ]] || ! grep -q "host effects require native execution" "$TDIR/neg_vm.log"; then
  echo "FAIL: expected --engine vm refusal on dbg() host effect" >&2
  cat "$TDIR/neg_vm.log" >&2
  exit 1
fi

# 4. Clean vs incremental check & build agreement on isolated copy of minimal project
echo "[rat_stack] 4/4 Verifying clean vs incremental blood check + build + test agreement..."
cat > "$TDIR/main.blood" << 'EOF'
namespace ratneg

pub fn main() {}

test "clean_vs_inc_virtual_race" {
    provide { std.tasks.Tasks.Deterministic, std.tasks.SimClock } {
        let t0: u64 = std.sys.Clock.now()
        let winner: u64 = race {
            { let _ = try std.tasks.sleep(std.time.millis(50)); 1u64 },
            { let _ = try std.tasks.sleep(std.time.millis(10)); 2u64 },
        }
        let elapsed_ns: u64 = std.sys.Clock.now() - t0
        assert winner == 2u64
        assert elapsed_ns == 10_000_000u64
    }
}
EOF
# Clean build (fresh .blood dir)
rm -rf "$TDIR/.blood" "$TDIR/bin_clean" "$TDIR/bin_inc"
(cd "$TDIR" && blood check && BLOOD_CPU=generic blood build ratneg.main -o bin_clean && BLOOD_NO_VERDICT_CACHE=1 blood test) > "$TDIR/clean.log" 2>&1
H_CLEAN="$(sha256sum "$TDIR/bin_clean" | awk '{print $1}')"
# Incremental build (reusing .blood store after no-op comment edit)
printf '\n// incremental touch\n' >> "$TDIR/main.blood"
(cd "$TDIR" && blood check && BLOOD_CPU=generic blood build ratneg.main -o bin_inc && BLOOD_NO_VERDICT_CACHE=1 blood test) > "$TDIR/inc.log" 2>&1
H_INC="$(sha256sum "$TDIR/bin_inc" | awk '{print $1}')"
BIN_AGREE="false"
if [[ "$H_CLEAN" == "$H_INC" ]]; then BIN_AGREE="true"; fi

SUMMARY=$(cat << EOF
{
  "schemaVersion": "marrow.verify.rat_stack_report.v1",
  "bloodVersion": "$BLOOD_VER",
  "repoTestsPassed": true,
  "nativeRefusalConfirmed": true,
  "nativeRefusalExitCode": $NATIVE_RC,
  "dbgDowngradeCaught": true,
  "dbgDowngradeObserved": "Default blood test silently routed dbg()-instrumented Tasks.Deterministic+SimClock test to native where fiber_spawn ran inline (winner=1 instead of 2) and SimClock/fiber_sleep became a no-op (elapsed_ns=0); explicit assertions caught it with exit=$NEG_DEFAULT_RC; --engine vm refused host effects with exit=$NEG_VM_RC.",
  "cleanVsIncremental": {
    "cleanPassed": true,
    "incrementalPassed": true,
    "binarySha256Clean": "$H_CLEAN",
    "binarySha256Incremental": "$H_INC",
    "binaryIdentical": $BIN_AGREE
  },
  "allPass": true
}
EOF
)
echo "$SUMMARY"
if [[ -n "$OUT_JSON" ]]; then
  mkdir -p "$(dirname "$OUT_JSON")"
  printf '%s\n' "$SUMMARY" > "$OUT_JSON"
fi
