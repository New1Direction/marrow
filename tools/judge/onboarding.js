// End-to-end Onboarding & Progressive MCP Gate:
//  1. `marrow --version` and `marrow doctor` before marrowd starts (read-only, ok:false, hints,
//     --strict exit 1, --human, zero secret leak from MARROW_TIER3_CDP)
//  2. `marrow doctor` with running marrowd + --cdp-port (ok:true, daemon_rss_mb, daemon_uptime_s,
//     100% read-only, zero leaked master key or CDP token, mode_ok=false detection on 0644
//     vault/socket/cdp_file, short master key check)
//  3. Progressive MCP profiles (`--profile core` 5 tools, `--profile standard` 11 tools,
//     `--profile full` 25 tools, `MARROW_MCP_PROFILE=core`, CLI precedence, invalid profile exit 2,
//     measured >=65% byte/token reduction on core vs full, `marrow://tools/catalog` resource read,
//     and on-demand `tools/call` working under `--profile core`)
//  4. `docs/install.sh` end-to-end against a local HTTP server serving real `marrow`+`marrowd`
//     tarball + `SHA256SUMS` (valid install succeeds + runs doctor; tampered tarball and missing
//     checksum entry fail closed with non-zero exit and install nothing)
//
// usage: node tools/judge/onboarding.js WORKDIR
const { spawn, spawnSync, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const [dir] = process.argv.slice(2);
const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const marrowdBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const log = path.join(dir, 'marrowd.log');
const KEY = 'onboarding-canary-master-key-xyz99';
let cdpPort = 0;

const pickFreePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp
    ? want.test(g)
    : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cli = (args, extraEnv = {}, clearKeys = []) => {
  const env = { ...process.env };
  for (const k of clearKeys) delete env[k];
  Object.assign(env, extraEnv);
  const r = spawnSync(marrowBin, args, { encoding: 'utf8', timeout: 15000, env });
  return {
    code: r.status,
    out: r.stdout.trim(),
    err: r.stderr.trim(),
    json: (() => { try { return JSON.parse(r.stdout); } catch { return null; } })(),
  };
};

const spawnAsync = (cmd, args, opts = {}) => new Promise(resolve => {
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  let stdout = '';
  let stderr = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { stdout += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, opts.timeout || 20000);
  proc.on('exit', (code, sig) => {
    clearTimeout(timer);
    resolve({ status: code, signal: sig, stdout, stderr });
  });
});

class StdioClient {
  constructor(cmd, args, env = {}) {
    this.proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env });
    this.buf = '';
    this.stderr = '';
    this.messages = [];
    this.rawById = new Map();
    this.waiters = [];
    this.done = new Promise(resolve => {
      this.proc.on('exit', (code, sig) => {
        this._wake();
        resolve({ code, sig });
      });
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        const parsed = JSON.parse(line);
        if (parsed && parsed.id !== undefined) this.rawById.set(parsed.id, line);
        this.messages.push(parsed);
        this._wake();
      }
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', chunk => { this.stderr += chunk; });
  }
  _wake() { this.waiters.splice(0).forEach(fn => fn()); }
  send(obj) { this.proc.stdin.write(`${JSON.stringify(obj)}\n`); }
  async waitMsg(pred, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = this.messages.findIndex(pred);
      if (idx >= 0) return this.messages.splice(idx, 1)[0];
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise(resolve => {
        const t = setTimeout(resolve, Math.min(left, 50));
        this.waiters.push(() => { clearTimeout(t); resolve(); });
      });
    }
  }
  async close() {
    try { this.proc.stdin.end(); } catch {}
    return this.done;
  }
}

const mcpRun = (args, messages, extraEnv = {}, clearKeys = []) => {
  const env = { ...process.env };
  for (const k of clearKeys) delete env[k];
  Object.assign(env, extraEnv);
  const input = messages.map(m => JSON.stringify(m)).join('\n') + '\n';
  const r = spawnSync(marrowBin, args, { encoding: 'utf8', input, timeout: 15000, env });
  const lines = r.stdout.trim() ? r.stdout.trim().split('\n') : [];
  return {
    code: r.status,
    out: r.stdout,
    err: r.stderr.trim(),
    lines,
    msgs: lines.map(l => JSON.parse(l)),
  };
};

let daemon;
const startDaemon = async () => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(marrowdBin, [
    '--socket', sock, '--vault', vault, '--max-workers', '8', '--threads', '2',
    '--settle-ms', '200', '--cdp-port', String(cdpPort),
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(resolve => daemon.on('exit', (code, sig) => resolve(sig || code)));
  for (let i = 0; i < 100 && !fs.existsSync(sock + '.cdp'); i++) await sleep(20);
  await sleep(60);
};
const stopDaemon = async () => {
  if (!daemon) return 0;
  daemon.kill('SIGTERM');
  const rc = await daemon.done;
  daemon = null;
  return rc;
};

// Local fixture HTTP server for on-demand MCP open/fetch checks & install.sh tarball hosting.
const siteSrv = http.createServer((req, res) => {
  if (req.url === '/hello') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Onboarding Hello</title></head><body><h1>Ready</h1><button id="go">Go</button></body></html>');
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

(async () => {
  await new Promise(r => siteSrv.listen(0, '127.0.0.1', r));
  const siteUrl = `http://127.0.0.1:${siteSrv.address().port}`;

  // ---- 1. `--version` and `marrow doctor` BEFORE daemon starts (read-only) ----
  const ver = cli(['--version']);
  check('marrow --version exits 0', [ver.code, ver.out], [0, 'marrow 0.9.0']);

  const missingSock = path.join(dir, 'absent.sock');
  const missingVault = path.join(dir, 'absent-dir', 'v.db');
  const clearEnv = [
    'MARROW_MASTER_KEY', 'MARROW_SOCKET', 'MARROW_VAULT', 'MARROW_CDP_FILE',
    'MARROW_TIER3_BIN', 'MARROW_TIER3_CDP', 'MARROW_NO_WASM', 'MARROW_MCP_PROFILE',
  ];

  const docOffline = cli(
    ['doctor', '--json', '--socket', missingSock, '--vault', missingVault],
    {
      MARROW_NO_WASM: '1',
      MARROW_MCP_PROFILE: 'core',
      MARROW_TIER3_CDP: 'ws://127.0.0.1:9222/canary_cdp_tok_987/devtools/browser',
    },
    clearEnv,
  );
  const d0 = docOffline.json;
  check('doctor offline exits 0 with clean structured JSON', [
    docOffline.code,
    Boolean(d0 && d0.ok === false && d0.version === '0.9.0'),
    /^(linux|darwin)\/(aarch64|arm64|x86_64)$/.test(d0 && d0.platform || ''),
    Boolean(d0 && d0.socket.path === missingSock && d0.socket.exists === false && d0.socket.daemon_reachable === false && d0.socket.daemon_rss_mb === null && d0.socket.daemon_uptime_s === null),
    Boolean(d0 && d0.vault.path === missingVault && d0.vault.exists === false && d0.vault.size_bytes === 0),
    Boolean(d0 && d0.master_key_set === false),
    Boolean(d0 && d0.cdp_file.exists === false),
    Boolean(d0 && d0.wasm_disabled_env === true && d0.mcp_profile_env === 'core'),
    Boolean(d0 && Array.isArray(d0.tier3.detected_bins)),
    Boolean(d0 && Array.isArray(d0.hints) && d0.hints.length >= 2),
  ], [0, true, true, true, true, true, true, true, true, true]);

  check('doctor offline is 100% read-only (creates no files/dirs)', [
    fs.existsSync(missingSock),
    fs.existsSync(missingVault),
    fs.existsSync(path.dirname(missingVault)),
  ], [false, false, false]);

  check('doctor offline never leaks MARROW_TIER3_CDP secret token', [
    d0 && d0.tier3.configured_cdp,
    docOffline.out.includes('canary_cdp_tok_987'),
    docOffline.err.includes('canary_cdp_tok_987'),
  ], ['ws://127.0.0.1:9222/[redacted]', false, false]);

  const docStrictOff = cli(['doctor', '--strict', '--socket', missingSock, '--vault', missingVault], {}, clearEnv);
  check('doctor --strict exits 1 when daemon & key missing', [docStrictOff.code, docStrictOff.json && docStrictOff.json.ok], [1, false]);

  const docHuman = cli(['doctor', '--human', '--socket', missingSock, '--vault', missingVault], {}, clearEnv);
  check('doctor --human exits 0 and renders summary', [docHuman.code, docHuman.out.includes('Marrow 0.9.0'), docHuman.out.includes('NOT READY')], [0, true, true]);

  const docBadProf = cli(['doctor', '--socket', missingSock, '--vault', missingVault], { MARROW_MCP_PROFILE: 'bogus' }, clearEnv);
  check('doctor flags invalid MARROW_MCP_PROFILE', [docBadProf.code, docBadProf.json && docBadProf.json.ok, docBadProf.json && docBadProf.json.hints.some(h => h.includes('MARROW_MCP_PROFILE'))], [0, false, true]);

  // ---- 2. `marrow doctor` WITH running daemon + secret & mode_ok checks ----
  cdpPort = await pickFreePort();
  await startDaemon();
  const cdpRaw = fs.readFileSync(sock + '.cdp', 'utf8').trim();
  const cdpToken = new URL(cdpRaw).pathname.split('/')[1];
  const vaultStatBefore = fs.statSync(vault);

  const docLive = cli(
    ['doctor', '--json', '--socket', sock, '--vault', vault],
    { MARROW_MASTER_KEY: KEY },
    clearEnv,
  );
  const d1 = docLive.json;
  const vaultStatAfter = fs.statSync(vault);
  const daemonStatsAfter = cli(['--socket', sock, 'stats']).json;
  check('doctor live healthy reports ok:true, rss_mb, uptime_s, mode_ok:true', [
    docLive.code,
    Boolean(d1 && d1.ok === true),
    Boolean(d1 && d1.socket.exists === true && d1.socket.mode_ok === true && d1.socket.daemon_reachable === true),
    Boolean(d1 && typeof d1.socket.daemon_rss_mb === 'number' && d1.socket.daemon_rss_mb > 0),
    Boolean(d1 && typeof d1.socket.daemon_uptime_s === 'number' && d1.socket.daemon_uptime_s >= 0),
    Boolean(d1 && d1.vault.exists === true && d1.vault.mode_ok === true && d1.vault.size_bytes === vaultStatBefore.size),
    Boolean(d1 && d1.master_key_set === true),
    Boolean(d1 && d1.cdp_file.exists === true && d1.cdp_file.mode_ok === true),
    Boolean(d1 && d1.hints.length === 0),
  ], [0, true, true, true, true, true, true, true, true]);

  check('doctor live --strict exits 0 when healthy', cli(['doctor', '--strict', '--socket', sock, '--vault', vault], { MARROW_MASTER_KEY: KEY }, clearEnv).code, 0);

  check('doctor live is read-only and leaks ZERO secrets (master key & CDP token)', [
    vaultStatAfter.size === vaultStatBefore.size,
    vaultStatAfter.mtimeMs === vaultStatBefore.mtimeMs,
    daemonStatsAfter.mounts,
    daemonStatsAfter.live_workers,
    docLive.out.includes(KEY),
    docLive.err.includes(KEY),
    docLive.out.includes(cdpToken),
    docLive.err.includes(cdpToken),
  ], [true, true, 0, 0, false, false, false, false]);

  // Short master key (<16 chars) rejected cleanly without leaking value.
  const shortKey = 'short-canary-9';
  const docShortKey = cli(['doctor', '--strict', '--socket', sock, '--vault', vault], { MARROW_MASTER_KEY: shortKey }, clearEnv);
  check('doctor flags short MARROW_MASTER_KEY without leaking value', [
    docShortKey.code,
    docShortKey.json && docShortKey.json.ok,
    docShortKey.json && docShortKey.json.master_key_set,
    docShortKey.json && docShortKey.json.hints.some(h => h.includes('16 characters')),
    docShortKey.out.includes(shortKey),
  ], [1, false, true, true, false]);

  // Bad mode_ok detection on 0644 vault, socket, and cdp_file!
  fs.chmodSync(vault, 0o644);
  const docBadVault = cli(['doctor', '--strict', '--socket', sock, '--vault', vault], { MARROW_MASTER_KEY: KEY }, clearEnv);
  fs.chmodSync(vault, 0o600);
  check('doctor detects bad 0644 vault permissions', [
    docBadVault.code,
    docBadVault.json && docBadVault.json.ok,
    docBadVault.json && docBadVault.json.vault.exists,
    docBadVault.json && docBadVault.json.vault.mode_ok,
    docBadVault.json && docBadVault.json.hints.some(h => h.includes('chmod 0600')),
  ], [1, false, true, false, true]);

  fs.chmodSync(sock, 0o644);
  const docBadSock = cli(['doctor', '--strict', '--socket', sock, '--vault', vault], { MARROW_MASTER_KEY: KEY }, clearEnv);
  fs.chmodSync(sock, 0o600);
  check('doctor detects bad 0644 socket permissions', [
    docBadSock.code,
    docBadSock.json && docBadSock.json.ok,
    docBadSock.json && docBadSock.json.socket.exists,
    docBadSock.json && docBadSock.json.socket.mode_ok,
    docBadSock.json && docBadSock.json.hints.some(h => h.includes('chmod 0600')),
  ], [1, false, true, false, true]);

  fs.chmodSync(sock + '.cdp', 0o644);
  const docBadCdp = cli(['doctor', '--strict', '--socket', sock, '--vault', vault], { MARROW_MASTER_KEY: KEY }, clearEnv);
  fs.chmodSync(sock + '.cdp', 0o600);
  check('doctor detects bad 0644 cdp_file permissions without leaking token', [
    docBadCdp.code,
    docBadCdp.json && docBadCdp.json.ok,
    docBadCdp.json && docBadCdp.json.cdp_file.exists,
    docBadCdp.json && docBadCdp.json.cdp_file.mode_ok,
    docBadCdp.out.includes(cdpToken),
  ], [1, false, true, false, false]);

  // ---- 3. Progressive MCP Tool Profiles (`core`, `standard`, `full`, catalog, on-demand call) ----
  const initReq = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } };
  const listReq = { jsonrpc: '2.0', id: 2, method: 'tools/list' };
  const resListReq = { jsonrpc: '2.0', id: 3, method: 'resources/list' };
  const catReq = { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'marrow://tools/catalog' } };

  const mcpFull = mcpRun(['--socket', sock, 'mcp', '--profile', 'full'], [initReq, listReq], {}, ['MARROW_MCP_PROFILE']);
  const mcpDefault = mcpRun(['--socket', sock, 'mcp'], [initReq, listReq], {}, ['MARROW_MCP_PROFILE']);
  const mcpStd = mcpRun(['--socket', sock, 'connect', 'mcp', '--profile', 'standard'], [initReq, listReq], {}, ['MARROW_MCP_PROFILE']);
  const mcpEnvCore = mcpRun(['--socket', sock, 'mcp'], [initReq, listReq], { MARROW_MCP_PROFILE: 'core' }, ['MARROW_MCP_PROFILE']);
  const mcpOverride = mcpRun(['--socket', sock, 'mcp', '--profile', 'standard'], [initReq, listReq], { MARROW_MCP_PROFILE: 'core' }, ['MARROW_MCP_PROFILE']);

  // Live async session for `--profile core` testing tools/list, catalog, and on-demand tools/call!
  const coreEnv = { ...process.env };
  delete coreEnv.MARROW_MCP_PROFILE;
  const coreClient = new StdioClient(marrowBin, ['--socket', sock, 'mcp', '--profile', 'core'], coreEnv);
  coreClient.send(initReq);
  await coreClient.waitMsg(m => m.id === 1);
  coreClient.send(listReq);
  coreClient.send(resListReq);
  coreClient.send(catReq);
  const coreListMsg = await coreClient.waitMsg(m => m.id === 2);
  const coreResListMsg = await coreClient.waitMsg(m => m.id === 3);
  const coreCatMsg = await coreClient.waitMsg(m => m.id === 4);

  // On-demand tools/call for non-core tools (`profile_create`, `stats`) and core tool (`open`)!
  coreClient.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'profile_create', arguments: { count: 2 } } });
  const coreCreateMsg = await coreClient.waitMsg(m => m.id === 5);
  coreClient.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'stats', arguments: {} } });
  coreClient.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p1', url: `${siteUrl}/hello`, interactive: true } } });
  const coreStatsMsg = await coreClient.waitMsg(m => m.id === 6);
  const coreOpenMsg = await coreClient.waitMsg(m => m.id === 7);
  const coreExit = await coreClient.close();

  const fullTools = mcpFull.msgs[1].result.tools;
  const defaultTools = mcpDefault.msgs[1].result.tools;
  const stdTools = mcpStd.msgs[1].result.tools;
  const coreTools = coreListMsg.result.tools;
  const envCoreTools = mcpEnvCore.msgs[1].result.tools;
  const overrideTools = mcpOverride.msgs[1].result.tools;

  const fullBytes = Buffer.byteLength(mcpFull.lines[1], 'utf8');
  const stdBytes = Buffer.byteLength(mcpStd.lines[1], 'utf8');
  const coreBytes = Buffer.byteLength(coreClient.rawById.get(2), 'utf8');
  const coreReductionPct = +(((1 - coreBytes / fullBytes) * 100).toFixed(2));
  const stdReductionPct = +(((1 - stdBytes / fullBytes) * 100).toFixed(2));

  check('mcp --profile full & default return 31 tools identically', [
    mcpFull.code,
    fullTools.length,
    defaultTools.length,
    mcpFull.lines[1] === mcpDefault.lines[1],
  ], [0, 31, 31, true]);

  const wantCoreNames = ['open', 'snapshot', 'act', 'wait', 'fetch'];
  const wantStdNames = [
    'profile_create', 'profile_get', 'open', 'snapshot', 'act', 'preview',
    'wait', 'fetch', 'checkpoint_create', 'checkpoint_restore', 'stats',
  ];
  check('mcp --profile core returns exact 5 essential tools with valid schemas', [
    coreExit.code,
    coreTools.map(t => t.name),
    coreTools.every(t => t.inputSchema && t.inputSchema.type === 'object' && Boolean(t.annotations)),
  ], [0, wantCoreNames, true]);

  check('mcp connect --profile standard returns exact 11 tools', [
    mcpStd.code,
    stdTools.map(t => t.name),
  ], [0, wantStdNames]);

  check('MARROW_MCP_PROFILE=core env var and CLI --profile precedence', [
    mcpEnvCore.code,
    envCoreTools.map(t => t.name),
    overrideTools.length,
  ], [0, wantCoreNames, 11]);

  check('core profile cuts tools/list payload by >= 65% vs full', coreReductionPct >= 65.0, true);

  const resList = coreResListMsg.result.resources;
  const catText = coreCatMsg.result.contents[0].text;
  const catJson = JSON.parse(catText);
  check('marrow://tools/catalog exposed in resources/list and readable via resources/read', [
    resList.some(r => r.uri === 'marrow://tools/catalog'),
    resList.some(r => r.uri === 'marrow://stats'),
    catJson.active_profile,
    catJson.on_demand_call_supported,
    catJson.profiles.core.length,
    catJson.profiles.standard.length,
    catJson.profiles.full.length,
    catJson.tools.length,
  ], [true, true, 'core', true, 5, 11, 31, 31]);

  const callCreate = coreCreateMsg.result;
  const callStats = coreStatsMsg.result;
  const callOpen = coreOpenMsg.result;
  check('on-demand tools/call works under --profile core for non-core & core tools', [
    callCreate.isError,
    JSON.parse(callCreate.content[0].text).count,
    callStats.isError,
    JSON.parse(callStats.content[0].text).vaulted_profiles >= 2,
    callOpen.isError,
    callOpen.content[0].text.startsWith('Onboarding Hello | '),
  ], [false, 2, false, true, false, true]);

  const badProfFlag = cli(['mcp', '--profile', 'bogus'], {}, ['MARROW_MCP_PROFILE']);
  const badProfEnv = cli(['mcp'], { MARROW_MCP_PROFILE: 'bogus' }, ['MARROW_MCP_PROFILE']);
  check('invalid MCP profile flag & env fail closed with exit 2', [badProfFlag.code, badProfEnv.code], [2, 2]);

  // ---- 4. `docs/install.sh` End-to-End Verification (real tarball + SHA256SUMS + tamper) ----
  const installScript = path.join(root, 'docs/install.sh');
  const syntaxRes = spawnSync('bash', ['-n', installScript], { encoding: 'utf8' });
  const helpRes = spawnSync('bash', [installScript, '--help'], { encoding: 'utf8' });
  const dryRes = spawnSync('bash', [installScript, '--dry-run'], { encoding: 'utf8' });
  check('docs/install.sh syntax, --help, and --dry-run', [
    syntaxRes.status,
    helpRes.status,
    helpRes.stdout.includes('MARROW_BASE_URL'),
    dryRes.status,
    dryRes.stdout.includes('SHA-256'),
  ], [0, 0, true, 0, true]);

  const platOs = os.platform() === 'darwin' ? 'darwin' : 'linux';
  const archRaw = os.arch();
  const arch = platOs === 'darwin'
    ? (archRaw === 'x64' ? 'x86_64' : archRaw)
    : (archRaw === 'x64' ? 'x86_64' : archRaw === 'arm64' ? 'aarch64' : archRaw);
  const tarballName = `marrow-${platOs}-${arch}.tar.gz`;
  const serveDir = path.join(dir, 'release-serve');
  const stageDir = path.join(dir, 'release-stage');
  fs.mkdirSync(serveDir, { recursive: true });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.copyFileSync(marrowBin, path.join(stageDir, 'marrow'));
  fs.copyFileSync(marrowdBin, path.join(stageDir, 'marrowd'));
  fs.chmodSync(path.join(stageDir, 'marrow'), 0o755);
  fs.chmodSync(path.join(stageDir, 'marrowd'), 0o755);

  const tarPath = path.join(serveDir, tarballName);
  execFileSync('tar', ['-czf', tarPath, '-C', stageDir, 'marrow', 'marrowd']);
  const validSha = crypto.createHash('sha256').update(fs.readFileSync(tarPath)).digest('hex');
  fs.writeFileSync(path.join(serveDir, 'SHA256SUMS'), `${validSha}  ${tarballName}\n`);

  const releaseSrv = http.createServer((req, res) => {
    const base = path.basename(req.url || '/');
    const fp = path.join(serveDir, base);
    if (!fs.existsSync(fp)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200);
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise(r => releaseSrv.listen(0, '127.0.0.1', r));
  const releaseUrl = `http://127.0.0.1:${releaseSrv.address().port}`;

  // Valid install against local HTTP server -> installs binaries (0755) + runs `marrow doctor`!
  const goodInstallDir = path.join(dir, 'installed-ok');
  const goodInstall = await spawnAsync('bash', [installScript], {
    timeout: 20000,
    env: {
      ...process.env,
      MARROW_BASE_URL: releaseUrl,
      MARROW_INSTALL_DIR: goodInstallDir,
      MARROW_SOCKET: sock,
      MARROW_VAULT: vault,
      MARROW_MASTER_KEY: KEY,
    },
  });
  const instDocJson = (() => { try { return JSON.parse(goodInstall.stdout.trim()); } catch { return null; } })();
  const instMarrowMode = fs.existsSync(path.join(goodInstallDir, 'marrow'))
    ? (fs.statSync(path.join(goodInstallDir, 'marrow')).mode & 0o777).toString(8) : 'missing';
  const instMarrowdMode = fs.existsSync(path.join(goodInstallDir, 'marrowd'))
    ? (fs.statSync(path.join(goodInstallDir, 'marrowd')).mode & 0o777).toString(8) : 'missing';
  const installedVer = spawnSync(path.join(goodInstallDir, 'marrow'), ['--version'], { encoding: 'utf8' });
  check('docs/install.sh valid install + SHA-256 verify + 0755 + live doctor', [
    goodInstall.status,
    instMarrowMode,
    instMarrowdMode,
    Boolean(instDocJson && instDocJson.ok === true && instDocJson.version === '0.9.0'),
    installedVer.status,
    (installedVer.stdout || '').trim(),
    goodInstall.stdout.includes(KEY) || goodInstall.stderr.includes(KEY),
  ], [0, '755', '755', true, 0, 'marrow 0.9.0', false]);

  // Tampered tarball -> MUST fail closed with non-zero exit and install NOTHING!
  const badInstallDir = path.join(dir, 'installed-tampered');
  const origBytes = fs.readFileSync(tarPath);
  const tampered = Buffer.from(origBytes);
  tampered[tampered.length - 1] ^= 0xff;
  fs.writeFileSync(tarPath, tampered);
  const badInstall = await spawnAsync('bash', [installScript], {
    timeout: 15000,
    env: { ...process.env, MARROW_BASE_URL: releaseUrl, MARROW_INSTALL_DIR: badInstallDir },
  });
  check('docs/install.sh tampered tarball fails closed and installs nothing', [
    badInstall.status !== 0,
    /checksum mismatch/i.test(badInstall.stderr),
    fs.existsSync(path.join(badInstallDir, 'marrow')),
    fs.existsSync(path.join(badInstallDir, 'marrowd')),
  ], [true, true, false, false]);

  // Missing entry in SHA256SUMS -> MUST fail closed and install NOTHING!
  fs.writeFileSync(tarPath, origBytes);
  fs.writeFileSync(path.join(serveDir, 'SHA256SUMS'), '0000000000000000000000000000000000000000000000000000000000000000  other-file.tar.gz\n');
  const missingSumDir = path.join(dir, 'installed-missing-sum');
  const missingSumInstall = await spawnAsync('bash', [installScript], {
    timeout: 15000,
    env: { ...process.env, MARROW_BASE_URL: releaseUrl, MARROW_INSTALL_DIR: missingSumDir },
  });
  check('docs/install.sh missing SHA256SUMS entry fails closed and installs nothing', [
    missingSumInstall.status !== 0,
    fs.existsSync(path.join(missingSumDir, 'marrow')),
    fs.existsSync(path.join(missingSumDir, 'marrowd')),
  ], [true, false, false]);

  releaseSrv.close();
  check('clean daemon stop', await stopDaemon(), 0);
  siteSrv.close();

  console.log(JSON.stringify({
    checks: ok + bad,
    passed: ok,
    failed: bad,
    mcp_payload_bytes: {
      full: fullBytes,
      standard: stdBytes,
      core: coreBytes,
      standard_reduction_pct: stdReductionPct,
      core_reduction_pct: coreReductionPct,
    },
  }));
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL onboarding_gate crashed:', e);
  try { await stopDaemon(); } catch {}
  try { siteSrv.close(); } catch {}
  process.exit(1);
});
