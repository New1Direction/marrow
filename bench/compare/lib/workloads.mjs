import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchEngine, spawnTracked, killTree } from './engines.mjs';
import { McpClient } from './mcp.mjs';
import { sampleMemory, sampleCpu, diffCpu, pct, round2, round3, sha256 } from './metrics.mjs';

async function waitUntil(agent, expr, pred, timeoutMs = 10000) {
  const deadline = performance.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      last = await agent.evaluate(expr);
      if (pred(last)) return last;
    } catch (e) {
      last = `ERR: ${e.message}`;
    }
    if (performance.now() > deadline) {
      throw new Error(`Readiness timeout (${timeoutMs}ms), last=${JSON.stringify(last)}`);
    }
    await sleep(8);
  }
}

export async function runScenario(agent, task, baseUrl, key) {
  const query = `?case=${key}`;
  if (task === 'read') {
    await agent.goto(`${baseUrl}/read.html${query}`);
    const got = await agent.evaluate(
      "[location.search, document.title, document.querySelectorAll('li').length, document.querySelectorAll('li')[0].textContent, document.querySelectorAll('li')[2].textContent]"
    );
    assert.deepEqual(got, [query, 'Trail notes', 3, 'Aspen', 'Cedar']);
    return got;
  }

  if (task === 'cart') {
    await agent.goto(`${baseUrl}/cart.html${query}`);
    await agent.type('#note', `rush-${key}`);
    await agent.click('#add');
    await agent.click('#order');
    const got = await agent.evaluate(
      "[location.search, document.title, document.getElementById('status').textContent]"
    );
    assert.deepEqual(got, [query, 'Receipt', `Receipt: 1 books, $12 [rush-${key}]`]);
    return got;
  }

  if (task === 'state') {
    await agent.goto(`${baseUrl}/state.html?set=${key}`);
    await agent.click('#save');
    await agent.goto(`${baseUrl}/state.html?reload=${key}`);
    const got = await agent.evaluate(
      "[location.search, document.getElementById('cookie-echo').textContent, document.getElementById('value').textContent]"
    );
    assert.equal(got[0], `?reload=${key}`);
    assert.ok(got[1].includes(`sess=${key}`), `missing cookie sess=${key} in ${JSON.stringify(got[1])}`);
    assert.equal(got[2], `?set=${key}`);
    return got;
  }

  if (task === 'react') {
    await agent.goto(`${baseUrl}/react.html${query}`);
    await waitUntil(agent, "document.querySelectorAll('li').length", n => n === 100, 15000);
    await agent.click('#add');
    const expr = "[location.search, document.querySelectorAll('li')[99].textContent, document.getElementById('count').textContent]";
    const got = await waitUntil(agent, expr, v => Array.isArray(v) && v[2] === '1', 10000);
    assert.deepEqual(got, [query, 'Item 99', '1']);
    return got;
  }

  if (task === 'esm') {
    await agent.goto(`${baseUrl}/module.html${query}`);
    const got = await waitUntil(
      agent,
      "document.getElementById('output').textContent",
      v => v === 'esm:42+dyn-ok',
      8000
    );
    assert.equal(got, 'esm:42+dyn-ok');
    return got;
  }

  if (task === 'box') {
    await agent.goto(`${baseUrl}/box.html${query}`);
    const got = await agent.evaluate(
      "(() => { const el = document.getElementById('box'); const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); const ws = getComputedStyle(document.getElementById('wrap')); return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top), padL: cs.paddingLeft, boxSizing: cs.boxSizing, wrapDisplay: ws.display }; })()"
    );
    assert.deepEqual(got, {
      w: 144,
      h: 32,
      x: 10,
      y: 10,
      padL: '8px',
      boxSizing: 'border-box',
      wrapDisplay: 'flex'
    });
    return got;
  }

  if (task === 'webapi') {
    await agent.goto(`${baseUrl}/webapi.html${query}`);
    const got = await waitUntil(agent, 'window.__webapi || null', v => v !== null, 10000);
    const failed = Object.entries(got).filter(([, v]) => !v.ok);
    if (failed.length > 0) {
      throw new Error(`WebAPI sub-checks failed: ${JSON.stringify(failed)}`);
    }
    return got;
  }

  if (task === 'wasm') {
    await agent.goto(`${baseUrl}/wasm.html${query}`);
    const got = await waitUntil(agent, 'window.__wasm || null', v => v !== null, 10000);
    if (!got.ok || got.fib20 !== 6765 || got.sum !== 155 || got.mem0 !== 155) {
      throw new Error(`Wasm check failed: ${JSON.stringify(got)}`);
    }
    return got;
  }

  throw new Error(`Unknown scenario task: ${task}`);
}

/**
 * Executes a concurrent timed wave batch across all provided agents,
 * measuring wall elapsed, per-task p50/p95/p99, live PSS/RSS/procs, and kernel CPU ms/task.
 */
export async function runTimedBatch(handle, task, baseUrl, roundIdx, waves) {
  // 1-wave warmup (unmeasured)
  const warmErrors = [];
  await Promise.all(handle.agents.map(async (a, i) => {
    try {
      await runScenario(a, task, baseUrl, `warm-${roundIdx}-${i}`);
    } catch (e) {
      warmErrors.push(e.message);
    }
  }));

  const cpuBefore = sampleCpu(handle.rootPids);
  const tStart = performance.now();
  const perAgent = await Promise.all(handle.agents.map(async (a, i) => {
    const rows = [];
    for (let w = 0; w < waves; w++) {
      const t0 = performance.now();
      let error = null;
      try {
        await runScenario(a, task, baseUrl, `r${roundIdx}-c${i}-w${w}`);
      } catch (e) {
        error = String(e.message || e).slice(0, 300);
      }
      rows.push({ client: i, wave: w, ms: performance.now() - t0, error });
    }
    return rows;
  }));
  const elapsedMs = performance.now() - tStart;
  const cpuAfter = sampleCpu(handle.rootPids);
  const mem = sampleMemory(handle.rootPids);

  const samples = perAgent.flat();
  const valid = samples.filter(s => !s.error);
  const latencies = valid.map(s => s.ms);
  const cpu = diffCpu(cpuBefore, cpuAfter);
  const firstErr = samples.find(s => s.error)?.error || warmErrors[0] || null;

  return {
    task,
    concurrency: handle.agents.length,
    waves,
    attempted: samples.length,
    verified: valid.length,
    elapsed_ms: round2(elapsedMs),
    verified_per_s: round2((valid.length * 1000) / Math.max(0.001, elapsedMs)),
    p50_ms: latencies.length ? round2(pct(latencies, 0.5)) : null,
    p95_ms: latencies.length ? round2(pct(latencies, 0.95)) : null,
    p99_ms: latencies.length ? round2(pct(latencies, 0.99)) : null,
    min_ms: latencies.length ? round2(Math.min(...latencies)) : null,
    max_ms: latencies.length ? round2(Math.max(...latencies)) : null,
    memory: mem,
    cpu: {
      ...cpu,
      ms_per_task: valid.length ? round3(cpu.total_ms / valid.length) : null
    },
    error: firstErr
  };
}

/**
 * Runs all 8 web capability probes on each engine (exact pass/fail, sub-API detail, zero fudging).
 */
export async function runCompatibilityMatrix(engines, bins, baseUrl) {
  const probeTasks = ['read', 'cart', 'state', 'react', 'esm', 'box', 'webapi', 'wasm'];
  const matrix = {};

  for (const engine of engines) {
    const handle = await launchEngine(engine, 1, bins);
    const agent = handle.agents[0];
    const results = {};
    try {
      for (const task of probeTasks) {
        const t0 = performance.now();
        try {
          const detail = await runScenario(agent, task, baseUrl, `probe-${task}`);
          results[task] = {
            pass: true,
            ms: round2(performance.now() - t0),
            detail: task === 'webapi' ? detail : undefined
          };
        } catch (e) {
          let subChecks;
          if (task === 'webapi') {
            try { subChecks = await agent.evaluate('window.__webapi || null'); } catch {}
          }
          results[task] = {
            pass: false,
            ms: round2(performance.now() - t0),
            error: String(e.message || e).slice(0, 400),
            detail: subChecks
          };
        }
      }
    } finally {
      await handle.stop();
    }
    matrix[engine] = {
      version: handle.version,
      passed: Object.values(results).filter(r => r.pass).length,
      total: probeTasks.length,
      probes: results
    };
  }
  return matrix;
}

/**
 * Workload 9: Multi-step Agent Token Efficiency on /agent-app.html.
 * Compares exact observation payload bytes & estimated tokens (ceil(bytes / 4))
 * across 5 identical verified steps for Marrow modes vs Lightpanda CDP vs Chromium CDP.
 */
export async function runTokenEfficiency(bins, baseUrl, engines = null) {
  const appUrl = `${baseUrl}/agent-app.html`;
  const expectedFinal = ['Order Confirmed', '1', 'Order confirmed: 1 item ($89)'];
  const modes = {};

  const recordSteps = (name, version, steps, verifiedFinal) => {
    const totalBytes = steps.reduce((a, s) => a + s.bytes, 0);
    const totalTokens = Math.ceil(totalBytes / 4);
    modes[name] = {
      version,
      verified: JSON.stringify(verifiedFinal) === JSON.stringify(expectedFinal),
      final_state: verifiedFinal,
      total_bytes: totalBytes,
      total_tokens_est: totalTokens,
      steps: steps.map(s => ({
        step: s.step,
        action: s.action,
        bytes: s.bytes,
        tokens_est: Math.ceil(s.bytes / 4)
      }))
    };
    assert.deepEqual(verifiedFinal, expectedFinal, `Token workflow verification failed for ${name}`);
  };

  // 1. Marrow MCP modes: full, interactive (-i), diff (--diff), interactive+diff (-i --diff), compact (--no-snapshot)
  const marrowModes = [
    { name: 'marrow-full', openOpts: {}, actOpts: {} },
    { name: 'marrow-interactive', openOpts: { interactive: true }, actOpts: { interactive: true } },
    { name: 'marrow-diff', openOpts: {}, actOpts: { diff: true } },
    { name: 'marrow-interactive-diff', openOpts: { interactive: true }, actOpts: { interactive: true, diff: true } },
    { name: 'marrow-no-snapshot', openOpts: { interactive: true }, actOpts: { snapshot: false } }
  ];

  {
    const handle = await launchEngine('marrow-mcp', marrowModes.length, bins);
    try {
      for (let idx = 0; idx < marrowModes.length; idx++) {
        const m = marrowModes[idx];
        const client = handle.agents[idx].client;
        const p = client.profile;
        const s1 = await client.toolWithBytes('open', { profile: p, url: appUrl, ...m.openOpts });
        const s2 = await client.toolWithBytes('act', { profile: p, action: 'type', ref: '#search', value: 'trail', ...m.actOpts });
        const s3 = await client.toolWithBytes('act', { profile: p, action: 'select', ref: '#category', value: 'gear', ...m.actOpts });
        const s4 = await client.toolWithBytes('act', { profile: p, action: 'click', ref: '#add-trail-pack', ...m.actOpts });
        const s5 = await client.toolWithBytes('act', { profile: p, action: 'click', ref: '#checkout-btn', ...m.actOpts });
        const finalState = await client.evaluate(
          "[document.title, document.getElementById('cart-count').textContent, document.getElementById('receipt').textContent]"
        );
        recordSteps(m.name, handle.version, [
          { step: 1, action: 'open /agent-app.html', bytes: s1.bytes },
          { step: 2, action: 'type #search "trail"', bytes: s2.bytes },
          { step: 3, action: 'select #category "gear"', bytes: s3.bytes },
          { step: 4, action: 'click #add-trail-pack', bytes: s4.bytes },
          { step: 5, action: 'click #checkout-btn', bytes: s5.bytes }
        ], finalState);
      }
    } finally {
      await handle.stop();
    }
  }

  // 2. Lightpanda & Chromium CDP DOM (getOuterHTML) and Accessibility (getFullAXTree)
  for (const eng of ['lightpanda', 'chromium']) {
    if (!bins[eng]) continue;
    if (Array.isArray(engines) && !engines.includes(eng)) continue;
    for (const obsMode of ['dom', 'ax']) {
      const handle = await launchEngine(eng, 1, bins);
      try {
        const a = handle.agents[0];
        const observeBytes = async () => {
          if (obsMode === 'dom') {
            const doc = await a.cdp.send('DOM.getDocument', { depth: -1 }, a.sessionId);
            const html = await a.cdp.send('DOM.getOuterHTML', { nodeId: doc.root.nodeId }, a.sessionId);
            return Buffer.byteLength(html.outerHTML, 'utf8');
          }
          const ax = await a.cdp.send('Accessibility.getFullAXTree', {}, a.sessionId);
          return Buffer.byteLength(JSON.stringify(ax), 'utf8');
        };

        await a.goto(appUrl);
        const b1 = await observeBytes();
        await a.type('#search', 'trail');
        const b2 = await observeBytes();
        await a.select('#category', 'gear');
        const b3 = await observeBytes();
        await a.click('#add-trail-pack');
        const b4 = await observeBytes();
        await a.click('#checkout-btn');
        const b5 = await observeBytes();
        const finalState = await a.evaluate(
          "[document.title, document.getElementById('cart-count').textContent, document.getElementById('receipt').textContent]"
        );
        recordSteps(`${eng}-${obsMode}`, handle.version, [
          { step: 1, action: 'open /agent-app.html', bytes: b1 },
          { step: 2, action: 'type #search "trail"', bytes: b2 },
          { step: 3, action: 'select #category "gear"', bytes: b3 },
          { step: 4, action: 'click #add-trail-pack', bytes: b4 },
          { step: 5, action: 'click #checkout-btn', bytes: b5 }
        ], finalState);
      } finally {
        await handle.stop();
      }
    }
  }

  return {
    fixture: '/agent-app.html (20-product catalog + search + category filter + cart + checkout)',
    token_formula: 'ceil(utf8_bytes / 4)',
    modes
  };
}

function runMarrowCmd(bin, args, env, input = null, timeoutMs = 20000) {
  return new Promise((resolveCmd, rejectCmd) => {
    const t0 = performance.now();
    const p = spawn(bin, args, { env, stdio: [input !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch {}
      rejectCmd(new Error(`marrow cmd timeout (${timeoutMs}ms): ${args.join(' ')}`));
    }, timeoutMs);
    p.stdout.on('data', d => { stdout += d.toString('utf8'); });
    p.stderr.on('data', d => { stderr += d.toString('utf8'); });
    p.on('error', e => { clearTimeout(timer); rejectCmd(e); });
    p.on('close', code => {
      clearTimeout(timer);
      const ms = round2(performance.now() - t0);
      let json = null;
      try { json = JSON.parse(stdout.trim()); } catch {}
      resolveCmd({ code, ms, stdout, stderr, out: stdout.trim(), err: stderr.trim(), json });
    });
    if (input !== null) {
      p.stdin.on('error', () => {});
      p.stdin.end(input);
    }
  });
}

/**
 * Workload 10: Marrow Native Capabilities — Streaming JSONL Batch & Live State Checkpointing/Speculative Forking.
 * Auto-detects support from the built `marrow` binary so pre-merge Phase A runs cleanly
 * and post-merge Phase B records full reproducible verified measurements.
 */
export async function runMarrowNative(bins, meta, baseUrl, server, smoke = false) {
  const out = {
    batch: { supported: false },
    checkpoint: { supported: false }
  };

  // --- 10a. Streaming JSONL Batch ---
  if (!meta.marrow.has_batch) {
    out.batch = {
      supported: false,
      reason: 'marrow batch subcommand not present in this build (pre-merge Phase A)'
    };
  } else {
    const workDir = mkdtempSync(`${tmpdir()}/marrow-cmp-batch-`);
    const env = {
      PATH: process.env.PATH,
      HOME: workDir,
      LANG: 'C.UTF-8',
      TZ: 'UTC',
      MARROW_MASTER_KEY: randomBytes(32).toString('hex')
    };
    const sock = `${workDir}/m.sock`;
    const vault = `${workDir}/vault.db`;
    const daemon = spawnTracked(bins.marrowd, ['--socket', sock, '--vault', vault], env);
    try {
      for (let i = 0; i < 400 && !existsSync(sock) && daemon.exitCode === null; i++) await sleep(10);
      if (!existsSync(sock)) throw new Error(`marrowd failed for batch: ${daemon.err}`);

      const profiles = 16;
      const totalCmds = smoke ? 64 : 256;
      const createRes = await runMarrowCmd(bins.marrow, ['--socket', sock, 'profile', 'create', '--count', String(profiles)], env);
      if (createRes.code !== 0) throw new Error(`profile create failed: ${createRes.err}`);

      const lines = [];
      for (let i = 0; i < totalCmds; i++) {
        const p = `p${(i % profiles) + 1}`;
        lines.push(JSON.stringify({
          id: i + 1,
          method: 'open',
          params: { profile: p, url: `${baseUrl}/read.html?batch=${i}`, snapshot: false }
        }));
      }
      const input = lines.join('\n') + '\n';

      const cpuBefore = sampleCpu([daemon.pid]);
      const batchRes = await runMarrowCmd(bins.marrow, ['--socket', sock, 'batch', '--max-inflight', '32'], env, input, 30000);
      const elapsedMs = batchRes.ms;
      const cpuAfter = sampleCpu([daemon.pid]);
      const mem = sampleMemory([daemon.pid]);

      const rows = batchRes.out.split('\n').filter(Boolean).map(l => JSON.parse(l));
      const okRows = rows.filter(r => r.ok === true);
      const lats = okRows.map(r => r.elapsed_ms).filter(n => typeof n === 'number');
      const cpu = diffCpu(cpuBefore, cpuAfter);

      // Record & offline replay determinism check (16 ordered commands on fresh profiles & fresh replay daemons)
      const tape = `${workDir}/tape.jsonl`;
      const replayInput = Array.from({ length: 16 }, (_, i) => JSON.stringify({
        id: i + 1,
        method: 'open',
        params: { profile: `p${i + 1}`, url: `${baseUrl}/read.html?replay=${i}`, snapshot: false }
      })).join('\n') + '\n';

      const runFreshBatch = async (tag, extraArgs) => {
        const subSock = `${workDir}/${tag}.sock`;
        const subVault = `${workDir}/${tag}.db`;
        const subDaemon = spawnTracked(bins.marrowd, ['--socket', subSock, '--vault', subVault], env);
        try {
          for (let i = 0; i < 400 && !existsSync(subSock) && subDaemon.exitCode === null; i++) await sleep(10);
          if (!existsSync(subSock)) throw new Error(`marrowd failed for ${tag}: ${subDaemon.err}`);
          await runMarrowCmd(bins.marrow, ['--socket', subSock, 'profile', 'create', '--count', '16'], env);
          return await runMarrowCmd(bins.marrow, ['--socket', subSock, 'batch', '--ordered', ...extraArgs], env, replayInput);
        } finally {
          await killTree([subDaemon]);
        }
      };

      const rec = await runFreshBatch('rec', ['--record', tape, '--replay-seed', '424242']);
      const rep1 = await runFreshBatch('rep1', ['--replay', tape]);
      const rep2 = await runFreshBatch('rep2', ['--replay', tape]);

      const stripTransient = s => s.trim().split('\n').filter(Boolean).map(l => {
        const o = JSON.parse(l);
        delete o.elapsed_ms;
        return JSON.stringify(o);
      }).join('\n');
      const stripPersistence = s => s.trim().split('\n').filter(Boolean).map(l => {
        const o = JSON.parse(l);
        delete o.elapsed_ms;
        if (o.result?.effects?.persistence) delete o.result.effects.persistence;
        return JSON.stringify(o);
      }).join('\n');
      const replayCheck = {
        record_exit: rec.code,
        replay1_exit: rep1.code,
        replay2_exit: rep2.code,
        record_ok: rec.out.split('\n').filter(Boolean).every(l => JSON.parse(l).ok === true),
        replay_ok: rep1.out.split('\n').filter(Boolean).every(l => JSON.parse(l).ok === true),
        replay_vault_isolated: rep1.out.split('\n').filter(Boolean).every(l => JSON.parse(l).result?.effects?.persistence?.persisted === false),
        byte_identical_replay:
          rec.code === 0 &&
          rep1.code === 0 &&
          rep2.code === 0 &&
          rec.out.length > 0 &&
          stripTransient(rep1.stdout) === stripTransient(rep2.stdout) &&
          stripPersistence(rec.stdout) === stripPersistence(rep1.stdout)
      };

      out.batch = {
        supported: true,
        exit_code: batchRes.code,
        commands: totalCmds,
        verified: okRows.length,
        max_inflight: 32,
        elapsed_ms: elapsedMs,
        ops_per_s: round2((okRows.length * 1000) / Math.max(0.001, elapsedMs)),
        p50_ms: lats.length ? round2(pct(lats, 0.5)) : null,
        p95_ms: lats.length ? round2(pct(lats, 0.95)) : null,
        p99_ms: lats.length ? round2(pct(lats, 0.99)) : null,
        memory: mem,
        cpu: { ...cpu, ms_per_op: okRows.length ? round3(cpu.total_ms / okRows.length) : null },
        replay: replayCheck,
        stderr: batchRes.err ? batchRes.err.slice(0, 300) : undefined
      };
    } finally {
      await killTree([daemon]);
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  // --- 10b. Live State Checkpointing & Speculative Forking ---
  if (!meta.marrow.has_checkpoint) {
    out.checkpoint = {
      supported: false,
      reason: 'marrow checkpoint subcommand not present in this build (pre-merge Phase A)'
    };
  } else {
    const workDir = mkdtempSync(`${tmpdir()}/marrow-cmp-ckpt-`);
    const env = {
      PATH: process.env.PATH,
      HOME: workDir,
      LANG: 'C.UTF-8',
      TZ: 'UTC',
      MARROW_MASTER_KEY: randomBytes(32).toString('hex')
    };
    const sock = `${workDir}/m.sock`;
    const vault = `${workDir}/vault.db`;
    const daemon = spawnTracked(bins.marrowd, ['--socket', sock, '--vault', vault], env);
    const cli = (...args) => runMarrowCmd(bins.marrow, ['--socket', sock, ...args], env);
    try {
      for (let i = 0; i < 400 && !existsSync(sock) && daemon.exitCode === null; i++) await sleep(10);
      if (!existsSync(sock)) throw new Error(`marrowd failed for checkpoint: ${daemon.err}`);

      server.resetMutateCount();
      await cli('profile', 'create', '--count', '1');
      await cli('open', 'p1', `${baseUrl}/checkpoint.html`, '--no-snapshot');
      await cli('act', 'p1', 'click', '#inc', '--no-snapshot');

      const memBefore = sampleMemory([daemon.pid]);
      const ck = await cli('checkpoint', 'create', 'p1', '--label', 'step1');
      if (ck.code !== 0 || !ck.json?.checkpoint_id) {
        throw new Error(`checkpoint create failed: ${ck.err || ck.out}`);
      }
      const ckId = ck.json.checkpoint_id;

      // Mutate live page past checkpoint
      await cli('act', 'p1', 'click', '#inc', '--no-snapshot');
      await cli('act', 'p1', 'click', '#inc', '--no-snapshot');
      const mutated = (await cli('act', 'p1', 'eval', "[window.__heapCount, document.getElementById('counter').textContent, localStorage.getItem('ck_step')]")).json?.value;

      // Restore checkpoint and verify exact rollback
      const rest = await cli('checkpoint', 'restore', 'p1', ckId);
      const restored = (await cli('act', 'p1', 'eval', "[window.__heapCount, document.getElementById('counter').textContent, localStorage.getItem('ck_step')]")).json?.value;
      const restoreOk = rest.code === 0 && JSON.stringify(restored) === JSON.stringify([1, '1', 'step-1']);

      // Fork 4 speculative branches, explore truly in parallel, trigger POST /mutate inside each, verify 0 server mutations!
      const forkTargets = ['spec1', 'spec2', 'spec3', 'spec4'];
      const tFork0 = performance.now();
      const forks = await Promise.all(
        forkTargets.map(t => cli('checkpoint', 'fork', 'p1', ckId, '--into', t, '--speculative'))
      );
      const forkTotalMs = round2(performance.now() - tFork0);

      const tExplore0 = performance.now();
      await Promise.all(forkTargets.map(async (tgt, i) => {
        for (let k = 0; k <= i; k++) await cli('act', tgt, 'click', '#inc', '--no-snapshot');
        // Attempt mutating POST — must be blocked by readonly speculative firewall
        await cli('act', tgt, 'click', '#post-mut', '--no-snapshot');
      }));
      const exploreMs = round2(performance.now() - tExplore0);
      const memWithForks = sampleMemory([daemon.pid]);
      const serverMutatesDuringSpec = server.getMutateCount();

      // Verify parent untouched
      const parentVal = (await cli('act', 'p1', 'eval', 'window.__heapCount')).json?.value;

      // Clean up speculative branches & checkpoint
      for (const tgt of forkTargets) await cli('checkpoint', 'discard', tgt);
      await cli('checkpoint', 'delete', ckId);
      const memAfterCleanup = sampleMemory([daemon.pid]);

      out.checkpoint = {
        supported: true,
        create_ms: ck.ms,
        checkpoint_bytes: ck.json.bytes ?? null,
        mutated_before_restore: mutated,
        restored_state: restored,
        restore_ms: rest.ms,
        restore_verified: restoreOk,
        speculative_forks: forkTargets.length,
        forks_ok: forks.every(f => f.code === 0),
        fork_4_total_ms: forkTotalMs,
        explore_4_branches_ms: exploreMs,
        parent_untouched: parentVal === 1,
        server_mutations_blocked: serverMutatesDuringSpec === 0,
        server_mutations_observed: serverMutatesDuringSpec,
        mem_before_pss_mib: memBefore.pss_mib,
        mem_with_4_forks_pss_mib: memWithForks.pss_mib,
        mem_after_cleanup_pss_mib: memAfterCleanup.pss_mib
      };
    } catch (e) {
      out.checkpoint = {
        supported: true,
        error: String(e.message || e)
      };
    } finally {
      await killTree([daemon]);
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  return out;
}
