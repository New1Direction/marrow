#!/usr/bin/env bash
# Marrow 3-second installer: detects Linux OS/arch, downloads release tarball + SHA256SUMS,
# strictly verifies SHA-256 before extracting (fail-closed), installs marrow & marrowd (0755),
# and runs `marrow doctor`.
#
# Usage:
#   curl -fsSL https://new1direction.github.io/marrow/install.sh | bash
#   bash install.sh [--dry-run] [--version TAG] [--install-dir DIR] [--skip-doctor] [--help]
set -euo pipefail

REPO="New1Direction/marrow"
VERSION="${MARROW_VERSION:-latest}"
INSTALL_DIR="${MARROW_INSTALL_DIR:-${HOME}/.local/bin}"
BASE_URL="${MARROW_BASE_URL:-}"
DRY_RUN=0
SKIP_DOCTOR=0
TMP_DIR=""

usage() {
  cat <<'EOF'
Marrow installer

Usage:
  curl -fsSL https://new1direction.github.io/marrow/install.sh | bash
  install.sh [OPTIONS]

Options:
  --version TAG        Release version tag or "latest" (env: MARROW_VERSION, default: latest)
  --install-dir DIR    Destination bin directory (env: MARROW_INSTALL_DIR, default: $HOME/.local/bin)
  --dry-run            Print detected platform, URLs, and install plan without downloading
  --skip-doctor        Do not run `marrow doctor` after installation
  -h, --help           Show this help text and exit

Environment overrides:
  MARROW_VERSION       Version tag (e.g. v0.1.0) or "latest"
  MARROW_INSTALL_DIR   Install directory (default: $HOME/.local/bin)
  MARROW_BASE_URL      Custom base URL hosting marrow-<os>-<arch>.tar.gz and SHA256SUMS
EOF
}

die() {
  printf 'marrow install: error: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [ -n "${TMP_DIR}" ] && [ -d "${TMP_DIR}" ]; then
    rm -rf -- "${TMP_DIR}"
  fi
}
trap cleanup EXIT

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --skip-doctor)
      SKIP_DOCTOR=1
      shift
      ;;
    --version)
      [ "$#" -ge 2 ] || die "--version requires a value"
      VERSION="$2"
      shift 2
      ;;
    --install-dir)
      [ "$#" -ge 2 ] || die "--install-dir requires a value"
      INSTALL_DIR="$2"
      shift 2
      ;;
    *)
      printf 'marrow install: unknown option: %s (see --help)\n' "$1" >&2
      exit 2
      ;;
  esac
done

detect_os() {
  local raw_os
  raw_os="$(uname -s)"
  case "${raw_os}" in
    Linux)
      printf 'linux\n'
      ;;
    Darwin)
      cat >&2 <<'EOF'
marrow install: macOS is not directly supported as a native host binary.
Marrow runs natively on Linux (x86_64 and aarch64/arm64).

To run Marrow on macOS:
  1. Start a Linux VM or container (e.g. Colima, OrbStack, Lima, or Docker):
       colima start --arch aarch64 --vm-type vz
       colima ssh
  2. Run this installer inside the Linux environment:
       curl -fsSL https://new1direction.github.io/marrow/install.sh | bash
  Or build from source on Linux: https://github.com/New1Direction/marrow#build
EOF
      exit 1
      ;;
    *)
      die "unsupported operating system '${raw_os}' (Marrow supports Linux x86_64 and aarch64/arm64)"
      ;;
  esac
}

detect_arch() {
  local raw_arch
  raw_arch="$(uname -m)"
  case "${raw_arch}" in
    x86_64|amd64)
      printf 'x86_64\n'
      ;;
    aarch64|arm64)
      printf 'aarch64\n'
      ;;
    *)
      die "unsupported architecture '${raw_arch}' (Marrow supports x86_64 and aarch64/arm64)"
      ;;
  esac
}

fetch_to_file() {
  local url="$1"
  local dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --proto '=https,http' --output "${dest}" "${url}"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "${dest}" "${url}"
  else
    die "neither curl nor wget is installed; install curl and retry"
  fi
}

sha256_of_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file}" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file}" | awk '{print tolower($1)}'
  else
    die "neither sha256sum nor shasum is installed; refusing unverified installation"
  fi
}

OS="$(detect_os)"
ARCH="$(detect_arch)"
TARBALL="marrow-${OS}-${ARCH}.tar.gz"

if [ -n "${BASE_URL}" ]; then
  RESOLVED_BASE="${BASE_URL%/}"
elif [ "${VERSION}" = "latest" ]; then
  RESOLVED_BASE="https://github.com/${REPO}/releases/latest/download"
else
  RESOLVED_BASE="https://github.com/${REPO}/releases/download/${VERSION}"
fi

TARBALL_URL="${RESOLVED_BASE}/${TARBALL}"
SUMS_URL="${RESOLVED_BASE}/SHA256SUMS"

if [ "${DRY_RUN}" -eq 1 ]; then
  printf 'Marrow install dry-run\n'
  printf '  platform:    %s/%s\n' "${OS}" "${ARCH}"
  printf '  version:     %s\n' "${VERSION}"
  printf '  tarball_url: %s\n' "${TARBALL_URL}"
  printf '  sums_url:    %s\n' "${SUMS_URL}"
  printf '  install_dir: %s\n' "${INSTALL_DIR}"
  printf '  binaries:    marrow, marrowd (mode 0755)\n'
  printf '  verify:      strict SHA-256 checksum before extraction\n'
  exit 0
fi

command -v tar >/dev/null 2>&1 || die "tar is required to extract ${TARBALL}"
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
  die "neither sha256sum nor shasum is installed; refusing unverified installation"
fi

TMP_DIR="$(mktemp -d)"
SUMS_PATH="${TMP_DIR}/SHA256SUMS"
TARBALL_PATH="${TMP_DIR}/${TARBALL}"
EXTRACT_DIR="${TMP_DIR}/extract"

printf 'marrow install: downloading %s and SHA256SUMS...\n' "${TARBALL}" >&2
fetch_to_file "${SUMS_URL}" "${SUMS_PATH}" || die "failed to download ${SUMS_URL}"
fetch_to_file "${TARBALL_URL}" "${TARBALL_PATH}" || die "failed to download ${TARBALL_URL}"

EXPECTED_SHA="$(awk -v target="${TARBALL}" '
  $0 ~ /^[0-9A-Fa-f]{64}[[:space:]]+\*?[^[:space:]]+$/ {
    name = $2
    sub(/^\*/, "", name)
    sub(/^\.\//, "", name)
    if (name == target) {
      print tolower($1)
      exit 0
    }
  }
' "${SUMS_PATH}")"

if [ -z "${EXPECTED_SHA}" ]; then
  die "SHA256SUMS does not contain a valid checksum entry for ${TARBALL}; aborting without extracting"
fi

ACTUAL_SHA="$(sha256_of_file "${TARBALL_PATH}")"
if [ "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]; then
  die "SHA-256 checksum mismatch for ${TARBALL} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA}); aborting without extracting or installing"
fi

printf 'marrow install: SHA-256 verified (%s)\n' "${ACTUAL_SHA}" >&2

mkdir -p "${EXTRACT_DIR}"
tar -xzf "${TARBALL_PATH}" -C "${EXTRACT_DIR}"

find_binary() {
  local name="$1"
  if [ -f "${EXTRACT_DIR}/${name}" ] && [ ! -L "${EXTRACT_DIR}/${name}" ]; then
    printf '%s\n' "${EXTRACT_DIR}/${name}"
    return 0
  fi
  local match
  for match in "${EXTRACT_DIR}"/*/"${name}"; do
    if [ -f "${match}" ] && [ ! -L "${match}" ]; then
      printf '%s\n' "${match}"
      return 0
    fi
  done
  return 1
}

SRC_MARROW="$(find_binary marrow)" || die "archive ${TARBALL} does not contain regular binary 'marrow'"
SRC_MARROWD="$(find_binary marrowd)" || die "archive ${TARBALL} does not contain regular binary 'marrowd'"

mkdir -p "${INSTALL_DIR}"
cp "${SRC_MARROW}" "${INSTALL_DIR}/.marrow.tmp.$$"
chmod 0755 "${INSTALL_DIR}/.marrow.tmp.$$"
mv -f "${INSTALL_DIR}/.marrow.tmp.$$" "${INSTALL_DIR}/marrow"

cp "${SRC_MARROWD}" "${INSTALL_DIR}/.marrowd.tmp.$$"
chmod 0755 "${INSTALL_DIR}/.marrowd.tmp.$$"
mv -f "${INSTALL_DIR}/.marrowd.tmp.$$" "${INSTALL_DIR}/marrowd"

printf 'marrow install: installed marrow and marrowd to %s\n' "${INSTALL_DIR}" >&2

case ":${PATH:-}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    printf "marrow install: add to PATH: export PATH=\"%s:\$PATH\"\n" "${INSTALL_DIR}" >&2
    ;;
esac

if [ "${SKIP_DOCTOR}" -eq 0 ]; then
  "${INSTALL_DIR}/marrow" doctor
fi
