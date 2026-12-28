#!/bin/sh
# Phase 8 Track 2 Hydration Gate:
# Verifies real React 18.3.1 hydrateRoot (0 #418/#423 errors, in-place DOM node reuse, Suspense
# <!--$-->/<!--/$--> boundaries, comment-split text nodes, inline SVG camelCase/XLink, MathML,
# inert <template> + cloneNode(true), TreeWalker/NodeIterator, WHATWG '_' tag-name validation,
# and post-hydration interactive event binding).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/hydration.js "$d" || { tail -40 "$d"/*.log 2>/dev/null; exit 1; }
