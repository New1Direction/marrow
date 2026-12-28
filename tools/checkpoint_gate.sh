#!/bin/sh
# Upgrade 4 gate: deep live checkpointing, restore, parallel speculative forking,
# side-effect firewall, persistence isolation, atomic promote, and memory bounds.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/checkpoint.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
