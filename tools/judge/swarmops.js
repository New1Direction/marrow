// Phase 6 Track 3 end-to-end gate:
//  1. Profile Pools & Atomic Leases (16-way race, 0 double-acquires, fencing -32018 on all ops,
//     TTL expiry reclaim, renew, release --evict, auto-create, lease list leaking 0 tokens)
//  2. 1-to-10 Speculative Auth Fan-Out (cookies + localStorage + sessionStorage + IndexedDB +
//     DOM + JS heap inherited across all 4 lanes, 0/10 mutating POSTs escape, offline policy,
//     discard-all tears down all branches & releases memory)
//  3. Durable AES-256-GCM Checkpoints & Durable Idempotency across SIGKILL + restart
//     (exact URL/DOM/form/cookie/storage/IDB restore, 0 duplicate POSTs/actions, -32009 conflict,
//     16-checkpoint durable LRU cap, mode 0600, 0 plaintext secrets in vault.db/-wal/-shm/log)
//
// usage: node tools/judge/swarmops.js WORKDIR
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: swarmops.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const sock = path.join(dir, 'sw.sock');
const vault = path.join(dir, 'vault.db');
const log = path.join(dir, 'marrowd.log');
const KEY = 'swarmops-gate-master-key-987654';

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

const cli = (...a) => new Promise((resolve, reject) => {
  const p = spawn(path.join(root, 'build/marrow'), ['--socket', sock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`cli timeout: ${a.join(' ')}`)); }, 20000);
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  p.on('close', code => {
    clearTimeout(t);
    const so = out.trim(), se = err.trim();
    const parse = s => { try { return JSON.parse(s); } catch { return null; } };
    resolve({ code, out: so, err: se, json: parse(so), errJson: parse(se) });
  });
  p.on('error', e => { clearTimeout(t); reject(e); });
});

const rpc = (method, params = {}, reqId = 1, timeoutMs = 15000) => new Promise((resolve, reject) => {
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

const counts = { mutate: 0, charge: 0, actCharge: 0, me: 0, offlineHits: 0 };

const AUTH_APP_HTML = `<!doctype html>
<html><head><title>Authenticated Workspace</title></head>
<body>
  <h1 id="who">Workspace</h1>
  <div id="me-out">none</div>
  <button id="post-btn" onclick="sendMutate()">Mutate</button>
  <button id="read-btn" onclick="readMe()">Read Me</button>
  <script>
    window.__authUser = 'authenticated-alice';
    localStorage.setItem('ls_token', 'AUTH_LS_SECRET_888');
    sessionStorage.setItem('ss_token', 'AUTH_SS_SECRET_777');
    document.cookie = 'client_role=admin_role; Path=/';
    window.__idbReady = false;
    (function initIdb() {
      const req = indexedDB.open('auth_idb', 1);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('creds')) db.createObjectStore('creds', { keyPath: 'id' });
      };
      req.onsuccess = e => {
        const db = e.target.result;
        const tx = db.transaction('creds', 'readwrite');
        tx.objectStore('creds').put({ id: 'primary', secret: 'AUTH_IDB_SECRET_666' });
        tx.oncomplete = () => { window.__idbReady = true; };
      };
    })();
    window.readIdbSecret = () => new Promise((resolve, reject) => {
      const req = indexedDB.open('auth_idb', 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = e => {
        const db = e.target.result;
        const tx = db.transaction('creds', 'readonly');
        const g = tx.objectStore('creds').get('primary');
        g.onsuccess = () => resolve(g.result ? g.result.secret : null);
        g.onerror = () => reject(g.error);
      };
    });
    window.sendMutate = () => fetch('/api/mutate', { method: 'POST', body: 'should-not-escape' });
    window.readMe = () => fetch('/api/me').then(r => r.json()).then(d => {
      document.getElementById('me-out').textContent = d.authed ? 'authed-ok' : 'unauthed';
    });
  </script>
</body></html>`;

const DURABLE_HTML = `<!doctype html>
<html><head><title>Durable State Lab</title></head>
<body>
  <div id="status">from-initial-html</div>
  <input id="uname" type="text" value="initial-name">
  <input id="chk" type="checkbox">
  <input id="chk2" type="checkbox" checked>
  <textarea id="notes">initial-notes</textarea>
  <select id="plan">
    <option value="free" selected>Free</option>
    <option value="pro">Pro</option>
    <option value="enterprise">Enterprise</option>
  </select>
  <button id="charge-btn" type="button">Charge</button>
  <div id="charge-out">0</div>
  <script>
    window.__bootRuns = (window.__bootRuns || 0) + 1;
    document.getElementById('status').textContent = 'script-ran-' + window.__bootRuns;
    localStorage.setItem('dur_ls', 'DURABLE_LS_SECRET_222');
    sessionStorage.setItem('dur_ss', 'DURABLE_SS_SECRET_333');
    document.cookie = 'dur_js_ck=DURABLE_JS_COOKIE_112; Path=/';
    window.__durIdbReady = false;
    (function initDurIdb() {
      const req = indexedDB.open('dur_db', 1);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'k' });
      };
      req.onsuccess = e => {
        const db = e.target.result;
        const tx = db.transaction('items', 'readwrite');
        tx.objectStore('items').put({ k: 'tok', v: 'DURABLE_IDB_SECRET_444' });
        tx.oncomplete = () => { window.__durIdbReady = true; };
      };
    })();
    let chgN = 0;
    document.getElementById('charge-btn').addEventListener('click', () => {
      chgN++;
      document.getElementById('charge-out').textContent = 'charged-' + chgN;
      localStorage.setItem('act_charge_n', String(chgN));
      fetch('/api/act-charge', { method: 'POST', body: JSON.stringify({ n: chgN }) });
    });
  </script>
</body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    if (u.pathname === '/auth-app') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'auth_sid=AUTH_COOKIE_SECRET_999; HttpOnly; Path=/',
      });
      return res.end(AUTH_APP_HTML);
    }
    if (u.pathname === '/api/me') {
      counts.me++;
      const ck = req.headers.cookie || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ authed: ck.includes('auth_sid=AUTH_COOKIE_SECRET_999'), hasRole: ck.includes('client_role=admin_role') }));
    }
    if (u.pathname === '/api/mutate') {
      counts.mutate++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ mutated: true }));
    }
    if (u.pathname === '/offline-probe') {
      counts.offlineHits++;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('should-not-reach');
    }
    if (u.pathname === '/durable') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'dur_ck=DURABLE_COOKIE_SECRET_111; HttpOnly; Path=/',
      });
      return res.end(DURABLE_HTML);
    }
    if (u.pathname === '/api/echo-cookie') {
      const ck = req.headers.cookie || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        hasHttpOnly: ck.includes('dur_ck=DURABLE_COOKIE_SECRET_111'),
        hasJsCookie: ck.includes('dur_js_ck=DURABLE_JS_COOKIE_112'),
      }));
    }
    if (u.pathname === '/api/charge' && req.method === 'POST') {
      counts.charge++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, seq: counts.charge, receipt: 'IDEM_REPLY_SECRET_888', echoed: body.length }));
    }
    if (u.pathname === '/api/act-charge' && req.method === 'POST') {
      counts.actCharge++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, actCharge: counts.actCharge }));
    }
    if (u.pathname === '/simple') {
      const tag = u.searchParams.get('t') || '0';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html><head><title>Simple ${tag}</title></head><body><p id="t">${tag}</p></body></html>`);
    }
    res.writeHead(404);
    res.end('not found');
  });
});

let daemon = null;
const startDaemon = async () => {
  try { fs.unlinkSync(sock); } catch {}
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(path.join(root, 'build/marrowd'), [
    '--socket', sock, '--vault', vault,
    '--max-workers', '32', '--threads', '4',
    '--settle-ms', '200', '--max-checkpoints', '32', '--max-speculative', '64',
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);
};
const stopDaemon = async (sig = 'SIGTERM') => {
  if (!daemon) return 0;
  daemon.kill(sig);
  const res = await daemon.done;
  daemon = null;
  return res;
};

const scanVaultSecrets = (secrets) => {
  const leaks = [];
  const modes = [];
  for (const suffix of ['', '-wal', '-shm']) {
    const f = vault + suffix;
    if (!fs.existsSync(f)) continue;
    const mode = fs.statSync(f).mode & 0o777;
    if (mode !== 0o600) modes.push(`${suffix || 'db'}:${mode.toString(8)}`);
    const raw = fs.readFileSync(f, 'latin1');
    for (const s of secrets) {
      if (raw.includes(s)) leaks.push(`${suffix || 'db'}:${s}`);
    }
  }
  return { leaks, modes };
};

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;

  try {
    await startDaemon();
    check('create 16 initial profiles', (await cli('profile', 'create', '--count', '16')).json.count, 16);

    // =========================================================================
    // 1. PROFILE POOLS & ATOMIC LEASES + FENCING TOKEN ENFORCEMENT
    // =========================================================================

    // 1a. 16 concurrent agents racing `lease acquire` on a 16-profile pool -> 16 unique profiles, 0 double-acquires!
    const poolRace = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        rpc('lease.acquire', { pool: 'swarm', owner: `worker-${i}`, ttl_ms: 30000 }, 100 + i)
      )
    );
    const poolWinners = poolRace.filter(r => r.result && r.result.ok);
    const acquiredProfiles = new Set(poolWinners.map(r => r.result.profile));
    const acquiredTokens = new Set(poolWinners.map(r => r.result.lease_token));
    check('16-way pool acquire race: 16 unique profiles, 0 double-acquires', [
      poolWinners.length,
      acquiredProfiles.size,
      acquiredTokens.size,
      poolWinners.every(r => r.result.pool === 'swarm' && r.result.ttl_ms === 30000 && r.result.expires_in_ms > 0 && /^[0-9a-f]{32}$/.test(r.result.lease_token)),
    ], [16, 16, 16, true]);

    // 1b. 17th agent without --auto-create hits structured -32018 (pool exhausted, 0 tokens leaked!)
    const exhausted = await cli('lease', 'acquire', '--pool', 'swarm', '--owner', 'worker-17');
    const anyTokenLeakedExhaust = [...acquiredTokens].some(t => exhausted.err.includes(t) || exhausted.out.includes(t));
    check('pool exhaustion returns -32018 without leaking any lease_token', [
      exhausted.code,
      exhausted.errJson && exhausted.errJson.error && exhausted.errJson.error.code,
      exhausted.errJson && exhausted.errJson.error && exhausted.errJson.error.data && exhausted.errJson.error.data.reason,
      exhausted.errJson && exhausted.errJson.error && exhausted.errJson.error.data && exhausted.errJson.error.data.pool_exhausted,
      anyTokenLeakedExhaust,
    ], [1, -32018, 'profile_leased', true, false]);

    // 1c. 17th agent WITH --auto-create creates p17 atomically and leases it!
    const autoCr = await cli('lease', 'acquire', '--pool', 'swarm', '--owner', 'worker-17', '--auto-create', '--ttl-ms', '30000');
    check('lease acquire --auto-create creates and leases p17', [
      autoCr.code, autoCr.json && autoCr.json.ok, autoCr.json && autoCr.json.profile, autoCr.json && autoCr.json.pool,
    ], [0, true, 'p17', 'swarm']);

    // 1d. `lease list` shows 17 active leases and leaks ZERO lease_tokens!
    const listAll = await cli('lease', 'list', '--pool', 'swarm');
    const allTokens = [...acquiredTokens, autoCr.json.lease_token];
    const anyTokenInList = allTokens.some(t => listAll.out.includes(t));
    check('lease list returns 17 leases with ZERO lease_token exposure', [
      listAll.code, listAll.json && listAll.json.count,
      listAll.out.includes('lease_token'),
      anyTokenInList,
    ], [0, 17, false, false]);

    // Release all 17 pool leases cleanly so we can test specific-profile racing & fencing.
    for (const w of poolWinners) {
      const rel = await cli('lease', 'release', w.result.profile, '--token', w.result.lease_token);
      if (rel.code !== 0) throw new Error('release failed: ' + rel.err);
    }
    const relAuto = await cli('lease', 'release', autoCr.json.profile, '--token', autoCr.json.lease_token);
    check('release all pool leases leaves 0 active leases', [
      relAuto.code, (await cli('lease', 'list')).json.count,
    ], [0, 0]);

    // 1e. 16 concurrent agents racing on ONE specific profile p1 -> EXACTLY 1 winner, 15 get -32018 with 0 leaked token!
    const singleRace = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        rpc('lease.acquire', { profile: 'p1', pool: 'exclusive', owner: `racer-${i}`, ttl_ms: 30000 }, 200 + i)
      )
    );
    const singleWinners = singleRace.filter(r => r.result && r.result.ok);
    const singleLosers = singleRace.filter(r => r.error && r.error.code === -32018);
    const winTok = singleWinners[0].result.lease_token;
    const winOwner = singleWinners[0].result.owner;
    check('16-way single-profile race: exactly 1 winner, 15 -32018 losers, 0 token leaks', [
      singleWinners.length,
      singleLosers.length,
      singleLosers.every(l => l.error.data && l.error.data.reason === 'profile_leased' && l.error.data.owner === winOwner && l.error.data.expires_in_ms > 0),
      singleLosers.some(l => JSON.stringify(l).includes(winTok)),
    ], [1, 15, true, false]);

    // 1f. Fencing token enforcement on ALL profile operations (missing/wrong token -> -32018; right token -> ok; unleased p2 -> ok)!
    const wrongTok = 'deadbeef00000000deadbeef00000000';
    const fenceChecks = await Promise.all([
      cli('open', 'p1', site + '/simple?t=1', '--no-snapshot'),
      cli('open', 'p1', site + '/simple?t=1', '--no-snapshot', '--lease-token', wrongTok),
      cli('fetch', 'p1', 'GET', site + '/simple?t=1'),
      cli('act', 'p1', 'eval', '1+1', '--lease-token', wrongTok),
      cli('wait', 'p1', '--idle'),
      cli('evict', 'p1'),
      cli('checkpoint', 'create', 'p1'),
      cli('checkpoint', 'list', 'p1'),
      cli('policy', 'set', '--profile', 'p1', '--json', '{"block_private_ips":false}'),
      cli('policy', 'show', '--profile', 'p1'),
      cli('policy', 'clear', '--profile', 'p1'),
    ]);
    check('fencing rejects missing/wrong token with -32018 across all ops', [
      fenceChecks.every(r => r.code === 1 && r.errJson && r.errJson.error && r.errJson.error.code === -32018 && r.errJson.error.data && r.errJson.error.data.reason === 'profile_leased'),
      fenceChecks.some(r => r.err.includes(winTok)),
    ], [true, false]);

    // Right token succeeds across ops!
    const okOpen = await cli('open', 'p1', site + '/simple?t=fenced', '--lease-token', winTok);
    const okAct = await cli('act', 'p1', 'eval', 'document.getElementById("t").textContent', '--lease-token', winTok);
    const okFetch = await cli('fetch', 'p1', 'GET', site + '/simple?t=f2', '--lease-token', winTok);
    const okPolSet = await cli('policy', 'set', '--profile', 'p1', '--json', '{"block_private_ips":false}', '--lease-token', winTok);
    const okPolClr = await cli('policy', 'clear', '--profile', 'p1', '--lease-token', winTok);
    // Unleased p2 works with zero token!
    const okUnleased = await cli('open', 'p2', site + '/simple?t=unleased', '--no-snapshot');
    check('matching lease_token succeeds & unleased profile keeps zero-token backwards compatibility', [
      okOpen.code, okAct.json && okAct.json.value, okFetch.code, okPolSet.code, okPolClr.code, okUnleased.code,
    ], [0, 'fenced', 0, 0, 0, 0]);

    // 1g. Renew + wrong token renew/release rejection + `lease release --evict`!
    const badRen = await cli('lease', 'renew', 'p1', '--token', wrongTok, '--ttl-ms', '45000');
    const okRen = await cli('lease', 'renew', 'p1', '--token', winTok, '--ttl-ms', '45000');
    const badRel = await cli('lease', 'release', 'p1', '--token', wrongTok);
    check('lease renew extends TTL and wrong token rejected on renew/release', [
      badRen.errJson && badRen.errJson.error && badRen.errJson.error.code,
      okRen.code, okRen.json && okRen.json.ttl_ms,
      badRel.errJson && badRel.errJson.error && badRel.errJson.error.code,
    ], [-32018, 0, 45000, -32018]);

    // Mutate localStorage on p1, then release with --evict -> must flush dirty state AND evict from live_workers!
    await cli('act', 'p1', 'eval', 'localStorage.setItem("evict_check", "saved_on_release")', '--lease-token', winTok);
    const relEvict = await cli('lease', 'release', 'p1', '--token', winTok, '--evict');
    const p1Meta = (await cli('profile', 'show', 'p1')).json;
    check('lease release --evict releases lease, evicts tab, and flushes dirty state', [
      relEvict.code, relEvict.json && relEvict.json.released, relEvict.json && relEvict.json.evicted,
      p1Meta.live, p1Meta.local_storage >= 1,
    ], [0, true, true, false, true]);

    // 1h. Monotonic TTL expiry auto-release & reclaim!
    const shortL = (await cli('lease', 'acquire', '--profile', 'p1', '--owner', 'crasher', '--ttl-ms', '1100')).json;
    const blockedNow = await cli('lease', 'acquire', '--profile', 'p1', '--owner', 'reclaimer');
    await sleep(1250);
    const reclaimed = await cli('lease', 'acquire', '--profile', 'p1', '--owner', 'reclaimer', '--ttl-ms', '15000');
    const oldTokFails = await cli('open', 'p1', site + '/simple?t=old', '--no-snapshot', '--lease-token', shortL.lease_token);
    check('monotonic TTL expiry auto-releases lease and allows clean reclaim', [
      blockedNow.errJson && blockedNow.errJson.error && blockedNow.errJson.error.code,
      reclaimed.code, reclaimed.json && reclaimed.json.owner,
      oldTokFails.errJson && oldTokFails.errJson.error && oldTokFails.errJson.error.code,
    ], [-32018, 0, 'reclaimer', -32018]);
    await cli('lease', 'release', 'p1', '--token', reclaimed.json.lease_token);

    // =========================================================================
    // 2. 1-TO-10 SPECULATIVE AUTH FAN-OUT & DISCARD-ALL
    // =========================================================================
    await cli('open', 'p1', site + '/auth-app', '--no-snapshot');
    // Wait until IndexedDB initialization transaction completes.
    for (let i = 0; i < 40; i++) {
      const rdy = (await cli('act', 'p1', 'eval', 'window.__idbReady')).json;
      if (rdy && rdy.value === true) break;
      await sleep(25);
    }
    check('p1 authenticated IDB initialized', (await cli('act', 'p1', 'eval', 'window.readIdbSecret()')).json.value, 'AUTH_IDB_SECRET_666');

    const tFan0 = Date.now();
    const fan = await cli('checkpoint', 'fork', 'p1', '--count', '10', '--policy', 'readonly');
    const fanMs = Date.now() - tFan0;
    const fanLanes = new Set((fan.json && fan.json.branches || []).map(b => b.lane));
    check('1-to-10 speculative fan-out succeeds atomically across all 4 lanes', [
      fan.code,
      fan.json && fan.json.ok,
      fan.json && fan.json.parent,
      Boolean(fan.json && fan.json.checkpoint),
      fan.json && fan.json.policy,
      fan.json && fan.json.count,
      fan.json && fan.json.branches && fan.json.branches.length,
      fanLanes.size,
    ], [0, true, 'p1', true, 'readonly', 10, 10, 4]);

    const branches = fan.json.branches.map(b => b.profile);
    counts.mutate = 0;
    counts.me = 0;

    // Run all 10 branches in parallel: read all authenticated state (DOM, JS heap, localStorage,
    // sessionStorage, IndexedDB, HttpOnly cookie via GET /api/me) AND attempt mutating POSTs!
    const branchChecks = await Promise.all(branches.map(async (bp, idx) => {
      const stateRes = await rpc('act', {
        profile: bp, action: 'eval',
        ref: `(async () => {
          localStorage.setItem('branch_tag', 'b-${idx}');
          const idb = await window.readIdbSecret();
          return JSON.stringify({
            user: window.__authUser,
            ls: localStorage.getItem('ls_token'),
            ss: sessionStorage.getItem('ss_token'),
            ck: document.cookie,
            idb,
            tag: localStorage.getItem('branch_tag'),
          });
        })()`,
      }, 300 + idx);
      const parsed = stateRes.result ? JSON.parse(stateRes.result.value) : null;
      const getMe = await rpc('fetch', { profile: bp, method: 'GET', url: site + '/api/me' }, 330 + idx);
      const meBody = getMe.result ? JSON.parse(getMe.result.body) : null;
      const postRpc = await rpc('fetch', { profile: bp, method: 'POST', url: site + '/api/mutate', body: `b-${idx}` }, 360 + idx);
      const postPage = await rpc('act', { profile: bp, action: 'click', ref: '#post-btn', snapshot: false }, 390 + idx);
      // Also verify speculative branches cannot write durable checkpoints to vault.db!
      const durBlocked = await rpc('checkpoint.create', { profile: bp, durable: true }, 420 + idx);
      return {
        stateOk: Boolean(parsed && parsed.user === 'authenticated-alice' && parsed.ls === 'AUTH_LS_SECRET_888' && parsed.ss === 'AUTH_SS_SECRET_777' && parsed.idb === 'AUTH_IDB_SECRET_666' && parsed.ck.includes('client_role=admin_role') && parsed.tag === `b-${idx}`),
        meOk: Boolean(meBody && meBody.authed === true && meBody.hasRole === true),
        postRpcBlocked: Boolean(postRpc.error && postRpc.error.code === -32015),
        postPageBlocked: Boolean(postPage.error && postPage.error.code === -32015),
        durBlocked: Boolean(durBlocked.error && durBlocked.error.code === -32015),
      };
    }));
    const parentTag = (await cli('act', 'p1', 'eval', 'localStorage.getItem("branch_tag")')).json.value;
    check('all 10 parallel branches inherit full auth state, 0/10 POSTs escape, 0 vault writes', [
      branchChecks.filter(x => x.stateOk).length,
      branchChecks.filter(x => x.meOk).length,
      branchChecks.filter(x => x.postRpcBlocked).length,
      branchChecks.filter(x => x.postPageBlocked).length,
      branchChecks.filter(x => x.durBlocked).length,
      counts.mutate,
      counts.me,
      parentTag,
    ], [10, 10, 10, 10, 10, 0, 10, null]);

    // `checkpoint discard-all p1` tears down all 10 branches in one call!
    const rssBeforeDiscard = (await cli('stats')).json.rss_bytes;
    const discAll = await cli('checkpoint', 'discard-all', 'p1');
    const stAfterDiscard = (await cli('stats')).json;
    const deadBranch = await cli('snapshot', branches[0]);
    check('checkpoint discard-all tears down all 10 branches cleanly', [
      discAll.code, discAll.json && discAll.json.ok, discAll.json && discAll.json.parent,
      discAll.json && discAll.json.discarded, stAfterDiscard.speculative_profiles,
      deadBranch.code,
    ], [0, true, 'p1', 10, 0, 1]);

    // Also verify `--policy offline` fan-out blocks even GET requests!
    counts.offlineHits = 0;
    const offFan = await cli('checkpoint', 'fork', 'p1', '--count', '2', '--policy', 'offline');
    const offGet = await rpc('fetch', { profile: offFan.json.branches[0].profile, method: 'GET', url: site + '/offline-probe' }, 450);
    const offDisc = await cli('checkpoint', 'discard-all', 'p1');
    check('offline speculative fan-out blocks GET with -32015 and 0 server hits', [
      offFan.code, offFan.json.policy, offGet.error && offGet.error.code, counts.offlineHits, offDisc.json.discarded,
    ], [0, 'offline', -32015, 0, 2]);

    // =========================================================================
    // 3. DURABLE AES-256-GCM CHECKPOINTS & DURABLE IDEMPOTENCY ACROSS RESTART
    // =========================================================================
    await cli('open', 'p3', site + '/durable', '--no-snapshot');
    for (let i = 0; i < 40; i++) {
      const rdy = (await cli('act', 'p3', 'eval', 'window.__durIdbReady')).json;
      if (rdy && rdy.value === true) break;
      await sleep(25);
    }
    await cli('act', 'p3', 'type', '#uname', 'DURABLE_FORM_SECRET_555', '--no-snapshot');
    await cli('act', 'p3', 'click', '#chk', '--no-snapshot');
    await cli('act', 'p3', 'click', '#chk2', '--no-snapshot');
    await cli('act', 'p3', 'type', '#notes', 'line1 & <escaped>', '--no-snapshot');
    await cli('act', 'p3', 'select', '#plan', 'enterprise', '--no-snapshot');
    await cli('act', 'p3', 'eval', 'document.getElementById("status").textContent = "step-verified"');

    // Create 1 durable checkpoint + 1 live-only checkpoint on p3.
    const dcp = await cli('checkpoint', 'create', 'p3', '--label', 'pre-crash-label', '--durable');
    const lcp = await cli('checkpoint', 'create', 'p3', '--label', 'ephemeral-live');
    check('checkpoint create --durable sets durable:true and dcp_ id', [
      dcp.code, dcp.json && dcp.json.durable, Boolean(dcp.json && dcp.json.checkpoint_id.startsWith('dcp_')),
      lcp.code, lcp.json && lcp.json.durable,
    ], [0, true, true, 0, false]);

    const listPre = await cli('checkpoint', 'list', 'p3');
    const durItemsPre = (listPre.json.checkpoints || []).filter(c => c.durable === true);
    const liveItemsPre = (listPre.json.checkpoints || []).filter(c => c.durable === false);
    check('checkpoint list surfaces both durable:true and durable:false with 0 secrets', [
      listPre.json.count, durItemsPre.length, liveItemsPre.length,
      listPre.out.includes('DURABLE_COOKIE_SECRET_111') || listPre.out.includes('DURABLE_FORM_SECRET_555'),
    ], [2, 1, 1, false]);

    // Heavily mutate p3 AFTER durable checkpoint (so restart restore must genuinely come from durable checkpoint!).
    await cli('act', 'p3', 'eval', `
      document.getElementById('status').textContent = 'CORRUPTED-AFTER-CP';
      document.getElementById('uname').value = 'wrong-name';
      localStorage.setItem('dur_ls', 'OVERWRITTEN');
      sessionStorage.setItem('dur_ss', 'OVERWRITTEN');
      document.cookie = 'dur_js_ck=OVERWRITTEN; Path=/';
    `);

    // Execute durable idempotent fetch POST AND durable idempotent DOM click on p4!
    counts.charge = 0;
    counts.actCharge = 0;
    const chg1 = await cli('fetch', 'p4', 'POST', site + '/api/charge', '--json', '{"order":"ord-77","secret":"IDEM_BODY_SECRET_999"}', '--idempotency-key', 'idem-charge-restart-1');
    await cli('open', 'p4', site + '/durable', '--no-snapshot');
    const actChg1 = await cli('act', 'p4', 'click', '#charge-btn', '--no-snapshot', '--idempotency-key', 'idem-act-restart-1');
    check('initial idempotent fetch POST + DOM click execute once each', [
      chg1.code, counts.charge, JSON.parse(chg1.json.body).receipt,
      actChg1.code, counts.actCharge,
    ], [0, 1, 'IDEM_REPLY_SECRET_888', 0, 1]);

    // Check mode 0600 and ZERO plaintext secrets on disk BEFORE restart!
    const allSecrets = [
      'AUTH_COOKIE_SECRET_999', 'AUTH_LS_SECRET_888', 'AUTH_SS_SECRET_777', 'AUTH_IDB_SECRET_666',
      'DURABLE_COOKIE_SECRET_111', 'DURABLE_JS_COOKIE_112', 'DURABLE_LS_SECRET_222',
      'DURABLE_SS_SECRET_333', 'DURABLE_IDB_SECRET_444', 'DURABLE_FORM_SECRET_555',
      'pre-crash-label', 'IDEM_BODY_SECRET_999', 'IDEM_REPLY_SECRET_888', 'idem-charge-restart-1',
    ];
    const scanBefore = scanVaultSecrets(allSecrets);
    check('vault.db/-wal/-shm are mode 0600 with 0 plaintext secrets before SIGKILL', [
      scanBefore.modes, scanBefore.leaks,
    ], [[], []]);

    // ---- SIGKILL `marrowd` AND RESTART FRESH ----
    await stopDaemon('SIGKILL');
    await startDaemon();

    // Verify durable checkpoint survived SIGKILL (while ephemeral live checkpoint did not).
    const listPost = await cli('checkpoint', 'list', 'p3');
    check('durable checkpoint survives SIGKILL restart in checkpoint list', [
      listPost.code, listPost.json.count,
      listPost.json.checkpoints[0].checkpoint_id,
      listPost.json.checkpoints[0].durable,
      listPost.json.checkpoints[0].label,
    ], [0, 1, dcp.json.checkpoint_id, true, 'pre-crash-label']);

    // Restore p3 from durable checkpoint after restart!
    const restPost = await cli('checkpoint', 'restore', 'p3', dcp.json.checkpoint_id);
    check('durable checkpoint restore succeeds after SIGKILL restart', [
      restPost.code, restPost.json && restPost.json.restored, restPost.json && restPost.json.durable,
      restPost.json && restPost.json.url,
    ], [0, true, true, site + '/durable']);

    // Verify EXACT restored URL, title, DOM, live form controls, cookies (JS + HttpOnly), localStorage, sessionStorage, IDB!
    const restoredEval = await cli('act', 'p3', 'eval', `(async () => {
      const idbVal = await new Promise((resolve, reject) => {
        const req = indexedDB.open('dur_db', 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = e => {
          const tx = e.target.result.transaction('items', 'readonly');
          const g = tx.objectStore('items').get('tok');
          g.onsuccess = () => resolve(g.result ? g.result.v : null);
          g.onerror = () => reject(g.error);
        };
      });
      return JSON.stringify({
        url: location.href,
        title: document.title,
        status: document.getElementById('status').textContent,
        bootRuns: window.__bootRuns || 0,
        uname: document.getElementById('uname').value,
        chk: document.getElementById('chk').checked,
        chk2: document.getElementById('chk2').checked,
        notes: document.getElementById('notes').value,
        plan: document.getElementById('plan').value,
        ls: localStorage.getItem('dur_ls'),
        ss: sessionStorage.getItem('dur_ss'),
        ck: document.cookie,
        idb: idbVal,
      });
    })()`);
    const rv = JSON.parse(restoredEval.json.value);
    const echoCk = JSON.parse((await cli('fetch', 'p3', 'GET', site + '/api/echo-cookie')).json.body);
    check('post-SIGKILL durable restore exact match: URL, title, DOM, forms, cookies, storage, IDB, 0 script re-runs', [
      rv.url, rv.title, rv.status, rv.bootRuns,
      rv.uname, rv.chk, rv.chk2, rv.notes, rv.plan,
      rv.ls, rv.ss, rv.ck.includes('dur_js_ck=DURABLE_JS_COOKIE_112'), rv.idb,
      echoCk.hasHttpOnly, echoCk.hasJsCookie,
    ], [
      site + '/durable', 'Durable State Lab', 'step-verified', 0,
      'DURABLE_FORM_SECRET_555', true, false, 'line1 & <escaped>', 'enterprise',
      'DURABLE_LS_SECRET_222', 'DURABLE_SS_SECRET_333', true, 'DURABLE_IDB_SECRET_444',
      true, true,
    ]);

    // Retry idempotent fetch POST & DOM click AFTER SIGKILL restart -> deduplicated:true with ZERO server hits!
    const chgRetry = await cli('fetch', 'p4', 'POST', site + '/api/charge', '--json', '{"order":"ord-77","secret":"IDEM_BODY_SECRET_999"}', '--idempotency-key', 'idem-charge-restart-1');
    const actRetry = await cli('act', 'p4', 'click', '#charge-btn', '--no-snapshot', '--idempotency-key', 'idem-act-restart-1');
    // Mismatched params retry AFTER SIGKILL restart -> -32009 idempotency_conflict with ZERO server hits!
    const chgConflict = await cli('fetch', 'p4', 'POST', site + '/api/charge', '--json', '{"order":"ord-DIFFERENT"}', '--idempotency-key', 'idem-charge-restart-1');
    check('post-SIGKILL durable idempotency: deduplicated:true, 0 duplicate POSTs/actions, -32009 on mismatch', [
      chgRetry.code, chgRetry.json && chgRetry.json.deduplicated, chgRetry.json && chgRetry.json.body === chg1.json.body,
      actRetry.code, actRetry.json && actRetry.json.deduplicated,
      counts.charge, counts.actCharge,
      chgConflict.code, chgConflict.errJson && chgConflict.errJson.error && chgConflict.errJson.error.code,
      chgConflict.errJson && chgConflict.errJson.error && chgConflict.errJson.error.data && chgConflict.errJson.error.data.reason,
    ], [0, true, true, 0, true, 1, 1, 1, -32009, 'idempotency_conflict']);

    // Delete durable checkpoint removes it from both memory and SQLite!
    const delDcp = await cli('checkpoint', 'delete', dcp.json.checkpoint_id);
    const listAfterDel = await cli('checkpoint', 'list', 'p3');
    const restAfterDel = await cli('checkpoint', 'restore', 'p3', dcp.json.checkpoint_id);
    check('checkpoint delete removes durable checkpoint from both memory and SQLite', [
      delDcp.code, delDcp.json && delDcp.json.deleted, listAfterDel.json.count,
      restAfterDel.errJson && restAfterDel.errJson.error && restAfterDel.errJson.error.code,
    ], [0, true, 0, -32001]);

    // Bounded per-profile durable checkpoint LRU cap (16/profile) BOTH before and after restart!
    await cli('open', 'p5', site + '/simple?t=lru', '--no-snapshot');
    const lruIds = [];
    for (let i = 0; i < 18; i++) {
      const r = await cli('checkpoint', 'create', 'p5', '--label', `lru-${i}`, '--durable');
      lruIds.push(r.json.checkpoint_id);
    }
    const p5ListPre = (await cli('checkpoint', 'list', 'p5')).json;
    await stopDaemon('SIGKILL');
    await startDaemon();
    const p5List = (await cli('checkpoint', 'list', 'p5')).json;
    const p5Ids = new Set(p5List.checkpoints.map(c => c.checkpoint_id));
    check('durable checkpoint per-profile LRU capped at 16 before and after restart', [
      p5ListPre.count, p5List.count, p5Ids.has(lruIds[0]), p5Ids.has(lruIds[1]), p5Ids.has(lruIds[17]),
    ], [16, 16, false, false, true]);

    // Verify `auth.mint` fencing (-32018 when leased without token)!
    const amLease = (await cli('lease', 'acquire', '--profile', 'p6', '--owner', 'auth-owner', '--ttl-ms', '15000')).json;
    const amBlocked = await cli('auth', 'mint', 'p6', site + '/auth-app', '--cdp', 'http://127.0.0.1:1');
    check('auth.mint enforces fencing token (-32018) on leased profile', [
      amBlocked.code,
      amBlocked.errJson && amBlocked.errJson.error && amBlocked.errJson.error.code,
      amBlocked.errJson && amBlocked.errJson.error && amBlocked.errJson.error.data && amBlocked.errJson.error.data.reason,
      amBlocked.err.includes(amLease.lease_token),
    ], [1, -32018, 'profile_leased', false]);
    await cli('lease', 'release', 'p6', '--token', amLease.lease_token);

    await stopDaemon('SIGTERM');

    // Final disk & log secret audit!
    const scanAfter = scanVaultSecrets(allSecrets);
    const logText = fs.readFileSync(log, 'latin1');
    const logLeaks = [...allSecrets, KEY, winTok].filter(s => logText.includes(s));
    check('final audit: mode 0600, 0 plaintext secrets in vault.db/-wal/-shm or marrowd.log', [
      scanAfter.modes, scanAfter.leaks, logLeaks,
    ], [[], [], []]);

    console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad, fanout_10_ms: fanMs, rss_before_discard: rssBeforeDiscard }));
  } finally {
    await stopDaemon('SIGKILL').catch(() => {});
    server.close();
  }
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL swarmops_gate crashed:', e);
  try { await stopDaemon('SIGKILL'); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
});
