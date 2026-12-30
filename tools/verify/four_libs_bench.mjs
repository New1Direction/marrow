#!/usr/bin/env node
// Section 6 Paired No-Use vs Active-Use & Combined Multilingual Workload Benchmark
// (`tools/verify/four_libs_bench.mjs`).
//
// Measures on the local host (Darwin full process-tree `phys_footprint` via `proc_pid_rusage`
// or Linux full process-tree PSS via `/proc/<pid>/smaps_rollup`):
//   1. Paired no-use vs active-use per library (`no_use`, `active_intl`, `active_encoding`,
//      `active_shape`, `active_raster`): cold first-use ms, warm p50/p95/p99, tasks/s, CPU ms/task,
//      idle & loaded memory, and live per-tab memory growth (1 -> 10 -> 50 tabs).
//   2. Combined multilingual React-style interactive page (Shift_JIS/UTF-8 input + Intl formatting +
//      mixed-script Noto layout + Canvas 2D readback + native screenshot + verified click) on BOTH
//      Marrow Tier 2 and pinned Chromium at matched verified output quality.

import http from 'node:http';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, availableParallelism, homedir, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');
const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));

const args = process.argv.slice(2);
const getArg = (flag, def = '') => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};

const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const defaultChrome = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell';
const chromiumBin = getArg('--chromium', process.env.CHROMIUM || defaultChrome);
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const outPath = getArg('--out', '');
const warmIters = Number(getArg('--iters', '40'));
const coldRuns = Number(getArg('--cold-runs', '10'));

const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');

const DARWIN_SAMPLER_PY = `
import ctypes, json, sys
class RusageInfoV4(ctypes.Structure):
    _fields_ = [
        ("ri_uuid", ctypes.c_uint8 * 16), ("ri_user_time", ctypes.c_uint64), ("ri_system_time", ctypes.c_uint64),
        ("ri_pkg_idle_wkups", ctypes.c_uint64), ("ri_interrupt_wkups", ctypes.c_uint64), ("ri_pageins", ctypes.c_uint64),
        ("ri_wired_size", ctypes.c_uint64), ("ri_resident_size", ctypes.c_uint64), ("ri_phys_footprint", ctypes.c_uint64),
        ("ri_proc_start_abstime", ctypes.c_uint64), ("ri_proc_exit_abstime", ctypes.c_uint64),
        ("ri_child_user_time", ctypes.c_uint64), ("ri_child_system_time", ctypes.c_uint64),
        ("ri_child_pkg_idle_wkups", ctypes.c_uint64), ("ri_child_interrupt_wkups", ctypes.c_uint64),
        ("ri_child_pageins", ctypes.c_uint64), ("ri_child_elapsed_abstime", ctypes.c_uint64),
        ("ri_diskio_bytesread", ctypes.c_uint64), ("ri_diskio_byteswritten", ctypes.c_uint64),
        ("ri_cpu_time_qos_default", ctypes.c_uint64), ("ri_cpu_time_qos_maintenance", ctypes.c_uint64),
        ("ri_cpu_time_qos_background", ctypes.c_uint64), ("ri_cpu_time_qos_utility", ctypes.c_uint64),
        ("ri_cpu_time_qos_legacy", ctypes.c_uint64), ("ri_cpu_time_qos_user_initiated", ctypes.c_uint64),
        ("ri_cpu_time_qos_user_interactive", ctypes.c_uint64), ("ri_billed_system_time", ctypes.c_uint64),
        ("ri_serviced_system_time", ctypes.c_uint64), ("ri_logical_writes", ctypes.c_uint64),
        ("ri_lifetime_max_phys_footprint", ctypes.c_uint64), ("ri_instructions", ctypes.c_uint64),
        ("ri_cycles", ctypes.c_uint64), ("ri_billed_energy", ctypes.c_uint64), ("ri_serviced_energy", ctypes.c_uint64),
        ("ri_interval_max_phys_footprint", ctypes.c_uint64), ("ri_runnable_time", ctypes.c_uint64),
    ]
class MachTimebase(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]
libsys = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
tb = MachTimebase()
libsys.mach_timebase_info(ctypes.byref(tb))
scale_ms = (tb.numer / tb.denom) / 1e6
child_buf = (ctypes.c_int * 2048)()
roots = [int(x) for x in sys.argv[1:] if x]
seen, stack = set(), list(roots)
while stack:
    pid = stack.pop()
    if pid in seen or pid <= 0: continue
    seen.add(pid)
    nbytes = libproc.proc_listchildpids(pid, ctypes.byref(child_buf), ctypes.sizeof(child_buf))
    if nbytes > 0:
        for i in range(nbytes // 4):
            cpid = child_buf[i]
            if cpid > 0 and cpid not in seen: stack.append(cpid)
fp_b = rss_b = 0
cpu_ms = 0.0
for pid in seen:
    ru = RusageInfoV4()
    if libproc.proc_pid_rusage(pid, 4, ctypes.byref(ru)) == 0:
        fp_b += ru.ri_phys_footprint
        rss_b += ru.ri_resident_size
        cpu_ms += (ru.ri_user_time + ru.ri_system_time) * scale_ms
print(json.dumps({"pids": len(seen), "phys_footprint_mib": round(fp_b / 1048576.0, 3), "rss_mib": round(rss_b / 1048576.0, 3), "cpu_ms": round(cpu_ms, 3)}))
`;

function sampleProcessTree(rootPid) {
  if (process.platform === 'darwin') {
    const out = execFileSync('python3', ['-c', DARWIN_SAMPLER_PY, String(rootPid)], { encoding: 'utf8' });
    return JSON.parse(out.trim());
  }
  const py = `
import json, os, sys
root = int(sys.argv[1])
children = {}
for name in os.listdir("/proc"):
    if not name.isdigit(): continue
    try:
        st = open(f"/proc/{name}/stat").read()
        rp = st.rfind(")")
        ppid = int(st[rp+2:].split()[1])
        children.setdefault(ppid, []).append(int(name))
    except Exception: pass
seen, stack = set(), [root]
while stack:
    p = stack.pop()
    if p in seen: continue
    seen.add(p)
    stack.extend(children.get(p, []))
pss_kb = rss_kb = 0
ticks = 0
clk = os.sysconf("SC_CLK_TCK")
for p in seen:
    try:
        for line in open(f"/proc/{p}/smaps_rollup"):
            if line.startswith("Pss:"): pss_kb += int(line.split()[1])
            elif line.startswith("Rss:"): rss_kb += int(line.split()[1])
    except Exception: pass
    try:
        st = open(f"/proc/{p}/stat").read()
        f = st[st.rfind(")")+2:].split()
        ticks += int(f[11]) + int(f[12])
    except Exception: pass
print(json.dumps({"pids": len(seen), "pss_mib": round(pss_kb / 1024.0, 3), "rss_mib": round(rss_kb / 1024.0, 3), "cpu_ms": round(ticks * 1000.0 / clk, 3)}))
`;
  const out = execFileSync('python3', ['-c', py, String(rootPid)], { encoding: 'utf8' });
  return JSON.parse(out.trim());
}

function pctVal(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = ''; r.on('data', d => { b += d; });
      r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

async function launchMarrow(bin) {
  const t0 = performance.now();
  const workDir = mkdtempSync(`${tmpdir()}/marrow-4bench-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const proc = spawnTracked(bin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], {
    PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  });
  const cdpFile = `${socket}.cdp`;
  for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(5);
  if (!existsSync(cdpFile)) throw new Error(`marrowd failed: ${proc.err}`);
  const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
  const token = cdpUrl.pathname.split('/')[1];
  const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  const startupMs = Number((performance.now() - t0).toFixed(2));
  const idleSample = sampleProcessTree(proc.pid);
  return {
    name: 'marrow-tier2', binary: bin, realpath: realpathSync(bin), sha256: sha256File(bin),
    pid: proc.pid, version: ver.Browser, startupMs, idleSample, cdp,
    stop: async () => { cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
  };
}

async function launchChromium(bin) {
  const t0 = performance.now();
  const workDir = mkdtempSync(`${tmpdir()}/chrome-4bench-`);
  const port = await getFreePort();
  const proc = spawnTracked(bin, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-background-networking', '--disable-extensions', '--disable-sync',
    '--metrics-recording-only', '--no-first-run', '--use-mock-keychain', '--password-store=basic', '--window-size=1280,800',
    `--user-data-dir=${workDir}`, `--remote-debugging-port=${port}`, 'about:blank',
  ], { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' });
  let ver = null;
  for (let i = 0; i < 400 && proc.exitCode === null; i++) {
    try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); if (ver?.webSocketDebuggerUrl) break; } catch {}
    await sleep(15);
  }
  if (!ver?.webSocketDebuggerUrl) throw new Error(`Chromium failed: ${proc.err}`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  const startupMs = Number((performance.now() - t0).toFixed(2));
  const idleSample = sampleProcessTree(proc.pid);
  return {
    name: 'chromium', binary: bin, realpath: realpathSync(bin), sha256: sha256File(bin),
    pid: proc.pid, version: ver.Browser, startupMs, idleSample, cdp,
    stop: async () => { cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
  };
}

const FONT_MAP = {
  '/fonts/NotoSans-Regular.ttf': 'NotoSans-Regular.ttf',
  '/fonts/NotoSansArabic-Regular.ttf': 'NotoSansArabic-Regular.ttf',
  '/fonts/NotoSansDevanagari-Regular.ttf': 'NotoSansDevanagari-Regular.ttf',
};

function startFixtureServer() {
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (FONT_MAP[u.pathname]) {
      const fp = join(fontsDir, FONT_MAP[u.pathname]);
      if (existsSync(fp)) {
        res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'public, max-age=3600' });
        res.end(readFileSync(fp));
        return;
      }
      res.writeHead(404); res.end('font missing'); return;
    }
    if (u.pathname === '/plain') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><h1 id="h">Plain Page</h1><p id="p">Static baseline without Intl, legacy Encoding, OpenType shaping, or Canvas 2D.</p><button id="btn" onclick="this.dataset.n=(+this.dataset.n||0)+1">Go</button></body></html>`);
      return;
    }
    if (u.pathname === '/sjis-chunk') {
      // "日本語OK" in Shift_JIS: 93 FA 96 7B 8C EA 4F 4B
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(Buffer.from([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x4F, 0x4B]));
      return;
    }
    if (u.pathname === '/combined') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><style>
        @font-face { font-family: 'NotoSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); }
        @font-face { font-family: 'NotoArabic'; src: url('/fonts/NotoSansArabic-Regular.ttf') format('truetype'); }
        @font-face { font-family: 'NotoDeva'; src: url('/fonts/NotoSansDevanagari-Regular.ttf') format('truetype'); }
        body { margin: 0; background: #ffffff; font-family: 'NotoSans', sans-serif; font-size: 16px; }
        #card { width: 420px; padding: 12px; background: #f8fafc; border: 1px solid #cbd5e1; }
        #ar { font-family: 'NotoArabic'; direction: rtl; }
        #hi { font-family: 'NotoDeva'; }
        #buy { width: 160px; height: 36px; background: #dc2626; color: #ffffff; border: 0; font-size: 14px; }
        #buy.done { background: #16a34a; }
      </style></head><body>
      <div id="card">
        <div id="intl"></div>
        <div id="enc"></div>
        <div id="ar">مرحبا بالعالم</div>
        <div id="hi">नमस्ते दुनिया</div>
        <canvas id="cv" width="120" height="40"></canvas>
        <button id="buy">Confirm</button>
      </div>
      <script>
        window.__STATE = { clicks: 0, ready: false };
        function renderBadge(color) {
          const cv = document.getElementById('cv');
          const ctx = cv.getContext('2d');
          ctx.clearRect(0, 0, 120, 40);
          const g = ctx.createLinearGradient(0, 0, 120, 0);
          g.addColorStop(0, color);
          g.addColorStop(1, '#1e293b');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 120, 40);
          ctx.fillStyle = '#ffffff';
          ctx.font = '14px NotoSans';
          ctx.fillText('OK ' + window.__STATE.clicks, 10, 26);
          const px = ctx.getImageData(4, 4, 1, 1).data;
          return [px[0], px[1], px[2], px[3]];
        }
        document.getElementById('buy').addEventListener('click', () => {
          window.__STATE.clicks += 1;
          document.getElementById('buy').className = 'done';
          document.getElementById('buy').textContent = 'Paid #' + window.__STATE.clicks;
          window.__STATE.afterPx = renderBadge('#16a34a');
        });
        window.__RUN_COMBINED = async function() {
          await document.fonts.ready;
          // 1. Intl (Toronto DST + fr-CA currency + Polish plural + Grapheme)
          const dt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
          const tJan = dt.format(Date.UTC(2026, 0, 1, 16, 0));
          const tJul = dt.format(Date.UTC(2026, 6, 1, 16, 0));
          const price = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'USD' }).format(1234.5);
          const plur = new Intl.PluralRules('pl').select(2);
          const segs = Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('👨‍👩‍👧‍👦X')).map(s => s.index);
          document.getElementById('intl').textContent = tJan + '/' + tJul + ' ' + price + ' ' + plur;
          // 2. Encoding (Shift_JIS chunked stream)
          const dec = new TextDecoder('shift_jis');
          const p1 = dec.decode(new Uint8Array([0x93, 0xFA, 0x96]), { stream: true });
          const p2 = dec.decode(new Uint8Array([0x7B, 0x8C, 0xEA, 0x4F, 0x4B]), { stream: false });
          const decoded = p1 + p2;
          document.getElementById('enc').textContent = decoded;
          // 3. Shape (multi-script geometry + Range rect)
          const arRect = document.getElementById('ar').getBoundingClientRect();
          const hiRect = document.getElementById('hi').getBoundingClientRect();
          const rng = document.createRange();
          rng.selectNodeContents(document.getElementById('ar'));
          const rangeW = rng.getClientRects()[0]?.width || 0;
          // 4. Raster (Canvas 2D gradient + text + readback)
          const beforePx = renderBadge('#dc2626');
          // 5. Verified click via DOM coordinates
          const btnRect = document.getElementById('buy').getBoundingClientRect();
          document.getElementById('buy').click();
          const afterPx = window.__STATE.afterPx;
          return {
            tJan, tJul, plur, segs, decoded,
            arW: Math.round(arRect.width), hiW: Math.round(hiRect.width), rangeW: Math.round(rangeW),
            beforePx, afterPx, clicks: window.__STATE.clicks,
            btnCenter: [Math.round(btnRect.left + btnRect.width / 2), Math.round(btnRect.top + btnRect.height / 2)],
            verified: tJan === '11:00' && tJul === '12:00' && plur === 'few' && segs.length === 2 && segs[1] === 11
              && decoded === '日本語OK' && arRect.width > 20 && hiRect.width > 20
              && beforePx[0] > 180 && beforePx[1] < 80 && afterPx[1] > 140 && window.__STATE.clicks === 1,
          };
        };
      </script></body></html>`);
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({
    baseUrl: `http://127.0.0.1:${srv.address().port}`,
    close: () => new Promise(res => srv.close(res)),
  })));
}

const WORKLOADS = [
  {
    id: 'no_use',
    path: '/plain',
    expr: `() => {
      const h = document.getElementById('h').textContent;
      const b = document.getElementById('btn'); b.click();
      return { verified: h === 'Plain Page' && Number(b.dataset.n) >= 1 };
    }`,
  },
  {
    id: 'active_intl',
    path: '/plain',
    expr: `() => {
      const dt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const j1 = dt.format(Date.UTC(2026, 0, 1, 16, 0));
      const j2 = dt.format(Date.UTC(2026, 6, 1, 16, 0));
      const fr = new Intl.DateTimeFormat('fr', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 6, 15));
      const pl = new Intl.PluralRules('pl').select(2);
      const segs = Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('👨‍👩‍👧‍👦X'));
      return { verified: j1 === '11:00' && j2 === '12:00' && fr === 'juillet' && pl === 'few' && segs.length === 2 && segs[1].index === 11 };
    }`,
  },
  {
    id: 'active_encoding',
    path: '/plain',
    expr: `() => {
      const dec = new TextDecoder('shift_jis');
      const s = dec.decode(new Uint8Array([0x93, 0xFA, 0x96]), { stream: true }) + dec.decode(new Uint8Array([0x7B, 0x8C, 0xEA]), { stream: false });
      const enc = new TextEncoder();
      const buf = new Uint8Array(16);
      const st = enc.encodeInto('日本語', buf);
      return { verified: s === '日本語' && st.read === 3 && st.written === 9 };
    }`,
  },
  {
    id: 'active_shape',
    path: '/combined',
    expr: `async () => {
      await document.fonts.ready;
      const ar = document.getElementById('ar').getBoundingClientRect().width;
      const hi = document.getElementById('hi').getBoundingClientRect().width;
      const ctx = document.getElementById('cv').getContext('2d');
      ctx.font = '16px NotoSans';
      const mw = ctx.measureText('AVATAR fi fl').width;
      return { verified: ar > 20 && hi > 20 && mw > 50 };
    }`,
  },
  {
    id: 'active_raster',
    path: '/combined',
    expr: `async () => {
      await document.fonts.ready;
      const cv = document.getElementById('cv');
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, 120, 40);
      const g = ctx.createLinearGradient(0, 0, 120, 0);
      g.addColorStop(0, '#dc2626'); g.addColorStop(1, '#2563eb');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 120, 40);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px NotoSans';
      ctx.fillText('Marrow', 8, 25);
      const px = ctx.getImageData(2, 2, 1, 1).data;
      const url = cv.toDataURL('image/png');
      return { verified: px[0] > 180 && px[3] === 255 && url.startsWith('data:image/png;base64,') && url.length > 100 };
    }`,
  },
  {
    id: 'combined_multilingual_react',
    path: '/combined',
    screenshot: true,
    expr: `async () => await window.__RUN_COMBINED()`,
  },
];

async function evalExpr(cdp, sessionId, expr) {
  const r = await cdp.send('Runtime.evaluate', {
    expression: `(${expr})()`,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'JS exception');
  return r.result?.value;
}

async function benchWorkloadOnEngine(eng, srv, wl, iters) {
  const { browserContextId } = await eng.cdp.send('Target.createBrowserContext', {});
  const { targetId } = await eng.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await eng.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await eng.cdp.send('Page.enable', {}, sessionId);
  await eng.cdp.send('Runtime.enable', {}, sessionId);

  const memBefore = sampleProcessTree(eng.pid);

  // Cold first-use (navigate + execute + optional screenshot)
  const tc0 = performance.now();
  await eng.cdp.navigate(`${srv.baseUrl}${wl.path}`, sessionId);
  const firstRes = await evalExpr(eng.cdp, sessionId, wl.expr);
  let shotBytes = 0;
  if (wl.screenshot) {
    const sh = await eng.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    shotBytes = Buffer.from(sh.data, 'base64').length;
  }
  const coldFirstUseMs = Number((performance.now() - tc0).toFixed(3));
  if (!firstRes?.verified) throw new Error(`${eng.name} failed verification on ${wl.id}: ${JSON.stringify(firstRes)}`);

  // Warm steady-state iterations
  const cpuBefore = sampleProcessTree(eng.pid).cpu_ms;
  const times = [];
  let verifiedCount = 0;
  const tw0 = performance.now();
  for (let i = 0; i < iters; i++) {
    const ti0 = performance.now();
    if (wl.id === 'combined_multilingual_react') {
      // Reload fresh DOM per iteration so verified click resets cleanly
      await eng.cdp.navigate(`${srv.baseUrl}${wl.path}`, sessionId);
    }
    const r = await evalExpr(eng.cdp, sessionId, wl.expr);
    if (wl.screenshot) {
      const sh = await eng.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      shotBytes = Buffer.from(sh.data, 'base64').length;
    }
    const dt = performance.now() - ti0;
    times.push(dt);
    if (r?.verified) verifiedCount++;
  }
  const warmTotalMs = performance.now() - tw0;
  const memAfter = sampleProcessTree(eng.pid);
  const cpuDeltaMs = Math.max(0, memAfter.cpu_ms - cpuBefore);

  await eng.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});

  times.sort((a, b) => a - b);
  return {
    workload: wl.id,
    engine: eng.name,
    verified: `${verifiedCount}/${iters}`,
    coldFirstUseMs,
    warmTasksPerSec: Number(((iters * 1000) / warmTotalMs).toFixed(2)),
    p50Ms: pctVal(times, 50),
    p95Ms: pctVal(times, 95),
    p99Ms: pctVal(times, 99),
    cpuMsPerTask: Number((cpuDeltaMs / iters).toFixed(3)),
    memBefore,
    memAfter,
    screenshotPngBytes: shotBytes,
    firstSample: firstRes,
  };
}

async function measurePerTabGrowth(eng, srv, wl, counts = [1, 10, 50]) {
  const ctxIds = [];
  const points = [];
  const idle = sampleProcessTree(eng.pid);
  try {
    for (const targetCount of counts) {
      while (ctxIds.length < targetCount) {
        const { browserContextId } = await eng.cdp.send('Target.createBrowserContext', {});
        const { targetId } = await eng.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await eng.cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await eng.cdp.send('Page.enable', {}, sessionId);
        await eng.cdp.send('Runtime.enable', {}, sessionId);
        await eng.cdp.navigate(`${srv.baseUrl}${wl.path}`, sessionId);
        const r = await evalExpr(eng.cdp, sessionId, wl.expr);
        if (!r?.verified) throw new Error(`Tab growth verify failed on ${wl.id}`);
        ctxIds.push(browserContextId);
      }
      await sleep(30);
      const s = sampleProcessTree(eng.pid);
      points.push({ tabs: targetCount, sample: s });
    }
  } finally {
    for (const cid of ctxIds) await eng.cdp.send('Target.disposeBrowserContext', { browserContextId: cid }).catch(() => {});
  }
  const key = process.platform === 'darwin' ? 'phys_footprint_mib' : 'pss_mib';
  const mem1 = points[0].sample[key];
  const memN = points[points.length - 1].sample[key];
  const nLast = points[points.length - 1].tabs;
  return {
    workload: wl.id,
    metric: key,
    idleMib: idle[key],
    points,
    perTabGrowthKib: Number((((memN - mem1) * 1024) / Math.max(1, nLast - 1)).toFixed(1)),
  };
}

function summarizeSamples(samples) {
  const s = samples.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const median = s.length % 2 === 1 ? s[mid] : Number(((s[mid - 1] + s[mid]) / 2).toFixed(3));
  return {
    median: Number(median.toFixed(3)),
    p95: pctVal(s, 95),
    min: Number(s[0].toFixed(3)),
    max: Number(s[s.length - 1].toFixed(3)),
    samples: samples.map(v => Number(v.toFixed(3))),
  };
}

async function measureFreshColdStarts(label, launchFn, srv, wl, runs) {
  const startupSamples = [];
  const firstUseSamples = [];
  const totalSamples = [];
  let verified = 0;
  for (let i = 0; i < runs; i++) {
    const eng = await launchFn();
    try {
      const { browserContextId } = await eng.cdp.send('Target.createBrowserContext', {});
      const { targetId } = await eng.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await eng.cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await eng.cdp.send('Page.enable', {}, sessionId);
      await eng.cdp.send('Runtime.enable', {}, sessionId);
      const tc0 = performance.now();
      await eng.cdp.navigate(`${srv.baseUrl}${wl.path}`, sessionId);
      const firstRes = await evalExpr(eng.cdp, sessionId, wl.expr);
      if (wl.screenshot) {
        await eng.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      }
      const coldFirstUseMs = performance.now() - tc0;
      if (!firstRes?.verified) throw new Error(`${label} cold-start run ${i + 1} failed verification`);
      verified++;
      startupSamples.push(eng.startupMs);
      firstUseSamples.push(coldFirstUseMs);
      totalSamples.push(eng.startupMs + coldFirstUseMs);
    } finally {
      await eng.stop();
    }
  }
  const res = {
    engine: label,
    runs,
    verified: `${verified}/${runs}`,
    startupMs: summarizeSamples(startupSamples),
    coldFirstUseMs: summarizeSamples(firstUseSamples),
    totalColdMs: summarizeSamples(totalSamples),
  };
  console.log(`[cold x${runs}] ${label.padEnd(14)} ${res.verified} startup_med=${res.startupMs.median}ms first_use_med=${res.coldFirstUseMs.median}ms (min=${res.coldFirstUseMs.min} max=${res.coldFirstUseMs.max}) total_med=${res.totalColdMs.median}ms`);
  return res;
}

const srv = await startFixtureServer();
let chrome = null;
let marrowMeta = null;
try {
  // Run EVERY workload on a fresh, isolated `marrowd` process so no prior workload
  // pre-warms `SwarmFontCache`, `SwarmHub.unit_cache`, or `IntlStore` (apples-to-apples with fresh Chrome).
  const marrowResults = [];
  const memKey = process.platform === 'darwin' ? 'phys_footprint_mib' : 'pss_mib';
  for (const wl of WORKLOADS) {
    const iters = wl.id === 'combined_multilingual_react' ? Math.min(20, warmIters) : warmIters;
    const fresh = await launchMarrow(marrowdBin);
    try {
      if (!marrowMeta) {
        marrowMeta = {
          binary: 'build/marrowd',
          sha256: fresh.sha256,
          version: fresh.version,
          startupMs: fresh.startupMs,
          idleSample: fresh.idleSample,
        };
      }
      const r = await benchWorkloadOnEngine(fresh, srv, wl, iters);
      marrowResults.push(r);
      console.log(`[marrow] ${wl.id.padEnd(28)} ${r.verified} cold=${r.coldFirstUseMs}ms warm=${r.warmTasksPerSec}/s p50=${r.p50Ms}ms p95=${r.p95Ms}ms cpu=${r.cpuMsPerTask}ms/t mem=${r.memAfter[memKey]}MiB`);
    } finally {
      await fresh.stop();
    }
  }

  // Per-tab memory growth (1 -> 10 -> 50 live tabs) for no_use vs each active library
  const tabGrowth = [];
  for (const id of ['no_use', 'active_intl', 'active_encoding', 'active_shape', 'active_raster']) {
    const wl = WORKLOADS.find(w => w.id === id);
    const fresh = await launchMarrow(marrowdBin);
    try {
      const g = await measurePerTabGrowth(fresh, srv, wl, [1, 10, 50]);
      tabGrowth.push(g);
      console.log(`[marrow tabs] ${id.padEnd(18)} idle=${g.idleMib}MiB 1t=${g.points[0].sample[g.metric]}MiB 10t=${g.points[1].sample[g.metric]}MiB 50t=${g.points[2].sample[g.metric]}MiB (~${g.perTabGrowthKib} KiB/tab)`);
    } finally {
      await fresh.stop();
    }
  }

  // Reference Chromium comparison on combined_multilingual_react at matched output quality (both fresh!)
  const combWl = WORKLOADS.find(w => w.id === 'combined_multilingual_react');
  let chromeCombined = null;
  if (existsSync(chromiumBin)) {
    chrome = await launchChromium(chromiumBin);
    chromeCombined = await benchWorkloadOnEngine(chrome, srv, combWl, Math.min(20, warmIters));
    console.log(`[chrome] combined_multilingual_react  ${chromeCombined.verified} cold=${chromeCombined.coldFirstUseMs}ms warm=${chromeCombined.warmTasksPerSec}/s p50=${chromeCombined.p50Ms}ms p95=${chromeCombined.p95Ms}ms cpu=${chromeCombined.cpuMsPerTask}ms/t mem=${chromeCombined.memAfter[memKey]}MiB`);
    await chrome.stop();
  }

  // Dedicated 10-run fresh-process cold-start benchmark for both engines (interleaved? sequential fresh procs)
  let coldStartComparison = null;
  if (coldRuns > 0) {
    const mCold = await measureFreshColdStarts('marrow-tier2', () => launchMarrow(marrowdBin), srv, combWl, coldRuns);
    const cCold = existsSync(chromiumBin)
      ? await measureFreshColdStarts('chromium', () => launchChromium(chromiumBin), srv, combWl, coldRuns)
      : null;
    coldStartComparison = {
      workload: combWl.id,
      runs: coldRuns,
      marrow: mCold,
      chromium: cCold,
    };
  }

  let gitHead = '';
  try { gitHead = execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}

  const report = {
    schemaVersion: 'marrow.fourlibs.active_bench.v3',
    freshProcessPerWorkload: true,
    gitHead,
    timestamp: new Date().toISOString(),
    host: {
      platform: platform(), arch: arch(), release: release(),
      cpus: availableParallelism(), ramGib: Number((totalmem() / (1024 ** 3)).toFixed(2)),
    },
    engines: {
      marrow: marrowMeta,
      chromium: chrome ? { binary: chrome.binary.split('/').pop(), sha256: chrome.sha256, version: chrome.version, startupMs: chrome.startupMs, idleSample: chrome.idleSample } : null,
    },
    marrowWorkloads: marrowResults,
    marrowTabGrowth: tabGrowth,
    chromiumCombinedComparison: chromeCombined,
    coldStartComparison,
  };
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + '\n');
  }
} finally {
  if (chrome) await chrome.stop().catch(() => {});
  await srv.close();
}
