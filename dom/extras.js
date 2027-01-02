// Lazy DOM/Web Platform extras, compiled once per page only when first accessed.
(function ($, W, document, Node, Element, CharacterData, Text, DOMException, CSS, wrap, ID, rect, def, fire, activate, focusTo, _sel0, Event, EventTarget, MessageEvent, ArrayBuffer, handlers, ShadowRoot, Document, makeNode, nodes, EVENTS, report, invoke, setTimeout, setInterval, clearTimeout, clearInterval, incShadow, getView, clear, sub, toIndex, isBufSrc, HTMLFormElement, listOf, start, calls, Headers, Request, ProgressEvent, setHasObs, multipart, readBlobUrl, snapshotBlobs, adoptTree, DOMRectReadOnly, OD, _URL, _getCtrlSelText, _getFocused, _IC) {
'use strict';
const _oC = _IC._cr, _oDP = _IC._dp, _oGOPN = _IC._gopn, _oGOPD = _IC._gopd, _oHOP = _IC.Object.prototype.hasOwnProperty, Array = _IC.Array;
const { DataView, TextEncoder, TextDecoder, Blob, File, FormData, FormDataEvent } = W;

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
    createElement: n => { const e = document.createElement(n); def(e, { [OD]: d }); return e; },
    createElementNS: (ns, n) => { const e = document.createElementNS(ns, n); def(e, { [OD]: d }); return e; },
    createTextNode: s => { const e = document.createTextNode(s); def(e, { [OD]: d }); return e; },
    createComment: s => { const e = document.createComment(s); def(e, { [OD]: d }); return e; },
    createDocumentFragment: () => document.createDocumentFragment(), createRange: () => document.createRange(),
    createTreeWalker: (r, w, f) => createTreeWalker(r, w, f), createNodeIterator: (r, w, f) => createNodeIterator(r, w, f),
    getElementById: i => d.querySelector('#' + CSS.escape(String(i))),
    getElementsByName: n => d.querySelectorAll(`[name="${CSS.escape(String(n))}"]`),
    importNode: (n, deep) => { const c = n.cloneNode(deep); def(c, { [OD]: d }); return c; },
    adoptNode: n => { const oldDoc = n.ownerDocument || document; if (n.parentNode) n.parentNode.removeChild(n); adoptTree(n, oldDoc, d); return n; },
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
    if (t === 10) {
      const nm = n.name || n.nodeName || 'html', pub = n.publicId || '', sys = n.systemId || '';
      if (pub) return `<!DOCTYPE ${nm} PUBLIC "${pub}"${sys ? ` "${sys}"` : ''}>`;
      if (sys) return `<!DOCTYPE ${nm} SYSTEM "${sys}">`;
      return `<!DOCTYPE ${nm}>`;
    }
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
  getClientRects() {
    if (this.startContainer && this.endContainer && this.startContainer[ID] && this.endContainer[ID]) {
      const rs = $.plat(428, this.startContainer[ID], Number(this.startOffset) || 0, this.endContainer[ID], Number(this.endOffset) || 0);
      if (rs && rs.length) return rs.map(b => new W.DOMRect(b[0], b[1], b[2], b[3]));
    }
    if (this.collapsed) return [];
    const e = this.startContainer instanceof Element ? this.startContainer : this.startContainer.parentElement;
    return e ? e.getClientRects() : [];
  }
  getBoundingClientRect() {
    const rs = this.getClientRects();
    if (!rs || !rs.length) return rect();
    let x0 = rs[0].left, y0 = rs[0].top, x1 = rs[0].right, y1 = rs[0].bottom;
    for (let i = 1; i < rs.length; i++) {
      if (rs[i].left < x0) x0 = rs[i].left;
      if (rs[i].top < y0) y0 = rs[i].top;
      if (rs[i].right > x1) x1 = rs[i].right;
      if (rs[i].bottom > y1) y1 = rs[i].bottom;
    }
    return new W.DOMRect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
  }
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
  toString() {
    if (this._r.length) return this._r.map(r => r.toString()).join('');
    return _getCtrlSelText ? _getCtrlSelText() : '';
  }
}
let _sel = null;
if (_sel0) { Object.setPrototypeOf(_sel0, Selection.prototype); def(_sel0, { _r: [] }); _sel = _sel0; }
const getSelection = () => _sel || (_sel = new Selection());

// ---- CSS.supports moved to Pure Blood (`$.cssom`); CSSStyleSheet/ElementInternals/URLPattern/Streams/Perf moved to lazy `platform.js` ----

// ---- XPath 1.0 (full recursive-descent parser & evaluator) ----
const XPathResult = { ANY_TYPE: 0, NUMBER_TYPE: 1, STRING_TYPE: 2, BOOLEAN_TYPE: 3, UNORDERED_NODE_ITERATOR_TYPE: 4, ORDERED_NODE_ITERATOR_TYPE: 5, UNORDERED_NODE_SNAPSHOT_TYPE: 6, ORDERED_NODE_SNAPSHOT_TYPE: 7, ANY_UNORDERED_NODE_TYPE: 8, FIRST_ORDERED_NODE_TYPE: 9 };
const _xpAttr = (el, name) => ({ nodeType: 2, nodeName: name, name, localName: name, value: el.getAttribute(name) ?? '', nodeValue: el.getAttribute(name) ?? '', textContent: el.getAttribute(name) ?? '', ownerElement: el, parentNode: el });
const _xpStr = v => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Object.is(v, -0) ? '0' : String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return v.length ? _xpNodeStr(v[0]) : '';
  return v ? _xpNodeStr(v) : '';
};
const _xpNodeStr = n => {
  if (!n) return '';
  if (n.nodeType === 2) return n.value;
  if (n.nodeType === 3 || n.nodeType === 8) return n.data ?? n.nodeValue ?? '';
  return n.textContent ?? '';
};
const _xpNum = v => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = _xpStr(v).trim();
  return s === '' ? NaN : Number(s);
};
const _xpBool = v => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return !!v;
};
const _xpDocRoot = n => {
  let c = n;
  while (c && c.parentNode) c = c.parentNode;
  return c || document;
};
const _xpDocOrder = (root, set) => {
  if (set.length <= 1) return set;
  const want = new Set(set);
  const out = [];
  const walk = n => {
    if (!n) return;
    if (want.has(n)) { out.push(n); want.delete(n); if (want.size === 0) return; }
    if (n.nodeType === 1 && n.getAttributeNames) {
      for (const a of set) if (a && a.nodeType === 2 && a.ownerElement === n && want.has(a)) { out.push(a); want.delete(a); }
    }
    const ch = n.childNodes;
    if (ch) for (let i = 0; i < ch.length; i++) { walk(ch[i]); if (want.size === 0) return; }
  };
  walk(_xpDocRoot(root));
  for (const rem of want) out.push(rem);
  return out;
};
const _xpCollectDesc = (n, out) => {
  const ch = n && n.childNodes;
  if (!ch) return;
  for (let i = 0; i < ch.length; i++) { out.push(ch[i]); _xpCollectDesc(ch[i], out); }
};
const _XP_AXES = new Set(['ancestor', 'ancestor-or-self', 'attribute', 'child', 'descendant', 'descendant-or-self', 'following', 'following-sibling', 'namespace', 'parent', 'preceding', 'preceding-sibling', 'self']);
const _XP_OPS = new Set(['and', 'or', 'mod', 'div']);
const _XP_NT = new Set(['node', 'text', 'comment', 'processing-instruction']);
const _xpTokenize = src => {
  const toks = [];
  let i = 0;
  const n = src.length;
  const prevIsOp = () => {
    if (!toks.length) return true;
    const t = toks[toks.length - 1];
    return t.t === 'op' && !')].'.includes(t.v) && t.v !== '..' && t.v !== '*';
  };
  while (i < n) {
    const ch = src[i];
    if (ch <= ' ') { i++; continue; }
    if (ch === '"' || ch === "'") {
      const q = ch; let j = i + 1;
      while (j < n && src[j] !== q) j++;
      if (j >= n) throw new DOMException(`Failed to execute 'evaluate' on 'Document': The string '${src}' is not a valid XPath expression.`, 'SyntaxError');
      toks.push({ t: 'str', v: src.slice(i + 1, j) }); i = j + 1; continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      while (j < n && src[j] >= '0' && src[j] <= '9') j++;
      if (j < n && src[j] === '.') { j++; while (j < n && src[j] >= '0' && src[j] <= '9') j++; }
      toks.push({ t: 'num', v: Number(src.slice(i, j)) }); i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '//' || two === '..' || two === '::' || two === '<=' || two === '>=' || two === '!=') {
      toks.push({ t: 'op', v: two }); i += 2; continue;
    }
    if ('/|.@*()[],+-=<>'.includes(ch)) {
      toks.push({ t: 'op', v: ch }); i++; continue;
    }
    if (ch === '$') {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_.:-]/.test(src[j])) j++;
      toks.push({ t: 'var', v: src.slice(i + 1, j) }); i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_.-]/.test(src[j])) j++;
      if (j < n && src[j] === ':' && src[j + 1] !== ':') {
        if (src[j + 1] === '*') { j += 2; toks.push({ t: 'name', v: src.slice(i, j) }); i = j; continue; }
        j++;
        while (j < n && /[a-zA-Z0-9_.-]/.test(src[j])) j++;
      }
      const w = src.slice(i, j);
      if (!prevIsOp() && _XP_OPS.has(w)) toks.push({ t: 'op', v: w });
      else toks.push({ t: 'name', v: w });
      i = j; continue;
    }
    throw new DOMException(`Failed to execute 'evaluate' on 'Document': The string '${src}' is not a valid XPath expression.`, 'SyntaxError');
  }
  return toks;
};
const _xpParse = src => {
  const toks = _xpTokenize(src);
  let p = 0;
  const fail = () => { throw new DOMException(`Failed to execute 'evaluate' on 'Document': The string '${src}' is not a valid XPath expression.`, 'SyntaxError'); };
  const peek = (k = 0) => toks[p + k] || null;
  const eatOp = v => { const t = peek(); if (t && t.t === 'op' && t.v === v) { p++; return true; } return false; };
  const expectOp = v => { if (!eatOp(v)) fail(); };
  const parseExpr = () => parseOr();
  const parseOr = () => { let l = parseAnd(); while (eatOp('or')) l = { k: 'or', l, r: parseAnd() }; return l; };
  const parseAnd = () => { let l = parseEq(); while (eatOp('and')) l = { k: 'and', l, r: parseEq() }; return l; };
  const parseEq = () => {
    let l = parseRel();
    for (;;) {
      if (eatOp('=')) l = { k: 'bin', op: '=', l, r: parseRel() };
      else if (eatOp('!=')) l = { k: 'bin', op: '!=', l, r: parseRel() };
      else break;
    }
    return l;
  };
  const parseRel = () => {
    let l = parseAdd();
    for (;;) {
      const t = peek();
      if (t && t.t === 'op' && (t.v === '<' || t.v === '<=' || t.v === '>' || t.v === '>=')) { p++; l = { k: 'bin', op: t.v, l, r: parseAdd() }; }
      else break;
    }
    return l;
  };
  const parseAdd = () => {
    let l = parseMul();
    for (;;) {
      if (eatOp('+')) l = { k: 'bin', op: '+', l, r: parseMul() };
      else if (eatOp('-')) l = { k: 'bin', op: '-', l, r: parseMul() };
      else break;
    }
    return l;
  };
  const parseMul = () => {
    let l = parseUnary();
    for (;;) {
      const t = peek();
      if (t && t.t === 'op' && (t.v === '*' || t.v === 'div' || t.v === 'mod')) { p++; l = { k: 'bin', op: t.v, l, r: parseUnary() }; }
      else break;
    }
    return l;
  };
  const parseUnary = () => eatOp('-') ? { k: 'neg', x: parseUnary() } : parseUnion();
  const parseUnion = () => {
    const parts = [parsePath()];
    while (eatOp('|')) parts.push(parsePath());
    return parts.length === 1 ? parts[0] : { k: 'union', parts };
  };
  const canStartStep = () => {
    const t = peek();
    if (!t) return false;
    if (t.t === 'name') return true;
    if (t.t === 'op' && (t.v === '.' || t.v === '..' || t.v === '@' || t.v === '*')) return true;
    return false;
  };
  const parsePreds = () => {
    const ps = [];
    while (eatOp('[')) { ps.push(parseExpr()); expectOp(']'); }
    return ps;
  };
  const parseStep = () => {
    if (eatOp('.')) return { axis: 'self', nt: { k: 'node' }, preds: parsePreds() };
    if (eatOp('..')) return { axis: 'parent', nt: { k: 'node' }, preds: parsePreds() };
    let axis = 'child';
    if (eatOp('@')) {
      axis = 'attribute';
    } else if (peek() && peek().t === 'name' && peek(1) && peek(1).t === 'op' && peek(1).v === '::') {
      axis = toks[p].v;
      if (!_XP_AXES.has(axis)) fail();
      p += 2;
    }
    let nt;
    if (eatOp('*')) {
      nt = { k: 'name', v: '*' };
    } else if (peek() && peek().t === 'name') {
      const w = toks[p++].v;
      if (_XP_NT.has(w) && eatOp('(')) {
        let arg = null;
        if (w === 'processing-instruction' && peek() && peek().t === 'str') arg = toks[p++].v;
        expectOp(')');
        nt = { k: w, arg };
      } else {
        nt = { k: 'name', v: w };
      }
    } else {
      fail();
    }
    return { axis, nt, preds: parsePreds() };
  };
  const parseSteps = steps => {
    steps.push(parseStep());
    for (;;) {
      if (eatOp('/')) steps.push(parseStep());
      else if (eatOp('//')) { steps.push({ axis: 'descendant-or-self', nt: { k: 'node' }, preds: [] }); steps.push(parseStep()); }
      else break;
    }
    return steps;
  };
  const parsePath = () => {
    const t = peek();
    if (!t) fail();
    if (t.t === 'op' && t.v === '/') {
      p++;
      if (!canStartStep()) return { k: 'path', abs: true, steps: [] };
      return { k: 'path', abs: true, steps: parseSteps([]) };
    }
    if (t.t === 'op' && t.v === '//') {
      p++;
      return { k: 'path', abs: true, steps: parseSteps([{ axis: 'descendant-or-self', nt: { k: 'node' }, preds: [] }]) };
    }
    const isPrim = t.t === 'str' || t.t === 'num' || (t.t === 'op' && t.v === '(') ||
      (t.t === 'name' && !_XP_NT.has(t.v) && peek(1) && peek(1).t === 'op' && peek(1).v === '(');
    if (isPrim) {
      let expr;
      if (t.t === 'str') { p++; expr = { k: 'lit', v: t.v }; }
      else if (t.t === 'num') { p++; expr = { k: 'lit', v: t.v }; }
      else if (t.t === 'op' && t.v === '(') { p++; expr = parseExpr(); expectOp(')'); }
      else {
        const fn = toks[p++].v;
        expectOp('(');
        const args = [];
        if (!eatOp(')')) {
          args.push(parseExpr());
          while (eatOp(',')) args.push(parseExpr());
          expectOp(')');
        }
        expr = { k: 'call', fn, args };
      }
      const preds = parsePreds();
      if (preds.length) expr = { k: 'filter', expr, preds };
      if (eatOp('/')) return { k: 'path', base: expr, steps: parseSteps([]) };
      if (eatOp('//')) return { k: 'path', base: expr, steps: parseSteps([{ axis: 'descendant-or-self', nt: { k: 'node' }, preds: [] }]) };
      return expr;
    }
    return { k: 'path', abs: false, steps: parseSteps([]) };
  };
  const ast = parseExpr();
  if (p !== toks.length) fail();
  return ast;
};
const _xpMatchTest = (n, axis, nt) => {
  if (!n) return false;
  if (nt.k === 'node') return true;
  if (nt.k === 'text') return n.nodeType === 3;
  if (nt.k === 'comment') return n.nodeType === 8;
  if (nt.k === 'processing-instruction') return n.nodeType === 7;
  if (axis === 'attribute') {
    if (n.nodeType !== 2) return false;
    return nt.v === '*' || n.name === nt.v || n.localName === nt.v;
  }
  if (n.nodeType !== 1) return false;
  if (nt.v === '*' || nt.v.endsWith(':*')) return true;
  const want = nt.v.toLowerCase();
  const ln = (n.localName || n.tagName || '').toLowerCase();
  if (ln === want) return true;
  const idx = want.indexOf(':');
  return idx >= 0 && ln === want.slice(idx + 1);
};
const _xpAxisNodes = (node, axis) => {
  const out = [];
  if (!node) return out;
  switch (axis) {
    case 'self': out.push(node); break;
    case 'parent': if (node.nodeType === 2 ? node.ownerElement : node.parentNode) out.push(node.nodeType === 2 ? node.ownerElement : node.parentNode); break;
    case 'child': if (node.childNodes) for (let i = 0; i < node.childNodes.length; i++) out.push(node.childNodes[i]); break;
    case 'descendant': _xpCollectDesc(node, out); break;
    case 'descendant-or-self': out.push(node); _xpCollectDesc(node, out); break;
    case 'ancestor': { let c = node.nodeType === 2 ? node.ownerElement : node.parentNode; while (c) { out.push(c); c = c.parentNode; } break; }
    case 'ancestor-or-self': { let c = node; while (c) { out.push(c); c = c.nodeType === 2 ? c.ownerElement : c.parentNode; } break; }
    case 'following-sibling': { let c = node.nextSibling; while (c) { out.push(c); c = c.nextSibling; } break; }
    case 'preceding-sibling': { let c = node.previousSibling; while (c) { out.push(c); c = c.previousSibling; } break; }
    case 'following': {
      let c = node;
      while (c) {
        for (let s = c.nextSibling; s; s = s.nextSibling) { out.push(s); _xpCollectDesc(s, out); }
        c = c.parentNode;
      }
      break;
    }
    case 'preceding': {
      let c = node;
      while (c) {
        for (let s = c.previousSibling; s; s = s.previousSibling) {
          const sub = [s]; _xpCollectDesc(s, sub);
          for (let j = sub.length - 1; j >= 0; j--) out.push(sub[j]);
        }
        c = c.parentNode;
      }
      break;
    }
    case 'attribute':
      if (node.nodeType === 1 && node.getAttributeNames) {
        for (const a of node.getAttributeNames()) out.push(_xpAttr(node, a));
      }
      break;
  }
  return out;
};
const _xpCmpVal = (a, b, op) => {
  const isEq = op === '=' || op === '!=';
  const cmpPrim = (x, y) => {
    if (isEq) {
      if (typeof x === 'boolean' || typeof y === 'boolean') return op === '=' ? _xpBool(x) === _xpBool(y) : _xpBool(x) !== _xpBool(y);
      if (typeof x === 'number' || typeof y === 'number') return op === '=' ? _xpNum(x) === _xpNum(y) : _xpNum(x) !== _xpNum(y);
      return op === '=' ? _xpStr(x) === _xpStr(y) : _xpStr(x) !== _xpStr(y);
    }
    const nx = _xpNum(x), ny = _xpNum(y);
    if (op === '<') return nx < ny;
    if (op === '<=') return nx <= ny;
    if (op === '>') return nx > ny;
    return nx >= ny;
  };
  if (Array.isArray(a) && Array.isArray(b)) {
    for (const x of a) for (const y of b) if (cmpPrim(_xpNodeStr(x), _xpNodeStr(y))) return true;
    return false;
  }
  if (Array.isArray(a)) {
    if (typeof b === 'boolean') return cmpPrim(_xpBool(a), b);
    for (const x of a) if (cmpPrim(_xpNodeStr(x), b)) return true;
    return false;
  }
  if (Array.isArray(b)) {
    if (typeof a === 'boolean') return cmpPrim(a, _xpBool(b));
    for (const y of b) if (cmpPrim(a, _xpNodeStr(y))) return true;
    return false;
  }
  return cmpPrim(a, b);
};
const _xpEval = (ast, node, pos, size) => {
  switch (ast.k) {
    case 'lit': return ast.v;
    case 'neg': return -_xpNum(_xpEval(ast.x, node, pos, size));
    case 'or': return _xpBool(_xpEval(ast.l, node, pos, size)) || _xpBool(_xpEval(ast.r, node, pos, size));
    case 'and': return _xpBool(_xpEval(ast.l, node, pos, size)) && _xpBool(_xpEval(ast.r, node, pos, size));
    case 'bin': {
      const l = _xpEval(ast.l, node, pos, size), r = _xpEval(ast.r, node, pos, size);
      if (ast.op === '+') return _xpNum(l) + _xpNum(r);
      if (ast.op === '-') return _xpNum(l) - _xpNum(r);
      if (ast.op === '*') return _xpNum(l) * _xpNum(r);
      if (ast.op === 'div') return _xpNum(l) / _xpNum(r);
      if (ast.op === 'mod') return _xpNum(l) % _xpNum(r);
      return _xpCmpVal(l, r, ast.op);
    }
    case 'union': {
      const seen = new Set(); const out = [];
      for (const part of ast.parts) {
        const res = _xpEval(part, node, pos, size);
        if (!Array.isArray(res)) throw new DOMException('Union operand must be a node-set', 'TypeError');
        for (const x of res) if (!seen.has(x)) { seen.add(x); out.push(x); }
      }
      return _xpDocOrder(node, out);
    }
    case 'filter': {
      let cur = _xpEval(ast.expr, node, pos, size);
      if (!Array.isArray(cur)) return cur;
      for (const pr of ast.preds) {
        const next = [];
        for (let i = 0; i < cur.length; i++) {
          const pv = _xpEval(pr, cur[i], i + 1, cur.length);
          if (typeof pv === 'number' ? pv === i + 1 : _xpBool(pv)) next.push(cur[i]);
        }
        cur = next;
      }
      return cur;
    }
    case 'path': {
      let cur = ast.base ? _xpEval(ast.base, node, pos, size) : (ast.abs ? [_xpDocRoot(node)] : [node]);
      if (!Array.isArray(cur)) return [];
      for (const st of ast.steps) {
        const seen = new Set(); const nextAll = [];
        for (const cn of cur) {
          let cand = _xpAxisNodes(cn, st.axis).filter(x => _xpMatchTest(x, st.axis, st.nt));
          for (const pr of st.preds) {
            const kept = [];
            for (let i = 0; i < cand.length; i++) {
              const pv = _xpEval(pr, cand[i], i + 1, cand.length);
              if (typeof pv === 'number' ? pv === i + 1 : _xpBool(pv)) kept.push(cand[i]);
            }
            cand = kept;
          }
          for (const x of cand) if (!seen.has(x)) { seen.add(x); nextAll.push(x); }
        }
        cur = nextAll.length > 1 ? _xpDocOrder(node, nextAll) : nextAll;
      }
      return cur;
    }
    case 'call': {
      const a = ast.args.map(x => _xpEval(x, node, pos, size));
      const str0 = () => a.length ? _xpStr(a[0]) : _xpNodeStr(node);
      const node0 = () => a.length ? (Array.isArray(a[0]) ? a[0][0] : a[0]) : node;
      switch (ast.fn) {
        case 'last': return size;
        case 'position': return pos;
        case 'count': return Array.isArray(a[0]) ? a[0].length : 0;
        case 'id': {
          const ids = _xpStr(a[0]).trim().split(/\s+/).filter(Boolean);
          const d = _xpDocRoot(node);
          return ids.map(id => d.getElementById ? d.getElementById(id) : null).filter(Boolean);
        }
        case 'local-name': { const x = node0(); return x ? (x.nodeType === 2 ? x.localName : (x.localName || '')) : ''; }
        case 'name': { const x = node0(); return x ? (x.nodeType === 2 ? x.name : (x.localName || x.nodeName || '')) : ''; }
        case 'namespace-uri': { const x = node0(); return x && x.namespaceURI ? x.namespaceURI : ''; }
        case 'string': return str0();
        case 'concat': return a.map(_xpStr).join('');
        case 'starts-with': return _xpStr(a[0]).startsWith(_xpStr(a[1]));
        case 'contains': return _xpStr(a[0]).includes(_xpStr(a[1]));
        case 'substring-before': { const s = _xpStr(a[0]), sub = _xpStr(a[1]), i = s.indexOf(sub); return i < 0 ? '' : s.slice(0, i); }
        case 'substring-after': { const s = _xpStr(a[0]), sub = _xpStr(a[1]), i = s.indexOf(sub); return i < 0 ? '' : s.slice(i + sub.length); }
        case 'substring': {
          const s = _xpStr(a[0]), st = Math.round(_xpNum(a[1]));
          if (Number.isNaN(st)) return '';
          if (a.length < 3) return s.slice(Math.max(0, st - 1));
          const len = Math.round(_xpNum(a[2]));
          if (Number.isNaN(len)) return '';
          return s.slice(Math.max(0, st - 1), Math.max(0, st - 1 + len));
        }
        case 'string-length': return str0().length;
        case 'normalize-space': return str0().trim().replace(/\s+/g, ' ');
        case 'translate': {
          const s = _xpStr(a[0]), from = _xpStr(a[1]), to = _xpStr(a[2]);
          let r = '';
          for (const ch of s) { const idx = from.indexOf(ch); r += idx < 0 ? ch : (idx < to.length ? to[idx] : ''); }
          return r;
        }
        case 'boolean': return _xpBool(a[0]);
        case 'not': return !_xpBool(a[0]);
        case 'true': return true;
        case 'false': return false;
        case 'lang': {
          const want = _xpStr(a[0]).toLowerCase();
          for (let c = node; c; c = c.parentNode) {
            if (c.nodeType === 1 && c.hasAttribute && c.hasAttribute('lang')) {
              const v = (c.getAttribute('lang') || '').toLowerCase();
              return v === want || v.startsWith(want + '-');
            }
          }
          return false;
        }
        case 'number': return a.length ? _xpNum(a[0]) : _xpNum(_xpNodeStr(node));
        case 'sum': return Array.isArray(a[0]) ? a[0].reduce((acc, x) => acc + _xpNum(_xpNodeStr(x)), 0) : NaN;
        case 'floor': return Math.floor(_xpNum(a[0]));
        case 'ceiling': return Math.ceil(_xpNum(a[0]));
        case 'round': return Math.round(_xpNum(a[0]));
        default: throw new DOMException(`Unknown XPath function: ${ast.fn}`, 'SyntaxError');
      }
    }
  }
  return [];
};
const evalXPath = (expr, ctx, type) => {
  const root = ctx || document, e = String(expr).trim();
  const ast = _xpParse(e);
  const raw = _xpEval(ast, root, 1, 1);
  const isSet = Array.isArray(raw);
  const list = isSet ? raw : [];
  let rType = type || 0;
  if (rType === 0) {
    if (isSet) rType = XPathResult.UNORDERED_NODE_ITERATOR_TYPE;
    else if (typeof raw === 'number') rType = XPathResult.NUMBER_TYPE;
    else if (typeof raw === 'boolean') rType = XPathResult.BOOLEAN_TYPE;
    else rType = XPathResult.STRING_TYPE;
  }
  let idx = 0;
  return {
    resultType: rType,
    snapshotLength: list.length,
    singleNodeValue: list[0] || null,
    booleanValue: _xpBool(raw),
    numberValue: _xpNum(raw),
    stringValue: _xpStr(raw),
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
  pipeThrough(t, opts) { this.pipeTo(t.writable, opts).catch(() => {}); return t.readable; }
  async pipeTo(dest, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const sig = o.signal;
    if (sig && sig.aborted) {
      if (!o.preventAbort) await dest.abort(sig.reason).catch(() => {});
      if (!o.preventCancel) await this.cancel(sig.reason).catch(() => {});
      throw sig.reason;
    }
    const r = this.getReader(), w = dest.getWriter();
    let aborted = false, abortReason;
    const onAbort = () => { aborted = true; abortReason = sig.reason; };
    if (sig && typeof sig.addEventListener === 'function') sig.addEventListener('abort', onAbort, { once: true });
    try {
      for (;;) {
        if (aborted) throw abortReason;
        const { value, done } = await r.read();
        if (aborted) throw abortReason;
        if (done) break;
        await w.write(value);
      }
      if (!o.preventClose) await w.close();
    } catch (e) {
      if (!o.preventAbort) await w.abort(e).catch(() => {});
      if (!o.preventCancel) await r.cancel(e).catch(() => {});
      throw e;
    } finally {
      if (sig && typeof sig.removeEventListener === 'function') sig.removeEventListener('abort', onAbort);
      r.releaseLock();
      w.releaseLock();
    }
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
  constructor(sink = {}) {
    let cOk, cNo;
    const closedP = new Promise((ok, no) => { cOk = ok; cNo = no; });
    closedP.catch(() => {});
    def(this, { _sink: sink || {}, _locked: false, _st: 'writable', _err: undefined, _cP: closedP, _cOk: cOk, _cNo: cNo });
    if (this._sink.start) this._sink.start({ error: e => this._fail(e) });
  }
  _fail(e) { if (this._st !== 'writable') return; this._st = 'errored'; this._err = e; this._cNo(e); }
  get locked() { return this._locked; }
  getWriter() {
    if (this._locked) throw new TypeError('WritableStream is locked');
    this._locked = true; const s = this;
    return {
      get ready() { return s._st === 'errored' ? Promise.reject(s._err) : Promise.resolve(); },
      get closed() { return s._cP; },
      write(c) {
        if (s._st === 'errored') return Promise.reject(s._err);
        if (s._st === 'closed') return Promise.reject(new TypeError('WritableStream is closed'));
        try {
          const r = s._sink.write ? s._sink.write(c, { error: e => s._fail(e) }) : undefined;
          return Promise.resolve(r).catch(e => { s._fail(e); throw e; });
        } catch (e) { s._fail(e); return Promise.reject(e); }
      },
      close() {
        if (s._st === 'errored') return Promise.reject(s._err);
        if (s._st === 'closed') return Promise.resolve();
        try {
          const r = s._sink.close ? s._sink.close() : undefined;
          return Promise.resolve(r).then(() => { s._st = 'closed'; s._cOk(undefined); }, e => { s._fail(e); throw e; });
        } catch (e) { s._fail(e); return Promise.reject(e); }
      },
      abort(r) {
        if (s._st === 'closed') return Promise.resolve();
        try {
          const p = s._sink.abort ? s._sink.abort(r) : undefined;
          return Promise.resolve(p).then(() => { s._fail(r); }, e => { s._fail(e); throw e; });
        } catch (e) { s._fail(e); return Promise.reject(e); }
      },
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
    const readable = new ReadableStream({ start(c) { ctrl = c; } });
    const writable = new WritableStream({
      write(chunk) {
        try {
          if (tr && tr.transform) {
            const r = tr.transform(chunk, ctrl);
            return Promise.resolve(r).catch(e => { ctrl.error(e); throw e; });
          }
          ctrl.enqueue(chunk);
        } catch (e) { ctrl.error(e); throw e; }
      },
      close() {
        try {
          const r = tr && tr.flush ? tr.flush(ctrl) : undefined;
          return Promise.resolve(r).then(() => ctrl.close(), e => { ctrl.error(e); throw e; });
        } catch (e) { ctrl.error(e); throw e; }
      },
      abort(e) { ctrl.error(e); }
    });
    def(this, { _readable: readable, _writable: writable });
    if (tr && tr.start) {
      try {
        const sr = tr.start(ctrl);
        if (sr && typeof sr.then === 'function') sr.catch(e => ctrl.error(e));
      } catch (e) { ctrl.error(e); }
    }
  }
  get readable() { return this._readable; }
  get writable() { return this._writable; }
  get [Symbol.toStringTag]() { return 'TransformStream'; }
}

// ---- Lazy CDP Input Dispatch (loaded only when CDP Input.* is invoked) ----
let _hoverEl = null, _downEl = null, _dragSrc = null, _dragDownX = 0, _dragDownY = 0;
let _dragging = false, _dragOverEl = null, _dragDT = null, _dragAccepted = false, _dragOverFired = false;
let _lastMouseX = 0, _lastMouseY = 0, _hasLastMouse = false;

const trust = ev => { Object.defineProperty(ev, 'isTrusted', { value: true, enumerable: true, configurable: false }); return ev; };
const _aliveEl = el => { try { return el && el.isConnected ? el : null; } catch { return null; } };
const _elChain = el => {
  const out = [];
  for (let c = _aliveEl(el); c; ) {
    out.push(c);
    try { c = c.parentElement || (c.parentNode && c.parentNode.host) || null; } catch { c = null; }
  }
  return out;
};
const _commonAnc = (a, b) => {
  if (!a || !b) return b || a || null;
  if (a === b) return a;
  const sa = new Set(_elChain(a));
  for (let c = b; c; c = c.parentElement || (c.parentNode && c.parentNode.host) || null) if (sa.has(c)) return c;
  return null;
};
const _defaultDropEffect = ea => {
  if (ea === 'none') return 'none';
  if (ea === 'move' || ea === 'copyMove' || ea === 'linkMove') return 'move';
  if (ea === 'link') return 'link';
  return 'copy';
};
const _dropEffectAllowed = (ea, de) => {
  if (de === 'none') return false;
  if (!ea || ea === 'all' || ea === 'uninitialized') return true;
  if (ea === 'none') return false;
  if (ea === de) return true;
  if (ea === 'copyMove') return de === 'copy' || de === 'move';
  if (ea === 'copyLink') return de === 'copy' || de === 'link';
  if (ea === 'linkMove') return de === 'link' || de === 'move';
  return false;
};
const _opsMaskFromEffect = ea => {
  if (ea === 'none') return 0;
  if (ea === 'copy') return 1;
  if (ea === 'link') return 2;
  if (ea === 'move') return 16;
  if (ea === 'copyLink') return 3;
  if (ea === 'copyMove') return 17;
  if (ea === 'linkMove') return 18;
  return 0xFFFF;
};
const _effectFromOpsMask = m => {
  if (m === 0) return 'none';
  if (m === 1) return 'copy';
  if (m === 2) return 'link';
  if (m === 16) return 'move';
  if (m === 3) return 'copyLink';
  if (m === 17) return 'copyMove';
  if (m === 18) return 'linkMove';
  return 'all';
};
const _updateHover = (target, o) => {
  const prev = _aliveEl(_hoverEl);
  if (target === prev) { _hoverEl = target; return; }
  const ca = prev && target ? _commonAnc(prev, target) : null;
  $.actOp(9, 0, target && target[ID] !== undefined ? target[ID] : -1);
  if (prev) {
    const outO = { ...o, bubbles: true, cancelable: true, relatedTarget: target || null };
    fire(prev, trust(new W.PointerEvent('pointerout', outO)));
    fire(prev, trust(new W.MouseEvent('mouseout', outO)));
    for (let c = prev; c && c !== ca; ) {
      const lvO = { ...o, bubbles: false, cancelable: false, relatedTarget: target || null };
      fire(c, trust(new W.PointerEvent('pointerleave', lvO)));
      fire(c, trust(new W.MouseEvent('mouseleave', lvO)));
      try { c = c.parentElement || (c.parentNode && c.parentNode.host) || null; } catch { c = null; }
    }
  }
  _hoverEl = target;
  if (target) {
    const ovO = { ...o, bubbles: true, cancelable: true, relatedTarget: prev || null };
    fire(target, trust(new W.PointerEvent('pointerover', ovO)));
    fire(target, trust(new W.MouseEvent('mouseover', ovO)));
    const enterChain = [];
    for (let c = target; c && c !== ca; ) {
      enterChain.push(c);
      try { c = c.parentElement || (c.parentNode && c.parentNode.host) || null; } catch { c = null; }
    }
    for (let i = enterChain.length - 1; i >= 0; i--) {
      const enO = { ...o, bubbles: false, cancelable: false, relatedTarget: prev || null };
      fire(enterChain[i], trust(new W.PointerEvent('pointerenter', enO)));
      fire(enterChain[i], trust(new W.MouseEvent('mouseenter', enO)));
    }
  }
};
const _findDraggable = el => {
  for (let c = el; c; c = c.parentElement) {
    const da = c.getAttribute && c.getAttribute('draggable');
    if (da === 'true') return c;
    if (da === 'false') return null;
    if ((c.localName === 'a' && c.hasAttribute('href')) || c.localName === 'img') return c;
  }
  return null;
};
const _dtToCdpJson = dt => {
  const items = [];
  if (dt && dt._items && dt._items._l) {
    for (const it of dt._items._l) {
      if (it.kind === 'string') items.push({ mimeType: it.type, data: String(it._v) });
    }
  }
  return JSON.stringify({ items, dragOperationsMask: _opsMaskFromEffect(dt && dt.effectAllowed) });
};
const _dtFromCdpJson = jsonStr => {
  const dt = new DataTransfer();
  dt.effectAllowed = 'all';
  if (jsonStr) {
    try {
      const obj = JSON.parse(jsonStr);
      if (obj && typeof obj.dragOperationsMask === 'number') dt.effectAllowed = _effectFromOpsMask(obj.dragOperationsMask);
      if (obj && Array.isArray(obj.items)) {
        for (const it of obj.items) {
          if (it && typeof it.mimeType === 'string') dt.setData(it.mimeType, String(it.data ?? ''));
        }
      }
    } catch {}
  }
  return dt;
};
const _scrollWheelAt = (e, dx, dy) => {
  if (!dx && !dy) return;
  for (let cur = e; cur && cur !== document.documentElement; cur = cur.parentElement) {
    if (cur[ID] === undefined) continue;
    const cx = $.actOp(10, 0, cur[ID], 0), cy = $.actOp(10, 0, cur[ID], 1);
    if ($.actOp(10, 1, cur[ID], cx + dx, cy + dy)) {
      fire(cur, new Event('scroll'));
      return;
    }
  }
  if ($.actOp(5, 1, dx, dy)) {
    fire(document, new Event('scroll'));
    fire(W, new Event('scroll'));
  }
};
const cdpMouse = (id, kind, rx, ry, btn, btns, clicks, mods, dx = 0, dy = 0) => {
  const x = Math.floor(rx), y = Math.floor(ry);
  let e = id >= 0 ? wrap(id) : (document.body || document.documentElement);
  if (e && e.nodeType === 9) e = e.body || e.documentElement || e;
  if (!e) return;
  const di = e[ID] !== undefined ? (e[ID] >>> 22) : 0;
  const viewW = di > 0 ? subWin(di) : W;
  const sx = $.actOp(1, 0, di), sy = $.actOp(1, 1, di);
  const r = e[ID] !== undefined ? $.layoutRect(e[ID]) : null;
  const ox = r ? Math.round(x - r[0] - (e.clientLeft || 0)) : x;
  const oy = r ? Math.round(y - r[1] - (e.clientTop || 0)) : y;
  const mvX = (kind === 'mouseMoved' && _hasLastMouse) ? (x - _lastMouseX) : 0;
  const mvY = (kind === 'mouseMoved' && _hasLastMouse) ? (y - _lastMouseY) : 0;
  if (kind === 'mouseMoved') { _lastMouseX = x; _lastMouseY = y; _hasLastMouse = true; }
  const pressure = btns ? 0.5 : 0;
  const o = { bubbles: true, cancelable: true, composed: true, view: viewW, clientX: x, clientY: y, pageX: x + sx, pageY: y + sy, screenX: x, screenY: y, offsetX: ox, offsetY: oy, movementX: mvX, movementY: mvY, button: btn, buttons: btns, detail: clicks, pressure, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  if (kind === 'mousePressed') {
    $.actOp(13, 1);
    _updateHover(e, o);
    if (e[ID] !== undefined) $.actOp(9, 2, e[ID]);
    _downEl = e;
    _dragDownX = x; _dragDownY = y; _dragging = false; _dragAccepted = false; _dragOverFired = false;
    _dragSrc = btn === 0 ? _findDraggable(e) : null;
    const _doc = e.ownerDocument || document;
    const prevAe = (_getFocused && _getFocused()) || _doc.activeElement;
    fire(e, trust(new W.PointerEvent('pointerdown', { ...o, detail: 0 })));
    const mdOk = fire(e, trust(new W.MouseEvent('mousedown', o)));
    if (mdOk && ((_getFocused && _getFocused()) || _doc.activeElement) === prevAe) {
      const f = e.closest ? e.closest('a[href],button,input,select,textarea,[tabindex],[contenteditable]') : null;
      if (f && !f.disabled) focusTo(f); else if (e.isContentEditable) focusTo(e); else focusTo(null);
      if (btn === 0 && clicks >= 3 && (e.localName === 'textarea' || e.localName === 'input') && typeof e.select === 'function') {
        e.select();
      }
    }
    if (btn === 2) fire(e, trust(new W.MouseEvent('contextmenu', o)));
  } else if (kind === 'mouseReleased') {
    $.actOp(13, 1);
    $.actOp(9, 2, -1);
    _updateHover(e, o);
    const wasDragging = _dragging;
    const prevDown = _aliveEl(_downEl);
    if (wasDragging) {
      const dt = _dragDT || new DataTransfer();
      const overAlive = _aliveEl(_dragOverEl);
      const srcAlive = _aliveEl(_dragSrc);
      if (_dragAccepted && overAlive) fire(overAlive, trust(new DragEvent('drop', { ...o, dataTransfer: dt })));
      else if (overAlive) fire(overAlive, trust(new DragEvent('dragleave', { ...o, dataTransfer: dt })));
      if (srcAlive) fire(srcAlive, trust(new DragEvent('dragend', { ...o, dataTransfer: dt })));
      _dragging = false; _dragSrc = null; _dragOverEl = null; _dragDT = null; _dragAccepted = false; _dragOverFired = false;
    } else {
      fire(e, trust(new W.PointerEvent('pointerup', { ...o, detail: 0, pressure: 0 })));
      fire(e, trust(new W.MouseEvent('mouseup', o)));
      const clickTarget = prevDown && _aliveEl(e) ? (_commonAnc(prevDown, e) || e) : e;
      if (btn === 0) {
        activate(clickTarget, trust(new W.PointerEvent('click', { ...o, pressure: 0 })));
        if (clicks >= 2) fire(clickTarget, trust(new W.MouseEvent('dblclick', o)));
      } else if (btn === 1 || btn === 2) {
        fire(clickTarget, trust(new W.PointerEvent('auxclick', { ...o, pressure: 0 })));
      }
    }
    _downEl = null;
    if (!wasDragging) _dragSrc = null;
  } else if (kind === 'mouseMoved') {
    _updateHover(e, o);
    fire(e, trust(new W.PointerEvent('pointermove', { ...o, detail: 0 })));
    fire(e, trust(new W.MouseEvent('mousemove', o)));
    if ((btns & 1) && !_dragging && !_dragSrc && _downEl && (_downEl.localName === 'textarea' || _downEl.localName === 'input') && (Math.abs(x - _dragDownX) >= 4 || Math.abs(y - _dragDownY) >= 4)) {
      const te = _downEl, tv = String(te.value || ''), tr = te[ID] !== undefined ? $.layoutRect(te[ID]) : null;
      if (tv.length > 0 && tr) {
        const lh = 16, cw = 8;
        const posAt = (px, py) => {
          const rx = Math.max(0, px - tr[0] - 2), ry = Math.max(0, py - tr[1] - 2);
          if (te.localName === 'input') return Math.min(tv.length, Math.round(rx / cw));
          const cols = Math.max(1, Math.floor((tr[2] - 4) / cw));
          const row = Math.floor(ry / lh), col = Math.floor(rx / cw);
          if (py >= tr[1] + tr[3] - 4 || row * cols + col >= tv.length) return tv.length;
          return Math.max(0, Math.min(tv.length, row * cols + col));
        };
        const a = posAt(_dragDownX, _dragDownY), b = posAt(x, y);
        te.setSelectionRange(Math.min(a, b), Math.max(a, b));
      }
    }
    if (_dragSrc && !_dragging && (btns & 1) && (Math.abs(x - _dragDownX) >= 1 || Math.abs(y - _dragDownY) >= 1)) {
      const dt = new DataTransfer();
      if (_dragSrc.localName === 'a' && _dragSrc.hasAttribute('href')) {
        dt.setData('text/uri-list', _dragSrc.href);
        dt.setData('text/plain', _dragSrc.href);
      } else if (_dragSrc.localName === 'img' && _dragSrc.hasAttribute('src')) {
        dt.setData('text/uri-list', _dragSrc.src);
      }
      _dragging = true;
      _dragDT = dt;
      _dragOverEl = null;
      _dragAccepted = false;
      _dragOverFired = false;
      const dsO = { ...o, clientX: _dragDownX, clientY: _dragDownY, pageX: _dragDownX + sx, pageY: _dragDownY + sy, screenX: _dragDownX, screenY: _dragDownY, dataTransfer: dt };
      const dsOk = fire(_dragSrc, trust(new DragEvent('dragstart', dsO)));
      if (!dsOk) {
        _dragging = false; _dragSrc = null; _dragDT = null;
      } else if ($.actOp(12, 0)) {
        $.actOp(12, 1, _dtToCdpJson(dt));
      } else {
        _dragOverEl = e;
        dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
        if (!fire(e, trust(new DragEvent('dragenter', { ...o, dataTransfer: dt })))) _dragAccepted = true;
      }
    } else if (_dragging && !$.actOp(12, 0)) {
      const dt = _dragDT || new DataTransfer();
      if (_dragSrc) fire(_dragSrc, trust(new DragEvent('drag', { ...o, dataTransfer: dt })));
      if (e !== _dragOverEl) {
        const prevOver = _dragOverEl;
        _dragOverEl = e;
        dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
        _dragAccepted = !fire(e, trust(new DragEvent('dragenter', { ...o, relatedTarget: prevOver, dataTransfer: dt }))) && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect);
        if (prevOver) fire(prevOver, trust(new DragEvent('dragleave', { ...o, relatedTarget: e, dataTransfer: dt })));
      }
      dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
      _dragOverFired = true;
      const ovNotCanceled = fire(e, trust(new DragEvent('dragover', { ...o, dataTransfer: dt })));
      _dragAccepted = !ovNotCanceled && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect);
    }
  } else if (kind === 'mouseWheel') {
    _updateHover(e, o);
    const we = trust(new W.WheelEvent('wheel', { ...o, deltaX: dx || 0, deltaY: dy || 0, deltaZ: 0, deltaMode: 0 }));
    if (fire(e, we)) _scrollWheelAt(e, dx || 0, dy || 0);
  }
};
class Touch {
  constructor(o = {}) {
    this.identifier = Number(o.identifier || 0);
    this.target = o.target || null;
    this.clientX = Number(o.clientX || 0); this.clientY = Number(o.clientY || 0);
    this.pageX = Number(o.pageX ?? this.clientX); this.pageY = Number(o.pageY ?? this.clientY);
    this.screenX = Number(o.screenX ?? this.clientX); this.screenY = Number(o.screenY ?? this.clientY);
    this.radiusX = Number(o.radiusX ?? 1); this.radiusY = Number(o.radiusY ?? 1);
    this.rotationAngle = Number(o.rotationAngle ?? 0);
    this.force = Number(o.force ?? 1);
  }
}
class TouchList extends Array {
  static get [Symbol.species]() { return Array; }
  item(i) { return this[i] || null; }
}
const _mkTouchList = arr => Object.setPrototypeOf(arr.slice(), TouchList.prototype);
const TouchEvent = sub('TouchEvent', W.UIEvent, { touches: _mkTouchList([]), targetTouches: _mkTouchList([]), changedTouches: _mkTouchList([]), altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
let _activeTouches = [], _touchStartCanceled = false, _touchPtrDownCanceled = false, _touchDownEl = null;
const cdpTouch = (id, kind, ptsJson, mods) => {
  let rawPts = [];
  try { rawPts = JSON.parse(ptsJson || '[]'); } catch {}
  let e = id >= 0 ? wrap(id) : (document.body || document.documentElement);
  if (e && e.nodeType === 9) e = e.body || e.documentElement || e;
  if (!e) return;
  const di = e[ID] !== undefined ? (e[ID] >>> 22) : 0;
  const viewW = di > 0 ? subWin(di) : W;
  const sx = $.actOp(1, 0, di), sy = $.actOp(1, 1, di);
  const modFlags = { altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  const mkTouch = (pt, tgt) => new Touch({
    identifier: pt.id ?? 0, target: tgt,
    clientX: pt.x ?? 0, clientY: pt.y ?? 0,
    pageX: (pt.x ?? 0) + sx, pageY: (pt.y ?? 0) + sy,
    screenX: pt.x ?? 0, screenY: pt.y ?? 0,
    radiusX: pt.radiusX ?? 1, radiusY: pt.radiusY ?? 1,
    rotationAngle: pt.rotationAngle ?? 0, force: pt.force ?? 1,
  });
  const p0 = rawPts[0] || (_activeTouches[0] ? { x: _activeTouches[0].clientX, y: _activeTouches[0].clientY, id: _activeTouches[0].identifier } : { x: 0, y: 0, id: 0 });
  const x = Math.floor(p0.x || 0), y = Math.floor(p0.y || 0);
  const po = { bubbles: true, cancelable: true, composed: true, view: viewW, clientX: x, clientY: y, pageX: x + sx, pageY: y + sy, screenX: x, screenY: y, pointerId: (p0.id ?? 0) + 2, pointerType: 'touch', isPrimary: true, width: (p0.radiusX ?? 1) * 2, height: (p0.radiusY ?? 1) * 2, button: 0, buttons: kind === 'touchEnd' || kind === 'touchCancel' ? 0 : 1, pressure: kind === 'touchEnd' || kind === 'touchCancel' ? 0 : (p0.force ?? 1), ...modFlags };
  const mo = { bubbles: true, cancelable: true, composed: true, view: viewW, clientX: x, clientY: y, pageX: x + sx, pageY: y + sy, screenX: x, screenY: y, button: 0, buttons: 0, detail: 1, ...modFlags };
  if (kind === 'touchStart') {
    $.actOp(13, 1);
    const touches = rawPts.map(pt => mkTouch(pt, e));
    _activeTouches = touches;
    _touchDownEl = e;
    fire(e, trust(new W.PointerEvent('pointerover', po)));
    fire(e, trust(new W.PointerEvent('pointerenter', { ...po, bubbles: false, cancelable: false })));
    _touchPtrDownCanceled = !fire(e, trust(new W.PointerEvent('pointerdown', po)));
    const te = trust(new TouchEvent('touchstart', { bubbles: true, cancelable: true, composed: true, view: viewW, touches: _mkTouchList(touches), targetTouches: _mkTouchList(touches), changedTouches: _mkTouchList(touches), ...modFlags }));
    _touchStartCanceled = !fire(e, te);
  } else if (kind === 'touchMove') {
    const tgt = _aliveEl(_touchDownEl) || e;
    const touches = rawPts.map(pt => mkTouch(pt, tgt));
    _activeTouches = touches;
    fire(tgt, trust(new W.PointerEvent('pointermove', po)));
    const te = trust(new TouchEvent('touchmove', { bubbles: true, cancelable: true, composed: true, view: viewW, touches: _mkTouchList(touches), targetTouches: _mkTouchList(touches), changedTouches: _mkTouchList(touches), ...modFlags }));
    fire(tgt, te);
  } else if (kind === 'touchEnd' || kind === 'touchCancel') {
    $.actOp(13, 1);
    const tgt = _aliveEl(_touchDownEl) || e;
    const rem = rawPts.map(pt => mkTouch(pt, tgt));
    const changed = _activeTouches.length ? _activeTouches : [mkTouch(p0, tgt)];
    _activeTouches = rem;
    const evKind = kind === 'touchCancel' ? 'touchcancel' : 'touchend';
    fire(tgt, trust(new W.PointerEvent(kind === 'touchCancel' ? 'pointercancel' : 'pointerup', po)));
    fire(tgt, trust(new W.PointerEvent('pointerout', po)));
    fire(tgt, trust(new W.PointerEvent('pointerleave', { ...po, bubbles: false, cancelable: false })));
    const te = trust(new TouchEvent(evKind, { bubbles: true, cancelable: kind !== 'touchCancel', composed: true, view: viewW, touches: _mkTouchList(rem), targetTouches: _mkTouchList(rem), changedTouches: _mkTouchList(changed), ...modFlags }));
    const endCanceled = !fire(tgt, te);
    if (kind === 'touchEnd' && !_touchStartCanceled && !endCanceled) {
      fire(tgt, trust(new W.MouseEvent('mouseover', mo)));
      fire(tgt, trust(new W.MouseEvent('mouseenter', { ...mo, bubbles: false, cancelable: false })));
      fire(tgt, trust(new W.MouseEvent('mousemove', mo)));
      if (!_touchPtrDownCanceled) {
        const mdOk = fire(tgt, trust(new W.MouseEvent('mousedown', { ...mo, buttons: 1 })));
        if (mdOk) {
          const f = tgt.closest ? tgt.closest('a[href],button,input,select,textarea,[tabindex],[contenteditable]') : null;
          if (f && !f.disabled) focusTo(f); else if (tgt.isContentEditable) focusTo(tgt); else focusTo(null);
        }
        fire(tgt, trust(new W.MouseEvent('mouseup', mo)));
      }
      activate(tgt, trust(new W.PointerEvent('click', { ...mo, pointerType: 'touch', pointerId: (p0.id ?? 0) + 2, pressure: 0 })));
    }
    if (rem.length === 0) { _touchDownEl = null; _touchStartCanceled = false; _touchPtrDownCanceled = false; }
  }
};
const cdpDrag = (id, kind, rx, ry, mods, dataJson) => {
  const x = Math.floor(rx), y = Math.floor(ry);
  let e = id >= 0 ? wrap(id) : (document.body || document.documentElement);
  if (e && e.nodeType === 9) e = e.body || e.documentElement || e;
  const di = e && e[ID] !== undefined ? (e[ID] >>> 22) : 0;
  const viewW = di > 0 ? subWin(di) : W;
  const sx = di === 0 ? $.actOp(1, 0) : 0, sy = di === 0 ? $.actOp(1, 1) : 0;
  const o = { bubbles: true, cancelable: true, composed: true, view: viewW, clientX: x, clientY: y, pageX: x + sx, pageY: y + sy, screenX: x, screenY: y, button: 0, buttons: 1, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  const dt = _dragDT || _dtFromCdpJson(dataJson);
  if (!_dragDT && dataJson) _dragDT = dt;
  if (kind === 'dragLeave') {
    if (_dragOverEl) {
      fire(_dragOverEl, trust(new DragEvent('dragleave', { ...o, dataTransfer: dt })));
      _dragOverEl = null;
    }
    _dragAccepted = false;
    _dragOverFired = false;
    return;
  }
  if (kind === 'dragEndOnly') {
    if (_dragSrc) fire(_dragSrc, trust(new DragEvent('dragend', { ...o, dataTransfer: dt })));
    _dragging = false; _dragSrc = null; _dragOverEl = null; _dragDT = null; _dragAccepted = false; _dragOverFired = false; _downEl = null;
    $.actOp(9, 2, -1);
    return;
  }
  if (kind === 'dragEnter') {
    _dragging = true;
    const prevOver = _dragOverEl;
    _dragOverEl = e;
    _dragAccepted = false;
    _dragOverFired = false;
    if (e) {
      dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
      if (!fire(e, trust(new DragEvent('dragenter', { ...o, relatedTarget: prevOver, dataTransfer: dt }))) && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect)) {
        _dragAccepted = true;
      }
    }
    if (prevOver && prevOver !== e) fire(prevOver, trust(new DragEvent('dragleave', { ...o, relatedTarget: e, dataTransfer: dt })));
  } else if (kind === 'dragOver') {
    if (_dragSrc) fire(_dragSrc, trust(new DragEvent('drag', { ...o, dataTransfer: dt })));
    if (e !== _dragOverEl) {
      const prevOver = _dragOverEl;
      _dragOverEl = e;
      _dragAccepted = false;
      if (e) {
        dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
        if (!fire(e, trust(new DragEvent('dragenter', { ...o, relatedTarget: prevOver, dataTransfer: dt }))) && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect)) _dragAccepted = true;
      }
      if (prevOver) fire(prevOver, trust(new DragEvent('dragleave', { ...o, relatedTarget: e, dataTransfer: dt })));
    }
    if (e) {
      dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
      _dragOverFired = true;
      const ovNotCanceled = fire(e, trust(new DragEvent('dragover', { ...o, dataTransfer: dt })));
      _dragAccepted = !ovNotCanceled && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect);
    }
  } else if (kind === 'drop') {
    if (e && !_dragOverFired) {
      dt.dropEffect = _defaultDropEffect(dt.effectAllowed);
      _dragOverFired = true;
      const ovNotCanceled = fire(e, trust(new DragEvent('dragover', { ...o, dataTransfer: dt })));
      _dragAccepted = !ovNotCanceled && _dropEffectAllowed(dt.effectAllowed, dt.dropEffect);
    }
    if (e && _dragAccepted) {
      fire(e, trust(new DragEvent('drop', { ...o, dataTransfer: dt })));
    } else if (_dragOverEl) {
      fire(_dragOverEl, trust(new DragEvent('dragleave', { ...o, dataTransfer: dt })));
    }
    if (_dragSrc) fire(_dragSrc, trust(new DragEvent('dragend', { ...o, dataTransfer: dt })));
    _dragging = false; _dragSrc = null; _dragOverEl = null; _dragDT = null; _dragAccepted = false; _dragOverFired = false; _downEl = null;
    $.actOp(9, 2, -1);
  } else if (kind === 'dragCancel') {
    if (_dragSrc) fire(_dragSrc, trust(new DragEvent('dragend', { ...o, dataTransfer: dt })));
    _dragging = false; _dragSrc = null; _dragOverEl = null; _dragDT = null; _dragAccepted = false; _dragOverFired = false; _downEl = null;
    $.actOp(9, 2, -1);
  }
};
const cdpSetFiles = (id, flat) => {
  const el = wrap(id);
  if (!el) return;
  const hadFiles = !!(el._fl && el._fl.length > 0);
  const files = [];
  if (Array.isArray(flat)) {
    const stride = (flat.length % 5 === 0 && (flat.length === 0 || typeof flat[4] === 'string')) ? 5 : 4;
    for (let i = 0; i + 3 < flat.length; i += stride) {
      const name = String(flat[i] || '');
      const mime = String(flat[i + 1] || '');
      const mtime = Number(flat[i + 2] || Date.now());
      const ab = flat[i + 3];
      const rel = stride === 5 ? String(flat[i + 4] || '') : '';
      const f = new W.File(ab ? [ab] : [], name, { type: mime, lastModified: mtime });
      if (rel) Object.defineProperty(f, 'webkitRelativePath', { value: rel, writable: false, enumerable: true, configurable: true });
      files.push(f);
    }
  }
  def(el, { _fl: makeFileList(files) });
  if (files.length > 0 || hadFiles) {
    fire(el, trust(new Event('input', { bubbles: true, composed: true })));
    fire(el, trust(new Event('change', { bubbles: true })));
  }
};
const cdpEmitScroll = ids => {
  if (!Array.isArray(ids)) return;
  for (const sid of ids) {
    if (sid === -1) {
      fire(document, new Event('scroll'));
      fire(W, new Event('scroll'));
    } else {
      const el = wrap(sid);
      if (el) fire(el, new Event('scroll'));
    }
  }
  _ioCheck();
};
const _isTabbable = el => {
  if (!el || el.nodeType !== 1 || el.disabled || el.hidden || !$.visible(el[ID])) return false;
  const rawTi = el.getAttribute('tabindex');
  if (rawTi !== null) { const n = parseInt(rawTi, 10); return !isNaN(n) && n >= 0; }
  const ln = el.localName;
  if (ln === 'input' && el.type === 'hidden') return false;
  if ((ln === 'a' || ln === 'area') && !el.hasAttribute('href')) return false;
  return /^(a|area|button|input|select|textarea|iframe|frame|summary)$/.test(ln) || el.isContentEditable;
};
const _tabOrderDoc = doc => {
  const all = [...doc.querySelectorAll('a[href],area[href],button,input,select,textarea,iframe,frame,summary,[tabindex],[contenteditable]')].filter(_isTabbable);
  const pos = [], zero = [];
  for (let i = 0; i < all.length; i++) {
    const ti = parseInt(all[i].getAttribute('tabindex'), 10);
    if (!isNaN(ti) && ti > 0) pos.push([ti, i, all[i]]);
    else zero.push(all[i]);
  }
  pos.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const flat = [];
  for (const el of [...pos.map(x => x[2]), ...zero]) {
    if (el.localName === 'iframe' || el.localName === 'frame') {
      let inner = null;
      try { const cd = el.contentDocument; if (cd) inner = _tabOrderDoc(cd); } catch {}
      if (inner && inner.length > 0) { for (const k of inner) flat.push(k); continue; }
    }
    flat.push(el);
  }
  return flat;
};
const _tabOrder = () => _tabOrderDoc(document);
const _setInputVal = (e, nextVal, caret) => {
  const P = e.localName === 'textarea' ? W.HTMLTextAreaElement : W.HTMLInputElement;
  Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, nextVal);
  if (caret !== undefined) def(e, { _ss: caret, _se: caret });
};
const _wordBack = (v, pos) => {
  let i = Math.max(0, Math.min(v.length, pos));
  while (i > 0 && /\s/.test(v[i - 1])) i--;
  if (i > 0 && /\w/.test(v[i - 1])) { while (i > 0 && /\w/.test(v[i - 1])) i--; }
  else if (i > 0) { while (i > 0 && !/\s|\w/.test(v[i - 1])) i--; }
  return i;
};
const _wordFwd = (v, pos) => {
  let i = Math.max(0, Math.min(v.length, pos));
  if (i < v.length && /\w/.test(v[i])) { while (i < v.length && /\w/.test(v[i])) i++; }
  else if (i < v.length && !/\s/.test(v[i])) { while (i < v.length && !/\s|\w/.test(v[i])) i++; }
  while (i < v.length && /\s/.test(v[i])) i++;
  return i;
};
const _ceGet = e => {
  const v = e.textContent || '';
  let a = e._ceA, f = e._ceF;
  if (a === undefined || f === undefined) { a = 0; f = 0; def(e, { _ceA: 0, _ceF: 0 }); }
  a = Math.max(0, Math.min(v.length, a));
  f = Math.max(0, Math.min(v.length, f));
  return [v, Math.min(a, f), Math.max(a, f), a, f];
};
const _ceSyncSel = (e, a, f) => {
  def(e, { _ceA: a, _ceF: f });
  const lo = Math.min(a, f), hi = Math.max(a, f);
  const sel = getSelection();
  let t = null;
  const walk = n => { for (const c of n.childNodes) { if (c.nodeType === 3) { t = c; return; } walk(c); if (t) return; } };
  walk(e);
  const r = new Range();
  if (t && e.childNodes.length === 1 && e.firstChild === t) {
    r.setStart(t, Math.min(lo, t.data.length));
    r.setEnd(t, Math.min(hi, t.data.length));
  } else if (lo === 0 && hi === (e.textContent || '').length && hi > 0) {
    r.selectNodeContents(e);
  } else if (t) {
    r.setStart(t, Math.min(lo, t.data.length));
    r.setEnd(t, Math.min(hi, t.data.length));
  } else {
    r.setStart(e, 0);
    r.setEnd(e, 0);
  }
  sel.removeAllRanges();
  sel.addRange(r);
};
const _ceSet = (e, nextVal, caret, pushUndo, burst) => {
  const prevVal = e.textContent || '';
  const prevA = e._ceA ?? 0, prevF = e._ceF ?? 0;
  if (pushUndo) {
    if (!e._ceUndo) def(e, { _ceUndo: [], _ceRedo: [], _ceLastOp: '' });
    if (!(burst && e._ceLastOp === 'insert' && e._ceUndo.length > 0)) {
      e._ceUndo.push({ v: prevVal, a: prevA, f: prevF });
      if (e._ceUndo.length > 64) e._ceUndo.shift();
    }
    e._ceRedo.length = 0;
    e._ceLastOp = burst ? 'insert' : 'other';
  }
  e.textContent = nextVal;
  _ceSyncSel(e, caret, caret);
};
const _applyEditCmd = (e, cmd) => {
  const isField = e && (e.localName === 'input' || e.localName === 'textarea');
  const isCE = e && !isField && e.isContentEditable;
  const lc = String(cmd || '').toLowerCase();
  if (lc === 'selectall') {
    if (isField) { e.select(); return true; }
    if (isCE) { const len = (e.textContent || '').length; _ceSyncSel(e, 0, len); return true; }
    const target = document.body || document.documentElement;
    if (target) { getSelection().selectAllChildren(target); return true; }
    return false;
  }
  if (lc === 'copy' || lc === 'cut') {
    let txt = '';
    if (isField) {
      const v = e.value, ss = Math.max(0, Math.min(v.length, e.selectionStart)), se = Math.max(ss, Math.min(v.length, e.selectionEnd));
      txt = v.slice(ss, se);
    } else if (isCE) {
      const [v, ss, se] = _ceGet(e);
      txt = v.slice(ss, se);
    } else {
      txt = getSelection().toString();
    }
    const ev = trust(new ClipboardEvent(lc, { bubbles: true, cancelable: true, composed: true }));
    if (!fire(e || document.body || document, ev)) return true;
    $.actOp(17, 4, txt);
    if (lc === 'cut' && e && !e.disabled && !e.readOnly) {
      if (isField) {
        const v = e.value, ss = Math.max(0, Math.min(v.length, e.selectionStart)), se = Math.max(ss, Math.min(v.length, e.selectionEnd));
        if (se > ss) { _setInputVal(e, v.slice(0, ss) + v.slice(se), ss); fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'deleteByCut', composed: true }))); }
      } else if (isCE) {
        const [v, ss, se] = _ceGet(e);
        if (se > ss) { _ceSet(e, v.slice(0, ss) + v.slice(se), ss, true, false); fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'deleteByCut', composed: true }))); }
      }
    }
    return true;
  }
  if (lc === 'paste') {
    if (!e || e.disabled || e.readOnly) return false;
    const clip = $.actOp(17, 5) || '';
    const ev = trust(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true }));
    if (!fire(e, ev)) return true;
    if (isField) {
      const v = e.value, ss = Math.max(0, Math.min(v.length, e.selectionStart)), se = Math.max(ss, Math.min(v.length, e.selectionEnd));
      _setInputVal(e, v.slice(0, ss) + clip + v.slice(se), ss + clip.length);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: clip, inputType: 'insertFromPaste', composed: true })));
      return true;
    }
    if (isCE) {
      const [v, ss, se] = _ceGet(e);
      _ceSet(e, v.slice(0, ss) + clip + v.slice(se), ss + clip.length, true, false);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: clip, inputType: 'insertFromPaste', composed: true })));
      return true;
    }
    return false;
  }
  if (lc === 'undo') {
    if (isCE && e._ceUndo && e._ceUndo.length) {
      const prev = e._ceUndo.pop();
      e._ceRedo.push({ v: e.textContent || '', a: e._ceA ?? 0, f: e._ceF ?? 0 });
      e._ceLastOp = 'undo';
      e.textContent = prev.v;
      _ceSyncSel(e, prev.a, prev.f);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'historyUndo', composed: true })));
      return true;
    }
    return false;
  }
  if (lc === 'redo') {
    if (isCE && e._ceRedo && e._ceRedo.length) {
      const nxt = e._ceRedo.pop();
      e._ceUndo.push({ v: e.textContent || '', a: e._ceA ?? 0, f: e._ceF ?? 0 });
      e._ceLastOp = 'redo';
      e.textContent = nxt.v;
      _ceSyncSel(e, nxt.a, nxt.f);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'historyRedo', composed: true })));
      return true;
    }
    return false;
  }
  if (lc === 'movewordbackwardandmodifyselection' || lc === 'movewordbackward') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const v = e.value, ss = e.selectionStart, se = e.selectionEnd;
      const anchor = e._selDir === 'backward' ? se : ss;
      const focus = e._selDir === 'backward' ? ss : se;
      const nxt = _wordBack(v, mod ? focus : (ss !== se ? ss : focus));
      if (mod) def(e, { _ss: Math.min(anchor, nxt), _se: Math.max(anchor, nxt), _selDir: nxt < anchor ? 'backward' : 'forward' });
      else def(e, { _ss: nxt, _se: nxt, _selDir: 'none' });
      return true;
    }
    if (isCE) {
      const [v, ss, se, a, f] = _ceGet(e);
      const nxt = _wordBack(v, mod ? f : (ss !== se ? ss : f));
      _ceSyncSel(e, mod ? a : nxt, nxt);
      return true;
    }
  }
  if (lc === 'movewordforwardandmodifyselection' || lc === 'movewordforward') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const v = e.value, ss = e.selectionStart, se = e.selectionEnd;
      const anchor = e._selDir === 'backward' ? se : ss;
      const focus = e._selDir === 'backward' ? ss : se;
      const nxt = _wordFwd(v, mod ? focus : (ss !== se ? se : focus));
      if (mod) def(e, { _ss: Math.min(anchor, nxt), _se: Math.max(anchor, nxt), _selDir: nxt < anchor ? 'backward' : 'forward' });
      else def(e, { _ss: nxt, _se: nxt, _selDir: 'none' });
      return true;
    }
    if (isCE) {
      const [v, ss, se, a, f] = _ceGet(e);
      const nxt = _wordFwd(v, mod ? f : (ss !== se ? se : f));
      _ceSyncSel(e, mod ? a : nxt, nxt);
      return true;
    }
  }
  if (lc === 'movetobeginningofdocumentandmodifyselection' || lc === 'movetobeginningoflineandmodifyselection' || lc === 'movetobeginningofdocument' || lc === 'movetobeginningofline') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const anchor = e._selDir === 'backward' ? e.selectionEnd : e.selectionStart;
      if (mod) def(e, { _ss: 0, _se: anchor, _selDir: 'backward' }); else def(e, { _ss: 0, _se: 0, _selDir: 'none' });
      return true;
    }
    if (isCE) { const [, , , a] = _ceGet(e); _ceSyncSel(e, mod ? a : 0, 0); return true; }
  }
  if (lc === 'movetoendofdocumentandmodifyselection' || lc === 'movetoendoflineandmodifyselection' || lc === 'movetoendofdocument' || lc === 'movetoendofline') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const len = e.value.length, anchor = e._selDir === 'backward' ? e.selectionEnd : e.selectionStart;
      if (mod) def(e, { _ss: anchor, _se: len, _selDir: 'forward' }); else def(e, { _ss: len, _se: len, _selDir: 'none' });
      return true;
    }
    if (isCE) { const [v, , , a] = _ceGet(e); _ceSyncSel(e, mod ? a : v.length, v.length); return true; }
  }
  if (lc === 'movebackwardandmodifyselection' || lc === 'movebackward') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const ss = e.selectionStart, se = e.selectionEnd;
      const anchor = e._selDir === 'backward' ? se : ss, focus = e._selDir === 'backward' ? ss : se;
      const nxt = Math.max(0, (mod ? focus : (ss !== se ? ss : focus)) - 1);
      if (mod) def(e, { _ss: Math.min(anchor, nxt), _se: Math.max(anchor, nxt), _selDir: nxt < anchor ? 'backward' : 'forward' });
      else def(e, { _ss: nxt, _se: nxt, _selDir: 'none' });
      return true;
    }
    if (isCE) { const [, ss, se, a, f] = _ceGet(e); const nxt = Math.max(0, (mod ? f : (ss !== se ? ss : f)) - 1); _ceSyncSel(e, mod ? a : nxt, nxt); return true; }
  }
  if (lc === 'moveforwardandmodifyselection' || lc === 'moveforward') {
    const mod = lc.endsWith('modifyselection');
    if (isField) {
      const len = e.value.length, ss = e.selectionStart, se = e.selectionEnd;
      const anchor = e._selDir === 'backward' ? se : ss, focus = e._selDir === 'backward' ? ss : se;
      const nxt = Math.min(len, (mod ? focus : (ss !== se ? se : focus)) + 1);
      if (mod) def(e, { _ss: Math.min(anchor, nxt), _se: Math.max(anchor, nxt), _selDir: nxt < anchor ? 'backward' : 'forward' });
      else def(e, { _ss: nxt, _se: nxt, _selDir: 'none' });
      return true;
    }
    if (isCE) { const [v, ss, se, a, f] = _ceGet(e); const nxt = Math.min(v.length, (mod ? f : (ss !== se ? se : f)) + 1); _ceSyncSel(e, mod ? a : nxt, nxt); return true; }
  }
  if (lc === 'deletewordbackward' && e && !e.disabled && !e.readOnly) {
    if (isField) {
      const v = e.value, ss = e.selectionStart, se = e.selectionEnd, wb = ss !== se ? ss : _wordBack(v, ss);
      _setInputVal(e, v.slice(0, wb) + v.slice(se), wb);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'deleteWordBackward', composed: true })));
      return true;
    }
    if (isCE) {
      const [v, ss, se] = _ceGet(e), wb = ss !== se ? ss : _wordBack(v, ss);
      _ceSet(e, v.slice(0, wb) + v.slice(se), wb, true, false);
      fire(e, trust(new W.InputEvent('input', { bubbles: true, data: null, inputType: 'deleteWordBackward', composed: true })));
      return true;
    }
  }
  return false;
};
const _deepActive = () => {
  const f = _getFocused && _getFocused();
  if (f && f.isConnected) return f;
  let e = document.activeElement;
  while (e && (e.localName === 'iframe' || e.localName === 'frame') && e.contentDocument && e.contentDocument.activeElement) {
    e = e.contentDocument.activeElement;
  }
  return e;
};
const execCommand = (cmd, _ui, val) => {
  const lc = String(cmd || '').toLowerCase();
  const e = _deepActive() || document.body || document.documentElement;
  if (lc === 'copy' || lc === 'cut') {
    if (!$.actOp(13, 0)) return false;
    return _applyEditCmd(e, lc);
  }
  if (lc === 'selectall' || lc === 'paste' || lc === 'undo' || lc === 'redo') return _applyEditCmd(e, lc);
  if (lc === 'inserttext') { cdpInsertText(String(val ?? '')); return true; }
  if (lc === 'delete' || lc === 'forwarddelete') {
    if (!e || e.disabled || e.readOnly) return false;
    const isField = e.localName === 'input' || e.localName === 'textarea';
    if (isField) {
      const v = e.value, ss = e.selectionStart, se = e.selectionEnd;
      const nv = ss !== se ? [v.slice(0, ss) + v.slice(se), ss] : (lc === 'delete' ? (ss > 0 ? [v.slice(0, ss - 1) + v.slice(ss), ss - 1] : [v, 0]) : [v.slice(0, ss) + v.slice(ss + 1), ss]);
      _setInputVal(e, nv[0], nv[1]);
      return true;
    }
    if (e.isContentEditable) {
      const [v, ss, se] = _ceGet(e);
      const nv = ss !== se ? [v.slice(0, ss) + v.slice(se), ss] : (lc === 'delete' ? (ss > 0 ? [v.slice(0, ss - 1) + v.slice(ss), ss - 1] : [v, 0]) : [v.slice(0, ss) + v.slice(ss + 1), ss]);
      _ceSet(e, nv[0], nv[1], true, false);
      return true;
    }
    return false;
  }
  return false;
};
const queryCommandSupported = cmd => ['selectall', 'copy', 'cut', 'paste', 'inserttext', 'delete', 'forwarddelete', 'undo', 'redo'].includes(String(cmd || '').toLowerCase());
const cdpKey = (kind, key, code, keyCode, text, mods, repeat, cmds) => {
  let e = _deepActive() || document.body || document.documentElement;
  while (e && (e.localName === 'iframe' || e.localName === 'frame') && e.contentDocument && e.contentDocument.activeElement) {
    e = e.contentDocument.activeElement;
  }
  if (!e) return;
  const evWin = (e.ownerDocument && e.ownerDocument.defaultView) || W;
  const loc = code && code.endsWith('Left') ? 1 : code && code.endsWith('Right') ? 2 : code && code.startsWith('Numpad') ? 3 : 0;
  const o = { bubbles: true, cancelable: true, composed: true, view: evWin, key: key || '', code: code || '', keyCode: keyCode || 0, which: keyCode || 0, charCode: text ? text.charCodeAt(0) : 0, location: loc, repeat: !!repeat, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
  const isField = e.localName === 'input' || e.localName === 'textarea';
  const isCE = !isField && e.isContentEditable;
  const edit = (fn, data, it) => {
    if (e.disabled || e.readOnly) return;
    if (isCE) {
      const [v, ss, se] = _ceGet(e);
      const r = fn(v, ss, se);
      _ceSet(e, r[0], r[1], true, it === 'insertText');
    } else if (isField) {
      const v = e.value;
      const ss = Math.max(0, Math.min(v.length, e.selectionStart));
      const se = Math.max(ss, Math.min(v.length, e.selectionEnd));
      const r = fn(v, ss, se);
      _setInputVal(e, r[0], r[1]);
    } else return;
    fire(e, trust(new W.InputEvent('input', { bubbles: true, data, inputType: it, composed: true })));
  };
  if (kind === 'keyDown' || kind === 'rawKeyDown') {
    $.actOp(13, 1);
    if (!fire(e, trust(new W.KeyboardEvent('keydown', o)))) return false;
    if (cmds) {
      let handled = false;
      for (const c of String(cmds).split(',')) { if (c && _applyEditCmd(e, c)) handled = true; }
      if (handled) return;
    }
    if (key === 'Escape') {
      const openPops = $.topLayer(4, 0);
      for (let i = openPops.length - 1; i >= 0; i--) {
        const pop = wrap(openPops[i]);
        if (pop && pop.popover === 'auto') { popoverHide(pop); return; }
      }
      const mid = $.topLayer(5, 0);
      if (mid >= 0) { const md = wrap(mid); if (md) dialogRequestClose(md, undefined, false); return; }
    }
    if (key === 'Tab') {
      const list = _tabOrder();
      if (list.length === 0) return;
      const cur = (_getFocused && _getFocused()) || document.activeElement;
      const idx = list.indexOf(cur);
      const back = !!(mods & 8);
      if (idx < 0) { focusTo(back ? list[list.length - 1] : list[0]); }
      else {
        const nxt = back ? idx - 1 : idx + 1;
        if (nxt < 0 || nxt >= list.length) focusTo(null);
        else focusTo(list[nxt]);
      }
      return;
    }
    if ((mods & 2 || mods & 4) && !(mods & 1)) {
      const lk = (key || '').toLowerCase();
      if (lk === 'a' || code === 'KeyA') { if (_applyEditCmd(e, 'selectAll')) return; }
      if (lk === 'c' || code === 'KeyC') { if (_applyEditCmd(e, 'copy')) return; }
      if (lk === 'x' || code === 'KeyX') { if (_applyEditCmd(e, 'cut')) return; }
      if (lk === 'v' || code === 'KeyV') { if (_applyEditCmd(e, 'paste')) return; }
      if (lk === 'z' || code === 'KeyZ') { if (_applyEditCmd(e, (mods & 8) ? 'redo' : 'undo')) return; }
    }
    if ((isField || isCE) && key === 'ArrowLeft') {
      if ((mods & 1) || (mods & 2)) { _applyEditCmd(e, (mods & 8) ? 'moveWordBackwardAndModifySelection' : 'moveWordBackward'); return; }
      if (mods & 4) { _applyEditCmd(e, (mods & 8) ? 'moveToBeginningOfLineAndModifySelection' : 'moveToBeginningOfLine'); return; }
      _applyEditCmd(e, (mods & 8) ? 'moveBackwardAndModifySelection' : 'moveBackward');
      return;
    }
    if ((isField || isCE) && key === 'ArrowRight') {
      if ((mods & 1) || (mods & 2)) { _applyEditCmd(e, (mods & 8) ? 'moveWordForwardAndModifySelection' : 'moveWordForward'); return; }
      if (mods & 4) { _applyEditCmd(e, (mods & 8) ? 'moveToEndOfLineAndModifySelection' : 'moveToEndOfLine'); return; }
      _applyEditCmd(e, (mods & 8) ? 'moveForwardAndModifySelection' : 'moveForward');
      return;
    }
    if ((isField || isCE) && key === 'ArrowUp' && (mods & 4)) {
      _applyEditCmd(e, (mods & 8) ? 'moveToBeginningOfDocumentAndModifySelection' : 'moveToBeginningOfDocument');
      return;
    }
    if ((isField || isCE) && key === 'ArrowDown' && (mods & 4)) {
      _applyEditCmd(e, (mods & 8) ? 'moveToEndOfDocumentAndModifySelection' : 'moveToEndOfDocument');
      return;
    }
    if (key === 'Home' && (isField || isCE)) { _applyEditCmd(e, (mods & 8) ? 'moveToBeginningOfLineAndModifySelection' : 'moveToBeginningOfLine'); return; }
    if (key === 'End' && (isField || isCE)) { _applyEditCmd(e, (mods & 8) ? 'moveToEndOfLineAndModifySelection' : 'moveToEndOfLine'); return; }
    if (key === 'Backspace') {
      edit((v, ss, se) => ss !== se ? [v.slice(0, ss) + v.slice(se), ss] : (ss > 0 ? [v.slice(0, ss - 1) + v.slice(ss), ss - 1] : [v, 0]), null, 'deleteContentBackward');
    } else if (key === 'Delete') {
      edit((v, ss, se) => ss !== se ? [v.slice(0, ss) + v.slice(se), ss] : [v.slice(0, ss) + v.slice(ss + 1), ss], null, 'deleteContentForward');
    } else if (key === 'Enter') {
      const kpo = { ...o, keyCode: 13, which: 13, charCode: 13 };
      if (fire(e, trust(new W.KeyboardEvent('keypress', kpo)))) {
        if (e.localName === 'textarea' || isCE) edit((v, ss, se) => [v.slice(0, ss) + '\n' + v.slice(se), ss + 1], '\n', 'insertLineBreak');
        else if (e.localName === 'input' && e.form) e.form.requestSubmit();
        else if (e.localName === 'button' || e.localName === 'a') e.click();
      }
    } else if (text && kind === 'keyDown') {
      if (fire(e, trust(new W.KeyboardEvent('keypress', o)))) {
        const ti = trust(new W.Event('textInput', { bubbles: true, cancelable: true, composed: true }));
        ti.data = text;
        if (fire(e, ti)) {
          edit((v, ss, se) => [v.slice(0, ss) + text + v.slice(se), ss + text.length], text, 'insertText');
        }
      }
    }
  } else if (kind === 'char') {
    if (fire(e, trust(new W.KeyboardEvent('keypress', o))) && text) {
      const ti = trust(new W.Event('textInput', { bubbles: true, cancelable: true, composed: true }));
      ti.data = text;
      if (fire(e, ti)) {
        edit((v, ss, se) => [v.slice(0, ss) + text + v.slice(se), ss + text.length], text, 'insertText');
      }
    }
  } else if (kind === 'keyUp') {
    if (fire(e, trust(new W.KeyboardEvent('keyup', o)))) {
      if (key === ' ' && !e.disabled && (e.localName === 'button' || (e.localName === 'input' && (e.type === 'button' || e.type === 'submit' || e.type === 'reset' || e.type === 'checkbox' || e.type === 'radio')))) {
        e.click();
      }
    }
  }
  return true;
};
const cdpInsertText = text => {
  let e = _deepActive() || document.body;
  while (e && (e.localName === 'iframe' || e.localName === 'frame') && e.contentDocument && e.contentDocument.activeElement) {
    e = e.contentDocument.activeElement;
  }
  if (!e || !text || e.disabled || e.readOnly) return;
  const bi = trust(new W.InputEvent('beforeinput', { bubbles: true, cancelable: true, data: text, inputType: 'insertText', composed: true }));
  if (!fire(e, bi)) return;
  const ti = trust(new W.Event('textInput', { bubbles: true, cancelable: true, composed: true }));
  ti.data = text;
  if (!fire(e, ti)) return;
  if (e.isContentEditable && !('value' in e)) {
    const sel = getSelection();
    const replace = sel && sel.rangeCount > 0 && !sel.isCollapsed && (sel.containsNode(e, true) || e.contains(sel.anchorNode));
    if (text.indexOf('\n') >= 0) {
      if (replace) e.textContent = '';
      const parts = text.split('\n');
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) e.appendChild(document.createElement('br'));
        if (parts[i]) e.appendChild(document.createTextNode(parts[i]));
      }
      _ceSyncSel(e, (e.textContent || '').length, (e.textContent || '').length);
    } else if (replace) {
      const r = sel.getRangeAt(0);
      const anc = r.commonAncestorContainer;
      if (anc && anc !== e && e.contains(anc)) {
        r.deleteContents();
        const tn = (e.ownerDocument || document).createTextNode(text);
        r.insertNode(tn);
        sel.collapse(tn, text.length);
      } else {
        _ceSet(e, text, text.length, true, false);
      }
    } else {
      const [v, ss, se] = _ceGet(e);
      _ceSet(e, v.slice(0, ss) + text + v.slice(se), ss + text.length, true, true);
    }
  }
  else if (e.localName === 'input' || e.localName === 'textarea') {
    const v = e.value;
    const ss = Math.max(0, Math.min(v.length, e.selectionStart));
    const se = Math.max(ss, Math.min(v.length, e.selectionEnd));
    _setInputVal(e, v.slice(0, ss) + text + v.slice(se), ss + text.length);
  }
  else return;
  fire(e, trust(new W.InputEvent('input', { bubbles: true, data: text, inputType: 'insertText', composed: true })));
  fire(e, trust(new Event('change', { bubbles: true })));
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
  const mode = o.mode, di = el[ID] >>> 22, rootId = $.create(11, '', o.serializable ? 's' : '', 0, di), f = makeNode(ShadowRoot.prototype, rootId);
  $.frame(11, el[ID], rootId, mode === 'closed');
  incShadow();
  def(el, { _sr: f, shadowRoot: mode === 'closed' ? null : f });
  def(f, { host: el, mode, delegatesFocus: !!o.delegatesFocus, slotAssignment: o.slotAssignment === 'manual' ? 'manual' : 'named', serializable: !!o.serializable });
  return f;
};
const _VOID_HTML = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const _escHtmlTxt = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const _escHtmlAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const getHTML = (root, o = {}) => {
  const serAll = !!(o && o.serializableShadowRoots);
  const explicit = (o && Array.isArray(o.shadowRoots)) ? new Set(o.shadowRoots) : null;
  const serChildren = n => {
    let out = '';
    for (const c of n.childNodes) {
      const t = c.nodeType;
      if (t === 3) {
        const pn = n.nodeType === 1 ? n.localName : '';
        out += (pn === 'script' || pn === 'style' || pn === 'xmp' || pn === 'iframe' || pn === 'noembed' || pn === 'noframes' || pn === 'plaintext' || pn === 'noscript') ? c.data : _escHtmlTxt(c.data);
      } else if (t === 8) out += `<!--${c.data}-->`;
      else if (t === 1) {
        const tag = c.localName;
        out += '<' + tag;
        for (const an of c.getAttributeNames()) out += ` ${an}="${_escHtmlAttr(c.getAttribute(an) ?? '')}"`;
        out += '>';
        if (_VOID_HTML.has(tag)) continue;
        const sr = c._sr || c.shadowRoot;
        if (sr && ((serAll && sr.serializable) || (explicit && explicit.has(sr)))) {
          out += `<template shadowrootmode="${sr.mode || 'open'}"`;
          if (sr.delegatesFocus) out += ' shadowrootdelegatesfocus=""';
          if (sr.serializable) out += ' shadowrootserializable=""';
          out += '>' + serChildren(sr) + '</template>';
        }
        out += serChildren(c) + '</' + tag + '>';
      }
    }
    return out;
  };
  return serChildren(root);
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
  const prevEv = W.event;
  W.event = ev;
  ev._path = path; ev._stop = 0;
  try {
    for (let i = path.length - 1; i > 0 && !ev._stop; i--) {
      const cur = path[i], rt = retarget(t, cur);
      ev.target = rt; if (hasRel) ev.relatedTarget = retarget(origRel, cur);
      ev.eventPhase = rt === cur ? 2 : 1;
      invoke(cur, ev, 1);
    }
    if (!ev._stop) {
      ev.target = t; if (hasRel) ev.relatedTarget = origRel ? retarget(origRel, t) : ev.relatedTarget;
      ev.eventPhase = 2;
      invoke(t, ev, 1);
      if (!ev._stop) invoke(t, ev, 3);
    }
    for (let i = 1; i < path.length && !ev._stop; i++) {
      const cur = path[i], rt = retarget(t, cur);
      const atT = rt === cur;
      if (!ev.bubbles && !atT) continue;
      ev.target = rt; if (hasRel) ev.relatedTarget = retarget(origRel, cur);
      ev.eventPhase = atT ? 2 : 3;
      invoke(cur, ev, 3);
    }
  } finally {
    ev.eventPhase = 0; ev.currentTarget = null; ev._path = [];
    W.event = prevEv;
  }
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
let subDocs = null, subWins = null, frameWins = null, crossProxies = null, parentCrossProxy = null, topCrossProxy = null, framesProxy = null, activeFrameWin = null, _childParentFid = 0;
const secErr = m => new DOMException(m || `Blocked a frame with origin "${$.frame(4)}" from accessing a cross-origin frame.`, 'SecurityError');
const checkTargetOrigin = o => {
  let to = o === undefined ? '/' : (o && typeof o === 'object' ? (o.targetOrigin === undefined ? '/' : String(o.targetOrigin)) : String(o));
  if (to !== '*' && to !== '/') { try { new URL(to); } catch { throw new DOMException(`Failed to execute 'postMessage': Invalid target origin '${to}' in a call to 'postMessage'.`, 'SyntaxError'); } }
  return to;
};
const TA_CTORS = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', null, 'BigInt64Array', 'BigUint64Array'];
const pmWrap = (v, seen) => {
  if (v === undefined) return { __pm: 'u' };
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isNaN(v) ? { __pm: 'nan' } : v === Infinity ? { __pm: 'inf' } : v === -Infinity ? { __pm: 'ninf' } : Object.is(v, -0) ? { __pm: 'nz' } : v;
  if (typeof v === 'bigint') return { __pm: 'bi', v: v.toString() };
  if (typeof v === 'function' || typeof v === 'symbol') throw new DOMException('Value could not be cloned.', 'DataCloneError');
  if (v instanceof Date) return { __pm: 'd', v: v.getTime() };
  if (v instanceof RegExp) return { __pm: 're', s: v.source, f: v.flags };
  if (v instanceof Error) return { __pm: 'err', n: String(v.name || 'Error'), m: String(v.message || '') };
  if (v instanceof Blob) {
    if (v._ab) return { __pm: 'blob', t: v.type || '', b: Array.from(new W.Uint8Array(v._ab)) };
    return { __pm: 'blob', t: v.type || '', s: String(v._t || '') };
  }
  if ($.abIs(v)) return { __pm: 'ab', v: Array.from(new W.Uint8Array(v)) };
  const tk = $.taKind(v);
  if (tk >= 0) {
    const ab = $.taBuf(v), off = $.taOff(v), blen = tk === 9 ? $.taLen(v) : v.byteLength;
    const raw = Array.from(new W.Uint8Array(ab, off, blen));
    return { __pm: 'ta', k: tk, v: raw };
  }
  if (seen.has(v)) throw new DOMException('Cyclic value could not be cloned.', 'DataCloneError');
  seen.add(v);
  if (v instanceof Map) { const e = []; for (const [mk, mv] of v) e.push([pmWrap(mk, seen), pmWrap(mv, seen)]); seen.delete(v); return { __pm: 'map', e }; }
  if (v instanceof Set) { const e = []; for (const sv of v) e.push(pmWrap(sv, seen)); seen.delete(v); return { __pm: 'set', e }; }
  if (Array.isArray(v)) { const out = v.map(x => pmWrap(x, seen)); seen.delete(v); return out; }
  const obj = {};
  for (const k of Object.keys(v)) obj[k] = pmWrap(v[k], seen);
  seen.delete(v);
  return obj;
};
const pmUnwrap = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = pmUnwrap(v[i]); return v; }
  if ('__pm' in v) {
    if (v.__pm === 'u') return undefined;
    if (v.__pm === 'nan') return NaN;
    if (v.__pm === 'inf') return Infinity;
    if (v.__pm === 'ninf') return -Infinity;
    if (v.__pm === 'nz') return -0;
    if (v.__pm === 'bi') return BigInt(v.v);
    if (v.__pm === 'd') return new Date(v.v);
    if (v.__pm === 're') return new RegExp(v.s, v.f);
    if (v.__pm === 'err') { const C = W[v.n] && W[v.n].prototype instanceof Error ? W[v.n] : Error; const e = new C(v.m); e.name = v.n; return e; }
    if (v.__pm === 'blob') return 'b' in v ? new Blob([new W.Uint8Array(v.b)], { type: v.t }) : new Blob([v.s], { type: v.t });
    if (v.__pm === 'ab') return new W.Uint8Array(v.v).buffer;
    if (v.__pm === 'u8') return new W.Uint8Array(v.v);
    if (v.__pm === 'ta') {
      const ab = new W.Uint8Array(v.v).buffer;
      if (v.k === 9) return new DataView(ab);
      const C = TA_CTORS[v.k] && W[TA_CTORS[v.k]];
      return C ? new C(ab) : new W.Uint8Array(ab);
    }
    if (v.__pm === 'map') { const m = new Map(); for (const [mk, mv] of v.e) m.set(pmUnwrap(mk), pmUnwrap(mv)); return m; }
    if (v.__pm === 'set') { const s = new Set(); for (const sv of v.e) s.add(pmUnwrap(sv)); return s; }
  }
  for (const k of Object.keys(v)) v[k] = pmUnwrap(v[k]);
  return v;
};
const pmEncode = v => JSON.stringify(pmWrap(v, new Set()));
const pmDecode = s => { try { const parsed = JSON.parse(s); return typeof s === 'string' && s.includes('"__pm"') ? pmUnwrap(parsed) : parsed; } catch { return null; } };
const postMessageCrossTab = (popupSeq, data, targetOrigin, transfer) => {
  void transfer;
  let to = targetOrigin === undefined ? '/' : (typeof targetOrigin === 'string' ? targetOrigin : ((targetOrigin && targetOrigin.targetOrigin) || '/'));
  if (to === '') throw new DOMException("Failed to execute 'postMessage' on 'Window': Invalid target origin '' in a call to 'postMessage'.", 'SyntaxError');
  if (to === '/') to = location.origin;
  else if (to !== '*') {
    try { to = new _URL(to).origin; } catch { throw new DOMException(`Failed to execute 'postMessage' on 'Window': Invalid target origin '${to}' in a call to 'postMessage'.`, 'SyntaxError'); }
  }
  $.actOp(20, popupSeq, pmEncode(data), to);
};
const pmAllows = (to, senderOrig, recvOrig) => {
  if (to === '*') return true;
  if (to === '/') return senderOrig !== 'null' && senderOrig === recvOrig;
  if (recvOrig === 'null') return false;
  try { return new _URL(to).origin === recvOrig; } catch { return false; }
};
const makeCrossLocation = fid => new Proxy({}, {
  get(t, k) {
    if (k === 'replace') return u => { $.frame(7, fid, new _URL(String(u), document.baseURI).href, 'GET', '', ''); };
    if (k === Symbol.toStringTag) return 'Location';
    if (k === 'then') return undefined;
    throw secErr();
  },
  set(t, k, v) {
    if (k === 'href') { $.frame(7, fid, new _URL(String(v), document.baseURI).href, 'GET', '', ''); return true; }
    throw secErr();
  }
});
let xportMap = null, nextXportId = 1;
const extractPorts = (o, tr) => {
  const list = Array.isArray(tr) ? tr : (o && typeof o === 'object' && Array.isArray(o.transfer) ? o.transfer : null);
  return list ? list.filter(x => x instanceof MessagePort) : [];
};
const bindCrossPorts = (ports, targetFid) => {
  if (!ports.length) return [];
  if (!xportMap) xportMap = new Map();
  const ids = [], myFid = activeFrameWin ? activeFrameWin._fid : $.frame(1);
  for (const mp of ports) {
    if (mp._closed) continue;
    const pid = `${myFid}:${nextXportId++}`;
    const key = `${targetFid}\0${pid}`;
    const peer = mp._peer;
    if (peer) {
      xportMap.set(key, peer);
      def(peer, { _rfid: targetFid, _rpid: pid });
      def(mp, { _peer: null, _closed: true });
    } else {
      xportMap.set(key, mp);
      def(mp, { _rfid: targetFid, _rpid: pid });
    }
    ids.push(pid);
  }
  return ids;
};
const makeRecvPorts = (pids, remoteFid) => {
  if (!Array.isArray(pids) || !pids.length) return [];
  if (!xportMap) xportMap = new Map();
  const out = [];
  for (const pid of pids) {
    if (typeof pid !== 'string' || !pid) continue;
    const key = `${remoteFid}\0${pid}`;
    if (xportMap.has(key)) continue;
    const rp = new MessagePort();
    def(rp, { _rfid: remoteFid, _rpid: pid });
    xportMap.set(key, rp);
    out.push(rp);
  }
  return out;
};
const getCrossProxy = (fid, isParent) => {
  if (!crossProxies) crossProxies = new Map();
  let p = crossProxies.get(fid);
  if (p) return p;
  const loc = makeCrossLocation(fid);
  const api = {
    postMessage(d, o, transfer) {
      const to = checkTargetOrigin(o);
      const fromId = activeFrameWin ? activeFrameWin._fid : $.frame(1);
      const ports = extractPorts(o, transfer);
      const payload = JSON.stringify({ __pm_x: 1, d: pmWrap(d, new Set()), p: bindCrossPorts(ports, fid) });
      $.frame(6, fromId, fid, to, payload);
    },
    focus() {}, blur() {}, close() {}
  };
  p = new Proxy(api, {
    get(t, k) {
      if (k === 'postMessage' || k === 'focus' || k === 'blur' || k === 'close') return t[k];
      if (k === 'closed') return false;
      if (k === 'window' || k === 'self' || k === 'frames') return p;
      if (k === 'top') return $.frame(1) === 0 ? W : (topCrossProxy || p);
      if (k === 'parent') return isParent ? (topCrossProxy || p) : W;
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
  get window() { return this; } get self() { return this; } get globalThis() { return this; }
  get frames() { return this._fp || (this._fp = makeFramesProxyFor(this, this._fid)); }
  get parent() { const pd = this._el ? (this._el[ID] >>> 22) : 0; return pd > 0 ? subWin(pd) : W; }
  get top() { return $.frame(1) === 0 ? W : (topCrossProxy || (topCrossProxy = getCrossProxy(0, true))); }
  get length() { return $.frame(10, this._fid); }
  get closed() { return !this._el || !this._el.isConnected; }
  get frameElement() { return this._el; }
  get document() { return this._doc; }
  get origin() { return $.frame(4); }
  get name() { return this._el ? (this._el.getAttribute('name') || '') : ''; }
  set name(v) { if (this._el) this._el.setAttribute('name', String(v)); }
  get location() { return this._loc; }
  set location(v) { this._loc.href = v; }
  get localStorage() { return W.localStorage; } get sessionStorage() { return W.sessionStorage; } get indexedDB() { return W.indexedDB; }
  get history() { return W.history; } get customElements() { return W.customElements; }
  get navigator() { return W.navigator; } get screen() { return W.screen; } get performance() { return W.performance; } get crypto() { return W.crypto; }
  get console() { return W.console; } get innerWidth() { return $.actOp(1, 2, this._sd) || W.innerWidth; } get innerHeight() { return $.actOp(1, 3, this._sd) || W.innerHeight; }
  get outerWidth() { return W.outerWidth; } get outerHeight() { return W.outerHeight; }
  get devicePixelRatio() { return W.devicePixelRatio; }
  get scrollX() { return $.actOp(1, 0, this._sd); } get scrollY() { return $.actOp(1, 1, this._sd); }
  get pageXOffset() { return this.scrollX; } get pageYOffset() { return this.scrollY; }
  get isSecureContext() { return W.isSecureContext; }
  getComputedStyle(e) { return W.getComputedStyle(e); }
  matchMedia(q) { return W.matchMedia(q); }
  getSelection() { return W.getSelection(); }
  requestAnimationFrame(f) { const fw = this; const id = W.requestAnimationFrame(ts => { if (fw._rfs) fw._rfs.delete(id); const p = activeFrameWin; activeFrameWin = fw; try { f.call(fw, ts); } finally { activeFrameWin = p; } }); (fw._rfs || (fw._rfs = new Set())).add(id); return id; }
  cancelAnimationFrame(id) { if (this._rfs) this._rfs.delete(id); W.cancelAnimationFrame(id); }
  requestIdleCallback(f, o) { return W.requestIdleCallback(f, o); }
  cancelIdleCallback(id) { W.cancelIdleCallback(id); }
  scrollTo(x, y) { const o = typeof x === 'object' && x !== null ? x : { left: x, top: y }; const nx = o.left !== undefined ? Number(o.left) : this.scrollX, ny = o.top !== undefined ? Number(o.top) : this.scrollY; if ($.actOp(5, 0, nx, ny, this._sd)) { fire(this._doc, new Event('scroll')); fire(this, new Event('scroll')); } }
  scroll(x, y) { this.scrollTo(x, y); }
  scrollBy(x, y) { const o = typeof x === 'object' && x !== null ? x : { left: x, top: y }; const dx = Number(o.left || 0), dy = Number(o.top || 0); if ($.actOp(5, 1, dx, dy, this._sd)) { fire(this._doc, new Event('scroll')); fire(this, new Event('scroll')); } }
  focus() {} blur() {} close() {} stop() { $.actOp(21, this._fid); } print() {} alert(m) { W.alert(m); } confirm(m) { return W.confirm(m); } prompt() { return null; }
  open(u, t, f) { return W._openFrom(u, t, f, this._fid, this._doc.baseURI); }
  reportError(e) { report(e); }
  setTimeout(f, ms, ...a) { const fw = this; const id = setTimeout(() => { if (fw._ts) fw._ts.delete(id); const p = activeFrameWin; activeFrameWin = fw; try { typeof f === 'function' ? f.apply(fw, a) : new Function('__fw', 'with(__fw){\n' + String(f) + '\n}').call(fw, fw); } finally { activeFrameWin = p; } }, ms); (fw._ts || (fw._ts = new Set())).add(id); return id; }
  setInterval(f, ms, ...a) { const fw = this; const id = setInterval(() => { const p = activeFrameWin; activeFrameWin = fw; try { typeof f === 'function' ? f.apply(fw, a) : new Function('__fw', 'with(__fw){\n' + String(f) + '\n}').call(fw, fw); } finally { activeFrameWin = p; } }, ms); (fw._is || (fw._is = new Set())).add(id); return id; }
  clearTimeout(id) { if (this._ts) this._ts.delete(id); clearTimeout(id); } clearInterval(id) { if (this._is) this._is.delete(id); clearInterval(id); }
  fetch(i, o) { const fid = (this && this._fid) || (activeFrameWin && activeFrameWin._fid) || 0; const u = typeof i === 'string' ? new _URL(i, this._doc.baseURI).href : i; return W.fetch(u, o, fid); }
  postMessage(d, o, transfer) {
    const to = checkTargetOrigin(o), data = structuredClone(d), ports = extractPorts(o, transfer);
    const sender = activeFrameWin || W, sOrig = sender.origin, rOrig = this.origin;
    if (!pmAllows(to, sOrig, rOrig)) return;
    const target = this;
    setTimeout(() => {
      const prev = activeFrameWin; activeFrameWin = target;
      try { fire(target, new MessageEvent('message', { data, origin: sOrig, source: sender, ports })); } finally { activeFrameWin = prev; }
    }, 0);
  }
  get [Symbol.toStringTag]() { return 'Window'; }
}
handlers(FrameWindow.prototype, [...EVENTS, 'message', 'hashchange', 'popstate', 'beforeunload', 'unload', 'storage', 'DOMContentLoaded']);
// Expose standard JS built-in intrinsics & Web Platform constructors on same-origin FrameWindow
// (without leaking arbitrary user-defined globals from the parent window).
for (const k of (
  'Object Function Array String Number Boolean Symbol BigInt Math Date RegExp Error TypeError RangeError SyntaxError ReferenceError URIError EvalError AggregateError JSON Promise Map Set WeakMap WeakSet WeakRef FinalizationRegistry Proxy Reflect Intl WebAssembly ArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array BigUint64Array parseInt parseFloat isNaN isFinite encodeURI decodeURI encodeURIComponent decodeURIComponent atob btoa structuredClone queueMicrotask ' +
  'Window EventTarget Event UIEvent MouseEvent PointerEvent KeyboardEvent FocusEvent InputEvent CustomEvent MessageEvent PopStateEvent HashChangeEvent ErrorEvent PromiseRejectionEvent SubmitEvent ProgressEvent StorageEvent CloseEvent ToggleEvent FormDataEvent MediaQueryListEvent DragEvent ClipboardEvent SecurityPolicyViolationEvent ' +
  'Node NodeList HTMLCollection CharacterData Text Comment DocumentType DocumentFragment ShadowRoot Document HTMLDocument DocumentTimeline Element HTMLElement HTMLUnknownElement SVGElement SVGSVGElement SVGGraphicsElement SVGGeometryElement SVGAElement SVGPathElement SVGGElement SVGCircleElement SVGRectElement SVGLineElement SVGPolygonElement SVGPolylineElement SVGTextElement SVGTSpanElement SVGDefsElement SVGUseElement SVGSymbolElement SVGClipPathElement SVGLinearGradientElement SVGRadialGradientElement SVGStopElement SVGFilterElement SVGImageElement SVGScriptElement SVGForeignObjectElement SVGTitleElement SVGDescElement SVGStyleElement SVGMaskElement SVGPatternElement SVGMarkerElement SVGAnimatedString MathMLElement DOMTokenList DOMException NodeFilter Attr NamedNodeMap ValidityState ' +
  'HTMLDivElement HTMLSpanElement HTMLParagraphElement HTMLHeadingElement HTMLUListElement HTMLOListElement HTMLLIElement HTMLDListElement HTMLBRElement HTMLHRElement HTMLPreElement HTMLQuoteElement HTMLBodyElement HTMLHeadElement HTMLHtmlElement HTMLTitleElement HTMLTableCaptionElement HTMLTableColElement HTMLPictureElement HTMLMapElement HTMLDataListElement HTMLModElement HTMLMenuElement HTMLSlotElement HTMLAnchorElement HTMLAreaElement HTMLImageElement HTMLInputElement HTMLTextAreaElement HTMLOptionElement HTMLOptGroupElement HTMLSelectElement HTMLButtonElement HTMLFormElement HTMLLabelElement HTMLFieldSetElement HTMLLegendElement HTMLOutputElement HTMLTemplateElement HTMLScriptElement HTMLLinkElement HTMLStyleElement HTMLMetaElement HTMLBaseElement HTMLIFrameElement HTMLFrameElement HTMLMediaElement HTMLVideoElement HTMLAudioElement HTMLSourceElement HTMLTrackElement TextTrackList HTMLCanvasElement HTMLDialogElement HTMLDetailsElement HTMLTableElement HTMLTableSectionElement HTMLTableRowElement HTMLTableCellElement HTMLProgressElement HTMLMeterElement HTMLTimeElement HTMLDataElement HTMLObjectElement HTMLEmbedElement ' +
  'CSS CSSStyleDeclaration StyleSheet StyleSheetList MediaList CSSStyleSheet CSSRule CSSStyleRule CSSRuleList CSSGroupingRule CSSConditionRule CSSMediaRule CSSSupportsRule CSSLayerBlockRule CSSLayerStatementRule CSSKeyframesRule CSSKeyframeRule CSSFontFaceRule CSSImportRule Highlight HighlightRegistry DOMRect DOMRectReadOnly DOMPoint DOMPointReadOnly DOMQuad DOMMatrix DOMMatrixReadOnly WebKitCSSMatrix Storage History Navigator Location Screen ScreenOrientation VisualViewport Navigation ServiceWorkerContainer Crypto SubtleCrypto CustomElementRegistry ElementInternals CustomStateSet URL URLSearchParams URLPattern Headers Request Response FormData Blob File FileList DataTransfer DataTransferItem DataTransferItemList TextEncoder TextDecoder TextEncoderStream TextDecoderStream CompressionStream DecompressionStream ReadableStream WritableStream TransformStream ByteLengthQueuingStrategy CountQueuingStrategy AbortController AbortSignal XMLHttpRequest XMLHttpRequestEventTarget XMLHttpRequestUpload DOMImplementation DOMParser XMLSerializer Range Selection TreeWalker NodeIterator XPathEvaluator XPathResult MutationObserver MutationRecord IntersectionObserver IntersectionObserverEntry ResizeObserver ResizeObserverEntry MediaQueryList Lock LockManager WebSocket EventSource Worker BroadcastChannel MessageChannel MessagePort FontFace FontFaceSet Performance PerformanceNavigation PerformanceEntry PerformanceMark PerformanceMeasure PerformanceNavigationTiming PerformanceResourceTiming PerformanceEventTiming PerformanceObserver PerformanceObserverEntryList ImageData CanvasRenderingContext2D OffscreenCanvas Path2D CanvasGradient CanvasPattern TextMetrics Image Audio Option'
).split(' ')) {
  Object.defineProperty(FrameWindow.prototype, k, {
    configurable: true, enumerable: false,
    get() { return W[k]; },
    set(v) { Object.defineProperty(this, k, { value: v, writable: true, enumerable: true, configurable: true }); }
  });
}
Object.defineProperties(FrameWindow.prototype, {
  undefined: { value: undefined, writable: false, enumerable: false, configurable: false },
  NaN: { value: NaN, writable: false, enumerable: false, configurable: false },
  Infinity: { value: Infinity, writable: false, enumerable: false, configurable: false },
  eval: { value: W.eval, writable: true, enumerable: false, configurable: true },
  console: { get() { return W.console; }, enumerable: false, configurable: true },
});
const makeFrameLocation = (fid, subDoc) => {
  const goFrame = u => { $.frame(7, fid, new _URL(String(u), subDoc.baseURI).href, 'GET', '', ''); };
  const loc = {};
  const curUrl = () => { const u = $.frame(0, subDoc[ID] >>> 22); return u === 'about:srcdoc' || u === 'about:blank' ? $.url() : u; };
  for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(loc, k, { enumerable: true, get() { try { return new _URL(curUrl())[k]; } catch { return ''; } }, set(v) { const u = new _URL(curUrl()); u[k] = v; goFrame(u.href); } });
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
    def(fw, {
      _fid: fid, _sd: subDocIdx, _el: el, _doc: doc, _loc: makeFrameLocation(fid, doc), _fp: null,
      fetch: (i, o) => FrameWindow.prototype.fetch.call(fw, i, o),
      postMessage: (d, o, tr) => FrameWindow.prototype.postMessage.call(fw, d, o, tr),
      setTimeout: (f, ms, ...a) => FrameWindow.prototype.setTimeout.call(fw, f, ms, ...a),
      setInterval: (f, ms, ...a) => FrameWindow.prototype.setInterval.call(fw, f, ms, ...a),
      clearTimeout: id => clearTimeout(id),
      clearInterval: id => clearInterval(id),
      Image: function Image(w, h) { const i = fw._doc.createElement('img'); if (w !== undefined) i.width = w; if (h !== undefined) i.height = h; return i; },
    });
    frameWins.set(fid, fw);
  } else {
    def(fw, { _el: el, _sd: subDocIdx });
  }
  subWins.set(subDocIdx, fw);
  return fw;
};
const frameWinFromEntry = (fid, ownerId, sameOrigin, subDocIdx) => sameOrigin && subDocIdx > 0 ? ensureSameOriginFrame(wrap(ownerId), fid, subDocIdx) : getCrossProxy(fid, false);
const makeFramesProxyFor = (targetWin, parentFid) => new Proxy(targetWin, {
  get(t, k) {
    if (k === 'length') return $.frame(10, parentFid);
    if (typeof k === 'string') {
      if (/^\d+$/.test(k)) {
        const list = $.frame(9, parentFid), idx = +k * 7;
        return idx >= list.length ? undefined : frameWinFromEntry(list[idx], list[idx + 1], list[idx + 2], list[idx + 3]);
      }
      if (!(k in t)) {
        const list = $.frame(9, parentFid);
        for (let i = 0; i < list.length; i += 7) if (list[i + 4] === k) return frameWinFromEntry(list[i], list[i + 1], list[i + 2], list[i + 3]);
      }
    }
    return Reflect.get(t, k, t);
  },
  has(t, k) {
    if (typeof k === 'string') {
      const list = $.frame(9, parentFid);
      if (/^\d+$/.test(k) && +k * 7 < list.length) return true;
      for (let i = 0; i < list.length; i += 7) if (list[i + 4] === k) return true;
    }
    return k in t;
  }
});
const getFramesProxy = () => framesProxy || (framesProxy = makeFramesProxyFor(W, $.frame(1)));
const iframeWin = el => {
  if (!el.isConnected) return null;
  let info = $.frame(8, el[ID]);
  if (!info) { $.frame(5, el[ID]); info = $.frame(8, el[ID]); }
  if (!info) return null;
  return info[1] && info[2] > 0 ? ensureSameOriginFrame(el, info[0], info[2]) : getCrossProxy(info[0], false);
};
const iframeDoc = el => {
  if (!el.isConnected) return null;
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
const fidOfSubDoc = d => (subWins && subWins.get(d) ? subWins.get(d)._fid : 0);
const frameElOfSubDoc = d => (subWins && subWins.get(d) ? subWins.get(d)._el : null);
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
const postMessageW = (d, o, transfer) => {
  const to = checkTargetOrigin(o), data = structuredClone(d), ports = extractPorts(o, transfer), sender = activeFrameWin || W, sOrig = sender.origin, rOrig = $.frame(4);
  if (!pmAllows(to, sOrig, rOrig)) return;
  setTimeout(() => fire(W, new MessageEvent('message', { data, origin: sOrig, source: sender, ports })), 0);
};
const initSameOriginFrame = (ownerId, fid, subDocIdx) => ensureSameOriginFrame(wrap(ownerId), fid, subDocIdx);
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
  let raw = null;
  try { raw = JSON.parse(payloadJson); } catch {}
  if (raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, '__pm_p') && typeof raw.__pm_p === 'string' && raw.__pm_p) {
    const mp = xportMap && xportMap.get(`${fromFrame}\0${raw.__pm_p}`);
    if (!mp || mp._closed || mp._rfid !== fromFrame) return;
    const data = pmUnwrap(raw.d), ports = makeRecvPorts(raw.p, fromFrame);
    if (mp._started || mp.onmessage) {
      mp._started = true;
      fire(mp, new MessageEvent('message', { data, ports }));
    } else mp._q.push({ data, ports });
    return;
  }
  let data, ports = [];
  if (raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, '__pm_x') && raw.__pm_x === 1) {
    data = pmUnwrap(raw.d);
    ports = makeRecvPorts(raw.p, fromFrame);
  } else {
    data = pmDecode(payloadJson);
  }
  const myFid = $.frame(1);
  let src = null;
  if (fromFrame === myFid) src = W;
  else if (frameWins && frameWins.has(fromFrame)) src = frameWins.get(fromFrame);
  else if (myFid > 0 && fromFrame === _childParentFid) src = parentCrossProxy || getCrossProxy(_childParentFid, true);
  else if (myFid > 0 && fromFrame === 0) src = topCrossProxy || getCrossProxy(0, true);
  else src = getCrossProxy(fromFrame, false);
  if (toFrame === myFid) {
    fire(W, new MessageEvent('message', { data, origin: senderOrigin, source: src, ports }));
  } else if (frameWins && frameWins.has(toFrame)) {
    const fw = frameWins.get(toFrame), prev = activeFrameWin;
    activeFrameWin = fw;
    try { fire(fw, new MessageEvent('message', { data, origin: senderOrigin, source: src, ports })); } finally { activeFrameWin = prev; }
  }
};
const initChildFrame = (opaque, parentFid) => {
  const pfid = typeof parentFid === 'number' && parentFid > 0 ? parentFid : $.frame(13);
  _childParentFid = pfid;
  parentCrossProxy = getCrossProxy(pfid, true);
  topCrossProxy = pfid === 0 ? parentCrossProxy : getCrossProxy(0, true);
  def(W, { parent: parentCrossProxy, top: topCrossProxy, frames: getFramesProxy() });
  Object.defineProperty(W, 'length', { get: () => $.frame(10, $.frame(1)), configurable: true });
  if (opaque) {
    const deny = what => () => { throw new DOMException(`Failed to access '${what}': The document is sandboxed and lacks the 'allow-same-origin' flag.`, 'SecurityError'); };
    Object.defineProperty(W, 'origin', { get: () => 'null', configurable: true });
    for (const k of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(W, k, { get: deny(k), configurable: true });
    const dc = deny('cookie');
    Object.defineProperty(Document.prototype, 'cookie', { get: dc, set: dc, configurable: true });
  }
};
// ---- Lazy Cooperative Web Workers & BroadcastChannel ----
const workerMap = new Map();
let nextWorkerId = 1;
class Worker extends EventTarget {
  constructor(scriptURL, opts = {}) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Worker': 1 argument required");
    super();
    const type = opts && opts.type !== undefined ? String(opts.type) : 'classic';
    if (type !== 'classic' && type !== 'module') throw new TypeError(`Failed to construct 'Worker': The provided value '${type}' is not a valid enum value of type WorkerType.`);
    const name = opts && opts.name !== undefined ? String(opts.name) : '';
    const baseUri = _inWorker ? $.url() : (activeFrameWin && activeFrameWin._doc ? activeFrameWin._doc.baseURI : document.baseURI);
    const ownerFid = _inWorker ? 0 : (activeFrameWin && activeFrameWin._fid ? activeFrameWin._fid : 0);
    let u;
    try { u = new URL(String(scriptURL), baseUri); } catch { throw new DOMException(`Failed to construct 'Worker': Invalid URL '${scriptURL}'.`, 'SyntaxError'); }
    const isBlob = u.protocol === 'blob:';
    const orig = _inWorker ? (_workerOrigin || (new URL($.url()).origin)) : (activeFrameWin && activeFrameWin.origin ? activeFrameWin.origin : $.frame(4));
    if (!isBlob && u.protocol !== 'http:' && u.protocol !== 'https:') throw new DOMException(`Failed to construct 'Worker': Script at '${u.href}' cannot be accessed from origin '${orig}'.`, 'SecurityError');
    if (!isBlob && (u.origin !== orig || orig === 'null')) throw new DOMException(`Failed to construct 'Worker': Script at '${u.href}' cannot be accessed from origin '${orig}'.`, 'SecurityError');
    const inlineSrc = isBlob ? readBlobUrl(u.href) : null;
    if (isBlob && inlineSrc === null) {
      if (u.origin !== orig || orig === 'null') throw new DOMException(`Failed to construct 'Worker': Script at '${u.href}' cannot be accessed from origin '${orig}'.`, 'SecurityError');
      throw new DOMException(`Failed to construct 'Worker': Unknown blob URL '${u.href}'.`, 'NetworkError');
    }
    const id = nextWorkerId++;
    def(this, { _id: id, _term: false });
    workerMap.set(id, this);
    const ok = $.worker(0, id, u.href, type === 'module', name, inlineSrc, snapshotBlobs(), ownerFid);
    if (ok === false) {
      workerMap.delete(id);
      this._term = true;
      throw new DOMException('Nested workers are not supported.', 'NotSupportedError');
    }
  }
  postMessage(data, transfer) {
    void transfer;
    if (this._term) return;
    $.worker(1, this._id, pmEncode(data));
  }
  terminate() {
    if (this._term) return;
    this._term = true;
    workerMap.delete(this._id);
    $.worker(2, this._id);
  }
  get [Symbol.toStringTag]() { return 'Worker'; }
}
handlers(Worker.prototype, ['message', 'messageerror', 'error']);

class WorkerGlobalScope extends EventTarget {
  get [Symbol.toStringTag]() { return 'WorkerGlobalScope'; }
}
class DedicatedWorkerGlobalScope extends WorkerGlobalScope {
  get [Symbol.toStringTag]() { return 'DedicatedWorkerGlobalScope'; }
}
class ServiceWorkerGlobalScope extends WorkerGlobalScope {
  get [Symbol.toStringTag]() { return 'ServiceWorkerGlobalScope'; }
}
class WorkerNavigator extends W.Navigator {
  get [Symbol.toStringTag]() { return 'WorkerNavigator'; }
}
class SharedWorker extends EventTarget {
  constructor(url, opts) {
    super();
    const o = typeof opts === 'string' ? { name: opts } : (opts || {});
    const type = o.type === undefined ? 'classic' : String(o.type);
    const name = o.name === undefined ? '' : String(o.name);
    const baseUri = _inWorker ? $.url() : (activeFrameWin && activeFrameWin._doc ? activeFrameWin._doc.baseURI : document.baseURI);
    const ownerFid = _inWorker ? 0 : (activeFrameWin && activeFrameWin._fid ? activeFrameWin._fid : 0);
    let u;
    try { u = new URL(String(url), baseUri); } catch { throw new DOMException(`Failed to construct 'SharedWorker': Invalid URL '${url}'.`, 'SyntaxError'); }
    const isBlob = u.protocol === 'blob:';
    const orig = _inWorker ? (_workerOrigin || (new URL($.url()).origin)) : (activeFrameWin && activeFrameWin.origin ? activeFrameWin.origin : $.frame(4));
    const inlineSrc = isBlob ? readBlobUrl(u.href) : null;
    const mc = new MessageChannel();
    const id = nextWorkerId++;
    def(this, { _id: id, _term: false, _shared: true, _peerPort: mc.port2, _url: u.href, _opts: opts, port: mc.port1 });
    mc.port1.start();
    mc.port2.start();
    mc.port2.addEventListener('message', ev => { if (!this._term) $.worker(1, id, pmEncode(ev.data)); });
    workerMap.set(id, this);
    $.worker(0, id, u.href, type === 'module', name, inlineSrc, snapshotBlobs(), ((ownerFid | 0) | 0x80000000) >>> 0);
  }
  get [Symbol.toStringTag]() { return 'SharedWorker'; }
}
handlers(SharedWorker.prototype, ['error']);

// ---- Cache Storage API (`caches`, `CacheStorage`, `Cache`) backed by host `$.plat(456)` ----
const _cacheKey = req => {
  const u = req instanceof Request ? req.url : new URL(String(req), $.url()).href;
  return u;
};
const _cacheEntryToRes = e => {
  let hdrs = [];
  try { hdrs = JSON.parse(e[2] || '[]'); } catch {}
  const r = new Response(e[3], { status: e[0], statusText: e[1], headers: hdrs });
  def(r, { _url: e[4] || '' });
  return r;
};
class Cache {
  constructor(name) { def(this, { _name: name }); }
  put(req, res) {
    const key = _cacheKey(req);
    const cloned = res && typeof res.clone === 'function' ? res.clone() : res;
    if (!cloned || typeof cloned.arrayBuffer !== 'function') return Promise.reject(new TypeError('Invalid Response'));
    const hdrs = [];
    if (cloned.headers && typeof cloned.headers.forEach === 'function') cloned.headers.forEach((v, k) => hdrs.push([k, v]));
    const st = cloned.status, stt = cloned.statusText || '';
    return cloned.arrayBuffer().then(ab => {
      $.plat(456, 1, this._name, key, st, stt, JSON.stringify(hdrs), ab);
    });
  }
  add(req) {
    const r = req instanceof Request ? req : new Request(req);
    return fetch(r).then(res => {
      if (!res.ok) throw new TypeError(`Request failed (${res.status})`);
      return this.put(r, res);
    });
  }
  addAll(reqs) { return Promise.all([...reqs].map(r => this.add(r))); }
  match(req, opts) {
    const key = _cacheKey(req);
    const e = $.plat(456, 2, this._name, key, !!(opts && opts.ignoreSearch), ArrayBuffer.prototype);
    return Promise.resolve(e ? _cacheEntryToRes(e) : undefined);
  }
  matchAll(req, opts) {
    if (req === undefined) {
      const list = $.plat(456, 3, this._name, ArrayBuffer.prototype) || [];
      return Promise.resolve(list.map(_cacheEntryToRes));
    }
    return this.match(req, opts).then(r => r ? [r] : []);
  }
  delete(req) { return Promise.resolve(!!$.plat(456, 4, this._name, _cacheKey(req))); }
  keys() { const list = $.plat(456, 5, this._name) || []; return Promise.resolve(list.map(u => new Request(u))); }
  get [Symbol.toStringTag]() { return 'Cache'; }
}
class CacheStorage {
  open(name) {
    const k = String(name);
    $.plat(456, 0, k);
    return Promise.resolve(new Cache(k));
  }
  has(name) { return Promise.resolve(!!$.plat(456, 6, String(name))); }
  delete(name) { return Promise.resolve(!!$.plat(456, 7, String(name))); }
  keys() { return Promise.resolve($.plat(456, 8) || []); }
  match(req, opts) {
    const cn = (opts && opts.cacheName) ? String(opts.cacheName) : '';
    const e = $.plat(456, 2, cn, _cacheKey(req), !!(opts && opts.ignoreSearch), ArrayBuffer.prototype);
    return Promise.resolve(e ? _cacheEntryToRes(e) : undefined);
  }
  get [Symbol.toStringTag]() { return 'CacheStorage'; }
}
const _cachesInst = new CacheStorage();

// ---- Service Worker Events & Scope ----
class ExtendableEvent extends Event {
  constructor(type, init) { super(type, init); def(this, { _wait: [] }); }
  waitUntil(p) { this._wait.push(Promise.resolve(p)); }
  get [Symbol.toStringTag]() { return 'ExtendableEvent'; }
}
class FetchEvent extends ExtendableEvent {
  constructor(type, init = {}) {
    super(type, init);
    def(this, {
      request: init.request,
      clientId: init.clientId || '',
      resultingClientId: init.resultingClientId || '',
      preloadResponse: Promise.resolve(undefined),
      handled: Promise.resolve(undefined),
      _responded: false,
      _respPromise: null,
    });
  }
  respondWith(p) {
    if (this._responded) throw new DOMException("Failed to execute 'respondWith' on 'FetchEvent': The fetch event has already been responded to.", 'InvalidStateError');
    this._responded = true;
    this._respPromise = Promise.resolve(p);
  }
  get [Symbol.toStringTag]() { return 'FetchEvent'; }
}
class ServiceWorker extends EventTarget {
  constructor(wid, scriptURL, state) {
    super();
    def(this, { _wid: wid, scriptURL: String(scriptURL || ''), state: String(state || 'activated') });
  }
  postMessage(data, transfer) { void transfer; $.worker(13, this._wid, pmEncode(data)); }
  get [Symbol.toStringTag]() { return 'ServiceWorker'; }
}
handlers(ServiceWorker.prototype, ['statechange', 'error']);

const _swPendingReqs = new Map();
let _swReqSeq = 1;
const _swRegsByScope = new Map();
let _swContainerInst = null;

class ServiceWorkerRegistration extends EventTarget {
  constructor(scope, sw) {
    super();
    def(this, {
      scope: String(scope || ''),
      installing: null,
      waiting: null,
      active: sw || null,
      updateViaCache: 'imports',
      navigationPreload: {
        enable: () => Promise.resolve(),
        disable: () => Promise.resolve(),
        setHeaderValue: () => Promise.resolve(),
        getState: () => Promise.resolve({ enabled: false, headerValue: 'true' }),
      },
    });
  }
  update() {
    const id = _swReqSeq++;
    return new Promise((resolve, reject) => {
      _swPendingReqs.set(id, { resolve, reject, kind: 'update', scope: this.scope, reg: this });
      $.worker(11, id, this.scope);
    });
  }
  unregister() {
    const id = _swReqSeq++;
    return new Promise((resolve, reject) => {
      _swPendingReqs.set(id, { resolve, reject, kind: 'unregister', scope: this.scope, reg: this });
      $.worker(12, id, this.scope);
    });
  }
  get [Symbol.toStringTag]() { return 'ServiceWorkerRegistration'; }
}
handlers(ServiceWorkerRegistration.prototype, ['updatefound']);

const _swMakeClient = (id, url) => ({
  id: String(id),
  url: String(url),
  type: 'window',
  frameType: 'top-level',
  visibilityState: 'visible',
  focused: false,
  postMessage(data, transfer) { void transfer; $.worker(17, String(id), pmEncode(data)); },
});

const initSwScope = (wid, scope, orig) => {
  initWorkerScope(wid, '', false, orig);
  Object.setPrototypeOf(W, ServiceWorkerGlobalScope.prototype);
  const swObj = new ServiceWorker(wid, $.url(), 'parsed');
  const reg = new ServiceWorkerRegistration(scope, null);
  def(W, {
    ServiceWorkerGlobalScope, ServiceWorkerRegistration, ServiceWorker, ExtendableEvent, FetchEvent, CacheStorage, Cache,
    caches: _cachesInst,
    registration: reg,
    _swSelfObj: swObj,
    skipWaiting() { $.worker(14); return Promise.resolve(); },
    clients: {
      claim() { $.worker(15); return Promise.resolve(); },
      get(id) {
        const flat = $.worker(16);
        const want = String(id || '');
        for (let i = 0; i + 1 < flat.length; i += 2) {
          if (flat[i] === want) return Promise.resolve(_swMakeClient(flat[i], flat[i + 1]));
        }
        return Promise.resolve(undefined);
      },
      matchAll(opts) {
        void opts;
        const flat = $.worker(16);
        const out = [];
        for (let i = 0; i + 1 < flat.length; i += 2) out.push(_swMakeClient(flat[i], flat[i + 1]));
        return Promise.resolve(out);
      },
      openWindow() { return Promise.resolve(null); },
    },
  });
  handlers(W, ['install', 'activate', 'fetch', 'message', 'messageerror', 'error', 'rejectionhandled', 'unhandledrejection']);
};

const swSetRegState = stateStr => {
  const reg = W.registration, sw = W._swSelfObj;
  if (!reg || !sw) return;
  sw.state = String(stateStr || '');
  reg.installing = stateStr === 'installing' ? sw : null;
  reg.waiting = stateStr === 'installed' ? sw : null;
  reg.active = (stateStr === 'activating' || stateStr === 'activated') ? sw : null;
};

const swDispatchLifecycle = phase => {
  const evName = phase === 1 ? 'install' : 'activate';
  const ev = new ExtendableEvent(evName);
  try { fire(W, ev); } catch (e) { report(e); $.worker(18, phase, 0); return; }
  if (!ev._wait.length) { $.worker(18, phase, 1); return; }
  Promise.all(ev._wait).then(() => $.worker(18, phase, 1), e => { report(e); $.worker(18, phase, 0); });
};

const swDispatchFetch = (seq, metaJson, bodyB64) => {
  let meta;
  try { meta = JSON.parse(String(metaJson || '{}')); } catch { $.worker(19, seq, 0, 0, '', '[]', null); return; }
  const init = { method: meta.m || 'GET', headers: meta.h || [], mode: meta.mode || 'cors', _dest: meta.dest || '' };
  if (bodyB64 && !/^(GET|HEAD)$/.test(init.method)) {
    const raw = atob(String(bodyB64));
    const u8 = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
    init.body = u8.buffer;
  }
  const req = new Request(meta.u, init);
  const ev = new FetchEvent('fetch', { request: req, clientId: meta.cid || '', resultingClientId: meta.rcid || '' });
  try { fire(W, ev); } catch (e) { report(e); $.worker(19, seq, 0, 0, '', '[]', null); return; }
  if (!ev._responded) { $.worker(19, seq, 0, 0, '', '[]', null); return; }
  ev._respPromise.then(res => {
    if (!res || !(res instanceof Response)) {
      $.worker(19, seq, 2, 0, 'ServiceWorker respondWith did not resolve to a Response', '[]', null);
      return;
    }
    const st = res.status || 200;
    const stt = res.statusText || '';
    const hdrs = [];
    if (res.headers && typeof res.headers.forEach === 'function') res.headers.forEach((v, k) => hdrs.push([k, v]));
    const hj = JSON.stringify(hdrs);
    res.arrayBuffer().then(ab => {
      $.worker(19, seq, 1, st, stt, hj, ab);
    }, err => {
      $.worker(19, seq, 2, 0, String(err || 'Failed to read Response body'), '[]', null);
    });
  }, err => {
    $.worker(19, seq, 2, 0, String(err || 'ServiceWorker fetch rejected'), '[]', null);
  });
};

const swOnRegResult = (reqId, ok, payloadJson) => {
  let info = {};
  try { info = JSON.parse(String(payloadJson || '{}')); } catch {}
  const pending = reqId > 0 ? _swPendingReqs.get(reqId) : null;
  if (pending) _swPendingReqs.delete(reqId);
  if (!ok) {
    if (pending) pending.reject(new TypeError(info.error || 'ServiceWorker registration failed'));
    return;
  }
  if (pending && pending.kind === 'unregister') {
    _swRegsByScope.delete(pending.scope);
    pending.resolve(true);
    return;
  }
  const scope = info.scope || (pending ? pending.scope : '');
  let reg = _swRegsByScope.get(scope);
  const sw = new ServiceWorker(info.wid || 0, info.url || '', info.state || 'installing');
  if (!reg) {
    reg = new ServiceWorkerRegistration(scope, null);
    _swRegsByScope.set(scope, reg);
  }
  reg.installing = info.state === 'installing' ? sw : null;
  reg.waiting = info.state === 'installed' ? sw : null;
  reg.active = (info.state === 'activating' || info.state === 'activated') ? sw : reg.active;
  if (pending) pending.resolve(reg);
  if (info.state === 'activated' && _swContainerInst && _swContainerInst._rdyRes) {
    const fn = _swContainerInst._rdyRes;
    _swContainerInst._rdyRes = null;
    fn(reg);
  }
};

const _swSyncFromHost = () => {
  const flat = $.worker(20);
  if (!Array.isArray(flat)) return;
  const seen = new Set();
  for (let i = 0; i + 3 < flat.length; i += 4) {
    const sc = String(flat[i] || ''), url = String(flat[i + 1] || ''), st = String(flat[i + 2] || 'installing'), wid = +flat[i + 3] || 0;
    if (!sc) continue;
    seen.add(sc);
    let reg = _swRegsByScope.get(sc);
    const eff = st === 'parsed' ? 'installing' : st;
    const sw = new ServiceWorker(wid, url, eff);
    if (!reg) { reg = new ServiceWorkerRegistration(sc, null); _swRegsByScope.set(sc, reg); }
    reg.installing = eff === 'installing' ? sw : null;
    reg.waiting = eff === 'installed' ? sw : null;
    reg.active = (eff === 'activating' || eff === 'activated') ? sw : null;
  }
  for (const sc of [..._swRegsByScope.keys()]) {
    if (!seen.has(sc)) _swRegsByScope.delete(sc);
  }
};

const swSetController = (wid, scriptUrl, scope, fireEv) => {
  const c = _swContainerInst || (W.navigator && W.navigator.serviceWorker);
  if (!c) return;
  const sw = wid > 0 ? new ServiceWorker(wid, scriptUrl, 'activated') : null;
  c.controller = sw;
  if (scope && sw) {
    let reg = _swRegsByScope.get(scope);
    if (!reg) { reg = new ServiceWorkerRegistration(scope, sw); _swRegsByScope.set(scope, reg); }
    else { reg.installing = null; reg.waiting = null; reg.active = sw; }
    if (c._rdyRes) { const fn = c._rdyRes; c._rdyRes = null; fn(reg); }
  }
  if (fireEv) fire(c, new Event('controllerchange'));
};

const swOnClientMsg = payloadJson => {
  const c = _swContainerInst || (W.navigator && W.navigator.serviceWorker);
  if (!c) return;
  const data = pmDecode(payloadJson);
  fire(c, new MessageEvent('message', { data, origin: location.origin, source: c.controller }));
};
const WORKER_WINDOW_EXPORTS = [
  'ReadableStream', 'WritableStream', 'TransformStream', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy',
  'XMLHttpRequest', 'XMLHttpRequestEventTarget', 'XMLHttpRequestUpload', 'CloseEvent', 'FileList', 'Lock', 'LockManager',
  'WebSocket', 'EventSource', 'Worker', 'BroadcastChannel', 'MessageChannel', 'MessagePort', 'SecurityPolicyViolationEvent',
  'OffscreenCanvas', 'ImageData', 'CanvasRenderingContext2D', 'Path2D', 'CanvasGradient', 'CanvasPattern', 'TextMetrics',
  'indexedDB', 'IDBFactory', 'IDBDatabase', 'IDBObjectStore', 'IDBIndex', 'IDBTransaction', 'IDBRequest', 'IDBOpenDBRequest', 'IDBCursor', 'IDBCursorWithValue', 'IDBKeyRange', 'IDBVersionChangeEvent',
  'CompressionStream', 'DecompressionStream', 'TextEncoderStream', 'TextDecoderStream', 'URLPattern',
  'FontFace', 'FontFaceSet', 'scheduler', 'TaskController', 'TaskSignal',
  'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceResourceTiming', 'PerformanceObserver', 'PerformanceObserverEntryList',
  'DOMPointReadOnly', 'DOMPoint', 'DOMQuad', 'DOMMatrixReadOnly', 'DOMMatrix', 'SubtleCrypto'
];
let _workerOrigin = '';
let _inWorker = false;
let _sharedHostPort = null;
const initWorkerScope = (wid, name, isMod, orig, isShared) => {
  _inWorker = true;
  if (wid > 0) nextWorkerId = (wid * 256) + 1;
  _workerOrigin = String(orig || '');
  const locUrl = () => $.url();
  const wloc = {};
  for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(wloc, k, { enumerable: true, configurable: true, get() { try { return new URL(locUrl())[k]; } catch { return ''; } } });
  Object.defineProperties(wloc, {
    href: { enumerable: true, configurable: true, get: locUrl },
    origin: { enumerable: true, configurable: true, get: () => _workerOrigin || (new URL(locUrl()).origin) },
    toString: { value: locUrl, configurable: true }
  });
  const winProto = Object.getPrototypeOf(W);
  const lazyProto = winProto ? Object.getPrototypeOf(winProto) : null;
  if (winProto) {
    for (const k of WORKER_WINDOW_EXPORTS) {
      if (k in WorkerGlobalScope.prototype) continue;
      const desc = Object.getOwnPropertyDescriptor(winProto, k);
      if (desc) { Object.defineProperty(WorkerGlobalScope.prototype, k, desc); continue; }
      if (lazyProto && k in lazyProto) {
        Object.defineProperty(WorkerGlobalScope.prototype, k, {
          configurable: true, enumerable: false,
          get() { const v = lazyProto[k]; Object.defineProperty(W, k, { value: v, writable: true, enumerable: false, configurable: true }); return v; },
          set(v) { Object.defineProperty(W, k, { value: v, writable: true, enumerable: false, configurable: true }); }
        });
      }
    }
  }
  for (const k of ['window', 'document', 'localStorage', 'sessionStorage', 'history', 'screen', 'frames', 'parent', 'top', 'frameElement', 'opener']) { try { delete W[k]; } catch {} }
  Object.setPrototypeOf(W, DedicatedWorkerGlobalScope.prototype);
  if (W.navigator) Object.setPrototypeOf(W.navigator, WorkerNavigator.prototype);
  Object.defineProperty(W, 'location', { get: () => wloc, configurable: true, enumerable: true });
  Object.defineProperty(W, 'origin', { get: () => _workerOrigin, configurable: true, enumerable: true });
  def(W, {
    self: W,
    WorkerGlobalScope, DedicatedWorkerGlobalScope, WorkerNavigator,
    name: String(name || ''),
    postMessage(data, transfer) { void transfer; $.worker(3, pmEncode(data)); },
    close() { $.worker(4); },
    importScripts(...urls) {
      if (isMod) throw new DOMException("Failed to execute 'importScripts' on 'WorkerGlobalScope': Module scripts don't support importScripts().", 'TypeError');
      for (const raw of urls) {
        const src = $.worker(5, String(raw));
        (0, eval)(src);
      }
    }
  });
  handlers(W, ['message', 'messageerror', 'error', 'rejectionhandled', 'unhandledrejection']);
  if (isShared) {
    handlers(W, ['connect']);
    const sp = new EventTarget();
    def(sp, {
      postMessage(data, transfer) { void transfer; $.worker(3, pmEncode(data)); },
      start() {},
      close() { $.worker(4); },
    });
    handlers(sp, ['message', 'messageerror']);
    _sharedHostPort = sp;
  }
  void wid;
};
const fireSharedWorkerConnect = () => {
  if (!_sharedHostPort) return;
  fire(W, new MessageEvent('connect', { ports: [_sharedHostPort], source: _sharedHostPort, origin: _workerOrigin }));
};
const onWorkerMsg = (wid, payloadJson) => {
  const w = workerMap.get(wid);
  if (!w || w._term) return;
  const data = pmDecode(payloadJson);
  if (w._shared && w._peerPort) {
    w._peerPort.postMessage(data);
    return;
  }
  fire(w, new MessageEvent('message', { data, origin: '' }));
};
const onWorkerErr = (wid, message) => {
  const w = workerMap.get(wid);
  if (!w || w._term) return;
  fire(w, new W.ErrorEvent('error', { cancelable: true, message: String(message || 'Worker error') }));
};
const deliverToWorker = payloadJson => {
  const data = pmDecode(payloadJson);
  if (_sharedHostPort) {
    fire(_sharedHostPort, new MessageEvent('message', { data, origin: '' }));
    return;
  }
  fire(W, new MessageEvent('message', { data, origin: '' }));
};

let bcRegistry = null;
const bcOrigin = () => _workerOrigin || $.frame(4);
class BroadcastChannel extends EventTarget {
  constructor(name) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'BroadcastChannel': 1 argument required");
    super();
    this.name = String(name);
    const orig = bcOrigin();
    const key = orig + '\0' + this.name;
    def(this, { _k: key, _orig: orig, _fw: activeFrameWin, _closed: false });
    if (!bcRegistry) bcRegistry = new Map();
    let set = bcRegistry.get(key);
    if (!set) { set = new Set(); bcRegistry.set(key, set); }
    set.add(this);
  }
  postMessage(data) {
    if (this._closed) throw new DOMException('Channel is closed', 'InvalidStateError');
    const encoded = pmEncode(data), orig = this._orig, self = this;
    const set = bcRegistry && bcRegistry.get(this._k);
    if (set) {
      for (const peer of [...set]) {
        if (peer === self || peer._closed) continue;
        setTimeout(() => {
          if (peer._closed) return;
          const prev = activeFrameWin;
          if (peer._fw) activeFrameWin = peer._fw;
          try { fire(peer, new MessageEvent('message', { data: pmDecode(encoded), origin: orig })); }
          finally { activeFrameWin = prev; }
        }, 0);
      }
    }
    if (orig && orig !== 'null') {
      $.frame(12, this.name, encoded);
    }
  }
  close() {
    if (this._closed) return;
    this._closed = true;
    const set = bcRegistry && bcRegistry.get(this._k);
    if (set) { set.delete(this); if (set.size === 0) bcRegistry.delete(this._k); }
  }
  get [Symbol.toStringTag]() { return 'BroadcastChannel'; }
}
handlers(BroadcastChannel.prototype, ['message', 'messageerror']);
const onBroadcastMsg = (channel, senderOrig, payloadJson) => {
  if (!bcRegistry || !senderOrig || senderOrig === 'null') return;
  const set = bcRegistry.get(senderOrig + '\0' + String(channel));
  if (!set) return;
  for (const peer of [...set]) {
    if (peer._closed) continue;
    const prev = activeFrameWin;
    if (peer._fw) activeFrameWin = peer._fw;
    try { fire(peer, new MessageEvent('message', { data: pmDecode(payloadJson), origin: senderOrig })); }
    finally { activeFrameWin = prev; }
  }
};

class MessagePort extends EventTarget {
  constructor() { super(); def(this, { _peer: null, _closed: false, _started: false, _q: [] }); }
  start() {
    if (this._started || this._closed) return;
    this._started = true;
    const q = this._q.splice(0);
    for (const item of q) setTimeout(() => { if (!this._closed) fire(this, new MessageEvent('message', { data: item.data, ports: item.ports || [] })); }, 0);
  }
  close() {
    this._closed = true; this._q.length = 0;
    if (xportMap && this._rpid && this._rfid !== undefined) xportMap.delete(`${this._rfid}\0${this._rpid}`);
  }
  postMessage(data, transfer) {
    if (this._closed) return;
    const ports = extractPorts(null, transfer);
    if (this._rfid !== undefined && this._rpid) {
      const fromId = activeFrameWin ? activeFrameWin._fid : $.frame(1);
      const env = JSON.stringify({ __pm_p: this._rpid, d: pmWrap(data, new Set()), p: bindCrossPorts(ports, this._rfid) });
      $.frame(6, fromId, this._rfid, '*', env);
      return;
    }
    const peer = this._peer;
    if (!peer || peer._closed) return;
    const cloned = pmDecode(pmEncode(data));
    if (peer._started || peer.onmessage) {
      peer._started = true;
      setTimeout(() => { if (!peer._closed) fire(peer, new MessageEvent('message', { data: cloned, ports })); }, 0);
    } else peer._q.push({ data: cloned, ports });
  }
  get [Symbol.toStringTag]() { return 'MessagePort'; }
}
handlers(MessagePort.prototype, ['message', 'messageerror']);
{ const d = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage'); if (d && d.set) Object.defineProperty(MessagePort.prototype, 'onmessage', { enumerable: true, configurable: true, get: d.get, set(v) { d.set.call(this, v); if (typeof v === 'function' && !this._started) this.start(); } }); }
class MessageChannel {
  constructor() {
    this.port1 = new MessagePort();
    this.port2 = new MessagePort();
    def(this.port1, { _peer: this.port2 });
    def(this.port2, { _peer: this.port1 });
  }
  get [Symbol.toStringTag]() { return 'MessageChannel'; }
}

const ext = (op, a, b, c, d, e, f) => {
  if (op === 0) onWs(a, b, c, d, e);
  else if (op === 1) onSse(a, b, c, d, e, f);
  else if (op === 2) return initSameOriginFrame(a, b, c);
  else if (op === 3) runFrameScript(a, b, c, d, e);
  else if (op === 4) frameReady(a, b);
  else if (op === 6) onPostMessage(a, b, c, d);
  else if (op === 7) initChildFrame(a, b);
  else if (op === 8) initWorkerScope(a, b, c, d, e);
  else if (op === 9) onWorkerMsg(a, b);
  else if (op === 10) onWorkerErr(a, b);
  else if (op === 11) deliverToWorker(a);
  else if (op === 12) onBroadcastMsg(a, b, c);
  else if (op === 16) fireSharedWorkerConnect();
  else if (op === 13) {
    const fw = frameWins && frameWins.get(a);
    if (fw && typeof b === 'string' && b) {
      const fn = function (payload) {
        if (arguments.length !== 1 || typeof payload !== 'string') {
          throw new TypeError('binding should be called with a single string argument');
        }
        $.plat(453, b, payload, a);
      };
      Object.defineProperty(fw, b, { value: fn, writable: true, configurable: true, enumerable: true });
    }
  } else if (op === 14) {
    const prevFid = activeFrameWin ? activeFrameWin._fid : 0;
    if (a > 0) {
      const fw = frameWins && frameWins.get(a);
      activeFrameWin = fw || null;
      if (fw && b >= 0) def(fw._doc, { _cs: wrap(b) });
    } else {
      if (activeFrameWin && b === -2) def(activeFrameWin._doc, { _cs: null });
      activeFrameWin = null;
    }
    return prevFid;
  } else if (op === 15) {
    const oldFw = (frameWins && frameWins.get(a)) || (subWins && subWins.get(b));
    if (oldFw) {
      if (oldFw._ts) { for (const tid of oldFw._ts) clearTimeout(tid); oldFw._ts.clear(); }
      if (oldFw._is) { for (const tid of oldFw._is) clearInterval(tid); oldFw._is.clear(); }
      if (oldFw._rfs) { for (const tid of oldFw._rfs) W.cancelAnimationFrame(tid); oldFw._rfs.clear(); }
      if (activeFrameWin === oldFw) activeFrameWin = null;
    }
    if (obsSet.size > 0) {
      for (const mo of [...obsSet]) {
        mo._t = mo._t.filter(x => (x[0][ID] >>> 22) !== b);
        if (mo._t.length === 0) mo.disconnect();
      }
    }
    if (_activeROs.size > 0) {
      for (const ro of [..._activeROs]) {
        for (const el of [...ro._t]) {
          if ((el[ID] >>> 22) === b) { ro._t.delete(el); ro._p.delete(el); ro._last.delete(el); }
        }
        if (ro._t.size === 0) _activeROs.delete(ro);
      }
    }
    if (document.activeElement && (document.activeElement[ID] >>> 22) === b) focusTo(null);
    if (subDocs) subDocs.delete(b);
    if (subWins) subWins.delete(b);
    if (frameWins) frameWins.delete(a);
    for (const k of [...nodes.keys()]) if ((k >>> 22) === b) nodes.delete(k);
  } else if (op === 20) initSwScope(a, b, c);
  else if (op === 21) swDispatchLifecycle(a);
  else if (op === 22) swDispatchFetch(a, b, c);
  else if (op === 23) swSetRegState(a);
  else if (op === 24) swOnRegResult(a, b, c);
  else if (op === 25) swSetController(a, b, c, d);
  else if (op === 26) swOnClientMsg(a);
};

// ---- Lazy Form Submission, XHR & Observers ----
const sendForm = (f, b) => {
  const doc = f.ownerDocument || document, di = f[ID] >>> 22;
  if (di > 0 && !frameAllowsForm(di)) return;
  const fd = new FormData(f, b);
  const url = new URL((b && b.getAttribute('formaction')) ? new URL(b.getAttribute('formaction'), doc.baseURI).href : f.action), method = ((b && b.getAttribute('formmethod')) || f.method).toLowerCase();
  if (method === 'dialog') { const d = f.closest('dialog'); if (d) d.close(b ? b.value : undefined); return; }
  const pairs = [], flatPairs = []; for (const [k, v] of fd) { const sv = v instanceof Blob ? (v.name || 'blob') : v; pairs.push([k, sv]); flatPairs.push(k, sv); }
  const rawTarget = (b && b.getAttribute('formtarget')) || f.target || '';
  const targetAttr = rawTarget.toLowerCase();
  const goTo = (u, m, body, ct) => {
    if (targetAttr === '_blank') {
      const fid = di > 0 ? fidOfSubDoc(di) : 0;
      $.actOp(2, u, '_blank', '', (fid << 1) | 0);
      return;
    }
    if (rawTarget && targetAttr !== '_self' && targetAttr !== '_parent' && targetAttr !== '_top') {
      const fl = $.frame(9);
      for (let i = 0; i < fl.length; i += 7) {
        if (fl[i + 4] === rawTarget) { $.frame(7, fl[i], u, m, body, ct); return; }
      }
    }
    if (di > 0) navSubDoc(di, u, m, body, ct);
    else $.navigate(u, false, m, body, ct, true);
  };
  const acceptCs = f.getAttribute('accept-charset') || '';
  const docCs = doc.characterSet || 'UTF-8';
  const encodeForm = () => (acceptCs || (docCs && docCs !== 'UTF-8')) ? $.encOp(3, flatPairs, acceptCs, docCs) : new URLSearchParams(pairs).toString();
  if (method === 'get') { const q = encodeForm(); url.search = q ? '?' + q : ''; goTo(url.href, 'GET', '', ''); return; }
  if (f.enctype === 'multipart/form-data') { const m = multipart(fd); goTo(url.href, 'POST', $.abIs(m.body) ? new TextDecoder().decode(m.body) : m.body, m.type); return; }
  goTo(url.href, 'POST', encodeForm(), 'application/x-www-form-urlencoded');
};
class XMLHttpRequestEventTarget extends EventTarget {}
handlers(XMLHttpRequestEventTarget.prototype, ['loadstart', 'progress', 'abort', 'error', 'load', 'timeout', 'loadend']);
class XMLHttpRequestUpload extends XMLHttpRequestEventTarget {
  get [Symbol.toStringTag]() { return 'XMLHttpRequestUpload'; }
}
class XMLHttpRequest extends XMLHttpRequestEventTarget {
  constructor() { super(); def(this, { _h: new Headers(), _r: null, _raw: null, _om: '', _id: 0, _rs: 0, _st: 0, _stt: '', _rt: '', _rtype: '', _rurl: '', _to: 0, _wc: false, _up: new XMLHttpRequestUpload() }); }
  get readyState() { return this._rs; }
  get status() { return this._st; }
  get statusText() { return this._stt; }
  get responseText() { return this._rt; }
  get responseURL() { return this._rurl; }
  get responseType() { return this._rtype; } set responseType(v) { this._rtype = String(v); }
  get timeout() { return this._to; } set timeout(v) { this._to = Number(v) || 0; }
  get withCredentials() { return this._wc; } set withCredentials(v) { this._wc = !!v; }
  get upload() { return this._up; }
  open(m, u, async = true) { def(this, { _q: { m: String(m).toUpperCase(), u: new _URL(u, document.baseURI).href, async: async !== false } }); this._s(1); } setRequestHeader(k, v) { this._h.append(k, v); }
  overrideMimeType(m) { if (this._rs === 3 || this._rs === 4) throw new DOMException("Failed to execute 'overrideMimeType' on 'XMLHttpRequest': MIME type cannot be overridden when the state is LOADING or DONE.", 'InvalidStateError'); this._om = String(m); }
  _s(n) { this._rs = n; fire(this, new Event('readystatechange')); }
  send(b) {
    const o = { method: this._q.m, headers: this._h, credentials: this._wc ? 'include' : 'same-origin' };
    const hasBody = b !== undefined && b !== null && !/^(GET|HEAD)$/.test(o.method);
    if (hasBody) o.body = b;
    let totalBytes = 0;
    if (hasBody) {
      if (typeof b === 'string') totalBytes = new W.TextEncoder().encode(b).byteLength;
      else if (b instanceof W.Blob) totalBytes = b.size;
      else if ($.abIs(b) || $.taKind(b) >= 0) totalBytes = b.byteLength;
    }
    const end = t => {
      if (hasBody) {
        const upEv = { lengthComputable: true, loaded: t === 'load' ? totalBytes : 0, total: totalBytes };
        if (t === 'load') fire(this._up, new ProgressEvent('progress', upEv));
        fire(this._up, new ProgressEvent(t, upEv));
        fire(this._up, new ProgressEvent('loadend', upEv));
      }
      fire(this, new ProgressEvent(t));
      fire(this, new ProgressEvent('loadend'));
    };
    const xfid = activeFrameWin && activeFrameWin._fid ? activeFrameWin._fid : 0;
    fire(this, new ProgressEvent('loadstart'));
    if (hasBody) fire(this._up, new ProgressEvent('loadstart', { lengthComputable: true, loaded: 0, total: totalBytes }));
    if (this._q.async === false) {
      const id = start(new Request(this._q.u, o), () => {}, true, xfid);
      def(this, { _id: id });
      if (id) {
        const res = $.actOp(22, id);
        calls.delete(id);
        if (Array.isArray(res)) {
          const [st, stt, rurl, hdrs, body, err, raw] = res;
          if (err) { this._s(4); end('error'); throw new DOMException("Failed to execute 'send' on 'XMLHttpRequest': Failed to load '" + this._q.u + "'.", 'NetworkError'); }
          if (raw && $.abIs(raw)) Object.setPrototypeOf(raw, ArrayBuffer.prototype);
          this._st = st; this._stt = stt || ''; this._rurl = rurl || '';
          def(this, { _r: hdrs || [], _raw: raw || null });
          this._s(2);
          const rct = this.getResponseHeader('content-type') || '';
          this._rt = (raw || this._om) ? $.encOp(4, raw || body, this._om, rct) : (body || '');
          this._s(3); this._s(4); end('load');
          return;
        }
      }
      this._s(4); end('error'); return;
    }
    def(this, { _id: start(new Request(this._q.u, o), x => { if (this._to) clear(this._t, 0); if (x.error) { this._s(4); return end('error'); } this._st = x.status; this._stt = x.text || ''; this._rurl = x.url; def(this, { _r: x.headers, _raw: x.raw || null }); this._s(2); const rct = this.getResponseHeader('content-type') || ''; this._rt = (x.raw || this._om) ? $.encOp(4, x.raw || x.body, this._om, rct) : x.body; this._s(3); this._s(4); end('load'); }, true, xfid) }); if (this._to) def(this, { _t: setTimeout(() => { calls.delete(this._id); $.abort(this._id); this._s(4); end('timeout'); }, this._to) }); }
  abort() { if (this._id && calls.delete(this._id)) { $.abort(this._id); this._s(4); fire(this, new ProgressEvent('abort')); fire(this, new ProgressEvent('loadend')); } this._rs = 0; }
  get response() { return this._rtype === 'json' ? (() => { try { return JSON.parse(this._rt); } catch { return null; } })() : this._rtype === 'arraybuffer' ? (this._raw ? this._raw.slice(0) : $.utf8Buf(this._rt, ArrayBuffer.prototype)) : this._rtype === 'blob' ? new Blob([this._raw || this._rt]) : this._rt; } get responseXML() { return null; }
  getResponseHeader(k) { k = String(k).toLowerCase(); const l = this._r || [], v = []; for (let i = 0; i < l.length; i += 2) if (l[i] === k) v.push(l[i + 1]); return v.length ? v.join(', ') : null; } getAllResponseHeaders() { const l = this._r || []; let s = ''; for (let i = 0; i < l.length; i += 2) s += `${l[i]}: ${l[i + 1]}\r\n`; return s; }
}
const XHR_STATES = { UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 };
handlers(XMLHttpRequest.prototype, ['readystatechange', 'load', 'loadend', 'loadstart', 'error', 'abort', 'timeout', 'progress']); def(XMLHttpRequest, XHR_STATES); def(XMLHttpRequest.prototype, XHR_STATES);
const ENTRY_TOK = Symbol('entry');
class MutationRecord {
  constructor(tok, rec) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _r: rec });
  }
  get type() { return this._r.type; }
  get target() { return this._r.target; }
  get addedNodes() { return this._r.addedNodes; }
  get removedNodes() { return this._r.removedNodes; }
  get previousSibling() { return this._r.previousSibling; }
  get nextSibling() { return this._r.nextSibling; }
  get attributeName() { return this._r.attributeName; }
  get attributeNamespace() { return this._r.attributeNamespace; }
  get oldValue() { return this._r.oldValue; }
  get [Symbol.toStringTag]() { return 'MutationRecord'; }
}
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
        this._q.push(new MutationRecord(ENTRY_TOK, { target, addedNodes: listOf([]), removedNodes: listOf([]), attributeName: null, attributeNamespace: null, previousSibling: null, nextSibling: null, ...r, oldValue: oldVal }));
        if (!this._w) { this._w = true; queueMicrotask(() => { this._w = false; const q = this.takeRecords(); if (q.length) try { this._f(q, this); } catch (e) { report(e); } }); }
        return;
      }
    }
  }
}

// ---- Lazy Observers & Media Queries ----
class IntersectionObserverEntry {
  constructor(init) {
    if (!init || typeof init !== 'object') throw new TypeError("Failed to construct 'IntersectionObserverEntry': 1 argument required.");
    def(this, {
      _e: {
        time: Number(init.time || 0),
        rootBounds: init.rootBounds ?? null,
        boundingClientRect: init.boundingClientRect || rect(),
        intersectionRect: init.intersectionRect || rect(),
        isIntersecting: !!init.isIntersecting,
        intersectionRatio: Number(init.intersectionRatio || 0),
        target: init.target || null
      }
    });
  }
  get time() { return this._e.time; }
  get rootBounds() { return this._e.rootBounds; }
  get boundingClientRect() { return this._e.boundingClientRect; }
  get intersectionRect() { return this._e.intersectionRect; }
  get isIntersecting() { return this._e.isIntersecting; }
  get intersectionRatio() { return this._e.intersectionRatio; }
  get target() { return this._e.target; }
  get [Symbol.toStringTag]() { return 'IntersectionObserverEntry'; }
}
class IntersectionObserver {
  constructor(f, o = {}) {
    if (typeof f !== 'function') throw new TypeError("Failed to construct 'IntersectionObserver': parameter 1 is not of type 'Function'.");
    const rawT = o && o.threshold !== undefined ? (Array.isArray(o.threshold) || typeof o.threshold[Symbol.iterator] === 'function' ? [...o.threshold] : [o.threshold]) : [0];
    const thresholds = rawT.map(Number).sort((a, b) => a - b);
    for (const t of thresholds) if (isNaN(t) || t < 0 || t > 1) throw new RangeError('Thresholds must be in the range [0, 1].');
    const rmRaw = (o && o.rootMargin !== undefined) ? String(o.rootMargin).trim() : '';
    const rmParts = rmRaw ? rmRaw.split(/\s+/) : ['0px'];
    if (rmParts.length > 4) throw new DOMException("Failed to construct 'IntersectionObserver': rootMargin must be specified in pixels or percent.", 'SyntaxError');
    const rmVals = rmParts.map(p => {
      if (p === '0' || p === '-0' || p === '+0') return [0, 'px'];
      const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%)$/.exec(p);
      if (!m) throw new DOMException("Failed to construct 'IntersectionObserver': rootMargin must be specified in pixels or percent.", 'SyntaxError');
      return [Number(m[1]), m[2]];
    });
    const mg = [rmVals[0], rmVals[1] || rmVals[0], rmVals[2] || rmVals[0], rmVals[3] || rmVals[1] || rmVals[0]];
    def(this, { _f: f, _t: new Set(), _p: new Set(), _prev: new Map(), _tm: 0, _mg: mg });
    this.root = (o && o.root) || null;
    this.rootMargin = mg.map(x => x[0] + x[1]).join(' ');
    this.thresholds = Object.freeze(thresholds);
  }
  _entry(e) {
    const vis = e.isConnected && $.visible(e[ID]), br = e.getBoundingClientRect(), vw = getView()[0], vh = getView()[1];
    const rb = this.root && this.root.getBoundingClientRect ? this.root.getBoundingClientRect() : new DOMRectReadOnly(0, 0, vw, vh);
    if (!vis) return new IntersectionObserverEntry({ target: e, isIntersecting: false, intersectionRatio: 0, boundingClientRect: br, intersectionRect: rect(), rootBounds: rb, time: $.now() - $.started() });
    const mg = this._mg;
    const mt = mg[0][1] === '%' ? rb.height * mg[0][0] / 100 : mg[0][0];
    const mr = mg[1][1] === '%' ? rb.width  * mg[1][0] / 100 : mg[1][0];
    const mb = mg[2][1] === '%' ? rb.height * mg[2][0] / 100 : mg[2][0];
    const ml = mg[3][1] === '%' ? rb.width  * mg[3][0] / 100 : mg[3][0];
    const rl = rb.left - ml, rt = rb.top - mt, rr = rb.right + mr, rbot = rb.bottom + mb;
    const il = Math.max(br.left, rl), it = Math.max(br.top, rt), ir = Math.min(br.right, rr), ib = Math.min(br.bottom, rbot);
    const iw = ir - il, ih = ib - it;
    const hit = iw >= 0 && ih >= 0 && (iw > 0 || ih > 0 || (br.width === 0 && br.height === 0 && br.left >= rl && br.left <= rr && br.top >= rt && br.top <= rbot));
    const area = br.width * br.height;
    const ratio = !hit ? 0 : (area > 0 ? Math.min(1, Math.max(0, (iw * ih) / area)) : 1);
    const irect = hit ? new DOMRectReadOnly(il, it, Math.max(0, iw), Math.max(0, ih)) : rect();
    return new IntersectionObserverEntry({ target: e, isIntersecting: hit, intersectionRatio: ratio, boundingClientRect: br, intersectionRect: irect, rootBounds: rb, time: $.now() - $.started() });
  }
  _schedule() {
    if (!this._tm) this._tm = setTimeout(() => { this._tm = 0; const list = this.takeRecords(); if (list.length) try { this._f(list, this); } catch (x) { report(x); } }, 0);
  }
  observe(e) {
    if (!(e instanceof Element)) throw new TypeError("Failed to execute 'observe' on 'IntersectionObserver': parameter 1 is not of type 'Element'.");
    this._t.add(e); this._p.add(e); _ioSet.add(this);
    this._schedule();
  }
  unobserve(e) { this._t.delete(e); this._p.delete(e); this._prev.delete(e); if (this._t.size === 0) _ioSet.delete(this); }
  disconnect() { this._t.clear(); this._p.clear(); this._prev.clear(); _ioSet.delete(this); if (this._tm) { clear(this._tm, 0); this._tm = 0; } }
  takeRecords() { const out = []; for (const e of this._p) if (this._t.has(e)) { const ent = this._entry(e); this._prev.set(e, ent.isIntersecting); out.push(ent); } this._p.clear(); return out; }
}
const _ioSet = new Set();
const _ioCheck = () => {
  if (_ioSet.size === 0) return;
  for (const io of _ioSet) {
    let any = false;
    for (const el of io._t) {
      const ent = io._entry(el);
      const prev = io._prev.get(el);
      if (prev === undefined || prev !== ent.isIntersecting) { io._p.add(el); any = true; }
    }
    if (any) io._schedule();
  }
};
class ResizeObserverEntry {
  constructor(tok, init) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _e: init });
  }
  get target() { return this._e.target; }
  get contentRect() { return this._e.contentRect; }
  get borderBoxSize() { return this._e.borderBoxSize; }
  get contentBoxSize() { return this._e.contentBoxSize; }
  get devicePixelContentBoxSize() { return this._e.devicePixelContentBoxSize; }
  get [Symbol.toStringTag]() { return 'ResizeObserverEntry'; }
}
const _activeROs = new Set();
let _roTm = 0;
const _flushROs = () => {
  _roTm = 0;
  for (const ro of [..._activeROs]) {
    const out = [];
    for (const el of ro._t) {
      if (!el.isConnected) continue;
      const bs = $.plat(410, el[ID]);
      const bw = bs ? bs[0] : 0, bh = bs ? bs[1] : 0, cw = bs ? bs[2] : 0, ch = bs ? bs[3] : 0, pl = bs ? bs[4] : 0, pt = bs ? bs[5] : 0;
      const prev = ro._last.get(el);
      if (ro._p.has(el) || !prev || prev[0] !== bw || prev[1] !== bh || prev[2] !== cw || prev[3] !== ch) {
        ro._last.set(el, [bw, bh, cw, ch]);
        const borderBox = Object.freeze([{ inlineSize: bw, blockSize: bh }]);
        const contentBox = Object.freeze([{ inlineSize: cw, blockSize: ch }]);
        const contentRect = new DOMRectReadOnly(pl, pt, cw, ch);
        out.push(new ResizeObserverEntry(ENTRY_TOK, { target: el, contentRect, borderBoxSize: borderBox, contentBoxSize: contentBox, devicePixelContentBoxSize: contentBox }));
      }
    }
    ro._p.clear();
    if (out.length) try { ro._f(out, ro); } catch (x) { report(x); }
  }
};
const _scheduleRO = () => {
  if (_activeROs.size > 0 && !_roTm) _roTm = setTimeout(_flushROs, 0);
};
W.addEventListener('resize', _scheduleRO);
class ResizeObserver {
  constructor(f) {
    if (typeof f !== 'function') throw new TypeError("Failed to construct 'ResizeObserver': parameter 1 is not of type 'Function'.");
    def(this, { _f: f, _t: new Set(), _p: new Set(), _last: new Map() });
  }
  observe(e, opts) {
    void opts;
    if (!(e instanceof Element)) throw new TypeError("Failed to execute 'observe' on 'ResizeObserver': parameter 1 is not of type 'Element'.");
    this._t.add(e); this._p.add(e); _activeROs.add(this);
    _scheduleRO();
  }
  unobserve(e) { this._t.delete(e); this._p.delete(e); this._last.delete(e); if (this._t.size === 0) _activeROs.delete(this); }
  disconnect() { this._t.clear(); this._p.clear(); this._last.clear(); _activeROs.delete(this); }
}

// ---- FileList, DataTransfer, DragEvent & ClipboardEvent ----
class FileList {
  constructor(tok, items) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    const arr = Array.isArray(items) ? items : [];
    def(this, { _a: arr });
    for (let i = 0; i < arr.length; i++) Object.defineProperty(this, i, { value: arr[i], enumerable: true, configurable: true, writable: false });
  }
  get length() { return this._a.length; }
  item(i) { const k = Math.trunc(Number(i)); return (k >= 0 && k < this._a.length) ? this._a[k] : null; }
  [Symbol.iterator]() { return this._a[Symbol.iterator](); }
  get [Symbol.toStringTag]() { return 'FileList'; }
}
const makeFileList = arr => new FileList(ENTRY_TOK, arr);
class DataTransferItem {
  constructor(tok, kind, type, val) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _k: kind, _t: String(type || ''), _v: val });
  }
  get kind() { return this._k; }
  get type() { return this._t; }
  getAsFile() { return this._k === 'file' ? this._v : null; }
  getAsString(cb) { if (this._k === 'string' && typeof cb === 'function') setTimeout(() => cb(String(this._v)), 0); }
  webkitGetAsEntry() { return null; }
  get [Symbol.toStringTag]() { return 'DataTransferItem'; }
}
class DataTransferItemList {
  constructor(tok, dt) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _dt: dt, _l: [] });
    return new Proxy(this, {
      get: (t, k) => typeof k === 'string' && /^\d+$/.test(k) ? t._l[+k] : (typeof t[k] === 'function' ? t[k].bind(t) : Reflect.get(t, k, t)),
      has: (t, k) => (typeof k === 'string' && /^\d+$/.test(k) && +k < t._l.length) || (k in t)
    });
  }
  get length() { return this._l.length; }
  add(data, type) {
    if (data instanceof File) {
      const it = new DataTransferItem(ENTRY_TOK, 'file', data.type || '', data);
      this._l.push(it);
      return it;
    }
    if (arguments.length < 2) throw new TypeError("Failed to execute 'add' on 'DataTransferItemList': 2 arguments required for string data.");
    const t = String(type).toLowerCase();
    for (let i = 0; i < this._l.length; i++) {
      if (this._l[i].kind === 'string' && this._l[i].type === t) throw new DOMException(`An item already exists for type '${t}'.`, 'NotSupportedError');
    }
    const it = new DataTransferItem(ENTRY_TOK, 'string', t, String(data));
    this._l.push(it);
    this._dt._d.set(t, String(data));
    return it;
  }
  remove(idx) {
    const i = Math.trunc(Number(idx));
    if (i < 0 || i >= this._l.length) return;
    const [it] = this._l.splice(i, 1);
    if (it && it.kind === 'string') this._dt._d.delete(it.type);
  }
  clear() { this._l.length = 0; this._dt._d.clear(); }
  [Symbol.iterator]() { return this._l[Symbol.iterator](); }
  get [Symbol.toStringTag]() { return 'DataTransferItemList'; }
}
const normDtFmt = f => { const s = String(f).toLowerCase(); return s === 'text' ? 'text/plain' : s === 'url' ? 'text/uri-list' : s; };
class DataTransfer {
  constructor() {
    def(this, { _d: new Map() });
    def(this, { _items: new DataTransferItemList(ENTRY_TOK, this) });
    this.dropEffect = 'none';
    this.effectAllowed = 'uninitialized';
  }
  get items() { return this._items; }
  get files() {
    const fs = [];
    for (const it of this._items._l) if (it.kind === 'file') fs.push(it._v);
    return makeFileList(fs);
  }
  get types() {
    const out = [];
    let hasFile = false;
    for (const it of this._items._l) {
      if (it.kind === 'file') hasFile = true;
      else if (!out.includes(it.type)) out.push(it.type);
    }
    if (hasFile) out.push('Files');
    return Object.freeze(out);
  }
  getData(format) { return this._d.get(normDtFmt(format)) || ''; }
  setData(format, data) {
    const t = normDtFmt(format), val = String(data);
    this._d.set(t, val);
    const list = this._items._l;
    for (let i = 0; i < list.length; i++) if (list[i].kind === 'string' && list[i].type === t) { list.splice(i, 1); break; }
    list.push(new DataTransferItem(ENTRY_TOK, 'string', t, val));
  }
  clearData(format) {
    const list = this._items._l;
    if (format === undefined) {
      this._d.clear();
      for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'string') list.splice(i, 1);
      return;
    }
    const t = normDtFmt(format);
    this._d.delete(t);
    for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'string' && list[i].type === t) list.splice(i, 1);
  }
  setDragImage() {}
  get [Symbol.toStringTag]() { return 'DataTransfer'; }
}
class DragEvent extends W.MouseEvent {
  constructor(type, o = {}) { super(type, o); this.dataTransfer = (o && o.dataTransfer) || null; }
}
class ClipboardEvent extends Event {
  constructor(type, o = {}) { super(type, o); this.clipboardData = (o && o.clipboardData) || null; }
}
// ---- Web Locks API (`navigator.locks`) ----
class Lock {
  constructor(tok, name, mode) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _n: name, _m: mode });
  }
  get name() { return this._n; }
  get mode() { return this._m; }
  get [Symbol.toStringTag]() { return 'Lock'; }
}
class LockManager {
  constructor(tok) {
    if (tok !== ENTRY_TOK) throw new TypeError('Illegal constructor');
    def(this, { _held: new Map(), _pending: [] });
  }
  _canGrant(name, mode) {
    const h = this._held.get(name);
    if (!h || h.length === 0) return true;
    return mode === 'shared' && h.every(x => x.mode === 'shared');
  }
  _drain() {
    for (let i = 0; i < this._pending.length;) {
      const req = this._pending[i];
      if (req.done) { this._pending.splice(i, 1); continue; }
      if (this._canGrant(req.name, req.mode)) {
        this._pending.splice(i, 1);
        this._grant(req);
      } else {
        i++;
      }
    }
  }
  _grant(req) {
    req.done = true;
    const lock = new Lock(ENTRY_TOK, req.name, req.mode);
    const rec = { name: req.name, mode: req.mode, lock };
    let h = this._held.get(req.name);
    if (!h) { h = []; this._held.set(req.name, h); }
    h.push(rec);
    const release = () => {
      const cur = this._held.get(req.name);
      if (cur) {
        const idx = cur.indexOf(rec);
        if (idx >= 0) cur.splice(idx, 1);
        if (cur.length === 0) this._held.delete(req.name);
      }
      this._drain();
    };
    Promise.resolve().then(() => req.cb(lock)).then(
      v => { release(); req.ok(v); },
      e => { release(); req.no(e); }
    );
  }
  request(name, optsOrCb, maybeCb) {
    let opts = {}, cb = optsOrCb;
    if (typeof optsOrCb !== 'function') { opts = optsOrCb || {}; cb = maybeCb; }
    if (typeof cb !== 'function') return Promise.reject(new TypeError("Failed to execute 'request' on 'LockManager': callback must be a function."));
    const lname = String(name);
    if (lname.startsWith('-')) return Promise.reject(new DOMException("Names cannot start with '-'.", 'NotSupportedError'));
    const mode = opts.mode === undefined ? 'exclusive' : String(opts.mode);
    if (mode !== 'exclusive' && mode !== 'shared') return Promise.reject(new TypeError(`Invalid lock mode '${mode}'.`));
    const steal = !!opts.steal, ifAvail = !!opts.ifAvailable, sig = opts.signal;
    if (steal && ifAvail) return Promise.reject(new DOMException("The 'steal' and 'ifAvailable' options cannot be used together.", 'NotSupportedError'));
    if (steal && mode !== 'exclusive') return Promise.reject(new DOMException("The 'steal' option may only be used with 'exclusive' locks.", 'NotSupportedError'));
    if (sig && (steal || ifAvail)) return Promise.reject(new DOMException("The 'signal' option cannot be used with 'steal' or 'ifAvailable'.", 'NotSupportedError'));
    if (sig && sig.aborted) return Promise.reject(sig.reason !== undefined ? sig.reason : new DOMException('The lock request was aborted.', 'AbortError'));
    if (steal) this._held.delete(lname);
    if (ifAvail && !this._canGrant(lname, mode)) return Promise.resolve().then(() => cb(null));
    return new Promise((ok, no) => {
      const req = { name: lname, mode, cb, ok, no, done: false };
      if (sig) {
        const onAbort = () => {
          if (req.done) return;
          req.done = true;
          const idx = this._pending.indexOf(req);
          if (idx >= 0) this._pending.splice(idx, 1);
          no(sig.reason !== undefined ? sig.reason : new DOMException('The lock request was aborted.', 'AbortError'));
        };
        sig.addEventListener('abort', onAbort, { once: true });
      }
      if (this._canGrant(lname, mode)) this._grant(req);
      else this._pending.push(req);
    });
  }
  query() {
    const held = [], pending = [];
    for (const arr of this._held.values()) for (const r of arr) held.push({ name: r.name, mode: r.mode, clientId: 'marrow' });
    for (const r of this._pending) if (!r.done) pending.push({ name: r.name, mode: r.mode, clientId: 'marrow' });
    return Promise.resolve({ held, pending });
  }
  get [Symbol.toStringTag]() { return 'LockManager'; }
}
let _locks = null;
const getLocks = () => _locks || (_locks = new LockManager(ENTRY_TOK));
const MediaQueryListEvent = sub('MediaQueryListEvent', Event, { media: '', matches: false });
class MediaQueryList extends EventTarget {
  constructor(q, m) { super(); this.media = q; this.matches = m; }
  addListener(f) { if (typeof f === 'function') this.addEventListener('change', f); }
  removeListener(f) { if (typeof f === 'function') this.removeEventListener('change', f); }
  get [Symbol.toStringTag]() { return 'MediaQueryList'; }
}
handlers(MediaQueryList.prototype, ['change']);
const _mqls = [];
const evalMedia = raw => {
  const vw = getView()[0], vh = getView()[1];
  const me = $.actOp(15, 0) || ['', '', '', '', '', 1];
  const effMedia = me[0] || 'screen';
  const effCS = me[1] || 'light';
  const effRM = me[2] || 'no-preference';
  const effFC = me[3] || 'none';
  const effPC = me[4] || 'no-preference';
  const effDpr = me[5] > 0 ? me[5] : 1;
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
    if ((m = /^prefers-color-scheme\s*:\s*(\S+)$/.exec(body))) return m[1] === effCS;
    if ((m = /^prefers-reduced-motion\s*:\s*(\S+)$/.exec(body))) return m[1] === effRM;
    if ((m = /^forced-colors\s*:\s*(\S+)$/.exec(body))) return m[1] === effFC;
    if (body === 'forced-colors') return effFC === 'active';
    if ((m = /^prefers-contrast\s*:\s*(\S+)$/.exec(body))) return m[1] === effPC;
    if ((m = /^(?:any-)?hover\s*:\s*(\S+)$/.exec(body))) return m[1] === 'hover';
    if ((m = /^(?:any-)?pointer\s*:\s*(\S+)$/.exec(body))) return m[1] === 'fine';
    if ((m = /^display-mode\s*:\s*(\S+)$/.exec(body))) return m[1] === 'browser';
    if (/^(?:min-)?color(?:\s*:\s*[0-8])?$/.test(body) || /^color-gamut\s*:\s*srgb$/.test(body)) return true;
    if ((m = /^(min-|max-)?resolution\s*:\s*(\d+(?:\.\d+)?)(dppx|dpi|x)$/.exec(body))) {
      const lim = m[3] === 'dpi' ? +m[2] / 96 : +m[2]; return m[1] === 'min-' ? effDpr >= lim : m[1] === 'max-' ? effDpr <= lim : Math.abs(effDpr - lim) < 0.01;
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
      else { const t = s.toLowerCase(); if (t !== 'all' && t !== effMedia) { ok = false; break; } }
    }
    if (neg ? !ok : ok) return true;
  }
  return false;
};
const matchMedia = q => { const s = String(q); const mql = new MediaQueryList(s, evalMedia(s)); if (_mqls.length < 256) _mqls.push(mql); return mql; };
const cdpMediaChanged = () => {
  for (const mql of _mqls) {
    const next = evalMedia(mql.media);
    if (next !== mql.matches) {
      mql.matches = next;
      fire(mql, new MediaQueryListEvent('change', { media: mql.media, matches: next }));
    }
  }
};

// ---- Lazy <dialog>, HTML Popover API, Attr/NamedNodeMap, DOMTokenList.supports & Iterator helpers ----
const ToggleEvent = sub('ToggleEvent', Event, { oldState: '', newState: '' });
class Attr {
  constructor(e, n, v = '') { def(this, { _el: e || null, _n: String(n), _v: String(v) }); }
  get ownerElement() { return this._el; }
  get name() { return this._n; }
  get nodeType() { return 2; }
  _info() { return this._el ? $.hyd(18, this._el[ID], this._n) : null; }
  get namespaceURI() { const i = this._info(); return i ? i[0] : null; }
  get prefix() { const i = this._info(); return i ? i[1] : null; }
  get localName() { const i = this._info(); return i ? i[2] : this._n; }
  get nodeName() { return this._n; }
  get value() { return this._el ? (this._el.getAttribute(this._n) || '') : this._v; }
  set value(v) { v = String(v); if (this._el) this._el.setAttribute(this._n, v); else def(this, { _v: v }); }
  get nodeValue() { return this.value; } set nodeValue(v) { this.value = v; }
  get textContent() { return this.value; } set textContent(v) { this.value = v; }
  get specified() { return true; }
}
const setAttrNode = (el, a) => {
  if (!(a instanceof Attr)) throw new TypeError("Failed to execute 'setAttributeNode' on 'Element': parameter 1 is not of type 'Attr'.");
  const prev = el.hasAttribute(a.name) ? new Attr(null, a.name, el.getAttribute(a.name)) : null;
  const val = a.value;
  el.setAttribute(a.name, val);
  def(a, { _el: el, _v: val });
  return prev;
};
const removeAttrNode = (el, a) => {
  if (!(a instanceof Attr)) throw new TypeError("Failed to execute 'removeAttributeNode' on 'Element': parameter 1 is not of type 'Attr'.");
  if (a.ownerElement !== el || !el.hasAttribute(a.name)) throw new DOMException('The node provided is not owned by this element.', 'NotFoundError');
  const val = el.getAttribute(a.name) || '';
  el.removeAttribute(a.name);
  def(a, { _el: null, _v: val });
  return a;
};
class NamedNodeMap {
  constructor(el) {
    if (!(el instanceof Element)) throw new TypeError('Illegal constructor');
    def(this, { _el: el });
  }
  get length() { return this._el.getAttributeNames().length; }
  item(i) { const ns = this._el.getAttributeNames(), n = ns[Math.trunc(Number(i))]; return n === undefined ? null : new Attr(this._el, n); }
  getNamedItem(n) { return this._el.getAttributeNode(n); }
  getNamedItemNS(ns, n) { void ns; return this._el.getAttributeNode(n); }
  setNamedItem(a) { return this._el.setAttributeNode(a); }
  setNamedItemNS(a) { return this._el.setAttributeNode(a); }
  removeNamedItem(n) { const a = this._el.getAttributeNode(n); if (!a) throw new DOMException(`No attribute named '${n}'.`, 'NotFoundError'); return this._el.removeAttributeNode(a); }
  removeNamedItemNS(ns, n) { void ns; return this.removeNamedItem(n); }
  [Symbol.iterator]() {
    const el = this._el, ns = el.getAttributeNames();
    let i = 0;
    return {
      next() { return i < ns.length ? { value: new Attr(el, ns[i++]), done: false } : { value: undefined, done: true }; },
      [Symbol.iterator]() { return this; }
    };
  }
  get [Symbol.toStringTag]() { return 'NamedNodeMap'; }
}
const makeAttrsMap = el => {
  const api = new NamedNodeMap(el);
  return new Proxy(api, {
    get(t, k, r) {
      if (k in t) return Reflect.get(t, k, t);
      if (typeof k === 'string') {
        if (/^\d+$/.test(k)) { const ns = el.getAttributeNames(), i = +k; return i < ns.length ? new Attr(el, ns[i]) : undefined; }
        const a = el.getAttributeNode(k);
        if (a) return a;
      }
      return undefined;
    },
    has(t, k) {
      if (k in t) return true;
      if (typeof k === 'string') {
        if (/^\d+$/.test(k)) return +k < el.getAttributeNames().length;
        return el.hasAttribute(k);
      }
      return false;
    },
    ownKeys() {
      const ns = el.getAttributeNames(), keys = [];
      for (let i = 0; i < ns.length; i++) keys.push(String(i));
      for (const n of ns) if (!keys.includes(n)) keys.push(n);
      return keys;
    },
    getOwnPropertyDescriptor(t, k) {
      if (typeof k === 'string') {
        if (/^\d+$/.test(k)) { const ns = el.getAttributeNames(), i = +k; if (i < ns.length) return { value: new Attr(el, ns[i]), enumerable: true, configurable: true, writable: false }; }
        else if (el.hasAttribute(k)) return { value: new Attr(el, k), enumerable: false, configurable: true, writable: false };
      }
      return undefined;
    }
  });
};
const tokenSupports = (el, a, t) => {
  const v = String(t).toLowerCase();
  if (a === 'rel' && el.localName === 'link') return /^(alternate|canonical|dns-prefetch|icon|manifest|modulepreload|next|pingback|preconnect|prefetch|preload|prev|search|stylesheet)$/.test(v);
  if (a === 'rel' && (el.localName === 'a' || el.localName === 'area')) return /^(noopener|noreferrer|opener|nofollow|external|tag|bookmark|help|license|next|prev|search)$/.test(v);
  if (a === 'sandbox' && el.localName === 'iframe') return /^(allow-downloads|allow-forms|allow-modals|allow-orientation-lock|allow-pointer-lock|allow-popups|allow-popups-to-escape-sandbox|allow-presentation|allow-same-origin|allow-scripts|allow-top-navigation|allow-top-navigation-by-user-activation|allow-top-navigation-to-custom-protocols)$/.test(v);
  throw new TypeError(`Failed to execute 'supports' on 'DOMTokenList': The '${a}' attribute has no supported tokens.`);
};
let iterInstalled = false;
const iterHelp = proto => {
  if (!iterInstalled) {
    iterInstalled = true;
    def(proto, {
      *map(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) yield fn(v, i++); },
      *filter(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) if (fn(v, i++)) yield v; },
      *take(n) { n = Math.trunc(Number(n)); if (!(n >= 0)) throw new RangeError('limit must be non-negative'); let i = 0; for (const v of this) { if (i++ >= n) break; yield v; } },
      *drop(n) { n = Math.trunc(Number(n)); if (!(n >= 0)) throw new RangeError('limit must be non-negative'); let i = 0; for (const v of this) if (i++ >= n) yield v; },
      *flatMap(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) yield* fn(v, i++); },
      find(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) if (fn(v, i++)) return v; return undefined; },
      some(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) if (fn(v, i++)) return true; return false; },
      every(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) if (!fn(v, i++)) return false; return true; },
      forEach(fn) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let i = 0; for (const v of this) fn(v, i++); },
      reduce(fn, init) { if (typeof fn !== 'function') throw new TypeError('fn is not a function'); let has = arguments.length >= 2, acc = init, i = 0; for (const v of this) { if (!has) { acc = v; has = true; i++; } else acc = fn(acc, v, i++); } if (!has) throw new TypeError('Reduce of empty iterator with no initial value'); return acc; },
      toArray() { return [...this]; }
    });
  }
  return proto;
};
const popoverInvokers = new Map();
let openPopoverCount = 0;
const hasPopovers = () => openPopoverCount > 0;
const dialogShow = (el, modal) => {
  if (modal) {
    if (!el.isConnected) throw new DOMException("Failed to execute 'showModal' on 'HTMLDialogElement': The element is not connected.", 'InvalidStateError');
    if (el.hasAttribute('open')) throw new DOMException("Failed to execute 'showModal' on 'HTMLDialogElement': The element already has an 'open' attribute, and therefore cannot be opened modally.", 'InvalidStateError');
    if ($.topLayer(3, el[ID])) throw new DOMException("Failed to execute 'showModal' on 'HTMLDialogElement': The element is already open as a Popover, and therefore cannot be opened modally.", 'InvalidStateError');
    el.setAttribute('open', '');
    $.topLayer(0, el[ID], true);
    _scheduleRO();
    const af = el.querySelector('[autofocus]');
    focusTo(af || el);
  } else {
    if (el.hasAttribute('open')) return;
    el.setAttribute('open', '');
    $.topLayer(0, el[ID], false);
    _scheduleRO();
  }
};
const dialogClose = (el, rv, hasArg) => {
  if (!el.hasAttribute('open')) return;
  if (hasArg && rv !== undefined) def(el, { _rv: String(rv) });
  $.topLayer(0, el[ID], false);
  el.removeAttribute('open');
  _scheduleRO();
  fire(el, new Event('close'));
};
const dialogRequestClose = (el, rv, hasArg) => {
  if (!el.hasAttribute('open')) return;
  if (!fire(el, new Event('cancel', { cancelable: true }))) return;
  dialogClose(el, rv, hasArg);
};
const popoverAncestor = (el, cand) => {
  if (!cand || cand === el) return false;
  if (cand.contains && cand.contains(el)) return true;
  const inv = popoverInvokers.get(el[ID]);
  return !!(inv && cand.contains && cand.contains(inv));
};
const hideAutoPopoversExcept = (docRootId, keepSet) => {
  const openIds = $.topLayer(4, docRootId);
  for (let i = openIds.length - 1; i >= 0; i--) {
    const pid = openIds[i];
    if (keepSet && keepSet.has(pid)) continue;
    const p = wrap(pid);
    if (p && p.popover === 'auto') popoverHide(p);
  }
};
const popoverShow = (el, opts) => {
  const mode = el.popover;
  if (mode === null) throw new DOMException("Failed to execute 'showPopover' on 'HTMLElement': Not supported on elements that are not popovers.", 'NotSupportedError');
  if (!el.isConnected) throw new DOMException("Failed to execute 'showPopover' on 'HTMLElement': Invalid on disconnected popover elements.", 'InvalidStateError');
  if ($.topLayer(1, el[ID])) throw new DOMException("Failed to execute 'showPopover' on 'HTMLElement': Cannot show a modal dialog as a popover.", 'InvalidStateError');
  if ($.topLayer(3, el[ID])) return;
  const source = opts && opts.source instanceof Element ? opts.source : null;
  if (!fire(el, new ToggleEvent('beforetoggle', { cancelable: true, oldState: 'closed', newState: 'open' }))) return;
  if (!el.isConnected || el.popover === null || $.topLayer(3, el[ID])) return;
  if (source) popoverInvokers.set(el[ID], source);
  const docRoot = (el[ID] >>> 22) << 22;
  if (mode === 'auto') {
    const openIds = $.topLayer(4, docRoot), keep = new Set();
    for (const pid of openIds) {
      const p = wrap(pid);
      if (p && p.popover === 'auto' && popoverAncestor(el, p)) keep.add(pid);
    }
    hideAutoPopoversExcept(docRoot, keep);
  }
  $.topLayer(2, el[ID], true);
  openPopoverCount = $.topLayer(4, docRoot).length;
  fire(el, new ToggleEvent('toggle', { oldState: 'closed', newState: 'open' }));
};
const popoverHide = el => {
  const mode = el.popover;
  if (mode === null && !$.topLayer(3, el[ID])) throw new DOMException("Failed to execute 'hidePopover' on 'HTMLElement': Not supported on elements that are not popovers.", 'NotSupportedError');
  if (!$.topLayer(3, el[ID])) return;
  const docRoot = (el[ID] >>> 22) << 22;
  if (mode === 'auto') {
    const openIds = $.topLayer(4, docRoot), idx = openIds.indexOf(el[ID]);
    if (idx >= 0) {
      for (let i = openIds.length - 1; i > idx; i--) {
        const p = wrap(openIds[i]);
        if (p && p.popover === 'auto') popoverHide(p);
      }
    }
  }
  fire(el, new ToggleEvent('beforetoggle', { cancelable: false, oldState: 'open', newState: 'closed' }));
  $.topLayer(2, el[ID], false);
  popoverInvokers.delete(el[ID]);
  openPopoverCount = $.topLayer(4, docRoot).length;
  fire(el, new ToggleEvent('toggle', { oldState: 'open', newState: 'closed' }));
};
const popoverToggle = (el, arg) => {
  if (el.popover === null) throw new DOMException("Failed to execute 'togglePopover' on 'HTMLElement': Not supported on elements that are not popovers.", 'NotSupportedError');
  let force, source;
  if (arg && typeof arg === 'object') { force = arg.force; source = arg.source; } else force = arg;
  const isOpen = $.topLayer(3, el[ID]);
  const wantOpen = force === undefined ? !isOpen : !!force;
  if (wantOpen && !isOpen) popoverShow(el, source ? { source } : undefined);
  else if (!wantOpen && isOpen) popoverHide(el);
  return $.topLayer(3, el[ID]);
};
const popoverInvoke = btn => {
  const target = btn.popoverTargetElement;
  if (!target || target.popover === null || !target.isConnected) return;
  const action = btn.popoverTargetAction;
  if (action === 'show') popoverShow(target, { source: btn });
  else if (action === 'hide') popoverHide(target);
  else popoverToggle(target, { source: btn });
};
const lightDismiss = clicked => {
  if (!clicked || clicked[ID] === undefined) return;
  const docRoot = (clicked[ID] >>> 22) << 22;
  const openIds = $.topLayer(4, docRoot);
  if (!openIds.length) { openPopoverCount = 0; return; }
  const keep = new Set();
  for (const pid of openIds) {
    const p = wrap(pid);
    if (!p || p.popover !== 'auto') continue;
    const inv = popoverInvokers.get(pid);
    if ((p.contains && p.contains(clicked)) || (inv && inv.contains && inv.contains(clicked))) {
      keep.add(pid);
      for (const ancId of openIds) {
        const anc = wrap(ancId);
        if (anc && anc.popover === 'auto' && popoverAncestor(p, anc)) keep.add(ancId);
      }
    }
  }
  hideAutoPopoversExcept(docRoot, keep);
};

// ---- Spec-Exact TreeWalker & NodeIterator (WHATWG DOM 6.1 / 6.2, backed by Pure-Blood traversal) ----
const filterNode = (w, n) => {
  if (w._act) throw new DOMException('Recursive filter invocation.', 'InvalidStateError');
  const bit = n.nodeType - 1;
  if (bit < 0 || bit > 31 || !((w.whatToShow >>> bit) & 1)) return 3;
  const f = w.filter;
  if (!f) return 1;
  w._act = true;
  try { return Number(typeof f === 'function' ? f(n) : f.acceptNode(n)); }
  finally { w._act = false; }
};
class TreeWalker {
  constructor(root, what = 0xFFFFFFFF, filter = null) {
    if (!(root instanceof Node)) throw new TypeError("Failed to execute 'createTreeWalker' on 'Document': parameter 1 is not of type 'Node'.");
    def(this, { root, whatToShow: (what === undefined ? 0xFFFFFFFF : Number(what)) >>> 0, filter: filter || null, _cur: root, _act: false });
  }
  get currentNode() { return this._cur; }
  set currentNode(n) {
    if (!(n instanceof Node)) throw new TypeError("Failed to set the 'currentNode' property on 'TreeWalker': Failed to convert value to 'Node'.");
    this._cur = n;
  }
  parentNode() {
    let n = this._cur;
    while (n && n !== this.root) {
      n = n.parentNode;
      if (n && filterNode(this, n) === 1) return this._cur = n;
    }
    return null;
  }
  _kids(first) {
    let n = first ? this._cur.firstChild : this._cur.lastChild;
    while (n) {
      const res = filterNode(this, n);
      if (res === 1) return this._cur = n;
      if (res === 3) {
        const ch = first ? n.firstChild : n.lastChild;
        if (ch) { n = ch; continue; }
      }
      while (n) {
        const sib = first ? n.nextSibling : n.previousSibling;
        if (sib) { n = sib; break; }
        const p = n.parentNode;
        if (!p || p === this.root || p === this._cur) return null;
        n = p;
      }
    }
    return null;
  }
  firstChild() { return this._kids(true); }
  lastChild() { return this._kids(false); }
  _sibs(next) {
    let n = this._cur;
    if (n === this.root) return null;
    for (;;) {
      let sib = next ? n.nextSibling : n.previousSibling;
      while (sib) {
        n = sib;
        const res = filterNode(this, n);
        if (res === 1) return this._cur = n;
        sib = next ? n.firstChild : n.lastChild;
        if (res === 2 || !sib) sib = next ? n.nextSibling : n.previousSibling;
      }
      n = n.parentNode;
      if (!n || n === this.root) return null;
      if (filterNode(this, n) === 1) return null;
    }
  }
  nextSibling() { return this._sibs(true); }
  previousSibling() { return this._sibs(false); }
  nextNode() {
    if (!this.filter && $.within(this._cur[ID], this.root[ID])) {
      const hit = $.hyd(13, this._cur[ID], this.root[ID], this.whatToShow);
      return hit >= 0 ? (this._cur = wrap(hit)) : null;
    }
    let n = this._cur, res = 1;
    for (;;) {
      while (res !== 2 && n.firstChild) {
        n = n.firstChild;
        res = filterNode(this, n);
        if (res === 1) return this._cur = n;
      }
      let tmp = n;
      n = null;
      while (tmp) {
        if (tmp === this.root) return null;
        const sib = tmp.nextSibling;
        if (sib) { n = sib; break; }
        tmp = tmp.parentNode;
      }
      if (!n) return null;
      res = filterNode(this, n);
      if (res === 1) return this._cur = n;
    }
  }
  previousNode() {
    if (!this.filter && $.within(this._cur[ID], this.root[ID])) {
      const hit = $.hyd(14, this._cur[ID], this.root[ID], this.whatToShow);
      return hit >= 0 ? (this._cur = wrap(hit)) : null;
    }
    let n = this._cur;
    while (n !== this.root) {
      let sib = n.previousSibling;
      while (sib) {
        n = sib;
        let res = filterNode(this, n);
        while (res !== 2 && n.lastChild) {
          n = n.lastChild;
          res = filterNode(this, n);
        }
        if (res === 1) return this._cur = n;
        sib = n.previousSibling;
      }
      if (n === this.root || !n.parentNode) return null;
      n = n.parentNode;
      if (filterNode(this, n) === 1) return this._cur = n;
    }
    return null;
  }
}
class NodeIterator {
  constructor(root, what = 0xFFFFFFFF, filter = null) {
    if (!(root instanceof Node)) throw new TypeError("Failed to execute 'createNodeIterator' on 'Document': parameter 1 is not of type 'Node'.");
    def(this, { root, whatToShow: (what === undefined ? 0xFFFFFFFF : Number(what)) >>> 0, filter: filter || null, referenceNode: root, pointerBeforeReferenceNode: true, _act: false });
  }
  nextNode() {
    let n = this.referenceNode, before = this.pointerBeforeReferenceNode;
    for (;;) {
      if (before) {
        before = false;
      } else if (!this.filter && $.within(n[ID], this.root[ID])) {
        const hit = $.hyd(13, n[ID], this.root[ID], this.whatToShow);
        if (hit < 0) return null;
        this.referenceNode = wrap(hit);
        this.pointerBeforeReferenceNode = false;
        return this.referenceNode;
      } else {
        const nextId = $.following(n[ID], this.root[ID]);
        if (nextId < 0) return null;
        n = wrap(nextId);
      }
      if (filterNode(this, n) === 1) {
        this.referenceNode = n;
        this.pointerBeforeReferenceNode = false;
        return n;
      }
    }
  }
  previousNode() {
    let n = this.referenceNode, before = this.pointerBeforeReferenceNode;
    for (;;) {
      if (!before) {
        before = true;
      } else if (!this.filter && $.within(n[ID], this.root[ID])) {
        const hit = $.hyd(14, n[ID], this.root[ID], this.whatToShow);
        if (hit < 0) return null;
        this.referenceNode = wrap(hit);
        this.pointerBeforeReferenceNode = true;
        return this.referenceNode;
      } else {
        const prevId = $.hyd(12, n[ID], this.root[ID]);
        if (prevId < 0) return null;
        n = wrap(prevId);
      }
      if (filterNode(this, n) === 1) {
        this.referenceNode = n;
        this.pointerBeforeReferenceNode = true;
        return n;
      }
    }
  }
  detach() {}
}
const createTreeWalker = (root, what, filter) => new TreeWalker(root, what, filter);
const createNodeIterator = (root, what, filter) => new NodeIterator(root, what, filter);
class MathMLElement extends Element {
  get style() { return Object.getOwnPropertyDescriptor(W.HTMLElement.prototype, 'style').get.call(this); }
  get dataset() { return Object.getOwnPropertyDescriptor(W.HTMLElement.prototype, 'dataset').get.call(this); }
  focus() { focusTo(this); }
  blur() {}
}
handlers(MathMLElement.prototype, EVENTS);

// ---- Lazy SVG subclasses & Tier-2 Web Platform classes (zero BootSnap cost) ----
const SVGElement = W.SVGElement;
class SVGGraphicsElement extends SVGElement { getCTM() { return new W.DOMMatrix(); } getScreenCTM() { return new W.DOMMatrix(); } }
class SVGGeometryElement extends SVGGraphicsElement { getTotalLength() { return 0; } getPointAtLength() { return new W.DOMPoint(); } isPointInFill() { return false; } isPointInStroke() { return false; } }
class SVGSVGElement extends SVGGraphicsElement { createSVGPoint() { return new W.DOMPoint(); } createSVGMatrix() { return new W.DOMMatrix(); } createSVGRect() { return rect(); } }
const SVG_TAGS = { svg: SVGSVGElement };
const svgExport = { SVGGraphicsElement, SVGGeometryElement, SVGSVGElement };
const mkSvg = (name, base, ...tags) => { const C = class extends base {}; Object.defineProperty(C, 'name', { value: name }); svgExport[name] = C; for (const t of tags) SVG_TAGS[t] = C; return C; };
mkSvg('SVGAElement', SVGGraphicsElement, 'a');
mkSvg('SVGGElement', SVGGraphicsElement, 'g');
mkSvg('SVGDefsElement', SVGGraphicsElement, 'defs');
mkSvg('SVGUseElement', SVGGraphicsElement, 'use');
mkSvg('SVGImageElement', SVGGraphicsElement, 'image');
mkSvg('SVGTextElement', SVGGraphicsElement, 'text');
mkSvg('SVGTSpanElement', SVGGraphicsElement, 'tspan');
mkSvg('SVGForeignObjectElement', SVGGraphicsElement, 'foreignobject');
mkSvg('SVGPathElement', SVGGeometryElement, 'path');
mkSvg('SVGCircleElement', SVGGeometryElement, 'circle');
mkSvg('SVGRectElement', SVGGeometryElement, 'rect');
mkSvg('SVGLineElement', SVGGeometryElement, 'line');
mkSvg('SVGPolygonElement', SVGGeometryElement, 'polygon');
mkSvg('SVGPolylineElement', SVGGeometryElement, 'polyline');
mkSvg('SVGSymbolElement', SVGElement, 'symbol');
mkSvg('SVGClipPathElement', SVGElement, 'clippath');
mkSvg('SVGLinearGradientElement', SVGElement, 'lineargradient');
mkSvg('SVGRadialGradientElement', SVGElement, 'radialgradient');
mkSvg('SVGStopElement', SVGElement, 'stop');
mkSvg('SVGFilterElement', SVGElement, 'filter');
mkSvg('SVGScriptElement', SVGElement, 'script');
mkSvg('SVGTitleElement', SVGElement, 'title');
mkSvg('SVGDescElement', SVGElement, 'desc');
mkSvg('SVGStyleElement', SVGElement, 'style');
mkSvg('SVGMaskElement', SVGElement, 'mask');
mkSvg('SVGPatternElement', SVGElement, 'pattern');
mkSvg('SVGMarkerElement', SVGElement, 'marker');
const svgCtor = sn => SVG_TAGS[sn] || SVGElement;

class ScreenOrientation extends EventTarget {
  get type() { const v = getView(); return v[0] >= v[1] ? 'landscape-primary' : 'portrait-primary'; }
  get angle() { return 0; }
  lock() { return Promise.resolve(); }
  unlock() {}
  get [Symbol.toStringTag]() { return 'ScreenOrientation'; }
}
handlers(ScreenOrientation.prototype, ['change']);
class VisualViewport extends EventTarget {
  get offsetLeft() { return 0; } get offsetTop() { return 0; } get pageLeft() { return 0; } get pageTop() { return 0; }
  get width() { return getView()[0]; } get height() { return getView()[1]; } get scale() { return 1; }
  get [Symbol.toStringTag]() { return 'VisualViewport'; }
}
handlers(VisualViewport.prototype, ['resize', 'scroll', 'scrollend']);
class Navigation extends EventTarget {
  constructor() { super(); this.transition = null; }
  get currentEntry() { const u = $.url(); return { url: u, key: 'k0', id: 'id0', index: Math.max(0, (W.history ? W.history.length : 1) - 1), sameDocument: true, getState: () => W.history ? W.history.state : null }; }
  entries() { return [this.currentEntry]; }
  get canGoBack() { return W.history ? W.history.length > 1 : false; }
  get canGoForward() { return false; }
  navigate(url, o = {}) { if (W.location) { if (o && o.history === 'replace') W.location.replace(String(url)); else W.location.assign(String(url)); } const ce = this.currentEntry; return { committed: Promise.resolve(ce), finished: Promise.resolve(ce) }; }
  reload() { if (W.location) W.location.reload(); const ce = this.currentEntry; return { committed: Promise.resolve(ce), finished: Promise.resolve(ce) }; }
  back() { if (W.history) W.history.back(); const ce = this.currentEntry; return { committed: Promise.resolve(ce), finished: Promise.resolve(ce) }; }
  forward() { if (W.history) W.history.forward(); const ce = this.currentEntry; return { committed: Promise.resolve(ce), finished: Promise.resolve(ce) }; }
  get [Symbol.toStringTag]() { return 'Navigation'; }
}
handlers(Navigation.prototype, ['navigate', 'navigatesuccess', 'navigateerror', 'currententrychange']);
const tryNavIntercept = url => {
  if (!_navInst) return false;
  let sameOrig = false;
  try { sameOrig = new _URL(url).origin === W.location.origin; } catch {}
  let intercepted = false, handler = null;
  const ev = new Event('navigate', { cancelable: true });
  def(ev, {
    navigationType: 'push',
    canIntercept: sameOrig,
    userInitiated: true,
    hashChange: false,
    downloadRequest: null,
    formData: null,
    info: undefined,
    destination: { url, key: '', id: '', index: -1, sameDocument: false, getState: () => undefined },
    intercept(opts = {}) {
      if (!sameOrig) throw new DOMException('Cannot intercept cross-origin navigation.', 'SecurityError');
      intercepted = true;
      if (opts && typeof opts.handler === 'function') handler = opts.handler;
    },
    scroll() {}
  });
  const notCanceled = fire(_navInst, ev);
  if (!notCanceled) return true;
  if (!intercepted) return false;
  if (W.history) W.history.pushState(null, '', url);
  if (handler) {
    Promise.resolve().then(() => handler()).then(
      () => fire(_navInst, new Event('navigatesuccess')),
      err => fire(_navInst, new W.ErrorEvent('navigateerror', { error: err, message: String(err) }))
    );
  } else {
    Promise.resolve().then(() => fire(_navInst, new Event('navigatesuccess')));
  }
  return true;
};
class DeviceOrientationEvent extends Event {
  constructor(type, o = {}) {
    super(type, o);
    this.alpha = o && o.alpha !== undefined ? o.alpha : null;
    this.beta = o && o.beta !== undefined ? o.beta : null;
    this.gamma = o && o.gamma !== undefined ? o.gamma : null;
    this.absolute = !!(o && o.absolute);
  }
}
class DeviceMotionEvent extends Event {
  constructor(type, o = {}) {
    super(type, o);
    const xyz = a => a ? { x: a.x ?? null, y: a.y ?? null, z: a.z ?? null } : { x: null, y: null, z: null };
    const rot = r => r ? { alpha: r.alpha ?? null, beta: r.beta ?? null, gamma: r.gamma ?? null } : { alpha: null, beta: null, gamma: null };
    this.acceleration = xyz(o && o.acceleration);
    this.accelerationIncludingGravity = xyz(o && o.accelerationIncludingGravity);
    this.rotationRate = rot(o && o.rotationRate);
    this.interval = Number((o && o.interval) || 0);
  }
}
class PublicKeyCredential {
  constructor() { throw new TypeError('Illegal constructor'); }
  static isUserVerifyingPlatformAuthenticatorAvailable() { return Promise.resolve(false); }
  static isConditionalMediationAvailable() { return Promise.resolve(false); }
  static getClientCapabilities() { return Promise.resolve({}); }
}
class ServiceWorkerContainer extends EventTarget {
  constructor() {
    super();
    this.controller = null;
    _swContainerInst = this;
  }
  get ready() {
    if (!this._rdy) {
      let res;
      const p = new Promise(r => { res = r; });
      def(this, { _rdy: p, _rdyRes: res });
      for (const reg of _swRegsByScope.values()) {
        if (reg.active && location.href.startsWith(reg.scope)) {
          this._rdyRes = null;
          res(reg);
          break;
        }
      }
    }
    return this._rdy;
  }
  register(url, o) {
    if (arguments.length === 0) return Promise.reject(new TypeError("Failed to execute 'register' on 'ServiceWorkerContainer': 1 argument required."));
    let su, sc;
    try {
      su = new URL(String(url), document.baseURI);
      sc = new URL((o && o.scope) ? String(o.scope) : './', su);
    } catch (e) { return Promise.reject(new TypeError(String(e))); }
    if (!/^https?:$/.test(su.protocol) || su.origin !== location.origin || sc.origin !== location.origin) {
      return Promise.reject(new DOMException(`Failed to register a ServiceWorker for scope ('${sc.href}') with script ('${su.href}'): The origin of the provided scriptURL does not match the current origin.`, 'SecurityError'));
    }
    const isMod = !!(o && o.type === 'module');
    const id = _swReqSeq++;
    return new Promise((resolve, reject) => {
      _swPendingReqs.set(id, { resolve, reject, kind: 'register', scope: sc.href, url: su.href });
      $.worker(10, id, su.href, sc.href, isMod ? 1 : 0);
    });
  }
  getRegistration(clientURL) {
    _swSyncFromHost();
    const u = clientURL !== undefined ? new URL(String(clientURL), document.baseURI).href : location.href;
    let best = undefined;
    for (const [sc, reg] of _swRegsByScope) {
      if (u.startsWith(sc) && (!best || sc.length > best.scope.length)) best = reg;
    }
    return Promise.resolve(best);
  }
  getRegistrations() {
    _swSyncFromHost();
    return Promise.resolve([..._swRegsByScope.values()]);
  }
  startMessages() {}
  get [Symbol.toStringTag]() { return 'ServiceWorkerContainer'; }
}
handlers(ServiceWorkerContainer.prototype, ['controllerchange', 'message', 'messageerror']);
class DocumentTimeline {
  constructor(o = {}) { def(this, { _o: Number((o && o.originTime) || 0) }); }
  get currentTime() { return Math.max(0, W.performance.now() - this._o); }
  get [Symbol.toStringTag]() { return 'DocumentTimeline'; }
}
class TextTrackList extends EventTarget {
  constructor() { super(); def(this, { _l: [] }); }
  get length() { return this._l.length; }
  getTrackById(id) { return this._l.find(t => t.id === String(id)) || null; }
  [Symbol.iterator]() { return this._l[Symbol.iterator](); }
  get [Symbol.toStringTag]() { return 'TextTrackList'; }
}
handlers(TextTrackList.prototype, ['change', 'addtrack', 'removetrack']);
class PerformanceNavigation {
  constructor() { this.type = 0; this.redirectCount = 0; }
  toJSON() { return { type: this.type, redirectCount: this.redirectCount }; }
  get [Symbol.toStringTag]() { return 'PerformanceNavigation'; }
}
const PERF_NAV_CONSTS = { TYPE_NAVIGATE: 0, TYPE_RELOAD: 1, TYPE_BACK_FORWARD: 2, TYPE_RESERVED: 255 };
Object.assign(PerformanceNavigation, PERF_NAV_CONSTS); def(PerformanceNavigation.prototype, PERF_NAV_CONSTS);
const getPerfTiming = origFn => {
  const tm = {};
  for (const k of ['navigationStart', 'fetchStart', 'domainLookupStart', 'domainLookupEnd', 'connectStart', 'connectEnd', 'secureConnectionStart', 'requestStart', 'responseStart', 'responseEnd', 'domLoading', 'domInteractive', 'domContentLoadedEventStart', 'domContentLoadedEventEnd', 'domComplete', 'loadEventStart', 'loadEventEnd']) Object.defineProperty(tm, k, { get: origFn, enumerable: true, configurable: true });
  for (const k of ['unloadEventStart', 'unloadEventEnd', 'redirectStart', 'redirectEnd']) Object.defineProperty(tm, k, { value: 0, enumerable: true, configurable: true });
  return tm;
};
const SecurityPolicyViolationEvent = sub('SecurityPolicyViolationEvent', Event, { documentURI: '', referrer: '', blockedURI: '', violatedDirective: '', effectiveDirective: '', originalPolicy: '', sourceFile: '', sample: '', disposition: 'enforce', statusCode: 0, lineNumber: 0, columnNumber: 0 });
let _navInst = null, _vvInst = null;
const _geoWatchers = new Map();
let _nextGeoWatch = 1;
const _geoDeliver = (ok, err) => {
  const perm = $.actOp(17, 0, 'geolocation');
  if (perm !== 'granted') {
    if (typeof err === 'function') err({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    return;
  }
  const g = $.actOp(17, 1);
  if (!g) {
    if (typeof err === 'function') err({ code: 2, message: 'Position unavailable', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    return;
  }
  if (typeof ok === 'function') {
    ok({
      coords: { latitude: g[0], longitude: g[1], accuracy: g[2] || 0, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
      timestamp: Date.now(),
    });
  }
};
const cdpGeoUpdate = () => {
  for (const [id, pair] of Array.from(_geoWatchers.entries())) {
    if (!_geoWatchers.has(id)) continue;
    _geoDeliver(pair[0], pair[1]);
  }
};
const _permStatuses = [];
const cdpPermChanged = () => {
  for (const ps of _permStatuses) {
    const next = $.actOp(17, 0, ps.name) || 'prompt';
    if (ps.state !== next) {
      ps.state = next;
      const ev = new Event('change');
      fire(ps, ev);
      if (typeof ps.onchange === 'function') { try { ps.onchange.call(ps, ev); } catch (e) { report(e); } }
    }
  }
};
const navProp = (nav, k) => {
  const ck = '_np_' + k;
  if (nav[ck]) return nav[ck];
  let v;
  if (k === 'clipboard') v = {
    writeText: s => $.actOp(17, 2, String(s)) ? Promise.resolve() : Promise.reject(new DOMException('denied', 'NotAllowedError')),
    readText: () => { const r = $.actOp(17, 3); return r === null ? Promise.reject(new DOMException('denied', 'NotAllowedError')) : Promise.resolve(r); },
  };
  else if (k === 'permissions') v = {
    query: d => {
      const name = String((d && d.name) || '');
      const state = $.actOp(17, 0, name) || 'prompt';
      const ps = Object.assign(new EventTarget(), { name, state, onchange: null });
      if (_permStatuses.length < 64) _permStatuses.push(ps);
      return Promise.resolve(ps);
    },
  };
  else if (k === 'geolocation') v = {
    getCurrentPosition: (ok, err) => { setTimeout(() => _geoDeliver(ok, err), 0); },
    watchPosition: (ok, err) => {
      const id = _nextGeoWatch++;
      _geoWatchers.set(id, [ok, err]);
      setTimeout(() => { if (_geoWatchers.has(id)) _geoDeliver(ok, err); }, 0);
      return id;
    },
    clearWatch: id => { _geoWatchers.delete(id); },
  };
  else if (k === 'mediaDevices') v = Object.assign(new EventTarget(), { enumerateDevices: () => Promise.resolve([]), getSupportedConstraints: () => ({}), getUserMedia: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) });
  else if (k === 'storage') {
    const _opfsDir = (prefix, name) => ({
      kind: 'directory',
      name,
      async getFileHandle(fn, opts = {}) {
        const nm = String(fn);
        if (!nm || nm.includes('/') || nm === '.' || nm === '..') throw new DOMException('Invalid file name', 'TypeError');
        const full = prefix ? `${prefix}/${nm}` : nm;
        const cur = $.plat(457, 1, full, ArrayBuffer.prototype);
        if (cur === null) {
          if (!opts || !opts.create) throw new DOMException('File not found', 'NotFoundError');
          $.plat(457, 2, full, new ArrayBuffer(0));
        }
        return {
          kind: 'file',
          name: nm,
          async getFile() {
            const ab = $.plat(457, 1, full, ArrayBuffer.prototype);
            if (ab === null) throw new DOMException('File not found', 'NotFoundError');
            return new W.File([ab], nm, { type: '' });
          },
          async createWritable() {
            let chunks = [];
            return {
              async write(data) {
                if (typeof data === 'string') chunks.push(new W.TextEncoder().encode(data));
                else if (data instanceof W.Blob) chunks.push(new W.Uint8Array(await data.arrayBuffer()));
                else if ($.abIs(data)) chunks.push(new W.Uint8Array(data.slice(0)));
                else if ($.taKind(data) >= 0) chunks.push(new W.Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
                else if (data && typeof data === 'object' && data.type === 'write' && data.data !== undefined) await this.write(data.data);
              },
              async close() {
                let total = 0; for (const c of chunks) total += c.byteLength;
                const merged = new W.Uint8Array(total);
                let off = 0; for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
                $.plat(457, 2, full, merged.buffer);
                chunks = [];
              },
              async abort() { chunks = []; }
            };
          },
          async isSameEntry(other) { return !!other && other.kind === 'file' && other.name === nm; }
        };
      },
      async getDirectoryHandle(dn, opts = {}) {
        const nm = String(dn);
        if (!nm || nm.includes('/') || nm === '.' || nm === '..') throw new DOMException('Invalid dir name', 'TypeError');
        const full = prefix ? `${prefix}/${nm}` : nm;
        const all = $.plat(457, 0) || [];
        const has = all.some(p => p === full + '/.dir' || p.startsWith(full + '/'));
        if (!has) {
          if (!opts || !opts.create) throw new DOMException('Directory not found', 'NotFoundError');
          $.plat(457, 2, full + '/.dir', new ArrayBuffer(0));
        }
        return _opfsDir(full, nm);
      },
      async removeEntry(nm, opts = {}) {
        const full = prefix ? `${prefix}/${String(nm)}` : String(nm);
        if (!$.plat(457, 3, full, !!(opts && opts.recursive))) throw new DOMException('Entry not found', 'NotFoundError');
      },
      async *entries() {
        const all = $.plat(457, 0) || [], pfx = prefix ? prefix + '/' : '', seen = new Set();
        for (const p of all) {
          if (pfx && !p.startsWith(pfx)) continue;
          const rest = pfx ? p.slice(pfx.length) : p;
          if (!rest || rest === '.dir') continue;
          const slash = rest.indexOf('/');
          if (slash >= 0) {
            const dn = rest.slice(0, slash);
            if (!seen.has('d:' + dn)) { seen.add('d:' + dn); yield [dn, _opfsDir(prefix ? `${prefix}/${dn}` : dn, dn)]; }
          } else if (!seen.has('f:' + rest)) {
            seen.add('f:' + rest);
            yield [rest, await this.getFileHandle(rest)];
          }
        }
      },
      async *keys() { for await (const [k] of this.entries()) yield k; },
      async *values() { for await (const [, v] of this.entries()) yield v; },
      [Symbol.asyncIterator]() { return this.entries(); },
      async isSameEntry(other) { return !!other && other.kind === 'directory' && other.name === name; }
    });
    v = {
      estimate: () => Promise.resolve({ quota: 1073741824, usage: 0 }),
      persisted: () => Promise.resolve(false),
      persist: () => Promise.resolve(false),
      getDirectory: () => Promise.resolve(_opfsDir('', ''))
    };
  }
  else v = Object.assign(new EventTarget(), { effectiveType: '4g', type: 'unknown', rtt: 50, downlink: 10, saveData: false, onchange: null });
  Object.defineProperty(nav, ck, { value: v, writable: true, configurable: true });
  return v;
};

class FileReader extends EventTarget {
  constructor() { super(); def(this, { _rs: 0, _res: null, _err: null, _ab: false }); }
  get readyState() { return this._rs; }
  get result() { return this._res; }
  get error() { return this._err; }
  _read(b, mode, enc) {
    if (this._rs === 1) throw new DOMException('The object is already busy reading Blobs.', 'InvalidStateError');
    if (!(b instanceof W.Blob)) throw new TypeError("Failed to execute 'read' on 'FileReader': parameter 1 is not of type 'Blob'.");
    this._rs = 1; this._res = null; this._err = null; this._ab = false;
    fire(this, new ProgressEvent('loadstart', { loaded: 0, total: b.size }));
    const p = mode === 0 ? b.arrayBuffer() : b.arrayBuffer();
    p.then(ab => {
      if (this._ab) return;
      const u8 = new W.Uint8Array(ab);
      let out;
      if (mode === 0) out = ab;
      else if (mode === 1) out = $.encOp(5, ab, enc !== undefined && enc !== null ? String(enc) : '', b.type || '');
      else if (mode === 2) {
        let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
        out = `data:${b.type || 'application/octet-stream'};base64,${W.btoa(s)}`;
      } else {
        let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
        out = s;
      }
      this._res = out; this._rs = 2;
      fire(this, new ProgressEvent('progress', { lengthComputable: true, loaded: b.size, total: b.size }));
      fire(this, new ProgressEvent('load', { lengthComputable: true, loaded: b.size, total: b.size }));
      fire(this, new ProgressEvent('loadend', { lengthComputable: true, loaded: b.size, total: b.size }));
    }, err => {
      if (this._ab) return;
      this._err = err; this._rs = 2;
      fire(this, new ProgressEvent('error'));
      fire(this, new ProgressEvent('loadend'));
    });
  }
  readAsArrayBuffer(b) { this._read(b, 0); }
  readAsText(b, enc) { this._read(b, 1, enc); }
  readAsDataURL(b) { this._read(b, 2); }
  readAsBinaryString(b) { this._read(b, 3); }
  abort() {
    if (this._rs !== 1) return;
    this._ab = true; this._rs = 2; this._res = null;
    fire(this, new ProgressEvent('abort'));
    fire(this, new ProgressEvent('loadend'));
  }
  get [Symbol.toStringTag]() { return 'FileReader'; }
}
const FR_STATES = { EMPTY: 0, LOADING: 1, DONE: 2 };
Object.assign(FileReader, FR_STATES); def(FileReader.prototype, FR_STATES);
handlers(FileReader.prototype, ['loadstart', 'progress', 'load', 'abort', 'error', 'loadend']);

const _cspAllows = (dir, url, isInline) => !!$.plat(458, dir, url || '', isInline ? 1 : 0, '', 0);
const notifyStyleLink = n => {
  if (!n || !n.isConnected) return;
  if (n.localName === 'style') {
    const ok = _cspAllows('style-src', '', true);
    if (!ok) n._cspBlocked = true;
    setTimeout(() => fire(n, new Event(ok ? 'load' : 'error')), 0);
  } else if (n.localName === 'link') {
    const rel = (n.getAttribute('rel') || '').toLowerCase();
    const href = n.getAttribute('href') || '';
    if (rel.split(/\s+/).includes('stylesheet') && href && !_cspAllows('style-src', href, false)) {
      n._cspBlocked = true;
      setTimeout(() => fire(n, new Event('error')), 0);
    }
  }
};
const isVisEl = el => !!el && !el.hidden && el.getAttribute('aria-hidden') !== 'true' && !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style') || '');
const ariaOptionsFor = e => {
  const found = [], seen = new Set();
  const addFrom = root => {
    if (!root) return;
    for (const o of root.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],option')) {
      if (!seen.has(o) && isVisEl(o)) { seen.add(o); found.push(o); }
    }
  };
  const ids = ((e.getAttribute('aria-controls') || '') + ' ' + (e.getAttribute('aria-owns') || '')).trim().split(/\s+/).filter(Boolean);
  const rootNode = e.getRootNode && e.getRootNode();
  for (const cid of ids) {
    const c = (rootNode && rootNode.getElementById ? rootNode.getElementById(cid) : null) || document.getElementById(cid);
    if (isVisEl(c)) addFrom(c);
  }
  if (found.length === 0) addFrom(e);
  return found;
};
const ariaSelect = (e, v, clickEl) => {
  let opts = ariaOptionsFor(e);
  if (opts.length === 0 && e.getAttribute('aria-expanded') !== 'true') {
    clickEl(e);
    opts = ariaOptionsFor(e);
    if (opts.length === 0) {
      for (const box of document.querySelectorAll('[role="listbox"],[role="menu"]')) {
        if (isVisEl(box)) {
          for (const o of box.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]')) if (isVisEl(o)) opts.push(o);
        }
      }
    }
  }
  const want = String(v);
  const hit = opts.find(o => o.getAttribute('data-value') === want || o.getAttribute('value') === want)
    || opts.find(o => o.textContent.replace(/\s+/g, ' ').trim() === want || (o.getAttribute('aria-label') || '').trim() === want);
  if (!hit || hit.disabled || hit.getAttribute('aria-disabled') === 'true') return false;
  clickEl(hit);
  return true;
};
let _isoCache = null;
const makeIsolatedWorld = (targetWin, wKeysStr, core, lazyMap, _vw, _vh) => {
  const cr = core._cr, dp = core._dp, gopn = core._gopn, gopd = core._gopd;
  if (!_isoCache) {
    const fwd = ['document', 'location', 'navigator', 'screen', 'history', 'performance', 'crypto', 'visualViewport', 'closed', 'name', 'frameElement', 'parent', 'top', 'opener', 'frames', 'length', 'origin', 'isSecureContext', 'customElements'];
    const metrics = {
      innerWidth: _vw, innerHeight: _vh, outerWidth: _vw, outerHeight: _vh,
      scrollX: () => $.actOp(1, 0), scrollY: () => $.actOp(1, 1),
      pageXOffset: () => $.actOp(1, 0), pageYOffset: () => $.actOp(1, 1),
      devicePixelRatio: () => $.actOp(16, 2) || 1,
    };
    const fwdSet = new Set(['window', 'self', 'globalThis', 'JSON', 'Math', 'Reflect', ...fwd, ...Object.keys(metrics)]);
    const fnNames = ['getComputedStyle', 'matchMedia', 'getSelection', 'scrollTo', 'scrollBy', 'scroll', 'focus', 'blur', 'open', 'close', 'alert', 'confirm', 'prompt', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'postMessage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'fetch', 'atob', 'btoa', 'structuredClone', 'reportError'];
    const fnSet = new Set(fnNames);
    const snap = cr(null), getters = cr(null), funcs = cr(null);
    for (const k of wKeysStr.split('\0')) {
      if (!k || fwdSet.has(k) || (k in lazyMap)) continue;
      if (fnSet.has(k)) {
        const pv = (k in core) ? core[k] : W[k];
        if (typeof pv === 'function') funcs[k] = pv;
        continue;
      }
      if (k in core && k[0] !== '_') { snap[k] = core[k]; continue; }
      const d = gopd(W, k);
      if (d && 'value' in d) snap[k] = d.value;
      else if (d && typeof d.get === 'function') getters[k] = d.get;
    }
    const mathSrc = cr(null), reflSrc = cr(null);
    for (const k of gopn(core._m)) mathSrc[k] = core._m[k];
    for (const k of gopn(core._r)) reflSrc[k] = core._r[k];
    _isoCache = { fwd, metrics, fwdSet, fnNames, snap, getters, funcs, jp: core._jp, js: core._js, mathSrc, reflSrc };
  }
  const c = _isoCache, tw = targetWin || W, g = cr(core.Object.prototype);
  for (const k of gopn(c.snap)) {
    const imm = k === 'undefined' || k === 'NaN' || k === 'Infinity';
    dp(g, k, { value: c.snap[k], writable: !imm, enumerable: false, configurable: !imm });
  }
  for (const k of gopn(c.getters)) {
    const getter = c.getters[k];
    dp(g, k, {
      configurable: true, enumerable: false,
      get() { return getter.call(tw); },
      set(v) { dp(g, k, { value: v, writable: true, enumerable: false, configurable: true }); },
    });
  }
  for (const k of gopn(lazyMap)) {
    if (c.fwdSet.has(k) || (k in c.snap)) continue;
    const loader = lazyMap[k];
    dp(g, k, {
      configurable: true, enumerable: false,
      get() { const v = loader()[k]; dp(g, k, { value: v, writable: true, enumerable: false, configurable: true }); return v; },
      set(v) { dp(g, k, { value: v, writable: true, enumerable: false, configurable: true }); },
    });
  }
  const jObj = cr(core.Object.prototype);
  jObj.parse = c.jp; jObj.stringify = c.js;
  dp(g, 'JSON', { value: jObj, writable: true, enumerable: false, configurable: true });
  const mObj = cr(core.Object.prototype);
  for (const k of gopn(c.mathSrc)) mObj[k] = c.mathSrc[k];
  dp(g, 'Math', { value: mObj, writable: true, enumerable: false, configurable: true });
  const rObj = cr(core.Object.prototype);
  for (const k of gopn(c.reflSrc)) rObj[k] = c.reflSrc[k];
  dp(g, 'Reflect', { value: rObj, writable: true, enumerable: false, configurable: true });
  dp(g, 'window', { value: g, writable: true, enumerable: true, configurable: true });
  dp(g, 'self', { value: g, writable: true, enumerable: true, configurable: true });
  dp(g, 'globalThis', { value: g, writable: true, enumerable: false, configurable: true });
  for (const k of c.fwd) {
    dp(g, k, { get() { return tw[k]; }, set(v) { tw[k] = v; }, enumerable: true, configurable: true });
  }
  for (const k of gopn(c.metrics)) {
    const fn = c.metrics[k];
    dp(g, k, { get() { return tw === W ? fn() : tw[k]; }, set(v) { dp(g, k, { value: v, writable: true, enumerable: true, configurable: true }); }, enumerable: true, configurable: true });
  }
  for (const k of c.fnNames) {
    const useTw = tw !== W && (k === 'setTimeout' || k === 'clearTimeout' || k === 'setInterval' || k === 'clearInterval' || k === 'requestAnimationFrame' || k === 'cancelAnimationFrame');
    const fn = useTw ? (tw[k] || c.funcs[k]) : (c.funcs[k] || tw[k]);
    if (typeof fn === 'function') {
      dp(g, k, { value(...a) { return fn.apply(tw, a); }, writable: true, enumerable: false, configurable: true });
    }
  }
  return g;
};

const _exNoop = () => {};
let _openerProxy = null;
let _popupHandles = null;
const ensureOpenerProxy = () => _openerProxy || (_openerProxy = {
  closed: false, focus: _exNoop, blur: _exNoop, close: _exNoop,
  postMessage(d, o, tr) { postMessageCrossTab(0, d, o, tr); },
});
const openFrom = (u, t, f, fid, base) => {
  let resolved = 'about:blank';
  if (u !== undefined && u !== null && String(u) !== '') {
    try { resolved = new _URL(String(u), base).href; } catch { resolved = String(u); }
  }
  const feat = f === undefined || f === null ? '' : String(f);
  let noOp = false, fw = 0, fh = 0;
  if (feat) {
    for (const part of feat.split(',')) {
      const eq = part.indexOf('=');
      const k = (eq >= 0 ? part.slice(0, eq) : part).trim().toLowerCase();
      const v = eq >= 0 ? parseInt(part.slice(eq + 1).trim(), 10) : 0;
      if (k === 'noopener' || k === 'noreferrer') noOp = true;
      else if ((k === 'width' || k === 'innerwidth') && Number.isFinite(v) && v > 0) fw = v;
      else if ((k === 'height' || k === 'innerheight') && Number.isFinite(v) && v > 0) fh = v;
    }
  }
  const idx = $.actOp(2, resolved, t === undefined || t === null ? '_blank' : String(t), feat, ((fid | 0) << 1) | (noOp ? 1 : 0));
  if (!idx || noOp) return null;
  const _pBodyEl = document.createElement('body');
  let _pHtmlEl = null;
  const _ensurePHtml = () => {
    if (!_pHtmlEl) {
      _pHtmlEl = document.createElement('html');
      def(_pHtmlEl, { [OD]: _pDoc });
      $.actOp(23, _pHtmlEl[ID], idx);
    }
    return _pHtmlEl;
  };
  const _pBody = {
    get innerHTML() { return _pBodyEl.innerHTML; },
    set innerHTML(v) {
      _pBodyEl.innerHTML = v;
      for (const fr of _pBodyEl.querySelectorAll('iframe,frame')) {
        _oDP(fr, 'contentDocument', { value: { readyState: 'complete', body: {} }, configurable: true });
      }
    },
    get textContent() { return _pBodyEl.textContent; },
    set textContent(v) { _pBodyEl.textContent = v; },
    appendChild(n) {
      const r = _pBodyEl.appendChild(n);
      if (n && n[ID] !== undefined) {
        def(n, { [OD]: _pDoc });
        _ensurePHtml();
      }
      return r;
    },
  };
  const _pDoc = {
    get readyState() { return resolved === 'about:blank' ? 'complete' : 'loading'; },
    get URL() { return resolved; },
    get location() { return h.location; },
    title: '',
    body: _pBody,
    get documentElement() { return _ensurePHtml(); },
    querySelector: s => _pBodyEl.querySelector(s), querySelectorAll: s => _pBodyEl.querySelectorAll(s),
    createElement: tag => document.createElement(tag),
    open() { return _pDoc; }, write: _exNoop, writeln: _exNoop, close: _exNoop,
  };
  def(_pBodyEl, { [OD]: _pDoc });
  const h = {
    closed: false, location: { href: resolved }, console: W.console, navigator: W.navigator,
    document: _pDoc,
    Promise: W.Promise, Object: W.Object, Array, Error: W.Error, TypeError: W.TypeError,
    Map: W.Map, Set: W.Set, Date: W.Date, RegExp: W.RegExp, URL: _URL,
    get innerWidth() { return fw > 0 ? fw : getView()[0]; }, get innerHeight() { return fh > 0 ? fh : getView()[1]; },
    get outerWidth() { return fw > 0 ? fw : getView()[0]; }, get outerHeight() { return fh > 0 ? fh : getView()[1]; },
    close() { if (!h.closed) { h.closed = true; $.actOp(6, idx); } }, focus: _exNoop, blur: _exNoop,
    alert(m) { $.actOp(0, 0, m === undefined ? '' : String(m), '', idx); },
    confirm(m) { return $.actOp(0, 1, m === undefined ? '' : String(m), '', idx); },
    prompt(m, d) { return $.actOp(0, 2, m === undefined ? '' : String(m), d === undefined ? '' : String(d), idx); },
    postMessage(d, o, tr) { postMessageCrossTab(idx, d, o, tr); },
    addEventListener: _exNoop, removeEventListener: _exNoop, dispatchEvent: () => false,
  };
  if ('ontouchstart' in W) h.ontouchstart = null;
  (_popupHandles || (_popupHandles = new Map())).set(idx, h);
  return h;
};
const crossTabMsg = (fromPopupSeq, senderOrigin, targetOrigin, payloadJson) => {
  if (targetOrigin && targetOrigin !== '*' && targetOrigin !== W.location.origin) return;
  const data = pmDecode(payloadJson);
  const source = fromPopupSeq > 0
    ? ((_popupHandles && _popupHandles.get(fromPopupSeq)) || null)
    : (_openerProxy || ($.actOp(7) ? ensureOpenerProxy() : null));
  fire(W, new MessageEvent('message', { data, origin: senderOrigin, source }));
};
const ariaGet = (el, attr, multi) => {
  if (el._ariaRefs && (attr in el._ariaRefs)) {
    const val = el._ariaRefs[attr];
    if (multi) return val ? val.filter(x => x && x.isConnected) : null;
    return val && val.isConnected ? val : null;
  }
  const raw = Element.prototype.getAttribute.call(el, attr);
  if (raw === null || (!multi && !raw)) return null;
  const root = el.getRootNode ? el.getRootNode() : document;
  if (!multi) return (root && root.getElementById ? root.getElementById(raw) : document.getElementById(raw)) || null;
  const out = [];
  for (const id of raw.split(/[ \t\n\f\r]+/)) {
    if (!id) continue;
    const hit = root && root.getElementById ? root.getElementById(id) : document.getElementById(id);
    if (hit) out.push(hit);
  }
  return out;
};
const ariaSet = (el, attr, v, multi) => {
  if (!el._ariaRefs) def(el, { _ariaRefs: _oC(null) });
  if (v === null || v === undefined) {
    delete el._ariaRefs[attr];
    Element.prototype.removeAttribute.call(el, attr);
    return;
  }
  if (multi) {
    el._ariaRefs[attr] = Array.from(v).filter(x => x instanceof Element);
    Element.prototype.setAttribute.call(el, attr, '');
  } else if (v instanceof Element) {
    el._ariaRefs[attr] = v;
    Element.prototype.setAttribute.call(el, attr, '');
  }
};

const wEnum = (...cs) => { for (const C of cs) { const p = C && C.prototype; if (!p) continue; if (C.name && !_oHOP.call(p, Symbol.toStringTag)) _oDP(p, Symbol.toStringTag, { value: C.name, writable: false, enumerable: false, configurable: true }); for (const k of _oGOPN(p)) { if (k === 'constructor' || k[0] === '_') continue; const d = _oGOPD(p, k); if (d && d.configurable && !d.enumerable) { d.enumerable = true; _oDP(p, k, d); } } } };
wEnum(Touch, TouchList, TouchEvent, DOMImplementation, DOMParser, XMLSerializer, Range, Selection, TreeWalker, NodeIterator, MathMLElement, XPathEvaluator, XPathResult, XPathExpression, ReadableStream, WritableStream, TransformStream, XMLHttpRequest, XMLHttpRequestEventTarget, XMLHttpRequestUpload, MutationObserver, MutationRecord, IntersectionObserver, IntersectionObserverEntry, ResizeObserver, ResizeObserverEntry, MediaQueryList, FileReader, FileList, DataTransfer, DataTransferItem, DataTransferItemList, Lock, LockManager, Attr, NamedNodeMap, WebSocket, EventSource, Worker, SharedWorker, WorkerGlobalScope, DedicatedWorkerGlobalScope, ServiceWorkerGlobalScope, WorkerNavigator, BroadcastChannel, MessageChannel, MessagePort, ScreenOrientation, VisualViewport, Navigation, ServiceWorkerContainer, ServiceWorkerRegistration, ServiceWorker, ExtendableEvent, FetchEvent, CacheStorage, Cache, DocumentTimeline, TextTrackList, PerformanceNavigation, ...Object.values(svgExport));

return {
  ...svgExport, svgCtor, FileReader, ScreenOrientation, VisualViewport, Navigation, ServiceWorkerContainer, ServiceWorkerRegistration, ServiceWorker, ServiceWorkerGlobalScope, ExtendableEvent, FetchEvent, CacheStorage, Cache, caches: _cachesInst, SharedWorker, DocumentTimeline, TextTrackList, PerformanceNavigation, getPerfTiming, SecurityPolicyViolationEvent, navProp,
  get navigation() { return _navInst || (_navInst = new Navigation()); },
  get visualViewport() { return _vvInst || (_vvInst = new VisualViewport()); },
  DOMImplementation, DOMParser, XMLSerializer, Range, Selection, getSelection, TreeWalker, NodeIterator, createTreeWalker, createNodeIterator, MathMLElement,
  XPathEvaluator, XPathResult, XPathExpression,
  ReadableStream, WritableStream, TransformStream, ByteLengthQueuingStrategy, CountQueuingStrategy,
  XMLHttpRequest, XMLHttpRequestEventTarget, XMLHttpRequestUpload, MutationObserver, MutationRecord, mutated, sendForm,
  IntersectionObserver, IntersectionObserverEntry, ResizeObserver, ResizeObserverEntry, MediaQueryList, MediaQueryListEvent, matchMedia,
  FileList, makeFileList, DataTransfer, DataTransferItem, DataTransferItemList, DragEvent, ClipboardEvent, Lock, LockManager, getLocks,
  CloseEvent, ToggleEvent, Attr, NamedNodeMap, WebSocket, EventSource, Worker, WorkerGlobalScope, DedicatedWorkerGlobalScope, WorkerNavigator, BroadcastChannel, MessageChannel, MessagePort, ext,
  attachShadow, fireShadow, composedPath, slotAssigned, assignedSlot, signalSlots, notifySlotTree, slotAttrChanged,
  iframeWin, iframeDoc, getFramesProxy, getParentProxy, subDoc, subWin, subLoc, fidOfSubDoc, navSubDoc, frameAllowsForm, inlineFrame, invokeFramed, postMessageW, pmDecode, postMessageCrossTab,
  cdpMouse, cdpTouch, cdpDrag, cdpSetFiles, cdpEmitScroll, cdpKey, cdpInsertText, cdpMediaChanged, cdpGeoUpdate, cdpPermChanged, execCommand, queryCommandSupported,
  dialogShow, dialogClose, dialogRequestClose, popoverShow, popoverHide, popoverToggle, popoverInvoke, lightDismiss, hasPopovers,
  Touch, TouchList, TouchEvent, DeviceOrientationEvent, DeviceMotionEvent, PublicKeyCredential, notifyStyleLink, ariaSelect, makeIsolatedWorld,
  getHTML, frameElOfSubDoc, tryNavIntercept, onScroll: _ioCheck,
  sweepDetached() {
    if (_hoverEl && !_hoverEl.isConnected) _hoverEl = null;
    if (_downEl && !_downEl.isConnected) _downEl = null;
    if (_dragSrc && !_dragSrc.isConnected) _dragSrc = null;
    if (_dragOverEl && !_dragOverEl.isConnected) _dragOverEl = null;
    if (_sel0 && _sel0._ranges && _sel0._ranges.length) {
      const r0 = _sel0._ranges[0];
      if ((r0.startContainer && !r0.startContainer.isConnected) || (r0.endContainer && !r0.endContainer.isConnected)) _sel0._ranges = [];
    }
    if (frameWins) {
      for (const [fid, fw] of [...frameWins.entries()]) {
        if (fw && fw._el && !fw._el.isConnected) {
          frameWins.delete(fid);
          if (subWins && fw._sd) subWins.delete(fw._sd);
          if (subDocs && fw._sd) subDocs.delete(fw._sd);
          def(fw, { _el: null });
        }
      }
    }
  },
  makeAttrsMap, setAttrNode, removeAttrNode, tokenSupports, iterHelp,
  openFrom, ensureOpenerProxy, crossTabMsg, ariaGet, ariaSet
};
})
