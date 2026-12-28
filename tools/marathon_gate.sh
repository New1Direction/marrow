#!/bin/sh
# Endurance Gate 1: 1,000-step single-profile autonomous marathon.
# Writes build/marathon_report.json (gitignored).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/marathon.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
