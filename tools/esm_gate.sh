#!/bin/sh
# End-to-end ES Modules gate over real HTTP through marrowd + marrow.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/esm.js "$d" || { [ -f "$d/marrowd.log" ] && tail -20 "$d/marrowd.log"; exit 1; }
