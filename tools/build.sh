#!/bin/sh
# Builds marrow, marrowd and every gate binary into build/ (supports Linux and macOS).
cd "$(dirname "$0")/.." || exit 1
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
