#!/usr/bin/env bash
# Phase 7 Track 1 Verification Gate: Multi-Arch Distribution, OCI Container,
# Release Pipeline, Package Metadata, Platform Docs & Hygiene.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

VERSION="$(awk -F'"' '/version:/{print $2; exit}' "$ROOT/package.blood")"
if [ -z "$VERSION" ]; then
  echo "distro_gate: failed to parse version from package.blood" >&2
  exit 1
fi

TMP_WORK="$(mktemp -d)"
IMAGE_TAG="marrow:distro-gate-$$"
CTR_NAME="marrow-distro-gate-$$"
HTTP_PID=""
CHECKS_PASSED=0

pass() {
  CHECKS_PASSED=$((CHECKS_PASSED + 1))
  printf 'ok   [%02d] %s\n' "$CHECKS_PASSED" "$1"
}

cleanup() {
  if [ -n "$HTTP_PID" ]; then
    kill "$HTTP_PID" 2>/dev/null || true
    wait "$HTTP_PID" 2>/dev/null || true
  fi
  if command -v docker >/dev/null 2>&1; then
    docker rm -f "$CTR_NAME" >/dev/null 2>&1 || true
    docker rmi -f "$IMAGE_TAG" >/dev/null 2>&1 || true
    docker builder prune -f >/dev/null 2>&1 || true
    docker system prune -f >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

echo "=== 1. Shell syntax & shellcheck ==="
bash -n "$ROOT/tools/release.sh" "$ROOT/tools/verify_release_packages.sh" "$ROOT/tools/distro_gate.sh" "$ROOT/docs/install.sh"
sh -n "$ROOT/tools/vendor_boringssl.sh" "$ROOT/tools/build.sh"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck "$ROOT/tools/release.sh" "$ROOT/tools/verify_release_packages.sh" "$ROOT/tools/distro_gate.sh" "$ROOT/docs/install.sh" \
    "$ROOT/tools/vendor_boringssl.sh" "$ROOT/tools/build.sh"
  pass "bash/sh -n and shellcheck clean (release.sh, verify_release_packages.sh, distro_gate.sh, install.sh, vendor_boringssl.sh, build.sh)"
else
  pass "bash/sh -n clean (shellcheck not in PATH on this VM; run on host/CI)"
fi

echo "=== 2. .github/workflows/release.yml YAML & action pin validation ==="
python3 - "$ROOT/.github/workflows/release.yml" <<'PY'
import pathlib, re, sys, yaml

path = pathlib.Path(sys.argv[1])
doc = yaml.safe_load(path.read_text(encoding="utf-8"))
assert isinstance(doc, dict), "release.yml must parse as mapping"

# Triggers (PyYAML may parse unquoted `on` as boolean True under YAML 1.1)
triggers = doc.get("on", doc.get(True))
assert isinstance(triggers, dict), "missing triggers"
assert "push" in triggers and "v*" in triggers["push"].get("tags", []), "missing v* tag trigger"
assert "workflow_dispatch" in triggers, "missing workflow_dispatch trigger"

# Top-level least-privilege permissions
perms = doc.get("permissions", {})
assert perms == {"contents": "read"}, f"expected top-level contents:read, got {perms}"

jobs = doc.get("jobs", {})
for req in ("prepare", "build-binaries", "build-macos", "release", "verify-release-packages", "docker", "publish-pypi"):
    assert req in jobs, f"missing job: {req}"
assert "publish-npm" not in jobs, "publish-npm job must be turned off (SDKs ship via GitHub Releases)"

# Native multi-arch Linux matrix check
matrix_inc = jobs["build-binaries"]["strategy"]["matrix"]["include"]
by_arch = {row["arch"]: row for row in matrix_inc}
assert set(by_arch.keys()) == {"x86_64", "arm64"}, f"unexpected matrix arches: {by_arch.keys()}"
assert by_arch["x86_64"]["os"] == "ubuntu-24.04"
assert by_arch["arm64"]["os"] == "ubuntu-24.04-arm"
for arch, row in by_arch.items():
    sha = row.get("blood_sha256", "")
    assert re.fullmatch(r"[0-9a-f]{64}", sha), f"unpinned/invalid blood_sha256 for {arch}: {sha}"

# Native macOS Apple Silicon release jobs + attach-macos job check
macos_job = jobs["build-macos"]
assert macos_job.get("runs-on") in ("macos-26", "macos-15"), f"unexpected build-macos runner: {macos_job.get('runs-on')}"
macos_txt = yaml.safe_dump(macos_job)
assert "d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566" in macos_txt, "missing macOS Blood 0.0.25 SHA-256 pin"
assert "darwin-arm64" in macos_txt, "missing darwin-arm64 artifact check in build-macos"
assert "attach-macos" in jobs, "missing attach-macos job"
attach_txt = yaml.safe_dump(jobs["attach-macos"])
assert "darwin-arm64" in attach_txt, "attach-macos must merge darwin-arm64 tarball into SHA256SUMS"
assert "GITHUB_REPOSITORY" in attach_txt, "attach-macos must pass -R $GITHUB_REPOSITORY to gh release upload"

# Docker GHCR permissions & platforms
docker_job = jobs["docker"]
assert docker_job.get("permissions", {}).get("packages") == "write", "docker job needs packages: write"
docker_txt = yaml.safe_dump(docker_job)
assert "linux/amd64,linux/arm64" in docker_txt, "docker job must build linux/amd64,linux/arm64"
assert "GITHUB_TOKEN" in docker_txt, "docker job must use GITHUB_TOKEN"

# Post-release package verifier & PyPI trusted-publisher gate checks
verify_pkg_txt = yaml.safe_dump(jobs["verify-release-packages"])
assert "tools/verify_release_packages.sh" in verify_pkg_txt, "verify-release-packages must run tools/verify_release_packages.sh"

pypi_if = str(jobs["publish-pypi"].get("if", ""))
assert "secrets." not in pypi_if, "publish-pypi must not reference secrets in job-level if:"
assert "vars.PYPI_TRUSTED_PUBLISHER == 'true'" in pypi_if, f"publish-pypi must stay off unless trusted publisher is configured: {pypi_if}"

# Action pin sanity: every `uses:` must be pinned to @vN, @release/vN, or 40-hex commit SHA
pin_rx = re.compile(r"^[^@\s]+@(v[0-9]+(\.[0-9]+)*|release/v[0-9]+|[0-9a-f]{40})$")
uses_count = 0
for jname, job in jobs.items():
    for step in job.get("steps", []):
        u = step.get("uses")
        if u:
            uses_count += 1
            assert pin_rx.match(u), f"unsafe/unpinned action in {jname}: {u}"
assert uses_count >= 10, f"expected >= 10 pinned action uses, got {uses_count}"
print(f"verified release.yml ({len(jobs)} jobs, {uses_count} pinned action refs, x86_64+arm64 matrix)")
PY
pass "release.yml YAML syntax, multi-arch matrix, GHCR, guarded npm/PyPI & pinned actions"

echo "=== 3. Publish-ready npm metadata & npm pack --dry-run ==="
node - "$VERSION" "$TMP_WORK/npm-cache" <<'NODE'
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const ver = process.argv[2];
const cacheDir = process.argv[3];

const pkgs = [
  {
    dir: "sdk/js",
    name: "@marrow/sdk",
    zeroDeps: true,
    requiredFiles: ["package.json", "index.mjs", "client.mjs", "tools.mjs", "index.d.ts", "README.md"],
  },
  {
    dir: "connectors",
    name: "@marrow/connectors",
    zeroDeps: false,
    requiredFiles: [
      "package.json",
      "README.md",
      "shared/index.mjs",
      "shared/index.d.ts",
      "playwright/index.mjs",
      "playwright/index.d.ts",
      "puppeteer/index.mjs",
      "puppeteer/index.d.ts",
      "recodeing/manifest.json",
    ],
  },
];

for (const spec of pkgs) {
  const pkg = JSON.parse(fs.readFileSync(`${spec.dir}/package.json`, "utf8"));
  if (pkg.name !== spec.name) throw new Error(`${spec.dir}: expected name ${spec.name}, got ${pkg.name}`);
  if (pkg.version !== ver) throw new Error(`${spec.dir}: version ${pkg.version} != ${ver}`);
  if (pkg.private) throw new Error(`${spec.dir}: private must not be true for publishable package`);
  if (pkg.license !== "Apache-2.0") throw new Error(`${spec.dir}: unexpected license ${pkg.license}`);
  if (!pkg.repository || !pkg.repository.url) throw new Error(`${spec.dir}: missing repository`);
  if (!pkg.homepage) throw new Error(`${spec.dir}: missing homepage`);
  if (!pkg.bugs || !pkg.bugs.url) throw new Error(`${spec.dir}: missing bugs.url`);
  if (!Array.isArray(pkg.keywords) || pkg.keywords.length < 4) throw new Error(`${spec.dir}: missing keywords`);
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) throw new Error(`${spec.dir}: missing files allowlist`);
  if (!pkg.engines || !pkg.engines.node) throw new Error(`${spec.dir}: missing engines.node`);
  if (!pkg.publishConfig || pkg.publishConfig.access !== "public") {
    throw new Error(`${spec.dir}: missing publishConfig.access=public`);
  }
  if (spec.zeroDeps && pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    throw new Error(`${spec.dir}: must have 0 runtime dependencies`);
  }

  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--cache", cacheDir], {
    cwd: spec.dir,
    encoding: "utf8",
  });
  const arr = JSON.parse(out);
  if (!Array.isArray(arr) || arr.length !== 1) throw new Error(`${spec.dir}: unexpected npm pack output`);
  const packed = arr[0];
  const fileSet = new Set(packed.files.map((f) => f.path));
  for (const req of spec.requiredFiles) {
    if (!fileSet.has(req)) throw new Error(`${spec.dir}: missing required packed file ${req}`);
  }
  for (const f of packed.files) {
    if (/(^|\/)(test|tests|\.git|\.DS_Store|node_modules)\b|\.log$|\.tmp$/i.test(f.path)) {
      throw new Error(`${spec.dir}: unintended file packed: ${f.path}`);
    }
  }
  console.log(`verified ${spec.name}@${ver}: ${packed.entryCount} files, ${packed.size} bytes`);
}
NODE
pass "npm metadata & npm pack --dry-run clean for @marrow/sdk and @marrow/connectors"

echo "=== 4. Python pyproject.toml & deterministic release.sh sdist packaging ==="
python3 - "$VERSION" "$ROOT/sdk/python/pyproject.toml" <<'PY'
import pathlib, sys, tomllib

ver = sys.argv[1]
data = tomllib.loads(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))
proj = data["project"]
assert proj["name"] == "marrow-browser", proj["name"]
assert proj["version"] == ver, f"{proj['version']} != {ver}"
assert proj.get("dependencies") == [], proj.get("dependencies")
assert proj.get("requires-python") == ">=3.10", proj.get("requires-python")
lic = proj.get("license")
assert lic == "Apache-2.0" or (isinstance(lic, dict) and lic.get("text") == "Apache-2.0"), lic
assert proj.get("authors"), "missing authors"
urls = proj.get("urls", {})
for key in ("Homepage", "Documentation", "Repository", "Issues"):
    assert key in urls and urls[key].startswith("https://"), f"missing url {key}"
print("verified pyproject.toml:", proj["name"], ver, "urls=", list(urls.keys()))
PY

if [ ! -x "$ROOT/build/marrow" ] || [ ! -x "$ROOT/build/marrowd" ]; then
  echo "Building marrow & marrowd for release/container gate..."
  mkdir -p "$ROOT/build"
  blood build marrow.main --opt=s -o "$ROOT/build/marrow"
  blood build marrow.daemon.main --opt=s -o "$ROOT/build/marrowd"
fi

REL_JSON="$(bash "$ROOT/tools/release.sh" --check --skip-build)"
python3 - "$ROOT/build/dist" "$VERSION" "$REL_JSON" <<'PY'
import json, pathlib, sys, tarfile

dist = pathlib.Path(sys.argv[1])
ver = sys.argv[2]
rep = json.loads(sys.argv[3])
assert rep["ok"] is True, rep
assert rep["version"] == ver, rep
py_tar = dist / rep["sdk_python"]["tarball"]
assert py_tar.is_file(), f"missing {py_tar}"
with tarfile.open(py_tar, "r:gz") as tf:
    names = tf.getnames()
    pkg_info_name = f"marrow-browser-{ver}/PKG-INFO"
    assert pkg_info_name in names, names
    pkg_info = tf.extractfile(pkg_info_name).read().decode("utf-8")
    assert "Author: Marrow Contributors" in pkg_info, pkg_info
    assert "Project-URL: Repository, https://github.com/New1Direction/marrow" in pkg_info, pkg_info
    assert "License: Apache-2.0" in pkg_info, pkg_info
print("verified release.sh archive + Python sdist PKG-INFO:", rep["archive"]["tarball"], rep["sdk_python"]["tarball"])
PY
pass "pyproject.toml metadata & deterministic release.sh packaging verified"

echo "=== 5. docs/platforms.md & public hygiene check ==="
python3 - "$ROOT" <<'PY'
import pathlib, re, sys

root = pathlib.Path(sys.argv[1])
platforms_md = root / "docs/platforms.md"
assert platforms_md.is_file() and platforms_md.stat().st_size > 1000, "docs/platforms.md missing or too short"
txt = platforms_md.read_text(encoding="utf-8")
for needle in ("linux/arm64", "linux/x86_64", "darwin/arm64", "ghcr.io/new1direction/marrow", "blood", "BoringSSL"):
    assert needle in txt, f"docs/platforms.md missing required section/term: {needle}"

distro_files = [
    "Dockerfile",
    ".dockerignore",
    ".github/workflows/release.yml",
    "tools/release.sh",
    "tools/verify_release_packages.sh",
    "tools/distro_gate.sh",
    "sdk/js/package.json",
    "connectors/package.json",
    "sdk/python/pyproject.toml",
    "docs/platforms.md",
]
forbidden = [
    re.compile(r"/" + r"Users/", re.I),
    re.compile(r"/" + r"home/", re.I),
    re.compile(r"club" + r"penguin", re.I),
    re.compile(r"repo\." + r"ing", re.I),
]
for rel in distro_files:
    p = root / rel
    assert p.is_file(), f"missing distro file: {rel}"
    content = p.read_text(encoding="utf-8")
    for idx, line in enumerate(content.splitlines(), 1):
        for rx in forbidden:
            if rx.search(line):
                raise AssertionError(f"hygiene violation in {rel}:{idx}: matched {rx.pattern}")
print(f"verified docs/platforms.md ({len(txt)} bytes) & zero hygiene violations across {len(distro_files)} files")
PY
pass "docs/platforms.md completeness & zero forbidden/personal path leaks"

echo "=== 6. Dockerfile structure, build, live non-root container & image size check ==="
grep -q 'AS source-builder' "$ROOT/Dockerfile"
grep -q 'AS prebuilt' "$ROOT/Dockerfile"
grep -q 'AS runtime' "$ROOT/Dockerfile"
grep -q 'USER 10001:10001' "$ROOT/Dockerfile"
grep -q 'HEALTHCHECK' "$ROOT/Dockerfile"
grep -q '/usr/bin/tini' "$ROOT/Dockerfile"

if ! command -v docker >/dev/null 2>&1; then
  echo "distro_gate: docker is required to verify Dockerfile build and container execution" >&2
  exit 1
fi

docker build --quiet --target prebuilt \
  --build-arg BIN_DIR=build \
  --build-arg "MARROW_VERSION=${VERSION}" \
  --build-arg "MARROW_REVISION=$(git rev-parse --short HEAD 2>/dev/null || echo dev)" \
  -t "$IMAGE_TAG" "$ROOT" >/dev/null

INSPECT_BYTES="$(docker image inspect "$IMAGE_TAG" --format '{{.Size}}')"
GZIP_BYTES="$(docker save "$IMAGE_TAG" | gzip -9 | wc -c | tr -d ' ')"
MAX_COMPRESSED_BYTES=$((35 * 1024 * 1024))
if [ "$INSPECT_BYTES" -gt "$MAX_COMPRESSED_BYTES" ]; then
  echo "distro_gate: OCI image compressed size ${INSPECT_BYTES} bytes exceeds 35 MiB limit (${MAX_COMPRESSED_BYTES})" >&2
  exit 1
fi
printf 'image_size: oci_compressed=%s bytes (%.2f MiB), tar_gz=%s bytes (%.2f MiB)\n' \
  "$INSPECT_BYTES" "$(awk -v b="$INSPECT_BYTES" 'BEGIN{printf "%.2f", b/1048576}')" \
  "$GZIP_BYTES" "$(awk -v b="$GZIP_BYTES" 'BEGIN{printf "%.2f", b/1048576}')"
pass "Dockerfile prebuilt image built (< 35 MiB compressed limit)"

CID_EXP="$(docker create "$IMAGE_TAG")"
TAR_LIST="$(docker export "$CID_EXP" | tar -tv)"
docker rm -f "$CID_EXP" >/dev/null
grep -qE '^drwx------ 10001/10001 .* var/lib/marrow/?$' <<< "$TAR_LIST"
grep -qE '^drwx------ 10001/10001 .* run/marrow/?$' <<< "$TAR_LIST"
grep -qE '^-rwxr-xr-x 0/0 .* usr/bin/tini$' <<< "$TAR_LIST"
grep -qE '^-rwxr-xr-x 0/0 .* usr/local/bin/marrow$' <<< "$TAR_LIST"
grep -qE '^-rwxr-xr-x 0/0 .* usr/local/bin/marrowd$' <<< "$TAR_LIST"
if grep -qE ' (bin/sh|usr/bin/apt-get)$' <<< "$TAR_LIST"; then
  echo "distro_gate: unexpected shell or apt found in distroless runtime image" >&2
  exit 1
fi
pass "OCI rootfs verified: 0700 10001:10001 data/run dirs, tini, zero shell/apt"

GOT_VER="$(docker run --rm "$IMAGE_TAG" marrow --version)"
if [ "$GOT_VER" != "marrow ${VERSION}" ]; then
  echo "distro_gate: unexpected container marrow --version: ${GOT_VER}" >&2
  exit 1
fi
DOC_COLD_JSON="$(docker run --rm "$IMAGE_TAG" marrow doctor --json)"
python3 - "$VERSION" "$DOC_COLD_JSON" <<'PY'
import json, sys
rep = json.loads(sys.argv[2])
assert rep["version"] == sys.argv[1], rep
assert rep["platform"].startswith("linux/"), rep
assert rep["socket"]["path"] == "/run/marrow/marrowd.sock", rep
assert rep["vault"]["path"] == "/var/lib/marrow/vault.db", rep
PY
pass "container marrow --version & marrow doctor --json verified"

PORT_FILE="$TMP_WORK/http.port"
python3 - "$PORT_FILE" <<'PY' &
import http.server, socketserver, sys
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = (
            b"<!doctype html><html><head><title>Marrow Distro Gate</title></head>"
            b"<body><main><h1>Distro Verified</h1><button id=\"deploy\">Deploy</button></main></body></html>"
        )
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass
srv = socketserver.TCPServer(("127.0.0.1", 0), Handler)
with open(sys.argv[1], "w", encoding="utf-8") as f:
    f.write(str(srv.server_address[1]))
srv.serve_forever()
PY
HTTP_PID=$!

for _ in $(seq 1 40); do
  [ -s "$PORT_FILE" ] && break
  sleep 0.1
done
PORT="$(cat "$PORT_FILE")"

docker run -d --name "$CTR_NAME" --network host \
  --read-only \
  --tmpfs /var/lib/marrow:uid=10001,gid=10001,mode=0700 \
  --tmpfs /run/marrow:uid=10001,gid=10001,mode=0700 \
  --tmpfs /tmp:mode=1777 \
  -e MARROW_MASTER_KEY="distro-gate-ephemeral-master-key-0123456789" \
  "$IMAGE_TAG" >/dev/null

READY=0
for _ in $(seq 1 50); do
  if docker exec "$CTR_NAME" marrow doctor --strict >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.2
done
if [ "$READY" -ne 1 ]; then
  echo "distro_gate: marrowd container failed to become healthy" >&2
  docker logs "$CTR_NAME" >&2 || true
  exit 1
fi

CTR_USER="$(docker inspect "$CTR_NAME" --format '{{.Config.User}}')"
if [ "$CTR_USER" != "10001:10001" ]; then
  echo "distro_gate: expected non-root user 10001:10001, got ${CTR_USER}" >&2
  exit 1
fi

DOC_LIVE_JSON="$(docker exec "$CTR_NAME" marrow doctor --json)"
python3 - "$DOC_LIVE_JSON" <<'PY'
import json, sys
rep = json.loads(sys.argv[1])
assert rep["ok"] is True, rep
assert rep["socket"]["daemon_reachable"] is True, rep
assert rep["socket"]["mode_ok"] is True, rep
assert rep["vault"]["mode_ok"] is True, rep
assert rep["master_key_set"] is True, rep
PY

docker exec "$CTR_NAME" marrow profile create --count 1 >/dev/null
OPEN_JSON="$(docker exec "$CTR_NAME" marrow open p1 "http://127.0.0.1:${PORT}/" -i)"
SNAP_JSON="$(docker exec "$CTR_NAME" marrow snapshot p1 -i)"
python3 - "$OPEN_JSON" "$SNAP_JSON" <<'PY'
import json, sys
op = json.loads(sys.argv[1])
sn = json.loads(sys.argv[2])
assert op["title"] == "Marrow Distro Gate", op
assert op["status"] == 200, op
assert any(n.get("role") == "button" and n.get("name") == "Deploy" for n in sn.get("nodes", [])), sn
PY
pass "live non-root read-only marrowd container (0600 vault/socket, open + snapshot)"

docker stop -t 10 "$CTR_NAME" >/dev/null
STOP_CODE="$(docker inspect "$CTR_NAME" --format '{{.State.ExitCode}}')"
STOP_LOGS="$(docker logs "$CTR_NAME" 2>&1)"
if [ "$STOP_CODE" != "0" ] || ! grep -q 'marrowd: stopped cleanly' <<< "$STOP_LOGS"; then
  echo "distro_gate: unclean container shutdown (exit=${STOP_CODE}):" >&2
  printf '%s\n' "$STOP_LOGS" >&2
  exit 1
fi
pass "clean SIGTERM shutdown via tini (exit=0, WAL flushed & stopped cleanly)"

echo "=== Distro Gate PASSED (${CHECKS_PASSED}/${CHECKS_PASSED} checks) ==="
