// End-to-end ES Modules browser gate over real HTTP through marrowd + marrow.
// usage: esm.js WORKDIR
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const [dir] = process.argv.slice(2);
const root = path.resolve(__dirname, '../..');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const log = path.join(dir, 'marrowd.log');
const KEY = 'esm-gate-master-key';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = typeof want === 'string' ? want : JSON.stringify(want);
  if (g === w) ok++;
  else { bad++; console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 600)}`); }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => new Promise(resolve => {
  const p = spawn(path.join(root, 'build/marrow'), ['--socket', sock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const timer = setTimeout(() => { p.kill('SIGKILL'); }, 15000);
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  p.on('close', code => {
    clearTimeout(timer);
    let json = null;
    try { json = JSON.parse(out); } catch {}
    resolve({ code, out: out.trim(), err: err.trim(), json });
  });
});

const hits = new Map();
const countHit = p => hits.set(p, (hits.get(p) || 0) + 1);

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  countHit(p);
  const send = (code, ct, body, extra = {}) => {
    res.writeHead(code, { 'content-type': ct, 'cache-control': 'no-store', ...extra });
    res.end(body);
  };
  const js = (body, extra = {}) => send(200, 'text/javascript; charset=utf-8', body, extra);
  const html = body => send(200, 'text/html; charset=utf-8', body);

  switch (p) {
    // 1. Bench module probe equivalent: inline module importing external module.
    case '/module.html':
      return html(`<!doctype html><meta charset=utf-8><title>Pending</title><p id="output">Pending</p>
<script type="module">import {message} from '/greeting.js'; document.querySelector('#output').textContent=message;</script>`);
    case '/greeting.js':
      return js("export const message='Module ready';");

    // 2. Multi-level parallel graph + cycles + live bindings + caching + importmap + nomodule + defer order.
    case '/graph.html':
      return html(`<!doctype html><meta charset=utf-8><div id="out"></div>
<script type="importmap">
{
  "imports": {
    "core": "/lib/core.js",
    "utils/": "/lib/utils/"
  },
  "scopes": {
    "/scoped/": {
      "core": "/scoped/core_v2.js"
    }
  }
}
</script>
<script>window.log = ['c1'];</script>
<script nomodule>window.log.push('BAD-NOMODULE');</script>
<script type="module" src="/app/entry.js"></script>
<script type="module" src="/app/entry.js"></script>
<script type="module">
import { count, bump } from 'core';
window.log.push('inline:' + count + ':' + (document.currentScript === null));
bump();
document.getElementById('out').textContent = window.log.join('|');
</script>
<script>window.log.push('c2');</script>`);

    case '/lib/core.js':
      return js(`export let count = 10; export function bump() { count += 5; }`);
    case '/lib/utils/math.js':
      return js(`import { count } from 'core'; export const add = (a, b) => a + b + count;`);
    case '/app/a.js':
      return js(`import { fromB } from './b.js'; export function fromA() { return 'A'; } export const valA = fromB() + ':A';`);
    case '/app/b.js':
      return js(`import { fromA } from './a.js'; export function fromB() { return fromA() + '+B'; }`);
    case '/app/entry.js':
      return js(`
import { count, bump } from 'core';
import { add } from 'utils/math.js';
import { valA } from './a.js';
import { subVal } from '/scoped/sub.js';
bump();
window.log.push('entry:' + count + ':' + add(1, 2) + ':' + valA + ':' + subVal + ':' + import.meta.url.endsWith('/app/entry.js'));
`);
    case '/scoped/core_v2.js':
      return js(`export const v = 'scoped-v2';`);
    case '/scoped/sub.js':
      return js(`import { v } from 'core'; export const subVal = v;`);

    // 3. Dynamic import() resolved relative to referrer + TLA with fetch() + CORS + MIME checks.
    case '/dyn.html': {
      const port = req.socket.localPort;
      return html(`<!doctype html><meta charset=utf-8><div id="out"></div>
<script type="module" src="/nested/loader.js"></script>
<script type="module">
const other = 'http://localhost:${port}';
let corsBlocked = '', corsOk = '', badMime = '', notFound = '';
try { await import(other + '/cors-no.js'); } catch (e) { corsBlocked = e.name; }
try { const m = await import(other + '/cors-yes.js'); corsOk = m.ok; } catch (e) { corsOk = e.name; }
try { await import('/bad-mime.js'); } catch (e) { badMime = e.name; }
try { await import('/does-not-exist.js'); } catch (e) { notFound = e.name; }
window.corsRes = [corsBlocked, corsOk, badMime, notFound];
</script>`);
    }
    case '/nested/loader.js':
      return js(`
const m = await import('./target.js');
window.dynRes = [m.fromFetch, m.tag, m.url.endsWith('/nested/target.js')];
`);
    case '/nested/target.js':
      return js(`
const r = await fetch('/api/msg');
const j = await r.json();
export const fromFetch = j.hello;
export const tag = 'ok';
export const url = import.meta.url;
`);
    case '/api/msg':
      return send(200, 'application/json', JSON.stringify({ hello: 'tla-fetch-ok' }));
    case '/cors-no.js':
      return js(`export const ok = 'should-block';`);
    case '/cors-yes.js':
      return js(`export const ok = 'cors-allowed';`, { 'access-control-allow-origin': '*' });
    case '/bad-mime.js':
      return send(200, 'text/plain', `export const nope = 1;`);
    default:
      return send(404, 'text/html', '<h1>404</h1>');
  }
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const fd = fs.openSync(log, 'a', 0o644);
  const daemon = spawn(path.join(root, 'build/marrowd'), ['--socket', sock, '--vault', vault, '--max-workers', '2', '--threads', '2', '--settle-ms', '300'], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  try {
    for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await sleep(20);
    await sleep(50);
    check('profile create', (await cli('profile', 'create', '--count', '2')).code, 0);

    // Test 1: module.html benchmark probe
    check('open module.html', (await cli('open', 'p1', base + '/module.html')).code, 0);
    check('module.html output', (await cli('act', 'p1', 'eval', "document.getElementById('output').textContent")).json, { value: 'Module ready' });

    // Test 2: complex graph, caching, importmap, scopes, cycles, nomodule, deferred order
    hits.clear();
    check('open graph.html', (await cli('open', 'p1', base + '/graph.html')).code, 0);
    check('graph output', (await cli('act', 'p1', 'eval', "document.getElementById('out').textContent")).json, {
      value: 'c1|c2|entry:15:18:A+B:A:scoped-v2:true|inline:15:true',
    });
    check('module map cached /app/entry.js (1 HTTP hit)', hits.get('/app/entry.js'), 1);
    check('module map cached /lib/core.js (1 HTTP hit)', hits.get('/lib/core.js'), 1);
    check('live binding after inline bump()', (await cli('act', 'p1', 'eval', "import('core').then(m => m.count)")).json, { value: 20 });

    // Test 3: dynamic import relative to referrer, TLA + fetch, CORS, MIME, 404
    check('open dyn.html', (await cli('open', 'p2', base + '/dyn.html')).code, 0);
    check('dynamic import + TLA fetch', (await cli('act', 'p2', 'eval', 'window.dynRes')).json, {
      value: ['tla-fetch-ok', 'ok', true],
    });
    check('CORS & MIME enforcement', (await cli('act', 'p2', 'eval', 'window.corsRes')).json, {
      value: ['TypeError', 'cors-allowed', 'TypeError', 'TypeError'],
    });
  } finally {
    daemon.kill('SIGTERM');
    await new Promise(r => daemon.on('exit', r));
    server.close();
  }
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad === 0 ? 0 : 1);
})();
