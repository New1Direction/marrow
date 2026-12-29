#!/usr/bin/env node
// Family 4: Live Tier 2 Marrow vs pinned Headless Chromium parity suite
// for State & Isolation:
// - Cookies & localStorage/sessionStorage isolation by origin (127.0.0.1 vs localhost) + HTTP request ledger
// - HttpOnly cookie redaction from document.cookie while still sent on HTTP requests
// - Independent browser contexts (Target.createBrowserContext)
// - IndexedDB commit & abort transactions
// - Marrow Checkpoint fork/restore downstream parity: replay identical common prefix into fresh
//   Chromium context and run identical suffix after Marrow checkpoint restore & fork!
// - Marrow native contract checks: idempotent retries (--idempotency-key + conflict -32009),
//   stale lease rejection (-32018 + lease_token redaction), and policy enforcement (-32016).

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
  runMarrowCli,
  runObservedCase,
  startFixtureServer,
  summarizeEngineMeta,
  writeReport,
} from './lib/harness.mjs';

function makeHtml(title, body = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

async function runBrowserParityCases(engine, srv) {
  const results = new Map();

  // Case 1: Origin isolation (127.0.0.1 vs localhost) + HttpOnly cookie redaction + independent HTTP ledger!
  srv.clearRequests();
  const sess = await openFreshSession(engine.cdp, srv.hostUrl('127.0.0.1', '/set-cookies'));
  try {
    const o1 = await runObservedCase(engine.cdp, sess.sessionId, `async () => {
      localStorage.setItem('origin_k', 'from_127');
      sessionStorage.setItem('sess_k', 's_127');
      document.cookie = 'js_c=alpha; path=/';
      const r = await fetch('/echo-cookie');
      const echoed = await r.json();
      return {
        docCookie: document.cookie,
        ls: localStorage.getItem('origin_k'),
        ss: sessionStorage.getItem('sess_k'),
        serverSawCookie: echoed.cookie,
      };
    }`);
    await engine.cdp.navigate(srv.hostUrl('localhost', '/blank'), sess.sessionId);
    const o2 = await runObservedCase(engine.cdp, sess.sessionId, `async () => {
      const r = await fetch('/echo-cookie');
      const echoed = await r.json();
      return {
        docCookie: document.cookie,
        ls: localStorage.getItem('origin_k'),
        ss: sessionStorage.getItem('sess_k'),
        serverSawCookie: echoed.cookie,
      };
    }`);
    results.set('st4_01_origin_isolation_httponly_and_http_ledger', {
      raw: { o1: o1.raw, o2: o2.raw },
      decoded: { origin_127: o1.decoded, origin_localhost: o2.decoded },
    });
  } finally {
    await sess.close();
  }

  // Case 2: Independent browser contexts (Context A state NEVER leaks into Context B)
  const ctxA = await openFreshSession(engine.cdp, srv.url('/blank'));
  const ctxB = await openFreshSession(engine.cdp, srv.url('/blank'));
  try {
    await runObservedCase(engine.cdp, ctxA.sessionId, `() => {
      localStorage.setItem('iso_k', 'ctxA_val');
      sessionStorage.setItem('iso_s', 'ctxA_sess');
      document.cookie = 'ctx_c=fromA; path=/';
      return 'set';
    }`);
    const obsA = await runObservedCase(engine.cdp, ctxA.sessionId, `() => ({
      ls: localStorage.getItem('iso_k'),
      ss: sessionStorage.getItem('iso_s'),
      ck: document.cookie,
    })`);
    const obsB = await runObservedCase(engine.cdp, ctxB.sessionId, `() => ({
      ls: localStorage.getItem('iso_k'),
      ss: sessionStorage.getItem('iso_s'),
      ck: document.cookie,
    })`);
    results.set('st4_02_independent_browser_contexts', {
      raw: { a: obsA.raw, b: obsB.raw },
      decoded: { ctxA: obsA.decoded, ctxB: obsB.decoded },
    });
  } finally {
    await ctxA.close();
    await ctxB.close();
  }

  // Case 3: IndexedDB commit & abort transactions
  const sIdb = await openFreshSession(engine.cdp, srv.url('/blank'));
  try {
    const idbObs = await runObservedCase(engine.cdp, sIdb.sessionId, `async () => {
      const openDb = () => new Promise((resolve, reject) => {
        const req = indexedDB.open('verify_f4_db', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const db = await openDb();
      // 1. Committed transaction
      await new Promise((resolve, reject) => {
        const tx = db.transaction('items', 'readwrite');
        tx.objectStore('items').put({ id: 'k1', val: 'committed-1' });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(new Error('unexpected abort'));
      });
      // 2. Aborted transaction MUST roll back both put('k2') and overwrite('k1')!
      await new Promise((resolve) => {
        const tx = db.transaction('items', 'readwrite');
        tx.objectStore('items').put({ id: 'k2', val: 'should-rollback' });
        tx.objectStore('items').put({ id: 'k1', val: 'overwritten-rollback' });
        tx.onabort = () => resolve();
        tx.abort();
      });
      // 3. Read final state in a fresh readonly transaction
      const [r1, r2] = await new Promise((resolve, reject) => {
        const tx = db.transaction('items', 'readonly');
        const st = tx.objectStore('items');
        const g1 = st.get('k1');
        const g2 = st.get('k2');
        tx.oncomplete = () => resolve([g1.result, g2.result]);
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return { r1, r2 };
    }`);
    results.set('st4_03_indexeddb_commit_and_abort', idbObs);
  } finally {
    await sIdb.close();
  }

  return results;
}

const PREFIX_JS = `(() => {
  window.__acc = 10;
  localStorage.setItem('cart', 'apple');
  sessionStorage.setItem('step', 'prefix');
  document.cookie = 'tier=gold; path=/';
  document.getElementById('out').textContent = 'prefix-ready';
  return 'prefix-ok';
})()`;

const SUFFIX_JS = `(() => {
  window.__acc += 5;
  const prevCart = localStorage.getItem('cart');
  localStorage.setItem('cart', prevCart + '+pear');
  document.getElementById('out').textContent = prevCart + ':' + window.__acc;
  return JSON.stringify({
    acc: window.__acc,
    cart: localStorage.getItem('cart'),
    step: sessionStorage.getItem('step'),
    cookie: document.cookie,
    dom: document.getElementById('out').textContent,
  });
})()`;

async function runCheckpointDownstreamParity(marrowBin, marrowEngine, chromiumEngine, srv) {
  const url = srv.url('/cp-app');
  // 1. Run common prefix -> checkpoint -> mutate destructively -> restore & fork -> run suffix in Marrow!
  const pCreate = await runMarrowCli(marrowBin, marrowEngine, ['profile', 'create', '--count', '2']);
  if (!pCreate.ok) throw new Error(`profile create failed: ${pCreate.stderr}`);
  const created = JSON.parse(pCreate.stdout);
  const firstId = created.first || created.id || 1;
  const cpProfile = typeof firstId === 'string' && firstId.startsWith('p') ? firstId : `p${firstId}`;
  const natProfile = typeof firstId === 'string' && firstId.startsWith('p')
    ? `p${Number(firstId.slice(1)) + 1}` : `p${Number(firstId) + 1}`;
  const op = await runMarrowCli(marrowBin, marrowEngine, ['open', cpProfile, url, '--no-snapshot']);
  if (!op.ok) throw new Error(`open ${cpProfile} failed: ${op.stderr}`);
  const pre = await runMarrowCli(marrowBin, marrowEngine, ['act', cpProfile, 'eval', PREFIX_JS]);
  if (!pre.ok) throw new Error(`prefix eval failed: ${pre.stderr}`);

  const cpRes = await runMarrowCli(marrowBin, marrowEngine, ['checkpoint', 'create', cpProfile, '--label', 'f4-base']);
  if (!cpRes.ok) throw new Error(`checkpoint create failed: ${cpRes.stderr}`);
  const cpId = JSON.parse(cpRes.stdout).checkpoint_id;

  // Destructively mutate cpProfile after checkpoint!
  const mut = await runMarrowCli(marrowBin, marrowEngine, ['act', cpProfile, 'eval',
    "window.__acc = 9999; localStorage.setItem('cart','POISON'); sessionStorage.setItem('step','POISON'); document.cookie='tier=POISON; path=/'; document.getElementById('out').textContent='POISON'; 'mut'"]);
  if (!mut.ok) throw new Error(`mutate failed: ${mut.stderr}`);

  // Fork f4_fork from checkpoint AND restore cpProfile from checkpoint!
  const fk = await runMarrowCli(marrowBin, marrowEngine, ['checkpoint', 'fork', cpProfile, cpId, '--into', 'f4_fork', '--speculative', '--net-policy', 'readonly']);
  if (!fk.ok) throw new Error(`checkpoint fork failed: ${fk.stderr}`);
  const rest = await runMarrowCli(marrowBin, marrowEngine, ['checkpoint', 'restore', cpProfile, cpId]);
  if (!rest.ok) throw new Error(`checkpoint restore failed: ${rest.stderr}`);

  // Run identical suffix on BOTH restored cpProfile and forked f4_fork!
  const sufRestored = await runMarrowCli(marrowBin, marrowEngine, ['act', cpProfile, 'eval', SUFFIX_JS]);
  if (!sufRestored.ok) throw new Error(`suffix restored failed: ${sufRestored.stderr}`);
  const sufFork = await runMarrowCli(marrowBin, marrowEngine, ['act', 'f4_fork', 'eval', SUFFIX_JS]);
  if (!sufFork.ok) throw new Error(`suffix fork failed: ${sufFork.stderr}`);

  const mwRestored = JSON.parse(JSON.parse(sufRestored.stdout).value);
  const mwFork = JSON.parse(JSON.parse(sufFork.stdout).value);

  // Clean up speculative branch & checkpoint
  await runMarrowCli(marrowBin, marrowEngine, ['checkpoint', 'discard', 'f4_fork']);
  await runMarrowCli(marrowBin, marrowEngine, ['checkpoint', 'delete', cpId]);

  // 2. Replay IDENTICAL common prefix into fresh Chromium context, then run IDENTICAL suffix!
  const crSess = await openFreshSession(chromiumEngine.cdp, url);
  let crVal;
  try {
    await runObservedCase(chromiumEngine.cdp, crSess.sessionId, `() => ${PREFIX_JS}`);
    const crObs = await runObservedCase(chromiumEngine.cdp, crSess.sessionId, `() => JSON.parse(${SUFFIX_JS})`);
    crVal = crObs.decoded.value;
  } finally {
    await crSess.close();
  }

  return {
    natProfile,
    marrowRestored: { raw: mwRestored, decoded: mwRestored },
    marrowFork: { raw: mwFork, decoded: mwFork },
    chromium: { raw: crVal, decoded: crVal },
  };
}

async function runNativeMarrowContracts(marrowBin, marrowEngine, srv, natProfile) {
  const checks = {};

  // 1. Idempotent retries + conflict rejection (-32009) verified against HTTP server request ledger!
  srv.clearRequests();
  const id1 = await runMarrowCli(marrowBin, marrowEngine, ['fetch', natProfile, 'POST', srv.url('/idem-hit'), '--body', '{"n":1}', '--idempotency-key', 'ik-f4-01']);
  const id2 = await runMarrowCli(marrowBin, marrowEngine, ['fetch', natProfile, 'POST', srv.url('/idem-hit'), '--body', '{"n":1}', '--idempotency-key', 'ik-f4-01']);
  const idConflict = await runMarrowCli(marrowBin, marrowEngine, ['fetch', natProfile, 'POST', srv.url('/idem-hit'), '--body', '{"n":2}', '--idempotency-key', 'ik-f4-01']);
  const postHits = srv.requests.filter(r => r.url === '/idem-hit').length;
  const id2Json = id2.ok ? JSON.parse(id2.stdout) : null;
  checks.idempotency = {
    pass: id1.ok && id2.ok && postHits === 1 && id2Json?.deduplicated === true && !idConflict.ok && (idConflict.stderr + idConflict.stdout).includes('idempotency_conflict'),
    postHits,
    deduplicated: id2Json?.deduplicated ?? null,
    conflictRejected: !idConflict.ok,
  };

  // 2. Exclusive lease + stale/wrong lease rejection (-32018) + token redaction!
  const acq = await runMarrowCli(marrowBin, marrowEngine, ['lease', 'acquire', '--profile', natProfile, '--owner', 'owner-1', '--ttl-ms', '30000']);
  const acqJson = acq.ok ? JSON.parse(acq.stdout) : {};
  const tok = acqJson.lease_token || '';
  const listRes = await runMarrowCli(marrowBin, marrowEngine, ['lease', 'list']);
  const badUse = await runMarrowCli(marrowBin, marrowEngine, ['act', natProfile, 'eval', '1+1', '--lease-token', '00000000000000000000000000000000']);
  const goodUse = await runMarrowCli(marrowBin, marrowEngine, ['act', natProfile, 'eval', '1+1', '--lease-token', tok]);
  const rel = await runMarrowCli(marrowBin, marrowEngine, ['lease', 'release', natProfile, '--token', tok]);
  const listRedacted = tok.length === 32 && !listRes.stdout.includes(tok);
  const errRedacted = tok.length === 32 && !(badUse.stderr + badUse.stdout).includes(tok);
  const staleRejected = !badUse.ok && (badUse.stderr + badUse.stdout).includes('profile_leased');
  checks.leases_and_redaction = {
    pass: acq.ok && listRedacted && errRedacted && staleRejected && goodUse.ok && rel.ok,
    tokenLen: tok.length,
    listRedacted,
    errRedacted,
    staleRejected,
    goodUseOk: goodUse.ok,
    released: rel.ok,
  };

  // 3. Session security policy enforcement (-32016)
  const polSet = await runMarrowCli(marrowBin, marrowEngine, ['policy', 'set', '--profile', natProfile, '--json', '{"deny_methods":["DELETE"]}']);
  const blocked = await runMarrowCli(marrowBin, marrowEngine, ['fetch', natProfile, 'DELETE', srv.url('/idem-hit')]);
  const polClr = await runMarrowCli(marrowBin, marrowEngine, ['policy', 'clear', '--profile', natProfile]);
  checks.security_policy = {
    pass: polSet.ok && !blocked.ok && (blocked.stderr + blocked.stdout).includes('policy_blocked') && polClr.ok,
    blockedDeniedMethod: !blocked.ok,
  };

  checks.allPass = checks.idempotency.pass && checks.leases_and_redaction.pass && checks.security_policy.pass;
  return checks;
}

function parseArgs(argv) {
  const opts = {
    marrowd: null,
    marrow: null,
    chromium: DEFAULT_CHROMIUM,
    out: null,
    discrepancies: resolve('tools/verify/base_discrepancies.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--marrowd') opts.marrowd = argv[++i];
    else if (a === '--marrow') opts.marrow = argv[++i];
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--discrepancies') opts.discrepancies = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.marrowd) throw new Error('Required: --marrowd <path>');
  if (!opts.marrow) opts.marrow = resolve(opts.marrowd, '../marrow');
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const known = loadKnownDiscrepancies(opts.discrepancies, 'family4_state_isolation');
  const srv = await startFixtureServer((req, res, rec) => {
    if (req.url === '/set-cookies') {
      const buf = Buffer.from(makeHtml('Set Cookies', ''), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': [
          'http_secret=topsecret123; Path=/; HttpOnly',
          'vis_c=hello; Path=/',
        ],
        'Content-Length': buf.length,
      });
      res.end(buf);
      return;
    }
    if (req.url === '/echo-cookie') {
      // Normalize cookie pair order cleanly for multi-cookie comparison only if identical pairs
      const pairs = (rec.cookie || '').split(';').map(s => s.trim()).filter(Boolean).sort();
      const buf = Buffer.from(JSON.stringify({ cookie: pairs.join('; ') }), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/cp-app') {
      const buf = Buffer.from(makeHtml('Checkpoint App', '<div id="out">init</div>'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/idem-hit') {
      const buf = Buffer.from(JSON.stringify({ ok: true, hit: rec.seq }), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    const buf = Buffer.from(makeHtml('Blank', ''), 'utf8');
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

    const crRes = await runBrowserParityCases(chromium, srv);
    const mwRes = await runBrowserParityCases(marrow, srv);

    const cpParity = await runCheckpointDownstreamParity(opts.marrow, marrow, chromium, srv);
    mwRes.set('st4_04_checkpoint_restore_downstream_parity', cpParity.marrowRestored);
    crRes.set('st4_04_checkpoint_restore_downstream_parity', cpParity.chromium);
    mwRes.set('st4_05_checkpoint_fork_downstream_parity', cpParity.marrowFork);
    crRes.set('st4_05_checkpoint_fork_downstream_parity', cpParity.chromium);

    const nativeContracts = await runNativeMarrowContracts(opts.marrow, marrow, srv, cpParity.natProfile);

    const allCases = [
      { caseId: 'st4_01_origin_isolation_httponly_and_http_ledger' },
      { caseId: 'st4_02_independent_browser_contexts' },
      { caseId: 'st4_03_indexeddb_commit_and_abort' },
      { caseId: 'st4_04_checkpoint_restore_downstream_parity' },
      { caseId: 'st4_05_checkpoint_fork_downstream_parity' },
    ];

    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-run');
    const crFinalTree = chromium.checkTree();
    const cmp = compareSuiteResults('family4_state_isolation', allCases, mwRes, crRes, known);

    const allPass = cmp.allPass && nativeContracts.allPass;
    const report = {
      schemaVersion: 'marrow.verify.family_parity.v1',
      family: 'family4_state_isolation',
      timestamp: new Date().toISOString(),
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, crFinalTree),
      },
      comparison: cmp,
      nativeContracts,
      allPass,
    };
    writeReport(opts.out, report);
    console.log(JSON.stringify({
      family: 'family4_state_isolation',
      allPass,
      matched: cmp.matched,
      inventoried: cmp.inventoried,
      mismatched: cmp.mismatched,
      total: cmp.total,
      mismatches: cmp.mismatches,
      nativeContracts,
    }, null, 2));
    if (!allPass) process.exit(1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
