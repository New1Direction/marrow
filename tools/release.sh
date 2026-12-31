#!/usr/bin/env bash
# Reproducible local release build & packaging verification (Linux & macOS).
# Produces all 4 release archives + SHA256SUMS in build/dist/:
#   1. marrow-v<VERSION>-<os>-<arch>.tar.gz  (stripped marrow + marrowd + docs, root 0/0 ownership)
#   2. marrow-sdk-<VERSION>.tgz              (@marrow/sdk packed from sdk/js/)
#   3. marrow-connectors-<VERSION>.tgz       (@marrow/connectors packed from connectors/)
#   4. marrow-browser-<VERSION>.tar.gz       (deterministic Python sdist from sdk/python/, root 0/0)
#   5. SHA256SUMS                            (covering all 4 tarballs)
# Usage: tools/release.sh [--check] [--clean] [--skip-build] [--update-urls] [--check-urls]
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
DIST="$ROOT/build/dist"
BLOOD="${BLOOD:-blood}"

sha256_of_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

sha256_write_and_check() {
  local dir="$1"
  shift
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$dir" && sha256sum "$@" > SHA256SUMS && sha256sum -c SHA256SUMS >/dev/null)
  else
    (cd "$dir" && shasum -a 256 "$@" > SHA256SUMS && shasum -a 256 -c SHA256SUMS >/dev/null)
  fi
}

make_det_tar_gz() {
  local parent="$1"
  local dirname="$2"
  local dest="$3"
  if tar --version 2>/dev/null | grep -qi 'GNU tar'; then
    tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="UTC 2026-01-01" \
      -cf - -C "$parent" "$dirname" | gzip -n -9 > "$dest"
  else
    python3 - "$parent" "$dirname" "$dest" <<'PY'
import gzip, os, pathlib, sys, tarfile

parent = pathlib.Path(sys.argv[1])
dirname = sys.argv[2]
dest = pathlib.Path(sys.argv[3])
root = parent / dirname
mtime = 1767225600  # 2026-01-01T00:00:00Z

entries = []
for cur, dirs, files in os.walk(root):
    dirs.sort()
    files.sort()
    cur_p = pathlib.Path(cur)
    entries.append(cur_p)
    for f in files:
        entries.append(cur_p / f)
entries.sort(key=lambda p: p.relative_to(parent).as_posix())

with open(dest, "wb") as raw:
    with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=9, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tf:
            for p in entries:
                arc = p.relative_to(parent).as_posix()
                ti = tf.gettarinfo(str(p), arcname=arc)
                ti.uid = 0
                ti.gid = 0
                ti.uname = ""
                ti.gname = ""
                ti.mtime = mtime
                if ti.isreg():
                    with open(p, "rb") as fh:
                        tf.addfile(ti, fh)
                else:
                    tf.addfile(ti)
PY
  fi
}

verify_root_tarball() {
  local tarball="$1"
  shift
  python3 - "$tarball" "$@" <<'PY'
import sys, tarfile

tarball = sys.argv[1]
required = sys.argv[2:]
names = set()
with tarfile.open(tarball, "r:gz") as tf:
    for m in tf.getmembers():
        if m.uid != 0 or m.gid != 0:
            raise SystemExit(f"release.sh: non-root ownership {m.uid}/{m.gid} on {m.name}")
        names.add(m.name)
for req in required:
    if req not in names:
        raise SystemExit(f"release.sh: missing required entry {req} in {tarball}")
PY
}

CHECK=0
CLEAN=0
SKIP_BUILD=0
UPDATE_URLS_ONLY=0
CHECK_URLS_ONLY=0
STAGE_TMP=""

for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1 ;;
    --clean) CLEAN=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --update-urls) UPDATE_URLS_ONLY=1 ;;
    --check-urls) CHECK_URLS_ONLY=1 ;;
    -h|--help)
      echo "usage: tools/release.sh [--check] [--clean] [--skip-build] [--update-urls] [--check-urls]"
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

# Sync or validate GitHub Release URL versions in all user-facing install docs.
# When running without --check (or with --update-urls), rewrites release URL versions in-place.
# When running with --check (or --check-urls), fails loudly if any release URL version is stale or implies npm/PyPI.
sync_release_package_urls() {
  local mode="$1"
  local ver="$2"
  python3 - "$ROOT" "$mode" "$ver" <<'PY'
import pathlib, re, sys

root = pathlib.Path(sys.argv[1])
mode = sys.argv[2]  # "update" or "check"
ver = sys.argv[3]

files = [
    "README.md",
    "sdk/js/README.md",
    "sdk/python/README.md",
    "connectors/README.md",
    "docs/platforms.md",
    "examples/README.md",
    "docs/llms-full.txt",
]

url_rx = re.compile(
    r"(https://github\.com/New1Direction/marrow/releases/download/)v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?/"
    r"(marrow-(?:sdk|connectors|browser))-[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(\.(?:tgz|tar\.gz))"
)
sums_rx = re.compile(
    r"(https://github\.com/New1Direction/marrow/releases/download/)v[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?/(SHA256SUMS)"
)
registry_rx = re.compile(
    r"(?:npm\s+(?:install|i|add)\s+(?:-[^\s]+\s+)*@marrow/(?:sdk|connectors)\b|"
    r"pip3?\s+install\s+(?:-[^\s]+\s+)*marrow-browser\b|"
    r"uv\s+(?:pip\s+install|add)\s+(?:-[^\s]+\s+)*marrow-browser\b)"
)

stale = []
updated = []
for rel in files:
    p = root / rel
    if not p.is_file():
        raise SystemExit(f"release.sh: missing release URL doc: {rel}")
    orig = p.read_text(encoding="utf-8")
    if registry_rx.search(orig):
        raise SystemExit(f"release.sh: {rel} implies npm/PyPI registry install instead of GitHub Release URL")
    new = url_rx.sub(rf"\1v{ver}/\2-{ver}\3", orig)
    new = sums_rx.sub(rf"\1v{ver}/\2", new)
    if not url_rx.search(new):
        raise SystemExit(f"release.sh: {rel} contains no GitHub Release package URL")
    if new != orig:
        if mode == "check":
            stale.append(rel)
        else:
            p.write_text(new, encoding="utf-8")
            updated.append(rel)

if stale:
    raise SystemExit(
        f"release.sh: stale release package URLs for v{ver} in: {', '.join(stale)} "
        f"(run `bash tools/release.sh --update-urls` to update)"
    )
if updated:
    print(f"release.sh: updated GitHub Release URLs to v{ver} in: {', '.join(updated)}")
PY
}

if [ "$UPDATE_URLS_ONLY" -eq 1 ]; then
  sync_release_package_urls "update" "$VERSION"
  exit 0
elif [ "$CHECK_URLS_ONLY" -eq 1 ]; then
  sync_release_package_urls "check" "$VERSION"
  exit 0
fi

RAW_OS="$(uname -s)"
case "$RAW_OS" in
  Linux) OS="linux" ;;
  Darwin)
    OS="darwin"
    export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-15.0}"
    ;;
  *)
    echo "release.sh: unsupported operating system: $RAW_OS" >&2
    exit 1
    ;;
esac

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

if [ "$CHECK" -eq 1 ]; then
  sync_release_package_urls "check" "$VERSION"
else
  sync_release_package_urls "update" "$VERSION"
fi

mkdir -p "$ROOT/build"
if [ "$SKIP_BUILD" -eq 0 ] || [ ! -x "$ROOT/build/marrow" ] || [ ! -x "$ROOT/build/marrowd" ]; then
  "$BLOOD" build marrow.main --opt=s -o "$ROOT/build/marrow" >"$ROOT/build/marrow.log" 2>&1 || { cat "$ROOT/build/marrow.log" >&2; exit 1; }
  "$BLOOD" build marrow.daemon.main --opt=s -o "$ROOT/build/marrowd" >"$ROOT/build/marrowd.log" 2>&1 || { cat "$ROOT/build/marrowd.log" >&2; exit 1; }
fi

rm -rf "$DIST"
mkdir -p "$DIST"
STAGE_TMP="$(mktemp -d)"

# 1. Stripped binary release tarball: marrow-v<VERSION>-<OS>-<ARCH>.tar.gz (root 0/0 ownership)
BIN_DIR_NAME="marrow-v${VERSION}-${OS}-${ARCH}"
BIN_TARBALL="${BIN_DIR_NAME}.tar.gz"
BIN_STAGE="$STAGE_TMP/$BIN_DIR_NAME"
mkdir -p "$BIN_STAGE"
chmod 0755 "$BIN_STAGE"

cp "$ROOT/build/marrow" "$BIN_STAGE/marrow"
cp "$ROOT/build/marrowd" "$BIN_STAGE/marrowd"
chmod 0755 "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd"

UNSTRIP_MARROW="$(wc -c < "$BIN_STAGE/marrow" | tr -d ' ')"
UNSTRIP_MARROWD="$(wc -c < "$BIN_STAGE/marrowd" | tr -d ' ')"

if [ "$OS" = "darwin" ]; then
  strip -x "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd"
  if command -v codesign >/dev/null 2>&1; then
    codesign --force --sign - "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd" 2>/dev/null
  fi
else
  strip "$BIN_STAGE/marrow" "$BIN_STAGE/marrowd"
fi

STRIP_MARROW="$(wc -c < "$BIN_STAGE/marrow" | tr -d ' ')"
STRIP_MARROWD="$(wc -c < "$BIN_STAGE/marrowd" | tr -d ' ')"
MARROW_SHA="$(sha256_of_file "$BIN_STAGE/marrow")"
MARROWD_SHA="$(sha256_of_file "$BIN_STAGE/marrowd")"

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

make_det_tar_gz "$STAGE_TMP" "$BIN_DIR_NAME" "$DIST/$BIN_TARBALL"
verify_root_tarball "$DIST/$BIN_TARBALL" \
  "${BIN_DIR_NAME}/marrow" \
  "${BIN_DIR_NAME}/marrowd" \
  "${BIN_DIR_NAME}/LICENSE" \
  "${BIN_DIR_NAME}/SECURITY.md" \
  "${BIN_DIR_NAME}/README.md"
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

make_det_tar_gz "$STAGE_TMP" "$PY_DIR_NAME" "$DIST/$PY_TARBALL"
verify_root_tarball "$DIST/$PY_TARBALL" \
  "${PY_DIR_NAME}/pyproject.toml" \
  "${PY_DIR_NAME}/PKG-INFO" \
  "${PY_DIR_NAME}/marrow_browser/__init__.py" \
  "${PY_DIR_NAME}/marrow_browser/py.typed"
PY_TAR_LIST="$(tar -tzf "$DIST/$PY_TARBALL")"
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
sha256_write_and_check "$DIST" "$BIN_TARBALL" "$SDK_TGZ" "$CONN_TGZ" "$PY_TARBALL"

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
