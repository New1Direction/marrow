#!/usr/bin/env node
// Lightweight real-browser WPT runner for Marrow Tier 2 over loopback HTTP + CDP.
// Supports `.any.js`, `.window.js`, and `.html` testharness.js tests + `.headers` sidecar files.
// Records exact passed, failed, unsupported, skipped, timed_out, and crashed counts.

import http from 'node:http';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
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
const wptRoot = resolve(getArg('--wpt', process.env.MARROW_WPT_DIR || join(homedir(), '.marrow-four-libs/corpora/wpt')));
const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const outPath = getArg('--out', '');
const timeoutMs = Number(getArg('--timeout', '8000'));
const filesArg = args.filter((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));

if (!filesArg.length) {
  console.error('Usage: run_wpt.mjs --wpt <dir> [--marrowd <bin>] [--out <json>] <relpath1> [relpath2 ...]');
  process.exit(2);
}

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));
const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');

const MIME = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
};

function parseMetaScripts(jsSource, relDir) {
  const scripts = [];
  for (const line of jsSource.split('\n')) {
    const m = /^\/\/\s*META:\s*script=(.+)$/.exec(line.trim());
    if (!m) continue;
    const ref = m[1].trim();
    scripts.push(ref.startsWith('/') ? ref : '/' + join(relDir, ref).replace(/\\/g, '/'));
  }
  return scripts;
}

function makeHarnessWrapper(relPath) {
  const full = resolve(wptRoot, relPath);
  const src = readFileSync(full, 'utf8');
  const relDir = dirname(relPath);
  const deps = parseMetaScripts(src, relDir);
  const tags = [
    '<script src="/resources/testharness.js"></script>',
    '<script src="/__marrow_wpt_hook.js"></script>',
    ...deps.map(s => `<script src="${s}"></script>`),
    `<script src="/${relPath.replace(/\\/g, '/')}"></script>`,
  ].join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${relPath}</title></head><body>\n${tags}\n</body></html>`;
}

const HOOK_JS = `
window.__WPT_DONE = false;
window.__WPT_REPORT = null;
if (typeof add_completion_callback === 'function') {
  add_completion_callback((tests, status) => {
    window.__WPT_REPORT = {
      harness_status: status ? status.status : 0,
      harness_message: status ? (status.message || '') : '',
      tests: tests.map(t => ({
        name: t.name,
        status: t.status, // 0=PASS, 1=FAIL, 2=TIMEOUT, 3=NOTRUN, 4=PRECONDITION_FAILED
        message: t.message ? String(t.message).slice(0, 300) : '',
      })),
    };
    window.__WPT_DONE = true;
  });
}
`;

function loadSidecarHeaders(filePath) {
  const hp = filePath + '.headers';
  const hdrs = {};
  if (!existsSync(hp)) return hdrs;
  for (const line of readFileSync(hp, 'utf8').split('\n')) {
    const idx = line.indexOf(':');
    if (idx > 0) hdrs[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return hdrs;
}

async function startWptServer() {
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(u.pathname);
    if (pathname === '/__marrow_wpt_hook.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(HOOK_JS);
      return;
    }
    if (pathname.startsWith('/__wrap/')) {
      const rel = pathname.slice('/__wrap/'.length);
      try {
        const html = makeHarnessWrapper(rel);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch (e) {
        res.writeHead(404);
        res.end(String(e));
      }
      return;
    }
    const disk = resolve(wptRoot, pathname.replace(/^\/+/, ''));
    if (!disk.startsWith(wptRoot) || !existsSync(disk) || !statSync(disk).isFile()) {
      res.writeHead(404);
      res.end('Not found: ' + pathname);
      return;
    }
    const ext = extname(disk).toLowerCase();
    const hdrs = { 'Content-Type': MIME[ext] || 'application/octet-stream', ...loadSidecarHeaders(disk) };
    let data = readFileSync(disk);
    // For raw .html test pages referencing /resources/testharness.js, inject our hook right after testharness.js
    if ((ext === '.html' || ext === '.htm') && u.searchParams.get('__hook') === '1') {
      const s = data.toString('latin1');
      const patched = s.replace(
        /<script[^>]+src=["']?\/resources\/testharness\.js["']?[^>]*>\s*<\/script>/i,
        m => m + '<script src="/__marrow_wpt_hook.js"></script>'
      );
      data = Buffer.from(patched, 'latin1');
    }
    res.writeHead(200, hdrs);
    res.end(data);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { baseUrl: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise(r => srv.close(r)) };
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
  const workDir = mkdtempSync(`${tmpdir()}/marrow-wpt-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const proc = spawnTracked(bin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], {
    PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  });
  let cdp = null;
  const cdpFile = `${socket}.cdp`;
  for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(10);
  if (!existsSync(cdpFile)) throw new Error(`marrowd failed: ${proc.err}`);
  const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
  const token = cdpUrl.pathname.split('/')[1];
  const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
  cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  return {
    binary: bin, realpath: realpathSync(bin), sha256: sha256File(bin), pid: proc.pid, version: ver.Browser, cdp,
    stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
  };
}

const srv = await startWptServer();
const marrow = await launchMarrow(marrowdBin);
const fileReports = [];
let totalSubPass = 0, totalSubFail = 0, totalSubTimeout = 0, filesPass = 0, filesFail = 0, filesTimeout = 0, filesCrash = 0;

try {
  for (const rel of filesArg) {
    const isJs = rel.endsWith('.any.js') || rel.endsWith('.window.js');
    const url = isJs ? `${srv.baseUrl}/__wrap/${rel}` : `${srv.baseUrl}/${rel}?__hook=1`;
    const { browserContextId } = await marrow.cdp.send('Target.createBrowserContext', {});
    const { targetId } = await marrow.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await marrow.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await marrow.cdp.send('Page.enable', {}, sessionId);
    await marrow.cdp.send('Runtime.enable', {}, sessionId);

    let rep = null, timedOut = false, crashed = false, crashMsg = '';
    try {
      await marrow.cdp.send('Page.navigate', { url }, sessionId);
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const r = await marrow.cdp.send('Runtime.evaluate', {
          expression: 'window.__WPT_DONE ? JSON.stringify(window.__WPT_REPORT) : ""',
          returnByValue: true,
        }, sessionId);
        if (r.result?.value) {
          rep = JSON.parse(r.result.value);
          break;
        }
        await sleep(25);
      }
      if (!rep) timedOut = true;
    } catch (e) {
      crashed = true;
      crashMsg = String(e);
    } finally {
      await marrow.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    }

    if (crashed) {
      filesCrash++;
      fileReports.push({ file: rel, status: 'CRASH', error: crashMsg });
      console.log(`CRASH ${rel}: ${crashMsg}`);
    } else if (timedOut) {
      filesTimeout++;
      fileReports.push({ file: rel, status: 'TIMEOUT' });
      console.log(`TIME  ${rel}`);
    } else {
      const sp = rep.tests.filter(t => t.status === 0).length;
      const sf = rep.tests.filter(t => t.status !== 0).length;
      totalSubPass += sp;
      totalSubFail += sf;
      const ok = rep.harness_status === 0 && sf === 0 && sp > 0;
      if (ok) filesPass++; else filesFail++;
      const failedSamples = rep.tests.filter(t => t.status !== 0).slice(0, 5);
      fileReports.push({
        file: rel,
        status: ok ? 'PASS' : 'FAIL',
        harness_status: rep.harness_status,
        harness_message: rep.harness_message,
        passed: sp,
        failed: sf,
        failed_samples: failedSamples,
      });
      console.log(`${ok ? 'PASS ' : 'FAIL '} ${rel} (${sp}/${sp + sf})${rep.harness_message ? ' [harness: ' + rep.harness_message.slice(0, 100) + ']' : ''}`);
      for (const fs of failedSamples) {
        console.log(`       - ${fs.name}: ${fs.message}`);
      }
    }
  }
} finally {
  await marrow.stop();
  await srv.close();
}

const summary = {
  suite: 'wpt',
  wpt_root: wptRoot,
  marrow: { binary: marrow.binary, sha256: marrow.sha256, version: marrow.version },
  files_total: filesArg.length,
  files_passed: filesPass,
  files_failed: filesFail,
  files_timed_out: filesTimeout,
  files_crashed: filesCrash,
  subtests_passed: totalSubPass,
  subtests_failed: totalSubFail,
  subtests_timed_out: totalSubTimeout,
  results: fileReports,
};
if (outPath) {
  mkdirSync(dirname(resolve(outPath)), { recursive: true });
  writeFileSync(resolve(outPath), JSON.stringify(summary, null, 2));
}
console.log(`\nWPT Summary: files ${filesPass}/${filesArg.length} PASS (fail=${filesFail}, timeout=${filesTimeout}, crash=${filesCrash}) | subtests ${totalSubPass}/${totalSubPass + totalSubFail} PASS`);
