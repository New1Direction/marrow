#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p results
dest="$PWD/results"
exec > >(tee "$dest/run.log") 2>&1
sw_vers
uname -sm
[[ "$(uname -sm)" == 'Darwin arm64' ]]
xcrun --find clang
tmp=$(mktemp -d /tmp/marrow-test.XXXXXXXX)
patch="$PWD/marrow-browser.patch"
cd "$tmp"
curl -fsSL --retry 3 https://github.com/anomalyco/thorn/releases/download/v0.3.17/thorn-0.3.17-macos-arm64.tar.gz -o thorn.tgz
echo '58270fe3fb33e310f69fafaf15783db8f723d47ec72cb09f6f0644915460611b  thorn.tgz' | shasum -a 256 -c -
tar xzf thorn.tgz
thorn="$tmp/thorn-0.3.17-macos-arm64/thorn"
"$thorn" --version
git init -q registry
git -C registry fetch --depth=1 https://github.com/anomalyco/thorn-packages.git 0d818e3b2e87abb4a9ee49b55310185be87aba42
git -C registry checkout --detach FETCH_HEAD
git -C registry apply "$patch"
export HOME="$tmp/home" THORN_REGISTRY="$tmp/registry" THORN_HOME="$tmp/store" THORN_CACHE=0
mkdir "$HOME" "$THORN_HOME"
"$thorn" install marrow-browser@0.8.1
"$thorn" install marrow-browser
bin="$THORN_HOME/profile/bin"
for cmd in marrow marrowd; do
  lipo -verify_arch arm64 "$bin/$cmd"
  otool -L "$bin/$cmd"
done
export MARROW_MASTER_KEY=$(openssl rand -hex 32)
"$bin/marrowd" --socket "$tmp/m.sock" --vault "$tmp/vault.db" --threads 2 >"$dest/daemon.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..150}; do
  if [[ -S "$tmp/m.sock" ]]; then break; fi
  kill -0 "$pid"
  sleep 0.1
done
[[ -S "$tmp/m.sock" ]]
marrow_cli() { "$bin/marrow" --socket "$tmp/m.sock" "$@"; }
marrow_cli profile create --count 1
marrow_cli open p1 https://example.com/ --format markdown | tee "$dest/open.json"
jq -e '.status == 200 and .title == "Example Domain" and (.markdown | length > 0)' "$dest/open.json"
marrow_cli screenshot p1 --native --out "$dest/page.png" | tee "$dest/screenshot.json"
jq -e '.ok and .width > 0 and .height > 0' "$dest/screenshot.json"
sips -g pixelWidth -g pixelHeight "$dest/page.png"
