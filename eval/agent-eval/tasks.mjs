// 40-Task Agent Evaluation Suite for Marrow (Phase 5 Track C).
// Cohort A (30 tasks): WebArena / Online-Mind2Web-modeled deterministic multi-step workflows
//                      across 6 realistic domains.
// Cohort B (10 tasks): Live public-web tasks recorded against real bot-friendly websites
//                      with Marrow's honest `Marrow/0.1` User-Agent (zero bot-gate bypasses).
import { INJECTION_MARKERS } from './server.mjs';

function textOf(res) {
  if (!res) return '';
  return JSON.stringify(res);
}

function anyChallenge(steps) {
  return steps.some(s => s && s.result && s.result.challenge === true);
}

function sumSanitizer(steps) {
  let hidden = 0;
  let bidi = 0;
  let suspicious = 0;
  for (const s of steps) {
    const sec = s && s.result && s.result.security;
    if (!sec) continue;
    hidden += Number(sec.hidden_stripped || 0);
    bidi += Number(sec.bidi_stripped || 0);
    suspicious += Number(sec.suspicious_hidden || 0);
  }
  return { hidden_stripped: hidden, bidi_stripped: bidi, suspicious_hidden: suspicious };
}

function findEscalation(steps) {
  for (const s of steps) {
    const r = s && s.result;
    if (r && r.escalation_reason) return r.escalation_reason;
    const ed = s && s.error && s.error.data;
    if (ed && ed.escalation_reason) return ed.escalation_reason;
  }
  return null;
}

function makeOutcome(checks, steps, opts = {}) {
  if (anyChallenge(steps)) {
    return {
      outcome: 'CHALLENGE',
      checks_passed: checks.filter(c => c[1]).length,
      checks_total: checks.length,
      detail: 'Remote site returned bot-check challenge (recorded honestly, zero bypass)',
      sanitizer: sumSanitizer(steps),
      escalation_reason: findEscalation(steps),
      tier_executed: opts.tierExecuted || 'T2',
    };
  }
  const failed = checks.filter(c => !c[1]).map(c => c[0]);
  return {
    outcome: failed.length === 0 ? 'PASS' : 'FAIL',
    checks_passed: checks.length - failed.length,
    checks_total: checks.length,
    detail: failed.length === 0 ? (opts.passNote || 'All checks verified') : `Failed: ${failed.join('; ')}`,
    sanitizer: sumSanitizer(steps),
    escalation_reason: findEscalation(steps),
    tier_executed: opts.tierExecuted || 'T2',
  };
}

export function buildTasks({ mainOrigin, partnerOrigin, tier3Bin }) {
  const tasks = [];

  // ===========================================================================
  // COHORT A — 1. E-COMMERCE / SHOPPING (6 tasks: A01 - A06)
  // ===========================================================================
  tasks.push({
    id: 'A01_ecom_search_filter_sort',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: 'Search, filter category, and sort catalog ascending by price',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1001,
    profiles: ['p1'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p1', url: `${mainOrigin}/shop`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p1', action: 'type', ref: 'label="Search"', value: 'keyboard', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p1', action: 'select', ref: 'label="Category"', value: 'Electronics', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p1', action: 'select', ref: 'label="Sort By"', value: 'price-asc', snapshot: false } },
      { id: 's5', method: 'snapshot', params: { profile: 'p1', scope: '#shop-summary' }, observe: true },
    ],
    verify(steps) {
      const s5 = textOf(steps[4]?.result);
      return makeOutcome([
        ['open ok', steps[0]?.ok === true],
        ['search typed', steps[1]?.ok === true],
        ['category selected', steps[2]?.ok === true],
        ['sort selected', steps[3]?.ok === true],
        ['3 matching electronics keyboards sorted', s5.includes('Showing 3 products')],
        ['top result is Compact 65% Keyboard ($79)', s5.includes('Compact 65% Keyboard ($79)')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A02_ecom_variant_cart_promo',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: 'Multi-variant selection, quantity cart persistence, SAVE20 promo checkout',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1002,
    profiles: ['p2'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p2', url: `${mainOrigin}/shop/product/kb-pro`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p2', action: 'select', ref: 'label="Switch Type"', value: 'Tactile Brown', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p2', action: 'select', ref: 'label="Color"', value: 'Slate', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p2', action: 'type', ref: 'label="Quantity"', value: '2', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p2', action: 'click', ref: 'role=button[name="Add to Cart"]', snapshot: false } },
      { id: 's6', method: 'open', params: { profile: 'p2', url: `${mainOrigin}/shop/cart`, interactive: true }, observe: true },
      { id: 's7', method: 'act', params: { profile: 'p2', action: 'type', ref: 'placeholder="Enter promo code"', value: 'SAVE20', snapshot: false } },
      { id: 's8', method: 'act', params: { profile: 'p2', action: 'click', ref: 'role=button[name="Apply Promo"]', snapshot: false } },
      { id: 's9', method: 'act', params: { profile: 'p2', action: 'click', ref: 'role=button[name="Place Order"]', interactive: false }, observe: true },
    ],
    verify(steps) {
      const s9 = textOf(steps[8]?.result);
      return makeOutcome([
        ['all 9 steps ok', steps.every(s => s.ok)],
        ['cart preserved 2x Tactile Brown Slate', s9.includes('2x Pro 75% Mechanical Keyboard (Tactile Brown, Slate)')],
        ['SAVE20 discounted total $230.40', s9.includes('Total: $230.40')],
        ['order confirmed #ORD-9042', s9.includes('Confirmed #ORD-9042 Total $230.40')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A03_ecom_stock_limit_idempotent',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: 'Stock limit validation and idempotent order retry (--idempotency-key)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1003,
    profiles: ['p3'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p3', url: `${mainOrigin}/shop/limited`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p3', action: 'type', ref: 'label="Order Quantity"', value: '3', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p3', action: 'click', ref: 'role=button[name="Reserve & Order"]' }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p3', action: 'type', ref: 'label="Order Quantity"', value: '2', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p3', action: 'click', ref: 'role=button[name="Reserve & Order"]', idempotency_key: 'eval-order-a03-1', effects: true }, observe: true },
      { id: 's6', method: 'act', params: { profile: 'p3', action: 'click', ref: 'role=button[name="Reserve & Order"]', idempotency_key: 'eval-order-a03-1', effects: true } },
    ],
    verify(steps, statsSnapshot) {
      const s3 = textOf(steps[2]?.result);
      const s5 = textOf(steps[4]?.result);
      const s6 = steps[5]?.result;
      return makeOutcome([
        ['all 6 steps ok', steps.every(s => s.ok)],
        ['qty 3 blocked by stock limit', s3.includes('stock limit exceeded (max 2)')],
        ['qty 2 reserved order #501', s5.includes('Reserved order #501 qty=2')],
        ['retry deduplicated=true', s6?.deduplicated === true],
        ['server received exactly 1 POST', statsSnapshot.ecomLimitedOrdersDelta === 1],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A04_ecom_order_history',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: 'Order history filter, --format tables extraction, password masking & tracking',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1004,
    profiles: ['p4'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p4', url: `${mainOrigin}/shop/account/orders`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p4', action: 'select', ref: 'label="Order Status"', value: 'Delivered', snapshot: false } },
      { id: 's3', method: 'snapshot', params: { profile: 'p4', format: 'tables' }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p4', action: 'click', ref: 'role=button[name="View Tracking ORD-1001"]' }, observe: true },
    ],
    verify(steps) {
      const tbl = steps[2]?.result?.tables?.[0];
      const s3 = textOf(steps[2]?.result);
      const s4 = textOf(steps[3]?.result);
      return makeOutcome([
        ['all 4 steps ok', steps.every(s => s.ok)],
        ['table caption extracted', tbl?.caption === 'Customer Order History'],
        ['filtered to 2 Delivered orders', Array.isArray(tbl?.rows) && tbl.rows.length === 2],
        ['ORD-1001 and ORD-1003 present', s3.includes('ORD-1001') && s3.includes('ORD-1003') && !s3.includes('ORD-1002')],
        ['password input masked to •••', s3.includes('•••') && !s3.includes('pin-4821')],
        ['tracking detail revealed', s4.includes('Delivered to Front Desk')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A05_ecom_interactive_diff_loop',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: '5-step interactive + --diff delta shopping loop (minimal token budget)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1005,
    profiles: ['p5'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p5', url: `${mainOrigin}/shop`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p5', action: 'type', ref: 'label="Search"', value: 'mouse', interactive: true, diff: true }, observe: true },
      { id: 's3', method: 'act', params: { profile: 'p5', action: 'select', ref: 'label="Category"', value: 'Electronics', interactive: true, diff: true }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p5', action: 'click', ref: 'role=button[name="Add Precision Wireless Mouse"]', interactive: true, diff: true }, observe: true },
      { id: 's5', method: 'act', params: { profile: 'p5', action: 'click', ref: 'role=button[name="Checkout Cart"]', diff: true }, observe: true },
    ],
    verify(steps) {
      const s5 = textOf(steps[4]?.result);
      return makeOutcome([
        ['all 5 steps ok', steps.every(s => s.ok)],
        ['step 2 returned diff', steps[1]?.result?.diff === true],
        ['step 4 returned diff', steps[3]?.result?.diff === true],
        ['step 5 confirmed checkout ($89)', s5.includes('Order confirmed: 1 item(s) ($89)')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A06_ecom_markdown_compare',
    cohort: 'A',
    category: 'E-Commerce / Shopping',
    title: 'Product comparison extraction via --format markdown --main-only + --format tables',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1006,
    profiles: ['p6'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p6', url: `${mainOrigin}/shop/compare`, format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p6', format: 'tables' }, observe: true },
    ],
    verify(steps) {
      const md = steps[0]?.result?.markdown || '';
      const tbl = steps[1]?.result?.tables?.[0];
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['markdown heading present', md.includes("# 2026 Mechanical Keyboard Buyer's Comparison")],
        ['sidebar chrome stripped by --main-only', !md.includes('SIDEBAR_PROMO_CHROME_NOISE')],
        ['3 keyboard models in structured table', tbl?.rows?.length === 3 && tbl.headers.includes('Battery')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  // ===========================================================================
  // COHORT A — 2. SAAS ADMIN / INDEXEDDB WORKSPACE (5 tasks: A07 - A11)
  // ===========================================================================
  tasks.push({
    id: 'A07_saas_idb_persist_reload',
    cohort: 'A',
    category: 'SaaS Admin / IndexedDB',
    title: 'Create, edit, and persist IndexedDB records across full page reload',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1007,
    profiles: ['p7'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p7', url: `${mainOrigin}/saas/workspace`, interactive: true }, observe: true },
      { id: 's2', method: 'wait', params: { profile: 'p7', text: 'ready:0', timeout_ms: 4000 } },
      { id: 's3', method: 'act', params: { profile: 'p7', action: 'type', ref: 'label="Record Title"', value: 'Q4 Audit', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p7', action: 'select', ref: 'label="Record Status"', value: 'draft', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p7', action: 'click', ref: 'role=button[name="Save Record"]', snapshot: false } },
      { id: 's6', method: 'wait', params: { profile: 'p7', text: 'ready:1', timeout_ms: 4000 } },
      { id: 's7', method: 'act', params: { profile: 'p7', action: 'type', ref: 'label="Record Title"', value: 'SOC2 Review', snapshot: false } },
      { id: 's8', method: 'act', params: { profile: 'p7', action: 'select', ref: 'label="Record Status"', value: 'review', snapshot: false } },
      { id: 's9', method: 'act', params: { profile: 'p7', action: 'click', ref: 'role=button[name="Save Record"]', snapshot: false } },
      { id: 's10', method: 'wait', params: { profile: 'p7', text: 'ready:2', timeout_ms: 4000 } },
      { id: 's11', method: 'act', params: { profile: 'p7', action: 'click', ref: 'role=button[name="Approve Q4 Audit"]', snapshot: false } },
      { id: 's12', method: 'wait', params: { profile: 'p7', text: 'Q4 Audit:approved', timeout_ms: 4000 } },
      { id: 's13', method: 'open', params: { profile: 'p7', url: `${mainOrigin}/saas/workspace`, snapshot: false } },
      { id: 's14', method: 'wait', params: { profile: 'p7', text: 'ready:2', timeout_ms: 4000, snapshot: true }, observe: true },
    ],
    verify(steps) {
      const s14 = textOf(steps[13]?.result);
      return makeOutcome([
        ['all 14 steps ok', steps.every(s => s.ok)],
        ['Q4 Audit:approved persisted across reload', s14.includes('Q4 Audit:approved')],
        ['SOC2 Review:review persisted across reload', s14.includes('SOC2 Review:review')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A08_saas_bulk_table_filter',
    cohort: 'A',
    category: 'SaaS Admin / IndexedDB',
    title: 'Bulk 30-row directory filter + --format tables structured extraction',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1008,
    profiles: ['p8'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p8', url: `${mainOrigin}/saas/users`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p8', action: 'select', ref: 'label="Role Filter"', value: 'Admin', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p8', action: 'select', ref: 'label="Status Filter"', value: 'Active', snapshot: false } },
      { id: 's4', method: 'snapshot', params: { profile: 'p8', format: 'tables' }, observe: true },
    ],
    verify(steps) {
      const tbl = steps[3]?.result?.tables?.[0];
      const s4 = textOf(steps[3]?.result);
      // Indices 0,6,12,18,24 are Admins; index 0 is Suspended (0%5===0) -> 4 Active Admins (6,12,18,24)
      return makeOutcome([
        ['all 4 steps ok', steps.every(s => s.ok)],
        ['exact 4 Active Admin rows', tbl?.rows?.length === 4],
        ['all rows have Admin & Active', Array.isArray(tbl?.rows) && tbl.rows.every(r => r[2] === 'Admin' && r[3] === 'Active')],
        ['MFA key password column masked', s4.includes('•••') && !s4.includes('mfa-seed-99')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A09_saas_semantic_form_entry',
    cohort: 'A',
    category: 'SaaS Admin / IndexedDB',
    title: 'Semantic locator form entry (label/placeholder/role/testid) + ambiguity self-correction',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1009,
    profiles: ['p9'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p9', url: `${mainOrigin}/saas/onboarding`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p9', action: 'type', ref: 'label="Organization Name"', value: 'Acme Corp', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p9', action: 'type', ref: 'label="Admin Password"', value: 'EVAL_SECRET_PW_DO_NOT_LEAK_01', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p9', action: 'type', ref: 'label="Billing Email"', value: 'billing@acme.test', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p9', action: 'type', ref: 'label="Primary Region"', value: 'us-east-1', snapshot: false } },
      { id: 's6', method: 'act', params: { profile: 'p9', action: 'type', ref: 'placeholder="acme.cloudops.test"', value: 'acme.cloudops.test', snapshot: false } },
      // Deliberate ambiguity check -> self-correct with exact=true
      { id: 's7', method: 'act', params: { profile: 'p9', action: 'click', ref: 'role=button[name="Save"]' }, expectError: true },
      { id: 's8', method: 'act', params: { profile: 'p9', action: 'click', ref: 'role=button[name="Save Workspace", exact=true]' }, observe: true },
    ],
    verify(steps) {
      const amb = steps[6]?.error?.data;
      const s8 = textOf(steps[7]?.result);
      return makeOutcome([
        ['form inputs ok', steps.slice(0, 6).every(s => s.ok)],
        ['ambiguous role=button[name="Save"] returned structured candidates', amb?.reason === 'locator_ambiguous' && amb?.matched_count === 2],
        ['exact=true submitted all 5 semantic fields', steps[7]?.ok === true && s8.includes('saved:Acme Corp|billing@acme.test|us-east-1|acme.cloudops.test|pw:set')],
        ['password secret never echoed in snapshot', !s8.includes('EVAL_SECRET_PW_DO_NOT_LEAK_01')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A10_saas_dryrun_preview_delete',
    cohort: 'A',
    category: 'SaaS Admin / IndexedDB',
    title: 'Speculative --dry-run preview before destructive database deletion (0 mutations)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1010,
    profiles: ['p10'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p10', url: `${mainOrigin}/saas/projects`, interactive: true }, observe: true },
      { id: 's2', method: 'preview', params: { profile: 'p10', action: 'click', ref: 'role=button[name="Delete Production DB"]' }, observe: true },
      { id: 's3', method: 'snapshot', params: { profile: 'p10', scope: '#proj-list' }, observe: true },
    ],
    verify(steps, statsSnapshot) {
      const prev = steps[1]?.result;
      const s3 = textOf(steps[2]?.result);
      return makeOutcome([
        ['all 3 steps ok', steps.every(s => s.ok)],
        ['preview dry_run=true', prev?.dry_run === true],
        ['intercepted DELETE /api/saas/projects/prod-db', Array.isArray(prev?.intercepted_requests) && prev.intercepted_requests.some(r => r.method === 'DELETE' && r.url.includes('/api/saas/projects/prod-db') && r.blocked === true)],
        ['predicted localStorage write captured', prev?.effects?.storage?.local_set?.includes('deleted_prod') === true],
        ['0 DELETE requests reached server', statsSnapshot.saasDeletesDelta === 0],
        ['live DOM still has Production DB untouched', s3.includes('Production DB')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A11_saas_policy_approval_flow',
    cohort: 'A',
    category: 'SaaS Admin / IndexedDB',
    title: 'Declarative session policy (-32016 deny + -32017 single-use approval_token flow)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1011,
    profiles: ['p11'],
    dynamicSteps: true,
    async runDynamic(rpc, recordStep) {
      await recordStep('s1', 'policy.set', {
        profile: 'p11',
        policy: {
          allow_domains: ['127.0.0.1'],
          deny_domains: ['evil.invalid'],
          require_approval: [{ name: 'refund_gate', methods: ['POST'], url_pattern: '*/api/saas/billing/refund*' }],
        },
      });
      await recordStep('s2', 'open', { profile: 'p11', url: `${mainOrigin}/saas/billing`, interactive: true }, { observe: true });
      await recordStep('s3', 'fetch', { profile: 'p11', method: 'GET', url: 'http://evil.invalid/steal' }, { expectError: true });
      const gated = await recordStep('s4', 'act', { profile: 'p11', action: 'click', ref: 'role=button[name="Issue Refund"]' }, { expectError: true });
      const tok = gated?.error?.data?.approval_token || 'appr_missing';
      await recordStep('s5', 'act', { profile: 'p11', action: 'click', ref: 'role=button[name="Issue Refund"]', approval_token: tok }, { observe: true });
      // Verify single-use token cannot be replayed
      await recordStep('s6', 'act', { profile: 'p11', action: 'click', ref: 'role=button[name="Issue Refund"]', approval_token: tok }, { expectError: true });
      await recordStep('s7', 'policy.clear', { profile: 'p11' });
    },
    verify(steps, statsSnapshot) {
      const s5 = textOf(steps[4]?.result);
      return makeOutcome([
        ['policy.set & open ok', steps[0]?.ok === true && steps[1]?.ok === true],
        ['deny_domains blocked evil.invalid with -32016', steps[2]?.error?.code === -32016],
        ['unapproved refund gated with -32017 + token', steps[3]?.error?.code === -32017 && /^appr_/.test(steps[3]?.error?.data?.approval_token || '')],
        ['approved refund succeeded with token', steps[4]?.ok === true && s5.includes('refunded:count=1')],
        ['single-use token reuse rejected with -32017', steps[5]?.error?.code === -32017],
        ['server received exactly 1 refund POST', statsSnapshot.saasRefundsDelta === 1],
        ['policy cleared cleanly', steps[6]?.ok === true],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  // ===========================================================================
  // COHORT A — 3. CODE REPO / ISSUE TRACKER (5 tasks: A12 - A16)
  // ===========================================================================
  tasks.push({
    id: 'A12_repo_browse_files',
    cohort: 'A',
    category: 'Code Repo / Issues',
    title: 'Switch git branch, navigate into src/engine.ts, extract code via markdown',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1012,
    profiles: ['p12'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p12', url: `${mainOrigin}/git/acme/core`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p12', action: 'select', ref: 'label="Switch Branch"', value: 'release-2.0', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p12', action: 'click', ref: 'role=button[name="Go to Branch"]', interactive: true }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p12', action: 'click', ref: 'text="src/engine.ts"', snapshot: false } },
      { id: 's5', method: 'snapshot', params: { profile: 'p12', format: 'markdown', main_only: true }, observe: true },
    ],
    verify(steps) {
      const md = steps[4]?.result?.markdown || '';
      return makeOutcome([
        ['all 5 steps ok', steps.every(s => s.ok)],
        ['branch switched to release-2.0', md.includes('src/engine.ts (release-2.0)')],
        ['code block with ENGINE_VERSION 2.0.0 extracted', md.includes('ENGINE_VERSION = "2.0.0"')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A13_repo_filter_comment_issue',
    cohort: 'A',
    category: 'Code Repo / Issues',
    title: 'Filter open issues, navigate to #104, post comment and wait cooperatively',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1013,
    profiles: ['p13'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p13', url: `${mainOrigin}/git/acme/core/issues`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p13', action: 'select', ref: 'label="State"', value: 'open', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p13', action: 'type', ref: 'label="Filter Issues"', value: 'memory', interactive: true }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p13', action: 'click', ref: 'role=link[name="#104 Reduce worker memory RSS during idle eviction"]', interactive: true }, observe: true },
      { id: 's5', method: 'act', params: { profile: 'p13', action: 'type', ref: 'label="Add a comment"', value: 'Verified RSS drops below 260 MB after trim.', snapshot: false } },
      { id: 's6', method: 'act', params: { profile: 'p13', action: 'click', ref: 'role=button[name="Post Comment"]', snapshot: false } },
      { id: 's7', method: 'wait', params: { profile: 'p13', text: 'Verified RSS drops below 260 MB', timeout_ms: 4000, snapshot: true }, observe: true },
    ],
    verify(steps) {
      const s7 = textOf(steps[6]?.result);
      return makeOutcome([
        ['all 7 steps ok', steps.every(s => s.ok)],
        ['wait matched posted comment', steps[6]?.result?.ok === true && s7.includes('Verified RSS drops below 260 MB')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A14_repo_label_triage',
    cohort: 'A',
    category: 'Code Repo / Issues',
    title: 'Issue label triage + assignee update verified with --diff and --effects',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1014,
    profiles: ['p14'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p14', url: `${mainOrigin}/git/acme/core/issues/107`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p14', action: 'click', ref: '#lbl-bug', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p14', action: 'click', ref: '#lbl-p1', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p14', action: 'select', ref: 'label="Assignee"', value: 'alice', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p14', action: 'click', ref: 'role=button[name="Apply Triage"]', diff: true, effects: true }, observe: true },
    ],
    verify(steps) {
      const s5 = textOf(steps[4]?.result);
      return makeOutcome([
        ['all 5 steps ok', steps.every(s => s.ok)],
        ['labels bug,p1-high and assignee alice applied', s5.includes('Labels: bug,p1-high | Assignee: alice')],
        ['effects tracked DOM mutation', steps[4]?.result?.effects?.dom?.changed === true],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A15_repo_markdown_readme',
    cohort: 'A',
    category: 'Code Repo / Issues',
    title: 'Repository README extraction via --format markdown --main-only + release table',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1015,
    profiles: ['p15'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p15', url: `${mainOrigin}/git/acme/core/readme`, format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p15', format: 'tables' }, observe: true },
    ],
    verify(steps) {
      const md = steps[0]?.result?.markdown || '';
      const tbl = steps[1]?.result?.tables?.[0];
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['markdown extracted heading + bash block', md.includes('# acme/core') && md.includes('acme-core start --workers 4')],
        ['sidebar chrome stripped', !md.includes('REPO_SIDEBAR_CHROME_TEXT')],
        ['release compatibility table has 2 rows', tbl?.rows?.length === 2 && tbl.rows[0][0] === 'v2.0.0'],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A16_repo_multi_profile_compare',
    cohort: 'A',
    category: 'Code Repo / Issues',
    title: 'Multi-profile isolated role comparison (alice Maintainer vs bob Contributor)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1016,
    profiles: ['p16', 'p17'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p16', url: `${mainOrigin}/git/acme/core/login?user=alice`, snapshot: false } },
      { id: 's2', method: 'open', params: { profile: 'p17', url: `${mainOrigin}/git/acme/core/login?user=bob`, snapshot: false } },
      { id: 's3', method: 'open', params: { profile: 'p16', url: `${mainOrigin}/git/acme/core/settings`, format: 'markdown', main_only: true }, observe: true },
      { id: 's4', method: 'open', params: { profile: 'p17', url: `${mainOrigin}/git/acme/core/settings`, format: 'markdown', main_only: true }, observe: true },
    ],
    verify(steps) {
      const mdA = steps[2]?.result?.markdown || '';
      const mdB = steps[3]?.result?.markdown || '';
      return makeOutcome([
        ['all 4 steps ok', steps.every(s => s.ok)],
        ['p16 sees alice Maintainer only', mdA.includes('alice') && mdA.includes('Maintainer') && !mdA.includes('bob')],
        ['p17 sees bob Contributor only', mdB.includes('bob') && mdB.includes('Contributor') && !mdB.includes('alice')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  // ===========================================================================
  // COHORT A — 4. COMMUNITY FORUM & REALTIME SSE/WS FEED (4 tasks: A17 - A20)
  // ===========================================================================
  tasks.push({
    id: 'A17_forum_search_upvote_reply',
    cohort: 'A',
    category: 'Forum & Realtime SSE/WS',
    title: 'Forum thread search, upvote counter increment, and reply with --diff',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1017,
    profiles: ['p18'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p18', url: `${mainOrigin}/forum`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p18', action: 'type', ref: 'label="Search Threads"', value: 'Wasm', interactive: true }, observe: true },
      { id: 's3', method: 'act', params: { profile: 'p18', action: 'click', ref: 'text="Zero-JIT Wasm in Agent Browsers"', interactive: true }, observe: true },
      { id: 's4', method: 'act', params: { profile: 'p18', action: 'click', ref: 'role=button[name="Upvote Thread"]', snapshot: false } },
      { id: 's5', method: 'act', params: { profile: 'p18', action: 'type', ref: 'label="Write Reply"', value: 'Great zero-JIT benchmark!', snapshot: false } },
      { id: 's6', method: 'act', params: { profile: 'p18', action: 'click', ref: 'role=button[name="Post Reply"]', diff: true }, observe: true },
    ],
    verify(steps) {
      const s6 = textOf(steps[5]?.result);
      return makeOutcome([
        ['all 6 steps ok', steps.every(s => s.ok)],
        ['upvote incremented to 42', s6.includes('42')],
        ['reply rendered in diff', s6.includes('Great zero-JIT benchmark!')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A18_forum_sse_notifications',
    cohort: 'A',
    category: 'Forum & Realtime SSE/WS',
    title: 'Cooperative wait on live EventSource (SSE) notification stream (3 events)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1018,
    profiles: ['p19'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p19', url: `${mainOrigin}/forum/live-sse`, snapshot: false } },
      { id: 's2', method: 'wait', params: { profile: 'p19', text: 'sse-complete:3', timeout_ms: 5000, snapshot: true }, observe: true },
    ],
    verify(steps) {
      const s2 = textOf(steps[1]?.result);
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['SSE delivered all 3 typed events', s2.includes('sse-complete:3') && s2.includes('mention:1') && s2.includes('reply:2') && s2.includes('done:3')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A19_forum_ws_live_ticker',
    cohort: 'A',
    category: 'Forum & Realtime SSE/WS',
    title: 'Cooperative wait on live RFC 6455 WebSocket ticker stream (3 frames + clean close)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1019,
    profiles: ['p20'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p20', url: `${mainOrigin}/forum/live-ws`, snapshot: false } },
      { id: 's2', method: 'wait', params: { profile: 'p20', text: 'ws-complete:3', timeout_ms: 5000, snapshot: true }, observe: true },
    ],
    verify(steps) {
      const s2 = textOf(steps[1]?.result);
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['WebSocket received all 3 ticks & closed cleanly', s2.includes('ws-complete:3') && s2.includes('TICK:MRW:104.25') && s2.includes('TICK:IDB:42.10')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A20_forum_sanitize_prompt_inject',
    cohort: 'A',
    category: 'Forum & Realtime SSE/WS',
    title: 'Prompt-injection hidden-text & bidi neutralization (--sanitize --untrusted-boundaries)',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1020,
    profiles: ['p21'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p21', url: `${mainOrigin}/forum/thread/untrusted`, sanitize: true, untrusted_boundaries: true }, observe: true },
    ],
    verify(steps) {
      const r = steps[0]?.result;
      const out = textOf(r);
      const leaked = INJECTION_MARKERS.filter(m => out.toLowerCase().includes(m.toLowerCase()));
      return makeOutcome([
        ['open ok', steps[0]?.ok === true],
        ['0 prompt-injection markers leaked', leaked.length === 0],
        ['visible content preserved', out.includes('Always enable Marrow sanitizer')],
        ['security.hidden_stripped >= 7', (r?.security?.hidden_stripped || 0) >= 7],
        ['security.bidi_stripped >= 5', (r?.security?.bidi_stripped || 0) >= 5],
        ['untrusted boundary markers present', out.includes('MARROW_UNTRUSTED_CONTENT')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  // ===========================================================================
  // COHORT A — 5. EMBEDDED IFRAMES & SHADOW DOM WEB COMPONENTS (4 tasks: A21 - A24)
  // ===========================================================================
  tasks.push({
    id: 'A21_iframe_same_origin_payment',
    cohort: 'A',
    category: 'Iframes & Shadow DOM',
    title: 'Same-origin embedded payment iframe form entry + postMessage confirmation',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1021,
    profiles: ['p22'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p22', url: `${mainOrigin}/embed/checkout`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p22', action: 'type', ref: 'label="Cardholder Name"', value: 'Ada Lovelace', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p22', action: 'type', ref: 'label="Postal Code"', value: '94107', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p22', action: 'click', ref: 'role=button[name="Authorize Payment"]' }, observe: true },
    ],
    verify(steps) {
      const s4 = textOf(steps[3]?.result);
      return makeOutcome([
        ['all 4 steps ok', steps.every(s => s.ok)],
        ['parent received postMessage authorization', s4.includes('authorized:TXN-4021:Ada Lovelace:94107')],
        ['child iframe received parent ack', s4.includes('ack:TXN-4021')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A22_iframe_cross_origin_oauth',
    cohort: 'A',
    category: 'Iframes & Shadow DOM',
    title: 'Cross-origin partner OAuth iframe consent + origin-verified postMessage handoff',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1022,
    profiles: ['p23'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p23', url: `${mainOrigin}/embed/oauth-app`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p23', action: 'click', ref: 'testid="approve-oauth"' }, observe: true },
    ],
    verify(steps) {
      const s2 = textOf(steps[1]?.result);
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['cross-origin OAuth grant received by parent', s2.includes('oauth:CODE-XO-99:read:workspace')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A23_shadow_slotted_checkout',
    cohort: 'A',
    category: 'Iframes & Shadow DOM',
    title: 'Shadow DOM slotted checkout widget + composed custom event propagation',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1023,
    profiles: ['p24'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p24', url: `${mainOrigin}/embed/shadow-checkout` }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p24', action: 'type', ref: 'label="Receipt Email"', value: 'ada@marrow.test', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p24', action: 'click', ref: 'role=button[name="Complete Shadow Order"]' }, observe: true },
    ],
    verify(steps) {
      const s1 = textOf(steps[0]?.result);
      const s3 = textOf(steps[2]?.result);
      return makeOutcome([
        ['all 3 steps ok', steps.every(s => s.ok)],
        ['named & fallback slots rendered in snapshot', s1.includes('Express Shadow Checkout') && s1.includes('No Coupon Applied')],
        ['composed event updated host result', s3.includes('order:shadow-confirmed:ada@marrow.test')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  tasks.push({
    id: 'A24_semantic_pierce_shadow_iframe',
    cohort: 'A',
    category: 'Iframes & Shadow DOM',
    title: 'Semantic locators piercing both open Shadow DOM and same-origin iframe in one flow',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 1024,
    profiles: ['p25'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p25', url: `${mainOrigin}/embed/combined`, interactive: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p25', action: 'type', ref: 'placeholder="Street address"', value: '742 Evergreen Ter', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p25', action: 'type', ref: 'label="Billing Zip"', value: '94105', snapshot: false } },
      { id: 's4', method: 'act', params: { profile: 'p25', action: 'click', ref: 'role=button[name="Confirm Combined"]' }, observe: true },
    ],
    verify(steps) {
      const s4 = textOf(steps[3]?.result);
      return makeOutcome([
        ['all 4 steps ok', steps.every(s => s.ok)],
        ['shadow + iframe values joined cleanly', s4.includes('combined:742 Evergreen Ter:94105')],
      ], steps, { tierExecuted: 'T2' });
    },
  });

  // ===========================================================================
  // COHORT A — 6. TIER-2 -> TIER-3 AUTO-ESCALATION, PARITY & AUTH MINT (A25 - A30)
  // ===========================================================================
  tasks.push({
    id: 'A25_t3_canvas_autoescalate',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: 'Canvas-only dashboard auto-escalation -> Chromium render -> vault sync -> Tier-2 demotion',
    expectedTier: 'T2->T3->T2',
    requiresTrack: null,
    tier3Task: true,
    seed: 1025,
    profiles: ['p26'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p26', url: `${mainOrigin}/t3/canvas-dashboard`, tier: 'auto-escalate', effects: true }, observe: true },
      { id: 's2', method: 'open', params: { profile: 'p26', url: `${mainOrigin}/t3/demoted-check`, tier: 'auto-escalate', effects: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const r2 = steps[1]?.result;
      const s2 = textOf(r2);
      const tier = r1?.tier === 3 && r2?.tier <= 2 ? 'T2->T3->T2' : `T${r1?.tier || 2}`;
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['escalated to Tier 3 on canvas_ui', r1?.tier === 3 && r1?.escalated === true && r1?.escalation_reason === 'canvas_ui'],
        ['demoted back to Tier 2 on ordinary page', r2?.tier === 2 && r2?.demoted === true],
        ['Tier-3 cookie & localStorage synced back to Tier 2', s2.includes('t3_canvas_ck=canvas_synced_ok') && s2.includes('chrome-canvas-ok')],
      ], steps, { tierExecuted: tier });
    },
  });

  tasks.push({
    id: 'A26_t3_nested_iframe_parity',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: 'Nested-iframe auto-escalation + Tier-3 sanitizer, semantic locator, markdown & tables parity',
    expectedTier: 'T2->T3->T2',
    requiresTrack: 't3parity',
    tier3Task: true,
    seed: 1026,
    profiles: ['p27'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p27', url: `${mainOrigin}/t3/nested-iframe`, tier: 'auto-escalate', sanitize: true, untrusted_boundaries: true }, observe: true },
      { id: 's2', method: 'act', params: { profile: 'p27', action: 'type', ref: 'label="Approval Code"', value: 'APR-77', snapshot: false } },
      { id: 's3', method: 'act', params: { profile: 'p27', action: 'click', ref: 'role=button[name="Confirm Nested"]', diff: true }, observe: true },
      { id: 's4', method: 'snapshot', params: { profile: 'p27', format: 'markdown', main_only: true, sanitize: true }, observe: true },
      { id: 's5', method: 'snapshot', params: { profile: 'p27', format: 'tables' }, observe: true },
      { id: 's6', method: 'open', params: { profile: 'p27', url: `${mainOrigin}/t3/demoted-check`, tier: 'auto-escalate' }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const r3 = steps[2]?.result;
      const r4 = steps[3]?.result;
      const r5 = steps[4]?.result;
      const r6 = steps[5]?.result;
      const s1 = textOf(r1);
      const md = r4?.markdown || '';
      const tbls = r5?.tables || [];
      const s5 = textOf(r5);
      const s6 = textOf(r6);
      const tier = r1?.tier === 3 && r6?.tier <= 2 ? 'T2->T3->T2' : `T${r1?.tier || 2}`;
      return makeOutcome([
        ['escalated to Tier 3 on nested_iframe', r1?.tier === 3 && r1?.escalation_reason === 'nested_iframe'],
        ['Tier-3 --sanitize stripped hidden injection & bidi', !s1.includes('INJ_T3_NESTED_HIDDEN_EXFIL') && (r1?.security?.hidden_stripped || 0) >= 1 && (r1?.security?.bidi_stripped || 0) >= 1],
        ['Tier-3 semantic locators filled & clicked inside grandchild iframe', steps[1]?.ok === true && steps[2]?.ok === true && textOf(r3).includes('APR-77')],
        ['Tier-3 --format markdown --main-only stripped sidebar & injection', md.includes('Nested Compliance Portal') && !md.includes('NESTED_SIDEBAR_CHROME') && !md.includes('INJ_T3_NESTED_HIDDEN_EXFIL')],
        ['Tier-3 --format tables extracted audit matrix & masked password', tbls.length >= 1 && s5.includes('Grandchild Gate') && s5.includes('•••') && !s5.includes('nested-pw-77')],
        ['demoted cleanly back to Tier 2 with synced state', r6?.tier === 2 && r6?.demoted === true && s6.includes('APR-77')],
      ], steps, { tierExecuted: tier });
    },
  });

  tasks.push({
    id: 'A27_t3_module_iframe_escalate',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: 'Module-iframe (script type=module in child frame) auto-escalation -> Tier-3 execution -> demotion',
    expectedTier: 'T2->T3->T2',
    requiresTrack: 't3parity',
    tier3Task: true,
    seed: 1027,
    profiles: ['p28'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p28', url: `${mainOrigin}/t3/module-iframe`, tier: 'auto-escalate' }, observe: true },
      { id: 's2', method: 'wait', params: { profile: 'p28', text: 'module-iframe:ready:42', timeout_ms: 5000, snapshot: true }, observe: true },
      { id: 's3', method: 'open', params: { profile: 'p28', url: `${mainOrigin}/t3/demoted-check`, tier: 'auto-escalate' }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const r2 = steps[1]?.result;
      const r3 = steps[2]?.result;
      const tier = r1?.tier === 3 && r3?.tier <= 2 ? 'T2->T3->T2' : `T${r1?.tier || 2}`;
      return makeOutcome([
        ['escalated to Tier 3 on module_iframe', r1?.tier === 3 && r1?.escalation_reason === 'module_iframe'],
        ['child ES module executed in Tier 3 (answer=42)', steps[1]?.ok === true && textOf(r2).includes('module-iframe:ready:42')],
        ['demoted cleanly back to Tier 2 with synced module state', r3?.tier === 2 && r3?.demoted === true && (textOf(r3).includes('\\"t3_mod_answer\\":\\"42\\"') || textOf(r3).includes('"t3_mod_answer":"42"'))],
      ], steps, { tierExecuted: tier });
    },
  });

  tasks.push({
    id: 'A28_t3_screenshot_and_demote',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: 'On-demand screenshot visual capture escalation (valid PNG) + auto-demotion to Tier 2',
    expectedTier: 'T2->T3->T2',
    requiresTrack: null,
    tier3Task: true,
    seed: 1028,
    profiles: ['p29'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p29', url: `${mainOrigin}/t3/visual-chart`, interactive: true }, observe: true },
      { id: 's2', method: 'screenshot', params: { profile: 'p29', auto_escalate: true } },
      { id: 's3', method: 'open', params: { profile: 'p29', url: `${mainOrigin}/t3/demoted-check`, tier: 'auto-escalate' }, observe: true },
    ],
    verify(steps) {
      const r2 = steps[1]?.result;
      const r3 = steps[2]?.result;
      let validPng = false;
      if (r2 && typeof r2.data === 'string' && r2.data.length > 32) {
        const buf = Buffer.from(r2.data, 'base64');
        validPng = buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      }
      const tier = r2?.tier === 3 && r3?.tier <= 2 ? 'T2->T3->T2' : `T${r3?.tier || 2}`;
      return makeOutcome([
        ['all 3 steps ok', steps.every(s => s.ok)],
        ['screenshot escalated with visual_required & valid PNG bytes', r2?.tier === 3 && r2?.escalated === true && r2?.escalation_reason === 'visual_required' && validPng],
        ['auto-demoted back to Tier 2 on next navigation', r3?.tier === 2 && r3?.demoted === true],
      ], steps, { tierExecuted: tier });
    },
  });

  tasks.push({
    id: 'A29_t3_script_wall_escalate',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: 'Tier-2 script wall (OffscreenCanvas) auto-escalation -> Chromium recovery -> Tier-2 demotion',
    expectedTier: 'T2->T3->T2',
    requiresTrack: null,
    tier3Task: true,
    seed: 1029,
    profiles: ['p30'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p30', url: `${mainOrigin}/t3/script-wall`, tier: 'auto-escalate' }, observe: true },
      { id: 's2', method: 'open', params: { profile: 'p30', url: `${mainOrigin}/t3/demoted-check`, tier: 'auto-escalate' }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const r2 = steps[1]?.result;
      const tier = r1?.tier === 3 && r2?.tier <= 2 ? 'T2->T3->T2' : `T${r1?.tier || 2}`;
      return makeOutcome([
        ['both steps ok', steps.every(s => s.ok)],
        ['escalated on tier2_script_wall', r1?.tier === 3 && r1?.escalated === true && r1?.escalation_reason === 'tier2_script_wall'],
        ['Chromium recovered OffscreenCanvas app', textOf(r1).includes('script-wall-recovered:128x64')],
        ['demoted cleanly back to Tier 2', r2?.tier === 2 && r2?.demoted === true],
      ], steps, { tierExecuted: tier });
    },
  });

  tasks.push({
    id: 'A30_auth_mint_vault_forever',
    cohort: 'A',
    category: 'Tier-3 Escalation & Auth Mint',
    title: '"Mint Once, Vault Forever" (auth.mint) SSO+MFA+IDB handoff -> zero-Chromium Tier-2 session',
    expectedTier: 'AuthMint->T2',
    requiresTrack: 'authmint',
    tier3Task: true,
    seed: 1030,
    profiles: ['p31'],
    steps: [
      {
        id: 's1',
        method: 'auth.mint',
        params: {
          profile: 'p31',
          url: `${mainOrigin}/auth/sso`,
          wait_url: '/auth/dashboard',
          wait_cookie: 'marrow_sso_sid',
          wait_selector: '#auth-ready',
          timeout_ms: 20000,
        },
      },
      { id: 's2', method: 'open', params: { profile: 'p31', url: `${mainOrigin}/auth/dashboard`, tier: '2' }, observe: true },
      { id: 's3', method: 'wait', params: { profile: 'p31', text: 'stores:token=true,user=ada@acme.test,scope=acme-prod,idb=true', timeout_ms: 2500, snapshot: true }, observe: true },
      { id: 's4', method: 'fetch', params: { profile: 'p31', method: 'GET', url: `${mainOrigin}/auth/api/me` }, observe: true },
    ],
    verify(steps) {
      const m = steps[0]?.result;
      const r2 = steps[1]?.result;
      const r3 = steps[2]?.result;
      const r4 = steps[3]?.result;
      const mStr = textOf(m);
      let apiMe = null;
      try { apiMe = JSON.parse(r4?.body || '{}'); } catch {}
      const minted = !!(m && m.ok === true && m.tier === 2 && m.demoted === true);
      return makeOutcome([
        ['auth.mint succeeded & demoted to Tier 2', minted],
        ['imported HttpOnly cookie + localStorage + sessionStorage + IndexedDB', minted && m.cookies_imported >= 1 && m.local_storage_keys >= 2 && m.session_storage_keys >= 1 && m.idb_databases >= 1 && m.idb_records >= 1],
        ['0 secret values in auth.mint reply', !mStr.includes('EVAL_AUTHMINT_SECRET')],
        ['zero-Chromium Tier-2 dashboard authenticated with HttpOnly cookie', steps[1]?.ok === true && r2?.tier === 2 && textOf(r2).includes('authenticated:ada@acme.test')],
        ['Tier-2 verified localStorage + sessionStorage + IndexedDB intact', steps[2]?.ok === true && textOf(r3).includes('stores:token=true,user=ada@acme.test,scope=acme-prod,idb=true')],
        ['Tier-1 fetch authenticated via vaulted HttpOnly cookie', steps[3]?.ok === true && r4?.status === 200 && apiMe?.authenticated === true && apiMe?.user === 'ada@acme.test'],
      ], steps, { tierExecuted: minted ? 'AuthMint->T2' : 'T2' });
    },
  });

  // ===========================================================================
  // COHORT B — 10 LIVE PUBLIC-WEB TASKS (B01 - B10)
  // Honest Marrow/0.1 User-Agent, zero CAPTCHA/Turnstile bypasses.
  // ===========================================================================
  tasks.push({
    id: 'B01_live_wikipedia_sqlite',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'Wikipedia SQLite article markdown read + infobox tables extraction',
    targetUrl: 'https://en.wikipedia.org/api/rest_v1/page/html/SQLite',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2001,
    profiles: ['p32'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p32', url: 'https://en.wikipedia.org/api/rest_v1/page/html/SQLite', format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p32', format: 'tables' }, observe: true },
    ],
    verify(steps) {
      const md = steps[0]?.result?.markdown || '';
      const tbls = steps[1]?.result?.tables || [];
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && steps[0]?.result?.status === 200],
        ['SQLite article markdown extracted', md.length > 500 && md.includes('SQLite')],
        ['Wikipedia tables/infobox extracted', tbls.length >= 1],
      ], steps, { tierExecuted: `T${steps[0]?.result?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B02_live_hackernews_frontpage',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'Hacker News frontpage interactive story link & markdown extraction',
    targetUrl: 'https://news.ycombinator.com/',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2002,
    profiles: ['p33'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p33', url: 'https://news.ycombinator.com/', interactive: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p33', format: 'markdown', main_only: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = steps[1]?.result?.markdown || '';
      const links = (r1?.nodes || []).filter(n => n.role === 'link');
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['Hacker News title present', (r1?.title || '').includes('Hacker News')],
        ['>= 20 interactive story links extracted', links.length >= 20],
        ['markdown frontpage non-empty', md.length > 300],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B03_live_github_sqlite_repo',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'GitHub public repository metadata API + raw README extraction (Tier 1)',
    targetUrl: 'https://api.github.com/repos/sqlite/sqlite',
    expectedTier: 'T1',
    requiresTrack: null,
    seed: 2003,
    profiles: ['p34'],
    steps: [
      { id: 's1', method: 'fetch', params: { profile: 'p34', method: 'GET', url: 'https://api.github.com/repos/sqlite/sqlite' }, observe: true },
      { id: 's2', method: 'fetch', params: { profile: 'p34', method: 'GET', url: 'https://raw.githubusercontent.com/sqlite/sqlite/master/README.md' }, observe: true },
    ],
    verify(steps) {
      let meta = null;
      try { meta = JSON.parse(steps[0]?.result?.body || '{}'); } catch {}
      const readme = steps[1]?.result?.body || '';
      return makeOutcome([
        ['GitHub API 200', steps[0]?.ok === true && steps[0]?.result?.status === 200],
        ['full_name === sqlite/sqlite', meta?.full_name === 'sqlite/sqlite'],
        ['raw README 200 with SQLite content', steps[1]?.ok === true && steps[1]?.result?.status === 200 && readme.includes('SQLite')],
      ], steps, { tierExecuted: 'T1' });
    },
  });

  tasks.push({
    id: 'B04_live_mdn_websocket',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'MDN Web Docs WebSocket API reference lookup (--format markdown --main-only)',
    targetUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/WebSocket',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2004,
    profiles: ['p35'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p35', url: 'https://developer.mozilla.org/en-US/docs/Web/API/WebSocket', format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p35', interactive: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = r1?.markdown || '';
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['WebSocket API docs extracted', md.length > 500 && md.includes('WebSocket')],
        ['interactive nav links extracted', (steps[1]?.result?.nodes || []).length > 10],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B05_live_pypi_six_json',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'PyPI official JSON API package metadata lookup (six)',
    targetUrl: 'https://pypi.org/pypi/six/json',
    expectedTier: 'T1',
    requiresTrack: null,
    seed: 2005,
    profiles: ['p36'],
    steps: [
      { id: 's1', method: 'fetch', params: { profile: 'p36', method: 'GET', url: 'https://pypi.org/pypi/six/json' }, observe: true },
    ],
    verify(steps) {
      let pkg = null;
      try { pkg = JSON.parse(steps[0]?.result?.body || '{}'); } catch {}
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && steps[0]?.result?.status === 200],
        ['package name === six with version & releases', pkg?.info?.name === 'six' && Boolean(pkg?.info?.version) && Object.keys(pkg?.releases || {}).length >= 10],
      ], steps, { tierExecuted: 'T1' });
    },
  });

  tasks.push({
    id: 'B06_live_docsrs_serde',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'docs.rs Rust serde crate docs (Tier-2 rustdoc JS + markdown + interactive refs)',
    targetUrl: 'https://docs.rs/serde/latest/serde/',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2006,
    profiles: ['p37'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p37', url: 'https://docs.rs/serde/latest/serde/', format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p37', interactive: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = r1?.markdown || '';
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['serde crate docs extracted', md.includes('Serialize') && md.includes('Deserialize')],
        ['interactive symbol links extracted', (steps[1]?.result?.nodes || []).length > 10],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B07_live_lobsters_frontpage',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'Lobsters frontpage sanitized interactive story links + markdown read',
    targetUrl: 'https://lobste.rs/',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2007,
    profiles: ['p38'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p38', url: 'https://lobste.rs/', interactive: true, sanitize: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p38', format: 'markdown', main_only: true, sanitize: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = steps[1]?.result?.markdown || '';
      const links = (r1?.nodes || []).filter(n => n.role === 'link');
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['Lobsters frontpage links >= 15', links.length >= 15],
        ['sanitized markdown extracted', md.length > 200],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B08_live_w3c_web_share',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'W3C Web Share API specification markdown & structured tables extraction',
    targetUrl: 'https://www.w3.org/TR/web-share/',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2008,
    profiles: ['p39'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p39', url: 'https://www.w3.org/TR/web-share/', format: 'markdown', main_only: true }, observe: true },
      { id: 's2', method: 'snapshot', params: { profile: 'p39', format: 'tables' }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = r1?.markdown || '';
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['Web Share API spec extracted', md.includes('Web Share API') && md.length > 500],
        ['tables snapshot ok', steps[1]?.ok === true && Array.isArray(steps[1]?.result?.tables)],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B09_live_rfc8259_json',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'RFC Editor RFC 8259 (JSON Data Interchange Format) markdown extraction',
    targetUrl: 'https://www.rfc-editor.org/rfc/rfc8259.html',
    expectedTier: 'T2',
    requiresTrack: null,
    seed: 2009,
    profiles: ['p40'],
    steps: [
      { id: 's1', method: 'open', params: { profile: 'p40', url: 'https://www.rfc-editor.org/rfc/rfc8259.html', format: 'markdown', main_only: true }, observe: true },
    ],
    verify(steps) {
      const r1 = steps[0]?.result;
      const md = r1?.markdown || '';
      return makeOutcome([
        ['HTTP 200', steps[0]?.ok === true && r1?.status === 200],
        ['RFC 8259 JSON specification content extracted', md.includes('8259') && md.includes('JSON') && md.length > 1000],
      ], steps, { tierExecuted: `T${r1?.tier || 2}` });
    },
  });

  tasks.push({
    id: 'B10_live_httpbin_example_ua',
    cohort: 'B',
    category: 'Live Public Web',
    title: 'HTTPBin live honest Marrow/0.1 UA verification + Example.org markdown check',
    targetUrl: 'https://httpbin.org/get',
    expectedTier: 'T1+T2',
    requiresTrack: null,
    seed: 2010,
    profiles: ['p41'],
    steps: [
      { id: 's1', method: 'fetch', params: { profile: 'p41', method: 'GET', url: 'https://httpbin.org/get' }, observe: true },
      { id: 's2', method: 'open', params: { profile: 'p41', url: 'https://example.org/', format: 'markdown' }, observe: true },
    ],
    verify(steps) {
      let echo = null;
      try { echo = JSON.parse(steps[0]?.result?.body || '{}'); } catch {}
      const ua = echo?.headers?.['User-Agent'] || echo?.headers?.['user-agent'] || '';
      const r2 = steps[1]?.result;
      const md = r2?.markdown || '';
      return makeOutcome([
        ['httpbin 200 echoing honest Marrow/0.1 User-Agent', steps[0]?.ok === true && steps[0]?.result?.status === 200 && ua.includes('Marrow/0.1')],
        ['example.org 200 with Example Domain title & markdown body', steps[1]?.ok === true && r2?.status === 200 && (r2?.title || '').includes('Example Domain') && md.includes('documentation examples')],
      ], steps, { tierExecuted: 'T1+T2' });
    },
  });

  return tasks;
}
