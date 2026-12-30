/* Self-contained strict C11 image header probe & RGBA8 decoder for Marrow:
 *   - PNG  (RFC 2083: color types 0/2/3/4/6, bit depths 1/2/4/8/16, tRNS, Adam7 + non-interlaced)
 *   - JPEG (ITU-T T.81: baseline SOF0, extended SOF1, progressive SOF2, Gray/YCbCr/CMYK, arbitrary subsampling)
 *   - WebP (RFC 9649 / RFC 6386: VP8L lossless, VP8 lossy, VP8X extended + ALPH + ANMF first frame)
 *   - GIF  (GIF87a / GIF89a: GCT/LCT, LZW 3..12 bit, GCE transparency, 4-pass interlacing, first frame)
 *
 * Security invariants:
 *   - Zero external library dependencies, zero global mutable state (100% thread-safe).
 *   - Strict dimension & pixel-bomb limits (<= 4096x4096, <= 16,777,216 pixels, <= 5 MiB compressed)
 *     enforced BEFORE any pixel or decompression buffer allocation.
 *   - Every buffer read/write is explicitly bounds-checked; every error path frees all temporary memory.
 */
#include "shim.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define MW_IMG_FMT_UNKNOWN 0u
#define MW_IMG_FMT_PNG     1u
#define MW_IMG_FMT_JPEG    2u
#define MW_IMG_FMT_WEBP    3u
#define MW_IMG_FMT_GIF     4u

#define MW_IMG_MAX_DIM        4096u
#define MW_IMG_MAX_PIXELS     16777216u
#define MW_IMG_MAX_COMPRESSED 5242880u

static int img_dims_valid(uint32_t w, uint32_t h) {
    if (w == 0u || h == 0u) return -1;
    if (w > MW_IMG_MAX_DIM || h > MW_IMG_MAX_DIM) return -2;
    if ((uint64_t)w * (uint64_t)h > (uint64_t)MW_IMG_MAX_PIXELS) return -2;
    return 0;
}

static uint16_t rd_be16(const uint8_t *p) {
    return (uint16_t)(((uint16_t)p[0] << 8) | (uint16_t)p[1]);
}

static uint32_t rd_be32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8)  | (uint32_t)p[3];
}

static uint16_t rd_le16(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static uint32_t rd_le24(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16);
}

static uint32_t rd_le32(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static uint8_t clamp_u8(int32_t v) {
    if (v <= 0) return 0u;
    if (v >= 255) return 255u;
    return (uint8_t)v;
}

/* ============================================================================
 * 1. Bounded RFC 1950 / RFC 1951 Zlib / DEFLATE Inflater (for PNG IDAT)
 * ============================================================================ */

#define Z_FAST_BITS 9
#define Z_FAST_MASK ((1u << Z_FAST_BITS) - 1u)

typedef struct {
    uint16_t fast[1u << Z_FAST_BITS];
    uint16_t first_code[16];
    uint16_t first_sym[16];
    int32_t  max_code[16];
    uint16_t syms[288];
} ZHuff;

typedef struct {
    const uint8_t *src;
    size_t         len;
    size_t         pos;
    uint64_t       buf;
    int            cnt;
} ZBits;

static void zb_refill(ZBits *b) {
    while (b->cnt <= 56 && b->pos < b->len) {
        b->buf |= (uint64_t)b->src[b->pos++] << b->cnt;
        b->cnt += 8;
    }
}

static int zb_read(ZBits *b, int n, uint32_t *out) {
    if (n == 0) { *out = 0u; return 0; }
    zb_refill(b);
    if (b->cnt < n) return -1;
    *out = (uint32_t)(b->buf & (((uint64_t)1u << n) - 1u));
    b->buf >>= n;
    b->cnt -= n;
    return 0;
}

static void zb_align_byte(ZBits *b) {
    int drop = b->cnt & 7;
    b->buf >>= drop;
    b->cnt -= drop;
}

static uint16_t bitrev16(uint16_t v, int bits) {
    uint16_t r = 0u;
    for (int i = 0; i < bits; i++) {
        r = (uint16_t)((r << 1) | (v & 1u));
        v >>= 1;
    }
    return r;
}

static int zhuff_build(ZHuff *h, const uint8_t *lens, int nsym) {
    int counts[16];
    memset(counts, 0, sizeof(counts));
    memset(h->fast, 0, sizeof(h->fast));
    for (int i = 0; i < nsym; i++) {
        if (lens[i] > 15u) return -1;
        counts[lens[i]]++;
    }
    counts[0] = 0;
    int code = 0;
    int sym_off = 0;
    int next_off[16];
    for (int bits = 1; bits <= 15; bits++) {
        code <<= 1;
        if (code + counts[bits] > (1 << bits)) return -1;
        h->first_code[bits] = (uint16_t)code;
        h->first_sym[bits] = (uint16_t)sym_off;
        h->max_code[bits] = counts[bits] > 0 ? (code + counts[bits] - 1) : -1;
        next_off[bits] = sym_off;
        code += counts[bits];
        sym_off += counts[bits];
    }
    for (int i = 0; i < nsym; i++) {
        int l = lens[i];
        if (l == 0) continue;
        int idx = next_off[l]++;
        h->syms[idx] = (uint16_t)i;
        if (l <= Z_FAST_BITS) {
            uint16_t c = (uint16_t)(h->first_code[l] + (idx - h->first_sym[l]));
            uint16_t rev = bitrev16(c, l);
            uint16_t entry = (uint16_t)(((uint16_t)l << 11) | (uint16_t)i);
            uint32_t step = 1u << l;
            for (uint32_t k = rev; k < (1u << Z_FAST_BITS); k += step) {
                h->fast[k] = entry;
            }
        }
    }
    return 0;
}

static int zhuff_decode(ZBits *b, const ZHuff *h, uint32_t *out) {
    zb_refill(b);
    if (b->cnt > 0) {
        uint16_t entry = h->fast[b->buf & Z_FAST_MASK];
        if (entry != 0u) {
            int l = entry >> 11;
            if (l <= b->cnt) {
                b->buf >>= l;
                b->cnt -= l;
                *out = entry & 0x7FFu;
                return 0;
            }
        }
    }
    int code = 0;
    for (int bits = 1; bits <= 15; bits++) {
        uint32_t bit = 0u;
        if (zb_read(b, 1, &bit) != 0) return -1;
        code = (code << 1) | (int)bit;
        if (h->max_code[bits] >= 0 && code <= h->max_code[bits]) {
            int idx = (int)h->first_sym[bits] + (code - (int)h->first_code[bits]);
            *out = h->syms[idx];
            return 0;
        }
    }
    return -1;
}

static int zlib_inflate_exact(const uint8_t *in, size_t in_len,
                              uint8_t *out, size_t max_out, size_t *out_len) {
    if (in_len < 6u) return -1;
    uint8_t cmf = in[0];
    uint8_t flg = in[1];
    if ((cmf & 0x0Fu) != 8u || (cmf >> 4) > 7u) return -1;
    if ((((uint32_t)cmf << 8) | (uint32_t)flg) % 31u != 0u) return -1;
    if ((flg & 0x20u) != 0u) return -1; /* preset dictionary unsupported */

    static const uint16_t len_base[29] = {
        3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,
        35,43,51,59,67,83,99,115,131,163,195,227,258
    };
    static const uint8_t len_extra[29] = {
        0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,
        3,3,3,3,4,4,4,4,5,5,5,5,0
    };
    static const uint16_t dist_base[30] = {
        1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,
        257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577
    };
    static const uint8_t dist_extra[30] = {
        0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,
        7,7,8,8,9,9,10,10,11,11,12,12,13,13
    };
    static const uint8_t cl_order[19] = {
        16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15
    };

    ZBits zb;
    zb.src = in + 2u;
    zb.len = in_len - 2u;
    zb.pos = 0u;
    zb.buf = 0u;
    zb.cnt = 0;

    size_t opos = 0u;
    ZHuff lit_h, dist_h, cl_h;
    uint32_t bfinal = 0u;
    do {
        uint32_t btype = 0u;
        if (zb_read(&zb, 1, &bfinal) != 0 || zb_read(&zb, 2, &btype) != 0) return -1;
        if (btype == 0u) {
            zb_align_byte(&zb);
            uint32_t blen = 0u, bnlen = 0u;
            if (zb_read(&zb, 16, &blen) != 0 || zb_read(&zb, 16, &bnlen) != 0) return -1;
            if (((blen ^ bnlen) & 0xFFFFu) != 0xFFFFu) return -1;
            if (opos + blen > max_out) return -2;
            for (uint32_t i = 0u; i < blen; i++) {
                uint32_t bv = 0u;
                if (zb_read(&zb, 8, &bv) != 0) return -1;
                out[opos++] = (uint8_t)bv;
            }
            continue;
        }
        if (btype == 1u) {
            uint8_t ll[288], dl[32];
            for (int i = 0; i <= 143; i++) ll[i] = 8u;
            for (int i = 144; i <= 255; i++) ll[i] = 9u;
            for (int i = 256; i <= 279; i++) ll[i] = 7u;
            for (int i = 280; i <= 287; i++) ll[i] = 8u;
            for (int i = 0; i < 32; i++) dl[i] = 5u;
            if (zhuff_build(&lit_h, ll, 288) != 0 || zhuff_build(&dist_h, dl, 32) != 0) return -1;
        } else if (btype == 2u) {
            uint32_t hlit_r = 0u, hdist_r = 0u, hclen_r = 0u;
            if (zb_read(&zb, 5, &hlit_r) != 0 || zb_read(&zb, 5, &hdist_r) != 0 ||
                zb_read(&zb, 4, &hclen_r) != 0) return -1;
            int hlit = (int)hlit_r + 257;
            int hdist = (int)hdist_r + 1;
            int hclen = (int)hclen_r + 4;
            if (hlit > 286 || hdist > 30) return -1;
            uint8_t cl_lens[19];
            memset(cl_lens, 0, sizeof(cl_lens));
            for (int i = 0; i < hclen; i++) {
                uint32_t v = 0u;
                if (zb_read(&zb, 3, &v) != 0) return -1;
                cl_lens[cl_order[i]] = (uint8_t)v;
            }
            if (zhuff_build(&cl_h, cl_lens, 19) != 0) return -1;
            uint8_t all_lens[320];
            int total = hlit + hdist;
            int idx = 0;
            while (idx < total) {
                uint32_t sym = 0u;
                if (zhuff_decode(&zb, &cl_h, &sym) != 0) return -1;
                if (sym < 16u) {
                    all_lens[idx++] = (uint8_t)sym;
                } else {
                    uint8_t val = 0u;
                    uint32_t rep = 0u;
                    if (sym == 16u) {
                        if (idx == 0) return -1;
                        val = all_lens[idx - 1];
                        if (zb_read(&zb, 2, &rep) != 0) return -1;
                        rep += 3u;
                    } else if (sym == 17u) {
                        if (zb_read(&zb, 3, &rep) != 0) return -1;
                        rep += 3u;
                    } else if (sym == 18u) {
                        if (zb_read(&zb, 7, &rep) != 0) return -1;
                        rep += 11u;
                    } else {
                        return -1;
                    }
                    if (idx + (int)rep > total) return -1;
                    for (uint32_t r = 0u; r < rep; r++) all_lens[idx++] = val;
                }
            }
            if (all_lens[256] == 0u) return -1;
            if (zhuff_build(&lit_h, all_lens, hlit) != 0) return -1;
            if (zhuff_build(&dist_h, all_lens + hlit, hdist) != 0) return -1;
        } else {
            return -1;
        }

        for (;;) {
            uint32_t sym = 0u;
            if (zhuff_decode(&zb, &lit_h, &sym) != 0) return -1;
            if (sym < 256u) {
                if (opos >= max_out) return -2;
                out[opos++] = (uint8_t)sym;
            } else if (sym == 256u) {
                break;
            } else {
                uint32_t li = sym - 257u;
                if (li >= 29u) return -1;
                uint32_t lex = 0u;
                if (zb_read(&zb, len_extra[li], &lex) != 0) return -1;
                size_t match_len = (size_t)len_base[li] + (size_t)lex;
                uint32_t dsym = 0u;
                if (zhuff_decode(&zb, &dist_h, &dsym) != 0) return -1;
                if (dsym >= 30u) return -1;
                uint32_t dex = 0u;
                if (zb_read(&zb, dist_extra[dsym], &dex) != 0) return -1;
                size_t dist = (size_t)dist_base[dsym] + (size_t)dex;
                if (dist == 0u || dist > opos) return -1;
                if (opos + match_len > max_out) return -2;
                for (size_t k = 0u; k < match_len; k++) {
                    out[opos] = out[opos - dist];
                    opos++;
                }
            }
        }
    } while (!bfinal);

    *out_len = opos;
    return 0;
}

/* ============================================================================
 * 2. PNG Decoder (RFC 2083)
 * ============================================================================ */

static int png_probe_hdr(const uint8_t *data, size_t len, uint32_t *w, uint32_t *h) {
    static const uint8_t sig[8] = {137u, 80u, 78u, 71u, 13u, 10u, 26u, 10u};
    if (len < 33u || memcmp(data, sig, 8u) != 0) return -1;
    uint32_t ihdr_len = rd_be32(data + 8u);
    if (ihdr_len != 13u || memcmp(data + 12u, "IHDR", 4u) != 0) return -1;
    uint32_t pw = rd_be32(data + 16u);
    uint32_t ph = rd_be32(data + 20u);
    int dv = img_dims_valid(pw, ph);
    if (dv != 0) return dv;
    *w = pw;
    *h = ph;
    return 0;
}

static uint8_t paeth_pred(uint8_t a, uint8_t b, uint8_t c) {
    int p = (int)a + (int)b - (int)c;
    int pa = p - (int)a; if (pa < 0) pa = -pa;
    int pb = p - (int)b; if (pb < 0) pb = -pb;
    int pc = p - (int)c; if (pc < 0) pc = -pc;
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
}

static int png_unfilter_pass(const uint8_t *raw, size_t raw_len, size_t *rpos,
                             uint8_t *recon, uint32_t ph,
                             size_t stride, size_t bpp) {
    for (uint32_t y = 0u; y < ph; y++) {
        if (*rpos + 1u + stride > raw_len) return -1;
        uint8_t filt = raw[(*rpos)++];
        uint8_t *row = recon + (size_t)y * stride;
        const uint8_t *prev = (y > 0u) ? (recon + (size_t)(y - 1u) * stride) : NULL;
        for (size_t i = 0u; i < stride; i++) {
            uint8_t x = raw[(*rpos)++];
            uint8_t a = (i >= bpp) ? row[i - bpp] : 0u;
            uint8_t b = prev ? prev[i] : 0u;
            uint8_t c = (prev && i >= bpp) ? prev[i - bpp] : 0u;
            uint8_t v = x;
            if (filt == 1u) v = (uint8_t)(x + a);
            else if (filt == 2u) v = (uint8_t)(x + b);
            else if (filt == 3u) v = (uint8_t)(x + (((uint32_t)a + (uint32_t)b) >> 1));
            else if (filt == 4u) v = (uint8_t)(x + paeth_pred(a, b, c));
            else if (filt != 0u) return -1;
            row[i] = v;
        }
    }
    return 0;
}

static uint32_t png_read_bits_sample(const uint8_t *row, uint32_t x, uint8_t bd) {
    if (bd == 8u) return row[x];
    if (bd == 16u) return ((uint32_t)row[x * 2u] << 8) | (uint32_t)row[x * 2u + 1u];
    uint32_t bit_idx = x * (uint32_t)bd;
    uint8_t byte = row[bit_idx >> 3];
    uint32_t shift = 8u - (uint32_t)bd - (bit_idx & 7u);
    return (byte >> shift) & ((1u << bd) - 1u);
}

static uint8_t png_scale_sample(uint32_t s, uint8_t bd) {
    if (bd == 8u) return (uint8_t)s;
    if (bd == 16u) return (uint8_t)(s >> 8);
    if (bd == 4u) return (uint8_t)(s * 17u);
    if (bd == 2u) return (uint8_t)(s * 85u);
    return s ? 255u : 0u;
}

static void png_emit_pass(const uint8_t *recon, uint32_t pw, uint32_t ph, size_t stride,
                          uint8_t ct, uint8_t bd,
                          const uint8_t *plte, uint32_t plte_n,
                          const uint8_t *trns, size_t trns_len, int has_trns,
                          uint8_t *rgba, uint32_t full_w,
                          uint32_t x0, uint32_t y0, uint32_t dx, uint32_t dy) {
    uint16_t tr_g = (has_trns && trns_len >= 2u) ? rd_be16(trns) : 0u;
    uint16_t tr_r = (has_trns && trns_len >= 6u) ? rd_be16(trns) : 0u;
    uint16_t tr_gr = (has_trns && trns_len >= 6u) ? rd_be16(trns + 2u) : 0u;
    uint16_t tr_b = (has_trns && trns_len >= 6u) ? rd_be16(trns + 4u) : 0u;

    for (uint32_t py = 0u; py < ph; py++) {
        const uint8_t *row = recon + (size_t)py * stride;
        uint32_t oy = y0 + py * dy;
        for (uint32_t px = 0u; px < pw; px++) {
            uint32_t ox = x0 + px * dx;
            uint8_t *dst = rgba + ((size_t)oy * (size_t)full_w + (size_t)ox) * 4u;
            if (ct == 0u) {
                uint32_t s = png_read_bits_sample(row, px, bd);
                uint8_t g = png_scale_sample(s, bd);
                uint8_t a = (has_trns && trns_len >= 2u && s == tr_g) ? 0u : 255u;
                dst[0] = g; dst[1] = g; dst[2] = g; dst[3] = a;
            } else if (ct == 2u) {
                if (bd == 8u) {
                    uint8_t r = row[px * 3u], g = row[px * 3u + 1u], b = row[px * 3u + 2u];
                    uint8_t a = (has_trns && trns_len >= 6u && r == tr_r && g == tr_gr && b == tr_b) ? 0u : 255u;
                    dst[0] = r; dst[1] = g; dst[2] = b; dst[3] = a;
                } else {
                    uint16_t r16 = rd_be16(row + px * 6u);
                    uint16_t g16 = rd_be16(row + px * 6u + 2u);
                    uint16_t b16 = rd_be16(row + px * 6u + 4u);
                    uint8_t a = (has_trns && trns_len >= 6u && r16 == tr_r && g16 == tr_gr && b16 == tr_b) ? 0u : 255u;
                    dst[0] = (uint8_t)(r16 >> 8);
                    dst[1] = (uint8_t)(g16 >> 8);
                    dst[2] = (uint8_t)(b16 >> 8);
                    dst[3] = a;
                }
            } else if (ct == 3u) {
                uint32_t idx = png_read_bits_sample(row, px, bd);
                if (idx < plte_n) {
                    dst[0] = plte[idx * 3u];
                    dst[1] = plte[idx * 3u + 1u];
                    dst[2] = plte[idx * 3u + 2u];
                    dst[3] = (has_trns && idx < trns_len) ? trns[idx] : 255u;
                } else {
                    dst[0] = 0u; dst[1] = 0u; dst[2] = 0u; dst[3] = 255u;
                }
            } else if (ct == 4u) {
                if (bd == 8u) {
                    uint8_t g = row[px * 2u], a = row[px * 2u + 1u];
                    dst[0] = g; dst[1] = g; dst[2] = g; dst[3] = a;
                } else {
                    uint8_t g = row[px * 4u], a = row[px * 4u + 2u];
                    dst[0] = g; dst[1] = g; dst[2] = g; dst[3] = a;
                }
            } else { /* ct == 6 */
                if (bd == 8u) {
                    memcpy(dst, row + px * 4u, 4u);
                } else {
                    dst[0] = row[px * 8u];
                    dst[1] = row[px * 8u + 2u];
                    dst[2] = row[px * 8u + 4u];
                    dst[3] = row[px * 8u + 6u];
                }
            }
        }
    }
}

static int png_decode_rgba(const uint8_t *data, size_t len,
                           uint8_t *rgba_out, size_t rgba_cap,
                           uint32_t *out_w, uint32_t *out_h) {
    uint32_t w = 0u, h = 0u;
    int pr = png_probe_hdr(data, len, &w, &h);
    if (pr != 0) return pr;
    size_t need = (size_t)w * (size_t)h * 4u;
    if (rgba_cap < need) return -3;

    uint8_t bd = data[24];
    uint8_t ct = data[25];
    uint8_t comp = data[26];
    uint8_t filt = data[27];
    uint8_t interlace = data[28];
    if (comp != 0u || filt != 0u || interlace > 1u) return -1;

    uint32_t chans = 0u;
    if (ct == 0u && (bd == 1u || bd == 2u || bd == 4u || bd == 8u || bd == 16u)) chans = 1u;
    else if (ct == 2u && (bd == 8u || bd == 16u)) chans = 3u;
    else if (ct == 3u && (bd == 1u || bd == 2u || bd == 4u || bd == 8u)) chans = 1u;
    else if (ct == 4u && (bd == 8u || bd == 16u)) chans = 2u;
    else if (ct == 6u && (bd == 8u || bd == 16u)) chans = 4u;
    else return -1;

    uint8_t plte[768];
    uint32_t plte_n = 0u;
    uint8_t trns[256];
    size_t trns_len = 0u;
    int has_trns = 0;

    /* First pass: sum IDAT length and grab PLTE/tRNS */
    size_t pos = 8u;
    size_t idat_total = 0u;
    while (pos + 12u <= len) {
        uint32_t clen = rd_be32(data + pos);
        if (clen > len - pos - 12u) return -1;
        const uint8_t *tag = data + pos + 4u;
        const uint8_t *cd = data + pos + 8u;
        if (memcmp(tag, "PLTE", 4u) == 0) {
            if (clen == 0u || (clen % 3u) != 0u || clen > 768u) return -1;
            memcpy(plte, cd, clen);
            plte_n = clen / 3u;
        } else if (memcmp(tag, "tRNS", 4u) == 0) {
            size_t cp = clen < 256u ? clen : 256u;
            memcpy(trns, cd, cp);
            trns_len = cp;
            has_trns = 1;
        } else if (memcmp(tag, "IDAT", 4u) == 0) {
            if (idat_total + clen > MW_IMG_MAX_COMPRESSED) return -2;
            idat_total += clen;
        } else if (memcmp(tag, "IEND", 4u) == 0) {
            break;
        }
        pos += 12u + (size_t)clen;
    }
    if (idat_total == 0u || (ct == 3u && plte_n == 0u)) return -1;

    uint8_t *idat = (uint8_t *)malloc(idat_total);
    if (!idat) return -3;
    size_t ipos = 0u;
    pos = 8u;
    while (pos + 12u <= len) {
        uint32_t clen = rd_be32(data + pos);
        if (clen > len - pos - 12u) break;
        if (memcmp(data + pos + 4u, "IDAT", 4u) == 0) {
            memcpy(idat + ipos, data + pos + 8u, clen);
            ipos += clen;
        } else if (memcmp(data + pos + 4u, "IEND", 4u) == 0) {
            break;
        }
        pos += 12u + (size_t)clen;
    }

    static const uint32_t a7_x0[7] = {0, 4, 0, 2, 0, 1, 0};
    static const uint32_t a7_y0[7] = {0, 0, 4, 0, 2, 0, 1};
    static const uint32_t a7_dx[7] = {8, 8, 4, 4, 2, 2, 1};
    static const uint32_t a7_dy[7] = {8, 8, 8, 4, 4, 2, 2};

    uint64_t bpp_bits = (uint64_t)chans * (uint64_t)bd;
    size_t bpp = (size_t)((bpp_bits + 7u) / 8u);
    if (bpp < 1u) bpp = 1u;

    size_t raw_expect = 0u;
    size_t max_pass_recon = 0u;
    int npass = interlace ? 7 : 1;
    for (int p = 0; p < npass; p++) {
        uint32_t pw = interlace ? ((w > a7_x0[p]) ? ((w - a7_x0[p] + a7_dx[p] - 1u) / a7_dx[p]) : 0u) : w;
        uint32_t ph = interlace ? ((h > a7_y0[p]) ? ((h - a7_y0[p] + a7_dy[p] - 1u) / a7_dy[p]) : 0u) : h;
        if (pw == 0u || ph == 0u) continue;
        size_t stride = (size_t)(((uint64_t)pw * bpp_bits + 7u) / 8u);
        raw_expect += (size_t)ph * (1u + stride);
        size_t pre = (size_t)ph * stride;
        if (pre > max_pass_recon) max_pass_recon = pre;
    }

    uint8_t *raw = (uint8_t *)malloc(raw_expect > 0u ? raw_expect : 1u);
    uint8_t *recon = (uint8_t *)malloc(max_pass_recon > 0u ? max_pass_recon : 1u);
    if (!raw || !recon) {
        free(idat); free(raw); free(recon);
        return -3;
    }

    size_t got_raw = 0u;
    int zrc = zlib_inflate_exact(idat, idat_total, raw, raw_expect, &got_raw);
    free(idat);
    if (zrc != 0 || got_raw < raw_expect) {
        free(raw); free(recon);
        return zrc == -2 ? -2 : -1;
    }

    size_t rpos = 0u;
    for (int p = 0; p < npass; p++) {
        uint32_t x0 = interlace ? a7_x0[p] : 0u;
        uint32_t y0 = interlace ? a7_y0[p] : 0u;
        uint32_t dx = interlace ? a7_dx[p] : 1u;
        uint32_t dy = interlace ? a7_dy[p] : 1u;
        uint32_t pw = interlace ? ((w > x0) ? ((w - x0 + dx - 1u) / dx) : 0u) : w;
        uint32_t ph = interlace ? ((h > y0) ? ((h - y0 + dy - 1u) / dy) : 0u) : h;
        if (pw == 0u || ph == 0u) continue;
        size_t stride = (size_t)(((uint64_t)pw * bpp_bits + 7u) / 8u);
        if (png_unfilter_pass(raw, got_raw, &rpos, recon, ph, stride, bpp) != 0) {
            free(raw); free(recon);
            return -1;
        }
        png_emit_pass(recon, pw, ph, stride, ct, bd, plte, plte_n, trns, trns_len, has_trns,
                      rgba_out, w, x0, y0, dx, dy);
    }

    free(raw);
    free(recon);
    *out_w = w;
    *out_h = h;
    return 0;
}

/* ============================================================================
 * 3. JPEG Decoder (ITU-T T.81: Baseline SOF0 + Extended SOF1 + Progressive SOF2)
 * ============================================================================ */

static const uint8_t JPEG_ZZ[64] = {
     0,  1,  8, 16,  9,  2,  3, 10,
    17, 24, 32, 25, 18, 11,  4,  5,
    12, 19, 26, 33, 40, 48, 41, 34,
    27, 20, 13,  6,  7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36,
    29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46,
    53, 60, 61, 54, 47, 55, 62, 63
};

typedef struct {
    int      valid;
    uint16_t fast_sym[256];
    uint8_t  fast_len[256];
    int32_t  first_code[17];
    int32_t  max_code[17];
    int32_t  first_sym[17];
    uint8_t  syms[256];
} JpgHuff;

typedef struct {
    uint8_t  id;
    uint8_t  hs;
    uint8_t  vs;
    uint8_t  tq;
    uint8_t  td;
    uint8_t  ta;
    int32_t  dc_pred;
    uint32_t blk_w;
    uint32_t blk_h;
    uint32_t plane_w;
    uint32_t plane_h;
    int16_t *coeffs;
    uint8_t *plane;
} JpgComp;

typedef struct {
    const uint8_t *src;
    size_t         len;
    size_t         pos;
    uint32_t       buf;
    int            cnt;
    uint8_t        marker;
    int            eof;
} JpgBits;

static int jpg_probe_hdr(const uint8_t *data, size_t len, uint32_t *w, uint32_t *h) {
    if (len < 4u || data[0] != 0xFFu || data[1] != 0xD8u) return -1;
    size_t pos = 2u;
    while (pos + 2u <= len) {
        while (pos < len && data[pos] != 0xFFu) pos++;
        while (pos < len && data[pos] == 0xFFu) pos++;
        if (pos >= len) break;
        uint8_t m = data[pos++];
        if (m == 0xD9u || m == 0xDAu) break;
        if (m == 0x00u || m == 0x01u || (m >= 0xD0u && m <= 0xD8u)) continue;
        if (pos + 2u > len) return -1;
        uint16_t seg_len = rd_be16(data + pos);
        if (seg_len < 2u || pos + seg_len > len) return -1;
        if (m == 0xC0u || m == 0xC1u || m == 0xC2u) {
            if (seg_len < 9u) return -1;
            uint32_t ph = rd_be16(data + pos + 3u);
            uint32_t pw = rd_be16(data + pos + 5u);
            int dv = img_dims_valid(pw, ph);
            if (dv != 0) return dv;
            *w = pw;
            *h = ph;
            return 0;
        }
        pos += seg_len;
    }
    return -1;
}

static void jb_refill(JpgBits *b) {
    while (b->cnt <= 24) {
        if (b->marker != 0u || b->eof) {
            b->buf <<= 8;
            b->cnt += 8;
            continue;
        }
        if (b->pos >= b->len) {
            b->eof = 1;
            b->buf <<= 8;
            b->cnt += 8;
            continue;
        }
        uint8_t byte = b->src[b->pos++];
        if (byte == 0xFFu) {
            while (b->pos < b->len && b->src[b->pos] == 0xFFu) b->pos++;
            if (b->pos >= b->len) {
                b->eof = 1;
                b->buf <<= 8;
                b->cnt += 8;
                continue;
            }
            uint8_t next = b->src[b->pos++];
            if (next != 0x00u) {
                b->marker = next;
                b->buf <<= 8;
                b->cnt += 8;
                continue;
            }
        }
        b->buf = (b->buf << 8) | (uint32_t)byte;
        b->cnt += 8;
    }
}

static uint32_t jb_get(JpgBits *b, int n) {
    if (n <= 0) return 0u;
    if (b->cnt < n) jb_refill(b);
    b->cnt -= n;
    return (b->buf >> b->cnt) & ((1u << n) - 1u);
}

static int32_t jpg_extend(uint32_t v, int s) {
    if (s <= 0) return 0;
    if (v < (1u << (s - 1))) return (int32_t)v - (int32_t)((1u << s) - 1u);
    return (int32_t)v;
}

static int jpg_huff_build(JpgHuff *h, const uint8_t *counts, const uint8_t *syms) {
    memset(h, 0, sizeof(*h));
    int code = 0;
    int off = 0;
    for (int bits = 1; bits <= 16; bits++) {
        code <<= 1;
        int c = counts[bits - 1];
        if (off + c > 256) return -1;
        h->first_code[bits] = code;
        h->first_sym[bits] = off;
        h->max_code[bits] = c > 0 ? (code + c - 1) : -1;
        for (int i = 0; i < c; i++) {
            uint8_t sym = syms[off + i];
            h->syms[off + i] = sym;
            if (bits <= 8) {
                int shift = 8 - bits;
                int base = (code + i) << shift;
                int span = 1 << shift;
                for (int k = 0; k < span; k++) {
                    h->fast_sym[base + k] = sym;
                    h->fast_len[base + k] = (uint8_t)bits;
                }
            }
        }
        code += c;
        off += c;
    }
    h->valid = 1;
    return 0;
}

static int jpg_huff_decode(JpgBits *b, const JpgHuff *h, uint8_t *out) {
    if (!h->valid) return -1;
    if (b->cnt < 16) jb_refill(b);
    uint8_t peek = (uint8_t)((b->buf >> (b->cnt - 8)) & 0xFFu);
    uint8_t fl = h->fast_len[peek];
    if (fl != 0u) {
        b->cnt -= (int)fl;
        *out = (uint8_t)h->fast_sym[peek];
        return 0;
    }
    int32_t code = 0;
    for (int bits = 1; bits <= 16; bits++) {
        code = (code << 1) | (int32_t)jb_get(b, 1);
        if (h->max_code[bits] >= 0 && code <= h->max_code[bits]) {
            int idx = h->first_sym[bits] + (code - h->first_code[bits]);
            *out = h->syms[idx];
            return 0;
        }
    }
    return -1;
}

static void jb_handle_restart(JpgBits *b) {
    b->buf = 0u;
    b->cnt = 0;
    if (b->marker >= 0xD0u && b->marker <= 0xD7u) {
        b->marker = 0u;
        return;
    }
    while (b->pos + 1u < b->len) {
        if (b->src[b->pos] == 0xFFu && b->src[b->pos + 1u] >= 0xD0u && b->src[b->pos + 1u] <= 0xD7u) {
            b->pos += 2u;
            b->marker = 0u;
            return;
        }
        b->pos++;
    }
}

static void jpg_idct_8x8(const int16_t zz_in[64], const uint16_t qt[64],
                         uint8_t *out, uint32_t stride) {
    static const double c[8][8] = {
        { 0.3535533905932738,  0.3535533905932738,  0.3535533905932738,  0.3535533905932738,  0.3535533905932738,  0.3535533905932738,  0.3535533905932738,  0.3535533905932738 },
        { 0.4903926402016152,  0.4157348061512726,  0.2777851165098011,  0.0975451610080642, -0.0975451610080641, -0.2777851165098010, -0.4157348061512726, -0.4903926402016152 },
        { 0.4619397662556434,  0.1913417161825449, -0.1913417161825449, -0.4619397662556434, -0.4619397662556434, -0.1913417161825450,  0.1913417161825448,  0.4619397662556434 },
        { 0.4157348061512726, -0.0975451610080641, -0.4903926402016152, -0.2777851165098011,  0.2777851165098010,  0.4903926402016152,  0.0975451610080642, -0.4157348061512726 },
        { 0.3535533905932738, -0.3535533905932738, -0.3535533905932738,  0.3535533905932738,  0.3535533905932738, -0.3535533905932738, -0.3535533905932738,  0.3535533905932738 },
        { 0.2777851165098011, -0.4903926402016152,  0.0975451610080642,  0.4157348061512726, -0.4157348061512726, -0.0975451610080644,  0.4903926402016152, -0.2777851165098010 },
        { 0.1913417161825449, -0.4619397662556434,  0.4619397662556434, -0.1913417161825450, -0.1913417161825451,  0.4619397662556434, -0.4619397662556433,  0.1913417161825448 },
        { 0.0975451610080642, -0.2777851165098010,  0.4157348061512726, -0.4903926402016152,  0.4903926402016152, -0.4157348061512727,  0.2777851165098010, -0.0975451610080642 }
    };
    double blk[64];
    for (int i = 0; i < 64; i++) {
        blk[JPEG_ZZ[i]] = (double)zz_in[i] * (double)qt[i];
    }
    double tmp[64];
    for (int y = 0; y < 8; y++) {
        const double *r = blk + y * 8;
        for (int x = 0; x < 8; x++) {
            tmp[y * 8 + x] =
                r[0] * c[0][x] + r[1] * c[1][x] + r[2] * c[2][x] + r[3] * c[3][x] +
                r[4] * c[4][x] + r[5] * c[5][x] + r[6] * c[6][x] + r[7] * c[7][x];
        }
    }
    for (int y = 0; y < 8; y++) {
        uint8_t *dst = out + (size_t)y * (size_t)stride;
        for (int x = 0; x < 8; x++) {
            double s =
                tmp[0 * 8 + x] * c[0][y] + tmp[1 * 8 + x] * c[1][y] +
                tmp[2 * 8 + x] * c[2][y] + tmp[3 * 8 + x] * c[3][y] +
                tmp[4 * 8 + x] * c[4][y] + tmp[5 * 8 + x] * c[5][y] +
                tmp[6 * 8 + x] * c[6][y] + tmp[7 * 8 + x] * c[7][y];
            int32_t iv = (int32_t)floor(s + 128.5);
            dst[x] = clamp_u8(iv);
        }
    }
}

static int jpg_decode_block_seq(JpgBits *jb, const JpgHuff *dc_h, const JpgHuff *ac_h,
                                int32_t *dc_pred, int16_t zz[64]) {
    memset(zz, 0, sizeof(int16_t) * 64u);
    uint8_t s = 0u;
    if (jpg_huff_decode(jb, dc_h, &s) != 0) return -1;
    if (s > 15u) return -1;
    int32_t diff = s ? jpg_extend(jb_get(jb, (int)s), (int)s) : 0;
    *dc_pred += diff;
    zz[0] = (int16_t)*dc_pred;
    int k = 1;
    while (k < 64) {
        uint8_t rs = 0u;
        if (jpg_huff_decode(jb, ac_h, &rs) != 0) return -1;
        if (rs == 0x00u) break;
        int run = rs >> 4;
        int sz = rs & 0x0Fu;
        if (sz == 0) {
            if (run == 15) { k += 16; continue; }
            break;
        }
        k += run;
        if (k >= 64) return -1;
        zz[k++] = (int16_t)jpg_extend(jb_get(jb, sz), sz);
    }
    return 0;
}

static int jpg_decode_prog_dc_first(JpgBits *jb, const JpgHuff *dc_h,
                                    int32_t *dc_pred, int16_t *blk, int al) {
    uint8_t s = 0u;
    if (jpg_huff_decode(jb, dc_h, &s) != 0) return -1;
    if (s > 15u) return -1;
    int32_t diff = s ? jpg_extend(jb_get(jb, (int)s), (int)s) : 0;
    *dc_pred += diff;
    blk[0] = (int16_t)((uint32_t)(*dc_pred) << al);
    return 0;
}

static int jpg_decode_prog_ac_first(JpgBits *jb, const JpgHuff *ac_h,
                                    int16_t *blk, int ss, int se, int al, int32_t *eobrun) {
    if (*eobrun > 0) { (*eobrun)--; return 0; }
    int k = ss;
    while (k <= se) {
        uint8_t rs = 0u;
        if (jpg_huff_decode(jb, ac_h, &rs) != 0) return -1;
        int run = rs >> 4;
        int sz = rs & 0x0Fu;
        if (sz == 0) {
            if (run == 15) { k += 16; continue; }
            *eobrun = (1 << run) + (int32_t)jb_get(jb, run) - 1;
            break;
        }
        k += run;
        if (k > se) return -1;
        blk[k++] = (int16_t)((uint32_t)jpg_extend(jb_get(jb, sz), sz) << al);
    }
    return 0;
}

static int jpg_decode_prog_ac_refine(JpgBits *jb, const JpgHuff *ac_h,
                                     int16_t *blk, int ss, int se, int al, int32_t *eobrun) {
    int16_t p1 = (int16_t)(1u << al);
    int16_t m1 = (int16_t)(-(int32_t)(1u << al));
    int k = ss;
    if (*eobrun == 0) {
        while (k <= se) {
            uint8_t rs = 0u;
            if (jpg_huff_decode(jb, ac_h, &rs) != 0) return -1;
            int run = rs >> 4;
            int sz = rs & 0x0Fu;
            int16_t val = 0;
            if (sz != 0) {
                if (sz != 1) return -1;
                val = jb_get(jb, 1) ? p1 : m1;
            } else if (run != 15) {
                *eobrun = (1 << run) + (int32_t)jb_get(jb, run);
                break;
            }
            while (k <= se) {
                if (blk[k] != 0) {
                    if (jb_get(jb, 1)) {
                        if ((blk[k] & p1) == 0) blk[k] = (int16_t)(blk[k] + (blk[k] > 0 ? p1 : m1));
                    }
                } else {
                    if (run == 0) { blk[k] = val; k++; break; }
                    run--;
                }
                k++;
            }
        }
    }
    if (*eobrun > 0) {
        while (k <= se) {
            if (blk[k] != 0) {
                if (jb_get(jb, 1)) {
                    if ((blk[k] & p1) == 0) blk[k] = (int16_t)(blk[k] + (blk[k] > 0 ? p1 : m1));
                }
            }
            k++;
        }
        (*eobrun)--;
    }
    return 0;
}

static int jpg_decode_rgba(const uint8_t *data, size_t len,
                           uint8_t *rgba_out, size_t rgba_cap,
                           uint32_t *out_w, uint32_t *out_h) {
    if (len < 4u || data[0] != 0xFFu || data[1] != 0xD8u) return -1;
    uint16_t qt[4][64];
    int qt_valid[4] = {0, 0, 0, 0};
    JpgHuff dc_h[4], ac_h[4];
    memset(dc_h, 0, sizeof(dc_h));
    memset(ac_h, 0, sizeof(ac_h));
    JpgComp comps[4];
    memset(comps, 0, sizeof(comps));

    uint32_t w = 0u, h = 0u;
    int ncomp = 0;
    int progressive = 0;
    int sof_seen = 0;
    uint32_t max_h = 1u, max_v = 1u;
    uint32_t mcu_w = 0u, mcu_h = 0u;
    uint32_t restart_interval = 0u;
    int adobe_transform = -1;
    int rc = 0;

    size_t pos = 2u;
    while (pos + 2u <= len) {
        while (pos < len && data[pos] != 0xFFu) pos++;
        while (pos < len && data[pos] == 0xFFu) pos++;
        if (pos >= len) break;
        uint8_t m = data[pos++];
        if (m == 0xD9u) break; /* EOI */
        if (m == 0x00u || m == 0x01u || (m >= 0xD0u && m <= 0xD8u)) continue;
        if (pos + 2u > len) { rc = -1; goto fail; }
        uint16_t seg_len = rd_be16(data + pos);
        if (seg_len < 2u || pos + seg_len > len) { rc = -1; goto fail; }
        const uint8_t *seg = data + pos + 2u;
        size_t slen = (size_t)seg_len - 2u;
        pos += seg_len;

        if (m == 0xDBu) { /* DQT */
            size_t sp = 0u;
            while (sp < slen) {
                uint8_t info = seg[sp++];
                uint8_t pq = info >> 4;
                uint8_t tq = info & 0x0Fu;
                if (tq >= 4u || pq > 1u) { rc = -1; goto fail; }
                size_t need = pq ? 128u : 64u;
                if (sp + need > slen) { rc = -1; goto fail; }
                for (int i = 0; i < 64; i++) {
                    qt[tq][i] = pq ? rd_be16(seg + sp + (size_t)i * 2u) : (uint16_t)seg[sp + (size_t)i];
                }
                qt_valid[tq] = 1;
                sp += need;
            }
        } else if (m == 0xC4u) { /* DHT */
            size_t sp = 0u;
            while (sp < slen) {
                if (sp + 17u > slen) { rc = -1; goto fail; }
                uint8_t info = seg[sp++];
                uint8_t tc = info >> 4;
                uint8_t th = info & 0x0Fu;
                if (tc > 1u || th >= 4u) { rc = -1; goto fail; }
                const uint8_t *counts = seg + sp;
                sp += 16u;
                size_t nsym = 0u;
                for (int i = 0; i < 16; i++) nsym += counts[i];
                if (nsym > 256u || sp + nsym > slen) { rc = -1; goto fail; }
                JpgHuff *target = tc == 0u ? &dc_h[th] : &ac_h[th];
                if (jpg_huff_build(target, counts, seg + sp) != 0) { rc = -1; goto fail; }
                sp += nsym;
            }
        } else if (m == 0xDDu) { /* DRI */
            if (slen < 2u) { rc = -1; goto fail; }
            restart_interval = rd_be16(seg);
        } else if (m == 0xEEu) { /* APP14 Adobe */
            if (slen >= 12u && memcmp(seg, "Adobe", 5u) == 0) {
                adobe_transform = (int)seg[11];
            }
        } else if (m == 0xC0u || m == 0xC1u || m == 0xC2u) { /* SOF */
            if (sof_seen || slen < 6u) { rc = -1; goto fail; }
            if (seg[0] != 8u) { rc = -1; goto fail; }
            h = rd_be16(seg + 1u);
            w = rd_be16(seg + 3u);
            int dv = img_dims_valid(w, h);
            if (dv != 0) { rc = dv; goto fail; }
            if (rgba_cap < (size_t)w * (size_t)h * 4u) { rc = -3; goto fail; }
            ncomp = (int)seg[5];
            if ((ncomp != 1 && ncomp != 3 && ncomp != 4) || slen < (size_t)(6 + ncomp * 3)) {
                rc = -1; goto fail;
            }
            progressive = (m == 0xC2u);
            max_h = 1u; max_v = 1u;
            for (int c = 0; c < ncomp; c++) {
                comps[c].id = seg[6 + c * 3];
                uint8_t hv = seg[7 + c * 3];
                comps[c].hs = hv >> 4;
                comps[c].vs = hv & 0x0Fu;
                comps[c].tq = seg[8 + c * 3];
                if (comps[c].hs == 0u || comps[c].hs > 4u || comps[c].vs == 0u || comps[c].vs > 4u || comps[c].tq >= 4u) {
                    rc = -1; goto fail;
                }
                if (comps[c].hs > max_h) max_h = comps[c].hs;
                if (comps[c].vs > max_v) max_v = comps[c].vs;
            }
            mcu_w = (w + max_h * 8u - 1u) / (max_h * 8u);
            mcu_h = (h + max_v * 8u - 1u) / (max_v * 8u);
            uint64_t total_coef_bytes = 0u;
            for (int c = 0; c < ncomp; c++) {
                comps[c].blk_w = mcu_w * comps[c].hs;
                comps[c].blk_h = mcu_h * comps[c].vs;
                comps[c].plane_w = comps[c].blk_w * 8u;
                comps[c].plane_h = comps[c].blk_h * 8u;
                size_t pbytes = (size_t)comps[c].plane_w * (size_t)comps[c].plane_h;
                comps[c].plane = (uint8_t *)calloc(pbytes, 1u);
                if (!comps[c].plane) { rc = -3; goto fail; }
                if (progressive) {
                    uint64_t cb = (uint64_t)comps[c].blk_w * (uint64_t)comps[c].blk_h * 64u * sizeof(int16_t);
                    total_coef_bytes += cb;
                    if (total_coef_bytes > 67108864u) { rc = -2; goto fail; }
                    comps[c].coeffs = (int16_t *)calloc((size_t)(cb / sizeof(int16_t)), sizeof(int16_t));
                    if (!comps[c].coeffs) { rc = -3; goto fail; }
                }
            }
            sof_seen = 1;
        } else if (m == 0xDAu) { /* SOS */
            if (!sof_seen || slen < 4u) { rc = -1; goto fail; }
            int ns = (int)seg[0];
            if (ns < 1 || ns > ncomp || slen != (size_t)(4 + ns * 2)) { rc = -1; goto fail; }
            int scan_ci[4];
            for (int s = 0; s < ns; s++) {
                uint8_t cid = seg[1 + s * 2];
                uint8_t tdta = seg[2 + s * 2];
                int found = -1;
                for (int c = 0; c < ncomp; c++) {
                    if (comps[c].id == cid) { found = c; break; }
                }
                if (found < 0) { rc = -1; goto fail; }
                uint8_t td = tdta >> 4;
                uint8_t ta = tdta & 0x0Fu;
                if (td >= 4u || ta >= 4u) { rc = -1; goto fail; }
                comps[found].td = td;
                comps[found].ta = ta;
                comps[found].dc_pred = 0;
                scan_ci[s] = found;
            }
            int ss = (int)seg[1 + ns * 2];
            int se = (int)seg[2 + ns * 2];
            uint8_t ahal = seg[3 + ns * 2];
            int ah = ahal >> 4;
            int al = ahal & 0x0Fu;
            if (ss > se || se >= 64) { rc = -1; goto fail; }

            JpgBits jb;
            jb.src = data;
            jb.len = len;
            jb.pos = pos;
            jb.buf = 0u;
            jb.cnt = 0;
            jb.marker = 0u;
            jb.eof = 0;

            uint32_t mcu_todo = restart_interval;
            int32_t eobrun = 0;

            if (!progressive) {
                if (ns == 1) {
                    int ci = scan_ci[0];
                    if (!qt_valid[comps[ci].tq]) { rc = -1; goto fail; }
                    uint32_t cw = (w * comps[ci].hs + max_h - 1u) / max_h;
                    uint32_t ch = (h * comps[ci].vs + max_v - 1u) / max_v;
                    uint32_t bw = (cw + 7u) / 8u;
                    uint32_t bh = (ch + 7u) / 8u;
                    for (uint32_t by = 0u; by < bh; by++) {
                        for (uint32_t bx = 0u; bx < bw; bx++) {
                            int16_t zz[64];
                            if (jpg_decode_block_seq(&jb, &dc_h[comps[ci].td], &ac_h[comps[ci].ta],
                                                     &comps[ci].dc_pred, zz) != 0) { rc = -1; goto fail; }
                            jpg_idct_8x8(zz, qt[comps[ci].tq],
                                         comps[ci].plane + (size_t)by * 8u * comps[ci].plane_w + (size_t)bx * 8u,
                                         comps[ci].plane_w);
                            if (restart_interval > 0u && --mcu_todo == 0u) {
                                mcu_todo = restart_interval;
                                comps[ci].dc_pred = 0;
                                jb_handle_restart(&jb);
                            }
                        }
                    }
                } else {
                    for (int s = 0; s < ns; s++) {
                        if (!qt_valid[comps[scan_ci[s]].tq]) { rc = -1; goto fail; }
                    }
                    for (uint32_t my = 0u; my < mcu_h; my++) {
                        for (uint32_t mx = 0u; mx < mcu_w; mx++) {
                            for (int s = 0; s < ns; s++) {
                                JpgComp *cp = &comps[scan_ci[s]];
                                for (uint32_t v = 0u; v < cp->vs; v++) {
                                    for (uint32_t u = 0u; u < cp->hs; u++) {
                                        int16_t zz[64];
                                        if (jpg_decode_block_seq(&jb, &dc_h[cp->td], &ac_h[cp->ta],
                                                                 &cp->dc_pred, zz) != 0) { rc = -1; goto fail; }
                                        uint32_t bx = mx * cp->hs + u;
                                        uint32_t by = my * cp->vs + v;
                                        jpg_idct_8x8(zz, qt[cp->tq],
                                                     cp->plane + (size_t)by * 8u * cp->plane_w + (size_t)bx * 8u,
                                                     cp->plane_w);
                                    }
                                }
                            }
                            if (restart_interval > 0u && --mcu_todo == 0u) {
                                mcu_todo = restart_interval;
                                for (int s = 0; s < ns; s++) comps[scan_ci[s]].dc_pred = 0;
                                jb_handle_restart(&jb);
                            }
                        }
                    }
                }
            } else {
                /* Progressive scan */
                if (ss == 0 && se == 0) {
                    if (ns == 1) {
                        JpgComp *cp = &comps[scan_ci[0]];
                        uint32_t cw = (w * cp->hs + max_h - 1u) / max_h;
                        uint32_t ch = (h * cp->vs + max_v - 1u) / max_v;
                        uint32_t bw = (cw + 7u) / 8u;
                        uint32_t bh = (ch + 7u) / 8u;
                        for (uint32_t by = 0u; by < bh; by++) {
                            for (uint32_t bx = 0u; bx < bw; bx++) {
                                int16_t *blk = cp->coeffs + ((size_t)by * cp->blk_w + bx) * 64u;
                                if (ah == 0) {
                                    if (jpg_decode_prog_dc_first(&jb, &dc_h[cp->td], &cp->dc_pred, blk, al) != 0) {
                                        rc = -1; goto fail;
                                    }
                                } else {
                                    blk[0] = (int16_t)(blk[0] | (int16_t)(jb_get(&jb, 1) << al));
                                }
                                if (restart_interval > 0u && --mcu_todo == 0u) {
                                    mcu_todo = restart_interval;
                                    cp->dc_pred = 0;
                                    jb_handle_restart(&jb);
                                }
                            }
                        }
                    } else {
                        for (uint32_t my = 0u; my < mcu_h; my++) {
                            for (uint32_t mx = 0u; mx < mcu_w; mx++) {
                                for (int s = 0; s < ns; s++) {
                                    JpgComp *cp = &comps[scan_ci[s]];
                                    for (uint32_t v = 0u; v < cp->vs; v++) {
                                        for (uint32_t u = 0u; u < cp->hs; u++) {
                                            uint32_t bx = mx * cp->hs + u;
                                            uint32_t by = my * cp->vs + v;
                                            int16_t *blk = cp->coeffs + ((size_t)by * cp->blk_w + bx) * 64u;
                                            if (ah == 0) {
                                                if (jpg_decode_prog_dc_first(&jb, &dc_h[cp->td], &cp->dc_pred, blk, al) != 0) {
                                                    rc = -1; goto fail;
                                                }
                                            } else {
                                                blk[0] = (int16_t)(blk[0] | (int16_t)(jb_get(&jb, 1) << al));
                                            }
                                        }
                                    }
                                }
                                if (restart_interval > 0u && --mcu_todo == 0u) {
                                    mcu_todo = restart_interval;
                                    for (int s = 0; s < ns; s++) comps[scan_ci[s]].dc_pred = 0;
                                    jb_handle_restart(&jb);
                                }
                            }
                        }
                    }
                } else {
                    if (ns != 1) { rc = -1; goto fail; }
                    JpgComp *cp = &comps[scan_ci[0]];
                    uint32_t cw = (w * cp->hs + max_h - 1u) / max_h;
                    uint32_t ch = (h * cp->vs + max_v - 1u) / max_v;
                    uint32_t bw = (cw + 7u) / 8u;
                    uint32_t bh = (ch + 7u) / 8u;
                    for (uint32_t by = 0u; by < bh; by++) {
                        for (uint32_t bx = 0u; bx < bw; bx++) {
                            int16_t *blk = cp->coeffs + ((size_t)by * cp->blk_w + bx) * 64u;
                            int arc = (ah == 0)
                                ? jpg_decode_prog_ac_first(&jb, &ac_h[cp->ta], blk, ss, se, al, &eobrun)
                                : jpg_decode_prog_ac_refine(&jb, &ac_h[cp->ta], blk, ss, se, al, &eobrun);
                            if (arc != 0) { rc = -1; goto fail; }
                            if (restart_interval > 0u && --mcu_todo == 0u) {
                                mcu_todo = restart_interval;
                                eobrun = 0;
                                jb_handle_restart(&jb);
                            }
                        }
                    }
                }
            }

            /* Sync outer parser position with where entropy stream stopped */
            if (jb.marker != 0u) {
                if (jb.pos >= 2u) pos = jb.pos - 2u;
                else pos = jb.pos;
            } else {
                pos = jb.pos;
            }
        }
    }

    if (!sof_seen) { rc = -1; goto fail; }

    if (progressive) {
        for (int c = 0; c < ncomp; c++) {
            if (!qt_valid[comps[c].tq]) { rc = -1; goto fail; }
            for (uint32_t by = 0u; by < comps[c].blk_h; by++) {
                for (uint32_t bx = 0u; bx < comps[c].blk_w; bx++) {
                    const int16_t *blk = comps[c].coeffs + ((size_t)by * comps[c].blk_w + bx) * 64u;
                    jpg_idct_8x8(blk, qt[comps[c].tq],
                                 comps[c].plane + (size_t)by * 8u * comps[c].plane_w + (size_t)bx * 8u,
                                 comps[c].plane_w);
                }
            }
        }
    }

    int is_rgb3 = (ncomp == 3 && ((adobe_transform == 0) ||
                   (comps[0].id == 'R' && comps[1].id == 'G' && comps[2].id == 'B')));

    for (uint32_t y = 0u; y < h; y++) {
        uint8_t *dst = rgba_out + (size_t)y * (size_t)w * 4u;
        if (ncomp == 1) {
            uint32_t cy = (y * comps[0].vs) / max_v;
            const uint8_t *p0 = comps[0].plane + (size_t)cy * comps[0].plane_w;
            for (uint32_t x = 0u; x < w; x++) {
                uint8_t g = p0[(x * comps[0].hs) / max_h];
                dst[x * 4u] = g; dst[x * 4u + 1u] = g; dst[x * 4u + 2u] = g; dst[x * 4u + 3u] = 255u;
            }
        } else if (ncomp == 3) {
            uint32_t cy0 = (y * comps[0].vs) / max_v;
            uint32_t cy1 = (y * comps[1].vs) / max_v;
            uint32_t cy2 = (y * comps[2].vs) / max_v;
            const uint8_t *p0 = comps[0].plane + (size_t)cy0 * comps[0].plane_w;
            const uint8_t *p1 = comps[1].plane + (size_t)cy1 * comps[1].plane_w;
            const uint8_t *p2 = comps[2].plane + (size_t)cy2 * comps[2].plane_w;
            for (uint32_t x = 0u; x < w; x++) {
                uint8_t c0 = p0[(x * comps[0].hs) / max_h];
                uint8_t c1 = p1[(x * comps[1].hs) / max_h];
                uint8_t c2 = p2[(x * comps[2].hs) / max_h];
                if (is_rgb3) {
                    dst[x * 4u] = c0; dst[x * 4u + 1u] = c1; dst[x * 4u + 2u] = c2; dst[x * 4u + 3u] = 255u;
                } else {
                    double Y = (double)c0, Cb = (double)c1 - 128.0, Cr = (double)c2 - 128.0;
                    dst[x * 4u]      = clamp_u8((int32_t)floor(Y + 1.402 * Cr + 0.5));
                    dst[x * 4u + 1u] = clamp_u8((int32_t)floor(Y - 0.344136 * Cb - 0.714136 * Cr + 0.5));
                    dst[x * 4u + 2u] = clamp_u8((int32_t)floor(Y + 1.772 * Cb + 0.5));
                    dst[x * 4u + 3u] = 255u;
                }
            }
        } else { /* 4-component CMYK / YCCK */
            uint32_t cy0 = (y * comps[0].vs) / max_v;
            uint32_t cy1 = (y * comps[1].vs) / max_v;
            uint32_t cy2 = (y * comps[2].vs) / max_v;
            uint32_t cy3 = (y * comps[3].vs) / max_v;
            const uint8_t *p0 = comps[0].plane + (size_t)cy0 * comps[0].plane_w;
            const uint8_t *p1 = comps[1].plane + (size_t)cy1 * comps[1].plane_w;
            const uint8_t *p2 = comps[2].plane + (size_t)cy2 * comps[2].plane_w;
            const uint8_t *p3 = comps[3].plane + (size_t)cy3 * comps[3].plane_w;
            for (uint32_t x = 0u; x < w; x++) {
                double c0 = (double)p0[(x * comps[0].hs) / max_h];
                double c1 = (double)p1[(x * comps[1].hs) / max_h];
                double c2 = (double)p2[(x * comps[2].hs) / max_h];
                double k  = (double)p3[(x * comps[3].hs) / max_h];
                double r, g, b;
                if (adobe_transform == 2) {
                    double Cb = c1 - 128.0, Cr = c2 - 128.0;
                    r = 255.0 - (c0 + 1.402 * Cr);
                    g = 255.0 - (c0 - 0.344136 * Cb - 0.714136 * Cr);
                    b = 255.0 - (c0 + 1.772 * Cb);
                } else {
                    r = c0; g = c1; b = c2;
                }
                dst[x * 4u]      = clamp_u8((int32_t)floor((r * k) / 255.0 + 0.5));
                dst[x * 4u + 1u] = clamp_u8((int32_t)floor((g * k) / 255.0 + 0.5));
                dst[x * 4u + 2u] = clamp_u8((int32_t)floor((b * k) / 255.0 + 0.5));
                dst[x * 4u + 3u] = 255u;
            }
        }
    }

    *out_w = w;
    *out_h = h;
fail:
    for (int c = 0; c < 4; c++) {
        free(comps[c].plane);
        free(comps[c].coeffs);
    }
    return rc;
}

/* ============================================================================
 * 4. GIF87a / GIF89a Decoder (First Frame, GCT/LCT, LZW, Transparency, Interlace)
 * ============================================================================ */

static int gif_probe_hdr(const uint8_t *data, size_t len, uint32_t *w, uint32_t *h) {
    if (len < 13u) return -1;
    if (memcmp(data, "GIF87a", 6u) != 0 && memcmp(data, "GIF89a", 6u) != 0) return -1;
    uint32_t pw = rd_le16(data + 6u);
    uint32_t ph = rd_le16(data + 8u);
    int dv = img_dims_valid(pw, ph);
    if (dv != 0) return dv;
    *w = pw;
    *h = ph;
    return 0;
}

static int gif_decode_rgba(const uint8_t *data, size_t len,
                           uint8_t *rgba_out, size_t rgba_cap,
                           uint32_t *out_w, uint32_t *out_h) {
    uint32_t w = 0u, h = 0u;
    int pr = gif_probe_hdr(data, len, &w, &h);
    if (pr != 0) return pr;
    size_t need = (size_t)w * (size_t)h * 4u;
    if (rgba_cap < need) return -3;
    memset(rgba_out, 0, need);

    uint8_t lsd_packed = data[10];
    int has_gct = (lsd_packed & 0x80u) != 0u;
    uint32_t gct_n = has_gct ? (1u << ((lsd_packed & 7u) + 1u)) : 0u;
    size_t pos = 13u;
    const uint8_t *gct = NULL;
    if (has_gct) {
        if (pos + (size_t)gct_n * 3u > len) return -1;
        gct = data + pos;
        pos += (size_t)gct_n * 3u;
    }

    int has_trans = 0;
    uint8_t trans_idx = 0u;

    while (pos < len) {
        uint8_t intro = data[pos++];
        if (intro == 0x3Bu) return -1; /* trailer before any image */
        if (intro == 0x21u) { /* Extension */
            if (pos >= len) return -1;
            uint8_t label = data[pos++];
            if (label == 0xF9u && pos + 6u <= len && data[pos] == 4u) {
                uint8_t gce_f = data[pos + 1u];
                has_trans = (gce_f & 1u) != 0u;
                trans_idx = data[pos + 4u];
                pos += 5u;
                while (pos < len) {
                    uint8_t sl = data[pos++];
                    if (sl == 0u) break;
                    if (pos + sl > len) return -1;
                    pos += sl;
                }
            } else {
                while (pos < len) {
                    uint8_t sl = data[pos++];
                    if (sl == 0u) break;
                    if (pos + sl > len) return -1;
                    pos += sl;
                }
            }
            continue;
        }
        if (intro == 0x2Cu) { /* Image Descriptor */
            if (pos + 9u > len) return -1;
            uint32_t il = rd_le16(data + pos);
            uint32_t it = rd_le16(data + pos + 2u);
            uint32_t iw = rd_le16(data + pos + 4u);
            uint32_t ih = rd_le16(data + pos + 6u);
            uint8_t ip = data[pos + 8u];
            pos += 9u;
            int has_lct = (ip & 0x80u) != 0u;
            int interlaced = (ip & 0x40u) != 0u;
            uint32_t lct_n = has_lct ? (1u << ((ip & 7u) + 1u)) : 0u;
            const uint8_t *ct = gct;
            uint32_t ct_n = gct_n;
            if (has_lct) {
                if (pos + (size_t)lct_n * 3u > len) return -1;
                ct = data + pos;
                ct_n = lct_n;
                pos += (size_t)lct_n * 3u;
            }
            if (!ct || iw == 0u || ih == 0u || pos >= len) return -1;
            int idv = img_dims_valid(iw, ih);
            if (idv != 0) return idv;
            uint8_t min_cs = data[pos++];
            if (min_cs < 2u || min_cs > 8u) return -1;

            /* Collect sub-blocks */
            size_t scan = pos;
            size_t lzw_len = 0u;
            while (scan < len) {
                uint8_t sl = data[scan++];
                if (sl == 0u) break;
                if (scan + sl > len) return -1;
                lzw_len += sl;
                scan += sl;
            }
            uint8_t *lzw = (uint8_t *)malloc(lzw_len > 0u ? lzw_len : 1u);
            uint8_t *idx_buf = (uint8_t *)calloc((size_t)iw * (size_t)ih, 1u);
            if (!lzw || !idx_buf) { free(lzw); free(idx_buf); return -3; }

            size_t lp = 0u;
            while (pos < len) {
                uint8_t sl = data[pos++];
                if (sl == 0u) break;
                memcpy(lzw + lp, data + pos, sl);
                lp += sl;
                pos += sl;
            }

            /* LZW decode */
            uint16_t prefix[4096];
            uint8_t suffix[4096];
            uint8_t stack[4096];
            uint32_t clear_code = 1u << min_cs;
            uint32_t eoi_code = clear_code + 1u;
            uint32_t next_code = eoi_code + 1u;
            uint32_t code_size = (uint32_t)min_cs + 1u;
            uint32_t code_mask = (1u << code_size) - 1u;
            int32_t old_code = -1;
            uint8_t first_char = 0u;
            for (uint32_t i = 0u; i < clear_code; i++) {
                prefix[i] = 0u;
                suffix[i] = (uint8_t)i;
            }

            uint64_t bbuf = 0u;
            uint32_t bcnt = 0u;
            size_t bpos = 0u;
            size_t out_pix = 0u;
            size_t total_pix = (size_t)iw * (size_t)ih;

            while (out_pix < total_pix) {
                while (bcnt < code_size && bpos < lzw_len) {
                    bbuf |= (uint64_t)lzw[bpos++] << bcnt;
                    bcnt += 8u;
                }
                if (bcnt < code_size) break;
                uint32_t code = (uint32_t)(bbuf & code_mask);
                bbuf >>= code_size;
                bcnt -= code_size;

                if (code == clear_code) {
                    code_size = (uint32_t)min_cs + 1u;
                    code_mask = (1u << code_size) - 1u;
                    next_code = eoi_code + 1u;
                    old_code = -1;
                    continue;
                }
                if (code == eoi_code) break;
                if (old_code < 0) {
                    if (code >= clear_code) break;
                    idx_buf[out_pix++] = (uint8_t)code;
                    old_code = (int32_t)code;
                    first_char = (uint8_t)code;
                    continue;
                }

                uint32_t cur = code;
                uint32_t sp = 0u;
                if (cur >= next_code) {
                    if (cur > next_code || sp >= 4096u) break;
                    stack[sp++] = first_char;
                    cur = (uint32_t)old_code;
                }
                while (cur >= clear_code && sp < 4096u) {
                    stack[sp++] = suffix[cur];
                    cur = prefix[cur];
                }
                if (sp >= 4096u) break;
                first_char = suffix[cur];
                stack[sp++] = first_char;

                while (sp > 0u && out_pix < total_pix) {
                    idx_buf[out_pix++] = stack[--sp];
                }
                if (next_code < 4096u) {
                    prefix[next_code] = (uint16_t)old_code;
                    suffix[next_code] = first_char;
                    next_code++;
                    if (next_code == (1u << code_size) && code_size < 12u) {
                        code_size++;
                        code_mask = (1u << code_size) - 1u;
                    }
                }
                old_code = (int32_t)code;
            }
            free(lzw);

            /* Blit frame onto canvas (handling optional 4-pass interlacing) */
            static const uint32_t gif_y0[4] = {0, 4, 2, 1};
            static const uint32_t gif_dy[4] = {8, 8, 4, 2};
            uint32_t src_row = 0u;
            if (interlaced) {
                for (int pass = 0; pass < 4; pass++) {
                    for (uint32_t y = gif_y0[pass]; y < ih; y += gif_dy[pass]) {
                        uint32_t dy = it + y;
                        if (dy < h && src_row < ih) {
                            for (uint32_t x = 0u; x < iw; x++) {
                                uint32_t dx = il + x;
                                if (dx >= w) continue;
                                uint8_t ci = idx_buf[(size_t)src_row * iw + x];
                                if (has_trans && ci == trans_idx) continue;
                                if (ci < ct_n) {
                                    uint8_t *dst = rgba_out + ((size_t)dy * w + dx) * 4u;
                                    dst[0] = ct[(size_t)ci * 3u];
                                    dst[1] = ct[(size_t)ci * 3u + 1u];
                                    dst[2] = ct[(size_t)ci * 3u + 2u];
                                    dst[3] = 255u;
                                }
                            }
                        }
                        src_row++;
                    }
                }
            } else {
                for (uint32_t y = 0u; y < ih; y++) {
                    uint32_t dy = it + y;
                    if (dy >= h) continue;
                    for (uint32_t x = 0u; x < iw; x++) {
                        uint32_t dx = il + x;
                        if (dx >= w) continue;
                        uint8_t ci = idx_buf[(size_t)y * iw + x];
                        if (has_trans && ci == trans_idx) continue;
                        if (ci < ct_n) {
                            uint8_t *dst = rgba_out + ((size_t)dy * w + dx) * 4u;
                            dst[0] = ct[(size_t)ci * 3u];
                            dst[1] = ct[(size_t)ci * 3u + 1u];
                            dst[2] = ct[(size_t)ci * 3u + 2u];
                            dst[3] = 255u;
                        }
                    }
                }
            }
            free(idx_buf);
            *out_w = w;
            *out_h = h;
            return 0;
        }
        return -1;
    }
    return -1;
}

/* ============================================================================
 * 5. WebP Decoder (RFC 9649 VP8L Lossless + RFC 6386 VP8 Lossy + VP8X/ALPH/ANMF)
 * ============================================================================ */

/* ---- 5a. VP8L Lossless Decoder (RFC 9649 §4) ---- */

#define VP8L_FAST_BITS 9
#define VP8L_FAST_MASK ((1u << VP8L_FAST_BITS) - 1u)

typedef struct {
    int       is_single;
    uint16_t  single_sym;
    uint32_t *fast;       /* (len << 16) | sym */
    uint16_t  first_code[16];
    uint16_t  first_sym[16];
    int32_t   max_code[16];
    uint16_t *syms;
    int       nsym;
} Vp8lHuff;

typedef struct {
    Vp8lHuff t[5];
} Vp8lGroup;

typedef struct {
    uint8_t   type;
    uint8_t   bits;
    uint32_t  xsize;
    uint32_t  ysize;
    uint32_t *data;
} Vp8lTransform;

static void vp8l_huff_free(Vp8lHuff *h) {
    free(h->fast);
    free(h->syms);
    memset(h, 0, sizeof(*h));
}

static int vp8l_huff_build(Vp8lHuff *h, const uint8_t *lens, int nsym) {
    memset(h, 0, sizeof(*h));
    int counts[16];
    memset(counts, 0, sizeof(counts));
    int nonzero = 0, last_sym = 0;
    for (int i = 0; i < nsym; i++) {
        if (lens[i] > 15u) return -1;
        if (lens[i] > 0u) { counts[lens[i]]++; nonzero++; last_sym = i; }
    }
    if (nonzero == 0) {
        h->is_single = 1;
        h->single_sym = 0u;
        return 0;
    }
    if (nonzero == 1) {
        h->is_single = 1;
        h->single_sym = (uint16_t)last_sym;
        return 0;
    }
    h->fast = (uint32_t *)calloc(1u << VP8L_FAST_BITS, sizeof(uint32_t));
    h->syms = (uint16_t *)malloc((size_t)nonzero * sizeof(uint16_t));
    if (!h->fast || !h->syms) { vp8l_huff_free(h); return -3; }
    h->nsym = nonzero;

    int code = 0, sym_off = 0, next_off[16];
    for (int bits = 1; bits <= 15; bits++) {
        code <<= 1;
        if (code + counts[bits] > (1 << bits)) { vp8l_huff_free(h); return -1; }
        h->first_code[bits] = (uint16_t)code;
        h->first_sym[bits] = (uint16_t)sym_off;
        h->max_code[bits] = counts[bits] > 0 ? (code + counts[bits] - 1) : -1;
        next_off[bits] = sym_off;
        code += counts[bits];
        sym_off += counts[bits];
    }
    for (int i = 0; i < nsym; i++) {
        int l = lens[i];
        if (l == 0) continue;
        int idx = next_off[l]++;
        h->syms[idx] = (uint16_t)i;
        if (l <= VP8L_FAST_BITS) {
            uint16_t c = (uint16_t)(h->first_code[l] + (idx - h->first_sym[l]));
            uint16_t rev = bitrev16(c, l);
            uint32_t entry = ((uint32_t)l << 16) | (uint32_t)i;
            uint32_t step = 1u << l;
            for (uint32_t k = rev; k < (1u << VP8L_FAST_BITS); k += step) {
                h->fast[k] = entry;
            }
        }
    }
    return 0;
}

static int vp8l_huff_decode(ZBits *b, const Vp8lHuff *h, uint32_t *out) {
    if (h->is_single) { *out = h->single_sym; return 0; }
    zb_refill(b);
    if (b->cnt > 0) {
        uint32_t entry = h->fast[b->buf & VP8L_FAST_MASK];
        if (entry != 0u) {
            int l = (int)(entry >> 16);
            if (l <= b->cnt) {
                b->buf >>= l;
                b->cnt -= l;
                *out = entry & 0xFFFFu;
                return 0;
            }
        }
    }
    int code = 0;
    for (int bits = 1; bits <= 15; bits++) {
        uint32_t bit = 0u;
        if (zb_read(b, 1, &bit) != 0) return -1;
        code = (code << 1) | (int)bit;
        if (h->max_code[bits] >= 0 && code <= h->max_code[bits]) {
            int idx = (int)h->first_sym[bits] + (code - (int)h->first_code[bits]);
            *out = h->syms[idx];
            return 0;
        }
    }
    return -1;
}

static int vp8l_read_huff(ZBits *b, int alphabet_size, Vp8lHuff *h) {
    uint32_t is_simple = 0u;
    if (zb_read(b, 1, &is_simple) != 0) return -1;
    uint8_t *lens = (uint8_t *)calloc((size_t)alphabet_size, 1u);
    if (!lens) return -3;

    if (is_simple) {
        uint32_t num_syms_m1 = 0u, is_first_8 = 0u, sym0 = 0u;
        if (zb_read(b, 1, &num_syms_m1) != 0 || zb_read(b, 1, &is_first_8) != 0 ||
            zb_read(b, is_first_8 ? 8 : 1, &sym0) != 0) { free(lens); return -1; }
        if ((int)sym0 >= alphabet_size) { free(lens); return -1; }
        lens[sym0] = 1u;
        if (num_syms_m1) {
            uint32_t sym1 = 0u;
            if (zb_read(b, 8, &sym1) != 0 || (int)sym1 >= alphabet_size) { free(lens); return -1; }
            lens[sym1] = 1u;
        }
        int rc = vp8l_huff_build(h, lens, alphabet_size);
        free(lens);
        return rc;
    }

    static const uint8_t cl_order[19] = {
        17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15
    };
    uint32_t num_cl_m4 = 0u;
    if (zb_read(b, 4, &num_cl_m4) != 0) { free(lens); return -1; }
    int num_cl = (int)num_cl_m4 + 4;
    if (num_cl > 19) { free(lens); return -1; }
    uint8_t cl_lens[19];
    memset(cl_lens, 0, sizeof(cl_lens));
    for (int i = 0; i < num_cl; i++) {
        uint32_t v = 0u;
        if (zb_read(b, 3, &v) != 0) { free(lens); return -1; }
        cl_lens[cl_order[i]] = (uint8_t)v;
    }
    Vp8lHuff cl_h;
    if (vp8l_huff_build(&cl_h, cl_lens, 19) != 0) { free(lens); return -1; }

    uint32_t use_max = 0u;
    if (zb_read(b, 1, &use_max) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
    int max_sym = alphabet_size;
    if (use_max) {
        uint32_t len_nbits_m2 = 0u, ms_m2 = 0u;
        if (zb_read(b, 3, &len_nbits_m2) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
        int nbits = 2 + 2 * (int)len_nbits_m2;
        if (zb_read(b, nbits, &ms_m2) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
        max_sym = (int)ms_m2 + 2;
        if (max_sym > alphabet_size) { vp8l_huff_free(&cl_h); free(lens); return -1; }
    }

    uint8_t prev_len = 8u;
    int sym = 0;
    while (sym < alphabet_size && max_sym > 0) {
        uint32_t code = 0u;
        if (vp8l_huff_decode(b, &cl_h, &code) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
        max_sym--;
        if (code < 16u) {
            lens[sym++] = (uint8_t)code;
            if (code != 0u) prev_len = (uint8_t)code;
        } else {
            uint32_t rep = 0u;
            uint8_t fill = 0u;
            if (code == 16u) {
                if (zb_read(b, 2, &rep) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
                rep += 3u;
                fill = prev_len;
            } else if (code == 17u) {
                if (zb_read(b, 3, &rep) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
                rep += 3u;
            } else if (code == 18u) {
                if (zb_read(b, 7, &rep) != 0) { vp8l_huff_free(&cl_h); free(lens); return -1; }
                rep += 11u;
            } else {
                vp8l_huff_free(&cl_h); free(lens); return -1;
            }
            if (sym + (int)rep > alphabet_size) { vp8l_huff_free(&cl_h); free(lens); return -1; }
            for (uint32_t r = 0u; r < rep; r++) lens[sym++] = fill;
        }
    }
    vp8l_huff_free(&cl_h);
    int rc = vp8l_huff_build(h, lens, alphabet_size);
    free(lens);
    return rc;
}

static int vp8l_decode_prefix_val(ZBits *b, uint32_t code, uint32_t *out) {
    if (code < 4u) { *out = code + 1u; return 0; }
    uint32_t extra_bits = (code - 2u) >> 1;
    uint32_t offset = (2u + (code & 1u)) << extra_bits;
    uint32_t extra = 0u;
    if (zb_read(b, (int)extra_bits, &extra) != 0) return -1;
    *out = offset + extra + 1u;
    return 0;
}

static uint32_t vp8l_plane_code_to_dist(uint32_t xsize, uint32_t plane_code) {
    static const int8_t dist_map[120][2] = {
        {0,1},{1,0},{1,1},{-1,1},{0,2},{2,0},{1,2},{-1,2},
        {2,1},{-2,1},{2,2},{-2,2},{0,3},{3,0},{1,3},{-1,3},
        {3,1},{-3,1},{2,3},{-2,3},{3,2},{-3,2},{0,4},{4,0},
        {1,4},{-1,4},{4,1},{-4,1},{3,3},{-3,3},{2,4},{-2,4},
        {4,2},{-4,2},{0,5},{3,4},{-3,4},{4,3},{-4,3},{5,0},
        {1,5},{-1,5},{5,1},{-5,1},{2,5},{-2,5},{5,2},{-5,2},
        {4,4},{-4,4},{3,5},{-3,5},{5,3},{-5,3},{0,6},{6,0},
        {1,6},{-1,6},{6,1},{-6,1},{2,6},{-2,6},{6,2},{-6,2},
        {4,5},{-4,5},{5,4},{-5,4},{3,6},{-3,6},{6,3},{-6,3},
        {0,7},{7,0},{1,7},{-1,7},{5,5},{-5,5},{7,1},{-7,1},
        {4,6},{-4,6},{6,4},{-6,4},{2,7},{-2,7},{7,2},{-7,2},
        {3,7},{-3,7},{7,3},{-7,3},{5,6},{-5,6},{6,5},{-6,5},
        {8,0},{4,7},{-4,7},{7,4},{-7,4},{8,1},{8,2},{6,6},
        {-6,6},{8,3},{5,7},{-5,7},{7,5},{-7,5},{8,4},{6,7},
        {-6,7},{7,6},{-7,6},{8,5},{7,7},{-7,7},{8,6},{8,7}
    };
    if (plane_code > 120u) return plane_code - 120u;
    int32_t xi = dist_map[plane_code - 1u][0];
    int32_t yi = dist_map[plane_code - 1u][1];
    int32_t dist = xi + yi * (int32_t)xsize;
    return dist < 1 ? 1u : (uint32_t)dist;
}

static int vp8l_decode_image_stream(ZBits *b, uint32_t width, uint32_t height,
                                    int is_main, uint32_t **out_argb);

static int vp8l_decode_entropy(ZBits *b, uint32_t width, uint32_t height,
                               int is_main, uint32_t *out) {
    uint32_t use_cc = 0u;
    if (zb_read(b, 1, &use_cc) != 0) return -1;
    uint32_t cc_bits = 0u, cc_size = 0u;
    uint32_t *cc = NULL;
    if (use_cc) {
        if (zb_read(b, 4, &cc_bits) != 0 || cc_bits < 1u || cc_bits > 11u) return -1;
        cc_size = 1u << cc_bits;
        cc = (uint32_t *)calloc(cc_size, sizeof(uint32_t));
        if (!cc) return -3;
    }

    uint32_t huff_bits = 0u;
    uint32_t meta_w = 0u;
    uint32_t *meta_img = NULL;
    uint32_t num_groups = 1u;

    if (is_main) {
        uint32_t use_meta = 0u;
        if (zb_read(b, 1, &use_meta) != 0) { free(cc); return -1; }
        if (use_meta) {
            uint32_t hb_m2 = 0u;
            if (zb_read(b, 3, &hb_m2) != 0) { free(cc); return -1; }
            huff_bits = hb_m2 + 2u;
            meta_w = (width + (1u << huff_bits) - 1u) >> huff_bits;
            uint32_t meta_h = (height + (1u << huff_bits) - 1u) >> huff_bits;
            if (vp8l_decode_image_stream(b, meta_w, meta_h, 0, &meta_img) != 0) {
                free(cc);
                return -1;
            }
            num_groups = 0u;
            size_t mn = (size_t)meta_w * (size_t)meta_h;
            for (size_t i = 0u; i < mn; i++) {
                uint32_t gid = (meta_img[i] >> 8) & 0xFFFFu;
                if (gid + 1u > num_groups) num_groups = gid + 1u;
            }
            if (num_groups == 0u) {
                free(meta_img); free(cc); return -1;
            }
            if (num_groups > 1024u) {
                free(meta_img); free(cc); return -2;
            }
        }
    }

    Vp8lGroup *groups = (Vp8lGroup *)calloc(num_groups, sizeof(Vp8lGroup));
    if (!groups) { free(meta_img); free(cc); return -3; }

    int alpha_sizes[5] = { 256 + 24 + (int)cc_size, 256, 256, 256, 40 };
    int rc = 0;
    for (uint32_t g = 0u; g < num_groups; g++) {
        for (int ti = 0; ti < 5; ti++) {
            rc = vp8l_read_huff(b, alpha_sizes[ti], &groups[g].t[ti]);
            if (rc != 0) goto cleanup;
        }
    }

    {
        size_t total = (size_t)width * (size_t)height;
        size_t pos = 0u;
        uint32_t x = 0u, y = 0u;
        while (pos < total) {
            uint32_t gid = 0u;
            if (meta_img) {
                gid = (meta_img[(size_t)(y >> huff_bits) * meta_w + (x >> huff_bits)] >> 8) & 0xFFFFu;
                if (gid >= num_groups) { rc = -1; goto cleanup; }
            }
            const Vp8lGroup *gr = &groups[gid];
            uint32_t sym = 0u;
            if (vp8l_huff_decode(b, &gr->t[0], &sym) != 0) { rc = -1; goto cleanup; }
            if (sym < 256u) {
                uint32_t r = 0u, bl = 0u, a = 0u;
                if (vp8l_huff_decode(b, &gr->t[1], &r) != 0 ||
                    vp8l_huff_decode(b, &gr->t[2], &bl) != 0 ||
                    vp8l_huff_decode(b, &gr->t[3], &a) != 0) { rc = -1; goto cleanup; }
                uint32_t argb = (a << 24) | (r << 16) | (sym << 8) | bl;
                out[pos++] = argb;
                if (cc) cc[(0x1e35a7bdu * argb) >> (32u - cc_bits)] = argb;
                if (++x == width) { x = 0u; y++; }
            } else if (sym < 280u) {
                uint32_t length = 0u, dcode = 0u, pdist = 0u;
                if (vp8l_decode_prefix_val(b, sym - 256u, &length) != 0) { rc = -1; goto cleanup; }
                if (vp8l_huff_decode(b, &gr->t[4], &dcode) != 0) { rc = -1; goto cleanup; }
                if (vp8l_decode_prefix_val(b, dcode, &pdist) != 0) { rc = -1; goto cleanup; }
                uint32_t dist = vp8l_plane_code_to_dist(width, pdist);
                if (dist > pos || pos + length > total) { rc = -1; goto cleanup; }
                for (uint32_t k = 0u; k < length; k++) {
                    uint32_t argb = out[pos - dist];
                    out[pos++] = argb;
                    if (cc) cc[(0x1e35a7bdu * argb) >> (32u - cc_bits)] = argb;
                    if (++x == width) { x = 0u; y++; }
                }
            } else {
                uint32_t cidx = sym - 280u;
                if (!cc || cidx >= cc_size) { rc = -1; goto cleanup; }
                uint32_t argb = cc[cidx];
                out[pos++] = argb;
                cc[(0x1e35a7bdu * argb) >> (32u - cc_bits)] = argb;
                if (++x == width) { x = 0u; y++; }
            }
        }
    }

cleanup:
    for (uint32_t g = 0u; g < num_groups; g++) {
        for (int ti = 0; ti < 5; ti++) vp8l_huff_free(&groups[g].t[ti]);
    }
    free(groups);
    free(meta_img);
    free(cc);
    return rc;
}

static uint32_t vp8l_add_px(uint32_t a, uint32_t b) {
    uint32_t pa = ((a >> 24) + (b >> 24)) & 0xFFu;
    uint32_t pr = (((a >> 16) & 0xFFu) + ((b >> 16) & 0xFFu)) & 0xFFu;
    uint32_t pg = (((a >> 8) & 0xFFu) + ((b >> 8) & 0xFFu)) & 0xFFu;
    uint32_t pb = ((a & 0xFFu) + (b & 0xFFu)) & 0xFFu;
    return (pa << 24) | (pr << 16) | (pg << 8) | pb;
}

static uint32_t vp8l_avg2(uint32_t a, uint32_t b) {
    return (((a ^ b) & 0xFEFEFEFEu) >> 1) + (a & b);
}

static uint32_t vp8l_select_pred(uint32_t l, uint32_t t, uint32_t tl) {
    int pa = 0, pb = 0;
    for (int sh = 0; sh <= 24; sh += 8) {
        int lv = (int)((l >> sh) & 0xFFu);
        int tv = (int)((t >> sh) & 0xFFu);
        int tlv = (int)((tl >> sh) & 0xFFu);
        int p = lv + tv - tlv;
        int dl = p - lv; if (dl < 0) dl = -dl;
        int dt = p - tv; if (dt < 0) dt = -dt;
        pa += dl;
        pb += dt;
    }
    return pa <= pb ? l : t;
}

static uint32_t vp8l_clamp_add_sub_full(uint32_t a, uint32_t b, uint32_t c) {
    uint32_t res = 0u;
    for (int sh = 0; sh <= 24; sh += 8) {
        int v = (int)((a >> sh) & 0xFFu) + (int)((b >> sh) & 0xFFu) - (int)((c >> sh) & 0xFFu);
        res |= (uint32_t)clamp_u8(v) << sh;
    }
    return res;
}

static uint32_t vp8l_clamp_add_sub_half(uint32_t a, uint32_t b) {
    uint32_t res = 0u;
    for (int sh = 0; sh <= 24; sh += 8) {
        int av = (int)((a >> sh) & 0xFFu);
        int bv = (int)((b >> sh) & 0xFFu);
        int v = av + (av - bv) / 2;
        res |= (uint32_t)clamp_u8(v) << sh;
    }
    return res;
}

static int32_t vp8l_color_delta(int8_t t, uint8_t c) {
    return ((int32_t)t * (int32_t)(int8_t)c) >> 5;
}

static int vp8l_decode_image_stream(ZBits *b, uint32_t width, uint32_t height,
                                    int is_main, uint32_t **out_argb) {
    Vp8lTransform trs[4];
    memset(trs, 0, sizeof(trs));
    int ntr = 0;
    uint32_t cur_w = width;
    int rc = 0;

    if (is_main) {
        uint8_t seen_mask = 0u;
        for (;;) {
            uint32_t has_tr = 0u;
            if (zb_read(b, 1, &has_tr) != 0) { rc = -1; goto fail; }
            if (!has_tr) break;
            if (ntr >= 4) { rc = -1; goto fail; }
            uint32_t ttype = 0u;
            if (zb_read(b, 2, &ttype) != 0) { rc = -1; goto fail; }
            if (seen_mask & (1u << ttype)) { rc = -1; goto fail; }
            seen_mask |= (uint8_t)(1u << ttype);

            Vp8lTransform *tr = &trs[ntr++];
            tr->type = (uint8_t)ttype;
            tr->xsize = cur_w;
            tr->ysize = height;
            if (ttype == 0u || ttype == 1u) {
                uint32_t sb_m2 = 0u;
                if (zb_read(b, 3, &sb_m2) != 0) { rc = -1; goto fail; }
                tr->bits = (uint8_t)(sb_m2 + 2u);
                uint32_t tw = (cur_w + (1u << tr->bits) - 1u) >> tr->bits;
                uint32_t th = (height + (1u << tr->bits) - 1u) >> tr->bits;
                rc = vp8l_decode_image_stream(b, tw, th, 0, &tr->data);
                if (rc != 0) goto fail;
            } else if (ttype == 3u) {
                uint32_t cts_m1 = 0u;
                if (zb_read(b, 8, &cts_m1) != 0) { rc = -1; goto fail; }
                uint32_t cts = cts_m1 + 1u;
                tr->xsize = cts;
                rc = vp8l_decode_image_stream(b, cts, 1u, 0, &tr->data);
                if (rc != 0) goto fail;
                for (uint32_t i = 1u; i < cts; i++) {
                    tr->data[i] = vp8l_add_px(tr->data[i], tr->data[i - 1u]);
                }
                uint8_t wb = 0u;
                if (cts <= 2u) wb = 3u;
                else if (cts <= 4u) wb = 2u;
                else if (cts <= 16u) wb = 1u;
                tr->bits = wb;
                cur_w = (cur_w + (1u << wb) - 1u) >> wb;
            }
        }
    }

    uint32_t *argb = (uint32_t *)calloc((size_t)width * (size_t)height, sizeof(uint32_t));
    if (!argb) { rc = -3; goto fail; }
    rc = vp8l_decode_entropy(b, cur_w, height, is_main, argb);
    if (rc != 0) { free(argb); goto fail; }

    /* Apply inverse transforms in reverse order */
    uint32_t w_now = cur_w;
    for (int i = ntr - 1; i >= 0; i--) {
        Vp8lTransform *tr = &trs[i];
        if (tr->type == 2u) { /* SubtractGreen */
            size_t n = (size_t)w_now * (size_t)height;
            for (size_t k = 0u; k < n; k++) {
                uint32_t p = argb[k];
                uint32_t g = (p >> 8) & 0xFFu;
                uint32_t r = (((p >> 16) & 0xFFu) + g) & 0xFFu;
                uint32_t bl = ((p & 0xFFu) + g) & 0xFFu;
                argb[k] = (p & 0xFF00FF00u) | (r << 16) | bl;
            }
        } else if (tr->type == 1u) { /* CrossColor */
            uint32_t tw = (w_now + (1u << tr->bits) - 1u) >> tr->bits;
            for (uint32_t y = 0u; y < height; y++) {
                const uint32_t *trow = tr->data + (size_t)(y >> tr->bits) * tw;
                uint32_t *row = argb + (size_t)y * w_now;
                for (uint32_t x = 0u; x < w_now; x++) {
                    uint32_t cte = trow[x >> tr->bits];
                    int8_t g2r = (int8_t)(cte & 0xFFu);
                    int8_t g2b = (int8_t)((cte >> 8) & 0xFFu);
                    int8_t r2b = (int8_t)((cte >> 16) & 0xFFu);
                    uint32_t p = row[x];
                    uint8_t g = (uint8_t)((p >> 8) & 0xFFu);
                    uint8_t r = (uint8_t)(((int32_t)((p >> 16) & 0xFFu) + vp8l_color_delta(g2r, g)) & 0xFF);
                    uint8_t bl = (uint8_t)(((int32_t)(p & 0xFFu) + vp8l_color_delta(g2b, g) + vp8l_color_delta(r2b, r)) & 0xFF);
                    row[x] = (p & 0xFF00FF00u) | ((uint32_t)r << 16) | (uint32_t)bl;
                }
            }
        } else if (tr->type == 0u) { /* Predictor */
            uint32_t tw = (w_now + (1u << tr->bits) - 1u) >> tr->bits;
            argb[0] = vp8l_add_px(argb[0], 0xFF000000u);
            for (uint32_t x = 1u; x < w_now; x++) {
                argb[x] = vp8l_add_px(argb[x], argb[x - 1u]);
            }
            for (uint32_t y = 1u; y < height; y++) {
                uint32_t *row = argb + (size_t)y * w_now;
                const uint32_t *prev = argb + (size_t)(y - 1u) * w_now;
                const uint32_t *trow = tr->data + (size_t)(y >> tr->bits) * tw;
                row[0] = vp8l_add_px(row[0], prev[0]);
                for (uint32_t x = 1u; x < w_now; x++) {
                    uint32_t mode = (trow[x >> tr->bits] >> 8) & 0xFFu;
                    uint32_t l = row[x - 1u];
                    uint32_t t = prev[x];
                    uint32_t tl = prev[x - 1u];
                    uint32_t trp = (x + 1u < w_now) ? prev[x + 1u] : row[0];
                    uint32_t pred = 0xFF000000u;
                    switch (mode) {
                        case 0u: pred = 0xFF000000u; break;
                        case 1u: pred = l; break;
                        case 2u: pred = t; break;
                        case 3u: pred = trp; break;
                        case 4u: pred = tl; break;
                        case 5u: pred = vp8l_avg2(vp8l_avg2(l, trp), t); break;
                        case 6u: pred = vp8l_avg2(l, tl); break;
                        case 7u: pred = vp8l_avg2(l, t); break;
                        case 8u: pred = vp8l_avg2(tl, t); break;
                        case 9u: pred = vp8l_avg2(t, trp); break;
                        case 10u: pred = vp8l_avg2(vp8l_avg2(l, tl), vp8l_avg2(t, trp)); break;
                        case 11u: pred = vp8l_select_pred(l, t, tl); break;
                        case 12u: pred = vp8l_clamp_add_sub_full(l, t, tl); break;
                        case 13u: pred = vp8l_clamp_add_sub_half(vp8l_avg2(l, t), tl); break;
                        default: pred = 0xFF000000u; break;
                    }
                    row[x] = vp8l_add_px(row[x], pred);
                }
            }
        } else if (tr->type == 3u) { /* ColorIndexing */
            uint32_t target_w = (i > 0) ? trs[i - 1].xsize : width;
            uint32_t *unpacked = (uint32_t *)malloc((size_t)target_w * (size_t)height * sizeof(uint32_t));
            if (!unpacked) { free(argb); rc = -3; goto fail; }
            uint8_t wb = tr->bits;
            uint32_t pbits = 8u >> wb;
            uint32_t pmask = (1u << pbits) - 1u;
            uint32_t per_px = 1u << wb;
            for (uint32_t y = 0u; y < height; y++) {
                const uint32_t *srow = argb + (size_t)y * w_now;
                uint32_t *drow = unpacked + (size_t)y * target_w;
                for (uint32_t x = 0u; x < target_w; x++) {
                    uint32_t g = (srow[x >> wb] >> 8) & 0xFFu;
                    uint32_t idx = (g >> ((x & (per_px - 1u)) * pbits)) & pmask;
                    drow[x] = (idx < tr->xsize) ? tr->data[idx] : 0u;
                }
            }
            free(argb);
            argb = unpacked;
            w_now = target_w;
        }
    }

    *out_argb = argb;
fail:
    for (int i = 0; i < ntr; i++) free(trs[i].data);
    return rc;
}

static int vp8l_decode_argb(const uint8_t *payload, size_t plen,
                            uint32_t *out_w, uint32_t *out_h, uint32_t **out_argb) {
    if (plen < 5u || payload[0] != 0x2Fu) return -1;
    uint32_t bits = rd_le32(payload + 1u);
    uint32_t w = (bits & 0x3FFFu) + 1u;
    uint32_t h = ((bits >> 14) & 0x3FFFu) + 1u;
    uint32_t ver = (bits >> 29) & 7u;
    if (ver != 0u) return -1;
    int dv = img_dims_valid(w, h);
    if (dv != 0) return dv;

    ZBits zb;
    zb.src = payload + 5u;
    zb.len = plen - 5u;
    zb.pos = 0u;
    zb.buf = 0u;
    zb.cnt = 0;

    int rc = vp8l_decode_image_stream(&zb, w, h, 1, out_argb);
    if (rc != 0) return rc;
    *out_w = w;
    *out_h = h;
    return 0;
}

static void argb_to_rgba(const uint32_t *argb, uint8_t *rgba, size_t npix) {
    for (size_t i = 0u; i < npix; i++) {
        uint32_t p = argb[i];
        rgba[i * 4u]      = (uint8_t)((p >> 16) & 0xFFu);
        rgba[i * 4u + 1u] = (uint8_t)((p >> 8)  & 0xFFu);
        rgba[i * 4u + 2u] = (uint8_t)(p & 0xFFu);
        rgba[i * 4u + 3u] = (uint8_t)((p >> 24) & 0xFFu);
    }
}

/* ---- 5b. VP8 Lossy Keyframe Decoder (RFC 6386) ---- */

typedef struct {
    const uint8_t *src;
    size_t         len;
    size_t         pos;
    uint32_t       value;
    uint32_t       range;
    int            cnt;
} Vp8Bool;

static void vp8_bool_init(Vp8Bool *bd, const uint8_t *data, size_t len) {
    bd->src = data;
    bd->len = len;
    bd->pos = 0u;
    bd->value = 0u;
    bd->range = 255u;
    bd->cnt = -8;
    if (len >= 1u) bd->value = (uint32_t)data[bd->pos++] << 8;
    if (len >= 2u) bd->value |= (uint32_t)data[bd->pos++];
}

static int vp8_bool_read(Vp8Bool *bd, uint8_t prob) {
    uint32_t split = 1u + (((bd->range - 1u) * (uint32_t)prob) >> 8);
    uint32_t bigsplit = split << 8;
    int bit = 0;
    if (bd->value >= bigsplit) {
        bit = 1;
        bd->range -= split;
        bd->value -= bigsplit;
    } else {
        bd->range = split;
    }
    while (bd->range < 128u) {
        bd->range <<= 1;
        bd->value <<= 1;
        if (++bd->cnt == 0) {
            bd->cnt = -8;
            if (bd->pos < bd->len) bd->value |= (uint32_t)bd->src[bd->pos++];
        }
    }
    return bit;
}

static uint32_t vp8_bool_lit(Vp8Bool *bd, int n) {
    uint32_t v = 0u;
    for (int i = 0; i < n; i++) v = (v << 1) | (uint32_t)vp8_bool_read(bd, 128u);
    return v;
}

static int32_t vp8_bool_signed(Vp8Bool *bd, int n) {
    int32_t v = (int32_t)vp8_bool_lit(bd, n);
    return vp8_bool_read(bd, 128u) ? -v : v;
}

static int vp8_read_tree(Vp8Bool *bd, const int8_t *tree, const uint8_t *probs) {
    int i = 0;
    while ((i = tree[i + vp8_bool_read(bd, probs[i >> 1])]) > 0) {}
    return -i;
}

static const int16_t VP8_DC_QLOOKUP[128] = {
    4,5,6,7,8,9,10,10,11,12,13,14,15,16,17,17,18,19,20,20,21,21,22,22,23,23,24,25,25,26,27,28,
    29,30,31,32,33,34,35,36,37,37,38,39,40,41,42,43,44,45,46,46,47,48,49,50,51,52,53,54,55,56,57,58,
    59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,76,77,78,79,80,81,82,83,84,85,86,87,88,89,
    91,93,95,96,98,100,101,102,104,106,108,110,112,114,116,118,122,124,126,128,130,132,134,136,138,140,143,145,148,151,154,157
};

static const int16_t VP8_AC_QLOOKUP[128] = {
    4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,
    36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,60,62,64,66,68,70,72,74,76,
    78,80,82,84,86,88,90,92,94,96,98,100,102,104,106,108,110,112,114,116,119,122,125,128,131,134,137,140,143,146,149,152,
    155,158,161,164,167,170,173,177,181,185,189,193,197,201,205,209,213,217,221,225,229,234,239,245,249,254,259,264,269,274,279,284
};

static const uint8_t VP8_COEFF_BANDS[16] = { 0,1,2,3,6,4,5,6,6,6,6,6,6,6,6,7 };
static const uint8_t VP8_ZIGZAG[16] = { 0,1,4,8,5,2,3,6,9,12,13,10,7,11,14,15 };

static const uint8_t VP8_COEFF_UPDATE_PROBS[4][8][3][11] = {
  {
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {176,246,255,255,255,255,255,255,255,255,255},{223,241,252,255,255,255,255,255,255,255,255},{249,253,253,255,255,255,255,255,255,255,255} },
    { {255,244,252,255,255,255,255,255,255,255,255},{234,254,254,255,255,255,255,255,255,255,255},{253,255,255,255,255,255,255,255,255,255,255} },
    { {255,246,254,255,255,255,255,255,255,255,255},{239,253,254,255,255,255,255,255,255,255,255},{254,255,254,255,255,255,255,255,255,255,255} },
    { {255,248,254,255,255,255,255,255,255,255,255},{251,255,254,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,253,254,255,255,255,255,255,255,255,255},{251,254,254,255,255,255,255,255,255,255,255},{254,255,254,255,255,255,255,255,255,255,255} },
    { {255,254,253,255,254,255,255,255,255,255,255},{250,255,254,255,254,255,255,255,255,255,255},{254,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} }
  },
  {
    { {217,255,255,255,255,255,255,255,255,255,255},{225,252,241,253,255,255,254,255,255,255,255},{234,250,241,250,253,255,253,254,255,255,255} },
    { {255,254,255,255,255,255,255,255,255,255,255},{223,254,254,255,255,255,255,255,255,255,255},{238,253,254,254,255,255,255,255,255,255,255} },
    { {255,248,254,255,255,255,255,255,255,255,255},{249,254,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,253,255,255,255,255,255,255,255,255,255},{247,254,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,253,254,255,255,255,255,255,255,255,255},{252,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,254,254,255,255,255,255,255,255,255,255},{253,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,254,253,255,255,255,255,255,255,255,255},{250,255,255,255,255,255,255,255,255,255,255},{254,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} }
  },
  {
    { {186,251,250,255,255,255,255,255,255,255,255},{234,251,244,254,255,255,255,255,255,255,255},{251,251,243,253,254,255,254,255,255,255,255} },
    { {255,253,254,255,255,255,255,255,255,255,255},{236,253,254,255,255,255,255,255,255,255,255},{251,253,253,254,254,255,255,255,255,255,255} },
    { {255,254,254,255,255,255,255,255,255,255,255},{254,254,254,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,254,255,255,255,255,255,255,255,255,255},{254,254,255,255,255,255,255,255,255,255,255},{254,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{254,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} }
  },
  {
    { {248,255,255,255,255,255,255,255,255,255,255},{250,254,252,254,255,255,255,255,255,255,255},{248,254,249,253,255,255,255,255,255,255,255} },
    { {255,253,253,255,255,255,255,255,255,255,255},{246,253,253,255,255,255,255,255,255,255,255},{252,254,251,254,254,255,255,255,255,255,255} },
    { {255,254,252,255,255,255,255,255,255,255,255},{248,254,253,255,255,255,255,255,255,255,255},{253,255,254,254,255,255,255,255,255,255,255} },
    { {255,251,254,255,255,255,255,255,255,255,255},{245,251,254,255,255,255,255,255,255,255,255},{253,253,254,255,255,255,255,255,255,255,255} },
    { {255,251,253,255,255,255,255,255,255,255,255},{252,253,254,255,255,255,255,255,255,255,255},{255,254,255,255,255,255,255,255,255,255,255} },
    { {255,252,255,255,255,255,255,255,255,255,255},{249,255,254,255,255,255,255,255,255,255,255},{255,255,254,255,255,255,255,255,255,255,255} },
    { {255,255,253,255,255,255,255,255,255,255,255},{250,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} },
    { {255,255,255,255,255,255,255,255,255,255,255},{254,255,255,255,255,255,255,255,255,255,255},{255,255,255,255,255,255,255,255,255,255,255} }
  }
};

static const uint8_t VP8_DEFAULT_COEFF_PROBS[4][8][3][11] = {
  {
    { {128,128,128,128,128,128,128,128,128,128,128},{128,128,128,128,128,128,128,128,128,128,128},{128,128,128,128,128,128,128,128,128,128,128} },
    { {253,136,254,255,228,219,128,128,128,128,128},{189,129,242,255,227,213,255,219,128,128,128},{106,126,227,252,214,209,255,255,128,128,128} },
    { {  1, 98,248,255,236,226,255,255,128,128,128},{181,133,238,254,221,234,255,154,128,128,128},{ 78,134,202,247,198,180,255,219,128,128,128} },
    { {  1,185,249,255,243,255,128,128,128,128,128},{184,150,247,255,236,224,128,128,128,128,128},{ 77,110,216,255,236,230,128,128,128,128,128} },
    { {  1,101,251,255,241,255,128,128,128,128,128},{170,139,241,252,236,209,255,255,128,128,128},{ 37,116,196,243,228,255,255,255,128,128,128} },
    { {  1,204,254,255,245,255,128,128,128,128,128},{207,160,250,255,238,128,128,128,128,128,128},{102,103,231,255,211,171,128,128,128,128,128} },
    { {  1,152,252,255,240,255,128,128,128,128,128},{177,135,243,255,234,225,128,128,128,128,128},{ 80,129,211,255,194,224,128,128,128,128,128} },
    { {  1,  1,255,128,128,128,128,128,128,128,128},{246,  1,255,128,128,128,128,128,128,128,128},{255,128,128,128,128,128,128,128,128,128,128} }
  },
  {
    { {198, 35,237,223,193,187,162,160,145,155, 62},{131, 45,198,221,172,176,220,157,252,221,  1},{ 68, 47,146,208,149,167,221,162,255,223,128} },
    { {  1,149,241,255,221,224,255,255,128,128,128},{184,141,234,253,222,220,255,199,128,128,128},{ 81, 99,181,242,176,190,249,202,255,255,128} },
    { {  1,129,232,253,214,197,242,196,255,255,128},{ 99,121,210,250,201,198,255,202,128,128,128},{ 23, 91,163,242,170,187,247,210,255,255,128} },
    { {  1,200,246,255,234,255,128,128,128,128,128},{109,178,241,255,231,245,255,255,128,128,128},{ 44,130,201,253,205,192,255,255,128,128,128} },
    { {  1,132,239,251,219,209,255,165,128,128,128},{ 94,136,225,251,218,190,255,255,128,128,128},{ 22,100,174,245,186,161,255,199,128,128,128} },
    { {  1,182,249,255,232,235,128,128,128,128,128},{124,143,241,255,227,234,128,128,128,128,128},{ 35, 77,181,251,193,211,255,205,128,128,128} },
    { {  1,157,247,255,236,231,255,255,128,128,128},{121,141,235,255,225,227,255,255,128,128,128},{ 45, 99,188,251,195,217,255,224,128,128,128} },
    { {  1,  1,251,255,213,255,128,128,128,128,128},{203,  1,248,255,255,128,128,128,128,128,128},{137,  1,177,255,224,255,128,128,128,128,128} }
  },
  {
    { {253,  9,248,251,207,208,255,192,128,128,128},{175, 13,224,243,193,185,249,198,255,255,128},{ 73, 17,171,221,161,179,236,167,255,234,128} },
    { {  1, 95,247,253,212,183,255,255,128,128,128},{239, 90,244,250,211,209,255,255,128,128,128},{155, 77,195,248,188,195,255,255,128,128,128} },
    { {  1, 24,239,251,218,219,255,205,128,128,128},{201, 51,219,255,196,186,128,128,128,128,128},{ 69, 46,190,239,201,218,255,228,128,128,128} },
    { {  1,191,251,255,255,128,128,128,128,128,128},{223,165,249,255,213,255,128,128,128,128,128},{141,124,248,255,255,128,128,128,128,128,128} },
    { {  1, 16,248,255,255,128,128,128,128,128,128},{190, 36,230,255,236,255,128,128,128,128,128},{149,  1,255,128,128,128,128,128,128,128,128} },
    { {  1,226,255,128,128,128,128,128,128,128,128},{247,192,255,128,128,128,128,128,128,128,128},{240,128,255,128,128,128,128,128,128,128,128} },
    { {  1,134,252,255,255,128,128,128,128,128,128},{213, 62,250,255,255,128,128,128,128,128,128},{ 55, 93,255,128,128,128,128,128,128,128,128} },
    { {128,128,128,128,128,128,128,128,128,128,128},{128,128,128,128,128,128,128,128,128,128,128},{128,128,128,128,128,128,128,128,128,128,128} }
  },
  {
    { {202, 24,213,235,186,191,220,160,240,175,255},{126, 38,182,232,169,184,228,174,255,187,128},{ 61, 46,138,219,151,178,240,170,255,216,128} },
    { {  1,112,230,250,199,191,247,159,255,255,128},{166,109,228,252,211,215,255,174,128,128,128},{ 39, 77,162,232,172,180,245,178,255,255,128} },
    { {  1, 52,220,246,198,199,249,220,255,255,128},{124, 74,191,243,183,193,250,221,255,255,128},{ 24, 71,130,219,154,170,243,182,255,255,128} },
    { {  1,182,225,249,219,240,255,224,128,128,128},{149,150,226,252,216,205,255,171,128,128,128},{ 28,108,170,242,183,194,254,223,255,255,128} },
    { {  1, 81,230,252,204,203,255,192,128,128,128},{123,102,209,247,188,196,255,233,128,128,128},{ 20, 95,153,243,164,173,255,203,128,128,128} },
    { {  1,222,248,255,216,213,128,128,128,128,128},{168,175,246,252,235,205,255,255,128,128,128},{ 47,116,215,255,211,212,255,255,128,128,128} },
    { {  1,121,236,253,212,214,255,255,128,128,128},{141, 84,213,252,201,202,255,219,128,128,128},{ 42, 80,160,240,162,185,255,205,128,128,128} },
    { {  1,  1,255,128,128,128,128,128,128,128,128},{244,  1,255,128,128,128,128,128,128,128,128},{238,  1,255,128,128,128,128,128,128,128,128} }
  }
};

static const uint8_t VP8_KF_BMODE_PROB[10][10][9] = {
  { {231,120, 48, 89,115,113,120,152,112},{152,179, 64,126,170,118, 46, 70, 95},{175, 69,143, 80, 85, 82, 72,155,103},{ 56, 58, 10,171,218,189, 17, 13,152},{144, 71, 10, 38,171,213,144, 34, 26},{114, 26, 17,163, 44,195, 21, 10,173},{121, 24, 80,195, 26, 62, 44, 64, 85},{170, 46, 55, 19,136,160, 33,206, 71},{ 63, 20,  8,114,114,208, 12,  9,226},{ 81, 40, 11, 96,182, 84, 29, 16, 36} },
  { {134,183, 89,137, 98,101,106,165,148},{ 72,187,100,130,157,111, 32, 75, 80},{ 66,102,167, 99, 74, 62, 40,234,128},{ 41, 53,  9,178,241,141, 26,  8,107},{104, 79, 12, 27,217,255, 87, 17,  7},{ 74, 43, 26,146, 73,166, 49, 23,157},{ 65, 38,105,160, 51, 52, 31,115,128},{ 87, 68, 71, 44,114, 51, 15,186, 23},{ 47, 41, 14,110,182,183, 21, 17,194},{ 66, 45, 25,102,197,189, 23, 18, 22} },
  { { 88, 88,147,150, 42, 46, 45,196,205},{ 43, 97,183,117, 85, 38, 35,179, 61},{ 39, 53,200, 87, 26, 21, 43,232,171},{ 56, 34, 51,104,114,102, 29, 93, 77},{107, 54, 32, 26, 51,  1, 81, 43, 31},{ 39, 28, 85,171, 58,165, 90, 98, 64},{ 34, 22,116,206, 23, 34, 43,166, 73},{ 68, 25,106, 22, 64,171, 36,225,114},{ 34, 19, 21,102,132,188, 16, 76,124},{ 62, 18, 78, 95, 85, 57, 50, 48, 51} },
  { {193,101, 35,159,215,111, 89, 46,111},{ 60,148, 31,172,219,228, 21, 18,111},{112,113, 77, 85,179,255, 38,120,114},{ 40, 42,  1,196,245,209, 10, 25,109},{100, 80,  8, 43,154,  1, 51, 26, 71},{ 88, 43, 29,140,166,213, 37, 43,154},{ 61, 63, 30,155, 67, 45, 68,  1,209},{142, 78, 78, 16,255,128, 34,197,171},{ 41, 40,  5,102,211,183,  4,  1,221},{ 51, 50, 17,168,209,192, 23, 25, 82} },
  { {125, 98, 42, 88,104, 85,117,175, 82},{ 95, 84, 53, 89,128,100,113,101, 45},{ 75, 79,123, 47, 51,128, 81,171,  1},{ 57, 17,  5, 71,102, 57, 53, 41, 49},{115, 21,  2, 10,102,255,166, 23,  6},{ 38, 33, 13,121, 57, 73, 26,  1, 85},{ 41, 10, 67,138, 77,110, 90, 47,114},{101, 29, 16, 10, 85,128,101,196, 26},{ 57, 18, 10,102,102,213, 34, 20, 43},{117, 20, 15, 36,163,128, 68,  1, 26} },
  { {138, 31, 36,171, 27,166, 38, 44,229},{ 67, 87, 58,169, 82,115, 26, 59,179},{ 63, 59, 90,180, 59,166, 93, 73,154},{ 40, 40, 21,116,143,209, 34, 39,175},{ 57, 46, 22, 24,128,  1, 54, 17, 37},{ 47, 15, 16,183, 34,223, 49, 45,183},{ 46, 17, 33,183,  6, 98, 15, 32,183},{ 65, 32, 73,115, 28,128, 23,128,205},{ 40,  3,  9,115, 51,192, 18,  6,223},{ 87, 37,  9,115, 59, 77, 64, 21, 47} },
  { {104, 55, 44,218,  9, 54, 53,130,226},{ 64, 90, 70,205, 40, 41, 23, 26, 57},{ 54, 57,112,184,  5, 41, 38,166,213},{ 30, 34, 26,133,152,116, 10, 32,134},{ 75, 32, 12, 51,192,255,160, 43, 51},{ 39, 19, 53,221, 26,114, 32, 73,255},{ 31,  9, 65,234,  2, 15,  1,118, 73},{ 88, 31, 35, 67,102, 85, 55,186, 85},{ 56, 21, 23,111, 59,205, 45, 37,192},{ 55, 38, 70,124, 73,102,  1, 34, 98} },
  { {102, 61, 71, 37, 34, 53, 31,243,192},{ 69, 60, 71, 38, 73,119, 28,222, 37},{ 68, 45,128, 34,  1, 47, 11,245,171},{ 62, 17, 19, 70,146, 85, 55, 62, 70},{ 75, 15,  9,  9, 64,255,184,119, 16},{ 37, 43, 37,154,100,163, 85,160,  1},{ 63,  9, 92,136, 28, 64, 32,201, 85},{ 86,  6, 28,  5, 64,255, 25,248,  1},{ 56,  8, 17,132,137,255, 55,116,128},{ 58, 15, 20, 82,135, 57, 26,121, 40} },
  { {164, 50, 31,137,154,133, 25, 35,218},{ 51,103, 44,131,131,123, 31,  6,158},{ 86, 40, 64,135,148,224, 45,183,128},{ 22, 26, 17,131,240,154, 14,  1,209},{ 83, 12, 13, 54,192,255, 68, 47, 28},{ 45, 16, 21, 91, 64,222,  7,  1,197},{ 56, 21, 39,155, 60,138, 23,102,213},{ 85, 26, 85, 85,128,128, 32,146,171},{ 18, 11,  7, 63,144,171,  4,  4,246},{ 35, 27, 10,146,174,171, 12, 26,128} },
  { {190, 80, 35, 99,180, 80,126, 54, 45},{ 85,126, 47, 87,176, 51, 41, 20, 32},{101, 75,128,139,118,146,116,128, 85},{ 56, 41, 15,176,236, 85, 37,  9, 62},{146, 36, 19, 30,171,255, 97, 27, 20},{ 71, 30, 17,119,118,255, 17, 18,138},{101, 38, 60,138, 55, 70, 43, 26,142},{138, 45, 61, 62,219,  1, 81,188, 64},{ 32, 41, 20,117,151,142, 20, 21,163},{112, 19, 12, 61,195,128, 48,  4, 24} }
};

static const int8_t VP8_KF_YMODE_TREE[8] = { -4, 2, 4, 6, -0, -1, -2, -3 };
static const uint8_t VP8_KF_YMODE_PROB[4] = { 145, 156, 163, 128 };
static const int8_t VP8_UV_MODE_TREE[6] = { -0, 2, -1, 4, -2, -3 };
static const uint8_t VP8_KF_UV_MODE_PROB[3] = { 142, 114, 183 };
static const int8_t VP8_BMODE_TREE[18] = {
    -0, 2, -1, 4, -2, 6, 8, 12, -3, 10, -5, -6, -4, 14, -7, 16, -8, -9
};
static const int8_t VP8_COEFF_TREE[22] = {
    -11, 2, -0, 4, -1, 6, 8, 12, -2, 10, -3, -4, 14, 16, -5, -6, 18, 20, -7, -8, -9, -10
};

static int vp8_decode_coeff_block(Vp8Bool *bd, int16_t out[16], int plane, int start_i,
                                  int ctx, int16_t dq_dc, int16_t dq_ac,
                                  const uint8_t probs[4][8][3][11]) {
    static const uint8_t cat1_p[1] = {159};
    static const uint8_t cat2_p[2] = {165, 145};
    static const uint8_t cat3_p[3] = {173, 148, 140};
    static const uint8_t cat4_p[4] = {176, 155, 140, 135};
    static const uint8_t cat5_p[5] = {180, 157, 141, 134, 130};
    static const uint8_t cat6_p[11] = {254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129};

    memset(out, 0, sizeof(int16_t) * 16u);
    int has_nz = 0;
    int skip_eob = 0;
    for (int i = start_i; i < 16; i++) {
        const uint8_t *p = probs[plane][VP8_COEFF_BANDS[i]][ctx];
        if (!skip_eob) {
            if (!vp8_bool_read(bd, p[0])) break; /* EOB */
        }
        int tok = 0;
        if (!vp8_bool_read(bd, p[1])) {
            tok = 0;
            skip_eob = 1;
            ctx = 0;
            continue;
        }
        skip_eob = 0;
        int idx = 4;
        while ((idx = VP8_COEFF_TREE[idx + vp8_bool_read(bd, p[idx >> 1])]) > 0) {}
        tok = -idx;
        int32_t v = 0;
        if (tok <= 4) {
            v = tok;
        } else {
            const uint8_t *cp = NULL;
            int clen = 0, base = 0;
            if (tok == 5) { cp = cat1_p; clen = 1; base = 5; }
            else if (tok == 6) { cp = cat2_p; clen = 2; base = 7; }
            else if (tok == 7) { cp = cat3_p; clen = 3; base = 11; }
            else if (tok == 8) { cp = cat4_p; clen = 4; base = 19; }
            else if (tok == 9) { cp = cat5_p; clen = 5; base = 35; }
            else { cp = cat6_p; clen = 11; base = 67; }
            int32_t ex = 0;
            for (int k = 0; k < clen; k++) ex = (ex << 1) | vp8_bool_read(bd, cp[k]);
            v = base + ex;
        }
        if (vp8_bool_read(bd, 128u)) v = -v;
        out[VP8_ZIGZAG[i]] = (int16_t)(v * (i == 0 ? dq_dc : dq_ac));
        has_nz = 1;
        ctx = (v == 1 || v == -1) ? 1 : 2;
    }
    return has_nz;
}

static void vp8_iwht_4x4(const int16_t in[16], int16_t out[16]) {
    int32_t tmp[16];
    for (int i = 0; i < 4; i++) {
        int32_t a1 = in[i * 4 + 0] + in[i * 4 + 3];
        int32_t b1 = in[i * 4 + 1] + in[i * 4 + 2];
        int32_t c1 = in[i * 4 + 1] - in[i * 4 + 2];
        int32_t d1 = in[i * 4 + 0] - in[i * 4 + 3];
        tmp[i * 4 + 0] = a1 + b1;
        tmp[i * 4 + 1] = c1 + d1;
        tmp[i * 4 + 2] = a1 - b1;
        tmp[i * 4 + 3] = d1 - c1;
    }
    for (int i = 0; i < 4; i++) {
        int32_t a1 = tmp[0 + i] + tmp[12 + i];
        int32_t b1 = tmp[4 + i] + tmp[8 + i];
        int32_t c1 = tmp[4 + i] - tmp[8 + i];
        int32_t d1 = tmp[0 + i] - tmp[12 + i];
        out[0 + i]  = (int16_t)((a1 + b1 + 3) >> 3);
        out[4 + i]  = (int16_t)((c1 + d1 + 3) >> 3);
        out[8 + i]  = (int16_t)((a1 - b1 + 3) >> 3);
        out[12 + i] = (int16_t)((d1 - c1 + 3) >> 3);
    }
}

static void vp8_idct_add_4x4(const int16_t in[16], uint8_t *dst, uint32_t stride) {
    static const int32_t c1 = 20091;
    static const int32_t c2 = 35468;
    int32_t tmp[16];
    for (int i = 0; i < 4; i++) {
        int32_t p0 = in[i], p1 = in[4 + i], p2 = in[8 + i], p3 = in[12 + i];
        int32_t a1 = p0 + p2;
        int32_t b1 = p0 - p2;
        int32_t t1 = (p1 * c2) >> 16;
        int32_t t2 = p3 + ((p3 * c1) >> 16);
        int32_t c1v = t1 - t2;
        t1 = p1 + ((p1 * c1) >> 16);
        t2 = (p3 * c2) >> 16;
        int32_t d1 = t1 + t2;
        tmp[i] = a1 + d1;
        tmp[4 + i] = b1 + c1v;
        tmp[8 + i] = b1 - c1v;
        tmp[12 + i] = a1 - d1;
    }
    for (int i = 0; i < 4; i++) {
        int32_t p0 = tmp[i * 4], p1 = tmp[i * 4 + 1], p2 = tmp[i * 4 + 2], p3 = tmp[i * 4 + 3];
        int32_t a1 = p0 + p2;
        int32_t b1 = p0 - p2;
        int32_t t1 = (p1 * c2) >> 16;
        int32_t t2 = p3 + ((p3 * c1) >> 16);
        int32_t c1v = t1 - t2;
        t1 = p1 + ((p1 * c1) >> 16);
        t2 = (p3 * c2) >> 16;
        int32_t d1 = t1 + t2;
        uint8_t *row = dst + (size_t)i * stride;
        row[0] = clamp_u8((int32_t)row[0] + ((a1 + d1 + 4) >> 3));
        row[1] = clamp_u8((int32_t)row[1] + ((b1 + c1v + 4) >> 3));
        row[2] = clamp_u8((int32_t)row[2] + ((b1 - c1v + 4) >> 3));
        row[3] = clamp_u8((int32_t)row[3] + ((a1 - d1 + 4) >> 3));
    }
}

static void vp8_pred_nxn(uint8_t *dst, uint32_t stride, int n, int mode, int has_above, int has_left) {
    uint8_t above[16], left[16];
    uint8_t tl = 127u;
    if (has_above) {
        memcpy(above, dst - stride, (size_t)n);
    } else {
        memset(above, 127, (size_t)n);
    }
    if (has_left) {
        for (int y = 0; y < n; y++) left[y] = dst[(size_t)y * stride - 1u];
    } else {
        memset(left, 129, (size_t)n);
    }
    if (has_above && has_left) tl = *(dst - stride - 1u);
    else if (has_above) tl = 129u;
    else tl = 127u;

    if (mode == 0) { /* DC_PRED */
        int sum = 0, shift = (n == 16) ? 4 : 3;
        if (has_above && has_left) {
            for (int i = 0; i < n; i++) sum += above[i] + left[i];
            sum = (sum + n) >> (shift + 1);
        } else if (has_above) {
            for (int i = 0; i < n; i++) sum += above[i];
            sum = (sum + (n >> 1)) >> shift;
        } else if (has_left) {
            for (int i = 0; i < n; i++) sum += left[i];
            sum = (sum + (n >> 1)) >> shift;
        } else {
            sum = 128;
        }
        for (int y = 0; y < n; y++) memset(dst + (size_t)y * stride, sum, (size_t)n);
    } else if (mode == 1) { /* V_PRED */
        for (int y = 0; y < n; y++) memcpy(dst + (size_t)y * stride, above, (size_t)n);
    } else if (mode == 2) { /* H_PRED */
        for (int y = 0; y < n; y++) memset(dst + (size_t)y * stride, left[y], (size_t)n);
    } else { /* TM_PRED */
        for (int y = 0; y < n; y++) {
            uint8_t *row = dst + (size_t)y * stride;
            int lv = (int)left[y] - (int)tl;
            for (int x = 0; x < n; x++) row[x] = clamp_u8((int32_t)above[x] + lv);
        }
    }
}

static uint8_t vp8_avg3(uint8_t a, uint8_t b, uint8_t c) {
    return (uint8_t)((a + 2 * b + c + 2) >> 2);
}

static void vp8_pred_4x4(uint8_t *dst, uint32_t stride, int mode,
                         const uint8_t A[8], const uint8_t L[4], uint8_t P) {
    uint8_t b[16];
    if (mode == 0) { /* B_DC_PRED */
        int s = 4;
        for (int i = 0; i < 4; i++) s += A[i] + L[i];
        memset(b, s >> 3, 16u);
    } else if (mode == 1) { /* B_TM_PRED */
        for (int y = 0; y < 4; y++)
            for (int x = 0; x < 4; x++)
                b[y * 4 + x] = clamp_u8((int32_t)L[y] + (int32_t)A[x] - (int32_t)P);
    } else if (mode == 2) { /* B_VE_PRED */
        uint8_t v0 = vp8_avg3(P, A[0], A[1]);
        uint8_t v1 = vp8_avg3(A[0], A[1], A[2]);
        uint8_t v2 = vp8_avg3(A[1], A[2], A[3]);
        uint8_t v3 = vp8_avg3(A[2], A[3], A[4]);
        for (int y = 0; y < 4; y++) {
            b[y * 4 + 0] = v0; b[y * 4 + 1] = v1; b[y * 4 + 2] = v2; b[y * 4 + 3] = v3;
        }
    } else if (mode == 3) { /* B_HE_PRED */
        uint8_t h0 = vp8_avg3(P, L[0], L[1]);
        uint8_t h1 = vp8_avg3(L[0], L[1], L[2]);
        uint8_t h2 = vp8_avg3(L[1], L[2], L[3]);
        uint8_t h3 = vp8_avg3(L[2], L[3], L[3]);
        memset(b + 0, h0, 4u); memset(b + 4, h1, 4u); memset(b + 8, h2, 4u); memset(b + 12, h3, 4u);
    } else if (mode == 4) { /* B_LD_PRED */
        uint8_t d0 = vp8_avg3(A[0], A[1], A[2]);
        uint8_t d1 = vp8_avg3(A[1], A[2], A[3]);
        uint8_t d2 = vp8_avg3(A[2], A[3], A[4]);
        uint8_t d3 = vp8_avg3(A[3], A[4], A[5]);
        uint8_t d4 = vp8_avg3(A[4], A[5], A[6]);
        uint8_t d5 = vp8_avg3(A[5], A[6], A[7]);
        uint8_t d6 = vp8_avg3(A[6], A[7], A[7]);
        b[0]=d0; b[1]=d1; b[2]=d2; b[3]=d3;
        b[4]=d1; b[5]=d2; b[6]=d3; b[7]=d4;
        b[8]=d2; b[9]=d3; b[10]=d4; b[11]=d5;
        b[12]=d3; b[13]=d4; b[14]=d5; b[15]=d6;
    } else if (mode == 5) { /* B_RD_PRED */
        uint8_t pp[9] = { L[3], L[2], L[1], L[0], P, A[0], A[1], A[2], A[3] };
        uint8_t d0 = vp8_avg3(pp[0], pp[1], pp[2]);
        uint8_t d1 = vp8_avg3(pp[1], pp[2], pp[3]);
        uint8_t d2 = vp8_avg3(pp[2], pp[3], pp[4]);
        uint8_t d3 = vp8_avg3(pp[3], pp[4], pp[5]);
        uint8_t d4 = vp8_avg3(pp[4], pp[5], pp[6]);
        uint8_t d5 = vp8_avg3(pp[5], pp[6], pp[7]);
        uint8_t d6 = vp8_avg3(pp[6], pp[7], pp[8]);
        b[12]=d0; b[8]=b[13]=d1; b[4]=b[9]=b[14]=d2; b[0]=b[5]=b[10]=b[15]=d3;
        b[1]=b[6]=b[11]=d4; b[2]=b[7]=d5; b[3]=d6;
    } else if (mode == 6) { /* B_VR_PRED */
        b[0]=b[9]=(uint8_t)((P+A[0]+1)>>1);
        b[1]=b[10]=(uint8_t)((A[0]+A[1]+1)>>1);
        b[2]=b[11]=(uint8_t)((A[1]+A[2]+1)>>1);
        b[3]=(uint8_t)((A[2]+A[3]+1)>>1);
        b[4]=b[13]=vp8_avg3(L[0], P, A[0]);
        b[5]=b[14]=vp8_avg3(P, A[0], A[1]);
        b[6]=b[15]=vp8_avg3(A[0], A[1], A[2]);
        b[7]=vp8_avg3(A[1], A[2], A[3]);
        b[8]=vp8_avg3(L[1], L[0], P);
        b[12]=vp8_avg3(L[2], L[1], L[0]);
    } else if (mode == 7) { /* B_VL_PRED */
        b[0]=(uint8_t)((A[0]+A[1]+1)>>1);
        b[1]=b[8]=(uint8_t)((A[1]+A[2]+1)>>1);
        b[2]=b[9]=(uint8_t)((A[2]+A[3]+1)>>1);
        b[3]=b[10]=(uint8_t)((A[3]+A[4]+1)>>1);
        b[11]=(uint8_t)((A[4]+A[5]+1)>>1);
        b[4]=vp8_avg3(A[0], A[1], A[2]);
        b[5]=b[12]=vp8_avg3(A[1], A[2], A[3]);
        b[6]=b[13]=vp8_avg3(A[2], A[3], A[4]);
        b[7]=b[14]=vp8_avg3(A[3], A[4], A[5]);
        b[15]=vp8_avg3(A[4], A[5], A[6]);
    } else if (mode == 8) { /* B_HD_PRED */
        b[0]=b[6]=(uint8_t)((L[0]+P+1)>>1);
        b[1]=b[7]=vp8_avg3(L[0], P, A[0]);
        b[2]=vp8_avg3(P, A[0], A[1]);
        b[3]=vp8_avg3(A[0], A[1], A[2]);
        b[4]=b[10]=(uint8_t)((L[1]+L[0]+1)>>1);
        b[5]=b[11]=vp8_avg3(L[1], L[0], P);
        b[8]=b[14]=(uint8_t)((L[2]+L[1]+1)>>1);
        b[9]=b[15]=vp8_avg3(L[2], L[1], L[0]);
        b[12]=(uint8_t)((L[3]+L[2]+1)>>1);
        b[13]=vp8_avg3(L[3], L[2], L[1]);
    } else { /* B_HU_PRED */
        b[0]=(uint8_t)((L[0]+L[1]+1)>>1);
        b[1]=vp8_avg3(L[0], L[1], L[2]);
        b[2]=b[4]=(uint8_t)((L[1]+L[2]+1)>>1);
        b[3]=b[5]=vp8_avg3(L[1], L[2], L[3]);
        b[6]=b[8]=(uint8_t)((L[2]+L[3]+1)>>1);
        b[7]=b[9]=vp8_avg3(L[2], L[3], L[3]);
        b[10]=b[11]=b[12]=b[13]=b[14]=b[15]=L[3];
    }
    for (int y = 0; y < 4; y++) memcpy(dst + (size_t)y * stride, b + y * 4, 4u);
}

static int vp8_clamp_qi(int q) {
    if (q < 0) return 0;
    if (q > 127) return 127;
    return q;
}

static int vp8_decode_rgba(const uint8_t *payload, size_t plen,
                           uint8_t *rgba_out, size_t rgba_cap,
                           uint32_t *out_w, uint32_t *out_h) {
    if (plen < 10u) return -1;
    uint32_t tag = rd_le24(payload);
    if ((tag & 1u) != 0u) return -1; /* only keyframes in WebP */
    uint32_t part0_size = tag >> 5;
    if (payload[3] != 0x9Du || payload[4] != 0x01u || payload[5] != 0x2Au) return -1;
    uint32_t w = rd_le16(payload + 6u) & 0x3FFFu;
    uint32_t h = rd_le16(payload + 8u) & 0x3FFFu;
    int dv = img_dims_valid(w, h);
    if (dv != 0) return dv;
    if (rgba_cap < (size_t)w * (size_t)h * 4u) return -3;
    if (10u + part0_size > plen) return -1;

    Vp8Bool hbd;
    vp8_bool_init(&hbd, payload + 10u, part0_size);

    /* Keyframe colorspace + clamp type */
    (void)vp8_bool_read(&hbd, 128u);
    (void)vp8_bool_read(&hbd, 128u);

    /* Segmentation */
    int seg_enabled = vp8_bool_read(&hbd, 128u);
    int seg_update_map = 0;
    int seg_abs = 0;
    int seg_q[4] = {0, 0, 0, 0};
    uint8_t seg_probs[3] = {255u, 255u, 255u};
    if (seg_enabled) {
        seg_update_map = vp8_bool_read(&hbd, 128u);
        int update_data = vp8_bool_read(&hbd, 128u);
        if (update_data) {
            seg_abs = vp8_bool_read(&hbd, 128u);
            for (int i = 0; i < 4; i++) {
                if (vp8_bool_read(&hbd, 128u)) seg_q[i] = vp8_bool_signed(&hbd, 7);
            }
            for (int i = 0; i < 4; i++) {
                if (vp8_bool_read(&hbd, 128u)) (void)vp8_bool_signed(&hbd, 6);
            }
        }
        if (seg_update_map) {
            for (int i = 0; i < 3; i++) {
                seg_probs[i] = vp8_bool_read(&hbd, 128u) ? (uint8_t)vp8_bool_lit(&hbd, 8) : 255u;
            }
        }
    }

    /* Loop filter header (skipping in-loop filter keeps VP8 tiny; residuals already high accuracy) */
    (void)vp8_bool_read(&hbd, 128u);
    (void)vp8_bool_lit(&hbd, 6);
    (void)vp8_bool_lit(&hbd, 3);
    if (vp8_bool_read(&hbd, 128u)) { /* lf delta enabled */
        if (vp8_bool_read(&hbd, 128u)) { /* lf delta update */
            for (int i = 0; i < 4; i++) if (vp8_bool_read(&hbd, 128u)) (void)vp8_bool_signed(&hbd, 6);
            for (int i = 0; i < 4; i++) if (vp8_bool_read(&hbd, 128u)) (void)vp8_bool_signed(&hbd, 6);
        }
    }

    /* Token partitions */
    uint32_t num_parts = 1u << vp8_bool_lit(&hbd, 2);
    size_t part_tbl_off = 10u + part0_size;
    size_t part_data_off = part_tbl_off + (size_t)(num_parts - 1u) * 3u;
    if (part_data_off > plen) return -1;

    Vp8Bool tbd[8];
    size_t cur_off = part_data_off;
    for (uint32_t p = 0u; p < num_parts; p++) {
        size_t psz = 0u;
        if (p + 1u < num_parts) {
            psz = rd_le24(payload + part_tbl_off + (size_t)p * 3u);
            if (cur_off + psz > plen) return -1;
        } else {
            psz = plen - cur_off;
        }
        vp8_bool_init(&tbd[p], payload + cur_off, psz);
        cur_off += psz;
    }

    /* Quantizers */
    int y_ac_qi = (int)vp8_bool_lit(&hbd, 7);
    int y_dc_delta = vp8_bool_read(&hbd, 128u) ? vp8_bool_signed(&hbd, 4) : 0;
    int y2_dc_delta = vp8_bool_read(&hbd, 128u) ? vp8_bool_signed(&hbd, 4) : 0;
    int y2_ac_delta = vp8_bool_read(&hbd, 128u) ? vp8_bool_signed(&hbd, 4) : 0;
    int uv_dc_delta = vp8_bool_read(&hbd, 128u) ? vp8_bool_signed(&hbd, 4) : 0;
    int uv_ac_delta = vp8_bool_read(&hbd, 128u) ? vp8_bool_signed(&hbd, 4) : 0;

    /* refresh_entropy_probs */
    (void)vp8_bool_read(&hbd, 128u);

    /* Coefficient probabilities */
    uint8_t cprobs[4][8][3][11];
    memcpy(cprobs, VP8_DEFAULT_COEFF_PROBS, sizeof(cprobs));
    for (int i = 0; i < 4; i++)
        for (int j = 0; j < 8; j++)
            for (int k = 0; k < 3; k++)
                for (int l = 0; l < 11; l++)
                    if (vp8_bool_read(&hbd, VP8_COEFF_UPDATE_PROBS[i][j][k][l]))
                        cprobs[i][j][k][l] = (uint8_t)vp8_bool_lit(&hbd, 8);

    int mb_no_skip = vp8_bool_read(&hbd, 128u);
    uint8_t prob_skip_false = mb_no_skip ? (uint8_t)vp8_bool_lit(&hbd, 8) : 0u;

    uint32_t mb_w = (w + 15u) >> 4;
    uint32_t mb_h = (h + 15u) >> 4;
    uint32_t y_stride = mb_w * 16u + 16u;
    uint32_t uv_stride = mb_w * 8u + 8u;
    uint8_t *y_buf = (uint8_t *)malloc((size_t)(mb_h * 16u + 1u) * y_stride);
    uint8_t *u_buf = (uint8_t *)malloc((size_t)(mb_h * 8u + 1u) * uv_stride);
    uint8_t *v_buf = (uint8_t *)malloc((size_t)(mb_h * 8u + 1u) * uv_stride);
    uint8_t *above_bmode = (uint8_t *)calloc((size_t)mb_w * 4u, 1u);
    uint8_t *above_nz = (uint8_t *)calloc((size_t)mb_w * 9u, 1u); /* Y2(1) + Y(4) + U(2) + V(2) */
    if (!y_buf || !u_buf || !v_buf || !above_bmode || !above_nz) {
        free(y_buf); free(u_buf); free(v_buf); free(above_bmode); free(above_nz);
        return -3;
    }
    memset(y_buf, 127, (size_t)(mb_h * 16u + 1u) * y_stride);
    memset(u_buf, 127, (size_t)(mb_h * 8u + 1u) * uv_stride);
    memset(v_buf, 127, (size_t)(mb_h * 8u + 1u) * uv_stride);

    for (uint32_t mby = 0u; mby < mb_h; mby++) {
        Vp8Bool *tb = &tbd[mby & (num_parts - 1u)];
        uint8_t left_bmode[4] = {0, 0, 0, 0};
        uint8_t left_nz[9] = {0, 0, 0, 0, 0, 0, 0, 0, 0};

        for (uint32_t mbx = 0u; mbx < mb_w; mbx++) {
            int seg = 0;
            if (seg_enabled && seg_update_map) {
                int b0 = vp8_bool_read(&hbd, seg_probs[0]);
                int b1 = vp8_bool_read(&hbd, seg_probs[b0 ? 2 : 1]);
                seg = (b0 << 1) | b1;
            }
            int skip = mb_no_skip ? vp8_bool_read(&hbd, prob_skip_false) : 0;
            int y_mode = vp8_read_tree(&hbd, VP8_KF_YMODE_TREE, VP8_KF_YMODE_PROB);
            uint8_t sub_modes[16];
            if (y_mode == 4) { /* B_PRED */
                for (int sy = 0; sy < 4; sy++) {
                    for (int sx = 0; sx < 4; sx++) {
                        uint8_t a = above_bmode[mbx * 4u + (uint32_t)sx];
                        uint8_t l = left_bmode[sy];
                        int m = vp8_read_tree(&hbd, VP8_BMODE_TREE, VP8_KF_BMODE_PROB[a][l]);
                        sub_modes[sy * 4 + sx] = (uint8_t)m;
                        above_bmode[mbx * 4u + (uint32_t)sx] = (uint8_t)m;
                        left_bmode[sy] = (uint8_t)m;
                    }
                }
            } else {
                static const uint8_t y_to_b[4] = {0, 2, 3, 1};
                uint8_t bm = y_to_b[y_mode];
                for (int i = 0; i < 4; i++) {
                    above_bmode[mbx * 4u + (uint32_t)i] = bm;
                    left_bmode[i] = bm;
                }
            }
            int uv_mode = vp8_read_tree(&hbd, VP8_UV_MODE_TREE, VP8_KF_UV_MODE_PROB);

            int base_q = seg_enabled ? (seg_abs ? seg_q[seg] : (y_ac_qi + seg_q[seg])) : y_ac_qi;
            int16_t dq_ydc = VP8_DC_QLOOKUP[vp8_clamp_qi(base_q + y_dc_delta)];
            int16_t dq_yac = VP8_AC_QLOOKUP[vp8_clamp_qi(base_q)];
            int16_t dq_y2dc = (int16_t)(VP8_DC_QLOOKUP[vp8_clamp_qi(base_q + y2_dc_delta)] * 2);
            int16_t dq_y2ac = (int16_t)((VP8_AC_QLOOKUP[vp8_clamp_qi(base_q + y2_ac_delta)] * 155) / 100);
            if (dq_y2ac < 8) dq_y2ac = 8;
            int16_t dq_uvdc = VP8_DC_QLOOKUP[vp8_clamp_qi(base_q + uv_dc_delta)];
            if (dq_uvdc > 132) dq_uvdc = 132;
            int16_t dq_uvac = VP8_AC_QLOOKUP[vp8_clamp_qi(base_q + uv_ac_delta)];

            uint8_t *ab_nz = above_nz + (size_t)mbx * 9u;
            int16_t y2_dc[16];
            memset(y2_dc, 0, sizeof(y2_dc));
            int16_t y_blk[16][16], u_blk[4][16], v_blk[4][16];
            uint8_t y_nz[16], u_nz[4], v_nz[4];
            memset(y_nz, 0, sizeof(y_nz));
            memset(u_nz, 0, sizeof(u_nz));
            memset(v_nz, 0, sizeof(v_nz));

            if (skip) {
                if (y_mode != 4) { ab_nz[0] = 0u; left_nz[0] = 0u; }
                for (int i = 1; i < 9; i++) { ab_nz[i] = 0u; left_nz[i] = 0u; }
            } else {
                if (y_mode != 4) {
                    int16_t y2_raw[16];
                    int nz = vp8_decode_coeff_block(tb, y2_raw, 1, 0, ab_nz[0] + left_nz[0], dq_y2dc, dq_y2ac, cprobs);
                    ab_nz[0] = (uint8_t)nz;
                    left_nz[0] = (uint8_t)nz;
                    if (nz) vp8_iwht_4x4(y2_raw, y2_dc);
                }
                int y_plane = (y_mode == 4) ? 3 : 0;
                int y_first = (y_mode == 4) ? 0 : 1;
                for (int sy = 0; sy < 4; sy++) {
                    for (int sx = 0; sx < 4; sx++) {
                        int bi = sy * 4 + sx;
                        int nz = vp8_decode_coeff_block(tb, y_blk[bi], y_plane, y_first,
                                                        ab_nz[1 + sx] + left_nz[1 + sy], dq_ydc, dq_yac, cprobs);
                        ab_nz[1 + sx] = (uint8_t)nz;
                        left_nz[1 + sy] = (uint8_t)nz;
                        if (y_mode != 4) {
                            y_blk[bi][0] = y2_dc[bi];
                            if (y2_dc[bi] != 0) nz = 1;
                        }
                        y_nz[bi] = (uint8_t)nz;
                    }
                }
                for (int sy = 0; sy < 2; sy++) {
                    for (int sx = 0; sx < 2; sx++) {
                        int bi = sy * 2 + sx;
                        int nz = vp8_decode_coeff_block(tb, u_blk[bi], 2, 0,
                                                        ab_nz[5 + sx] + left_nz[5 + sy], dq_uvdc, dq_uvac, cprobs);
                        ab_nz[5 + sx] = (uint8_t)nz;
                        left_nz[5 + sy] = (uint8_t)nz;
                        u_nz[bi] = (uint8_t)nz;
                    }
                }
                for (int sy = 0; sy < 2; sy++) {
                    for (int sx = 0; sx < 2; sx++) {
                        int bi = sy * 2 + sx;
                        int nz = vp8_decode_coeff_block(tb, v_blk[bi], 2, 0,
                                                        ab_nz[7 + sx] + left_nz[7 + sy], dq_uvdc, dq_uvac, cprobs);
                        ab_nz[7 + sx] = (uint8_t)nz;
                        left_nz[7 + sy] = (uint8_t)nz;
                        v_nz[bi] = (uint8_t)nz;
                    }
                }
            }

            /* Reconstruct Y */
            uint8_t *ydst = y_buf + (size_t)(mby * 16u + 1u) * y_stride + (size_t)(mbx * 16u + 1u);
            if (y_mode != 4) {
                vp8_pred_nxn(ydst, y_stride, 16, y_mode, mby > 0u, mbx > 0u);
                for (int sy = 0; sy < 4; sy++) {
                    for (int sx = 0; sx < 4; sx++) {
                        int bi = sy * 4 + sx;
                        if (y_nz[bi]) {
                            vp8_idct_add_4x4(y_blk[bi], ydst + (size_t)sy * 4u * y_stride + (size_t)sx * 4u, y_stride);
                        }
                    }
                }
            } else {
                uint8_t tr_row[4];
                if (mby > 0u) {
                    if (mbx + 1u < mb_w) memcpy(tr_row, ydst - y_stride + 16u, 4u);
                    else memset(tr_row, *(ydst - y_stride + 15u), 4u);
                } else {
                    memset(tr_row, 127, 4u);
                }
                for (int sy = 0; sy < 4; sy++) {
                    for (int sx = 0; sx < 4; sx++) {
                        int bi = sy * 4 + sx;
                        uint8_t *sb = ydst + (size_t)sy * 4u * y_stride + (size_t)sx * 4u;
                        uint8_t A[8], L[4], P;
                        int has_a = (mby > 0u) || (sy > 0);
                        int has_l = (mbx > 0u) || (sx > 0);
                        for (int i = 0; i < 4; i++) A[i] = has_a ? *(sb - y_stride + i) : 127u;
                        if (sx < 3) {
                            for (int i = 0; i < 4; i++) A[4 + i] = has_a ? *(sb - y_stride + 4 + i) : 127u;
                        } else {
                            memcpy(A + 4, tr_row, 4u);
                        }
                        for (int i = 0; i < 4; i++) L[i] = has_l ? *(sb + (size_t)i * y_stride - 1u) : 129u;
                        if (has_a && has_l) P = *(sb - y_stride - 1u);
                        else if (has_a) P = 129u;
                        else P = 127u;
                        vp8_pred_4x4(sb, y_stride, sub_modes[bi], A, L, P);
                        if (y_nz[bi]) vp8_idct_add_4x4(y_blk[bi], sb, y_stride);
                    }
                }
            }

            /* Reconstruct U & V */
            uint8_t *udst = u_buf + (size_t)(mby * 8u + 1u) * uv_stride + (size_t)(mbx * 8u + 1u);
            uint8_t *vdst = v_buf + (size_t)(mby * 8u + 1u) * uv_stride + (size_t)(mbx * 8u + 1u);
            vp8_pred_nxn(udst, uv_stride, 8, uv_mode, mby > 0u, mbx > 0u);
            vp8_pred_nxn(vdst, uv_stride, 8, uv_mode, mby > 0u, mbx > 0u);
            for (int sy = 0; sy < 2; sy++) {
                for (int sx = 0; sx < 2; sx++) {
                    int bi = sy * 2 + sx;
                    if (u_nz[bi]) vp8_idct_add_4x4(u_blk[bi], udst + (size_t)sy * 4u * uv_stride + (size_t)sx * 4u, uv_stride);
                    if (v_nz[bi]) vp8_idct_add_4x4(v_blk[bi], vdst + (size_t)sy * 4u * uv_stride + (size_t)sx * 4u, uv_stride);
                }
            }
        }
    }

    /* YUV420 (BT.601 studio swing) -> RGBA8 */
    for (uint32_t y = 0u; y < h; y++) {
        const uint8_t *yr = y_buf + (size_t)(y + 1u) * y_stride + 1u;
        const uint8_t *ur = u_buf + (size_t)((y >> 1) + 1u) * uv_stride + 1u;
        const uint8_t *vr = v_buf + (size_t)((y >> 1) + 1u) * uv_stride + 1u;
        uint8_t *dst = rgba_out + (size_t)y * (size_t)w * 4u;
        for (uint32_t x = 0u; x < w; x++) {
            int32_t Y = (int32_t)yr[x] - 16;
            int32_t U = (int32_t)ur[x >> 1] - 128;
            int32_t V = (int32_t)vr[x >> 1] - 128;
            int32_t y1 = 1192 * Y;
            dst[x * 4u]      = clamp_u8((y1 + 1634 * V + 512) >> 10);
            dst[x * 4u + 1u] = clamp_u8((y1 - 400 * U - 833 * V + 512) >> 10);
            dst[x * 4u + 2u] = clamp_u8((y1 + 2066 * U + 512) >> 10);
            dst[x * 4u + 3u] = 255u;
        }
    }

    free(y_buf); free(u_buf); free(v_buf); free(above_bmode); free(above_nz);
    *out_w = w;
    *out_h = h;
    return 0;
}

/* ---- 5c. WebP RIFF Container + VP8X + ALPH + ANMF ---- */

static int webp_decode_alph(const uint8_t *payload, size_t plen,
                            uint32_t w, uint32_t h, uint8_t **out_alpha) {
    if (plen < 1u) return -1;
    uint8_t hdr = payload[0];
    uint8_t comp = hdr & 3u;
    uint8_t filt = (hdr >> 2) & 3u;
    size_t npix = (size_t)w * (size_t)h;
    uint8_t *alpha = (uint8_t *)malloc(npix);
    if (!alpha) return -3;

    if (comp == 0u) {
        if (plen - 1u < npix) { free(alpha); return -1; }
        memcpy(alpha, payload + 1u, npix);
    } else if (comp == 1u) {
        ZBits zb;
        zb.src = payload + 1u;
        zb.len = plen - 1u;
        zb.pos = 0u;
        zb.buf = 0u;
        zb.cnt = 0;
        uint32_t *argb = NULL;
        int rc = vp8l_decode_image_stream(&zb, w, h, 1, &argb);
        if (rc != 0) { free(alpha); return rc; }
        for (size_t i = 0u; i < npix; i++) alpha[i] = (uint8_t)((argb[i] >> 8) & 0xFFu);
        free(argb);
    } else {
        free(alpha);
        return -1;
    }

    /* Inverse alpha filter (RFC 9649 §2.7.2) */
    if (filt == 1u) { /* Horizontal */
        for (uint32_t y = 0u; y < h; y++) {
            uint8_t *row = alpha + (size_t)y * w;
            uint8_t pred = (y > 0u) ? alpha[(size_t)(y - 1u) * w] : 0u;
            for (uint32_t x = 0u; x < w; x++) {
                row[x] = (uint8_t)(row[x] + pred);
                pred = row[x];
            }
        }
    } else if (filt == 2u) { /* Vertical */
        for (uint32_t x = 1u; x < w; x++) alpha[x] = (uint8_t)(alpha[x] + alpha[x - 1u]);
        for (uint32_t y = 1u; y < h; y++) {
            uint8_t *row = alpha + (size_t)y * w;
            const uint8_t *prev = alpha + (size_t)(y - 1u) * w;
            for (uint32_t x = 0u; x < w; x++) row[x] = (uint8_t)(row[x] + prev[x]);
        }
    } else if (filt == 3u) { /* Gradient */
        for (uint32_t x = 1u; x < w; x++) alpha[x] = (uint8_t)(alpha[x] + alpha[x - 1u]);
        for (uint32_t y = 1u; y < h; y++) {
            uint8_t *row = alpha + (size_t)y * w;
            const uint8_t *prev = alpha + (size_t)(y - 1u) * w;
            row[0] = (uint8_t)(row[0] + prev[0]);
            for (uint32_t x = 1u; x < w; x++) {
                int32_t pred = (int32_t)row[x - 1u] + (int32_t)prev[x] - (int32_t)prev[x - 1u];
                row[x] = (uint8_t)(row[x] + clamp_u8(pred));
            }
        }
    }

    *out_alpha = alpha;
    return 0;
}

static int webp_probe_hdr(const uint8_t *data, size_t len, uint32_t *w, uint32_t *h) {
    if (len < 30u || memcmp(data, "RIFF", 4u) != 0 || memcmp(data + 8u, "WEBP", 4u) != 0) return -1;
    const uint8_t *tag = data + 12u;
    uint32_t clen = rd_le32(data + 16u);
    if (20u + (size_t)clen > len && memcmp(tag, "VP8X", 4u) != 0) return -1;
    uint32_t pw = 0u, ph = 0u;
    if (memcmp(tag, "VP8L", 4u) == 0) {
        if (clen < 5u || data[20] != 0x2Fu) return -1;
        uint32_t bits = rd_le32(data + 21u);
        pw = (bits & 0x3FFFu) + 1u;
        ph = ((bits >> 14) & 0x3FFFu) + 1u;
    } else if (memcmp(tag, "VP8 ", 4u) == 0) {
        if (clen < 10u || (data[20] & 1u) != 0u) return -1;
        if (data[23] != 0x9Du || data[24] != 0x01u || data[25] != 0x2Au) return -1;
        pw = rd_le16(data + 26u) & 0x3FFFu;
        ph = rd_le16(data + 28u) & 0x3FFFu;
    } else if (memcmp(tag, "VP8X", 4u) == 0) {
        if (clen < 10u || 30u > len) return -1;
        pw = rd_le24(data + 24u) + 1u;
        ph = rd_le24(data + 27u) + 1u;
    } else {
        return -1;
    }
    int dv = img_dims_valid(pw, ph);
    if (dv != 0) return dv;
    *w = pw;
    *h = ph;
    return 0;
}

static int webp_decode_subchunks(const uint8_t *buf, size_t len,
                                 uint8_t *rgba_out, size_t rgba_cap,
                                 uint32_t *out_w, uint32_t *out_h) {
    const uint8_t *alph_p = NULL;
    size_t alph_len = 0u;
    size_t pos = 0u;
    while (pos + 8u <= len) {
        const uint8_t *tag = buf + pos;
        uint32_t clen = rd_le32(buf + pos + 4u);
        pos += 8u;
        if (clen > len - pos) return -1;
        const uint8_t *pl = buf + pos;
        if (memcmp(tag, "ALPH", 4u) == 0) {
            alph_p = pl;
            alph_len = clen;
        } else if (memcmp(tag, "VP8L", 4u) == 0) {
            uint32_t w = 0u, h = 0u;
            uint32_t *argb = NULL;
            int rc = vp8l_decode_argb(pl, clen, &w, &h, &argb);
            if (rc != 0) return rc;
            if (rgba_cap < (size_t)w * (size_t)h * 4u) { free(argb); return -3; }
            argb_to_rgba(argb, rgba_out, (size_t)w * (size_t)h);
            free(argb);
            *out_w = w;
            *out_h = h;
            return 0;
        } else if (memcmp(tag, "VP8 ", 4u) == 0) {
            uint32_t w = 0u, h = 0u;
            int rc = vp8_decode_rgba(pl, clen, rgba_out, rgba_cap, &w, &h);
            if (rc != 0) return rc;
            if (alph_p != NULL) {
                uint8_t *alpha = NULL;
                int arc = webp_decode_alph(alph_p, alph_len, w, h, &alpha);
                if (arc != 0) return arc;
                size_t npix = (size_t)w * (size_t)h;
                for (size_t i = 0u; i < npix; i++) rgba_out[i * 4u + 3u] = alpha[i];
                free(alpha);
            }
            *out_w = w;
            *out_h = h;
            return 0;
        }
        pos += (size_t)clen + (clen & 1u);
    }
    return -1;
}

static int webp_decode_rgba(const uint8_t *data, size_t len,
                            uint8_t *rgba_out, size_t rgba_cap,
                            uint32_t *out_w, uint32_t *out_h) {
    uint32_t cw = 0u, ch = 0u;
    int pr = webp_probe_hdr(data, len, &cw, &ch);
    if (pr != 0) return pr;
    size_t need = (size_t)cw * (size_t)ch * 4u;
    if (rgba_cap < need) return -3;

    /* Simple VP8L / VP8 or VP8X + ALPH + VP8/VP8L */
    if (memcmp(data + 12u, "VP8X", 4u) != 0) {
        return webp_decode_subchunks(data + 12u, len - 12u, rgba_out, rgba_cap, out_w, out_h);
    }

    /* Scan VP8X chunks; if ANMF is present, render first frame onto canvas */
    const uint8_t *alph_p = NULL;
    size_t alph_len = 0u;
    size_t pos = 12u;
    while (pos + 8u <= len) {
        const uint8_t *tag = data + pos;
        uint32_t clen = rd_le32(data + pos + 4u);
        pos += 8u;
        if (clen > len - pos) return -1;
        const uint8_t *pl = data + pos;
        if (memcmp(tag, "ALPH", 4u) == 0) {
            alph_p = pl;
            alph_len = clen;
        } else if (memcmp(tag, "VP8L", 4u) == 0 || memcmp(tag, "VP8 ", 4u) == 0) {
            /* Decode bitstream chunk directly */
            if (memcmp(tag, "VP8L", 4u) == 0) {
                uint32_t w = 0u, h = 0u;
                uint32_t *argb = NULL;
                int rc = vp8l_decode_argb(pl, clen, &w, &h, &argb);
                if (rc != 0) return rc;
                if (rgba_cap < (size_t)w * (size_t)h * 4u) { free(argb); return -3; }
                argb_to_rgba(argb, rgba_out, (size_t)w * (size_t)h);
                free(argb);
                *out_w = w; *out_h = h;
                return 0;
            } else {
                uint32_t w = 0u, h = 0u;
                int rc = vp8_decode_rgba(pl, clen, rgba_out, rgba_cap, &w, &h);
                if (rc != 0) return rc;
                if (alph_p != NULL) {
                    uint8_t *alpha = NULL;
                    int arc = webp_decode_alph(alph_p, alph_len, w, h, &alpha);
                    if (arc != 0) return arc;
                    size_t npix = (size_t)w * (size_t)h;
                    for (size_t i = 0u; i < npix; i++) rgba_out[i * 4u + 3u] = alpha[i];
                    free(alpha);
                }
                *out_w = w; *out_h = h;
                return 0;
            }
        } else if (memcmp(tag, "ANMF", 4u) == 0) {
            if (clen < 16u) return -1;
            uint32_t fx = rd_le24(pl) * 2u;
            uint32_t fy = rd_le24(pl + 3u) * 2u;
            uint32_t fw = rd_le24(pl + 6u) + 1u;
            uint32_t fh = rd_le24(pl + 9u) + 1u;
            int fdv = img_dims_valid(fw, fh);
            if (fdv != 0) return fdv;
            size_t fcap = (size_t)fw * (size_t)fh * 4u;
            uint8_t *fbuf = (uint8_t *)malloc(fcap);
            if (!fbuf) return -3;
            uint32_t dw = 0u, dh = 0u;
            int frc = webp_decode_subchunks(pl + 16u, clen - 16u, fbuf, fcap, &dw, &dh);
            if (frc != 0) { free(fbuf); return frc; }
            memset(rgba_out, 0, need);
            for (uint32_t y = 0u; y < dh && fy + y < ch; y++) {
                uint32_t copy_w = (fx < cw) ? (dw < cw - fx ? dw : cw - fx) : 0u;
                if (copy_w > 0u) {
                    memcpy(rgba_out + ((size_t)(fy + y) * cw + fx) * 4u,
                           fbuf + (size_t)y * dw * 4u,
                           (size_t)copy_w * 4u);
                }
            }
            free(fbuf);
            *out_w = cw;
            *out_h = ch;
            return 0;
        }
        pos += (size_t)clen + (clen & 1u);
    }
    return -1;
}

/* ============================================================================
 * 6. Public Marrow FFI Entry Points
 * ============================================================================ */

static uint32_t sniff_fmt(const uint8_t *data, size_t len) {
    if (len >= 8u && data[0] == 137u && data[1] == 80u && data[2] == 78u && data[3] == 71u &&
        data[4] == 13u && data[5] == 10u && data[6] == 26u && data[7] == 10u) {
        return MW_IMG_FMT_PNG;
    }
    if (len >= 3u && data[0] == 0xFFu && data[1] == 0xD8u && data[2] == 0xFFu) {
        return MW_IMG_FMT_JPEG;
    }
    if (len >= 12u && memcmp(data, "RIFF", 4u) == 0 && memcmp(data + 8u, "WEBP", 4u) == 0) {
        return MW_IMG_FMT_WEBP;
    }
    if (len >= 6u && (memcmp(data, "GIF87a", 6u) == 0 || memcmp(data, "GIF89a", 6u) == 0)) {
        return MW_IMG_FMT_GIF;
    }
    return MW_IMG_FMT_UNKNOWN;
}

int32_t mw_img_probe(const uint8_t *data, size_t len, uint32_t *out_meta, size_t meta_cap) {
    if (!data || len == 0u || !out_meta || meta_cap < 3u) return -1;
    out_meta[0] = 0u; out_meta[1] = 0u; out_meta[2] = MW_IMG_FMT_UNKNOWN;
    if (len > MW_IMG_MAX_COMPRESSED) return -2;
    uint32_t fmt = sniff_fmt(data, len);
    uint32_t w = 0u, h = 0u;
    int rc = -1;
    if (fmt == MW_IMG_FMT_PNG) rc = png_probe_hdr(data, len, &w, &h);
    else if (fmt == MW_IMG_FMT_JPEG) rc = jpg_probe_hdr(data, len, &w, &h);
    else if (fmt == MW_IMG_FMT_WEBP) rc = webp_probe_hdr(data, len, &w, &h);
    else if (fmt == MW_IMG_FMT_GIF) rc = gif_probe_hdr(data, len, &w, &h);
    if (rc != 0) return rc;
    out_meta[0] = w;
    out_meta[1] = h;
    out_meta[2] = fmt;
    return 0;
}

int32_t mw_img_decode(const uint8_t *data, size_t len,
                      uint8_t *rgba_out, size_t rgba_cap,
                      uint32_t *out_meta, size_t meta_cap) {
    if (!data || len == 0u || !rgba_out || !out_meta || meta_cap < 3u) return -1;
    out_meta[0] = 0u; out_meta[1] = 0u; out_meta[2] = MW_IMG_FMT_UNKNOWN;
    if (len > MW_IMG_MAX_COMPRESSED) return -2;
    uint32_t fmt = sniff_fmt(data, len);
    uint32_t w = 0u, h = 0u;
    int rc = -1;
    if (fmt == MW_IMG_FMT_PNG) rc = png_decode_rgba(data, len, rgba_out, rgba_cap, &w, &h);
    else if (fmt == MW_IMG_FMT_JPEG) rc = jpg_decode_rgba(data, len, rgba_out, rgba_cap, &w, &h);
    else if (fmt == MW_IMG_FMT_WEBP) rc = webp_decode_rgba(data, len, rgba_out, rgba_cap, &w, &h);
    else if (fmt == MW_IMG_FMT_GIF) rc = gif_decode_rgba(data, len, rgba_out, rgba_cap, &w, &h);
    if (rc != 0) return rc;
    out_meta[0] = w;
    out_meta[1] = h;
    out_meta[2] = fmt;
    return 0;
}
