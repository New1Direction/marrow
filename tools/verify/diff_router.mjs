#!/usr/bin/env node
// Astra 6.3 Section 8 Merge-Base Diff Router (`tools/verify/diff_router.mjs`).
// Derives affected verification suites strictly from the full merge-base diff (`git diff --name-status -M`),
// including renames (both old and new paths), deletions, generator inputs, native C files, lockfiles,
// build scripts, and oracle/gate edits via reviewed `tools/verify/contract_map.json`.
// - Keeps docs-only changes cheap (excluding executable docs/install.sh!).
// - Routes oracle/gate/budget edits to trusted self-tests + full validation (never lets candidate lower its bar).
// - Follows callers and shared dependencies transitively.
// - Routes unknown production changes to FULL validation AND blocks uncovered production behavior!
// - Strictly excludes `tools/verify_gate.sh` from its own invoked tests to prevent recursion.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function globToRegExp(glob) {
  let rx = '^';
  let i = 0;
  while (i < glob.length) {
    if (glob[i] === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        rx += '(?:.*/)?';
        i += 3;
      } else {
        rx += '.*';
        i += 2;
      }
    } else if (glob[i] === '*') {
      rx += '[^/]*';
      i += 1;
    } else if (glob[i] === '?') {
      rx += '[^/]';
      i += 1;
    } else {
      rx += glob[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  rx += '$';
  return new RegExp(rx);
}

export function matchesAny(filePath, patterns) {
  for (const pat of patterns || []) {
    if (globToRegExp(pat).test(filePath)) return true;
  }
  return false;
}

/**
 * Parses `git diff --name-status -M` lines into normalized change records.
 * Renames (R...) and copies (C...) record BOTH oldPath and newPath so moving code
 * across families or removing coverage never silently drops validation!
 */
export function parseNameStatus(rawOutput) {
  const entries = [];
  for (const line of String(rawOutput || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t');
    const code = parts[0];
    if (/^[RC]/.test(code) && parts.length >= 3) {
      entries.push({ status: code[0], score: code.slice(1), oldPath: parts[1], path: parts[2], paths: [parts[1], parts[2]] });
    } else if (parts.length >= 2) {
      entries.push({ status: code[0], path: parts[1], paths: [parts[1]] });
    }
  }
  return entries;
}

/**
 * Computes deterministic diff routing plan against `contract_map.json`.
 */
export function routeDiff(changes, contractMap) {
  const docsGlobs = contractMap.docs_only_globs || [];
  const docsExcludes = contractMap.docs_only_excludes || [];
  const oraclePaths = contractMap.oracle_and_gate_paths || [];
  const buildAndInfraPaths = contractMap.build_and_infra_paths || [];
  const nonEnginePaths = contractMap.non_engine_covered_paths || [];
  const contracts = contractMap.contracts || [];

  const allPaths = new Set();
  for (const ch of changes) {
    for (const p of ch.paths || [ch.path]) {
      if (p) allPaths.add(p);
    }
  }

  const docsChanged = [];
  const oracleChanged = [];
  const buildChanged = [];
  const nonEngineChanged = [];
  const generatorInputsChanged = [];
  const nativeCChanged = [];
  const matchedContracts = new Set();
  const uncoveredProduction = [];
  const extraGates = new Set();

  const isDocsOnlyPath = (p) => matchesAny(p, docsGlobs) && !matchesAny(p, docsExcludes);

  for (const p of [...allPaths].sort()) {
    if (isDocsOnlyPath(p)) {
      docsChanged.push(p);
      continue;
    }

    let covered = false;

    if (matchesAny(p, oraclePaths)) {
      oracleChanged.push(p);
      covered = true;
    }
    if (matchesAny(p, buildAndInfraPaths)) {
      buildChanged.push(p);
      covered = true;
    }
    if (/^dom\/[^/]+\.js$/.test(p) || /^tools\/gen\//.test(p) || p === 'tools/embed.sh') {
      generatorInputsChanged.push(p);
    }
    if (/^native\/.*\.c$/.test(p) || /^native\/.*\.h$/.test(p)) {
      nativeCChanged.push(p);
    }

    for (const c of contracts) {
      if (matchesAny(p, c.paths)) {
        matchedContracts.add(c.id);
        covered = true;
      }
    }

    for (const ne of nonEnginePaths) {
      if (matchesAny(p, ne.paths)) {
        nonEngineChanged.push({ path: p, group: ne.id });
        for (const g of ne.existing_gates || []) extraGates.add(g);
        covered = true;
      }
    }

    if (!covered) {
      uncoveredProduction.push(p);
    }
  }

  // Transitive caller propagation: if a contract's caller path is in another contract,
  // or if a changed path is a caller/shared dependency of another contract, include both!
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const c of contracts) {
      if (!matchedContracts.has(c.id)) continue;
      for (const callerPath of c.callers || []) {
        for (const other of contracts) {
          if (!matchedContracts.has(other.id) && matchesAny(callerPath, other.paths)) {
            matchedContracts.add(other.id);
            expanded = true;
          }
        }
      }
    }
  }

  // Build deduplicated execution plan (strictly excluding tools/verify_gate.sh to prevent recursion!)
  const bloodSuites = [];
  const bloodSeen = new Set();
  const paritySuites = new Set();
  const extraChecks = new Set();
  const existingGates = new Set(extraGates);
  const mutants = new Set();

  const contractsToRun = (oracleChanged.length > 0 || buildChanged.length > 0 || uncoveredProduction.length > 0)
    ? contracts
    : contracts.filter(c => matchedContracts.has(c.id));

  for (const c of contractsToRun) {
    for (const bs of c.blood_verify_suites || []) {
      const k = `${bs.target}::${bs.filter}`;
      if (!bloodSeen.has(k)) {
        bloodSeen.add(k);
        bloodSuites.push(bs);
      }
    }
    for (const ps of c.chromium_parity_suites || []) paritySuites.add(ps);
    for (const ec of c.extra_checks || []) extraChecks.add(ec);
    for (const g of c.existing_gates || []) {
      if (g !== 'tools/verify_gate.sh') existingGates.add(g);
    }
    for (const m of c.mutants || []) mutants.add(m);
  }

  const isEmptyDiff = allPaths.size === 0;
  const isDocsOnly = !isEmptyDiff &&
    docsChanged.length === allPaths.size &&
    oracleChanged.length === 0 &&
    buildChanged.length === 0 &&
    matchedContracts.size === 0 &&
    nonEngineChanged.length === 0 &&
    uncoveredProduction.length === 0;

  const requiresFullValidation =
    oracleChanged.length > 0 ||
    buildChanged.length > 0 ||
    uncoveredProduction.length > 0;

  const blockedUncovered = uncoveredProduction.length > 0;

  return {
    schemaVersion: 'marrow.verify.diff_route.v1',
    changedCount: allPaths.size,
    changedPaths: [...allPaths].sort(),
    isEmptyDiff,
    isDocsOnly,
    requiresFullValidation,
    blockedUncovered,
    releaseAuthorized: false, // quick routing NEVER authorizes release!
    docsChanged: docsChanged.sort(),
    oracleChanged: oracleChanged.sort(),
    buildChanged: buildChanged.sort(),
    nonEngineChanged,
    generatorInputsChanged: generatorInputsChanged.sort(),
    nativeCChanged: nativeCChanged.sort(),
    matchedContractIds: [...matchedContracts].sort(),
    uncoveredProduction: uncoveredProduction.sort(),
    runOracleSelfTests: oracleChanged.length > 0 || buildChanged.length > 0,
    runEmbedDeterminismCheck: generatorInputsChanged.length > 0,
    runStrictC11Check: nativeCChanged.length > 0 || buildChanged.length > 0,
    plan: {
      bloodVerifySuites: isDocsOnly ? [] : bloodSuites,
      chromiumParitySuites: isDocsOnly ? [] : [...paritySuites].sort(),
      extraChecks: isDocsOnly ? [] : [...extraChecks].sort(),
      existingGates: isDocsOnly ? [] : [...existingGates].filter(g => g !== 'tools/verify_gate.sh').sort(),
      mutants: isDocsOnly ? [] : [...mutants].sort(),
    },
  };
}

function parseArgs(argv) {
  const opts = {
    repo: resolve('.'),
    base: 'main',
    head: 'HEAD',
    contractMap: resolve('tools/verify/contract_map.json'),
    includeWorktree: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') opts.repo = resolve(argv[++i]);
    else if (a === '--base') opts.base = argv[++i];
    else if (a === '--head') opts.head = argv[++i];
    else if (a === '--contract-map') opts.contractMap = resolve(argv[++i]);
    else if (a === '--include-worktree') opts.includeWorktree = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  const map = JSON.parse(readFileSync(opts.contractMap, 'utf8'));
  const git = (...args) => execFileSync('git', ['-C', opts.repo, ...args], { encoding: 'utf8' }).trim();

  const baseSha = git('rev-parse', opts.base);
  const headSha = git('rev-parse', opts.head);
  const mergeBase = git('merge-base', baseSha, headSha);
  const diffRaw = git('diff', '--name-status', '-M', `${mergeBase}..${headSha}`);
  let changes = parseNameStatus(diffRaw);

  if (opts.includeWorktree) {
    const wtDiff = git('diff', '--name-status', '-M', headSha);
    const untracked = git('ls-files', '--others', '--exclude-standard')
      .split('\n').filter(Boolean).map(p => ({ status: 'A', path: p, paths: [p] }));
    changes = [...changes, ...parseNameStatus(wtDiff), ...untracked];
  }

  const route = routeDiff(changes, map);
  console.log(JSON.stringify({
    baseRef: opts.base,
    baseSha,
    headRef: opts.head,
    headSha,
    mergeBase,
    ...route,
  }, null, 2));
  if (route.blockedUncovered) process.exit(1);
}
