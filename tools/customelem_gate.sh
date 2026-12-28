#!/bin/sh
# Phase 8 Track 3 Gate: Pure-Blood Custom Elements v1, Modern CSSOM (CSSStyleSheet +
# adoptedStyleSheets Shadow DOM cascade + --sanitize + Element.part + CSS.supports/escape),
# URLPattern, CompressionStream/DecompressionStream, Platform Polish & Checkpoint Preservation.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/customelem.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
