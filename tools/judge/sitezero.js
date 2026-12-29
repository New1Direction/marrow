// Phase 9 Track 2 (`sitezero`) deterministic verification gate & negative controls.
'use strict';

const fs = require('fs');
const http = require('http');
const net = require('net');
const tls = require('tls');
const { spawn, spawnSync } = require('child_process');

const dir = process.argv[2];
if (!dir) { console.error('usage: sitezero.js DIR'); process.exit(2); }
const root = __dirname + '/../..';
const MASTER_KEY = 'sitezero-gate-master-key-01';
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
  const seeded = spawnSync(`${root}/build/seed`, [vault, '35'], { env, encoding: 'utf8' });
  if (seeded.status !== 0) throw new Error(`seed failed: ${seeded.stderr}`);
  const logPath = `${dir}/${name}.log`;
  const log = fs.openSync(logPath, 'w');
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

// ---- Raw TLS HTTP/2 Server for exact SETTINGS_HEADER_TABLE_SIZE=0 & GOAWAY testing ----
function h2Frame(type, flags, stream, payload = Buffer.alloc(0)) {
  const hdr = Buffer.alloc(9);
  hdr[0] = (payload.length >> 16) & 255;
  hdr[1] = (payload.length >> 8) & 255;
  hdr[2] = payload.length & 255;
  hdr[3] = type;
  hdr[4] = flags;
  hdr.writeUInt32BE(stream & 0x7fffffff, 5);
  return Buffer.concat([hdr, payload]);
}

function readHpackInt(buf, state, bits) {
  const mask = (1 << bits) - 1;
  let v = buf[state.at++] & mask;
  if (v < mask) return v;
  let shift = 0;
  for (;;) {
    const b = buf[state.at++];
    v += (b & 127) << shift;
    shift += 7;
    if ((b & 128) === 0) break;
  }
  return v;
}

const STATIC_NAMES = [
  '', ':authority', ':method', ':method', ':path', ':path', ':scheme', ':scheme',
  ':status', ':status', ':status', ':status', ':status', ':status', ':status',
  'accept-charset', 'accept-encoding', 'accept-language', 'accept-ranges', 'accept',
];

function decodeSimpleHpack(buf) {
  const st = { at: 0 };
  let sawTableZeroUpdate = false;
  const headers = {};
  while (st.at < buf.length) {
    const c = buf[st.at];
    if (c & 0x80) {
      const idx = readHpackInt(buf, st, 7);
      if (idx === 2) headers[':method'] = 'GET';
      else if (idx === 3) headers[':method'] = 'POST';
      else if (idx === 4) headers[':path'] = '/';
      else if (idx === 6) headers[':scheme'] = 'http';
      else if (idx === 7) headers[':scheme'] = 'https';
    } else if ((c & 0xe0) === 0x20) {
      const sz = readHpackInt(buf, st, 5);
      if (sz === 0) sawTableZeroUpdate = true;
    } else {
      const bits = (c & 0x40) ? 6 : 4;
      const idx = readHpackInt(buf, st, bits);
      let name;
      if (idx === 0) {
        const nlen = readHpackInt(buf, st, 7);
        name = buf.subarray(st.at, st.at + nlen).toString('utf8');
        st.at += nlen;
      } else {
        name = STATIC_NAMES[idx] || `idx-${idx}`;
      }
      const vlen = readHpackInt(buf, st, 7);
      const val = buf.subarray(st.at, st.at + vlen).toString('utf8');
      st.at += vlen;
      headers[name] = val;
    }
  }
  return { headers, sawTableZeroUpdate };
}

function encodeH2Status(status, bodyStr) {
  // :status literal or indexed (200 -> 0x88) + content-type text/plain
  const out = [];
  if (status === 200) out.push(0x88);
  else {
    const s = Buffer.from(String(status));
    out.push(0x08, s.length, ...s);
  }
  const ct = Buffer.from('text/plain');
  out.push(0x0f, 31 - 15, ct.length, ...ct);
  return { hdrBlock: Buffer.from(out), body: Buffer.from(bodyStr || '', 'utf8') };
}

function startRawH2Server(key, cert) {
  const stats = {
    totalConns: 0,
    tableZeroUpdateSeen: 0,
    pathHits: new Map(), // path -> [{ connId, streamId, method }]
    goawaySentPaths: new Set(),
  };

  const server = tls.createServer({ key, cert, ALPNProtocols: ['h2'] }, sock => {
    const connId = ++stats.totalConns;
    let buf = Buffer.alloc(0);
    let prefaceDone = false;
    let lastProcessedStream = 0;

    // Immediately send SETTINGS(HEADER_TABLE_SIZE=0, MAX_CONCURRENT_STREAMS=100)
    const setPayload = Buffer.alloc(12);
    setPayload.writeUInt16BE(1, 0); setPayload.writeUInt32BE(0, 2);
    setPayload.writeUInt16BE(3, 6); setPayload.writeUInt32BE(100, 8);
    sock.write(h2Frame(4, 0, 0, setPayload));

    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!prefaceDone) {
        if (buf.length < 24) return;
        if (buf.subarray(0, 24).toString('latin1') !== 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n') {
          sock.destroy();
          return;
        }
        buf = buf.subarray(24);
        prefaceDone = true;
      }
      while (buf.length >= 9) {
        const len = (buf[0] << 16) | (buf[1] << 8) | buf[2];
        if (buf.length < 9 + len) break;
        const type = buf[3], flags = buf[4], sid = buf.readUInt32BE(5) & 0x7fffffff;
        const p = buf.subarray(9, 9 + len);
        buf = buf.subarray(9 + len);

        if (type === 4 && !(flags & 1)) {
          sock.write(h2Frame(4, 1, 0));
        } else if (type === 1) {
          const dec = decodeSimpleHpack(p);
          if (dec.sawTableZeroUpdate) stats.tableZeroUpdateSeen++;
          const method = dec.headers[':method'] || 'GET';
          const reqPath = dec.headers[':path'] || '/';
          if (!stats.pathHits.has(reqPath)) stats.pathHits.set(reqPath, []);
          stats.pathHits.get(reqPath).push({ connId, streamId: sid, method, sawTableZeroUpdate: dec.sawTableZeroUpdate });

          // Strict RFC 7541 §4.2 check on /check-table-zero (stream > 1 MUST send table size 0 update)
          if (reqPath === '/check-table-zero' && sid > 1 && !dec.sawTableZeroUpdate) {
            const ga = Buffer.alloc(8);
            ga.writeUInt32BE(lastProcessedStream, 0);
            ga.writeUInt32BE(9, 4); // COMPRESSION_ERROR
            sock.write(h2Frame(7, 0, 0, ga));
            sock.end();
            return;
          }

          // Always send GOAWAY on /double-goaway regardless of connection!
          if (reqPath === '/double-goaway') {
            const ga = Buffer.alloc(8);
            ga.writeUInt32BE(0, 0);
            ga.writeUInt32BE(0, 4);
            sock.write(h2Frame(7, 0, 0, ga));
            sock.end();
            return;
          }

          // For /goaway-* and /no-retry-*, send GOAWAY(last_stream_id=lastProcessedStream, NO_ERROR)
          // when arriving on a reused pooled stream (sid > 1) on the first encounter!
          if ((reqPath.startsWith('/goaway-') || reqPath.startsWith('/no-retry-')) && sid > 1) {
            stats.goawaySentPaths.add(reqPath);
            const ga = Buffer.alloc(8);
            ga.writeUInt32BE(lastProcessedStream, 0);
            ga.writeUInt32BE(0, 4); // NO_ERROR
            sock.write(h2Frame(7, 0, 0, ga));
            sock.end();
            return;
          }

          lastProcessedStream = sid;
          const bodyStr = `ok:${method}:${reqPath}:conn=${connId}:sid=${sid}:tzu=${dec.sawTableZeroUpdate}`;
          const resp = encodeH2Status(200, bodyStr);
          if (method === 'HEAD') {
            sock.write(h2Frame(1, 5, sid, resp.hdrBlock));
          } else {
            sock.write(h2Frame(1, 4, sid, resp.hdrBlock));
            sock.write(h2Frame(0, 1, sid, resp.body));
          }
        }
      }
    });
    sock.on('error', () => {});
  });

  return { server, stats };
}

// ---- Raw HTTP/1.1 Keep-Alive Pre-Header Close Server ----
function startStaleH1Server() {
  const stats = { getHits: 0, postHits: 0, conns: 0 };
  const server = net.createServer(sock => {
    const connId = ++stats.conns;
    let reqCount = 0;
    let buf = '';
    sock.on('data', chunk => {
      buf += chunk.toString('latin1');
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      const head = buf.slice(0, idx);
      buf = buf.slice(idx + 4);
      const [method, url] = head.split('\r\n')[0].split(' ');
      reqCount++;
      if (url === '/h1-warm') {
        const b = `warm:${connId}`;
        sock.write(`HTTP/1.1 200 OK\r\nContent-Length: ${b.length}\r\nConnection: keep-alive\r\n\r\n${b}`);
        return;
      }
      if (url === '/h1-after-close') {
        stats.getHits++;
        if (reqCount > 1) {
          // Simulate server closing pooled keep-alive socket right before sending headers!
          sock.destroy();
          return;
        }
        const b = `fresh-get:${connId}`;
        sock.write(`HTTP/1.1 200 OK\r\nContent-Length: ${b.length}\r\nConnection: keep-alive\r\n\r\n${b}`);
        return;
      }
      if (url === '/h1-post-close') {
        stats.postHits++;
        // Close pooled socket before headers on POST -> MUST NOT RETRY!
        sock.destroy();
        return;
      }
      sock.write('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
    });
    sock.on('error', () => {});
  });
  return { server, stats };
}

// ---- Fixture HTTP Server for Web Platform APIs, Canvas Escalation & 4-Way Concurrent Heavy SPAs ----
function makeHeavyPage(id, mbLive) {
  const chunks = Math.floor((mbLive * 1024) / 64);
  return `<!doctype html><html><head><title>Heavy ${id}</title></head><body>
    <h1 id="out">loading</h1>
    <script>
      window.__data = [];
      var unit = 'Z'.repeat(1024);
      var blk = '';
      for (var j = 0; j < 64; j++) blk += unit;
      for (var i = 0; i < ${chunks}; i++) window.__data.push(blk.slice(0, 65500) + ':${id}:' + i);
      document.getElementById('out').textContent = 'heavy-ok:${id}:' + window.__data.length;
    </script>
  </body></html>`;
}

const WEB_API_HTML = `<!doctype html><html><head><title>SiteZero WebAPI</title><style id="dynSt">body { margin: 0; }</style></head><body>
  <div id="styled" style="color: crimson; padding-left: 8px;">styled</div>
  <div id="cssTarget"></div>
  <div id="obs" style="width: 150px; height: 80px;">obs</div>
  <input id="fileIn" type="file">
  <video id="vid" src="/sample.mp4"></video>
  <canvas id="cv" width="400" height="200"></canvas>
  <iframe id="ifr" srcdoc="<script>window.__frameCheck = JSON.stringify({ docProto: typeof window.Document.prototype.createElement, elProto: typeof window.Element.prototype.getAttribute, scriptProto: 'src' in window.HTMLScriptElement.prototype, dateOk: new window.Date(0).getTime() === 0, noLeak: typeof window.__topSecret === 'undefined' });</script>"></iframe>
  <script>
    window.__topSecret = 'do-not-leak';
    window.__done = false;
    (async () => {
      const r = {};
      // 1. CSSStyleDeclaration + Vue-style Symbol setter
      const el = document.getElementById('styled');
      const sym = Symbol('_vsh');
      el.style[sym] = 'hidden-marker';
      r.cssDecl = el.style instanceof CSSStyleDeclaration && getComputedStyle(el) instanceof CSSStyleDeclaration;
      r.styleSym = el.style[sym] === 'hidden-marker';
      let badCss = false;
      try { new CSSStyleDeclaration(); } catch (e) { badCss = e instanceof TypeError; }
      r.cssIllegal = badCss;

      // 2. TextEncoderStream & TextDecoderStream
      const enc = new TextEncoderStream();
      const dec = new TextDecoderStream('utf-8', { fatal: true });
      const pipeDone = (async () => {
        const w = enc.writable.getWriter();
        await w.write('Planet\\uD83D');
        await w.write('\\uDE80Scale');
        await w.close();
      })();
      const reader = enc.readable.pipeThrough(dec).getReader();
      let streamed = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        streamed += value;
      }
      await pipeDone;
      r.textStreams = streamed === 'Planet\\uD83D\\uDE80Scale' && enc.encoding === 'utf-8' && dec.encoding === 'utf-8';
      let fatalBad = false;
      try {
        const bd = new TextDecoderStream('utf-8', { fatal: true });
        const bw = bd.writable.getWriter();
        await bw.write(new Uint8Array([0xFF, 0xFE]));
        await bw.close();
      } catch (e) { fatalBad = e instanceof TypeError; }
      r.textDecoderFatal = fatalBad;

      // 3. IntersectionObserverEntry, ResizeObserverEntry, MutationRecord
      r.obsProtos = ('intersectionRatio' in IntersectionObserverEntry.prototype)
        && ('contentRect' in ResizeObserverEntry.prototype)
        && ('addedNodes' in MutationRecord.prototype);
      const obsEl = document.getElementById('obs');
      r.ioEntry = await new Promise(res => new IntersectionObserver(es => res(es[0] instanceof IntersectionObserverEntry)).observe(obsEl));
      r.roEntry = await new Promise(res => new ResizeObserver(es => res(es[0] instanceof ResizeObserverEntry)).observe(obsEl));
      r.mrEntry = await new Promise(res => {
        const mo = new MutationObserver(ms => res(ms[0] instanceof MutationRecord));
        mo.observe(obsEl, { attributes: true });
        obsEl.setAttribute('data-ping', '1');
      });

      // 4. FileList & DataTransfer & DragEvent
      const fi = document.getElementById('fileIn');
      const dt = new DataTransfer();
      dt.setData('text', 'drag-payload');
      dt.items.add(new File(['hello'], 'doc.txt', { type: 'text/plain' }));
      fi.files = dt.files;
      const de = new DragEvent('drop', { dataTransfer: dt });
      let badFl = false;
      try { fi.files = []; } catch (e) { badFl = e instanceof TypeError; }
      r.fileTransfer = (fi.files instanceof FileList) && fi.files.length === 1 && fi.files[0].name === 'doc.txt'
        && fi.value === 'C:\\\\fakepath\\\\doc.txt' && dt.getData('text/plain') === 'drag-payload'
        && de.dataTransfer === dt && badFl;

      // 5. Audio & HTMLMediaElement
      const audio = new Audio('/track.mp3');
      audio.currentTime = 4.5;
      audio.volume = 0.25;
      audio.muted = true;
      await audio.play();
      const wasPlaying = !audio.paused;
      audio.pause();
      const vid = document.getElementById('vid');
      vid.currentTime = 2;
      let badVol = false;
      try { audio.volume = 1.5; } catch (e) { badVol = e instanceof DOMException; }
      r.mediaOk = (audio instanceof HTMLAudioElement) && (audio instanceof HTMLMediaElement)
        && wasPlaying && audio.paused && audio.currentTime === 4.5 && audio.volume === 0.25
        && audio.muted === true && Number.isNaN(audio.duration) && audio.readyState === 0
        && vid.currentTime === 2 && badVol;

      // 6. ImageData & Headless Canvas 2D Context
      const cv = document.getElementById('cv');
      const ctx = cv.getContext('2d');
      ctx.save();
      ctx.translate(5, 10);
      ctx.scale(2, 2);
      ctx.font = 'bold 20px sans-serif';
      ctx.textBaseline = 'top';
      ctx.clearRect(0, 0, 400, 200);
      ctx.fillRect(0, 0, 50, 50);
      const tHi = ctx.measureText('Hello');
      const tEm = ctx.measureText('😀');
      const tr1 = ctx.getTransform();
      ctx.restore();
      const tr2 = ctx.getTransform();
      const id = new ImageData(4, 2);
      ctx.putImageData(id, 0, 0);
      const id2 = ctx.getImageData(0, 0, 2, 2);
      let badImg = false;
      try { new ImageData(0, 5); } catch (e) { badImg = e instanceof DOMException; }
      r.canvas2d = (ctx instanceof CanvasRenderingContext2D)
        && tr1.a === 2 && tr1.e === 5 && tr1.f === 10 && tr2.isIdentity
        && tHi.width > 30 && tEm.width > 20 && id.data.length === 32 && id2.data.length === 16
        && cv.toDataURL().startsWith('data:image/png;base64,') && cv.getContext('webgl') === null && badImg;

      // 7. FrameWindow intrinsics
      const fw = document.getElementById('ifr').contentWindow;
      r.frameDirect = typeof fw.Document.prototype.createElement === 'function'
        && typeof fw.Element.prototype.getAttribute === 'function'
        && typeof fw.Date === 'function'
        && typeof fw.__topSecret === 'undefined';
      r.frameInside = JSON.parse(fw.__frameCheck || '{}');

      // 8. Pure-Blood O(1) style.sheet (2200 insertRules, 0 textContent bloat) + layout reflection
      const st = document.getElementById('dynSt');
      const sh = st.sheet;
      for (let i = 0; i < 2200; i++) sh.insertRule('.s' + i + ' { padding: 1px; color: #222; }', sh.cssRules.length);
      sh.insertRule('#cssTarget { width: 111px; height: 44px; }', sh.cssRules.length);
      const tRect = document.getElementById('cssTarget').getBoundingClientRect();
      r.styleSheetO1 = (sh instanceof CSSStyleSheet) && sh.ownerNode === st && sh.cssRules.length === 2202
        && st.textContent.length < 100 && tRect.width === 111 && tRect.height === 44;

      // 9. console.assert, primordial TextDecoder under String.prototype.toLowerCase hook, navigator.locks, OffscreenCanvas
      console.assert(true, 'silent');
      const origLower = String.prototype.toLowerCase;
      let tdResilient = false;
      try {
        String.prototype.toLowerCase = function() { return undefined; };
        tdResilient = new TextDecoder().decode(new Uint8Array([111, 107])) === 'ok';
      } finally {
        String.prototype.toLowerCase = origLower;
      }
      const lockVal = await navigator.locks.request('sz-lock', async l => l.name + ':' + l.mode);
      const oc = new OffscreenCanvas(200, 100);
      const octx = oc.getContext('2d');
      octx.font = '16px sans-serif';
      const ocBlob = await oc.convertToBlob({ type: 'image/png' });
      r.platformExtras = typeof console.assert === 'function' && tdResilient && lockVal === 'sz-lock:exclusive'
        && (oc instanceof OffscreenCanvas) && (octx instanceof CanvasRenderingContext2D)
        && octx.measureText('Stripe').width > 25 && ocBlob.type === 'image/png';

      window.__res = r;
      window.__done = true;
    })();
  </script>
</body></html>`;

const CANVAS_UI_APP_HTML = `<!doctype html><html><head><title>Canvas App</title></head><body>
  <canvas id="stage" width="800" height="600"></canvas>
  <script>
    const c = document.getElementById('stage');
    const ctx = c.getContext('2d');
    ctx.scale(2, 2);
    ctx.fillStyle = '#336699';
    ctx.fillRect(0, 0, 400, 300);
    ctx.font = '16px sans-serif';
    ctx.fillText('Interactive Canvas', 10, 20);
  </script>
</body></html>`;

const NORMAL_CHART_HTML = `<!doctype html><html><head><title>Dashboard</title></head><body>
  <nav><a href="/home">Home</a><a href="/reports">Reports</a></nav>
  <main>
    <h1>Quarterly Metrics Dashboard</h1>
    <p>Detailed summary of revenue, traffic, conversion rates, latency percentiles, and customer retention across all regions.</p>
    <button id="b1">Refresh</button><button id="b2">Export</button><button id="b3">Filter</button>
    <canvas id="chart" width="600" height="300"></canvas>
  </main>
  <script>
    const ctx = document.getElementById('chart').getContext('2d');
    ctx.fillRect(0, 0, 100, 100);
  </script>
</body></html>`;

(async () => {
  const key = fs.readFileSync(`${dir}/key.pem`);
  const cert = fs.readFileSync(`${dir}/cert.pem`);
  const h2 = startRawH2Server(key, cert);
  await new Promise(r => h2.server.listen(0, '127.0.0.1', r));
  const h2Base = `https://localhost:${h2.server.address().port}`;

  const staleH1 = startStaleH1Server();
  await new Promise(r => staleH1.server.listen(0, '127.0.0.1', r));
  const staleH1Base = `http://127.0.0.1:${staleH1.server.address().port}`;

  const appSrv = http.createServer((req, res) => {
    const u = req.url || '/';
    if (u === '/webapi') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(WEB_API_HTML); return; }
    if (u === '/canvas-ui') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(CANVAS_UI_APP_HTML); return; }
    if (u === '/normal-chart') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(NORMAL_CHART_HTML); return; }
    if (u === '/light') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><body><p>ok</p><script>window.x=1;</script></body></html>'); return; }
    const hm = /^\/heavy\/(\d+)$/.exec(u);
    if (hm) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(makeHeavyPage(hm[1], 42)); return; }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(r => appSrv.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${appSrv.address().port}`;

  const d = await startDaemon('main', ['--threads', '4', '--max-workers', '64', '--auto-escalate']);
  try {
    // ---- 1. RFC 7541 §4.2 SETTINGS_HEADER_TABLE_SIZE=0 ----
    const w1 = await d.rpc.call('fetch', { profile: 'p1', method: 'GET', url: `${h2Base}/warm-tzu` });
    const tzu = await d.rpc.call('fetch', { profile: 'p1', method: 'GET', url: `${h2Base}/check-table-zero` });
    const tzuHits = h2.stats.pathHits.get('/check-table-zero') || [];
    check('RFC 7541 §4.2 SETTINGS_HEADER_TABLE_SIZE=0 sends 0x20 table size update on stream 3',
      !w1.error && !tzu.error && tzu.result?.status === 200 && tzuHits.length === 1 && tzuHits[0].streamId === 3 && tzuHits[0].sawTableZeroUpdate === true,
      `body=${tzu.result?.body} hits=${JSON.stringify(tzuHits)}`);

    // ---- 2. HTTP/2 GOAWAY Transparent Retry: GET & HEAD ----
    const gRetry = await d.rpc.call('fetch', { profile: 'p1', method: 'GET', url: `${h2Base}/goaway-get` });
    const gHits = h2.stats.pathHits.get('/goaway-get') || [];
    check('H2 GOAWAY transparently retries pooled GET once on a fresh connection',
      !gRetry.error && gRetry.result?.status === 200 && gHits.length === 2 && gHits[0].connId !== gHits[1].connId && gHits[1].streamId === 1,
      `body=${gRetry.result?.body} hits=${JSON.stringify(gHits)}`);

    const hRetry = await d.rpc.call('fetch', { profile: 'p1', method: 'HEAD', url: `${h2Base}/goaway-head` });
    const hHits = h2.stats.pathHits.get('/goaway-head') || [];
    check('H2 GOAWAY transparently retries pooled HEAD once on a fresh connection',
      !hRetry.error && hRetry.result?.status === 200 && hHits.length === 2 && hHits[0].connId !== hHits[1].connId && hHits[1].streamId === 1,
      `status=${hRetry.result?.status} hits=${JSON.stringify(hHits)}`);

    // ---- 3. NEGATIVE CONTROLS: POST / PUT / PATCH / DELETE MUST NEVER RETRY ON GOAWAY! ----
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const warm = await d.rpc.call('fetch', { profile: 'p2', method: 'GET', url: `${h2Base}/warm-${m.toLowerCase()}` });
      const reqPath = `/no-retry-${m.toLowerCase()}`;
      const res = await d.rpc.call('fetch', {
        profile: 'p2', method: m, url: `${h2Base}${reqPath}`,
        body: m === 'DELETE' ? '' : '{"mut":true}',
      });
      const hits = h2.stats.pathHits.get(reqPath) || [];
      check(`NEGATIVE CONTROL: H2 GOAWAY NEVER retries ${m} (0 duplicates)`,
        !warm.error && Boolean(res.error) && hits.length === 1 && h2.stats.goawaySentPaths.has(reqPath),
        `err="${res.error?.message}" hits=${hits.length}`);
    }

    // ---- 4. NEGATIVE CONTROL: Double GOAWAY bounded to at most 1 retry ----
    const dbl = await d.rpc.call('fetch', { profile: 'p3', method: 'GET', url: `${h2Base}/double-goaway` });
    const dblHits = h2.stats.pathHits.get('/double-goaway') || [];
    check('NEGATIVE CONTROL: double H2 GOAWAY retries at most once (2 total attempts, never loops)',
      Boolean(dbl.error) && dblHits.length === 2,
      `err="${dbl.error?.message}" attempts=${dblHits.length}`);

    // ---- 5. Pooled HTTP/1.1 Keep-Alive Pre-Header EOF Retry (GET retries, POST NEVER retries) ----
    const h1w = await d.rpc.call('fetch', { profile: 'p4', method: 'GET', url: `${staleH1Base}/h1-warm` });
    const h1g = await d.rpc.call('fetch', { profile: 'p4', method: 'GET', url: `${staleH1Base}/h1-after-close` });
    check('H1 stale keep-alive pre-header EOF transparently retries GET once on fresh connection',
      !h1w.error && !h1g.error && h1g.result?.status === 200 && staleH1.stats.getHits === 2 && /^fresh-get:/.test(h1g.result?.body || ''),
      `body=${h1g.result?.body} getHits=${staleH1.stats.getHits}`);

    const h1w2 = await d.rpc.call('fetch', { profile: 'p4', method: 'GET', url: `${staleH1Base}/h1-warm` });
    const h1p = await d.rpc.call('fetch', { profile: 'p4', method: 'POST', url: `${staleH1Base}/h1-post-close`, body: 'x=1' });
    check('NEGATIVE CONTROL: H1 stale keep-alive pre-header EOF NEVER retries POST (0 duplicates)',
      !h1w2.error && Boolean(h1p.error) && staleH1.stats.postHits === 1,
      `err="${h1p.error?.message}" postHits=${staleH1.stats.postHits}`);

    // ---- 6. All Next-Wave Web Platform Globals + Style Symbol + FrameWindow Intrinsics ----
    const webOpen = await d.rpc.call('open', { profile: 'p5', url: `${appBase}/webapi`, tier: 2 });
    const webCon = (await d.rpc.call('console', { profile: 'p5' })).result?.lines || [];
    const webResStr = (await d.rpc.call('eval', { profile: 'p5', expression: 'JSON.stringify(window.__res)' })).result?.value;
    const webRes = webResStr ? JSON.parse(webResStr) : {};
    check('WebAPI page opened cleanly with 0 console errors',
      !webOpen.error && webOpen.result?.scripts !== 'stopped' && webCon.length === 0,
      `errs=${webCon.length} ${webCon.slice(0, 2).join(' | ')}`);
    check('CSSStyleDeclaration + style Symbol setter + Illegal constructor',
      webRes.cssDecl === true && webRes.styleSym === true && webRes.cssIllegal === true,
      JSON.stringify({ cssDecl: webRes.cssDecl, styleSym: webRes.styleSym, cssIllegal: webRes.cssIllegal }));
    check('TextEncoderStream + TextDecoderStream streaming UTF-8 & fatal negative control',
      webRes.textStreams === true && webRes.textDecoderFatal === true,
      JSON.stringify({ textStreams: webRes.textStreams, textDecoderFatal: webRes.textDecoderFatal }));
    check('IntersectionObserverEntry + ResizeObserverEntry + MutationRecord prototypes & instanceof',
      webRes.obsProtos === true && webRes.ioEntry === true && webRes.roEntry === true && webRes.mrEntry === true,
      JSON.stringify({ obsProtos: webRes.obsProtos, ioEntry: webRes.ioEntry, roEntry: webRes.roEntry, mrEntry: webRes.mrEntry }));
    check('FileList + DataTransfer + DragEvent + HTMLInputElement.files + type negative control',
      webRes.fileTransfer === true, `fileTransfer=${webRes.fileTransfer}`);
    check('Audio + HTMLMediaElement safe playback stubs + writable currentTime + volume negative control',
      webRes.mediaOk === true, `mediaOk=${webRes.mediaOk}`);
    check('ImageData + Headless Canvas 2D metrics/transforms/state stack + negative controls',
      webRes.canvas2d === true, `canvas2d=${webRes.canvas2d}`);
    check('FrameWindow exposes standard JS/DOM intrinsics without leaking parent user globals',
      webRes.frameDirect === true && webRes.frameInside?.docProto === 'function' && webRes.frameInside?.elProto === 'function' && webRes.frameInside?.scriptProto === true && webRes.frameInside?.dateOk === true && webRes.frameInside?.noLeak === true,
      JSON.stringify({ direct: webRes.frameDirect, inside: webRes.frameInside }));
    check('Pure-Blood O(1) HTMLStyleElement.sheet (2200 insertRules, 0 textContent bloat) + layout cascade',
      webRes.styleSheetO1 === true, `styleSheetO1=${webRes.styleSheetO1}`);
    check('console.assert + primordial TextDecoder resilience + navigator.locks + OffscreenCanvas',
      webRes.platformExtras === true, `platformExtras=${webRes.platformExtras}`);
    await d.rpc.call('evict', { profile: 'p5' });

    // ---- 7. CRITICAL NEGATIVE CONTROL: canvas_ui Auto-Escalation Intact! ----
    const cuOpen = await d.rpc.call('open', { profile: 'p6', url: `${appBase}/canvas-ui`, tier: 2 });
    const cuCon = (await d.rpc.call('console', { profile: 'p6' })).result?.lines || [];
    check('CRITICAL NEGATIVE CONTROL: large Canvas 2D app STILL triggers canvas_ui escalation (with 0 JS errors)',
      !cuOpen.error && cuOpen.result?.escalation_suggested === true && cuOpen.result?.escalation_reason === 'canvas_ui' && cuCon.length === 0,
      `suggested=${cuOpen.result?.escalation_suggested} reason=${cuOpen.result?.escalation_reason} errs=${cuCon.length}`);
    await d.rpc.call('evict', { profile: 'p6' });

    const ncOpen = await d.rpc.call('open', { profile: 'p6', url: `${appBase}/normal-chart`, tier: 2 });
    check('Normal HTML dashboard with chart canvas does NOT false-trigger canvas_ui',
      !ncOpen.error && !ncOpen.result?.escalation_suggested,
      `suggested=${ncOpen.result?.escalation_suggested} reason=${ncOpen.result?.escalation_reason}`);
    await d.rpc.call('evict', { profile: 'p6' });

    // ---- 8. Smart Concurrent soft_rss Adaptive Heap Scaling ----
    // 4 concurrent heavy ~42 MiB SPAs pushing aggregate RSS > 160 MiB MUST ALL COMPLETE (0 halts)!
    const heavyOpens = await Promise.all([1, 2, 3, 4].map(i =>
      d.rpc.call('open', { profile: `p${10 + i}`, url: `${appBase}/heavy/${i}`, tier: 2 })
    ));
    const st4 = (await d.rpc.call('stats')).result;
    const heavyOuts = await Promise.all([1, 2, 3, 4].map(async i =>
      (await d.rpc.call('eval', { profile: `p${10 + i}`, expression: "document.getElementById('out').textContent" })).result?.value
    ));
    const all4Ok = heavyOpens.every(r => !r.error && r.result?.scripts !== 'stopped')
      && heavyOuts.every((v, idx) => v === `heavy-ok:${idx + 1}:672`);
    check('4-way concurrent ~42 MiB SPAs complete with 0 halts under smart soft_rss scaling',
      all4Ok && st4.adaptive_tab_heap_bytes >= 64 * 1048576,
      `rss=${(st4.rss_bytes / 1048576).toFixed(1)}M live=${st4.live_workers} adaptive=${(st4.adaptive_tab_heap_bytes / 1048576).toFixed(1)}M outs=${JSON.stringify(heavyOuts)}`);
    await Promise.all([1, 2, 3, 4].map(i => d.rpc.call('evict', { profile: `p${10 + i}` })));

    // NEGATIVE CONTROL: 26 concurrent tabs MUST clamp adaptive heap back down to 32 MiB!
    await Promise.all(Array.from({ length: 26 }, (_, i) =>
      d.rpc.call('open', { profile: `p${i + 1}`, url: `${appBase}/light`, snapshot: false })
    ));
    const st26 = (await d.rpc.call('stats')).result;
    check('NEGATIVE CONTROL: 26 concurrent tabs strictly clamp adaptive heap back to 32 MiB',
      st26.live_workers >= 24 && st26.adaptive_tab_heap_bytes === 32 * 1048576,
      `live=${st26.live_workers} adaptive=${(st26.adaptive_tab_heap_bytes / 1048576).toFixed(1)}M`);
    await Promise.all(Array.from({ length: 26 }, (_, i) => d.rpc.call('evict', { profile: `p${i + 1}` })));
  } finally {
    const code = await d.stop();
    check('marrowd clean shutdown', code === 0, `exit=${code}`);
    h2.server.close();
    staleH1.server.close();
    appSrv.close();
  }

  console.log(`\nsitezero_gate: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => {
  console.error('FAIL fatal:', e);
  process.exit(1);
});
