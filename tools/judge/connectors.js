// End-to-end connectors verification gate:
//  1. Unified CLI (`marrow connect cdp|mcp|recodeing`) & backwards-compatible `marrow mcp`
//  2. MCP 2025-06-18: initialize, ping, tools/list annotations, resources/list+templates+read
//     (with secret redaction), concurrent multiplexing (no HOL blocking), notifications/cancelled
//  3. Recodeing connector: --manifest schema & safety annotations, env auto-discovery,
//     MCP JSON-RPC + NDJSON bridge round-trip, approval summaries, secret redaction, shutdown
//  4. REAL playwright-core via connectors/playwright (`connectMarrow` + `launchMarrow`)
//  5. REAL puppeteer-core via connectors/puppeteer (`connectMarrow` + `launchMarrow`)
//
// usage: node tools/judge/connectors.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const [dir] = process.argv.slice(2);
const root = path.resolve(__dirname, '../..');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const log = path.join(dir, 'marrowd.log');
const KEY = 'connectors-gate-master-key-12345';
let cdpPort = 0;
const pickFreePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port));
  });
});

const nodeModPath = process.env.MARROW_CONNECTORS_NODE_PATH || '/tmp/pw-test/node_modules';
const { chromium } = require(path.join(nodeModPath, 'playwright-core'));
const puppeteer = require(path.join(nodeModPath, 'puppeteer-core'));

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp
    ? want.test(g)
    : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (args, extraEnv = {}) => {
  const r = spawnSync(path.join(root, 'build/marrow'), args, {
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, ...extraEnv },
  });
  return {
    code: r.status,
    out: r.stdout.trim(),
    err: r.stderr.trim(),
    json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })(),
  };
};

const cliAsync = (args, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(path.join(root, 'build/marrow'), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let out = '';
  let err = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { out += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { err += d; });
  const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 15000);
  proc.on('exit', code => {
    clearTimeout(t);
    out = out.trim();
    err = err.trim();
    resolve({
      code,
      out,
      err,
      json: (() => { try { return JSON.parse(out); } catch { return null; } })(),
    });
  });
});

// Persistent line-oriented stdio JSON-RPC / NDJSON client for testing live concurrency & cancellation.
class StdioClient {
  constructor(cmd, args, env = {}) {
    this.proc = spawn(cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    this.buf = '';
    this.stderr = '';
    this.messages = [];
    this.waiters = [];
    this.exited = null;
    this.done = new Promise(resolve => {
      this.proc.on('exit', (code, sig) => {
        this.exited = { code, sig };
        this._wake();
        resolve(this.exited);
      });
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        this.messages.push(JSON.parse(line));
        this._wake();
      }
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', chunk => { this.stderr += chunk; });
  }
  _wake() {
    const ws = this.waiters.splice(0);
    ws.forEach(fn => fn());
  }
  send(obj) {
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
  }
  async waitMsg(pred, timeoutMs = 5000) {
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
  async close() {
    try { this.proc.stdin.end(); } catch {}
    return this.done;
  }
}

// Local fixture HTTP server for MCP, Recodeing, Playwright & Puppeteer tests.
let batchSubmitHits = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/app') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': 'srv_cookie=vault_secret_888; HttpOnly; Path=/',
    });
    res.end(`<!doctype html><html><head><title>Connectors App</title><style>
      body { margin: 0; font-family: sans-serif; }
      #btn { position: fixed; left: 20px; top: 20px; width: 140px; height: 40px; }
      #btn2 { position: fixed; left: 180px; top: 20px; width: 120px; height: 40px; }
      #name { position: fixed; left: 20px; top: 80px; width: 200px; height: 32px; }
      #pw { position: fixed; left: 20px; top: 130px; width: 200px; height: 32px; }
      #out { position: fixed; left: 20px; top: 180px; }
    </style></head><body>
      <h1>Connectors Harness</h1>
      <button id="btn">Primary Action</button>
      <button id="btn2">Secondary Action</button>
      <input id="name" type="text" aria-label="Full Name" value="">
      <p>Enter password:</p>
      <input id="pw" type="password" aria-label="Secret Pass" value="my_pw_999">
      <div id="out">initial</div>
      <div id="echo-cookie">${req.headers.cookie || ''}</div>
      <script>
        console.log('boot-ok sid=secret_sid_777; password="secret_pw_555" Cookie: a=ck_one_111; b=ck_two_222');
        console.warn('Authorization: Bearer secret_bearer_444 http://bob:secret_proxy_333@127.0.0.1:8080/x {"password":"secret_json_666"}');
        window.__clicks = 0;
        window.__clicks2 = 0;
        document.getElementById('btn').addEventListener('click', () => {
          window.__clicks++;
          const v = document.getElementById('name').value;
          document.getElementById('out').textContent = 'clicked:' + window.__clicks + ':' + v;
          setTimeout(() => {
            const d = document.createElement('div');
            d.id = 'async-done';
            d.textContent = 'ready-' + window.__clicks;
            document.body.appendChild(d);
          }, 30);
        });
        document.getElementById('btn2').addEventListener('click', () => {
          window.__clicks2++;
          document.getElementById('out').textContent = 'btn2:' + window.__clicks2;
        });
      </script>
    </body></html>`);
    return;
  }
  if (req.url === '/page2') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Second Page</title></head><body><p id="c2">${req.headers.cookie || ''}</p></body></html>`);
    return;
  }
  if (req.url === '/batch-submit' && req.method === 'POST') {
    batchSubmitHits++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, hit: batchSubmitHits }));
    return;
  }
  if (req.url === '/batch-app') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Batch App</title><style>
      body { margin: 0; }
      #b-name { position: fixed; left: 20px; top: 20px; width: 160px; height: 30px; }
      #b-plan { position: fixed; left: 20px; top: 60px; width: 160px; height: 30px; }
      #b-go { position: fixed; left: 20px; top: 100px; width: 120px; height: 30px; }
      #b-post { position: fixed; left: 20px; top: 140px; width: 120px; height: 30px; }
      #b-after { position: fixed; left: 20px; top: 180px; width: 120px; height: 30px; }
      #b-covered { position: fixed; left: 220px; top: 20px; width: 120px; height: 30px; z-index: 1; }
      #b-shield { position: fixed; left: 210px; top: 10px; width: 150px; height: 50px; z-index: 99; background: rgba(0,0,0,0.5); }
    </style></head><body>
      <input id="b-name" type="text" aria-label="Customer Name" value="">
      <select id="b-plan" aria-label="Plan"><option value="free">Free</option><option value="pro">Pro</option></select>
      <button id="b-go">Apply Batch</button>
      <button id="b-post">Send Order</button>
      <button id="b-after">Mark After</button>
      <button id="b-covered">Covered Button</button>
      <div id="b-shield" role="dialog" aria-label="Blocking Shield">Shield</div>
      <div id="b-status">idle</div>
      <div id="b-after-status">unmarked</div>
      <script>
        document.getElementById('b-go').addEventListener('click', () => {
          const n = document.getElementById('b-name').value;
          const pl = document.getElementById('b-plan').value;
          document.getElementById('b-status').textContent = 'saved:' + n + ':' + pl;
        });
        document.getElementById('b-post').addEventListener('click', async () => {
          const r = await fetch('/batch-submit', { method: 'POST', body: 'go' });
          const j = await r.json();
          document.getElementById('b-status').textContent = 'posted:' + j.hit;
        });
        document.getElementById('b-after').addEventListener('click', () => {
          document.getElementById('b-after-status').textContent = 'marked';
        });
      </script>
    </body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

let daemon;
const startDaemon = async () => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(path.join(root, 'build/marrowd'), [
    '--socket', sock, '--vault', vault, '--max-workers', '16', '--threads', '2',
    '--settle-ms', '200', '--cdp-port', String(cdpPort),
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(resolve => daemon.on('exit', (code, sig) => resolve(sig || code)));
  for (let i = 0; i < 100 && !fs.existsSync(sock + '.cdp'); i++) await sleep(20);
  await sleep(50);
};
const stopDaemon = async () => {
  daemon.kill('SIGTERM');
  return daemon.done;
};

(async () => {
  cdpPort = await pickFreePort();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  await startDaemon();

  const cdpRaw = fs.readFileSync(sock + '.cdp', 'utf8').trim();
  const cdpToken = new URL(cdpRaw).pathname.split('/')[1];

  // ---- 1. Unified CLI: `marrow connect cdp` ----
  const cdpWs = cli(['--socket', sock, 'connect', 'cdp', '--print-url']);
  const cdpHttp = cli(['--socket', sock, 'connect', 'cdp', '--print-url', '--http']);
  const cdpJson = cli(['--socket', sock, 'connect', 'cdp', '--json']);
  const cdpEnv = cli(['connect', 'cdp', '--print-url'], { MARROW_SOCKET: sock, MARROW_CDP_FILE: sock + '.cdp' });
  const cdpBadTarget = cli(['connect', 'nope']);
  check('marrow connect cdp --print-url', [cdpWs.code, cdpWs.out.startsWith(`ws://127.0.0.1:${cdpPort}/${cdpToken}/devtools/browser/`)], [0, true]);
  check('marrow connect cdp --print-url --http', [cdpHttp.code, cdpHttp.out], [0, `http://127.0.0.1:${cdpPort}/${cdpToken}`]);
  check('marrow connect cdp --json', [cdpJson.code, cdpJson.json && cdpJson.json.browser_ws_url, cdpJson.json && cdpJson.json.socket], [0, cdpWs.out, sock]);
  check('marrow connect cdp env discovery', [cdpEnv.code, cdpEnv.out], [0, cdpWs.out]);
  check('marrow connect unknown target exits 2', cdpBadTarget.code, 2);

  // Seed profiles for MCP & Recodeing checks (async so our in-process HTTP server handles requests).
  check('create profiles', (await cliAsync(['--socket', sock, 'profile', 'create', '--count', '4'])).json.count, 4);
  check('open p1', (await cliAsync(['--socket', sock, 'open', 'p1', site + '/app', '--no-snapshot'])).code, 0);
  check('open p2', (await cliAsync(['--socket', sock, 'open', 'p2', site + '/page2', '--no-snapshot'])).code, 0);

  // ---- 2. MCP 2025-06-18 (over `marrow connect mcp` + concurrent multiplexing + resources + cancel) ----
  const mcp = new StdioClient(path.join(root, 'build/marrow'), ['--socket', sock, 'connect', 'mcp']);
  mcp.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  const initRes = await mcp.waitMsg(m => m.id === 1);
  check('mcp initialize 2025-06-18 + resources capability', [
    initRes.result.protocolVersion,
    Boolean(initRes.result.capabilities.tools),
    Boolean(initRes.result.capabilities.resources),
  ], ['2025-06-18', true, true]);
  mcp.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

  mcp.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tlRes = await mcp.waitMsg(m => m.id === 2);
  const snapTool = tlRes.result.tools.find(t => t.name === 'snapshot');
  const actTool = tlRes.result.tools.find(t => t.name === 'act');
  const authMintTool = tlRes.result.tools.find(t => t.name === 'auth_mint');
  const leaseAcqTool = tlRes.result.tools.find(t => t.name === 'lease_acquire');
  const leaseListTool = tlRes.result.tools.find(t => t.name === 'lease_list');
  check('mcp tools/list 31 tools with annotations', [
    tlRes.result.tools.length,
    Boolean(snapTool && snapTool.annotations.readOnlyHint === true && snapTool.annotations.idempotentHint === true),
    Boolean(actTool && actTool.annotations.readOnlyHint === false && actTool.annotations.openWorldHint === true),
    Boolean(authMintTool && authMintTool.annotations.readOnlyHint === false && authMintTool.annotations.idempotentHint === false && authMintTool.annotations.openWorldHint === true),
    Boolean(leaseAcqTool && leaseAcqTool.annotations.readOnlyHint === false && leaseListTool && leaseListTool.annotations.readOnlyHint === true),
  ], [31, true, true, true, true]);

  mcp.send({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
  mcp.send({ jsonrpc: '2.0', id: 4, method: 'resources/templates/list' });
  const rlRes = await mcp.waitMsg(m => m.id === 3);
  const rtRes = await mcp.waitMsg(m => m.id === 4);
  check('mcp resources/list + templates/list', [
    rlRes.result.resources.some(r => r.uri === 'marrow://stats'),
    rtRes.result.resourceTemplates.some(t => t.uriTemplate === 'marrow://profile/{id}/snapshot'),
    rtRes.result.resourceTemplates.some(t => t.uriTemplate === 'marrow://profile/{id}/console'),
  ], [true, true, true]);

  // resources/read: stats, snapshot (password masked), console (secret redacted), unknown (-32002)
  mcp.send({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'marrow://stats' } });
  mcp.send({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'marrow://profile/p1/snapshot' } });
  mcp.send({ jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'marrow://profile/p1/console' } });
  mcp.send({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'marrow://profile/p1/cookies' } });
  const rStats = await mcp.waitMsg(m => m.id === 5);
  const rSnap = await mcp.waitMsg(m => m.id === 6);
  const rCons = await mcp.waitMsg(m => m.id === 7);
  const rBad = await mcp.waitMsg(m => m.id === 8);
  const statsJson = JSON.parse(rStats.result.contents[0].text);
  const snapText = rSnap.result.contents[0].text;
  const consText = rCons.result.contents[0].text;
  check('mcp resource marrow://stats', [typeof statsJson.rss_bytes === 'number', statsJson.vaulted_profiles >= 4], [true, true]);
  check('mcp resource snapshot masks password and preserves benign labels', [
    snapText.includes('Connectors App'),
    snapText.includes('Enter password:'),
    snapText.includes('Enter password:[redacted]'),
    snapText.includes('•••'),
    snapText.includes('my_pw_999'),
  ], [true, true, false, true, false]);
  check('mcp resource console redacts all secrets (quoted, JSON, multi-cookie)', [
    consText.includes('boot-ok'),
    consText.includes('[redacted]'),
    consText.includes('secret_sid_777'),
    consText.includes('secret_pw_555'),
    consText.includes('ck_one_111'),
    consText.includes('ck_two_222'),
    consText.includes('secret_json_666'),
    consText.includes('secret_bearer_444'),
    consText.includes('secret_proxy_333'),
  ], [true, true, false, false, false, false, false, false, false]);
  check('mcp resource unknown URI returns -32002', rBad.error && rBad.error.code, -32002);

  // Concurrent multiplexing (no HOL blocking) + ping responsiveness while wait is in flight!
  const tMux0 = Date.now();
  mcp.send({ jsonrpc: '2.0', id: 100, method: 'tools/call', params: { name: 'wait', arguments: { profile: 'p1', selector: '#never-appears', timeout_ms: 900 } } });
  await sleep(30);
  mcp.send({ jsonrpc: '2.0', id: 101, method: 'ping' });
  mcp.send({ jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name: 'snapshot', arguments: { profile: 'p2', interactive: true } } });
  mcp.send({ jsonrpc: '2.0', id: 103, method: 'resources/read', params: { uri: 'marrow://stats' } });
  const pingFast = await mcp.waitMsg(m => m.id === 101, 1000);
  const snapFast = await mcp.waitMsg(m => m.id === 102, 1000);
  const resFast = await mcp.waitMsg(m => m.id === 103, 1000);
  const fastMs = Date.now() - tMux0;
  const slowWaitDone = await mcp.waitMsg(m => m.id === 100, 3000);
  check('mcp concurrent multiplexing without HOL blocking', [
    fastMs < 400,
    Boolean(pingFast && pingFast.result),
    Boolean(snapFast && !snapFast.result.isError && snapFast.result.content[0].text.includes('Second Page') && !snapFast.result.content[0].text.includes('snap-ref:')),
    Boolean(resFast && resFast.result.contents[0].uri === 'marrow://stats'),
    Boolean(slowWaitDone && JSON.parse(slowWaitDone.result.content[0].text).ok === false),
  ], [true, true, true, true, true]);

  // notifications/cancelled drops response for cancelled id cleanly!
  mcp.send({ jsonrpc: '2.0', id: 200, method: 'tools/call', params: { name: 'wait', arguments: { profile: 'p1', selector: '#never', timeout_ms: 800 } } });
  await sleep(25);
  mcp.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 200, reason: 'user aborted' } });
  mcp.send({ jsonrpc: '2.0', id: 201, method: 'tools/call', params: { name: 'stats', arguments: {} } });
  const afterCancel = await mcp.waitMsg(m => m.id === 201, 2000);
  // Wait long enough that the daemon wait would have replied if not cancelled.
  await sleep(900);
  const leaked200 = mcp.messages.some(m => m.id === 200);
  check('mcp notifications/cancelled suppresses reply without blocking peers', [
    Boolean(afterCancel && !afterCancel.result.isError),
    leaked200,
  ], [true, false]);

  // Invalid args rejected with -32602; stale ref returns structured isError diagnostics.
  mcp.send({ jsonrpc: '2.0', id: 202, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p1' } } });
  mcp.send({ jsonrpc: '2.0', id: 203, method: 'tools/call', params: { name: 'act', arguments: { profile: 'p1', action: 'click', ref: '@e999' } } });
  const badArgs = await mcp.waitMsg(m => m.id === 202);
  const staleRes = await mcp.waitMsg(m => m.id === 203);
  const staleDiag = JSON.parse(staleRes.result.content[0].text);
  check('mcp validation -32602 and structured isError diagnostics', [
    badArgs.error && badArgs.error.code,
    staleRes.result.isError,
    staleDiag.reason,
    staleDiag.stale_ref,
  ], [-32602, true, 'stale_ref', true]);

  const mcpExit = await mcp.close();
  check('mcp clean shutdown on EOF', mcpExit.code, 0);

  // ---- 3. Recodeing Connector (`marrow connect recodeing`) ----
  const rcManifestRes = cli(['connect', 'recodeing', '--manifest'], {
    MARROW_SOCKET: sock,
    MARROW_CDP_FILE: sock + '.cdp',
  });
  const rcManifest = rcManifestRes.json;
  const staticManifest = JSON.parse(fs.readFileSync(path.join(root, 'connectors/recodeing/manifest.json'), 'utf8'));
  check('recodeing --manifest valid, auto-discovered, zero CDP token leak', [
    rcManifestRes.code,
    rcManifest && rcManifest.schema_version,
    rcManifest && rcManifest.tools.length,
    rcManifest && rcManifest.discovery.socket,
    rcManifest && rcManifest.discovery.cdp_file,
    rcManifest && rcManifest.discovery.cdp_available,
    rcManifestRes.out.includes(cdpToken),
  ], [0, 'marrow.recodeing.connector/v1', 31, sock, sock + '.cdp', true, false]);

  // Verify exact safety annotations parity between binary --manifest and connectors/recodeing/manifest.json!
  const safetyMatch = rcManifest.tools.length === staticManifest.tools.length && rcManifest.tools.every((t, idx) => {
    const refT = staticManifest.tools[idx];
    return refT
      && t.name === refT.name
      && t.daemon_method === refT.daemon_method
      && t.safety.read_only === refT.safety.read_only
      && t.safety.idempotent === refT.safety.idempotent
      && t.safety.network_access === refT.safety.network_access
      && t.safety.tier === refT.safety.tier
      && t.safety.profile_isolated === refT.safety.profile_isolated
      && t.safety.effect === refT.safety.effect;
  });
  const rcAuthMint = rcManifest.tools.find(t => t.name === 'auth_mint');
  check('recodeing manifest safety annotations match canonical spec', [
    safetyMatch,
    Boolean(rcAuthMint && rcAuthMint.safety.tier === 'tier3' && rcAuthMint.safety.effect === 'auth_session_import' && rcAuthMint.safety.network_access === true && rcAuthMint.safety.read_only === false && rcAuthMint.safety.idempotent === false && rcAuthMint.safety.profile_isolated === true),
  ], [true, true]);

  // Recodeing live stdio bridge (both MCP JSON-RPC 2.0 + Recodeing NDJSON envelopes!)
  const rc = new StdioClient(path.join(root, 'build/marrow'), ['connect', 'recodeing'], {
    MARROW_SOCKET: sock,
    MARROW_CDP_FILE: sock + '.cdp',
  });
  // Recodeing's rmcp client probes `server/discover` first and expects immediate -32601.
  rc.send({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} });
  const discProbe = await rc.waitMsg(m => m.id === 1);
  check('recodeing MCP server/discover returns immediate -32601', discProbe.error && discProbe.error.code, -32601);

  rc.send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  const rcInit = await rc.waitMsg(m => m.id === 2);
  check('recodeing MCP initialize 2025-11-25', rcInit.result.protocolVersion, '2025-11-25');

  rc.send({ jsonrpc: '2.0', id: 3, method: 'recodeing/summarize', params: {
    name: 'open',
    arguments: { profile: 'p1', url: 'https://user:pw_hidden@example.test/checkout?api_key=leak99#h' },
  } });
  const rcSumRpc = await rc.waitMsg(m => m.id === 3);
  check('recodeing/summarize approval summary redacts URL secrets', [
    rcSumRpc.result.tool,
    rcSumRpc.result.summary.includes('example.test/checkout'),
    rcSumRpc.result.summary.includes('pw_hidden'),
    rcSumRpc.result.summary.includes('leak99'),
    rcSumRpc.result.safety.network_access,
    rcSumRpc.result.safety.profile_isolated,
  ], ['open', true, false, false, true, true]);

  // NDJSON protocol round-trip: ping, discover, summarize (hides typed password), call, resource (redacted), shutdown
  rc.send({ id: 'n1', op: 'ping' });
  rc.send({ id: 'n2', op: 'discover' });
  rc.send({ id: 'n3', op: 'summarize', tool: 'act', arguments: { profile: 'p1', action: 'type', ref: '@e2', value: 'hunter2_hidden' } });
  rc.send({ id: 'n4', op: 'call', tool: 'snapshot', arguments: { profile: 'p1', interactive: true } });
  rc.send({ id: 'n5', op: 'resource', uri: 'marrow://profile/p1/console' });
  const n1 = await rc.waitMsg(m => m.id === 'n1');
  const n2 = await rc.waitMsg(m => m.id === 'n2');
  const n3 = await rc.waitMsg(m => m.id === 'n3');
  const n4 = await rc.waitMsg(m => m.id === 'n4');
  const n5 = await rc.waitMsg(m => m.id === 'n5');
  check('recodeing NDJSON ping + discover', [n1.ok, n1.pong, n2.ok, n2.discovery.socket_reachable, n2.discovery.cdp_available], [true, true, true, true, true]);
  check('recodeing NDJSON summarize hides password value', [n3.ok, n3.summary.includes('hunter2_hidden'), n3.summary.includes('@e2'), n3.safety.read_only], [true, false, true, false]);
  check('recodeing NDJSON call snapshot + safety envelope', [
    n4.ok, n4.tool, n4.safety.read_only, n4.safety.profile_isolated,
    n4.result && n4.result.interactive === true,
    JSON.stringify(n4.result).includes('my_pw_999'),
  ], [true, 'snapshot', true, true, true, false]);
  const n5Str = JSON.stringify(n5.result);
  check('recodeing NDJSON resource console redacts secrets', [
    n5.ok, n5.read_only, n5.secret_redacted,
    n5Str.includes('boot-ok'),
    n5Str.includes('[redacted]'),
    n5Str.includes('secret_sid_777'),
    n5Str.includes('secret_bearer_444'),
  ], [true, true, true, true, true, false, false]);

  rc.send({ id: 'n-shut', op: 'shutdown' });
  const nShut = await rc.waitMsg(m => m.id === 'n-shut');
  const rcExit = await rc.done;
  check('recodeing clean shutdown op', [nShut && nShut.shutdown, rcExit.code], [true, 0]);

  // ---- 3b. Zero-boilerplate MCP defaults + atomic multi-action `act` `steps: [...]` batching ----
  const mcpErg = new StdioClient(path.join(root, 'build/marrow'), ['--socket', sock, 'mcp', '--profile', 'core']);
  mcpErg.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  await mcpErg.waitMsg(m => m.id === 1);
  // Open with omitted `profile` (defaults to p1) and omitted `interactive` (defaults to compact text lines without safe_ref in MCP).
  mcpErg.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'open', arguments: { url: site + '/batch-app' } } });
  const bOpen = await mcpErg.waitMsg(m => m.id === 2);
  const bOpenText = bOpen.result.content[0].text;
  const findCompactRef = (txt, nm) => {
    for (const ln of txt.split('\n')) {
      const m = ln.match(/^(@e\d+)\s+\S+\s+"([^"]+)"/);
      if (m && m[2] === nm) return m[1];
    }
    return null;
  };
  const rName = findCompactRef(bOpenText, 'Customer Name');
  const rGo = findCompactRef(bOpenText, 'Apply Batch');
  const rPost = findCompactRef(bOpenText, 'Send Order');
  const rAfter = findCompactRef(bOpenText, 'Mark After');
  const rCov = findCompactRef(bOpenText, 'Covered Button');
  check('mcp open defaults to compact interactive text without safe_ref and default profile p1', [
    !bOpen.result.isError,
    !bOpenText.trim().startsWith('{'),
    !bOpenText.includes('snap-ref:'),
    bOpenText.includes('Batch App | '),
    Boolean(rName && rGo && rPost && rAfter && rCov),
  ], [true, true, true, true, true]);

  // Explicit format:"json" + safe_refs:true opts into structured JSON with cryptographic safe_ref!
  mcpErg.send({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'snapshot', arguments: { interactive: true, format: 'json', safe_refs: true } } });
  const bJsonSnap = await mcpErg.waitMsg(m => m.id === 22);
  const bJsonObj = JSON.parse(bJsonSnap.result.content[0].text);
  const rPlan = (bJsonObj.nodes || []).find(n => n.name === 'Plan')?.safe_ref;
  check('mcp explicit format:json + safe_refs:true returns JSON with snap-ref', [
    !bJsonSnap.result.isError,
    bJsonObj.interactive,
    Boolean(rPlan && rPlan.startsWith('snap-ref:')),
  ], [true, true, true]);

  // Multi-step batch using both @eN and opt-in safe_ref, omitted profile + default compact diff lines!
  mcpErg.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      steps: [
        { op: 'type', target: rName, value: 'Ada' },
        { op: 'select', target: rPlan, value: 'pro' },
        { op: 'click', target: rGo },
      ],
    },
  } });
  const bRun = await mcpErg.waitMsg(m => m.id === 3);
  const bRunText = bRun.result.content[0].text;
  check('mcp act steps executes 3 actions atomically with compact diff showing new status', [
    !bRun.result.isError,
    !bRunText.trim().startsWith('{'),
    !bRunText.includes('snap-ref:'),
    bRunText.includes('[steps:3]'),
    bRunText.includes('+ saved:Ada:pro'),
  ], [true, true, true, true, true]);

  // Multi-step batch with settled:true runs quiesce and returns compact [steps:2] [settled] diff!
  mcpErg.send({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      settled: true,
      steps: [
        { op: 'type', target: rName, value: 'SettledAda' },
        { op: 'click', target: rGo },
      ],
    },
  } });
  const bSettled = await mcpErg.waitMsg(m => m.id === 30);
  const bSettledText = bSettled.result.content[0].text;
  check('mcp act steps with settled:true completes quiesce with compact steps and diff', [
    !bSettled.result.isError,
    bSettledText.includes('[settled]'),
    bSettledText.includes('[steps:2]'),
    bSettledText.includes('saved:SettledAda:pro'),
  ], [true, true, true, true]);

  // Mid-batch stale_ref stops cleanly at failed_step_index=1 and does NOT execute step 2!
  mcpErg.send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      steps: [
        { op: 'type', target: rName, value: 'Grace' },
        { op: 'click', target: '@e999' },
        { op: 'click', target: rAfter },
      ],
    },
  } });
  const bStale = await mcpErg.waitMsg(m => m.id === 4);
  const bStaleJson = JSON.parse(bStale.result.content[0].text);
  mcpErg.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'act', arguments: { action: 'eval', ref: "document.getElementById('b-after-status').textContent" } } });
  const bAfterChk1 = JSON.parse((await mcpErg.waitMsg(m => m.id === 5)).result.content[0].text);
  check('act steps stops on mid-batch stale_ref with exact failed_step_index and skips remaining steps', [
    bStale.result.isError,
    bStaleJson.stale_ref,
    bStaleJson.failed_step_index,
    bStaleJson.completed_steps,
    bStaleJson.total_steps,
    bAfterChk1.value,
  ], [true, true, 1, 1, 3, 'unmarked']);

  // Mid-batch occlusion block stops cleanly at failed_step_index=1 and does NOT execute step 2!
  mcpErg.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      steps: [
        { op: 'type', target: rName, value: 'Linus' },
        { op: 'click', target: rCov },
        { op: 'click', target: rAfter },
      ],
    },
  } });
  const bOcc = JSON.parse((await mcpErg.waitMsg(m => m.id === 6)).result.content[0].text);
  mcpErg.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'act', arguments: { action: 'eval', ref: "document.getElementById('b-after-status').textContent" } } });
  const bAfterChk2 = JSON.parse((await mcpErg.waitMsg(m => m.id === 7)).result.content[0].text);
  check('act steps stops on mid-batch occlusion with failed_step_index=1 and skips remaining steps', [
    bOcc.ok,
    bOcc.occluded,
    bOcc.failed_step_index,
    bOcc.completed_steps,
    bAfterChk2.value,
  ], [false, true, 1, 1, 'unmarked']);

  // Dry-run batch executes speculatively with 0 POST hits and 0 live DOM mutations!
  const hitsBeforeDry = batchSubmitHits;
  mcpErg.send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      dry_run: true,
      steps: [
        { op: 'click', target: rAfter },
        { op: 'click', target: rPost },
      ],
    },
  } });
  const bDry = JSON.parse((await mcpErg.waitMsg(m => m.id === 8)).result.content[0].text);
  mcpErg.send({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'act', arguments: { action: 'eval', ref: "document.getElementById('b-after-status').textContent" } } });
  const bAfterChk3 = JSON.parse((await mcpErg.waitMsg(m => m.id === 9)).result.content[0].text);
  check('act steps dry_run intercepts mutating POST with 0 live DOM/server mutations', [
    bDry.dry_run,
    bDry.ok,
    bDry.steps_executed,
    bDry.intercepted_requests.length >= 1,
    batchSubmitHits - hitsBeforeDry,
    bAfterChk3.value,
  ], [true, true, 2, true, 0, 'unmarked']);

  // Idempotency key deduplicates the entire multi-step batch to exact 1 server POST!
  const hitsBeforeIdem = batchSubmitHits;
  const idemBatch = {
    idempotency_key: 'mcp-batch-idem-1',
    steps: [
      { op: 'type', target: rName, value: 'IdemUser' },
      { op: 'click', target: rPost },
    ],
  };
  mcpErg.send({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'act', arguments: idemBatch } });
  const bIdem1 = (await mcpErg.waitMsg(m => m.id === 10)).result.content[0].text;
  mcpErg.send({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'act', arguments: idemBatch } });
  const bIdem2 = (await mcpErg.waitMsg(m => m.id === 11)).result.content[0].text;
  check('act steps preserves idempotency_key deduplication (exact 1 server POST)', [
    bIdem1.includes('[steps:2]'),
    batchSubmitHits - hitsBeforeIdem,
    bIdem2.includes('[dedup]'),
  ], [true, 1, true]);

  // Swarm Firewall approval hold stops mid-batch without executing step 2 and sends 0 POSTs!
  const hitsBeforeFw = batchSubmitHits;
  mcpErg.send({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: {
    name: 'firewall_policy',
    arguments: { profile: 'p1', policy: { allowed_origins: [site], dry_run: true, require_approval_methods: ['POST'] } },
  } });
  await mcpErg.waitMsg(m => m.id === 12);
  mcpErg.send({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: {
    name: 'act',
    arguments: {
      steps: [
        { op: 'type', target: rName, value: 'FwUser' },
        { op: 'click', target: rPost },
        { op: 'click', target: rAfter },
      ],
    },
  } });
  const bFw = JSON.parse((await mcpErg.waitMsg(m => m.id === 13)).result.content[0].text);
  mcpErg.send({ jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'act', arguments: { action: 'eval', ref: "document.getElementById('b-after-status').textContent" } } });
  const bAfterChk4 = JSON.parse((await mcpErg.waitMsg(m => m.id === 14)).result.content[0].text);
  mcpErg.send({ jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'firewall_policy', arguments: { profile: 'p1', clear: true } } });
  await mcpErg.waitMsg(m => m.id === 15);
  check('act steps respects Swarm Firewall approval hold mid-batch (0 POSTs, skips step 2)', [
    bFw.blocked_for_approval,
    bFw.failed_step_index,
    bFw.completed_steps,
    batchSubmitHits - hitsBeforeFw,
    bAfterChk4.value,
  ], [true, 1, 1, 0, 'unmarked']);

  // Explicit profile:"p2" updates active_profile for subsequent omitted-profile MCP calls!
  mcpErg.send({ jsonrpc: '2.0', id: 16, method: 'tools/call', params: { name: 'snapshot', arguments: { profile: 'p2' } } });
  const p2Explicit = (await mcpErg.waitMsg(m => m.id === 16)).result.content[0].text;
  mcpErg.send({ jsonrpc: '2.0', id: 17, method: 'tools/call', params: { name: 'snapshot', arguments: {} } });
  const p2Sticky = (await mcpErg.waitMsg(m => m.id === 17)).result.content[0].text;
  check('mcp explicit profile updates active_profile for omitted-profile follow-ups', [
    p2Explicit.startsWith('Second Page | '),
    p2Sticky.startsWith('Second Page | '),
  ], [true, true]);
  check('mcp ergonomics session closes cleanly', (await mcpErg.close()).code, 0);

  // ---- 4. REAL Playwright via `connectors/playwright/index.mjs` ----
  const pwMod = await import(pathToFileURL(path.join(root, 'connectors/playwright/index.mjs')).href);
  const ppMod = await import(pathToFileURL(path.join(root, 'connectors/puppeteer/index.mjs')).href);

  // connectMarrow via socket/cdpFile auto-discovery
  const pwBrowser = await pwMod.connectMarrow({ socket: sock, chromium });
  check('playwright connectMarrow attaches metadata', [pwBrowser.marrow.engine, pwBrowser.marrow.connector, pwBrowser.marrow.socket], ['marrow', 'playwright', sock]);

  // Default context works too!
  const pwDefCtx = pwBrowser.contexts()[0];
  const pwDefPage = await pwDefCtx.newPage();
  const pwDefResp = await pwDefPage.goto(site + '/page2');
  check('playwright default context newPage + goto 200', [pwDefResp && pwDefResp.status(), await pwDefPage.title()], [200, 'Second Page']);
  await pwDefPage.close();

  // Isolated context full lifecycle
  const pwCtx1 = await pwBrowser.newContext();
  await pwCtx1.addCookies([{ name: 'pw_pre', value: 'pw_cookie_secret_1', url: site + '/' }]);
  const pwPage = await pwCtx1.newPage();
  const pwResp = await pwPage.goto(site + '/app');
  check('playwright goto returns 200 Response', pwResp && pwResp.status(), 200);
  check('playwright title', await pwPage.title(), 'Connectors App');
  check('playwright content', (await pwPage.content()).includes('<h1>Connectors Harness</h1>'), true);
  check('playwright evaluate', await pwPage.evaluate(() => ({ t: document.title, h: document.querySelector('h1').textContent })), { t: 'Connectors App', h: 'Connectors Harness' });
  check('playwright addCookies sent on wire', (await pwPage.locator('#echo-cookie').textContent()).includes('pw_pre=pw_cookie_secret_1'), true);
  await pwPage.fill('#name', 'Ada Lovelace');
  await pwPage.locator('#btn').click();
  const pwAsyncEl = await pwPage.waitForSelector('#async-done');
  check('playwright fill + locator.click + waitForSelector', [await pwPage.locator('#out').textContent(), await pwAsyncEl.textContent()], ['clicked:1:Ada Lovelace', 'ready-1']);
  await pwPage.click('#btn2');
  check('playwright page.click', await pwPage.locator('#out').textContent(), 'btn2:1');

  const pwCookies = await pwCtx1.cookies();
  check('playwright context.cookies redacted & complete', [
    pwCookies.some(c => c.name === 'srv_cookie' && c.httpOnly === true),
    pwCookies.some(c => c.name === 'pw_pre'),
    pwCookies.every(c => c.value === ''),
    JSON.stringify(pwCookies).includes('vault_secret_888') || JSON.stringify(pwCookies).includes('pw_cookie_secret_1'),
  ], [true, true, true, false]);

  // Second BrowserContext is strictly isolated.
  const pwCtx2 = await pwBrowser.newContext();
  const pwPage2 = await pwCtx2.newPage();
  await pwPage2.goto(site + '/page2');
  check('playwright multi-context cookie isolation', await pwPage2.locator('#c2').textContent(), '');

  await pwCtx1.clearCookies();
  check('playwright clearCookies', (await pwCtx1.cookies()).length, 0);
  await pwPage.goto(site + '/page2');
  await pwPage.reload();
  check('playwright reload', await pwPage.title(), 'Second Page');
  await pwPage.goBack();
  check('playwright goBack', await pwPage.title(), 'Connectors App');

  await pwPage2.close();
  await pwPage.close();
  await pwCtx2.close();
  await pwCtx1.close();
  await pwBrowser.close();

  // connectOverCDP via HTTP base URL directly
  const pwHttpBrowser = await chromium.connectOverCDP(cdpHttp.out);
  check('playwright connectOverCDP(httpBaseUrl)', Boolean(pwHttpBrowser), true);
  await pwHttpBrowser.close();

  // launchMarrow managed lifecycle
  const pwLaunched = await pwMod.launchMarrow({ chromium, maxWorkers: 4, threads: 1, settleMs: 150 });
  const pwLP = await (await pwLaunched.newContext()).newPage();
  await pwLP.goto(site + '/page2');
  const pwLaunchedPid = pwLaunched.marrow.daemon.pid;
  check('playwright launchMarrow end-to-end', [await pwLP.title(), pwLaunchedPid > 0], ['Second Page', true]);
  await pwLaunched.close();
  let pwAlive = false;
  try { process.kill(pwLaunchedPid, 0); pwAlive = true; } catch {}
  check('playwright launchMarrow close stops marrowd', pwAlive, false);

  // ---- 5. REAL Puppeteer via `connectors/puppeteer/index.mjs` ----
  const ppBrowser = await ppMod.connectMarrow({ socket: sock, puppeteer });
  check('puppeteer connectMarrow attaches metadata', [ppBrowser.marrow.engine, ppBrowser.marrow.connector, ppBrowser.marrow.socket], ['marrow', 'puppeteer', sock]);

  const ppCtx1 = await ppBrowser.createBrowserContext();
  await ppCtx1.setCookie({ name: 'pp_pre', value: 'pp_cookie_secret_2', domain: '127.0.0.1', path: '/' });
  const ppPage = await ppCtx1.newPage();
  const ppResp = await ppPage.goto(site + '/app');
  check('puppeteer goto returns 200 Response', ppResp && ppResp.status(), 200);
  check('puppeteer title', await ppPage.title(), 'Connectors App');
  check('puppeteer content (XMLSerializer)', (await ppPage.content()).includes('<h1>Connectors Harness</h1>'), true);
  check('puppeteer evaluate', await ppPage.evaluate(() => ({ t: document.title, h: document.querySelector('h1').textContent })), { t: 'Connectors App', h: 'Connectors Harness' });
  check('puppeteer setCookie sent on wire', (await ppPage.$eval('#echo-cookie', n => n.textContent)).includes('pp_pre=pp_cookie_secret_2'), true);
  await ppPage.type('#name', 'Grace Hopper');
  await ppPage.click('#btn');
  const ppAsyncEl = await ppPage.waitForSelector('#async-done');
  check('puppeteer type + click + waitForSelector', [
    await ppPage.$eval('#out', n => n.textContent),
    await ppAsyncEl.evaluate(n => n.textContent),
  ], ['clicked:1:Grace Hopper', 'ready-1']);

  const ppCookies = await ppCtx1.cookies();
  check('puppeteer context.cookies redacted & complete', [
    ppCookies.some(c => c.name === 'srv_cookie' && c.httpOnly === true),
    ppCookies.some(c => c.name === 'pp_pre'),
    ppCookies.every(c => c.value === ''),
    JSON.stringify(ppCookies).includes('vault_secret_888') || JSON.stringify(ppCookies).includes('pp_cookie_secret_2'),
  ], [true, true, true, false]);

  const ppCtx2 = await ppBrowser.createBrowserContext();
  const ppPage2 = await ppCtx2.newPage();
  await ppPage2.goto(site + '/page2');
  check('puppeteer multi-context cookie isolation', await ppPage2.$eval('#c2', n => n.textContent), '');

  await ppPage2.close();
  await ppPage.close();
  await ppCtx2.close();
  await ppCtx1.close();
  await ppBrowser.close();

  // Tokenized HTTP /json/version discovery + puppeteer.connect default browser context.
  // Note: puppeteer-core v24+ resolves `new URL('/json/version', browserURL)`, which strips
  // Marrow's path-prefixed auth token; resolve `/json/version` directly and assert that an
  // unauthenticated root `/json/version` request is rejected with 404.
  const httpGetJson = url => new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', d => { body += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch {}
        resolve({ status: res.statusCode, body, json });
      });
    }).on('error', reject);
  });
  const unauthVer = await httpGetJson(`http://127.0.0.1:${cdpPort}/json/version`);
  check('cdp unauthenticated /json/version rejected', unauthVer.status, 404);
  const authVer = await httpGetJson(`${cdpHttp.out}/json/version`);
  check('cdp tokenized /json/version returns ws url', [authVer.status, authVer.json && authVer.json.webSocketDebuggerUrl], [200, cdpWs.out]);
  const ppUrlBrowser = await puppeteer.connect({ browserWSEndpoint: authVer.json.webSocketDebuggerUrl });
  const ppDefPage = await ppUrlBrowser.newPage();
  const ppDefResp = await ppDefPage.goto(site + '/page2');
  check('puppeteer connect(discovered ws) + default newPage', [ppDefResp && ppDefResp.status(), await ppDefPage.title()], [200, 'Second Page']);
  await ppDefPage.close();
  await ppUrlBrowser.close();

  // launchMarrow managed lifecycle
  const ppLaunched = await ppMod.launchMarrow({ puppeteer, maxWorkers: 4, threads: 1, settleMs: 150 });
  const ppLP = await ppLaunched.newPage();
  await ppLP.goto(site + '/page2');
  const ppLaunchedPid = ppLaunched.marrow.daemon.pid;
  check('puppeteer launchMarrow end-to-end', [await ppLP.title(), ppLaunchedPid > 0], ['Second Page', true]);
  await ppLaunched.close();
  let ppAlive = false;
  try { process.kill(ppLaunchedPid, 0); ppAlive = true; } catch {}
  check('puppeteer launchMarrow close stops marrowd', ppAlive, false);

  // Daemon still healthy + clean shutdown + zero secret leaks in log or vault!
  check('daemon healthy after all connectors', cli(['--socket', sock, 'stats']).code, 0);
  check('clean daemon stop', await stopDaemon(), 0);
  const logText = fs.readFileSync(log, 'latin1');
  const dbText = fs.readFileSync(vault, 'latin1');
  check('zero secret leaks in log or vault', [
    logText.includes(KEY), logText.includes(cdpToken),
    logText.includes('vault_secret_888'), logText.includes('pw_cookie_secret_1'), logText.includes('pp_cookie_secret_2'),
    dbText.includes('vault_secret_888'), dbText.includes('pw_cookie_secret_1'), dbText.includes('pp_cookie_secret_2'),
  ], [false, false, false, false, false, false, false, false]);

  server.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL connectors_gate crashed:', e);
  try { daemon && daemon.kill('SIGTERM'); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
});
