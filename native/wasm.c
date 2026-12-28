/* Self-contained ISO C11 WebAssembly binary validator, decoder, and resource-limited
 * bytecode interpreter for Marrow.
 *
 * Security & resource invariants:
 * - Zero external dependencies (pure C11 + libc/libm).
 * - Strict compile-time section, UTF-8, LEB128, and stack-type validation (Wasm Appendix A).
 * - Hard caps on module size, counts, locals, value stack, control depth, call depth,
 *   table size, and instruction fuel (wired to JS Vm.fuel).
 * - Linear memory is borrowed directly from Marrow's ArrayBuffer Vec<u8> backing store;
 *   every load/store/bulk op is 64-bit overflow-safe bounds checked.
 * - Zero undefined behavior: no signed overflow, no unaligned casts, no invalid shifts,
 *   explicit float-to-int range checks, atomic refcounts for thread safety.
 */
#include "shim.h"

#include <limits.h>
#include <math.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ---- Constants & Hard Resource Caps ---- */

#define WASM_VAL_I32       0x7Fu
#define WASM_VAL_I64       0x7Eu
#define WASM_VAL_F32       0x7Du
#define WASM_VAL_F64       0x7Cu
#define WASM_VAL_V128      0x7Bu
#define WASM_VAL_FUNCREF   0x70u
#define WASM_VAL_EXTERNREF 0x6Fu
#define WASM_VAL_UNKNOWN   0x00u

#define WASM_KIND_FUNC     0u
#define WASM_KIND_TABLE    1u
#define WASM_KIND_MEMORY   2u
#define WASM_KIND_GLOBAL   3u

#define WASM_STEP_OK             0
#define WASM_STEP_TRAP           1
#define WASM_STEP_CALL_IMPORT    2
#define WASM_STEP_MEM_GROW       3
#define WASM_STEP_OUT_OF_FUEL    4
#define WASM_STEP_STACK_OVERFLOW 5
#define WASM_STEP_CALL_TABLE     6

#define MAX_MODULE_BYTES    (16u * 1024u * 1024u)
#define MAX_TYPES           16384u
#define MAX_PARAMS_RESULTS  1000u
#define MAX_FUNCS           16384u
#define MAX_IMPORTS         16384u
#define MAX_EXPORTS         16384u
#define MAX_GLOBALS         4096u
#define MAX_TABLES          64u
#define MAX_TABLE_ELEMS     65536u
#define MAX_MEM_PAGES_SPEC  65536u
#define MAX_LOCALS          4096u
#define MAX_VALUE_STACK     65536u
#define MAX_CALL_DEPTH      512u
#define MAX_CTRL_DEPTH      1024u
#define MAX_DATA_SEGS       16384u
#define MAX_ELEM_SEGS       16384u
#define MAX_CUSTOM_SEGS     1024u
#define MAX_BR_TABLE        65536u
#define MAX_FUNC_INSNS      262144u
#define MAX_TOTAL_INSNS     2000000u

/* Normalized 0xFC sub-opcodes live at 0x100 + subop; 0xFD SIMD128 live at 0x200 + subop */
#define OP_FC_BASE          0x100u
#define OP_FD_BASE          0x200u

typedef struct {
    uint64_t lo;
    uint64_t hi;
} wasm_val_t;

static _Atomic int64_t g_live_objects = 0;

int64_t mw_wasm_live_objects(void) {
    return atomic_load_explicit(&g_live_objects, memory_order_relaxed);
}

static void set_err(uint8_t *out, size_t cap, const char *msg) {
    if (out == NULL || cap == 0 || msg == NULL) return;
    size_t n = strlen(msg);
    if (n >= cap) n = cap - 1;
    memcpy(out, msg, n);
    out[n] = 0;
}

static uint64_t pack_funcref(uint32_t inst_tag, uint32_t func_idx) {
    return (((uint64_t)func_idx + 1u) << 32) | (uint64_t)inst_tag;
}

static bool valid_valtype(uint8_t t) {
    return t == WASM_VAL_I32 || t == WASM_VAL_I64 || t == WASM_VAL_F32 ||
           t == WASM_VAL_F64 || t == WASM_VAL_V128 || t == WASM_VAL_FUNCREF ||
           t == WASM_VAL_EXTERNREF;
}

static bool valid_reftype(uint8_t t) {
    return t == WASM_VAL_FUNCREF || t == WASM_VAL_EXTERNREF;
}

static bool is_num_or_vec_type(uint8_t t) {
    return t == WASM_VAL_I32 || t == WASM_VAL_I64 || t == WASM_VAL_F32 ||
           t == WASM_VAL_F64 || t == WASM_VAL_V128;
}

/* ---- Binary Reader & UTF-8 / LEB128 Validators ---- */

typedef struct {
    const uint8_t *p;
    const uint8_t *end;
    uint8_t       *err_out;
    size_t         err_cap;
} rd_t;

static bool rd_fail(rd_t *r, const char *msg) {
    set_err(r->err_out, r->err_cap, msg);
    return false;
}

static bool rd_u8(rd_t *r, uint8_t *out) {
    if (r->p >= r->end) return rd_fail(r, "unexpected end of WebAssembly module");
    *out = *r->p++;
    return true;
}

static bool rd_u32_le(rd_t *r, uint32_t *out) {
    if ((size_t)(r->end - r->p) < 4u) return rd_fail(r, "unexpected end reading u32");
    uint32_t v = (uint32_t)r->p[0] | ((uint32_t)r->p[1] << 8) |
                 ((uint32_t)r->p[2] << 16) | ((uint32_t)r->p[3] << 24);
    r->p += 4;
    *out = v;
    return true;
}

static bool rd_u64_le(rd_t *r, uint64_t *out) {
    if ((size_t)(r->end - r->p) < 8u) return rd_fail(r, "unexpected end reading u64");
    uint64_t v = 0;
    for (int i = 0; i < 8; i++) v |= ((uint64_t)r->p[i] << (i * 8));
    r->p += 8;
    *out = v;
    return true;
}

static bool rd_v128_le(rd_t *r, wasm_val_t *out) {
    if ((size_t)(r->end - r->p) < 16u) return rd_fail(r, "unexpected end reading v128");
    uint64_t lo = 0, hi = 0;
    for (int i = 0; i < 8; i++) lo |= ((uint64_t)r->p[i] << (i * 8));
    for (int i = 0; i < 8; i++) hi |= ((uint64_t)r->p[i + 8] << (i * 8));
    r->p += 16;
    out->lo = lo;
    out->hi = hi;
    return true;
}

static bool rd_uleb32(rd_t *r, uint32_t *out) {
    uint32_t res = 0;
    unsigned shift = 0;
    for (int i = 0; i < 5; i++) {
        uint8_t b = 0;
        if (!rd_u8(r, &b)) return false;
        if (i == 4 && (b & 0xF0u) != 0) {
            return rd_fail(r, (b & 0x80u) ? "integer representation too long" : "integer too large");
        }
        res |= (uint32_t)(b & 0x7Fu) << shift;
        if ((b & 0x80u) == 0) {
            *out = res;
            return true;
        }
        shift += 7;
    }
    return rd_fail(r, "integer representation too long");
}

static bool rd_sleb32(rd_t *r, int32_t *out) {
    uint32_t res = 0;
    unsigned shift = 0;
    for (int i = 0; i < 5; i++) {
        uint8_t b = 0;
        if (!rd_u8(r, &b)) return false;
        if (i == 4) {
            if ((b & 0x80u) != 0) return rd_fail(r, "integer representation too long");
            uint8_t top = b & 0x78u;
            if (top != 0x00u && top != 0x78u) return rd_fail(r, "integer too large");
        }
        res |= (uint32_t)(b & 0x7Fu) << shift;
        shift += 7;
        if ((b & 0x80u) == 0) {
            if (shift < 32u && (b & 0x40u) != 0) res |= (~0u << shift);
            *out = (int32_t)res;
            return true;
        }
    }
    return rd_fail(r, "integer representation too long");
}

static bool rd_sleb64(rd_t *r, int64_t *out) {
    uint64_t res = 0;
    unsigned shift = 0;
    for (int i = 0; i < 10; i++) {
        uint8_t b = 0;
        if (!rd_u8(r, &b)) return false;
        if (i == 9) {
            if ((b & 0x80u) != 0) return rd_fail(r, "integer representation too long");
            uint8_t top = b & 0x7Fu;
            if (top != 0x00u && top != 0x7Fu) return rd_fail(r, "integer too large");
        }
        res |= (uint64_t)(b & 0x7Fu) << shift;
        shift += 7;
        if ((b & 0x80u) == 0) {
            if (shift < 64u && (b & 0x40u) != 0) res |= (~(uint64_t)0 << shift);
            *out = (int64_t)res;
            return true;
        }
    }
    return rd_fail(r, "integer representation too long");
}

static bool rd_s33(rd_t *r, int64_t *out) {
    uint64_t res = 0;
    unsigned shift = 0;
    for (int i = 0; i < 5; i++) {
        uint8_t b = 0;
        if (!rd_u8(r, &b)) return false;
        if (i == 4) {
            if ((b & 0x80u) != 0) return rd_fail(r, "blocktype representation too long");
            uint8_t top = b & 0x70u;
            if (top != 0x00u && top != 0x70u) return rd_fail(r, "blocktype integer too large");
        }
        res |= (uint64_t)(b & 0x7Fu) << shift;
        shift += 7;
        if ((b & 0x80u) == 0) {
            if (shift < 64u && (b & 0x40u) != 0) res |= (~(uint64_t)0 << shift);
            *out = (int64_t)res;
            return true;
        }
    }
    return rd_fail(r, "blocktype representation too long");
}

static bool valid_utf8(const uint8_t *s, size_t n) {
    size_t i = 0;
    while (i < n) {
        uint8_t b = s[i];
        if (b < 0x80u) {
            i++;
        } else if (b >= 0xC2u && b <= 0xDFu) {
            if (i + 1 >= n || (s[i + 1] & 0xC0u) != 0x80u) return false;
            i += 2;
        } else if (b >= 0xE0u && b <= 0xEFu) {
            if (i + 2 >= n) return false;
            uint8_t b1 = s[i + 1], b2 = s[i + 2];
            if ((b1 & 0xC0u) != 0x80u || (b2 & 0xC0u) != 0x80u) return false;
            if (b == 0xE0u && b1 < 0xA0u) return false;
            if (b == 0xEDu && b1 > 0x9Fu) return false;
            i += 3;
        } else if (b >= 0xF0u && b <= 0xF4u) {
            if (i + 3 >= n) return false;
            uint8_t b1 = s[i + 1], b2 = s[i + 2], b3 = s[i + 3];
            if ((b1 & 0xC0u) != 0x80u || (b2 & 0xC0u) != 0x80u || (b3 & 0xC0u) != 0x80u) return false;
            if (b == 0xF0u && b1 < 0x90u) return false;
            if (b == 0xF4u && b1 > 0x8Fu) return false;
            i += 4;
        } else {
            return false;
        }
    }
    return true;
}

static bool rd_name(rd_t *r, char **out_s, size_t *out_len) {
    uint32_t len = 0;
    if (!rd_uleb32(r, &len)) return false;
    if ((size_t)(r->end - r->p) < (size_t)len) return rd_fail(r, "unexpected end reading name");
    if (!valid_utf8(r->p, len)) return rd_fail(r, "malformed UTF-8 encoding in name");
    char *s = (char *)malloc((size_t)len + 1u);
    if (s == NULL) return rd_fail(r, "out of memory");
    if (len > 0) memcpy(s, r->p, len);
    s[len] = 0;
    r->p += len;
    *out_s = s;
    *out_len = len;
    return true;
}

static bool rd_limits(rd_t *r, uint32_t max_allowed, uint32_t *min_out, uint8_t *has_max_out, uint32_t *max_out) {
    uint8_t flags = 0;
    if (!rd_u8(r, &flags)) return false;
    if (flags != 0u && flags != 1u) return rd_fail(r, "invalid limits flag");
    uint32_t mn = 0, mx = 0;
    if (!rd_uleb32(r, &mn)) return false;
    if (mn > max_allowed) return rd_fail(r, "limits minimum exceeds maximum allowed");
    if (flags == 1u) {
        if (!rd_uleb32(r, &mx)) return false;
        if (mx > max_allowed) return rd_fail(r, "limits maximum exceeds maximum allowed");
        if (mn > mx) return rd_fail(r, "size minimum must not be greater than maximum");
    }
    *min_out = mn;
    *has_max_out = flags;
    *max_out = mx;
    return true;
}

/* ---- Module IR Structures ---- */

typedef struct {
    uint8_t  *params;
    uint8_t  *results;
    uint32_t  n_params;
    uint32_t  n_results;
} wasm_type_t;

typedef struct {
    char     *mod;
    size_t    mod_len;
    char     *name;
    size_t    name_len;
    uint8_t   kind;
    uint32_t  type_idx;
    uint8_t   valtype;
    uint8_t   is_mut;
    uint8_t   reftype;
    uint8_t   has_max;
    uint32_t  min;
    uint32_t  max;
} wasm_import_t;

typedef struct {
    char     *name;
    size_t    name_len;
    uint8_t   kind;
    uint32_t  index;
} wasm_export_t;

typedef struct {
    char     *name;
    size_t    name_len;
    uint8_t  *data;
    size_t    data_len;
} wasm_custom_t;

typedef struct {
    uint8_t   kind;       /* 0=const, 1=global_get, 2=ref_null, 3=ref_func */
    uint8_t   valtype;
    uint32_t  index;      /* global_idx or func_idx */
    uint64_t  val;
    uint64_t  val_hi;
} wasm_constexpr_t;

typedef struct {
    uint8_t          valtype;
    uint8_t          is_mut;
    wasm_constexpr_t init;
} wasm_global_def_t;

typedef struct {
    uint8_t   reftype;
    uint8_t   has_max;
    uint32_t  min;
    uint32_t  max;
} wasm_table_def_t;

typedef struct {
    uint8_t           mode;     /* 0=active, 1=passive, 2=declarative */
    uint8_t           reftype;
    uint32_t          table_idx;
    wasm_constexpr_t  offset;
    uint32_t          n_elems;
    wasm_constexpr_t *elems;
} wasm_elem_seg_t;

typedef struct {
    uint8_t          mode;      /* 0=active, 1=passive */
    uint32_t         mem_idx;
    wasm_constexpr_t offset;
    uint8_t         *bytes;
    uint32_t         len;
} wasm_data_seg_t;

typedef struct {
    uint16_t op;
    uint16_t aux;
    uint32_t imm1;
    uint32_t imm2;
    uint64_t imm64;
} wasm_ins_t;

typedef struct {
    uint32_t    type_idx;
    uint32_t    n_params;
    uint32_t    n_locals;     /* total including params */
    uint8_t    *local_types;
    wasm_ins_t *insns;
    uint32_t    n_insns;
    uint32_t   *br_targets;
    uint32_t    n_br_targets;
    wasm_val_t *v128_imms;
    uint32_t    n_v128_imms;
} wasm_func_t;

typedef struct {
    _Atomic int64_t   refcount;
    wasm_type_t      *types;
    uint32_t          n_types;

    wasm_import_t    *imports;
    uint32_t          n_imports;
    uint32_t          n_func_imports;
    uint32_t          n_table_imports;
    uint32_t          n_mem_imports;
    uint32_t          n_global_imports;

    /* Flattened imported-item metadata for fast index lookup */
    uint32_t         *imp_func_types;
    wasm_table_def_t *imp_tables;
    wasm_global_def_t *imp_globals;
    uint8_t           has_imp_mem;
    uint32_t          imp_mem_min;
    uint8_t           imp_mem_has_max;
    uint32_t          imp_mem_max;

    uint32_t         *func_type_idxs; /* defined functions */
    wasm_func_t      *funcs;          /* defined functions */
    uint32_t          n_def_funcs;

    wasm_table_def_t *def_tables;
    uint32_t          n_def_tables;

    uint8_t           has_def_mem;
    uint32_t          def_mem_min;
    uint8_t           def_mem_has_max;
    uint32_t          def_mem_max;

    wasm_global_def_t *def_globals;
    uint32_t           n_def_globals;

    wasm_export_t    *exports;
    uint32_t          n_exports;

    int32_t           start_func; /* -1 if absent */

    wasm_elem_seg_t  *elems;
    uint32_t          n_elems;

    uint8_t           has_data_count;
    uint32_t          data_count;

    wasm_data_seg_t  *datas;
    uint32_t          n_datas;

    wasm_custom_t    *customs;
    uint32_t          n_customs;

    uint32_t          total_insns;
} wasm_module_t;

/* ---- Runtime Shared Objects ---- */

typedef struct {
    _Atomic int64_t refcount;
    uint8_t         valtype;
    uint8_t         is_mut;
    wasm_val_t      val;
} wasm_global_t;

typedef struct {
    _Atomic int64_t refcount;
    uint8_t         reftype;
    uint8_t         has_max;
    uint32_t        max_len;
    uint32_t        len;
    uint32_t        cap;
    uint64_t       *elems;
} wasm_table_t;

typedef struct {
    wasm_module_t  *mod;
    uint32_t        tag;
    wasm_global_t **globals;
    uint32_t        n_globals;
    wasm_table_t  **tables;
    uint32_t        n_tables;
    uint8_t        *data_dropped;
    uint8_t        *elem_dropped;
} wasm_instance_t;

typedef struct {
    uint8_t  kind;         /* 0=func, 1=block, 2=loop, 3=if */
    uint16_t param_arity;
    uint16_t result_arity;
    uint32_t stack_base;
    uint32_t loop_pc;
    uint32_t end_pc;
} wasm_ctrl_t;

typedef struct {
    uint32_t func_def_idx; /* index into mod->funcs[] */
    uint32_t pc;
    uint32_t locals_base;
    uint32_t stack_base;
    uint32_t ctrl_base;
    uint32_t ctrl_sp;
} wasm_frame_t;

typedef struct {
    wasm_instance_t *inst;
    wasm_val_t      *vals;
    uint32_t         sp;
    uint32_t         val_cap;
    wasm_val_t      *locals;
    uint32_t         locals_sp;
    uint32_t         locals_cap;
    wasm_ctrl_t     *ctrls;
    uint32_t         ctrl_cap;
    wasm_frame_t    *frames;
    uint32_t         fp;
    uint32_t         base_depth;
    uint8_t          paused_state; /* 0=run, 1=call_import, 2=mem_grow, 3=call_table, 4=done */
    uint32_t         paused_n_results;
    uint32_t         root_n_results;
} wasm_exec_t;

/* ---- Module Helpers ---- */

static uint32_t mod_total_funcs(const wasm_module_t *m) { return m->n_func_imports + m->n_def_funcs; }
static uint32_t mod_total_tables(const wasm_module_t *m) { return m->n_table_imports + m->n_def_tables; }
static uint32_t mod_total_mems(const wasm_module_t *m) { return m->n_mem_imports + (m->has_def_mem ? 1u : 0u); }
static uint32_t mod_total_globals(const wasm_module_t *m) { return m->n_global_imports + m->n_def_globals; }

static uint32_t mod_func_type_idx(const wasm_module_t *m, uint32_t func_idx) {
    if (func_idx < m->n_func_imports) return m->imp_func_types[func_idx];
    return m->func_type_idxs[func_idx - m->n_func_imports];
}

static const wasm_table_def_t *mod_table_def(const wasm_module_t *m, uint32_t idx) {
    if (idx < m->n_table_imports) return &m->imp_tables[idx];
    return &m->def_tables[idx - m->n_table_imports];
}

static const wasm_global_def_t *mod_global_def(const wasm_module_t *m, uint32_t idx) {
    if (idx < m->n_global_imports) return &m->imp_globals[idx];
    return &m->def_globals[idx - m->n_global_imports];
}

static bool wasm_types_eq(const wasm_type_t *a, const wasm_type_t *b) {
    if (a->n_params != b->n_params || a->n_results != b->n_results) return false;
    if (a->n_params > 0 && memcmp(a->params, b->params, a->n_params) != 0) return false;
    if (a->n_results > 0 && memcmp(a->results, b->results, a->n_results) != 0) return false;
    return true;
}

static void wasm_module_free(wasm_module_t *m) {
    if (m == NULL) return;
    for (uint32_t i = 0; i < m->n_types; i++) {
        free(m->types[i].params);
        free(m->types[i].results);
    }
    free(m->types);
    for (uint32_t i = 0; i < m->n_imports; i++) {
        free(m->imports[i].mod);
        free(m->imports[i].name);
    }
    free(m->imports);
    free(m->imp_func_types);
    free(m->imp_tables);
    free(m->imp_globals);
    free(m->func_type_idxs);
    if (m->funcs != NULL) {
        for (uint32_t i = 0; i < m->n_def_funcs; i++) {
            free(m->funcs[i].local_types);
            free(m->funcs[i].insns);
            free(m->funcs[i].br_targets);
            free(m->funcs[i].v128_imms);
        }
        free(m->funcs);
    }
    free(m->def_tables);
    free(m->def_globals);
    for (uint32_t i = 0; i < m->n_exports; i++) free(m->exports[i].name);
    free(m->exports);
    for (uint32_t i = 0; i < m->n_elems; i++) free(m->elems[i].elems);
    free(m->elems);
    for (uint32_t i = 0; i < m->n_datas; i++) free(m->datas[i].bytes);
    free(m->datas);
    for (uint32_t i = 0; i < m->n_customs; i++) {
        free(m->customs[i].name);
        free(m->customs[i].data);
    }
    free(m->customs);
    free(m);
    atomic_fetch_sub_explicit(&g_live_objects, 1, memory_order_relaxed);
}

void mw_wasm_mod_retain(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m != NULL) atomic_fetch_add_explicit(&m->refcount, 1, memory_order_relaxed);
}

void mw_wasm_mod_release(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL) return;
    if (atomic_fetch_sub_explicit(&m->refcount, 1, memory_order_acq_rel) == 1) {
        wasm_module_free(m);
    }
}

/* ---- Constant Expression Parser & Validator ---- */

static bool parse_constexpr(rd_t *r, const wasm_module_t *m, uint8_t expected_type,
                            bool allow_func_refs, wasm_constexpr_t *out) {
    uint8_t op = 0;
    if (!rd_u8(r, &op)) return false;
    memset(out, 0, sizeof(*out));
    uint8_t got = 0;
    if (op == 0x41u) { /* i32.const */
        int32_t v = 0;
        if (!rd_sleb32(r, &v)) return false;
        out->kind = 0;
        out->val = (uint64_t)(uint32_t)v;
        got = WASM_VAL_I32;
    } else if (op == 0x42u) { /* i64.const */
        int64_t v = 0;
        if (!rd_sleb64(r, &v)) return false;
        out->kind = 0;
        out->val = (uint64_t)v;
        got = WASM_VAL_I64;
    } else if (op == 0x43u) { /* f32.const */
        uint32_t v = 0;
        if (!rd_u32_le(r, &v)) return false;
        out->kind = 0;
        out->val = (uint64_t)v;
        got = WASM_VAL_F32;
    } else if (op == 0x44u) { /* f64.const */
        uint64_t v = 0;
        if (!rd_u64_le(r, &v)) return false;
        out->kind = 0;
        out->val = v;
        got = WASM_VAL_F64;
    } else if (op == 0xD0u) { /* ref.null */
        uint8_t rt = 0;
        if (!rd_u8(r, &rt) || !valid_reftype(rt)) return rd_fail(r, "invalid reftype in ref.null");
        out->kind = 2;
        out->val = 0;
        got = rt;
    } else if (op == 0xD2u) { /* ref.func */
        uint32_t fidx = 0;
        if (!rd_uleb32(r, &fidx)) return false;
        if (allow_func_refs && fidx >= mod_total_funcs(m)) return rd_fail(r, "unknown function in ref.func");
        out->kind = 3;
        out->index = fidx;
        got = WASM_VAL_FUNCREF;
    } else if (op == 0x23u) { /* global.get */
        uint32_t gidx = 0;
        if (!rd_uleb32(r, &gidx)) return false;
        if (gidx >= m->n_global_imports) return rd_fail(r, "global.get in constant expression must reference an imported global");
        if (m->imp_globals[gidx].is_mut != 0) return rd_fail(r, "global.get in constant expression must reference an immutable global");
        out->kind = 1;
        out->index = gidx;
        got = m->imp_globals[gidx].valtype;
    } else if (op == 0xFDu) { /* v128.const in constant expression */
        uint32_t sub = 0;
        if (!rd_uleb32(r, &sub) || sub != 0x0Cu) return rd_fail(r, "constant expression required");
        wasm_val_t v = { 0, 0 };
        if (!rd_v128_le(r, &v)) return false;
        out->kind = 0;
        out->val = v.lo;
        out->val_hi = v.hi;
        got = WASM_VAL_V128;
    } else {
        return rd_fail(r, "constant expression required");
    }
    uint8_t end_op = 0;
    if (!rd_u8(r, &end_op) || end_op != 0x0Bu) return rd_fail(r, "expected end opcode in constant expression");
    if (got != expected_type) return rd_fail(r, "type mismatch in constant expression");
    out->valtype = got;
    return true;
}

/* ---- Function Body Validator + Pre-Decoder (Wasm Appendix A) ---- */

typedef struct {
    uint8_t  kind;         /* 0=func, 1=block, 2=loop, 3=if */
    uint32_t start_pc;     /* index of block/loop/if insn (unused for func) */
    uint32_t else_pc;      /* UINT32_MAX if none */
    uint32_t height;       /* operand type stack height at entry (excluding params) */
    bool     unreachable;
    bool     has_else;
    uint8_t  param_inline; /* single param or 0 */
    uint8_t  res_inline;   /* single res or 0 */
    uint32_t type_idx;     /* UINT32_MAX if inline blocktype */
} vctrl_t;

typedef struct {
    wasm_module_t *mod;
    wasm_func_t   *fn;
    rd_t          *r;

    uint8_t       *vstk;
    uint32_t       vsp;
    uint32_t       vcap;

    vctrl_t       *cstk;
    uint32_t       csp;

    wasm_ins_t    *insns;
    uint32_t       n_insns;
    uint32_t       cap_insns;

    uint32_t      *br_targets;
    uint32_t       n_br;
    uint32_t       cap_br;

    wasm_val_t    *v128_imms;
    uint32_t       n_v128;
    uint32_t       cap_v128;
} vctx_t;

static void vctrl_sig(const vctx_t *v, const vctrl_t *c,
                      const uint8_t **params, uint32_t *np,
                      const uint8_t **results, uint32_t *nr) {
    if (c->type_idx != UINT32_MAX) {
        const wasm_type_t *t = &v->mod->types[c->type_idx];
        *params = t->params;
        *np = t->n_params;
        *results = t->results;
        *nr = t->n_results;
    } else {
        *params = &c->param_inline;
        *np = c->param_inline ? 1u : 0u;
        *results = &c->res_inline;
        *nr = c->res_inline ? 1u : 0u;
    }
}

static void vctrl_label(const vctx_t *v, const vctrl_t *c, const uint8_t **types, uint32_t *n) {
    const uint8_t *p = NULL, *r = NULL;
    uint32_t np = 0, nr = 0;
    vctrl_sig(v, c, &p, &np, &r, &nr);
    if (c->kind == 2u) { /* loop labels branch to params */
        *types = p;
        *n = np;
    } else {
        *types = r;
        *n = nr;
    }
}

static bool v_push(vctx_t *v, uint8_t t) {
    if (v->vsp >= MAX_VALUE_STACK) return rd_fail(v->r, "value stack limit exceeded");
    if (v->vsp >= v->vcap) {
        uint32_t ncap = v->vcap ? v->vcap * 2u : 128u;
        if (ncap > MAX_VALUE_STACK) ncap = MAX_VALUE_STACK;
        uint8_t *nv = (uint8_t *)realloc(v->vstk, ncap);
        if (nv == NULL) return rd_fail(v->r, "out of memory");
        v->vstk = nv;
        v->vcap = ncap;
    }
    v->vstk[v->vsp++] = t;
    return true;
}

static bool v_pop_any(vctx_t *v, uint8_t *out) {
    const vctrl_t *c = &v->cstk[v->csp - 1u];
    if (v->vsp == c->height) {
        if (c->unreachable) {
            *out = WASM_VAL_UNKNOWN;
            return true;
        }
        return rd_fail(v->r, "type mismatch: operand stack underflow");
    }
    *out = v->vstk[--v->vsp];
    return true;
}

static bool v_pop_expect(vctx_t *v, uint8_t want) {
    uint8_t got = 0;
    if (!v_pop_any(v, &got)) return false;
    if (got != want && got != WASM_VAL_UNKNOWN && want != WASM_VAL_UNKNOWN) {
        return rd_fail(v->r, "type mismatch");
    }
    return true;
}

static bool v_pop_slice(vctx_t *v, const uint8_t *ts, uint32_t n) {
    for (uint32_t i = n; i > 0; i--) {
        if (!v_pop_expect(v, ts[i - 1u])) return false;
    }
    return true;
}

static bool v_push_slice(vctx_t *v, const uint8_t *ts, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) {
        if (!v_push(v, ts[i])) return false;
    }
    return true;
}

static void v_mark_unreachable(vctx_t *v) {
    vctrl_t *c = &v->cstk[v->csp - 1u];
    v->vsp = c->height;
    c->unreachable = true;
}

static bool v_emit(vctx_t *v, wasm_ins_t ins, uint32_t *pc_out) {
    if (v->n_insns >= MAX_FUNC_INSNS || v->mod->total_insns + v->n_insns >= MAX_TOTAL_INSNS) {
        return rd_fail(v->r, "function instruction count limit exceeded");
    }
    if (v->n_insns >= v->cap_insns) {
        uint32_t ncap = v->cap_insns ? v->cap_insns * 2u : 64u;
        if (ncap > MAX_FUNC_INSNS) ncap = MAX_FUNC_INSNS;
        wasm_ins_t *ni = (wasm_ins_t *)realloc(v->insns, (size_t)ncap * sizeof(wasm_ins_t));
        if (ni == NULL) return rd_fail(v->r, "out of memory");
        v->insns = ni;
        v->cap_insns = ncap;
    }
    if (pc_out != NULL) *pc_out = v->n_insns;
    v->insns[v->n_insns++] = ins;
    return true;
}

static bool v_push_br(vctx_t *v, uint32_t label) {
    if (v->n_br >= v->cap_br) {
        uint32_t ncap = v->cap_br ? v->cap_br * 2u : 64u;
        uint32_t *nb = (uint32_t *)realloc(v->br_targets, (size_t)ncap * sizeof(uint32_t));
        if (nb == NULL) return rd_fail(v->r, "out of memory");
        v->br_targets = nb;
        v->cap_br = ncap;
    }
    v->br_targets[v->n_br++] = label;
    return true;
}

static bool v_push_v128(vctx_t *v, wasm_val_t val, uint32_t *idx_out) {
    if (v->n_v128 >= MAX_FUNC_INSNS) return rd_fail(v->r, "too many v128 immediates");
    if (v->n_v128 >= v->cap_v128) {
        uint32_t ncap = v->cap_v128 ? v->cap_v128 * 2u : 16u;
        if (ncap > MAX_FUNC_INSNS) ncap = MAX_FUNC_INSNS;
        wasm_val_t *nv = (wasm_val_t *)realloc(v->v128_imms, (size_t)ncap * sizeof(wasm_val_t));
        if (nv == NULL) return rd_fail(v->r, "out of memory");
        v->v128_imms = nv;
        v->cap_v128 = ncap;
    }
    *idx_out = v->n_v128;
    v->v128_imms[v->n_v128++] = val;
    return true;
}

static bool v_memarg(vctx_t *v, uint32_t max_align_log2, uint32_t *offset_out) {
    if (mod_total_mems(v->mod) == 0) return rd_fail(v->r, "unknown memory 0");
    uint32_t align = 0, off = 0;
    if (!rd_uleb32(v->r, &align) || !rd_uleb32(v->r, &off)) return false;
    if (align > max_align_log2) return rd_fail(v->r, "alignment must not be larger than natural");
    *offset_out = off;
    return true;
}

static bool validate_and_decode_func(wasm_module_t *mod, uint32_t def_idx, rd_t *r) {
    wasm_func_t *fn = &mod->funcs[def_idx];
    uint32_t type_idx = mod->func_type_idxs[def_idx];
    const wasm_type_t *ft = &mod->types[type_idx];
    fn->type_idx = type_idx;
    fn->n_params = ft->n_params;

    /* Read locals declaration */
    uint32_t n_groups = 0;
    if (!rd_uleb32(r, &n_groups)) return false;
    uint32_t total_locals = ft->n_params;
    uint8_t *ltypes = NULL;
    uint32_t lcap = total_locals > 0 ? total_locals : 16u;
    ltypes = (uint8_t *)malloc(lcap);
    if (ltypes == NULL) return rd_fail(r, "out of memory");
    if (ft->n_params > 0) memcpy(ltypes, ft->params, ft->n_params);

    for (uint32_t g = 0; g < n_groups; g++) {
        uint32_t cnt = 0;
        uint8_t lt = 0;
        if (!rd_uleb32(r, &cnt) || !rd_u8(r, &lt)) { free(ltypes); return false; }
        if (!valid_valtype(lt)) { free(ltypes); return rd_fail(r, "invalid local type"); }
        if (cnt > MAX_LOCALS || total_locals > MAX_LOCALS - cnt) {
            free(ltypes);
            return rd_fail(r, "too many locals");
        }
        if (total_locals + cnt > lcap) {
            uint32_t ncap = total_locals + cnt;
            uint8_t *nl = (uint8_t *)realloc(ltypes, ncap);
            if (nl == NULL) { free(ltypes); return rd_fail(r, "out of memory"); }
            ltypes = nl;
            lcap = ncap;
        }
        memset(ltypes + total_locals, lt, cnt);
        total_locals += cnt;
    }
    fn->n_locals = total_locals;
    fn->local_types = ltypes;

    vctx_t v;
    memset(&v, 0, sizeof(v));
    v.mod = mod;
    v.fn = fn;
    v.r = r;
    v.cstk = (vctrl_t *)calloc(MAX_CTRL_DEPTH, sizeof(vctrl_t));
    if (v.cstk == NULL) return rd_fail(r, "out of memory");

    /* Push root function control frame */
    v.cstk[0].kind = 0u;
    v.cstk[0].start_pc = 0;
    v.cstk[0].else_pc = UINT32_MAX;
    v.cstk[0].height = 0;
    v.cstk[0].unreachable = false;
    v.cstk[0].has_else = false;
    v.cstk[0].type_idx = type_idx;
    v.csp = 1u;

    bool ok = true;
    while (ok && v.csp > 0) {
        uint8_t op = 0;
        if (!rd_u8(r, &op)) { ok = false; break; }
        wasm_ins_t ins;
        memset(&ins, 0, sizeof(ins));
        ins.op = op;

        switch (op) {
        case 0x00u: /* unreachable */
            v_mark_unreachable(&v);
            ok = v_emit(&v, ins, NULL);
            break;
        case 0x01u: /* nop */
            /* Valid, no need to bloat bytecode stream */
            break;
        case 0x02u: /* block */
        case 0x03u: /* loop */
        case 0x04u: { /* if */
            int64_t bt = 0;
            if (!rd_s33(r, &bt)) { ok = false; break; }
            if (op == 0x04u && !v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
            if (v.csp >= MAX_CTRL_DEPTH) { ok = rd_fail(r, "control nesting limit exceeded"); break; }

            vctrl_t nc;
            memset(&nc, 0, sizeof(nc));
            nc.kind = (op == 0x02u) ? 1u : (op == 0x03u ? 2u : 3u);
            nc.else_pc = UINT32_MAX;
            nc.type_idx = UINT32_MAX;
            if (bt == -64) {
                /* empty blocktype 0x40 */
            } else if (bt < 0) {
                uint8_t vt = (uint8_t)(bt & 0x7Fu);
                if (!valid_valtype(vt)) { ok = rd_fail(r, "invalid block type"); break; }
                nc.res_inline = vt;
            } else {
                if ((uint64_t)bt >= mod->n_types) { ok = rd_fail(r, "unknown block type index"); break; }
                nc.type_idx = (uint32_t)bt;
            }
            const uint8_t *ps = NULL, *rs = NULL;
            uint32_t np = 0, nr = 0;
            vctrl_sig(&v, &nc, &ps, &np, &rs, &nr);
            if (!v_pop_slice(&v, ps, np)) { ok = false; break; }
            nc.height = v.vsp;
            if (!v_push_slice(&v, ps, np)) { ok = false; break; }

            ins.imm1 = np | (nr << 16);
            ins.imm2 = UINT32_MAX;
            uint32_t pc = 0;
            if (!v_emit(&v, ins, &pc)) { ok = false; break; }
            nc.start_pc = pc;
            v.cstk[v.csp++] = nc;
            break;
        }
        case 0x05u: { /* else */
            vctrl_t *c = &v.cstk[v.csp - 1u];
            if (c->kind != 3u || c->has_else) { ok = rd_fail(r, "unexpected else"); break; }
            const uint8_t *ps = NULL, *rs = NULL;
            uint32_t np = 0, nr = 0;
            vctrl_sig(&v, c, &ps, &np, &rs, &nr);
            if (!v_pop_slice(&v, rs, nr)) { ok = false; break; }
            if (v.vsp != c->height) { ok = rd_fail(r, "type mismatch at else"); break; }
            c->has_else = true;
            c->unreachable = false;
            if (!v_push_slice(&v, ps, np)) { ok = false; break; }
            uint32_t pc = 0;
            if (!v_emit(&v, ins, &pc)) { ok = false; break; }
            c->else_pc = pc;
            v.insns[c->start_pc].imm2 = pc;
            break;
        }
        case 0x0Bu: { /* end */
            vctrl_t c = v.cstk[v.csp - 1u];
            const uint8_t *ps = NULL, *rs = NULL;
            uint32_t np = 0, nr = 0;
            vctrl_sig(&v, &c, &ps, &np, &rs, &nr);
            if (c.kind == 3u && !c.has_else) {
                /* if without else: params must equal results */
                if (np != nr || (np > 0 && memcmp(ps, rs, np) != 0)) {
                    ok = rd_fail(r, "type mismatch: if without else must have matching param and result types");
                    break;
                }
            }
            if (!v_pop_slice(&v, rs, nr)) { ok = false; break; }
            if (v.vsp != c.height) { ok = rd_fail(r, "type mismatch at end of block"); break; }
            v.csp--;
            uint32_t pc = 0;
            if (!v_emit(&v, ins, &pc)) { ok = false; break; }
            if (c.kind != 0u) {
                v.insns[c.start_pc].imm64 = (uint64_t)pc;
                if (c.has_else) v.insns[c.else_pc].imm1 = pc;
                if (!v_push_slice(&v, rs, nr)) { ok = false; break; }
            }
            break;
        }
        case 0x0Cu: { /* br */
            uint32_t depth = 0;
            if (!rd_uleb32(r, &depth)) { ok = false; break; }
            if (depth >= v.csp) { ok = rd_fail(r, "unknown label"); break; }
            const uint8_t *lt = NULL;
            uint32_t ln = 0;
            vctrl_label(&v, &v.cstk[v.csp - 1u - depth], &lt, &ln);
            if (!v_pop_slice(&v, lt, ln)) { ok = false; break; }
            v_mark_unreachable(&v);
            ins.imm1 = depth;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x0Du: { /* br_if */
            uint32_t depth = 0;
            if (!rd_uleb32(r, &depth)) { ok = false; break; }
            if (depth >= v.csp) { ok = rd_fail(r, "unknown label"); break; }
            if (!v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
            const uint8_t *lt = NULL;
            uint32_t ln = 0;
            vctrl_label(&v, &v.cstk[v.csp - 1u - depth], &lt, &ln);
            if (!v_pop_slice(&v, lt, ln) || !v_push_slice(&v, lt, ln)) { ok = false; break; }
            ins.imm1 = depth;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x0Eu: { /* br_table */
            uint32_t cnt = 0;
            if (!rd_uleb32(r, &cnt)) { ok = false; break; }
            if (cnt > MAX_BR_TABLE) { ok = rd_fail(r, "br_table too large"); break; }
            if (!v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
            uint32_t start = v.n_br;
            for (uint32_t i = 0; i <= cnt; i++) {
                uint32_t lbl = 0;
                if (!rd_uleb32(r, &lbl)) { ok = false; break; }
                if (lbl >= v.csp) { ok = rd_fail(r, "unknown label in br_table"); break; }
                if (!v_push_br(&v, lbl)) { ok = false; break; }
            }
            if (!ok) break;
            uint32_t def_lbl = v.br_targets[start + cnt];
            const uint8_t *dlt = NULL;
            uint32_t dln = 0;
            vctrl_label(&v, &v.cstk[v.csp - 1u - def_lbl], &dlt, &dln);
            for (uint32_t i = 0; i < cnt; i++) {
                uint32_t lbl = v.br_targets[start + i];
                const uint8_t *lt = NULL;
                uint32_t ln = 0;
                vctrl_label(&v, &v.cstk[v.csp - 1u - lbl], &lt, &ln);
                if (ln != dln) { ok = rd_fail(r, "br_table target arity mismatch"); break; }
                if (!v_pop_slice(&v, lt, ln) || !v_push_slice(&v, lt, ln)) { ok = false; break; }
            }
            if (!ok) break;
            if (!v_pop_slice(&v, dlt, dln)) { ok = false; break; }
            v_mark_unreachable(&v);
            ins.imm1 = start;
            ins.imm2 = cnt;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x0Fu: { /* return */
            const uint8_t *lt = NULL;
            uint32_t ln = 0;
            vctrl_label(&v, &v.cstk[0], &lt, &ln);
            if (!v_pop_slice(&v, lt, ln)) { ok = false; break; }
            v_mark_unreachable(&v);
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x10u: { /* call */
            uint32_t fidx = 0;
            if (!rd_uleb32(r, &fidx)) { ok = false; break; }
            if (fidx >= mod_total_funcs(mod)) { ok = rd_fail(r, "unknown function"); break; }
            const wasm_type_t *ct = &mod->types[mod_func_type_idx(mod, fidx)];
            if (!v_pop_slice(&v, ct->params, ct->n_params) ||
                !v_push_slice(&v, ct->results, ct->n_results)) { ok = false; break; }
            ins.imm1 = fidx;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x11u: { /* call_indirect */
            uint32_t tidx = 0, tbl_idx = 0;
            if (!rd_uleb32(r, &tidx) || !rd_uleb32(r, &tbl_idx)) { ok = false; break; }
            if (tidx >= mod->n_types) { ok = rd_fail(r, "unknown type in call_indirect"); break; }
            if (tbl_idx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table in call_indirect"); break; }
            if (mod_table_def(mod, tbl_idx)->reftype != WASM_VAL_FUNCREF) {
                ok = rd_fail(r, "call_indirect table must have funcref type");
                break;
            }
            const wasm_type_t *ct = &mod->types[tidx];
            if (!v_pop_expect(&v, WASM_VAL_I32) ||
                !v_pop_slice(&v, ct->params, ct->n_params) ||
                !v_push_slice(&v, ct->results, ct->n_results)) { ok = false; break; }
            ins.imm1 = tidx;
            ins.imm2 = tbl_idx;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x1Au: { /* drop */
            uint8_t dummy = 0;
            if (!v_pop_any(&v, &dummy)) { ok = false; break; }
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x1Bu: { /* select (untyped) */
            uint8_t t1 = 0, t2 = 0;
            if (!v_pop_expect(&v, WASM_VAL_I32) || !v_pop_any(&v, &t1) || !v_pop_any(&v, &t2)) {
                ok = false; break;
            }
            if ((t1 != WASM_VAL_UNKNOWN && !is_num_or_vec_type(t1)) ||
                (t2 != WASM_VAL_UNKNOWN && !is_num_or_vec_type(t2))) {
                ok = rd_fail(r, "untyped select requires numeric or vector types");
                break;
            }
            if (t1 != t2 && t1 != WASM_VAL_UNKNOWN && t2 != WASM_VAL_UNKNOWN) {
                ok = rd_fail(r, "type mismatch in select");
                break;
            }
            uint8_t res = (t1 != WASM_VAL_UNKNOWN) ? t1 : t2;
            if (!v_push(&v, res)) { ok = false; break; }
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x1Cu: { /* select t* (typed) */
            uint32_t cnt = 0;
            uint8_t vt = 0;
            if (!rd_uleb32(r, &cnt)) { ok = false; break; }
            if (cnt != 1u) { ok = rd_fail(r, "typed select requires arity 1"); break; }
            if (!rd_u8(r, &vt) || !valid_valtype(vt)) { ok = rd_fail(r, "invalid valtype in select"); break; }
            if (!v_pop_expect(&v, WASM_VAL_I32) || !v_pop_expect(&v, vt) ||
                !v_pop_expect(&v, vt) || !v_push(&v, vt)) { ok = false; break; }
            ins.op = 0x1Bu; /* identical runtime behavior */
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x20u: /* local.get */
        case 0x21u: /* local.set */
        case 0x22u: { /* local.tee */
            uint32_t lidx = 0;
            if (!rd_uleb32(r, &lidx)) { ok = false; break; }
            if (lidx >= fn->n_locals) { ok = rd_fail(r, "unknown local"); break; }
            uint8_t lt = fn->local_types[lidx];
            if (op == 0x20u) {
                ok = v_push(&v, lt);
            } else if (op == 0x21u) {
                ok = v_pop_expect(&v, lt);
            } else {
                ok = v_pop_expect(&v, lt) && v_push(&v, lt);
            }
            if (ok) { ins.imm1 = lidx; ok = v_emit(&v, ins, NULL); }
            break;
        }
        case 0x23u: /* global.get */
        case 0x24u: { /* global.set */
            uint32_t gidx = 0;
            if (!rd_uleb32(r, &gidx)) { ok = false; break; }
            if (gidx >= mod_total_globals(mod)) { ok = rd_fail(r, "unknown global"); break; }
            const wasm_global_def_t *gd = mod_global_def(mod, gidx);
            if (op == 0x23u) {
                ok = v_push(&v, gd->valtype);
            } else {
                if (gd->is_mut == 0) { ok = rd_fail(r, "global is immutable"); break; }
                ok = v_pop_expect(&v, gd->valtype);
            }
            if (ok) { ins.imm1 = gidx; ok = v_emit(&v, ins, NULL); }
            break;
        }
        case 0x25u: /* table.get */
        case 0x26u: { /* table.set */
            uint32_t tidx = 0;
            if (!rd_uleb32(r, &tidx)) { ok = false; break; }
            if (tidx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table"); break; }
            uint8_t rt = mod_table_def(mod, tidx)->reftype;
            if (op == 0x25u) {
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, rt);
            } else {
                ok = v_pop_expect(&v, rt) && v_pop_expect(&v, WASM_VAL_I32);
            }
            if (ok) { ins.imm1 = tidx; ok = v_emit(&v, ins, NULL); }
            break;
        }
        /* Memory loads */
        case 0x28u: case 0x29u: case 0x2Au: case 0x2Bu:
        case 0x2Cu: case 0x2Du: case 0x2Eu: case 0x2Fu:
        case 0x30u: case 0x31u: case 0x32u: case 0x33u:
        case 0x34u: case 0x35u: {
            static const uint8_t load_align[14] = { 2, 3, 2, 3, 0, 0, 1, 1, 0, 0, 1, 1, 2, 2 };
            static const uint8_t load_type[14] = {
                WASM_VAL_I32, WASM_VAL_I64, WASM_VAL_F32, WASM_VAL_F64,
                WASM_VAL_I32, WASM_VAL_I32, WASM_VAL_I32, WASM_VAL_I32,
                WASM_VAL_I64, WASM_VAL_I64, WASM_VAL_I64, WASM_VAL_I64,
                WASM_VAL_I64, WASM_VAL_I64
            };
            uint32_t off = 0;
            unsigned k = op - 0x28u;
            if (!v_memarg(&v, load_align[k], &off) ||
                !v_pop_expect(&v, WASM_VAL_I32) || !v_push(&v, load_type[k])) { ok = false; break; }
            ins.imm1 = off;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        /* Memory stores */
        case 0x36u: case 0x37u: case 0x38u: case 0x39u:
        case 0x3Au: case 0x3Bu: case 0x3Cu: case 0x3Du: case 0x3Eu: {
            static const uint8_t store_align[9] = { 2, 3, 2, 3, 0, 1, 0, 1, 2 };
            static const uint8_t store_type[9] = {
                WASM_VAL_I32, WASM_VAL_I64, WASM_VAL_F32, WASM_VAL_F64,
                WASM_VAL_I32, WASM_VAL_I32, WASM_VAL_I64, WASM_VAL_I64, WASM_VAL_I64
            };
            uint32_t off = 0;
            unsigned k = op - 0x36u;
            if (!v_memarg(&v, store_align[k], &off) ||
                !v_pop_expect(&v, store_type[k]) || !v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
            ins.imm1 = off;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x3Fu: /* memory.size */
        case 0x40u: { /* memory.grow */
            uint8_t midx = 0;
            if (!rd_u8(r, &midx)) { ok = false; break; }
            if (midx != 0u) { ok = rd_fail(r, "zero byte expected after memory.size/grow"); break; }
            if (mod_total_mems(mod) == 0) { ok = rd_fail(r, "unknown memory 0"); break; }
            if (op == 0x40u && !v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
            if (!v_push(&v, WASM_VAL_I32)) { ok = false; break; }
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x41u: { /* i32.const */
            int32_t val = 0;
            if (!rd_sleb32(r, &val) || !v_push(&v, WASM_VAL_I32)) { ok = false; break; }
            ins.imm1 = (uint32_t)val;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x42u: { /* i64.const */
            int64_t val = 0;
            if (!rd_sleb64(r, &val) || !v_push(&v, WASM_VAL_I64)) { ok = false; break; }
            ins.imm64 = (uint64_t)val;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x43u: { /* f32.const */
            uint32_t bits = 0;
            if (!rd_u32_le(r, &bits) || !v_push(&v, WASM_VAL_F32)) { ok = false; break; }
            ins.imm64 = (uint64_t)bits;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        case 0x44u: { /* f64.const */
            uint64_t bits = 0;
            if (!rd_u64_le(r, &bits) || !v_push(&v, WASM_VAL_F64)) { ok = false; break; }
            ins.imm64 = bits;
            ok = v_emit(&v, ins, NULL);
            break;
        }
        /* i32 unary/binary comparisons & arithmetic */
        case 0x45u: /* i32.eqz */
            ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x46u: case 0x47u: case 0x48u: case 0x49u: case 0x4Au:
        case 0x4Bu: case 0x4Cu: case 0x4Du: case 0x4Eu: case 0x4Fu:
        case 0x6Au: case 0x6Bu: case 0x6Cu: case 0x6Du: case 0x6Eu:
        case 0x6Fu: case 0x70u: case 0x71u: case 0x72u: case 0x73u:
        case 0x74u: case 0x75u: case 0x76u: case 0x77u: case 0x78u:
            ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                 v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x67u: case 0x68u: case 0x69u: /* i32 clz/ctz/popcnt */
        case 0xC0u: case 0xC1u:             /* i32.extend8_s / extend16_s */
            ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;

        /* i64 comparisons & arithmetic */
        case 0x50u: /* i64.eqz */
            ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x51u: case 0x52u: case 0x53u: case 0x54u: case 0x55u:
        case 0x56u: case 0x57u: case 0x58u: case 0x59u: case 0x5Au:
            ok = v_pop_expect(&v, WASM_VAL_I64) && v_pop_expect(&v, WASM_VAL_I64) &&
                 v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x79u: case 0x7Au: case 0x7Bu: /* i64 clz/ctz/popcnt */
        case 0xC2u: case 0xC3u: case 0xC4u: /* i64.extend8/16/32_s */
            ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL);
            break;
        case 0x7Cu: case 0x7Du: case 0x7Eu: case 0x7Fu: case 0x80u:
        case 0x81u: case 0x82u: case 0x83u: case 0x84u: case 0x85u:
        case 0x86u: case 0x87u: case 0x88u: case 0x89u: case 0x8Au:
            ok = v_pop_expect(&v, WASM_VAL_I64) && v_pop_expect(&v, WASM_VAL_I64) &&
                 v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL);
            break;

        /* f32 comparisons & arithmetic */
        case 0x5Bu: case 0x5Cu: case 0x5Du: case 0x5Eu: case 0x5Fu: case 0x60u:
            ok = v_pop_expect(&v, WASM_VAL_F32) && v_pop_expect(&v, WASM_VAL_F32) &&
                 v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x8Bu: case 0x8Cu: case 0x8Du: case 0x8Eu: case 0x8Fu: case 0x90u: case 0x91u:
            ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL);
            break;
        case 0x92u: case 0x93u: case 0x94u: case 0x95u: case 0x96u: case 0x97u: case 0x98u:
            ok = v_pop_expect(&v, WASM_VAL_F32) && v_pop_expect(&v, WASM_VAL_F32) &&
                 v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL);
            break;

        /* f64 comparisons & arithmetic */
        case 0x61u: case 0x62u: case 0x63u: case 0x64u: case 0x65u: case 0x66u:
            ok = v_pop_expect(&v, WASM_VAL_F64) && v_pop_expect(&v, WASM_VAL_F64) &&
                 v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        case 0x99u: case 0x9Au: case 0x9Bu: case 0x9Cu: case 0x9Du: case 0x9Eu: case 0x9Fu:
            ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL);
            break;
        case 0xA0u: case 0xA1u: case 0xA2u: case 0xA3u: case 0xA4u: case 0xA5u: case 0xA6u:
            ok = v_pop_expect(&v, WASM_VAL_F64) && v_pop_expect(&v, WASM_VAL_F64) &&
                 v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL);
            break;

        /* Conversions */
        case 0xA7u: ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
        case 0xA8u: case 0xA9u: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
        case 0xAAu: case 0xABu: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
        case 0xACu: case 0xADu: ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
        case 0xAEu: case 0xAFu: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
        case 0xB0u: case 0xB1u: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
        case 0xB2u: case 0xB3u: ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL); break;
        case 0xB4u: case 0xB5u: ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL); break;
        case 0xB6u: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL); break;
        case 0xB7u: case 0xB8u: ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL); break;
        case 0xB9u: case 0xBAu: ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL); break;
        case 0xBBu: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL); break;
        case 0xBCu: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
        case 0xBDu: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
        case 0xBEu: ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_F32) && v_emit(&v, ins, NULL); break;
        case 0xBFu: ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_F64) && v_emit(&v, ins, NULL); break;

        /* Reference instructions */
        case 0xD0u: { /* ref.null */
            uint8_t rt = 0;
            if (!rd_u8(r, &rt) || !valid_reftype(rt)) { ok = rd_fail(r, "invalid reftype"); break; }
            ins.imm1 = rt;
            ok = v_push(&v, rt) && v_emit(&v, ins, NULL);
            break;
        }
        case 0xD1u: { /* ref.is_null */
            uint8_t t = 0;
            if (!v_pop_any(&v, &t)) { ok = false; break; }
            if (t != WASM_VAL_UNKNOWN && !valid_reftype(t)) { ok = rd_fail(r, "ref.is_null expects reference type"); break; }
            ok = v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
            break;
        }
        case 0xD2u: { /* ref.func */
            uint32_t fidx = 0;
            if (!rd_uleb32(r, &fidx)) { ok = false; break; }
            if (fidx >= mod_total_funcs(mod)) { ok = rd_fail(r, "unknown function in ref.func"); break; }
            ins.imm1 = fidx;
            ok = v_push(&v, WASM_VAL_FUNCREF) && v_emit(&v, ins, NULL);
            break;
        }

        /* 0xFC prefix: saturating trunc + bulk memory + table ops */
        case 0xFCu: {
            uint32_t sub = 0;
            if (!rd_uleb32(r, &sub)) { ok = false; break; }
            if (sub > 17u) { ok = rd_fail(r, "unsupported 0xFC opcode"); break; }
            ins.op = (uint16_t)(OP_FC_BASE + sub);
            switch (sub) {
            case 0u: case 1u: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
            case 2u: case 3u: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL); break;
            case 4u: case 5u: ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
            case 6u: case 7u: ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_I64) && v_emit(&v, ins, NULL); break;
            case 8u: { /* memory.init */
                uint32_t didx = 0;
                uint8_t midx = 0;
                if (!rd_uleb32(r, &didx) || !rd_u8(r, &midx)) { ok = false; break; }
                if (midx != 0u) { ok = rd_fail(r, "zero byte expected in memory.init"); break; }
                if (mod_total_mems(mod) == 0) { ok = rd_fail(r, "unknown memory 0"); break; }
                if (!mod->has_data_count) { ok = rd_fail(r, "data count section required for memory.init"); break; }
                if (didx >= mod->data_count) { ok = rd_fail(r, "unknown data segment"); break; }
                ins.imm1 = didx;
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 9u: { /* data.drop */
                uint32_t didx = 0;
                if (!rd_uleb32(r, &didx)) { ok = false; break; }
                if (!mod->has_data_count) { ok = rd_fail(r, "data count section required for data.drop"); break; }
                if (didx >= mod->data_count) { ok = rd_fail(r, "unknown data segment"); break; }
                ins.imm1 = didx;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 10u: { /* memory.copy */
                uint8_t m1 = 0, m2 = 0;
                if (!rd_u8(r, &m1) || !rd_u8(r, &m2)) { ok = false; break; }
                if (m1 != 0u || m2 != 0u) { ok = rd_fail(r, "zero bytes expected in memory.copy"); break; }
                if (mod_total_mems(mod) == 0) { ok = rd_fail(r, "unknown memory 0"); break; }
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 11u: { /* memory.fill */
                uint8_t m1 = 0;
                if (!rd_u8(r, &m1)) { ok = false; break; }
                if (m1 != 0u) { ok = rd_fail(r, "zero byte expected in memory.fill"); break; }
                if (mod_total_mems(mod) == 0) { ok = rd_fail(r, "unknown memory 0"); break; }
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 12u: { /* table.init */
                uint32_t eidx = 0, tidx = 0;
                if (!rd_uleb32(r, &eidx) || !rd_uleb32(r, &tidx)) { ok = false; break; }
                if (eidx >= mod->n_elems) { ok = rd_fail(r, "unknown elem segment"); break; }
                if (tidx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table"); break; }
                if (mod->elems[eidx].reftype != mod_table_def(mod, tidx)->reftype) {
                    ok = rd_fail(r, "table.init element type mismatch"); break;
                }
                ins.imm1 = eidx;
                ins.imm2 = tidx;
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 13u: { /* elem.drop */
                uint32_t eidx = 0;
                if (!rd_uleb32(r, &eidx)) { ok = false; break; }
                if (eidx >= mod->n_elems) { ok = rd_fail(r, "unknown elem segment"); break; }
                ins.imm1 = eidx;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 14u: { /* table.copy */
                uint32_t dst = 0, src = 0;
                if (!rd_uleb32(r, &dst) || !rd_uleb32(r, &src)) { ok = false; break; }
                if (dst >= mod_total_tables(mod) || src >= mod_total_tables(mod)) {
                    ok = rd_fail(r, "unknown table in table.copy"); break;
                }
                if (mod_table_def(mod, dst)->reftype != mod_table_def(mod, src)->reftype) {
                    ok = rd_fail(r, "table.copy element type mismatch"); break;
                }
                ins.imm1 = dst;
                ins.imm2 = src;
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_I32) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 15u: { /* table.grow */
                uint32_t tidx = 0;
                if (!rd_uleb32(r, &tidx)) { ok = false; break; }
                if (tidx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table"); break; }
                uint8_t rt = mod_table_def(mod, tidx)->reftype;
                ins.imm1 = tidx;
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, rt) &&
                     v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 16u: { /* table.size */
                uint32_t tidx = 0;
                if (!rd_uleb32(r, &tidx)) { ok = false; break; }
                if (tidx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table"); break; }
                ins.imm1 = tidx;
                ok = v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            case 17u: { /* table.fill */
                uint32_t tidx = 0;
                if (!rd_uleb32(r, &tidx)) { ok = false; break; }
                if (tidx >= mod_total_tables(mod)) { ok = rd_fail(r, "unknown table"); break; }
                uint8_t rt = mod_table_def(mod, tidx)->reftype;
                ins.imm1 = tidx;
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, rt) &&
                     v_pop_expect(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            }
            default:
                ok = rd_fail(r, "unsupported 0xFC opcode");
                break;
            }
            break;
        }
        /* 0xFD prefix: WebAssembly Fixed-Width 128-bit SIMD */
        case 0xFDu: {
            uint32_t sub = 0;
            if (!rd_uleb32(r, &sub)) { ok = false; break; }
            if (sub > 0xFFu) { ok = rd_fail(r, "unsupported 0xFD SIMD opcode"); break; }
            ins.op = (uint16_t)(OP_FD_BASE + sub);
            switch (sub) {
            case 0x00u: /* v128.load */
            case 0x01u: case 0x02u: case 0x03u: case 0x04u: case 0x05u: case 0x06u:
            case 0x07u: case 0x08u: case 0x09u: case 0x0Au:
            case 0x5Cu: case 0x5Du: {
                uint32_t max_al = 3u;
                if (sub == 0x00u) max_al = 4u;
                else if (sub == 0x07u) max_al = 0u;
                else if (sub == 0x08u) max_al = 1u;
                else if (sub == 0x09u || sub == 0x5Cu) max_al = 2u;
                uint32_t off = 0;
                if (!v_memarg(&v, max_al, &off) ||
                    !v_pop_expect(&v, WASM_VAL_I32) || !v_push(&v, WASM_VAL_V128)) { ok = false; break; }
                ins.imm1 = off;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 0x0Bu: { /* v128.store */
                uint32_t off = 0;
                if (!v_memarg(&v, 4u, &off) ||
                    !v_pop_expect(&v, WASM_VAL_V128) || !v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
                ins.imm1 = off;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 0x54u: case 0x55u: case 0x56u: case 0x57u: /* v128.load{8,16,32,64}_lane */
            case 0x58u: case 0x59u: case 0x5Au: case 0x5Bu: { /* v128.store{8,16,32,64}_lane */
                bool is_store = (sub >= 0x58u);
                uint32_t kind = is_store ? (sub - 0x58u) : (sub - 0x54u);
                static const uint32_t lane_limits[4] = { 16u, 8u, 4u, 2u };
                uint32_t off = 0;
                uint8_t lane = 0;
                if (!v_memarg(&v, kind, &off) || !rd_u8(r, &lane)) { ok = false; break; }
                if ((uint32_t)lane >= lane_limits[kind]) { ok = rd_fail(r, "invalid SIMD lane index"); break; }
                if (!v_pop_expect(&v, WASM_VAL_V128) || !v_pop_expect(&v, WASM_VAL_I32)) { ok = false; break; }
                if (!is_store && !v_push(&v, WASM_VAL_V128)) { ok = false; break; }
                ins.imm1 = off;
                ins.aux = (uint16_t)lane;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 0x0Cu: { /* v128.const */
                wasm_val_t cval = { 0, 0 };
                uint32_t idx = 0;
                if (!rd_v128_le(r, &cval) || !v_push_v128(&v, cval, &idx) || !v_push(&v, WASM_VAL_V128)) {
                    ok = false; break;
                }
                ins.imm1 = idx;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 0x0Du: { /* i8x16.shuffle */
                if ((size_t)(r->end - r->p) < 16u) { ok = rd_fail(r, "unexpected end reading shuffle lanes"); break; }
                for (int k = 0; k < 16; k++) {
                    if (r->p[k] >= 32u) { ok = rd_fail(r, "invalid lane index in i8x16.shuffle"); break; }
                }
                if (!ok) break;
                wasm_val_t lanes = { 0, 0 };
                uint32_t idx = 0;
                if (!rd_v128_le(r, &lanes) || !v_push_v128(&v, lanes, &idx) ||
                    !v_pop_expect(&v, WASM_VAL_V128) || !v_pop_expect(&v, WASM_VAL_V128) ||
                    !v_push(&v, WASM_VAL_V128)) { ok = false; break; }
                ins.imm1 = idx;
                ok = v_emit(&v, ins, NULL);
                break;
            }
            case 0x0Fu: case 0x10u: case 0x11u:
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x12u:
                ok = v_pop_expect(&v, WASM_VAL_I64) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x13u:
                ok = v_pop_expect(&v, WASM_VAL_F32) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x14u:
                ok = v_pop_expect(&v, WASM_VAL_F64) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x15u: case 0x16u: case 0x18u: case 0x19u:
            case 0x1Bu: case 0x1Du: case 0x1Fu: case 0x21u: { /* extract_lane */
                uint8_t lane = 0;
                if (!rd_u8(r, &lane)) { ok = false; break; }
                uint32_t lim = (sub <= 0x16u) ? 16u : (sub <= 0x19u ? 8u : ((sub == 0x1Bu || sub == 0x1Fu) ? 4u : 2u));
                if ((uint32_t)lane >= lim) { ok = rd_fail(r, "invalid lane index in extract_lane"); break; }
                uint8_t res_t = (sub == 0x1Du) ? WASM_VAL_I64 : (sub == 0x1Fu ? WASM_VAL_F32 : (sub == 0x21u ? WASM_VAL_F64 : WASM_VAL_I32));
                ins.aux = (uint16_t)lane;
                ok = v_pop_expect(&v, WASM_VAL_V128) && v_push(&v, res_t) && v_emit(&v, ins, NULL);
                break;
            }
            case 0x17u: case 0x1Au: case 0x1Cu: case 0x1Eu: case 0x20u: case 0x22u: { /* replace_lane */
                uint8_t lane = 0;
                if (!rd_u8(r, &lane)) { ok = false; break; }
                uint32_t lim = (sub == 0x17u) ? 16u : (sub == 0x1Au ? 8u : ((sub == 0x1Cu || sub == 0x20u) ? 4u : 2u));
                if ((uint32_t)lane >= lim) { ok = rd_fail(r, "invalid lane index in replace_lane"); break; }
                uint8_t elem_t = (sub == 0x1Eu) ? WASM_VAL_I64 : (sub == 0x20u ? WASM_VAL_F32 : (sub == 0x22u ? WASM_VAL_F64 : WASM_VAL_I32));
                ins.aux = (uint16_t)lane;
                ok = v_pop_expect(&v, elem_t) && v_pop_expect(&v, WASM_VAL_V128) &&
                     v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            }
            case 0x52u: /* v128.bitselect */
                ok = v_pop_expect(&v, WASM_VAL_V128) && v_pop_expect(&v, WASM_VAL_V128) &&
                     v_pop_expect(&v, WASM_VAL_V128) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x53u: /* v128.any_true */
            case 0x63u: case 0x64u: /* i8x16 all_true / bitmask */
            case 0x83u: case 0x84u: /* i16x8 all_true / bitmask */
            case 0xA3u: case 0xA4u: /* i32x4 all_true / bitmask */
            case 0xC3u: case 0xC4u: /* i64x2 all_true / bitmask */
                ok = v_pop_expect(&v, WASM_VAL_V128) && v_push(&v, WASM_VAL_I32) && v_emit(&v, ins, NULL);
                break;
            case 0x6Bu: case 0x6Cu: case 0x6Du:
            case 0x8Bu: case 0x8Cu: case 0x8Du:
            case 0xABu: case 0xACu: case 0xADu:
            case 0xCBu: case 0xCCu: case 0xCDu: /* shifts: [v128, i32] -> [v128] */
                ok = v_pop_expect(&v, WASM_VAL_I32) && v_pop_expect(&v, WASM_VAL_V128) &&
                     v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x4Du: /* v128.not */
            case 0x5Eu: case 0x5Fu:
            case 0x60u: case 0x61u: case 0x62u:
            case 0x67u: case 0x68u: case 0x69u: case 0x6Au:
            case 0x74u: case 0x75u: case 0x7Au: case 0x94u:
            case 0x7Cu: case 0x7Du: case 0x7Eu: case 0x7Fu:
            case 0x80u: case 0x81u:
            case 0x87u: case 0x88u: case 0x89u: case 0x8Au:
            case 0xA0u: case 0xA1u:
            case 0xA7u: case 0xA8u: case 0xA9u: case 0xAAu:
            case 0xC0u: case 0xC1u:
            case 0xC7u: case 0xC8u: case 0xC9u: case 0xCAu:
            case 0xE0u: case 0xE1u: case 0xE3u:
            case 0xECu: case 0xEDu: case 0xEFu:
            case 0xF8u: case 0xF9u: case 0xFAu: case 0xFBu:
            case 0xFCu: case 0xFDu: case 0xFEu: case 0xFFu: /* unary [v128] -> [v128] */
                ok = v_pop_expect(&v, WASM_VAL_V128) && v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            case 0x0Eu: /* i8x16.swizzle */
            case 0x23u: case 0x24u: case 0x25u: case 0x26u: case 0x27u:
            case 0x28u: case 0x29u: case 0x2Au: case 0x2Bu: case 0x2Cu:
            case 0x2Du: case 0x2Eu: case 0x2Fu: case 0x30u: case 0x31u:
            case 0x32u: case 0x33u: case 0x34u: case 0x35u: case 0x36u:
            case 0x37u: case 0x38u: case 0x39u: case 0x3Au: case 0x3Bu:
            case 0x3Cu: case 0x3Du: case 0x3Eu: case 0x3Fu: case 0x40u:
            case 0x41u: case 0x42u: case 0x43u: case 0x44u: case 0x45u: case 0x46u:
            case 0x47u: case 0x48u: case 0x49u: case 0x4Au: case 0x4Bu: case 0x4Cu:
            case 0x4Eu: case 0x4Fu: case 0x50u: case 0x51u:
            case 0x65u: case 0x66u:
            case 0x6Eu: case 0x6Fu: case 0x70u: case 0x71u: case 0x72u: case 0x73u:
            case 0x76u: case 0x77u: case 0x78u: case 0x79u: case 0x7Bu:
            case 0x82u: case 0x85u: case 0x86u:
            case 0x8Eu: case 0x8Fu: case 0x90u: case 0x91u: case 0x92u: case 0x93u:
            case 0x95u: case 0x96u: case 0x97u: case 0x98u: case 0x99u:
            case 0x9Bu: case 0x9Cu: case 0x9Du: case 0x9Eu: case 0x9Fu:
            case 0xAEu: case 0xB1u: case 0xB5u: case 0xB6u: case 0xB7u: case 0xB8u: case 0xB9u: case 0xBAu:
            case 0xBCu: case 0xBDu: case 0xBEu: case 0xBFu:
            case 0xCEu: case 0xD1u: case 0xD5u:
            case 0xD6u: case 0xD7u: case 0xD8u: case 0xD9u: case 0xDAu: case 0xDBu:
            case 0xDCu: case 0xDDu: case 0xDEu: case 0xDFu:
            case 0xE4u: case 0xE5u: case 0xE6u: case 0xE7u: case 0xE8u: case 0xE9u: case 0xEAu: case 0xEBu:
            case 0xF0u: case 0xF1u: case 0xF2u: case 0xF3u: case 0xF4u: case 0xF5u: case 0xF6u: case 0xF7u:
                ok = v_pop_expect(&v, WASM_VAL_V128) && v_pop_expect(&v, WASM_VAL_V128) &&
                     v_push(&v, WASM_VAL_V128) && v_emit(&v, ins, NULL);
                break;
            default:
                ok = rd_fail(r, "unsupported 0xFD SIMD opcode");
                break;
            }
            break;
        }
        default:
            ok = rd_fail(r, "unsupported or invalid WebAssembly opcode");
            break;
        }
    }

    if (ok && r->p != r->end) ok = rd_fail(r, "trailing bytes after function end");
    free(v.vstk);
    free(v.cstk);
    if (!ok) {
        free(v.insns);
        free(v.br_targets);
        free(v.v128_imms);
        return false;
    }
    fn->insns = v.insns;
    fn->n_insns = v.n_insns;
    fn->br_targets = v.br_targets;
    fn->n_br_targets = v.n_br;
    fn->v128_imms = v.v128_imms;
    fn->n_v128_imms = v.n_v128;
    mod->total_insns += v.n_insns;
    return true;
}

/* ---- Module Binary Decoder & Validator ---- */

static int section_order(uint8_t id) {
    switch (id) {
        case 1: return 1;
        case 2: return 2;
        case 3: return 3;
        case 4: return 4;
        case 5: return 5;
        case 6: return 6;
        case 7: return 7;
        case 8: return 8;
        case 9: return 9;
        case 12: return 10; /* DataCount precedes Code (10) and Data (11) */
        case 10: return 11;
        case 11: return 12;
        default: return -1;
    }
}

uint64_t mw_wasm_compile(const uint8_t *bytes, size_t len, uint8_t *err_out, size_t err_cap) {
    if (err_out != NULL && err_cap > 0) err_out[0] = 0;
    if (bytes == NULL || len < 8u) {
        set_err(err_out, err_cap, "WebAssembly module too short (magic header missing)");
        return 0;
    }
    if (len > MAX_MODULE_BYTES) {
        set_err(err_out, err_cap, "WebAssembly module exceeds maximum size limit (16 MiB)");
        return 0;
    }
    if (bytes[0] != 0x00u || bytes[1] != 0x61u || bytes[2] != 0x73u || bytes[3] != 0x6Du) {
        set_err(err_out, err_cap, "magic header not detected");
        return 0;
    }
    if (bytes[4] != 0x01u || bytes[5] != 0x00u || bytes[6] != 0x00u || bytes[7] != 0x00u) {
        set_err(err_out, err_cap, "unknown binary version");
        return 0;
    }

    wasm_module_t *m = (wasm_module_t *)calloc(1, sizeof(wasm_module_t));
    if (m == NULL) {
        set_err(err_out, err_cap, "out of memory");
        return 0;
    }
    atomic_init(&m->refcount, 1);
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    m->start_func = -1;

    rd_t top = { bytes + 8, bytes + len, err_out, err_cap };
    int last_order = 0;
    bool seen_code = false;
    bool ok = true;

    while (ok && top.p < top.end) {
        uint8_t sec_id = 0;
        uint32_t sec_len = 0;
        if (!rd_u8(&top, &sec_id) || !rd_uleb32(&top, &sec_len)) { ok = false; break; }
        if ((size_t)(top.end - top.p) < (size_t)sec_len) {
            ok = rd_fail(&top, "unexpected end of section");
            break;
        }
        rd_t s = { top.p, top.p + sec_len, err_out, err_cap };
        top.p += sec_len;

        if (sec_id == 0u) {
            /* Custom section */
            char *cname = NULL;
            size_t clen = 0;
            if (!rd_name(&s, &cname, &clen)) { ok = false; break; }
            if (m->n_customs < MAX_CUSTOM_SEGS) {
                wasm_custom_t *nc = (wasm_custom_t *)realloc(m->customs, (size_t)(m->n_customs + 1u) * sizeof(wasm_custom_t));
                if (nc == NULL) { free(cname); ok = rd_fail(&s, "out of memory"); break; }
                m->customs = nc;
                size_t dlen = (size_t)(s.end - s.p);
                uint8_t *d = NULL;
                if (dlen > 0) {
                    d = (uint8_t *)malloc(dlen);
                    if (d == NULL) { free(cname); ok = rd_fail(&s, "out of memory"); break; }
                    memcpy(d, s.p, dlen);
                }
                m->customs[m->n_customs].name = cname;
                m->customs[m->n_customs].name_len = clen;
                m->customs[m->n_customs].data = d;
                m->customs[m->n_customs].data_len = dlen;
                m->n_customs++;
            } else {
                free(cname);
            }
            continue;
        }

        int ord = section_order(sec_id);
        if (ord < 0) { ok = rd_fail(&s, "invalid section id"); break; }
        if (ord <= last_order) { ok = rd_fail(&s, "unexpected section order or duplicate section"); break; }
        last_order = ord;

        switch (sec_id) {
        case 1u: { /* Type section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_TYPES) { ok = rd_fail(&s, "too many types"); break; }
            if (cnt > 0) {
                m->types = (wasm_type_t *)calloc(cnt, sizeof(wasm_type_t));
                if (m->types == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                uint8_t form = 0;
                if (!rd_u8(&s, &form) || form != 0x60u) { ok = rd_fail(&s, "invalid functype form"); break; }
                uint32_t np = 0, nr = 0;
                if (!rd_uleb32(&s, &np) || np > MAX_PARAMS_RESULTS) {
                    ok = rd_fail(&s, "invalid parameter count"); break;
                }
                if (np > 0) {
                    m->types[i].params = (uint8_t *)malloc(np);
                    if (m->types[i].params == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    for (uint32_t k = 0; k < np; k++) {
                        uint8_t vt = 0;
                        if (!rd_u8(&s, &vt) || !valid_valtype(vt)) { ok = rd_fail(&s, "invalid param type"); break; }
                        m->types[i].params[k] = vt;
                    }
                    if (!ok) break;
                }
                m->types[i].n_params = np;
                if (!rd_uleb32(&s, &nr) || nr > MAX_PARAMS_RESULTS) {
                    ok = rd_fail(&s, "invalid result count"); break;
                }
                if (nr > 0) {
                    m->types[i].results = (uint8_t *)malloc(nr);
                    if (m->types[i].results == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    for (uint32_t k = 0; k < nr; k++) {
                        uint8_t vt = 0;
                        if (!rd_u8(&s, &vt) || !valid_valtype(vt)) { ok = rd_fail(&s, "invalid result type"); break; }
                        m->types[i].results[k] = vt;
                    }
                    if (!ok) break;
                }
                m->types[i].n_results = nr;
                m->n_types = i + 1u;
            }
            break;
        }
        case 2u: { /* Import section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_IMPORTS) { ok = rd_fail(&s, "too many imports"); break; }
            if (cnt > 0) {
                m->imports = (wasm_import_t *)calloc(cnt, sizeof(wasm_import_t));
                if (m->imports == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                wasm_import_t *im = &m->imports[i];
                if (!rd_name(&s, &im->mod, &im->mod_len) || !rd_name(&s, &im->name, &im->name_len)) {
                    ok = false; break;
                }
                m->n_imports = i + 1u;
                uint8_t kind = 0;
                if (!rd_u8(&s, &kind)) { ok = false; break; }
                im->kind = kind;
                if (kind == WASM_KIND_FUNC) {
                    uint32_t tidx = 0;
                    if (!rd_uleb32(&s, &tidx) || tidx >= m->n_types) {
                        ok = rd_fail(&s, "invalid imported function type index"); break;
                    }
                    if (m->n_func_imports >= MAX_FUNCS) { ok = rd_fail(&s, "too many functions"); break; }
                    im->type_idx = tidx;
                    uint32_t *nf = (uint32_t *)realloc(m->imp_func_types, (size_t)(m->n_func_imports + 1u) * sizeof(uint32_t));
                    if (nf == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    m->imp_func_types = nf;
                    m->imp_func_types[m->n_func_imports++] = tidx;
                } else if (kind == WASM_KIND_TABLE) {
                    uint8_t rt = 0;
                    if (!rd_u8(&s, &rt) || !valid_reftype(rt)) { ok = rd_fail(&s, "invalid imported table element type"); break; }
                    if (!rd_limits(&s, 0xFFFFFFFFu, &im->min, &im->has_max, &im->max)) { ok = false; break; }
                    if (m->n_table_imports >= MAX_TABLES) { ok = rd_fail(&s, "too many tables"); break; }
                    im->reftype = rt;
                    wasm_table_def_t *nt = (wasm_table_def_t *)realloc(m->imp_tables, (size_t)(m->n_table_imports + 1u) * sizeof(wasm_table_def_t));
                    if (nt == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    m->imp_tables = nt;
                    m->imp_tables[m->n_table_imports].reftype = rt;
                    m->imp_tables[m->n_table_imports].min = im->min;
                    m->imp_tables[m->n_table_imports].has_max = im->has_max;
                    m->imp_tables[m->n_table_imports].max = im->max;
                    m->n_table_imports++;
                } else if (kind == WASM_KIND_MEMORY) {
                    if (m->n_mem_imports >= 1u) { ok = rd_fail(&s, "multiple memories not supported"); break; }
                    if (!rd_limits(&s, MAX_MEM_PAGES_SPEC, &im->min, &im->has_max, &im->max)) { ok = false; break; }
                    m->n_mem_imports = 1u;
                    m->has_imp_mem = 1u;
                    m->imp_mem_min = im->min;
                    m->imp_mem_has_max = im->has_max;
                    m->imp_mem_max = im->max;
                } else if (kind == WASM_KIND_GLOBAL) {
                    uint8_t vt = 0, mut = 0;
                    if (!rd_u8(&s, &vt) || !valid_valtype(vt)) { ok = rd_fail(&s, "invalid imported global type"); break; }
                    if (!rd_u8(&s, &mut) || (mut != 0u && mut != 1u)) { ok = rd_fail(&s, "invalid global mutability"); break; }
                    if (m->n_global_imports >= MAX_GLOBALS) { ok = rd_fail(&s, "too many globals"); break; }
                    im->valtype = vt;
                    im->is_mut = mut;
                    wasm_global_def_t *ng = (wasm_global_def_t *)realloc(m->imp_globals, (size_t)(m->n_global_imports + 1u) * sizeof(wasm_global_def_t));
                    if (ng == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    m->imp_globals = ng;
                    memset(&m->imp_globals[m->n_global_imports], 0, sizeof(wasm_global_def_t));
                    m->imp_globals[m->n_global_imports].valtype = vt;
                    m->imp_globals[m->n_global_imports].is_mut = mut;
                    m->n_global_imports++;
                } else {
                    ok = rd_fail(&s, "invalid import kind");
                    break;
                }
            }
            break;
        }
        case 3u: { /* Function section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_FUNCS || m->n_func_imports > MAX_FUNCS - cnt) { ok = rd_fail(&s, "too many functions"); break; }
            if (cnt > 0) {
                m->func_type_idxs = (uint32_t *)malloc((size_t)cnt * sizeof(uint32_t));
                if (m->func_type_idxs == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                uint32_t tidx = 0;
                if (!rd_uleb32(&s, &tidx) || tidx >= m->n_types) {
                    ok = rd_fail(&s, "invalid function type index"); break;
                }
                m->func_type_idxs[i] = tidx;
            }
            m->n_def_funcs = cnt;
            break;
        }
        case 4u: { /* Table section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_TABLES || m->n_table_imports > MAX_TABLES - cnt) { ok = rd_fail(&s, "too many tables"); break; }
            if (cnt > 0) {
                m->def_tables = (wasm_table_def_t *)calloc(cnt, sizeof(wasm_table_def_t));
                if (m->def_tables == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                uint8_t rt = 0;
                if (!rd_u8(&s, &rt) || !valid_reftype(rt)) { ok = rd_fail(&s, "invalid table element type"); break; }
                m->def_tables[i].reftype = rt;
                if (!rd_limits(&s, 0xFFFFFFFFu, &m->def_tables[i].min, &m->def_tables[i].has_max, &m->def_tables[i].max)) {
                    ok = false; break;
                }
            }
            m->n_def_tables = cnt;
            break;
        }
        case 5u: { /* Memory section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt + m->n_mem_imports > 1u) { ok = rd_fail(&s, "multiple memories not supported"); break; }
            if (cnt == 1u) {
                if (!rd_limits(&s, MAX_MEM_PAGES_SPEC, &m->def_mem_min, &m->def_mem_has_max, &m->def_mem_max)) {
                    ok = false; break;
                }
                m->has_def_mem = 1u;
            }
            break;
        }
        case 6u: { /* Global section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_GLOBALS || m->n_global_imports > MAX_GLOBALS - cnt) { ok = rd_fail(&s, "too many globals"); break; }
            if (cnt > 0) {
                m->def_globals = (wasm_global_def_t *)calloc(cnt, sizeof(wasm_global_def_t));
                if (m->def_globals == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                uint8_t vt = 0, mut = 0;
                if (!rd_u8(&s, &vt) || !valid_valtype(vt)) { ok = rd_fail(&s, "invalid global type"); break; }
                if (!rd_u8(&s, &mut) || (mut != 0u && mut != 1u)) { ok = rd_fail(&s, "invalid global mutability"); break; }
                m->def_globals[i].valtype = vt;
                m->def_globals[i].is_mut = mut;
                if (!parse_constexpr(&s, m, vt, true, &m->def_globals[i].init)) { ok = false; break; }
                m->n_def_globals = i + 1u;
            }
            break;
        }
        case 7u: { /* Export section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_EXPORTS) { ok = rd_fail(&s, "too many exports"); break; }
            if (cnt > 0) {
                m->exports = (wasm_export_t *)calloc(cnt, sizeof(wasm_export_t));
                if (m->exports == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                wasm_export_t *ex = &m->exports[i];
                if (!rd_name(&s, &ex->name, &ex->name_len)) { ok = false; break; }
                m->n_exports = i + 1u;
                for (uint32_t j = 0; j < i; j++) {
                    if (m->exports[j].name_len == ex->name_len &&
                        memcmp(m->exports[j].name, ex->name, ex->name_len) == 0) {
                        ok = rd_fail(&s, "duplicate export name");
                        break;
                    }
                }
                if (!ok) break;
                uint8_t kind = 0;
                uint32_t idx = 0;
                if (!rd_u8(&s, &kind) || !rd_uleb32(&s, &idx)) { ok = false; break; }
                ex->kind = kind;
                ex->index = idx;
                if (kind == WASM_KIND_FUNC && idx >= mod_total_funcs(m)) ok = rd_fail(&s, "unknown exported function");
                else if (kind == WASM_KIND_TABLE && idx >= mod_total_tables(m)) ok = rd_fail(&s, "unknown exported table");
                else if (kind == WASM_KIND_MEMORY && idx >= mod_total_mems(m)) ok = rd_fail(&s, "unknown exported memory");
                else if (kind == WASM_KIND_GLOBAL && idx >= mod_total_globals(m)) ok = rd_fail(&s, "unknown exported global");
                else if (kind > WASM_KIND_GLOBAL) ok = rd_fail(&s, "invalid export kind");
            }
            break;
        }
        case 8u: { /* Start section */
            uint32_t fidx = 0;
            if (!rd_uleb32(&s, &fidx)) { ok = false; break; }
            if (fidx >= mod_total_funcs(m)) { ok = rd_fail(&s, "unknown start function"); break; }
            const wasm_type_t *st = &m->types[mod_func_type_idx(m, fidx)];
            if (st->n_params != 0 || st->n_results != 0) { ok = rd_fail(&s, "start function must have type [] -> []"); break; }
            m->start_func = (int32_t)fidx;
            break;
        }
        case 9u: { /* Element section (flags 0..7) */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_ELEM_SEGS) { ok = rd_fail(&s, "too many element segments"); break; }
            if (cnt > 0) {
                m->elems = (wasm_elem_seg_t *)calloc(cnt, sizeof(wasm_elem_seg_t));
                if (m->elems == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                wasm_elem_seg_t *es = &m->elems[i];
                uint32_t flags = 0;
                if (!rd_uleb32(&s, &flags) || flags > 7u) { ok = rd_fail(&s, "invalid element segment flags"); break; }
                m->n_elems = i + 1u;
                bool passive_or_decl = (flags & 1u) != 0u;
                bool has_table_or_decl = (flags & 2u) != 0u;
                bool uses_exprs = (flags & 4u) != 0u;

                es->reftype = WASM_VAL_FUNCREF;
                if (!passive_or_decl) {
                    es->mode = 0u; /* active */
                    uint32_t tidx = 0;
                    if (has_table_or_decl && !rd_uleb32(&s, &tidx)) { ok = false; break; }
                    if (tidx >= mod_total_tables(m)) { ok = rd_fail(&s, "unknown table in element segment"); break; }
                    es->table_idx = tidx;
                    if (!parse_constexpr(&s, m, WASM_VAL_I32, true, &es->offset)) { ok = false; break; }
                } else {
                    es->mode = has_table_or_decl ? 2u : 1u; /* 2=declarative, 1=passive */
                }

                if (passive_or_decl || has_table_or_decl) {
                    uint8_t et = 0;
                    if (!rd_u8(&s, &et)) { ok = false; break; }
                    if (uses_exprs) {
                        if (!valid_reftype(et)) { ok = rd_fail( &s, "invalid reftype in element segment"); break; }
                        es->reftype = et;
                    } else {
                        if (et != 0x00u) { ok = rd_fail(&s, "invalid elemkind in element segment"); break; }
                        es->reftype = WASM_VAL_FUNCREF;
                    }
                }
                if (es->mode == 0u && mod_table_def(m, es->table_idx)->reftype != es->reftype) {
                    ok = rd_fail(&s, "element segment type does not match table type");
                    break;
                }

                uint32_t ne = 0;
                if (!rd_uleb32(&s, &ne) || ne > MAX_TABLE_ELEMS) { ok = rd_fail(&s, "too many elements in segment"); break; }
                if (ne > 0) {
                    es->elems = (wasm_constexpr_t *)calloc(ne, sizeof(wasm_constexpr_t));
                    if (es->elems == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                }
                es->n_elems = ne;
                for (uint32_t k = 0; k < ne && ok; k++) {
                    if (uses_exprs) {
                        if (!parse_constexpr(&s, m, es->reftype, true, &es->elems[k])) ok = false;
                    } else {
                        uint32_t fidx = 0;
                        if (!rd_uleb32(&s, &fidx) || fidx >= mod_total_funcs(m)) {
                            ok = rd_fail(&s, "unknown function in element segment"); break;
                        }
                        es->elems[k].kind = 3u; /* ref.func */
                        es->elems[k].valtype = WASM_VAL_FUNCREF;
                        es->elems[k].index = fidx;
                    }
                }
            }
            break;
        }
        case 12u: { /* DataCount section */
            uint32_t dc = 0;
            if (!rd_uleb32(&s, &dc) || dc > MAX_DATA_SEGS) { ok = rd_fail(&s, "invalid data count"); break; }
            m->has_data_count = 1u;
            m->data_count = dc;
            break;
        }
        case 10u: { /* Code section */
            seen_code = true;
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt != m->n_def_funcs) { ok = rd_fail(&s, "function and code section have inconsistent lengths"); break; }
            if (cnt > 0) {
                m->funcs = (wasm_func_t *)calloc(cnt, sizeof(wasm_func_t));
                if (m->funcs == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                uint32_t bsize = 0;
                if (!rd_uleb32(&s, &bsize)) { ok = false; break; }
                if ((size_t)(s.end - s.p) < (size_t)bsize) { ok = rd_fail(&s, "unexpected end of function body"); break; }
                rd_t body = { s.p, s.p + bsize, err_out, err_cap };
                s.p += bsize;
                if (!validate_and_decode_func(m, i, &body)) ok = false;
            }
            break;
        }
        case 11u: { /* Data section */
            uint32_t cnt = 0;
            if (!rd_uleb32(&s, &cnt)) { ok = false; break; }
            if (cnt > MAX_DATA_SEGS) { ok = rd_fail(&s, "too many data segments"); break; }
            if (m->has_data_count && cnt != m->data_count) {
                ok = rd_fail(&s, "data count and data section have inconsistent lengths"); break;
            }
            if (cnt > 0) {
                m->datas = (wasm_data_seg_t *)calloc(cnt, sizeof(wasm_data_seg_t));
                if (m->datas == NULL) { ok = rd_fail(&s, "out of memory"); break; }
            }
            for (uint32_t i = 0; i < cnt && ok; i++) {
                wasm_data_seg_t *ds = &m->datas[i];
                uint32_t flags = 0;
                if (!rd_uleb32(&s, &flags) || flags > 2u) { ok = rd_fail(&s, "invalid data segment flags"); break; }
                m->n_datas = i + 1u;
                if (flags == 0u || flags == 2u) {
                    ds->mode = 0u; /* active */
                    uint32_t midx = 0;
                    if (flags == 2u && !rd_uleb32(&s, &midx)) { ok = false; break; }
                    if (midx >= mod_total_mems(m)) { ok = rd_fail(&s, "unknown memory in data segment"); break; }
                    ds->mem_idx = midx;
                    if (!parse_constexpr(&s, m, WASM_VAL_I32, true, &ds->offset)) { ok = false; break; }
                } else {
                    ds->mode = 1u; /* passive */
                }
                uint32_t dlen = 0;
                if (!rd_uleb32(&s, &dlen)) { ok = false; break; }
                if ((size_t)(s.end - s.p) < (size_t)dlen) { ok = rd_fail(&s, "unexpected end of data segment"); break; }
                if (dlen > 0) {
                    ds->bytes = (uint8_t *)malloc(dlen);
                    if (ds->bytes == NULL) { ok = rd_fail(&s, "out of memory"); break; }
                    memcpy(ds->bytes, s.p, dlen);
                }
                ds->len = dlen;
                s.p += dlen;
            }
            break;
        }
        default:
            ok = rd_fail(&s, "invalid section id");
            break;
        }
        if (ok && s.p != s.end) ok = rd_fail(&s, "section size mismatch (trailing bytes)");
    }

    if (ok && !seen_code && m->n_def_funcs > 0) {
        ok = rd_fail(&top, "function section without code section");
    }
    if (ok && m->has_data_count && m->n_datas != m->data_count) {
        ok = rd_fail(&top, "data count mismatch");
    }

    if (!ok) {
        wasm_module_free(m);
        return 0;
    }
    return (uint64_t)(uintptr_t)m;
}

int32_t mw_wasm_validate(const uint8_t *bytes, size_t len) {
    uint64_t m = mw_wasm_compile(bytes, len, NULL, 0);
    if (m == 0) return 0;
    mw_wasm_mod_release(m);
    return 1;
}

/* ---- Module Introspection API ---- */

uint32_t mw_wasm_mod_num_imports(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? m->n_imports : 0;
}

int32_t mw_wasm_mod_import_info(uint64_t mod_h, uint32_t idx,
                                uint8_t *mod_out, size_t mod_cap,
                                uint8_t *name_out, size_t name_cap,
                                uint32_t *meta_out, size_t meta_cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || idx >= m->n_imports || meta_out == NULL || meta_cap < 8u) return -1;
    const wasm_import_t *im = &m->imports[idx];
    if (mod_out != NULL && mod_cap > 0) {
        size_t n = im->mod_len < mod_cap ? im->mod_len : mod_cap;
        if (n > 0) memcpy(mod_out, im->mod, n);
    }
    if (name_out != NULL && name_cap > 0) {
        size_t n = im->name_len < name_cap ? im->name_len : name_cap;
        if (n > 0) memcpy(name_out, im->name, n);
    }
    meta_out[0] = im->kind;
    meta_out[1] = (im->kind == WASM_KIND_FUNC) ? im->type_idx : (uint32_t)im->valtype;
    meta_out[2] = (im->kind == WASM_KIND_TABLE) ? (uint32_t)im->reftype : (uint32_t)im->is_mut;
    meta_out[3] = im->min;
    meta_out[4] = im->has_max;
    meta_out[5] = im->max;
    meta_out[6] = (uint32_t)im->mod_len;
    meta_out[7] = (uint32_t)im->name_len;
    return 0;
}

uint32_t mw_wasm_mod_num_exports(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? m->n_exports : 0;
}

int32_t mw_wasm_mod_export_info(uint64_t mod_h, uint32_t idx,
                                uint8_t *name_out, size_t name_cap,
                                uint32_t *meta_out, size_t meta_cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || idx >= m->n_exports || meta_out == NULL || meta_cap < 3u) return -1;
    const wasm_export_t *ex = &m->exports[idx];
    if (name_out != NULL && name_cap > 0) {
        size_t n = ex->name_len < name_cap ? ex->name_len : name_cap;
        if (n > 0) memcpy(name_out, ex->name, n);
    }
    meta_out[0] = ex->kind;
    meta_out[1] = ex->index;
    meta_out[2] = (uint32_t)ex->name_len;
    return 0;
}

uint32_t mw_wasm_mod_num_custom(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? m->n_customs : 0;
}

size_t mw_wasm_mod_custom_name(uint64_t mod_h, uint32_t idx, uint8_t *out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || idx >= m->n_customs) return 0;
    const wasm_custom_t *c = &m->customs[idx];
    if (out != NULL && cap > 0 && c->name_len > 0) {
        size_t n = c->name_len < cap ? c->name_len : cap;
        memcpy(out, c->name, n);
    }
    return c->name_len;
}

size_t mw_wasm_mod_custom_data(uint64_t mod_h, uint32_t idx, uint8_t *out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || idx >= m->n_customs) return 0;
    const wasm_custom_t *c = &m->customs[idx];
    if (out != NULL && cap > 0 && c->data_len > 0) {
        size_t n = c->data_len < cap ? c->data_len : cap;
        memcpy(out, c->data, n);
    }
    return c->data_len;
}

uint32_t mw_wasm_mod_num_func_imports(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? m->n_func_imports : 0;
}
uint32_t mw_wasm_mod_num_funcs(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? mod_total_funcs(m) : 0;
}
uint32_t mw_wasm_mod_num_tables(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? mod_total_tables(m) : 0;
}
uint32_t mw_wasm_mod_num_mems(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? mod_total_mems(m) : 0;
}
uint32_t mw_wasm_mod_num_globals(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? mod_total_globals(m) : 0;
}
int32_t mw_wasm_mod_start_func(uint64_t mod_h) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    return m ? m->start_func : -1;
}

int32_t mw_wasm_mod_mem_info(uint64_t mod_h, uint32_t *out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || out == NULL || cap < 3u || !m->has_def_mem) return 0;
    out[0] = m->def_mem_min;
    out[1] = m->def_mem_has_max;
    out[2] = m->def_mem_max;
    return 1;
}

int32_t mw_wasm_mod_table_info(uint64_t mod_h, uint32_t idx, uint32_t *out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || out == NULL || cap < 4u || idx >= mod_total_tables(m)) return -1;
    const wasm_table_def_t *td = mod_table_def(m, idx);
    out[0] = td->reftype;
    out[1] = td->min;
    out[2] = td->has_max;
    out[3] = td->max;
    return 0;
}

int32_t mw_wasm_mod_global_info(uint64_t mod_h, uint32_t idx, uint32_t *out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || out == NULL || cap < 2u || idx >= mod_total_globals(m)) return -1;
    const wasm_global_def_t *gd = mod_global_def(m, idx);
    out[0] = gd->valtype;
    out[1] = gd->is_mut;
    return 0;
}

int32_t mw_wasm_mod_type_sig(uint64_t mod_h, uint32_t type_idx, uint8_t *types_out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || type_idx >= m->n_types) return -1;
    const wasm_type_t *t = &m->types[type_idx];
    size_t total = (size_t)t->n_params + (size_t)t->n_results;
    if (types_out != NULL && cap >= total) {
        if (t->n_params > 0) memcpy(types_out, t->params, t->n_params);
        if (t->n_results > 0) memcpy(types_out + t->n_params, t->results, t->n_results);
    }
    return (int32_t)((t->n_params & 0x7FFFu) | ((t->n_results & 0x7FFFu) << 16));
}

int32_t mw_wasm_mod_func_sig(uint64_t mod_h, uint32_t func_idx, uint8_t *types_out, size_t cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL || func_idx >= mod_total_funcs(m)) return -1;
    return mw_wasm_mod_type_sig(mod_h, mod_func_type_idx(m, func_idx), types_out, cap);
}

int32_t mw_wasm_types_match(uint64_t mod_a_h, uint32_t func_a, uint64_t mod_b_h, uint32_t type_b) {
    wasm_module_t *ma = (wasm_module_t *)(uintptr_t)mod_a_h;
    wasm_module_t *mb = (wasm_module_t *)(uintptr_t)mod_b_h;
    if (ma == NULL || mb == NULL || func_a >= mod_total_funcs(ma) || type_b >= mb->n_types) return 0;
    const wasm_type_t *ta = &ma->types[mod_func_type_idx(ma, func_a)];
    const wasm_type_t *tb = &mb->types[type_b];
    return wasm_types_eq(ta, tb) ? 1 : 0;
}

/* ---- Refcounted Shared Globals ---- */

static uint64_t wasm_global_new_val(uint8_t valtype, uint8_t is_mut, wasm_val_t init) {
    wasm_global_t *g = (wasm_global_t *)calloc(1, sizeof(wasm_global_t));
    if (g == NULL) return 0;
    atomic_init(&g->refcount, 1);
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    g->valtype = valtype;
    g->is_mut = is_mut ? 1u : 0u;
    g->val = init;
    return (uint64_t)(uintptr_t)g;
}

uint64_t mw_wasm_global_new(uint8_t valtype, uint8_t is_mut, uint64_t init_bits) {
    wasm_val_t iv = { init_bits, 0u };
    return wasm_global_new_val(valtype, is_mut, iv);
}

uint64_t mw_wasm_global_clone(uint64_t gh) {
    const wasm_global_t *g = (const wasm_global_t *)(uintptr_t)gh;
    if (g == NULL) return 0;
    return wasm_global_new_val(g->valtype, g->is_mut, g->val);
}

void mw_wasm_global_retain(uint64_t gh) {
    wasm_global_t *g = (wasm_global_t *)(uintptr_t)gh;
    if (g != NULL) atomic_fetch_add_explicit(&g->refcount, 1, memory_order_relaxed);
}

void mw_wasm_global_release(uint64_t gh) {
    wasm_global_t *g = (wasm_global_t *)(uintptr_t)gh;
    if (g == NULL) return;
    if (atomic_fetch_sub_explicit(&g->refcount, 1, memory_order_acq_rel) == 1) {
        free(g);
        atomic_fetch_sub_explicit(&g_live_objects, 1, memory_order_relaxed);
    }
}

uint64_t mw_wasm_global_get(uint64_t gh) {
    wasm_global_t *g = (wasm_global_t *)(uintptr_t)gh;
    return g ? g->val.lo : 0;
}

int32_t mw_wasm_global_set(uint64_t gh, uint64_t bits) {
    wasm_global_t *g = (wasm_global_t *)(uintptr_t)gh;
    if (g == NULL || g->is_mut == 0) return -1;
    g->val.lo = bits;
    g->val.hi = 0u;
    return 0;
}

uint32_t mw_wasm_global_meta(uint64_t gh) {
    wasm_global_t *g = (wasm_global_t *)(uintptr_t)gh;
    if (g == NULL) return 0;
    return (uint32_t)g->valtype | ((uint32_t)g->is_mut << 8);
}

/* ---- Refcounted Shared Tables ---- */

uint64_t mw_wasm_table_new(uint8_t reftype, uint32_t init_len, uint32_t has_max, uint32_t max_len) {
    if (init_len > MAX_TABLE_ELEMS) return 0;
    if (has_max && init_len > max_len) return 0;
    wasm_table_t *t = (wasm_table_t *)calloc(1, sizeof(wasm_table_t));
    if (t == NULL) return 0;
    if (init_len > 0) {
        t->elems = (uint64_t *)calloc(init_len, sizeof(uint64_t));
        if (t->elems == NULL) { free(t); return 0; }
    }
    atomic_init(&t->refcount, 1);
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    t->reftype = reftype;
    t->has_max = has_max ? 1u : 0u;
    t->max_len = has_max ? max_len : MAX_TABLE_ELEMS;
    t->len = init_len;
    t->cap = init_len;
    return (uint64_t)(uintptr_t)t;
}

void mw_wasm_table_retain(uint64_t th) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t != NULL) atomic_fetch_add_explicit(&t->refcount, 1, memory_order_relaxed);
}

void mw_wasm_table_release(uint64_t th) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t == NULL) return;
    if (atomic_fetch_sub_explicit(&t->refcount, 1, memory_order_acq_rel) == 1) {
        free(t->elems);
        free(t);
        atomic_fetch_sub_explicit(&g_live_objects, 1, memory_order_relaxed);
    }
}

uint32_t mw_wasm_table_len(uint64_t th) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    return t ? t->len : 0;
}

uint32_t mw_wasm_table_meta(uint64_t th) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t == NULL) return 0;
    return (uint32_t)t->reftype | ((uint32_t)t->has_max << 8);
}

uint32_t mw_wasm_table_max(uint64_t th) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    return t ? t->max_len : 0;
}

int32_t mw_wasm_table_grow(uint64_t th, uint32_t delta, uint64_t init_ref) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t == NULL) return -1;
    uint32_t limit = t->has_max ? (t->max_len < MAX_TABLE_ELEMS ? t->max_len : MAX_TABLE_ELEMS) : MAX_TABLE_ELEMS;
    if (delta > limit || t->len > limit - delta) return -1;
    uint32_t old_len = t->len;
    uint32_t new_len = old_len + delta;
    if (new_len > t->cap) {
        uint64_t *ne = (uint64_t *)realloc(t->elems, (size_t)new_len * sizeof(uint64_t));
        if (ne == NULL) return -1;
        t->elems = ne;
        t->cap = new_len;
    }
    for (uint32_t i = old_len; i < new_len; i++) t->elems[i] = init_ref;
    t->len = new_len;
    return (int32_t)old_len;
}

uint64_t mw_wasm_table_get(uint64_t th, uint32_t idx) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t == NULL || idx >= t->len) return 0;
    return t->elems[idx];
}

int32_t mw_wasm_table_set(uint64_t th, uint32_t idx, uint64_t ref) {
    wasm_table_t *t = (wasm_table_t *)(uintptr_t)th;
    if (t == NULL || idx >= t->len) return -1;
    t->elems[idx] = ref;
    return 0;
}

/* ---- Instance Lifecycle ---- */

static wasm_val_t eval_constexpr_val(const wasm_instance_t *inst, const wasm_constexpr_t *ce) {
    wasm_val_t z = { 0u, 0u };
    switch (ce->kind) {
        case 0u: z.lo = ce->val; z.hi = ce->val_hi; return z;
        case 1u: return inst->globals[ce->index]->val;
        case 2u: return z;
        case 3u: z.lo = pack_funcref(inst->tag, ce->index); return z;
        default: return z;
    }
}

static uint64_t eval_constexpr(const wasm_instance_t *inst, const wasm_constexpr_t *ce) {
    return eval_constexpr_val(inst, ce).lo;
}

uint64_t mw_wasm_inst_new(uint64_t mod_h, uint32_t inst_tag,
                          const uint64_t *imported_globals, size_t n_imp_globals,
                          const uint64_t *imported_tables, size_t n_imp_tables,
                          uint8_t *err_out, size_t err_cap) {
    wasm_module_t *m = (wasm_module_t *)(uintptr_t)mod_h;
    if (m == NULL) { set_err(err_out, err_cap, "null module"); return 0; }
    if (n_imp_globals != m->n_global_imports || n_imp_tables != m->n_table_imports) {
        set_err(err_out, err_cap, "import count mismatch");
        return 0;
    }

    wasm_instance_t *inst = (wasm_instance_t *)calloc(1, sizeof(wasm_instance_t));
    if (inst == NULL) { set_err(err_out, err_cap, "out of memory"); return 0; }
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    mw_wasm_mod_retain(mod_h);
    inst->mod = m;
    inst->tag = inst_tag;

    uint32_t ng = mod_total_globals(m);
    if (ng > 0) {
        inst->globals = (wasm_global_t **)calloc(ng, sizeof(wasm_global_t *));
        if (inst->globals == NULL) goto oom;
        inst->n_globals = ng;
        for (uint32_t i = 0; i < m->n_global_imports; i++) {
            uint64_t gh = imported_globals[i];
            if (gh == 0) goto oom;
            mw_wasm_global_retain(gh);
            inst->globals[i] = (wasm_global_t *)(uintptr_t)gh;
        }
        for (uint32_t i = 0; i < m->n_def_globals; i++) {
            const wasm_global_def_t *gd = &m->def_globals[i];
            wasm_val_t iv = eval_constexpr_val(inst, &gd->init);
            uint64_t gh = wasm_global_new_val(gd->valtype, gd->is_mut, iv);
            if (gh == 0) goto oom;
            inst->globals[m->n_global_imports + i] = (wasm_global_t *)(uintptr_t)gh;
        }
    }

    uint32_t nt = mod_total_tables(m);
    if (nt > 0) {
        inst->tables = (wasm_table_t **)calloc(nt, sizeof(wasm_table_t *));
        if (inst->tables == NULL) goto oom;
        inst->n_tables = nt;
        for (uint32_t i = 0; i < m->n_table_imports; i++) {
            uint64_t th = imported_tables[i];
            if (th == 0) goto oom;
            mw_wasm_table_retain(th);
            inst->tables[i] = (wasm_table_t *)(uintptr_t)th;
        }
        for (uint32_t i = 0; i < m->n_def_tables; i++) {
            const wasm_table_def_t *td = &m->def_tables[i];
            uint64_t th = mw_wasm_table_new(td->reftype, td->min, td->has_max, td->max);
            if (th == 0) goto oom;
            inst->tables[m->n_table_imports + i] = (wasm_table_t *)(uintptr_t)th;
        }
    }

    if (m->n_datas > 0) {
        inst->data_dropped = (uint8_t *)calloc(m->n_datas, 1);
        if (inst->data_dropped == NULL) goto oom;
    }
    if (m->n_elems > 0) {
        inst->elem_dropped = (uint8_t *)calloc(m->n_elems, 1);
        if (inst->elem_dropped == NULL) goto oom;
    }
    return (uint64_t)(uintptr_t)inst;

oom:
    set_err(err_out, err_cap, "out of memory instantiating module");
    mw_wasm_inst_free((uint64_t)(uintptr_t)inst);
    return 0;
}

void mw_wasm_inst_free(uint64_t inst_h) {
    wasm_instance_t *inst = (wasm_instance_t *)(uintptr_t)inst_h;
    if (inst == NULL) return;
    for (uint32_t i = 0; i < inst->n_globals; i++) {
        mw_wasm_global_release((uint64_t)(uintptr_t)inst->globals[i]);
    }
    free(inst->globals);
    for (uint32_t i = 0; i < inst->n_tables; i++) {
        mw_wasm_table_release((uint64_t)(uintptr_t)inst->tables[i]);
    }
    free(inst->tables);
    free(inst->data_dropped);
    free(inst->elem_dropped);
    mw_wasm_mod_release((uint64_t)(uintptr_t)inst->mod);
    free(inst);
    atomic_fetch_sub_explicit(&g_live_objects, 1, memory_order_relaxed);
}

static uint64_t map_handle(uint64_t h, const uint64_t *old_arr, const uint64_t *new_arr, size_t n) {
    for (size_t i = 0; i < n; i++) {
        if (old_arr[i] == h && new_arr[i] != 0) return new_arr[i];
    }
    return 0;
}

uint64_t mw_wasm_inst_clone(uint64_t src_h,
                            const uint64_t *old_globals, size_t n_old_globals,
                            const uint64_t *new_globals, size_t n_new_globals,
                            const uint64_t *old_tables, size_t n_old_tables,
                            const uint64_t *new_tables, size_t n_new_tables) {
    size_t n_globals = n_old_globals < n_new_globals ? n_old_globals : n_new_globals;
    size_t n_tables = n_old_tables < n_new_tables ? n_old_tables : n_new_tables;
    const wasm_instance_t *src = (const wasm_instance_t *)(uintptr_t)src_h;
    if (src == NULL || src->mod == NULL) return 0;

    wasm_instance_t *dst = (wasm_instance_t *)calloc(1, sizeof(wasm_instance_t));
    if (dst == NULL) return 0;
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    mw_wasm_mod_retain((uint64_t)(uintptr_t)src->mod);
    dst->mod = src->mod;
    dst->tag = src->tag;

    if (src->n_globals > 0) {
        dst->globals = (wasm_global_t **)calloc(src->n_globals, sizeof(wasm_global_t *));
        if (dst->globals == NULL) goto oom;
        dst->n_globals = src->n_globals;
        for (uint32_t i = 0; i < src->n_globals; i++) {
            uint64_t orig = (uint64_t)(uintptr_t)src->globals[i];
            uint64_t mapped = map_handle(orig, old_globals, new_globals, n_globals);
            if (mapped != 0) {
                mw_wasm_global_retain(mapped);
                dst->globals[i] = (wasm_global_t *)(uintptr_t)mapped;
            } else {
                uint64_t fresh = mw_wasm_global_clone(orig);
                if (fresh == 0) goto oom;
                dst->globals[i] = (wasm_global_t *)(uintptr_t)fresh;
            }
        }
    }

    if (src->n_tables > 0) {
        dst->tables = (wasm_table_t **)calloc(src->n_tables, sizeof(wasm_table_t *));
        if (dst->tables == NULL) goto oom;
        dst->n_tables = src->n_tables;
        for (uint32_t i = 0; i < src->n_tables; i++) {
            uint64_t orig = (uint64_t)(uintptr_t)src->tables[i];
            uint64_t mapped = map_handle(orig, old_tables, new_tables, n_tables);
            if (mapped != 0) {
                mw_wasm_table_retain(mapped);
                dst->tables[i] = (wasm_table_t *)(uintptr_t)mapped;
            } else {
                const wasm_table_t *t = src->tables[i];
                uint64_t fresh = mw_wasm_table_new(t->reftype, t->len, t->has_max, t->max_len);
                if (fresh == 0) goto oom;
                for (uint32_t j = 0; j < t->len; j++) {
                    (void)mw_wasm_table_set(fresh, j, t->elems[j]);
                }
                dst->tables[i] = (wasm_table_t *)(uintptr_t)fresh;
            }
        }
    }

    if (src->mod->n_datas > 0) {
        dst->data_dropped = (uint8_t *)malloc(src->mod->n_datas);
        if (dst->data_dropped == NULL) goto oom;
        memcpy(dst->data_dropped, src->data_dropped, src->mod->n_datas);
    }
    if (src->mod->n_elems > 0) {
        dst->elem_dropped = (uint8_t *)malloc(src->mod->n_elems);
        if (dst->elem_dropped == NULL) goto oom;
        memcpy(dst->elem_dropped, src->elem_dropped, src->mod->n_elems);
    }
    return (uint64_t)(uintptr_t)dst;

oom:
    mw_wasm_inst_free((uint64_t)(uintptr_t)dst);
    return 0;
}

uint64_t mw_wasm_inst_get_global(uint64_t inst_h, uint32_t idx) {
    wasm_instance_t *inst = (wasm_instance_t *)(uintptr_t)inst_h;
    if (inst == NULL || idx >= inst->n_globals) return 0;
    uint64_t gh = (uint64_t)(uintptr_t)inst->globals[idx];
    mw_wasm_global_retain(gh);
    return gh;
}

uint64_t mw_wasm_inst_get_table(uint64_t inst_h, uint32_t idx) {
    wasm_instance_t *inst = (wasm_instance_t *)(uintptr_t)inst_h;
    if (inst == NULL || idx >= inst->n_tables) return 0;
    uint64_t th = (uint64_t)(uintptr_t)inst->tables[idx];
    mw_wasm_table_retain(th);
    return th;
}

int32_t mw_wasm_inst_init_segments(uint64_t inst_h, uint8_t *mem, size_t mem_len,
                                   uint8_t *err_out, size_t err_cap) {
    wasm_instance_t *inst = (wasm_instance_t *)(uintptr_t)inst_h;
    if (inst == NULL) { set_err(err_out, err_cap, "null instance"); return WASM_STEP_TRAP; }
    const wasm_module_t *m = inst->mod;

    /* Apply active element segments and drop declarative ones */
    for (uint32_t i = 0; i < m->n_elems; i++) {
        const wasm_elem_seg_t *es = &m->elems[i];
        if (es->mode == 2u) {
            inst->elem_dropped[i] = 1u;
            continue;
        }
        if (es->mode != 0u) continue;
        uint32_t off = (uint32_t)eval_constexpr(inst, &es->offset);
        wasm_table_t *tbl = inst->tables[es->table_idx];
        if ((uint64_t)off > (uint64_t)tbl->len || (uint64_t)es->n_elems > (uint64_t)tbl->len - (uint64_t)off) {
            set_err(err_out, err_cap, "out of bounds table access: elements segment does not fit");
            return WASM_STEP_TRAP;
        }
        for (uint32_t k = 0; k < es->n_elems; k++) {
            tbl->elems[off + k] = eval_constexpr(inst, &es->elems[k]);
        }
        inst->elem_dropped[i] = 1u;
    }

    /* Apply active data segments */
    for (uint32_t i = 0; i < m->n_datas; i++) {
        const wasm_data_seg_t *ds = &m->datas[i];
        if (ds->mode != 0u) continue;
        uint32_t off = (uint32_t)eval_constexpr(inst, &ds->offset);
        if ((uint64_t)off > (uint64_t)mem_len || (uint64_t)ds->len > (uint64_t)mem_len - (uint64_t)off) {
            set_err(err_out, err_cap, "out of bounds memory access: data segment does not fit");
            return WASM_STEP_TRAP;
        }
        if (ds->len > 0 && mem != NULL) {
            memcpy(mem + off, ds->bytes, ds->len);
        }
        inst->data_dropped[i] = 1u;
    }
    return WASM_STEP_OK;
}

/* ---- Exact UB-Free Numeric Helpers ---- */

static float bits_to_f32(uint32_t b) { float f; memcpy(&f, &b, 4); return f; }
static uint32_t f32_to_bits(float f) { uint32_t b; memcpy(&b, &f, 4); return b; }
static double bits_to_f64(uint64_t b) { double d; memcpy(&d, &b, 8); return d; }
static uint64_t f64_to_bits(double d) { uint64_t b; memcpy(&b, &d, 8); return b; }

static uint32_t wasm_clz32(uint32_t x) {
    if (x == 0) return 32u;
    uint32_t n = 0;
    while ((x & 0x80000000u) == 0) { n++; x <<= 1; }
    return n;
}
static uint32_t wasm_ctz32(uint32_t x) {
    if (x == 0) return 32u;
    uint32_t n = 0;
    while ((x & 1u) == 0) { n++; x >>= 1; }
    return n;
}
static uint32_t wasm_popcnt32(uint32_t x) {
    uint32_t n = 0;
    while (x != 0) { x &= x - 1u; n++; }
    return n;
}
static uint64_t wasm_clz64(uint64_t x) {
    if (x == 0) return 64u;
    uint64_t n = 0;
    while ((x & ((uint64_t)1u << 63)) == 0) { n++; x <<= 1; }
    return n;
}
static uint64_t wasm_ctz64(uint64_t x) {
    if (x == 0) return 64u;
    uint64_t n = 0;
    while ((x & 1u) == 0) { n++; x >>= 1; }
    return n;
}
static uint64_t wasm_popcnt64(uint64_t x) {
    uint64_t n = 0;
    while (x != 0) { x &= x - 1u; n++; }
    return n;
}

static uint32_t wasm_shr_s32(uint32_t a, uint32_t s) {
    s &= 31u;
    if ((a & 0x80000000u) != 0 && s > 0) return ~(~a >> s);
    return a >> s;
}
static uint64_t wasm_shr_s64(uint64_t a, uint64_t s) {
    s &= 63u;
    if ((a & ((uint64_t)1u << 63)) != 0 && s > 0) return ~(~a >> s);
    return a >> s;
}
static uint32_t wasm_rotl32(uint32_t a, uint32_t s) { s &= 31u; return s == 0 ? a : (a << s) | (a >> (32u - s)); }
static uint32_t wasm_rotr32(uint32_t a, uint32_t s) { s &= 31u; return s == 0 ? a : (a >> s) | (a << (32u - s)); }
static uint64_t wasm_rotl64(uint64_t a, uint64_t s) { s &= 63u; return s == 0 ? a : (a << s) | (a >> (64u - s)); }
static uint64_t wasm_rotr64(uint64_t a, uint64_t s) { s &= 63u; return s == 0 ? a : (a >> s) | (a << (64u - s)); }

static float wasm_f32_nearest(float a) {
    if (isnan(a) || isinf(a) || a == 0.0f) return a;
    float f = floorf(a);
    float diff = a - f;
    if (diff < 0.5f) return copysignf(f, a);
    if (diff > 0.5f) return copysignf(f + 1.0f, a);
    if (fmodf(f, 2.0f) == 0.0f) return copysignf(f, a);
    return copysignf(f + 1.0f, a);
}
static double wasm_f64_nearest(double a) {
    if (isnan(a) || isinf(a) || a == 0.0) return a;
    double f = floor(a);
    double diff = a - f;
    if (diff < 0.5) return copysign(f, a);
    if (diff > 0.5) return copysign(f + 1.0, a);
    if (fmod(f, 2.0) == 0.0) return copysign(f, a);
    return copysign(f + 1.0, a);
}
static float wasm_f32_min(float a, float b) {
    if (isnan(a) || isnan(b)) return bits_to_f32(0x7FC00000u);
    if (a == 0.0f && b == 0.0f) return (signbit(a) || signbit(b)) ? -0.0f : 0.0f;
    return a < b ? a : b;
}
static float wasm_f32_max(float a, float b) {
    if (isnan(a) || isnan(b)) return bits_to_f32(0x7FC00000u);
    if (a == 0.0f && b == 0.0f) return (signbit(a) && signbit(b)) ? -0.0f : 0.0f;
    return a > b ? a : b;
}
static double wasm_f64_min(double a, double b) {
    if (isnan(a) || isnan(b)) return bits_to_f64(0x7FF8000000000000ULL);
    if (a == 0.0 && b == 0.0) return (signbit(a) || signbit(b)) ? -0.0 : 0.0;
    return a < b ? a : b;
}
static double wasm_f64_max(double a, double b) {
    if (isnan(a) || isnan(b)) return bits_to_f64(0x7FF8000000000000ULL);
    if (a == 0.0 && b == 0.0) return (signbit(a) && signbit(b)) ? -0.0 : 0.0;
    return a > b ? a : b;
}

static bool mem_check(uint32_t addr, uint32_t off, uint32_t width, size_t mem_len, uint64_t *ea_out) {
    uint64_t ea = (uint64_t)addr + (uint64_t)off;
    if (ea > (uint64_t)mem_len || (uint64_t)width > (uint64_t)mem_len - ea) return false;
    *ea_out = ea;
    return true;
}

/* ---- Interpreter Execution Engine ---- */

static bool exec_ensure_vals(wasm_exec_t *e, uint32_t need) {
    if (need > MAX_VALUE_STACK) return false;
    if (need <= e->val_cap) return true;
    uint32_t ncap = e->val_cap ? e->val_cap * 2u : 256u;
    while (ncap < need) ncap *= 2u;
    if (ncap > MAX_VALUE_STACK) ncap = MAX_VALUE_STACK;
    wasm_val_t *nv = (wasm_val_t *)realloc(e->vals, (size_t)ncap * sizeof(wasm_val_t));
    if (nv == NULL) return false;
    e->vals = nv;
    e->val_cap = ncap;
    return true;
}

static bool exec_ensure_locals(wasm_exec_t *e, uint32_t need) {
    if (need > MAX_CALL_DEPTH * MAX_LOCALS) return false;
    if (need <= e->locals_cap) return true;
    uint32_t ncap = e->locals_cap ? e->locals_cap * 2u : 256u;
    while (ncap < need) ncap *= 2u;
    wasm_val_t *nl = (wasm_val_t *)realloc(e->locals, (size_t)ncap * sizeof(wasm_val_t));
    if (nl == NULL) return false;
    e->locals = nl;
    e->locals_cap = ncap;
    return true;
}

static bool exec_ensure_ctrls(wasm_exec_t *e, uint32_t need) {
    if (need > MAX_CALL_DEPTH * 64u + MAX_CTRL_DEPTH) return false;
    if (need <= e->ctrl_cap) return true;
    uint32_t ncap = e->ctrl_cap ? e->ctrl_cap * 2u : 256u;
    while (ncap < need) ncap *= 2u;
    wasm_ctrl_t *nc = (wasm_ctrl_t *)realloc(e->ctrls, (size_t)ncap * sizeof(wasm_ctrl_t));
    if (nc == NULL) return false;
    e->ctrls = nc;
    e->ctrl_cap = ncap;
    return true;
}

static int32_t push_wasm_frame_vals(wasm_exec_t *e, uint32_t def_idx, const wasm_val_t *args,
                                    uint8_t *err_out, size_t err_cap) {
    if (e->base_depth + e->fp >= MAX_CALL_DEPTH) {
        set_err(err_out, err_cap, "Maximum call stack size exceeded");
        return WASM_STEP_STACK_OVERFLOW;
    }
    const wasm_module_t *m = e->inst->mod;
    const wasm_func_t *fn = &m->funcs[def_idx];
    const wasm_type_t *ft = &m->types[fn->type_idx];

    uint32_t lbase = e->locals_sp;
    if (!exec_ensure_locals(e, lbase + fn->n_locals)) {
        set_err(err_out, err_cap, "out of memory allocating locals");
        return WASM_STEP_TRAP;
    }
    if (fn->n_params > 0) memcpy(e->locals + lbase, args, (size_t)fn->n_params * sizeof(wasm_val_t));
    if (fn->n_locals > fn->n_params) {
        memset(e->locals + lbase + fn->n_params, 0, (size_t)(fn->n_locals - fn->n_params) * sizeof(wasm_val_t));
    }
    e->locals_sp = lbase + fn->n_locals;

    uint32_t cbase = (e->fp == 0) ? 0u : (e->frames[e->fp - 1u].ctrl_base + e->frames[e->fp - 1u].ctrl_sp);
    if (!exec_ensure_ctrls(e, cbase + 1u)) {
        set_err(err_out, err_cap, "control stack limit exceeded");
        return WASM_STEP_STACK_OVERFLOW;
    }
    wasm_ctrl_t *fc = &e->ctrls[cbase];
    fc->kind = 0u;
    fc->param_arity = (uint16_t)ft->n_params;
    fc->result_arity = (uint16_t)ft->n_results;
    fc->stack_base = e->sp;
    fc->loop_pc = 0;
    fc->end_pc = fn->n_insns > 0 ? fn->n_insns - 1u : 0u;

    wasm_frame_t *fr = &e->frames[e->fp++];
    fr->func_def_idx = def_idx;
    fr->pc = 0;
    fr->locals_base = lbase;
    fr->stack_base = e->sp;
    fr->ctrl_base = cbase;
    fr->ctrl_sp = 1u;
    return WASM_STEP_OK;
}

uint64_t mw_wasm_exec_begin(uint64_t inst_h, uint32_t func_idx,
                            const uint64_t *args, size_t argc,
                            uint32_t base_depth,
                            uint8_t *err_out, size_t err_cap) {
    wasm_instance_t *inst = (wasm_instance_t *)(uintptr_t)inst_h;
    if (inst == NULL) { set_err(err_out, err_cap, "null instance"); return 0; }
    const wasm_module_t *m = inst->mod;
    if (func_idx >= mod_total_funcs(m)) { set_err(err_out, err_cap, "invalid function index"); return 0; }
    if (func_idx < m->n_func_imports) { set_err(err_out, err_cap, "cannot exec_begin on imported function"); return 0; }

    uint32_t def_idx = func_idx - m->n_func_imports;
    const wasm_type_t *ft = &m->types[m->funcs[def_idx].type_idx];
    if (argc != (size_t)ft->n_params) { set_err(err_out, err_cap, "argument count mismatch"); return 0; }

    wasm_exec_t *e = (wasm_exec_t *)calloc(1, sizeof(wasm_exec_t));
    if (e == NULL) { set_err(err_out, err_cap, "out of memory"); return 0; }
    atomic_fetch_add_explicit(&g_live_objects, 1, memory_order_relaxed);
    e->inst = inst;
    e->base_depth = base_depth;
    e->root_n_results = ft->n_results;
    e->frames = (wasm_frame_t *)calloc(MAX_CALL_DEPTH, sizeof(wasm_frame_t));
    if (e->frames == NULL) {
        mw_wasm_exec_free((uint64_t)(uintptr_t)e);
        set_err(err_out, err_cap, "out of memory");
        return 0;
    }
    if (!exec_ensure_vals(e, 256u)) {
        mw_wasm_exec_free((uint64_t)(uintptr_t)e);
        set_err(err_out, err_cap, "out of memory");
        return 0;
    }
    wasm_val_t *vargs = NULL;
    if (argc > 0) {
        vargs = (wasm_val_t *)calloc(argc, sizeof(wasm_val_t));
        if (vargs == NULL) {
            mw_wasm_exec_free((uint64_t)(uintptr_t)e);
            set_err(err_out, err_cap, "out of memory");
            return 0;
        }
        for (size_t i = 0; i < argc; i++) {
            vargs[i].lo = args[i];
            vargs[i].hi = 0u;
        }
    }
    int32_t rc = push_wasm_frame_vals(e, def_idx, vargs, err_out, err_cap);
    free(vargs);
    if (rc != WASM_STEP_OK) {
        mw_wasm_exec_free((uint64_t)(uintptr_t)e);
        return 0;
    }
    return (uint64_t)(uintptr_t)e;
}

void mw_wasm_exec_free(uint64_t exec_h) {
    wasm_exec_t *e = (wasm_exec_t *)(uintptr_t)exec_h;
    if (e == NULL) return;
    free(e->vals);
    free(e->locals);
    free(e->ctrls);
    free(e->frames);
    free(e);
    atomic_fetch_sub_explicit(&g_live_objects, 1, memory_order_relaxed);
}

static int32_t finish_or_branch(wasm_exec_t *e, uint32_t depth) {
    wasm_frame_t *fr = &e->frames[e->fp - 1u];
    uint32_t cidx = fr->ctrl_sp - 1u - depth;
    const wasm_ctrl_t c = e->ctrls[fr->ctrl_base + cidx];
    uint32_t arity = (c.kind == 2u) ? (uint32_t)c.param_arity : (uint32_t)c.result_arity;
    if (arity > 0 && c.stack_base != e->sp - arity) {
        memmove(e->vals + c.stack_base, e->vals + (e->sp - arity), (size_t)arity * sizeof(wasm_val_t));
    }
    e->sp = c.stack_base + arity;
    if (c.kind == 2u) { /* loop */
        fr->ctrl_sp = cidx + 1u;
        fr->pc = c.loop_pc;
        return 0;
    }
    if (c.kind == 0u) { /* function return */
        e->locals_sp = fr->locals_base;
        e->fp--;
        return (e->fp == 0) ? 1 : 0;
    }
    /* block or if */
    fr->ctrl_sp = cidx;
    fr->pc = c.end_pc + 1u;
    return 0;
}

/* ---- Pure ISO C11 Fixed-Width SIMD128 Execution Engine (0xFD prefix) ---- */

static uint16_t rd16_le(const uint8_t *p) {
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}
static uint32_t rd32_le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static uint64_t rd64_le(const uint8_t *p) {
    uint64_t v = 0;
    for (int i = 0; i < 8; i++) v |= ((uint64_t)p[i] << (i * 8));
    return v;
}
static void wr16_le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)(v >> 8);
}
static void wr32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
    p[2] = (uint8_t)((v >> 16) & 0xFFu);
    p[3] = (uint8_t)((v >> 24) & 0xFFu);
}
static void wr64_le(uint8_t *p, uint64_t v) {
    for (int i = 0; i < 8; i++) p[i] = (uint8_t)((v >> (i * 8)) & 0xFFu);
}

static void v128_to_u8(wasm_val_t v, uint8_t b[16]) {
    wr64_le(b, v.lo);
    wr64_le(b + 8, v.hi);
}
static wasm_val_t v128_from_u8(const uint8_t b[16]) {
    wasm_val_t v;
    v.lo = rd64_le(b);
    v.hi = rd64_le(b + 8);
    return v;
}
static void v128_to_u16(wasm_val_t v, uint16_t a[8]) {
    uint8_t b[16];
    v128_to_u8(v, b);
    for (int i = 0; i < 8; i++) a[i] = rd16_le(b + i * 2);
}
static wasm_val_t v128_from_u16(const uint16_t a[8]) {
    uint8_t b[16];
    for (int i = 0; i < 8; i++) wr16_le(b + i * 2, a[i]);
    return v128_from_u8(b);
}
static void v128_to_u32(wasm_val_t v, uint32_t a[4]) {
    uint8_t b[16];
    v128_to_u8(v, b);
    for (int i = 0; i < 4; i++) a[i] = rd32_le(b + i * 4);
}
static wasm_val_t v128_from_u32(const uint32_t a[4]) {
    uint8_t b[16];
    for (int i = 0; i < 4; i++) wr32_le(b + i * 4, a[i]);
    return v128_from_u8(b);
}
static uint8_t sat_i8(int32_t x) {
    if (x < -128) return (uint8_t)(int8_t)-128;
    if (x > 127) return (uint8_t)(int8_t)127;
    return (uint8_t)(int8_t)x;
}
static uint8_t sat_u8(int32_t x) {
    if (x < 0) return 0u;
    if (x > 255) return 255u;
    return (uint8_t)x;
}
static uint16_t sat_i16(int32_t x) {
    if (x < -32768) return (uint16_t)(int16_t)-32768;
    if (x > 32767) return (uint16_t)(int16_t)32767;
    return (uint16_t)(int16_t)x;
}
static uint16_t sat_u16(int32_t x) {
    if (x < 0) return 0u;
    if (x > 65535) return 65535u;
    return (uint16_t)x;
}
static uint8_t shr_s8(uint8_t u, uint32_t s) {
    s &= 7u;
    if ((u & 0x80u) != 0 && s > 0) return (uint8_t)(~((uint8_t)(~u) >> s));
    return (uint8_t)(u >> s);
}
static uint16_t shr_s16(uint16_t u, uint32_t s) {
    s &= 15u;
    if ((u & 0x8000u) != 0 && s > 0) return (uint16_t)(~((uint16_t)(~u) >> s));
    return (uint16_t)(u >> s);
}
static uint8_t popcnt8(uint8_t x) {
    uint8_t n = 0;
    while (x != 0) { x &= (uint8_t)(x - 1u); n++; }
    return n;
}
static uint32_t sat_f32_to_i32_s(float x) {
    if (isnan(x)) return 0u;
    float t = truncf(x);
    if (t <= -2147483648.0f) return (uint32_t)INT32_MIN;
    if (t >= 2147483648.0f) return (uint32_t)INT32_MAX;
    return (uint32_t)(int32_t)t;
}
static uint32_t sat_f32_to_i32_u(float x) {
    if (isnan(x)) return 0u;
    float t = truncf(x);
    if (t <= 0.0f) return 0u;
    if (t >= 4294967296.0f) return UINT32_MAX;
    return (uint32_t)t;
}
static uint32_t sat_f64_to_i32_s(double x) {
    if (isnan(x)) return 0u;
    double t = trunc(x);
    if (t <= -2147483648.0) return (uint32_t)INT32_MIN;
    if (t >= 2147483648.0) return (uint32_t)INT32_MAX;
    return (uint32_t)(int32_t)t;
}
static uint32_t sat_f64_to_i32_u(double x) {
    if (isnan(x)) return 0u;
    double t = trunc(x);
    if (t <= 0.0) return 0u;
    if (t >= 4294967296.0) return UINT32_MAX;
    return (uint32_t)t;
}

static bool exec_simd_op(wasm_exec_t *e, const wasm_func_t *fn, const wasm_ins_t *ins,
                         uint8_t *mem, size_t mem_len, const char **trap_out) {
    uint32_t sub = (uint32_t)(ins->op - OP_FD_BASE);

#define S_TRAP(msg) do { *trap_out = (msg); return false; } while (0)
#define S_POP_V() (e->vals[--e->sp])
#define S_POP_U32() ((uint32_t)e->vals[--e->sp].lo)
#define S_POP_U64() (e->vals[--e->sp].lo)
#define S_PUSH_V(val) do { wasm_val_t _sv = (val); if (e->sp >= e->val_cap && !exec_ensure_vals(e, e->sp + 1u)) S_TRAP("value stack overflow"); e->vals[e->sp++] = _sv; } while (0)
#define S_PUSH_U64(val) do { wasm_val_t _sv = { (val), 0u }; if (e->sp >= e->val_cap && !exec_ensure_vals(e, e->sp + 1u)) S_TRAP("value stack overflow"); e->vals[e->sp++] = _sv; } while (0)

    switch (sub) {
    /* ---- Memory Loads & Stores ---- */
    case 0x00u: { /* v128.load */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 16u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        S_PUSH_V(v128_from_u8(mem + ea));
        return true;
    }
    case 0x01u: { /* v128.load8x8_s */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = (uint16_t)(int16_t)(int8_t)mem[ea + (uint64_t)i];
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x02u: { /* v128.load8x8_u */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = (uint16_t)mem[ea + (uint64_t)i];
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x03u: { /* v128.load16x4_s */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint32_t o[4];
        for (int i = 0; i < 4; i++) o[i] = (uint32_t)(int32_t)(int16_t)rd16_le(mem + ea + (uint64_t)i * 2u);
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x04u: { /* v128.load16x4_u */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint32_t o[4];
        for (int i = 0; i < 4; i++) o[i] = (uint32_t)rd16_le(mem + ea + (uint64_t)i * 2u);
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x05u: { /* v128.load32x2_s */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        wasm_val_t o;
        o.lo = (uint64_t)(int64_t)(int32_t)rd32_le(mem + ea);
        o.hi = (uint64_t)(int64_t)(int32_t)rd32_le(mem + ea + 4u);
        S_PUSH_V(o);
        return true;
    }
    case 0x06u: { /* v128.load32x2_u */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        wasm_val_t o;
        o.lo = (uint64_t)rd32_le(mem + ea);
        o.hi = (uint64_t)rd32_le(mem + ea + 4u);
        S_PUSH_V(o);
        return true;
    }
    case 0x07u: { /* v128.load8_splat */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 1u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint8_t b[16];
        memset(b, mem[ea], 16u);
        S_PUSH_V(v128_from_u8(b));
        return true;
    }
    case 0x08u: { /* v128.load16_splat */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 2u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint16_t val = rd16_le(mem + ea);
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = val;
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x09u: { /* v128.load32_splat */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 4u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint32_t val = rd32_le(mem + ea);
        uint32_t o[4] = { val, val, val, val };
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x0Au: { /* v128.load64_splat */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint64_t val = rd64_le(mem + ea);
        wasm_val_t o = { val, val };
        S_PUSH_V(o);
        return true;
    }
    case 0x0Bu: { /* v128.store */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 16u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        v128_to_u8(vec, mem + ea);
        return true;
    }
    case 0x54u: { /* v128.load8_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 1u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint8_t b[16];
        v128_to_u8(vec, b);
        b[ins->aux] = mem[ea];
        S_PUSH_V(v128_from_u8(b));
        return true;
    }
    case 0x55u: { /* v128.load16_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 2u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint16_t a[8];
        v128_to_u16(vec, a);
        a[ins->aux] = rd16_le(mem + ea);
        S_PUSH_V(v128_from_u16(a));
        return true;
    }
    case 0x56u: { /* v128.load32_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 4u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint32_t a[4];
        v128_to_u32(vec, a);
        a[ins->aux] = rd32_le(mem + ea);
        S_PUSH_V(v128_from_u32(a));
        return true;
    }
    case 0x57u: { /* v128.load64_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint64_t val = rd64_le(mem + ea);
        if (ins->aux == 0u) vec.lo = val; else vec.hi = val;
        S_PUSH_V(vec);
        return true;
    }
    case 0x58u: { /* v128.store8_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 1u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint8_t b[16];
        v128_to_u8(vec, b);
        mem[ea] = b[ins->aux];
        return true;
    }
    case 0x59u: { /* v128.store16_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 2u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint16_t a[8];
        v128_to_u16(vec, a);
        wr16_le(mem + ea, a[ins->aux]);
        return true;
    }
    case 0x5Au: { /* v128.store32_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 4u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        uint32_t a[4];
        v128_to_u32(vec, a);
        wr32_le(mem + ea, a[ins->aux]);
        return true;
    }
    case 0x5Bu: { /* v128.store64_lane */
        wasm_val_t vec = S_POP_V();
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        wr64_le(mem + ea, ins->aux == 0u ? vec.lo : vec.hi);
        return true;
    }
    case 0x5Cu: { /* v128.load32_zero */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 4u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        wasm_val_t o = { (uint64_t)rd32_le(mem + ea), 0ULL };
        S_PUSH_V(o);
        return true;
    }
    case 0x5Du: { /* v128.load64_zero */
        uint64_t ea = 0;
        if (!mem_check(S_POP_U32(), ins->imm1, 8u, mem_len, &ea)) S_TRAP("memory access out of bounds");
        wasm_val_t o = { rd64_le(mem + ea), 0ULL };
        S_PUSH_V(o);
        return true;
    }

    /* ---- Const, Shuffle, Swizzle, Splats ---- */
    case 0x0Cu: /* v128.const */
        S_PUSH_V(fn->v128_imms[ins->imm1]);
        return true;
    case 0x0Du: { /* i8x16.shuffle */
        wasm_val_t v2 = S_POP_V();
        wasm_val_t v1 = S_POP_V();
        uint8_t src[32], lanes[16], out[16];
        v128_to_u8(v1, src);
        v128_to_u8(v2, src + 16);
        v128_to_u8(fn->v128_imms[ins->imm1], lanes);
        for (int i = 0; i < 16; i++) out[i] = src[lanes[i]];
        S_PUSH_V(v128_from_u8(out));
        return true;
    }
    case 0x0Eu: { /* i8x16.swizzle */
        wasm_val_t s = S_POP_V();
        wasm_val_t a = S_POP_V();
        uint8_t ab[16], sb[16], out[16];
        v128_to_u8(a, ab);
        v128_to_u8(s, sb);
        for (int i = 0; i < 16; i++) out[i] = sb[i] < 16u ? ab[sb[i]] : 0u;
        S_PUSH_V(v128_from_u8(out));
        return true;
    }
    case 0x0Fu: { /* i8x16.splat */
        uint8_t b[16];
        memset(b, (uint8_t)S_POP_U32(), 16u);
        S_PUSH_V(v128_from_u8(b));
        return true;
    }
    case 0x10u: { /* i16x8.splat */
        uint16_t v = (uint16_t)S_POP_U32();
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = v;
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x11u: /* i32x4.splat */
    case 0x13u: { /* f32x4.splat */
        uint32_t v = S_POP_U32();
        uint32_t o[4] = { v, v, v, v };
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x12u: /* i64x2.splat */
    case 0x14u: { /* f64x2.splat */
        uint64_t v = S_POP_U64();
        wasm_val_t o = { v, v };
        S_PUSH_V(o);
        return true;
    }

    /* ---- Extract & Replace Lanes ---- */
    case 0x15u: { uint8_t b[16]; v128_to_u8(S_POP_V(), b); S_PUSH_U64((uint64_t)(uint32_t)(int32_t)(int8_t)b[ins->aux]); return true; }
    case 0x16u: { uint8_t b[16]; v128_to_u8(S_POP_V(), b); S_PUSH_U64((uint64_t)b[ins->aux]); return true; }
    case 0x17u: { uint8_t x = (uint8_t)S_POP_U32(); uint8_t b[16]; v128_to_u8(S_POP_V(), b); b[ins->aux] = x; S_PUSH_V(v128_from_u8(b)); return true; }
    case 0x18u: { uint16_t a[8]; v128_to_u16(S_POP_V(), a); S_PUSH_U64((uint64_t)(uint32_t)(int32_t)(int16_t)a[ins->aux]); return true; }
    case 0x19u: { uint16_t a[8]; v128_to_u16(S_POP_V(), a); S_PUSH_U64((uint64_t)a[ins->aux]); return true; }
    case 0x1Au: { uint16_t x = (uint16_t)S_POP_U32(); uint16_t a[8]; v128_to_u16(S_POP_V(), a); a[ins->aux] = x; S_PUSH_V(v128_from_u16(a)); return true; }
    case 0x1Bu:
    case 0x1Fu: { uint32_t a[4]; v128_to_u32(S_POP_V(), a); S_PUSH_U64((uint64_t)a[ins->aux]); return true; }
    case 0x1Cu:
    case 0x20u: { uint32_t x = S_POP_U32(); uint32_t a[4]; v128_to_u32(S_POP_V(), a); a[ins->aux] = x; S_PUSH_V(v128_from_u32(a)); return true; }
    case 0x1Du:
    case 0x21u: { wasm_val_t v = S_POP_V(); S_PUSH_U64(ins->aux == 0u ? v.lo : v.hi); return true; }
    case 0x1Eu:
    case 0x22u: { uint64_t x = S_POP_U64(); wasm_val_t v = S_POP_V(); if (ins->aux == 0u) v.lo = x; else v.hi = x; S_PUSH_V(v); return true; }

    /* ---- Comparisons: i8x16 (0x23..0x2C) ---- */
    case 0x23u: case 0x24u: case 0x25u: case 0x26u: case 0x27u:
    case 0x28u: case 0x29u: case 0x2Au: case 0x2Bu: case 0x2Cu: {
        uint8_t b[16], a[16], o[16];
        v128_to_u8(S_POP_V(), b);
        v128_to_u8(S_POP_V(), a);
        for (int i = 0; i < 16; i++) {
            bool r = false;
            switch (sub) {
                case 0x23u: r = a[i] == b[i]; break;
                case 0x24u: r = a[i] != b[i]; break;
                case 0x25u: r = (int8_t)a[i] < (int8_t)b[i]; break;
                case 0x26u: r = a[i] < b[i]; break;
                case 0x27u: r = (int8_t)a[i] > (int8_t)b[i]; break;
                case 0x28u: r = a[i] > b[i]; break;
                case 0x29u: r = (int8_t)a[i] <= (int8_t)b[i]; break;
                case 0x2Au: r = a[i] <= b[i]; break;
                case 0x2Bu: r = (int8_t)a[i] >= (int8_t)b[i]; break;
                case 0x2Cu: r = a[i] >= b[i]; break;
                default: break;
            }
            o[i] = r ? 0xFFu : 0x00u;
        }
        S_PUSH_V(v128_from_u8(o));
        return true;
    }
    /* ---- Comparisons: i16x8 (0x2D..0x36) ---- */
    case 0x2Du: case 0x2Eu: case 0x2Fu: case 0x30u: case 0x31u:
    case 0x32u: case 0x33u: case 0x34u: case 0x35u: case 0x36u: {
        uint16_t b[8], a[8], o[8];
        v128_to_u16(S_POP_V(), b);
        v128_to_u16(S_POP_V(), a);
        for (int i = 0; i < 8; i++) {
            bool r = false;
            switch (sub) {
                case 0x2Du: r = a[i] == b[i]; break;
                case 0x2Eu: r = a[i] != b[i]; break;
                case 0x2Fu: r = (int16_t)a[i] < (int16_t)b[i]; break;
                case 0x30u: r = a[i] < b[i]; break;
                case 0x31u: r = (int16_t)a[i] > (int16_t)b[i]; break;
                case 0x32u: r = a[i] > b[i]; break;
                case 0x33u: r = (int16_t)a[i] <= (int16_t)b[i]; break;
                case 0x34u: r = a[i] <= b[i]; break;
                case 0x35u: r = (int16_t)a[i] >= (int16_t)b[i]; break;
                case 0x36u: r = a[i] >= b[i]; break;
                default: break;
            }
            o[i] = r ? 0xFFFFu : 0x0000u;
        }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    /* ---- Comparisons: i32x4 (0x37..0x40) ---- */
    case 0x37u: case 0x38u: case 0x39u: case 0x3Au: case 0x3Bu:
    case 0x3Cu: case 0x3Du: case 0x3Eu: case 0x3Fu: case 0x40u: {
        uint32_t b[4], a[4], o[4];
        v128_to_u32(S_POP_V(), b);
        v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            bool r = false;
            switch (sub) {
                case 0x37u: r = a[i] == b[i]; break;
                case 0x38u: r = a[i] != b[i]; break;
                case 0x39u: r = (int32_t)a[i] < (int32_t)b[i]; break;
                case 0x3Au: r = a[i] < b[i]; break;
                case 0x3Bu: r = (int32_t)a[i] > (int32_t)b[i]; break;
                case 0x3Cu: r = a[i] > b[i]; break;
                case 0x3Du: r = (int32_t)a[i] <= (int32_t)b[i]; break;
                case 0x3Eu: r = a[i] <= b[i]; break;
                case 0x3Fu: r = (int32_t)a[i] >= (int32_t)b[i]; break;
                case 0x40u: r = a[i] >= b[i]; break;
                default: break;
            }
            o[i] = r ? 0xFFFFFFFFu : 0u;
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    /* ---- Comparisons: f32x4 (0x41..0x46) ---- */
    case 0x41u: case 0x42u: case 0x43u: case 0x44u: case 0x45u: case 0x46u: {
        uint32_t b[4], a[4], o[4];
        v128_to_u32(S_POP_V(), b);
        v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            float fa = bits_to_f32(a[i]), fb = bits_to_f32(b[i]);
            bool r = false;
            switch (sub) {
                case 0x41u: r = fa == fb; break;
                case 0x42u: r = fa != fb; break;
                case 0x43u: r = fa < fb; break;
                case 0x44u: r = fa > fb; break;
                case 0x45u: r = fa <= fb; break;
                case 0x46u: r = fa >= fb; break;
                default: break;
            }
            o[i] = r ? 0xFFFFFFFFu : 0u;
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    /* ---- Comparisons: f64x2 (0x47..0x4C) ---- */
    case 0x47u: case 0x48u: case 0x49u: case 0x4Au: case 0x4Bu: case 0x4Cu: {
        wasm_val_t bv = S_POP_V(), av = S_POP_V();
        double da[2] = { bits_to_f64(av.lo), bits_to_f64(av.hi) };
        double db[2] = { bits_to_f64(bv.lo), bits_to_f64(bv.hi) };
        uint64_t o[2];
        for (int i = 0; i < 2; i++) {
            bool r = false;
            switch (sub) {
                case 0x47u: r = da[i] == db[i]; break;
                case 0x48u: r = da[i] != db[i]; break;
                case 0x49u: r = da[i] < db[i]; break;
                case 0x4Au: r = da[i] > db[i]; break;
                case 0x4Bu: r = da[i] <= db[i]; break;
                case 0x4Cu: r = da[i] >= db[i]; break;
                default: break;
            }
            o[i] = r ? 0xFFFFFFFFFFFFFFFFULL : 0ULL;
        }
        wasm_val_t out = { o[0], o[1] };
        S_PUSH_V(out);
        return true;
    }

    /* ---- Bitwise Ops & any_true (0x4D..0x53) ---- */
    case 0x4Du: { wasm_val_t a = S_POP_V(); wasm_val_t o = { ~a.lo, ~a.hi }; S_PUSH_V(o); return true; }
    case 0x4Eu: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo & b.lo, a.hi & b.hi }; S_PUSH_V(o); return true; }
    case 0x4Fu: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo & ~b.lo, a.hi & ~b.hi }; S_PUSH_V(o); return true; }
    case 0x50u: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo | b.lo, a.hi | b.hi }; S_PUSH_V(o); return true; }
    case 0x51u: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo ^ b.lo, a.hi ^ b.hi }; S_PUSH_V(o); return true; }
    case 0x52u: {
        wasm_val_t c = S_POP_V(), v2 = S_POP_V(), v1 = S_POP_V();
        wasm_val_t o = { (v1.lo & c.lo) | (v2.lo & ~c.lo), (v1.hi & c.hi) | (v2.hi & ~c.hi) };
        S_PUSH_V(o);
        return true;
    }
    case 0x53u: { wasm_val_t a = S_POP_V(); S_PUSH_U64((a.lo | a.hi) != 0ULL ? 1ULL : 0ULL); return true; }

    /* ---- Float Demote / Promote (0x5E, 0x5F) ---- */
    case 0x5Eu: { /* f32x4.demote_f64x2_zero */
        wasm_val_t a = S_POP_V();
        uint32_t o[4] = { f32_to_bits((float)bits_to_f64(a.lo)), f32_to_bits((float)bits_to_f64(a.hi)), 0u, 0u };
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x5Fu: { /* f64x2.promote_low_f32x4 */
        uint32_t a[4];
        v128_to_u32(S_POP_V(), a);
        wasm_val_t o = { f64_to_bits((double)bits_to_f32(a[0])), f64_to_bits((double)bits_to_f32(a[1])) };
        S_PUSH_V(o);
        return true;
    }

    /* ---- i8x16 Unary / Test / Narrow / Shifts / Binary (0x60..0x7B) ---- */
    case 0x60u: { uint8_t a[16], o[16]; v128_to_u8(S_POP_V(), a); for (int i = 0; i < 16; i++) o[i] = (a[i] & 0x80u) ? (uint8_t)(0u - a[i]) : a[i]; S_PUSH_V(v128_from_u8(o)); return true; }
    case 0x61u: { uint8_t a[16], o[16]; v128_to_u8(S_POP_V(), a); for (int i = 0; i < 16; i++) o[i] = (uint8_t)(0u - a[i]); S_PUSH_V(v128_from_u8(o)); return true; }
    case 0x62u: { uint8_t a[16], o[16]; v128_to_u8(S_POP_V(), a); for (int i = 0; i < 16; i++) o[i] = popcnt8(a[i]); S_PUSH_V(v128_from_u8(o)); return true; }
    case 0x63u: { uint8_t a[16]; v128_to_u8(S_POP_V(), a); uint64_t r = 1u; for (int i = 0; i < 16; i++) if (a[i] == 0u) { r = 0u; break; } S_PUSH_U64(r); return true; }
    case 0x64u: { uint8_t a[16]; v128_to_u8(S_POP_V(), a); uint32_t m = 0u; for (int i = 0; i < 16; i++) if ((a[i] & 0x80u) != 0) m |= (1u << i); S_PUSH_U64((uint64_t)m); return true; }
    case 0x65u: { /* i8x16.narrow_i16x8_s */
        uint16_t b[8], a[8];
        v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        uint8_t o[16];
        for (int i = 0; i < 8; i++) { o[i] = sat_i8((int32_t)(int16_t)a[i]); o[i + 8] = sat_i8((int32_t)(int16_t)b[i]); }
        S_PUSH_V(v128_from_u8(o));
        return true;
    }
    case 0x66u: { /* i8x16.narrow_i16x8_u */
        uint16_t b[8], a[8];
        v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        uint8_t o[16];
        for (int i = 0; i < 8; i++) { o[i] = sat_u8((int32_t)(int16_t)a[i]); o[i + 8] = sat_u8((int32_t)(int16_t)b[i]); }
        S_PUSH_V(v128_from_u8(o));
        return true;
    }
    case 0x67u: case 0x68u: case 0x69u: case 0x6Au: { /* f32x4 ceil/floor/trunc/nearest */
        uint32_t a[4], o[4];
        v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            float f = bits_to_f32(a[i]);
            float r = (sub == 0x67u) ? ceilf(f) : (sub == 0x68u ? floorf(f) : (sub == 0x69u ? truncf(f) : wasm_f32_nearest(f)));
            o[i] = f32_to_bits(r);
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x6Bu: case 0x6Cu: case 0x6Du: { /* i8x16 shl/shr_s/shr_u */
        uint32_t s = S_POP_U32() & 7u;
        uint8_t a[16], o[16];
        v128_to_u8(S_POP_V(), a);
        for (int i = 0; i < 16; i++) {
            o[i] = (sub == 0x6Bu) ? (uint8_t)(a[i] << s) : (sub == 0x6Cu ? shr_s8(a[i], s) : (uint8_t)(a[i] >> s));
        }
        S_PUSH_V(v128_from_u8(o));
        return true;
    }
    case 0x6Eu: case 0x6Fu: case 0x70u: case 0x71u: case 0x72u: case 0x73u:
    case 0x76u: case 0x77u: case 0x78u: case 0x79u: case 0x7Bu: {
        uint8_t b[16], a[16], o[16];
        v128_to_u8(S_POP_V(), b); v128_to_u8(S_POP_V(), a);
        for (int i = 0; i < 16; i++) {
            switch (sub) {
                case 0x6Eu: o[i] = (uint8_t)(a[i] + b[i]); break;
                case 0x6Fu: o[i] = sat_i8((int32_t)(int8_t)a[i] + (int32_t)(int8_t)b[i]); break;
                case 0x70u: o[i] = sat_u8((int32_t)a[i] + (int32_t)b[i]); break;
                case 0x71u: o[i] = (uint8_t)(a[i] - b[i]); break;
                case 0x72u: o[i] = sat_i8((int32_t)(int8_t)a[i] - (int32_t)(int8_t)b[i]); break;
                case 0x73u: o[i] = a[i] > b[i] ? (uint8_t)(a[i] - b[i]) : 0u; break;
                case 0x76u: o[i] = (int8_t)a[i] < (int8_t)b[i] ? a[i] : b[i]; break;
                case 0x77u: o[i] = a[i] < b[i] ? a[i] : b[i]; break;
                case 0x78u: o[i] = (int8_t)a[i] > (int8_t)b[i] ? a[i] : b[i]; break;
                case 0x79u: o[i] = a[i] > b[i] ? a[i] : b[i]; break;
                case 0x7Bu: o[i] = (uint8_t)(((uint32_t)a[i] + (uint32_t)b[i] + 1u) >> 1); break;
                default: o[i] = 0u; break;
            }
        }
        S_PUSH_V(v128_from_u8(o));
        return true;
    }
    case 0x74u: case 0x75u: case 0x7Au: case 0x94u: { /* f64x2 ceil/floor/trunc/nearest */
        wasm_val_t a = S_POP_V();
        double d0 = bits_to_f64(a.lo), d1 = bits_to_f64(a.hi);
        double r0 = (sub == 0x74u) ? ceil(d0) : (sub == 0x75u ? floor(d0) : (sub == 0x7Au ? trunc(d0) : wasm_f64_nearest(d0)));
        double r1 = (sub == 0x74u) ? ceil(d1) : (sub == 0x75u ? floor(d1) : (sub == 0x7Au ? trunc(d1) : wasm_f64_nearest(d1)));
        wasm_val_t o = { f64_to_bits(r0), f64_to_bits(r1) };
        S_PUSH_V(o);
        return true;
    }
    case 0x7Cu: { /* i16x8.extadd_pairwise_i8x16_s */
        uint8_t a[16]; v128_to_u8(S_POP_V(), a);
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = (uint16_t)(int16_t)((int32_t)(int8_t)a[i * 2] + (int32_t)(int8_t)a[i * 2 + 1]);
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x7Du: { /* i16x8.extadd_pairwise_i8x16_u */
        uint8_t a[16]; v128_to_u8(S_POP_V(), a);
        uint16_t o[8];
        for (int i = 0; i < 8; i++) o[i] = (uint16_t)((uint32_t)a[i * 2] + (uint32_t)a[i * 2 + 1]);
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x7Eu: { /* i32x4.extadd_pairwise_i16x8_s */
        uint16_t a[8]; v128_to_u16(S_POP_V(), a);
        uint32_t o[4];
        for (int i = 0; i < 4; i++) o[i] = (uint32_t)((int32_t)(int16_t)a[i * 2] + (int32_t)(int16_t)a[i * 2 + 1]);
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0x7Fu: { /* i32x4.extadd_pairwise_i16x8_u */
        uint16_t a[8]; v128_to_u16(S_POP_V(), a);
        uint32_t o[4];
        for (int i = 0; i < 4; i++) o[i] = (uint32_t)a[i * 2] + (uint32_t)a[i * 2 + 1];
        S_PUSH_V(v128_from_u32(o));
        return true;
    }

    /* ---- i16x8 Ops (0x80..0x9F) ---- */
    case 0x80u: { uint16_t a[8], o[8]; v128_to_u16(S_POP_V(), a); for (int i = 0; i < 8; i++) o[i] = (a[i] & 0x8000u) ? (uint16_t)(0u - a[i]) : a[i]; S_PUSH_V(v128_from_u16(o)); return true; }
    case 0x81u: { uint16_t a[8], o[8]; v128_to_u16(S_POP_V(), a); for (int i = 0; i < 8; i++) o[i] = (uint16_t)(0u - a[i]); S_PUSH_V(v128_from_u16(o)); return true; }
    case 0x82u: { /* i16x8.q15mulr_sat_s */
        uint16_t b[8], a[8], o[8];
        v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        for (int i = 0; i < 8; i++) {
            int32_t prod = (int32_t)(int16_t)a[i] * (int32_t)(int16_t)b[i];
            int32_t sum = prod + 0x4000;
            int32_t sh = (int32_t)wasm_shr_s32((uint32_t)sum, 15u);
            o[i] = sat_i16(sh);
        }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x83u: { uint16_t a[8]; v128_to_u16(S_POP_V(), a); uint64_t r = 1u; for (int i = 0; i < 8; i++) if (a[i] == 0u) { r = 0u; break; } S_PUSH_U64(r); return true; }
    case 0x84u: { uint16_t a[8]; v128_to_u16(S_POP_V(), a); uint32_t m = 0u; for (int i = 0; i < 8; i++) if ((a[i] & 0x8000u) != 0) m |= (1u << i); S_PUSH_U64((uint64_t)m); return true; }
    case 0x85u: { /* i16x8.narrow_i32x4_s */
        uint32_t b[4], a[4]; v128_to_u32(S_POP_V(), b); v128_to_u32(S_POP_V(), a);
        uint16_t o[8];
        for (int i = 0; i < 4; i++) { o[i] = sat_i16((int32_t)a[i]); o[i + 4] = sat_i16((int32_t)b[i]); }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x86u: { /* i16x8.narrow_i32x4_u */
        uint32_t b[4], a[4]; v128_to_u32(S_POP_V(), b); v128_to_u32(S_POP_V(), a);
        uint16_t o[8];
        for (int i = 0; i < 4; i++) { o[i] = sat_u16((int32_t)a[i]); o[i + 4] = sat_u16((int32_t)b[i]); }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x87u: case 0x88u: case 0x89u: case 0x8Au: { /* i16x8.extend_{low,high}_i8x16_{s,u} */
        uint8_t a[16]; v128_to_u8(S_POP_V(), a);
        uint16_t o[8];
        int base = (sub == 0x88u || sub == 0x8Au) ? 8 : 0;
        bool is_s = (sub == 0x87u || sub == 0x88u);
        for (int i = 0; i < 8; i++) o[i] = is_s ? (uint16_t)(int16_t)(int8_t)a[base + i] : (uint16_t)a[base + i];
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x8Bu: case 0x8Cu: case 0x8Du: { /* i16x8 shl/shr_s/shr_u */
        uint32_t s = S_POP_U32() & 15u;
        uint16_t a[8], o[8]; v128_to_u16(S_POP_V(), a);
        for (int i = 0; i < 8; i++) {
            o[i] = (sub == 0x8Bu) ? (uint16_t)(a[i] << s) : (sub == 0x8Cu ? shr_s16(a[i], s) : (uint16_t)(a[i] >> s));
        }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x8Eu: case 0x8Fu: case 0x90u: case 0x91u: case 0x92u: case 0x93u:
    case 0x95u: case 0x96u: case 0x97u: case 0x98u: case 0x99u: case 0x9Bu: {
        uint16_t b[8], a[8], o[8];
        v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        for (int i = 0; i < 8; i++) {
            switch (sub) {
                case 0x8Eu: o[i] = (uint16_t)(a[i] + b[i]); break;
                case 0x8Fu: o[i] = sat_i16((int32_t)(int16_t)a[i] + (int32_t)(int16_t)b[i]); break;
                case 0x90u: o[i] = sat_u16((int32_t)a[i] + (int32_t)b[i]); break;
                case 0x91u: o[i] = (uint16_t)(a[i] - b[i]); break;
                case 0x92u: o[i] = sat_i16((int32_t)(int16_t)a[i] - (int32_t)(int16_t)b[i]); break;
                case 0x93u: o[i] = a[i] > b[i] ? (uint16_t)(a[i] - b[i]) : 0u; break;
                case 0x95u: o[i] = (uint16_t)((uint32_t)a[i] * (uint32_t)b[i]); break;
                case 0x96u: o[i] = (int16_t)a[i] < (int16_t)b[i] ? a[i] : b[i]; break;
                case 0x97u: o[i] = a[i] < b[i] ? a[i] : b[i]; break;
                case 0x98u: o[i] = (int16_t)a[i] > (int16_t)b[i] ? a[i] : b[i]; break;
                case 0x99u: o[i] = a[i] > b[i] ? a[i] : b[i]; break;
                case 0x9Bu: o[i] = (uint16_t)(((uint32_t)a[i] + (uint32_t)b[i] + 1u) >> 1); break;
                default: o[i] = 0u; break;
            }
        }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }
    case 0x9Cu: case 0x9Du: case 0x9Eu: case 0x9Fu: { /* i16x8.extmul_{low,high}_i8x16_{s,u} */
        uint8_t b[16], a[16]; v128_to_u8(S_POP_V(), b); v128_to_u8(S_POP_V(), a);
        uint16_t o[8];
        int base = (sub == 0x9Du || sub == 0x9Fu) ? 8 : 0;
        bool is_s = (sub == 0x9Cu || sub == 0x9Du);
        for (int i = 0; i < 8; i++) {
            o[i] = is_s ? (uint16_t)(int16_t)((int32_t)(int8_t)a[base + i] * (int32_t)(int8_t)b[base + i])
                        : (uint16_t)((uint32_t)a[base + i] * (uint32_t)b[base + i]);
        }
        S_PUSH_V(v128_from_u16(o));
        return true;
    }

    /* ---- i32x4 Ops (0xA0..0xBF) ---- */
    case 0xA0u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = (a[i] & 0x80000000u) ? (0u - a[i]) : a[i]; S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xA1u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = 0u - a[i]; S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xA3u: { uint32_t a[4]; v128_to_u32(S_POP_V(), a); uint64_t r = (a[0] && a[1] && a[2] && a[3]) ? 1u : 0u; S_PUSH_U64(r); return true; }
    case 0xA4u: { uint32_t a[4]; v128_to_u32(S_POP_V(), a); uint32_t m = 0u; for (int i = 0; i < 4; i++) if ((a[i] & 0x80000000u) != 0) m |= (1u << i); S_PUSH_U64((uint64_t)m); return true; }
    case 0xA7u: case 0xA8u: case 0xA9u: case 0xAAu: { /* i32x4.extend_{low,high}_i16x8_{s,u} */
        uint16_t a[8]; v128_to_u16(S_POP_V(), a);
        uint32_t o[4];
        int base = (sub == 0xA8u || sub == 0xAAu) ? 4 : 0;
        bool is_s = (sub == 0xA7u || sub == 0xA8u);
        for (int i = 0; i < 4; i++) o[i] = is_s ? (uint32_t)(int32_t)(int16_t)a[base + i] : (uint32_t)a[base + i];
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xABu: case 0xACu: case 0xADu: { /* i32x4 shl/shr_s/shr_u */
        uint32_t s = S_POP_U32() & 31u;
        uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            o[i] = (sub == 0xABu) ? (a[i] << s) : (sub == 0xACu ? wasm_shr_s32(a[i], s) : (a[i] >> s));
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xAEu: case 0xB1u: case 0xB5u: case 0xB6u: case 0xB7u: case 0xB8u: case 0xB9u: {
        uint32_t b[4], a[4], o[4];
        v128_to_u32(S_POP_V(), b); v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            switch (sub) {
                case 0xAEu: o[i] = a[i] + b[i]; break;
                case 0xB1u: o[i] = a[i] - b[i]; break;
                case 0xB5u: o[i] = a[i] * b[i]; break;
                case 0xB6u: o[i] = (int32_t)a[i] < (int32_t)b[i] ? a[i] : b[i]; break;
                case 0xB7u: o[i] = a[i] < b[i] ? a[i] : b[i]; break;
                case 0xB8u: o[i] = (int32_t)a[i] > (int32_t)b[i] ? a[i] : b[i]; break;
                case 0xB9u: o[i] = a[i] > b[i] ? a[i] : b[i]; break;
                default: o[i] = 0u; break;
            }
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xBAu: { /* i32x4.dot_i16x8_s */
        uint16_t b[8], a[8]; v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        uint32_t o[4];
        for (int i = 0; i < 4; i++) {
            int32_t p0 = (int32_t)(int16_t)a[i * 2] * (int32_t)(int16_t)b[i * 2];
            int32_t p1 = (int32_t)(int16_t)a[i * 2 + 1] * (int32_t)(int16_t)b[i * 2 + 1];
            o[i] = (uint32_t)p0 + (uint32_t)p1;
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xBCu: case 0xBDu: case 0xBEu: case 0xBFu: { /* i32x4.extmul_{low,high}_i16x8_{s,u} */
        uint16_t b[8], a[8]; v128_to_u16(S_POP_V(), b); v128_to_u16(S_POP_V(), a);
        uint32_t o[4];
        int base = (sub == 0xBDu || sub == 0xBFu) ? 4 : 0;
        bool is_s = (sub == 0xBCu || sub == 0xBDu);
        for (int i = 0; i < 4; i++) {
            o[i] = is_s ? (uint32_t)((int32_t)(int16_t)a[base + i] * (int32_t)(int16_t)b[base + i])
                        : ((uint32_t)a[base + i] * (uint32_t)b[base + i]);
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }

    /* ---- i64x2 Ops (0xC0..0xDF) ---- */
    case 0xC0u: {
        wasm_val_t a = S_POP_V();
        wasm_val_t o = {
            (a.lo & (1ULL << 63)) ? (0ULL - a.lo) : a.lo,
            (a.hi & (1ULL << 63)) ? (0ULL - a.hi) : a.hi
        };
        S_PUSH_V(o);
        return true;
    }
    case 0xC1u: { wasm_val_t a = S_POP_V(); wasm_val_t o = { 0ULL - a.lo, 0ULL - a.hi }; S_PUSH_V(o); return true; }
    case 0xC3u: { wasm_val_t a = S_POP_V(); S_PUSH_U64((a.lo != 0ULL && a.hi != 0ULL) ? 1ULL : 0ULL); return true; }
    case 0xC4u: { wasm_val_t a = S_POP_V(); uint64_t m = ((a.lo >> 63) & 1ULL) | (((a.hi >> 63) & 1ULL) << 1); S_PUSH_U64(m); return true; }
    case 0xC7u: case 0xC8u: case 0xC9u: case 0xCAu: { /* i64x2.extend_{low,high}_i32x4_{s,u} */
        uint32_t a[4]; v128_to_u32(S_POP_V(), a);
        int base = (sub == 0xC8u || sub == 0xCAu) ? 2 : 0;
        bool is_s = (sub == 0xC7u || sub == 0xC8u);
        wasm_val_t o = {
            is_s ? (uint64_t)(int64_t)(int32_t)a[base]     : (uint64_t)a[base],
            is_s ? (uint64_t)(int64_t)(int32_t)a[base + 1] : (uint64_t)a[base + 1]
        };
        S_PUSH_V(o);
        return true;
    }
    case 0xCBu: case 0xCCu: case 0xCDu: { /* i64x2 shl/shr_s/shr_u */
        uint32_t s = S_POP_U32() & 63u;
        wasm_val_t a = S_POP_V();
        wasm_val_t o = {
            (sub == 0xCBu) ? (a.lo << s) : (sub == 0xCCu ? wasm_shr_s64(a.lo, s) : (a.lo >> s)),
            (sub == 0xCBu) ? (a.hi << s) : (sub == 0xCCu ? wasm_shr_s64(a.hi, s) : (a.hi >> s))
        };
        S_PUSH_V(o);
        return true;
    }
    case 0xCEu: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo + b.lo, a.hi + b.hi }; S_PUSH_V(o); return true; }
    case 0xD1u: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo - b.lo, a.hi - b.hi }; S_PUSH_V(o); return true; }
    case 0xD5u: { wasm_val_t b = S_POP_V(), a = S_POP_V(); wasm_val_t o = { a.lo * b.lo, a.hi * b.hi }; S_PUSH_V(o); return true; }
    case 0xD6u: case 0xD7u: case 0xD8u: case 0xD9u: case 0xDAu: case 0xDBu: { /* i64x2 comparisons */
        wasm_val_t bv = S_POP_V(), av = S_POP_V();
        uint64_t a[2] = { av.lo, av.hi }, b[2] = { bv.lo, bv.hi }, o[2];
        for (int i = 0; i < 2; i++) {
            bool r = false;
            switch (sub) {
                case 0xD6u: r = a[i] == b[i]; break;
                case 0xD7u: r = a[i] != b[i]; break;
                case 0xD8u: r = (int64_t)a[i] < (int64_t)b[i]; break;
                case 0xD9u: r = (int64_t)a[i] > (int64_t)b[i]; break;
                case 0xDAu: r = (int64_t)a[i] <= (int64_t)b[i]; break;
                case 0xDBu: r = (int64_t)a[i] >= (int64_t)b[i]; break;
                default: break;
            }
            o[i] = r ? 0xFFFFFFFFFFFFFFFFULL : 0ULL;
        }
        wasm_val_t out = { o[0], o[1] };
        S_PUSH_V(out);
        return true;
    }
    case 0xDCu: case 0xDDu: case 0xDEu: case 0xDFu: { /* i64x2.extmul_{low,high}_i32x4_{s,u} */
        uint32_t b[4], a[4]; v128_to_u32(S_POP_V(), b); v128_to_u32(S_POP_V(), a);
        int base = (sub == 0xDDu || sub == 0xDFu) ? 2 : 0;
        bool is_s = (sub == 0xDCu || sub == 0xDDu);
        wasm_val_t o = {
            is_s ? (uint64_t)((int64_t)(int32_t)a[base]     * (int64_t)(int32_t)b[base])     : ((uint64_t)a[base]     * (uint64_t)b[base]),
            is_s ? (uint64_t)((int64_t)(int32_t)a[base + 1] * (int64_t)(int32_t)b[base + 1]) : ((uint64_t)a[base + 1] * (uint64_t)b[base + 1])
        };
        S_PUSH_V(o);
        return true;
    }

    /* ---- f32x4 Ops (0xE0..0xEB) ---- */
    case 0xE0u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = a[i] & 0x7FFFFFFFu; S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xE1u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = a[i] ^ 0x80000000u; S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xE3u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = f32_to_bits(sqrtf(bits_to_f32(a[i]))); S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xE4u: case 0xE5u: case 0xE6u: case 0xE7u: case 0xE8u: case 0xE9u: case 0xEAu: case 0xEBu: {
        uint32_t b[4], a[4], o[4];
        v128_to_u32(S_POP_V(), b); v128_to_u32(S_POP_V(), a);
        for (int i = 0; i < 4; i++) {
            float fa = bits_to_f32(a[i]), fb = bits_to_f32(b[i]);
            float r = 0.0f;
            switch (sub) {
                case 0xE4u: r = fa + fb; break;
                case 0xE5u: r = fa - fb; break;
                case 0xE6u: r = fa * fb; break;
                case 0xE7u: r = fa / fb; break;
                case 0xE8u: r = wasm_f32_min(fa, fb); break;
                case 0xE9u: r = wasm_f32_max(fa, fb); break;
                case 0xEAu: r = (fb < fa) ? fb : fa; break;
                case 0xEBu: r = (fa < fb) ? fb : fa; break;
                default: break;
            }
            o[i] = f32_to_bits(r);
        }
        S_PUSH_V(v128_from_u32(o));
        return true;
    }

    /* ---- f64x2 Ops (0xEC..0xF7) ---- */
    case 0xECu: { wasm_val_t a = S_POP_V(); wasm_val_t o = { a.lo & 0x7FFFFFFFFFFFFFFFULL, a.hi & 0x7FFFFFFFFFFFFFFFULL }; S_PUSH_V(o); return true; }
    case 0xEDu: { wasm_val_t a = S_POP_V(); wasm_val_t o = { a.lo ^ 0x8000000000000000ULL, a.hi ^ 0x8000000000000000ULL }; S_PUSH_V(o); return true; }
    case 0xEFu: { wasm_val_t a = S_POP_V(); wasm_val_t o = { f64_to_bits(sqrt(bits_to_f64(a.lo))), f64_to_bits(sqrt(bits_to_f64(a.hi))) }; S_PUSH_V(o); return true; }
    case 0xF0u: case 0xF1u: case 0xF2u: case 0xF3u: case 0xF4u: case 0xF5u: case 0xF6u: case 0xF7u: {
        wasm_val_t bv = S_POP_V(), av = S_POP_V();
        double da[2] = { bits_to_f64(av.lo), bits_to_f64(av.hi) };
        double db[2] = { bits_to_f64(bv.lo), bits_to_f64(bv.hi) };
        uint64_t o[2];
        for (int i = 0; i < 2; i++) {
            double r = 0.0;
            switch (sub) {
                case 0xF0u: r = da[i] + db[i]; break;
                case 0xF1u: r = da[i] - db[i]; break;
                case 0xF2u: r = da[i] * db[i]; break;
                case 0xF3u: r = da[i] / db[i]; break;
                case 0xF4u: r = wasm_f64_min(da[i], db[i]); break;
                case 0xF5u: r = wasm_f64_max(da[i], db[i]); break;
                case 0xF6u: r = (db[i] < da[i]) ? db[i] : da[i]; break;
                case 0xF7u: r = (da[i] < db[i]) ? db[i] : da[i]; break;
                default: break;
            }
            o[i] = f64_to_bits(r);
        }
        wasm_val_t out = { o[0], o[1] };
        S_PUSH_V(out);
        return true;
    }

    /* ---- SIMD Conversions (0xF8..0xFF) ---- */
    case 0xF8u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = sat_f32_to_i32_s(bits_to_f32(a[i])); S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xF9u: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = sat_f32_to_i32_u(bits_to_f32(a[i])); S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xFAu: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = f32_to_bits((float)(int32_t)a[i]); S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xFBu: { uint32_t a[4], o[4]; v128_to_u32(S_POP_V(), a); for (int i = 0; i < 4; i++) o[i] = f32_to_bits((float)a[i]); S_PUSH_V(v128_from_u32(o)); return true; }
    case 0xFCu: {
        wasm_val_t a = S_POP_V();
        uint32_t o[4] = { sat_f64_to_i32_s(bits_to_f64(a.lo)), sat_f64_to_i32_s(bits_to_f64(a.hi)), 0u, 0u };
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xFDu: {
        wasm_val_t a = S_POP_V();
        uint32_t o[4] = { sat_f64_to_i32_u(bits_to_f64(a.lo)), sat_f64_to_i32_u(bits_to_f64(a.hi)), 0u, 0u };
        S_PUSH_V(v128_from_u32(o));
        return true;
    }
    case 0xFEu: {
        uint32_t a[4]; v128_to_u32(S_POP_V(), a);
        wasm_val_t o = { f64_to_bits((double)(int32_t)a[0]), f64_to_bits((double)(int32_t)a[1]) };
        S_PUSH_V(o);
        return true;
    }
    case 0xFFu: {
        uint32_t a[4]; v128_to_u32(S_POP_V(), a);
        wasm_val_t o = { f64_to_bits((double)a[0]), f64_to_bits((double)a[1]) };
        S_PUSH_V(o);
        return true;
    }
    default:
        S_TRAP("unsupported SIMD opcode");
    }

#undef S_TRAP
#undef S_POP_V
#undef S_POP_U32
#undef S_POP_U64
#undef S_PUSH_V
#undef S_PUSH_U64
}

int32_t mw_wasm_exec_step(uint64_t exec_h,
                          uint8_t *mem, size_t mem_len,
                          const uint64_t *resume_vals, size_t resume_count,
                          uint64_t *fuel_io, size_t fuel_len,
                          uint64_t *out_vals, size_t out_cap,
                          uint64_t *out_info, size_t info_cap,
                          uint8_t *err_out, size_t err_cap) {
    wasm_exec_t *e = (wasm_exec_t *)(uintptr_t)exec_h;
    if (e == NULL || fuel_io == NULL || fuel_len < 1u) {
        set_err(err_out, err_cap, "invalid exec state");
        return WASM_STEP_TRAP;
    }
    uint64_t fuel = fuel_io[0];

    /* Handle resume from a prior pause (import call, cross-instance table call, or memory.grow) */
    if (e->paused_state == 1u || e->paused_state == 3u) {
        if (resume_count != (size_t)e->paused_n_results) {
            set_err(err_out, err_cap, "import return value count mismatch");
            e->paused_state = 4u;
            fuel_io[0] = fuel;
            return WASM_STEP_TRAP;
        }
        if (resume_count > 0) {
            if (!exec_ensure_vals(e, e->sp + (uint32_t)resume_count)) {
                set_err(err_out, err_cap, "value stack overflow");
                e->paused_state = 4u;
                fuel_io[0] = fuel;
                return WASM_STEP_TRAP;
            }
            for (size_t i = 0; i < resume_count; i++) {
                e->vals[e->sp + i].lo = resume_vals[i];
                e->vals[e->sp + i].hi = 0u;
            }
            e->sp += (uint32_t)resume_count;
        }
        e->paused_state = 0u;
    } else if (e->paused_state == 2u) {
        if (resume_count < 1u || !exec_ensure_vals(e, e->sp + 1u)) {
            set_err(err_out, err_cap, "value stack overflow");
            e->paused_state = 4u;
            fuel_io[0] = fuel;
            return WASM_STEP_TRAP;
        }
        e->vals[e->sp].lo = (uint64_t)(uint32_t)resume_vals[0];
        e->vals[e->sp].hi = 0u;
        e->sp++;
        e->paused_state = 0u;
    } else if (e->paused_state == 4u) {
        set_err(err_out, err_cap, "execution context already finished");
        return WASM_STEP_TRAP;
    }

    const wasm_module_t *m = e->inst->mod;

#define TRAP(msg) do { set_err(err_out, err_cap, (msg)); e->paused_state = 4u; fuel_io[0] = fuel; return WASM_STEP_TRAP; } while (0)
#define PUSH(v) do { wasm_val_t _pv = { (v), 0u }; if (e->sp >= e->val_cap && !exec_ensure_vals(e, e->sp + 1u)) TRAP("value stack overflow"); e->vals[e->sp++] = _pv; } while (0)
#define PUSH_V(v) do { wasm_val_t _pv = (v); if (e->sp >= e->val_cap && !exec_ensure_vals(e, e->sp + 1u)) TRAP("value stack overflow"); e->vals[e->sp++] = _pv; } while (0)
#define POP() (e->vals[--e->sp].lo)
#define POP_V() (e->vals[--e->sp])

    while (e->fp > 0) {
        if ((fuel & 1023u) == 0u && mw_lane_cancelled() != 0) {
            e->paused_state = 4u;
            fuel_io[0] = fuel;
            set_err(err_out, err_cap, "Script cancelled");
            return WASM_STEP_OUT_OF_FUEL;
        }
        if (fuel == 0) {
            e->paused_state = 4u;
            fuel_io[0] = 0;
            set_err(err_out, err_cap, "Script exceeded its instruction budget");
            return WASM_STEP_OUT_OF_FUEL;
        }
        fuel--;

        wasm_frame_t *fr = &e->frames[e->fp - 1u];
        const wasm_func_t *fn = &m->funcs[fr->func_def_idx];
        const wasm_ins_t ins = fn->insns[fr->pc++];

        if (ins.op >= OP_FD_BASE) {
            const char *trap_msg = NULL;
            if (!exec_simd_op(e, fn, &ins, mem, mem_len, &trap_msg)) {
                TRAP(trap_msg ? trap_msg : "WebAssembly SIMD trap");
            }
            continue;
        }

        switch (ins.op) {
        case 0x00u: /* unreachable */
            TRAP("unreachable");

        case 0x02u: /* block */
        case 0x03u: { /* loop */
            uint32_t np = ins.imm1 & 0xFFFFu;
            uint32_t nr = ins.imm1 >> 16;
            if (!exec_ensure_ctrls(e, fr->ctrl_base + fr->ctrl_sp + 1u)) TRAP("control stack overflow");
            wasm_ctrl_t *c = &e->ctrls[fr->ctrl_base + fr->ctrl_sp++];
            c->kind = (ins.op == 0x02u) ? 1u : 2u;
            c->param_arity = (uint16_t)np;
            c->result_arity = (uint16_t)nr;
            c->stack_base = e->sp - np;
            c->loop_pc = fr->pc;
            c->end_pc = (uint32_t)ins.imm64;
            break;
        }
        case 0x04u: { /* if */
            uint32_t cond = (uint32_t)POP();
            uint32_t np = ins.imm1 & 0xFFFFu;
            uint32_t nr = ins.imm1 >> 16;
            if (cond == 0) {
                if (ins.imm2 == UINT32_MAX) {
                    /* no else: jump right past end */
                    fr->pc = (uint32_t)ins.imm64 + 1u;
                    break;
                }
                if (!exec_ensure_ctrls(e, fr->ctrl_base + fr->ctrl_sp + 1u)) TRAP("control stack overflow");
                wasm_ctrl_t *c = &e->ctrls[fr->ctrl_base + fr->ctrl_sp++];
                c->kind = 3u;
                c->param_arity = (uint16_t)np;
                c->result_arity = (uint16_t)nr;
                c->stack_base = e->sp - np;
                c->loop_pc = 0;
                c->end_pc = (uint32_t)ins.imm64;
                fr->pc = ins.imm2 + 1u;
            } else {
                if (!exec_ensure_ctrls(e, fr->ctrl_base + fr->ctrl_sp + 1u)) TRAP("control stack overflow");
                wasm_ctrl_t *c = &e->ctrls[fr->ctrl_base + fr->ctrl_sp++];
                c->kind = 3u;
                c->param_arity = (uint16_t)np;
                c->result_arity = (uint16_t)nr;
                c->stack_base = e->sp - np;
                c->loop_pc = 0;
                c->end_pc = (uint32_t)ins.imm64;
            }
            break;
        }
        case 0x05u: /* else (fallthrough from then branch) */
            fr->ctrl_sp--;
            fr->pc = ins.imm1 + 1u;
            break;

        case 0x0Bu: { /* end */
            const wasm_ctrl_t c = e->ctrls[fr->ctrl_base + fr->ctrl_sp - 1u];
            if (c.kind == 0u) {
                /* Return from function */
                uint32_t nr = c.result_arity;
                if (nr > 0 && c.stack_base != e->sp - nr) {
                    memmove(e->vals + c.stack_base, e->vals + (e->sp - nr), (size_t)nr * sizeof(wasm_val_t));
                }
                e->sp = c.stack_base + nr;
                e->locals_sp = fr->locals_base;
                e->fp--;
            } else {
                fr->ctrl_sp--;
            }
            break;
        }
        case 0x0Cu: /* br */
            if (fuel >= 3u) fuel -= 3u; else fuel = 0;
            (void)finish_or_branch(e, ins.imm1);
            break;

        case 0x0Du: { /* br_if */
            uint32_t cond = (uint32_t)POP();
            if (cond != 0) {
                if (fuel >= 3u) fuel -= 3u; else fuel = 0;
                (void)finish_or_branch(e, ins.imm1);
            }
            break;
        }
        case 0x0Eu: { /* br_table */
            uint32_t sel = (uint32_t)POP();
            uint32_t lbl = (sel < ins.imm2) ? fn->br_targets[ins.imm1 + sel] : fn->br_targets[ins.imm1 + ins.imm2];
            if (fuel >= 3u) fuel -= 3u; else fuel = 0;
            (void)finish_or_branch(e, lbl);
            break;
        }
        case 0x0Fu: /* return */
            (void)finish_or_branch(e, fr->ctrl_sp - 1u);
            break;

        case 0x10u: { /* call */
            if (fuel >= 3u) fuel -= 3u; else fuel = 0;
            uint32_t fidx = ins.imm1;
            const wasm_type_t *ct = &m->types[mod_func_type_idx(m, fidx)];
            uint32_t np = ct->n_params;
            if (fidx < m->n_func_imports) {
                if (out_info == NULL || info_cap < 2u || (np > 0 && (out_vals == NULL || out_cap < np))) {
                    TRAP("import call buffer too small");
                }
                for (uint32_t i = 0; i < np; i++) out_vals[i] = e->vals[e->sp - np + i].lo;
                e->sp -= np;
                out_info[0] = fidx;
                out_info[1] = np;
                e->paused_state = 1u;
                e->paused_n_results = ct->n_results;
                fuel_io[0] = fuel;
                return WASM_STEP_CALL_IMPORT;
            }
            e->sp -= np;
            int32_t rc = push_wasm_frame_vals(e, fidx - m->n_func_imports, e->vals + e->sp, err_out, err_cap);
            if (rc != WASM_STEP_OK) {
                e->paused_state = 4u;
                fuel_io[0] = fuel;
                return rc;
            }
            break;
        }
        case 0x11u: { /* call_indirect */
            if (fuel >= 3u) fuel -= 3u; else fuel = 0;
            uint32_t tidx = ins.imm1;
            uint32_t tbl_idx = ins.imm2;
            uint32_t elem_idx = (uint32_t)POP();
            const wasm_table_t *tbl = e->inst->tables[tbl_idx];
            if (elem_idx >= tbl->len) TRAP("undefined element");
            uint64_t ref = tbl->elems[elem_idx];
            if (ref == 0) TRAP("uninitialized element");

            uint32_t target_tag = (uint32_t)(ref & 0xFFFFFFFFu);
            uint32_t target_fidx = (uint32_t)((ref >> 32) - 1u);
            const wasm_type_t *expected = &m->types[tidx];
            uint32_t np = expected->n_params;

            if (target_tag == e->inst->tag && target_fidx < mod_total_funcs(m)) {
                const wasm_type_t *actual = &m->types[mod_func_type_idx(m, target_fidx)];
                if (!wasm_types_eq(actual, expected)) TRAP("indirect call type mismatch");
                if (target_fidx < m->n_func_imports) {
                    if (out_info == NULL || info_cap < 2u || (np > 0 && (out_vals == NULL || out_cap < np))) {
                        TRAP("import call buffer too small");
                    }
                    for (uint32_t i = 0; i < np; i++) out_vals[i] = e->vals[e->sp - np + i].lo;
                    e->sp -= np;
                    out_info[0] = target_fidx;
                    out_info[1] = np;
                    e->paused_state = 1u;
                    e->paused_n_results = expected->n_results;
                    fuel_io[0] = fuel;
                    return WASM_STEP_CALL_IMPORT;
                }
                e->sp -= np;
                int32_t rc = push_wasm_frame_vals(e, target_fidx - m->n_func_imports, e->vals + e->sp, err_out, err_cap);
                if (rc != WASM_STEP_OK) {
                    e->paused_state = 4u;
                    fuel_io[0] = fuel;
                    return rc;
                }
            } else {
                /* Cross-instance table call: yield to Blood host */
                if (out_info == NULL || info_cap < 6u || (np > 0 && (out_vals == NULL || out_cap < np))) {
                    TRAP("table call buffer too small");
                }
                for (uint32_t i = 0; i < np; i++) out_vals[i] = e->vals[e->sp - np + i].lo;
                e->sp -= np;
                out_info[0] = tbl_idx;
                out_info[1] = elem_idx;
                out_info[2] = tidx;
                out_info[3] = np;
                out_info[4] = target_tag;
                out_info[5] = target_fidx;
                e->paused_state = 3u;
                e->paused_n_results = expected->n_results;
                fuel_io[0] = fuel;
                return WASM_STEP_CALL_TABLE;
            }
            break;
        }
        case 0x1Au: /* drop */
            e->sp--;
            break;
        case 0x1Bu: { /* select */
            uint32_t c = (uint32_t)POP();
            wasm_val_t v2 = POP_V();
            wasm_val_t v1 = POP_V();
            PUSH_V(c != 0 ? v1 : v2);
            break;
        }
        case 0x20u: /* local.get */
            PUSH_V(e->locals[fr->locals_base + ins.imm1]);
            break;
        case 0x21u: /* local.set */
            e->locals[fr->locals_base + ins.imm1] = POP_V();
            break;
        case 0x22u: /* local.tee */
            e->locals[fr->locals_base + ins.imm1] = e->vals[e->sp - 1u];
            break;
        case 0x23u: /* global.get */
            PUSH_V(e->inst->globals[ins.imm1]->val);
            break;
        case 0x24u: /* global.set */
            e->inst->globals[ins.imm1]->val = POP_V();
            break;
        case 0x25u: { /* table.get */
            uint32_t idx = (uint32_t)POP();
            const wasm_table_t *tbl = e->inst->tables[ins.imm1];
            if (idx >= tbl->len) TRAP("out of bounds table access");
            PUSH(tbl->elems[idx]);
            break;
        }
        case 0x26u: { /* table.set */
            uint64_t val = POP();
            uint32_t idx = (uint32_t)POP();
            wasm_table_t *tbl = e->inst->tables[ins.imm1];
            if (idx >= tbl->len) TRAP("out of bounds table access");
            tbl->elems[idx] = val;
            break;
        }

        /* ---- Linear Memory Loads ---- */
        case 0x28u: { /* i32.load */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint32_t v = 0; memcpy(&v, mem + ea, 4u);
            PUSH((uint64_t)v);
            break;
        }
        case 0x29u: { /* i64.load */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 8u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint64_t v = 0; memcpy(&v, mem + ea, 8u);
            PUSH(v);
            break;
        }
        case 0x2Au: { /* f32.load */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint32_t v = 0; memcpy(&v, mem + ea, 4u);
            PUSH((uint64_t)v);
            break;
        }
        case 0x2Bu: { /* f64.load */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 8u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint64_t v = 0; memcpy(&v, mem + ea, 8u);
            PUSH(v);
            break;
        }
        case 0x2Cu: { /* i32.load8_s */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 1u, mem_len, &ea)) TRAP("memory access out of bounds");
            int8_t v = (int8_t)mem[ea];
            PUSH((uint64_t)(uint32_t)(int32_t)v);
            break;
        }
        case 0x2Du: { /* i32.load8_u */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 1u, mem_len, &ea)) TRAP("memory access out of bounds");
            PUSH((uint64_t)mem[ea]);
            break;
        }
        case 0x2Eu: { /* i32.load16_s */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 2u, mem_len, &ea)) TRAP("memory access out of bounds");
            int16_t v = 0; memcpy(&v, mem + ea, 2u);
            PUSH((uint64_t)(uint32_t)(int32_t)v);
            break;
        }
        case 0x2Fu: { /* i32.load16_u */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 2u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint16_t v = 0; memcpy(&v, mem + ea, 2u);
            PUSH((uint64_t)v);
            break;
        }
        case 0x30u: { /* i64.load8_s */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 1u, mem_len, &ea)) TRAP("memory access out of bounds");
            int8_t v = (int8_t)mem[ea];
            PUSH((uint64_t)(int64_t)v);
            break;
        }
        case 0x31u: { /* i64.load8_u */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 1u, mem_len, &ea)) TRAP("memory access out of bounds");
            PUSH((uint64_t)mem[ea]);
            break;
        }
        case 0x32u: { /* i64.load16_s */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 2u, mem_len, &ea)) TRAP("memory access out of bounds");
            int16_t v = 0; memcpy(&v, mem + ea, 2u);
            PUSH((uint64_t)(int64_t)v);
            break;
        }
        case 0x33u: { /* i64.load16_u */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 2u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint16_t v = 0; memcpy(&v, mem + ea, 2u);
            PUSH((uint64_t)v);
            break;
        }
        case 0x34u: { /* i64.load32_s */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            int32_t v = 0; memcpy(&v, mem + ea, 4u);
            PUSH((uint64_t)(int64_t)v);
            break;
        }
        case 0x35u: { /* i64.load32_u */
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            uint32_t v = 0; memcpy(&v, mem + ea, 4u);
            PUSH((uint64_t)v);
            break;
        }

        /* ---- Linear Memory Stores ---- */
        case 0x36u: /* i32.store */
        case 0x38u: { /* f32.store */
            uint32_t v = (uint32_t)POP();
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            memcpy(mem + ea, &v, 4u);
            break;
        }
        case 0x37u: /* i64.store */
        case 0x39u: { /* f64.store */
            uint64_t v = POP();
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 8u, mem_len, &ea)) TRAP("memory access out of bounds");
            memcpy(mem + ea, &v, 8u);
            break;
        }
        case 0x3Au: /* i32.store8 */
        case 0x3Cu: { /* i64.store8 */
            uint8_t v = (uint8_t)POP();
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 1u, mem_len, &ea)) TRAP("memory access out of bounds");
            mem[ea] = v;
            break;
        }
        case 0x3Bu: /* i32.store16 */
        case 0x3Du: { /* i64.store16 */
            uint16_t v = (uint16_t)POP();
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 2u, mem_len, &ea)) TRAP("memory access out of bounds");
            memcpy(mem + ea, &v, 2u);
            break;
        }
        case 0x3Eu: { /* i64.store32 */
            uint32_t v = (uint32_t)POP();
            uint64_t ea = 0;
            if (!mem_check((uint32_t)POP(), ins.imm1, 4u, mem_len, &ea)) TRAP("memory access out of bounds");
            memcpy(mem + ea, &v, 4u);
            break;
        }
        case 0x3Fu: /* memory.size */
            PUSH((uint64_t)(uint32_t)(mem_len / 65536u));
            break;
        case 0x40u: { /* memory.grow: yield to Blood host so ArrayBuffer detaches & grows */
            uint32_t delta = (uint32_t)POP();
            if (out_info == NULL || info_cap < 1u) TRAP("memory.grow buffer too small");
            out_info[0] = delta;
            e->paused_state = 2u;
            fuel_io[0] = fuel;
            return WASM_STEP_MEM_GROW;
        }

        /* ---- Constants ---- */
        case 0x41u: PUSH((uint64_t)ins.imm1); break;
        case 0x42u: case 0x43u: case 0x44u: PUSH(ins.imm64); break;

        /* ---- i32 Comparisons ---- */
        case 0x45u: { uint32_t a = (uint32_t)POP(); PUSH(a == 0u ? 1u : 0u); break; }
        case 0x46u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a == b ? 1u : 0u); break; }
        case 0x47u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a != b ? 1u : 0u); break; }
        case 0x48u: { int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP(); PUSH(a < b ? 1u : 0u); break; }
        case 0x49u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a < b ? 1u : 0u); break; }
        case 0x4Au: { int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP(); PUSH(a > b ? 1u : 0u); break; }
        case 0x4Bu: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a > b ? 1u : 0u); break; }
        case 0x4Cu: { int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP(); PUSH(a <= b ? 1u : 0u); break; }
        case 0x4Du: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a <= b ? 1u : 0u); break; }
        case 0x4Eu: { int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP(); PUSH(a >= b ? 1u : 0u); break; }
        case 0x4Fu: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH(a >= b ? 1u : 0u); break; }

        /* ---- i64 Comparisons ---- */
        case 0x50u: { uint64_t a = POP(); PUSH(a == 0u ? 1u : 0u); break; }
        case 0x51u: { uint64_t b = POP(), a = POP(); PUSH(a == b ? 1u : 0u); break; }
        case 0x52u: { uint64_t b = POP(), a = POP(); PUSH(a != b ? 1u : 0u); break; }
        case 0x53u: { int64_t b = (int64_t)POP(), a = (int64_t)POP(); PUSH(a < b ? 1u : 0u); break; }
        case 0x54u: { uint64_t b = POP(), a = POP(); PUSH(a < b ? 1u : 0u); break; }
        case 0x55u: { int64_t b = (int64_t)POP(), a = (int64_t)POP(); PUSH(a > b ? 1u : 0u); break; }
        case 0x56u: { uint64_t b = POP(), a = POP(); PUSH(a > b ? 1u : 0u); break; }
        case 0x57u: { int64_t b = (int64_t)POP(), a = (int64_t)POP(); PUSH(a <= b ? 1u : 0u); break; }
        case 0x58u: { uint64_t b = POP(), a = POP(); PUSH(a <= b ? 1u : 0u); break; }
        case 0x59u: { int64_t b = (int64_t)POP(), a = (int64_t)POP(); PUSH(a >= b ? 1u : 0u); break; }
        case 0x5Au: { uint64_t b = POP(), a = POP(); PUSH(a >= b ? 1u : 0u); break; }

        /* ---- f32 Comparisons ---- */
        case 0x5Bu: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a == b ? 1u : 0u); break; }
        case 0x5Cu: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a != b ? 1u : 0u); break; }
        case 0x5Du: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a < b ? 1u : 0u); break; }
        case 0x5Eu: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a > b ? 1u : 0u); break; }
        case 0x5Fu: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a <= b ? 1u : 0u); break; }
        case 0x60u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH(a >= b ? 1u : 0u); break; }

        /* ---- f64 Comparisons ---- */
        case 0x61u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a == b ? 1u : 0u); break; }
        case 0x62u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a != b ? 1u : 0u); break; }
        case 0x63u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a < b ? 1u : 0u); break; }
        case 0x64u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a > b ? 1u : 0u); break; }
        case 0x65u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a <= b ? 1u : 0u); break; }
        case 0x66u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(a >= b ? 1u : 0u); break; }

        /* ---- i32 Arithmetic ---- */
        case 0x67u: PUSH((uint64_t)wasm_clz32((uint32_t)POP())); break;
        case 0x68u: PUSH((uint64_t)wasm_ctz32((uint32_t)POP())); break;
        case 0x69u: PUSH((uint64_t)wasm_popcnt32((uint32_t)POP())); break;
        case 0x6Au: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a + b)); break; }
        case 0x6Bu: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a - b)); break; }
        case 0x6Cu: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a * b)); break; }
        case 0x6Du: {
            int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            if (a == INT32_MIN && b == -1) TRAP("integer overflow");
            PUSH((uint64_t)(uint32_t)(a / b));
            break;
        }
        case 0x6Eu: {
            uint32_t b = (uint32_t)POP(), a = (uint32_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            PUSH((uint64_t)(a / b));
            break;
        }
        case 0x6Fu: {
            int32_t b = (int32_t)(uint32_t)POP(), a = (int32_t)(uint32_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            if (a == INT32_MIN && b == -1) { PUSH(0u); break; }
            PUSH((uint64_t)(uint32_t)(a % b));
            break;
        }
        case 0x70u: {
            uint32_t b = (uint32_t)POP(), a = (uint32_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            PUSH((uint64_t)(a % b));
            break;
        }
        case 0x71u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a & b)); break; }
        case 0x72u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a | b)); break; }
        case 0x73u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a ^ b)); break; }
        case 0x74u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a << (b & 31u))); break; }
        case 0x75u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)wasm_shr_s32(a, b)); break; }
        case 0x76u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)(a >> (b & 31u))); break; }
        case 0x77u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)wasm_rotl32(a, b)); break; }
        case 0x78u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)wasm_rotr32(a, b)); break; }

        /* ---- i64 Arithmetic ---- */
        case 0x79u: PUSH(wasm_clz64(POP())); break;
        case 0x7Au: PUSH(wasm_ctz64(POP())); break;
        case 0x7Bu: PUSH(wasm_popcnt64(POP())); break;
        case 0x7Cu: { uint64_t b = POP(), a = POP(); PUSH(a + b); break; }
        case 0x7Du: { uint64_t b = POP(), a = POP(); PUSH(a - b); break; }
        case 0x7Eu: { uint64_t b = POP(), a = POP(); PUSH(a * b); break; }
        case 0x7Fu: {
            int64_t b = (int64_t)POP(), a = (int64_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            if (a == INT64_MIN && b == -1) TRAP("integer overflow");
            PUSH((uint64_t)(a / b));
            break;
        }
        case 0x80u: {
            uint64_t b = POP(), a = POP();
            if (b == 0) TRAP("integer divide by zero");
            PUSH(a / b);
            break;
        }
        case 0x81u: {
            int64_t b = (int64_t)POP(), a = (int64_t)POP();
            if (b == 0) TRAP("integer divide by zero");
            if (a == INT64_MIN && b == -1) { PUSH(0u); break; }
            PUSH((uint64_t)(a % b));
            break;
        }
        case 0x82u: {
            uint64_t b = POP(), a = POP();
            if (b == 0) TRAP("integer divide by zero");
            PUSH(a % b);
            break;
        }
        case 0x83u: { uint64_t b = POP(), a = POP(); PUSH(a & b); break; }
        case 0x84u: { uint64_t b = POP(), a = POP(); PUSH(a | b); break; }
        case 0x85u: { uint64_t b = POP(), a = POP(); PUSH(a ^ b); break; }
        case 0x86u: { uint64_t b = POP(), a = POP(); PUSH(a << (b & 63u)); break; }
        case 0x87u: { uint64_t b = POP(), a = POP(); PUSH(wasm_shr_s64(a, b)); break; }
        case 0x88u: { uint64_t b = POP(), a = POP(); PUSH(a >> (b & 63u)); break; }
        case 0x89u: { uint64_t b = POP(), a = POP(); PUSH(wasm_rotl64(a, b)); break; }
        case 0x8Au: { uint64_t b = POP(), a = POP(); PUSH(wasm_rotr64(a, b)); break; }

        /* ---- f32 Arithmetic ---- */
        case 0x8Bu: PUSH((uint64_t)((uint32_t)POP() & 0x7FFFFFFFu)); break;
        case 0x8Cu: PUSH((uint64_t)((uint32_t)POP() ^ 0x80000000u)); break;
        case 0x8Du: PUSH((uint64_t)f32_to_bits(ceilf(bits_to_f32((uint32_t)POP())))); break;
        case 0x8Eu: PUSH((uint64_t)f32_to_bits(floorf(bits_to_f32((uint32_t)POP())))); break;
        case 0x8Fu: PUSH((uint64_t)f32_to_bits(truncf(bits_to_f32((uint32_t)POP())))); break;
        case 0x90u: PUSH((uint64_t)f32_to_bits(wasm_f32_nearest(bits_to_f32((uint32_t)POP())))); break;
        case 0x91u: PUSH((uint64_t)f32_to_bits(sqrtf(bits_to_f32((uint32_t)POP())))); break;
        case 0x92u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(a + b)); break; }
        case 0x93u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(a - b)); break; }
        case 0x94u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(a * b)); break; }
        case 0x95u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(a / b)); break; }
        case 0x96u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(wasm_f32_min(a, b))); break; }
        case 0x97u: { float b = bits_to_f32((uint32_t)POP()), a = bits_to_f32((uint32_t)POP()); PUSH((uint64_t)f32_to_bits(wasm_f32_max(a, b))); break; }
        case 0x98u: { uint32_t b = (uint32_t)POP(), a = (uint32_t)POP(); PUSH((uint64_t)((a & 0x7FFFFFFFu) | (b & 0x80000000u))); break; }

        /* ---- f64 Arithmetic ---- */
        case 0x99u: PUSH(POP() & 0x7FFFFFFFFFFFFFFFULL); break;
        case 0x9Au: PUSH(POP() ^ 0x8000000000000000ULL); break;
        case 0x9Bu: PUSH(f64_to_bits(ceil(bits_to_f64(POP())))); break;
        case 0x9Cu: PUSH(f64_to_bits(floor(bits_to_f64(POP())))); break;
        case 0x9Du: PUSH(f64_to_bits(trunc(bits_to_f64(POP())))); break;
        case 0x9Eu: PUSH(f64_to_bits(wasm_f64_nearest(bits_to_f64(POP())))); break;
        case 0x9Fu: PUSH(f64_to_bits(sqrt(bits_to_f64(POP())))); break;
        case 0xA0u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(a + b)); break; }
        case 0xA1u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(a - b)); break; }
        case 0xA2u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(a * b)); break; }
        case 0xA3u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(a / b)); break; }
        case 0xA4u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(wasm_f64_min(a, b))); break; }
        case 0xA5u: { double b = bits_to_f64(POP()), a = bits_to_f64(POP()); PUSH(f64_to_bits(wasm_f64_max(a, b))); break; }
        case 0xA6u: { uint64_t b = POP(), a = POP(); PUSH((a & 0x7FFFFFFFFFFFFFFFULL) | (b & 0x8000000000000000ULL)); break; }

        /* ---- Conversions ---- */
        case 0xA7u: PUSH((uint64_t)(uint32_t)POP()); break; /* i32.wrap_i64 */
        case 0xA8u: { /* i32.trunc_f32_s */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            float t = truncf(x);
            if (t < -2147483648.0f || t >= 2147483648.0f) TRAP("integer overflow");
            PUSH((uint64_t)(uint32_t)(int32_t)t);
            break;
        }
        case 0xA9u: { /* i32.trunc_f32_u */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            float t = truncf(x);
            if (t < 0.0f || t >= 4294967296.0f) TRAP("integer overflow");
            PUSH((uint64_t)(uint32_t)t);
            break;
        }
        case 0xAAu: { /* i32.trunc_f64_s */
            double x = bits_to_f64(POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            double t = trunc(x);
            if (t < -2147483648.0 || t >= 2147483648.0) TRAP("integer overflow");
            PUSH((uint64_t)(uint32_t)(int32_t)t);
            break;
        }
        case 0xABu: { /* i32.trunc_f64_u */
            double x = bits_to_f64(POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            double t = trunc(x);
            if (t < 0.0 || t >= 4294967296.0) TRAP("integer overflow");
            PUSH((uint64_t)(uint32_t)t);
            break;
        }
        case 0xACu: PUSH((uint64_t)(int64_t)(int32_t)(uint32_t)POP()); break; /* i64.extend_i32_s */
        case 0xADu: PUSH((uint64_t)(uint32_t)POP()); break;                   /* i64.extend_i32_u */
        case 0xAEu: { /* i64.trunc_f32_s */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            float t = truncf(x);
            if (t < -9223372036854775808.0f || t >= 9223372036854775808.0f) TRAP("integer overflow");
            PUSH((uint64_t)(int64_t)t);
            break;
        }
        case 0xAFu: { /* i64.trunc_f32_u */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            float t = truncf(x);
            if (t < 0.0f || t >= 18446744073709551616.0f) TRAP("integer overflow");
            PUSH((uint64_t)t);
            break;
        }
        case 0xB0u: { /* i64.trunc_f64_s */
            double x = bits_to_f64(POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            double t = trunc(x);
            if (t < -9223372036854775808.0 || t >= 9223372036854775808.0) TRAP("integer overflow");
            PUSH((uint64_t)(int64_t)t);
            break;
        }
        case 0xB1u: { /* i64.trunc_f64_u */
            double x = bits_to_f64(POP());
            if (isnan(x)) TRAP("invalid conversion to integer");
            double t = trunc(x);
            if (t < 0.0 || t >= 18446744073709551616.0) TRAP("integer overflow");
            PUSH((uint64_t)t);
            break;
        }
        case 0xB2u: PUSH((uint64_t)f32_to_bits((float)(int32_t)(uint32_t)POP())); break;
        case 0xB3u: PUSH((uint64_t)f32_to_bits((float)(uint32_t)POP())); break;
        case 0xB4u: PUSH((uint64_t)f32_to_bits((float)(int64_t)POP())); break;
        case 0xB5u: PUSH((uint64_t)f32_to_bits((float)POP())); break;
        case 0xB6u: PUSH((uint64_t)f32_to_bits((float)bits_to_f64(POP()))); break;
        case 0xB7u: PUSH(f64_to_bits((double)(int32_t)(uint32_t)POP())); break;
        case 0xB8u: PUSH(f64_to_bits((double)(uint32_t)POP())); break;
        case 0xB9u: PUSH(f64_to_bits((double)(int64_t)POP())); break;
        case 0xBAu: PUSH(f64_to_bits((double)POP())); break;
        case 0xBBu: PUSH(f64_to_bits((double)bits_to_f32((uint32_t)POP()))); break;
        case 0xBCu: PUSH((uint64_t)(uint32_t)POP()); break; /* i32.reinterpret_f32 */
        case 0xBDu: break;                                  /* i64.reinterpret_f64 (no-op on u64 bits) */
        case 0xBEu: PUSH((uint64_t)(uint32_t)POP()); break; /* f32.reinterpret_i32 */
        case 0xBFu: break;                                  /* f64.reinterpret_i64 */

        /* ---- Sign-Extension Ops (0xC0..0xC4) ---- */
        case 0xC0u: PUSH((uint64_t)(uint32_t)(int32_t)(int8_t)(uint8_t)POP()); break;
        case 0xC1u: PUSH((uint64_t)(uint32_t)(int32_t)(int16_t)(uint16_t)POP()); break;
        case 0xC2u: PUSH((uint64_t)(int64_t)(int8_t)(uint8_t)POP()); break;
        case 0xC3u: PUSH((uint64_t)(int64_t)(int16_t)(uint16_t)POP()); break;
        case 0xC4u: PUSH((uint64_t)(int64_t)(int32_t)(uint32_t)POP()); break;

        /* ---- Reference Ops ---- */
        case 0xD0u: PUSH(0u); break; /* ref.null */
        case 0xD1u: PUSH(POP() == 0u ? 1u : 0u); break; /* ref.is_null */
        case 0xD2u: PUSH(pack_funcref(e->inst->tag, ins.imm1)); break; /* ref.func */

        /* ---- 0xFC: Saturating Trunc (0..7) & Bulk Memory / Table (8..17) ---- */
        case OP_FC_BASE + 0u: { /* i32.trunc_sat_f32_s */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) { PUSH(0u); break; }
            float t = truncf(x);
            if (t <= -2147483648.0f) PUSH((uint64_t)(uint32_t)INT32_MIN);
            else if (t >= 2147483648.0f) PUSH((uint64_t)(uint32_t)INT32_MAX);
            else PUSH((uint64_t)(uint32_t)(int32_t)t);
            break;
        }
        case OP_FC_BASE + 1u: { /* i32.trunc_sat_f32_u */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) { PUSH(0u); break; }
            float t = truncf(x);
            if (t <= 0.0f) PUSH(0u);
            else if (t >= 4294967296.0f) PUSH((uint64_t)UINT32_MAX);
            else PUSH((uint64_t)(uint32_t)t);
            break;
        }
        case OP_FC_BASE + 2u: { /* i32.trunc_sat_f64_s */
            double x = bits_to_f64(POP());
            if (isnan(x)) { PUSH(0u); break; }
            double t = trunc(x);
            if (t <= -2147483648.0) PUSH((uint64_t)(uint32_t)INT32_MIN);
            else if (t >= 2147483648.0) PUSH((uint64_t)(uint32_t)INT32_MAX);
            else PUSH((uint64_t)(uint32_t)(int32_t)t);
            break;
        }
        case OP_FC_BASE + 3u: { /* i32.trunc_sat_f64_u */
            double x = bits_to_f64(POP());
            if (isnan(x)) { PUSH(0u); break; }
            double t = trunc(x);
            if (t <= 0.0) PUSH(0u);
            else if (t >= 4294967296.0) PUSH((uint64_t)UINT32_MAX);
            else PUSH((uint64_t)(uint32_t)t);
            break;
        }
        case OP_FC_BASE + 4u: { /* i64.trunc_sat_f32_s */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) { PUSH(0u); break; }
            float t = truncf(x);
            if (t <= -9223372036854775808.0f) PUSH((uint64_t)INT64_MIN);
            else if (t >= 9223372036854775808.0f) PUSH((uint64_t)INT64_MAX);
            else PUSH((uint64_t)(int64_t)t);
            break;
        }
        case OP_FC_BASE + 5u: { /* i64.trunc_sat_f32_u */
            float x = bits_to_f32((uint32_t)POP());
            if (isnan(x)) { PUSH(0u); break; }
            float t = truncf(x);
            if (t <= 0.0f) PUSH(0u);
            else if (t >= 18446744073709551616.0f) PUSH(UINT64_MAX);
            else PUSH((uint64_t)t);
            break;
        }
        case OP_FC_BASE + 6u: { /* i64.trunc_sat_f64_s */
            double x = bits_to_f64(POP());
            if (isnan(x)) { PUSH(0u); break; }
            double t = trunc(x);
            if (t <= -9223372036854775808.0) PUSH((uint64_t)INT64_MIN);
            else if (t >= 9223372036854775808.0) PUSH((uint64_t)INT64_MAX);
            else PUSH((uint64_t)(int64_t)t);
            break;
        }
        case OP_FC_BASE + 7u: { /* i64.trunc_sat_f64_u */
            double x = bits_to_f64(POP());
            if (isnan(x)) { PUSH(0u); break; }
            double t = trunc(x);
            if (t <= 0.0) PUSH(0u);
            else if (t >= 18446744073709551616.0) PUSH(UINT64_MAX);
            else PUSH((uint64_t)t);
            break;
        }
        case OP_FC_BASE + 8u: { /* memory.init */
            uint32_t n = (uint32_t)POP();
            uint32_t s = (uint32_t)POP();
            uint32_t d = (uint32_t)POP();
            uint32_t slen = e->inst->data_dropped[ins.imm1] ? 0u : m->datas[ins.imm1].len;
            if ((uint64_t)d > (uint64_t)mem_len || (uint64_t)n > (uint64_t)mem_len - (uint64_t)d ||
                (uint64_t)s > (uint64_t)slen || (uint64_t)n > (uint64_t)slen - (uint64_t)s) {
                TRAP("memory access out of bounds");
            }
            uint64_t cost = (n >> 6);
            fuel = (fuel > cost) ? (fuel - cost) : 0;
            if (n > 0) memcpy(mem + d, m->datas[ins.imm1].bytes + s, n);
            break;
        }
        case OP_FC_BASE + 9u: /* data.drop */
            e->inst->data_dropped[ins.imm1] = 1u;
            break;
        case OP_FC_BASE + 10u: { /* memory.copy */
            uint32_t n = (uint32_t)POP();
            uint32_t s = (uint32_t)POP();
            uint32_t d = (uint32_t)POP();
            if ((uint64_t)d > (uint64_t)mem_len || (uint64_t)n > (uint64_t)mem_len - (uint64_t)d ||
                (uint64_t)s > (uint64_t)mem_len || (uint64_t)n > (uint64_t)mem_len - (uint64_t)s) {
                TRAP("memory access out of bounds");
            }
            uint64_t cost = (n >> 6);
            fuel = (fuel > cost) ? (fuel - cost) : 0;
            if (n > 0) memmove(mem + d, mem + s, n);
            break;
        }
        case OP_FC_BASE + 11u: { /* memory.fill */
            uint32_t n = (uint32_t)POP();
            uint8_t val = (uint8_t)POP();
            uint32_t d = (uint32_t)POP();
            if ((uint64_t)d > (uint64_t)mem_len || (uint64_t)n > (uint64_t)mem_len - (uint64_t)d) {
                TRAP("memory access out of bounds");
            }
            uint64_t cost = (n >> 6);
            fuel = (fuel > cost) ? (fuel - cost) : 0;
            if (n > 0) memset(mem + d, val, n);
            break;
        }
        case OP_FC_BASE + 12u: { /* table.init */
            uint32_t n = (uint32_t)POP();
            uint32_t s = (uint32_t)POP();
            uint32_t d = (uint32_t)POP();
            wasm_table_t *tbl = e->inst->tables[ins.imm2];
            uint32_t slen = e->inst->elem_dropped[ins.imm1] ? 0u : m->elems[ins.imm1].n_elems;
            if ((uint64_t)d > (uint64_t)tbl->len || (uint64_t)n > (uint64_t)tbl->len - (uint64_t)d ||
                (uint64_t)s > (uint64_t)slen || (uint64_t)n > (uint64_t)slen - (uint64_t)s) {
                TRAP("out of bounds table access");
            }
            for (uint32_t k = 0; k < n; k++) {
                tbl->elems[d + k] = eval_constexpr(e->inst, &m->elems[ins.imm1].elems[s + k]);
            }
            break;
        }
        case OP_FC_BASE + 13u: /* elem.drop */
            e->inst->elem_dropped[ins.imm1] = 1u;
            break;
        case OP_FC_BASE + 14u: { /* table.copy */
            uint32_t n = (uint32_t)POP();
            uint32_t s = (uint32_t)POP();
            uint32_t d = (uint32_t)POP();
            wasm_table_t *dt = e->inst->tables[ins.imm1];
            wasm_table_t *st = e->inst->tables[ins.imm2];
            if ((uint64_t)d > (uint64_t)dt->len || (uint64_t)n > (uint64_t)dt->len - (uint64_t)d ||
                (uint64_t)s > (uint64_t)st->len || (uint64_t)n > (uint64_t)st->len - (uint64_t)s) {
                TRAP("out of bounds table access");
            }
            if (n > 0) memmove(dt->elems + d, st->elems + s, (size_t)n * sizeof(uint64_t));
            break;
        }
        case OP_FC_BASE + 15u: { /* table.grow */
            uint32_t delta = (uint32_t)POP();
            uint64_t init = POP();
            int32_t old_len = mw_wasm_table_grow((uint64_t)(uintptr_t)e->inst->tables[ins.imm1], delta, init);
            PUSH((uint64_t)(uint32_t)old_len);
            break;
        }
        case OP_FC_BASE + 16u: /* table.size */
            PUSH((uint64_t)e->inst->tables[ins.imm1]->len);
            break;
        case OP_FC_BASE + 17u: { /* table.fill */
            uint32_t n = (uint32_t)POP();
            uint64_t val = POP();
            uint32_t i = (uint32_t)POP();
            wasm_table_t *tbl = e->inst->tables[ins.imm1];
            if ((uint64_t)i > (uint64_t)tbl->len || (uint64_t)n > (uint64_t)tbl->len - (uint64_t)i) {
                TRAP("out of bounds table access");
            }
            for (uint32_t k = 0; k < n; k++) tbl->elems[i + k] = val;
            break;
        }
        default:
            TRAP("unsupported opcode");
        }
    }

#undef TRAP
#undef PUSH
#undef PUSH_V
#undef POP
#undef POP_V

    e->paused_state = 4u;
    fuel_io[0] = fuel;
    uint32_t nr = e->root_n_results;
    if (out_info != NULL && info_cap >= 1u) out_info[0] = nr;
    if (nr > 0 && out_vals != NULL && out_cap >= nr) {
        for (uint32_t i = 0; i < nr; i++) out_vals[i] = e->vals[i].lo;
    }
    return WASM_STEP_OK;
}
