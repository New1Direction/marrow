// End-to-end Web API & Framework Compatibility Gate against the real marrowd & marrow.
// usage: webapi.js SITE_URL WORKDIR
const { spawn, spawnSync } = require('child_process'), fs = require('fs');
const [site, dir] = process.argv.slice(2), root = __dirname + '/../..', sock = dir + '/m.sock', vault = dir + '/v.db', log = dir + '/marrowd.log';
const KEY = 'webapi-gate-master-key';
let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp ? want.test(g) : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else { bad++; console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => {
  const r = spawnSync(root + '/build/marrow', ['--socket', sock, ...a], { encoding: 'utf8', timeout: 20000 });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() };
};
const ref = (snap, name) => { let hit; const walk = n => { if (n && typeof n === 'object') { if (n.name === name && n.ref) hit ??= n.ref; Object.values(n).forEach(walk); } }; walk(snap); return hit; };

(async () => {
  const fd = fs.openSync(log, 'a', 0o600);
  const daemon = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--settle-ms', '400'], { stdio: ['ignore', fd, fd], env: { ...process.env, MARROW_MASTER_KEY: KEY } });
  const done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);

  check('create profile', cli('profile', 'create', '--count', '1').code, 0);
  const openRes = cli('open', 'p1', site + '/app');
  check('open /app ok', openRes.code, 0);
  const snap = openRes.json;
  const snapText = JSON.stringify(snap);

  check('IntersectionObserver lazy content rendered', snapText, /Hydrated:loaded-via-io/);
  check('ResizeObserver initial callback ran', snapText, /Observed:sized:1/);
  check('Intl formatting & timezone rendered', snapText, /\$1,999\.95 \| Jun 15, 2026 \| yesterday \| v1<v2<v10 \| UTC/);
  check('matchMedia desktop light rendered', snapText, /desktop:light/);
  check('multipart + urlencoded + binary + AbortController + timeout + blob URL', snapText, /ALL_FETCH_OK/);

  const shadowVal = cli('act', 'p1', 'eval', "document.getElementById('shadow-host').dataset.shadowText").json;
  check('ShadowRoot innerHTML & adoptedStyleSheets', shadowVal, { value: 'ShadowOK' });

  // HTMX-style form submit with formdata event + XHR + DOMParser swap
  const saveRef = ref(snap, 'Save');
  check('Save button found', !!saveRef, true);
  const afterClick = cli('act', 'p1', 'click', saveRef).json;
  check('HTMX swap updated title via DOMParser', afterClick.title, 'Swapped Title');
  check('HTMX formdata injected CSRF token', JSON.stringify(afterClick), /Saved Widget \(token=tok42\)/);

  // Zero console errors on full real-world SPA page
  const cons = cli('console', 'p1').json;
  check('zero console errors on /app', cons.lines.length, 0);

  // Shared ArrayBuffer + DataView + structuredClone + TextEncoder/Decoder + crypto end-to-end eval
  const e2e = cli('act', 'p1', 'eval', `(() => {
    const ab = new ArrayBuffer(12);
    const u8 = new Uint8Array(ab, 4, 8);
    const i32 = new Int32Array(ab, 4, 2);
    const dv = new DataView(ab, 4, 8);
    i32[0] = 0x12345678;
    const sub = u8.subarray(0, 4);
    sub[3] = 0x7F;
    const cloned = structuredClone({ ab, sub, dv, re: /abc/i, map: new Map([['a', 1]]) });
    cloned.sub[0] = 0xAA;
    const dec = new TextDecoder('utf-8', { fatal: true });
    const enc = new TextEncoder();
    const out = new Uint8Array(8);
    const ei = enc.encodeInto('hello🚀', out);
    const rng = crypto.getRandomValues(new Uint32Array(4));
    return {
      shared: u8.buffer === ab && sub.buffer === ab && dv.buffer === ab && dv.getInt32(0, true) === 0x7F345678,
      clonedShared: cloned.sub.buffer === cloned.ab && cloned.dv.buffer === cloned.ab && cloned.dv.getUint8(0) === 0xAA && u8[0] === 0x78 && cloned.re.flags === 'i' && cloned.map.get('a') === 1,
      encodeInto: ei,
      decodeSub: dec.decode(out.subarray(0, ei.written)),
      uuid: /^[0-9a-f-]{36}$/.test(crypto.randomUUID()),
      rngLen: rng.length,
    };
  })()`).json;
  check('e2e binary & Web APIs', e2e, { value: { shared: true, clonedShared: true, encodeInto: { read: 5, written: 5 }, decodeSub: 'hello', uuid: true, rngLen: 4 } });

  daemon.kill('SIGTERM');
  await done;
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL stopped early:', e); process.exit(1); });
