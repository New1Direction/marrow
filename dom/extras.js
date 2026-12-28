// Lazy DOM/Web Platform extras, compiled once per page only when first accessed.
(function ($, W, document, Node, Element, CharacterData, Text, DOMException, CSS, wrap, ID, rect, def, fire, activate, focusTo, _sel0, Event, EventTarget, MessageEvent, ArrayBuffer, handlers, ShadowRoot, Document, makeNode, nodes, EVENTS, report, invoke, setTimeout, setInterval, clearTimeout, clearInterval, incShadow, getView, clear, sub, toIndex, isBufSrc, HTMLFormElement, listOf, start, calls, Headers, Request, ProgressEvent, setHasObs) {
'use strict';

// ---- DOMImplementation & DOMParser ----
const makeSubDoc = (html, title, type = 'text/html') => {
  const isXml = /xml/i.test(type) && !/html/i.test(type);
  const d = document.createDocumentFragment();
  let htmlEl = null, headEl = null, bodyEl = null;
  if (isXml) {
    const isSvg = /svg/i.test(type);
    const holder = isSvg ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement('div');
    holder.innerHTML = String(html || '');
    while (holder.firstChild) d.appendChild(holder.firstChild);
    htmlEl = d.firstElementChild;
  } else {
    htmlEl = document.createElement('html');
    headEl = document.createElement('head');
    bodyEl = document.createElement('body');
    htmlEl.appendChild(headEl); htmlEl.appendChild(bodyEl); d.appendChild(htmlEl);
    const raw = String(html || '');
    const hm = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(raw);
    const bm = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(raw);
    if (hm) headEl.innerHTML = hm[1];
    if (bm) bodyEl.innerHTML = bm[1];
    else if (raw) {
      const stripped = raw.replace(/<!doctype[^>]*>/i, '').replace(/<\/?html\b[^>]*>/gi, '').replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, '');
      bodyEl.innerHTML = stripped;
    }
    if (title !== undefined) {
      let ti = headEl.querySelector('title');
      if (!ti) { ti = document.createElement('title'); headEl.appendChild(ti); }
      ti.textContent = String(title);
    }
  }
  return def(d, {
    nodeType: 9, nodeName: '#document', contentType: type, characterSet: 'UTF-8', charset: 'UTF-8', compatMode: 'CSS1Compat', readyState: 'complete',
    documentElement: htmlEl, head: headEl, body: bodyEl, implementation: document.implementation,
    get title() { const ti = d.querySelector('title'); return ti ? ti.textContent.replace(/\s+/g, ' ').trim() : ''; },
    set title(v) { if (!headEl) return; let ti = headEl.querySelector('title'); if (!ti) ti = headEl.appendChild(document.createElement('title')); ti.textContent = String(v); },
    createElement: n => document.createElement(n), createElementNS: (ns, n) => document.createElementNS(ns, n),
    createTextNode: s => document.createTextNode(s), createComment: s => document.createComment(s),
    createDocumentFragment: () => document.createDocumentFragment(), createRange: () => document.createRange(),
    getElementById: i => d.querySelector('#' + CSS.escape(String(i))),
    getElementsByName: n => d.querySelectorAll(`[name="${CSS.escape(String(n))}"]`),
    importNode: (n, deep) => n.cloneNode(deep), adoptNode: n => { if (n.parentNode) n.parentNode.removeChild(n); return n; },
    evaluate: (e, ctx, ns, t) => evalXPath(e, ctx || d, t)
  });
};
class DOMImplementation {
  createHTMLDocument(t = '') { return makeSubDoc('', arguments.length > 0 ? t : undefined, 'text/html'); }
  createDocument(ns, qn, dt) { const d = makeSubDoc('', undefined, 'application/xml'); if (qn) { const el = ns ? document.createElementNS(ns, qn) : document.createElement(qn); d.appendChild(el); def(d, { documentElement: el }); } void dt; return d; }
  createDocumentType(qn, pub = '', sys = '') { return { nodeType: 10, nodeName: String(qn), name: String(qn), publicId: String(pub), systemId: String(sys) }; }
  hasFeature() { return true; }
}
class DOMParser { parseFromString(s, type = 'text/html') { return makeSubDoc(String(s), undefined, String(type)); } }
class XMLSerializer {
  serializeToString(n) {
    if (!n || typeof n !== 'object') return '';
    const t = n.nodeType;
    if (t === 10) return `<!DOCTYPE ${n.name || n.nodeName || 'html'}>`;
    if (t === 9) return (n.doctype ? this.serializeToString(n.doctype) : '') + (n.documentElement ? n.documentElement.outerHTML : '');
    if (t === 1) return n.outerHTML;
    if (t === 3) return String(n.data || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (t === 8) return `<!--${n.data || ''}-->`;
    if (t === 11) return n.childNodes.map(c => this.serializeToString(c)).join('');
    return '';
  }
}

// ---- Range & Selection ----
class Range {
  constructor() {
    this.startContainer = document; this.startOffset = 0;
    this.endContainer = document; this.endOffset = 0;
  }
  get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
  get commonAncestorContainer() {
    let a = this.startContainer;
    if (a === this.endContainer) return a;
    const anc = new Set();
    for (let n = a; n; n = n.parentNode) anc.add(n);
    for (let n = this.endContainer; n; n = n.parentNode) if (anc.has(n)) return n;
    return this.startContainer;
  }
  _maxOff(n) { return n instanceof CharacterData ? n.data.length : n.childNodes.length; }
  setStart(n, o) { if (!(n instanceof Node)) throw new TypeError('node'); o = Math.trunc(Number(o)); if (o < 0 || o > this._maxOff(n)) throw new DOMException('IndexSizeError', 'IndexSizeError'); this.startContainer = n; this.startOffset = o; if (this._cmp(this.startContainer, this.startOffset, this.endContainer, this.endOffset) > 0) { this.endContainer = n; this.endOffset = o; } }
  setEnd(n, o) { if (!(n instanceof Node)) throw new TypeError('node'); o = Math.trunc(Number(o)); if (o < 0 || o > this._maxOff(n)) throw new DOMException('IndexSizeError', 'IndexSizeError'); this.endContainer = n; this.endOffset = o; if (this._cmp(this.startContainer, this.startOffset, this.endContainer, this.endOffset) > 0) { this.startContainer = n; this.startOffset = o; } }
  _idx(n) { const p = n.parentNode; if (!p) throw new DOMException('node has no parent', 'InvalidNodeTypeError'); return [p, p.childNodes.indexOf(n)]; }
  setStartBefore(n) { const [p, i] = this._idx(n); this.setStart(p, i); }
  setStartAfter(n) { const [p, i] = this._idx(n); this.setStart(p, i + 1); }
  setEndBefore(n) { const [p, i] = this._idx(n); this.setEnd(p, i); }
  setEndAfter(n) { const [p, i] = this._idx(n); this.setEnd(p, i + 1); }
  collapse(toStart = false) { if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; } else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; } }
  selectNode(n) { const [p, i] = this._idx(n); this.startContainer = p; this.startOffset = i; this.endContainer = p; this.endOffset = i + 1; }
  selectNodeContents(n) { if (!(n instanceof Node)) throw new TypeError('node'); this.startContainer = n; this.startOffset = 0; this.endContainer = n; this.endOffset = this._maxOff(n); }
  _cmp(n1, o1, n2, o2) {
    if (n1 === n2) return o1 < o2 ? -1 : o1 > o2 ? 1 : 0;
    const pos = n1.compareDocumentPosition(n2);
    if (pos & 16) { let c = n2; while (c && c.parentNode !== n1) c = c.parentNode; const ci = n1.childNodes.indexOf(c); return o1 <= ci ? -1 : 1; }
    if (pos & 8) { let c = n1; while (c && c.parentNode !== n2) c = c.parentNode; const ci = n2.childNodes.indexOf(c); return ci < o2 ? -1 : 1; }
    return (pos & 4) ? -1 : 1;
  }
  compareBoundaryPoints(how, src) {
    const a = (how === 0 || how === 3) ? [this.startContainer, this.startOffset] : [this.endContainer, this.endOffset];
    const b = (how === 0 || how === 1) ? [src.startContainer, src.startOffset] : [src.endContainer, src.endOffset];
    return this._cmp(a[0], a[1], b[0], b[1]);
  }
  _slice(remove) {
    const f = document.createDocumentFragment();
    if (this.collapsed) return f;
    if (this.startContainer === this.endContainer) {
      if (this.startContainer instanceof CharacterData) {
        const s = this.startContainer.data.slice(this.startOffset, this.endOffset);
        if (remove) { this.startContainer.deleteData(this.startOffset, this.endOffset - this.startOffset); this.collapse(true); }
        if (s) f.appendChild(document.createTextNode(s));
        return f;
      }
      const kids = this.startContainer.childNodes.slice(this.startOffset, this.endOffset);
      for (const k of kids) f.appendChild(remove ? k : k.cloneNode(true));
      if (remove) this.collapse(true);
      return f;
    }
    const text = this.toString();
    if (text) f.appendChild(document.createTextNode(text));
    if (remove) this.collapse(true);
    return f;
  }
  deleteContents() { this._slice(true); }
  extractContents() { return this._slice(true); }
  cloneContents() { return this._slice(false); }
  insertNode(n) {
    if (this.startContainer instanceof CharacterData) {
      const rest = this.startContainer.splitText(this.startOffset);
      if (this.startContainer.parentNode) this.startContainer.parentNode.insertBefore(n, rest);
    } else {
      const ref = this.startContainer.childNodes[this.startOffset] || null;
      this.startContainer.insertBefore(n, ref);
    }
  }
  surroundContents(p) { const f = this.extractContents(); p.textContent = ''; p.appendChild(f); this.insertNode(p); this.selectNode(p); }
  cloneRange() { const r = new Range(); r.startContainer = this.startContainer; r.startOffset = this.startOffset; r.endContainer = this.endContainer; r.endOffset = this.endOffset; return r; }
  detach() {}
  createContextualFragment(h) { const ctx = this.startContainer instanceof Element ? this.startContainer : (this.startContainer.parentElement || document.body || document.documentElement); return wrap($.fragment(ctx[ID], String(h))); }
  getBoundingClientRect() { const e = this.startContainer instanceof Element ? this.startContainer : this.startContainer.parentElement; return e ? e.getBoundingClientRect() : rect(); }
  getClientRects() { const e = this.startContainer instanceof Element ? this.startContainer : this.startContainer.parentElement; return e ? e.getClientRects() : []; }
  toString() {
    if (this.collapsed) return '';
    if (this.startContainer === this.endContainer) {
      if (this.startContainer instanceof CharacterData) return this.startContainer.data.slice(this.startOffset, this.endOffset);
      return this.startContainer.childNodes.slice(this.startOffset, this.endOffset).map(n => n.textContent).join('');
    }
    const root = this.commonAncestorContainer; let out = '', on = false;
    const walk = n => {
      if (n === this.startContainer && n instanceof CharacterData) { out += n.data.slice(this.startOffset); on = true; return; }
      if (n === this.endContainer && n instanceof CharacterData) { out += n.data.slice(0, this.endOffset); on = false; return; }
      if (n instanceof Text) { if (on) out += n.data; return; }
      const cs = n.childNodes;
      for (let i = 0; i < cs.length; i++) {
        if (n === this.startContainer && i === this.startOffset) on = true;
        if (n === this.endContainer && i === this.endOffset) { on = false; return; }
        walk(cs[i]);
      }
      if (n === this.startContainer && this.startOffset >= cs.length) on = true;
      if (n === this.endContainer && this.endOffset >= cs.length) on = false;
    };
    walk(root);
    return out;
  }
}
const RNG_CMP = { START_TO_START: 0, START_TO_END: 1, END_TO_END: 2, END_TO_START: 3 };
Object.assign(Range, RNG_CMP); def(Range.prototype, RNG_CMP);
class Selection {
  constructor() { def(this, { _r: [] }); }
  get rangeCount() { return this._r.length; }
  get anchorNode() { return this._r.length ? this._r[0].startContainer : null; }
  get anchorOffset() { return this._r.length ? this._r[0].startOffset : 0; }
  get focusNode() { return this._r.length ? this._r[0].endContainer : null; }
  get focusOffset() { return this._r.length ? this._r[0].endOffset : 0; }
  get isCollapsed() { return !this._r.length || this._r[0].collapsed; }
  get type() { return !this._r.length ? 'None' : this._r[0].collapsed ? 'Caret' : 'Range'; }
  addRange(r) { if (!(r instanceof Range)) throw new TypeError('range'); this._r.push(r); }
  removeRange(r) { const i = this._r.indexOf(r); if (i >= 0) this._r.splice(i, 1); }
  removeAllRanges() { this._r.length = 0; }
  empty() { this.removeAllRanges(); }
  getRangeAt(i) { i = Math.trunc(Number(i)); if (i < 0 || i >= this._r.length) throw new DOMException('IndexSizeError', 'IndexSizeError'); return this._r[i]; }
  collapse(n, o = 0) { this._r.length = 0; if (n) { const r = new Range(); r.setStart(n, o); r.collapse(true); this._r.push(r); } }
  collapseToStart() { if (!this._r.length) throw new DOMException('InvalidStateError', 'InvalidStateError'); this._r[0].collapse(true); }
  collapseToEnd() { if (!this._r.length) throw new DOMException('InvalidStateError', 'InvalidStateError'); this._r[0].collapse(false); }
  selectAllChildren(n) { const r = new Range(); r.selectNodeContents(n); this._r = [r]; }
  setBaseAndExtent(an, ao, fn, fo) { const r = new Range(); r.setStart(an, ao); r.setEnd(fn, fo); this._r = [r]; }
  containsNode(n, partial = false) { if (!this._r.length || !(n instanceof Node)) return false; const r = this._r[0]; if (r.commonAncestorContainer === n || n.contains(r.startContainer) || n.contains(r.endContainer)) return !!partial || (r.startContainer === n && r.endContainer === n); return r.commonAncestorContainer.contains(n); }
  deleteFromDocument() { if (this._r.length) this._r[0].deleteContents(); }
  toString() { return this._r.map(r => r.toString()).join(''); }
}
let _sel = null;
if (_sel0) { Object.setPrototypeOf(_sel0, Selection.prototype); def(_sel0, { _r: [] }); _sel = _sel0; }
const getSelection = () => _sel || (_sel = new Selection());

// ---- CSS.supports & CSSStyleSheet ----
const CSS_KNOWN = /^(display|position|top|right|bottom|left|inset|inset-inline|inset-block|width|height|min-width|max-width|min-height|max-height|inline-size|block-size|margin|padding|border|outline|box-sizing|flex|grid|gap|row-gap|column-gap|align-|justify-|place-|order|float|clear|overflow|visibility|opacity|z-index|color|background|font|line-height|text-|letter-spacing|word-spacing|white-space|vertical-align|cursor|pointer-events|user-select|transform|transition|animation|filter|backdrop-filter|clip-path|mask|box-shadow|aspect-ratio|object-fit|object-position|content|counter-|list-style|table-layout|border-collapse|scroll-|overscroll-|touch-action|will-change|contain|isolation|mix-blend-mode|appearance|accent-color|color-scheme|container|resize|columns|break-|hyphens|writing-mode|direction|unicode-bidi|fill|stroke|stop-|all)/;
const cssSupportsPair = (p, v) => {
  p = String(p).trim(); v = String(v).trim().replace(/\s*!important\s*$/i, '').trim();
  if (!p || !v) return false;
  if (p.startsWith('--')) return true;
  p = p.toLowerCase();
  if (!/^[a-z-][a-z0-9-]*$/.test(p) || !CSS_KNOWN.test(p)) return false;
  if (p === 'display') return /^(block|inline|inline-block|flex|inline-flex|grid|inline-grid|none|contents|flow-root|table|table-row|table-cell|list-item|inherit|initial|unset|revert)$/.test(v.toLowerCase());
  if (p === 'position') return /^(static|relative|absolute|fixed|sticky|inherit|initial|unset|revert)$/.test(v.toLowerCase());
  return !/[;{}]/.test(v);
};
const cssSupportsCond = s => {
  s = String(s).trim();
  if (!s) return false;
  while (s.startsWith('(') && s.endsWith(')')) {
    let d = 0, wrapped = true;
    for (let i = 0; i < s.length - 1; i++) { if (s[i] === '(') d++; else if (s[i] === ')') { d--; if (d === 0) { wrapped = false; break; } } }
    if (!wrapped) break;
    s = s.slice(1, -1).trim();
  }
  if (/^not\s+/i.test(s)) return !cssSupportsCond(s.replace(/^not\s+/i, ''));
  const splitTop = kw => {
    const parts = []; let d = 0, start = 0; const re = new RegExp(`^\\s+${kw}\\s+`, 'i');
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') d++; else if (s[i] === ')') d--;
      else if (d === 0 && re.test(s.slice(i))) { const m = re.exec(s.slice(i))[0]; parts.push(s.slice(start, i)); i += m.length - 1; start = i + 1; }
    }
    parts.push(s.slice(start)); return parts;
  };
  const ors = splitTop('or'); if (ors.length > 1) return ors.some(cssSupportsCond);
  const ands = splitTop('and'); if (ands.length > 1) return ands.every(cssSupportsCond);
  const sm = /^selector\(([\s\S]+)\)$/i.exec(s);
  if (sm) { try { return $.matches(0, sm[1].trim()) !== null; } catch { return false; } }
  const col = s.indexOf(':');
  return col > 0 ? cssSupportsPair(s.slice(0, col), s.slice(col + 1)) : false;
};
const cssSupports = (argc, a, b) => argc >= 2 ? cssSupportsPair(a, b) : cssSupportsCond(a);
class CSSStyleSheet {
  constructor(o = {}) { this.cssRules = []; this.disabled = !!(o && o.disabled); this.media = (o && o.media) || ''; this.title = null; this.ownerNode = null; this.href = null; }
  replaceSync(text) { this.cssRules = String(text || '').trim() ? [{ cssText: String(text) }] : []; }
  replace(text) { this.replaceSync(text); return Promise.resolve(this); }
  insertRule(r, i = 0) { this.cssRules.splice(i, 0, { cssText: String(r) }); return i; }
  deleteRule(i) { this.cssRules.splice(i, 1); }
}

// ---- User Timing L3 ----
class PerformanceEntry { constructor(n, t, s, d) { this.name = String(n); this.entryType = String(t); this.startTime = Number(s); this.duration = Number(d); } toJSON() { return { name: this.name, entryType: this.entryType, startTime: this.startTime, duration: this.duration }; } }
class PerformanceMark extends PerformanceEntry { constructor(n, o = {}) { super(n, 'mark', o && o.startTime !== undefined ? Number(o.startTime) : $.now() - $.started(), 0); this.detail = o && o.detail !== undefined ? structuredClone(o.detail) : null; } }
class PerformanceMeasure extends PerformanceEntry { constructor(n, s, d, det = null) { super(n, 'measure', s, d); this.detail = det; } }
let perfEntries = null;
const PERF_NAV = /^(navigationStart|unloadEventStart|unloadEventEnd|redirectStart|redirectEnd|fetchStart|domainLookupStart|domainLookupEnd|connectStart|connectEnd|secureConnectionStart|requestStart|responseStart|responseEnd|domLoading|domInteractive|domContentLoadedEventStart|domContentLoadedEventEnd|domComplete|loadEventStart|loadEventEnd)$/;
const perfTime = v => {
  if (typeof v === 'number') return v;
  const s = String(v);
  if (perfEntries) for (let i = perfEntries.length - 1; i >= 0; i--) if (perfEntries[i].entryType === 'mark' && perfEntries[i].name === s) return perfEntries[i].startTime;
  if (PERF_NAV.test(s)) return 0;
  throw new DOMException(`The mark '${s}' does not exist.`, 'SyntaxError');
};
const perfMark = (name, o = {}) => { const m = new PerformanceMark(name, o); (perfEntries || (perfEntries = [])).push(m); return m; };
const perfMeasure = (name, startOrOpts, endMark) => {
  const now = $.now() - $.started(); let st = 0, en = now, det = null;
  if (startOrOpts && typeof startOrOpts === 'object') {
    det = startOrOpts.detail !== undefined ? structuredClone(startOrOpts.detail) : null;
    const hasS = startOrOpts.start !== undefined, hasE = startOrOpts.end !== undefined, hasD = startOrOpts.duration !== undefined;
    if (hasS) st = perfTime(startOrOpts.start);
    if (hasE) en = perfTime(startOrOpts.end);
    if (hasD) { if (hasS) en = st + Number(startOrOpts.duration); else st = en - Number(startOrOpts.duration); }
  } else {
    if (startOrOpts !== undefined) st = perfTime(startOrOpts);
    if (endMark !== undefined) en = perfTime(endMark);
  }
  const m = new PerformanceMeasure(name, st, en - st, det); (perfEntries || (perfEntries = [])).push(m); return m;
};
const perfGetEntries = () => perfEntries ? perfEntries.slice() : [];
const perfGetByType = t => perfEntries ? perfEntries.filter(e => e.entryType === String(t)) : [];
const perfGetByName = (n, t) => perfEntries ? perfEntries.filter(e => e.name === String(n) && (t === undefined || e.entryType === String(t))) : [];
const perfClearMarks = n => { if (!perfEntries) return; perfEntries = n === undefined ? perfEntries.filter(e => e.entryType !== 'mark') : perfEntries.filter(e => !(e.entryType === 'mark' && e.name === String(n))); };
const perfClearMeasures = n => { if (!perfEntries) return; perfEntries = n === undefined ? perfEntries.filter(e => e.entryType !== 'measure') : perfEntries.filter(e => !(e.entryType === 'measure' && e.name === String(n))); };

// ---- XPath ----
const XPathResult = { ANY_TYPE: 0, NUMBER_TYPE: 1, STRING_TYPE: 2, BOOLEAN_TYPE: 3, UNORDERED_NODE_ITERATOR_TYPE: 4, ORDERED_NODE_ITERATOR_TYPE: 5, UNORDERED_NODE_SNAPSHOT_TYPE: 6, ORDERED_NODE_SNAPSHOT_TYPE: 7, ANY_UNORDERED_NODE_TYPE: 8, FIRST_ORDERED_NODE_TYPE: 9 };
const evalXPath = (expr, ctx, type) => {
  const root = ctx || document, e = String(expr).trim();
  const list = [];
  const walkEls = (node, includeSelf, pred) => {
    if (includeSelf && node instanceof Element && pred(node)) list.push(node);
    if (node && node.querySelectorAll) { for (const el of node.querySelectorAll('*')) if (pred(el)) list.push(el); }
  };
  let m;
  if (e.includes('starts-with(name()')) {
    const prefixes = []; const re = /starts-with\(\s*name\(\s*\)\s*,\s*["']([^"']+)["']\s*\)/g;
    while ((m = re.exec(e))) prefixes.push(m[1]);
    walkEls(root, false, el => el.getAttributeNames().some(a => prefixes.some(p => a.startsWith(p))));
  } else if ((m = /^\.?\/\/([a-zA-Z0-9_*-]+)(?:\[@([a-zA-Z0-9_:-]+)(?:=["']([^"']*)["'])?\])?$/.exec(e))) {
    const tag = m[1].toLowerCase(), attr = m[2], val = m[3];
    walkEls(root, false, el => (tag === '*' || el.localName === tag) && (!attr || (val === undefined ? el.hasAttribute(attr) : el.getAttribute(attr) === val)));
  } else if (e === './/text()' || e === '//text()') {
    const tw = document.createTreeWalker(root, 4);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) list.push(n);
  } else if (e === './/comment()' || e === '//comment()') {
    const tw = document.createTreeWalker(root, 128);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) list.push(n);
  } else if (e === '.') {
    list.push(root);
  }
  let idx = 0;
  return {
    resultType: type || XPathResult.ORDERED_NODE_ITERATOR_TYPE,
    snapshotLength: list.length,
    singleNodeValue: list[0] || null,
    booleanValue: list.length > 0,
    numberValue: list.length,
    stringValue: list[0] ? list[0].textContent : '',
    invalidIteratorState: false,
    iterateNext() { return idx < list.length ? list[idx++] : null; },
    snapshotItem(i) { return list[i] || null; }
  };
};
class XPathExpression { constructor(e) { def(this, { _e: String(e) }); } evaluate(ctx, type) { return evalXPath(this._e, ctx, type); } }
class XPathEvaluator {
  createExpression(e) { return new XPathExpression(e); }
  createNSResolver(n) { return n; }
  evaluate(e, ctx, ns, type) { void ns; return evalXPath(e, ctx, type); }
}

// ---- Streams ----
class ByteLengthQueuingStrategy { constructor(o = {}) { this.highWaterMark = Number(o.highWaterMark); } size(c) { return c.byteLength; } }
class CountQueuingStrategy { constructor(o = {}) { this.highWaterMark = Number(o.highWaterMark); } size() { return 1; } }
class ReadableStreamDefaultController {
  constructor(s) { def(this, { _s: s }); }
  get desiredSize() { return this._s._st === 'closed' ? 0 : this._s._st === 'errored' ? null : Math.max(0, this._s._hwm - this._s._q.length); }
  enqueue(c) { if (this._s._st !== 'readable') throw new TypeError('ReadableStream is not readable'); this._s._enqueue(c); }
  close() { if (this._s._st === 'readable') this._s._close(); }
  error(e) { this._s._error(e); }
}
class ReadableStreamDefaultReader {
  constructor(s) {
    if (!(s instanceof ReadableStream)) throw new TypeError('ReadableStream required');
    if (s.locked) throw new TypeError('ReadableStream is locked');
    def(this, { _s: s });
    s._reader = this;
    this.closed = new Promise((ok, no) => def(this, { _cOk: ok, _cNo: no }));
    if (s._st === 'closed') this._cOk(undefined);
    else if (s._st === 'errored') this._cNo(s._err);
  }
  read() { return this._s ? this._s._read() : Promise.reject(new TypeError('Reader released')); }
  cancel(r) { return this._s ? this._s._cancel(r) : Promise.reject(new TypeError('Reader released')); }
  releaseLock() { if (this._s) { this._s._reader = null; this._s = null; } }
}
class ReadableStream {
  constructor(src = {}, strat = {}) {
    def(this, { _src: src || {}, _q: [], _reqs: [], _st: 'readable', _err: undefined, _reader: null, _hwm: strat && strat.highWaterMark !== undefined ? Number(strat.highWaterMark) : 1 });
    const ctrl = new ReadableStreamDefaultController(this);
    def(this, { _ctrl: ctrl });
    if (this._src.start) { try { const r = this._src.start(ctrl); if (r && typeof r.then === 'function') r.catch(e => this._error(e)); } catch (e) { this._error(e); } }
  }
  get locked() { return this._reader !== null; }
  _enqueue(c) { if (this._reqs.length) this._reqs.shift().ok({ value: c, done: false }); else this._q.push(c); }
  _close() { this._st = 'closed'; while (this._reqs.length) this._reqs.shift().ok({ value: undefined, done: true }); if (this._reader) this._reader._cOk(undefined); }
  _error(e) { if (this._st !== 'readable') return; this._st = 'errored'; this._err = e; this._q.length = 0; while (this._reqs.length) this._reqs.shift().no(e); if (this._reader) this._reader._cNo(e); }
  _read() {
    if (this._q.length) return Promise.resolve({ value: this._q.shift(), done: false });
    if (this._st === 'closed') return Promise.resolve({ value: undefined, done: true });
    if (this._st === 'errored') return Promise.reject(this._err);
    return new Promise((ok, no) => {
      this._reqs.push({ ok, no });
      if (this._src.pull) { try { const r = this._src.pull(this._ctrl); if (r && typeof r.then === 'function') r.catch(e => this._error(e)); } catch (e) { this._error(e); } }
    });
  }
  _cancel(r) { this._q.length = 0; this._close(); return Promise.resolve(this._src.cancel ? this._src.cancel(r) : undefined); }
  cancel(r) { if (this.locked) return Promise.reject(new TypeError('ReadableStream is locked')); return this._cancel(r); }
  getReader() { return new ReadableStreamDefaultReader(this); }
  pipeThrough(t) { this.pipeTo(t.writable).catch(() => {}); return t.readable; }
  async pipeTo(dest) {
    const r = this.getReader(), w = dest.getWriter();
    try { for (;;) { const { value, done } = await r.read(); if (done) break; await w.write(value); } await w.close(); }
    catch (e) { await w.abort(e).catch(() => {}); throw e; }
    finally { r.releaseLock(); w.releaseLock(); }
  }
  tee() {
    const r = this.getReader(); let c1, c2, reading = false;
    const pull = async () => { if (reading) return; reading = true; try { const { value, done } = await r.read(); if (done) { c1.close(); c2.close(); } else { c1.enqueue(value); c2.enqueue(value); } } catch (e) { c1.error(e); c2.error(e); } finally { reading = false; } };
    return [new ReadableStream({ start(c) { c1 = c; }, pull }), new ReadableStream({ start(c) { c2 = c; }, pull })];
  }
  async *[Symbol.asyncIterator]() { const r = this.getReader(); try { for (;;) { const { value, done } = await r.read(); if (done) return; yield value; } } finally { r.releaseLock(); } }
  get [Symbol.toStringTag]() { return 'ReadableStream'; }
}
class WritableStream {
  constructor(sink = {}) { def(this, { _sink: sink || {}, _locked: false, _closed: false }); if (this._sink.start) this._sink.start({ error() {} }); }
  get locked() { return this._locked; }
  getWriter() {
    if (this._locked) throw new TypeError('WritableStream is locked');
    this._locked = true; const s = this;
    return {
      ready: Promise.resolve(),
      write(c) { return Promise.resolve(s._sink.write ? s._sink.write(c, { error() {} }) : undefined); },
      close() { s._closed = true; return Promise.resolve(s._sink.close ? s._sink.close() : undefined); },
      abort(r) { s._closed = true; return Promise.resolve(s._sink.abort ? s._sink.abort(r) : undefined); },
      releaseLock() { s._locked = false; }
    };
  }
  close() { return this.getWriter().close(); }
  abort(r) { return this.getWriter().abort(r); }
  get [Symbol.toStringTag]() { return 'WritableStream'; }
}
class TransformStream {
  constructor(tr = {}) {
    let ctrl;
    this.readable = new ReadableStream({ start(c) { ctrl = c; } });
    this.writable = new WritableStream({
      write(chunk) { if (tr && tr.transform) return tr.transform(chunk, ctrl); ctrl.enqueue(chunk); },
      close() { const r = tr && tr.flush ? tr.flush(ctrl) : undefined; return Promise.resolve(r).then(() => ctrl.close()); },
      abort(e) { ctrl.error(e); }
    });
  }
  get [Symbol.toStringTag]() { return 'TransformStream'; }
}

// ---- Lazy CDP Input Dispatch (loaded only when CDP Input.* is invoked) ----
const cdpMouse = (id, kind, x, y, btn, btns, clicks, mods) => {
  const e = id >= 0 ? wrap(id) : (document.body || document.documentElement); if (!e) return;
  const o = { bubbles: true, cancelable: true, composed: true, view: W, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, button: btn, buttons: btns, detail: clicks, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  if (kind === 'mousePressed') {
    fire(e, new W.PointerEvent('pointerdown', o)); fire(e, new W.MouseEvent('mousedown', o));
    const f = e.closest ? e.closest('a[href],button,input,select,textarea,[tabindex]') : null;
    if (f && !f.disabled) focusTo(f); else if (e.isContentEditable) focusTo(e);
  } else if (kind === 'mouseReleased') {
    fire(e, new W.PointerEvent('pointerup', o)); fire(e, new W.MouseEvent('mouseup', o));
    if (btn === 0) { activate(e, new W.PointerEvent('click', o)); if (clicks >= 2) fire(e, new W.MouseEvent('dblclick', o)); }
  } else if (kind === 'mouseMoved') {
    fire(e, new W.PointerEvent('pointermove', o)); fire(e, new W.MouseEvent('mousemove', o));
  } else if (kind === 'mouseWheel') {
    fire(e, new W.Event('wheel', { bubbles: true, cancelable: true, composed: true }));
  }
};
const cdpKey = (kind, key, code, keyCode, text, mods, repeat) => {
  const e = document.activeElement || document.body || document.documentElement; if (!e) return;
  const o = { bubbles: true, cancelable: true, composed: true, view: W, key: key || '', code: code || '', keyCode: keyCode || 0, which: keyCode || 0, charCode: text ? text.charCodeAt(0) : 0, repeat: !!repeat, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  const edit = (fn, data, it) => { if (e.disabled || e.readOnly) return; if (e.isContentEditable && !('value' in e)) e.textContent = fn(e.textContent); else if (e.localName === 'input' || e.localName === 'textarea') { const P = e.localName === 'textarea' ? W.HTMLTextAreaElement : W.HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, fn(e.value)); } else return; fire(e, new W.InputEvent('input', { bubbles: true, data, inputType: it, composed: true })); };
  if (kind === 'keyDown' || kind === 'rawKeyDown') {
    if (!fire(e, new W.KeyboardEvent('keydown', o))) return;
    if (key === 'Backspace') edit(v => v.slice(0, -1), null, 'deleteContentBackward');
    else if (key === 'Enter') { if (e.localName === 'textarea') edit(v => v + '\n', '\n', 'insertLineBreak'); else if (e.localName === 'input' && e.form) e.form.requestSubmit(); else if (e.localName === 'button' || e.localName === 'a') e.click(); }
    else if (text && kind === 'keyDown') { fire(e, new W.KeyboardEvent('keypress', o)); edit(v => v + text, text, 'insertText'); }
  } else if (kind === 'char') {
    if (fire(e, new W.KeyboardEvent('keypress', o)) && text) edit(v => v + text, text, 'insertText');
  } else if (kind === 'keyUp') {
    fire(e, new W.KeyboardEvent('keyup', o));
  }
};
const cdpInsertText = text => {
  const e = document.activeElement || document.body; if (!e || !text || e.disabled || e.readOnly) return;
  if (e.isContentEditable && !('value' in e)) e.textContent += text;
  else if (e.localName === 'input' || e.localName === 'textarea') { const P = e.localName === 'textarea' ? W.HTMLTextAreaElement : W.HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, e.value + text); }
  else return;
  fire(e, new W.InputEvent('input', { bubbles: true, data: text, inputType: 'insertText', composed: true })); fire(e, new W.Event('change', { bubbles: true }));
};

// ---- WebSocket & EventSource (SSE) ----
class CloseEvent extends Event {
  constructor(type, o = {}) {
    super(type, o);
    this.wasClean = !!(o && o.wasClean);
    this.code = (o && o.code !== undefined) ? Number(o.code) : 0;
    this.reason = (o && o.reason !== undefined) ? String(o.reason) : '';
  }
}
const wsMap = new Map();
let nextWsId = 1;
const isWsProtoToken = s => s.length > 0 && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(s);
class WebSocket extends EventTarget {
  constructor(url, protocols) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'WebSocket': 1 argument required");
    super();
    let u;
    try { u = new URL(String(url), W.location.href); } catch { throw new DOMException(`The URL '${url}' is invalid.`, 'SyntaxError'); }
    if (u.protocol === 'http:') u.protocol = 'ws:';
    else if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new DOMException(`The URL's scheme must be either 'ws' or 'wss'. '${u.protocol}' is not allowed.`, 'SyntaxError');
    if (u.hash) throw new DOMException(`The URL contains a fragment identifier ('${u.hash}').`, 'SyntaxError');
    const protos = [];
    if (protocols !== undefined) {
      const list = typeof protocols === 'string' ? [protocols] : Array.from(protocols, String);
      const seen = new Set();
      for (const p of list) {
        if (!isWsProtoToken(p) || seen.has(p)) throw new DOMException(`The subprotocol '${p}' is invalid or duplicated.`, 'SyntaxError');
        seen.add(p); protos.push(p);
      }
    }
    const id = nextWsId++;
    def(this, { _id: id, _bt: 'blob' });
    this.url = u.href;
    this.readyState = 0;
    this.bufferedAmount = 0;
    this.extensions = '';
    this.protocol = '';
    wsMap.set(id, this);
    $.stream(0, id, u.href, protos);
  }
  get binaryType() { return this._bt; }
  set binaryType(v) { if (v === 'blob' || v === 'arraybuffer') this._bt = v; }
  send(data) {
    if (this.readyState === 0) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError');
    if (this.readyState >= 2) return;
    if (data instanceof Blob) {
      if (data._ab) { this.bufferedAmount += $.abLen(data._ab); $.stream(1, this._id, data._ab); }
      else { const ab = $.utf8Buf(data._t || '', ArrayBuffer.prototype); this.bufferedAmount += $.abLen(ab); $.stream(1, this._id, ab); }
      return;
    }
    if ($.abIs(data) || $.taKind(data) >= 0) {
      const n = $.abIs(data) ? $.abLen(data) : data.byteLength;
      this.bufferedAmount += n;
      $.stream(1, this._id, data);
      return;
    }
    const s = String(data);
    this.bufferedAmount += $.bytes(s);
    $.stream(1, this._id, s);
  }
  close(code, reason) {
    let c = 0, r = '';
    if (code !== undefined) {
      c = Math.trunc(Number(code));
      if (c !== 1000 && !(c >= 3000 && c <= 4999)) throw new DOMException(`The close code must be either 1000, or between 3000 and 4999. ${c} is neither.`, 'InvalidAccessError');
    }
    if (reason !== undefined) {
      r = String(reason);
      if ($.bytes(r) > 123) throw new DOMException('The close reason must not be greater than 123 UTF-8 bytes.', 'SyntaxError');
    }
    if (this.readyState === 2 || this.readyState === 3) return;
    this.readyState = 2;
    $.stream(2, this._id, c, r);
  }
}
const WS_STATES = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };
Object.assign(WebSocket, WS_STATES); def(WebSocket.prototype, WS_STATES);
handlers(WebSocket.prototype, ['open', 'message', 'error', 'close']);

const onWs = (id, kind, a, b, c) => {
  const ws = wsMap.get(id); if (!ws) return;
  if (kind === 'open') {
    ws.readyState = 1;
    ws.protocol = a || '';
    ws.extensions = b || '';
    ws.bufferedAmount = c || 0;
    fire(ws, new Event('open'));
  } else if (kind === 'text') {
    ws.bufferedAmount = c || 0;
    fire(ws, new MessageEvent('message', { data: a, origin: b || '' }));
  } else if (kind === 'bin') {
    ws.bufferedAmount = c || 0;
    if (a && $.abIs(a)) Object.setPrototypeOf(a, ArrayBuffer.prototype);
    const payload = ws._bt === 'arraybuffer' ? a : new Blob([a]);
    fire(ws, new MessageEvent('message', { data: payload, origin: b || '' }));
  } else if (kind === 'error') {
    fire(ws, new Event('error'));
  } else if (kind === 'close') {
    ws.readyState = 3;
    ws.bufferedAmount = 0;
    wsMap.delete(id);
    fire(ws, new CloseEvent('close', { code: a || 1006, reason: b || '', wasClean: !!c }));
  }
};

const sseMap = new Map();
let nextSseId = 1;
class EventSource extends EventTarget {
  constructor(url, opts = {}) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'EventSource': 1 argument required");
    super();
    let u;
    try { u = new URL(String(url), document.baseURI); } catch { throw new DOMException(`The URL '${url}' is invalid.`, 'SyntaxError'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new DOMException(`Unsupported EventSource scheme '${u.protocol}'.`, 'SyntaxError');
    const id = nextSseId++;
    def(this, { _id: id });
    this.url = u.href;
    this.withCredentials = !!(opts && opts.withCredentials);
    this.readyState = 0;
    sseMap.set(id, this);
    $.stream(3, id, u.href, this.withCredentials);
  }
  close() {
    if (this.readyState === 2) return;
    this.readyState = 2;
    sseMap.delete(this._id);
    $.stream(4, this._id);
  }
}
const SSE_STATES = { CONNECTING: 0, OPEN: 1, CLOSED: 2 };
Object.assign(EventSource, SSE_STATES); def(EventSource.prototype, SSE_STATES);
handlers(EventSource.prototype, ['open', 'message', 'error']);

const onSse = (id, kind, a, b, c, d) => {
  const es = sseMap.get(id); if (!es || es.readyState === 2) return;
  if (kind === 'open') {
    es.readyState = 1;
    fire(es, new Event('open'));
  } else if (kind === 'msg') {
    fire(es, new MessageEvent(a || 'message', { data: b ?? '', lastEventId: c || '', origin: d || '' }));
  } else if (kind === 'error') {
    const permanent = !!a;
    es.readyState = permanent ? 2 : 0;
    if (permanent) sseMap.delete(id);
    fire(es, new Event('error'));
  }
};

// ---- Lazy Shadow DOM Slot Projection & Event Composition ----
const isShadowInclAnc = (root, node) => {
  for (let n = node; n;) {
    if (n === root) return true;
    if (n instanceof Node) {
      const r = n.getRootNode();
      if (r === root) return true;
      n = r instanceof ShadowRoot ? r.host : null;
    } else return false;
  }
  return false;
};
const hiddenFrom = (item, cur) => {
  if (!(item instanceof Node)) return false;
  let r = item.getRootNode();
  while (r instanceof ShadowRoot) {
    if (r.mode === 'closed' && !isShadowInclAnc(r, cur)) return true;
    r = r.host ? r.host.getRootNode() : null;
  }
  return false;
};
const retarget = (a, b) => {
  while (a instanceof Node) {
    const r = a.getRootNode();
    if (!(r instanceof ShadowRoot) || isShadowInclAnc(r, b)) return a;
    a = r.host;
  }
  return a;
};
const findSlotFor = n => {
  if (!(n instanceof Element || n instanceof Text)) return null;
  const p = n.parentNode;
  if (!p || !p._sr) return null;
  const sname = n instanceof Element ? (n.getAttribute('slot') || '') : '';
  const slots = p._sr.querySelectorAll('slot');
  for (let i = 0; i < slots.length; i++) if ((slots[i].getAttribute('name') || '') === sname) return slots[i];
  return null;
};
const slotDirectAssigned = slot => {
  const root = slot.getRootNode();
  if (!(root instanceof ShadowRoot) || !root.host) return [];
  const nm = slot.name;
  const slots = root.querySelectorAll('slot');
  for (let i = 0; i < slots.length; i++) {
    if ((slots[i].getAttribute('name') || '') === nm) {
      if (slots[i] !== slot) return [];
      break;
    }
  }
  const out = [];
  for (let c = $.first(root.host[ID]); c >= 0; c = $.next(c)) {
    const k = $.kind(c);
    if (k === 1) { if (($.attr(c, 'slot') || '') === nm) out.push(wrap(c)); }
    else if (k === 3 && nm === '') out.push(wrap(c));
  }
  return out;
};
const slotFlatten = list => {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (n instanceof Element && n.localName === 'slot' && n.getRootNode() instanceof ShadowRoot) {
      const sub = n.assignedNodes({ flatten: true });
      for (let j = 0; j < sub.length; j++) out.push(sub[j]);
    } else out.push(n);
  }
  return out;
};
const slotAssigned = (slot, o) => {
  const direct = slotDirectAssigned(slot);
  if (!(o && o.flatten)) return direct;
  return slotFlatten(direct.length > 0 ? direct : [...slot.childNodes]);
};
const assignedSlot = node => {
  const s = findSlotFor(node);
  return s && s.getRootNode().mode === 'open' ? s : null;
};
let slotPending = null;
const sameArr = (a, b) => { if (!a || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const signalSlots = sr => {
  if (!sr || !(sr instanceof ShadowRoot)) return;
  const slots = sr.querySelectorAll('slot');
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i], cur = slotDirectAssigned(s), prev = s._asgn || [];
    if (!sameArr(prev, cur)) {
      def(s, { _asgn: cur });
      if (!slotPending) {
        slotPending = [s];
        queueMicrotask(() => {
          const list = slotPending; slotPending = null;
          for (let j = 0; j < list.length; j++) fire(list[j], new Event('slotchange', { bubbles: true, composed: false }));
        });
      } else if (!slotPending.includes(s)) slotPending.push(s);
    }
  }
};
const notifySlotTree = node => {
  if (!(node instanceof Node)) return;
  if (node._sr) signalSlots(node._sr);
  const r = node.getRootNode();
  if (r instanceof ShadowRoot) signalSlots(r);
};
const slotAttrChanged = (el, n) => {
  if (n === 'slot' && el.parentNode && el.parentNode._sr) signalSlots(el.parentNode._sr);
  else if (n === 'name' && el.localName === 'slot') { const r = el.getRootNode(); if (r instanceof ShadowRoot) signalSlots(r); }
};
const attachShadow = (el, o) => {
  if (!o || typeof o !== 'object' || (o.mode !== 'open' && o.mode !== 'closed')) throw new TypeError("Failed to execute 'attachShadow' on 'Element': Failed to read the 'mode' property from 'ShadowRootInit'.");
  if (el._sr) throw new DOMException('Shadow root cannot be created on a host which already hosts a shadow tree.', 'NotSupportedError');
  const mode = o.mode, di = el[ID] >>> 22, rootId = $.create(11, '', '', 0, di), f = makeNode(ShadowRoot.prototype, rootId);
  $.frame(11, el[ID], rootId, mode === 'closed');
  incShadow();
  def(el, { _sr: f, shadowRoot: mode === 'closed' ? null : f });
  def(f, { host: el, mode, delegatesFocus: !!o.delegatesFocus, slotAssignment: o.slotAssignment === 'manual' ? 'manual' : 'named', adoptedStyleSheets: [] });
  return f;
};
const parentShadow = (t, composed, targetRoot) => {
  if (!(t instanceof Node)) return null;
  const sl = findSlotFor(t);
  if (sl) return sl;
  const p = t.parentNode;
  if (p) return p;
  if (t.nodeType === 9) return t.defaultView || W;
  if (t instanceof ShadowRoot) {
    if (!composed && isShadowInclAnc(t, targetRoot)) return null;
    return t.host || null;
  }
  return null;
};
const fireShadow = (t, ev) => {
  const win = t instanceof Node ? ((t.nodeType === 9 ? t : t.ownerDocument).defaultView || W) : W;
  const tRoot = t instanceof Node ? t.getRootNode() : null;
  const path = [t];
  for (let p = parentShadow(t, ev.composed, tRoot); p; p = parentShadow(p, ev.composed, tRoot)) {
    if (p !== win || ev.type !== 'load') path.push(p);
    if (path.length > 512) break;
  }
  const hasRel = 'relatedTarget' in ev && ev.relatedTarget instanceof Node;
  const origRel = hasRel ? ev.relatedTarget : null;
  ev._path = path; ev._stop = 0;
  for (let i = path.length - 1; i > 0 && !ev._stop; i--) {
    const cur = path[i], rt = retarget(t, cur);
    ev.target = rt; if (hasRel) ev.relatedTarget = retarget(origRel, cur);
    ev.eventPhase = rt === cur ? 2 : 1;
    invoke(cur, ev, 1);
  }
  if (!ev._stop) {
    ev.target = t; if (hasRel) ev.relatedTarget = origRel ? retarget(origRel, t) : ev.relatedTarget;
    ev.eventPhase = 2;
    invoke(t, ev, 2);
  }
  for (let i = 1; i < path.length && !ev._stop; i++) {
    const cur = path[i], rt = retarget(t, cur);
    const atT = rt === cur;
    if (!ev.bubbles && !atT) continue;
    ev.target = rt; if (hasRel) ev.relatedTarget = retarget(origRel, cur);
    ev.eventPhase = atT ? 2 : 3;
    invoke(cur, ev, 3);
  }
  ev.eventPhase = 0; ev.currentTarget = null; ev._path = [];
  if (t instanceof Node && t.getRootNode() instanceof ShadowRoot) ev.target = retarget(t, document);
  else ev.target = t;
  if (hasRel) ev.relatedTarget = origRel;
  return !ev.defaultPrevented;
};
const composedPath = ev => {
  const cur = ev.currentTarget;
  if (!cur) return [];
  const out = [];
  for (let i = 0; i < ev._path.length; i++) {
    const item = ev._path[i];
    if (!hiddenFrom(item, cur)) out.push(item);
  }
  return out;
};

// ---- Lazy Iframes, Same-Origin FrameWindow & Cross-Origin Window Proxy ----
let subDocs = null, subWins = null, frameWins = null, crossProxies = null, parentCrossProxy = null, framesProxy = null, activeFrameWin = null;
const secErr = m => new DOMException(m || `Blocked a frame with origin "${$.frame(4)}" from accessing a cross-origin frame.`, 'SecurityError');
const checkTargetOrigin = o => {
  let to = o === undefined ? '/' : (o && typeof o === 'object' ? (o.targetOrigin === undefined ? '/' : String(o.targetOrigin)) : String(o));
  if (to !== '*' && to !== '/') { try { new URL(to); } catch { throw new DOMException(`Failed to execute 'postMessage': Invalid target origin '${to}' in a call to 'postMessage'.`, 'SyntaxError'); } }
  return to;
};
const pmWrap = (v, seen) => {
  if (v === undefined) return { __pm: 'u' };
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isNaN(v) ? { __pm: 'nan' } : v === Infinity ? { __pm: 'inf' } : v === -Infinity ? { __pm: 'ninf' } : Object.is(v, -0) ? { __pm: 'nz' } : v;
  if (typeof v === 'bigint') return { __pm: 'bi', v: v.toString() };
  if (typeof v === 'function' || typeof v === 'symbol') throw new DOMException('Value could not be cloned.', 'DataCloneError');
  if (v instanceof Date) return { __pm: 'd', v: v.getTime() };
  if (v instanceof RegExp) return { __pm: 're', s: v.source, f: v.flags };
  if ($.abIs(v)) return { __pm: 'ab', v: Array.from(new W.Uint8Array(v)) };
  if ($.taKind(v) === 1) return { __pm: 'u8', v: Array.from(v) };
  if (seen.has(v)) throw new DOMException('Cyclic value could not be cloned.', 'DataCloneError');
  seen.add(v);
  if (Array.isArray(v)) { const out = v.map(x => pmWrap(x, seen)); seen.delete(v); return out; }
  const obj = {};
  for (const k of Object.keys(v)) obj[k] = pmWrap(v[k], seen);
  seen.delete(v);
  return obj;
};
const pmUnwrap = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(pmUnwrap);
  if ('__pm' in v) {
    if (v.__pm === 'u') return undefined;
    if (v.__pm === 'nan') return NaN;
    if (v.__pm === 'inf') return Infinity;
    if (v.__pm === 'ninf') return -Infinity;
    if (v.__pm === 'nz') return -0;
    if (v.__pm === 'bi') return BigInt(v.v);
    if (v.__pm === 'd') return new Date(v.v);
    if (v.__pm === 're') return new RegExp(v.s, v.f);
    if (v.__pm === 'ab') return new W.Uint8Array(v.v).buffer;
    if (v.__pm === 'u8') return new W.Uint8Array(v.v);
  }
  const obj = {};
  for (const k of Object.keys(v)) obj[k] = pmUnwrap(v[k]);
  return obj;
};
const pmEncode = v => JSON.stringify(pmWrap(v, new Set()));
const pmDecode = s => { try { return pmUnwrap(JSON.parse(s)); } catch { return null; } };
const pmAllows = (to, senderOrig, recvOrig) => {
  if (to === '*') return true;
  if (to === '/') return senderOrig !== 'null' && senderOrig === recvOrig;
  if (recvOrig === 'null') return false;
  try { return new URL(to).origin === recvOrig; } catch { return false; }
};
const makeCrossLocation = fid => new Proxy({}, {
  get(t, k) {
    if (k === 'replace') return u => { $.frame(7, fid, new URL(String(u), document.baseURI).href, 'GET', '', ''); };
    if (k === Symbol.toStringTag) return 'Location';
    if (k === 'then') return undefined;
    throw secErr();
  },
  set(t, k, v) {
    if (k === 'href') { $.frame(7, fid, new URL(String(v), document.baseURI).href, 'GET', '', ''); return true; }
    throw secErr();
  }
});
const getCrossProxy = (fid, isParent) => {
  if (!crossProxies) crossProxies = new Map();
  let p = crossProxies.get(fid);
  if (p) return p;
  const loc = makeCrossLocation(fid);
  const api = {
    postMessage(d, o) {
      const to = checkTargetOrigin(o);
      const fromId = activeFrameWin ? activeFrameWin._fid : $.frame(1);
      $.frame(6, fromId, fid, to, pmEncode(d));
    },
    focus() {}, blur() {}, close() {}
  };
  p = new Proxy(api, {
    get(t, k) {
      if (k === 'postMessage' || k === 'focus' || k === 'blur' || k === 'close') return t[k];
      if (k === 'closed') return false;
      if (k === 'window' || k === 'self' || k === 'frames') return p;
      if (k === 'parent' || k === 'top') return isParent ? p : W;
      if (k === 'length') return isParent ? 1 : 0;
      if (k === 'location') return loc;
      if (k === 'then') return undefined;
      if (k === Symbol.toStringTag) return 'Window';
      throw secErr();
    },
    set(t, k, v) {
      if (k === 'location') { loc.href = v; return true; }
      throw secErr();
    }
  });
  crossProxies.set(fid, p);
  return p;
};
class FrameWindow extends EventTarget {
  get window() { return this; } get self() { return this; } get frames() { return this; }
  get parent() { return W; } get top() { return W; } get length() { return 0; }
  get closed() { return !this._el || !this._el.isConnected; }
  get frameElement() { return this._el; }
  get document() { return this._doc; }
  get origin() { return $.frame(4); }
  get name() { return this._el ? (this._el.getAttribute('name') || '') : ''; }
  set name(v) { if (this._el) this._el.setAttribute('name', String(v)); }
  get location() { return this._loc; }
  set location(v) { this._loc.href = v; }
  get localStorage() { return W.localStorage; } get sessionStorage() { return W.sessionStorage; } get indexedDB() { return W.indexedDB; }
  get navigator() { return W.navigator; } get screen() { return W.screen; } get performance() { return W.performance; } get crypto() { return W.crypto; }
  get console() { return W.console; } get innerWidth() { return W.innerWidth; } get innerHeight() { return W.innerHeight; }
  getComputedStyle(e) { return W.getComputedStyle(e); }
  setTimeout(f, ms, ...a) { const fw = this; return setTimeout(() => { const p = activeFrameWin; activeFrameWin = fw; try { typeof f === 'function' ? f.apply(fw, a) : new Function('__fw', 'with(__fw){\n' + String(f) + '\n}').call(fw, fw); } finally { activeFrameWin = p; } }, ms); }
  setInterval(f, ms, ...a) { const fw = this; return setInterval(() => { const p = activeFrameWin; activeFrameWin = fw; try { typeof f === 'function' ? f.apply(fw, a) : new Function('__fw', 'with(__fw){\n' + String(f) + '\n}').call(fw, fw); } finally { activeFrameWin = p; } }, ms); }
  clearTimeout(id) { clearTimeout(id); } clearInterval(id) { clearInterval(id); }
  fetch(i, o) { const u = typeof i === 'string' ? new URL(i, this._doc.baseURI).href : i; return W.fetch(u, o); }
  postMessage(d, o) {
    const to = checkTargetOrigin(o), data = structuredClone(d);
    const sender = activeFrameWin || W, sOrig = sender.origin, rOrig = this.origin;
    if (!pmAllows(to, sOrig, rOrig)) return;
    const target = this;
    setTimeout(() => {
      const prev = activeFrameWin; activeFrameWin = target;
      try { fire(target, new MessageEvent('message', { data, origin: sOrig, source: sender })); } finally { activeFrameWin = prev; }
    }, 0);
  }
  get [Symbol.toStringTag]() { return 'Window'; }
}
handlers(FrameWindow.prototype, [...EVENTS, 'message', 'hashchange', 'popstate', 'beforeunload', 'unload', 'storage', 'DOMContentLoaded']);
const makeFrameLocation = (fid, subDoc) => {
  const goFrame = u => { $.frame(7, fid, new URL(String(u), subDoc.baseURI).href, 'GET', '', ''); };
  const loc = {};
  const curUrl = () => { const u = $.frame(0, subDoc[ID] >>> 22); return u === 'about:srcdoc' || u === 'about:blank' ? $.url() : u; };
  for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(loc, k, { enumerable: true, get() { try { return new URL(curUrl())[k]; } catch { return ''; } }, set(v) { const u = new URL(curUrl()); u[k] = v; goFrame(u.href); } });
  Object.defineProperties(loc, {
    href: { enumerable: true, get: () => $.frame(0, subDoc[ID] >>> 22), set: v => goFrame(v) },
    origin: { enumerable: true, get: () => $.frame(4) },
    assign: { value: v => goFrame(v) }, replace: { value: v => goFrame(v) },
    reload: { value: () => goFrame($.frame(0, subDoc[ID] >>> 22)) }, toString: { value: () => $.frame(0, subDoc[ID] >>> 22) }
  });
  return loc;
};
const ensureSameOriginFrame = (el, fid, subDocIdx) => {
  if (!subDocs) { subDocs = new Map(); subWins = new Map(); frameWins = new Map(); }
  const docNodeId = (subDocIdx << 22);
  let doc = nodes.get(docNodeId);
  if (!doc) {
    doc = makeNode(Document.prototype, docNodeId);
    def(doc, { _rs: 'loading', _cs: null });
  }
  subDocs.set(subDocIdx, doc);
  let fw = frameWins.get(fid);
  if (!fw || fw._doc !== doc) {
    fw = new FrameWindow();
    def(fw, { _fid: fid, _sd: subDocIdx, _el: el, _doc: doc, _loc: makeFrameLocation(fid, doc) });
    frameWins.set(fid, fw);
  } else {
    def(fw, { _el: el, _sd: subDocIdx });
  }
  subWins.set(subDocIdx, fw);
  return fw;
};
const frameWinFromEntry = (fid, ownerId, sameOrigin, subDocIdx) => sameOrigin && subDocIdx > 0 ? ensureSameOriginFrame(wrap(ownerId), fid, subDocIdx) : getCrossProxy(fid, false);
const getFramesProxy = () => {
  if (framesProxy) return framesProxy;
  framesProxy = new Proxy(W, {
    get(t, k) {
      if (k === 'length') return $.frame(10);
      if (typeof k === 'string') {
        if (/^\d+$/.test(k)) {
          if ($.frame(1) !== 0) return undefined;
          const list = $.frame(9), idx = +k * 7;
          return idx >= list.length ? undefined : frameWinFromEntry(list[idx], list[idx + 1], list[idx + 2], list[idx + 3]);
        }
        if (!(k in t) && $.frame(1) === 0) {
          const list = $.frame(9);
          for (let i = 0; i < list.length; i += 7) if (list[i + 4] === k) return frameWinFromEntry(list[i], list[i + 1], list[i + 2], list[i + 3]);
        }
      }
      return Reflect.get(t, k, t);
    },
    has(t, k) {
      if (typeof k === 'string' && $.frame(1) === 0) {
        const list = $.frame(9);
        if (/^\d+$/.test(k) && +k * 7 < list.length) return true;
        for (let i = 0; i < list.length; i += 7) if (list[i + 4] === k) return true;
      }
      return k in t;
    }
  });
  return framesProxy;
};
const iframeWin = el => {
  if (!el.isConnected || (el[ID] >>> 22) !== 0) return null;
  let info = $.frame(8, el[ID]);
  if (!info) { $.frame(5, el[ID]); info = $.frame(8, el[ID]); }
  if (!info) return null;
  return info[1] && info[2] > 0 ? ensureSameOriginFrame(el, info[0], info[2]) : getCrossProxy(info[0], false);
};
const iframeDoc = el => {
  if (!el.isConnected || (el[ID] >>> 22) !== 0) return null;
  let info = $.frame(8, el[ID]);
  if (!info) { $.frame(5, el[ID]); info = $.frame(8, el[ID]); }
  if (!info) return null;
  if (!info[1]) throw secErr(`Blocked a frame with origin "${$.frame(4)}" from accessing a cross-origin frame.`);
  return info[2] > 0 ? ensureSameOriginFrame(el, info[0], info[2]).document : null;
};
const getParentProxy = () => parentCrossProxy || (parentCrossProxy = getCrossProxy(0, true));
const subDoc = d => (subDocs && subDocs.get(d)) || document;
const subWin = d => (subWins && subWins.get(d)) || W;
const subLoc = d => (subWins && subWins.get(d) ? subWins.get(d).location : W.location);
const navSubDoc = (di, u, m, body, ct) => { const fw = subWins && subWins.get(di); if (fw) $.frame(7, fw._fid, u, m, body, ct); };
const frameAllowsForm = di => { const fw = subWins && subWins.get(di); const el = fw && fw._el; return !(el && el.hasAttribute('sandbox') && !el.sandbox.contains('allow-forms')); };
const inlineFrame = (e, n, code) => {
  const di = e[ID] >>> 22;
  let fn;
  try { fn = new Function('__fw', 'event', 'with(__fw){\n' + code + '\n}'); } catch (x) { report(x); return; }
  e['on' + n] = function (ev) { const fw = subWins && subWins.get(di); if (!fw) return; const prev = activeFrameWin; activeFrameWin = fw; try { return fn.call(this, fw, ev); } finally { activeFrameWin = prev; } };
};
const invokeFramed = (t, ev, phase, raw) => {
  if (!subWins) return raw(t, ev, phase, true);
  const fw = t instanceof FrameWindow ? t : (t[ID] !== undefined && (t[ID] >>> 22) > 0 ? subWins.get(t[ID] >>> 22) : null);
  if (!fw) return raw(t, ev, phase, true);
  const prev = activeFrameWin; activeFrameWin = fw;
  try { return raw(t, ev, phase, true); } finally { activeFrameWin = prev; }
};
const postMessageW = (d, o) => {
  const to = checkTargetOrigin(o), data = structuredClone(d), sender = activeFrameWin || W, sOrig = sender.origin, rOrig = $.frame(4);
  if (!pmAllows(to, sOrig, rOrig)) return;
  setTimeout(() => fire(W, new MessageEvent('message', { data, origin: sOrig, source: sender })), 0);
};
const initSameOriginFrame = (ownerId, fid, subDocIdx) => { ensureSameOriginFrame(wrap(ownerId), fid, subDocIdx); };
const runFrameScript = (fid, packedScriptId, source, url, external) => {
  const fw = frameWins && frameWins.get(fid);
  if (!fw) return;
  const prev = activeFrameWin, scriptEl = wrap(packedScriptId);
  activeFrameWin = fw;
  def(fw._doc, { _cs: scriptEl });
  try {
    const fn = new Function('__fw', 'with(__fw){\n' + source + '\n}');
    fn.call(fw, fw);
  } catch (e) { report(e); } finally {
    def(fw._doc, { _cs: null });
    activeFrameWin = prev;
  }
  if (external) fire(scriptEl, new Event('load'));
};
const frameReady = (fid, state) => {
  const fw = frameWins && frameWins.get(fid);
  if (!fw) return;
  const prev = activeFrameWin; activeFrameWin = fw;
  try {
    def(fw._doc, { _rs: state });
    fire(fw._doc, new Event('readystatechange'));
    if (state === 'interactive') fire(fw._doc, new Event('DOMContentLoaded', { bubbles: true }));
    if (state === 'complete') { fire(fw, new Event('load')); fire(fw, new Event('pageshow')); }
  } finally { activeFrameWin = prev; }
};
const onPostMessage = (fromFrame, senderOrigin, payloadJson, toFrame) => {
  const data = pmDecode(payloadJson);
  let src = null;
  if ($.frame(1) === 0) {
    if (fromFrame === 0) src = W;
    else if (frameWins && frameWins.has(fromFrame)) src = frameWins.get(fromFrame);
    else src = getCrossProxy(fromFrame, false);
  } else {
    src = fromFrame === 0 ? getParentProxy() : getCrossProxy(fromFrame, false);
  }
  if (toFrame === 0 || $.frame(1) > 0) {
    fire(W, new MessageEvent('message', { data, origin: senderOrigin, source: src }));
  } else if (frameWins && frameWins.has(toFrame)) {
    const fw = frameWins.get(toFrame), prev = activeFrameWin;
    activeFrameWin = fw;
    try { fire(fw, new MessageEvent('message', { data, origin: senderOrigin, source: src })); } finally { activeFrameWin = prev; }
  }
};
const initChildFrame = opaque => {
  const pp = getParentProxy();
  def(W, { parent: pp, top: pp, frames: W, length: 0 });
  if (opaque) {
    const deny = what => () => { throw new DOMException(`Failed to access '${what}': The document is sandboxed and lacks the 'allow-same-origin' flag.`, 'SecurityError'); };
    Object.defineProperty(W, 'origin', { get: () => 'null', configurable: true });
    for (const k of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(W, k, { get: deny(k), configurable: true });
    const dc = deny('cookie');
    Object.defineProperty(Document.prototype, 'cookie', { get: dc, set: dc, configurable: true });
  }
};
const ext = (op, a, b, c, d, e, f) => {
  if (op === 0) onWs(a, b, c, d, e);
  else if (op === 1) onSse(a, b, c, d, e, f);
  else if (op === 2) initSameOriginFrame(a, b, c);
  else if (op === 3) runFrameScript(a, b, c, d, e);
  else if (op === 4) frameReady(a, b);
  else if (op === 6) onPostMessage(a, b, c, d);
  else if (op === 7) initChildFrame(a);
};

// ---- Lazy DataView, Encoding, Blob, FormData, XHR & Observers ----
const checkDV = o => { if ($.taKind(o) !== 9) throw new TypeError('Method called on incompatible DataView receiver'); };
class DataView {
  constructor(b, off = 0, len) {
    if (!$.abIs(b)) throw new TypeError('First argument to DataView constructor must be an ArrayBuffer');
    const total = $.abLen(b), o = toIndex(off);
    if (o > total) throw new RangeError('Start offset is outside the bounds of the buffer');
    const n = len === undefined ? total - o : toIndex(len);
    if (o + n > total) throw new RangeError('Invalid DataView length');
    return $.taNew(9, b, o, n, new.target.prototype);
  }
  get buffer() { checkDV(this); return $.taBuf(this); }
  get byteOffset() { checkDV(this); return $.taOff(this); }
  get byteLength() { checkDV(this); return $.taLen(this); }
  get [Symbol.toStringTag]() { return 'DataView'; }
}
[['Int8', 0], ['Uint8', 1], ['Int16', 3], ['Uint16', 4], ['Int32', 5], ['Uint32', 6], ['Float32', 7], ['Float64', 8]].forEach(([n, k]) => {
  def(DataView.prototype, {
    ['get' + n](at, le) { return $.dvGet(this, k, toIndex(at), !!le); },
    ['set' + n](at, v, le) { $.dvSet(this, k, toIndex(at), Number(v), !!le); }
  });
});
[['BigInt64', 10, true], ['BigUint64', 11, false]].forEach(([n, k, signed]) => {
  def(DataView.prototype, {
    ['get' + n](at, le) { return $.dvGet(this, k, toIndex(at), !!le); },
    ['set' + n](at, v, le) { $.dvSet(this, k, toIndex(at), signed ? BigInt.asIntN(64, v) : BigInt.asUintN(64, v), !!le); }
  });
});
let ENCODINGS = null;
const encMap = () => ENCODINGS || (ENCODINGS = { 'utf-8': [0, 'utf-8'], utf8: [0, 'utf-8'], 'unicode-1-1-utf-8': [0, 'utf-8'], unicode11utf8: [0, 'utf-8'], unicode20utf8: [0, 'utf-8'], 'x-unicode20utf8': [0, 'utf-8'], 'windows-1252': [1, 'windows-1252'], 'iso-8859-1': [1, 'windows-1252'], latin1: [1, 'windows-1252'], ascii: [1, 'windows-1252'], 'us-ascii': [1, 'windows-1252'], cp1252: [1, 'windows-1252'], 'x-cp1252': [1, 'windows-1252'], 'utf-16': [2, 'utf-16le'], 'utf-16le': [2, 'utf-16le'], 'ucs-2': [2, 'utf-16le'], 'utf-16be': [3, 'utf-16be'] });
class TextEncoder {
  get encoding() { return 'utf-8'; }
  get [Symbol.toStringTag]() { return 'TextEncoder'; }
  encode(s = '') { const ab = $.utf8Buf(String(s), ArrayBuffer.prototype); return $.taNew(1, ab, 0, $.abLen(ab), W.Uint8Array.prototype); }
  encodeInto(s = '', dst) { const r = $.utf8Into(String(s), dst); return { read: r[0], written: r[1] }; }
}
class TextDecoder {
  constructor(label = 'utf-8', o = {}) {
    const key = String(label).trim().toLowerCase(), hit = encMap()[key];
    if (!hit) throw new RangeError(`The encoding label provided ('${label}') is invalid.`);
    def(this, { _k: hit[0], _p: [], _bom: false });
    this.encoding = hit[1]; this.fatal = !!(o && o.fatal); this.ignoreBOM = !!(o && o.ignoreBOM);
  }
  get [Symbol.toStringTag]() { return 'TextDecoder'; }
  decode(b, o) {
    const stream = !!(o && o.stream);
    if (b === undefined && !stream && this._p.length === 0) { this._bom = false; return ''; }
    const flags = (this.fatal ? 1 : 0) | (!this.ignoreBOM && !this._bom ? 2 : 0) | (stream ? 4 : 0);
    const res = $.decBytes(b, this._p, this._k, flags);
    if (res === null) { this._p = []; this._bom = false; throw new TypeError('The encoded data was not valid for encoding ' + this.encoding); }
    if (stream) { this._p = res[1]; this._bom = res[2]; } else { this._p = []; this._bom = false; }
    return res[0];
  }
}
class Blob {
  constructor(p = [], o = {}) {
    const arr = [...p]; let bin = false;
    for (const x of arr) if ((x instanceof Blob && x._ab) || isBufSrc(x)) { bin = true; break; }
    if (bin) def(this, { _ab: $.abConcat(arr.map(x => x instanceof Blob ? (x._ab || x._t) : isBufSrc(x) ? x : String(x)), ArrayBuffer.prototype), _t: null });
    else def(this, { _ab: null, _t: arr.map(x => x instanceof Blob ? x._t : String(x)).join('') });
    const tp = o && o.type !== undefined ? String(o.type) : '';
    this.type = /^[\x20-\x7e]*$/.test(tp) ? tp.toLowerCase() : '';
  }
  get size() { return this._ab ? $.abLen(this._ab) : $.bytes(this._t); }
  text() { return Promise.resolve(this._ab ? new TextDecoder().decode(this._ab) : this._t); }
  arrayBuffer() { return Promise.resolve(this._ab ? this._ab.slice(0) : $.utf8Buf(this._t, ArrayBuffer.prototype)); }
  bytes() { return this.arrayBuffer().then(b => new W.Uint8Array(b)); }
  slice(a = 0, b, t = '') { const ab = this._ab || $.utf8Buf(this._t, ArrayBuffer.prototype); return new Blob([ab.slice(a, b)], { type: t }); }
  get [Symbol.toStringTag]() { return 'Blob'; }
}
class File extends Blob { constructor(p, n, o = {}) { super(p, o); this.name = String(n); this.lastModified = o && o.lastModified !== undefined ? Number(o.lastModified) : Date.now(); } get [Symbol.toStringTag]() { return 'File'; } }
class FormDataEvent extends Event { constructor(t, o) { super(t, o); if (!o || !(o.formData instanceof FormData)) throw new TypeError("Failed to construct 'FormDataEvent': required member formData is undefined."); this.formData = o.formData; } }
const fdVal = (v, fn, op) => {
  if (v instanceof Blob) {
    if (fn !== undefined) return new File([v], String(fn), { type: v.type, lastModified: v.lastModified || Date.now() });
    return v instanceof File ? v : new File([v], 'blob', { type: v.type });
  }
  if (fn !== undefined) throw new TypeError(`Failed to execute '${op}' on 'FormData': parameter 2 is not of type 'Blob'.`);
  return String(v);
};
const entriesOf = (f, b) => { const out = []; for (const e of f.elements) { const n = e.name; if (!n || e.disabled || $.disabled(e[ID]) || e.localName === 'fieldset') continue; const t = e.type; if (/^(button|submit|reset|image)$/.test(t)) { if (e === b) out.push([n, e.value]); continue; } if ((t === 'checkbox' || t === 'radio') && !e.checked) continue; if (e.localName === 'select') { for (const o of e.selectedOptions) if (!o.disabled) out.push([n, o.value]); continue; } out.push([n, e.value]); } return out; };
class FormData {
  constructor(f, b) {
    def(this, { _l: [] });
    if (f !== undefined) {
      if (!(f instanceof HTMLFormElement)) throw new TypeError("Failed to construct 'FormData': parameter 1 is not of type 'HTMLFormElement'.");
      for (const [k, v] of entriesOf(f, b || null)) this._l.push([String(k), v instanceof Blob ? v : String(v)]);
      fire(f, new FormDataEvent('formdata', { bubbles: true, formData: this }));
    }
  }
  append(k, v, fn) { this._l.push([String(k), fdVal(v, fn, 'append')]); }
  set(k, v, fn) { k = String(k); const val = fdVal(v, fn, 'set'), i = this._l.findIndex(p => p[0] === k); this.delete(k); this._l.splice(i < 0 ? this._l.length : i, 0, [k, val]); }
  get(k) { k = String(k); const p = this._l.find(p => p[0] === k); return p ? p[1] : null; }
  getAll(k) { k = String(k); return this._l.filter(p => p[0] === k).map(p => p[1]); }
  has(k) { k = String(k); return this._l.some(p => p[0] === k); }
  delete(k) { k = String(k); this._l.splice(0, this._l.length, ...this._l.filter(p => p[0] !== k)); }
  forEach(f, t) { for (const [k, v] of this._l) f.call(t, v, k, this); }
  *entries() { for (const [k, v] of this._l) yield [k, v]; }
  *keys() { for (const [k] of this._l) yield k; }
  *values() { for (const [, v] of this._l) yield v; }
  [Symbol.iterator]() { return this.entries(); }
  get [Symbol.toStringTag]() { return 'FormData'; }
}
const multipart = fd => {
  const b = '----MarrowFormBoundary' + $.uuid().replace(/-/g, '').slice(0, 16), q = s => String(s).replace(/"/g, '%22').replace(/\r?\n/g, '%0D%0A');
  const parts = []; let bin = false;
  for (const [k, v] of fd) {
    if (v instanceof Blob) {
      parts.push(`--${b}\r\nContent-Disposition: form-data; name="${q(k)}"; filename="${q(v.name || 'blob')}"\r\nContent-Type: ${v.type || 'application/octet-stream'}\r\n\r\n`);
      if (v._ab) { bin = true; parts.push(v._ab); } else parts.push(v._t);
      parts.push('\r\n');
    } else parts.push(`--${b}\r\nContent-Disposition: form-data; name="${q(k)}"\r\n\r\n${v}\r\n`);
  }
  parts.push(`--${b}--\r\n`);
  return { body: bin ? $.abConcat(parts, ArrayBuffer.prototype) : parts.join(''), type: 'multipart/form-data; boundary=' + b };
};
const parseFormData = (text, ct) => {
  const f = new FormData(), m = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(ct || '');
  if (!m) { new URLSearchParams(text).forEach((v, k) => f.append(k, v)); return f; }
  const chunks = text.split('--' + (m[1] || m[2])).slice(1);
  for (const raw of chunks) {
    if (raw.startsWith('--')) break;
    const sep = raw.indexOf('\r\n\r\n'); if (sep < 0) continue;
    const head = raw.slice(0, sep), val = raw.slice(sep + 4).replace(/\r\n$/, '');
    const nm = /name="([^"]*)"/i.exec(head); if (!nm) continue;
    const fn = /filename="([^"]*)"/i.exec(head);
    if (fn) { const ctm = /content-type:\s*([^\r\n]+)/i.exec(head); f.append(nm[1], new File([val], fn[1], { type: ctm ? ctm[1].trim() : 'application/octet-stream' })); }
    else f.append(nm[1], val);
  }
  return f;
};
const bodyExtra = b => b instanceof FormData ? multipart(b) : b instanceof Blob ? { body: b._ab ? b._ab.slice(0) : b._t, type: b.type || null } : null;
const sendForm = (f, b) => {
  const doc = f.ownerDocument || document, di = f[ID] >>> 22;
  if (di > 0 && !frameAllowsForm(di)) return;
  const fd = new FormData(f, b);
  const url = new URL((b && b.getAttribute('formaction')) ? new URL(b.getAttribute('formaction'), doc.baseURI).href : f.action), method = ((b && b.getAttribute('formmethod')) || f.method).toLowerCase();
  if (method === 'dialog') { const d = f.closest('dialog'); if (d) d.close(b ? b.value : undefined); return; }
  const pairs = []; for (const [k, v] of fd) pairs.push([k, v instanceof Blob ? (v.name || 'blob') : v]);
  const goTo = (u, m, body, ct) => {
    if (di > 0) navSubDoc(di, u, m, body, ct);
    else $.navigate(u, false, m, body, ct, true);
  };
  if (method === 'get') { url.search = new URLSearchParams(pairs).toString(); goTo(url.href, 'GET', '', ''); return; }
  if (f.enctype === 'multipart/form-data') { const m = multipart(fd); goTo(url.href, 'POST', $.abIs(m.body) ? new TextDecoder().decode(m.body) : m.body, m.type); return; }
  goTo(url.href, 'POST', new URLSearchParams(pairs).toString(), 'application/x-www-form-urlencoded');
};
class XMLHttpRequest extends EventTarget {
  constructor() { super(); def(this, { _h: new Headers(), _r: null, _raw: null, _id: 0 }); this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.responseType = ''; this.responseURL = ''; this.timeout = 0; this.withCredentials = false; this.upload = new EventTarget(); }
  open(m, u) { def(this, { _q: { m: String(m).toUpperCase(), u: new URL(u, document.baseURI).href } }); this._s(1); } setRequestHeader(k, v) { this._h.append(k, v); } overrideMimeType() {} _s(n) { this.readyState = n; fire(this, new Event('readystatechange')); }
  send(b) { const o = { method: this._q.m, headers: this._h, credentials: this.withCredentials ? 'include' : 'same-origin' }; if (b !== undefined && b !== null && !/^(GET|HEAD)$/.test(o.method)) o.body = b; const end = t => { fire(this, new ProgressEvent(t)); fire(this, new ProgressEvent('loadend')); }; fire(this, new ProgressEvent('loadstart'));
    def(this, { _id: start(new Request(this._q.u, o), x => { if (this.timeout) clear(this._t, 0); if (x.error) { this._s(4); return end('error'); } this.status = x.status; this.statusText = x.text || ''; this.responseURL = x.url; def(this, { _r: x.headers, _raw: x.raw || null }); this._s(2); this.responseText = x.body; this._s(3); this._s(4); end('load'); }) }); if (this.timeout) def(this, { _t: setTimeout(() => { calls.delete(this._id); $.abort(this._id); this._s(4); end('timeout'); }, this.timeout) }); }
  abort() { if (this._id && calls.delete(this._id)) { $.abort(this._id); this._s(4); fire(this, new ProgressEvent('abort')); fire(this, new ProgressEvent('loadend')); } this.readyState = 0; }
  get response() { return this.responseType === 'json' ? (() => { try { return JSON.parse(this.responseText); } catch { return null; } })() : this.responseType === 'arraybuffer' ? (this._raw ? this._raw.slice(0) : $.utf8Buf(this.responseText, ArrayBuffer.prototype)) : this.responseType === 'blob' ? new Blob([this._raw || this.responseText]) : this.responseText; } get responseXML() { return null; }
  getResponseHeader(k) { k = String(k).toLowerCase(); const l = this._r || [], v = []; for (let i = 0; i < l.length; i += 2) if (l[i] === k) v.push(l[i + 1]); return v.length ? v.join(', ') : null; } getAllResponseHeaders() { const l = this._r || []; let s = ''; for (let i = 0; i < l.length; i += 2) s += `${l[i]}: ${l[i + 1]}\r\n`; return s; }
}
handlers(XMLHttpRequest.prototype, ['readystatechange', 'load', 'loadend', 'loadstart', 'error', 'abort', 'timeout', 'progress']); def(XMLHttpRequest, { UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 });
const obsSet = new Set();
const mutated = (target, rec) => { for (const o of obsSet) o._see(target, rec); };
class MutationObserver {
  constructor(f) { if (typeof f !== 'function') throw new TypeError("Failed to construct 'MutationObserver': parameter 1 is not of type 'Function'."); def(this, { _f: f, _q: [], _t: [], _w: false }); }
  observe(n, o = {}) {
    if (!(n instanceof Node)) throw new TypeError("Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.");
    const cfg = { childList: !!o.childList, subtree: !!o.subtree, attributes: o.attributes !== undefined ? !!o.attributes : !!(o.attributeFilter || o.attributeOldValue), attributeOldValue: !!o.attributeOldValue, attributeFilter: o.attributeFilter ? Array.from(o.attributeFilter, String) : null, characterData: o.characterData !== undefined ? !!o.characterData : !!o.characterDataOldValue, characterDataOldValue: !!o.characterDataOldValue };
    if (!cfg.childList && !cfg.attributes && !cfg.characterData) throw new TypeError("Failed to execute 'observe' on 'MutationObserver': The options object must set 'childList', 'attributes', or 'characterData' to true.");
    const i = this._t.findIndex(x => x[0] === n);
    if (i >= 0) this._t[i][1] = cfg; else this._t.push([n, cfg]);
    obsSet.add(this); setHasObs(true);
  }
  disconnect() { this._t.length = 0; this._q.length = 0; obsSet.delete(this); if (obsSet.size === 0) setHasObs(false); }
  takeRecords() { return this._q.splice(0); }
  _see(target, r) {
    for (const [n, o] of this._t) {
      if ((n === target || (o.subtree && n.contains(target))) && o[r.type] && !(o.attributeFilter && r.type === 'attributes' && !o.attributeFilter.includes(r.attributeName))) {
        const oldVal = r.type === 'attributes' ? (o.attributeOldValue ? r.oldValue : null) : r.type === 'characterData' ? (o.characterDataOldValue ? r.oldValue : null) : null;
        this._q.push({ target, addedNodes: listOf([]), removedNodes: listOf([]), attributeName: null, attributeNamespace: null, previousSibling: null, nextSibling: null, ...r, oldValue: oldVal });
        if (!this._w) { this._w = true; queueMicrotask(() => { this._w = false; const q = this.takeRecords(); if (q.length) try { this._f(q, this); } catch (e) { report(e); } }); }
        return;
      }
    }
  }
}

// ---- Lazy Observers & Media Queries ----
class IntersectionObserver {
  constructor(f, o = {}) {
    if (typeof f !== 'function') throw new TypeError("Failed to construct 'IntersectionObserver': parameter 1 is not of type 'Function'.");
    const rawT = o && o.threshold !== undefined ? (Array.isArray(o.threshold) || typeof o.threshold[Symbol.iterator] === 'function' ? [...o.threshold] : [o.threshold]) : [0];
    const thresholds = rawT.map(Number).sort((a, b) => a - b);
    for (const t of thresholds) if (isNaN(t) || t < 0 || t > 1) throw new RangeError('Thresholds must be in the range [0, 1].');
    def(this, { _f: f, _t: new Set(), _p: new Set(), _tm: 0 });
    this.root = (o && o.root) || null;
    this.rootMargin = (o && o.rootMargin !== undefined) ? String(o.rootMargin) : '0px 0px 0px 0px';
    this.thresholds = Object.freeze(thresholds);
  }
  _entry(e) {
    const v = e.isConnected && $.visible(e[ID]), br = e.getBoundingClientRect(), vw = getView()[0], vh = getView()[1];
    const rb = this.root && this.root.getBoundingClientRect ? this.root.getBoundingClientRect() : { x: 0, y: 0, top: 0, left: 0, right: vw, bottom: vh, width: vw, height: vh };
    return { target: e, isIntersecting: v, intersectionRatio: v ? 1 : 0, boundingClientRect: br, intersectionRect: v ? br : rect(), rootBounds: rb, time: $.now() - $.started() };
  }
  observe(e) {
    if (!(e instanceof Element)) throw new TypeError("Failed to execute 'observe' on 'IntersectionObserver': parameter 1 is not of type 'Element'.");
    this._t.add(e); this._p.add(e);
    if (!this._tm) this._tm = setTimeout(() => { this._tm = 0; const list = this.takeRecords(); if (list.length) try { this._f(list, this); } catch (x) { report(x); } }, 0);
  }
  unobserve(e) { this._t.delete(e); this._p.delete(e); }
  disconnect() { this._t.clear(); this._p.clear(); if (this._tm) { clear(this._tm, 0); this._tm = 0; } }
  takeRecords() { const out = []; for (const e of this._p) if (this._t.has(e)) out.push(this._entry(e)); this._p.clear(); return out; }
}
class ResizeObserver {
  constructor(f) {
    if (typeof f !== 'function') throw new TypeError("Failed to construct 'ResizeObserver': parameter 1 is not of type 'Function'.");
    def(this, { _f: f, _t: new Set(), _p: new Set(), _tm: 0 });
  }
  observe(e) {
    if (!(e instanceof Element)) throw new TypeError("Failed to execute 'observe' on 'ResizeObserver': parameter 1 is not of type 'Element'.");
    this._t.add(e); this._p.add(e);
    if (!this._tm) this._tm = setTimeout(() => {
      this._tm = 0; const out = [];
      for (const el of this._p) if (this._t.has(el) && el.isConnected) {
        const r = el.getBoundingClientRect(), box = [{ inlineSize: r.width, blockSize: r.height }];
        out.push({ target: el, contentRect: r, borderBoxSize: box, contentBoxSize: box, devicePixelContentBoxSize: box });
      }
      this._p.clear();
      if (out.length) try { this._f(out, this); } catch (x) { report(x); }
    }, 0);
  }
  unobserve(e) { this._t.delete(e); this._p.delete(e); }
  disconnect() { this._t.clear(); this._p.clear(); if (this._tm) { clear(this._tm, 0); this._tm = 0; } }
}
class PerformanceObserver { observe() {} disconnect() {} takeRecords() { return []; } }
const MediaQueryListEvent = sub('MediaQueryListEvent', Event, { media: '', matches: false });
class MediaQueryList extends EventTarget {
  constructor(q, m) { super(); this.media = q; this.matches = m; }
  addListener(f) { if (typeof f === 'function') this.addEventListener('change', f); }
  removeListener(f) { if (typeof f === 'function') this.removeEventListener('change', f); }
  get [Symbol.toStringTag]() { return 'MediaQueryList'; }
}
handlers(MediaQueryList.prototype, ['change']);
const evalMedia = raw => {
  const vw = getView()[0], vh = getView()[1];
  const px = s => { const m = /^(-?\d+(?:\.\d+)?)(px|em|rem|vw|vh)?$/i.exec(s.trim()); if (!m) return NaN; const v = +m[1], u = (m[2] || 'px').toLowerCase(); return u === 'px' ? v : u === 'em' || u === 'rem' ? v * 16 : u === 'vw' ? v * vw / 100 : v * vh / 100; };
  const cmp = (a, op, b) => op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : a === b;
  const feat = body => {
    body = body.trim().toLowerCase();
    let m;
    if ((m = /^(\d+(?:\.\d+)?(?:px|em|rem|vw|vh)?)\s*(<=?|>=?)\s*(width|height)\s*(<=?|>=?)\s*(\d+(?:\.\d+)?(?:px|em|rem|vw|vh)?)$/.exec(body))) {
      const cur = m[3] === 'width' ? vw : vh; return cmp(px(m[1]), m[2], cur) && cmp(cur, m[4], px(m[5]));
    }
    if ((m = /^(width|height)\s*(<=?|>=?|=)\s*(\d+(?:\.\d+)?(?:px|em|rem|vw|vh)?)$/.exec(body))) return cmp(m[1] === 'width' ? vw : vh, m[2], px(m[3]));
    if ((m = /^(min-|max-)?(width|height)\s*:\s*(.+)$/.exec(body))) {
      const cur = m[2] === 'width' ? vw : vh, lim = px(m[3]);
      if (isNaN(lim)) return false;
      return m[1] === 'min-' ? cur >= lim : m[1] === 'max-' ? cur <= lim : cur === lim;
    }
    if ((m = /^(min-|max-)?aspect-ratio\s*:\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/.exec(body))) {
      const cur = vw / Math.max(vh, 1), lim = (+m[2]) / (+(m[3] || 1));
      return m[1] === 'min-' ? cur >= lim : m[1] === 'max-' ? cur <= lim : Math.abs(cur - lim) < 1e-6;
    }
    if ((m = /^orientation\s*:\s*(landscape|portrait)$/.exec(body))) return m[1] === (vw >= vh ? 'landscape' : 'portrait');
    if ((m = /^prefers-color-scheme\s*:\s*(\S+)$/.exec(body))) return m[1] === 'light';
    if ((m = /^prefers-reduced-motion\s*:\s*(\S+)$/.exec(body))) return m[1] === 'no-preference';
    if ((m = /^prefers-contrast\s*:\s*(\S+)$/.exec(body))) return m[1] === 'no-preference';
    if ((m = /^(?:any-)?hover\s*:\s*(\S+)$/.exec(body))) return m[1] === 'hover';
    if ((m = /^(?:any-)?pointer\s*:\s*(\S+)$/.exec(body))) return m[1] === 'fine';
    if ((m = /^display-mode\s*:\s*(\S+)$/.exec(body))) return m[1] === 'browser';
    if (/^(?:min-)?color(?:\s*:\s*[0-8])?$/.test(body) || /^color-gamut\s*:\s*srgb$/.test(body)) return true;
    if ((m = /^(min-|max-)?resolution\s*:\s*(\d+(?:\.\d+)?)(dppx|dpi|x)$/.exec(body))) {
      const lim = m[3] === 'dpi' ? +m[2] / 96 : +m[2]; return m[1] === 'min-' ? 1 >= lim : m[1] === 'max-' ? 1 <= lim : 1 === lim;
    }
    return false;
  };
  const list = String(raw).split(',');
  for (let q of list) {
    q = q.trim(); if (!q) return true;
    const neg = /^not\s+/i.test(q); if (neg) q = q.replace(/^not\s+/i, '');
    q = q.replace(/^only\s+/i, '');
    const parts = q.split(/\s+and\s+/i); let ok = true;
    for (const p of parts) {
      const s = p.trim();
      if (s.startsWith('(') && s.endsWith(')')) { if (!feat(s.slice(1, -1))) { ok = false; break; } }
      else { const t = s.toLowerCase(); if (t !== 'all' && t !== 'screen') { ok = false; break; } }
    }
    if (neg ? !ok : ok) return true;
  }
  return false;
};
const matchMedia = q => { const s = String(q); return new MediaQueryList(s, evalMedia(s)); };

return {
  DOMImplementation, DOMParser, XMLSerializer, Range, Selection, getSelection, CSSStyleSheet, cssSupports,
  PerformanceEntry, PerformanceMark, PerformanceMeasure, perfMark, perfMeasure, perfGetEntries, perfGetByType, perfGetByName, perfClearMarks, perfClearMeasures,
  XPathEvaluator, XPathResult, XPathExpression,
  ReadableStream, WritableStream, TransformStream, ByteLengthQueuingStrategy, CountQueuingStrategy,
  DataView, TextEncoder, TextDecoder, Blob, File, FormData, FormDataEvent, XMLHttpRequest, MutationObserver, mutated, bodyExtra, parseFormData, sendForm,
  IntersectionObserver, ResizeObserver, PerformanceObserver, MediaQueryList, MediaQueryListEvent, matchMedia,
  CloseEvent, WebSocket, EventSource, ext,
  attachShadow, fireShadow, composedPath, slotAssigned, assignedSlot, signalSlots, notifySlotTree, slotAttrChanged,
  iframeWin, iframeDoc, getFramesProxy, getParentProxy, subDoc, subWin, subLoc, navSubDoc, frameAllowsForm, inlineFrame, invokeFramed, postMessageW,
  cdpMouse, cdpKey, cdpInsertText
};
})
