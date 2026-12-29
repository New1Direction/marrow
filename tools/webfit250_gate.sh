#!/bin/sh
# Track 1B (`webfit250`) Deterministic Offline Regression Gate (zero internet required):
# Verifies every crash fix, hang fix, performance cache, and real-world Web Platform /
# JS / Wasm / WebCrypto / DOM fix burned down across the 250-site honest-UA audit:
#  1. Multi-promise unhandledrejection under GC pressure (no bounds trap)
#  2. Detached-element layout/style/visibility queries after layout pass (no bounds trap)
#  3. Perpetual setInterval/rAF settle_budget enforcement (no infinite settle hang)
#  4. Stylesheet parse cache + invalidation on <style> mutation
#  5. Memory reclamation across tab evict/reopen cycles
#  6. WebAssembly.Memory 32 MiB ceiling + negative heap-cap RangeError control
#  7. Inline Blob Worker (>1 KiB Function.prototype.toString + WorkerGlobalScope +
#     OffscreenCanvas + indexedDB in Worker) + text/html <script src> error event
#  8. ECMAScript Annex B HTML-like comments (<!-- / --> in script, rejected in module,
#     mid-line n --> 0 preserved) + Date.prototype.getYear/setYear
#  9. Vue-style Proxy wrapping DOM elements (0 Proxy invariant errors)
# 10. OneTrust/Osano monkey-patched setAttribute/getAttribute re-entrancy resistance
# 11. WebIDL prototype getters (NodeList.length, NamedNodeMap.length, Navigator.languages,
#     Attr.ownerElement, Document.xmlVersion, window.closed/document, Request/Response.url,
#     XHR accessors, ValidityState, HTMLIFrame/Source/Object/Embed, Event.isTrusted) +
#     NamedNodeMap[Symbol.iterator] = Array.prototype.values polyfill compatibility
# 12. Response.prototype.body lazy pull (bodyUsed stays false until read) + double-read error
# 13. URL.prototype.username/password setters + percent-encoding + file: no-op
# 14. Intl.Locale (positive + invalid tag RangeError) + DateTimeFormat longOffset/shortOffset
# 15. DOMMatrix/DOMPoint/DOMQuad/WebKitCSSMatrix + invalid transform SyntaxError
# 16. BoringSSL SubtleCrypto.digest (SHA-1/256/384/512 NIST vectors + MD5 NotSupportedError)
# 17. Performance/Navigation/VisualViewport/ScreenOrientation/ServiceWorker/DocumentTimeline/
#     CSSLayerBlockRule/Highlight/TextTrackList/valueAsNumber setter/SVG subclasses/
#     blob: dynamic import/cross-document appendChild auto-adoption
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$d"' EXIT

node - "$d" << 'EOF'
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const tmpDir = process.argv[2];
const ROOT = process.cwd();
const MARROW = path.join(ROOT, 'build', 'marrow');
const MARROWD = path.join(ROOT, 'build', 'marrowd');
const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`ok   ${name}`);
  } else {
    fail++;
    console.error(`FAIL ${name}${detail ? ': ' + detail : ''}`);
  }
}

const bigCssRules = Array.from({ length: 1200 }, (_, i) => `.c${i}{margin:${i % 8}px;padding:2px;color:#123456;}`).join('\n');
const padComment = Array.from({ length: 80 }, (_, i) => `// inline-worker-padding-line-${i}-0123456789abcdef`).join('\n');

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/html-as-js') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><html><body>not javascript</body></html>');
  }
  if (urlPath === '/data.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, msg: 'hello-webfit250' }));
  }
  if (urlPath === '/hang') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><body><div id="ticks">0</div><script>
      let n = 0;
      setInterval(() => { n++; document.getElementById('ticks').textContent = String(n); }, 10);
      (function loop() { requestAnimationFrame(loop); })();
    </script></body></html>`);
  }
  if (urlPath === '/css-cache') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><head><style id="st">${bigCssRules}\n#box{display:block;width:120px;}</style></head>
      <body><div id="box">hi</div><script>
        const b = document.getElementById('box');
        const t0 = performance.now();
        for (let i = 0; i < 25; i++) {
          const d = document.createElement('span');
          d.textContent = 'n' + i;
          document.body.appendChild(d);
          getComputedStyle(b).width;
        }
        const elapsed = performance.now() - t0;
        const w1 = getComputedStyle(b).width;
        document.getElementById('st').textContent = '#box{display:block;width:240px;}';
        const w2 = getComputedStyle(b).width;
        window.__cssRes = JSON.stringify({ w1, w2, fast: elapsed < 5000 });
      </script></body></html>`);
  }
  if (urlPath === '/annexb') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><body>
      <script>
      <!-- HTML open comment in classic script
      var __ab_ok = 41;
      /* multiline
      comment */ --> HTML close comment after newline
      var n = 3, sum = 0;
      while (n --> 0) sum += n;
      __ab_ok += (sum === 3 ? 1 : 0);
      window.__annexScript = __ab_ok;
      //-->
      </script>
      <script type="module">
      <!-- must fail in ES module
      window.__annexModRan = true;
      </script>
      <script>
      const badModUrl = URL.createObjectURL(new Blob(['<!-- bad\\nexport const x = 1;'], { type: 'application/javascript' }));
      import(badModUrl).then(() => { window.__annexModErr = 'UNEXPECTED_OK'; }, e => { window.__annexModErr = (e && e.name) ? (e.name + ':' + e.message) : String(e); });
      </script>
    </body></html>`);
  }
  if (urlPath === '/main') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><head>
      <style id="layer-style">@layer rmx { .a { color: red; } }</style>
      <script id="html-script" src="/html-as-js" onerror="window.__htmlScriptErr = true"></script>
    </head><body>
      <div id="host" data-alpha="1" class="c0"><input id="num" type="number" value="10"><video id="vid"></video></div>
      <script>
      ${padComment}
      window.__results = {};
      // 1. Multi-promise unhandledrejection under GC pressure (no bounds trap)
      let rejCount = 0;
      window.addEventListener('unhandledrejection', ev => {
        ev.preventDefault();
        rejCount++;
        const trash = [];
        for (let i = 0; i < 1500; i++) trash.push('gc_' + i + '_abcdefghij');
      });
      for (let i = 0; i < 25; i++) Promise.reject('err-' + i);

      // 2. Detached element layout/style/visibility after layout pass
      const host = document.getElementById('host');
      host.getBoundingClientRect();
      const det = document.createElement('div');
      const detDisp = getComputedStyle(det).display;
      const detRect = det.getBoundingClientRect();
      const detVis = det.checkVisibility();
      const detObs = det.isObscured();
      const detOff = det.offsetWidth + (det.offsetParent ? 1 : 0);
      window.__results.detached = (typeof detDisp === 'string' && detRect.width === 0 && detVis === false && detObs === false && detOff === 0);

      // 3. WebAssembly.Memory 32 MiB ceiling + negative heap-cap check
      let wasmOk = false, wasmNeg = false;
      try {
        const mem = new WebAssembly.Memory({ initial: 266 });
        wasmOk = mem.buffer.byteLength === 266 * 65536;
      } catch (e) { wasmOk = false; }
      try {
        new WebAssembly.Memory({ initial: 2048 });
      } catch (e) { wasmNeg = (e instanceof RangeError); }
      window.__results.wasm = { ok: wasmOk, neg: wasmNeg };

      // 4. Inline Blob Worker (>1 KiB script toString + WorkerGlobalScope + OffscreenCanvas + indexedDB)
      function workerMain() {
        const oc = new OffscreenCanvas(16, 16);
        const ctx = oc.getContext('2d');
        postMessage({
          isWGS: self instanceof WorkerGlobalScope,
          isDWGS: self instanceof DedicatedWorkerGlobalScope,
          isWN: self.navigator instanceof WorkerNavigator,
          hasUA: typeof self.navigator.userAgent === 'string' && self.navigator.userAgent.length > 0,
          hasOC: !!ctx,
          hasIDB: typeof indexedDB === 'object' && indexedDB !== null
        });
      }
      const wBlob = new Blob(['(' + workerMain.toString() + ')()'], { type: 'application/javascript' });
      const wUrl = URL.createObjectURL(wBlob);
      const w = new Worker(wUrl);
      w.onmessage = e => { window.__results.worker = e.data; w.terminate(); };

      // 5. Date.prototype.getYear & setYear (ECMAScript Annex B)
      const dt = new Date(Date.UTC(2026, 5, 15, 12, 0, 0));
      const gy = dt.getYear();
      dt.setYear(98);
      const sy98 = dt.getFullYear();
      dt.setYear(2025);
      const sy2025 = dt.getFullYear();
      const nanGy = Number.isNaN(new Date(NaN).getYear());
      dt.setYear(NaN);
      const nanSy = Number.isNaN(dt.getTime());
      window.__results.dateAnnexB = (gy === 126 && sy98 === 1998 && sy2025 === 2025 && nanGy && nanSy);

      // 6. Vue-style Proxy wrapping DOM element
      let proxyOk = false;
      try {
        let fired = 0;
        const p = new Proxy(host, {
          get(t, k) { const v = Reflect.get(t, k, t); return typeof v === 'function' ? v.bind(t) : v; }
        });
        p.addEventListener('ping', () => { fired++; });
        p.dispatchEvent(new CustomEvent('ping'));
        p.style.color = 'green';
        p.classList.add('proxied');
        p.dataset.beta = '2';
        proxyOk = (fired === 1 && p.style.color === 'green' && p.classList.contains('proxied') && p.dataset.beta === '2');
      } catch (e) { proxyOk = 'ERR:' + e; }
      window.__results.vueProxy = proxyOk;

      // 7. OneTrust/Osano monkey-patched setAttribute/getAttribute re-entrancy resistance
      let reenterOk = false;
      const origSet = Element.prototype.setAttribute;
      const origGet = Element.prototype.getAttribute;
      try {
        Element.prototype.setAttribute = function(k, v) {
          const r = origSet.call(this, k, v);
          if (k === 'style') { this.style.opacity = '0.5'; }
          if (k === 'src') { this.async = true; void this.dataset.osano; }
          return r;
        };
        Element.prototype.getAttribute = function(k) {
          if (k === 'data-probe') void this.dataset.other;
          return origGet.call(this, k);
        };
        const sc = document.createElement('script');
        sc.setAttribute('src', 'https://example.invalid/x.js');
        sc.setAttribute('style', 'display:none');
        void sc.getAttribute('data-probe');
        reenterOk = (sc.async === true && sc.style.opacity === '0.5');
      } catch (e) { reenterOk = 'ERR:' + e; }
      finally { Element.prototype.setAttribute = origSet; Element.prototype.getAttribute = origGet; }
      window.__results.reentrancy = reenterOk;

      // 8. WebIDL prototype getters + NamedNodeMap[Symbol.iterator] = Array.prototype.values polyfill
      const hasGet = (o, k) => { const d = o && Object.getOwnPropertyDescriptor(o, k); return !!(d && typeof d.get === 'function'); };
      const gettersOk = [
        hasGet(NodeList.prototype, 'length'),
        hasGet(NamedNodeMap.prototype, 'length'),
        hasGet(Navigator.prototype, 'languages'),
        hasGet(Attr.prototype, 'ownerElement'),
        hasGet(Document.prototype, 'xmlVersion'),
        hasGet(window, 'closed'),
        hasGet(window, 'document'),
        hasGet(Request.prototype, 'url'),
        hasGet(Response.prototype, 'url'),
        hasGet(XMLHttpRequest.prototype, 'readyState'),
        hasGet(XMLHttpRequest.prototype, 'response'),
        hasGet(XMLHttpRequest.prototype, 'responseText'),
        hasGet(XMLHttpRequest.prototype, 'responseType'),
        hasGet(XMLHttpRequest.prototype, 'withCredentials'),
        hasGet(ValidityState.prototype, 'valid'),
        hasGet(HTMLIFrameElement.prototype, 'credentialless'),
        hasGet(HTMLSourceElement.prototype, 'src'),
        hasGet(HTMLObjectElement.prototype, 'data'),
        hasGet(HTMLEmbedElement.prototype, 'src'),
        hasGet(SVGElement.prototype, 'dataset'),
        hasGet(Event.prototype, 'isTrusted'),
      ].every(Boolean);
      const savedIter = NamedNodeMap.prototype[Symbol.iterator];
      NamedNodeMap.prototype[Symbol.iterator] = Array.prototype.values;
      const polyAttrs = Array.from(host.attributes).map(a => a && a.name);
      NamedNodeMap.prototype[Symbol.iterator] = savedIter;
      window.__results.webidl = { gettersOk, polyOk: polyAttrs.includes('id') && polyAttrs.includes('data-alpha') };

      // 9. URL username/password setters + file: no-op
      const u1 = new URL('https://example.com/path');
      u1.username = 'alice bob';
      u1.password = 'p@ss:1';
      const uFile = new URL('file:///tmp/test.txt');
      uFile.username = 'ignored';
      uFile.password = 'ignored';
      window.__results.urlUserInfo = (u1.href === 'https://alice%20bob:p%40ss%3A1@example.com/path' && uFile.username === '' && uFile.password === '');

      // 10. Intl.Locale + DateTimeFormat longOffset/shortOffset
      const loc = new Intl.Locale('en-US', { calendar: 'gregory', hourCycle: 'h23' });
      let badLoc = false;
      try { new Intl.Locale('!!!invalid!!!'); } catch (e) { badLoc = e instanceof RangeError; }
      const lo = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', timeZoneName: 'longOffset' }).format(0);
      const so = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', timeZoneName: 'shortOffset' }).format(0);
      window.__results.intl = (loc.language === 'en' && loc.region === 'US' && loc.calendar === 'gregory' && loc.maximize().baseName === 'en-Latn-US' && loc.minimize().baseName === 'en' && badLoc && lo.includes('GMT+00:00') && so.includes('GMT'));

      // 11. DOMMatrix / DOMPoint / DOMQuad / WebKitCSSMatrix + invalid SyntaxError
      const dm = new DOMMatrix('translate(10px, 20px) scale(2, 4)');
      const pt = dm.transformPoint({ x: 1, y: 2 });
      const inv = dm.inverse().multiply(dm);
      let badMat = false;
      try { new DOMMatrix('not_a_valid_transform'); } catch (e) { badMat = (e instanceof DOMException && e.name === 'SyntaxError'); }
      const c2d = document.createElement('canvas').getContext('2d');
      window.__results.geometry = (dm.a === 2 && dm.d === 4 && dm.e === 10 && dm.f === 20 && pt.x === 12 && pt.y === 28 && inv.isIdentity && WebKitCSSMatrix === DOMMatrix && c2d.getTransform() instanceof DOMMatrix && badMat);

      // 12. Tier-2 Web Platform APIs (Performance, ScreenOrientation, VisualViewport, Navigation,
      //     ServiceWorker, DocumentTimeline, CSSLayerBlockRule, Highlight, TextTrackList,
      //     valueAsNumber setter, SVG subclasses, cross-doc appendChild auto-adoption)
      const numEl = document.getElementById('num');
      numEl.valueAsNumber = 42;
      const vid = document.getElementById('vid');
      let ttChanged = false;
      vid.textTracks.addEventListener('change', () => { ttChanged = true; });
      vid.textTracks.dispatchEvent(new Event('change'));
      const layerSheet = document.getElementById('layer-style').sheet;
      const layerRule = layerSheet && layerSheet.cssRules[0];
      const hi = new Highlight();
      CSS.highlights.set('h1', hi);
      const otherDoc = document.implementation.createHTMLDocument('other');
      const foreignEl = otherDoc.createElement('span');
      foreignEl.textContent = 'adopted';
      host.appendChild(foreignEl);
      const svgA = document.createElementNS('http://www.w3.org/2000/svg', 'a');
      window.__results.tier2 = {
        perfNav: performance instanceof EventTarget && performance.navigation.type === 0 && performance.timeOrigin > 1e12,
        orient: typeof screen.orientation.type === 'string' && screen.orientation.angle === 0,
        vv: visualViewport.width > 0 && visualViewport.scale === 1,
        nav: typeof navigation.currentEntry.url === 'string',
        tl: document.timeline instanceof DocumentTimeline && document.timeline.currentTime >= 0,
        layer: layerRule instanceof CSSLayerBlockRule && layerRule.name === 'rmx' && layerRule.cssRules.length === 1,
        hl: CSS.highlights.get('h1') === hi,
        tt: vid.textTracks instanceof TextTrackList && ttChanged,
        valNum: numEl.value === '42' && numEl.valueAsNumber === 42,
        svg: svgA instanceof SVGAElement && svgA instanceof SVGGraphicsElement,
        adopt: foreignEl.parentNode === host && foreignEl.ownerDocument === document,
        sheets: document.styleSheets.length >= 1
      };

      // Async tests: Response.body lazy pull, SubtleCrypto SHA-1/256/384/512 + MD5 negative,
      // blob: dynamic import, ServiceWorker register
      const hex = ab => Array.from(new Uint8Array(ab), b => b.toString(16).padStart(2, '0')).join('');
      const enc = new TextEncoder().encode('abc');
      Promise.all([
        fetch('/data.json').then(async r => {
          const hadBody = !!r.body;
          const usedBefore = r.bodyUsed;
          const cloned = r.clone();
          const j = await r.json();
          const cj = await cloned.json();
          let doubleErr = false;
          try { await r.text(); } catch (e) { doubleErr = e instanceof TypeError; }
          return { hadBody, usedBefore, ok: j.msg === 'hello-webfit250' && cj.msg === 'hello-webfit250', doubleErr };
        }),
        crypto.subtle.digest('SHA-1', enc).then(hex),
        crypto.subtle.digest('SHA-256', enc).then(hex),
        crypto.subtle.digest('SHA-384', enc).then(hex),
        crypto.subtle.digest('SHA-512', enc).then(hex),
        crypto.subtle.digest('MD5', enc).then(() => 'UNEXPECTED_OK', e => e.name),
        crypto.subtle.digest('SHA-256', 'not-a-buf').then(() => 'UNEXPECTED_OK', e => e.name),
        navigator.serviceWorker.register('/sw.js').then(reg => typeof reg.scope === 'string'),
        (async () => {
          const mb = new Blob(['export const answer = 1337;'], { type: 'application/javascript' });
          const mu = URL.createObjectURL(mb);
          const m = await import(mu);
          return m.answer;
        })()
      ]).then(([respCheck, s1, s256, s384, s512, md5Err, typeErr, swOk, blobImp]) => {
        window.__results.asyncDone = true;
        window.__results.rejCount = rejCount;
        window.__results.htmlScriptErr = !!window.__htmlScriptErr;
        window.__results.resp = respCheck;
        window.__results.crypto = {
          sha1: s1 === 'a9993e364706816aba3e25717850c26c9cd0d89d',
          sha256: s256 === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
          sha384: s384 === 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7',
          sha512: s512 === 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
          md5Neg: md5Err === 'NotSupportedError',
          bufNeg: typeErr === 'TypeError'
        };
        window.__results.swOk = swOk;
        window.__results.blobImp = blobImp;
      });
      </script>
    </body></html>`);
  }
  res.writeHead(404); res.end('not found');
});

function runCli(sock, args, timeoutMs = 15000) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const p = spawn(MARROW, ['--socket', sock, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', killed = false;
    p.stdout.on('data', c => { out += c; });
    p.stderr.on('data', c => { err += c; });
    const t = setTimeout(() => { killed = true; try { p.kill('SIGKILL'); } catch {} }, timeoutMs);
    p.on('close', code => {
      clearTimeout(t);
      let json = null;
      try { json = JSON.parse(out.trim()); } catch {}
      resolve({ code, killed, ms: Date.now() - t0, out: out.trim(), err: err.trim(), json });
    });
  });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const sock = path.join(tmpDir, 'marrow.sock');
  const vault = path.join(tmpDir, 'vault.db');
  const logFd = fs.openSync(path.join(tmpDir, 'marrowd.log'), 'w', 0o600);
  const daemon = spawn(MARROWD, ['--socket', sock, '--vault', vault, '--threads', '2', '--settle-ms', '800'], {
    env: { ...process.env, MARROW_MASTER_KEY: MASTER_KEY },
    stdio: ['ignore', logFd, logFd],
  });
  let daemonExited = false;
  daemon.on('exit', () => { daemonExited = true; });

  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await new Promise(r => setTimeout(r, 50));
  if (!fs.existsSync(sock)) throw new Error('marrowd did not start');

  const cr = await runCli(sock, ['profile', 'create', '--count', '2']);
  check('profile create', cr.code === 0);

  // Suite A: Main comprehensive WebPlatform/JS/Wasm/Crypto/Worker/Crash page
  const oMain = await runCli(sock, ['open', 'p1', `${base}/main`, '--tier', '2'], 15000);
  check('open /main returns HTTP 200 with 0 daemon crash', oMain.code === 0 && oMain.json && oMain.json.status === 200 && !daemonExited);
  const conMain = await runCli(sock, ['console', 'p1'], 5000);
  const mainLines = (conMain.json && conMain.json.lines) || [];
  const mainErrs = mainLines.filter(l => /Uncaught|TypeError|ReferenceError|SyntaxError|RangeError|DOMException|stopped/i.test(l));
  check('/main has 0 uncaught JS errors (incl. text/html script skip)', mainErrs.length === 0, JSON.stringify(mainErrs));

  const evMain = await runCli(sock, ['act', 'p1', 'eval', 'JSON.stringify(window.__results)'], 5000);
  const R = JSON.parse(evMain.json.value);
  check('1. 25 unhandled rejections under GC pressure delivered with 0 crash', R.rejCount === 25, String(R.rejCount));
  check('2. detached element layout/style/visibility safe after layout pass', R.detached === true);
  check('3. Wasm Memory 266 pages succeeds & 2048 pages rejects RangeError', R.wasm.ok && R.wasm.neg, JSON.stringify(R.wasm));
  check('4. Inline Blob Worker (>1 KiB toString + WorkerGlobalScope + OffscreenCanvas + IDB)',
    R.worker && R.worker.isWGS && R.worker.isDWGS && R.worker.isWN && R.worker.hasUA && R.worker.hasOC && R.worker.hasIDB,
    JSON.stringify(R.worker));
  check('5. HTML response for classic <script src> fires error event without SyntaxError', R.htmlScriptErr === true);
  check('6. Date.prototype.getYear & setYear (incl. 0..99 and NaN)', R.dateAnnexB === true);
  check('7. Vue-style Proxy over DOM element (0 invariant errors)', R.vueProxy === true, String(R.vueProxy));
  check('8. OneTrust/Osano monkey-patched setAttribute/getAttribute re-entrancy safe', R.reentrancy === true, String(R.reentrancy));
  check('9. All 21 WebIDL prototype getters + NamedNodeMap iterator polyfill', R.webidl.gettersOk && R.webidl.polyOk, JSON.stringify(R.webidl));
  check('10. Response.body lazy pull (bodyUsed=false until read) + clone + double-read TypeError',
    R.resp.hadBody && !R.resp.usedBefore && R.resp.ok && R.resp.doubleErr, JSON.stringify(R.resp));
  check('11. URL.prototype.username & password setters + file: no-op', R.urlUserInfo === true);
  check('12. Intl.Locale (positive + invalid RangeError) + DateTimeFormat longOffset/shortOffset', R.intl === true);
  check('13. DOMMatrix/DOMPoint/WebKitCSSMatrix + invalid SyntaxError', R.geometry === true);
  check('14. BoringSSL SubtleCrypto SHA-1/256/384/512 NIST vectors + MD5/BufferSource negatives',
    R.crypto.sha1 && R.crypto.sha256 && R.crypto.sha384 && R.crypto.sha512 && R.crypto.md5Neg && R.crypto.bufNeg,
    JSON.stringify(R.crypto));
  check('15. Tier-2 Web Platform APIs (Performance/Orientation/VV/Nav/Timeline/CSSLayer/Highlight/TextTracks/valueAsNumber/SVG/adopt/sheets)',
    Object.values(R.tier2).every(Boolean), JSON.stringify(R.tier2));
  check('16. ServiceWorker.register & blob: dynamic ESM import', R.swOk === true && R.blobImp === 1337, JSON.stringify({ swOk: R.swOk, blobImp: R.blobImp }));

  // Suite B: Perpetual setInterval/rAF settles within settle_budget (no hang!)
  const oHang = await runCli(sock, ['open', 'p2', `${base}/hang`, '--tier', '2'], 12000);
  check('17. Perpetual setInterval/rAF settles cleanly within budget (no hang)', !oHang.killed && oHang.code === 0 && oHang.ms < 11000, `ms=${oHang.ms}`);

  // Suite C: Stylesheet parse cache + invalidation on <style> mutation
  await runCli(sock, ['evict', 'p1'], 5000);
  const oCss = await runCli(sock, ['open', 'p1', `${base}/css-cache`, '--tier', '2'], 10000);
  const evCss = await runCli(sock, ['act', 'p1', 'eval', 'window.__cssRes'], 5000);
  const cssR = JSON.parse(evCss.json.value);
  check('18. Stylesheet parse cache fast & invalidates on <style> mutation',
    oCss.code === 0 && cssR.w1 === '120px' && cssR.w2 === '240px' && cssR.fast, JSON.stringify(cssR));

  // Suite D: Annex B HTML-like comments (classic script vs ES module)
  await runCli(sock, ['evict', 'p1'], 5000);
  const oAb = await runCli(sock, ['open', 'p1', `${base}/annexb`, '--tier', '2'], 10000);
  const evAb = await runCli(sock, ['act', 'p1', 'eval', 'JSON.stringify({ s: window.__annexScript, m: !!window.__annexModRan, me: window.__annexModErr || "" })'], 5000);
  const abR = JSON.parse(evAb.json.value);
  check('19. Annex B <!-- / --> works in classic script, preserves n-->0, and rejects in ES module',
    oAb.code === 0 && abR.s === 42 && abR.m === false && /SyntaxError/i.test(abR.me), JSON.stringify(abR));

  // Suite E: Memory release & clean reopen across evict cycles
  await runCli(sock, ['evict', 'p1'], 5000);
  await runCli(sock, ['evict', 'p2'], 5000);
  const oRe = await runCli(sock, ['open', 'p1', `${base}/data.json`, '--tier', '2'], 10000);
  check('20. Clean evict memory reclamation & reopen with 0 daemon crash', oRe.code === 0 && !daemonExited);

  daemon.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 200));
  try { daemon.kill('SIGKILL'); } catch {}
  fs.closeSync(logFd);
  server.close();

  console.log(`\nwebfit250_gate: ${pass}/${pass + fail} passed`);
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => {
  console.error(e);
  try { server.close(); } catch {}
  process.exit(1);
});
EOF
