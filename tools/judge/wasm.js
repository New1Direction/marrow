// End-to-end WebAssembly Runtime Gate against real marrowd & marrow over HTTP.
// usage: wasm.js SITE_URL WORKDIR
const { spawn, spawnSync } = require('child_process'), fs = require('fs');
const [site, dir] = process.argv.slice(2), root = __dirname + '/../..';
const KEY = 'wasm-gate-master-key';
let ok = 0, bad = 0;

const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else { bad++; console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cliAt = (sock, ...a) => {
  const r = spawnSync(root + '/build/marrow', ['--socket', sock, ...a], { encoding: 'utf8', timeout: 25000 });
  return {
    code: r.status,
    out: r.stdout.trim(),
    err: r.stderr.trim(),
    json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })(),
  };
};
const rssKb = (pid) => {
  try {
    const s = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /^VmRSS:\s+(\d+)/m.exec(s);
    return m ? Number(m[1]) : 0;
  } catch { return 0; }
};

async function startDaemon(name, extraArgs = [], extraEnv = {}) {
  const sock = `${dir}/${name}.sock`, vault = `${dir}/${name}.db`, log = `${dir}/${name}.log`;
  const fd = fs.openSync(log, 'a', 0o600);
  const proc = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--settle-ms', '400', ...extraArgs], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY, ...extraEnv },
  });
  const done = new Promise(r => proc.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);
  return { proc, sock, done, log };
}

(async () => {
  // ---- Part 1: Full WebAssembly runtime verification ----
  const d1 = await startDaemon('marrowd');
  const cli = (...a) => cliAt(d1.sock, ...a);

  check('create 3 profiles', cli('profile', 'create', '--count', '3').code, 0);

  // Measure idle RSS before any page touches WebAssembly
  check('open /simple on p2 (idle)', cli('open', 'p2', site + '/simple').code, 0);
  const idleRss = rssKb(d1.proc.pid);

  // Full /app Wasm compatibility & interop suite
  const appOpen = cli('open', 'p1', site + '/app');
  check('open /app ok', appOpen.code, 0);
  const cons = cli('console', 'p1').json;
  check('zero console errors on /app', cons?.lines?.length ?? -1, 0);

  const repRaw = cli('act', 'p1', 'eval', "document.getElementById('report').textContent").json;
  let rep = null;
  try { rep = JSON.parse(repRaw.value); } catch { rep = { parse_err: repRaw }; }

  check('multi-value divmod', rep.divmod, [4, 5]);
  check('i64 BigInt arithmetic', rep.i64, '7000000000001');
  check('saturating trunc f64->i32', rep.sat, [2147483647, -2147483648, 0]);
  check('recursive fib(16)', rep.fib16, 987);
  check('iterative factorial(10)', rep.fact10, 3628800);
  check('br_table switch', rep.sw, [11, 22, 33]);
  check('i32.extend8_s', rep.ext8, -1);
  check('i64.extend16_s', rep.ext16_64, '-1');
  check('f32 hypot(3,4)', rep.hyp, 5);
  check('Module.customSections', rep.custom, 'marrow-wasm-v1');
  check('instantiateStreaming MIME reject', rep.badMime, 'TypeError');
  check('validate invalid binary -> false', rep.validateInvalid, false);
  check('compile invalid binary -> CompileError', rep.compileInvalid, 'CompileError:true');
  check('div-by-zero -> RuntimeError', rep.div0, 'RuntimeError:true');
  check('i32 signed div overflow -> RuntimeError', rep.ovf, 'RuntimeError');
  check('call stack depth cap -> RangeError', rep.stack, 'RangeError');
  check('start section passive memory.init', rep.bootTag, 'BOOT');
  check('start section mutated Global', rep.afterStartCounter, 11);
  check('shared linear memory uppercase', rep.memAfter, 'AGENT WASM OK');
  check('JS import callback mutated DOM', rep.domAfter, 'WASM_DOM:AGENT WASM OK:c=12');
  check('Table call_indirect', rep.indirect, [42, 21]);
  check('Table.grow / set / get / call_indirect', rep.tblGrow, [2, 4, 27, 15]);
  check('uninitialized table element trap', rep.uninitTbl, 'RuntimeError');
  check('bulk memory.fill + memory.copy', rep.bulk, 1111638594);
  check('memory.grow detaches old buffer & preserves bytes', rep.grow, [1, 0, 0, 131072, 'AGENT WASM OK']);
  check('OOB load trap -> RuntimeError', rep.oob, 'RuntimeError');
  check('bad import type -> LinkError', rep.linkErr, 'LinkError:true');
  check('oversized Memory cap -> RangeError', rep.memCap, 'RangeError');

  // Infinite loop in Wasm aborts cleanly on vm.fuel and leaves page DOM snapshot + daemon alive!
  const loopOpen = cli('open', 'p3', site + '/loop');
  check('open /loop returns cleanly without crashing daemon', loopOpen.code, 0);
  const loopSnap = JSON.stringify(loopOpen.json);
  check('/loop DOM snapshot preserved pre-loop content', loopSnap, /loaded/);
  check('/loop did not reach post-loop line', loopSnap.includes('unreachable'), false);
  const loopCons = cli('console', 'p3').json;
  check('/loop logged budget abort', JSON.stringify(loopCons), /instruction budget|time limit/i);
  const p2StillAlive = cli('act', 'p2', 'eval', "document.getElementById('ok').textContent").json;
  check('other profile stays alive after Wasm fuel abort', p2StillAlive?.value, 'SIMPLE_OK');
  check('halted profile recovers cleanly on next navigation', cli('open', 'p3', site + '/simple').code, 0);
  check('recovered profile executes JS normally', cli('act', 'p3', 'eval', "document.getElementById('ok').textContent").json?.value, 'SIMPLE_OK');

  // Multi-round GC churn check (5x 60 = 300 Wasm modules/instances/tables/globals)
  const rssBeforeGc = rssKb(d1.proc.pid);
  for (let i = 0; i < 5; i++) {
    const gcOpen = cli('open', 'p3', site + `/gc?r=${i}`);
    check(`gc churn round ${i} ok`, gcOpen.code, 0);
    const gcOut = cli('act', 'p3', 'eval', "document.getElementById('gc-out').textContent").json;
    // sum_{i=0..59} ((i + 1) + 4) = sum(5..64) = 60 * 69 / 2 = 2070
    check(`gc churn round ${i} result`, gcOut?.value, 'GC_SUM:2070');
  }
  const rssAfterGc = rssKb(d1.proc.pid);
  const rssDeltaMb = (rssAfterGc - rssBeforeGc) / 1024;
  check('GC churn RSS delta bounded (< 16 MiB)', rssDeltaMb < 16, true);

  d1.proc.kill('SIGTERM');
  await d1.done;

  // ---- Part 2: --no-wasm opt-out flag ----
  const d2 = await startDaemon('nowasm-flag', ['--no-wasm']);
  check('nowasm-flag profile create', cliAt(d2.sock, 'profile', 'create', '--count', '1').code, 0);
  check('nowasm-flag open /simple', cliAt(d2.sock, 'open', 'p1', site + '/simple').code, 0);
  const flagEval = cliAt(d2.sock, 'act', 'p1', 'eval', "[typeof WebAssembly, 'WebAssembly' in globalThis].join(',')").json;
  check('--no-wasm disables WebAssembly', flagEval?.value, 'undefined,false');
  d2.proc.kill('SIGTERM');
  await d2.done;

  // ---- Part 3: MARROW_NO_WASM=1 env opt-out ----
  const d3 = await startDaemon('nowasm-env', [], { MARROW_NO_WASM: '1' });
  check('nowasm-env profile create', cliAt(d3.sock, 'profile', 'create', '--count', '1').code, 0);
  check('nowasm-env open /simple', cliAt(d3.sock, 'open', 'p1', site + '/simple').code, 0);
  const envEval = cliAt(d3.sock, 'act', 'p1', 'eval', "[typeof WebAssembly, 'WebAssembly' in globalThis].join(',')").json;
  check('MARROW_NO_WASM=1 disables WebAssembly', envEval?.value, 'undefined,false');
  d3.proc.kill('SIGTERM');
  await d3.done;

  console.log(JSON.stringify({
    checks: ok + bad,
    passed: ok,
    failed: bad,
    idle_rss_mb: Number((idleRss / 1024).toFixed(2)),
    gc_rss_delta_mb: Number(rssDeltaMb.toFixed(2)),
  }));
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL stopped early:', e); process.exit(1); });
