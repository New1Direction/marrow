// End-to-end gate for Streaming JSONL, bounded backpressure, cancellation, depends_on,
// and deterministic offline record & replay. usage: jsonl.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const dir = process.argv[2];
const root = __dirname + '/../..';
const marrowBin = root + '/build/marrow';
const daemonBin = root + '/build/marrowd';
const KEY = 'jsonl-gate-master-key-1234';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp ? want.test(g) : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) {
    ok++;
    console.log(`ok   ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 600)}`);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

const startDaemon = async (sock, vault, log, extra = []) => {
  const fd = fs.openSync(log, 'a', 0o600);
  const proc = spawn(daemonBin, ['--socket', sock, '--vault', vault, '--max-workers', '16', '--threads', '4', '--settle-ms', '200', ...extra], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  proc.done = new Promise(r => proc.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(40);
  return proc;
};

const stopDaemon = async proc => {
  if (!proc) return;
  try { proc.kill('SIGTERM'); } catch {}
  await proc.done;
};

const cli = (sock, ...args) => {
  const r = spawnSync(marrowBin, ['--socket', sock, ...args], { encoding: 'utf8', timeout: 20000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

const runBatch = (sock, args, input, timeoutMs = 30000) => new Promise((resolve, reject) => {
  const p = spawn(marrowBin, ['--socket', sock, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} reject(new Error('batch timeout')); }, timeoutMs);
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  p.on('exit', (code, sig) => { clearTimeout(t); resolve({ code, sig, out, err }); });
  if (input !== null && input !== undefined) p.stdin.end(input);
});

(async () => {
  // Local test HTTP server tracking requests, hangs, aborted sockets, and skip guards.
  let hangAborted = 0;
  let skippedHits = 0;
  let apiCount = 0;
  const openHangs = new Set();

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/fast') {
      const id = u.searchParams.get('id') || '0';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><title>Fast-${id}</title><h1>Item ${id}</h1>`);
    }
    if (u.pathname === '/delay') {
      const ms = Math.min(Number(u.searchParams.get('ms') || 200), 5000);
      const tag = u.searchParams.get('tag') || 'd';
      const tm = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html><title>Delay-${tag}</title><p>${tag}</p>`);
        }
      }, ms);
      req.on('close', () => clearTimeout(tm));
      return;
    }
    if (u.pathname === '/hang') {
      openHangs.add(req.socket);
      req.on('close', () => {
        openHangs.delete(req.socket);
        if (!res.writableEnded) hangAborted++;
      });
      return;
    }
    if (u.pathname === '/should-not-run') {
      skippedHits++;
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('ran');
    }
    if (u.pathname === '/big') {
      const i = u.searchParams.get('i') || '0';
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end(`chunk-${i}-` + 'A'.repeat(1800));
    }
    if (u.pathname === '/det-page') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': 'sid=top_secret_cookie_val_777; Path=/; HttpOnly; SameSite=Lax',
      });
      return res.end(`<!doctype html><title>Det</title><div id=out>pending</div><script>
        const t0 = Date.now();
        const p0 = performance.now();
        const r = [Math.random(), Math.random(), Math.random()];
        const u = crypto.randomUUID();
        fetch('/api/det').then(x => x.json()).then(api => {
          setTimeout(() => {
            document.getElementById('out').textContent = JSON.stringify({
              t0, dt: Date.now() - t0, p0, dp: performance.now() - p0, r, u, api
            });
          }, 50);
        });
      </script>`);
    }
    if (u.pathname === '/api/det') {
      apiCount++;
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'csrf=secret_csrf_xyz; Path=/',
      });
      return res.end(JSON.stringify({ seq: apiCount, ok: true }));
    }
    if (u.pathname === '/redirect-start') {
      res.writeHead(302, {
        location: '/redirect-end',
        'set-cookie': 'redir_tok=secret_redir_888; Path=/; HttpOnly',
      });
      return res.end();
    }
    if (u.pathname === '/redirect-end') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><title>Landed</title><h1>Redirect OK</h1>');
    }
    if (u.pathname === '/auth-fetch') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-custom': 'deterministic-hdr',
      });
      return res.end(JSON.stringify({ authed: Boolean(req.headers.authorization), path: u.pathname }));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const site = `http://127.0.0.1:${port}`;

  const sock = dir + '/m.sock';
  const vault = dir + '/v.db';
  const log = dir + '/marrowd.log';
  let daemon = await startDaemon(sock, vault, log);

  try {
    // Create 16 profiles for parallel batch workloads.
    const cr = JSON.parse(cli(sock, 'profile', 'create', '--count', '16').out);
    check('profiles created', cr.count, 16);

    // 1. High-throughput 600-command pipelined stream under --max-inflight 16.
    const N = 600;
    const bulkLines = [];
    for (let i = 1; i <= N; i++) {
      const p = `p${((i - 1) % 12) + 1}`;
      if (i % 3 === 0) {
        bulkLines.push(JSON.stringify({ id: i, method: 'fetch', params: { profile: p, method: 'GET', url: `${site}/fast?id=${i}` } }));
      } else if (i % 3 === 1) {
        bulkLines.push(JSON.stringify({ id: i, method: 'open', params: { profile: p, url: `${site}/fast?id=${i}`, snapshot: false } }));
      } else {
        bulkLines.push(JSON.stringify({ id: i, method: 'eval', params: { profile: p, expression: `${i} * 2` } }));
      }
    }
    const t0 = Date.now();
    const bulkRes = await runBatch(sock, ['batch', '--max-inflight', '16'], bulkLines.join('\n') + '\n', 30000);
    const bulkMs = Date.now() - t0;
    const bulkRows = bulkRes.out.trim().split('\n').map(JSON.parse);
    const bulkAllOk = bulkRows.length === N && bulkRows.every(r => r.ok === true && r.status === 'ok' && typeof r.elapsed_ms === 'number');
    const seenIds = new Set(bulkRows.map(r => r.id));
    const evalOk = bulkRows.filter(r => r.id % 3 === 2).every(r => r.result && r.result.value === r.id * 2);
    console.log(`info 600 pipelined JSONL cmds in ${bulkMs} ms (${Math.round((N * 1000) / Math.max(bulkMs, 1))} cmds/s)`);
    check('600 pipelined commands all succeed with unique ids and exact results', [bulkRes.code, bulkAllOk, seenIds.size, evalOk], [0, true, N, true]);

    // 2. Bounded backpressure with slow stdout consumer (400 x ~2 KB replies > 256 KiB high-water mark).
    const bpN = 350;
    const bpInput = Array.from({ length: bpN }, (_, i) =>
      JSON.stringify({ id: i + 1, method: 'fetch', params: { profile: `p${(i % 8) + 1}`, method: 'GET', url: `${site}/big?i=${i + 1}` } })
    ).join('\n') + '\n';
    const bpProc = spawn(marrowBin, ['--socket', sock, 'batch', '--max-inflight', '16'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let bpOut = '', bpChunks = 0, bpPeakKb = 0;
    const rssPoll = setInterval(() => {
      try {
        const st = fs.readFileSync(`/proc/${bpProc.pid}/status`, 'utf8');
        const m = /VmRSS:\s+(\d+)\s+kB/.exec(st);
        if (m) bpPeakKb = Math.max(bpPeakKb, Number(m[1]));
      } catch {}
    }, 20);
    bpProc.stdout.on('data', chunk => {
      bpOut += chunk;
      bpChunks++;
      if (bpChunks === 1) {
        // Stall stdout reader for 200ms to force kernel pipe + 256 KiB high-water backpressure!
        bpProc.stdout.pause();
        setTimeout(() => bpProc.stdout.resume(), 200);
      }
    });
    bpProc.stdin.end(bpInput);
    const bpCode = await new Promise(r => bpProc.on('exit', c => r(c)));
    clearInterval(rssPoll);
    const bpRows = bpOut.trim().split('\n').map(JSON.parse);
    console.log(`info backpressure slow-stdout peak RSS=${(bpPeakKb / 1024).toFixed(1)} MiB (${bpOut.length} stdout bytes)`);
    check('backpressure slow stdout preserves all 350 lines with bounded memory (<48 MiB)', [bpCode, bpRows.length, bpRows.every(r => r.ok && r.result.bytes > 1800), bpPeakKb < 49152], [0, bpN, true, true]);

    // 3. --ordered vs out-of-order streaming.
    const orderIn = [
      JSON.stringify({ id: 'slow', method: 'open', params: { profile: 'p1', url: `${site}/delay?ms=280&tag=slow`, snapshot: false } }),
      JSON.stringify({ id: 'fast', method: 'open', params: { profile: 'p2', url: `${site}/fast?id=fast`, snapshot: false } }),
    ].join('\n') + '\n';
    const unord = (await runBatch(sock, ['batch', '--max-inflight', '8'], orderIn)).out.trim().split('\n').map(JSON.parse);
    const ord = (await runBatch(sock, ['batch', '--max-inflight', '8', '--ordered'], orderIn)).out.trim().split('\n').map(JSON.parse);
    check('unordered streams fast reply before slow reply', unord.map(r => r.id), ['fast', 'slow']);
    check('--ordered emits replies in strict seq order', [ord.map(r => r.id), ord.map(r => r.seq)], [['slow', 'fast'], [1, 2]]);

    // 4. --input FILE, --output FILE (mode 0600), and `marrow jsonl` alias.
    const inFile = dir + '/in.jsonl', outFile = dir + '/out.jsonl';
    fs.writeFileSync(inFile, orderIn);
    const aliasRes = await runBatch(sock, ['jsonl', '--input', inFile, '--output', outFile, '--ordered'], null);
    const outRows = fs.readFileSync(outFile, 'utf8').trim().split('\n').map(JSON.parse);
    check('marrow jsonl --input/--output creates 0600 file with exact output', [aliasRes.code, (fs.statSync(outFile).mode & 0o777).toString(8), outRows.map(r => r.id)], [0, '600', ['slow', 'fast']]);

    // 5. Malformed lines do not crash the stream.
    const badIn = [
      JSON.stringify({ id: 'ok1', method: 'stats' }),
      '{not valid json',
      JSON.stringify({ id: 'no-method', params: {} }),
      JSON.stringify({ id: 'bad-params', method: 'stats', params: [1, 2] }),
      JSON.stringify({ id: 'ok2', method: 'stats' }),
    ].join('\n') + '\n';
    const badRows = (await runBatch(sock, ['batch', '--ordered'], badIn)).out.trim().split('\n').map(JSON.parse);
    check('malformed lines emit structured errors without crashing stream', [
      badRows.length,
      badRows.map(r => r.seq),
      badRows.map(r => r.status),
      badRows.map(r => r.ok),
    ], [5, [1, 2, 3, 4, 5], ['ok', 'error', 'error', 'error', 'ok'], [true, false, false, false, true]]);

    // 6. Per-request timeout_ms aborts pending HTTP exchange inside marrowd (client.cancel!).
    const abortedBefore = hangAborted;
    const toIn = [
      JSON.stringify({ id: 'hang-to', method: 'fetch', params: { profile: 'p3', method: 'GET', url: `${site}/hang` }, timeout_ms: 140 }),
      JSON.stringify({ id: 'wait-to', method: 'wait', params: { profile: 'p4', selector: '#never', timeout_ms: 10000 }, timeout_ms: 120 }),
    ].join('\n') + '\n';
    const toT0 = Date.now();
    const toRows = (await runBatch(sock, ['batch', '--ordered'], toIn)).out.trim().split('\n').map(JSON.parse);
    const toDt = Date.now() - toT0;
    await sleep(60);
    check('per-request timeout_ms aborts HTTP exchange & wait promptly', [
      toRows.length,
      toDt < 1500,
      toRows[0].ok,
      toRows[0].status,
      /timed out/.test(toRows[0].error.message),
      toRows[1].ok,
      /timed out/.test(toRows[1].error.message),
      hangAborted > abortedBefore,
    ], [2, true, false, 'error', true, false, true, true]);

    // 7. Inline {"cancel": "<id>"} aborts infinite JS loop fuel promptly AND cancels pending HTTP!
    const spinProc = spawn(marrowBin, ['--socket', sock, 'batch', '--max-inflight', '8'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let spinOut = '';
    spinProc.stdout.on('data', d => spinOut += d);
    const abortBefore2 = hangAborted;
    const spinT0 = Date.now();
    spinProc.stdin.write(JSON.stringify({ id: 'spin1', method: 'eval', params: { profile: 'p5', expression: 'let c = 0; while (true) { c++; }' } }) + '\n');
    spinProc.stdin.write(JSON.stringify({ id: 'hang1', method: 'open', params: { profile: 'p6', url: `${site}/hang`, snapshot: false } }) + '\n');
    await sleep(80);
    spinProc.stdin.write(JSON.stringify({ cancel: 'spin1' }) + '\n');
    spinProc.stdin.write(JSON.stringify({ cancel: 'hang1' }) + '\n');
    await sleep(120);
    // Verify p5 is still completely healthy after script-fuel cancel!
    spinProc.stdin.write(JSON.stringify({ id: 'after-spin', method: 'eval', params: { profile: 'p5', expression: '21 + 21' } }) + '\n');
    spinProc.stdin.end();
    const spinCode = await new Promise(r => spinProc.on('exit', c => r(c)));
    const spinDt = Date.now() - spinT0;
    const spinRows = spinOut.trim().split('\n').map(JSON.parse);
    const byId = Object.fromEntries(spinRows.map(r => [r.id, r]));
    check('inline cancel stops JS fuel & HTTP promptly and profile stays usable', [
      spinCode,
      spinDt < 2000,
      byId.spin1 && byId.spin1.status,
      byId.hang1 && byId.hang1.status,
      hangAborted > abortBefore2,
      byId['after-spin'] && byId['after-spin'].ok && byId['after-spin'].result.value,
    ], [0, true, 'cancelled', 'cancelled', true, 42]);

    // 8. Inline {"cancel_all": true}.
    const caProc = spawn(marrowBin, ['--socket', sock, 'batch', '--max-inflight', '8'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let caOut = '';
    caProc.stdout.on('data', d => caOut += d);
    caProc.stdin.write(JSON.stringify({ id: 'w1', method: 'wait', params: { profile: 'p7', selector: '#never', timeout_ms: 10000 } }) + '\n');
    caProc.stdin.write(JSON.stringify({ id: 'w2', method: 'wait', params: { profile: 'p8', selector: '#never', timeout_ms: 10000 } }) + '\n');
    await sleep(60);
    caProc.stdin.write(JSON.stringify({ cancel_all: true }) + '\n');
    caProc.stdin.end();
    await new Promise(r => caProc.on('exit', r));
    const caRows = caOut.trim().split('\n').map(JSON.parse);
    check('inline cancel_all cancels all in-flight jobs', [caRows.length, caRows.every(r => r.status === 'cancelled' && !r.ok)], [2, true]);

    // 9. --stop-on-error cancels sibling in-flight work.
    const soeIn = [
      JSON.stringify({ id: 'slow-sib', method: 'wait', params: { profile: 'p9', selector: '#never', timeout_ms: 5000 } }),
      JSON.stringify({ id: 'boom', method: 'snapshot', params: { profile: 'p99999' } }),
      JSON.stringify({ id: 'queued-later', method: 'stats', depends_on: ['slow-sib'] }),
    ].join('\n') + '\n';
    const soeT0 = Date.now();
    const soeRows = (await runBatch(sock, ['batch', '--stop-on-error', '--ordered'], soeIn)).out.trim().split('\n').map(JSON.parse);
    const soeDt = Date.now() - soeT0;
    const soeMap = Object.fromEntries(soeRows.map(r => [r.id, r]));
    check('--stop-on-error fails boom and cancels slow sibling promptly', [
      soeDt < 1500,
      soeMap.boom && soeMap.boom.status,
      soeMap['slow-sib'] && soeMap['slow-sib'].status,
      soeMap['queued-later'] && (soeMap['queued-later'].status === 'cancelled' || soeMap['queued-later'].status === 'skipped'),
    ], [true, 'error', 'cancelled', true]);

    // 10. depends_on DAG with cascading skips (0 hits to skipped URLs!) and unmet-dep deadlock safety.
    skippedHits = 0;
    const depIn = [
      JSON.stringify({ id: 'A', method: 'open', params: { profile: 'p10', url: `${site}/fast?id=depA`, snapshot: false } }),
      JSON.stringify({ id: 'B', method: 'eval', params: { profile: 'p10', expression: 'document.title' }, depends_on: ['A'] }),
      JSON.stringify({ id: 'C', method: 'snapshot', params: { profile: 'p99999' }, depends_on: ['B'] }),
      JSON.stringify({ id: 'D', method: 'fetch', params: { profile: 'p10', method: 'GET', url: `${site}/should-not-run` }, depends_on: ['C'] }),
      JSON.stringify({ id: 'E', method: 'fetch', params: { profile: 'p10', method: 'GET', url: `${site}/should-not-run` }, depends_on: ['D'] }),
      JSON.stringify({ id: 'F', method: 'stats', depends_on: ['missing-upstream'] }),
    ].join('\n') + '\n';
    const depRows = (await runBatch(sock, ['batch', '--ordered'], depIn)).out.trim().split('\n').map(JSON.parse);
    check('depends_on runs A->B, fails C, cascades skip to D->E (0 HTTP hits), skips unmet F', [
      depRows.map(r => r.status),
      depRows[1].result && depRows[1].result.value,
      skippedHits,
    ], [['ok', 'ok', 'error', 'skipped', 'skipped', 'skipped'], 'Fast-depA', 0]);

    // 11. Graceful SIGTERM and SIGINT drain emit structured cancelled records cleanly.
    for (const sigName of ['SIGTERM', 'SIGINT']) {
      const sigProc = spawn(marrowBin, ['--socket', sock, 'batch', '--max-inflight', '4'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let sigOut = '';
      sigProc.stdout.on('data', d => sigOut += d);
      sigProc.stdin.write(JSON.stringify({ id: `sig-${sigName}`, method: 'wait', params: { profile: 'p11', selector: '#never', timeout_ms: 10000 } }) + '\n');
      await sleep(80);
      const sigT0 = Date.now();
      sigProc.kill(sigName);
      const sigCode = await new Promise(r => sigProc.on('exit', c => r(c)));
      const sigDt = Date.now() - sigT0;
      const sigRows = sigOut.trim().split('\n').map(JSON.parse);
      check(`graceful ${sigName} drain cancels in-flight job and flushes valid JSONL`, [sigCode, sigDt < 1500, sigRows.length, sigRows[0].id, sigRows[0].status], [0, true, 1, `sig-${sigName}`, 'cancelled']);
    }

    // 12. Deterministic Offline Record & Replay (--record -> kill HTTP server -> --replay x2 + marrowd --replay).
    const tapePath = dir + '/session.tape.jsonl';
    const replayCmds = [
      JSON.stringify({ id: 'r1', method: 'open', params: { profile: 'p12', url: `${site}/det-page` } }),
      JSON.stringify({ id: 'r2', method: 'eval', params: { profile: 'p12', expression: 'document.getElementById("out").textContent' }, depends_on: ['r1'] }),
      JSON.stringify({ id: 'r3', method: 'open', params: { profile: 'p13', url: `${site}/redirect-start` } }),
      JSON.stringify({ id: 'r4', method: 'profile.get', params: { profile: 'p12' }, depends_on: ['r2'] }),
      JSON.stringify({ id: 'r5', method: 'fetch', params: { profile: 'p14', method: 'GET', url: `${site}/auth-fetch`, headers: { Authorization: 'Bearer super_secret_bearer_999' } } }),
    ].join('\n') + '\n';

    const recRes = await runBatch(sock, ['batch', '--ordered', '--record', tapePath, '--replay-seed', '424242'], replayCmds);
    const recRows = recRes.out.trim().split('\n').map(JSON.parse);
    const detPayload = JSON.parse(recRows[1].result.value);
    const tapeRaw = fs.readFileSync(tapePath, 'utf8');
    const tapeLines = tapeRaw.trim().split('\n').map(JSON.parse);
    const tapeHdr = tapeLines.find(l => l.kind === 'header');
    const tapeDigest = tapeLines.find(l => l.kind === 'digest');
    const tapeHttp = tapeLines.filter(l => l.kind === 'http');
    const tapeClock = tapeLines.find(l => l.kind === 'clock');
    check('record produces 0600 tape with scrubbed secrets, fixtures, clock & SHA-256 digest', [
      recRes.code,
      recRows.every(r => r.ok),
      (fs.statSync(tapePath).mode & 0o777).toString(8),
      tapeRaw.includes('top_secret_cookie_val_777'),
      tapeRaw.includes('secret_csrf_xyz'),
      tapeRaw.includes('secret_redir_888'),
      tapeRaw.includes('super_secret_bearer_999'),
      tapeRaw.includes('sid=rpl_'),
      tapeHdr && tapeHdr.seed,
      tapeHttp.length >= 4,
      Boolean(tapeClock && tapeClock.rng_calls > 0),
      tapeDigest && tapeDigest.sha256 === sha256(recRes.out),
      detPayload.dt === 50 && detPayload.dp === 50 && detPayload.api && detPayload.api.ok === true,
    ], [0, true, '600', false, false, false, false, true, 424242, true, true, true, true]);

    // Also verify standalone `marrowd --record TAPE.jsonl` writes a valid 0600 tape on SIGTERM
    // and replays identically offline!
    const dmSock = dir + '/mrec.sock', dmVault = dir + '/vrec.db', dmLog = dir + '/mrec.log', dmTape = dir + '/daemon.tape.jsonl';
    const dmProc = await startDaemon(dmSock, dmVault, dmLog, ['--record', dmTape, '--replay-seed', '98765']);
    await runBatch(dmSock, ['profile', 'create', '--count', '2'], null);
    const dmOpenRec = JSON.parse((await runBatch(dmSock, ['open', 'p1', `${site}/det-page`], null)).out);
    await stopDaemon(dmProc);
    check('standalone marrowd --record writes 0600 scrubbed tape on SIGTERM', [
      fs.existsSync(dmTape),
      (fs.statSync(dmTape).mode & 0o777).toString(8),
      !fs.readFileSync(dmTape, 'utf8').includes('top_secret_cookie_val_777'),
      fs.readFileSync(dmTape, 'utf8').includes('"seed":98765'),
    ], [true, '600', true, true]);

    // KILL THE HTTP SERVER COMPLETELY before running offline replay!
    for (const s of openHangs) { try { s.destroy(); } catch {} }
    await new Promise(r => server.close(r));

    // Replay the standalone daemon tape offline and verify exact page output matches!
    const dmRplSock = dir + '/mrpl.sock', dmRplVault = dir + '/vrpl.db', dmRplLog = dir + '/mrpl.log';
    const dmRplProc = await startDaemon(dmRplSock, dmRplVault, dmRplLog, ['--replay', dmTape]);
    await runBatch(dmRplSock, ['profile', 'create', '--count', '2'], null);
    const dmOpenRpl = JSON.parse((await runBatch(dmRplSock, ['open', 'p1', `${site}/det-page`], null)).out);
    await stopDaemon(dmRplProc);
    check('standalone marrowd --record -> kill server -> marrowd --replay matches identically', JSON.stringify(dmOpenRpl), JSON.stringify(dmOpenRec));

    // Offline replay Run 1 and Run 2 via `marrow batch --replay` (with HTTP server DEAD!).
    const rpl1 = await runBatch(sock, ['batch', '--replay', tapePath], replayCmds);
    const rpl2 = await runBatch(sock, ['batch', '--replay', tapePath], replayCmds);
    // Also test empty stdin auto-replaying recorded `cmd` lines from the tape!
    const rplAuto = await runBatch(sock, ['batch', '--replay', tapePath], '');

    check('offline batch --replay x2 produces BYTE-FOR-BYTE identical output (and matches record & digest!)', [
      rpl1.code,
      rpl2.code,
      rplAuto.code,
      rpl1.out === rpl2.out,
      rpl1.out === recRes.out,
      rplAuto.out === recRes.out,
      sha256(rpl1.out) === tapeDigest.sha256,
    ], [0, 0, 0, true, true, true, true]);

    await stopDaemon(daemon);
    daemon = null;

    // Start a dedicated offline `marrowd --replay TAPE.jsonl` on a fresh vault (HTTP server STILL DEAD!).
    const sock2 = dir + '/m2.sock', vault2 = dir + '/v2.db', log2 = dir + '/m2.log';
    daemon = await startDaemon(sock2, vault2, log2, ['--replay', tapePath]);
    cli(sock2, 'profile', 'create', '--count', '16');

    const dRun1 = await runBatch(sock2, ['batch', '--ordered'], replayCmds);
    const dRun2 = await runBatch(sock2, ['batch', '--replay', tapePath], replayCmds);
    check('marrowd --replay offline daemon matches recorded output byte-for-byte', [
      dRun1.code,
      dRun2.code,
      dRun1.out === recRes.out,
      dRun2.out === recRes.out,
    ], [0, 0, true, true]);

    // Fail-closed test: unrecorded URLs MUST fail deterministically with zero network sockets!
    const unrecIn = [
      JSON.stringify({ id: 'u1', method: 'open', params: { profile: 'p1', url: `${site}/never-recorded` } }),
      JSON.stringify({ id: 'u2', method: 'fetch', params: { profile: 'p1', method: 'GET', url: 'http://127.0.0.1:9/unrecorded' } }),
    ].join('\n') + '\n';
    const unrecRows = (await runBatch(sock2, ['batch', '--ordered'], unrecIn)).out.trim().split('\n').map(JSON.parse);
    check('offline replay fails closed on unrecorded open & fetch URLs', [
      unrecRows[0].ok,
      /unrecorded request/.test(unrecRows[0].error.message),
      unrecRows[1].ok,
      /unrecorded request/.test(unrecRows[1].error.message),
    ], [false, true, false, true]);

    // Verify strace zero TCP egress if strace is installed.
    if (spawnSync('which', ['strace']).status === 0) {
      await stopDaemon(daemon);
      daemon = null;
      const sock3 = dir + '/m3.sock', vault3 = dir + '/v3.db', traceFile = dir + '/replay.strace';
      const stProc = spawn('strace', ['-f', '-e', 'trace=connect', '-o', traceFile, daemonBin, '--socket', sock3, '--vault', vault3, '--max-workers', '4', '--threads', '2', '--replay', tapePath], {
        stdio: 'ignore',
        env: { ...process.env, MARROW_MASTER_KEY: KEY, MARROW_TUNED: '1' },
      });
      for (let i = 0; i < 150 && !fs.existsSync(sock3); i++) await sleep(20);
      await sleep(40);
      cli(sock3, 'profile', 'create', '--count', '16');
      const stBatch = await runBatch(sock3, ['batch', '--ordered'], replayCmds);
      // Signal the traced marrowd child directly so strace finishes cleanly and flushes the trace.
      spawnSync('pkill', ['-TERM', '-P', String(stProc.pid)]);
      await Promise.race([new Promise(r => stProc.on('exit', r)), sleep(3000)]);
      try { stProc.kill('SIGKILL'); } catch {}
      const trace = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '';
      const anyInet = /AF_INET|AF_INET6/.test(trace);
      check('strace proves ZERO AF_INET/AF_INET6 connect syscalls in offline replay', [stBatch.out === recRes.out, trace.length > 0, anyInet], [true, true, false]);
    }
  } finally {
    await stopDaemon(daemon);
    try { server.close(); } catch {}
  }

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL stopped early:', e);
  process.exit(1);
});
