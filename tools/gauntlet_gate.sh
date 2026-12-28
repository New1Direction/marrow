#!/bin/sh
# Real-World Site & Modern Framework + BigInt Gauntlet gate: deterministic local fixtures against real marrowd & marrow.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d); node tools/judge/gauntlet_site.js "$d/port" & pid=$!
trap 'kill $pid 2>/dev/null; rm -rf "$d"' EXIT
i=0; while [ ! -s "$d/port" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
node tools/judge/gauntlet.js "http://127.0.0.1:$(cat "$d/port")" "$d" || { tail -30 "$d/marrowd.log"; exit 1; }
