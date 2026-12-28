#!/bin/sh
# Endurance Gate 2: 64-agent x 10-wave swarm capacity & FD/arena/PSS return gate.
# Writes build/swarm_capacity_report.json (gitignored).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/swarm_capacity.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
