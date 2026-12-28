// End-to-end verification gate for Phase 8 Track 2: Exact React 18/19 SSR Hydration Fidelity.
// Drives real `marrowd` + `marrow` CLI against a full React 18.3.1 `hydrateRoot` SSR fixture
// with Suspense comments, comment-split text nodes, inline camelCase SVG + XLink, MathML,
// inert `<template>` + `cloneNode(true)`, `TreeWalker`/`NodeIterator`, and WHATWG tag validation.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: hydration.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const fixturesDir = path.join(root, 'bench/compare/fixtures');
const reactJs = fs.readFileSync(path.join(fixturesDir, 'react.js'), 'utf8');
const reactDomJs = fs.readFileSync(path.join(fixturesDir, 'react-dom.js'), 'utf8');
const KEY = 'hydration-gate-master-key-0123456789';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) {
    ok++;
    console.log(`ok   ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function createSite() {
  return http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const send = (ct, body) => { res.writeHead(200, { 'Content-Type': ct }); res.end(body); };
    if (p === '/react.js') return send('application/javascript; charset=utf-8', reactJs);
    if (p === '/react-dom.js') return send('application/javascript; charset=utf-8', reactDomJs);

    // 1. Exact React 18.3.1 SSR Hydration Page (matches React renderToString / renderToPipeableStream output byte-for-byte!)
    if (p === '/ssr') {
      return send('text/html; charset=utf-8', `<!doctype html>
<html>
<head><meta charset="utf-8"><title>React 18 SSR Hydration</title></head>
<body>
  <noscript id="ns-block"><style>.js-only { display: none; }</style></noscript>
  <template id="card-tpl"><article class="tpl-card"><h3 id="tpl-h">Inert Card</h3><p>Count: <!-- -->99</p><script>window._tplRan = (window._tplRan || 0) + 1;</script></article></template>
  <div id="root"><main id="app"><h1>SSR Dashboard</h1><!--$--><section id="suspense-sec"><p id="counter">Count: <!-- -->42<!-- --> clicks for <!-- -->Ada</p><svg id="icon-svg" viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="grad-1" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ff0000"></stop><stop offset="100%" stop-color="#0000ff"></stop></linearGradient><clipPath id="clip-1"><rect width="24" height="24"></rect></clipPath></defs><path d="M0 0h24v24H0z" fill="url(#grad-1)"></path><use id="use-1" xlink:href="#sym"></use></svg><math id="eq"><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow></math></section><!--/$--><button id="inc-btn" type="button">Increment</button><input id="name-in" type="text" value="Ada"><ul id="list"><li>Alpha</li><li>Beta</li></ul></main></div>
  <div id="tpl-mount"></div>
  <script src="/react.js"></script>
  <script src="/react-dom.js"></script>
  <script>
    const e = React.createElement;
    // Capture exact SSR DOM node identities BEFORE hydrateRoot!
    const pre = {
      main: document.getElementById('app'),
      counter: document.getElementById('counter'),
      svg: document.getElementById('icon-svg'),
      grad: document.getElementById('grad-1'),
      clip: document.getElementById('clip-1'),
      use: document.getElementById('use-1'),
      math: document.getElementById('eq'),
      btn: document.getElementById('inc-btn'),
      counterChildCount: document.getElementById('counter').childNodes.length,
      suspenseCommentCount: [...document.getElementById('app').childNodes].filter(n => n.nodeType === 8).length,
      tplRanBefore: window._tplRan === undefined,
      tplDirectKids: document.getElementById('card-tpl').childNodes.length,
    };
    window._pre = pre;

    function Inner({ count, name }) {
      return e('section', { id: 'suspense-sec' },
        e('p', { id: 'counter' }, 'Count: ', count, ' clicks for ', name),
        e('svg', { id: 'icon-svg', viewBox: '0 0 24 24', preserveAspectRatio: 'xMidYMid meet' },
          e('defs', null,
            e('linearGradient', { id: 'grad-1', gradientUnits: 'userSpaceOnUse' },
              e('stop', { offset: '0%', stopColor: '#ff0000' }),
              e('stop', { offset: '100%', stopColor: '#0000ff' })
            ),
            e('clipPath', { id: 'clip-1' },
              e('rect', { width: '24', height: '24' })
            )
          ),
          e('path', { d: 'M0 0h24v24H0z', fill: 'url(#grad-1)' }),
          e('use', { id: 'use-1', xlinkHref: '#sym' })
        ),
        e('math', { id: 'eq' },
          e('mrow', null,
            e('mi', null, 'E'),
            e('mo', null, '='),
            e('mi', null, 'm'),
            e('msup', null, e('mi', null, 'c'), e('mn', null, '2'))
          )
        )
      );
    }

    function App() {
      const [count, setCount] = React.useState(42);
      const [name, setName] = React.useState('Ada');
      return e('main', { id: 'app' },
        e('h1', null, 'SSR Dashboard'),
        e(React.Suspense, { fallback: e('span', null, 'Loading') },
          e(Inner, { count, name })
        ),
        e('button', { id: 'inc-btn', type: 'button', onClick: () => setCount(c => c + 1) }, 'Increment'),
        e('input', { id: 'name-in', type: 'text', value: name, onChange: ev => setName(ev.target.value) }),
        e('ul', { id: 'list' }, e('li', null, 'Alpha'), e('li', null, 'Beta'))
      );
    }

    const rootEl = document.getElementById('root');
    ReactDOM.hydrateRoot(rootEl, e(App));
    window._hydrated = true;
  </script>
</body>
</html>`);
    }

    // 2. Intentional mismatch probe (proves #418 is genuinely caught and not swallowed!)
    if (p === '/ssr-mismatch') {
      return send('text/html; charset=utf-8', `<!doctype html>
<html><body>
  <div id="root"><div id="box"><span>ServerOnly</span></div></div>
  <script src="/react.js"></script>
  <script src="/react-dom.js"></script>
  <script>
    const e = React.createElement;
    ReactDOM.hydrateRoot(document.getElementById('root'), e('div', { id: 'box' }, e('p', null, 'ClientMismatch')));
  </script>
</body></html>`);
    }

    send('text/plain', 'not found');
  });
}

async function run() {
  const srv = createSite();
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  const sock = path.join(dir, 'marrowd.sock');
  const vault = path.join(dir, 'vault.db');
  const logPath = path.join(dir, 'marrowd.log');
  const logFd = fs.openSync(logPath, 'w', 0o600);
  const proc = spawn(daemonBin, ['--socket', sock, '--vault', vault, '--threads', '2', '--settle-ms', '400'], {
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
    stdio: ['ignore', logFd, logFd],
  });

  const cli = (args, to = 15000) => new Promise(res => {
    const p = spawn(marrowBin, ['--socket', sock, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; p.stdout.on('data', c => o += c); p.stderr.on('data', c => e += c);
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, to);
    p.on('close', code => { clearTimeout(t); res({ code, o: o.trim(), e: e.trim() }); });
  });

  try {
    for (let i = 0; i < 120 && !fs.existsSync(sock); i++) await sleep(50);
    await cli(['profile', 'create', '--count', '2']);

    // ---- Test 1: Full React 18.3.1 hydrateRoot with 0 errors and in-place DOM reuse ----
    const openSsr = await cli(['open', 'p1', `${base}/ssr`, '--tier', '2']);
    check('open /ssr ok', openSsr.code, 0);
    const conSsr = JSON.parse((await cli(['console', 'p1'])).o);
    const errLines = (conSsr.lines || []).filter(l => /#418|#423|#425|Error|Exception|Uncaught/i.test(l));
    check('React 18 hydrateRoot zero hydration errors', errLines.length, 0);
    if (errLines.length > 0) console.error('Unexpected console errors:', errLines);

    const p1 = JSON.parse((await cli(['act', 'p1', 'eval', `(() => {
      const pre = window._pre;
      const XLINK = 'http://www.w3.org/1999/xlink';
      const reused = {
        main: document.getElementById('app') === pre.main,
        counter: document.getElementById('counter') === pre.counter,
        svg: document.getElementById('icon-svg') === pre.svg,
        grad: document.getElementById('grad-1') === pre.grad,
        clip: document.getElementById('clip-1') === pre.clip,
        use: document.getElementById('use-1') === pre.use,
        math: document.getElementById('eq') === pre.math,
        btn: document.getElementById('inc-btn') === pre.btn,
      };
      // Check SVG/MathML namespaces & camelCase preservation after hydration.
      const svgOk = pre.svg.namespaceURI === 'http://www.w3.org/2000/svg'
        && pre.grad.tagName === 'linearGradient'
        && pre.grad.getAttribute('gradientUnits') === 'userSpaceOnUse'
        && pre.clip.tagName === 'clipPath'
        && pre.svg.getAttribute('viewBox') === '0 0 24 24'
        && pre.use.getAttributeNS(XLINK, 'href') === '#sym'
        && pre.math.namespaceURI === 'http://www.w3.org/1998/Math/MathML'
        && pre.math instanceof MathMLElement;

      // Check <template> remained inert, then clone into live DOM -> script executes!
      const tpl = document.getElementById('card-tpl');
      const inertBefore = window._tplRan === undefined && tpl.childNodes.length === 0 && document.getElementById('tpl-h') === null;
      document.getElementById('tpl-mount').appendChild(tpl.content.cloneNode(true));
      const mountedOk = document.getElementById('tpl-h') !== null && tpl.innerHTML.includes('<!-- -->99');

      // Check TreeWalker & NodeIterator over hydrated React Suspense comments + elements.
      const tw = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_COMMENT);
      const cmtData = [];
      for (let n = tw.nextNode(); n; n = tw.nextNode()) cmtData.push(n.data);
      const ni = document.createNodeIterator(document.getElementById('list'), NodeFilter.SHOW_ELEMENT);
      const niTags = [];
      for (let n = ni.nextNode(); n; n = ni.nextNode()) niTags.push(n.tagName);

      // Check WHATWG createElement('_') (BBC edr.min.js fix) & <noscript> raw-text serialization.
      const under = document.createElement('_');
      const nsRaw = document.getElementById('ns-block').innerHTML;

      return {
        hydrated: window._hydrated === true,
        preCounterKids: pre.counterChildCount,
        preSuspenseCmts: pre.suspenseCommentCount,
        reused,
        svgOk,
        inertBefore,
        mountedOk,
        cmtData,
        niTags,
        underTag: under.tagName,
        nsRaw,
      };
    })()`])).o).value;
    check('hydrateRoot completed', p1.hydrated, true);
    check('comment-split text nodes (7 distinct children)', p1.preCounterKids, 7);
    check('Suspense boundary comments preserved (2)', p1.preSuspenseCmts, 2);
    check('in-place DOM reuse: main/counter/btn', [p1.reused.main, p1.reused.counter, p1.reused.btn], [true, true, true]);
    check('in-place DOM reuse: svg/linearGradient/clipPath/use/math', [p1.reused.svg, p1.reused.grad, p1.reused.clip, p1.reused.use, p1.reused.math], [true, true, true, true, true]);
    check('SVG/MathML namespaces & camelCase/XLink intact', p1.svgOk, true);
    check('<template> inert before clone', p1.inertBefore, true);
    check('<template> cloned into live DOM + comment intact', p1.mountedOk, true);
    check('TreeWalker scanned Suspense & text-split comments', p1.cmtData, ['$', ' ', ' ', ' ', '/$']);
    check('NodeIterator visits root first then children', p1.niTags, ['UL', 'LI', 'LI']);
    check("document.createElement('_') succeeds", p1.underTag, '_');
    check('<noscript> raw-text innerHTML unescaped', p1.nsRaw, '<style>.js-only { display: none; }</style>');

    // Verify cloned <template> script executed cleanly!
    const tplRanAfter = JSON.parse((await cli(['act', 'p1', 'eval', 'window._tplRan'])).o).value;
    check('<template> script executed after cloneNode(true) into live DOM', tplRanAfter, 1);

    // ---- Test 2: Post-hydration interactive event binding (click + type!) ----
    const clickRes = await cli(['act', 'p1', 'click', 'role=button[name="Increment"]']);
    check('click hydrated React button ok', clickRes.code, 0);
    const afterClick = JSON.parse((await cli(['act', 'p1', 'eval', 'document.getElementById("counter").textContent'])).o).value;
    check('hydrated onClick updated counter 42 -> 43', afterClick, 'Count: 43 clicks for Ada');
    const click2 = await cli(['act', 'p1', 'click', 'role=button[name="Increment"]']);
    check('second click ok', click2.code, 0);
    const afterClick2 = JSON.parse((await cli(['act', 'p1', 'eval', 'document.getElementById("counter").textContent'])).o).value;
    check('hydrated onClick updated counter 43 -> 44', afterClick2, 'Count: 44 clicks for Ada');

    // ---- Test 3: Intentional SSR mismatch genuinely triggers React #418/#423 ----
    const openBad = await cli(['open', 'p2', `${base}/ssr-mismatch`, '--tier', '2']);
    check('open /ssr-mismatch ok', openBad.code, 0);
    const conBad = JSON.parse((await cli(['console', 'p2'])).o);
    const sawReactErr = (conBad.lines || []).some(l => /#418|#423|#425/.test(l));
    check('intentional SSR mismatch surfaces React #418/#423', sawReactErr, true);

    await cli(['evict', 'p1']);
    await cli(['evict', 'p2']);
  } finally {
    srv.close();
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(200);
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.closeSync(logFd); } catch {}
  }

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad === 0 ? 0 : 1);
}

run().catch(e => { console.error(e); process.exit(1); });
