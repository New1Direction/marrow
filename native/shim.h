/* Narrow C boundary for Marrow: SQLite and BoringSSL behind opaque handles.
 * Every call copies into caller-owned buffers; no borrowed pointer outlives a call. */
#ifndef MARROW_SHIM_H
#define MARROW_SHIM_H
#include <stddef.h>
#include <stdint.h>

/* SQLite. Negative return = -(sqlite result code). */
uint64_t mw_db_open(const uint8_t *path, size_t path_len);
void     mw_db_close(uint64_t db);
int32_t  mw_db_exec(uint64_t db, const uint8_t *sql, size_t sql_len);
int64_t  mw_db_changes(uint64_t db);
size_t   mw_db_errmsg(uint64_t db, uint8_t *out, size_t cap);
uint64_t mw_stmt_prepare(uint64_t db, const uint8_t *sql, size_t sql_len);
void     mw_stmt_finalize(uint64_t st);
int32_t  mw_stmt_reset(uint64_t st);
int32_t  mw_bind_i64(uint64_t st, int32_t idx, int64_t v);
int32_t  mw_bind_text(uint64_t st, int32_t idx, const uint8_t *p, size_t n);
int32_t  mw_bind_blob(uint64_t st, int32_t idx, const uint8_t *p, size_t n);
int32_t  mw_step(uint64_t st);                 /* 1 = row, 0 = done, <0 = error */
int64_t  mw_col_i64(uint64_t st, int32_t col);
size_t   mw_col_len(uint64_t st, int32_t col);
size_t   mw_col_copy(uint64_t st, int32_t col, uint8_t *out, size_t cap);

/* AES-256-GCM, random 96-bit nonce prefix. Output = nonce || ciphertext || tag. */
int64_t  mw_seal(const uint8_t *key, size_t key_len, const uint8_t *aad, size_t aad_len,
                 const uint8_t *in, size_t in_len, uint8_t *out, size_t cap);
int64_t  mw_open(const uint8_t *key, size_t key_len, const uint8_t *aad, size_t aad_len,
                 const uint8_t *in, size_t in_len, uint8_t *out, size_t cap);
/* Derives the 32-byte vault key from an arbitrary-length master secret. */
int32_t  mw_derive_key(const uint8_t *secret, size_t secret_len, const uint8_t *salt,
                       size_t salt_len, uint8_t *out, size_t out_len);
int32_t  mw_random(uint8_t *out, size_t n);
/* SHA-1 for the WebSocket handshake only; it protects nothing. */
void     mw_sha1(const uint8_t *in, size_t n, uint8_t *out, size_t cap);
/* SHA-256 one-shot and streaming digest for replay tape integrity & cookie hashing. */
void     mw_sha256(const uint8_t *in, size_t n, uint8_t *out, size_t cap);
uint64_t mw_sha256_new(void);
void     mw_sha256_update(uint64_t h, const uint8_t *in, size_t n);
void     mw_sha256_final(uint64_t h, uint8_t *out, size_t cap);
void     mw_sha256_free(uint64_t h);

int32_t  mw_umask_private(void);
int32_t  mw_chmod_private(const uint8_t *path, size_t path_len);
int32_t  mw_file_mode(const uint8_t *path, size_t path_len);
int64_t  mw_rss_bytes(void);
/* Bytes malloc has handed out and not had back, mapped blocks included. */
int64_t  mw_heap_bytes(void);

/* Nonblocking sockets. Results: >= 0, or -errno. */
void     mw_net_init(void);
int32_t  mw_dial(const uint8_t *ip, size_t ip_len, uint32_t port);
int32_t  mw_dial_unix(const uint8_t *path, size_t path_len);
int32_t  mw_listen_unix(const uint8_t *path, size_t path_len);
int32_t  mw_listen_tcp(uint32_t port);          /* loopback only */
int32_t  mw_port(int32_t fd);
int32_t  mw_accept(int32_t fd);
int32_t  mw_sock_error(int32_t fd);
int64_t  mw_send(int32_t fd, const uint8_t *p, size_t n);
int64_t  mw_recv(int32_t fd, uint8_t *p, size_t n);
int32_t  mw_set_nonblock(int32_t fd);
int64_t  mw_fd_read(int32_t fd, uint8_t *p, size_t n);
int64_t  mw_fd_write(int32_t fd, const uint8_t *p, size_t n);
void     mw_close(int32_t fd);
/* poll(2) over parallel arrays; events: 1 = read, 2 = write. Writes back what is ready. */
int32_t  mw_poll(const int32_t *fds, size_t n, uint8_t *events, size_t en, int32_t timeout_ms);
int64_t  mw_resolve(const uint8_t *host, size_t n, uint8_t *out, size_t cap);
int32_t  mw_event_new(void);
void     mw_event_set(int32_t fd);
void     mw_event_clear(int32_t fd);
int64_t  mw_now_ms(void);
int64_t  mw_unix_ms(void);

/* TLS client over a connected nonblocking socket: BoringSSL defaults, system trust, SNI and
 * hostname verification always on. */
int32_t  mw_tls_trust(const uint8_t *path, size_t n);  /* extra CA file; 0 = ok */
uint64_t mw_tls_new(int32_t fd, const uint8_t *host, size_t n, int32_t offer_h2);
int32_t  mw_tls_step(uint64_t t);                       /* 0 done, 1 read, 2 write, <0 error */
int64_t  mw_tls_read(uint64_t t, uint8_t *p, size_t n); /* >0, 0 closed, -1 read, -2 write, -3 error */
int64_t  mw_tls_write(uint64_t t, const uint8_t *p, size_t n);
int32_t  mw_tls_is_h2(uint64_t t);
size_t   mw_tls_error(uint64_t t, uint8_t *out, size_t cap);
void     mw_tls_free(uint64_t t);
void     mw_trim(void);
void     mw_low_memory(void);
void     mw_private_output(void);
uint64_t mw_ncpu(void);
int32_t  mw_sem_new(void);
void     mw_sem_post(int32_t fd);
void     mw_sem_wait(int32_t fd);
void     mw_stop_on_signal(int32_t fd);

/* Streaming file descriptors & flag helpers for JSONL batch I/O. */
int32_t  mw_open_read(const uint8_t *path, size_t path_len);
int32_t  mw_open_write_private(const uint8_t *path, size_t path_len, int32_t append);
int32_t  mw_fd_getfl(int32_t fd);
int32_t  mw_fd_setfl(int32_t fd, int32_t flags);
int32_t  mw_fd_is_stream(int32_t fd);

/* Per-lane cooperative script-fuel cancellation signal. */
void     mw_lane_bind(int32_t lane, uint64_t conn, uint64_t job_hash);
void     mw_lane_unbind(int32_t lane);
void     mw_lane_cancel_bump(int32_t lane, uint64_t conn, uint64_t job_hash);
int32_t  mw_lane_cancelled(void);

/* Deterministic virtual clock, seeded PRNG, offline egress guard, and cross-thread replay tape store. */
void     mw_det_configure(int32_t mode, uint64_t seed, int64_t base_unix_ms, int64_t base_mono_ms);
int32_t  mw_det_mode(void);
uint64_t mw_det_seed(void);
int64_t  mw_det_base_unix_ms(void);
int64_t  mw_det_base_mono_ms(void);
void     mw_det_bind(uint64_t profile_id);
int64_t  mw_det_now_ms(void);
int64_t  mw_det_unix_ms(void);
void     mw_det_advance(int64_t target_mono_ms);
uint64_t mw_det_random_u64(void);
void     mw_det_random_bytes(uint8_t *out, size_t n);
uint64_t mw_det_now_calls(void);
uint64_t mw_det_rng_calls(void);
void     mw_tape_rec_clear(void);
int32_t  mw_tape_rec_push(const uint8_t *line, size_t n);
uint64_t mw_tape_rec_count(void);
size_t   mw_tape_rec_len(uint64_t idx);
size_t   mw_tape_rec_copy(uint64_t idx, uint8_t *out, size_t cap);
void     mw_tape_rpl_clear(void);
int32_t  mw_tape_rpl_add(const uint8_t *k1, size_t k1_n, const uint8_t *k2, size_t k2_n,
                         const uint8_t *payload, size_t payload_n);
int64_t  mw_tape_rpl_match(const uint8_t *k1, size_t k1_n, const uint8_t *k2, size_t k2_n);
size_t   mw_tape_rpl_len(uint64_t idx);
size_t   mw_tape_rpl_copy(uint64_t idx, uint8_t *out, size_t cap);
void     mw_tape_rpl_reset(void);

/* Private file creation (0600, O_NOFOLLOW) and CLI working directory helper. */
int32_t  mw_write_file_private(const uint8_t *path, size_t path_len,
                               const uint8_t *data, size_t data_len);
size_t   mw_getcwd(uint8_t *out, size_t cap);

/* Optional Tier-3 Heavy Browser Adapter: process supervisor & native RFC 6455 CDP WebSocket client. */
uint64_t mw_heavy_spawn(const uint8_t *bin, size_t bin_len,
                        const uint8_t *proxy_server, size_t proxy_len,
                        const uint8_t *lang, size_t lang_len,
                        uint32_t viewport_w, uint32_t viewport_h,
                        int32_t timeout_ms,
                        uint8_t *err_out, size_t err_cap);
uint64_t mw_heavy_connect(const uint8_t *ws_url, size_t ws_url_len,
                          int32_t timeout_ms,
                          uint8_t *err_out, size_t err_cap);
size_t   mw_heavy_ws_url(uint64_t h, uint8_t *out, size_t cap);
size_t   mw_heavy_temp_dir(uint64_t h, uint8_t *out, size_t cap);
int64_t  mw_heavy_pid(uint64_t h);
int32_t  mw_heavy_send(uint64_t h, const uint8_t *data, size_t data_len, int32_t timeout_ms);
int64_t  mw_heavy_recv(uint64_t h, int32_t timeout_ms);
size_t   mw_heavy_msg_copy(uint64_t h, uint8_t *out, size_t cap);
size_t   mw_heavy_last_error(uint64_t h, uint8_t *out, size_t cap);
void     mw_heavy_close(uint64_t h);
#endif
