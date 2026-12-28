// Drives the real marrowd and marrow as separate processes. usage: control.js SITE_URL WORKDIR
const { spawn, spawnSync } = require('child_process'), net = require('net'), fs = require('fs'), http = require('http'), crypto = require('crypto');
const [site, dir] = process.argv.slice(2), root = __dirname + '/../..', sock = dir + '/m.sock', vault = dir + '/v.db', log = dir + '/marrowd.log';
const KEY = 'control-gate-master-key', cdpPort = 20000 + Math.floor(Math.random() * 20000);
let ok = 0, bad = 0;
const check = (name, got, want) => { const g = typeof got === 'string' ? got : JSON.stringify(got); if (want instanceof RegExp ? want.test(g) : g === (typeof want === 'string' ? want : JSON.stringify(want))) ok++; else { bad++; console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => { const r = spawnSync(root + '/build/marrow', ['--socket', sock, ...a], { encoding: 'utf8', timeout: 20000 }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() }; };
let daemon; const start = async (extra = [], key = KEY) => { const fd = fs.openSync(log, 'a', 0o644); fs.chmodSync(log, 0o644); daemon = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--max-workers', '3', '--threads', '3', '--settle-ms', '300', '--cdp-port', String(cdpPort), ...extra], { stdio: ['ignore', fd, fd], env: { ...process.env, MARROW_MASTER_KEY: key } }); daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c))); for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await sleep(20); await sleep(50); };
const stop = async (sig = 'SIGTERM') => { daemon.kill(sig); return daemon.done; };
const raw = (text, want = 1, ms = 5000) => new Promise(r => { const s = net.connect(sock); let b = ''; const t = setTimeout(() => { s.destroy(); r(b); }, ms); s.on('data', d => { b += d; if (b.split('\n').length > want) { clearTimeout(t); s.end(); r(b); } }); s.on('close', () => { clearTimeout(t); r(b); }); s.on('error', () => {}); s.write(text); });
const ref = (snap, name) => { let hit; const walk = n => { if (n && typeof n === 'object') { if (n.name === name && n.ref) hit ??= n.ref; Object.values(n).forEach(walk); } }; walk(snap); return hit; };
const get = (path, headers = {}) => new Promise((r, j) => http.get({ host: '127.0.0.1', port: cdpPort, path, headers }, q => { let b = ''; q.on('data', d => b += d); q.on('end', () => r({ code: q.statusCode, body: b })); }).on('error', j));
(async () => {
  check('no key is refused', spawnSync(root + '/build/marrowd', ['--socket', sock], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stderr, /MARROW_MASTER_KEY is not set/);
  check('unreachable daemon', cli('stats').err, /cannot reach marrowd/);
  await start();
  check('socket mode', (fs.statSync(sock).mode & 0o777).toString(8), '600'); check('vault mode', (fs.statSync(vault).mode & 0o777).toString(8), '600'); check('cdp file mode', (fs.statSync(sock + '.cdp').mode & 0o777).toString(8), '600');
  fs.writeFileSync(dir + '/proxies.txt', '# none\n\n');
  check('create', cli('profile', 'create', '--count', '10', '--proxies', dir + '/proxies.txt').json, { first: 'p1', last: 'p10', count: 10 });
  check('preset refused', cli('profile', 'create', '--count', '1', '--preset', 'chrome_131_macos').err, /does not imitate/);
  fs.writeFileSync(dir + '/bad.txt', 'http://user:hunter2@\n'); const bp = cli('profile', 'create', '--proxies', dir + '/bad.txt'); check('bad proxy refused, not echoed', [bp.code, bp.err.includes('hunter2')], [1, false]);
  let s = cli('open', 'p1', site + '/login').json; check('open snapshots', s.title, 'Sign in');
  cli('act', 'p1', 'type', ref(s, 'User name'), '--Ada--'); cli('act', 'p1', 'type', ref(s, 'Password'), 'hunter2');
  s = cli('act', 'p1', 'click', ref(s, 'Continue')).json; check('act clicks through', JSON.stringify(s), /Hi --Ada--/);
  check('eval', cli('act', 'p1', 'eval', 'document.title + 1').json, { value: 'Plan1' });
  check('eval error', cli('act', 'p1', 'eval', 'throw new Error("boom")').err, /boom/);
  check('fetch shares the session', cli('fetch', 'p1', 'GET', site + '/plan').json.body, /Hi --Ada--/);
  check('profiles are isolated', cli('fetch', 'p2', 'GET', site + '/plan').json.url, site + '/login');
  check('fetch json', cli('fetch', 'p1', 'POST', site + '/api/echo', '--json', '{"text":" x "}').json.body, '{"text":"x"}');
  check('fetch hides cookies', 'set-cookie' in cli('fetch', 'p3', 'GET', site + '/login').json.headers, false);
  check('header injection refused', cli('fetch', 'p1', 'GET', site + '/static', '--header', 'X: a\r\nB: c').code, 1);
  check('auto needs no engine for a static page', cli('open', 'p3', site + '/static').json.tier, 1); check('auto runs scripted pages', cli('open', 'p3', site + '/spa').json.tier, 2); check('tier 2 is explicit', cli('open', 'p3', site + '/static', '--tier', '2').json.tier, 2);
  check('tier 1', cli('open', 'p1', site + '/static', '--tier', '1').json.status, 200); check('tier 3 without adapter', cli('open', 'p1', site + '/static', '--tier', '3').err, /no Tier 3/);
  check('profile show has no secrets', cli('profile', 'show', 'p1').out, /"cookies":1,.*"live":true/);
  // Eviction: a fourth live profile displaces the least recently used, whose session survives.
  for (const p of ['p4', 'p5', 'p6']) cli('open', p, site + '/static');
  let st = cli('stats').json; check('pool is bounded', [st.live_workers <= 3, st.evictions >= 1, st.vaulted_profiles], [true, true, 10]);
  check('evicted profile resumes', cli('snapshot', 'p1').out, /Hi --Ada--/);
  cli('evict', 'p1'); check('old refs are refused after a swap', cli('act', 'p1', 'click', '@e1').err, /take a new snapshot/);
  // Strict framing.
  check('bad json', await raw('{nope\n'), /-32700/); check('no version', await raw('{"id":1,"method":"stats"}\n'), /-32600/); check('no id', await raw('{"jsonrpc":"2.0","method":"stats"}\n'), /-32600/);
  check('unknown method', await raw('{"jsonrpc":"2.0","id":"a\\"b","method":"x"}\n'), /"id":"a\\"b","error":\{"code":-32601/); check('array params', await raw('{"jsonrpc":"2.0","id":1,"method":"stats","params":[]}\n'), /-32602/); check('unknown profile', await raw('{"jsonrpc":"2.0","id":1,"method":"snapshot","params":{"profile":999}}\n'), /no such profile/);
  check('deep json', await raw('['.repeat(100000) + '\n'), /-32700/); check('oversized line', await raw('x'.repeat(9 << 20)), /exceeds 8 MiB/);
  const many = await raw(Array.from({ length: 50 }, (_, i) => `{"jsonrpc":"2.0","id":${i},"method":"eval","params":{"profile":"p${i % 5 + 1}","expression":"${i}"}}\n`).join(''), 50, 15000); const rows = many.trim().split('\n').map(JSON.parse); check('50 pipelined jobs each answered once, correctly', [rows.length, rows.every(r => r.result && r.result.value === r.id)], [50, true]);
  // One client leaving mid-request harms no one.
  const gone = net.connect(sock); gone.write(`{"jsonrpc":"2.0","id":1,"method":"open","params":{"profile":7,"url":"${site}/spa"}}\n`, () => gone.destroy()); await sleep(100); check('survives a vanished client', cli('stats').code, 0);
  // MCP.
  const m = spawnSync(root + '/build/marrow', ['--socket', sock, 'mcp'], { encoding: 'utf8', input: ['{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}', '{"jsonrpc":"2.0","method":"notifications/initialized"}', '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"open","arguments":{"profile":"p8","url":"${site}/spa"}}}`, '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"act","arguments":{"profile":"p8","action":"click","ref":"@e77"}}}', '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"rm"}}'].join('\n') + '\n' }).stdout.trim().split('\n').map(JSON.parse);
  check('mcp', [m.length, m[0].result.protocolVersion, m[1].result.tools.length, m[1].result.tools.every(t => t.inputSchema.type === 'object'), JSON.parse(m[2].result.content[0].text).title, m[3].result.isError, m[4].error.code], [5, '2025-03-26', 7, true, 'SPA', true, -32602]);
  // CDP, through Node's own WebSocket.
  const base = new URL(fs.readFileSync(sock + '.cdp', 'utf8').trim()), token = base.pathname.split('/')[1];
  check('cdp needs its token', (await get('/json')).code, 404); check('cdp refuses web pages', (await get(base.pathname, { origin: 'https://evil.example' })).code, 403); check('cdp refuses rebound hosts', (await get(base.pathname, { host: 'evil.example' })).code, 403);
  cli('snapshot', 'p8'); const list = JSON.parse((await get(base.pathname)).body); check('cdp lists tabs', list.some(t => t.id === 'p8'), true);
  const wsc = net.connect(cdpPort, '127.0.0.1'), key = crypto.randomBytes(16).toString('base64'); let buf = Buffer.alloc(0), waiters = []; wsc.on('data', d => { buf = Buffer.concat([buf, d]); waiters.splice(0).forEach(f => f()); }); const more = () => new Promise(r => waiters.push(r));
  wsc.write(`GET /${token}/devtools/page/p8 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`); while (!buf.includes('\r\n\r\n')) await more();
  check('websocket handshake', buf.toString().includes(crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')), true); buf = buf.subarray(buf.indexOf('\r\n\r\n') + 4);
  let n = 0; const cdp = async (method, params = {}) => { const d = Buffer.from(JSON.stringify({ id: ++n, method, params })), mask = crypto.randomBytes(4), h = d.length < 126 ? Buffer.from([0x81, 0x80 | d.length]) : Buffer.from([0x81, 0xfe, d.length >> 8, d.length & 255]); wsc.write(Buffer.concat([h, mask, d.map((x, i) => x ^ mask[i % 4])])); for (;;) { if (buf.length >= 2) { let l = buf[1] & 127, at = 2; if (l === 126 && buf.length >= 4) { l = buf.readUInt16BE(2); at = 4; } if (buf.length >= at + l) { const t = buf.subarray(at, at + l).toString(); buf = buf.subarray(at + l); return JSON.parse(t); } } await more(); } };
  check('cdp enable', (await cdp('Page.enable')).result, {}); check('cdp navigate', (await cdp('Page.navigate', { url: site + '/static' })).result.frameId, 'main'); check('cdp evaluate', (await cdp('Runtime.evaluate', { expression: '1+1' })).result, { result: { type: 'number', value: 2 } });
  const h1 = (await cdp('DOM.querySelector', { nodeId: 1, selector: 'h1' })).result.nodeId; check('cdp dom', (await cdp('DOM.getOuterHTML', { nodeId: h1 })).result.outerHTML, '<h1>Welcome</h1>'); check('cdp unknown', (await cdp('Input.synthesize')).error.code, -32601); check('cdp targets', (await cdp('Target.getTargets')).result.targetInfos.length > 0, true); check('cdp cookies redacted', (await cdp('Network.getCookies')).result, /cookies/); wsc.end();
  // Shutdown and recovery.
  cli('open', 'p9', site + '/spa/todos'); cli('act', 'p9', 'eval', "localStorage.k = 'kept'"); check('clean stop', await stop(), 0); check('socket removed', fs.existsSync(sock), false);
  await start([], 'the-wrong-master-key!!'); check('wrong key refused', await daemon.done, 1);
  await start(); check('state survives a restart', cli('act', 'p9', 'eval', 'localStorage.k').json, { value: 'kept' }); check('session survives a restart', cli('snapshot', 'p1').out, /Hi --Ada--/);
  cli('act', 'p9', 'eval', "localStorage.k = 'crash'"); check('killed', await stop('SIGKILL'), 'SIGKILL'); await start(); check('state survives a crash', cli('act', 'p9', 'eval', 'localStorage.k').json, { value: 'crash' }); check('stops', await stop(), 0);
  const text = fs.readFileSync(log, 'latin1'); check('log is 0600', (fs.statSync(log).mode & 0o777).toString(8), '600'); check('log holds no secrets', [text.includes('hunter2'), text.includes(token), text.includes(KEY), /sid=|csrf/.test(text)], [false, false, false, false]);
  const db = fs.readFileSync(vault, 'latin1'); check('vault holds no plaintext', [db.includes('crash'), /sid|csrf/.test(db)], [false, false]);
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad })); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL stopped early:', e); try { daemon.kill(); } catch {} process.exit(1); });
