#!/bin/sh
# Builds marrow, marrowd and every gate binary into build/ (supports Linux and macOS).
cd "$(dirname "$0")/.." || exit 1
BLOOD="${BLOOD:-blood}"
bad=0
b() { "$BLOOD" build "$1" -o "build/$2" >"build/$2.log" 2>&1 || { cat "build/$2.log"; bad=1; }; }
mkdir -p build
b marrow.main marrow; b marrow.daemon.main marrowd
for g in vault_gate net_gate dom_gate test262 htmltests seed look boot; do b "marrow.bench.$g.main" "$g"; done
exit "$bad"
