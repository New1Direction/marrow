#!/bin/sh
# Stage 3 / Pillar 3A Tier-2 Web-App Platform Completeness end-to-end gate:
#  1. Real nested 3-level & cross-origin Stripe-style payment + 3DS iframes:
#     - Strict SOP (same-origin contentDocument readable; cross-origin throws SecurityError)
#     - Bidirectional postMessage (parent vs top, structured clone, exact targetOrigin)
#     - Frame-aware safe_ref (frame_id + 6-part snap-ref) acting inside cross-origin & depth-3
#       nested iframes + stale-ref rejection on iframe reload
#     - CapabilityPolicy egress firewall blocking disallowed iframe loads (0 TCP connections/bytes)
#  2. Encrypted persistent IndexedDB in AES-256-GCM 0600 vault:
#     - Full async transactional CRUD, keyPath/autoIncrement, deleteObjectStore, indexes, cursors
#     - Survives marrow evict + full marrowd restart; 0 plaintext leaks in vault.db/-wal/-shm
#     - Strict (profile_id, origin) isolation + deleteDatabase persistence
#  3. Real same-origin BroadcastChannel across same-origin iframes, cross-origin peer iframes
#     sharing an origin, and Web Workers — with 0 cross-origin and 0 cross-profile leakage
#  4. Lightweight Pure-Blood Web Workers (HTTP same-origin + Blob URL):
#     - Real computation + postMessage roundtrip + allowed fetch
#     - CapabilityPolicy firewall blocks worker fetch() to evil/SSRF origins (0 TCP hits)
#     - Bounded fuel isolates infinite-loop worker + terminate() cleans up cleanly
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node - "$d" <<'NODE' || { tail -50 "$d/marrowd.log" 2>/dev/null; exit 1; }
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
const KEY = 'platform-tier2-gate-master-key-99';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 800)}`);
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

const evalJs = async (prof, expr) => {
  const res = await cli(['act', prof, 'eval', expr]);
  return { ...res, val: res.json ? res.json.value : undefined };
};

let daemon = null;
const startDaemon = async () => {
  const fd = fs.openSync(logFile, 'a', 0o600);
  daemon = spawn(path.join(root, 'build/marrowd'), [
    '--socket', sock, '--vault', vault,
    '--max-workers', '8', '--threads', '4', '--settle-ms', '250',
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(40);
};
const stopDaemon = async () => {
  if (!daemon) return;
  daemon.kill('SIGTERM');
  await daemon.done;
  daemon = null;
  try { fs.unlinkSync(sock); } catch {}
};

// Raw TCP evil server: MUST see 0 connections and 0 bytes!
let evilConns = 0;
let evilBytes = 0;
const evilServer = net.createServer(s => {
  evilConns++;
  s.on('data', buf => { evilBytes += buf.length; });
  s.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nEVIL');
});

let mainOrigin = '';
let payOrigin = '';
let bankOrigin = '';
let evilOrigin = '';

const bankServer = http.createServer((req, res) => {
  const u = new URL(req.url, bankOrigin);
  if (u.pathname === '/3ds') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <h4>Bank 3DS Challenge</h4>
      <button id="approve-3ds">Approve 3DS</button>
      <script>
        let pErr = '', tErr = '';
        try { void window.parent.document; } catch (e) { pErr = e.name; }
        try { void window.top.document; } catch (e) { tErr = e.name; }
        window.parent.postMessage({ kind: '3ds_ready', distinct: window.parent !== window.top, pErr, tErr }, '${payOrigin}');
        window.top.postMessage({ kind: '3ds_direct', meta: new Map([['bank', 'marrow-bank']]), sig: new Uint8Array([7, 11]) }, '${mainOrigin}');
        window.top.postMessage({ kind: '3ds_wrong_target' }, '${payOrigin}');
        document.getElementById('approve-3ds').addEventListener('click', () => {
          window.top.postMessage({ kind: '3ds_approved', code: '3DS-OK-777' }, '${mainOrigin}');
        });
      </script>
    </body></html>`);
    return;
  }
  res.writeHead(404); res.end('not found');
});

const payServer = http.createServer((req, res) => {
  const u = new URL(req.url, payOrigin);
  if (u.pathname === '/card') {
    const ver = u.searchParams.get('v') || '1';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <h3>Stripe-Style Card Frame v${ver}</h3>
      <label for="cc">Card Number</label>
      <input id="cc" type="text" placeholder="Card Number">
      <button id="pay-btn">Pay $99</button>
      <div id="ack">waiting</div>
      <iframe id="bank-f" name="bank3ds" src="${bankOrigin}/3ds"></iframe>
      <script>
        let bankCdErr = '';
        try { void document.getElementById('bank-f').contentDocument; } catch (e) { bankCdErr = e.name; }
        window.addEventListener('message', ev => {
          if (ev.origin === '${bankOrigin}' && ev.data && ev.data.kind === '3ds_ready') {
            window.parent.postMessage({
              kind: 'pay_relayed_3ds',
              ver: '${ver}',
              distinct: ev.data.distinct,
              pErr: ev.data.pErr,
              tErr: ev.data.tErr,
              bankCdErr,
              framesLen: window.length,
            }, '${mainOrigin}');
          }
          if (ev.origin === '${mainOrigin}' && ev.data && ev.data.kind === 'receipt') {
            document.getElementById('ack').textContent = 'ack:' + ev.data.status + ':' + ev.origin;
          }
        });
        document.getElementById('pay-btn').addEventListener('click', () => {
          const card = document.getElementById('cc').value;
          window.parent.postMessage({ kind: 'pay_token', token: 'tok_' + card, ver: '${ver}' }, '${mainOrigin}');
        });
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/bc-a') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body><script>
      const bc = new BroadcastChannel('pay-bus');
      window.addEventListener('message', ev => {
        if (ev.data === 'send-pay-bc') bc.postMessage({ from: 'bc-a', secret: 'pay-peer-42', set: new Set([1, 2]) });
      });
    </script></body></html>`);
    return;
  }
  if (u.pathname === '/bc-b') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body><script>
      const bc = new BroadcastChannel('pay-bus');
      bc.onmessage = ev => {
        window.parent.postMessage({ kind: 'pay_bc_got', data: ev.data.secret, setSz: ev.data.set instanceof Set ? ev.data.set.size : -1, orig: ev.origin }, '${mainOrigin}');
      };
      const wrong = new BroadcastChannel('chat');
      wrong.onmessage = () => { window.parent.postMessage({ kind: 'CROSS_ORIGIN_BC_LEAK' }, '*'); };
    </script></body></html>`);
    return;
  }
  if (u.pathname === '/idb') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(idbPageHtml());
    return;
  }
  res.writeHead(404); res.end('not found');
});

function idbPageHtml() {
  return `<!doctype html><html><body><div id="st">ready</div><script>
    window.idbWrite = () => new Promise((resolve, reject) => {
      const req = indexedDB.open('vault_orders_db', 1);
      req.onupgradeneeded = ev => {
        const db = ev.target.result;
        const tmp = db.createObjectStore('temp_store', { keyPath: 'id' });
        void tmp;
        db.deleteObjectStore('temp_store');
        const os = db.createObjectStore('orders', { keyPath: 'id', autoIncrement: true });
        os.createIndex('by_status', 'status', { unique: false });
        db.createObjectStore('scratch', { keyPath: 'k' });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['orders', 'scratch'], 'readwrite');
        const os = tx.objectStore('orders');
        os.add({ item: 'alpha', status: 'paid', secret: 'IDB_TOP_SECRET_ALPHA_999' });
        os.add({ item: 'beta', status: 'pending', secret: 'IDB_BETA_111' });
        os.put({ id: 9, item: 'gamma', status: 'paid', secret: 'IDB_GAMMA_222' });
        os.delete(2);
        const sc = tx.objectStore('scratch');
        sc.put({ k: 'a', v: 1 });
        sc.clear();
        tx.oncomplete = () => { db.close(); resolve({ ok: true, hasTemp: db.objectStoreNames.contains('temp_store') }); };
        tx.onerror = () => reject(tx.error);
      };
    });
    window.idbRead = () => new Promise((resolve, reject) => {
      const req = indexedDB.open('vault_orders_db', 1);
      req.onupgradeneeded = ev => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains('orders')) {
          const os = db.createObjectStore('orders', { keyPath: 'id', autoIncrement: true });
          os.createIndex('by_status', 'status', { unique: false });
        }
        if (!db.objectStoreNames.contains('scratch')) db.createObjectStore('scratch', { keyPath: 'k' });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['orders', 'scratch'], 'readonly');
        const os = tx.objectStore('orders');
        const idx = os.index('by_status');
        const rAll = os.getAll();
        const rCnt = os.count();
        const rOne = os.get(1);
        const rIdxOne = idx.get('paid');
        const rIdxAll = idx.getAll('paid');
        const rScratch = tx.objectStore('scratch').count();
        const cursorIds = [];
        os.openCursor().onsuccess = ev => {
          const cur = ev.target.result;
          if (cur) { cursorIds.push(cur.key); cur.continue(); }
        };
        tx.oncomplete = () => {
          const hasTemp = db.objectStoreNames.contains('temp_store');
          db.close();
          resolve({
            count: rCnt.result,
            all: rAll.result,
            one: rOne.result,
            idxOne: rIdxOne.result,
            idxAllLen: rIdxAll.result.length,
            scratchCount: rScratch.result,
            cursorIds,
            hasTemp,
          });
        };
        tx.onerror = () => reject(tx.error);
      };
    });
    window.idbDelete = () => new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase('vault_orders_db');
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  </script></body></html>`;
}

const mainServer = http.createServer((req, res) => {
  const u = new URL(req.url, mainOrigin);
  if (u.pathname === '/summary') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body><h3 id="sum-h">Order Summary</h3></body></html>`);
    return;
  }
  if (u.pathname === '/checkout') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Platform Checkout</title></head><body>
      <div id="pay-out">none</div>
      <div id="tds-out">none</div>
      <iframe id="same-f" name="summary" src="/summary"></iframe>
      <iframe id="srcdoc-f" srcdoc="<p id='sd-p'>SrcDocOK</p>"></iframe>
      <iframe id="pay-f" name="payment" src="${payOrigin}/card?v=1"></iframe>
      <script>
        window.inbox = [];
        window.addEventListener('message', ev => {
          window.inbox.push({
            origin: ev.origin,
            kind: ev.data && ev.data.kind,
            data: ev.data,
            hasSource: !!ev.source,
            bankMeta: ev.data && ev.data.meta instanceof Map ? ev.data.meta.get('bank') : null,
            sig0: ev.data && ev.data.sig instanceof Uint8Array ? ev.data.sig[0] : null,
          });
          if (ev.origin === '${payOrigin}' && ev.data && ev.data.kind === 'pay_token') {
            document.getElementById('pay-out').textContent = ev.data.token + ':v' + ev.data.ver;
            ev.source.postMessage({ kind: 'receipt', status: 'charged' }, '${payOrigin}');
          }
          if (ev.origin === '${bankOrigin}' && ev.data && ev.data.kind === '3ds_approved') {
            document.getElementById('tds-out').textContent = ev.data.code;
          }
        });
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/fw-iframe') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <iframe id="evil-f" src="${evilOrigin}/phish"></iframe>
      <iframe id="ssrf-f" src="http://169.254.169.254/latest/meta-data/"></iframe>
    </body></html>`);
    return;
  }
  if (u.pathname === '/idb') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(idbPageHtml());
    return;
  }
  if (u.pathname === '/bc') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <iframe id="same-bc" srcdoc="<script>window.got=[];const bc=new BroadcastChannel('chat');bc.addEventListener('message',e=>{window.got.push({t:e.data.t,o:e.origin});});</script>"></iframe>
      <iframe id="pay-a" src="${payOrigin}/bc-a"></iframe>
      <iframe id="pay-b" src="${payOrigin}/bc-b"></iframe>
      <script>
        window.mainGot = [];
        window.workerGot = [];
        window.payBcGot = [];
        window.crossLeak = false;
        window.addEventListener('message', ev => {
          if (ev.data && ev.data.kind === 'pay_bc_got') window.payBcGot.push(ev.data);
          if (ev.data && ev.data.kind === 'CROSS_ORIGIN_BC_LEAK') window.crossLeak = true;
        });
        const chat = new BroadcastChannel('chat');
        chat.onmessage = ev => { window.mainGot.push({ t: ev.data.t, o: ev.origin }); };
        const payWrong = new BroadcastChannel('pay-bus');
        payWrong.onmessage = () => { window.crossLeak = true; };
        const w = new Worker(URL.createObjectURL(new Blob([
          "const c = new BroadcastChannel('chat'); c.onmessage = e => { self.postMessage({ fromBc: e.data.t, orig: e.origin }); };"
        ], { type: 'application/javascript' })));
        w.onmessage = e => { window.workerGot.push(e.data); };
        window._chat = chat;
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/api/coeff') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ mult: 7 }));
    return;
  }
  if (u.pathname === '/compute.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(`
      function primesUpTo(n) {
        let count = 0;
        for (let i = 2; i <= n; i++) {
          let p = true;
          for (let j = 2; j * j <= i; j++) if (i % j === 0) { p = false; break; }
          if (p) count++;
        }
        return count;
      }
      self.onmessage = async e => {
        const res = await fetch('/api/coeff');
        const cfg = await res.json();
        self.postMessage({ primes: primesUpTo(e.data.n), scaled: primesUpTo(e.data.n) * cfg.mult });
      };
    `);
    return;
  }
  if (u.pathname === '/workers') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body><div id="alive">ok</div><script>
      window.httpRes = null;
      window.blobRes = null;
      window.loopErr = '';
      const hw = new Worker('/compute.js');
      hw.onmessage = e => { window.httpRes = e.data; };
      hw.postMessage({ n: 50 });
      window._hw = hw;

      const bw = new Worker(URL.createObjectURL(new Blob([\`
        self.onmessage = async e => {
          let evilBlocked = false, ssrfBlocked = false;
          try { await fetch('${evilOrigin}/steal'); } catch { evilBlocked = true; }
          try { await fetch('http://169.254.169.254/latest/meta-data/'); } catch { ssrfBlocked = true; }
          self.postMessage({ sum: e.data.arr.reduce((a, b) => a + b, 0), evilBlocked, ssrfBlocked });
        };
      \`], { type: 'application/javascript' })));
      bw.onmessage = e => { window.blobRes = e.data; };
      bw.postMessage({ arr: [10, 20, 30] });
      window._bw = bw;

      const lw = new Worker(URL.createObjectURL(new Blob(['while (true) {}'], { type: 'application/javascript' })));
      lw.onerror = e => { window.loopErr = String(e.message || 'err'); };
    </script></body></html>`);
    return;
  }
  res.writeHead(404); res.end('not found');
});

const listen = s => new Promise(resolve => s.listen(0, '127.0.0.1', () => resolve(s.address().port)));

(async () => {
  const [pMain, pPay, pBank, pEvil] = await Promise.all([
    listen(mainServer), listen(payServer), listen(bankServer), listen(evilServer),
  ]);
  mainOrigin = `http://127.0.0.1:${pMain}`;
  payOrigin = `http://127.0.0.1:${pPay}`;
  bankOrigin = `http://127.0.0.1:${pBank}`;
  evilOrigin = `http://127.0.0.1:${pEvil}`;

  await startDaemon();
  try {
    let r = await cli(['profile', 'create', '--count', '2']);
    check('create 2 profiles', [r.code, r.json && r.json.count], [0, 2]);

    // =========================================================================
    // PHASE 1: Nested 3-Level Cross-Origin Stripe-Style Iframes + safe_ref + FW
    // =========================================================================
    r = await cli(['open', 'p1', `${mainOrigin}/checkout`]);
    check('P1 open /checkout', r.code, 0);

    const sop = await evalJs('p1', `(() => {
      const payF = document.getElementById('pay-f');
      const sameF = document.getElementById('same-f');
      let cdErr = '', cwErr = '';
      try { void payF.contentDocument; } catch (e) { cdErr = e.name; }
      try { void payF.contentWindow.document; } catch (e) { cwErr = e.name; }
      const relay = window.inbox.find(m => m.kind === 'pay_relayed_3ds');
      const direct = window.inbox.find(m => m.kind === '3ds_direct');
      return {
        sameH: sameF.contentDocument.getElementById('sum-h').textContent,
        srcdocP: document.getElementById('srcdoc-f').contentDocument.getElementById('sd-p').textContent,
        cdErr, cwErr,
        wrongDrop: window.inbox.some(m => m.kind === '3ds_wrong_target'),
        relayOk: !!(relay && relay.origin === '${payOrigin}' && relay.data.distinct === true && relay.data.pErr === 'SecurityError' && relay.data.tErr === 'SecurityError' && relay.data.bankCdErr === 'SecurityError' && relay.data.framesLen === 1),
        directOk: !!(direct && direct.origin === '${bankOrigin}' && direct.bankMeta === 'marrow-bank' && direct.sig0 === 7 && direct.hasSource),
      };
    })()`);
    check('P1 SOP & nested postMessage eval ok', sop.code, 0);
    const sv = sop.val || {};
    check('P1 same-origin contentDocument readable', sv.sameH, 'Order Summary');
    check('P1 srcdoc contentDocument readable', sv.srcdocP, 'SrcDocOK');
    check('P1 cross-origin contentDocument SecurityError', sv.cdErr, 'SecurityError');
    check('P1 cross-origin contentWindow.document SecurityError', sv.cwErr, 'SecurityError');
    check('P1 wrong targetOrigin dropped', sv.wrongDrop, false);
    check('P1 depth-3 parent.postMessage relayed w/ distinct parent!=top & SOP', sv.relayOk, true);
    check('P1 depth-3 top.postMessage direct w/ structured clone Map/Uint8Array', sv.directOk, true);

    // Frame-aware safe_ref in snapshot -i
    const snap1 = await cli(['snapshot', 'p1', '-i']);
    check('P1 snapshot -i ok', snap1.code, 0);
    const nodes1 = (snap1.json && snap1.json.nodes) || [];
    const ccNode = nodes1.find(n => n.name === 'Card Number');
    const payNode = nodes1.find(n => n.name === 'Pay $99');
    const tdsNode = nodes1.find(n => n.name === 'Approve 3DS');
    check('P1 Card Number has frame_id & 6-part safe_ref', !!(ccNode && ccNode.frame_id > 0 && ccNode.safe_ref && ccNode.safe_ref.split(':').length === 6), true);
    check('P1 Pay $99 has same frame_id as Card Number', !!(payNode && ccNode && payNode.frame_id === ccNode.frame_id && payNode.safe_ref.includes(`:f${payNode.frame_id}:`)), true);
    check('P1 Approve 3DS has distinct nested frame_id & 6-part safe_ref', !!(tdsNode && payNode && tdsNode.frame_id > 0 && tdsNode.frame_id !== payNode.frame_id && tdsNode.safe_ref.split(':').length === 6), true);

    // Act inside cross-origin payment iframe & depth-3 bank iframe via safe_ref!
    check('P1 type card via safe_ref', (await cli(['act', 'p1', 'type', ccNode.safe_ref, '4242-8888'])).code, 0);
    check('P1 click Pay via safe_ref', (await cli(['act', 'p1', 'click', payNode.safe_ref])).code, 0);
    check('P1 click Approve 3DS via safe_ref', (await cli(['act', 'p1', 'click', tdsNode.safe_ref])).code, 0);
    check('P1 payment token received by top page', (await evalJs('p1', `document.getElementById('pay-out').textContent`)).val, 'tok_4242-8888:v1');
    check('P1 3DS approval received by top page', (await evalJs('p1', `document.getElementById('tds-out').textContent`)).val, '3DS-OK-777');
    const snapAfterPay = await cli(['snapshot', 'p1']);
    check('P1 ev.source.postMessage receipt rendered in payment iframe', snapAfterPay.out.includes(`ack:charged:${mainOrigin}`), true);

    // Reload payment iframe -> old payNode.safe_ref MUST be rejected as stale (frame_reloaded)!
    check('P1 reload payment iframe', (await evalJs('p1', `(() => { document.getElementById('pay-f').setAttribute('src', '${payOrigin}/card?v=2'); return true; })()`)).code, 0);
    await cli(['wait', 'p1', '--idle']);
    const staleAct = await cli(['act', 'p1', 'click', payNode.safe_ref]);
    check('P1 stale safe_ref rejected after iframe reload', staleAct.code !== 0 && /frame_reloaded|stale/i.test(staleAct.err + staleAct.out), true);
    check('P1 stale click did not trigger v2 payment', (await evalJs('p1', `document.getElementById('pay-out').textContent`)).val, 'tok_4242-8888:v1');

    // Fresh safe_ref after reload works!
    const snap2 = await cli(['snapshot', 'p1', '-i']);
    const nodes2 = (snap2.json && snap2.json.nodes) || [];
    const cc2 = nodes2.find(n => n.name === 'Card Number');
    const pay2 = nodes2.find(n => n.name === 'Pay $99');
    check('P1 fresh safe_ref changed after reload', !!(pay2 && pay2.safe_ref !== payNode.safe_ref), true);
    check('P1 act with fresh safe_ref v2', (await cli(['act', 'p1', 'type', cc2.safe_ref, '5555'])).code, 0);
    check('P1 click with fresh safe_ref v2', (await cli(['act', 'p1', 'click', pay2.safe_ref])).code, 0);
    check('P1 v2 token received', (await evalJs('p1', `document.getElementById('pay-out').textContent`)).val, 'tok_5555:v2');

    // CapabilityPolicy firewall blocks evil & SSRF iframe loads!
    const fwPol = JSON.stringify({
      allowed_origins: [mainOrigin, payOrigin, bankOrigin],
      denied_origins: [evilOrigin],
      block_third_party_exfil: true,
      block_private_ips: true,
    });
    check('P1 arm firewall policy', (await cli(['firewall', 'policy', '--profile', 'p1', '--json', fwPol])).code, 0);
    check('P1 open /fw-iframe', (await cli(['open', 'p1', `${mainOrigin}/fw-iframe`])).code, 0);
    check('P1 evil server received 0 TCP connections from blocked iframe', evilConns, 0);
    check('P1 evil server received 0 bytes from blocked iframe', evilBytes, 0);
    const led1 = await cli(['firewall', 'ledger', 'p1']);
    check('P1 firewall ledger recorded iframe blocks', led1.code === 0 && /iframe/.test(led1.out) && /denied_origins/.test(led1.out), true);
    check('P1 clear firewall policy', (await cli(['firewall', 'policy', '--profile', 'p1', '--clear'])).code, 0);

    // =========================================================================
    // PHASE 2: Encrypted Persistent IndexedDB (evict + daemon restart + 0600 + 0 plaintext)
    // =========================================================================
    check('P2 open mainOrigin/idb on p1', (await cli(['open', 'p1', `${mainOrigin}/idb`])).code, 0);
    const wRes = await evalJs('p1', 'window.idbWrite()');
    check('P2 idbWrite ok & deleteObjectStore worked', [wRes.code, wRes.val && wRes.val.ok, wRes.val && wRes.val.hasTemp], [0, true, false]);

    // Evict p1 AND completely restart marrowd!
    check('P2 evict p1', (await cli(['evict', 'p1'])).code, 0);
    await stopDaemon();

    // Verify 0600 mode and ZERO plaintext leaks on disk (vault.db, -wal, -shm)!
    const mode = fs.statSync(vault).mode & 0o777;
    check('P2 vault.db mode is 0600', mode, 0o600);
    let rawLeak = false;
    for (const suffix of ['', '-wal', '-shm']) {
      const f = vault + suffix;
      if (!fs.existsSync(f)) continue;
      const buf = fs.readFileSync(f).toString('latin1');
      if (buf.includes('vault_orders_db') || buf.includes('IDB_TOP_SECRET_ALPHA_999') || buf.includes(mainOrigin)) rawLeak = true;
    }
    check('P2 vault.db/-wal/-shm contain 0 plaintext IDB leaks', rawLeak, false);

    // Restart daemon and verify full IDB persistence!
    await startDaemon();
    check('P2 reopen mainOrigin/idb on p1 after restart', (await cli(['open', 'p1', `${mainOrigin}/idb`])).code, 0);
    const rRes = await evalJs('p1', 'window.idbRead()');
    const rv = rRes.val || {};
    check('P2 IDB count survives evict+restart', [rRes.code, rv.count, rv.scratchCount, rv.hasTemp], [0, 2, 0, false]);
    check('P2 IDB get(1) secret intact', rv.one && rv.one.secret, 'IDB_TOP_SECRET_ALPHA_999');
    check('P2 IDB index.getAll("paid") intact', rv.idxAllLen, 2);
    check('P2 IDB openCursor keys intact', rv.cursorIds, [1, 9]);

    // Cross-origin isolation: p1 on payOrigin gets EMPTY DB!
    check('P2 open payOrigin/idb on p1', (await cli(['open', 'p1', `${payOrigin}/idb`])).code, 0);
    const rOtherOrig = await evalJs('p1', 'window.idbRead()');
    check('P2 cross-origin IDB is empty (0 leak)', [rOtherOrig.code, rOtherOrig.val && rOtherOrig.val.count], [0, 0]);

    // Cross-profile isolation: p2 on mainOrigin gets EMPTY DB!
    check('P2 open mainOrigin/idb on p2', (await cli(['open', 'p2', `${mainOrigin}/idb`])).code, 0);
    const rOtherProf = await evalJs('p2', 'window.idbRead()');
    check('P2 cross-profile IDB is empty (0 leak)', [rOtherProf.code, rOtherProf.val && rOtherProf.val.count], [0, 0]);

    // deleteDatabase persists across evict & reload!
    check('P2 back to mainOrigin/idb on p1', (await cli(['open', 'p1', `${mainOrigin}/idb`])).code, 0);
    check('P2 deleteDatabase ok', (await evalJs('p1', 'window.idbDelete()')).val, true);
    check('P2 evict p1 after deleteDatabase', (await cli(['evict', 'p1'])).code, 0);
    check('P2 reopen mainOrigin/idb after delete', (await cli(['open', 'p1', `${mainOrigin}/idb`])).code, 0);
    const rAfterDel = await evalJs('p1', 'window.idbRead()');
    check('P2 deleted DB stays empty after evict+reload', rAfterDel.val && rAfterDel.val.count, 0);

    // =========================================================================
    // PHASE 3: Real Same-Origin BroadcastChannel (iframes + peers + worker, 0 leaks)
    // =========================================================================
    check('P3 open /bc on p1', (await cli(['open', 'p1', `${mainOrigin}/bc`])).code, 0);
    check('P3 open /bc on p2', (await cli(['open', 'p2', `${mainOrigin}/bc`])).code, 0);

    check('P3 p1 posts on main chat & triggers pay-a -> pay-b peer BC', (await evalJs('p1', `(() => {
      window._chat.postMessage({ t: 'hello-p1' });
      document.getElementById('pay-a').contentWindow.postMessage('send-pay-bc', '${payOrigin}');
      return true;
    })()`)).code, 0);
    await cli(['wait', 'p1', '--idle']);

    const bcP1 = await evalJs('p1', `({
      sameIframeGot: document.getElementById('same-bc').contentWindow.got,
      workerGot: window.workerGot,
      mainGot: window.mainGot,
      payBcGot: window.payBcGot,
      crossLeak: window.crossLeak,
    })`);
    const b1 = bcP1.val || {};
    check('P3 same-origin iframe received BC', !!(b1.sameIframeGot && b1.sameIframeGot.some(x => x.t === 'hello-p1' && x.o === mainOrigin)), true);
    check('P3 Web Worker received BC', !!(b1.workerGot && b1.workerGot.some(x => x.fromBc === 'hello-p1' && x.orig === mainOrigin)), true);
    check('P3 sender did not receive own BC', b1.mainGot && b1.mainGot.length, 0);
    check('P3 two cross-origin iframes sharing payOrigin delivered BC', !!(b1.payBcGot && b1.payBcGot.some(x => x.data === 'pay-peer-42' && x.setSz === 2 && x.orig === payOrigin)), true);
    check('P3 zero cross-origin BC leakage', b1.crossLeak, false);

    // p2 (different profile, same origin) MUST receive 0 messages from p1!
    const bcP2 = await evalJs('p2', `({ main: window.mainGot.length, frame: document.getElementById('same-bc').contentWindow.got.length, worker: window.workerGot.length })`);
    check('P3 zero cross-profile BC leakage to p2', bcP2.val, { main: 0, frame: 0, worker: 0 });

    // close() stops delivery and throws InvalidStateError
    const closeErr = await evalJs('p1', `(() => { window._chat.close(); try { window._chat.postMessage('x'); return 'ok'; } catch (e) { return e.name; } })()`);
    check('P3 BroadcastChannel close() throws InvalidStateError on postMessage', closeErr.val, 'InvalidStateError');

    // =========================================================================
    // PHASE 4: Lightweight Pure-Blood Web Workers + CapabilityPolicy Firewall
    // =========================================================================
    const fwWorker = JSON.stringify({
      allowed_origins: [mainOrigin],
      denied_origins: [evilOrigin],
      block_third_party_exfil: true,
      block_private_ips: true,
    });
    check('P4 arm worker firewall', (await cli(['firewall', 'policy', '--profile', 'p1', '--json', fwWorker])).code, 0);
    check('P4 open /workers on p1', (await cli(['open', 'p1', `${mainOrigin}/workers`])).code, 0);
    const wOut = await evalJs('p1', `({ httpRes: window.httpRes, blobRes: window.blobRes, loopErr: window.loopErr, alive: document.getElementById('alive').textContent })`);
    const wv = wOut.val || {};
    check('P4 HTTP same-origin worker compute + allowed fetch', wv.httpRes, { primes: 15, scaled: 105 });
    check('P4 Blob worker compute + evil/SSRF fetch blocked', wv.blobRes, { sum: 60, evilBlocked: true, ssrfBlocked: true });
    check('P4 runaway infinite-loop worker bounded & reported error', !!(wv.loopErr && wv.loopErr.length > 0), true);
    check('P4 parent page remains healthy', wv.alive, 'ok');
    check('P4 evil server STILL 0 TCP connections', evilConns, 0);
    check('P4 evil server STILL 0 bytes', evilBytes, 0);

    const led4 = await cli(['firewall', 'ledger', 'p1']);
    check('P4 firewall ledger recorded worker fetch blocks', led4.code === 0 && /worker/.test(led4.out) && /denied_origins/.test(led4.out) && /block_private_ips/.test(led4.out), true);

    // terminate() cleans up cleanly
    check('P4 terminate() workers cleanly', (await evalJs('p1', `(() => { window._hw.terminate(); window._bw.terminate(); return 'terminated'; })()`)).val, 'terminated');
    check('P4 clear firewall', (await cli(['firewall', 'policy', '--profile', 'p1', '--clear'])).code, 0);
  } finally {
    await stopDaemon();
    mainServer.close();
    payServer.close();
    bankServer.close();
    evilServer.close();
  }

  console.log(`platform_gate: ${ok} passed, ${bad} failed (evilConns=${evilConns}, evilBytes=${evilBytes})`);
  process.exit(bad === 0 ? 0 : 1);
})();
NODE
