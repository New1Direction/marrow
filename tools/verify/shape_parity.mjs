#!/usr/bin/env node
// Real-browser Marrow Tier 2 vs pinned Chromium parity suite for `marrow-shape`.
//
// Serves pinned redistributable OFL 1.1 Noto TrueType fonts over loopback HTTP,
// waits for `document.fonts.ready`, verifies resolved font faces (rejecting silent fallback),
// and compares `measureText`, line wrapping, `getBoundingClientRect`, `Range.getClientRects`,
// `elementFromPoint` / `caretRangeFromPoint`, invalid font rejection, and cache invalidation
// across font load, style mutation, and viewport resize.

import http from 'node:http';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');

const args = process.argv.slice(2);
const getArg = (flag, def = '') => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const chromiumBin = resolve(getArg('--chromium', process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell'));
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const outPath = getArg('--out', '');
const onlyCase = getArg('--case', '');

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));
const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => {
        if (r.statusCode !== 200) return rej(new Error(`HTTP ${r.statusCode}: ${b.slice(0, 200)}`));
        try { res(JSON.parse(b)); } catch (e) { rej(e); }
      });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

async function launchMarrow(bin) {
  const workDir = mkdtempSync(`${tmpdir()}/marrow-shape-p-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  };
  const proc = spawnTracked(bin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], env);
  let cdp = null;
  try {
    const cdpFile = `${socket}.cdp`;
    for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(10);
    if (!existsSync(cdpFile)) throw new Error(`marrowd failed: ${proc.err}`);
    const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
    const token = cdpUrl.pathname.split('/')[1];
    const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'marrow_tier2',
      binary: bin,
      realpath: realpathSync(bin),
      sha256: sha256File(bin),
      pid: proc.pid,
      version: ver.Browser,
      cdp,
      stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

async function launchChrome(bin) {
  const workDir = mkdtempSync(`${tmpdir()}/chrome-shape-p-`);
  const port = await getFreePort();
  const isFullChrome = bin.includes('Google Chrome');
  const flags = [
    ...(isFullChrome ? ['--headless=new'] : []),
    '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--use-mock-keychain', '--password-store=basic',
    '--disable-background-networking', '--disable-extensions',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${workDir}`,
    'about:blank',
  ];
  const proc = spawnTracked(bin, flags, { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' });
  let cdp = null;
  try {
    let ver = null;
    for (let i = 0; i < 400 && proc.exitCode === null; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch {}
      await sleep(25);
    }
    if (!ver) throw new Error(`Chrome failed: ${proc.err}`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'chromium_ref',
      binary: bin,
      realpath: realpathSync(bin),
      sha256: sha256File(bin),
      pid: proc.pid,
      version: ver.Browser,
      cdp,
      stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

const FONT_FILES = {
  'NotoTestSans': 'NotoSans-Regular.ttf',
  'NotoTestBold': 'NotoSans-Bold.ttf',
  'NotoTestMono': 'NotoSansMono-Regular.ttf',
  'NotoTestArabic': 'NotoSansArabic-Regular.ttf',
  'NotoTestHebrew': 'NotoSansHebrew-Regular.ttf',
  'NotoTestDeva': 'NotoSansDevanagari-Regular.ttf',
  'NotoTestThai': 'NotoSansThai-Regular.ttf',
  'NotoTestJP': 'NotoSansJP-Regular.ttf',
  'NotoTestEmoji': 'NotoEmoji-Regular.ttf',
};

const FONT_FACE_CSS = Object.entries(FONT_FILES).map(([fam, file]) =>
  `@font-face { font-family: '${fam}'; src: url('/fonts/${file}'); font-weight: normal; font-style: normal; }`
).join('\n');

const FIXTURES = {
  '/measure.html': `<!doctype html><html><head><meta charset="utf-8"><style>
${FONT_FACE_CSS}
body { margin: 0; }
</style></head><body><canvas id="c" width="400" height="100"></canvas></body></html>`,

  '/layout.html': `<!doctype html><html><head><meta charset="utf-8"><style>
${FONT_FACE_CSS}
* { box-sizing: border-box; }
body { margin: 0; padding: 0; font-family: 'NotoTestSans', sans-serif; font-size: 16px; line-height: 24px; }
#wrap { width: 180px; }
#sp_lat { font-family: 'NotoTestSans'; font-size: 20px; line-height: 28px; }
#sp_ar { font-family: 'NotoTestArabic'; font-size: 20px; line-height: 28px; direction: rtl; }
#sp_deva { font-family: 'NotoTestDeva'; font-size: 20px; line-height: 28px; }
#sp_jp { font-family: 'NotoTestJP'; font-size: 20px; line-height: 28px; }
#hitrow { width: 600px; font-family: 'NotoTestMono'; font-size: 20px; line-height: 24px; }
#dyn { font-family: 'DynMono', 'NotoTestSans'; font-size: 20px; line-height: 24px; }
#resp { width: 100%; font-family: 'NotoTestSans'; font-size: 16px; line-height: 24px; }
</style></head><body>
<div id="wrap">Hello world from Marrow pure Blood text layout engine</div>
<div><span id="sp_lat">AV fi office café</span></div>
<div dir="rtl"><span id="sp_ar">مرحبا بالعالم</span></div>
<div><span id="sp_deva">नमस्ते किताब</span></div>
<div><span id="sp_jp">日本語テスト</span></div>
<div id="hitrow"><span id="h1">AAAAAA</span><span id="h2">BBBBBB</span></div>
<div><span id="rng">Hello world from Marrow</span></div>
<div><span id="dyn">iiiiii</span></div>
<div id="resp">One two three four five six seven eight nine ten eleven twelve</div>
</body></html>`,
  '/text_align.html': `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoTestSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); }
@font-face { font-family: 'NotoTestArabic'; src: url('/fonts/NotoSansArabic-Regular.ttf') format('truetype'); }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'NotoTestSans', sans-serif; font-size: 16px; line-height: 24px; }
.blk { width: 400px; }
.rtl { direction: rtl; font-family: 'NotoTestArabic', 'NotoTestSans', sans-serif; }
.ta-s { text-align: start; }
.ta-l { text-align: left; }
.ta-c { text-align: center; }
.ta-r { text-align: right; }
.ta-e { text-align: end; }
</style></head><body>
  <div id="d-ls" class="blk ta-s"><span id="s-ls">Hello</span></div>
  <div id="d-ll" class="blk ta-l"><span id="s-ll">Hello</span></div>
  <div id="d-lc" class="blk ta-c"><span id="s-lc">Hello</span></div>
  <div id="d-lr" class="blk ta-r"><span id="s-lr">Hello</span></div>
  <div id="d-le" class="blk ta-e"><span id="s-le">Hello</span></div>
  <div id="d-rs" class="blk rtl ta-s"><span id="s-rs">مرحبا</span></div>
  <div id="d-rl" class="blk rtl ta-l"><span id="s-rl">مرحبا</span></div>
  <div id="d-rc" class="blk rtl ta-c"><span id="s-rc">مرحبا</span></div>
  <div id="d-rr" class="blk rtl ta-r"><span id="s-rr">مرحبا</span></div>
  <div id="d-re" class="blk rtl ta-e"><span id="s-re">مرحبا</span></div>
  <div class="blk ta-c"><span id="ib" style="display:inline-block;width:100px;padding-left:10px;text-align:left"><span id="ib-in">Hi</span></span></div>
  <div class="blk ta-c"><span id="br1">Hi</span><br><span id="br2">Longer text</span></div>
  <div class="blk ta-c"><span id="br-in-span">Short<br>A much longer second line</span></div>
  <div class="blk ta-r"><a id="br-in-a" href="#">Short<br>A much longer second line</a></div>
  <div class="ta-c" style="width:170px"><span id="wrap-c">Short Supercalifragilistic</span></div>
  <div class="ta-r" style="width:170px"><a id="wrap-r" href="#">Short Supercalifragilistic</a></div>
  <div class="ta-r" style="width:170px"><span id="wrap-sib1">Short</span> <span id="wrap-sib2">Supercalifragilistic</span></div>
  <div class="blk ta-c"><span id="br-ib-wrap">Short<br><span id="br-ib-in" style="display:inline-block;width:120px;height:20px">Box</span></span></div>
  <div class="blk rtl ta-c"><span id="rtl-br-c">قصير<br>سطر ثان أطول بكثير</span></div>
  <div class="blk rtl ta-s"><span id="rtl-br-s">قصير<br>سطر ثان أطول بكثير</span></div>
</body></html>`,
  '/rendering_defaults.html': `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoTestSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); }
@font-face { font-family: 'NotoTestBold'; src: url('/fonts/NotoSans-Bold.ttf') format('truetype'); font-weight: 700; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'NotoTestSans', sans-serif; font-size: 16px; line-height: 24px; }
</style></head><body>
  <div id="sp-tail" style="width:400px"><span id="st-a">here</span> tail</div>
  <div id="sp-sibs" style="width:400px"><span id="ss-a">here</span> <span id="ss-b">tail</span></div>
  <div id="sp-dup" style="width:400px"><span id="sd-a">here </span> tail</div>
  <center style="width:400px"><span id="cen-sp">Centered text</span><div id="cen-blk" style="width:120px;height:20px">Box</div></center>
  <div align="center" style="width:400px"><span id="aln-sp">Align center</span></div>
  <div align="center" style="width:400px;text-align:left"><span id="aln-ovr">Left override</span></div>
  <center style="width:500px"><table id="hn-tbl" style="width:300px;border-collapse:collapse;border-spacing:0"><tr><td id="hn-td" style="width:220px;padding:0"><span id="hn-sp">Show HN: Headline</span></td><th id="hn-th" style="width:80px;padding:0;font-weight:400"><span id="hn-th-sp">Pts</span></th></tr></table></center>
  <div align="center" style="width:500px"><table id="aln-tbl" style="width:300px;border-collapse:collapse;border-spacing:0"><tr><td id="aln-td" style="width:300px;padding:0"><span id="aln-td-sp">Aligned Table Cell</span></td></tr></table></div>
  <div style="width:500px;text-align:center"><table id="css-tbl" style="width:300px;border-collapse:collapse;border-spacing:0"><tr><td id="css-td" style="width:300px;padding:0"><span id="css-td-sp">CSS Center Cell</span></td></tr></table></div>
  <center style="width:500px"><table id="ovr-tbl" style="width:300px;text-align:right;border-collapse:collapse;border-spacing:0"><tr><td id="ovr-td" style="width:300px;padding:0"><span id="ovr-td-sp">Right Override</span></td></tr></table></center>
  <table style="width:400px;border-collapse:collapse;border-spacing:0"><tr><th id="th-el" style="width:200px;padding:0;font-family:'NotoTestSans',sans-serif;font-weight:400"><span id="th-sp">Header</span></th><td id="td-el" style="width:200px;padding:0"><span id="td-sp">Cell</span></td></tr></table>
  <table style="width:400px;border-collapse:collapse;border-spacing:0"><tr><th id="th-bold">BoldHead</th></tr></table>
  <div><button id="btn-el" style="width:200px;height:44px;font-family:'NotoTestSans',sans-serif;font-size:16px;line-height:24px;padding:2px 6px;border:1px solid #767676;box-sizing:border-box"><span id="btn-sp">Submit</span></button></div>
  <div>
    <a id="a-def" href="https://example.com">Default Link</a>
    <a id="a-nohref">Anchor</a>
    <a id="a-plain" href="https://example.com" style="color:rgb(0, 128, 0);text-decoration:none">Plain</a>
  </div>
</body></html>`,
};

function startFixtureServer() {
  const fontBufs = {};
  for (const file of Object.values(FONT_FILES)) {
    const p = resolve(fontsDir, file);
    fontBufs[file] = readFileSync(p);
  }
  return new Promise(resolveSrv => {
    const srv = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname.startsWith('/fonts/')) {
        const name = u.pathname.slice('/fonts/'.length);
        if (fontBufs[name]) {
          res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store' });
          res.end(fontBufs[name]);
          return;
        }
        res.writeHead(404); res.end('missing font'); return;
      }
      if (FIXTURES[u.pathname]) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FIXTURES[u.pathname]);
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      resolveSrv({ srv, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function openTab(cdp, url, vw = 800, vh = 600) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false }, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  for (let i = 0; i < 200; i++) {
    const r = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify({rs: document.readyState, href: location.href})',
      returnByValue: true,
    }, sessionId);
    try {
      const parsed = JSON.parse(r.result?.value || '{}');
      if (parsed.rs === 'complete' && parsed.href && parsed.href !== 'about:blank') break;
    } catch {}
    await sleep(15);
  }
  return { browserContextId, targetId, sessionId };
}

async function evalJs(cdp, sessionId, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) {
    throw new Error(`JS exception: ${JSON.stringify(r.exceptionDetails)}`);
  }
  return r.result ? r.result.value : undefined;
}

const CASES = [
  {
    id: 'measure_latin_kern_liga',
    page: '/measure.html',
    expr: `(async () => {
      await document.fonts.load("24px 'NotoTestSans'");
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.font = "24px 'NotoTestSans'";
      const m = ctx.measureText('AV fi office café e\\u0301');
      const mI = ctx.measureText('iiii');
      const mW = ctx.measureText('WWWW');
      return {
        checked: document.fonts.check("24px 'NotoTestSans'"),
        width: Math.round(m.width * 100) / 100,
        propRatio: Math.round((mW.width / mI.width) * 100) / 100,
        ascent: Math.round(m.fontBoundingBoxAscent * 10) / 10,
      };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && Math.abs(m.width - c.width) <= 1.5 && Math.abs(m.propRatio - c.propRatio) <= 0.15,
  },
  {
    id: 'measure_latin_bold_and_mono',
    page: '/measure.html',
    expr: `(async () => {
      await Promise.all([document.fonts.load("24px 'NotoTestBold'"), document.fonts.load("24px 'NotoTestMono'")]);
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.font = "24px 'NotoTestBold'";
      const wb = ctx.measureText('Typography WA To fi fl').width;
      ctx.font = "24px 'NotoTestMono'";
      const wmi = ctx.measureText('iiii').width;
      const wmw = ctx.measureText('WWWW').width;
      return {
        checked: document.fonts.check("24px 'NotoTestBold'") && document.fonts.check("24px 'NotoTestMono'"),
        wb: Math.round(wb * 100) / 100,
        wmi: Math.round(wmi * 100) / 100,
        wmw: Math.round(wmw * 100) / 100,
        monoEq: Math.abs(wmi - wmw) < 0.01,
      };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && m.monoEq === true && c.monoEq === true && Math.abs(m.wb - c.wb) <= 1.5 && Math.abs(m.wmi - c.wmi) <= 0.5,
  },
  {
    id: 'measure_arabic_joining_marks',
    page: '/measure.html',
    expr: `(async () => {
      await document.fonts.load("24px 'NotoTestArabic'", "مرحبا");
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.direction = 'rtl';
      ctx.font = "24px 'NotoTestArabic'";
      const w1 = ctx.measureText('مرحبا بالعالم').width;
      const w2 = ctx.measureText('مَرْحَبًا').width;
      const w3 = ctx.measureText('الإسلام سلام').width;
      return {
        checked: document.fonts.check("24px 'NotoTestArabic'", "مرحبا"),
        w1: Math.round(w1 * 100) / 100,
        w2: Math.round(w2 * 100) / 100,
        w3: Math.round(w3 * 100) / 100,
      };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && Math.abs(m.w1 - c.w1) <= 1.5 && Math.abs(m.w2 - c.w2) <= 1.5 && Math.abs(m.w3 - c.w3) <= 1.5,
  },
  {
    id: 'measure_hebrew_mixed_digits',
    page: '/measure.html',
    expr: `(async () => {
      await Promise.all([document.fonts.load("24px 'NotoTestHebrew'", "שלום"), document.fonts.load("24px 'NotoTestSans'", "123")]);
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.direction = 'rtl';
      ctx.font = "24px 'NotoTestHebrew', 'NotoTestSans'";
      const w1 = ctx.measureText('שָׁלוֹם').width;
      const w2 = ctx.measureText('שלום 123 בְּרֵאשִׁית').width;
      return { checked: document.fonts.check("24px 'NotoTestHebrew'", "שלום"), w1: Math.round(w1 * 100) / 100, w2: Math.round(w2 * 100) / 100 };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && Math.abs(m.w1 - c.w1) <= 1.5 && Math.abs(m.w2 - c.w2) <= 2.0,
  },
  {
    id: 'measure_devanagari_reordering',
    page: '/measure.html',
    expr: `(async () => {
      await document.fonts.load("24px 'NotoTestDeva'", "नमस्ते");
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.font = "24px 'NotoTestDeva'";
      const w1 = ctx.measureText('नमस्ते किताब').width;
      const w2 = ctx.measureText('कर्म धर्म प्रकाश').width;
      const w3 = ctx.measureText('क्षत्रिय ज्ञान स्त्री').width;
      return { checked: document.fonts.check("24px 'NotoTestDeva'", "नमस्ते"), w1: Math.round(w1 * 100) / 100, w2: Math.round(w2 * 100) / 100, w3: Math.round(w3 * 100) / 100 };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && Math.abs(m.w1 - c.w1) <= 1.5 && Math.abs(m.w2 - c.w2) <= 1.5 && Math.abs(m.w3 - c.w3) <= 1.5,
  },
  {
    id: 'measure_thai_cjk_emoji_zwj',
    page: '/measure.html',
    expr: `(async () => {
      await Promise.all([
        document.fonts.load("24px 'NotoTestThai'", "น้ำ"),
        document.fonts.load("24px 'NotoTestJP'", "日本語"),
        document.fonts.load("24px 'NotoTestEmoji'", "👍"),
      ]);
      await document.fonts.ready;
      const ctx = document.getElementById('c').getContext('2d');
      ctx.font = "24px 'NotoTestThai'";
      const wt = ctx.measureText('น้ำ ภาษาไทย').width;
      ctx.font = "24px 'NotoTestJP'";
      const wj = ctx.measureText('日本語テスト').width;
      ctx.font = "24px 'NotoTestEmoji'";
      const we = ctx.measureText('👨‍👩‍👧‍👦👍').width;
      const we1 = ctx.measureText('👍').width;
      return {
        checked: document.fonts.check("24px 'NotoTestThai'", "น้ำ") && document.fonts.check("24px 'NotoTestJP'", "日本語") && document.fonts.check("24px 'NotoTestEmoji'", "👍"),
        wt: Math.round(wt * 100) / 100,
        wj: Math.round(wj * 100) / 100,
        we: Math.round(we * 100) / 100,
        zwjRatio: Math.round((we / we1) * 100) / 100,
      };
    })()`,
    compare: (m, c) => m.checked === true && c.checked === true && Math.abs(m.wt - c.wt) <= 1.5 && Math.abs(m.wj - c.wj) <= 1.5 && Math.abs(m.we - c.we) <= 2.0 && Math.abs(m.zwjRatio - 2.0) <= 0.05,
  },
  {
    id: 'layout_multiline_wrap_and_script_boxes',
    page: '/layout.html',
    expr: `(async () => {
      await document.fonts.ready;
      const rWrap = document.getElementById('wrap').getBoundingClientRect();
      const rLat = document.getElementById('sp_lat').getBoundingClientRect();
      const rAr = document.getElementById('sp_ar').getBoundingClientRect();
      const rDeva = document.getElementById('sp_deva').getBoundingClientRect();
      const rJp = document.getElementById('sp_jp').getBoundingClientRect();
      return {
        wrapLines: Math.round(rWrap.height / 24),
        latW: Math.round(rLat.width * 10) / 10,
        arW: Math.round(rAr.width * 10) / 10,
        devaW: Math.round(rDeva.width * 10) / 10,
        jpW: Math.round(rJp.width * 10) / 10,
      };
    })()`,
    compare: (m, c) => m.wrapLines === c.wrapLines && Math.abs(m.latW - c.latW) <= 1.5 && Math.abs(m.arW - c.arW) <= 1.5 && Math.abs(m.devaW - c.devaW) <= 1.5 && Math.abs(m.jpW - c.jpW) <= 1.5,
  },
  {
    id: 'range_get_client_rects_subrange_and_multiline',
    page: '/layout.html',
    expr: `(async () => {
      await document.fonts.ready;
      const tn = document.getElementById('rng').firstChild;
      const r1 = document.createRange();
      r1.setStart(tn, 6); r1.setEnd(tn, 11); // "world"
      const b1 = r1.getBoundingClientRect();
      const fullB = document.getElementById('rng').getBoundingClientRect();
      const wrapTn = document.getElementById('wrap').firstChild;
      const r2 = document.createRange();
      r2.setStart(wrapTn, 0); r2.setEnd(wrapTn, wrapTn.data.length);
      const rects2 = r2.getClientRects();
      return {
        subLeftOffset: Math.round((b1.left - fullB.left) * 10) / 10,
        subW: Math.round(b1.width * 10) / 10,
        subLessThanFull: b1.width > 10 && b1.width < fullB.width * 0.5,
        multiLineRects: rects2.length,
      };
    })()`,
    compare: (m, c) => m.subLessThanFull === true && Math.abs(m.subLeftOffset - c.subLeftOffset) <= 2.0 && Math.abs(m.subW - c.subW) <= 2.0 && m.multiLineRects === c.multiLineRects,
  },
  {
    id: 'hit_testing_element_and_caret_from_point',
    page: '/layout.html',
    expr: `(async () => {
      await document.fonts.ready;
      const r1 = document.getElementById('h1').getBoundingClientRect();
      const r2 = document.getElementById('h2').getBoundingClientRect();
      const e1 = document.elementFromPoint(r1.left + r1.width * 0.5, r1.top + r1.height * 0.5);
      const e2 = document.elementFromPoint(r2.left + r2.width * 0.5, r2.top + r2.height * 0.5);
      // Hit near 3rd character of "AAAAAA" (20px monospace -> 12px/char -> x = left + 30px)
      let caretOff = -1;
      if (document.caretPositionFromPoint) {
        const cp = document.caretPositionFromPoint(r1.left + 30, r1.top + 10);
        if (cp) caretOff = cp.offset;
      } else if (document.caretRangeFromPoint) {
        const cr = document.caretRangeFromPoint(r1.left + 30, r1.top + 10);
        if (cr) caretOff = cr.startOffset;
      }
      return {
        hit1: e1 ? e1.id : null,
        hit2: e2 ? e2.id : null,
        h1W: Math.round(r1.width * 10) / 10,
        h2Left: Math.round(r2.left * 10) / 10,
        caretOff,
      };
    })()`,
    compare: (m, c) => m.hit1 === 'h1' && m.hit2 === 'h2' && Math.abs(m.h1W - c.h1W) <= 1.0 && Math.abs(m.h2Left - c.h2Left) <= 1.0 && Math.abs(m.caretOff - c.caretOff) <= 1,
  },
  {
    id: 'invalid_font_rejected_and_cache_invalidation',
    page: '/layout.html',
    customRun: async (cdp, sessionId) => {
      // 1. Test invalid FontFace rejection
      // 2. Test cache invalidation after FontFace load (DynMono -> NotoSansMono)
      // 3. Test cache invalidation after style mutation (fontSize 20px -> 40px)
      // 4. Test cache invalidation after viewport resize (800px -> 160px on #resp)
      const r1 = await evalJs(cdp, sessionId, `(async () => {
        await document.fonts.ready;
        // Invalid font bytes must reject cleanly
        let badRejected = false;
        let badStatus = '';
        try {
          const bad = new FontFace('CorruptFont', new Uint8Array([0xDE, 0xAD, 0xBE, 0xEF, 0, 1, 2, 3]).buffer);
          await bad.load();
        } catch (e) {
          badRejected = true;
        }
        const bad2 = new FontFace('CorruptFont2', new Uint8Array([0, 1, 0, 0, 0, 5]).buffer);
        try { await bad2.loaded; } catch (_) {}
        badStatus = bad2.status;

        // Measure #dyn ("iiiiii") BEFORE DynMono is loaded (uses NotoTestSans: narrow 'i'!)
        const dyn = document.getElementById('dyn');
        const wBefore = dyn.getBoundingClientRect().width;

        // Load NotoSansMono-Regular.ttf under family 'DynMono' and add to document.fonts
        const buf = await (await fetch('/fonts/NotoSansMono-Regular.ttf')).arrayBuffer();
        const ff = new FontFace('DynMono', buf);
        await ff.load();
        document.fonts.add(ff);
        const wAfterFont = dyn.getBoundingClientRect().width;

        // Style mutation: double font-size to 40px
        dyn.style.fontSize = '40px';
        const wAfterStyle = dyn.getBoundingClientRect().width;

        // Measure #resp height at 800px viewport
        const resp = document.getElementById('resp');
        const hWide = resp.getBoundingClientRect().height;
        return {
          badRejected,
          badStatus,
          wBefore: Math.round(wBefore * 10) / 10,
          wAfterFont: Math.round(wAfterFont * 10) / 10,
          wAfterStyle: Math.round(wAfterStyle * 10) / 10,
          hWide: Math.round(hWide * 10) / 10,
        };
      })()`);
      // Viewport resize via CDP -> 160px wide
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 160, height: 600, deviceScaleFactor: 1, mobile: false }, sessionId);
      const hNarrow = await evalJs(cdp, sessionId, `Math.round(document.getElementById('resp').getBoundingClientRect().height * 10) / 10`);
      return { ...r1, hNarrow, grewOnResize: hNarrow > r1.hWide * 2 };
    },
    compare: (m, c) =>
      m.badRejected === true && m.badStatus === 'error'
      && Math.abs(m.wBefore - c.wBefore) <= 1.5
      && Math.abs(m.wAfterFont - c.wAfterFont) <= 1.5
      && m.wAfterFont > m.wBefore * 1.8
      && Math.abs(m.wAfterStyle - c.wAfterStyle) <= 2.0
      && Math.abs(m.wAfterStyle - m.wAfterFont * 2.0) <= 1.0
      && m.grewOnResize === true && c.grewOnResize === true
      && Math.abs(m.hNarrow - c.hNarrow) <= 24.5,
  },
  {
    id: 'text_align_ltr_and_rtl_parity',
    page: '/text_align.html',
    expr: `(async () => {
      await document.fonts.ready;
      const ids = ['s-ls', 's-ll', 's-lc', 's-lr', 's-le', 's-rs', 's-rl', 's-rc', 's-rr', 's-re', 'ib', 'ib-in', 'br1', 'br2', 'br-in-span', 'br-in-a', 'wrap-c', 'wrap-r', 'wrap-sib1', 'wrap-sib2', 'br-ib-in'];
      const out = {};
      for (const id of ids) {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        out[id] = { l: Math.round(r.left * 10) / 10, r: Math.round(r.right * 10) / 10, w: Math.round(r.width * 10) / 10 };
      }
      // Verify Range.getBoundingClientRect matches aligned text runs (LTR center + RTL end + RTL start)
      for (const id of ['s-lc', 's-rs', 's-re']) {
        const tn = document.getElementById(id).firstChild;
        const rg = document.createRange();
        rg.setStart(tn, 0); rg.setEnd(tn, tn.data.length);
        const rr = rg.getBoundingClientRect();
        out['rng_' + id] = { l: Math.round(rr.left * 10) / 10, r: Math.round(rr.right * 10) / 10 };
      }
      // Verify per-line rects for <br> inside <span> (center), <a> (right), and RTL <span> (center/start)
      const textRangeRect = (tn) => {
        const rg = document.createRange();
        rg.setStart(tn, 0); rg.setEnd(tn, tn.data.length);
        const rr = rg.getBoundingClientRect();
        return { l: Math.round(rr.left * 10) / 10, r: Math.round(rr.right * 10) / 10, w: Math.round(rr.width * 10) / 10 };
      };
      for (const id of ['br-in-span', 'br-in-a', 'rtl-br-c', 'rtl-br-s']) {
        const el = document.getElementById(id);
        out[id + '_l1'] = textRangeRect(el.childNodes[0]);
        out[id + '_l2'] = textRangeRect(el.childNodes[2]);
      }
      // Verify per-line rects for soft-wrapped text where line 2 is wider than line 1
      for (const id of ['wrap-c', 'wrap-r']) {
        const tn = document.getElementById(id).firstChild;
        const rg = document.createRange();
        rg.setStart(tn, 0); rg.setEnd(tn, tn.data.length);
        const crs = Array.from(rg.getClientRects()).map(rr => ({
          l: Math.round(rr.left * 10) / 10,
          r: Math.round(rr.right * 10) / 10,
          w: Math.round(rr.width * 10) / 10,
        }));
        out[id + '_lines'] = crs;
      }
      // Verify getComputedStyle().textAlign and hit-testing on centered/right-aligned spans
      out.cs = {
        s: getComputedStyle(document.getElementById('d-ls')).textAlign,
        l: getComputedStyle(document.getElementById('d-ll')).textAlign,
        c: getComputedStyle(document.getElementById('d-lc')).textAlign,
        r: getComputedStyle(document.getElementById('d-lr')).textAlign,
        e: getComputedStyle(document.getElementById('d-le')).textAlign,
      };
      const rc = document.getElementById('s-lc').getBoundingClientRect();
      const rr = document.getElementById('s-rs').getBoundingClientRect();
      const rba = document.getElementById('br-in-a').getBoundingClientRect();
      const hitC = document.elementFromPoint(rc.left + rc.width * 0.5, rc.top + rc.height * 0.5);
      const hitR = document.elementFromPoint(rr.left + rr.width * 0.5, rr.top + rr.height * 0.5);
      const hitA1 = document.elementFromPoint(out['br-in-a_l1'].l + out['br-in-a_l1'].w * 0.5, rba.top + 10);
      out.hitC = hitC ? hitC.id : null;
      out.hitR = hitR ? hitR.id : null;
      out.hitA1 = hitA1 ? hitA1.id : null;
      return out;
    })()`,
    compare: (m, c) => {
      const ids = ['s-ls', 's-ll', 's-lc', 's-lr', 's-le', 's-rs', 's-rl', 's-rc', 's-rr', 's-re', 'ib', 'ib-in', 'br1', 'br2', 'br-in-span', 'br-in-a', 'wrap-c', 'wrap-r', 'wrap-sib1', 'wrap-sib2', 'br-ib-in'];
      for (const id of ids) {
        if (Math.abs(m[id].l - c[id].l) > 2.0 || Math.abs(m[id].r - c[id].r) > 2.0) return false;
      }
      for (const id of ['rng_s-lc', 'rng_s-rs', 'rng_s-re']) {
        if (Math.abs(m[id].l - c[id].l) > 2.0 || Math.abs(m[id].r - c[id].r) > 2.0) return false;
      }
      for (const id of ['br-in-span', 'br-in-a', 'rtl-br-c', 'rtl-br-s']) {
        for (const suf of ['_l1', '_l2']) {
          const k = id + suf;
          if (Math.abs(m[k].l - c[k].l) > 2.0 || Math.abs(m[k].r - c[k].r) > 2.0) return false;
        }
      }
      for (const id of ['wrap-c', 'wrap-r']) {
        const ml = m[id + '_lines'], cl = c[id + '_lines'];
        if (!Array.isArray(ml) || !Array.isArray(cl) || ml.length !== 2 || cl.length !== 2) return false;
        for (let i = 0; i < 2; i++) {
          if (Math.abs(ml[i].l - cl[i].l) > 2.0 || Math.abs(ml[i].r - cl[i].r) > 2.0) return false;
        }
      }
      return m.cs.s === c.cs.s && m.cs.l === c.cs.l && m.cs.c === c.cs.c && m.cs.r === c.cs.r && m.cs.e === c.cs.e
        && m.hitC === 's-lc' && m.hitR === 's-rs' && m.hitA1 === 'br-in-a';
    },
  },
  {
    id: 'rendering_inline_space_center_and_links_parity',
    page: '/rendering_defaults.html',
    expr: `(async () => {
      await document.fonts.ready;
      const rectOf = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { l: Math.round(r.left * 10) / 10, r: Math.round(r.right * 10) / 10, w: Math.round(r.width * 10) / 10 };
      };
      const rangeOf = (tn, s, e) => {
        const rg = document.createRange();
        rg.setStart(tn, s); rg.setEnd(tn, e);
        const rr = rg.getBoundingClientRect();
        return { l: Math.round(rr.left * 10) / 10, r: Math.round(rr.right * 10) / 10, w: Math.round(rr.width * 10) / 10 };
      };
      const spTail = document.getElementById('sp-tail');
      const spDup = document.getElementById('sp-dup');
      return {
        stA: rectOf('st-a'),
        stTailWord: rangeOf(spTail.childNodes[1], 1, 5), // "tail" after leading space
        ssA: rectOf('ss-a'),
        ssB: rectOf('ss-b'),
        sdTailWord: rangeOf(spDup.childNodes[1], 1, 5),  // collapsed single space
        cenSp: rectOf('cen-sp'),
        cenBlk: rectOf('cen-blk'),
        alnSp: rectOf('aln-sp'),
        alnOvr: rectOf('aln-ovr'),
        hnTbl: rectOf('hn-tbl'),
        hnSp: rectOf('hn-sp'),
        hnThSp: rectOf('hn-th-sp'),
        hnTdTa: getComputedStyle(document.getElementById('hn-td')).textAlign,
        alnTbl: rectOf('aln-tbl'),
        alnTdSp: rectOf('aln-td-sp'),
        alnTdTa: getComputedStyle(document.getElementById('aln-td')).textAlign,
        cssTbl: rectOf('css-tbl'),
        cssTdSp: rectOf('css-td-sp'),
        cssTdTa: getComputedStyle(document.getElementById('css-td')).textAlign,
        ovrTbl: rectOf('ovr-tbl'),
        ovrTdSp: rectOf('ovr-td-sp'),
        ovrTdTa: getComputedStyle(document.getElementById('ovr-td')).textAlign,
        thSp: rectOf('th-sp'),
        tdSp: rectOf('td-sp'),
        thBoldWeight: getComputedStyle(document.getElementById('th-bold')).fontWeight,
        btnSp: rectOf('btn-sp'),
        aDefColor: getComputedStyle(document.getElementById('a-def')).color,
        aDefDecor: getComputedStyle(document.getElementById('a-def')).textDecorationLine,
        aNoHrefColor: getComputedStyle(document.getElementById('a-nohref')).color,
        aNoHrefDecor: getComputedStyle(document.getElementById('a-nohref')).textDecorationLine,
        aPlainColor: getComputedStyle(document.getElementById('a-plain')).color,
        aPlainDecor: getComputedStyle(document.getElementById('a-plain')).textDecorationLine,
      };
    })()`,
    compare: (m, c) => {
      const boxKeys = [
        'stA', 'stTailWord', 'ssA', 'ssB', 'sdTailWord', 'cenSp', 'cenBlk', 'alnSp', 'alnOvr',
        'hnTbl', 'hnSp', 'hnThSp', 'alnTbl', 'alnTdSp', 'cssTbl', 'cssTdSp', 'ovrTbl', 'ovrTdSp',
        'thSp', 'tdSp', 'btnSp',
      ];
      for (const k of boxKeys) {
        if (Math.abs(m[k].l - c[k].l) > 2.0 || Math.abs(m[k].r - c[k].r) > 2.0) return false;
      }
      // Explicitly ensure "tail" starts strictly after "here" with a space gap (> 2px)
      if (m.stTailWord.l <= m.stA.r + 2.0) return false;
      // Tables inside <center> / align="center" are centered as blocks, while their <td> text resets to start.
      if (m.hnTbl.l < 90 || m.hnSp.l > m.hnTbl.l + 4) return false;
      if (m.alnTbl.l < 90 || m.alnTdSp.l > m.alnTbl.l + 4) return false;
      return m.thBoldWeight === c.thBoldWeight
        && m.hnTdTa === c.hnTdTa && m.alnTdTa === c.alnTdTa && m.cssTdTa === c.cssTdTa && m.ovrTdTa === c.ovrTdTa
        && m.aDefColor === c.aDefColor && m.aDefDecor === c.aDefDecor
        && m.aNoHrefColor === c.aNoHrefColor && m.aNoHrefDecor === c.aNoHrefDecor
        && m.aPlainColor === c.aPlainColor && m.aPlainDecor === c.aPlainDecor;
    },
  },
];

const { srv, baseUrl } = await startFixtureServer();
let marrow = null, chrome = null;
try {
  marrow = await launchMarrow(marrowdBin);
  chrome = await launchChrome(chromiumBin);

  const runCases = onlyCase ? CASES.filter(c => c.id === onlyCase) : CASES;
  const results = [];
  let passed = 0, failed = 0;

  for (const tc of runCases) {
    const url = `${baseUrl}${tc.page}`;
    const mt = await openTab(marrow.cdp, url);
    const ct = await openTab(chrome.cdp, url);
    let mVal = null, cVal = null, err = null, ok = false;
    try {
      if (tc.customRun) {
        mVal = await tc.customRun(marrow.cdp, mt.sessionId);
        cVal = await tc.customRun(chrome.cdp, ct.sessionId);
      } else {
        mVal = await evalJs(marrow.cdp, mt.sessionId, tc.expr);
        cVal = await evalJs(chrome.cdp, ct.sessionId, tc.expr);
      }
      ok = tc.compare(mVal, cVal);
    } catch (e) {
      err = String(e.message || e);
    }
    await marrow.cdp.send('Target.disposeBrowserContext', { browserContextId: mt.browserContextId }).catch(() => {});
    await chrome.cdp.send('Target.disposeBrowserContext', { browserContextId: ct.browserContextId }).catch(() => {});
    if (ok) passed++; else failed++;
    results.push({ id: tc.id, pass: ok, marrow: mVal, chromium: cVal, error: err });
    console.log(`${ok ? 'MATCH' : 'FAIL '} ${tc.id}`);
    if (!ok) {
      console.log('  marrow  :', JSON.stringify(mVal));
      console.log('  chromium:', JSON.stringify(cVal));
      if (err) console.log('  error   :', err);
    }
  }

  const report = {
    suite: 'marrow_shape_parity',
    timestamp: new Date().toISOString(),
    platform: `${process.platform}/${process.arch}`,
    fontsDir,
    candidate: { role: marrow.role, binary: marrow.binary, realpath: marrow.realpath, sha256: marrow.sha256, pid: marrow.pid, version: marrow.version },
    reference: { role: chrome.role, binary: chrome.binary, realpath: chrome.realpath, sha256: chrome.sha256, pid: chrome.pid, version: chrome.version },
    passed, failed, total: runCases.length,
    cases: results,
  };
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  }
  console.log(`\nSHAPE PARITY SUMMARY: ${passed}/${runCases.length} MATCH, ${failed} FAILED`);
  if (failed > 0) process.exitCode = 1;
} finally {
  if (marrow) await marrow.stop();
  if (chrome) await chrome.stop();
  srv.close();
}
