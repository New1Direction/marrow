#!/bin/sh
# Control-plane gate: the real daemon, CLI, MCP server and CDP endpoint, end to end.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d); node tools/judge/site.js "$d/port" & pid=$!
trap 'kill $pid 2>/dev/null; rm -rf "$d"' EXIT
i=0; while [ ! -s "$d/port" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
node tools/judge/control.js "http://127.0.0.1:$(cat "$d/port")" "$d" || { tail -20 "$d/marrowd.log"; exit 1; }
