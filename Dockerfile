# Marrow multi-arch OCI container (linux/amd64, linux/arm64)
#
# Targets:
#   runtime  (default) - compiles BoringSSL + Marrow from source for $TARGETARCH
#                        and packages into a minimal non-root distroless image.
#   prebuilt           - fast packaging of stripped host/CI-built binaries from
#                        ${BIN_DIR}/${TARGETARCH}/{marrow,marrowd} or ${BIN_DIR}/{marrow,marrowd}.
#
# Examples:
#   docker build -t marrow:local .
#   docker build --target prebuilt --build-arg BIN_DIR=build -t marrow:prebuilt .
#   docker buildx build --platform linux/amd64,linux/arm64 --target prebuilt \
#     --build-arg BIN_DIR=dist/docker-bin -t ghcr.io/new1direction/marrow:v0.8.1 .

ARG BLOOD_VERSION=0.0.25
ARG BLOOD_SHA256_AMD64=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84
ARG BLOOD_SHA256_ARM64=68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249
ARG BLOOD_CPU=generic
ARG MARROW_VERSION=0.8.1
ARG MARROW_REVISION=unknown

# ---------------------------------------------------------------------------
# Stage 1: Build BoringSSL + Marrow from source for $TARGETARCH
# Runs on $BUILDPLATFORM so Blood executes natively (supporting fast native
# builds AND arm64<->amd64 cross-compilation via Debian multiarch + clang/lld).
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM debian:trixie-slim AS source-builder

ARG BUILDARCH
ARG TARGETARCH
ARG BLOOD_VERSION
ARG BLOOD_SHA256_AMD64
ARG BLOOD_SHA256_ARM64
ARG BLOOD_CPU

ENV DEBIAN_FRONTEND=noninteractive \
    BLOOD_CPU="${BLOOD_CPU}"

RUN set -eu; \
    extra_pkgs=""; \
    if [ "${BUILDARCH}" != "${TARGETARCH}" ]; then \
        dpkg --add-architecture "${TARGETARCH}"; \
        extra_pkgs="lld llvm libc6-dev:${TARGETARCH} libgcc-14-dev:${TARGETARCH} libstdc++-14-dev:${TARGETARCH} libsqlite3-dev:${TARGETARCH}"; \
    fi; \
    apt-get update -qq; \
    # shellcheck disable=SC2086
    apt-get install -y -qq --no-install-recommends \
        binutils \
        ca-certificates \
        clang \
        cmake \
        curl \
        g++ \
        git \
        golang-go \
        libsqlite3-dev \
        ninja-build \
        perl \
        ${extra_pkgs}; \
    rm -rf /var/lib/apt/lists/*

# Install pinned Blood compiler for $BUILDARCH with fail-closed SHA-256 verification.
RUN set -eu; \
    case "${BUILDARCH}" in \
        amd64) blood_arch="x86_64"; blood_sha="${BLOOD_SHA256_AMD64}" ;; \
        arm64) blood_arch="arm64";  blood_sha="${BLOOD_SHA256_ARM64}" ;; \
        *) echo "unsupported BUILDARCH: ${BUILDARCH}" >&2; exit 1 ;; \
    esac; \
    tarball="blood-${BLOOD_VERSION}-linux-${blood_arch}.tar.gz"; \
    url="https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}/${tarball}"; \
    curl -fsSL --proto '=https' -o "/tmp/${tarball}" "${url}"; \
    echo "${blood_sha}  /tmp/${tarball}" | sha256sum -c -; \
    mkdir -p /opt/blood; \
    tar -xzf "/tmp/${tarball}" -C /opt/blood; \
    rm -f "/tmp/${tarball}"; \
    blood_bin="$(find /opt/blood -maxdepth 3 -name blood -type f | head -n 1)"; \
    test -n "${blood_bin}"; \
    ln -sf "${blood_bin}" /usr/local/bin/blood; \
    blood --version

WORKDIR /src

# Build pinned BoringSSL for $TARGETARCH first for clean layer caching.
COPY tools/vendor_boringssl.sh tools/vendor_boringssl.sh
RUN set -eu; \
    if [ "${BUILDARCH}" = "${TARGETARCH}" ]; then \
        sh tools/vendor_boringssl.sh native/vendor; \
    else \
        case "${TARGETARCH}" in \
            amd64) sys_proc="x86_64";  gnu_triple="x86_64-linux-gnu" ;; \
            arm64) sys_proc="aarch64"; gnu_triple="aarch64-linux-gnu" ;; \
            *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
        esac; \
        rev="$(awk -F= '/^rev=/{print $2; exit}' tools/vendor_boringssl.sh)"; \
        test -n "${rev}"; \
        bsrc="$(mktemp -d)"; \
        git -C "${bsrc}" init -q; \
        git -C "${bsrc}" fetch -q --depth 1 https://boringssl.googlesource.com/boringssl "${rev}" \
            || git -C "${bsrc}" fetch -q --depth 1 https://github.com/google/boringssl "${rev}"; \
        git -C "${bsrc}" checkout -q FETCH_HEAD; \
        test "$(git -C "${bsrc}" rev-parse HEAD)" = "${rev}"; \
        cmake -S "${bsrc}" -B "${bsrc}/build" -G Ninja \
            -DCMAKE_SYSTEM_NAME=Linux \
            -DCMAKE_SYSTEM_PROCESSOR="${sys_proc}" \
            -DCMAKE_C_COMPILER=clang \
            -DCMAKE_CXX_COMPILER=clang++ \
            -DCMAKE_C_COMPILER_TARGET="${gnu_triple}" \
            -DCMAKE_CXX_COMPILER_TARGET="${gnu_triple}" \
            -DCMAKE_ASM_COMPILER=clang \
            -DCMAKE_ASM_COMPILER_TARGET="${gnu_triple}" \
            -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld \
            -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
            -DCMAKE_BUILD_TYPE=Release \
            -DCMAKE_POSITION_INDEPENDENT_CODE=ON >/dev/null; \
        cmake --build "${bsrc}/build" --target ssl crypto >/dev/null; \
        mkdir -p native/vendor/lib native/vendor/include; \
        cp -R "${bsrc}/include/openssl" native/vendor/include/; \
        for l in ssl crypto; do \
            cp "$(find "${bsrc}/build" -name "lib${l}.a" | head -1)" native/vendor/lib/; \
            llvm-strip -g "native/vendor/lib/lib${l}.a"; \
        done; \
        rm -rf "${bsrc}"; \
        echo "Cross-built BoringSSL ${rev} for ${gnu_triple}"; \
    fi

# Fetch pinned official Blood packages before copying application sources.
COPY workspace.blood package.blood package.lock ./
COPY libs libs/
RUN blood pkg fetch

# Copy Marrow sources and compile stripped CLI + daemon binaries for $TARGETARCH.
COPY main.blood ./
COPY bench bench/
COPY cli cli/
COPY daemon daemon/
COPY dom dom/
COPY js js/
COPY native native/
COPY net net/
COPY vault vault/

RUN set -eu; \
    mkdir -p /out; \
    if [ "${BUILDARCH}" = "${TARGETARCH}" ]; then \
        blood build marrow.main --opt=s -o /out/marrow; \
        blood build marrow.daemon.main --opt=s -o /out/marrowd; \
        strip /out/marrow /out/marrowd; \
        chmod 0755 /out/marrow /out/marrowd; \
        /out/marrow --version; \
        /out/marrowd --version; \
    else \
        case "${TARGETARCH}" in \
            amd64) target_triple="x86_64-unknown-linux-gnu";  gnu_triple="x86_64-linux-gnu";  want_em="003e" ;; \
            arm64) target_triple="aarch64-unknown-linux-gnu"; gnu_triple="aarch64-linux-gnu"; want_em="00b7" ;; \
            *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
        esac; \
        wrapper="/usr/local/bin/${target_triple}-clang"; \
        printf '#!/bin/sh\nexec clang --target=%s -fuse-ld=lld "$@"\n' "${gnu_triple}" > "${wrapper}"; \
        chmod 0755 "${wrapper}"; \
        BLOOD_CC="${wrapper}" blood build marrow.main --opt=s --target "${target_triple}" -o /out/marrow; \
        BLOOD_CC="${wrapper}" blood build marrow.daemon.main --opt=s --target "${target_triple}" -o /out/marrowd; \
        llvm-strip /out/marrow /out/marrowd; \
        chmod 0755 /out/marrow /out/marrowd; \
        for bin in /out/marrow /out/marrowd; do \
            got_em="$(od -An -tx2 -j18 -N2 "${bin}" | tr -d ' \t\n')"; \
            test "${got_em}" = "${want_em}"; \
        done; \
    fi

# ---------------------------------------------------------------------------
# Stage 2: Fast prebuilt binary staging with ELF architecture verification
# ---------------------------------------------------------------------------
FROM debian:trixie-slim AS prebuilt-stage

ARG TARGETARCH
ARG BIN_DIR=build

RUN --mount=type=bind,source=.,target=/src \
    set -eu; \
    mkdir -p /out; \
    if [ -x "/src/${BIN_DIR}/${TARGETARCH}/marrow" ] && [ -x "/src/${BIN_DIR}/${TARGETARCH}/marrowd" ]; then \
        cp "/src/${BIN_DIR}/${TARGETARCH}/marrow" "/src/${BIN_DIR}/${TARGETARCH}/marrowd" /out/; \
    elif [ -x "/src/${BIN_DIR}/marrow" ] && [ -x "/src/${BIN_DIR}/marrowd" ]; then \
        cp "/src/${BIN_DIR}/marrow" "/src/${BIN_DIR}/marrowd" /out/; \
    else \
        echo "ERROR: prebuilt marrow/marrowd not found under ${BIN_DIR}/${TARGETARCH}/ or ${BIN_DIR}/" >&2; \
        exit 1; \
    fi; \
    chmod 0755 /out/marrow /out/marrowd; \
    case "${TARGETARCH}" in \
        amd64) want_em="003e" ;; \
        arm64) want_em="00b7" ;; \
        *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    for bin in /out/marrow /out/marrowd; do \
        got_em="$(od -An -tx2 -j18 -N2 "${bin}" | tr -d ' \t\n')"; \
        if [ "${got_em}" != "${want_em}" ]; then \
            echo "ERROR: ${bin} ELF e_machine=0x${got_em} does not match TARGETARCH=${TARGETARCH} (expected 0x${want_em})" >&2; \
            exit 1; \
        fi; \
    done

# ---------------------------------------------------------------------------
# Stage 3: Minimal runtime deps (libsqlite3 + tini + non-root marrow user & 0700 dirs)
# ---------------------------------------------------------------------------
FROM debian:trixie-slim AS runtime-deps

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update -qq \
    && apt-get install -y -qq --no-install-recommends \
        libsqlite3-0 \
        tini \
    && rm -rf /var/lib/apt/lists/* \
    && set -eu; \
    lib_path="$(find /usr/lib -maxdepth 2 -name 'libsqlite3.so.0' | head -n 1)"; \
    test -n "${lib_path}"; \
    multiarch="$(basename "$(dirname "${lib_path}")")"; \
    mkdir -p "/rootfs/usr/lib/${multiarch}" /rootfs/usr/bin /rootfs/etc; \
    cp -a "/usr/lib/${multiarch}"/libsqlite3.so.0* "/rootfs/usr/lib/${multiarch}/"; \
    cp -a /usr/bin/tini /rootfs/usr/bin/tini; \
    chmod 0755 /rootfs/usr/bin/tini; \
    printf '%s\n' \
        'root:x:0:0:root:/root:/sbin/nologin' \
        'nobody:x:65534:65534:nobody:/nonexistent:/sbin/nologin' \
        'nonroot:x:65532:65532:nonroot:/nonexistent:/sbin/nologin' \
        'marrow:x:10001:10001:Marrow:/var/lib/marrow:/sbin/nologin' \
        > /rootfs/etc/passwd; \
    printf '%s\n' \
        'root:x:0:' \
        'tty:x:5:' \
        'staff:x:50:' \
        'marrow:x:10001:' \
        'nonroot:x:65532:' \
        'nobody:x:65534:' \
        > /rootfs/etc/group; \
    chmod 0644 /rootfs/etc/passwd /rootfs/etc/group; \
    mkdir -p /rootfs-dirs/var/lib/marrow /rootfs-dirs/run/marrow; \
    chmod 0755 /rootfs-dirs/var /rootfs-dirs/var/lib /rootfs-dirs/run; \
    chmod 0700 /rootfs-dirs/var/lib/marrow /rootfs-dirs/run/marrow; \
    chown 10001:10001 /rootfs-dirs/var/lib/marrow /rootfs-dirs/run/marrow

# ---------------------------------------------------------------------------
# Stage 4: Minimal hardened distroless runtime base
# (gcr.io/distroless/cc-debian13 ships glibc 2.41, libstdc++6, libgcc_s, ca-certificates;
#  no shell, no package manager, non-root UID 10001, 0700 data/runtime dirs, tini PID 1)
# ---------------------------------------------------------------------------
FROM gcr.io/distroless/cc-debian13:latest AS runtime-base

ARG MARROW_VERSION
ARG MARROW_REVISION

LABEL org.opencontainers.image.title="Marrow" \
      org.opencontainers.image.description="Headless browser daemon and CLI for AI agents with encrypted multi-profile vault." \
      org.opencontainers.image.url="https://new1direction.github.io/marrow/" \
      org.opencontainers.image.source="https://github.com/New1Direction/marrow" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${MARROW_VERSION}" \
      org.opencontainers.image.revision="${MARROW_REVISION}"

COPY --from=runtime-deps /rootfs/etc/passwd /etc/passwd
COPY --from=runtime-deps /rootfs/etc/group /etc/group
COPY --from=runtime-deps /rootfs/usr/bin/tini /usr/bin/tini
COPY --from=runtime-deps /rootfs/usr/lib/ /usr/lib/
COPY --from=runtime-deps /rootfs-dirs/ /

ENV PATH="/usr/local/bin:/usr/bin:/bin" \
    HOME="/var/lib/marrow" \
    MARROW_SOCKET="/run/marrow/marrowd.sock" \
    MARROW_VAULT="/var/lib/marrow/vault.db" \
    GLIBC_TUNABLES="glibc.malloc.tcache_count=7" \
    MARROW_TUNED="1"

WORKDIR /var/lib/marrow
USER 10001:10001

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
    CMD ["/usr/local/bin/marrow", "doctor", "--strict"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/marrowd", "--socket", "/run/marrow/marrowd.sock", "--vault", "/var/lib/marrow/vault.db"]

# ---------------------------------------------------------------------------
# Target: prebuilt (fast CI & local packaging of pre-compiled binaries)
# ---------------------------------------------------------------------------
FROM runtime-base AS prebuilt

COPY --from=prebuilt-stage --chmod=0755 /out/marrow /usr/local/bin/marrow
COPY --from=prebuilt-stage --chmod=0755 /out/marrowd /usr/local/bin/marrowd

# ---------------------------------------------------------------------------
# Target: runtime (default — full reproducible build from source)
# ---------------------------------------------------------------------------
FROM runtime-base AS runtime

COPY --from=source-builder --chmod=0755 /out/marrow /usr/local/bin/marrow
COPY --from=source-builder --chmod=0755 /out/marrowd /usr/local/bin/marrowd
