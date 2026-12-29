#!/usr/bin/env node
// Stage 2 / Pillar 1 End-to-End Gate:
// 1. Freeze 1 logged-in session -> fork 20 concurrent CoW workers in < 20ms total (< 1ms/fork),
//    verify AES-256-GCM 0600 persistence, cookie/storage write isolation, and ReadOnly verb + origin_scope enforcement.
// 2. 20 workers hitting shared public JS/CSS bundle -> asset cache hits >= 80%, Unit bytecode cache hits >= 80%,
//    0 private/Set-Cookie/authenticated-non-public cache leaks.
// 3. Per-origin adaptive rate-limiter honors loopback 429 Retry-After backoff cleanly.
// 4. Clean session.release teardown via CLI.
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: cowcache.js WORKDIR');
  process.exit(2);
}

const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logPath = path.join(dir, 'marrowd.log');
const env = { ...process.env, MARROW_MASTER_KEY: 'cowcache-gate-master-key-01234567' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
const monoMs = () => Number(process.hrtime.bigint() / 1_000_000n);
const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); };

class Rpc {
  constructor(sockPath) {
    this.s = net.connect(sockPath);
    this.buf = '';
    this.seq = 0;
    this.wait = new Map();
    this.s.on('data', d => {
      this.buf += d.toString('utf8');
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        const fn = this.wait.get(m.id);
        this.wait.delete(m.id);
        if (fn) fn(m);
      }
    });
    const dead = () => {
      for (const fn of this.wait.values()) fn({ error: { code: -1, message: 'connection closed' } });
      this.wait.clear();
    };
    this.s.on('error', dead);
    this.s.on('close', dead);
  }
  call(method, params = {}) {
    const id = ++this.seq;
    return new Promise(resolve => {
      this.wait.set(id, resolve);
      this.s.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  close() { this.s.end(); }
}

const cli = args => {
  const r = spawnSync(marrowBin, ['--socket', sock, ...args], { env, encoding: 'utf8', timeout: 15000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
};

// Build a substantial realistic JS bundle (~18 KB) so Unit compilation savings & isolation are real.
const makeBundleJs = () => {
  const helpers = [];
  for (let i = 0; i < 120; i++) {
    helpers.push(`function helper_${i}(x) { const a = x + ${i}; return (a * 3) ^ ${(i * 7) & 255}; }`);
  }
  return `
    (function() {
      ${helpers.join('\n')}
      let counter = 0;
      class Widget {
        constructor(name) { this.name = name; }
        compute(n) {
          let s = 0;
          for (let i = 0; i < 10; i++) s += helper_0(n + i) + helper_119(i);
          counter += 1;
          return this.name + ':' + s + ':' + counter;
        }
      }
      globalThis.__bundleWidget = new Widget(localStorage.getItem('user') || 'anon');
      globalThis.__bundleOut = globalThis.__bundleWidget.compute(7);
      globalThis.__bundleLoaded = true;
    })();
  `;
};

const BUNDLE_JS = makeBundleJs();
const THEME_CSS = '/* shared public theme */\nbody { margin: 0; font-family: sans-serif; color: #111; }\n';

(async () => {
  const hits = {
    bundleJs: 0,
    themeCss: 0,
    privateJs: 0,
    authNoPublicJs: 0,
    postMutate: 0,
    ratelimit: 0,
  };
  const rlTimes = [];
  let rlFirstAt = 0;
  let rlViolations = 0;
  let privSeq = 0;

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const cookie = req.headers.cookie || '';

    if (u.pathname === '/login') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': [
          'auth_sid=MASTER_SECRET_TOKEN_9876; Path=/; HttpOnly',
          'theme=dark; Path=/',
        ],
      });
      res.end(`<!doctype html><title>LoggedIn</title><script>
        localStorage.setItem('user', 'alice');
        localStorage.setItem('tier', 'pro');
        sessionStorage.setItem('csrf', 'seed_csrf_1');
        document.title = 'logged_in';
      </script><h1>Welcome Alice</h1>`);
      return;
    }

    if (u.pathname === '/whoami') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ cookie, method: req.method }));
      return;
    }

    if (u.pathname === '/mutate') {
      if (req.method === 'POST') hits.postMutate += 1;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ mutated: true, method: req.method }));
      return;
    }

    if (u.pathname === '/public/bundle.js') {
      hits.bundleJs += 1;
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=3600, immutable',
        'ETag': '"bundle-v1-immutable"',
      });
      res.end(BUNDLE_JS);
      return;
    }

    if (u.pathname === '/public/theme.css') {
      hits.themeCss += 1;
      res.writeHead(200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'public, max-age=3600, immutable',
        'ETag': '"theme-v1-immutable"',
      });
      res.end(THEME_CSS);
      return;
    }

    if (u.pathname === '/private/secret.js') {
      hits.privateJs += 1;
      privSeq += 1;
      const n = privSeq;
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'private, max-age=3600',
        'Set-Cookie': `priv_tok=PRIV_${n}; Path=/`,
      });
      res.end(`globalThis.__privSeq = ${n};`);
      return;
    }

    if (u.pathname === '/auth-no-public.js') {
      hits.authNoPublicJs += 1;
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'max-age=3600',
      });
      res.end(`/* cookie-bearing non-public script #${hits.authNoPublicJs} */`);
      return;
    }

    if (u.pathname === '/app') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>SwarmApp</title>
        <script src="/public/bundle.js"></script>
        <script>
          fetch('/public/theme.css').then(r => r.text()).then(t => {
            globalThis.__cssLen = t.length;
            document.title = 'ready:' + globalThis.__bundleOut + ':' + globalThis.__cssLen;
          });
        </script>
        <div id="app">ok</div>`);
      return;
    }

    if (u.pathname === '/ratelimit') {
      const now = monoMs();
      hits.ratelimit += 1;
      rlTimes.push(now);
      if (hits.ratelimit === 1) {
        rlFirstAt = now;
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Retry-After': '1',
        });
        res.end(JSON.stringify({ error: 'too_many_requests' }));
        return;
      }
      const gap = now - rlFirstAt;
      if (gap < 950) {
        rlViolations += 1;
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
        res.end(JSON.stringify({ error: 'backoff_violated', gap_ms: gap }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, gap_ms: gap, hit: hits.ratelimit }));
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;

  const logFd = fs.openSync(logPath, 'w');
  const d = spawn(daemonBin, ['--socket', sock, '--vault', vault, '--settle-ms', '150'], {
    env,
    stdio: ['ignore', logFd, logFd],
  });
  let daemonExit = null;
  d.on('exit', (c, s) => { daemonExit = s || c; });
  while (!fs.existsSync(sock)) {
    if (daemonExit !== null) throw new Error(`marrowd exited early: ${daemonExit}`);
    await sleep(15);
  }
  await sleep(60);

  const rpc = new Rpc(sock);

  try {
    // 1. Seed 1 vaulted profile and log it in.
    const cr = await rpc.call('profile.create', { count: 1 });
    check(!cr.error, `profile.create failed: ${JSON.stringify(cr.error)}`);

    const loginRes = await rpc.call('open', { profile: 'p1', url: `${base}/login`, snapshot: false });
    check(!loginRes.error, `p1 login failed: ${JSON.stringify(loginRes.error)}`);

    // 2. Freeze p1 into an immutable SessionSeed + AES-256-GCM 0600 persisted file via CLI!
    const seedFile = path.join(dir, 'auth.marrowseed');
    const freezeCli = cli(['session', 'freeze', 'p1', '--label', 'gate-seed', '--out', seedFile]);
    check(freezeCli.status === 0, `CLI session freeze failed: ${freezeCli.stderr}`);
    const freezeObj = JSON.parse(freezeCli.stdout || '{}');
    const seedId = freezeObj.seed_id;
    check(Boolean(seedId), `missing seed_id: ${freezeCli.stdout}`);
    check(freezeObj.cookies === 2, `expected 2 cookies in frozen seed, got ${freezeObj.cookies}`);
    check(freezeObj.local_storage === 2, `expected 2 localStorage items, got ${freezeObj.local_storage}`);
    check(freezeObj.session_storage === 1, `expected 1 sessionStorage item, got ${freezeObj.session_storage}`);

    // Verify encrypted-at-rest mode 0600 and zero plaintext leakage!
    const stFile = fs.statSync(seedFile);
    const modeOct = stFile.mode & 0o777;
    check(modeOct === 0o600, `seed file mode expected 0600, got 0${modeOct.toString(8)}`);
    const rawDisk = fs.readFileSync(seedFile, 'latin1');
    check(!rawDisk.includes('MASTER_SECRET_TOKEN_9876'), 'plaintext cookie leaked into persisted seed file!');
    check(!rawDisk.includes('seed_csrf_1'), 'plaintext sessionStorage leaked into persisted seed file!');

    // 3. Fork 20 concurrent ReadOnly workers in < 20ms total (< 1ms/fork)!
    const tFork0 = process.hrtime.bigint();
    const forkRes = await rpc.call('session.fork', {
      seed_id: seedId,
      count: 20,
      verb_scope: 'readonly',
      origin_scope: [base],
    });
    const forkWallMs = Number(process.hrtime.bigint() - tFork0) / 1e6;
    check(!forkRes.error, `session.fork failed: ${JSON.stringify(forkRes.error)}`);
    const workers = forkRes.result?.workers || [];
    const forkUs = forkRes.result?.fork_us ?? 999999;
    check(workers.length === 20, `expected 20 forked workers, got ${workers.length}`);
    check(forkWallMs < 20, `20-worker fork wall time ${forkWallMs.toFixed(2)}ms exceeded 20ms (<1ms/fork)`);

    // 4. Verify ReadOnly verb enforcement (rejects POST) + origin_scope enforcement!
    const postTier1 = await rpc.call('fetch', { profile: workers[0], method: 'POST', url: `${base}/mutate`, body: 'x=1' });
    check(Boolean(postTier1.error), 'ReadOnly CoW worker allowed Tier-1 POST!');
    check(postTier1.error?.code === -32015, `expected -32015 on ReadOnly POST, got ${JSON.stringify(postTier1.error)}`);

    const wrongOrigin = await rpc.call('fetch', {
      profile: workers[0],
      method: 'GET',
      url: `http://localhost:${port}/whoami`,
    });
    check(Boolean(wrongOrigin.error), 'origin_scope allowed cross-origin GET to localhost!');

    // Verify all 20 workers inherit the master auth cookie via Tier-1 fetch before any Tier-2 mount.
    const who0 = await rpc.call('fetch', { profile: workers[0], method: 'GET', url: `${base}/whoami` });
    check(!who0.error, `worker 0 whoami failed: ${JSON.stringify(who0.error)}`);
    const who0Body = JSON.parse(who0.result?.body || '{}');
    check((who0Body.cookie || '').includes('auth_sid=MASTER_SECRET_TOKEN_9876'), `worker 0 missing auth_sid cookie: ${who0Body.cookie}`);

    // 5. Phase 2a: 20 workers load /app (shared public JS/CSS bundle + shared Unit bytecode).
    // Warm with worker 0 first, then fire workers 1..19 concurrently!
    const open0 = await rpc.call('open', { profile: workers[0], url: `${base}/app`, snapshot: false });
    check(!open0.error, `worker 0 open /app failed: ${JSON.stringify(open0.error)}`);

    const openRest = await Promise.all(
      workers.slice(1).map(w => rpc.call('open', { profile: w, url: `${base}/app`, snapshot: false }))
    );
    for (let i = 0; i < openRest.length; i++) {
      check(!openRest[i].error, `worker ${i + 1} open /app failed: ${JSON.stringify(openRest[i].error)}`);
    }

    // Snapshot shared-bundle hit rates immediately after the 20-worker /app wave (before unique probe scripts).
    const stShared = (await rpc.call('stats')).result;
    const ucShared = stShared.unit_cache || {};
    const unitTotal = (ucShared.hits || 0) + (ucShared.misses || 0);
    const unitHitRate = unitTotal > 0 ? (ucShared.hits || 0) / unitTotal : 0;
    const publicTotal = 40; // 20 workers * (/public/bundle.js + /public/theme.css)
    const publicServerHits = hits.bundleJs + hits.themeCss;
    const publicAssetHitRate = (publicTotal - publicServerHits) / publicTotal;

    check(publicAssetHitRate >= 0.80, `public asset cache hit rate ${(publicAssetHitRate * 100).toFixed(1)}% < 80% (server hits: bundleJs=${hits.bundleJs}, themeCss=${hits.themeCss})`);
    check(unitHitRate >= 0.80, `Unit bytecode cache hit rate ${(unitHitRate * 100).toFixed(1)}% < 80% (hits=${ucShared.hits}, misses=${ucShared.misses})`);

    // Phase 2b: Verify private/Set-Cookie JS AND cookie-bearing non-public JS are NEVER cached across 20 workers!
    const privRes = await Promise.all(
      workers.map(w => rpc.call('fetch', { profile: w, method: 'GET', url: `${base}/private/secret.js`, body: true }))
    );
    const seenPrivBodies = new Set();
    for (let i = 0; i < privRes.length; i++) {
      check(!privRes[i].error, `worker ${i} private/secret.js failed: ${JSON.stringify(privRes[i].error)}`);
      seenPrivBodies.add(privRes[i].result?.body || '');
    }
    check(seenPrivBodies.size === 20, `private/Set-Cookie JS returned only ${seenPrivBodies.size} distinct bodies across 20 workers (expected 20 -> 0 leaks!)`);

    const authRes = await Promise.all(
      workers.map(w => rpc.call('fetch', { profile: w, method: 'GET', url: `${base}/auth-no-public.js`, body: true }))
    );
    const seenAuthBodies = new Set();
    for (let i = 0; i < authRes.length; i++) {
      check(!authRes[i].error, `worker ${i} auth-no-public.js failed: ${JSON.stringify(authRes[i].error)}`);
      seenAuthBodies.add(authRes[i].result?.body || '');
    }
    check(seenAuthBodies.size === 20, `cookie-bearing non-public JS returned only ${seenAuthBodies.size} distinct bodies across 20 workers (expected 20 -> 0 leaks!)`);

    // Verify in-page POST via JS fetch() on ReadOnly CoW worker is ALSO blocked (0 POSTs hit origin!).
    const inpagePost = await rpc.call('eval', {
      profile: workers[0],
      expression: `(async () => { try { await fetch('/mutate', { method: 'POST', body: 'bad' }); return 'ALLOWED'; } catch (e) { return 'BLOCKED:' + String(e); } })()`,
    });
    check(!inpagePost.error && String(inpagePost.result?.value || '').startsWith('BLOCKED:'),
      `in-page POST was not blocked on ReadOnly worker: ${JSON.stringify(inpagePost)}`);
    check(hits.postMutate === 0, `server received ${hits.postMutate} POST requests from ReadOnly workers (expected 0)`);

    // 6. Verify strict cookie, localStorage, sessionStorage, and prototype/JS heap isolation across workers!
    const poison0 = await rpc.call('eval', {
      profile: workers[0],
      expression: `(() => {
        document.cookie = 'theme=poison_w0; Path=/';
        localStorage.setItem('user', 'poison_alice_w0');
        localStorage.setItem('w0_secret', 'only_w0');
        sessionStorage.setItem('csrf', 'poison_csrf_w0');
        Object.prototype.__cowPolluted = 'POISON_PROTO';
        return document.cookie + '|' + localStorage.getItem('user') + '|' + sessionStorage.getItem('csrf');
      })()`,
    });
    check(!poison0.error, `worker 0 mutation eval failed: ${JSON.stringify(poison0.error)}`);

    const write1 = await rpc.call('eval', {
      profile: workers[1],
      expression: `(() => {
        localStorage.setItem('user', 'worker1_custom');
        return JSON.stringify({
          cookie: document.cookie,
          user: localStorage.getItem('user'),
          w0_secret: localStorage.getItem('w0_secret'),
          csrf: sessionStorage.getItem('csrf'),
          proto: typeof ({}).__cowPolluted,
          bundleOut: globalThis.__bundleOut
        });
      })()`,
    });
    const w1 = JSON.parse(write1.result?.value || '{}');
    check(!(w1.cookie || '').includes('poison_w0'), `worker 0 cookie leaked to worker 1: ${w1.cookie}`);
    check((w1.cookie || '').includes('theme=dark'), `worker 1 lost seed theme cookie: ${w1.cookie}`);
    check(w1.user === 'worker1_custom', `worker 1 localStorage write failed: ${w1.user}`);
    check(w1.w0_secret === null, `worker 0 localStorage leaked to worker 1: ${w1.w0_secret}`);
    check(w1.csrf === 'seed_csrf_1', `worker 0 sessionStorage leaked to worker 1: ${w1.csrf}`);
    check(w1.proto === 'undefined', `worker 0 Object.prototype mutation leaked through UnitCache to worker 1!`);

    const read2 = await rpc.call('eval', {
      profile: workers[2],
      expression: `JSON.stringify({
        cookie: document.cookie,
        user: localStorage.getItem('user'),
        csrf: sessionStorage.getItem('csrf'),
        proto: typeof ({}).__cowPolluted,
        bundleOut: globalThis.__bundleOut
      })`,
    });
    const w2 = JSON.parse(read2.result?.value || '{}');
    check(w2.user === 'alice', `worker 2 localStorage mutated: ${w2.user}`);
    check(w2.csrf === 'seed_csrf_1', `worker 2 sessionStorage mutated: ${w2.csrf}`);
    check(w2.proto === 'undefined', `worker 2 prototype polluted!`);
    check(w2.bundleOut === w1.bundleOut && Boolean(w2.bundleOut), `cached bundle produced non-deterministic output: w1=${w1.bundleOut}, w2=${w2.bundleOut}`);

    // Verify original profile p1 is also completely untouched!
    const p1Check = await rpc.call('eval', {
      profile: 'p1',
      expression: `JSON.stringify({ cookie: document.cookie, user: localStorage.getItem('user'), csrf: sessionStorage.getItem('csrf') })`,
    });
    const p1State = JSON.parse(p1Check.result?.value || '{}');
    check(p1State.user === 'alice', `p1 localStorage polluted: ${p1State.user}`);
    check(p1State.csrf === 'seed_csrf_1', `p1 sessionStorage polluted: ${p1State.csrf}`);
    check(!(p1State.cookie || '').includes('poison_w0'), `p1 cookie polluted: ${p1State.cookie}`);

    // Verify asset cache isolation & bounds!
    const stMid = (await rpc.call('stats')).result;
    const ac = stMid.asset_cache || {};
    const uc = ucShared;

    check(hits.privateJs === 20, `private/Set-Cookie JS hit server ${hits.privateJs}/20 times (MUST be 20 -> 0 leaks!)`);
    check(hits.authNoPublicJs === 20, `Cookie-bearing non-public JS hit server ${hits.authNoPublicJs}/20 times (MUST be 20 -> 0 leaks!)`);
    check((ac.bypassed_private || 0) >= 40, `expected >= 40 private/auth cache bypasses, got ${ac.bypassed_private}`);
    check((ac.bytes || 0) <= 16 * 1024 * 1024, `asset cache exceeded 16 MiB: ${ac.bytes}`);
    check((uc.bytes || 0) <= 16 * 1024 * 1024, `unit cache exceeded 16 MiB: ${uc.bytes}`);

    // 7. Phase 3: Loopback 429 Retry-After Adaptive Rate-Limiter Backoff!
    const rl1 = await rpc.call('fetch', { profile: workers[3], method: 'GET', url: `${base}/ratelimit` });
    check(!rl1.error && rl1.result?.status === 429, `expected first /ratelimit to return 429, got ${JSON.stringify(rl1)}`);

    // Immediately dispatch follow-up requests from sibling workers; OriginScheduler must hold them >= 1000ms!
    const [rl2, rl3] = await Promise.all([
      rpc.call('fetch', { profile: workers[4], method: 'GET', url: `${base}/ratelimit` }),
      rpc.call('fetch', { profile: workers[5], method: 'GET', url: `${base}/ratelimit` }),
    ]);
    const rlWaitMs = rlTimes.length >= 2 ? (rlTimes[1] - rlFirstAt) : 0;
    check(!rl2.error && rl2.result?.status === 200, `expected second /ratelimit to succeed after backoff, got ${JSON.stringify(rl2)}`);
    check(!rl3.error && rl3.result?.status === 200, `expected third /ratelimit to succeed after backoff, got ${JSON.stringify(rl3)}`);
    check(rlViolations === 0, `rate-limiter violated 429 Retry-After window ${rlViolations} time(s)`);
    check(rlWaitMs >= 980, `expected >= 980ms origin-observed backoff after Retry-After: 1, observed ${rlWaitMs}ms`);

    const stAfterRl = (await rpc.call('stats')).result;
    const rlStats = stAfterRl.rate_limiter || {};
    check((rlStats.observed_429 || 0) >= 1, `expected observed_429 >= 1, got ${rlStats.observed_429}`);
    check((rlStats.throttled_429 || 0) >= 1, `expected throttled_429 >= 1, got ${rlStats.throttled_429}`);
    check((rlStats.total_backoff_ms || 0) >= 1000, `expected total_backoff_ms >= 1000, got ${rlStats.total_backoff_ms}`);

    // 8. Phase 4: Release entire seed + all 20 CoW workers cleanly via CLI!
    const relCli = cli(['session', 'release', '--seed', seedId]);
    check(relCli.status === 0, `CLI session release failed: ${relCli.stderr}`);
    const relObj = JSON.parse(relCli.stdout || '{}');
    check(relObj.workers_released === 20, `expected 20 workers released, got ${relObj.workers_released}`);
    await sleep(100);
    const stEnd = (await rpc.call('stats')).result;
    check(stEnd.cow_seeds === 0 && stEnd.cow_workers === 0, `expected 0 seeds/workers after release, got seeds=${stEnd.cow_seeds} workers=${stEnd.cow_workers}`);

    const report = {
      pass: failures.length === 0,
      cow_fork_20_wall_ms: +forkWallMs.toFixed(2),
      cow_fork_20_daemon_us: forkUs,
      cow_fork_per_worker_us: +(forkUs / 20).toFixed(2),
      seed_file_mode: `0${modeOct.toString(8)}`,
      public_asset_hit_rate_pct: +(publicAssetHitRate * 100).toFixed(1),
      public_server_hits: { bundleJs: hits.bundleJs, themeCss: hits.themeCss },
      private_server_hits: { privateJs: hits.privateJs, authNoPublicJs: hits.authNoPublicJs },
      unit_cache_hit_rate_pct: +(unitHitRate * 100).toFixed(1),
      asset_cache: ac,
      unit_cache: uc,
      rate_limiter: rlStats,
      ratelimit_backoff_observed_ms: rlWaitMs,
      ratelimit_violations: rlViolations,
      readonly_posts_leaked: hits.postMutate,
      failures,
    };
    fs.writeFileSync(path.join(root, 'build/cowcache_report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.pass ? 0 : 1);
  } finally {
    rpc.close();
    d.kill('SIGTERM');
    for (let i = 0; i < 100 && daemonExit === null; i++) await sleep(30);
    srv.close();
    fs.closeSync(logFd);
  }
})().catch(e => {
  console.error('FAIL:', e);
  process.exit(1);
});
