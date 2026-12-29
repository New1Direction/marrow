# WebAssembly Runtime & Compatibility Report

Marrow includes an optional, resource-limited, pure ISO C11 + Blood WebAssembly runtime
(`native/wasm.c`, `js/wasm.blood`) with **zero idle memory overhead** when unused and a hard
operator opt-out (`--no-wasm` / `MARROW_NO_WASM=1` / `Limits.wasm_enabled = false`).

---

## 1. Real-World WebAssembly Compatibility Analysis

Modern web applications and AI-agent tooling rely on WebAssembly primarily for:

1. **Client-side parsers, tokenizers, and formatters** (`wasm-bindgen` Rust crates, tree-sitter,
   tiktoken/BPE tokenizers, markdown/YAML/JSON-schema helpers, regex/unicode engines).
2. **Compression, hashing, and deterministic crypto helpers** (brotli/zstd/zlib, xxHash/BLAKE3,
   argon2/scrypt, client-side checksums).
3. **Embedded data & layout helpers** (SQLite-lite, Yoga/Taffy layout, QR/barcode generators,
   small Emscripten/AssemblyScript/Go-Wasm widgets).
4. **Heavy media, ML inference, and multi-threaded compute** (FFmpeg/AV1/WebP SIMD codecs,
   ONNX/Transformers.js SIMD + `SharedArrayBuffer` workers, Flutter/Kotlin WasmGC apps).

Categories 1–3 overwhelmingly target **WebAssembly 1.0 MVP** plus the universally adopted
"WebAssembly 2.0 baseline" extensions (**sign-extension**, **non-trapping saturating float-to-int
conversions**, **bulk memory**, **multi-value**, and **table reference ops**), loaded via
`WebAssembly.instantiateStreaming(fetch(...))` with shared `Uint8Array` / `TextDecoder` views
over `WebAssembly.Memory.prototype.buffer`. Many libraries in category 4 probe feature support
at startup via `WebAssembly.validate(...)` and fall back cleanly to scalar Wasm or JavaScript.

### JavaScript API Surface

| API | Status | Notes |
|---|---|---|
| `WebAssembly.validate(bytes)` | Supported | Full decode + section + stack-type validation; never throws on malformed binaries (`TypeError` only on non-BufferSource) |
| `WebAssembly.compile(bytes)` | Supported | Returns `Promise<WebAssembly.Module>`; rejects with `WebAssembly.CompileError` |
| `WebAssembly.compileStreaming(source)` | Supported | Accepts `Response` or `Promise<Response>`; enforces `response.ok`, non-opaque, unused body, and `application/wasm` MIME type |
| `WebAssembly.instantiate(src, imports)` | Supported | Both `BufferSource` (`{ module, instance }`) and `WebAssembly.Module` (`instance`) overloads |
| `WebAssembly.instantiateStreaming(src, imports)` | Supported | Works end-to-end with `fetch()` `Response`; returns `Promise<{ module, instance }>` |
| `new WebAssembly.Module(bytes)` | Supported | Synchronous validation + compilation; supports `structuredClone()` via native refcount retain |
| `WebAssembly.Module.imports(mod)` | Supported | Returns `[{ module, name, kind }]` |
| `WebAssembly.Module.exports(mod)` | Supported | Returns `[{ name, kind }]` |
| `WebAssembly.Module.customSections(mod, name)` | Supported | Returns array of fresh `ArrayBuffer` copies for matching custom sections |
| `new WebAssembly.Instance(mod, imports)` | Supported | Validates all import kinds/signatures/limits (`LinkError`), initializes tables/data, runs `start` section |
| `instance.exports` | Supported | Frozen exports namespace (`function`, `memory`, `table`, `global`) |
| `new WebAssembly.Memory({ initial, maximum })` | Supported | Backed by a real Marrow `ArrayBuffer` (`buffer` getter + `grow(delta)`); detaches prior `ArrayBuffer` & views on grow per spec; rejects `shared: true` with `TypeError` |
| `new WebAssembly.Table({ element, initial, maximum })` | Supported | Supports `funcref` / `anyfunc` and `externref`; `.length`, `.get()`, `.set()`, `.grow()` |
| `new WebAssembly.Global({ value, mutable }, init)` | Supported | `i32`, `i64` (`BigInt`), `f32`, `f64`, `funcref`, `externref`; `.value` getter/setter (immutable throws `TypeError`), `.valueOf()` |
| `CompileError` / `LinkError` / `RuntimeError` | Supported | Real `Error` subclasses with proper prototype chains and stack traces |

### Bytecode & Specification Features

| Feature / Proposal | Status | Details |
|---|---|---|
| Core MVP 1.0 numeric (`i32`, `i64`, `f32`, `f64`) | Supported | All arithmetic, bitwise, comparison, conversion, reinterpret, `clz`/`ctz`/`popcnt`, `rotl`/`rotr`, IEEE-754 `min`/`max`/`nearest`/`sqrt`/`copysign`; `i64` maps to JS `BigInt` |
| Control flow | Supported | `unreachable`, `nop`, `block`, `loop`, `if`/`else`/`end`, `br`, `br_if`, `br_table`, `return`, `call`, `call_indirect`, `drop`, `select` (untyped + typed `0x1C`) |
| Linear memory | Supported | All 8/16/32/64-bit signed/unsigned loads & stores, `memory.size`, `memory.grow`; 64-bit overflow-safe bounds checks |
| Sections | Supported | Custom (`0`), Type (`1`), Import (`2`), Function (`3`), Table (`4`), Memory (`5`), Global (`6`), Export (`7`), Start (`8`), Element (`9`), Code (`10`), Data (`11`), DataCount (`12` ordered before `10`) |
| Sign-extension (`0xC0..0xC4`) | Supported | `i32.extend8_s`, `i32.extend16_s`, `i64.extend8_s`, `i64.extend16_s`, `i64.extend32_s` |
| Non-trapping saturating trunc (`0xFC 0..7`) | Supported | `i32`/`i64` `trunc_sat_f32`/`f64` `_s`/`_u` (clamps ±∞ and NaN -> 0) |
| Bulk memory (`0xFC 8..11`) | Supported | `memory.init`, `data.drop`, `memory.copy` (`memmove` overlap-safe), `memory.fill` |
| Multi-value | Supported | Multi-value block/loop/if signatures and multi-value function returns (returned to JS as an Array) |
| Reference types & table bulk ops | Supported | `ref.null`, `ref.is_null`, `ref.func`, `table.get`/`set`, `table.init`, `elem.drop`, `table.copy`, `table.grow`, `table.size`, `table.fill`, passive/declarative element segments |
| Fixed-width 128-bit SIMD (`v128`, `0xFD`) | Supported | Full Wasm 2.0 Fixed-Width SIMD128 (all 236 `0xFD` opcodes): `v128` type (`0x7B`) in params/results/locals/globals/stack/select, `v128.const`, `v128.load`/`store` (plus `8x8`/`16x4`/`32x2` extend, splat, zero, and lane loads/stores with 64-bit overflow-safe bounds checks), `i8x16.shuffle`/`swizzle`, splats, extract/replace lanes, bitwise ops (`not`/`and`/`andnot`/`or`/`xor`/`bitselect`/`any_true`), `i8x16`/`i16x8`/`i32x4`/`i64x2` arithmetic/saturating/comparisons/shifts/min/max/abs/neg/narrow/extend/extmul/extadd_pairwise/dot/q15mulr, `f32x4`/`f64x2` arithmetic/comparisons/sqrt/min/max/pmin/pmax/ceil/floor/trunc/nearest/trunc_sat/convert/promote/demote; JS boundary enforces spec `TypeError` for `v128` exports/imports/globals |

### Remaining Compatibility Gaps

The following post-MVP proposals and capabilities are intentionally out of scope for Marrow's
lightweight Tier-2 interpreter and are cleanly rejected at validation/compile time (`CompileError`
or `TypeError`, never a crash or UB):

1. **Relaxed SIMD (`0xFD 0x100..`)**: Fixed-width 128-bit SIMD128 is fully supported, while Relaxed SIMD is not yet supported (`CompileError`).
2. **WasmGC (`struct`/`array`/`i31`, `0xFB`) & Typed Function References**: Not supported.
   - *Impact*: Dart/Flutter WasmGC and Kotlin/Wasm applications.
3. **Threads & Atomics (`SharedArrayBuffer`, `0xFE`, `shared: true` Memory)**: Not supported.
   - *Impact*: Emscripten pthreads and `wasm-bindgen-rayon`. Calling
     `new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true })` throws a descriptive
     `TypeError`.
4. **Native Exception Handling (`try`/`catch`/`throw`, `try_table`)**: Not supported.
   - *Impact*: C++/Rust modules compiled with `-fwasm-exceptions` instead of JS-trampoline EH.
5. **Tail Calls (`return_call`, `return_call_indirect`)**, **Memory64**, **Multi-Memory (>1 memory
   per module)**, and **WASI / Component Model**: Not supported (`CompileError`).
6. **Interpreter vs. JIT Throughput**: Marrow executes pre-decoded flat bytecode in an ISO C11
   switch interpreter rather than emitting native machine code. There are no writable/executable
   (W^X) JIT pages and almost zero compilation latency (~1 ms), and scalar compute runs faster than
   Marrow's JS bytecode VM (`fib(24)`: **4 ms** in Wasm vs **6 ms** in JS). However, long-running
   CPU-heavy kernels (video decoding, 3D physics, local LLM inference) will be roughly 5–20× slower
   than JIT engines (V8 TurboFan / Wasmtime Cranelift).

---

## 2. Architecture

### Zero-Idle-Overhead Lazy Installation & Opt-Out

- On VM boot (`Vm.setup()`), Marrow installs only a single lazy getter/setter accessor property
  `WebAssembly` on `globalThis` (which is snapshotted once in `BootSnap`).
- No `WebAssembly` namespace object, constructors, prototypes, error subclasses, or C11 heap
  allocations exist until a script actually reads `globalThis.WebAssembly`.
- Operators can completely disable WebAssembly at runtime via:
  - CLI flag: `marrowd --no-wasm`
  - Environment variable: `MARROW_NO_WASM=1`
  - Per-tab `Limits { wasm_enabled: false }`
  When disabled, `globalThis.WebAssembly` is deleted (`typeof WebAssembly === "undefined"`,
  `'WebAssembly' in globalThis === false`).

### Pure ISO C11 Core (`native/wasm.c`, `native/shim.h`)

- Compiles cleanly with zero external dependencies under
  `gcc -std=c11 -Wall -Wextra -Werror -pedantic -O2` (links only `libm`).
- **Two-stage pipeline**:
  1. Single-pass binary validator + decoder + control-flow flattener (`mw_wasm_compile`) verifies
     magic/version, canonical LEB128 bounds, valid UTF-8 names, section ordering (including
     DataCount `12` before Code `10`), and full polymorphic value-stack type checking for every
     instruction, resolving all branch targets into a compact pre-decoded instruction array.
  2. Pause/resume bytecode interpreter (`mw_wasm_exec_begin` / `mw_wasm_exec_step` /
     `mw_wasm_exec_free`) runs with zero C callbacks into Blood. Whenever Wasm invokes an imported
     JS function, an indirect cross-instance function, or `memory.grow`, the interpreter pauses with
     an explicit return code (`MW_WASM_STEP_CALL_IMPORT`, `MW_WASM_STEP_CALL_TABLE`,
     `MW_WASM_STEP_MEM_GROW`), lets the Blood VM execute the JS call or resize the `ArrayBuffer`,
     and resumes cleanly — supporting arbitrary JS ↔ Wasm re-entrancy and JS exception propagation.

### True Shared Linear Memory

- `WebAssembly.Memory` directly owns a Marrow `Cls.ArrayBuffer` (`Heap.buffers.items[bd].bytes`).
- JS `Uint8Array`, `Int32Array`, `DataView`, `TextEncoder`, and `TextDecoder` operate on the exact
  same backing `Vec<u8>` passed by mutable slice into `mw_wasm_exec_step` — zero copies on load,
  store, or JS/Wasm boundary crossing.
- On `memory.grow()` (from JS or Wasm), Marrow moves the backing `Vec<u8>` into a newly allocated
  `ArrayBuffer` (extending with zero bytes, accounted against `vm.h.bytes` / `vm.h.cap`) and sets
  `detached = true` on the previous `ArrayBuffer`. All prior `TypedArray` / `DataView` views
  immediately observe `byteLength === 0`, `length === 0`, and `undefined` reads per spec.

### Deterministic GC & Teardown Cleanup

- Native C11 modules, shared globals, and shared tables are reference-counted (`_Atomic int`).
- When Marrow's mark-and-sweep GC frees a `Cls.WasmModule`, `Cls.WasmInstance`, `Cls.WasmTable`,
  or `Cls.WasmGlobal` wrapper, it appends `(kind, pool_id)` to `Heap.dead_wasm`, which
  `Vm.collect()` immediately drains via `Host.wasm_sweep()` to release the native C11 objects.
- `Tab.close()`, `Tab.commit()`, and `Tab.boot()` call `Vm.close_wasm()` to deterministically
  release all remaining native handles on navigation or eviction.
- Verified with atomic live-object tracking (`mw_wasm_live_objects() == 0` after GC & close).

---

## 3. Resource Limits & Safety Invariants

Every untrusted Wasm binary and runtime operation is bounded so malicious or buggy modules can
never cause undefined behavior, out-of-bounds memory access, OOM crashes, or daemon stalls:

| Resource / Invariant | Hard Limit | Behavior When Exceeded |
|---|---|---|
| Module binary size | `16 MiB` (`16,777,216 B`) | `WebAssembly.CompileError` |
| Functions / Types / Globals / Exports / Imports | `16,384` / `4,096` / `4,096` / `16,384` / `16,384` | `WebAssembly.CompileError` |
| Locals per function | `4,096` | `WebAssembly.CompileError` |
| Value stack depth | `65,536` slots | `WebAssembly.RuntimeError` |
| Call stack depth (including JS ↔ Wasm re-entrancy) | `512` frames | `RangeError` ("Maximum call stack size exceeded") |
| Linear memory cap | `min(256 pages [16 MiB], vm.h.cap / 64 KiB)` | `RangeError` on `new Memory` / `Memory.grow`; `-1` on Wasm `memory.grow` |
| Table element cap | `65,536` elements | `RangeError` on `new Table` / `Table.grow`; `-1` on Wasm `table.grow` |
| Load / store / bulk bounds checks | 64-bit arithmetic `(uint64_t)addr + (uint64_t)offset + width <= mem_len` | `WebAssembly.RuntimeError` ("memory access out of bounds") |
| Division by zero / `INT_MIN / -1` / NaN-to-int trunc | Checked before every op (zero C UB) | `WebAssembly.RuntimeError` |
| Instruction fuel (infinite loops) | Wired directly to `vm.fuel` (decremented per Wasm instruction) | Clean fatal page script halt (`"Script exceeded its instruction budget"`); DOM snapshot, daemon, and sibling profiles stay alive and responsive |
| Executable JIT pages | None (pure interpreter) | Zero W^X / code-injection surface |

---

## 4. Measured Overhead & Verification Results

Measured on Linux ARM64 (Colima VM):

### Binary & Idle Footprint

| Metric | Measured Value |
|---|---|
| `native/wasm.c` compiled object (`gcc -std=c11 -Wall -Wextra -Werror -pedantic -O2`) | `83,867 B` text (`81.9 KiB`), `0 B` data, `8 B` bss, **0 warnings** |
| C11 Wasm heap allocations on idle VM / non-Wasm pages | **`0 bytes`** (`mw_wasm_live_objects() == 0`) |
| `marrowd` idle RSS / PSS (0 tabs): lazy Wasm vs `--no-wasm` | `13,188 KiB` / `11,093 KiB` vs `13,192 KiB` / `11,097 KiB` (**0 KiB overhead**) |
| `marrowd` 20 scripted tabs RSS / PSS: lazy Wasm vs `--no-wasm` | `44,072 KiB` / `41,798 KiB` vs `44,076 KiB` / `41,802 KiB` (**0 KiB overhead**) |
| `build/boot` VM snapshot clone time | `new_vm: 68 us`, `snap_clone: 218 us` |
| `fib(24)` (150,049 recursive calls) in Wasm interpreter vs Marrow JS VM | Compile + instantiate: `~1 ms`; Wasm run: `4 ms` vs JS run: `6 ms` |

### Full Test & Benchmark Suite

| Gate / Suite | Result |
|---|---|
| `blood test` (all workspace unit tests) | **96/96 passed** (92 existing + 4 new Wasm JS/DOM suites, incl. `mw_wasm_live_objects() == 0` leak checks) |
| `tools/wasm_gate.sh` (end-to-end HTTP `marrowd` + `marrow`) | **56/56 passed** (`idle_rss_mb: 13.49`, 300-module GC churn `gc_rss_delta_mb: 2.37`, `--no-wasm` & `MARROW_NO_WASM=1` verified, fuel abort keeps daemon & sibling profiles alive) |
| `tools/webapi_gate.sh` | **13/13 passed** |
| `tools/dom_gate.sh` | **42/42 passed** |
| `tools/esm_gate.sh` | **11/11 passed** |
| `tools/control_gate.sh` | **75/75 passed** |
| `tools/cdp_gate.sh` | **80/80 passed** |
| `tools/scale_gate.sh` (10,000 profiles, 64 live tabs, 500 Tier-1) | **`pass: true`**, `peak_rss_mb: 256.0` (`< 260 MB`), `idle_rss_mb: 18.3`, `leaked_kb: -5362`, `error_count: 0`, `swap_us p50: 167` |
| `tools/t262_core.sh` (ECMAScript Test262 tested core subset; `3,665` unsupported skipped) | **32,867 / 34,250 = 95.96%** (zero regressions vs 95.96% baseline) |
| 50-agent React benchmark (`duel.mjs`, `CLIENTS=50 ROUNDS=4`) | **2,200/2,200 verified**, React PSS **222.7–225.5 MiB** (`< 250 MiB`), `module` PASS, `box` PASS |
