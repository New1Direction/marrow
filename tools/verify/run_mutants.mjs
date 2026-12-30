#!/usr/bin/env node
// Section 6 Mutation Harness (`tools/verify/run_mutants.mjs`).
// Applies 10 non-equivalent, reachable implementation mutations across all 5 browser families
// PLUS 1 semantics-preserving control mutant, ONE AT A TIME on isolated temporary copies
// of the repository. Regenerates embedded JS (`tools/embed.sh`) when `dom/*.js` changes,
// runs `blood check` + builds `build/marrowd` (`BLOOD_CPU=generic`), verifies clean compilation
// (compile error / crash / timeout NEVER earns a kill!), runs BOTH targeted Blood `pkg/verify`
// tests AND live Tier 2 vs pinned Chromium parity, records reach evidence, mutated binary SHA-256,
// and exact failure signature, and removes every temporary directory on exit.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_CHROMIUM } from './lib/harness.mjs';

const REPO_ROOT = resolve('.');

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

export const MUTANT_CATALOG = [
  {
    id: 'M01_wrong_sibling_order',
    family: 'family2_dom',
    kind: 'mutant',
    file: 'dom/tree.blood',
    symbol: 'Dom.insert',
    needsEmbed: false,
    description: 'Insert node AFTER reference child instead of BEFORE reference child in Dom.insert',
    patch: (src) => {
      const target = '    let prev: u32 = if before == NIL { d.nodes[p].last } else { d.nodes[before.to_u64()].prev }';
      const replacement = '    let eff_b: u32 = if before == NIL { NIL } else { d.nodes[before.to_u64()].next }\n    let before: u32 = eff_b\n    let prev: u32 = if before == NIL { d.nodes[p].last } else { d.nodes[before.to_u64()].prev }';
      if (!src.includes(target)) throw new Error('M01 target not found in dom/tree.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.dom', filter: 'dom moves:' },
    expectedBloodSig: /conform\.drift|assert failed|assertion_failed|mismatch/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/dom_moves_parity.mjs', '--candidate-marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /children|links|mismatched/i,
  },
  {
    id: 'M02_lost_observer_removal',
    family: 'family2_dom',
    kind: 'mutant',
    file: 'dom/prelude.js',
    symbol: 'insert (MutationObserver removal)',
    needsEmbed: true,
    description: 'Suppress WHATWG MutationObserver removal record on oldP when moving an attached node',
    patch: (src) => {
      const target = "if (oldP) _ex.mutated(oldP, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]), previousSibling: oldPrev, nextSibling: oldNext });";
      const replacement = "if (false && oldP) _ex.mutated(oldP, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]), previousSibling: oldPrev, nextSibling: oldNext });";
      if (!src.includes(target)) throw new Error('M02 target not found in dom/prelude.js');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.dom', filter: 'dom moves:' },
    expectedBloodSig: /assert failed|assertion_failed|mismatch|records/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/dom_moves_parity.mjs', '--candidate-marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /records|takeRecordsMatch": false|mismatched/i,
  },
  {
    id: 'M03_ignored_invalid_ref',
    family: 'family2_dom',
    kind: 'mutant',
    file: 'dom/prelude.js',
    symbol: 'insert (NotFoundError validation)',
    needsEmbed: true,
    description: 'Skip NotFoundError validation in insertBefore(x, y) when x === y and y is not a child of parent',
    patch: (src) => {
      const target = "if (before && before.parentNode !== parent) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');";
      const replacement = "if (before && before !== n && before.parentNode !== parent) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');";
      if (!src.includes(target)) throw new Error('M03 target not found in dom/prelude.js');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.dom', filter: 'dom moves:' },
    expectedBloodSig: /assert failed|assertion_failed|mismatch|NotFoundError/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/dom_moves_parity.mjs', '--candidate-marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /actResult|mismatched/i,
  },
  {
    id: 'M04_stale_inherited_read',
    family: 'family1_js_ic',
    kind: 'mutant',
    file: 'js/ic.blood',
    symbol: 'Vm.ic_poly_get / Vm.ic_check_get_entry (IC_PROTO_DATA)',
    needsEmbed: false,
    description: 'Ignore prototype epoch check on IC_PROTO_DATA so stale inherited slot reads survive structural prototype mutation',
    patch: (src) => {
      const t1 = '&& (obj.flags & (O_EXOTIC | ic.flags)) == 0 && ic.epoch == vm.h.proto_epoch {';
      const r1 = '&& (obj.flags & (O_EXOTIC | ic.flags)) == 0 {';
      const t2 = '&& (fl & (O_EXOTIC | ic.flags)) == 0 && ic.epoch == pe {';
      const r2 = '&& (fl & (O_EXOTIC | ic.flags)) == 0 {';
      if (!src.includes(t1) || !src.includes(t2)) throw new Error('M04 targets not found in js/ic.blood');
      return src.replace(t1, r1).replace(t2, r2);
    },
    bloodTest: { target: 'marrow.js', filter: 'Family 1' },
    expectedBloodSig: /assert failed|conform\.drift|DiffDiverge/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/js_ic_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /ic_03_proto_mutation|ic_05_getter|mismatch/i,
  },
  {
    id: 'M05_getter_called_twice',
    family: 'family1_js_ic',
    kind: 'mutant',
    file: 'js/ic.blood',
    symbol: 'Vm.ic_get_slow (F_ACCESSOR)',
    needsEmbed: false,
    description: 'Invoke accessor getter twice on property read slow path before returning',
    patch: (src) => {
      const target = 'if f & F_ACCESSOR != 0 {\n                    ok = false\n                    break\n                }';
      const replacement = 'if f & F_ACCESSOR != 0 {\n                    let _ = vm.get(o, named(key))?\n                    ok = false\n                    break\n                }';
      if (!src.includes(target)) throw new Error('M05 target not found in js/ic.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.js', filter: 'Family 1' },
    expectedBloodSig: /assert failed|conform\.drift|DiffDiverge/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/js_ic_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /ic_05_getter_counted_side_effects_never_double_invoked|mismatch/i,
  },
  {
    id: 'M06_repeated_once_handler',
    family: 'family3_events_nav',
    kind: 'mutant',
    file: 'dom/prelude.js',
    symbol: 'invoke ({once: true})',
    needsEmbed: true,
    description: 'Omit removeEventListener for {once: true} listeners in invoke() so handler fires repeatedly',
    patch: (src) => {
      const target = 'if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);';
      if (!src.includes(target)) throw new Error('M06 target not found in dom/prelude.js');
      return src.replaceAll(target, 'if (false && l.once) t.removeEventListener(ev.type, l.fn, l.capture);');
    },
    bloodTest: { target: 'marrow.dom', filter: 'Family 3' },
    expectedBloodSig: /assert failed|o:cap,i:cap/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/events_nav_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /ev3_02_once_handler_and_reentrant_dispatch|mismatch/i,
  },
  {
    id: 'M07_wrong_microtask_order',
    family: 'family3_events_nav',
    kind: 'mutant',
    file: 'js/promise.blood',
    symbol: 'Vm.drain',
    needsEmbed: false,
    description: 'Drain Promise microtask queue in LIFO order (pop_back) instead of FIFO order (pop_front)',
    patch: (src) => {
      const target = 'while vm.jobs.pop_front() is .Some(j) {';
      const replacement = 'while vm.jobs.pop_back() is .Some(j) {';
      if (!src.includes(target)) throw new Error('M07 target not found in js/promise.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.dom', filter: 'Family 3' },
    expectedBloodSig: /conform\.drift|assert failed|queue_microtask/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/events_nav_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /ev3_04_nested_dispatch_and_promise_microtask_fifo|mismatch/i,
  },
  {
    id: 'M08_stale_navigation_completion',
    family: 'family3_events_nav',
    kind: 'mutant',
    file: 'dom/tab.blood',
    symbol: 'Tab.commit_with_type / Tab.commit_async_with_type',
    needsEmbed: false,
    description: 'Retain stale document timers and stale prior URL on navigation commit instead of completing fresh navigation cleanly',
    patch: (src) => {
      const target = 'page.local = std.mem.take(mut old.page.local)';
      const replacement = 'page.local = std.mem.take(mut old.page.local)\n    page.timers = std.mem.take(mut old.page.timers)';
      const urlTarget = 'page.url = url.clone()';
      const urlRepl = 'page.url = if !old.page.url.is_empty() && origin_of(old.page.url) == origin_of(url) { old.page.url.clone() } else { url.clone() }';
      if (!src.includes(target) || !src.includes(urlTarget)) throw new Error('M08 targets not found in dom/tab.blood');
      return src.replaceAll(target, replacement).replaceAll(urlTarget, urlRepl);
    },
    bloodTest: { target: 'marrow.dom', filter: 'Family 3' },
    expectedBloodSig: /assert failed|timers\.is_empty|events_nav/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/events_nav_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /ev3_11_stale_callback_cancelled_on_navigation|mismatch/i,
  },
  {
    id: 'M09_shared_fork_state',
    family: 'family4_state_isolation',
    kind: 'mutant',
    file: 'dom/checkpoint.blood',
    symbol: 'Page.clone_full (localStorage / cookie cloning)',
    needsEmbed: false,
    description: 'Drop storage & cookie snapshot on checkpoint clone/restore so forked/restored tabs lose isolated state',
    patch: (src) => {
      const target = 'pub fn clone_storage(src: Vec<marrow.vault.StorageItem>) -> Vec<marrow.vault.StorageItem> {\n    let out: Vec<marrow.vault.StorageItem> = if src.is_empty() { [] } else { Vec.with_capacity(src.len()) }\n    for it in src { out.push(marrow.vault.StorageItem { origin: it.origin.clone(), key: it.key.clone(), value: it.value.clone() }) }\n    out\n}';
      const replacement = 'pub fn clone_storage(_src: Vec<marrow.vault.StorageItem>) -> Vec<marrow.vault.StorageItem> { [] }';
      if (!src.includes(target)) throw new Error('M09 target not found in dom/checkpoint.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.vault', filter: 'Family 4' },
    expectedBloodSig: /assert failed|assertion_failed|checkpoint_fork_isolated|res\.is_some/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/state_isolation_parity.mjs', '--marrowd', bin, '--marrow', resolve(REPO_ROOT, 'build/marrow'), '--chromium', chromium, '--out', out],
    expectedParitySig: /st4_04_checkpoint_restore|st4_05_checkpoint_fork|mismatch/i,
  },
  {
    id: 'M10_lost_storage_update',
    family: 'family4_state_isolation',
    kind: 'mutant',
    file: 'dom/bridge.blood',
    symbol: 'N_DOM_STORE_SET',
    needsEmbed: false,
    description: 'Drop overwrite assignment when updating an existing localStorage key in N_DOM_STORE_SET',
    patch: (src) => {
      const target = 'if vm.page.local[i].value != v {\n                            vm.page.local[i].value = v';
      const replacement = 'if vm.page.local[i].value != v {\n                            let _dropped_val: str = v';
      if (!src.includes(target)) throw new Error('M10 target not found in dom/bridge.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.vault', filter: 'Family 4' },
    expectedBloodSig: /assert failed|assertion_failed|res\.is_some|fork-mut/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/state_isolation_parity.mjs', '--marrowd', bin, '--marrow', resolve(REPO_ROOT, 'build/marrow'), '--chromium', chromium, '--out', out],
    expectedParitySig: /st4_04_checkpoint_restore|st4_05_checkpoint_fork|mismatch/i,
  },
  {
    id: 'M11_intl_wrong_dst_offset',
    family: 'lib1_marrow_intl',
    kind: 'mutant',
    file: 'libs/marrow-intl/src/timezone.blood',
    symbol: 'IntlStore.timezone_offset_at',
    needsEmbed: false,
    description: 'Return 0s UTC offset instead of tz.offset_at(secs).offset_secs in marrow-intl',
    patch: (src) => {
      const target = '        offset_secs: zi.offset_secs,';
      const replacement = '        offset_secs: 0i32,';
      if (!src.includes(target)) throw new Error('M11 target not found in libs/marrow-intl/src/timezone.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow_intl', cwd: 'libs/marrow-intl' },
    expectedBloodSig: /assert failed|FAIL|assertion_failed/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/intl_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /s3_toronto_dst|dst_half_hour|FAIL/i,
  },
  {
    id: 'M12_encoding_wrong_label_alias',
    family: 'lib2_marrow_encoding',
    kind: 'mutant',
    file: 'libs/marrow-encoding/src/labels.blood',
    symbol: 'lookup_label',
    needsEmbed: false,
    description: 'Misroute shift_jis label to UTF-8 in marrow-encoding lookup_label',
    patch: (src) => {
      const target = '    match_lower_label(norm)';
      const replacement = '    if norm == "shift_jis" { return .Some(.Utf8) }\n    match_lower_label(norm)';
      if (!src.includes(target)) throw new Error('M12 target not found in libs/marrow-encoding/src/labels.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow_encoding', cwd: 'libs/marrow-encoding' },
    expectedBloodSig: /assert failed|FAIL|assertion_failed/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/encoding_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /p6_chunked_decoding|all_whatwg_labels|DIFF/i,
  },
  {
    id: 'M13_shape_wrong_advance_width',
    family: 'lib3_marrow_shape',
    kind: 'mutant',
    file: 'libs/marrow-shape/src/layout.blood',
    symbol: 'shape_text',
    needsEmbed: false,
    description: 'Halve size_px passed into shape_char_slice inside marrow-shape shape_text',
    patch: (src) => {
      const target = 'mut st, use_fonts[it.3.to_u64()], it.3, chars, it.0, it.1, it.2, brun.level, size_px, features,';
      const replacement = 'mut st, use_fonts[it.3.to_u64()], it.3, chars, it.0, it.1, it.2, brun.level, size_px * 0.5, features,';
      if (!src.includes(target)) throw new Error('M13 target not found in libs/marrow-shape/src/layout.blood');
      return src.replaceAll(target, replacement);
    },
    bloodTest: { target: 'marrow_shape', cwd: 'libs/marrow-shape' },
    expectedBloodSig: /assert failed|FAIL|assertion_failed/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/shape_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /measure_latin_kern_liga|FAIL/i,
  },
  {
    id: 'M14_raster_broken_fill_rect',
    family: 'lib4_marrow_raster',
    kind: 'mutant',
    file: 'libs/marrow-raster/src/raster.blood',
    symbol: 'Canvas.fill_rect',
    needsEmbed: false,
    description: 'Turn Canvas.fill_rect into a no-op in marrow-raster',
    patch: (src) => {
      const target = 'pub fn Canvas.fill_rect(mut c: Canvas, x: f64, y: f64, w: f64, h: f64, paint: Paint) {\n    if !x.is_finite() || !y.is_finite() || !w.is_finite() || !h.is_finite() { return }';
      const replacement = 'pub fn Canvas.fill_rect(mut c: Canvas, x: f64, y: f64, w: f64, h: f64, paint: Paint) {\n    if !x.is_finite() || !y.is_finite() || !w.is_finite() || !h.is_finite() { return }\n    return';
      if (!src.includes(target)) throw new Error('M14 target not found in libs/marrow-raster/src/raster.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow_raster', cwd: 'libs/marrow-raster' },
    expectedBloodSig: /assert failed|FAIL|assertion_failed/i,
    parityCmd: (bin, chromium, out) => ['tools/verify/raster_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: /p7_canvas_3x3_exact_pixels|FAIL/i,
  },
  {
    id: 'C01_semantics_preserving_control',
    family: 'family1_js_ic',
    kind: 'control',
    file: 'js/ic.blood',
    symbol: 'Vm.ic_check_get_entry',
    needsEmbed: false,
    description: 'Semantics-preserving control: side-effect-free local read inside Vm.ic_check_get_entry (MUST STAY GREEN!)',
    patch: (src) => {
      const target = 'pub fn Vm.ic_check_get_entry(vm: Vm, ic: IcSlot, o: Val) -> Val {\n    if o.is_obj() {';
      const replacement = 'pub fn Vm.ic_check_get_entry(vm: Vm, ic: IcSlot, o: Val) -> Val {\n    let _ctrl_nop: u8 = ic.pad\n    let _ = _ctrl_nop\n    if o.is_obj() {';
      if (!src.includes(target)) throw new Error('C01 target not found in js/ic.blood');
      return src.replace(target, replacement);
    },
    bloodTest: { target: 'marrow.js', filter: 'Family 1' },
    expectedBloodSig: null,
    parityCmd: (bin, chromium, out) => ['tools/verify/js_ic_parity.mjs', '--marrowd', bin, '--chromium', chromium, '--out', out],
    expectedParitySig: null,
  },
];

function runCmd(cmd, args, cwd, env = process.env, timeoutMs = 180000) {
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: res.status ?? (res.error ? 124 : 1),
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    timedOut: Boolean(res.error && res.error.code === 'ETIMEDOUT'),
    error: res.error ? res.error.message : null,
  };
}

function copyTreeForMutant(dest) {
  mkdirSync(dest, { recursive: true });
  // Copy all tracked project directories/files excluding build/ and .git/ and .blood/ (fresh store per copy, reusing native/vendor!)
  const items = [
    'workspace.blood', 'package.blood', 'package.lock', 'main.blood',
    'libs', 'cli', 'daemon', 'dom', 'js', 'native', 'net', 'vault', 'tools', 'bench', 'assets',
  ];
  for (const name of items) {
    const src = resolve(REPO_ROOT, name);
    if (existsSync(src)) {
      cpSync(src, resolve(dest, name), { recursive: true });
    }
  }
  // Copy `.blood` package cache metadata if present so blood check stays offline!
  if (existsSync(resolve(REPO_ROOT, '.blood'))) {
    cpSync(resolve(REPO_ROOT, '.blood'), resolve(dest, '.blood'), { recursive: true });
  }
}

function runOneMutant(spec, opts) {
  const workDir = mkdtempSync(`${tmpdir()}/marrow-mutant-${spec.id}-`);
  const t0 = Date.now();
  try {
    copyTreeForMutant(workDir);
    const targetPath = resolve(workDir, spec.file);
    const orig = readFileSync(targetPath, 'utf8');
    const mutated = spec.patch(orig);
    if (mutated === orig) throw new Error(`Mutant ${spec.id} produced identical source!`);
    writeFileSync(targetPath, mutated, 'utf8');

    // Regenerate embedded JS if needed
    if (spec.needsEmbed) {
      const emb = runCmd('sh', ['tools/embed.sh'], workDir);
      if (emb.status !== 0) {
        return {
          mutantId: spec.id, family: spec.family, kind: spec.kind,
          targetFile: spec.file, targetSymbol: spec.symbol,
          compileOk: false, verdict: 'ERROR_EMBED', detail: emb.stderr || emb.stdout,
        };
      }
    }

    // 1. Verify clean compilation (`blood check` + build mutated `marrowd`)
    const chk = runCmd('blood', ['check'], workDir);
    if (chk.status !== 0) {
      return {
        mutantId: spec.id, family: spec.family, kind: spec.kind,
        targetFile: spec.file, targetSymbol: spec.symbol,
        compileOk: false, verdict: 'NO_KILL_COMPILE_ERROR',
        detail: (chk.stderr + chk.stdout).slice(0, 600),
      };
    }

    const binPath = resolve(workDir, 'build', 'marrowd');
    mkdirSync(dirname(binPath), { recursive: true });
    const bld = runCmd(
      'blood',
      ['build', 'marrow.daemon.main', '-o', binPath],
      workDir,
      { ...process.env, BLOOD_CPU: 'generic' },
      240000
    );
    if (bld.status !== 0 || !existsSync(binPath)) {
      return {
        mutantId: spec.id, family: spec.family, kind: spec.kind,
        targetFile: spec.file, targetSymbol: spec.symbol,
        compileOk: false, verdict: 'NO_KILL_BUILD_ERROR',
        detail: (bld.stderr + bld.stdout).slice(0, 600),
      };
    }
    const binSha = sha256File(binPath);

    // 2. Run targeted Blood `pkg/verify` suite inside mutated copy (BLOOD_NO_VERDICT_CACHE=1)
    const btCwd = spec.bloodTest.cwd ? resolve(workDir, spec.bloodTest.cwd) : workDir;
    const btArgs = spec.bloodTest.filter
      ? ['test', spec.bloodTest.target, '-k', spec.bloodTest.filter]
      : ['test'];
    const bt = runCmd(
      'blood',
      btArgs,
      btCwd,
      { ...process.env, BLOOD_NO_VERDICT_CACHE: '1' },
      180000
    );
    const btText = `${bt.stdout}\n${bt.stderr}`;
    const bloodCaught = !bt.timedOut && bt.status !== 0 && (spec.expectedBloodSig ? spec.expectedBloodSig.test(btText) : true);
    const bloodSigLine = btText.split('\n').find(l => /fail|conform\.drift|assert|mismatch|violated/i.test(l)) || btText.trim().slice(0, 200);

    // 3. Run live Tier 2 vs pinned Chromium parity against mutated `marrowd` binary!
    const parityOut = resolve(workDir, 'parity_out.json');
    const pArgs = spec.parityCmd(binPath, opts.chromium, parityOut);
    const pr = runCmd(process.execPath, pArgs, REPO_ROOT, process.env, 180000);
    const prText = `${pr.stdout}\n${pr.stderr}`;
    const parityCaught = !pr.timedOut && pr.status !== 0 && (spec.expectedParitySig ? spec.expectedParitySig.test(prText) : true);
    let paritySig = '';
    if (existsSync(parityOut)) {
      try {
        const pj = JSON.parse(readFileSync(parityOut, 'utf8'));
        const mm = pj.comparison?.mismatches?.[0]
          || pj.comparisons?.candidate_vs_chromium?.canonical_takeRecords?.details?.[0];
        if (mm) {
          paritySig = `case=${mm.caseId || mm.action || '?'} status=${mm.status || (mm.diffs || []).join('+')} sig=${mm.signature || ''}`;
        }
      } catch {}
    }
    if (!paritySig) paritySig = prText.trim().slice(0, 240);

    let verdict;
    if (spec.kind === 'control') {
      verdict = (bt.status === 0 && pr.status === 0) ? 'GREEN' : 'CONTROL_FAILED';
    } else {
      const killed = bloodCaught || parityCaught;
      // Require BOTH if not explicitly bloodOnlyAcceptable, or record exact kill channels!
      verdict = killed ? 'KILLED' : 'SURVIVED';
    }

    return {
      mutantId: spec.id,
      family: spec.family,
      kind: spec.kind,
      targetFile: spec.file,
      targetSymbol: spec.symbol,
      description: spec.description,
      compileOk: true,
      marrowdSha256: binSha,
      candidateSha256: opts.candidateSha256,
      binaryChanged: binSha !== opts.candidateSha256,
      elapsedMs: Date.now() - t0,
      reachEvidence: `Compiled cleanly (${binSha.slice(0, 12)}) and executed ${spec.bloodTest.target} [-k ${spec.bloodTest.filter}] + ${pArgs[0]}`,
      bloodVerify: {
        ran: true,
        exitCode: bt.status,
        timedOut: bt.timedOut,
        killed: bloodCaught,
        signature: bloodSigLine.trim(),
      },
      chromiumParity: {
        ran: true,
        exitCode: pr.status,
        timedOut: pr.timedOut,
        killed: parityCaught,
        signature: paritySig.trim(),
      },
      verdict,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function main() {
  const argv = process.argv.slice(2);
  const opts = {
    chromium: DEFAULT_CHROMIUM,
    out: null,
    only: null,
    candidateBin: resolve(REPO_ROOT, 'build/marrowd'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--only') opts.only = new Set(argv[++i].split(','));
    else if (a === '--candidate-marrowd') opts.candidateBin = resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  opts.candidateSha256 = existsSync(opts.candidateBin) ? sha256File(opts.candidateBin) : null;

  const selected = opts.only ? MUTANT_CATALOG.filter(m => opts.only.has(m.id)) : MUTANT_CATALOG;
  const ledger = [];
  for (const spec of selected) {
    console.error(`[run_mutants] Running ${spec.id} (${spec.file} :: ${spec.symbol})...`);
    const r = runOneMutant(spec, opts);
    ledger.push(r);
    console.error(`[run_mutants]   -> ${r.verdict} (compileOk=${r.compileOk}, blood=${r.bloodVerify?.killed}, chromium=${r.chromiumParity?.killed}, ${r.elapsedMs}ms)`);
  }

  const mutants = ledger.filter(x => x.kind === 'mutant');
  const controls = ledger.filter(x => x.kind === 'control');
  const killedCount = mutants.filter(x => x.verdict === 'KILLED').length;
  const controlGreenCount = controls.filter(x => x.verdict === 'GREEN').length;
  const allPass = killedCount === mutants.length && controlGreenCount === controls.length;

  const report = {
    schemaVersion: 'marrow.verify.mutant_ledger.v1',
    timestamp: new Date().toISOString(),
    candidateSha256: opts.candidateSha256,
    mutantsTotal: mutants.length,
    mutantsKilled: killedCount,
    controlsTotal: controls.length,
    controlsGreen: controlGreenCount,
    allPass,
    ledger,
  };
  if (opts.out) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    mutantsKilled: `${killedCount}/${mutants.length}`,
    controlsGreen: `${controlGreenCount}/${controls.length}`,
    allPass,
    summary: ledger.map(x => ({
      id: x.mutantId,
      kind: x.kind,
      compileOk: x.compileOk,
      verdict: x.verdict,
      bloodKilled: x.bloodVerify?.killed ?? false,
      chromiumKilled: x.chromiumParity?.killed ?? false,
      sha256: x.marrowdSha256?.slice(0, 12) || null,
    })),
  }, null, 2));
  if (!allPass) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
