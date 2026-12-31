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
  check('mcp', [m.length, m[0].result.protocolVersion, m[1].result.tools.length >= 9, m[1].result.tools.every(t => t.inputSchema.type === 'object'), m[2].result.content[0].text.startsWith('SPA | '), !m[2].result.content[0].text.includes('snap-ref:'), m[3].result.isError, m[4].error.code], [5, '2025-03-26', true, true, true, true, true, -32602]);
  const mcpStale = JSON.parse(m[3].result.content[0].text);
  check('mcp stale ref diagnostics', [mcpStale.reason, mcpStale.stale_ref, mcpStale.ref], ['stale_ref', true, '@e77']);
  // Agent ergonomics: interactive snapshots, diff snapshots, cooperative wait, actionable act errors.
  const fullErgo = cli('open', 'p10', site + '/ergonomics');
  const interErgo = cli('snapshot', 'p10', '-i');
  check('interactive snapshot omits prose & shrinks size', [interErgo.json.interactive, interErgo.json.nodes.every(x => Boolean(x.ref)), interErgo.out.includes('Catalog item'), interErgo.out.length < fullErgo.out.length * 0.3], [true, true, false, true]);
  const fullAgain = cli('snapshot', 'p10');
  const diffUnchanged = cli('snapshot', 'p10', '--diff').json;
  check('diff unchanged fast path', [diffUnchanged.diff, diffUnchanged.changed, diffUnchanged.delta.added.length, diffUnchanged.delta.removed.length, diffUnchanged.delta.changed.length], [true, false, 0, 0, 0]);
  const diffAdded = cli('act', 'p10', 'click', ref(fullAgain.json, 'Add item'), '--diff');
  check('diff after act saves >80% bytes', [diffAdded.json.diff, diffAdded.json.changed, JSON.stringify(diffAdded.json.delta.added).includes('Added item 81'), diffAdded.out.length < fullAgain.out.length * 0.2], [true, true, true, true]);
  const diffTyped = cli('act', 'p10', 'type', ref(fullAgain.json, 'Query'), '--dash--', '--diff');
  check('act type with leading dashes + --diff', [diffTyped.json.changed, JSON.stringify(diffTyped.json.delta.changed).includes('--dash--')], [true, true]);
  const diffPw = cli('act', 'p10', 'type', ref(fullAgain.json, 'Secret'), 'hunter2', '--diff');
  check('diff masks password', [diffPw.out.includes('•••'), diffPw.out.includes('hunter2')], [true, false]);
  // Actionable act error diagnostics (CLI).
  const tempRef = ref(fullAgain.json, 'Temporary');
  cli('act', 'p10', 'click', ref(fullAgain.json, 'Remove temp'), '--no-snapshot');
  const errDet = cli('act', 'p10', 'click', tempRef); const errDetJson = JSON.parse(errDet.err).error;
  check('detached ref diagnostic', [errDet.code, errDetJson.data.reason, errDetJson.data.stale_ref, errDetJson.data.detached], [1, 'stale_ref', true, true]);
  const errSel = cli('act', 'p10', 'click', '#does-not-exist'); const errSelJson = JSON.parse(errSel.err).error;
  check('unmatched selector diagnostic', [errSel.code, errSelJson.data.reason, errSelJson.data.stale_ref], [1, 'selector_unmatched', false]);
  const errHid = cli('act', 'p10', 'click', '#hid'); const errHidJson = JSON.parse(errHid.err).error;
  check('hidden element diagnostic', [errHid.code, errHidJson.data.reason, errHidJson.data.stale_ref], [1, 'element_hidden', false]);
  const errDis = cli('act', 'p10', 'click', '#dis'); const errDisJson = JSON.parse(errDis.err).error;
  check('disabled element diagnostic', [errDis.code, errDisJson.data.reason, errDisJson.data.stale_ref], [1, 'element_disabled', false]);
  const errBoom = cli('act', 'p10', 'click', '#boom'); const errBoomJson = JSON.parse(errBoom.err).error;
  check('script error diagnostic redacts secrets', [errBoom.code, errBoomJson.data.reason, errBoomJson.data.stale_ref, errBoomJson.data.recent_errors.some(l => l.includes('handler exploded')), errBoom.err.includes('s999'), errBoom.err.includes('topsecret')], [1, 'script_error', false, true, false, false]);
  // First-class wait (CLI + MCP) and cooperative non-blocking wait in the same lane.
  cli('act', 'p10', 'click', '#slow', '--no-snapshot');
  const wOk = cli('wait', 'p10', '--selector', '#delayed', '--text', 'Async ready', '--url', '/ergonomics/ready', '--timeout-ms', '2000', '--diff').json;
  check('wait matches async selector+text+url with diff snapshot', [wOk.ok, wOk.matched, wOk.elapsed_ms >= 350, wOk.url.includes('/ergonomics/ready'), Boolean(wOk.snapshot && wOk.snapshot.diff)], [true, 'selector,text,url', true, true, true]);
  const wTimeout = cli('wait', 'p10', '--selector', '#never-exists', '--timeout-ms', '60').json;
  check('wait timeout returns ok:false', [wTimeout.ok, wTimeout.matched, wTimeout.reason, wTimeout.elapsed_ms >= 40], [false, null, 'timeout', true]);
  // Cooperative non-blocking proof: p1 and p4 hash to the exact same lane (1 % 3 === 4 % 3 === 1).
  cli('open', 'p4', site + '/static', '--no-snapshot');
  const slowWait = raw('{"jsonrpc":"2.0","id":1,"method":"wait","params":{"profile":"p1","selector":"#never-in-lane","timeout_ms":900}}\n', 1, 4000);
  await sleep(60);
  const tFast0 = Date.now();
  const fastPeer = await raw('{"jsonrpc":"2.0","id":2,"method":"snapshot","params":{"profile":"p4","interactive":true}}\n', 1, 2000);
  const fastMs = Date.now() - tFast0;
  const slowRes = JSON.parse((await slowWait).trim()).result;
  check('wait does not block peer profile in same lane', [fastMs < 350, JSON.parse(fastPeer.trim()).result.interactive, slowRes.ok, slowRes.elapsed_ms >= 750], [true, true, false, true]);
  // MCP wait + snapshot interactive/diff + empty-vault auto-default profile open end-to-end.
  const m2 = spawnSync(root + '/build/marrow', ['--socket', sock, 'mcp'], { encoding: 'utf8', input: [
    '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
    '{"jsonrpc":"2.0","method":"notifications/initialized"}',
    '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"wait","arguments":{"profile":"p10","idle":true,"timeout_ms":1000}}}',
    '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"snapshot","arguments":{"profile":"p10","interactive":true,"diff":true}}}',
  ].join('\n') + '\n' }).stdout.trim().split('\n').map(JSON.parse);
  check('mcp wait and interactive diff', [m2.length, !m2[1].result.isError, m2[1].result.content[0].text.startsWith('ok'), !m2[2].result.isError, !m2[2].result.content[0].text.trim().startsWith('{') && !m2[2].result.content[0].text.includes('snap-ref:')], [3, true, true, true, true]);
  // Fresh 0-profile daemon: MCP open with omitted profile auto-creates default profile p1!
  const emptySock = dir + '/empty.sock', emptyVault = dir + '/empty.db';
  const emptyD = spawn(root + '/build/marrowd', ['--socket', emptySock, '--vault', emptyVault, '--max-workers', '2', '--threads', '1'], { stdio: 'ignore', env: { ...process.env, MARROW_MASTER_KEY: KEY } });
  const emptyDone = new Promise(r => emptyD.on('exit', c => r(c)));
  for (let i = 0; i < 100 && !fs.existsSync(emptySock); i++) await sleep(20);
  const mAutoOpen = spawnSync(root + '/build/marrow', ['--socket', emptySock, 'mcp', '--profile', 'core'], { encoding: 'utf8', input: [
    '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
    '{"jsonrpc":"2.0","method":"notifications/initialized"}',
    `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"open","arguments":{"url":"${site}/login"}}}`,
  ].join('\n') + '\n' }).stdout.trim().split('\n').map(JSON.parse);
  const mAutoStats = spawnSync(root + '/build/marrow', ['--socket', emptySock, 'stats'], { encoding: 'utf8' });
  emptyD.kill('SIGTERM'); await emptyDone;
  const openMsg = mAutoOpen.find(m => m.id === 1);
  const openBody = openMsg.result.content[0].text;
  check('mcp empty-vault auto-creates default profile on open', [
    mAutoOpen.length,
    !openMsg.result.isError,
    openBody.startsWith('Sign in | '),
    openBody.includes('@e1 ') && !openBody.includes('snap-ref:'),
    JSON.parse(mAutoStats.stdout).vaulted_profiles,
  ], [2, true, true, true, 1]);
  // CDP, through Node's own WebSocket.
  const base = new URL(fs.readFileSync(sock + '.cdp', 'utf8').trim()), token = base.pathname.split('/')[1];
  check('cdp needs its token', (await get('/json')).code, 404); check('cdp refuses web pages', (await get(base.pathname, { origin: 'https://evil.example' })).code, 403); check('cdp refuses rebound hosts', (await get(base.pathname, { host: 'evil.example' })).code, 403);
  cli('snapshot', 'p8'); const list = JSON.parse((await get(base.pathname)).body); check('cdp lists tabs', list.some(t => t.id === 'p8'), true);
  const wsc = net.connect(cdpPort, '127.0.0.1'), key = crypto.randomBytes(16).toString('base64'); let buf = Buffer.alloc(0), waiters = []; wsc.on('data', d => { buf = Buffer.concat([buf, d]); waiters.splice(0).forEach(f => f()); }); const more = () => new Promise(r => waiters.push(r));
  wsc.write(`GET /${token}/devtools/page/p8 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`); while (!buf.includes('\r\n\r\n')) await more();
  check('websocket handshake', buf.toString().includes(crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')), true); buf = buf.subarray(buf.indexOf('\r\n\r\n') + 4);
  let n = 0; const cdp = async (method, params = {}) => { const reqId = ++n, d = Buffer.from(JSON.stringify({ id: reqId, method, params })), mask = crypto.randomBytes(4), h = d.length < 126 ? Buffer.from([0x81, 0x80 | d.length]) : Buffer.from([0x81, 0xfe, d.length >> 8, d.length & 255]); wsc.write(Buffer.concat([h, mask, d.map((x, i) => x ^ mask[i % 4])])); for (;;) { if (buf.length >= 2) { let l = buf[1] & 127, at = 2; if (l === 126 && buf.length >= 4) { l = buf.readUInt16BE(2); at = 4; } if (buf.length >= at + l) { const t = buf.subarray(at, at + l).toString(); buf = buf.subarray(at + l); const msg = JSON.parse(t); if (msg.id === reqId) return msg; continue; } } await more(); } };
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
