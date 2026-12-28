#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARROW="${MARROW:-$ROOT/build/marrow}"
MARROWD="${MARROWD:-$ROOT/build/marrowd}"
LIGHTPANDA="${LIGHTPANDA:-/usr/local/bin/lightpanda}"
CHROMIUM="${CHROMIUM:-/usr/local/bin/chrome-headless-shell}"

for bin in "$MARROW" "$MARROWD" "$LIGHTPANDA" "$CHROMIUM"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: required executable not found: $bin" >&2
    exit 1
  fi
done

echo "=== Marrow vs. Lightpanda vs. Headless Chromium Benchmark ==="
echo "Marrow:     $MARROW + $MARROWD"
echo "Lightpanda: $LIGHTPANDA ($("$LIGHTPANDA" version 2>/dev/null || echo unknown))"
echo "Chromium:   $CHROMIUM ($("$CHROMIUM" --version 2>/dev/null || echo unknown))"
echo "Node:       $(node --version)"
echo "Host:       $(uname -srm) · $(nproc) cores"

SMOKE=0
for arg in "$@"; do
  if [ "$arg" = "--smoke" ]; then
    SMOKE=1
  fi
done

OUT_JSON="${OUTPUT:-$ROOT/bench/compare/$( [ "$SMOKE" -eq 1 ] && echo smoke_results.json || echo results.json )}"
OUT_MD="${REPORT:-$ROOT/bench/compare/$( [ "$SMOKE" -eq 1 ] && echo SMOKE_RESULTS.md || echo RESULTS.md )}"

MARROW="$MARROW" MARROWD="$MARROWD" LIGHTPANDA="$LIGHTPANDA" CHROMIUM="$CHROMIUM" \
  OUTPUT="$OUT_JSON" node "$ROOT/bench/compare/run.mjs" "$@"

node "$ROOT/bench/compare/report.mjs" "$OUT_JSON" "$OUT_MD"

echo "=== Artifacts written ==="
echo "  JSON: $OUT_JSON"
echo "  MD:   $OUT_MD"
