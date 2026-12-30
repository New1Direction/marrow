#!/usr/bin/env node
// Deterministic Standalone Case Replayer (`tools/verify/replay_case.mjs`)
// Backing `tools/verify_gate.sh replay --case "$CASE"`.
// Supports replaying ANY recorded case ID deterministically:
//   1. DOM moves canonical pairs (`s00_a00`..`s48_a29`), multi-history (`mh_01_...`..`mh_08_...`), or `pqa_probe`
//      — directly replays ONLY that single case on Tier 2 Marrow AND pinned Chromium (both `takeRecords` & `callback`!)
//   2. Family 1..5 live Chromium parity cases (`ic_*`, `dom2_*`, `ev3_*`, `st4_*`, `ep5_*`)
//      — invokes the exact family parity runner and extracts the exact target case's verdict & observations
//   3. Shrunk standalone `.repro.json` witness files (from `tools/verify/shrink.mjs`)
//      — replays the minimized witness (`actions`, `html`, `js`, `data`) live on Tier 2 Marrow + pinned Chromium!
//   4. Blood `pkg/verify` `bt1_` tokens (`--case bt1_...`)
//      — verifies replay via Blood `js/shrink_verify_tests.blood` (`BLOOD_NO_VERDICT_CACHE=1 blood test`).
// Exit codes: 0 = PASS (exact parity), 1 = FAIL (mismatch / defect reproduced), 3 = BLOCKED (missing binary/case).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_CHROMIUM,
  assertDistinctEngines,
  assertMarrowTier2Tree,
  decodeObserved,
  launchMarrowTier2,
  launchPinnedChromium,
  openFreshSession,
  runObservedCase,
  startFixtureServer,
  summarizeEngineMeta,
  writeReport,
} from './lib/harness.mjs';
import { FIXTURE_HTML, generateTrace } from './dom_moves_trace.mjs';

function buildDomMoveReplayExpr(tc, mode) {
  const isCallback = mode === 'callback';
  const payload = JSON.stringify(tc);
  return `${isCallback ? 'async ' : ''}() => {
    const tc = ${payload};
    const names = ['P', 'Q', 'A', 'B', 'C'];
    const idOfNode = (n, map) => {
      if (n === null) return null;
      if (n === undefined) return undefined;
      return map.has(n) ? map.get(n) : ('UNKNOWN:' + (n.id || n.nodeName));
    };
    const snapRec = (r, map) => ({
      target: idOfNode(r.target, map),
      type: r.type,
      addedNodes: Array.from(r.addedNodes, n => idOfNode(n, map)),
      removedNodes: Array.from(r.removedNodes, n => idOfNode(n, map)),
      previousSibling: idOfNode(r.previousSibling, map),
      nextSibling: idOfNode(r.nextSibling, map),
    });
    const execAction = (m, act) => {
      const par = m[act.parent];
      const leaf = m[act.leaf];
      if (act.op === 'appendChild') return par.appendChild(leaf);
      if (act.op === 'insertBefore') return par.insertBefore(leaf, act.ref ? m[act.ref] : null);
      if (act.op === 'removeChild') return par.removeChild(leaf);
      throw new Error('Unknown op: ' + act.op);
    };
    const readChildren = (par, map) => {
      const res = [];
      let cur = par.firstChild;
      let guard = 0;
      while (cur !== null && guard < 16) {
        res.push(idOfNode(cur, map));
        cur = cur.nextSibling;
        guard++;
      }
      return res;
    };
    const root = document.createElement('div');
    const m = {};
    const nodeToName = new Map();
    nodeToName.set(root, 'ROOT');
    for (const nm of names) {
      const el = document.createElement('div');
      el.id = nm;
      m[nm] = el;
      nodeToName.set(el, nm);
    }
    document.body.appendChild(root);
    root.appendChild(m.P);
    root.appendChild(m.Q);
    for (const step of tc.setup) execAction(m, step);

    const deliveries = [];
    const obs = new MutationObserver(list => deliveries.push(Array.from(list, r => snapRec(r, nodeToName))));
    obs.observe(m.P, { childList: true });
    obs.observe(m.Q, { childList: true });

    let actResult;
    try {
      try {
        const ret = execAction(m, tc.action);
        actResult = { ok: true, returned: idOfNode(ret, nodeToName), returnedSameRef: ret === m[tc.action.leaf] };
      } catch (err) {
        actResult = {
          ok: false,
          errorName: err && err.name ? String(err.name) : 'Error',
          isDOMException: typeof DOMException !== 'undefined' && err instanceof DOMException,
        };
      }
      let records;
      ${isCallback
        ? 'await Promise.resolve(); await Promise.resolve(); records = deliveries;'
        : 'records = Array.from(obs.takeRecords(), r => snapRec(r, nodeToName));'}
      const links = {};
      for (const nm of names) {
        const el = m[nm];
        links[nm] = {
          parentNode: idOfNode(el.parentNode, nodeToName),
          firstChild: idOfNode(el.firstChild, nodeToName),
          lastChild: idOfNode(el.lastChild, nodeToName),
          previousSibling: idOfNode(el.previousSibling, nodeToName),
          nextSibling: idOfNode(el.nextSibling, nodeToName),
          isConnected: el.isConnected,
        };
      }
      return {
        caseId: tc.caseId,
        mode: ${JSON.stringify(mode)},
        actResult,
        children: { P: readChildren(m.P, nodeToName), Q: readChildren(m.Q, nodeToName) },
        links,
        records,
      };
    } finally {
      obs.disconnect();
      root.remove();
    }
  }`;
}

async function replayDomMoveCase(caseId, marrowdBin, chromiumBin, outPath) {
  const trace = generateTrace();
  let tc = null;
  if (caseId === 'pqa_probe') {
    tc = {
      caseId: 'pqa_probe',
      setup: [{ op: 'appendChild', parent: 'P', leaf: 'A' }],
      action: { op: 'appendChild', parent: 'Q', leaf: 'A', ref: null, label: 'Q.appendChild(A)' },
      expected: null,
    };
  } else {
    tc = trace.canonicalCases.find(c => c.caseId === caseId)
      || trace.multiHistoryCases.find(c => c.caseId === caseId);
  }
  if (!tc) {
    console.error(`BLOCKED: Unknown DOM moves caseId '${caseId}'`);
    process.exit(3);
  }

  const srv = await startFixtureServer((req, res) => {
    const buf = Buffer.from(FIXTURE_HTML, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  });

  const engines = [];
  try {
    const chromium = await launchPinnedChromium(chromiumBin);
    engines.push(chromium);
    const marrow = await launchMarrowTier2(marrowdBin, 'candidate_tier2');
    engines.push(marrow);
    assertDistinctEngines(marrow, chromium);

    const url = srv.url('/replay.html');
    const runBothModes = async (eng) => {
      const s1 = await openFreshSession(eng.cdp, url);
      let takeRecords;
      try { takeRecords = (await runObservedCase(eng.cdp, s1.sessionId, buildDomMoveReplayExpr(tc, 'takeRecords'))).decoded; }
      finally { await s1.close(); }
      const s2 = await openFreshSession(eng.cdp, url);
      let callback;
      try { callback = (await runObservedCase(eng.cdp, s2.sessionId, buildDomMoveReplayExpr(tc, 'callback'))).decoded; }
      finally { await s2.close(); }
      return { takeRecords, callback };
    };

    const crObs = await runBothModes(chromium);
    const mwObs = await runBothModes(marrow);
    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-replay');
    const crFinalTree = chromium.checkTree();

    const takeRecordsMatch = JSON.stringify(mwObs.takeRecords) === JSON.stringify(crObs.takeRecords);
    const callbackMatch = JSON.stringify(mwObs.callback) === JSON.stringify(crObs.callback);
    const pass = takeRecordsMatch && callbackMatch;

    const report = {
      schemaVersion: 'marrow.verify.replay.v1',
      kind: 'dom_moves_case',
      caseId,
      pass,
      verdict: pass ? 'PASS' : 'FAIL',
      takeRecordsMatch,
      callbackMatch,
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, crFinalTree),
      },
      marrow: mwObs,
      chromium: crObs,
    };
    writeReport(outPath, report);
    console.log(JSON.stringify({
      caseId,
      kind: report.kind,
      verdict: report.verdict,
      takeRecordsMatch,
      callbackMatch,
      marrowdSha256: marrow.sha256,
      chromiumVersion: chromium.cdpVersion,
      marrowTakeRecords: mwObs.takeRecords.value?.records ?? mwObs.takeRecords,
      chromiumTakeRecords: crObs.takeRecords.value?.records ?? crObs.takeRecords,
    }, null, 2));
    process.exit(pass ? 0 : 1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

async function replayShrunkWitnessFile(filePath, marrowdBin, chromiumBin, outPath) {
  const repro = JSON.parse(readFileSync(filePath, 'utf8'));
  if (repro.schemaVersion !== 'marrow.verify.standalone_reproducer.v1') {
    console.error(`FAIL: Unsupported reproducer schema: ${repro.schemaVersion}`);
    process.exit(1);
  }

  let expr;
  if (repro.domain === 'actions') {
    const seq = repro.minimizedInput;
    if (!Array.isArray(seq) || seq.length === 0) throw new Error('Empty minimized action sequence');
    const tc = {
      caseId: repro.caseId,
      setup: seq.slice(0, -1),
      action: seq[seq.length - 1],
    };
    expr = buildDomMoveReplayExpr(tc, 'takeRecords');
  } else if (repro.domain === 'html') {
    expr = `() => { const d = document.createElement('div'); d.innerHTML = ${JSON.stringify(repro.minimizedInput)}; return { innerHTML: d.innerHTML, childCount: d.childNodes.length }; }`;
  } else if (repro.domain === 'js') {
    expr = `() => { ${repro.minimizedInput}; return { calls: typeof calls === 'number' ? calls : null, first: typeof first === 'number' ? first : null }; }`;
  } else {
    expr = `() => (${JSON.stringify(repro.minimizedInput)})`;
  }

  const srv = await startFixtureServer((req, res) => {
    const buf = Buffer.from(FIXTURE_HTML, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  });

  const engines = [];
  try {
    const chromium = await launchPinnedChromium(chromiumBin);
    engines.push(chromium);
    const marrow = await launchMarrowTier2(marrowdBin, 'candidate_tier2');
    engines.push(marrow);
    assertDistinctEngines(marrow, chromium);

    const url = srv.url('/witness.html');
    const sCr = await openFreshSession(chromium.cdp, url);
    let crVal;
    try { crVal = (await runObservedCase(chromium.cdp, sCr.sessionId, expr)).decoded; }
    finally { await sCr.close(); }

    const sMw = await openFreshSession(marrow.cdp, url);
    let mwVal;
    try { mwVal = (await runObservedCase(marrow.cdp, sMw.sessionId, expr)).decoded; }
    finally { await sMw.close(); }

    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-witness-replay');
    const pass = JSON.stringify(mwVal) === JSON.stringify(crVal);
    const report = {
      schemaVersion: 'marrow.verify.replay.v1',
      kind: 'shrunk_witness',
      caseId: repro.caseId,
      witnessFile: filePath,
      domain: repro.domain,
      failureClass: repro.failureClass,
      pass,
      verdict: pass ? 'PASS' : 'FAIL',
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, chromium.checkTree()),
      },
      marrow: mwVal,
      chromium: crVal,
    };
    writeReport(outPath, report);
    console.log(JSON.stringify({
      caseId: repro.caseId,
      kind: 'shrunk_witness',
      domain: repro.domain,
      verdict: report.verdict,
      marrow: mwVal,
      chromium: crVal,
    }, null, 2));
    process.exit(pass ? 0 : 1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

function replayFourLibCase(caseId, marrowdBin, chromiumBin, outPath) {
  let script = null;
  let innerCase = caseId;
  let suiteLabel = '';
  if (caseId.startsWith('intl:')) { script = 'tools/verify/intl_parity.mjs'; innerCase = caseId.slice(5); suiteLabel = 'lib1_marrow_intl'; }
  else if (caseId.startsWith('encoding:')) { script = 'tools/verify/encoding_parity.mjs'; innerCase = caseId.slice(9); suiteLabel = 'lib2_marrow_encoding'; }
  else if (caseId.startsWith('shape:')) { script = 'tools/verify/shape_parity.mjs'; innerCase = caseId.slice(6); suiteLabel = 'lib3_marrow_shape'; }
  else if (caseId.startsWith('raster:')) { script = 'tools/verify/raster_parity.mjs'; innerCase = caseId.slice(7); suiteLabel = 'lib4_marrow_raster'; }
  else if (/^(s3_|dst_|multilingual_|plurals_|relative_|word_sentence_|collator_|errors_|emulated_|ssr_react_|concurrent_profile_)/.test(caseId)) {
    script = 'tools/verify/intl_parity.mjs'; suiteLabel = 'lib1_marrow_intl';
  } else if (/^(p6_|all_whatwg_|legacy_cjk_|big5_|fatal_and_bom_|textencoder_|textdecoder_|html_meta_|http_content_|bom_precedence_|external_script_|form_accept_|fetch_response_|xhr_charset_|blob_and_filereader|concurrent_isolation)/.test(caseId)) {
    script = 'tools/verify/encoding_parity.mjs'; suiteLabel = 'lib2_marrow_encoding';
  } else if (/^(measure_|layout_multiline_|range_get_client_rects_|hit_testing_|invalid_font_)/.test(caseId)) {
    script = 'tools/verify/shape_parity.mjs'; suiteLabel = 'lib3_marrow_shape';
  } else if (/^(p7_|canvas_|page_paint_)/.test(caseId)) {
    script = 'tools/verify/raster_parity.mjs'; suiteLabel = 'lib4_marrow_raster';
  } else return false;

  const tmp = mkdtempSync(`${tmpdir()}/marrow-replay-4lib-`);
  const tmpOut = resolve(tmp, 'fourlib.json');
  try {
    const args = [resolve(script), '--marrowd', marrowdBin, '--chromium', chromiumBin, '--case', innerCase, '--out', tmpOut];
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
    if (!existsSync(tmpOut)) {
      console.error(`FAIL: ${suiteLabel} runner failed before writing output: ${r.stderr || r.stdout}`);
      process.exit(1);
    }
    const doc = JSON.parse(readFileSync(tmpOut, 'utf8'));
    const pass = r.status === 0 && (doc.failed ?? 0) === 0;
    const report = {
      schemaVersion: 'marrow.verify.replay.v1',
      kind: 'four_lib_parity_case',
      suite: suiteLabel,
      caseId: innerCase,
      pass,
      verdict: pass ? 'PASS' : 'FAIL',
      raw: doc,
    };
    writeReport(outPath, report);
    console.log(JSON.stringify({
      caseId: innerCase,
      suite: suiteLabel,
      verdict: report.verdict,
      passed: doc.passed ?? doc.matched ?? 0,
      failed: doc.failed ?? 0,
    }, null, 2));
    process.exit(pass ? 0 : 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function replayFamilyCase(caseId, marrowBin, marrowdBin, chromiumBin, outPath) {
  let script = null;
  let needsMarrowCli = false;
  if (caseId.startsWith('ic_')) script = 'tools/verify/js_ic_parity.mjs';
  else if (caseId.startsWith('dom2_')) script = 'tools/verify/dom_extended_parity.mjs';
  else if (caseId.startsWith('ev3_')) script = 'tools/verify/events_nav_parity.mjs';
  else if (caseId.startsWith('st4_')) { script = 'tools/verify/state_isolation_parity.mjs'; needsMarrowCli = true; }
  else if (caseId.startsWith('ep5_')) { script = 'tools/verify/extra_paths_parity.mjs'; needsMarrowCli = true; }
  else return false;

  const tmp = mkdtempSync(`${tmpdir()}/marrow-replay-fam-`);
  const tmpOut = resolve(tmp, 'family.json');
  try {
    const args = [resolve(script), '--marrowd', marrowdBin, '--chromium', chromiumBin, '--out', tmpOut];
    if (needsMarrowCli && marrowBin) args.push('--marrow', marrowBin);
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
    if (!existsSync(tmpOut)) {
      console.error(`FAIL: family runner failed before writing output: ${r.stderr || r.stdout}`);
      process.exit(1);
    }
    const doc = JSON.parse(readFileSync(tmpOut, 'utf8'));
    const cmp = doc.comparison || {};
    const entry = (cmp.perCase || []).find(c => c.caseId === caseId);
    if (!entry) {
      console.error(`BLOCKED: Case ID '${caseId}' not found in ${script}`);
      process.exit(3);
    }
    const pass = entry.status === 'match' || entry.status === 'outside_contract_inventoried';
    const report = {
      schemaVersion: 'marrow.verify.replay.v1',
      kind: 'family_parity_case',
      family: doc.family,
      caseId,
      pass,
      verdict: pass ? 'PASS' : 'FAIL',
      entry,
      engines: doc.engines,
    };
    writeReport(outPath, report);
    console.log(JSON.stringify({
      caseId,
      family: doc.family,
      verdict: report.verdict,
      status: entry.status,
      entry,
    }, null, 2));
    process.exit(pass ? 0 : 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function replayBloodToken(token, outPath) {
  const r = spawnSync('blood', ['test', 'marrow.js', '-k', 'shrink'], {
    env: { ...process.env, BLOOD_NO_VERDICT_CACHE: '1', MARROW_REPLAY_BT1: token },
    encoding: 'utf8',
    timeout: 120000,
  });
  const pass = r.status === 0;
  const report = {
    schemaVersion: 'marrow.verify.replay.v1',
    kind: 'blood_bt1_token',
    caseId: token,
    pass,
    verdict: pass ? 'PASS' : 'FAIL',
    exitCode: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
  };
  writeReport(outPath, report);
  console.log(JSON.stringify({ caseId: token, kind: report.kind, verdict: report.verdict, exitCode: r.status }, null, 2));
  process.exit(pass ? 0 : 1);
}

function parseArgs(argv) {
  const opts = {
    caseId: null,
    marrow: resolve('build/marrow'),
    marrowd: resolve('build/marrowd'),
    chromium: DEFAULT_CHROMIUM,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--case') opts.caseId = argv[++i];
    else if (a === '--marrow') opts.marrow = resolve(argv[++i]);
    else if (a === '--marrowd') opts.marrowd = resolve(argv[++i]);
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.caseId) {
    console.error('Usage: node tools/verify/replay_case.mjs --case <CASE_ID | PATH_TO_REPRO_JSON | bt1_...> [--marrowd <bin>] [--marrow <bin>] [--chromium <bin>] [--out <path>]');
    process.exit(2);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cid = opts.caseId;

  if (cid.startsWith('bt1_')) {
    replayBloodToken(cid, opts.out);
    return;
  }

  if (!existsSync(opts.marrowd)) {
    console.error(`BLOCKED: marrowd binary not found at ${opts.marrowd}`);
    process.exit(3);
  }
  if (!existsSync(opts.chromium)) {
    console.error(`BLOCKED: pinned Chromium binary not found at ${opts.chromium}`);
    process.exit(3);
  }

  if (cid.endsWith('.repro.json') || existsSync(cid)) {
    await replayShrunkWitnessFile(resolve(cid), opts.marrowd, opts.chromium, opts.out);
    return;
  }

  if (cid === 'pqa_probe' || /^s\d{2}_a\d{2}$/.test(cid) || /^mh_\d{2}_/.test(cid)) {
    await replayDomMoveCase(cid, opts.marrowd, opts.chromium, opts.out);
    return;
  }

  if (replayFamilyCase(cid, opts.marrow, opts.marrowd, opts.chromium, opts.out)) {
    return;
  }

  if (replayFourLibCase(cid, opts.marrowd, opts.chromium, opts.out)) {
    return;
  }

  console.error(`BLOCKED: Unrecognized case identifier '${cid}'. Supported: s00_a00..s48_a29, mh_01_.., pqa_probe, ic_*, dom2_*, ev3_*, st4_*, ep5_*, intl:<id>, encoding:<id>, shape:<id>, raster:<id>, bt1_*, or path to *.repro.json`);
  process.exit(3);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
