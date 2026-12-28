// Lazy DOM/Web Platform extras, compiled once per page only when first accessed.
(function ($, W, document, Node, Element, CharacterData, Text, DOMException, CSS, wrap, ID, rect, def, fire, activate, focusTo, _sel0) {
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

return {
  DOMImplementation, DOMParser, XMLSerializer, Range, Selection, getSelection, CSSStyleSheet, cssSupports,
  PerformanceEntry, PerformanceMark, PerformanceMeasure, perfMark, perfMeasure, perfGetEntries, perfGetByType, perfGetByName, perfClearMarks, perfClearMeasures,
  XPathEvaluator, XPathResult, XPathExpression,
  ReadableStream, WritableStream, TransformStream, ByteLengthQueuingStrategy, CountQueuingStrategy,
  cdpMouse, cdpKey, cdpInsertText
};
})
