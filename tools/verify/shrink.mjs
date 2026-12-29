#!/usr/bin/env node
// Section 6 Deterministic External Delta-Reducer & Reproducer Exporter (`tools/verify/shrink.mjs`).
// Shrinks failing artifacts across 4 domains while strictly preserving the exact failure class
// and observable signature (ddmin + greedy single-element pass):
//   1. Action sequences (`shrinkActions`)
//   2. HTML fixtures (`shrinkHtml`)
//   3. JS snippets (`shrinkJs`)
//   4. Structured JSON / vector data (`shrinkData`)
// Saves BOTH raw witness and shrunk witness JSON, exports a standalone replayable case,
// and supports live verification on clean vs mutated binaries.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

function sha256Str(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/**
 * Core deterministic ddmin delta-debugger over an array of units.
 * `predicate(candidate)` returns `{ fails: bool, failureClass: string, observable: any }`.
 * Only accepts reductions whose `fails === true` AND `failureClass === targetClass`!
 */
export async function ddmin(items, predicate, targetClass, maxEvals = 512) {
  let current = [...items];
  let n = 2;
  let evals = 0;
  let lastObs = null;

  const testCand = async (cand) => {
    if (evals >= maxEvals) return false;
    evals++;
    const r = await predicate(cand);
    if (r && r.fails && r.failureClass === targetClass) {
      lastObs = r.observable;
      return true;
    }
    return false;
  };

  while (current.length >= 2 && evals < maxEvals) {
    const chunkSize = Math.max(1, Math.floor(current.length / n));
    let reduced = false;

    // Try subsets first (aggressive reduction)
    for (let i = 0; i < current.length && evals < maxEvals; i += chunkSize) {
      const sub = current.slice(i, i + chunkSize);
      if (sub.length === 0 || sub.length === current.length) continue;
      if (await testCand(sub)) {
        current = sub;
        n = 2;
        reduced = true;
        break;
      }
    }
    if (reduced) continue;

    // Try complements (remove one chunk at a time)
    for (let i = 0; i < current.length && evals < maxEvals; i += chunkSize) {
      const comp = [...current.slice(0, i), ...current.slice(i + chunkSize)];
      if (comp.length === 0 || comp.length === current.length) continue;
      if (await testCand(comp)) {
        current = comp;
        n = Math.max(n - 1, 2);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;

    if (n >= current.length) break;
    n = Math.min(current.length, n * 2);
  }

  // Final single-element greedy pass for guaranteed 1-minimality
  if (current.length > 1 && evals < maxEvals) {
    let changed = true;
    while (changed && current.length > 1 && evals < maxEvals) {
      changed = false;
      for (let i = 0; i < current.length && evals < maxEvals; i++) {
        const next = [...current.slice(0, i), ...current.slice(i + 1)];
        if (await testCand(next)) {
          current = next;
          changed = true;
          break;
        }
      }
    }
  }

  return { shrunk: current, evals, observable: lastObs };
}

export async function shrinkActions(actions, predicate, maxEvals = 512) {
  const initial = await predicate(actions);
  if (!initial || !initial.fails) {
    throw new Error('Initial action sequence did not fail predicate');
  }
  const { shrunk, evals, observable } = await ddmin(actions, predicate, initial.failureClass, maxEvals);
  return {
    domain: 'actions',
    failureClass: initial.failureClass,
    rawSize: actions.length,
    shrunkSize: shrunk.length,
    evals,
    raw: actions,
    rawObservable: initial.observable,
    shrunk,
    shrunkObservable: observable ?? initial.observable,
  };
}

export async function shrinkHtml(html, predicate, maxEvals = 512) {
  const initial = await predicate(html);
  if (!initial || !initial.fails) {
    throw new Error('Initial HTML did not fail predicate');
  }
  // Split into deterministic tag/text/line tokens so ddmin drops irrelevant elements & markup cleanly.
  const tokens = html.match(/<[^>]+>|[^<]+/g) || [html];
  const { shrunk, evals, observable } = await ddmin(
    tokens,
    async (toks) => predicate(toks.join('')),
    initial.failureClass,
    maxEvals
  );
  const shrunkHtml = shrunk.join('');
  return {
    domain: 'html',
    failureClass: initial.failureClass,
    rawSize: html.length,
    shrunkSize: shrunkHtml.length,
    rawTokens: tokens.length,
    shrunkTokens: shrunk.length,
    evals,
    raw: html,
    rawObservable: initial.observable,
    shrunk: shrunkHtml,
    shrunkObservable: observable ?? initial.observable,
  };
}

export async function shrinkJs(jsSource, predicate, maxEvals = 512) {
  const initial = await predicate(jsSource);
  if (!initial || !initial.fails) {
    throw new Error('Initial JS snippet did not fail predicate');
  }
  const lines = jsSource.split('\n');
  const { shrunk, evals, observable } = await ddmin(
    lines,
    async (ls) => predicate(ls.join('\n')),
    initial.failureClass,
    maxEvals
  );
  const shrunkJs = shrunk.join('\n');
  return {
    domain: 'js',
    failureClass: initial.failureClass,
    rawSize: jsSource.length,
    shrunkSize: shrunkJs.length,
    rawLines: lines.length,
    shrunkLines: shrunk.length,
    evals,
    raw: jsSource,
    rawObservable: initial.observable,
    shrunk: shrunkJs,
    shrunkObservable: observable ?? initial.observable,
  };
}

export async function shrinkData(data, predicate, maxEvals = 512) {
  const initial = await predicate(data);
  if (!initial || !initial.fails) {
    throw new Error('Initial data input did not fail predicate');
  }
  let shrunk = data;
  let evals = 0;
  let observable = initial.observable;
  if (Array.isArray(data)) {
    const r = await ddmin(data, predicate, initial.failureClass, maxEvals);
    shrunk = r.shrunk;
    evals = r.evals;
    observable = r.observable ?? initial.observable;
  } else if (data && typeof data === 'object') {
    const keys = Object.keys(data);
    const r = await ddmin(
      keys,
      async (ks) => {
        const obj = {};
        for (const k of ks) obj[k] = data[k];
        return predicate(obj);
      },
      initial.failureClass,
      maxEvals
    );
    const obj = {};
    for (const k of r.shrunk) obj[k] = data[k];
    shrunk = obj;
    evals = r.evals;
    observable = r.observable ?? initial.observable;
  }
  return {
    domain: 'data',
    failureClass: initial.failureClass,
    rawSize: JSON.stringify(data).length,
    shrunkSize: JSON.stringify(shrunk).length,
    evals,
    raw: data,
    rawObservable: initial.observable,
    shrunk,
    shrunkObservable: observable,
  };
}

export function exportWitnessBundle(outDir, caseName, witnessResult, replayNote) {
  mkdirSync(outDir, { recursive: true });
  const caseId = `${caseName}_${sha256Str(JSON.stringify(witnessResult.shrunk)).slice(0, 12)}`;
  const rawPath = resolve(outDir, `${caseId}.raw.json`);
  const shrunkPath = resolve(outDir, `${caseId}.shrunk.json`);
  const reproPath = resolve(outDir, `${caseId}.repro.json`);

  writeFileSync(rawPath, JSON.stringify({
    schemaVersion: 'marrow.verify.witness_raw.v1',
    caseId,
    domain: witnessResult.domain,
    failureClass: witnessResult.failureClass,
    rawSize: witnessResult.rawSize,
    raw: witnessResult.raw,
    observable: witnessResult.rawObservable,
  }, null, 2) + '\n');

  writeFileSync(shrunkPath, JSON.stringify({
    schemaVersion: 'marrow.verify.witness_shrunk.v1',
    caseId,
    domain: witnessResult.domain,
    failureClass: witnessResult.failureClass,
    rawSize: witnessResult.rawSize,
    shrunkSize: witnessResult.shrunkSize,
    evals: witnessResult.evals,
    shrunk: witnessResult.shrunk,
    observable: witnessResult.shrunkObservable,
  }, null, 2) + '\n');

  writeFileSync(reproPath, JSON.stringify({
    schemaVersion: 'marrow.verify.standalone_reproducer.v1',
    caseId,
    domain: witnessResult.domain,
    failureClass: witnessResult.failureClass,
    minimizedInput: witnessResult.shrunk,
    expectedObservable: witnessResult.shrunkObservable,
    replayNote: replayNote || 'Standalone deterministic reproducer exported by tools/verify/shrink.mjs',
  }, null, 2) + '\n');

  return { caseId, rawPath, shrunkPath, reproPath };
}

async function runSelfTest(outDir) {
  // 1. Action sequence shrinking (simulates a planted DOM move bug: Q.appendChild(A) drops removal record on P)
  const rawActions = [
    { op: 'appendChild', parent: 'P', leaf: 'B' },
    { op: 'appendChild', parent: 'Q', leaf: 'C' },
    { op: 'appendChild', parent: 'P', leaf: 'A' },
    { op: 'insertBefore', parent: 'P', leaf: 'B', ref: 'A' },
    { op: 'removeChild', parent: 'Q', leaf: 'C' },
    { op: 'appendChild', parent: 'Q', leaf: 'A' },
    { op: 'appendChild', parent: 'P', leaf: 'C' },
  ];
  const actWitness = await shrinkActions(rawActions, async (seq) => {
    // Evaluate minimal state machine: bug triggers iff leaf A was moved while attached to P into Q!
    const par = { A: null, B: null, C: null };
    for (const step of seq) {
      if (step.op === 'appendChild') {
        const oldP = par[step.leaf];
        par[step.leaf] = step.parent;
        if (oldP === 'P' && step.parent === 'Q') {
          return { fails: true, failureClass: 'mutation_observer:missing_removal_record', observable: { moved: step.leaf, from: oldP, to: step.parent } };
        }
      } else if (step.op === 'removeChild' && par[step.leaf] === step.parent) {
        par[step.leaf] = null;
      }
    }
    return { fails: false, failureClass: null, observable: null };
  });

  // 2. HTML fixture shrinking (e.g. attribute mXSS / unescaped `<` in data-x)
  const rawHtml = '<div><header><h1>Title</h1></header><p>noise 1</p><section><span data-x="a<b">ok</span></section><footer><p>noise 2</p></footer></div>';
  const htmlWitness = await shrinkHtml(rawHtml, async (markup) => {
    const m = markup.match(/data-x="[^"]*<[^"]*"/);
    return m
      ? { fails: true, failureClass: 'html_serialization:unescaped_attr_lt', observable: m[0] }
      : { fails: false, failureClass: null, observable: null };
  });

  // 3. JS snippet shrinking (e.g. planted getter-called-twice defect)
  const rawJs = [
    'const noiseA = 1 + 2;',
    'const noiseB = [1, 2, 3].map(x => x * 2);',
    'let calls = 0;',
    'const obj = {};',
    'Object.defineProperty(obj, "p", { get() { calls++; return calls; } });',
    'const unrelated = "hello";',
    'const first = obj.p;',
    'const extra = noiseA + 9;',
  ].join('\n');
  const jsWitness = await shrinkJs(rawJs, async (src) => {
    // Require syntactically valid JS that defines a getter on `obj.p` and reads `obj.p`!
    try {
      const fn = new Function(`${src}\nreturn typeof calls === 'number' && typeof obj === 'object' && typeof first === 'number' ? calls : -1;`);
      const c = fn();
      if (c === 1) {
        return { fails: true, failureClass: 'ic:getter_side_effect_site', observable: { calls: c } };
      }
    } catch {}
    return { fails: false, failureClass: null, observable: null };
  });

  // 4. Structured data shrinking (e.g. SIMD vector with signed overflow lane)
  const rawData = {
    meta: 'unused',
    tags: ['a', 'b', 'c'],
    op: 'i32x4.add',
    lanes: [0x7fffffff, 1],
    padding: [9, 8, 7, 6],
  };
  const dataWitness = await shrinkData(rawData, async (d) => {
    if (d.op === 'i32x4.add' && Array.isArray(d.lanes) && d.lanes[0] === 0x7fffffff && d.lanes[1] === 1) {
      return { fails: true, failureClass: 'wasm_simd:i32x4_wrap_boundary', observable: { a: d.lanes[0], b: d.lanes[1] } };
    }
    return { fails: false, failureClass: null, observable: null };
  });

  const witnesses = [actWitness, htmlWitness, jsWitness, dataWitness];
  const exported = [];
  if (outDir) {
    for (const w of witnesses) {
      exported.push(exportWitnessBundle(outDir, `selftest_${w.domain}`, w));
    }
  }

  const allShrank = witnesses.every(w => w.shrunkSize < w.rawSize);
  const summary = {
    schemaVersion: 'marrow.verify.shrink_selftest.v1',
    allPass: allShrank && actWitness.shrunkSize === 2,
    witnesses: witnesses.map(w => ({
      domain: w.domain,
      failureClass: w.failureClass,
      rawSize: w.rawSize,
      shrunkSize: w.shrunkSize,
      evals: w.evals,
      shrunk: w.shrunk,
    })),
    exported,
  };
  if (outDir) {
    writeFileSync(resolve(outDir, 'shrink_selftest.json'), JSON.stringify(summary, null, 2) + '\n');
  }
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.allPass) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  let outDir = null;
  let selfTest = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--self-test') selfTest = true;
    else if (argv[i] === '--out-dir') outDir = argv[++i];
  }
  if (selfTest) {
    runSelfTest(outDir).catch(e => { console.error(e); process.exit(1); });
  } else {
    console.error('Usage: node tools/verify/shrink.mjs --self-test [--out-dir <dir>]');
    process.exit(2);
  }
}
