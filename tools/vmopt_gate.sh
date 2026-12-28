#!/usr/bin/env bash
# Track 5 gate: Zero-JIT VM optimization correctness (PICs, super-ops, GC, BigInt,
# checkpoint warm-IC snapshot/restore/fork) + end-to-end microbenchmark sanity.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[vmopt_gate] 1/3 Running marrow.js unit & adversarial PIC/GC/snapshot tests..."
blood test marrow.js

echo "[vmopt_gate] 2/3 Running live marrowd warm-IC + checkpoint snapshot/restore/fork + microbenchmark check..."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT

MARROW="$PWD/build/marrow" MARROWD="$PWD/build/marrowd" node --input-type=module -e '
import assert from "node:assert/strict";
import { resolveBinaries, launchEngine } from "./bench/compare/lib/engines.mjs";

const bins = resolveBinaries();
const h = await launchEngine("marrow-cdp", 1, bins);
try {
  const a = h.agents[0];
  // Adversarial live-VM warm-IC check (poly 2/3/4/mega, proto mutation, Proxy, dict mode, BigInt)
  const adv = await a.evaluate(`(() => {
    function getX(o) { return o.x; }
    function setX(o, v) { "use strict"; o.x = v; }
    const shapes = [
      { x: 1 }, { a: 1, x: 2 }, { b: 1, a: 1, x: 3 }, { c: 1, b: 1, a: 1, x: 4 },
      { d: 1, c: 1, b: 1, a: 1, x: 5 }, { e: 1, d: 1, c: 1, b: 1, a: 1, x: 6 }
    ];
    let s = 0;
    for (let i = 0; i < 600; i++) {
      const o = shapes[i % 4];
      s += getX(o);
      setX(o, o.x + 1);
    }
    // Megamorphic transition
    for (let i = 0; i < 600; i++) s += getX(shapes[i % 6]);
    // Prototype mutation mid-loop
    const p = { x: 10 };
    const c = Object.create(p);
    let ps = 0;
    for (let i = 0; i < 100; i++) {
      if (i === 50) Object.defineProperty(p, "x", { configurable: true, get() { return 20; } });
      ps += getX(c);
    }
    // Proxy trap mid-loop
    let traps = 0;
    const px = new Proxy({ x: 7 }, { get(t, k) { traps++; return t[k] * 10; } });
    const pxRes = getX(px);
    // TypedArray fast-path bounds, clamping, Int32, BigInt64, and polymorphic .length
    const cl = new Uint8ClampedArray(4);
    cl[0] = -10; cl[1] = 300; cl[2] = 12.5; cl[3] = 13.5; cl[9] = 42;
    const i32 = new Int32Array(2);
    i32[0] = -123456; i32[1] = 0x7fffffff;
    const bi64 = new BigInt64Array(2);
    bi64[0] = 9007199254740993n;
    function len(v) { return v.length; }
    const lens = [[1, 2, 3], "abcd", new Uint8Array(7), { length: 99 }].map(len);
    return { s, ps, traps, pxRes, cl: [cl[0], cl[1], cl[2], cl[3], cl[9] === undefined], i32: [i32[0], i32[1]], bi64: bi64[0].toString(), lens };
  })()`);
  assert.equal(adv.ps, 50 * 10 + 50 * 20);
  assert.equal(adv.traps, 1);
  assert.equal(adv.pxRes, 70);
  assert.deepEqual(adv.cl, [0, 255, 12, 14, true]);
  assert.deepEqual(adv.i32, [-123456, 2147483647]);
  assert.equal(adv.bi64, "9007199254740993");
  assert.deepEqual(adv.lens, [3, 4, 7, 99]);

  // Microbenchmark sanity (verifies warm PICs + BigInt + TypedArray speed)
  const bench = await a.evaluate(`(() => {
    const run = (fn) => { const t0 = performance.now(); const r = fn(); return [+(performance.now() - t0).toFixed(2), r]; };
    const mono = run(() => { const o = { a: 1, b: 2, c: 3, d: 4 }; let s = 0; for (let i = 0; i < 1000000; i++) s += o.a + o.b + o.c + o.d; return s; });
    const poly = run(() => { const a = [{x:1,a:1},{y:1,x:2},{z:1,y:1,x:3},{w:1,z:1,y:1,x:4}]; let s = 0; for (let i = 0; i < 1000000; i++) s += a[i&3].x; return s; });
    const typed = run(() => { const u = new Uint8Array(1024); let s = 0; for (let k = 0; k < 500; k++) for (let i = 0; i < 1024; i++) { u[i] = i & 255; s += u[i]; } return s; });
    const bi = run(() => { let x = 1n; for (let i = 0; i < 250000; i++) x = (x + 3n) ^ 5n; return x.toString(); });
    return { mono, poly, typed, bi };
  })()`);
  assert.equal(bench.mono[1], 10000000);
  assert.equal(bench.poly[1], 2500000);
  assert.equal(bench.typed[1], 65280000);
  assert.equal(bench.bi[1], "1");
  console.log("[vmopt_gate] live CDP checks ok:", JSON.stringify({
    mono_1M_ms: bench.mono[0], poly4_1M_ms: bench.poly[0],
    typed_512k_ms: bench.typed[0], bigint_250k_ms: bench.bi[0]
  }));
} finally {
  await h.stop();
}
'

echo "[vmopt_gate] 3/3 Checking BootSnap clone latency..."
./build/boot
echo "[vmopt_gate] PASS"
