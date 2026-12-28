// Gate 4: measures a real marrowd from outside, through /proc. usage: scale.js DIR REACT_DIR
// Env: LIMIT_MB (500), ROUNDS (2), PROFILES (10000), TABS (50), FETCHES (500), CYCLES (1000)
const { spawn, spawnSync, fork } = require('child_process'), net = require('net'), fs = require('fs'), [dir, react] = process.argv.slice(2), root = __dirname + '/../..';
const E = (k, d) => +(process.env[k] || d), LIMIT = E('LIMIT_MB', 500), ROUNDS = E('ROUNDS', 2), PROFILES = E('PROFILES', 10000), TABS = E('TABS', 50), FETCHES = E('FETCHES', 500), CYCLES = E('CYCLES', 1000);
const sock = dir + '/m.sock', vault = dir + '/v.db', env = { ...process.env, MARROW_MASTER_KEY: 'scale-bench-master-key', MARROW_CA_FILE: dir + '/cert.pem' };
const sleep = ms => new Promise(r => setTimeout(r, ms)), errors = []; const wrong = m => { errors.push(m); };
class Rpc { constructor() { this.s = net.connect(sock); this.b = []; this.n = 0; this.w = new Map(); this.s.on('data', d => { this.b.push(d); if (!d.includes(10)) return; const t = Buffer.concat(this.b).toString().split('\n'); this.b = [Buffer.from(t.pop())]; for (const l of t) { const m = JSON.parse(l), f = this.w.get(m.id); this.w.delete(m.id); if (f) f(m); else wrong('unexpected reply ' + l.slice(0, 80)); } }); const dead = () => { for (const f of this.w.values()) f({ error: { message: 'connection lost' } }); this.w.clear(); }; this.s.on('error', dead); this.s.on('close', dead); }
  call(method, params = {}) { const id = ++this.n; return new Promise(r => { this.w.set(id, r); this.s.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); }); } end() { this.s.end(); } }
const status = pid => { const t = fs.readFileSync(`/proc/${pid}/status`, 'utf8'), g = k => +t.match(new RegExp(k + ':\\s+(\\d+)'))[1] / 1024; return { rss: g('VmRSS'), peak: g('VmHWM'), threads: +t.match(/Threads:\s+(\d+)/)[1] }; };
const find = (n, name) => { if (!n || typeof n !== 'object') return; if (n.name === name && n.ref) return n.ref; for (const v of Object.values(n)) { const r = find(v, name); if (r) return r; } };
const pct = (a, p) => a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p / 100))].toFixed(1) : 0;
(async () => {
  const t0 = Date.now(), seeded = spawnSync(root + '/build/seed', [vault, String(PROFILES)], { env, encoding: 'utf8' }); if (seeded.status) throw new Error('seed: ' + seeded.stderr); const seedMs = Date.now() - t0;
  const site = fork(__dirname + '/scale_site.js', [dir, react]), ask = m => new Promise(r => { site.once('message', r); site.send(m); }), port = (await new Promise(r => site.once('message', r))).port, base = `https://localhost:${port}`;
  const d = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--settle-ms', '200'], { env, stdio: ['ignore', 'inherit', 'inherit'] }); let exit = null; d.on('exit', (c, s) => { exit = s || c; });
  while (!fs.existsSync(sock)) await sleep(20); await sleep(100);
  const idle = status(d.pid).rss, main = new Rpc(), stats = async () => (await main.call('stats')).result; let top = 0; const timer = setInterval(() => { try { top = Math.max(top, status(d.pid).rss); } catch {} }, 25);
  const counts = Array(TABS + 1).fill(0), rounds = [], act = [], cyc = [], tier1 = [], before = await stats(); let reloads = 0;
  await ask({ stage: { tabs: TABS, fetches: FETCHES } });
  for (let round = 1; round <= ROUNDS; round++) {
    const from = Date.now(); let stop = false;
    // An agent per tab: opens the React app, then keeps clicking and checks its own count.
    const agents = Array.from({ length: TABS }, async (_, k) => { const p = 'p' + (k + 1), c = new Rpc(); let r = await c.call('open', { profile: p, url: base + '/app' }); if (r.error) return wrong(`${p} open: ${r.error.message}`); opened++; if (opened === TABS) await ask({ stage: { tabs: 1, fetches: FETCHES } });
      let snap = r.result; for (let i = 0; i < 4 || !stop; i++) { const b = find(snap, 'Add one'); if (!b) { wrong(`${p} has no button: ${JSON.stringify(snap).slice(0, 120)}`); break; } const a = performance.now(); r = await c.call('act', { profile: p, action: 'click', ref: b }); act.push(performance.now() - a);
        if (r.error) { if (!/swapped out/.test(r.error.message)) { wrong(`${p} click: ${r.error.message}`); break; } reloads++; snap = (await c.call('snapshot', { profile: p })).result; i--; continue; }
        snap = r.result; counts[k]++; if (snap.title !== 'n=' + counts[k]) { wrong(`${p} shows ${snap.title}, expected n=${counts[k]}`); break; } await sleep(20); } c.end(); });
    let opened = 0;
    const fetches = Promise.all([0, 1, 2, 3].map(async q => { const c = new Rpc(); await Promise.all(Array.from({ length: FETCHES / 4 }, async (_, j) => { const i = q * FETCHES / 4 + j, a = performance.now(), r = await c.call('fetch', { profile: 'p' + (3000 + i), method: 'GET', url: `${base}/slow?i=${i}` }); tier1.push(performance.now() - a); if (r.error) wrong('tier 1: ' + r.error.message); else { const b = JSON.parse(r.result.body); if (b.echo !== String(i) || !b.h2) wrong(`tier 1 mixed up: ${r.result.body}`); } })); c.end(); }));
    // Mount and evict churn over fresh profiles, 14 at a time beside the 50 tabs.
    let next = 0; const churn = Promise.all(Array.from({ length: 14 }, async () => { const c = new Rpc(); for (;;) { const i = next++; if (i >= CYCLES) break; const a = performance.now(), r = await c.call('open', { profile: 'p' + (5000 + i), url: base + '/light', snapshot: false }); cyc.push(performance.now() - a); if (r.error) wrong('cycle: ' + r.error.message); } c.end(); }));
    await Promise.all([fetches, churn]); stop = true; await Promise.all(agents); await ask({ stage: { tabs: TABS, fetches: FETCHES } }); await sleep(300);
    const s = await stats(), full = status(d.pid).rss, seconds = +((Date.now() - from) / 1000).toFixed(1);
    // Then unmount everything. Whatever is still in use now is either fixed cost or a leak.
    await Promise.all([...Array.from({ length: TABS }, (_, i) => i + 1), ...Array.from({ length: CYCLES }, (_, i) => 5000 + i)].map(p => main.call('evict', { profile: p }))); await sleep(200);
    const e = await stats(); rounds.push({ round, seconds, rss_loaded_mb: +full.toFixed(1), live_workers: s?.live_workers, mounts: s?.mounts, evictions: s?.evictions, empty_live_workers: e?.live_workers, empty_rss_mb: +status(d.pid).rss.toFixed(1), empty_heap_kb: Math.round(e?.heap_bytes / 1024) }); if (exit !== null) break;
  }
  // Persistence: what the churned profiles saved is what the vault gives back.
  for (const i of [0, 499, 999].filter(i => i < CYCLES)) { const r = await main.call('eval', { profile: 'p' + (5000 + i), expression: '+localStorage.visits' }); if (!(r.result?.value >= ROUNDS)) wrong(`p${5000 + i} visits: ${JSON.stringify(r)}`); }
  const s = await stats(), most = (await ask({})).most, end = status(d.pid); clearInterval(timer); main.end(); d.kill('SIGTERM'); for (let i = 0; i < 200 && exit === null; i++) await sleep(50); site.kill();
  // What each further round left behind with every profile unmounted.
  const leaked = rounds.at(-1).empty_heap_kb - rounds[0].empty_heap_kb, checks = {
    profiles_seeded: s.vaulted_profiles >= PROFILES, tabs_concurrent: most.tabs >= TABS, tier1_concurrent: most.fetch >= FETCHES, cycles_done: s.mounts - before.mounts >= CYCLES * ROUNDS && s.evictions >= CYCLES * ROUNDS - 64, rss_under_limit: end.peak < LIMIT, no_leak: ROUNDS > 1 && rounds.at(-1).empty_live_workers === 0 && leaked < 256, no_crash: exit === 0, no_errors: errors.length === 0 };
  const report = { pass: Object.values(checks).every(Boolean), checks, limit_mb: LIMIT, peak_rss_mb: +end.peak.toFixed(1), sampled_peak_rss_mb: +top.toFixed(1), idle_rss_mb: +idle.toFixed(1), leaked_kb: leaked, threads: end.threads, profiles: s.vaulted_profiles, vault_mb: +(fs.statSync(vault).size / 1048576).toFixed(1), seed_ms: seedMs, most_concurrent_tabs: most.tabs, most_concurrent_tier1: most.fetch, tab_clicks: counts.reduce((a, b) => a + b), tabs_reloaded_after_swap: reloads, ms: { click_p50: pct(act, 50), click_p95: pct(act, 95), cycle_p50: pct(cyc, 50), cycle_p95: pct(cyc, 95), tier1_p95: pct(tier1, 95) }, swap_us: s.swap_us, rounds, exit, error_count: errors.length, errors: errors.slice(0, 8) };
  fs.writeFileSync(root + '/build/scale_report.json', JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 1)); process.exit(report.pass ? 0 : 1);
})().catch(e => { console.error('FAIL stopped early:', e); process.exit(1); });
