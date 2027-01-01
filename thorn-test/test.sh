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
expected="$PWD/expected-files.txt"
shasum -a 256 "$patch"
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
"$thorn" install marrow-browser@0.9.0
bin="$THORN_HOME/profile/bin"
root=$(cd -P "$THORN_HOME/profile/outputs/marrow-browser" && pwd -P)
"$thorn" install marrow-browser
[[ "$root" == "$(cd -P "$THORN_HOME/profile/outputs/marrow-browser" && pwd -P)" ]]
(cd "$root" && find . -type f | sed 's|^\./||' | LC_ALL=C sort) > "$dest/installed-files.txt"
diff -u "$expected" "$dest/installed-files.txt"
while IFS= read -r f; do test -s "$root/$f"; done < "$expected"
cat "$dest/installed-files.txt"
for cmd in marrow marrowd; do
  lipo "$bin/$cmd" -verify_arch arm64
  otool -L "$bin/$cmd"
done
export MARROW_MASTER_KEY=$(openssl rand -hex 32)
marrow_cli() { "$bin/marrow" --socket "$sock" "$@"; }
test_site() {
  local url=$1 label=$2
  if ! marrow_cli open p1 "$url" --format markdown >"$dest/$label.json"; then
    cat "$dest/$label.json"
    return 1
  fi
  jq -c '{status,title,url,bytes}' "$dest/$label.json"
  jq -e '.status == 200 and (.title|length>0) and (.markdown|length>0)' "$dest/$label.json" >/dev/null || return 1
  marrow_cli screenshot p1 --native --out "$dest/$label.png" > "$dest/$label-shot.json" || return 1
  cat "$dest/$label-shot.json"
  jq -e '.ok and .width > 0 and .height > 0' "$dest/$label-shot.json" >/dev/null || return 1
  sips -g pixelWidth -g pixelHeight "$dest/$label.png"
}
default_iana=0
for mode in default apple; do
  if [[ "$mode" == apple ]]; then
    security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain >"$tmp/roots.pem"
    export SSL_CERT_FILE="$tmp/roots.pem"
  fi
  echo "TLS roots: $mode"
  sock="$tmp/$mode.sock"
  "$bin/marrowd" --socket "$sock" --vault "$tmp/$mode.db" --threads 2 >"$dest/$mode-daemon.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
  for i in {1..150}; do
    if [[ -S "$sock" ]]; then break; fi
    kill -0 "$pid"
    sleep 0.1
  done
  [[ -S "$sock" ]]
  marrow_cli profile create --count 1
  # IANA must work under the default certificate settings. Probe the other
  # sites and Apple roots separately for comparison with the previous run.
  test_site https://example.com/ "$mode-example" || echo "Example Domain probe failed ($mode)"
  if test_site https://www.iana.org/help/example-domains "$mode-iana" && [[ "$mode" == default ]]; then
    default_iana=1
  fi
  test_site https://github.com/ "$mode-github" || echo "GitHub probe failed ($mode)"
  kill "$pid"
  wait "$pid" || true
  trap - EXIT
done
[[ "$default_iana" == 1 ]]
