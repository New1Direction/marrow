// Phase 8 Track 1 judge: verifies adaptive JS heap ceiling, transient compile/GC relief,
// bounded per-subresource fetch deadlines, error-reporting re-entrancy guard, and
// pure-Blood RFC 7932 Brotli (br) over both HTTP/1.1 and HTTP/2.
'use strict';

const fs = require('fs');
const http = require('http');
const http2 = require('http2');
const net = require('net');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const dir = process.argv[2];
if (!dir) { console.error('usage: heapnet.js DIR'); process.exit(2); }
const root = __dirname + '/../..';
const MASTER_KEY = 'heapnet-gate-master-key-01';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`ok   ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.error(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

class Rpc {
  constructor(sockPath) {
    this.s = net.connect(sockPath);
    this.buf = '';
    this.n = 0;
    this.w = new Map();
    this.s.on('data', d => {
      this.buf += d.toString('utf8');
      for (;;) {
        const nl = this.buf.indexOf('\n');
        if (nl < 0) break;
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        const f = this.w.get(m.id);
        this.w.delete(m.id);
        if (f) f(m);
      }
    });
    const dead = () => {
      for (const f of this.w.values()) f({ error: { message: 'connection lost' } });
      this.w.clear();
    };
    this.s.on('error', dead);
    this.s.on('close', dead);
  }
  call(method, params = {}) {
    const id = ++this.n;
    return new Promise(resolve => {
      this.w.set(id, resolve);
      this.s.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  end() { this.s.end(); }
}

async function startDaemon(name, extraArgs = []) {
  const sock = `${dir}/${name}.sock`;
  const vault = `${dir}/${name}.db`;
  const env = { ...process.env, MARROW_MASTER_KEY: MASTER_KEY, MARROW_CA_FILE: `${dir}/cert.pem` };
  const seeded = spawnSync(`${root}/build/seed`, [vault, '40'], { env, encoding: 'utf8' });
  if (seeded.status !== 0) throw new Error(`seed failed: ${seeded.stderr}`);
  const log = fs.openSync(`${dir}/${name}.log`, 'w');
  const proc = spawn(`${root}/build/marrowd`, ['--socket', sock, '--vault', vault, '--settle-ms', '300', ...extraArgs], {
    env, stdio: ['ignore', log, log],
  });
  let exited = null;
  proc.on('exit', (c, s) => { exited = s || c; });
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) {
    if (exited !== null) throw new Error(`${name} exited early (${exited})`);
    await sleep(20);
  }
  if (!fs.existsSync(sock)) throw new Error(`${name} socket never appeared`);
  const rpc = new Rpc(sock);
  return {
    proc, rpc, sock, vault,
    async stop() {
      rpc.end();
      proc.kill('SIGTERM');
      for (let i = 0; i < 100 && exited === null; i++) await sleep(30);
      if (exited === null) proc.kill('SIGKILL');
      fs.closeSync(log);
      return exited;
    },
  };
}

function brotli(buf, quality = 11) {
  return zlib.brotliCompressSync(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality },
  });
}

// Build deterministic Brotli test fixtures (exact reference buffers).
const brFixtures = {
  small_q1: Buffer.from('Hello, pure-Blood RFC 7932 Brotli!'),
  small_q11: Buffer.from('The quick brown fox jumps over the lazy dog. <html><head><title>Brotli</title></head></html>'),
  dict_prose: Buffer.from(
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>RFC 7932 Dictionary Transform Check</title></head>' +
    '<body><div class="container"><header><h1>Welcome to the documentation</h1></header><main>' +
    '<p>This paragraph exercises common English words, HTML attributes, HTTP headers, JavaScript identifiers, ' +
    'uppercase transformations, prefix and suffix transforms, and UTF-8 non-breaking spaces\u00a0with\u00a0words.</p>' +
    Array.from({ length: 40 }, (_, i) =>
      `<article data-id="${i}"><h2>Section ${i}: Application Configuration and Network Transport</h2>` +
      `<p>The client sends an Accept-Encoding header advertising gzip, deflate, and br over HTTP/1.1 and HTTP/2. ` +
      `Response bodies are decompressed cleanly without external C dependencies or memory corruption.</p></article>`
    ).join('\n') +
    '</main></div></body></html>'
  ),
  large_json: Buffer.from(JSON.stringify({
    service: 'marrow-heapnet',
    version: 8,
    items: Array.from({ length: 2200 }, (_, i) => ({
      id: i,
      slug: `record-item-${i}-alpha-beta`,
      status: i % 3 === 0 ? 'active' : i % 3 === 1 ? 'pending' : 'archived',
      tags: ['brotli', 'rfc7932', 'pure-blood', `bucket-${i % 17}`],
      payload: `Repeated structured payload segment ${i % 64} with deterministic checksum text.`,
    })),
  })),
  random_q0: Buffer.from(crypto.createHash('sha512').update('seed-0').digest('hex').repeat(120) +
    Array.from({ length: 2048 }, (_, i) => String.fromCharCode(33 + ((i * 73 + 19) % 90))).join('')),
  // 34 MiB of zeros compresses to < 120 bytes in Brotli (exceeds MAX_BODY = 32 MiB!).
  bomb_br: brotli(Buffer.alloc(34 * 1024 * 1024, 0x41), 11),
  corrupt_br: Buffer.from([0x1b, 0xff, 0xff, 0x00, 0xde, 0xad, 0xbe, 0xef]),
};

const brEncoded = {
  small_q1: brotli(brFixtures.small_q1, 1),
  small_q11: brotli(brFixtures.small_q11, 11),
  dict_prose: brotli(brFixtures.dict_prose, 11),
  large_json_q4: brotli(brFixtures.large_json, 4),
  large_json_q11: brotli(brFixtures.large_json, 11),
  random_q0: brotli(brFixtures.random_q0, 0),
  random_q11: brotli(brFixtures.random_q11 || brFixtures.random_q0, 11),
};

// Heavy ~45 MiB SPA bundle script: allocates ~45 MiB of live JS strings + objects across
// multiple bundle chunks (exceeds fixed 32 MiB cap, succeeds cleanly under adaptive 96 MiB cap!).
const HEAVY_SPA_HTML = `<!doctype html><html><head><title>Heavy SPA</title></head><body>
<h1 id="status">loading</h1>
<button id="btn">Ping</button>
<script src="/bundle-a.js"></script>
<script src="/bundle-b.js"></script>
<script src="/bundle-c.js"></script>
</body></html>`;

function makeHeavyBundle(name, mbLive, mbTransient) {
  // Include ~120 KB of padding comments to exercise raw script source dropping after compile.
  const commentPad = '// ' + 'webpack-chunk-metadata-'.repeat(80) + '\n';
  const pad = commentPad.repeat(60);
  // Each 64 KiB string adds ~64 KiB to the JS heap (`put_str` charges 64 + len).
  const liveChunks = Math.floor((mbLive * 1024) / 64);
  const transChunks = Math.floor((mbTransient * 1024) / 64);
  return `${pad}
(function() {
  window.__spa = window.__spa || { live: [], sum: 0 };
  var unit = 'X'.repeat(1024);
  var chunk64k = '';
  for (var j = 0; j < 64; j++) chunk64k += unit;
  // Allocate transient parse/hydration garbage first (should be reclaimed by relief GC).
  var junk = [];
  for (var t = 0; t < ${transChunks}; t++) {
    junk.push(chunk64k.slice(0, 65500) + ':' + '${name}:t:' + t);
  }
  junk = null;
  // Retain live application state across chunks (~45 MiB total across bundles a+b+c).
  for (var i = 0; i < ${liveChunks}; i++) {
    window.__spa.live.push(chunk64k.slice(0, 65500) + ':' + '${name}:' + i);
  }
  window.__spa.sum += ${liveChunks};
  ${name === 'c' ? `
  document.getElementById('status').textContent = 'ready:' + window.__spa.live.length + ':' + window.__spa.sum;
  document.getElementById('btn').addEventListener('click', function() {
    document.getElementById('status').textContent = 'clicked:' + window.__spa.live.length;
  });` : ''}
})();
`;
}

const BUNDLES = {
  '/bundle-a.js': makeHeavyBundle('a', 15, 10),
  '/bundle-b.js': makeHeavyBundle('b', 15, 10),
  '/bundle-c.js': makeHeavyBundle('c', 15, 10),
};

const BR_PAGE_HTML = `<!doctype html><html><head><title>Brotli Page</title></head><body>
<h1 id="out">pending</h1>
<button id="go">Action</button>
<script src="/br-app.js"></script>
</body></html>`;
const BR_PAGE_JS = `
document.getElementById('out').textContent = 'br-script-ok';
document.getElementById('go').addEventListener('click', function() {
  document.getElementById('out').textContent = 'br-clicked';
});
`;
const BR_PAGE_HTML_ENC = brotli(Buffer.from(BR_PAGE_HTML), 11);
const BR_PAGE_JS_ENC = brotli(Buffer.from(BR_PAGE_JS), 11);

const hungSockets = new Set();

function handleRoute(req, res, isH2) {
  const url = req.url || '/';
  if (url === '/echo-ae') {
    const body = JSON.stringify({ ae: req.headers['accept-encoding'] || '', h2: isH2 });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
    return;
  }
  if (url === '/light') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>Light</title></head><body><p>light tab</p><script>window.__ok = 1;</script></body></html>');
    return;
  }
  if (url === '/heavy-spa') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(HEAVY_SPA_HTML);
    return;
  }
  if (BUNDLES[url]) {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end(BUNDLES[url]);
    return;
  }
  if (url === '/hang-page') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html><head><title>Hang Subresource Test</title></head><body>
      <h1 id="msg">boot</h1>
      <button id="btn">Click Me</button>
      <script src="/hang.js"></script>
      <script src="/fast.js"></script>
    </body></html>`);
    return;
  }
  if (url === '/hang.js') {
    // Deliberately stall for 30s without responding.
    const t = setTimeout(() => { try { res.writeHead(200); res.end('/* late */'); } catch {} }, 30000);
    t.unref();
    req.on('close', () => clearTimeout(t));
    return;
  }
  if (url === '/hang-fetch') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"partial":');
    const t = setTimeout(() => { try { res.end('true}'); } catch {} }, 30000);
    t.unref();
    req.on('close', () => clearTimeout(t));
    return;
  }
  if (url === '/fast.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end(`
      window.__fetchErr = '';
      fetch('/hang-fetch').catch(function(e) { window.__fetchErr = String(e && e.message || e); });
      document.getElementById('msg').textContent = 'interactive-ready';
      document.getElementById('btn').addEventListener('click', function() {
        document.getElementById('msg').textContent = 'button-clicked';
      });
    `);
    return;
  }
  if (url === '/sentry-repro') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html><head><title>Sentry Repro</title></head><body>
      <h1 id="s">init</h1>
      <script>
        var origAdd = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function(type, fn, opts) {
          var wrapped = function(ev) { try { return fn.call(this, ev); } catch (e) { throw e; } };
          return origAdd.call(this, type, wrapped, opts);
        };
        window.__errs = 0;
        window.onerror = function() { window.__errs++; throw new Error('onerror boom'); };
        window.addEventListener('error', function() { window.__errs++; throw new Error('listener boom'); });
        window.addEventListener('custom', function() { throw new Error('trigger'); });
        window.dispatchEvent(new Event('custom'));
        document.getElementById('s').textContent = 'survived:' + window.__errs;
      </script>
    </body></html>`);
    return;
  }
  if (url === '/br-page') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'br' });
    res.end(BR_PAGE_HTML_ENC);
    return;
  }
  if (url === '/br-app.js') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'content-encoding': 'br' });
    res.end(BR_PAGE_JS_ENC);
    return;
  }
  if (url.startsWith('/br/')) {
    const key = url.slice(4);
    if (key === 'corrupt') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'br' });
      res.end(brFixtures.corrupt_br);
      return;
    }
    if (key === 'bomb') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'br' });
      res.end(brFixtures.bomb_br);
      return;
    }
    if (brEncoded[key]) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-encoding': 'br' });
      res.end(brEncoded[key]);
      return;
    }
  }
  res.writeHead(404);
  res.end('not found');
}

function findRef(node, name) {
  if (!node || typeof node !== 'object') return null;
  if (node.name === name && node.ref) return node.ref;
  for (const v of Object.values(node)) {
    const r = findRef(v, name);
    if (r) return r;
  }
  return null;
}

(async () => {
  const h1Server = http.createServer((req, res) => handleRoute(req, res, false));
  h1Server.on('connection', s => { hungSockets.add(s); s.on('close', () => hungSockets.delete(s)); });
  await new Promise(r => h1Server.listen(0, '127.0.0.1', r));
  const h1Port = h1Server.address().port;
  const h1Base = `http://127.0.0.1:${h1Port}`;

  const h2Server = http2.createSecureServer({
    key: fs.readFileSync(`${dir}/key.pem`),
    cert: fs.readFileSync(`${dir}/cert.pem`),
  }, (req, res) => handleRoute(req, res, true));
  await new Promise(r => h2Server.listen(0, '127.0.0.1', r));
  const h2Port = h2Server.address().port;
  const h2Base = `https://localhost:${h2Port}`;

  const d = await startDaemon('main');
  try {
    // ---- 1. Adaptive Per-Tab JS Heap Ceiling ----
    const stIdle = (await d.rpc.call('stats')).result;
    check('idle stats reports 32 MiB base & 96 MiB adaptive ceiling',
      stIdle.base_tab_heap_bytes === 32 * 1048576 &&
      stIdle.max_tab_heap_bytes === 96 * 1048576 &&
      stIdle.adaptive_tab_heap_bytes === 96 * 1048576,
      `base=${stIdle.base_tab_heap_bytes / 1048576}M max=${stIdle.max_tab_heap_bytes / 1048576}M adaptive=${stIdle.adaptive_tab_heap_bytes / 1048576}M`);

    // Heavy ~45 MiB SPA bundle runs cleanly on idle default daemon!
    const tSpa = Date.now();
    const spaOpen = await d.rpc.call('open', { profile: 'p1', url: `${h1Base}/heavy-spa` });
    const spaMs = Date.now() - tSpa;
    const spaText = (await d.rpc.call('eval', { profile: 'p1', expression: "document.getElementById('status').textContent" })).result?.value;
    const pingRef = findRef(spaOpen.result, 'Ping');
    const spaAct = pingRef ? await d.rpc.call('act', { profile: 'p1', action: 'click', ref: pingRef }) : null;
    const afterClick = (await d.rpc.call('eval', { profile: 'p1', expression: "document.getElementById('status').textContent" })).result?.value;
    check('45 MiB SPA bundle runs to completion under adaptive 96 MiB ceiling',
      !spaOpen.error && spaOpen.result?.scripts !== 'stopped' && spaText === 'ready:720:720' && !spaAct?.error && afterClick === 'clicked:720',
      `${spaMs}ms status=${spaText} afterClick=${afterClick} scripts=${spaOpen.result?.scripts || 'ok'}`);
    await d.rpc.call('evict', { profile: 'p1' });

    // Confirm scale-down under 26 live tabs back to 32 MiB!
    await Promise.all(Array.from({ length: 26 }, (_, i) =>
      d.rpc.call('open', { profile: `p${i + 2}`, url: `${h1Base}/light`, snapshot: false })
    ));
    const stLoaded = (await d.rpc.call('stats')).result;
    check('adaptive heap scales smoothly down to 32 MiB under 26-tab load',
      stLoaded.live_workers >= 24 && stLoaded.adaptive_tab_heap_bytes === 32 * 1048576,
      `live=${stLoaded.live_workers} adaptive=${(stLoaded.adaptive_tab_heap_bytes / 1048576).toFixed(1)}M`);
    await Promise.all(Array.from({ length: 26 }, (_, i) => d.rpc.call('evict', { profile: `p${i + 2}` })));

    // ---- 2. Bounded Per-Subresource Fetch Deadlines & Sentry Re-entrancy ----
    const tHang = Date.now();
    const hangOpen = await d.rpc.call('open', { profile: 'p1', url: `${h1Base}/hang-page` });
    const hangMs = Date.now() - tHang;
    const hangBtn = findRef(hangOpen.result, 'Click Me');
    const hangMsg = (await d.rpc.call('eval', { profile: 'p1', expression: "document.getElementById('msg').textContent" })).result?.value;
    const hangClick = hangBtn ? await d.rpc.call('act', { profile: 'p1', action: 'click', ref: hangBtn }) : null;
    const hangMsg2 = (await d.rpc.call('eval', { profile: 'p1', expression: "document.getElementById('msg').textContent" })).result?.value;
    const hangLogs = (await d.rpc.call('console', { profile: 'p1' })).result?.lines || [];
    const hasTimeoutLog = hangLogs.some(l => /Subresource timed out/.test(l));
    check('stalled 30s subresource (/hang.js + /hang-fetch) does not stall open',
      !hangOpen.error && hangMs < 11000 && hangOpen.result?.scripts !== 'stopped' &&
      hangMsg === 'interactive-ready' && !hangClick?.error && hangMsg2 === 'button-clicked' && hasTimeoutLog,
      `${hangMs}ms msg=${hangMsg}->${hangMsg2} timeoutLog=${hasTimeoutLog}`);

    const tSentry = Date.now();
    const sentryOpen = await d.rpc.call('open', { profile: 'p2', url: `${h1Base}/sentry-repro` });
    const sentryMs = Date.now() - tSentry;
    const sentryVal = (await d.rpc.call('eval', { profile: 'p2', expression: "document.getElementById('s').textContent" })).result?.value;
    check('re-entrant window.onerror + wrapped addEventListener completes promptly',
      !sentryOpen.error && sentryMs < 2500 && sentryOpen.result?.scripts !== 'stopped' && sentryVal === 'survived:2',
      `${sentryMs}ms val=${sentryVal}`);

    // ---- 3. Pure-Blood RFC 7932 Brotli (br) over HTTP/1.1 AND HTTP/2 ----
    for (const [proto, base, expectH2] of [['h1', h1Base, false], ['h2', h2Base, true]]) {
      const aeRes = await d.rpc.call('fetch', { profile: 'p3', method: 'GET', url: `${base}/echo-ae` });
      const aeObj = aeRes.result ? JSON.parse(aeRes.result.body) : {};
      check(`${proto} advertises Accept-Encoding: gzip, deflate, br`,
        !aeRes.error && aeObj.ae === 'gzip, deflate, br' && aeObj.h2 === expectH2,
        `ae="${aeObj.ae}" h2=${aeObj.h2}`);

      const pairs = [
        ['small_q1', brFixtures.small_q1],
        ['small_q11', brFixtures.small_q11],
        ['dict_prose', brFixtures.dict_prose],
        ['large_json_q4', brFixtures.large_json],
        ['large_json_q11', brFixtures.large_json],
        ['random_q0', brFixtures.random_q0],
        ['random_q11', brFixtures.random_q0],
      ];
      for (const [k, expectedBuf] of pairs) {
        const r = await d.rpc.call('fetch', { profile: 'p3', method: 'GET', url: `${base}/br/${k}` });
        const expectedStr = expectedBuf.toString('utf8');
        const ok = !r.error && r.result?.status === 200 && r.result?.http2 === expectH2 && r.result?.body === expectedStr;
        check(`${proto} br decode ${k} (${expectedBuf.length}B)`, ok,
          ok ? `decoded=${r.result.bytes}B` : `err=${r.error?.message || 'body mismatch'} got=${r.result?.bytes}`);
      }

      // Corrupt br & decompression bomb fail cleanly without crashing daemon.
      const bad = await d.rpc.call('fetch', { profile: 'p3', method: 'GET', url: `${base}/br/corrupt` });
      check(`${proto} corrupt br rejected cleanly`,
        Boolean(bad.error && /corrupt br body/i.test(bad.error.message)),
        bad.error ? bad.error.message : 'unexpected success');

      const bomb = await d.rpc.call('fetch', { profile: 'p3', method: 'GET', url: `${base}/br/bomb` });
      check(`${proto} 34 MiB br decompression bomb rejected cleanly`,
        Boolean(bomb.error && /(corrupt br body|too large)/i.test(bomb.error.message)),
        bomb.error ? bomb.error.message : 'unexpected success');

      // Full browser `open` with br HTML + br external <script> + interactive act!
      const pOpen = await d.rpc.call('open', { profile: 'p4', url: `${base}/br-page` });
      const bRef = findRef(pOpen.result, 'Action');
      const v1 = (await d.rpc.call('eval', { profile: 'p4', expression: "document.getElementById('out').textContent" })).result?.value;
      const actR = bRef ? await d.rpc.call('act', { profile: 'p4', action: 'click', ref: bRef }) : null;
      const v2 = (await d.rpc.call('eval', { profile: 'p4', expression: "document.getElementById('out').textContent" })).result?.value;
      check(`${proto} open + external script Content-Encoding: br end-to-end`,
        !pOpen.error && v1 === 'br-script-ok' && !actR?.error && v2 === 'br-clicked',
        `${v1} -> ${v2}`);
    }
  } finally {
    const code = await d.stop();
    check('main daemon clean shutdown', code === 0, `exit=${code}`);
  }

  // ---- 4. Verify --max-tab-heap-mb override & explicit --js-heap-mb=32 contrast ----
  const d32 = await startDaemon('fixed32', ['--js-heap-mb', '32']);
  try {
    const st32 = (await d32.rpc.call('stats')).result;
    const spa32 = await d32.rpc.call('open', { profile: 'p1', url: `${h1Base}/heavy-spa` });
    check('explicit --js-heap-mb 32 pins ceiling at 32 MiB (45 MiB SPA halts as expected)',
      st32.max_tab_heap_bytes === 32 * 1048576 && spa32.result?.scripts === 'stopped',
      `max=${st32.max_tab_heap_bytes / 1048576}M scripts=${spa32.result?.scripts}`);
  } finally {
    await d32.stop();
  }

  const d128 = await startDaemon('max128', ['--max-tab-heap-mb', '128']);
  try {
    const st128 = (await d128.rpc.call('stats')).result;
    check('--max-tab-heap-mb 128 raises adaptive ceiling cleanly',
      st128.base_tab_heap_bytes === 32 * 1048576 && st128.max_tab_heap_bytes === 128 * 1048576 && st128.adaptive_tab_heap_bytes === 128 * 1048576,
      `base=${st128.base_tab_heap_bytes / 1048576}M max=${st128.max_tab_heap_bytes / 1048576}M`);
  } finally {
    await d128.stop();
  }

  for (const s of hungSockets) { try { s.destroy(); } catch {} }
  h1Server.close();
  h2Server.close();
  console.log(`\nheapnet_gate: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => {
  console.error('FAIL fatal:', e);
  process.exit(1);
});
