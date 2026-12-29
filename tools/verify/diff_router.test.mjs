#!/usr/bin/env node
// Deterministic unit tests for tools/verify/diff_router.mjs and tools/verify/contract_map.json.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseNameStatus, routeDiff } from './diff_router.mjs';

const map = JSON.parse(readFileSync(resolve('tools/verify/contract_map.json'), 'utf8'));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok   ${name}`);
}

test('docs-only markdown edit stays cheap and does not run engine suites', () => {
  const ch = parseNameStatus('M\tREADME.md\nA\tdocs/verification.md');
  const r = routeDiff(ch, map);
  assert.equal(r.isDocsOnly, true);
  assert.equal(r.requiresFullValidation, false);
  assert.equal(r.blockedUncovered, false);
  assert.equal(r.releaseAuthorized, false);
  assert.deepEqual(r.plan.bloodVerifySuites, []);
  assert.deepEqual(r.plan.chromiumParitySuites, []);
});

test('docs/install.sh is NOT treated as docs-only and routes to distro/onboarding gates', () => {
  const ch = parseNameStatus('M\tdocs/install.sh');
  const r = routeDiff(ch, map);
  assert.equal(r.isDocsOnly, false);
  assert.equal(r.blockedUncovered, false);
  assert.ok(r.plan.existingGates.includes('tools/distro_gate.sh'));
  assert.ok(r.plan.existingGates.includes('tools/onboarding_gate.sh'));
});

test('rename checks BOTH old and new paths (including moving out of covered family)', () => {
  const ch = parseNameStatus('R095\tjs/ic.blood\tjs/ic_v2.blood');
  const r = routeDiff(ch, map);
  assert.ok(r.matchedContractIds.includes('family1_js_vm_ic'));
  assert.ok(r.uncoveredProduction.includes('js/ic_v2.blood'));
  assert.equal(r.requiresFullValidation, true);
  assert.equal(r.blockedUncovered, true);
});

test('generator input dom/prelude.js triggers embed determinism check and DOM+Events families', () => {
  const ch = parseNameStatus('M\tdom/prelude.js');
  const r = routeDiff(ch, map);
  assert.equal(r.runEmbedDeterminismCheck, true);
  assert.equal(r.blockedUncovered, false);
  assert.ok(r.matchedContractIds.includes('family2_dom_parsing_selectors_layout'));
  assert.ok(r.matchedContractIds.includes('family3_events_nav_ratstack'));
  assert.ok(r.plan.chromiumParitySuites.includes('tools/verify/dom_moves_parity.mjs'));
});

test('native C change triggers strict C11 check and Family 5 suite', () => {
  const ch = parseNameStatus('M\tnative/wasm.c');
  const r = routeDiff(ch, map);
  assert.equal(r.runStrictC11Check, true);
  assert.equal(r.blockedUncovered, false);
  assert.ok(r.matchedContractIds.includes('family5_extra_paths'));
  assert.ok(r.plan.existingGates.includes('tools/wasm_gate.sh'));
});

test('oracle/gate edit forces oracle self-tests + full validation and excludes verify_gate.sh recursion', () => {
  const ch = parseNameStatus('M\ttools/verify/audit_bundle.mjs\nM\ttools/verify_gate.sh');
  const r = routeDiff(ch, map);
  assert.equal(r.runOracleSelfTests, true);
  assert.equal(r.requiresFullValidation, true);
  assert.equal(r.blockedUncovered, false);
  assert.ok(!r.plan.existingGates.includes('tools/verify_gate.sh'));
});

test('unknown production file routes to full validation AND blocks uncovered production behavior', () => {
  const ch = parseNameStatus('A\tgpu/new_rasterizer.blood');
  const r = routeDiff(ch, map);
  assert.equal(r.requiresFullValidation, true);
  assert.equal(r.blockedUncovered, true);
  assert.deepEqual(r.uncoveredProduction, ['gpu/new_rasterizer.blood']);
});

test('deletion of covered source file still triggers its contract and callers', () => {
  const ch = parseNameStatus('D\tjs/promise.blood');
  const r = routeDiff(ch, map);
  assert.equal(r.blockedUncovered, false);
  assert.ok(r.matchedContractIds.includes('family3_events_nav_ratstack'));
  // Transitive caller propagation: family3 callers include daemon/worker.blood (family4) & daemon/cdp.blood (family5)
  assert.ok(r.matchedContractIds.includes('family4_state_isolation'));
  assert.ok(r.matchedContractIds.includes('family5_extra_paths'));
});

console.log(`PASS diff_router.test.mjs (${passed}/${passed})`);
