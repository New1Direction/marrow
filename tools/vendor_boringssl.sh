#!/bin/sh
# Builds the pinned BoringSSL into native/vendor (supports Linux and macOS).
# Needs git, cmake, go, a C++ compiler, and ninja (or make fallback).
# usage: vendor_boringssl.sh [DEST]
set -eu
cd "$(dirname "$0")/.."
rev=f24cd3cd5e22fcfda0080cfe2da127db5b26e8d3
dest=${1:-native/vendor}
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT

git -C "$src" init -q
git -C "$src" fetch -q --depth 1 https://boringssl.googlesource.com/boringssl "$rev" || \
  git -C "$src" fetch -q --depth 1 https://github.com/google/boringssl "$rev"
git -C "$src" checkout -q FETCH_HEAD
[ "$(git -C "$src" rev-parse HEAD)" = "$rev" ] || { echo "wrong revision" >&2; exit 1; }

if command -v ninja >/dev/null 2>&1; then
  gen="Ninja"
else
  gen="Unix Makefiles"
fi

if [ "$(uname -s)" = "Darwin" ]; then
  jobs=$(sysctl -n hw.ncpu 2>/dev/null || echo 4)
  cmake -S "$src" -B "$src/build" -G "$gen" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
    -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0 >/dev/null
else
  jobs=$(nproc 2>/dev/null || echo 4)
  cmake -S "$src" -B "$src/build" -G "$gen" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POSITION_INDEPENDENT_CODE=ON >/dev/null
fi
cmake --build "$src/build" --target ssl crypto --parallel "$jobs" >/dev/null

mkdir -p "$dest/lib" "$dest/include"
rm -rf "$dest/include/openssl"
cp -R "$src/include/openssl" "$dest/include/"
for l in ssl crypto; do
  lib_path=$(find "$src/build" -name "lib$l.a" | head -n 1)
  [ -n "$lib_path" ] || { echo "missing lib$l.a" >&2; exit 1; }
  cp "$lib_path" "$dest/lib/lib$l.a"
  if [ "$(uname -s)" = "Darwin" ]; then
    strip -S "$dest/lib/lib$l.a"
    ranlib "$dest/lib/lib$l.a"
  else
    strip -g "$dest/lib/lib$l.a"
  fi
done
echo "BoringSSL $rev is in $dest"
