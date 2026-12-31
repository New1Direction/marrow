# Marrow Platforms, Multi-Arch Builds & Distribution

This document records the empirically verified platform matrix, build requirements, container packaging, and release automation for Marrow (Blood `0.0.25` + BoringSSL + C11).

## Platform Support Matrix

| Target | Status | Distribution | Notes |
| --- | --- | --- | --- |
| `linux/arm64` (`aarch64-unknown-linux-gnu`) | **Supported (native)** | GitHub Releases (`marrow-v<ver>-linux-arm64.tar.gz`), `docs/install.sh`, `ghcr.io/new1direction/marrow`, source build | Primary dev & CI target (`ubuntu-24.04-arm`); glibc >= 2.38 for prebuilt Ubuntu 24.04 artifacts |
| `linux/x86_64` (`x86_64-unknown-linux-gnu`) | **Supported (native CI + cross-build)** | GitHub Releases (`marrow-v<ver>-linux-x86_64.tar.gz`), `docs/install.sh`, `ghcr.io/new1direction/marrow`, source build | Native CI on `ubuntu-24.04`; locally cross-built from ARM64 via Debian Trixie multiarch + `clang`/`lld` and verified under `qemu-x86_64` |
| `darwin/arm64` (`arm64-apple-darwin`, macOS Apple Silicon) | **Supported (native)** | GitHub Releases (`marrow-v<ver>-darwin-arm64.tar.gz`), `docs/install.sh`, `macos-15` CI, source build | Native Mach-O `arm64` binaries (`macos-15`+ deployment target), BoringSSL Mach-O static libs, system `libsqlite3` & `/etc/ssl/cert.pem`, verified via `tools/darwin_gate.sh` |
| JS/TS SDK (`@marrow/sdk`, `@marrow/connectors`) | **Cross-platform (Node.js >= 20)** | GitHub Releases (`https://github.com/New1Direction/marrow/releases/download/v0.8.0/marrow-sdk-0.8.0.tgz`, `https://github.com/New1Direction/marrow/releases/download/v0.8.0/marrow-connectors-0.8.0.tgz`) | Zero runtime dependencies (`@marrow/sdk`); talks to local Unix socket or remote TLS daemon; verified against `SHA256SUMS` |
| Python SDK (`marrow-browser`) | **Cross-platform (Python >= 3.10)** | GitHub Releases (`https://github.com/New1Direction/marrow/releases/download/v0.8.0/marrow-browser-0.8.0.tar.gz`) | Zero runtime dependencies; sync + async clients; verified against `SHA256SUMS` |

---

## 1. Empirical `linux/x86_64` Build & Verification Findings

Marrow's release pipeline (`.github/workflows/release.yml`) builds `linux/x86_64` **natively on `ubuntu-24.04`** and `linux/arm64` **natively on `ubuntu-24.04-arm`** using SHA-256-pinned Blood `0.0.25` binaries and `BLOOD_CPU=generic` for broad x86_64/arm64 CPU portability.

When building `linux/x86_64` locally on an ARM64 Linux host (e.g., Colima Ubuntu 24.04 ARM64), three approaches were empirically tested:

### A. Bare `blood build --target x86_64-unknown-linux-gnu` on ARM64 host (without cross-sysroot)
- **Observed result**: Blood's front-end and LLVM codegen compile Marrow's `.blood` code to `x86_64-unknown-linux-gnu` objects cleanly, then fail during native C compilation of `native/shim.c`:
  ```text
  /usr/include/stdint.h:26:10: fatal error: 'bits/libc-header-start.h' file not found
  ```
- **Why**: A stock Ubuntu ARM64 host has no `x86_64-linux-gnu` glibc sysroot, `libsqlite3-dev:amd64`, or `x86_64` `native/vendor/lib/lib{ssl,crypto}.a`.

### B. Executing `blood-0.0.25-linux-x86_64` directly inside `--platform linux/amd64` under QEMU 7.0.0
- **Observed result**: SHA-256 verification succeeds (`0c5e9087...`), then running `blood --version` under `/usr/bin/qemu-x86_64` (QEMU `7.0.0`, 2022) exits `127`:
  ```text
  blood: CPU ISA level is lower than required
  ```
  Setting `QEMU_CPU=max` or `QEMU_CPU=Haswell` produces TCG warnings (`TCG doesn't support requested feature: avx / avx2 / fma`) and the same exit `127`.
- **Why**: Upstream `blood-0.0.25-linux-x86_64` targets `x86-64-v3` (Intel Haswell / AMD Zen: AVX, AVX2, FMA). QEMU user-mode TCG did not implement AVX/AVX2 until QEMU `8.2`. Native `x86_64` runners (`ubuntu-24.04`) and QEMU >= `8.2` run it natively without issue.

### C. Native ARM64 Blood `0.0.25` Cross-Compile via Debian Trixie Multiarch + `clang`/`lld` (Implemented in `Dockerfile`)
- **How it works**: `Dockerfile`'s `source-builder` stage uses `FROM --platform=$BUILDPLATFORM debian:trixie-slim` so Blood `0.0.25` executes **natively** on the host architecture (zero QEMU during compilation!). When `BUILDARCH != TARGETARCH`:
  1. Enables Debian multiarch (`dpkg --add-architecture amd64`) and installs `lld`, `llvm`, `libc6-dev:amd64`, `libgcc-14-dev:amd64`, `libstdc++-14-dev:amd64`, and `libsqlite3-dev:amd64`.
  2. Cross-compiles pinned BoringSSL (`f24cd3cd5e22fcfda0080cfe2da127db5b26e8d3`) via CMake + Ninja + `clang --target=x86_64-linux-gnu` + `-fuse-ld=lld`.
  3. Invokes native ARM64 `blood build --target x86_64-unknown-linux-gnu` with `BLOOD_CPU=generic` and a `BLOOD_CC` wrapper (`x86_64-unknown-linux-gnu-clang` calling `clang --target=x86_64-linux-gnu -fuse-ld=lld "$@"`) as documented in Blood's `docs/targets.md`.
- **Measured results on 8-core ARM64 VM**:
  - Total `docker build --platform linux/amd64 --target runtime` time: **156 s** (26.8 s cross-BoringSSL + 67.3 s cross-Marrow).
  - Resulting stripped ELF binaries (`ELF64`, `Advanced Micro Devices X86-64`, baseline generic ISA):
    - `marrow`: **3.6 MiB** (~3.7 MB)
    - `marrowd`: **8.3 MiB** (~8.63 MB)
  - Resulting `linux/amd64` OCI container size: **16.69 MiB** compressed (`17,504,886` bytes), **16.56 MiB** tar.gz, **40.95 MiB** uncompressed rootfs.
  - **Live execution under `/usr/bin/qemu-x86_64` (QEMU 7.0.0)**:
    - `docker run --rm --platform linux/amd64 ... marrow --version` -> `marrow 0.2.0`
    - `docker run --rm --platform linux/amd64 ... marrow doctor --json` -> `"platform":"linux/x86_64"`
    - Live `marrowd` + `marrow doctor --strict` + `profile create` + `open` + `snapshot` + clean `SIGTERM` shutdown (`exit 0`, `marrowd: stopped cleanly`).
- **QEMU user-mode note (`MARROW_TUNED=1`)**: `native/net.c`'s `mw_low_memory()` sets `GLIBC_TUNABLES=glibc.malloc.tcache_count=7` and re-execs `/proc/self/exe` once on startup. Under `qemu-user` binfmt emulation, `/proc/self/exe` resolves to `/usr/bin/qemu-x86_64`, causing re-exec to fail with `qemu: unknown option 'socket'`. Our `Dockerfile` pre-sets `ENV GLIBC_TUNABLES="glibc.malloc.tcache_count=7"` and `ENV MARROW_TUNED="1"`, giving containers identical glibc tcache tuning with faster cold start and full `qemu-x86_64` compatibility.

### GLIBC Runtime Compatibility
- Binaries built on Ubuntu 24.04 (glibc 2.39) reference `GLIBC_2.38` symbols (`__isoc23_fscanf`, `fmod`, `fmodf`) and `GLIBCXX_3.4.20`.
- Required runtime shared libraries (`readelf -d`): `libc.so.6`, `libm.so.6`, `libsqlite3.so.0`, `libstdc++.so.6`, `libgcc_s.so.1`, and `/etc/ssl/certs/ca-certificates.crt`. (BoringSSL `libssl.a` and `libcrypto.a` are statically linked.)
- Compatible host distros for prebuilt Ubuntu 24.04 release tarballs: Ubuntu 24.04+, Debian 13 (`trixie`), Fedora 39+, Arch Linux, or any host with glibc >= 2.38. On older distros (e.g., Debian 12 `bookworm` with glibc 2.36), either run the OCI container (`ghcr.io/new1direction/marrow`) or compile from source.

---

## 2. Native `darwin/arm64` (macOS Apple Silicon) Support

Marrow builds and runs **100% natively on macOS 15+ Apple Silicon (`arm64-apple-darwin`)** using SHA-256-pinned `blood-0.0.25-macos-arm64.tar.gz` (`d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566`), Apple clang (`-std=c11 -Wall -Wextra -Werror`, 0 warnings), Mach-O `arm64` BoringSSL (`libssl.a`/`libcrypto.a`, `-DCMAKE_OSX_DEPLOYMENT_TARGET=15.0`), and system `libsqlite3` + `libc++`.

### Native macOS Architecture & Portability Shims
- **`package.blood`**: Declares `macos: Link` alongside `linux: Link`, compiling all 4 C11 shims (`native/shim.c`, `native/net.c`, `native/heavy.c`, `native/wasm.c`) and linking `ssl`, `crypto`, `sqlite3`, `c++`, `pthread`, and `m`.
- **`native/shim.c`**:
  - `mw_rss_bytes()` via Mach `task_info(mach_task_self(), MACH_TASK_BASIC_INFO, ...)`.
  - `mw_heap_bytes()` via `<malloc/malloc.h>` `malloc_zone_statistics(NULL, &stats)`.
  - `mw_uname_os()` / `mw_uname_arch()` emit `"darwin"` / `"arm64"` (`"platform": "darwin/arm64"` in `marrow doctor --json`).
- **`native/net.c`**:
  - Lock-free, async-signal-safe `O_CLOEXEC` self-pipes (`pipe()` + `fcntl(F_SETFL, O_NONBLOCK)` + `fcntl(F_SETFD, FD_CLOEXEC)`) backing `mw_event_*` and `mw_sem_*`, closing both read and write descriptors atomically in `mw_close()` (0 FD leaks).
  - Portable `socket()`/`accept()` + `FD_CLOEXEC`/`O_NONBLOCK`/`SO_NOSIGPIPE`, strict `0600` Unix domain socket binding (respecting macOS's 104-byte `sun_path`), canonical errno normalization across the FFI boundary, and macOS system CA root bundle loading (`/etc/ssl/cert.pem`, honoring `SSL_CERT_FILE` override and `SSL_CTX_set_default_verify_paths` fallback).
  - `RLIMIT_CORE = 0` coredump suppression in `mw_private_output()`, clean no-op `mw_low_memory()` / `mw_trim()` (preserving Linux `GLIBC_TUNABLES`, `mallopt`, and `malloc_trim`).
- **`native/heavy.c`**:
  - Async-signal-safe `kqueue` + parent-death pipe watchdog replacing Linux `PR_SET_PDEATHSIG`: monitors parent EOF (including abrupt `SIGKILL` of `marrowd`), `EVFILT_PROC` (`NOTE_EXIT`), and `SIGTERM`, terminating and reaping the browser's entire process group (`SIGTERM` -> `SIGKILL`) so zero Tier-3 orphans survive.
- **CLI & Packaging**:
  - `cli/doctor.blood` detects `darwin/arm64` and probes macOS Chrome/Chromium paths read-only (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, etc.).
  - `tools/vendor_boringssl.sh` supports Ninja or `Unix Makefiles` fallback, `sysctl -n hw.ncpu`, `-DCMAKE_OSX_DEPLOYMENT_TARGET=15.0`, and `strip -S` + `ranlib`.
  - `tools/release.sh` packages deterministic `0/0` `marrow-v<ver>-darwin-arm64.tar.gz` with `strip -x` + ad-hoc `codesign --force --sign -` and `shasum -a 256` verification.
  - `docs/install.sh` supports native `Darwin` (`arm64`/`aarch64` -> `darwin-arm64`) with strict pre-extraction SHA-256 verification.

### Measured Native `darwin/arm64` Artifacts & Verification
- **Stripped Mach-O `arm64` binaries**: `marrow` **2.54 MiB** (`2,661,760` B), `marrowd` **7.89 MiB** (`8,268,512` B); release tarball `marrow-v<ver>-darwin-arm64.tar.gz` **5.16 MiB** (`5,410,179` B).
- **Verification gate**: Run [`tools/darwin_gate.sh`](../tools/darwin_gate.sh) natively on macOS Apple Silicon (zero Docker, zero Colima) to verify `shellcheck`, Apple clang `-std=c11 -Wall -Wextra -Werror`, `Mach-O 64-bit executable arm64` binaries, native `blood test` (100% pass), `tools/release.sh --check`, and 30 end-to-end runtime & negative-control checks (`0600`/`0644` perms, HTML/JS/React/Wasm/Brotli, BoringSSL local H2 TLS + untrusted/wrong-host fail-closed + `/etc/ssl/cert.pem` outbound HTTPS, `checkpoint` `-32015`, `lease` `-32018`, `batch --record`/`--replay`, TLS `--listen` `-32019`, Tier-3 `SIGKILL` watchdog 0-orphan proof, `docs/install.sh` + tamper rejection, `fd_delta = 0`, and clean `SIGTERM` shutdown).

### Installing or Building Natively on macOS Apple Silicon
```bash
# Option 1: 3-second native installer (downloads & SHA-256-verifies darwin-arm64 tarball)
curl -fsSL https://new1direction.github.io/marrow/install.sh | bash

# Option 2: Build from source on macOS Apple Silicon (needs Xcode CLT, cmake, go, Blood 0.0.25)
sh tools/vendor_boringssl.sh native/vendor
blood pkg fetch
sh tools/build.sh
bash tools/darwin_gate.sh
```

> **Intel macOS (`darwin/x86_64`)**: Prebuilt macOS binaries target Apple Silicon (`darwin/arm64`). On Intel Macs, run the multi-arch OCI container (`ghcr.io/new1direction/marrow:latest`) or build from source.

---

## 3. Minimal Production Multi-Arch OCI Container (`ghcr.io/new1direction/marrow`)

The root [`Dockerfile`](../Dockerfile) builds a hardened, minimal distroless container for both `linux/amd64` and `linux/arm64`:

- **Base image**: `gcr.io/distroless/cc-debian13` (glibc 2.41, `libstdc++6`, `libgcc_s`, `/etc/ssl/certs/ca-certificates.crt`) + only `libsqlite3.so.0` and `/usr/bin/tini`.
- **Minimal attack surface**: Zero shell (`/bin/sh`), zero package manager (`apt`), zero curl/wget.
- **Security hardening**:
  - Non-root user `marrow` (`UID 10001`, `GID 10001`).
  - Private `0700` data (`/var/lib/marrow`) and runtime (`/run/marrow`) directories owned by `10001:10001`.
  - Compatible with `--read-only` root filesystem + `0700` tmpfs/volumes.
  - `marrowd` creates `vault.db` and `marrowd.sock` with strict `0600` permissions.
- **Lifecycle & health**:
  - PID 1 signal forwarding and zombie reaping via `ENTRYPOINT ["/usr/bin/tini", "--"]`; `docker stop` flushes SQLite WAL and exits `0` cleanly.
  - Native exec-form `HEALTHCHECK` running `["/usr/local/bin/marrow", "doctor", "--strict"]` (verified healthy in ~22 ms with zero shell dependency).

### Measured OCI Image Sizes (`v0.2.0`)

| Platform | Compressed OCI Size (`docker image inspect .Size`) | `docker save \| gzip -9` | Uncompressed Rootfs | Stripped `marrow` + `marrowd` |
| --- | --- | --- | --- | --- |
| `linux/arm64` | **17.09 MiB** (`17,915,725` B) | **16.83 MiB** (`17,652,391` B) | **50.13 MiB** (`52,568,576` B) | `3.32 MiB` + `7.44 MiB` |
| `linux/amd64` | **16.69 MiB** (`17,504,886` B) | **16.56 MiB** (`17,365,711` B) | **40.95 MiB** (`42,944,000` B) | `3.53 MiB` + `8.23 MiB` |

### Building Locally

```bash
# Default target (`runtime`): full reproducible build from source (supports native & cross-arch)
docker build -t marrow:local .
docker build --platform linux/amd64 -t marrow:amd64 .

# Fast packaging target (`prebuilt`): packages stripped host/CI binaries (< 5s)
docker build --target prebuilt --build-arg BIN_DIR=build -t marrow:prebuilt .
```

### Running in Production (Read-Only RootFS + Non-Root)

```bash
docker run -d --name marrowd \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges:true \
  --tmpfs /run/marrow:uid=10001,gid=10001,mode=0700 \
  --tmpfs /tmp:mode=1777 \
  -v marrow-vault:/var/lib/marrow \
  -e MARROW_MASTER_KEY="replace-with-strong-random-key-32-chars" \
  ghcr.io/new1direction/marrow:latest

# Inspect health & run CLI commands inside the container
docker exec marrowd marrow doctor --json
docker exec marrowd marrow profile create --count 1
docker exec marrowd marrow open p1 https://example.com -i
docker stop marrowd
```

---

## 4. Automated Release & Package Distribution Pipeline

[`.github/workflows/release.yml`](../.github/workflows/release.yml) runs automatically on `v*` git tags (and supports `workflow_dispatch` with `dry_run: true` by default):

1. **Native Multi-Arch Linux Binaries (`build-binaries`)**:
   - Matrix on `ubuntu-24.04` (`linux/x86_64`) and `ubuntu-24.04-arm` (`linux/arm64`).
   - Installs SHA-256-verified Blood `0.0.25`, builds cached pinned BoringSSL, compiles with `BLOOD_CPU=generic`, and runs [`tools/release.sh`](../tools/release.sh) `--check`.
2. **Native macOS Apple Silicon Binaries (`build-macos`)**:
   - Runs natively on `macos-15` (`darwin/arm64`) with SHA-256-verified `blood-0.0.25-macos-arm64.tar.gz`, cached Mach-O BoringSSL, `tools/release.sh --check`, and Mach-O `file`/`--version`/`doctor --json` verification.
3. **Unified GitHub Releases (`release`)**:
   - Merges `marrow-<TAG>-linux-x86_64.tar.gz`, `marrow-<TAG>-linux-arm64.tar.gz`, `marrow-<TAG>-darwin-arm64.tar.gz`, `marrow-sdk-<VER>.tgz`, `marrow-connectors-<VER>.tgz`, `marrow-browser-<VER>.tar.gz`, and a verified unified `SHA256SUMS` file compatible with [`docs/install.sh`](./install.sh) on both Linux and macOS.
4. **Multi-Arch GHCR Container (`docker`)**:
   - Smoke-tests the built `linux/amd64` non-root container (`marrow --version`, `marrow doctor --strict`, clean `docker stop`), then publishes `ghcr.io/new1direction/marrow:<TAG>`, `:<VER>`, and `:latest` (`linux/amd64,linux/arm64`) using native `GITHUB_TOKEN` (`packages: write`).
5. **Live Post-Release Package & Quickstart Verification (`verify-release-packages`)**:
   - Runs automatically after every published release (`tools/verify_release_packages.sh`): downloads `SHA256SUMS`, `marrow-sdk-<VER>.tgz`, `marrow-connectors-<VER>.tgz`, and `marrow-browser-<VER>.tar.gz` from the live GitHub Release URLs, checks every checksum, installs all three into clean folders, and runs the exact JS and Python README quickstarts against a real `marrowd`.
6. **Optional Trusted-Publisher PyPI Job (`publish-pypi`)**:
   - Stays completely off unless `vars.PYPI_TRUSTED_PUBLISHER == 'true'` is explicitly configured on the repository. There is no npm publish job; JS/TS packages ship strictly from GitHub Releases.

### Verification Gate

Run [`tools/distro_gate.sh`](../tools/distro_gate.sh) inside Linux with Docker to verify shell syntax/`shellcheck`, `release.yml` YAML & action pin integrity, `npm pack --dry-run` on `@marrow/sdk` and `@marrow/connectors`, Python sdist packaging, `docs/platforms.md` hygiene, and live non-root read-only OCI container execution with image size verification and automatic cleanup.
