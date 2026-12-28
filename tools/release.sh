#!/usr/bin/env bash
# Reproducible local release build & packaging verification.
# Produces stripped binaries + SHA-256 checksums + @marrow/connectors tarball verification in build/dist/.
# Usage: tools/release.sh [--check] [--clean] [--skip-build]
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
DIST="$ROOT/build/dist"

CHECK=0
CLEAN=0
SKIP_BUILD=0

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
  if [ "$CLEAN" -eq 1 ]; then
    rm -rf "$DIST"
  fi
}
trap cleanup_on_exit EXIT

mkdir -p "$ROOT/build"
if [ "$SKIP_BUILD" -eq 0 ] || [ ! -x "$ROOT/build/marrow" ] || [ ! -x "$ROOT/build/marrowd" ]; then
  blood build marrow.main -o "$ROOT/build/marrow" >"$ROOT/build/marrow.log" 2>&1 || { cat "$ROOT/build/marrow.log" >&2; exit 1; }
  blood build marrow.daemon.main -o "$ROOT/build/marrowd" >"$ROOT/build/marrowd.log" 2>&1 || { cat "$ROOT/build/marrowd.log" >&2; exit 1; }
fi

rm -rf "$DIST"
mkdir -p "$DIST"

cp "$ROOT/build/marrow" "$DIST/marrow"
cp "$ROOT/build/marrowd" "$DIST/marrowd"
chmod 0755 "$DIST/marrow" "$DIST/marrowd"

UNSTRIP_MARROW=$(wc -c < "$DIST/marrow" | tr -d ' ')
UNSTRIP_MARROWD=$(wc -c < "$DIST/marrowd" | tr -d ' ')

strip "$DIST/marrow" "$DIST/marrowd"

STRIP_MARROW=$(wc -c < "$DIST/marrow" | tr -d ' ')
STRIP_MARROWD=$(wc -c < "$DIST/marrowd" | tr -d ' ')

# Verify stripped binaries execute cleanly.
"$DIST/marrow" --help >/dev/null
"$DIST/marrowd" --help >/dev/null

# Verify @marrow/connectors npm pack dry-run & tarball contents.
DRY_JSON="$(cd "$ROOT/connectors" && npm pack --dry-run --json)"
printf '%s\n' "$DRY_JSON" > "$DIST/connectors-pack-dry-run.json"

node -e '
const fs = require("fs");
const arr = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (!Array.isArray(arr) || arr.length !== 1) throw new Error("expected 1 pack entry");
const pkg = arr[0];
if (pkg.name !== "@marrow/connectors") throw new Error("unexpected package name: " + pkg.name);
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
' "$DIST/connectors-pack-dry-run.json"

# Also pack tarball into build/dist for checksum & archive validation.
TGZ_NAME="$(cd "$ROOT/connectors" && npm pack --pack-destination "$DIST" --silent | tail -n 1 | tr -d '\r')"
if [ -z "$TGZ_NAME" ] || [ ! -f "$DIST/$TGZ_NAME" ]; then
  echo "release.sh: failed to pack @marrow/connectors tarball" >&2
  exit 1
fi
TAR_LIST="$(tar -tzf "$DIST/$TGZ_NAME")"
grep -qx 'package/shared/index.mjs' <<< "$TAR_LIST"
grep -qx 'package/playwright/index.mjs' <<< "$TAR_LIST"
grep -qx 'package/puppeteer/index.mjs' <<< "$TAR_LIST"
grep -qx 'package/recodeing/manifest.json' <<< "$TAR_LIST"

# Generate and verify SHA-256 checksums.
(cd "$DIST" && sha256sum marrow marrowd "$TGZ_NAME" > SHA256SUMS && sha256sum -c SHA256SUMS >/dev/null)

if [ "$CHECK" -eq 1 ]; then
  MARROW_SHA=$(awk '$2=="marrow"{print $1}' "$DIST/SHA256SUMS")
  MARROWD_SHA=$(awk '$2=="marrowd"{print $1}' "$DIST/SHA256SUMS")
  TGZ_SHA=$(awk -v f="$TGZ_NAME" '$2==f{print $1}' "$DIST/SHA256SUMS")
  printf '{"ok":true,"dist":"build/dist","binaries":{"marrow":{"unstripped_bytes":%s,"stripped_bytes":%s,"sha256":"%s"},"marrowd":{"unstripped_bytes":%s,"stripped_bytes":%s,"sha256":"%s"}},"connectors":{"tarball":"%s","sha256":"%s","dry_run_ok":true}}\n' \
    "$UNSTRIP_MARROW" "$STRIP_MARROW" "$MARROW_SHA" \
    "$UNSTRIP_MARROWD" "$STRIP_MARROWD" "$MARROWD_SHA" \
    "$TGZ_NAME" "$TGZ_SHA"
fi
