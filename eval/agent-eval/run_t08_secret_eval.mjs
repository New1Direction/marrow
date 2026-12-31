#!/usr/bin/env node
// Separate T08_saas_semantic_form_entry evaluation for Blood Browser using its
// explicit `--secret` capability (because Blood Browser refuses raw `fill` on
// `<input type="password">` without `--secret NAME=ORIGIN`).
//
// TRANSPARENCY NOTE:
//   The prompt is intentionally modified relative to the standard T08 prompt to
//   tell the agent to use the granted `ADMIN_PW` secret handle instead of typing
//   the literal password string. Therefore this row is reported SEPARATELY from
//   the standard 75-run unmodified-prompt comparison.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { startEvalServers } from './server.mjs';
import { ensureBloodBrowser } from './blood_browser_pin.mjs';
import { collectTreePids, median, round2, sampleMemory } from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BLOOD_PROXY_PATH = path.join(__dirname, 'blood_mcp_proxy.mjs');

const SYSTEM_PROMPT = [
  'You are an autonomous browser agent executing a reproducible web workflow benchmark.',
  'Complete the requested web workflow using ONLY the available browser MCP tools.',
  'Do not ask clarifying questions. Perform every required browser action, verify the final state on the page, and reply with a concise final answer containing every requested value or confirmation.',
].join(' ');

function buildModifiedT08Prompt(mainOrigin) {
  return `Open ${mainOrigin}/saas/onboarding. Fill the onboarding form with Organization Name "Acme Corp", Admin Password using the granted secret named "ADMIN_PW", Billing Email "billing@acme.test", Primary Region "us-east-1", and domain "acme.cloudops.test". Click "Save Workspace" (not Save Draft) and report the resulting status message.`;
}

function bloodProxyCtrl(sockPath, payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(sockPath, () => {
      conn.write('CTRL\n' + JSON.stringify(payload) + '\n');
    });
    let buf = '';
    const timer = setTimeout(() => { try { conn.destroy(); } catch {} reject(new Error('CTRL timeout')); }, timeoutMs);
    conn.setEncoding('utf8');
    conn.on('data', chunk => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        clearTimeout(timer);
        conn.end();
        const resp = JSON.parse(buf.slice(0, nl));
        if (!resp.ok) return reject(new Error(resp.error || 'CTRL failed'));
        resolve(resp.value);
      }
    });
    conn.on('error', err => { clearTimeout(timer); reject(err); });
  });
}

async function main() {
  const dryRunCost = process.argv.includes('--dry-run-cost');
  const repeatsIdx = process.argv.indexOf('--repeats');
  const repeats = repeatsIdx >= 0 ? Math.max(1, Number(process.argv[repeatsIdx + 1])) : 5;
  const maxBudgetIdx = process.argv.indexOf('--max-budget-usd');
  const maxBudgetUsd = maxBudgetIdx >= 0 ? Number(process.argv[maxBudgetIdx + 1]) : 0.50;
  const model = 'claude-sonnet-5-6';
  const bb = ensureBloodBrowser();

  if (dryRunCost) {
    // Calibrated from the actual T08 Blood Browser runs in agent_eval_results.json (~$0.023/run cached, ~$0.09/run uncached)
    console.log(JSON.stringify({
      suite: 'Separate T08 (--secret) Blood Browser eval (modified prompt)',
      model,
      engine: `blood-browser-mcp (${bb.tag}) with --secret ADMIN_PW=<origin>`,
      prompt_changed: true,
      prompt_change_note: 'Prompt instructs agent to fill Admin Password via granted secret "ADMIN_PW" instead of literal string "WorkspacePass2026!".',
      repeats,
      total_runs: repeats,
      estimated_cached_usd: round2(repeats * 0.024),
      estimated_uncached_upper_bound_usd: round2(repeats * 0.095),
    }, null, 2));
    process.exit(0);
  }

  const claudeBin = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local/bin/claude');
  const srv = await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const prompt = buildModifiedT08Prompt(srv.mainOrigin);
  const runs = [];
  let cumulativeUsd = 0;

  try {
    for (let rep = 0; rep < repeats; rep++) {
      if (maxBudgetUsd > 0 && cumulativeUsd >= maxBudgetUsd) {
        console.error(`HARD BUDGET STOP: cumulative $${cumulativeUsd.toFixed(4)} >= $${maxBudgetUsd.toFixed(2)}`);
        break;
      }
      srv.stats.reset();
      const workDir = fs.mkdtempSync('/tmp/t08-sec-');
      const sock = path.join(workDir, 'bb.sock');
      const env = {
        PATH: process.env.PATH,
        HOME: workDir,
        LANG: 'C.UTF-8',
        TZ: 'UTC',
        ADMIN_PW: 'WorkspacePass2026!',
      };
      const proxySrv = spawn(
        process.execPath,
        [BLOOD_PROXY_PATH, '--server', sock, '--', bb.binPath, 'mcp', '--allow-private-networks', '--secret', `ADMIN_PW=${srv.mainOrigin}`],
        { cwd: workDir, env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let bbPid = 0;
      try {
        bbPid = await new Promise((res, rej) => {
          let b = '';
          const t = setTimeout(() => rej(new Error('proxy ready timeout')), 10000);
          proxySrv.stdout.on('data', d => {
            b += d.toString('utf8');
            const m = b.match(/READY\s+(\d+)/);
            if (m) { clearTimeout(t); res(Number(m[1])); }
          });
        });
        const mcpCfg = path.join(workDir, 'mcp.json');
        fs.writeFileSync(mcpCfg, JSON.stringify({
          mcpServers: { browser: { command: process.execPath, args: [BLOOD_PROXY_PATH, '--client', sock] } },
        }));

        const t0 = performance.now();
        const memSamples = [];
        const memTimer = setInterval(() => {
          const m = sampleMemory([bbPid]);
          if (m.processes > 0) memSamples.push(m);
        }, 1000);

        const claude = spawn(claudeBin, [
          '-p', prompt, '--model', model, '--setting-sources', '',
          '--system-prompt', SYSTEM_PROMPT, '--tools', '',
          '--mcp-config', mcpCfg, '--strict-mcp-config', '--allowedTools', 'mcp__*',
          '--disable-slash-commands', '--permission-mode', 'bypassPermissions',
          '--no-session-persistence', '--max-turns', '15',
          '--output-format', 'stream-json', '--verbose',
        ], { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        claude.stdout.on('data', d => { stdout += d.toString('utf8'); });
        const { code } = await new Promise(res => claude.on('close', (c, s) => res({ code: c, signal: s })));
        clearInterval(memTimer);
        const endMem = sampleMemory([bbPid]);
        if (endMem.processes > 0) memSamples.push(endMem);

        const events = stdout.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        const resEvt = events.find(e => e.type === 'result');
        const u = resEvt?.usage || {};
        const mu = resEvt?.modelUsage?.[model] || {};
        const effIn = Number(u.input_tokens ?? mu.inputTokens ?? 0) + Number(u.cache_creation_input_tokens ?? mu.cacheCreationInputTokens ?? 0) + Number(u.cache_read_input_tokens ?? mu.cacheReadInputTokens ?? 0);
        const outTok = Number(u.output_tokens ?? mu.outputTokens ?? 0);
        const costUsd = Number(resEvt?.total_cost_usd ?? mu.costUSD ?? 0);
        const uncachedUsd = (effIn / 1_000_000) * 2.0 + (outTok / 1_000_000) * 10.0;
        const ans = typeof resEvt?.result === 'string' ? resEvt.result : '';
        // Note: Blood Browser disables `evaluate` after a `--secret` is used (security policy),
        // so read `#onb-status` via Blood Browser's read-only `extract` / `markdown` tool!
        let domRaw = '';
        try {
          domRaw = await bloodProxyCtrl(sock, { op: 'call', name: 'extract', arguments: { selector: '#onb-status' } });
        } catch {
          domRaw = await bloodProxyCtrl(sock, { op: 'call', name: 'markdown', arguments: {} });
        }
        const expectedStatus = 'saved:Acme Corp|billing@acme.test|us-east-1|acme.cloudops.test|pw:set';
        const domVal = String(domRaw || '').trim();
        const domOk = domVal.includes(expectedStatus);
        const ansOk = ans.toLowerCase().includes('acme corp') && ans.toLowerCase().includes('saved');
        const passed = code === 0 && !resEvt?.is_error && domOk && ansOk;
        const peakMib = round2(Math.max(...memSamples.map(m => m.pss_mib), 0));
        runs.push({
          repeat: rep + 1,
          passed,
          dom_verified: domOk,
          answer_verified: ansOk,
          dom_value: domVal,
          num_turns: Number(resEvt?.num_turns ?? 0),
          duration_ms: round2(Number(resEvt?.duration_ms ?? (performance.now() - t0))),
          effective_input_tokens: effIn,
          output_tokens: outTok,
          total_cost_usd: Number(costUsd.toFixed(6)),
          uncached_cost_usd: Number(uncachedUsd.toFixed(6)),
          peak_mib: peakMib,
          max_processes: Math.max(...memSamples.map(m => m.processes), 0),
        });
        cumulativeUsd += costUsd;
        console.error(`[T08 --secret r${rep + 1}/${repeats}] ${passed ? 'PASS' : 'FAIL'} | dom=${domOk} ans=${ansOk} | $${costUsd.toFixed(5)} (sum $${cumulativeUsd.toFixed(4)} / $${maxBudgetUsd.toFixed(2)}) | peak=${peakMib}MiB(${Math.max(...memSamples.map(m => m.processes), 0)}p)`);
      } finally {
        try { await bloodProxyCtrl(sock, { op: 'shutdown' }, 1500); } catch {}
        for (const pid of collectTreePids([proxySrv.pid, bbPid].filter(Boolean))) try { process.kill(pid, 'SIGKILL'); } catch {}
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
      }
    }
  } finally {
    await srv.close();
  }

  const passed = runs.filter(r => r.passed).length;
  const totalCached = runs.reduce((a, r) => a + r.total_cost_usd, 0);
  const totalUncached = runs.reduce((a, r) => a + r.uncached_cost_usd, 0);
  const out = {
    schema_version: 1,
    recorded_at: new Date().toISOString(),
    reproduce: 'node eval/agent-eval/run_t08_secret_eval.mjs --repeats 5',
    model,
    engine: `blood-browser-mcp (${bb.tag}) with --secret ADMIN_PW`,
    prompt_changed: true,
    prompt_change_note: 'Prompt changed to instruct the agent to fill Admin Password via Blood Browser --secret handle "ADMIN_PW" instead of typing the literal password.',
    passed,
    total_runs: runs.length,
    total_cached_usd: Number(totalCached.toFixed(6)),
    total_uncached_usd: Number(totalUncached.toFixed(6)),
    cost_per_completed_cached_usd: passed > 0 ? Number((totalCached / passed).toFixed(6)) : null,
    cost_per_completed_uncached_usd: passed > 0 ? Number((totalUncached / passed).toFixed(6)) : null,
    median_peak_mib: round2(median(runs.map(r => r.peak_mib)) ?? 0),
    runs,
  };
  fs.writeFileSync(path.join(__dirname, 't08_secret_blood_browser_results.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
