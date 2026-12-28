#!/bin/sh
# DOM and SPA gate: runs build/dom_gate against the fixture site.
cd "$(dirname "$0")/.." || exit 1
f=$(mktemp -u); node tools/judge/site.js "$f" & pid=$!
trap 'kill $pid 2>/dev/null; rm -f "$f"' EXIT
i=0; while [ ! -s "$f" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
./build/dom_gate "http://127.0.0.1:$(cat "$f")"
