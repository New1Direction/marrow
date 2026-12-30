#!/bin/sh
# Dedicated Test262 intl402 conformance runner (builds bench/test262_intl402.blood and runs test/intl402).
# Reports exact passed, failed, unsupported, skipped, timed_out, and crashed counts.
set -eu
root=${1:?usage: tools/t262_intl402.sh TEST262_ROOT [OUT_LOG] [SUBDIR...]}
shift
cd "$(dirname "$0")/.." || exit 1
out_log=${1:-/tmp/t262_intl402.log}
if [ $# -ge 1 ]; then shift; fi
BLOOD_BIN=${BLOOD_BIN:-blood}
mkdir -p build
BLOOD_CPU=generic "$BLOOD_BIN" build marrow.bench.t262_intl402.main --opt=s -o build/test262_intl402
exec ./build/test262_intl402 "$root" "$out_log" "$@"
