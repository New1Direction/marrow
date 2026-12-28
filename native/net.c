#define _GNU_SOURCE
#include "shim.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <malloc.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#include <openssl/err.h>
#include <openssl/ssl.h>
#include <openssl/x509v3.h>

void mw_net_init(void) {
    signal(SIGPIPE, SIG_IGN);
    /* Size malloc arenas to ncpu + 2 (worker lanes + reactor + WAL writer, capped at 10) so no two
     * worker lanes contend on a shared arena lock, and raise mmap threshold above transient AST
     * allocations (~1.4 MiB) to eliminate kernel mmap_lock munmap storms while keeping RSS bounded. */
    long ncpu = sysconf(_SC_NPROCESSORS_ONLN);
    int arenas = (ncpu > 0 && ncpu <= 8) ? (int)ncpu + 2 : 10;
    mallopt(M_ARENA_MAX, arenas);
    mallopt(M_TRIM_THRESHOLD, 1024 * 1024);
    mallopt(M_MMAP_THRESHOLD, 4 * 1024 * 1024);
}

void mw_trim(void) { malloc_trim(0); }

uint64_t mw_ncpu(void) {
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    return n > 0 ? (uint64_t)n : 1;
}

static int cstr(const uint8_t *p, size_t n, char *out, size_t cap) {
    if (n == 0 || n >= cap || memchr(p, 0, n) != NULL) return 0;
    memcpy(out, p, n);
    out[n] = 0;
    return 1;
}

int32_t mw_dial(const uint8_t *ip, size_t n, uint32_t port) {
    char s[64];
    struct sockaddr_storage ss = {0};
    socklen_t len;
    if (!cstr(ip, n, s, sizeof s)) return -EINVAL;
    struct sockaddr_in *v4 = (struct sockaddr_in *)&ss;
    struct sockaddr_in6 *v6 = (struct sockaddr_in6 *)&ss;
    if (inet_pton(AF_INET, s, &v4->sin_addr) == 1) {
        v4->sin_family = AF_INET;
        v4->sin_port = htons((uint16_t)port);
        len = sizeof *v4;
    } else if (inet_pton(AF_INET6, s, &v6->sin6_addr) == 1) {
        v6->sin6_family = AF_INET6;
        v6->sin6_port = htons((uint16_t)port);
        len = sizeof *v6;
    } else {
        return -EINVAL;
    }
    int fd = socket(ss.ss_family, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -errno;
    int on = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    if (connect(fd, (struct sockaddr *)&ss, len) != 0 && errno != EINPROGRESS) {
        int e = errno;
        close(fd);
        return -e;
    }
    return fd;
}

static int unix_addr(const uint8_t *path, size_t n, struct sockaddr_un *a) {
    memset(a, 0, sizeof *a);
    a->sun_family = AF_UNIX;
    return cstr(path, n, a->sun_path, sizeof a->sun_path);
}

int32_t mw_dial_unix(const uint8_t *path, size_t n) {
    struct sockaddr_un a;
    if (!unix_addr(path, n, &a)) return -EINVAL;
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return -errno;
    if (connect(fd, (struct sockaddr *)&a, sizeof a) != 0) {
        int e = errno;
        close(fd);
        return -e;
    }
    return fd;
}

int32_t mw_listen_unix(const uint8_t *path, size_t n) {
    struct sockaddr_un a;
    if (!unix_addr(path, n, &a)) return -EINVAL;
    /* Refuse to steal a live daemon's socket; replace only a dead one we own. */
    int probe = mw_dial_unix(path, n);
    if (probe >= 0) {
        close(probe);
        return -EADDRINUSE;
    }
    struct stat sb;
    if (lstat(a.sun_path, &sb) == 0) {
        if (!S_ISSOCK(sb.st_mode) || sb.st_uid != geteuid()) return -EEXIST;
        unlink(a.sun_path);
    }
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -errno;
    mode_t old = umask(0177); /* the socket is 0600 from the moment it exists */
    int rc = bind(fd, (struct sockaddr *)&a, sizeof a);
    umask(old);
    if (rc != 0 || listen(fd, 1024) != 0) {
        int e = errno;
        close(fd);
        return -e;
    }
    return fd;
}

int32_t mw_listen_tcp(uint32_t port) {
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port)};
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int fd = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -errno;
    int on = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    if (bind(fd, (struct sockaddr *)&a, sizeof a) != 0 || listen(fd, 1024) != 0) {
        int e = errno;
        close(fd);
        return -e;
    }
    return fd;
}

int32_t mw_port(int32_t fd) {
    struct sockaddr_in a;
    socklen_t n = sizeof a;
    return getsockname(fd, (struct sockaddr *)&a, &n) == 0 ? ntohs(a.sin_port) : -errno;
}

int32_t mw_accept(int32_t fd) {
    int c = accept4(fd, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
    if (c < 0) return -errno;
    int on = 1;
    (void)setsockopt(c, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    return c;
}

int32_t mw_sock_error(int32_t fd) {
    int e = 0;
    socklen_t n = sizeof e;
    return getsockopt(fd, SOL_SOCKET, SO_ERROR, &e, &n) == 0 ? -e : -errno;
}

int64_t mw_send(int32_t fd, const uint8_t *p, size_t n) {
    ssize_t r = send(fd, p, n, MSG_NOSIGNAL);
    return r < 0 ? -(int64_t)errno : r;
}

int64_t mw_recv(int32_t fd, uint8_t *p, size_t n) {
    ssize_t r = recv(fd, p, n, 0);
    return r < 0 ? -(int64_t)errno : r;
}

int32_t mw_set_nonblock(int32_t fd) {
    int f = fcntl(fd, F_GETFL, 0);
    if (f < 0) return -errno;
    return fcntl(fd, F_SETFL, f | O_NONBLOCK) == 0 ? 0 : -errno;
}

int64_t mw_fd_read(int32_t fd, uint8_t *p, size_t n) {
    ssize_t r = read(fd, p, n);
    return r < 0 ? -(int64_t)errno : r;
}

int64_t mw_fd_write(int32_t fd, const uint8_t *p, size_t n) {
    ssize_t r = write(fd, p, n);
    return r < 0 ? -(int64_t)errno : r;
}

void mw_close(int32_t fd) {
    if (fd >= 0) close(fd);
}

int32_t mw_poll(const int32_t *fds, size_t n, uint8_t *ev, size_t en, int32_t timeout_ms) {
    struct pollfd small[64], *p = small;
    if (en < n) return -EINVAL;
    if (n > 64 && (p = malloc(n * sizeof *p)) == NULL) return -ENOMEM;
    for (size_t i = 0; i < n; i++) {
        p[i].fd = fds[i];
        p[i].events = (short)(((ev[i] & 1) ? POLLIN : 0) | ((ev[i] & 2) ? POLLOUT : 0));
        p[i].revents = 0;
    }
    int rc = poll(p, n, timeout_ms);
    int e = errno;
    for (size_t i = 0; i < n; i++) {
        short r = rc > 0 ? p[i].revents : 0;
        /* Errors wake whichever side was asked for, so the next call reports them. */
        ev[i] = (uint8_t)(((r & (POLLIN | POLLHUP | POLLERR)) ? 1 : 0) |
                          ((r & (POLLOUT | POLLHUP | POLLERR)) ? 2 : 0));
    }
    if (p != small) free(p);
    return rc < 0 ? (e == EINTR ? 0 : -e) : rc;
}

int64_t mw_resolve(const uint8_t *host, size_t n, uint8_t *out, size_t cap) {
    char s[256];
    if (!cstr(host, n, s, sizeof s)) return -1;
    struct addrinfo hints = {.ai_socktype = SOCK_STREAM, .ai_flags = AI_ADDRCONFIG}, *res = NULL;
    if (getaddrinfo(s, NULL, &hints, &res) != 0 || res == NULL) return -1;
    /* Prefer IPv4: containers often have an IPv6 address that routes nowhere. */
    struct addrinfo *pick = res;
    for (struct addrinfo *a = res; a != NULL; a = a->ai_next)
        if (a->ai_family == AF_INET) { pick = a; break; }
    int rc = getnameinfo(pick->ai_addr, pick->ai_addrlen, (char *)out, (socklen_t)cap, NULL, 0,
                         NI_NUMERICHOST);
    freeaddrinfo(res);
    return rc == 0 ? (int64_t)strnlen((char *)out, cap) : -1;
}

int32_t mw_event_new(void) { return eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC); }
void mw_event_set(int32_t fd) {
    uint64_t one = 1;
    ssize_t r = write(fd, &one, sizeof one);
    (void)r;
}
void mw_event_clear(int32_t fd) {
    uint64_t v;
    ssize_t r = read(fd, &v, sizeof v);
    (void)r;
}

static int64_t clock_ms(clockid_t c) {
    struct timespec t;
    clock_gettime(c, &t);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}
int64_t mw_now_ms(void) { return clock_ms(CLOCK_MONOTONIC); }
int64_t mw_unix_ms(void) { return clock_ms(CLOCK_REALTIME); }

static SSL_CTX *g_ctx;
static pthread_once_t g_once = PTHREAD_ONCE_INIT;

static void make_ctx(void) {
    SSL_CTX *c = SSL_CTX_new(TLS_client_method());
    if (c == NULL) return;
    SSL_CTX_set_min_proto_version(c, TLS1_2_VERSION);
    SSL_CTX_set_verify(c, SSL_VERIFY_PEER, NULL);
    SSL_CTX_set_mode(c, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER |
                            SSL_MODE_RELEASE_BUFFERS);
    /* Honors SSL_CERT_FILE; BoringSSL's compiled-in default is not where distributions put it. */
    const char *env = getenv("SSL_CERT_FILE");
    if (env == NULL || SSL_CTX_load_verify_locations(c, env, NULL) != 1)
        SSL_CTX_load_verify_locations(c, "/etc/ssl/certs/ca-certificates.crt", NULL);
    ERR_clear_error();
    g_ctx = c;
}

int32_t mw_tls_trust(const uint8_t *path, size_t n) {
    char s[4096];
    pthread_once(&g_once, make_ctx);
    if (g_ctx == NULL || !cstr(path, n, s, sizeof s)) return -1;
    int ok = SSL_CTX_load_verify_locations(g_ctx, s, NULL);
    ERR_clear_error();
    return ok == 1 ? 0 : -1;
}

static SSL *ssl_of(uint64_t t) { return (SSL *)(uintptr_t)t; }

uint64_t mw_tls_new(int32_t fd, const uint8_t *host, size_t n, int32_t offer_h2) {
    char s[256];
    unsigned char addr[16];
    static const uint8_t both[] = "\x02h2\x08http/1.1", one[] = "\x08http/1.1";
    pthread_once(&g_once, make_ctx);
    if (g_ctx == NULL || !cstr(host, n, s, sizeof s)) return 0;
    SSL *ssl = SSL_new(g_ctx);
    if (ssl == NULL) return 0;
    int is_ip = inet_pton(AF_INET, s, addr) == 1 || inet_pton(AF_INET6, s, addr) == 1;
    int ok = is_ip ? X509_VERIFY_PARAM_set1_ip_asc(SSL_get0_param(ssl), s) == 1
                   : SSL_set_tlsext_host_name(ssl, s) == 1 && SSL_set1_host(ssl, s) == 1;
    ok = ok && SSL_set_fd(ssl, fd) == 1;
    ok = ok && (offer_h2 ? SSL_set_alpn_protos(ssl, both, sizeof both - 1)
                         : SSL_set_alpn_protos(ssl, one, sizeof one - 1)) == 0;
    if (!ok) {
        SSL_free(ssl);
        ERR_clear_error();
        return 0;
    }
    SSL_set_connect_state(ssl);
    return (uint64_t)(uintptr_t)ssl;
}

int32_t mw_tls_step(uint64_t t) {
    ERR_clear_error();
    int r = SSL_do_handshake(ssl_of(t));
    if (r == 1) return 0;
    int e = SSL_get_error(ssl_of(t), r);
    return e == SSL_ERROR_WANT_READ ? 1 : e == SSL_ERROR_WANT_WRITE ? 2 : -1;
}

static int64_t io_result(uint64_t t, int r) {
    if (r > 0) return r;
    switch (SSL_get_error(ssl_of(t), r)) {
    case SSL_ERROR_ZERO_RETURN: return 0;
    case SSL_ERROR_WANT_READ: return -1;
    case SSL_ERROR_WANT_WRITE: return -2;
    default: return -3;
    }
}

int64_t mw_tls_read(uint64_t t, uint8_t *p, size_t n) {
    ERR_clear_error();
    return io_result(t, SSL_read(ssl_of(t), p, n > INT32_MAX ? INT32_MAX : (int)n));
}

int64_t mw_tls_write(uint64_t t, const uint8_t *p, size_t n) {
    ERR_clear_error();
    return io_result(t, SSL_write(ssl_of(t), p, n > INT32_MAX ? INT32_MAX : (int)n));
}

int32_t mw_tls_is_h2(uint64_t t) {
    const uint8_t *p = NULL;
    unsigned n = 0;
    SSL_get0_alpn_selected(ssl_of(t), &p, &n);
    return n == 2 && memcmp(p, "h2", 2) == 0;
}

size_t mw_tls_error(uint64_t t, uint8_t *out, size_t cap) {
    long v = SSL_get_verify_result(ssl_of(t));
    const char *m = v != X509_V_OK ? X509_verify_cert_error_string(v)
                                   : ERR_reason_error_string(ERR_peek_last_error());
    if (m == NULL) m = "connection closed during TLS handshake";
    size_t n = strlen(m);
    if (n > cap) n = cap;
    memcpy(out, m, n);
    return n;
}

void mw_tls_free(uint64_t t) {
    if (t != 0) SSL_free(ssl_of(t));
    ERR_clear_error();
}

/* A counting semaphore: each post lets one waiter through. */
int32_t mw_sem_new(void) { return eventfd(0, EFD_SEMAPHORE | EFD_CLOEXEC); }
void mw_sem_post(int32_t fd) { mw_event_set(fd); }
void mw_sem_wait(int32_t fd) {
    uint64_t v;
    while (read(fd, &v, sizeof v) < 0 && errno == EINTR) { }
}

static int32_t g_stop_fd = -1;
static void on_stop(int sig) {
    (void)sig;
    int e = errno;
    if (g_stop_fd >= 0) mw_event_set(g_stop_fd);
    errno = e;
}
/* SIGTERM and SIGINT signal `fd` instead of killing the process, so state is flushed first. */
void mw_stop_on_signal(int32_t fd) {
    struct sigaction a = {.sa_handler = on_stop};
    g_stop_fd = fd;
    sigaction(SIGTERM, &a, NULL);
    sigaction(SIGINT, &a, NULL);
}

static char **g_argv;
__attribute__((constructor)) static void keep_args(int argc, char **argv) {
    (void)argc;
    g_argv = argv;
}
/* Restarts this program once, in place, with bounded per-thread tcache.
 *
 * Profiles are pinned to N = ncpu sharded worker lanes, so allocations stay thread-local and
 * Blood's per-thread slab cache does not fragment across threads. A tcache count of 7 (glibc
 * default) avoids arena-lock futex storms under parallel JS bursts while keeping idle RSS low. */
void mw_low_memory(void) {
    if (getenv("MARROW_TUNED") != NULL || g_argv == NULL) return;
    const char *old = getenv("GLIBC_TUNABLES");
    char tun[512];
    int n = snprintf(tun, sizeof tun, "%s%sglibc.malloc.tcache_count=7", old ? old : "", old && *old ? ":" : "");
    if (n < 0 || (size_t)n >= sizeof tun) return;
    setenv("MARROW_TUNED", "1", 1);
    setenv("GLIBC_TUNABLES", tun, 1);
    execv("/proc/self/exe", g_argv); /* On failure, carry on untuned. */
}

/* Logs redirected to a file become private to this user, whatever the shell's umask made them, and
 * a crash never writes decrypted cookies to a core file. */
void mw_private_output(void) {
    struct rlimit none = {0, 0};
    setrlimit(RLIMIT_CORE, &none);
    for (int fd = 1; fd <= 2; fd++) {
        struct stat st;
        if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_uid == geteuid()) (void)!fchmod(fd, 0600);
    }
}
