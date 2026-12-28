#!/bin/sh
# Track 3 Guardian gate: prompt-injection/hidden-text sanitization, declarative session policy
# guardrails (allow/deny domains & methods, SSRF private-IP blocking, fan-out cap, approval
# tokens, CDP enforcement), and speculative dry-run preview (0 mutations, 0 server POSTs,
# vault untouched, clean memory release).
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/guardian.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
