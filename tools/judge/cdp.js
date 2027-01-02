// End-to-end native CDP test gate driving real marrowd --cdp-port over loopback HTTP + RFC 6455 WebSocket.
// usage: node tools/judge/cdp.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');

const [dir] = process.argv.slice(2);
const root = __dirname + '/../..';
const sock = dir + '/m.sock';
const vault = dir + '/v.db';
const log = dir + '/marrowd.log';
const KEY = 'cdp-gate-master-key-123456';
const cdpPort = 25000 + Math.floor(Math.random() * 15000);

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp ? want.test(g) : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => {
  const r = spawnSync(root + '/build/marrow', ['--socket', sock, ...a], { encoding: 'utf8', timeout: 15000 });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() };
};

// Local fixture HTTP server capturing headers & cookies and serving CDP test pages.
const seenRequests = [];
const server = http.createServer((req, res) => {
  seenRequests.push({ url: req.url, method: req.method, headers: { ...req.headers } });
  if (req.url === '/api/data') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Api': 'yes', 'Set-Cookie': 'srv=secret999; HttpOnly; Path=/' });
    res.end(JSON.stringify({ msg: 'async-ok', ua: req.headers['user-agent'] || '', custom: req.headers['x-cdp-test'] || '', cookie: req.headers.cookie || '' }));
    return;
  }
  if (req.url === '/cdp-app') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'page_sid=hidden_val_123; HttpOnly; Path=/' });
    res.end(`<!doctype html><html><head><title>CDP App</title><style>
      body { margin: 0; font-family: sans-serif; }
      #box { position: fixed; left: 24px; top: 32px; width: 140px; height: 48px; padding: 6px; border: 2px solid #000; margin: 4px; box-sizing: border-box; }
      #field { position: fixed; left: 24px; top: 100px; width: 180px; height: 32px; }
      #pw { position: fixed; left: 24px; top: 150px; width: 180px; height: 32px; }
    </style></head><body>
      <h1>CDP Harness</h1>
      <button id="box">Press Me</button>
      <input id="field" type="text" aria-label="Message" value="">
      <input id="pw" type="password" aria-label="Secret" value="supersecret">
      <div id="status">idle</div>
      <script>
        window.__fromInit = window.__injected || 0;
        console.log('app-boot', 123);
        console.warn('app-warn');
        window.__clicks = 0;
        document.getElementById('box').addEventListener('click', () => {
          window.__clicks++;
          document.getElementById('status').textContent = 'clicked:' + window.__clicks;
        });
        fetch('/api/data').then(r => r.json()).then(d => { window.__fetched = d; });
      </script>
    </body></html>`);
    return;
  }
  if (req.url === '/echo') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Echo</title></head><body><pre id="hdr">${JSON.stringify({ ua: req.headers['user-agent'] || '', custom: req.headers['x-cdp-test'] || '', cookie: req.headers.cookie || '' })}</pre></body></html>`);
    return;
  }
  if (req.url === '/page2') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Page Two</title></head><body><h2>Second</h2></body></html>');
    return;
  }
  if (req.url === '/w10-sw-page.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>W10 SW</title></head><body><div id="out">init</div></body></html>`);
    return;
  }
  if (req.url === '/w10-sw.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(`
      self.addEventListener('activate', e => e.waitUntil(clients.claim()));
      self.addEventListener('fetch', e => {
        if (e.request.url.endsWith('/w10-intercepted')) {
          e.respondWith(new Response('sw-ok-42', { status: 200, headers: { 'Content-Type': 'text/plain' } }));
        }
      });
    `);
    return;
  }
  if (req.url === '/w10-dyn.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
    res.end('#dyn-probe { color: rgb(1, 2, 3); }');
    return;
  }
  if (req.url === '/w10-dyn.mjs') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end('export const val = 77;');
    return;
  }
  if (req.url === '/dl-test') {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="wave4.txt"',
    });
    res.end('wave4-download-bytes');
    return;
  }
  if (req.url === '/iframe-host') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Iframe Host</title></head><body>
      <h1 id="top">Top</h1>
      <iframe id="same" name="sameFrame" src="/iframe-a"></iframe>
      <iframe id="denied" src="/iframe-deny"></iframe>
      <script>window.realmVal = 'top';</script>
    </body></html>`);
    return;
  }
  if (req.url === '/iframe-a') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Frame A</title></head><body><p id="fa">FrameA</p><script>window.realmVal = 'frame-a';</script></body></html>`);
    return;
  }
  if (req.url === '/iframe-b') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Frame B</title></head><body><p id="fb">FrameB-Body</p><script>window.realmVal = 'frame-b';</script></body></html>`);
    return;
  }
  if (req.url === '/iframe-deny') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' });
    res.end(`<!doctype html><html><body><script>window.deniedRan = true;</script>Denied</body></html>`);
    return;
  }
  if (req.url === '/wave3-net') {
    res.writeHead(200, 'cool!', [
      ['Content-Type', 'text/plain; charset=utf-8'],
      ['Content-Length', '6'],
      ['X-Dup', 'v1'],
      ['X-Dup', 'v2'],
      ['Set-Cookie', 'w3sec=super_secret_cookie_val; HttpOnly'],
    ]);
    res.end('abc134');
    return;
  }
  res.writeHead(404); res.end('not found');
});

const httpReq = (method, path, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: cdpPort, method, path, headers }, res => {
    let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ code: res.statusCode, body: b }));
  });
  req.on('error', reject);
  req.end();
});

// Full RFC 6455 WebSocket test client supporting masked frames, fragmentation, ping/pong, close, and event capture.
class WsClient {
  constructor(socket, initialBuf) {
    this.sock = socket;
    this.buf = initialBuf;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.wireLog = [];
    this.pongs = [];
    this.closed = null;
    this.waiters = [];
    socket.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this._drain(); });
    socket.on('close', () => { this.closed ??= { code: 1006 }; this._wake(); });
    this._drain();
  }
  static connect(path) {
    return new Promise((resolve, reject) => {
      const s = net.connect(cdpPort, '127.0.0.1');
      const key = crypto.randomBytes(16).toString('base64');
      const wantAccept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      let buf = Buffer.alloc(0);
      const onData = d => {
        buf = Buffer.concat([buf, d]);
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        s.off('data', onData);
        const head = buf.subarray(0, idx).toString();
        const rest = buf.subarray(idx + 4);
        if (!head.startsWith('HTTP/1.1 101') || !head.includes(wantAccept)) {
          s.destroy();
          return reject(new Error('bad handshake: ' + head));
        }
        resolve({ client: new WsClient(s, rest), acceptValid: head.includes(wantAccept) });
      };
      s.on('data', onData);
      s.on('error', reject);
      s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${cdpPort}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
  }
  _wake() { const ws = this.waiters.splice(0); ws.forEach(f => f()); }
  _drain() {
    for (;;) {
      if (this.buf.length < 2) break;
      const op = this.buf[0] & 0x0f;
      let len = this.buf[1] & 0x7f, at = 2;
      if (len === 126) { if (this.buf.length < 4) break; len = this.buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (this.buf.length < 10) break; len = Number(this.buf.readBigUInt64BE(2)); at = 10; }
      if (this.buf.length < at + len) break;
      const payload = this.buf.subarray(at, at + len);
      this.buf = this.buf.subarray(at + len);
      if (op === 8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.closed = { code };
        this._wake();
        continue;
      }
      if (op === 10) {
        this.pongs.push(payload.toString());
        this._wake();
        continue;
      }
      if (op === 1) {
        const msg = JSON.parse(payload.toString());
        this.wireLog.push(msg);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          resolve(msg);
        } else {
          this.events.push(msg);
          this._wake();
        }
      }
    }
  }
  writeFrame(fin, opcode, payloadBuf, masked = true) {
    const len = payloadBuf.length;
    const b0 = (fin ? 0x80 : 0) | (opcode & 0x0f);
    let head;
    if (len < 126) head = Buffer.from([b0, (masked ? 0x80 : 0) | len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = b0; head[1] = (masked ? 0x80 : 0) | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = b0; head[1] = (masked ? 0x80 : 0) | 127; head.writeBigUInt64BE(BigInt(len), 2); }
    if (!masked) { this.sock.write(Buffer.concat([head, payloadBuf])); return; }
    const mask = crypto.randomBytes(4);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = payloadBuf[i] ^ mask[i % 4];
    this.sock.write(Buffer.concat([head, mask, out]));
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const body = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const p = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`CDP timeout on ${method} (id=${id})`)), 10000);
      this.pending.set(id, { resolve: msg => { clearTimeout(t); resolve(msg); } });
    });
    this.writeFrame(true, 1, Buffer.from(JSON.stringify(body)), true);
    return p;
  }
  sendFragmented(method, params = {}, sessionId = undefined, pingMid = null) {
    const id = this.nextId++;
    const body = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const raw = Buffer.from(JSON.stringify(body));
    const c1 = Math.floor(raw.length / 3), c2 = Math.floor((raw.length * 2) / 3);
    const p = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`CDP fragmented timeout on ${method}`)), 10000);
      this.pending.set(id, { resolve: msg => { clearTimeout(t); resolve(msg); } });
    });
    this.writeFrame(false, 1, raw.subarray(0, c1), true);
    if (pingMid !== null) this.writeFrame(true, 9, Buffer.from(pingMid), true);
    this.writeFrame(false, 0, raw.subarray(c1, c2), true);
    this.writeFrame(true, 0, raw.subarray(c2), true);
    return p;
  }
  async waitEvent(pred, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.events.find(pred);
      if (hit) return hit;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise(r => { const t = setTimeout(r, Math.min(left, 100)); this.waiters.push(() => { clearTimeout(t); r(); }); });
    }
  }
  async waitPong(want, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.pongs.includes(want)) return true;
      const left = deadline - Date.now();
      if (left <= 0) return false;
      await new Promise(r => { const t = setTimeout(r, Math.min(left, 100)); this.waiters.push(() => { clearTimeout(t); r(); }); });
    }
  }
  close() { try { this.writeFrame(true, 8, Buffer.from([0x03, 0xe8]), true); } catch {} try { this.sock.end(); } catch {} }
}

let daemon;
const startDaemon = async () => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--max-workers', '8', '--threads', '2', '--settle-ms', '300', '--cdp-port', String(cdpPort)], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 100 && !fs.existsSync(sock + '.cdp'); i++) await sleep(20);
  await sleep(50);
};
const stopDaemon = async () => { daemon.kill('SIGTERM'); return daemon.done; };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  await startDaemon();

  // 1. Security & HTTP Discovery endpoints
  check('cdp file mode 0600', (fs.statSync(sock + '.cdp').mode & 0o777).toString(8), '600');
  const base = new URL(fs.readFileSync(sock + '.cdp', 'utf8').trim());
  const token = base.pathname.split('/')[1];
  check('missing token 404', (await httpReq('GET', '/json/version')).code, 404);
  check('wrong token 404', (await httpReq('GET', '/deadbeef/json/version')).code, 404);
  check('origin rejected 403', (await httpReq('GET', `/${token}/json/version`, { Origin: 'https://evil.example' })).code, 403);
  check('rebound host rejected 403', (await httpReq('GET', `/${token}/json/version`, { Host: 'localhost.evil.example' })).code, 403);

  const verRes = await httpReq('GET', `/${token}/json/version`);
  const ver = JSON.parse(verRes.body);
  check('json/version fields', [verRes.code, ver.Browser, ver['Protocol-Version'], ver.webSocketDebuggerUrl.includes(`/${token}/devtools/browser/`)], [200, 'Marrow/0.1', '1.3', true]);

  const protoRes = await httpReq('GET', `/${token}/json/protocol`);
  const proto = JSON.parse(protoRes.body);
  check('json/protocol lists domains', [protoRes.code, proto.domains.some(d => d.domain === 'Target'), proto.domains.some(d => d.domain === 'Accessibility')], [200, true, true]);

  const newRes = await httpReq('PUT', `/${token}/json/new?${encodeURIComponent(site + '/page2')}`);
  const created = JSON.parse(newRes.body);
  check('json/new creates target', [newRes.code, /^p\d+$/.test(created.id), created.webSocketDebuggerUrl.includes('/devtools/page/' + created.id)], [200, true, true]);

  const list1 = JSON.parse((await httpReq('GET', `/${token}/json/list`)).body);
  check('json/list includes created target', list1.some(t => t.id === created.id), true);
  check('json/activate works', (await httpReq('GET', `/${token}/json/activate/${created.id}`)).code, 200);
  check('json/close works', (await httpReq('GET', `/${token}/json/close/${created.id}`)).code, 200);
  const list2 = JSON.parse((await httpReq('GET', `/${token}/json/list`)).body);
  check('json/close removes target from list', list2.some(t => t.id === created.id), false);

  // 2. RFC 6455 WebSocket transport (handshake, fragmentation, ping/pong, unmasked rejection)
  const browserPath = new URL(ver.webSocketDebuggerUrl).pathname;
  const { client: ws, acceptValid } = await WsClient.connect(browserPath);
  check('browser WS handshake SHA-1 accept', acceptValid, true);

  // Fragmented client text frame with interleaved ping!
  const fragReply = await ws.sendFragmented('Browser.getVersion', {}, undefined, 'mid-frag-ping');
  check('fragmented message + interleaved ping/pong', [fragReply.result.product, fragReply.result.protocolVersion, await ws.waitPong('mid-frag-ping')], ['Marrow/0.1', '1.3', true]);

  // Unmasked client frame is closed with 1002 protocol error.
  const { client: badWs } = await WsClient.connect(browserPath);
  badWs.writeFrame(true, 1, Buffer.from('{"id":1,"method":"Browser.getVersion"}'), false);
  for (let i = 0; i < 40 && !badWs.closed; i++) await sleep(20);
  check('unmasked WS frame rejected with 1002', badWs.closed && badWs.closed.code, 1002);

  // 3. Target & BrowserContext lifecycle + flattened sessionId routing
  check('Target.setDiscoverTargets', (await ws.send('Target.setDiscoverTargets', { discover: true })).result, {});
  check('Target.setAutoAttach flatten', (await ws.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })).result, {});

  const bc1 = (await ws.send('Target.createBrowserContext')).result.browserContextId;
  const bc2 = (await ws.send('Target.createBrowserContext')).result.browserContextId;
  const bcs = (await ws.send('Target.getBrowserContexts')).result.browserContextIds;
  check('BrowserContexts created and listed', [bcs.includes(bc1), bcs.includes(bc2), bc1 !== bc2], [true, true, true]);

  const t1Res = await ws.send('Target.createTarget', { url: 'about:blank', browserContextId: bc1 });
  const targetId1 = t1Res.result.targetId;
  const createdEv = await ws.waitEvent(e => e.method === 'Target.targetCreated' && e.params.targetInfo.targetId === targetId1);
  const attachEv = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.targetId === targetId1);
  check('Target.createTarget emits targetCreated + attachedToTarget', [Boolean(createdEv), Boolean(attachEv), Boolean(attachEv && attachEv.params.sessionId)], [true, true, true]);
  const sid1 = attachEv.params.sessionId;

  check('Browser.getWindowForTarget', (await ws.send('Browser.getWindowForTarget', { targetId: targetId1 })).result.bounds.width, 1280);
  check('Target.getTargets includes target', (await ws.send('Target.getTargets')).result.targetInfos.some(t => t.targetId === targetId1), true);
  check('Target.getTargetInfo', (await ws.send('Target.getTargetInfo', { targetId: targetId1 })).result.targetInfo.browserContextId, bc1);
  check('Target.activateTarget', (await ws.send('Target.activateTarget', { targetId: targetId1 })).result, {});

  // Concurrent second WS client explicitly attaching to same target to verify multi-client event fan-out.
  const { client: ws2 } = await WsClient.connect(browserPath);
  const att2 = await ws2.send('Target.attachToTarget', { targetId: targetId1, flatten: true });
  const sid2 = att2.result.sessionId;
  check('second WS attachToTarget + event', [Boolean(sid2), Boolean(await ws2.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.sessionId === sid2))], [true, true]);
  await ws2.send('Page.enable', {}, sid2);

  // 4. Enable all domains + handshake stubs over flattened sessionId
  for (const m of ['Page.enable', 'Runtime.enable', 'DOM.enable', 'Network.enable', 'Accessibility.enable', 'Security.enable', 'Log.enable', 'Fetch.enable', 'Runtime.runIfWaitingForDebugger']) {
    const r = await ws.send(m, {}, sid1);
    check(`enable ${m}`, [r.sessionId, r.error], [sid1, undefined]);
  }
  await ws.send('Fetch.disable', {}, sid1);
  await ws.send('Page.setLifecycleEventsEnabled', { enabled: true }, sid1);
  const initCtxEv = await ws.waitEvent(e => e.method === 'Runtime.executionContextCreated' && e.sessionId === sid1);
  check('Runtime.enable emits executionContextCreated', Boolean(initCtxEv && initCtxEv.params.context.id >= 1), true);

  // Init script + extra HTTP header + Page.navigate with full push event verification!
  const initScriptId = (await ws.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__injected = 42;' }, sid1)).result.identifier;
  await ws.send('Network.setExtraHTTPHeaders', { headers: { 'X-CDP-Test': 'marrow-cdp-hdr' } }, sid1);

  ws.events.length = 0;
  ws2.events.length = 0;
  const navRes = await ws.send('Page.navigate', { url: site + '/cdp-app' }, sid1);
  const loaderId = navRes.result.loaderId;
  check('Page.navigate frameId + loaderId', [navRes.result.frameId, Boolean(loaderId), navRes.sessionId], [targetId1, true, sid1]);

  const evs1 = ws.events.filter(e => e.sessionId === sid1);
  const methods1 = evs1.map(e => e.method);
  const lifecycles = evs1.filter(e => e.method === 'Page.lifecycleEvent' && e.params.loaderId === loaderId).map(e => e.params.name);
  check('Page push events emitted', [
    methods1.includes('Page.frameStartedLoading'),
    methods1.includes('Page.frameNavigated'),
    methods1.includes('Page.domContentEventFired'),
    methods1.includes('Page.loadEventFired'),
    methods1.includes('Page.frameStoppedLoading'),
    methods1.includes('DOM.documentUpdated'),
  ], [true, true, true, true, true, true]);
  check('Page.lifecycleEvent stages with matching loaderId', [
    lifecycles.includes('init'),
    lifecycles.includes('DOMContentLoaded'),
    lifecycles.includes('load'),
    lifecycles.includes('networkIdle'),
  ], [true, true, true, true]);
  check('Runtime context + consoleAPICalled push events', [
    methods1.includes('Runtime.executionContextDestroyed'),
    methods1.includes('Runtime.executionContextCreated'),
    evs1.some(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'log' && e.params.args[0].value === 'app-boot'),
    evs1.some(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'warning' && e.params.args[0].value === 'app-warn'),
  ], [true, true, true, true]);
  const netReqs = evs1.filter(e => e.method === 'Network.requestWillBeSent');
  const netResps = evs1.filter(e => e.method === 'Network.responseReceived');
  const netFin = evs1.filter(e => e.method === 'Network.loadingFinished');
  check('Network push events (Document + Fetch) & header scrub', [
    netReqs.some(e => e.params.type === 'Document' && e.params.request.headers['X-CDP-Test'] === 'marrow-cdp-hdr'),
    netReqs.some(e => e.params.type === 'Fetch' && e.params.request.url.endsWith('/api/data')),
    netResps.every(e => !('set-cookie' in e.params.response.headers)),
    netFin.length >= 2,
  ], [true, true, true, true]);

  // Multi-client fan-out check: ws2 also received Page.loadEventFired on sid2!
  const ws2Load = await ws2.waitEvent(e => e.method === 'Page.loadEventFired' && e.sessionId === sid2, 2000);
  check('multi-client WS event fan-out', Boolean(ws2Load), true);
  await ws2.send('Target.detachFromTarget', { sessionId: sid2 });
  check('Target.detachFromTarget event', Boolean(await ws2.waitEvent(e => e.method === 'Target.detachedFromTarget' && e.params.sessionId === sid2)), true);
  ws2.close();

  // Verify init script ran BEFORE page script + fetch received extra header.
  const initCheck = (await ws.send('Runtime.evaluate', { expression: '({ init: window.__fromInit, fetched: window.__fetched })', returnByValue: true }, sid1)).result.result.value;
  check('addScriptToEvaluateOnNewDocument + extra header on fetch', [initCheck.init, initCheck.fetched.msg, initCheck.fetched.custom], [42, 'async-ok', 'marrow-cdp-hdr']);
  await ws.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: initScriptId }, sid1);

  // Page.getFrameTree, getNavigationHistory, bringToFront, createIsolatedWorld
  const ft = (await ws.send('Page.getFrameTree', {}, sid1)).result.frameTree.frame;
  check('Page.getFrameTree', [ft.id, ft.url.endsWith('/cdp-app')], [targetId1, true]);
  const hist = (await ws.send('Page.getNavigationHistory', {}, sid1)).result;
  check('Page.getNavigationHistory', [hist.entries.length >= 1, hist.entries[hist.currentIndex].title], [true, 'CDP App']);
  check('Page.bringToFront', (await ws.send('Page.bringToFront', {}, sid1)).result, {});
  const iso = (await ws.send('Page.createIsolatedWorld', { frameId: 'main', worldName: 'iso' }, sid1)).result;
  check('Page.createIsolatedWorld emits context', [iso.executionContextId > 0, Boolean(await ws.waitEvent(e => e.method === 'Runtime.executionContextCreated' && e.params.context.id === iso.executionContextId && e.params.context.auxData.isDefault === false))], [true, true]);

  // 5. Runtime: awaitPromise, objectId + callFunctionOn + getProperties + releaseObject/Group + compileScript, exceptionThrown
  const asyncRes = await ws.send('Runtime.evaluate', { expression: 'new Promise(r => setTimeout(() => r({ ok: 7 }), 40))', awaitPromise: true, returnByValue: true }, sid1);
  check('Runtime.evaluate awaitPromise', asyncRes.result.result.value, { ok: 7 });

  const objEval = await ws.send('Runtime.evaluate', { expression: '({ n: 10, label: "marrow" })', objectGroup: 'g1' }, sid1);
  const objId = objEval.result.result.objectId;
  const callRes = await ws.send('Runtime.callFunctionOn', { objectId: objId, functionDeclaration: 'function(add) { return this.label + ":" + (this.n + add); }', arguments: [{ value: 5 }], returnByValue: true }, sid1);
  const propsRes = await ws.send('Runtime.getProperties', { objectId: objId, ownProperties: true }, sid1);
  check('Runtime objectId + callFunctionOn + getProperties', [
    Boolean(objId),
    callRes.result.result.value,
    propsRes.result.result.some(p => p.name === 'label' && p.value.value === 'marrow'),
  ], [true, 'marrow:15', true]);
  await ws.send('Runtime.releaseObject', { objectId: objId }, sid1);
  const afterRel = await ws.send('Runtime.getProperties', { objectId: objId }, sid1);
  check('Runtime.releaseObject invalidates handle', Boolean(afterRel.error), true);

  const grpObj = (await ws.send('Runtime.evaluate', { expression: '({ g: 1 })', objectGroup: 'grp-drop' }, sid1)).result.result.objectId;
  await ws.send('Runtime.releaseObjectGroup', { objectGroup: 'grp-drop' }, sid1);
  check('Runtime.releaseObjectGroup invalidates group', Boolean((await ws.send('Runtime.getProperties', { objectId: grpObj }, sid1)).error), true);

  const csOk = (await ws.send('Runtime.compileScript', { expression: '20 + 22', sourceURL: 's.js', persistScript: true }, sid1)).result;
  const csBad = (await ws.send('Runtime.compileScript', { expression: 'function(', sourceURL: 'b.js', persistScript: false }, sid1)).result;
  check('Runtime.compileScript ok + syntax error', [Boolean(csOk.scriptId), Boolean(csBad.exceptionDetails)], [true, true]);

  ws.events.length = 0;
  const excEval = await ws.send('Runtime.evaluate', { expression: 'throw new Error("cdp-boom")' }, sid1);
  check('Runtime.exceptionThrown event + exceptionDetails', [
    Boolean(excEval.result.exceptionDetails && excEval.result.exceptionDetails.text.includes('cdp-boom')),
    Boolean(await ws.waitEvent(e => e.method === 'Runtime.exceptionThrown' && e.sessionId === sid1)),
  ], [true, true]);

  // 6. DOM: getDocument, querySelector/All, getBoxModel, describeNode, resolveNode/requestNode, focus, attrs, get/setOuterHTML
  const doc = (await ws.send('DOM.getDocument', { depth: -1 }, sid1)).result.root;
  const btnId = (await ws.send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#box' }, sid1)).result.nodeId;
  const allInputs = (await ws.send('DOM.querySelectorAll', { nodeId: doc.nodeId, selector: 'input' }, sid1)).result.nodeIds;
  check('DOM.querySelectorAll', allInputs.length, 2);
  const bm = (await ws.send('DOM.getBoxModel', { nodeId: btnId }, sid1)).result.model;
  check('DOM.getBoxModel layout geometry (margin/border/padding/content)', [
    bm.width, bm.height,
    bm.margin[0], bm.margin[1],
    bm.border[0], bm.border[1],
    bm.padding[0], bm.padding[1],
    bm.content[0], bm.content[1],
  ], [140, 48, 24, 32, 28, 36, 30, 38, 36, 44]);

  const desc = (await ws.send('DOM.describeNode', { nodeId: btnId }, sid1)).result.node;
  check('DOM.describeNode', [desc.nodeId, desc.localName], [btnId, 'button']);
  await ws.send('DOM.setAttributeValue', { nodeId: btnId, name: 'data-cdp', value: 'v1' }, sid1);
  const attrs1 = (await ws.send('DOM.getAttributes', { nodeId: btnId }, sid1)).result.attributes;
  await ws.send('DOM.removeAttribute', { nodeId: btnId, name: 'data-cdp' }, sid1);
  const attrs2 = (await ws.send('DOM.getAttributes', { nodeId: btnId }, sid1)).result.attributes;
  check('DOM.setAttributeValue/getAttributes/removeAttribute', [attrs1.includes('data-cdp') && attrs1.includes('v1'), attrs2.includes('data-cdp')], [true, false]);
  check('DOM.getOuterHTML', (await ws.send('DOM.getOuterHTML', { nodeId: btnId }, sid1)).result.outerHTML, /Press Me/);

  const resolved = (await ws.send('DOM.resolveNode', { nodeId: btnId }, sid1)).result.object;
  const tagOut = (await ws.send('Runtime.callFunctionOn', { objectId: resolved.objectId, functionDeclaration: 'function() { return this.tagName; }', returnByValue: true }, sid1)).result.result.value;
  const reqNode = (await ws.send('DOM.requestNode', { objectId: resolved.objectId }, sid1)).result.nodeId;
  check('DOM.resolveNode <-> DOM.requestNode', [tagOut, reqNode], ['BUTTON', btnId]);

  // 7. Input: dispatchMouseEvent (hit-tested via element_from_point) + dispatchKeyEvent + insertText
  const cx = (bm.border[0] + bm.border[2]) / 2, cy = (bm.border[1] + bm.border[5]) / 2;
  await ws.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 }, sid1);
  await ws.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 }, sid1);
  const clickOut = (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("status").textContent' }, sid1)).result.result.value;
  check('Input.dispatchMouseEvent click hits layout box', clickOut, 'clicked:1');

  const fieldId = (await ws.send('DOM.querySelector', { nodeId: 1, selector: '#field' }, sid1)).result.nodeId;
  await ws.send('DOM.focus', { nodeId: fieldId }, sid1);
  await ws.send('Input.insertText', { text: 'hello' }, sid1);
  await ws.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace' }, sid1);
  await ws.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '!', text: '!' }, sid1);
  const typedOut = (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("field").value' }, sid1)).result.result.value;
  check('DOM.focus + Input.insertText + dispatchKeyEvent', typedOut, 'hell!');

  // 8. Accessibility.getFullAXTree (with password redaction!)
  const ax = (await ws.send('Accessibility.getFullAXTree', {}, sid1)).result.nodes;
  const axStr = JSON.stringify(ax);
  check('Accessibility.getFullAXTree backed by AX tree & masks passwords', [
    ax[0].role.value,
    ax.some(n => n.role.value === 'heading' && n.name.value === 'CDP Harness'),
    ax.some(n => n.role.value === 'button' && n.name.value === 'Press Me'),
    axStr.includes('•••'),
    axStr.includes('supersecret'),
  ], ['RootWebArea', true, true, true, false]);

  // 9. Emulation: viewport, userAgent, timezone
  await ws.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sid1);
  await ws.send('Emulation.setUserAgentOverride', { userAgent: 'MarrowCDPTest/1.0', acceptLanguage: 'ja-JP' }, sid1);
  await ws.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' }, sid1);
  const emuOut = (await ws.send('Runtime.evaluate', { expression: '({ w: innerWidth, h: innerHeight, ua: navigator.userAgent, lang: navigator.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, off: new Date().getTimezoneOffset() })', returnByValue: true }, sid1)).result.result.value;
  check('Emulation overrides take effect', emuOut, { w: 390, h: 844, ua: 'MarrowCDPTest/1.0', lang: 'ja-JP', tz: 'Asia/Tokyo', off: -540 });

  // 10. Network cookies (vault-backed, redacted on getCookies, isolated across BrowserContexts!)
  await ws.send('Network.clearBrowserCookies', {}, sid1);
  await ws.send('Network.setCookies', { cookies: [
    { name: 'vis', value: 'yes', url: site + '/' },
    { name: 'sec', value: 'vault_secret_xyz', url: site + '/', httpOnly: true },
  ] }, sid1);
  await ws.send('Page.navigate', { url: site + '/echo' }, sid1);
  const echo = JSON.parse((await ws.send('Runtime.evaluate', { expression: 'document.getElementById("hdr").textContent' }, sid1)).result.result.value);
  const jsCookies = (await ws.send('Runtime.evaluate', { expression: 'document.cookie' }, sid1)).result.result.value;
  const cdpCookies = (await ws.send('Network.getCookies', { urls: [site + '/'] }, sid1)).result.cookies;
  check('Network cookies sent on wire, HttpOnly hidden from JS, redacted on CDP', [
    echo.ua,
    echo.cookie.includes('vis=yes') && echo.cookie.includes('sec=vault_secret_xyz'),
    jsCookies,
    cdpCookies.length,
    cdpCookies.every(c => c.value === '' && c.redacted === true),
    JSON.stringify(cdpCookies).includes('vault_secret_xyz'),
  ], ['MarrowCDPTest/1.0', true, 'vis=yes', 2, true, false]);

  await ws.send('Network.deleteCookies', { name: 'vis', url: site + '/' }, sid1);
  const afterDel = (await ws.send('Network.getCookies', {}, sid1)).result.cookies;
  check('Network.deleteCookies removes target cookie', afterDel.map(c => c.name), ['sec']);

  // Second BrowserContext is 100% isolated (sees 0 cookies from bc1!).
  const t2Res = await ws.send('Target.createTarget', { url: 'about:blank', browserContextId: bc2 });
  const targetId2 = t2Res.result.targetId;
  const attEv2 = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.targetId === targetId2);
  const sidBc2 = attEv2.params.sessionId;
  await ws.send('Page.navigate', { url: site + '/echo' }, sidBc2);
  const echo2 = JSON.parse((await ws.send('Runtime.evaluate', { expression: 'document.getElementById("hdr").textContent' }, sidBc2)).result.result.value);
  check('BrowserContext isolation (no cookie bleed)', echo2.cookie, '');

  // Failed navigation emits Network.loadingFailed + errorText.
  ws.events.length = 0;
  await ws.send('Network.enable', {}, sidBc2);
  const failNav = await ws.send('Page.navigate', { url: 'http://127.0.0.1:1/unreachable' }, sidBc2);
  check('failed navigation returns errorText + loadingFailed event', [
    Boolean(failNav.result && failNav.result.errorText),
    Boolean(await ws.waitEvent(e => e.method === 'Network.loadingFailed' && e.sessionId === sidBc2, 2000)),
  ], [true, true]);

  // Page.setDocumentContent, DOM.setOuterHTML, Page.reload, and non-blocking concurrency check!
  await ws.send('DOM.enable', {}, sidBc2);
  await ws.send('Page.enable', {}, sidBc2);
  await ws.send('Page.setDocumentContent', { frameId: 'main', html: '<html><body><p id="p">inline</p></body></html>' }, sidBc2);
  check('Page.setDocumentContent updates DOM', (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("p").textContent' }, sidBc2)).result.result.value, 'inline');

  ws.events.length = 0;
  const pId = (await ws.send('DOM.querySelector', { nodeId: 1, selector: '#p' }, sidBc2)).result.nodeId;
  await ws.send('DOM.setOuterHTML', { nodeId: pId, outerHTML: '<em id="p2">replaced</em>' }, sidBc2);
  check('DOM.setOuterHTML updates DOM + documentUpdated event', [
    (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("p2").textContent' }, sidBc2)).result.result.value,
    Boolean(await ws.waitEvent(e => e.method === 'DOM.documentUpdated' && e.sessionId === sidBc2)),
  ], ['replaced', true]);

  // Page.reload + data: URL navigation
  await ws.send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent('<h1 id="d">DataOK</h1>') }, sidBc2);
  check('data: URL navigation', (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("d").textContent' }, sidBc2)).result.result.value, 'DataOK');
  check('Page.reload', (await ws.send('Page.reload', {}, sidBc2)).result, {});

  // Non-blocking concurrency: 250ms awaitPromise on sid1 does NOT block sidBc2 or CLI stats!
  const slowEval = ws.send('Runtime.evaluate', { expression: 'new Promise(r => setTimeout(() => r("slow-done"), 250))', awaitPromise: true }, sid1);
  await sleep(30);
  const t0 = Date.now();
  const fastPeer = await ws.send('Runtime.evaluate', { expression: '6 * 7' }, sidBc2);
  const fastCli = cli('stats');
  const peerMs = Date.now() - t0;
  const slowOut = await slowEval;
  check('CDP async eval does not block peer session or daemon RPC', [peerMs < 180, fastPeer.result.result.value, fastCli.code, slowOut.result.result.value], [true, 42, 0, 'slow-done']);

  // Page.disable & Runtime.disable suppress subsequent events on that session.
  await ws.send('Page.disable', {}, sidBc2);
  await ws.send('Runtime.disable', {}, sidBc2);
  ws.events.length = 0;
  await ws.send('Runtime.evaluate', { expression: 'console.log("muted")' }, sidBc2);
  await sleep(30);
  check('Runtime.disable suppresses consoleAPICalled', ws.events.some(e => e.method === 'Runtime.consoleAPICalled' && e.sessionId === sidBc2), false);

  // Page.close removes target cleanly (and does not resurrect in /json/list).
  const t3Res = await ws.send('Target.createTarget', { url: 'about:blank', browserContextId: bc2 });
  const targetId3 = t3Res.result.targetId;
  const attEv3 = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.targetId === targetId3);
  await ws.send('Page.close', {}, attEv3.params.sessionId);
  await sleep(50);
  const listAfterClose = JSON.parse((await httpReq('GET', `/${token}/json/list`)).body);
  check('Page.close destroys target without resurrecting it', listAfterClose.some(t => t.id === targetId3), false);

  // 11. Multi-frame CDP iframe lifecycle, realm isolation, DOM.getFrameOwner, child Page.navigate, Network.getResponseBody & X-Frame-Options
  ws.events.length = 0;
  await ws.send('Page.navigate', { url: site + '/iframe-host' }, sid1);
  const ftree = (await ws.send('Page.getFrameTree', {}, sid1)).result.frameTree;
  const sameChild = (ftree.childFrames || []).find(c => c.frame.name === 'sameFrame');
  check('Page.getFrameTree exposes child frames', [
    Boolean(sameChild),
    sameChild && sameChild.frame.parentId,
    sameChild && sameChild.frame.url.endsWith('/iframe-a'),
  ], [true, targetId1, true]);

  const sfid = sameChild.frame.id;
  const sameCtxEv = ws.events.find(e => e.sessionId === sid1 && e.method === 'Runtime.executionContextCreated' && e.params.context.auxData && e.params.context.auxData.frameId === sfid && e.params.context.auxData.isDefault === true);
  check('same-origin iframe executionContextCreated emitted', Boolean(sameCtxEv && sameCtxEv.params.context.id > 0), true);

  const topRealm = (await ws.send('Runtime.evaluate', { expression: 'window.realmVal', returnByValue: true }, sid1)).result.result.value;
  const childRealm = (await ws.send('Runtime.evaluate', { expression: 'window.realmVal', contextId: sameCtxEv.params.context.id, returnByValue: true }, sid1)).result.result.value;
  check('same-origin iframe multi-realm isolation', [topRealm, childRealm], ['top', 'frame-a']);

  // Regression: same-origin iframe evaluation crossing the 5ms cooperative slice inside a
  // sliceable built-in (Array.prototype.sort) must preserve vm.native_cont across resume_sliced.
  const slicedSortRes = (await ws.send('Runtime.evaluate', {
    expression: '(() => { const t0 = Date.now(); let a = 0; while (Date.now() - t0 < 8) a++; const arr = ["not","is","where","has","scope","light","visible","text","text-is","text-matches"]; arr.sort(); return arr.join("|"); })()',
    contextId: sameCtxEv.params.context.id,
    returnByValue: true,
  }, sid1)).result.result.value;
  check('same-origin iframe preserves native_cont across cooperative slice (Array.sort)', slicedSortRes, 'has|is|light|not|scope|text|text-is|text-matches|visible|where');

  const ownerRes = (await ws.send('DOM.getFrameOwner', { frameId: sfid }, sid1)).result;
  const ownerDesc = (await ws.send('DOM.describeNode', { backendNodeId: ownerRes.backendNodeId }, sid1)).result.node;
  check('DOM.getFrameOwner + DOM.describeNode contentFrame', [
    ownerRes.backendNodeId > 0,
    ownerDesc.localName,
    ownerDesc.frameId,
    Boolean(ownerDesc.contentDocument && ownerDesc.contentDocument.nodeId > 0),
  ], [true, 'iframe', sfid, true]);

  // X-Frame-Options: DENY console error emitted and denied script did not execute.
  const xfoConsole = ws.events.some(e => e.sessionId === sid1 && e.method === 'Runtime.consoleAPICalled' && JSON.stringify(e.params.args).includes('X-Frame-Options'));
  check('X-Frame-Options DENY logs refusal console error', xfoConsole, true);

  // Navigate child frame directly via Page.navigate({ frameId }) + fetch its Network.getResponseBody.
  ws.events.length = 0;
  const childNav = await ws.send('Page.navigate', { frameId: sfid, url: site + '/iframe-b' }, sid1);
  const childNavEv = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Page.frameNavigated' && e.params.frame.id === sfid && e.params.frame.url.endsWith('/iframe-b'), 3000);
  const childRespEv = ws.events.find(e => e.sessionId === sid1 && e.method === 'Network.responseReceived' && e.params.frameId === sfid && e.params.response.url.endsWith('/iframe-b'));
  const childCtx2 = ws.events.find(e => e.sessionId === sid1 && e.method === 'Runtime.executionContextCreated' && e.params.context.auxData && e.params.context.auxData.frameId === sfid && e.params.context.auxData.isDefault === true);
  const bodyB = childRespEv ? (await ws.send('Network.getResponseBody', { requestId: childRespEv.params.requestId }, sid1)).result : null;
  const childRealmB = childCtx2 ? (await ws.send('Runtime.evaluate', { expression: 'window.realmVal', contextId: childCtx2.params.context.id, returnByValue: true }, sid1)).result.result.value : null;
  check('child Page.navigate + Network.getResponseBody + updated realm', [
    Boolean(childNav.result && childNav.result.loaderId),
    Boolean(childNavEv),
    Boolean(bodyB && bodyB.body.includes('FrameB-Body')),
    childRealmB,
  ], [true, true, true, 'frame-b']);

  // Detach iframe emits Page.frameDetached and invalidates DOM.getFrameOwner.
  ws.events.length = 0;
  await ws.send('Runtime.evaluate', { expression: 'document.getElementById("same").remove()' }, sid1);
  const detEv = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Page.frameDetached' && e.params.frameId === sfid, 2000);
  const deadOwner = await ws.send('DOM.getFrameOwner', { frameId: sfid }, sid1);
  check('iframe detach emits frameDetached + DOM.getFrameOwner error', [
    Boolean(detEv),
    Boolean(deadOwner.error && deadOwner.error.message.includes('Frame with the given id was not found')),
  ], [true, true]);

  // 12. CDP Fetch domain interception (fulfill, continue with overrides, fail, disable) + Popups (opener, noopener, window.close)
  await ws.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sid1);
  ws.events.length = 0;
  const mockHitsBefore = seenRequests.filter(r => r.url === '/fetch-mock').length;
  const fulfillEval = ws.send('Runtime.evaluate', { expression: 'fetch("/fetch-mock").then(r => r.json())', awaitPromise: true, returnByValue: true }, sid1);
  const paused1 = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Fetch.requestPaused' && e.params.request.url.endsWith('/fetch-mock'), 3000);
  check('Fetch.requestPaused fires for matching fetch', Boolean(paused1 && paused1.params.requestId && paused1.params.networkId), true);
  await ws.send('Fetch.fulfillRequest', {
    requestId: paused1.params.requestId,
    responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify({ mocked: true })).toString('base64'),
  }, sid1);
  const fulfillRes = await fulfillEval;
  const mockHitsAfter = seenRequests.filter(r => r.url === '/fetch-mock').length;
  check('Fetch.fulfillRequest returns synthetic body with zero upstream hits', [
    fulfillRes.result && fulfillRes.result.result && fulfillRes.result.result.value && fulfillRes.result.result.value.mocked,
    mockHitsAfter - mockHitsBefore,
  ], [true, 0]);

  ws.events.length = 0;
  const contEval = ws.send('Runtime.evaluate', { expression: 'fetch("/api/data").then(r => r.json())', awaitPromise: true, returnByValue: true }, sid1);
  const paused2 = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Fetch.requestPaused' && e.params.request.url.endsWith('/api/data'), 3000);
  await ws.send('Fetch.continueRequest', {
    requestId: paused2.params.requestId,
    headers: [{ name: 'X-Cdp-Test', value: 'from-fetch-continue' }],
  }, sid1);
  const contRes = await contEval;
  check('Fetch.continueRequest applies header override upstream', contRes.result && contRes.result.result && contRes.result.result.value && contRes.result.result.value.custom, 'from-fetch-continue');

  ws.events.length = 0;
  const failEval = ws.send('Runtime.evaluate', { expression: 'fetch("/fetch-fail").then(() => "ok", () => "aborted")', awaitPromise: true, returnByValue: true }, sid1);
  const paused3 = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Fetch.requestPaused' && e.params.request.url.endsWith('/fetch-fail'), 3000);
  await ws.send('Fetch.failRequest', { requestId: paused3.params.requestId, errorReason: 'BlockedByClient' }, sid1);
  const failRes = await failEval;
  const failNetEv = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Network.loadingFailed' && e.params.errorText === 'net::ERR_BLOCKED_BY_CLIENT', 2000);
  check('Fetch.failRequest rejects fetch + emits ERR_BLOCKED_BY_CLIENT', [
    failRes.result && failRes.result.result && failRes.result.result.value,
    Boolean(failNetEv),
  ], ['aborted', true]);

  await ws.send('Fetch.disable', {}, sid1);
  const unpausedRes = await ws.send('Runtime.evaluate', { expression: 'fetch("/api/data").then(r => r.status)', awaitPromise: true, returnByValue: true }, sid1);
  check('Fetch.disable resumes unpaused fetches', unpausedRes.result && unpausedRes.result.result && unpausedRes.result.result.value, 200);

  // CDP Popup with live opener + features + window.close()
  ws.events.length = 0;
  await ws.send('Runtime.evaluate', { expression: `window.open("${site}/page2", "PopWin", "width=640,height=480")` }, sid1);
  const winOpenEv = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Page.windowOpen', 3000);
  const popAttEv = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.openerId === targetId1, 3000);
  check('window.open emits Page.windowOpen + Target.attachedToTarget with openerId', [
    Boolean(winOpenEv && winOpenEv.params.url.endsWith('/page2') && winOpenEv.params.windowName === 'PopWin'),
    Boolean(popAttEv && popAttEv.params.targetInfo.openerId === targetId1 && popAttEv.params.targetInfo.openerFrameId === targetId1 && popAttEv.params.targetInfo.canAccessOpener === true),
  ], [true, true]);
  const popSid = popAttEv.params.sessionId;
  const popTid = popAttEv.params.targetInfo.targetId;
  await ws.send('Runtime.enable', {}, popSid);
  await ws.send('Page.enable', {}, popSid);
  await ws.send('Runtime.runIfWaitingForDebugger', {}, popSid);
  const popInfo = (await ws.send('Runtime.evaluate', { expression: 'JSON.stringify({ op: !!window.opener, h2: (document.querySelector("h2") || {}).textContent || "" })', returnByValue: true }, popSid)).result.result.value;
  check('popup inherits opener and loads target URL after runIfWaitingForDebugger', JSON.parse(popInfo), { op: true, h2: 'Second' });

  ws.events.length = 0;
  await ws.send('Runtime.evaluate', { expression: 'window.close()' }, popSid);
  const popDestroyed = await ws.waitEvent(e => e.method === 'Target.targetDestroyed' && e.params.targetId === popTid, 3000);
  check('popup window.close() destroys target', Boolean(popDestroyed), true);

  // CDP Popup with noopener
  ws.events.length = 0;
  await ws.send('Runtime.evaluate', { expression: 'window.open("about:blank", "", "noopener")' }, sid1);
  const noOpAtt = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.openerId === targetId1 && e.params.targetInfo.targetId !== popTid, 3000);
  const noOpSid = noOpAtt.params.sessionId;
  const noOpTid = noOpAtt.params.targetInfo.targetId;
  await ws.send('Runtime.enable', {}, noOpSid);
  await ws.send('Runtime.runIfWaitingForDebugger', {}, noOpSid);
  const noOpVal = (await ws.send('Runtime.evaluate', { expression: '!!window.opener', returnByValue: true }, noOpSid)).result.result.value;
  check('noopener popup has canAccessOpener=false and window.opener=null', [
    noOpAtt.params.targetInfo.canAccessOpener,
    noOpVal,
  ], [false, false]);
  await ws.send('Target.closeTarget', { targetId: noOpTid });

  // Dispose BrowserContext destroys its targets.
  ws.events.length = 0;
  await ws.send('Target.disposeBrowserContext', { browserContextId: bc2 });
  check('disposeBrowserContext emits targetDestroyed', Boolean(await ws.waitEvent(e => e.method === 'Target.targetDestroyed' && e.params.targetId === targetId2)), true);

  // Regression: Target.closeTarget must stay FIFO-ordered behind already-queued CDP commands
  // on the same target (e.g. HAR title evaluation before Target.detachedFromTarget), while still
  // aborting hung async promises without deadlocking.
  {
    const ordT = (await ws.send('Target.createTarget', { url: 'about:blank' })).result.targetId;
    const ordAtt = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.targetId === ordT, 3000);
    const ordSid = ordAtt.params.sessionId;
    await ws.send('Runtime.enable', {}, ordSid);
    await ws.send('Page.enable', {}, ordSid);
    await ws.send('Page.navigate', { url: site + '/page2' }, ordSid);
    ws.wireLog.length = 0;
    const evalP = ws.send('Runtime.evaluate', {
      expression: '(() => { let s = 0; for (let i = 0; i < 4000; i++) s += i; return document.title + ":" + s; })()',
      returnByValue: true,
    }, ordSid);
    const closeP = ws.send('Target.closeTarget', { targetId: ordT });
    const [evalRes, closeRes] = await Promise.all([evalP, closeP]);
    const idxEval = ws.wireLog.findIndex(m => m.id === evalRes.id);
    const idxDetach = ws.wireLog.findIndex(m => m.method === 'Target.detachedFromTarget' && m.params && m.params.targetId === ordT);
    const idxClose = ws.wireLog.findIndex(m => m.id === closeRes.id);
    check('Target.closeTarget delivers prior Runtime.evaluate before detachedFromTarget', [
      evalRes.result && evalRes.result.result && evalRes.result.result.value,
      closeRes.result && closeRes.result.success,
      idxEval >= 0 && idxDetach > idxEval && idxClose > idxDetach,
    ], ['Page Two:7998000', true, true]);

    // Hung awaitPromise must still abort promptly when Target.closeTarget arrives.
    const hangT = (await ws.send('Target.createTarget', { url: 'about:blank' })).result.targetId;
    const hangAtt = await ws.waitEvent(e => e.method === 'Target.attachedToTarget' && e.params.targetInfo.targetId === hangT, 3000);
    const hangSid = hangAtt.params.sessionId;
    await ws.send('Runtime.enable', {}, hangSid);
    const hangEval = ws.send('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }, hangSid);
    await sleep(30);
    const tHang0 = Date.now();
    const hangClose = await ws.send('Target.closeTarget', { targetId: hangT });
    const hangEvalRes = await hangEval;
    const hangMs = Date.now() - tHang0;
    check('Target.closeTarget aborts hung awaitPromise without deadlocking', [
      hangClose.result && hangClose.result.success,
      Boolean(hangEvalRes.error),
      hangMs < 2000,
    ], [true, true, true]);
  }

  // Wave 2 CDP interactions: :hover, scrollIntoViewIfNeeded, file chooser + DOM.setFileInputFiles, drag & drop
  {
    const w2Html = `<!doctype html><html><body style="margin:0">
      <button id="hov" style="position:absolute;left:10px;top:10px;width:80px;height:30px">Hover</button>
      <input id="fi" type="file" style="position:absolute;left:10px;top:50px;width:120px;height:30px">
      <div id="sc" style="position:absolute;left:10px;top:100px;width:100px;height:80px;overflow:auto">
        <div style="height:400px"></div>
        <div id="deep" style="height:30px">Deep</div>
      </div>
    </body></html>`;
    await ws.send('Page.setDocumentContent', { frameId: targetId1, html: w2Html }, sid1);
    await ws.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 30, y: 20 }, sid1);
    const hovMatch = (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("hov").matches(":hover")', returnByValue: true }, sid1)).result.result.value;
    check('Wave 2 mouseMoved updates :hover pseudo-class', hovMatch, true);

    const deepObj = (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("deep")' }, sid1)).result.result.objectId;
    await ws.send('DOM.scrollIntoViewIfNeeded', { objectId: deepObj }, sid1);
    const scTop = (await ws.send('Runtime.evaluate', { expression: 'document.getElementById("sc").scrollTop', returnByValue: true }, sid1)).result.result.value;
    check('Wave 2 DOM.scrollIntoViewIfNeeded scrolls overflow container', scTop > 0, true);

    const sampleUpload = dir + '/wave2-upload.txt';
    fs.writeFileSync(sampleUpload, 'hello-wave2');
    await ws.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid1);
    ws.events.length = 0;
    await ws.send('Runtime.evaluate', { expression: 'document.getElementById("fi").click()', userGesture: true }, sid1);
    const fcEv = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Page.fileChooserOpened', 3000);
    check('Wave 2 Page.fileChooserOpened emits backendNodeId + mode', [
      Boolean(fcEv && fcEv.params.frameId === targetId1 && fcEv.params.mode === 'selectSingle' && fcEv.params.backendNodeId > 0),
    ], [true]);
    await ws.send('DOM.setFileInputFiles', { backendNodeId: fcEv.params.backendNodeId, files: [sampleUpload] }, sid1);
    const upInfo = (await ws.send('Runtime.evaluate', {
      expression: '(async () => { const f = document.getElementById("fi").files[0]; return f ? [f.name, await f.text()] : null; })()',
      awaitPromise: true, returnByValue: true,
    }, sid1)).result.result.value;
    check('Wave 2 DOM.setFileInputFiles attaches readable File', upInfo, ['wave2-upload.txt', 'hello-wave2']);

    // Wave 3: Wire statusText, duplicate headers, ExtraInfo + redacted headersText, exact body size, and XHR resourceType.
    ws.events.length = 0;
    await ws.send('Runtime.evaluate', {
      expression: `new Promise(resolve => { const x = new XMLHttpRequest(); x.open('GET', '${site}/wave3-net'); x.onload = () => resolve([x.status, x.statusText, x.responseText]); x.send(); })`,
      awaitPromise: true, returnByValue: true,
    }, sid1);
    const w3Req = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Network.requestWillBeSent' && e.params.request.url.endsWith('/wave3-net'), 3000);
    const w3Resp = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Network.responseReceived' && e.params.requestId === w3Req.params.requestId, 3000);
    const w3Ei = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Network.responseReceivedExtraInfo' && e.params.requestId === w3Req.params.requestId, 3000);
    const w3Fin = await ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Network.loadingFinished' && e.params.requestId === w3Req.params.requestId, 3000);
    const w3BodySize = w3Fin.params.encodedDataLength - (w3Ei.params.headersText || '').length;
    check('Wave 3 XHR type, wire statusText, duplicate headers, exact size & zero Set-Cookie leak', [
      w3Req.params.type,
      w3Resp.params.response.statusText,
      w3Resp.params.response.headers['X-Dup'],
      w3Ei.params.headers['X-Dup'],
      w3BodySize,
      JSON.stringify([w3Resp, w3Ei]).includes('super_secret_cookie_val'),
    ], ['XHR', 'cool!', 'v1, v2', 'v1\nv2', 6, false]);
  }

  // Wave 5A: Emulation.setEmulatedMedia (CSS + matchMedia + reload persistence), Browser.grantPermissions
  // (explicit grant + unlisted denied + onchange + reset + isolated clipboard), Emulation.setGeolocationOverride,
  // and idle CDP background timer firing Runtime.exceptionThrown + Runtime.consoleAPICalled (objectId + epoch ts).
  {
    await ws.send('Emulation.setEmulatedMedia', {
      media: 'print',
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    }, sid1);
    const medRes = await ws.send('Runtime.evaluate', {
      expression: 'JSON.stringify([matchMedia("print").matches, matchMedia("(prefers-color-scheme: dark)").matches])',
      returnByValue: true,
    }, sid1);
    check('Wave 5A Emulation.setEmulatedMedia matchMedia', medRes.result && medRes.result.result && medRes.result.result.value, '[true,true]');

    await ws.send('Browser.grantPermissions', { browserContextId: bc1, permissions: ['geolocation', 'clipboardReadWrite'] });
    await ws.send('Emulation.setGeolocationOverride', { latitude: 37.77, longitude: -122.42, accuracy: 5 }, sid1);
    const permRes = await ws.send('Runtime.evaluate', {
      expression: `(async () => {
        const g = await navigator.permissions.query({ name: 'geolocation' });
        const n = await navigator.permissions.query({ name: 'notifications' });
        await navigator.clipboard.writeText('isolated-ok');
        const clip = await navigator.clipboard.readText();
        const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(p => res([p.coords.latitude, p.coords.longitude]), rej));
        return JSON.stringify([g.state, n.state, clip, pos[0], pos[1]]);
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sid1);
    check('Wave 5A permissions + isolated clipboard + geolocation', permRes.result && permRes.result.result && permRes.result.result.value, '["granted","denied","isolated-ok",37.77,-122.42]');
    await ws.send('Browser.resetPermissions', { browserContextId: bc1 });
    const rstPerm = await ws.send('Runtime.evaluate', {
      expression: 'navigator.permissions.query({ name: "geolocation" }).then(r => r.state)',
      awaitPromise: true,
      returnByValue: true,
    }, sid1);
    check('Wave 5A Browser.resetPermissions restores prompt', rstPerm.result && rstPerm.result.result && rstPerm.result.result.value, 'prompt');

    const excWait = ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Runtime.exceptionThrown' && e.params && e.params.exceptionDetails && e.params.exceptionDetails.exception && String(e.params.exceptionDetails.exception.description || '').includes('idle-boom'), 3000);
    const conWait = ws.waitEvent(e => e.sessionId === sid1 && e.method === 'Runtime.consoleAPICalled' && e.params && e.params.type === 'dir', 3000);
    await ws.send('Runtime.evaluate', {
      expression: 'console.dir({ a: 1 }); setTimeout(() => { const e = new Error("idle-boom"); e.name = "CustomErr"; throw e; }, 5);',
    }, sid1);
    const [excEv, conEv] = await Promise.all([excWait, conWait]);
    check('Wave 5A idle setTimeout emits Runtime.exceptionThrown with CustomErr', [
      Boolean(excEv),
      Boolean(excEv && excEv.params.exceptionDetails.exception.preview && excEv.params.exceptionDetails.exception.preview.properties.some(p => p.name === 'name' && p.value === 'CustomErr')),
      Boolean(conEv && conEv.params.timestamp > 1_600_000_000_000 && conEv.params.args[0] && conEv.params.args[0].objectId),
    ], [true, true, true]);
  }

  // Target.closeTarget & Browser.close keep daemon healthy.
  check('Target.closeTarget', (await ws.send('Target.closeTarget', { targetId: targetId1 })).result.success, true);

  // Target.attachToBrowserTarget creates an independent browser CDP session (`bs<N>`).
  {
    const attB = await ws.send('Target.attachToBrowserTarget');
    const bsid = attB.result && attB.result.sessionId;
    check('Target.attachToBrowserTarget returns bs sessionId', Boolean(bsid && bsid.startsWith('bs')), true);
    const bVer = await ws.send('Browser.getVersion', {}, bsid);
    check('browser session handles Browser.getVersion', bVer.result && bVer.result.product, 'Marrow/0.1');
    await ws.send('Target.setDiscoverTargets', { discover: true }, bsid);
    const bt = (await ws.send('Target.createTarget', { url: 'about:blank' }, bsid)).result.targetId;
    const bsEv = await ws.waitEvent(e => e.sessionId === bsid && e.method === 'Target.targetCreated' && e.params.targetInfo.targetId === bt, 3000);
    check('browser session receives Target.targetCreated', Boolean(bsEv), true);
    await ws.send('Target.closeTarget', { targetId: bt }, bsid);
    await ws.send('Target.detachFromTarget', { sessionId: bsid });
  }

  check('Browser.close succeeds', (await ws.send('Browser.close')).result, {});
  for (let i = 0; i < 40 && !ws.closed; i++) await sleep(20);
  check('Browser.close closes WS cleanly', Boolean(ws.closed), true);
  check('daemon stays healthy after CDP client closes', cli('stats').code, 0);

  check('clean daemon stop', await stopDaemon(), 0);

  // Chromium-compatible launch: --remote-debugging-pipe (stdio fds 3/4), --remote-debugging-port=0,
  // DevToolsActivePort, ProcessSingleton lock, and `marrow` CLI execv forwarding.
  {
    const udd = dir + '/compat-udd';
    fs.mkdirSync(udd, { recursive: true });
    const compatEnv = { PATH: process.env.PATH, HOME: udd, LANG: 'C.UTF-8', TZ: 'UTC' };
    try {
      // Spawn via `marrow` (tests CLI -> marrowd execv forwarding preserving fds 3 & 4!).
      const proc = spawn(root + '/build/marrow', [
        '--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-pipe',
        '--remote-debugging-port=0', `--user-data-dir=${udd}`, 'about:blank',
      ], { env: compatEnv, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
      let stderrText = '';
      proc.stderr.on('data', d => { stderrText += d.toString('utf8'); });
      const pipeIn = proc.stdio[3];
      const pipeOut = proc.stdio[4];
      let pBuf = Buffer.alloc(0);
      const pMsgs = [];
      const pWaiters = [];
      pipeOut.on('data', chunk => {
        pBuf = Buffer.concat([pBuf, chunk]);
        let idx;
        while ((idx = pBuf.indexOf(0)) !== -1) {
          const msg = JSON.parse(pBuf.subarray(0, idx).toString('utf8'));
          pBuf = pBuf.subarray(idx + 1);
          pMsgs.push(msg);
          for (let wi = pWaiters.length - 1; wi >= 0; wi--) {
            if (pWaiters[wi].pred(msg)) {
              const w = pWaiters.splice(wi, 1)[0];
              clearTimeout(w.t);
              w.resolve(msg);
            }
          }
        }
      });
      const pipeWait = (pred, ms = 5000) => {
        const hit = pMsgs.find(pred);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve, reject) => {
          const w = { pred, resolve, t: setTimeout(() => reject(new Error('pipe timeout')), ms) };
          pWaiters.push(w);
        });
      };
      let pidSeq = 1;
      const pipeSend = (method, params = {}, sessionId) => {
        const id = pidSeq++;
        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        pipeIn.write(JSON.stringify(payload) + '\0');
        return pipeWait(m => m.id === id);
      };

      const v1 = await pipeSend('Browser.getVersion');
      check('compat pipe Browser.getVersion reports Headless + major >= 100', [
        Boolean(v1.result && v1.result.userAgent && v1.result.userAgent.includes('Headless')),
        Number((v1.result.product.split('/')[1] || '0').split('.')[0]) >= 100,
      ], [true, true]);

      // Persistent context created initial about:blank target p1 and wrote DevToolsActivePort.
      const tgs = await pipeSend('Target.getTargets');
      check('compat launch without --no-startup-window has initial about:blank target', tgs.result.targetInfos.some(t => t.url === 'about:blank'), true);

      // Wave 4 CDP gate: Page.navigatedWithinDocument, Browser.setDownloadBehavior + downloadWillBegin/Progress + isDownload, Security.setIgnoreCertificateErrors.
      const firstTid = tgs.result.targetInfos.find(t => t.type === 'page').targetId;
      const att = await pipeSend('Target.attachToTarget', { targetId: firstTid, flatten: true });
      const w4Sid = att.result.sessionId;
      await pipeSend('Page.enable', {}, w4Sid);
      await pipeSend('Network.enable', {}, w4Sid);
      const dlDir = dir + '/w4-dl/nested';
      await pipeSend('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dlDir, eventsEnabled: true });
      await pipeSend('Page.navigate', { url: site + '/page2' }, w4Sid);
      await pipeWait(m => m.sessionId === w4Sid && m.method === 'Page.loadEventFired');
      const hNav = await pipeSend('Page.navigate', { url: site + '/page2#sec1' }, w4Sid);
      const nwdEv = await pipeWait(m => m.sessionId === w4Sid && m.method === 'Page.navigatedWithinDocument');
      check('Wave 4 Page.navigatedWithinDocument on hash nav', [
        Boolean(hNav.result && hNav.result.frameId && !hNav.result.loaderId),
        nwdEv.params && nwdEv.params.url === site + '/page2#sec1',
      ], [true, true]);

      const dlNav = await pipeSend('Page.navigate', { url: site + '/dl-test' }, w4Sid);
      const dlBegin = await pipeWait(m => m.method === 'Browser.downloadWillBegin');
      const dlProg = await pipeWait(m => m.method === 'Browser.downloadProgress' && m.params && m.params.guid === dlBegin.params.guid && m.params.state === 'completed');
      const dlSaved = dlDir + '/' + dlBegin.params.guid;
      check('Wave 4 downloadWillBegin + downloadProgress + isDownload + 0600 file in nested dir', [
        Boolean(dlNav.result && dlNav.result.isDownload === true && dlNav.result.errorText === 'net::ERR_ABORTED'),
        dlBegin.params.suggestedFilename === 'wave4.txt',
        dlProg.params.receivedBytes === 20 && dlProg.params.state === 'completed',
        fs.existsSync(dlSaved) && fs.readFileSync(dlSaved, 'utf8') === 'wave4-download-bytes',
        (fs.statSync(dlSaved).mode & 0o777) === 0o600,
      ], [true, true, true, true, true]);

      // Security.setIgnoreCertificateErrors accepts toggle cleanly without weakening default global TLS.
      const secOn = await pipeSend('Security.setIgnoreCertificateErrors', { ignore: true }, w4Sid);
      const secOff = await pipeSend('Security.setIgnoreCertificateErrors', { ignore: false }, w4Sid);
      check('Wave 4 Security.setIgnoreCertificateErrors toggles cleanly', [!secOn.error, !secOff.error], [true, true]);

      // Wave 6A: JPEG + WebP + omitBackground screenshot encoding.
      const w6Ct = await pipeSend('Target.createTarget', { url: 'about:blank' });
      const w6Tid = w6Ct.result.targetId;
      const w6At = await pipeSend('Target.attachToTarget', { targetId: w6Tid, flatten: true });
      const w6Sid = w6At.result.sessionId;
      await pipeSend('Page.enable', {}, w6Sid);
      await pipeSend('Runtime.enable', {}, w6Sid);
      await pipeSend('Network.enable', {}, w6Sid);
      await pipeSend('Page.setDocumentContent', { frameId: w6Tid, html: '<style>body{background:rgb(255,0,0);margin:0;width:120px;height:80px}</style><div id=x>hi</div>' }, w6Sid);
      const jpgShot = await pipeSend('Page.captureScreenshot', { format: 'jpeg', quality: 80 }, w6Sid);
      const webpShot = await pipeSend('Page.captureScreenshot', { format: 'webp' }, w6Sid);
      await pipeSend('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, w6Sid);
      const alphaShot = await pipeSend('Page.captureScreenshot', { format: 'png' }, w6Sid);
      await pipeSend('Emulation.setDefaultBackgroundColorOverride', {}, w6Sid);
      const jpgBuf = Buffer.from(jpgShot.result.data || '', 'base64');
      const webpBuf = Buffer.from(webpShot.result.data || '', 'base64');
      const pngBuf = Buffer.from(alphaShot.result.data || '', 'base64');
      check('Wave 6A JPEG/WebP/omitBackground captureScreenshot headers', [
        jpgBuf.length > 100 && jpgBuf[0] === 0xff && jpgBuf[1] === 0xd8 && jpgBuf[jpgBuf.length - 2] === 0xff && jpgBuf[jpgBuf.length - 1] === 0xd9,
        webpBuf.length > 20 && webpBuf.slice(0, 4).toString('ascii') === 'RIFF' && webpBuf.slice(8, 12).toString('ascii') === 'WEBP',
        pngBuf.length > 50 && pngBuf.slice(0, 4).toString('hex') === '89504e47',
      ], [true, true, true]);

      // Wave 6B: Dedicated Web Worker CDP session + evaluate + offline propagation + detach.
      const w6wSpawn = pipeSend('Runtime.evaluate', {
        expression: `window.__w6 = new Worker(URL.createObjectURL(new Blob(['self.val = 41;'], { type: 'application/javascript' }))); 'ok'`,
        returnByValue: true,
      }, w6Sid);
      const w6Attach = await pipeWait(m => m.method === 'Target.attachedToTarget' && m.params && m.params.targetInfo && m.params.targetInfo.type === 'worker');
      await w6wSpawn;
      const w6WSid = w6Attach.params.sessionId;
      await pipeSend('Runtime.enable', {}, w6WSid);
      await pipeWait(m => m.method === 'Inspector.workerScriptLoaded' && m.sessionId === w6WSid);
      const w6Eval = await pipeSend('Runtime.evaluate', { expression: 'self.val + 1', returnByValue: true }, w6WSid);
      await pipeSend('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, w6Sid);
      const w6Off = await pipeSend('Runtime.evaluate', { expression: 'navigator.onLine', returnByValue: true }, w6WSid);
      await pipeSend('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, w6Sid);
      const w6Term = pipeSend('Runtime.evaluate', { expression: 'window.__w6.terminate()', returnByValue: true }, w6Sid);
      const w6Detach = await pipeWait(m => m.method === 'Target.detachedFromTarget' && m.params && m.params.sessionId === w6WSid);
      await w6Term;
      check('Wave 6B dedicated Web Worker attach/eval/offline/detach', [
        w6Eval.result && w6Eval.result.result && w6Eval.result.result.value === 42,
        w6Off.result && w6Off.result.result && w6Off.result.result.value === false,
        Boolean(w6Detach && w6Detach.params.sessionId === w6WSid),
      ], [true, true, true]);

      // Wave 6C: Cooperative async prompt/confirm + beforeunload Page.close dismiss/accept.
      const dlgEval = pipeSend('Runtime.evaluate', { expression: `prompt('who?', 'bot')`, returnByValue: true }, w6Sid);
      const dlgOpen = await pipeWait(m => m.method === 'Page.javascriptDialogOpening' && m.sessionId === w6Sid);
      await pipeSend('Page.handleJavaScriptDialog', { accept: true, promptText: 'marrow' }, w6Sid);
      const dlgRes = await dlgEval;
      await pipeSend('Runtime.evaluate', { expression: `window.onbeforeunload = () => 'leave?';`, userGesture: true }, w6Sid);
      const buClose1 = pipeSend('Page.close', {}, w6Sid);
      const buOpen1 = await pipeWait(m => m.method === 'Page.javascriptDialogOpening' && m.params && m.params.type === 'beforeunload');
      await buClose1;
      await pipeSend('Page.handleJavaScriptDialog', { accept: false }, w6Sid);
      const stillAlive = await pipeSend('Runtime.evaluate', { expression: '1 + 2', returnByValue: true }, w6Sid);
      check('Wave 6C cooperative prompt and beforeunload dismiss keeps tab alive', [
        dlgOpen.params.type === 'prompt' && dlgOpen.params.message === 'who?' && dlgOpen.params.defaultPrompt === 'bot',
        dlgRes.result && dlgRes.result.result && dlgRes.result.result.value === 'marrow',
        buOpen1.params.type === 'beforeunload',
        stillAlive.result && stillAlive.result.result && stillAlive.result.result.value === 3,
      ], [true, true, true, true]);

      // Wave 6D: Isolated world separation + pristine Array/JSON/Node/MutationObserver when main world mutates them.
      await pipeSend('Runtime.evaluate', { expression: `window.onbeforeunload = null; delete window.Array; delete window.Node; JSON.stringify = () => 'broken'; window.sharedLeak = 99;` }, w6Sid);
      const iso1 = await pipeSend('Page.createIsolatedWorld', { frameId: w6Tid, worldName: 'pw_iso' }, w6Sid);
      const iso2 = await pipeSend('Page.createIsolatedWorld', { frameId: w6Tid, worldName: 'pw_iso' }, w6Sid);
      const cid1 = iso1.result.executionContextId;
      const cid2 = iso2.result.executionContextId;
      await pipeSend('Runtime.evaluate', { contextId: cid1, expression: 'window.isoOnly = 777;' }, w6Sid);
      const isoCheck1 = await pipeSend('Runtime.evaluate', {
        contextId: cid1,
        expression: `JSON.stringify([Array.isArray([]), typeof Node === 'function', typeof MutationObserver === 'function', typeof window.sharedLeak === 'undefined', window.isoOnly])`,
        returnByValue: true,
      }, w6Sid);
      const isoCheck2 = await pipeSend('Runtime.evaluate', {
        contextId: cid2,
        expression: `typeof window.isoOnly`,
        returnByValue: true,
      }, w6Sid);
      await pipeSend('Target.closeTarget', { targetId: w6Tid });
      check('Wave 6D isolated worlds have distinct globals and pristine intrinsics', [
        cid1 !== cid2,
        isoCheck1.result && isoCheck1.result.result && isoCheck1.result.result.value === '[true,true,true,true,777]',
        isoCheck2.result && isoCheck2.result.result && isoCheck2.result.result.value === 'undefined',
      ], [true, true, true]);

      // Wave 7A/C/D: Browser.setDockTile, child-frame document.open/write/close lifecycle, and XPath 1.0.
      const dockRes = await pipeSend('Browser.setDockTile', { image: '' });
      const w7Ct = await pipeSend('Target.createTarget', { url: 'about:blank' });
      const w7Tid = w7Ct.result.targetId;
      const w7At = await pipeSend('Target.attachToTarget', { targetId: w7Tid, flatten: true });
      const w7Sid = w7At.result.sessionId;
      await pipeSend('Page.enable', {}, w7Sid);
      await pipeSend('Runtime.enable', {}, w7Sid);
      await pipeSend('Page.setLifecycleEventsEnabled', { enabled: true }, w7Sid);
      await pipeSend('Page.setDocumentContent', {
        frameId: w7Tid,
        html: `<div class="a"><label>L<input id="in1" value="ok"/></label><span class="find-me">S</span></div><iframe id="f1" src="about:blank"></iframe>`,
      }, w7Sid);
      const xpRes = await pipeSend('Runtime.evaluate', {
        expression: `(() => {
          const r1 = document.evaluate('//label/..//input', document, null, 9, null).singleNodeValue;
          const r2 = document.evaluate('(//span | //input)', document, null, 7, null);
          const lbl = document.querySelector('label');
          const r3 = document.evaluate('./*[@id="in1"]', lbl, null, 9, null).singleNodeValue;
          let threw = false;
          try { document.evaluate('///[[[bad', document, null, 0, null); } catch (e) { threw = e.name === 'SyntaxError'; }
          return JSON.stringify([r1 && r1.id, r2.snapshotLength, r3 && r3.id, threw]);
        })()`,
        returnByValue: true,
      }, w7Sid);
      const fTree = await pipeSend('Page.getFrameTree', {}, w7Sid);
      const cfId = fTree.result && fTree.result.frameTree && fTree.result.frameTree.childFrames && fTree.result.frameTree.childFrames[0] && fTree.result.frameTree.childFrames[0].frame.id;
      const cfIso = await pipeSend('Page.createIsolatedWorld', { frameId: cfId, worldName: 'w7_cf' }, w7Sid);
      const cfCid = cfIso.result.executionContextId;
      const cfSet = pipeSend('Runtime.evaluate', {
        contextId: cfCid,
        expression: `document.open(); document.write('<b id="inner">loaded</b>'); document.close();`,
      }, w7Sid);
      const cfLoad = await pipeWait(m => m.method === 'Page.lifecycleEvent' && m.params && m.params.frameId === cfId && m.params.name === 'load');
      await cfSet;
      const cfRead = await pipeSend('Runtime.evaluate', {
        contextId: cfCid,
        expression: `document.getElementById('inner') && document.getElementById('inner').textContent`,
        returnByValue: true,
      }, w7Sid);
      await pipeSend('Target.closeTarget', { targetId: w7Tid });
      check('Wave 7 Browser.setDockTile, XPath 1.0, and child-frame document.close lifecycle', [
        !dockRes.error,
        xpRes.result && xpRes.result.result && xpRes.result.result.value === '["in1",2,"in1",true]',
        Boolean(cfLoad && cfLoad.params.name === 'load'),
        cfRead.result && cfRead.result.result && cfRead.result.result.value === 'loaded',
      ], [true, true, true, true]);

      // Wave 8: Event.prototype.timeStamp override, SVG hit-test, isolated innerWidth, deep ref chain error, execCommand, <a href="#"> same-doc nav
      const w8Target = await pipeSend('Target.createTarget', { url: 'about:blank' });
      const w8Tid = w8Target.result.targetId;
      const w8Att = await pipeSend('Target.attachToTarget', { targetId: w8Tid, flatten: true });
      const w8Sid = w8Att.result.sessionId;
      await pipeSend('Page.enable', {}, w8Sid);
      await pipeSend('Runtime.enable', {}, w8Sid);
      await pipeSend('Page.setDocumentContent', {
        frameId: w8Tid,
        html: `<!doctype html><body><svg width="100" height="100"><circle id="c1" cx="50" cy="50" r="30"/></svg><a id="hashA" href="#" onclick="window.__hc=(window.__hc||0)+1">H</a><div id="ce" contenteditable>123</div></body>`,
      }, w8Sid);
      const w8Core = await pipeSend('Runtime.evaluate', {
        expression: `(() => {
          Object.defineProperty(Event.prototype, 'timeStamp', { get() { return 4242; }, configurable: true });
          const tsOk = new MessageEvent('message').timeStamp === 4242;
          const r = document.getElementById('c1').getBoundingClientRect();
          const svgOk = r.width >= 59 && r.height >= 59;
          document.getElementById('hashA').click();
          const hashOk = window.__hc === 1 && location.href.endsWith('#');
          document.getElementById('ce').focus();
          const saOk = document.execCommand('selectAll');
          const cpOk = document.execCommand('copy');
          Object.defineProperty(window, 'innerWidth', { value: 0, configurable: true });
          return JSON.stringify([tsOk, svgOk, hashOk, saOk, cpOk]);
        })()`,
        returnByValue: true,
        userGesture: true,
      }, w8Sid);
      const w8Iso = await pipeSend('Page.createIsolatedWorld', { frameId: w8Tid, worldName: 'w8_iso' }, w8Sid);
      const w8IsoW = await pipeSend('Runtime.evaluate', {
        contextId: w8Iso.result.executionContextId,
        expression: 'window.innerWidth > 0',
        returnByValue: true,
      }, w8Sid);
      const w8Deep = await pipeSend('Runtime.evaluate', {
        expression: `(() => { let n = {}; for (let i = 0; i < 300; i++) n = { c: n }; return n; })()`,
        returnByValue: true,
      }, w8Sid);
      await pipeSend('Target.closeTarget', { targetId: w8Tid });
      check('Wave 8 Event.timeStamp, SVG bbox, hash nav, execCommand, iso innerWidth, deep ref error', [
        w8Core.result && w8Core.result.result && w8Core.result.result.value === '[true,true,true,true,true]',
        w8IsoW.result && w8IsoW.result.result && w8IsoW.result.result.value === true,
        Boolean(w8Deep.error && String(w8Deep.error.message || '').includes('Object reference chain is too long')),
      ], [true, true, true]);

      // Wave 9 regression checks: touch, tracing, CSS/JS coverage, :nth-child(of), :dir(rtl),
      // pseudo-element computed style + margin shorthand, typedarray/sparse-array preview, byValue without toJSON.
      const w9T = await pipeSend('Target.createTarget', { url: 'about:blank' });
      const w9Tid = w9T.result.targetId;
      const w9Att = await pipeSend('Target.attachToTarget', { targetId: w9Tid, flatten: true });
      const w9Sid = w9Att.result.sessionId;
      await pipeSend('Page.enable', {}, w9Sid);
      await pipeSend('Runtime.enable', {}, w9Sid);
      await pipeSend('CSS.enable', {}, w9Sid);
      await pipeSend('Debugger.enable', {}, w9Sid);
      await pipeSend('Profiler.enable', {}, w9Sid);
      await pipeSend('Profiler.startPreciseCoverage', { callCount: true, detailed: true }, w9Sid);
      await pipeSend('CSS.startRuleUsageTracking', {}, w9Sid);
      const w9Core = await pipeSend('Runtime.evaluate', {
        expression: `(() => {
          document.open();
          document.write('<style>body{margin:10px} .a::before{content:"hi"} div:dir(rtl){color:red}</style><div dir="rtl" id="Box"><span class="a">1</span><span class="b">2</span><span class="a">3</span></div><script>function w9fn(){return 42;} w9fn();</script>');
          document.close();
          const m = getComputedStyle(document.body).margin === '10px';
          const bef = getComputedStyle(document.querySelector('.a'), '::before').content === '"hi"';
          const nth = document.querySelectorAll('span:nth-child(2 of .a)').length === 1;
          const dirOk = document.querySelectorAll('div:dir(rtl)').length === 1 && document.querySelectorAll('div:dir(ltr)').length === 0;
          const qId = document.querySelector('#box') !== null;
          window.__w9t = 0;
          document.body.addEventListener('touchstart', e => { if (e.touches.length === 1) window.__w9t++; });
          return JSON.stringify([m, bef, nth, dirOk, qId]);
        })()`,
        returnByValue: true,
      }, w9Sid);
      await pipeSend('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 10, y: 10, id: 1 }] }, w9Sid);
      await pipeSend('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, w9Sid);
      const w9Touch = await pipeSend('Runtime.evaluate', {
        expression: `(() => { const orig = Array.prototype.toJSON; Array.prototype.toJSON = () => 'bad'; try { return [window.__w9t, 2]; } finally { if (orig === undefined) delete Array.prototype.toJSON; else Array.prototype.toJSON = orig; } })()`,
        returnByValue: true,
      }, w9Sid);
      const w9Ta = await pipeSend('Runtime.evaluate', { expression: 'new Int32Array(2)', returnByValue: false }, w9Sid);
      const w9Sparse = await pipeSend('Runtime.evaluate', { expression: '(() => { const a = []; a[2] = 7; return a; })()', returnByValue: false }, w9Sid);
      const w9SparseProps = await pipeSend('Runtime.getProperties', { objectId: w9Sparse.result.result.objectId, ownProperties: true }, w9Sid);
      const w9PropNames = (w9SparseProps.result && w9SparseProps.result.result || []).map(p => p.name);
      const w9JsCov = await pipeSend('Profiler.takePreciseCoverage', {}, w9Sid);
      const w9CssCov = await pipeSend('CSS.stopRuleUsageTracking', {}, w9Sid);
      await pipeSend('Profiler.stopPreciseCoverage', {}, w9Sid);
      await pipeSend('Debugger.disable', {}, w9Sid);
      await pipeSend('CSS.disable', {}, w9Sid);
      await pipeSend('Tracing.start', { transferMode: 'ReturnAsStream', categories: '-*,devtools.timeline' });
      const w9TraceEnd = await pipeSend('Tracing.end', {});
      await pipeSend('Target.closeTarget', { targetId: w9Tid });
      const w9HasFn = Boolean(w9JsCov.result && Array.isArray(w9JsCov.result.result) && w9JsCov.result.result.some(s => (s.functions || []).some(f => f.functionName === 'w9fn' && f.ranges[0].count >= 1)));
      const w9HasCss = Boolean(w9CssCov.result && Array.isArray(w9CssCov.result.ruleUsage) && w9CssCov.result.ruleUsage.some(r => r.used));
      check('Wave 9 touch, tracing, CSS/JS coverage, :nth-child(of), :dir(rtl), quirks id, preview, toJSON', [
        w9Core.result && w9Core.result.result && w9Core.result.result.value === '[true,true,true,true,true]',
        JSON.stringify(w9Touch.result && w9Touch.result.result && w9Touch.result.result.value) === '[1,2]',
        w9Ta.result && w9Ta.result.result && w9Ta.result.result.description === 'Int32Array(2)',
        w9PropNames.includes('2') && !w9PropNames.includes('0') && !w9PropNames.includes('1'),
        w9HasFn,
        w9HasCss,
        Boolean(w9TraceEnd.result),
      ], [true, true, true, true, true, true, true]);

      // Wave 10 regression checks: Service Worker register/claim/fetch/cross-tab unregister,
      // HeapProfiler.collectGarbage + O_SPREAD WeakRef GC, dynamic import() + <link> stylesheet on idle tab,
      // CSS transform quads, CSS anchor positioning, flex innerText, pushState history nav, screencast, O(N) RegExp split.
      const w10AutoResume = msg => {
        if (msg.method === 'Target.attachedToTarget' && msg.params && msg.params.targetInfo && msg.params.targetInfo.type === 'service_worker') {
          pipeIn.write(JSON.stringify({ id: pidSeq++, method: 'Runtime.runIfWaitingForDebugger', params: {}, sessionId: msg.params.sessionId }) + '\0');
        }
      };
      const origPush = pMsgs.push.bind(pMsgs);
      pMsgs.push = (...items) => { for (const it of items) w10AutoResume(it); return origPush(...items); };
      await pipeSend('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      const w10Ctx = await pipeSend('Target.createBrowserContext', {});
      const w10Cid = w10Ctx.result.browserContextId;
      const w10T1 = await pipeSend('Target.createTarget', { url: 'about:blank', browserContextId: w10Cid });
      const w10Tid1 = w10T1.result.targetId;
      const w10Att1 = await pipeSend('Target.attachToTarget', { targetId: w10Tid1, flatten: true });
      const w10Sid1 = w10Att1.result.sessionId;
      await pipeSend('Page.enable', {}, w10Sid1);
      await pipeSend('Runtime.enable', {}, w10Sid1);
      await pipeSend('DOM.enable', {}, w10Sid1);
      await pipeSend('Page.navigate', { url: site + '/w10-sw-page.html' }, w10Sid1);
      await sleep(120);
      const w10Sw = await pipeSend('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const ctrlP = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', () => r(true), { once: true }));
          await navigator.serviceWorker.register('/w10-sw.js');
          await ctrlP;
          const txt = await (await fetch('/w10-intercepted')).text();
          const regs = await navigator.serviceWorker.getRegistrations();
          return JSON.stringify([txt, regs.length >= 1, typeof navigator.platform === 'string' && navigator.platform.length > 0]);
        })()`,
      }, w10Sid1);
      // Cross-tab sibling sees registration via getRegistrations() and unregisters it cleanly.
      const w10T2 = await pipeSend('Target.createTarget', { url: 'about:blank', browserContextId: w10Cid });
      const w10Tid2 = w10T2.result.targetId;
      const w10Att2 = await pipeSend('Target.attachToTarget', { targetId: w10Tid2, flatten: true });
      const w10Sid2 = w10Att2.result.sessionId;
      await pipeSend('Page.enable', {}, w10Sid2);
      await pipeSend('Runtime.enable', {}, w10Sid2);
      await pipeSend('Page.navigate', { url: site + '/w10-sw-page.html' }, w10Sid2);
      await sleep(120);
      const w10Unreg = await pipeSend('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const regs = await navigator.serviceWorker.getRegistrations();
          let ok = false;
          for (const r of regs) ok = (await r.unregister()) || ok;
          return JSON.stringify([regs.length >= 1, ok]);
        })()`,
      }, w10Sid2);
      await sleep(80);
      const w10AfterUnreg = await pipeSend('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => (await navigator.serviceWorker.getRegistrations()).length)()`,
      }, w10Sid1);
      // Dynamic <link> CSS + dynamic import() + WeakRef GC + flex innerText + pushState + O(N) RegExp split + screencast.
      const w10Dyn = await pipeSend('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const l = document.createElement('link');
          l.rel = 'stylesheet';
          l.href = '/w10-dyn.css';
          const cssLoaded = new Promise(r => { l.onload = () => r(true); setTimeout(() => r(false), 3000); });
          document.head.appendChild(l);
          const p = document.createElement('div');
          p.id = 'dyn-probe';
          p.innerHTML = '<div style="display:flex"><span>A</span><span>B</span></div>';
          document.body.appendChild(p);
          const [cssOk, mod] = await Promise.all([cssLoaded, import('/w10-dyn.mjs')]);
          const col = getComputedStyle(p).color;
          const flexTxt = p.firstElementChild.innerText.replace(/\\s+/g, '');
          const wr = (() => { let o = { k: 1 }; const s = new Set([o]); const a = [...s]; const ref = new WeakRef(o); o = null; return ref; })();
          window.__w10Wr = wr;
          history.pushState({ step: 1 }, '', '/w10-pushed');
          const spLen = 'a'.repeat(4000).split(/a/).length;
          return JSON.stringify([cssOk, col === 'rgb(1, 2, 3)', mod.val === 77, flexTxt === 'AB', location.pathname === '/w10-pushed', spLen === 4001]);
        })()`,
      }, w10Sid1);
      await pipeSend('HeapProfiler.collectGarbage', {}, w10Sid1);
      const w10Gc = await pipeSend('Runtime.evaluate', {
        expression: 'window.__w10Wr.deref() === undefined',
        returnByValue: true,
      }, w10Sid1);
      const w10Hist = await pipeSend('Page.getNavigationHistory', {}, w10Sid1);
      const w10HistEntries = (w10Hist.result && w10Hist.result.entries) || [];
      const w10BackRes = w10HistEntries.length >= 2
        ? await pipeSend('Page.navigateToHistoryEntry', { entryId: w10HistEntries[w10HistEntries.length - 2].id }, w10Sid1)
        : null;
      const w10BackPath = await pipeSend('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true }, w10Sid1);
      const w10ScStart = await pipeSend('Page.startScreencast', { format: 'jpeg', quality: 60 }, w10Sid1);
      const w10ScStop = await pipeSend('Page.stopScreencast', {}, w10Sid1);
      await pipeSend('Target.closeTarget', { targetId: w10Tid2 });
      await pipeSend('Target.closeTarget', { targetId: w10Tid1 });
      await pipeSend('Target.disposeBrowserContext', { browserContextId: w10Cid });
      pMsgs.push = origPush;
      check('Wave 10 SW register/claim/fetch/cross-tab unregister, GC, dyn CSS/import, pushState nav, screencast', [
        w10Sw.result && w10Sw.result.result && w10Sw.result.result.value === '["sw-ok-42",true,true]',
        w10Unreg.result && w10Unreg.result.result && w10Unreg.result.result.value === '[true,true]',
        w10AfterUnreg.result && w10AfterUnreg.result.result && w10AfterUnreg.result.result.value === 0,
        w10Dyn.result && w10Dyn.result.result && w10Dyn.result.result.value === '[true,true,true,true,true,true]',
        w10Gc.result && w10Gc.result.result && w10Gc.result.result.value === true,
        Boolean(w10BackRes && w10BackRes.result) && w10BackPath.result && w10BackPath.result.result && w10BackPath.result.result.value === '/w10-sw-page.html',
        Boolean(w10ScStart.result) && Boolean(w10ScStop.result),
      ], [true, true, true, true, true, true, true]);
      for (let i = 0; i < 40 && !fs.existsSync(udd + '/DevToolsActivePort'); i++) await sleep(25);
      const ap = fs.readFileSync(udd + '/DevToolsActivePort', 'utf8').trim().split('\n');
      const dPort = Number(ap[0]);
      check('DevToolsActivePort + stderr DevTools listening line', [
        dPort > 0,
        ap[1] && ap[1].startsWith('/devtools/browser/'),
        stderrText.includes(`DevTools listening on ws://127.0.0.1:${dPort}/devtools/browser/`),
      ], [true, true, true]);

      // Tokenless loopback /json/version works in compat mode while still rejecting Origin & bad Host!
      const cReq = (p, hdrs = {}) => new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port: dPort, path: p, headers: hdrs }, res => {
          let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve({ code: res.statusCode, body: b }));
        });
        r.on('error', reject); r.end();
      });
      check('compat loopback /json/version works and still rejects Origin/Host', [
        (await cReq('/json/version')).code,
        (await cReq('/json/version', { Origin: 'https://evil.example' })).code,
        (await cReq('/json/version', { Host: 'evil.example' })).code,
      ], [200, 403, 403]);

      // ProcessSingleton blocks a concurrent second launch on the same userDataDir.
      const dup = await new Promise(resolve => {
        const p2 = spawn(root + '/build/marrowd', ['--headless', `--user-data-dir=${udd}`, '--no-startup-window'], { env: compatEnv, stdio: ['ignore', 'ignore', 'pipe'] });
        let e2 = '';
        p2.stderr.on('data', d => { e2 += d.toString('utf8'); });
        p2.on('exit', code => resolve({ code, err: e2 }));
      });
      check('ProcessSingleton rejects concurrent userDataDir launch', [
        dup.code === 21,
        dup.err.includes('Failed to create a ProcessSingleton for your profile directory.'),
      ], [true, true]);

      // Browser.close exits marrowd cleanly with code 0.
      const closeExit = new Promise(resolve => proc.once('exit', code => resolve(code)));
      await pipeSend('Browser.close');
      pipeIn.end();
      check('compat Browser.close exits marrowd cleanly (0)', await closeExit, 0);
    } finally {
      try { fs.rmSync(udd, { recursive: true, force: true }); } catch {}
    }
  }
  // Secrets check on logs & vault!
  const logText = fs.readFileSync(log, 'latin1');
  const dbText = fs.readFileSync(vault, 'latin1');
  check('no secret leaks in log or vault', [
    logText.includes(token), logText.includes(KEY), logText.includes('vault_secret_xyz'),
    dbText.includes('vault_secret_xyz'),
  ], [false, false, false, false]);

  server.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL cdp_gate crashed:', e);
  try { daemon && daemon.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
});
