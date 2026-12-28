// Real-World Site & Modern Framework + BigInt Gauntlet Gate against real marrowd & marrow.
// usage: gauntlet.js SITE_URL WORKDIR
const { spawn, spawnSync } = require('child_process'), fs = require('fs');
const [site, dir] = process.argv.slice(2), root = __dirname + '/../..', sock = dir + '/m.sock', vault = dir + '/v.db', log = dir + '/marrowd.log';
const KEY = 'gauntlet-gate-master-key';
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

  check('create 7 profiles', cli('profile', 'create', '--count', '7').code, 0);

  // 1. Wikipedia-like MediaWiki + CentralNotice
  const wOpen = cli('open', 'p1', site + '/wiki');
  check('wiki open ok', wOpen.code, 0);
  check('wiki DOM & form named properties', JSON.stringify(wOpen.json), /Talk:Rust\|Project:About\|US\|en\|7\|weekly\|Preview\|Memory safe\|Talk:Rust/);
  check('wiki zero console errors', cli('console', 'p1').json.lines.length, 0);

  // 2. Hacker News-like classic interactive page
  const hnOpen = cli('open', 'p2', site + '/hn');
  check('hn open ok', hnOpen.code, 0);
  check('hn initial compareDocumentPosition', JSON.stringify(hnOpen.json), /ready\|cmp=true/);
  const voteRef = ref(hnOpen.json, 'Upvote');
  check('hn Upvote ref found', !!voteRef, true);
  const hnAfter = cli('act', 'p2', 'click', voteRef);
  check('hn click updated DOM & history', JSON.stringify(hnAfter.json), /votes=43\|voted=true\|path=\/hn\/voted/);
  check('hn zero console errors', cli('console', 'p2').json.lines.length, 0);

  // 3. GitHub-like Turbo/SPA + Unicode Regex + CSSStyleSheet + ShadowRoot/Slot + dynamic import under GC
  const ghOpen = cli('open', 'p3', site + '/gh');
  check('gh open ok', ghOpen.code, 0);
  check('gh Unicode regex + CSSStyleSheet + slot + dynamic import GC + perf', JSON.stringify(ghOpen.json), /re=true\|sheet=1\|slot=marrow-core\|mod=chunk-ok-200\|perf=true/);
  check('gh zero console errors', cli('console', 'p3').json.lines.length, 0);

  // 4. Next.js-like Streaming RSC hydration + MutationObserver + Range/Selection
  const nextOpen = cli('open', 'p4', site + '/next');
  check('next open ok', nextOpen.code, 0);
  check('next streaming RSC + option.defaultSelected + Range/Selection + MO dedup', JSON.stringify(nextOpen.json), /opt=true\|flight=true\|api=flight-chunk-ok\|sel=Hydrating stream\|mo=data-stage:null,data-stage:init/);
  check('next zero console errors', cli('console', 'p4').json.lines.length, 0);

  // 5. Vue/Svelte/Alpine-like Proxy reactivity + SVGAnimatedString + AsyncFunction + CSS.supports
  const rxOpen = cli('open', 'p5', site + '/reactive');
  check('reactive open ok', rxOpen.code, 0);
  check('reactive Proxy + SVGAnimatedString + AsyncFunction + IO + CSS.supports', JSON.stringify(rxOpen.json), /VueSvelteAlpine:15\|svg=true:brand active\|io=true\|css=true\|pxInst=true/);
  const incRef = ref(rxOpen.json, 'Increment');
  check('reactive Increment ref found', !!incRef, true);
  const rxAfter = cli('act', 'p5', 'click', incRef);
  check('reactive click updated state', JSON.stringify(rxAfter.json), /VueSvelteAlpine:16/);
  check('reactive zero console errors', cli('console', 'p5').json.lines.length, 0);

  // 6. HTMX-like hypermedia engine (XPathEvaluator + hx-on:* + fetch swap)
  const hxOpen = cli('open', 'p6', site + '/htmx');
  check('htmx open ok', hxOpen.code, 0);
  check('htmx XPathEvaluator + Event constructors', JSON.stringify(hxOpen.json), /xpath=hx-load\|ev=true/);
  const loadRef = ref(hxOpen.json, 'Load Fragment');
  check('htmx Load Fragment ref found', !!loadRef, true);
  const hxAfter = cli('act', 'p6', 'click', loadRef);
  check('htmx click swapped fragment', JSON.stringify(hxAfter.json), /HTMX_SWAPPED_OK/);
  check('htmx zero console errors', cli('console', 'p6').json.lines.length, 0);

  // 7. BigInt crypto, Snowflake 64-bit IDs, BigInt64/BigUint64Array, DataView, Map/Set, JSON/structuredClone, limb-cap DoS guard
  const biOpen = cli('open', 'p7', site + '/bigint');
  check('bigint open ok', biOpen.code, 0);
  check('bigint crypto + Snowflake + TypedArrays + DataView + Map/Set + JSON + structuredClone + limb cap', JSON.stringify(biOpen.json), /dh=true\|snow=true\|buf=true\|map=true\|clone=true\|json=true\|cmp=true\|cap=RangeError/);
  check('bigint zero console errors', cli('console', 'p7').json.lines.length, 0);

  daemon.kill('SIGTERM');
  await done;
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL stopped early:', e); process.exit(1); });
