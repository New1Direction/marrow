// Deterministic local HTTP fixture server reproducing real-world top sites,
// modern frameworks, and BigInt-heavy workloads.
// usage: gauntlet_site.js PORTFILE
const http = require('http'), fs = require('fs');
const portFile = process.argv[2];

const send = (res, status, ct, body) => {
  res.writeHead(status, { 'content-type': ct, 'cache-control': 'no-store' });
  res.end(body);
};

// 1. Wikipedia-like MediaWiki + CentralNotice fixture
const WIKI_HTML = `<!doctype html><html><head><title>Rust — Encyclopedia</title></head><body>
<h1>Rust (programming language)</h1>
<dialog id="frb-dialog-rml">
  <form id="frb-rml-form-email">
    <input type="hidden" name="rml_country" value="">
    <input type="hidden" name="rml_language" value="">
    <input type="hidden" name="rml_segment" value="">
    <input type="radio" name="rml_freq" value="once">
    <input type="radio" name="rml_freq" value="weekly">
  </form>
</dialog>
<div id="wiki-out"></div>
<script>
const mw = {
  config: new Map([
    ['wgFormattedNamespaces', { '0': '', '1': 'Talk', '2': 'User', '4': 'Project' }],
    ['wgCountry', 'US']
  ])
};
function getNamespacePrefix(ns) {
  const map = mw.config.get('wgFormattedNamespaces');
  return ns === 0 ? '' : map[ns].replace(/ /g, '_') + ':';
}
const form = document.getElementById('frb-rml-form-email');
form.rml_country.value = mw.config.get('wgCountry');
form.rml_language.value = 'en';
form.rml_segment.value = '7';
form.rml_freq.value = 'weekly';
const subDoc = document.implementation.createHTMLDocument('Preview');
subDoc.body.innerHTML = '<p class="lead">Memory safe</p>';
const parsed = new DOMParser().parseFromString('<html><head><title>MW</title></head><body><span id="ns">' + getNamespacePrefix(1) + 'Rust</span></body></html>', 'text/html');
document.getElementById('wiki-out').textContent = [
  getNamespacePrefix(1) + 'Rust',
  getNamespacePrefix(4) + 'About',
  form.rml_country.value,
  form.rml_language.value,
  form.rml_segment.value,
  form.rml_freq.value,
  subDoc.title,
  subDoc.querySelector('.lead').textContent,
  parsed.getElementById('ns').textContent
].join('|');
</script>
</body></html>`;

// 2. Hacker News-like classic DOM + unbound addEventListener + History SPA fixture
const HN_HTML = `<!doctype html><html><head><title>Hacker Board</title></head><body>
<ul id="items">
  <li id="item-1" data-points="42"><a class="title" href="#item-1">Marrow Browser</a> <button id="vote-1">Upvote</button> <span class="pts">42</span></li>
  <li id="item-2" data-points="18"><a class="title" href="#item-2">Native BigInt</a></li>
</ul>
<div id="hn-status"></div>
<script>
'use strict';
let votes = 42;
const addGlobal = addEventListener;
addGlobal('hn:voted', e => {
  votes += e.detail;
  const li = document.getElementById('item-1');
  li.toggleAttribute('data-voted', true);
  li.querySelector('.pts').replaceChildren(String(votes));
  const tag = document.createElement('em');
  tag.textContent = ' [voted]';
  li.querySelector('.pts').insertAdjacentElement('afterend', tag);
  document.getElementById('hn-status').textContent = 'votes=' + votes + '|voted=' + li.hasAttribute('data-voted') + '|path=' + location.pathname;
});
document.getElementById('vote-1').addEventListener('click', () => {
  history.pushState({ item: 1 }, '', '/hn/voted');
  dispatchEvent(new CustomEvent('hn:voted', { detail: 1 }));
});
const i1 = document.getElementById('item-1'), i2 = document.getElementById('item-2');
const frag = document.createDocumentFragment();
const d1 = document.createElement('span'), d2 = document.createElement('span');
frag.append(d1, d2);
const cmpOk = !!(i1.compareDocumentPosition(i2) & Node.DOCUMENT_POSITION_FOLLOWING)
  && !!(d1.compareDocumentPosition(d2) & Node.DOCUMENT_POSITION_FOLLOWING);
document.getElementById('hn-status').textContent = 'ready|cmp=' + cmpOk;
</script>
</body></html>`;

// 3. GitHub-like Turbo/SPA + Unicode Regex + Constructable CSSStyleSheet + ShadowRoot/Slot + Dynamic import under GC
const GH_HTML = `<!doctype html><html><head><title>repo/marrow</title></head><body>
<div id="gh-root"></div>
<div id="gh-card"><span slot="title">marrow-core</span></div>
<script type="module">
performance.mark('gh-start');
// Real-world Unicode property escapes from GitHub markdown/bidi assets
const hasMark = /\\p{M}/u.test('e\\u0301');
const hasSyriac = /\\p{Script=Syriac}/u.test('\\u0710');
const hasSym = /\\p{S}/u.test('€');
// Constructable CSSStyleSheet + ShadowRoot + HTMLSlotElement
const sheet = new CSSStyleSheet();
await sheet.replace('.gh { display: grid; }');
const card = document.getElementById('gh-card');
const sr = card.attachShadow({ mode: 'open' });
sr.adoptedStyleSheets = [sheet];
sr.innerHTML = '<header><slot name="title"></slot></header>';
const assigned = sr.querySelector('slot').assignedElements().map(e => e.textContent).join(',');
// Fire-and-forget + awaited dynamic imports under heavy GC allocation (Vm.resolve rooting regression)
for (let i = 0; i < 4; i++) {
  import('/gh/chunk.js?n=' + i);
}
const trash = [];
for (let i = 0; i < 500; i++) trash.push({ s: 'x'.repeat(200), a: [i, i + 1] });
const mod = await import('/gh/chunk.js?n=final');
performance.mark('gh-end');
const m = performance.measure('gh-boot', 'gh-start', 'gh-end');
const navM = performance.measure('gh-nav', 'navigationStart', 'gh-end');
document.getElementById('gh-root').textContent = [
  're=' + (hasMark && hasSyriac && hasSym),
  'sheet=' + sheet.cssRules.length,
  'slot=' + assigned,
  'mod=' + mod.label,
  'perf=' + (m.duration >= 0 && navM.startTime === 0)
].join('|');
</script>
</body></html>`;

const GH_CHUNK = `const pad = []; for (let i = 0; i < 200; i++) pad.push('gc-pressure-' + i);
export const label = 'chunk-ok-' + pad.length;`;

// 4. Next.js-like Streaming RSC Hydration + MutationObserver + Range/Selection + HTMLOptionElement.defaultSelected
const NEXT_HTML = `<!doctype html><html><head><title>Next App</title></head><body>
<select id="sel"><option value="a">A</option><option value="b">B</option></select>
<div id="stream-host"><p id="para">Hydrating <span>stream</span></p></div>
<div id="next-out"></div>
<script>
(async () => {
  const opt = document.querySelector('option[value="b"]');
  opt.defaultSelected = true;
  const obsLog = [];
  const mo = new MutationObserver(rs => rs.forEach(r => obsLog.push(r.attributeName + ':' + r.oldValue)));
  const host = document.getElementById('stream-host');
  mo.observe(host, { attributes: true, attributeOldValue: true });
  mo.observe(host, { attributes: true, attributeOldValue: true }); // dedup
  host.setAttribute('data-stage', 'init');
  host.setAttribute('data-stage', 'hydrated');

  // Stream RSC flight chunks via ReadableStream -> TransformStream -> Response.body
  const enc = new TextEncoder(), dec = new TextDecoder();
  const src = new ReadableStream({
    start(c) { c.enqueue(enc.encode('0:["$","div",null,{"children":"RSC:')); c.enqueue(enc.encode('READY"}]')); c.close(); }
  });
  const upper = new TransformStream({ transform(chunk, c) { c.enqueue(dec.decode(chunk)); } });
  const rdr = src.pipeThrough(upper).getReader();
  let flight = '';
  for (;;) { const { value, done } = await rdr.read(); if (done) break; flight += value; }

  const resp = await fetch('/next/flight');
  const br = resp.body.getReader();
  let apiText = '';
  for (;;) { const { value, done } = await br.read(); if (done) break; apiText += dec.decode(value); }

  const r = document.createRange();
  r.selectNodeContents(document.getElementById('para'));
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  await Promise.resolve();
  mo.disconnect();

  document.getElementById('next-out').textContent = [
    'opt=' + opt.defaultSelected,
    'flight=' + (flight.includes('RSC:READY')),
    'api=' + apiText,
    'sel=' + sel.toString(),
    'mo=' + obsLog.join(',')
  ].join('|');
})();
</script>
</body></html>`;

// 5. Vue / Svelte / Alpine-like Proxy Reactivity + SVGAnimatedString + AsyncFunction + CSS.supports
const REACTIVE_HTML = `<!doctype html><html><head><title>Reactive App</title></head><body>
<svg id="logo" class="brand"><circle r="10"/></svg>
<div id="reactive-root" class="card"></div>
<button id="inc-btn">Increment</button>
<script>
(async () => {
  const rootEl = document.getElementById('reactive-root');
  const proxiedEl = new Proxy(rootEl, {});
  let ioSeen = false;
  const io = new IntersectionObserver(entries => { if (entries[0] && entries[0].target === proxiedEl) ioSeen = true; });
  io.observe(proxiedEl);

  const svg = document.getElementById('logo');
  const svgOk = svg.className instanceof SVGAnimatedString && svg.className.baseVal === 'brand';
  svg.className.baseVal = 'brand active';

  const state = new Proxy({ count: 10, label: 'VueSvelteAlpine' }, {
    has(t, k) { return k in t; },
    get(t, k) { return Reflect.get(t, k); },
    set(t, k, v) { return Reflect.set(t, k, v); }
  });
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const evalExpr = new AsyncFunction('scope', 'with (scope) { return await Promise.resolve(label + ":" + (count + 5)); }');
  const computed = await evalExpr(state);

  const cssOk = CSS.supports('display', 'grid')
    && CSS.supports('(display: flex) and (gap: 8px)')
    && CSS.supports('--accent', '#09f')
    && CSS.supports('selector(:is(a, button))')
    && !CSS.supports('not (display: block)');

  document.getElementById('inc-btn').addEventListener('click', async () => {
    state.count += 1;
    rootEl.textContent = await evalExpr(state);
  });

  await new Promise(r => setTimeout(r, 20));
  io.disconnect();
  rootEl.textContent = [computed, 'svg=' + svgOk + ':' + svg.getAttribute('class'), 'io=' + ioSeen, 'css=' + cssOk, 'pxInst=' + (proxiedEl instanceof HTMLElement)].join('|');
})();
</script>
</body></html>`;

// 6. HTMX-like Hypermedia Engine using XPathEvaluator + hx-on:* + fetch swap + Event constructors
const HTMX_HTML = `<!doctype html><html><head><title>HTMX App</title></head><body>
<div id="hx-app">
  <button id="hx-load" hx-on:click="loadFragment()" data-hx-get="/htmx/frag">Load Fragment</button>
  <div id="hx-target">Initial</div>
</div>
<div id="hx-meta"></div>
<script>
const HX_ON_QUERY = new XPathEvaluator().createExpression(
  './/*[@*[ starts-with(name(), "hx-on:") or starts-with(name(), "data-hx-on:") or starts-with(name(), "hx-on-") or starts-with(name(), "data-hx-on-") ]]'
);
async function loadFragment() {
  const res = await fetch('/htmx/frag');
  const html = await res.text();
  const target = document.getElementById('hx-target');
  target.replaceChildren();
  target.insertAdjacentHTML('beforeend', html);
}
const res = HX_ON_QUERY.evaluate(document.getElementById('hx-app'), XPathResult.ORDERED_NODE_ITERATOR_TYPE);
const found = [];
for (let el = res.iterateNext(); el; el = res.iterateNext()) {
  found.push(el.id);
  for (const attr of el.getAttributeNames()) {
    if (attr.startsWith('hx-on:')) {
      const evName = attr.slice(6);
      const code = el.getAttribute(attr);
      el.addEventListener(evName, new Function('event', code));
    }
  }
}
const ke = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: false });
const me = new MouseEvent('mousedown', { button: 0, altKey: true });
const pe = new PointerEvent('pointerup', { pointerId: 2, pointerType: 'pen' });
const fe = new FocusEvent('focusin', { bubbles: true });
const ie = new InputEvent('beforeinput', { data: 'ok', inputType: 'insertText' });
document.getElementById('hx-meta').textContent = [
  'xpath=' + found.join(','),
  'ev=' + (ke.getModifierState('Control') && me.getModifierState('Alt') && pe.pointerType === 'pen' && fe.bubbles && ie.data === 'ok')
].join('|');
</script>
</body></html>`;

// 7. BigInt Crypto (256-bit modPow), Snowflake 64-bit IDs, BigInt64/BigUint64Array, DataView, Map/Set, JSON/structuredClone, limb-cap DoS guard
const BIGINT_HTML = `<!doctype html><html><head><title>BigInt Crypto</title></head><body>
<div id="bi-out"></div>
<script>
(() => {
  // 256-bit modular exponentiation (RSA/DH-style)
  function modPow(base, exp, mod) {
    let result = 1n;
    base = ((base % mod) + mod) % mod;
    while (exp > 0n) {
      if ((exp & 1n) === 1n) result = (result * base) % mod;
      exp >>= 1n;
      base = (base * base) % mod;
    }
    return result;
  }
  const p = (1n << 127n) - 1n; // Mersenne prime M127
  const g = 5n;
  const a = 0x1234_5678_9abc_def0_fedc_ba98_7654_3211n;
  const b = 0x0fed_cba9_8765_4321_1234_5678_9abc_def7n;
  const pubA = modPow(g, a, p);
  const pubB = modPow(g, b, p);
  const sec1 = modPow(pubB, a, p);
  const sec2 = modPow(pubA, b, p);
  const dhOk = sec1 === sec2 && sec1 > 0n;

  // 64-bit Snowflake ID packing & extraction
  const epoch = 1_700_000_000_000n;
  const ts = 1_712_345_678_901n;
  const worker = 17n;
  const seq = 4095n;
  const snowflake = BigInt.asUintN(64, ((ts - epoch) << 22n) | (worker << 12n) | seq);
  const decodedWorker = (snowflake >> 12n) & 0x3ffn;
  const decodedSeq = snowflake & 0xfffn;
  const snowOk = decodedWorker === worker && decodedSeq === seq;

  // Shared ArrayBuffer: BigInt64Array, BigUint64Array, DataView
  const ab = new ArrayBuffer(16);
  const u64 = new BigUint64Array(ab);
  const i64 = new BigInt64Array(ab);
  const dv = new DataView(ab);
  u64[0] = snowflake;
  i64[1] = -9223372036854775808n;
  const bufOk = dv.getBigUint64(0, true) === snowflake && dv.getBigInt64(8, true) === -9223372036854775808n;

  // Map/Set keys, structuredClone, JSON.stringify TypeError + replacer, exact Number cmp
  const m = new Map([[snowflake, 'sf'], [1n, 'bi'], [1, 'num']]);
  const s = new Set([snowflake, snowflake + 0n]);
  const cloned = structuredClone({ id: snowflake, buf: i64 });
  let jsonErr = '';
  try { JSON.stringify({ id: snowflake }); } catch (e) { jsonErr = e.name; }
  const jsonRepl = JSON.stringify({ id: snowflake }, (k, v) => typeof v === 'bigint' ? v.toString() : v);
  const cmpOk = (1e30 == 1000000000000000019884624838656n) && (1n < 1.5) && (1n === 1) === false;

  // Limb-cap memory DoS protection
  let capErr = '';
  try { void (1n << 100000000n); } catch (e) { capErr = e.name; }

  document.getElementById('bi-out').textContent = [
    'dh=' + dhOk,
    'snow=' + snowOk,
    'buf=' + bufOk,
    'map=' + (m.get(snowflake) === 'sf' && m.size === 3 && s.size === 1),
    'clone=' + (cloned.id === snowflake && cloned.buf[1] === -9223372036854775808n),
    'json=' + (jsonErr === 'TypeError' && jsonRepl.includes(snowflake.toString())),
    'cmp=' + cmpOk,
    'cap=' + capErr
  ].join('|');
})();
</script>
</body></html>`;

const srv = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  switch (url) {
    case '/wiki': return send(res, 200, 'text/html; charset=utf-8', WIKI_HTML);
    case '/hn': return send(res, 200, 'text/html; charset=utf-8', HN_HTML);
    case '/gh': return send(res, 200, 'text/html; charset=utf-8', GH_HTML);
    case '/gh/chunk.js': return send(res, 200, 'application/javascript; charset=utf-8', GH_CHUNK);
    case '/next': return send(res, 200, 'text/html; charset=utf-8', NEXT_HTML);
    case '/next/flight': return send(res, 200, 'text/plain; charset=utf-8', 'flight-chunk-ok');
    case '/reactive': return send(res, 200, 'text/html; charset=utf-8', REACTIVE_HTML);
    case '/htmx': return send(res, 200, 'text/html; charset=utf-8', HTMX_HTML);
    case '/htmx/frag': return send(res, 200, 'text/html; charset=utf-8', '<p class="swapped">HTMX_SWAPPED_OK</p>');
    case '/bigint': return send(res, 200, 'text/html; charset=utf-8', BIGINT_HTML);
    default: return send(res, 404, 'text/plain', 'not found');
  }
});
srv.listen(0, '127.0.0.1', () => fs.writeFileSync(portFile, String(srv.address().port)));
