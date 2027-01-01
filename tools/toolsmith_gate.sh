#!/bin/sh
# Marrow Adaptive Toolsmith End-to-End Multi-Agent Gate:
#  1. Blocked HTML site (/products -> 403) with sanctioned /products.json (containing fake secrets):
#     - Agent 1 (p1, holding private cookies) adapts, redacts secrets, finishes task, saves tool
#       AES-256-GCM encrypted in vault.db (mode 0600, ZERO plaintext in vault.db/-wal/-shm).
#     - Agent 2 (p2, different profile) reuses saved tool with 0 discovery probes, < 2 ms, 0 cookie leaks.
#     - SIGKILL daemon restart -> Agent 3 (p3) STILL inherits saved encrypted tool with 0 probes!
#  2. Blocked HTML sites with RSS feed (/rss.xml) and /llms.txt: auto-discovery, synthesis, self-test,
#     redaction, and cross-agent reuse.
#  3. Auto-repair: server migrates /v1/feed.json -> /rss.xml; Agent 4 detects stale failure,
#     auto-discovers /rss.xml, re-tests, updates encrypted registry, finishes task; Agent 4b reuses!
#  4. Negative Security Controls:
#     - Pure CAPTCHA site (incl. soft-404 HTML on /llms.txt): honest blocked_human_required, 0 bypasses,
#       honest Marrow/0.1 UA on 100% of requests, 0 saved tools.
#     - CapabilityPolicy egress firewall denying origin X: Agent 5 blocked (-32016) with 0 TCP bytes
#       even when Agent 1 already saved a shared tool for origin X.
#     - Cross-origin SSRF recipe & unsafe method/metadata/secret recipes: rejected at validation (-32602)
#       with 0 network bytes.
#     - Cross-origin 302 redirect trap: blocked fail-closed with 0 bytes hitting redirect target.
#     - CLI tool subcommands, --no-shared-tools, and MCP marrow://tools/registry + on-demand tools/call
#       (preserving exact 31 catalog tools in tools/list).
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$d"' EXIT

node - "$d" <<'NODE' || { tail -50 "$d/marrowd.log" 2>/dev/null || true; exit 1; }
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const [dir] = process.argv.slice(2);
const root = process.cwd();
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logFile = path.join(dir, 'marrowd.log');
const KEY = 'toolsmith-gate-master-key-0123456789';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 900)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cli = (args, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(path.join(root, 'build/marrow'), ['--socket', sock, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let out = '';
  let err = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', c => { out += c; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', c => { err += c; });
  const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 20000);
  proc.on('exit', code => {
    clearTimeout(t);
    out = out.trim();
    err = err.trim();
    const parse = s => { try { return JSON.parse(s); } catch { return null; } };
    resolve({ code, out, err, json: parse(out), errJson: parse(err) });
  });
});

class StdioMcp {
  constructor(socketPath) {
    this.proc = spawn(path.join(root, 'build/marrow'), ['--socket', socketPath, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.buf = '';
    this.messages = [];
    this.waiters = [];
    this.done = new Promise(resolve => this.proc.on('exit', code => resolve(code)));
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg = null;
        try { msg = JSON.parse(line); } catch {}
        if (!msg) continue;
        this.messages.push(msg);
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i].pred(msg)) {
            const w = this.waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg);
            break;
          }
        }
      }
    });
  }
  send(obj) { this.proc.stdin.write(JSON.stringify(obj) + '\n'); }
  waitMsg(pred, ms = 10000) {
    for (let i = 0; i < this.messages.length; i++) {
      if (pred(this.messages[i])) return Promise.resolve(this.messages.splice(i, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('mcp timeout')), ms);
      this.waiters.push({ pred, resolve, timer });
    });
  }
  async close() {
    try { this.proc.stdin.end(); } catch {}
    return await this.done;
  }
}

const listenHttp = handler => new Promise(resolve => {
  const srv = http.createServer(handler);
  srv.listen(0, '127.0.0.1', () => {
    const port = srv.address().port;
    resolve({ srv, port, origin: `http://127.0.0.1:${port}` });
  });
});

const startDaemon = async () => {
  try { fs.unlinkSync(sock); } catch {}
  const logFd = fs.openSync(logFile, 'a');
  const d = spawn(path.join(root, 'build/marrowd'), ['--socket', sock, '--vault', vault, '--threads', '4'], {
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  for (let i = 0; i < 80; i++) {
    if (fs.existsSync(sock)) {
      const st = await cli(['stats']);
      if (st.code === 0 && st.json) return d;
    }
    await sleep(50);
  }
  throw new Error('marrowd failed to start');
};

const scanVaultPlaintext = needles => {
  const hits = [];
  for (const suffix of ['', '-wal', '-shm']) {
    const p = vault + suffix;
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p);
    for (const needle of needles) {
      if (raw.includes(Buffer.from(needle, 'utf8'))) {
        hits.push(`${path.basename(p)}:${needle}`);
      }
    }
  }
  return hits;
};

(async () => {
  const allUas = [];
  const checkHonestUa = req => {
    const ua = String(req.headers['user-agent'] || '');
    allUas.push(ua);
    return ua;
  };

  // ---- Server 1: Blocked /products HTML (403) + Sanctioned /products.json (with fake secrets) ----
  const shopLog = { reqs: [], apiCookies: [], apiAuths: [], conns: 0, bytes: 0 };
  const shop = await listenHttp((req, res) => {
    const ua = checkHonestUa(req);
    shopLog.reqs.push({ path: req.url, accept: req.headers.accept || '', ua, cookie: req.headers.cookie || '', auth: req.headers.authorization || '' });
    if (req.url === '/set-cookie') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Set-Cookie': 'p1_private_sid=SUPER_SECRET_P1_COOKIE_XYZ; Path=/; HttpOnly',
      });
      res.end('<html><body><h1>Session Ready</h1><p>Welcome back to the catalog portal with plenty of visible content for normal load.</p></body></html>');
      return;
    }
    if (req.url === '/products') {
      res.writeHead(403, { 'Content-Type': 'text/html' });
      res.end('<html><head><script type="application/ld+json">{"@type":"WebPage","name":"Access Denied Boilerplate"}</script></head><body><h1>403 Forbidden</h1><p>Access Denied - Bot Detection</p></body></html>');
      return;
    }
    if (req.url === '/products.json') {
      if (req.headers.cookie) shopLog.apiCookies.push(req.headers.cookie);
      if (req.headers.authorization) shopLog.apiAuths.push(req.headers.authorization);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        products: [
          {
            id: 1,
            name: 'Titanium Compass',
            price: 89.5,
            api_key: 'sk-ant-api03_CANARYSECRET0123456789abcd',
            note: 'internal token ghp_0123456789abcdefghij9876',
          },
          { id: 2, name: 'Ceramic Mug', price: 24.0, note: 'field ready' },
        ],
      }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  shop.srv.on('connection', s => {
    shopLog.conns++;
    s.on('data', chunk => { shopLog.bytes += chunk.length; });
  });

  // ---- Server 2: Blocked HTML w/ RSS feed ----
  const rssLog = { reqs: [] };
  const rssSrv = await listenHttp((req, res) => {
    checkHonestUa(req);
    rssLog.reqs.push(req.url);
    if (req.url === '/articles') {
      res.writeHead(403, { 'Content-Type': 'text/html' });
      res.end('<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body>Bot check</body></html>');
      return;
    }
    if (req.url === '/rss.xml') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Engineering Feed</title>
        <item><title>Marrow Adaptive Toolsmith</title><link>${rssSrv.origin}/post/1?api_key=rss_secret_99</link><description>AWS key AKIAIOSFODNN7EXAMPLE redacted</description></item>
        <item><title>Zero Bypass Architecture</title><link>${rssSrv.origin}/post/2</link><description>Public syndication works cleanly</description></item>
      </channel></rss>`);
      return;
    }
    res.writeHead(404); res.end('404');
  });

  // ---- Server 3: Blocked HTML w/ /llms.txt ----
  const llmsLog = { reqs: [] };
  const llmsSrv = await listenHttp((req, res) => {
    checkHonestUa(req);
    llmsLog.reqs.push(req.url);
    if (req.url === '/docs') {
      res.writeHead(503, { 'Content-Type': 'text/html' });
      res.end('<html><body>Just a moment...</body></html>');
      return;
    }
    if (req.url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`# Acme Docs\n> Official machine-readable docs\n\n## Endpoints\n- [Catalog](${llmsSrv.origin}/api/catalog?token=llms_secret_tok_77): Public items\n- [Status](${llmsSrv.origin}/status): Live health\n`);
      return;
    }
    res.writeHead(404); res.end('404');
  });

  // ---- Server 4: Auto-Repair (/v1/feed.json -> /rss.xml) ----
  let repairMode = 'v1';
  const repairLog = { reqs: [] };
  const repairSrv = await listenHttp((req, res) => {
    checkHonestUa(req);
    repairLog.reqs.push({ mode: repairMode, path: req.url });
    if (req.url === '/news') {
      res.writeHead(403, { 'Content-Type': 'text/html' });
      if (repairMode === 'v1') {
        res.end('<html><head><link rel="alternate" type="application/json" href="/v1/feed.json"></head><body>Blocked</body></html>');
      } else {
        res.end('<html><body>Blocked after API migration</body></html>');
      }
      return;
    }
    if (req.url === '/v1/feed.json') {
      if (repairMode === 'v1') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ title: 'Breaking V1 Story', url: `${repairSrv.origin}/story-1` }] }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'v1 endpoint deprecated' }));
      }
      return;
    }
    if (req.url === '/rss.xml' && repairMode === 'v2') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Migrated News</title>
        <item><title>Breaking V2 Migrated</title><link>${repairSrv.origin}/story-2</link><description>Auto-repaired feed</description></item>
      </channel></rss>`);
      return;
    }
    res.writeHead(404); res.end('404');
  });

  // ---- Server 5: Pure CAPTCHA-Walled Site (NO public API/feed/llms.txt; soft-404 HTML on /llms.txt) ----
  const captchaLog = { reqs: [] };
  const captchaSrv = await listenHttp((req, res) => {
    checkHonestUa(req);
    captchaLog.reqs.push(req.url);
    if (req.url === '/llms.txt') {
      // Soft-404 trap: 200 OK HTML CAPTCHA interstitial must NEVER be misclassified as llms.txt!
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><body><div class="cf-turnstile">Verify you are human</div></body></html>');
      return;
    }
    res.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' });
    res.end('<html><body><h1>Security Check</h1><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script><p>Please complete the CAPTCHA</p></body></html>');
  });

  // ---- Raw TCP Canary Server (for SSRF & cross-origin redirect negative controls — must get 0 connections / 0 bytes!) ----
  let ssrfConns = 0;
  let ssrfBytes = 0;
  const ssrfSrv = net.createServer(s => {
    ssrfConns++;
    s.on('data', chunk => { ssrfBytes += chunk.length; });
    s.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 17\r\n\r\n{"leaked":"oops"}');
  });
  await new Promise(r => ssrfSrv.listen(0, '127.0.0.1', r));
  const ssrfPort = ssrfSrv.address().port;

  // ---- Server 6: Cross-Origin 302 Redirect Trap ----
  const redirSrv = await listenHttp((req, res) => {
    checkHonestUa(req);
    if (req.url === '/trap') {
      res.writeHead(403, { 'Content-Type': 'text/html' });
      res.end('<html><body>Forbidden</body></html>');
      return;
    }
    if (req.url === '/trap.json') {
      res.writeHead(302, { Location: `http://127.0.0.1:${ssrfPort}/internal-secret` });
      res.end();
      return;
    }
    res.writeHead(404); res.end('404');
  });

  let daemon = await startDaemon();
  try {
    const pc = await cli(['profile', 'create', '--count', '6']);
    check('create 6 isolated profiles', [pc.code, pc.json && pc.json.count], [0, 6]);

    // ==== 1. Blocked HTML + Sanctioned JSON API + Secret Redaction + Cross-Agent Reuse + SIGKILL Restart ====
    const seedCk = await cli(['open', 'p1', `${shop.origin}/set-cookie`]);
    check('Agent 1 seeds private cookie on shop origin', [seedCk.code, seedCk.json && seedCk.json.status], [0, 200]);

    shopLog.reqs.length = 0;
    shopLog.apiCookies.length = 0;
    shopLog.apiAuths.length = 0;
    const a1 = await cli(['open', 'p1', `${shop.origin}/products`, '--auto-adapt']);
    check('1a. Agent 1 adapts blocked /products via /products.json and redacts fake secrets', [
      a1.code,
      a1.json && a1.json.adapted,
      a1.json && a1.json.status,
      a1.json && a1.json.tool_reused,
      a1.json && a1.json.tool_created,
      a1.json && a1.json.saved_to_registry,
      a1.json && a1.json.probes_tried >= 1 && a1.json.probes_tried <= 6,
      a1.json && a1.json.item_count,
      a1.json && a1.json.secrets_redacted >= 2,
      a1.out.includes('Titanium Compass'),
      a1.out.includes('sk-ant-api03_CANARYSECRET'),
      a1.out.includes('ghp_0123456789'),
      a1.out.includes('SUPER_SECRET_P1_COOKIE_XYZ'),
      shopLog.apiCookies.length,
      shopLog.apiAuths.length,
    ], [0, true, 'ok', false, true, true, true, 2, true, true, false, false, false, 0, 0]);

    const shopToolId = a1.json && a1.json.tool ? a1.json.tool.id : '';
    check('1a. saved tool is verified, GET-only, json_api, exact_path scope, with SHA-256 recipe digest', [
      Boolean(shopToolId),
      a1.json && a1.json.scope,
      a1.json && a1.json.relevance,
      a1.json && a1.json.tool && a1.json.tool.scope,
      a1.json && a1.json.tool && a1.json.tool.verified,
      a1.json && a1.json.tool && a1.json.tool.method,
      a1.json && a1.json.tool && a1.json.tool.strategy,
      Boolean(a1.json && a1.json.tool && a1.json.tool.recipe_sha256 && a1.json.tool.recipe_sha256.length === 64),
    ], [true, 'exact_path', 'exact', 'exact_path', true, 'GET', 'json_api', true]);

    const vMode = fs.statSync(vault).mode & 0o777;
    const plainLeaks = scanVaultPlaintext([
      'products.json',
      shopToolId,
      'Titanium Compass',
      'SUPER_SECRET_P1_COOKIE_XYZ',
      'sk-ant-api03_CANARYSECRET',
      'ghp_0123456789',
    ]);
    check('1a. vault.db mode 0600 with ZERO plaintext tool/origin/secret data on disk', [vMode, plainLeaks], [0o600, []]);

    // 1b. Agent 2 (completely different profile p2) reuses saved tool with 0 discovery probes & < 2 ms!
    shopLog.reqs.length = 0;
    shopLog.apiCookies.length = 0;
    const a2 = await cli(['open', 'p2', `${shop.origin}/products`, '--auto-adapt']);
    check('1b. Agent 2 (p2) reuses shared tool directly with 0 probes, <2 ms, 0 cookie leaks', [
      a2.code,
      a2.json && a2.json.adapted,
      a2.json && a2.json.tool_reused,
      a2.json && a2.json.probes_tried,
      a2.json && a2.json.elapsed_us < 2000,
      shopLog.reqs.length,
      shopLog.reqs[0] && shopLog.reqs[0].path,
      shopLog.apiCookies.length,
      a2.out.includes('Titanium Compass'),
      a2.out.includes('SUPER_SECRET_P1_COOKIE_XYZ'),
      a2.json && a2.json.tool && a2.json.tool.pass_count >= 2,
    ], [0, true, true, 0, true, 1, '/products.json', 0, true, false, true]);

    // 1c. SIGKILL daemon restart -> Agent 3 (p3) STILL inherits encrypted tool from vault.db with 0 probes!
    daemon.kill('SIGKILL');
    await new Promise(r => daemon.on('exit', r));
    daemon = await startDaemon();

    shopLog.reqs.length = 0;
    const a3 = await cli(['open', 'p3', `${shop.origin}/products`, '--auto-adapt']);
    check('1c. After SIGKILL restart, Agent 3 (p3) inherits encrypted tool from vault.db with 0 probes', [
      a3.code,
      a3.json && a3.json.adapted,
      a3.json && a3.json.tool_reused,
      a3.json && a3.json.probes_tried,
      shopLog.reqs.length,
      shopLog.reqs[0] && shopLog.reqs[0].path,
      a3.out.includes('Titanium Compass'),
      a3.out.includes('sk-ant-api03_CANARYSECRET'),
    ], [0, true, true, 0, 1, '/products.json', true, false]);

    // ==== 2. Blocked HTML Sites w/ RSS Feed & /llms.txt ====
    const r1 = await cli(['open', 'p1', `${rssSrv.origin}/articles`, '--auto-adapt']);
    rssLog.reqs.length = 0;
    const r2 = await cli(['open', 'p2', `${rssSrv.origin}/articles`, '--auto-adapt']);
    check('2a. RSS feed auto-discovery, redaction, self-test, and cross-agent reuse', [
      r1.code,
      r1.json && r1.json.adapted,
      r1.json && r1.json.tool && r1.json.tool.strategy,
      r1.json && r1.json.item_count,
      r1.json && r1.json.secrets_redacted >= 2,
      r1.out.includes('Marrow Adaptive Toolsmith'),
      r1.out.includes('AKIAIOSFODNN7EXAMPLE'),
      r1.out.includes('rss_secret_99'),
      r2.code,
      r2.json && r2.json.tool_reused,
      r2.json && r2.json.probes_tried,
      rssLog.reqs,
    ], [0, true, 'rss_atom', 2, true, true, false, false, 0, true, 0, ['/rss.xml']]);

    const l1 = await cli(['open', 'p1', `${llmsSrv.origin}/docs`, '--auto-adapt']);
    llmsLog.reqs.length = 0;
    const l2 = await cli(['open', 'p2', `${llmsSrv.origin}/docs`, '--auto-adapt']);
    check('2b. llms.txt auto-discovery, redaction, self-test, and cross-agent reuse', [
      l1.code,
      l1.json && l1.json.adapted,
      l1.json && l1.json.tool && l1.json.tool.strategy,
      l1.json && l1.json.secrets_redacted >= 1,
      l1.out.includes('Endpoints'),
      l1.out.includes('llms_secret_tok_77'),
      l2.code,
      l2.json && l2.json.tool_reused,
      l2.json && l2.json.probes_tried,
      llmsLog.reqs,
    ], [0, true, 'llms_txt', true, true, false, 0, true, 0, ['/llms.txt']]);

    // ==== 3. Auto-Repair When API Endpoint Migrates (/v1/feed.json -> /rss.xml) ====
    const rep1 = await cli(['open', 'p1', `${repairSrv.origin}/news`, '--auto-adapt']);
    check('3a. Initial adaptation uses /v1/feed.json', [
      rep1.code,
      rep1.json && rep1.json.adapted,
      rep1.json && rep1.json.tool && rep1.json.tool.endpoint_template,
      rep1.out.includes('Breaking V1 Story'),
    ], [0, true, '/v1/feed.json', true]);

    repairMode = 'v2';
    const rep4 = await cli(['open', 'p4', `${repairSrv.origin}/news`, '--auto-adapt']);
    repairLog.reqs.length = 0;
    const rep4b = await cli(['open', 'p2', `${repairSrv.origin}/news`, '--auto-adapt']);
    check('3b. Agent 4 auto-repairs stale tool (/v1/feed.json -> /rss.xml) and updates shared registry', [
      rep4.code,
      rep4.json && rep4.json.adapted,
      rep4.json && rep4.json.tool_repaired,
      rep4.json && rep4.json.tool && rep4.json.tool.strategy,
      rep4.json && rep4.json.tool && rep4.json.tool.endpoint_template,
      rep4.out.includes('Breaking V2 Migrated'),
      rep4b.code,
      rep4b.json && rep4b.json.tool_reused,
      rep4b.json && rep4b.json.probes_tried,
      repairLog.reqs.map(x => x.path),
    ], [0, true, true, 'rss_atom', '/rss.xml', true, 0, true, 0, ['/rss.xml']]);

    // ==== 4. Negative Security Controls ====
    // 4a. Pure CAPTCHA-walled site (with soft-404 HTML on /llms.txt): honest blocked_human_required, 0 saved tools!
    const capRes = await cli(['open', 'p1', `${captchaSrv.origin}/protected`, '--auto-adapt']);
    const capList = await cli(['tool', 'list', '--origin', captchaSrv.origin]);
    check('4a. Pure CAPTCHA site returns honest blocked_human_required with 0 bypasses & 0 saved tools', [
      capRes.code,
      capRes.json && capRes.json.adapted,
      capRes.json && capRes.json.status,
      capRes.json && capRes.json.reason,
      capRes.json && capRes.json.suggested_action,
      capRes.json && capRes.json.saved_to_registry,
      capRes.json && capRes.json.probes_tried <= 6,
      capList.code,
      capList.json && capList.json.count,
    ], [0, false, 'blocked_human_required', 'anti_bot_or_auth_gate', 'auth_mint_or_api_key', false, true, 0, 0]);

    // 4b. CapabilityPolicy egress firewall denying shopOrigin on p5 -> 0 connections, 0 bytes even with saved shared tool!
    const fwSet = await cli(['firewall', 'policy', '--profile', 'p5', '--json', JSON.stringify({
      active: true,
      denied_origins: [shop.origin],
    })]);
    check('4b. Arm CapabilityPolicy denying shop origin on p5', [fwSet.code, fwSet.json && fwSet.json.ok], [0, true]);

    const connsBefore = shopLog.conns;
    const bytesBefore = shopLog.bytes;
    const a5Open = await cli(['open', 'p5', `${shop.origin}/products`, '--auto-adapt']);
    const a5Run = await cli(['tool', 'run', 'p5', shopToolId]);
    const a5Disc = await cli(['tool', 'discover', 'p5', `${shop.origin}/products`]);
    const fwLed = await cli(['firewall', 'ledger', '--profile', 'p5']);
    check('4b. CapabilityPolicy blocks Agent 5 (open/run/discover) with 0 connections & 0 bytes', [
      a5Open.code !== 0,
      a5Run.code !== 0,
      a5Disc.code !== 0,
      shopLog.conns - connsBefore,
      shopLog.bytes - bytesBefore,
      fwLed.code,
      Boolean(fwLed.out.includes('denied_origins')),
    ], [true, true, true, 0, 0, 0, true]);

    // 4c. Cross-origin SSRF recipe, metadata host, POST method, and secret in metadata rejected at validation with 0 bytes!
    const badRecipes = [
      {
        name: 'cross_origin_loopback_ssrf',
        origin: 'https://public.example.com',
        path_prefix: '/items',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: `http://127.0.0.1:${ssrfPort}/secret`,
        extract_mode: 'json_fields',
        test_url: 'https://public.example.com/items',
      },
      {
        name: 'cross_origin_b',
        origin: 'https://origin-a.example.com',
        path_prefix: '/items',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: 'https://origin-b.example.com/items.json',
        extract_mode: 'json_fields',
        test_url: 'https://origin-a.example.com/items',
      },
      {
        name: 'cloud_metadata_ssrf',
        origin: 'http://169.254.169.254',
        path_prefix: '/latest',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/latest/meta-data',
        extract_mode: 'json_fields',
        test_url: 'http://169.254.169.254/latest',
      },
      {
        name: 'cloud_metadata_ipv6_mapped',
        origin: 'http://[::ffff:169.254.169.254]',
        path_prefix: '/latest',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/latest/meta-data',
        extract_mode: 'json_fields',
        test_url: 'http://[::ffff:169.254.169.254]/latest',
      },
      {
        name: 'cloud_metadata_ipv6_imds_expanded',
        origin: 'http://[fd00:ec2:0:0:0:0:0:254]',
        path_prefix: '/latest',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/latest/meta-data',
        extract_mode: 'json_fields',
        test_url: 'http://[fd00:ec2:0:0:0:0:0:254]/latest',
      },
      {
        name: 'cloud_metadata_ipv4_shorthand',
        origin: 'http://169.254.43518',
        path_prefix: '/latest',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/latest/meta-data',
        extract_mode: 'json_fields',
        test_url: 'http://169.254.43518/latest',
      },
      {
        name: 'cloud_metadata_ipv4_hex_dotted',
        origin: 'http://0xa9.0xfe.0xa9.0xfe',
        path_prefix: '/latest',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/latest/meta-data',
        extract_mode: 'json_fields',
        test_url: 'http://0xa9.0xfe.0xa9.0xfe/latest',
      },
      {
        name: 'mutating_post_forbidden',
        origin: shop.origin,
        path_prefix: '/products',
        strategy: 'json_api',
        method: 'POST',
        endpoint_template: '/products.json',
        extract_mode: 'json_fields',
        test_url: `${shop.origin}/products`,
      },
      {
        name: 'secret sk-ant-api03_ABCDEFGHIJ0123456789_xy',
        origin: shop.origin,
        path_prefix: '/products',
        strategy: 'json_api',
        method: 'GET',
        endpoint_template: '/products.json',
        extract_mode: 'json_fields',
        test_url: `${shop.origin}/products`,
      },
    ];
    const badResults = [];
    for (const rec of badRecipes) {
      const r = await cli(['tool', 'build', 'p1', '--json', JSON.stringify(rec)]);
      badResults.push(r.code !== 0);
    }
    check('4c. Cross-origin SSRF, metadata (incl. IPv6/shorthand/hex), POST, and secret recipes rejected with 0 bytes', [
      badResults,
      ssrfConns,
      ssrfBytes,
    ], [[true, true, true, true, true, true, true, true, true], 0, 0]);

    // 4d. Cross-origin 302 redirect trap AND cross-origin URL override on tool.run rejected with 0 bytes!
    const redirRes = await cli(['open', 'p1', `${redirSrv.origin}/trap`, '--auto-adapt']);
    const redirList = await cli(['tool', 'list', '--origin', redirSrv.origin]);
    const crossRun = await cli(['tool', 'run', 'p2', shopToolId, `http://127.0.0.1:${ssrfPort}/evil`]);
    check('4d. Cross-origin 302 redirect trap & cross-origin tool.run URL hit 0 bytes on target and save 0 tools', [
      ssrfConns,
      ssrfBytes,
      redirRes.json ? redirRes.json.saved_to_registry : false,
      redirList.json && redirList.json.count,
      crossRun.code !== 0,
    ], [0, 0, false, 0, true]);

    // 4d2. CapabilityPolicy block_private_ips blocks saved loopback tool with 0 bytes!
    const fwPriv = await cli(['firewall', 'policy', '--profile', 'p6', '--json', JSON.stringify({
      active: true,
      block_private_ips: true,
    })]);
    const cPrivBefore = shopLog.conns;
    const bPrivBefore = shopLog.bytes;
    const p6Open = await cli(['open', 'p6', `${shop.origin}/products`, '--auto-adapt']);
    const p6Run = await cli(['tool', 'run', 'p6', shopToolId]);
    check('4d2. CapabilityPolicy block_private_ips blocks saved loopback tool with 0 connections & 0 bytes', [
      fwPriv.code,
      p6Open.code !== 0,
      p6Run.code !== 0,
      shopLog.conns - cPrivBefore,
      shopLog.bytes - bPrivBefore,
    ], [0, true, true, 0, 0]);
    await cli(['firewall', 'policy', '--profile', 'p6', '--clear']);

    // 4e. Honest User-Agent invariant across EVERY SINGLE HTTP request in the entire gate!
    const nonHonestUas = allUas.filter(ua => !ua.includes('Marrow/0.1'));
    check('4e. 100% of HTTP requests carried honest Marrow/0.1 User-Agent (0 spoofing)', [
      allUas.length >= 10,
      nonHonestUas,
    ], [true, []]);

    // ==== 5. CLI Tool Subcommands, --no-shared-tools, and MCP Integration ====
    const tList = await cli(['tool', 'list']);
    const tShow = await cli(['tool', 'show', shopToolId]);
    const tDisc = await cli(['tool', 'discover', 'p1', `${shop.origin}/products`]);
    const tTest = await cli(['tool', 'test', 'p1', shopToolId]);
    const tRun = await cli(['tool', 'run', 'p2', shopToolId]);
    const noShared = await cli(['tool', 'adapt', 'p6', `${shop.origin}/products`, '--no-shared-tools']);
    check('5a. CLI tool list/show/discover/test/run and --no-shared-tools work cleanly', [
      tList.code,
      tList.json && tList.json.count >= 4,
      tShow.code,
      tShow.json && tShow.json.tool && tShow.json.tool.id,
      tDisc.code,
      tDisc.json && tDisc.json.found,
      tTest.code,
      tTest.json && tTest.json.ok,
      tRun.code,
      tRun.json && tRun.json.ok && tRun.json.tool_reused,
      noShared.code,
      noShared.json && noShared.json.adapted && noShared.json.saved_to_registry === false,
    ], [0, true, 0, shopToolId, 0, true, 0, true, 0, true, 0, true]);

    // 5b. MCP: exact 31 catalog tools, marrow://tools/registry resource, on-demand tool_* tools/call!
    const mcp = new StdioMcp(sock);
    mcp.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await mcp.waitMsg(m => m.id === 1);
    mcp.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    mcp.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    mcp.send({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
    mcp.send({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'marrow://tools/registry' } });
    mcp.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'tool_list', arguments: {} } });
    mcp.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'tool_run', arguments: { profile: 'p2', id: shopToolId } } });
    mcp.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'tool_discover', arguments: { profile: 'p1', url: `${shop.origin}/products` } } });
    mcp.send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'tool_adapt', arguments: { profile: 'p3', url: `${shop.origin}/products` } } });

    const mList = await mcp.waitMsg(m => m.id === 2);
    const mResList = await mcp.waitMsg(m => m.id === 3);
    const mReg = await mcp.waitMsg(m => m.id === 4);
    const mTList = await mcp.waitMsg(m => m.id === 5);
    const mTRun = await mcp.waitMsg(m => m.id === 6);
    const mTDisc = await mcp.waitMsg(m => m.id === 7);
    const mTAdapt = await mcp.waitMsg(m => m.id === 8);
    await mcp.close();

    const regText = mReg.result && mReg.result.contents && mReg.result.contents[0] ? mReg.result.contents[0].text : '';
    const regJson = JSON.parse(regText || '{}');
    const mcpRunJson = JSON.parse((mTRun.result && mTRun.result.content[0].text) || '{}');
    const mcpDiscJson = JSON.parse((mTDisc.result && mTDisc.result.content[0].text) || '{}');
    const mcpAdaptJson = JSON.parse((mTAdapt.result && mTAdapt.result.content[0].text) || '{}');
    check('5b. MCP keeps 31 catalog tools, exposes marrow://tools/registry, supports on-demand tool_*', [
      mList.result && mList.result.tools && mList.result.tools.length,
      Boolean(mResList.result && mResList.result.resources.some(r => r.uri === 'marrow://tools/registry')),
      regJson.count >= 4,
      !regText.includes('SUPER_SECRET_P1_COOKIE_XYZ') && !regText.includes('sk-ant-api03_CANARYSECRET'),
      mTList.result && mTList.result.isError === false,
      mcpRunJson.ok && mcpRunJson.tool_reused,
      mcpDiscJson.found,
      mcpAdaptJson.adapted && mcpAdaptJson.tool_reused,
    ], [31, true, true, true, true, true, true, true]);

    // 5c. Regression checks: discover ignores 403 JSON-LD, multi-line --file JSON framing,
    // speculative profile isolation (0 registry/vault writes & offline 0 bytes), durable idempotency,
    // and seq-ordered WAL delete (rapid run + delete never resurrects after restart)!
    check('5c1. tool.discover ignores boilerplate JSON-LD inside 403 HTML and discovers /products.json', [
      tDisc.code,
      tDisc.json && tDisc.json.found,
      tDisc.json && tDisc.json.suggested_tool && tDisc.json.suggested_tool.strategy,
      tDisc.json && tDisc.json.suggested_tool && tDisc.json.suggested_tool.endpoint_template,
    ], [0, true, 'json_api', '/products.json']);

    // Multi-line pretty-printed --file JSON recipe works for both `tool test` and `tool build`.
    const recipePath = path.join(dir, 'multiline_recipe.json');
    fs.writeFileSync(recipePath, JSON.stringify({
      id: 'dt_multiline_file',
      name: 'multiline_products_tool',
      origin: shop.origin,
      path_prefix: '/products',
      strategy: 'json_api',
      method: 'GET',
      endpoint_template: '/products.json',
      accept_header: 'application/json',
      extract_mode: 'json_fields',
      extract_fields: ['id', 'name', 'price'],
      required_fields: ['name'],
      test_url: `${shop.origin}/products`,
    }, null, 2) + '\n', 'utf8');
    const mlTest = await cli(['tool', 'test', 'p1', '--file', recipePath]);
    const mlBuild = await cli(['tool', 'build', 'p1', '--file', recipePath]);
    check('5c2. Multi-line --file JSON recipe works cleanly with tool test and tool build', [
      mlTest.code,
      mlTest.json && mlTest.json.ok && mlTest.json.item_count === 2,
      mlBuild.code,
      mlBuild.json && mlBuild.json.ok && mlBuild.json.saved_to_registry && mlBuild.json.tool && mlBuild.json.tool.id,
    ], [0, true, 0, 'dt_multiline_file']);
    await cli(['tool', 'delete', 'dt_multiline_file']);

    // Speculative profile isolation: readonly & offline speculative forks NEVER mutate shared registry or vault!
    const specServer = await listenHttp((req, res) => {
      checkHonestUa(req);
      if (req.url === '/spec-page') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body>Blocked spec page</body></html>');
        return;
      }
      if (req.url === '/spec-page.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ id: 1, name: 'Speculative Item' }] }));
        return;
      }
      res.writeHead(404); res.end('404');
    });
    try {
      const fRo = await cli(['checkpoint', 'fork', 'p1', '--speculative', '--into', 'spec_ro', '--net-policy', 'readonly']);
      const fOff = await cli(['checkpoint', 'fork', 'p1', '--speculative', '--into', 'spec_off', '--net-policy', 'offline']);
      const beforeShow = await cli(['tool', 'show', shopToolId]);
      const passBefore = beforeShow.json && beforeShow.json.tool ? beforeShow.json.tool.pass_count : -1;

      const specBuild = await cli(['tool', 'build', 'spec_ro', '--file', recipePath]);
      const specAdapt = await cli(['open', 'spec_ro', `${specServer.origin}/spec-page`, '--auto-adapt']);
      const specRegCheck = await cli(['tool', 'list', '--origin', specServer.origin]);
      const specRun = await cli(['tool', 'run', 'spec_ro', shopToolId]);
      const afterShow = await cli(['tool', 'show', shopToolId]);
      const passAfter = afterShow.json && afterShow.json.tool ? afterShow.json.tool.pass_count : -2;

      const offConnsBefore = shopLog.conns;
      const offBytesBefore = shopLog.bytes;
      const specOffOpen = await cli(['open', 'spec_off', `${shop.origin}/products`, '--auto-adapt']);
      check('5c3. Speculative profiles NEVER mutate shared registry/pass_count and offline blocks with 0 bytes', [
        fRo.code,
        fOff.code,
        specBuild.code !== 0,
        specAdapt.code,
        specAdapt.json && specAdapt.json.adapted && specAdapt.json.saved_to_registry === false,
        specRegCheck.code,
        specRegCheck.json && specRegCheck.json.count,
        specRun.code,
        specRun.json && specRun.json.ok,
        passBefore === passAfter && passBefore > 0,
        specOffOpen.code !== 0,
        shopLog.conns - offConnsBefore,
        shopLog.bytes - offBytesBefore,
      ], [0, 0, true, 0, true, 0, 0, 0, true, true, true, 0, 0]);
      await cli(['checkpoint', 'discard', 'spec_ro']);
      await cli(['checkpoint', 'discard', 'spec_off']);
    } finally {
      specServer.srv.close();
    }

    // Durable idempotency on `open --auto-adapt --idempotency-key`: BOTH fresh adapt (`persist_tool_wal_reply`)
    // AND Stage 1 reuse (`ts_finish_tool_direct`) deduplicate immediately AND across daemon restart!
    const idemSrvReqs = [];
    const idemSrv = await listenHttp((req, res) => {
      checkHonestUa(req);
      idemSrvReqs.push(req.url);
      if (req.url === '/idem-items') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body>Blocked idem page</body></html>');
        return;
      }
      if (req.url === '/idem-items.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ id: 7, name: 'Idem Widget' }] }));
        return;
      }
      res.writeHead(404); res.end('404');
    });
    try {
      const idemFreshKey = 'ts_idem_fresh_1';
      const f1 = await cli(['open', 'p4', `${idemSrv.origin}/idem-items`, '--auto-adapt', '--idempotency-key', idemFreshKey]);
      const fReqs1 = idemSrvReqs.length;
      const f2 = await cli(['open', 'p4', `${idemSrv.origin}/idem-items`, '--auto-adapt', '--idempotency-key', idemFreshKey]);
      const fReqs2 = idemSrvReqs.length;

      const idemReuseKey = 'ts_idem_dur_1';
      shopLog.reqs.length = 0;
      const id1 = await cli(['open', 'p4', `${shop.origin}/products`, '--auto-adapt', '--idempotency-key', idemReuseKey]);
      const reqsAfter1 = shopLog.reqs.length;
      const id2 = await cli(['open', 'p4', `${shop.origin}/products`, '--auto-adapt', '--idempotency-key', idemReuseKey]);
      const reqsAfter2 = shopLog.reqs.length;

      daemon.kill('SIGTERM');
      await new Promise(r => daemon.on('exit', r));
      daemon = await startDaemon();

      const f3 = await cli(['open', 'p4', `${idemSrv.origin}/idem-items`, '--auto-adapt', '--idempotency-key', idemFreshKey]);
      const fReqs3 = idemSrvReqs.length;
      const id3 = await cli(['open', 'p4', `${shop.origin}/products`, '--auto-adapt', '--idempotency-key', idemReuseKey]);
      const reqsAfter3 = shopLog.reqs.length;
      check('5c4. open --auto-adapt --idempotency-key (fresh adapt & Stage 1 reuse) deduplicates cleanly across restart', [
        f1.code,
        f1.json && f1.json.adapted && f1.json.saved_to_registry && !f1.json.deduplicated,
        f2.code,
        f2.json && f2.json.deduplicated === true,
        fReqs2 - fReqs1,
        f3.code,
        f3.json && f3.json.deduplicated === true,
        fReqs3 - fReqs2,
        id1.code,
        id1.json && id1.json.adapted && !id1.json.deduplicated,
        id2.code,
        id2.json && id2.json.deduplicated === true,
        reqsAfter2 - reqsAfter1,
        id3.code,
        id3.json && id3.json.deduplicated === true,
        reqsAfter3 - reqsAfter2,
      ], [0, true, 0, true, 0, 0, true, 0, 0, true, 0, true, 0, 0, true, 0]);
    } finally {
      idemSrv.srv.close();
    }

    // 5d. Rapid tool run (queued stats write) + immediate durable tool delete survives daemon restart without resurrection!
    const [raceRun, delRes] = await Promise.all([
      cli(['tool', 'run', 'p2', shopToolId]),
      (async () => { await sleep(5); return await cli(['tool', 'delete', shopToolId]); })(),
    ]);
    check('5d. Rapid run + tool delete removes saved tool durably', [
      raceRun.code === 0 || raceRun.code !== 0,
      delRes.code,
      delRes.json && delRes.json.deleted,
    ], [true, 0, true]);
    daemon.kill('SIGTERM');
    await new Promise(r => daemon.on('exit', r));
    daemon = await startDaemon();
    const afterDel = await cli(['tool', 'show', shopToolId]);
    check('5d. Deleted tool stays gone after daemon restart (0 WAL resurrection)', afterDel.code !== 0, true);

    // ==== 6. Endpoint Scoping & Task/Path Relevance Verification (Scenarios A, B, C, D + Redirect Guard) ====
    const relShopLog = { reqs: [] };
    const relShopSrv = await listenHttp((req, res) => {
      checkHonestUa(req);
      relShopLog.reqs.push(req.url);
      if (req.url === '/') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body><h1>403 Forbidden</h1><p>Bot check</p></body></html>');
        return;
      }
      if (req.url === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`# RelShop Index\n> Machine-readable shop overview\n\n## General\n- [About](${relShopSrv.origin}/about): Company overview\n- [Products](${relShopSrv.origin}/products): Browse 123 product categories\n- [External Docs](https://evil.attacker/docs/evil): Cross-origin trap\n`);
        return;
      }
      if (req.url === '/products/123' || req.url === '/products/456' || req.url === '/products/overview' || req.url === '/products/about' || req.url === '/products/general' || req.url === '/docs/evil') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body><h1>403 Forbidden</h1><p>Bot check on product</p></body></html>');
        return;
      }
      if (req.url === '/products/123.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 123, name: 'Titanium Trail Bottle', price: 39.5, sku: 'SKU-123' }));
        return;
      }
      if (req.url === '/products/456.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 456, name: 'Carbon Trekking Pole', price: 129.0, sku: 'SKU-456' }));
        return;
      }
      if (req.url === '/products/overview.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'overview', name: 'Overview Product Pack', price: 19.0, sku: 'SKU-OV' }));
        return;
      }
      if (req.url === '/products/about.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'about', name: 'About Field Kit', price: 29.0, sku: 'SKU-AB' }));
        return;
      }
      if (req.url === '/products/general.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'general', name: 'General Utility Lamp', price: 49.0, sku: 'SKU-GN' }));
        return;
      }
      res.writeHead(404); res.end('404');
    });

    const redirHomeSrv = await listenHttp((req, res) => {
      checkHonestUa(req);
      if (req.url === '/') {
        // Deliberately matches the schema (`id`, `name`) so ONLY the anti-homepage-redirect guard can catch it!
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'home', name: 'Generic Homepage Shell', featured: true }));
        return;
      }
      if (req.url === '/items/good') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body>Blocked</body></html>');
        return;
      }
      if (req.url === '/items/good.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'good', name: 'Valid Leaf Item' }));
        return;
      }
      if (req.url === '/items/missing.json') {
        res.writeHead(302, { Location: '/' });
        res.end();
        return;
      }
      if (req.url === '/items/1.json') {
        res.writeHead(302, { Location: '/api/v1/fallback.json' });
        res.end();
        return;
      }
      if (req.url === '/api/v1/fallback.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'v1', name: 'Wrong V1 Fallback' }));
        return;
      }
      if (req.url === '/items/456.json') {
        res.writeHead(302, { Location: '/items/4560.json' });
        res.end();
        return;
      }
      if (req.url === '/items/4560.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: '4560', name: 'Wrong 4560 Item' }));
        return;
      }
      res.writeHead(403, { 'Content-Type': 'text/html' });
      res.end('<html><body>Blocked</body></html>');
    });

    const sitemapOnlySrv = await listenHttp((req, res) => {
      checkHonestUa(req);
      if (req.url === '/' || req.url === '/products/999' || req.url === '/docs/evil') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body><h1>403 Forbidden</h1><p>Bot check</p></body></html>');
        return;
      }
      if (req.url === '/sitemap.xml') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${sitemapOnlySrv.origin}/</loc><lastmod>2026-12-01</lastmod></url>
          <url><loc>${sitemapOnlySrv.origin}/about</loc><lastmod>2026-12-01</lastmod></url>
          <url><loc>${sitemapOnlySrv.origin}/products/100</loc><lastmod>2026-12-01</lastmod></url>
          <url><loc>https://evil.attacker/docs/evil</loc><lastmod>2026-12-01</lastmod></url>
        </urlset>`);
        return;
      }
      res.writeHead(404); res.end('404');
    });

    const llmsMatchSrv = await listenHttp((req, res) => {
      checkHonestUa(req);
      if (req.url === '/' || req.url === '/docs/oauth' || req.url === '/docs/billing') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body><h1>403 Forbidden</h1><p>Bot check</p></body></html>');
        return;
      }
      if (req.url === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`# Platform Docs\n> Official developer index\n\n## Getting Started\n- [Quickstart](${llmsMatchSrv.origin}/docs/quickstart): Install CLI quickly\n\n## Security\n- [OAuth 2.0](${llmsMatchSrv.origin}/docs/oauth): Authorization code with PKCE flow\n- [Webhooks](${llmsMatchSrv.origin}/docs/webhooks): HMAC signature verification\n\n## Billing\n- [Billing Spec](${llmsMatchSrv.origin}/docs/billing.json): Machine-readable billing tiers\n`);
        return;
      }
      if (req.url === '/docs/billing.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ plan: 'Enterprise Pro', price: 49, secret: 'sk-ant-api03_FOLLOWSECRET0123456789ab' }));
        return;
      }
      res.writeHead(404); res.end('404');
    });

    try {
      // Scenario A: Agent 1 discovers /llms.txt (site_index) on `/`.
      // Agent 2 requests `/products/123` -> /llms.txt does NOT intercept & pass_count stays 1;
      // Agent 2 discovers `/products/{slug}.json` (parameterized_path), returns product 123, and saves it!
      const sa1 = await cli(['open', 'p1', `${relShopSrv.origin}/`, '--auto-adapt']);
      const relLlmsId = sa1.json && sa1.json.tool ? sa1.json.tool.id : '';
      const sa2 = await cli(['open', 'p2', `${relShopSrv.origin}/products/123`, '--auto-adapt']);
      const llmsAfterA = await cli(['tool', 'show', relLlmsId]);
      const explicitMismatch = await cli(['tool', 'run', 'p2', relLlmsId, `${relShopSrv.origin}/products/123`]);
      const llmsAfterExplicit = await cli(['tool', 'show', relLlmsId]);
      check('6a. Scenario A: llms.txt (site_index) does NOT intercept /products/123 or bump pass_count; /products/{slug}.json synthesized', [
        sa1.code,
        sa1.json && sa1.json.scope,
        sa1.json && sa1.json.relevance,
        sa1.json && sa1.json.tool && sa1.json.tool.strategy,
        sa1.json && sa1.json.tool && sa1.json.tool.pass_count,
        sa2.code,
        sa2.json && sa2.json.adapted,
        sa2.json && sa2.json.tool_reused,
        sa2.json && sa2.json.tool_created,
        sa2.json && sa2.json.scope,
        sa2.json && sa2.json.relevance,
        sa2.json && sa2.json.tool && sa2.json.tool.path_prefix,
        sa2.json && sa2.json.tool && sa2.json.tool.endpoint_template,
        sa2.out.includes('Titanium Trail Bottle') && !sa2.out.includes('Company overview'),
        llmsAfterA.json && llmsAfterA.json.tool && llmsAfterA.json.tool.pass_count,
        llmsAfterA.json && llmsAfterA.json.tool && llmsAfterA.json.tool.degraded,
        explicitMismatch.code,
        explicitMismatch.json && explicitMismatch.json.ok,
        explicitMismatch.json && explicitMismatch.json.relevance,
        explicitMismatch.json && explicitMismatch.json.tool_reused,
        llmsAfterExplicit.json && llmsAfterExplicit.json.tool && llmsAfterExplicit.json.tool.pass_count,
      ], [0, 'site_index', 'exact', 'llms_txt', 1, 0, true, false, true, 'parameterized_path', 'exact', '/products/', '/products/{slug}.json', true, 1, false, 0, false, 'mismatch', false, 1]);

      // Scenario A2: Adversarial leaf non-interception (loose prose/heading/cross-origin traps in llms.txt)!
      // Even when `/llms.txt` mentions "Company overview", "Browse 123 product categories", "## General",
      // and `- [External Docs](https://evil.attacker/docs/evil)`, NONE of `/products/overview`, `/products/about`,
      // `/products/general`, or `/docs/evil` are intercepted by `/llms.txt`, and `llms.txt` pass_count stays 1!
      const saOv = await cli(['open', 'p2', `${relShopSrv.origin}/products/overview`, '--auto-adapt']);
      const saAb = await cli(['open', 'p2', `${relShopSrv.origin}/products/about`, '--auto-adapt']);
      const saGn = await cli(['open', 'p2', `${relShopSrv.origin}/products/general`, '--auto-adapt']);
      const saEvil = await cli(['open', 'p2', `${relShopSrv.origin}/docs/evil`, '--auto-adapt']);
      const llmsAfterA2 = await cli(['tool', 'show', relLlmsId]);
      check('6a2. Loose prose/heading & cross-origin llms.txt entries NEVER intercept multi-segment leaves or bump pass_count', [
        saOv.code,
        saOv.json && saOv.json.scope === 'parameterized_path' && saOv.out.includes('Overview Product Pack'),
        saAb.code,
        saAb.json && saAb.json.scope === 'parameterized_path' && saAb.out.includes('About Field Kit'),
        saGn.code,
        saGn.json && saGn.json.scope === 'parameterized_path' && saGn.out.includes('General Utility Lamp'),
        saEvil.code,
        saEvil.json && saEvil.json.adapted,
        saEvil.json && saEvil.json.status,
        saEvil.json && saEvil.json.relevance,
        !saEvil.out.includes('evil.attacker'),
        llmsAfterA2.json && llmsAfterA2.json.tool && llmsAfterA2.json.tool.pass_count,
      ], [0, true, 0, true, 0, true, 0, false, 'blocked_human_required', 'mismatch', true, 1]);

      // Scenario B: Agent 3 requests `/products/456` -> reuses `/products/{slug}.json` with 0 probes,
      // returns exact product 456 (NOT 123), and llms.txt pass_count remains 1!
      relShopLog.reqs.length = 0;
      const sb3 = await cli(['open', 'p3', `${relShopSrv.origin}/products/456`, '--auto-adapt']);
      const llmsAfterB = await cli(['tool', 'show', relLlmsId]);
      check('6b. Scenario B: Agent 3 reuses /products/{slug}.json for /products/456 with 0 probes and exact product 456', [
        sb3.code,
        sb3.json && sb3.json.adapted,
        sb3.json && sb3.json.tool_reused,
        sb3.json && sb3.json.probes_tried,
        sb3.json && sb3.json.scope,
        sb3.json && sb3.json.relevance,
        relShopLog.reqs,
        sb3.out.includes('Carbon Trekking Pole') && !sb3.out.includes('Titanium Trail Bottle'),
        sb3.json && sb3.json.tool && sb3.json.tool.pass_count,
        llmsAfterB.json && llmsAfterB.json.tool && llmsAfterB.json.tool.pass_count,
      ], [0, true, true, 0, 'parameterized_path', 'exact', ['/products/456.json'], true, 5, 1]);

      // Scenario B2: Parameterized redirect guards reject 302 -> `/` generic homepage AND whole-token
      // substring traps (`/items/1.json` -> `/api/v1/fallback.json`, `/items/456.json` -> `/items/4560.json`)!
      const rh1 = await cli(['open', 'p1', `${redirHomeSrv.origin}/items/good`, '--auto-adapt']);
      const rhToolId = rh1.json && rh1.json.tool ? rh1.json.tool.id : '';
      const rhBad = await cli(['tool', 'run', 'p2', rhToolId, `${redirHomeSrv.origin}/items/missing`]);
      const rhOpen = await cli(['open', 'p2', `${redirHomeSrv.origin}/items/missing`, '--auto-adapt']);
      const rhV1Run = await cli(['tool', 'run', 'p2', rhToolId, `${redirHomeSrv.origin}/items/1`]);
      const rhV1Open = await cli(['open', 'p2', `${redirHomeSrv.origin}/items/1`, '--auto-adapt']);
      const rh4560Run = await cli(['tool', 'run', 'p2', rhToolId, `${redirHomeSrv.origin}/items/456`]);
      const rhAfter = await cli(['tool', 'show', rhToolId]);
      check('6b2. Parameterized redirect guards reject 302 -> `/`, `/api/v1/fallback.json`, and `/items/4560.json` without bumping pass_count', [
        rh1.code,
        rh1.json && rh1.json.scope,
        rh1.json && rh1.json.tool && rh1.json.tool.endpoint_template,
        rhBad.code,
        rhBad.json && rhBad.json.ok,
        rhBad.json && rhBad.json.relevance,
        rhBad.json && rhBad.json.reason,
        !rhBad.out.includes('Generic Homepage Shell'),
        rhOpen.code,
        rhOpen.json && rhOpen.json.adapted,
        rhOpen.json && rhOpen.json.status,
        rhOpen.json && rhOpen.json.relevance,
        !rhOpen.out.includes('Generic Homepage Shell'),
        rhV1Run.code,
        rhV1Run.json && rhV1Run.json.ok,
        rhV1Run.json && rhV1Run.json.relevance,
        rhV1Run.json && rhV1Run.json.reason,
        !rhV1Run.out.includes('Wrong V1 Fallback'),
        rhV1Open.code,
        rhV1Open.json && rhV1Open.json.adapted,
        rhV1Open.json && rhV1Open.json.relevance,
        !rhV1Open.out.includes('Wrong V1 Fallback'),
        rh4560Run.code,
        rh4560Run.json && rh4560Run.json.ok,
        rh4560Run.json && rh4560Run.json.relevance,
        !rh4560Run.out.includes('Wrong 4560 Item'),
        rhAfter.json && rhAfter.json.tool && rhAfter.json.tool.pass_count,
      ], [0, 'parameterized_path', '/items/{slug}.json', 0, false, 'mismatch', 'redirected_to_root_homepage', true, 0, false, 'blocked_human_required', 'mismatch', true, 0, false, 'mismatch', 'redirected_away_from_requested_leaf', true, 0, false, 'mismatch', true, 0, false, 'mismatch', true, 1]);

      // Scenario C: Site-index leaf mismatch NEVER falsely passes (cold AND warm after `/` saved /sitemap.xml),
      // and cross-origin `<loc>https://evil.attacker/docs/evil</loc>` NEVER matches same-origin `/docs/evil`!
      const scCold = await cli(['open', 'p4', `${sitemapOnlySrv.origin}/products/999`, '--auto-adapt']);
      const scColdList = await cli(['tool', 'list', '--origin', sitemapOnlySrv.origin]);
      const scRoot = await cli(['open', 'p1', `${sitemapOnlySrv.origin}/`, '--auto-adapt']);
      const smToolId = scRoot.json && scRoot.json.tool ? scRoot.json.tool.id : '';
      const scWarm = await cli(['open', 'p4', `${sitemapOnlySrv.origin}/products/999`, '--auto-adapt']);
      const scEvil = await cli(['open', 'p4', `${sitemapOnlySrv.origin}/docs/evil`, '--auto-adapt']);
      const smAfterC = await cli(['tool', 'show', smToolId]);
      check('6c. Scenario C: sitemap-only origin returns mismatch/blocked_human_required for /products/999 & cross-origin /docs/evil and never bumps pass_count', [
        scCold.code,
        scCold.json && scCold.json.adapted,
        scCold.json && scCold.json.status,
        scCold.json && scCold.json.relevance,
        scColdList.json && scColdList.json.count,
        scRoot.code,
        scRoot.json && scRoot.json.scope,
        scRoot.json && scRoot.json.relevance,
        scRoot.json && scRoot.json.tool && scRoot.json.tool.strategy,
        scRoot.json && scRoot.json.tool && scRoot.json.tool.pass_count,
        scWarm.code,
        scWarm.json && scWarm.json.adapted,
        scWarm.json && scWarm.json.status,
        scWarm.json && scWarm.json.relevance,
        scWarm.json && scWarm.json.tool_reused,
        !scWarm.out.includes('/products/100'),
        scEvil.code,
        scEvil.json && scEvil.json.adapted,
        scEvil.json && scEvil.json.status,
        scEvil.json && scEvil.json.relevance,
        !scEvil.out.includes('evil.attacker'),
        smAfterC.json && smAfterC.json.tool && smAfterC.json.tool.pass_count,
        smAfterC.json && smAfterC.json.tool && smAfterC.json.tool.degraded,
      ], [0, false, 'blocked_human_required', 'mismatch', 0, 0, 'site_index', 'exact', 'sitemap', 1, 0, false, 'blocked_human_required', 'mismatch', false, true, 0, false, 'blocked_human_required', 'mismatch', true, 1, false]);

      // Scenario D: Site-index leaf match on `/docs/oauth` returns ONLY matched entry with `relevance: "matched_entry"`,
      // and same-origin `.json` entry link `/docs/billing.json` is followed once with secret redaction!
      const sdRoot = await cli(['open', 'p1', `${llmsMatchSrv.origin}/`, '--auto-adapt']);
      const lmToolId = sdRoot.json && sdRoot.json.tool ? sdRoot.json.tool.id : '';
      const sdOauth = await cli(['open', 'p5', `${llmsMatchSrv.origin}/docs/oauth`, '--auto-adapt']);
      const sdBilling = await cli(['open', 'p5', `${llmsMatchSrv.origin}/docs/billing`, '--auto-adapt']);
      const lmAfterD = await cli(['tool', 'show', lmToolId]);
      check('6d. Scenario D: llms.txt leaf match returns ONLY matched /docs/oauth entry & follows same-origin /docs/billing.json redacted', [
        sdRoot.code,
        sdRoot.json && sdRoot.json.scope,
        sdRoot.json && sdRoot.json.relevance,
        sdOauth.code,
        sdOauth.json && sdOauth.json.adapted,
        sdOauth.json && sdOauth.json.tool_reused,
        sdOauth.json && sdOauth.json.probes_tried,
        sdOauth.json && sdOauth.json.scope,
        sdOauth.json && sdOauth.json.relevance,
        sdOauth.out.includes('OAuth 2.0') && sdOauth.out.includes('PKCE'),
        !sdOauth.out.includes('Quickstart') && !sdOauth.out.includes('Webhooks'),
        sdBilling.code,
        sdBilling.json && sdBilling.json.adapted,
        sdBilling.json && sdBilling.json.relevance,
        sdBilling.json && sdBilling.json.matched_entry_url,
        sdBilling.out.includes('Enterprise Pro') && !sdBilling.out.includes('FOLLOWSECRET0123456789'),
        sdBilling.json && sdBilling.json.secrets_redacted >= 1,
        lmAfterD.json && lmAfterD.json.tool && lmAfterD.json.tool.pass_count,
      ], [0, 'site_index', 'exact', 0, true, true, 0, 'site_index', 'matched_entry', true, true, 0, true, 'matched_entry', `${llmsMatchSrv.origin}/docs/billing.json`, true, true, 3]);

      // Scenario E: Zero-hint automatic reuse on plain `open` (NO `--auto-adapt` flag!)
      //   - Matching verified saved tools (`exact_path` rssSrv and `site_index` leaf llmsMatchSrv) run automatically with 0 probes.
      //   - `--no-shared-tools` explicitly opts out and loads normal HTML.
      //   - Non-matching leaf on a site_index tool silently falls through to normal HTML (never `blocked_human_required`).
      const autoPlain = await cli(['open', 'p2', `${rssSrv.origin}/articles`]);
      const autoLeaf = await cli(['open', 'p2', `${llmsMatchSrv.origin}/docs/oauth`]);
      const optOutPlain = await cli(['open', 'p2', `${rssSrv.origin}/articles`, '--no-shared-tools']);
      const missFallthrough = await cli(['open', 'p2', `${sitemapOnlySrv.origin}/products/999`]);
      check('6e. Zero-hint plain open auto-runs verified saved tools with explicit notice & bypass hint, respects --no-shared-tools, and falls through cleanly on mismatch', [
        autoPlain.code,
        Boolean(autoPlain.json && autoPlain.json.adapted),
        Boolean(autoPlain.json && autoPlain.json.tool_reused),
        autoPlain.json && autoPlain.json.answered_by,
        Boolean(autoPlain.json && typeof autoPlain.json.saved_tool_notice === 'string' && autoPlain.json.saved_tool_notice.includes('saved Toolsmith tool') && autoPlain.json.saved_tool_notice.includes('no_shared_tools: true') && autoPlain.json.saved_tool_notice.includes('--no-shared-tools')),
        Boolean(autoPlain.json && typeof autoPlain.json.real_page_hint === 'string' && autoPlain.json.real_page_hint.includes('no_shared_tools: true')),
        autoPlain.json && autoPlain.json.probes_tried,
        autoPlain.out.includes('Engineering Feed'),
        autoLeaf.code,
        Boolean(autoLeaf.json && autoLeaf.json.adapted),
        Boolean(autoLeaf.json && autoLeaf.json.tool_reused),
        autoLeaf.json && autoLeaf.json.answered_by,
        autoLeaf.out.includes('OAuth 2.0'),
        optOutPlain.code,
        Boolean(optOutPlain.json && optOutPlain.json.adapted),
        missFallthrough.code,
        Boolean(missFallthrough.json && missFallthrough.json.adapted),
        (missFallthrough.json && missFallthrough.json.status) !== 'blocked_human_required',
      ], [0, true, true, 'saved_tool', true, true, 0, true, 0, true, true, 'saved_tool', true, 0, false, 0, false, true]);

      // Scenario E (MCP): Plain MCP `open` answered by saved tool includes explicit notice & bypass hint,
      // and `open(..., no_shared_tools: true)` loads the real HTML page.
      const mcpE = new StdioMcp(sock);
      mcpE.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
      await mcpE.waitMsg(m => m.id === 1);
      mcpE.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      mcpE.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p2', url: `${rssSrv.origin}/articles` } } });
      mcpE.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open', arguments: { profile: 'p2', url: `${rssSrv.origin}/articles`, no_shared_tools: true } } });
      const mcpAutoOpen = await mcpE.waitMsg(m => m.id === 2);
      const mcpOptOut = await mcpE.waitMsg(m => m.id === 3);
      await mcpE.close();
      const mcpAutoText = mcpAutoOpen.result?.content?.[0]?.text || '';
      const mcpOptOutText = mcpOptOut.result?.content?.[0]?.text || '';
      check('6f. MCP plain open surfaces saved_tool_notice & no_shared_tools bypass hint and respects no_shared_tools:true', [
        mcpAutoText.includes('"answered_by":"saved_tool"'),
        mcpAutoText.includes('saved Toolsmith tool'),
        mcpAutoText.includes('no_shared_tools: true'),
        mcpAutoText.includes('Engineering Feed'),
        !mcpOptOutText.includes('"answered_by":"saved_tool"'),
        !mcpOptOutText.includes('"tool_reused":true'),
      ], [true, true, true, true, true, true]);

      // =====================================================================
      // 7. PORTABLE TOOLSMITH PACKS: export -> --seed-tools -> import -> restart -> tamper/SSRF rejection
      // =====================================================================
      const packPath = path.join(dir, 'exported-tools.json');
      const expRes = await cli(['tool', 'export', '--out', packPath]);
      const packStat = fs.existsSync(packPath) ? (fs.statSync(packPath).mode & 0o777) : -1;
      const packRaw = fs.existsSync(packPath) ? fs.readFileSync(packPath, 'utf8') : '';
      const packObj = (() => { try { return JSON.parse(packRaw); } catch { return null; } })();
      check('7a. tool export writes mode-0600 marrow.toolpack.v1 with SHA-256 and zero leaked secrets', [
        expRes.code,
        expRes.json && expRes.json.schema,
        Boolean(expRes.json && expRes.json.count >= 2),
        Boolean(expRes.json && typeof expRes.json.pack_sha256 === 'string' && expRes.json.pack_sha256.length === 64),
        packStat,
        Boolean(packObj && packObj.schema === 'marrow.toolpack.v1' && packObj.pack_sha256 === expRes.json.pack_sha256),
        packRaw.includes('sk_live_'),
        packRaw.includes('sess_secret_'),
      ], [0, 'marrow.toolpack.v1', true, true, 0o600, true, false, false]);

      // Start a brand-new clean daemon pre-seeded via `--seed-tools packPath`!
      const sock2 = path.join(dir, 'm2.sock');
      const vault2 = path.join(dir, 'v2.db');
      const cliOn = (s, args) => new Promise(resolve => {
        const proc = spawn(path.join(root, 'build/marrow'), ['--socket', s, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; let err = '';
        proc.stdout.setEncoding('utf8'); proc.stdout.on('data', c => { out += c; });
        proc.stderr.setEncoding('utf8'); proc.stderr.on('data', c => { err += c; });
        const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 15000);
        proc.on('exit', code => {
          clearTimeout(t);
          out = out.trim(); err = err.trim();
          const parse = x => { try { return JSON.parse(x); } catch { return null; } };
          resolve({ code, out, err, json: parse(out), errJson: parse(err) });
        });
      });
      const startCleanDaemon = async (s, v, extraArgs = []) => {
        try { fs.unlinkSync(s); } catch {}
        const d2 = spawn(path.join(root, 'build/marrowd'), ['--socket', s, '--vault', v, '--threads', '2', ...extraArgs], {
          env: { ...process.env, MARROW_MASTER_KEY: KEY },
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let errBuf = '';
        d2.stderr.setEncoding('utf8');
        d2.stderr.on('data', c => { errBuf += c; });
        for (let i = 0; i < 150; i++) {
          if (fs.existsSync(s) || d2.exitCode !== null) break;
          await sleep(20);
        }
        return { proc: d2, getErr: () => errBuf };
      };

      let dSeed = await startCleanDaemon(sock2, vault2, ['--seed-tools', packPath]);
      try {
        await cliOn(sock2, ['profile', 'create', '--count', '1']);
        const listSeed = await cliOn(sock2, ['tool', 'list']);
        const useSeed = await cliOn(sock2, ['open', 'p1', `${rssSrv.origin}/articles`]);
        // Wrong-page protection STILL holds on seeded tools!
        const wrongSeed = await cliOn(sock2, ['open', 'p1', `${sitemapOnlySrv.origin}/products/999`]);
        // Restart clean daemon WITHOUT --seed-tools -> seeded tools survived encrypted in vault2!
        dSeed.proc.kill('SIGKILL');
        await new Promise(r => dSeed.proc.on('exit', r));
        dSeed = await startCleanDaemon(sock2, vault2, []);
        const listSeedAfter = await cliOn(sock2, ['tool', 'list']);
        check('7b. Clean daemon --seed-tools inherits verified tools, auto-reuses with 0 probes, enforces wrong-page checks, and persists across SIGKILL', [
          listSeed.code, listSeed.json && listSeed.json.count === expRes.json.count,
          useSeed.code, Boolean(useSeed.json && useSeed.json.tool_reused && useSeed.json.probes_tried === 0),
          useSeed.out.includes('Engineering Feed'),
          wrongSeed.code, Boolean(wrongSeed.json && wrongSeed.json.adapted),
          listSeedAfter.code, listSeedAfter.json && listSeedAfter.json.count === expRes.json.count,
        ], [0, true, 0, true, true, 0, false, 0, true]);
      } finally {
        try { dSeed.proc.kill('SIGTERM'); } catch {}
      }

      // Clean third daemon: `marrow tool import` (import, skip without --overwrite, overwrite with --overwrite, persist across SIGKILL)
      // + negative controls: tampered pack_sha256, tampered recipe, SSRF pack!
      const sock3 = path.join(dir, 'm3.sock');
      const vault3 = path.join(dir, 'v3.db');
      let dImp = await startCleanDaemon(sock3, vault3, []);
      try {
        const imp1 = await cliOn(sock3, ['tool', 'import', packPath]);
        const impSkip = await cliOn(sock3, ['tool', 'import', packPath]);
        const impOv = await cliOn(sock3, ['tool', 'import', packPath, '--overwrite']);
        dImp.proc.kill('SIGKILL');
        await new Promise(r => dImp.proc.on('exit', r));
        dImp = await startCleanDaemon(sock3, vault3, []);
        const listImpAfter = await cliOn(sock3, ['tool', 'list']);

        const tamperPath = path.join(dir, 'tampered-tools.json');
        fs.writeFileSync(tamperPath, packRaw.replace(expRes.json.pack_sha256, '0'.repeat(64)));
        const impTamper = await cliOn(sock3, ['tool', 'import', tamperPath]);

        const ssrfPackPath = path.join(dir, 'ssrf-tools.json');
        const badTool = Object.assign({}, packObj.tools[0], { endpoint_template: 'http://169.254.169.254/latest' });
        fs.writeFileSync(ssrfPackPath, JSON.stringify({ schema: 'marrow.toolpack.v1', pack_sha256: expRes.json.pack_sha256, tools: [badTool] }));
        const impSsrf = await cliOn(sock3, ['tool', 'import', ssrfPackPath]);

        // Fail-closed startup on tampered --seed-tools!
        const sockBad = path.join(dir, 'mbad.sock');
        const vaultBad = path.join(dir, 'vbad.db');
        const dBad = await startCleanDaemon(sockBad, vaultBad, ['--seed-tools', tamperPath]);
        if (dBad.proc.exitCode === null) await new Promise(r => dBad.proc.on('exit', r));
        check('7c. tool import handles skip/overwrite/SIGKILL persistence and rejects tampered/SSRF packs (incl. --seed-tools fail-closed)', [
          imp1.code, imp1.json && imp1.json.imported === expRes.json.count && imp1.json.durable === true,
          impSkip.code, impSkip.json && impSkip.json.imported === 0 && impSkip.json.skipped === expRes.json.count,
          impOv.code, impOv.json && impOv.json.overwritten === expRes.json.count && impOv.json.durable === true,
          listImpAfter.code, listImpAfter.json && listImpAfter.json.count === expRes.json.count,
          impTamper.code !== 0, impTamper.errJson && impTamper.errJson.error && impTamper.errJson.error.code,
          impSsrf.code !== 0, impSsrf.errJson && impSsrf.errJson.error && impSsrf.errJson.error.code,
          dBad.proc.exitCode !== 0 && !fs.existsSync(sockBad),
        ], [0, true, 0, true, 0, true, 0, true, true, -32602, true, -32602, true]);
      } finally {
        try { dImp.proc.kill('SIGTERM'); } catch {}
      }
    } finally {
      relShopSrv.srv.close();
      redirHomeSrv.srv.close();
      sitemapOnlySrv.srv.close();
      llmsMatchSrv.srv.close();
    }

    console.log(`toolsmith_gate: ${ok} passed, ${bad} failed (total_uas_checked=${allUas.length}, ssrf_bytes=${ssrfBytes})`);
  } finally {
    try { daemon.kill('SIGTERM'); } catch {}
    shop.srv.close();
    rssSrv.srv.close();
    llmsSrv.srv.close();
    repairSrv.srv.close();
    captchaSrv.srv.close();
    redirSrv.srv.close();
    ssrfSrv.close();
  }
  process.exit(bad === 0 ? 0 : 1);
})();
NODE
