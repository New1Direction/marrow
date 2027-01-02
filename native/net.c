#ifdef __APPLE__
#define _DARWIN_C_SOURCE
#else
#define _GNU_SOURCE
#endif
#include "shim.h"

#include <arpa/inet.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifdef __APPLE__
#include <mach-o/dyld.h>
#include <malloc/malloc.h>
#else
#include <malloc.h>
#include <sys/eventfd.h>
#include <sys/prctl.h>
#endif

#include <openssl/err.h>
#include <openssl/rand.h>
#include <openssl/ssl.h>
#include <openssl/x509v3.h>

#ifdef __APPLE__
/* Normalize BSD/Darwin errnos whose numeric values differ from Linux so Blood callers checking
 * canonical negative errno constants (-11 EAGAIN, -40 ELOOP, -98 EADDRINUSE, etc.) stay portable. */
static int32_t mw_portable_errno(int e) {
    switch (e) {
    case EAGAIN:       return 11;
#if defined(EWOULDBLOCK) && EWOULDBLOCK != EAGAIN
    case EWOULDBLOCK:  return 11;
#endif
    case ELOOP:        return 40;
    case EADDRINUSE:   return 98;
    case ENETUNREACH:  return 101;
    case ECONNRESET:   return 104;
    case ETIMEDOUT:    return 110;
    case ECONNREFUSED: return 111;
    case EHOSTUNREACH: return 113;
    case EINPROGRESS:  return 115;
    default:           return (int32_t)e;
    }
}

static int mw_socket_create(int domain, int type, int nonblock) {
    int fd = socket(domain, type, 0);
    if (fd < 0) return -1;
    if (fcntl(fd, F_SETFD, FD_CLOEXEC) != 0) {
        int e = errno;
        close(fd);
        errno = e;
        return -1;
    }
    if (nonblock) {
        int fl = fcntl(fd, F_GETFL, 0);
        if (fl < 0 || fcntl(fd, F_SETFL, fl | O_NONBLOCK) != 0) {
            int e = errno;
            close(fd);
            errno = e;
            return -1;
        }
    }
    int nosig = 1;
    (void)setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &nosig, sizeof nosig);
    return fd;
}

/* Lock-free, async-signal-safe table mapping self-pipe read fd -> (write fd + 1).
 * Zero-initialized BSS means 0 = ordinary fd, (wr + 1) = self-pipe write end. */
#define MW_PIPE_MAP_CAP 65536
static _Atomic int32_t g_pipe_wr[MW_PIPE_MAP_CAP];

static int32_t mw_pipe_new(int nonblock) {
    int p[2];
    if (pipe(p) != 0) return -mw_portable_errno(errno);
    if (p[0] < 0 || p[0] >= MW_PIPE_MAP_CAP) {
        close(p[0]);
        close(p[1]);
        return -EMFILE;
    }
    if (fcntl(p[0], F_SETFD, FD_CLOEXEC) != 0 || fcntl(p[1], F_SETFD, FD_CLOEXEC) != 0) {
        int e = errno;
        close(p[0]);
        close(p[1]);
        return -mw_portable_errno(e);
    }
    if (nonblock) {
        int fl0 = fcntl(p[0], F_GETFL, 0);
        int fl1 = fcntl(p[1], F_GETFL, 0);
        if (fl0 < 0 || fl1 < 0 ||
            fcntl(p[0], F_SETFL, fl0 | O_NONBLOCK) != 0 ||
            fcntl(p[1], F_SETFL, fl1 | O_NONBLOCK) != 0) {
            int e = errno;
            close(p[0]);
            close(p[1]);
            return -mw_portable_errno(e);
        }
    }
    atomic_store_explicit(&g_pipe_wr[p[0]], p[1] + 1, memory_order_release);
    return p[0];
}
#else
static int32_t mw_portable_errno(int e) { return (int32_t)e; }

static int mw_socket_create(int domain, int type, int nonblock) {
    return socket(domain, type | (nonblock ? SOCK_NONBLOCK : 0) | SOCK_CLOEXEC, 0);
}
#endif

/* 0 = off (zero overhead), 1 = deterministic record, 2 = offline replay (fail-closed egress). */
static _Atomic int32_t g_det_mode = 0;

static volatile sig_atomic_t g_worker_cancel_sig_seq = 0;
static _Thread_local sig_atomic_t tl_worker_sig_seen = 0;
static void mw_on_sigusr1(int s) { (void)s; g_worker_cancel_sig_seq++; }

void mw_net_init(void) {
    signal(SIGPIPE, SIG_IGN);
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = mw_on_sigusr1;
    sa.sa_flags = SA_RESTART;
    (void)sigaction(SIGUSR1, &sa, NULL);
#ifndef __APPLE__
    /* Size malloc arenas to ncpu + 2 (worker lanes + reactor + WAL writer, capped at 10) so no two
     * worker lanes contend on a shared arena lock, and raise mmap threshold above transient AST
     * allocations (~1.4 MiB) to eliminate kernel mmap_lock munmap storms while keeping RSS bounded. */
    long ncpu = sysconf(_SC_NPROCESSORS_ONLN);
    int arenas = (ncpu > 0) ? (int)(ncpu + ncpu / 2) : 8;
    if (arenas < 4) arenas = 4;
    if (arenas > 12) arenas = 12;
    mallopt(M_ARENA_MAX, arenas);
    /* Keep M_TRIM_THRESHOLD above one single-tab VM clone (~1.2 MiB) so rapid N=1 navigations
     * reuse warm brk pages without per-nav sbrk()/page-fault storms, while bounding untrimmed
     * arena retention to 2 MiB; idle & over-RSS relief also returns pages via mw_trim(). */
    mallopt(M_TRIM_THRESHOLD, 2 * 1024 * 1024);
    mallopt(M_MMAP_THRESHOLD, 2 * 1024 * 1024);
#endif
}

static _Atomic int64_t g_last_trim_ms = 0;
static _Atomic int64_t g_last_pressure_trim_ms = 0;

void mw_trim(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    int64_t now_ms = (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
    if (now_ms <= 0) now_ms = 1;
    int64_t prev = atomic_load_explicit(&g_last_trim_ms, memory_order_relaxed);
    if (prev != 0 && now_ms - prev < 1000) return;
    if (!atomic_compare_exchange_strong_explicit(&g_last_trim_ms, &prev, now_ms,
                                                 memory_order_acq_rel, memory_order_relaxed)) {
        return;
    }
#ifdef __APPLE__
    malloc_zone_pressure_relief(NULL, 0);
#else
    malloc_trim(0);
#endif
}

/* Reclaims cached empty MALLOC_LARGE/arena pages immediately during heavy multi-bundle
 * page loads (e.g., GitHub / Vite) once RSS crosses `threshold_bytes`, while remaining a
 * near-zero-cost no-op (< 25 ns) on lightweight tabs and 50-agent benchmarks. */
void mw_trim_if_over(uint64_t threshold_bytes) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    int64_t now_ms = (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
    if (now_ms <= 0) now_ms = 1;
    int64_t prev = atomic_load_explicit(&g_last_pressure_trim_ms, memory_order_relaxed);
    if (prev != 0 && now_ms - prev < 25) return;
    int64_t rss = mw_rss_bytes();
    if (rss <= 0 || (uint64_t)rss < threshold_bytes) return;
    if (!atomic_compare_exchange_strong_explicit(&g_last_pressure_trim_ms, &prev, now_ms,
                                                 memory_order_acq_rel, memory_order_relaxed)) {
        return;
    }
#ifdef __APPLE__
    malloc_zone_pressure_relief(NULL, 0);
#else
    malloc_trim(0);
#endif
}

/* Unthrottled post-navigation relief used once at the end of a heavy `open` when RSS
 * remains above `threshold_bytes`, so an earlier mid-load trim cannot suppress final purge. */
void mw_trim_now_if_over(uint64_t threshold_bytes) {
    int64_t rss = mw_rss_bytes();
    if (rss <= 0 || (uint64_t)rss < threshold_bytes) return;
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    int64_t now_ms = (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
    if (now_ms <= 0) now_ms = 1;
    atomic_store_explicit(&g_last_pressure_trim_ms, now_ms, memory_order_release);
#ifdef __APPLE__
    malloc_zone_pressure_relief(NULL, 0);
#else
    malloc_trim(0);
#endif
}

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
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 2) return -mw_portable_errno(ENETUNREACH);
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
    int fd = mw_socket_create(ss.ss_family, SOCK_STREAM, 1);
    if (fd < 0) return -mw_portable_errno(errno);
    int on = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    if (connect(fd, (struct sockaddr *)&ss, len) != 0 && errno != EINPROGRESS) {
        int e = errno;
        close(fd);
        return -mw_portable_errno(e);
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
    int fd = mw_socket_create(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return -mw_portable_errno(errno);
    if (connect(fd, (struct sockaddr *)&a, (socklen_t)sizeof a) != 0) {
        int e = errno;
        close(fd);
        return -mw_portable_errno(e);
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
        return -mw_portable_errno(EADDRINUSE);
    }
    struct stat sb;
    if (lstat(a.sun_path, &sb) == 0) {
        if (!S_ISSOCK(sb.st_mode) || sb.st_uid != geteuid()) return -EEXIST;
        unlink(a.sun_path);
    }
    int fd = mw_socket_create(AF_UNIX, SOCK_STREAM, 1);
    if (fd < 0) return -mw_portable_errno(errno);
    mode_t old = umask(0177); /* the socket is 0600 from the moment it exists */
    int rc = bind(fd, (struct sockaddr *)&a, (socklen_t)sizeof a);
    int bind_err = errno;
    umask(old);
    if (rc != 0) {
        close(fd);
        return -mw_portable_errno(bind_err);
    }
    if (chmod(a.sun_path, 0600) != 0 || listen(fd, 1024) != 0) {
        int e = errno;
        close(fd);
        unlink(a.sun_path);
        return -mw_portable_errno(e);
    }
    return fd;
}

int32_t mw_listen_tcp(uint32_t port) {
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port)};
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int fd = mw_socket_create(AF_INET, SOCK_STREAM, 1);
    if (fd < 0) return -mw_portable_errno(errno);
    int on = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    if (bind(fd, (struct sockaddr *)&a, sizeof a) != 0 || listen(fd, 1024) != 0) {
        int e = errno;
        close(fd);
        return -mw_portable_errno(e);
    }
    return fd;
}

int32_t mw_listen_tcp_addr(const uint8_t *host, size_t host_len, uint32_t port) {
    if (port == 0 || port > 65535) return -EINVAL;
    char s[256];
    if (!cstr(host, host_len, s, sizeof s)) return -EINVAL;
    /* Strip optional IPv6 brackets, e.g. "[::1]". */
    const char *h = s;
    char unbracket[256];
    size_t slen = strlen(s);
    if (slen >= 3 && s[0] == '[' && s[slen - 1] == ']') {
        memcpy(unbracket, s + 1, slen - 2);
        unbracket[slen - 2] = 0;
        h = unbracket;
    }
    struct sockaddr_storage ss = {0};
    socklen_t len = 0;
    struct sockaddr_in *v4 = (struct sockaddr_in *)&ss;
    struct sockaddr_in6 *v6 = (struct sockaddr_in6 *)&ss;
    if (inet_pton(AF_INET, h, &v4->sin_addr) == 1) {
        v4->sin_family = AF_INET;
        v4->sin_port = htons((uint16_t)port);
        len = sizeof *v4;
    } else if (inet_pton(AF_INET6, h, &v6->sin6_addr) == 1) {
        v6->sin6_family = AF_INET6;
        v6->sin6_port = htons((uint16_t)port);
        len = sizeof *v6;
    } else {
        struct addrinfo hints = {.ai_socktype = SOCK_STREAM, .ai_flags = AI_PASSIVE}, *res = NULL;
        char pstr[16];
        snprintf(pstr, sizeof pstr, "%u", (unsigned)port);
        if (getaddrinfo(h, pstr, &hints, &res) != 0 || res == NULL) return -EINVAL;
        struct addrinfo *pick = res;
        for (struct addrinfo *a = res; a != NULL; a = a->ai_next) {
            if (a->ai_family == AF_INET) { pick = a; break; }
        }
        if (pick->ai_addrlen > sizeof ss) {
            freeaddrinfo(res);
            return -EINVAL;
        }
        memcpy(&ss, pick->ai_addr, pick->ai_addrlen);
        len = pick->ai_addrlen;
        freeaddrinfo(res);
    }
    int fd = mw_socket_create(ss.ss_family, SOCK_STREAM, 1);
    if (fd < 0) return -mw_portable_errno(errno);
    int on = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    if (bind(fd, (struct sockaddr *)&ss, len) != 0 || listen(fd, 1024) != 0) {
        int e = errno;
        close(fd);
        return -mw_portable_errno(e);
    }
    return fd;
}

int32_t mw_port(int32_t fd) {
    struct sockaddr_storage ss;
    socklen_t n = sizeof ss;
    if (getsockname(fd, (struct sockaddr *)&ss, &n) != 0) return -mw_portable_errno(errno);
    if (ss.ss_family == AF_INET) return ntohs(((struct sockaddr_in *)&ss)->sin_port);
    if (ss.ss_family == AF_INET6) return ntohs(((struct sockaddr_in6 *)&ss)->sin6_port);
    return -EINVAL;
}

int32_t mw_accept(int32_t fd) {
#ifdef __APPLE__
    int c = accept(fd, NULL, NULL);
    if (c < 0) return -mw_portable_errno(errno);
    if (fcntl(c, F_SETFD, FD_CLOEXEC) != 0) {
        int e = errno;
        close(c);
        return -mw_portable_errno(e);
    }
    int fl = fcntl(c, F_GETFL, 0);
    if (fl < 0 || fcntl(c, F_SETFL, fl | O_NONBLOCK) != 0) {
        int e = errno;
        close(c);
        return -mw_portable_errno(e);
    }
    int nosig = 1;
    (void)setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &nosig, sizeof nosig);
#else
    int c = accept4(fd, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
    if (c < 0) return -errno;
#endif
    int on = 1;
    (void)setsockopt(c, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
    return c;
}

int32_t mw_sock_error(int32_t fd) {
    int e = 0;
    socklen_t n = sizeof e;
    return getsockopt(fd, SOL_SOCKET, SO_ERROR, &e, &n) == 0 ? -mw_portable_errno(e) : -mw_portable_errno(errno);
}

int64_t mw_send(int32_t fd, const uint8_t *p, size_t n) {
#ifdef __APPLE__
    ssize_t r = send(fd, p, n, 0);
#else
    ssize_t r = send(fd, p, n, MSG_NOSIGNAL);
#endif
    return r < 0 ? -(int64_t)mw_portable_errno(errno) : r;
}

int64_t mw_recv(int32_t fd, uint8_t *p, size_t n) {
    ssize_t r = recv(fd, p, n, 0);
    return r < 0 ? -(int64_t)mw_portable_errno(errno) : r;
}

int32_t mw_set_nonblock(int32_t fd) {
    int f = fcntl(fd, F_GETFL, 0);
    if (f < 0) return -mw_portable_errno(errno);
    return fcntl(fd, F_SETFL, f | O_NONBLOCK) == 0 ? 0 : -mw_portable_errno(errno);
}

int64_t mw_fd_read(int32_t fd, uint8_t *p, size_t n) {
    ssize_t r = read(fd, p, n);
    return r < 0 ? -(int64_t)mw_portable_errno(errno) : r;
}

int64_t mw_fd_write(int32_t fd, const uint8_t *p, size_t n) {
    ssize_t r = write(fd, p, n);
    return r < 0 ? -(int64_t)mw_portable_errno(errno) : r;
}

void mw_close(int32_t fd) {
    if (fd < 0) return;
#ifdef __APPLE__
    if (fd < MW_PIPE_MAP_CAP) {
        int32_t wr = atomic_exchange_explicit(&g_pipe_wr[fd], 0, memory_order_acq_rel);
        if (wr > 0) close(wr - 1);
    }
#endif
    close(fd);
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
    return rc < 0 ? (e == EINTR ? 0 : -mw_portable_errno(e)) : rc;
}

int64_t mw_resolve(const uint8_t *host, size_t n, uint8_t *out, size_t cap) {
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 2) return -1;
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

int32_t mw_event_new(void) {
#ifdef __APPLE__
    return mw_pipe_new(1);
#else
    return eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
#endif
}

void mw_event_set(int32_t fd) {
#ifdef __APPLE__
    if (fd < 0 || fd >= MW_PIPE_MAP_CAP) return;
    int32_t wr = atomic_load_explicit(&g_pipe_wr[fd], memory_order_acquire);
    if (wr <= 0) return;
    uint8_t one = 1;
    ssize_t r = write(wr - 1, &one, 1);
    (void)r;
#else
    uint64_t one = 1;
    ssize_t r = write(fd, &one, sizeof one);
    (void)r;
#endif
}

void mw_event_clear(int32_t fd) {
#ifdef __APPLE__
    uint8_t buf[256];
    for (;;) {
        ssize_t r = read(fd, buf, sizeof buf);
        if (r > 0) continue;
        if (r < 0 && errno == EINTR) continue;
        break;
    }
#else
    uint64_t v;
    ssize_t r = read(fd, &v, sizeof v);
    (void)r;
#endif
}

int32_t mw_event_wait(int32_t fd, int32_t timeout_ms) {
    struct pollfd p;
    p.fd = fd;
    p.events = POLLIN;
    p.revents = 0;
    int rc = poll(&p, 1, timeout_ms);
    if (rc < 0) return errno == EINTR ? 0 : -mw_portable_errno(errno);
    if (rc > 0 && (p.revents & (POLLIN | POLLHUP | POLLERR))) return 1;
    return 0;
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

static void load_system_ca(SSL_CTX *c) {
    /* Honors SSL_CERT_FILE; BoringSSL's compiled-in default is not where OS distributions put it. */
    const char *env = getenv("SSL_CERT_FILE");
    if (env != NULL && env[0] != '\0' && SSL_CTX_load_verify_locations(c, env, NULL) == 1) {
        return;
    }
    ERR_clear_error();
#ifdef __APPLE__
    if (SSL_CTX_load_verify_locations(c, "/etc/ssl/cert.pem", NULL) == 1) return;
    ERR_clear_error();
    (void)SSL_CTX_set_default_verify_paths(c);
#else
    if (SSL_CTX_load_verify_locations(c, "/etc/ssl/certs/ca-certificates.crt", NULL) == 1) return;
    ERR_clear_error();
    if (SSL_CTX_load_verify_locations(c, "/etc/pki/tls/certs/ca-bundle.crt", NULL) == 1) return;
    ERR_clear_error();
    (void)SSL_CTX_set_default_verify_paths(c);
#endif
}

static void make_ctx(void) {
    SSL_CTX *c = SSL_CTX_new(TLS_client_method());
    if (c == NULL) return;
    SSL_CTX_set_min_proto_version(c, TLS1_2_VERSION);
    SSL_CTX_set_verify(c, SSL_VERIFY_PEER, NULL);
    SSL_CTX_set_mode(c, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER |
                            SSL_MODE_RELEASE_BUFFERS);
    load_system_ca(c);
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

static BIO_METHOD *g_ssl_bio_meth;
static pthread_once_t g_bio_once = PTHREAD_ONCE_INIT;

static int ssl_bio_read(BIO *b, char *buf, int len) {
    BIO_clear_retry_flags(b);
    SSL *outer = (SSL *)BIO_get_data(b);
    if (outer == NULL || buf == NULL || len <= 0) return -1;
    ERR_clear_error();
    int r = SSL_read(outer, buf, len);
    if (r > 0) return r;
    int err = SSL_get_error(outer, r);
    if (err == SSL_ERROR_WANT_READ) {
        BIO_set_retry_read(b);
        return -1;
    }
    if (err == SSL_ERROR_WANT_WRITE) {
        BIO_set_retry_write(b);
        return -1;
    }
    if (err == SSL_ERROR_ZERO_RETURN) return 0;
    return -1;
}

static int ssl_bio_write(BIO *b, const char *buf, int len) {
    BIO_clear_retry_flags(b);
    SSL *outer = (SSL *)BIO_get_data(b);
    if (outer == NULL || buf == NULL || len <= 0) return -1;
    ERR_clear_error();
    int r = SSL_write(outer, buf, len);
    if (r > 0) return r;
    int err = SSL_get_error(outer, r);
    if (err == SSL_ERROR_WANT_READ) {
        BIO_set_retry_read(b);
        return -1;
    }
    if (err == SSL_ERROR_WANT_WRITE) {
        BIO_set_retry_write(b);
        return -1;
    }
    return -1;
}

static long ssl_bio_ctrl(BIO *b, int cmd, long num, void *ptr) {
    (void)b;
    (void)num;
    (void)ptr;
    switch (cmd) {
    case BIO_CTRL_FLUSH:
    case BIO_CTRL_DUP:
        return 1;
    default:
        return 0;
    }
}

static void make_ssl_bio_meth(void) {
    BIO_METHOD *m = BIO_meth_new(BIO_get_new_index() | BIO_TYPE_SOURCE_SINK, "mw_outer_tls");
    if (m == NULL) return;
    BIO_meth_set_read(m, ssl_bio_read);
    BIO_meth_set_write(m, ssl_bio_write);
    BIO_meth_set_ctrl(m, ssl_bio_ctrl);
    g_ssl_bio_meth = m;
}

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

uint64_t mw_tls_new_over_tls(uint64_t outer_tls, const uint8_t *host, size_t n, int32_t offer_h2) {
    char s[256];
    unsigned char addr[16];
    static const uint8_t both[] = "\x02h2\x08http/1.1", one[] = "\x08http/1.1";
    pthread_once(&g_once, make_ctx);
    pthread_once(&g_bio_once, make_ssl_bio_meth);
    if (g_ctx == NULL || g_ssl_bio_meth == NULL || outer_tls == 0 || !cstr(host, n, s, sizeof s))
        return 0;
    SSL *ssl = SSL_new(g_ctx);
    if (ssl == NULL) return 0;
    BIO *bio = BIO_new(g_ssl_bio_meth);
    if (bio == NULL) {
        SSL_free(ssl);
        ERR_clear_error();
        return 0;
    }
    BIO_set_data(bio, (void *)ssl_of(outer_tls));
    BIO_set_init(bio, 1);
    int is_ip = inet_pton(AF_INET, s, addr) == 1 || inet_pton(AF_INET6, s, addr) == 1;
    int ok = is_ip ? X509_VERIFY_PARAM_set1_ip_asc(SSL_get0_param(ssl), s) == 1
                   : SSL_set_tlsext_host_name(ssl, s) == 1 && SSL_set1_host(ssl, s) == 1;
    ok = ok && (offer_h2 ? SSL_set_alpn_protos(ssl, both, sizeof both - 1)
                         : SSL_set_alpn_protos(ssl, one, sizeof one - 1)) == 0;
    if (!ok) {
        BIO_free(bio);
        SSL_free(ssl);
        ERR_clear_error();
        return 0;
    }
    BIO_up_ref(bio);
    SSL_set0_rbio(ssl, bio);
    SSL_set0_wbio(ssl, bio);
    SSL_set_connect_state(ssl);
    return (uint64_t)(uintptr_t)ssl;
}

void mw_tls_set_ignore_cert_errors(uint64_t t) {
    if (t != 0) SSL_set_verify(ssl_of(t), SSL_VERIFY_NONE, NULL);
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

static void write_tls_err(uint8_t *out, size_t cap, const char *fallback) {
    if (out == NULL || cap == 0) return;
    const char *m = ERR_reason_error_string(ERR_peek_last_error());
    if (m == NULL || m[0] == 0) m = fallback;
    size_t n = strlen(m);
    if (n >= cap) n = cap - 1;
    memcpy(out, m, n);
    out[n] = 0;
}

uint64_t mw_tls_server_ctx_new(const uint8_t *cert, size_t cert_n,
                               const uint8_t *key, size_t key_n,
                               const uint8_t *client_ca, size_t ca_n,
                               uint8_t *err_out, size_t err_cap) {
    char cert_p[4096], key_p[4096], ca_p[4096];
    if (!cstr(cert, cert_n, cert_p, sizeof cert_p) || !cstr(key, key_n, key_p, sizeof key_p)) {
        write_tls_err(err_out, err_cap, "invalid TLS cert or key path");
        return 0;
    }
    if (ca_n > 0 && !cstr(client_ca, ca_n, ca_p, sizeof ca_p)) {
        write_tls_err(err_out, err_cap, "invalid TLS client CA path");
        return 0;
    }
    ERR_clear_error();
    SSL_CTX *ctx = SSL_CTX_new(TLS_server_method());
    if (ctx == NULL) {
        write_tls_err(err_out, err_cap, "SSL_CTX_new failed");
        ERR_clear_error();
        return 0;
    }
    SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION);
    SSL_CTX_set_mode(ctx, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER |
                          SSL_MODE_RELEASE_BUFFERS);
    if (SSL_CTX_use_certificate_chain_file(ctx, cert_p) != 1) {
        write_tls_err(err_out, err_cap, "cannot load --tls-cert file");
        SSL_CTX_free(ctx);
        ERR_clear_error();
        return 0;
    }
    if (SSL_CTX_use_PrivateKey_file(ctx, key_p, SSL_FILETYPE_PEM) != 1) {
        write_tls_err(err_out, err_cap, "cannot load --tls-key file");
        SSL_CTX_free(ctx);
        ERR_clear_error();
        return 0;
    }
    if (SSL_CTX_check_private_key(ctx) != 1) {
        write_tls_err(err_out, err_cap, "TLS private key does not match certificate");
        SSL_CTX_free(ctx);
        ERR_clear_error();
        return 0;
    }
    if (ca_n > 0) {
        if (SSL_CTX_load_verify_locations(ctx, ca_p, NULL) != 1) {
            write_tls_err(err_out, err_cap, "cannot load --tls-client-ca file");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
        STACK_OF(X509_NAME) *names = SSL_load_client_CA_file(ca_p);
        if (names == NULL) {
            write_tls_err(err_out, err_cap, "cannot parse client CA subjects from --tls-client-ca");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
        SSL_CTX_set_client_CA_list(ctx, names);
        SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT, NULL);
    }
    ERR_clear_error();
    return (uint64_t)(uintptr_t)ctx;
}

void mw_tls_server_ctx_free(uint64_t ctx) {
    if (ctx != 0) SSL_CTX_free((SSL_CTX *)(uintptr_t)ctx);
    ERR_clear_error();
}

uint64_t mw_tls_accept(uint64_t ctx, int32_t fd) {
    if (ctx == 0 || fd < 0) return 0;
    ERR_clear_error();
    SSL *ssl = SSL_new((SSL_CTX *)(uintptr_t)ctx);
    if (ssl == NULL) {
        ERR_clear_error();
        return 0;
    }
    if (SSL_set_fd(ssl, fd) != 1) {
        SSL_free(ssl);
        ERR_clear_error();
        return 0;
    }
    SSL_set_accept_state(ssl);
    return (uint64_t)(uintptr_t)ssl;
}

uint64_t mw_tls_rpc_client_new(int32_t fd, const uint8_t *host, size_t host_n,
                               const uint8_t *ca_file, size_t ca_n,
                               const uint8_t *cert_file, size_t cert_n,
                               const uint8_t *key_file, size_t key_n,
                               uint8_t *err_out, size_t err_cap) {
    char hbuf[256], ca_p[4096], cert_p[4096], key_p[4096];
    if (fd < 0 || !cstr(host, host_n, hbuf, sizeof hbuf)) {
        write_tls_err(err_out, err_cap, "invalid remote host");
        return 0;
    }
    if (ca_n > 0 && !cstr(ca_file, ca_n, ca_p, sizeof ca_p)) {
        write_tls_err(err_out, err_cap, "invalid --tls-ca path");
        return 0;
    }
    if ((cert_n > 0) != (key_n > 0)) {
        write_tls_err(err_out, err_cap, "--tls-client-cert and --tls-client-key must both be set");
        return 0;
    }
    if (cert_n > 0 && (!cstr(cert_file, cert_n, cert_p, sizeof cert_p) ||
                       !cstr(key_file, key_n, key_p, sizeof key_p))) {
        write_tls_err(err_out, err_cap, "invalid client certificate or key path");
        return 0;
    }
    ERR_clear_error();
    SSL_CTX *ctx = SSL_CTX_new(TLS_client_method());
    if (ctx == NULL) {
        write_tls_err(err_out, err_cap, "SSL_CTX_new failed");
        return 0;
    }
    SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION);
    SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, NULL);
    SSL_CTX_set_mode(ctx, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER |
                          SSL_MODE_RELEASE_BUFFERS);
    if (ca_n > 0) {
        if (SSL_CTX_load_verify_locations(ctx, ca_p, NULL) != 1) {
            write_tls_err(err_out, err_cap, "cannot load --tls-ca file");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
    } else {
        load_system_ca(ctx);
        ERR_clear_error();
    }
    if (cert_n > 0) {
        if (SSL_CTX_use_certificate_chain_file(ctx, cert_p) != 1) {
            write_tls_err(err_out, err_cap, "cannot load --tls-client-cert file");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
        if (SSL_CTX_use_PrivateKey_file(ctx, key_p, SSL_FILETYPE_PEM) != 1) {
            write_tls_err(err_out, err_cap, "cannot load --tls-client-key file");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
        if (SSL_CTX_check_private_key(ctx) != 1) {
            write_tls_err(err_out, err_cap, "client TLS private key does not match certificate");
            SSL_CTX_free(ctx);
            ERR_clear_error();
            return 0;
        }
    }
    SSL *ssl = SSL_new(ctx);
    SSL_CTX_free(ctx); /* SSL holds its own reference to ctx */
    if (ssl == NULL) {
        write_tls_err(err_out, err_cap, "SSL_new failed");
        ERR_clear_error();
        return 0;
    }
    unsigned char addr[16];
    const char *v_host = hbuf;
    char unbracket_h[256];
    size_t hlen = strlen(hbuf);
    if (hlen >= 3 && hbuf[0] == '[' && hbuf[hlen - 1] == ']') {
        memcpy(unbracket_h, hbuf + 1, hlen - 2);
        unbracket_h[hlen - 2] = 0;
        v_host = unbracket_h;
    }
    int is_ip = inet_pton(AF_INET, v_host, addr) == 1 || inet_pton(AF_INET6, v_host, addr) == 1;
    int ok = is_ip ? X509_VERIFY_PARAM_set1_ip_asc(SSL_get0_param(ssl), v_host) == 1
                   : SSL_set_tlsext_host_name(ssl, v_host) == 1 && SSL_set1_host(ssl, v_host) == 1;
    ok = ok && SSL_set_fd(ssl, fd) == 1;
    if (!ok) {
        write_tls_err(err_out, err_cap, "failed configuring TLS hostname/socket");
        SSL_free(ssl);
        ERR_clear_error();
        return 0;
    }
    SSL_set_connect_state(ssl);
    ERR_clear_error();
    return (uint64_t)(uintptr_t)ssl;
}

/* A counting semaphore: each post lets one waiter through. */
int32_t mw_sem_new(void) {
#ifdef __APPLE__
    return mw_pipe_new(0);
#else
    return eventfd(0, EFD_SEMAPHORE | EFD_CLOEXEC);
#endif
}

void mw_sem_post(int32_t fd) {
#ifdef __APPLE__
    if (fd < 0 || fd >= MW_PIPE_MAP_CAP) return;
    int32_t wr = atomic_load_explicit(&g_pipe_wr[fd], memory_order_acquire);
    if (wr <= 0) return;
    uint8_t one = 1;
    while (write(wr - 1, &one, 1) < 0 && errno == EINTR) { }
#else
    mw_event_set(fd);
#endif
}

void mw_sem_wait(int32_t fd) {
#ifdef __APPLE__
    uint8_t b = 0;
    while (read(fd, &b, 1) < 0 && errno == EINTR) { }
#else
    uint64_t v;
    while (read(fd, &v, sizeof v) < 0 && errno == EINTR) { }
#endif
}

static _Atomic int32_t g_stop_fd = -1;
static void on_stop(int sig) {
    (void)sig;
    int e = errno;
    int32_t fd = atomic_load_explicit(&g_stop_fd, memory_order_acquire);
    if (fd >= 0) mw_event_set(fd);
    errno = e;
}
/* SIGTERM and SIGINT signal `fd` instead of killing the process, so state is flushed first. */
void mw_stop_on_signal(int32_t fd) {
    struct sigaction a = {.sa_handler = on_stop};
    atomic_store_explicit(&g_stop_fd, fd, memory_order_release);
    sigaction(SIGTERM, &a, NULL);
    sigaction(SIGINT, &a, NULL);
}

#ifndef __APPLE__
static char **g_argv;
__attribute__((constructor)) static void keep_args(int argc, char **argv) {
    (void)argc;
    g_argv = argv;
}
#endif
/* Restarts this program once, in place, with bounded per-thread tcache (Linux glibc only).
 *
 * Profiles are pinned to N = ncpu sharded worker lanes, so allocations stay thread-local and
 * Blood's per-thread slab cache does not fragment across threads. A tcache count of 7 (glibc
 * default) avoids arena-lock futex storms under parallel JS bursts while keeping idle RSS low. */
void mw_low_memory(void) {
#ifndef __APPLE__
    if (getenv("MARROW_TUNED") != NULL || g_argv == NULL) return;
    const char *old = getenv("GLIBC_TUNABLES");
    char tun[512];
    int n = snprintf(tun, sizeof tun, "%s%sglibc.malloc.tcache_count=7", old ? old : "", old && *old ? ":" : "");
    if (n < 0 || (size_t)n >= sizeof tun) return;
    setenv("MARROW_TUNED", "1", 1);
    setenv("GLIBC_TUNABLES", tun, 1);
    execv("/proc/self/exe", g_argv); /* On failure, carry on untuned. */
#endif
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

/* ---- Streaming file descriptors & flag helpers ---- */

int32_t mw_open_read(const uint8_t *path, size_t n) {
    char pbuf[4096];
    if (!cstr(path, n, pbuf, sizeof pbuf)) return -EINVAL;
    int fd = open(pbuf, O_RDONLY | O_CLOEXEC);
    return fd < 0 ? -mw_portable_errno(errno) : fd;
}

int32_t mw_open_read_nofollow(const uint8_t *path, size_t n) {
    char pbuf[4096];
    if (!cstr(path, n, pbuf, sizeof pbuf)) return -EINVAL;
    int fd = open(pbuf, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -mw_portable_errno(errno);
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        close(fd);
        return -EINVAL;
    }
    return fd;
}

int32_t mw_open_write_private(const uint8_t *path, size_t n, int32_t append) {
    char pbuf[4096];
    if (!cstr(path, n, pbuf, sizeof pbuf)) return -EINVAL;
    int flags = O_WRONLY | O_CREAT | O_CLOEXEC | O_NOFOLLOW | (append ? O_APPEND : O_TRUNC);
    int fd = open(pbuf, flags, 0600);
    if (fd < 0) return -mw_portable_errno(errno);
    struct stat st;
    if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_uid == geteuid()) {
        if (fchmod(fd, 0600) != 0) {
            int e = errno;
            close(fd);
            return -mw_portable_errno(e);
        }
    }
    return fd;
}

int32_t mw_mkdir_p_private(const uint8_t *path, size_t n) {
    char pbuf[4096];
    if (!cstr(path, n, pbuf, sizeof pbuf)) return -EINVAL;
    size_t len = strlen(pbuf);
    if (len == 0) return -EINVAL;
    while (len > 1 && pbuf[len - 1] == '/') pbuf[--len] = '\0';
    for (size_t i = 1; i <= len; i++) {
        if (pbuf[i] == '/' || pbuf[i] == '\0') {
            char saved = pbuf[i];
            pbuf[i] = '\0';
            if (pbuf[0] != '\0') {
                if (mkdir(pbuf, 0700) != 0 && errno != EEXIST) {
                    return -mw_portable_errno(errno);
                }
            }
            pbuf[i] = saved;
        }
    }
    struct stat st;
    if (stat(pbuf, &st) != 0 || !S_ISDIR(st.st_mode)) return -ENOTDIR;
    return 0;
}

int32_t mw_fd_getfl(int32_t fd) {
    int f = fcntl(fd, F_GETFL, 0);
    return f < 0 ? -mw_portable_errno(errno) : f;
}

int32_t mw_fd_setfl(int32_t fd, int32_t flags) {
    if (flags < 0) return -EINVAL;
    return fcntl(fd, F_SETFL, flags) == 0 ? 0 : -mw_portable_errno(errno);
}

int32_t mw_fd_is_stream(int32_t fd) {
    struct stat st;
    if (fstat(fd, &st) != 0) return 0;
    return (S_ISFIFO(st.st_mode) || S_ISSOCK(st.st_mode)) ? 1 : 0;
}

/* ---- Per-lane cooperative script-fuel cancellation ---- */

static _Atomic uint64_t g_lane_cancel[256];
static _Atomic uint64_t g_lane_conn[256];
static _Atomic uint64_t g_lane_job[256];
static _Thread_local int32_t tl_lane_idx = -1;
static _Thread_local uint64_t tl_lane_seen = 0;

void mw_lane_bind(int32_t lane, uint64_t conn, uint64_t job_hash) {
    tl_lane_idx = (lane >= 0 && lane < 256) ? lane : -1;
    tl_worker_sig_seen = g_worker_cancel_sig_seq;
    if (tl_lane_idx >= 0) {
        tl_lane_seen = atomic_load_explicit(&g_lane_cancel[tl_lane_idx], memory_order_acquire);
        atomic_store_explicit(&g_lane_job[tl_lane_idx], job_hash, memory_order_relaxed);
        atomic_store_explicit(&g_lane_conn[tl_lane_idx], conn, memory_order_release);
    }
}

void mw_lane_unbind(int32_t lane) {
    if (lane >= 0 && lane < 256) {
        atomic_store_explicit(&g_lane_conn[lane], 0, memory_order_release);
        atomic_store_explicit(&g_lane_job[lane], 0, memory_order_relaxed);
    }
    tl_lane_idx = -1;
}

void mw_lane_cancel_bump(int32_t lane, uint64_t conn, uint64_t job_hash) {
    if (lane < 0 || lane >= 256) return;
    uint64_t cur_conn = atomic_load_explicit(&g_lane_conn[lane], memory_order_acquire);
    if (cur_conn == 0 || cur_conn != conn) return;
    if (job_hash != 0) {
        uint64_t cur_job = atomic_load_explicit(&g_lane_job[lane], memory_order_relaxed);
        if (cur_job != job_hash) return;
    }
    atomic_fetch_add_explicit(&g_lane_cancel[lane], 1, memory_order_release);
}

int32_t mw_lane_cancelled(void) {
    if (tl_lane_idx < 0) return 0;
    if (g_worker_cancel_sig_seq != tl_worker_sig_seen) return 1;
    return atomic_load_explicit(&g_lane_cancel[tl_lane_idx], memory_order_relaxed) != tl_lane_seen ? 1 : 0;
}

/* ---- Deterministic virtual clock & per-profile SplitMix64 PRNG ---- */

typedef struct {
    uint64_t profile_id;
    uint64_t prng;
    int64_t  mono_ms;
    int64_t  unix_ms;
    uint8_t  used;
} DetProfile;

static pthread_mutex_t g_det_mu = PTHREAD_MUTEX_INITIALIZER;
static uint64_t g_det_seed = 0;
static int64_t  g_det_base_unix = 0;
static int64_t  g_det_base_mono = 1000000;
static uint64_t g_det_now_calls = 0;
static uint64_t g_det_rng_calls = 0;
static DetProfile *g_det_tab = NULL;
static size_t g_det_cap = 0;
static size_t g_det_len = 0;
static _Thread_local uint64_t tl_det_profile = 0;

static uint64_t splitmix64_next(uint64_t *state) {
    uint64_t z = (*state += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static size_t det_hash(uint64_t key, size_t mask) {
    uint64_t h = key * 0x9e3779b97f4a7c15ULL;
    h ^= h >> 33;
    return (size_t)(h & (uint64_t)mask);
}

static DetProfile *det_get_locked(uint64_t pid) {
    if (g_det_cap == 0 || (g_det_len + 1) * 2 >= g_det_cap) {
        size_t ncap = g_det_cap == 0 ? 64 : g_det_cap * 2;
        DetProfile *ntab = calloc(ncap, sizeof *ntab);
        if (ntab != NULL) {
            size_t nmask = ncap - 1;
            for (size_t i = 0; i < g_det_cap; i++) {
                if (!g_det_tab[i].used) continue;
                size_t at = det_hash(g_det_tab[i].profile_id, nmask);
                while (ntab[at].used) at = (at + 1) & nmask;
                ntab[at] = g_det_tab[i];
            }
            free(g_det_tab);
            g_det_tab = ntab;
            g_det_cap = ncap;
        } else if (g_det_cap == 0) {
            return NULL;
        }
    }
    size_t mask = g_det_cap - 1;
    size_t at = det_hash(pid, mask);
    while (g_det_tab[at].used) {
        if (g_det_tab[at].profile_id == pid) return &g_det_tab[at];
        at = (at + 1) & mask;
    }
    uint64_t s = g_det_seed ^ (pid * 0x9e3779b97f4a7c15ULL);
    (void)splitmix64_next(&s);
    g_det_tab[at].profile_id = pid;
    g_det_tab[at].prng = s;
    g_det_tab[at].mono_ms = g_det_base_mono;
    g_det_tab[at].unix_ms = g_det_base_unix;
    g_det_tab[at].used = 1;
    g_det_len++;
    return &g_det_tab[at];
}

void mw_det_configure(int32_t mode, uint64_t seed, int64_t base_unix_ms, int64_t base_mono_ms) {
    pthread_mutex_lock(&g_det_mu);
    free(g_det_tab);
    g_det_tab = NULL;
    g_det_cap = 0;
    g_det_len = 0;
    g_det_seed = seed;
    g_det_base_unix = base_unix_ms;
    g_det_base_mono = base_mono_ms > 0 ? base_mono_ms : 1000000;
    g_det_now_calls = 0;
    g_det_rng_calls = 0;
    atomic_store_explicit(&g_det_mode, mode, memory_order_release);
    pthread_mutex_unlock(&g_det_mu);
}

int32_t mw_det_mode(void) { return atomic_load_explicit(&g_det_mode, memory_order_relaxed); }

uint64_t mw_det_seed(void) {
    pthread_mutex_lock(&g_det_mu);
    uint64_t s = g_det_seed;
    pthread_mutex_unlock(&g_det_mu);
    return s;
}

int64_t mw_det_base_unix_ms(void) {
    pthread_mutex_lock(&g_det_mu);
    int64_t v = g_det_base_unix;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

int64_t mw_det_base_mono_ms(void) {
    pthread_mutex_lock(&g_det_mu);
    int64_t v = g_det_base_mono;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

void mw_det_bind(uint64_t profile_id) { tl_det_profile = profile_id; }

int64_t mw_det_now_ms(void) {
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 0) return mw_now_ms();
    pthread_mutex_lock(&g_det_mu);
    g_det_now_calls++;
    DetProfile *p = det_get_locked(tl_det_profile);
    int64_t v = p != NULL ? p->mono_ms : g_det_base_mono;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

int64_t mw_det_unix_ms(void) {
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 0) return mw_unix_ms();
    pthread_mutex_lock(&g_det_mu);
    g_det_now_calls++;
    DetProfile *p = det_get_locked(tl_det_profile);
    int64_t v = p != NULL ? p->unix_ms : g_det_base_unix;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

void mw_det_advance(int64_t target_mono_ms) {
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 0) return;
    pthread_mutex_lock(&g_det_mu);
    DetProfile *p = det_get_locked(tl_det_profile);
    if (p != NULL && target_mono_ms > p->mono_ms) {
        int64_t delta = target_mono_ms - p->mono_ms;
        p->mono_ms += delta;
        p->unix_ms += delta;
    }
    pthread_mutex_unlock(&g_det_mu);
}

uint64_t mw_det_random_u64(void) {
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 0) {
        uint64_t v = 0;
        (void)RAND_bytes((uint8_t *)&v, sizeof v);
        return v;
    }
    pthread_mutex_lock(&g_det_mu);
    g_det_rng_calls++;
    DetProfile *p = det_get_locked(tl_det_profile);
    uint64_t v = p != NULL ? splitmix64_next(&p->prng) : 0;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

void mw_det_random_bytes(uint8_t *out, size_t n) {
    if (out == NULL || n == 0) return;
    if (atomic_load_explicit(&g_det_mode, memory_order_relaxed) == 0) {
        (void)RAND_bytes(out, n);
        return;
    }
    pthread_mutex_lock(&g_det_mu);
    g_det_rng_calls++;
    DetProfile *p = det_get_locked(tl_det_profile);
    size_t i = 0;
    while (i < n) {
        uint64_t v = p != NULL ? splitmix64_next(&p->prng) : 0;
        for (int b = 0; b < 8 && i < n; b++, i++) {
            out[i] = (uint8_t)((v >> (56 - b * 8)) & 0xFF);
        }
    }
    pthread_mutex_unlock(&g_det_mu);
}

uint64_t mw_det_now_calls(void) {
    pthread_mutex_lock(&g_det_mu);
    uint64_t v = g_det_now_calls;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

uint64_t mw_det_rng_calls(void) {
    pthread_mutex_lock(&g_det_mu);
    uint64_t v = g_det_rng_calls;
    pthread_mutex_unlock(&g_det_mu);
    return v;
}

void mw_det_take_counters(uint64_t *out_pair, size_t cap) {
    pthread_mutex_lock(&g_det_mu);
    if (out_pair != NULL && cap >= 2) {
        out_pair[0] = g_det_now_calls;
        out_pair[1] = g_det_rng_calls;
    }
    g_det_now_calls = 0;
    g_det_rng_calls = 0;
    pthread_mutex_unlock(&g_det_mu);
}

void mw_det_add_counters(uint64_t now_delta, uint64_t rng_delta) {
    pthread_mutex_lock(&g_det_mu);
    g_det_now_calls += now_delta;
    g_det_rng_calls += rng_delta;
    pthread_mutex_unlock(&g_det_mu);
}

/* ---- Cross-thread Replay / Record HTTP fixture store ---- */

typedef struct {
    uint8_t *data;
    size_t   len;
} TapeBlob;

typedef struct {
    uint8_t *k1;
    size_t   k1_len;
    uint8_t *k2;
    size_t   k2_len;
    uint8_t *payload;
    size_t   payload_len;
    uint8_t  consumed;
} ReplayEntry;

static pthread_mutex_t g_tape_mu = PTHREAD_MUTEX_INITIALIZER;
static TapeBlob *g_rec_items = NULL;
static size_t g_rec_len = 0;
static size_t g_rec_cap = 0;

static ReplayEntry *g_rpl_items = NULL;
static size_t g_rpl_len = 0;
static size_t g_rpl_cap = 0;

static uint8_t *dup_bytes(const uint8_t *p, size_t n) {
    if (n == 0) return NULL;
    uint8_t *copy = malloc(n);
    if (copy != NULL) memcpy(copy, p, n);
    return copy;
}

void mw_tape_rec_clear(void) {
    pthread_mutex_lock(&g_tape_mu);
    for (size_t i = 0; i < g_rec_len; i++) free(g_rec_items[i].data);
    free(g_rec_items);
    g_rec_items = NULL;
    g_rec_len = 0;
    g_rec_cap = 0;
    pthread_mutex_unlock(&g_tape_mu);
}

int32_t mw_tape_rec_push(const uint8_t *line, size_t n) {
    if (line == NULL || n == 0) return -EINVAL;
    pthread_mutex_lock(&g_tape_mu);
    if (g_rec_len == g_rec_cap) {
        size_t ncap = g_rec_cap == 0 ? 64 : g_rec_cap * 2;
        TapeBlob *nb = realloc(g_rec_items, ncap * sizeof *nb);
        if (nb == NULL) {
            pthread_mutex_unlock(&g_tape_mu);
            return -ENOMEM;
        }
        g_rec_items = nb;
        g_rec_cap = ncap;
    }
    uint8_t *copy = dup_bytes(line, n);
    if (copy == NULL) {
        pthread_mutex_unlock(&g_tape_mu);
        return -ENOMEM;
    }
    g_rec_items[g_rec_len].data = copy;
    g_rec_items[g_rec_len].len = n;
    g_rec_len++;
    pthread_mutex_unlock(&g_tape_mu);
    return 0;
}

uint64_t mw_tape_rec_count(void) {
    pthread_mutex_lock(&g_tape_mu);
    uint64_t n = (uint64_t)g_rec_len;
    pthread_mutex_unlock(&g_tape_mu);
    return n;
}

size_t mw_tape_rec_len(uint64_t idx) {
    pthread_mutex_lock(&g_tape_mu);
    size_t n = idx < (uint64_t)g_rec_len ? g_rec_items[idx].len : 0;
    pthread_mutex_unlock(&g_tape_mu);
    return n;
}

size_t mw_tape_rec_copy(uint64_t idx, uint8_t *out, size_t cap) {
    pthread_mutex_lock(&g_tape_mu);
    size_t n = 0;
    if (idx < (uint64_t)g_rec_len && out != NULL) {
        n = g_rec_items[idx].len;
        if (n > cap) n = cap;
        if (n > 0) memcpy(out, g_rec_items[idx].data, n);
    }
    pthread_mutex_unlock(&g_tape_mu);
    return n;
}

void mw_tape_rpl_clear(void) {
    pthread_mutex_lock(&g_tape_mu);
    for (size_t i = 0; i < g_rpl_len; i++) {
        free(g_rpl_items[i].k1);
        free(g_rpl_items[i].k2);
        free(g_rpl_items[i].payload);
    }
    free(g_rpl_items);
    g_rpl_items = NULL;
    g_rpl_len = 0;
    g_rpl_cap = 0;
    pthread_mutex_unlock(&g_tape_mu);
}

int32_t mw_tape_rpl_add(const uint8_t *k1, size_t k1_n, const uint8_t *k2, size_t k2_n,
                        const uint8_t *payload, size_t payload_n) {
    if (k1 == NULL || k1_n == 0 || payload == NULL || payload_n == 0) return -EINVAL;
    pthread_mutex_lock(&g_tape_mu);
    if (g_rpl_len == g_rpl_cap) {
        size_t ncap = g_rpl_cap == 0 ? 64 : g_rpl_cap * 2;
        ReplayEntry *ne = realloc(g_rpl_items, ncap * sizeof *ne);
        if (ne == NULL) {
            pthread_mutex_unlock(&g_tape_mu);
            return -ENOMEM;
        }
        g_rpl_items = ne;
        g_rpl_cap = ncap;
    }
    uint8_t *c1 = dup_bytes(k1, k1_n);
    uint8_t *c2 = k2_n > 0 ? dup_bytes(k2, k2_n) : NULL;
    uint8_t *cp = dup_bytes(payload, payload_n);
    if (c1 == NULL || (k2_n > 0 && c2 == NULL) || cp == NULL) {
        free(c1);
        free(c2);
        free(cp);
        pthread_mutex_unlock(&g_tape_mu);
        return -ENOMEM;
    }
    g_rpl_items[g_rpl_len].k1 = c1;
    g_rpl_items[g_rpl_len].k1_len = k1_n;
    g_rpl_items[g_rpl_len].k2 = c2;
    g_rpl_items[g_rpl_len].k2_len = k2_n;
    g_rpl_items[g_rpl_len].payload = cp;
    g_rpl_items[g_rpl_len].payload_len = payload_n;
    g_rpl_items[g_rpl_len].consumed = 0;
    g_rpl_len++;
    pthread_mutex_unlock(&g_tape_mu);
    return 0;
}

static int bytes_eq(const uint8_t *a, size_t an, const uint8_t *b, size_t bn) {
    return an == bn && (an == 0 || memcmp(a, b, an) == 0);
}

int64_t mw_tape_rpl_match(const uint8_t *k1, size_t k1_n, const uint8_t *k2, size_t k2_n) {
    pthread_mutex_lock(&g_tape_mu);
    int64_t hit = -1;
    for (size_t i = 0; i < g_rpl_len; i++) {
        if (g_rpl_items[i].consumed) continue;
        if (bytes_eq(g_rpl_items[i].k1, g_rpl_items[i].k1_len, k1, k1_n)) {
            g_rpl_items[i].consumed = 1;
            hit = (int64_t)i;
            break;
        }
    }
    if (hit < 0 && k2 != NULL && k2_n > 0) {
        for (size_t i = 0; i < g_rpl_len; i++) {
            if (g_rpl_items[i].consumed) continue;
            if (bytes_eq(g_rpl_items[i].k2, g_rpl_items[i].k2_len, k2, k2_n) ||
                bytes_eq(g_rpl_items[i].k1, g_rpl_items[i].k1_len, k2, k2_n)) {
                g_rpl_items[i].consumed = 1;
                hit = (int64_t)i;
                break;
            }
        }
    }
    pthread_mutex_unlock(&g_tape_mu);
    return hit;
}

size_t mw_tape_rpl_len(uint64_t idx) {
    pthread_mutex_lock(&g_tape_mu);
    size_t n = idx < (uint64_t)g_rpl_len ? g_rpl_items[idx].payload_len : 0;
    pthread_mutex_unlock(&g_tape_mu);
    return n;
}

size_t mw_tape_rpl_copy(uint64_t idx, uint8_t *out, size_t cap) {
    pthread_mutex_lock(&g_tape_mu);
    size_t n = 0;
    if (idx < (uint64_t)g_rpl_len && out != NULL) {
        n = g_rpl_items[idx].payload_len;
        if (n > cap) n = cap;
        if (n > 0) memcpy(out, g_rpl_items[idx].payload, n);
    }
    pthread_mutex_unlock(&g_tape_mu);
    return n;
}

void mw_tape_rpl_reset(void) {
    pthread_mutex_lock(&g_tape_mu);
    for (size_t i = 0; i < g_rpl_len; i++) g_rpl_items[i].consumed = 0;
    pthread_mutex_unlock(&g_tape_mu);
}

/* ---- Multi-process worker supervision & socketpair IPC ---- */

int32_t mw_socketpair(int32_t *out_fds, size_t cap) {
    if (out_fds == NULL || cap < 2) return -EINVAL;
    int sv[2] = {-1, -1};
#if defined(SOCK_CLOEXEC)
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, sv) != 0) {
        return -mw_portable_errno(errno);
    }
#else
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, sv) != 0) {
        return -mw_portable_errno(errno);
    }
    (void)fcntl(sv[0], F_SETFD, FD_CLOEXEC);
    (void)fcntl(sv[1], F_SETFD, FD_CLOEXEC);
#endif
    int buf_sz = 262144;
    for (int i = 0; i < 2; i++) {
#ifdef SO_NOSIGPIPE
        int one = 1;
        (void)setsockopt(sv[i], SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
        (void)setsockopt(sv[i], SOL_SOCKET, SO_SNDBUF, &buf_sz, sizeof buf_sz);
        (void)setsockopt(sv[i], SOL_SOCKET, SO_RCVBUF, &buf_sz, sizeof buf_sz);
    }
    out_fds[0] = (int32_t)sv[0];
    out_fds[1] = (int32_t)sv[1];
    return 0;
}

size_t mw_exe_path(uint8_t *out, size_t cap) {
    if (out == NULL || cap == 0) return 0;
#ifdef __APPLE__
    uint32_t sz = (uint32_t)cap;
    char tmp[4096];
    uint32_t tsz = (uint32_t)sizeof(tmp);
    if (_NSGetExecutablePath(tmp, &tsz) != 0) return 0;
    char real_buf[4096];
    const char *src = realpath(tmp, real_buf) != NULL ? real_buf : tmp;
    size_t n = strlen(src);
    if (n > cap) n = cap;
    memcpy(out, src, n);
    (void)sz;
    return n;
#else
    ssize_t n = readlink("/proc/self/exe", (char *)out, cap);
    return n > 0 ? (size_t)n : 0;
#endif
}

int64_t mw_pid(void) {
    return (int64_t)getpid();
}

int32_t mw_is_macos(void) {
#ifdef __APPLE__
    return 1;
#else
    return 0;
#endif
}

int32_t mw_dup_cloexec(int32_t fd) {
    if (fd < 0) return -EINVAL;
    int nfd = fcntl((int)fd, F_DUPFD_CLOEXEC, 5);
    return nfd < 0 ? -mw_portable_errno(errno) : (int32_t)nfd;
}

int32_t mw_flock_exclusive(const uint8_t *path, size_t len) {
    char p[4096];
    if (!cstr(path, len, p, sizeof p)) return -EINVAL;
    int fd = open(p, O_CREAT | O_RDWR | O_CLOEXEC, 0600);
    if (fd < 0) return -mw_portable_errno(errno);
    if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        int e = errno;
        close(fd);
        return -mw_portable_errno(e);
    }
    return (int32_t)fd;
}

int32_t mw_execv_path(const uint8_t *exe, size_t exe_len,
                      const uint8_t *args_nul, size_t args_len) {
    if (exe == NULL || exe_len == 0 || exe_len >= 4096) return -EINVAL;
    char exe_buf[4096];
    memcpy(exe_buf, exe, exe_len);
    exe_buf[exe_len] = '\0';
    char *arg_copy = NULL;
    char *argv[512];
    size_t argc = 0;
    argv[argc++] = exe_buf;
    if (args_nul != NULL && args_len > 0) {
        arg_copy = malloc(args_len + 1);
        if (arg_copy == NULL) return -ENOMEM;
        memcpy(arg_copy, args_nul, args_len);
        arg_copy[args_len] = '\0';
        size_t pos = 0;
        while (pos < args_len && argc < 511) {
            if (arg_copy[pos] == '\0') { pos++; continue; }
            argv[argc++] = arg_copy + pos;
            while (pos < args_len && arg_copy[pos] != '\0') pos++;
            if (pos < args_len) pos++;
        }
    }
    argv[argc] = NULL;
    execv(exe_buf, argv);
    int e = errno;
    free(arg_copy);
    return -mw_portable_errno(e);
}

static void mw_clear_cloexec_and_block(int fd) {
    int fdfl = fcntl(fd, F_GETFD);
    if (fdfl >= 0) (void)fcntl(fd, F_SETFD, fdfl & ~FD_CLOEXEC);
    int fl = fcntl(fd, F_GETFL);
    if (fl >= 0) (void)fcntl(fd, F_SETFL, fl & ~O_NONBLOCK);
}

int64_t mw_worker_spawn(const uint8_t *exe, size_t exe_len,
                        const uint8_t *args_nul, size_t args_len,
                        int32_t rpc_child_fd, int32_t broker_child_fd) {
    if (exe == NULL || exe_len == 0 || exe_len >= 4096) return -EINVAL;
    if (rpc_child_fd < 0 || broker_child_fd < 0 || rpc_child_fd == broker_child_fd) return -EINVAL;

    char exe_buf[4096];
    memcpy(exe_buf, exe, exe_len);
    exe_buf[exe_len] = '\0';

    /* Parse NUL-separated arguments BEFORE fork() so child stays async-signal-safe. */
    char *arg_copy = NULL;
    char *argv[256];
    size_t argc = 0;
    argv[argc++] = exe_buf;
    if (args_nul != NULL && args_len > 0) {
        arg_copy = malloc(args_len + 1);
        if (arg_copy == NULL) return -ENOMEM;
        memcpy(arg_copy, args_nul, args_len);
        arg_copy[args_len] = '\0';
        size_t pos = 0;
        while (pos < args_len && argc < 255) {
            if (arg_copy[pos] == '\0') { pos++; continue; }
            argv[argc++] = arg_copy + pos;
            while (pos < args_len && arg_copy[pos] != '\0') pos++;
            if (pos < args_len) pos++;
        }
    }
    argv[argc] = NULL;

    pid_t pid = fork();
    if (pid < 0) {
        int e = errno;
        free(arg_copy);
        return -mw_portable_errno(e);
    }
    if (pid == 0) {
        /* Child process: place rpc_child_fd at fd 3 and broker_child_fd at fd 4. */
#ifdef __linux__
        (void)prctl(PR_SET_PDEATHSIG, SIGKILL);
#endif
        int rfd = (int)rpc_child_fd;
        int bfd = (int)broker_child_fd;
        if (rfd == 4) {
            int tmp = fcntl(rfd, F_DUPFD, 5);
            if (tmp < 0) _exit(126);
            rfd = tmp;
        }
        if (bfd == 3) {
            int tmp = fcntl(bfd, F_DUPFD, 5);
            if (tmp < 0) _exit(126);
            bfd = tmp;
        }
        if (rfd != 3) {
            if (dup2(rfd, 3) < 0) _exit(126);
        }
        if (bfd != 4) {
            if (dup2(bfd, 4) < 0) _exit(126);
        }
        mw_clear_cloexec_and_block(3);
        mw_clear_cloexec_and_block(4);
        /* Close inherited non-CLOEXEC fds >= 5 cleanly (Marrow already sets CLOEXEC on sockets). */
        long max_fd = sysconf(_SC_OPEN_MAX);
        if (max_fd < 64 || max_fd > 4096) max_fd = 1024;
        for (int fd = 5; fd < (int)max_fd; fd++) (void)close(fd);
        execv(exe_buf, argv);
        _exit(127);
    }
    free(arg_copy);
    return (int64_t)pid;
}

int32_t mw_worker_wait(int64_t pid, int32_t *out_status, size_t cap) {
    if (pid <= 0) return -EINVAL;
    int st = 0;
    pid_t r = waitpid((pid_t)pid, &st, WNOHANG);
    if (r == 0) return 0;
    if (r < 0) return -mw_portable_errno(errno);
    if (out_status != NULL && cap >= 2) {
        if (WIFEXITED(st)) {
            out_status[0] = (int32_t)WEXITSTATUS(st);
            out_status[1] = 0;
        } else if (WIFSIGNALED(st)) {
            int sig = WTERMSIG(st);
            out_status[0] = (int32_t)(128 + sig);
            out_status[1] = (int32_t)sig;
        } else {
            out_status[0] = -1;
            out_status[1] = 0;
        }
    }
    return 1;
}

int32_t mw_worker_kill(int64_t pid, int32_t sig) {
    if (pid <= 0) return -EINVAL;
    if (kill((pid_t)pid, (int)sig) != 0) return -mw_portable_errno(errno);
    return 0;
}

int32_t mw_worker_cancel_signal(int64_t pid) {
    if (pid <= 0) return -EINVAL;
    if (kill((pid_t)pid, SIGUSR1) != 0) return -mw_portable_errno(errno);
    return 0;
}

int64_t mw_file_mtime_ms(const uint8_t *path, size_t path_len) {
    char p[4096];
    if (!cstr(path, path_len, p, sizeof p)) return -1;
    struct stat st;
    if (stat(p, &st) != 0) return -1;
#ifdef __APPLE__
    return (int64_t)st.st_mtimespec.tv_sec * 1000LL + (int64_t)(st.st_mtimespec.tv_nsec / 1000000LL);
#else
    return (int64_t)st.st_mtim.tv_sec * 1000LL + (int64_t)(st.st_mtim.tv_nsec / 1000000LL);
#endif
}

static void mw_list_dir_walk(const char *root, const char *rel, int depth, uint8_t *out, size_t cap, size_t *pos) {
    if (depth > 32) return;
    char full[4096];
    int n = rel[0] ? snprintf(full, sizeof full, "%s/%s", root, rel) : snprintf(full, sizeof full, "%s", root);
    if (n <= 0 || (size_t)n >= sizeof full) return;
    DIR *dp = opendir(full);
    if (!dp) return;
    struct dirent *ent;
    while ((ent = readdir(dp)) != NULL) {
        const char *nm = ent->d_name;
        if (nm[0] == '.' && (nm[1] == '\0' || (nm[1] == '.' && nm[2] == '\0'))) continue;
        char child_rel[4096];
        int rn = rel[0] ? snprintf(child_rel, sizeof child_rel, "%s/%s", rel, nm) : snprintf(child_rel, sizeof child_rel, "%s", nm);
        if (rn <= 0 || (size_t)rn >= sizeof child_rel) continue;
        char child_full[4096];
        int fn = snprintf(child_full, sizeof child_full, "%s/%s", root, child_rel);
        if (fn <= 0 || (size_t)fn >= sizeof child_full) continue;
        struct stat st;
        if (stat(child_full, &st) != 0) continue;
        if (S_ISDIR(st.st_mode)) {
            mw_list_dir_walk(root, child_rel, depth + 1, out, cap, pos);
        } else if (S_ISREG(st.st_mode)) {
            size_t rlen = (size_t)rn;
            if (*pos + rlen + 1 <= cap) {
                memcpy(out + *pos, child_rel, rlen);
                out[*pos + rlen] = '\n';
                *pos += rlen + 1;
            }
        }
    }
    closedir(dp);
}

/* Recursively lists regular files under `dir` as newline-separated relative paths.
 * Returns -1 if `dir` is not a directory, else the byte length written to `out`. */
int64_t mw_list_dir_rec(const uint8_t *dir, size_t dir_len, uint8_t *out, size_t cap) {
    char p[4096];
    if (!cstr(dir, dir_len, p, sizeof p)) return -1;
    struct stat st;
    if (stat(p, &st) != 0 || !S_ISDIR(st.st_mode)) return -1;
    if (!out || cap == 0) return 0;
    size_t pos = 0;
    mw_list_dir_walk(p, "", 0, out, cap, &pos);
    return (int64_t)pos;
}
