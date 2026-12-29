#!/usr/bin/env node
// Live Tier 2 Marrow vs pinned Headless Chromium parity runner for the
// Section 2 49-state / 1,470-pair DOM Moves pilot (+ multi-history & P/Q/A probe).
// Requires ONLY Marrow and pinned Chromium (no Lightpanda dependency).

import { createServer } from 'node:http';
import http from 'node:http';
import { once } from 'node:events';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { CdpClient } from '../../bench/compare/lib/cdp.mjs';
import { getFreePort, spawnTracked, killTree } from '../../bench/compare/lib/engines.mjs';
import { collectTreePids, sha256 } from '../../bench/compare/lib/metrics.mjs';
import { evalObserved } from './observe.mjs';
import { generateTrace } from './dom_moves_trace.mjs';

function parseArgs(argv) {
  const opts = {
    tracePath: null,
    baseMarrowd: null,
    candidateMarrowd: null,
    chromium: process.env.CHROMIUM || '/usr/local/bin/chrome-headless-shell',
    outPath: null,
    batchSize: 49,
    maxMismatchDetails: 40,
    expectBaselineFail: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--trace') opts.tracePath = argv[++i];
    else if (a === '--base-marrowd') opts.baseMarrowd = argv[++i];
    else if (a === '--candidate-marrowd') opts.candidateMarrowd = argv[++i];
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.outPath = argv[++i];
    else if (a === '--batch-size') opts.batchSize = Number(argv[++i]);
    else if (a === '--max-mismatches') opts.maxMismatchDetails = Number(argv[++i]);
    else if (a === '--expect-baseline-fail') opts.expectBaselineFail = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

function getJson(url) {
  return new Promise((resolveJson, reject) => {
    const req = http.get(url, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode} from ${url}: ${body.slice(0, 200)}`));
        }
        try { resolveJson(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

function inspectProcessTree(rootPid) {
  const pids = [...collectTreePids([rootPid])].sort((a, b) => a - b);
  const procs = [];
  for (const pid of pids) {
    let exe = null;
    let cmdline = null;
    try { exe = readlinkSync(`/proc/${pid}/exe`); } catch {}
    try { cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+/g, ' ').trim(); } catch {}
    procs.push({ pid, exe, cmdline });
  }
  return procs;
}

async function launchMarrowTier2(marrowdBin, role) {
  const absBin = resolve(marrowdBin);
  if (!existsSync(absBin)) throw new Error(`Missing ${role} marrowd binary: ${absBin}`);
  const realBin = realpathSync(absBin);
  const binHash = sha256(readFileSync(absBin));
  const workDir = mkdtempSync(`${tmpdir()}/marrow-verify-${role}-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  // Explicitly force native Tier 2: zero Tier 3 env vars, zero auto-escalate flags.
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  };
  const args = ['--socket', socket, '--vault', vault, '--cdp-port', String(port)];
  const proc = spawnTracked(absBin, args, env);
  let cdp = null;
  try {
    const cdpFile = `${socket}.cdp`;
    for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) {
      await sleep(10);
    }
    if (!existsSync(cdpFile)) throw new Error(`${role} marrowd failed to start: ${proc.err}`);
    const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
    const token = cdpUrl.pathname.split('/')[1];
    const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    if (!String(ver.Browser || '').startsWith('Marrow/')) {
      throw new Error(`${role} CDP version is not Marrow: ${JSON.stringify(ver)}`);
    }
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    const tree = inspectProcessTree(proc.pid);
    if (tree.length !== 1 || tree[0].pid !== proc.pid || tree[0].exe !== realBin) {
      throw new Error(`Tier 2 process-tree assertion failed on ${role}: expected single native process ${realBin}, got ${JSON.stringify(tree)}`);
    }
    return {
      role,
      kind: 'marrow-tier2',
      binaryPath: absBin,
      realpath: realBin,
      sha256: binHash,
      args,
      pid: proc.pid,
      port,
      profileDir: workDir,
      cdpVersion: ver.Browser,
      initialTree: tree,
      cdp,
      checkTree: () => inspectProcessTree(proc.pid),
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(workDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

async function launchPinnedChromium(chromiumBin) {
  const absBin = resolve(chromiumBin);
  if (!existsSync(absBin)) throw new Error(`Missing pinned Chromium binary: ${absBin}`);
  const realBin = realpathSync(absBin);
  const binHash = sha256(readFileSync(absBin));
  const workDir = mkdtempSync(`${tmpdir()}/marrow-verify-chromium-`);
  const port = await getFreePort();
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
  };
  const flags = [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--metrics-recording-only',
    '--no-first-run',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${workDir}/profile`,
  ];
  const proc = spawnTracked(absBin, flags, env);
  let cdp = null;
  try {
    let ver = null;
    for (let i = 0; i < 400 && proc.exitCode === null; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(15); }
    }
    if (!ver) throw new Error(`Pinned Chromium failed to start: ${proc.err}`);
    if (!/Chrome/i.test(String(ver.Browser || ''))) {
      throw new Error(`Chromium CDP version unexpected: ${JSON.stringify(ver)}`);
    }
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'chromium',
      kind: 'chromium',
      binaryPath: absBin,
      realpath: realBin,
      sha256: binHash,
      flags,
      pid: proc.pid,
      port,
      profileDir: workDir,
      cdpVersion: ver.Browser,
      initialTree: inspectProcessTree(proc.pid),
      cdp,
      checkTree: () => inspectProcessTree(proc.pid),
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(workDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

async function openFreshSession(cdp, url) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.navigate(url, sessionId);
  return { browserContextId, targetId, sessionId };
}

function buildProbeTakeRecordsFn() {
  return `() => {
    const root = document.createElement("div");
    const [p, q, a] = ["P", "Q", "A"].map(id => {
      const e = document.createElement("div");
      e.id = id;
      return e;
    });
    document.body.appendChild(root);
    root.appendChild(p);
    root.appendChild(q);
    p.appendChild(a);
    const observer = new MutationObserver(() => {});
    observer.observe(root, { childList: true, subtree: true });
    try {
      const returned = q.appendChild(a);
      const records = Array.from(observer.takeRecords(), r => [
        r.target.id,
        Array.from(r.removedNodes, n => n.id),
        Array.from(r.addedNodes, n => n.id),
        r.previousSibling ? r.previousSibling.id : null,
        r.nextSibling ? r.nextSibling.id : null
      ]);
      return [returned === a, a.parentNode === q, p.firstChild === null, records];
    } finally {
      observer.disconnect();
      root.remove();
    }
  }`;
}

function buildProbeCallbackFn() {
  return `async () => {
    const root = document.createElement("div");
    const [p, q, a] = ["P", "Q", "A"].map(id => {
      const e = document.createElement("div");
      e.id = id;
      return e;
    });
    document.body.appendChild(root);
    root.appendChild(p);
    root.appendChild(q);
    p.appendChild(a);
    const deliveries = [];
    const observer = new MutationObserver((recs) => {
      deliveries.push(Array.from(recs, r => [
        r.target.id,
        Array.from(r.removedNodes, n => n.id),
        Array.from(r.addedNodes, n => n.id),
        r.previousSibling ? r.previousSibling.id : null,
        r.nextSibling ? r.nextSibling.id : null
      ]));
    });
    observer.observe(root, { childList: true, subtree: true });
    try {
      const returned = q.appendChild(a);
      await Promise.resolve();
      await Promise.resolve();
      return [returned === a, a.parentNode === q, p.firstChild === null, deliveries];
    } finally {
      observer.disconnect();
      root.remove();
    }
  }`;
}

function buildBatchRunnerFn(casesBatch, mode) {
  const payload = JSON.stringify(casesBatch);
  const isCallback = mode === 'callback';
  return `${isCallback ? 'async ' : ''}() => {
    const cases = ${payload};
    const out = [];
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
      attributeName: r.attributeName,
      attributeNamespace: r.attributeNamespace,
      oldValue: r.oldValue,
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
      if (cur !== null) res.push('CYCLE_OR_OVERFLOW');
      return res;
    };
    for (let ci = 0; ci < cases.length; ci++) {
      const tc = cases[ci];
      if (document.body.childNodes.length !== 0) {
        throw new Error('Contaminated document.body before case ' + tc.caseId);
      }
      const root = document.createElement('div');
      root.id = 'ROOT';
      const m = {};
      const nodeToName = new Map();
      nodeToName.set(root, 'ROOT');
      for (let i = 0; i < names.length; i++) {
        const el = document.createElement('div');
        el.id = names[i];
        m[names[i]] = el;
        nodeToName.set(el, names[i]);
      }
      document.body.appendChild(root);
      root.appendChild(m.P);
      root.appendChild(m.Q);
      for (let si = 0; si < tc.setup.length; si++) {
        execAction(m, tc.setup[si]);
      }
      // Validate starting state BEFORE attaching observers.
      const gotStartP = readChildren(m.P, nodeToName);
      const gotStartQ = readChildren(m.Q, nodeToName);
      const startOk = gotStartP.length === tc.startP.length
        && gotStartQ.length === tc.startQ.length
        && gotStartP.every((x, idx) => x === tc.startP[idx])
        && gotStartQ.every((x, idx) => x === tc.startQ[idx]);
      if (!startOk) {
        root.remove();
        out.push({
          caseId: tc.caseId,
          setupFailed: { gotStartP, gotStartQ, wantStartP: tc.startP, wantStartQ: tc.startQ },
          actResult: null,
          children: null,
          links: null,
          deliveryCount: null,
          records: null,
        });
        continue;
      }
      const deliveries = [];
      const observer = new MutationObserver((list) => {
        deliveries.push(Array.from(list, r => snapRec(r, nodeToName)));
      });
      observer.observe(m.P, { childList: true });
      observer.observe(m.Q, { childList: true });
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
            code: (typeof DOMException !== 'undefined' && err instanceof DOMException) ? err.code : null,
          };
        }
        let observedRecords;
        let deliveryCount = null;
        ${isCallback ? `
        await Promise.resolve();
        await Promise.resolve();
        deliveryCount = deliveries.length;
        observedRecords = deliveries;
        ` : `
        observedRecords = Array.from(observer.takeRecords(), r => snapRec(r, nodeToName));
        `}
        const links = {};
        for (let i = 0; i < names.length; i++) {
          const nm = names[i];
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
        out.push({
          caseId: tc.caseId,
          actResult,
          children: {
            P: readChildren(m.P, nodeToName),
            Q: readChildren(m.Q, nodeToName),
            P_childNodes: Array.from(m.P.childNodes, n => idOfNode(n, nodeToName)),
            Q_childNodes: Array.from(m.Q.childNodes, n => idOfNode(n, nodeToName)),
          },
          links,
          deliveryCount,
          records: observedRecords,
        });
      } finally {
        observer.disconnect();
        root.remove();
      }
    }
    return out;
  }`;
}

// Decode a lossless encoded AST value back into a canonical JS structure ONLY for structured diffing,
// while preserving lossless tags verbatim for special values (undef, hole, -0, NaN, infinities, bigint, error, node).
function decodeForDisplay(ast) {
  if (!ast || typeof ast !== 'object') return ast;
  switch (ast.$t) {
    case 'null': return null;
    case 'bool': return ast.v;
    case 'str': return ast.v;
    case 'num': return 'special' in ast ? { $num: ast.special } : ast.v;
    case 'undef': return { $undef: true };
    case 'hole': return { $hole: true };
    case 'bigint': return { $bigint: ast.v };
    case 'array': return ast.items.map(decodeForDisplay);
    case 'obj': {
      const o = {};
      for (const [k, v] of ast.entries) o[k] = decodeForDisplay(v);
      return o;
    }
    default: return ast;
  }
}

async function runSuiteOnEngine(engine, url, trace, batchSize) {
  const t0 = performance.now();
  // 1. Exact P, Q, A probe (separate sessions for takeRecords vs callback)
  const sProbe1 = await openFreshSession(engine.cdp, url);
  const probeTakeRecords = await evalObserved(engine.cdp, sProbe1.sessionId, buildProbeTakeRecordsFn());

  const sProbe2 = await openFreshSession(engine.cdp, url);
  const probeCallback = await evalObserved(engine.cdp, sProbe2.sessionId, buildProbeCallbackFn());

  // 2. Canonical 1,470 pairs + multi-history (immediate takeRecords run)
  const sImm = await openFreshSession(engine.cdp, url);
  const allCases = [...trace.canonicalCases, ...trace.multiHistoryCases];
  const immediateResults = new Map();
  for (let i = 0; i < allCases.length; i += batchSize) {
    const slice = allCases.slice(i, i + batchSize);
    const enc = await evalObserved(engine.cdp, sImm.sessionId, buildBatchRunnerFn(slice, 'takeRecords'), { timeoutMs: 60000 });
    if (enc.$outcome !== 'return') {
      throw new Error(`${engine.role} takeRecords batch ${i} failed: ${JSON.stringify(enc)}`);
    }
    for (const itemAst of enc.value.items) {
      const decoded = decodeForDisplay(itemAst);
      immediateResults.set(decoded.caseId, { ast: itemAst, decoded });
    }
  }

  // 3. Canonical 1,470 pairs + multi-history (SEPARATE async callback run — never calls takeRecords!)
  const sCb = await openFreshSession(engine.cdp, url);
  const callbackResults = new Map();
  for (let i = 0; i < allCases.length; i += batchSize) {
    const slice = allCases.slice(i, i + batchSize);
    const enc = await evalObserved(engine.cdp, sCb.sessionId, buildBatchRunnerFn(slice, 'callback'), { timeoutMs: 60000 });
    if (enc.$outcome !== 'resolve') {
      throw new Error(`${engine.role} callback batch ${i} failed: ${JSON.stringify(enc)}`);
    }
    for (const itemAst of enc.value.items) {
      const decoded = decodeForDisplay(itemAst);
      callbackResults.set(decoded.caseId, { ast: itemAst, decoded });
    }
  }

  // Verify post-run process tree is still strictly the single native marrowd process (0 children, 0 Tier-3 Chromium)!
  const finalTree = engine.checkTree();
  if (engine.kind === 'marrow-tier2') {
    if (finalTree.length !== 1 || finalTree[0].pid !== engine.pid || finalTree[0].exe !== engine.realpath) {
      throw new Error(`Post-run Tier 2 violation on ${engine.role}: expected single native process ${engine.realpath}, got ${JSON.stringify(finalTree)}`);
    }
    const exeBase = basename(finalTree[0].exe || '').toLowerCase();
    if (exeBase.includes('chrome') || exeBase.includes('chromium')) {
      throw new Error(`Post-run Tier 2 violation on ${engine.role}: unexpected executable basename ${exeBase}`);
    }
  }

  return {
    role: engine.role,
    kind: engine.kind,
    binaryPath: engine.binaryPath,
    realpath: engine.realpath,
    sha256: engine.sha256,
    pid: engine.pid,
    port: engine.port,
    cdpVersion: engine.cdpVersion,
    flags: engine.flags || engine.args,
    initialTree: engine.initialTree,
    finalTree,
    elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
    probeTakeRecords: { ast: probeTakeRecords, decoded: decodeForDisplay(probeTakeRecords.value) },
    probeCallback: { ast: probeCallback, decoded: decodeForDisplay(probeCallback.value) },
    immediateResults,
    callbackResults,
  };
}

function buildExpectedCaseObservation(tc, mode) {
  const exp = tc.expected;
  const actResult = exp.accepted
    ? { ok: true, returned: tc.action.leaf, returnedSameRef: true }
    : { ok: false, errorName: exp.errorName, isDOMException: true, code: 8 };
  const p = exp.nextP;
  const q = exp.nextQ;
  const links = {
    P: {
      parentNode: 'ROOT',
      firstChild: p.length ? p[0] : null,
      lastChild: p.length ? p[p.length - 1] : null,
      previousSibling: null,
      nextSibling: 'Q',
      isConnected: true,
    },
    Q: {
      parentNode: 'ROOT',
      firstChild: q.length ? q[0] : null,
      lastChild: q.length ? q[q.length - 1] : null,
      previousSibling: 'P',
      nextSibling: null,
      isConnected: true,
    },
  };
  for (const leaf of ['A', 'B', 'C']) {
    const ip = p.indexOf(leaf);
    const iq = q.indexOf(leaf);
    if (ip >= 0) {
      links[leaf] = {
        parentNode: 'P',
        firstChild: null,
        lastChild: null,
        previousSibling: ip > 0 ? p[ip - 1] : null,
        nextSibling: ip + 1 < p.length ? p[ip + 1] : null,
        isConnected: true,
      };
    } else if (iq >= 0) {
      links[leaf] = {
        parentNode: 'Q',
        firstChild: null,
        lastChild: null,
        previousSibling: iq > 0 ? q[iq - 1] : null,
        nextSibling: iq + 1 < q.length ? q[iq + 1] : null,
        isConnected: true,
      };
    } else {
      links[leaf] = {
        parentNode: null,
        firstChild: null,
        lastChild: null,
        previousSibling: null,
        nextSibling: null,
        isConnected: false,
      };
    }
  }
  const records = exp.records.map(r => ({
    target: r.target,
    type: r.type,
    addedNodes: r.addedNodes,
    removedNodes: r.removedNodes,
    previousSibling: r.previousSibling,
    nextSibling: r.nextSibling,
    attributeName: null,
    attributeNamespace: null,
    oldValue: null,
  }));
  return {
    caseId: tc.caseId,
    actResult,
    children: { P: p, Q: q, P_childNodes: p, Q_childNodes: q },
    links,
    deliveryCount: mode === 'callback' ? (records.length > 0 ? 1 : 0) : null,
    records: mode === 'callback' ? (records.length > 0 ? [records] : []) : records,
  };
}

function compareMapAgainstTarget(cases, gotMap, targetFn, maxDetails) {
  let matched = 0;
  let mismatched = 0;
  const details = [];
  const byCategory = {};
  for (const tc of cases) {
    const gotEntry = gotMap.get(tc.caseId);
    const want = targetFn(tc);
    if (!gotEntry) {
      mismatched++;
      byCategory.missing = (byCategory.missing || 0) + 1;
      if (details.length < maxDetails) details.push({ caseId: tc.caseId, reason: 'missing_case' });
      continue;
    }
    const got = gotEntry.decoded;
    const gotStr = JSON.stringify(got);
    const wantStr = JSON.stringify(want);
    if (gotStr === wantStr) {
      matched++;
    } else {
      mismatched++;
      const diffs = [];
      if (got.setupFailed) diffs.push('setupFailed');
      if (JSON.stringify(got.actResult) !== JSON.stringify(want.actResult)) diffs.push('actResult');
      if (JSON.stringify(got.children) !== JSON.stringify(want.children)) diffs.push('children');
      if (JSON.stringify(got.links) !== JSON.stringify(want.links)) diffs.push('links');
      if (got.deliveryCount !== want.deliveryCount) diffs.push('deliveryCount');
      if (JSON.stringify(got.records) !== JSON.stringify(want.records)) diffs.push('records');
      const cat = diffs.join('+') || 'other';
      byCategory[cat] = (byCategory[cat] || 0) + 1;
      if (details.length < maxDetails) {
        details.push({
          caseId: tc.caseId,
          kind: tc.kind,
          stateKey: tc.stateKey,
          action: tc.action.label,
          diffs,
          got,
          want,
        });
      }
    }
  }
  return { total: cases.length, matched, mismatched, byCategory, details };
}

function compareEnginePair(trace, subjectRun, refRun, maxDetails) {
  const probeImmMatch = JSON.stringify(subjectRun.probeTakeRecords.decoded) === JSON.stringify(refRun.probeTakeRecords.decoded);
  const probeCbMatch = JSON.stringify(subjectRun.probeCallback.decoded) === JSON.stringify(refRun.probeCallback.decoded);

  const canonicalImm = compareMapAgainstTarget(
    trace.canonicalCases,
    subjectRun.immediateResults,
    tc => refRun.immediateResults.get(tc.caseId)?.decoded,
    maxDetails
  );
  const canonicalCb = compareMapAgainstTarget(
    trace.canonicalCases,
    subjectRun.callbackResults,
    tc => refRun.callbackResults.get(tc.caseId)?.decoded,
    maxDetails
  );
  const mhImm = compareMapAgainstTarget(
    trace.multiHistoryCases,
    subjectRun.immediateResults,
    tc => refRun.immediateResults.get(tc.caseId)?.decoded,
    maxDetails
  );
  const mhCb = compareMapAgainstTarget(
    trace.multiHistoryCases,
    subjectRun.callbackResults,
    tc => refRun.callbackResults.get(tc.caseId)?.decoded,
    maxDetails
  );

  const allPass = probeImmMatch && probeCbMatch
    && canonicalImm.mismatched === 0
    && canonicalCb.mismatched === 0
    && mhImm.mismatched === 0
    && mhCb.mismatched === 0;

  return {
    allPass,
    probe: {
      takeRecordsMatch: probeImmMatch,
      callbackMatch: probeCbMatch,
      subjectTakeRecords: subjectRun.probeTakeRecords.decoded,
      refTakeRecords: refRun.probeTakeRecords.decoded,
      subjectCallback: subjectRun.probeCallback.decoded,
      refCallback: refRun.probeCallback.decoded,
    },
    canonical_takeRecords: canonicalImm,
    canonical_callback: canonicalCb,
    multiHistory_takeRecords: mhImm,
    multiHistory_callback: mhCb,
  };
}

function compareEngineVsSpec(trace, run, maxDetails) {
  const canonicalImm = compareMapAgainstTarget(
    trace.canonicalCases,
    run.immediateResults,
    tc => buildExpectedCaseObservation(tc, 'takeRecords'),
    maxDetails
  );
  const canonicalCb = compareMapAgainstTarget(
    trace.canonicalCases,
    run.callbackResults,
    tc => buildExpectedCaseObservation(tc, 'callback'),
    maxDetails
  );
  const mhImm = compareMapAgainstTarget(
    trace.multiHistoryCases,
    run.immediateResults,
    tc => buildExpectedCaseObservation(tc, 'takeRecords'),
    maxDetails
  );
  const mhCb = compareMapAgainstTarget(
    trace.multiHistoryCases,
    run.callbackResults,
    tc => buildExpectedCaseObservation(tc, 'callback'),
    maxDetails
  );
  const wantProbeImm = [true, true, true, [['P', ['A'], [], null, null], ['Q', [], ['A'], null, null]]];
  const wantProbeCb = [true, true, true, [[['P', ['A'], [], null, null], ['Q', [], ['A'], null, null]]]];
  const probeImmMatch = JSON.stringify(run.probeTakeRecords.decoded) === JSON.stringify(wantProbeImm);
  const probeCbMatch = JSON.stringify(run.probeCallback.decoded) === JSON.stringify(wantProbeCb);
  return {
    allPass: probeImmMatch && probeCbMatch && canonicalImm.mismatched === 0 && canonicalCb.mismatched === 0 && mhImm.mismatched === 0 && mhCb.mismatched === 0,
    probeImmMatch,
    probeCbMatch,
    canonical_takeRecords: canonicalImm,
    canonical_callback: canonicalCb,
    multiHistory_takeRecords: mhImm,
    multiHistory_callback: mhCb,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.baseMarrowd && !opts.candidateMarrowd) {
    throw new Error('Must pass at least --base-marrowd or --candidate-marrowd');
  }

  let trace;
  if (opts.tracePath) {
    trace = JSON.parse(readFileSync(opts.tracePath, 'utf8'));
    const { traceSha256, ...rest } = trace;
    const recomputed = sha256(Buffer.from(JSON.stringify(rest), 'utf8'));
    if (recomputed !== traceSha256) {
      throw new Error(`Trace SHA-256 mismatch: file=${traceSha256}, recomputed=${recomputed}`);
    }
  } else {
    trace = generateTrace();
  }

  const fixtureBuf = Buffer.from(trace.fixtureHtml, 'utf8');
  if (sha256(fixtureBuf) !== trace.fixtureSha256) {
    throw new Error('Fixture SHA-256 mismatch against trace');
  }

  const srv = createServer((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': fixtureBuf.length,
    });
    res.end(fixtureBuf);
  });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const url = `http://127.0.0.1:${srv.address().port}/fixture.html`;

  const engines = [];
  const runs = {};
  try {
    // Launch Chromium independently on its own port/profile/process tree.
    const chromium = await launchPinnedChromium(opts.chromium);
    engines.push(chromium);
    runs.chromium = await runSuiteOnEngine(chromium, url, trace, opts.batchSize);

    if (opts.baseMarrowd) {
      const base = await launchMarrowTier2(opts.baseMarrowd, 'baseline_tier2');
      engines.push(base);
      runs.baseline_tier2 = await runSuiteOnEngine(base, url, trace, opts.batchSize);
    }

    if (opts.candidateMarrowd) {
      const cand = await launchMarrowTier2(opts.candidateMarrowd, 'candidate_tier2');
      engines.push(cand);
      if (opts.baseMarrowd && resolve(opts.baseMarrowd) === resolve(opts.candidateMarrowd)) {
        throw new Error('Refusing to run identical binary path as both baseline and candidate');
      }
      runs.candidate_tier2 = await runSuiteOnEngine(cand, url, trace, opts.batchSize);
    }
  } finally {
    for (const e of engines) {
      try { await e.stop(); } catch {}
    }
    srv.close();
  }

  // Build report without duplicating the full 1,470 raw maps unless needed; keep full counts + mismatch details.
  const summarizeRun = (r) => ({
    role: r.role,
    kind: r.kind,
    binaryPath: r.binaryPath,
    realpath: r.realpath,
    sha256: r.sha256,
    pid: r.pid,
    port: r.port,
    cdpVersion: r.cdpVersion,
    flags: r.flags,
    initialTree: r.initialTree,
    finalTree: r.finalTree,
    elapsedMs: r.elapsedMs,
    probeTakeRecords: r.probeTakeRecords.decoded,
    probeCallback: r.probeCallback.decoded,
  });

  const comparisons = {
    chromium_vs_whatwg_reference: compareEngineVsSpec(trace, runs.chromium, opts.maxMismatchDetails),
  };
  if (runs.baseline_tier2) {
    comparisons.baseline_vs_chromium = compareEnginePair(trace, runs.baseline_tier2, runs.chromium, opts.maxMismatchDetails);
    comparisons.baseline_vs_whatwg_reference = compareEngineVsSpec(trace, runs.baseline_tier2, opts.maxMismatchDetails);
  }
  if (runs.candidate_tier2) {
    comparisons.candidate_vs_chromium = compareEnginePair(trace, runs.candidate_tier2, runs.chromium, opts.maxMismatchDetails);
    comparisons.candidate_vs_whatwg_reference = compareEngineVsSpec(trace, runs.candidate_tier2, opts.maxMismatchDetails);
  }

  const report = {
    schemaVersion: 'marrow.verify.dom_moves_parity_report.v1',
    timestamp: new Date().toISOString(),
    traceMeta: {
      schemaVersion: trace.schemaVersion,
      fixtureId: trace.fixtureId,
      fixtureSha256: trace.fixtureSha256,
      traceSha256: trace.traceSha256,
      stats: trace.stats,
      multiHistoryCount: trace.multiHistoryCases.length,
    },
    engines: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, summarizeRun(v)])),
    comparisons,
  };

  if (opts.outPath) {
    mkdirSync(dirname(opts.outPath), { recursive: true });
    writeFileSync(opts.outPath, JSON.stringify(report, null, 2) + '\n');
  }

  const compact = {
    traceSha256: trace.traceSha256,
    chromium_vs_whatwg_pass: comparisons.chromium_vs_whatwg_reference.allPass,
    baseline_vs_chromium: comparisons.baseline_vs_chromium ? {
      allPass: comparisons.baseline_vs_chromium.allPass,
      probe: {
        takeRecordsMatch: comparisons.baseline_vs_chromium.probe.takeRecordsMatch,
        callbackMatch: comparisons.baseline_vs_chromium.probe.callbackMatch,
      },
      canonical_takeRecords: `${comparisons.baseline_vs_chromium.canonical_takeRecords.matched}/${comparisons.baseline_vs_chromium.canonical_takeRecords.total} (mismatched=${comparisons.baseline_vs_chromium.canonical_takeRecords.mismatched}, categories=${JSON.stringify(comparisons.baseline_vs_chromium.canonical_takeRecords.byCategory)})`,
      canonical_callback: `${comparisons.baseline_vs_chromium.canonical_callback.matched}/${comparisons.baseline_vs_chromium.canonical_callback.total} (mismatched=${comparisons.baseline_vs_chromium.canonical_callback.mismatched}, categories=${JSON.stringify(comparisons.baseline_vs_chromium.canonical_callback.byCategory)})`,
      multiHistory_takeRecords: `${comparisons.baseline_vs_chromium.multiHistory_takeRecords.matched}/${comparisons.baseline_vs_chromium.multiHistory_takeRecords.total}`,
      multiHistory_callback: `${comparisons.baseline_vs_chromium.multiHistory_callback.matched}/${comparisons.baseline_vs_chromium.multiHistory_callback.total}`,
    } : null,
    candidate_vs_chromium: comparisons.candidate_vs_chromium ? {
      allPass: comparisons.candidate_vs_chromium.allPass,
      probe: {
        takeRecordsMatch: comparisons.candidate_vs_chromium.probe.takeRecordsMatch,
        callbackMatch: comparisons.candidate_vs_chromium.probe.callbackMatch,
      },
      canonical_takeRecords: `${comparisons.candidate_vs_chromium.canonical_takeRecords.matched}/${comparisons.candidate_vs_chromium.canonical_takeRecords.total} (mismatched=${comparisons.candidate_vs_chromium.canonical_takeRecords.mismatched}, categories=${JSON.stringify(comparisons.candidate_vs_chromium.canonical_takeRecords.byCategory)})`,
      canonical_callback: `${comparisons.candidate_vs_chromium.canonical_callback.matched}/${comparisons.candidate_vs_chromium.canonical_callback.total} (mismatched=${comparisons.candidate_vs_chromium.canonical_callback.mismatched}, categories=${JSON.stringify(comparisons.candidate_vs_chromium.canonical_callback.byCategory)})`,
      multiHistory_takeRecords: `${comparisons.candidate_vs_chromium.multiHistory_takeRecords.matched}/${comparisons.candidate_vs_chromium.multiHistory_takeRecords.total}`,
      multiHistory_callback: `${comparisons.candidate_vs_chromium.multiHistory_callback.matched}/${comparisons.candidate_vs_chromium.multiHistory_callback.total}`,
    } : null,
  };
  console.log(JSON.stringify(compact, null, 2));

  // Exit nonzero if Chromium disagrees with WHATWG reference, OR if candidate fails, OR if only baseline ran and failed (unless --expect-baseline-fail).
  if (!comparisons.chromium_vs_whatwg_reference.allPass) {
    console.error('FAIL: Pinned Chromium disagreed with WHATWG reference!');
    process.exit(1);
  }
  if (comparisons.candidate_vs_chromium && !comparisons.candidate_vs_chromium.allPass) {
    console.error('FAIL: Candidate Tier 2 disagreed with pinned Chromium!');
    process.exit(1);
  }
  if (!comparisons.candidate_vs_chromium && comparisons.baseline_vs_chromium && !comparisons.baseline_vs_chromium.allPass && !opts.expectBaselineFail) {
    console.error('FAIL: Baseline Tier 2 disagreed with pinned Chromium!');
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
