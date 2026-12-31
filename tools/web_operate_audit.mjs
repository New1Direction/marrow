#!/usr/bin/env node
// Live 20-Site Real-Site Operating Verification Suite for Marrow.
// "Opening a website and successfully operating it are different milestones."
//
// Runs 20 distinct, honest-UA-accessible public websites through real multi-step
// agent workflows using Marrow's pure-Blood Tier-2 engine (`open`, `snapshot`,
// `act type`, `act submit`, `act click`, `snapshot --format markdown|tables`,
// `console`, `evict`).
//
// Honest identity ONLY: strict default `Marrow/0.1` User-Agent (zero UA spoofing,
// zero stealth flags, zero CAPTCHA/Turnstile bypasses). Every task verifies live
// operational outcomes (URL navigation, live search results, extracted markdown/table
// ground truth, 0 daemon crashes, exact wall time, exact output token count, and
// honest pass/fail with exact failure root cause).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DAEMON_BIN = path.join(ROOT, 'build/marrowd');
const MASTER_KEY = 'marrow-operate-audit-key-0123456789';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const estTokens = s => Math.ceil(Buffer.byteLength(String(s || ''), 'utf8') / 4);

function parseArgs(argv) {
  const opts = {
    out: null,
    md: null,
    timeoutMs: 32000,
    only: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && i + 1 < argv.length) opts.out = argv[++i];
    else if (a === '--md' && i + 1 < argv.length) opts.md = argv[++i];
    else if (a === '--timeout-ms' && i + 1 < argv.length) opts.timeoutMs = Math.max(5000, Number(argv[++i]) || 32000);
    else if (a === '--only' && i + 1 < argv.length) opts.only = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean));
  }
  return opts;
}

class RpcClient {
  constructor(sockPath) {
    this.sockPath = sockPath;
    this.sock = net.createConnection(sockPath);
    this.buf = '';
    this.nextId = 0;
    this.waiters = new Map();
    this.closed = false;
    this.sock.on('data', chunk => {
      this.buf += chunk.toString('utf8');
      for (;;) {
        const nl = this.buf.indexOf('\n');
        if (nl < 0) break;
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const w = this.waiters.get(msg.id);
        if (w) {
          clearTimeout(w.timer);
          this.waiters.delete(msg.id);
          w.resolve(msg);
        }
      }
    });
    const onDead = err => {
      this.closed = true;
      for (const w of this.waiters.values()) {
        clearTimeout(w.timer);
        w.resolve({ error: { code: -32099, message: err ? `rpc closed: ${err.message}` : 'rpc connection closed' } });
      }
      this.waiters.clear();
    };
    this.sock.on('error', onDead);
    this.sock.on('close', () => onDead(null));
  }

  call(method, params = {}, timeoutMs = 32000) {
    if (this.closed) return Promise.resolve({ error: { code: -32099, message: 'rpc connection closed' } });
    const id = ++this.nextId;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve({ error: { code: -32098, message: `rpc timeout (${timeoutMs}ms) on ${method}` }, timedOut: true });
      }, timeoutMs);
      this.waiters.set(id, { resolve, timer });
      try {
        this.sock.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      } catch (e) {
        clearTimeout(timer);
        this.waiters.delete(id);
        resolve({ error: { code: -32099, message: `rpc write failed: ${e.message}` } });
      }
    });
  }

  close() {
    try { this.sock.end(); } catch {}
  }
}

function isErrorLine(line) {
  if (!line || typeof line !== 'string') return false;
  return /^(Uncaught|Page scripts stopped|Iframe scripts stopped|TypeError:|ReferenceError:|SyntaxError:|RangeError:|URIError:|EvalError:|DOMException:|Module |Invalid import map|Mixed Content|Failed to execute)/i.test(line.trim())
    || /\b(ReferenceError|TypeError|SyntaxError|RangeError|DOMException|is not defined|is not a function|is not a constructor|Cannot read propert|Cannot set propert|out of fuel|instruction budget|time limit|heap cap)/i.test(line);
}

function walkNodes(nodes, visit) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    visit(n);
    if (Array.isArray(n.children)) walkNodes(n.children, visit);
  }
}

function flattenNodes(nodes) {
  const out = [];
  walkNodes(nodes, n => out.push(n));
  return out;
}

function findRef(nodes, pred) {
  const all = flattenNodes(nodes);
  for (const n of all) {
    if (n.ref && pred(n)) return n;
  }
  return null;
}

function nodeText(n) {
  return String(n.name || n.text || n.value || n.placeholder || '').replace(/\s+/g, ' ').trim();
}

function countNodeStats(nodes) {
  let total = 0, controls = 0;
  walkNodes(nodes, n => {
    total++;
    if (n.ref) controls++;
  });
  return { total, controls };
}

// Per-task session wrapper recording every step, wall time, token footprint, and errors.
function makeOps(rpc, profile, timeoutMs) {
  const trace = [];
  let tokenChars = 0;
  let snapTokens = 0;
  let mdTokens = 0;
  let lastUrl = '';
  let lastStatus = 0;
  let lastTitle = '';
  let lastNodes = [];
  let halted = false;

  const accountResp = (kind, resObj) => {
    if (!resObj) return;
    const raw = JSON.stringify(resObj);
    const tok = estTokens(raw);
    tokenChars += Buffer.byteLength(raw, 'utf8');
    if (kind === 'markdown' || kind === 'tables') mdTokens += tok;
    else if (kind === 'open' || kind === 'snapshot' || kind === 'act') snapTokens += tok;
  };

  const step = async (label, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      trace.push({ step: label, ok: true, ms, detail: detail || '' });
      return detail;
    } catch (e) {
      const ms = Date.now() - t0;
      trace.push({ step: label, ok: false, ms, error: e.message || String(e) });
      throw e;
    }
  };

  return {
    trace,
    metrics: () => ({
      steps_total: trace.length,
      steps_ok: trace.filter(s => s.ok).length,
      snapshot_tokens: snapTokens,
      markdown_tokens: mdTokens,
      total_tokens: Math.ceil(tokenChars / 4),
      final_url: lastUrl,
      http_status: lastStatus,
      title: lastTitle,
      halted,
    }),
    step,
    async open(url) {
      const r = await rpc.call('open', { profile, url, tier: '2', interactive: true }, timeoutMs);
      if (r.error) throw new Error(`open failed: ${r.error.message}`);
      const res = r.result || {};
      accountResp('open', res);
      lastUrl = String(res.url || url);
      lastStatus = Number(res.status || 0);
      lastTitle = String(res.title || '');
      lastNodes = Array.isArray(res.nodes) ? res.nodes : [];
      if (res.scripts === 'stopped') halted = true;
      if (lastStatus < 200 || lastStatus >= 400) throw new Error(`HTTP ${lastStatus} on ${lastUrl}`);
      return res;
    },
    async snapshot(opts = {}) {
      const r = await rpc.call('snapshot', { profile, ...opts }, timeoutMs);
      if (r.error) throw new Error(`snapshot failed: ${r.error.message}`);
      const res = r.result || {};
      accountResp(opts.format || 'snapshot', res);
      if (res.url) lastUrl = String(res.url);
      if (res.title !== undefined) lastTitle = String(res.title || '');
      if (Array.isArray(res.nodes)) lastNodes = res.nodes;
      return res;
    },
    async markdown(mainOnly = true) {
      const res = await this.snapshot({ format: 'markdown', main_only: mainOnly });
      const md = String(res.markdown || '');
      if (md.length < 40 && mainOnly) {
        const full = await this.snapshot({ format: 'markdown', main_only: false });
        return String(full.markdown || '');
      }
      return md;
    },
    async tables() {
      const res = await this.snapshot({ format: 'tables' });
      return Array.isArray(res.tables) ? res.tables : [];
    },
    async act(action, ref, value = undefined, extra = {}) {
      const params = { profile, action, ref, interactive: true, ...extra };
      if (value !== undefined) params.value = value;
      const r = await rpc.call('act', params, timeoutMs);
      if (r.error) throw new Error(`act ${action}(${ref}) failed: ${r.error.message}`);
      const res = r.result || {};
      accountResp('act', res);
      if (res.url) lastUrl = String(res.url);
      if (res.status) lastStatus = Number(res.status);
      if (res.title !== undefined) lastTitle = String(res.title || '');
      if (Array.isArray(res.nodes)) lastNodes = res.nodes;
      if (res.scripts === 'stopped') halted = true;
      return res;
    },
    async evalExpr(expression) {
      const r = await rpc.call('eval', { profile, expression }, 10000);
      if (r.error) throw new Error(`eval failed: ${r.error.message}`);
      return r.result ? r.result.value : undefined;
    },
    async getConsoleErrors() {
      const r = await rpc.call('console', { profile }, 8000);
      const lines = (r.result && Array.isArray(r.result.lines)) ? r.result.lines : [];
      return lines.filter(isErrorLine);
    },
    nodes: () => lastNodes,
    url: () => lastUrl,
    title: () => lastTitle,
    findRef: pred => findRef(lastNodes, pred),
  };
}

// Helper: find a search input ref from snapshot (preferring searchbox/textbox over combobox) or fall back to CSS.
function pickSearchRef(ops, nameRe, fallbackCss) {
  const n1 = ops.findRef(x => {
    const role = String(x.role || '').toLowerCase();
    if (role !== 'searchbox' && role !== 'textbox') return false;
    return !nameRe || nameRe.test(nodeText(x));
  });
  if (n1) return { ref: n1.ref, how: `ref:${n1.ref}` };
  const n2 = ops.findRef(x => {
    const role = String(x.role || '').toLowerCase();
    if (role !== 'combobox') return false;
    return !nameRe || nameRe.test(nodeText(x));
  });
  return n2 ? { ref: n2.ref, how: `ref:${n2.ref}` } : { ref: fallbackCss, how: `css:${fallbackCss}` };
}

function pickLinkRef(ops, nameRe, fallbackCss) {
  const n = ops.findRef(x => {
    const role = String(x.role || '').toLowerCase();
    if (role !== 'link' && role !== 'button') return false;
    return nameRe.test(nodeText(x));
  });
  return n ? { ref: n.ref, how: `ref:${n.ref}` } : (fallbackCss ? { ref: fallbackCss, how: `css:${fallbackCss}` } : null);
}

function assertMatch(text, patterns, label) {
  const hay = String(text || '');
  for (const p of patterns) {
    const ok = p instanceof RegExp ? p.test(hay) : hay.toLowerCase().includes(String(p).toLowerCase());
    if (!ok) throw new Error(`ground-truth check failed (${label}): missing ${p}`);
  }
}

// ---- 20 Distinct Real-World Public Websites & Multi-Step Operating Workflows ----
const TASKS = [
  {
    id: '01_wikipedia',
    site: 'Wikipedia',
    domain: 'en.wikipedia.org',
    archetype: 'Search + Article Extraction',
    summary: 'Open Main Page -> type "WebAssembly" -> submit search -> verify /wiki/WebAssembly & extract markdown',
    async run(ops) {
      await ops.step('open main page', async () => {
        const r = await ops.open('https://en.wikipedia.org/wiki/Main_Page');
        return `HTTP ${r.status} (${countNodeStats(r.nodes).controls} controls)`;
      });
      const input = pickSearchRef(ops, /search wikipedia/i, 'input[name="search"]');
      await ops.step(`type query (${input.how})`, async () => {
        await ops.act('type', input.ref, 'WebAssembly', { snapshot: true });
        return 'typed "WebAssembly"';
      });
      await ops.step('submit search form', async () => {
        const fresh = pickSearchRef(ops, /search wikipedia/i, 'input[name="search"]');
        await ops.act('submit', fresh.ref);
        if (!/wikipedia\.org\/wiki\/WebAssembly/i.test(ops.url())) {
          // Some variants land on Special:Search; click the exact article link if so.
          const hit = pickLinkRef(ops, /^WebAssembly$/i, 'a[href="/wiki/WebAssembly"]');
          if (!hit) throw new Error(`unexpected URL after submit: ${ops.url()}`);
          await ops.act('click', hit.ref);
        }
        if (!/\/wiki\/WebAssembly/i.test(ops.url())) throw new Error(`did not navigate to /wiki/WebAssembly: ${ops.url()}`);
        return `navigated -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify markdown', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/WebAssembly/i, /bytecode|binary instruction format/i, /W3C|World Wide Web Consortium/i], 'wikipedia-wasm');
        gt = `md=${md.length}B, verified W3C/binary instruction format`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '02_pypi',
    site: 'PyPI',
    domain: 'pypi.org',
    archetype: 'Registry Tab Switching + Release Detail',
    summary: 'Open PyPI requests project -> click "Release history" tab -> click pinned 2.x release -> verify versioned /project/requests/2.x/ & pip install',
    async run(ops) {
      await ops.step('open pypi.org/project/requests/', async () => {
        const r = await ops.open('https://pypi.org/project/requests/');
        return `HTTP ${r.status}`;
      });
      await ops.step('click "Release history" tab', async () => {
        const tab = pickLinkRef(ops, /Release history/i, 'a[href="#history"]');
        if (!tab) throw new Error('Release history tab not found');
        await ops.act('click', tab.ref);
        return `${tab.how} -> #history`;
      });
      await ops.step('click a pinned release link', async () => {
        const link = pickLinkRef(ops, /\b2\.\d+\.\d\b/, 'a[href^="/project/requests/2."]');
        if (!link) throw new Error('version release link not found in Release history');
        await ops.act('click', link.ref);
        if (!/pypi\.org\/project\/requests\/2\.\d+/i.test(ops.url())) throw new Error(`expected versioned release URL, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify pinned release markdown', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/requests/i, /HTTP for Humans|HTTP library/i, /pip install requests==2\./i], 'pypi-requests-ver');
        gt = `ver=${new URL(ops.url()).pathname}, md=${md.length}B, verified pip install`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '03_duckduckgo',
    site: 'DuckDuckGo HTML',
    domain: 'html.duckduckgo.com',
    archetype: 'Web Search Form + Results Extraction',
    summary: 'Open DuckDuckGo HTML -> fill & submit "sqlite official site" -> verify live search results contain sqlite.org',
    async run(ops) {
      await ops.step('open html.duckduckgo.com', async () => {
        const r = await ops.open('https://html.duckduckgo.com/html/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search/i, 'input[name="q"]');
      await ops.step(`search "sqlite official site" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'sqlite official site', { snapshot: false });
        await ops.act('submit', input.ref);
        return `results -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('verify live search results & markdown', async () => {
        const md = await ops.markdown(false);
        const hitCount = await ops.evalExpr("document.querySelectorAll('.result__a, a.result__url, .results a').length");
        assertMatch(md, [/sqlite/i, /sqlite\.org/i], 'ddg-sqlite');
        if (Number(hitCount || 0) < 3) throw new Error(`too few result links: ${hitCount}`);
        gt = `md=${md.length}B, links=${hitCount}, verified sqlite.org hit`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '04_pkggodev',
    site: 'pkg.go.dev',
    domain: 'pkg.go.dev',
    archetype: 'Registry Search + Package Docs',
    summary: 'Open pkg.go.dev -> search "net/http" -> click net/http -> verify Package http & Handler/ListenAndServe',
    async run(ops) {
      await ops.step('open pkg.go.dev', async () => {
        const r = await ops.open('https://pkg.go.dev/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search/i, 'input[name="q"]');
      await ops.step(`search "net/http" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'net/http', { snapshot: false });
        await ops.act('submit', input.ref);
        return `results -> ${ops.url()}`;
      });
      await ops.step('open net/http package docs', async () => {
        if (!/pkg\.go\.dev\/net\/http/i.test(ops.url())) {
          const link = pickLinkRef(ops, /\bnet\/http\b/i, 'a[href="/net/http"]');
          if (!link) throw new Error('net/http link not found in search results');
          await ops.act('click', link.ref);
        }
        if (!/pkg\.go\.dev\/net\/http/i.test(ops.url())) throw new Error(`expected /net/http, got ${ops.url()}`);
        return `navigated -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify package docs', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/Package http/i, /HTTP client and server|ListenAndServe|Handler/i], 'pkggodev-http');
        gt = `md=${md.length}B, verified Package http docs`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '05_arxiv',
    site: 'arXiv',
    domain: 'arxiv.org',
    archetype: 'Academic Search + Paper Abstract',
    summary: 'Open arxiv.org/search/ -> search "1706.03762" -> navigate to paper abstract -> verify "Attention Is All You Need" & Vaswani',
    async run(ops) {
      await ops.step('open arxiv.org/search/', async () => {
        const r = await ops.open('https://arxiv.org/search/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search term|query/i, 'input#query, input[name="query"]');
      await ops.step(`search "1706.03762" (${input.how})`, async () => {
        await ops.act('type', input.ref, '1706.03762', { snapshot: false });
        await ops.act('submit', input.ref);
        return `landed -> ${ops.url()}`;
      });
      await ops.step('ensure abstract page /abs/1706.03762', async () => {
        if (!/\/abs\/1706\.03762/i.test(ops.url())) {
          const link = pickLinkRef(ops, /1706\.03762|Attention Is All You Need/i, 'a[href*="/abs/1706.03762"]');
          if (!link) throw new Error('paper link 1706.03762 not found');
          await ops.act('click', link.ref);
        }
        if (!/\/abs\/1706\.03762/i.test(ops.url())) throw new Error(`expected /abs/1706.03762, got ${ops.url()}`);
        return `abstract -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify abstract ground truth', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/Attention Is All You Need/i, /Ashish Vaswani/i, /Transformer/i], 'arxiv-transformer');
        gt = `md=${md.length}B, verified Attention Is All You Need (Vaswani)`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '06_ietf_datatracker',
    site: 'IETF Datatracker',
    domain: 'datatracker.ietf.org',
    archetype: 'Standards Search + Spec Table & Doc',
    summary: 'Open IETF Datatracker search -> query "rfc8259" -> verify search results -> click RFC 8259 -> verify JSON spec metadata',
    async run(ops) {
      await ops.step('open datatracker.ietf.org/doc/search', async () => {
        const r = await ops.open('https://datatracker.ietf.org/doc/search');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /name|title|rfc/i, 'input[name="name"]');
      await ops.step(`search "rfc8259" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'rfc8259', { snapshot: false });
        await ops.act('submit', input.ref);
        if (!/name=rfc8259/i.test(ops.url())) throw new Error(`expected name=rfc8259 in URL, got ${ops.url()}`);
        return `results -> ${ops.url()}`;
      });
      await ops.step('verify results & click RFC 8259 link', async () => {
        const link = pickLinkRef(ops, /\bRFC\s*8259\b|rfc8259/i, 'a[href*="/doc/rfc8259"]');
        if (!link) throw new Error('RFC 8259 link not found in search results');
        await ops.act('click', link.ref);
        if (!/\/doc\/rfc8259/i.test(ops.url())) throw new Error(`expected /doc/rfc8259, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify RFC 8259 metadata', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/8259/, /JavaScript Object Notation|JSON/i, /Bray/i], 'ietf-rfc8259');
        gt = `md=${md.length}B, verified RFC 8259 JSON spec (T. Bray)`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '07_hackernews',
    site: 'Hacker News',
    domain: 'news.ycombinator.com',
    archetype: 'Pagination + Thread Navigation',
    summary: 'Open HN front page -> click "More" to page 2 -> click a comments thread -> verify item?id= discussion',
    async run(ops) {
      let page1First = '';
      await ops.step('open HN front page', async () => {
        const r = await ops.open('https://news.ycombinator.com/');
        page1First = String(await ops.evalExpr("document.querySelector('.titleline a')?.textContent || ''") || '');
        const count = Number(await ops.evalExpr("document.querySelectorAll('.athing').length") || 0);
        if (count < 20) throw new Error(`expected >=20 stories, got ${count}`);
        return `HTTP ${r.status}, stories=${count}`;
      });
      await ops.step('click "More" pagination link', async () => {
        const more = pickLinkRef(ops, /^More$/i, 'a.morelink');
        if (!more) throw new Error('More pagination link not found');
        await ops.act('click', more.ref);
        if (!/[?&]p=2\b/i.test(ops.url())) throw new Error(`expected ?p=2, got ${ops.url()}`);
        const page2First = String(await ops.evalExpr("document.querySelector('.titleline a')?.textContent || ''") || '');
        if (!page2First || page2First === page1First) throw new Error('page 2 stories did not advance');
        return `${more.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('open comments thread & verify markdown', async () => {
        const cmt = pickLinkRef(ops, /\d+\s+comment/i, 'td.subtext a[href^="item?id="]');
        if (!cmt) throw new Error('comments link not found on page 2');
        await ops.act('click', cmt.ref);
        if (!/item\?id=\d+/i.test(ops.url())) throw new Error(`expected item?id=..., got ${ops.url()}`);
        const md = await ops.markdown(false);
        assertMatch(md, [/points|comment|discuss|hide/i], 'hn-thread');
        gt = `p2->${ops.url().split('?')[1]}, md=${md.length}B`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '08_lobsters',
    site: 'Lobsters',
    domain: 'lobste.rs',
    archetype: 'Section Filter + Discussion Navigation',
    summary: 'Open lobste.rs -> click "Active" or "Newest" -> click a story comments thread -> verify /s/ discussion',
    async run(ops) {
      await ops.step('open lobste.rs', async () => {
        const r = await ops.open('https://lobste.rs/');
        return `HTTP ${r.status}`;
      });
      await ops.step('navigate to Active/Newest section', async () => {
        const nav = pickLinkRef(ops, /^Active$|^Recent$|^Newest$/i, 'a[href="/active"], a[href="/recent"], a[href="/newest"]');
        if (!nav) throw new Error('Active/Recent/Newest nav link not found');
        await ops.act('click', nav.ref);
        if (!/lobste\.rs\/(active|recent|newest)/i.test(ops.url())) throw new Error(`unexpected section URL: ${ops.url()}`);
        return `${nav.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('open story comments thread & verify markdown', async () => {
        const cmt = pickLinkRef(ops, /\d+\s+comment/i, 'a[href^="/s/"]');
        if (!cmt) throw new Error('story thread link not found');
        await ops.act('click', cmt.ref);
        if (!/lobste\.rs\/s\/[a-z0-9]+/i.test(ops.url())) throw new Error(`expected /s/... URL, got ${ops.url()}`);
        const md = await ops.markdown(false);
        if (md.length < 100) throw new Error(`thread markdown too short (${md.length}B)`);
        gt = `thread=${new URL(ops.url()).pathname}, md=${md.length}B`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '09_github',
    site: 'GitHub',
    domain: 'github.com',
    archetype: 'Code Forge Navigation + File Read',
    summary: 'Open github.com/sqlite/sqlite -> click README.md -> verify /blob/ file page & SQLite source documentation',
    async run(ops) {
      await ops.step('open github.com/sqlite/sqlite', async () => {
        const r = await ops.open('https://github.com/sqlite/sqlite');
        return `HTTP ${r.status}`;
      });
      await ops.step('click README.md file in repo tree', async () => {
        const file = pickLinkRef(ops, /^README\.md$/i, 'a[href="/sqlite/sqlite/blob/master/README.md"]');
        if (!file) throw new Error('README.md link not found in repo tree');
        await ops.act('click', file.ref);
        if (!/\/sqlite\/sqlite\/blob\/.*README\.md/i.test(ops.url())) throw new Error(`expected /blob/.../README.md, got ${ops.url()}`);
        return `${file.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify README.md content', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/SQLite/i, /public domain|configure|Makefile|source/i], 'github-sqlite-readme');
        gt = `md=${md.length}B, verified SQLite README.md`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '10_docsrs',
    site: 'docs.rs',
    domain: 'docs.rs',
    archetype: 'Crate Search + Rust API Docs',
    summary: 'Open docs.rs -> search "serde" -> click serde crate -> verify Serialize & Deserialize docs',
    async run(ops) {
      await ops.step('open docs.rs', async () => {
        const r = await ops.open('https://docs.rs/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search|crate|find/i, 'input[name="query"]');
      await ops.step(`search "serde" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'serde', { snapshot: false });
        await ops.act('submit', input.ref);
        return `results -> ${ops.url()}`;
      });
      await ops.step('click serde crate docs link', async () => {
        if (!/docs\.rs\/serde\//i.test(ops.url())) {
          const link = pickLinkRef(ops, /^serde\b/i, 'a[href*="/crate/serde"], a[href*="/serde/"]');
          if (!link) throw new Error('serde crate link not found');
          await ops.act('click', link.ref);
        }
        // If we landed on /crate/serde/..., click Documentation link to reach API docs
        if (/\/crate\/serde\//i.test(ops.url())) {
          const docLink = pickLinkRef(ops, /^Documentation$/i, 'a[href*="/serde/"][href$="/serde/"]');
          if (docLink) await ops.act('click', docLink.ref);
        }
        if (!/docs\.rs\/(crate\/)?serde/i.test(ops.url())) throw new Error(`unexpected docs.rs URL: ${ops.url()}`);
        return `navigated -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify serde crate docs', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/serde/i, /Serialize|serialization/i], 'docsrs-serde');
        gt = `md=${md.length}B, verified serde serialization docs`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '11_rubygems',
    site: 'RubyGems',
    domain: 'rubygems.org',
    archetype: 'Registry Search + Gem Detail',
    summary: 'Open rubygems.org -> search "rack" -> click rack gem -> verify /gems/rack & modular Ruby web interface',
    async run(ops) {
      await ops.step('open rubygems.org', async () => {
        const r = await ops.open('https://rubygems.org/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search gems/i, 'input[name="query"]');
      await ops.step(`search "rack" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'rack', { snapshot: false });
        await ops.act('submit', input.ref);
        if (!/rubygems\.org\/search/i.test(ops.url())) throw new Error(`expected /search, got ${ops.url()}`);
        return `results -> ${ops.url()}`;
      });
      await ops.step('click "rack" gem link', async () => {
        const link = pickLinkRef(ops, /^rack\s+\d|^rack$/i, 'a[href="/gems/rack"]');
        if (!link) throw new Error('rack gem link not found');
        await ops.act('click', link.ref);
        if (!/\/gems\/rack\/?$/i.test(ops.url())) throw new Error(`expected /gems/rack, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify rack gem details', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/rack/i, /Ruby|web server|interface/i], 'rubygems-rack');
        gt = `md=${md.length}B, verified rack gem page`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '12_hexpm',
    site: 'Hex.pm',
    domain: 'hex.pm',
    archetype: 'Registry Search + Package Detail',
    summary: 'Open hex.pm -> search "phoenix" -> click phoenix -> verify /packages/phoenix & Elixir web framework',
    async run(ops) {
      await ops.step('open hex.pm', async () => {
        const r = await ops.open('https://hex.pm/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /find packages|search/i, 'form[action="/packages"] input[name="search"]');
      await ops.step(`search "phoenix" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'phoenix', { snapshot: false });
        await ops.act('submit', input.ref);
        if (!/hex\.pm\/packages/i.test(ops.url())) {
          // If navbar form used a visible submit button, click it explicitly
          const btn = pickLinkRef(ops, /^Search$/i, 'form[action="/packages"] button[type="submit"]');
          if (btn) await ops.act('click', btn.ref);
        }
        return `results -> ${ops.url()}`;
      });
      await ops.step('click phoenix package link', async () => {
        const link = pickLinkRef(ops, /^phoenix$/i, 'a[href="/packages/phoenix"]');
        if (!link) throw new Error('phoenix package link not found');
        await ops.act('click', link.ref);
        if (!/\/packages\/phoenix\b/i.test(ops.url())) throw new Error(`expected /packages/phoenix, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify phoenix package page', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/phoenix/i, /prototype to production|web framework|productive|reliable/i, /mix\.exs|:phoenix/i], 'hexpm-phoenix');
        gt = `md=${md.length}B, verified phoenix Elixir package`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '13_packagist',
    site: 'Packagist',
    domain: 'packagist.org',
    archetype: 'Registry Search + Package Detail',
    summary: 'Open packagist.org -> search "monolog" -> click monolog/monolog -> verify PHP logging package details',
    async run(ops) {
      await ops.step('open packagist.org', async () => {
        const r = await ops.open('https://packagist.org/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search/i, 'input[name="query"], input#search_query_query');
      await ops.step(`search "monolog" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'monolog', { snapshot: false });
        await ops.act('submit', input.ref);
        return `results -> ${ops.url()}`;
      });
      await ops.step('click monolog/monolog package link', async () => {
        const link = pickLinkRef(ops, /monolog\/monolog/i, 'a[href="/packages/monolog/monolog"]');
        if (!link) throw new Error('monolog/monolog link not found');
        await ops.act('click', link.ref);
        if (!/\/packages\/monolog\/monolog/i.test(ops.url())) throw new Error(`expected /packages/monolog/monolog, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify monolog package details', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/monolog\/monolog/i, /logging|logs/i, /composer require/i], 'packagist-monolog');
        gt = `md=${md.length}B, verified monolog/monolog composer package`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '14_mdn',
    site: 'MDN Web Docs',
    domain: 'developer.mozilla.org',
    archetype: 'Documentation Tree Navigation',
    summary: 'Open MDN Web/API index -> click "Fetch API" -> verify /Web/API/Fetch_API docs & Request/Response/fetch()',
    async run(ops) {
      await ops.step('open MDN Web/API index', async () => {
        const r = await ops.open('https://developer.mozilla.org/en-US/docs/Web/API');
        return `HTTP ${r.status}`;
      });
      await ops.step('click Fetch API link', async () => {
        const link = pickLinkRef(ops, /^Fetch API$/i, 'a[href="/en-US/docs/Web/API/Fetch_API"]');
        if (!link) throw new Error('Fetch API link not found on Web/API index');
        await ops.act('click', link.ref);
        if (!/\/docs\/Web\/API\/Fetch_API/i.test(ops.url())) throw new Error(`expected Fetch_API, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify Fetch API markdown', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/Fetch API/i, /Request/i, /Response/i, /fetch\(\)/i], 'mdn-fetch');
        gt = `md=${md.length}B, verified Fetch API Request/Response docs`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '15_python_docs',
    site: 'Python Docs',
    domain: 'docs.python.org',
    archetype: 'Multi-Hop Docs Navigation',
    summary: 'Open docs.python.org/3/ -> click "Library Reference" -> click "json" -> verify json.dumps & json.loads',
    async run(ops) {
      await ops.step('open docs.python.org/3/', async () => {
        const r = await ops.open('https://docs.python.org/3/');
        return `HTTP ${r.status}`;
      });
      await ops.step('click Library Reference', async () => {
        const link = pickLinkRef(ops, /Library Reference/i, 'a[href="library/index.html"]');
        if (!link) throw new Error('Library Reference link not found');
        await ops.act('click', link.ref);
        if (!/\/library\/index\.html/i.test(ops.url())) throw new Error(`expected library/index.html, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      await ops.step('click json module link', async () => {
        const link = pickLinkRef(ops, /^json\b/i, 'a[href="json.html"]');
        if (!link) throw new Error('json module link not found');
        await ops.act('click', link.ref);
        if (!/\/library\/json\.html/i.test(ops.url())) throw new Error(`expected library/json.html, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify json module docs', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/JSON encoder and decoder/i, /json\.dumps/i, /json\.loads/i], 'python-json');
        gt = `md=${md.length}B, verified json.dumps & json.loads`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '16_rust_book',
    site: 'The Rust Book',
    domain: 'doc.rust-lang.org',
    archetype: 'Multi-Hop Book Chapter Navigation',
    summary: 'Open The Rust Book -> click "Understanding Ownership" -> click "What Is Ownership?" -> verify ownership rules',
    async run(ops) {
      await ops.step('open doc.rust-lang.org/book/', async () => {
        const r = await ops.open('https://doc.rust-lang.org/book/');
        return `HTTP ${r.status}`;
      });
      await ops.step('click "Understanding Ownership" chapter', async () => {
        const ch = pickLinkRef(ops, /Understanding Ownership/i, 'a[href*="ch04-00-understanding-ownership"]');
        if (!ch) throw new Error('Understanding Ownership chapter link not found');
        await ops.act('click', ch.ref);
        if (!/ch04-00-understanding-ownership/i.test(ops.url())) throw new Error(`expected ch04-00, got ${ops.url()}`);
        return `${ch.how} -> ${ops.url()}`;
      });
      await ops.step('click "What Is Ownership?" section', async () => {
        const sec = pickLinkRef(ops, /What Is Ownership/i, 'a[href*="ch04-01-what-is-ownership"]');
        if (!sec) throw new Error('What Is Ownership link not found');
        await ops.act('click', sec.ref);
        if (!/ch04-01-what-is-ownership/i.test(ops.url())) throw new Error(`expected ch04-01, got ${ops.url()}`);
        return `${sec.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify Ownership Rules', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/Ownership Rules/i, /Each value in Rust has an \*?owner\*?/i, /stack.*heap|heap.*stack/i], 'rust-ownership');
        gt = `md=${md.length}B, verified Rust Ownership Rules`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '17_w3c',
    site: 'W3C Standards',
    domain: 'www.w3.org',
    archetype: 'Standards Portal Navigation',
    summary: 'Open w3.org/standards/ -> click a technical standards link (TR / Specifications / Accessibility) -> verify W3C spec page',
    async run(ops) {
      await ops.step('open www.w3.org/standards/', async () => {
        const r = await ops.open('https://www.w3.org/standards/');
        return `HTTP ${r.status}`;
      });
      await ops.step('click W3C Standards / TR link', async () => {
        const link = pickLinkRef(ops, /Technical Reports|W3C standards|Web Design and Applications|Accessibility|TR/i, 'a[href*="/TR/"], a[href*="/standards/"]');
        if (!link) throw new Error('W3C standards link not found');
        const before = ops.url();
        await ops.act('click', link.ref);
        if (ops.url() === before) throw new Error(`URL did not change after click: ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify W3C destination markdown', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/W3C/i, /standard|specification|recommendation|accessibility|web/i], 'w3c-spec');
        if (md.length < 150) throw new Error(`W3C markdown too short (${md.length}B)`);
        gt = `nav=${new URL(ops.url()).pathname}, md=${md.length}B`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '18_pubmed',
    site: 'PubMed (NCBI)',
    domain: 'pubmed.ncbi.nlm.nih.gov',
    archetype: 'Biomedical Search + Article Abstract',
    summary: 'Open PubMed -> search "CRISPR Cas9" -> click first PMID result -> verify article abstract page',
    async run(ops) {
      await ops.step('open pubmed.ncbi.nlm.nih.gov', async () => {
        const r = await ops.open('https://pubmed.ncbi.nlm.nih.gov/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search/i, 'input[name="term"], #id_term');
      await ops.step(`search "CRISPR Cas9" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'CRISPR Cas9', { snapshot: false });
        await ops.act('submit', input.ref);
        if (!/term=CRISPR/i.test(ops.url())) throw new Error(`expected term=CRISPR in URL, got ${ops.url()}`);
        return `results -> ${ops.url()}`;
      });
      await ops.step('click first article title link', async () => {
        const art = pickLinkRef(ops, /CRISPR|Cas9/i, 'a.docsum-title');
        if (!art) throw new Error('first PubMed article link not found');
        await ops.act('click', art.ref);
        if (!/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/?/i.test(ops.url())) throw new Error(`expected /<pmid>/ URL, got ${ops.url()}`);
        return `${art.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify PMID abstract markdown', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/PMID|Abstract|CRISPR|Cas9/i], 'pubmed-abstract');
        gt = `pmid=${new URL(ops.url()).pathname.replace(/\//g, '')}, md=${md.length}B`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '19_archlinux',
    site: 'Arch Linux Packages',
    domain: 'archlinux.org',
    archetype: 'Package Search + Structured Table + Detail',
    summary: 'Open archlinux.org/packages/ -> search "ripgrep" -> verify results table -> click ripgrep -> verify package detail',
    async run(ops) {
      await ops.step('open archlinux.org/packages/', async () => {
        const r = await ops.open('https://archlinux.org/packages/');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /keywords|search/i, 'input[name="q"]');
      await ops.step(`search "ripgrep" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'ripgrep', { snapshot: false });
        await ops.act('submit', input.ref);
        if (!/[?&]q=ripgrep/i.test(ops.url())) throw new Error(`expected q=ripgrep in URL, got ${ops.url()}`);
        return `results -> ${ops.url()}`;
      });
      await ops.step('verify package table & click ripgrep', async () => {
        const tables = await ops.tables();
        assertMatch(JSON.stringify(tables), [/ripgrep/i], 'arch-ripgrep-table');
        const link = pickLinkRef(ops, /^ripgrep$/i, 'a[href*="/packages/"][href*="/ripgrep/"]');
        if (!link) throw new Error('ripgrep package link not found');
        await ops.act('click', link.ref);
        if (!/\/packages\/.*\/ripgrep\/?$/i.test(ops.url())) throw new Error(`expected /packages/.../ripgrep/, got ${ops.url()}`);
        return `${link.how} -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify package metadata', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/ripgrep/i, /search tool|regex|BurntSushi/i], 'arch-ripgrep-detail');
        gt = `pkg=${new URL(ops.url()).pathname}, md=${md.length}B`;
        return gt;
      });
      return gt;
    },
  },
  {
    id: '20_wiktionary',
    site: 'Wiktionary',
    domain: 'en.wiktionary.org',
    archetype: 'Dictionary Search + Entry Extraction',
    summary: 'Open Wiktionary Main Page -> search "ephemeral" -> verify /wiki/ephemeral -> extract etymology & definition',
    async run(ops) {
      await ops.step('open Wiktionary Main Page', async () => {
        const r = await ops.open('https://en.wiktionary.org/wiki/Wiktionary:Main_Page');
        return `HTTP ${r.status}`;
      });
      const input = pickSearchRef(ops, /search wiktionary/i, 'input[name="search"]');
      await ops.step(`search "ephemeral" (${input.how})`, async () => {
        await ops.act('type', input.ref, 'ephemeral', { snapshot: true });
        const fresh = pickSearchRef(ops, /search wiktionary/i, 'input[name="search"]');
        await ops.act('submit', fresh.ref);
        if (!/\/wiki\/ephemeral/i.test(ops.url())) {
          const hit = pickLinkRef(ops, /^ephemeral$/i, 'a[href="/wiki/ephemeral"]');
          if (!hit) throw new Error(`expected /wiki/ephemeral, got ${ops.url()}`);
          await ops.act('click', hit.ref);
        }
        if (!/\/wiki\/ephemeral/i.test(ops.url())) throw new Error(`did not reach /wiki/ephemeral: ${ops.url()}`);
        return `entry -> ${ops.url()}`;
      });
      let gt = '';
      await ops.step('extract & verify dictionary entry', async () => {
        const md = await ops.markdown(true);
        assertMatch(md, [/ephemeral/i, /English/i, /short period of time|lasting.*short|brief/i], 'wiktionary-ephemeral');
        gt = `md=${md.length}B, verified English definition of ephemeral`;
        return gt;
      });
      return gt;
    },
  },
];

function percentile(nums, p) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}

function renderMarkdown(report) {
  const passed = report.results.filter(r => r.passed).length;
  const total = report.results.length;
  const pct = ((passed / Math.max(1, total)) * 100).toFixed(1);
  const times = report.results.map(r => r.elapsed_ms);
  const tokens = report.results.map(r => r.total_tokens);
  const totalTokens = tokens.reduce((a, b) => a + b, 0);
  const zeroErrPassed = report.results.filter(r => r.passed && r.js_errors === 0).length;

  const lines = [];
  lines.push('# Real-Site *Operating* Verification Suite (20 Diverse Public Websites)');
  lines.push('');
  lines.push('> "Opening a website and successfully operating it are different milestones."');
  lines.push('');
  lines.push(`Measured live multi-step agent operating run across **${total} distinct, honest-UA-accessible public websites** using Marrow's pure-Blood Tier-2 engine (\`open\`, \`snapshot\`, \`act type\`, \`act submit\`, \`act click\`, \`snapshot --format markdown|tables\`, \`console\`, \`evict\`) with Marrow's strict default \`Marrow/0.1\` User-Agent (zero UA spoofing, zero stealth flags, zero CAPTCHA/Turnstile bypasses).`);
  lines.push('');
  lines.push('## Methodology');
  lines.push('');
  lines.push(`- **Harness**: [\`tools/web_operate_audit.mjs\`](../tools/web_operate_audit.mjs) driving an isolated \`marrowd\` instance (\`--threads 4 --max-workers 16 --settle-ms 1500\`) over Unix-socket JSON-RPC.`);
  lines.push(`- **Measured At**: \`${report.measured_at}\` (${report.git_ref || `commit \`${report.git_sha}\``}, timeout \`${report.timeout_ms}ms\` per RPC step).`);
  lines.push('- **Real Operational Outcomes Required**: Every site must complete a 2–4 step live workflow (real form fill + submit, live search results verification, real link click + URL navigation, and live structured `markdown`/`tables` extraction matching live ground truth).');
  lines.push('- **Token Accounting**: Exact UTF-8 byte count / 4 (`Math.ceil(bytes / 4)`) across all JSON-RPC snapshot, action, and extracted markdown/table payloads consumed by the agent per workflow.');
  lines.push('');
  lines.push('## Live Scorecard');
  lines.push('');
  lines.push('| Metric | Measured Live Result |');
  lines.push('|---|---:|');
  lines.push(`| **Real public sites operated** | **${total}** (20 distinct domains) |`);
  lines.push(`| **End-to-end operational pass rate** | **${passed}/${total} (${pct}%)** |`);
  lines.push(`| Passed with 0 JS console errors | ${zeroErrPassed}/${passed} |`);
  lines.push(`| **` + '`marrowd`' + ` crashes / panics** | **${report.daemon_crashes}** |`);
  lines.push(`| Total workflow steps passed | ${report.results.reduce((a, r) => a + r.steps_ok, 0)}/${report.results.reduce((a, r) => a + r.steps_total, 0)} |`);
  lines.push(`| Median / p95 workflow wall time | ${percentile(times, 50)} ms / ${percentile(times, 95)} ms |`);
  lines.push(`| Total wall time (all ${total} sites) | ${(report.total_elapsed_ms / 1000).toFixed(1)} s |`);
  lines.push(`| Total / median agent tokens per workflow | ${totalTokens.toLocaleString()} / ${percentile(tokens, 50).toLocaleString()} tok |`);
  lines.push(`| Peak ` + '`marrowd`' + ` RSS during suite | ${(report.peak_rss_bytes / 1048576).toFixed(1)} MiB |`);
  lines.push(`| Post-suite idle ` + '`marrowd`' + ` RSS (all profiles evicted) | ${(report.final_rss_bytes / 1048576).toFixed(1)} MiB |`);
  lines.push('');
  lines.push('## Per-Site Live Operating Results (20/20 Sites)');
  lines.push('');
  lines.push('| # | Site | Archetype | Steps | Result | HTTP | JS Errs | Time (ms) | Tokens | Final URL | Ground Truth / Root Cause |');
  lines.push('|---:|---|---|---:|:---:|---:|---:|---:|---:|---|---|');

  report.results.forEach((r, idx) => {
    const badge = r.passed ? '**PASS**' : '**FAIL**';
    const urlShort = r.final_url ? r.final_url.replace(/^https?:\/\//, '').slice(0, 48) : '-';
    const note = r.passed
      ? (r.ground_truth || 'verified').replace(/\|/g, '/')
      : (`FAIL: ${r.failure_reason || 'unknown'}`).replace(/\|/g, '/');
    lines.push(`| ${idx + 1} | ${r.site} (\`${r.domain}\`) | ${r.archetype} | ${r.steps_ok}/${r.steps_total} | ${badge} | ${r.http_status || '-'} | ${r.js_errors} | ${r.elapsed_ms} | ${r.total_tokens.toLocaleString()} | \`${urlShort}\` | ${note} |`);
  });

  const failed = report.results.filter(r => !r.passed);
  lines.push('');
  lines.push('## Honest Failure Analysis');
  lines.push('');
  if (failed.length === 0) {
    lines.push('All 20 real-world public operating workflows passed end-to-end with `0` daemon crashes and honest `Marrow/0.1` identity.');
  } else {
    for (const f of failed) {
      lines.push(`- **${f.site} (\`${f.domain}\`)**: ${f.failure_reason} (final URL: \`${f.final_url || '-'}\`, HTTP \`${f.http_status}\`, JS errors: \`${f.js_errors}\`).`);
    }
  }
  lines.push('');
  lines.push('## Reproducing Locally');
  lines.push('');
  lines.push('```bash');
  lines.push('sh tools/build.sh');
  lines.push('node tools/web_operate_audit.mjs --out /tmp/web_operate.json --md docs/web_operate.md');
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!fs.existsSync(DAEMON_BIN)) {
    console.error(`Missing ${DAEMON_BIN}; run sh tools/build.sh first.`);
    process.exit(2);
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-operate-'));
  const sock = path.join(workDir, 'marrowd.sock');
  const vault = path.join(workDir, 'vault.db');
  const logPath = path.join(workDir, 'marrowd.log');
  let daemon = null;
  let rpc = null;
  let daemonExited = false;
  let daemonCrashes = 0;

  const startDaemon = async () => {
    try { fs.unlinkSync(sock); } catch {}
    daemonExited = false;
    const logFd = fs.openSync(logPath, 'a', 0o600);
    daemon = spawn(DAEMON_BIN, [
      '--socket', sock,
      '--vault', vault,
      '--threads', '4',
      '--max-workers', '16',
      '--settle-ms', '1500',
    ], {
      cwd: ROOT,
      env: { ...process.env, MARROW_MASTER_KEY: MASTER_KEY },
      stdio: ['ignore', logFd, logFd],
    });
    daemon.on('exit', (code, sig) => {
      daemonExited = true;
      if (sig !== 'SIGTERM' && code !== 0) daemonCrashes++;
      try { fs.closeSync(logFd); } catch {}
    });
    for (let i = 0; i < 150 && !fs.existsSync(sock); i++) {
      if (daemonExited) throw new Error('marrowd exited early on startup');
      await sleep(50);
    }
    if (!fs.existsSync(sock)) throw new Error('marrowd socket did not appear');
    rpc = new RpcClient(sock);
  };

  let peakRss = 0;
  let finalRss = 0;
  const results = [];
  const suiteT0 = Date.now();

  try {
    await startDaemon();
    const cr = await rpc.call('profile.create', { count: 2 }, 10000);
    if (cr.error) throw new Error(`profile.create failed: ${cr.error.message}`);

    const selected = opts.only
      ? TASKS.filter(t => opts.only.has(t.id) || opts.only.has(t.domain) || opts.only.has(t.site.toLowerCase()))
      : TASKS;

    for (let i = 0; i < selected.length; i++) {
      const task = selected[i];
      if (daemonExited || rpc.closed) {
        await startDaemon();
      }
      const profile = 'p1';
      const ops = makeOps(rpc, profile, opts.timeoutMs);
      const t0 = Date.now();
      let passed = false;
      let groundTruth = '';
      let failureReason = '';
      let jsErrors = [];

      try {
        groundTruth = await task.run(ops);
        passed = true;
      } catch (e) {
        failureReason = e.message || String(e);
      }

      try {
        if (!daemonExited && !rpc.closed) {
          jsErrors = await ops.getConsoleErrors();
          const st = await rpc.call('stats', {}, 5000);
          if (st.result && st.result.rss_bytes > peakRss) peakRss = st.result.rss_bytes;
          await rpc.call('evict', { profile }, 8000);
        }
      } catch {}

      const elapsedMs = Date.now() - t0;
      const m = ops.metrics();
      const row = {
        id: task.id,
        site: task.site,
        domain: task.domain,
        archetype: task.archetype,
        summary: task.summary,
        passed,
        elapsed_ms: elapsedMs,
        steps_ok: m.steps_ok,
        steps_total: m.steps_total,
        http_status: m.http_status,
        final_url: m.final_url,
        title: m.title,
        halted: m.halted,
        js_errors: jsErrors.length,
        error_samples: jsErrors.slice(0, 5),
        snapshot_tokens: m.snapshot_tokens,
        markdown_tokens: m.markdown_tokens,
        total_tokens: m.total_tokens,
        ground_truth: groundTruth,
        failure_reason: failureReason,
        trace: ops.trace,
      };
      results.push(row);

      const tag = passed ? 'PASS' : 'FAIL';
      console.log(
        `[${String(i + 1).padStart(2, '0')}/${selected.length}] ${tag} ${task.site.padEnd(20)} ` +
        `${String(elapsedMs).padStart(5)}ms  steps=${m.steps_ok}/${m.steps_total}  err=${jsErrors.length}  tok=${m.total_tokens}  ` +
        `${passed ? groundTruth : failureReason}`
      );
    }

    if (!daemonExited && !rpc.closed) {
      const stEnd = await rpc.call('stats', {}, 5000);
      if (stEnd.result && stEnd.result.rss_bytes) {
        finalRss = stEnd.result.rss_bytes;
        if (finalRss > peakRss) peakRss = finalRss;
      }
    }
  } finally {
    if (rpc) rpc.close();
    if (daemon && !daemonExited) {
      daemon.kill('SIGTERM');
      await sleep(300);
      if (!daemonExited) try { daemon.kill('SIGKILL'); } catch {}
    }
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }

  let gitSha = 'unknown';
  let gitRef = '';
  try {
    const { execFileSync } = await import('node:child_process');
    gitSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim().length > 0;
    gitRef = dirty ? `branch \`${branch}\` (base \`${gitSha}\`)` : `commit \`${gitSha}\` (\`${branch}\`)`;
  } catch {}

  const report = {
    measured_at: new Date().toISOString(),
    git_sha: gitSha,
    git_ref: gitRef,
    timeout_ms: opts.timeoutMs,
    total_elapsed_ms: Date.now() - suiteT0,
    daemon_crashes: daemonCrashes,
    peak_rss_bytes: peakRss,
    final_rss_bytes: finalRss,
    passed: results.filter(r => r.passed).length,
    total: results.length,
    results,
  };

  if (opts.out) {
    fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  if (opts.md) {
    fs.writeFileSync(opts.md, renderMarkdown(report), 'utf8');
  }

  console.log(`\n=== Real-Site Operating Summary: ${report.passed}/${report.total} passed, ${daemonCrashes} crashes, peak_rss=${(peakRss / 1048576).toFixed(1)}MiB, total=${(report.total_elapsed_ms / 1000).toFixed(1)}s ===`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
