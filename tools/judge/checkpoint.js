// Upgrade 4 end-to-end gate: deep live checkpoint/restore, parallel speculative forking across
// worker lanes, external-service mutation firewall, SQLite persistence isolation, atomic promote,
// bounded checkpoint LRU eviction, MCP checkpoint tools, and memory hygiene.
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');

const dir = process.argv[2];
if (!dir) { console.error('usage: checkpoint.js WORKDIR'); process.exit(2); }
const root = __dirname + '/../..';
const sock = dir + '/cp.sock';
const vault = dir + '/cp.db';
const log = dir + '/marrowd.log';
const KEY = 'checkpoint-gate-master-key-01';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => new Promise((resolve, reject) => {
  const p = spawn(root + '/build/marrow', ['--socket', sock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`cli timeout: ${a.join(' ')}`)); }, 20000);
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  p.on('close', code => {
    clearTimeout(t);
    const so = out.trim(), se = err.trim();
    const json = (() => { try { return JSON.parse(so); } catch { return null; } })();
    const errJson = (() => { try { return JSON.parse(se); } catch { return null; } })();
    resolve({ code, out: so, err: se, json, errJson });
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

const mutations = [];
const allReqs = [];

const APP_HTML = `<!doctype html>
<html><head><title>Checkpoint App</title></head>
<body>
  <h1 id="title">Shop</h1>
  <div id="counter">count=0</div>
  <div id="timerOut">none</div>
  <div id="readout">none</div>
  <input id="note" type="text" value="init">
  <input id="agree" type="checkbox">
  <select id="plan"><option value="free">Free</option><option value="pro">Pro</option></select>
  <button id="inc" onclick="bump()">Increment</button>
  <form id="orderForm" action="/api/form-submit" method="post">
    <input name="sku" value="widget-42">
    <button id="buyBtn" type="submit">Buy Now</button>
  </form>
  <button id="fetchPostBtn" onclick="doPost()">Post API</button>
  <button id="fetchGetBtn" onclick="doGet()">Read API</button>
  <script>
    let topLex = 100;
    const topConst = 'immutable-ok';
    let closureCount = 0;
    const makeBump = step => () => { closureCount += step; topLex += 1; return closureCount; };
    const stepFn = makeBump(7);
    window.bump = () => {
      const n = stepFn();
      document.getElementById('counter').textContent = 'count=' + n + ',lex=' + topLex;
    };
    window.stateMap = new Map([['k1', 'v1'], ['k2', 'v2']]);
    window.stateSet = new Set(['s1', 's2']);
    window.ab = new ArrayBuffer(16);
    window.u8 = new Uint8Array(window.ab);
    window.u8[0] = 77; window.u8[1] = 88;
    window.dv = new DataView(window.ab);
    window.dv.setFloat64(8, 2.718281828, true);
    window.big = 987654321098765432109876543210n;
    window.sym = Symbol.for('marrow.cp.sym');
    window.boundAdd = (function(a, b) { return this.base + a + b; }).bind({ base: 50 }, 5);
    window.re = /item(\\d+)/g;
    window.re.exec('item10 item20');
    function* seqGen() { yield 'step-1'; yield 'step-2'; yield 'step-3'; }
    window.gen = seqGen();
    window.genFirst = window.gen.next().value;
    window.timerLog = [];
    window.armTimer = (ms, tag) => {
      setTimeout(() => {
        window.timerLog.push(tag);
        document.getElementById('timerOut').textContent = window.timerLog.join(',');
      }, ms);
    };
    window.doPost = () => fetch('/api/mutate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: 'btn' }) });
    window.doGet = () => {
      fetch('/api/read').then(r => r.json()).then(d => {
        document.getElementById('readout').textContent = 'read:' + d.ok + ':' + (d.hasAuth ? 'auth' : 'noauth');
      });
    };
    localStorage.setItem('stage', 'initial');
    sessionStorage.setItem('sess', 's0');
    document.cookie = 'client_pref=v1; path=/';
  </script>
</body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    allReqs.push({ method: req.method, path: u.pathname, query: u.search, cookie: req.headers.cookie || '' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      mutations.push({ method: req.method, path: u.pathname, body, cookie: req.headers.cookie || '' });
    }
    if (u.pathname === '/app') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': ['auth=sess_secret_999; Path=/; HttpOnly', 'prefs=theme_dark; Path=/'],
      });
      return res.end(APP_HTML);
    }
    if (u.pathname === '/api/read') {
      const ck = req.headers.cookie || '';
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'read_seen=yes; Path=/',
      });
      return res.end(JSON.stringify({ ok: true, hasAuth: ck.includes('auth=sess_secret_999'), cookieLen: ck.length }));
    }
    if (u.pathname === '/api/slow') {
      const ms = Math.min(Number(u.searchParams.get('ms') || 250), 1000);
      const tag = u.searchParams.get('tag') || 'x';
      return setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><title>Slow ${tag}</title></head><body><p id="tag">${tag}</p></body></html>`);
      }, ms);
    }
    if (u.pathname === '/api/form-submit') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><html><body><h1>ORDER PLACED</h1></body></html>');
    }
    if (u.pathname === '/api/mutate') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ mutated: true, method: req.method }));
    }
    if (u.pathname === '/branch') {
      const b = u.searchParams.get('b') || '0';
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `branch_srv=${b}; Path=/`,
      });
      return res.end(`<!doctype html><html><head><title>Branch ${b}</title></head><body><p id="b">${b}</p></body></html>`);
    }
    res.writeHead(404);
    res.end('not found');
  });
});

let daemon;
const startDaemon = async (extra = []) => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(root + '/build/marrowd', [
    '--socket', sock, '--vault', vault,
    '--max-workers', '16', '--threads', '4',
    '--settle-ms', '200', '--max-checkpoints', '4', '--max-checkpoint-mb', '64',
    ...extra,
  ], { stdio: ['ignore', fd, fd], env: { ...process.env, MARROW_MASTER_KEY: KEY } });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);
};
const stopDaemon = async (sig = 'SIGTERM') => { daemon.kill(sig); return daemon.done; };

const findRef = (snap, name) => {
  let hit = null;
  const walk = n => {
    if (!n || typeof n !== 'object') return;
    if (n.name === name && n.ref) hit ??= n.ref;
    Object.values(n).forEach(walk);
  };
  walk(snap);
  return hit;
};

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;

  await startDaemon();
  check('create profiles', (await cli('profile', 'create', '--count', '4')).json.count, 4);

  // ---- 1. Deep Live Checkpoint & Exact Restore ----
  const snap0 = (await cli('open', 'p1', site + '/app')).json;
  check('open /app', snap0.title, 'Checkpoint App');
  const incRef = findRef(snap0, 'Increment');
  check('found Increment @eN ref', /^@e\d+$/.test(incRef || ''), true);

  await cli('act', 'p1', 'type', '#note', 'saved-note', '--no-snapshot');
  await cli('act', 'p1', 'click', '#agree', '--no-snapshot');
  await cli('act', 'p1', 'select', '#plan', 'pro', '--no-snapshot');
  // Arm a 650ms timer (> 500ms settle threshold so it stays pending at checkpoint time).
  await cli('act', 'p1', 'eval', "window.armTimer(650, 'cp-timer'); 'armed'");
  check('timer pending before checkpoint', (await cli('act', 'p1', 'eval', 'window.timerLog.length')).json.value, 0);

  const cp1 = await cli('checkpoint', 'create', 'p1', '--label', 'clean-state');
  check('checkpoint create ok', [cp1.code, Boolean(cp1.json && cp1.json.checkpoint_id), cp1.json.profile, cp1.json.label, cp1.json.bytes > 0, cp1.json.created_ms > 0], [0, true, 'p1', 'clean-state', true, true]);
  const cpId = cp1.json.checkpoint_id;

  const list1 = await cli('checkpoint', 'list', 'p1');
  check('checkpoint list metadata safe (no secrets)', [list1.code, list1.json.count, list1.json.checkpoints[0].checkpoint_id, list1.out.includes('sess_secret_999'), list1.out.includes('client_pref')], [0, 1, cpId, false, false]);
  const st1 = (await cli('stats')).json;
  check('stats accounts checkpoints', [st1.checkpoints, st1.checkpoint_bytes > 0, st1.speculative_profiles], [1, true, 0]);

  // Wait for timer to fire on original p1, then heavily mutate EVERYTHING.
  const wOrig = (await cli('wait', 'p1', '--text', 'cp-timer', '--timeout-ms', '2000')).json;
  check('original timer fired before restore', wOrig.ok, true);
  await cli('act', 'p1', 'eval', `
    topLex = 9999;
    window.bump(); window.bump();
    window.stateMap.set('k1', 'CORRUPTED'); window.stateMap.set('extra', 'bad');
    window.stateSet.add('CORRUPTED');
    window.u8[0] = 0; window.dv.setFloat64(8, -99.0, true);
    window.big = 1n;
    window.gen.next();
    document.getElementById('note').value = 'mutated-note';
    document.getElementById('agree').checked = false;
    localStorage.setItem('stage', 'mutated');
    sessionStorage.setItem('sess', 'mutated');
    document.cookie = 'client_pref=mutated; path=/';
    'mutated'
  `);
  check('p1 mutated before restore', (await cli('act', 'p1', 'eval', 'topLex')).json.value, 10001);

  // Restore p1 back to cp1!
  const rest1 = await cli('checkpoint', 'restore', 'p1', cpId);
  check('checkpoint restore ok', [rest1.code, rest1.json.restored, rest1.json.checkpoint_id, rest1.json.timers], [0, true, cpId, 1]);

  // Verify EVERY piece of live state was restored identically!
  const verifyRestored = (await cli('act', 'p1', 'eval', `JSON.stringify({
    lex: topLex,
    c: topConst,
    map: window.stateMap.get('k1') + ':' + window.stateMap.size,
    setOk: window.stateSet.has('s1') && !window.stateSet.has('CORRUPTED'),
    u8: window.u8[0] + ',' + window.u8[1],
    dvOk: Math.abs(window.dv.getFloat64(8, true) - 2.718281828) < 1e-9,
    bigOk: window.big === 987654321098765432109876543210n,
    symOk: window.sym === Symbol.for('marrow.cp.sym'),
    bound: window.boundAdd(3),
    reNext: window.re.exec('item10 item20')[1],
    genNext: window.gen.next().value,
    note: document.getElementById('note').value,
    agree: document.getElementById('agree').checked,
    plan: document.getElementById('plan').value,
    counter: document.getElementById('counter').textContent,
    timerOut: document.getElementById('timerOut').textContent,
    ls: localStorage.getItem('stage'),
    ss: sessionStorage.getItem('sess'),
    ck: document.cookie
  })`)).json;
  const vr = JSON.parse(verifyRestored.value);
  check('restored lex & const', [vr.lex, vr.c], [100, 'immutable-ok']);
  check('restored Map & Set', [vr.map, vr.setOk], ['v1:2', true]);
  check('restored ArrayBuffer/TypedArray/DataView', [vr.u8, vr.dvOk], ['77,88', true]);
  check('restored BigInt/Symbol.for/Bound/RegExp/Generator', [vr.bigOk, vr.symOk, vr.bound, vr.reNext, vr.genNext], [true, true, 58, '20', 'step-2']);
  check('restored DOM, form state, storage, cookies', [vr.note, vr.agree, vr.plan, vr.counter, vr.timerOut, vr.ls, vr.ss, vr.ck.includes('client_pref=v1')], ['saved-note', true, 'pro', 'count=0', 'none', 'initial', 's0', true]);

  // @eN ref captured BEFORE checkpoint must still work immediately after restore!
  const clickAfter = await cli('act', 'p1', 'click', incRef, '--no-snapshot');
  check('pre-checkpoint @eN ref works after restore', [clickAfter.code, (await cli('act', 'p1', 'eval', "document.getElementById('counter').textContent")).json.value], [0, 'count=7,lex=101']);

  // Restored timer must fire accurately!
  const wRestored = (await cli('wait', 'p1', '--text', 'cp-timer', '--timeout-ms', '2000')).json;
  check('restored pending setTimeout fires accurately', wRestored.ok, true);

  // ---- 2. Parallel Speculative Exploration Across 4 Lanes + Side-Effect Firewall ----
  const f1 = (await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b1', '--speculative')).json;
  const f2 = (await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b2', '--speculative')).json;
  const f3 = (await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b3', '--speculative')).json;
  const f4 = (await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b4', '--speculative')).json;
  const lanes = new Set([f1.lane, f2.lane, f3.lane, f4.lane]);
  check('4 speculative forks spread across 4 worker lanes', [f1.speculative, f1.net_policy, lanes.size], [true, 'readonly', 4]);
  const b1Show = await cli('profile', 'show', 'b1');
  check('speculative profile show has no secrets', [b1Show.json.speculative, b1Show.out.includes('sess_secret_999')], [true, false]);

  // True parallel execution across lanes: 4 simultaneous 280ms GETs must finish well under 750ms!
  const tPar0 = Date.now();
  const parRes = await Promise.all([
    rpc('fetch', { profile: 'b1', method: 'GET', url: site + '/api/slow?ms=280&tag=1' }, 101),
    rpc('fetch', { profile: 'b2', method: 'GET', url: site + '/api/slow?ms=280&tag=2' }, 102),
    rpc('fetch', { profile: 'b3', method: 'GET', url: site + '/api/slow?ms=280&tag=3' }, 103),
    rpc('fetch', { profile: 'b4', method: 'GET', url: site + '/api/slow?ms=280&tag=4' }, 104),
  ]);
  const parMs = Date.now() - tPar0;
  check('4 speculative branches execute truly in parallel across lanes', [parRes.every(r => r.result && r.result.status === 200), parMs < 750], [true, true]);

  // Verify safe GET read carries copied HttpOnly cookie!
  const safeGet = await cli('fetch', 'b1', 'GET', site + '/api/read');
  check('readonly speculative GET carries parent HttpOnly cookie', [safeGet.code, JSON.parse(safeGet.json.body).hasAuth], [0, true]);
  await cli('act', 'b1', 'click', '#fetchGetBtn', '--no-snapshot');
  await cli('wait', 'b1', '--text', 'read:true:auth', '--timeout-ms', '1500');
  check('readonly speculative JS fetch GET succeeds with copied cookies', (await cli('act', 'b1', 'eval', "document.getElementById('readout').textContent")).json.value, 'read:true:auth');

  // Verify Side-Effect Firewall blocks EVERY mutating vector with ZERO server mutations!
  const mutBefore = mutations.length;
  check('zero mutations so far', mutBefore, 0);

  // 2a. HTML form POST submit via click and submit!
  const blkFormClick = await cli('act', 'b1', 'click', '#buyBtn');
  check('readonly blocks HTML form POST click', [blkFormClick.code, blkFormClick.errJson.error.code, blkFormClick.errJson.error.data.reason, blkFormClick.errJson.error.data.speculative_blocked, blkFormClick.errJson.error.data.method], [1, -32015, 'speculative_blocked', true, 'POST']);
  const blkFormSub = await cli('act', 'b1', 'submit', '#orderForm');
  check('readonly blocks HTML form POST submit', [blkFormSub.code, blkFormSub.errJson.error.data.speculative_blocked], [1, true]);

  // 2b. JS fetch POST (via eval and via button click)!
  const blkJsPost = await cli('act', 'b2', 'eval', "fetch('/api/mutate', { method: 'POST', body: 'x' })");
  check('readonly blocks JS fetch POST', [blkJsPost.code, blkJsPost.errJson.error.code, blkJsPost.errJson.error.data.speculative_blocked], [1, -32015, true]);
  const blkBtnPost = await cli('act', 'b2', 'click', '#fetchPostBtn');
  check('readonly blocks onclick fetch POST', [blkBtnPost.code, /SpeculativeBlocked/.test(blkBtnPost.err)], [1, true]);

  // 2c. JS XMLHttpRequest PUT / DELETE!
  const blkXhr = await cli('act', 'b2', 'eval', "new Promise(r => { const x = new XMLHttpRequest(); x.open('DELETE', '/api/mutate'); x.onerror = () => r('xhr-blocked'); x.onload = () => r('xhr-leaked'); x.send(); })");
  check('readonly blocks XHR DELETE', [blkXhr.code, blkXhr.json.value], [0, 'xhr-blocked']);
  check('console logged SpeculativeBlocked for XHR', (await cli('console', 'b2')).out, /SpeculativeBlocked.*DELETE/);

  // 2d. CLI/Tier-1 marrow fetch POST/PUT/PATCH/DELETE on speculative branch!
  const blkFetchPost = await cli('fetch', 'b3', 'POST', site + '/api/mutate', '--json', '{"a":1}');
  const blkFetchPut = await cli('fetch', 'b3', 'PUT', site + '/api/mutate', '--body', 'x');
  const blkFetchDel = await cli('fetch', 'b3', 'DELETE', site + '/api/mutate');
  check('readonly blocks marrow fetch POST/PUT/DELETE', [
    blkFetchPost.code, blkFetchPost.errJson.error.data.speculative_blocked,
    blkFetchPut.code, blkFetchPut.errJson.error.data.speculative_blocked,
    blkFetchDel.code, blkFetchDel.errJson.error.data.speculative_blocked,
  ], [1, true, 1, true, 1, true]);

  // ZERO mutating requests must have hit our real local HTTP server!
  check('ZERO mutations hit real server under readonly firewall', mutations.length, 0);

  // 2e. Offline policy blocks even GET reads!
  const fOff = await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b_off', '--speculative', '--net-policy', 'offline');
  check('fork offline branch', [fOff.code, fOff.json.net_policy], [0, 'offline']);
  const reqsBeforeOff = allReqs.length;
  const blkOffGet = await cli('fetch', 'b_off', 'GET', site + '/api/read');
  const blkOffOpen = await cli('open', 'b_off', site + '/api/read');
  check('offline blocks GET fetch and open', [blkOffGet.code, blkOffGet.errJson.error.data.policy, blkOffOpen.code, blkOffOpen.errJson.error.data.policy, allReqs.length - reqsBeforeOff], [1, 'offline', 1, 'offline', 0]);

  // 2f. Explicit live opt-in policy allows POST while still isolating SQLite!
  const fLiveNet = await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'b_live_net', '--speculative', '--net-policy', 'live');
  check('fork explicit live net_policy branch', [fLiveNet.code, fLiveNet.json.net_policy], [0, 'live']);
  const okLivePost = await cli('fetch', 'b_live_net', 'POST', site + '/api/mutate', '--json', '{"optin":true}');
  check('explicit live net_policy allows POST', [okLivePost.code, mutations.length], [0, 1]);

  // 2g. Direct live fork (without creating a checkpoint first)!
  const fDirect = await cli('checkpoint', 'fork', 'p1', '--into', 'b_direct', '--speculative');
  check('live fork directly from p1 without checkpoint', [fDirect.code, fDirect.json.forked, fDirect.json.speculative, (await cli('act', 'b_direct', 'eval', 'topLex')).json.value], [0, true, true, 101]);

  // 2h. Non-speculative fork into a real vaulted profile (p2) persists independently!
  const fVault = await cli('checkpoint', 'fork', 'p1', cpId, '--into', 'p2');
  check('non-speculative fork into p2 succeeds', [fVault.code, fVault.json.forked, fVault.json.speculative, fVault.json.profile, (await cli('act', 'p2', 'eval', 'topLex')).json.value], [0, true, false, 'p2', 100]);

  // ---- 3. Persistence Firewall, Atomic Promote & Discard ----
  // Give each of the 4 parallel branches distinct state!
  await cli('act', 'b1', 'eval', "localStorage.setItem('winner', 'loser-1'); document.cookie = 'choice=1; path=/'; topLex = 111;");
  await cli('act', 'b2', 'eval', "localStorage.setItem('winner', 'loser-2'); document.cookie = 'choice=2; path=/'; topLex = 222;");
  await cli('act', 'b3', 'eval', "localStorage.setItem('winner', 'winner-3'); document.cookie = 'choice=3; path=/'; topLex = 777; document.getElementById('note').value = 'winning-note';");
  await cli('act', 'b4', 'eval', "localStorage.setItem('winner', 'loser-4'); document.cookie = 'choice=4; path=/'; topLex = 444;");

  // Parent p1 MUST be completely untouched by all 4 branches!
  check('parent untouched before promote', [(await cli('act', 'p1', 'eval', 'topLex')).json.value, (await cli('act', 'p1', 'eval', "localStorage.getItem('winner')")).json.value], [101, null]);

  // Promote ONLY b3 into p1!
  const prom = await cli('checkpoint', 'promote', 'b3', '--into', 'p1');
  check('promote winning branch b3 into p1', [prom.code, prom.json.promoted, prom.json.profile, prom.json.discarded_source], [0, true, 'p1', true]);
  check('promoted branch b3 is discarded after promote', (await cli('snapshot', 'b3')).code, 1);
  check('p1 has promoted live JS/DOM/storage/cookie state', [
    (await cli('act', 'p1', 'eval', 'topLex')).json.value,
    (await cli('act', 'p1', 'eval', "document.getElementById('note').value")).json.value,
    (await cli('act', 'p1', 'eval', "localStorage.getItem('winner')")).json.value,
    (await cli('act', 'p1', 'eval', "document.cookie.includes('choice=3')")).json.value,
  ], [777, 'winning-note', 'winner-3', true]);

  // Discard all losing branches (via checkpoint discard AND evict)!
  check('discard b1', (await cli('checkpoint', 'discard', 'b1')).json.discarded, true);
  check('discard b2', (await cli('checkpoint', 'discard', 'b2')).json.discarded, true);
  check('evict b4', (await cli('evict', 'b4')).json.evicted, true);
  check('discard b_off', (await cli('checkpoint', 'discard', 'b_off')).json.discarded, true);
  check('discard b_live_net', (await cli('checkpoint', 'discard', 'b_live_net')).json.discarded, true);
  check('discard b_direct', (await cli('checkpoint', 'discard', 'b_direct')).json.discarded, true);
  check('zero speculative branches remain', (await cli('stats')).json.speculative_profiles, 0);

  // Restart daemon cleanly and verify ONLY promoted branch b3 persisted to encrypted vault!
  check('clean daemon stop', await stopDaemon(), 0);
  await startDaemon();
  check('promoted storage survives daemon restart', (await cli('act', 'p1', 'eval', "localStorage.getItem('winner')")).json.value, 'winner-3');
  check('promoted cookie survives daemon restart', (await cli('act', 'p1', 'eval', "document.cookie.includes('choice=3')")).json.value, true);
  check('losing branch cookies never leaked to p1', (await cli('act', 'p1', 'eval', "document.cookie.includes('choice=1') || document.cookie.includes('choice=2') || document.cookie.includes('choice=4')")).json.value, false);

  // ---- 4. Bounded Checkpoint Store LRU Eviction, Delete & Memory Hygiene ----
  const createdIds = [];
  for (let i = 1; i <= 6; i++) {
    const r = await cli('checkpoint', 'create', 'p1', '--label', `lru-${i}`);
    check(`create lru-${i}`, r.code, 0);
    createdIds.push(r.json.checkpoint_id);
  }
  const lruList = (await cli('checkpoint', 'list')).json;
  check('bounded checkpoint cap (--max-checkpoints 4) evicts oldest LRU', [lruList.count, lruList.max_checkpoints, lruList.checkpoints.some(c => c.checkpoint_id === createdIds[0])], [4, 4, false]);
  for (const c of lruList.checkpoints) {
    check(`delete ${c.checkpoint_id}`, (await cli('checkpoint', 'delete', c.checkpoint_id)).json.deleted, true);
  }
  const stEmpty = (await cli('stats')).json;
  check('checkpoint store empty after deletes', [stEmpty.checkpoints, stEmpty.checkpoint_bytes], [0, 0]);

  // Stress cycle: 12 create -> fork -> act -> discard -> delete cycles with zero leaks!
  const rssStart = (await cli('stats')).json.rss_bytes;
  for (let i = 0; i < 12; i++) {
    const c = (await cli('checkpoint', 'create', 'p1', '--label', `cyc-${i}`)).json;
    const f = (await cli('checkpoint', 'fork', 'p1', c.checkpoint_id, '--into', `cyc_b_${i}`, '--speculative')).json;
    await cli('act', f.profile, 'eval', `topLex = ${i}; new Array(2000).fill('x').join('')`);
    await cli('checkpoint', 'discard', f.profile);
    await cli('checkpoint', 'delete', c.checkpoint_id);
  }
  const stEnd = (await cli('stats')).json;
  check('12 create/fork/discard/delete cycles leak 0 store entries', [stEnd.checkpoints, stEnd.checkpoint_bytes, stEnd.speculative_profiles], [0, 0, 0]);
  check('RSS stayed bounded across 12 fork/discard cycles', stEnd.rss_bytes < rssStart + 64 * 1024 * 1024, true);

  // ---- 5. MCP Checkpoint Tools End-to-End (interactive JSON-RPC over stdio) ----
  const mcpProc = spawn(root + '/build/marrow', ['--socket', sock, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let mcpBuf = '';
  const mcpWaiters = new Map();
  mcpProc.stdout.on('data', d => {
    mcpBuf += d;
    let nl;
    while ((nl = mcpBuf.indexOf('\n')) >= 0) {
      const line = mcpBuf.slice(0, nl).trim();
      mcpBuf = mcpBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const fn = mcpWaiters.get(msg.id);
      if (fn) { mcpWaiters.delete(msg.id); fn(msg); }
    }
  });
  let mcpSeq = 0;
  const mcpCall = (method, params) => new Promise((resolve, reject) => {
    const id = ++mcpSeq;
    const t = setTimeout(() => reject(new Error(`mcp timeout: ${method}`)), 10000);
    mcpWaiters.set(id, m => { clearTimeout(t); resolve(m); });
    mcpProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const mcpInit = await mcpCall('initialize', { protocolVersion: '2025-06-18' });
  mcpProc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const mcpTools = await mcpCall('tools/list', {});
  const mcpNames = mcpTools.result.tools.map(t => t.name);
  check('mcp exposes all 7 checkpoint tools', [
    mcpInit.result.protocolVersion,
    ['checkpoint_create', 'checkpoint_list', 'checkpoint_restore', 'checkpoint_delete', 'checkpoint_fork', 'checkpoint_promote', 'checkpoint_discard'].every(n => mcpNames.includes(n)),
  ], ['2025-06-18', true]);

  const mcpCp = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_create', arguments: { profile: 'p1', label: 'mcp-cp' } })).result.content[0].text);
  const mcpList = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_list', arguments: { profile: 'p1' } })).result.content[0].text);
  const mcpFork1 = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_fork', arguments: { profile: 'p1', checkpoint_id: mcpCp.checkpoint_id, into: 'mcp_b1', speculative: true } })).result.content[0].text);
  const mcpFork2 = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_fork', arguments: { profile: 'p1', checkpoint_id: mcpCp.checkpoint_id, into: 'mcp_b2', speculative: true } })).result.content[0].text);
  const mcpRest = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_restore', arguments: { profile: 'p1', checkpoint_id: mcpCp.checkpoint_id } })).result.content[0].text);
  const mcpProm = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_promote', arguments: { profile: 'mcp_b1', into: 'p1' } })).result.content[0].text);
  const mcpDisc = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_discard', arguments: { profile: 'mcp_b2' } })).result.content[0].text);
  const mcpDel = JSON.parse((await mcpCall('tools/call', { name: 'checkpoint_delete', arguments: { checkpoint_id: mcpCp.checkpoint_id } })).result.content[0].text);
  mcpProc.stdin.end();
  await new Promise(r => mcpProc.on('close', r));
  check('mcp full checkpoint lifecycle (create/list/fork/restore/promote/discard/delete)', [
    Boolean(mcpCp.checkpoint_id), mcpList.count >= 1, mcpFork1.forked, mcpFork2.speculative,
    mcpRest.restored, mcpProm.promoted, mcpDisc.discarded, mcpDel.deleted,
  ], [true, true, true, true, true, true, true, true]);

  check('final clean stop', await stopDaemon(), 0);
  server.close();

  // Security invariants: vault encrypted, log clean!
  const dbBytes = fs.readFileSync(vault, 'latin1');
  const logText = fs.readFileSync(log, 'latin1');
  check('vault holds zero plaintext secrets or losing branches', [dbBytes.includes('sess_secret_999'), dbBytes.includes('winner-3'), dbBytes.includes('loser-1')], [false, false, false]);
  check('log holds zero secrets', [logText.includes('sess_secret_999'), logText.includes(KEY)], [false, false]);

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad, parallel_4lane_ms: parMs, rss_mb: Math.round(stEnd.rss_bytes / 1048576) }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL stopped early:', e);
  try { daemon && daemon.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
});
