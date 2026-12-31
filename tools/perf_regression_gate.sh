#!/bin/sh
# CDP core throughput regression gate (>15% drop fails).
# Runs marrow-cdp on read, cart, state, react at CLIENTS=1,50.
set -eu
cd "$(dirname "$0")/.." || exit 1

if [ ! -x build/marrowd ] || [ ! -x build/marrow ]; then
  echo "perf_regression_gate: missing build/marrow or build/marrowd (run tools/build.sh first)" >&2
  exit 1
fi

exec node tools/judge/perf_regression.mjs "$@"
