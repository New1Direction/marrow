#!/usr/bin/env bash
# Reproducible 1,000-Task Multi-Domain Reliability Gauntlet Gate:
#   - Full mode (default): 10 concurrent profiles x 100 diverse parameterized tasks = 1,000 tasks
#     across all 12 hostile reliability classes -> writes eval/reliability-1000/{results.json,RELIABILITY_1000_REPORT.md}
#   - Smoke mode (`--smoke`): 10 concurrent profiles x 6 tasks = 60 tasks (5 per class) -> writes to /tmp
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
  TMP_SMOKE="$(mktemp -d /tmp/marrow-rel1000-smoke-XXXXXX)"
  EXTRA_ARGS=(--out-json "$TMP_SMOKE/results.json" --out-md "$TMP_SMOKE/RELIABILITY_1000_REPORT.md")
fi

node "$ROOT/eval/reliability-1000/run_1000.mjs" --marrow "$MARROW" --marrowd "$MARROWD" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
