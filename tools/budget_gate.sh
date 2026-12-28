#!/bin/sh
# Endurance Gate 3: CLI startup, marrowd cold-boot/idle PSS, stripped binary size,
# and BootSnap clone latency CI regression budgets.
# Writes build/budget_report.json (gitignored).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/budget.js "$d"
