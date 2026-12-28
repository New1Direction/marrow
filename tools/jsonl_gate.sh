#!/bin/sh
# Streaming JSONL, backpressure, cancellation & deterministic offline replay gate.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/jsonl.js "$d" || { tail -30 "$d/marrowd.log" 2>/dev/null; exit 1; }
