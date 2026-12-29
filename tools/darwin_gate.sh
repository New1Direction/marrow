#!/usr/bin/env bash
# Phase 9 Track 1 Native macOS Apple Silicon (darwin/arm64) Verification Gate.
# Runs 100% natively on macOS Apple Silicon (ZERO Docker, ZERO Colima).
# Verifies:
#   1. Shell syntax & shellcheck (0 warnings)
#   2. Apple clang C11 -std=c11 -Wall -Wextra -Werror (0 warnings on all 4 native C shims)
#   3. Mach-O arm64 BoringSSL + Mach-O arm64 build/marrow & build/marrowd
#   4. Native `blood test` (100% PASS, 0 failed)
#   5. Native `tools/release.sh --check --skip-build` (darwin-arm64 tarball + SHA256SUMS)
#   6. End-to-end live native marrowd + negative controls (`tools/judge/darwin.js`)
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
BLOOD="${BLOOD:-blood}"

if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "darwin_gate: must run natively on macOS Apple Silicon (Darwin/arm64); got $(uname -s)/$(uname -m)" >&2
  exit 1
fi

command -v "$BLOOD" >/dev/null 2>&1 || {
  echo "darwin_gate: blood compiler not found (set BLOOD=/path/to/blood or add to PATH)" >&2
  exit 1
}

echo "=== 1. Shell syntax & shellcheck ==="
bash -n "$ROOT/docs/install.sh" "$ROOT/tools/release.sh" "$ROOT/tools/darwin_gate.sh"
sh -n "$ROOT/tools/vendor_boringssl.sh" "$ROOT/tools/build.sh"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck "$ROOT/docs/install.sh" "$ROOT/tools/release.sh" \
    "$ROOT/tools/vendor_boringssl.sh" "$ROOT/tools/build.sh" "$ROOT/tools/darwin_gate.sh"
  echo "ok   shellcheck clean (0 warnings)"
else
  echo "ok   bash/sh -n clean (shellcheck not installed)"
fi

echo "=== 2. Verify Mach-O arm64 BoringSSL & C11 -Wall -Wextra -Werror ==="
for lib in libssl.a libcrypto.a; do
  if [ ! -f "$ROOT/native/vendor/lib/$lib" ]; then
    echo "darwin_gate: missing native/vendor/lib/$lib (run: sh tools/vendor_boringssl.sh)" >&2
    exit 1
  fi
  lipo -info "$ROOT/native/vendor/lib/$lib" | grep -q 'arm64' || {
    echo "darwin_gate: native/vendor/lib/$lib is not Mach-O arm64" >&2
    exit 1
  }
done
echo "ok   native/vendor/lib/lib{ssl,crypto}.a are Mach-O arm64"

TMP_OBJ="$(mktemp -d)"
TMP_WORK="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_OBJ" "$TMP_WORK"
}
trap cleanup EXIT

for src in shim.c net.c heavy.c wasm.c; do
  clang -std=c11 -Wall -Wextra -Werror -O2 \
    -I"$ROOT/native" -I"$ROOT/native/vendor/include" \
    -c "$ROOT/native/$src" -o "$TMP_OBJ/$src.o"
done
echo "ok   Apple clang -std=c11 -Wall -Wextra -Werror clean on shim.c, net.c, heavy.c, wasm.c"

echo "=== 3. Build native Mach-O binaries & verify architecture ==="
BLOOD="$BLOOD" sh "$ROOT/tools/build.sh"
for bin in build/marrow build/marrowd build/net_gate; do
  file "$ROOT/$bin" | grep -q 'Mach-O 64-bit executable arm64' || {
    echo "darwin_gate: $bin is not Mach-O 64-bit executable arm64: $(file "$ROOT/$bin")" >&2
    exit 1
  }
done
echo "ok   build/marrow, build/marrowd, build/net_gate are Mach-O 64-bit executable arm64"

echo "=== 4. Native macOS blood test (100% PASS) ==="
"$BLOOD" test

echo "=== 5. Native macOS release.sh packaging verification ==="
BLOOD="$BLOOD" bash "$ROOT/tools/release.sh" --check --skip-build

echo "=== 6. Native macOS end-to-end runtime & negative controls ==="
node "$ROOT/tools/judge/darwin.js" "$TMP_WORK" || {
  for lf in "$TMP_WORK"/*.log; do
    if [ -f "$lf" ]; then
      echo "--- $(basename "$lf") ---" >&2
      tail -40 "$lf" >&2 || true
    fi
  done
  exit 1
}

echo "=== Darwin Gate PASSED ==="
