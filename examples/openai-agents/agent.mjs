#!/usr/bin/env node
// OpenAI Agents / Tool-Calling starter (JavaScript ESM) with lease-isolated multi-agent fan-out.
// Uses `@marrow/sdk` `asTools({ profile: 'core' }).openai` + `execute()` + `acquireLease()`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// In production: import { createMarrow, ERROR_CODES, MarrowError } from '@marrow/sdk';
import { createMarrow, ERROR_CODES, MarrowError } from '../../sdk/js/index.mjs';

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

function mockOpenAIToolCalls(baseUrl, tenant) {
  return [
    {
      id: `call_${tenant}_1`,
      function: {
        name: 'open',
        arguments: JSON.stringify({ url: `${baseUrl}/login?tenant=${tenant}`, interactive: true }),
      },
    },
    {
      id: `call_${tenant}_2`,
      function: {
        name: 'act',
        arguments: JSON.stringify({ action: 'type', ref: 'label="Note"', value: `js-${tenant}`, snapshot: false }),
      },
    },
    {
      id: `call_${tenant}_3`,
      function: {
        name: 'act',
        arguments: JSON.stringify({ action: 'click', ref: 'role=button[name="Commit"]', diff: true }),
      },
    },
    {
      id: `call_${tenant}_4`,
      function: {
        name: 'open',
        arguments: JSON.stringify({ url: `${baseUrl}/whoami`, format: 'markdown', main_only: true }),
      },
    },
  ];
}

async function runLeasedAgent(marrow, baseUrl, tenant, verifyFencing) {
  const leased = await marrow.acquireLease({
    pool: 'openai-js-workers',
    owner: `openai-js-${tenant}`,
    ttlMs: 30000,
    autoCreate: true,
  });

  try {
    const toolkit = marrow.asTools({
      profile: 'core',
      defaultProfile: leased.profile,
      leaseToken: leased.leaseToken,
    });
    assert.deepEqual(
      toolkit.openai.map(t => t.function.name),
      ['open', 'act', 'snapshot', 'wait', 'fetch'],
    );

    if (verifyFencing) {
      let fenced = false;
      try {
        await marrow.session(leased.profile).open(`${baseUrl}/whoami`, { snapshot: false });
      } catch (err) {
        assert.ok(err instanceof MarrowError && err.code === ERROR_CODES.PROFILE_LEASED);
        fenced = true;
      }
      assert.ok(fenced, 'expected PROFILE_LEASED (-32018) without fencing token');
    }

    let last = null;
    for (const call of mockOpenAIToolCalls(baseUrl, tenant)) {
      last = await toolkit.execute(call.function.name, call.function.arguments);
    }
    const md = String(last?.markdown || '');
    assert.ok(md.includes(`cookie=tenant_sid=${tenant}`), `missing cookie for ${tenant}`);
    assert.ok(md.includes(`ls=js-${tenant}`), `missing localStorage for ${tenant}`);
    return { tenant, profile: leased.profile, md };
  } finally {
    await leased.release({ evict: true });
  }
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const tenant = u.searchParams.get('tenant') || 'unknown';
  if (u.pathname === '/login') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': `tenant_sid=${tenant}; Path=/; HttpOnly; SameSite=Lax`,
    });
    res.end(`<!doctype html><html><head><title>Tenant ${tenant}</title></head><body>
      <main>
        <h1>Workspace ${tenant}</h1>
        <label for="note">Note</label><input id="note" type="text">
        <button id="go" type="button">Commit</button>
        <div id="out">ready</div>
      </main>
      <script>
        document.getElementById('go').addEventListener('click', () => {
          const v = document.getElementById('note').value;
          localStorage.setItem('tenant_note', v);
          document.getElementById('out').textContent = 'committed:' + v;
        });
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/whoami') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>WhoAmI</title></head><body>
      <main>
        <p id="ck">cookie=${req.headers.cookie || ''}</p>
        <p id="ls"></p>
      </main>
      <script>document.getElementById('ls').textContent = 'ls=' + (localStorage.getItem('tenant_note') || '');</script>
    </body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const marrow = createMarrow({
  spawn: true,
  threads: 4,
  maxWorkers: 16,
  marrowdBin: resolveBinary('MARROW_DAEMON_BIN', 'build/marrowd'),
  marrowBin: resolveBinary('MARROW_BIN', 'build/marrow'),
});

try {
  const tenants = ['east', 'west', 'north', 'south'];
  await marrow.createProfiles(tenants.length);
  const results = await Promise.all(
    tenants.map((t, idx) => runLeasedAgent(marrow, baseUrl, t, idx === 0)),
  );

  const profiles = results.map(r => r.profile);
  assert.equal(new Set(profiles).size, tenants.length, 'each agent must hold a distinct leased profile');
  for (const r of results) {
    for (const other of tenants) {
      if (other !== r.tenant) assert.ok(!r.md.includes(`tenant_sid=${other}`), 'cross-tenant leak detected');
    }
  }

  const active = await marrow.listLeases({ pool: 'openai-js-workers' });
  assert.equal((active.leases || []).length, 0, 'all leases must be released');
  assert.equal(marrow.socketConnectCount, 1, 'all concurrent calls must share 1 multiplexed socket');

  console.log(
    `ok   [openai-agents/js] 4 lease-isolated OpenAI agents verified over ` +
    `${marrow.socketConnectCount} socket (profiles=${profiles.join(',')}, fencing=-32018 ok, 0 leaks)`
  );
} finally {
  await marrow.close();
  server.close();
}
