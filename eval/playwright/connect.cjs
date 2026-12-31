// Worker-scoped Playwright `browser` fixture connecting via CDP (`connectOverCDP`)
// to either Headless Chrome (control) or Marrow Tier-2-only `marrowd` (no Tier 3,
// no auto-escalate).
//
// Pattern adapted from context-dot-dev/blood-browser tests/suites/connect.cjs:
// MIT License — Copyright (c) 2026 Context.dev and Blood Browser contributors.
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function parseMarrowCdpFile(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return '';
  if (txt.startsWith('ws://')) return txt;
  try {
    const u = new URL(txt);
    const cleanPath = u.pathname.replace(/\/json(?:\/(?:list|version))?\/?$/, '').replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '/') return '';
    const hostPort = u.port ? `${u.hostname}:${u.port}` : u.hostname;
    return `ws://${hostPort}${cleanPath}/devtools/browser/marrow`;
  } catch {
    return '';
  }
}

function waitFileNonEmpty(filePath, child, timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    let stderrBuf = '';
    if (child.stderr) {
      child.stderr.on('data', d => { stderrBuf = (stderrBuf + d.toString('utf8')).slice(-2000); });
    }
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (err) reject(err);
      else resolve(val);
    };
    child.once('error', err => finish(err));
    child.once('exit', (code, sig) => finish(new Error(`marrowd exited early (code=${code}, sig=${sig}): ${stderrBuf}`)));
    const timer = setInterval(() => {
      try {
        if (fs.existsSync(filePath)) {
          const ws = parseMarrowCdpFile(fs.readFileSync(filePath, 'utf8'));
          if (ws) {
            finish(null, ws);
            return;
          }
        }
      } catch {}
      if (Date.now() - start > timeoutMs) {
        finish(new Error(`marrowd did not write CDP endpoint within ${timeoutMs}ms: ${stderrBuf}`));
      }
    }, 20);
  });
}

function readChromeEndpoint(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => {
      finish(new Error(`chrome did not emit DevTools URL within ${timeoutMs}ms: ${stderrBuf}`));
    }, timeoutMs);
    child.once('error', err => finish(err));
    child.once('exit', (code, sig) => finish(new Error(`chrome exited early (code=${code}, sig=${sig}): ${stderrBuf}`)));
    readline.createInterface({ input: child.stderr }).on('line', line => {
      stderrBuf = (stderrBuf + line + '\n').slice(-2000);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(line);
      if (match) finish(null, match[1]);
    });
  });
}

module.exports = [async ({ playwright }, use) => {
  const engine = process.env.MARROW_PW_ENGINE || 'chrome';
  // Keep temp path short (/tmp/mpw-*) so macOS Unix sockets stay < 104 bytes.
  const dir = fs.mkdtempSync('/tmp/mpw-');
  fs.chmodSync(dir, 0o700);
  let child = null;

  try {
    let endpoint = '';
    if (engine === 'marrow') {
      const marrowdBin = process.env.MARROW_DAEMON_BIN;
      if (!marrowdBin || !fs.existsSync(marrowdBin)) {
        throw new Error(`MARROW_DAEMON_BIN not found: ${marrowdBin || '(unset)'}`);
      }
      const cdpPort = await getFreePort();
      const sock = path.join(dir, 'm.sock');
      const vault = path.join(dir, 'v.db');
      const cdpFile = `${sock}.cdp`;
      const env = {
        PATH: process.env.PATH,
        HOME: dir,
        LANG: 'C.UTF-8',
        TZ: 'UTC',
        MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex'),
      };
      // Strictly Tier-2 only: NO --tier3-bin, NO --tier3-cdp, NO --auto-escalate.
      child = spawn(
        marrowdBin,
        ['--socket', sock, '--vault', vault, '--cdp-port', String(cdpPort), '--threads', '2', '--max-workers', '8'],
        { env, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      endpoint = await waitFileNonEmpty(cdpFile, child, 15000);
    } else {
      const chromeBin = process.env.CHROME_BIN || process.env.CRPATH;
      if (!chromeBin || !fs.existsSync(chromeBin)) {
        throw new Error(`CHROME_BIN not found: ${chromeBin || '(unset)'}`);
      }
      const args = [
        '--headless',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--use-mock-keychain',
        '--password-store=basic',
        '--remote-debugging-port=0',
        `--user-data-dir=${dir}`,
        'about:blank',
      ];
      child = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      endpoint = await readChromeEndpoint(child, 15000);
    }

    const browser = await playwright.chromium.connectOverCDP(endpoint, { timeout: 15000 });
    try {
      await use(browser);
    } finally {
      try { await browser.close(); } catch {}
    }
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch {}
    }
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
}, { scope: 'worker', timeout: 30000 }];
