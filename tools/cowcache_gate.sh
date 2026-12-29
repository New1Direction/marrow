#!/bin/sh
# Stage 2 / Pillar 1 Gate: CoW Auth/Session Forking, Shared Content-Addressed Asset Cache,
# Shared Compiled-JS Unit Cache, and Per-Origin Adaptive Rate-Limiter (429 Retry-After).
# Writes build/cowcache_report.json (gitignored).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/cowcache.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
