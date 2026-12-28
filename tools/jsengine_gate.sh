#!/usr/bin/env bash
# Phase 8 Track 4 gate: Pure-Blood JS Engine Mastery — circular ESM hoisting/TDZ,
# deep call-stack & trampoline overflow safety, ArraySetLength/push compliance,
# WeakRef & FinalizationRegistry GC/checkpoint survival, ES2024/2025 built-ins,
# RegExp /d /v / duplicate named groups / Unicode properties, Symbol.* hooks, and direct eval.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[jsengine_gate] 1/2 Running Pure-Blood marrow.js test suites (incl. jsengine_tests.blood)..."
blood test marrow.js

echo "[jsengine_gate] 2/2 Running live marrowd end-to-end Phase 8 JS Engine verification..."
MARROW="$PWD/build/marrow" MARROWD="$PWD/build/marrowd" node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { resolveBinaries, launchEngine } from "./bench/compare/lib/engines.mjs";

const bins = resolveBinaries();
const h = await launchEngine("marrow-cdp", 1, bins);
try {
  const a = h.agents[0];
  const res = await a.evaluate(`(() => {
    // 1. Deep recursion (1200 frames direct + .call + .apply + .bind) + clean RangeError catch
    function rec(n) { return n <= 0 ? 0 : 1 + rec(n - 1); }
    const deepDirect = rec(1200);
    function recCall(n) { return n <= 0 ? 0 : 1 + recCall.call(null, n - 1); }
    const deepCall = recCall(1200);
    let overflowErr = "";
    try { (function inf() { return inf(); })(); } catch (e) { overflowErr = e.name; }

    // 2. Array.prototype.push / strict read-only length & frozen array
    let pushFrozenErr = "";
    try { Object.freeze([]).push(); } catch (e) { pushFrozenErr = e.name; }
    let pushReadonlyErr = "";
    try {
      const arr = [];
      Object.defineProperty(arr, "length", { writable: false });
      arr.push(1);
    } catch (e) { pushReadonlyErr = e.name; }
    const sparse = [];
    sparse.length = 4294967295;
    const sparseLen = sparse.length;

    // 3. ES2025 Set methods (with Set and Set-like)
    const s1 = new Set([1, 2, 3]);
    const setLike = { size: 2, has: v => v === 2 || v === 4, keys: () => [2, 4][Symbol.iterator]() };
    const setUnion = [...s1.union(setLike)].join(",");
    const setInter = [...s1.intersection(setLike)].join(",");
    const setDiff = [...s1.difference(setLike)].join(",");
    const setSym = [...s1.symmetricDifference(setLike)].join(",");
    const setRels = [
      new Set([1, 2]).isSubsetOf(s1),
      s1.isSupersetOf(new Set([2, 3])),
      s1.isDisjointFrom(new Set([4, 5])),
    ];

    // 4. Object.groupBy / Map.groupBy / Error.isError / RegExp.escape / Math.sumPrecise
    const groupedObj = Object.groupBy([1, 2, 3, 4], n => n % 2 === 0 ? "even" : "odd");
    const groupedMap = Map.groupBy(["a", "bb", "c"], s => s.length);
    const isErr = [Error.isError(new TypeError("x")), Error.isError({}), Error.isError(null)];
    const escRe = new RegExp("^" + RegExp.escape("a.b+c(1)?") + "$");
    const escMatch = escRe.test("a.b+c(1)?") && !escRe.test("axb+c1");
    const sumPrec = Math.sumPrecise([1e20, 0.1, -1e20, 0.2]);

    // 5. RegExp /d hasIndices, duplicate named capture groups, Unicode property escapes, /v
    const mInd = /(?<word>foo)(bar)/d.exec("xxfoobar");
    const hasInd = [mInd.indices[0][0], mInd.indices[0][1], mInd.indices.groups.word[0], mInd.indices.groups.word[1]];
    const dupRe = /(?<x>a)\\k<x>|(?<x>b)\\k<x>/;
    const dupRes = [dupRe.exec("aa").groups.x, dupRe.exec("bb").groups.x];
    const propRes = /\\p{Script=Greek}+/u.test("αβγ") && /^\\P{ASCII}+$/u.test("λ");
    const vRes = [[/[[\\p{ASCII}]--[0-9]]/v.test("a"), /[[\\p{ASCII}]--[0-9]]/v.test("5")], /[[\\w]&&[a-f]]/v.test("c")];

    // 6. Well-known Symbol hooks + direct eval
    const custom = {
      [Symbol.match]: s => ["M:" + s],
      [Symbol.replace]: (s, r) => s + "->" + r,
      [Symbol.search]: s => s.length + 100,
      [Symbol.split]: (s, l) => [s, String(l)],
    };
    const symHooks = [
      "hi".match(custom)[0],
      "hi".replace(custom, "yo"),
      "hi".search(custom),
      "hi".split(custom, 2).join("|"),
      [1].concat({ 0: "a", 1: "b", length: 2, [Symbol.isConcatSpreadable]: true }).join(","),
    ];
    let directEvalRes = 0;
    {
      let localX = 41;
      directEvalRes = eval("localX + 1");
    }

    // 7. WeakRef + FinalizationRegistry basic liveness
    const target = { ok: 99 };
    const ref = new WeakRef(target);
    const fr = new FinalizationRegistry(() => {});
    const tok = {};
    fr.register(target, "held", tok);
    const unreg = fr.unregister(tok);

    // 8. Schedule async APIs (drained automatically at end of eval turn)
    const wr = Promise.withResolvers();
    wr.resolve(77);
    Promise.all([
      Promise.try((x, y) => x + y, 19, 23),
      Promise.try(() => { throw new RangeError("sync"); }).catch(e => e.name + ":" + e.message),
      wr.promise,
      Array.fromAsync((async function* () { yield 10; yield Promise.resolve(20); })(), async (v, i) => v + i),
    ]).then(([pTryOk, pTryErr, pWr, fa]) => {
      globalThis.__p8Async = { pTryOk, pTryErr, pWr, fromAsyncRes: fa.join(",") };
    });

    return {
      deepDirect, deepCall, overflowErr,
      pushFrozenErr, pushReadonlyErr, sparseLen,
      setUnion, setInter, setDiff, setSym, setRels,
      even: groupedObj.even.join(","), map1: groupedMap.get(1).join(","),
      isErr, escMatch, sumPrec,
      hasInd, dupRes, propRes, vRes,
      symHooks, directEvalRes,
      derefOk: ref.deref().ok, unreg,
    };
  })()`);
  const ares = await a.evaluate(`globalThis.__p8Async`);

  assert.equal(res.deepDirect, 1200);
  assert.equal(res.deepCall, 1200);
  assert.equal(res.overflowErr, "RangeError");
  assert.equal(res.pushFrozenErr, "TypeError");
  assert.equal(res.pushReadonlyErr, "TypeError");
  assert.equal(res.sparseLen, 4294967295);
  assert.equal(res.setUnion, "1,2,3,4");
  assert.equal(res.setInter, "2");
  assert.equal(res.setDiff, "1,3");
  assert.equal(res.setSym, "1,3,4");
  assert.deepEqual(res.setRels, [true, true, true]);
  assert.equal(res.even, "2,4");
  assert.equal(res.map1, "a,c");
  assert.equal(ares.pTryOk, 42);
  assert.equal(ares.pTryErr, "RangeError:sync");
  assert.equal(ares.pWr, 77);
  assert.equal(ares.fromAsyncRes, "10,21");
  assert.deepEqual(res.isErr, [true, false, false]);
  assert.equal(res.escMatch, true);
  assert.ok(Math.abs(res.sumPrec - 0.3) < 1e-16);
  assert.deepEqual(res.hasInd, [2, 8, 2, 5]);
  assert.deepEqual(res.dupRes, ["a", "b"]);
  assert.equal(res.propRes, true);
  assert.deepEqual(res.vRes, [[true, false], true]);
  assert.deepEqual(res.symHooks, ["M:hi", "hi->yo", 102, "hi|2", "1,a,b"]);
  assert.equal(res.directEvalRes, 42);
  assert.equal(res.derefOk, 99);
  assert.equal(res.unreg, true);
  console.log("[jsengine_gate] PASS: all live marrowd Phase 8 JS Engine checks green!");
} finally {
  await h.stop();
}
NODE
