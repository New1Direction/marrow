// End-to-end verification gate for Marrow Phase 5 Track B:
// "Mint Once, Vault Forever" Human-Interactive Auth Handoff (`marrow auth mint` / `auth.mint` / MCP `auth_mint`).
// Runs against REAL /usr/local/bin/chrome-headless-shell (MARROW_TIER3_NO_SANDBOX=1).
'use strict';
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: authmint.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const CHROME_BIN = process.env.MARROW_CHROME_BIN || '/usr/local/bin/chrome-headless-shell';
const KEY = 'authmint-gate-master-key-0123456789';

// Unique high-entropy secret markers so we can prove 0 plaintext leakage across stdout, stderr, logs, vault.db.
const SECRETS = {
  attachSid: 'AM_ATTACH_SID_SECRET_9f8e7d6c',
  attachLs: 'AM_ATTACH_LS_JWT_5a4b3c2d',
  attachSs: 'AM_ATTACH_SS_MFA_1e2f3a4b',
  attachIdb1: 'AM_ATTACH_IDB_TOK_7c6d5e4f',
  attachIdb2: 'AM_ATTACH_IDB_REF_8a9b0c1d',
  otherCookie: 'AM_OTHER_DOMAIN_SECRET_NEVER_IMPORT_001122',
  managedSid: 'AM_MANAGED_SID_SECRET_44556677',
  managedLs: 'AM_MANAGED_LS_SECRET_8899aabb',
  managedSs: 'AM_MANAGED_SS_SECRET_ccddeeff',
  managedIdb: 'AM_MANAGED_IDB_SECRET_11223344',
  mcpSid: 'AM_MCP_SID_SECRET_77665544',
  mcpLs: 'AM_MCP_LS_SECRET_33221100',
  partialCookie: 'AM_PARTIAL_TIMEOUT_SECRET_MUST_NOT_LEAK',
  partialLs: 'AM_PARTIAL_TIMEOUT_LS_MUST_NOT_LEAK',
  oauthQuerySecret: 'AM_OAUTH_QUERY_CODE_SECRET_XYZ987',
  proxyPassSecret: 'AM_PROXY_PASS_SECRET_NEVER_ARGV',
};

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp
    ? want.test(g)
    : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 800)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pidAlive = pid => {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const countChromeProcs = (tag = '') => {
  try {
    const r = spawnSync('pgrep', ['-af', 'chrome-headless-shell'], { encoding: 'utf8' });
    const lines = (r.stdout || '').split('\n').map(s => s.trim()).filter(Boolean)
      .filter(l => {
        if (l.includes('pgrep')) return false;
        const cmd = l.replace(/^\d+\s+/, '');
        const argv0 = cmd.split(/\s+/)[0] || '';
        if (!argv0.endsWith('chrome-headless-shell')) return false;
        return !tag || l.includes(tag);
      });
    return lines.length;
  } catch { return 0; }
};

const cliAsync = (args, extraEnv = {}, timeoutMs = 30000) => new Promise(resolve => {
  const proc = spawn(path.join(root, 'build/marrow'), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MARROW_TIER3_NO_SANDBOX: '1', ...extraEnv },
  });
  let out = '', err = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { out += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { err += d; });
  const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, timeoutMs);
  proc.on('exit', code => {
    clearTimeout(t);
    out = out.trim();
    err = err.trim();
    resolve({
      code,
      out,
      err,
      json: (() => { try { return JSON.parse(out); } catch { return null; } })(),
      errJson: (() => { try { return JSON.parse(err); } catch { return null; } })(),
    });
  });
});

// Minimal HTTP GET helper for Chrome /json/list and /json/version.
function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error(`bad json from ${url}: ${body.slice(0, 200)}`)); }
      });
    }).on('error', reject);
  });
}

// Minimal RFC 6455 client for driving the human-interactive steps inside standalone Chrome during attach test.
class SimpleCdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    const u = new URL(this.wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    await new Promise((resolve, reject) => {
      const s = net.connect(Number(u.port), u.hostname);
      this.sock = s;
      let hdrDone = false;
      s.on('error', reject);
      s.on('connect', () => {
        s.write(
          `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      s.on('data', chunk => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!hdrDone) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = this.buf.subarray(0, idx).toString('utf8');
          this.buf = this.buf.subarray(idx + 4);
          if (!head.startsWith('HTTP/1.1 101')) return reject(new Error('ws handshake failed: ' + head.slice(0, 120)));
          hdrDone = true;
          resolve();
        }
        this._drain();
      });
    });
  }
  _sendFrame(opcode, payload) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
    const mask = crypto.randomBytes(4);
    let hdr;
    if (data.length < 126) hdr = Buffer.from([0x80 | opcode, 0x80 | data.length]);
    else if (data.length < 65536) hdr = Buffer.from([0x80 | opcode, 0x80 | 126, (data.length >> 8) & 0xff, data.length & 0xff]);
    else {
      hdr = Buffer.alloc(10);
      hdr[0] = 0x80 | opcode; hdr[1] = 0x80 | 127;
      hdr.writeBigUInt64BE(BigInt(data.length), 2);
    }
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([hdr, mask, masked]));
  }
  _drain() {
    while (this.buf.length >= 2) {
      const op = this.buf[0] & 0x0f;
      let plen = this.buf[1] & 0x7f;
      let off = 2;
      if (plen === 126) { if (this.buf.length < 4) return; plen = this.buf.readUInt16BE(2); off = 4; }
      else if (plen === 127) { if (this.buf.length < 10) return; plen = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + plen) return;
      const payload = this.buf.subarray(off, off + plen);
      this.buf = this.buf.subarray(off + plen);
      if (op === 0x9) { this._sendFrame(0xa, payload); continue; }
      if (op === 0x1) {
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          if (msg.id && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else p.resolve(msg.result || {});
          }
        } catch {}
      }
    }
  }
  call(method, params = {}, sessionId = '') {
    const id = this.nextId++;
    const msg = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this._sendFrame(0x1, JSON.stringify(msg));
    });
  }
  close() {
    try { this._sendFrame(0x8, Buffer.alloc(0)); } catch {}
    try { this.sock.destroy(); } catch {}
  }
}

// Persistent line-oriented MCP stdio client.
class StdioClient {
  constructor(cmd, args, env = {}) {
    this.proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    this.buf = '';
    this.messages = [];
    this.waiters = [];
    this.done = new Promise(r => this.proc.on('exit', code => r(code)));
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', c => {
      this.buf += c;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (line) {
          this.messages.push(JSON.parse(line));
          const ws = this.waiters.splice(0);
          ws.forEach(fn => fn());
        }
      }
    });
  }
  send(obj) { this.proc.stdin.write(JSON.stringify(obj) + '\n'); }
  async waitMsg(pred, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = this.messages.findIndex(pred);
      if (idx >= 0) return this.messages.splice(idx, 1)[0];
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise(resolve => {
        const t = setTimeout(resolve, Math.min(left, 50));
        this.waiters.push(() => { clearTimeout(t); resolve(); });
      });
    }
  }
  async close() { try { this.proc.stdin.end(); } catch {} return this.done; }
}

// Local multi-step SSO -> MFA -> Dashboard + API fixture server.
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const cookieHdr = req.headers.cookie || '';

  if (u.pathname === '/user-tab') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Personal Tab</title></head><body>User Tab</body></html>');
    return;
  }

  if (u.pathname === '/sibling-ping') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Sibling Fast</title></head><body><h1>Sibling OK</h1></body></html>');
    return;
  }

  // ---- Attach Mode Multi-Step SSO -> MFA -> Dashboard ----
  if (u.pathname === '/sso/login') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>SSO Login</title></head><body>
      <h1>Corporate SSO</h1>
      <form id="login-form" method="GET" action="/sso/mfa">
        <input id="sso-user" name="user" value="">
        <button id="sso-submit" type="submit">Continue to MFA</button>
      </form>
    </body></html>`);
    return;
  }
  if (u.pathname === '/sso/mfa') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>SSO MFA</title></head><body>
      <h1>Verify MFA</h1>
      <form id="mfa-form" method="GET" action="/sso/complete">
        <input id="mfa-code" name="code" value="">
        <button id="mfa-submit" type="submit">Verify</button>
      </form>
    </body></html>`);
    return;
  }
  if (u.pathname === '/sso/complete') {
    res.writeHead(302, {
      'Set-Cookie': `auth_sid=${SECRETS.attachSid}; HttpOnly; SameSite=Lax; Path=/`,
      'Location': `/dashboard?code=${SECRETS.oauthQuerySecret}`,
    });
    res.end();
    return;
  }
  if (u.pathname === '/dashboard') {
    const authed = cookieHdr.includes(`auth_sid=${SECRETS.attachSid}`);
    const leakedOther = cookieHdr.includes(SECRETS.otherCookie);
    if (!authed) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Unauthorized</title></head><body><h1>401 Unauthorized</h1></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Authenticated Dashboard</title></head><body>
      <h1>Welcome Alice</h1>
      <div id="auth-status">${leakedOther ? 'LEAKED_OTHER' : 'AUTH_OK'}</div>
      <script>
        if (!localStorage.getItem('auth_token')) {
          localStorage.setItem('auth_token', '${SECRETS.attachLs}');
          localStorage.setItem('user_role', 'admin');
        }
        if (!sessionStorage.getItem('mfa_state')) {
          sessionStorage.setItem('mfa_state', '${SECRETS.attachSs}');
        }
        if (window.location.search.indexOf('code=') !== -1) {
          var req = indexedDB.open('auth_db', 2);
          req.onupgradeneeded = function(ev) {
            var db = ev.target.result;
            var st = db.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
            st.createIndex('by_user', 'user', { unique: true });
            st.createIndex('by_scope', 'scope', { unique: false });
          };
          req.onsuccess = function() {
            var db = req.result;
            var tx = db.transaction(['sessions'], 'readwrite');
            var st = tx.objectStore('sessions');
            st.put({ id: 10, user: 'alice', scope: 'prod', token: '${SECRETS.attachIdb1}', issued: new Date(1700000000000), bytes: new Uint8Array([1, 2, 3, 4]), meta: { level: 3 } });
            st.put({ id: 11, user: 'alice_refresh', scope: 'refresh', token: '${SECRETS.attachIdb2}', meta: { level: 1 } });
            tx.oncomplete = function() {
              db.close();
              var ready = document.createElement('div');
              ready.id = 'dashboard-ready';
              ready.textContent = 'Dashboard Ready';
              document.body.appendChild(ready);
            };
          };
        } else {
          var ready = document.createElement('div');
          ready.id = 'dashboard-ready';
          ready.textContent = 'Dashboard Ready';
          document.body.appendChild(ready);
        }
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/api/me') {
    const authed = cookieHdr.includes(`auth_sid=${SECRETS.attachSid}`);
    const leakedOther = cookieHdr.includes(SECRETS.otherCookie);
    res.writeHead(authed ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ authed, user: authed ? 'alice' : null, leaked_other: leakedOther }));
    return;
  }

  // ---- Managed Mode Auto-Advancing Fixture ----
  if (u.pathname === '/managed/login') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Managed Login</title></head><body>
      <h1>Managed SSO</h1>
      <script>setTimeout(function(){ location.href = '/managed/complete'; }, 80);</script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/managed/complete') {
    res.writeHead(302, {
      'Set-Cookie': `managed_sid=${SECRETS.managedSid}; HttpOnly; SameSite=Lax; Path=/`,
      'Location': '/managed/dashboard',
    });
    res.end();
    return;
  }
  if (u.pathname === '/managed/dashboard') {
    const authed = cookieHdr.includes(`managed_sid=${SECRETS.managedSid}`);
    res.writeHead(authed ? 200 : 401, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Managed Dashboard</title></head><body>
      <div id="m-status">${authed ? 'MANAGED_OK' : 'NO_AUTH'}</div>
      <script>
        if (${authed ? 'true' : 'false'}) {
          localStorage.setItem('m_tok', '${SECRETS.managedLs}');
          sessionStorage.setItem('m_ss', '${SECRETS.managedSs}');
          var req = indexedDB.open('managed_db', 1);
          req.onupgradeneeded = function(ev) {
            var st = ev.target.result.createObjectStore('tokens', { keyPath: 'k' });
            st.createIndex('by_kind', 'kind', { unique: false });
          };
          req.onsuccess = function() {
            var db = req.result;
            var tx = db.transaction(['tokens'], 'readwrite');
            tx.objectStore('tokens').put({ k: 'primary', kind: 'oauth', val: '${SECRETS.managedIdb}' });
            tx.oncomplete = function() {
              db.close();
              var d = document.createElement('div');
              d.id = 'managed-ready';
              d.textContent = 'Ready';
              document.body.appendChild(d);
            };
          };
        }
      </script>
    </body></html>`);
    return;
  }

  // ---- MCP Fixture ----
  if (u.pathname === '/mcp/login') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': `mcp_sid=${SECRETS.mcpSid}; HttpOnly; SameSite=Lax; Path=/`,
    });
    res.end(`<!doctype html><html><head><title>MCP Auth</title></head><body>
      <div id="mcp-ready">MCP Authed</div>
      <script>localStorage.setItem('mcp_tok', '${SECRETS.mcpLs}');</script>
    </body></html>`);
    return;
  }

  // ---- Timeout Fixture (sets partial cookie + localStorage that MUST NOT be imported on timeout!) ----
  if (u.pathname === '/never-ready') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': `partial_sid=${SECRETS.partialCookie}; HttpOnly; Path=/`,
    });
    res.end(`<!doctype html><html><head><title>Pending MFA</title></head><body>
      <p>Waiting forever for human MFA...</p>
      <script>localStorage.setItem('partial_key', '${SECRETS.partialLs}');</script>
    </body></html>`);
    return;
  }

  res.writeHead(404);
  res.end('not found');
});

async function startStandaloneChrome(userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  const proc = spawn(CHROME_BIN, [
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('standalone chrome start timeout: ' + stderr.slice(-400))), 15000);
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', chunk => {
      stderr += chunk;
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`standalone chrome exited early (${code}): ${stderr.slice(-400)}`));
    });
  });
  const u = new URL(wsUrl);
  const httpBase = `http://${u.hostname}:${u.port}`;
  return { proc, pid: proc.pid, wsUrl, httpBase };
}

let daemon = null;
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'vault.db');
const logPath = path.join(dir, 'marrowd.log');

async function startDaemon(extraArgs = []) {
  try { fs.unlinkSync(sock); } catch {}
  const fd = fs.openSync(logPath, 'a', 0o600);
  daemon = spawn(path.join(root, 'build/marrowd'), [
    '--socket', sock, '--vault', vault, '--max-workers', '16', '--threads', '1',
    '--settle-ms', '200', ...extraArgs,
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY, MARROW_TIER3_NO_SANDBOX: '1' },
  });
  daemon.done = new Promise(resolve => daemon.on('exit', (code, sig) => resolve(sig || code)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);
}

async function stopDaemon() {
  if (!daemon) return 0;
  daemon.kill('SIGTERM');
  const code = await daemon.done;
  daemon = null;
  return code;
}

let standalone = null;

(async () => {
  check('real chrome-headless-shell exists', fs.existsSync(CHROME_BIN), true);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const siteOrigin = new URL(site).origin;

  // Start marrowd with --threads 1 so cooperative non-blocking execution on the SAME lane is strictly proven!
  await startDaemon();
  check('create 6 profiles', (await cliAsync(['--socket', sock, 'profile', 'create', '--count', '6'])).json.count, 6);

  // =========================================================================
  // 1. ATTACH MODE (--cdp http://127.0.0.1:PORT) WITH MULTI-STEP SSO -> MFA -> DASHBOARD
  // =========================================================================
  const extDir = path.join(dir, 'standalone-chrome');
  standalone = await startStandaloneChrome(extDir);
  check('standalone chrome started', [pidAlive(standalone.pid), standalone.httpBase.startsWith('http://127.0.0.1:')], [true, true]);

  // Seed unrelated domain cookie (`other.example`) AND navigate initial user tab in standalone Chrome!
  const extCdp = new SimpleCdpClient(standalone.wsUrl);
  await extCdp.connect();
  await extCdp.call('Storage.setCookies', {
    cookies: [{
      name: 'personal_other_cookie',
      value: SECRETS.otherCookie,
      domain: 'other.example',
      path: '/',
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
    }],
  });
  const preTargets = await httpGetJson(`${standalone.httpBase}/json/list`);
  const prePageTargets = preTargets.filter(t => t.type === 'page');
  const userTargetId = prePageTargets[0] && prePageTargets[0].id;
  check('standalone chrome has user tab before auth mint', [prePageTargets.length >= 1, Boolean(userTargetId)], [true, true]);

  // Launch `marrow auth mint` in attach mode using HTTP URL (auto-discovering /json/version)!
  const mintPromise = cliAsync([
    '--socket', sock, 'auth', 'mint', 'p1', `${site}/sso/login`,
    '--cdp', standalone.httpBase,
    '--wait-url', '/dashboard',
    '--wait-selector', '#dashboard-ready',
    '--wait-cookie', 'auth_sid',
    '--timeout-ms', '25000',
  ]);

  // Wait for Marrow's temporary tab to appear in standalone Chrome at /sso/login.
  let mintTarget = null;
  for (let i = 0; i < 80; i++) {
    const list = await httpGetJson(`${standalone.httpBase}/json/list`);
    mintTarget = list.find(t => t.type === 'page' && t.id !== userTargetId && (t.url || '').includes('/sso/login'));
    if (mintTarget) break;
    await sleep(50);
  }
  check('attach mode opened temporary tab on /sso/login', Boolean(mintTarget), true);

  // PROVE COOPERATIVE NON-BLOCKING WAIT: while p1 is waiting for human SSO/MFA on the ONLY lane (--threads 1),
  // sibling profile p2 MUST complete open + stats immediately without being blocked!
  const tSib0 = Date.now();
  const sibOpen = await cliAsync(['--socket', sock, 'open', 'p2', `${site}/sibling-ping`, '--no-snapshot']);
  const sibElapsed = Date.now() - tSib0;
  check('cooperative auth.mint does NOT block sibling profile on same lane', [
    sibOpen.code,
    sibOpen.json && sibOpen.json.status,
    sibElapsed < 3000,
  ], [0, 200, true]);

  // Simulate human completing SSO login -> MFA -> Authenticated Dashboard inside Chrome's tab!
  const att = await extCdp.call('Target.attachToTarget', { targetId: mintTarget.id, flatten: true });
  const sid = att.sessionId;
  await extCdp.call('Runtime.evaluate', {
    expression: `document.getElementById('sso-user').value = 'alice'; document.getElementById('sso-submit').click();`,
  }, sid);
  // Wait for /sso/mfa step to load.
  for (let i = 0; i < 60; i++) {
    const r = await extCdp.call('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true }, sid).catch(() => null);
    if (r && r.result && r.result.value === '/sso/mfa') break;
    await sleep(50);
  }
  await extCdp.call('Runtime.evaluate', {
    expression: `document.getElementById('mfa-code').value = '123456'; document.getElementById('mfa-submit').click();`,
  }, sid);

  // Wait for `marrow auth mint` to complete!
  const mintRes = await mintPromise;
  const mintJ = mintRes.json;
  check('attach auth mint succeeded with exact metadata and demoted to Tier 2', [
    mintRes.code,
    mintJ && mintJ.ok,
    mintJ && mintJ.profile,
    mintJ && mintJ.tier,
    mintJ && mintJ.demoted,
    mintJ && mintJ.mode,
    mintJ && mintJ.final_url,
    mintJ && mintJ.origins,
    mintJ && mintJ.cookies_imported,
    mintJ && mintJ.local_storage_keys,
    mintJ && mintJ.session_storage_keys,
    mintJ && mintJ.idb_databases,
    mintJ && mintJ.idb_records,
    mintJ && typeof mintJ.elapsed_ms === 'number',
  ], [
    0, true, 'p1', 2, true, 'attach',
    `${site}/dashboard`, [siteOrigin],
    1, 2, 1, 1, 2, true,
  ]);

  // Verify ZERO secret values leaked in stdout/stderr AND immediately in profile.show (OAuth query code scrubbed)!
  const mintText = mintRes.out + '\n' + mintRes.err;
  const anyMintLeak = Object.values(SECRETS).some(s => mintText.includes(s));
  check('attach auth mint output contains ZERO secret values (including scrubbed query code)', anyMintLeak, false);

  const profImmediate = await cliAsync(['--socket', sock, 'profile', 'show', 'p1']);
  check('immediate profile show p1 has scrubbed last_url, 1 cookie, 2 localStorage, 0 secrets', [
    profImmediate.code,
    profImmediate.json && profImmediate.json.cookies,
    profImmediate.json && profImmediate.json.local_storage,
    profImmediate.json && profImmediate.json.last_url,
    Object.values(SECRETS).some(s => profImmediate.out.includes(s)),
  ], [0, 1, 2, `${site}/dashboard`, false]);

  // Verify user's standalone Chrome is STILL ALIVE and ONLY Marrow's temporary tab was closed!
  const postTargets = await httpGetJson(`${standalone.httpBase}/json/list`);
  const postPageIds = postTargets.filter(t => t.type === 'page').map(t => t.id);
  check('attach mode keeps standalone Chrome alive and closes ONLY Marrow tab', [
    pidAlive(standalone.pid),
    postPageIds.includes(userTargetId),
    postPageIds.includes(mintTarget.id),
  ], [true, true, false]);

  // Verify standalone Chrome STILL holds its own unrelated `other.example` cookie untouched!
  const extCookies = await extCdp.call('Storage.getCookies', {});
  check('standalone Chrome retains its own other.example cookie',
    (extCookies.cookies || []).some(c => c.name === 'personal_other_cookie' && c.domain === 'other.example'),
    true);

  // Verify vault.db mode 0600 and ZERO plaintext secrets on disk!
  const vaultMode = fs.statSync(vault).mode & 0o777;
  const vaultBytes = fs.readFileSync(vault, 'latin1')
    + (fs.existsSync(vault + '-wal') ? fs.readFileSync(vault + '-wal', 'latin1') : '');
  const anyVaultPlaintext = Object.values(SECRETS).some(s => vaultBytes.includes(s)) || vaultBytes.includes(KEY);
  check('vault.db is mode 0600 with ZERO plaintext secrets on disk', [vaultMode.toString(8), anyVaultPlaintext], ['600', false]);

  // KILL EXTERNAL CHROME COMPLETELY!
  extCdp.close();
  standalone.proc.kill('SIGKILL');
  await new Promise(r => standalone.proc.on('exit', r));
  standalone = null;
  check('external Chrome completely terminated', countChromeProcs(extDir), 0);

  // Prove Tier 2 (`marrow open`, `marrow act eval`, `marrow fetch`) is fully authenticated with ALL 4 stores!
  const t2Open = await cliAsync(['--socket', sock, 'open', 'p1', `${site}/dashboard`]);
  const t2OpenStr = JSON.stringify(t2Open.json);
  check('Tier-2 open authenticated after Chrome killed (zero other.example cookie leak)', [
    t2Open.code,
    t2Open.json && t2Open.json.tier,
    t2Open.json && t2Open.json.status,
    t2OpenStr.includes('AUTH_OK'),
    t2OpenStr.includes('LEAKED_OTHER'),
  ], [0, 2, 200, true, false]);

  const t2DocCookie = await cliAsync(['--socket', sock, 'act', 'p1', 'eval', 'document.cookie']);
  check('Tier-2 preserves HttpOnly flag on auth_sid cookie', [
    t2DocCookie.code,
    (t2DocCookie.json && t2DocCookie.json.value || '').includes(SECRETS.attachSid),
  ], [0, false]);

  const t2Storage = await cliAsync(['--socket', sock, 'act', 'p1', 'eval',
    `JSON.stringify({ls: localStorage.getItem('auth_token'), role: localStorage.getItem('user_role'), ss: sessionStorage.getItem('mfa_state')})`]);
  const t2StorObj = JSON.parse(t2Storage.json.value);
  check('Tier-2 localStorage & sessionStorage intact after Chrome killed', t2StorObj, {
    ls: SECRETS.attachLs,
    role: 'admin',
    ss: SECRETS.attachSs,
  });

  const idbVerifyExpr = `new Promise((res, rej) => {
    const r = indexedDB.open('auth_db');
    r.onerror = () => rej(String(r.error));
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction('sessions', 'readonly');
      const st = tx.objectStore('sessions');
      const byUser = st.index('by_user').get('alice');
      const allReq = st.getAll();
      let uRec, allRecs;
      byUser.onsuccess = () => { uRec = byUser.result; };
      allReq.onsuccess = () => { allRecs = allReq.result; };
      tx.oncomplete = () => {
        res(JSON.stringify({
          version: db.version,
          keyPath: st.keyPath,
          autoIncrement: st.autoIncrement,
          indexes: Array.from(st.indexNames),
          alice: uRec,
          count: allRecs.length,
          secondToken: allRecs.find(x => x.user === 'alice_refresh').token
        }));
      };
      tx.onerror = () => rej(String(tx.error));
    };
  })`;
  const t2Idb = await cliAsync(['--socket', sock, 'act', 'p1', 'eval', idbVerifyExpr]);
  const t2IdbObj = t2Idb.json && t2Idb.json.value ? JSON.parse(t2Idb.json.value) : null;
  check('Tier-2 IndexedDB auth_db + sessions + index + rich types + records intact after Chrome killed', [
    t2Idb.code,
    t2IdbObj && t2IdbObj.version,
    t2IdbObj && t2IdbObj.keyPath,
    t2IdbObj && t2IdbObj.autoIncrement,
    t2IdbObj && t2IdbObj.indexes,
    t2IdbObj && t2IdbObj.count,
    t2IdbObj && t2IdbObj.alice && t2IdbObj.alice.token,
    t2IdbObj && t2IdbObj.alice && t2IdbObj.alice.meta && t2IdbObj.alice.meta.level,
    t2IdbObj && t2IdbObj.secondToken,
  ], [0, 2, 'id', true, ['by_scope', 'by_user'], 2, SECRETS.attachIdb1, 3, SECRETS.attachIdb2]);

  // Verify rich structured values (Date, Uint8Array) survived Chrome -> Marrow v2 vault -> Tier 2 IDB!
  const t2Rich = await cliAsync(['--socket', sock, 'act', 'p1', 'eval', `new Promise((res, rej) => {
    const r = indexedDB.open('auth_db');
    r.onsuccess = () => {
      const tx = r.result.transaction('sessions', 'readonly');
      const g = tx.objectStore('sessions').get(10);
      g.onsuccess = () => {
        const v = g.result;
        res(JSON.stringify({
          isDate: v.issued instanceof Date,
          ts: v.issued.getTime(),
          isU8: v.bytes instanceof Uint8Array,
          bytes: Array.from(v.bytes),
        }));
      };
    };
    r.onerror = () => rej(String(r.error));
  })`]);
  check('Tier-2 IndexedDB preserves rich structured values (Date & Uint8Array)', JSON.parse(t2Rich.json.value), {
    isDate: true, ts: 1700000000000, isU8: true, bytes: [1, 2, 3, 4],
  });

  const t1Fetch = await cliAsync(['--socket', sock, 'fetch', 'p1', 'GET', `${site}/api/me`]);
  const t1Body = t1Fetch.json && t1Fetch.json.body ? JSON.parse(t1Fetch.json.body) : null;
  check('Tier-1 fetch sends imported HttpOnly cookie and excludes other.example', [
    t1Fetch.code,
    t1Fetch.json && t1Fetch.json.status,
    t1Body && t1Body.authed,
    t1Body && t1Body.user,
    t1Body && t1Body.leaked_other,
  ], [0, 200, true, 'alice', false]);

  // Verify profile.show cookie count is strictly 1 (origin scoping excluded other.example!).
  const profShow = await cliAsync(['--socket', sock, 'profile', 'show', 'p1']);
  check('profile show p1 has strictly origin-scoped count (1 cookie, 2 localStorage, 0 secrets)', [
    profShow.code,
    profShow.json && profShow.json.cookies,
    profShow.json && profShow.json.local_storage,
    Object.values(SECRETS).some(s => profShow.out.includes(s)),
  ], [0, 1, 2, false]);

  // FULL MARROWD RESTART SURVIVAL TEST!
  check('clean marrowd stop before restart', await stopDaemon(), 0);
  await startDaemon();

  const postRestartOpen = await cliAsync(['--socket', sock, 'open', 'p1', `${site}/dashboard`]);
  const postRestartStor = await cliAsync(['--socket', sock, 'act', 'p1', 'eval',
    `JSON.stringify({ls: localStorage.getItem('auth_token'), ss: sessionStorage.getItem('mfa_state')})`]);
  const postRestartIdb = await cliAsync(['--socket', sock, 'act', 'p1', 'eval', idbVerifyExpr]);
  const postRestartFetch = await cliAsync(['--socket', sock, 'fetch', 'p1', 'GET', `${site}/api/me`]);
  const prIdbObj = postRestartIdb.json && postRestartIdb.json.value ? JSON.parse(postRestartIdb.json.value) : null;
  check('ALL 4 stores survive full marrowd restart on Tier 2 & Tier 1', [
    postRestartOpen.code,
    postRestartOpen.json && postRestartOpen.json.tier,
    postRestartOpen.json && postRestartOpen.json.status,
    JSON.parse(postRestartStor.json.value),
    prIdbObj && prIdbObj.alice && prIdbObj.alice.token,
    prIdbObj && prIdbObj.count,
    postRestartFetch.json && postRestartFetch.json.status,
  ], [
    0, 2, 200,
    { ls: SECRETS.attachLs, ss: SECRETS.attachSs },
    SECRETS.attachIdb1, 2, 200,
  ]);

  // =========================================================================
  // 2. MANAGED MODE (--bin /usr/local/bin/chrome-headless-shell, --user-data-dir, --headed)
  // =========================================================================
  const managedRes = await cliAsync([
    '--socket', sock, 'auth', 'mint', 'p3', `${site}/managed/login`,
    '--bin', CHROME_BIN,
    '--wait-url', '/managed/dashboard',
    '--wait-selector', '#managed-ready',
    '--wait-cookie', 'managed_sid',
    '--timeout-ms', '25000',
  ]);
  const mJ = managedRes.json;
  check('managed mode spawns, imports all 4 stores, demotes to Tier 2, 0 secrets leaked', [
    managedRes.code,
    mJ && mJ.ok,
    mJ && mJ.tier,
    mJ && mJ.demoted,
    mJ && mJ.mode,
    mJ && mJ.cookies_imported,
    mJ && mJ.local_storage_keys,
    mJ && mJ.session_storage_keys,
    mJ && mJ.idb_databases,
    mJ && mJ.idb_records,
    Object.values(SECRETS).some(s => (managedRes.out + managedRes.err).includes(s)),
  ], [0, true, 2, true, 'managed', 1, 1, 1, 1, 1, false]);

  await sleep(100);
  check('managed mode leaves 0 chrome-headless-shell processes running', countChromeProcs(), 0);

  // Verify p3 works on Tier 2 with managed stores intact!
  const mOpen = await cliAsync(['--socket', sock, 'open', 'p3', `${site}/managed/dashboard`]);
  const mEval = await cliAsync(['--socket', sock, 'act', 'p3', 'eval',
    `new Promise((res, rej) => {
      const r = indexedDB.open('managed_db');
      r.onsuccess = () => {
        const tx = r.result.transaction('tokens', 'readonly');
        const g = tx.objectStore('tokens').index('by_kind').get('oauth');
        g.onsuccess = () => res(JSON.stringify({ ls: localStorage.getItem('m_tok'), ss: sessionStorage.getItem('m_ss'), idb: g.result.val }));
      };
      r.onerror = () => rej(String(r.error));
    })`]);
  check('managed mode Tier-2 verification (HttpOnly cookie + localStorage + sessionStorage + IndexedDB)', [
    mOpen.code,
    mOpen.json && mOpen.json.tier,
    mOpen.json && mOpen.json.status,
    JSON.parse(mEval.json.value),
  ], [0, 2, 200, { ls: SECRETS.managedLs, ss: SECRETS.managedSs, idb: SECRETS.managedIdb }]);

  // Verify --headed omits --headless=new/--headless, ZERO stealth flags, AND --user-data-dir is NEVER deleted!
  const persistDir = path.join(dir, 'user-persist-profile');
  fs.mkdirSync(persistDir, { recursive: true, mode: 0o700 });
  const sentinelPath = path.join(persistDir, 'keep-me.txt');
  fs.writeFileSync(sentinelPath, 'do-not-delete', { mode: 0o600 });
  const argvLog = path.join(dir, 'wrapper-argv.txt');
  const wrapperBin = path.join(dir, 'chrome-wrap.sh');
  fs.writeFileSync(wrapperBin,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${argvLog}"\nexec "${CHROME_BIN}" "$@"\n`,
    { mode: 0o700 }
  );
  const headedRes = await cliAsync([
    '--socket', sock, 'auth', 'mint', 'p3', `${site}/managed/login`,
    '--bin', wrapperBin,
    '--user-data-dir', persistDir,
    '--headed',
    '--wait-selector', '#managed-ready',
    '--timeout-ms', '25000',
  ]);
  const loggedArgv = fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8') : '';
  check('managed --headed + --user-data-dir omits --headless, zero stealth flags, preserves user dir', [
    headedRes.code,
    loggedArgv.includes('--headless'),
    loggedArgv.includes('AutomationControlled') || loggedArgv.includes('--disable-blink-features'),
    loggedArgv.includes(`--user-data-dir=${persistDir}`),
    fs.existsSync(sentinelPath),
    countChromeProcs(),
  ], [0, false, false, true, true, 0]);

  // =========================================================================
  // 3. SECURITY & EDGE CASES
  // =========================================================================
  // 3a. Speculative readonly & offline profiles rejected with -32015!
  const fkRo = await cliAsync(['--socket', sock, 'checkpoint', 'fork', 'p1', '--into', 'spec_ro', '--speculative', '--net-policy', 'readonly']);
  const fkOff = await cliAsync(['--socket', sock, 'checkpoint', 'fork', 'p1', '--into', 'spec_off', '--speculative', '--net-policy', 'offline']);
  const amRo = await cliAsync(['--socket', sock, 'auth', 'mint', 'spec_ro', `${site}/managed/login`, '--bin', CHROME_BIN]);
  const amOff = await cliAsync(['--socket', sock, 'auth', 'mint', 'spec_off', `${site}/managed/login`, '--bin', CHROME_BIN]);
  check('speculative readonly & offline profiles rejected with -32015', [
    fkRo.code, fkOff.code,
    amRo.code, amRo.errJson && amRo.errJson.error && amRo.errJson.error.code,
    amOff.code, amOff.errJson && amOff.errJson.error && amOff.errJson.error.code,
    countChromeProcs(),
  ], [0, 0, 1, -32015, 1, -32015, 0]);

  // 3b. Guardian denied domain & SSRF private-IP blocked with -32016!
  const polSet = await cliAsync(['--socket', sock, 'policy', 'set', '--profile', 'p4', '--json', JSON.stringify({
    deny_domains: ['blocked.example'],
    block_private_ips: true,
  })]);
  const amDeny = await cliAsync(['--socket', sock, 'auth', 'mint', 'p4', 'https://blocked.example/login', '--bin', CHROME_BIN]);
  const amSsrf = await cliAsync(['--socket', sock, 'auth', 'mint', 'p4', 'http://169.254.169.254/latest/meta-data/', '--bin', CHROME_BIN]);
  check('guardian denied domain & SSRF private IP blocked with -32016 (0 browsers spawned)', [
    polSet.code,
    amDeny.code, amDeny.errJson && amDeny.errJson.error && amDeny.errJson.error.code,
    amSsrf.code, amSsrf.errJson && amSsrf.errJson.error && amSsrf.errJson.error.code,
    countChromeProcs(),
  ], [0, 1, -32016, 1, -32016, 0]);
  await cliAsync(['--socket', sock, 'policy', 'clear', '--profile', 'p4']);

  // 3c. --timeout-ms returns structured timeout error WITHOUT importing partial state or leaving processes!
  const amTo = await cliAsync([
    '--socket', sock, 'auth', 'mint', 'p4', `${site}/never-ready`,
    '--bin', CHROME_BIN,
    '--wait-selector', '#never-appears',
    '--timeout-ms', '900',
  ]);
  await sleep(100);
  const p4After = await cliAsync(['--socket', sock, 'profile', 'show', 'p4']);
  check('--timeout-ms returns clean -32022 without polluting vault or leaking processes', [
    amTo.code,
    amTo.errJson && amTo.errJson.error && amTo.errJson.error.code,
    amTo.errJson && amTo.errJson.error && amTo.errJson.error.data && amTo.errJson.error.data.reason,
    p4After.json && p4After.json.cookies,
    p4After.json && p4After.json.local_storage,
    countChromeProcs(),
  ], [1, -32022, 'auth_mint_timeout', 0, 0, 0]);

  // 3c-2. Explicit --origins exclusion: passing an unrelated origin imports 0 cookies/storage/IDB from site!
  const exclRes = await cliAsync([
    '--socket', sock, 'auth', 'mint', 'p6', `${site}/mcp/login`,
    '--bin', CHROME_BIN,
    '--origins', 'https://strict-other.example',
    '--wait-selector', '#mcp-ready',
    '--timeout-ms', '15000',
  ]);
  const p6After = await cliAsync(['--socket', sock, 'profile', 'show', 'p6']);
  check('explicit --origins strictly excludes non-matching page origin state', [
    exclRes.code,
    exclRes.json && exclRes.json.cookies_imported,
    exclRes.json && exclRes.json.local_storage_keys,
    exclRes.json && exclRes.json.session_storage_keys,
    exclRes.json && exclRes.json.idb_databases,
    p6After.json && p6After.json.cookies,
    p6After.json && p6After.json.local_storage,
    countChromeProcs(),
  ], [0, 0, 0, 0, 0, 0, 0, 0]);

  // 3d. MCP `auth_mint` tool end-to-end verification + notifications/cancelled teardown!
  const mcp = new StdioClient(path.join(root, 'build/marrow'), ['--socket', sock, 'connect', 'mcp']);
  mcp.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  await mcp.waitMsg(m => m.id === 1);
  mcp.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tl = await mcp.waitMsg(m => m.id === 2);
  const amTool = (tl.result.tools || []).find(t => t.name === 'auth_mint');
  mcp.send({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'auth_mint',
      arguments: {
        profile: 'p5',
        url: `${site}/mcp/login`,
        bin: CHROME_BIN,
        wait_selector: '#mcp-ready',
        wait_cookie: 'mcp_sid',
        timeout_ms: 20000,
      },
    },
  });
  const mcpCall = await mcp.waitMsg(m => m.id === 3, 25000);
  const mcpText = mcpCall && mcpCall.result && mcpCall.result.content && mcpCall.result.content[0].text || '';
  const mcpObj = (() => { try { return JSON.parse(mcpText); } catch { return null; } })();

  // Also test MCP notifications/cancelled aborts an in-flight auth_mint cleanly with 0 leaked Chrome processes!
  mcp.send({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'auth_mint',
      arguments: {
        profile: 'p4',
        url: `${site}/never-ready`,
        bin: CHROME_BIN,
        wait_selector: '#never-appears',
        timeout_ms: 30000,
      },
    },
  });
  await sleep(600);
  mcp.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 4, reason: 'human aborted login' } });
  mcp.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'stats', arguments: {} } });
  const afterCancelStats = await mcp.waitMsg(m => m.id === 5, 5000);
  await sleep(300);
  const leakedCancelReply = mcp.messages.some(m => m.id === 4);
  const mcpExit = await mcp.close();
  const p4AfterCancel = await cliAsync(['--socket', sock, 'profile', 'show', 'p4']);
  check('MCP notifications/cancelled aborts auth_mint cleanly with 0 leaked Chrome or vault pollution', [
    Boolean(afterCancelStats && !afterCancelStats.result.isError),
    leakedCancelReply,
    p4AfterCancel.json && p4AfterCancel.json.cookies,
    countChromeProcs(),
  ], [true, false, 0, 0]);

  const p5Eval = await cliAsync(['--socket', sock, 'open', 'p5', `${site}/mcp/login`, '--no-snapshot']);
  const p5Ls = await cliAsync(['--socket', sock, 'act', 'p5', 'eval', `localStorage.getItem('mcp_tok')`]);
  check('MCP auth_mint tool works end-to-end with zero secret leakage', [
    Boolean(amTool && amTool.annotations.readOnlyHint === false && amTool.annotations.openWorldHint === true),
    mcpCall && mcpCall.result && mcpCall.result.isError,
    mcpObj && mcpObj.ok,
    mcpObj && mcpObj.tier,
    mcpObj && mcpObj.demoted,
    mcpObj && mcpObj.cookies_imported,
    mcpObj && mcpObj.local_storage_keys,
    mcpText.includes(SECRETS.mcpSid) || mcpText.includes(SECRETS.mcpLs),
    mcpExit,
    p5Eval.code,
    p5Ls.json && p5Ls.json.value,
    countChromeProcs(),
  ], [true, false, true, 2, true, 1, 1, false, 0, 0, SECRETS.mcpLs, 0]);

  // 3e. Verify daemon default --tier3-bin fallback when neither --cdp nor --bin is passed!
  check('clean stop before default --tier3-bin test', await stopDaemon(), 0);
  await startDaemon(['--tier3-bin', CHROME_BIN]);
  const defRes = await cliAsync([
    '--socket', sock, 'auth', 'mint', 'p6', `${site}/mcp/login`,
    '--wait-selector', '#mcp-ready',
    '--wait-cookie', 'mcp_sid',
    '--timeout-ms', '20000',
  ]);
  check('daemon default --tier3-bin fallback works without --cdp/--bin flags', [
    defRes.code,
    defRes.json && defRes.json.ok,
    defRes.json && defRes.json.mode,
    defRes.json && defRes.json.tier,
    defRes.json && defRes.json.demoted,
    defRes.json && defRes.json.cookies_imported,
    countChromeProcs(),
  ], [0, true, 'managed', 2, true, 1, 0]);

  // Final cleanup & log/vault secret scan!
  check('clean final marrowd stop', await stopDaemon(), 0);
  const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'latin1') : '';
  const finalVaultBytes = fs.readFileSync(vault, 'latin1')
    + (fs.existsSync(vault + '-wal') ? fs.readFileSync(vault + '-wal', 'latin1') : '');
  const anyLogLeak = Object.values(SECRETS).some(s => logText.includes(s)) || logText.includes(KEY);
  const anyFinalVaultLeak = Object.values(SECRETS).some(s => finalVaultBytes.includes(s)) || finalVaultBytes.includes(KEY);
  check('ZERO secret values in marrowd.log or vault.db on disk', [anyLogLeak, anyFinalVaultLeak, countChromeProcs()], [false, false, 0]);

  server.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL authmint_gate crashed:', e);
  try { if (standalone) standalone.proc.kill('SIGKILL'); } catch {}
  try { if (daemon) daemon.kill('SIGTERM'); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
});
