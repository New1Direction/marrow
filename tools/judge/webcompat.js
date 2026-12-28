// Track 1 WebCompat offline multi-origin corpus & end-to-end verification gate.
// usage: webcompat.js WORKDIR
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');

const [dir] = process.argv.slice(2);
const root = __dirname + '/../..';
const sock = dir + '/m.sock';
const vault = dir + '/v.db';
const log = dir + '/marrowd.log';
const KEY = 'webcompat-gate-master-key-9876';

let ok = 0, bad = 0;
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

const cli = (...a) => new Promise(resolve => {
  const p = spawn(root + '/build/marrow', ['--socket', sock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  const t = setTimeout(() => p.kill('SIGKILL'), 25000);
  const parse = s => { try { return JSON.parse(s); } catch { return null; } };
  p.on('close', code => {
    clearTimeout(t);
    resolve({ code, out: out.trim(), err: err.trim(), json: parse(out), errJson: parse(err) });
  });
});

let daemon = null;
const startDaemon = async (extraArgs = [], customSock = sock, customVault = vault) => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(root + '/build/marrowd', [
    '--socket', customSock, '--vault', customVault,
    '--max-workers', '8', '--threads', '4', '--settle-ms', '200',
    ...extraArgs,
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(customSock); i++) await sleep(20);
  await sleep(40);
};
const stopDaemon = async (sig = 'SIGTERM') => {
  if (!daemon) return;
  daemon.kill(sig);
  const code = await daemon.done;
  daemon = null;
  return code;
};

// ---- Minimal RFC 6455 WebSocket Frame Helpers (zero external npm deps) ----
function wsEncodeFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let hdr;
  if (len < 126) {
    hdr = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    hdr = Buffer.alloc(4);
    hdr[0] = 0x80 | opcode; hdr[1] = 126; hdr.writeUInt16BE(len, 2);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = 0x80 | opcode; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([hdr, payloadBuf]);
}
function wsParseFrames(buf) {
  const frames = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const b0 = buf[off], b1 = buf[off + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = off + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos); pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos)); pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;
    let payload = Buffer.alloc(len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      pos += 4;
      for (let i = 0; i < len; i++) payload[i] = buf[pos + i] ^ mask[i & 3];
    } else {
      buf.copy(payload, 0, pos, pos + len);
    }
    off = pos + len;
    frames.push({ opcode, masked, payload });
  }
  return { frames, rest: buf.subarray(off) };
}

// ---- Multi-Origin Offline Corpus Servers ----
const stats = {
  wsConnections: 0,
  wsPongsReceived: 0,
  wsCleanCloses: 0,
  sseConnections: 0,
  sseReconnectLastId: '',
  proxyHttp: 0,
  proxyConnect: 0,
  iframePostHits: 0,
};

let mainOrigin = '';
let partnerOrigin = '';
let partnerWsOrigin = '';

const mainServer = http.createServer((req, res) => {
  const url = new URL(req.url, mainOrigin || 'http://127.0.0.1');
  if (url.pathname === '/static') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Static</title></head><body><h1>Zero Overhead</h1><a href="/static">Self</a></body></html>');
    return;
  }
  if (url.pathname === '/summary.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(`
      document.getElementById('apply-note').addEventListener('click', () => {
        const v = document.getElementById('note-in').value;
        window.parent.postMessage({ type: 'note', value: v }, '${mainOrigin}');
      });
      window.addEventListener('message', ev => {
        if (ev.data && ev.data.type === 'note_ack') {
          document.getElementById('note-ack').textContent = 'ack:' + ev.data.value + ':' + ev.origin;
        }
      });
    `);
    return;
  }
  if (url.pathname === '/summary') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Summary Frame</title></head><body>
      <h3>Order Summary</h3>
      <label for="note-in">Delivery Note</label>
      <input id="note-in" type="text" placeholder="Note">
      <button id="apply-note" type="button">Apply Note</button>
      <div id="note-ack">none</div>
      <script src="/summary.js"></script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/checkout') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Checkout App</title></head><body>
      <h1>Checkout</h1>
      <div id="note-status">no-note</div>
      <div id="pay-status">unpaid</div>
      <div id="oauth-status">unlinked</div>
      <iframe id="same-f" name="summary" title="Summary Frame" src="/summary"></iframe>
      <iframe id="pay-f" name="payment" title="Payment Frame" src="${partnerOrigin}/card"></iframe>
      <iframe id="oauth-f" name="oauth" title="OAuth Frame" src="${partnerOrigin}/oauth"></iframe>
      <iframe id="sb-block" sandbox srcdoc="<html><body><p>Static Sandboxed</p><script>parent.postMessage({type:'sandbox_leak'}, '*');</script></body></html>"></iframe>
      <iframe id="sb-opaque" name="opaque" sandbox="allow-scripts" srcdoc="<html><body><p>Opaque Child</p><script>
        let pErr='', cErr='', lsErr='', idbErr='';
        try { void window.parent.document; } catch(e) { pErr = e.name; }
        try { void document.cookie; } catch(e) { cErr = e.name; }
        try { void localStorage; } catch(e) { lsErr = e.name; }
        try { void indexedDB; } catch(e) { idbErr = e.name; }
        window.parent.postMessage({ type: 'opaque_sec', pErr, cErr, lsErr, idbErr, origin: window.origin }, '${mainOrigin}');
      </script></body></html>"></iframe>
      <script>
        window.inbox = [];
        window.iframeLoads = 0;
        for (const f of document.querySelectorAll('iframe')) {
          f.addEventListener('load', () => { window.iframeLoads++; });
        }
        window.addEventListener('message', ev => {
          window.inbox.push({ type: ev.data && ev.data.type, data: ev.data, origin: ev.origin, hasSource: !!ev.source });
          if (ev.data && ev.data.type === 'note' && ev.origin === '${mainOrigin}') {
            document.getElementById('note-status').textContent = 'note:' + ev.data.value;
            ev.source.postMessage({ type: 'note_ack', value: ev.data.value }, '${mainOrigin}');
          }
          if (ev.data && ev.data.type === 'payment_ok' && ev.origin === '${partnerOrigin}') {
            document.getElementById('pay-status').textContent = 'paid:' + ev.data.token;
            ev.source.postMessage({ type: 'payment_ack', ok: true }, '${partnerOrigin}');
          }
          if (ev.data && ev.data.type === 'oauth_code' && ev.origin === '${partnerOrigin}') {
            document.getElementById('oauth-status').textContent = 'oauth:' + ev.data.code;
          }
        });
      </script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/shadow') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Shadow Web Components</title></head><body>
      <h1>Shadow Form</h1>
      <div id="shadow-out">idle</div>
      <div id="card-host">
        <span slot="heading" id="h-slot">Express Card</span>
        <span id="def-light">Slotted Description</span>
      </div>
      <div id="nested-outer"><strong id="nested-leaf">Nested Leaf</strong></div>
      <div id="closed-vault"></div>
      <script>
        const host = document.getElementById('card-host');
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<h2><slot name="heading">Fallback Heading</slot></h2>'
          + '<p><slot></slot></p>'
          + '<small><slot name="promo"><em id="fb-promo">No Promo</em></slot></small>'
          + '<label for="sh-email">Email</label><input id="sh-email" type="text">'
          + '<button id="sh-submit" type="button">Submit Shadow</button>';

        const hSlot = sr.querySelector('slot[name="heading"]');
        const dSlot = sr.querySelector('slot:not([name])');
        const pSlot = sr.querySelector('slot[name="promo"]');
        window.slotChanges = 0;
        hSlot.addEventListener('slotchange', ev => { window.slotChanges++; window.scFlags = ev.bubbles + ':' + ev.composed; });
        const badge = document.createElement('span');
        badge.slot = 'heading'; badge.id = 'h-badge'; badge.textContent = 'PRO';
        host.appendChild(badge);

        const shBtn = sr.getElementById('sh-submit');
        const shIn = sr.getElementById('sh-email');
        shBtn.addEventListener('click', () => {
          document.getElementById('shadow-out').textContent = 'submitted:' + shIn.value;
        });

        // Event composition & retargeting checks
        window.nonCompOuter = 0;
        window.compOuterTarget = '';
        window.compPathHasInner = false;
        host.addEventListener('secret-local', () => { window.nonCompOuter++; });
        host.addEventListener('public-comp', ev => {
          window.compOuterTarget = ev.target.id;
          window.compPathHasInner = ev.composedPath().includes(shBtn);
        });
        shBtn.dispatchEvent(new CustomEvent('secret-local', { bubbles: true, composed: false }));
        const pubEv = new CustomEvent('public-comp', { bubbles: true, composed: true });
        shBtn.dispatchEvent(pubEv);
        window.pathAfterDispatch = pubEv.composedPath().length;

        // Closed shadow root
        const cv = document.getElementById('closed-vault');
        const csr = cv.attachShadow({ mode: 'closed' });
        csr.innerHTML = '<slot></slot><button id="cv-btn">Hidden</button>';
        const cChild = document.createElement('span');
        cv.appendChild(cChild);
        window.closedNull = cv.shadowRoot === null && cChild.assignedSlot === null;
        window.closedLeaked = false;
        window.closedTarget = '';
        const cvBtn = csr.getElementById('cv-btn');
        cv.addEventListener('vault-ev', ev => {
          window.closedTarget = ev.target.id;
          window.closedLeaked = ev.composedPath().includes(cvBtn) || ev.composedPath().includes(csr);
        });
        cvBtn.dispatchEvent(new CustomEvent('vault-ev', { bubbles: true, composed: true }));

        // Nested slot flattening
        const no = document.getElementById('nested-outer');
        const nsr = no.attachShadow({ mode: 'open' });
        const inner = document.createElement('div');
        const isr = inner.attachShadow({ mode: 'open' });
        isr.innerHTML = '<slot id="deep-slot"></slot>';
        inner.innerHTML = '<slot></slot>';
        nsr.appendChild(inner);

        window.shadowMetrics = {
          hAssigned: hSlot.assignedElements().map(e => e.id).join(','),
          dAssigned: dSlot.assignedElements().map(e => e.id).join(','),
          pFlat: pSlot.assignedElements({ flatten: true }).map(e => e.id).join(','),
          nestedFlat: isr.getElementById('deep-slot').assignedElements({ flatten: true }).map(e => e.id).join(','),
          assignedSlotOk: document.getElementById('h-slot').assignedSlot === hSlot,
        };
      </script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/live') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Live Dashboard</title></head><body>
      <h1>Live Stream Dashboard</h1>
      <div id="live-status">connecting</div>
      <div id="live-done" style="display:none">LIVE_DONE</div>
      <script>
        window.liveState = {
          wsOpen: false, wsProto: '', wsTexts: [], wsBin: '', wsClosed: false, wsCloseCode: 0, wsWasClean: false,
          sseOpen: 0, sseMsgs: [], sseTickers: [], sseResumed: '', sseLastId: '',
          sseNoCorsBlocked: false, sseNoCorsMsgs: 0,
        };
        let wsDone = false, sseDone = false, noCorsDone = false;
        const checkDone = () => {
          if (wsDone && sseDone && noCorsDone) {
            document.getElementById('live-status').textContent = 'all-done';
            document.getElementById('live-done').style.display = 'block';
          }
        };

        // 1. WebSocket (text + binary ArrayBuffer + subprotocol + Ping/Pong + clean Close)
        const ws = new WebSocket('${partnerWsOrigin}/ws', ['chat.v1']);
        ws.binaryType = 'arraybuffer';
        ws.addEventListener('open', () => {
          window.liveState.wsOpen = true;
          window.liveState.wsProto = ws.protocol;
          ws.send('hello-ws');
          ws.send(new Uint8Array([10, 20, 30, 40]));
        });
        ws.addEventListener('message', ev => {
          if (typeof ev.data === 'string') {
            window.liveState.wsTexts.push(ev.data);
          } else if (ev.data instanceof ArrayBuffer) {
            window.liveState.wsBin = Array.from(new Uint8Array(ev.data)).join(',');
            ws.close(1000, 'bye-client');
          }
        });
        ws.addEventListener('close', ev => {
          window.liveState.wsClosed = true;
          window.liveState.wsCloseCode = ev.code;
          window.liveState.wsWasClean = ev.wasClean;
          wsDone = true;
          checkDone();
        });

        // 2. EventSource (SSE streaming + named events + multiline + Last-Event-ID reconnect + close)
        const es = new EventSource('${partnerOrigin}/sse');
        es.onopen = () => { window.liveState.sseOpen++; };
        es.onmessage = ev => { window.liveState.sseMsgs.push(ev.data); window.liveState.sseLastId = ev.lastEventId; };
        es.addEventListener('ticker', ev => { window.liveState.sseTickers.push(ev.data); window.liveState.sseLastId = ev.lastEventId; });
        es.addEventListener('resumed', ev => {
          window.liveState.sseResumed = ev.data;
          window.liveState.sseLastId = ev.lastEventId;
          es.close();
          sseDone = true;
          checkDone();
        });

        // 3. Cross-origin EventSource WITHOUT CORS headers -> must fail & close!
        const esNoCors = new EventSource('${partnerOrigin}/sse-nocors');
        esNoCors.onmessage = () => { window.liveState.sseNoCorsMsgs++; };
        esNoCors.onerror = () => {
          if (esNoCors.readyState === 2) {
            window.liveState.sseNoCorsBlocked = true;
            noCorsDone = true;
            checkDone();
          }
        };
      </script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/idb') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>IDB App</title></head><body>
      <h1>IDB App</h1>
      <script>
        window.seedIdb = () => new Promise((resolve, reject) => {
          const req = indexedDB.open('notes_db', 1);
          req.onupgradeneeded = ev => {
            const db = ev.target.result;
            const st = db.createObjectStore('notes', { keyPath: 'id', autoIncrement: true });
            st.createIndex('by_slug', 'slug', { unique: true });
            st.createIndex('by_tag', 'tags', { multiEntry: true });
          };
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('notes', 'readwrite');
            const st = tx.objectStore('notes');
            st.add({ slug: 'n1', body: 'MARROW_IDB_SECRET_VAULT_42', tags: ['work', 'pin'] });
            st.add({ slug: 'n2', body: 'second-note', tags: ['pin'] });
            tx.oncomplete = () => {
              // Abort rollback test
              const bad = db.transaction('notes', 'readwrite');
              const bst = bad.objectStore('notes');
              bst.add({ slug: 'temp-should-rollback', body: 'tmp', tags: [] });
              bst.add({ slug: 'n1', body: 'dup', tags: [] });
              bad.onabort = () => resolve('seeded');
            };
          };
        });
        window.readIdb = () => new Promise((resolve, reject) => {
          indexedDB.databases().then(dbs => {
            if (!dbs.some(d => d.name === 'notes_db')) return resolve({ exists: false, count: 0 });
            const req = indexedDB.open('notes_db', 1);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('notes', 'readonly');
              const st = tx.objectStore('notes');
              let cnt = 0, bySlug = null, pinCount = 0, cursorSlugs = [];
              st.count().onsuccess = e => { cnt = e.target.result; };
              st.index('by_slug').get('n1').onsuccess = e => { bySlug = e.target.result; };
              st.index('by_tag').getAll('pin').onsuccess = e => { pinCount = e.target.result.length; };
              st.openCursor(null, 'prev').onsuccess = e => {
                const c = e.target.result;
                if (c) { cursorSlugs.push(c.value.slug); c.continue(); }
              };
              tx.oncomplete = () => resolve({ exists: true, count: cnt, body: bySlug ? bySlug.body : '', pinCount, cursorSlugs: cursorSlugs.join(',') });
            };
          });
        });
        window.dropIdb = () => new Promise(resolve => {
          const q = indexedDB.deleteDatabase('notes_db');
          q.onsuccess = () => resolve('dropped');
        });
      </script>
    </body></html>`);
    return;
  }
  res.writeHead(404); res.end('not found');
});

const partnerServer = http.createServer((req, res) => {
  const url = new URL(req.url, partnerOrigin || 'http://127.0.0.1');
  if (url.pathname === '/card') {
    if (req.method === 'POST') {
      stats.iframePostHits++;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body><div id="posted">POST_OK</div></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Payment Card</title></head><body>
      <h3>Secure Card Entry</h3>
      <form id="card-form" method="POST" action="/card">
        <label for="cc">Card number</label>
        <input id="cc" name="cc" type="text" placeholder="Card number">
        <button id="pay-btn" type="button">Pay $49</button>
      </form>
      <div id="pay-ack">waiting-ack</div>
      <script>
        let parentErr = '', topErr = '';
        try { void window.parent.document; } catch (e) { parentErr = e.name; }
        try { void window.top.document; } catch (e) { topErr = e.name; }
        window.parent.postMessage({ type: 'card_sec', parentErr, topErr }, '${mainOrigin}');
        // Wrong targetOrigin must be dropped by Marrow!
        window.parent.postMessage({ type: 'wrong_origin_drop' }, 'http://wrong-origin.invalid');
        document.getElementById('pay-btn').addEventListener('click', () => {
          const cc = document.getElementById('cc').value;
          window.parent.postMessage({ type: 'payment_ok', token: 'tok_' + cc }, '${mainOrigin}');
        });
        window.addEventListener('message', ev => {
          if (ev.data && ev.data.type === 'payment_ack') {
            document.getElementById('pay-ack').textContent = 'ack:' + ev.data.ok + ':' + ev.origin;
          }
        });
      </script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/oauth') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>OAuth Consent</title></head><body>
      <button id="oauth-approve" type="button">Approve OAuth</button>
      <script>
        document.getElementById('oauth-approve').addEventListener('click', () => {
          window.parent.postMessage({ type: 'oauth_code', code: 'oauth_secret_777' }, '${mainOrigin}');
        });
      </script>
    </body></html>`);
    return;
  }
  if (url.pathname === '/sse' || url.pathname === '/sse-nocors') {
    res.on('error', () => {});
    stats.sseConnections++;
    const hdrs = {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'close',
    };
    if (url.pathname === '/sse') hdrs['Access-Control-Allow-Origin'] = '*';
    res.writeHead(200, hdrs);
    const lastId = req.headers['last-event-id'] || '';
    if (lastId) {
      stats.sseReconnectLastId = lastId;
      res.write('id: 3\nevent: resumed\ndata: ok-' + lastId + '\n\n');
      setTimeout(() => res.end(), 30);
    } else {
      res.write('\uFEFF: sse-comment\nretry: 60\nid: 1\ndata: first\n\n');
      setTimeout(() => {
        res.write('id: 2\nevent: ticker\ndata: line1\ndata: line2\n\n');
        // End stream to exercise automatic Last-Event-ID reconnect!
        setTimeout(() => res.end(), 25);
      }, 20);
    }
    return;
  }
  res.writeHead(404); res.end('not found');
});

partnerServer.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  if (!req.url.startsWith('/ws')) { socket.destroy(); return; }
  stats.wsConnections++;
  const key = req.headers['sec-websocket-key'];
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  const proto = (req.headers['sec-websocket-protocol'] || '').split(',')[0].trim();
  let hdr = 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n';
  if (proto) hdr += 'Sec-WebSocket-Protocol: ' + proto + '\r\n';
  hdr += '\r\n';
  socket.write(hdr);
  // Send welcome text frame + Ping frame!
  socket.write(wsEncodeFrame(0x1, Buffer.from('welcome-ws')));
  socket.write(wsEncodeFrame(0x9, Buffer.from('ping-42')));

  let acc = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  const processBuf = () => {
    const { frames, rest } = wsParseFrames(acc);
    acc = rest;
    for (const f of frames) {
      if (f.opcode === 0x1) {
        socket.write(wsEncodeFrame(0x1, Buffer.from('echo:' + f.payload.toString('utf8'))));
      } else if (f.opcode === 0x2) {
        socket.write(wsEncodeFrame(0x2, f.payload));
      } else if (f.opcode === 0xA) {
        if (f.masked && f.payload.toString('utf8') === 'ping-42') stats.wsPongsReceived++;
      } else if (f.opcode === 0x8) {
        if (f.payload.length >= 2 && f.payload.readUInt16BE(0) === 1000) stats.wsCleanCloses++;
        socket.write(wsEncodeFrame(0x8, f.payload.subarray(0, 2)));
        socket.end();
      }
    }
  };
  if (acc.length) processBuf();
  socket.on('data', chunk => { acc = Buffer.concat([acc, chunk]); processBuf(); });
});

// Local HTTP + CONNECT proxy server
const proxyServer = http.createServer((req, res) => {
  stats.proxyHttp++;
  const u = new URL(req.url);
  const fwd = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: req.method, headers: req.headers }, pres => {
    res.writeHead(pres.statusCode, pres.headers);
    pres.pipe(res);
  });
  fwd.on('error', () => { res.writeHead(502); res.end('bad gateway'); });
  req.pipe(fwd);
});
proxyServer.on('connect', (req, clientSock, head) => {
  stats.proxyConnect++;
  const [host, portStr] = req.url.split(':');
  const upstream = net.connect(Number(portStr) || 80, host, () => {
    clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSock);
    clientSock.pipe(upstream);
  });
  upstream.on('error', () => { try { clientSock.write('HTTP/1.1 502 Bad Gateway\r\n\r\n'); clientSock.end(); } catch {} });
  clientSock.on('error', () => upstream.destroy());
});

const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const getDeadPort = () => new Promise(r => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});

async function main() {
  const pMain = await listen(mainServer);
  const pPartner = await listen(partnerServer);
  const pProxy = await listen(proxyServer);
  const deadPort = await getDeadPort();
  mainOrigin = `http://127.0.0.1:${pMain}`;
  partnerOrigin = `http://127.0.0.1:${pPartner}`;
  partnerWsOrigin = `ws://127.0.0.1:${pPartner}`;

  const proxyGoodFile = dir + '/proxy-good.txt';
  const proxyDeadFile = dir + '/proxy-dead.txt';
  fs.writeFileSync(proxyGoodFile, `http://127.0.0.1:${pProxy}\n`);
  fs.writeFileSync(proxyDeadFile, `http://127.0.0.1:${deadPort}\n`);

  const evalJs = async (prof, expr, extra = []) => {
    const res = await cli('act', prof, 'eval', expr, ...extra);
    return { ...res, val: res.json ? res.json.value : undefined };
  };

  await startDaemon();
  try {
    // Create profiles: p1, p2 (direct), p3 (good proxy), p4 (dead proxy)
    let r = await cli('profile', 'create', '--count', '2');
    check('create 2 profiles', [r.code, r.json && r.json.count], [0, 2]);
    r = await cli('profile', 'create', '--count', '1', '--proxies', proxyGoodFile);
    check('create proxy profile p3', r.code, 0);
    r = await cli('profile', 'create', '--count', '1', '--proxies', proxyDeadFile);
    check('create dead-proxy profile p4', r.code, 0);

    // =========================================================================
    // PHASE 1: IFRAMES (Same-Origin, Cross-Origin SecurityError, srcdoc, sandbox,
    //          postMessage origin enforcement, frame-aware snapshot & @eN act)
    // =========================================================================
    r = await cli('open', 'p1', `${mainOrigin}/checkout`);
    check('P1 open /checkout', r.code, 0);

    const fullSnap = await cli('snapshot', 'p1');
    check('P1 snapshot ok', fullSnap.code, 0);
    const fullStr = fullSnap.out;
    check('P1 snapshot has iframe role', fullStr.includes('"role":"iframe"'), true);
    check('P1 snapshot has same_origin:true', fullStr.includes('"same_origin":true'), true);
    check('P1 snapshot has same_origin:false', fullStr.includes('"same_origin":false'), true);
    check('P1 snapshot has payment iframe text', fullStr.includes('Secure Card Entry'), true);
    check('P1 snapshot has summary iframe text', fullStr.includes('Order Summary'), true);

    const interSnap = await cli('snapshot', 'p1', '-i');
    check('P1 snapshot -i ok', interSnap.code, 0);
    const nodes = (interSnap.json && interSnap.json.nodes) || [];
    const noteIn = nodes.find(n => n.name === 'Delivery Note');
    const applyNoteBtn = nodes.find(n => n.name === 'Apply Note');
    const ccIn = nodes.find(n => n.name === 'Card number');
    const payBtn = nodes.find(n => n.name === 'Pay $49');
    const oauthBtn = nodes.find(n => n.name === 'Approve OAuth');
    check('P1 -i has Delivery Note with frame attr', !!(noteIn && noteIn.frame && noteIn.ref), true);
    check('P1 -i has Apply Note with frame attr', !!(applyNoteBtn && applyNoteBtn.frame), true);
    check('P1 -i has Card number with frame attr', !!(ccIn && ccIn.frame && noteIn && ccIn.frame !== noteIn.frame), true);
    check('P1 -i has Pay $49 with same frame as Card number', !!(payBtn && ccIn && payBtn.frame === ccIn.frame), true);
    check('P1 -i has Approve OAuth with distinct frame', !!(oauthBtn && ccIn && oauthBtn.frame && oauthBtn.frame !== ccIn.frame), true);

    // JS isolation & window.frames checks
    const frameChecks = await evalJs('p1', `(() => {
      const payF = document.getElementById('pay-f');
      const sameF = document.getElementById('same-f');
      let cdErr = '', cwErr = '';
      try { void payF.contentDocument; } catch (e) { cdErr = e.name; }
      try { void payF.contentWindow.document; } catch (e) { cwErr = e.name; }
      const cardSec = window.inbox.find(m => m.type === 'card_sec');
      const opSec = window.inbox.find(m => m.type === 'opaque_sec');
      return {
        framesLen: window.frames.length,
        winLen: window.length,
        namedFrameSame: window.frames['summary'] === sameF.contentWindow,
        sameDocTitle: sameF.contentDocument.querySelector('h3').textContent,
        cdErr, cwErr,
        loads: window.iframeLoads,
        sandboxLeak: window.inbox.some(m => m.type === 'sandbox_leak'),
        wrongOrigDrop: window.inbox.some(m => m.type === 'wrong_origin_drop'),
        cardSecOk: !!(cardSec && cardSec.origin === '${partnerOrigin}' && cardSec.data.parentErr === 'SecurityError' && cardSec.data.topErr === 'SecurityError'),
        opaqueSecOk: !!(opSec && opSec.origin === 'null' && opSec.data.origin === 'null' && opSec.data.pErr === 'SecurityError' && opSec.data.cErr === 'SecurityError' && opSec.data.lsErr === 'SecurityError' && opSec.data.idbErr === 'SecurityError'),
      };
    })()`);
    check('P1 frame eval ok', frameChecks.code, 0);
    const fc = frameChecks.val || {};
    check('P1 window.frames.length === 5', fc.framesLen, 5);
    check('P1 window.length === 5', fc.winLen, 5);
    check('P1 named frame lookup', fc.namedFrameSame, true);
    check('P1 same-origin contentDocument readable', fc.sameDocTitle, 'Order Summary');
    check('P1 cross-origin contentDocument SecurityError', fc.cdErr, 'SecurityError');
    check('P1 cross-origin contentWindow.document SecurityError', fc.cwErr, 'SecurityError');
    check('P1 iframe load events fired', fc.loads >= 5, true);
    check('P1 sandbox blocked untrusted script', fc.sandboxLeak, false);
    check('P1 wrong targetOrigin dropped', fc.wrongOrigDrop, false);
    check('P1 cross-origin child parent/top SecurityError', fc.cardSecOk, true);
    check('P1 opaque sandbox child SecurityError + null origin', fc.opaqueSecOk, true);

    // Act inside same-origin iframe via @eN refs!
    check('P1 act type same-origin iframe', (await cli('act', 'p1', 'type', noteIn.ref, 'Leave at door')).code, 0);
    check('P1 act click same-origin iframe', (await cli('act', 'p1', 'click', applyNoteBtn.ref)).code, 0);
    check('P1 same-origin postMessage -> parent', (await evalJs('p1', `document.getElementById('note-status').textContent`)).val, 'note:Leave at door');
    check('P1 parent ev.source reply -> same-origin iframe', (await evalJs('p1', `document.getElementById('same-f').contentDocument.getElementById('note-ack').textContent`)).val, `ack:Leave at door:${mainOrigin}`);

    // Act inside cross-origin payment iframe via @eN refs!
    check('P1 act type cross-origin payment iframe', (await cli('act', 'p1', 'type', ccIn.ref, '4242-9999')).code, 0);
    check('P1 act click cross-origin payment iframe', (await cli('act', 'p1', 'click', payBtn.ref)).code, 0);
    check('P1 cross-origin payment postMessage -> parent', (await evalJs('p1', `document.getElementById('pay-status').textContent`)).val, 'paid:tok_4242-9999');
    const afterPaySnap = await cli('snapshot', 'p1');
    check('P1 parent ev.source reply visible in payment iframe snapshot', afterPaySnap.out.includes(`ack:true:${mainOrigin}`), true);

    // Act inside cross-origin OAuth iframe via @eN ref!
    check('P1 act click cross-origin OAuth iframe', (await cli('act', 'p1', 'click', oauthBtn.ref)).code, 0);
    check('P1 cross-origin OAuth postMessage -> parent', (await evalJs('p1', `document.getElementById('oauth-status').textContent`)).val, 'oauth:oauth_secret_777');

    // Speculative ReadOnly firewall on iframe POST form submit!
    const cpFrame = await cli('checkpoint', 'create', 'p1', '--label', 'frames');
    check('P1 checkpoint with iframes', cpFrame.code, 0);
    const forkRo = await cli('checkpoint', 'fork', 'p1', cpFrame.json.checkpoint_id, '--into', 'b_ro_f', '--speculative', '--net-policy', 'readonly');
    check('P1 fork readonly with iframes', forkRo.code, 0);
    const postsBefore = stats.iframePostHits;
    await cli('act', 'b_ro_f', 'submit', ccIn.ref);
    check('P1 readonly fork blocked iframe POST submit', stats.iframePostHits, postsBefore);
    await cli('checkpoint', 'discard', 'b_ro_f');

    // =========================================================================
    // PHASE 2: SHADOW DOM SLOTS, FLATTEN, SLOTCHANGE, COMPOSED/RETARGET, @eN ACT
    // =========================================================================
    r = await cli('open', 'p1', `${mainOrigin}/shadow`);
    check('P2 open /shadow', r.code, 0);
    const shEval = await evalJs('p1', `({
      ...window.shadowMetrics,
      slotChanges: window.slotChanges,
      scFlags: window.scFlags,
      nonCompOuter: window.nonCompOuter,
      compOuterTarget: window.compOuterTarget,
      compPathHasInner: window.compPathHasInner,
      pathAfterDispatch: window.pathAfterDispatch,
      closedNull: window.closedNull,
      closedTarget: window.closedTarget,
      closedLeaked: window.closedLeaked,
    })`);
    check('P2 shadow eval ok', shEval.code, 0);
    const sm = shEval.val || {};
    check('P2 named slot assignedElements', sm.hAssigned, 'h-slot,h-badge');
    check('P2 default slot assignedElements', sm.dAssigned, 'def-light');
    check('P2 fallback slot flatten', sm.pFlat, 'fb-promo');
    check('P2 nested slot flatten', sm.nestedFlat, 'nested-leaf');
    check('P2 assignedSlot open', sm.assignedSlotOk, true);
    check('P2 slotchange fired', sm.slotChanges >= 1, true);
    check('P2 slotchange bubbles=true composed=false', sm.scFlags, 'true:false');
    check('P2 composed:false stopped at ShadowRoot', sm.nonCompOuter, 0);
    check('P2 composed:true retargeted to host', sm.compOuterTarget, 'card-host');
    check('P2 open composedPath includes shadow button', sm.compPathHasInner, true);
    check('P2 composedPath empty outside dispatch', sm.pathAfterDispatch, 0);
    check('P2 closed shadowRoot & assignedSlot null', sm.closedNull, true);
    check('P2 closed composed retargeted to host', sm.closedTarget, 'closed-vault');
    check('P2 closed composedPath hides internals', sm.closedLeaked, false);

    const shSnap = await cli('snapshot', 'p1');
    check('P2 shadow-piercing full snapshot has slotted title', shSnap.out.includes('Express Card'), true);
    check('P2 shadow-piercing full snapshot has fallback promo', shSnap.out.includes('No Promo'), true);
    const shInter = await cli('snapshot', 'p1', '-i');
    const shNodes = (shInter.json && shInter.json.nodes) || [];
    const shEmail = shNodes.find(n => n.name === 'Email');
    const shSubmit = shNodes.find(n => n.name === 'Submit Shadow');
    check('P2 shadow-piercing -i has Email & Submit Shadow', !!(shEmail && shSubmit), true);
    check('P2 act type inside Shadow DOM', (await cli('act', 'p1', 'type', shEmail.ref, 'ada@marrow.dev')).code, 0);
    check('P2 act click inside Shadow DOM', (await cli('act', 'p1', 'click', shSubmit.ref)).code, 0);
    check('P2 shadow click updated host DOM', (await evalJs('p1', `document.getElementById('shadow-out').textContent`)).val, 'submitted:ada@marrow.dev');

    // =========================================================================
    // PHASE 3: IN-PAGE WEBSOCKET & EVENTSOURCE (LIVE + PROXY + FAIL-CLOSED + NETPOLICY)
    // =========================================================================
    r = await cli('open', 'p1', `${mainOrigin}/live`);
    check('P3 open /live', r.code, 0);
    const wLive = await cli('wait', 'p1', '--text', 'LIVE_DONE', '--timeout-ms', '5000');
    check('P3 wait LIVE_DONE', wLive.code, 0);
    const ls = (await evalJs('p1', 'window.liveState')).val || {};
    check('P3 WS opened', ls.wsOpen, true);
    check('P3 WS subprotocol negotiated', ls.wsProto, 'chat.v1');
    check('P3 WS welcome + text echo', (ls.wsTexts || []).join('|'), 'welcome-ws|echo:hello-ws');
    check('P3 WS binary ArrayBuffer echo', ls.wsBin, '10,20,30,40');
    check('P3 WS clean close 1000', `${ls.wsClosed}:${ls.wsCloseCode}:${ls.wsWasClean}`, 'true:1000:true');
    check('P3 WS server received client Pong to Ping', stats.wsPongsReceived >= 1, true);
    check('P3 WS server received clean Close', stats.wsCleanCloses >= 1, true);
    check('P3 SSE opened + reconnected', ls.sseOpen >= 2, true);
    check('P3 SSE default message', (ls.sseMsgs || []).join('|'), 'first');
    check('P3 SSE named multiline ticker', (ls.sseTickers || []).join('|'), 'line1\nline2');
    check('P3 SSE reconnect sent Last-Event-ID: 2', stats.sseReconnectLastId, '2');
    check('P3 SSE received resumed event after reconnect', ls.sseResumed, 'ok-2');
    check('P3 SSE lastEventId === 3', ls.sseLastId, '3');
    check('P3 SSE cross-origin without CORS blocked', `${ls.sseNoCorsBlocked}:${ls.sseNoCorsMsgs}`, 'true:0');

    // Proxy routing for WS & SSE (profile p3 uses proxyServer!)
    const connBefore = stats.proxyConnect;
    const httpBefore = stats.proxyHttp;
    r = await cli('open', 'p3', `${mainOrigin}/live`);
    check('P3 proxy open /live', r.code, 0);
    const wProxy = await cli('wait', 'p3', '--text', 'LIVE_DONE', '--timeout-ms', '5000');
    check('P3 proxy wait LIVE_DONE', wProxy.code, 0);
    check('P3 proxy routed WS/SSE via CONNECT or HTTP proxy', (stats.proxyConnect - connBefore) + (stats.proxyHttp - httpBefore) >= 2, true);

    // Fail-closed dead proxy (profile p4 -> MUST NEVER bypass proxy!)
    const wsBeforeDead = stats.wsConnections;
    const sseBeforeDead = stats.sseConnections;
    r = await cli('open', 'p4', `${mainOrigin}/live`);
    check('P3 dead proxy fails closed on open', r.code !== 0, true);
    check('P3 dead proxy leaked 0 WS/SSE hits', (stats.wsConnections - wsBeforeDead) + (stats.sseConnections - sseBeforeDead), 0);

    // Speculative NetPolicy firewall: ReadOnly blocks WS, Offline blocks WS & SSE!
    const forkLiveRo = await cli('checkpoint', 'fork', 'p1', '--into', 'b_ro_live', '--speculative', '--net-policy', 'readonly');
    check('P3 fork readonly', forkLiveRo.code, 0);
    const wsBeforeRo = stats.wsConnections;
    const roWs = await evalJs('b_ro_live', `new Promise(resolve => {
      const w = new WebSocket('${partnerWsOrigin}/ws');
      let err = false;
      w.onerror = () => { err = true; };
      w.onclose = e => resolve({ err, code: e.code, clean: e.wasClean, state: w.readyState });
    })`);
    check('P3 ReadOnly blocks WebSocket', `${roWs.val.err}:${roWs.val.code}:${roWs.val.state}`, 'true:1006:3');
    check('P3 ReadOnly WS sent 0 sockets to server', stats.wsConnections - wsBeforeRo, 0);
    await cli('checkpoint', 'discard', 'b_ro_live');

    const forkLiveOff = await cli('checkpoint', 'fork', 'p1', '--into', 'b_off_live', '--speculative', '--net-policy', 'offline');
    check('P3 fork offline', forkLiveOff.code, 0);
    const sseBeforeOff = stats.sseConnections;
    const offSse = await evalJs('b_off_live', `new Promise(resolve => {
      const es = new EventSource('${partnerOrigin}/sse');
      es.onerror = () => resolve({ state: es.readyState });
    })`);
    check('P3 Offline blocks EventSource', offSse.val.state, 2);
    check('P3 Offline SSE sent 0 sockets to server', stats.sseConnections - sseBeforeOff, 0);
    await cli('checkpoint', 'discard', 'b_off_live');

    // =========================================================================
    // PHASE 4: ENCRYPTED PER-PROFILE INDEXEDDB + DAEMON RESTART + ZERO PLAINTEXT
    // =========================================================================
    r = await cli('open', 'p1', `${mainOrigin}/idb`);
    check('P4 open /idb on p1', r.code, 0);
    const seedRes = await evalJs('p1', 'window.seedIdb()', ['--effects']);
    check('P4 seedIdb ok', seedRes.code, 0);
    check('P4 seedIdb effects storage.changed & idb_set', !!(seedRes.json && seedRes.json.effects && seedRes.json.effects.storage && seedRes.json.effects.storage.changed && Array.isArray(seedRes.json.effects.storage.idb_set) && seedRes.json.effects.storage.idb_set.includes('notes_db')), true);
    const read1 = await evalJs('p1', 'window.readIdb()');
    check('P4 readIdb count === 2 (abort rolled back!)', read1.val.count, 2);
    check('P4 readIdb unique index hit', read1.val.body, 'MARROW_IDB_SECRET_VAULT_42');
    check('P4 readIdb multiEntry index count === 2', read1.val.pinCount, 2);
    check('P4 readIdb prev cursor order', read1.val.cursorSlugs, 'n2,n1');

    // Speculative fork isolation for IndexedDB
    const forkIdb = await cli('checkpoint', 'fork', 'p1', '--into', 'b_idb_off', '--speculative', '--net-policy', 'offline');
    check('P4 fork offline for IDB', forkIdb.code, 0);
    check('P4 dropIdb in speculative fork', (await evalJs('b_idb_off', 'window.dropIdb()')).val, 'dropped');
    check('P4 fork sees empty IDB', (await evalJs('b_idb_off', 'window.readIdb()')).val.exists, false);
    check('P4 live p1 unaffected by fork deleteDatabase', (await evalJs('p1', 'window.readIdb()')).val.count, 2);
    await cli('checkpoint', 'discard', 'b_idb_off');

    // Stop daemon cleanly, verify 0600 permissions + ZERO plaintext in vault.db / -wal / -shm!
    await stopDaemon('SIGTERM');
    const mode = fs.statSync(vault).mode & 0o777;
    check('P4 vault.db mode 0600', mode.toString(8), '600');
    for (const suf of ['', '-wal', '-shm']) {
      if (fs.existsSync(vault + suf)) {
        const raw = fs.readFileSync(vault + suf);
        check(`P4 zero plaintext secret in vault${suf}`, raw.includes(Buffer.from('MARROW_IDB_SECRET_VAULT_42')), false);
        check(`P4 zero plaintext db name in vault${suf}`, raw.includes(Buffer.from('notes_db')), false);
      }
    }

    // Restart daemon with same encrypted vault -> verify IDB survived & p2 is isolated!
    await startDaemon();
    check('P4 reopen /idb on p1 after restart', (await cli('open', 'p1', `${mainOrigin}/idb`)).code, 0);
    const afterRestart = await evalJs('p1', 'window.readIdb()');
    check('P4 IDB survived daemon restart (count=2)', afterRestart.val.count, 2);
    check('P4 IDB secret survived daemon restart', afterRestart.val.body, 'MARROW_IDB_SECRET_VAULT_42');
    check('P4 IDB multiEntry survived daemon restart', afterRestart.val.pinCount, 2);

    // Profile p2 isolation!
    check('P4 open /idb on p2', (await cli('open', 'p2', `${mainOrigin}/idb`)).code, 0);
    check('P4 p2 has isolated empty IDB', (await evalJs('p2', 'window.readIdb()')).val.exists, false);

    // deleteDatabase persists across restart
    check('P4 deleteDatabase on p1', (await evalJs('p1', 'window.dropIdb()')).val, 'dropped');
    await stopDaemon('SIGTERM');
    await startDaemon();
    check('P4 reopen /idb on p1 after delete restart', (await cli('open', 'p1', `${mainOrigin}/idb`)).code, 0);
    check('P4 deleteDatabase persisted across restart', (await evalJs('p1', 'window.readIdb()')).val.exists, false);

    // =========================================================================
    // PHASE 5: OFFLINE REPLAY ISOLATION (WS & SSE MUST NOT DIAL LIVE SOCKETS)
    // =========================================================================
    await stopDaemon('SIGTERM');
    const tape = dir + '/live.tape';
    const recSock = dir + '/rec.sock';
    const recVault = dir + '/rec.db';
    await startDaemon(['--record', tape], recSock, recVault);
    const cliRec = (...a) => new Promise(resolve => {
      const p = spawn(root + '/build/marrow', ['--socket', recSock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', d => out += d);
      p.stderr.on('data', d => err += d);
      p.on('close', code => resolve({ code, out: out.trim(), err: err.trim(), json: (() => { try { return JSON.parse(out); } catch { return null; } })() }));
    });
    await cliRec('profile', 'create', '--count', '1');
    check('P5 record /live', (await cliRec('open', 'p1', `${mainOrigin}/live`)).code, 0);
    await stopDaemon('SIGTERM');

    const repSock = dir + '/rep.sock';
    const repVault = dir + '/rep.db';
    const wsBeforeRep = stats.wsConnections;
    const sseBeforeRep = stats.sseConnections;
    await startDaemon(['--replay', tape], repSock, repVault);
    const cliRep = (...a) => new Promise(resolve => {
      const p = spawn(root + '/build/marrow', ['--socket', repSock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', d => out += d);
      p.stderr.on('data', d => err += d);
      p.on('close', code => resolve({ code, out: out.trim(), err: err.trim(), json: (() => { try { return JSON.parse(out); } catch { return null; } })() }));
    });
    await cliRep('profile', 'create', '--count', '1');
    check('P5 replay /live ok', (await cliRep('open', 'p1', `${mainOrigin}/live`)).code, 0);
    check('P5 offline replay opened 0 live WS/SSE sockets', (stats.wsConnections - wsBeforeRep) + (stats.sseConnections - sseBeforeRep), 0);
    await stopDaemon('SIGTERM');

    // =========================================================================
    // PHASE 6: ZERO IDLE OVERHEAD ON SCRIPT-FREE STATIC PAGE
    // =========================================================================
    await startDaemon();
    const statOpen = await cli('open', 'p2', `${mainOrigin}/static`);
    check('P6 static page stays Tier-1 (zero VM boot)', statOpen.json && statOpen.json.tier, 1);

  } finally {
    await stopDaemon('SIGTERM');
    mainServer.close();
    partnerServer.close();
    proxyServer.close();
  }

  console.log(`webcompat_gate: ${ok}/${ok + bad} passed`);
  if (bad > 0) process.exit(1);
}

main().catch(async e => {
  console.error(e);
  await stopDaemon('SIGKILL');
  mainServer.close();
  partnerServer.close();
  proxyServer.close();
  process.exit(1);
});
