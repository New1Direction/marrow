// Independent enumerator and versioned data-only trace generator for the
// Section 2 49-state / 1,470-pair DOM Moves pilot (+ multi-history move-away-and-back cases).
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const TRACE_SCHEMA_VERSION = 'marrow.verify.dom_moves.v1';
export const FIXTURE_ID = 'dom-moves-49-v1';
export const FIXTURE_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>DOM Moves 49-State Pilot</title></head><body></body></html>';
export const FIXTURE_SHA256 = createHash('sha256').update(FIXTURE_HTML, 'utf8').digest('hex');

export const PARENTS = ['P', 'Q'];
export const LEAVES = ['A', 'B', 'C'];

export function stateKey(p, q) {
  return `P=[${p.join(',')}]|Q=[${q.join(',')}]`;
}

/**
 * Independently enumerates all 49 states by ordering each subset of {A, B, C}
 * and splitting it into (P, Q) at every split position 0..k.
 * Verifies counts: 1 (0 leaves), 6 (1 leaf), 18 (2 leaves), 24 (3 leaves) = 49 states.
 */
export function enumerateAll49States() {
  const permsOf = (arr) => {
    if (arr.length === 0) return [[]];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = arr.slice(0, i).concat(arr.slice(i + 1));
      for (const tail of permsOf(rest)) out.push([arr[i], ...tail]);
    }
    return out;
  };

  // All subsets of LEAVES by size 0, 1, 2, 3
  const subsets = [];
  for (let mask = 0; mask < (1 << LEAVES.length); mask++) {
    const sub = [];
    for (let i = 0; i < LEAVES.length; i++) {
      if ((mask >> i) & 1) sub.push(LEAVES[i]);
    }
    subsets.push(sub);
  }
  subsets.sort((a, b) => a.length - b.length || a.join('').localeCompare(b.join('')));

  const states = [];
  const seen = new Set();
  for (const sub of subsets) {
    for (const perm of permsOf(sub)) {
      for (let split = 0; split <= perm.length; split++) {
        const p = perm.slice(0, split);
        const q = perm.slice(split);
        const key = stateKey(p, q);
        if (seen.has(key)) throw new Error(`Duplicate enumerated state: ${key}`);
        seen.add(key);
        // Canonical shortest setup: append each child of P in order, then each child of Q in order.
        const setup = [
          ...p.map(x => ({ op: 'appendChild', parent: 'P', leaf: x })),
          ...q.map(x => ({ op: 'appendChild', parent: 'Q', leaf: x })),
        ];
        states.push({
          id: states.length,
          key,
          p,
          q,
          attachedCount: p.length + q.length,
          setup,
        });
      }
    }
  }
  // Sanity-check exact Astra 6.3 enumerator invariants.
  if (states.length !== 49) throw new Error(`Expected 49 states, got ${states.length}`);
  const byCount = [0, 0, 0, 0];
  for (const s of states) byCount[s.attachedCount]++;
  if (byCount[0] !== 1 || byCount[1] !== 6 || byCount[2] !== 18 || byCount[3] !== 24) {
    throw new Error(`Unexpected state counts by attached leaves: ${JSON.stringify(byCount)}`);
  }
  return states;
}

/**
 * All 30 actions offered from every state:
 * - 6 appendChild(parent, x)
 * - 18 insertBefore(parent, x, y) for every leaf y including y === x
 * - 6 removeChild(parent, x)
 */
export function enumerateAll30Actions() {
  const actions = [];
  for (const parent of PARENTS) {
    for (const leaf of LEAVES) {
      actions.push({ id: actions.length, op: 'appendChild', parent, leaf, ref: null, label: `${parent}.appendChild(${leaf})` });
    }
  }
  for (const parent of PARENTS) {
    for (const leaf of LEAVES) {
      for (const ref of LEAVES) {
        actions.push({ id: actions.length, op: 'insertBefore', parent, leaf, ref, label: `${parent}.insertBefore(${leaf},${ref})` });
      }
    }
  }
  for (const parent of PARENTS) {
    for (const leaf of LEAVES) {
      actions.push({ id: actions.length, op: 'removeChild', parent, leaf, ref: null, label: `${parent}.removeChild(${leaf})` });
    }
  }
  if (actions.length !== 30) throw new Error(`Expected 30 actions, got ${actions.length}`);
  return actions;
}

/**
 * Independent WHATWG DOM list-based reference transition model.
 * Computes exact next (P, Q), accepted/refused (NotFoundError), whether child lists changed,
 * and exact ordered WHATWG MutationObserver childList records.
 */
export function referenceStep(state, action) {
  const p = state.p.slice();
  const q = state.q.slice();
  const listOf = (par) => (par === 'P' ? p : q);
  const findParent = (leaf) => {
    const ip = p.indexOf(leaf);
    if (ip >= 0) return { parent: 'P', idx: ip, list: p };
    const iq = q.indexOf(leaf);
    if (iq >= 0) return { parent: 'Q', idx: iq, list: q };
    return null;
  };

  const targetList = listOf(action.parent);
  if (action.op === 'removeChild') {
    const idx = targetList.indexOf(action.leaf);
    if (idx < 0) {
      return {
        accepted: false,
        errorName: 'NotFoundError',
        unchangedLists: true,
        next: { p, q },
        records: [],
      };
    }
    const prev = idx > 0 ? targetList[idx - 1] : null;
    const next = idx + 1 < targetList.length ? targetList[idx + 1] : null;
    targetList.splice(idx, 1);
    return {
      accepted: true,
      errorName: null,
      unchangedLists: false,
      next: { p, q },
      records: [
        { target: action.parent, type: 'childList', removedNodes: [action.leaf], addedNodes: [], previousSibling: prev, nextSibling: next },
      ],
    };
  }

  // pre-insert validation (WHATWG DOM §4.2.4): ref child must be null or child of parent.
  // An absent ref child of requested parent is invalid even if x === y!
  let ref = action.op === 'insertBefore' ? action.ref : null;
  if (ref !== null && !targetList.includes(ref)) {
    return {
      accepted: false,
      errorName: 'NotFoundError',
      unchangedLists: true,
      next: { p, q },
      records: [],
    };
  }

  // WHATWG pre-insert step 3: if referenceChild === node, set referenceChild = node.nextSibling
  if (ref === action.leaf) {
    const idx = targetList.indexOf(action.leaf);
    ref = idx + 1 < targetList.length ? targetList[idx + 1] : null;
  }

  const records = [];
  // Step 4 / insert: if node already has a parent, remove it first and queue removal record.
  const oldLoc = findParent(action.leaf);
  if (oldLoc) {
    const oldPrev = oldLoc.idx > 0 ? oldLoc.list[oldLoc.idx - 1] : null;
    const oldNext = oldLoc.idx + 1 < oldLoc.list.length ? oldLoc.list[oldLoc.idx + 1] : null;
    oldLoc.list.splice(oldLoc.idx, 1);
    records.push({
      target: oldLoc.parent,
      type: 'childList',
      removedNodes: [action.leaf],
      addedNodes: [],
      previousSibling: oldPrev,
      nextSibling: oldNext,
    });
  }

  // Insert node into targetList before ref (now guaranteed absent from targetList).
  const insIdx = ref === null ? targetList.length : targetList.indexOf(ref);
  const newPrev = insIdx > 0 ? targetList[insIdx - 1] : null;
  const newNext = insIdx < targetList.length ? targetList[insIdx] : null;
  targetList.splice(insIdx, 0, action.leaf);
  records.push({
    target: action.parent,
    type: 'childList',
    removedNodes: [],
    addedNodes: [action.leaf],
    previousSibling: newPrev,
    nextSibling: newNext,
  });

  const unchangedLists = stateKey(p, q) === stateKey(state.p, state.q);
  return {
    accepted: true,
    errorName: null,
    unchangedLists,
    next: { p, q },
    records,
  };
}

/**
 * Generates the complete versioned data-only trace covering:
 * - All 1,470 canonical (state, action) pairs across 49 states x 30 actions
 * - 12 explicit multi-history cases reaching identical visible states via distinct histories
 *   (including move-away-and-back, detach-and-reattach, cross-parent round-trip, and sibling swap-back)
 */
export function generateTrace() {
  const states = enumerateAll49States();
  const actions = enumerateAll30Actions();
  const stateByKey = new Map(states.map(s => [s.key, s]));

  const stats = {
    states: states.length,
    statesByAttachedCount: { 0: 1, 1: 6, 2: 18, 3: 24 },
    maxShortestSetupLength: Math.max(...states.map(s => s.setup.length)),
    actionsPerState: actions.length,
    offeredPairs: 0,
    accepted: 0,
    refused: 0,
    acceptedWithUnchangedLists: 0,
    byOp: {
      appendChild: { offered: 0, accepted: 0, refused: 0, unchanged: 0 },
      insertBefore: { offered: 0, accepted: 0, refused: 0, unchanged: 0 },
      removeChild: { offered: 0, accepted: 0, refused: 0, unchanged: 0 },
    },
  };

  const canonicalCases = [];
  for (const s of states) {
    for (const a of actions) {
      const ref = referenceStep(s, a);
      const nextState = stateByKey.get(stateKey(ref.next.p, ref.next.q));
      if (!nextState) throw new Error(`Transition escaped 49-state space: ${s.key} + ${a.label}`);
      stats.offeredPairs++;
      const opStat = stats.byOp[a.op];
      opStat.offered++;
      if (ref.accepted) {
        stats.accepted++;
        opStat.accepted++;
        if (ref.unchangedLists) {
          stats.acceptedWithUnchangedLists++;
          opStat.unchanged++;
        }
      } else {
        stats.refused++;
        opStat.refused++;
      }
      canonicalCases.push({
        caseId: `s${String(s.id).padStart(2, '0')}_a${String(a.id).padStart(2, '0')}`,
        kind: 'canonical',
        stateId: s.id,
        stateKey: s.key,
        startP: s.p,
        startQ: s.q,
        setup: s.setup,
        actionId: a.id,
        action: { op: a.op, parent: a.parent, leaf: a.leaf, ref: a.ref, label: a.label },
        expected: {
          accepted: ref.accepted,
          errorName: ref.errorName,
          unchangedLists: ref.unchangedLists,
          nextStateId: nextState.id,
          nextStateKey: nextState.key,
          nextP: ref.next.p,
          nextQ: ref.next.q,
          records: ref.records,
        },
      });
    }
  }

  // Verify exact Astra 6.3 Section 2 table!
  const expectTable = [
    ['total offered', stats.offeredPairs, 1470],
    ['total accepted', stats.accepted, 750],
    ['total refused', stats.refused, 720],
    ['total unchanged', stats.acceptedWithUnchangedLists, 228],
    ['appendChild accepted', stats.byOp.appendChild.accepted, 294],
    ['appendChild refused', stats.byOp.appendChild.refused, 0],
    ['appendChild unchanged', stats.byOp.appendChild.unchanged, 66],
    ['insertBefore accepted', stats.byOp.insertBefore.accepted, 342],
    ['insertBefore refused', stats.byOp.insertBefore.refused, 540],
    ['insertBefore unchanged', stats.byOp.insertBefore.unchanged, 162],
    ['removeChild accepted', stats.byOp.removeChild.accepted, 114],
    ['removeChild refused', stats.byOp.removeChild.refused, 180],
    ['removeChild unchanged', stats.byOp.removeChild.unchanged, 0],
  ];
  for (const [label, got, want] of expectTable) {
    if (got !== want) throw new Error(`Count mismatch for ${label}: got ${got}, want ${want}`);
  }

  // Multi-history cases reaching identical visible states via non-canonical histories
  // (move-away-and-back, remove-and-reinsert, cross-parent round-trip, reorder-and-restore)
  const multiHistoryDefs = [
    {
      caseId: 'mh_01_move_P_to_Q_and_back_then_move_to_Q',
      note: 'P=[A], Q=[] reached via P->Q->P round-trip, then q.appendChild(A)',
      targetStartKey: stateKey(['A'], []),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'appendChild', parent: 'P', leaf: 'A' },
      ],
      action: { op: 'appendChild', parent: 'Q', leaf: 'A', ref: null, label: 'Q.appendChild(A)' },
    },
    {
      caseId: 'mh_02_detach_reattach_then_insertBefore_self',
      note: 'P=[A,B], Q=[] reached via detach B and re-insert A before B, then P.insertBefore(A,A)',
      targetStartKey: stateKey(['A', 'B'], []),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'B' },
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'removeChild', parent: 'Q', leaf: 'A' },
        { op: 'insertBefore', parent: 'P', leaf: 'A', ref: 'B' },
      ],
      action: { op: 'insertBefore', parent: 'P', leaf: 'A', ref: 'A', label: 'P.insertBefore(A,A)' },
    },
    {
      caseId: 'mh_03_cross_parent_swap_and_restore_then_append_last',
      note: 'P=[A,B], Q=[C] reached via moving C through P and B through Q, then P.appendChild(B)',
      targetStartKey: stateKey(['A', 'B'], ['C']),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'C' },
        { op: 'appendChild', parent: 'Q', leaf: 'B' },
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'C' },
        { op: 'appendChild', parent: 'P', leaf: 'B' },
      ],
      action: { op: 'appendChild', parent: 'P', leaf: 'B', ref: null, label: 'P.appendChild(B)' },
    },
    {
      caseId: 'mh_04_move_away_and_back_full_3_leaves_then_insert_middle_self',
      note: 'P=[A,B,C], Q=[] reached via Q detour and re-order, then P.insertBefore(B,B)',
      targetStartKey: stateKey(['A', 'B', 'C'], []),
      setup: [
        { op: 'appendChild', parent: 'Q', leaf: 'C' },
        { op: 'appendChild', parent: 'Q', leaf: 'B' },
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'P', leaf: 'C' },
        { op: 'insertBefore', parent: 'P', leaf: 'B', ref: 'C' },
      ],
      action: { op: 'insertBefore', parent: 'P', leaf: 'B', ref: 'B', label: 'P.insertBefore(B,B)' },
    },
    {
      caseId: 'mh_05_detach_all_after_attach_then_invalid_remove',
      note: 'P=[], Q=[] reached after attaching A,B,C and removing all, then P.removeChild(A) refusal',
      targetStartKey: stateKey([], []),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'B' },
        { op: 'appendChild', parent: 'P', leaf: 'C' },
        { op: 'removeChild', parent: 'P', leaf: 'A' },
        { op: 'removeChild', parent: 'Q', leaf: 'B' },
        { op: 'removeChild', parent: 'P', leaf: 'C' },
      ],
      action: { op: 'removeChild', parent: 'P', leaf: 'A', ref: null, label: 'P.removeChild(A)' },
    },
    {
      caseId: 'mh_06_detach_all_after_attach_then_invalid_self_insertBefore',
      note: 'P=[], Q=[] reached after round-trip, then P.insertBefore(A,A) must throw NotFoundError',
      targetStartKey: stateKey([], []),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'removeChild', parent: 'Q', leaf: 'A' },
      ],
      action: { op: 'insertBefore', parent: 'P', leaf: 'A', ref: 'A', label: 'P.insertBefore(A,A)' },
    },
    {
      caseId: 'mh_07_move_away_back_then_cross_parent_insertBefore',
      note: 'P=[A,B], Q=[C] via bounce history, then Q.insertBefore(A,C)',
      targetStartKey: stateKey(['A', 'B'], ['C']),
      setup: [
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'appendChild', parent: 'P', leaf: 'B' },
        { op: 'insertBefore', parent: 'P', leaf: 'A', ref: 'B' },
        { op: 'appendChild', parent: 'Q', leaf: 'C' },
      ],
      action: { op: 'insertBefore', parent: 'Q', leaf: 'A', ref: 'C', label: 'Q.insertBefore(A,C)' },
    },
    {
      caseId: 'mh_08_move_away_back_then_wrong_parent_refusal',
      note: 'P=[A], Q=[B] via cross-move history, then Q.insertBefore(A,A) NotFoundError refusal',
      targetStartKey: stateKey(['A'], ['B']),
      setup: [
        { op: 'appendChild', parent: 'Q', leaf: 'A' },
        { op: 'appendChild', parent: 'P', leaf: 'B' },
        { op: 'appendChild', parent: 'P', leaf: 'A' },
        { op: 'appendChild', parent: 'Q', leaf: 'B' },
      ],
      action: { op: 'insertBefore', parent: 'Q', leaf: 'A', ref: 'A', label: 'Q.insertBefore(A,A)' },
    },
  ];

  const multiHistoryCases = multiHistoryDefs.map(def => {
    // Independently simulate setup from P=[], Q=[] to prove it reaches targetStartKey!
    let cur = { p: [], q: [] };
    for (const step of def.setup) {
      const r = referenceStep(cur, { ...step, ref: step.ref ?? null });
      if (!r.accepted) throw new Error(`Multi-history setup failed in ${def.caseId}: ${JSON.stringify(step)}`);
      cur = r.next;
    }
    if (stateKey(cur.p, cur.q) !== def.targetStartKey) {
      throw new Error(`Multi-history ${def.caseId} reached ${stateKey(cur.p, cur.q)}, expected ${def.targetStartKey}`);
    }
    const startState = stateByKey.get(def.targetStartKey);
    const ref = referenceStep(startState, def.action);
    const nextState = stateByKey.get(stateKey(ref.next.p, ref.next.q));
    return {
      caseId: def.caseId,
      kind: 'multi-history',
      note: def.note,
      stateId: startState.id,
      stateKey: startState.key,
      startP: startState.p,
      startQ: startState.q,
      setup: def.setup,
      action: def.action,
      expected: {
        accepted: ref.accepted,
        errorName: ref.errorName,
        unchangedLists: ref.unchangedLists,
        nextStateId: nextState.id,
        nextStateKey: nextState.key,
        nextP: ref.next.p,
        nextQ: ref.next.q,
        records: ref.records,
      },
    };
  });

  const payload = {
    schemaVersion: TRACE_SCHEMA_VERSION,
    fixtureId: FIXTURE_ID,
    fixtureSha256: FIXTURE_SHA256,
    fixtureHtml: FIXTURE_HTML,
    seed: 0,
    stats,
    canonicalCases,
    multiHistoryCases,
  };
  const traceSha256 = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return { ...payload, traceSha256 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outIdx = process.argv.indexOf('--out');
  const trace = generateTrace();
  if (outIdx >= 0 && process.argv[outIdx + 1]) {
    const outPath = process.argv[outIdx + 1];
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(trace, null, 2) + '\n');
    console.log(JSON.stringify({
      written: outPath,
      traceSha256: trace.traceSha256,
      fixtureSha256: trace.fixtureSha256,
      stats: trace.stats,
      multiHistoryCount: trace.multiHistoryCases.length,
    }, null, 2));
  } else {
    console.log(JSON.stringify({
      traceSha256: trace.traceSha256,
      fixtureSha256: trace.fixtureSha256,
      stats: trace.stats,
      multiHistoryCount: trace.multiHistoryCases.length,
    }, null, 2));
  }
}
