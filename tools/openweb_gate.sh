#!/bin/sh
# Phase 7 Track 2 Open-Web Compatibility Gate:
# Wasm SIMD128, Cooperative Per-Lane Web Workers (0 thread leak + NetPolicy + fuel cap),
# Native Tier-2 Nested Iframes (depth <= 4) & Child Module Iframes, <dialog> + Popover API,
# and Real-World Audit Web API fixes.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/openweb.js "$d" || { tail -40 "$d"/*.log 2>/dev/null; exit 1; }
