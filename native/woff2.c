/* Self-contained strict C11 WOFF2 (RFC 7932 Brotli + W3C WOFF2) / WOFF1 decoder
 * and low-memory system font discovery / single-face & glyph-subset extractor for Marrow.
 *
 * Security invariants:
 *   - Zero external library dependencies (no libbrotli, no freetype, no harfbuzz, no coretext).
 *   - Strict compressed input cap (4 MiB) and decompressed SFNT output cap (16 MiB) enforced
 *     BEFORE allocation and during streaming decompression (immediate -2 on bomb).
 *   - Thread-safe: RFC 7932 static dictionary is inflated lazily once under pthread_once;
 *     every decode/extract call uses strictly local allocations freed on error or release.
 */
#define _POSIX_C_SOURCE 200809L

#include "shim.h"
#include "brotli_dict.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __linux__
#include <dlfcn.h>
#endif

#define MW_FONT_MAX_COMP   (4u * 1024u * 1024u)   /* 4 MiB compressed cap */
#define MW_FONT_MAX_DECOMP (16u * 1024u * 1024u)  /* 16 MiB decompressed SFNT cap */

typedef struct {
    uint8_t *data;
    size_t   len;
    int      owned;
} MwFontBuf;

static uint16_t rd16(const uint8_t *p) {
    return (uint16_t)(((uint16_t)p[0] << 8) | (uint16_t)p[1]);
}
static int16_t rdi16(const uint8_t *p) {
    uint16_t u = rd16(p);
    return (u >= 0x8000u) ? (int16_t)((int32_t)u - 0x10000) : (int16_t)u;
}
static uint32_t rd32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8)  | (uint32_t)p[3];
}
static void wr16(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v >> 8);
    p[1] = (uint8_t)(v & 0xFFu);
}
static void wr32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)((v >> 16) & 0xFFu);
    p[2] = (uint8_t)((v >> 8) & 0xFFu);
    p[3] = (uint8_t)(v & 0xFFu);
}

/* ============================================================================
 * 1. Bounded RFC 1950 / RFC 1951 Zlib Inflater (for WOFF1 & RFC 7932 dict)
 * ============================================================================ */

typedef struct {
    const uint8_t *src;
    size_t         len;
    size_t         pos;
    uint64_t       buf;
    int            cnt;
} WZBits;

static void wz_refill(WZBits *b) {
    while (b->cnt <= 56 && b->pos < b->len) {
        b->buf |= (uint64_t)b->src[b->pos++] << b->cnt;
        b->cnt += 8;
    }
}
static int wz_read(WZBits *b, int n, uint32_t *out) {
    if (n == 0) { *out = 0u; return 0; }
    wz_refill(b);
    if (b->cnt < n) return -1;
    *out = (uint32_t)(b->buf & (((uint64_t)1u << n) - 1u));
    b->buf >>= n;
    b->cnt -= n;
    return 0;
}

typedef struct {
    uint16_t count[16];
    uint16_t first_code[16];
    uint16_t first_sym[16];
    int32_t  max_code[16];
    uint16_t syms[320];
} WZHuff;

static int wz_huff_build(WZHuff *h, const uint8_t *lens, int nsym) {
    memset(h->count, 0, sizeof(h->count));
    for (int i = 0; i < nsym; i++) {
        if (lens[i] > 15) return -1;
        h->count[lens[i]]++;
    }
    int code = 0;
    uint16_t sym_off[16];
    int total = 0;
    h->count[0] = 0;
    for (int bits = 1; bits <= 15; bits++) {
        code <<= 1;
        h->first_code[bits] = (uint16_t)code;
        h->first_sym[bits] = (uint16_t)total;
        sym_off[bits] = (uint16_t)total;
        int c = h->count[bits];
        h->max_code[bits] = (c > 0) ? (code + c - 1) : -1;
        code += c;
        total += c;
        if (code > (1 << bits)) return -1;
    }
    for (int i = 0; i < nsym; i++) {
        int l = lens[i];
        if (l > 0) h->syms[sym_off[l]++] = (uint16_t)i;
    }
    return 0;
}

static int wz_huff_dec(WZBits *b, const WZHuff *h, uint16_t *out) {
    int code = 0;
    for (int bits = 1; bits <= 15; bits++) {
        uint32_t bit = 0;
        if (wz_read(b, 1, &bit) != 0) return -1;
        code = (code << 1) | (int)bit;
        if (h->max_code[bits] >= 0 && code <= h->max_code[bits]) {
            *out = h->syms[h->first_sym[bits] + (code - h->first_code[bits])];
            return 0;
        }
    }
    return -1;
}

static int mw_zlib_inflate(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len) {
    if (in_len < 6) return -1;
    uint8_t cmf = in[0], flg = in[1];
    if ((cmf & 0x0Fu) != 8u || (cmf >> 4) > 7u) return -1;
    if ((((uint32_t)cmf << 8) | flg) % 31u != 0u) return -1;
    size_t hdr = (flg & 0x20u) ? 6u : 2u;
    if (hdr >= in_len) return -1;

    static const uint16_t lbase[29] = {
        3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258
    };
    static const uint8_t lextra[29] = {
        0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0
    };
    static const uint16_t dbase[30] = {
        1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,
        1025,1537,2049,3073,4097,6145,8193,12289,16385,24577
    };
    static const uint8_t dextra[30] = {
        0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13
    };
    static const uint8_t cl_ord[19] = {
        16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15
    };

    WZBits b = { in + hdr, in_len - hdr, 0, 0, 0 };
    size_t op = 0;
    uint32_t bfinal = 0;
    WZHuff lit_h, dist_h, cl_h;

    while (!bfinal) {
        uint32_t btype = 0;
        if (wz_read(&b, 1, &bfinal) != 0 || wz_read(&b, 2, &btype) != 0) return -1;
        if (btype == 0u) {
            int drop = b.cnt & 7;
            b.buf >>= drop;
            b.cnt -= drop;
            uint32_t len = 0, nlen = 0;
            if (wz_read(&b, 16, &len) != 0 || wz_read(&b, 16, &nlen) != 0) return -1;
            if ((len ^ 0xFFFFu) != nlen) return -1;
            if (op + len > out_cap) return -2;
            for (uint32_t i = 0; i < len; i++) {
                uint32_t v = 0;
                if (wz_read(&b, 8, &v) != 0) return -1;
                out[op++] = (uint8_t)v;
            }
            continue;
        }
        if (btype == 3u) return -1;
        uint8_t llens[320];
        if (btype == 1u) {
            for (int i = 0; i <= 143; i++) llens[i] = 8;
            for (int i = 144; i <= 255; i++) llens[i] = 9;
            for (int i = 256; i <= 279; i++) llens[i] = 7;
            for (int i = 280; i <= 287; i++) llens[i] = 8;
            if (wz_huff_build(&lit_h, llens, 288) != 0) return -1;
            uint8_t dlens[32];
            for (int i = 0; i < 32; i++) dlens[i] = 5;
            if (wz_huff_build(&dist_h, dlens, 32) != 0) return -1;
        } else {
            uint32_t hlit = 0, hdist = 0, hclen = 0;
            if (wz_read(&b, 5, &hlit) != 0 || wz_read(&b, 5, &hdist) != 0 || wz_read(&b, 4, &hclen) != 0) return -1;
            hlit += 257u; hdist += 1u; hclen += 4u;
            if (hlit > 286u || hdist > 30u) return -1;
            uint8_t clens[19];
            memset(clens, 0, sizeof(clens));
            for (uint32_t i = 0; i < hclen; i++) {
                uint32_t v = 0;
                if (wz_read(&b, 3, &v) != 0) return -1;
                clens[cl_ord[i]] = (uint8_t)v;
            }
            if (wz_huff_build(&cl_h, clens, 19) != 0) return -1;
            uint32_t tot = hlit + hdist;
            uint32_t idx = 0;
            while (idx < tot) {
                uint16_t sym = 0;
                if (wz_huff_dec(&b, &cl_h, &sym) != 0) return -1;
                if (sym < 16u) {
                    llens[idx++] = (uint8_t)sym;
                } else {
                    uint8_t rep_v = 0;
                    uint32_t rep = 0, ex = 0;
                    if (sym == 16u) {
                        if (idx == 0 || wz_read(&b, 2, &ex) != 0) return -1;
                        rep_v = llens[idx - 1]; rep = ex + 3u;
                    } else if (sym == 17u) {
                        if (wz_read(&b, 3, &ex) != 0) return -1;
                        rep = ex + 3u;
                    } else {
                        if (wz_read(&b, 7, &ex) != 0) return -1;
                        rep = ex + 11u;
                    }
                    if (idx + rep > tot) return -1;
                    for (uint32_t r = 0; r < rep; r++) llens[idx++] = rep_v;
                }
            }
            if (wz_huff_build(&lit_h, llens, (int)hlit) != 0) return -1;
            if (wz_huff_build(&dist_h, llens + hlit, (int)hdist) != 0) return -1;
        }
        for (;;) {
            uint16_t sym = 0;
            if (wz_huff_dec(&b, &lit_h, &sym) != 0) return -1;
            if (sym < 256u) {
                if (op >= out_cap) return -2;
                out[op++] = (uint8_t)sym;
            } else if (sym == 256u) {
                break;
            } else {
                int li = (int)sym - 257;
                if (li < 0 || li >= 29) return -1;
                uint32_t ex = 0;
                if (wz_read(&b, lextra[li], &ex) != 0) return -1;
                uint32_t clen = lbase[li] + ex;
                uint16_t dsym = 0;
                if (wz_huff_dec(&b, &dist_h, &dsym) != 0 || dsym >= 30u) return -1;
                uint32_t dex = 0;
                if (wz_read(&b, dextra[dsym], &dex) != 0) return -1;
                uint32_t dist = dbase[dsym] + dex;
                if (dist == 0u || dist > op) return -1;
                if (op + clen > out_cap) return -2;
                for (uint32_t k = 0; k < clen; k++) {
                    out[op] = out[op - dist];
                    op++;
                }
            }
        }
    }
    *out_len = op;
    return 0;
}

/* ============================================================================
 * 2. Full RFC 7932 Brotli Decompressor (bounded <= 16 MiB, thread-safe)
 * ============================================================================ */

static pthread_once_t g_br_dict_once = PTHREAD_ONCE_INIT;
static uint8_t *g_br_dict_raw = NULL;

static void br_init_dict_once(void) {
    uint8_t *buf = (uint8_t *)malloc(MW_BR_DICT_RAW_LEN);
    if (!buf) return;
    size_t got = 0;
    if (mw_zlib_inflate(MW_BR_DICT_ZLIB, MW_BR_DICT_ZLIB_LEN, buf, MW_BR_DICT_RAW_LEN, &got) == 0 &&
        got == MW_BR_DICT_RAW_LEN) {
        g_br_dict_raw = buf;
    } else {
        free(buf);
    }
}

static const uint8_t *br_get_static_dict(void) {
    pthread_once(&g_br_dict_once, br_init_dict_once);
    return g_br_dict_raw;
}

typedef struct {
    const uint8_t *src;
    size_t         len;
    size_t         pos;
    uint64_t       buf;
    int            cnt;
} BrBits;

static void br_refill(BrBits *b) {
    while (b->cnt <= 56 && b->pos < b->len) {
        b->buf |= (uint64_t)b->src[b->pos++] << b->cnt;
        b->cnt += 8;
    }
}

static int br_read(BrBits *b, int n, uint32_t *out) {
    if (n == 0) { *out = 0u; return 0; }
    br_refill(b);
    if (b->cnt < n) return -1;
    *out = (uint32_t)(b->buf & (((uint64_t)1u << n) - 1u));
    b->buf >>= n;
    b->cnt -= n;
    return 0;
}

static void br_drop(BrBits *b, int n) {
    b->buf >>= n;
    b->cnt -= n;
}

static int br_align_byte(BrBits *b) {
    int rem = b->cnt & 7;
    if (rem > 0) {
        uint32_t pad = 0;
        if (br_read(b, rem, &pad) != 0 || pad != 0u) return -1;
    }
    return 0;
}

/* Canonical prefix code (up to 15 bits, up to 704 symbols).
 * Fast 9-bit lookup table + linear slow path for 10..15 bit codes. */
#define BR_FAST_BITS 9
#define BR_FAST_SIZE (1u << BR_FAST_BITS)
#define BR_FAST_MASK (BR_FAST_SIZE - 1u)

typedef struct {
    uint16_t fast_sym[BR_FAST_SIZE];
    uint8_t  fast_len[BR_FAST_SIZE];
    uint16_t *syms;
    uint16_t first_code[16];
    uint16_t first_sym[16];
    int32_t  max_code[16];
    int      max_bits;
    int      single_sym; /* >= 0 if 1-symbol tree (0 bits consumed) */
} BrHuff;

static void br_huff_free(BrHuff *h) {
    free(h->syms);
    h->syms = NULL;
}

static uint16_t br_bitrev(uint16_t v, int bits) {
    uint16_t r = 0u;
    for (int i = 0; i < bits; i++) {
        r = (uint16_t)((r << 1) | (v & 1u));
        v >>= 1;
    }
    return r;
}

static int br_huff_build(BrHuff *h, const uint8_t *lens, int nsym) {
    memset(h, 0, sizeof(*h));
    h->single_sym = -1;
    int counts[16];
    memset(counts, 0, sizeof(counts));
    int nonzero = 0, last_nz = 0, max_b = 0;
    for (int i = 0; i < nsym; i++) {
        if (lens[i] > 15) return -1;
        if (lens[i] > 0) {
            counts[lens[i]]++;
            nonzero++;
            last_nz = i;
            if (lens[i] > max_b) max_b = lens[i];
        }
    }
    if (nonzero == 0) return -1;
    if (nonzero == 1) {
        h->single_sym = last_nz;
        return 0;
    }
    /* Check Kraft inequality */
    int space = 1 << 15;
    for (int bits = 1; bits <= 15; bits++) {
        space -= counts[bits] << (15 - bits);
        if (space < 0) return -1;
    }
    if (space != 0) return -1;

    h->syms = (uint16_t *)malloc((size_t)nonzero * sizeof(uint16_t));
    if (!h->syms) return -1;
    h->max_bits = max_b;

    int code = 0;
    uint16_t off[16];
    int total = 0;
    for (int bits = 1; bits <= 15; bits++) {
        code <<= 1;
        h->first_code[bits] = (uint16_t)code;
        h->first_sym[bits] = (uint16_t)total;
        off[bits] = (uint16_t)total;
        h->max_code[bits] = (counts[bits] > 0) ? (code + counts[bits] - 1) : -1;
        code += counts[bits];
        total += counts[bits];
    }
    for (int i = 0; i < nsym; i++) {
        int l = lens[i];
        if (l > 0) {
            uint16_t pos = off[l]++;
            h->syms[pos] = (uint16_t)i;
            if (l <= BR_FAST_BITS) {
                uint16_t c = (uint16_t)(h->first_code[l] + (pos - h->first_sym[l]));
                uint16_t rev = br_bitrev(c, l);
                uint32_t step = 1u << l;
                for (uint32_t idx = rev; idx < BR_FAST_SIZE; idx += step) {
                    h->fast_sym[idx] = (uint16_t)i;
                    h->fast_len[idx] = (uint8_t)l;
                }
            }
        }
    }
    return 0;
}

static int br_huff_dec(BrBits *b, const BrHuff *h, uint16_t *out) {
    if (h->single_sym >= 0) {
        *out = (uint16_t)h->single_sym;
        return 0;
    }
    br_refill(b);
    uint32_t p = (uint32_t)(b->buf & BR_FAST_MASK);
    uint8_t fl = h->fast_len[p];
    if (fl > 0) {
        if (b->cnt < fl) return -1;
        *out = h->fast_sym[p];
        br_drop(b, fl);
        return 0;
    }
    int code = 0;
    for (int bits = 1; bits <= h->max_bits; bits++) {
        uint32_t bit = 0;
        if (br_read(b, 1, &bit) != 0) return -1;
        code = (code << 1) | (int)bit;
        if (h->max_code[bits] >= 0 && code <= h->max_code[bits]) {
            *out = h->syms[h->first_sym[bits] + (code - h->first_code[bits])];
            return 0;
        }
    }
    return -1;
}

static int br_ceil_log2(int n) {
    int bits = 0;
    int v = n - 1;
    while (v > 0) { bits++; v >>= 1; }
    return bits;
}

/* RFC 7932 Section 3.4 & 3.5: read simple or complex prefix code */
static int br_read_prefix_code(BrBits *b, int alphabet_size, BrHuff *h) {
    memset(h, 0, sizeof(*h));
    h->single_sym = -1;
    uint32_t hskip = 0;
    if (br_read(b, 2, &hskip) != 0) return -1;
    if (hskip == 1u) {
        /* Simple prefix code */
        uint32_t nsym_m1 = 0;
        if (br_read(b, 2, &nsym_m1) != 0) return -1;
        int nsym = (int)nsym_m1 + 1;
        int sym_bits = br_ceil_log2(alphabet_size);
        uint32_t syms[4] = {0, 0, 0, 0};
        for (int i = 0; i < nsym; i++) {
            if (br_read(b, sym_bits, &syms[i]) != 0) return -1;
            if ((int)syms[i] >= alphabet_size) return -1;
            for (int j = 0; j < i; j++) {
                if (syms[j] == syms[i]) return -1;
            }
        }
        uint8_t *lens = (uint8_t *)calloc((size_t)alphabet_size, 1);
        if (!lens) return -1;
        if (nsym == 1) {
            h->single_sym = (int)syms[0];
            free(lens);
            return 0;
        } else if (nsym == 2) {
            lens[syms[0]] = 1;
            lens[syms[1]] = 1;
        } else if (nsym == 3) {
            lens[syms[0]] = 1;
            lens[syms[1]] = 2;
            lens[syms[2]] = 2;
        } else {
            uint32_t tree_sel = 0;
            if (br_read(b, 1, &tree_sel) != 0) { free(lens); return -1; }
            if (tree_sel == 0u) {
                lens[syms[0]] = 2; lens[syms[1]] = 2;
                lens[syms[2]] = 2; lens[syms[3]] = 2;
            } else {
                lens[syms[0]] = 1; lens[syms[1]] = 2;
                lens[syms[2]] = 3; lens[syms[3]] = 3;
            }
        }
        int rc = br_huff_build(h, lens, alphabet_size);
        free(lens);
        return rc;
    }

    /* Complex prefix code (hskip == 0, 2, or 3) */
    static const uint8_t cl_ord[18] = {
        1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15
    };
    /* Fixed Huffman code for code-length code lengths (RFC 7932 Section 3.5):
     * 0: 00 (2b), 4: 01 (2b), 3: 10 (2b), 2: 011 (3b), 1: 111 (3b), 5: 1111 (4b) -> wait LSB-first:
     * RFC 7932 table:
     *   0 -> 00 (len 2)
     *   1 -> 0111 (len 4)
     *   2 -> 011 (len 3)
     *   3 -> 10 (len 2)
     *   4 -> 01 (len 2)
     *   5 -> 1111 (len 4)
     * Let's verify Kraft: 3*(1/4) + 1*(1/8) + 2*(1/16) = 12/16 + 2/16 + 2/16 = 16/16 = 1!
     * And LSB-first 4-bit lookup table! */
    static const uint8_t cl_fixed_val[16] = {
        0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5
    };
    static const uint8_t cl_fixed_len[16] = {
        2, 2, 2, 3, 2, 2, 2, 4, 2, 2, 2, 3, 2, 2, 2, 4
    };

    uint8_t cl_lens[18];
    memset(cl_lens, 0, sizeof(cl_lens));
    int cl_space = 32;
    int cl_nz = 0;
    for (int i = (int)hskip; i < 18 && cl_space > 0; i++) {
        br_refill(b);
        uint32_t pk = (uint32_t)(b->buf & 15u);
        uint8_t bits = cl_fixed_len[pk];
        if (b->cnt < bits) return -1;
        br_drop(b, bits);
        uint8_t v = cl_fixed_val[pk];
        cl_lens[cl_ord[i]] = v;
        if (v != 0) {
            cl_space -= (32 >> v);
            cl_nz++;
        }
    }
    if (cl_nz != 1 && cl_space != 0) return -1;

    BrHuff cl_h;
    if (br_huff_build(&cl_h, cl_lens, 18) != 0) return -1;

    uint8_t *lens = (uint8_t *)calloc((size_t)alphabet_size, 1);
    if (!lens) { br_huff_free(&cl_h); return -1; }

    int sym = 0;
    int prev_len = 8;
    int rep = 0;
    int rep_len = 0;
    int space = 32768;

    while (sym < alphabet_size && space > 0) {
        uint16_t code_sym = 0;
        if (br_huff_dec(b, &cl_h, &code_sym) != 0) {
            br_huff_free(&cl_h); free(lens); return -1;
        }
        if (code_sym < 16u) {
            rep = 0;
            lens[sym++] = (uint8_t)code_sym;
            if (code_sym != 0u) {
                prev_len = (int)code_sym;
                space -= (32768 >> code_sym);
            }
        } else {
            int extra_bits = (code_sym == 16u) ? 2 : 3;
            uint32_t ex = 0;
            if (br_read(b, extra_bits, &ex) != 0) {
                br_huff_free(&cl_h); free(lens); return -1;
            }
            int new_len = (code_sym == 16u) ? prev_len : 0;
            if (rep_len != new_len) {
                rep = 0;
                rep_len = new_len;
            }
            int old_rep = rep;
            if (rep > 0) rep = (rep - 2) << extra_bits;
            rep += (int)ex + 3;
            int delta = rep - old_rep;
            if (sym + delta > alphabet_size) {
                br_huff_free(&cl_h); free(lens); return -1;
            }
            for (int r = 0; r < delta; r++) lens[sym++] = (uint8_t)new_len;
            if (new_len != 0) space -= delta * (32768 >> new_len);
        }
    }
    br_huff_free(&cl_h);
    if (space != 0) { free(lens); return -1; }
    int rc = br_huff_build(h, lens, alphabet_size);
    free(lens);
    return rc;
}

/* RFC 7932 Section 9.2: variable-length 1..256 count encoding (NBLTYPES*, NTREES*) */
static int br_read_var_count(BrBits *b, uint32_t *out) {
    uint32_t bit = 0;
    if (br_read(b, 1, &bit) != 0) return -1;
    if (bit == 0u) { *out = 1u; return 0; }
    uint32_t nbits = 0;
    if (br_read(b, 3, &nbits) != 0) return -1;
    if (nbits == 0u) { *out = 2u; return 0; }
    uint32_t extra = 0;
    if (br_read(b, (int)nbits, &extra) != 0) return -1;
    *out = (1u << nbits) + extra + 1u;
    return 0;
}

/* RFC 7932 Section 6: block length decoder */
static int br_read_block_len(BrBits *b, const BrHuff *bl_h, uint32_t *out) {
    static const uint32_t base[26] = {
        1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113,
        145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625
    };
    static const uint8_t extra[26] = {
        2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24
    };
    uint16_t sym = 0;
    if (br_huff_dec(b, bl_h, &sym) != 0 || sym >= 26u) return -1;
    uint32_t ex = 0;
    if (br_read(b, extra[sym], &ex) != 0) return -1;
    *out = base[sym] + ex;
    return 0;
}

/* RFC 7932 Section 7.3: Context Map decoder (RLE + IMTF) */
static int br_read_context_map(BrBits *b, size_t map_sz, uint32_t *ntrees_out, uint8_t **map_out) {
    uint32_t ntrees = 0;
    if (br_read_var_count(b, &ntrees) != 0) return -1;
    *ntrees_out = ntrees;
    uint8_t *cmap = (uint8_t *)calloc(map_sz, 1);
    if (!cmap) return -1;
    if (ntrees < 2u) {
        *map_out = cmap;
        return 0;
    }
    uint32_t use_rle = 0;
    if (br_read(b, 1, &use_rle) != 0) { free(cmap); return -1; }
    uint32_t max_rle = 0;
    if (use_rle) {
        if (br_read(b, 4, &max_rle) != 0) { free(cmap); return -1; }
        max_rle += 1u;
    }
    BrHuff h;
    if (br_read_prefix_code(b, (int)(ntrees + max_rle), &h) != 0) {
        free(cmap); return -1;
    }
    size_t i = 0;
    while (i < map_sz) {
        uint16_t sym = 0;
        if (br_huff_dec(b, &h, &sym) != 0) { br_huff_free(&h); free(cmap); return -1; }
        if (sym == 0u) {
            cmap[i++] = 0u;
        } else if (sym <= max_rle) {
            uint32_t ex = 0;
            if (br_read(b, (int)sym, &ex) != 0) { br_huff_free(&h); free(cmap); return -1; }
            uint32_t run = (1u << sym) + ex;
            if (i + run > map_sz) { br_huff_free(&h); free(cmap); return -1; }
            for (uint32_t r = 0; r < run; r++) cmap[i++] = 0u;
        } else {
            cmap[i++] = (uint8_t)(sym - max_rle);
        }
    }
    br_huff_free(&h);
    uint32_t use_imtf = 0;
    if (br_read(b, 1, &use_imtf) != 0) { free(cmap); return -1; }
    if (use_imtf) {
        uint8_t mtf[256];
        for (int k = 0; k < 256; k++) mtf[k] = (uint8_t)k;
        for (size_t k = 0; k < map_sz; k++) {
            uint8_t idx = cmap[k];
            uint8_t val = mtf[idx];
            cmap[k] = val;
            if (idx > 0) {
                memmove(mtf + 1, mtf, idx);
                mtf[0] = val;
            }
        }
    }
    *map_out = cmap;
    return 0;
}

/* RFC 7932 Section 7.1: Literal Context Lookup Tables (LUT0, LUT1, LUT2) */
static uint8_t br_lit_context(uint8_t mode, uint8_t p1, uint8_t p2) {
    static const uint8_t lut0[256] = {
         0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0, 0, 4, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         8,12,16,12,12,20,12,16,24,28,12,12,32,12,36,12,
        44,44,44,44,44,44,44,44,44,44,32,32,24,40,28,12,
        12,48,52,52,52,48,52,52,52,48,52,52,52,52,52,48,
        52,52,52,52,52,48,52,52,52,52,52,24,12,28,12,12,
        12,56,60,60,60,56,60,60,60,56,60,60,60,60,60,56,
        60,60,60,60,60,56,60,60,60,60,60,24,12,28,12, 0,
         0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1,
         0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1,
         0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1,
         0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1,
         2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3,
         2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3,
         2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3,
         2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3
    };
    static const uint8_t lut1[256] = {
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1,
         1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1,
         1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
         3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2
    };
    static const uint8_t lut2[256] = {
         0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
         2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
         3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
         3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
         3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
         3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
         4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
         4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
         4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
         4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
         5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
         5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
         5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
         6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 7
    };
    if (mode == 0u) return p1 & 63u;
    if (mode == 1u) return (uint8_t)(p1 >> 2);
    if (mode == 2u) return (uint8_t)(lut0[p1] | lut1[p2]);
    return (uint8_t)((lut2[p1] << 3) | lut2[p2]);
}

/* RFC 7932 Appendix B: Static Dictionary Transforms (0..120) */
typedef struct {
    const char *prefix;
    uint8_t     op; /* 0=Identity, 1..9=OmitLast1..9, 10=UpperFirst, 11=UpperAll, 12..20=OmitFirst1..9 */
    const char *suffix;
} BrDictXform;

static const BrDictXform BR_XFORMS[121] = {
    {"",0,""}, {"",0," "}, {" ",0," "}, {"",12,""}, {"",10," "}, {"",0," the "}, {" ",0,""}, {"s ",0," "},
    {"",0," of "}, {"",10,""}, {"",0," and "}, {"",13,""}, {"",1,""}, {", ",0," "}, {"",0,", "}, {" ",10," "},
    {"",0," in "}, {"",0," to "}, {"e ",0," "}, {"",0,"\""}, {"",0,"."}, {"",0,"\">"}, {"",0,"\n"}, {"",3,""},
    {"",0,"]"}, {"",0," for "}, {"",14,""}, {"",2,""}, {"",0," a "}, {"",0," that "}, {" ",10,""}, {"",0,". "},
    {".",0,""}, {" ",0,", "}, {"",15,""}, {"",0," with "}, {"",0,"'"}, {"",0," from "}, {"",0," by "}, {"",16,""},
    {"",17,""}, {" the ",0,""}, {"",4,""}, {"",0,". The "}, {"",11,""}, {"",0," on "}, {"",0," as "}, {"",0," is "},
    {"",7,""}, {"",1,"ing "}, {"",0,"\n\t"}, {"",0,":"}, {" ",0,". "}, {"",0,"ed "}, {"",20,""}, {"",18,""},
    {"",6,""}, {"",0,"("}, {"",10,", "}, {"",8,""}, {"",0," at "}, {"",0,"ly "}, {" the ",0," of "}, {"",5,""},
    {"",9,""}, {" ",10,", "}, {"",10,"\""}, {".",0,"("}, {"",11," "}, {"",10,"\">"}, {"",0,"=\""}, {" ",0,"."},
    {".com/",0,""}, {" the ",0," of the "}, {"",10,"'"}, {"",0,". This "}, {"",0,","}, {".",0," "}, {"",10,"("}, {"",10,"."},
    {"",0," not "}, {" ",0,"=\""}, {"",0,"er "}, {" ",11," "}, {"",0,"al "}, {" ",11,""}, {"",0,"='"}, {"",11,"\""},
    {"",10,". "}, {" ",0,"("}, {"",0,"ful "}, {" ",10,". "}, {"",0,"ive "}, {"",0,"less "}, {"",11,"'"}, {"",0,"est "},
    {" ",10,"."}, {"",11,"\">"}, {" ",0,"='"}, {"",10,","}, {"",0,"ize "}, {"",11,"."}, {"\xc2\xa0",0,""}, {" ",0,","},
    {"",10,"=\""}, {"",11,"=\""}, {"",0,"ous "}, {"",11,", "}, {"",10,"='"}, {" ",10,","}, {" ",11,"=\""}, {" ",11,", "},
    {"",11,","}, {"",11,"("}, {"",11,". "}, {" ",11,"."}, {"",11,"='"}, {" ",11,". "}, {" ",10,"=\""}, {" ",11,"='"},
    {" ",10,"='"}
};

static int br_upper_utf8(uint8_t *p, int len) {
    if (len <= 0) return 0;
    if (p[0] < 0x80u) {
        if (p[0] >= 'a' && p[0] <= 'z') p[0] = (uint8_t)(p[0] - 32);
        return 1;
    }
    if (p[0] < 0xE0u) {
        if (len >= 2) p[1] ^= 0x20u;
        return 2;
    }
    if (len >= 3) p[2] ^= 0x05u;
    return 3;
}

static int br_apply_dict(uint8_t *dst, size_t dst_cap, size_t *written, int word_len, uint32_t word_idx, uint32_t xform_id) {
    static const uint8_t ndbits[25] = {
        0,0,0,0, 10,10,11,11,10,10,10,10,10,9,9,8,7,7,8,7,7,6,6,5,5
    };
    static const uint32_t doffs[25] = {
        0, 0, 0, 0,
        0, 4096, 9216, 21504, 35840, 44032, 53248, 63488, 74752,
        87040, 93696, 100864, 104704, 106752, 108928, 113536,
        115968, 118528, 119872, 121280, 122016
    };
    if (word_len < 4 || word_len > 24 || xform_id >= 121u) return -1;
    uint32_t nwords = 1u << ndbits[word_len];
    if (word_idx >= nwords) return -1;
    const uint8_t *dict = br_get_static_dict();
    if (!dict) return -1;
    const uint8_t *w = dict + doffs[word_len] + word_idx * (uint32_t)word_len;
    const BrDictXform *xf = &BR_XFORMS[xform_id];

    int skip_front = 0, omit_back = 0;
    if (xf->op >= 1u && xf->op <= 9u) omit_back = (int)xf->op;
    else if (xf->op >= 12u && xf->op <= 20u) skip_front = (int)(xf->op - 11u);

    int body_len = word_len - skip_front - omit_back;
    if (body_len < 0) body_len = 0;
    size_t plen = strlen(xf->prefix);
    size_t slen = strlen(xf->suffix);
    size_t total = plen + (size_t)body_len + slen;
    if (total > dst_cap) return -2;

    size_t p = 0;
    if (plen) { memcpy(dst + p, xf->prefix, plen); p += plen; }
    if (body_len > 0) {
        memcpy(dst + p, w + skip_front, (size_t)body_len);
        if (xf->op == 10u) {
            br_upper_utf8(dst + p, body_len);
        } else if (xf->op == 11u) {
            int pos = 0;
            while (pos < body_len) pos += br_upper_utf8(dst + p + pos, body_len - pos);
        }
        p += (size_t)body_len;
    }
    if (slen) { memcpy(dst + p, xf->suffix, slen); p += slen; }
    *written = p;
    return 0;
}

typedef struct {
    uint32_t ntypes;
    uint32_t cur_type;
    uint32_t prev_type;
    uint32_t rem;
    BrHuff   type_h;
    BrHuff   len_h;
} BrBlockState;

static int br_block_switch(BrBits *b, BrBlockState *bs) {
    uint16_t sym = 0;
    if (br_huff_dec(b, &bs->type_h, &sym) != 0) return -1;
    uint32_t next_t = 0;
    if (sym == 0u) next_t = bs->prev_type;
    else if (sym == 1u) next_t = (bs->cur_type + 1u) % bs->ntypes;
    else next_t = (uint32_t)(sym - 2u);
    if (next_t >= bs->ntypes) return -1;
    bs->prev_type = bs->cur_type;
    bs->cur_type = next_t;
    return br_read_block_len(b, &bs->len_h, &bs->rem);
}

static int mw_brotli_decompress(const uint8_t *in, size_t in_len, uint8_t *out, size_t out_cap, size_t *out_len) {
    static const uint32_t ins_base[24] = {
        0,1,2,3,4,5,6,8, 10,14,18,26,34,50,66,98, 130,194,322,578,1090,2114,6210,22594
    };
    static const uint8_t ins_extra[24] = {
        0,0,0,0,0,0,1,1, 2,2,3,3,4,4,5,5, 6,7,8,9,10,12,14,24
    };
    static const uint32_t cpy_base[24] = {
        2,3,4,5,6,7,8,9, 10,12,14,18,22,30,38,54, 70,102,134,198,326,582,1094,2118
    };
    static const uint8_t cpy_extra[24] = {
        0,0,0,0,0,0,0,0, 1,1,2,2,3,3,4,4, 5,5,6,7,8,9,10,24
    };
    static const uint8_t iac_ins_off[11] = { 0,0,0,0,8,8,0,16,8,16,16 };
    static const uint8_t iac_cpy_off[11] = { 0,8,0,8,0,8,16,0,16,8,16 };
    static const uint8_t ndbits[25] = {
        0,0,0,0, 10,10,11,11,10,10,10,10,10,9,9,8,7,7,8,7,7,6,6,5,5
    };

    BrBits b = { in, in_len, 0, 0, 0 };
    /* 1. Decode WBITS (RFC 7932 Section 9.1) */
    uint32_t wbits = 16u;
    uint32_t bit = 0;
    if (br_read(&b, 1, &bit) != 0) return -1;
    if (bit != 0u) {
        uint32_t v = 0;
        if (br_read(&b, 3, &v) != 0) return -1;
        if (v != 0u) {
            wbits = 17u + v;
        } else {
            uint32_t v2 = 0;
            if (br_read(&b, 3, &v2) != 0) return -1;
            if (v2 == 0u) wbits = 17u;
            else if (v2 == 1u) return -1; /* reserved */
            else wbits = 8u + v2; /* 2..7 -> 10..15 */
        }
    }
    size_t max_win = ((size_t)1u << wbits) - 16u;

    uint32_t dist_ring[4] = { 16u, 15u, 11u, 4u };
    int ring_idx = 0;
    size_t op = 0;
    uint32_t is_last = 0;

    while (!is_last) {
        if (br_read(&b, 1, &is_last) != 0) return -1;
        if (is_last) {
            uint32_t is_empty = 0;
            if (br_read(&b, 1, &is_empty) != 0) return -1;
            if (is_empty) break;
        }
        uint32_t mnib_code = 0;
        if (br_read(&b, 2, &mnib_code) != 0) return -1;
        if (mnib_code == 3u) {
            /* Metadata block: skip */
            uint32_t res = 0, mskip = 0;
            if (br_read(&b, 1, &res) != 0 || res != 0u) return -1;
            if (br_read(&b, 2, &mskip) != 0) return -1;
            uint32_t mlen = 0;
            if (mskip > 0u) {
                if (br_read(&b, (int)(mskip * 8u), &mlen) != 0) return -1;
                mlen += 1u;
            }
            if (br_align_byte(&b) != 0) return -1;
            for (uint32_t k = 0; k < mlen; k++) {
                uint32_t dummy = 0;
                if (br_read(&b, 8, &dummy) != 0) return -1;
            }
            continue;
        }
        int mnib = (int)mnib_code + 4;
        uint32_t mlen = 0;
        if (br_read(&b, mnib * 4, &mlen) != 0) return -1;
        mlen += 1u;

        uint32_t is_uncomp = 0;
        if (!is_last) {
            if (br_read(&b, 1, &is_uncomp) != 0) return -1;
        }
        if (is_uncomp) {
            if (br_align_byte(&b) != 0) return -1;
            if (op + mlen > out_cap) return -2;
            for (uint32_t k = 0; k < mlen; k++) {
                uint32_t v = 0;
                if (br_read(&b, 8, &v) != 0) return -1;
                out[op++] = (uint8_t)v;
            }
            continue;
        }

        if (op + mlen > out_cap) return -2;

        BrBlockState bs_l, bs_i, bs_d;
        memset(&bs_l, 0, sizeof(bs_l));
        memset(&bs_i, 0, sizeof(bs_i));
        memset(&bs_d, 0, sizeof(bs_d));
        bs_l.prev_type = 1u; bs_i.prev_type = 1u; bs_d.prev_type = 1u;
        bs_l.rem = 1u << 28; bs_i.rem = 1u << 28; bs_d.rem = 1u << 28;

        BrBlockState *bss[3] = { &bs_l, &bs_i, &bs_d };
        int rc = 0;
        for (int bi = 0; bi < 3; bi++) {
            if (br_read_var_count(&b, &bss[bi]->ntypes) != 0) { rc = -1; break; }
            if (bss[bi]->ntypes >= 2u) {
                if (br_read_prefix_code(&b, (int)(bss[bi]->ntypes + 2u), &bss[bi]->type_h) != 0 ||
                    br_read_prefix_code(&b, 26, &bss[bi]->len_h) != 0 ||
                    br_read_block_len(&b, &bss[bi]->len_h, &bss[bi]->rem) != 0) {
                    rc = -1; break;
                }
            }
        }
        uint32_t npostfix = 0, ndirect_raw = 0;
        uint8_t *lit_modes = NULL;
        uint8_t *lit_cmap = NULL;
        uint8_t *dist_cmap = NULL;
        BrHuff *lit_trees = NULL;
        BrHuff *iac_trees = NULL;
        BrHuff *dist_trees = NULL;
        uint32_t ntrees_l = 0, ntrees_d = 0;

        if (rc == 0) {
            if (br_read(&b, 2, &npostfix) != 0 || br_read(&b, 4, &ndirect_raw) != 0) rc = -1;
        }
        uint32_t ndirect = ndirect_raw << npostfix;
        if (rc == 0) {
            lit_modes = (uint8_t *)malloc(bs_l.ntypes);
            if (!lit_modes) rc = -1;
            else {
                for (uint32_t t = 0; t < bs_l.ntypes; t++) {
                    uint32_t m = 0;
                    if (br_read(&b, 2, &m) != 0) { rc = -1; break; }
                    lit_modes[t] = (uint8_t)m;
                }
            }
        }
        if (rc == 0) rc = br_read_context_map(&b, (size_t)bs_l.ntypes * 64u, &ntrees_l, &lit_cmap);
        if (rc == 0) rc = br_read_context_map(&b, (size_t)bs_d.ntypes * 4u, &ntrees_d, &dist_cmap);

        if (rc == 0) {
            lit_trees = (BrHuff *)calloc(ntrees_l, sizeof(BrHuff));
            iac_trees = (BrHuff *)calloc(bs_i.ntypes, sizeof(BrHuff));
            dist_trees = (BrHuff *)calloc(ntrees_d, sizeof(BrHuff));
            if (!lit_trees || !iac_trees || !dist_trees) rc = -1;
        }
        if (rc == 0) {
            for (uint32_t t = 0; t < ntrees_l; t++) {
                if (br_read_prefix_code(&b, 256, &lit_trees[t]) != 0) { rc = -1; break; }
            }
        }
        if (rc == 0) {
            for (uint32_t t = 0; t < bs_i.ntypes; t++) {
                if (br_read_prefix_code(&b, 704, &iac_trees[t]) != 0) { rc = -1; break; }
            }
        }
        int dist_alpha = (int)(16u + ndirect + (48u << npostfix));
        if (rc == 0) {
            for (uint32_t t = 0; t < ntrees_d; t++) {
                if (br_read_prefix_code(&b, dist_alpha, &dist_trees[t]) != 0) { rc = -1; break; }
            }
        }

        size_t mb_end = op + mlen;
        while (rc == 0 && op < mb_end) {
            if (bs_i.rem == 0u) {
                if (br_block_switch(&b, &bs_i) != 0) { rc = -1; break; }
            }
            bs_i.rem--;
            uint16_t iac = 0;
            if (br_huff_dec(&b, &iac_trees[bs_i.cur_type], &iac) != 0 || iac >= 704u) {
                rc = -1; break;
            }
            int row = (int)(iac >> 6);
            int ins_code = (int)iac_ins_off[row] + (int)((iac >> 3) & 7u);
            int cpy_code = (int)iac_cpy_off[row] + (int)(iac & 7u);
            int dist_is_0 = (iac < 128u);

            uint32_t iex = 0, cex = 0;
            if (br_read(&b, ins_extra[ins_code], &iex) != 0 ||
                br_read(&b, cpy_extra[cpy_code], &cex) != 0) {
                rc = -1; break;
            }
            uint32_t ins_len = ins_base[ins_code] + iex;
            uint32_t cpy_len = cpy_base[cpy_code] + cex;

            if (op + ins_len > mb_end) { rc = -1; break; }
            for (uint32_t k = 0; k < ins_len; k++) {
                if (bs_l.rem == 0u) {
                    if (br_block_switch(&b, &bs_l) != 0) { rc = -1; break; }
                }
                bs_l.rem--;
                uint8_t p1 = (op >= 1u) ? out[op - 1u] : 0u;
                uint8_t p2 = (op >= 2u) ? out[op - 2u] : 0u;
                uint8_t cid = br_lit_context(lit_modes[bs_l.cur_type], p1, p2);
                uint8_t tid = lit_cmap[(size_t)bs_l.cur_type * 64u + cid];
                uint16_t lit = 0;
                if (br_huff_dec(&b, &lit_trees[tid], &lit) != 0) { rc = -1; break; }
                out[op++] = (uint8_t)lit;
            }
            if (rc != 0 || op >= mb_end) break;

            uint32_t distance = 0;
            int push_ring = 1;
            if (dist_is_0) {
                distance = dist_ring[(ring_idx + 3) & 3];
                push_ring = 0;
            } else {
                if (bs_d.rem == 0u) {
                    if (br_block_switch(&b, &bs_d) != 0) { rc = -1; break; }
                }
                bs_d.rem--;
                uint32_t dctx = (cpy_len < 5u) ? (cpy_len - 2u) : 3u;
                uint8_t dtid = dist_cmap[(size_t)bs_d.cur_type * 4u + dctx];
                uint16_t dcode = 0;
                if (br_huff_dec(&b, &dist_trees[dtid], &dcode) != 0) { rc = -1; break; }
                if (dcode < 16u) {
                    static const int8_t d_ring_off[16] = {
                        -1, -2, -3, -4, -1, -1, -1, -1, -1, -1, -2, -2, -2, -2, -2, -2
                    };
                    static const int8_t d_delta[16] = {
                        0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3
                    };
                    int32_t base_d = (int32_t)dist_ring[(ring_idx + 4 + d_ring_off[dcode]) & 3];
                    int32_t d_signed = base_d + d_delta[dcode];
                    if (d_signed <= 0) { rc = -1; break; }
                    distance = (uint32_t)d_signed;
                    if (dcode == 0u) push_ring = 0;
                } else if (dcode < 16u + ndirect) {
                    distance = (uint32_t)(dcode - 15u);
                } else {
                    uint32_t adj = (uint32_t)dcode - 16u - ndirect;
                    uint32_t nbits = 1u + (adj >> (npostfix + 1u));
                    uint32_t hcode = adj >> npostfix;
                    uint32_t lcode = adj & ((1u << npostfix) - 1u);
                    uint32_t offset = ((2u + (hcode & 1u)) << nbits) - 4u;
                    uint32_t dex = 0;
                    if (br_read(&b, (int)nbits, &dex) != 0) { rc = -1; break; }
                    distance = ((offset + dex) << npostfix) + lcode + ndirect + 1u;
                }
            }

            size_t max_back = (op < max_win) ? op : max_win;
            if (distance <= max_back) {
                if (distance == 0u) { rc = -1; break; }
                if (push_ring) {
                    dist_ring[ring_idx & 3] = distance;
                    ring_idx = (ring_idx + 1) & 3;
                }
                if (op + cpy_len > mb_end) { rc = -1; break; }
                for (uint32_t k = 0; k < cpy_len; k++) {
                    out[op] = out[op - distance];
                    op++;
                }
            } else {
                if (cpy_len < 4u || cpy_len > 24u) { rc = -1; break; }
                uint32_t widx_full = (uint32_t)(distance - max_back - 1u);
                uint32_t nb = ndbits[cpy_len];
                uint32_t widx = widx_full & ((1u << nb) - 1u);
                uint32_t xf_id = widx_full >> nb;
                size_t wrote = 0;
                int drc = br_apply_dict(out + op, mb_end - op, &wrote, (int)cpy_len, widx, xf_id);
                if (drc != 0) { rc = drc; break; }
                op += wrote;
            }
        }

        br_huff_free(&bs_l.type_h); br_huff_free(&bs_l.len_h);
        br_huff_free(&bs_i.type_h); br_huff_free(&bs_i.len_h);
        br_huff_free(&bs_d.type_h); br_huff_free(&bs_d.len_h);
        if (lit_trees) { for (uint32_t t = 0; t < ntrees_l; t++) br_huff_free(&lit_trees[t]); free(lit_trees); }
        if (iac_trees) { for (uint32_t t = 0; t < bs_i.ntypes; t++) br_huff_free(&iac_trees[t]); free(iac_trees); }
        if (dist_trees) { for (uint32_t t = 0; t < ntrees_d; t++) br_huff_free(&dist_trees[t]); free(dist_trees); }
        free(lit_modes); free(lit_cmap); free(dist_cmap);
        if (rc != 0) return rc;
    }

    *out_len = op;
    return 0;
}

/* ============================================================================
 * 3. W3C WOFF2 & WOFF1 -> Valid SFNT TTF/OTF Reconstructor
 * ============================================================================ */

static const uint32_t WOFF2_KNOWN_TAGS[63] = {
    0x636D6170u, 0x68656164u, 0x68686561u, 0x686D7478u, 0x6D617870u, 0x6E616D65u, 0x4F532F32u, 0x706F7374u,
    0x63767420u, 0x6670676Du, 0x676C7966u, 0x6C6F6361u, 0x70726570u, 0x43464620u, 0x564F5247u, 0x45424454u,
    0x45424C43u, 0x67617370u, 0x68646D78u, 0x6B65726Eu, 0x4C545348u, 0x50434C54u, 0x56444D58u, 0x76686561u,
    0x766D7478u, 0x42415345u, 0x47444546u, 0x47504F53u, 0x47535542u, 0x45425343u, 0x4A535446u, 0x4D415448u,
    0x43424454u, 0x43424C43u, 0x434F4C52u, 0x4350414Cu, 0x53564720u, 0x73626978u, 0x61636E74u, 0x61766172u,
    0x62646174u, 0x626C6F63u, 0x62736C6Eu, 0x63766172u, 0x66647363u, 0x66656174u, 0x666D7478u, 0x66766172u,
    0x67766172u, 0x68737479u, 0x6A757374u, 0x6C636172u, 0x6D6F7274u, 0x6D6F7278u, 0x6F706264u, 0x70726F70u,
    0x7472616Bu, 0x5A617066u, 0x53696C66u, 0x476C6174u, 0x476C6F63u, 0x46656174u, 0x53696C6Cu
};

static int w2_read_u128(const uint8_t *b, size_t len, size_t *pos, uint32_t *out) {
    uint32_t acc = 0;
    for (int i = 0; i < 5; i++) {
        if (*pos >= len) return -1;
        uint8_t byte = b[(*pos)++];
        if (i == 0 && byte == 0x80u) return -1; /* leading zero forbidden by WOFF2 */
        if ((acc & 0xFE000000u) != 0u) return -1;
        acc = (acc << 7) | (uint32_t)(byte & 0x7Fu);
        if ((byte & 0x80u) == 0u) { *out = acc; return 0; }
    }
    return -1;
}

static int w2_read_255u16(const uint8_t *b, size_t len, size_t *pos, uint16_t *out) {
    if (*pos >= len) return -1;
    uint8_t code = b[(*pos)++];
    if (code == 253u) {
        if (*pos + 2 > len) return -1;
        *out = rd16(b + *pos); *pos += 2;
        return 0;
    } else if (code == 255u) {
        if (*pos >= len) return -1;
        *out = (uint16_t)(b[(*pos)++] + 253u);
        return 0;
    } else if (code == 254u) {
        if (*pos >= len) return -1;
        *out = (uint16_t)(b[(*pos)++] + 506u);
        return 0;
    }
    *out = (uint16_t)code;
    return 0;
}

typedef struct {
    uint8_t *data;
    size_t   len;
    size_t   cap;
} WVec;

static int wv_grow(WVec *v, size_t add, size_t max_cap) {
    if (add > max_cap || v->len > max_cap - add) return -2;
    size_t need = v->len + add;
    if (need <= v->cap) return 0;
    size_t nc = v->cap ? v->cap * 2u : 256u;
    while (nc < need) nc *= 2u;
    if (nc > max_cap) nc = max_cap;
    uint8_t *nd = (uint8_t *)realloc(v->data, nc);
    if (!nd) return -1;
    v->data = nd;
    v->cap = nc;
    return 0;
}
static int wv_push(WVec *v, uint8_t byte, size_t max_cap) {
    int rc = wv_grow(v, 1u, max_cap);
    if (rc != 0) return rc;
    v->data[v->len++] = byte;
    return 0;
}
static int wv_push16(WVec *v, uint16_t val, size_t max_cap) {
    int rc = wv_grow(v, 2u, max_cap);
    if (rc != 0) return rc;
    wr16(v->data + v->len, val);
    v->len += 2u;
    return 0;
}
static int wv_push32(WVec *v, uint32_t val, size_t max_cap) {
    int rc = wv_grow(v, 4u, max_cap);
    if (rc != 0) return rc;
    wr32(v->data + v->len, val);
    v->len += 4u;
    return 0;
}
static int wv_append(WVec *v, const uint8_t *p, size_t n, size_t max_cap) {
    if (n == 0) return 0;
    int rc = wv_grow(v, n, max_cap);
    if (rc != 0) return rc;
    memcpy(v->data + v->len, p, n);
    v->len += n;
    return 0;
}

/* W3C WOFF2 Section 5.2 Triplet Coordinate Decoder */
static int w2_decode_triplet(uint8_t flag_raw, const uint8_t *gstream, size_t glen, size_t *gpos, int32_t *dx_out, int32_t *dy_out) {
    uint8_t f = flag_raw & 0x7Fu;
    int32_t dx = 0, dy = 0;
    if (f < 10u) {
        if (*gpos >= glen) return -1;
        int32_t b0 = gstream[(*gpos)++];
        int32_t mag = ((int32_t)(f >> 1) << 8) + b0;
        dy = (f & 1u) ? mag : -mag;
    } else if (f < 20u) {
        if (*gpos >= glen) return -1;
        int32_t b0 = gstream[(*gpos)++];
        int32_t mag = ((int32_t)((f - 10u) >> 1) << 8) + b0;
        dx = (f & 1u) ? mag : -mag;
    } else if (f < 84u) {
        if (*gpos >= glen) return -1;
        uint8_t b0 = gstream[(*gpos)++];
        uint8_t v = (uint8_t)(f - 20u);
        int32_t mx = 1 + ((int32_t)(v >> 4) << 4) + (int32_t)(b0 >> 4);
        int32_t my = 1 + ((int32_t)((v >> 2) & 3u) << 4) + (int32_t)(b0 & 15u);
        dx = (v & 1u) ? mx : -mx;
        dy = (v & 2u) ? my : -my;
    } else if (f < 120u) {
        if (*gpos + 2 > glen) return -1;
        uint8_t b0 = gstream[(*gpos)++];
        uint8_t b1 = gstream[(*gpos)++];
        uint8_t v = (uint8_t)(f - 84u);
        int32_t q = v / 12u;
        int32_t r = (v % 12u) >> 2;
        int32_t mx = 1 + q * 256 + (int32_t)b0;
        int32_t my = 1 + r * 256 + (int32_t)b1;
        dx = (v & 1u) ? mx : -mx;
        dy = (v & 2u) ? my : -my;
    } else if (f < 124u) {
        if (*gpos + 3 > glen) return -1;
        uint8_t b0 = gstream[(*gpos)++];
        uint8_t b1 = gstream[(*gpos)++];
        uint8_t b2 = gstream[(*gpos)++];
        uint8_t v = (uint8_t)(f - 120u);
        int32_t mx = ((int32_t)b0 << 4) | (int32_t)(b1 >> 4);
        int32_t my = ((int32_t)(b1 & 15u) << 8) | (int32_t)b2;
        dx = (v & 1u) ? mx : -mx;
        dy = (v & 2u) ? my : -my;
    } else {
        if (*gpos + 4 > glen) return -1;
        int32_t mx = (int32_t)rd16(gstream + *gpos);
        int32_t my = (int32_t)rd16(gstream + *gpos + 2);
        *gpos += 4;
        uint8_t v = (uint8_t)(f - 124u);
        dx = (v & 1u) ? mx : -mx;
        dy = (v & 2u) ? my : -my;
    }
    *dx_out = dx;
    *dy_out = dy;
    return 0;
}

static int w2_reconstruct_glyf_loca(
    const uint8_t *src, size_t slen,
    uint8_t **glyf_out, size_t *glyf_len_out,
    uint8_t **loca_out, size_t *loca_len_out,
    int16_t **xmins_out, uint16_t *nglyphs_out, uint16_t *idx_fmt_out
) {
    if (slen < 36u) return -1;
    uint16_t opt_flags = rd16(src + 2);
    uint16_t nglyphs = rd16(src + 4);
    uint16_t idx_fmt = rd16(src + 6);
    if (idx_fmt > 1u) return -1;
    uint32_t s_ncont = rd32(src + 8);
    uint32_t s_npts  = rd32(src + 12);
    uint32_t s_flag  = rd32(src + 16);
    uint32_t s_glyph = rd32(src + 20);
    uint32_t s_comp  = rd32(src + 24);
    uint32_t s_bbox  = rd32(src + 28);
    uint32_t s_instr = rd32(src + 32);

    size_t off = 36u;
    if (s_ncont > slen - off) return -1;
    const uint8_t *p_ncont = src + off; off += s_ncont;
    if (s_npts > slen - off) return -1;
    const uint8_t *p_npts = src + off; off += s_npts;
    if (s_flag > slen - off) return -1;
    const uint8_t *p_flag = src + off; off += s_flag;
    if (s_glyph > slen - off) return -1;
    const uint8_t *p_glyph = src + off; off += s_glyph;
    if (s_comp > slen - off) return -1;
    const uint8_t *p_comp = src + off; off += s_comp;
    if (s_bbox > slen - off) return -1;
    const uint8_t *p_bbox = src + off; off += s_bbox;
    if (s_instr > slen - off) return -1;
    const uint8_t *p_instr = src + off; off += s_instr;
    const uint8_t *p_overlap = NULL;
    if (opt_flags & 1u) {
        size_t ob_len = ((size_t)nglyphs + 7u) / 8u;
        if (ob_len > slen - off) return -1;
        p_overlap = src + off;
    }

    size_t bmap_len = (((size_t)nglyphs + 31u) / 32u) * 4u;
    if (bmap_len > s_bbox) return -1;
    const uint8_t *bmap = p_bbox;
    size_t pos_bbox = bmap_len;
    size_t pos_ncont = 0, pos_npts = 0, pos_flag = 0, pos_glyph = 0, pos_comp = 0, pos_instr = 0;

    WVec glyf = {0};
    uint32_t *offs = (uint32_t *)calloc((size_t)nglyphs + 1u, sizeof(uint32_t));
    int16_t *xmins = (int16_t *)calloc((size_t)nglyphs + 1u, sizeof(int16_t));
    if (!offs || !xmins) { free(offs); free(xmins); return -1; }

    int rc = 0;
    for (uint32_t g = 0; g < nglyphs && rc == 0; g++) {
        offs[g] = (uint32_t)glyf.len;
        if (pos_ncont + 2u > s_ncont) { rc = -1; break; }
        int16_t nc = rdi16(p_ncont + pos_ncont);
        pos_ncont += 2u;
        int has_bbox = (bmap[g >> 3] & (0x80u >> (g & 7u))) != 0;

        if (nc == 0) {
            if (has_bbox) { rc = -1; break; }
            xmins[g] = 0;
            continue;
        }
        if (nc < 0) {
            /* Composite glyph */
            if (!has_bbox || pos_bbox + 8u > s_bbox) { rc = -1; break; }
            int16_t bx0 = rdi16(p_bbox + pos_bbox);
            xmins[g] = bx0;
            rc = wv_push16(&glyf, 0xFFFFu, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_append(&glyf, p_bbox + pos_bbox, 8u, MW_FONT_MAX_DECOMP);
            pos_bbox += 8u;
            int has_instr = 0;
            int more = 1;
            size_t comp_start = pos_comp;
            while (more && rc == 0) {
                if (pos_comp + 4u > s_comp) { rc = -1; break; }
                uint16_t fl = rd16(p_comp + pos_comp);
                pos_comp += 4u;
                size_t argsz = (fl & 1u) ? 4u : 2u;
                if (fl & 8u) argsz += 2u;
                else if (fl & 64u) argsz += 4u;
                else if (fl & 128u) argsz += 8u;
                if (pos_comp + argsz > s_comp) { rc = -1; break; }
                pos_comp += argsz;
                if (fl & 0x0100u) has_instr = 1;
                more = (fl & 32u) != 0;
            }
            if (rc == 0) rc = wv_append(&glyf, p_comp + comp_start, pos_comp - comp_start, MW_FONT_MAX_DECOMP);
            if (rc == 0 && has_instr) {
                uint16_t ilen = 0;
                if (w2_read_255u16(p_glyph, s_glyph, &pos_glyph, &ilen) != 0 || pos_instr + ilen > s_instr) {
                    rc = -1; break;
                }
                rc = wv_push16(&glyf, ilen, MW_FONT_MAX_DECOMP);
                if (rc == 0) rc = wv_append(&glyf, p_instr + pos_instr, ilen, MW_FONT_MAX_DECOMP);
                pos_instr += ilen;
            }
            while (rc == 0 && (glyf.len & 3u) != 0u) rc = wv_push(&glyf, 0u, MW_FONT_MAX_DECOMP);
            continue;
        }

        /* Simple glyph (nc > 0) */
        uint16_t *end_pts = (uint16_t *)malloc((size_t)nc * sizeof(uint16_t));
        if (!end_pts) { rc = -1; break; }
        uint32_t tot_pts = 0;
        for (int c = 0; c < nc; c++) {
            uint16_t pc = 0;
            if (w2_read_255u16(p_npts, s_npts, &pos_npts, &pc) != 0 || pc == 0u) { rc = -1; break; }
            tot_pts += pc;
            if (tot_pts > 65535u) { rc = -1; break; }
            end_pts[c] = (uint16_t)(tot_pts - 1u);
        }
        if (rc != 0 || pos_flag + tot_pts > s_flag) { free(end_pts); rc = -1; break; }

        int32_t *dxs = (int32_t *)malloc(tot_pts * sizeof(int32_t));
        int32_t *dys = (int32_t *)malloc(tot_pts * sizeof(int32_t));
        uint8_t *on_c = (uint8_t *)malloc(tot_pts);
        if (!dxs || !dys || !on_c) {
            free(end_pts); free(dxs); free(dys); free(on_c); rc = -1; break;
        }
        int32_t cx = 0, cy = 0, x0 = 0, y0 = 0, x1 = 0, y1 = 0;
        for (uint32_t p = 0; p < tot_pts; p++) {
            uint8_t fl = p_flag[pos_flag++];
            on_c[p] = (uint8_t)((fl & 0x80u) == 0u ? 1u : 0u);
            if (w2_decode_triplet(fl, p_glyph, s_glyph, &pos_glyph, &dxs[p], &dys[p]) != 0) {
                rc = -1; break;
            }
            cx += dxs[p]; cy += dys[p];
            if (p == 0) { x0 = x1 = cx; y0 = y1 = cy; }
            else {
                if (cx < x0) x0 = cx;
                if (cx > x1) x1 = cx;
                if (cy < y0) y0 = cy;
                if (cy > y1) y1 = cy;
            }
        }
        uint16_t ilen = 0;
        if (rc == 0) {
            if (w2_read_255u16(p_glyph, s_glyph, &pos_glyph, &ilen) != 0 || pos_instr + ilen > s_instr) {
                rc = -1;
            }
        }
        if (rc == 0 && has_bbox) {
            if (pos_bbox + 8u > s_bbox) { rc = -1; }
            else {
                x0 = rdi16(p_bbox + pos_bbox);
                y0 = rdi16(p_bbox + pos_bbox + 2);
                x1 = rdi16(p_bbox + pos_bbox + 4);
                y1 = rdi16(p_bbox + pos_bbox + 6);
                pos_bbox += 8u;
            }
        }
        if (rc == 0) {
            xmins[g] = (int16_t)x0;
            rc = wv_push16(&glyf, (uint16_t)nc, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_push16(&glyf, (uint16_t)(int16_t)x0, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_push16(&glyf, (uint16_t)(int16_t)y0, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_push16(&glyf, (uint16_t)(int16_t)x1, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_push16(&glyf, (uint16_t)(int16_t)y1, MW_FONT_MAX_DECOMP);
            for (int c = 0; c < nc && rc == 0; c++) rc = wv_push16(&glyf, end_pts[c], MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_push16(&glyf, ilen, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_append(&glyf, p_instr + pos_instr, ilen, MW_FONT_MAX_DECOMP);
            pos_instr += ilen;

            /* Encode TrueType simple glyph flags + X + Y */
            WVec xf = {0}, xb = {0}, yb = {0};
            for (uint32_t p = 0; p < tot_pts && rc == 0; p++) {
                uint8_t fl = on_c[p];
                if (p == 0 && p_overlap && (p_overlap[g >> 3] & (0x80u >> (g & 7u)))) fl |= 0x40u;
                int32_t dx = dxs[p], dy = dys[p];
                if (dx == 0) {
                    fl |= 16u;
                } else if (dx >= -255 && dx <= 255) {
                    fl |= 2u;
                    if (dx > 0) fl |= 16u;
                    rc = wv_push(&xb, (uint8_t)(dx > 0 ? dx : -dx), MW_FONT_MAX_DECOMP);
                } else {
                    rc = wv_push16(&xb, (uint16_t)(int16_t)dx, MW_FONT_MAX_DECOMP);
                }
                if (rc == 0) {
                    if (dy == 0) {
                        fl |= 32u;
                    } else if (dy >= -255 && dy <= 255) {
                        fl |= 4u;
                        if (dy > 0) fl |= 32u;
                        rc = wv_push(&yb, (uint8_t)(dy > 0 ? dy : -dy), MW_FONT_MAX_DECOMP);
                    } else {
                        rc = wv_push16(&yb, (uint16_t)(int16_t)dy, MW_FONT_MAX_DECOMP);
                    }
                }
                if (rc == 0) rc = wv_push(&xf, fl, MW_FONT_MAX_DECOMP);
            }
            if (rc == 0) rc = wv_append(&glyf, xf.data, xf.len, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_append(&glyf, xb.data, xb.len, MW_FONT_MAX_DECOMP);
            if (rc == 0) rc = wv_append(&glyf, yb.data, yb.len, MW_FONT_MAX_DECOMP);
            while (rc == 0 && (glyf.len & 3u) != 0u) rc = wv_push(&glyf, 0u, MW_FONT_MAX_DECOMP);
            free(xf.data); free(xb.data); free(yb.data);
        }
        free(end_pts); free(dxs); free(dys); free(on_c);
    }

    if (rc != 0) {
        free(glyf.data); free(offs); free(xmins);
        return rc;
    }
    offs[nglyphs] = (uint32_t)glyf.len;
    if (idx_fmt == 0u && glyf.len > 131070u) idx_fmt = 1u;

    size_t lsz = ((size_t)nglyphs + 1u) * (idx_fmt == 0u ? 2u : 4u);
    uint8_t *loca = (uint8_t *)malloc(lsz);
    if (!loca) { free(glyf.data); free(offs); free(xmins); return -1; }
    for (uint32_t g = 0; g <= nglyphs; g++) {
        if (idx_fmt == 0u) wr16(loca + g * 2u, (uint16_t)(offs[g] >> 1));
        else wr32(loca + g * 4u, offs[g]);
    }
    free(offs);
    *glyf_out = glyf.data;
    *glyf_len_out = glyf.len;
    *loca_out = loca;
    *loca_len_out = lsz;
    *xmins_out = xmins;
    *nglyphs_out = nglyphs;
    *idx_fmt_out = idx_fmt;
    return 0;
}

typedef struct {
    uint32_t tag;
    uint8_t *data;
    size_t   len;
    int      owned;
} SfntTbl;

static uint32_t sfnt_checksum(const uint8_t *p, size_t len) {
    uint32_t sum = 0;
    size_t i = 0;
    while (i + 4u <= len) { sum += rd32(p + i); i += 4u; }
    if (i < len) {
        uint32_t last = 0;
        for (size_t k = 0; k < len - i; k++) last |= (uint32_t)p[i + k] << (24u - k * 8u);
        sum += last;
    }
    return sum;
}

static uint8_t *assemble_sfnt(uint32_t flavor, SfntTbl *tbls, size_t ntbls, size_t *out_len) {
    if (ntbls == 0 || ntbls > 256u) return NULL;
    /* Insertion sort tables by tag ascending (required by OpenType spec) */
    for (size_t i = 1; i < ntbls; i++) {
        SfntTbl cur = tbls[i];
        size_t j = i;
        while (j > 0 && tbls[j - 1].tag > cur.tag) { tbls[j] = tbls[j - 1]; j--; }
        tbls[j] = cur;
    }
    size_t total = 12u + ntbls * 16u;
    for (size_t i = 0; i < ntbls; i++) {
        size_t padded = (tbls[i].len + 3u) & ~3u;
        if (padded > MW_FONT_MAX_DECOMP || total > MW_FONT_MAX_DECOMP - padded) return NULL;
        total += padded;
    }
    uint8_t *sfnt = (uint8_t *)calloc(total, 1);
    if (!sfnt) return NULL;
    uint16_t sr = 16u, es = 0u;
    while ((size_t)(sr * 2u) <= ntbls * 16u) { sr = (uint16_t)(sr * 2u); es++; }
    wr32(sfnt, flavor);
    wr16(sfnt + 4, (uint16_t)ntbls);
    wr16(sfnt + 6, sr);
    wr16(sfnt + 8, es);
    wr16(sfnt + 10, (uint16_t)(ntbls * 16u - sr));

    size_t cur_off = 12u + ntbls * 16u;
    size_t head_off = 0;
    for (size_t i = 0; i < ntbls; i++) {
        uint8_t *rec = sfnt + 12u + i * 16u;
        wr32(rec, tbls[i].tag);
        if (tbls[i].tag == 0x68656164u && tbls[i].len >= 12u) {
            head_off = cur_off;
            memcpy(sfnt + cur_off, tbls[i].data, tbls[i].len);
            wr32(sfnt + cur_off + 8u, 0u);
        } else if (tbls[i].len > 0) {
            memcpy(sfnt + cur_off, tbls[i].data, tbls[i].len);
        }
        uint32_t csum = sfnt_checksum(sfnt + cur_off, tbls[i].len);
        wr32(rec + 4, csum);
        wr32(rec + 8, (uint32_t)cur_off);
        wr32(rec + 12, (uint32_t)tbls[i].len);
        cur_off += (tbls[i].len + 3u) & ~3u;
    }
    if (head_off > 0) {
        uint32_t whole = sfnt_checksum(sfnt, total);
        wr32(sfnt + head_off + 8u, 0xB1B0AFBAu - whole);
    }
    *out_len = total;
    return sfnt;
}

static int decode_woff2_to_sfnt(const uint8_t *in, size_t in_len, uint8_t **out_buf, size_t *out_len) {
    if (in_len < 48u || rd32(in) != 0x774F4632u) return -1;
    if (in_len > MW_FONT_MAX_COMP) return -2;
    uint32_t flavor = rd32(in + 4);
    uint32_t total_len = rd32(in + 8);
    uint16_t ntables = rd16(in + 12);
    uint32_t total_sfnt = rd32(in + 16);
    uint32_t total_comp = rd32(in + 20);
    if (flavor == 0x74746366u) return -1; /* TTC WOFF2 collections not needed */
    if (ntables == 0u || ntables > 256u || total_len > in_len) return -1;
    if (total_sfnt == 0u || total_sfnt > MW_FONT_MAX_DECOMP) return -2;

    typedef struct {
        uint32_t tag;
        uint8_t  tver;
        uint32_t orig_len;
        uint32_t xform_len;
        int      is_xform;
    } W2Entry;

    W2Entry entries[256];
    size_t pos = 48u;
    size_t sum_uncomp = 0;
    for (uint16_t i = 0; i < ntables; i++) {
        if (pos >= in_len) return -1;
        uint8_t fl = in[pos++];
        uint8_t tidx = fl & 0x3Fu;
        uint8_t tver = (uint8_t)((fl >> 6) & 3u);
        uint32_t tag = 0;
        if (tidx == 63u) {
            if (pos + 4u > in_len) return -1;
            tag = rd32(in + pos); pos += 4u;
        } else {
            tag = WOFF2_KNOWN_TAGS[tidx];
        }
        uint32_t orig_l = 0, xform_l = 0;
        if (w2_read_u128(in, in_len, &pos, &orig_l) != 0) return -1;
        if (orig_l > MW_FONT_MAX_DECOMP) return -2;
        int is_gl = (tag == 0x676C7966u || tag == 0x6C6F6361u);
        int is_xf = is_gl ? (tver != 3u) : (tver != 0u);
        if (is_xf) {
            if (w2_read_u128(in, in_len, &pos, &xform_l) != 0) return -1;
            if (xform_l > MW_FONT_MAX_DECOMP) return -2;
        } else {
            xform_l = orig_l;
        }
        if (xform_l > MW_FONT_MAX_DECOMP - sum_uncomp) return -2;
        sum_uncomp += xform_l;
        entries[i].tag = tag;
        entries[i].tver = tver;
        entries[i].orig_len = orig_l;
        entries[i].xform_len = xform_l;
        entries[i].is_xform = is_xf;
    }
    if (total_comp == 0u || pos + total_comp > in_len || sum_uncomp == 0u || sum_uncomp > MW_FONT_MAX_DECOMP) {
        return (sum_uncomp > MW_FONT_MAX_DECOMP) ? -2 : -1;
    }

    uint8_t *raw = (uint8_t *)malloc(sum_uncomp);
    if (!raw) return -1;
    size_t got = 0;
    int brc = mw_brotli_decompress(in + pos, total_comp, raw, sum_uncomp, &got);
    if (brc != 0 || got != sum_uncomp) {
        free(raw);
        return (brc == -2) ? -2 : -1;
    }

    /* Slice streams and reconstruct transformed glyf/loca/hmtx */
    SfntTbl tbls[256];
    memset(tbls, 0, sizeof(tbls));
    size_t rpos = 0;
    int glyf_idx = -1, loca_idx = -1, hmtx_idx = -1, head_idx = -1, hhea_idx = -1, maxp_idx = -1;
    for (uint16_t i = 0; i < ntables; i++) {
        tbls[i].tag = entries[i].tag;
        tbls[i].data = raw + rpos;
        tbls[i].len = entries[i].xform_len;
        tbls[i].owned = 0;
        rpos += entries[i].xform_len;
        if (entries[i].tag == 0x676C7966u) glyf_idx = i;
        else if (entries[i].tag == 0x6C6F6361u) loca_idx = i;
        else if (entries[i].tag == 0x686D7478u) hmtx_idx = i;
        else if (entries[i].tag == 0x68656164u) head_idx = i;
        else if (entries[i].tag == 0x68686561u) hhea_idx = i;
        else if (entries[i].tag == 0x6D617870u) maxp_idx = i;
    }

    int16_t *xmins = NULL;
    uint16_t nglyphs = 0, idx_fmt = 0;
    int rc = 0;
    if (glyf_idx >= 0 && entries[glyf_idx].is_xform && entries[glyf_idx].tver == 0u) {
        if (loca_idx < 0 || !entries[loca_idx].is_xform) { rc = -1; }
        else {
            uint8_t *gdata = NULL, *ldata = NULL;
            size_t glen = 0, llen = 0;
            rc = w2_reconstruct_glyf_loca(tbls[glyf_idx].data, tbls[glyf_idx].len,
                                          &gdata, &glen, &ldata, &llen, &xmins, &nglyphs, &idx_fmt);
            if (rc == 0) {
                tbls[glyf_idx].data = gdata; tbls[glyf_idx].len = glen; tbls[glyf_idx].owned = 1;
                tbls[loca_idx].data = ldata; tbls[loca_idx].len = llen; tbls[loca_idx].owned = 1;
                if (head_idx >= 0 && tbls[head_idx].len >= 54u) {
                    uint8_t *hc = (uint8_t *)malloc(tbls[head_idx].len);
                    if (!hc) rc = -1;
                    else {
                        memcpy(hc, tbls[head_idx].data, tbls[head_idx].len);
                        wr16(hc + 50u, idx_fmt);
                        tbls[head_idx].data = hc; tbls[head_idx].owned = 1;
                    }
                }
            }
        }
    }

    if (rc == 0 && hmtx_idx >= 0 && entries[hmtx_idx].is_xform && entries[hmtx_idx].tver == 1u) {
        if (!xmins || hhea_idx < 0 || tbls[hhea_idx].len < 36u || maxp_idx < 0 || tbls[maxp_idx].len < 6u) {
            rc = -1;
        } else {
            uint16_t nhm = rd16(tbls[hhea_idx].data + 34u);
            uint16_t ng = rd16(tbls[maxp_idx].data + 4u);
            const uint8_t *hs = tbls[hmtx_idx].data;
            size_t hlen = tbls[hmtx_idx].len;
            if (nhm == 0u || nhm > ng || ng != nglyphs || hlen < 1u) {
                rc = -1;
            } else {
                uint8_t hfl = hs[0];
                int omit_prop = (hfl & 1u) != 0u;
                int omit_mono = (hfl & 2u) != 0u;
                size_t hp = 1u;
                size_t out_hsz = (size_t)nhm * 4u + (size_t)(ng - nhm) * 2u;
                uint8_t *hbuf = (uint8_t *)malloc(out_hsz);
                if (!hbuf) { rc = -1; }
                else {
                    if (hp + (size_t)nhm * 2u > hlen) { rc = -1; }
                    else {
                        const uint8_t *advs = hs + hp; hp += (size_t)nhm * 2u;
                        const uint8_t *plsbs = NULL, *mlsbs = NULL;
                        if (!omit_prop) {
                            if (hp + (size_t)nhm * 2u > hlen) rc = -1;
                            else { plsbs = hs + hp; hp += (size_t)nhm * 2u; }
                        }
                        if (rc == 0 && !omit_mono) {
                            if (hp + (size_t)(ng - nhm) * 2u > hlen) rc = -1;
                            else { mlsbs = hs + hp; hp += (size_t)(ng - nhm) * 2u; }
                        }
                        if (rc == 0) {
                            for (uint16_t i = 0; i < nhm; i++) {
                                wr16(hbuf + i * 4u, rd16(advs + i * 2u));
                                int16_t lsb = omit_prop ? xmins[i] : rdi16(plsbs + i * 2u);
                                wr16(hbuf + i * 4u + 2u, (uint16_t)lsb);
                            }
                            for (uint16_t i = nhm; i < ng; i++) {
                                int16_t lsb = omit_mono ? xmins[i] : rdi16(mlsbs + (i - nhm) * 2u);
                                wr16(hbuf + nhm * 4u + (i - nhm) * 2u, (uint16_t)lsb);
                            }
                            tbls[hmtx_idx].data = hbuf;
                            tbls[hmtx_idx].len = out_hsz;
                            tbls[hmtx_idx].owned = 1;
                        } else {
                            free(hbuf);
                        }
                    }
                }
            }
        }
    }

    uint8_t *sfnt = NULL;
    size_t sfnt_len = 0;
    if (rc == 0) {
        sfnt = assemble_sfnt(flavor, tbls, ntables, &sfnt_len);
        if (!sfnt) rc = -2;
    }

    for (uint16_t i = 0; i < ntables; i++) {
        if (tbls[i].owned) free(tbls[i].data);
    }
    free(xmins);
    free(raw);
    if (rc != 0) return rc;
    *out_buf = sfnt;
    *out_len = sfnt_len;
    return 0;
}

static int decode_woff1_to_sfnt(const uint8_t *in, size_t in_len, uint8_t **out_buf, size_t *out_len) {
    if (in_len < 44u || rd32(in) != 0x774F4646u) return -1;
    if (in_len > MW_FONT_MAX_COMP) return -2;
    uint32_t flavor = rd32(in + 4);
    uint16_t ntables = rd16(in + 12);
    uint32_t total_sfnt = rd32(in + 16);
    if (ntables == 0u || ntables > 256u || 44u + (size_t)ntables * 20u > in_len) return -1;
    if (total_sfnt == 0u || total_sfnt > MW_FONT_MAX_DECOMP) return -2;

    SfntTbl tbls[256];
    memset(tbls, 0, sizeof(tbls));
    size_t sum = 0;
    int rc = 0;
    for (uint16_t i = 0; i < ntables; i++) {
        const uint8_t *rec = in + 44u + i * 20u;
        uint32_t tag = rd32(rec);
        uint32_t off = rd32(rec + 4);
        uint32_t clen = rd32(rec + 8);
        uint32_t olen = rd32(rec + 12);
        if (off > in_len || clen > in_len - off || clen > olen) { rc = -1; break; }
        if (olen > MW_FONT_MAX_DECOMP || sum > MW_FONT_MAX_DECOMP - olen) { rc = -2; break; }
        sum += olen;
        tbls[i].tag = tag;
        tbls[i].len = olen;
        if (clen == olen) {
            tbls[i].data = (uint8_t *)(uintptr_t)(in + off);
            tbls[i].owned = 0;
        } else {
            uint8_t *ub = (uint8_t *)malloc(olen);
            if (!ub) { rc = -1; break; }
            size_t got = 0;
            int zrc = mw_zlib_inflate(in + off, clen, ub, olen, &got);
            if (zrc != 0 || got != olen) { free(ub); rc = (zrc == -2) ? -2 : -1; break; }
            tbls[i].data = ub;
            tbls[i].owned = 1;
        }
    }
    uint8_t *sfnt = NULL;
    size_t sfnt_len = 0;
    if (rc == 0) {
        sfnt = assemble_sfnt(flavor, tbls, ntables, &sfnt_len);
        if (!sfnt) rc = -2;
    }
    for (uint16_t i = 0; i < ntables; i++) {
        if (tbls[i].owned) free(tbls[i].data);
    }
    if (rc != 0) return rc;
    *out_buf = sfnt;
    *out_len = sfnt_len;
    return 0;
}

uint64_t mw_font_buf_decode(const uint8_t *in, size_t in_len, int32_t *err_out, size_t err_cap) {
    if (err_out && err_cap > 0) err_out[0] = 0;
    if (!in || in_len < 12u) { if (err_out && err_cap > 0) err_out[0] = -1; return 0; }
    uint32_t sig = rd32(in);
    uint8_t *out = NULL;
    size_t out_len = 0;
    int rc = -1;
    if (sig == 0x774F4632u) { /* wOF2 */
        if (in_len > MW_FONT_MAX_COMP) { if (err_out && err_cap > 0) err_out[0] = -2; return 0; }
        rc = decode_woff2_to_sfnt(in, in_len, &out, &out_len);
    } else if (sig == 0x774F4646u) { /* wOFF */
        if (in_len > MW_FONT_MAX_COMP) { if (err_out && err_cap > 0) err_out[0] = -2; return 0; }
        rc = decode_woff1_to_sfnt(in, in_len, &out, &out_len);
    } else if (sig == 0x00010000u || sig == 0x74727565u || sig == 0x4F54544Fu || sig == 0x74746366u) {
        if (in_len > MW_FONT_MAX_DECOMP) { if (err_out && err_cap > 0) err_out[0] = -2; return 0; }
        out = (uint8_t *)malloc(in_len);
        if (out) { memcpy(out, in, in_len); out_len = in_len; rc = 0; }
    }
    if (rc != 0 || !out) {
        free(out);
        if (err_out && err_cap > 0) err_out[0] = rc;
        return 0;
    }
    MwFontBuf *fb = (MwFontBuf *)malloc(sizeof(MwFontBuf));
    if (!fb) { free(out); if (err_out && err_cap > 0) err_out[0] = -1; return 0; }
    fb->data = out;
    fb->len = out_len;
    fb->owned = 1;
    return (uint64_t)(uintptr_t)fb;
}

size_t mw_font_buf_len(uint64_t h) {
    if (!h) return 0;
    return ((MwFontBuf *)(uintptr_t)h)->len;
}

size_t mw_font_buf_copy(uint64_t h, uint8_t *out, size_t cap) {
    if (!h || !out) return 0;
    MwFontBuf *fb = (MwFontBuf *)(uintptr_t)h;
    size_t n = fb->len < cap ? fb->len : cap;
    if (n > 0) memcpy(out, fb->data, n);
    return n;
}

void mw_font_buf_free(uint64_t h) {
    if (!h) return;
    MwFontBuf *fb = (MwFontBuf *)(uintptr_t)h;
    if (fb->owned) free(fb->data);
    free(fb);
}

/* ============================================================================
 * 4. Low-Memory System Font Discovery & On-Demand Face / Glyph-Subset Extractor
 * ============================================================================ */

size_t mw_sysfont_env_dir(uint8_t *out, size_t cap) {
    const char *v = getenv("MARROW_FONTS_DIR");
    if (!v || !v[0] || !out || cap == 0) return 0;
    size_t n = strlen(v);
    if (n > cap) n = cap;
    memcpy(out, v, n);
    return n;
}

static int has_font_ext(const char *name) {
    size_t n = strlen(name);
    if (n < 4) return 0;
    const char *e = name + n - 4;
    if ((e[0] == '.') &&
        ((e[1] == 't' || e[1] == 'T') && (e[2] == 't' || e[2] == 'T') && (e[3] == 'f' || e[3] == 'F' || e[3] == 'c' || e[3] == 'C')))
        return 1;
    if ((e[0] == '.') &&
        ((e[1] == 'o' || e[1] == 'O') && (e[2] == 't' || e[2] == 'T') && (e[3] == 'f' || e[3] == 'F')))
        return 1;
    return 0;
}

static void list_fonts_rec(const char *dir, int depth, uint8_t *out, size_t cap, size_t *pos) {
    if (depth > 4 || *pos + 4 >= cap) return;
    DIR *dp = opendir(dir);
    if (!dp) return;
    struct dirent *de;
    while ((de = readdir(dp)) != NULL) {
        if (de->d_name[0] == '.') continue;
        size_t dl = strlen(dir), nl = strlen(de->d_name);
        if (dl + nl + 2 > 1024) continue;
        char full[1024];
        memcpy(full, dir, dl);
        full[dl] = '/';
        memcpy(full + dl + 1, de->d_name, nl + 1);
        struct stat st;
        if (stat(full, &st) != 0) continue;
        if (S_ISDIR(st.st_mode)) {
            list_fonts_rec(full, depth + 1, out, cap, pos);
        } else if (S_ISREG(st.st_mode) && has_font_ext(de->d_name)) {
            size_t fl = dl + 1 + nl;
            if (*pos + fl + 1 <= cap) {
                memcpy(out + *pos, full, fl);
                out[*pos + fl] = '\n';
                *pos += fl + 1;
            }
        }
    }
    closedir(dp);
}

size_t mw_sysfont_list_dir(const uint8_t *dir, size_t dir_len, uint8_t *out, size_t cap) {
    if (!dir || dir_len == 0 || dir_len >= 512 || !out || cap == 0) return 0;
    char dpath[512];
    memcpy(dpath, dir, dir_len);
    dpath[dir_len] = 0;
    size_t pos = 0;
    list_fonts_rec(dpath, 0, out, cap, &pos);
    return pos;
}

#ifdef __linux__
typedef struct FcPattern_opaque FcPattern_mw;
typedef struct FcCharSet_opaque FcCharSet_mw;
typedef struct FcConfig_opaque FcConfig_mw;
typedef int (*fn_fc_init_t)(void);
typedef FcPattern_mw *(*fn_fc_pat_create_t)(void);
typedef void (*fn_fc_pat_destroy_t)(FcPattern_mw *);
typedef int (*fn_fc_pat_add_str_t)(FcPattern_mw *, const char *, const unsigned char *);
typedef int (*fn_fc_pat_add_int_t)(FcPattern_mw *, const char *, int);
typedef int (*fn_fc_pat_add_cs_t)(FcPattern_mw *, const char *, const FcCharSet_mw *);
typedef int (*fn_fc_pat_get_str_t)(const FcPattern_mw *, const char *, int, unsigned char **);
typedef int (*fn_fc_pat_get_int_t)(const FcPattern_mw *, const char *, int, int *);
typedef int (*fn_fc_pat_get_cs_t)(const FcPattern_mw *, const char *, int, FcCharSet_mw **);
typedef FcCharSet_mw *(*fn_fc_cs_create_t)(void);
typedef void (*fn_fc_cs_destroy_t)(FcCharSet_mw *);
typedef int (*fn_fc_cs_add_char_t)(FcCharSet_mw *, uint32_t);
typedef int (*fn_fc_cs_has_char_t)(const FcCharSet_mw *, uint32_t);
typedef int (*fn_fc_cfg_sub_t)(FcConfig_mw *, FcPattern_mw *, int);
typedef void (*fn_fc_def_sub_t)(FcPattern_mw *);
typedef FcPattern_mw *(*fn_fc_font_match_t)(FcConfig_mw *, FcPattern_mw *, int *);

typedef struct {
    int ready;
    fn_fc_pat_create_t pat_create;
    fn_fc_pat_destroy_t pat_destroy;
    fn_fc_pat_add_str_t pat_add_str;
    fn_fc_pat_add_int_t pat_add_int;
    fn_fc_pat_add_cs_t pat_add_cs;
    fn_fc_pat_get_str_t pat_get_str;
    fn_fc_pat_get_int_t pat_get_int;
    fn_fc_pat_get_cs_t pat_get_cs;
    fn_fc_cs_create_t cs_create;
    fn_fc_cs_destroy_t cs_destroy;
    fn_fc_cs_add_char_t cs_add_char;
    fn_fc_cs_has_char_t cs_has_char;
    fn_fc_cfg_sub_t cfg_sub;
    fn_fc_def_sub_t def_sub;
    fn_fc_font_match_t font_match;
} MwFcApi;

static MwFcApi g_mw_fc;
static pthread_once_t g_mw_fc_once = PTHREAD_ONCE_INIT;

static int mw_fc_sym(void *h, const char *name, void *dst, size_t sz) {
    void *s = dlsym(h, name);
    if (!s) return 0;
    memcpy(dst, &s, sz);
    return 1;
}

static void mw_fc_load_once(void) {
    void *h = dlopen("libfontconfig.so.1", RTLD_LAZY);
    if (!h) h = dlopen("libfontconfig.so", RTLD_LAZY);
    if (!h) return;
    fn_fc_init_t fc_init = NULL;
    if (!mw_fc_sym(h, "FcInit", &fc_init, sizeof(fc_init)) ||
        !mw_fc_sym(h, "FcPatternCreate", &g_mw_fc.pat_create, sizeof(g_mw_fc.pat_create)) ||
        !mw_fc_sym(h, "FcPatternDestroy", &g_mw_fc.pat_destroy, sizeof(g_mw_fc.pat_destroy)) ||
        !mw_fc_sym(h, "FcPatternAddString", &g_mw_fc.pat_add_str, sizeof(g_mw_fc.pat_add_str)) ||
        !mw_fc_sym(h, "FcPatternAddInteger", &g_mw_fc.pat_add_int, sizeof(g_mw_fc.pat_add_int)) ||
        !mw_fc_sym(h, "FcPatternAddCharSet", &g_mw_fc.pat_add_cs, sizeof(g_mw_fc.pat_add_cs)) ||
        !mw_fc_sym(h, "FcPatternGetString", &g_mw_fc.pat_get_str, sizeof(g_mw_fc.pat_get_str)) ||
        !mw_fc_sym(h, "FcPatternGetInteger", &g_mw_fc.pat_get_int, sizeof(g_mw_fc.pat_get_int)) ||
        !mw_fc_sym(h, "FcPatternGetCharSet", &g_mw_fc.pat_get_cs, sizeof(g_mw_fc.pat_get_cs)) ||
        !mw_fc_sym(h, "FcCharSetCreate", &g_mw_fc.cs_create, sizeof(g_mw_fc.cs_create)) ||
        !mw_fc_sym(h, "FcCharSetDestroy", &g_mw_fc.cs_destroy, sizeof(g_mw_fc.cs_destroy)) ||
        !mw_fc_sym(h, "FcCharSetAddChar", &g_mw_fc.cs_add_char, sizeof(g_mw_fc.cs_add_char)) ||
        !mw_fc_sym(h, "FcCharSetHasChar", &g_mw_fc.cs_has_char, sizeof(g_mw_fc.cs_has_char)) ||
        !mw_fc_sym(h, "FcConfigSubstitute", &g_mw_fc.cfg_sub, sizeof(g_mw_fc.cfg_sub)) ||
        !mw_fc_sym(h, "FcDefaultSubstitute", &g_mw_fc.def_sub, sizeof(g_mw_fc.def_sub)) ||
        !mw_fc_sym(h, "FcFontMatch", &g_mw_fc.font_match, sizeof(g_mw_fc.font_match))) {
        return;
    }
    (void)fc_init();
    g_mw_fc.ready = 1;
}
typedef struct {
    int used;
    char fam[64];
    uint32_t weight;
    uint32_t italic;
    uint32_t cp;
    size_t path_len;
    char path[512];
    uint32_t face_idx;
} MwFcCacheEntry;

static MwFcCacheEntry g_mw_fc_cache[32];
static size_t g_mw_fc_cache_next = 0;
static pthread_mutex_t g_mw_fc_mu = PTHREAD_MUTEX_INITIALIZER;
#endif

size_t mw_sysfont_fc_match(const uint8_t *fam, size_t fam_len, uint32_t weight, uint32_t italic,
                           uint32_t cp, uint8_t *out_path, size_t cap,
                           uint32_t *out_meta, size_t meta_cap) {
    if (out_meta && meta_cap > 0) out_meta[0] = 0u;
#ifdef __linux__
    if (!out_path || cap == 0 || fam_len >= 256u) return 0;
    pthread_once(&g_mw_fc_once, mw_fc_load_once);
    if (!g_mw_fc.ready) return 0;
    if (fam_len < 64u) {
        pthread_mutex_lock(&g_mw_fc_mu);
        for (size_t i = 0; i < 32u; i++) {
            MwFcCacheEntry *e = &g_mw_fc_cache[i];
            if (!e->used) continue;
            if (e->weight == weight && e->italic == italic && e->cp == cp &&
                strlen(e->fam) == fam_len && (fam_len == 0 || memcmp(e->fam, fam, fam_len) == 0)) {
                size_t n = e->path_len;
                if (n > 0 && n <= cap) memcpy(out_path, e->path, n); else n = 0;
                if (out_meta && meta_cap > 0) out_meta[0] = e->face_idx;
                pthread_mutex_unlock(&g_mw_fc_mu);
                return n;
            }
        }
        pthread_mutex_unlock(&g_mw_fc_mu);
    }
    FcPattern_mw *pat = g_mw_fc.pat_create();
    if (!pat) return 0;
    if (fam && fam_len > 0) {
        unsigned char fbuf[256];
        memcpy(fbuf, fam, fam_len);
        fbuf[fam_len] = 0;
        (void)g_mw_fc.pat_add_str(pat, "family", fbuf);
    }
    int fc_w = (weight >= 600u) ? 200 : (weight > 0u && weight <= 300u) ? 50 : 80;
    int fc_s = italic ? 110 : 0;
    (void)g_mw_fc.pat_add_int(pat, "weight", fc_w);
    (void)g_mw_fc.pat_add_int(pat, "slant", fc_s);
    if (cp != 0u) {
        FcCharSet_mw *cs = g_mw_fc.cs_create();
        if (cs) {
            (void)g_mw_fc.cs_add_char(cs, cp);
            (void)g_mw_fc.pat_add_cs(pat, "charset", cs);
            g_mw_fc.cs_destroy(cs);
        }
    }
    (void)g_mw_fc.cfg_sub(NULL, pat, 0);
    g_mw_fc.def_sub(pat);
    int res = 0;
    FcPattern_mw *match = g_mw_fc.font_match(NULL, pat, &res);
    g_mw_fc.pat_destroy(pat);
    if (!match) return 0;
    size_t n = 0;
    uint32_t out_idx = 0u;
    int ok_cp = 1;
    if (cp != 0u) {
        FcCharSet_mw *mcs = NULL;
        if (g_mw_fc.pat_get_cs(match, "charset", 0, &mcs) != 0 || !mcs || !g_mw_fc.cs_has_char(mcs, cp)) {
            ok_cp = 0;
        }
    }
    if (ok_cp) {
        unsigned char *file = NULL;
        int fidx = 0;
        if (g_mw_fc.pat_get_str(match, "file", 0, &file) == 0 && file) {
            size_t flen = strlen((const char *)file);
            if (flen > 0 && flen <= cap) {
                memcpy(out_path, file, flen);
                n = flen;
            }
            if (g_mw_fc.pat_get_int(match, "index", 0, &fidx) == 0 && fidx >= 0) {
                out_idx = (uint32_t)fidx;
                if (out_meta && meta_cap > 0) out_meta[0] = out_idx;
            }
        }
    }
    g_mw_fc.pat_destroy(match);
    if (fam_len < 64u && n < 512u) {
        pthread_mutex_lock(&g_mw_fc_mu);
        MwFcCacheEntry *e = &g_mw_fc_cache[g_mw_fc_cache_next & 31u];
        g_mw_fc_cache_next++;
        e->used = 1;
        if (fam_len > 0) memcpy(e->fam, fam, fam_len);
        e->fam[fam_len] = 0;
        e->weight = weight;
        e->italic = italic;
        e->cp = cp;
        e->path_len = n;
        if (n > 0) memcpy(e->path, out_path, n);
        e->path[n] = 0;
        e->face_idx = out_idx;
        pthread_mutex_unlock(&g_mw_fc_mu);
    }
    return n;
#else
    (void)fam; (void)fam_len; (void)weight; (void)italic; (void)cp; (void)out_path; (void)cap;
    return 0;
#endif
}

static int pread_all(int fd, uint64_t off, uint8_t *buf, size_t len) {
    size_t got = 0;
    while (got < len) {
        ssize_t n = pread(fd, buf + got, len - got, (off_t)(off + got));
        if (n <= 0) return -1;
        got += (size_t)n;
    }
    return 0;
}

static uint16_t cmap_lookup_buf(const uint8_t *cmap, size_t clen, uint32_t cp) {
    if (clen < 4u) return 0;
    uint16_t nsub = rd16(cmap + 2);
    if (4u + (size_t)nsub * 8u > clen) return 0;
    size_t f12_off = 0, f4_off = 0;
    for (uint16_t i = 0; i < nsub; i++) {
        size_t rel = rd32(cmap + 4u + i * 8u + 4u);
        if (rel + 2u > clen) continue;
        uint16_t fmt = rd16(cmap + rel);
        if (fmt == 12u && !f12_off) f12_off = rel;
        else if (fmt == 4u && !f4_off) f4_off = rel;
    }
    if (f12_off && f12_off + 16u <= clen) {
        uint32_t ng = rd32(cmap + f12_off + 12u);
        size_t base = f12_off + 16u;
        if (base + (size_t)ng * 12u <= clen) {
            uint32_t lo = 0, hi = ng;
            while (lo < hi) {
                uint32_t mid = lo + (hi - lo) / 2u;
                const uint8_t *r = cmap + base + (size_t)mid * 12u;
                uint32_t sc = rd32(r), ec = rd32(r + 4), sg = rd32(r + 8);
                if (cp < sc) hi = mid;
                else if (cp > ec) lo = mid + 1u;
                else return (uint16_t)(sg + (cp - sc));
            }
        }
    }
    if (f4_off && cp <= 0xFFFFu && f4_off + 14u <= clen) {
        uint32_t seg2 = rd16(cmap + f4_off + 6u);
        uint32_t segs = seg2 / 2u;
        if (segs > 0 && f4_off + 16u + (size_t)seg2 * 4u <= clen) {
            size_t eb = f4_off + 14u, sb = f4_off + 16u + seg2;
            size_t db = f4_off + 16u + seg2 * 2u, rb = f4_off + 16u + seg2 * 3u;
            uint32_t lo = 0, hi = segs;
            while (lo < hi) {
                uint32_t mid = lo + (hi - lo) / 2u;
                if (rd16(cmap + eb + mid * 2u) < cp) lo = mid + 1u; else hi = mid;
            }
            if (lo < segs) {
                uint32_t sc = rd16(cmap + sb + lo * 2u);
                if (cp >= sc) {
                    uint32_t ro = rd16(cmap + rb + lo * 2u);
                    int32_t delta = rdi16(cmap + db + lo * 2u);
                    if (ro == 0u) return (uint16_t)((cp + (uint32_t)delta) & 0xFFFFu);
                    size_t addr = rb + lo * 2u + ro + (cp - sc) * 2u;
                    if (addr + 2u <= clen) {
                        uint16_t g = rd16(cmap + addr);
                        if (g != 0u) return (uint16_t)((g + (uint32_t)delta) & 0xFFFFu);
                    }
                }
            }
        }
    }
    return 0;
}

static int is_essential_tag(uint32_t tag) {
    switch (tag) {
    case 0x68656164u: /* head */
    case 0x68686561u: /* hhea */
    case 0x6D617870u: /* maxp */
    case 0x4F532F32u: /* OS/2 */
    case 0x6E616D65u: /* name */
    case 0x636D6170u: /* cmap */
    case 0x686D7478u: /* hmtx */
    case 0x6C6F6361u: /* loca */
    case 0x676C7966u: /* glyf */
    case 0x6B65726Eu: /* kern */
    case 0x47444546u: /* GDEF */
    case 0x47535542u: /* GSUB */
    case 0x47504F53u: /* GPOS */
    case 0x66766172u: /* fvar */
    case 0x61766172u: /* avar */
    case 0x67766172u: /* gvar */
    case 0x48564152u: /* HVAR */
    case 0x434F4C52u: /* COLR */
    case 0x4350414Cu: /* CPAL */
    case 0x73626978u: /* sbix */
    case 0x43424C43u: /* CBLC */
    case 0x43424454u: /* CBDT */
    case 0x6D6F7278u: /* morx */
    case 0x43464620u: /* CFF  */
        return 1;
    default:
        return 0;
    }
}

/* Bounded lazy process-wide cache for small full-face system fonts (Helvetica/Times/Menlo/etc.)
 * so warm screenshots avoid repeated disk pread() while idle daemons retain 0 bytes. */
#define SYSFONT_CACHE_MAX 12u
#define SYSFONT_CACHE_MAX_BYTES (4u * 1024u * 1024u)
typedef struct {
    char    *path;
    uint32_t face_idx;
    uint8_t *data;
    size_t   len;
} SysFontCacheEntry;
static pthread_mutex_t   g_sysfont_mu = PTHREAD_MUTEX_INITIALIZER;
static SysFontCacheEntry g_sysfont_cache[SYSFONT_CACHE_MAX];
static size_t            g_sysfont_count = 0;
static size_t            g_sysfont_bytes = 0;

/* Extracts a single face (or minimal on-demand glyph/sbix subset when glyf/sbix/CBDT > 2 MiB)
 * from a local system font file (.ttf/.otf/.ttc) using pread() so 192 MB Apple Color Emoji.ttc
 * or 55 MB CJK TTCs use < 64 KB of RAM! */
uint64_t mw_sysfont_extract(
    const uint8_t *path, size_t path_len, uint32_t face_idx,
    const uint32_t *cps, size_t n_cps, uint32_t target_ppem
) {
    if (!path || path_len == 0 || path_len >= 1024) return 0;
    char fpath[1024];
    memcpy(fpath, path, path_len);
    fpath[path_len] = 0;

    if (n_cps == 0u) {
        pthread_mutex_lock(&g_sysfont_mu);
        for (size_t i = 0; i < g_sysfont_count; i++) {
            if (g_sysfont_cache[i].face_idx == face_idx && strcmp(g_sysfont_cache[i].path, fpath) == 0) {
                uint8_t *cdata = g_sysfont_cache[i].data;
                size_t clen = g_sysfont_cache[i].len;
                pthread_mutex_unlock(&g_sysfont_mu);
                MwFontBuf *fb = (MwFontBuf *)malloc(sizeof(MwFontBuf));
                if (!fb) return 0;
                fb->data = cdata; fb->len = clen; fb->owned = 0;
                return (uint64_t)(uintptr_t)fb;
            }
        }
        pthread_mutex_unlock(&g_sysfont_mu);
    }

    int fd = open(fpath, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    struct stat st;
    if (fstat(fd, &st) != 0 || st.st_size < 12) { close(fd); return 0; }
    uint64_t fsz = (uint64_t)st.st_size;

    uint8_t top[12];
    if (pread_all(fd, 0, top, 12) != 0) { close(fd); return 0; }
    uint64_t dir_off = 0;
    uint32_t sig = rd32(top);
    if (sig == 0x74746366u) {
        uint32_t nfaces = rd32(top + 8);
        if (face_idx >= nfaces || 12u + (uint64_t)(face_idx + 1u) * 4u > fsz) { close(fd); return 0; }
        uint8_t offb[4];
        if (pread_all(fd, 12u + (uint64_t)face_idx * 4u, offb, 4) != 0) { close(fd); return 0; }
        dir_off = rd32(offb);
    } else if (face_idx != 0u) {
        close(fd); return 0;
    }

    uint8_t fhdr[12];
    if (dir_off + 12u > fsz || pread_all(fd, dir_off, fhdr, 12) != 0) { close(fd); return 0; }
    uint32_t flavor = rd32(fhdr);
    uint16_t nt = rd16(fhdr + 4);
    if ((flavor != 0x00010000u && flavor != 0x74727565u && flavor != 0x4F54544Fu) || nt == 0u || nt > 256u) {
        close(fd); return 0;
    }
    if (dir_off + 12u + (uint64_t)nt * 16u > fsz) { close(fd); return 0; }
    uint8_t dir_raw[256 * 16];
    if (pread_all(fd, dir_off + 12u, dir_raw, (size_t)nt * 16u) != 0) { close(fd); return 0; }

    typedef struct { uint32_t tag; uint64_t off; uint32_t len; } Rec;
    Rec recs[256];
    size_t nrec = 0;
    uint64_t total_ess = 0;
    int r_head = -1, r_maxp = -1, r_cmap = -1, r_loca = -1, r_glyf = -1, r_sbix = -1;
    int r_cblc = -1, r_cbdt = -1, r_colr = -1, r_cff = -1;
    for (uint16_t i = 0; i < nt; i++) {
        uint32_t tag = rd32(dir_raw + i * 16u);
        uint64_t off = rd32(dir_raw + i * 16u + 8u);
        uint32_t ln  = rd32(dir_raw + i * 16u + 12u);
        if (!is_essential_tag(tag)) continue;
        if (off > fsz || ln > fsz - off) continue;
        if (tag == 0x68656164u) r_head = (int)nrec;
        else if (tag == 0x6D617870u) r_maxp = (int)nrec;
        else if (tag == 0x636D6170u) r_cmap = (int)nrec;
        else if (tag == 0x6C6F6361u) r_loca = (int)nrec;
        else if (tag == 0x676C7966u) r_glyf = (int)nrec;
        else if (tag == 0x73626978u) r_sbix = (int)nrec;
        else if (tag == 0x43424C43u) r_cblc = (int)nrec;
        else if (tag == 0x43424454u) r_cbdt = (int)nrec;
        else if (tag == 0x434F4C52u) r_colr = (int)nrec;
        else if (tag == 0x43464620u) r_cff  = (int)nrec;
        recs[nrec].tag = tag; recs[nrec].off = off; recs[nrec].len = ln;
        total_ess += ln;
        nrec++;
    }
    if (r_head < 0 || r_maxp < 0 || r_cmap < 0) { close(fd); return 0; }
    if (flavor == 0x4F54544Fu && r_cff < 0) { close(fd); return 0; }

    /* Fast path: full single-face extraction when total essential tables <= 2 MiB (or COLR <= 8 MiB, CFF <= 13 MiB) and no giant sbix/CBDT! */
    uint64_t fast_cap = (r_cff >= 0) ? (13u * 1024u * 1024u) : (r_colr >= 0) ? (8u * 1024u * 1024u) : (2u * 1024u * 1024u);
    int need_subset = (total_ess > fast_cap) ||
                      (r_sbix >= 0 && recs[r_sbix].len > 512u * 1024u) ||
                      (r_cbdt >= 0 && recs[r_cbdt].len > 512u * 1024u);
    if (!need_subset) {
        SfntTbl tbls[64];
        size_t out_nt = 0;
        int ok = 1;
        for (size_t i = 0; i < nrec && out_nt < 64u; i++) {
            uint8_t *buf = (uint8_t *)malloc(recs[i].len ? recs[i].len : 1u);
            if (!buf || (recs[i].len > 0 && pread_all(fd, recs[i].off, buf, recs[i].len) != 0)) {
                free(buf); ok = 0; break;
            }
            tbls[out_nt].tag = recs[i].tag;
            tbls[out_nt].data = buf;
            tbls[out_nt].len = recs[i].len;
            tbls[out_nt].owned = 1;
            out_nt++;
        }
        close(fd);
        uint8_t *sfnt = NULL;
        size_t sfnt_len = 0;
        if (ok) sfnt = assemble_sfnt(flavor, tbls, out_nt, &sfnt_len);
        for (size_t i = 0; i < out_nt; i++) free(tbls[i].data);
        if (!sfnt) return 0;
        MwFontBuf *fb = (MwFontBuf *)malloc(sizeof(MwFontBuf));
        if (!fb) { free(sfnt); return 0; }
        int owned = 1;
        if (n_cps == 0u && sfnt_len <= 1024u * 1024u) {
            pthread_mutex_lock(&g_sysfont_mu);
            int dup = 0;
            for (size_t i = 0; i < g_sysfont_count; i++) {
                if (g_sysfont_cache[i].face_idx == face_idx && strcmp(g_sysfont_cache[i].path, fpath) == 0) {
                    dup = 1; break;
                }
            }
            if (!dup && g_sysfont_count < SYSFONT_CACHE_MAX && g_sysfont_bytes + sfnt_len <= SYSFONT_CACHE_MAX_BYTES) {
                char *pdup = (char *)malloc(path_len + 1u);
                if (pdup) {
                    memcpy(pdup, fpath, path_len + 1u);
                    g_sysfont_cache[g_sysfont_count].path = pdup;
                    g_sysfont_cache[g_sysfont_count].face_idx = face_idx;
                    g_sysfont_cache[g_sysfont_count].data = sfnt;
                    g_sysfont_cache[g_sysfont_count].len = sfnt_len;
                    g_sysfont_count++;
                    g_sysfont_bytes += sfnt_len;
                    owned = 0;
                }
            }
            pthread_mutex_unlock(&g_sysfont_mu);
        }
        fb->data = sfnt; fb->len = sfnt_len; fb->owned = owned;
        return (uint64_t)(uintptr_t)fb;
    }

    /* Subset path for giant CJK glyf fonts (> 2 MiB) or Apple Color Emoji sbix (192 MiB)! */
    if (!cps || n_cps == 0) { close(fd); return 0; }
    uint8_t head_b[54], maxp_b[6];
    if (recs[r_head].len < 54u || recs[r_maxp].len < 6u ||
        pread_all(fd, recs[r_head].off, head_b, 54u) != 0 ||
        pread_all(fd, recs[r_maxp].off, maxp_b, 6u) != 0) {
        close(fd); return 0;
    }
    int16_t loca_fmt = rdi16(head_b + 50u);
    uint16_t nglyphs = rd16(maxp_b + 4u);
    if (nglyphs == 0u || recs[r_cmap].len > 2u * 1024u * 1024u) { close(fd); return 0; }
    uint8_t *cmap_b = (uint8_t *)malloc(recs[r_cmap].len);
    if (!cmap_b || pread_all(fd, recs[r_cmap].off, cmap_b, recs[r_cmap].len) != 0) {
        free(cmap_b); close(fd); return 0;
    }

    /* Map requested codepoints to unique gids */
    uint8_t *wanted = (uint8_t *)calloc(nglyphs, 1);
    if (!wanted) { free(cmap_b); close(fd); return 0; }
    size_t want_cnt = 0;
    for (size_t i = 0; i < n_cps && i < 4096u; i++) {
        uint16_t g = cmap_lookup_buf(cmap_b, recs[r_cmap].len, cps[i]);
        if (g > 0 && g < nglyphs && !wanted[g]) { wanted[g] = 1; want_cnt++; }
    }
    if (want_cnt == 0) { free(wanted); free(cmap_b); close(fd); return 0; }

    SfntTbl tbls[32];
    size_t out_nt = 0;
    int ok = 1;
    /* Copy small metadata tables (head, hhea, maxp, OS/2, name, cmap, hmtx, kern, GDEF, GSUB, GPOS) */
    for (size_t i = 0; i < nrec && out_nt < 28u; i++) {
        uint32_t t = recs[i].tag;
        if (t == 0x676C7966u || t == 0x6C6F6361u || t == 0x73626978u || t == 0x43424454u || t == 0x43424C43u) continue;
        if (recs[i].len > 2u * 1024u * 1024u) continue;
        uint8_t *buf = NULL;
        if (t == 0x636D6170u) {
            buf = cmap_b; cmap_b = NULL;
        } else {
            buf = (uint8_t *)malloc(recs[i].len ? recs[i].len : 1u);
            if (!buf || (recs[i].len > 0 && pread_all(fd, recs[i].off, buf, recs[i].len) != 0)) {
                free(buf); ok = 0; break;
            }
        }
        if (t == 0x68656164u && recs[i].len >= 54u && r_glyf >= 0 && r_sbix < 0) {
            wr16(buf + 50u, 1u); /* force long loca for sparse glyf subset */
        }
        tbls[out_nt].tag = t; tbls[out_nt].data = buf; tbls[out_nt].len = recs[i].len; tbls[out_nt].owned = 1;
        out_nt++;
    }
    free(cmap_b);

    if (ok && r_sbix >= 0) {
        /* Subset sbix: pick best single strike >= target_ppem and read ONLY PNGs for wanted gids! */
        uint8_t shdr[8];
        if (recs[r_sbix].len < 12u || pread_all(fd, recs[r_sbix].off, shdr, 8u) != 0) ok = 0;
        uint32_t nstrikes = ok ? rd32(shdr + 4u) : 0u;
        if (nstrikes == 0u || nstrikes > 64u) ok = 0;
        uint32_t best_rel = 0, best_ppem = 0;
        int found_ge = 0;
        uint32_t want_p = target_ppem > 0u ? target_ppem : 64u;
        if (ok) {
            uint8_t soffs[64 * 4];
            if (pread_all(fd, recs[r_sbix].off + 8u, soffs, (size_t)nstrikes * 4u) != 0) ok = 0;
            for (uint32_t s = 0; s < nstrikes && ok; s++) {
                uint32_t rel = rd32(soffs + s * 4u);
                uint8_t st4[4];
                if (rel + 4u > recs[r_sbix].len || pread_all(fd, recs[r_sbix].off + rel, st4, 4u) != 0) continue;
                uint32_t pp = rd16(st4);
                if (pp == 0u) continue;
                if (pp >= want_p) {
                    if (!found_ge || pp < best_ppem) { best_ppem = pp; best_rel = rel; found_ge = 1; }
                } else if (!found_ge && pp > best_ppem) {
                    best_ppem = pp; best_rel = rel;
                }
            }
        }
        if (ok && best_ppem > 0u) {
            size_t goff_sz = ((size_t)nglyphs + 1u) * 4u;
            uint8_t *goffs = (uint8_t *)malloc(goff_sz);
            if (!goffs || best_rel + 4u + goff_sz > recs[r_sbix].len ||
                pread_all(fd, recs[r_sbix].off + best_rel + 4u, goffs, goff_sz) != 0) {
                free(goffs); ok = 0;
            } else {
                WVec sb = {0};
                /* sbix header (12 bytes: ver=1, flags=1, numStrikes=1, strikeOffset=12) */
                wv_push16(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push16(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push32(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push32(&sb, 12u, MW_FONT_MAX_DECOMP);
                /* strike header: ppem, ppi=72, (nglyphs+1)*4 offsets */
                size_t strike_start = sb.len;
                wv_push16(&sb, (uint16_t)best_ppem, MW_FONT_MAX_DECOMP);
                wv_push16(&sb, 72u, MW_FONT_MAX_DECOMP);
                size_t new_offs_pos = sb.len;
                for (uint32_t g = 0; g <= nglyphs; g++) wv_push32(&sb, 0u, MW_FONT_MAX_DECOMP);
                for (uint32_t g = 0; g < nglyphs && ok; g++) {
                    wr32(sb.data + new_offs_pos + g * 4u, (uint32_t)(sb.len - strike_start));
                    if (!wanted[g]) continue;
                    /* Follow 'dupe' up to 4 hops */
                    uint32_t cur_g = g;
                    for (int hop = 0; hop < 4; hop++) {
                        uint32_t o0 = rd32(goffs + cur_g * 4u);
                        uint32_t o1 = rd32(goffs + (cur_g + 1u) * 4u);
                        if (o1 <= o0 + 8u || (uint64_t)best_rel + o1 > recs[r_sbix].len) break;
                        uint32_t rlen = o1 - o0;
                        if (rlen > 2u * 1024u * 1024u) break;
                        uint8_t *rb = (uint8_t *)malloc(rlen);
                        if (!rb) { ok = 0; break; }
                        if (pread_all(fd, recs[r_sbix].off + best_rel + o0, rb, rlen) != 0) {
                            free(rb); break;
                        }
                        uint32_t gt = rd32(rb + 4u);
                        if (gt == 0x706E6720u) { /* 'png ' */
                            if (wv_append(&sb, rb, rlen, MW_FONT_MAX_DECOMP) != 0) ok = 0;
                            free(rb);
                            break;
                        } else if (gt == 0x64757065u && rlen >= 10u) {
                            uint16_t ref = rd16(rb + 8u);
                            free(rb);
                            if (ref >= nglyphs) break;
                            cur_g = ref;
                        } else {
                            free(rb);
                            break;
                        }
                    }
                }
                wr32(sb.data + new_offs_pos + nglyphs * 4u, (uint32_t)(sb.len - strike_start));
                free(goffs);
                if (ok && out_nt < 32u) {
                    tbls[out_nt].tag = 0x73626978u; tbls[out_nt].data = sb.data;
                    tbls[out_nt].len = sb.len; tbls[out_nt].owned = 1;
                    out_nt++;
                } else {
                    free(sb.data);
                }
            }
        } else {
            ok = 0;
        }
    } else if (ok && r_cblc >= 0 && r_cbdt >= 0) {
        /* Subset CBLC/CBDT (e.g. Linux NotoColorEmoji.ttf 10 MB) into a tiny sbix PNG table (< 60 KB)! */
        if (recs[r_cblc].len < 56u || recs[r_cblc].len > 2u * 1024u * 1024u) { ok = 0; }
        uint8_t *cblc = ok ? (uint8_t *)malloc(recs[r_cblc].len) : NULL;
        if (!cblc || pread_all(fd, recs[r_cblc].off, cblc, recs[r_cblc].len) != 0) {
            free(cblc); cblc = NULL; ok = 0;
        }
        if (ok) {
            uint32_t nsizes = rd32(cblc + 4u);
            uint32_t best_idx = 0, best_ppem = 0;
            int found_ge = 0, has_best = 0;
            uint32_t want_p = target_ppem > 0u ? target_ppem : 64u;
            for (uint32_t s = 0; s < nsizes && 8u + (size_t)(s + 1u) * 48u <= recs[r_cblc].len; s++) {
                const uint8_t *bs = cblc + 8u + (size_t)s * 48u;
                uint32_t pp = bs[44];
                if (pp == 0u || bs[46] != 32u) continue;
                if (pp >= want_p) {
                    if (!found_ge || pp < best_ppem) { best_ppem = pp; best_idx = s; found_ge = 1; has_best = 1; }
                } else if (!found_ge && (!has_best || pp > best_ppem)) {
                    best_ppem = pp; best_idx = s; has_best = 1;
                }
            }
            if (!has_best) { ok = 0; }
            else {
                const uint8_t *bs = cblc + 8u + (size_t)best_idx * 48u;
                uint32_t arr_off = rd32(bs);
                uint32_t nsubs = rd32(bs + 8u);
                WVec sb = {0};
                wv_push16(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push16(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push32(&sb, 1u, MW_FONT_MAX_DECOMP);
                wv_push32(&sb, 12u, MW_FONT_MAX_DECOMP);
                size_t strike_start = sb.len;
                wv_push16(&sb, (uint16_t)best_ppem, MW_FONT_MAX_DECOMP);
                wv_push16(&sb, 72u, MW_FONT_MAX_DECOMP);
                size_t new_offs_pos = sb.len;
                for (uint32_t g = 0; g <= nglyphs; g++) wv_push32(&sb, 0u, MW_FONT_MAX_DECOMP);
                for (uint32_t g = 0; g < nglyphs && ok; g++) {
                    wr32(sb.data + new_offs_pos + g * 4u, (uint32_t)(sb.len - strike_start));
                    if (!wanted[g]) continue;
                    for (uint32_t si = 0; si < nsubs; si++) {
                        size_t se = (size_t)arr_off + (size_t)si * 8u;
                        if (se + 8u > recs[r_cblc].len) break;
                        uint16_t fg = rd16(cblc + se);
                        uint16_t lg = rd16(cblc + se + 2u);
                        if (g < fg || g > lg) continue;
                        size_t sub = (size_t)arr_off + rd32(cblc + se + 4u);
                        if (sub + 8u > recs[r_cblc].len) break;
                        uint16_t idxfmt = rd16(cblc + sub);
                        uint16_t imgfmt = rd16(cblc + sub + 2u);
                        uint32_t base_do = rd32(cblc + sub + 4u);
                        uint64_t g_off = 0, g_len = 0;
                        int found_g = 0;
                        if (idxfmt == 1u) {
                            size_t p = sub + 8u + (size_t)(g - fg) * 4u;
                            if (p + 8u <= recs[r_cblc].len) {
                                uint32_t a = rd32(cblc + p), b2 = rd32(cblc + p + 4u);
                                if (b2 > a) { g_off = (uint64_t)base_do + a; g_len = b2 - a; found_g = 1; }
                            }
                        } else if (idxfmt == 2u && sub + 20u <= recs[r_cblc].len) {
                            uint32_t imsz = rd32(cblc + sub + 8u);
                            if (imsz > 0u) {
                                g_off = (uint64_t)base_do + (uint64_t)(g - fg) * imsz;
                                g_len = imsz;
                                found_g = 1;
                            }
                        } else if (idxfmt == 3u) {
                            size_t p = sub + 8u + (size_t)(g - fg) * 2u;
                            if (p + 4u <= recs[r_cblc].len) {
                                uint32_t a = rd16(cblc + p), b2 = rd16(cblc + p + 2u);
                                if (b2 > a) { g_off = (uint64_t)base_do + a; g_len = b2 - a; found_g = 1; }
                            }
                        } else if (idxfmt == 4u && sub + 12u <= recs[r_cblc].len) {
                            uint32_t ng4 = rd32(cblc + sub + 8u);
                            for (uint32_t k = 0; k < ng4 && sub + 12u + (size_t)(k + 2u) * 4u <= recs[r_cblc].len; k++) {
                                size_t p = sub + 12u + (size_t)k * 4u;
                                if (rd16(cblc + p) == g) {
                                    uint32_t a = rd16(cblc + p + 2u), b2 = rd16(cblc + p + 6u);
                                    if (b2 > a) { g_off = (uint64_t)base_do + a; g_len = b2 - a; found_g = 1; }
                                    break;
                                }
                            }
                        }
                        if (!found_g || g_off + g_len > recs[r_cbdt].len || g_len > 2u * 1024u * 1024u) break;
                        size_t hdr_skip = (imgfmt == 17u) ? 5u : (imgfmt == 18u) ? 8u : (imgfmt == 19u) ? 0u : 999u;
                        if (hdr_skip + 4u >= g_len) break;
                        uint8_t *rb = (uint8_t *)malloc((size_t)g_len);
                        if (!rb) { ok = 0; break; }
                        if (pread_all(fd, recs[r_cbdt].off + g_off, rb, (size_t)g_len) == 0) {
                            uint32_t plen = rd32(rb + hdr_skip);
                            if (hdr_skip + 4u + plen <= g_len && plen >= 8u) {
                                /* Preserve CBDT small/bigGlyphMetrics (bearingX, bearingY - height) as sbix originOffsetX/Y
                                 * so Linux NotoColorEmoji aligns vertically with Chrome/Skia instead of sitting too high. */
                                int16_t ox = 0, oy = 0;
                                if (imgfmt == 17u || imgfmt == 18u) {
                                    int gh = (int)rb[0];
                                    int bx = (int)(int8_t)rb[2];
                                    int by = (int)(int8_t)rb[3];
                                    ox = (int16_t)bx;
                                    oy = (int16_t)(by - gh);
                                } else if (imgfmt == 19u && idxfmt == 2u && sub + 20u <= recs[r_cblc].len) {
                                    int gh = (int)cblc[sub + 12u];
                                    int bx = (int)(int8_t)cblc[sub + 14u];
                                    int by = (int)(int8_t)cblc[sub + 15u];
                                    ox = (int16_t)bx;
                                    oy = (int16_t)(by - gh);
                                }
                                wv_push16(&sb, (uint16_t)ox, MW_FONT_MAX_DECOMP);
                                wv_push16(&sb, (uint16_t)oy, MW_FONT_MAX_DECOMP);
                                wv_push32(&sb, 0x706E6720u, MW_FONT_MAX_DECOMP);
                                if (wv_append(&sb, rb + hdr_skip + 4u, plen, MW_FONT_MAX_DECOMP) != 0) ok = 0;
                            }
                        }
                        free(rb);
                        break;
                    }
                }
                wr32(sb.data + new_offs_pos + nglyphs * 4u, (uint32_t)(sb.len - strike_start));
                if (ok && out_nt < 32u) {
                    tbls[out_nt].tag = 0x73626978u; tbls[out_nt].data = sb.data;
                    tbls[out_nt].len = sb.len; tbls[out_nt].owned = 1;
                    out_nt++;
                } else {
                    free(sb.data);
                }
            }
            free(cblc);
        }
    } else if (ok && r_glyf >= 0 && r_loca >= 0) {
        /* Subset huge CJK glyf font: read loca, resolve composite sub-gids, pread ONLY wanted glyf slices! */
        if (recs[r_loca].len > 2u * 1024u * 1024u) { ok = 0; }
        uint8_t *loca_in = ok ? (uint8_t *)malloc(recs[r_loca].len) : NULL;
        if (!loca_in || pread_all(fd, recs[r_loca].off, loca_in, recs[r_loca].len) != 0) {
            free(loca_in); loca_in = NULL; ok = 0;
        }
        if (ok) {
            /* Resolve up to 4 levels of composite component gids */
            for (int pass = 0; pass < 4; pass++) {
                int added = 0;
                for (uint32_t g = 0; g < nglyphs; g++) {
                    if (!wanted[g]) continue;
                    uint64_t o0 = 0, o1 = 0;
                    if (loca_fmt == 0) {
                        if ((size_t)(g + 2u) * 2u > recs[r_loca].len) continue;
                        o0 = (uint64_t)rd16(loca_in + g * 2u) * 2u;
                        o1 = (uint64_t)rd16(loca_in + (g + 1u) * 2u) * 2u;
                    } else {
                        if ((size_t)(g + 2u) * 4u > recs[r_loca].len) continue;
                        o0 = rd32(loca_in + g * 4u);
                        o1 = rd32(loca_in + (g + 1u) * 4u);
                    }
                    if (o1 <= o0 + 10u || o1 > recs[r_glyf].len || o1 - o0 > 262144u) continue;
                    uint8_t hdr2[2];
                    if (pread_all(fd, recs[r_glyf].off + o0, hdr2, 2u) != 0) continue;
                    if (rdi16(hdr2) >= 0) continue;
                    size_t gl = (size_t)(o1 - o0);
                    uint8_t *gb = (uint8_t *)malloc(gl);
                    if (!gb) continue;
                    if (pread_all(fd, recs[r_glyf].off + o0, gb, gl) == 0) {
                        size_t p = 10u;
                        int more = 1;
                        while (more && p + 4u <= gl) {
                            uint16_t fl = rd16(gb + p);
                            uint16_t cg = rd16(gb + p + 2u);
                            p += 4u;
                            p += (fl & 1u) ? 4u : 2u;
                            if (fl & 8u) p += 2u;
                            else if (fl & 64u) p += 4u;
                            else if (fl & 128u) p += 8u;
                            if (cg < nglyphs && !wanted[cg]) { wanted[cg] = 1; added = 1; }
                            more = (fl & 32u) != 0;
                        }
                    }
                    free(gb);
                }
                if (!added) break;
            }

            WVec gv = {0};
            uint8_t *new_loca = (uint8_t *)calloc((size_t)nglyphs + 1u, 4u);
            if (!new_loca) { ok = 0; }
            for (uint32_t g = 0; g < nglyphs && ok; g++) {
                wr32(new_loca + g * 4u, (uint32_t)gv.len);
                if (!wanted[g]) continue;
                uint64_t o0 = 0, o1 = 0;
                if (loca_fmt == 0) {
                    if ((size_t)(g + 2u) * 2u > recs[r_loca].len) continue;
                    o0 = (uint64_t)rd16(loca_in + g * 2u) * 2u;
                    o1 = (uint64_t)rd16(loca_in + (g + 1u) * 2u) * 2u;
                } else {
                    if ((size_t)(g + 2u) * 4u > recs[r_loca].len) continue;
                    o0 = rd32(loca_in + g * 4u);
                    o1 = rd32(loca_in + (g + 1u) * 4u);
                }
                if (o1 <= o0 || o1 > recs[r_glyf].len || o1 - o0 > 262144u) continue;
                size_t gl = (size_t)(o1 - o0);
                uint8_t *gb = (uint8_t *)malloc(gl);
                if (!gb) { ok = 0; break; }
                if (pread_all(fd, recs[r_glyf].off + o0, gb, gl) == 0) {
                    if (wv_append(&gv, gb, gl, MW_FONT_MAX_DECOMP) != 0) ok = 0;
                    while (ok && (gv.len & 3u) != 0u) {
                        if (wv_push(&gv, 0u, MW_FONT_MAX_DECOMP) != 0) ok = 0;
                    }
                }
                free(gb);
            }
            if (ok) {
                wr32(new_loca + nglyphs * 4u, (uint32_t)gv.len);
                if (gv.len == 0u) wv_push32(&gv, 0u, MW_FONT_MAX_DECOMP);
                tbls[out_nt].tag = 0x676C7966u; tbls[out_nt].data = gv.data; tbls[out_nt].len = gv.len; tbls[out_nt].owned = 1; out_nt++;
                tbls[out_nt].tag = 0x6C6F6361u; tbls[out_nt].data = new_loca; tbls[out_nt].len = ((size_t)nglyphs + 1u) * 4u; tbls[out_nt].owned = 1; out_nt++;
            } else {
                free(gv.data); free(new_loca);
            }
            free(loca_in);
        }
    }

    free(wanted);
    close(fd);
    uint8_t *sfnt = NULL;
    size_t sfnt_len = 0;
    if (ok) sfnt = assemble_sfnt(flavor, tbls, out_nt, &sfnt_len);
    for (size_t i = 0; i < out_nt; i++) {
        if (tbls[i].owned) free(tbls[i].data);
    }
    if (!sfnt) return 0;
    MwFontBuf *fb = (MwFontBuf *)malloc(sizeof(MwFontBuf));
    if (!fb) { free(sfnt); return 0; }
    fb->data = sfnt; fb->len = sfnt_len; fb->owned = 1;
    return (uint64_t)(uintptr_t)fb;
}
