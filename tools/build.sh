#!/bin/sh
# Builds marrow, marrowd and every gate binary into build/ (supports Linux and macOS).
cd "$(dirname "$0")/.." || exit 1
if [ "$(uname -s)" = "Linux" ]; then
  export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-1}"
  export MALLOC_MMAP_THRESHOLD_="${MALLOC_MMAP_THRESHOLD_:-131072}"
  export MALLOC_TRIM_THRESHOLD_="${MALLOC_TRIM_THRESHOLD_:-131072}"
fi
BLOOD="${BLOOD:-blood}"
bad=0
b() {
  entry="$1"; out="$2"; shift 2
  "$BLOOD" build "$entry" "$@" -o "build/$out" >"build/$out.log" 2>&1 || { cat "build/$out.log"; bad=1; }
}
mkdir -p build
b marrow.main marrow --opt=s; b marrow.daemon.main marrowd --opt=s
for g in vault_gate net_gate dom_gate test262 htmltests seed look boot; do b "marrow.bench.$g.main" "$g"; done
exit "$bad"
