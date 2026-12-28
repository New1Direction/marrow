# Marrow Platforms, Multi-Arch Builds & Distribution

This document records the empirically verified platform matrix, build requirements, container packaging, and release automation for Marrow (`v0.2.0`, Blood `0.0.25` + BoringSSL + C11).

## Platform Support Matrix

| Target | Status | Distribution | Notes |
| --- | --- | --- | --- |
| `linux/arm64` (`aarch64-unknown-linux-gnu`) | **Supported (native)** | GitHub Releases (`marrow-v<ver>-linux-arm64.tar.gz`), `ghcr.io/new1direction/marrow`, source build | Primary dev & CI target (`ubuntu-24.04-arm`); glibc >= 2.38 for prebuilt Ubuntu 24.04 artifacts |
| `linux/x86_64` (`x86_64-unknown-linux-gnu`) | **Supported (native CI + cross-build)** | GitHub Releases (`marrow-v<ver>-linux-x86_64.tar.gz`), `ghcr.io/new1direction/marrow`, source build | Native CI on `ubuntu-24.04`; locally cross-built from ARM64 via Debian Trixie multiarch + `clang`/`lld` and verified under `qemu-x86_64` |
| `darwin/arm64` (macOS Apple Silicon) | **Not yet native (Linux VM / OCI container)** | Run via Colima / OrbStack / Lima / Docker (`linux/arm64`) | Blood `0.0.25` supports `aarch64-apple-darwin` natively; Marrow's C11 platform shims (`shim.c`, `net.c`, `heavy.c`) and `package.blood` FFI block currently target Linux only (details below) |
| JS/TS SDK (`@marrow/sdk`, `@marrow/connectors`) | **Cross-platform (Node.js >= 20)** | npm / release `.tgz` tarballs | Zero runtime dependencies (`@marrow/sdk`); talks to local Unix socket or remote daemon |
| Python SDK (`marrow-browser`) | **Cross-platform (Python >= 3.10)** | PyPI / release `.tar.gz` sdist + pure-Python wheel | Zero runtime dependencies; sync + async clients |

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

## 2. Empirical Native `darwin/arm64` (macOS Apple Silicon) Probe

Probed on macOS Apple Silicon (`arm64-apple-darwin`, Apple clang `21.0.0`) using upstream `blood-0.0.25-macos-arm64.tar.gz` (SHA-256 `d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566`, `Mach-O 64-bit executable arm64`).

### What Works Natively Today
- **Blood `0.0.25` toolchain**: Runs natively on macOS 15+ Apple Silicon (`blood --version` -> `blood 0.0.25`, `blood pkg fetch` succeeds).
- **All Marrow `.blood` modules**: Type-check and compile to Mach-O `arm64` object files with zero Blood compiler errors.
- **Pure C11 Wasm runtime (`native/wasm.c`)**: Compiles cleanly under Apple clang `21.0.0` (`cc -std=c11 -Wall -Wextra -c native/wasm.c`) with 0 errors and 0 warnings.

### Exact Requirements for a Future Native `darwin/arm64` Port
1. **`package.blood` FFI block**: Currently declares only `linux: Link { ... }`. Blood `0.0.25` supports `Ffi.{common,macos,linux,windows}` (`darwin:` is rejected with `Ffi has no field 'darwin'`; `macos: Link { ... }` is the supported field). Without `macos:`, Blood skips compiling `native/*.c` on macOS, failing at link time on undefined `_mw_*` symbols.
2. **Mach-O BoringSSL build**: Build pinned BoringSSL for `arm64-apple-darwin` and link `c++` (libc++) + system `sqlite3` instead of `stdc++`.
3. **Replace Linux-only C11 APIs in 3 of 4 native shims**:
   - `native/shim.c`:
     - `#include <malloc.h>` / `mallinfo2()` (`mw_heap_bytes`) -> `<malloc/malloc.h>` / `malloc_zone_statistics`.
     - `/proc/self/statm` and glibc `fopen(..., "re")` (`mw_rss_bytes`) -> `task_info(mach_task_self(), MACH_TASK_BASIC_INFO, ...)`.
   - `native/net.c`:
     - `#include <malloc.h>`, `mallopt()`, `malloc_trim()` -> no-op / Darwin allocator equivalent.
     - `#include <sys/eventfd.h>`, `eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC)` (`mw_event_new`) and `eventfd(0, EFD_SEMAPHORE | EFD_CLOEXEC)` (`mw_sem_new`) -> self-pipe (`pipe()` + `O_NONBLOCK`/`FD_CLOEXEC`) or `kqueue` `EVFILT_USER`.
     - `SOCK_NONBLOCK | SOCK_CLOEXEC` flags on `socket()` and `accept4()` -> `socket()`/`accept()` + `fcntl(F_SETFL, O_NONBLOCK)` + `fcntl(F_SETFD, FD_CLOEXEC)`.
     - `/proc/self/exe` + `GLIBC_TUNABLES` in `mw_low_memory()` -> no-op on macOS.
   - `native/heavy.c`:
     - `#include <sys/prctl.h>` and `prctl(PR_SET_PDEATHSIG, SIGTERM)` -> parent-death pipe or `kqueue` `EVFILT_PROC` (`NOTE_EXIT`).
     - `SOCK_NONBLOCK | SOCK_CLOEXEC` flags on `socket()` (lines 536, 799) -> `fcntl()` flags. (`SYS_close_range` is already `#ifdef`-guarded.)
4. **CLI platform label**: `cli/doctor.blood` hardcodes `"linux/$arch"` in `detect_platform()`; a macOS port should check `std.os.macos()` and emit `"darwin/$arch"`.

### Recommended macOS Usage Today
Run Marrow inside a lightweight `linux/arm64` VM or OCI container (native ARM64 via Apple Virtualization, zero x86 emulation overhead):
```bash
# Option 1: Multi-arch OCI container (pulls linux/arm64 automatically on Apple Silicon)
docker run -d --name marrowd \
  -e MARROW_MASTER_KEY="replace-with-32-char-random-secret" \
  -v marrow-vault:/var/lib/marrow \
  ghcr.io/new1direction/marrow:latest

# Option 2: Colima / Lima Linux VM + 3-second installer
colima start --arch aarch64 --vm-type vz
colima ssh -- bash -c 'curl -fsSL https://new1direction.github.io/marrow/install.sh | bash'
```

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
2. **Unified GitHub Releases (`release`)**:
   - Merges `marrow-<TAG>-linux-x86_64.tar.gz`, `marrow-<TAG>-linux-arm64.tar.gz`, `marrow-sdk-<VER>.tgz`, `marrow-connectors-<VER>.tgz`, `marrow-browser-<VER>.tar.gz`, and a verified unified `SHA256SUMS` file compatible with [`docs/install.sh`](./install.sh).
3. **Multi-Arch GHCR Container (`docker`)**:
   - Smoke-tests the built `linux/amd64` non-root container (`marrow --version`, `marrow doctor --strict`, clean `docker stop`), then publishes `ghcr.io/new1direction/marrow:<TAG>`, `:<VER>`, and `:latest` (`linux/amd64,linux/arm64`) using native `GITHUB_TOKEN` (`packages: write`).
4. **Optional Guarded Registry Publishes (`publish-npm`, `publish-pypi`)**:
   - **npm**: Publishes `@marrow/sdk` and `@marrow/connectors` (`--access public --provenance`) when `secrets.NPM_TOKEN` is configured; skips cleanly with a notice when absent.
   - **PyPI**: Always builds and validates `marrow-browser` sdist + wheel via `python3 -m build` and `twine check`, then publishes via PyPI Trusted Publishing OIDC when `vars.PYPI_TRUSTED_PUBLISHER == 'true'` (or `secrets.PYPI_API_TOKEN` fallback), skipping cleanly when neither is configured.

### Verification Gate

Run [`tools/distro_gate.sh`](../tools/distro_gate.sh) inside Linux with Docker to verify shell syntax/`shellcheck`, `release.yml` YAML & action pin integrity, `npm pack --dry-run` on `@marrow/sdk` and `@marrow/connectors`, Python sdist packaging, `docs/platforms.md` hygiene, and live non-root read-only OCI container execution with image size verification and automatic cleanup.
