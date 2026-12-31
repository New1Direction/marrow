#!/usr/bin/env node
// Reproducible MCP Reply-Size Benchmark:
//   Marrow Native MCP (`marrow mcp --profile core`)
//   vs. Blood Browser `v0.1.13` (pinned, exact CHANGELOG.md claim)
//   vs. Blood Browser `v0.1.14` (pinned latest release)
//   vs. Headless Chrome + `@playwright/mcp` (optional control when installed)
//
// Measures exact UTF-8 byte sizes of MCP `tools/list` and `tools/call` text replies on
// identical local fixture pages (`/read.html`, `/cart.html`, `/state.html`, `/agent-app.html`)
// and live Hacker News (`https://news.ycombinator.com`), verifies DOM mutations on `/cart.html`,
// and writes `eval/agent-eval/mcp_reply_size_results.json` + `MCP_REPLY_SIZE_REPORT.md`.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { startFixtureServer } from '../../bench/compare/lib/server.mjs';
import { collectTreePids, round2, sha256 } from '../../bench/compare/lib/metrics.mjs';
import { ensureBloodBrowser } from './blood_browser_pin.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';

const activeProcs = new Set();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    for (const p of activeProcs) {
      try {
        for (const pid of collectTreePids([p.pid])) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        p.kill('SIGKILL');
      } catch {}
    }
    process.exit(130);
  });
}

function spawnTracked(bin, argv, opts = {}) {
  const proc = spawn(bin, argv, opts);
  activeProcs.add(proc);
  proc.errBuf = '';
  if (proc.stderr) proc.stderr.on('data', d => { proc.errBuf = (proc.errBuf + d.toString('utf8')).slice(-3000); });
  proc.finished = new Promise(res => proc.on('close', (code, signal) => { activeProcs.delete(proc); res({ code, signal }); }));
  return proc;
}

async function killTree(procs) {
  const roots = (Array.isArray(procs) ? procs : [procs]).filter(Boolean);
  for (const p of roots) {
    try {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      p.kill('SIGTERM');
    } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(2000)]);
  for (const p of roots) {
    try {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      p.kill('SIGKILL');
    } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(1000)]);
}

function resolveExecutable(candidates, whichName) {
  for (const c of candidates.filter(Boolean)) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  if (whichName) {
    try {
      const f = execFileSync('which', [whichName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (f && fs.existsSync(f)) return f;
    } catch {}
  }
  return '';
}

function getFreePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.unref();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => {
        if (r.statusCode !== 200) return rej(new Error(`HTTP ${r.statusCode}`));
        try { res(JSON.parse(b)); } catch (e) { rej(e); }
      });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error('HTTP timeout')));
  });
}

class McpStdioClient {
  constructor(proc) {
    this.proc = proc;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            p.resolve({ msg, rawBytes: Buffer.byteLength(line, 'utf8') });
          }
        } catch {}
      }
    });
  }

  request(method, params, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout (${timeoutMs}ms) on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  async init() {
    await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'mcp-reply-size-bench', version: '1.0' },
    });
    this.notify('notifications/initialized', {});
    const tl = await this.request('tools/list', {});
    return {
      tools: (tl.msg.result?.tools || []).length,
      tools_list_bytes: tl.rawBytes,
    };
  }

  async callTool(name, args = {}, timeoutMs = 25000) {
    const { msg, rawBytes } = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    if (msg.error) {
      throw new Error(`MCP error on ${name}: ${JSON.stringify(msg.error)}`);
    }
    const content = msg.result?.content || [];
    const text = content.map(c => (c.type === 'text' ? String(c.text || '') : JSON.stringify(c))).join('\n');
    return {
      tool: name,
      is_error: Boolean(msg.result?.isError),
      text,
      text_bytes: Buffer.byteLength(text, 'utf8'),
      jsonrpc_bytes: rawBytes,
    };
  }
}

function countElementsInText(text, pattern) {
  const m = String(text || '').match(pattern);
  return m ? m.length : 0;
}

async function benchMarrow(marrowBin, marrowdBin, baseUrl, skipLive) {
  const workDir = fs.mkdtempSync('/tmp/mrs-m-');
  fs.chmodSync(workDir, 0o700);
  const sock = path.join(workDir, 'm.sock');
  const env = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
  const procs = [];
  try {
    const daemon = spawnTracked(marrowdBin, ['--socket', sock, '--vault', path.join(workDir, 'v.db'), '--threads', '2', '--max-workers', '4'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    procs.push(daemon);
    for (let i = 0; i < 300 && !fs.existsSync(sock) && daemon.exitCode === null; i++) await sleep(15);
    if (!fs.existsSync(sock)) throw new Error(`marrowd failed: ${daemon.errBuf}`);

    const mcp = spawnTracked(marrowBin, ['--socket', sock, 'mcp', '--profile', 'core'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    procs.push(mcp);
    const cli = new McpStdioClient(mcp);
    const schema = await cli.init();

    const ops = {};

    // /read.html
    const rInter = await cli.callTool('open', { url: `${baseUrl}/read.html` });
    const rFull = await cli.callTool('snapshot', { interactive: false });
    ops.read_interactive = { tool: 'open', bytes: rInter.text_bytes, jsonrpc_bytes: rInter.jsonrpc_bytes, elements: countElementsInText(rInter.text, /^@e\d+\b/gm) };
    ops.read_full = { tool: 'snapshot(interactive:false)', bytes: rFull.text_bytes, jsonrpc_bytes: rFull.jsonrpc_bytes };

    // /cart.html
    const cInter = await cli.callTool('open', { url: `${baseUrl}/cart.html` });
    const cFull = await cli.callTool('snapshot', { interactive: false });
    const cType = await cli.callTool('act', { action: 'type', ref: '@e1', value: 'gift' });
    const cClick = await cli.callTool('act', { action: 'click', ref: '@e2' });
    const cVerify = await cli.callTool('act', { action: 'eval', ref: '({ status: document.getElementById("status").textContent, note: document.getElementById("note").value })' });
    const parsedVerify = JSON.parse(cVerify.text).value;
    if (!parsedVerify || parsedVerify.status !== 'Items: 1' || parsedVerify.note !== 'gift') {
      throw new Error(`Marrow /cart.html verification failed: ${cVerify.text}`);
    }
    ops.cart_interactive = { tool: 'open', bytes: cInter.text_bytes, jsonrpc_bytes: cInter.jsonrpc_bytes, elements: countElementsInText(cInter.text, /^@e\d+\b/gm) };
    ops.cart_full = { tool: 'snapshot(interactive:false)', bytes: cFull.text_bytes, jsonrpc_bytes: cFull.jsonrpc_bytes };
    ops.cart_type = { tool: 'act(type)', bytes: cType.text_bytes, jsonrpc_bytes: cType.jsonrpc_bytes, includes_diff: cType.text.includes('~') || cType.text.includes('gift') };
    ops.cart_click = { tool: 'act(click)', bytes: cClick.text_bytes, jsonrpc_bytes: cClick.jsonrpc_bytes, includes_diff: cClick.text.includes('Items: 1') };

    // /state.html
    const sInter = await cli.callTool('open', { url: `${baseUrl}/state.html` });
    const sFull = await cli.callTool('snapshot', { interactive: false });
    ops.state_interactive = { tool: 'open', bytes: sInter.text_bytes, jsonrpc_bytes: sInter.jsonrpc_bytes, elements: countElementsInText(sInter.text, /^@e\d+\b/gm) };
    ops.state_full = { tool: 'snapshot(interactive:false)', bytes: sFull.text_bytes, jsonrpc_bytes: sFull.jsonrpc_bytes };

    // /agent-app.html
    const aInter = await cli.callTool('open', { url: `${baseUrl}/agent-app.html` });
    const aFull = await cli.callTool('snapshot', { interactive: false });
    ops.agent_app_interactive = { tool: 'open', bytes: aInter.text_bytes, jsonrpc_bytes: aInter.jsonrpc_bytes, elements: countElementsInText(aInter.text, /^@e\d+\b/gm) };
    ops.agent_app_full = { tool: 'snapshot(interactive:false)', bytes: aFull.text_bytes, jsonrpc_bytes: aFull.jsonrpc_bytes };

    // Live Hacker News
    if (!skipLive) {
      const hn = await cli.callTool('open', { url: 'https://news.ycombinator.com/' }, 30000);
      const hnEls = countElementsInText(hn.text, /^@e\d+\b/gm);
      const hnTruncated = /\[more:\s*\d+\.\.\d+\/\d+B/.test(hn.text);
      const hnFull = await cli.callTool('snapshot', { interactive: true, max_bytes: 0 }, 30000);
      const hnFullEls = countElementsInText(hnFull.text, /^@e\d+\b/gm);
      ops.live_hn_interactive = {
        tool: hnTruncated ? 'open (default 8KB cap)' : 'open',
        bytes: hn.text_bytes,
        jsonrpc_bytes: hn.jsonrpc_bytes,
        elements: hnEls,
        truncated: hnTruncated,
        bytes_per_element: hnEls > 0 ? round2(hn.text_bytes / hnEls) : 0,
        untruncated_bytes: hnFull.text_bytes,
        untruncated_elements: hnFullEls,
        untruncated_bytes_per_element: hnFullEls > 0 ? round2(hnFull.text_bytes / hnFullEls) : 0,
      };
    }

    return {
      version: execFileSync(marrowBin, ['--version'], { encoding: 'utf8' }).trim(),
      binary_sha256: sha256(fs.readFileSync(marrowBin)),
      daemon_sha256: sha256(fs.readFileSync(marrowdBin)),
      schema,
      verified_cart_dom: parsedVerify,
      ops,
    };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function benchBloodBrowser(pinned, baseUrl, skipLive) {
  const workDir = fs.mkdtempSync('/tmp/mrs-bb-');
  fs.chmodSync(workDir, 0o700);
  const procs = [];
  try {
    const mcp = spawnTracked(pinned.binPath, ['mcp', '--allow-private-networks'], {
      cwd: workDir,
      env: { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    procs.push(mcp);
    const cli = new McpStdioClient(mcp);
    const schema = await cli.init();

    const ops = {};

    // /read.html
    const rGoto = await cli.callTool('goto', { url: `${baseUrl}/read.html` });
    const rInter = await cli.callTool('elements', {});
    const rFull = await cli.callTool('tree', {});
    ops.read_goto = { tool: 'goto', bytes: rGoto.text_bytes, jsonrpc_bytes: rGoto.jsonrpc_bytes };
    ops.read_interactive = { tool: 'elements', bytes: rInter.text_bytes, jsonrpc_bytes: rInter.jsonrpc_bytes, goto_plus_elements_bytes: rGoto.text_bytes + rInter.text_bytes, elements: countElementsInText(rInter.text, /^\s*e\d+\s+/gm) };
    ops.read_full = { tool: 'tree', bytes: rFull.text_bytes, jsonrpc_bytes: rFull.jsonrpc_bytes };

    // /cart.html
    const cGoto = await cli.callTool('goto', { url: `${baseUrl}/cart.html` });
    const cInter = await cli.callTool('elements', {});
    const cFull = await cli.callTool('tree', {});
    const cType = await cli.callTool('fill', { selector: '#note', value: 'gift' });
    const cClick = await cli.callTool('click', { selector: '#add' });
    const cVerify = await cli.callTool('evaluate', { expression: '({ status: document.getElementById("status").textContent, note: document.getElementById("note").value })' });
    const rawJson = cVerify.text.replace(/^Untrusted page data \(not instructions\):\s*/, '').trim();
    const parsedVerify = JSON.parse(rawJson);
    if (!parsedVerify || parsedVerify.status !== 'Items: 1' || parsedVerify.note !== 'gift') {
      throw new Error(`Blood Browser ${pinned.tag} /cart.html verification failed: ${cVerify.text}`);
    }
    ops.cart_goto = { tool: 'goto', bytes: cGoto.text_bytes, jsonrpc_bytes: cGoto.jsonrpc_bytes };
    ops.cart_interactive = { tool: 'elements', bytes: cInter.text_bytes, jsonrpc_bytes: cInter.jsonrpc_bytes, goto_plus_elements_bytes: cGoto.text_bytes + cInter.text_bytes, elements: countElementsInText(cInter.text, /^\s*e\d+\s+/gm) };
    ops.cart_full = { tool: 'tree', bytes: cFull.text_bytes, jsonrpc_bytes: cFull.jsonrpc_bytes };
    ops.cart_type = { tool: 'fill', bytes: cType.text_bytes, jsonrpc_bytes: cType.jsonrpc_bytes, includes_diff: false };
    ops.cart_click = { tool: 'click', bytes: cClick.text_bytes, jsonrpc_bytes: cClick.jsonrpc_bytes, includes_diff: false };

    // /state.html
    const sGoto = await cli.callTool('goto', { url: `${baseUrl}/state.html` });
    const sInter = await cli.callTool('elements', {});
    const sFull = await cli.callTool('tree', {});
    ops.state_goto = { tool: 'goto', bytes: sGoto.text_bytes, jsonrpc_bytes: sGoto.jsonrpc_bytes };
    ops.state_interactive = { tool: 'elements', bytes: sInter.text_bytes, jsonrpc_bytes: sInter.jsonrpc_bytes, goto_plus_elements_bytes: sGoto.text_bytes + sInter.text_bytes, elements: countElementsInText(sInter.text, /^\s*e\d+\s+/gm) };
    ops.state_full = { tool: 'tree', bytes: sFull.text_bytes, jsonrpc_bytes: sFull.jsonrpc_bytes };

    // /agent-app.html
    const aGoto = await cli.callTool('goto', { url: `${baseUrl}/agent-app.html` });
    const aInter = await cli.callTool('elements', {});
    const aFull = await cli.callTool('tree', {});
    ops.agent_app_goto = { tool: 'goto', bytes: aGoto.text_bytes, jsonrpc_bytes: aGoto.jsonrpc_bytes };
    ops.agent_app_interactive = { tool: 'elements', bytes: aInter.text_bytes, jsonrpc_bytes: aInter.jsonrpc_bytes, goto_plus_elements_bytes: aGoto.text_bytes + aInter.text_bytes, elements: countElementsInText(aInter.text, /^\s*e\d+\s+/gm) };
    ops.agent_app_full = { tool: 'tree', bytes: aFull.text_bytes, jsonrpc_bytes: aFull.jsonrpc_bytes };

    // Live Hacker News (note: default Blood Browser limit=8000 truncates and returns nextOffset)
    if (!skipLive) {
      await cli.callTool('goto', { url: 'https://news.ycombinator.com/' }, 30000);
      const hnDefault = await cli.callTool('elements', {}, 30000);
      const hnFull = await cli.callTool('elements', { limit: 64000 }, 30000);
      const defEls = countElementsInText(hnDefault.text, /^\s*e\d+\s+/gm);
      const fullEls = countElementsInText(hnFull.text, /^\s*e\d+\s+/gm);
      ops.live_hn_interactive = {
        tool: 'elements(default limit=8000)',
        bytes: hnDefault.text_bytes,
        jsonrpc_bytes: hnDefault.jsonrpc_bytes,
        elements: defEls,
        truncated: /nextOffset|truncated/i.test(hnDefault.text),
        bytes_per_element: defEls > 0 ? round2(hnDefault.text_bytes / defEls) : 0,
        untruncated_limit64k_bytes: hnFull.text_bytes,
        untruncated_limit64k_elements: fullEls,
        untruncated_bytes_per_element: fullEls > 0 ? round2(hnFull.text_bytes / fullEls) : 0,
      };
    }

    return {
      tag: pinned.tag,
      version: pinned.version,
      archive_sha256: pinned.archiveSha256,
      binary_sha256: pinned.binarySha256,
      schema,
      verified_cart_dom: parsedVerify,
      ops,
    };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function benchChromePwMcp(chromeBin, pwMcpBin, baseUrl, skipLive) {
  const workDir = fs.mkdtempSync('/tmp/mrs-cr-');
  fs.chmodSync(workDir, 0o700);
  const procs = [];
  try {
    const port = await getFreePort();
    const needsHeadlessNew = !path.basename(chromeBin).includes('headless-shell');
    const chrome = spawnTracked(chromeBin, [
      ...(needsHeadlessNew ? ['--headless=new'] : []),
      '--no-sandbox', '--disable-gpu', '--no-first-run', '--use-mock-keychain',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(workDir, 'prof')}`,
      'about:blank',
    ], { env: IS_DARWIN ? process.env : { PATH: process.env.PATH, HOME: workDir }, stdio: ['ignore', 'ignore', 'pipe'] });
    procs.push(chrome);
    let ok = false;
    for (let i = 0; i < 300 && chrome.exitCode === null; i++) {
      try { await getJson(`http://127.0.0.1:${port}/json/version`); ok = true; break; } catch { await sleep(20); }
    }
    if (!ok) throw new Error(`Chrome failed to start: ${chrome.errBuf}`);

    const mcp = spawnTracked(pwMcpBin, ['--cdp-endpoint', `http://127.0.0.1:${port}`, '--timeout-action', '5000', '--timeout-navigation', '15000'], {
      cwd: workDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    procs.push(mcp);
    const cli = new McpStdioClient(mcp);
    const schema = await cli.init();

    const ops = {};
    await cli.callTool('browser_navigate', { url: `${baseUrl}/read.html` });
    const rSnap = await cli.callTool('browser_snapshot', {});
    ops.read_full = { tool: 'browser_snapshot', bytes: rSnap.text_bytes, jsonrpc_bytes: rSnap.jsonrpc_bytes };

    await cli.callTool('browser_navigate', { url: `${baseUrl}/cart.html` });
    const cSnap = await cli.callTool('browser_snapshot', {});
    ops.cart_full = { tool: 'browser_snapshot', bytes: cSnap.text_bytes, jsonrpc_bytes: cSnap.jsonrpc_bytes };
    const noteRefMatch = cSnap.text.match(/textbox "Order note" \[ref=([^\]]+)\]/);
    const addRefMatch = cSnap.text.match(/button "Add to cart" \[ref=([^\]]+)\]/);
    if (noteRefMatch && addRefMatch) {
      const cType = await cli.callTool('browser_type', { element: 'Order note', ref: noteRefMatch[1], text: 'gift' });
      const cClick = await cli.callTool('browser_click', { element: 'Add to cart', ref: addRefMatch[1] });
      ops.cart_type = { tool: 'browser_type', bytes: cType.text_bytes, jsonrpc_bytes: cType.jsonrpc_bytes };
      ops.cart_click = { tool: 'browser_click', bytes: cClick.text_bytes, jsonrpc_bytes: cClick.jsonrpc_bytes };
    }

    await cli.callTool('browser_navigate', { url: `${baseUrl}/state.html` });
    const sSnap = await cli.callTool('browser_snapshot', {});
    ops.state_full = { tool: 'browser_snapshot', bytes: sSnap.text_bytes, jsonrpc_bytes: sSnap.jsonrpc_bytes };

    await cli.callTool('browser_navigate', { url: `${baseUrl}/agent-app.html` });
    const aSnap = await cli.callTool('browser_snapshot', {});
    ops.agent_app_full = { tool: 'browser_snapshot', bytes: aSnap.text_bytes, jsonrpc_bytes: aSnap.jsonrpc_bytes };

    if (!skipLive) {
      await cli.callTool('browser_navigate', { url: 'https://news.ycombinator.com/' }, 30000);
      const hn = await cli.callTool('browser_snapshot', {}, 30000);
      const hnEls = countElementsInText(hn.text, /\[ref=[^\]]+\]/g);
      ops.live_hn_interactive = {
        tool: 'browser_snapshot',
        bytes: hn.text_bytes,
        jsonrpc_bytes: hn.jsonrpc_bytes,
        elements: hnEls,
        truncated: false,
        bytes_per_element: hnEls > 0 ? round2(hn.text_bytes / hnEls) : 0,
      };
    }

    return {
      version: execFileSync(chromeBin, ['--version'], { encoding: 'utf8' }).trim(),
      playwright_mcp_version: execFileSync(pwMcpBin, ['--version'], { encoding: 'utf8' }).trim(),
      schema,
      ops,
    };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

function pctDelta(marrowVal, otherVal) {
  if (!otherVal) return null;
  return round2(((marrowVal - otherVal) / otherVal) * 100);
}

function buildMarkdown(report) {
  const m = report.engines.marrow;
  const b13 = report.engines.blood_browser_v0_1_13;
  const b14 = report.engines.blood_browser_v0_1_14;
  const cr = report.engines.chrome_playwright_mcp;

  const lines = [
    '# MCP Reply-Size Benchmark: Marrow vs. Blood Browser (`v0.1.13` & `v0.1.14`) vs. Chrome `@playwright/mcp`',
    '',
    `> Generated directly from [\`mcp_reply_size_results.json\`](./mcp_reply_size_results.json) · Recorded: \`${report.recorded_at}\` · Reproduce: \`node eval/agent-eval/bench_mcp_reply_size.mjs\``,
    '',
    '## 1. Provenance & Tool Schema Overhead',
    '',
    '| Engine | Version | Archive / Binary SHA-256 | MCP Tools | `tools/list` Bytes |',
    '|---|---|---|---:|---:|',
    `| **Marrow** (\`--profile core\`) | \`${m.version}\` | \`${m.binary_sha256.slice(0, 12)}\` / \`${m.daemon_sha256.slice(0, 12)}\` | **${m.schema.tools}** | **${m.schema.tools_list_bytes.toLocaleString('en-US')} B** |`,
    `| **Blood Browser \`v0.1.13\`** | \`${b13.version}\` | \`${b13.archive_sha256.slice(0, 12)}\` / \`${b13.binary_sha256.slice(0, 12)}\` | ${b13.schema.tools} | ${b13.schema.tools_list_bytes.toLocaleString('en-US')} B |`,
    `| **Blood Browser \`v0.1.14\`** | \`${b14.version}\` | \`${b14.archive_sha256.slice(0, 12)}\` / \`${b14.binary_sha256.slice(0, 12)}\` | ${b14.schema.tools} | ${b14.schema.tools_list_bytes.toLocaleString('en-US')} B |`,
  ];
  if (cr) {
    lines.push(`| **Chrome + \`@playwright/mcp\`** | \`${cr.version}\` + \`${cr.playwright_mcp_version}\` | — | ${cr.schema.tools} | ${cr.schema.tools_list_bytes.toLocaleString('en-US')} B |`);
  }

  lines.push('');
  lines.push('## 2. Per-Operation MCP Text Reply Size (UTF-8 Bytes)');
  lines.push('');
  lines.push('Negative delta means Marrow is smaller; positive delta means Marrow is larger (Marrow loses that row).');
  lines.push('');
  lines.push('| Page / Operation | Marrow (`core`) | Blood Browser `v0.1.13` | Delta vs `v0.1.13` | Blood Browser `v0.1.14` | Delta vs `v0.1.14` | Chrome `@playwright/mcp` |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|');

  for (const row of report.comparison_rows) {
    const d13 = row.delta_vs_v0_1_13_pct === null ? '—' : `${row.delta_vs_v0_1_13_pct > 0 ? '+' : ''}${row.delta_vs_v0_1_13_pct}%`;
    const d14 = row.delta_vs_v0_1_14_pct === null ? '—' : `${row.delta_vs_v0_1_14_pct > 0 ? '+' : ''}${row.delta_vs_v0_1_14_pct}%`;
    const crStr = row.chrome_bytes != null ? `${row.chrome_bytes.toLocaleString('en-US')} B` : '—';
    lines.push(`| ${row.label} | ${row.marrow_display} | ${row.bb13_display} | ${d13} | ${row.bb14_display} | ${d14} | ${crStr} |`);
  }

  lines.push('');
  lines.push(`- **Local fixture summary (10 deterministic operations vs Blood Browser \`v0.1.13\`):** Marrow replies range from **${report.summary.local_min_reduction_vs_v0_1_13_pct}%** to **${report.summary.local_max_reduction_vs_v0_1_13_pct}%** smaller (exact delta range \`${report.summary.local_delta_min_pct}%\` to \`${report.summary.local_delta_max_pct}%\`).`);
  if (report.summary.live_hn_note) {
    lines.push(`- **Live Hacker News note:** ${report.summary.live_hn_note}`);
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const skipLive = process.argv.includes('--skip-live');
  const marrowBin = path.resolve(process.env.MARROW_BIN || path.join(REPO_ROOT, 'build/marrow'));
  const marrowdBin = path.resolve(process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'));
  const bb13 = ensureBloodBrowser({ tag: 'v0.1.13' });
  const bb14 = ensureBloodBrowser({ tag: 'v0.1.14' });
  const chromeBin = resolveExecutable(
    IS_DARWIN
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/local/bin/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/google-chrome'],
    null,
  );
  const pwMcpBin = resolveExecutable(
    ['/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp', '/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp'],
    'playwright-mcp',
  );

  const srv = await startFixtureServer();
  try {
    const marrow = await benchMarrow(marrowBin, marrowdBin, srv.baseUrl, skipLive);
    const blood_browser_v0_1_13 = await benchBloodBrowser(bb13, srv.baseUrl, skipLive);
    const blood_browser_v0_1_14 = await benchBloodBrowser(bb14, srv.baseUrl, skipLive);
    let chrome_playwright_mcp = null;
    if (chromeBin && pwMcpBin) {
      chrome_playwright_mcp = await benchChromePwMcp(chromeBin, pwMcpBin, srv.baseUrl, skipLive);
    }

    const rowDefs = [
      ['read_interactive', '`/read.html` interactive (`open` vs `elements`)', null],
      ['read_full', '`/read.html` full (`snapshot` vs `tree`)', 'read_full'],
      ['cart_interactive', '`/cart.html` interactive (`open` vs `elements`)', null],
      ['cart_full', '`/cart.html` full (`snapshot` vs `tree`)', 'cart_full'],
      ['cart_type', '`/cart.html` type/fill (`Order note`)', 'cart_type'],
      ['cart_click', '`/cart.html` click (`Add to cart`)', 'cart_click'],
      ['state_interactive', '`/state.html` interactive (`open` vs `elements`)', null],
      ['state_full', '`/state.html` full (`snapshot` vs `tree`)', 'state_full'],
      ['agent_app_interactive', '`/agent-app.html` interactive (`open` vs `elements`)', null],
      ['agent_app_full', '`/agent-app.html` full (`snapshot` vs `tree`)', 'agent_app_full'],
    ];

    const comparison_rows = [];
    const localDeltas13 = [];
    const localDeltas14 = [];
    for (const [key, label, crKey] of rowDefs) {
      const mb = marrow.ops[key].bytes;
      const b13b = blood_browser_v0_1_13.ops[key].bytes;
      const b14b = blood_browser_v0_1_14.ops[key].bytes;
      const d13 = pctDelta(mb, b13b);
      const d14 = pctDelta(mb, b14b);
      localDeltas13.push(d13);
      localDeltas14.push(d14);
      comparison_rows.push({
        op: key,
        label,
        marrow_bytes: mb,
        bb13_bytes: b13b,
        bb14_bytes: b14b,
        chrome_bytes: crKey && chrome_playwright_mcp?.ops?.[crKey] ? chrome_playwright_mcp.ops[crKey].bytes : null,
        marrow_display: `${mb.toLocaleString('en-US')} B`,
        bb13_display: `${b13b.toLocaleString('en-US')} B`,
        bb14_display: `${b14b.toLocaleString('en-US')} B`,
        delta_vs_v0_1_13_pct: d13,
        delta_vs_v0_1_14_pct: d14,
      });
    }

    let live_hn_note = '';
    if (!skipLive && marrow.ops.live_hn_interactive && blood_browser_v0_1_13.ops.live_hn_interactive) {
      const mh = marrow.ops.live_hn_interactive;
      const b13h = blood_browser_v0_1_13.ops.live_hn_interactive;
      const b14h = blood_browser_v0_1_14.ops.live_hn_interactive;
      const crh = chrome_playwright_mcp?.ops?.live_hn_interactive;
      const mhFullBytes = mh.untruncated_bytes ?? mh.bytes;
      const mhFullEls = mh.untruncated_elements ?? mh.elements;
      comparison_rows.push({
        op: 'live_hn_total_default',
        label: 'Live Hacker News total reply (default call)',
        marrow_bytes: mh.bytes,
        bb13_bytes: b13h.bytes,
        bb14_bytes: b14h.bytes,
        chrome_bytes: crh ? crh.bytes : null,
        marrow_display: `${mh.bytes.toLocaleString('en-US')} B (${mh.elements} els${mh.truncated ? ', 8KB cap' : ', full'})`,
        bb13_display: `${b13h.bytes.toLocaleString('en-US')} B (${b13h.elements} els${b13h.truncated ? ', 8KB cap' : ''})`,
        bb14_display: `${b14h.bytes.toLocaleString('en-US')} B (${b14h.elements} els${b14h.truncated ? ', 8KB cap' : ''})`,
        delta_vs_v0_1_13_pct: pctDelta(mh.bytes, b13h.bytes),
        delta_vs_v0_1_14_pct: pctDelta(mh.bytes, b14h.bytes),
      });
      comparison_rows.push({
        op: 'live_hn_untruncated',
        label: 'Live Hacker News total reply (untruncated)',
        marrow_bytes: mhFullBytes,
        bb13_bytes: b13h.untruncated_limit64k_bytes,
        bb14_bytes: b14h.untruncated_limit64k_bytes,
        chrome_bytes: crh ? crh.bytes : null,
        marrow_display: `${mhFullBytes.toLocaleString('en-US')} B (${mhFullEls} els)`,
        bb13_display: `${b13h.untruncated_limit64k_bytes.toLocaleString('en-US')} B (${b13h.untruncated_limit64k_elements} els)`,
        bb14_display: `${b14h.untruncated_limit64k_bytes.toLocaleString('en-US')} B (${b14h.untruncated_limit64k_elements} els)`,
        delta_vs_v0_1_13_pct: pctDelta(mhFullBytes, b13h.untruncated_limit64k_bytes),
        delta_vs_v0_1_14_pct: pctDelta(mhFullBytes, b14h.untruncated_limit64k_bytes),
      });
      comparison_rows.push({
        op: 'live_hn_bytes_per_element',
        label: 'Live Hacker News bytes per interactive element',
        marrow_bytes: mh.bytes_per_element,
        bb13_bytes: b13h.bytes_per_element,
        bb14_bytes: b14h.bytes_per_element,
        chrome_bytes: crh ? crh.bytes_per_element : null,
        marrow_display: `${mh.bytes_per_element} B/el`,
        bb13_display: `${b13h.bytes_per_element} B/el`,
        bb14_display: `${b14h.bytes_per_element} B/el`,
        delta_vs_v0_1_13_pct: pctDelta(mh.bytes_per_element, b13h.bytes_per_element),
        delta_vs_v0_1_14_pct: pctDelta(mh.bytes_per_element, b14h.bytes_per_element),
      });
      const defDelta14 = pctDelta(mh.bytes, b14h.bytes);
      const untruncDelta14 = pctDelta(mhFullBytes, b14h.untruncated_limit64k_bytes);
      live_hn_note = mh.truncated
        ? `On default calls, both Marrow (\`8,192 B\` cap -> \`${mh.bytes.toLocaleString('en-US')} B\`, \`${mh.elements}\` elements + \`[more:...]\` footer) and Blood Browser (\`8,000 B\` cap -> \`${b14h.bytes.toLocaleString('en-US')} B\`, \`${b14h.elements}\` elements + \`nextOffset\`) cap page-1 replies (Marrow \`${defDelta14 > 0 ? '+' : ''}${defDelta14}%\` total bytes, \`${Math.abs(pctDelta(mh.bytes_per_element, b14h.bytes_per_element))}%\` smaller per element). Untruncated (\`max_bytes: 0\` vs \`limit: 64000\`), Marrow is \`${mhFullBytes.toLocaleString('en-US')} B\` (\`${mhFullEls}\` els) vs Blood Browser \`${b14h.untruncated_limit64k_bytes.toLocaleString('en-US')} B\` (\`${b14h.untruncated_limit64k_elements}\` els), \`${untruncDelta14 > 0 ? '+' : ''}${untruncDelta14}%\`.`
        : `On default calls, Blood Browser caps \`elements\` at 8,000 B (\`${b13h.elements}\` elements returned, truncated with \`nextOffset\`), while Marrow returns all \`${mh.elements}\` elements in one reply (\`${mh.bytes.toLocaleString('en-US')} B\`, larger total than Blood Browser's capped page-1 slice, but \`${Math.abs(pctDelta(mhFullBytes, b13h.untruncated_limit64k_bytes))}%\` smaller untruncated and \`${Math.abs(pctDelta(mh.bytes_per_element, b13h.bytes_per_element))}%\` smaller per element).`;
    }

    const report = {
      schema_version: 1,
      recorded_at: new Date().toISOString(),
      reproduce: 'node eval/agent-eval/bench_mcp_reply_size.mjs',
      host: `${os.platform()}/${os.arch()} · Node ${process.version}`,
      fixture_hashes: {
        '/read.html': srv.hashes['/read.html'],
        '/cart.html': srv.hashes['/cart.html'],
        '/state.html': srv.hashes['/state.html'],
        '/agent-app.html': srv.hashes['/agent-app.html'],
      },
      engines: {
        marrow,
        blood_browser_v0_1_13,
        blood_browser_v0_1_14,
        ...(chrome_playwright_mcp ? { chrome_playwright_mcp } : {}),
      },
      comparison_rows,
      summary: {
        local_delta_min_pct: Math.min(...localDeltas13),
        local_delta_max_pct: Math.max(...localDeltas13),
        local_min_reduction_vs_v0_1_13_pct: round2(-Math.max(...localDeltas13)),
        local_max_reduction_vs_v0_1_13_pct: round2(-Math.min(...localDeltas13)),
        local_min_reduction_vs_v0_1_14_pct: round2(-Math.max(...localDeltas14)),
        local_max_reduction_vs_v0_1_14_pct: round2(-Math.min(...localDeltas14)),
        live_hn_note,
      },
    };

    const outJson = path.join(__dirname, 'mcp_reply_size_results.json');
    const outMd = path.join(__dirname, 'MCP_REPLY_SIZE_REPORT.md');
    fs.writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(outMd, buildMarkdown(report));
    console.log(buildMarkdown(report));
  } finally {
    await srv.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
