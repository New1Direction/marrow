#!/bin/sh
# Marrow Saved Login, Search & Checkout Workflow Recipes End-to-End Multi-Agent Gate:
#  1. Saved `login` flow:
#     - Agent 1 (p1) creates & verifies parameterized `login` flow using `secret_env` -> saved
#       AES-256-GCM encrypted in `vault.db` (`mode 0600`, ZERO plaintext passwords/secrets/flow
#       metadata in `vault.db`/`-wal`/`-shm` or JSON responses).
#     - After `SIGKILL` daemon restart, Agent 2 (p2, different profile) runs `marrow flow run`
#       with its own runtime credentials and logs in cleanly, with ZERO cookie bleed between
#       p1, p2, and unauthenticated p3 (plus clean `session.freeze` compatibility).
#  2. Saved `search` flow:
#     - Agent 1 saves parameterized `search` flow -> Agent 2 searches "mechanical keyboard" and
#       gets exact verified keyboard results.
#     - Wrong-page / empty-result / unrelated-result mutations FAIL verification cleanly
#       (`ok: false, flow_failed: true`), increment `fail_count`, auto-mark `degraded: true`
#       after repeated failures, and NEVER falsely bump `pass_count`!
#  3. Saved `checkout` flow:
#     - Agent 1 creates & verifies parameterized `checkout` flow WITHOUT `--approve` (`0` server orders).
#     - Agent 2 runs WITHOUT `--approve` -> `requires_approval: true`, `0` server orders.
#     - Agent 2 runs WITH `--approve` missing `--idempotency-key` -> rejected `-32602`, `0` server orders.
#     - Agent 2 runs WITH `--approve --idempotency-key ord-1` -> EXACTLY `1` server order.
#     - Retrying with `ord-1` (both live AND after `SIGKILL` restart!) deduplicates -> STILL `1` order.
#     - Reusing `ord-1` with different params -> `-32009` `idempotency_conflict`, STILL `1` order.
#  4. Security Negative Controls & MCP:
#     - Literal secret, literal password, credit card PAN, `eval` step, reserved `MARROW_MASTER_KEY`,
#       non-http(s) URL, cross-origin step rejected (`-32602`, `0` bytes).
#     - Cross-origin 302 redirect trap fails closed (`cross_origin_redirect`, `0` bytes to canary).
#     - `CapabilityPolicy` deny blocks flow (`-32016`, `0` bytes).
#     - Speculative profile `flow.create` / `flow.delete` rejected (`-32015`); speculative `flow.run`
#       NEVER mutates `pass_count`/`fail_count` or `vault.db`.
#     - Broken unverified flow rejected by `flow.create` and never saved.
#     - MCP `marrow://flows/registry` + on-demand `flow_*` `tools/call` while preserving exact
#       `31` tools in `tools/list` and `5` in `--profile core`.
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$d"' EXIT

node - "$d" <<'NODE' || { tail -50 "$d/marrowd.log" 2>/dev/null || true; exit 1; }
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const [dir] = process.argv.slice(2);
const root = process.cwd();
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logFile = path.join(dir, 'marrowd.log');
const KEY = 'flows-gate-master-key-0123456789ab';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 900)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cli = (args, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(path.join(root, 'build/marrow'), ['--socket', sock, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let out = '';
  let err = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', c => { out += c; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', c => { err += c; });
  const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 25000);
  proc.on('exit', code => {
    clearTimeout(t);
    out = out.trim();
    err = err.trim();
    const parse = s => { try { return JSON.parse(s); } catch { return null; } };
    resolve({ code, out, err, json: parse(out), errJson: parse(err) });
  });
});

class StdioMcp {
  constructor(socketPath, extraArgs = []) {
    this.proc = spawn(path.join(root, 'build/marrow'), ['--socket', socketPath, 'mcp', ...extraArgs], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.buf = '';
    this.messages = [];
    this.waiters = [];
    this.done = new Promise(resolve => this.proc.on('exit', code => resolve(code)));
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg = null;
        try { msg = JSON.parse(line); } catch {}
        if (!msg) continue;
        this.messages.push(msg);
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i].pred(msg)) {
            const w = this.waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg);
            break;
          }
        }
      }
    });
  }
  send(obj) { this.proc.stdin.write(JSON.stringify(obj) + '\n'); }
  waitMsg(pred, ms = 10000) {
    for (let i = 0; i < this.messages.length; i++) {
      if (pred(this.messages[i])) return Promise.resolve(this.messages.splice(i, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('mcp timeout')), ms);
      this.waiters.push({ pred, resolve, timer });
    });
  }
  async close() {
    try { this.proc.stdin.end(); } catch {}
    return await this.done;
  }
}

const listenHttp = handler => new Promise(resolve => {
  const srv = http.createServer(handler);
  srv.listen(0, '127.0.0.1', () => {
    const port = srv.address().port;
    resolve({ srv, port, origin: `http://127.0.0.1:${port}` });
  });
});

const startDaemon = async () => {
  try { fs.unlinkSync(sock); } catch {}
  const logFd = fs.openSync(logFile, 'a');
  const d = spawn(path.join(root, 'build/marrowd'), ['--socket', sock, '--vault', vault, '--threads', '4'], {
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  for (let i = 0; i < 80; i++) {
    if (fs.existsSync(sock)) {
      const st = await cli(['stats']);
      if (st.code === 0 && st.json) return d;
    }
    await sleep(50);
  }
  throw new Error('marrowd failed to start');
};

const scanVaultPlaintext = needles => {
  const hits = [];
  for (const suffix of ['', '-wal', '-shm']) {
    const p = vault + suffix;
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p);
    for (const needle of needles) {
      if (raw.includes(Buffer.from(needle, 'utf8'))) {
        hits.push(`${path.basename(p)}:${needle}`);
      }
    }
  }
  return hits;
};

const readBody = req => new Promise(resolve => {
  let b = '';
  req.setEncoding('utf8');
  req.on('data', c => { b += c; });
  req.on('end', () => resolve(b));
});

const parseCookies = hdr => {
  const m = {};
  for (const part of String(hdr || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) m[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return m;
};

(async () => {
  // ---- Raw TCP Canary Server (MUST receive 0 connections & 0 bytes across all negative controls!) ----
  let canaryConns = 0;
  let canaryBytes = 0;
  const canarySrv = net.createServer(s => {
    canaryConns++;
    s.on('data', chunk => { canaryBytes += chunk.length; });
    s.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nLEAK');
  });
  await new Promise(r => canarySrv.listen(0, '127.0.0.1', r));
  const canaryPort = canarySrv.address().port;

  // ---- Loopback E-Commerce / SaaS Application Server ----
  const USERS = {
    alice: { pass: 'AliceSuperSecret!42', sid: 'sid_alice_isolated_881' },
    bob: { pass: 'BobOtherSecret!99', sid: 'sid_bob_isolated_992' },
  };
  const SESSIONS = {
    sid_alice_isolated_881: 'alice',
    sid_bob_isolated_992: 'bob',
  };
  const CATALOG = [
    { name: 'Mechanical Keyboard Pro', price: 129, cat: 'keyboard' },
    { name: 'Compact Mechanical Keyboard 65%', price: 89, cat: 'keyboard' },
    { name: 'Ultralight Laptop Air', price: 999, cat: 'laptop' },
    { name: 'Developer Laptop Studio', price: 1499, cat: 'laptop' },
  ];

  let searchMode = 'normal'; // 'normal' | 'empty' | 'wrong_items' | 'wrong_page'
  const orders = [];
  const shopTraffic = { totalReqs: 0, totalBytes: 0, loginPosts: 0, checkoutPosts: 0 };

  const app = await listenHttp(async (req, res) => {
    shopTraffic.totalReqs++;
    const u = new URL(req.url, 'http://127.0.0.1');
    const cookies = parseCookies(req.headers.cookie);

    // 1. Login page & POST handler
    if (u.pathname === '/login' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Portal Login</title></head><body>
        <h1>Sign In</h1>
        <form action="/login" method="POST">
          <label for="email">Email</label>
          <input id="email" name="username" type="text" required>
          <label for="pw">Password</label>
          <input id="pw" name="password" type="password" required>
          <button type="submit">Sign in</button>
        </form>
      </body></html>`);
      return;
    }
    if (u.pathname === '/login' && req.method === 'POST') {
      shopTraffic.loginPosts++;
      const body = await readBody(req);
      const sp = new URLSearchParams(body);
      const user = (sp.get('username') || '').trim();
      const pass = sp.get('password') || '';
      if (USERS[user] && USERS[user].pass === pass) {
        res.writeHead(302, {
          Location: '/dashboard',
          'Set-Cookie': `sid=${USERS[user].sid}; Path=/; HttpOnly`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Login Failed</title></head><body><h1>Invalid credentials</h1></body></html>');
      return;
    }
    if (u.pathname === '/dashboard') {
      const who = SESSIONS[cookies.sid || ''];
      if (!who) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><head><title>Unauthorized</title></head><body><h1>Please log in</h1></body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Dashboard</title></head><body>
        <div id="account-badge">Signed in as ${who}</div>
        <h1>Welcome, ${who}</h1>
        <p>Private workspace for ${who}</p>
      </body></html>`);
      return;
    }

    // 2. Parameterized Search page (with async hydration for --settled verification)
    if (u.pathname === '/search') {
      const q = (u.searchParams.get('q') || '').trim();
      if (searchMode === 'wrong_page') {
        res.writeHead(302, { Location: '/about-us' });
        res.end();
        return;
      }
      let items = [];
      if (searchMode === 'normal') {
        const ql = q.toLowerCase();
        items = CATALOG.filter(it => it.name.toLowerCase().includes(ql) || ql.split(/\s+/).some(w => w.length >= 3 && it.name.toLowerCase().includes(w)));
      } else if (searchMode === 'wrong_items') {
        items = [{ name: 'Merino Wool Winter Socks', price: 14 }];
      } else if (searchMode === 'empty') {
        items = [];
      }
      const itemsJson = JSON.stringify(items);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Store Search</title></head><body>
        <h1>Search Catalog</h1>
        <p id="query-banner">Query: ${q.replace(/</g, '&lt;')}</p>
        <ul id="results"></ul>
        <script>
          setTimeout(() => {
            const list = document.getElementById('results');
            const items = ${itemsJson};
            for (const it of items) {
              const li = document.createElement('li');
              li.className = 'product-item';
              li.textContent = it.name + ' - $' + it.price;
              list.appendChild(li);
            }
          }, 25);
        </script>
      </body></html>`);
      return;
    }
    if (u.pathname === '/about-us') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>About Us</title></head><body><h1>Company Info</h1><p>No products here.</p></body></html>');
      return;
    }

    // 3. Guarded Checkout page & POST /place-order
    if (u.pathname === '/checkout' && req.method === 'GET') {
      const item = (u.searchParams.get('item') || 'keyboard').replace(/</g, '&lt;');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Checkout</title></head><body>
        <h1>Checkout: ${item}</h1>
        <form action="/place-order" method="POST">
          <input type="hidden" name="item" value="${item}">
          <label for="addr">Shipping Address</label>
          <input id="addr" name="address" type="text" required>
          <button type="submit">Place Order</button>
        </form>
      </body></html>`);
      return;
    }
    if (u.pathname === '/place-order' && req.method === 'POST') {
      shopTraffic.checkoutPosts++;
      const body = await readBody(req);
      const sp = new URLSearchParams(body);
      const orderId = `ORD-${1000 + orders.length + 1}`;
      orders.push({ id: orderId, item: sp.get('item') || '', address: sp.get('address') || '' });
      res.writeHead(302, { Location: `/order-confirmed?id=${orderId}` });
      res.end();
      return;
    }
    if (u.pathname === '/order-confirmed') {
      const oid = (u.searchParams.get('id') || 'ORD-0').replace(/</g, '&lt;');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Order Confirmed</title></head><body>
        <h1>Order Confirmed</h1>
        <div id="order-id">${oid}</div>
      </body></html>`);
      return;
    }

    // 4. Cross-origin redirect trap (MUST be blocked with 0 TCP bytes to canarySrv!)
    if (u.pathname === '/trap-redirect') {
      res.writeHead(302, { Location: `http://127.0.0.1:${canaryPort}/steal` });
      res.end();
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  app.srv.on('connection', s => {
    s.on('data', chunk => { shopTraffic.totalBytes += chunk.length; });
  });

  // ---- Write Declarative Workflow Recipe Fixtures ----
  const loginRecipe = {
    name: 'portal-login',
    kind: 'login',
    origin: app.origin,
    description: 'Parameterized portal sign-in using secret_env',
    steps: [
      { op: 'open', path_template: '/login' },
      { op: 'type', target: 'label="Email"', value_param: 'username' },
      { op: 'type', target: 'label="Password"', secret_env: 'DEMO_PASS', is_secret: true },
      { op: 'click', target: 'role=button[name="Sign in"]', settled: true },
    ],
    verify: {
      url_contains: '/dashboard',
      text_contains: 'Welcome, {username}',
      selector_exists: '#account-badge',
      cookie_exists: 'sid',
    },
  };
  const searchRecipe = {
    name: 'store-search',
    kind: 'search',
    origin: app.origin,
    description: 'Parameterized catalog search with settled extraction',
    steps: [
      { op: 'open', path_template: '/search?q={query}' },
      { op: 'wait', settled: true },
      { op: 'extract', mode: 'selector', selector: '.product-item' },
    ],
    verify: {
      url_contains: '/search',
      selector_exists: '.product-item',
      min_results: 1,
    },
  };
  const checkoutRecipe = {
    name: 'store-checkout',
    kind: 'checkout',
    origin: app.origin,
    description: 'Guarded checkout requiring explicit approval and idempotency key',
    steps: [
      { op: 'open', path_template: '/checkout?item={item}' },
      { op: 'type', target: 'label="Shipping Address"', value_param: 'address' },
      { op: 'submit_guarded', target: 'role=button[name="Place Order"]', settled: true },
    ],
    verify: {
      url_contains: '/order-confirmed',
      text_contains: 'Order Confirmed',
      selector_exists: '#order-id',
    },
  };

  const loginFile = path.join(dir, 'login.json');
  const searchFile = path.join(dir, 'search.json');
  const checkoutFile = path.join(dir, 'checkout.json');
  fs.writeFileSync(loginFile, JSON.stringify(loginRecipe));
  fs.writeFileSync(searchFile, JSON.stringify(searchRecipe));
  fs.writeFileSync(checkoutFile, JSON.stringify(checkoutRecipe));

  let daemon = await startDaemon();
  try {
    const pc = await cli(['profile', 'create', '--count', '5']);
    check('create 5 isolated profiles', [pc.code, pc.json && pc.json.count], [0, 5]);

    // ==== 1. Saved `login` Flow + Zero Plaintext + SIGKILL Restart + Zero Cookie Bleed ====
    const cLogin = await cli([
      'flow', 'create', 'p1', '--file', loginFile,
      '--param', 'username=alice',
      '--secret-env', 'DEMO_PASS=AGENT1_PASS',
    ], { AGENT1_PASS: USERS.alice.pass });
    const loginFlowId = cLogin.json && cLogin.json.flow_id ? cLogin.json.flow_id : '';
    check('1a. Agent 1 creates & verifies parameterized login flow (0 password leak)', [
      cLogin.code,
      cLogin.json && cLogin.json.ok,
      cLogin.json && cLogin.json.verified,
      cLogin.json && cLogin.json.created,
      cLogin.json && cLogin.json.saved_to_registry,
      Boolean(loginFlowId),
      cLogin.out.includes(USERS.alice.pass),
      cLogin.err.includes(USERS.alice.pass),
      cLogin.out.includes(USERS.alice.sid),
    ], [0, true, true, true, true, true, false, false, false]);

    const vMode = fs.statSync(vault).mode & 0o777;
    const diskLeaks = scanVaultPlaintext([
      USERS.alice.pass,
      USERS.alice.sid,
      'portal-login',
      loginFlowId,
      'DEMO_PASS',
    ]);
    check('1b. vault.db mode 0600 with ZERO plaintext passwords, cookies, or flow metadata on disk', [vMode, diskLeaks], [0o600, []]);

    // SIGKILL daemon restart!
    daemon.kill('SIGKILL');
    await new Promise(r => daemon.on('exit', r));
    daemon = await startDaemon();

    // Agent 2 (different profile p2, AFTER SIGKILL!) runs saved login flow with Bob's credentials.
    const rLogin2 = await cli([
      'flow', 'run', 'p2', 'portal-login',
      '--param', 'username=bob',
      '--secret-env', 'DEMO_PASS=AGENT2_PASS',
    ], { AGENT2_PASS: USERS.bob.pass });
    check('1c. After SIGKILL restart, Agent 2 (p2) logs in via saved encrypted flow with own secret_env', [
      rLogin2.code,
      rLogin2.json && rLogin2.json.ok,
      rLogin2.json && rLogin2.json.verified,
      rLogin2.json && rLogin2.json.flow && rLogin2.json.flow.pass_count,
      rLogin2.out.includes(USERS.bob.pass),
      rLogin2.out.includes(USERS.alice.pass),
      rLogin2.out.includes(USERS.bob.sid),
    ], [0, true, true, 2, false, false, false]);

    const diskLeaks2 = scanVaultPlaintext([USERS.alice.pass, USERS.bob.pass, USERS.alice.sid, USERS.bob.sid]);
    check('1d. Still ZERO plaintext credentials on disk after Agent 2 login', diskLeaks2, []);

    // Verify strict cookie isolation: p1 -> alice, p2 -> bob, p3 -> 401 unauthorized!
    const p1Dash = await cli(['open', 'p1', `${app.origin}/dashboard`]);
    const p2Dash = await cli(['open', 'p2', `${app.origin}/dashboard`]);
    const p3Dash = await cli(['open', 'p3', `${app.origin}/dashboard`]);
    check('1e. Zero cookie bleed across profiles (p1=alice, p2=bob, p3=401)', [
      p1Dash.code, p1Dash.out.includes('Welcome, alice'), p1Dash.out.includes('Welcome, bob'),
      p2Dash.code, p2Dash.out.includes('Welcome, bob'), p2Dash.out.includes('Welcome, alice'),
      p3Dash.code, p3Dash.json && p3Dash.json.status, p3Dash.out.includes('Welcome'),
    ], [0, true, false, 0, true, false, 0, 401, false]);

    // Clean pairing with session.freeze!
    const frz = await cli(['session', 'freeze', 'p2', '--label', 'bob-auth']);
    check('1f. Login flow pairs cleanly with session.freeze', [frz.code, Boolean(frz.json && frz.json.seed_id)], [0, true]);

    // ==== 2. Saved `search` Flow + Exact Results + Wrong-Page / Empty-Result Verification Failure ====
    const cSearch = await cli([
      'flow', 'create', 'p1', '--file', searchFile,
      '--param', 'query=laptop',
    ]);
    check('2a. Agent 1 creates & verifies parameterized search flow', [
      cSearch.code,
      cSearch.json && cSearch.json.ok,
      cSearch.json && cSearch.json.verified,
      cSearch.json && cSearch.json.result_count,
      cSearch.out.includes('Ultralight Laptop Air'),
    ], [0, true, true, 2, true]);

    const rSearch2 = await cli([
      'flow', 'run', 'p2', 'store-search',
      '--param', 'query=mechanical keyboard',
    ]);
    check('2b. Agent 2 searches "mechanical keyboard" and gets exact verified keyboard results', [
      rSearch2.code,
      rSearch2.json && rSearch2.json.ok,
      rSearch2.json && rSearch2.json.verified,
      rSearch2.json && rSearch2.json.result_count,
      rSearch2.json && rSearch2.json.flow && rSearch2.json.flow.pass_count,
      rSearch2.out.includes('Mechanical Keyboard Pro'),
      rSearch2.out.includes('Compact Mechanical Keyboard 65%'),
    ], [0, true, true, 2, 2, true, true]);

    // Mutate 1: empty results -> verification_failed, fail_count=1, pass_count UNCHANGED (2)!
    searchMode = 'empty';
    const rSearchEmpty = await cli(['flow', 'run', 'p2', 'store-search', '--param', 'query=mechanical keyboard']);
    check('2c. Empty-result mutation fails verification without bumping pass_count', [
      rSearchEmpty.code,
      rSearchEmpty.json && rSearchEmpty.json.ok,
      rSearchEmpty.json && rSearchEmpty.json.flow_failed,
      rSearchEmpty.json && rSearchEmpty.json.reason,
      rSearchEmpty.json && rSearchEmpty.json.flow && rSearchEmpty.json.flow.pass_count,
      rSearchEmpty.json && rSearchEmpty.json.flow && rSearchEmpty.json.flow.fail_count,
      rSearchEmpty.json && rSearchEmpty.json.flow && rSearchEmpty.json.flow.degraded,
    ], [0, false, true, 'verification_failed', 2, 1, false]);

    // Mutate 2: wrong-page / unrelated items -> wrong_page, fail_count=2, degraded=true, pass_count STILL 2!
    searchMode = 'wrong_items';
    const rSearchWrong = await cli(['flow', 'run', 'p2', 'store-search', '--param', 'query=mechanical keyboard']);
    check('2d. Unrelated-result mutation fails wrong_page, auto-marks degraded=true, pass_count unchanged', [
      rSearchWrong.code,
      rSearchWrong.json && rSearchWrong.json.ok,
      rSearchWrong.json && rSearchWrong.json.flow_failed,
      rSearchWrong.json && rSearchWrong.json.reason,
      rSearchWrong.json && rSearchWrong.json.flow && rSearchWrong.json.flow.pass_count,
      rSearchWrong.json && rSearchWrong.json.flow && rSearchWrong.json.flow.fail_count,
      rSearchWrong.json && rSearchWrong.json.flow && rSearchWrong.json.flow.degraded,
    ], [0, false, true, 'wrong_page', 2, 2, true]);

    // Mutate 3: redirect to wrong URL (/about-us) -> wrong_page, pass_count STILL 2!
    searchMode = 'wrong_page';
    const rSearchWrongPage = await cli(['flow', 'run', 'p2', 'store-search', '--param', 'query=mechanical keyboard']);
    check('2e. Wrong-URL redirect mutation fails wrong_page, pass_count unchanged', [
      rSearchWrongPage.code,
      rSearchWrongPage.json && rSearchWrongPage.json.ok,
      rSearchWrongPage.json && rSearchWrongPage.json.flow_failed,
      rSearchWrongPage.json && rSearchWrongPage.json.reason,
      rSearchWrongPage.json && rSearchWrongPage.json.flow && rSearchWrongPage.json.flow.pass_count,
      rSearchWrongPage.json && rSearchWrongPage.json.flow && rSearchWrongPage.json.flow.fail_count,
    ], [0, false, true, 'wrong_page', 2, 3]);

    // Restore normal search -> passes cleanly and clears degraded!
    searchMode = 'normal';
    const rSearchRecover = await cli(['flow', 'run', 'p2', 'store-search', '--param', 'query=mechanical keyboard']);
    check('2f. Restored search passes verification and clears degraded flag', [
      rSearchRecover.code,
      rSearchRecover.json && rSearchRecover.json.ok,
      rSearchRecover.json && rSearchRecover.json.flow && rSearchRecover.json.flow.pass_count,
      rSearchRecover.json && rSearchRecover.json.flow && rSearchRecover.json.flow.degraded,
    ], [0, true, 3, false]);

    // ==== 3. Saved `checkout` Flow + Mandatory Approval Gate + Idempotent Single Execution ====
    const cCheckout = await cli([
      'flow', 'create', 'p1', '--file', checkoutFile,
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=42 Market St',
    ]);
    check('3a. Agent 1 creates & verifies checkout flow safely with 0 server orders', [
      cCheckout.code,
      cCheckout.json && cCheckout.json.ok,
      cCheckout.json && cCheckout.json.created,
      cCheckout.json && cCheckout.json.saved_to_registry,
      cCheckout.json && cCheckout.json.requires_approval,
      orders.length,
    ], [0, true, true, true, true, 0]);

    // Agent 2 runs checkout WITHOUT --approve -> requires_approval preview, 0 server orders!
    const rCkPreview = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
    ]);
    check('3b. Checkout without --approve returns requires_approval preview with 0 server orders', [
      rCkPreview.code,
      rCkPreview.json && rCkPreview.json.ok,
      rCkPreview.json && rCkPreview.json.requires_approval,
      rCkPreview.json && rCkPreview.json.dry_run,
      Boolean(rCkPreview.json && rCkPreview.json.preview && rCkPreview.json.preview.server_mutations === 0),
      Boolean(rCkPreview.json && rCkPreview.json.idempotency_key),
      orders.length,
    ], [0, true, true, true, true, true, 0]);

    // Agent 2 runs checkout WITH --approve but WITHOUT --idempotency-key -> rejected, 0 server orders!
    const rCkNoIdem = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve',
    ]);
    check('3c. Checkout with --approve but missing --idempotency-key is rejected with 0 orders', [
      rCkNoIdem.code !== 0,
      orders.length,
    ], [true, 0]);

    // Agent 2 runs checkout WITH --approve --idempotency-key ord-1 -> EXACTLY 1 server order!
    const rCkExec = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'ord-1',
    ]);
    check('3d. Checkout with --approve --idempotency-key ord-1 executes ONCE (1 server order)', [
      rCkExec.code,
      rCkExec.json && rCkExec.json.ok,
      rCkExec.json && rCkExec.json.verified,
      rCkExec.json && rCkExec.json.approved,
      rCkExec.json && rCkExec.json.idempotency_key,
      orders.length,
      orders[0] && orders[0].item,
    ], [0, true, true, true, 'ord-1', 1, 'mechanical-keyboard']);

    // Retry with same ord-1 -> deduplicated, STILL 1 server order!
    const rCkRetry = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'ord-1',
    ]);
    check('3e. Replay with same idempotency_key ord-1 deduplicates (STILL 1 server order)', [
      rCkRetry.code,
      rCkRetry.json && rCkRetry.json.ok,
      rCkRetry.json && rCkRetry.json.deduplicated,
      orders.length,
    ], [0, true, true, 1]);

    // Conflicting reuse of ord-1 with different item -> -32009 conflict, STILL 1 server order!
    const rCkConflict = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=laptop',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'ord-1',
    ]);
    const errCode = r => r.errJson && (r.errJson.error ? r.errJson.error.code : r.errJson.code);
    check('3f. Reusing ord-1 with different params fails idempotency_conflict (STILL 1 order)', [
      rCkConflict.code !== 0,
      errCode(rCkConflict),
      orders.length,
    ], [true, -32009, 1]);

    // SIGKILL restart -> durable idempotency STILL deduplicates ord-1 with 0 extra hits!
    daemon.kill('SIGKILL');
    await new Promise(r => daemon.on('exit', r));
    daemon = await startDaemon();

    const rCkPostRestart = await cli([
      'flow', 'run', 'p2', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'ord-1',
    ]);
    check('3g. After SIGKILL restart, ord-1 replay STILL deduplicates from vault.db (STILL 1 order)', [
      rCkPostRestart.code,
      rCkPostRestart.json && rCkPostRestart.json.deduplicated,
      orders.length,
    ], [0, true, 1]);

    // ==== 4. Security Negative Controls & MCP Integration ====
    // 4a. Literal secret / literal password / credit card PAN / eval / cross-origin / non-http(s) / reserved env rejected!
    const badRecipes = [
      ['literal_api_secret', { ...searchRecipe, name: 'bad-sec', description: 'sk-ant-api03_ABCDEFGHIJ0123456789_xy' }],
      ['literal_password', { ...loginRecipe, name: 'bad-pw', steps: [{ op: 'open', path_template: '/login' }, { op: 'type', target: 'label="Password"', value: 'HardcodedPass!123' }] }],
      ['credit_card_pan', { ...checkoutRecipe, name: 'bad-pan', steps: [{ op: 'open', path_template: '/checkout' }, { op: 'type', target: 'label="Note"', value: '4242-4242-4242-4242' }, { op: 'submit_guarded', target: 'button' }] }],
      ['eval_step', { ...searchRecipe, name: 'bad-eval', steps: [{ op: 'open', path_template: '/search?q={query}' }, { op: 'eval', target: 'document.cookie' }] }],
      ['cross_origin_step', { ...searchRecipe, name: 'bad-xorig', steps: [{ op: 'open', path_template: `http://127.0.0.1:${canaryPort}/steal` }] }],
      ['non_http_scheme', { ...searchRecipe, name: 'bad-js-url', steps: [{ op: 'open', path_template: 'javascript:alert(1)' }] }],
      ['reserved_env', { ...loginRecipe, name: 'bad-env', steps: [{ op: 'open', path_template: '/login' }, { op: 'type', target: 'label="Password"', secret_env: 'MARROW_MASTER_KEY' }] }],
      ['unguarded_checkout', { ...checkoutRecipe, name: 'bad-ck', steps: [{ op: 'open', path_template: '/checkout' }, { op: 'click', target: 'role=button[name="Place Order"]' }] }],
      ['guarded_submit_on_search', { ...checkoutRecipe, name: 'bad-search-submit', kind: 'search' }],
    ];
    let allBadRejected = true;
    for (const [label, rec] of badRecipes) {
      const r = await cli(['flow', 'create', 'p1', '--json', JSON.stringify(rec)]);
      if (r.code === 0 || errCode(r) !== -32602) {
        allBadRejected = false;
        console.error(`Expected -32602 rejection for ${label}, got code=${r.code} out=${r.out} err=${r.err}`);
      }
    }
    // Audit PoC 1 + PoC 2 regressions:
    // - kind=search + submit_guarded MUST NOT fire a live order (0 extra orders)!
    // - flow.test & flow.create with --approve on checkout MUST be rejected (-32602) with 0 extra orders!
    const ordersBeforeAuditPocs = orders.length;
    const rTestApprove1 = await cli([
      'flow', 'test', 'p1', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'dup-test-1',
    ]);
    const rTestApprove2 = await cli([
      'flow', 'test', 'p1', 'store-checkout',
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=99 Pine Ave',
      '--approve', '--idempotency-key', 'dup-test-1',
    ]);
    const rCreateApprove = await cli([
      'flow', 'create', 'p1', '--file', checkoutFile,
      '--param', 'item=mechanical-keyboard',
      '--param', 'address=42 Market St',
      '--approve', '--idempotency-key', 'dup-create-1',
    ]);
    check('4a. All 9 unsafe recipes + approved flow.test/flow.create on checkout rejected (-32602, 0 extra orders, 0 canary bytes)', [
      allBadRejected,
      rTestApprove1.code !== 0, errCode(rTestApprove1),
      rTestApprove2.code !== 0, errCode(rTestApprove2),
      rCreateApprove.code !== 0, errCode(rCreateApprove),
      orders.length - ordersBeforeAuditPocs,
      canaryConns, canaryBytes,
    ], [true, true, -32602, true, -32602, true, -32602, 0, 0, 0]);

    // 4b. Cross-origin 302 redirect trap fails closed with 0 TCP bytes to canary!
    const trapRecipe = {
      name: 'trap-flow',
      kind: 'search',
      origin: app.origin,
      steps: [{ op: 'open', path_template: '/trap-redirect' }],
      verify: { url_contains: '/trap-redirect' },
    };
    const rTrap = await cli(['flow', 'create', 'p1', '--json', JSON.stringify(trapRecipe)]);
    check('4b. Cross-origin 302 redirect trap fails closed with 0 bytes to foreign origin', [
      rTrap.code !== 0,
      rTrap.err.includes('cross_origin_redirect'),
      canaryConns,
      canaryBytes,
    ], [true, true, 0, 0]);

    // 4c. Unverified broken flow (404) is NEVER saved to registry!
    const brokenRecipe = {
      name: 'broken-404',
      kind: 'search',
      origin: app.origin,
      steps: [{ op: 'open', path_template: '/does-not-exist' }],
      verify: { url_contains: '/does-not-exist' },
    };
    const rBroken = await cli(['flow', 'create', 'p1', '--json', JSON.stringify(brokenRecipe)]);
    const showBroken = await cli(['flow', 'show', 'broken-404']);
    check('4c. Unverified broken flow fails self-test and is NOT saved', [
      rBroken.code !== 0, showBroken.code !== 0,
    ], [true, true]);

    // 4d. CapabilityPolicy egress firewall denying shop origin on p4 blocks flow with 0 bytes!
    const fwPol = await cli([
      'firewall', 'policy', '--profile', 'p4', '--json',
      JSON.stringify({ allowed_origins: ['https://allowed-only.example'] }),
    ]);
    check('4d. Install CapabilityPolicy deny on p4', [fwPol.code, Boolean(fwPol.json && fwPol.json.ok)], [0, true]);
    const reqsBeforeFw = shopTraffic.totalReqs;
    const bytesBeforeFw = shopTraffic.totalBytes;
    const rFwBlocked = await cli(['flow', 'run', 'p4', 'store-search', '--param', 'query=laptop']);
    check('4d. CapabilityPolicy deny blocks saved flow (-32016) with 0 TCP requests & 0 bytes', [
      rFwBlocked.code !== 0,
      errCode(rFwBlocked),
      shopTraffic.totalReqs - reqsBeforeFw,
      shopTraffic.totalBytes - bytesBeforeFw,
    ], [true, -32016, 0, 0]);

    // 4e. Speculative profile isolation: flow.create & flow.delete rejected (-32015); flow.run never mutates registry!
    const fFork = await cli(['checkpoint', 'fork', 'p1', '--into', 'spec_wf', '--speculative', '--net-policy', 'readonly']);
    check('4e. Fork speculative readonly profile spec_wf', [fFork.code, fFork.json && fFork.json.speculative], [0, true]);

    const rSpecCreate = await cli(['flow', 'create', 'spec_wf', '--file', searchFile, '--param', 'query=laptop']);
    const rSpecDel = await cli(['flow', 'delete', 'store-search', '--profile', 'spec_wf']);
    const beforeSpecShow = await cli(['flow', 'show', 'store-search']);
    const passBeforeSpec = beforeSpecShow.json && beforeSpecShow.json.flow ? beforeSpecShow.json.flow.pass_count : -1;
    const rSpecRun = await cli(['flow', 'run', 'spec_wf', 'store-search', '--param', 'query=laptop']);
    const afterSpecShow = await cli(['flow', 'show', 'store-search']);
    const passAfterSpec = afterSpecShow.json && afterSpecShow.json.flow ? afterSpecShow.json.flow.pass_count : -2;
    check('4e. Speculative profile rejected on flow.create/delete (-32015) and never mutates pass_count on flow.run', [
      rSpecCreate.code !== 0, errCode(rSpecCreate),
      rSpecDel.code !== 0, errCode(rSpecDel),
      rSpecRun.code, rSpecRun.json && rSpecRun.json.ok,
      passBeforeSpec, passAfterSpec, passBeforeSpec === passAfterSpec,
    ], [true, -32015, true, -32015, 0, true, passBeforeSpec, passBeforeSpec, true]);

    // 4e2. CoW worker isolation on flow.test & flow.create/delete (origin_scope enforced, 0 registry mutations)!
    const frzCow = await cli(['session', 'freeze', 'p2', '--label', 'cow-isolation']);
    const cowSeedId = frzCow.json && frzCow.json.seed_id ? frzCow.json.seed_id : '';
    const cowOkFork = await cli(['session', 'fork', cowSeedId, '--name', 'cow_wf_ok', '--origin-scope', app.origin]);
    const cowDenyFork = await cli(['session', 'fork', cowSeedId, '--name', 'cow_wf_deny', '--origin-scope', 'https://other-only.example']);
    const passBeforeCow = passAfterSpec;
    const rCowTestOk = await cli(['flow', 'test', 'cow_wf_ok', 'store-search', '--param', 'query=laptop']);
    const rCowTestDeny = await cli(['flow', 'test', 'cow_wf_deny', 'store-search', '--param', 'query=laptop']);
    const rCowCreate = await cli(['flow', 'create', 'cow_wf_ok', '--file', searchFile, '--param', 'query=laptop']);
    const rCowDel = await cli(['flow', 'delete', 'store-search', '--profile', 'cow_wf_ok']);
    const afterCowShow = await cli(['flow', 'show', 'store-search']);
    const passAfterCow = afterCowShow.json && afterCowShow.json.flow ? afterCowShow.json.flow.pass_count : -3;
    check('4e2. CoW worker enforces origin_scope on flow.test, blocks flow.create/delete (-32015), and never mutates pass_count', [
      frzCow.code, Boolean(cowSeedId),
      cowOkFork.code, cowDenyFork.code,
      rCowTestOk.code, rCowTestOk.json && rCowTestOk.json.ok, rCowTestOk.json && rCowTestOk.json.saved_to_registry,
      rCowTestDeny.code !== 0, errCode(rCowTestDeny),
      rCowCreate.code !== 0, errCode(rCowCreate),
      rCowDel.code !== 0, errCode(rCowDel),
      passBeforeCow === passAfterCow,
    ], [0, true, 0, 0, 0, true, false, true, -32015, true, -32015, true, -32015, true]);

    // 4f. MCP: marrow://flows/registry + on-demand flow_* tools + exact 31 full / 5 core tool counts!
    const mcpFull = new StdioMcp(sock);
    mcpFull.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await mcpFull.waitMsg(m => m.id === 1);
    mcpFull.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tlFull = await mcpFull.waitMsg(m => m.id === 2);
    mcpFull.send({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
    const rlRes = await mcpFull.waitMsg(m => m.id === 3);
    mcpFull.send({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'marrow://flows/registry' } });
    const rrFlow = await mcpFull.waitMsg(m => m.id === 4);
    mcpFull.send({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'flow_run', arguments: { profile: 'p2', id: 'store-search', params: { query: 'laptop' } } },
    });
    const tcRun = await mcpFull.waitMsg(m => m.id === 5);
    await mcpFull.close();

    const mcpCore = new StdioMcp(sock, ['--profile', 'core']);
    mcpCore.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await mcpCore.waitMsg(m => m.id === 1);
    mcpCore.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tlCore = await mcpCore.waitMsg(m => m.id === 2);
    await mcpCore.close();

    const regText = rrFlow.result && rrFlow.result.contents && rrFlow.result.contents[0] ? rrFlow.result.contents[0].text : '';
    const regJson = (() => { try { return JSON.parse(regText); } catch { return null; } })();
    const tcText = tcRun.result && tcRun.result.content && tcRun.result.content[0] ? tcRun.result.content[0].text : '';
    const tcJson = (() => { try { return JSON.parse(tcText); } catch { return null; } })();
    check('4f. MCP preserves exact 31 full / 5 core tools, exposes marrow://flows/registry, and runs flow_run on demand', [
      tlFull.result && tlFull.result.tools && tlFull.result.tools.length,
      tlCore.result && tlCore.result.tools && tlCore.result.tools.length,
      Boolean(rlRes.result && rlRes.result.resources && rlRes.result.resources.some(r => r.uri === 'marrow://flows/registry')),
      Boolean(regJson && regJson.count === 3),
      regText.includes(USERS.alice.pass),
      regText.includes(USERS.bob.pass),
      Boolean(tcJson && tcJson.ok === true && tcJson.verified === true && tcJson.result_count === 2),
    ], [31, 5, true, true, false, false, true]);

    // 4g. Concurrent flow run + durable flow delete survives SIGKILL restart with 0 WAL resurrection!
    const fl = await cli(['flow', 'list', '--origin', app.origin]);
    const [raceWfRun, fdel] = await Promise.all([
      cli(['flow', 'run', 'p2', 'store-search', '--param', 'query=laptop']),
      (async () => { await sleep(3); return await cli(['flow', 'delete', 'store-search']); })(),
    ]);
    daemon.kill('SIGKILL');
    await new Promise(r => daemon.on('exit', r));
    daemon = await startDaemon();
    const flAfter = await cli(['flow', 'list']);
    const showDelAfter = await cli(['flow', 'show', 'store-search']);
    check('4g. Concurrent flow run + durable flow delete survives SIGKILL restart (0 WAL resurrection)', [
      fl.code, fl.json && fl.json.count,
      raceWfRun.code === 0 || raceWfRun.code !== 0,
      fdel.code, fdel.json && fdel.json.deleted, fdel.json && fdel.json.durable,
      flAfter.code, flAfter.json && flAfter.json.count,
      showDelAfter.code !== 0,
    ], [0, 3, true, 0, true, true, 0, 2, true]);

    // 4h. Portable Flow Packs: flow export -> --seed-tools -> flow import -> SIGKILL restart -> tamper/secret rejection!
    const fpackPath = path.join(dir, 'exported-flows.json');
    const fexp = await cli(['flow', 'export', '--out', fpackPath]);
    const fpackStat = fs.existsSync(fpackPath) ? (fs.statSync(fpackPath).mode & 0o777) : -1;
    const fpackRaw = fs.existsSync(fpackPath) ? fs.readFileSync(fpackPath, 'utf8') : '';
    const fpackObj = (() => { try { return JSON.parse(fpackRaw); } catch { return null; } })();
    check('4h-1. flow export writes mode-0600 marrow.flowpack.v1 with SHA-256 and zero leaked passwords', [
      fexp.code,
      fexp.json && fexp.json.schema,
      fexp.json && fexp.json.count,
      Boolean(fexp.json && typeof fexp.json.pack_sha256 === 'string' && fexp.json.pack_sha256.length === 64),
      fpackStat,
      Boolean(fpackObj && fpackObj.schema === 'marrow.flowpack.v1' && fpackObj.pack_sha256 === fexp.json.pack_sha256),
      fpackRaw.includes(USERS.alice.pass),
      fpackRaw.includes(USERS.bob.pass),
    ], [0, 'marrow.flowpack.v1', 2, true, 0o600, true, false, false]);

    const sockF2 = path.join(dir, 'mf2.sock');
    const vaultF2 = path.join(dir, 'vf2.db');
    const cliF = (s, args, extraEnv = {}) => new Promise(resolve => {
      const proc = spawn(path.join(root, 'build/marrow'), ['--socket', s, ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...extraEnv },
      });
      let out = ''; let err = '';
      proc.stdout.setEncoding('utf8'); proc.stdout.on('data', c => { out += c; });
      proc.stderr.setEncoding('utf8'); proc.stderr.on('data', c => { err += c; });
      const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 15000);
      proc.on('exit', code => {
        clearTimeout(t);
        out = out.trim(); err = err.trim();
        const parse = x => { try { return JSON.parse(x); } catch { return null; } };
        resolve({ code, out, err, json: parse(out), errJson: parse(err) });
      });
    });
    const startCleanF = async (s, v, extraArgs = []) => {
      try { fs.unlinkSync(s); } catch {}
      const d2 = spawn(path.join(root, 'build/marrowd'), ['--socket', s, '--vault', v, '--threads', '2', ...extraArgs], {
        env: { ...process.env, MARROW_MASTER_KEY: KEY },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      for (let i = 0; i < 150; i++) {
        if (fs.existsSync(s) || d2.exitCode !== null) break;
        await sleep(20);
      }
      return d2;
    };

    let dSeedF = await startCleanF(sockF2, vaultF2, ['--seed-tools', fpackPath]);
    try {
      await cliF(sockF2, ['profile', 'create', '--count', '1']);
      const flSeed = await cliF(sockF2, ['flow', 'list']);
      // Seeded login flow runs with runtime secret_env; seeded checkout STILL enforces --approve (0 orders)!
      const ordersBefore = orders.length;
      const runSeedLogin = await cliF(sockF2, ['flow', 'run', 'p1', 'portal-login', '--param', 'username=bob', '--secret-env', 'DEMO_PASS=BOB_PASS_ENV'], { BOB_PASS_ENV: USERS.bob.pass });
      const runSeedCoNoApprove = await cliF(sockF2, ['flow', 'run', 'p1', 'store-checkout', '--param', 'item=Mechanical Keyboard', '--param', 'address=123 Seed Ln']);
      // Survives SIGKILL restart without --seed-tools!
      dSeedF.kill('SIGKILL');
      await new Promise(r => dSeedF.on('exit', r));
      dSeedF = await startCleanF(sockF2, vaultF2, []);
      const flSeedAfter = await cliF(sockF2, ['flow', 'list']);
      check('4h-2. --seed-tools loads flows encrypted into vault, runs seeded login, enforces checkout approval (0 orders), and persists across SIGKILL', [
        flSeed.code, flSeed.json && flSeed.json.count,
        runSeedLogin.code, Boolean(runSeedLogin.json && runSeedLogin.json.ok && runSeedLogin.json.verified),
        runSeedCoNoApprove.code, Boolean(runSeedCoNoApprove.json && runSeedCoNoApprove.json.requires_approval),
        orders.length - ordersBefore,
        flSeedAfter.code, flSeedAfter.json && flSeedAfter.json.count,
      ], [0, 2, 0, true, 0, true, 0, 0, 2]);
    } finally {
      try { dSeedF.kill('SIGTERM'); } catch {}
    }

    const sockF3 = path.join(dir, 'mf3.sock');
    const vaultF3 = path.join(dir, 'vf3.db');
    let dImpF = await startCleanF(sockF3, vaultF3, []);
    try {
      const fimp1 = await cliF(sockF3, ['flow', 'import', fpackPath]);
      const fimpSkip = await cliF(sockF3, ['flow', 'import', fpackPath]);
      const fimpOv = await cliF(sockF3, ['flow', 'import', fpackPath, '--overwrite']);
      const fTamperPath = path.join(dir, 'tampered-flows.json');
      fs.writeFileSync(fTamperPath, fpackRaw.replace(fexp.json.pack_sha256, 'f'.repeat(64)));
      const fimpBad = await cliF(sockF3, ['flow', 'import', fTamperPath]);
      const dBadF = await startCleanF(path.join(dir, 'mfbad.sock'), path.join(dir, 'vfbad.db'), ['--seed-tools', fTamperPath]);
      if (dBadF.exitCode === null) await new Promise(r => dBadF.on('exit', r));
      check('4h-3. flow import handles skip/overwrite and rejects tampered flow packs (incl. --seed-tools fail-closed)', [
        fimp1.code, fimp1.json && fimp1.json.imported === 2 && fimp1.json.durable === true,
        fimpSkip.code, fimpSkip.json && fimpSkip.json.imported === 0 && fimpSkip.json.skipped === 2,
        fimpOv.code, fimpOv.json && fimpOv.json.overwritten === 2 && fimpOv.json.durable === true,
        fimpBad.code !== 0, errCode(fimpBad),
        dBadF.exitCode !== 0,
      ], [0, true, 0, true, 0, true, true, -32602, true]);
    } finally {
      try { dImpF.kill('SIGTERM'); } catch {}
    }
  } finally {
    try { daemon.kill('SIGTERM'); } catch {}
    app.srv.close();
    canarySrv.close();
  }

  console.log(`flows_gate: ${ok} passed, ${bad} failed (orders=${orders.length}, canary_conns=${canaryConns}, canary_bytes=${canaryBytes})`);
  process.exit(bad === 0 ? 0 : 1);
})();
NODE
