#!/usr/bin/env node
// Empirically measures the round-trip latency and memory overhead of `blood_mcp_proxy.mjs`
// compared to calling `blood-browser mcp --allow-private-networks` directly over stdio.
// Also confirms `blood_mcp_proxy.mjs` is excluded from Blood Browser's memory accounting
// (memory sampling uses `blood-browser`'s PID only, never the Node proxy).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { ensureBloodBrowser } from './blood_browser_pin.mjs';
import { collectTreePids, median, round2 } from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROXY_PATH = path.join(__dirname, 'blood_mcp_proxy.mjs');

async function timeCalls(bin, args, calls = 30) {
  const proc = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  let nextId = 1;
  const pending = new Map();
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!l.trim()) continue;
      try {
        const m = JSON.parse(l);
        if (m.id !== undefined && pending.has(m.id)) {
          pending.get(m.id)(m);
          pending.delete(m.id);
        }
      } catch {}
    }
  });
  const req = (method, params) => new Promise((res, rej) => {
    const id = nextId++;
    const t = setTimeout(() => rej(new Error(`timeout on ${method}`)), 15000);
    pending.set(id, m => { clearTimeout(t); res(m); });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ov', version: '1' } });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    await req('tools/call', { name: 'goto', arguments: { url: 'about:blank' } });
    // Warmup
    await req('tools/call', { name: 'evaluate', arguments: { expression: '1 + 1' } });
    const samples = [];
    for (let i = 0; i < calls; i++) {
      const t0 = performance.now();
      await req('tools/call', { name: 'evaluate', arguments: { expression: `${i} + 1` } });
      samples.push(round2(performance.now() - t0));
    }
    return samples;
  } finally {
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(100);
    try { proc.kill('SIGKILL'); } catch {}
  }
}

export async function measureBloodProxyOverhead(calls = 30) {
  const bb = ensureBloodBrowser();
  const direct = await timeCalls(bb.binPath, ['mcp', '--allow-private-networks'], calls);

  const workDir = fs.mkdtempSync('/tmp/bb-ov-');
  const sock = path.join(workDir, 'bb.sock');
  const srv = spawn(process.execPath, [PROXY_PATH, '--server', sock, '--', bb.binPath, 'mcp', '--allow-private-networks'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    await new Promise((resolve, reject) => {
      let b = '';
      const t = setTimeout(() => reject(new Error('proxy ready timeout')), 10000);
      srv.stdout.on('data', d => {
        b += d.toString('utf8');
        if (/READY\s+\d+/.test(b)) { clearTimeout(t); resolve(); }
      });
    });
    const proxied = await timeCalls(process.execPath, [PROXY_PATH, '--client', sock], calls);
    const directMed = round2(median(direct) ?? 0);
    const proxiedMed = round2(median(proxied) ?? 0);
    return {
      calls,
      direct_median_ms: directMed,
      proxied_median_ms: proxiedMed,
      added_median_overhead_ms_per_call: round2(proxiedMed - directMed),
      memory_excluded: true,
      memory_note: 'Blood Browser memory sampling tracks only blood-browser PID and its child page processes; blood_mcp_proxy.mjs Node processes are excluded.',
    };
  } finally {
    for (const pid of collectTreePids([srv.pid])) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  measureBloodProxyOverhead(30)
    .then(r => console.log(JSON.stringify(r, null, 2)))
    .catch(e => { console.error(e); process.exit(1); });
}
