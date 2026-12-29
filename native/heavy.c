#ifdef __APPLE__
#define _DARWIN_C_SOURCE
#else
#define _GNU_SOURCE
#endif
#include "shim.h"

#include <arpa/inet.h>
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifdef __APPLE__
#include <sys/event.h>
#else
#include <sys/prctl.h>
#include <sys/syscall.h>
#endif

#include <openssl/rand.h>
#include <openssl/sha.h>

#ifdef __APPLE__
static int32_t heavy_portable_errno(int e) {
    switch (e) {
    case EAGAIN: return 11;
    case ELOOP:  return 40;
    default:     return (int32_t)e;
    }
}

static int heavy_socket_nb_cloexec(int family) {
    int fd = socket(family, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    if (fcntl(fd, F_SETFD, FD_CLOEXEC) != 0) {
        int e = errno;
        close(fd);
        errno = e;
        return -1;
    }
    int fl = fcntl(fd, F_GETFL, 0);
    if (fl < 0 || fcntl(fd, F_SETFL, fl | O_NONBLOCK) != 0) {
        int e = errno;
        close(fd);
        errno = e;
        return -1;
    }
    int nosig = 1;
    (void)setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &nosig, sizeof nosig);
    return fd;
}

static int heavy_pipe_cloexec(int pfd[2]) {
    if (pipe(pfd) != 0) return -1;
    if (fcntl(pfd[0], F_SETFD, FD_CLOEXEC) != 0 || fcntl(pfd[1], F_SETFD, FD_CLOEXEC) != 0) {
        int e = errno;
        close(pfd[0]);
        close(pfd[1]);
        errno = e;
        return -1;
    }
    return 0;
}
#else
static int32_t heavy_portable_errno(int e) { return (int32_t)e; }

static int heavy_socket_nb_cloexec(int family) {
    return socket(family, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
}

static int heavy_pipe_cloexec(int pfd[2]) {
    return pipe2(pfd, O_CLOEXEC);
}
#endif

#define HEAVY_MAX_WS_MSG   (32u * 1024u * 1024u)
#define HEAVY_MAX_RX_BUF   (34u * 1024u * 1024u)
#define HEAVY_MAX_HDR_BYTES 16384u
#define HEAVY_STDERR_CAP   65536u
#define HEAVY_RM_MAX_DEPTH 64

typedef struct {
    pid_t    pid;
    int      stderr_fd;
    int      death_fd;
    char     user_data_dir[512];
    int      owns_user_data_dir;
    char     ws_url[1024];
    int      ws_fd;
    uint8_t *rx_buf;
    size_t   rx_len;
    size_t   rx_cap;
    uint8_t *msg_buf;
    size_t   msg_len;
    size_t   msg_cap;
    int      in_frag;
    char     last_err[256];
} HeavyConn;

static HeavyConn *conn_of(uint64_t h) { return (HeavyConn *)(uintptr_t)h; }

static int64_t mono_ms(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

static void write_err(uint8_t *out, size_t cap, const char *msg) {
    if (out == NULL || cap == 0) return;
    size_t n = strlen(msg);
    if (n >= cap) n = cap - 1;
    memcpy(out, msg, n);
    out[n] = 0;
}

static void set_last_err(HeavyConn *c, const char *msg) {
    if (c == NULL) return;
    size_t n = strlen(msg);
    if (n >= sizeof(c->last_err)) n = sizeof(c->last_err) - 1;
    memcpy(c->last_err, msg, n);
    c->last_err[n] = 0;
}

static int copy_cstr(const uint8_t *p, size_t n, char *out, size_t cap) {
    if (n >= cap) return 0;
    if (n > 0 && memchr(p, 0, n) != NULL) return 0;
    if (n > 0) memcpy(out, p, n);
    out[n] = 0;
    return 1;
}

/* Creates or truncates a file with mode 0600 and O_NOFOLLOW, writing all bytes. */
int32_t mw_write_file_private(const uint8_t *path, size_t path_len,
                              const uint8_t *data, size_t data_len) {
    if (path == NULL || path_len == 0 || path_len >= 4096 || memchr(path, 0, path_len) != NULL)
        return -EINVAL;
    char pbuf[4096];
    memcpy(pbuf, path, path_len);
    pbuf[path_len] = 0;
    int fd = open(pbuf, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0) return -heavy_portable_errno(errno);
    if (fchmod(fd, 0600) != 0) {
        int e = errno;
        close(fd);
        return -heavy_portable_errno(e);
    }
    size_t at = 0;
    while (at < data_len) {
        ssize_t w = write(fd, data + at, data_len - at);
        if (w > 0) {
            at += (size_t)w;
            continue;
        }
        if (w < 0 && errno == EINTR) continue;
        int e = w < 0 ? errno : EIO;
        close(fd);
        return -heavy_portable_errno(e);
    }
    if (close(fd) != 0) return -heavy_portable_errno(errno);
    return 0;
}

size_t mw_getcwd(uint8_t *out, size_t cap) {
    if (out == NULL || cap == 0) return 0;
    char buf[4096];
    if (getcwd(buf, sizeof(buf)) == NULL) return 0;
    size_t n = strlen(buf);
    if (n > cap) n = cap;
    memcpy(out, buf, n);
    return n;
}

/* Safe recursive removal of an ephemeral /tmp/marrow-t3-* directory without spawning a shell. */
static void rm_rf_fd(int dirfd, int depth) {
    if (depth > HEAVY_RM_MAX_DEPTH) {
        close(dirfd);
        return;
    }
    DIR *d = fdopendir(dirfd);
    if (d == NULL) {
        close(dirfd);
        return;
    }
    struct dirent *ent;
    while ((ent = readdir(d)) != NULL) {
        if (strcmp(ent->d_name, ".") == 0 || strcmp(ent->d_name, "..") == 0) continue;
        struct stat st;
        if (fstatat(dirfd, ent->d_name, &st, AT_SYMLINK_NOFOLLOW) != 0) continue;
        if (S_ISDIR(st.st_mode)) {
            int sub = openat(dirfd, ent->d_name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
            if (sub >= 0) rm_rf_fd(sub, depth + 1);
            (void)unlinkat(dirfd, ent->d_name, AT_REMOVEDIR);
        } else {
            (void)unlinkat(dirfd, ent->d_name, 0);
        }
    }
    closedir(d);
}

static void rm_rf_temp_dir(const char *path) {
    if (path == NULL || strncmp(path, "/tmp/marrow-t3-", 15) != 0) return;
    int fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (fd >= 0) rm_rf_fd(fd, 0);
    (void)rmdir(path);
}

static void reap_child(pid_t pid) {
    if (pid <= 0) return;
    /* Signal the entire process group created via setsid(), plus pid directly. */
    (void)kill(-pid, SIGTERM);
    (void)kill(pid, SIGTERM);
    int st = 0;
    int reaped = 0;
    int64_t deadline = mono_ms() + 1500;
    for (;;) {
        pid_t r = waitpid(pid, &st, WNOHANG);
        if (r == pid || (r < 0 && errno == ECHILD)) {
            reaped = 1;
            break;
        }
        if (mono_ms() >= deadline) break;
        struct timespec ts = {0, 10 * 1000 * 1000};
        nanosleep(&ts, NULL);
    }
    if (!reaped) {
        (void)kill(-pid, SIGKILL);
        (void)kill(pid, SIGKILL);
        while (waitpid(pid, &st, 0) < 0 && errno == EINTR) { }
    }
    /* Wait briefly for any lingering renderer/zygote children in Chrome's process group (-pid)
     * to exit after the main process terminates, escalating to SIGKILL if needed. */
    int64_t pg_start = mono_ms();
    int pg_killed = 0;
    while (kill(-pid, 0) == 0) {
        int64_t elapsed = mono_ms() - pg_start;
        if (!pg_killed && elapsed >= 150) {
            (void)kill(-pid, SIGKILL);
            pg_killed = 1;
        }
        if (elapsed >= 1000) break;
        struct timespec ts = {0, 10 * 1000 * 1000};
        nanosleep(&ts, NULL);
    }
}

static size_t b64_encode(const uint8_t *in, size_t n, char *out) {
    static const char abc[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t i = 0, o = 0;
    while (i < n) {
        uint32_t v = (uint32_t)in[i] << 16;
        if (i + 1 < n) v |= (uint32_t)in[i + 1] << 8;
        if (i + 2 < n) v |= (uint32_t)in[i + 2];
        out[o++] = abc[(v >> 18) & 63];
        out[o++] = abc[(v >> 12) & 63];
        out[o++] = (i + 1 < n) ? abc[(v >> 6) & 63] : '=';
        out[o++] = (i + 2 < n) ? abc[v & 63] : '=';
        i += 3;
    }
    out[o] = 0;
    return o;
}

static int parse_ws_url(const char *url, char *host_out, size_t host_cap,
                        uint16_t *port_out, char *path_out, size_t path_cap) {
    if (strncmp(url, "ws://", 5) != 0) return 0;
    const char *p = url + 5;
    const char *host_start = p;
    const char *host_end = NULL;
    if (*p == '[') {
        host_start = p + 1;
        host_end = strchr(host_start, ']');
        if (host_end == NULL || host_end == host_start) return 0;
        p = host_end + 1;
    } else {
        while (*p && *p != ':' && *p != '/' && *p != '?') p++;
        host_end = p;
        if (host_end == host_start) return 0;
    }
    size_t hlen = (size_t)(host_end - host_start);
    if (hlen == 0 || hlen >= host_cap) return 0;
    for (size_t i = 0; i < hlen; i++) {
        unsigned char ch = (unsigned char)host_start[i];
        if (ch <= 0x20 || ch >= 0x7f) return 0;
    }
    memcpy(host_out, host_start, hlen);
    host_out[hlen] = 0;

    uint32_t port = 80;
    if (*p == ':') {
        p++;
        if (!isdigit((unsigned char)*p)) return 0;
        port = 0;
        while (isdigit((unsigned char)*p)) {
            port = port * 10u + (uint32_t)(*p - '0');
            if (port > 65535u) return 0;
            p++;
        }
        if (port == 0) return 0;
    }
    *port_out = (uint16_t)port;

    if (*p == 0) {
        if (path_cap < 2) return 0;
        path_out[0] = '/';
        path_out[1] = 0;
    } else if (*p == '/') {
        size_t plen = strlen(p);
        if (plen >= path_cap) return 0;
        for (size_t i = 0; i < plen; i++) {
            unsigned char ch = (unsigned char)p[i];
            if (ch <= 0x20 || ch == 0x7f) return 0;
        }
        memcpy(path_out, p, plen + 1);
    } else {
        return 0;
    }
    return 1;
}

static int is_loopback_ws_url(const char *url) {
    return strncmp(url, "ws://127.0.0.1:", 15) == 0 ||
           strncmp(url, "ws://localhost:", 15) == 0 ||
           strncmp(url, "ws://[::1]:", 11) == 0;
}

static int ascii_eq_ci(const char *a, const char *b) {
    while (*a && *b) {
        if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) return 0;
        a++;
        b++;
    }
    return *a == 0 && *b == 0;
}

static int is_loopback_host_cstr(const char *host) {
    return strcmp(host, "127.0.0.1") == 0 ||
           strcmp(host, "::1") == 0 ||
           ascii_eq_ci(host, "localhost");
}

static int parse_http_url(const char *url, char *host_out, size_t host_cap,
                          uint16_t *port_out, char *path_out, size_t path_cap) {
    if (strncmp(url, "http://", 7) != 0) return 0;
    const char *p = url + 7;
    const char *host_start = p;
    const char *host_end = NULL;
    if (*p == '[') {
        host_start = p + 1;
        host_end = strchr(host_start, ']');
        if (host_end == NULL || host_end == host_start) return 0;
        p = host_end + 1;
    } else {
        while (*p && *p != ':' && *p != '/' && *p != '?') p++;
        host_end = p;
        if (host_end == host_start) return 0;
    }
    size_t hlen = (size_t)(host_end - host_start);
    if (hlen == 0 || hlen >= host_cap) return 0;
    for (size_t i = 0; i < hlen; i++) {
        unsigned char ch = (unsigned char)host_start[i];
        if (ch <= 0x20 || ch >= 0x7f || ch == '@') return 0;
    }
    memcpy(host_out, host_start, hlen);
    host_out[hlen] = 0;

    uint32_t port = 80;
    if (*p == ':') {
        p++;
        if (!isdigit((unsigned char)*p)) return 0;
        port = 0;
        while (isdigit((unsigned char)*p)) {
            port = port * 10u + (uint32_t)(*p - '0');
            if (port > 65535u) return 0;
            p++;
        }
        if (port == 0) return 0;
    }
    *port_out = (uint16_t)port;

    if (*p == 0) {
        if (path_cap < 1) return 0;
        path_out[0] = 0;
    } else if (*p == '/') {
        const char *q = strchr(p, '?');
        size_t plen = q != NULL ? (size_t)(q - p) : strlen(p);
        if (plen >= path_cap) return 0;
        for (size_t i = 0; i < plen; i++) {
            unsigned char ch = (unsigned char)p[i];
            if (ch <= 0x20 || ch == 0x7f) return 0;
        }
        memcpy(path_out, p, plen);
        path_out[plen] = 0;
    } else {
        return 0;
    }
    return 1;
}

static int ci_header_contains(const char *headers, size_t hlen, const char *name,
                              const char *needle) {
    size_t nlen = strlen(name);
    size_t klen = strlen(needle);
    size_t i = 0;
    while (i < hlen) {
        size_t line_start = i;
        while (i < hlen && !(headers[i] == '\r' && i + 1 < hlen && headers[i + 1] == '\n')) i++;
        size_t line_end = i;
        if (i + 1 < hlen) i += 2;
        if (line_end - line_start > nlen && headers[line_start + nlen] == ':') {
            int ok = 1;
            for (size_t k = 0; k < nlen; k++) {
                if (tolower((unsigned char)headers[line_start + k]) !=
                    tolower((unsigned char)name[k])) {
                    ok = 0;
                    break;
                }
            }
            if (ok) {
                size_t vs = line_start + nlen + 1;
                if (line_end >= vs + klen) {
                    for (size_t p = vs; p + klen <= line_end; p++) {
                        int m = 1;
                        for (size_t k = 0; k < klen; k++) {
                            if (tolower((unsigned char)headers[p + k]) !=
                                tolower((unsigned char)needle[k])) {
                                m = 0;
                                break;
                            }
                        }
                        if (m) return 1;
                    }
                }
            }
        }
    }
    return 0;
}

static int ci_header_content_length(const char *headers, size_t hlen, size_t *out_len) {
    size_t i = 0;
    while (i < hlen) {
        size_t line_start = i;
        while (i < hlen && !(headers[i] == '\r' && i + 1 < hlen && headers[i + 1] == '\n')) i++;
        size_t line_end = i;
        if (i + 1 < hlen) i += 2;
        if (line_end - line_start > 14 && headers[line_start + 14] == ':') {
            static const char nm[] = "content-length";
            int ok = 1;
            for (size_t k = 0; k < 14; k++) {
                if (tolower((unsigned char)headers[line_start + k]) != nm[k]) {
                    ok = 0;
                    break;
                }
            }
            if (ok) {
                size_t vs = line_start + 15;
                while (vs < line_end && (headers[vs] == ' ' || headers[vs] == '\t')) vs++;
                size_t val = 0;
                int digits = 0;
                while (vs < line_end && isdigit((unsigned char)headers[vs])) {
                    if (val > 1024u * 1024u) return 0;
                    val = val * 10u + (size_t)(headers[vs] - '0');
                    digits = 1;
                    vs++;
                }
                if (digits) {
                    *out_len = val;
                    return 1;
                }
            }
        }
    }
    return 0;
}

static size_t decode_chunked_body(const char *in, size_t in_len, char *out, size_t out_cap) {
    size_t i = 0, o = 0;
    while (i < in_len) {
        while (i < in_len && (in[i] == '\r' || in[i] == '\n')) i++;
        size_t sz = 0;
        int got = 0;
        while (i < in_len) {
            unsigned char c = (unsigned char)in[i];
            if (c >= '0' && c <= '9') { sz = (sz << 4) | (size_t)(c - '0'); got = 1; i++; }
            else if (c >= 'a' && c <= 'f') { sz = (sz << 4) | (size_t)(c - 'a' + 10); got = 1; i++; }
            else if (c >= 'A' && c <= 'F') { sz = (sz << 4) | (size_t)(c - 'A' + 10); got = 1; i++; }
            else break;
        }
        if (!got) break;
        while (i < in_len && in[i] != '\n') i++;
        if (i < in_len && in[i] == '\n') i++;
        if (sz == 0) break;
        if (sz > in_len - i) sz = in_len - i;
        if (sz > out_cap - 1 - o) sz = out_cap - 1 - o;
        if (sz > 0) {
            memcpy(out + o, in + i, sz);
            o += sz;
        }
        i += sz;
    }
    out[o] = 0;
    return o;
}

static int extract_json_str_field(const char *json, size_t len, const char *key,
                                  char *out, size_t cap) {
    size_t klen = strlen(key);
    for (size_t i = 0; i + klen + 2 < len; i++) {
        if (json[i] != '"') continue;
        if (memcmp(json + i + 1, key, klen) != 0 || json[i + 1 + klen] != '"') continue;
        size_t p = i + 2 + klen;
        while (p < len && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
        if (p >= len || json[p] != ':') continue;
        p++;
        while (p < len && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
        if (p >= len || json[p] != '"') continue;
        p++;
        size_t o = 0;
        while (p < len && json[p] != '"') {
            char ch = json[p++];
            if (ch == '\\' && p < len) {
                char esc = json[p++];
                if (esc == '"' || esc == '\\' || esc == '/') ch = esc;
                else return 0;
            }
            if (o + 1 >= cap) return 0;
            out[o++] = ch;
        }
        if (p < len && json[p] == '"' && o > 0) {
            out[o] = 0;
            return 1;
        }
    }
    return 0;
}

static int send_all_fd(int fd, const uint8_t *data, size_t len, int64_t deadline);

static int discover_ws_from_http(const char *http_url, int32_t timeout_ms,
                                 char *ws_out, size_t ws_cap,
                                 uint8_t *err_out, size_t err_cap) {
    char host[256];
    char prefix[512];
    uint16_t port = 0;
    if (!parse_http_url(http_url, host, sizeof(host), &port, prefix, sizeof(prefix))) {
        write_err(err_out, err_cap, "invalid Tier 3 HTTP CDP URL (expected http://127.0.0.1:PORT)");
        return -1;
    }
    if (!is_loopback_host_cstr(host)) {
        write_err(err_out, err_cap, "Tier 3 HTTP CDP discovery requires a loopback host");
        return -1;
    }
    size_t plen = strlen(prefix);
    while (plen > 0 && prefix[plen - 1] == '/') prefix[--plen] = 0;

    char req_path[640];
    if (plen >= 13 && strcmp(prefix + plen - 13, "/json/version") == 0) {
        snprintf(req_path, sizeof(req_path), "%s", prefix);
    } else if (plen >= 10 && strcmp(prefix + plen - 10, "/json/list") == 0) {
        prefix[plen - 5] = 0;
        snprintf(req_path, sizeof(req_path), "%s/version", prefix);
    } else if (plen >= 5 && strcmp(prefix + plen - 5, "/json") == 0) {
        snprintf(req_path, sizeof(req_path), "%s/version", prefix);
    } else {
        snprintf(req_path, sizeof(req_path), "%s/json/version", prefix);
    }

    int64_t deadline = mono_ms() + (timeout_ms > 0 ? timeout_ms : 15000);
    char port_str[16];
    snprintf(port_str, sizeof(port_str), "%u", (unsigned)port);
    struct addrinfo hints = {.ai_socktype = SOCK_STREAM};
    struct addrinfo *res = NULL;
    if (getaddrinfo(host, port_str, &hints, &res) != 0 || res == NULL) {
        write_err(err_out, err_cap, "cannot resolve Tier 3 HTTP CDP host");
        return -1;
    }
    struct addrinfo *pick = res;
    for (struct addrinfo *a = res; a != NULL; a = a->ai_next) {
        if (a->ai_family == AF_INET) {
            pick = a;
            break;
        }
    }
    int fd = heavy_socket_nb_cloexec(pick->ai_family);
    if (fd < 0) {
        freeaddrinfo(res);
        write_err(err_out, err_cap, "cannot create socket for Tier 3 HTTP CDP discovery");
        return -1;
    }
    int rc = connect(fd, pick->ai_addr, pick->ai_addrlen);
    int ce = errno;
    freeaddrinfo(res);
    if (rc != 0 && ce != EINPROGRESS) {
        close(fd);
        write_err(err_out, err_cap, "cannot connect to Tier 3 HTTP CDP endpoint");
        return -1;
    }
    if (rc != 0) {
        for (;;) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out connecting to Tier 3 HTTP CDP endpoint");
                return -1;
            }
            struct pollfd pfd = {.fd = fd, .events = POLLOUT};
            int pr = poll(&pfd, 1, left > 30000 ? 30000 : (int)left);
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out connecting to Tier 3 HTTP CDP endpoint");
                return -1;
            }
            int so_err = 0;
            socklen_t slen = sizeof(so_err);
            if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &so_err, &slen) != 0 || so_err != 0) {
                close(fd);
                write_err(err_out, err_cap, "Tier 3 HTTP CDP endpoint refused connection");
                return -1;
            }
            break;
        }
    }

    char host_hdr[300];
    if (strchr(host, ':') != NULL)
        snprintf(host_hdr, sizeof(host_hdr), "[%s]:%u", host, (unsigned)port);
    else
        snprintf(host_hdr, sizeof(host_hdr), "%s:%u", host, (unsigned)port);

    char req[1280];
    int rn = snprintf(req, sizeof(req),
                      "GET %s HTTP/1.1\r\n"
                      "Host: %s\r\n"
                      "Accept: application/json\r\n"
                      "Connection: close\r\n"
                      "\r\n",
                      req_path, host_hdr);
    if (rn <= 0 || (size_t)rn >= sizeof(req)) {
        close(fd);
        write_err(err_out, err_cap, "Tier 3 HTTP CDP URL path is too long");
        return -1;
    }
    if (send_all_fd(fd, (const uint8_t *)req, (size_t)rn, deadline) != 0) {
        close(fd);
        write_err(err_out, err_cap, "failed sending Tier 3 HTTP CDP discovery request");
        return -1;
    }

    size_t cap = 65536u;
    char *buf = malloc(cap + 1);
    if (buf == NULL) {
        close(fd);
        write_err(err_out, err_cap, "out of memory reading Tier 3 /json/version");
        return -1;
    }
    size_t len = 0;
    size_t hdr_end = 0;
    int has_cl = 0;
    size_t cl = 0;
    int is_chunked = 0;
    for (;;) {
        if (hdr_end == 0) {
            for (size_t i = 3; i < len; i++) {
                if (buf[i - 3] == '\r' && buf[i - 2] == '\n' &&
                    buf[i - 1] == '\r' && buf[i] == '\n') {
                    hdr_end = i + 1;
                    has_cl = ci_header_content_length(buf, hdr_end, &cl);
                    is_chunked = ci_header_contains(buf, hdr_end, "Transfer-Encoding", "chunked");
                    break;
                }
            }
        }
        if (hdr_end > 0) {
            if (has_cl && len >= hdr_end + cl) break;
            if (is_chunked && len >= hdr_end + 5) {
                buf[len] = 0;
                if (strstr(buf + hdr_end, "0\r\n\r\n") != NULL) break;
            }
        }
        if (len >= cap) break;
        ssize_t r = recv(fd, buf + len, cap - len, 0);
        if (r > 0) {
            len += (size_t)r;
            continue;
        }
        if (r == 0) break;
        if (errno == EINTR) continue;
        if (errno == EAGAIN || errno == EWOULDBLOCK) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) {
                free(buf);
                close(fd);
                write_err(err_out, err_cap, "timed out reading Tier 3 /json/version");
                return -1;
            }
            struct pollfd pfd = {.fd = fd, .events = POLLIN};
            int pr = poll(&pfd, 1, left > 30000 ? 30000 : (int)left);
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) {
                free(buf);
                close(fd);
                write_err(err_out, err_cap, "timed out reading Tier 3 /json/version");
                return -1;
            }
            continue;
        }
        free(buf);
        close(fd);
        write_err(err_out, err_cap, "I/O error reading Tier 3 /json/version");
        return -1;
    }
    close(fd);
    buf[len] = 0;

    if (hdr_end == 0 ||
        (strncmp(buf, "HTTP/1.1 200", 12) != 0 && strncmp(buf, "HTTP/1.0 200", 12) != 0)) {
        free(buf);
        write_err(err_out, err_cap, "Tier 3 /json/version did not return HTTP 200");
        return -1;
    }

    const char *body = buf + hdr_end;
    size_t body_len = len - hdr_end;
    if (has_cl && body_len > cl) body_len = cl;
    char *decoded = NULL;
    if (is_chunked) {
        decoded = malloc(body_len + 1);
        if (decoded == NULL) {
            free(buf);
            write_err(err_out, err_cap, "out of memory decoding Tier 3 /json/version");
            return -1;
        }
        body_len = decode_chunked_body(body, body_len, decoded, body_len + 1);
        body = decoded;
    }

    int found = extract_json_str_field(body, body_len, "webSocketDebuggerUrl", ws_out, ws_cap);
    free(decoded);
    free(buf);
    if (!found || !is_loopback_ws_url(ws_out)) {
        write_err(err_out, err_cap, "Tier 3 /json/version missing loopback webSocketDebuggerUrl");
        return -1;
    }
    return 0;
}

static int ensure_buf(uint8_t **buf, size_t *cap, size_t need, size_t limit) {
    if (need > limit) return 0;
    if (need <= *cap) return 1;
    size_t ncap = *cap ? *cap : 8192;
    while (ncap < need) {
        if (ncap > limit / 2) {
            ncap = limit;
            break;
        }
        ncap *= 2;
    }
    uint8_t *p = realloc(*buf, ncap);
    if (p == NULL) return 0;
    *buf = p;
    *cap = ncap;
    return 1;
}

static int send_all_fd(int fd, const uint8_t *data, size_t len, int64_t deadline) {
    size_t at = 0;
    while (at < len) {
#ifdef __APPLE__
        ssize_t w = send(fd, data + at, len - at, 0);
#else
        ssize_t w = send(fd, data + at, len - at, MSG_NOSIGNAL);
#endif
        if (w > 0) {
            at += (size_t)w;
            continue;
        }
        if (w < 0 && errno == EINTR) continue;
        if (w < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) return -ETIMEDOUT;
            struct pollfd pfd = {.fd = fd, .events = POLLOUT};
            int pr = poll(&pfd, 1, left > 30000 ? 30000 : (int)left);
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) return pr == 0 ? -ETIMEDOUT : -errno;
            if (pfd.revents & (POLLERR | POLLHUP | POLLNVAL)) return -EPIPE;
            continue;
        }
        return w < 0 ? -errno : -EPIPE;
    }
    return 0;
}

static int ci_header_match(const char *headers, size_t hlen, const char *name,
                           const char *expected) {
    size_t nlen = strlen(name);
    size_t elen = strlen(expected);
    size_t i = 0;
    while (i < hlen) {
        size_t line_start = i;
        while (i < hlen && !(headers[i] == '\r' && i + 1 < hlen && headers[i + 1] == '\n')) i++;
        size_t line_end = i;
        if (i + 1 < hlen) i += 2;
        if (line_end - line_start > nlen && headers[line_start + nlen] == ':') {
            int ok = 1;
            for (size_t k = 0; k < nlen; k++) {
                if (tolower((unsigned char)headers[line_start + k]) !=
                    tolower((unsigned char)name[k])) {
                    ok = 0;
                    break;
                }
            }
            if (ok) {
                size_t vs = line_start + nlen + 1;
                while (vs < line_end && (headers[vs] == ' ' || headers[vs] == '\t')) vs++;
                size_t ve = line_end;
                while (ve > vs && (headers[ve - 1] == ' ' || headers[ve - 1] == '\t')) ve--;
                if (ve - vs == elen && memcmp(headers + vs, expected, elen) == 0) return 1;
            }
        }
    }
    return 0;
}

static int ws_connect(HeavyConn *c, const char *url, int32_t timeout_ms,
                      uint8_t *err_out, size_t err_cap) {
    char host[256];
    char path[768];
    uint16_t port = 0;
    if (!parse_ws_url(url, host, sizeof(host), &port, path, sizeof(path))) {
        write_err(err_out, err_cap, "invalid Tier 3 WebSocket URL (expected ws://host:port/path)");
        return -1;
    }
    int64_t deadline = mono_ms() + (timeout_ms > 0 ? timeout_ms : 15000);

    char port_str[16];
    snprintf(port_str, sizeof(port_str), "%u", (unsigned)port);
    struct addrinfo hints = {.ai_socktype = SOCK_STREAM};
    struct addrinfo *res = NULL;
    if (getaddrinfo(host, port_str, &hints, &res) != 0 || res == NULL) {
        write_err(err_out, err_cap, "cannot resolve Tier 3 DevTools host");
        return -1;
    }
    struct addrinfo *pick = res;
    for (struct addrinfo *a = res; a != NULL; a = a->ai_next) {
        if (a->ai_family == AF_INET) {
            pick = a;
            break;
        }
    }
    int fd = heavy_socket_nb_cloexec(pick->ai_family);
    if (fd < 0) {
        freeaddrinfo(res);
        write_err(err_out, err_cap, "cannot create Tier 3 WebSocket socket");
        return -1;
    }
    int on = 1;
    (void)setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof(on));
    int rc = connect(fd, pick->ai_addr, pick->ai_addrlen);
    int ce = errno;
    freeaddrinfo(res);
    if (rc != 0 && ce != EINPROGRESS) {
        close(fd);
        write_err(err_out, err_cap, "cannot connect to Tier 3 DevTools WebSocket");
        return -1;
    }
    if (rc != 0) {
        for (;;) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out connecting to Tier 3 DevTools WebSocket");
                return -1;
            }
            struct pollfd pfd = {.fd = fd, .events = POLLOUT};
            int pr = poll(&pfd, 1, left > 30000 ? 30000 : (int)left);
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out connecting to Tier 3 DevTools WebSocket");
                return -1;
            }
            int so_err = 0;
            socklen_t slen = sizeof(so_err);
            if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &so_err, &slen) != 0 || so_err != 0) {
                close(fd);
                write_err(err_out, err_cap, "Tier 3 DevTools WebSocket connection refused");
                return -1;
            }
            break;
        }
    }

    uint8_t nonce[16];
    if (RAND_bytes(nonce, sizeof(nonce)) != 1) {
        close(fd);
        write_err(err_out, err_cap, "random key generation failed for WebSocket handshake");
        return -1;
    }
    char ws_key[32];
    b64_encode(nonce, sizeof(nonce), ws_key);

    static const char magic[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    char accept_in[128];
    snprintf(accept_in, sizeof(accept_in), "%s%s", ws_key, magic);
    uint8_t sha[SHA_DIGEST_LENGTH];
    SHA1((const uint8_t *)accept_in, strlen(accept_in), sha);
    char want_accept[32];
    b64_encode(sha, SHA_DIGEST_LENGTH, want_accept);

    char host_hdr[300];
    if (strchr(host, ':') != NULL)
        snprintf(host_hdr, sizeof(host_hdr), "[%s]:%u", host, (unsigned)port);
    else
        snprintf(host_hdr, sizeof(host_hdr), "%s:%u", host, (unsigned)port);

    char req[1536];
    int rn = snprintf(req, sizeof(req),
                      "GET %s HTTP/1.1\r\n"
                      "Host: %s\r\n"
                      "Upgrade: websocket\r\n"
                      "Connection: Upgrade\r\n"
                      "Sec-WebSocket-Key: %s\r\n"
                      "Sec-WebSocket-Version: 13\r\n"
                      "\r\n",
                      path, host_hdr, ws_key);
    if (rn <= 0 || (size_t)rn >= sizeof(req)) {
        close(fd);
        write_err(err_out, err_cap, "Tier 3 WebSocket URL path is too long");
        return -1;
    }
    if (send_all_fd(fd, (const uint8_t *)req, (size_t)rn, deadline) != 0) {
        close(fd);
        write_err(err_out, err_cap, "failed sending Tier 3 WebSocket upgrade request");
        return -1;
    }

    /* Read HTTP 101 response headers; preserve any bytes arriving past \r\n\r\n in rx_buf. */
    size_t hdr_end = 0;
    for (;;) {
        for (size_t i = 3; i < c->rx_len; i++) {
            if (c->rx_buf[i - 3] == '\r' && c->rx_buf[i - 2] == '\n' &&
                c->rx_buf[i - 1] == '\r' && c->rx_buf[i] == '\n') {
                hdr_end = i + 1;
                break;
            }
        }
        if (hdr_end > 0) break;
        if (c->rx_len >= HEAVY_MAX_HDR_BYTES) {
            close(fd);
            write_err(err_out, err_cap, "Tier 3 WebSocket handshake headers exceeded 16 KiB");
            return -1;
        }
        if (!ensure_buf(&c->rx_buf, &c->rx_cap, c->rx_len + 4096, HEAVY_MAX_RX_BUF)) {
            close(fd);
            write_err(err_out, err_cap, "out of memory during WebSocket handshake");
            return -1;
        }
        ssize_t r = recv(fd, c->rx_buf + c->rx_len, c->rx_cap - c->rx_len, 0);
        if (r > 0) {
            c->rx_len += (size_t)r;
            continue;
        }
        if (r == 0) {
            close(fd);
            write_err(err_out, err_cap, "Tier 3 DevTools closed connection during handshake");
            return -1;
        }
        if (errno == EINTR) continue;
        if (errno == EAGAIN || errno == EWOULDBLOCK) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out waiting for Tier 3 WebSocket handshake");
                return -1;
            }
            struct pollfd pfd = {.fd = fd, .events = POLLIN};
            int pr = poll(&pfd, 1, left > 30000 ? 30000 : (int)left);
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) {
                close(fd);
                write_err(err_out, err_cap, "timed out waiting for Tier 3 WebSocket handshake");
                return -1;
            }
            continue;
        }
        close(fd);
        write_err(err_out, err_cap, "I/O error during Tier 3 WebSocket handshake");
        return -1;
    }

    const char *hdrs = (const char *)c->rx_buf;
    int status_ok = hdr_end >= 12 &&
                    (strncmp(hdrs, "HTTP/1.1 101", 12) == 0 ||
                     strncmp(hdrs, "HTTP/1.0 101", 12) == 0);
    if (!status_ok || !ci_header_match(hdrs, hdr_end, "Sec-WebSocket-Accept", want_accept)) {
        close(fd);
        write_err(err_out, err_cap, "Tier 3 WebSocket upgrade rejected or invalid accept key");
        return -1;
    }

    size_t rem = c->rx_len - hdr_end;
    if (rem > 0) memmove(c->rx_buf, c->rx_buf + hdr_end, rem);
    c->rx_len = rem;
    c->ws_fd = fd;
    size_t ulen = strlen(url);
    if (ulen >= sizeof(c->ws_url)) ulen = sizeof(c->ws_url) - 1;
    memcpy(c->ws_url, url, ulen);
    c->ws_url[ulen] = 0;
    return 0;
}

static int ws_send_frame(HeavyConn *c, uint8_t opcode, const uint8_t *data, size_t len,
                         int32_t timeout_ms) {
    if (c == NULL || c->ws_fd < 0) return -1;
    if (len > HEAVY_MAX_WS_MSG) {
        set_last_err(c, "WebSocket outgoing frame exceeds 32 MiB limit");
        return -2;
    }
    uint8_t hdr[14];
    size_t hlen = 0;
    hdr[hlen++] = (uint8_t)(0x80u | (opcode & 0x0Fu));
    if (len < 126u) {
        hdr[hlen++] = (uint8_t)(0x80u | len);
    } else if (len <= 65535u) {
        hdr[hlen++] = (uint8_t)(0x80u | 126u);
        hdr[hlen++] = (uint8_t)((len >> 8) & 0xFFu);
        hdr[hlen++] = (uint8_t)(len & 0xFFu);
    } else {
        hdr[hlen++] = (uint8_t)(0x80u | 127u);
        uint64_t l64 = (uint64_t)len;
        for (int shift = 56; shift >= 0; shift -= 8)
            hdr[hlen++] = (uint8_t)((l64 >> shift) & 0xFFu);
    }
    uint8_t mask[4];
    if (RAND_bytes(mask, 4) != 1) {
        set_last_err(c, "random mask generation failed");
        return -3;
    }
    memcpy(hdr + hlen, mask, 4);
    hlen += 4;

    int64_t deadline = mono_ms() + (timeout_ms > 0 ? timeout_ms : 15000);
    if (len <= 4096u) {
        uint8_t frame[14 + 4096];
        memcpy(frame, hdr, hlen);
        for (size_t i = 0; i < len; i++) frame[hlen + i] = data[i] ^ mask[i & 3u];
        int rc = send_all_fd(c->ws_fd, frame, hlen + len, deadline);
        if (rc != 0) {
            set_last_err(c, "failed sending CDP frame to Tier 3 browser");
            return rc;
        }
        return 0;
    }

    uint8_t *frame = malloc(hlen + len);
    if (frame == NULL) {
        set_last_err(c, "out of memory building WebSocket frame");
        return -ENOMEM;
    }
    memcpy(frame, hdr, hlen);
    for (size_t i = 0; i < len; i++) frame[hlen + i] = data[i] ^ mask[i & 3u];
    int rc = send_all_fd(c->ws_fd, frame, hlen + len, deadline);
    free(frame);
    if (rc != 0) {
        set_last_err(c, "failed sending CDP frame to Tier 3 browser");
        return rc;
    }
    return 0;
}

static void drain_stderr(HeavyConn *c) {
    if (c == NULL || c->stderr_fd < 0) return;
    uint8_t scratch[2048];
    for (int k = 0; k < 4; k++) {
        ssize_t r = read(c->stderr_fd, scratch, sizeof(scratch));
        if (r > 0) continue;
        if (r == 0) {
            close(c->stderr_fd);
            c->stderr_fd = -1;
            return;
        }
        if (errno == EINTR) continue;
        break;
    }
}

static int sanitize_proxy_server(const uint8_t *p, size_t n, char *out, size_t cap) {
    if (n == 0) {
        out[0] = 0;
        return 1;
    }
    if (n >= cap) return 0;
    char tmp[512];
    if (!copy_cstr(p, n, tmp, sizeof(tmp))) return 0;
    /* Defense-in-depth: never allow credentials ('@') or control/whitespace chars on argv. */
    for (size_t i = 0; i < n; i++) {
        unsigned char ch = (unsigned char)tmp[i];
        if (ch == '@' || ch <= 0x20 || ch >= 0x7f || ch == '\'' || ch == '"' || ch == ';' || ch == '\\')
            return 0;
    }
    if (strncmp(tmp, "socks5h://", 10) == 0) {
        snprintf(out, cap, "socks5://%s", tmp + 10);
        return 1;
    }
    if (strncmp(tmp, "http://", 7) == 0 || strncmp(tmp, "https://", 8) == 0 ||
        strncmp(tmp, "socks5://", 9) == 0) {
        snprintf(out, cap, "%s", tmp);
        return 1;
    }
    return 0;
}

static void sanitize_lang(const uint8_t *p, size_t n, char *out, size_t cap) {
    size_t o = 0;
    for (size_t i = 0; i < n && o + 1 < cap; i++) {
        unsigned char ch = p[i];
        if (ch == ',' || ch == ';') break;
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
            (ch >= '0' && ch <= '9') || ch == '-' || ch == '_') {
            out[o++] = (char)ch;
        }
    }
    out[o] = 0;
}

uint64_t mw_heavy_spawn_ex(const uint8_t *bin, size_t bin_len,
                           const uint8_t *proxy_server, size_t proxy_len,
                           const uint8_t *lang, size_t lang_len,
                           const uint8_t *user_data_dir, size_t udd_len,
                           int32_t headed,
                           uint32_t viewport_w, uint32_t viewport_h,
                           int32_t timeout_ms,
                           uint8_t *err_out, size_t err_cap) {
    char bin_cstr[1024];
    if (bin_len == 0 || !copy_cstr(bin, bin_len, bin_cstr, sizeof(bin_cstr))) {
        write_err(err_out, err_cap, "invalid Tier 3 browser binary path");
        return 0;
    }
    if (access(bin_cstr, X_OK) != 0) {
        write_err(err_out, err_cap, "Tier 3 browser binary not found or not executable");
        return 0;
    }
    char proxy_clean[512];
    if (!sanitize_proxy_server(proxy_server, proxy_len, proxy_clean, sizeof(proxy_clean))) {
        write_err(err_out, err_cap, "invalid proxy server URI for Tier 3 browser");
        return 0;
    }
    char lang_clean[64];
    sanitize_lang(lang, lang_len, lang_clean, sizeof(lang_clean));

    if (viewport_w < 100 || viewport_w > 16384) viewport_w = 1280;
    if (viewport_h < 100 || viewport_h > 16384) viewport_h = 800;

    char dir_buf[512];
    int owns_dir = 0;
    if (udd_len > 0) {
        if (user_data_dir == NULL || !copy_cstr(user_data_dir, udd_len, dir_buf, sizeof(dir_buf)) ||
            dir_buf[0] == 0 || dir_buf[0] == '-') {
            write_err(err_out, err_cap, "invalid Tier 3 user-data-dir path");
            return 0;
        }
        owns_dir = 0;
    } else {
        strcpy(dir_buf, "/tmp/marrow-t3-XXXXXX");
        if (mkdtemp(dir_buf) == NULL) {
            write_err(err_out, err_cap, "cannot create ephemeral Tier 3 user-data-dir");
            return 0;
        }
        (void)chmod(dir_buf, 0700);
        owns_dir = 1;
    }

    int pfd[2];
    if (heavy_pipe_cloexec(pfd) != 0) {
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "cannot create stderr pipe for Tier 3 browser");
        return 0;
    }

    int death_fd = -1;
#ifdef __APPLE__
    int dpipe[2];
    if (heavy_pipe_cloexec(dpipe) != 0) {
        close(pfd[0]);
        close(pfd[1]);
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "cannot create parent-death watchdog pipe for Tier 3 browser");
        return 0;
    }
#endif

    pid_t parent_pid = getpid();
    pid_t pid = fork();
    if (pid < 0) {
        close(pfd[0]);
        close(pfd[1]);
#ifdef __APPLE__
        close(dpipe[0]);
        close(dpipe[1]);
#endif
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "fork failed while launching Tier 3 browser");
        return 0;
    }

    if (pid == 0) {
        close(pfd[0]);
#ifdef __APPLE__
        /* macOS lacks PR_SET_PDEATHSIG: run a tiny async-signal-safe kqueue watchdog that monitors
         * the parent-death pipe (EOF on parent exit/SIGKILL), browser exit (EVFILT_PROC), and
         * SIGTERM, tearing down the browser's entire process group (-bpid) so zero orphans survive. */
        close(dpipe[1]);
        (void)setsid();
        pid_t bpid = fork();
        if (bpid < 0) _exit(127);
        if (bpid > 0) {
            close(pfd[1]);
            (void)signal(SIGTERM, SIG_IGN);
            (void)signal(SIGINT, SIG_IGN);
            int dn = open("/dev/null", O_RDWR);
            if (dn >= 0) {
                (void)dup2(dn, 0);
                (void)dup2(dn, 1);
                (void)dup2(dn, 2);
                if (dn > 2) close(dn);
            }
            long max_fd = sysconf(_SC_OPEN_MAX);
            if (max_fd < 0 || max_fd > 65536) max_fd = 65536;
            for (int fd = 3; fd < (int)max_fd; fd++) {
                if (fd != dpipe[0]) (void)close(fd);
            }
            int kq = kqueue();
            if (kq >= 0) {
                struct kevent evs[3];
                EV_SET(&evs[0], (uintptr_t)dpipe[0], EVFILT_READ, EV_ADD | EV_CLEAR, 0, 0, NULL);
                EV_SET(&evs[1], (uintptr_t)bpid, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, 0, NULL);
                EV_SET(&evs[2], SIGTERM, EVFILT_SIGNAL, EV_ADD, 0, 0, NULL);
                (void)kevent(kq, evs, 3, NULL, 0, NULL);
            }
            int st = 0;
            int child_gone = (waitpid(bpid, &st, WNOHANG) == bpid);
            if (!child_gone && getppid() == parent_pid) {
                if (kq >= 0) {
                    struct kevent fired;
                    for (;;) {
                        int n = kevent(kq, NULL, 0, &fired, 1, NULL);
                        if (n < 0 && errno == EINTR) continue;
                        if (n <= 0) break;
                        if (fired.filter == EVFILT_PROC) {
                            (void)waitpid(bpid, &st, WNOHANG);
                            child_gone = 1;
                            break;
                        }
                        if (fired.filter == EVFILT_SIGNAL) break;
                        if (fired.filter == EVFILT_READ) {
                            uint8_t tmp[16];
                            ssize_t rr = read(dpipe[0], tmp, sizeof tmp);
                            if (rr <= 0) break;
                        }
                    }
                } else {
                    uint8_t tmp[16];
                    while (read(dpipe[0], tmp, sizeof tmp) > 0 || (errno == EINTR)) { }
                }
            }
            if (kq >= 0) close(kq);
            close(dpipe[0]);
            if (!child_gone) {
                (void)kill(-bpid, SIGTERM);
                (void)kill(bpid, SIGTERM);
                int reaped = 0;
                int64_t dl = mono_ms() + 600;
                for (;;) {
                    pid_t r = waitpid(bpid, &st, WNOHANG);
                    if (r == bpid || (r < 0 && errno == ECHILD)) {
                        reaped = 1;
                        break;
                    }
                    if (mono_ms() >= dl) break;
                    struct timespec ts = {0, 10 * 1000 * 1000};
                    nanosleep(&ts, NULL);
                }
                if (!reaped) {
                    (void)kill(-bpid, SIGKILL);
                    (void)kill(bpid, SIGKILL);
                    while (waitpid(bpid, &st, 0) < 0 && errno == EINTR) { }
                }
                int64_t pg0 = mono_ms();
                int pg_k = 0;
                while (kill(-bpid, 0) == 0) {
                    int64_t el = mono_ms() - pg0;
                    if (!pg_k && el >= 150) {
                        (void)kill(-bpid, SIGKILL);
                        pg_k = 1;
                    }
                    if (el >= 450) break;
                    struct timespec ts = {0, 10 * 1000 * 1000};
                    nanosleep(&ts, NULL);
                }
            }
            _exit(0);
        }
        /* Browser grandchild: own session/process group so watchdog can signal -bpid safely. */
        close(dpipe[0]);
        (void)setsid();
#else
        (void)setsid();
        (void)prctl(PR_SET_PDEATHSIG, SIGTERM);
        if (getppid() != parent_pid) _exit(127);
#endif

        int dn = open("/dev/null", O_RDWR);
        if (dn >= 0) {
            (void)dup2(dn, 0);
            (void)dup2(dn, 1);
            if (dn > 2) close(dn);
        }
        (void)dup2(pfd[1], 2);
        if (pfd[1] > 2) close(pfd[1]);

        /* Close every inherited fd >= 3 (vault SQLite handles, sockets, eventfds) before execv. */
#ifdef SYS_close_range
        if (syscall(SYS_close_range, 3u, ~0u, 0u) != 0)
#endif
        {
            long max_fd = sysconf(_SC_OPEN_MAX);
            if (max_fd < 0 || max_fd > 65536) max_fd = 65536;
            for (int fd = 3; fd < (int)max_fd; fd++) (void)close(fd);
        }

        char arg_udd[600];
        char arg_win[64];
        char arg_lang[96];
        char arg_proxy[600];
        snprintf(arg_udd, sizeof(arg_udd), "--user-data-dir=%s", dir_buf);
        snprintf(arg_win, sizeof(arg_win), "--window-size=%u,%u",
                 (unsigned)viewport_w, (unsigned)viewport_h);

        char *argv[28];
        int argc = 0;
        argv[argc++] = bin_cstr;
        if (!headed) {
            argv[argc++] = "--headless=new";
        }
        argv[argc++] = "--remote-debugging-port=0";
        argv[argc++] = arg_udd;
        argv[argc++] = "--no-first-run";
        argv[argc++] = "--no-default-browser-check";
        argv[argc++] = "--disable-background-networking";
        argv[argc++] = "--disable-sync";
        argv[argc++] = "--disable-extensions";
        argv[argc++] = "--disable-default-apps";
        argv[argc++] = "--disable-component-update";
        if (!headed) {
            argv[argc++] = "--disable-gpu";
            argv[argc++] = "--mute-audio";
        }
        argv[argc++] = "--metrics-recording-only";
        argv[argc++] = arg_win;
        if (lang_clean[0] != 0) {
            snprintf(arg_lang, sizeof(arg_lang), "--lang=%s", lang_clean);
            argv[argc++] = arg_lang;
        }
        if (proxy_clean[0] != 0) {
            snprintf(arg_proxy, sizeof(arg_proxy), "--proxy-server=%s", proxy_clean);
            argv[argc++] = arg_proxy;
        }
        const char *no_sb = getenv("MARROW_TIER3_NO_SANDBOX");
        if (geteuid() == 0 ||
            (no_sb != NULL && (strcmp(no_sb, "1") == 0 || strcmp(no_sb, "true") == 0))) {
            argv[argc++] = "--no-sandbox";
        }
        argv[argc++] = "about:blank";
        argv[argc] = NULL;

        execv(bin_cstr, argv);
        _exit(127);
    }

    close(pfd[1]);
#ifdef __APPLE__
    close(dpipe[0]);
    death_fd = dpipe[1];
#endif
    int fl = fcntl(pfd[0], F_GETFL, 0);
    if (fl >= 0) (void)fcntl(pfd[0], F_SETFL, fl | O_NONBLOCK);

    int64_t deadline = mono_ms() + (timeout_ms > 0 ? timeout_ms : 15000);
    char *sbuf = malloc(HEAVY_STDERR_CAP + 1);
    if (sbuf == NULL) {
        close(pfd[0]);
        if (death_fd >= 0) close(death_fd);
        reap_child(pid);
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "out of memory reading Tier 3 stderr");
        return 0;
    }
    size_t slen = 0;
    sbuf[0] = 0;
    char ws_url[1024];
    ws_url[0] = 0;
    static const char marker[] = "DevTools listening on ws://";
    size_t mlen = sizeof(marker) - 1;

    for (;;) {
        char *hit = strstr(sbuf, marker);
        if (hit != NULL) {
            char *u = hit + (mlen - 5); /* points at "ws://" */
            char *end = u;
            while (*end != 0 && *end != '\r' && *end != '\n' && *end != ' ' && *end != '\t') end++;
            if (*end == '\r' || *end == '\n' || *end == ' ' || *end == '\t') {
                size_t ulen = (size_t)(end - u);
                if (ulen > 5 && ulen < sizeof(ws_url)) {
                    memcpy(ws_url, u, ulen);
                    ws_url[ulen] = 0;
                    break;
                }
            }
        }
        int64_t left = deadline - mono_ms();
        if (left <= 0) {
            free(sbuf);
            close(pfd[0]);
            if (death_fd >= 0) close(death_fd);
            reap_child(pid);
            if (owns_dir) rm_rf_temp_dir(dir_buf);
            write_err(err_out, err_cap, "timed out waiting for Tier 3 DevTools endpoint on stderr");
            return 0;
        }
        struct pollfd spfd = {.fd = pfd[0], .events = POLLIN};
        int pr = poll(&spfd, 1, left > 200 ? 200 : (int)left);
        if (pr < 0 && errno == EINTR) continue;
        if (pr > 0) {
            if (slen >= HEAVY_STDERR_CAP - 1024) {
                /* Keep trailing 4 KiB window so a marker split across reads is never lost. */
                size_t keep = 4096;
                memmove(sbuf, sbuf + (slen - keep), keep);
                slen = keep;
                sbuf[slen] = 0;
            }
            ssize_t r = read(pfd[0], sbuf + slen, HEAVY_STDERR_CAP - slen);
            if (r > 0) {
                /* Replace embedded NULs so strstr works cleanly. */
                for (ssize_t k = 0; k < r; k++) {
                    if (sbuf[slen + (size_t)k] == 0) sbuf[slen + (size_t)k] = ' ';
                }
                slen += (size_t)r;
                sbuf[slen] = 0;
                continue;
            }
            if (r == 0) {
                /* Check once more in case final line lacked trailing newline. */
                char *hit2 = strstr(sbuf, marker);
                if (hit2 != NULL) {
                    char *u = hit2 + (mlen - 5);
                    char *end = u;
                    while (*end != 0 && *end != '\r' && *end != '\n' && *end != ' ' && *end != '\t')
                        end++;
                    size_t ulen = (size_t)(end - u);
                    if (ulen > 5 && ulen < sizeof(ws_url)) {
                        memcpy(ws_url, u, ulen);
                        ws_url[ulen] = 0;
                        break;
                    }
                }
                free(sbuf);
                close(pfd[0]);
                if (death_fd >= 0) close(death_fd);
                reap_child(pid);
                if (owns_dir) rm_rf_temp_dir(dir_buf);
                write_err(err_out, err_cap, "Tier 3 browser exited before announcing DevTools URL");
                return 0;
            }
        }
    }
    free(sbuf);

    if (!is_loopback_ws_url(ws_url)) {
        close(pfd[0]);
        if (death_fd >= 0) close(death_fd);
        reap_child(pid);
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "Tier 3 browser announced non-loopback DevTools URL");
        return 0;
    }

    HeavyConn *c = calloc(1, sizeof(*c));
    if (c == NULL) {
        close(pfd[0]);
        if (death_fd >= 0) close(death_fd);
        reap_child(pid);
        if (owns_dir) rm_rf_temp_dir(dir_buf);
        write_err(err_out, err_cap, "out of memory allocating Tier 3 handle");
        return 0;
    }
    c->pid = pid;
    c->stderr_fd = pfd[0];
    c->death_fd = death_fd;
    c->ws_fd = -1;
    c->owns_user_data_dir = owns_dir;
    if (owns_dir) {
        snprintf(c->user_data_dir, sizeof(c->user_data_dir), "%s", dir_buf);
    }

    int64_t rem_ms = deadline - mono_ms();
    if (rem_ms < 2000) rem_ms = 2000;
    if (ws_connect(c, ws_url, (int32_t)rem_ms, err_out, err_cap) != 0) {
        mw_heavy_close((uint64_t)(uintptr_t)c);
        return 0;
    }
    return (uint64_t)(uintptr_t)c;
}

uint64_t mw_heavy_spawn(const uint8_t *bin, size_t bin_len,
                        const uint8_t *proxy_server, size_t proxy_len,
                        const uint8_t *lang, size_t lang_len,
                        uint32_t viewport_w, uint32_t viewport_h,
                        int32_t timeout_ms,
                        uint8_t *err_out, size_t err_cap) {
    return mw_heavy_spawn_ex(bin, bin_len, proxy_server, proxy_len, lang, lang_len,
                             NULL, 0, 0, viewport_w, viewport_h, timeout_ms, err_out, err_cap);
}

uint64_t mw_heavy_connect(const uint8_t *ws_url, size_t ws_url_len,
                          int32_t timeout_ms,
                          uint8_t *err_out, size_t err_cap) {
    char url_cstr[1024];
    if (ws_url_len == 0 || !copy_cstr(ws_url, ws_url_len, url_cstr, sizeof(url_cstr))) {
        write_err(err_out, err_cap, "invalid Tier 3 CDP URL");
        return 0;
    }
    char target_ws[1024];
    int64_t t0 = mono_ms();
    int32_t budget = timeout_ms > 0 ? timeout_ms : 15000;
    if (strncmp(url_cstr, "http://", 7) == 0) {
        if (discover_ws_from_http(url_cstr, budget, target_ws, sizeof(target_ws), err_out, err_cap) != 0) {
            return 0;
        }
    } else if (strncmp(url_cstr, "ws://", 5) == 0) {
        snprintf(target_ws, sizeof(target_ws), "%s", url_cstr);
    } else {
        write_err(err_out, err_cap, "invalid Tier 3 CDP URL (expected ws://... or http://127.0.0.1:PORT)");
        return 0;
    }
    HeavyConn *c = calloc(1, sizeof(*c));
    if (c == NULL) {
        write_err(err_out, err_cap, "out of memory allocating Tier 3 handle");
        return 0;
    }
    c->pid = 0;
    c->stderr_fd = -1;
    c->death_fd = -1;
    c->ws_fd = -1;
    int64_t elapsed = mono_ms() - t0;
    int32_t rem = (int32_t)((int64_t)budget - elapsed);
    if (rem < 1000) rem = 1000;
    if (ws_connect(c, target_ws, rem, err_out, err_cap) != 0) {
        mw_heavy_close((uint64_t)(uintptr_t)c);
        return 0;
    }
    return (uint64_t)(uintptr_t)c;
}

size_t mw_heavy_ws_url(uint64_t h, uint8_t *out, size_t cap) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || out == NULL || cap == 0) return 0;
    size_t n = strlen(c->ws_url);
    if (n > cap) n = cap;
    memcpy(out, c->ws_url, n);
    return n;
}

size_t mw_heavy_temp_dir(uint64_t h, uint8_t *out, size_t cap) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || out == NULL || cap == 0) return 0;
    size_t n = strlen(c->user_data_dir);
    if (n > cap) n = cap;
    memcpy(out, c->user_data_dir, n);
    return n;
}

int64_t mw_heavy_pid(uint64_t h) {
    HeavyConn *c = conn_of(h);
    return c != NULL ? (int64_t)c->pid : 0;
}

int32_t mw_heavy_ws_fd(uint64_t h) {
    HeavyConn *c = conn_of(h);
    return c != NULL ? (int32_t)c->ws_fd : -1;
}

int32_t mw_heavy_send(uint64_t h, const uint8_t *data, size_t data_len, int32_t timeout_ms) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || c->ws_fd < 0) return -1;
    drain_stderr(c);
    return ws_send_frame(c, 0x1u, data, data_len, timeout_ms);
}

int64_t mw_heavy_recv(uint64_t h, int32_t timeout_ms) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || c->ws_fd < 0) return -3;

    int nonblock = (timeout_ms == 0);
    int64_t deadline = nonblock ? mono_ms() : (mono_ms() + (timeout_ms > 0 ? timeout_ms : 15000));
    if (!c->in_frag) c->msg_len = 0;

    for (;;) {
        /* Try decoding a complete frame already in rx_buf. */
        while (c->rx_len >= 2) {
            uint8_t b0 = c->rx_buf[0];
            uint8_t b1 = c->rx_buf[1];
            int fin = (b0 & 0x80u) != 0;
            uint8_t rsv = b0 & 0x70u;
            uint8_t op = b0 & 0x0Fu;
            int masked = (b1 & 0x80u) != 0;
            uint64_t plen = (uint64_t)(b1 & 0x7Fu);
            size_t hdr_len = 2;

            if (rsv != 0) {
                set_last_err(c, "invalid WebSocket RSV bits from Tier 3 browser");
                return -3;
            }
            if (plen == 126u) {
                if (c->rx_len < 4) break;
                plen = ((uint64_t)c->rx_buf[2] << 8) | (uint64_t)c->rx_buf[3];
                hdr_len = 4;
            } else if (plen == 127u) {
                if (c->rx_len < 10) break;
                if ((c->rx_buf[2] & 0x80u) != 0) {
                    set_last_err(c, "invalid 64-bit WebSocket frame length");
                    return -3;
                }
                plen = 0;
                for (size_t k = 2; k < 10; k++) plen = (plen << 8) | (uint64_t)c->rx_buf[k];
                hdr_len = 10;
            }
            if (plen > (uint64_t)HEAVY_MAX_WS_MSG) {
                set_last_err(c, "WebSocket frame exceeds 32 MiB limit");
                return -3;
            }
            if (op >= 8u && (!fin || plen > 125u)) {
                set_last_err(c, "invalid WebSocket control frame");
                return -3;
            }

            size_t mask_off = hdr_len;
            size_t payload_off = hdr_len + (masked ? 4u : 0u);
            size_t total = payload_off + (size_t)plen;
            if (c->rx_len < total) break;

            uint8_t mask_key[4] = {0, 0, 0, 0};
            if (masked) memcpy(mask_key, c->rx_buf + mask_off, 4);
            uint8_t *payload = c->rx_buf + payload_off;
            if (masked) {
                for (size_t k = 0; k < (size_t)plen; k++) payload[k] ^= mask_key[k & 3u];
            }

            if (op == 0x8u) {
                /* Close frame: echo close and signal closed. */
                (void)ws_send_frame(c, 0x8u, NULL, 0, 500);
                size_t rem = c->rx_len - total;
                if (rem > 0) memmove(c->rx_buf, c->rx_buf + total, rem);
                c->rx_len = rem;
                c->in_frag = 0;
                set_last_err(c, "Tier 3 WebSocket closed");
                return -2;
            }
            if (op == 0x9u) {
                /* Ping: answer with masked Pong. */
                uint8_t ping_copy[125];
                if (plen > 0) memcpy(ping_copy, payload, (size_t)plen);
                size_t rem = c->rx_len - total;
                if (rem > 0) memmove(c->rx_buf, c->rx_buf + total, rem);
                c->rx_len = rem;
                (void)ws_send_frame(c, 0xAu, ping_copy, (size_t)plen, 1000);
                continue;
            }
            if (op == 0xAu) {
                /* Pong: consume and continue. */
                size_t rem = c->rx_len - total;
                if (rem > 0) memmove(c->rx_buf, c->rx_buf + total, rem);
                c->rx_len = rem;
                continue;
            }
            if (op == 0x1u || op == 0x2u) {
                if (c->in_frag) {
                    c->in_frag = 0;
                    set_last_err(c, "unexpected data frame inside fragmented WebSocket message");
                    return -3;
                }
                if (!ensure_buf(&c->msg_buf, &c->msg_cap, (size_t)plen + 1, HEAVY_MAX_WS_MSG + 1)) {
                    set_last_err(c, "out of memory assembling WebSocket message");
                    return -3;
                }
                if (plen > 0) memcpy(c->msg_buf, payload, (size_t)plen);
                c->msg_len = (size_t)plen;
                size_t rem = c->rx_len - total;
                if (rem > 0) memmove(c->rx_buf, c->rx_buf + total, rem);
                c->rx_len = rem;
                if (fin) {
                    c->in_frag = 0;
                    return (int64_t)c->msg_len;
                }
                c->in_frag = 1;
                continue;
            }
            if (op == 0x0u) {
                if (!c->in_frag) {
                    set_last_err(c, "unexpected WebSocket continuation frame");
                    return -3;
                }
                if ((size_t)plen > HEAVY_MAX_WS_MSG - c->msg_len) {
                    c->in_frag = 0;
                    set_last_err(c, "fragmented WebSocket message exceeds 32 MiB limit");
                    return -3;
                }
                if (!ensure_buf(&c->msg_buf, &c->msg_cap, c->msg_len + (size_t)plen + 1,
                                HEAVY_MAX_WS_MSG + 1)) {
                    c->in_frag = 0;
                    set_last_err(c, "out of memory growing fragmented WebSocket message");
                    return -3;
                }
                if (plen > 0) memcpy(c->msg_buf + c->msg_len, payload, (size_t)plen);
                c->msg_len += (size_t)plen;
                size_t rem = c->rx_len - total;
                if (rem > 0) memmove(c->rx_buf, c->rx_buf + total, rem);
                c->rx_len = rem;
                if (fin) {
                    c->in_frag = 0;
                    return (int64_t)c->msg_len;
                }
                continue;
            }
            set_last_err(c, "unsupported WebSocket opcode from Tier 3 browser");
            return -3;
        }

        /* Need more bytes from ws_fd; poll stderr_fd simultaneously to keep child pipe clear. */
        int poll_ms = 0;
        if (!nonblock) {
            int64_t left = deadline - mono_ms();
            if (left <= 0) {
                set_last_err(c, "timed out waiting for Tier 3 CDP reply");
                return -1;
            }
            poll_ms = left > 1000 ? 1000 : (int)left;
        }
        struct pollfd pfds[2];
        nfds_t nf = 1;
        pfds[0].fd = c->ws_fd;
        pfds[0].events = POLLIN;
        pfds[0].revents = 0;
        if (c->stderr_fd >= 0) {
            pfds[1].fd = c->stderr_fd;
            pfds[1].events = POLLIN;
            pfds[1].revents = 0;
            nf = 2;
        }
        int pr = poll(pfds, nf, poll_ms);
        if (pr < 0 && errno == EINTR) continue;
        if (pr < 0) {
            set_last_err(c, "poll error on Tier 3 WebSocket");
            return -3;
        }
        if (nf == 2 && (pfds[1].revents & (POLLIN | POLLHUP | POLLERR))) drain_stderr(c);
        if (pr == 0 || pfds[0].revents == 0) {
            if (nonblock) return -1;
            continue;
        }

        if (c->rx_len >= HEAVY_MAX_RX_BUF) {
            set_last_err(c, "Tier 3 WebSocket receive buffer limit exceeded");
            return -3;
        }
        size_t avail = HEAVY_MAX_RX_BUF - c->rx_len;
        size_t grow = avail < 16384u ? avail : 16384u;
        if (!ensure_buf(&c->rx_buf, &c->rx_cap, c->rx_len + grow, HEAVY_MAX_RX_BUF)) {
            set_last_err(c, "Tier 3 WebSocket receive buffer limit exceeded");
            return -3;
        }
        ssize_t r = recv(c->ws_fd, c->rx_buf + c->rx_len, c->rx_cap - c->rx_len, 0);
        if (r > 0) {
            c->rx_len += (size_t)r;
            continue;
        }
        if (r == 0) {
            set_last_err(c, "Tier 3 browser closed CDP WebSocket");
            return -2;
        }
        if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) {
            if (nonblock) return -1;
            continue;
        }
        set_last_err(c, "I/O error reading from Tier 3 CDP WebSocket");
        return -3;
    }
}

size_t mw_heavy_msg_copy(uint64_t h, uint8_t *out, size_t cap) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || out == NULL || cap == 0 || c->msg_len == 0) return 0;
    size_t n = c->msg_len < cap ? c->msg_len : cap;
    memcpy(out, c->msg_buf, n);
    return n;
}

size_t mw_heavy_last_error(uint64_t h, uint8_t *out, size_t cap) {
    HeavyConn *c = conn_of(h);
    if (c == NULL || out == NULL || cap == 0) return 0;
    size_t n = strlen(c->last_err);
    if (n > cap) n = cap;
    memcpy(out, c->last_err, n);
    return n;
}

void mw_heavy_close(uint64_t h) {
    HeavyConn *c = conn_of(h);
    if (c == NULL) return;
    if (c->ws_fd >= 0) {
        (void)ws_send_frame(c, 0x8u, NULL, 0, 100);
        close(c->ws_fd);
        c->ws_fd = -1;
    }
    if (c->stderr_fd >= 0) {
        close(c->stderr_fd);
        c->stderr_fd = -1;
    }
    if (c->death_fd >= 0) {
        close(c->death_fd);
        c->death_fd = -1;
    }
    if (c->pid > 0) {
        reap_child(c->pid);
        c->pid = 0;
    }
    if (c->owns_user_data_dir && c->user_data_dir[0] != 0) {
        rm_rf_temp_dir(c->user_data_dir);
        c->user_data_dir[0] = 0;
        c->owns_user_data_dir = 0;
    }
    free(c->rx_buf);
    free(c->msg_buf);
    free(c);
}
