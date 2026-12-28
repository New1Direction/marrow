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
  MARROW_VERSION       Version tag (e.g. v0.2.0) or "latest"
  MARROW_INSTALL_DIR   Install directory (default: $HOME/.local/bin)
  MARROW_BASE_URL      Custom base URL hosting marrow-[vX.Y.Z-]<os>-<arch>.tar.gz and SHA256SUMS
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
if [ "${ARCH}" = "aarch64" ]; then
  REL_ARCH="arm64"
  ALT_ARCH="arm64"
else
  REL_ARCH="x86_64"
  ALT_ARCH="amd64"
fi

if [ -n "${BASE_URL}" ]; then
  RESOLVED_BASE="${BASE_URL%/}"
elif [ "${VERSION}" = "latest" ]; then
  RESOLVED_BASE="https://github.com/${REPO}/releases/latest/download"
else
  RESOLVED_BASE="https://github.com/${REPO}/releases/download/${VERSION}"
fi

SUMS_URL="${RESOLVED_BASE}/SHA256SUMS"
if [ -n "${BASE_URL}" ]; then
  DRY_TARBALL="marrow-${OS}-${ARCH}.tar.gz"
elif [ "${VERSION}" = "latest" ]; then
  DRY_TARBALL="marrow-v<latest>-${OS}-${REL_ARCH}.tar.gz"
else
  DRY_TARBALL="marrow-${VERSION}-${OS}-${REL_ARCH}.tar.gz"
fi
TARBALL_URL="${RESOLVED_BASE}/${DRY_TARBALL}"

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

command -v tar >/dev/null 2>&1 || die "tar is required to extract release archive"
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
  die "neither sha256sum nor shasum is installed; refusing unverified installation"
fi

TMP_DIR="$(mktemp -d)"
SUMS_PATH="${TMP_DIR}/SHA256SUMS"
EXTRACT_DIR="${TMP_DIR}/extract"

printf 'marrow install: fetching SHA256SUMS...\n' >&2
fetch_to_file "${SUMS_URL}" "${SUMS_PATH}" || die "failed to download ${SUMS_URL}"

MATCH="$(awk -v os="${OS}" -v a1="${ARCH}" -v a2="${ALT_ARCH}" -v ver="${VERSION}" '
  $0 ~ /^[0-9A-Fa-f]{64}[[:space:]]+\*?[^[:space:]]+$/ {
    name = $2
    sub(/^\*/, "", name)
    sub(/^\.\//, "", name)
    if (index(name, "/") > 0 || index(name, "..") > 0) next
    if (name == "marrow-" os "-" a1 ".tar.gz" || name == "marrow-" os "-" a2 ".tar.gz") {
      print tolower($1), name
      exit 0
    }
    if (ver != "latest") {
      if (name == "marrow-" ver "-" os "-" a1 ".tar.gz" || name == "marrow-" ver "-" os "-" a2 ".tar.gz") {
        print tolower($1), name
        exit 0
      }
    } else {
      if (name ~ ("^marrow-v[0-9]+\\.[0-9]+\\.[0-9]+([-.][A-Za-z0-9.]+)?-" os "-(" a1 "|" a2 ")\\.tar\\.gz$")) {
        print tolower($1), name
        exit 0
      }
    }
  }
' "${SUMS_PATH}")"

if [ -z "${MATCH}" ]; then
  die "SHA256SUMS does not contain a valid checksum entry for ${OS}/${ARCH} (${VERSION}); aborting without extracting"
fi

EXPECTED_SHA="${MATCH%% *}"
TARBALL="${MATCH#* }"
TARBALL_URL="${RESOLVED_BASE}/${TARBALL}"
TARBALL_PATH="${TMP_DIR}/${TARBALL}"

printf 'marrow install: downloading %s...\n' "${TARBALL}" >&2
fetch_to_file "${TARBALL_URL}" "${TARBALL_PATH}" || die "failed to download ${TARBALL_URL}"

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
