// End-to-end gate for Stage 2 / Pillar 2:
// Deterministic Quiescence (`act --settled`) & Network-First JSON Observation (`observe api`).
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node tools/judge/quiesce.js TEMP_DIR');
  process.exit(2);
}

const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const marrowdBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logPath = path.join(dir, 'marrowd.log');

const FAKE_ANTHROPIC = 'sk-ant-api03_ABCDEFGHIJ0123456789_xy';
const FAKE_GITHUB = 'ghp_0123456789abcdefghij';
const FAKE_AWS = 'AKIAIOSFODNN7EXAMPLE';
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzNDU2In0.dozjgNryP4J3jVmNHl0w5N_Xg';
const FAKE_PW = 'SuperSecretPass99!';
const FAKE_URL_TOK = 'query_secret_tok_777';
const FAKE_COOKIE = 'session_cookie_secret_888';
const FAKE_AUTH_HDR = 'Bearer ' + FAKE_JWT;
const FAKE_XAPIKEY = 'sk-proj-0123456789abcdefghij';

const baseEnv = {
  ...process.env,
  MARROW_MASTER_KEY: 'quiesce-gate-master-key-0123456789',
  MARROW_SOCKET: sock,
};

let passed = 0;
let failed = 0;
const failures = [];

function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed++;
    console.log(`PASS ${name}`);
  } else {
    failed++;
    failures.push({ name, got, want });
    console.error(`FAIL ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  }
}

function cli(args, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(marrowBin, ['--socket', sock, ...args], {
      env: { ...baseEnv, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let done = false;
    const t = setTimeout(() => {
      if (!done) {
        done = true;
        try { proc.kill('SIGKILL'); } catch {}
        resolve({ code: null, out, err: err + '\n[cli timeout]', json: null, errJson: null });
      }
    }, 15000);
    proc.stdout.on('data', d => { out += d.toString('utf8'); });
    proc.stderr.on('data', d => { err += d.toString('utf8'); });
    proc.on('error', e => {
      if (!done) { done = true; clearTimeout(t); reject(e); }
    });
    proc.on('exit', code => {
      if (done) return;
      done = true;
      clearTimeout(t);
      let json = null;
      try { json = JSON.parse(out.trim()); } catch {}
      let errJson = null;
      try { errJson = JSON.parse(err.trim()); } catch {}
      resolve({ code, out, err, json, errJson });
    });
  });
}

function findSafeRef(node, name) {
  if (!node || typeof node !== 'object') return null;
  if (node.name === name && typeof node.safe_ref === 'string') return node.safe_ref;
  if (Array.isArray(node)) {
    for (const item of node) {
      const r = findSafeRef(item, name);
      if (r) return r;
    }
    return null;
  }
  for (const v of Object.values(node)) {
    const r = findSafeRef(v, name);
    if (r) return r;
  }
  return null;
}

function assertNoSecrets(label, rawText) {
  const leaked = [];
  for (const [k, v] of [
    ['anthropic', FAKE_ANTHROPIC],
    ['github', FAKE_GITHUB],
    ['aws', FAKE_AWS],
    ['jwt', FAKE_JWT],
    ['password', FAKE_PW],
    ['url_tok', FAKE_URL_TOK],
    ['cookie', FAKE_COOKIE],
    ['x_api_key', FAKE_XAPIKEY],
  ]) {
    if (rawText.includes(v)) leaked.push(k);
  }
  check(`${label} leaks 0 secrets`, leaked, []);
}

class McpClient {
  constructor() {
    this.proc = spawn(marrowBin, ['--socket', sock, 'mcp'], {
      env: baseEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.buf = '';
    this.msgs = [];
    this.waiters = [];
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk.toString('utf8');
      for (;;) {
        const nl = this.buf.indexOf('\n');
        if (nl < 0) break;
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        this.msgs.push(msg);
        for (let i = this.waiters.length - 1; i >= 0; i--) {
          if (this.waiters[i].pred(msg)) {
            const w = this.waiters.splice(i, 1)[0];
            clearTimeout(w.t);
            w.resolve(msg);
          }
        }
      }
    });
  }
  send(obj) {
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }
  waitMsg(pred, ms = 10000) {
    const hit = this.msgs.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MCP timeout')), ms);
      this.waiters.push({ pred, resolve, t });
    });
  }
  close() {
    return new Promise(resolve => {
      this.proc.once('exit', code => resolve(code));
      this.proc.stdin.end();
    });
  }
}

const heldRes = [];
const spaHtml = `<!doctype html>
<html>
<head><title>Quiesce SPA</title></head>
<body>
  <main>
    <h1>Quiesce SPA</h1>
    <button id="load-btn">Load Items</button>
    <button id="xhr-btn">Load XHR</button>
    <button id="hang-btn">Trigger Hang</button>
    <button id="burst-btn">Burst 7 APIs</button>
    <button id="mut-btn">Original Safe</button>
    <div id="status" role="status"></div>
    <ul id="items"></ul>
  </main>
  <script>
    window.heartbeats = 0;
    window.itemClicks = 0;
    window.mutClicks = 0;
    // Long-running 5000ms heartbeat interval MUST NOT stall act --settled!
    setInterval(() => { window.heartbeats++; }, 5000);

    document.getElementById('load-btn').addEventListener('click', () => {
      fetch('/api/items?page=1&token=${FAKE_URL_TOK}')
        .then(r => r.json())
        .then(data => {
          setTimeout(() => {
            const ul = document.getElementById('items');
            ul.innerHTML = '';
            for (const it of data.items) {
              const li = document.createElement('li');
              const b = document.createElement('button');
              b.textContent = 'Open ' + it.name;
              b.addEventListener('click', () => {
                window.itemClicks++;
                document.getElementById('status').textContent = 'Selected ' + it.name;
              });
              li.appendChild(b);
              ul.appendChild(li);
            }
            document.getElementById('status').textContent = 'Loaded ' + data.items.length + ' items';
            console.log('spa loaded with token=${FAKE_ANTHROPIC}');
          }, 40);
        });
    });

    document.getElementById('xhr-btn').addEventListener('click', () => {
      const x = new XMLHttpRequest();
      x.open('POST', '/api/xhr-submit?api_key=${FAKE_URL_TOK}');
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = () => {
        const d = JSON.parse(x.responseText);
        document.getElementById('status').textContent = 'XHR ' + d.state;
      };
      x.send(JSON.stringify({ ok: true }));
    });

    document.getElementById('hang-btn').addEventListener('click', () => {
      fetch('/api/hang').then(() => {
        document.getElementById('status').textContent = 'never';
      }).catch(() => {});
    });

    document.getElementById('burst-btn').addEventListener('click', () => {
      for (let i = 1; i <= 7; i++) {
        fetch('/api/ring/' + i + '?token=${FAKE_URL_TOK}').then(r => r.json()).catch(() => {});
      }
      fetch('/api/other/skip').then(r => r.json()).catch(() => {});
    });

    document.getElementById('mut-btn').addEventListener('click', () => {
      window.mutClicks++;
    });
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/spa') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(spaHtml);
    return;
  }
  if (u.pathname === '/api/items') {
    setTimeout(() => {
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-request-id': 'req-items-1',
        'authorization': FAKE_AUTH_HDR,
        'set-cookie': `sid=${FAKE_COOKIE}; Path=/; HttpOnly`,
        'x-api-key': FAKE_XAPIKEY,
      });
      res.end(JSON.stringify({
        items: [
          { id: 1, name: 'Alpha Widget' },
          { id: 2, name: 'Beta Widget' },
        ],
        secret_token: FAKE_ANTHROPIC,
        github: FAKE_GITHUB,
        aws_key: FAKE_AWS,
        jwt: FAKE_JWT,
        password: FAKE_PW,
      }));
    }, 35);
    return;
  }
  if (u.pathname === '/api/xhr-submit') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      setTimeout(() => {
        res.writeHead(201, {
          'content-type': 'application/json',
          'authorization': FAKE_AUTH_HDR,
          'x-request-id': 'req-xhr-2',
        });
        res.end(JSON.stringify({
          state: 'created',
          token: FAKE_JWT,
          echo_len: body.length,
        }));
      }, 25);
    });
    return;
  }
  if (u.pathname === '/api/hang') {
    heldRes.push(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    // Intentionally never end response to test clean max_ms timeout.
    return;
  }
  if (u.pathname.startsWith('/api/ring/')) {
    const idx = u.pathname.slice('/api/ring/'.length);
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': `ring=${FAKE_COOKIE}; Path=/`,
    });
    res.end(JSON.stringify({ seq_item: Number(idx), key: FAKE_GITHUB }));
    return;
  }
  if (u.pathname === '/api/other/skip') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ other: true, aws: FAKE_AWS }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const logFd = fs.openSync(logPath, 'w');
  const daemon = spawn(marrowdBin, ['--socket', sock, '--vault', vault], {
    env: baseEnv,
    stdio: ['ignore', logFd, logFd],
  });

  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  check('daemon started', fs.existsSync(sock), true);

  try {
    // Create 3 isolated profiles: p1 (SPA + observe api), p2 (hung request), p3 (MCP).
    const pc = await cli(['profile', 'create', '--count', '3']);
    check('profile create 3', [pc.code, pc.json && pc.json.count], [0, 3]);

    // 1) Live loopback SPA: fetch("/api/items") -> setTimeout(..., 40) -> DOM items + toast + fake secrets
    const op1 = await cli(['open', 'p1', `${baseUrl}/spa`]);
    check('open loopback SPA', [op1.code, op1.json && op1.json.title], [0, 'Quiesce SPA']);
    const loadRef = findSafeRef(op1.json, 'Load Items');
    const xhrRef = findSafeRef(op1.json, 'Load XHR');
    const burstRef = findSafeRef(op1.json, 'Burst 7 APIs');
    const mutRef = findSafeRef(op1.json, 'Original Safe');
    check('extracted initial safe_refs', [
      Boolean(loadRef && loadRef.startsWith('snap-ref:')),
      Boolean(xhrRef && xhrRef.startsWith('snap-ref:')),
      Boolean(burstRef && burstRef.startsWith('snap-ref:')),
      Boolean(mutRef && mutRef.startsWith('snap-ref:')),
    ], [true, true, true, true]);

    const t0 = Date.now();
    const actRes = await cli(['act', 'p1', 'click', loadRef, '--settled', '--max-ms', '3000', '--quiet-ms', '50']);
    const wallMs = Date.now() - t0;
    const aj = actRes.json;

    check('act --settled succeeds deterministically without stalling on 5000ms setInterval', [
      actRes.code,
      aj && aj.ok,
      aj && aj.settled,
      aj && aj.settle_report && aj.settle_report.settled,
      aj && aj.settle_report && aj.settle_report.fetches_completed >= 1,
      aj && aj.settle_report && aj.settle_report.timers_fired >= 1,
      aj && aj.settle_report && aj.settle_report.mutations_observed >= 1,
      aj && aj.settle_report && aj.settle_report.pending_fetches,
      aj && aj.settle_report && aj.settle_report.pending_short_timers,
      aj && aj.url_changed,
      wallMs < 1500,
    ], [0, true, true, true, true, true, true, 0, 0, false, true]);

    const alphaRef = findSafeRef(aj && aj.added_refs, 'Open Alpha Widget');
    const betaRef = findSafeRef(aj && aj.added_refs, 'Open Beta Widget');
    const addedStr = JSON.stringify(aj && aj.added_refs);
    check('act --settled returns exact added_refs with live safe_refs and toast', [
      Boolean(alphaRef && alphaRef.startsWith('snap-ref:')),
      Boolean(betaRef && betaRef.startsWith('snap-ref:')),
      addedStr.includes('Loaded 2 items'),
    ], [true, true, true]);

    // Redacted api_captured & console_added & secrets_redacted > 0
    const apiCap = (aj && aj.api_captured) || [];
    check('act --settled returns redacted api_captured and secrets_redacted > 0', [
      apiCap.length,
      apiCap[0] && apiCap[0].method,
      apiCap[0] && apiCap[0].status,
      apiCap[0] && apiCap[0].is_json,
      apiCap[0] && apiCap[0].body && Array.isArray(apiCap[0].body.items) && apiCap[0].body.items.length === 2,
      apiCap[0] && apiCap[0].body && apiCap[0].body.secret_token === '[REDACTED_SECRET]',
      apiCap[0] && apiCap[0].body && apiCap[0].body.jwt === '[REDACTED_SECRET]',
      apiCap[0] && apiCap[0].body && apiCap[0].body.password === '[REDACTED_SECRET]',
      apiCap[0] && apiCap[0].headers && apiCap[0].headers['x-request-id'] === 'req-items-1',
      apiCap[0] && apiCap[0].headers && apiCap[0].headers.authorization === undefined,
      apiCap[0] && apiCap[0].headers && apiCap[0].headers['set-cookie'] === undefined,
      apiCap[0] && apiCap[0].headers && apiCap[0].headers['x-api-key'] === undefined,
      Boolean(aj && Array.isArray(aj.console_added) && aj.console_added.some(l => l.includes('[REDACTED_SECRET]'))),
      Boolean(aj && aj.secrets_redacted > 0),
    ], [1, 'GET', 200, true, true, true, true, true, true, true, true, true, true, true]);
    assertNoSecrets('act --settled output', actRes.out);

    // Clicking the newly returned safe_ref from added_refs works immediately!
    const followAct = await cli(['act', 'p1', 'click', alphaRef, '--settled', '--quiet-ms', '30']);
    check('safe_ref from added_refs is immediately actionable', [
      followAct.code,
      followAct.json && followAct.json.settled,
      JSON.stringify(followAct.json && followAct.json.added_refs).includes('Selected Alpha Widget'),
    ], [0, true, true]);

    // XHR JSON observation works identically to fetch()
    const xhrAct = await cli(['act', 'p1', 'click', xhrRef, '--settled', '--quiet-ms', '30']);
    check('XHR JSON response captured & redacted via act --settled', [
      xhrAct.code,
      xhrAct.json && xhrAct.json.settled,
      xhrAct.json && xhrAct.json.api_captured && xhrAct.json.api_captured.length === 1,
      xhrAct.json && xhrAct.json.api_captured[0].method,
      xhrAct.json && xhrAct.json.api_captured[0].status,
      xhrAct.json && xhrAct.json.api_captured[0].body && xhrAct.json.api_captured[0].body.token === '[REDACTED_SECRET]',
      Boolean(xhrAct.json && xhrAct.json.secrets_redacted > 0),
    ], [0, true, true, 'POST', 201, true, true]);
    assertNoSecrets('XHR act --settled output', xhrAct.out);

    // 2) Stale safe_ref guard honored under act --settled
    const mutateDom = await cli(['act', 'p1', 'eval', "document.getElementById('mut-btn').textContent = 'Danger Changed'"]);
    check('mutated button in DOM', mutateDom.code, 0);
    const staleAct = await cli(['act', 'p1', 'click', mutRef, '--settled']);
    const mutClicks = await cli(['act', 'p1', 'eval', 'window.mutClicks']);
    check('act --settled refuses stale safe_ref (node_changed) with 0 clicks', [
      staleAct.code,
      staleAct.errJson && staleAct.errJson.error && staleAct.errJson.error.code,
      staleAct.errJson && staleAct.errJson.error && staleAct.errJson.error.data && staleAct.errJson.error.data.reason,
      mutClicks.json && mutClicks.json.value,
    ], [1, -32011, 'node_changed', 0]);

    // 3) observe api CLI: URL glob filtering, peek vs drain, ring-buffer cap, 0 secrets leaked
    const peekItems = await cli(['observe', 'api', 'p1', '--url', '*/api/items*', '--peek']);
    check('observe api --url glob + --peek filters cleanly without consuming', [
      peekItems.code,
      peekItems.json && peekItems.json.count,
      peekItems.json && peekItems.json.remaining,
      peekItems.json && peekItems.json.entries[0] && peekItems.json.entries[0].url.includes('/api/items'),
      Boolean(peekItems.json && peekItems.json.secrets_redacted > 0),
    ], [0, 1, 2, true, true]);
    assertNoSecrets('observe api --peek', peekItems.out);

    // Configure small ring-buffer cap (max_entries=4) & URL glob via observe api subscribe
    const subCap = await cli(['observe', 'api', 'subscribe', 'p1', '--url', '*/api/ring/*', '--max-entries', '4', '--clear']);
    check('observe api subscribe configures URL glob + max_entries=4 + clear', [
      subCap.code,
      subCap.json && subCap.json.ok,
      subCap.json && subCap.json.max_entries,
      subCap.json && subCap.json.url_pattern,
      subCap.json && subCap.json.buffered,
    ], [0, true, 4, '*/api/ring/*', 0]);

    // Trigger 7 /api/ring/* + 1 /api/other/skip fetches via act --settled
    const burstSnap = await cli(['snapshot', 'p1', '-i']);
    const burstRef2 = findSafeRef(burstSnap.json, 'Burst 7 APIs');
    const burstAct = await cli(['act', 'p1', 'click', burstRef2, '--settled', '--max-ms', '3000', '--quiet-ms', '50']);
    check('burst 7 APIs settled cleanly', [burstAct.code, burstAct.json && burstAct.json.settled], [0, true]);

    const drainRing = await cli(['observe', 'api', 'p1']);
    check('observe api respects URL glob & ring-buffer cap (4 kept, 3 dropped, 0 /api/other)', [
      drainRing.code,
      drainRing.json && drainRing.json.count,
      drainRing.json && drainRing.json.dropped,
      drainRing.json && drainRing.json.remaining,
      drainRing.json && drainRing.json.total_bytes,
      drainRing.json && drainRing.json.entries.every(e => e.url.includes('/api/ring/') && !e.url.includes('/api/other/')),
      Boolean(drainRing.json && drainRing.json.secrets_redacted > 0),
    ], [0, 4, 3, 0, 0, true, true]);
    assertNoSecrets('observe api ring drain', drainRing.out);

    const clrRes = await cli(['observe', 'api', 'clear', 'p1', '--reset-filter']);
    check('observe api clear succeeds', [clrRes.code, clrRes.json && clrRes.json.ok], [0, true]);

    // 4) Hung request times out cleanly at max_ms with settled: false and pending_fetches: 1
    const op2 = await cli(['open', 'p2', `${baseUrl}/spa`]);
    const hangRef = findSafeRef(op2.json, 'Trigger Hang');
    const th0 = Date.now();
    const hangAct = await cli(['act', 'p2', 'click', hangRef, '--settled', '--max-ms', '350', '--quiet-ms', '40']);
    const hangWall = Date.now() - th0;
    const hj = hangAct.json;
    check('hung request times out cleanly at max_ms with settled: false and pending_fetches: 1', [
      hangAct.code,
      hj && hj.ok,
      hj && hj.settled,
      hj && hj.settle_report && hj.settle_report.settled,
      hj && hj.settle_report && hj.settle_report.pending_fetches,
      hj && hj.settle_report && hj.settle_report.elapsed_ms >= 300,
      hangWall < 1500,
    ], [0, true, false, false, 1, true, true]);

    // 5) MCP tool support: act (settled: true), api_subscribe, api_drain, api_clear
    const mcp = new McpClient();
    mcp.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'quiesce-gate', version: '1.0' } } });
    await mcp.waitMsg(m => m.id === 1);
    mcp.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    mcp.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tl = await mcp.waitMsg(m => m.id === 2);
    const toolNames = tl.result.tools.map(t => t.name);
    check('MCP tools/list exposes api_subscribe, api_drain, api_clear & act.settled', [
      toolNames.includes('api_subscribe'),
      toolNames.includes('api_drain'),
      toolNames.includes('api_clear'),
      Boolean(tl.result.tools.find(t => t.name === 'act').inputSchema.properties.settled),
    ], [true, true, true, true]);

    mcp.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p3', url: `${baseUrl}/spa`, format: 'json', safe_refs: true } } });
    const mcpOpen = await mcp.waitMsg(m => m.id === 3);
    const p3Snap = JSON.parse(mcpOpen.result.content[0].text);
    const p3LoadRef = findSafeRef(p3Snap, 'Load Items');

    mcp.send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'api_subscribe', arguments: { profile: 'p3', url_pattern: '*/api/items*', method: 'GET', status: 200 } } });
    const mcpSub = await mcp.waitMsg(m => m.id === 4);
    check('MCP api_subscribe works', [!mcpSub.result.isError, JSON.parse(mcpSub.result.content[0].text).ok], [true, true]);

    mcp.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'act', arguments: { profile: 'p3', action: 'click', ref: p3LoadRef, settled: true, format: 'json', max_ms: 3000, quiet_ms: 50 } } });
    const mcpAct = await mcp.waitMsg(m => m.id === 5);
    const mcpActJson = JSON.parse(mcpAct.result.content[0].text);
    check('MCP act settled:true returns redacted diff + api_captured', [
      !mcpAct.result.isError,
      mcpActJson.ok,
      mcpActJson.settled,
      mcpActJson.api_captured.length,
      mcpActJson.secrets_redacted > 0,
    ], [true, true, true, 1, true]);
    assertNoSecrets('MCP act settled output', mcpAct.result.content[0].text);

    mcp.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'api_drain', arguments: { profile: 'p3', url_pattern: '*/api/items*' } } });
    const mcpDrain = await mcp.waitMsg(m => m.id === 6);
    const mcpDrainJson = JSON.parse(mcpDrain.result.content[0].text);
    check('MCP api_drain returns redacted entry and drains buffer', [
      !mcpDrain.result.isError,
      mcpDrainJson.count,
      mcpDrainJson.remaining,
      mcpDrainJson.secrets_redacted > 0,
    ], [true, 1, 0, true]);
    assertNoSecrets('MCP api_drain output', mcpDrain.result.content[0].text);

    mcp.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'api_clear', arguments: { profile: 'p3', reset_filter: true } } });
    const mcpClr = await mcp.waitMsg(m => m.id === 7);
    check('MCP api_clear succeeds', [!mcpClr.result.isError, JSON.parse(mcpClr.result.content[0].text).ok], [true, true]);

    const mcpExit = await mcp.close();
    check('MCP clean exit', mcpExit, 0);

    // 6) Evict all profiles cleanly (zero leak / hung sockets cancelled cleanly)
    for (const p of ['p1', 'p2', 'p3']) {
      const ev = await cli(['evict', p]);
      check(`evict ${p}`, [ev.code, ev.json && ev.json.evicted], [0, true]);
    }
  } finally {
    for (const r of heldRes) {
      try { r.destroy(); } catch {}
    }
    server.close();
    daemon.kill('SIGTERM');
    await new Promise(resolve => {
      const t = setTimeout(() => { try { daemon.kill('SIGKILL'); } catch {} resolve(); }, 3000);
      daemon.once('exit', () => { clearTimeout(t); resolve(); });
    });
    fs.closeSync(logFd);
  }

  console.log(`\nquiesce_gate: ${passed}/${passed + failed} checks passed`);
  if (failed > 0) process.exit(1);
}

main().catch(err => {
  console.error('quiesce_gate fatal:', err);
  process.exit(1);
});
