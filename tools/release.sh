#!/usr/bin/env bash
# Reproducible local release build & packaging verification.
# Produces all 4 release archives + SHA256SUMS in build/dist/:
#   1. marrow-v<VERSION>-linux-<arch>.tar.gz  (stripped marrow + marrowd + docs, root 0/0 ownership)
#   2. marrow-sdk-<VERSION>.tgz               (@marrow/sdk packed from sdk/js/)
#   3. marrow-connectors-<VERSION>.tgz        (@marrow/connectors packed from connectors/)
#   4. marrow-browser-<VERSION>.tar.gz        (deterministic Python sdist from sdk/python/, root 0/0)
#   5. SHA256SUMS                             (covering all 4 tarballs)
# Usage: tools/release.sh [--check] [--clean] [--skip-build]
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
DIST="$ROOT/build/dist"

CHECK=0
CLEAN=0
SKIP_BUILD=0
STAGE_TMP=""

for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1 ;;
    --clean) CLEAN=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    -h|--help)
      echo "usage: tools/release.sh [--check] [--clean] [--skip-build]"
      exit 0
      ;;
    *)
      echo "release.sh: unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

cleanup_on_exit() {
  if [ -n "$STAGE_TMP" ] && [ -d "$STAGE_TMP" ]; then
    rm -rf "$STAGE_TMP"
  fi
  if [ "$CLEAN" -eq 1 ]; then
    rm -rf "$DIST"
  fi
}
trap cleanup_on_exit EXIT

VERSION="$(awk -F'"' '/version:/{print $2; exit}' "$ROOT/package.blood")"
if [ -z "$VERSION" ]; then
  echo "release.sh: failed to parse version from package.blood" >&2
  exit 1
fi

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  aarch64|arm64) ARCH="arm64" ;;
  x86_64|amd64) ARCH="x86_64" ;;
  *)
    echo "release.sh: unsupported architecture: $RAW_ARCH" >&2
    exit 1
    ;;
esac

# Verify version alignment across all packages & manifests before building.
node -e '
const fs = require("fs");
const ver = process.argv[1];
const checks = [
  ["connectors/package.json", JSON.parse(fs.readFileSync("connectors/package.json", "utf8")).version],
  ["connectors/recodeing/manifest.json", JSON.parse(fs.readFileSync("connectors/recodeing/manifest.json", "utf8")).version],
  ["sdk/js/package.json", JSON.parse(fs.readFileSync("sdk/js/package.json", "utf8")).version],
];
for (const [file, got] of checks) {
  if (got !== ver) throw new Error(file + " version mismatch: expected " + ver + ", got " + got);
}
' "$VERSION"

python3 - "$VERSION" <<'PY'
import sys, tomllib
ver = sys.argv[1]
with open("sdk/python/pyproject.toml", "rb") as f:
    py_ver = tomllib.load(f)["project"]["version"]
if py_ver != ver:
    raise SystemExit(f"sdk/python/pyproject.toml version mismatch: expected {ver}, got {py_ver}")
init_txt = open("sdk/python/marrow_browser/__init__.py", encoding="utf-8").read()
if f'__version__ = "{ver}"' not in init_txt:
    raise SystemExit(f"sdk/python/marrow_browser/__init__.py version mismatch: expected {ver}")
PY

mkdir -p "$ROOT/build"
if [ "$SKIP_BUILD" -eq 0 ] || [ ! -x "$ROOT/build/marrow" ] || [ ! -x "$ROOT/build/marrowd" ]; then
  blood build marrow.main -o "$ROOT/build/marrow" >"$ROOT/build/marrow.log" 2>&1 || { cat "$ROOT/build/marrow.log" >&2; exit 1; }
  blood build marrow.daemon.main -o "$ROOT/build/marrowd" >"$ROOT/build/marrowd.log" 2>&1 || { cat "$ROOT/build/marrowd.log" >&2; exit 1; }
fi

rm -rf "$DIST"
mkdir -p "$DIST"
STAGE_TMP="$(mktemp -d)"

# 1. Stripped binary release tarball: marrow-v<VERSION>-linux-<ARCH>.tar.gz (root 0/0 ownership)
BIN_DIR_NAME="marrow-v${VERSION}-linux-${ARCH}"
BIN_TARBALL="${BIN_DIR_NAME}.tar.gz"
BIN_STAGE="$STAGE_TMP/$BIN_DIR_NAME"
mkdir -p "$BIN_STAGE"
chmod 0755 "$BIN_STAGE"

cp "$ROOT/build/marrow" "$BIN_STAGE/marrow"
cp "$ROOT/build/marrowd" "$BIN_STAGE/marrowd"
chmod 0755 "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd"

UNSTRIP_MARROW="$(wc -c < "$BIN_STAGE/marrow" | tr -d ' ')"
UNSTRIP_MARROWD="$(wc -c < "$BIN_STAGE/marrowd" | tr -d ' ')"

strip "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd"

STRIP_MARROW="$(wc -c < "$BIN_STAGE/marrow" | tr -d ' ')"
STRIP_MARROWD="$(wc -c < "$BIN_STAGE/marrowd" | tr -d ' ')"
MARROW_SHA="$(sha256sum "$BIN_STAGE/marrow" | awk '{print $1}')"
MARROWD_SHA="$(sha256sum "$BIN_STAGE/marrowd" | awk '{print $1}')"

# Verify stripped binaries execute cleanly and report the exact target version.
"$BIN_STAGE/marrow" --help >/dev/null
"$BIN_STAGE/marrowd" --help >/dev/null
GOT_CLI_VER="$("$BIN_STAGE/marrow" --version)"
GOT_DAEMON_VER="$("$BIN_STAGE/marrowd" --version)"
if [ "$GOT_CLI_VER" != "marrow ${VERSION}" ]; then
  echo "release.sh: unexpected marrow --version: $GOT_CLI_VER (expected marrow ${VERSION})" >&2
  exit 1
fi
if [ "$GOT_DAEMON_VER" != "marrowd ${VERSION}" ]; then
  echo "release.sh: unexpected marrowd --version: $GOT_DAEMON_VER (expected marrowd ${VERSION})" >&2
  exit 1
fi

cp "$ROOT/LICENSE" "$ROOT/SECURITY.md" "$ROOT/README.md" "$BIN_STAGE/"
chmod 0644 "$BIN_STAGE/LICENSE" "$BIN_STAGE/SECURITY.md" "$BIN_STAGE/README.md"

tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="UTC 2026-01-01" \
  -cf - -C "$STAGE_TMP" "$BIN_DIR_NAME" | gzip -n -9 > "$DIST/$BIN_TARBALL"

BIN_TAR_LIST="$(tar -tvzf "$DIST/$BIN_TARBALL")"
grep -q " 0/0 .* ${BIN_DIR_NAME}/marrow$" <<< "$BIN_TAR_LIST"
grep -q " 0/0 .* ${BIN_DIR_NAME}/marrowd$" <<< "$BIN_TAR_LIST"
grep -q " 0/0 .* ${BIN_DIR_NAME}/LICENSE$" <<< "$BIN_TAR_LIST"
grep -q " 0/0 .* ${BIN_DIR_NAME}/SECURITY.md$" <<< "$BIN_TAR_LIST"
grep -q " 0/0 .* ${BIN_DIR_NAME}/README.md$" <<< "$BIN_TAR_LIST"
BIN_TAR_BYTES="$(wc -c < "$DIST/$BIN_TARBALL" | tr -d ' ')"

# 2. @marrow/sdk npm tarball: marrow-sdk-<VERSION>.tgz
SDK_DRY_JSON="$(cd "$ROOT/sdk/js" && npm pack --dry-run --json --cache "$STAGE_TMP/npm-cache")"
printf '%s\n' "$SDK_DRY_JSON" > "$STAGE_TMP/sdk-pack-dry-run.json"
node -e '
const fs = require("fs");
const arr = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const ver = process.argv[2];
if (!Array.isArray(arr) || arr.length !== 1) throw new Error("expected 1 sdk pack entry");
const pkg = arr[0];
if (pkg.name !== "@marrow/sdk") throw new Error("unexpected sdk package name: " + pkg.name);
if (pkg.version !== ver) throw new Error("unexpected sdk version: " + pkg.version);
const files = new Set((pkg.files || []).map(f => f.path));
const required = ["package.json", "index.mjs", "client.mjs", "tools.mjs", "index.d.ts", "README.md"];
for (const r of required) {
  if (!files.has(r)) throw new Error("missing sdk file in pack dry-run: " + r);
}
' "$STAGE_TMP/sdk-pack-dry-run.json" "$VERSION"

SDK_TGZ="$(cd "$ROOT/sdk/js" && npm pack --pack-destination "$DIST" --cache "$STAGE_TMP/npm-cache" --silent | tail -n 1 | tr -d '\r')"
if [ "$SDK_TGZ" != "marrow-sdk-${VERSION}.tgz" ] || [ ! -f "$DIST/$SDK_TGZ" ]; then
  echo "release.sh: unexpected @marrow/sdk tarball: $SDK_TGZ" >&2
  exit 1
fi
SDK_TAR_LIST="$(tar -tzf "$DIST/$SDK_TGZ")"
grep -qx 'package/index.mjs' <<< "$SDK_TAR_LIST"
grep -qx 'package/client.mjs' <<< "$SDK_TAR_LIST"
grep -qx 'package/tools.mjs' <<< "$SDK_TAR_LIST"
grep -qx 'package/index.d.ts' <<< "$SDK_TAR_LIST"

# 3. @marrow/connectors npm tarball: marrow-connectors-<VERSION>.tgz
CONN_DRY_JSON="$(cd "$ROOT/connectors" && npm pack --dry-run --json --cache "$STAGE_TMP/npm-cache")"
printf '%s\n' "$CONN_DRY_JSON" > "$STAGE_TMP/connectors-pack-dry-run.json"
node -e '
const fs = require("fs");
const arr = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const ver = process.argv[2];
if (!Array.isArray(arr) || arr.length !== 1) throw new Error("expected 1 connectors pack entry");
const pkg = arr[0];
if (pkg.name !== "@marrow/connectors") throw new Error("unexpected package name: " + pkg.name);
if (pkg.version !== ver) throw new Error("unexpected connectors version: " + pkg.version);
const files = new Set((pkg.files || []).map(f => f.path));
const required = [
  "package.json",
  "shared/index.mjs",
  "shared/index.d.ts",
  "playwright/index.mjs",
  "playwright/index.d.ts",
  "puppeteer/index.mjs",
  "puppeteer/index.d.ts",
  "recodeing/manifest.json",
];
for (const r of required) {
  if (!files.has(r)) throw new Error("missing connector file in pack dry-run: " + r);
}
' "$STAGE_TMP/connectors-pack-dry-run.json" "$VERSION"

CONN_TGZ="$(cd "$ROOT/connectors" && npm pack --pack-destination "$DIST" --cache "$STAGE_TMP/npm-cache" --silent | tail -n 1 | tr -d '\r')"
if [ "$CONN_TGZ" != "marrow-connectors-${VERSION}.tgz" ] || [ ! -f "$DIST/$CONN_TGZ" ]; then
  echo "release.sh: unexpected @marrow/connectors tarball: $CONN_TGZ" >&2
  exit 1
fi
CONN_TAR_LIST="$(tar -tzf "$DIST/$CONN_TGZ")"
grep -qx 'package/shared/index.mjs' <<< "$CONN_TAR_LIST"
grep -qx 'package/playwright/index.mjs' <<< "$CONN_TAR_LIST"
grep -qx 'package/puppeteer/index.mjs' <<< "$CONN_TAR_LIST"
grep -qx 'package/recodeing/manifest.json' <<< "$CONN_TAR_LIST"

# 4. marrow-browser Python sdist tarball: marrow-browser-<VERSION>.tar.gz (deterministic, root 0/0)
PY_DIR_NAME="marrow-browser-${VERSION}"
PY_TARBALL="${PY_DIR_NAME}.tar.gz"
PY_STAGE="$STAGE_TMP/$PY_DIR_NAME"
mkdir -p "$PY_STAGE/marrow_browser" "$PY_STAGE/examples"
chmod 0755 "$PY_STAGE" "$PY_STAGE/marrow_browser" "$PY_STAGE/examples"

cp "$ROOT/sdk/python/pyproject.toml" "$ROOT/sdk/python/README.md" "$ROOT/LICENSE" "$PY_STAGE/"
cp "$ROOT/sdk/python/marrow_browser/"*.py "$ROOT/sdk/python/marrow_browser/py.typed" "$PY_STAGE/marrow_browser/"
cp "$ROOT/sdk/python/examples/swarm.py" "$PY_STAGE/examples/"
chmod 0644 "$PY_STAGE/pyproject.toml" "$PY_STAGE/README.md" "$PY_STAGE/LICENSE" \
  "$PY_STAGE/marrow_browser/"*.py "$PY_STAGE/marrow_browser/py.typed" "$PY_STAGE/examples/swarm.py"

python3 - "$PY_STAGE" "$VERSION" <<'PY'
import pathlib, sys, tomllib
stage = pathlib.Path(sys.argv[1])
ver = sys.argv[2]
meta = tomllib.loads((stage / "pyproject.toml").read_text(encoding="utf-8"))["project"]
readme = (stage / "README.md").read_text(encoding="utf-8")
lic = meta["license"] if isinstance(meta["license"], str) else meta["license"]["text"]
lines = [
    "Metadata-Version: 2.1",
    f"Name: {meta['name']}",
    f"Version: {ver}",
    f"Summary: {meta['description']}",
    f"License: {lic}",
    f"Requires-Python: {meta['requires-python']}",
    f"Keywords: {','.join(meta.get('keywords', []))}",
    "Description-Content-Type: text/markdown",
]
for author in meta.get("authors", []):
    if author.get("name"):
        lines.append(f"Author: {author['name']}")
for label, url in meta.get("urls", {}).items():
    lines.append(f"Project-URL: {label}, {url}")
for c in meta.get("classifiers", []):
    lines.append(f"Classifier: {c}")
lines.append("")
lines.append(readme)
(stage / "PKG-INFO").write_text("\n".join(lines), encoding="utf-8")
PY
chmod 0644 "$PY_STAGE/PKG-INFO"

tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="UTC 2026-01-01" \
  -cf - -C "$STAGE_TMP" "$PY_DIR_NAME" | gzip -n -9 > "$DIST/$PY_TARBALL"

PY_TAR_LIST="$(tar -tvzf "$DIST/$PY_TARBALL")"
grep -q " 0/0 .* ${PY_DIR_NAME}/pyproject.toml$" <<< "$PY_TAR_LIST"
grep -q " 0/0 .* ${PY_DIR_NAME}/PKG-INFO$" <<< "$PY_TAR_LIST"
grep -q " 0/0 .* ${PY_DIR_NAME}/marrow_browser/__init__.py$" <<< "$PY_TAR_LIST"
grep -q " 0/0 .* ${PY_DIR_NAME}/marrow_browser/py.typed$" <<< "$PY_TAR_LIST"
if grep -qE '__pycache__|\.pyc$|/tests/' <<< "$PY_TAR_LIST"; then
  echo "release.sh: Python tarball contains forbidden __pycache__/.pyc/tests entries" >&2
  exit 1
fi

PY_VERIFY_DIR="$STAGE_TMP/py-verify"
mkdir -p "$PY_VERIFY_DIR"
tar -xzf "$DIST/$PY_TARBALL" -C "$PY_VERIFY_DIR"
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$PY_VERIFY_DIR/$PY_DIR_NAME" python3 - "$VERSION" <<'PY'
import sys, marrow_browser
assert marrow_browser.__version__ == sys.argv[1], marrow_browser.__version__
PY

# 5. Generate and verify SHA-256 checksums covering all 4 release tarballs.
(cd "$DIST" && sha256sum "$BIN_TARBALL" "$SDK_TGZ" "$CONN_TGZ" "$PY_TARBALL" > SHA256SUMS && sha256sum -c SHA256SUMS >/dev/null)

if [ "$CHECK" -eq 1 ]; then
  BIN_TAR_SHA="$(awk -v f="$BIN_TARBALL" '$2==f{print $1}' "$DIST/SHA256SUMS")"
  SDK_SHA="$(awk -v f="$SDK_TGZ" '$2==f{print $1}' "$DIST/SHA256SUMS")"
  CONN_SHA="$(awk -v f="$CONN_TGZ" '$2==f{print $1}' "$DIST/SHA256SUMS")"
  PY_SHA="$(awk -v f="$PY_TARBALL" '$2==f{print $1}' "$DIST/SHA256SUMS")"
  printf '{"ok":true,"version":"%s","dist":"build/dist","binaries":{"marrow":{"unstripped_bytes":%s,"stripped_bytes":%s,"sha256":"%s"},"marrowd":{"unstripped_bytes":%s,"stripped_bytes":%s,"sha256":"%s"}},"archive":{"tarball":"%s","bytes":%s,"sha256":"%s"},"sdk_js":{"tarball":"%s","sha256":"%s","dry_run_ok":true},"connectors":{"tarball":"%s","sha256":"%s","dry_run_ok":true},"sdk_python":{"tarball":"%s","sha256":"%s"}}\n' \
    "$VERSION" \
    "$UNSTRIP_MARROW" "$STRIP_MARROW" "$MARROW_SHA" \
    "$UNSTRIP_MARROWD" "$STRIP_MARROWD" "$MARROWD_SHA" \
    "$BIN_TARBALL" "$BIN_TAR_BYTES" "$BIN_TAR_SHA" \
    "$SDK_TGZ" "$SDK_SHA" \
    "$CONN_TGZ" "$CONN_SHA" \
    "$PY_TARBALL" "$PY_SHA"
fi
