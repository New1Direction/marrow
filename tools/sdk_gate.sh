#!/usr/bin/env bash
# End-to-end verification gate for Phase 6 Track 4 Native SDKs:
#   - @marrow/sdk (TypeScript / JavaScript, zero runtime dependencies)
#   - marrow-browser (Python sync + async, zero runtime dependencies)
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
export PYTHONDONTWRITEBYTECODE=1
export MARROW_SDK_REQUIRE_PHASE6=1

if [ ! -x "$ROOT/build/marrowd" ] || [ ! -x "$ROOT/build/marrow" ]; then
  echo "=== Building marrow & marrowd ==="
  "$ROOT/tools/build.sh"
fi

TMP_WORK="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

echo "=== 1. Zero-dependency package & syntax checks ==="
node -e '
  const fs = require("node:fs");
  const pkg = JSON.parse(fs.readFileSync("sdk/js/package.json", "utf8"));
  if (pkg.name !== "@marrow/sdk") throw new Error("unexpected package name: " + pkg.name);
  if (pkg.license !== "Apache-2.0") throw new Error("unexpected license: " + pkg.license);
  if (pkg.type !== "module") throw new Error("expected ESM type=module");
  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) throw new Error("JS SDK must have zero runtime dependencies");
  if (!pkg.types) throw new Error("missing types field");
  console.log("ok   [pkg] @marrow/sdk package.json verified (0 runtime dependencies)");
'

python3 -c '
import pathlib, tomllib
with open("sdk/python/pyproject.toml", "rb") as f:
    data = tomllib.load(f)
proj = data["project"]
assert proj["name"] == "marrow-browser", proj["name"]
assert proj.get("dependencies", []) == [], proj.get("dependencies")
assert ">=3.10" in proj["requires-python"], proj["requires-python"]
for pyfile in sorted(pathlib.Path("sdk/python").rglob("*.py")):
    compile(pyfile.read_text(encoding="utf-8"), str(pyfile), "exec")
print("ok   [pkg] marrow-browser pyproject.toml & syntax verified (0 runtime dependencies)")
'

echo "=== 2. JS SDK end-to-end gate (@marrow/sdk) ==="
node "$ROOT/sdk/js/test/sdk.test.mjs"

echo "=== 3. JS SDK swarm example ==="
node "$ROOT/sdk/js/examples/swarm.mjs"

echo "=== 4. JS SDK npm pack --dry-run ==="
(
  cd "$ROOT/sdk/js"
  npm pack --dry-run --cache "$TMP_WORK/npm-cache"
)

echo "=== 5. Python SDK end-to-end gate (marrow-browser sync + async) ==="
PYTHONPATH="$ROOT/sdk/python" python3 "$ROOT/sdk/python/tests/test_sdk.py"

echo "=== 6. Python SDK swarm example ==="
PYTHONPATH="$ROOT/sdk/python" python3 "$ROOT/sdk/python/examples/swarm.py"

echo "=== SDK Gate PASSED ==="
