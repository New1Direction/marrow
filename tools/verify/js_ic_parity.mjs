#!/usr/bin/env node
// Family 1: Live Tier 2 Marrow vs pinned Headless Chromium parity suite
// for JS VM & Inline Caches (own/inherited/absent vs explicit undefined,
// prototype mutation, deletion, getters with counted side effects,
// write rejection, dictionary mode, mono/poly 2-4/5th megamorphic,
// invalidation, and warm checkpoint restore).

import { resolve } from 'node:path';
import {
  DEFAULT_CHROMIUM,
  assertDistinctEngines,
  assertMarrowTier2Tree,
  compareSuiteResults,
  launchMarrowTier2,
  launchPinnedChromium,
  loadKnownDiscrepancies,
  openFreshSession,
  runObservedCase,
  startFixtureServer,
  summarizeEngineMeta,
  writeReport,
} from './lib/harness.mjs';

const FIXTURE_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>ic-parity</title></head><body></body></html>';

function buildCases() {
  return [
    {
      caseId: 'ic_01_own_inherited_absent_vs_explicit_undef',
      expr: `() => {
        function readP(o) { return o.p; }
        const protoVal = { p: 100 };
        const protoUndef = { p: undefined };
        const ownVal = { p: 42 };
        const ownUndef = { p: undefined };
        const inhVal = Object.create(protoVal);
        const inhUndef = Object.create(protoUndef);
        const absent = {};
        const targets = [ownVal, ownUndef, inhVal, inhUndef, absent];
        // Warm same call site across multiple turns.
        for (let r = 0; r < 12; r++) {
          for (const t of targets) readP(t);
        }
        return targets.map(t => ({
          val: readP(t),
          hasOwn: Object.hasOwn(t, 'p'),
          inOp: 'p' in t,
          descVal: Object.getOwnPropertyDescriptor(t, 'p')?.value,
          hasDesc: Object.getOwnPropertyDescriptor(t, 'p') !== undefined,
        }));
      }`,
    },
    {
      caseId: 'ic_02_mono_poly_2_3_4_mega_5th_shape',
      expr: `() => {
        function readX(o) { return o.x; }
        const s1 = { x: 1 };
        const s2 = { a: 1, x: 2 };
        const s3 = { b: 1, a: 1, x: 3 };
        const s4 = { c: 1, b: 1, a: 1, x: 4 };
        const s5 = { d: 1, c: 1, b: 1, a: 1, x: 5 };
        const s6 = { e: 1, d: 1, c: 1, b: 1, a: 1, x: 6 };
        let mono = 0;
        for (let i = 0; i < 40; i++) mono += readX(s1);
        let poly2 = 0;
        for (let i = 0; i < 40; i++) poly2 += readX(i & 1 ? s2 : s1);
        let poly4 = 0;
        const arr4 = [s1, s2, s3, s4];
        for (let i = 0; i < 80; i++) poly4 += readX(arr4[i & 3]);
        // 5th live shape triggers megamorphic transition; 6th verifies continued slow path.
        let mega = 0;
        const arr6 = [s1, s2, s3, s4, s5, s6];
        for (let i = 0; i < 120; i++) mega += readX(arr6[i % 6]);
        return { mono, poly2, poly4, mega, tail: arr6.map(readX) };
      }`,
    },
    {
      caseId: 'ic_03_proto_mutation_and_setPrototypeOf_invalidation',
      expr: `() => {
        function readK(o) { return o.k; }
        const gp = { k: 5 };
        const p = Object.create(gp);
        const c = Object.create(p);
        const trace = [];
        for (let i = 0; i < 30; i++) {
          if (i === 6) gp.k = 50;
          if (i === 12) p.k = 500;
          if (i === 18) delete p.k;
          if (i === 24) Object.setPrototypeOf(c, { k: 999 });
          trace.push(readK(c));
        }
        return [trace[0], trace[5], trace[6], trace[11], trace[12], trace[17], trace[18], trace[23], trace[24], trace[29]];
      }`,
    },
    {
      caseId: 'ic_04_delete_own_and_dictionary_mode',
      expr: `() => {
        function getD(o) { return o.target; }
        function setD(o, v) { o.target = v; }
        const proto = { target: 'from-proto' };
        const o = Object.create(proto);
        o.target = 'own-1';
        const seq = [];
        for (let i = 0; i < 20; i++) {
          if (i === 5) delete o.target;
          if (i === 10) setD(o, 'readded');
          if (i === 15) {
            for (let k = 0; k < 80; k++) o['pad_' + k] = k;
            setD(o, 'dict-mode');
          }
          seq.push(getD(o));
        }
        delete o.target;
        seq.push(getD(o));
        return [seq[0], seq[4], seq[5], seq[9], seq[10], seq[14], seq[15], seq[19], seq[20]];
      }`,
    },
    {
      caseId: 'ic_05_getter_counted_side_effects_never_double_invoked',
      expr: `() => {
        function readG(o) { return o.g; }
        let ownCalls = 0;
        let protoCalls = 0;
        const own = { g: 1 };
        const proto = { g: 2 };
        const child = Object.create(proto);
        const out = [];
        // Warm data IC first at the exact same call site, then swap to own & proto getters!
        for (let i = 0; i < 16; i++) {
          if (i === 8) {
            Object.defineProperty(own, 'g', {
              configurable: true,
              get() { ownCalls++; return 100 + ownCalls; },
            });
            Object.defineProperty(proto, 'g', {
              configurable: true,
              get() { protoCalls++; return 200 + protoCalls; },
            });
          }
          out.push([readG(own), readG(child)]);
        }
        return { ownCalls, protoCalls, before: out[7], firstAfter: out[8], last: out[15] };
      }`,
    },
    {
      caseId: 'ic_06_write_rejection_frozen_nonwritable_preventExtensions',
      expr: `() => {
        function wSloppy(o, v) { o.w = v; }
        function wStrict(o, v) { 'use strict'; o.w = v; }
        function addSloppy(o, v) { o.added = v; }
        function addStrict(o, v) { 'use strict'; o.added = v; }
        const a = { w: 1 };
        for (let i = 0; i < 12; i++) { wSloppy(a, i); wStrict(a, i + 1); }
        Object.defineProperty(a, 'w', { writable: false });
        wSloppy(a, 999);
        let e1 = null;
        try { wStrict(a, 999); } catch (e) { e1 = e.name; }

        const frz = { w: 5 };
        for (let i = 0; i < 12; i++) wStrict(frz, i);
        Object.freeze(frz);
        wSloppy(frz, 777);
        let e2 = null;
        try { wStrict(frz, 777); } catch (e) { e2 = e.name; }

        for (let i = 0; i < 12; i++) { addSloppy({}, i); addStrict({}, i); }
        const nonExt = Object.preventExtensions({});
        addSloppy(nonExt, 1);
        let e3 = null;
        try { addStrict(nonExt, 1); } catch (e) { e3 = e.name; }

        const roProto = Object.defineProperty({}, 'added', { value: 7, writable: false });
        const kid = Object.create(roProto);
        addSloppy(kid, 55);
        let e4 = null;
        try { addStrict(kid, 55); } catch (e) { e4 = e.name; }

        return {
          aW: a.w, e1, frzW: frz.w, e2,
          nonExtHas: Object.hasOwn(nonExt, 'added'), e3,
          kidAdded: kid.added, kidHasOwn: Object.hasOwn(kid, 'added'), e4,
        };
      }`,
    },
    {
      caseId: 'ic_07_proxy_and_primitive_proto_invalidation',
      expr: `() => {
        function rd(o) { return o.tag; }
        const plain = { tag: 'plain' };
        let traps = 0;
        const px = new Proxy({ tag: 'px' }, { get(t, k) { traps++; return t[k] + ':' + traps; } });
        for (let i = 0; i < 12; i++) rd(plain);
        const px1 = rd(px);
        const px2 = rd(px);
        const protoHolder = Object.create({ tag: 'base' });
        for (let i = 0; i < 10; i++) rd(protoHolder);
        let protoTraps = 0;
        Object.setPrototypeOf(protoHolder, new Proxy({}, { get() { protoTraps++; return 'ppx:' + protoTraps; } }));
        const ppx1 = rd(protoHolder);
        const ppx2 = rd(protoHolder);
        return { traps, px1, px2, protoTraps, ppx1, ppx2 };
      }`,
    },
    {
      caseId: 'ic_08_negative_zero_nan_bigint_lossless_ic_values',
      expr: `() => {
        function readV(o) { return o.v; }
        const items = [{ v: -0 }, { v: NaN }, { v: Infinity }, { v: -Infinity }, { v: 9007199254740993n }, { v: undefined }, { v: null }];
        for (let r = 0; r < 10; r++) for (const it of items) readV(it);
        return items.map(readV);
      }`,
    },
    {
      caseId: 'ic_09_fast_prologue_params_this_captured_and_dups',
      expr: `() => {
        const strictRes = (() => {
          'use strict';
          function f(a, b) { var u; return [this, a, b, u]; }
          function capP(a, b) { var v; return () => [a, b, v]; }
          function capT(a) { return () => [this?.k, a]; }
          function withArgs(a, b) { return [a, b, arguments.length, arguments[2]]; }
          const arr = (a, b) => [a, b];
          return {
            f0: f(),
            f1: f(10),
            f2: f(10, 20),
            f3: f(10, 20, 30),
            fRecv: f.call({ ok: 1 }, 7),
            capP1: capP(3)(),
            capP2: capP(3, 4)(),
            capT: capT.call({ k: 'T' }, 9)(),
            args1: withArgs(1),
            args3: withArgs(1, 2, 3),
            arr0: arr(),
            arr1: arr(5),
            arr2: arr(5, 6),
          };
        })();
        function sloppy(a, b) { var u; return [this === globalThis, typeof this, a, b, u]; }
        function dup(a, a) { return a; }
        return {
          strictRes,
          sloppy0: sloppy(1),
          sloppyPrim: sloppy.call(42, 1, 2),
          dup1: dup(10),
          dup2: dup(10, 20),
        };
      }`,
    },
    {
      caseId: 'ic_10_fast_prologue_ctor_derived_gen_async_and_eval',
      expr: `async () => {
        'use strict';
        class Base {
          tag = 'base';
          constructor(a, b) { this.pair = [a, b]; }
        }
        class Sub extends Base {
          constructor(a, b) { super(a, b); this.sub = new.target === Sub; }
        }
        function* gen(a, b) {
          var v;
          yield [a, b, v];
          yield a + (b ?? 0);
        }
        async function af(a, b) {
          var v;
          return [a, b, v];
        }
        function withEval(a, b) { return eval('[a, b]'); }
        const s = new Sub(4);
        const g = gen(7, 8);
        return {
          basePair: new Base(1, 2).pair,
          subTag: s.tag,
          subPair: s.pair,
          subTarget: s.sub,
          g1: g.next().value,
          g2: g.next().value,
          af1: await af(11),
          af2: await af(11, 22),
          ev: withEval(9, 10),
        };
      }`,
    },
  ];
}

function parseArgs(argv) {
  const opts = {
    marrowd: null,
    chromium: DEFAULT_CHROMIUM,
    out: null,
    discrepancies: resolve('tools/verify/base_discrepancies.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--marrowd') opts.marrowd = argv[++i];
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--discrepancies') opts.discrepancies = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.marrowd) throw new Error('Required: --marrowd <path>');
  return opts;
}

async function runOnEngine(engine, url, cases) {
  const results = new Map();
  const sess = await openFreshSession(engine.cdp, url);
  try {
    for (const tc of cases) {
      const obs = await runObservedCase(engine.cdp, sess.sessionId, tc.expr);
      results.set(tc.caseId, obs);
    }
  } finally {
    await sess.close();
  }
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cases = buildCases();
  const known = loadKnownDiscrepancies(opts.discrepancies, 'family1_js_ic');
  const srv = await startFixtureServer((req, res) => {
    const buf = Buffer.from(FIXTURE_HTML, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  });

  const engines = [];
  try {
    const chromium = await launchPinnedChromium(opts.chromium);
    engines.push(chromium);
    const marrow = await launchMarrowTier2(opts.marrowd, 'candidate_tier2');
    engines.push(marrow);
    assertDistinctEngines(marrow, chromium);

    const url = srv.url('/ic.html');
    const crRes = await runOnEngine(chromium, url, cases);
    const mwRes = await runOnEngine(marrow, url, cases);

    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-run');
    const crFinalTree = chromium.checkTree();
    const cmp = compareSuiteResults('family1_js_ic', cases, mwRes, crRes, known);

    const report = {
      schemaVersion: 'marrow.verify.family_parity.v1',
      family: 'family1_js_ic',
      timestamp: new Date().toISOString(),
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, crFinalTree),
      },
      comparison: cmp,
    };
    writeReport(opts.out, report);
    console.log(JSON.stringify({
      family: 'family1_js_ic',
      allPass: cmp.allPass,
      matched: cmp.matched,
      inventoried: cmp.inventoried,
      mismatched: cmp.mismatched,
      total: cmp.total,
      mismatches: cmp.mismatches,
    }, null, 2));
    if (!cmp.allPass) process.exit(1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
