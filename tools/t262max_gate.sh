#!/usr/bin/env bash
# Phase 9 Track 3 gate: Pure-Blood Test262 Core & ES2025 compliance + negative controls
# (mapped arguments, Function.caller, Proxy/Object invariants, parser early errors,
# Unicode 17.0.0 property escapes & /v unicodeSets, buffer boundaries, String special
# casing & normalization, AsyncGenerator/for-await-of, and Sentry/Vue3 real-site fixes).
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[t262max_gate] 1/2 Running Pure-Blood marrow.js test suites (incl. Phase 9 Track 3 negative controls)..."
blood test marrow.js

echo "[t262max_gate] 2/2 Running live marrowd end-to-end Phase 9 Track 3 verification..."
MARROW="$PWD/build/marrow" MARROWD="$PWD/build/marrowd" node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { resolveBinaries, launchEngine } from "./bench/compare/lib/engines.mjs";

const bins = resolveBinaries();
const h = await launchEngine("marrow-cdp", 1, bins);
try {
  const a = h.agents[0];
  const res = await a.evaluate(`(() => {
    // 1. Real-site regressions (Sentry try/finally shadowing + Vue 3 Proxy([].push))
    var sn = { O: 10 };
    function sentryFn() {
      try { let sn = { O: 1 }; return sn.O; }
      finally { sn.O += 5; }
    }
    const sentryOk = sentryFn() === 1 && sn.O === 15;
    const vueArr = new Proxy([], {});
    vueArr.push("a", "b");
    const vueOk = vueArr.length === 2 && vueArr[0] === "a" && vueArr[1] === "b";

    // 2. Mapped arguments + strict callee/caller + revoked Proxy + immutable Object.prototype + non-extensible writes
    function mapped(x) {
      arguments[0] = 4;
      const a1 = x;
      x = 8;
      const a2 = arguments[0];
      Object.defineProperty(arguments, "0", { writable: false });
      x = 99;
      return [a1, a2, arguments[0]];
    }
    const negTypeErr = (fn) => { try { fn(); return "NO_ERR"; } catch (e) { return e.name; } };
    const negSyntaxErr = (src) => { try { eval(src); return "NO_ERR"; } catch (e) { return e.name; } };
    const negReSyntax = (p, f) => { try { new RegExp(p, f); return "NO_ERR"; } catch (e) { return e.name; } };

    function inner() { return inner.caller; }
    const rev = Proxy.revocable(function() {}, { get() { rev.revoke(); } });
    const typeNegs = [
      negTypeErr(() => { "use strict"; return (function() { return arguments.callee; })(); }),
      negTypeErr(() => { "use strict"; return inner(); }),
      negTypeErr(() => new rev.proxy()),
      negTypeErr(() => Object.setPrototypeOf(Object.prototype, {})),
      negTypeErr(() => { "use strict"; const o = Object.preventExtensions({}); o.k = 1; }),
    ];

    // 3. Parser early-error negative controls
    const parseNegs = [
      negSyntaxErr("({ __proto__: null, __proto__: null })"),
      negSyntaxErr("try {} catch (e) { let e; }"),
      negSyntaxErr("class C { static { return; } }"),
      negSyntaxErr("class C extends () => {} {}"),
      negSyntaxErr("class C { static get #x() {} set #x(v) {} }"),
      negSyntaxErr("var a\\\\u00A0b = 1;"),
      negSyntaxErr("class C { #x; m() { delete this.#x; } }"),
    ];

    // 4. Unicode 17.0.0 property escapes, /v unicodeSets, buffer boundaries, lone surrogates, negative controls
    const rePos = [
      /^\\p{RGI_Emoji}+$/v.test("\\u{1F468}\\u{1F3FB}\\u200D\\u{1F430}\\u200D\\u{1F468}\\u{1F3FC}"),
      /^[\\p{Emoji_Keycap_Sequence}\\q{0|2}]+$/v.test("09\\uFE0F\\u20E3"),
      /\\p{ASCII}/iv.test("ſ"),
      !/[^\\p{ASCII}]/iv.test("ſ"),
      !/\\P{ASCII}/iv.test("ſ"),
      !/^[\\q{sk}--\\q{ſK}]$/iv.test("sk"),
      /^[\\q{SK}&&\\q{ſK}]$/iv.test("sk"),
      /\\p{Script_Extensions=Unknown}/u.test("\\u{E0000}"),
      /\\Aabc\\Z/um.test("abc\\r\\n"),
      !/\\Aabc\\z/um.test("abc\\n"),
      /[\\u0390]/ui.test("\\u1fd3"),
      eval("/" + String.fromCharCode(0xD800) + "/").source === String.fromCharCode(0xD800),
    ];
    const reNegs = [
      negReSyntax("[(]", "v"),
      negReSyntax("[++]", "v"),
      negReSyntax("[_^^]", "v"),
      negReSyntax("[^\\\\p{RGI_Emoji}]", "v"),
      negReSyntax("\\\\P{Emoji_Keycap_Sequence}", "v"),
      negReSyntax("[^\\\\q{ab}]", "v"),
      negReSyntax("\\\\p{RGI_Emoji}", "u"),
      negReSyntax("\\\\p{Script=Katakana_Or_Hiragana}", "u"),
      negReSyntax("(?<\\\\uD800>a)", "u"),
      negReSyntax("(?<🦊>a)", "u"),
    ];

    // 5. String Unicode 17.0.0 case mapping & normalization (+ invalid form RangeError)
    const strUni = [
      "A\\u180E\\u03A3".toLowerCase() === "a\\u180E\\u03C2",
      "ß".toUpperCase() === "SS",
      "\\u0130".toLowerCase() === "i\\u0307",
      "\\u1E9B\\u0323".normalize("NFD") === "\\u017F\\u0323\\u0307",
      "\\u1E9B\\u0323".normalize("NFKC") === "\\u1E69",
      "o\\u0308".localeCompare("ö") === 0,
    ];
    const normNeg = negTypeErr(() => "a".normalize("BAD_FORM"));

    // 6. ES2025 100% checks: for (async of => {}), bare-CR Function.prototype.toString, TypedArray seal/concat/subclass
    let asyncForCount = 0;
    for (let i = 0; i < 5; ++i) { /* warm */ }
    {
      let ii = 0;
      for (async of => {}; ii < 10; ++ii) ++asyncForCount;
    }
    const es25Negs = [
      negSyntaxErr("for (async of [1]) ;"),
      negSyntaxErr("for (async of\\n=> {}; ; ) ;"),
      negTypeErr(() => Object.seal(new Uint8Array(1))),
      negTypeErr(() => Object.defineProperty(new Uint8Array(1), 0, { configurable: false })),
    ];
    const crFn = eval("function\\r// a\\rf\\r(\\rx\\r)\\r{\\rreturn x;\\r}\\rf;");
    const crOk = crFn.toString() === "function\\r// a\\rf\\r(\\rx\\r)\\r{\\rreturn x;\\r}";
    const sealEmptyOk = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array]
      .every(C => Object.isSealed(Object.seal(new C()))) && Object.isSealed(Object.seal(new ArrayBuffer())) && Object.isSealed(Object.seal(new DataView(new ArrayBuffer(4))));
    const fakeTa = new Uint8Array([42]);
    Object.defineProperty(fakeTa, "length", { value: 4 });
    fakeTa[Symbol.isConcatSpreadable] = true;
    const taConcat = [].concat(fakeTa);
    const es25Pos = [
      asyncForCount === 10,
      crOk,
      sealEmptyOk,
      taConcat.length === 4 && taConcat[0] === 42 && !(1 in taConcat),
      Array.from(new ArrayBuffer(7)).length === 0,
      [].flatMap.call(new Int32Array([1, 0, 42]), x => x).join(",") === "1,0,42",
    ];

    // 7. Schedule AsyncGenerator + Array.fromAsync checks
    (async () => {
      const ag = (async function*() { throw new Error("unreached"); })();
      const r1 = await ag.return(Promise.resolve(55));
      let resolveRet;
      let settled = false;
      const faP = Array.fromAsync({
        [Symbol.asyncIterator]() { return this; },
        next() { return Promise.resolve({ value: 1, done: false }); },
        return() { return new Promise(r => { resolveRet = r; }); },
      }, () => { throw new TypeError("boom"); });
      faP.then(() => { settled = true; }, () => { settled = true; });
      for (let i = 0; i < 4; i++) await 0;
      const earlySettled = settled;
      resolveRet({});
      let faErr = "";
      try { await faP; } catch (e) { faErr = e.name; }
      globalThis.__t262maxAsync = { r1: [r1.value, r1.done], earlySettled, faErr };
    })();

    return { sentryOk, vueOk, mapped: mapped(1), typeNegs, parseNegs, rePos, reNegs, strUni, normNeg, es25Pos, es25Negs };
  })()`);

  assert.equal(res.sentryOk, true);
  assert.equal(res.vueOk, true);
  assert.deepEqual(res.mapped, [4, 8, 8]);
  assert.deepEqual(res.typeNegs, ["TypeError", "TypeError", "TypeError", "TypeError", "TypeError"]);
  assert.deepEqual(res.parseNegs, Array(7).fill("SyntaxError"));
  assert.deepEqual(res.rePos, Array(12).fill(true));
  assert.deepEqual(res.reNegs, Array(10).fill("SyntaxError"));
  assert.deepEqual(res.strUni, Array(6).fill(true));
  assert.equal(res.normNeg, "RangeError");
  assert.deepEqual(res.es25Pos, Array(6).fill(true));
  assert.deepEqual(res.es25Negs, ["SyntaxError", "SyntaxError", "TypeError", "TypeError"]);

  const asyncRes = await a.evaluate(`globalThis.__t262maxAsync`);
  assert.deepEqual(asyncRes, { r1: [55, true], earlySettled: false, faErr: "TypeError" });

  // Top-level GlobalDeclarationInstantiation HasRestrictedGlobalProperty negative control
  let restrictedThrew = false;
  try {
    await a.evaluate("let undefined = 1;");
  } catch (e) {
    restrictedThrew = String(e.message || e).includes("SyntaxError");
  }
  assert.equal(restrictedThrew, true);
  console.log("[t262max_gate] live CDP checks ok:", JSON.stringify({
    sentryOk: res.sentryOk,
    vueOk: res.vueOk,
    typeNegControls: res.typeNegs.length,
    parseNegControls: res.parseNegs.length,
    regexpNegControls: res.reNegs.length,
    unicodeChecks: res.rePos.length + res.strUni.length,
    asyncOk: true,
  }));
} finally {
  await h.stop();
}
NODE

echo "[t262max_gate] PASS"
