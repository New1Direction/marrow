#!/usr/bin/env node
// Astra 6.3 Section 7 Infrastructure Zero-Overhead & Release Closure Audit (`tools/verify/binary_audit.mjs`).
// Compares candidate release binaries & dependency manifests against clean baseline:
//   1. Dependency closure (`package.blood` + `package.lock`): `verify` MUST reside ONLY in `test_deps`
//      with `test_only: true`, NEVER in release `deps`.
//   2. Binary hashes & sizes (unstripped + stripped if `strip` available).
//   3. ELF section sizes & build notes (`readelf -SW`, `readelf -n`).
//   4. Dynamic link symbols (`nm -D`) and `.blood_loc` source closure (`readelf -p .blood_loc`):
//      asserts ZERO verifier / `*_verify_tests.blood` / `pkg/verify` / `ReachTracker` / `try_explore`
//      / `try_conform` / personal-path leakage into normal release binaries.
//   5. Optional hot-function codegen comparison (`--base-sym-marrowd` / `--cand-sym-marrowd` built with
//      `blood build --symbols`) via `nm` + `objdump -d` on hot VM & DOM functions.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function runCmd(cmd, args) {
  try {
    return {
      ok: true,
      out: execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }),
    };
  } catch (e) {
    return {
      ok: false,
      out: (e.stdout || '').toString(),
      err: (e.stderr || e.message || '').toString(),
    };
  }
}

function parseDependencyClosure(repoDir) {
  const pkgPath = resolve(repoDir, 'package.blood');
  const lockPath = resolve(repoDir, 'package.lock');
  const pkgText = existsSync(pkgPath) ? readFileSync(pkgPath, 'utf8') : '';
  const lockText = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : '';

  const depsMatch = pkgText.match(/\bdeps:\s*\[([^\]]*)\]/s);
  const testDepsMatch = pkgText.match(/\btest_deps:\s*\[([^\]]*)\]/s);
  const extractNames = (blk) => [...(blk || '').matchAll(/name:\s*"([^"]+)"/g)].map(m => m[1]);
  const releaseDeps = extractNames(depsMatch?.[1]);
  const testDeps = extractNames(testDepsMatch?.[1]);

  // Parse LockedDep blocks from package.lock
  const locked = [];
  for (const m of lockText.matchAll(/LockedDep\s*\{([^}]*)\}/gs)) {
    const body = m[1];
    const get = (k) => body.match(new RegExp(`${k}:\\s*"([^"]+)"`))?.[1] || null;
    const testOnly = /test_only:\s*true/.test(body);
    locked.push({
      name: get('name'),
      version: get('version'),
      ref: get('ref'),
      commit: get('commit'),
      hash: get('hash'),
      path: get('path'),
      test_only: testOnly,
    });
  }

  const verifyInReleaseDeps = releaseDeps.includes('verify');
  const verifyLock = locked.find(d => d.name === 'verify') || null;
  const verifyTestOnlyLocked = verifyLock ? verifyLock.test_only === true : null;

  return {
    releaseDeps,
    testDeps,
    locked,
    verifyInReleaseDeps,
    verifyTestOnlyLocked,
    releaseClosureClean: !verifyInReleaseDeps && (verifyLock === null || verifyLock.test_only === true),
  };
}

function parseElfSections(binPath) {
  const r = runCmd('readelf', ['-SW', binPath]);
  if (!r.ok) return { available: false, error: r.err };
  const sections = {};
  for (const line of r.out.split('\n')) {
    const m = line.match(/^\s*\[\s*\d+\]\s+(\S+)\s+(\S+)\s+([0-9a-f]+)\s+([0-9a-f]+)\s+([0-9a-f]+)/i);
    if (m) {
      sections[m[1]] = {
        type: m[2],
        addr: m[3],
        offset: m[4],
        sizeBytes: parseInt(m[5], 16),
      };
    }
  }
  return { available: true, sections };
}

function readBloodLocSources(binPath) {
  const r = runCmd('readelf', ['-p', '.blood_loc', binPath]);
  if (!r.ok) return { available: false, entries: [], files: [] };
  const entries = [];
  const files = new Set();
  for (const line of r.out.split('\n')) {
    const m = line.match(/^\s*\[\s*[0-9a-f]+\]\s+(.+)$/i);
    if (!m) continue;
    const loc = m[1].trim();
    entries.push(loc);
    const colon = loc.lastIndexOf(':');
    files.add(colon > 0 ? loc.slice(0, colon) : loc);
  }
  return {
    available: true,
    entryCount: entries.length,
    files: [...files].sort(),
  };
}

function readDynSymbols(binPath) {
  const r = runCmd('nm', ['-D', '--defined-only', binPath]);
  if (!r.ok) return { available: false, symbols: [] };
  const syms = [];
  for (const line of r.out.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 3) syms.push(parts[2]);
    else if (parts.length === 2 && !/^[0-9a-f]+$/i.test(parts[0])) syms.push(parts[1]);
  }
  return { available: true, symbols: [...new Set(syms)].sort() };
}

function readNotes(binPath) {
  const r = runCmd('readelf', ['-n', binPath]);
  if (!r.ok) return null;
  const buildId = r.out.match(/Build ID:\s*([0-9a-f]+)/i)?.[1] || null;
  return { buildId, raw: r.out.trim().slice(0, 600) };
}

function measureStrippedSize(binPath) {
  const d = mkdtempSync(`${tmpdir()}/marrow-binaudit-`);
  try {
    const copy = resolve(d, 'bin');
    copyFileSync(binPath, copy);
    const st = runCmd('strip', [copy]);
    if (!st.ok) return null;
    return {
      strippedBytes: statSync(copy).size,
      strippedSha256: sha256File(copy),
    };
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

function readDynamicLibs(binPath) {
  if (process.platform === 'darwin') {
    const r = runCmd('otool', ['-L', binPath]);
    if (!r.ok) return { available: false, libs: [] };
    const libs = r.out.split('\n').slice(1).map(l => l.trim().split(/\s+/)[0]).filter(Boolean);
    return { available: true, libs };
  }
  const r = runCmd('readelf', ['-d', binPath]);
  if (!r.ok) return { available: false, libs: [] };
  const libs = [];
  for (const line of r.out.split('\n')) {
    const m = line.match(/\(NEEDED\)\s+Shared library:\s+\[([^\]]+)\]/);
    if (m) libs.push(m[1]);
  }
  return { available: true, libs };
}

function checkPureLibraryLinks(binPath) {
  const dl = readDynamicLibs(binPath);
  const forbiddenLibRx = /(libicu|coretext|harfbuzz|freetype|libskia|skia|chromium|blink|webkit|pango|cairo)/i;
  const forbiddenLibs = (dl.libs || []).filter(l => forbiddenLibRx.test(l));
  return { available: dl.available, libs: dl.libs, forbiddenLibs, pure: forbiddenLibs.length === 0 };
}

function scanForbiddenStrings(binPath) {
  // Scan raw binary bytes for forbidden verifier/personal-path substrings without printing binary output.
  const buf = readFileSync(binPath);
  const text = buf.toString('latin1');
  const checks = [
    { id: 'pkg_verify_path', rx: /pkg\/verify/g },
    { id: 'verify_tests_file', rx: /_verify_tests\.blood/g },
    { id: 'reach_tracker', rx: /ReachTracker/g },
    { id: 'try_explore', rx: /try_explore/g },
    { id: 'try_conform', rx: /try_conform/g },
    { id: 'dom_moves_parity', rx: /dom_moves_parity/g },
    { id: 'personal_users_path', rx: new RegExp('/' + 'Users/', 'g') },
    { id: 'personal_home_path', rx: new RegExp('/' + 'home/[a-zA-Z0-9._-]+/', 'g') },
  ];
  const hits = {};
  for (const c of checks) {
    const m = text.match(c.rx);
    if (m && m.length > 0) hits[c.id] = m.length;
  }
  return hits;
}

function compareHotFunctions(baseSymBin, candSymBin) {
  if (!baseSymBin || !candSymBin || !existsSync(baseSymBin) || !existsSync(candSymBin)) {
    return { available: false, reason: 'symbol-bearing binaries not supplied' };
  }
  const nmBase = runCmd('nm', ['-n', '--defined-only', baseSymBin]);
  const nmCand = runCmd('nm', ['-n', '--defined-only', candSymBin]);
  if (!nmBase.ok || !nmCand.ok) {
    return { available: false, reason: 'nm failed on symbol binaries' };
  }

  const parseSyms = (out) => {
    const set = new Set();
    for (const line of out.split('\n')) {
      const m = line.match(/^[0-9a-f]+\s+[tT]\s+(\S+)$/);
      if (m) set.add(m[1]);
    }
    return set;
  };
  const bSyms = parseSyms(nmBase.out);
  const cSyms = parseSyms(nmCand.out);
  const addedTextSyms = [...cSyms].filter(s => !bSyms.has(s)).sort();
  const removedTextSyms = [...bSyms].filter(s => !cSyms.has(s)).sort();
  const forbiddenAdded = addedTextSyms.filter(s => /verify|ReachTracker|try_explore|try_conform/i.test(s));

  // Match key hot functions in VM IC, DOM tree, and BootSnap
  const hotPatterns = [
    /ic_check_get_entry/,
    /ic_poly_get/,
    /ic_poly_set/,
    /ic_get_slow/,
    /Vm\.run\$/,
    /Dom\.insert\$/,
    /Dom\.detach\$/,
    /boot_snap/,
    /prelude_boot/,
  ];
  const normalizeAsm = (asm) => asm
    .split('\n')
    .filter(l => /^\s*[0-9a-f]+:\s+[0-9a-f]+\s+/.test(l))
    .map(l => l
      .replace(/^\s*[0-9a-f]+:\s+[0-9a-f]+\s+/, '')
      .replace(/<[^>]+>/g, '<SYM>')
      .replace(/\b0x[0-9a-f]+\b/gi, '0xADDR')
      .replace(/(\b(?:b|bl|b\.\w+|cbz|cbnz|tbz|tbnz|adr|adrp)\s+[^,\n]*,?\s*)[0-9a-f]{4,}\b/gi, '$1ADDR')
      .replace(/\/\/.*$/, '')
      .replace(/\s+/g, ' ')
      .trim());

  const hotComparisons = [];
  for (const pat of hotPatterns) {
    const matched = [...cSyms].filter(s => pat.test(s) && bSyms.has(s)).sort().slice(0, 3);
    for (const sym of matched) {
      const dBase = runCmd('objdump', ['-d', `--disassemble=${sym}`, baseSymBin]);
      const dCand = runCmd('objdump', ['-d', `--disassemble=${sym}`, candSymBin]);
      if (!dBase.ok || !dCand.ok) continue;
      const insBase = normalizeAsm(dBase.out);
      const insCand = normalizeAsm(dCand.out);
      const identical = insBase.length === insCand.length && insBase.every((x, i) => x === insCand[i]);
      hotComparisons.push({
        symbol: sym,
        baseInstructions: insBase.length,
        candInstructions: insCand.length,
        normalizedCodegenIdentical: identical,
      });
    }
  }

  return {
    available: true,
    baseTextSymbolCount: bSyms.size,
    candTextSymbolCount: cSyms.size,
    addedTextSymbolCount: addedTextSyms.length,
    removedTextSymbolCount: removedTextSyms.length,
    addedTextSymbolsSample: addedTextSyms.slice(0, 30),
    removedTextSymbolsSample: removedTextSyms.slice(0, 30),
    forbiddenAddedSymbols: forbiddenAdded,
    hotFunctionCodegen: hotComparisons,
  };
}

function compareBinaryPair(name, basePath, candPath) {
  const bHash = sha256File(basePath);
  const cHash = sha256File(candPath);
  const bSize = statSync(basePath).size;
  const cSize = statSync(candPath).size;
  const bStrip = measureStrippedSize(basePath);
  const cStrip = measureStrippedSize(candPath);
  const bSec = parseElfSections(basePath);
  const cSec = parseElfSections(candPath);
  const bLoc = readBloodLocSources(basePath);
  const cLoc = readBloodLocSources(candPath);
  const bDyn = readDynSymbols(basePath);
  const cDyn = readDynSymbols(candPath);
  const bNotes = readNotes(basePath);
  const cNotes = readNotes(candPath);
  const bForb = scanForbiddenStrings(basePath);
  const cForb = scanForbiddenStrings(candPath);
  const cPurity = checkPureLibraryLinks(candPath);

  const sectionDiffs = {};
  if (bSec.available && cSec.available) {
    const names = new Set([...Object.keys(bSec.sections), ...Object.keys(cSec.sections)]);
    for (const sn of [...names].sort()) {
      const bs = bSec.sections[sn]?.sizeBytes ?? null;
      const cs = cSec.sections[sn]?.sizeBytes ?? null;
      if (bs !== cs) {
        sectionDiffs[sn] = { baseBytes: bs, candBytes: cs, deltaBytes: (cs ?? 0) - (bs ?? 0) };
      }
    }
  }

  const bFileSet = new Set(bLoc.files || []);
  const cFileSet = new Set(cLoc.files || []);
  const addedSourceFiles = [...cFileSet].filter(f => !bFileSet.has(f)).sort();
  const removedSourceFiles = [...bFileSet].filter(f => !cFileSet.has(f)).sort();
  const verifySourceLeaks = [...cFileSet].filter(f => /verify|pkg\/verify/i.test(f));

  const bDynSet = new Set(bDyn.symbols || []);
  const cDynSet = new Set(cDyn.symbols || []);
  const addedDynSyms = [...cDynSet].filter(s => !bDynSet.has(s)).sort();
  const removedDynSyms = [...bDynSet].filter(s => !cDynSet.has(s)).sort();

  const newForbiddenHits = {};
  for (const [k, v] of Object.entries(cForb)) {
    if (v > (bForb[k] || 0)) newForbiddenHits[k] = { base: bForb[k] || 0, cand: v };
  }

  return {
    name,
    byteIdentical: bHash === cHash,
    base: {
      path: basePath,
      sha256: bHash,
      bytes: bSize,
      stripped: bStrip,
      buildId: bNotes?.buildId || null,
      bloodLocFilesCount: (bLoc.files || []).length,
    },
    candidate: {
      path: candPath,
      sha256: cHash,
      bytes: cSize,
      stripped: cStrip,
      buildId: cNotes?.buildId || null,
      bloodLocFilesCount: (cLoc.files || []).length,
    },
    deltaBytes: cSize - bSize,
    sectionSizeDiffs: sectionDiffs,
    bloodLocDiff: {
      addedFiles: addedSourceFiles,
      removedFiles: removedSourceFiles,
      verifySourceLeaks,
    },
    dynSymDiff: {
      added: addedDynSyms,
      removed: removedDynSyms,
    },
    forbiddenStringHits: cForb,
    newForbiddenStringHits: newForbiddenHits,
    dynamicLinkPurity: cPurity,
    zeroVerifierLeakage: verifySourceLeaks.length === 0 && Object.keys(newForbiddenHits).length === 0 && cPurity.pure,
  };
}

function parseArgs(argv) {
  const opts = {
    baseDir: null,
    candDir: resolve('.'),
    baseMarrow: null,
    baseMarrowd: null,
    candMarrow: null,
    candMarrowd: null,
    baseSymMarrowd: null,
    candSymMarrowd: null,
    requireByteIdentical: false,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base-dir') opts.baseDir = resolve(argv[++i]);
    else if (a === '--cand-dir') opts.candDir = resolve(argv[++i]);
    else if (a === '--base-marrow') opts.baseMarrow = resolve(argv[++i]);
    else if (a === '--base-marrowd') opts.baseMarrowd = resolve(argv[++i]);
    else if (a === '--cand-marrow') opts.candMarrow = resolve(argv[++i]);
    else if (a === '--cand-marrowd') opts.candMarrowd = resolve(argv[++i]);
    else if (a === '--base-sym-marrowd') opts.baseSymMarrowd = resolve(argv[++i]);
    else if (a === '--cand-sym-marrowd') opts.candSymMarrowd = resolve(argv[++i]);
    else if (a === '--require-byte-identical') opts.requireByteIdentical = true;
    else if (a === '--out') opts.out = resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.baseMarrow && opts.baseDir) opts.baseMarrow = resolve(opts.baseDir, 'build/marrow');
  if (!opts.baseMarrowd && opts.baseDir) opts.baseMarrowd = resolve(opts.baseDir, 'build/marrowd');
  if (!opts.candMarrow) opts.candMarrow = resolve(opts.candDir, 'build/marrow');
  if (!opts.candMarrowd) opts.candMarrowd = resolve(opts.candDir, 'build/marrowd');
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  for (const [label, p] of [
    ['base marrow', opts.baseMarrow],
    ['base marrowd', opts.baseMarrowd],
    ['cand marrow', opts.candMarrow],
    ['cand marrowd', opts.candMarrowd],
  ]) {
    if (!p || !existsSync(p)) {
      console.error(`BLOCKED: missing ${label} binary: ${p}`);
      process.exit(3);
    }
  }

  const baseClosure = opts.baseDir ? parseDependencyClosure(opts.baseDir) : null;
  const candClosure = parseDependencyClosure(opts.candDir);
  const marrowCmp = compareBinaryPair('marrow', opts.baseMarrow, opts.candMarrow);
  const marrowdCmp = compareBinaryPair('marrowd', opts.baseMarrowd, opts.candMarrowd);
  const hotCodegen = compareHotFunctions(opts.baseSymMarrowd, opts.candSymMarrowd);

  const zeroVerifierLeakage =
    candClosure.releaseClosureClean &&
    marrowCmp.zeroVerifierLeakage &&
    marrowdCmp.zeroVerifierLeakage &&
    (!hotCodegen.available || hotCodegen.forbiddenAddedSymbols.length === 0);

  const byteIdenticalOk = !opts.requireByteIdentical || (marrowCmp.byteIdentical && marrowdCmp.byteIdentical);
  const pass = zeroVerifierLeakage && byteIdenticalOk;

  const report = {
    schemaVersion: 'marrow.verify.binary_audit.v1',
    timestamp: new Date().toISOString(),
    pass,
    zeroVerifierLeakage,
    testOnlyDep: candClosure.releaseClosureClean && candClosure.verifyTestOnlyLocked === true,
    requireByteIdentical: opts.requireByteIdentical,
    dependencyClosure: {
      base: baseClosure,
      candidate: candClosure,
    },
    binaries: {
      marrow: marrowCmp,
      marrowd: marrowdCmp,
    },
    hotCodegen,
  };

  if (opts.out) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
  }

  console.log(JSON.stringify({
    pass: report.pass,
    zeroVerifierLeakage: report.zeroVerifierLeakage,
    testOnlyDep: report.testOnlyDep,
    marrowByteIdentical: marrowCmp.byteIdentical,
    marrowDeltaBytes: marrowCmp.deltaBytes,
    marrowdByteIdentical: marrowdCmp.byteIdentical,
    marrowdDeltaBytes: marrowdCmp.deltaBytes,
    marrowdSectionDiffs: marrowdCmp.sectionSizeDiffs,
    marrowdAddedSources: marrowdCmp.bloodLocDiff.addedFiles,
    marrowdVerifyLeaks: marrowdCmp.bloodLocDiff.verifySourceLeaks,
    marrowdNewForbiddenStrings: marrowdCmp.newForbiddenStringHits,
    hotCodegenAvailable: hotCodegen.available,
    hotFunctionSummary: hotCodegen.hotFunctionCodegen || [],
  }, null, 2));

  process.exit(pass ? 0 : 1);
}

main();
