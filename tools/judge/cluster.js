// Phase 7 Track 3 Verification Gate:
//  1. Fail-closed remote RPC startup validation (TLS + >=24-char Bearer token + 0600 token file)
//  2. BoringSSL TLS + Bearer RPC (persistent multiplexed stream + HTTP/1.1 POST /rpc)
//  3. Strict mTLS (--tls-client-ca): valid cert passes, missing/rogue cert rejected at handshake
//  4. CLI + @marrow/sdk (16-way concurrent over 1 TLS stream) + marrow-browser Python sync & async
//  5. Cross-daemon AES-256-GCM portable profile export/import (Pod A -> Pod B, distinct master keys)
//     preserving HttpOnly/SameSite cookies, localStorage, sessionStorage, IndexedDB & durable checkpoints,
//     with mode 0600, 0 plaintext leaks, 1-bit tamper & wrong-passphrase fail-closed, and lease/spec guards.
//
// usage: node tools/judge/cluster.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const tls = require('tls');
const { pathToFileURL } = require('url');

const [dir] = process.argv.slice(2);
const root = path.resolve(__dirname, '../..');
const marrowdBin = path.join(root, 'build/marrowd');
const marrowBin = path.join(root, 'build/marrow');

const KEY_A = 'pod-a-distinct-master-key-111111';
const KEY_B = 'pod-b-completely-different-99999';
const AUTH_TOKEN_A = 'marrow-cluster-bearer-token-podA-88442211';
const AUTH_TOKEN_B = 'marrow-cluster-bearer-token-podB-77335599';
const WRONG_TOKEN = 'marrow-cluster-wrong-bearer-token-00000000';
const BUNDLE_KEY = 'portable-export-passphrase-cluster-2026!';
const WRONG_BUNDLE_KEY = 'wrong-portable-passphrase-cluster-00000!';
const DAEMON_LOCAL_BUNDLE_KEY = 'daemon-local-bundle-key-allowlist-2026!';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = typeof want === 'string' ? want : JSON.stringify(want);
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) {
    ok++;
    console.log(`ok   ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pickFreePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const port = s.address().port;
    s.close(() => resolve(port));
  });
});

const runCmd = (bin, args, env = {}, input = undefined) => {
  const r = spawnSync(bin, args, {
    encoding: 'utf8',
    timeout: 25000,
    input,
    env: { ...process.env, ...env },
  });
  return {
    code: r.status,
    out: (r.stdout || '').trim(),
    err: (r.stderr || '').trim(),
    json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })(),
    errJson: (() => { try { return JSON.parse(r.stderr); } catch { return null; } })(),
  };
};

const runCmdAsync = (bin, args, env = {}, input = undefined) => new Promise(resolve => {
  const proc = spawn(bin, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  let out = '';
  let err = '';
  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', d => { out += d; });
  proc.stderr.on('data', d => { err += d; });
  if (input !== undefined) proc.stdin.write(input);
  proc.stdin.end();
  const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 25000);
  proc.on('exit', code => {
    clearTimeout(timer);
    const so = out.trim();
    const se = err.trim();
    resolve({
      code,
      out: so,
      err: se,
      json: (() => { try { return JSON.parse(so); } catch { return null; } })(),
      errJson: (() => { try { return JSON.parse(se); } catch { return null; } })(),
    });
  });
});

// Generate ephemeral PKI: Test CA, Server cert (localhost + 127.0.0.1), Valid Client cert, Rogue Client cert.
function generatePKI(pkiDir) {
  fs.mkdirSync(pkiDir, { recursive: true, mode: 0o700 });
  const ossl = args => {
    const r = spawnSync('openssl', args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`openssl failed: ${r.stderr}`);
  };
  const caKey = path.join(pkiDir, 'ca.key');
  const caCrt = path.join(pkiDir, 'ca.crt');
  ossl(['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-days', '2', '-keyout', caKey, '-out', caCrt, '-subj', '/CN=MarrowTestCA']);

  const srvKey = path.join(pkiDir, 'server.key');
  const srvCsr = path.join(pkiDir, 'server.csr');
  const srvCrt = path.join(pkiDir, 'server.crt');
  const srvExt = path.join(pkiDir, 'server.ext');
  fs.writeFileSync(srvExt, 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n');
  ossl(['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', srvKey, '-out', srvCsr, '-subj', '/CN=localhost']);
  ossl(['x509', '-req', '-in', srvCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial',
    '-out', srvCrt, '-days', '2', '-extfile', srvExt]);

  const cliKey = path.join(pkiDir, 'client.key');
  const cliCsr = path.join(pkiDir, 'client.csr');
  const cliCrt = path.join(pkiDir, 'client.crt');
  const cliExt = path.join(pkiDir, 'client.ext');
  fs.writeFileSync(cliExt, 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\n');
  ossl(['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', cliKey, '-out', cliCsr, '-subj', '/CN=marrow-worker-1']);
  ossl(['x509', '-req', '-in', cliCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial',
    '-out', cliCrt, '-days', '2', '-extfile', cliExt]);

  // Rogue CA + Client cert (valid TLS cert, but NOT signed by caCrt!)
  const rogueCaKey = path.join(pkiDir, 'rogue_ca.key');
  const rogueCaCrt = path.join(pkiDir, 'rogue_ca.crt');
  const rogueCliKey = path.join(pkiDir, 'rogue_client.key');
  const rogueCliCsr = path.join(pkiDir, 'rogue_client.csr');
  const rogueCliCrt = path.join(pkiDir, 'rogue_client.crt');
  ossl(['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-days', '2', '-keyout', rogueCaKey, '-out', rogueCaCrt, '-subj', '/CN=RogueCA']);
  ossl(['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', rogueCliKey, '-out', rogueCliCsr, '-subj', '/CN=rogue-worker']);
  ossl(['x509', '-req', '-in', rogueCliCsr, '-CA', rogueCaCrt, '-CAkey', rogueCaKey, '-CAcreateserial',
    '-out', rogueCliCrt, '-days', '2', '-extfile', cliExt]);

  return { caCrt, srvKey, srvCrt, cliKey, cliCrt, rogueCaCrt, rogueCliKey, rogueCliCrt };
}

// Local fixture HTTP server for authenticated cross-daemon hydration tests.
const siteServer = http.createServer((req, res) => {
  if (req.url === '/auth-setup') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': 'sid=podA_httponly_secret_987; HttpOnly; SameSite=Lax; Path=/',
    });
    res.end(`<!doctype html><html><head><title>Pod A Authenticated App</title></head><body>
      <h1 id="banner">Authenticated Pod A</h1>
      <div id="status">booting</div>
      <script>
        localStorage.setItem('auth_jwt', 'podA_ls_secret_654');
        sessionStorage.setItem('tab_nonce', 'podA_ss_secret_321');
        const req = indexedDB.open('vault_app_db', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('creds')) db.createObjectStore('creds', { keyPath: 'id' });
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('creds', 'readwrite');
          tx.objectStore('creds').put({ id: 'user1', apiKey: 'podA_idb_secret_111' });
          tx.oncomplete = () => { document.getElementById('status').textContent = 'idb-ready'; };
        };
      </script>
    </body></html>`);
    return;
  }
  if (req.url === '/dashboard') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Dashboard</title></head><body>
      <div id="req-cookie">${req.headers.cookie || ''}</div>
      <div id="idb-val">loading</div>
      <script>
        window.__docCookie = document.cookie;
        window.__lsVal = localStorage.getItem('auth_jwt') || '';
        window.__ssVal = sessionStorage.getItem('tab_nonce') || '';
        const req = indexedDB.open('vault_app_db', 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('creds')) {
            document.getElementById('idb-val').textContent = 'missing-store';
            return;
          }
          const tx = db.transaction('creds', 'readonly');
          const g = tx.objectStore('creds').get('user1');
          g.onsuccess = () => {
            window.__idbKey = g.result ? g.result.apiKey : 'missing';
            document.getElementById('idb-val').textContent = window.__idbKey;
          };
        };
      </script>
    </body></html>`);
    return;
  }
  if (req.url === '/whoami') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ cookie: req.headers.cookie || '' }));
    return;
  }
  if (req.url.startsWith('/ping/')) {
    const id = req.url.slice(6);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Ping ${id}</title></head><body><p id="p">pong-${id}</p></body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

function rawTlsRequest({ host, port, ca, cert, key, writeData }) {
  return new Promise(resolve => {
    const opts = { host, port, ca: fs.readFileSync(ca), rejectUnauthorized: true, minVersion: 'TLSv1.2' };
    if (cert && key) {
      opts.cert = fs.readFileSync(cert);
      opts.key = fs.readFileSync(key);
    }
    const sock = tls.connect(opts);
    let data = '';
    let err = null;
    let connected = false;
    sock.once('secureConnect', () => {
      connected = true;
      if (writeData) sock.write(writeData);
    });
    sock.on('data', chunk => { data += chunk.toString('utf8'); });
    sock.on('error', e => { err = e; });
    sock.on('close', () => resolve({ connected, data, err: err ? err.message : null }));
    setTimeout(() => { try { sock.destroy(); } catch {} }, 3000);
  });
}

function rawPlainTcpRequest({ host, port, writeData }) {
  return new Promise(resolve => {
    const sock = net.createConnection({ host, port });
    let data = '';
    let err = null;
    sock.once('connect', () => { sock.write(writeData); });
    sock.on('data', chunk => { data += chunk.toString('utf8'); });
    sock.on('error', e => { err = e; });
    sock.on('close', () => resolve({ data, err: err ? err.message : null }));
    setTimeout(() => { try { sock.destroy(); } catch {} }, 2500);
  });
}

function rawUnixRpc(sockPath, payloadObj) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ path: sockPath });
    let buf = '';
    sock.setEncoding('utf8');
    sock.once('connect', () => {
      sock.write(`${JSON.stringify(payloadObj)}\n`);
    });
    sock.on('data', chunk => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        const line = buf.slice(0, nl);
        sock.destroy();
        try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
      }
    });
    sock.once('error', reject);
    setTimeout(() => { try { sock.destroy(); } catch {} reject(new Error('rawUnixRpc timeout')); }, 5000);
  });
}

function rawTlsAuthedRpc({ host, port, ca, cert, key, token, payloadObj }) {
  return new Promise((resolve, reject) => {
    const opts = { host, port, ca: fs.readFileSync(ca), rejectUnauthorized: true, minVersion: 'TLSv1.2' };
    if (cert && key) {
      opts.cert = fs.readFileSync(cert);
      opts.key = fs.readFileSync(key);
    }
    const sock = tls.connect(opts);
    let buf = '';
    const lines = [];
    sock.setEncoding('utf8');
    sock.once('secureConnect', () => {
      sock.write(`${JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'auth.bearer', params: { token } })}\n`);
      sock.write(`${JSON.stringify(payloadObj)}\n`);
    });
    sock.on('data', chunk => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (l) lines.push(JSON.parse(l));
        if (lines.length >= 2) {
          sock.destroy();
          resolve(lines[1]);
          return;
        }
      }
    });
    sock.once('error', reject);
    setTimeout(() => { try { sock.destroy(); } catch {} reject(new Error('rawTlsAuthedRpc timeout')); }, 5000);
  });
}

async function startDaemon(name, args, env, sockPath, logPath) {
  const fd = fs.openSync(logPath, 'a', 0o600);
  const proc = spawn(marrowdBin, args, {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, ...env },
  });
  fs.closeSync(fd);
  proc.done = new Promise(resolve => proc.on('exit', (code, sig) => resolve(sig || code)));
  for (let i = 0; i < 150 && !fs.existsSync(sockPath); i++) {
    if (proc.exitCode !== null) throw new Error(`${name} exited early with code ${proc.exitCode}`);
    await sleep(20);
  }
  await sleep(50);
  return proc;
}

(async () => {
  const pki = generatePKI(path.join(dir, 'pki'));
  const portA = await pickFreePort();
  const portB = await pickFreePort();
  const portFail = await pickFreePort();
  await new Promise(r => siteServer.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${siteServer.address().port}`;

  const tokFileA = path.join(dir, 'tokenA.txt');
  fs.writeFileSync(tokFileA, `${AUTH_TOKEN_A}\n`, { mode: 0o600 });
  fs.chmodSync(tokFileA, 0o600);

  const badPermTokFile = path.join(dir, 'token_badperm.txt');
  fs.writeFileSync(badPermTokFile, `${AUTH_TOKEN_A}\n`, { mode: 0o644 });
  fs.chmodSync(badPermTokFile, 0o644);

  // ---- 1. FAIL-CLOSED STARTUP CHECKS ----
  const fcNoTls = runCmd(marrowdBin, [
    '--socket', path.join(dir, 'fc1.sock'), '--vault', path.join(dir, 'fc1.db'),
    '--listen', `127.0.0.1:${portFail}`,
  ], { MARROW_MASTER_KEY: KEY_A, MARROW_AUTH_TOKEN: AUTH_TOKEN_A });
  check('fail-closed: refuses --listen without TLS cert/key', [
    fcNoTls.code !== 0,
    fcNoTls.err.includes('--tls-cert'),
    fcNoTls.err.includes(AUTH_TOKEN_A),
  ], [true, true, false]);

  const fcNoAuth = runCmd(marrowdBin, [
    '--socket', path.join(dir, 'fc2.sock'), '--vault', path.join(dir, 'fc2.db'),
    '--listen', `127.0.0.1:${portFail}`, '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
  ], { MARROW_MASTER_KEY: KEY_A, MARROW_AUTH_TOKEN: '' });
  check('fail-closed: refuses --listen without auth token', [
    fcNoAuth.code !== 0,
    fcNoAuth.err.includes('MARROW_AUTH_TOKEN') || fcNoAuth.err.includes('auth'),
  ], [true, true]);

  const fcWeakTok = runCmd(marrowdBin, [
    '--socket', path.join(dir, 'fc3.sock'), '--vault', path.join(dir, 'fc3.db'),
    '--listen', `127.0.0.1:${portFail}`, '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
  ], { MARROW_MASTER_KEY: KEY_A, MARROW_AUTH_TOKEN: 'too-short-12345' });
  check('fail-closed: refuses --listen with weak <24-char token (never echoes token)', [
    fcWeakTok.code !== 0,
    fcWeakTok.err.includes('24'),
    fcWeakTok.err.includes('too-short-12345'),
  ], [true, true, false]);

  const fcBadPerm = runCmd(marrowdBin, [
    '--socket', path.join(dir, 'fc4.sock'), '--vault', path.join(dir, 'fc4.db'),
    '--listen', `127.0.0.1:${portFail}`, '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
    '--auth-token-file', badPermTokFile,
  ], { MARROW_MASTER_KEY: KEY_A });
  check('fail-closed: refuses --auth-token-file with mode 0644 (must be 0600)', [
    fcBadPerm.code !== 0,
    fcBadPerm.err.includes('0600'),
    fcBadPerm.err.includes(AUTH_TOKEN_A),
  ], [true, true, false]);

  const fcTlsNoListen = runCmd(marrowdBin, [
    '--socket', path.join(dir, 'fc5.sock'), '--vault', path.join(dir, 'fc5.db'),
    '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
  ], { MARROW_MASTER_KEY: KEY_A });
  check('fail-closed: refuses --tls-cert/--tls-key without --listen', fcTlsNoListen.code !== 0, true);

  // Verify default marrowd (without --listen) opens ZERO listening TCP ports!
  const sockDefault = path.join(dir, 'default.sock');
  const vaultDefault = path.join(dir, 'default.db');
  const logDefault = path.join(dir, 'default.log');
  const defaultDaemon = await startDaemon('defaultDaemon', [
    '--socket', sockDefault, '--vault', vaultDefault, '--max-workers', '4', '--threads', '1',
  ], { MARROW_MASTER_KEY: KEY_A }, sockDefault, logDefault);
  let defaultTcpListenCount = 0;
  try {
    const fdDir = `/proc/${defaultDaemon.pid}/fd`;
    const sockInodes = new Set();
    for (const ent of fs.readdirSync(fdDir)) {
      try {
        const tgt = fs.readlinkSync(path.join(fdDir, ent));
        const m = /^socket:\[(\d+)\]$/.exec(tgt);
        if (m) sockInodes.add(m[1]);
      } catch {}
    }
    for (const tbl of ['/proc/net/tcp', '/proc/net/tcp6']) {
      if (!fs.existsSync(tbl)) continue;
      for (const line of fs.readFileSync(tbl, 'utf8').split('\n').slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length >= 10 && cols[3] === '0A' && sockInodes.has(cols[9])) {
          defaultTcpListenCount++;
        }
      }
    }
  } finally {
    defaultDaemon.kill('SIGTERM');
    await defaultDaemon.done;
  }
  const defSockMode = fs.existsSync(sockDefault) ? (fs.statSync(sockDefault).mode & 0o777) : 0;
  check('default marrowd (no --listen) opens ZERO TCP listening sockets', defaultTcpListenCount, 0);
  void defSockMode;

  // ---- 2. START DAEMON A (TLS + Bearer via 0600 file) & DAEMON B (strict mTLS + Bearer, different master key) ----
  const sockA = path.join(dir, 'a.sock');
  const vaultA = path.join(dir, 'a.db');
  const logA = path.join(dir, 'daemonA.log');
  const daemonA = await startDaemon('daemonA', [
    '--socket', sockA, '--vault', vaultA, '--max-workers', '32', '--threads', '4', '--settle-ms', '200',
    '--listen', `127.0.0.1:${portA}`, '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
    '--auth-token-file', tokFileA,
  ], {
    MARROW_MASTER_KEY: KEY_A,
    MARROW_BUNDLE_KEY: DAEMON_LOCAL_BUNDLE_KEY,
    MARROW_BUNDLE_LOCAL_OK: DAEMON_LOCAL_BUNDLE_KEY,
  }, sockA, logA);

  const sockB = path.join(dir, 'b.sock');
  const vaultB = path.join(dir, 'b.db');
  const logB = path.join(dir, 'daemonB.log');
  const daemonB = await startDaemon('daemonB', [
    '--socket', sockB, '--vault', vaultB, '--max-workers', '32', '--threads', '4', '--settle-ms', '200',
    '--listen', `127.0.0.1:${portB}`, '--tls-cert', pki.srvCrt, '--tls-key', pki.srvKey,
    '--tls-client-ca', pki.caCrt,
  ], { MARROW_MASTER_KEY: KEY_B, MARROW_AUTH_TOKEN: AUTH_TOKEN_B }, sockB, logB);

  try {
    // ---- 3. PLAINTEXT REJECTION & BEARER AUTH ENFORCEMENT (STREAM + HTTP POST /rpc) ----
    const plainRes = await rawPlainTcpRequest({
      host: '127.0.0.1',
      port: portA,
      writeData: '{"jsonrpc":"2.0","id":1,"method":"stats","params":{}}\n',
    });
    check('plaintext TCP rejected on TLS listener (0 JSON-RPC response)', [
      plainRes.data.includes('rss_bytes'),
      plainRes.data.includes('jsonrpc'),
    ], [false, false]);

    const unauthStream = await rawTlsRequest({
      host: '127.0.0.1',
      port: portA,
      ca: pki.caCrt,
      writeData: '{"jsonrpc":"2.0","id":1,"method":"stats","params":{}}\n',
    });
    const unauthObj = (() => { try { return JSON.parse(unauthStream.data.trim()); } catch { return null; } })();
    check('unauthenticated TLS stream call rejected immediately with -32019', [
      unauthStream.connected,
      unauthObj && unauthObj.error && unauthObj.error.code,
      unauthObj && unauthObj.error && unauthObj.error.data && unauthObj.error.data.reason,
    ], [true, -32019, 'unauthorized']);

    const wrongTokStream = await rawTlsRequest({
      host: '127.0.0.1',
      port: portA,
      ca: pki.caCrt,
      writeData: `{"jsonrpc":"2.0","id":0,"method":"auth.bearer","params":{"token":"${WRONG_TOKEN}"}}\n`,
    });
    const wrongTokObj = (() => { try { return JSON.parse(wrongTokStream.data.trim()); } catch { return null; } })();
    check('wrong Bearer token on TLS stream rejected with -32019 and 0 token echo', [
      wrongTokObj && wrongTokObj.error && wrongTokObj.error.code,
      wrongTokStream.data.includes(WRONG_TOKEN),
      wrongTokStream.data.includes(AUTH_TOKEN_A),
    ], [-32019, false, false]);

    // HTTP/1.1 POST /rpc over TLS: 401 on missing/wrong Bearer, 200 on valid Bearer
    const rpcBody = JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'stats', params: {} });
    const httpUnauth = await rawTlsRequest({
      host: '127.0.0.1',
      port: portA,
      ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${Buffer.byteLength(rpcBody)}\r\n\r\n${rpcBody}`,
    });
    const httpWrong = await rawTlsRequest({
      host: '127.0.0.1',
      port: portA,
      ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${WRONG_TOKEN}\r\nContent-Length: ${Buffer.byteLength(rpcBody)}\r\n\r\n${rpcBody}`,
    });
    const httpOk = await rawTlsRequest({
      host: '127.0.0.1',
      port: portA,
      ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${Buffer.byteLength(rpcBody)}\r\n\r\n${rpcBody}`,
    });
    const httpOkBody = httpOk.data.includes('\r\n\r\n') ? JSON.parse(httpOk.data.split('\r\n\r\n')[1]) : null;
    check('TLS HTTP/1.1 POST /rpc enforces Bearer auth (401/-32019) and serves 200 OK when valid', [
      httpUnauth.data.startsWith('HTTP/1.1 401 Unauthorized'),
      httpUnauth.data.includes('-32019'),
      httpWrong.data.startsWith('HTTP/1.1 401 Unauthorized'),
      httpOk.data.startsWith('HTTP/1.1 200 OK'),
      Boolean(httpOkBody && httpOkBody.id === 7 && typeof httpOkBody.result.rss_bytes === 'number'),
    ], [true, true, true, true, true]);

    // HTTP/1.1 /rpc framing hardening: reject Transfer-Encoding, duplicate Content-Length, obs-fold, header space, dup Authorization
    const clLen = Buffer.byteLength(rpcBody);
    const httpClTe = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nTransfer-Encoding: chunked\r\nContent-Length: ${clLen}\r\n\r\n${rpcBody}`,
    });
    const httpTeOnly = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
    });
    const httpDupClDiff = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${clLen}\r\nContent-Length: ${clLen + 5}\r\n\r\n${rpcBody}`,
    });
    const httpDupClSame = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${clLen}\r\nContent-Length: ${clLen}\r\n\r\n${rpcBody}`,
    });
    const httpHdrSpace = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length : ${clLen}\r\n\r\n${rpcBody}`,
    });
    const httpObsFold = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\n folded: bad\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${clLen}\r\n\r\n${rpcBody}`,
    });
    const httpDupAuth = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${clLen}\r\n\r\n${rpcBody}`,
    });
    check('TLS HTTP/1.1 /rpc rejects Transfer-Encoding, duplicate Content-Length/Authorization, obs-fold & bad header names (400)', [
      httpClTe.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpTeOnly.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpDupClDiff.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpDupClSame.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpHdrSpace.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpObsFold.data.startsWith('HTTP/1.1 400 Bad Request'),
      httpDupAuth.data.startsWith('HTTP/1.1 400 Bad Request'),
    ], [true, true, true, true, true, true, true]);

    // ---- 4. STRICT mTLS VERIFICATION ON DAEMON B ----
    const mtlsNoCert = await rawTlsRequest({
      host: '127.0.0.1',
      port: portB,
      ca: pki.caCrt,
      writeData: `{"jsonrpc":"2.0","id":0,"method":"auth.bearer","params":{"token":"${AUTH_TOKEN_B}"}}\n`,
    });
    const mtlsRogueCert = await rawTlsRequest({
      host: '127.0.0.1',
      port: portB,
      ca: pki.caCrt,
      cert: pki.rogueCliCrt,
      key: pki.rogueCliKey,
      writeData: `{"jsonrpc":"2.0","id":0,"method":"auth.bearer","params":{"token":"${AUTH_TOKEN_B}"}}\n`,
    });
    const mtlsValidCertWrongTok = await rawTlsRequest({
      host: '127.0.0.1',
      port: portB,
      ca: pki.caCrt,
      cert: pki.cliCrt,
      key: pki.cliKey,
      writeData: `{"jsonrpc":"2.0","id":0,"method":"auth.bearer","params":{"token":"${WRONG_TOKEN}"}}\n`,
    });
    const mtlsValidBoth = await rawTlsRequest({
      host: '127.0.0.1',
      port: portB,
      ca: pki.caCrt,
      cert: pki.cliCrt,
      key: pki.cliKey,
      writeData: `{"jsonrpc":"2.0","id":0,"method":"auth.bearer","params":{"token":"${AUTH_TOKEN_B}"}}\n{"jsonrpc":"2.0","id":1,"method":"stats","params":{}}\n`,
    });
    const mtlsLines = mtlsValidBoth.data.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    check('strict mTLS rejects missing & rogue client cert, requires valid Bearer, and passes with both', [
      mtlsNoCert.data.includes('"authenticated":true'),
      mtlsRogueCert.data.includes('"authenticated":true'),
      mtlsValidCertWrongTok.data.includes('-32019'),
      mtlsLines.length >= 2 && mtlsLines[0].result && mtlsLines[0].result.mtls === true,
      mtlsLines.length >= 2 && typeof mtlsLines[1].result.rss_bytes === 'number',
    ], [false, false, true, true, true]);

    // ---- 5. CLI REMOTE TLS + mTLS + BATCH + DOCTOR ----
    const cliRemoteA = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, '--auth-token-file', tokFileA, 'stats',
    ]);
    const cliDoctorA = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, '--auth-token-file', tokFileA, 'doctor', '--json', '--strict',
    ]);
    const cliWrongTok = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, 'stats',
    ], { MARROW_AUTH_TOKEN: WRONG_TOKEN });
    const cliMtlsNoCert = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portB}`, '--tls-ca', pki.caCrt, 'stats',
    ], { MARROW_AUTH_TOKEN: AUTH_TOKEN_B });
    const cliMtlsOk = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portB}`, '--tls-ca', pki.caCrt,
      '--tls-client-cert', pki.cliCrt, '--tls-client-key', pki.cliKey, 'stats',
    ], { MARROW_AUTH_TOKEN: AUTH_TOKEN_B });
    const cliEnvRemote = await runCmdAsync(marrowBin, ['stats'], {
      MARROW_REMOTE: `127.0.0.1:${portA}`,
      MARROW_TLS_CA: pki.caCrt,
      MARROW_AUTH_TOKEN: AUTH_TOKEN_A,
    });
    check('CLI remote TLS, MARROW_REMOTE env, doctor --strict, wrong token (-32019), and mTLS', [
      cliRemoteA.code === 0 && typeof cliRemoteA.json.rss_bytes === 'number',
      cliDoctorA.code === 0 && cliDoctorA.json && cliDoctorA.json.ok === true && cliDoctorA.json.socket.daemon_reachable === true,
      cliWrongTok.code !== 0 && cliWrongTok.errJson && cliWrongTok.errJson.error.code === -32019,
      cliMtlsNoCert.code !== 0,
      cliMtlsOk.code === 0 && typeof cliMtlsOk.json.rss_bytes === 'number',
      cliEnvRemote.code === 0 && typeof cliEnvRemote.json.rss_bytes === 'number',
    ], [true, true, true, true, true, true]);

    // CLI batch over remote TLS
    const seedRes = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, '--auth-token-file', tokFileA,
      'profile', 'create', '--count', '16',
    ]);
    check('CLI remote profile create --count 16', [seedRes.code, seedRes.json && seedRes.json.count], [0, 16]);

    const batchLines = [1, 2, 3, 4].map(i =>
      JSON.stringify({ id: `b${i}`, method: 'open', params: { profile: `p${i}`, url: `${site}/ping/${i}` } }),
    ).join('\n') + '\n';
    const cliBatch = await runCmdAsync(marrowBin, [
      '--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, '--auth-token-file', tokFileA,
      'batch', '--ordered', '--max-inflight', '4',
    ], {}, batchLines);
    const batchOut = cliBatch.out.split('\n').filter(Boolean).map(l => JSON.parse(l));
    check('CLI remote batch pipelined over 1 TLS stream', [
      cliBatch.code,
      batchOut.length,
      batchOut.every((r, idx) => r.ok === true && r.id === `b${idx + 1}` && r.result.title === `Ping ${idx + 1}`),
    ], [0, 4, true]);

    // ---- 6. @marrow/sdk (JS): 16-WAY CONCURRENT OVER 1 TLS STREAM + mTLS + FAIL-CLOSED ----
    const sdkMod = await import(pathToFileURL(path.join(root, 'sdk/js/index.mjs')).href);
    const { createMarrow, MarrowError, ERROR_CODES } = sdkMod;

    // 16-way concurrent over ONE TLS stream to Daemon A!
    const jsA = createMarrow({
      remote: `127.0.0.1:${portA}`,
      tlsCa: pki.caCrt,
      authToken: AUTH_TOKEN_A,
    });
    const jsConcurrent = await Promise.all(
      Array.from({ length: 16 }, (_, idx) =>
        jsA.session(`p${idx + 1}`).open(`${site}/ping/js-${idx + 1}`),
      ),
    );
    const jsDoc = await jsA.doctor({ strict: true });
    check('@marrow/sdk 16-way concurrent over 1 TLS stream + doctor + zero token leak in inspect', [
      jsA.socketConnectCount,
      jsA.isRemote,
      jsConcurrent.length,
      jsConcurrent.every((r, i) => r.title === `Ping js-${i + 1}`),
      jsDoc.ok,
      JSON.stringify(jsA).includes(AUTH_TOKEN_A),
    ], [1, true, 16, true, true, false]);
    await jsA.close();

    // JS SDK wrong token -> -32019 isUnauthorized
    const jsWrong = createMarrow({ remote: `127.0.0.1:${portA}`, tlsCa: pki.caCrt, authToken: WRONG_TOKEN });
    let jsWrongErr = null;
    try { await jsWrong.stats(); } catch (e) { jsWrongErr = e; }
    await jsWrong.close();
    check('@marrow/sdk rejects wrong Bearer token with MarrowError(-32019, isUnauthorized)', [
      jsWrongErr instanceof MarrowError,
      jsWrongErr && jsWrongErr.code,
      jsWrongErr && jsWrongErr.isUnauthorized,
    ], [true, ERROR_CODES.UNAUTHORIZED, true]);

    // JS SDK strict mTLS on Daemon B: missing cert fails, valid cert passes
    const jsMtlsBad = createMarrow({ remote: `127.0.0.1:${portB}`, tlsCa: pki.caCrt, authToken: AUTH_TOKEN_B });
    let jsMtlsBadFailed = false;
    try { await jsMtlsBad.stats(); } catch { jsMtlsBadFailed = true; }
    await jsMtlsBad.close();

    const jsMtlsOk = createMarrow({
      remote: `127.0.0.1:${portB}`,
      tlsCa: pki.caCrt,
      tlsClientCert: pki.cliCrt,
      tlsClientKey: pki.cliKey,
      authToken: AUTH_TOKEN_B,
    });
    const jsBStats = await jsMtlsOk.stats();
    await jsMtlsOk.close();
    check('@marrow/sdk mTLS rejects missing client cert and succeeds with valid client cert', [
      jsMtlsBadFailed,
      typeof jsBStats.rss_bytes === 'number',
    ], [true, true]);

    // ---- 7. marrow-browser PYTHON SDK (SYNC + ASYNC) OVER TLS & mTLS ----
    const pyScript = `
import asyncio, concurrent.futures, json, sys
from marrow_browser import AsyncMarrow, ErrorCode, Marrow, MarrowError

port_a, port_b = int(sys.argv[1]), int(sys.argv[2])
ca, cert, key = sys.argv[3], sys.argv[4], sys.argv[5]
tok_a, tok_b, wrong_tok, site = sys.argv[6], sys.argv[7], sys.argv[8], sys.argv[9]

# 1. Sync Marrow: 8 concurrent threads over ONE TLS stream to Daemon A
with Marrow(remote=f"127.0.0.1:{port_a}", tls_ca=ca, auth_token=tok_a) as m:
    def worker(i):
        return m.session(f"p{i}").open(f"{site}/ping/pysync-{i}")["title"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        sync_titles = list(ex.map(worker, range(1, 9)))
    sync_conns = m.socket_connect_count
    sync_doc = m.doctor(strict=True)
    sync_repr_leaks = tok_a in repr(m)

# 2. Sync wrong token -> -32019
sync_wrong_code = None
sync_wrong_unauth = False
try:
    with Marrow(remote=f"127.0.0.1:{port_a}", tls_ca=ca, auth_token=wrong_tok) as mw:
        mw.stats()
except MarrowError as e:
    sync_wrong_code = e.code
    sync_wrong_unauth = e.is_unauthorized

# 3. Sync mTLS on Daemon B
sync_mtls_missing_failed = False
try:
    with Marrow(remote=f"127.0.0.1:{port_b}", tls_ca=ca, auth_token=tok_b) as mb_bad:
        mb_bad.stats()
except MarrowError:
    sync_mtls_missing_failed = True

with Marrow(remote=f"127.0.0.1:{port_b}", tls_ca=ca, tls_client_cert=cert, tls_client_key=key, auth_token=tok_b) as mb:
    sync_mtls_rss = mb.stats()["rss_bytes"]

# 4. AsyncMarrow: 16 concurrent coroutines over ONE TLS stream + mTLS + wrong token
async def run_async():
    async with AsyncMarrow(remote=f"127.0.0.1:{port_a}", tls_ca=ca, auth_token=tok_a) as am:
        res = await asyncio.gather(*[
            am.session(f"p{i}").open(f"{site}/ping/pyasync-{i}")
            for i in range(1, 17)
        ])
        async_titles = [r["title"] for r in res]
        async_conns = am.socket_connect_count
        async_doc = await am.doctor(strict=True)

    async_wrong_code = None
    async_wrong_unauth = False
    try:
        async with AsyncMarrow(remote=f"127.0.0.1:{port_a}", tls_ca=ca, auth_token=wrong_tok) as amw:
            await amw.stats()
    except MarrowError as e:
        async_wrong_code = e.code
        async_wrong_unauth = e.is_unauthorized

    async with AsyncMarrow(remote=f"127.0.0.1:{port_b}", tls_ca=ca, tls_client_cert=cert, tls_client_key=key, auth_token=tok_b) as amb:
        async_mtls_rss = (await amb.stats())["rss_bytes"]

    return async_titles, async_conns, async_doc["ok"], async_wrong_code, async_wrong_unauth, async_mtls_rss

async_titles, async_conns, async_doc_ok, async_wrong_code, async_wrong_unauth, async_mtls_rss = asyncio.run(run_async())

print(json.dumps({
    "sync_ok": sync_titles == [f"Ping pysync-{i}" for i in range(1, 9)],
    "sync_conns": sync_conns,
    "sync_doc_ok": sync_doc["ok"],
    "sync_repr_leaks": sync_repr_leaks,
    "sync_wrong_code": int(sync_wrong_code) if sync_wrong_code is not None else None,
    "sync_wrong_unauth": sync_wrong_unauth,
    "sync_mtls_missing_failed": sync_mtls_missing_failed,
    "sync_mtls_ok": isinstance(sync_mtls_rss, int) and sync_mtls_rss > 0,
    "async_ok": async_titles == [f"Ping pyasync-{i}" for i in range(1, 17)],
    "async_conns": async_conns,
    "async_doc_ok": async_doc_ok,
    "async_wrong_code": int(async_wrong_code) if async_wrong_code is not None else None,
    "async_wrong_unauth": async_wrong_unauth,
    "async_mtls_ok": isinstance(async_mtls_rss, int) and async_mtls_rss > 0,
}))
`;
    const pyRes = await runCmdAsync('python3', [
      '-c', pyScript,
      String(portA), String(portB), pki.caCrt, pki.cliCrt, pki.cliKey,
      AUTH_TOKEN_A, AUTH_TOKEN_B, WRONG_TOKEN, site,
    ], { PYTHONPATH: path.join(root, 'sdk/python'), PYTHONDONTWRITEBYTECODE: '1' });
    if (pyRes.code !== 0) console.error('py stderr:', pyRes.err);
    check('marrow-browser Python sync (8 threads) + async (16 coros) over 1 TLS stream + mTLS + -32019', [
      pyRes.code,
      pyRes.json && pyRes.json.sync_ok,
      pyRes.json && pyRes.json.sync_conns,
      pyRes.json && pyRes.json.sync_doc_ok,
      pyRes.json && pyRes.json.sync_repr_leaks,
      pyRes.json && pyRes.json.sync_wrong_code,
      pyRes.json && pyRes.json.sync_wrong_unauth,
      pyRes.json && pyRes.json.sync_mtls_missing_failed,
      pyRes.json && pyRes.json.sync_mtls_ok,
      pyRes.json && pyRes.json.async_ok,
      pyRes.json && pyRes.json.async_conns,
      pyRes.json && pyRes.json.async_doc_ok,
      pyRes.json && pyRes.json.async_wrong_code,
      pyRes.json && pyRes.json.async_wrong_unauth,
      pyRes.json && pyRes.json.async_mtls_ok,
    ], [0, true, 1, true, false, -32019, true, true, true, true, 1, true, -32019, true, true]);

    // ---- 8. CROSS-DAEMON ENCRYPTED PORTABLE PROFILE HYDRATION (POD A -> POD B, DIFFERENT MASTER KEYS!) ----
    const remA = ['--remote', `127.0.0.1:${portA}`, '--tls-ca', pki.caCrt, '--auth-token-file', tokFileA];
    const remB = ['--remote', `127.0.0.1:${portB}`, '--tls-ca', pki.caCrt,
      '--tls-client-cert', pki.cliCrt, '--tls-client-key', pki.cliKey];
    const envB = { MARROW_AUTH_TOKEN: AUTH_TOKEN_B };

    // Authenticate p1 on Pod A: HttpOnly/SameSite cookie + localStorage + sessionStorage + IndexedDB + durable checkpoint!
    const openAuthA = await runCmdAsync(marrowBin, [...remA, 'open', 'p1', `${site}/auth-setup`, '--no-snapshot']);
    const waitIdbA = await runCmdAsync(marrowBin, [...remA, 'wait', 'p1', '--text', 'idb-ready', '--timeout-ms', '3000']);
    const cpDurA = await runCmdAsync(marrowBin, [...remA, 'checkpoint', 'create', 'p1', '--durable', '--label', 'hydrated_v1']);
    const cpIdA = cpDurA.json && cpDurA.json.checkpoint_id;
    check('Pod A authenticated p1 (cookie + localStorage + sessionStorage + IndexedDB + durable checkpoint)', [
      openAuthA.code,
      waitIdbA.code,
      cpDurA.code,
      Boolean(cpIdA && cpDurA.json.durable === true),
    ], [0, 0, 0, true]);

    // Security guard 1: Speculative branch export MUST fail with -32015
    const specFork = await runCmdAsync(marrowBin, [...remA, 'checkpoint', 'fork', 'p1', '--speculative', '--into', 'spec_exp']);
    const specExp = await runCmdAsync(marrowBin, [
      ...remA, 'profile', 'export', 'spec_exp', '--out', path.join(dir, 'spec.marrowprofile'),
    ], { MARROW_BUNDLE_KEY: BUNDLE_KEY });
    await runCmdAsync(marrowBin, [...remA, 'checkpoint', 'discard', 'spec_exp']);
    check('profile export rejects speculative profile with -32015', [
      specFork.code,
      specExp.code !== 0,
      specExp.errJson && specExp.errJson.error.code,
    ], [0, true, -32015]);

    // Security guard 2: Lease fencing enforced on export (-32018 without token, passes with token)
    const leaseA = await runCmdAsync(marrowBin, [...remA, 'lease', 'acquire', '--profile', 'p1', '--owner', 'exporter']);
    const leaseTok = leaseA.json && leaseA.json.lease_token;
    const expNoLease = await runCmdAsync(marrowBin, [
      ...remA, 'profile', 'export', 'p1', '--out', path.join(dir, 'nolease.marrowprofile'),
    ], { MARROW_BUNDLE_KEY: BUNDLE_KEY });
    const bundlePath = path.join(dir, 'p1.marrowprofile');
    const expWithLease = await runCmdAsync(marrowBin, [
      ...remA, 'profile', 'export', 'p1', '--out', bundlePath,
      '--include-checkpoints', '--no-proxy', '--lease-token', leaseTok,
    ], { MARROW_BUNDLE_KEY: BUNDLE_KEY });
    await runCmdAsync(marrowBin, [...remA, 'lease', 'release', 'p1', '--token', leaseTok]);

    const bundleStat = fs.statSync(bundlePath);
    const bundleBuf = fs.readFileSync(bundlePath);
    const bundleSha = crypto.createHash('sha256').update(bundleBuf).digest('hex');
    const secretsToCheck = [
      'podA_httponly_secret_987', 'podA_ls_secret_654', 'podA_ss_secret_321',
      'podA_idb_secret_111', KEY_A, KEY_B, AUTH_TOKEN_A, AUTH_TOKEN_B, BUNDLE_KEY, DAEMON_LOCAL_BUNDLE_KEY,
    ];
    const anySecretInBundle = secretsToCheck.some(s => bundleBuf.includes(Buffer.from(s, 'utf8')));
    const anySecretInStdout = secretsToCheck.some(s => expWithLease.out.includes(s));

    check('profile export enforces lease (-32018), writes mode 0600 AES-256-GCM bundle with 0 plaintext secrets', [
      expNoLease.code !== 0 && expNoLease.errJson && expNoLease.errJson.error.code === -32018,
      expWithLease.code,
      bundleStat.mode & 0o777,
      expWithLease.json && expWithLease.json.ok,
      expWithLease.json && expWithLease.json.cookies >= 1,
      expWithLease.json && expWithLease.json.local_storage_keys >= 1,
      expWithLease.json && expWithLease.json.session_storage_keys >= 1,
      expWithLease.json && expWithLease.json.idb_databases >= 1,
      expWithLease.json && expWithLease.json.checkpoints >= 1,
      expWithLease.json && expWithLease.json.sha256 === bundleSha,
      expWithLease.json && !('bundle_b64' in expWithLease.json),
      anySecretInBundle,
      anySecretInStdout,
    ], [true, 0, 0o600, true, true, true, true, true, true, true, true, false, false]);

    // Fail-closed tamper & wrong-passphrase checks against Daemon B!
    const impWrongPass = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', bundlePath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: WRONG_BUNDLE_KEY });

    const tampHdrPath = path.join(dir, 'tampered_hdr.marrowprofile');
    const tampHdr = Buffer.from(bundleBuf);
    tampHdr[11] ^= 0x01; // flip 1 bit in header flags (AAD)
    fs.writeFileSync(tampHdrPath, tampHdr, { mode: 0o600 });
    const impTampHdr = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', tampHdrPath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: BUNDLE_KEY });

    const tampTagPath = path.join(dir, 'tampered_tag.marrowprofile');
    const tampTag = Buffer.from(bundleBuf);
    tampTag[tampTag.length - 1] ^= 0x01; // flip 1 bit in GCM tag
    fs.writeFileSync(tampTagPath, tampTag, { mode: 0o600 });
    const impTampTag = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', tampTagPath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: BUNDLE_KEY });

    const tampBodyPath = path.join(dir, 'tampered_body.marrowprofile');
    const tampBody = Buffer.from(bundleBuf);
    tampBody[48] ^= 0x01; // flip 1 bit in ciphertext body
    fs.writeFileSync(tampBodyPath, tampBody, { mode: 0o600 });
    const impTampBody = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', tampBodyPath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: BUNDLE_KEY });

    // O_NOFOLLOW symlink refusal on both export and import!
    const symTarget = path.join(dir, 'real_target.txt');
    fs.writeFileSync(symTarget, 'do-not-touch', { mode: 0o600 });
    const symExport = path.join(dir, 'sym_export.marrowprofile');
    fs.symlinkSync(symTarget, symExport);
    const expSymLocal = await runCmdAsync(marrowBin, [
      '--socket', sockA, 'profile', 'export', 'p1', '--out', symExport,
    ], { MARROW_BUNDLE_KEY: BUNDLE_KEY });
    const impSymLocal = await runCmdAsync(marrowBin, [
      '--socket', sockB, 'profile', 'import', symExport, '--as', 'p9',
    ], { MARROW_BUNDLE_KEY: BUNDLE_KEY });

    const statsBBefore = await runCmdAsync(marrowBin, [...remB, 'stats'], envB);
    check('wrong passphrase, 1-bit header/body/tag tamper, and symlinks (O_NOFOLLOW) fail closed with 0 partial writes', [
      impWrongPass.code !== 0,
      impTampHdr.code !== 0,
      impTampBody.code !== 0,
      impTampTag.code !== 0,
      expSymLocal.code !== 0,
      impSymLocal.code !== 0,
      fs.readFileSync(symTarget, 'utf8'),
      statsBBefore.json && statsBBefore.json.vaulted_profiles,
    ], [true, true, true, true, true, true, 'do-not-touch', 0]);

    // Valid import onto Pod B (DIFFERENT MARROW_MASTER_KEY!) over mTLS + Bearer!
    const impOkB = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', bundlePath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: BUNDLE_KEY });
    const impDupNoOverwrite = await runCmdAsync(marrowBin, [
      ...remB, 'profile', 'import', bundlePath, '--as', 'p2',
    ], { ...envB, MARROW_BUNDLE_KEY: BUNDLE_KEY });
    check('profile import onto Pod B (distinct master key) succeeds & refuses duplicate without --overwrite', [
      impOkB.code,
      impOkB.json && impOkB.json.ok,
      impOkB.json && impOkB.json.profile,
      impOkB.json && impOkB.json.created,
      impOkB.json && impOkB.json.cookies >= 1,
      impOkB.json && impOkB.json.checkpoints >= 1,
      impDupNoOverwrite.code !== 0,
    ], [0, true, 'p2', true, true, true, true]);

    // Prove Tier-1 fetch on Pod B sends the imported HttpOnly cookie!
    const fetchB = await runCmdAsync(marrowBin, [...remB, 'fetch', 'p2', 'GET', `${site}/whoami`], envB);
    const whoamiBody = fetchB.json && fetchB.json.body ? JSON.parse(fetchB.json.body) : null;
    check('Pod B Tier-1 fetch automatically sends imported HttpOnly cookie', [
      fetchB.code,
      whoamiBody && whoamiBody.cookie.includes('sid=podA_httponly_secret_987'),
    ], [0, true]);

    // Prove Tier-2 open + localStorage + sessionStorage + IndexedDB + HttpOnly isolation on Pod B!
    const openB = await runCmdAsync(marrowBin, [...remB, 'open', 'p2', `${site}/dashboard`, '--no-snapshot'], envB);
    const waitIdbB = await runCmdAsync(marrowBin, [...remB, 'wait', 'p2', '--text', 'podA_idb_secret_111', '--timeout-ms', '3000'], envB);
    const evalB = await runCmdAsync(marrowBin, [
      ...remB, 'act', 'p2', 'eval',
      'JSON.stringify({ reqCk: document.getElementById("req-cookie").textContent, docCk: window.__docCookie, ls: window.__lsVal, ss: window.__ssVal, idb: window.__idbKey })',
    ], envB);
    const hydrated = evalB.json && evalB.json.value ? JSON.parse(evalB.json.value) : null;
    check('Pod B Tier-2 hydrates HttpOnly cookie, localStorage, sessionStorage, and IndexedDB seamlessly', [
      openB.code,
      waitIdbB.code,
      evalB.code,
      hydrated && hydrated.reqCk.includes('sid=podA_httponly_secret_987'),
      hydrated && !hydrated.docCk.includes('podA_httponly_secret_987'),
      hydrated && hydrated.ls,
      hydrated && hydrated.ss,
      hydrated && hydrated.idb,
    ], [0, 0, 0, true, true, 'podA_ls_secret_654', 'podA_ss_secret_321', 'podA_idb_secret_111']);

    // Prove durable checkpoint migrated to Pod B and restores cleanly!
    const cpListB = await runCmdAsync(marrowBin, [...remB, 'checkpoint', 'list', 'p2'], envB);
    const importedCpId = impOkB.json.checkpoint_ids[0];
    const cpRestoreB = await runCmdAsync(marrowBin, [...remB, 'checkpoint', 'restore', 'p2', importedCpId], envB);
    const snapRestoredB = await runCmdAsync(marrowBin, [...remB, 'snapshot', 'p2'], envB);
    check('Pod B lists and restores imported durable checkpoint cleanly', [
      cpListB.code,
      Boolean(cpListB.json && cpListB.json.checkpoints.some(c => c.checkpoint_id === importedCpId && c.label === 'hydrated_v1' && c.durable === true)),
      cpRestoreB.code,
      snapRestoredB.code,
      Boolean(snapRestoredB.json && snapRestoredB.json.title === 'Pod A Authenticated App'),
    ], [0, true, 0, 0, true]);

    // Verify JS SDK remote exportProfile -> importProfile with --overwrite on a LIVE mounted profile (p2)!
    const sdkBundlePath = path.join(dir, 'sdk_p1.marrowprofile');
    const jsExpClient = createMarrow({ remote: `127.0.0.1:${portA}`, tlsCa: pki.caCrt, authToken: AUTH_TOKEN_A });
    const jsImpClient = createMarrow({
      remote: `127.0.0.1:${portB}`, tlsCa: pki.caCrt,
      tlsClientCert: pki.cliCrt, tlsClientKey: pki.cliKey, authToken: AUTH_TOKEN_B,
    });
    const jsExpRes = await jsExpClient.session('p1').exportProfile({
      out: sdkBundlePath,
      passphrase: BUNDLE_KEY,
      includeCheckpoints: true,
      noProxy: true,
    });
    const jsImpRes = await jsImpClient.importProfile(sdkBundlePath, {
      as: 'p2',
      overwrite: true,
      passphrase: BUNDLE_KEY,
    });
    const jsBVerify = await jsImpClient.session('p2').fetch('GET', `${site}/whoami`);
    await jsExpClient.close();
    await jsImpClient.close();
    check('@marrow/sdk remote exportProfile + live-tab overwrite importProfile over mTLS', [
      jsExpRes.ok,
      fs.statSync(sdkBundlePath).mode & 0o777,
      jsImpRes.ok,
      jsImpRes.overwritten,
      JSON.parse(jsBVerify.body).cookie.includes('sid=podA_httponly_secret_987'),
    ], [true, 0o600, true, true, true]);

    // ---- 8b. SECURITY HARDENING REGRESSIONS (ENV-VAR ORACLE & REMOTE SERVER-PATH REFUSAL) ----
    // 1. Daemon-side passphrase_env allowlist on local Unix socket + full prohibition over remote TLS!
    const localMasterKeyOracle = await rawUnixRpc(sockA, {
      jsonrpc: '2.0', id: 101, method: 'profile.export',
      params: { profile: 'p1', passphrase_env: 'MARROW_MASTER_KEY' },
    });
    const localAuthTokOracle = await rawUnixRpc(sockA, {
      jsonrpc: '2.0', id: 102, method: 'profile.export',
      params: { profile: 'p1', passphrase_env: 'MARROW_AUTH_TOKEN' },
    });
    const localHomeOracle = await rawUnixRpc(sockA, {
      jsonrpc: '2.0', id: 103, method: 'profile.export',
      params: { profile: 'p1', passphrase_env: 'HOME' },
    });
    const localBarePrefix = await rawUnixRpc(sockA, {
      jsonrpc: '2.0', id: 104, method: 'profile.export',
      params: { profile: 'p1', passphrase_env: 'MARROW_BUNDLE_' },
    });
    const localAllowlisted = await rawUnixRpc(sockA, {
      jsonrpc: '2.0', id: 105, method: 'profile.export',
      params: { profile: 'p1', passphrase_env: 'MARROW_BUNDLE_LOCAL_OK' },
    });
    const remoteEnvBundleKey = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 106, method: 'profile.export', params: { profile: 'p1', passphrase_env: 'MARROW_BUNDLE_KEY' } },
    });
    const remoteEnvCustom = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 107, method: 'profile.export', params: { profile: 'p1', passphrase_env: 'MARROW_BUNDLE_LOCAL_OK' } },
    });
    const remoteEnvMasterKey = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 108, method: 'profile.export', params: { profile: 'p1', passphrase_env: 'MARROW_MASTER_KEY' } },
    });
    const remoteOmitPass = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 109, method: 'profile.export', params: { profile: 'p1' } },
    });
    const remoteImpEnv = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 110, method: 'profile.import', params: { bundle_b64: bundleBuf.toString('base64'), passphrase_env: 'MARROW_BUNDLE_KEY' } },
    });
    check('passphrase_env allowlists MARROW_BUNDLE_* locally (blocks MARROW_MASTER_KEY/AUTH_TOKEN) and is forbidden over remote TLS', [
      localMasterKeyOracle.error && localMasterKeyOracle.error.code,
      localAuthTokOracle.error && localAuthTokOracle.error.code,
      localHomeOracle.error && localHomeOracle.error.code,
      localBarePrefix.error && localBarePrefix.error.code,
      Boolean(localAllowlisted.result && localAllowlisted.result.ok === true),
      remoteEnvBundleKey.error && remoteEnvBundleKey.error.code,
      remoteEnvCustom.error && remoteEnvCustom.error.code,
      remoteEnvMasterKey.error && remoteEnvMasterKey.error.code,
      remoteOmitPass.error && remoteOmitPass.error.code,
      remoteImpEnv.error && remoteImpEnv.error.code,
    ], [-32602, -32602, -32602, -32602, true, -32602, -32602, -32602, -32602, -32602]);

    // 2. Authenticated remote TLS clients MUST NOT read or write server-side filesystem paths!
    const evilExpPath = path.join(dir, 'evil_remote_export.marrowprofile');
    const evilShotPath = path.join(dir, 'evil_remote_shot.png');
    const evilTapePath = path.join(dir, 'evil_remote_tape.bin');
    const remExpOut = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 201, method: 'profile.export', params: { profile: 'p1', out: evilExpPath, passphrase: BUNDLE_KEY } },
    });
    const remExpPath = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 202, method: 'profile.export', params: { profile: 'p1', path: evilExpPath, passphrase: BUNDLE_KEY } },
    });
    const remImpPath = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 203, method: 'profile.import', params: { path: bundlePath, passphrase: BUNDLE_KEY } },
    });
    const remImpFile = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 204, method: 'profile.import', params: { file: bundlePath, passphrase: BUNDLE_KEY } },
    });
    const remShotOut = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 205, method: 'screenshot', params: { profile: 'p1', out: evilShotPath } },
    });
    const remReplayStop = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 206, method: 'replay.stop_record', params: { path: evilTapePath } },
    });
    const remReplayStart = await rawTlsAuthedRpc({
      host: '127.0.0.1', port: portA, ca: pki.caCrt, token: AUTH_TOKEN_A,
      payloadObj: { jsonrpc: '2.0', id: 207, method: 'replay.start_replay', params: { path: bundlePath } },
    });
    const httpEvilExpBody = JSON.stringify({ jsonrpc: '2.0', id: 208, method: 'profile.export', params: { profile: 'p1', out: evilExpPath, passphrase: BUNDLE_KEY } });
    const httpEvilExp = await rawTlsRequest({
      host: '127.0.0.1', port: portA, ca: pki.caCrt,
      writeData: `POST /rpc HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${AUTH_TOKEN_A}\r\nContent-Length: ${Buffer.byteLength(httpEvilExpBody)}\r\n\r\n${httpEvilExpBody}`,
    });
    const httpEvilExpJson = httpEvilExp.data.includes('\r\n\r\n') ? JSON.parse(httpEvilExp.data.split('\r\n\r\n')[1]) : null;
    check('remote TLS (stream + HTTP /rpc) rejects server-side file paths on profile.export/import, screenshot, and replay (-32602)', [
      remExpOut.error && remExpOut.error.code,
      remExpPath.error && remExpPath.error.code,
      remImpPath.error && remImpPath.error.code,
      remImpFile.error && remImpFile.error.code,
      remShotOut.error && remShotOut.error.code,
      remReplayStop.error && remReplayStop.error.code,
      remReplayStart.error && remReplayStart.error.code,
      httpEvilExpJson && httpEvilExpJson.error && httpEvilExpJson.error.code,
      fs.existsSync(evilExpPath),
      fs.existsSync(evilShotPath),
      fs.existsSync(evilTapePath),
    ], [-32602, -32602, -32602, -32602, -32602, -32602, -32602, -32602, false, false, false]);

    // ---- 9. ZERO PLAINTEXT SECRETS IN POD B VAULT OR ANY DAEMON LOG ----
    const diskFiles = [vaultA, `${vaultA}-wal`, vaultB, `${vaultB}-wal`, logA, logB].filter(f => fs.existsSync(f));
    let leakedAnywhere = false;
    for (const f of diskFiles) {
      const raw = fs.readFileSync(f);
      for (const s of secretsToCheck) {
        if (raw.includes(Buffer.from(s, 'utf8'))) {
          console.error(`SECRET LEAK detected in ${path.basename(f)}`);
          leakedAnywhere = true;
        }
      }
    }
    check('0 plaintext secrets/tokens/keys in Pod A & B vaults (-wal) or daemon logs', leakedAnywhere, false);
  } finally {
    daemonA.kill('SIGTERM');
    daemonB.kill('SIGTERM');
    await Promise.all([daemonA.done, daemonB.done]);
    siteServer.close();
  }

  console.log(`\ncluster_gate: ${ok}/${ok + bad} passed`);
  process.exit(bad === 0 ? 0 : 1);
})().catch(err => {
  console.error('cluster_gate fatal:', err);
  process.exit(1);
});
