#ifdef __APPLE__
#define _DARWIN_C_SOURCE
#else
#define _GNU_SOURCE
#endif
#include "shim.h"

#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#include <unistd.h>

#ifdef __APPLE__
#include <mach/mach.h>
#include <malloc/malloc.h>
#else
#include <malloc.h>
#endif

#include <openssl/aead.h>
#include <openssl/digest.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/hkdf.h>
#include <openssl/mem.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <sqlite3.h>

#ifdef __APPLE__
static int32_t shim_portable_errno(int e) {
    switch (e) {
    case EAGAIN: return 11;
    case ELOOP:  return 40;
    default:     return (int32_t)e;
    }
}
#else
static int32_t shim_portable_errno(int e) { return (int32_t)e; }
#endif

#define NONCE_LEN 12
#define TAG_LEN 16

static sqlite3 *db_of(uint64_t h) { return (sqlite3 *)(uintptr_t)h; }
static sqlite3_stmt *st_of(uint64_t h) { return (sqlite3_stmt *)(uintptr_t)h; }

static char *dup_path(const uint8_t *p, size_t n) {
    if (n == 0 || memchr(p, 0, n) != NULL) return NULL;
    char *s = malloc(n + 1);
    if (s != NULL) { memcpy(s, p, n); s[n] = 0; }
    return s;
}

uint64_t mw_db_open(const uint8_t *path, size_t path_len) {
    char *s = dup_path(path, path_len);
    if (s == NULL) return 0;
    /* Create the file 0600 before SQLite sees it: SQLite copies the main file's mode onto the
     * -wal and -shm siblings, so none of the three is ever briefly world-readable. */
    if (strcmp(s, ":memory:") != 0) {
        int fd = open(s, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
        if (fd < 0) { free(s); return 0; }
        int bad = fchmod(fd, 0600);
        close(fd);
        if (bad != 0) { free(s); return 0; }
    }
    sqlite3 *db = NULL;
    int rc = sqlite3_open_v2(s, &db,
        SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, NULL);
    free(s);
    if (rc != SQLITE_OK) { sqlite3_close_v2(db); return 0; }
    sqlite3_extended_result_codes(db, 1);
    sqlite3_busy_timeout(db, 5000);
    return (uint64_t)(uintptr_t)db;
}

void mw_db_close(uint64_t db) { sqlite3_close_v2(db_of(db)); }

int32_t mw_db_exec(uint64_t db, const uint8_t *sql, size_t n) {
    char *s = malloc(n + 1);
    if (s == NULL) return -SQLITE_NOMEM;
    memcpy(s, sql, n);
    s[n] = 0;
    int rc = sqlite3_exec(db_of(db), s, NULL, NULL, NULL);
    free(s);
    return -rc;
}

int64_t mw_db_changes(uint64_t db) { return sqlite3_changes64(db_of(db)); }

size_t mw_db_errmsg(uint64_t db, uint8_t *out, size_t cap) {
    const char *m = sqlite3_errmsg(db_of(db));
    size_t n = strlen(m);
    if (n > cap) n = cap;
    memcpy(out, m, n);
    return n;
}

uint64_t mw_stmt_prepare(uint64_t db, const uint8_t *sql, size_t n) {
    sqlite3_stmt *st = NULL;
    if (n > INT32_MAX) return 0;
    if (sqlite3_prepare_v3(db_of(db), (const char *)sql, (int)n, SQLITE_PREPARE_PERSISTENT, &st,
                           NULL) != SQLITE_OK) return 0;
    return (uint64_t)(uintptr_t)st;
}

void mw_stmt_finalize(uint64_t st) { sqlite3_finalize(st_of(st)); }

int32_t mw_stmt_reset(uint64_t st) {
    int rc = sqlite3_reset(st_of(st));
    sqlite3_clear_bindings(st_of(st)); /* drops our copies of bound secrets promptly */
    return -rc;
}

int32_t mw_bind_i64(uint64_t st, int32_t i, int64_t v) { return -sqlite3_bind_int64(st_of(st), i, v); }

int32_t mw_bind_text(uint64_t st, int32_t i, const uint8_t *p, size_t n) {
    return -sqlite3_bind_text64(st_of(st), i, n ? (const char *)p : "", n, SQLITE_TRANSIENT, SQLITE_UTF8);
}

int32_t mw_bind_blob(uint64_t st, int32_t i, const uint8_t *p, size_t n) {
    return n ? -sqlite3_bind_blob64(st_of(st), i, p, n, SQLITE_TRANSIENT)
             : -sqlite3_bind_zeroblob(st_of(st), i, 0);
}

int32_t mw_step(uint64_t st) {
    int rc = sqlite3_step(st_of(st));
    if (rc == SQLITE_ROW) return 1;
    if (rc == SQLITE_DONE) return 0;
    return -rc;
}

int64_t mw_col_i64(uint64_t st, int32_t c) { return sqlite3_column_int64(st_of(st), c); }

size_t mw_col_len(uint64_t st, int32_t c) {
    (void)sqlite3_column_blob(st_of(st), c);
    int n = sqlite3_column_bytes(st_of(st), c);
    return n > 0 ? (size_t)n : 0;
}

size_t mw_col_copy(uint64_t st, int32_t c, uint8_t *out, size_t cap) {
    const void *p = sqlite3_column_blob(st_of(st), c);
    int n = sqlite3_column_bytes(st_of(st), c);
    if (p == NULL || n <= 0 || (size_t)n > cap) return 0;
    memcpy(out, p, (size_t)n);
    return (size_t)n;
}

int64_t mw_seal(const uint8_t *key, size_t key_len, const uint8_t *aad, size_t aad_len,
                const uint8_t *in, size_t in_len, uint8_t *out, size_t cap) {
    if (key_len != 32 || in_len > SIZE_MAX - NONCE_LEN - TAG_LEN ||
        cap < in_len + NONCE_LEN + TAG_LEN) return -1;
    if (RAND_bytes(out, NONCE_LEN) != 1) return -2;
    EVP_AEAD_CTX ctx;
    size_t n = 0;
    if (!EVP_AEAD_CTX_init(&ctx, EVP_aead_aes_256_gcm(), key, key_len, TAG_LEN, NULL)) {
        ERR_clear_error();
        return -3;
    }
    int ok = EVP_AEAD_CTX_seal(&ctx, out + NONCE_LEN, &n, cap - NONCE_LEN, out, NONCE_LEN, in,
                               in_len, aad, aad_len);
    EVP_AEAD_CTX_cleanup(&ctx);
    ERR_clear_error();
    return ok ? (int64_t)(n + NONCE_LEN) : -4;
}

int64_t mw_open(const uint8_t *key, size_t key_len, const uint8_t *aad, size_t aad_len,
                const uint8_t *in, size_t in_len, uint8_t *out, size_t cap) {
    if (key_len != 32 || in_len < NONCE_LEN + TAG_LEN || cap < in_len - NONCE_LEN - TAG_LEN)
        return -1;
    EVP_AEAD_CTX ctx;
    size_t n = 0;
    if (!EVP_AEAD_CTX_init(&ctx, EVP_aead_aes_256_gcm(), key, key_len, TAG_LEN, NULL)) {
        ERR_clear_error();
        return -3;
    }
    int ok = EVP_AEAD_CTX_open(&ctx, out, &n, cap, in, NONCE_LEN, in + NONCE_LEN,
                               in_len - NONCE_LEN, aad, aad_len);
    EVP_AEAD_CTX_cleanup(&ctx);
    ERR_clear_error();
    return ok ? (int64_t)n : -4;
}

int32_t mw_derive_key(const uint8_t *secret, size_t secret_len, const uint8_t *salt,
                      size_t salt_len, uint8_t *out, size_t out_len) {
    static const uint8_t info[] = "marrow vault column key v1";
    int ok = HKDF(out, out_len, EVP_sha256(), secret, secret_len, salt, salt_len, info,
                  sizeof(info) - 1);
    ERR_clear_error();
    return ok ? 0 : -1;
}

int32_t mw_pbkdf2_sha256(const uint8_t *pass, size_t pass_len, const uint8_t *salt,
                         size_t salt_len, uint32_t iterations, uint8_t *out, size_t out_len) {
    if (pass == NULL || salt == NULL || out == NULL || pass_len == 0 || salt_len < 16 ||
        iterations < 10000 || iterations > 5000000 || out_len != 32) {
        return -1;
    }
    int ok = PKCS5_PBKDF2_HMAC((const char *)pass, pass_len, salt, salt_len, iterations,
                               EVP_sha256(), out_len, out);
    ERR_clear_error();
    return ok == 1 ? 0 : -1;
}

int32_t mw_consttime_eq(const uint8_t *a, size_t a_len, const uint8_t *b, size_t b_len) {
    if (a == NULL || b == NULL || a_len == 0 || b_len == 0) return 0;
    uint8_t ha[SHA256_DIGEST_LENGTH];
    uint8_t hb[SHA256_DIGEST_LENGTH];
    SHA256(a, a_len, ha);
    SHA256(b, b_len, hb);
    int digest_diff = CRYPTO_memcmp(ha, hb, SHA256_DIGEST_LENGTH);
    size_t len_diff = a_len ^ b_len;
    OPENSSL_cleanse(ha, sizeof ha);
    OPENSSL_cleanse(hb, sizeof hb);
    return (digest_diff == 0 && len_diff == 0) ? 1 : 0;
}

void mw_sha1(const uint8_t *in, size_t n, uint8_t *out, size_t cap) {
    if (cap >= SHA_DIGEST_LENGTH) SHA1(in, n, out);
}

void mw_sha256(const uint8_t *in, size_t n, uint8_t *out, size_t cap) {
    if (cap >= SHA256_DIGEST_LENGTH) SHA256(in, n, out);
}

void mw_sha384(const uint8_t *in, size_t n, uint8_t *out, size_t cap) {
    if (cap >= SHA384_DIGEST_LENGTH) SHA384(in, n, out);
}

void mw_sha512(const uint8_t *in, size_t n, uint8_t *out, size_t cap) {
    if (cap >= SHA512_DIGEST_LENGTH) SHA512(in, n, out);
}

uint64_t mw_sha256_new(void) {
    SHA256_CTX *ctx = malloc(sizeof *ctx);
    if (ctx == NULL) return 0;
    if (SHA256_Init(ctx) != 1) {
        free(ctx);
        return 0;
    }
    return (uint64_t)(uintptr_t)ctx;
}

void mw_sha256_update(uint64_t h, const uint8_t *in, size_t n) {
    if (h == 0 || in == NULL || n == 0) return;
    SHA256_Update((SHA256_CTX *)(uintptr_t)h, in, n);
}

void mw_sha256_final(uint64_t h, uint8_t *out, size_t cap) {
    if (h == 0) return;
    SHA256_CTX *ctx = (SHA256_CTX *)(uintptr_t)h;
    if (out != NULL && cap >= SHA256_DIGEST_LENGTH) {
        SHA256_Final(out, ctx);
    }
    free(ctx);
}

void mw_sha256_free(uint64_t h) {
    if (h != 0) free((SHA256_CTX *)(uintptr_t)h);
}

int32_t mw_random(uint8_t *out, size_t n) { return RAND_bytes(out, n) == 1 ? 0 : -1; }

int32_t mw_umask_private(void) { return (int32_t)umask(0077); }

int32_t mw_chmod_private(const uint8_t *path, size_t n) {
    char *s = dup_path(path, n);
    if (s == NULL) return -EINVAL;
    int rc = chmod(s, 0600) == 0 ? 0 : -shim_portable_errno(errno);
    free(s);
    return rc;
}

int32_t mw_file_mode(const uint8_t *path, size_t n) {
    struct stat sb;
    char *s = dup_path(path, n);
    if (s == NULL) return -EINVAL;
    int rc = stat(s, &sb) == 0 ? (int32_t)(sb.st_mode & 07777) : -shim_portable_errno(errno);
    free(s);
    return rc;
}

int64_t mw_file_size(const uint8_t *path, size_t n) {
    struct stat sb;
    char *s = dup_path(path, n);
    if (s == NULL) return -EINVAL;
    int64_t rc = stat(s, &sb) == 0 ? (int64_t)sb.st_size : -(int64_t)shim_portable_errno(errno);
    free(s);
    return rc;
}

int32_t mw_file_executable(const uint8_t *path, size_t n) {
    struct stat sb;
    char *s = dup_path(path, n);
    if (s == NULL) return 0;
    int32_t ok = (stat(s, &sb) == 0 && S_ISREG(sb.st_mode) && access(s, X_OK) == 0) ? 1 : 0;
    free(s);
    return ok;
}

size_t mw_uname_os(uint8_t *out, size_t cap) {
    if (out == NULL || cap == 0) return 0;
    struct utsname u;
    const char *src = "unknown";
    if (uname(&u) == 0 && u.sysname[0] != '\0') src = u.sysname;
    size_t n = strlen(src);
    if (n > cap) n = cap;
    for (size_t i = 0; i < n; i++) {
        out[i] = (uint8_t)tolower((unsigned char)src[i]);
    }
    return n;
}

size_t mw_uname_arch(uint8_t *out, size_t cap) {
    if (out == NULL || cap == 0) return 0;
    struct utsname u;
    const char *m = (uname(&u) == 0 && u.machine[0] != '\0') ? u.machine : "unknown";
    size_t n = strlen(m);
    if (n > cap) n = cap;
    memcpy(out, m, n);
    return n;
}

int64_t mw_rss_bytes(void) {
#ifdef __APPLE__
    struct mach_task_basic_info info;
    mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
    kern_return_t kr = task_info(mach_task_self(), MACH_TASK_BASIC_INFO,
                                 (task_info_t)&info, &count);
    return kr == KERN_SUCCESS ? (int64_t)info.resident_size : -1;
#else
    int fd = open("/proc/self/statm", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    FILE *f = fdopen(fd, "r");
    if (f == NULL) {
        close(fd);
        return -1;
    }
    long total = 0, rss = 0;
    int got = fscanf(f, "%ld %ld", &total, &rss);
    fclose(f);
    return got == 2 ? (int64_t)rss * sysconf(_SC_PAGESIZE) : -1;
#endif
}

int64_t mw_private_mem_bytes(void) {
#ifdef __APPLE__
    task_vm_info_data_t vm_info;
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    kern_return_t kr = task_info(mach_task_self(), TASK_VM_INFO,
                                 (task_info_t)&vm_info, &count);
    if (kr == KERN_SUCCESS && vm_info.phys_footprint > 0) {
        return (int64_t)vm_info.phys_footprint;
    }
    return mw_rss_bytes();
#else
    int fd = open("/proc/self/statm", O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    FILE *f = fdopen(fd, "r");
    if (f == NULL) {
        close(fd);
        return -1;
    }
    long total = 0, rss = 0, shared = 0;
    int got = fscanf(f, "%ld %ld %ld", &total, &rss, &shared);
    fclose(f);
    if (got == 3) {
        long priv = rss > shared ? (rss - shared) : rss;
        return (int64_t)priv * sysconf(_SC_PAGESIZE);
    }
    return got >= 2 ? (int64_t)rss * sysconf(_SC_PAGESIZE) : -1;
#endif
}

int64_t mw_heap_bytes(void) {
#ifdef __APPLE__
    malloc_statistics_t stats;
    memset(&stats, 0, sizeof stats);
    malloc_zone_statistics(NULL, &stats);
    return (int64_t)stats.size_in_use;
#else
    struct mallinfo2 m = mallinfo2();
    return (int64_t)(m.uordblks + m.hblkhd);
#endif
}
