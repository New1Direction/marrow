#!/usr/bin/env bash
# Post-release live package verification:
#   1. Downloads SHA256SUMS + marrow-sdk, marrow-connectors, marrow-browser archives
#      from the live GitHub Release URLs and verifies strict SHA-256 checksums.
#   2. Installs all three packages directly from the live GitHub Release URLs into
#      three clean isolated directories (fresh npm projects + fresh Python venv).
#   3. Verifies installed versions and exports (including @marrow/connectors subpaths).
#   4. Extracts and runs the exact JS and Python README Quickstarts verbatim against
#      a real marrowd binary (either supplied as args or downloaded & SHA-256-verified
#      from the same live GitHub Release).
#
# Fails loudly on any missing asset, checksum mismatch, install failure, import failure,
# or quickstart error.
#
# Usage:
#   bash tools/verify_release_packages.sh [VERSION] [MARROW_BIN] [MARROWD_BIN]
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

VERSION="${1:-$(awk -F'"' '/version:/{print $2; exit}' "$ROOT/package.blood")}"
MARROW_BIN_ARG="${2:-}"
MARROWD_BIN_ARG="${3:-}"

if [ -z "$VERSION" ]; then
  echo "verify_release_packages: failed to determine version" >&2
  exit 1
fi

REPO="${MARROW_RELEASE_REPO:-New1Direction/marrow}"
TAG="v${VERSION}"
BASE_URL="${MARROW_RELEASE_BASE_URL:-https://github.com/${REPO}/releases/download/${TAG}}"

SDK_TGZ="marrow-sdk-${VERSION}.tgz"
CONN_TGZ="marrow-connectors-${VERSION}.tgz"
PY_TAR="marrow-browser-${VERSION}.tar.gz"

SDK_URL="${BASE_URL}/${SDK_TGZ}"
CONN_URL="${BASE_URL}/${CONN_TGZ}"
PY_URL="${BASE_URL}/${PY_TAR}"
SUMS_URL="${BASE_URL}/SHA256SUMS"

TMP_ROOT="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT

sha256_check_stdin() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c -
  else
    shasum -a 256 -c -
  fi
}

fetch_with_propagation_retry() {
  local url="$1"
  local dest="$2"
  local attempt=1
  local max_attempts="${MARROW_RELEASE_FETCH_ATTEMPTS:-12}"
  while [ "$attempt" -le "$max_attempts" ]; do
    if curl -fsSL --proto '=https' --retry 2 --retry-delay 2 "$url" -o "$dest"; then
      return 0
    fi
    if [ "$attempt" -eq "$max_attempts" ]; then
      echo "verify_release_packages: failed to download ${url} after ${max_attempts} attempts" >&2
      return 1
    fi
    echo "verify_release_packages: waiting for live release asset ${url} (attempt ${attempt}/${max_attempts})..." >&2
    sleep 5
    attempt=$((attempt + 1))
  done
}

mkdir -p "$TMP_ROOT/dl" "$TMP_ROOT/bin" "$TMP_ROOT/clean-js-sdk" "$TMP_ROOT/clean-js-connectors" "$TMP_ROOT/clean-py-sdk"

echo "=== 1. Download live ${TAG} packages + SHA256SUMS & verify checksums ==="
fetch_with_propagation_retry "$SUMS_URL" "$TMP_ROOT/dl/SHA256SUMS"
fetch_with_propagation_retry "$SDK_URL" "$TMP_ROOT/dl/$SDK_TGZ"
fetch_with_propagation_retry "$CONN_URL" "$TMP_ROOT/dl/$CONN_TGZ"
fetch_with_propagation_retry "$PY_URL" "$TMP_ROOT/dl/$PY_TAR"

for asset in "$SDK_TGZ" "$CONN_TGZ" "$PY_TAR"; do
  if ! grep -qE "^[0-9a-f]{64}  ${asset}$" "$TMP_ROOT/dl/SHA256SUMS"; then
    echo "verify_release_packages: ${asset} missing from live SHA256SUMS" >&2
    exit 1
  fi
done
(
  cd "$TMP_ROOT/dl"
  grep -E "^[0-9a-f]{64}  (${SDK_TGZ}|${CONN_TGZ}|${PY_TAR})$" SHA256SUMS | sha256_check_stdin
)

echo "=== 2. Resolve real marrowd binary (${TAG}) ==="
if [ -n "$MARROW_BIN_ARG" ] && [ -n "$MARROWD_BIN_ARG" ]; then
  if [ ! -x "$MARROW_BIN_ARG" ] || [ ! -x "$MARROWD_BIN_ARG" ]; then
    echo "verify_release_packages: supplied marrow/marrowd binaries are not executable" >&2
    exit 1
  fi
  cp "$MARROW_BIN_ARG" "$TMP_ROOT/bin/marrow"
  cp "$MARROWD_BIN_ARG" "$TMP_ROOT/bin/marrowd"
else
  RAW_OS="$(uname -s)"
  case "$RAW_OS" in
    Linux) OS="linux" ;;
    Darwin) OS="darwin" ;;
    *) echo "verify_release_packages: unsupported OS: $RAW_OS" >&2; exit 1 ;;
  esac
  RAW_ARCH="$(uname -m)"
  case "$RAW_ARCH" in
    aarch64|arm64) ARCH="arm64" ;;
    x86_64|amd64) ARCH="x86_64" ;;
    *) echo "verify_release_packages: unsupported arch: $RAW_ARCH" >&2; exit 1 ;;
  esac
  BIN_TAR="marrow-${TAG}-${OS}-${ARCH}.tar.gz"
  fetch_with_propagation_retry "${BASE_URL}/${BIN_TAR}" "$TMP_ROOT/dl/${BIN_TAR}"
  if ! grep -qE "^[0-9a-f]{64}  ${BIN_TAR}$" "$TMP_ROOT/dl/SHA256SUMS"; then
    echo "verify_release_packages: ${BIN_TAR} missing from live SHA256SUMS" >&2
    exit 1
  fi
  (
    cd "$TMP_ROOT/dl"
    grep -E "^[0-9a-f]{64}  ${BIN_TAR}$" SHA256SUMS | sha256_check_stdin
  )
  mkdir -p "$TMP_ROOT/bin-stage"
  tar -xzf "$TMP_ROOT/dl/${BIN_TAR}" -C "$TMP_ROOT/bin-stage"
  cp "$TMP_ROOT/bin-stage/marrow-${TAG}-${OS}-${ARCH}/marrow" "$TMP_ROOT/bin/marrow"
  cp "$TMP_ROOT/bin-stage/marrow-${TAG}-${OS}-${ARCH}/marrowd" "$TMP_ROOT/bin/marrowd"
fi
chmod 0755 "$TMP_ROOT/bin/marrow" "$TMP_ROOT/bin/marrowd"
export PATH="$TMP_ROOT/bin:$PATH"
export MARROW_BIN="$TMP_ROOT/bin/marrow"
export MARROW_DAEMON_BIN="$TMP_ROOT/bin/marrowd"
unset MARROW_SOCKET

GOT_CLI_VER="$("$MARROW_BIN" --version)"
GOT_DAEMON_VER="$("$MARROW_DAEMON_BIN" --version)"
if [ "$GOT_CLI_VER" != "marrow ${VERSION}" ] || [ "$GOT_DAEMON_VER" != "marrowd ${VERSION}" ]; then
  echo "verify_release_packages: version mismatch: got '${GOT_CLI_VER}' / '${GOT_DAEMON_VER}', expected ${VERSION}" >&2
  exit 1
fi
echo "verified real binaries: ${GOT_CLI_VER}, ${GOT_DAEMON_VER}"

echo "=== 3. Clean install @marrow/sdk from live release URL ==="
(
  cd "$TMP_ROOT/clean-js-sdk"
  npm init -y >/dev/null
  npm install --no-audit --no-fund "$SDK_URL"
  node --input-type=module - "$VERSION" <<'NODE'
import fs from 'node:fs';
import * as sdk from '@marrow/sdk';
const expected = process.argv[2];
const pkg = JSON.parse(fs.readFileSync('node_modules/@marrow/sdk/package.json', 'utf8'));
if (pkg.name !== '@marrow/sdk' || pkg.version !== expected) {
  throw new Error(`unexpected @marrow/sdk package: ${pkg.name}@${pkg.version} (expected ${expected})`);
}
if (typeof sdk.createMarrow !== 'function') {
  throw new Error('@marrow/sdk missing createMarrow export');
}
console.log(`verified clean install @marrow/sdk@${pkg.version}`);
NODE
)

echo "=== 4. Clean install @marrow/connectors from live release URL ==="
(
  cd "$TMP_ROOT/clean-js-connectors"
  npm init -y >/dev/null
  npm install --no-audit --no-fund "$CONN_URL"
  node --input-type=module - "$VERSION" <<'NODE'
import fs from 'node:fs';
import * as shared from '@marrow/connectors/shared';
import * as pw from '@marrow/connectors/playwright';
import * as pup from '@marrow/connectors/puppeteer';
const expected = process.argv[2];
const pkg = JSON.parse(fs.readFileSync('node_modules/@marrow/connectors/package.json', 'utf8'));
if (pkg.name !== '@marrow/connectors' || pkg.version !== expected) {
  throw new Error(`unexpected @marrow/connectors package: ${pkg.name}@${pkg.version} (expected ${expected})`);
}
const manifest = JSON.parse(fs.readFileSync('node_modules/@marrow/connectors/recodeing/manifest.json', 'utf8'));
if (manifest.version !== expected) {
  throw new Error(`unexpected recodeing manifest version: ${manifest.version} (expected ${expected})`);
}
if (typeof shared.launchMarrowDaemon !== 'function' || typeof pw.connectMarrow !== 'function' || typeof pup.connectMarrow !== 'function') {
  throw new Error('@marrow/connectors missing required connector exports');
}
console.log(`verified clean install @marrow/connectors@${pkg.version}`);
NODE
)

echo "=== 5. Clean install marrow-browser from live release URL ==="
python3 -m venv "$TMP_ROOT/clean-py-sdk/venv"
"$TMP_ROOT/clean-py-sdk/venv/bin/python" -m pip install -q "$PY_URL"
"$TMP_ROOT/clean-py-sdk/venv/bin/python" - "$VERSION" <<'PY'
import sys, marrow_browser
expected = sys.argv[1]
assert marrow_browser.__version__ == expected, f"{marrow_browser.__version__} != {expected}"
assert hasattr(marrow_browser, "Marrow") and hasattr(marrow_browser, "AsyncMarrow")
print(f"verified clean install marrow-browser=={marrow_browser.__version__}")
PY

echo "=== 6. Extract & run exact JS README Quickstart against real marrowd ==="
python3 - "$ROOT/sdk/js/README.md" "$TMP_ROOT/clean-js-sdk/readme_quickstart.mjs" <<'PY'
import pathlib, re, sys
md = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
m = re.search(r"## Quickstart\s+```js\n(.*?)\n```", md, re.S)
if not m:
    raise SystemExit("verify_release_packages: failed to extract ## Quickstart ```js block from sdk/js/README.md")
pathlib.Path(sys.argv[2]).write_text(m.group(1) + "\n", encoding="utf-8")
PY
JS_OUT="$(cd "$TMP_ROOT/clean-js-sdk" && node readme_quickstart.mjs)"
if [ -z "$JS_OUT" ] || ! grep -qi 'example' <<< "$JS_OUT"; then
  echo "verify_release_packages: JS README quickstart produced unexpected output:" >&2
  printf '%s\n' "$JS_OUT" >&2
  exit 1
fi
echo "JS README quickstart PASSED ($(printf '%s' "$JS_OUT" | wc -c | tr -d ' ') bytes output)"

echo "=== 7. Extract & run exact Python README Quickstart against real marrowd ==="
python3 - "$ROOT/sdk/python/README.md" "$TMP_ROOT/clean-py-sdk/readme_quickstart.py" <<'PY'
import pathlib, re, sys
md = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
m = re.search(r"## Quickstart \(Sync\)\s+```python\n(.*?)\n```", md, re.S)
if not m:
    raise SystemExit("verify_release_packages: failed to extract ## Quickstart (Sync) ```python block from sdk/python/README.md")
pathlib.Path(sys.argv[2]).write_text(m.group(1) + "\n", encoding="utf-8")
PY
PY_OUT="$("$TMP_ROOT/clean-py-sdk/venv/bin/python" "$TMP_ROOT/clean-py-sdk/readme_quickstart.py")"
if [ -z "$PY_OUT" ] || ! grep -qi 'example' <<< "$PY_OUT"; then
  echo "verify_release_packages: Python README quickstart produced unexpected output:" >&2
  printf '%s\n' "$PY_OUT" >&2
  exit 1
fi
echo "Python README quickstart PASSED ($(printf '%s' "$PY_OUT" | wc -c | tr -d ' ') bytes output)"

echo "=== All live ${TAG} GitHub Release packages & README quickstarts PASSED ==="
