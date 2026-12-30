#!/usr/bin/env node
// Captures tools/verify/fixtures/multilingual_comparison.html in both Marrow Tier 2
// and pinned Chrome via CDP Page.captureScreenshot using identical static OFL 1.1 Noto
// fonts, then composites them into a single lossless side-by-side PNG.
//
// Usage:
//   node tools/verify/render_multilingual_comparison.mjs \
//     [--marrowd ./build/marrowd] \
//     [--chromium "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] \
//     [--fonts ~/.marrow-four-libs/fonts] \
//     [--out assets/marrow-vs-chrome-multilingual.png]

import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');

const argv = process.argv.slice(2);
const getArg = (flag, def = '') => {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};

const defaultChrome = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell';

const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const chromeBin = getArg('--chromium', process.env.CHROMIUM || defaultChrome);
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const pagePath = resolve(getArg('--page', resolve(__dirname, 'fixtures/multilingual_comparison.html')));
const finalAsset = resolve(getArg('--out', resolve(repoDir, 'assets/marrow-vs-chrome-multilingual.png')));

mkdirSync(dirname(finalAsset), { recursive: true });

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));

const PAGE_HTML = readFileSync(pagePath, 'utf8');
const FONT_FILES = [
  'NotoSans-Regular.ttf',
  'NotoSans-Bold.ttf',
  'NotoSansArabic-Regular.ttf',
  'NotoSansDevanagari-Regular.ttf',
  'NotoSansJP-Regular.ttf',
  'NotoEmoji-Regular.ttf',
];
const FONTS = Object.fromEntries(FONT_FILES.map(f => [f, readFileSync(join(fontsDir, f))]));

let marrowPngB64 = '';
let chromePngB64 = '';
let chromeLabel = 'Google Chrome';

const srv = createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname.startsWith('/fonts/')) {
    const f = u.pathname.slice('/fonts/'.length);
    if (FONTS[f]) {
      res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store' });
      res.end(FONTS[f]);
      return;
    }
  }
  if (u.pathname === '/compose') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><style>
      @font-face { font-family: 'CompBold'; src: url('/fonts/NotoSans-Bold.ttf') format('truetype'); }
      @font-face { font-family: 'CompSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); }
      * { box-sizing: border-box; }
      body {
        margin: 0; padding: 20px; background: #0b1120; color: #f8fafc;
        font-family: 'CompSans', -apple-system, sans-serif; width: 1344px; height: 576px; overflow: hidden;
      }
      .grid { display: flex; gap: 24px; }
      .panel {
        width: 640px; background: #1e293b; border: 1px solid #334155; border-radius: 10px; overflow: hidden;
        box-shadow: 0 10px 28px rgba(0,0,0,0.45);
      }
      .bar {
        display: flex; justify-content: space-between; align-items: center;
        padding: 10px 16px; background: #0f172a; border-bottom: 1px solid #334155;
      }
      .title { font-family: 'CompBold', sans-serif; font-size: 14px; color: #f8fafc; }
      img { display: block; width: 640px; height: 480px; }
      .foot {
        margin-top: 12px; text-align: center; font-size: 12px; color: #94a3b8;
      }
    </style></head><body>
      <div class="grid">
        <div class="panel">
          <div class="bar">
            <span class="title">Marrow Tier 2 — Pure-Blood Intl / Encoding / Shape / Raster (zero Chromium)</span>
          </div>
          <img src="data:image/png;base64,${marrowPngB64}" />
        </div>
        <div class="panel">
          <div class="bar">
            <span class="title">${chromeLabel} — Skia / HarfBuzz / ICU</span>
          </div>
          <img src="data:image/png;base64,${chromePngB64}" />
        </div>
      </div>
      <div class="foot">Identical HTML, CSS, JavaScript &amp; static Regular OFL 1.1 Noto fonts (NotoSans, NotoSansArabic, NotoSansDevanagari, NotoSansJP, NotoEmoji) rendered at 640×480 via CDP Page.captureScreenshot</div>
    </body></html>`);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE_HTML);
});

await new Promise(r => srv.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${srv.address().port}`;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function captureEngine(launchFn, url, vw, vh) {
  const eng = await launchFn();
  try {
    const { browserContextId } = await eng.cdp.send('Target.createBrowserContext', {});
    const { targetId } = await eng.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await eng.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await eng.cdp.send('Page.enable', {}, sessionId);
    await eng.cdp.send('Runtime.enable', {}, sessionId);
    await eng.cdp.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false }, sessionId);
    await eng.cdp.navigate(url, sessionId);
    if (url === `${baseUrl}/`) {
      await eng.cdp.send('Runtime.evaluate', { expression: 'window.__READY', awaitPromise: true, returnByValue: true }, sessionId);
    } else {
      await eng.cdp.send('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true, returnByValue: true }, sessionId);
    }
    await sleep(150);
    const sh = await eng.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    return { png: Buffer.from(sh.data, 'base64'), version: eng.version || '' };
  } finally {
    await eng.stop();
  }
}

async function launchMarrow() {
  const wd = mkdtempSync(join(tmpdir(), 'marrow-sbs-'));
  const socket = join(wd, 'm.sock');
  const port = await getFreePort();
  const proc = spawnTracked(marrowdBin, ['--socket', socket, '--vault', join(wd, 'v.db'), '--cdp-port', String(port)], {
    PATH: process.env.PATH, HOME: wd, MARROW_MASTER_KEY: randomBytes(32).toString('hex'), LANG: 'C.UTF-8', TZ: 'UTC',
  });
  const cdpFile = `${socket}.cdp`;
  for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(5);
  if (!existsSync(cdpFile)) throw new Error(`marrowd failed: ${proc.err}`);
  const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
  const token = cdpUrl.pathname.split('/')[1];
  const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  return {
    cdp,
    version: ver.Browser || 'Marrow/0.1',
    stop: async () => { cdp.close(); await killTree([proc]); rmSync(wd, { recursive: true, force: true }); },
  };
}

async function launchChrome() {
  const wd = mkdtempSync(join(tmpdir(), 'chrome-sbs-'));
  const port = await getFreePort();
  const proc = spawnTracked(chromeBin, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--use-mock-keychain', '--password-store=basic', '--disable-background-networking', '--disable-extensions',
    `--remote-debugging-port=${port}`, `--user-data-dir=${wd}`, 'about:blank',
  ], { PATH: process.env.PATH, HOME: wd, LANG: 'C.UTF-8', TZ: 'UTC' });
  let ver = null;
  for (let i = 0; i < 300; i++) {
    try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch {}
    await sleep(25);
  }
  if (!ver) throw new Error(`chrome failed: ${proc.err}`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  return {
    cdp,
    version: ver.Browser || 'Chrome',
    stop: async () => { cdp.close(); await killTree([proc]); rmSync(wd, { recursive: true, force: true }); },
  };
}

try {
  const mCap = await captureEngine(launchMarrow, `${baseUrl}/`, 640, 480);
  marrowPngB64 = mCap.png.toString('base64');
  console.log('Captured Marrow PNG:', mCap.png.length, 'bytes');

  const cCap = await captureEngine(launchChrome, `${baseUrl}/`, 640, 480);
  chromePngB64 = cCap.png.toString('base64');
  const major = (cCap.version.match(/Chrome\/(\d+)/) || [])[1];
  chromeLabel = major ? `Google Chrome ${major}` : 'Google Chrome';
  console.log('Captured Chrome PNG:', cCap.png.length, 'bytes', `(${cCap.version})`);

  const sbs = await captureEngine(launchChrome, `${baseUrl}/compose`, 1344, 576);
  writeFileSync(finalAsset, sbs.png);
  console.log('Wrote side-by-side PNG:', finalAsset, sbs.png.length, 'bytes');
} finally {
  srv.close();
}
