#!/bin/sh
# Builds the pinned BoringSSL into native/vendor. Needs git, cmake, ninja, go and a C++ compiler.
# usage: vendor_boringssl.sh [DEST]
set -e
cd "$(dirname "$0")/.."
rev=f24cd3cd5e22fcfda0080cfe2da127db5b26e8d3
dest=${1:-native/vendor}
src=$(mktemp -d); trap 'rm -rf "$src"' EXIT
git -C "$src" init -q
git -C "$src" fetch -q --depth 1 https://boringssl.googlesource.com/boringssl "$rev" || git -C "$src" fetch -q --depth 1 https://github.com/google/boringssl "$rev"
git -C "$src" checkout -q FETCH_HEAD
[ "$(git -C "$src" rev-parse HEAD)" = "$rev" ] || { echo "wrong revision" >&2; exit 1; }
cmake -S "$src" -B "$src/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_POSITION_INDEPENDENT_CODE=ON >/dev/null
cmake --build "$src/build" --target ssl crypto >/dev/null
mkdir -p "$dest/lib" "$dest/include"
rm -rf "$dest/include/openssl"
cp -R "$src/include/openssl" "$dest/include/"
for l in ssl crypto; do cp "$(find "$src/build" -name "lib$l.a" | head -1)" "$dest/lib/"; strip -g "$dest/lib/lib$l.a"; done
echo "BoringSSL $rev is in $dest"
