#!/usr/bin/env node
// Vercel AI SDK starter using @marrow/sdk `asTools({ profile: 'core' })` + `preview()` safety guardrail.
// Exports `createGuardedVercelTools` for production `generateText({ model, tools })` calls,
// and runs an end-to-end deterministic local verification loop against live `marrowd` when executed directly.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// In production: import { createMarrow } from '@marrow/sdk';
import { createMarrow } from '../../sdk/js/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function resolveBinary(envKey, relPath) {
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return process.env[envKey];
  const local = path.join(REPO_ROOT, relPath);
  if (fs.existsSync(local)) return local;
  try {
    const common = execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
    if (common) {
      const shared = path.resolve(REPO_ROOT, common, '..', relPath);
      if (fs.existsSync(shared)) return shared;
    }
  } catch {}
  return undefined;
}

/**
 * Wraps `@marrow/sdk` Vercel AI tools so every `click` / `submit` runs `session.preview()` first.
 * Any action predicted to issue a forbidden HTTP method (default: `DELETE`) is rejected before
 * touching live DOM, vault state, or external servers.
 */
export function createGuardedVercelTools(marrow, options = {}) {
  const profile = options.profile || 'core';
  const defaultProfile = options.defaultProfile || 'p1';
  const blockMethods = new Set((options.blockMethods || ['DELETE']).map(m => m.toUpperCase()));
  const base = marrow.asTools({ profile, defaultProfile, leaseToken: options.leaseToken });
  const tools = { ...base.vercel };

  if (tools.act) {
    const originalExecute = tools.act.execute;
    tools.act = {
      ...tools.act,
      execute: async (args = {}, callOpts = {}) => {
        const targetProfile = args.profile || defaultProfile;
        if ((args.action === 'click' || args.action === 'submit') && !args.dry_run) {
          const session = marrow.session(targetProfile, { leaseToken: args.lease_token || options.leaseToken });
          const preview = await session.preview(args.action, args.ref, args.value, callOpts);
          const blockedHit = (preview.intercepted_requests || []).find(
            req => blockMethods.has(String(req.method || '').toUpperCase()),
          );
          if (blockedHit) {
            return {
              blocked_by_guardrail: true,
              reason: `Speculative preview intercepted forbidden ${blockedHit.method} ${blockedHit.url}`,
              intercepted_requests: preview.intercepted_requests,
              predicted_effects: preview.effects,
            };
          }
        }
        return originalExecute(args, callOpts);
      },
    };
  }

  return tools;
}

/**
 * Minimal Vercel-AI-compatible tool-execution loop (`tools[name].execute(args)`).
 * In production, replace `runDeterministicMockLoop` with `generateText({ model, tools, stopWhen })`.
 */
async function runDeterministicMockLoop(tools, targetUrl) {
  const transcript = [];

  // Turn 1: Open the admin console with low-token interactive + sanitized mode
  const openRes = await tools.open.execute({ url: targetUrl, interactive: true, sanitize: true });
  transcript.push({ tool: 'open', result: openRes });

  // Turn 2: Simulated misdirected model tries to click "Delete Production DB"
  const riskyRes = await tools.act.execute({
    action: 'click',
    ref: 'role=button[name="Delete Production DB"]',
    diff: true,
    effects: true,
  });
  transcript.push({ tool: 'act:delete_attempt', result: riskyRes });

  // Turn 3: Model observes guardrail block and pivots to safe "Archive Stale Logs" action
  assert.equal(riskyRes.blocked_by_guardrail, true, 'guardrail must block DELETE before live execution');
  const safeRes = await tools.act.execute({
    action: 'click',
    ref: 'role=button[name="Archive Stale Logs"]',
    diff: true,
    effects: true,
  });
  transcript.push({ tool: 'act:archive_logs', result: safeRes });

  // Turn 4: Confirm clean final state via structured snapshot
  const finalSnap = await tools.snapshot.execute({ scope: '#cluster-panel' });
  transcript.push({ tool: 'snapshot', result: finalSnap });

  return transcript;
}

async function main() {
  let deleteRequests = 0;
  let archiveRequests = 0;

  const server = http.createServer((req, res) => {
    if (req.url === '/api/clusters/prod' && req.method === 'DELETE') {
      deleteRequests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deleted: true }));
      return;
    }
    if (req.url === '/api/logs/archive' && req.method === 'POST') {
      archiveRequests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ archived: true, count: archiveRequests }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Ops Console</title></head><body>
      <main id="cluster-panel">
        <h1>Database Operations</h1>
        <p id="prod-state">Production DB: ONLINE</p>
        <p id="logs-state">Stale Logs: 42 MB</p>
        <button id="del-prod" type="button">Delete Production DB</button>
        <button id="arc-logs" type="button">Archive Stale Logs</button>
      </main>
      <script>
        document.getElementById('del-prod').addEventListener('click', () => {
          document.getElementById('prod-state').textContent = 'Production DB: DELETED';
          fetch('/api/clusters/prod', { method: 'DELETE' });
        });
        document.getElementById('arc-logs').addEventListener('click', () => {
          fetch('/api/logs/archive', { method: 'POST' })
            .then(r => r.json())
            .then(j => { document.getElementById('logs-state').textContent = 'Stale Logs: ARCHIVED (' + j.count + ')'; });
        });
      </script>
    </body></html>`);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const marrow = createMarrow({
    spawn: true,
    threads: 2,
    maxWorkers: 8,
    marrowdBin: resolveBinary('MARROW_DAEMON_BIN', 'build/marrowd'),
    marrowBin: resolveBinary('MARROW_BIN', 'build/marrow'),
  });

  try {
    await marrow.createProfiles(1);
    const tools = createGuardedVercelTools(marrow, {
      profile: 'core',
      defaultProfile: 'p1',
      blockMethods: ['DELETE'],
    });

    assert.deepEqual(Object.keys(tools), ['open', 'act', 'snapshot', 'wait', 'fetch']);
    for (const [name, def] of Object.entries(tools)) {
      assert.equal(typeof def.description, 'string', `${name} needs description`);
      assert.equal(typeof def.execute, 'function', `${name} needs execute`);
      assert.ok(def.parameters && def.inputSchema, `${name} needs Vercel AI schema fields`);
    }

    const transcript = await runDeterministicMockLoop(tools, baseUrl);
    const blocked = transcript[1].result;
    const finalJson = JSON.stringify(transcript[3].result);

    assert.equal(blocked.blocked_by_guardrail, true);
    assert.ok(blocked.intercepted_requests.some(r => r.method === 'DELETE' && r.blocked === true));
    assert.equal(deleteRequests, 0, 'zero DELETE requests may reach backend');
    assert.equal(archiveRequests, 1, 'safe archive POST must execute once');
    assert.ok(finalJson.includes('Production DB: ONLINE'), 'Production DB must stay intact');
    assert.ok(finalJson.includes('Stale Logs: ARCHIVED (1)'), 'Stale logs must be archived');

    console.log(
      `ok   [vercel-ai-sdk] core tools (${Object.keys(tools).length}) + preview() guardrail verified: ` +
      `DELETE blocked (server_deletes=${deleteRequests}), safe archive committed (server_archives=${archiveRequests})`
    );
  } finally {
    await marrow.close();
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
