#!/usr/bin/env node
// Family 2: Live Tier 2 Marrow vs pinned Headless Chromium parity suite
// for DOM, Parsing, Selectors & Layout:
// DocumentFragment, cloneNode independence, attributes, text nodes,
// querySelectorAll document order, live collections (getElementsByTagName / ClassName),
// duplicate IDs, shadow <slot> projection, focus, supported CSS box behavior
// (getBoundingClientRect / getComputedStyle), incremental vs cold recomputation,
// and HTML parsing/serialization edge cases.

import { resolve } from 'node:path';
import {
  DEFAULT_CHROMIUM,
  assertDistinctEngines,
  assertMarrowTier2Tree,
  compareSuiteResults,
  launchMarrowTier2,
  launchPinnedChromium,
  loadKnownDiscrepancies,
  openFreshSession,
  runObservedCase,
  startFixtureServer,
  summarizeEngineMeta,
  writeReport,
} from './lib/harness.mjs';

const FIXTURE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>dom-ext-parity</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 800px; }
  .box { display: block; width: 200px; height: 50px; padding: 10px; border: 2px solid #000; background-color: rgb(255, 0, 0); }
  .box.alt { width: 320px; height: 80px; background-color: rgb(0, 128, 0); }
  .hidden { display: none; }
  .row { display: flex; flex-direction: row; width: 400px; }
  .col { width: 100px; height: 40px; }
</style>
</head><body></body></html>`;

function buildCases() {
  return [
    {
      caseId: 'dom2_01_document_fragment_order_emptying_and_observer',
      expr: `() => {
        const host = document.createElement('div');
        host.id = 'host';
        document.body.appendChild(host);
        const a = document.createElement('span'); a.id = 'A';
        const b = document.createElement('span'); b.id = 'B';
        const c = document.createElement('span'); c.id = 'C';
        host.appendChild(a);
        const frag = document.createDocumentFragment();
        frag.appendChild(b);
        frag.appendChild(c);
        const beforeFragLen = frag.childNodes.length;
        const obs = new MutationObserver(() => {});
        obs.observe(host, { childList: true });
        obs.observe(frag, { childList: true });
        const ret = host.insertBefore(frag, a);
        const recs = Array.from(obs.takeRecords(), r => ({
          target: r.target === host ? 'host' : (r.target === frag ? 'frag' : 'other'),
          added: Array.from(r.addedNodes, n => n.id),
          removed: Array.from(r.removedNodes, n => n.id),
          prev: r.previousSibling ? r.previousSibling.id : null,
          next: r.nextSibling ? r.nextSibling.id : null,
        }));
        obs.disconnect();
        const kids = Array.from(host.children, n => n.id);
        const afterFragLen = frag.childNodes.length;
        host.remove();
        return { retIsFrag: ret === frag, beforeFragLen, afterFragLen, kids, recs };
      }`,
    },
    {
      caseId: 'dom2_02_clone_node_shallow_and_deep_independence',
      expr: `() => {
        const orig = document.createElement('div');
        orig.id = 'orig';
        orig.setAttribute('data-k', 'v1');
        const child = document.createElement('p');
        child.setAttribute('data-c', 'c1');
        child.textContent = 'hello';
        orig.appendChild(child);

        const shallow = orig.cloneNode(false);
        const deep = orig.cloneNode(true);
        shallow.setAttribute('data-k', 'shallow-mut');
        deep.setAttribute('data-k', 'deep-mut');
        deep.firstChild.setAttribute('data-c', 'c2');
        deep.firstChild.textContent = 'changed';
        const extra = document.createElement('em');
        deep.appendChild(extra);

        return {
          notSameShallow: shallow !== orig,
          notSameDeep: deep !== orig,
          notSameChild: deep.firstChild !== orig.firstChild,
          shallowKids: shallow.childNodes.length,
          origAttr: orig.getAttribute('data-k'),
          origChildAttr: orig.firstChild.getAttribute('data-c'),
          origChildText: orig.firstChild.textContent,
          origKids: orig.childNodes.length,
          deepAttr: deep.getAttribute('data-k'),
          deepChildAttr: deep.firstChild.getAttribute('data-c'),
          deepChildText: deep.firstChild.textContent,
          deepKids: deep.childNodes.length,
        };
      }`,
    },
    {
      caseId: 'dom2_03_attributes_and_text_nodes_normalize',
      expr: `() => {
        const box = document.createElement('div');
        document.body.appendChild(box);
        box.setAttribute('data-a', '1');
        box.setAttribute('DATA-A', '2');
        box.classList.add('x', 'y');
        box.classList.toggle('y');
        box.classList.toggle('z', true);
        const t1 = document.createTextNode('foo');
        const t2 = document.createTextNode('');
        const t3 = document.createTextNode('bar');
        box.appendChild(t1);
        box.appendChild(t2);
        box.appendChild(t3);
        const beforeNorm = box.childNodes.length;
        box.normalize();
        const afterNorm = box.childNodes.length;
        const firstData = box.firstChild ? box.firstChild.data : null;
        const hasBefore = box.hasAttribute('data-a');
        const valA = box.getAttribute('data-a');
        box.removeAttribute('data-a');
        const hasAfter = box.hasAttribute('data-a');
        const cls = box.className;
        box.remove();
        return { beforeNorm, afterNorm, firstData, hasBefore, valA, hasAfter, cls };
      }`,
    },
    {
      caseId: 'dom2_04_selector_document_order_and_dedup',
      expr: `() => {
        const root = document.createElement('section');
        root.innerHTML = '<div id="n1" class="a b"><span id="n2" class="b"></span><div id="n3" class="a"><em id="n4" class="a b"></em></div></div><p id="n5" class="b"></p>';
        document.body.appendChild(root);
        // Comma selector list must return elements in tree pre-order WITHOUT duplicates!
        const list1 = Array.from(root.querySelectorAll('.b, .a, em, div'), el => el.id);
        const list2 = Array.from(root.querySelectorAll('div > .a, section > p'), el => el.id);
        const firstA = root.querySelector('.a')?.id || null;
        const nth = Array.from(root.querySelectorAll(':scope > *'), el => el.id);
        root.remove();
        return { list1, list2, firstA, nth };
      }`,
    },
    {
      caseId: 'dom2_05_live_collections_tag_and_class',
      expr: `() => {
        const root = document.createElement('div');
        root.innerHTML = '<span id="s1" class="hit">1</span><p id="p1" class="hit">2</p>';
        document.body.appendChild(root);
        const byTag = root.getElementsByTagName('span');
        const byCls = root.getElementsByClassName('hit');
        const lenBefore = [byTag.length, byCls.length];

        const s2 = document.createElement('span');
        s2.id = 's2';
        s2.className = 'hit';
        root.appendChild(s2);
        const lenAfterAdd = [byTag.length, byCls.length];
        const idsAfterAdd = [
          Array.from(byTag, e => e.id),
          Array.from(byCls, e => e.id),
        ];

        const p1 = root.querySelector('#p1');
        p1.className = 'miss';
        root.removeChild(root.querySelector('#s1'));
        const lenAfterMut = [byTag.length, byCls.length];
        const idsAfterMut = [
          Array.from(byTag, e => e.id),
          Array.from(byCls, e => e.id),
        ];
        root.remove();
        return { lenBefore, lenAfterAdd, idsAfterAdd, lenAfterMut, idsAfterMut };
      }`,
    },
    {
      caseId: 'dom2_06_duplicate_ids_tree_order_stability',
      expr: `() => {
        const root = document.createElement('div');
        root.innerHTML = '<div id="dup" data-v="1"></div><div id="dup" data-v="2"></div>';
        document.body.appendChild(root);
        const v1 = document.getElementById('dup')?.getAttribute('data-v');
        const qAll1 = Array.from(root.querySelectorAll('#dup'), e => e.getAttribute('data-v'));
        // Prepend an earlier #dup
        const zero = document.createElement('div');
        zero.id = 'dup';
        zero.setAttribute('data-v', '0');
        root.insertBefore(zero, root.firstChild);
        const v0 = document.getElementById('dup')?.getAttribute('data-v');
        // Remove first two #dup nodes -> third must now win
        zero.remove();
        root.firstChild.remove();
        const v2 = document.getElementById('dup')?.getAttribute('data-v');
        root.remove();
        return { v1, qAll1, v0, v2 };
      }`,
    },
    {
      caseId: 'dom2_07_shadow_dom_slot_projection_and_slotchange',
      expr: `async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<slot name="head"><span id="fb-head">fb</span></slot><slot><em id="fb-def">def</em></slot>';
        const headSlot = sr.querySelector('slot[name="head"]');
        const defSlot = sr.querySelector('slot:not([name])');
        const changes = [];
        headSlot.addEventListener('slotchange', () => changes.push('head'));
        defSlot.addEventListener('slotchange', () => changes.push('def'));

        const h1 = document.createElement('h1'); h1.id = 'H1'; h1.setAttribute('slot', 'head');
        const p1 = document.createElement('p'); p1.id = 'P1';
        host.appendChild(h1);
        host.appendChild(p1);
        await Promise.resolve();
        await Promise.resolve();

        const res1 = {
          headAssigned: headSlot.assignedElements().map(e => e.id),
          defAssigned: defSlot.assignedElements().map(e => e.id),
          h1Slot: h1.assignedSlot === headSlot,
          p1Slot: p1.assignedSlot === defSlot,
        };
        // Remove h1 -> headSlot falls back when flattened!
        h1.remove();
        await Promise.resolve();
        await Promise.resolve();
        const res2 = {
          headAssignedAfter: headSlot.assignedElements().map(e => e.id),
          headFlattenedAfter: headSlot.assignedElements({ flatten: true }).map(e => e.id),
          changes,
        };
        host.remove();
        return { res1, res2 };
      }`,
    },
    {
      caseId: 'dom2_08_focus_blur_activeElement_and_disconnect',
      expr: `() => {
        const root = document.createElement('div');
        const i1 = document.createElement('input'); i1.id = 'i1';
        const i2 = document.createElement('input'); i2.id = 'i2';
        root.appendChild(i1);
        root.appendChild(i2);
        document.body.appendChild(root);
        const log = [];
        i1.addEventListener('focus', () => log.push('i1:focus'));
        i1.addEventListener('blur', () => log.push('i1:blur'));
        i2.addEventListener('focus', () => log.push('i2:focus'));
        i2.addEventListener('blur', () => log.push('i2:blur'));

        i1.focus();
        const a1 = document.activeElement?.id || document.activeElement?.tagName;
        i2.focus();
        const a2 = document.activeElement?.id || document.activeElement?.tagName;
        i2.blur();
        const a3 = document.activeElement?.id || document.activeElement?.tagName;
        i1.focus();
        i1.remove();
        const a4 = document.activeElement?.id || document.activeElement?.tagName;
        root.remove();
        return { a1, a2, a3, a4, log };
      }`,
    },
    {
      caseId: 'dom2_09_css_box_layout_and_incremental_vs_cold_recompute',
      expr: `() => {
        const r = (el) => {
          const b = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            x: Math.round(b.x), y: Math.round(b.y),
            w: Math.round(b.width), h: Math.round(b.height),
            display: cs.display, width: cs.width, height: cs.height, bg: cs.backgroundColor,
          };
        };
        // Incremental path: start with initial tree, mutate classes & insert flex row!
        const stage = document.createElement('div');
        stage.id = 'stage';
        stage.innerHTML = '<div id="b1" class="box"></div><div id="b2" class="box hidden"></div>';
        document.body.appendChild(stage);
        const initB1 = r(stage.querySelector('#b1'));
        const initB2 = r(stage.querySelector('#b2'));

        // Mutate incrementally
        stage.querySelector('#b1').classList.add('alt');
        stage.querySelector('#b2').classList.remove('hidden');
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = '<div id="c1" class="col"></div><div id="c2" class="col"></div>';
        stage.appendChild(row);
        const incSnap = {
          b1: r(stage.querySelector('#b1')),
          b2: r(stage.querySelector('#b2')),
          c1: r(stage.querySelector('#c1')),
          c2: r(stage.querySelector('#c2')),
          qAll: Array.from(stage.querySelectorAll('.box, .col'), e => e.id),
        };
        const finalHtml = stage.innerHTML;
        stage.remove();

        // Cold recomputation on the exact same final HTML!
        const cold = document.createElement('div');
        cold.id = 'stage';
        cold.innerHTML = finalHtml;
        document.body.appendChild(cold);
        const coldSnap = {
          b1: r(cold.querySelector('#b1')),
          b2: r(cold.querySelector('#b2')),
          c1: r(cold.querySelector('#c1')),
          c2: r(cold.querySelector('#c2')),
          qAll: Array.from(cold.querySelectorAll('.box, .col'), e => e.id),
        };
        cold.remove();
        return {
          initB1,
          initB2,
          incEqualsCold: JSON.stringify(incSnap) === JSON.stringify(coldSnap),
          incSnap,
        };
      }`,
    },
    {
      caseId: 'dom2_10_html_parsing_and_serialization_edge_cases',
      expr: `() => {
        const d1 = document.createElement('div');
        d1.innerHTML = '<p>a<b>1<i>2</b>3</i></p>';
        const adoption = d1.innerHTML;

        const d2 = document.createElement('div');
        d2.innerHTML = '<table><div id="foster">out</div><tr><td>in</td></tr></table>';
        const fosterKids = Array.from(d2.children, e => e.tagName);

        const d3 = document.createElement('div');
        d3.innerHTML = '<span data-x="&amp;&lt;&gt;&quot;">&amp;&lt;&gt;&#x2603;</span><br><hr>';
        const span = d3.firstChild;
        const ents = {
          attr: span.getAttribute('data-x'),
          text: span.textContent,
          tags: Array.from(d3.children, e => e.tagName),
          rt: d3.innerHTML,
        };

        const d4 = document.createElement('div');
        d4.innerHTML = '<svg viewBox="0 0 10 10"><linearGradient id="g1"></linearGradient></svg>';
        const svg = d4.firstChild;
        const lg = svg.firstChild;
        return {
          adoption,
          fosterKids,
          ents,
          svgNs: svg.namespaceURI,
          lgTag: lg.tagName,
          lgNs: lg.namespaceURI,
        };
      }`,
    },
  ];
}

function parseArgs(argv) {
  const opts = {
    marrowd: null,
    chromium: DEFAULT_CHROMIUM,
    out: null,
    discrepancies: resolve('tools/verify/base_discrepancies.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--marrowd') opts.marrowd = argv[++i];
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--discrepancies') opts.discrepancies = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.marrowd) throw new Error('Required: --marrowd <path>');
  return opts;
}

async function runOnEngine(engine, url, cases) {
  const results = new Map();
  const sess = await openFreshSession(engine.cdp, url, { viewport: { width: 1280, height: 800 } });
  try {
    for (const tc of cases) {
      const obs = await runObservedCase(engine.cdp, sess.sessionId, tc.expr);
      results.set(tc.caseId, obs);
    }
  } finally {
    await sess.close();
  }
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cases = buildCases();
  const known = loadKnownDiscrepancies(opts.discrepancies, 'family2_dom_ext');
  const srv = await startFixtureServer((req, res) => {
    const buf = Buffer.from(FIXTURE_HTML, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  });

  const engines = [];
  try {
    const chromium = await launchPinnedChromium(opts.chromium);
    engines.push(chromium);
    const marrow = await launchMarrowTier2(opts.marrowd, 'candidate_tier2');
    engines.push(marrow);
    assertDistinctEngines(marrow, chromium);

    const url = srv.url('/dom_ext.html');
    const crRes = await runOnEngine(chromium, url, cases);
    const mwRes = await runOnEngine(marrow, url, cases);

    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-run');
    const crFinalTree = chromium.checkTree();
    const cmp = compareSuiteResults('family2_dom_ext', cases, mwRes, crRes, known);

    const report = {
      schemaVersion: 'marrow.verify.family_parity.v1',
      family: 'family2_dom_ext',
      timestamp: new Date().toISOString(),
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, crFinalTree),
      },
      comparison: cmp,
    };
    writeReport(opts.out, report);
    console.log(JSON.stringify({
      family: 'family2_dom_ext',
      allPass: cmp.allPass,
      matched: cmp.matched,
      inventoried: cmp.inventoried,
      mismatched: cmp.mismatched,
      total: cmp.total,
      mismatches: cmp.mismatches,
    }, null, 2));
    if (!cmp.allPass) process.exit(1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
