#!/usr/bin/env bash
# Reproducible Real-Site 100-Agent Adaptive Toolsmith Learning Curve Experiment
# ("Agent #100 vs. Agent #1" on 6 live public websites under honest Marrow/0.1 UA).
#
# Usage:
#   bash tools/toolsmith_100_experiment.sh          # Full 100-agent run -> eval/toolsmith-100/
#   bash tools/toolsmith_100_experiment.sh --smoke  # Fast 10-agent smoke run -> /tmp output
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARROW="${MARROW:-$ROOT/build/marrow}"
MARROWD="${MARROWD:-$ROOT/build/marrowd}"

for bin in "$MARROW" "$MARROWD"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: required executable not found: $bin" >&2
    exit 1
  fi
done

SMOKE=0
for arg in "$@"; do
  if [ "$arg" = "--smoke" ]; then
    SMOKE=1
  fi
done

TMP_SMOKE=""
cleanup() {
  if [ -n "$TMP_SMOKE" ] && [ -d "$TMP_SMOKE" ]; then
    rm -rf "$TMP_SMOKE"
  fi
}
trap cleanup EXIT

EXTRA_ARGS=()
if [ "$SMOKE" -eq 1 ]; then
  TMP_SMOKE="$(mktemp -d /tmp/marrow-ts100-smoke-XXXXXX)"
  EXTRA_ARGS=(--out-json "$TMP_SMOKE/smoke_results.json" --out-md "$TMP_SMOKE/TOOLSMITH_100_SMOKE_REPORT.md")
fi

echo "=== Real-Site 100-Agent Toolsmith Learning Curve ==="
echo "Marrow: $MARROW + $MARROWD ($("$MARROW" --version 2>/dev/null || echo unknown))"
echo "Node:   $(node --version)"

MARROW_BIN="$MARROW" MARROW_DAEMON_BIN="$MARROWD" \
  node "$ROOT/eval/toolsmith-100/run_100_real.mjs" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
