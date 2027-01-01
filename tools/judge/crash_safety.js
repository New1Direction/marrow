// Option B Multi-Process Crash-Safety & Cross-Worker Security Gate.
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');

const dir = process.argv[2];
if (!dir) { console.error('usage: crash_safety.js WORKDIR'); process.exit(2); }
const root = __dirname + '/../..';
const KEY = 'crash-safety-gate-master-key-01';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 800)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

function rpc(sock, method, params = {}, reqId = 1, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const s = net.connect(sock);
    let buf = '';
    const t = setTimeout(() => { s.destroy(); reject(new Error(`RPC timeout: ${method}`)); }, timeoutMs);
    s.on('data', d => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        clearTimeout(t);
        s.end();
        try { resolve(JSON.parse(buf.slice(0, nl))); } catch (e) { reject(e); }
      }
    });
    s.on('error', e => { clearTimeout(t); reject(e); });
    s.write(JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params }) + '\n');
  });
}

async function waitForDaemon(sock, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await rpc(sock, 'stats', {}, 1, 2000);
      if (r && r.result) return r.result;
    } catch {}
    await sleep(60);
  }
  throw new Error('marrowd did not become ready on ' + sock);
}

async function startDaemon(name, extraArgs = []) {
  const sock = `${dir}/${name}.sock`;
  const vault = `${dir}/${name}.db`;
  const logPath = `${dir}/marrowd_${name}.log`;
  const logFd = fs.openSync(logPath, 'w');
  const child = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, ...extraArgs], {
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
    stdio: ['ignore', logFd, logFd],
  });
  const st = await waitForDaemon(sock);
  return { child, sock, vault, logPath, logFd, initialStats: st };
}

async function stopDaemon(d) {
  try { d.child.kill('SIGTERM'); } catch {}
  await new Promise(resolve => {
    const t = setTimeout(() => { try { d.child.kill('SIGKILL'); } catch {} resolve(); }, 4000);
    d.child.on('exit', () => { clearTimeout(t); resolve(); });
  });
  try { fs.closeSync(d.logFd); } catch {}
}

function mcpSingleCall(sock, toolName, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(root + '/build/marrow', ['--socket', sock, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    const msgs = [];
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('mcp timeout')); }, 15000);
    p.stdout.on('data', chunk => {
      out += chunk.toString();
      let nl;
      while ((nl = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, nl).trim();
        out = out.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          msgs.push(msg);
          if (msg.id === 2) {
            clearTimeout(t);
            p.stdin.end();
            resolve(msg);
          }
        } catch {}
      }
    });
    p.on('error', e => { clearTimeout(t); reject(e); });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: args } }) + '\n');
  });
}

(async () => {
  const hits = {
    purchase: 0,
    chargeRace: 0,
    chargeCrash: 0,
    fwDelete: 0,
    fwStage: 0,
    rlReq: 0,
    crashLoopPage: 0,
    crashNeighbor1: 0,
    crashNeighbor2: 0,
  };
  let chargeCrashArrived = null;
  let purchaseArrived = null;
  let onCrashLoopLoad = null;

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/crash-loop') {
      hits.crashLoopPage++;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Crash Loop ${hits.crashLoopPage}</title></head><body><h1>Crash Load ${hits.crashLoopPage}</h1></body></html>`);
      if (onCrashLoopLoad) onCrashLoopLoad(hits.crashLoopPage);
      return;
    }
    if (u.pathname === '/neighbor') {
      const n = u.searchParams.get('n') || '1';
      if (n === '1') hits.crashNeighbor1++;
      if (n === '2') hits.crashNeighbor2++;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Neighbor ${n}</title></head><body><h1 id="nh">Neighbor ${n}</h1></body></html>`);
      return;
    }
    if (u.pathname === '/tab') {
      const n = u.searchParams.get('n') || '0';
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `sid=tab_${n}; Path=/; HttpOnly`,
      });
      res.end(`<!doctype html><html><head><title>Tab ${n}</title></head><body>
        <h1 id="hdr">Tab ${n}</h1>
        <button id="buyBtn" onclick="fetch('/api/purchase?n=${n}&delay=450',{method:'POST',body:'buy=${n}'}).then(r=>r.text()).then(t=>{document.getElementById('out').textContent=t;})">Buy Now</button>
        <div id="out">ready</div>
      </body></html>`);
      return;
    }
    if (u.pathname === '/api/whoami') {
      const cookie = req.headers.cookie || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cookie }));
      return;
    }
    if (u.pathname === '/api/purchase') {
      hits.purchase++;
      if (purchaseArrived) { const fn = purchaseArrived; purchaseArrived = null; fn(); }
      const delay = parseInt(u.searchParams.get('delay') || '0', 10);
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('purchased:' + hits.purchase);
      }, delay);
      return;
    }
    if (u.pathname === '/api/charge') {
      hits.chargeRace++;
      const delay = parseInt(u.searchParams.get('delay') || '0', 10);
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ charged: hits.chargeRace }));
      }, delay);
      return;
    }
    if (u.pathname === '/api/charge-crash') {
      hits.chargeCrash++;
      if (chargeCrashArrived) { const fn = chargeCrashArrived; chargeCrashArrived = null; fn(); }
      const delay = parseInt(u.searchParams.get('delay') || '0', 10);
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ charged: hits.chargeCrash }));
      }, delay);
      return;
    }
    if (u.pathname === '/api/fw-del') {
      hits.fwDelete++;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('deleted');
      return;
    }
    if (u.pathname === '/api/fw-stage') {
      hits.fwStage++;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('staged-hit');
      return;
    }
    if (u.pathname === '/api/rl') {
      hits.rlReq++;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><body>rl-${hits.rlReq}</body></html>`);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}`;

  // =========================================================================
  // PART 1: Default Option B (1 idle -> 8 workers), Real SIGKILL Crash (>=43/49)
  // =========================================================================
  const dDef = await startDaemon('default', ['--max-workers', '64']);
  try {
    check('default starts with 0 idle worker processes (lazy worker 0, max 8, isolate=false)', [
      dDef.initialStats.worker_procs_live,
      dDef.initialStats.worker_procs_max,
      dDef.initialStats.isolate_tabs,
      dDef.initialStats.worker_pids.length,
    ], [0, 8, false, 0]);

    // Create 50 profiles.
    const cr = await rpc(dDef.sock, 'profile.create', { count: 50 });
    check('created 50 vaulted profiles', cr.result && cr.result.count, 50);

    // Open p1 -> still 1 worker process!
    const o1 = await rpc(dDef.sock, 'open', { profile: 'p1', url: `${site}/tab?n=1`, snapshot: false });
    check('open p1 ok', Boolean(o1.result && o1.result.url), true);
    const st1 = (await rpc(dDef.sock, 'stats')).result;
    check('1 open tab uses 1 worker process', st1.worker_procs_live, 1);

    // Open p2..p8 -> scales lazily to 8 worker processes!
    await Promise.all(Array.from({ length: 7 }, (_, i) =>
      rpc(dDef.sock, 'open', { profile: `p${i + 2}`, url: `${site}/tab?n=${i + 2}`, snapshot: false }, i + 10)
    ));
    const st8 = (await rpc(dDef.sock, 'stats')).result;
    check('8 open tabs scale lazily to 8 worker processes', st8.worker_procs_live, 8);

    // Open p9..p50 -> capped at 8 worker processes, balanced 6..7 tabs per worker!
    for (let batch = 9; batch <= 50; batch += 10) {
      const ids = [];
      for (let k = batch; k < Math.min(batch + 10, 51); k++) ids.push(k);
      await Promise.all(ids.map(k =>
        rpc(dDef.sock, 'open', { profile: `p${k}`, url: `${site}/tab?n=${k}`, snapshot: false }, 100 + k)
      ));
    }
    const st50 = (await rpc(dDef.sock, 'stats')).result;
    const maxTabsPerW = Math.max(...st50.workers.map(w => w.profiles.length));
    const minTabsPerW = Math.min(...st50.workers.map(w => w.profiles.length));
    check('50 tabs stay capped at 8 workers, balanced 6-7 tabs/worker', [
      st50.worker_procs_live,
      minTabsPerW >= 6 && maxTabsPerW <= 7,
    ], [8, true]);

    // Seed saved localStorage (committed to vault!) AND unsaved in-memory JS draft on all 50 tabs!
    for (let batch = 1; batch <= 50; batch += 10) {
      const ids = [];
      for (let k = batch; k < Math.min(batch + 10, 51); k++) ids.push(k);
      await Promise.all(ids.map(k =>
        rpc(dDef.sock, 'eval', {
          profile: `p${k}`,
          expression: `localStorage.setItem('vault_key', 'saved_${k}'); window.unsavedDraft = 'draft_${k}'; 'ok_${k}'`,
        }, 200 + k)
      ));
    }

    // Find worker hosting p1 (and pick a sibling tab on that same worker for MCP notice test!).
    const wTarget = st50.workers.find(w => w.profiles.includes('p1'));
    const siblingProfile = wTarget.profiles.find(p => p !== 'p1');
    check('located p1 worker PID & sibling profile', [
      Boolean(wTarget && wTarget.pid > 0),
      Boolean(siblingProfile),
    ], [true, true]);

    // Start an in-flight purchase click on p1 (450ms server delay), wait until POST arrives, then SIGKILL worker!
    const purchaseBefore = hits.purchase;
    const arrivedP = new Promise(resolve => { purchaseArrived = resolve; });
    const inFlightClick = rpc(dDef.sock, 'act', { profile: 'p1', action: 'click', ref: '#buyBtn', snapshot: false }, 901);
    await Promise.race([arrivedP, sleep(1500)]);
    const postCountAtKill = hits.purchase - purchaseBefore;
    process.kill(wTarget.pid, 'SIGKILL');

    const crashRes = await inFlightClick;
    await sleep(250); // Allow replacement worker & restore GETs to settle.
    const postCountAfterRecovery = hits.purchase - purchaseBefore;
    check('in-flight purchase fails cleanly with -32025 (replayed: false, unsaved_state_lost: true) and NEVER replays', [
      crashRes.error && crashRes.error.code,
      crashRes.error && crashRes.error.data && crashRes.error.data.worker_crashed,
      crashRes.error && crashRes.error.data && crashRes.error.data.replayed,
      crashRes.error && crashRes.error.data && crashRes.error.data.unsaved_state_lost,
      postCountAtKill === 1 && postCountAfterRecovery === 1,
    ], [-32025, true, false, true, true]);

    // Check survival across the OTHER 49 tabs (p2..p50)!
    let survived49 = 0;
    for (let k = 2; k <= 50; k++) {
      if (`p${k}` === siblingProfile) continue; // Keep siblingProfile untouched for MCP notice check!
      const r = await rpc(dDef.sock, 'eval', { profile: `p${k}`, expression: 'window.unsavedDraft || "LOST"' }, 1000 + k);
      if (r.result && r.result.value === `draft_${k}` && !r.result.tab_restored) survived49++;
    }
    check(`default mode real SIGKILL survival >= 43/49 (got ${survived49}/49)`, survived49 >= 43, true);

    // Check crashed tab p1: next call MUST include clear tab_restored / unsaved_state_lost / recovery_notice!
    const snapP1 = await rpc(dDef.sock, 'snapshot', { profile: 'p1' }, 1500);
    check('crashed tab p1 next RPC reply clearly notifies agent of restore & lost unsaved state', [
      Boolean(snapP1.result && snapP1.result.tab_restored === true),
      Boolean(snapP1.result && snapP1.result.unsaved_state_lost === true),
      Boolean(snapP1.result && typeof snapP1.result.recovery_notice === 'string' && snapP1.result.recovery_notice.includes('unsaved')),
      Boolean(snapP1.result && snapP1.result.url === `${site}/tab?n=1`),
    ], [true, true, true, true]);

    // Verify p1 restored cookies + saved localStorage from vault, and lost unsaved in-memory JS draft!
    const p1State = await rpc(dDef.sock, 'eval', {
      profile: 'p1',
      expression: `JSON.stringify({ ls: localStorage.getItem('vault_key'), draft: typeof window.unsavedDraft, hdr: document.getElementById('hdr').textContent })`,
    }, 1501);
    const p1Parsed = JSON.parse(p1State.result.value);
    const p1Who = await rpc(dDef.sock, 'fetch', { profile: 'p1', url: `${site}/api/whoami` }, 1502);
    const p1Cookie = JSON.parse(p1Who.result.body).cookie;
    check('p1 restored URL, HttpOnly cookie, and localStorage from vault; unsaved draft lost; one-shot notice cleared', [
      p1Parsed.ls,
      p1Parsed.draft,
      p1Parsed.hdr,
      p1Cookie.includes('sid=tab_1'),
      Boolean(p1State.result.tab_restored),
    ], ['saved_1', 'undefined', 'Tab 1', true, false]);

    // Verify MCP compact reply on siblingProfile prepends clear [WARNING: ...] recovery notice!
    const mcpSnap = await mcpSingleCall(dDef.sock, 'snapshot', { profile: siblingProfile });
    const mcpText = mcpSnap && mcpSnap.result && mcpSnap.result.content && mcpSnap.result.content[0] && mcpSnap.result.content[0].text || '';
    check('MCP compact reply on restored tab prepends clear recovery warning banner', [
      mcpText.startsWith('[WARNING:'),
      mcpText.includes('restored') && mcpText.includes('unsaved'),
    ], [true, true]);

    const stAfter = (await rpc(dDef.sock, 'stats')).result;
    check('daemon stats accurately report crash & restore counters and fresh replacement worker', [
      stAfter.worker_procs_live,
      stAfter.worker_crashes >= 1,
      stAfter.tab_restores >= 6,
      !stAfter.worker_pids.includes(wTarget.pid),
    ], [8, true, true, true]);

    // =========================================================================
    // PART 2: Cross-Worker Security (Single-Use Approval Race + Mid-Crash Death,
    //         Firewall, Leases, Profile Locks, and Shared Origin Rate Limits)
    // =========================================================================
    // Ensure p1 and p2 are on two DIFFERENT worker PIDs!
    const wP1 = stAfter.workers.find(w => w.profiles.includes('p1'));
    const wP2 = stAfter.workers.find(w => w.profiles.includes('p2'));
    check('p1 and p2 live on two distinct worker processes', wP1.pid !== wP2.pid, true);

    // 2A. Atomic single-use approval_token under concurrent cross-process race!
    await rpc(dDef.sock, 'policy.set', {
      allow_domains: ['127.0.0.1'],
      require_approval: [{ name: 'charge_gate', methods: ['POST'], url_pattern: '*/api/charge*' }],
    }, 2001);
    const blkRace = await rpc(dDef.sock, 'act', {
      profile: 'p1', action: 'eval',
      ref: `fetch('/api/charge?delay=350', { method: 'POST', body: 'r=1' }).then(r => r.text())`,
      snapshot: false,
    }, 2002);
    const tokRace = blkRace.error && blkRace.error.data && blkRace.error.data.approval_token;
    check('policy minted single-use approval_token for concurrent race', [
      blkRace.error && blkRace.error.code,
      Boolean(tokRace && tokRace.startsWith('appr_')),
    ], [-32017, true]);

    const raceBefore = hits.chargeRace;
    const [raceA, raceB, raceC] = await Promise.all([
      rpc(dDef.sock, 'act', {
        profile: 'p1', action: 'eval',
        ref: `fetch('/api/charge?delay=350', { method: 'POST', body: 'a=1' }).then(r => r.text())`,
        approval_token: tokRace, snapshot: false,
      }, 2003),
      rpc(dDef.sock, 'fetch', {
        profile: 'p1', method: 'POST', url: `${site}/api/charge?delay=350`,
        body: 'b=1', approval_token: tokRace,
      }, 2004),
      rpc(dDef.sock, 'act', {
        profile: 'p2', action: 'eval',
        ref: `fetch('/api/charge?delay=350', { method: 'POST', body: 'c=1' }).then(r => r.text())`,
        approval_token: tokRace, snapshot: false,
      }, 2005),
    ]);
    const raceSuccesses = [raceA, raceB, raceC].filter(r => r.result && !r.error).length;
    const raceBlocked = [raceA, raceB, raceC].filter(r => r.error && r.error.code === -32017).length;
    check('concurrent cross-worker approval_token race: strictly 1 succeeds, 2 blocked -32017, 1 server POST', [
      raceSuccesses,
      raceBlocked,
      hits.chargeRace - raceBefore,
    ], [1, 2, 1]);

    // 2B. Atomic single-use approval_token when worker CRASHES MIDWAY!
    // Use p3 (fresh un-crashed tab) so killing its worker mid-action is its 1st crash (restored in isolated worker).
    const wP3 = stAfter.workers.find(w => w.profiles.includes('p3'));
    const blkMid = await rpc(dDef.sock, 'act', {
      profile: 'p3', action: 'eval',
      ref: `fetch('/api/charge-crash?delay=500', { method: 'POST', body: 'm=1' }).then(r => r.text())`,
      snapshot: false,
    }, 2010);
    const tokMid = blkMid.error && blkMid.error.data && blkMid.error.data.approval_token;
    check('policy minted single-use approval_token for mid-crash test', [
      blkMid.error && blkMid.error.code,
      Boolean(tokMid && tokMid.startsWith('appr_')),
    ], [-32017, true]);

    const midBefore = hits.chargeCrash;
    const midArrivedP = new Promise(resolve => { chargeCrashArrived = resolve; });
    const midInFlight = rpc(dDef.sock, 'act', {
      profile: 'p3', action: 'eval',
      ref: `fetch('/api/charge-crash?delay=500', { method: 'POST', body: 'm=1' }).then(r => r.text())`,
      approval_token: tokMid, snapshot: false,
    }, 2011);
    await Promise.race([midArrivedP, sleep(1500)]);
    // Kill p3's worker MID-ACTION while POST /api/charge-crash is still waiting for server response!
    process.kill(wP3.pid, 'SIGKILL');
    const midCrashRes = await midInFlight;
    await sleep(600);
    // Retry the SAME token on BOTH restarted worker (p3) AND via Tier-1 fetch!
    const retryWorker = await rpc(dDef.sock, 'act', {
      profile: 'p3', action: 'eval',
      ref: `fetch('/api/charge-crash?delay=10', { method: 'POST', body: 'm=2' }).then(r => r.text())`,
      approval_token: tokMid, snapshot: false,
    }, 2012);
    const retryFetch = await rpc(dDef.sock, 'fetch', {
      profile: 'p3', method: 'POST', url: `${site}/api/charge-crash?delay=10`,
      body: 'm=3', approval_token: tokMid,
    }, 2013);
    check('mid-crash approval_token is permanently spent: crash=-32025, both retries=-32017, server hits strictly 1', [
      midCrashRes.error && midCrashRes.error.code,
      retryWorker.error && retryWorker.error.code,
      retryFetch.error && retryFetch.error.code,
      hits.chargeCrash - midBefore,
    ], [-32025, -32017, -32017, 1]);

    await rpc(dDef.sock, 'policy.clear', { all: true }, 2014);

    // 2C. Cross-worker Swarm Firewall (DELETE blocked on Worker A & Worker B; POST staged globally)!
    await rpc(dDef.sock, 'firewall.policy', {
      allowed_origins: [site],
      allowed_methods: ['GET', 'POST'],
      require_approval_methods: ['POST'],
    }, 2020);
    const fwDel1 = await rpc(dDef.sock, 'act', { profile: 'p1', action: 'eval', ref: `fetch('/api/fw-del',{method:'DELETE'})`, snapshot: false }, 2021);
    const fwDel2 = await rpc(dDef.sock, 'act', { profile: 'p2', action: 'eval', ref: `fetch('/api/fw-del',{method:'DELETE'})`, snapshot: false }, 2022);
    const fwDelFetch = await rpc(dDef.sock, 'fetch', { profile: 'p2', method: 'DELETE', url: `${site}/api/fw-del` }, 2027);
    const fwStg1 = await rpc(dDef.sock, 'act', { profile: 'p1', action: 'eval', ref: `fetch('/api/fw-stage',{method:'POST',body:'from-w1'})`, snapshot: false }, 2023);
    const fwStg2 = await rpc(dDef.sock, 'act', { profile: 'p2', action: 'eval', ref: `fetch('/api/fw-stage',{method:'POST',body:'from-w2'})`, snapshot: false }, 2024);
    const fwPend = await rpc(dDef.sock, 'firewall.pending', {}, 2025);
    check('cross-worker firewall blocks DELETE on both workers (0 hits) & stages POSTs into shared ledger', [
      fwDel1.error && fwDel1.error.code,
      fwDel2.error && fwDel2.error.code,
      fwDelFetch.error && fwDelFetch.error.code,
      hits.fwDelete,
      hits.fwStage,
      Boolean(fwStg1.result && fwStg1.result.blocked_for_approval),
      Boolean(fwStg2.result && fwStg2.result.blocked_for_approval),
      fwPend.result && fwPend.result.count >= 2,
    ], [-32013, -32013, -32016, 0, 0, true, true, true]);
    await rpc(dDef.sock, 'firewall.policy', { all: true, clear: true }, 2026);

    // 2D. Cross-worker Leases & Profile Locks!
    const l1 = await rpc(dDef.sock, 'lease.acquire', { profile: 'p1', owner: 'agent-a', ttl_ms: 15000 }, 2030);
    const l2 = await rpc(dDef.sock, 'lease.acquire', { profile: 'p2', owner: 'agent-b', ttl_ms: 15000 }, 2031);
    const unauth1 = await rpc(dDef.sock, 'eval', { profile: 'p1', expression: '1+1' }, 2032);
    const unauth2 = await rpc(dDef.sock, 'eval', { profile: 'p2', expression: '2+2' }, 2033);
    const auth1 = await rpc(dDef.sock, 'eval', { profile: 'p1', expression: '1+1', lease_token: l1.result.lease_token }, 2034);
    const auth2 = await rpc(dDef.sock, 'eval', { profile: 'p2', expression: '2+2', lease_token: l2.result.lease_token }, 2035);
    check('cross-worker leases block unauthenticated calls & allow lease holders on distinct workers', [
      unauth1.error && unauth1.error.code,
      unauth2.error && unauth2.error.code,
      auth1.result && auth1.result.value,
      auth2.result && auth2.result.value,
    ], [-32018, -32018, 2, 4]);
    await rpc(dDef.sock, 'lease.release', { profile: 'p1', lease_token: l1.result.lease_token }, 2036);
    await rpc(dDef.sock, 'lease.release', { profile: 'p2', lease_token: l2.result.lease_token }, 2037);

    // 2E. Cross-worker Global Origin Rate Limiter (6 distinct worker processes share ONE 2 req/s bucket)!
    await rpc(dDef.sock, 'ratelimit.config', { enabled: true, rate_per_sec: 2, burst: 2 }, 2040);
    const rlT0 = Date.now();
    await Promise.all([1, 2, 3, 4, 5, 6].map(k =>
      rpc(dDef.sock, 'open', { profile: `p${k}`, url: `${site}/api/rl?k=${k}`, snapshot: false }, 2050 + k)
    ));
    const rlElapsed = Date.now() - rlT0;
    const rlStats = (await rpc(dDef.sock, 'stats', {}, 2060)).result.rate_limiter;
    check(`cross-worker global rate limiter throttles 6 workers sharing 2 req/s bucket (${rlElapsed}ms >= 1400ms)`, [
      rlStats.enabled,
      rlStats.throttled_bucket >= 3,
      rlElapsed >= 1400,
    ], [true, true, true]);
    await rpc(dDef.sock, 'ratelimit.config', { enabled: false }, 2061);
  } finally {
    await stopDaemon(dDef);
  }

  // =========================================================================
  // PART 3: --isolate-tabs Mode (1 worker process per tab -> 49/49 survival!)
  // =========================================================================
  const dIso = await startDaemon('iso', ['--isolate-tabs', '--max-workers', '64']);
  try {
    check('--isolate-tabs starts with 0 idle worker processes (lazy worker 0)', [
      dIso.initialStats.worker_procs_live,
      dIso.initialStats.isolate_tabs,
    ], [0, true]);

    await rpc(dIso.sock, 'profile.create', { count: 50 }, 3001);
    for (let batch = 1; batch <= 50; batch += 10) {
      const ids = [];
      for (let k = batch; k < Math.min(batch + 10, 51); k++) ids.push(k);
      await Promise.all(ids.map(k =>
        rpc(dIso.sock, 'open', { profile: `p${k}`, url: `${site}/tab?n=${k}`, snapshot: false }, 3100 + k)
      ));
    }
    const iso50 = (await rpc(dIso.sock, 'stats', {}, 3200)).result;
    const uniqPids = new Set(iso50.worker_pids);
    check('--isolate-tabs spawns 50 distinct worker processes for 50 tabs', [
      iso50.worker_procs_live,
      uniqPids.size,
      iso50.workers.every(w => w.profiles.length === 1),
    ], [50, 50, true]);

    // Seed saved localStorage + unsaved draft on all 50 isolated tabs.
    for (let batch = 1; batch <= 50; batch += 10) {
      const ids = [];
      for (let k = batch; k < Math.min(batch + 10, 51); k++) ids.push(k);
      await Promise.all(ids.map(k =>
        rpc(dIso.sock, 'eval', {
          profile: `p${k}`,
          expression: `localStorage.setItem('vault_key', 'iso_saved_${k}'); window.unsavedDraft = 'iso_draft_${k}'; 'ok'`,
        }, 3300 + k)
      ));
    }

    // Kill p1's dedicated worker process with REAL SIGKILL!
    const isoW1 = iso50.workers.find(w => w.profiles.includes('p1'));
    process.kill(isoW1.pid, 'SIGKILL');
    await sleep(250);

    // ALL 49 other tabs MUST survive with 100% of their in-memory unsavedDraft intact!
    let isoSurvived = 0;
    for (let k = 2; k <= 50; k++) {
      const r = await rpc(dIso.sock, 'eval', { profile: `p${k}`, expression: 'window.unsavedDraft || "LOST"' }, 3400 + k);
      if (r.result && r.result.value === `iso_draft_${k}` && !r.result.tab_restored) isoSurvived++;
    }
    check(`--isolate-tabs real SIGKILL survival is strictly 49/49 (got ${isoSurvived}/49)`, isoSurvived, 49);

    // Check p1 restored cleanly with notice, cookie, and localStorage!
    const isoSnap1 = await rpc(dIso.sock, 'snapshot', { profile: 'p1' }, 3500);
    const isoLs1 = await rpc(dIso.sock, 'eval', { profile: 'p1', expression: `localStorage.getItem('vault_key') + ':' + typeof window.unsavedDraft` }, 3501);
    check('--isolate-tabs p1 restored from vault with explicit notice and lost unsaved draft', [
      Boolean(isoSnap1.result && isoSnap1.result.tab_restored === true),
      Boolean(isoSnap1.result && isoSnap1.result.unsaved_state_lost === true),
      isoLs1.result && isoLs1.result.value,
    ], [true, true, 'iso_saved_1:undefined']);

    // Evicting p50 reclaims its dedicated worker process cleanly!
    await rpc(dIso.sock, 'evict', { profile: 'p50' }, 3502);
    await sleep(100);
    const isoAfterEvict = (await rpc(dIso.sock, 'stats', {}, 3503)).result;
    check('--isolate-tabs reclaims dedicated worker process on evict', isoAfterEvict.worker_procs_live, 49);
  } finally {
    await stopDaemon(dIso);
  }

  // =========================================================================
  // PART 4: Crash-Loop Protection, Culprit Isolation, Increasing Backoff & Quarantine
  //   A page that ALWAYS crashes its worker ~400ms after loading MUST:
  //   - Be loaded at most 3 times (stops after 2 crashes in 60s), NOT 12 times in 5s.
  //   - Reopen in its OWN dedicated worker, away from neighbors.
  //   - Restore innocent neighbors AT MOST ONCE (never reloaded on culprit's repeat crash!).
  //   - Wait longer between retries (backoff >= 450ms) and tell the agent why auto-reopen stopped.
  //   - Recover cleanly when the agent navigates to a different healthy URL.
  // =========================================================================
  const dLoop = await startDaemon('crashloop', ['--worker-procs', '2', '--max-workers', '16']);
  try {
    await rpc(dLoop.sock, 'profile.create', { count: 4 }, 4001);
    // Open p1, p2, p3, p4 across 2 workers -> p1 & p3 share W0, p2 & p4 share W1!
    await rpc(dLoop.sock, 'open', { profile: 'p1', url: `${site}/neighbor?n=1`, snapshot: false }, 4002);
    await rpc(dLoop.sock, 'open', { profile: 'p2', url: `${site}/neighbor?n=2`, snapshot: false }, 4003);
    await rpc(dLoop.sock, 'open', { profile: 'p3', url: `${site}/neighbor?n=3`, snapshot: false }, 4004);
    const stPre = (await rpc(dLoop.sock, 'stats', {}, 4005)).result;
    // Find which profile shares a worker with p1 so our crashing tab is guaranteed to have a neighbor!
    const wWithP1 = stPre.workers.find(w => w.profiles.includes('p1'));
    const culpritProf = wWithP1.profiles.find(pr => pr !== 'p1') || 'p3';
    const neighborLoadBefore = hits.crashNeighbor1;
    const crashLoadTimes = [];
    let isolatedWorkerCheck = null;

    // Every time /crash-loop loads, wait 400ms then SIGKILL whichever worker hosts culpritProf!
    onCrashLoopLoad = (loadNum) => {
      const now = Date.now();
      crashLoadTimes.push(now);
      setTimeout(async () => {
        try {
          const stNow = (await rpc(dLoop.sock, 'stats', {}, 4100 + loadNum, 3000)).result;
          const wC = stNow.workers.find(w => w.profiles.includes(culpritProf));
          const wN = stNow.workers.find(w => w.profiles.includes('p1'));
          if (loadNum === 2 && wC && wN) {
            isolatedWorkerCheck = {
              distinctWorkers: wC.pid !== wN.pid,
              culpritSolo: wC.profiles.length === 1 && wC.profiles[0] === culpritProf,
            };
          }
          if (wC && wC.pid > 0) {
            try { process.kill(wC.pid, 'SIGKILL'); } catch {}
          }
        } catch {}
      }, 400);
    };

    // Trigger initial load of the always-crashing page on culpritProf!
    await rpc(dLoop.sock, 'open', { profile: culpritProf, url: `${site}/crash-loop`, snapshot: false }, 4010);

    // Wait 5 full seconds (where an unguarded crash loop previously loaded 12 times in 5s!).
    await sleep(5000);
    onCrashLoopLoad = null;

    const neighborRestores = hits.crashNeighbor1 - neighborLoadBefore;
    const retryGapMs = crashLoadTimes.length >= 2 ? (crashLoadTimes[1] - crashLoadTimes[0]) : 0;
    check(`crash-loop page loaded at most 3 times in 5s (got ${hits.crashLoopPage})`, hits.crashLoopPage >= 2 && hits.crashLoopPage <= 3, true);
    check(`innocent neighbor p1 restored at most once (restores=${neighborRestores})`, neighborRestores <= 1, true);
    check('after 1st crash, culprit reopened in its own dedicated worker away from neighbor', [
      Boolean(isolatedWorkerCheck && isolatedWorkerCheck.distinctWorkers),
      Boolean(isolatedWorkerCheck && isolatedWorkerCheck.culpritSolo),
    ], [true, true]);
    check(`retry waited for backoff (>= 750ms after 400ms crash + 500ms backoff; got ${retryGapMs}ms)`, retryGapMs >= 750, true);

    // Agent querying quarantined tab MUST get -32026 explaining why auto-reopen stopped!
    const qSnap = await rpc(dLoop.sock, 'snapshot', { profile: culpritProf }, 4020);
    const qSame = await rpc(dLoop.sock, 'open', { profile: culpritProf, url: `${site}/crash-loop`, snapshot: false }, 4021);
    check('quarantined tab fails with -32026 and tells agent why auto-reopen stopped', [
      qSnap.error && qSnap.error.code,
      Boolean(qSnap.error && qSnap.error.data && qSnap.error.data.quarantined === true && qSnap.error.data.auto_reopen_stopped === true),
      Boolean(qSnap.error && /2 times within 60s|crash loop/i.test(qSnap.error.message)),
      qSame.error && qSame.error.code,
    ], [-32026, true, true, -32026]);

    // Neighbor p1 stayed healthy on its worker, and opening a DIFFERENT healthy URL on culpritProf recovers cleanly!
    const p1Alive = await rpc(dLoop.sock, 'eval', { profile: 'p1', expression: 'document.getElementById("nh").textContent' }, 4022);
    const recOpen = await rpc(dLoop.sock, 'open', { profile: culpritProf, url: `${site}/neighbor?n=99`, snapshot: false }, 4023);
    const recEval = await rpc(dLoop.sock, 'eval', { profile: culpritProf, expression: 'document.getElementById("nh").textContent' }, 4024);
    check('neighbor stays healthy and opening a different healthy URL clears quarantine', [
      p1Alive.result && p1Alive.result.value,
      Boolean(recOpen.result && recOpen.result.url && recOpen.result.url.includes('/neighbor?n=99')),
      recEval.result && recEval.result.value,
    ], ['Neighbor 1', true, 'Neighbor 99']);
  } finally {
    onCrashLoopLoad = null;
    await stopDaemon(dLoop);
  }

  srv.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad === 0 ? 0 : 1);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
