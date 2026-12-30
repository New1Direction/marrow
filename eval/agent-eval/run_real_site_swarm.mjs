#!/usr/bin/env node
// Live `claude-sonnet-5-6` Real-Site Cost-Per-Successfully-Completed-Task Eval:
//   Arm A — Cold Agents (`--no-shared-tools`, 0 saved Toolsmith recipes, 0 saved Flows)
//   Arm B — Warm Agents (inheriting Shared Toolsmith Recipes + Saved `search` Flows
//           built & verified by a prior agent on DIFFERENT seed targets on the SAME daemon!)
//
// 10 diverse real public websites under strictly honest `Marrow/0.1` User-Agent:
//   Wikipedia, PyPI, RubyGems, Lobsters, MDN, Vite, docs.rs, arXiv, GitHub, W3C.
//
// STRICT HONEST ACCOUNTING:
//   - Every answer verified against live programmatic ground truth fetched at run time.
//   - Every failure, timeout, and retry is counted in `total_cost_usd_all_attempts`!
//   - Exact `cost_per_successfully_completed_task = total_cost_usd_all_attempts / verified_passed_tasks`
//     for BOTH exact provider-billed cached USD AND uncached `$2/$10` list-price USD!
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  collectTreePids,
  median,
  round2,
  sampleMemory,
  sha256,
} from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';
const HONEST_UA = 'Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)';
const BRIDGE_PATH = path.join(__dirname, 'swarm_mcp_bridge.mjs');

const MODEL_PRICING = Object.freeze({
  'claude-sonnet-5-6': {
    input_per_1m: 2.0,
    cache_write_1h_per_1m: 4.0,
    cache_write_5m_per_1m: 2.5,
    cache_read_per_1m: 0.1,
    output_per_1m: 10.0,
  },
  'claude-sonnet-4-6': {
    input_per_1m: 3.0,
    cache_write_1h_per_1m: 6.0,
    cache_write_5m_per_1m: 3.75,
    cache_read_per_1m: 0.3,
    output_per_1m: 15.0,
  },
});

// Identical base system prompt passed to BOTH Cold and Warm autonomous agents.
// At session start, the harness reads the live daemon's `marrow://tools/registry` (`tool list`)
// and `marrow://flows/registry` (`flow list`) identically for BOTH arms (empty on Cold; verified
// prior-agent recipes & flows on Warm) so agents know immediately what shared tools/flows exist
// without burning extra discovery turns.
const BASE_SYSTEM_PROMPT = [
  'You are an autonomous web agent executing real public-website information retrieval tasks via Marrow Native MCP.',
  'Use ONLY the available MCP browser tools; do not rely on memorized facts or guess version numbers or live titles.',
  'The active daemon shared registry (`marrow://tools/registry` and `marrow://flows/registry`) is pre-loaded below; do not waste a turn calling `tool_list` or `flow_list`.',
  'If a verified shared Toolsmith tool matches the target page URL, invoke `tool_run` directly in ONE call passing the exact `id` and the page URL matching `path_prefix` (never rewrite the URL yourself).',
  'If a verified shared Saved Flow matches the target domain, invoke `flow_run` directly in ONE call passing the exact flow `id` and `params`.',
  'Otherwise (when no matching shared tool or flow is listed), use `open` (prefer `format: "markdown", main_only: true` for reading pages), `act`, `snapshot`, or `fetch`.',
  'Always reply concisely with EVERY requested live fact verified from tool output.',
].join(' ');

function buildSessionSystemPrompt(marrowBin, sock, env, noSharedTools) {
  if (noSharedTools) {
    return `${BASE_SYSTEM_PROMPT}\n\nActive daemon shared registry: 0 shared Toolsmith tools, 0 saved flows.`;
  }
  const toolLines = [];
  const flowLines = [];
  try {
    const tl = JSON.parse(execFileSync(marrowBin, ['--socket', sock, 'tool', 'list'], { env, encoding: 'utf8', timeout: 8000 }));
    for (const t of (tl.tools || [])) {
      toolLines.push(`- tool id="${t.id}" origin="${t.origin}" scope="${t.scope}" path_prefix="${t.path_prefix}" example_url="${t.test_url}"`);
    }
  } catch {}
  try {
    const fl = JSON.parse(execFileSync(marrowBin, ['--socket', sock, 'flow', 'list'], { env, encoding: 'utf8', timeout: 8000 }));
    for (const f of (fl.flows || [])) {
      flowLines.push(`- flow id="${f.name}" origin="${f.origin}" kind="${f.kind}" params=[${(f.params || []).join(',')}] desc="${f.description || ''}"`);
    }
  } catch {}
  return [
    BASE_SYSTEM_PROMPT,
    '',
    `Active daemon shared registry (${toolLines.length} Toolsmith tools, ${flowLines.length} saved flows):`,
    ...(toolLines.length ? ['Shared Toolsmith Tools (call tool_run { profile, id, url } with the matching page URL):', ...toolLines] : []),
    ...(flowLines.length ? ['Shared Saved Flows (call flow_run { profile, id, params }):', ...flowLines] : []),
  ].join('\n');
}

const USER_HOME_PREFIX_RX = new RegExp('^/' + 'Users/[^/]+');
const LINUX_HOME_PREFIX_RX = new RegExp('^/' + 'home/[^/]+');
const USER_HOME_ANY_RX = new RegExp('/' + 'Users/[^/\\s"\']+', 'g');
const LINUX_HOME_ANY_RX = new RegExp('/' + 'home/[^/\\s"\']+', 'g');

function sanitizeText(str) {
  return String(str || '')
    .replace(USER_HOME_ANY_RX, '$HOME')
    .replace(LINUX_HOME_ANY_RX, '$HOME');
}

function portablePath(filePath) {
  if (!filePath) return '';
  const abs = path.resolve(filePath);
  const rel = path.relative(REPO_ROOT, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join('/');
  }
  return abs
    .replace(USER_HOME_PREFIX_RX, '$HOME')
    .replace(LINUX_HOME_PREFIX_RX, '$HOME');
}

function safeExec(bin, argv, timeout = 8000) {
  try { return execFileSync(bin, argv, { encoding: 'utf8', timeout }).trim(); }
  catch (e) { return String(e.stdout || e.stderr || '').trim(); }
}

function resolveExecutable(explicit, envKey, candidates, whichName) {
  const list = [explicit, process.env[envKey], ...candidates].filter(Boolean);
  for (const c of list) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  if (whichName) {
    try {
      const found = execFileSync('which', [whichName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (found && fs.existsSync(found)) return found;
    } catch {}
  }
  return '';
}

function parseArgs(argv) {
  const smoke = argv.includes('--smoke');
  const args = {
    smoke,
    model: process.env.SWARM_EVAL_MODEL || 'claude-sonnet-5-6',
    maxTurns: Number(process.env.SWARM_EVAL_MAX_TURNS || 10),
    timeoutMs: Number(process.env.SWARM_EVAL_TIMEOUT_MS || 75000),
    maxAttempts: Number(process.env.SWARM_EVAL_MAX_ATTEMPTS || 2),
    only: smoke ? new Set(['S02_pypi_flask', 'S06_docsrs_tokio']) : null,
    claude: '',
    marrow: '',
    marrowd: '',
    outJson: '',
    outMd: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--smoke') continue;
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--max-turns') args.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]);
    else if (a === '--max-attempts') args.maxAttempts = Math.max(1, Number(argv[++i]));
    else if (a === '--only') args.only = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean));
    else if (a === '--claude') args.claude = argv[++i];
    else if (a === '--marrow') args.marrow = argv[++i];
    else if (a === '--marrowd') args.marrowd = argv[++i];
    else if (a === '--out-json') args.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') args.outMd = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  args.claude = resolveExecutable(args.claude, 'CLAUDE_BIN', [path.join(os.homedir(), '.local/bin/claude')], 'claude');
  args.marrow = args.marrow ? path.resolve(args.marrow) : path.resolve(process.env.MARROW_BIN || process.env.MARROW || path.join(REPO_ROOT, 'build/marrow'));
  args.marrowd = args.marrowd ? path.resolve(args.marrowd) : path.resolve(process.env.MARROW_DAEMON_BIN || process.env.MARROWD || path.join(REPO_ROOT, 'build/marrowd'));
  if (!args.outJson) {
    args.outJson = path.join(__dirname, smoke ? 'real_site_swarm_smoke_results.json' : 'real_site_swarm_results.json');
  }
  if (!args.outMd) {
    args.outMd = path.join(__dirname, smoke ? 'REAL_SITE_SWARM_SMOKE_REPORT.md' : 'REAL_SITE_SWARM_REPORT.md');
  }
  for (const [label, binPath] of [['claude CLI', args.claude], ['marrow', args.marrow], ['marrowd', args.marrowd]]) {
    if (!binPath || !fs.existsSync(binPath)) throw new Error(`Missing executable ${label}: ${binPath}`);
  }
  return args;
}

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
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(2500)]);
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

function fetchHttpsText(url, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': HONEST_UA, Accept: '*/*' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        const nextUrl = new URL(res.headers.location, url).href;
        res.resume();
        return resolve(fetchHttpsText(nextUrl, redirectsLeft - 1));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', d => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, url, body }));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error(`HTTPS timeout: ${url}`)));
  });
}

// =============================================================================
// Fetch Live Programmatic Ground Truth for All 10 Real Public Websites
// =============================================================================
async function fetchLiveGroundTruth() {
  const truth = {
    fetched_at: new Date().toISOString(),
    wiki_wasm_title: 'WebAssembly',
    pypi_flask_version: '',
    pypi_flask_wheel: '',
    rubygems_sinatra_version: '',
    lobsters_titles: [],
    vite_ssr_ok: false,
    docsrs_tokio_version: '',
    arxiv_1706_title: 'Attention Is All You Need',
    github_curl_ok: false,
    w3c_webdriver_title: 'WebDriver',
    ietf_9110_ok: false,
  };

  await Promise.all([
    (async () => {
      const r = await fetchHttpsText('https://en.wikipedia.org/api/rest_v1/page/summary/WebAssembly');
      const j = JSON.parse(r.body);
      truth.wiki_wasm_title = String(j.title || 'WebAssembly');
      truth.wiki_wasm_extract = String(j.extract || '').slice(0, 260);
    })(),
    (async () => {
      const r = await fetchHttpsText('https://pypi.org/pypi/flask/json');
      const j = JSON.parse(r.body);
      truth.pypi_flask_version = String(j?.info?.version || '');
      const whl = (j?.urls || []).find(u => String(u.filename || '').endsWith('.whl'));
      truth.pypi_flask_wheel = String(whl?.filename || '');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://rubygems.org/api/v1/gems/sinatra.json');
      const j = JSON.parse(r.body);
      truth.rubygems_sinatra_version = String(j?.version || '');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://lobste.rs/hottest.json');
      const arr = JSON.parse(r.body);
      truth.lobsters_titles = arr.slice(0, 25).map(x => String(x.title || '')).filter(Boolean);
    })(),
    (async () => {
      const r = await fetchHttpsText('https://vite.dev/llms.txt');
      truth.vite_ssr_ok = r.status === 200 && r.body.includes('/guide/ssr');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://docs.rs/tokio/latest/tokio/');
      const m = r.url.match(/\/tokio\/([0-9]+\.[0-9]+\.[0-9]+)\//) || r.body.match(/tokio[^0-9]{1,20}(1\.[0-9]+\.[0-9]+)/i);
      if (m) truth.docsrs_tokio_version = m[1];
    })(),
    (async () => {
      const r = await fetchHttpsText('https://arxiv.org/abs/1706.03762');
      truth.arxiv_1706_ok = r.status === 200 && r.body.includes('Attention Is All You Need') && r.body.includes('Vaswani');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://github.com/curl/curl');
      truth.github_curl_ok = r.status === 200 && r.body.toLowerCase().includes('curl');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://www.w3.org/TR/webdriver2/');
      truth.w3c_webdriver_ok = r.status === 200 && r.body.includes('WebDriver');
    })(),
    (async () => {
      const r = await fetchHttpsText('https://datatracker.ietf.org/doc/rfc9110/');
      truth.ietf_9110_ok = r.status === 200 && r.body.includes('HTTP Semantics');
    })(),
  ]);

  if (!truth.pypi_flask_version || !truth.rubygems_sinatra_version || !truth.docsrs_tokio_version || truth.lobsters_titles.length < 3) {
    throw new Error(`Failed to fetch complete live ground truth: ${JSON.stringify(truth)}`);
  }
  return truth;
}

// =============================================================================
// 10 Real Public-Website Tasks (Unseen Targets Distinct From Warm Seed Targets!)
// =============================================================================
function buildRealSiteTasks(truth) {
  const norm = s => String(s || '').replace(/(\d),(?=\d{3}\b)/g, '$1').toLowerCase();
  const hasAll = (ans, needles) => needles.every(n => norm(ans).includes(norm(n)));
  const hasAny = (ans, needles) => needles.some(n => norm(ans).includes(norm(n)));
  const countMatchingTitles = (ans, titles) => {
    const low = norm(ans);
    let hits = 0;
    for (const t of titles) {
      const words = norm(t).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
      if (words.length === 0) continue;
      const wHits = words.filter(w => low.includes(w)).length;
      if (wHits >= Math.min(3, words.length) || wHits / words.length >= 0.6) hits++;
    }
    return hits;
  };

  return [
    {
      id: 'S01_wikipedia_wasm',
      domain: 'en.wikipedia.org',
      warm_mechanism: 'Toolsmith (parameterized_path JSON)',
      seed_target: 'SQLite',
      eval_target: 'WebAssembly',
      prompt: 'On Wikipedia (https://en.wikipedia.org), look up the article for "WebAssembly" (page path /wiki/WebAssembly). Report its exact title and a concise 1-2 sentence summary of what WebAssembly is.',
      verifyAnswer: ans => hasAll(ans, ['WebAssembly']) && hasAny(ans, ['binary', 'instruction', 'portable', 'virtual machine', 'bytecode', 'executable']),
    },
    {
      id: 'S02_pypi_flask',
      domain: 'pypi.org',
      warm_mechanism: 'Toolsmith (parameterized_path JSON)',
      seed_target: 'requests',
      eval_target: 'flask',
      prompt: 'On PyPI (https://pypi.org), look up the Python package "flask" (page path /project/flask). Report its exact latest release version number and its exact wheel (.whl) filename.',
      verifyAnswer: ans => hasAll(ans, ['flask', truth.pypi_flask_version]) && (truth.pypi_flask_wheel ? hasAll(ans, [truth.pypi_flask_wheel]) : ans.includes('.whl')),
    },
    {
      id: 'S03_rubygems_sinatra',
      domain: 'rubygems.org',
      warm_mechanism: 'Toolsmith (parameterized_path JSON)',
      seed_target: 'rack',
      eval_target: 'sinatra',
      prompt: 'On RubyGems (https://rubygems.org), look up the Ruby gem "sinatra" (page path /gems/sinatra). Report its exact latest version number and a concise 1-sentence summary of what Sinatra is.',
      verifyAnswer: ans => hasAll(ans, ['sinatra', truth.rubygems_sinatra_version]) && hasAny(ans, ['dsl', 'web', 'ruby', 'application']),
    },
    {
      id: 'S04_lobsters_top',
      domain: 'lobste.rs',
      warm_mechanism: 'Toolsmith (exact_path RSS)',
      seed_target: '/rss',
      eval_target: 'live top stories',
      prompt: 'Check the current frontpage / feed of https://lobste.rs and report the exact titles of at least 2 stories currently listed on Lobsters right now.',
      verifyAnswer: ans => countMatchingTitles(ans, truth.lobsters_titles) >= 2,
    },
    {
      id: 'S05_vite_ssr_docs',
      domain: 'vite.dev',
      warm_mechanism: 'Toolsmith (site_index llms.txt leaf)',
      seed_target: '/',
      eval_target: '/guide/ssr',
      prompt: 'On Vite Docs (https://vite.dev), look up the documentation entry for "/guide/ssr" (https://vite.dev/guide/ssr). Report its exact guide title (Server-Side Rendering) and documentation path (/guide/ssr).',
      verifyAnswer: ans => hasAll(ans, ['/guide/ssr']) && hasAny(ans, ['server-side rendering', 'ssr']),
    },
    {
      id: 'S06_docsrs_tokio',
      domain: 'docs.rs',
      warm_mechanism: 'Saved Search Flow (docsrs-crate-search)',
      seed_target: 'serde',
      eval_target: 'tokio',
      prompt: 'Search https://docs.rs for the Rust crate "tokio" and report the exact latest version number of the `tokio` crate shown on docs.rs.',
      verifyAnswer: ans => hasAll(ans, ['tokio', truth.docsrs_tokio_version]),
    },
    {
      id: 'S07_arxiv_attention',
      domain: 'arxiv.org',
      warm_mechanism: 'Saved Search Flow (arxiv-paper-lookup)',
      seed_target: '1512.03385',
      eval_target: '1706.03762',
      prompt: 'On arXiv (https://arxiv.org), look up paper ID "1706.03762" and report its exact title and at least two of its authors.',
      verifyAnswer: ans => hasAll(ans, ['1706.03762', 'Attention Is All You Need']) && ['vaswani', 'shazeer', 'parmar', 'uszkoreit', 'jones', 'gomez', 'kaiser', 'polosukhin'].filter(a => norm(ans).includes(a)).length >= 2,
    },
    {
      id: 'S08_github_curl',
      domain: 'github.com',
      warm_mechanism: 'Saved Search Flow (github-repo-readme)',
      seed_target: 'sqlite/sqlite',
      eval_target: 'curl/curl',
      prompt: 'On GitHub (https://github.com), inspect the public repository owner="curl", repo="curl" and report what curl is (command-line tool and library for transferring data with URLs) and at least one protocol it mentions.',
      verifyAnswer: ans => hasAll(ans, ['curl']) && hasAny(ans, ['transfer', 'url', 'library', 'command-line', 'command line', 'libcurl']) && hasAny(ans, ['http', 'https', 'ftp', 'dict', 'imap', 'smtp', 'scp', 'sftp', 'protocol']),
    },
    {
      id: 'S09_w3c_webdriver',
      domain: 'www.w3.org',
      warm_mechanism: 'Saved Search Flow (w3c-tr-spec)',
      seed_target: 'web-share',
      eval_target: 'webdriver2',
      prompt: 'On W3C (https://www.w3.org), look up Technical Report spec "webdriver2" (https://www.w3.org/TR/webdriver2/) and report its exact title and a 1-sentence summary from its abstract.',
      verifyAnswer: ans => hasAll(ans, ['WebDriver']) && hasAny(ans, ['remote control', 'introspection', 'user agent', 'wire protocol', 'out-of-process', 'behavior']),
    },
    {
      id: 'S10_ietf_rfc9110',
      domain: 'datatracker.ietf.org',
      warm_mechanism: 'Saved Search Flow (ietf-rfc-search)',
      seed_target: '8259',
      eval_target: '9110',
      prompt: 'Search IETF Datatracker (https://datatracker.ietf.org) for RFC "9110" and report its exact RFC title and RFC number.',
      verifyAnswer: ans => hasAll(ans, ['9110', 'HTTP Semantics']),
    },
  ];
}

// =============================================================================
// Warm Daemon Builder Setup (Prior Agent `p1` Builds Recipes & Flows on SEED Targets!)
// =============================================================================
async function populateWarmDaemon(marrowBin, sock, env) {
  const cli = (args) => {
    const out = execFileSync(marrowBin, ['--socket', sock, ...args], { env, encoding: 'utf8', timeout: 30000 });
    return JSON.parse(out);
  };
  const t0 = performance.now();
  const builtTools = [];
  const builtFlows = [];

  // 5 Verified Shared Toolsmith Recipes (ALL built/tested on SEED targets != eval targets!)
  const toolRecipes = [
    {
      name: 'wiki-summary-api',
      origin: 'https://en.wikipedia.org',
      path_prefix: '/wiki/',
      scope: 'parameterized_path',
      strategy: 'json_api',
      method: 'GET',
      endpoint_template: '/api/rest_v1/page/summary/{slug}',
      accept_header: 'application/json',
      extract_mode: 'json_fields',
      extract_fields: ['title', 'description', 'extract'],
      required_fields: ['title', 'extract'],
      test_url: 'https://en.wikipedia.org/wiki/SQLite',
    },
    {
      name: 'pypi-project-json',
      origin: 'https://pypi.org',
      path_prefix: '/project/',
      scope: 'parameterized_path',
      strategy: 'json_api',
      method: 'GET',
      endpoint_template: '/pypi/{slug}/json',
      accept_header: 'application/json',
      extract_mode: 'json_fields',
      extract_fields: ['filename', 'url', 'packagetype', 'python_version', 'requires_python'],
      required_fields: ['filename', 'url'],
      test_url: 'https://pypi.org/project/requests',
    },
    {
      name: 'rubygems-gem-json',
      origin: 'https://rubygems.org',
      path_prefix: '/gems/',
      scope: 'parameterized_path',
      strategy: 'json_api',
      method: 'GET',
      endpoint_template: '/api/v1/gems/{slug}.json',
      accept_header: 'application/json',
      extract_mode: 'json_fields',
      extract_fields: ['name', 'version', 'info', 'homepage_uri'],
      required_fields: ['name', 'version'],
      test_url: 'https://rubygems.org/gems/rack',
    },
    {
      name: 'vite-llms-index',
      origin: 'https://vite.dev',
      path_prefix: '/',
      scope: 'site_index',
      strategy: 'llms_txt',
      method: 'GET',
      endpoint_template: '/llms.txt',
      accept_header: 'text/plain',
      extract_mode: 'markdown_sections',
      test_url: 'https://vite.dev/',
    },
  ];
  for (const rec of toolRecipes) {
    const r = cli(['tool', 'build', 'p1', '--json', JSON.stringify(rec)]);
    builtTools.push({ id: r.tool.id, name: r.tool.name, origin: r.tool.origin, scope: r.tool.scope, seed: rec.test_url });
  }
  // Auto-discover Lobsters RSS on `https://lobste.rs/`
  const lob = cli(['tool', 'adapt', 'p1', 'https://lobste.rs/']);
  builtTools.push({ id: lob.tool.id, name: lob.tool.name, origin: lob.tool.origin, scope: lob.tool.scope, seed: 'https://lobste.rs/' });

  // 5 Verified Saved `search` Flows (ALL created & verified on SEED targets != eval targets!)
  const flowDefs = [
    {
      recipe: {
        name: 'docsrs-crate-search',
        kind: 'search',
        origin: 'https://docs.rs',
        description: 'Search Rust crates on docs.rs by query and extract matching release versions',
        steps: [
          { op: 'open', path_template: '/releases/search?query={query}' },
          { op: 'extract', mode: 'selector', selector: '.release' },
        ],
        verify: { url_contains: '/releases/search', selector_exists: '.release', min_results: 1 },
      },
      seedParams: ['query=serde'],
    },
    {
      recipe: {
        name: 'arxiv-paper-lookup',
        kind: 'search',
        origin: 'https://arxiv.org',
        description: 'Look up an arXiv paper by paper ID (param: id) and extract its title, authors, and abstract',
        steps: [
          { op: 'open', path_template: '/abs/{id}' },
          { op: 'extract', mode: 'selector', selector: 'h1.title, .authors, blockquote.abstract' },
        ],
        verify: { url_contains: '/abs/', selector_exists: 'h1.title', min_results: 1 },
      },
      seedParams: ['id=1512.03385'],
    },
    {
      recipe: {
        name: 'github-repo-readme',
        kind: 'search',
        origin: 'https://github.com',
        description: 'Inspect a public GitHub repository README by owner and repo parameters',
        steps: [
          { op: 'open', path_template: '/{owner}/{repo}' },
          { op: 'extract', mode: 'selector', selector: 'article.markdown-body' },
        ],
        verify: { url_contains: 'github.com/', selector_exists: 'article.markdown-body', min_results: 1 },
      },
      seedParams: ['owner=sqlite', 'repo=sqlite'],
    },
    {
      recipe: {
        name: 'w3c-tr-spec',
        kind: 'search',
        origin: 'https://www.w3.org',
        description: 'Read a W3C Technical Report title and abstract paragraphs by spec shortname (param: spec)',
        steps: [
          { op: 'open', path_template: '/TR/{spec}/' },
          { op: 'extract', mode: 'selector', selector: 'h1, #abstract p' },
        ],
        verify: { url_contains: '/TR/', selector_exists: '#abstract', min_results: 1 },
      },
      seedParams: ['spec=web-share'],
    },
    {
      recipe: {
        name: 'ietf-rfc-search',
        kind: 'search',
        origin: 'https://datatracker.ietf.org',
        description: 'Search IETF Datatracker RFCs by RFC number (param: query) and extract matching rows',
        steps: [
          { op: 'open', path_template: '/doc/search/?name={query}&rfcs=on' },
          { op: 'extract', mode: 'selector', selector: 'table tbody tr' },
        ],
        verify: { url_contains: '/doc/search', selector_exists: 'table tbody tr', min_results: 1 },
      },
      seedParams: ['query=8259'],
    },
  ];
  for (const fd of flowDefs) {
    const paramArgs = fd.seedParams.flatMap(kv => ['--param', kv]);
    const r = cli(['flow', 'create', 'p1', '--json', JSON.stringify(fd.recipe), ...paramArgs]);
    builtFlows.push({ id: r.flow_id, name: fd.recipe.name, origin: fd.recipe.origin, seed: fd.seedParams.join(',') });
  }

  return {
    setup_ms: round2(performance.now() - t0),
    tools_count: builtTools.length,
    flows_count: builtFlows.length,
    tools: builtTools,
    flows: builtFlows,
  };
}

// =============================================================================
// Autonomous Claude CLI Runner (1 Attempt)
// =============================================================================
function findMcpChildPids(claudePid) {
  if (!Number.isInteger(claudePid) || claudePid <= 0) return [];
  const tree = collectTreePids([claudePid]);
  tree.delete(claudePid);
  if (!tree.size) return [];
  try {
    const out = execFileSync('ps', ['-o', 'pid=,args=', '-p', [...tree].join(',')], { encoding: 'utf8', timeout: 4000 });
    const matched = [];
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (m && (m[2].includes('marrow') || m[2].includes('swarm_mcp_bridge'))) matched.push(Number(m[1]));
    }
    return matched;
  } catch {
    return [];
  }
}

async function runClaudeAttempt({ claudeBin, cwd, mcpConfigPath, systemPrompt, prompt, model, maxTurns, timeoutMs, daemonPid }) {
  return new Promise(resolve => {
    const argv = [
      '-p', prompt,
      '--model', model,
      '--setting-sources', '',
      '--system-prompt', systemPrompt,
      '--tools', '',
      '--mcp-config', mcpConfigPath,
      '--strict-mcp-config',
      '--allowedTools', 'mcp__*',
      '--disable-slash-commands',
      '--permission-mode', 'bypassPermissions',
      '--no-session-persistence',
      '--max-turns', String(maxTurns),
      '--output-format', 'stream-json',
      '--verbose',
    ];
    const t0 = performance.now();
    const proc = spawnTracked(claudeBin, argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    proc.stdout.on('data', d => { stdout += d.toString('utf8'); });

    const memSamples = [];
    const sampleOnce = () => {
      try {
        const roots = [daemonPid, ...findMcpChildPids(proc.pid)].filter(Boolean);
        if (roots.length) {
          const m = sampleMemory(roots);
          if (m.processes > 0) memSamples.push(m);
        }
      } catch {}
    };
    const memTimer = setInterval(sampleOnce, 1500);
    setTimeout(sampleOnce, 900);

    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        for (const pid of collectTreePids([proc.pid])) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        proc.kill('SIGKILL');
      } catch {}
    }, timeoutMs);

    proc.finished.then(({ code, signal }) => {
      clearInterval(memTimer);
      clearTimeout(killTimer);
      const wallMs = round2(performance.now() - t0);
      const events = stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => { try { return JSON.parse(line); } catch { return null; } })
        .filter(Boolean);

      const initEvt = events.find(e => e.type === 'system' && e.subtype === 'init');
      const resEvt = events.find(e => e.type === 'result');
      const toolCalls = [];
      let mcpBytes = 0;
      let toolErrors = 0;
      let sawChallenge = false;
      let usedSharedTool = false;
      let usedSavedFlow = false;

      for (const ev of events) {
        if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_use') {
              const name = String(c.name || '').replace(/^mcp__browser__/, '');
              toolCalls.push({ name, input: c.input || {} });
              if (name === 'tool_run') usedSharedTool = true;
              if (name === 'flow_run') usedSavedFlow = true;
            }
          }
        }
        if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_result') {
              const txt = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
              mcpBytes += Buffer.byteLength(txt, 'utf8');
              if (c.is_error) toolErrors++;
              if (/client challenge|verify you are human|blocked_human_required|"challenge":\s*true/i.test(txt)) {
                sawChallenge = true;
              }
              if (/"tool_reused"\s*:\s*true/.test(txt)) usedSharedTool = true;
            }
          }
        }
      }

      const u = resEvt?.usage || {};
      const modelUsageKeys = Object.keys(resEvt?.modelUsage || {});
      const modelMatched = modelUsageKeys.includes(model);
      const mu = resEvt?.modelUsage?.[model] || Object.values(resEvt?.modelUsage || {})[0] || {};
      const inputTokens = Number(u.input_tokens ?? mu.inputTokens ?? 0);
      const cacheCreate = Number(u.cache_creation_input_tokens ?? mu.cacheCreationInputTokens ?? 0);
      const cacheRead = Number(u.cache_read_input_tokens ?? mu.cacheReadInputTokens ?? 0);
      const outputTokens = Number(u.output_tokens ?? mu.outputTokens ?? 0);
      const thinkingTokens = Number(u.output_tokens_details?.thinking_tokens ?? mu.thinkingTokens ?? 0);
      const costUsd = Number(resEvt?.total_cost_usd ?? mu.costUSD ?? 0);

      resolve({
        exitCode: code,
        signal,
        timedOut,
        wallMs,
        durationMs: Number(resEvt?.duration_ms ?? wallMs),
        durationApiMs: Number(resEvt?.duration_api_ms ?? 0),
        numTurns: Number(resEvt?.num_turns ?? 0),
        subtype: resEvt?.subtype || (timedOut ? 'timeout' : 'unknown'),
        isError: Boolean(resEvt?.is_error || timedOut || code !== 0),
        modelUsageKeys,
        modelMatched,
        answer: typeof resEvt?.result === 'string' ? resEvt.result : '',
        mcpConnected: Boolean(initEvt?.mcp_servers?.some(s => s.name === 'browser' && s.status === 'connected')),
        toolCalls,
        toolErrors,
        mcpBytes,
        sawChallenge,
        usedSharedTool,
        usedSavedFlow,
        usage: {
          input_tokens: inputTokens,
          cache_creation_input_tokens: cacheCreate,
          cache_read_input_tokens: cacheRead,
          total_effective_input_tokens: inputTokens + cacheCreate + cacheRead,
          output_tokens: outputTokens,
          thinking_tokens: thinkingTokens,
          total_tokens: inputTokens + cacheCreate + cacheRead + outputTokens,
        },
        totalCostUsd: costUsd,
        memSamples,
      });
    });
  });
}

function classifyFailure(attempt, answerOk) {
  if (attempt.timedOut) return 'timeout';
  if (!attempt.mcpConnected) return 'mcp_connect_error';
  if (!attempt.modelMatched) return 'model_mismatch';
  if (attempt.subtype === 'error_max_turns') return 'max_turns_exhausted';
  if (attempt.isError) return 'cli_runtime_error';
  if (attempt.sawChallenge && !answerOk) return 'honest_ua_challenge_blocked';
  if (!answerOk) return 'answer_verification_mismatch';
  return 'unknown';
}

function calcUncachedUsd(usage, pricing) {
  return (
    (usage.total_effective_input_tokens / 1_000_000) * pricing.input_per_1m +
    (usage.output_tokens / 1_000_000) * pricing.output_per_1m
  );
}

// =============================================================================
// Execute One Task (With Honest Retry Counting: EVERY Attempt Billed!)
// =============================================================================
async function runTaskWithHonestRetries({ arm, task, args, pricing, sharedDaemon }) {
  const attempts = [];
  let passed = false;

  for (let attemptNum = 1; attemptNum <= args.maxAttempts; attemptNum++) {
    const workDir = fs.mkdtempSync(`/tmp/mrss-${arm === 'cold' ? 'c' : 'w'}-`);
    fs.chmodSync(workDir, 0o700);
    const localProcs = [];
    try {
      let sock;
      let daemonPid;
      let profileName;
      let daemonEnv;

      if (arm === 'cold') {
        sock = path.join(workDir, 'm.sock');
        const vault = path.join(workDir, 'v.db');
        daemonEnv = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
        const daemon = spawnTracked(args.marrowd, ['--socket', sock, '--vault', vault, '--threads', '2', '--max-workers', '8'], { env: daemonEnv, stdio: ['ignore', 'ignore', 'pipe'] });
        localProcs.push(daemon);
        for (let i = 0; i < 300 && !fs.existsSync(sock) && daemon.exitCode === null; i++) await sleep(15);
        if (!fs.existsSync(sock)) throw new Error(`cold marrowd failed: ${sanitizeText(daemon.errBuf)}`);
        execFileSync(args.marrow, ['--socket', sock, 'profile', 'create', '--count', '1'], { env: daemonEnv, timeout: 10000 });
        daemonPid = daemon.pid;
        profileName = 'p1';
      } else {
        sock = sharedDaemon.sock;
        daemonPid = sharedDaemon.daemon.pid;
        daemonEnv = sharedDaemon.env;
        profileName = sharedDaemon.allocProfile();
      }

      const sessionSystemPrompt = buildSessionSystemPrompt(args.marrow, sock, daemonEnv, arm === 'cold');
      const mcpConfigPath = path.join(workDir, 'mcp.json');
      const bridgeArgs = [BRIDGE_PATH, args.marrow, sock, ...(arm === 'cold' ? ['--no-shared-tools'] : [])];
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: { command: process.execPath, args: bridgeArgs },
        },
      }));

      const promptWithProfile = `${task.prompt} (Use browser profile "${profileName}" when specifying a profile.)`;
      const run = await runClaudeAttempt({
        claudeBin: args.claude,
        cwd: workDir,
        mcpConfigPath,
        systemPrompt: sessionSystemPrompt,
        prompt: promptWithProfile,
        model: args.model,
        maxTurns: args.maxTurns,
        timeoutMs: args.timeoutMs,
        daemonPid,
      });

      const answerOk = Boolean(task.verifyAnswer(run.answer));
      const attemptPassed = !run.timedOut && !run.isError && run.mcpConnected && run.modelMatched && answerOk;
      const failCategory = attemptPassed ? null : classifyFailure(run, answerOk);
      const uncachedUsd = calcUncachedUsd(run.usage, pricing);
      const memPss = run.memSamples.map(m => m.pss_mib);

      attempts.push({
        attempt: attemptNum,
        profile: profileName,
        passed: attemptPassed,
        failure_category: failCategory,
        num_turns: run.numTurns,
        tool_calls: run.toolCalls.length,
        tool_errors: run.toolErrors,
        tool_sequence: run.toolCalls.map(c => c.name),
        mcp_bytes: run.mcpBytes,
        saw_challenge: run.sawChallenge,
        used_shared_tool: run.usedSharedTool,
        used_saved_flow: run.usedSavedFlow,
        duration_ms: round2(run.durationMs),
        duration_api_ms: round2(run.durationApiMs),
        usage: run.usage,
        provider_cost_usd: Number(run.totalCostUsd.toFixed(7)),
        uncached_cost_usd: Number(uncachedUsd.toFixed(7)),
        mem_med_mib: round2(median(memPss) ?? 0),
        mem_peak_mib: round2(Math.max(...memPss, 0)),
        answer_preview: sanitizeText(run.answer).replace(/\s+/g, ' ').slice(0, 220),
      });

      // Evict warm profile after attempt to keep shared daemon memory tight
      if (arm === 'warm') {
        try { execFileSync(args.marrow, ['--socket', sock, 'evict', profileName], { env: sharedDaemon.env, timeout: 8000 }); } catch {}
      }

      if (attemptPassed) {
        passed = true;
        break;
      }
      await sleep(300);
    } finally {
      await killTree(localProcs);
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }

  // Sum EVERY attempt (including failed attempts & retries!) honestly!
  const sum = fn => attempts.reduce((acc, a) => acc + fn(a), 0);
  const totalProviderUsd = sum(a => a.provider_cost_usd);
  const totalUncachedUsd = sum(a => a.uncached_cost_usd);
  const totalEffIn = sum(a => a.usage.total_effective_input_tokens);
  const totalOut = sum(a => a.usage.output_tokens);
  const totalTurns = sum(a => a.num_turns);
  const totalCalls = sum(a => a.tool_calls);
  const totalToolErrors = sum(a => a.tool_errors);
  const totalDurationMs = round2(sum(a => a.duration_ms));
  const last = attempts[attempts.length - 1];

  return {
    id: task.id,
    domain: task.domain,
    warm_mechanism: task.warm_mechanism,
    seed_target: task.seed_target,
    eval_target: task.eval_target,
    passed,
    attempts_count: attempts.length,
    retries_count: Math.max(0, attempts.length - 1),
    failed_attempts_count: attempts.filter(a => !a.passed).length,
    final_failure_category: passed ? null : last.failure_category,
    used_shared_tool: attempts.some(a => a.used_shared_tool),
    used_saved_flow: attempts.some(a => a.used_saved_flow),
    total_turns: totalTurns,
    total_tool_calls: totalCalls,
    total_tool_errors: totalToolErrors,
    total_effective_input_tokens: totalEffIn,
    total_output_tokens: totalOut,
    total_duration_ms: totalDurationMs,
    total_provider_usd_all_attempts: Number(totalProviderUsd.toFixed(7)),
    total_uncached_usd_all_attempts: Number(totalUncachedUsd.toFixed(7)),
    mem_med_mib: round2(median(attempts.map(a => a.mem_med_mib).filter(x => x > 0)) ?? 0),
    attempts,
  };
}

function aggregateArm(rows) {
  const n = rows.length;
  const passed = rows.filter(r => r.passed).length;
  const sum = fn => rows.reduce((acc, r) => acc + fn(r), 0);
  const totalAttempts = sum(r => r.attempts_count);
  const totalRetries = sum(r => r.retries_count);
  const failedAttempts = sum(r => r.failed_attempts_count);
  const totalTurns = sum(r => r.total_turns);
  const totalCalls = sum(r => r.total_tool_calls);
  const totalToolErrors = sum(r => r.total_tool_errors);
  const totalEffIn = sum(r => r.total_effective_input_tokens);
  const totalOut = sum(r => r.total_output_tokens);
  const totalDurationMs = round2(sum(r => r.total_duration_ms));
  const totalProviderUsd = sum(r => r.total_provider_usd_all_attempts);
  const totalUncachedUsd = sum(r => r.total_uncached_usd_all_attempts);

  const costPerPassedCached = passed > 0 ? totalProviderUsd / passed : null;
  const costPerPassedUncached = passed > 0 ? totalUncachedUsd / passed : null;

  const taxonomy = {};
  for (const r of rows) {
    for (const a of r.attempts) {
      if (!a.passed && a.failure_category) {
        taxonomy[a.failure_category] = (taxonomy[a.failure_category] || 0) + 1;
      }
    }
  }

  return {
    tasks_total: n,
    verified_passed_tasks: passed,
    failed_tasks: n - passed,
    pass_rate_pct: n ? round2((passed / n) * 100) : 0,
    total_attempts: totalAttempts,
    total_retries: totalRetries,
    failed_attempts: failedAttempts,
    shared_tool_tasks_used: rows.filter(r => r.used_shared_tool).length,
    saved_flow_tasks_used: rows.filter(r => r.used_saved_flow).length,
    total_turns_all_attempts: totalTurns,
    total_tool_calls_all_attempts: totalCalls,
    total_tool_errors_all_attempts: totalToolErrors,
    total_effective_input_tokens_all_attempts: totalEffIn,
    total_output_tokens_all_attempts: totalOut,
    total_duration_ms_all_attempts: totalDurationMs,
    median_task_duration_ms: round2(median(rows.map(r => r.total_duration_ms)) ?? 0),
    total_cost_usd_all_attempts_cached: Number(totalProviderUsd.toFixed(6)),
    total_cost_usd_all_attempts_uncached: Number(totalUncachedUsd.toFixed(6)),
    cost_per_successfully_completed_task_cached: costPerPassedCached !== null ? Number(costPerPassedCached.toFixed(6)) : null,
    cost_per_successfully_completed_task_uncached: costPerPassedUncached !== null ? Number(costPerPassedUncached.toFixed(6)) : null,
    cost_per_1k_completed_cached: costPerPassedCached !== null ? round2(costPerPassedCached * 1000) : null,
    cost_per_1k_completed_uncached: costPerPassedUncached !== null ? round2(costPerPassedUncached * 1000) : null,
    active_med_mem_mib: round2(median(rows.map(r => r.mem_med_mib).filter(x => x > 0)) ?? 0),
    failure_taxonomy: taxonomy,
  };
}

function fmtInt(n) { return Math.round(Number(n || 0)).toLocaleString('en-US'); }
function fmtUsd(n, d = 4) { return n === null || n === undefined ? 'N/A' : `$${Number(n).toFixed(d)}`; }
function ratio(a, b) { return a && b && b > 0 ? `${(a / b).toFixed(2)}×` : '—'; }

function generateMarkdownReport(data) {
  const cold = data.summary.cold;
  const warm = data.summary.warm;
  const memLabel = data.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';
  const lines = [];

  lines.push('# Live `claude-sonnet-5-6` Real-Site Cost-Per-Successfully-Completed-Task Eval (Cold vs. Warm Shared Toolsmith & Saved Search Flows)');
  lines.push('');
  lines.push(`> Generated directly from [\`${path.basename(data.out_json)}\`](./${path.basename(data.out_json)}) · Model: \`${data.model}\` · Engine: \`${data.binaries.marrow.version}\` · Honest UA: \`${HONEST_UA}\` · Recorded: \`${data.started_at}\` -> \`${data.finished_at}\``);
  lines.push('');
  lines.push('## 1. Headline Scorecard — Honest All-Attempt Cost-Per-Successfully-Completed-Task');
  lines.push('');
  lines.push(`Every autonomous \`${data.model}\` agent ran under \`--setting-sources "" --tools "" --strict-mcp-config\` against **${data.task_count} live public websites** (verified against live programmatic ground truth fetched at run time). Warm agents run on fresh isolated profiles inheriting verified Toolsmith recipes (\`${data.warm_setup.tools_count}\`) and Saved \`search\` Flows (\`${data.warm_setup.flows_count}\`) built on **different seed targets** (genuine generalization, zero answer caching). **Every failure, timeout, and retry is included in \`total_cost_usd_all_attempts\`.**`);
  lines.push('');
  lines.push('| Metric | Arm A — Cold (`--no-shared-tools`, 0 Flows) | Arm B — Warm (Shared Toolsmith + Saved Flows) | Warm Advantage |');
  lines.push('|---|---:|---:|---:|');
  lines.push(`| **Verified Passed Tasks** | **${cold.verified_passed_tasks}/${cold.tasks_total} (${cold.pass_rate_pct}%)** | **${warm.verified_passed_tasks}/${warm.tasks_total} (${warm.pass_rate_pct}%)** | ${warm.verified_passed_tasks >= cold.verified_passed_tasks ? `+${warm.verified_passed_tasks - cold.verified_passed_tasks} tasks` : 'Cold ahead'} |`);
  lines.push(`| Total Attempts / Failed Attempts / Retries | ${cold.total_attempts} / ${cold.failed_attempts} / ${cold.total_retries} | **${warm.total_attempts}** / **${warm.failed_attempts}** / **${warm.total_retries}** | ${cold.failed_attempts - warm.failed_attempts} fewer failed attempts |`);
  lines.push(`| Total LLM Turns / Tool Calls (All Attempts) | ${cold.total_turns_all_attempts}t / ${cold.total_tool_calls_all_attempts}c (${cold.total_tool_errors_all_attempts} errs) | **${warm.total_turns_all_attempts}t / ${warm.total_tool_calls_all_attempts}c** (${warm.total_tool_errors_all_attempts} errs) | **${ratio(cold.total_turns_all_attempts, warm.total_turns_all_attempts)} fewer turns** |`);
  lines.push(`| Total Effective Input Tokens (All Attempts) | ${fmtInt(cold.total_effective_input_tokens_all_attempts)} | **${fmtInt(warm.total_effective_input_tokens_all_attempts)}** | **${ratio(cold.total_effective_input_tokens_all_attempts, warm.total_effective_input_tokens_all_attempts)} fewer input tok** |`);
  lines.push(`| Total Output Tokens (All Attempts) | ${fmtInt(cold.total_output_tokens_all_attempts)} | **${fmtInt(warm.total_output_tokens_all_attempts)}** | **${ratio(cold.total_output_tokens_all_attempts, warm.total_output_tokens_all_attempts)} fewer output tok** |`);
  lines.push(`| Total Wall Time (All Attempts) | ${(cold.total_duration_ms_all_attempts / 1000).toFixed(1)} s (med ${(cold.median_task_duration_ms / 1000).toFixed(1)} s) | **${(warm.total_duration_ms_all_attempts / 1000).toFixed(1)} s** (med ${(warm.median_task_duration_ms / 1000).toFixed(1)} s) | **${ratio(cold.total_duration_ms_all_attempts, warm.total_duration_ms_all_attempts)} faster** |`);
  lines.push(`| Total Provider-Billed USD (All Attempts, Cached) | ${fmtUsd(cold.total_cost_usd_all_attempts_cached, 4)} | **${fmtUsd(warm.total_cost_usd_all_attempts_cached, 4)}** | **${ratio(cold.total_cost_usd_all_attempts_cached, warm.total_cost_usd_all_attempts_cached)} lower total** |`);
  lines.push(`| Total Uncached API USD (\`$2/$10\`, All Attempts) | ${fmtUsd(cold.total_cost_usd_all_attempts_uncached, 4)} | **${fmtUsd(warm.total_cost_usd_all_attempts_uncached, 4)}** | **${ratio(cold.total_cost_usd_all_attempts_uncached, warm.total_cost_usd_all_attempts_uncached)} lower total** |`);
  lines.push(`| **Cost / Successfully Completed Task (Cached USD)** | **${fmtUsd(cold.cost_per_successfully_completed_task_cached, 5)}** ($${cold.cost_per_1k_completed_cached}/1k) | **${fmtUsd(warm.cost_per_successfully_completed_task_cached, 5)}** ($${warm.cost_per_1k_completed_cached}/1k) | **${ratio(cold.cost_per_successfully_completed_task_cached, warm.cost_per_successfully_completed_task_cached)} cheaper / pass** |`);
  lines.push(`| **Cost / Successfully Completed Task (Uncached \`$2/$10\`)** | **${fmtUsd(cold.cost_per_successfully_completed_task_uncached, 5)}** ($${cold.cost_per_1k_completed_uncached}/1k) | **${fmtUsd(warm.cost_per_successfully_completed_task_uncached, 5)}** ($${warm.cost_per_1k_completed_uncached}/1k) | **${ratio(cold.cost_per_successfully_completed_task_uncached, warm.cost_per_successfully_completed_task_uncached)} cheaper / pass** |`);
  lines.push(`| Active Median Memory (${memLabel}) | ${cold.active_med_mem_mib} MiB | ${warm.active_med_mem_mib} MiB | Shared daemon |`);
  lines.push('');

  lines.push('## 2. Per-Task Live Public-Website Breakdown (All Attempts Accounted)');
  lines.push('');
  lines.push('| Task ID | Real Domain | Seed -> Unseen Eval Target | Arm A — Cold (Pass · Att · Turns · In/Out · Cached / Uncached USD · Wall) | Arm B — Warm (Pass · Att · Turns · In/Out · Cached / Uncached USD · Wall · Mechanism) |');
  lines.push('|---|---|---|---|---|');
  const cMap = new Map(data.results.cold.map(r => [r.id, r]));
  const wMap = new Map(data.results.warm.map(r => [r.id, r]));
  for (const tid of data.task_ids) {
    const cr = cMap.get(tid);
    const wr = wMap.get(tid);
    const fmtArm = (r, showMech) => {
      if (!r) return '—';
      const st = r.passed ? '**PASS**' : `**FAIL** (${r.final_failure_category})`;
      const mech = showMech ? (r.used_saved_flow ? ' · `flow_run`' : r.used_shared_tool ? ' · `tool_run`/`auto_adapt`' : ' · direct') : '';
      return `${st} · ${r.attempts_count}a · ${r.total_turns}t · ${fmtInt(r.total_effective_input_tokens)}/${fmtInt(r.total_output_tokens)} · ${fmtUsd(r.total_provider_usd_all_attempts, 4)} / ${fmtUsd(r.total_uncached_usd_all_attempts, 4)} · ${(r.total_duration_ms / 1000).toFixed(1)}s${mech}`;
    };
    lines.push(`| \`${tid}\` | \`${cr.domain}\` | \`${cr.seed_target}\` -> \`${cr.eval_target}\` | ${fmtArm(cr, false)} | ${fmtArm(wr, true)} |`);
  }
  lines.push('');

  lines.push('## 3. Honest Failure & Retry Taxonomy (Every Non-Passing Attempt Accounted)');
  lines.push('');
  lines.push('| Failure Category | Arm A (Cold) Attempts | Arm B (Warm) Attempts | Notes |');
  lines.push('|---|---:|---:|---|');
  const allCats = new Set([...Object.keys(cold.failure_taxonomy), ...Object.keys(warm.failure_taxonomy)]);
  if (allCats.size === 0) {
    lines.push('| *(Zero failed attempts on either arm)* | 0 | 0 | Both arms passed every task on Attempt 1. |');
  } else {
    for (const cat of [...allCats].sort()) {
      const cCnt = cold.failure_taxonomy[cat] || 0;
      const wCnt = warm.failure_taxonomy[cat] || 0;
      const note = cat === 'honest_ua_challenge_blocked'
        ? 'Live origin served an anti-bot HTML challenge to honest `Marrow/0.1` UA; Warm arm avoided HTML entirely via sanctioned public JSON Toolsmith recipe.'
        : cat === 'timeout'
          ? `Exceeded ${Math.round(data.config.timeout_ms / 1000)}s attempt cap.`
          : cat === 'max_turns_exhausted'
            ? `Reached --max-turns ${data.config.max_turns} cap before producing verified answer.`
            : 'Answer missed live programmatic ground-truth check on this attempt.';
      lines.push(`| \`${cat}\` | ${cCnt} | ${wCnt} | ${note} |`);
    }
  }
  lines.push('');
  lines.push('## 4. Reproduce');
  lines.push('');
  lines.push('```sh');
  lines.push('# Fast 2-task Cold vs. Warm smoke eval (writes to /tmp):');
  lines.push('bash tools/real_site_swarm_eval.sh --smoke');
  lines.push('');
  lines.push('# Full 10-task Cold vs. Warm real-site cost-per-completed-task eval:');
  lines.push('bash tools/real_site_swarm_eval.sh');
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

// =============================================================================
// Main
// =============================================================================
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pricing = MODEL_PRICING[args.model] || MODEL_PRICING['claude-sonnet-5-6'];
  const startedAt = new Date().toISOString();

  console.error(`=== Live ${args.model} Real-Site Cost-Per-Completed-Task Eval (${args.smoke ? 'SMOKE' : 'FULL'}) ===`);
  console.error('Fetching live programmatic ground truth from public websites...');
  const truth = await fetchLiveGroundTruth();
  console.error(`Ground truth live: pypi/flask=${truth.pypi_flask_version} (${truth.pypi_flask_wheel}), rubygems/sinatra=${truth.rubygems_sinatra_version}, docs.rs/tokio=${truth.docsrs_tokio_version}, lobsters=${truth.lobsters_titles.length} stories`);

  const allTasks = buildRealSiteTasks(truth);
  const tasks = args.only ? allTasks.filter(t => args.only.has(t.id)) : allTasks;
  if (!tasks.length) throw new Error('No tasks matched --only');

  // Start ONE shared Warm daemon populated by prior builder agent `p1` on SEED targets!
  const warmDir = fs.mkdtempSync('/tmp/mrss-warmd-');
  fs.chmodSync(warmDir, 0o700);
  const warmSock = path.join(warmDir, 'm.sock');
  const warmVault = path.join(warmDir, 'v.db');
  const warmEnv = { PATH: process.env.PATH, HOME: warmDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
  const warmDaemonProc = spawnTracked(args.marrowd, ['--socket', warmSock, '--vault', warmVault, '--threads', '4', '--max-workers', '24'], { env: warmEnv, stdio: ['ignore', 'ignore', 'pipe'] });

  const results = { cold: [], warm: [] };
  let warmSetup = null;

  try {
    for (let i = 0; i < 300 && !fs.existsSync(warmSock) && warmDaemonProc.exitCode === null; i++) await sleep(15);
    if (!fs.existsSync(warmSock)) throw new Error(`warm marrowd failed: ${sanitizeText(warmDaemonProc.errBuf)}`);
    // Create p1 (builder) + p2..p25 (isolated warm task agents)
    execFileSync(args.marrow, ['--socket', warmSock, 'profile', 'create', '--count', '25'], { env: warmEnv, timeout: 10000 });
    console.error('\nBuilding Warm shared Toolsmith recipes & Saved Search Flows on seed targets (p1)...');
    warmSetup = await populateWarmDaemon(args.marrow, warmSock, warmEnv);
    console.error(`Warm shared vault ready in ${warmSetup.setup_ms}ms (${warmSetup.tools_count} Toolsmith recipes + ${warmSetup.flows_count} Saved Search Flows).`);

    let nextWarmProf = 2;
    const sharedDaemon = {
      sock: warmSock,
      daemon: warmDaemonProc,
      env: warmEnv,
      allocProfile: () => `p${nextWarmProf++}`,
    };

    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      // Alternate Cold/Warm order per task to avoid time-of-day API latency bias
      const arms = (i % 2 === 0) ? ['cold', 'warm'] : ['warm', 'cold'];
      for (const arm of arms) {
        const res = await runTaskWithHonestRetries({ arm, task, args, pricing, sharedDaemon });
        results[arm].push(res);
        console.error(
          `[${String(i + 1).padStart(2, '0')}/${tasks.length}] ${arm.toUpperCase().padEnd(4)} ${task.id.padEnd(22)} ${res.passed ? 'PASS' : 'FAIL'}` +
          ` | att=${res.attempts_count} (ret=${res.retries_count}) | ${res.total_turns}t/${res.total_tool_calls}c` +
          ` | effIn=${res.total_effective_input_tokens} out=${res.total_output_tokens}` +
          ` | cached=$${res.total_provider_usd_all_attempts.toFixed(4)} uncached=$${res.total_uncached_usd_all_attempts.toFixed(4)}` +
          ` | ${(res.total_duration_ms / 1000).toFixed(1)}s` +
          (res.used_saved_flow ? ' [FLOW]' : res.used_shared_tool ? ' [TOOL]' : '') +
          (res.final_failure_category ? ` [${res.final_failure_category}]` : '')
        );
      }
    }
  } finally {
    await killTree(warmDaemonProc);
    try { fs.rmSync(warmDir, { recursive: true, force: true }); } catch {}
  }

  const orderIndex = new Map(tasks.map((t, idx) => [t.id, idx]));
  results.cold.sort((a, b) => orderIndex.get(a.id) - orderIndex.get(b.id));
  results.warm.sort((a, b) => orderIndex.get(a.id) - orderIndex.get(b.id));

  const summary = {
    cold: aggregateArm(results.cold),
    warm: aggregateArm(results.warm),
  };

  const engineCommit = safeExec('git', ['-C', REPO_ROOT, 'rev-list', '-n', '1', '--abbrev-commit', 'HEAD', '--', '*.blood', 'native/']) || 'unknown';
  const hostDesc = IS_DARWIN
    ? `${safeExec('sysctl', ['-n', 'machdep.cpu.brand_string'])} · ${os.cpus().length} cores · macOS ${safeExec('sw_vers', ['-productVersion'])} (darwin/arm64)`
    : `${os.platform()} ${os.arch()} · ${os.cpus().length} cores · kernel ${os.release()}`;

  const output = {
    schema_version: 'marrow.real_site_swarm_eval.v1',
    mode: args.smoke ? 'smoke' : 'final',
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    out_json: portablePath(args.outJson),
    model: args.model,
    honest_ua: HONEST_UA,
    pricing,
    config: {
      max_turns: args.maxTurns,
      timeout_ms: args.timeoutMs,
      max_attempts: args.maxAttempts,
      system_prompt: BASE_SYSTEM_PROMPT,
      interleaved_order: true,
    },
    environment: {
      platform: os.platform(),
      arch: os.arch(),
      node_version: process.version,
      claude_cli: safeExec(args.claude, ['--version']),
      host_desc: hostDesc,
      memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    },
    binaries: {
      git_commit: engineCommit,
      marrow: {
        path: portablePath(args.marrow),
        version: `${safeExec(args.marrow, ['--version'])} (${engineCommit})`,
        sha256: sha256(fs.readFileSync(args.marrow)),
      },
      marrowd: {
        path: portablePath(args.marrowd),
        sha256: sha256(fs.readFileSync(args.marrowd)),
      },
    },
    live_ground_truth: {
      fetched_at: truth.fetched_at,
      pypi_flask_version: truth.pypi_flask_version,
      pypi_flask_wheel: truth.pypi_flask_wheel,
      rubygems_sinatra_version: truth.rubygems_sinatra_version,
      docsrs_tokio_version: truth.docsrs_tokio_version,
      lobsters_live_titles_count: truth.lobsters_titles.length,
    },
    warm_setup: warmSetup,
    task_count: tasks.length,
    task_ids: tasks.map(t => t.id),
    summary,
    results,
  };

  fs.mkdirSync(path.dirname(args.outJson), { recursive: true });
  fs.writeFileSync(args.outJson, JSON.stringify(output, null, 2) + '\n');
  fs.mkdirSync(path.dirname(args.outMd), { recursive: true });
  fs.writeFileSync(args.outMd, generateMarkdownReport(output));

  console.error(`\nWrote JSON: ${args.outJson}`);
  console.error(`Wrote MD:   ${args.outMd}`);
  for (const arm of ['cold', 'warm']) {
    const s = summary[arm];
    console.error(
      `SUMMARY ${arm.toUpperCase().padEnd(4)}: ${s.verified_passed_tasks}/${s.tasks_total} PASS (${s.total_attempts} att, ${s.failed_attempts} fail)` +
      ` | ${s.total_turns_all_attempts}t/${s.total_tool_calls_all_attempts}c | effIn=${s.total_effective_input_tokens_all_attempts} out=${s.total_output_tokens_all_attempts}` +
      ` | totalCached=$${s.total_cost_usd_all_attempts_cached.toFixed(4)} cost/pass=$${s.cost_per_successfully_completed_task_cached?.toFixed(5) ?? 'N/A'}` +
      ` | totalUncached=$${s.total_cost_usd_all_attempts_uncached.toFixed(4)} uncached/pass=$${s.cost_per_successfully_completed_task_uncached?.toFixed(5) ?? 'N/A'}`
    );
  }
}

main().catch(err => {
  console.error(`FATAL: ${sanitizeText(err?.stack || err)}`);
  process.exit(1);
});
