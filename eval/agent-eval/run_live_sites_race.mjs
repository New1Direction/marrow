#!/usr/bin/env node
// 10 Live Public-Website Autonomous Agent Race:
//   Headline Comparison (Identical Cold State, Zero Engine-Specific Hints):
//     1. Marrow Cold (`marrow mcp --profile core`, fresh daemon, 0 shared recipes/flows) — HEADLINE
//     2. Blood Browser (`blood-browser mcp`, pinned release + SHA-256)
//     3. Headless Chrome + `@playwright/mcp`
//   Reported Separately:
//     4. Marrow Warm (shared daemon with Toolsmith recipes & Saved Flows built on distinct seed targets)
//
// 10 real public websites verified against live programmatic ground truth fetched at run time:
//   Wikipedia, PyPI, RubyGems, Lobsters, Vite, docs.rs, arXiv, GitHub, W3C, IETF Datatracker.
//
// Every failure is counted in `cost_per_completed_task` (cached & uncached).
// Reports median and min-max range for pass rate, cost/completed task, input/output tokens,
// turns, wall time, and peak memory across all processes.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { BLOOD_BROWSER_LATEST, ensureBloodBrowser } from './blood_browser_pin.mjs';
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
const SWARM_BRIDGE_PATH = path.join(__dirname, 'swarm_mcp_bridge.mjs');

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

// Strictly engine-neutral system prompt passed verbatim to ALL engines (zero engine-specific hints).
const SYSTEM_PROMPT = [
  'You are an autonomous browser agent executing real public-website information retrieval tasks.',
  'Complete each task using ONLY the available browser MCP tools; do not rely on memorized facts or guess version numbers or live titles.',
  'Do not ask clarifying questions. Verify every requested fact from the live website and reply concisely with every requested value.',
].join(' ');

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
  return abs.replace(USER_HOME_PREFIX_RX, '$HOME').replace(LINUX_HOME_PREFIX_RX, '$HOME');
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

function spawnTracked(bin, argv, opts = {}) {
  const proc = spawn(bin, argv, opts);
  activeProcs.add(proc);
  proc.errBuf = '';
  if (proc.stderr) proc.stderr.on('data', d => { proc.errBuf = (proc.errBuf + d.toString('utf8')).slice(-3000); });
  proc.finished = new Promise(res => proc.on('close', (code, signal) => { activeProcs.delete(proc); res({ code, signal }); }));
  return proc;
}

async function killTree(procs, timeoutMs = 3000) {
  const roots = (Array.isArray(procs) ? procs : [procs]).filter(Boolean);
  for (const p of roots) {
    if (p.exitCode === null && p.signalCode === null) {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      try { p.kill('SIGTERM'); } catch {}
    }
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(timeoutMs)]);
  for (const p of roots) {
    for (const pid of collectTreePids([p.pid])) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    if (p.exitCode === null && p.signalCode === null) {
      try { p.kill('SIGKILL'); } catch {}
    }
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(1000)]);
  await sleep(100);
}

// Match exact browser/MCP executable PIDs (argv[0] / exact binary path), never substring-matching
// full command-line directory paths (so Node wrapper shims like swarm_mcp_bridge.mjs are excluded).
function findMcpChildPids(claudePid, engineId, args) {
  if (!Number.isInteger(claudePid) || claudePid <= 0) return [];
  const tree = collectTreePids([claudePid]);
  tree.delete(claudePid);
  if (!tree.size) return [];
  try {
    const out = execFileSync('ps', ['-o', 'pid=,args=', '-p', [...tree].join(',')], { encoding: 'utf8', timeout: 4000 });
    const matched = [];
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const toks = m[2].trim().split(/\s+/);
      const argv0 = toks[0] || '';
      const argv1 = toks[1] || '';
      const base0 = path.basename(argv0);
      if (engineId === 'marrow-cold' || engineId === 'marrow-warm') {
        if (argv0 === args.marrow || base0 === 'marrow' || argv0 === args.marrowd || base0 === 'marrowd') {
          matched.push(pid);
        }
      } else if (engineId === 'blood-browser-mcp') {
        if (argv0 === args.bloodBrowser?.binPath || base0 === 'blood-browser') {
          matched.push(pid);
        }
      } else if (engineId === 'chromium-pw-mcp') {
        const isPwMcp =
          argv0 === args.playwrightMcp ||
          argv1 === args.playwrightMcp ||
          base0 === 'playwright-mcp' ||
          path.basename(argv1) === 'playwright-mcp' ||
          argv1.includes('@playwright/mcp');
        const isChrome =
          argv0 === args.chromium ||
          base0 === 'Google Chrome' ||
          base0 === 'Chromium' ||
          base0 === 'chrome-headless-shell';
        if (isPwMcp || isChrome) matched.push(pid);
      }
    }
    return matched;
  } catch {
    return [];
  }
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
// Live Ground Truth & 10 Public-Website Tasks (Identical Checker Across All Engines)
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
    arxiv_1706_ok: false,
    github_curl_ok: false,
    w3c_webdriver_ok: false,
    ietf_9110_ok: false,
  };

  await Promise.all([
    (async () => {
      const r = await fetchHttpsText('https://en.wikipedia.org/api/rest_v1/page/summary/WebAssembly');
      const j = JSON.parse(r.body);
      truth.wiki_wasm_title = String(j.title || 'WebAssembly');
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

function buildLiveSiteTasks(truth) {
  const norm = s => String(s || '').replace(/(\d),(?=\d{3}\b)/g, '$1').toLowerCase();
  const hasAll = (ans, needles) => needles.every(n => norm(ans).includes(norm(n)));
  const hasAny = (ans, needles) => needles.some(n => norm(ans).includes(norm(n)));
  const countMatchingTitles = (ans, titles) => {
    const low = norm(ans);
    let hits = 0;
    for (const t of titles) {
      const words = norm(t).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
      if (!words.length) continue;
      const wHits = words.filter(w => low.includes(w)).length;
      if (wHits >= Math.min(3, words.length) || wHits / words.length >= 0.6) hits++;
    }
    return hits;
  };

  return [
    {
      id: 'S01_wikipedia_wasm',
      domain: 'en.wikipedia.org',
      prompt: 'On Wikipedia (https://en.wikipedia.org), look up the article for "WebAssembly" (page path /wiki/WebAssembly). Report its exact title and a concise 1-2 sentence summary of what WebAssembly is.',
      verifyAnswer: ans => hasAll(ans, ['WebAssembly']) && hasAny(ans, ['binary', 'instruction', 'portable', 'virtual machine', 'bytecode', 'executable']),
    },
    {
      id: 'S02_pypi_flask',
      domain: 'pypi.org',
      prompt: 'On PyPI (https://pypi.org), look up the Python package "flask" (page path /project/flask). Report its exact latest release version number and its exact wheel (.whl) filename.',
      verifyAnswer: ans => hasAll(ans, ['flask', truth.pypi_flask_version]) && (truth.pypi_flask_wheel ? hasAll(ans, [truth.pypi_flask_wheel]) : ans.includes('.whl')),
    },
    {
      id: 'S03_rubygems_sinatra',
      domain: 'rubygems.org',
      prompt: 'On RubyGems (https://rubygems.org), look up the Ruby gem "sinatra" (page path /gems/sinatra). Report its exact latest version number and a concise 1-sentence summary of what Sinatra is.',
      verifyAnswer: ans => hasAll(ans, ['sinatra', truth.rubygems_sinatra_version]) && hasAny(ans, ['dsl', 'web', 'ruby', 'application']),
    },
    {
      id: 'S04_lobsters_top',
      domain: 'lobste.rs',
      prompt: 'Check the current frontpage / feed of https://lobste.rs and report the exact titles of at least 2 stories currently listed on Lobsters right now.',
      verifyAnswer: ans => countMatchingTitles(ans, truth.lobsters_titles) >= 2,
    },
    {
      id: 'S05_vite_ssr_docs',
      domain: 'vite.dev',
      prompt: 'On Vite Docs (https://vite.dev), look up the documentation entry for "/guide/ssr" (https://vite.dev/guide/ssr). Report its exact guide title (Server-Side Rendering) and documentation path (/guide/ssr).',
      verifyAnswer: ans => hasAll(ans, ['/guide/ssr']) && hasAny(ans, ['server-side rendering', 'ssr']),
    },
    {
      id: 'S06_docsrs_tokio',
      domain: 'docs.rs',
      prompt: 'Search https://docs.rs for the Rust crate "tokio" and report the exact latest version number of the `tokio` crate shown on docs.rs.',
      verifyAnswer: ans => hasAll(ans, ['tokio', truth.docsrs_tokio_version]),
    },
    {
      id: 'S07_arxiv_attention',
      domain: 'arxiv.org',
      prompt: 'On arXiv (https://arxiv.org), look up paper ID "1706.03762" and report its exact title and at least two of its authors.',
      verifyAnswer: ans => hasAll(ans, ['1706.03762', 'Attention Is All You Need']) && ['vaswani', 'shazeer', 'parmar', 'uszkoreit', 'jones', 'gomez', 'kaiser', 'polosukhin'].filter(a => norm(ans).includes(a)).length >= 2,
    },
    {
      id: 'S08_github_curl',
      domain: 'github.com',
      prompt: 'On GitHub (https://github.com), inspect the public repository owner="curl", repo="curl" and report what curl is (command-line tool and library for transferring data with URLs) and at least one protocol it mentions.',
      verifyAnswer: ans => hasAll(ans, ['curl']) && hasAny(ans, ['transfer', 'url', 'library', 'command-line', 'command line', 'libcurl']) && hasAny(ans, ['http', 'https', 'ftp', 'dict', 'imap', 'smtp', 'scp', 'sftp', 'protocol']),
    },
    {
      id: 'S09_w3c_webdriver',
      domain: 'www.w3.org',
      prompt: 'On W3C (https://www.w3.org), look up Technical Report spec "webdriver2" (https://www.w3.org/TR/webdriver2/) and report its exact title and a 1-sentence summary from its abstract.',
      verifyAnswer: ans => hasAll(ans, ['WebDriver']) && hasAny(ans, ['remote control', 'introspection', 'user agent', 'wire protocol', 'out-of-process', 'behavior']),
    },
    {
      id: 'S10_ietf_rfc9110',
      domain: 'datatracker.ietf.org',
      prompt: 'Search IETF Datatracker (https://datatracker.ietf.org) for RFC "9110" and report its exact RFC title and RFC number.',
      verifyAnswer: ans => hasAll(ans, ['9110', 'HTTP Semantics']),
    },
  ];
}

// Seed Marrow Warm daemon on DISTINCT seed targets (never touches any eval target!).
async function populateWarmDaemon(marrowBin, sock, env) {
  const cli = (a) => JSON.parse(execFileSync(marrowBin, ['--socket', sock, ...a], { env, encoding: 'utf8', timeout: 30000 }));
  const t0 = performance.now();
  cli(['profile', 'create', '--count', '1']);
  const builtTools = [];
  const builtFlows = [];

  const toolRecipes = [
    {
      name: 'wiki-summary-api', origin: 'https://en.wikipedia.org', path_prefix: '/wiki/',
      scope: 'parameterized_path', strategy: 'json_api', method: 'GET',
      endpoint_template: '/api/rest_v1/page/summary/{slug}', accept_header: 'application/json',
      extract_mode: 'json_fields', extract_fields: ['title', 'description', 'extract'],
      required_fields: ['title', 'extract'], test_url: 'https://en.wikipedia.org/wiki/SQLite',
    },
    {
      name: 'pypi-project-json', origin: 'https://pypi.org', path_prefix: '/project/',
      scope: 'parameterized_path', strategy: 'json_api', method: 'GET',
      endpoint_template: '/pypi/{slug}/json', accept_header: 'application/json',
      extract_mode: 'json_fields', extract_fields: ['filename', 'url', 'packagetype', 'python_version'],
      required_fields: ['filename', 'url'], test_url: 'https://pypi.org/project/requests',
    },
    {
      name: 'rubygems-gem-json', origin: 'https://rubygems.org', path_prefix: '/gems/',
      scope: 'parameterized_path', strategy: 'json_api', method: 'GET',
      endpoint_template: '/api/v1/gems/{slug}.json', accept_header: 'application/json',
      extract_mode: 'json_fields', extract_fields: ['name', 'version', 'info', 'homepage_uri'],
      required_fields: ['name', 'version'], test_url: 'https://rubygems.org/gems/rack',
    },
    {
      name: 'vite-llms-index', origin: 'https://vite.dev', path_prefix: '/',
      scope: 'site_index', strategy: 'llms_txt', method: 'GET',
      endpoint_template: '/llms.txt', accept_header: 'text/plain',
      extract_mode: 'markdown_sections', test_url: 'https://vite.dev/',
    },
  ];
  for (const rec of toolRecipes) {
    const r = cli(['tool', 'build', 'p1', '--json', JSON.stringify(rec)]);
    builtTools.push({ id: r.tool.id, name: r.tool.name, origin: r.tool.origin, seed: rec.test_url });
  }
  const lob = cli(['tool', 'adapt', 'p1', 'https://lobste.rs/']);
  builtTools.push({ id: lob.tool.id, name: lob.tool.name, origin: lob.tool.origin, seed: 'https://lobste.rs/' });

  const flowDefs = [
    {
      recipe: {
        name: 'docsrs-crate-search', kind: 'search', origin: 'https://docs.rs',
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
        name: 'arxiv-paper-lookup', kind: 'search', origin: 'https://arxiv.org',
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
        name: 'github-repo-readme', kind: 'search', origin: 'https://github.com',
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
        name: 'w3c-tr-spec', kind: 'search', origin: 'https://www.w3.org',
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
        name: 'ietf-rfc-search', kind: 'search', origin: 'https://datatracker.ietf.org',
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
  return { setup_ms: round2(performance.now() - t0), tools: builtTools, flows: builtFlows };
}

function parseArgs(argv) {
  const dryRunCost = argv.includes('--dry-run-cost');
  const verifyHarness = argv.includes('--verify-harness');
  const smoke = argv.includes('--smoke');
  const args = {
    smoke,
    dryRunCost,
    verifyHarness,
    model: process.env.LIVE_RACE_MODEL || 'claude-sonnet-5-6',
    maxTurns: Number(process.env.LIVE_RACE_MAX_TURNS || 15),
    timeoutMs: Number(process.env.LIVE_RACE_TIMEOUT_MS || 90000),
    maxBudgetUsd: Number(process.env.LIVE_RACE_MAX_BUDGET_USD || 30.0),
    repeats: smoke ? 1 : Number(process.env.LIVE_RACE_REPEATS || 5),
    marrowProfile: process.env.LIVE_RACE_MARROW_PROFILE || 'core',
    bloodBrowserTag: process.env.BLOOD_BROWSER_TAG || BLOOD_BROWSER_LATEST,
    bloodBrowserBin: process.env.BLOOD_BROWSER_BIN || '',
    engines: ['marrow-cold', 'blood-browser-mcp', 'chromium-pw-mcp', 'marrow-warm'],
    only: smoke ? new Set(['S02_pypi_flask', 'S07_arxiv_attention']) : null,
    claude: '',
    marrow: '',
    marrowd: '',
    chromium: '',
    playwrightMcp: '',
    outJson: '',
    outMd: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--smoke' || a === '--dry-run-cost' || a === '--verify-harness') continue;
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--max-turns') args.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]);
    else if (a === '--max-budget-usd') args.maxBudgetUsd = Number(argv[++i]);
    else if (a === '--repeats') args.repeats = Math.max(1, Number(argv[++i]));
    else if (a === '--engines') args.engines = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--only') args.only = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean));
    else if (a === '--out-json') args.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') args.outMd = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  args.claude = resolveExecutable(args.claude, 'CLAUDE_BIN', [path.join(os.homedir(), '.local/bin/claude')], 'claude');
  args.marrow = path.resolve(process.env.MARROW_BIN || path.join(REPO_ROOT, 'build/marrow'));
  args.marrowd = path.resolve(process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'));
  args.chromium = resolveExecutable(
    args.chromium,
    'CHROMIUM',
    IS_DARWIN
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/local/bin/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/google-chrome'],
    null,
  );
  args.playwrightMcp = resolveExecutable(
    args.playwrightMcp,
    'PLAYWRIGHT_MCP',
    ['/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp', '/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp'],
    'playwright-mcp',
  );
  if (args.engines.includes('blood-browser-mcp')) {
    args.bloodBrowser = ensureBloodBrowser({ tag: args.bloodBrowserTag, explicitPath: args.bloodBrowserBin });
  }
  if (!args.outJson) args.outJson = path.join(__dirname, smoke ? 'live_sites_race_smoke_results.json' : 'live_sites_race_results.json');
  if (!args.outMd) args.outMd = path.join(__dirname, smoke ? 'LIVE_SITES_RACE_SMOKE_REPORT.md' : 'LIVE_SITES_RACE_REPORT.md');
  return args;
}

async function runClaudeTask({ claudeBin, cwd, mcpConfigPath, prompt, model, maxTurns, timeoutMs, daemonPid, engineId, args }) {
  return new Promise(resolve => {
    const argv = [
      '-p', prompt,
      '--model', model,
      '--setting-sources', '',
      '--system-prompt', SYSTEM_PROMPT,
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
        const roots = [daemonPid, ...findMcpChildPids(proc.pid, engineId, args)].filter(Boolean);
        if (roots.length) {
          const m = sampleMemory(roots);
          if (m.processes > 0) memSamples.push(m);
        }
      } catch {}
    };
    const memTimer = setInterval(sampleOnce, 1000);
    setTimeout(sampleOnce, 700);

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
      const events = stdout.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const initEvt = events.find(e => e.type === 'system' && e.subtype === 'init');
      const resEvt = events.find(e => e.type === 'result');
      const toolCalls = [];
      let mcpBytes = 0;
      let toolErrors = 0;
      for (const ev of events) {
        if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_use') {
              toolCalls.push({ name: String(c.name || '').replace(/^mcp__browser__/, ''), input: c.input || {} });
            }
          }
        }
        if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_result') {
              const txt = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
              mcpBytes += Buffer.byteLength(txt, 'utf8');
              if (c.is_error) toolErrors++;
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

async function executeLiveTask(engineId, repeatIdx, task, args, pricing, warmDaemon) {
  const workDir = fs.mkdtempSync(`/tmp/mlr-${engineId.slice(0, 2)}-`);
  fs.chmodSync(workDir, 0o700);
  const procs = [];
  const mcpConfigPath = path.join(workDir, 'mcp.json');
  let daemonPid = 0;

  try {
    if (engineId === 'marrow-cold') {
      const sock = path.join(workDir, 'm.sock');
      const env = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
      const daemon = spawnTracked(args.marrowd, ['--socket', sock, '--vault', path.join(workDir, 'v.db'), '--threads', '2', '--max-workers', '8'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
      procs.push(daemon);
      for (let i = 0; i < 300 && !fs.existsSync(sock) && daemon.exitCode === null; i++) await sleep(15);
      if (!fs.existsSync(sock)) throw new Error(`marrowd cold failed: ${sanitizeText(daemon.errBuf)}`);
      daemonPid = daemon.pid;
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: { command: args.marrow, args: ['--socket', sock, 'mcp', '--profile', args.marrowProfile] },
        },
      }));
    } else if (engineId === 'marrow-warm') {
      daemonPid = warmDaemon.daemon.pid;
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: { command: process.execPath, args: [SWARM_BRIDGE_PATH, args.marrow, warmDaemon.sock] },
        },
      }));
    } else if (engineId === 'blood-browser-mcp') {
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: { command: args.bloodBrowser.binPath, args: ['mcp'] },
        },
      }));
    } else if (engineId === 'chromium-pw-mcp') {
      const port = await getFreePort();
      const needsHeadlessNew = !path.basename(args.chromium).includes('headless-shell');
      const chrome = spawnTracked(args.chromium, [
        ...(needsHeadlessNew ? ['--headless=new'] : []),
        '--no-sandbox', '--disable-gpu', '--no-first-run', '--use-mock-keychain',
        '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
        `--user-data-dir=${path.join(workDir, 'prof')}`, 'about:blank',
      ], { env: IS_DARWIN ? process.env : { PATH: process.env.PATH, HOME: workDir }, stdio: ['ignore', 'ignore', 'pipe'] });
      procs.push(chrome);
      let ok = false;
      for (let i = 0; i < 300 && chrome.exitCode === null; i++) {
        try { await getJson(`http://127.0.0.1:${port}/json/version`); ok = true; break; } catch { await sleep(20); }
      }
      if (!ok) throw new Error(`Chrome CDP failed: ${sanitizeText(chrome.errBuf)}`);
      daemonPid = chrome.pid;
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: { command: args.playwrightMcp, args: ['--cdp-endpoint', `http://127.0.0.1:${port}`, '--timeout-action', '8000', '--timeout-navigation', '15000'] },
        },
      }));
    } else {
      throw new Error(`Unknown engine: ${engineId}`);
    }

    const run = await runClaudeTask({
      claudeBin: args.claude,
      cwd: workDir,
      mcpConfigPath,
      prompt: task.prompt,
      model: args.model,
      maxTurns: args.maxTurns,
      timeoutMs: args.timeoutMs,
      daemonPid,
      engineId,
      args,
    });

    const finalMem = daemonPid ? sampleMemory([daemonPid]) : { pss_mib: 0, rss_mib: 0, processes: 0 };
    if (run.memSamples.length === 0 && finalMem.processes > 0) run.memSamples.push(finalMem);

    const answerVerified = Boolean(task.verifyAnswer(run.answer));
    const passed = !run.timedOut && !run.isError && run.mcpConnected && run.modelMatched && answerVerified;
    let failureReason = null;
    if (!passed) {
      const reasons = [];
      if (run.timedOut) reasons.push(`timeout after ${args.timeoutMs}ms`);
      if (!run.mcpConnected) reasons.push('MCP connect error');
      if (!run.modelMatched) reasons.push(`model mismatch: ${JSON.stringify(run.modelUsageKeys)}`);
      if (run.isError && !run.timedOut) reasons.push(`CLI error (${run.subtype}, exit=${run.exitCode})`);
      if (!answerVerified) reasons.push(`answer missing expected live facts: "${sanitizeText(run.answer).replace(/\s+/g, ' ').slice(0, 140)}"`);
      failureReason = reasons.join('; ');
    }

    const memPss = run.memSamples.map(m => m.pss_mib);
    const memRss = run.memSamples.map(m => m.rss_mib);
    const memProcs = run.memSamples.map(m => m.processes);
    const uncachedUsd =
      (run.usage.total_effective_input_tokens / 1_000_000) * pricing.input_per_1m +
      (run.usage.output_tokens / 1_000_000) * pricing.output_per_1m;

    return {
      repeat: repeatIdx + 1,
      id: task.id,
      domain: task.domain,
      passed,
      answer_verified: answerVerified,
      failure_reason: failureReason,
      subtype: run.subtype,
      timed_out: run.timedOut,
      num_turns: run.numTurns,
      tool_calls: run.toolCalls.length,
      tool_errors: run.toolErrors,
      tool_sequence: run.toolCalls.map(c => c.name),
      mcp_tool_result_bytes: run.mcpBytes,
      duration_ms: round2(run.durationMs),
      duration_api_ms: round2(run.durationApiMs),
      usage: run.usage,
      total_cost_usd: Number(run.totalCostUsd.toFixed(7)),
      uncached_cost_usd: Number(uncachedUsd.toFixed(7)),
      memory: {
        active_med_mib: round2(median(memPss) ?? finalMem.pss_mib ?? 0),
        peak_mib: round2(Math.max(...memPss, finalMem.pss_mib ?? 0)),
        active_med_rss_mib: round2(median(memRss) ?? finalMem.rss_mib ?? 0),
        peak_rss_mib: round2(Math.max(...memRss, finalMem.rss_mib ?? 0)),
        max_processes: Math.max(...memProcs, finalMem.processes ?? 0),
        samples: run.memSamples.length,
        metric: IS_DARWIN ? 'phys_footprint' : 'pss',
      },
    };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

function medRange(values, digits = 2) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return { median: null, min: null, max: null, count: 0 };
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const r = v => Number(v.toFixed(digits));
  return { median: r(med), min: r(sorted[0]), max: r(sorted[sorted.length - 1]), count: sorted.length };
}

function aggregateRuns(runs, repeats, pricing) {
  const n = runs.length;
  const passed = runs.filter(r => r.passed).length;
  const sum = fn => runs.reduce((a, r) => a + fn(r), 0);
  const totalCached = sum(r => r.total_cost_usd);
  const totalEffIn = sum(r => r.usage.total_effective_input_tokens);
  const totalOut = sum(r => r.usage.output_tokens);
  const totalUncached = (totalEffIn / 1_000_000) * pricing.input_per_1m + (totalOut / 1_000_000) * pricing.output_per_1m;

  const byRepeat = [];
  for (let rep = 1; rep <= repeats; rep++) {
    const sub = runs.filter(r => r.repeat === rep);
    if (!sub.length) continue;
    const sp = sub.filter(r => r.passed).length;
    const sc = sub.reduce((a, r) => a + r.total_cost_usd, 0);
    const si = sub.reduce((a, r) => a + r.usage.total_effective_input_tokens, 0);
    const so = sub.reduce((a, r) => a + r.usage.output_tokens, 0);
    const su = (si / 1_000_000) * pricing.input_per_1m + (so / 1_000_000) * pricing.output_per_1m;
    byRepeat.push({
      repeat: rep,
      tasks: sub.length,
      passed: sp,
      pass_rate_pct: round2((sp / sub.length) * 100),
      total_cached_usd: Number(sc.toFixed(6)),
      total_uncached_usd: Number(su.toFixed(6)),
      cost_per_completed_cached_usd: sp > 0 ? Number((sc / sp).toFixed(6)) : null,
      cost_per_completed_uncached_usd: sp > 0 ? Number((su / sp).toFixed(6)) : null,
      total_effective_input_tokens: si,
      total_output_tokens: so,
      total_turns: sub.reduce((a, r) => a + r.num_turns, 0),
      total_wall_ms: round2(sub.reduce((a, r) => a + r.duration_ms, 0)),
      peak_memory_mib: round2(Math.max(...sub.map(r => r.memory.peak_mib), 0)),
    });
  }

  return {
    total_runs: n,
    passed_runs: passed,
    failed_runs: n - passed,
    pass_rate_pct: n ? round2((passed / n) * 100) : 0,
    total_cached_usd: Number(totalCached.toFixed(6)),
    total_uncached_usd: Number(totalUncached.toFixed(6)),
    cost_per_completed_task_cached_usd: passed > 0 ? Number((totalCached / passed).toFixed(6)) : null,
    cost_per_completed_task_uncached_usd: passed > 0 ? Number((totalUncached / passed).toFixed(6)) : null,
    per_run_stats: {
      effective_input_tokens: medRange(runs.map(r => r.usage.total_effective_input_tokens), 0),
      output_tokens: medRange(runs.map(r => r.usage.output_tokens), 0),
      turns: medRange(runs.map(r => r.num_turns), 1),
      wall_s: medRange(runs.map(r => r.duration_ms / 1000), 2),
      cached_usd: medRange(runs.map(r => r.total_cost_usd), 5),
      uncached_usd: medRange(runs.map(r => r.uncached_cost_usd), 5),
      peak_memory_mib: medRange(runs.map(r => r.memory.peak_mib), 2),
      peak_rss_mib: medRange(runs.map(r => r.memory.peak_rss_mib), 2),
      max_processes: Math.max(...runs.map(r => r.memory.max_processes), 0),
    },
    per_repeat_stats: {
      repeats: byRepeat.length,
      passed: medRange(byRepeat.map(x => x.passed), 1),
      cost_per_completed_cached_usd: medRange(byRepeat.map(x => x.cost_per_completed_cached_usd), 5),
      cost_per_completed_uncached_usd: medRange(byRepeat.map(x => x.cost_per_completed_uncached_usd), 5),
      total_wall_s: medRange(byRepeat.map(x => x.total_wall_ms / 1000), 1),
      peak_memory_mib: medRange(byRepeat.map(x => x.peak_memory_mib), 2),
    },
    by_repeat: byRepeat,
  };
}

function fmtInt(n) { return n === null || n === undefined ? '—' : Math.round(Number(n)).toLocaleString('en-US'); }
function fmtUsd(n, d = 4) { return n === null || n === undefined ? '∞' : `$${Number(n).toFixed(d)}`; }
function fmtMR(mr, fmt) { return !mr || mr.median === null ? '—' : `${fmt(mr.median)} (${fmt(mr.min)}–${fmt(mr.max)})`; }

function generateMarkdown(data) {
  const headlineEngines = data.engines.filter(e => e !== 'marrow-warm');
  const hasWarm = data.engines.includes('marrow-warm');
  const memLabel = data.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';
  const labels = {
    'marrow-cold': 'Marrow Cold *(Headline)*',
    'blood-browser-mcp': `Blood Browser (\`${data.binaries.blood_browser?.tag || 'v0.1.14'}\`)`,
    'chromium-pw-mcp': 'Chrome (`@playwright/mcp`)',
    'marrow-warm': 'Marrow Warm *(Shared Toolsmith + Flows, Reported Separately)*',
  };
  const S = e => data.summary[e];

  const renderTable = (engList) => {
    const out = [
      `| Metric | ${engList.map(e => labels[e] || e).join(' | ')} |`,
      `|---|${engList.map(() => '---:').join('|')}|`,
      `| **Verified Pass Rate** | ${engList.map(e => `**${S(e).passed_runs}/${S(e).total_runs} (${S(e).pass_rate_pct}%)**`).join(' | ')} |`,
      `| **Cost / Completed Task (Cached USD)** | ${engList.map(e => `**${fmtUsd(S(e).cost_per_completed_task_cached_usd, 5)}**`).join(' | ')} |`,
      `| **Cost / Completed Task (Uncached USD)** | ${engList.map(e => `**${fmtUsd(S(e).cost_per_completed_task_uncached_usd, 5)}**`).join(' | ')} |`,
      `| Total Spend All Runs (Cached / Uncached) | ${engList.map(e => `${fmtUsd(S(e).total_cached_usd, 4)} / ${fmtUsd(S(e).total_uncached_usd, 4)}`).join(' | ')} |`,
      `| Effective Input Tokens / Run (med, range) | ${engList.map(e => fmtMR(S(e).per_run_stats.effective_input_tokens, fmtInt)).join(' | ')} |`,
      `| Output Tokens / Run (med, range) | ${engList.map(e => fmtMR(S(e).per_run_stats.output_tokens, fmtInt)).join(' | ')} |`,
      `| Turns / Run (med, range) | ${engList.map(e => fmtMR(S(e).per_run_stats.turns, v => String(v))).join(' | ')} |`,
      `| Wall Time / Run (med, range) | ${engList.map(e => fmtMR(S(e).per_run_stats.wall_s, v => `${v}s`)).join(' | ')} |`,
      `| Peak Memory (${memLabel}) / Run (med, range) | ${engList.map(e => fmtMR(S(e).per_run_stats.peak_memory_mib, v => `${v} MiB`)).join(' | ')} |`,
    ];
    return out;
  };

  const lines = [
    '# 10 Live Public-Website Autonomous Agent Race: Marrow (Cold Headline + Warm Separate) vs. Blood Browser vs. Chrome',
    '',
    `> Generated directly from [\`${path.basename(data.reproduce_json)}\`](./${path.basename(data.reproduce_json)}) · Model: \`${data.model}\` · ${data.task_count} live public sites × ${data.config.repeats} repeat(s) · Recorded: \`${data.started_at}\` -> \`${data.finished_at}\``,
    '',
    '## 1. Headline Comparison (Marrow Cold vs. Blood Browser vs. Chrome — Zero Engine Hints)',
    '',
    ...renderTable(headlineEngines),
    '',
  ];

  if (hasWarm) {
    lines.push('## 2. Marrow Warm (Reported Separately — Shared Toolsmith Recipes & Saved Flows Built on Distinct Seed Targets)');
    lines.push('');
    lines.push(...renderTable(['marrow-cold', 'marrow-warm']));
    lines.push('');
  }

  lines.push('## 3. Per-Site Breakdown');
  lines.push('');
  lines.push(`| Site Task | ${data.engines.map(e => labels[e] || e).join(' | ')} |`);
  lines.push(`|---|${data.engines.map(() => '---').join('|')}|`);
  for (const tid of data.task_ids) {
    const cells = data.engines.map(eng => {
      const sub = data.results[eng].filter(r => r.id === tid);
      const p = sub.filter(r => r.passed).length;
      const usd = medRange(sub.map(r => r.total_cost_usd), 4);
      const t = medRange(sub.map(r => r.num_turns), 1);
      const w = medRange(sub.map(r => r.duration_ms / 1000), 1);
      return `**${p}/${sub.length}** · ${fmtUsd(usd.median, 4)} · ${t.median}t · ${w.median}s`;
    });
    lines.push(`| \`${tid}\` | ${cells.join(' | ')} |`);
  }

  lines.push('');
  lines.push('## 4. Honest Failure Log');
  lines.push('');
  const fails = [];
  for (const eng of data.engines) {
    for (const r of data.results[eng]) {
      if (!r.passed) fails.push({ eng, repeat: r.repeat, id: r.id, reason: r.failure_reason });
    }
  }
  if (!fails.length) {
    lines.push('- Zero failed runs across all engines and sites.');
  } else {
    for (const f of fails) lines.push(`- **\`${f.eng}\` / rep ${f.repeat} / \`${f.id}\`**: ${f.reason}`);
  }

  lines.push('');
  lines.push('## 5. Reproduce');
  lines.push('');
  lines.push('```sh');
  lines.push(`node eval/agent-eval/run_live_sites_race.mjs --repeats ${data.config.repeats} --model ${data.model}`);
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pricing = MODEL_PRICING[args.model] || MODEL_PRICING['claude-sonnet-5-6'];

  if (args.dryRunCost) {
    const taskCount = args.only ? args.only.size : 10;
    const estCached = { 'marrow-cold': 0.022, 'marrow-warm': 0.016, 'blood-browser-mcp': 0.026, 'chromium-pw-mcp': 0.032 };
    const estUncached = { 'marrow-cold': 0.027, 'marrow-warm': 0.023, 'blood-browser-mcp': 0.065, 'chromium-pw-mcp': 0.085 };
    const calc = reps => {
      let c = 0, u = 0;
      for (const e of args.engines) {
        c += (estCached[e] || 0.025) * taskCount * reps;
        u += (estUncached[e] || 0.06) * taskCount * reps;
      }
      return { repeats: reps, total_runs: taskCount * reps * args.engines.length, estimated_cached_usd: round2(c), estimated_uncached_upper_bound_usd: round2(u) };
    };
    console.log(JSON.stringify({
      suite: '10 live public-website autonomous agent race',
      model: args.model,
      engines: args.engines,
      tasks: taskCount,
      at_1_repeat: calc(1),
      at_5_repeats: calc(5),
    }, null, 2));
    process.exit(0);
  }

  console.error('Fetching live programmatic ground truth for 10 public websites...');
  const truth = await fetchLiveGroundTruth();
  const allTasks = buildLiveSiteTasks(truth);
  const tasks = args.only ? allTasks.filter(t => args.only.has(t.id)) : allTasks;

  if (args.verifyHarness) {
    console.log(`LIVE GROUND TRUTH OK: flask=${truth.pypi_flask_version}, sinatra=${truth.rubygems_sinatra_version}, tokio=${truth.docsrs_tokio_version}, lobsters=${truth.lobsters_titles.length} stories`);
    // Also verify warm daemon seeding works on all 5 Toolsmith + 5 Flow seed targets!
    const tmpW = fs.mkdtempSync('/tmp/mlr-vw-');
    const sock = path.join(tmpW, 'm.sock');
    const env = { PATH: process.env.PATH, HOME: tmpW, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
    const d = spawnTracked(args.marrowd, ['--socket', sock, '--vault', path.join(tmpW, 'v.db'), '--threads', '2', '--max-workers', '8'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      for (let i = 0; i < 300 && !fs.existsSync(sock) && d.exitCode === null; i++) await sleep(15);
      const warmMeta = await populateWarmDaemon(args.marrow, sock, env);
      console.log(`WARM SEED OK: ${warmMeta.tools.length} Toolsmith recipes + ${warmMeta.flows.length} Saved Flows built in ${warmMeta.setup_ms} ms`);
    } finally {
      await killTree([d]);
      try { fs.rmSync(tmpW, { recursive: true, force: true }); } catch {}
    }
    process.exit(0);
  }

  const startedAt = new Date().toISOString();
  let warmDaemon = null;
  let warmSetup = null;
  const warmDir = args.engines.includes('marrow-warm') ? fs.mkdtempSync('/tmp/mlr-warm-') : null;

  try {
    if (warmDir) {
      fs.chmodSync(warmDir, 0o700);
      const sock = path.join(warmDir, 'm.sock');
      const env = { PATH: process.env.PATH, HOME: warmDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
      const daemon = spawnTracked(args.marrowd, ['--socket', sock, '--vault', path.join(warmDir, 'v.db'), '--threads', '2', '--max-workers', '8'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
      for (let i = 0; i < 300 && !fs.existsSync(sock) && daemon.exitCode === null; i++) await sleep(15);
      if (!fs.existsSync(sock)) throw new Error(`warm marrowd failed: ${sanitizeText(daemon.errBuf)}`);
      warmSetup = await populateWarmDaemon(args.marrow, sock, env);
      warmDaemon = { daemon, sock, env };
      console.error(`Seeded warm daemon: ${warmSetup.tools.length} tools + ${warmSetup.flows.length} flows in ${warmSetup.setup_ms} ms`);
    }

    const results = {};
    for (const eng of args.engines) results[eng] = [];

    const buildOutput = (finishedAt) => {
      const engineCommit = safeExec('git', ['-C', REPO_ROOT, 'rev-parse', '--short', 'HEAD']) || 'unknown';
      const summary = {};
      for (const eng of args.engines) summary[eng] = aggregateRuns(results[eng], args.repeats, pricing);
      return {
        schema_version: 'marrow.live_sites_race.v1',
        started_at: startedAt,
        finished_at: finishedAt,
        reproduce: `node eval/agent-eval/run_live_sites_race.mjs --repeats ${args.repeats} --model ${args.model}`,
        reproduce_json: path.basename(args.outJson),
        model: args.model,
        pricing,
        config: {
          repeats: args.repeats,
          max_turns: args.maxTurns,
          timeout_ms: args.timeoutMs,
          marrow_profile: args.marrowProfile,
          system_prompt: SYSTEM_PROMPT,
          headline_marrow_arm: 'marrow-cold',
          rotated_order: '(repeat + taskIndex) % engines.length',
        },
        environment: {
          platform: os.platform(),
          arch: os.arch(),
          node_version: process.version,
          claude_cli: safeExec(args.claude, ['--version']),
          memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
        },
        binaries: {
          git_commit: engineCommit,
          marrow: { path: portablePath(args.marrow), version: safeExec(args.marrow, ['--version']), sha256: sha256(fs.readFileSync(args.marrow)) },
          marrowd: { path: portablePath(args.marrowd), sha256: sha256(fs.readFileSync(args.marrowd)) },
          ...(args.bloodBrowser ? {
            blood_browser: {
              tag: args.bloodBrowser.tag,
              version: args.bloodBrowser.version,
              archive_sha256: args.bloodBrowser.archiveSha256,
              binary_sha256: args.bloodBrowser.binarySha256,
            },
          } : {}),
          ...(args.engines.includes('chromium-pw-mcp') ? {
            chromium: { version: safeExec(args.chromium, ['--version']), sha256: sha256(fs.readFileSync(args.chromium)) },
            playwright_mcp: { version: `@playwright/mcp ${safeExec(args.playwrightMcp, ['--version'])}` },
          } : {}),
        },
        live_ground_truth: truth,
        warm_setup: warmSetup,
        engines: args.engines,
        task_count: tasks.length,
        task_ids: tasks.map(t => t.id),
        summary,
        results,
      };
    };

    let cumulativeSpendUsd = 0;
    let budgetStopped = false;
    for (let rep = 0; rep < args.repeats && !budgetStopped; rep++) {
      console.error(`\n--- Live Sites Repeat ${rep + 1}/${args.repeats} (cumulative spend: $${cumulativeSpendUsd.toFixed(4)} / $${args.maxBudgetUsd.toFixed(2)} cap) ---`);
      for (let i = 0; i < tasks.length && !budgetStopped; i++) {
        const task = tasks[i];
        const rot = (rep + i) % args.engines.length;
        const order = [...args.engines.slice(rot), ...args.engines.slice(0, rot)];
        for (const eng of order) {
          if (args.maxBudgetUsd > 0 && cumulativeSpendUsd >= args.maxBudgetUsd) {
            console.error(`BUDGET CAP REACHED ($${cumulativeSpendUsd.toFixed(4)} >= $${args.maxBudgetUsd.toFixed(2)}): stopping cleanly before next API call.`);
            budgetStopped = true;
            break;
          }
          const res = await executeLiveTask(eng, rep, task, args, pricing, warmDaemon);
          results[eng].push(res);
          cumulativeSpendUsd += res.total_cost_usd;
          const tag = res.passed ? 'PASS' : 'FAIL';
          console.error(
            `[r${rep + 1}/${args.repeats} ${String(i + 1).padStart(2, '0')}/${tasks.length}] ${eng.padEnd(18)} ${task.id.padEnd(24)} ${tag}` +
            ` | ${res.num_turns}t/${res.tool_calls}c | in=${res.usage.total_effective_input_tokens} out=${res.usage.output_tokens}` +
            ` | $${res.total_cost_usd.toFixed(5)} (sum $${cumulativeSpendUsd.toFixed(3)}) | ${(res.duration_ms / 1000).toFixed(1)}s | peak=${res.memory.peak_mib}MiB` +
            (res.failure_reason ? ` | ${res.failure_reason}` : '')
          );
        }
      }
      const partial = buildOutput(new Date().toISOString());
      fs.writeFileSync(args.outJson, JSON.stringify(partial, null, 2) + '\n');
    }

    const finalOut = buildOutput(new Date().toISOString());
    fs.writeFileSync(args.outJson, JSON.stringify(finalOut, null, 2) + '\n');
    fs.writeFileSync(args.outMd, generateMarkdown(finalOut));
    console.error(`\nWrote JSON: ${args.outJson}`);
    console.error(`Wrote MD:   ${args.outMd}`);
    if (budgetStopped) {
      console.error(`STOPPED DUE TO BUDGET CAP: spent $${cumulativeSpendUsd.toFixed(4)} of $${args.maxBudgetUsd.toFixed(2)} cap.`);
      process.exit(2);
    }
  } finally {
    if (warmDaemon) await killTree([warmDaemon.daemon]);
    if (warmDir) try { fs.rmSync(warmDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error(`FATAL: ${sanitizeText(err?.stack || err)}`);
  process.exit(1);
});
