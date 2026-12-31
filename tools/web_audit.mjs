#!/usr/bin/env node
// Honest automated 250-site real-world open-web compatibility audit for Marrow.
// Preserves the original 50 public sites (#1..#50) and Phase 8 cohort (#51..#100) intact
// for exact apples-to-apples comparison, and adds 150 diverse public sites (#101..#250).
// Uses Marrow's honest default `Marrow/0.1` User-Agent (zero UA spoofing, zero CAPTCHA/challenge bypasses).
// Records HTTP status, challenge flags, DOM readiness, console errors, and missing Web API buckets.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MARROW_BIN = path.join(ROOT, 'build/marrow');
const DAEMON_BIN = path.join(ROOT, 'build/marrowd');
const MASTER_KEY = 'marrow-openweb-audit-key-0123456789';

const SITES = [
  // 1. News & Media (7)
  { category: 'News & Media', url: 'https://news.ycombinator.com/' },
  { category: 'News & Media', url: 'https://lobste.rs/' },
  { category: 'News & Media', url: 'https://www.npr.org/' },
  { category: 'News & Media', url: 'https://www.bbc.com/news' },
  { category: 'News & Media', url: 'https://www.theguardian.com/international' },
  { category: 'News & Media', url: 'https://apnews.com/' },
  { category: 'News & Media', url: 'https://arstechnica.com/' },

  // 2. Developer Docs & References (7)
  { category: 'Developer Docs', url: 'https://developer.mozilla.org/en-US/' },
  { category: 'Developer Docs', url: 'https://docs.python.org/3/' },
  { category: 'Developer Docs', url: 'https://doc.rust-lang.org/book/' },
  { category: 'Developer Docs', url: 'https://nodejs.org/en' },
  { category: 'Developer Docs', url: 'https://go.dev/' },
  { category: 'Developer Docs', url: 'https://www.typescriptlang.org/' },
  { category: 'Developer Docs', url: 'https://sqlite.org/' },

  // 3. Package Registries (6)
  { category: 'Registries', url: 'https://pypi.org/' },
  { category: 'Registries', url: 'https://crates.io/' },
  { category: 'Registries', url: 'https://www.npmjs.com/' },
  { category: 'Registries', url: 'https://pkg.go.dev/' },
  { category: 'Registries', url: 'https://rubygems.org/' },
  { category: 'Registries', url: 'https://packagist.org/' },

  // 4. OSS Repos & Forges (6)
  { category: 'OSS Forges', url: 'https://github.com/torvalds/linux' },
  { category: 'OSS Forges', url: 'https://gitlab.com/explore' },
  { category: 'OSS Forges', url: 'https://codeberg.org/' },
  { category: 'OSS Forges', url: 'https://sr.ht/' },
  { category: 'OSS Forges', url: 'https://www.kernel.org/' },
  { category: 'OSS Forges', url: 'https://brew.sh/' },

  // 5. Web Frameworks & Tooling (6)
  { category: 'Frameworks', url: 'https://react.dev/' },
  { category: 'Frameworks', url: 'https://vuejs.org/' },
  { category: 'Frameworks', url: 'https://svelte.dev/' },
  { category: 'Frameworks', url: 'https://nextjs.org/' },
  { category: 'Frameworks', url: 'https://astro.build/' },
  { category: 'Frameworks', url: 'https://tailwindcss.com/' },

  // 6. Encyclopedia, Standards & Government (6)
  { category: 'Gov & Reference', url: 'https://en.wikipedia.org/wiki/WebAssembly' },
  { category: 'Gov & Reference', url: 'https://www.w3.org/' },
  { category: 'Gov & Reference', url: 'https://www.iana.org/' },
  { category: 'Gov & Reference', url: 'https://www.rfc-editor.org/' },
  { category: 'Gov & Reference', url: 'https://www.nasa.gov/' },
  { category: 'Gov & Reference', url: 'https://www.weather.gov/' },

  // 7. Blogs, Essays & Communities (6)
  { category: 'Blogs & Community', url: 'https://jvns.ca/' },
  { category: 'Blogs & Community', url: 'https://simonwillison.net/' },
  { category: 'Blogs & Community', url: 'https://martinfowler.com/' },
  { category: 'Blogs & Community', url: 'https://danluu.com/' },
  { category: 'Blogs & Community', url: 'https://dev.to/' },
  { category: 'Blogs & Community', url: 'https://stackoverflow.com/questions' },

  // 8. Retail, SaaS & Marketing (6)
  { category: 'SaaS & Marketing', url: 'https://stripe.com/' },
  { category: 'SaaS & Marketing', url: 'https://linear.app/' },
  { category: 'SaaS & Marketing', url: 'https://vercel.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.cloudflare.com/' },
  { category: 'SaaS & Marketing', url: 'https://supabase.com/' },
  { category: 'SaaS & Marketing', url: 'https://fly.io/' },

  // ---- Expanded Cohort (#51..#100) ----

  // 9. SaaS & Dev Docs (10)
  { category: 'SaaS & Dev Docs', url: 'https://docs.github.com/en' },
  { category: 'SaaS & Dev Docs', url: 'https://docs.docker.com/' },
  { category: 'SaaS & Dev Docs', url: 'https://kubernetes.io/' },
  { category: 'SaaS & Dev Docs', url: 'https://vite.dev/' },
  { category: 'SaaS & Dev Docs', url: 'https://esbuild.github.io/' },
  { category: 'SaaS & Dev Docs', url: 'https://bun.sh/' },
  { category: 'SaaS & Dev Docs', url: 'https://deno.com/' },
  { category: 'SaaS & Dev Docs', url: 'https://redis.io/' },
  { category: 'SaaS & Dev Docs', url: 'https://www.postgresql.org/' },
  { category: 'SaaS & Dev Docs', url: 'https://webpack.js.org/' },

  // 10. E-Commerce & Retail (7)
  { category: 'E-Commerce & Retail', url: 'https://www.shopify.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.ebay.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.etsy.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.ikea.com/us/en/' },
  { category: 'E-Commerce & Retail', url: 'https://bandcamp.com/' },
  { category: 'E-Commerce & Retail', url: 'https://bookshop.org/' },
  { category: 'E-Commerce & Retail', url: 'https://www.target.com/' },

  // 11. Global News & Science Media (7)
  { category: 'News & Media', url: 'https://www.theverge.com/' },
  { category: 'News & Media', url: 'https://techcrunch.com/' },
  { category: 'News & Media', url: 'https://www.wired.com/' },
  { category: 'News & Media', url: 'https://www.aljazeera.com/' },
  { category: 'News & Media', url: 'https://www.nature.com/' },
  { category: 'News & Media', url: 'https://www.economist.com/' },
  { category: 'News & Media', url: 'https://www.reuters.com/' },

  // 12. Developer Tools & Cloud (7)
  { category: 'Dev Tools & Cloud', url: 'https://sentry.io/' },
  { category: 'Dev Tools & Cloud', url: 'https://render.com/' },
  { category: 'Dev Tools & Cloud', url: 'https://railway.com/' },
  { category: 'Dev Tools & Cloud', url: 'https://neon.tech/' },
  { category: 'Dev Tools & Cloud', url: 'https://www.figma.com/' },
  { category: 'Dev Tools & Cloud', url: 'https://www.notion.so/' },
  { category: 'Dev Tools & Cloud', url: 'https://planetscale.com/' },

  // 13. Science, Gov & Education (7)
  { category: 'Science & Gov', url: 'https://arxiv.org/' },
  { category: 'Science & Gov', url: 'https://pubmed.ncbi.nlm.nih.gov/' },
  { category: 'Science & Gov', url: 'https://www.nih.gov/' },
  { category: 'Science & Gov', url: 'https://www.noaa.gov/' },
  { category: 'Science & Gov', url: 'https://ocw.mit.edu/' },
  { category: 'Science & Gov', url: 'https://www.khanacademy.org/' },
  { category: 'Science & Gov', url: 'https://archive.org/' },

  // 14. Open-Source Communities (6)
  { category: 'OSS Communities', url: 'https://www.mozilla.org/en-US/' },
  { category: 'OSS Communities', url: 'https://www.debian.org/' },
  { category: 'OSS Communities', url: 'https://archlinux.org/' },
  { category: 'OSS Communities', url: 'https://www.python.org/' },
  { category: 'OSS Communities', url: 'https://www.rust-lang.org/' },
  { category: 'OSS Communities', url: 'https://www.gnu.org/' },

  // 15. Framework Demos & Web Components (6)
  { category: 'Frameworks', url: 'https://lit.dev/' },
  { category: 'Frameworks', url: 'https://www.solidjs.com/' },
  { category: 'Frameworks', url: 'https://htmx.org/' },
  { category: 'Frameworks', url: 'https://preactjs.com/' },
  { category: 'Frameworks', url: 'https://alpinejs.dev/' },
  { category: 'Frameworks', url: 'https://qwik.dev/' },

  // ---- Expanded Cohort C (#101..#250) ----

  // 16. Developer Docs & Registries (15)
  { category: 'Developer Docs & Registries', url: 'https://docs.rs/' },
  { category: 'Developer Docs & Registries', url: 'https://hex.pm/' },
  { category: 'Developer Docs & Registries', url: 'https://www.nuget.org/' },
  { category: 'Developer Docs & Registries', url: 'https://central.sonatype.com/' },
  { category: 'Developer Docs & Registries', url: 'https://pub.dev/' },
  { category: 'Developer Docs & Registries', url: 'https://jsr.io/' },
  { category: 'Developer Docs & Registries', url: 'https://hub.docker.com/' },
  { category: 'Developer Docs & Registries', url: 'https://docs.npmjs.com/' },
  { category: 'Developer Docs & Registries', url: 'https://git-scm.com/doc' },
  { category: 'Developer Docs & Registries', url: 'https://llvm.org/docs/' },
  { category: 'Developer Docs & Registries', url: 'https://duckdb.org/docs/' },
  { category: 'Developer Docs & Registries', url: 'https://clickhouse.com/docs' },
  { category: 'Developer Docs & Registries', url: 'https://graphql.org/learn/' },
  { category: 'Developer Docs & Registries', url: 'https://opentelemetry.io/docs/' },
  { category: 'Developer Docs & Registries', url: 'https://cmake.org/documentation/' },

  // 17. Cloud & AI Platforms (15)
  { category: 'Cloud & AI', url: 'https://huggingface.co/' },
  { category: 'Cloud & AI', url: 'https://openai.com/' },
  { category: 'Cloud & AI', url: 'https://www.anthropic.com/' },
  { category: 'Cloud & AI', url: 'https://deepmind.google/' },
  { category: 'Cloud & AI', url: 'https://aws.amazon.com/' },
  { category: 'Cloud & AI', url: 'https://cloud.google.com/' },
  { category: 'Cloud & AI', url: 'https://azure.microsoft.com/en-us/' },
  { category: 'Cloud & AI', url: 'https://www.digitalocean.com/' },
  { category: 'Cloud & AI', url: 'https://www.hetzner.com/' },
  { category: 'Cloud & AI', url: 'https://modal.com/' },
  { category: 'Cloud & AI', url: 'https://replicate.com/' },
  { category: 'Cloud & AI', url: 'https://ollama.com/' },
  { category: 'Cloud & AI', url: 'https://www.databricks.com/' },
  { category: 'Cloud & AI', url: 'https://www.snowflake.com/en/' },
  { category: 'Cloud & AI', url: 'https://www.netlify.com/' },

  // 18. SaaS Marketing & Apps (15)
  { category: 'SaaS & Marketing', url: 'https://slack.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.dropbox.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.atlassian.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.datadoghq.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.twilio.com/en-us' },
  { category: 'SaaS & Marketing', url: 'https://www.postman.com/' },
  { category: 'SaaS & Marketing', url: 'https://posthog.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.raycast.com/' },
  { category: 'SaaS & Marketing', url: 'https://resend.com/' },
  { category: 'SaaS & Marketing', url: 'https://clerk.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.airtable.com/' },
  { category: 'SaaS & Marketing', url: 'https://miro.com/' },
  { category: 'SaaS & Marketing', url: 'https://www.canva.com/' },
  { category: 'SaaS & Marketing', url: 'https://calendly.com/' },
  { category: 'SaaS & Marketing', url: 'https://1password.com/' },

  // 19. Web Frameworks & Tooling (15)
  { category: 'Frameworks', url: 'https://angular.dev/' },
  { category: 'Frameworks', url: 'https://nuxt.com/' },
  { category: 'Frameworks', url: 'https://remix.run/' },
  { category: 'Frameworks', url: 'https://emberjs.com/' },
  { category: 'Frameworks', url: 'https://www.djangoproject.com/' },
  { category: 'Frameworks', url: 'https://rubyonrails.org/' },
  { category: 'Frameworks', url: 'https://laravel.com/' },
  { category: 'Frameworks', url: 'https://fastapi.tiangolo.com/' },
  { category: 'Frameworks', url: 'https://spring.io/' },
  { category: 'Frameworks', url: 'https://phoenixframework.org/' },
  { category: 'Frameworks', url: 'https://playwright.dev/' },
  { category: 'Frameworks', url: 'https://vitest.dev/' },
  { category: 'Frameworks', url: 'https://storybook.js.org/' },
  { category: 'Frameworks', url: 'https://threejs.org/' },
  { category: 'Frameworks', url: 'https://d3js.org/' },

  // 20. E-Commerce & Catalogs (15)
  { category: 'E-Commerce & Retail', url: 'https://www.amazon.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.walmart.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.bestbuy.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.newegg.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.adafruit.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.sparkfun.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.bhphotovideo.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.rei.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.patagonia.com/home/' },
  { category: 'E-Commerce & Retail', url: 'https://www.nike.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.lego.com/en-us' },
  { category: 'E-Commerce & Retail', url: 'https://www.apple.com/' },
  { category: 'E-Commerce & Retail', url: 'https://store.steampowered.com/' },
  { category: 'E-Commerce & Retail', url: 'https://www.gog.com/en/' },
  { category: 'E-Commerce & Retail', url: 'https://www.microcenter.com/' },

  // 21. News & Publishing (15)
  { category: 'News & Media', url: 'https://www.nytimes.com/' },
  { category: 'News & Media', url: 'https://www.washingtonpost.com/' },
  { category: 'News & Media', url: 'https://www.cnn.com/' },
  { category: 'News & Media', url: 'https://www.bloomberg.com/' },
  { category: 'News & Media', url: 'https://www.ft.com/' },
  { category: 'News & Media', url: 'https://www.theatlantic.com/' },
  { category: 'News & Media', url: 'https://www.newyorker.com/' },
  { category: 'News & Media', url: 'https://www.scientificamerican.com/' },
  { category: 'News & Media', url: 'https://www.quantamagazine.org/' },
  { category: 'News & Media', url: 'https://spectrum.ieee.org/' },
  { category: 'News & Media', url: 'https://www.technologyreview.com/' },
  { category: 'News & Media', url: 'https://www.dw.com/en/top-stories/s-9097' },
  { category: 'News & Media', url: 'https://www.abc.net.au/news' },
  { category: 'News & Media', url: 'https://www.cbc.ca/news' },
  { category: 'News & Media', url: 'https://www.propublica.org/' },

  // 22. Reference & Encyclopedias (15)
  { category: 'Reference & Encyclopedias', url: 'https://en.wiktionary.org/wiki/Wiktionary:Main_Page' },
  { category: 'Reference & Encyclopedias', url: 'https://www.wikidata.org/wiki/Wikidata:Main_Page' },
  { category: 'Reference & Encyclopedias', url: 'https://commons.wikimedia.org/wiki/Main_Page' },
  { category: 'Reference & Encyclopedias', url: 'https://www.britannica.com/' },
  { category: 'Reference & Encyclopedias', url: 'https://plato.stanford.edu/' },
  { category: 'Reference & Encyclopedias', url: 'https://mathworld.wolfram.com/' },
  { category: 'Reference & Encyclopedias', url: 'https://www.merriam-webster.com/' },
  { category: 'Reference & Encyclopedias', url: 'https://www.oed.com/' },
  { category: 'Reference & Encyclopedias', url: 'https://caniuse.com/' },
  { category: 'Reference & Encyclopedias', url: 'https://www.unicode.org/' },
  { category: 'Reference & Encyclopedias', url: 'https://tc39.es/' },
  { category: 'Reference & Encyclopedias', url: 'https://whatwg.org/' },
  { category: 'Reference & Encyclopedias', url: 'https://www.openstreetmap.org/' },
  { category: 'Reference & Encyclopedias', url: 'https://openlibrary.org/' },
  { category: 'Reference & Encyclopedias', url: 'https://www.gutenberg.org/' },

  // 23. Tech Blogs & Forums (15)
  { category: 'Blogs & Community', url: 'https://lwn.net/' },
  { category: 'Blogs & Community', url: 'https://slashdot.org/' },
  { category: 'Blogs & Community', url: 'https://www.reddit.com/' },
  { category: 'Blogs & Community', url: 'https://lemmy.world/' },
  { category: 'Blogs & Community', url: 'https://mastodon.social/explore' },
  { category: 'Blogs & Community', url: 'https://medium.com/' },
  { category: 'Blogs & Community', url: 'https://substack.com/' },
  { category: 'Blogs & Community', url: 'https://hashnode.com/' },
  { category: 'Blogs & Community', url: 'https://css-tricks.com/' },
  { category: 'Blogs & Community', url: 'https://www.smashingmagazine.com/' },
  { category: 'Blogs & Community', url: 'https://overreacted.io/' },
  { category: 'Blogs & Community', url: 'https://rachelbythebay.com/w/' },
  { category: 'Blogs & Community', url: 'https://antirez.com/latest/0' },
  { category: 'Blogs & Community', url: 'https://paulgraham.com/articles.html' },
  { category: 'Blogs & Community', url: 'https://www.joelonsoftware.com/' },

  // 24. Open-Source Project Portals (15)
  { category: 'OSS Communities', url: 'https://www.linuxfoundation.org/' },
  { category: 'OSS Communities', url: 'https://www.apache.org/' },
  { category: 'OSS Communities', url: 'https://www.cncf.io/' },
  { category: 'OSS Communities', url: 'https://www.freebsd.org/' },
  { category: 'OSS Communities', url: 'https://www.openbsd.org/' },
  { category: 'OSS Communities', url: 'https://fedoraproject.org/' },
  { category: 'OSS Communities', url: 'https://ubuntu.com/' },
  { category: 'OSS Communities', url: 'https://nixos.org/' },
  { category: 'OSS Communities', url: 'https://ziglang.org/' },
  { category: 'OSS Communities', url: 'https://www.haskell.org/' },
  { category: 'OSS Communities', url: 'https://elixir-lang.org/' },
  { category: 'OSS Communities', url: 'https://www.ruby-lang.org/en/' },
  { category: 'OSS Communities', url: 'https://www.blender.org/' },
  { category: 'OSS Communities', url: 'https://www.videolan.org/' },
  { category: 'OSS Communities', url: 'https://www.ffmpeg.org/' },

  // 25. Government & Education (15)
  { category: 'Gov & Education', url: 'https://www.usa.gov/' },
  { category: 'Gov & Education', url: 'https://www.gov.uk/' },
  { category: 'Gov & Education', url: 'https://www.cdc.gov/' },
  { category: 'Gov & Education', url: 'https://www.fda.gov/' },
  { category: 'Gov & Education', url: 'https://www.sec.gov/' },
  { category: 'Gov & Education', url: 'https://www.nist.gov/' },
  { category: 'Gov & Education', url: 'https://www.nsf.gov/' },
  { category: 'Gov & Education', url: 'https://www.mit.edu/' },
  { category: 'Gov & Education', url: 'https://www.stanford.edu/' },
  { category: 'Gov & Education', url: 'https://www.harvard.edu/' },
  { category: 'Gov & Education', url: 'https://www.berkeley.edu/' },
  { category: 'Gov & Education', url: 'https://www.ox.ac.uk/' },
  { category: 'Gov & Education', url: 'https://www.cam.ac.uk/' },
  { category: 'Gov & Education', url: 'https://ethz.ch/en.html' },
  { category: 'Gov & Education', url: 'https://www.coursera.org/' },
];

function parseArgs(argv) {
  const opts = { out: '', concurrency: 2, timeoutMs: 30000, limit: SITES.length };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (argv[i] === '--concurrency' && argv[i + 1]) opts.concurrency = Math.max(1, Math.min(12, Number(argv[++i]) || 2));
    else if (argv[i] === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Math.max(5000, Number(argv[++i]) || 30000);
    else if (argv[i] === '--limit' && argv[i + 1]) opts.limit = Math.max(1, Math.min(SITES.length, Number(argv[++i]) || SITES.length));
  }
  return opts;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function runCli(sock, args, timeoutMs = 20000) {
  return new Promise(resolve => {
    const p = spawn(MARROW_BIN, ['--socket', sock, ...args], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', killed = false;
    p.stdout.on('data', c => { out += c; });
    p.stderr.on('data', c => { err += c; });
    const t = setTimeout(() => {
      killed = true;
      try { p.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    p.on('close', code => {
      clearTimeout(t);
      let json = null, errJson = null;
      try { json = JSON.parse(out.trim()); } catch {}
      try { errJson = JSON.parse(err.trim()); } catch {}
      resolve({ code, killed, out: out.trim(), err: err.trim(), json, errJson });
    });
  });
}

function isErrorLine(line) {
  if (!line || typeof line !== 'string') return false;
  return /^(Uncaught|Page scripts stopped|Iframe scripts stopped|TypeError:|ReferenceError:|SyntaxError:|RangeError:|URIError:|EvalError:|DOMException:|Module |Invalid import map|Mixed Content|Failed to execute)/i.test(line.trim())
    || /\b(ReferenceError|TypeError|SyntaxError|RangeError|DOMException|is not defined|is not a function|is not a constructor|Cannot read propert|Cannot set propert|out of fuel|instruction budget|time limit|heap cap)/i.test(line);
}

function normalizeError(line) {
  const s = String(line || '').trim().replace(/\s+/g, ' ');
  // Strip noisy URLs / line numbers while preserving exact API/symbol name
  let m;
  if ((m = /ReferenceError:\s*([A-Za-z0-9_$.]+)\s+is not defined/i.exec(s))) {
    return `ReferenceError: ${m[1]} is not defined`;
  }
  if ((m = /TypeError:\s*([^\n(]+?)\s+is not a (function|constructor)/i.exec(s))) {
    return `TypeError: ${m[1].trim().slice(0, 80)} is not a ${m[2]}`;
  }
  if ((m = /TypeError:\s*Cannot (read|set) propert(?:y|ies) of (undefined|null)\s*\((reading|setting)\s+'([^']+)'\)/i.exec(s))) {
    return `TypeError: Cannot ${m[1]} property '${m[4]}' of ${m[2]}`;
  }
  if ((m = /TypeError:\s*cannot (read|set) property ['"]([^'"]+)['"] of (undefined|null)/i.exec(s))) {
    return `TypeError: Cannot ${m[1]} property '${m[2]}' of ${m[3]}`;
  }
  if ((m = /SyntaxError:\s*(.{1,80})/i.exec(s))) {
    return `SyntaxError: ${m[1].replace(/\s+at\s+https?:\/\/\S+.*$/i, '').trim()}`;
  }
  if ((m = /DOMException:\s*(.{1,80})/i.exec(s))) {
    return `DOMException: ${m[1].replace(/https?:\/\/\S+/g, '<url>').trim()}`;
  }
  if (/instruction budget|out of fuel|time limit/i.test(s)) return 'Script budget exceeded (time/fuel cap)';
  if (/heap cap|out of memory/i.test(s)) return 'Script heap cap exceeded';
  if (/Failed to resolve module specifier\s+['"]([^'"]+)['"]/i.test(s)) {
    return `ESM specifier resolution: ${RegExp.$1}`;
  }
  if (/Module fetch|Failed to load.*module/i.test(s)) return 'ESM module fetch/load error';
  if (/Mixed Content/i.test(s)) return 'Mixed Content blocked';
  return s.replace(/https?:\/\/[^\s'"]+/g, '<url>').slice(0, 120);
}

function extractMissingApi(line) {
  const s = String(line || '').trim();
  let m;
  if ((m = /ReferenceError:\s*([A-Za-z0-9_$.]+)\s+is not defined/i.exec(s))) return m[1];
  if ((m = /TypeError:\s*([A-Za-z0-9_$.[\]]+)\s+is not a (?:function|constructor)/i.exec(s))) return m[1];
  if ((m = /Cannot read propert(?:y|ies) of (?:undefined|null)\s*\(reading\s+'([^']+)'\)/i.exec(s))) return `.${m[1]}`;
  if ((m = /cannot read property ['"]([^'"]+)['"] of (?:undefined|null)/i.exec(s))) return `.${m[1]}`;
  return null;
}

function countNodes(nodes) {
  if (!Array.isArray(nodes)) return { total: 0, controls: 0 };
  let total = 0, controls = 0;
  const walk = arr => {
    for (const n of arr) {
      total++;
      if (n && typeof n === 'object') {
        if (n.ref) controls++;
        if (Array.isArray(n.children)) walk(n.children);
      }
    }
  };
  walk(nodes);
  return { total, controls };
}

async function auditSite(sock, profile, site, timeoutMs) {
  const t0 = Date.now();
  const res = {
    category: site.category,
    url: site.url,
    final_url: null,
    http_status: 0,
    elapsed_ms: 0,
    ok: false,
    open_error: null,
    challenge: false,
    scripts_stopped: false,
    ready_state: null,
    title: '',
    snap_nodes: 0,
    snap_controls: 0,
    body_text_len: 0,
    iframes: 0,
    dialogs: 0,
    popovers: 0,
    console_total: 0,
    error_count: 0,
    errors: [],
    missing_apis: [],
  };

  const openRes = await runCli(sock, ['open', profile, site.url, '--tier', '2'], timeoutMs);
  res.elapsed_ms = Date.now() - t0;

  if (openRes.killed) {
    res.open_error = `timeout (${timeoutMs}ms)`;
    await runCli(sock, ['evict', profile], 5000);
    return res;
  }
  if (openRes.code !== 0 || !openRes.json) {
    res.open_error = (openRes.errJson && openRes.errJson.error && openRes.errJson.error.message)
      || openRes.err || `exit ${openRes.code}`;
    await runCli(sock, ['evict', profile], 5000);
    return res;
  }

  const j = openRes.json;
  res.ok = true;
  res.final_url = j.url || site.url;
  res.http_status = Number(j.status || 0);
  res.challenge = Boolean(j.challenge);
  res.scripts_stopped = j.scripts === 'stopped';
  res.title = String(j.title || '');
  const nc = countNodes(j.nodes);
  res.snap_nodes = nc.total;
  res.snap_controls = nc.controls;

  const conRes = await runCli(sock, ['console', profile], 8000);
  if (conRes.code === 0 && conRes.json && Array.isArray(conRes.json.lines)) {
    const lines = conRes.json.lines;
    res.console_total = lines.length;
    const errs = lines.filter(isErrorLine);
    res.error_count = errs.length;
    res.errors = errs.slice(0, 30);
    const apis = new Set();
    for (const e of errs) {
      const api = extractMissingApi(e);
      if (api) apis.add(api);
    }
    res.missing_apis = [...apis];
  }

  if (!res.scripts_stopped) {
    const probeExpr = `JSON.stringify({rs:document.readyState,bl:document.body?(document.body.textContent||'').trim().length:0,ifr:document.querySelectorAll('iframe').length,dlg:document.querySelectorAll('dialog').length,pop:document.querySelectorAll('[popover]').length})`;
    const evRes = await runCli(sock, ['act', profile, 'eval', probeExpr], 8000);
    if (evRes.code === 0 && evRes.json && typeof evRes.json.value === 'string') {
      try {
        const p = JSON.parse(evRes.json.value);
        res.ready_state = p.rs || null;
        res.body_text_len = Number(p.bl || 0);
        res.iframes = Number(p.ifr || 0);
        res.dialogs = Number(p.dlg || 0);
        res.popovers = Number(p.pop || 0);
      } catch {}
    }
  } else {
    res.ready_state = 'halted';
  }

  await runCli(sock, ['evict', profile], 5000);
  return res;
}

function summarize(results) {
  const errBuckets = new Map();
  const apiBuckets = new Map();
  let http2xx = 0, http4xx5xx = 0, netFail = 0, challenges = 0, halted = 0, zeroErr2xx = 0, totalErrs = 0, sitesWithErrs = 0, readyComplete = 0;

  for (const r of results) {
    if (!r.ok) {
      netFail++;
      continue;
    }
    if (r.http_status >= 200 && r.http_status < 300) http2xx++;
    else if (r.http_status >= 400) http4xx5xx++;
    if (r.challenge) challenges++;
    if (r.scripts_stopped) halted++;
    if (r.ready_state === 'complete') readyComplete++;
    if (r.error_count === 0 && r.http_status >= 200 && r.http_status < 300 && !r.challenge && !r.scripts_stopped) zeroErr2xx++;
    if (r.error_count > 0) sitesWithErrs++;
    totalErrs += r.error_count;

    const seenBucketOnSite = new Set();
    for (const line of r.errors) {
      const b = normalizeError(line);
      let rec = errBuckets.get(b);
      if (!rec) { rec = { signature: b, total_hits: 0, sites: [] }; errBuckets.set(b, rec); }
      rec.total_hits++;
      if (!seenBucketOnSite.has(b)) {
        seenBucketOnSite.add(b);
        rec.sites.push(new URL(r.url).hostname);
      }
    }
    for (const api of r.missing_apis) {
      let rec = apiBuckets.get(api);
      if (!rec) { rec = { api, sites: [] }; apiBuckets.set(api, rec); }
      rec.sites.push(new URL(r.url).hostname);
    }
  }

  const topErrors = [...errBuckets.values()]
    .sort((a, b) => b.sites.length - a.sites.length || b.total_hits - a.total_hits);
  const topMissingApis = [...apiBuckets.values()]
    .sort((a, b) => b.sites.length - a.sites.length || a.api.localeCompare(b.api));

  return {
    total_sites: results.length,
    opened_ok: results.filter(r => r.ok).length,
    http_2xx: http2xx,
    http_4xx_5xx: http4xx5xx,
    network_or_timeout_fail: netFail,
    challenge_flagged: challenges,
    scripts_halted: halted,
    ready_complete: readyComplete,
    clean_2xx_zero_js_errors: zeroErr2xx,
    sites_with_js_errors: sitesWithErrs,
    total_js_errors: totalErrs,
    top_error_buckets: topErrors,
    top_missing_apis: topMissingApis,
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-audit-'));
  const sock = path.join(dir, 'marrowd.sock');
  const vault = path.join(dir, 'vault.db');
  const logFile = path.join(dir, 'marrowd.log');

  let proc = null;
  let logFd = null;
  let shuttingDown = false;
  let daemonAlive = false;
  let restartPromise = null;
  const daemonCrashes = [];
  const targets = SITES.slice(0, opts.limit);
  const workers = Math.min(opts.concurrency, targets.length);

  const startDaemon = async () => {
    try { fs.rmSync(sock, { force: true }); } catch {}
    try { fs.rmSync(vault, { force: true }); } catch {}
    try { fs.rmSync(`${vault}-wal`, { force: true }); } catch {}
    try { fs.rmSync(`${vault}-shm`, { force: true }); } catch {}
    if (logFd !== null) { try { fs.closeSync(logFd); } catch {} logFd = null; }
    logFd = fs.openSync(logFile, 'w', 0o600);
    proc = spawn(DAEMON_BIN, [
      '--socket', sock, '--vault', vault,
      '--threads', '4', '--max-workers', '16', '--settle-ms', '1500',
    ], {
      env: { ...process.env, MARROW_MASTER_KEY: MASTER_KEY },
      stdio: ['ignore', logFd, logFd],
    });
    const myProc = proc;
    myProc.on('exit', (code, sig) => {
      if (myProc === proc) daemonAlive = false;
      if (!shuttingDown) {
        let logTail = '';
        try { logTail = fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-40).join('\n'); } catch {}
        daemonCrashes.push({ exit_code: code, signal: sig, log_tail: logTail });
        console.error(`[DAEMON CRASH #${daemonCrashes.length}] code=${code} sig=${sig}\n${logTail}`);
      }
    });
    let ready = false;
    for (let i = 0; i < 120; i++) {
      if (fs.existsSync(sock)) { ready = true; break; }
      await sleep(50);
    }
    if (!ready) throw new Error(`marrowd failed to start: ${fs.readFileSync(logFile, 'utf8')}`);
    await sleep(50);
    const cr = await runCli(sock, ['profile', 'create', '--count', String(workers)], 10000);
    if (cr.code !== 0) throw new Error(`profile create failed: ${cr.err}`);
    daemonAlive = true;
  };

  const ensureDaemon = async () => {
    if (daemonAlive) return true;
    if (daemonCrashes.length >= 15) return false;
    if (!restartPromise) {
      restartPromise = (async () => {
        try { await startDaemon(); return true; }
        finally { restartPromise = null; }
      })();
    }
    return restartPromise;
  };

  const cleanup = async () => {
    shuttingDown = true;
    if (proc) {
      try { proc.kill('SIGTERM'); } catch {}
      await sleep(200);
      try { proc.kill('SIGKILL'); } catch {}
    }
    if (logFd !== null) { try { fs.closeSync(logFd); } catch {} }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  };

  try {
    await startDaemon();

    const results = new Array(targets.length);
    let cursor = 0;

    const runWorker = async wIdx => {
      const profile = `p${wIdx + 1}`;
      while (true) {
        const idx = cursor++;
        if (idx >= targets.length) break;
        const site = targets[idx];
        await ensureDaemon();
        const r = await auditSite(sock, profile, site, opts.timeoutMs);
        results[idx] = r;
        const tag = !r.ok ? `FAIL(${r.open_error})` : `HTTP ${r.http_status}${r.challenge ? ' [CHALLENGE]' : ''}${r.scripts_stopped ? ' [HALTED]' : ''} errs=${r.error_count} nodes=${r.snap_nodes} (${r.elapsed_ms}ms)`;
        console.error(`[${String(idx + 1).padStart(3)}/${targets.length}] ${site.url} -> ${tag}`);
      }
    };

    await Promise.all(Array.from({ length: workers }, (_, i) => runWorker(i)));
    const summary = summarize(results);
    const baseline50 = results.length >= 50 ? summarize(results.slice(0, 50)) : null;
    const baseline100 = results.length >= 100 ? summarize(results.slice(0, 100)) : null;
    const report = {
      timestamp: new Date().toISOString(),
      user_agent: 'Marrow/0.1',
      tier: 2,
      daemon_crashes: daemonCrashes.length,
      daemon_crash_logs: daemonCrashes,
      baseline_50_summary: baseline50,
      baseline_100_summary: baseline100,
      summary,
      results,
    };

    if (opts.out) {
      fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }
    console.log(JSON.stringify({ daemon_crashes: daemonCrashes.length, baseline_50_summary: baseline50, baseline_100_summary: baseline100, summary }, null, 2));
  } finally {
    await cleanup();
  }
}

main().catch(err => {
  console.error('web_audit crashed:', err);
  process.exit(1);
});
