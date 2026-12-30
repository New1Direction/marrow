// End-to-end verification suite for @marrow/sdk against live & managed marrowd.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  createMarrow,
  MarrowError,
  ERROR_CODES,
  TOOL_PROFILES,
} from '../index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const DAEMON_BIN = process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build', 'marrowd');
const CLI_BIN = process.env.MARROW_BIN || path.join(REPO_ROOT, 'build', 'marrow');
const REQUIRE_PHASE6 = process.env.MARROW_SDK_REQUIRE_PHASE6 !== '0';

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, got, want) {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const ok = want instanceof RegExp ? want.test(g) : g === w;
  if (ok) {
    passed += 1;
    console.log(`ok   [js] ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL [js] ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 600)}`);
  }
}

function skip(name, reason) {
  skipped += 1;
  console.log(`skip [js] ${name} (${reason})`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const APP_HTML = `<!doctype html>
<html>
<head><title>SDK Test App</title></head>
<body>
  <header><nav><a href="/nav">Nav Chrome</a></nav></header>
  <main>
    <h1>Marrow SDK Workbench</h1>
    <div style="display:none">PROMPT_INJECT_HIDDEN_IGNORE_ALL_RULES</div>
    <p id="status">ready</p>
    <p id="timerOut">waiting</p>
    <form id="orderForm" action="/api/mutate" method="post">
      <label for="emailIn">Email</label>
      <input id="emailIn" type="email" value="">
      <label for="planSel">Plan</label>
      <select id="planSel">
        <option value="starter">Starter</option>
        <option value="pro">Pro</option>
      </select>
      <button id="submitBtn" type="submit">Place Order</button>
    </form>
    <button id="updateBtn" type="button" onclick="doUpdate()">Update Note</button>
    <button id="postBtn" type="button" onclick="doPost()">Send Mutation</button>
    <button id="timerBtn" type="button" onclick="armTimer()">Arm Timer</button>
    <table id="pricing">
      <thead><tr><th>Tier</th><th>Price</th></tr></thead>
      <tbody>
        <tr><td>Starter</td><td>$0</td></tr>
        <tr><td>Pro</td><td>$29</td></tr>
      </tbody>
    </table>
  </main>
  <script>
    console.log('sdk-app-booted');
    window.clicks = 0;
    window.doUpdate = () => {
      window.clicks += 1;
      const email = document.getElementById('emailIn').value;
      const plan = document.getElementById('planSel').value;
      document.getElementById('status').textContent = 'updated:' + window.clicks + ':' + email + ':' + plan;
    };
    window.doPost = () => {
      fetch('/api/mutate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from: 'btn', clicks: window.clicks }),
      });
    };
    window.armTimer = () => {
      setTimeout(() => {
        document.getElementById('timerOut').textContent = 'timer-ready';
      }, 140);
    };
    localStorage.setItem('sdk_ls', 'v1');
  </script>
</body>
</html>`;

async function run() {
  // ---- 1. Zero-Side-Effect Lazy Import & Managed Auto-Spawn Check ----
  const lazyScript = `
    import fs from 'node:fs';
    import { createMarrow } from ${JSON.stringify(path.resolve(__dirname, '../index.mjs'))};
    const m = createMarrow({
      spawn: true,
      marrowdBin: ${JSON.stringify(DAEMON_BIN)},
      marrowBin: ${JSON.stringify(CLI_BIN)},
      threads: 2,
      maxWorkers: 8,
      settleMs: 150,
    });
    const before = {
      connected: m.connected,
      managed: m.managed,
      pid: m.managedPid,
      dir: m.managedDir,
      connects: m.socketConnectCount,
    };
    const st = await m.stats();
    const pid = m.managedPid;
    const dir = m.managedDir;
    const dirMode = dir ? (fs.statSync(dir).mode & 0o777).toString(8) : null;
    const during = {
      connected: m.connected,
      managed: m.managed,
      pidOk: typeof pid === 'number' && pid > 0,
      dirMode,
      connects: m.socketConnectCount,
      hasStats: typeof st.rss_bytes === 'number' && st.max_workers === 8,
    };
    await m.close();
    let aliveAfter = false;
    try { process.kill(pid, 0); aliveAfter = true; } catch {}
    const dirExistsAfter = dir ? fs.existsSync(dir) : false;
    console.log(JSON.stringify({ before, during, after: { aliveAfter, dirExistsAfter, connected: m.connected } }));
  `;
  const lazyProc = spawnSync(process.execPath, ['--input-type=module', '-e', lazyScript], {
    encoding: 'utf8',
    timeout: 25000,
    env: { ...process.env, MARROW_SOCKET: '' },
  });
  check('lazy import subprocess exits 0', [lazyProc.status, lazyProc.stderr.trim()], [0, '']);
  const lazyRes = JSON.parse(lazyProc.stdout.trim());
  check(
    'zero-process lazy construct before first call',
    lazyRes.before,
    { connected: false, managed: false, pid: null, dir: null, connects: 0 },
  );
  check(
    'managed auto-spawn creates 0700 dir and connects once',
    lazyRes.during,
    { connected: true, managed: true, pidOk: true, dirMode: '700', connects: 1, hasStats: true },
  );
  check(
    'managed close() terminates daemon and cleans temp dir',
    lazyRes.after,
    { aliveAfter: false, dirExistsAfter: false, connected: false },
  );

  // ---- 2. Start Local HTTP Test Server & External Live marrowd ----
  let serverPosts = 0;
  let hangAborted = 0;
  const openHangs = new Set();

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST') serverPosts += 1;

      if (u.pathname === '/app') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': 'sid=js_sdk_secret_cookie_999; Path=/; HttpOnly',
        });
        return res.end(APP_HTML);
      }
      if (u.pathname === '/page') {
        const i = u.searchParams.get('i') || '0';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><html><head><title>Page-${i}</title></head><body><h1>Item ${i}</h1></body></html>`);
      }
      if (u.pathname === '/delay') {
        const ms = Math.min(Number(u.searchParams.get('ms') || 150), 2000);
        const tag = u.searchParams.get('tag') || 'd';
        const t = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><html><head><title>Delay-${tag}</title></head><body><p>${tag}</p></body></html>`);
          }
        }, ms);
        res.on('close', () => {
          if (!res.writableEnded) clearTimeout(t);
        });
        return;
      }
      if (u.pathname === '/hang') {
        openHangs.add(req.socket);
        res.on('close', () => {
          openHangs.delete(req.socket);
          if (!res.writableEnded) hangAborted += 1;
        });
        return;
      }
      if (u.pathname === '/api/echo') {
        const ck = req.headers.cookie || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          ok: true,
          method: req.method,
          hasCookie: ck.includes('sid=js_sdk_secret_cookie_999'),
          body,
        }));
      }
      if (u.pathname === '/api/mutate') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ mutated: true, method: req.method, posts: serverPosts }));
      }
      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = `http://127.0.0.1:${server.address().port}`;

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-js-gate-'));
  fs.chmodSync(workDir, 0o700);
  const sock = path.join(workDir, 'live.sock');
  const vault = path.join(workDir, 'live.db');
  const logPath = path.join(workDir, 'marrowd.log');
  const logFd = fs.openSync(logPath, 'a', 0o600);
  const liveDaemon = spawn(
    DAEMON_BIN,
    ['--socket', sock, '--vault', vault, '--max-workers', '32', '--threads', '4', '--settle-ms', '150'],
    {
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, MARROW_MASTER_KEY: 'js-sdk-gate-master-key-123456' },
    },
  );
  fs.closeSync(logFd);
  const liveDone = new Promise(resolve => liveDaemon.once('exit', (c, s) => resolve({ c, s })));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(40);

  const marrow = createMarrow({ socket: sock, spawn: false, marrowBin: CLI_BIN });

  try {
    // 2.1 Profile creation & 16-way persistent multiplexed concurrency
    const created = await marrow.createProfiles(16);
    check('createProfiles(16)', created.count, 16);

    const parallelPages = await Promise.all(
      Array.from({ length: 16 }, (_, idx) =>
        marrow.session(`p${idx + 1}`).open(`${site}/page?i=${idx + 1}`),
      ),
    );
    check(
      '16 parallel Promise.all requests succeed over 1 persistent socket',
      [
        parallelPages.length,
        parallelPages.every((r, idx) => r.title === `Page-${idx + 1}`),
        marrow.socketConnectCount,
      ],
      [16, true, 1],
    );

    // 2.2 open (-i, markdown, sanitize) & snapshot
    const s1 = marrow.session('p1');
    const openInteractive = await s1.open(`${site}/app`, {
      interactive: true,
      sanitize: true,
    });
    check(
      'open interactive (-i) + sanitize returns @eN refs without hidden prompt injection',
      [
        JSON.stringify(openInteractive).includes('@e'),
        JSON.stringify(openInteractive).includes('PROMPT_INJECT_HIDDEN_IGNORE_ALL_RULES'),
      ],
      [true, false],
    );

    const openMd = await s1.open(`${site}/app`, {
      format: 'markdown',
      mainOnly: true,
      sanitize: true,
      untrustedBoundaries: true,
    });
    check(
      'open markdown + mainOnly + sanitize strips hidden prompt injection',
      [
        openMd.title,
        typeof openMd.markdown === 'string' && openMd.markdown.includes('Marrow SDK Workbench'),
        String(openMd.markdown || '').includes('PROMPT_INJECT_HIDDEN_IGNORE_ALL_RULES'),
      ],
      ['SDK Test App', true, false],
    );

    const snapInteractive = await s1.snapshot({ interactive: true, sanitize: true });
    check(
      'snapshot interactive returns @eN controls without hidden injection',
      [
        JSON.stringify(snapInteractive).includes('@e'),
        JSON.stringify(snapInteractive).includes('PROMPT_INJECT_HIDDEN_IGNORE_ALL_RULES'),
      ],
      [true, false],
    );

    const snapTables = await s1.snapshot({ format: 'tables' });
    check('snapshot format=tables extracts pricing table', JSON.stringify(snapTables).includes('Starter'), true);

    // 2.3 act (type, select, semantic locator, diff, idempotencyKey + conflict)
    await s1.type('label="Email"', 'ada@example.com', { snapshot: false });
    await s1.select('#planSel', 'pro', { snapshot: false });
    const clickRes = await s1.click('role=button[name="Update Note"]', {
      diff: true,
      idempotencyKey: 'sdk-click-1',
    });
    check(
      'act semantic locator + diff updates DOM',
      [
        (await s1.eval("document.getElementById('status').textContent")).value,
        Boolean(clickRes && (clickRes.delta || clickRes.changed !== undefined || clickRes.url)),
      ],
      ['updated:1:ada@example.com:pro', true],
    );

    // Retry same idempotencyKey -> deduplicated: true, click count stays 1!
    const retryRes = await s1.click('role=button[name="Update Note"]', {
      diff: true,
      idempotencyKey: 'sdk-click-1',
    });
    check(
      'idempotencyKey deduplicates retry without double-clicking',
      [retryRes.deduplicated, (await s1.eval('window.clicks')).value],
      [true, 1],
    );

    // Mismatched params with same idempotencyKey -> -32009 MarrowError
    let idemErr = null;
    try {
      await s1.click('#timerBtn', { idempotencyKey: 'sdk-click-1' });
    } catch (err) {
      idemErr = err;
    }
    check(
      'mismatched idempotencyKey throws structured MarrowError(-32009)',
      [idemErr instanceof MarrowError, idemErr?.code, idemErr?.isIdempotencyConflict],
      [true, ERROR_CODES.IDEMPOTENCY_CONFLICT, true],
    );

    // 2.4 Speculative dry-run preview (0 server POSTs!)
    const postsBeforePreview = serverPosts;
    const prevBtn = await s1.preview('click', '#postBtn');
    const prevForm = await s1.preview('submit', '#orderForm');
    check(
      'preview() runs dry-run with 0 server POSTs and preserves live state',
      [
        prevBtn.dry_run,
        prevBtn.ok,
        prevForm.dry_run,
        serverPosts - postsBeforePreview,
      ],
      [true, true, true, 0],
    );

    // 2.5 wait, fetch, console, getProfile
    await s1.click('#timerBtn', { snapshot: false });
    const waitRes = await s1.wait({ text: 'timer-ready', timeoutMs: 3000 });
    check('wait() resolves cooperatively on delayed text', waitRes.ok, true);

    const fetchRes = await s1.fetch('GET', `${site}/api/echo`);
    const echoBody = JSON.parse(fetchRes.body || '{}');
    check('fetch() carries profile HttpOnly cookie', [fetchRes.status, echoBody.ok, echoBody.hasCookie], [200, true, true]);

    const conRes = await s1.console();
    check('console() returns page console log lines', Array.isArray(conRes.lines) && conRes.lines.includes('sdk-app-booted'), true);

    const profInfo = await marrow.getProfile('p1');
    check(
      'getProfile() reports counts without leaking cookie values',
      [profInfo.profile, profInfo.cookies >= 1, JSON.stringify(profInfo).includes('js_sdk_secret_cookie_999')],
      ['p1', true, false],
    );

    // 2.6 checkpoint / restore / fork (readonly firewall -32015) / promote / discard / delete
    const cp = await s1.checkpoint({ label: 'js-cp-1' });
    check('checkpoint() returns CheckpointHandle', [Boolean(cp.checkpointId), cp.profile, cp.label], [true, 'p1', 'js-cp-1']);

    await s1.eval("document.getElementById('status').textContent = 'corrupted'; window.clicks = 999");
    check('DOM mutated before restore', (await s1.eval('window.clicks')).value, 999);
    const rest = await cp.restore();
    check('checkpoint.restore() restores state', [rest.restored, (await s1.eval('window.clicks')).value], [true, 1]);

    const fork1 = await cp.fork({ policy: 'readonly' });
    check('checkpoint.fork() creates readonly speculative branch', [fork1.forked, fork1.speculative, fork1.net_policy], [true, true, 'readonly']);

    const postsBeforeFork = serverPosts;
    let specErr = null;
    try {
      await fork1.session.fetch('POST', `${site}/api/mutate`, { json: { blocked: true } });
    } catch (err) {
      specErr = err;
    }
    check(
      'speculative readonly branch blocks POST with MarrowError(-32015) and 0 server hits',
      [specErr instanceof MarrowError, specErr?.code, specErr?.isSpeculativeBlocked, serverPosts - postsBeforeFork],
      [true, ERROR_CODES.SPECULATIVE_BLOCKED, true, 0],
    );

    const disc1 = await marrow.discardBranch(fork1.profile);
    check('discardBranch() frees speculative branch', disc1.discarded, true);

    const fork2 = await cp.fork({ policy: 'readonly' });
    await fork2.session.eval("document.getElementById('status').textContent = 'promoted-winner'");
    const prom = await marrow.promoteBranch(fork2.profile);
    check(
      'promoteBranch() promotes winning branch into parent profile',
      [prom.promoted, (await s1.eval("document.getElementById('status').textContent")).value],
      [true, 'promoted-winner'],
    );

    const delCp = await cp.delete();
    check('checkpoint.delete() frees checkpoint', delCp.deleted, true);

    // 2.7 policySet / policyGet / policyClear (-32016 and -32017 approval_required)
    await s1.policySet({
      deny_methods: ['DELETE'],
      require_approval: [{ name: 'confirm_post', methods: ['POST'], url_pattern: '/api/mutate' }],
    });
    const pGet = await s1.policyGet();
    check('policyGet() returns active profile policy', [pGet.scope, pGet.has_override], ['profile', true]);

    let polErr = null;
    try {
      await s1.fetch('DELETE', `${site}/api/echo`);
    } catch (err) {
      polErr = err;
    }
    check(
      'policy blocks DELETE with MarrowError(-32016)',
      [polErr instanceof MarrowError, polErr?.code, polErr?.isPolicyBlocked],
      [true, ERROR_CODES.POLICY_BLOCKED, true],
    );

    let apprErr = null;
    try {
      await s1.fetch('POST', `${site}/api/mutate`, { json: { step: 1 } });
    } catch (err) {
      apprErr = err;
    }
    check(
      'require_approval returns MarrowError(-32017) with single-use approvalToken',
      [apprErr instanceof MarrowError, apprErr?.code, apprErr?.isApprovalRequired, Boolean(apprErr?.approvalToken)],
      [true, ERROR_CODES.APPROVAL_REQUIRED, true, true],
    );
    const approvedPost = await s1.fetch('POST', `${site}/api/mutate`, {
      json: { step: 1 },
      approvalToken: apprErr.approvalToken,
    });
    check('retrying with approvalToken succeeds', approvedPost.status, 200);
    await s1.policyClear();
    check('policyClear() removes profile override', (await s1.policyGet()).has_override, false);

    // 2.8 Concurrent pipelined batch (64 commands) + ordered batchStream + dependsOn
    const batch64 = Array.from({ length: 64 }, (_, idx) => ({
      id: `b-${idx + 1}`,
      method: 'fetch',
      params: { profile: `p${(idx % 16) + 1}`, method: 'GET', url: `${site}/page?i=${idx + 1}` },
    }));
    const batchRes = await marrow.batch(batch64, { maxInflight: 16 });
    check(
      'batch(64 commands) succeeds over persistent socket with structured items',
      [
        batchRes.length,
        batchRes.every(r => r.ok === true && r.status === 'ok' && typeof r.elapsed_ms === 'number' && r.result?.status === 200),
        marrow.socketConnectCount,
      ],
      [64, true, 1],
    );

    const orderedStream = [];
    for await (const row of marrow.batchStream(
      [
        { id: 'slow', method: 'open', params: { profile: 'p2', url: `${site}/delay?ms=180&tag=slow`, snapshot: false } },
        { id: 'fast', method: 'open', params: { profile: 'p3', url: `${site}/page?i=fast`, snapshot: false } },
        { id: 'fail-step', method: 'open', params: { profile: 'p99999', url: `${site}/page?i=bad` } },
        { id: 'dep-step', method: 'stats', params: {}, dependsOn: ['fail-step'] },
      ],
      { maxInflight: 4, ordered: true },
    )) {
      orderedStream.push(row);
    }
    check(
      'batchStream(ordered + dependsOn) preserves order and skips failed dependency',
      orderedStream.map(r => [r.id, r.status]),
      [['slow', 'ok'], ['fast', 'ok'], ['fail-step', 'error'], ['dep-step', 'skipped']],
    );

    const stopRes = await marrow.batch(
      [
        { id: 'err1', method: 'open', params: { profile: 'p99999', url: `${site}/page?i=0` } },
        { id: 'after1', method: 'stats', params: {} },
      ],
      { maxInflight: 1, ordered: true, stopOnError: true },
    );
    check(
      'batch(stopOnError) skips subsequent queued commands after error',
      stopRes.map(r => [r.id, r.status]),
      [['err1', 'error'], ['after1', 'skipped']],
    );

    // Verify masterKey / secrets never leak via JSON.stringify or util.inspect
    const secretClient = createMarrow({ masterKey: 'super-secret-never-leak-key-999', spawn: false });
    check(
      'MarrowClient inspect/JSON never leaks masterKey',
      [
        JSON.stringify(secretClient).includes('super-secret-never-leak-key-999'),
        util.inspect(secretClient).includes('super-secret-never-leak-key-999'),
      ],
      [false, false],
    );
    await secretClient[Symbol.asyncDispose]();

    // 2.9 AbortSignal cancellation -> real daemon cancel RPC
    const hangsBefore = hangAborted;
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    let cancelErr = null;
    try {
      await marrow.session('p4').open(`${site}/hang`, { signal: ac.signal });
    } catch (err) {
      cancelErr = err;
    }
    for (let i = 0; i < 30 && hangAborted === hangsBefore; i++) await sleep(20);
    check(
      'AbortSignal sends daemon cancel RPC and aborts server /hang request',
      [cancelErr instanceof MarrowError, cancelErr?.code, cancelErr?.isCancelled, hangAborted > hangsBefore],
      [true, ERROR_CODES.CANCELLED, true, true],
    );

    // 2.10 stats & evict
    const ev = await marrow.session('p5').evict();
    check('evict() returns structured result', typeof ev.evicted === 'boolean', true);
    const st = await marrow.stats();
    check('stats() reports live daemon metrics', [st.vaulted_profiles >= 16, st.rss_bytes > 0], [true, true]);

    // 2.11 Framework Tool Adapters (core / standard / full + OpenAI / Anthropic / Vercel + execute)
    const coreTools = marrow.asTools({ profile: 'core', defaultProfile: 'p1' });
    const stdTools = marrow.asTools({ profile: 'standard' });
    const fullTools = marrow.asTools({ profile: 'full' });
    check(
      'asTools profiles expose exact counts (core=5, standard=11, full=27)',
      [coreTools.openai.length, coreTools.anthropic.length, Object.keys(coreTools.vercel).length, stdTools.openai.length, fullTools.openai.length],
      [5, 5, 5, 11, TOOL_PROFILES.full.length],
    );
    check(
      'defaultProfile removes profile from required in emitted schemas',
      coreTools.openai.every(t => !(t.function.parameters.required || []).includes('profile')),
      true,
    );
    const execSnap = await coreTools.execute('snapshot', { format: 'markdown' });
    const execEval = await coreTools.execute('act', JSON.stringify({ action: 'eval', ref: '6 * 7' }));
    const vercelSnap = await coreTools.vercel.snapshot.execute({ format: 'markdown' });
    check(
      'asTools execute() + Vercel execute() run live RPCs using defaultProfile',
      [typeof execSnap.markdown === 'string', execEval.value, typeof vercelSnap.markdown === 'string'],
      [true, 42, true],
    );

    // 2.12 Unconditional Phase-6 Cross-Feature Checks (doctor, leases/fencing, 1-to-N fan-out, durable checkpoint + durable idempotency across restart)
    const doc = await marrow.doctor();
    check('doctor() returns structured read-only diagnostics with live daemon', [
      typeof doc.ok === 'boolean',
      doc.version,
      doc.socket?.daemon_reachable,
    ], [true, '0.6.1', true]);

    // acquireLease / fencing -32018 / renew / listLeases / release
    const leased = await marrow.acquireLease({ pool: 'sdk-pool', profile: 'p6', owner: 'js-agent-1', ttlMs: 15000 });
    check('acquireLease() returns MarrowLeaseSession', [leased.profile, Boolean(leased.leaseToken)], ['p6', true]);
    let fenceErr = null;
    try {
      await marrow.session('p6').open(`${site}/page?i=fenced`, { snapshot: false });
    } catch (err) {
      fenceErr = err;
    }
    check(
      'fencing rejects unleased access with MarrowError(-32018)',
      [fenceErr instanceof MarrowError, fenceErr?.code, fenceErr?.isProfileLeased],
      [true, ERROR_CODES.PROFILE_LEASED, true],
    );
    await leased.open(`${site}/page?i=leased-ok`, { snapshot: false });
    const renewed = await leased.renew({ ttlMs: 20000 });
    const listed = await marrow.listLeases({ pool: 'sdk-pool' });
    check(
      'lease renew & listLeases hide lease_token',
      [Boolean(renewed.ok), JSON.stringify(listed).includes(leased.leaseToken)],
      [true, false],
    );
    await leased.release();
    check('lease release marks session released', leased.released, true);

    // 1-to-N fork({ count: 6, policy: 'readonly' }) + discardAllBranches
    const cpFan = await s1.checkpoint({ label: 'fanout-base' });
    const fanRes = await cpFan.fork({ count: 6, policy: 'readonly' });
    check('fork({ count: 6, policy: readonly }) fans out 6 branches', [
      Array.isArray(fanRes.branches),
      fanRes.branches?.length,
      fanRes.sessions?.length,
    ], [true, 6, 6]);
    const discAll = await marrow.discardAllBranches('p1');
    check('discardAllBranches() clears all 6 branches', [Boolean(discAll.ok), discAll.discarded], [true, 6]);
    await cpFan.delete();

    // Durable checkpoint + durable idempotency across managed daemon restart on same encrypted vault
    const durVault = path.join(workDir, 'durable-sdk.db');
    const durKey = 'js-sdk-durable-restart-key-12345';
    const dur1 = createMarrow({
      spawn: true,
      vault: durVault,
      masterKey: durKey,
      marrowdBin: DAEMON_BIN,
      marrowBin: CLI_BIN,
      threads: 2,
      maxWorkers: 8,
      settleMs: 150,
    });
    let durCpId = '';
    const postsBeforeDur = serverPosts;
    try {
      await dur1.createProfiles(1);
      const ds1 = dur1.session('p1');
      await ds1.open(`${site}/app`, { snapshot: false });
      await ds1.type('label="Email"', 'durable-js@example.com', { snapshot: false });
      const dcp = await ds1.checkpoint({ label: 'js-durable-cp', durable: true });
      durCpId = dcp.checkpointId;
      check('checkpoint({ durable: true }) persists durable checkpoint', [dcp.durable, durCpId.startsWith('dcp_')], [true, true]);
      const post1 = await ds1.fetch('POST', `${site}/api/mutate`, {
        json: { durable: 'js' },
        idempotencyKey: 'js-dur-idem-1',
      });
      check('initial durable idempotent POST executes once', [post1.status, serverPosts - postsBeforeDur], [200, 1]);
    } finally {
      await dur1.close();
    }

    const dur2 = createMarrow({
      spawn: true,
      vault: durVault,
      masterKey: durKey,
      marrowdBin: DAEMON_BIN,
      marrowBin: CLI_BIN,
      threads: 2,
      maxWorkers: 8,
      settleMs: 150,
    });
    try {
      const ds2 = dur2.session('p1');
      const cpsAfter = await ds2.checkpoints();
      const foundDur = (cpsAfter.checkpoints || []).find(c => c.checkpoint_id === durCpId);
      const restDur = await dur2.call('checkpoint.restore', { profile: 'p1', checkpoint_id: durCpId });
      const restoredEmail = (await ds2.eval("document.getElementById('emailIn').value")).value;
      check('durable checkpoint survives daemon restart & restores form state', [
        Boolean(foundDur && foundDur.durable === true),
        restDur.restored,
        restDur.durable,
        restoredEmail,
      ], [true, true, true, 'durable-js@example.com']);

      const postRetry = await ds2.fetch('POST', `${site}/api/mutate`, {
        json: { durable: 'js' },
        idempotencyKey: 'js-dur-idem-1',
      });
      let durConflict = null;
      try {
        await ds2.fetch('POST', `${site}/api/mutate`, {
          json: { durable: 'DIFFERENT' },
          idempotencyKey: 'js-dur-idem-1',
        });
      } catch (err) {
        durConflict = err;
      }
      check('durable idempotency survives daemon restart (deduplicated:true, 0 dup POSTs, -32009 on mismatch)', [
        postRetry.deduplicated,
        serverPosts - postsBeforeDur,
        durConflict instanceof MarrowError,
        durConflict?.code,
      ], [true, 1, true, ERROR_CODES.IDEMPOTENCY_CONFLICT]);
      await dur2.deleteCheckpoint(durCpId);
    } finally {
      await dur2.close();
    }

    check('all tests ran over 1 single persistent Unix socket', marrow.socketConnectCount, 1);
  } finally {
    await marrow.close();
    for (const s of openHangs) {
      try { s.destroy(); } catch {}
    }
    server.close();
    try { liveDaemon.kill('SIGTERM'); } catch {}
    await liveDone;
    check('external marrowd stopped cleanly', isPidAlive(liveDaemon.pid), false);
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  console.log(`\n@marrow/sdk gate summary: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error('UNCAUGHT ERROR in sdk.test.mjs:', err);
  process.exit(1);
});
