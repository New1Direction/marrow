// End-to-end deterministic verification gate for Track 2:
// Automatic Policy-Driven Tier Escalation & Seamless Tier-2 <-> Tier-3 Handoff.
'use strict';
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: escalate.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const KEY = 'escalate-gate-master-key-0123456789';
const REAL_CHROME = '/usr/local/bin/chrome-headless-shell';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG_B64, 'base64');

// Minimal valid PDF 1.4 document.
const MIN_PDF = Buffer.from(
  '%PDF-1.4\n' +
  '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
  '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
  '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n' +
  'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n' +
  'trailer << /Size 4 /Root 1 0 R >>\nstartxref\n183\n%%EOF\n',
  'ascii'
);

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  if (want instanceof RegExp ? want.test(g) : g === w) {
    ok++;
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pidAlive = pid => {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

function countChildProcs(parentPid, nameSub) {
  try {
    const out = execFileSync('ps', ['-eo', 'pid,ppid,comm'], { encoding: 'utf8' });
    let n = 0;
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)/.exec(line);
      if (!m) continue;
      if (Number(m[2]) === parentPid && (!nameSub || m[3].includes(nameSub))) n++;
    }
    return n;
  } catch {
    return 0;
  }
}

function wsFrame(opcode, payload, fin = true) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  let hdr;
  if (data.length < 126) hdr = Buffer.from([b0, data.length]);
  else if (data.length < 65536) hdr = Buffer.from([b0, 126, (data.length >> 8) & 0xff, data.length & 0xff]);
  else {
    hdr = Buffer.alloc(10);
    hdr[0] = b0; hdr[1] = 127;
    hdr.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([hdr, data]);
}

function createMockCdpServer() {
  const state = {
    createdContexts: 0,
    disposedContexts: 0,
    createdTargets: 0,
    closedTargets: 0,
    navigations: [],
    setCookiesCalls: [],
    sawLocalKeys: [],
    sawSessionKeys: [],
    screenshots: 0,
  };
  let nextCtx = 1, nextTarget = 1, nextSess = 1, nextInit = 1;

  const server = net.createServer(sock => {
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const cookies = new Map();
    const localByOrigin = new Map();
    const sessByOrigin = new Map();
    const initScripts = new Map();
    let page = { url: 'about:blank', title: 'Tier3 Escalated', clicked: false };

    const getOrigin = u => { try { return new URL(u).origin; } catch { return 'null'; } };
    const ensureMap = (m, k) => { if (!m.has(k)) m.set(k, new Map()); return m.get(k); };
    const sendJson = obj => {
      if (!sock.destroyed) sock.write(wsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'), true));
    };

    const runInitScripts = origin => {
      const ls = ensureMap(localByOrigin, origin);
      const ss = ensureMap(sessByOrigin, origin);
      const fakeLoc = { origin };
      const fakeLs = { setItem: (k, v) => ls.set(String(k), String(v)), getItem: k => ls.get(String(k)) ?? null };
      const fakeSs = { setItem: (k, v) => ss.set(String(k), String(v)), getItem: k => ss.get(String(k)) ?? null };
      for (const src of initScripts.values()) {
        try { new Function('location', 'localStorage', 'sessionStorage', src)(fakeLoc, fakeLs, fakeSs); } catch {}
      }
      state.sawLocalKeys.push(Object.fromEntries(ls.entries()));
      state.sawSessionKeys.push(Object.fromEntries(ss.entries()));
    };

    const buildAxNodes = () => ([
      { nodeId: '1', ignored: false, role: { type: 'role', value: 'RootWebArea' }, name: { type: 'computedString', value: page.title }, childIds: ['2', '3'] },
      { nodeId: '2', ignored: false, role: { type: 'role', value: 'heading' }, name: { type: 'computedString', value: page.clicked ? 'Tier3 Clicked' : 'Tier3 Rendered' }, properties: [{ name: 'level', value: { type: 'integer', value: 1 } }], childIds: [] },
      { nodeId: '3', ignored: false, role: { type: 'role', value: 'button' }, name: { type: 'computedString', value: 'Canvas Action' }, backendDOMNodeId: 201, childIds: [] },
    ]);

    const handleCdp = msg => {
      const { id, method, params = {}, sessionId: sid } = msg;
      const reply = result => sendJson({ id, ...(sid ? { sessionId: sid } : {}), result });
      const fail = (code, message) => sendJson({ id, ...(sid ? { sessionId: sid } : {}), error: { code, message } });

      switch (method) {
        case 'Target.createBrowserContext':
          state.createdContexts++;
          return reply({ browserContextId: `ctx-${nextCtx++}` });
        case 'Target.disposeBrowserContext':
          state.disposedContexts++;
          return reply({});
        case 'Target.createTarget':
          state.createdTargets++;
          return reply({ targetId: `tgt-${nextTarget++}` });
        case 'Target.closeTarget':
          state.closedTargets++;
          return reply({ success: true });
        case 'Target.attachToTarget':
          return reply({ sessionId: `sess-${nextSess++}` });
        case 'Page.enable':
        case 'Network.enable':
        case 'Runtime.enable':
        case 'DOM.enable':
        case 'Accessibility.enable':
        case 'Emulation.setDeviceMetricsOverride':
        case 'Fetch.enable':
        case 'Runtime.releaseObject':
          return reply({});
        case 'Network.setCookies': {
          const list = params.cookies || [];
          state.setCookiesCalls.push(list);
          for (const c of list) {
            const dom = c.domain || (() => { try { return new URL(c.url).hostname; } catch { return '127.0.0.1'; } })();
            cookies.set(`${c.name}|${dom}|${c.path || '/'}`, { ...c, domain: dom, path: c.path || '/' });
          }
          return reply({});
        }
        case 'Network.getCookies':
          return reply({ cookies: Array.from(cookies.values()) });
        case 'Page.addScriptToEvaluateOnNewDocument': {
          const iid = `init-${nextInit++}`;
          initScripts.set(iid, params.source || '');
          return reply({ identifier: iid });
        }
        case 'Page.removeScriptToEvaluateOnNewDocument':
          initScripts.delete(params.identifier);
          return reply({});
        case 'Page.navigate': {
          page.url = params.url || 'about:blank';
          page.title = 'Tier3 Rendered';
          page.clicked = false;
          state.navigations.push(page.url);
          const origin = getOrigin(page.url);
          runInitScripts(origin);
          const ls = ensureMap(localByOrigin, origin);
          const ss = ensureMap(sessByOrigin, origin);
          ls.set('from_t3', 'vault_synced_t3');
          ss.set('from_t3_ss', 'sess_from_t3');
          const host = (() => { try { return new URL(page.url).hostname; } catch { return '127.0.0.1'; } })();
          cookies.set(`t3_cookie|${host}|/`, {
            name: 't3_cookie', value: 'secret_t3_val', domain: host, path: '/',
            expires: Math.floor(Date.now() / 1000) + 3600, httpOnly: true, secure: false, sameSite: 'Lax', session: false,
          });
          const wrap = sid ? { sessionId: sid } : {};
          sendJson({ ...wrap, method: 'Network.responseReceived', params: { type: 'Document', response: { status: 200, url: page.url } } });
          sendJson({ ...wrap, method: 'Page.frameNavigated', params: { frame: { id: 'main', url: page.url } } });
          sendJson({ ...wrap, method: 'Page.loadEventFired', params: { timestamp: Date.now() / 1000 } });
          return reply({ frameId: 'main', loaderId: 'L1' });
        }
        case 'Accessibility.getFullAXTree':
          return reply({ nodes: buildAxNodes() });
        case 'DOM.resolveNode':
          if (params.backendNodeId === 201) return reply({ object: { type: 'object', objectId: 'obj-201' } });
          return fail(-32000, 'No node');
        case 'Runtime.evaluate': {
          const expr = String(params.expression || '');
          const origin = getOrigin(page.url);
          const ls = ensureMap(localByOrigin, origin);
          const ss = ensureMap(sessByOrigin, origin);
          if (expr === 'document.readyState') return reply({ result: { type: 'string', value: 'complete' } });
          if (expr.includes('document.title') && expr.includes('location.href')) {
            return reply({ result: { type: 'string', value: JSON.stringify({ url: page.url, title: page.title, ready: 'complete' }) } });
          }
          if (expr.includes('localStorage.length')) {
            return reply({ result: { type: 'string', value: JSON.stringify({ origin, items: Array.from(ls.entries()), session: Array.from(ss.entries()) }) } });
          }
          if (expr.startsWith('localStorage.setItem(')) {
            const m = /localStorage\.setItem\(['"]([^'"]+)['"],\s*['"]([^'"]+)['"]\)/.exec(expr);
            if (m) ls.set(m[1], m[2]);
            return reply({ result: { type: 'undefined' } });
          }
          return reply({ result: { type: 'string', value: `eval:${expr}` } });
        }
        case 'Runtime.callFunctionOn':
          if (params.objectId === 'obj-201') {
            page.clicked = true;
            const origin = getOrigin(page.url);
            ensureMap(localByOrigin, origin).set('clicked_on_t3', 'yes');
            return reply({ result: { type: 'object', value: { ok: true } } });
          }
          return reply({ result: { type: 'object', value: { ok: true } } });
        case 'Page.captureScreenshot':
          state.screenshots++;
          return reply({ data: PNG_B64 });
        default:
          return fail(-32601, `unknown method ${method}`);
      }
    };

    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        const head = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 4);
        const m = /^sec-websocket-key:\s*([^\r\n]+)/im.exec(head);
        if (!m) { sock.destroy(); return; }
        const accept = crypto.createHash('sha1').update(m[1].trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        upgraded = true;
      }
      while (buf.length >= 2) {
        const b0 = buf[0], b1 = buf[1];
        const op = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let plen = b1 & 0x7f, off = 2;
        if (plen === 126) { if (buf.length < 4) return; plen = buf.readUInt16BE(2); off = 4; }
        else if (plen === 127) { if (buf.length < 10) return; plen = Number(buf.readBigUInt64BE(2)); off = 10; }
        const total = off + (masked ? 4 : 0) + plen;
        if (buf.length < total) return;
        let payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), total));
        if (masked) {
          const mk = buf.subarray(off, off + 4);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mk[i & 3];
        }
        buf = buf.subarray(total);
        if (op === 0x8) { sock.end(wsFrame(0x8, Buffer.alloc(0))); return; }
        if (op === 0x9) { sock.write(wsFrame(0xa, payload)); continue; }
        if (op === 0x1) {
          try { handleCdp(JSON.parse(payload.toString('utf8'))); } catch {}
        }
      }
    });
    sock.on('error', () => {});
  });

  return { server, state };
}

function writeFakeBrowser(binPath, recPath) {
  const script = `#!/usr/bin/env node
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const recPath = ${JSON.stringify(recPath)};
const argv = process.argv.slice(2);
const uddArg = argv.find(a => a.startsWith('--user-data-dir=')) || '';
const udd = uddArg.slice('--user-data-dir='.length);
const rec = { pid: process.pid, argv, udd, sigterm: false, navigations: [] };
const save = () => fs.writeFileSync(recPath, JSON.stringify(rec));
process.on('SIGTERM', () => { rec.sigterm = true; save(); process.exit(0); });

function wsFrame(op, payload) {
  const d = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const b0 = 0x80 | (op & 0xf);
  let h;
  if (d.length < 126) h = Buffer.from([b0, d.length]);
  else h = Buffer.from([b0, 126, (d.length >> 8) & 0xff, d.length & 0xff]);
  return Buffer.concat([h, d]);
}
const PNG_B64 = ${JSON.stringify(PNG_B64)};
const cookies = new Map();
const storage = new Map();
const srv = net.createServer(sock => {
  let buf = Buffer.alloc(0), up = false, url = 'about:blank';
  const send = o => { if (!sock.destroyed) sock.write(wsFrame(0x1, Buffer.from(JSON.stringify(o)))); };
  sock.on('data', ch => {
    buf = Buffer.concat([buf, ch]);
    if (!up) {
      const i = buf.indexOf('\\r\\n\\r\\n'); if (i < 0) return;
      const hd = buf.subarray(0, i).toString(); buf = buf.subarray(i + 4);
      const m = /^sec-websocket-key:\\s*([^\\r\\n]+)/im.exec(hd); if (!m) return sock.destroy();
      const acc = crypto.createHash('sha1').update(m[1].trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      sock.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + acc + '\\r\\n\\r\\n');
      up = true;
    }
    while (buf.length >= 2) {
      const op = buf[0] & 0xf, mk = (buf[1] & 0x80) !== 0;
      let pl = buf[1] & 0x7f, off = 2;
      if (pl === 126) { if (buf.length < 4) return; pl = buf.readUInt16BE(2); off = 4; }
      const tot = off + (mk ? 4 : 0) + pl; if (buf.length < tot) return;
      const p = Buffer.from(buf.subarray(off + (mk ? 4 : 0), tot));
      if (mk) { const m = buf.subarray(off, off + 4); for (let k = 0; k < p.length; k++) p[k] ^= m[k & 3]; }
      buf = buf.subarray(tot);
      if (op === 0x8) return sock.end(wsFrame(0x8, Buffer.alloc(0)));
      if (op !== 0x1) continue;
      const msg = JSON.parse(p.toString());
      const sid = msg.sessionId;
      const rep = r => send({ id: msg.id, ...(sid ? { sessionId: sid } : {}), result: r });
      if (msg.method === 'Target.createTarget') rep({ targetId: 't1' });
      else if (msg.method === 'Target.attachToTarget') rep({ sessionId: 's1' });
      else if (msg.method === 'Network.setCookies') {
        for (const c of (msg.params.cookies || [])) cookies.set(c.name, c);
        rep({});
      } else if (msg.method === 'Network.getCookies') rep({ cookies: Array.from(cookies.values()) });
      else if (msg.method === 'Page.navigate') {
        url = msg.params.url; rec.navigations.push(url); save();
        storage.set('subproc_t3_ls', 'alive_after_demote');
        const host = (() => { try { return new URL(url).hostname; } catch { return '127.0.0.1'; } })();
        cookies.set('sub_t3_ck', { name: 'sub_t3_ck', value: 'subproc_cookie_v', domain: host, path: '/', expires: Math.floor(Date.now()/1000)+3600, httpOnly: true, secure: false, sameSite: 'Lax', session: false });
        send({ ...(sid ? { sessionId: sid } : {}), method: 'Network.responseReceived', params: { type: 'Document', response: { status: 200, url } } });
        send({ ...(sid ? { sessionId: sid } : {}), method: 'Page.loadEventFired', params: { timestamp: 1 } });
        rep({ frameId: 'main', loaderId: 'L1' });
      } else if (msg.method === 'Accessibility.getFullAXTree') {
        rep({ nodes: [
          { nodeId: '1', ignored: false, role: { value: 'RootWebArea' }, name: { value: 'Subproc T3' }, childIds: ['2'] },
          { nodeId: '2', ignored: false, role: { value: 'heading' }, name: { value: 'Subproc Canvas OK' }, properties: [{ name: 'level', value: { value: 1 } }], childIds: [] },
        ] });
      } else if (msg.method === 'Runtime.evaluate') {
        const ex = String(msg.params.expression || '');
        if (ex === 'document.readyState') rep({ result: { type: 'string', value: 'complete' } });
        else if (ex.includes('document.title')) rep({ result: { type: 'string', value: JSON.stringify({ url, title: 'Subproc T3', ready: 'complete' }) } });
        else if (ex.includes('localStorage.length')) {
          const orig = (() => { try { return new URL(url).origin; } catch { return 'null'; } })();
          rep({ result: { type: 'string', value: JSON.stringify({ origin: orig, items: Array.from(storage.entries()), session: [] }) } });
        } else rep({ result: { type: 'string', value: '' } });
      } else if (msg.method === 'Page.captureScreenshot') rep({ data: PNG_B64 });
      else rep({});
    }
  });
});
srv.listen(0, '127.0.0.1', () => {
  save();
  process.stderr.write('DevTools listening on ws://127.0.0.1:' + srv.address().port + '/devtools/browser/fake\\n');
});
`;
  fs.writeFileSync(binPath, script, { mode: 0o755 });
}

function createFixtureSite() {
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p === '/normal') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Normal HTML</title></head><body>
        <h1>Normal Article</h1>
        <p>Standard server-rendered HTML document with rich readable content and links.</p>
        <a href="/whoami">Check Identity</a>
        <button id="ok">Continue</button>
      </body></html>`);
      return;
    }
    if (p === '/react-spa') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>React Dashboard</title></head><body>
        <div id="root"></div>
        <script>
          document.getElementById('root').innerHTML =
            '<nav><a href="/normal">Home</a><a href="/whoami">Profile</a></nav>' +
            '<main><h1>Analytics Dashboard</h1>' +
            '<p>Real-time revenue, retention, and latency metrics rendered cleanly in DOM alongside a chart.</p>' +
            '<button id="b1">Refresh</button><button id="b2">Export CSV</button>' +
            '<canvas id="chart" width="600" height="300"></canvas></main>';
          document.getElementById('chart').getContext('2d');
          setTimeout(() => { throw new Error('non-fatal analytics script failure'); }, 0);
        </script>
      </body></html>`);
      return;
    }
    if (p === '/fp-probe') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Store</title></head><body>
        <h1>Keyboard Shop</h1>
        <p>Browse mechanical keyboards, keycaps, switches, and stabilizers with full specifications.</p>
        <a href="/normal">Home</a><button>Add to Cart</button><button>Checkout</button>
        <script>
          const probe = document.createElement('canvas');
          probe.getContext('webgl');
        </script>
      </body></html>`);
      return;
    }
    if (p === '/seed') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'tier2_cookie=from_t2_seed; Path=/; HttpOnly',
      });
      res.end(`<!doctype html><html><head><title>Seed</title></head><body>
        <h1>Seeded Tier 2</h1>
        <button>OK</button>
        <script>
          localStorage.setItem('t2_key', 'from_t2_ls');
          sessionStorage.setItem('t2_sess', 'from_t2_ss');
        </script>
      </body></html>`);
      return;
    }
    if (p === '/canvas-ui') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'pre_t3_dirty=flushed_first; Path=/',
      });
      res.end(`<!doctype html><html><head><title>Canvas Studio</title></head><body>
        <canvas id="stage" width="800" height="600">Canvas fallback</canvas>
        <script>
          localStorage.setItem('pre_t3_ls', 'flushed_ls');
          const c = document.getElementById('stage');
          c.addEventListener('pointerdown', () => {});
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#2244aa';
            ctx.fillRect(0, 0, 800, 600);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(40, 40, 200, 100);
            // When running inside real Chromium, prove we saw Tier-2 storage & write Tier-3 state!
            if (localStorage.getItem('t2_key') === 'from_t2_ls') {
              localStorage.setItem('real_chrome_saw_t2', 'yes');
            }
            localStorage.setItem('real_chrome_ls', 'from_real_chromium');
            document.cookie = 'real_chrome_ck=chrome_val; Path=/';
          }
        </script>
      </body></html>`);
      return;
    }
    if (p === '/webgl-ui') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>3D Studio</title></head><body>
        <h1>WebGL Scene</h1><button>Reset</button><button>Zoom</button><button>Help</button>
        <canvas id="gl" width="500" height="400"></canvas>
        <script>
          const gl = document.getElementById('gl').getContext('webgl2') || document.getElementById('gl').getContext('webgl');
          void gl;
        </script>
      </body></html>`);
      return;
    }
    if (p === '/report.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': MIN_PDF.length });
      res.end(MIN_PDF);
      return;
    }
    if (p === '/embed-pdf') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>PDF Viewer</title></head><body>
        <object type="application/pdf" data="/report.pdf" width="800" height="600">PDF unavailable</object>
      </body></html>`);
      return;
    }
    if (p === '/embed-tag') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Embed Viewer</title></head><body>
        <embed src="/report.pdf?v=1" width="800" height="600">
      </body></html>`);
      return;
    }
    if (p === '/script-wall') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Broken SPA</title></head><body>
        <div id="root"></div>
        <script>
          window.unsupportedProprietaryRuntime.mount('#root');
        </script>
      </body></html>`);
      return;
    }
    if (p === '/link-to-canvas') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Hub</title></head><body>
        <h1>Workspace Hub</h1>
        <p>Choose a document to launch in the visual editor.</p>
        <a href="/canvas-ui">Open Canvas Editor</a>
      </body></html>`);
      return;
    }
    if (p === '/read-storage') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const ck = req.headers.cookie || '';
      res.end(`<!doctype html><html><head><title>Storage Check</title></head><body>
        <h1>Demoted Tier 2 Page</h1>
        <p id="ck">${ck.replace(/</g, '&lt;')}</p>
        <p id="ls"></p>
        <p id="ss"></p>
        <button>Done</button>
        <script>
          document.getElementById('ls').textContent = JSON.stringify({
            from_t3: localStorage.getItem('from_t3'),
            t2_key: localStorage.getItem('t2_key'),
            clicked_on_t3: localStorage.getItem('clicked_on_t3'),
            subproc_t3_ls: localStorage.getItem('subproc_t3_ls'),
            real_chrome_ls: localStorage.getItem('real_chrome_ls'),
            real_chrome_saw_t2: localStorage.getItem('real_chrome_saw_t2'),
          });
          document.getElementById('ss').textContent = JSON.stringify({
            from_t3_ss: sessionStorage.getItem('from_t3_ss'),
            t2_sess: sessionStorage.getItem('t2_sess'),
          });
        </script>
      </body></html>`);
      return;
    }
    if (p === '/redir-to') {
      const target = u.searchParams.get('to') || '/normal';
      res.writeHead(302, { Location: target });
      res.end();
      return;
    }
    if (p === '/whoami') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cookie: req.headers.cookie || '', path: p }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
}

async function startDaemon(sock, vault, logFile, extraArgs = [], extraEnv = {}) {
  const logFd = fs.openSync(logFile, 'w');
  const env = { ...process.env, MARROW_MASTER_KEY: KEY, ...extraEnv };
  const proc = spawn(path.join(root, 'build/marrowd'), [
    '--socket', sock, '--vault', vault, '--threads', '2', '--max-workers', '8', '--settle-ms', '200',
    ...extraArgs,
  ], { env, stdio: ['ignore', logFd, logFd] });
  let exited = null;
  const done = new Promise(resolve => proc.on('exit', code => { exited = code; fs.closeSync(logFd); resolve(code); }));
  for (let i = 0; i < 120; i++) {
    if (exited !== null) throw new Error(`marrowd exited early (${exited}): ${fs.readFileSync(logFile, 'utf8')}`);
    if (fs.existsSync(sock)) break;
    await sleep(50);
  }
  if (!fs.existsSync(sock)) throw new Error('marrowd socket did not appear');
  return { proc, done, kill: sig => proc.kill(sig || 'SIGTERM') };
}

function makeCli(sock) {
  return (args, opts = {}) => new Promise(resolve => {
    const p = spawn(path.join(root, 'build/marrow'), ['--socket', sock, ...args], {
      cwd: opts.cwd || root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    p.stdout.on('data', c => { out += c; });
    p.stderr.on('data', c => { err += c; });
    if (opts.input !== undefined) p.stdin.end(opts.input); else p.stdin.end();
    p.on('close', code => {
      let json = null, errJson = null;
      try { json = JSON.parse(out.trim()); } catch {}
      try { errJson = JSON.parse(err.trim()); } catch {}
      resolve({ code, out: out.trim(), err: err.trim(), json, errJson });
    });
  });
}

(async () => {
  const siteSrv = createFixtureSite();
  await new Promise(r => siteSrv.listen(0, '127.0.0.1', r));
  const sitePort = siteSrv.address().port;
  const siteUrl = `http://127.0.0.1:${sitePort}`;

  const mock = createMockCdpServer();
  await new Promise(r => mock.server.listen(0, '127.0.0.1', r));
  const cdpUrl = `ws://127.0.0.1:${mock.server.address().port}/devtools/browser/mock`;

  // =========================================================================
  // Phase 1: Unconfigured Tier 3 — ZERO overhead, escalation_suggested fallback
  // =========================================================================
  const sock1 = path.join(dir, 'm1.sock');
  const vault1 = path.join(dir, 'v1.db');
  const log1 = path.join(dir, 'm1.log');
  let d = await startDaemon(sock1, vault1, log1, ['--auto-escalate']);
  let cli = makeCli(sock1);

  check('phase1 create profiles', (await cli(['profile', 'create', '--count', '3'])).json.count, 3);

  // Zero false positives on normal HTML, React SPA + chart canvas + stray error, WebGL fingerprint probe!
  const p1Norm = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
  check('unconfigured normal HTML has no suggestion', [p1Norm.tier <= 2, p1Norm.escalation_suggested === undefined, p1Norm.escalated === undefined], [true, true, true]);

  const p1React = (await cli(['open', 'p1', siteUrl + '/react-spa'])).json;
  check('unconfigured React SPA + chart + stray error has ZERO false positive', [p1React.tier, p1React.escalation_suggested === undefined], [2, true]);

  const p1Probe = (await cli(['open', 'p1', siteUrl + '/fp-probe'])).json;
  check('unconfigured detached WebGL probe has ZERO false positive', [p1Probe.tier, p1Probe.escalation_suggested === undefined], [2, true]);

  // Concrete walls return Tier-2 result enriched with escalation_suggested + escalation_reason (never crash!).
  const sugCanvas = (await cli(['open', 'p1', siteUrl + '/canvas-ui', '--effects'])).json;
  check('unconfigured canvas_ui returns escalation_suggested + effects', [
    sugCanvas.tier, sugCanvas.escalation_suggested, sugCanvas.escalation_reason,
    sugCanvas.effects && sugCanvas.effects.escalation && sugCanvas.effects.escalation.suggested,
    sugCanvas.effects && sugCanvas.effects.escalation && sugCanvas.effects.escalation.reason,
  ], [2, true, 'canvas_ui', true, 'canvas_ui']);

  const sugPdf = (await cli(['open', 'p1', siteUrl + '/report.pdf'])).json;
  check('unconfigured application/pdf returns escalation_suggested binary_viewer', [
    sugPdf.tier <= 2, sugPdf.escalation_suggested, sugPdf.escalation_reason,
  ], [true, true, 'binary_viewer']);

  const sugScript = (await cli(['open', 'p1', siteUrl + '/script-wall'])).json;
  check('unconfigured script wall returns escalation_suggested tier2_script_wall', [
    sugScript.tier, sugScript.escalation_suggested, sugScript.escalation_reason,
  ], [2, true, 'tier2_script_wall']);

  const sugVis = (await cli(['open', 'p1', siteUrl + '/normal', '--require-visual'])).json;
  check('unconfigured --require-visual returns escalation_suggested visual_required', [
    sugVis.tier <= 2, sugVis.escalation_suggested, sugVis.escalation_reason,
  ], [true, true, 'visual_required']);

  const sugShot = await cli(['screenshot', 'p1']);
  check('unconfigured screenshot returns clear -32021 error with escalation_suggested', [
    sugShot.code,
    sugShot.errJson && sugShot.errJson.error && sugShot.errJson.error.code,
    sugShot.errJson && sugShot.errJson.error && sugShot.errJson.error.data && sugShot.errJson.error.data.escalation_suggested,
    sugShot.errJson && sugShot.errJson.error && sugShot.errJson.error.data && sugShot.errJson.error.data.escalation_reason,
  ], [1, -32021, true, 'visual_required']);

  const st1 = (await cli(['stats'])).json;
  check('phase1 stats counts suggestions with 0 escalations and 0 demotions', [
    st1.escalations, st1.demotions, st1.escalation_suggestions,
  ], [0, 0, 5]);

  d.kill('SIGTERM');
  check('phase1 daemon stops cleanly', await d.done, 0);

  // =========================================================================
  // Phase 2: Full Policy-Driven Escalation, Vault Sync, Auto-Demotion, Speculative Guard (Mock CDP)
  // =========================================================================
  const sock2 = path.join(dir, 'm2.sock');
  const vault2 = path.join(dir, 'v2.db');
  const log2 = path.join(dir, 'm2.log');
  d = await startDaemon(sock2, vault2, log2, ['--tier3-cdp', cdpUrl, '--auto-escalate']);
  cli = makeCli(sock2);

  check('phase2 create profiles', (await cli(['profile', 'create', '--count', '3'])).json.count, 3);

  // Zero false positives even with Tier 3 configured + --auto-escalate ON!
  const n2 = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
  const r2 = (await cli(['open', 'p1', siteUrl + '/react-spa'])).json;
  const f2 = (await cli(['open', 'p1', siteUrl + '/fp-probe'])).json;
  check('normal/React/probe stay on Tier 1/2 with ZERO Tier-3 targets created', [
    n2.tier <= 2, n2.escalated === undefined,
    r2.tier, r2.escalated === undefined,
    f2.tier, f2.escalated === undefined,
    mock.state.createdTargets,
  ], [true, true, 2, true, 2, true, 0]);

  // Seed p1 Tier-2 cookies + localStorage + sessionStorage!
  const seed2 = (await cli(['open', 'p1', siteUrl + '/seed'])).json;
  check('seed stays on Tier 2', [seed2.tier, mock.state.createdTargets], [2, 0]);

  // Trigger canvas_ui (which also sets Set-Cookie: pre_t3_dirty + pre_t3_ls on Tier 2 before wall!)
  const escCanvas = (await cli(['open', 'p1', siteUrl + '/canvas-ui', '--effects'])).json;
  check('canvas_ui auto-escalates seamlessly to Tier 3 with effects', [
    escCanvas.tier,
    escCanvas.escalated,
    escCanvas.escalation_reason,
    escCanvas.effects && escCanvas.effects.escalation && escCanvas.effects.escalation.escalated,
    escCanvas.effects && escCanvas.effects.escalation && escCanvas.effects.escalation.reason,
    escCanvas.effects && escCanvas.effects.persistence && escCanvas.effects.persistence.persisted,
    mock.state.createdTargets,
  ], [3, true, 'canvas_ui', true, 'canvas_ui', true, 1]);

  // Verify ALL Tier-2 cookies (both seeded + dirty pre-handoff) and storage synced into Tier 3!
  const sentCookies = mock.state.setCookiesCalls.flat();
  const lastSawLs = mock.state.sawLocalKeys[mock.state.sawLocalKeys.length - 1] || {};
  const lastSawSs = mock.state.sawSessionKeys[mock.state.sawSessionKeys.length - 1] || {};
  check('Tier-2 cookies, localStorage, and sessionStorage flushed & synced into Tier 3', [
    sentCookies.some(c => c.name === 'tier2_cookie' && c.value === 'from_t2_seed'),
    sentCookies.some(c => c.name === 'pre_t3_dirty' && c.value === 'flushed_first'),
    lastSawLs.t2_key,
    lastSawLs.pre_t3_ls,
    lastSawSs.t2_sess,
  ], [true, true, 'from_t2_ls', 'flushed_ls', 'from_t2_ss']);

  // Standard @eN act works seamlessly on the escalated Tier-3 page!
  const actBtn = escCanvas.nodes.find(n => n.role === 'button' && n.name === 'Canvas Action');
  check('escalated snapshot exposes @eN button', Boolean(actBtn && actBtn.ref), true);
  const actRes = (await cli(['act', 'p1', 'click', actBtn.ref])).json;
  check('act click succeeds on escalated Tier-3 session', [actRes.tier, JSON.stringify(actRes).includes('Tier3 Clicked')], [3, true]);

  // Auto-demote back to Tier 2 when opening a normal non-escalated URL!
  const demoteRes = (await cli(['open', 'p1', siteUrl + '/read-storage', '--effects'])).json;
  const demoteText = JSON.stringify(demoteRes);
  check('auto-demotion returns to Tier 2, closes Tier 3 target/context, and preserves Tier-3 cookies & storage', [
    demoteRes.tier,
    demoteRes.demoted,
    demoteRes.effects && demoteRes.effects.escalation && demoteRes.effects.escalation.demoted,
    mock.state.closedTargets >= 1,
    mock.state.disposedContexts >= 1,
    demoteText.includes('t3_cookie=secret_t3_val'),
    demoteText.includes('tier2_cookie=from_t2_seed'),
    demoteText.includes('vault_synced_t3'),
    demoteText.includes('clicked_on_t3'),
    demoteText.includes('sess_from_t3'),
  ], [2, true, true, true, true, true, true, true, true, true]);

  // WebGL context attempt escalates as canvas_ui, then explicit --tier 2 demotes!
  const escGl = (await cli(['open', 'p1', siteUrl + '/webgl-ui'])).json;
  check('WebGL context attempt auto-escalates as canvas_ui', [escGl.tier, escGl.escalated, escGl.escalation_reason], [3, true, 'canvas_ui']);
  const expDem = (await cli(['open', 'p1', siteUrl + '/normal', '--tier', '2'])).json;
  check('explicit --tier 2 demotes cleanly', [expDem.tier, expDem.demoted], [2, true]);

  // binary_viewer: application/pdf, <object type="application/pdf">, <embed src="...pdf">
  const escPdf = (await cli(['open', 'p1', siteUrl + '/report.pdf'])).json;
  check('application/pdf auto-escalates as binary_viewer', [escPdf.tier, escPdf.escalated, escPdf.escalation_reason], [3, true, 'binary_viewer']);
  await cli(['open', 'p1', siteUrl + '/normal']);

  const escObj = (await cli(['open', 'p1', siteUrl + '/embed-pdf'])).json;
  check('<object type=application/pdf> auto-escalates as binary_viewer', [escObj.tier, escObj.escalated, escObj.escalation_reason], [3, true, 'binary_viewer']);
  await cli(['open', 'p1', siteUrl + '/normal']);

  const escEmb = (await cli(['open', 'p1', siteUrl + '/embed-tag'])).json;
  check('<embed src=.pdf> auto-escalates as binary_viewer', [escEmb.tier, escEmb.escalated, escEmb.escalation_reason], [3, true, 'binary_viewer']);
  await cli(['open', 'p1', siteUrl + '/normal']);

  // tier2_script_wall: uncaught script error leaving empty #root!
  const escWall = (await cli(['open', 'p1', siteUrl + '/script-wall'])).json;
  check('tier2_script_wall auto-escalates on fatal empty-root error', [escWall.tier, escWall.escalated, escWall.escalation_reason], [3, true, 'tier2_script_wall']);
  await cli(['open', 'p1', siteUrl + '/normal']);

  // visual_required via screenshot on Tier-2 profile!
  const shot2Path = path.join(dir, 'auto-shot.png');
  const shot2 = (await cli(['screenshot', 'p1', '--out', shot2Path, '--effects'])).json;
  check('screenshot on Tier-2 auto-escalates as visual_required and writes mode 0600 PNG', [
    shot2.ok, shot2.tier, shot2.escalated, shot2.escalation_reason,
    shot2.effects && shot2.effects.escalation && shot2.effects.escalation.reason,
    fs.readFileSync(shot2Path).equals(PNG_BYTES),
    (fs.statSync(shot2Path).mode & 0o777).toString(8),
  ], [true, 3, true, 'visual_required', 'visual_required', true, '600']);

  // Demote, then visual_required via open --require-visual!
  await cli(['open', 'p1', siteUrl + '/normal']);
  const reqVis = (await cli(['open', 'p1', siteUrl + '/normal', '--require-visual'])).json;
  check('open --require-visual escalates as visual_required', [reqVis.tier, reqVis.escalated, reqVis.escalation_reason], [3, true, 'visual_required']);

  // Demote to /link-to-canvas, click link -> act seamlessly escalates on navigation into canvas wall!
  const hubOpen = (await cli(['open', 'p1', siteUrl + '/link-to-canvas'])).json;
  const linkRef = hubOpen.nodes.find(n => n.role === 'link');
  const actEsc = (await cli(['act', 'p1', 'click', linkRef.ref])).json;
  check('act click navigating to canvas-ui auto-escalates seamlessly', [actEsc.tier, actEsc.escalated, actEsc.escalation_reason], [3, true, 'canvas_ui']);

  // Speculative readonly & offline branches MUST NEVER escalate to Tier 3 (-32015)!
  await cli(['open', 'p1', siteUrl + '/normal']);
  const targetsBeforeSpec = mock.state.createdTargets;
  const fRo = (await cli(['checkpoint', 'fork', 'p1', '--into', 'spec_ro', '--speculative', '--net-policy', 'readonly'])).json;
  const fOff = (await cli(['checkpoint', 'fork', 'p1', '--into', 'spec_off', '--speculative', '--net-policy', 'offline'])).json;
  check('created speculative readonly & offline branches', [fRo.speculative, fRo.net_policy, fOff.speculative, fOff.net_policy], [true, 'readonly', true, 'offline']);

  const roNorm = await cli(['open', 'spec_ro', siteUrl + '/normal']);
  check('speculative readonly opens normal Tier-2 page cleanly', [roNorm.code, roNorm.json && roNorm.json.tier <= 2], [0, true]);

  const roCanvas = await cli(['open', 'spec_ro', siteUrl + '/canvas-ui']);
  const roVis = await cli(['open', 'spec_ro', siteUrl + '/normal', '--require-visual']);
  const roShot = await cli(['screenshot', 'spec_ro']);
  const offVis = await cli(['open', 'spec_off', siteUrl + '/normal', '--require-visual']);
  const offShot = await cli(['screenshot', 'spec_off']);
  check('speculative readonly/offline NEVER escalate to Tier 3 (-32015) and spawn 0 Tier-3 targets', [
    roCanvas.errJson && roCanvas.errJson.error && roCanvas.errJson.error.code,
    roVis.errJson && roVis.errJson.error && roVis.errJson.error.code,
    roShot.errJson && roShot.errJson.error && roShot.errJson.error.code,
    offVis.errJson && offVis.errJson.error && offVis.errJson.error.code,
    offShot.errJson && offShot.errJson.error && offShot.errJson.error.code,
    mock.state.createdTargets - targetsBeforeSpec,
  ], [-32015, -32015, -32015, -32015, -32015, 0]);

  await cli(['checkpoint', 'discard', 'spec_ro']);
  await cli(['checkpoint', 'discard', 'spec_off']);

  const st2 = (await cli(['stats'])).json;
  check('phase2 stats accurately counts escalations and demotions', [
    st2.escalations >= 9, st2.demotions >= 9, st2.escalation_suggestions,
  ], [true, true, 0]);

  d.kill('SIGTERM');
  check('phase2 daemon stops cleanly', await d.done, 0);

  // Restart WITHOUT Tier 3 -> verify AES-256-GCM vault persisted all Tier-2 & Tier-3 state!
  const sock2b = path.join(dir, 'm2b.sock');
  const log2b = path.join(dir, 'm2b.log');
  d = await startDaemon(sock2b, vault2, log2b);
  cli = makeCli(sock2b);
  const whoAfter = (await cli(['fetch', 'p1', 'GET', siteUrl + '/whoami'])).json;
  const lsAfter = (await cli(['act', 'p1', 'eval', 'localStorage.getItem("from_t3")'])).json;
  check('vault persisted bidirectional Tier-2/Tier-3 cookies & localStorage across restart', [
    JSON.parse(whoAfter.body).cookie.includes('t3_cookie=secret_t3_val'),
    JSON.parse(whoAfter.body).cookie.includes('tier2_cookie=from_t2_seed'),
    JSON.parse(whoAfter.body).cookie.includes('pre_t3_dirty=flushed_first'),
    lsAfter.value,
  ], [true, true, true, 'vault_synced_t3']);
  d.kill('SIGTERM');
  check('phase2b daemon stops cleanly', await d.done, 0);

  // Verify encrypted vault & logs contain ZERO plaintext cookie/storage secrets!
  const rawVault2 = fs.readFileSync(vault2, 'latin1');
  const allLogs2 = fs.readFileSync(log2, 'latin1') + fs.readFileSync(log2b, 'latin1');
  check('AES-256-GCM vault & logs contain ZERO plaintext secrets', [
    rawVault2.includes('secret_t3_val'),
    rawVault2.includes('vault_synced_t3'),
    rawVault2.includes('from_t2_seed'),
    allLogs2.includes('secret_t3_val'),
    allLogs2.includes(KEY),
  ], [false, false, false, false, false]);

  // =========================================================================
  // Phase 3: Subprocess Auto-Demotion (0 Leaked Processes), Per-Call --tier auto-escalate,
  //          MCP auto_escalate, MARROW_ESCALATE_DOMAINS, and --no-auto-demote
  // =========================================================================
  const fakeBin = path.join(dir, 'fake-tier3');
  const recPath = path.join(dir, 'fake-rec.json');
  writeFakeBrowser(fakeBin, recPath);

  const sock3 = path.join(dir, 'm3.sock');
  const vault3 = path.join(dir, 'v3.db');
  const log3 = path.join(dir, 'm3.log');
  // Daemon WITHOUT --auto-escalate: opt-in per-call --tier auto-escalate + MCP!
  d = await startDaemon(sock3, vault3, log3, ['--tier3-bin', fakeBin]);
  cli = makeCli(sock3);
  await cli(['profile', 'create', '--count', '2']);

  // Opt-in check: plain open on canvas-ui does NOT escalate when daemon --auto-escalate is off!
  const plainCanvas = (await cli(['open', 'p1', siteUrl + '/canvas-ui'])).json;
  check('opt-in guard: without --auto-escalate, plain open stays Tier 2 and spawns 0 processes', [
    plainCanvas.tier, plainCanvas.escalated === undefined, fs.existsSync(recPath),
  ], [2, true, false]);

  // Per-call --tier auto-escalate escalates and spawns subprocess!
  const perCall = (await cli(['open', 'p1', siteUrl + '/canvas-ui', '--tier', 'auto-escalate'])).json;
  const recSub1 = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  check('per-call --tier auto-escalate spawns Tier 3 subprocess cleanly', [
    perCall.tier, perCall.escalated, perCall.escalation_reason,
    pidAlive(recSub1.pid), fs.existsSync(recSub1.udd),
  ], [3, true, 'canvas_ui', true, true]);

  // Auto-demote on subsequent open to /read-storage -> MUST reap child PID & remove temp dir!
  const demSub = (await cli(['open', 'p1', siteUrl + '/read-storage'])).json;
  await sleep(100);
  const recSub1After = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  check('auto-demotion reaps Tier-3 subprocess (0 leaked processes), removes temp dir, syncs state', [
    demSub.tier, demSub.demoted,
    recSub1After.sigterm,
    pidAlive(recSub1.pid),
    fs.existsSync(recSub1.udd),
    JSON.stringify(demSub).includes('sub_t3_ck=subproc_cookie_v'),
    JSON.stringify(demSub).includes('alive_after_demote'),
  ], [2, true, true, false, false, true, true]);

  // MCP per-call auto_escalate on open & screenshot!
  const mcpShot = path.join(dir, 'mcp-auto-shot.png');
  const mcpRaw = await cli(['mcp'], {
    input: [
      '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p2', url: siteUrl + '/normal' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'screenshot', arguments: { profile: 'p2', out: mcpShot, auto_escalate: true } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p2', url: siteUrl + '/normal', format: 'json' } } }),
    ].join('\n') + '\n',
  });
  const mcpMsgs = mcpRaw.out.split('\n').map(JSON.parse);
  const byId = id => mcpMsgs.find(m => m.id === id);
  const mcpShotRes = JSON.parse(byId(2).result.content[0].text);
  const mcpDemRes = JSON.parse(byId(3).result.content[0].text);
  await sleep(100);
  const recMcpAfter = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  check('MCP per-call screenshot auto_escalate + subsequent auto-demotion with 0 leaked processes', [
    mcpShotRes.ok, mcpShotRes.tier, mcpShotRes.escalated, mcpShotRes.escalation_reason,
    fs.existsSync(mcpShot), (fs.statSync(mcpShot).mode & 0o777).toString(8),
    mcpDemRes.tier <= 2, mcpDemRes.demoted,
    pidAlive(recMcpAfter.pid),
  ], [true, 3, true, 'visual_required', true, '600', true, true, false]);

  d.kill('SIGTERM');
  check('phase3 daemon stops cleanly', await d.done, 0);

  // MARROW_ESCALATE_DOMAINS + MARROW_AUTO_ESCALATE=1 + --no-auto-demote!
  const sock3b = path.join(dir, 'm3b.sock');
  const log3b = path.join(dir, 'm3b.log');
  d = await startDaemon(sock3b, vault3, log3b, ['--tier3-bin', fakeBin, '--no-auto-demote'], {
    MARROW_AUTO_ESCALATE: '1',
    MARROW_ESCALATE_DOMAINS: `127.0.0.1:${sitePort},*.canvas-example.test`,
  });
  cli = makeCli(sock3b);
  const domRes = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
  const recDom = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  check('MARROW_ESCALATE_DOMAINS escalates normal URL immediately with domain_rule', [
    domRes.tier, domRes.escalated, domRes.escalation_reason, pidAlive(recDom.pid),
  ], [3, true, 'domain_rule', true]);

  // Explicit --tier 2 STILL demotes even when --no-auto-demote and domain rule are set!
  const forceDem = (await cli(['open', 'p1', siteUrl + '/normal', '--tier', '2'])).json;
  await sleep(100);
  check('explicit --tier 2 overrides --no-auto-demote and reaps subprocess', [
    forceDem.tier, forceDem.demoted, pidAlive(recDom.pid),
  ], [2, true, false]);

  // Redirect from non-matching origin into MARROW_ESCALATE_DOMAINS also triggers domain_rule!
  const redirSrv = http.createServer((req, res) => {
    res.writeHead(302, { Location: siteUrl + '/normal' });
    res.end();
  });
  await new Promise(r => redirSrv.listen(0, '127.0.0.1', r));
  const redirUrl = `http://127.0.0.1:${redirSrv.address().port}/go`;
  const redirRes = (await cli(['open', 'p1', redirUrl])).json;
  check('redirect into MARROW_ESCALATE_DOMAINS triggers domain_rule escalation', [
    redirRes.tier, redirRes.escalated, redirRes.escalation_reason,
  ], [3, true, 'domain_rule']);
  redirSrv.close();

  d.kill('SIGTERM');
  check('phase3b daemon stops cleanly', await d.done, 0);

  // =========================================================================
  // Phase 4: Real Local Headless Chromium (/usr/local/bin/chrome-headless-shell)
  // =========================================================================
  if (fs.existsSync(REAL_CHROME)) {
    const sock4 = path.join(dir, 'm4.sock');
    const vault4 = path.join(dir, 'v4.db');
    const log4 = path.join(dir, 'm4.log');
    d = await startDaemon(sock4, vault4, log4, ['--tier3-bin', REAL_CHROME, '--auto-escalate'], {
      MARROW_TIER3_NO_SANDBOX: '1',
    });
    cli = makeCli(sock4);
    await cli(['profile', 'create', '--count', '2']);

    // 1. Seed Tier 2 cookies & localStorage (0 Chromium processes launched!)
    const rcSeed = (await cli(['open', 'p1', siteUrl + '/seed'])).json;
    check('real-chrome: Tier 2 seed runs with 0 Chromium processes', [
      rcSeed.tier, countChildProcs(d.proc.pid, 'chrome'),
    ], [2, 0]);

    // 2. Canvas UI auto-escalates to REAL Headless Chromium!
    const rcCanvas = (await cli(['open', 'p1', siteUrl + '/canvas-ui', '--effects'])).json;
    check('real-chrome: canvas-ui auto-escalates to real Chromium', [
      rcCanvas.tier, rcCanvas.escalated, rcCanvas.escalation_reason,
      countChildProcs(d.proc.pid, 'chrome') >= 1,
    ], [3, true, 'canvas_ui', true]);

    // 3. Real PNG screenshot from REAL Chromium (valid PNG magic, > 200 bytes, mode 0600)!
    const realShot1 = path.join(dir, 'real-chrome-1.png');
    const rcShot1 = (await cli(['screenshot', 'p1', '--out', realShot1])).json;
    const png1 = fs.existsSync(realShot1) ? fs.readFileSync(realShot1) : Buffer.alloc(0);
    check('real-chrome: screenshot captures real valid PNG (mode 0600)', [
      rcShot1.ok, rcShot1.tier,
      png1.length > 200,
      png1.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      (fs.statSync(realShot1).mode & 0o777).toString(8),
    ], [true, 3, true, true, '600']);

    // 4. Auto-demote to Tier 2 -> verify bidirectional sync with REAL Chromium + 0 leaked Chromium processes!
    const rcDem = (await cli(['open', 'p1', siteUrl + '/read-storage'])).json;
    await sleep(150);
    const rcDemStr = JSON.stringify(rcDem);
    check('real-chrome: auto-demote preserves real Chromium cookies/localStorage & leaks 0 processes', [
      rcDem.tier, rcDem.demoted,
      rcDemStr.includes('real_chrome_ck=chrome_val'),
      rcDemStr.includes('from_real_chromium'),
      rcDemStr.includes('real_chrome_saw_t2'),
      countChildProcs(d.proc.pid, 'chrome'),
    ], [2, true, true, true, true, 0]);

    // 5. Screenshot directly from Tier 2 -> auto-escalates to REAL Chromium as visual_required!
    const realShot2 = path.join(dir, 'real-chrome-2.png');
    const rcShot2 = (await cli(['screenshot', 'p1', '--out', realShot2])).json;
    const png2 = fs.existsSync(realShot2) ? fs.readFileSync(realShot2) : Buffer.alloc(0);
    check('real-chrome: Tier-2 screenshot auto-escalates as visual_required and writes real PNG', [
      rcShot2.ok, rcShot2.tier, rcShot2.escalated, rcShot2.escalation_reason,
      png2.length > 200,
      png2.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ], [true, 3, true, 'visual_required', true, true]);

    // 6. Auto-demote on /normal, then /embed-pdf (binary_viewer) and /script-wall (tier2_script_wall)
    //    auto-escalate on real chrome-headless-shell and auto-demote with 0 leaked processes!
    //    (Note: chrome-headless-shell lacks full Chrome's bundled PDFium viewer extension for top-level
    //    application/pdf, which is verified in Phase 2; embedded <object type="application/pdf"> exercises
    //    real binary_viewer handoff end-to-end here.)
    const rcDem2 = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
    await sleep(150);
    const rcEmbed = (await cli(['open', 'p1', siteUrl + '/embed-pdf'])).json;
    const rcDem3 = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
    await sleep(150);
    const rcWall = (await cli(['open', 'p1', siteUrl + '/script-wall'])).json;
    const rcDem4 = (await cli(['open', 'p1', siteUrl + '/normal'])).json;
    await sleep(150);
    check('real-chrome: binary_viewer & tier2_script_wall escalate and auto-demote with 0 leaked processes', [
      rcDem2 && rcDem2.demoted,
      rcEmbed && rcEmbed.tier, rcEmbed && rcEmbed.escalated, rcEmbed && rcEmbed.escalation_reason,
      rcDem3 && rcDem3.demoted,
      rcWall && rcWall.tier, rcWall && rcWall.escalated, rcWall && rcWall.escalation_reason,
      rcDem4 && rcDem4.demoted,
      countChildProcs(d.proc.pid, 'chrome'),
    ], [true, 3, true, 'binary_viewer', true, 3, true, 'tier2_script_wall', true, 0]);

    d.kill('SIGTERM');
    check('phase4 real-chrome daemon stops cleanly', await d.done, 0);
  } else {
    console.error(`NOTE: ${REAL_CHROME} not present; skipping Phase 4 real Chromium check`);
  }

  mock.server.close();
  siteSrv.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad, real_chromium: fs.existsSync(REAL_CHROME) }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL escalate gate crashed:', e);
  process.exit(1);
});
