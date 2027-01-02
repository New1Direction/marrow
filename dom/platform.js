// Lazy Phase-8 Web Platform bindings over Pure-Blood core (`$.plat`).
// Compiled once per page ONLY when Custom Elements, Constructable CSSStyleSheets, ElementInternals,
// URLPattern, CompressionStream, document.fonts, scheduler, or PerformanceObserver/Timing are accessed.
(function ($, W, document, Node, Element, HTMLElement, ShadowRoot, DOMException, CSS, Event, EventTarget, ArrayBuffer, DOMRectReadOnly, HTMLFormElement, FormData, Blob, wrap, makeNode, nodes, ID, OD, INT, def, fire, handlers, report, schedule, setTimeout, clearTimeout, listOf, isBufSrc, getExtras, markCeActive) {
'use strict';

// ---- Native Custom Elements v1 (Pure-Blood planner via `$.plat(0..20)`) ----
let registry = null, registryByCtor = null, waiting = null, building = null;

const ceConstruct = (n, C) => {
  if (n._made) return;
  const nm = $.name(n[ID]);
  def(n, { _made: true });
  $.plat(1, n[ID], nm);
  Object.setPrototypeOf(n, C.prototype);
  building = n;
  try { new C(); } catch (x) { report(x); } finally { building = null; }
  if (n.attributeChangedCallback) {
    const obs = $.plat(3, n[ID]);
    for (let i = 0; i < obs.length; i++) {
      const a = obs[i];
      if (n.hasAttribute(a)) try { n.attributeChangedCallback(a, null, n.getAttribute(a)); } catch (x) { report(x); }
    }
  }
  if (n.formAssociatedCallback && $.plat(19, n[ID])) {
    const f = n.getAttribute('form') ? (n.ownerDocument || document).getElementById(n.getAttribute('form')) : n.closest('form');
    if (f) try { n.formAssociatedCallback(f); } catch (x) { report(x); }
  }
};

const ceNew = target => {
  const n = registryByCtor && registryByCtor.get(target);
  if (n === undefined) return null;
  if (building) { const b = building; building = null; return b; }
  const id = $.create(1, n, '', 0);
  $.plat(1, id, n);
  const e = makeNode(target.prototype, id);
  def(e, { _made: true });
  return e;
};

const ceWatch = (id, n) => $.plat(4, id, n) || (n === 'disabled' && $.plat(19, id));
const ceAttr = (el, n, old, v) => {
  if (el.attributeChangedCallback && $.plat(4, el[ID], n)) { try { el.attributeChangedCallback(n, old, v); } catch (x) { report(x); } }
  if (n === 'disabled' && el.formDisabledCallback && $.plat(19, el[ID])) { try { el.formDisabledCallback(v !== null); } catch (x) { report(x); } }
};
const formElems = (form, doc, root, base) => {
  for (const e of root.querySelectorAll('*')) {
    if (e.localName.includes('-') && ($.plat(19, e[ID]) || e[INT]) && (e.getAttribute('form') ? doc.getElementById(e.getAttribute('form')) === form : e.closest('form') === form)) {
      if (!base.includes(e)) base.push(e);
    }
  }
};
const formReset = e => {
  if (!(e[INT] || $.plat(19, e[ID]))) return false;
  if (e.formResetCallback) try { e.formResetCallback(); } catch (x) { report(x); }
  return true;
};
const formEntries = (e, out) => {
  if (!(e[INT] || $.plat(19, e[ID]))) return false;
  if (e.hasAttribute('disabled') || e.closest('fieldset[disabled]')) return true;
  const fv = $.plat(13, e[ID]);
  if (Array.isArray(fv)) { for (let i = 0; i < fv.length; i += 2) out.push([fv[i], fv[i + 1]]); }
  else if (fv !== null) { const nm = e.getAttribute('name'); if (nm) out.push([nm, fv]); }
  else if (e[INT] && e[INT]._fvBlob) { const nm = e.getAttribute('name'); if (nm) out.push([nm, e[INT]._fvBlob]); }
  return true;
};
const ric = (f, o) => {
  if (typeof f !== 'function') throw new TypeError("Failed to execute 'requestIdleCallback': parameter 1 is not of type 'Function'.");
  const hasT = o && typeof o === 'object' && o.timeout !== undefined;
  const timeout = hasT ? Math.max(0, Number(o.timeout) || 0) : -1;
  const start = $.now(), delay = hasT ? Math.min(1, timeout) : 1;
  return schedule(() => {
    const runAt = $.now(), dl = runAt + 50;
    const didTimeout = hasT && (timeout === 0 || (runAt - start) >= timeout);
    f({ didTimeout, timeRemaining: () => Math.max(0, dl - $.now()) });
  }, delay, [], false, 2);
};
const blobStream = self => new (getExtras().ReadableStream)({
  start(c) {
    const bytes = self._ab ? new W.Uint8Array(self._ab.slice(0)) : new W.TextEncoder().encode(self._t || '');
    if (bytes.byteLength > 0) c.enqueue(bytes);
    c.close();
  }
});
const readStream = bs => {
  const r = bs.getReader(), chunks = [];
  const pump = () => r.read().then(({ value, done }) => {
    if (done) return $.abConcat(chunks, ArrayBuffer.prototype);
    if (value !== undefined) chunks.push(value);
    return pump();
  });
  return pump();
};

const ceUpgradeOne = n => {
  if (!registry || registry.size === 0) return;
  const C = registry.get($.name(n[ID]));
  if (C) ceConstruct(n, C);
};

const ceConnect = rootId => {
  if (!registry || registry.size === 0) return;
  const plan = $.plat(5, rootId);
  if (!plan) return;
  for (let i = 0; i < plan.length; i += 2) {
    const nid = plan[i], kind = plan[i + 1], el = wrap(nid);
    if (kind === 1) { const C = registry.get($.name(nid)); if (C) ceConstruct(el, C); }
    if (el.connectedCallback) try { el.connectedCallback(); } catch (x) { report(x); }
  }
};

const ceDisconnect = rootId => {
  if (!registry || registry.size === 0) return;
  const hits = $.plat(6, rootId);
  if (!hits) return;
  for (let i = 0; i < hits.length; i++) {
    const el = nodes.get(hits[i]) || wrap(hits[i]);
    if (el && el.disconnectedCallback) try { el.disconnectedCallback(); } catch (x) { report(x); }
  }
};

const ceUpgradeTree = rootId => {
  if (!registry || registry.size === 0) return;
  const list = $.plat(7, rootId);
  if (!list) return;
  for (let i = 0; i < list.length; i += 2) {
    const nid = list[i], nm = list[i + 1], C = registry.get(nm);
    if (!C) continue;
    const el = wrap(nid);
    ceConstruct(el, C);
    if ($.within(nid, -1) && $.plat(9, nid) && el.connectedCallback) try { el.connectedCallback(); } catch (x) { report(x); }
  }
};

const ceAdopt = (n, oldDoc, newDoc) => {
  if (oldDoc === newDoc) return;
  const setOd = (el, doc) => { def(el, { [OD]: doc === document ? null : doc }); for (let c = $.first(el[ID]); c >= 0; c = $.next(c)) { const cn = nodes.get(c); if (cn) setOd(cn, doc); } };
  setOd(n, newDoc);
  if (registry && registry.size > 0) {
    const hits = $.plat(8, n[ID]);
    if (hits) for (let i = 0; i < hits.length; i++) {
      const el = wrap(hits[i]);
      if (el && el.adoptedCallback) try { el.adoptedCallback(oldDoc, newDoc); } catch (x) { report(x); }
    }
  }
};

const ceDefine = (name, C, opts) => {
  name = String(name);
  if (typeof C !== 'function') throw new TypeError("Failed to execute 'define' on 'CustomElementRegistry': parameter 2 is not of type 'Function'.");
  if (!C.prototype || typeof C.prototype !== 'object') throw new TypeError("Failed to execute 'define' on 'CustomElementRegistry': constructor prototype is not an object.");
  if (registryByCtor && registryByCtor.has(C)) throw new DOMException('This constructor has already been used with this registry', 'NotSupportedError');
  let obs = [];
  const rawObs = C.observedAttributes;
  if (rawObs !== undefined) obs = Array.from(rawObs, String);
  const formAssoc = !!C.formAssociated;
  const ext = opts && opts.extends !== undefined ? String(opts.extends) : '';
  const res = $.plat(0, name, obs, formAssoc, ext);
  if (res[0] === 1) throw new DOMException(`"${name}" is not a valid custom element name`, 'SyntaxError');
  if (res[0] === 2) throw new DOMException(`the name "${name}" has already been used`, 'NotSupportedError');
  if (!registry) { registry = new Map(); registryByCtor = new Map(); markCeActive(); }
  registry.set(name, C);
  registryByCtor.set(C, name);
  for (let i = 1; i < res.length; i++) {
    const nid = res[i], el = wrap(nid);
    ceConstruct(el, C);
    if ($.within(nid, -1) && $.plat(9, nid) && el.connectedCallback) try { el.connectedCallback(); } catch (x) { report(x); }
  }
  if (waiting && waiting.has(name)) { const w = waiting.get(name); waiting.delete(name); w.resolve(C); }
};
const ceGet = n => registry ? registry.get(String(n)) : undefined;
const ceGetName = C => registryByCtor ? (registryByCtor.get(C) ?? null) : null;
const ceWhenDefined = n => {
  n = String(n);
  if (!$.plat(20, n)) return Promise.reject(new DOMException(`"${n}" is not a valid custom element name`, 'SyntaxError'));
  if (registry && registry.has(n)) return Promise.resolve(registry.get(n));
  if (!waiting) waiting = new Map();
  if (!waiting.has(n)) waiting.set(n, Promise.withResolvers());
  return waiting.get(n).promise;
};
const ceUpgrade = root => {
  if (!(root instanceof Node)) throw new TypeError("Failed to execute 'upgrade' on 'CustomElementRegistry': parameter 1 is not of type 'Node'.");
  ceUpgradeTree(root[ID]);
};

// ---- Native CSSOM: StyleSheet, StyleSheetList, MediaList, CSSStyleSheet, CSSRule & adoptedStyleSheets ----
class StyleSheet {
  constructor() { this.type = 'text/css'; this.href = null; this.ownerNode = null; this.parentStyleSheet = null; this.title = null; }
  get disabled() { return !!this._dis; }
  set disabled(v) { this._dis = !!v; if (this._sid) $.plat(108, this._sid, this._dis); }
  get media() { return this._med; }
  set media(v) { if (this._med) this._med.mediaText = typeof v === 'string' ? v : String(v && v.mediaText !== undefined ? v.mediaText : (v || '')); }
  get [Symbol.toStringTag]() { return 'StyleSheet'; }
}
class StyleSheetList extends Array {
  static get [Symbol.species]() { return Array; }
  item(i) { const n = Math.trunc(Number(i)); return (n >= 0 && n < this.length) ? this[n] : null; }
  get [Symbol.toStringTag]() { return 'StyleSheetList'; }
}
class MediaList {
  constructor(sheet, initMedia) {
    def(this, { _sh: sheet, _mt: String(initMedia || '') });
  }
  _list() { return this._mt ? this._mt.split(',').map(s => s.trim()).filter(Boolean) : []; }
  get mediaText() { return this._mt; }
  set mediaText(v) { this._mt = String(v ?? ''); if (this._sh) $.plat(109, this._sh._sid, this._mt); }
  get length() { return this._list().length; }
  item(i) { return this._list()[i] ?? null; }
  appendMedium(m) { const l = this._list(); m = String(m).trim(); if (m && !l.includes(m)) { l.push(m); this.mediaText = l.join(', '); } }
  deleteMedium(m) { const l = this._list().filter(x => x !== String(m).trim()); this.mediaText = l.join(', '); }
  toString() { return this._mt; }
  [Symbol.iterator]() { return this._list()[Symbol.iterator](); }
  get [Symbol.toStringTag]() { return 'MediaList'; }
}
class CSSRule {
  constructor(type, cssText, sheet) {
    this.type = type;
    this.cssText = cssText;
    this.parentStyleSheet = sheet || null;
    this.parentRule = null;
  }
}
const CSS_RULE_CONSTS = { STYLE_RULE: 1, CHARSET_RULE: 2, IMPORT_RULE: 3, MEDIA_RULE: 4, FONT_FACE_RULE: 5, PAGE_RULE: 6, KEYFRAMES_RULE: 7, KEYFRAME_RULE: 8, NAMESPACE_RULE: 10, SUPPORTS_RULE: 12 };
Object.assign(CSSRule, CSS_RULE_CONSTS); def(CSSRule.prototype, CSS_RULE_CONSTS);
const splitAtRuleBlock = raw => {
  const s = String(raw || '').trim(), bi = s.indexOf('{'), ei = s.lastIndexOf('}');
  if (bi < 0 || ei <= bi) return [s, ''];
  return [s.slice(0, bi).trim(), s.slice(bi + 1, ei).trim()];
};
class CSSGroupingRule extends CSSRule {
  constructor(type, cssText, innerBody, sheet, head, idx) {
    super(type, cssText, sheet);
    const inner = new CSSStyleSheet();
    if (innerBody) inner.replaceSync(innerBody);
    def(this, { _in: inner, _head: head || '', _pidx: idx ?? -1 });
    if (sheet && idx !== undefined && idx >= 0) {
      def(inner, { _onMut: () => this._syncParent() });
    }
  }
  _syncParent() {
    if (!this.parentStyleSheet || this._pidx < 0) return;
    const len = $.plat(114, this._in._sid), parts = [];
    for (let i = 0; i < len; i++) {
      const r = $.plat(115, this._in._sid, i);
      if (r && r[1]) parts.push(r[1]);
    }
    const nextTxt = `${this._head} { ${parts.join(' ')} }`;
    this.cssText = nextTxt;
    $.plat(116, this.parentStyleSheet._sid, this._pidx, nextTxt);
    if (this.parentStyleSheet._gmap && this.parentStyleSheet._gmap.has(this._pidx)) {
      this.parentStyleSheet._gmap.get(this._pidx)._raw = nextTxt;
    }
    if (this.parentStyleSheet._onMut) this.parentStyleSheet._onMut();
  }
  get cssRules() { return this._in.cssRules; }
  insertRule(rule, index = 0) { const rc = this._in.insertRule(rule, index); this._syncParent(); return rc; }
  deleteRule(index) { this._in.deleteRule(index); this._syncParent(); }
}
class CSSConditionRule extends CSSGroupingRule {
  constructor(type, cssText, cond, innerBody, sheet, head, idx) {
    super(type, cssText, innerBody, sheet, head, idx);
    this.conditionText = String(cond || '');
  }
}
class CSSMediaRule extends CSSConditionRule {
  constructor(cssText, sheet, idx) {
    const [head, body] = splitAtRuleBlock(cssText);
    const cond = head.replace(/^@media\b/i, '').trim();
    super(4, cssText, cond, body, sheet, head, idx);
    def(this, { _ml: new MediaList(null, cond) });
  }
  get media() { return this._ml; }
  get [Symbol.toStringTag]() { return 'CSSMediaRule'; }
}
class CSSSupportsRule extends CSSConditionRule {
  constructor(cssText, sheet, idx) {
    const [head, body] = splitAtRuleBlock(cssText);
    const cond = head.replace(/^@supports\b/i, '').trim();
    super(12, cssText, cond, body, sheet, head, idx);
  }
  get [Symbol.toStringTag]() { return 'CSSSupportsRule'; }
}
class CSSLayerBlockRule extends CSSGroupingRule {
  constructor(cssText, sheet, idx) {
    const [head, body] = splitAtRuleBlock(cssText);
    super(0, cssText, body, sheet, head, idx);
    this.name = head.replace(/^@layer\b/i, '').trim();
  }
  get [Symbol.toStringTag]() { return 'CSSLayerBlockRule'; }
}
class CSSLayerStatementRule extends CSSRule {
  constructor(cssText, sheet) {
    super(0, cssText, sheet);
    const names = String(cssText || '').replace(/^@layer\b/i, '').replace(/;\s*$/, '').split(',').map(s => s.trim()).filter(Boolean);
    this.nameList = Object.freeze(names);
  }
  get [Symbol.toStringTag]() { return 'CSSLayerStatementRule'; }
}
class CSSKeyframeRule extends CSSRule {
  constructor(cssText, keyText, styleText, sheet) {
    super(8, cssText, sheet);
    this.keyText = String(keyText || '');
    def(this, { _st: styleText || '' });
  }
  get [Symbol.toStringTag]() { return 'CSSKeyframeRule'; }
}
class CSSKeyframesRule extends CSSRule {
  constructor(cssText, sheet) {
    const [head, body] = splitAtRuleBlock(cssText);
    super(7, cssText, sheet);
    this.name = head.replace(/^@(?:-webkit-)?keyframes\b/i, '').trim();
    const inner = new CSSStyleSheet();
    if (body) inner.replaceSync(body);
    def(this, { _in: inner });
  }
  get cssRules() { return this._in.cssRules; }
  appendRule(r) { try { this._in.insertRule(String(r), this._in.cssRules.length); } catch {} }
  deleteRule(key) {
    const k = String(key).trim(), len = this._in.cssRules.length;
    for (let i = len - 1; i >= 0; i--) {
      const rl = this._in.cssRules[i];
      if (rl && (rl.selectorText === k || rl.keyText === k)) { this._in.deleteRule(i); return; }
    }
  }
  findRule(key) {
    const k = String(key).trim(), len = this._in.cssRules.length;
    for (let i = len - 1; i >= 0; i--) {
      const rl = this._in.cssRules[i];
      if (rl && (rl.selectorText === k || rl.keyText === k)) return rl;
    }
    return null;
  }
  get [Symbol.toStringTag]() { return 'CSSKeyframesRule'; }
}
class CSSFontFaceRule extends CSSRule {
  constructor(cssText, sheet) {
    const [, body] = splitAtRuleBlock(cssText);
    super(5, cssText, sheet);
    def(this, { _st: makeRuleStyle(sheet, -1, body, this) });
  }
  get style() { return this._st; }
  get [Symbol.toStringTag]() { return 'CSSFontFaceRule'; }
}
class CSSImportRule extends CSSRule {
  constructor(cssText, sheet) {
    super(3, cssText, sheet);
    const m = /url\(\s*['"]?([^'")]+)['"]?\s*\)|['"]([^'"]+)['"]/.exec(String(cssText || ''));
    this.href = m ? (m[1] || m[2] || '') : '';
    this.media = new MediaList(null, '');
    this.styleSheet = null;
    this.layerName = null;
    this.supportsText = null;
  }
  get [Symbol.toStringTag]() { return 'CSSImportRule'; }
}
const makeRuleStyle = (sheet, idx, initialText, ownerRule) => {
  let curText = initialText || '';
  const read = () => { const o = {}; for (const d of curText.split(/;(?![^(]*\))/)) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); } return o; };
  const write = o => { curText = Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' '); if (sheet && idx >= 0) { $.plat(112, sheet._sid, idx, curText); if (sheet._onMut) sheet._onMut(); } if (ownerRule && ownerRule._sel !== undefined) ownerRule.cssText = `${ownerRule._sel} { ${curText} }`; };
  const dash = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  const key = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-');
  const api = Object.create(W.CSSStyleDeclaration.prototype);
  Object.assign(api, {
    getPropertyValue: k => (read()[String(k).toLowerCase()] || '').replace(/\s*!important$/i, ''),
    getPropertyPriority: k => /!important$/i.test(read()[String(k).toLowerCase()] || '') ? 'important' : '',
    setProperty(k, v, p) { k = String(k); const nm = k.startsWith('--') ? k : k.toLowerCase(); const o = read(); if (v === '' || v === null || v === undefined) delete o[nm]; else o[nm] = String(v) + (p ? ' !important' : ''); write(o); },
    removeProperty(k) { k = String(k); const nm = k.startsWith('--') ? k : k.toLowerCase(); const o = read(), v = o[nm] || ''; delete o[nm]; write(o); return v; },
    item: i => Object.keys(read())[i] || '',
    [Symbol.iterator]() { return Object.keys(read())[Symbol.iterator](); }
  });
  return new Proxy(api, {
    get: (t, k) => typeof k === 'symbol' ? t[k] : k === 'cssText' ? curText : k === 'length' ? Object.keys(read()).length : k === 'parentRule' ? (ownerRule || null) : Object.prototype.hasOwnProperty.call(t, k) || k === 'constructor' || k === 'toString' || k === 'valueOf' ? t[k] : /^\d+$/.test(k) ? t.item(+k) : t.getPropertyValue(key(k)),
    set: (t, k, v) => { if (typeof k === 'symbol') { t[k] = v; return true; } if (k === 'cssText') { curText = String(v || ''); if (sheet && idx >= 0) { $.plat(112, sheet._sid, idx, curText); if (sheet._onMut) sheet._onMut(); } } else t.setProperty(key(k), v); return true; },
    has: (t, k) => typeof k === 'symbol' ? k in t : true
  });
};
class CSSStyleRule extends CSSRule {
  constructor(cssText, selector, styleText, sheet, idx) {
    super(1, cssText, sheet);
    def(this, { _sel: selector, _idx: idx, _st: makeRuleStyle(sheet, idx, styleText, this) });
  }
  get selectorText() { return this._sel; }
  set selectorText(v) { const s = String(v || '').trim(); if (s && $.plat(111, this.parentStyleSheet._sid, this._idx, s)) { this._sel = s; this.cssText = `${s} { ${this._st.cssText} }`; } }
  get style() { return this._st; }
}
class CSSRuleList extends Array {
  static get [Symbol.species]() { return Array; }
  item(i) { return this[i] || null; }
}
const makeMediaList = (sheet, initMedia) => new MediaList(sheet, initMedia);
const makeRuleList = sheet => {
  const sid = sheet._sid;
  const at = idx => {
    const row = $.plat(115, sid, idx);
    if (!row) return undefined;
    const rt = row[0], txt = row[1];
    if (rt === 1) return new CSSStyleRule(txt, row[2], row[3], sheet, idx);
    if (sheet._gmap && sheet._gmap.has(idx)) {
      const cached = sheet._gmap.get(idx);
      if (cached._raw === txt) return cached.rule;
    }
    let rule;
    if (rt === 4) rule = new CSSMediaRule(txt, sheet, idx);
    else if (rt === 12) rule = new CSSSupportsRule(txt, sheet, idx);
    else if (rt === 7) rule = new CSSKeyframesRule(txt, sheet);
    else if (rt === 5) rule = new CSSFontFaceRule(txt, sheet);
    else if (rt === 3) rule = new CSSImportRule(txt, sheet);
    else if (/^@layer\b/i.test(txt)) rule = txt.includes('{') ? new CSSLayerBlockRule(txt, sheet, idx) : new CSSLayerStatementRule(txt, sheet);
    else rule = new CSSRule(rt, txt, sheet);
    if (rule instanceof CSSGroupingRule || rule instanceof CSSKeyframesRule) {
      if (!sheet._gmap) def(sheet, { _gmap: new Map() });
      sheet._gmap.set(idx, { _raw: txt, rule });
    }
    return rule;
  };
  const base = Object.create(CSSRuleList.prototype);
  def(base, {
    item(i) { const n = Math.trunc(Number(i)); return n >= 0 ? (at(n) || null) : null; },
    *[Symbol.iterator]() { const len = $.plat(114, sid); for (let i = 0; i < len; i++) yield at(i); }
  });
  return new Proxy(base, {
    get(t, k, r) {
      if (k === 'length') return $.plat(114, sid);
      if (typeof k === 'string' && /^\d+$/.test(k)) return at(+k);
      const v = Reflect.get(t, k, r);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    has(t, k) {
      if (k === 'length') return true;
      if (typeof k === 'string' && /^\d+$/.test(k)) return +k < $.plat(114, sid);
      return k in t;
    },
    ownKeys() {
      const len = $.plat(114, sid), keys = [];
      for (let i = 0; i < len; i++) keys.push(String(i));
      return keys;
    },
    getOwnPropertyDescriptor(t, k) {
      if (typeof k === 'string' && /^\d+$/.test(k)) {
        const i = +k;
        if (i < $.plat(114, sid)) return { value: at(i), enumerable: true, configurable: true, writable: false };
      }
      return undefined;
    }
  });
};
class CSSStyleSheet extends StyleSheet {
  constructor(o = {}, _existingSid = 0, _owner = null) {
    super();
    const media = o && o.media !== undefined ? (typeof o.media === 'string' ? o.media : String(o.media.mediaText || o.media || '')) : '';
    const disabled = !!(o && o.disabled);
    const baseURL = o && o.baseURL !== undefined ? String(o.baseURL) : document.baseURI;
    const sid = _existingSid || $.plat(103, media, disabled, baseURL);
    def(this, { _sid: sid, _dis: disabled, _med: makeMediaList(this, media), _rl: null, _gmap: null });
    this.title = null; this.ownerNode = _owner || null; this.href = null; this.type = 'text/css'; this.parentStyleSheet = null;
  }
  get cssRules() { return this._rl || (this._rl = makeRuleList(this)); }
  get rules() { return this.cssRules; }
  replaceSync(text) { if (this._gmap) this._gmap.clear(); $.plat(104, this._sid, String(text ?? '')); }
  replace(text) { this.replaceSync(text); return Promise.resolve(this); }
  insertRule(rule, index = 0) {
    const idx = Math.trunc(Number(index) || 0);
    const rc = $.plat(105, this._sid, String(rule), idx);
    if (rc === -1) throw new DOMException(`Failed to execute 'insertRule' on 'CSSStyleSheet': The index provided (${idx}) is larger than the maximum index.`, 'IndexSizeError');
    if (rc === -2) throw new DOMException(`Failed to execute 'insertRule' on 'CSSStyleSheet': Failed to parse the rule '${rule}'.`, 'SyntaxError');
    if (this._gmap && this._gmap.size > 0) this._gmap.clear();
    return rc;
  }
  deleteRule(index) {
    const idx = Math.trunc(Number(index) || 0);
    if (!$.plat(106, this._sid, idx)) throw new DOMException(`Failed to execute 'deleteRule' on 'CSSStyleSheet': The index provided (${idx}) is larger than the maximum index.`, 'IndexSizeError');
    if (this._gmap && this._gmap.size > 0) this._gmap.clear();
  }
  addRule(sel = 'undefined', style = '', idx) { return this.insertRule(`${sel} { ${style} }`, idx === undefined ? this.cssRules.length : idx); }
  removeRule(idx = 0) { this.deleteRule(idx); }
  get [Symbol.toStringTag]() { return 'CSSStyleSheet'; }
}
const getStyleSheets = doc => {
  const out = new StyleSheetList();
  for (const el of doc.querySelectorAll('style,link')) {
    if (el.localName === 'link') {
      const rel = (el.getAttribute('rel') || '').toLowerCase().split(/\s+/);
      if (!rel.includes('stylesheet')) continue;
    }
    const sh = el.sheet;
    if (sh) out.push(sh);
  }
  return out;
};
const styleSheetFor = el => {
  const media = el.getAttribute('media') || '', disabled = el.hasAttribute('disabled');
  const sid = $.plat(113, el[ID], el.textContent || '', media, disabled, document.baseURI);
  return new CSSStyleSheet({ media, disabled }, sid, el);
};
const linkSheetFor = el => {
  const rel = (el.getAttribute('rel') || '').toLowerCase().split(/\s+/);
  if (!rel.includes('stylesheet')) return null;
  const css = $.plat(117, el[ID]);
  if (css === null || css === undefined) return null;
  const media = el.getAttribute('media') || '', disabled = el.hasAttribute('disabled');
  const href = el.href || '';
  const sid = $.plat(113, el[ID], css, media, disabled, href || document.baseURI);
  const sh = new CSSStyleSheet({ media, disabled, baseURL: href || document.baseURI }, sid, el);
  sh.href = href || null;
  return sh;
};
const syncAdopted = (root, arr) => {
  const sids = [];
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (s && typeof s === 'object' && s._sid !== undefined) sids.push(s._sid);
  }
  $.plat(110, root[ID], sids);
};
const makeAdoptedProxy = (root, initArr) => {
  const arr = initArr ? Array.from(initArr) : [];
  syncAdopted(root, arr);
  return new Proxy(arr, {
    set(t, k, v) {
      const ok = Reflect.set(t, k, v);
      if (ok && (k === 'length' || (typeof k === 'string' && /^\d+$/.test(k)))) syncAdopted(root, t);
      return ok;
    },
    deleteProperty(t, k) {
      const ok = Reflect.deleteProperty(t, k);
      if (ok) syncAdopted(root, t);
      return ok;
    }
  });
};
const getAdopted = root => { if (!root._as) def(root, { _as: makeAdoptedProxy(root, null) }); return root._as; };
const setAdopted = (root, v) => {
  const list = v == null ? [] : Array.from(v);
  def(root, { _as: makeAdoptedProxy(root, list) });
};

// ---- ElementInternals & CustomStateSet (backed by Pure Blood `$.ce`) ----
const VAL_BITS = [['valueMissing', 1], ['typeMismatch', 2], ['patternMismatch', 4], ['tooLong', 8], ['tooShort', 16], ['rangeUnderflow', 32], ['rangeOverflow', 64], ['stepMismatch', 128], ['badInput', 256], ['customError', 512]];
const ARIA_PROPS = ['role', 'ariaLabel', 'ariaDisabled', 'ariaChecked', 'ariaExpanded', 'ariaSelected', 'ariaPressed', 'ariaRequired', 'ariaReadOnly', 'ariaInvalid', 'ariaHidden', 'ariaValueNow', 'ariaValueMin', 'ariaValueMax', 'ariaValueText', 'ariaDescription', 'ariaPlaceholder', 'ariaLive', 'ariaAtomic', 'ariaBusy', 'ariaHasPopup', 'ariaModal', 'ariaMultiLine', 'ariaMultiSelectable', 'ariaOrientation', 'ariaLevel', 'ariaAutoComplete', 'ariaCurrent', 'ariaKeyShortcuts', 'ariaRoleDescription', 'ariaSort'];
class CustomStateSet {
  constructor(id) { def(this, { _id: id }); }
  get size() { return $.plat(11, this._id, 4).length; }
  add(s) { s = String(s); if (!s) throw new DOMException("The state provided must not be empty.", 'SyntaxError'); $.plat(11, this._id, 0, s); return this; }
  delete(s) { return $.plat(11, this._id, 1, String(s)); }
  has(s) { return $.plat(11, this._id, 2, String(s)); }
  clear() { $.plat(11, this._id, 3); }
  forEach(f, t) { const a = $.plat(11, this._id, 4); for (let i = 0; i < a.length; i++) f.call(t, a[i], a[i], this); }
  *entries() { for (const v of $.plat(11, this._id, 4)) yield [v, v]; }
  *keys() { for (const v of $.plat(11, this._id, 4)) yield v; }
  *values() { for (const v of $.plat(11, this._id, 4)) yield v; }
  [Symbol.iterator]() { return this.values(); }
  get [Symbol.toStringTag]() { return 'CustomStateSet'; }
}
class ElementInternals {
  constructor(el) {
    if (!(el instanceof Element)) throw new TypeError('Illegal constructor');
    def(this, { _el: el, _id: el[ID], _st: new CustomStateSet(el[ID]), _fvBlob: null });
  }
  get shadowRoot() { return wrap($.plat(18, this._id)); }
  get states() { return this._st; }
  get form() { const f = this._el.getAttribute('form'); return f ? (this._el.ownerDocument || document).getElementById(f) : this._el.closest('form'); }
  get labels() { const root = this._el.getRootNode(); if (!root || !root.querySelectorAll) return listOf([]); const out = []; for (const l of root.querySelectorAll('label')) if (l.control === this._el) out.push(l); return listOf(out); }
  setFormValue(val, state) {
    const st = state === undefined ? null : (state === null ? null : String(state));
    this._fvBlob = null;
    if (val === null || val === undefined) { $.plat(12, this._id, 0, null, st); return; }
    if (val instanceof FormData) {
      const flat = [];
      for (const [k, v] of val) flat.push(String(k), v instanceof Blob ? (v.name || 'blob') : String(v));
      $.plat(12, this._id, 2, flat, st);
      return;
    }
    if (val instanceof Blob) { this._fvBlob = val; $.plat(12, this._id, 0, null, st); return; }
    $.plat(12, this._id, 1, String(val), st);
  }
  setValidity(flags = {}, msg = '', anchor = null) {
    let mask = 0;
    if (flags && typeof flags === 'object') {
      for (let i = 0; i < VAL_BITS.length; i++) if (flags[VAL_BITS[i][0]]) mask |= VAL_BITS[i][1];
    }
    const m = msg === undefined || msg === null ? '' : String(msg);
    if (mask !== 0 && !m) throw new TypeError("Failed to execute 'setValidity' on 'ElementInternals': The second argument should not be empty if one or more flags in the first argument are true.");
    let aid = -1;
    if (anchor !== undefined && anchor !== null) {
      if (!(anchor instanceof Element)) throw new TypeError("Failed to execute 'setValidity' on 'ElementInternals': parameter 3 is not of type 'HTMLElement'.");
      const sr = this.shadowRoot;
      if (!this._el.contains(anchor) && !(sr && sr.contains(anchor))) throw new DOMException("The anchor element is not a shadow-including descendant of the target element.", 'NotFoundError');
      aid = anchor[ID];
    }
    $.plat(14, this._id, mask, m, aid);
  }
  get validity() {
    const mask = $.plat(15, this._id)[0];
    const v = { valid: mask === 0 };
    for (let i = 0; i < VAL_BITS.length; i++) v[VAL_BITS[i][0]] = (mask & VAL_BITS[i][1]) !== 0;
    return v;
  }
  get validationMessage() { return $.plat(15, this._id)[1]; }
  get willValidate() { return !this._el.hasAttribute('disabled') && !this._el.hasAttribute('readonly') && !this._el.closest('fieldset[disabled]'); }
  checkValidity() {
    if (this.validity.valid) return true;
    fire(this._el, new Event('invalid', { cancelable: true }));
    return false;
  }
  reportValidity() { return this.checkValidity(); }
  get [Symbol.toStringTag]() { return 'ElementInternals'; }
}
for (const k of ARIA_PROPS) {
  Object.defineProperty(ElementInternals.prototype, k, {
    configurable: true, enumerable: true,
    get() { return $.plat(16, this._id, k); },
    set(v) { $.plat(17, this._id, k, v === null || v === undefined ? null : String(v)); }
  });
}
Object.defineProperty(ElementInternals.prototype, 'ariaRole', {
  configurable: true, enumerable: true,
  get() { return $.plat(16, this._id, 'role'); },
  set(v) { $.plat(17, this._id, 'role', v === null || v === undefined ? null : String(v)); }
});
const attachInternals = el => {
  if (!(el instanceof HTMLElement) || !el.localName.includes('-')) {
    throw new DOMException("Failed to execute 'attachInternals' on 'HTMLElement': Unable to attach ElementInternals to non-custom elements.", 'NotSupportedError');
  }
  const df = el.constructor && el.constructor.disabledFeatures;
  if (Array.isArray(df) && df.includes('internals')) {
    throw new DOMException("Failed to execute 'attachInternals' on 'HTMLElement': ElementInternals are disabled for this element.", 'NotSupportedError');
  }
  if (!$.plat(10, el[ID])) {
    throw new DOMException("Failed to execute 'attachInternals' on 'HTMLElement': ElementInternals for the specified element was already attached.", 'NotSupportedError');
  }
  const int = new ElementInternals(el);
  def(el, { [INT]: int });
  markCeActive();
  return int;
};

// ---- Pure-Blood URLPattern ----
const UP_KEYS = ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash'];
const extractUpInit = o => UP_KEYS.map(k => o[k] !== undefined ? String(o[k]) : null);
const pairsToGroups = flat => { const g = {}; for (let i = 0; i < flat.length; i += 2) g[flat[i]] = flat[i + 1]; return g; };
class URLPattern {
  constructor(input = {}, baseURL, options) {
    let isStr = false, strIn = '', parts = null, base = null, opts = null;
    if (typeof input === 'string') {
      isStr = true; strIn = input;
      if (typeof baseURL === 'string') { base = baseURL; opts = options || null; }
      else if (baseURL && typeof baseURL === 'object') { opts = baseURL; }
    } else if (input && typeof input === 'object') {
      if (baseURL !== undefined && typeof baseURL === 'string') throw new TypeError("Failed to construct 'URLPattern': baseURL argument cannot be passed with a URLPatternInit dictionary.");
      if (baseURL && typeof baseURL === 'object') opts = baseURL;
      parts = extractUpInit(input);
      if (input.baseURL !== undefined) base = String(input.baseURL);
    } else {
      throw new TypeError("Failed to construct 'URLPattern': invalid input.");
    }
    const ic = !!(opts && opts.ignoreCase);
    const built = $.plat(200, isStr, strIn, parts, base, ic);
    def(this, { _sp: built.slice(0, 8), _ic: ic, _re: !!built[8] });
  }
  get protocol() { return this._sp[0]; } get username() { return this._sp[1]; }
  get password() { return this._sp[2]; } get hostname() { return this._sp[3]; }
  get port() { return this._sp[4]; } get pathname() { return this._sp[5]; }
  get search() { return this._sp[6]; } get hash() { return this._sp[7]; }
  get hasRegExpGroups() { return this._re; }
  _run(input, baseURL, wantExec) {
    if (input === undefined) input = {};
    let isStr = false, strIn = '', parts = null, base = null;
    const inputs = [];
    if (typeof input === 'string') {
      isStr = true; strIn = input; inputs.push(input);
      if (baseURL !== undefined) { base = String(baseURL); inputs.push(base); }
    } else if (input && typeof input === 'object') {
      if (baseURL !== undefined) throw new TypeError("baseURL argument cannot be passed with a URLPatternInit dictionary.");
      inputs.push(input);
      parts = extractUpInit(input);
      if (input.baseURL !== undefined) base = String(input.baseURL);
    } else {
      return wantExec ? null : false;
    }
    const res = $.plat(201, this._sp, this._ic, isStr, strIn, parts, base, wantExec);
    if (!wantExec) return !!res;
    if (!res) return null;
    const out = { inputs };
    for (let i = 0; i < 8; i++) out[UP_KEYS[i]] = { input: res[i * 2], groups: pairsToGroups(res[i * 2 + 1]) };
    return out;
  }
  test(input, baseURL) { return this._run(input, baseURL, false); }
  exec(input, baseURL) { return this._run(input, baseURL, true); }
  get [Symbol.toStringTag]() { return 'URLPattern'; }
}

// ---- Pure-Blood CompressionStream & DecompressionStream ----
const COMP_FMTS = { gzip: 0, deflate: 1, 'deflate-raw': 2 };
const makeCompStream = (op, format) => {
  const f = String(format);
  if (!(f in COMP_FMTS)) throw new TypeError(`Unsupported compression format: '${f}'`);
  const fmt = COMP_FMTS[f], chunks = [], TransformStream = getExtras().TransformStream;
  return new TransformStream({
    transform(chunk) {
      if (!isBufSrc(chunk)) throw new TypeError("The provided chunk is not of type '(ArrayBuffer or ArrayBufferView)'");
      chunks.push(chunk);
    },
    flush(ctrl) {
      const ab = $.plat(300 + op, fmt, chunks, ArrayBuffer.prototype);
      chunks.length = 0;
      const bytes = new W.Uint8Array(ab);
      if (bytes.byteLength > 0) ctrl.enqueue(bytes);
    }
  });
};
class CompressionStream {
  constructor(format) { const ts = makeCompStream(0, format); def(this, { _readable: ts.readable, _writable: ts.writable }); }
  get readable() { return this._readable; }
  get writable() { return this._writable; }
  get [Symbol.toStringTag]() { return 'CompressionStream'; }
}
class DecompressionStream {
  constructor(format) { const ts = makeCompStream(1, format); def(this, { _readable: ts.readable, _writable: ts.writable }); }
  get readable() { return this._readable; }
  get writable() { return this._writable; }
  get [Symbol.toStringTag]() { return 'DecompressionStream'; }
}

// ---- Streaming TextEncoderStream & TextDecoderStream (backed by TransformStream + Pure-Blood TextEncoder/TextDecoder) ----
class TextEncoderStream {
  constructor() {
    const enc = new W.TextEncoder(), TransformStream = getExtras().TransformStream;
    let lead = '';
    const ts = new TransformStream({
      transform(chunk, ctrl) {
        let s = String(chunk);
        if (lead) {
          if (s.length > 0) {
            const c0 = s.charCodeAt(0);
            s = (c0 >= 0xDC00 && c0 <= 0xDFFF) ? (lead + s) : ('\uFFFD' + s);
            lead = '';
          } else {
            return;
          }
        }
        if (s.length > 0) {
          const last = s.charCodeAt(s.length - 1);
          if (last >= 0xD800 && last <= 0xDBFF) {
            lead = s.slice(-1);
            s = s.slice(0, -1);
          }
        }
        if (s.length > 0) {
          const out = enc.encode(s);
          if (out.byteLength > 0) ctrl.enqueue(out);
        }
      },
      flush(ctrl) {
        if (lead) {
          lead = '';
          ctrl.enqueue(enc.encode('\uFFFD'));
        }
      }
    });
    def(this, { _readable: ts.readable, _writable: ts.writable });
  }
  get readable() { return this._readable; }
  get writable() { return this._writable; }
  get encoding() { return 'utf-8'; }
  get [Symbol.toStringTag]() { return 'TextEncoderStream'; }
}
class TextDecoderStream {
  constructor(label = 'utf-8', options = {}) {
    const dec = new W.TextDecoder(label, options), TransformStream = getExtras().TransformStream;
    def(this, { _dec: dec });
    const ts = new TransformStream({
      transform(chunk, ctrl) {
        if (!isBufSrc(chunk)) throw new TypeError("The provided chunk is not of type '(ArrayBuffer or ArrayBufferView)'");
        const out = dec.decode(chunk, { stream: true });
        if (out.length > 0) ctrl.enqueue(out);
      },
      flush(ctrl) {
        const out = dec.decode();
        if (out.length > 0) ctrl.enqueue(out);
      }
    });
    def(this, { _readable: ts.readable, _writable: ts.writable });
  }
  get readable() { return this._readable; }
  get writable() { return this._writable; }
  get encoding() { return this._dec.encoding; }
  get fatal() { return this._dec.fatal; }
  get ignoreBOM() { return this._dec.ignoreBOM; }
  get [Symbol.toStringTag]() { return 'TextDecoderStream'; }
}

// ---- Headless Canvas 2D Metrics/No-Op Context & ImageData (zero framebuffer allocation; Pure-Blood measureText) ----
const MAX_IMGDATA_DIM = 16384;
const MAX_IMGDATA_BYTES = 67108864;
const CANVAS_TOK = Symbol('canvas');
class ImageData {
  constructor(a, b, c) {
    let w, h, data, colorSpace = 'srgb';
    if (a instanceof W.Uint8ClampedArray) {
      if (arguments.length < 2) throw new TypeError("Failed to construct 'ImageData': 2 arguments required.");
      w = Math.trunc(Number(b));
      if (!Number.isFinite(w) || w <= 0 || w > MAX_IMGDATA_DIM) throw new DOMException('The source width is zero or invalid.', 'IndexSizeError');
      if (a.length === 0 || (a.length % 4) !== 0) throw new DOMException('The input data byte length is not a multiple of 4.', 'InvalidStateError');
      const pixels = a.length / 4;
      if ((pixels % w) !== 0) throw new DOMException('The input data byte length is not a multiple of (4 * width).', 'IndexSizeError');
      const derivedH = pixels / w;
      if (c !== undefined && typeof c !== 'object') {
        h = Math.trunc(Number(c));
        if (h !== derivedH) throw new DOMException('The input data height does not match the array length.', 'IndexSizeError');
      } else {
        h = derivedH;
        if (c && typeof c === 'object' && c.colorSpace) colorSpace = String(c.colorSpace);
      }
      data = a;
    } else {
      if (arguments.length < 2) throw new TypeError("Failed to construct 'ImageData': 2 arguments required.");
      w = Math.trunc(Number(a));
      h = Math.trunc(Number(b));
      if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) throw new DOMException('The source width or height is zero or not a number.', 'IndexSizeError');
      if (w > MAX_IMGDATA_DIM || h > MAX_IMGDATA_DIM || w * h * 4 > MAX_IMGDATA_BYTES) throw new RangeError('ImageData dimensions exceed maximum allowed size');
      if (c && typeof c === 'object' && c.colorSpace) colorSpace = String(c.colorSpace);
      data = new W.Uint8ClampedArray(w * h * 4);
    }
    def(this, { _w: w, _h: h, _d: data, _cs: colorSpace });
  }
  get width() { return this._w; }
  get height() { return this._h; }
  get data() { return this._d; }
  get colorSpace() { return this._cs; }
  get [Symbol.toStringTag]() { return 'ImageData'; }
}
class TextMetrics {
  constructor(tok, m) {
    if (tok !== CANVAS_TOK) throw new TypeError('Illegal constructor');
    this.width = m[0];
    this.fontBoundingBoxAscent = m[1];
    this.fontBoundingBoxDescent = m[2];
    this.actualBoundingBoxAscent = m[3];
    this.actualBoundingBoxDescent = m[4];
    this.actualBoundingBoxLeft = m[5];
    this.actualBoundingBoxRight = m[6];
    this.emHeightAscent = m[1];
    this.emHeightDescent = m[2];
    this.hangingBaseline = m[1] * 0.8;
    this.alphabeticBaseline = 0;
    this.ideographicBaseline = -m[2];
  }
  get [Symbol.toStringTag]() { return 'TextMetrics'; }
}
class CanvasGradient {
  constructor(type = 1, p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0) {
    def(this, { _type: type, _p: [p0, p1, p2, p3, p4, p5], _stops: [] });
  }
  addColorStop(offset, color) {
    const o = Number(offset);
    if (!Number.isFinite(o) || o < 0 || o > 1) throw new DOMException('The provided offset is outside the range [0, 1].', 'IndexSizeError');
    this._stops.push([o, String(color)]);
  }
  _pack() {
    const out = [this._type, ...this._p];
    for (let i = 0; i < this._stops.length; i++) { out.push(this._stops[i][0], this._stops[i][1]); }
    return out;
  }
  get [Symbol.toStringTag]() { return 'CanvasGradient'; }
}
class CanvasPattern {
  setTransform() {}
  get [Symbol.toStringTag]() { return 'CanvasPattern'; }
}
class Path2D {
  constructor(p) { def(this, { _ops: p instanceof Path2D ? p._ops.slice() : [] }); }
  addPath(p) { if (p instanceof Path2D) for (let i = 0; i < p._ops.length; i++) this._ops.push(p._ops[i]); }
  closePath() { this._ops.push(5); }
  moveTo(x, y) { this._ops.push(1, Number(x), Number(y)); }
  lineTo(x, y) { this._ops.push(2, Number(x), Number(y)); }
  quadraticCurveTo(cx, cy, x, y) { this._ops.push(3, Number(cx), Number(cy), Number(x), Number(y)); }
  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) { this._ops.push(4, Number(c1x), Number(c1y), Number(c2x), Number(c2y), Number(x), Number(y)); }
  arc(x, y, r, a0, a1, ccw) { this._ops.push(7, Number(x), Number(y), Number(r), Number(a0), Number(a1), ccw ? 1 : 0); }
  arcTo(x1, y1, x2, y2) { this._ops.push(3, Number(x1), Number(y1), Number(x2), Number(y2)); }
  ellipse(x, y, rx, ry, rot, a0, a1, ccw) { this._ops.push(8, Number(x), Number(y), Number(rx), Number(ry), Number(rot) || 0, Number(a0), Number(a1), ccw ? 1 : 0); }
  rect(x, y, w, h) { this._ops.push(6, Number(x), Number(y), Number(w), Number(h)); }
  roundRect(x, y, w, h, radii) {
    const r = Array.isArray(radii) ? Number(radii[0] || 0) : Number(radii || 0);
    this._ops.push(9, Number(x), Number(y), Number(w), Number(h), Number.isFinite(r) ? r : 0);
  }
  get [Symbol.toStringTag]() { return 'Path2D'; }
}
let nextOffscreenKey = 0x80000001;
const canvasKeyOf = (cv) => {
  if (!cv) return 0;
  if (typeof cv[ID] === 'number') return cv[ID];
  if (!cv._okey) def(cv, { _okey: nextOffscreenKey++ });
  return cv._okey;
};
const defaultC2dState = () => ({
  fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, globalCompositeOperation: 'source-over',
  lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0, dash: [],
  shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, shadowOffsetY: 0,
  font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'inherit',
  filter: 'none', imageSmoothingEnabled: true, imageSmoothingQuality: 'low', letterSpacing: '0px', wordSpacing: '0px',
  mat: [1, 0, 0, 1, 0, 0]
});
class CanvasRenderingContext2D {
  constructor(tok, canvas, opts) {
    if (tok !== CANVAS_TOK) throw new TypeError('Illegal constructor');
    def(this, {
      _cv: canvas,
      _st: defaultC2dState(),
      _stack: [],
      _path: [],
      _ops: [],
      _hasPix: false,
      _attrs: {
        alpha: !(opts && opts.alpha === false),
        desynchronized: !!(opts && opts.desynchronized),
        colorSpace: (opts && opts.colorSpace) || 'srgb',
        willReadFrequently: !!(opts && opts.willReadFrequently)
      }
    });
  }
  get canvas() { return this._cv; }
  getContextAttributes() { return { ...this._attrs }; }
  _key() { return canvasKeyOf(this._cv); }
  _dims() { return [Math.max(0, Math.trunc(Number(this._cv && this._cv.width) || 0)), Math.max(0, Math.trunc(Number(this._cv && this._cv.height) || 0))]; }
  _style(v) { return v instanceof CanvasGradient ? v._pack() : (typeof v === 'string' ? v : '#000000'); }
  _strokeSpec() { return [this._st.lineWidth, this._st.lineCap, this._st.lineJoin, this._st.miterLimit, this._st.lineDashOffset, ...this._st.dash]; }
  save() {
    if (this._stack.length < 256) {
      const s = this._st;
      this._stack.push({ ...s, dash: s.dash.slice(), mat: s.mat.slice() });
      if (this._hasPix) {
        const [cw, ch] = this._dims();
        $.plat(442, this._key(), cw, ch, 4);
      }
    }
  }
  restore() {
    if (this._stack.length > 0) {
      this._st = this._stack.pop();
      if (this._hasPix) {
        const [cw, ch] = this._dims();
        $.plat(442, this._key(), cw, ch, 5);
      }
    }
  }
  reset() {
    this._st = defaultC2dState();
    this._stack.length = 0;
    this._path.length = 0;
    this._ops.length = 0;
    if (this._hasPix) {
      const [cw, ch] = this._dims();
      $.plat(440, this._key(), cw, ch);
      this._hasPix = false;
    }
  }
  _mul(a, b, c, d, e, f) {
    const m = this._st.mat;
    const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];
    m[0] = m0 * a + m2 * b;
    m[1] = m1 * a + m3 * b;
    m[2] = m0 * c + m2 * d;
    m[3] = m1 * c + m3 * d;
    m[4] = m0 * e + m2 * f + m4;
    m[5] = m1 * e + m3 * f + m5;
  }
  scale(x, y) { const sx = Number(x), sy = Number(y); if (Number.isFinite(sx) && Number.isFinite(sy)) this._mul(sx, 0, 0, sy, 0, 0); }
  translate(x, y) { const tx = Number(x), ty = Number(y); if (Number.isFinite(tx) && Number.isFinite(ty)) this._mul(1, 0, 0, 1, tx, ty); }
  rotate(angle) { const a = Number(angle); if (!Number.isFinite(a)) return; const c = Math.cos(a), s = Math.sin(a); this._mul(c, s, -s, c, 0, 0); }
  transform(a, b, c, d, e, f) {
    const n = [Number(a), Number(b), Number(c), Number(d), Number(e), Number(f)];
    if (n.every(Number.isFinite)) this._mul(n[0], n[1], n[2], n[3], n[4], n[5]);
  }
  setTransform(a, b, c, d, e, f) {
    if (a && typeof a === 'object') {
      const n = [Number(a.a ?? a.m11 ?? 1), Number(a.b ?? a.m12 ?? 0), Number(a.c ?? a.m21 ?? 0), Number(a.d ?? a.m22 ?? 1), Number(a.e ?? a.m41 ?? 0), Number(a.f ?? a.m42 ?? 0)];
      if (n.every(Number.isFinite)) this._st.mat = n;
      return;
    }
    if (arguments.length === 0) { this._st.mat = [1, 0, 0, 1, 0, 0]; return; }
    const n = [Number(a), Number(b), Number(c), Number(d), Number(e), Number(f)];
    if (n.every(Number.isFinite)) this._st.mat = n;
  }
  resetTransform() { this._st.mat = [1, 0, 0, 1, 0, 0]; }
  getTransform() { return new DOMMatrix(this._st.mat); }
  setLineDash(segs) {
    if (!segs || typeof segs[Symbol.iterator] !== 'function') return;
    const arr = [];
    for (const v of segs) { const n = Number(v); if (!Number.isFinite(n) || n < 0) return; arr.push(n); }
    this._st.dash = (arr.length % 2 === 1) ? arr.concat(arr) : arr;
  }
  getLineDash() { return this._st.dash.slice(); }
  _pt(x, y) {
    const m = this._st.mat;
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  _col(v) { return typeof v === 'string' ? v : '#000000'; }
  _rec(kind, x, y, w, h, col, extra, txt) {
    if (this._cv && typeof this._cv[ID] === 'number') {
      $.plat(421, this._cv[ID], kind, x, y, w, h, this._col(col), this._st.globalAlpha, extra, txt || '');
    }
  }
  clearRect(x, y, w, h) {
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0) {
      this._hasPix = true;
      $.plat(441, this._key(), cw, ch, 3, Number(x), Number(y), Number(w), Number(h), 'rgba(0,0,0,0)', 1, 'clear', this._st.mat, null);
    }
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(3, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), 'rgba(0,0,0,0)', 0, '');
  }
  fillRect(x, y, w, h) {
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0) {
      this._hasPix = true;
      $.plat(441, this._key(), cw, ch, 1, Number(x), Number(y), Number(w), Number(h), this._style(this._st.fillStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, null);
    }
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(1, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), this._st.fillStyle, 0, '');
  }
  strokeRect(x, y, w, h) {
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0) {
      this._hasPix = true;
      $.plat(441, this._key(), cw, ch, 2, Number(x), Number(y), Number(w), Number(h), this._style(this._st.strokeStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, this._strokeSpec());
    }
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(2, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), this._st.strokeStyle, this._st.lineWidth, '');
  }
  beginPath() { this._path.length = 0; this._ops.length = 0; }
  closePath() { if (this._path.length > 0) this._path.push(['Z']); this._ops.push(5); }
  moveTo(x, y) {
    const nx = Number(x), ny = Number(y);
    if (this._path.length < 128) this._path.push(['M', ...this._pt(nx, ny)]);
    this._ops.push(1, nx, ny);
  }
  lineTo(x, y) {
    const nx = Number(x), ny = Number(y);
    if (this._path.length < 128) this._path.push(['L', ...this._pt(nx, ny)]);
    this._ops.push(2, nx, ny);
  }
  quadraticCurveTo(cx, cy, x, y) {
    const nx = Number(x), ny = Number(y);
    if (this._path.length < 128) this._path.push(['L', ...this._pt(nx, ny)]);
    this._ops.push(3, Number(cx), Number(cy), nx, ny);
  }
  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
    const nx = Number(x), ny = Number(y);
    if (this._path.length < 128) this._path.push(['L', ...this._pt(nx, ny)]);
    this._ops.push(4, Number(c1x), Number(c1y), Number(c2x), Number(c2y), nx, ny);
  }
  arc(x, y, r, a0 = 0, a1 = Math.PI * 2, ccw = false) {
    const nx = Number(x), ny = Number(y), nr = Number(r);
    if (this._path.length < 128) {
      const [px, py] = this._pt(nx, ny);
      const m = this._st.mat;
      this._path.push(['C', px, py, nr * Math.hypot(m[0], m[1])]);
    }
    this._ops.push(7, nx, ny, nr, Number(a0), Number(a1), ccw ? 1 : 0);
  }
  arcTo(x1, y1, x2, y2) { this.quadraticCurveTo(x1, y1, x2, y2); }
  ellipse(x, y, rx, ry, rot = 0, a0 = 0, a1 = Math.PI * 2, ccw = false) {
    const nx = Number(x), ny = Number(y), nrx = Number(rx), nry = Number(ry);
    if (this._path.length < 128) {
      const [px, py] = this._pt(nx, ny);
      const m = this._st.mat;
      this._path.push(['C', px, py, nrx * Math.hypot(m[0], m[1])]);
    }
    this._ops.push(8, nx, ny, nrx, nry, Number(rot) || 0, Number(a0), Number(a1), ccw ? 1 : 0);
  }
  rect(x, y, w, h) {
    const nx = Number(x), ny = Number(y), nw = Number(w), nh = Number(h);
    if (this._path.length < 128) {
      const [px, py] = this._pt(nx, ny);
      const m = this._st.mat;
      this._path.push(['R', px, py, nw * Math.hypot(m[0], m[1]), nh * Math.hypot(m[2], m[3])]);
    }
    this._ops.push(6, nx, ny, nw, nh);
  }
  roundRect(x, y, w, h, radii) {
    const nx = Number(x), ny = Number(y), nw = Number(w), nh = Number(h);
    const r = Array.isArray(radii) ? Number(radii[0] || 0) : Number(radii || 0);
    if (this._path.length < 128) {
      const [px, py] = this._pt(nx, ny);
      const m = this._st.mat;
      this._path.push(['R', px, py, nw * Math.hypot(m[0], m[1]), nh * Math.hypot(m[2], m[3])]);
    }
    this._ops.push(9, nx, ny, nw, nh, Number.isFinite(r) ? r : 0);
  }
  fill(a, b) {
    let ops = this._ops, rule = 'nonzero';
    if (a instanceof Path2D) { ops = a._ops; if (typeof b === 'string') rule = b; }
    else if (typeof a === 'string') { rule = a; }
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0 && ops.length > 0) {
      this._hasPix = true;
      $.plat(442, this._key(), cw, ch, 1, ops, rule, this._style(this._st.fillStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, null);
    }
    for (const seg of this._path) {
      if (seg[0] === 'R') this._rec(1, seg[1], seg[2], seg[3], seg[4], this._st.fillStyle, 0, '');
      else if (seg[0] === 'C') this._rec(6, seg[1], seg[2], seg[3], 0, this._st.fillStyle, 0, '');
    }
  }
  stroke(a) {
    const ops = (a instanceof Path2D) ? a._ops : this._ops;
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0 && ops.length > 0) {
      this._hasPix = true;
      $.plat(442, this._key(), cw, ch, 2, ops, 'nonzero', this._style(this._st.strokeStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, this._strokeSpec());
    }
    let lx = 0, ly = 0, sx = 0, sy = 0, has = false;
    for (const seg of this._path) {
      if (seg[0] === 'M') { lx = sx = seg[1]; ly = sy = seg[2]; has = true; }
      else if (seg[0] === 'L') {
        if (has) this._rec(5, lx, ly, seg[1], seg[2], this._st.strokeStyle, this._st.lineWidth, '');
        lx = seg[1]; ly = seg[2]; has = true;
      } else if (seg[0] === 'Z') {
        if (has) this._rec(5, lx, ly, sx, sy, this._st.strokeStyle, this._st.lineWidth, '');
      } else if (seg[0] === 'R') {
        this._rec(2, seg[1], seg[2], seg[3], seg[4], this._st.strokeStyle, this._st.lineWidth, '');
      } else if (seg[0] === 'C') {
        this._rec(6, seg[1], seg[2], seg[3], 0, this._st.strokeStyle, this._st.lineWidth, '');
      }
    }
  }
  clip(a, b) {
    let ops = this._ops, rule = 'nonzero';
    if (a instanceof Path2D) { ops = a._ops; if (typeof b === 'string') rule = b; }
    else if (typeof a === 'string') { rule = a; }
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0 && ops.length > 0) {
      this._hasPix = true;
      $.plat(442, this._key(), cw, ch, 3, ops, rule, '#000000', 1, 'source-over', this._st.mat, null);
    }
  }
  drawFocusIfNeeded() {}
  isPointInPath() { return false; } isPointInStroke() { return false; }
  fillText(text, x, y) {
    const s = String(text);
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0 && s.length > 0) {
      this._hasPix = true;
      $.plat(443, this._key(), cw, ch, 0, s, Number(x), Number(y), this._st.font, this._st.textAlign, this._st.textBaseline, this._st.direction || 'inherit', this._style(this._st.fillStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, null);
    }
    const [px, py] = this._pt(Number(x), Number(y));
    const fm = /(\d+(?:\.\d+)?)px/i.exec(this._st.font);
    const fpx = fm ? Number(fm[1]) : 12;
    this._rec(4, px, py, 0, 0, this._st.fillStyle, fpx, s);
  }
  strokeText(text, x, y) {
    const s = String(text);
    const [cw, ch] = this._dims();
    if (cw > 0 && ch > 0 && s.length > 0) {
      this._hasPix = true;
      $.plat(443, this._key(), cw, ch, 1, s, Number(x), Number(y), this._st.font, this._st.textAlign, this._st.textBaseline, this._st.direction || 'inherit', this._style(this._st.strokeStyle), this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat, this._strokeSpec());
    }
    const [px, py] = this._pt(Number(x), Number(y));
    const fm = /(\d+(?:\.\d+)?)px/i.exec(this._st.font);
    const fpx = fm ? Number(fm[1]) : 12;
    this._rec(4, px, py, 0, 0, this._st.strokeStyle, fpx, s);
  }
  measureText(text) { return new TextMetrics(CANVAS_TOK, $.plat(420, this._st.font, String(text), this._st.direction || 'inherit')); }
  drawImage(img, a, b, c, d, e, f, g, h) {
    if (!img) return;
    const isDomImg = img.localName === 'img' && typeof img[ID] === 'number';
    const sw0 = Math.max(0, Math.trunc(Number(isDomImg ? (img.naturalWidth || img.width) : img.width) || 0));
    const sh0 = Math.max(0, Math.trunc(Number(isDomImg ? (img.naturalHeight || img.height) : img.height) || 0));
    const [cw, ch] = this._dims();
    if (cw <= 0 || ch <= 0 || sw0 <= 0 || sh0 <= 0) return;
    let sx = 0, sy = 0, sw = sw0, sh = sh0, dx = 0, dy = 0, dw = sw0, dh = sh0;
    if (arguments.length === 3) { dx = Number(a); dy = Number(b); }
    else if (arguments.length === 5) { dx = Number(a); dy = Number(b); dw = Number(c); dh = Number(d); }
    else if (arguments.length >= 9) { sx = Number(a); sy = Number(b); sw = Number(c); sh = Number(d); dx = Number(e); dy = Number(f); dw = Number(g); dh = Number(h); }
    if (isDomImg) {
      this._hasPix = true;
      $.plat(449, this._key(), cw, ch, img[ID], sx, sy, sw, sh, dx, dy, dw, dh, this._st.imageSmoothingEnabled ? 1 : 0, this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat);
    } else {
      const sk = canvasKeyOf(img);
      if (sk) {
        this._hasPix = true;
        $.plat(446, this._key(), cw, ch, sk, sw0, sh0, sx, sy, sw, sh, dx, dy, dw, dh, this._st.imageSmoothingEnabled ? 1 : 0, this._st.globalAlpha, this._st.globalCompositeOperation, this._st.mat);
      }
    }
  }
  createLinearGradient(x0, y0, x1, y1) { return new CanvasGradient(1, Number(x0), Number(y0), Number(x1), Number(y1), 0, 0); }
  createRadialGradient(x0, y0, r0, x1, y1, r1) { return new CanvasGradient(2, Number(x0), Number(y0), Number(r0), Number(x1), Number(y1), Number(r1)); }
  createConicGradient(startAngle, x, y) { return new CanvasGradient(3, Number(startAngle), Number(x), Number(y), 0, 0, 0); }
  createPattern() { return new CanvasPattern(); }
  createImageData(w, h) {
    if (w instanceof ImageData) return new ImageData(w.width, w.height);
    return new ImageData(Math.abs(Math.trunc(Number(w))), Math.abs(Math.trunc(Number(h))));
  }
  getImageData(sx, sy, sw, sh) {
    let x = Math.trunc(Number(sx)), y = Math.trunc(Number(sy));
    let w = Math.trunc(Number(sw)), h = Math.trunc(Number(sh));
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      throw new DOMException('The source width or height is zero or invalid.', 'IndexSizeError');
    }
    const [cw, ch] = this._dims();
    const ab = $.plat(444, this._key(), cw, ch, x, y, w, h, ArrayBuffer.prototype);
    return new ImageData(new W.Uint8ClampedArray(ab), w, h);
  }
  putImageData(imgData, dx = 0, dy = 0, dirtyX = 0, dirtyY = 0, dirtyW, dirtyH) {
    if (!(imgData instanceof ImageData)) throw new TypeError("Failed to execute 'putImageData' on 'CanvasRenderingContext2D': parameter 1 is not of type 'ImageData'.");
    const [cw, ch] = this._dims();
    if (cw <= 0 || ch <= 0) return;
    const dw = dirtyW === undefined ? imgData.width : Math.trunc(Number(dirtyW));
    const dh = dirtyH === undefined ? imgData.height : Math.trunc(Number(dirtyH));
    this._hasPix = true;
    $.plat(445, this._key(), cw, ch, imgData.data, imgData.width, imgData.height, Math.trunc(Number(dx) || 0), Math.trunc(Number(dy) || 0), Math.trunc(Number(dirtyX) || 0), Math.trunc(Number(dirtyY) || 0), dw, dh);
  }
  get [Symbol.toStringTag]() { return 'CanvasRenderingContext2D'; }
}
for (const k of ['fillStyle', 'strokeStyle', 'globalCompositeOperation', 'lineCap', 'lineJoin', 'shadowColor', 'font', 'textAlign', 'textBaseline', 'direction', 'filter', 'imageSmoothingQuality', 'letterSpacing', 'wordSpacing']) {
  Object.defineProperty(CanvasRenderingContext2D.prototype, k, {
    configurable: true, enumerable: true,
    get() { return this._st[k]; },
    set(v) { if (v !== null && v !== undefined && v !== '') this._st[k] = (k === 'fillStyle' || k === 'strokeStyle') && (v instanceof CanvasGradient || v instanceof CanvasPattern) ? v : String(v); }
  });
}
for (const k of ['globalAlpha', 'lineWidth', 'miterLimit', 'lineDashOffset', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY']) {
  Object.defineProperty(CanvasRenderingContext2D.prototype, k, {
    configurable: true, enumerable: true,
    get() { return this._st[k]; },
    set(v) { const n = Number(v); if (Number.isFinite(n) && (k !== 'globalAlpha' || (n >= 0 && n <= 1)) && (k !== 'lineWidth' || n > 0) && (k !== 'miterLimit' || n > 0) && (k !== 'shadowBlur' || n >= 0)) this._st[k] = n; }
  });
}
Object.defineProperty(CanvasRenderingContext2D.prototype, 'imageSmoothingEnabled', {
  configurable: true, enumerable: true,
  get() { return this._st.imageSmoothingEnabled; },
  set(v) { this._st.imageSmoothingEnabled = !!v; }
});
const makeCtx2d = (canvas, opts) => new CanvasRenderingContext2D(CANVAS_TOK, canvas, opts);
class WebGLRenderingContext {
  constructor(tok, canvas, opts) {
    if (tok !== CANVAS_TOK) throw new TypeError('Illegal constructor');
    const c2d = new CanvasRenderingContext2D(CANVAS_TOK, canvas, opts);
    def(this, {
      _cv: canvas, _2d: c2d, _cc: [0, 0, 0, 0], _vp: null, _prog: null,
      _buf: null, _attribs: new Map(), _attrs: { alpha: !(opts && opts.alpha === false), depth: true, antialias: true, preserveDrawingBuffer: !!(opts && opts.preserveDrawingBuffer) },
      _err: 0,
    });
  }
  get canvas() { return this._cv; }
  get drawingBufferWidth() { return Math.max(0, Math.trunc(Number(this._cv && this._cv.width) || 0)); }
  get drawingBufferHeight() { return Math.max(0, Math.trunc(Number(this._cv && this._cv.height) || 0)); }
  getContextAttributes() { return { ...this._attrs }; }
  isContextLost() { return false; }
  getError() { const e = this._err; this._err = 0; return e; }
  viewport(x, y, w, h) { this._vp = [Number(x) || 0, Number(y) || 0, Number(w) || 0, Number(h) || 0]; }
  scissor() {}
  enable() {}
  disable() {}
  blendFunc() {}
  depthFunc() {}
  cullFace() {}
  frontFace() {}
  pixelStorei() {}
  flush() {}
  finish() {}
  clearColor(r, g, b, a) { this._cc = [Number(r) || 0, Number(g) || 0, Number(b) || 0, Number(a) ?? 1]; }
  clearDepth() {}
  clearStencil() {}
  clear(mask) {
    if ((Number(mask) & 0x4000) === 0) return;
    const w = this.drawingBufferWidth, h = this.drawingBufferHeight;
    if (w <= 0 || h <= 0) return;
    const [vx, vy, vw, vh] = this._vp || [0, 0, w, h];
    const c = this._cc;
    const r = Math.round(Math.max(0, Math.min(1, c[0])) * 255);
    const g = Math.round(Math.max(0, Math.min(1, c[1])) * 255);
    const b = Math.round(Math.max(0, Math.min(1, c[2])) * 255);
    const a = Math.max(0, Math.min(1, c[3]));
    this._2d.save();
    this._2d.setTransform(1, 0, 0, 1, 0, 0);
    this._2d.globalAlpha = 1;
    this._2d.globalCompositeOperation = 'copy';
    this._2d.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
    this._2d.fillRect(vx, h - vy - vh, vw, vh);
    this._2d.restore();
  }
  createShader(type) { return { _type: type, _src: '', _ok: false }; }
  shaderSource(s, src) { if (s) s._src = String(src || ''); }
  compileShader(s) { if (s) s._ok = true; }
  getShaderParameter(s, p) { if (p === 0x8B81) return !!(s && s._ok); return null; }
  getShaderInfoLog() { return ''; }
  deleteShader() {}
  createProgram() { return { _vs: null, _fs: null, _ok: false, _locs: new Map(), _nextLoc: 0, _wDiv: 1, _fragRgba: [0, 0, 0, 1] }; }
  attachShader(p, s) { if (!p || !s) return; if (s._type === 0x8B31) p._vs = s; else p._fs = s; }
  linkProgram(p) {
    if (!p) return;
    p._ok = true;
    const vs = (p._vs && p._vs._src) || '';
    const wm = /gl_Position\s*=\s*vec4\s*\([^,]+,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*\)/.exec(vs);
    if (wm) { const wv = parseFloat(wm[1]); if (wv && Number.isFinite(wv)) p._wDiv = wv; }
    const fs = (p._fs && p._fs._src) || '';
    const fm = /gl_FragColor\s*=\s*vec4\s*\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)/.exec(fs);
    if (fm) p._fragRgba = [parseFloat(fm[1]) || 0, parseFloat(fm[2]) || 0, parseFloat(fm[3]) || 0, parseFloat(fm[4]) ?? 1];
  }
  getProgramParameter(p, param) { if (param === 0x8B82) return !!(p && p._ok); return null; }
  getProgramInfoLog() { return ''; }
  useProgram(p) { this._prog = p || null; }
  deleteProgram() {}
  createBuffer() { return { _data: null }; }
  bindBuffer(target, buf) { if (target === 0x8892) this._buf = buf || null; }
  bufferData(target, data) {
    if (target !== 0x8892 || !this._buf) return;
    if (data instanceof Float32Array) this._buf._data = new Float32Array(data);
    else if (ArrayBuffer.isView(data)) this._buf._data = new Float32Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 4));
    else if (data instanceof ArrayBuffer) this._buf._data = new Float32Array(data);
  }
  deleteBuffer() {}
  getAttribLocation(p, name) {
    if (!p) return -1;
    const k = String(name);
    if (!p._locs.has(k)) p._locs.set(k, p._nextLoc++);
    return p._locs.get(k);
  }
  enableVertexAttribArray(loc) { const cur = this._attribs.get(loc) || {}; cur.enabled = true; this._attribs.set(loc, cur); }
  disableVertexAttribArray(loc) { const cur = this._attribs.get(loc); if (cur) cur.enabled = false; }
  vertexAttribPointer(loc, size, type, norm, stride, offset) {
    const cur = this._attribs.get(loc) || {};
    cur.size = Number(size) || 2;
    cur.stride = Number(stride) || 0;
    cur.offset = Number(offset) || 0;
    cur.buf = this._buf;
    this._attribs.set(loc, cur);
  }
  getUniformLocation(p, name) { return { _name: String(name) }; }
  uniform1f() {} uniform2f() {} uniform3f() {} uniform4f() {} uniform1i() {} uniformMatrix4fv() {}
  getParameter(p) {
    if (p === 0x1F00) return 'Marrow';
    if (p === 0x1F01) return 'Marrow Software WebGL';
    if (p === 0x1F02) return 'WebGL 1.0';
    if (p === 0x0D33) return 4096;
    return null;
  }
  getExtension() { return null; }
  getSupportedExtensions() { return []; }
  drawArrays(mode, first, count) {
    const p = this._prog;
    if (!p || !count) return;
    let attr = null;
    for (const a of this._attribs.values()) { if (a.enabled && a.buf && a.buf._data) { attr = a; break; } }
    if (!attr) return;
    const data = attr.buf._data, sz = attr.size || 2;
    const step = attr.stride > 0 ? Math.floor(attr.stride / 4) : sz;
    const off0 = Math.floor((attr.offset || 0) / 4);
    const w = this.drawingBufferWidth, h = this.drawingBufferHeight;
    if (w <= 0 || h <= 0) return;
    const [vx, vy, vw, vh] = this._vp || [0, 0, w, h];
    const wd = p._wDiv || 1;
    const pt = i => {
      const base = off0 + (first + i) * step;
      const nx = (data[base] || 0) / wd;
      const ny = (sz >= 2 ? (data[base + 1] || 0) : 0) / wd;
      return [vx + (nx * 0.5 + 0.5) * vw, h - (vy + (ny * 0.5 + 0.5) * vh)];
    };
    const c = p._fragRgba;
    const r = Math.round(Math.max(0, Math.min(1, c[0])) * 255);
    const g = Math.round(Math.max(0, Math.min(1, c[1])) * 255);
    const b = Math.round(Math.max(0, Math.min(1, c[2])) * 255);
    const a = Math.max(0, Math.min(1, c[3]));
    this._2d.save();
    this._2d.setTransform(1, 0, 0, 1, 0, 0);
    this._2d.globalAlpha = 1;
    this._2d.globalCompositeOperation = 'source-over';
    this._2d.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
    const drawTri = (i0, i1, i2) => {
      const p0 = pt(i0), p1 = pt(i1), p2 = pt(i2);
      this._2d.beginPath();
      this._2d.moveTo(p0[0], p0[1]);
      this._2d.lineTo(p1[0], p1[1]);
      this._2d.lineTo(p2[0], p2[1]);
      this._2d.closePath();
      this._2d.fill();
    };
    if (mode === 4) { for (let i = 0; i + 2 < count; i += 3) drawTri(i, i + 1, i + 2); }
    else if (mode === 5) { for (let i = 0; i + 2 < count; i++) drawTri(i, i + 1, i + 2); }
    else if (mode === 6) { for (let i = 1; i + 1 < count; i++) drawTri(0, i, i + 1); }
    this._2d.restore();
  }
  get [Symbol.toStringTag]() { return 'WebGLRenderingContext'; }
}
const _GL_CONSTS = {
  COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x0100, STENCIL_BUFFER_BIT: 0x0400,
  POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3, TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
  ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88E4, DYNAMIC_DRAW: 0x88E8, STREAM_DRAW: 0x88E0,
  BYTE: 0x1400, UNSIGNED_BYTE: 0x1401, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403, INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406,
  FRAGMENT_SHADER: 0x8B30, VERTEX_SHADER: 0x8B31, COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82,
  RGBA: 0x1908, RGB: 0x1907, NO_ERROR: 0, BLEND: 0x0BE2, DEPTH_TEST: 0x0B71, CULL_FACE: 0x0B44, SCISSOR_TEST: 0x0C11,
  SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, VENDOR: 0x1F00, RENDERER: 0x1F01, VERSION: 0x1F02, MAX_TEXTURE_SIZE: 0x0D33,
};
Object.assign(WebGLRenderingContext, _GL_CONSTS);
Object.assign(WebGLRenderingContext.prototype, _GL_CONSTS);
const makeCtxWebgl = (canvas, opts) => new WebGLRenderingContext(CANVAS_TOK, canvas, opts);
class OffscreenCanvas extends EventTarget {
  constructor(width = 0, height = 0) {
    super();
    const w = Math.max(0, Math.trunc(Number(width) || 0)), h = Math.max(0, Math.trunc(Number(height) || 0));
    def(this, { _w: w, _h: h, _c2d: null });
  }
  get width() { return this._w; }
  set width(v) { this._w = Math.max(0, Math.trunc(Number(v) || 0)); if (this._c2d) this._c2d.reset(); }
  get height() { return this._h; }
  set height(v) { this._h = Math.max(0, Math.trunc(Number(v) || 0)); if (this._c2d) this._c2d.reset(); }
  getContext(type, opts) {
    const k = String(type || '').toLowerCase();
    if (k === '2d') return this._c2d || (this._c2d = makeCtx2d(this, opts));
    return null;
  }
  convertToBlob(opts = {}) {
    const mime = (opts && opts.type) || 'image/png';
    if (this._w <= 0 || this._h <= 0) return Promise.resolve(new Blob([], { type: mime }));
    const ab = $.plat(447, canvasKeyOf(this), this._w, this._h, 0, ArrayBuffer.prototype);
    return Promise.resolve(new Blob([new W.Uint8Array(ab)], { type: mime }));
  }
  transferToImageBitmap() { return { width: this._w, height: this._h, close() {} }; }
  get [Symbol.toStringTag]() { return 'OffscreenCanvas'; }
}

// ---- FontFace & FontFaceSet (`document.fonts`) backed by pure-Blood `marrow_shape` ----
const extractFontUrl = (src) => {
  const s = String(src || '').trim();
  const m = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/i.exec(s);
  return m ? (m[1] || m[2] || m[3] || '') : '';
};
class FontFace {
  constructor(family, source, desc = {}) {
    this.family = String(family);
    this.style = (desc && desc.style) || 'normal';
    this.weight = (desc && desc.weight) || 'normal';
    this.stretch = (desc && desc.stretch) || 'normal';
    this.unicodeRange = (desc && desc.unicodeRange) || 'U+0-10FFFF';
    this.variant = (desc && desc.variant) || 'normal';
    this.display = (desc && desc.display) || 'auto';
    def(this, { _fid: 0, _src: source, _inSet: false, _loadP: null });
    if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
      try {
        this._fid = $.plat(425, this.family, source, String(this.weight), String(this.style), 0);
        this._src = null;
        this.status = 'loaded';
        this.loaded = Promise.resolve(this);
      } catch (e) {
        this._src = null;
        this.status = 'error';
        const err = new DOMException(String((e && e.message) || e), 'SyntaxError');
        this.loaded = Promise.reject(err);
        this.loaded.catch(() => {});
      }
    } else {
      this.status = 'unloaded';
      let res, rej;
      this.loaded = new Promise((ok, no) => { res = ok; rej = no; });
      this.loaded.catch(() => {});
      def(this, { _res: res, _rej: rej });
    }
  }
  load() {
    if (this.status === 'loaded' || this.status === 'error') return this.loaded;
    if (this._loadP) return this._loadP;
    const u = extractFontUrl(this._src);
    if (!u || typeof W.fetch !== 'function') {
      this.status = 'error';
      const err = new DOMException('Invalid or unsupported FontFace source', 'NetworkError');
      if (this._rej) this._rej(err);
      this._src = null; this._res = null; this._rej = null;
      return this.loaded;
    }
    this.status = 'loading';
    this._loadP = W.fetch(u).then(resp => {
      if (!resp || !resp.ok) throw new DOMException('HTTP ' + (resp ? resp.status : 0) + ' loading font ' + u, 'NetworkError');
      return resp.arrayBuffer();
    }).then(ab => {
      this._fid = $.plat(425, this.family, ab, String(this.weight), String(this.style), 1);
      if (this._inSet && this._fid > 0) $.plat(426, 1, this._fid);
      this.status = 'loaded';
      const res = this._res;
      this._src = null; this._res = null; this._rej = null; this._loadP = null;
      if (res) res(this);
      return this;
    }).catch(e => {
      this.status = 'error';
      const err = e instanceof Error ? e : new DOMException(String(e), 'NetworkError');
      const rej = this._rej;
      this._src = null; this._res = null; this._rej = null; this._loadP = null;
      if (rej) rej(err);
      throw err;
    });
    return this._loadP;
  }
  get [Symbol.toStringTag]() { return 'FontFace'; }
}
class FontFaceSet extends EventTarget {
  constructor() {
    super();
    def(this, { _s: new Set(), _cssSeen: new Set(), _styleSig: '' });
    this.status = 'loaded';
  }
  _scanAtFontFace() {
    const doc = W.document;
    if (!doc || typeof doc.querySelectorAll !== 'function') return;
    const els = doc.querySelectorAll('style');
    let sig = '';
    for (let i = 0; i < els.length; i++) sig += (els[i].textContent || '') + '\x00';
    if (sig === this._styleSig) return;
    this._styleSig = sig;
    if (sig.indexOf('@font-face') < 0 && sig.indexOf('@FONT-FACE') < 0) return;
    const re = /@font-face\s*\{([^}]*)\}/gi;
    let m;
    while ((m = re.exec(sig)) !== null) {
      const body = m[1];
      const fm = /font-family\s*:\s*([^;]+)/i.exec(body);
      const sm = /src\s*:\s*([^;]+)/i.exec(body);
      if (!fm || !sm) continue;
      const fam = fm[1].trim().replace(/^["']|["']$/g, '');
      const url = extractFontUrl(sm[1]);
      if (!fam || !url) continue;
      const wm = /font-weight\s*:\s*([^;]+)/i.exec(body);
      const stm = /font-style\s*:\s*([^;]+)/i.exec(body);
      const weight = wm ? wm[1].trim() : 'normal';
      const style = stm ? stm[1].trim() : 'normal';
      const key = fam + '|' + weight + '|' + style + '|' + url;
      if (this._cssSeen.has(key)) continue;
      this._cssSeen.add(key);
      const ff = new FontFace(fam, 'url("' + url + '")', { weight, style });
      ff._fromCss = true;
      ff.status = $.plat(423) > 0 ? 'loading' : 'loaded';
      this._s.add(ff);
      ff._inSet = true;
    }
  }
  get ready() {
    this._scanAtFontFace();
    const pending = [];
    for (const ff of this._s) {
      if (ff._fromCss) continue;
      if (ff.status === 'unloaded') pending.push(ff.load().catch(() => {}));
      else if (ff.status === 'loading') pending.push(ff.loaded.catch(() => {}));
    }
    if ($.plat(423) > 0) {
      if (!this._natP) this._natP = new Promise(r => { this._natRes = r; });
      pending.push(this._natP);
    }
    if (!pending.length) { this.status = 'loaded'; return Promise.resolve(this); }
    this.status = 'loading';
    return Promise.all(pending).then(() => { this.status = 'loaded'; return this; });
  }
  _notifyNativeReady() {
    for (const ff of this._s) {
      if (ff._fromCss && ff.status === 'loading') ff.status = 'loaded';
    }
    if (this._natRes) {
      const r = this._natRes;
      this._natRes = null;
      this._natP = null;
      r();
    }
  }
  get size() { this._scanAtFontFace(); return this._s.size; }
  add(ff) {
    if (!ff || !(ff instanceof FontFace)) return this;
    if (!this._s.has(ff)) {
      this._s.add(ff);
      ff._inSet = true;
      if (ff._fid > 0) $.plat(426, 1, ff._fid);
      else if (ff.status === 'unloaded') ff.load().catch(() => {});
    }
    return this;
  }
  delete(ff) {
    const ok = this._s.delete(ff);
    if (ok && ff) {
      ff._inSet = false;
      if (ff._fid > 0) $.plat(426, 0, ff._fid);
    }
    return ok;
  }
  has(ff) { this._scanAtFontFace(); return this._s.has(ff); }
  clear() {
    for (const ff of this._s) ff._inSet = false;
    this._s.clear();
    $.plat(426, 2, 0);
  }
  check(font, text) {
    this._scanAtFontFace();
    if (typeof font !== 'string' || !font.trim().length) return false;
    return !!$.plat(427, font, text === undefined ? '' : String(text));
  }
  load(font, text) {
    this._scanAtFontFace();
    void font; void text;
    const ps = [];
    for (const ff of this._s) {
      if (ff.status === 'unloaded' || ff.status === 'loading') ps.push(ff.load().catch(() => ff));
      else ps.push(Promise.resolve(ff));
    }
    return Promise.all(ps);
  }
  forEach(f, t) { this._scanAtFontFace(); this._s.forEach((v, k) => f.call(t, v, k, this)); }
  entries() { this._scanAtFontFace(); return this._s.entries(); }
  keys() { this._scanAtFontFace(); return this._s.keys(); }
  values() { this._scanAtFontFace(); return this._s.values(); }
  [Symbol.iterator]() { this._scanAtFontFace(); return this._s.values(); }
  get [Symbol.toStringTag]() { return 'FontFaceSet'; }
}
handlers(FontFaceSet.prototype, ['loading', 'loadingdone', 'loadingerror']);
let _fontsSet = null;
const makeFonts = () => (_fontsSet = new FontFaceSet());
const onFontsReady = () => { if (_fontsSet) _fontsSet._notifyNativeReady(); };

// ---- Cooperative Prioritized Task Scheduling (`scheduler.yield` / `scheduler.postTask`) ----
const TASK_PRIOS = { 'user-blocking': 0, 'user-visible': 0, background: 1 };
class TaskSignal extends W.AbortSignal {
  get priority() { return this._pr || 'user-visible'; }
  get [Symbol.toStringTag]() { return 'TaskSignal'; }
}
handlers(TaskSignal.prototype, ['prioritychange']);
class TaskController extends W.AbortController {
  constructor(o = {}) {
    super();
    const p = o && o.priority !== undefined ? String(o.priority) : 'user-visible';
    if (!(p in TASK_PRIOS)) throw new TypeError(`Invalid task priority '${p}'`);
    Object.setPrototypeOf(this.signal, TaskSignal.prototype);
    def(this.signal, { _pr: p });
  }
  setPriority(p) {
    p = String(p);
    if (!(p in TASK_PRIOS)) throw new TypeError(`Invalid task priority '${p}'`);
    if (this.signal._pr === p) return;
    this.signal._pr = p;
    fire(this.signal, new Event('prioritychange'));
  }
  get [Symbol.toStringTag]() { return 'TaskController'; }
}
const scheduler = {
  yield(o = {}) {
    const sig = o && o.signal;
    if (sig && sig.aborted) return Promise.reject(sig.reason);
    return new Promise((ok, no) => {
      let tid = 0, done = false;
      const onAbort = () => { if (done) return; done = true; if (tid) clearTimeout(tid); no(sig.reason); };
      if (sig) sig.addEventListener('abort', onAbort, { once: true });
      tid = setTimeout(() => { if (done) return; done = true; if (sig) sig.removeEventListener('abort', onAbort); ok(undefined); }, 0);
    });
  },
  postTask(cb, o = {}) {
    if (typeof cb !== 'function') return Promise.reject(new TypeError("Failed to execute 'postTask' on 'Scheduler': parameter 1 is not of type 'Function'."));
    const sig = o && o.signal;
    const prio = o && o.priority !== undefined ? String(o.priority) : (sig && sig.priority ? String(sig.priority) : 'user-visible');
    if (!(prio in TASK_PRIOS)) return Promise.reject(new TypeError(`Invalid task priority '${prio}'`));
    const delay = o && o.delay !== undefined ? Number(o.delay) : 0;
    if (!Number.isFinite(delay) || delay < 0) return Promise.reject(new TypeError("Failed to execute 'postTask' on 'Scheduler': delay must be a non-negative number."));
    if (sig && sig.aborted) return Promise.reject(sig.reason);
    const ms = Math.max(delay, TASK_PRIOS[prio]);
    return new Promise((ok, no) => {
      let tid = 0, settled = false;
      const onAbort = () => { if (settled) return; settled = true; if (tid) clearTimeout(tid); no(sig.reason); };
      if (sig) sig.addEventListener('abort', onAbort, { once: true });
      tid = setTimeout(() => {
        if (settled) return; settled = true;
        if (sig) sig.removeEventListener('abort', onAbort);
        try { ok(cb()); } catch (e) { no(e); }
      }, ms);
    });
  }
};

// ---- User Timing L3, Navigation Timing, Resource Timing & PerformanceObserver ----
class PerformanceEntry {
  constructor(n, t, s, d) { def(this, { _n: String(n), _t: String(t), _s: Number(s), _d: Number(d) }); }
  get name() { return this._n; }
  get entryType() { return this._t; }
  get startTime() { return this._s; }
  get duration() { return this._d; }
  toJSON() { return { name: this._n, entryType: this._t, startTime: this._s, duration: this._d }; }
  get [Symbol.toStringTag]() { return 'PerformanceEntry'; }
}
class PerformanceMark extends PerformanceEntry {
  constructor(n, o = {}) { super(n, 'mark', o && o.startTime !== undefined ? Number(o.startTime) : $.now() - $.started(), 0); def(this, { _det: o && o.detail !== undefined ? structuredClone(o.detail) : null }); }
  get detail() { return this._det; }
  get [Symbol.toStringTag]() { return 'PerformanceMark'; }
}
class PerformanceMeasure extends PerformanceEntry {
  constructor(n, s, d, det = null) { super(n, 'measure', s, d); def(this, { _det: det }); }
  get detail() { return this._det; }
  get [Symbol.toStringTag]() { return 'PerformanceMeasure'; }
}
class PerformanceResourceTiming extends PerformanceEntry {
  constructor(name, initType, start, dur, xfer, status) {
    super(name, 'resource', start, dur);
    const st = Number(start), du = Number(dur), xf = Number(xfer) || 0, rs = Number(status) || 0;
    def(this, {
      _it: String(initType || 'fetch'), _nhp: 'h2', _dt: '', _st: [],
      _ws: 0, _rs: 0, _re: 0, _fs: st, _dls: st, _dle: st,
      _cs: st, _ce: st, _scs: st, _rqs: st, _rps: st + du, _rpe: st + du,
      _ts: xf, _ebs: xf, _dbs: xf, _rst: rs
    });
  }
  get initiatorType() { return this._it; }
  get nextHopProtocol() { return this._nhp; }
  get deliveryType() { return this._dt; }
  get serverTiming() { return this._st; }
  get workerStart() { return this._ws; }
  get redirectStart() { return this._rs; }
  get redirectEnd() { return this._re; }
  get fetchStart() { return this._fs; }
  get domainLookupStart() { return this._dls; }
  get domainLookupEnd() { return this._dle; }
  get connectStart() { return this._cs; }
  get connectEnd() { return this._ce; }
  get secureConnectionStart() { return this._scs; }
  get requestStart() { return this._rqs; }
  get responseStart() { return this._rps; }
  get responseEnd() { return this._rpe; }
  get transferSize() { return this._ts; }
  get encodedBodySize() { return this._ebs; }
  get decodedBodySize() { return this._dbs; }
  get responseStatus() { return this._rst; }
  toJSON() {
    return {
      name: this._n, entryType: this._t, startTime: this._s, duration: this._d,
      initiatorType: this._it, nextHopProtocol: this._nhp, deliveryType: this._dt, serverTiming: this._st,
      workerStart: this._ws, redirectStart: this._rs, redirectEnd: this._re, fetchStart: this._fs,
      domainLookupStart: this._dls, domainLookupEnd: this._dle, connectStart: this._cs, connectEnd: this._ce,
      secureConnectionStart: this._scs, requestStart: this._rqs, responseStart: this._rps, responseEnd: this._rpe,
      transferSize: this._ts, encodedBodySize: this._ebs, decodedBodySize: this._dbs, responseStatus: this._rst
    };
  }
  get [Symbol.toStringTag]() { return 'PerformanceResourceTiming'; }
}
class PerformanceNavigationTiming extends PerformanceResourceTiming {
  constructor(url, domInter, loadEnd, xfer) {
    super(url, 'navigation', 0, loadEnd, xfer, 200);
    const di = Number(domInter) || 0, le = Number(loadEnd) || 0;
    def(this, { _t: 'navigation', _nt: 'navigate', _di: di, _dcls: di, _dcle: di, _dc: le, _les: le, _lee: le, _ues: 0, _uee: 0, _rc: 0 });
  }
  get type() { return this._nt; }
  get redirectCount() { return this._rc; }
  get unloadEventStart() { return this._ues; }
  get unloadEventEnd() { return this._uee; }
  get domInteractive() { return this._di; }
  get domContentLoadedEventStart() { return this._dcls; }
  get domContentLoadedEventEnd() { return this._dcle; }
  get domComplete() { return this._dc; }
  get loadEventStart() { return this._les; }
  get loadEventEnd() { return this._lee; }
  toJSON() {
    return {
      ...super.toJSON(), type: this._nt, redirectCount: this._rc,
      unloadEventStart: this._ues, unloadEventEnd: this._uee,
      domInteractive: this._di, domContentLoadedEventStart: this._dcls, domContentLoadedEventEnd: this._dcle,
      domComplete: this._dc, loadEventStart: this._les, loadEventEnd: this._lee
    };
  }
  get [Symbol.toStringTag]() { return 'PerformanceNavigationTiming'; }
}
let perfEntries = null, perfObservers = null;
const notifyPerfObs = entry => { if (!perfObservers || perfObservers.size === 0) return; for (const ob of perfObservers) ob._push(entry); };
const buildNavEntry = () => { const n = $.plat(400); return new PerformanceNavigationTiming(n[0], n[1], n[2], n[3]); };
const buildResourceEntries = () => {
  const raw = $.plat(401), out = [];
  for (let i = 0; i < raw.length; i += 6) out.push(new PerformanceResourceTiming(raw[i], raw[i + 1], raw[i + 2], raw[i + 3], raw[i + 4], raw[i + 5]));
  return out;
};
const perfNotifyResource = url => {
  if (!perfObservers || perfObservers.size === 0) return;
  const list = buildResourceEntries();
  for (let i = list.length - 1; i >= 0; i--) if (list[i].name === url) { notifyPerfObs(list[i]); return; }
};
const PERF_NAV = /^(navigationStart|unloadEventStart|unloadEventEnd|redirectStart|redirectEnd|fetchStart|domainLookupStart|domainLookupEnd|connectStart|connectEnd|secureConnectionStart|requestStart|responseStart|responseEnd|domLoading|domInteractive|domContentLoadedEventStart|domContentLoadedEventEnd|domComplete|loadEventStart|loadEventEnd)$/;
const perfTime = v => {
  if (typeof v === 'number') return v;
  const s = String(v);
  if (perfEntries) for (let i = perfEntries.length - 1; i >= 0; i--) if (perfEntries[i].entryType === 'mark' && perfEntries[i].name === s) return perfEntries[i].startTime;
  if (PERF_NAV.test(s)) return 0;
  throw new DOMException(`The mark '${s}' does not exist.`, 'SyntaxError');
};
const perfMark = (name, o = {}) => { const m = new PerformanceMark(name, o); (perfEntries || (perfEntries = [])).push(m); notifyPerfObs(m); return m; };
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
  const m = new PerformanceMeasure(name, st, en - st, det); (perfEntries || (perfEntries = [])).push(m); notifyPerfObs(m); return m;
};
const perfGetEntries = () => [buildNavEntry(), ...buildResourceEntries(), ...(perfEntries || [])].sort((a, b) => a.startTime - b.startTime);
const perfGetByType = t => {
  const k = String(t);
  if (k === 'navigation') return [buildNavEntry()];
  if (k === 'resource') return buildResourceEntries();
  return perfEntries ? perfEntries.filter(e => e.entryType === k) : [];
};
const perfGetByName = (n, t) => { const name = String(n); return (t !== undefined ? perfGetByType(t) : perfGetEntries()).filter(e => e.name === name); };
const perfClearMarks = n => { if (!perfEntries) return; perfEntries = n === undefined ? perfEntries.filter(e => e.entryType !== 'mark') : perfEntries.filter(e => !(e.entryType === 'mark' && e.name === String(n))); };
const perfClearMeasures = n => { if (!perfEntries) return; perfEntries = n === undefined ? perfEntries.filter(e => e.entryType !== 'measure') : perfEntries.filter(e => !(e.entryType === 'measure' && e.name === String(n))); };
class PerformanceObserverEntryList {
  constructor(list) { def(this, { _l: Array.isArray(list) ? list.slice() : [] }); }
  getEntries() { return this._l.slice(); }
  getEntriesByType(t) { return this._l.filter(e => e.entryType === String(t)); }
  getEntriesByName(n, t) { return this._l.filter(e => e.name === String(n) && (t === undefined || e.entryType === String(t))); }
  get [Symbol.toStringTag]() { return 'PerformanceObserverEntryList'; }
}
class PerformanceEventTiming extends PerformanceEntry {
  constructor(n = '', s = 0, d = 0) {
    super(n, 'event', s, d);
    const st = Number(s) || 0, du = Number(d) || 0;
    def(this, { _ps: st, _pe: st + du, _canc: false, _tgt: null, _iid: 0 });
  }
  get processingStart() { return this._ps; }
  get processingEnd() { return this._pe; }
  get cancelable() { return this._canc; }
  get target() { return this._tgt; }
  get interactionId() { return this._iid; }
  get [Symbol.toStringTag]() { return 'PerformanceEventTiming'; }
}
const makePerfList = list => new PerformanceObserverEntryList(list);

// ---- Geometry Interfaces: DOMPoint, DOMQuad, DOMMatrix / WebKitCSSMatrix ----
class DOMPointReadOnly {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    def(this, { _x: Number(x), _y: Number(y), _z: Number(z), _w: Number(w) });
  }
  get x() { return this._x; } get y() { return this._y; } get z() { return this._z; } get w() { return this._w; }
  matrixTransform(m) {
    const mx = m instanceof DOMMatrixReadOnly ? m : new DOMMatrixReadOnly(m);
    const x = this._x, y = this._y, z = this._z, w = this._w;
    return new DOMPoint(
      mx.m11 * x + mx.m21 * y + mx.m31 * z + mx.m41 * w,
      mx.m12 * x + mx.m22 * y + mx.m32 * z + mx.m42 * w,
      mx.m13 * x + mx.m23 * y + mx.m33 * z + mx.m43 * w,
      mx.m14 * x + mx.m24 * y + mx.m34 * z + mx.m44 * w
    );
  }
  toJSON() { return { x: this._x, y: this._y, z: this._z, w: this._w }; }
  static fromPoint(o = {}) { return new this(o.x ?? 0, o.y ?? 0, o.z ?? 0, o.w ?? 1); }
  get [Symbol.toStringTag]() { return 'DOMPointReadOnly'; }
}
class DOMPoint extends DOMPointReadOnly {
  get x() { return this._x; } set x(v) { this._x = Number(v); }
  get y() { return this._y; } set y(v) { this._y = Number(v); }
  get z() { return this._z; } set z(v) { this._z = Number(v); }
  get w() { return this._w; } set w(v) { this._w = Number(v); }
  get [Symbol.toStringTag]() { return 'DOMPoint'; }
}
class DOMQuad {
  constructor(p1 = {}, p2 = {}, p3 = {}, p4 = {}) {
    this.p1 = DOMPoint.fromPoint(p1); this.p2 = DOMPoint.fromPoint(p2);
    this.p3 = DOMPoint.fromPoint(p3); this.p4 = DOMPoint.fromPoint(p4);
  }
  getBounds() {
    const xs = [this.p1.x, this.p2.x, this.p3.x, this.p4.x], ys = [this.p1.y, this.p2.y, this.p3.y, this.p4.y];
    const minX = Math.min(...xs), minY = Math.min(...ys);
    return new W.DOMRect(minX, minY, Math.max(...xs) - minX, Math.max(...ys) - minY);
  }
  toJSON() { return { p1: this.p1.toJSON(), p2: this.p2.toJSON(), p3: this.p3.toJSON(), p4: this.p4.toJSON() }; }
  static fromRect(o = {}) { const x = Number(o.x || 0), y = Number(o.y || 0), w = Number(o.width || 0), h = Number(o.height || 0); return new DOMQuad({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }); }
  static fromQuad(o = {}) { return new DOMQuad(o.p1, o.p2, o.p3, o.p4); }
  get [Symbol.toStringTag]() { return 'DOMQuad'; }
}
const matIdent = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const matMul = (A, B) => {
  const O = new Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      O[col * 4 + row] = A[row] * B[col * 4] + A[4 + row] * B[col * 4 + 1] + A[8 + row] * B[col * 4 + 2] + A[12 + row] * B[col * 4 + 3];
    }
  }
  return O;
};
const parseAngleRad = s => {
  const m = /^(-?\d+(?:\.\d+)?|\.\d+)(deg|rad|grad|turn)?$/i.exec(String(s).trim());
  if (!m) return 0;
  const v = +m[1], u = (m[2] || 'deg').toLowerCase();
  return u === 'rad' ? v : u === 'grad' ? v * Math.PI / 200 : u === 'turn' ? v * Math.PI * 2 : v * Math.PI / 180;
};
const parseCssLen = s => {
  const m = /^(-?\d+(?:\.\d+)?|\.\d+)(px|em|rem)?$/i.exec(String(s).trim());
  if (!m) return Number.parseFloat(s) || 0;
  const v = +m[1], u = (m[2] || 'px').toLowerCase();
  return (u === 'em' || u === 'rem') ? v * 16 : v;
};
const parseTransformStr = raw => {
  const s = String(raw || '').trim();
  if (!s || s === 'none') return { m: matIdent(), is2D: true };
  let cur = matIdent(), is2D = true;
  const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let match, any = false;
  while ((match = re.exec(s))) {
    any = true;
    const fn = match[1].toLowerCase(), args = match[2].split(',').map(x => x.trim()).filter(Boolean);
    let step = matIdent();
    if (fn === 'matrix' && args.length === 6) {
      const n = args.map(Number);
      if (n.some(Number.isNaN)) throw new DOMException(`Failed to parse '${raw}'`, 'SyntaxError');
      step = [n[0], n[1], 0, 0, n[2], n[3], 0, 0, 0, 0, 1, 0, n[4], n[5], 0, 1];
    } else if (fn === 'matrix3d' && args.length === 16) {
      const n = args.map(Number);
      if (n.some(Number.isNaN)) throw new DOMException(`Failed to parse '${raw}'`, 'SyntaxError');
      step = n; is2D = false;
    } else if (fn === 'translate' || fn === 'translatex' || fn === 'translatey') {
      const tx = fn === 'translatey' ? 0 : parseCssLen(args[0] || '0');
      const ty = fn === 'translatey' ? parseCssLen(args[0] || '0') : parseCssLen(args[1] || '0');
      step[12] = tx; step[13] = ty;
    } else if (fn === 'translate3d') {
      step[12] = parseCssLen(args[0] || '0'); step[13] = parseCssLen(args[1] || '0'); step[14] = parseCssLen(args[2] || '0');
      if (step[14] !== 0) is2D = false;
    } else if (fn === 'translatez') {
      step[14] = parseCssLen(args[0] || '0'); is2D = false;
    } else if (fn === 'scale' || fn === 'scalex' || fn === 'scaley') {
      const sx = fn === 'scaley' ? 1 : (Number(args[0]) || 0);
      const sy = fn === 'scalex' ? 1 : (args[1] !== undefined ? Number(args[1]) : (fn === 'scaley' ? Number(args[0]) : sx));
      step[0] = sx; step[5] = sy;
    } else if (fn === 'scale3d') {
      step[0] = Number(args[0] ?? 1); step[5] = Number(args[1] ?? 1); step[10] = Number(args[2] ?? 1); is2D = false;
    } else if (fn === 'rotate' || fn === 'rotatez') {
      const rad = parseAngleRad(args[0] || '0'), c = Math.cos(rad), sn = Math.sin(rad);
      step[0] = c; step[1] = sn; step[4] = -sn; step[5] = c;
    } else if (fn === 'skewx' || fn === 'skewy' || fn === 'skew') {
      const ax = fn === 'skewy' ? 0 : parseAngleRad(args[0] || '0');
      const ay = fn === 'skewy' ? parseAngleRad(args[0] || '0') : parseAngleRad(args[1] || '0');
      step[4] = Math.tan(ax); step[1] = Math.tan(ay);
    }
    cur = matMul(cur, step);
  }
  if (!any) throw new DOMException(`Failed to parse '${raw}'`, 'SyntaxError');
  return { m: cur, is2D };
};
const initMatrix = init => {
  if (init === undefined) return { m: matIdent(), is2D: true };
  if (typeof init === 'string') return parseTransformStr(init);
  if (Array.isArray(init) || $.taKind(init) >= 0) {
    const a = Array.from(init, Number);
    if (a.length === 6) return { m: [a[0], a[1], 0, 0, a[2], a[3], 0, 0, 0, 0, 1, 0, a[4], a[5], 0, 1], is2D: true };
    if (a.length === 16) return { m: a, is2D: false };
    throw new TypeError(`Failed to construct 'DOMMatrix': Sequence must contain 6 or 16 elements, got ${a.length}.`);
  }
  if (init && typeof init === 'object') {
    const m = matIdent();
    m[0] = Number(init.m11 ?? init.a ?? 1); m[1] = Number(init.m12 ?? init.b ?? 0);
    m[2] = Number(init.m13 ?? 0); m[3] = Number(init.m14 ?? 0);
    m[4] = Number(init.m21 ?? init.c ?? 0); m[5] = Number(init.m22 ?? init.d ?? 1);
    m[6] = Number(init.m23 ?? 0); m[7] = Number(init.m24 ?? 0);
    m[8] = Number(init.m31 ?? 0); m[9] = Number(init.m32 ?? 0);
    m[10] = Number(init.m33 ?? 1); m[11] = Number(init.m34 ?? 0);
    m[12] = Number(init.m41 ?? init.e ?? 0); m[13] = Number(init.m42 ?? init.f ?? 0);
    m[14] = Number(init.m43 ?? 0); m[15] = Number(init.m44 ?? 1);
    const has3d = m[2] !== 0 || m[3] !== 0 || m[6] !== 0 || m[7] !== 0 || m[8] !== 0 || m[9] !== 0 || m[10] !== 1 || m[11] !== 0 || m[14] !== 0 || m[15] !== 1;
    const is2D = init.is2D !== undefined ? (!!init.is2D && !has3d) : !has3d;
    return { m, is2D };
  }
  throw new TypeError("Failed to construct 'DOMMatrix': invalid argument.");
};
class DOMMatrixReadOnly {
  constructor(init) {
    const { m, is2D } = initMatrix(init);
    def(this, { _m: m, _2d: is2D });
  }
  get a() { return this._m[0]; } get b() { return this._m[1]; }
  get c() { return this._m[4]; } get d() { return this._m[5]; }
  get e() { return this._m[12]; } get f() { return this._m[13]; }
  get m11() { return this._m[0]; } get m12() { return this._m[1]; } get m13() { return this._m[2]; } get m14() { return this._m[3]; }
  get m21() { return this._m[4]; } get m22() { return this._m[5]; } get m23() { return this._m[6]; } get m24() { return this._m[7]; }
  get m31() { return this._m[8]; } get m32() { return this._m[9]; } get m33() { return this._m[10]; } get m34() { return this._m[11]; }
  get m41() { return this._m[12]; } get m42() { return this._m[13]; } get m43() { return this._m[14]; } get m44() { return this._m[15]; }
  get is2D() { return this._2d; }
  get isIdentity() {
    const m = this._m;
    return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 0 && m[5] === 1 && m[6] === 0 && m[7] === 0 && m[8] === 0 && m[9] === 0 && m[10] === 1 && m[11] === 0 && m[12] === 0 && m[13] === 0 && m[14] === 0 && m[15] === 1;
  }
  _clone() { const d = new DOMMatrix(); d._m = this._m.slice(); d._2d = this._2d; return d; }
  translate(tx = 0, ty = 0, tz = 0) { return this._clone().translateSelf(tx, ty, tz); }
  scale(sx = 1, sy, sz = 1, ox = 0, oy = 0, oz = 0) { return this._clone().scaleSelf(sx, sy, sz, ox, oy, oz); }
  scale3d(s = 1, ox = 0, oy = 0, oz = 0) { return this._clone().scaleSelf(s, s, s, ox, oy, oz); }
  rotate(rx = 0, ry, rz) { return this._clone().rotateSelf(rx, ry, rz); }
  multiply(other) { return this._clone().multiplySelf(other); }
  inverse() { return this._clone().invertSelf(); }
  flipX() { return this.multiply(new DOMMatrix([-1, 0, 0, 1, 0, 0])); }
  flipY() { return this.multiply(new DOMMatrix([1, 0, 0, -1, 0, 0])); }
  transformPoint(p = {}) { return DOMPointReadOnly.fromPoint(p).matrixTransform(this); }
  toFloat32Array() { return new W.Float32Array(this._m); }
  toFloat64Array() { return new W.Float64Array(this._m); }
  toJSON() {
    const m = this._m;
    return { a: m[0], b: m[1], c: m[4], d: m[5], e: m[12], f: m[13], m11: m[0], m12: m[1], m13: m[2], m14: m[3], m21: m[4], m22: m[5], m23: m[6], m24: m[7], m31: m[8], m32: m[9], m33: m[10], m34: m[11], m41: m[12], m42: m[13], m43: m[14], m44: m[15], is2D: this._2d, isIdentity: this.isIdentity };
  }
  toString() {
    const m = this._m;
    return this._2d ? `matrix(${m[0]}, ${m[1]}, ${m[4]}, ${m[5]}, ${m[12]}, ${m[13]})` : `matrix3d(${m.join(', ')})`;
  }
  static fromMatrix(o) { return new this(o); }
  static fromFloat32Array(a) { return new this(a); }
  static fromFloat64Array(a) { return new this(a); }
  get [Symbol.toStringTag]() { return 'DOMMatrixReadOnly'; }
}
class DOMMatrix extends DOMMatrixReadOnly {
  get a() { return this._m[0]; } set a(v) { this._m[0] = Number(v); }
  get b() { return this._m[1]; } set b(v) { this._m[1] = Number(v); }
  get c() { return this._m[4]; } set c(v) { this._m[4] = Number(v); }
  get d() { return this._m[5]; } set d(v) { this._m[5] = Number(v); }
  get e() { return this._m[12]; } set e(v) { this._m[12] = Number(v); }
  get f() { return this._m[13]; } set f(v) { this._m[13] = Number(v); }
  get m11() { return this._m[0]; } set m11(v) { this._m[0] = Number(v); }
  get m12() { return this._m[1]; } set m12(v) { this._m[1] = Number(v); }
  get m13() { return this._m[2]; } set m13(v) { this._m[2] = Number(v); if (this._m[2] !== 0) this._2d = false; }
  get m14() { return this._m[3]; } set m14(v) { this._m[3] = Number(v); if (this._m[3] !== 0) this._2d = false; }
  get m21() { return this._m[4]; } set m21(v) { this._m[4] = Number(v); }
  get m22() { return this._m[5]; } set m22(v) { this._m[5] = Number(v); }
  get m23() { return this._m[6]; } set m23(v) { this._m[6] = Number(v); if (this._m[6] !== 0) this._2d = false; }
  get m24() { return this._m[7]; } set m24(v) { this._m[7] = Number(v); if (this._m[7] !== 0) this._2d = false; }
  get m31() { return this._m[8]; } set m31(v) { this._m[8] = Number(v); if (this._m[8] !== 0) this._2d = false; }
  get m32() { return this._m[9]; } set m32(v) { this._m[9] = Number(v); if (this._m[9] !== 0) this._2d = false; }
  get m33() { return this._m[10]; } set m33(v) { this._m[10] = Number(v); if (this._m[10] !== 1) this._2d = false; }
  get m34() { return this._m[11]; } set m34(v) { this._m[11] = Number(v); if (this._m[11] !== 0) this._2d = false; }
  get m41() { return this._m[12]; } set m41(v) { this._m[12] = Number(v); }
  get m42() { return this._m[13]; } set m42(v) { this._m[13] = Number(v); }
  get m43() { return this._m[14]; } set m43(v) { this._m[14] = Number(v); if (this._m[14] !== 0) this._2d = false; }
  get m44() { return this._m[15]; } set m44(v) { this._m[15] = Number(v); if (this._m[15] !== 1) this._2d = false; }
  multiplySelf(other) { const o = other instanceof DOMMatrixReadOnly ? other : new DOMMatrixReadOnly(other); this._m = matMul(this._m, o._m); if (!o._2d) this._2d = false; return this; }
  preMultiplySelf(other) { const o = other instanceof DOMMatrixReadOnly ? other : new DOMMatrixReadOnly(other); this._m = matMul(o._m, this._m); if (!o._2d) this._2d = false; return this; }
  translateSelf(tx = 0, ty = 0, tz = 0) { const t = matIdent(); t[12] = Number(tx); t[13] = Number(ty); t[14] = Number(tz); this._m = matMul(this._m, t); if (t[14] !== 0) this._2d = false; return this; }
  scaleSelf(sx = 1, sy, sz = 1, ox = 0, oy = 0, oz = 0) {
    const x = Number(sx), y = sy === undefined ? x : Number(sy), z = Number(sz);
    if (ox || oy || oz) this.translateSelf(ox, oy, oz);
    const s = matIdent(); s[0] = x; s[5] = y; s[10] = z;
    this._m = matMul(this._m, s); if (z !== 1 || oz !== 0) this._2d = false;
    if (ox || oy || oz) this.translateSelf(-ox, -oy, -oz);
    return this;
  }
  rotateSelf(rx = 0, ry, rz) {
    let ax = 0, ay = 0, az = 0;
    if (ry === undefined && rz === undefined) az = Number(rx);
    else { ax = Number(rx); ay = Number(ry || 0); az = Number(rz || 0); }
    const d2r = Math.PI / 180;
    if (az) { const c = Math.cos(az * d2r), s = Math.sin(az * d2r); const r = matIdent(); r[0] = c; r[1] = s; r[4] = -s; r[5] = c; this._m = matMul(this._m, r); }
    if (ay) { const c = Math.cos(ay * d2r), s = Math.sin(ay * d2r); const r = matIdent(); r[0] = c; r[2] = -s; r[8] = s; r[10] = c; this._m = matMul(this._m, r); this._2d = false; }
    if (ax) { const c = Math.cos(ax * d2r), s = Math.sin(ax * d2r); const r = matIdent(); r[5] = c; r[6] = s; r[9] = -s; r[10] = c; this._m = matMul(this._m, r); this._2d = false; }
    return this;
  }
  invertSelf() {
    const m = this._m;
    if (this._2d) {
      const det = m[0] * m[5] - m[1] * m[4];
      if (!det || !Number.isFinite(det)) { this._m = new Array(16).fill(NaN); this._2d = false; return this; }
      const a = m[5] / det, b = -m[1] / det, c = -m[4] / det, d = m[0] / det;
      const e = (m[4] * m[13] - m[5] * m[12]) / det, f = (m[1] * m[12] - m[0] * m[13]) / det;
      this._m = [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
      return this;
    }
    const inv = new Array(16);
    inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
    inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
    inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
    inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
    inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
    inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
    inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
    inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
    inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
    inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
    inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
    inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
    inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
    inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
    inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
    inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
    const det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
    if (!det || !Number.isFinite(det)) { this._m = new Array(16).fill(NaN); return this; }
    for (let i = 0; i < 16; i++) inv[i] /= det;
    this._m = inv;
    return this;
  }
  get [Symbol.toStringTag]() { return 'DOMMatrix'; }
}

// ---- CSS Custom Highlight API (`Highlight` / `CSS.highlights`) ----
class Highlight {
  constructor(...ranges) {
    def(this, { _s: new Set(ranges) });
    this.priority = 0;
    this.type = 'highlight';
  }
  get size() { return this._s.size; }
  add(r) { this._s.add(r); return this; }
  delete(r) { return this._s.delete(r); }
  has(r) { return this._s.has(r); }
  clear() { this._s.clear(); }
  forEach(f, t) { this._s.forEach((v, k) => f.call(t, v, k, this)); }
  entries() { return this._s.entries(); }
  keys() { return this._s.keys(); }
  values() { return this._s.values(); }
  [Symbol.iterator]() { return this._s.values(); }
  get [Symbol.toStringTag]() { return 'Highlight'; }
}
class HighlightRegistry extends Map {
  get [Symbol.toStringTag]() { return 'HighlightRegistry'; }
}
let _highlights = null;
const getHighlights = () => _highlights || (_highlights = new HighlightRegistry());

// ---- WebCrypto SubtleCrypto (Real BoringSSL SHA-1/256/384/512 via `$.plat(430)`) ----
const DIGEST_ALGS = { 'SHA-1': 1, 'SHA-256': 2, 'SHA-384': 3, 'SHA-512': 4 };
const SUBTLE_TOK = Symbol('subtle');
class SubtleCrypto {
  constructor(tok) { if (tok !== SUBTLE_TOK) throw new TypeError('Illegal constructor'); }
  digest(alg, data) {
    const name = String(typeof alg === 'string' ? alg : (alg && alg.name) || '').toUpperCase();
    if (!isBufSrc(data)) return Promise.reject(new TypeError("Failed to execute 'digest' on 'SubtleCrypto': parameter 2 is not of type 'BufferSource'."));
    const id = DIGEST_ALGS[name];
    if (!id) return Promise.reject(new DOMException(`Algorithm '${name}' is not supported.`, 'NotSupportedError'));
    try {
      return Promise.resolve($.plat(430, id, data, ArrayBuffer.prototype));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  get [Symbol.toStringTag]() { return 'SubtleCrypto'; }
}
let _subtle = null;
const getSubtle = () => _subtle || (_subtle = new SubtleCrypto(SUBTLE_TOK));
class PerformanceObserver {
  constructor(f) {
    if (typeof f !== 'function') throw new TypeError("Failed to construct 'PerformanceObserver': parameter 1 is not of type 'Function'.");
    def(this, { _f: f, _types: new Set(), _q: [], _sched: false });
  }
  static get supportedEntryTypes() { return Object.freeze(['navigation', 'resource', 'mark', 'measure']); }
  _push(entry) {
    if (!this._types.has(entry.entryType)) return;
    this._q.push(entry);
    if (!this._sched) {
      this._sched = true;
      queueMicrotask(() => {
        this._sched = false;
        const batch = this.takeRecords();
        if (batch.length) try { this._f(makePerfList(batch), this); } catch (e) { report(e); }
      });
    }
  }
  observe(o = {}) {
    if (!o || typeof o !== 'object') throw new TypeError("Failed to execute 'observe' on 'PerformanceObserver': parameter 1 is not of type 'PerformanceObserverInit'.");
    const hasTypes = o.entryTypes !== undefined, hasType = o.type !== undefined;
    if (!hasTypes && !hasType) throw new TypeError("Failed to execute 'observe' on 'PerformanceObserver': either 'entryTypes' or 'type' must be provided.");
    if (hasTypes && hasType) throw new TypeError("Failed to execute 'observe' on 'PerformanceObserver': cannot provide both 'entryTypes' and 'type'.");
    if (hasTypes) { this._types.clear(); for (const t of o.entryTypes) this._types.add(String(t)); }
    else { const tp = String(o.type); this._types.add(tp); if (o.buffered) for (const e of perfGetByType(tp)) this._push(e); }
    if (!perfObservers) perfObservers = new Set();
    perfObservers.add(this);
  }
  disconnect() { this._types.clear(); this._q.length = 0; if (perfObservers) perfObservers.delete(this); }
  takeRecords() { const q = this._q.slice(); this._q.length = 0; return q; }
}

// ---- W3C Web Animations, CSS Animations (@keyframes) & CSS Transitions ----
class AnimationEvent extends Event {
  constructor(type, o = {}) { super(type, o); def(this, { animationName: String(o.animationName ?? ''), elapsedTime: Number(o.elapsedTime ?? 0), pseudoElement: String(o.pseudoElement ?? '') }); }
}
class TransitionEvent extends Event {
  constructor(type, o = {}) { super(type, o); def(this, { propertyName: String(o.propertyName ?? ''), elapsedTime: Number(o.elapsedTime ?? 0), pseudoElement: String(o.pseudoElement ?? '') }); }
}
const _animNow = () => $.now();
const _kebab = s => s.startsWith('--') ? s : s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const _parseTimeMs = s => {
  if (typeof s === 'number') return s;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)\s*$/i.exec(String(s || ''));
  if (!m) return null;
  const v = parseFloat(m[1]);
  return m[2].toLowerCase() === 's' ? v * 1000 : v;
};
const _splitTop = (str, byComma) => {
  const out = []; let cur = '', d = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') d++;
    else if (ch === ')' && d > 0) d--;
    const sep = byComma ? (ch === ',') : (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r');
    if (d === 0 && sep) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
const _parseDeclsStr = css => {
  const out = [];
  for (const part of String(css || '').split(/;(?![^(]*\))/)) {
    const ci = part.indexOf(':');
    if (ci <= 0) continue;
    const prop = part.slice(0, ci).trim().toLowerCase();
    let val = part.slice(ci + 1).trim();
    let imp = false;
    if (/!important\s*$/i.test(val)) { imp = true; val = val.replace(/\s*!important\s*$/i, '').trim(); }
    if (prop) out.push({ prop, val, imp });
  }
  return out;
};
const _parseCssAnimSheet = (rawCss, kfMap, rules) => {
  const css = String(rawCss || '').replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0, n = css.length;
  const readBlock = () => {
    let d = 1, start = i;
    while (i < n && d > 0) { const c = css[i++]; if (c === '{') d++; else if (c === '}') d--; }
    return css.slice(start, d === 0 ? i - 1 : i);
  };
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    let hStart = i;
    while (i < n && css[i] !== '{' && css[i] !== ';') i++;
    if (i >= n) break;
    if (css[i] === ';') { i++; continue; }
    const hdr = css.slice(hStart, i).trim();
    i++; // skip '{'
    const body = readBlock();
    const kfM = /^@(?:-[a-z]+-)?keyframes\s+([^\s{]+)\s*$/i.exec(hdr);
    if (kfM) {
      const name = kfM[1].replace(/^['"]|['"]$/g, '');
      const stops = [];
      let j = 0, bn = body.length;
      while (j < bn) {
        while (j < bn && /\s/.test(body[j])) j++;
        let s0 = j;
        while (j < bn && body[j] !== '{') j++;
        if (j >= bn) break;
        const selStr = body.slice(s0, j).trim();
        j++;
        let d = 1, b0 = j;
        while (j < bn && d > 0) { if (body[j] === '{') d++; else if (body[j] === '}') d--; j++; }
        const declStr = body.slice(b0, d === 0 ? j - 1 : j);
        const props = {};
        for (const dl of _parseDeclsStr(declStr)) props[dl.prop] = dl.val;
        for (const tok of selStr.split(',')) {
          const t = tok.trim().toLowerCase();
          let off = null;
          if (t === 'from') off = 0;
          else if (t === 'to') off = 1;
          else if (t.endsWith('%')) { const p = parseFloat(t); if (!Number.isNaN(p)) off = p / 100; }
          if (off !== null) stops.push({ offset: off, props });
        }
      }
      stops.sort((a, b) => a.offset - b.offset);
      if (stops.length) kfMap.set(name, stops);
      continue;
    }
    if (hdr.startsWith('@media') || hdr.startsWith('@supports') || hdr.startsWith('@layer')) {
      if (!/@media\s+print\b/i.test(hdr)) _parseCssAnimSheet(body, kfMap, rules);
      continue;
    }
    if (hdr.startsWith('@')) continue;
    if (body.includes('animation') || body.includes('transition')) {
      const decls = _parseDeclsStr(body).filter(d => d.prop.startsWith('animation') || d.prop.startsWith('transition'));
      if (decls.length) {
        const sels = _splitTop(hdr, true).filter(s => !/::?(?:before|after|first-line|first-letter|marker|placeholder|selection)\b/i.test(s));
        if (sels.length) rules.push({ sel: sels.join(', '), decls });
      }
    }
  }
};
const _rootSheetCache = new WeakMap();
const _getRootSheetInfo = root => {
  if (!root || !root.querySelectorAll) return { kf: new Map(), rules: [], hasTrans: false, hasAnim: false };
  const parts = [];
  for (const st of root.querySelectorAll('style')) parts.push(st.textContent || '');
  const adopted = root.adoptedStyleSheets;
  if (adopted && adopted.length) {
    for (const sh of adopted) {
      try { if (sh._sid) parts.push(Array.from(sh.cssRules || []).map(r => r.cssText || '').join('\n')); } catch {}
    }
  }
  const key = parts.join('\x00');
  const prev = _rootSheetCache.get(root);
  if (prev && prev.key === key) return prev;
  const kf = new Map(), rules = [];
  for (const p of parts) if (p) _parseCssAnimSheet(p, kf, rules);
  let hasTrans = false, hasAnim = false;
  for (const r of rules) for (const d of r.decls) {
    if (d.prop.startsWith('transition')) hasTrans = true;
    if (d.prop.startsWith('animation')) hasAnim = true;
  }
  const info = { key, kf, rules, hasTrans, hasAnim };
  _rootSheetCache.set(root, info);
  return info;
};
const _isTimingKw = t => /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/i.test(t) || /^(?:cubic-bezier|steps)\(/i.test(t);
const _isDirKw = t => /^(?:normal|reverse|alternate|alternate-reverse)$/i.test(t);
const _isFillKw = t => /^(?:none|forwards|backwards|both)$/i.test(t);
const _isStateKw = t => /^(?:running|paused)$/i.test(t);
const _applyAnimShorthand = (st, val) => {
  const layers = _splitTop(val, true);
  st.names = []; st.durs = []; st.delays = []; st.iters = []; st.dirs = []; st.fills = []; st.easings = []; st.states = [];
  for (const layer of layers) {
    let dur = 0, delay = 0, sawDur = false, iter = 1, dir = 'normal', fill = 'none', easing = 'ease', state = 'running', name = 'none';
    for (const tok of _splitTop(layer, false)) {
      const lo = tok.toLowerCase();
      const tm = _parseTimeMs(tok);
      if (tm !== null) { if (!sawDur) { dur = tm; sawDur = true; } else delay = tm; }
      else if (lo === 'infinite') iter = Infinity;
      else if (_isTimingKw(tok)) easing = lo;
      else if (_isDirKw(tok) && dir === 'normal') dir = lo;
      else if (_isFillKw(tok) && fill === 'none' && lo !== 'none') fill = lo;
      else if (_isStateKw(tok) && state === 'running') state = lo;
      else if (/^(?:\d+\.?\d*|\.\d+)$/.test(tok)) iter = parseFloat(tok);
      else name = tok;
    }
    st.names.push(name); st.durs.push(dur); st.delays.push(delay); st.iters.push(iter);
    st.dirs.push(dir); st.fills.push(fill); st.easings.push(easing); st.states.push(state);
  }
};
const _applyTransShorthand = (st, val) => {
  const layers = _splitTop(val, true);
  st.tProps = []; st.tDurs = []; st.tDelays = []; st.tEasings = [];
  for (const layer of layers) {
    let prop = 'all', dur = 0, delay = 0, sawDur = false, easing = 'ease';
    for (const tok of _splitTop(layer, false)) {
      const lo = tok.toLowerCase();
      const tm = _parseTimeMs(tok);
      if (tm !== null) { if (!sawDur) { dur = tm; sawDur = true; } else delay = tm; }
      else if (_isTimingKw(tok)) easing = lo;
      else prop = lo;
    }
    st.tProps.push(prop); st.tDurs.push(dur); st.tDelays.push(delay); st.tEasings.push(easing);
  }
};
const _computeElSpec = (el, info) => {
  const decls = [];
  for (const r of info.rules) {
    try { if (el.matches(r.sel)) for (const d of r.decls) decls.push({ ...d, prio: d.imp ? 3 : 1 }); } catch {}
  }
  const inlineStr = el.getAttribute('style') || '';
  if (inlineStr && (inlineStr.includes('animation') || inlineStr.includes('transition'))) {
    for (const d of _parseDeclsStr(inlineStr)) {
      if (d.prop.startsWith('animation') || d.prop.startsWith('transition')) decls.push({ ...d, prio: d.imp ? 4 : 2 });
    }
  }
  decls.sort((a, b) => a.prio - b.prio);
  const st = { names: [], durs: [0], delays: [0], iters: [1], dirs: ['normal'], fills: ['none'], easings: ['ease'], states: ['running'], timeline: '', tProps: [], tDurs: [0], tDelays: [0], tEasings: ['ease'] };
  for (const d of decls) {
    switch (d.prop) {
      case 'animation': _applyAnimShorthand(st, d.val); break;
      case 'animation-name': st.names = _splitTop(d.val, true); break;
      case 'animation-duration': st.durs = _splitTop(d.val, true).map(t => _parseTimeMs(t) ?? 0); break;
      case 'animation-delay': st.delays = _splitTop(d.val, true).map(t => _parseTimeMs(t) ?? 0); break;
      case 'animation-iteration-count': st.iters = _splitTop(d.val, true).map(t => t.toLowerCase() === 'infinite' ? Infinity : (parseFloat(t) || 0)); break;
      case 'animation-direction': st.dirs = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
      case 'animation-fill-mode': st.fills = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
      case 'animation-timing-function': st.easings = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
      case 'animation-play-state': st.states = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
      case 'animation-timeline': st.timeline = d.val.trim().toLowerCase(); break;
      case 'transition': _applyTransShorthand(st, d.val); break;
      case 'transition-property': st.tProps = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
      case 'transition-duration': st.tDurs = _splitTop(d.val, true).map(t => _parseTimeMs(t) ?? 0); break;
      case 'transition-delay': st.tDelays = _splitTop(d.val, true).map(t => _parseTimeMs(t) ?? 0); break;
      case 'transition-timing-function': st.tEasings = _splitTop(d.val, true).map(t => t.toLowerCase()); break;
    }
  }
  const anims = [];
  if (!st.timeline || st.timeline === 'auto' || st.timeline === 'none') {
    for (let i = 0; i < st.names.length; i++) {
      const nm = st.names[i];
      if (!nm || nm === 'none') continue;
      anims.push({
        name: nm,
        duration: st.durs[i % st.durs.length] ?? 0,
        delay: st.delays[i % st.delays.length] ?? 0,
        iterations: st.iters[i % st.iters.length] ?? 1,
        direction: st.dirs[i % st.dirs.length] || 'normal',
        fill: st.fills[i % st.fills.length] || 'none',
        easing: st.easings[i % st.easings.length] || 'ease',
        playState: st.states[i % st.states.length] || 'running',
      });
    }
  }
  const trans = [];
  for (let i = 0; i < st.tProps.length; i++) {
    const p = st.tProps[i];
    const dur = st.tDurs[i % st.tDurs.length] ?? 0;
    const delay = st.tDelays[i % st.tDelays.length] ?? 0;
    if (!p || p === 'none' || (dur <= 0 && delay <= 0)) continue;
    trans.push({ property: p, duration: dur, delay, easing: st.tEasings[i % st.tEasings.length] || 'ease' });
  }
  return { anims, trans };
};
const _TRANS_SHORTHAND = {
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  inset: ['top', 'right', 'bottom', 'left'],
  'border-width': ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
  'border-color': ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'],
  background: ['background-color'],
};
const _ALL_TRANS_PROPS = ['transform', 'filter', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'left', 'top', 'right', 'bottom', 'width', 'height', 'opacity', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'background-color', 'color', 'font-size'];
const _matchTransSpec = (trans, prop) => {
  let hit = null;
  for (const t of trans) {
    if (t.property === 'all' || t.property === prop) hit = t;
    else if (_TRANS_SHORTHAND[t.property] && _TRANS_SHORTHAND[t.property].includes(prop)) hit = t;
  }
  return hit;
};
const _cubicBezier = (x1, y1, x2, y2, x) => {
  if (x <= 0) return 0; if (x >= 1) return 1;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const mt = 1 - t;
    const cx = 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t;
    const dx = 3 * mt * mt * x1 + 6 * mt * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(cx - x) < 1e-5 || Math.abs(dx) < 1e-6) break;
    t = Math.max(0, Math.min(1, t - (cx - x) / dx));
  }
  const mt = 1 - t;
  return 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t;
};
const _applyEasing = (easing, p) => {
  const e = String(easing || 'linear').trim().toLowerCase();
  if (e === 'linear') return p;
  if (e === 'ease') return _cubicBezier(0.25, 0.1, 0.25, 1, p);
  if (e === 'ease-in') return _cubicBezier(0.42, 0, 1, 1, p);
  if (e === 'ease-out') return _cubicBezier(0, 0, 0.58, 1, p);
  if (e === 'ease-in-out') return _cubicBezier(0.42, 0, 0.58, 1, p);
  if (e === 'step-start') return p >= 0 ? 1 : 0;
  if (e === 'step-end') return p >= 1 ? 1 : 0;
  const cb = /^cubic-bezier\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/.exec(e);
  if (cb) return _cubicBezier(parseFloat(cb[1]), parseFloat(cb[2]), parseFloat(cb[3]), parseFloat(cb[4]), p);
  const st = /^steps\(\s*(\d+)(?:\s*,\s*(start|end|jump-start|jump-end))?\s*\)$/.exec(e);
  if (st) { const k = Math.max(1, parseInt(st[1], 10)); const isStart = st[2] === 'start' || st[2] === 'jump-start'; return Math.min(1, Math.floor(p * k + (isStart ? 1 : 0)) / k); }
  return p;
};
const _parseNumUnit = s => {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)\s*$/i.exec(String(s || ''));
  return m ? { v: parseFloat(m[1]), u: m[2].toLowerCase() } : null;
};
const _toDeg = (v, u) => u === 'rad' ? v * 180 / Math.PI : u === 'turn' ? v * 360 : u === 'grad' ? v * 0.9 : v;
const _parseTfList = s => {
  const t = String(s || '').trim();
  if (!t || t === 'none') return [];
  const fns = [], re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(t))) fns.push({ fn: m[1].toLowerCase(), args: m[2].split(',').map(a => _parseNumUnit(a)) });
  return fns;
};
const _identTfFor = f => {
  const n = f.fn;
  if (n.startsWith('rotate') || n.startsWith('skew')) return { fn: n, args: [{ v: 0, u: 'deg' }] };
  if (n === 'scale' || n === 'scalex' || n === 'scaley' || n === 'scalez') return { fn: n, args: f.args.map(() => ({ v: 1, u: '' })) };
  if (n.startsWith('translate')) return { fn: n, args: f.args.map(a => ({ v: 0, u: (a && a.u) || 'px' })) };
  return { fn: n, args: f.args.map(a => ({ v: 0, u: (a && a.u) || '' })) };
};
const _lerpTransform = (aStr, bStr, p) => {
  let fa = _parseTfList(aStr), fb = _parseTfList(bStr);
  if (!fa.length && !fb.length) return 'none';
  if (!fa.length) fa = fb.map(_identTfFor);
  if (!fb.length) fb = fa.map(_identTfFor);
  if (fa.length !== fb.length) return p < 0.5 ? aStr : bStr;
  const parts = [];
  for (let i = 0; i < fa.length; i++) {
    const a = fa[i], b = fb[i];
    const fnA = a.fn === 'rotatez' ? 'rotate' : a.fn, fnB = b.fn === 'rotatez' ? 'rotate' : b.fn;
    if (fnA !== fnB) return p < 0.5 ? aStr : bStr;
    const len = Math.max(a.args.length, b.args.length), outArgs = [];
    for (let k = 0; k < len; k++) {
      const x = a.args[k] || (fnA.startsWith('scale') ? { v: 1, u: '' } : { v: 0, u: (b.args[k] && b.args[k].u) || 'px' });
      const y = b.args[k] || (fnA.startsWith('scale') ? { v: 1, u: '' } : { v: 0, u: x.u || 'px' });
      if (fnA.startsWith('rotate') || fnA.startsWith('skew')) {
        const av = _toDeg(x.v, x.u), bv = _toDeg(y.v, y.u);
        outArgs.push(`${(av + (bv - av) * p).toFixed(4)}deg`);
      } else {
        const u = x.u || y.u || '';
        outArgs.push(`${(x.v + (y.v - x.v) * p).toFixed(4)}${u}`);
      }
    }
    parts.push(`${fnA}(${outArgs.join(', ')})`);
  }
  return parts.join(' ');
};
const _parseColorRgba = s => {
  const t = String(s || '').trim().toLowerCase();
  const named = { transparent: [0,0,0,0], black: [0,0,0,1], white: [255,255,255,1], red: [255,0,0,1], green: [0,128,0,1], blue: [0,0,255,1], yellow: [255,255,0,1], cyan: [0,255,255,1], magenta: [255,0,255,1], gray: [128,128,128,1], grey: [128,128,128,1] };
  if (named[t]) return named[t];
  const rm = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(t);
  if (rm) return [+rm[1], +rm[2], +rm[3], rm[4] !== undefined ? +rm[4] : 1];
  const hm = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hm) {
    const h = hm[1];
    if (h.length === 3) return [parseInt(h[0]+h[0],16), parseInt(h[1]+h[1],16), parseInt(h[2]+h[2],16), 1];
    return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16), 1];
  }
  return null;
};
const _interpProp = (prop, a, b, p) => {
  if (prop === 'transform') return _lerpTransform(a, b, p);
  const na = _parseNumUnit(a), nb = _parseNumUnit(b);
  if (na && nb) {
    const u = na.u || nb.u || '';
    if (na.u === nb.u || na.v === 0 || nb.v === 0) return `${(na.v + (nb.v - na.v) * p).toFixed(4)}${u}`;
  }
  if (prop.includes('color')) {
    const ca = _parseColorRgba(a), cb = _parseColorRgba(b);
    if (ca && cb) {
      const r = Math.round(ca[0] + (cb[0] - ca[0]) * p), g = Math.round(ca[1] + (cb[1] - ca[1]) * p), bl = Math.round(ca[2] + (cb[2] - ca[2]) * p), al = ca[3] + (cb[3] - ca[3]) * p;
      return al >= 0.999 ? `rgb(${r}, ${g}, ${bl})` : `rgba(${r}, ${g}, ${bl}, ${al.toFixed(4)})`;
    }
  }
  return p < 0.5 ? a : b;
};
const _normKeyframes = kf => {
  if (!kf) return [];
  let arr = [];
  if (Array.isArray(kf)) {
    arr = kf.map(f => {
      const props = {};
      let off = null;
      if (f && typeof f === 'object') {
        for (const k of Object.keys(f)) {
          if (k === 'offset') off = f[k] == null ? null : Number(f[k]);
          else if (k === 'easing' || k === 'composite') continue;
          else props[_kebab(k)] = String(f[k]);
        }
      }
      return { offset: off, props };
    });
  } else if (typeof kf === 'object') {
    const keys = Object.keys(kf).filter(k => k !== 'offset' && k !== 'easing' && k !== 'composite');
    let maxLen = 0;
    for (const k of keys) maxLen = Math.max(maxLen, Array.isArray(kf[k]) ? kf[k].length : 1);
    for (let i = 0; i < maxLen; i++) {
      const props = {};
      for (const k of keys) { const v = kf[k]; props[_kebab(k)] = String(Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v); }
      arr.push({ offset: null, props });
    }
  }
  if (arr.length === 1 && arr[0].offset === null) arr[0].offset = 1;
  else if (arr.length > 1) {
    if (arr[0].offset === null) arr[0].offset = 0;
    if (arr[arr.length - 1].offset === null) arr[arr.length - 1].offset = 1;
    let last = 0;
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].offset !== null) {
        const span = i - last;
        if (span > 1) {
          const d = (arr[i].offset - arr[last].offset) / span;
          for (let j = last + 1; j < i; j++) arr[j].offset = arr[last].offset + d * (j - last);
        }
        last = i;
      }
    }
  }
  return arr;
};
const _normTiming = opts => {
  if (typeof opts === 'number') return { duration: opts, delay: 0, endDelay: 0, iterations: 1, direction: 'normal', fill: 'none', easing: 'linear' };
  const o = opts && typeof opts === 'object' ? opts : {};
  const dur = o.duration === undefined || o.duration === 'auto' ? 0 : Number(o.duration);
  return {
    duration: Number.isNaN(dur) ? 0 : Math.max(0, dur),
    delay: Number(o.delay ?? 0) || 0,
    endDelay: Number(o.endDelay ?? 0) || 0,
    iterations: o.iterations === undefined ? 1 : Number(o.iterations),
    direction: String(o.direction || 'normal'),
    fill: String(o.fill || 'none'),
    easing: String(o.easing || 'linear'),
  };
};
class KeyframeEffect {
  constructor(target, keyframes, options) {
    def(this, {
      target: target || null,
      pseudoElement: (options && typeof options === 'object' && options.pseudoElement) ? String(options.pseudoElement) : null,
      _frames: _normKeyframes(keyframes),
      _timing: _normTiming(options),
      _anim: null,
    });
  }
  getKeyframes() { return this._frames.map(f => ({ offset: f.offset, computedOffset: f.offset, ...f.props })); }
  setKeyframes(kf) { this._frames = _normKeyframes(kf); }
  getTiming() { return { ...this._timing }; }
  updateTiming(o = {}) { Object.assign(this._timing, _normTiming({ ...this._timing, ...o })); }
  _endTimeVal() {
    const t = this._timing;
    const activeDuration = t.iterations === 0 ? 0 : (t.iterations === Infinity ? Infinity : t.duration * t.iterations);
    return Math.max(0, t.delay + activeDuration + t.endDelay);
  }
  getComputedTiming() {
    const t = this._timing;
    const activeDuration = t.iterations === 0 ? 0 : (t.iterations === Infinity ? Infinity : t.duration * t.iterations);
    const endTime = Math.max(0, t.delay + activeDuration + t.endDelay);
    const lt = this._anim ? this._anim._readTime(_animNow(), false) : null;
    const progress = lt === null ? null : this._progressAt(lt);
    const currentIteration = (lt === null || lt < t.delay || t.duration <= 0) ? null : Math.floor((lt - t.delay) / t.duration);
    return { ...t, activeDuration, endTime, localTime: lt, progress, currentIteration };
  }
  _progressAt(lt) {
    const t = this._timing;
    const activeDuration = t.iterations === 0 ? 0 : (t.iterations === Infinity ? Infinity : t.duration * t.iterations);
    if (lt < t.delay) {
      if (t.fill === 'backwards' || t.fill === 'both') {
        const rev = t.direction === 'reverse' || t.direction === 'alternate-reverse';
        return _applyEasing(t.easing, rev ? 1 : 0);
      }
      return null;
    }
    const at = lt - t.delay;
    if (at >= activeDuration) {
      if (t.fill === 'forwards' || t.fill === 'both') {
        const iter = Math.max(0, Math.ceil(t.iterations) - 1);
        let p = t.iterations === 0 ? 0 : (t.iterations % 1 === 0 ? 1 : t.iterations % 1);
        if (t.direction === 'reverse' || (t.direction === 'alternate' && iter % 2 === 1) || (t.direction === 'alternate-reverse' && iter % 2 === 0)) p = 1 - p;
        return _applyEasing(t.easing, p);
      }
      return null;
    }
    const raw = t.duration > 0 ? at / t.duration : 0;
    const iter = Math.floor(raw);
    let p = raw - iter;
    if (t.direction === 'reverse' || (t.direction === 'alternate' && iter % 2 === 1) || (t.direction === 'alternate-reverse' && iter % 2 === 0)) p = 1 - p;
    return _applyEasing(t.easing, p);
  }
  _sampleAt(lt) {
    const p = this._progressAt(lt);
    if (p === null || !this._frames.length) return null;
    const fs = this._frames;
    if (fs.length === 1) return { ...fs[0].props };
    let lo = fs[0], hi = fs[fs.length - 1];
    for (let i = 0; i < fs.length - 1; i++) {
      if (p >= fs[i].offset && p <= fs[i + 1].offset) { lo = fs[i]; hi = fs[i + 1]; break; }
    }
    const span = hi.offset - lo.offset;
    const f = span > 0 ? Math.max(0, Math.min(1, (p - lo.offset) / span)) : (p >= hi.offset ? 1 : 0);
    const out = {};
    const keys = new Set([...Object.keys(lo.props), ...Object.keys(hi.props)]);
    for (const k of keys) {
      const a = lo.props[k], b = hi.props[k];
      if (a !== undefined && b !== undefined) out[k] = _interpProp(k, a, b, f);
      else out[k] = f < 0.5 ? (a ?? b) : (b ?? a);
    }
    return out;
  }
}

const _elAnims = new Map(); // packedNodeId -> { el, list: Animation[] }
let _animTimer = 0, _animTimerAt = Infinity;
const _scheduleAnimTick = () => {
  let nextAt = Infinity;
  const nowMs = _animNow();
  for (const entry of _elAnims.values()) {
    for (const anim of entry.list) {
      if (anim._playState !== 'running' || anim._startTime === null || anim._playbackRate === 0) continue;
      const end = anim._endTime();
      if (anim._playbackRate > 0 && Number.isFinite(end)) {
        const at = anim._startTime + end / anim._playbackRate;
        if (at < nextAt) nextAt = at;
      } else if (anim._playbackRate < 0) {
        if (anim._startTime < nextAt) nextAt = anim._startTime;
      }
    }
  }
  if (!Number.isFinite(nextAt)) {
    if (_animTimer) { clearTimeout(_animTimer); _animTimer = 0; _animTimerAt = Infinity; }
    return;
  }
  if (_animTimer && _animTimerAt <= nextAt + 1) return;
  if (_animTimer) clearTimeout(_animTimer);
  _animTimerAt = nextAt;
  const delay = Math.max(0, Math.ceil(nextAt - nowMs));
  _animTimer = setTimeout(() => { _animTimer = 0; _animTimerAt = Infinity; tickAnims(); _scheduleAnimTick(); }, delay);
};
const _updateAnimFlag = () => { $.plat(460, 1, _elAnims.size > 0); _scheduleAnimTick(); };
const _registerAnim = anim => {
  const el = anim.effect && anim.effect.target;
  if (!el || el[ID] === undefined) return;
  const id = el[ID];
  let entry = _elAnims.get(id);
  if (!entry) { entry = { el, list: [] }; _elAnims.set(id, entry); }
  if (!entry.list.includes(anim)) entry.list.push(anim);
  _updateAnimFlag();
};
const _unregisterAnim = anim => {
  const el = anim.effect && anim.effect.target;
  if (!el || el[ID] === undefined) return;
  const id = el[ID];
  const entry = _elAnims.get(id);
  if (!entry) return;
  const idx = entry.list.indexOf(anim);
  if (idx >= 0) entry.list.splice(idx, 1);
  if (entry.list.length === 0) {
    _elAnims.delete(id);
    $.plat(460, 0, id, '');
  }
  _updateAnimFlag();
};
const _applyElAnims = (el, nowMs) => {
  if (!el || el[ID] === undefined) return;
  const id = el[ID];
  const entry = _elAnims.get(id);
  if (!entry || !entry.list.length) { $.plat(460, 0, id, ''); return; }
  const merged = {};
  const toDrop = [];
  for (const anim of entry.list.slice()) {
    if (anim._playState === 'idle') { toDrop.push(anim); continue; }
    const ct = anim._readTime(nowMs, true);
    if (ct === null) continue;
    const sample = anim.effect._sampleAt(ct);
    if (sample) Object.assign(merged, sample);
    if (anim._playState === 'finished' && anim._kind === 'transition') toDrop.push(anim);
  }
  for (const d of toDrop) {
    const idx = entry.list.indexOf(d);
    if (idx >= 0) entry.list.splice(idx, 1);
  }
  if (!entry.list.length) _elAnims.delete(id);
  const parts = [];
  for (const k of Object.keys(merged)) parts.push(`${k}: ${merged[k]};`);
  $.plat(460, 0, id, parts.join(' '));
  _updateAnimFlag();
};

class Animation extends EventTarget {
  constructor(effect, timeline) {
    super();
    def(this, {
      id: '',
      effect: effect || null,
      timeline: timeline || document.timeline,
      _playState: 'idle',
      _startTime: null,
      _holdTime: null,
      _playbackRate: 1,
      _kind: 'waapi',
      _finEvFired: false,
    });
    if (this.effect) this.effect._anim = this;
  }
  get playState() { this._readTime(_animNow(), true); return this._playState; }
  get pending() { return false; }
  get ready() { return Promise.resolve(this); }
  get finished() {
    if (this._playState === 'finished') return Promise.resolve(this);
    if (!this._finP) this._finP = new Promise((res, rej) => { this._finRes = res; this._finRej = rej; });
    return this._finP;
  }
  get playbackRate() { return this._playbackRate; }
  set playbackRate(v) { this.updatePlaybackRate(v); }
  updatePlaybackRate(v) {
    const r = Number(v);
    const ct = this._readTime(_animNow(), false);
    this._playbackRate = r;
    if (this._playState === 'running') {
      if (r === 0) { this._holdTime = ct ?? 0; this._startTime = null; }
      else { this._startTime = _animNow() - (ct ?? 0) / r; this._holdTime = null; }
    }
  }
  get startTime() { return this._startTime; }
  set startTime(v) {
    this._startTime = v == null ? null : Number(v);
    if (this._startTime !== null && this._playbackRate !== 0) this._holdTime = null;
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, _animNow());
  }
  get currentTime() { return this._readTime(_animNow(), true); }
  set currentTime(v) {
    const t = v == null ? null : Number(v);
    if (t === null) { this._holdTime = null; this._startTime = null; return; }
    if (this._playState === 'paused' || this._playState === 'finished' || this._playbackRate === 0) {
      this._holdTime = t;
    } else {
      this._startTime = _animNow() - t / this._playbackRate;
      this._holdTime = null;
    }
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, _animNow());
  }
  _endTime() { return this.effect ? this.effect._endTimeVal() : 0; }
  _readTime(nowMs, checkFinish) {
    if (this._playState === 'idle') return null;
    if (this._holdTime !== null) return this._holdTime;
    if (this._playbackRate === 0 || this._startTime === null) return this._holdTime ?? 0;
    let t = (nowMs - this._startTime) * this._playbackRate;
    const end = this._endTime();
    if (checkFinish) {
      if (this._playbackRate > 0 && Number.isFinite(end) && t >= end) {
        t = end;
        this._markFinished(t);
      } else if (this._playbackRate < 0 && t <= 0) {
        t = 0;
        this._markFinished(0);
      }
    }
    return t;
  }
  _markFinished(t) {
    if (this._playState === 'finished') return;
    this._holdTime = t;
    this._playState = 'finished';
    if (this._finRes) { const r = this._finRes; this._finRes = this._finRej = null; r(this); }
    if (!this._finEvFired) {
      this._finEvFired = true;
      const anim = this, target = this.effect && this.effect.target;
      const elapsed = Math.max(0, (t - (this.effect ? this.effect._timing.delay : 0)) / 1000);
      queueMicrotask(() => {
        const ev = new Event('finish');
        ev.currentTime = t; ev.timelineTime = _animNow();
        fire(anim, ev);
        if (target && target.isConnected) {
          if (anim._kind === 'transition') fire(target, new TransitionEvent('transitionend', { bubbles: true, propertyName: anim.transitionProperty || '', elapsedTime: elapsed }));
          else if (anim._kind === 'css') fire(target, new AnimationEvent('animationend', { bubbles: true, animationName: anim.animationName || '', elapsedTime: elapsed }));
        }
      });
    }
  }
  play() {
    const nowMs = _animNow();
    const end = this._endTime();
    let cur = this._playState === 'idle' ? 0 : (this._readTime(nowMs, false) ?? 0);
    if (this._playState === 'finished' || (this._playbackRate > 0 && Number.isFinite(end) && cur >= end)) cur = 0;
    this._playState = 'running';
    this._finEvFired = false;
    if (this._playbackRate === 0) { this._holdTime = cur; this._startTime = null; }
    else { this._startTime = nowMs - cur / this._playbackRate; this._holdTime = null; }
    _registerAnim(this);
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, nowMs);
  }
  pause() {
    const nowMs = _animNow();
    this._holdTime = this._readTime(nowMs, false) ?? 0;
    this._startTime = null;
    this._playState = 'paused';
    _registerAnim(this);
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, nowMs);
  }
  finish() {
    if (this._playbackRate === 0) throw new DOMException('Cannot finish Animation with a playbackRate of 0.', 'InvalidStateError');
    const end = this._endTime();
    if (this._playbackRate > 0 && !Number.isFinite(end)) throw new DOMException('Cannot finish Animation with an infinite target effect end.', 'InvalidStateError');
    const t = this._playbackRate > 0 ? end : 0;
    this._markFinished(t);
    const fill = this.effect ? this.effect._timing.fill : 'none';
    if (this._kind === 'transition' || (fill !== 'forwards' && fill !== 'both')) {
      _unregisterAnim(this);
    }
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, _animNow());
  }
  cancel() {
    const wasActive = this._playState !== 'idle';
    this._playState = 'idle';
    this._holdTime = null;
    this._startTime = null;
    this._finEvFired = false;
    _unregisterAnim(this);
    if (this.effect && this.effect.target) _applyElAnims(this.effect.target, _animNow());
    if (wasActive) {
      if (this._finRej) { const rej = this._finRej; this._finRes = this._finRej = null; rej(new DOMException('The user aborted a request.', 'AbortError')); }
      const anim = this, target = this.effect && this.effect.target;
      queueMicrotask(() => {
        const ev = new Event('cancel');
        ev.currentTime = null; ev.timelineTime = _animNow();
        fire(anim, ev);
        if (target && target.isConnected) {
          if (anim._kind === 'transition') fire(target, new TransitionEvent('transitioncancel', { bubbles: true, propertyName: anim.transitionProperty || '', elapsedTime: 0 }));
          else if (anim._kind === 'css') fire(target, new AnimationEvent('animationcancel', { bubbles: true, animationName: anim.animationName || '', elapsedTime: 0 }));
        }
      });
    }
  }
  reverse() { this.updatePlaybackRate(-this._playbackRate); if (this._playState !== 'running') this.play(); }
  persist() {}
  commitStyles() {
    const target = this.effect && this.effect.target;
    if (!target || !target.style) return;
    const ct = this._readTime(_animNow(), false);
    const s = ct === null ? null : this.effect._sampleAt(ct);
    if (s) for (const k of Object.keys(s)) target.style.setProperty(k, s[k]);
  }
}
handlers(Animation.prototype, ['finish', 'cancel', 'remove']);
class CSSAnimation extends Animation {
  constructor(effect, name) { super(effect); def(this, { animationName: String(name || ''), _kind: 'css' }); }
}
class CSSTransition extends Animation {
  constructor(effect, prop) { super(effect); def(this, { transitionProperty: String(prop || ''), _kind: 'transition' }); }
}

const _syncElCssAnims = (el, info, emitStart) => {
  const spec = _computeElSpec(el, info);
  const id = el[ID];
  const entry = _elAnims.get(id);
  const existingCss = entry ? entry.list.filter(a => a._kind === 'css') : [];
  const keepNames = new Set();
  const nowMs = _animNow();
  for (const aSpec of spec.anims) {
    const stops = info.kf.get(aSpec.name);
    if (!stops || !stops.length) continue;
    keepNames.add(aSpec.name);
    const cur = existingCss.find(a => a.animationName === aSpec.name);
    if (cur) {
      cur.effect._timing.duration = aSpec.duration;
      cur.effect._timing.delay = aSpec.delay;
      cur.effect._timing.iterations = aSpec.iterations;
      cur.effect._timing.direction = aSpec.direction;
      cur.effect._timing.fill = aSpec.fill;
      cur.effect._timing.easing = aSpec.easing;
      if (aSpec.playState === 'paused' && cur._playState === 'running') cur.pause();
      else if (aSpec.playState === 'running' && cur._playState === 'paused') cur.play();
    } else {
      const kf = stops.map(s => ({ offset: s.offset, ...s.props }));
      const eff = new KeyframeEffect(el, kf, { duration: aSpec.duration, delay: aSpec.delay, iterations: aSpec.iterations, direction: aSpec.direction, fill: aSpec.fill, easing: aSpec.easing });
      const anim = new CSSAnimation(eff, aSpec.name);
      if (aSpec.playState === 'paused') anim.pause(); else anim.play();
      if (emitStart) {
        queueMicrotask(() => { if (el.isConnected) fire(el, new AnimationEvent('animationstart', { bubbles: true, animationName: aSpec.name, elapsedTime: 0 })); });
      }
    }
  }
  for (const old of existingCss) {
    if (!keepNames.has(old.animationName)) old.cancel();
  }
  if (entry) {
    const existingTrans = entry.list.filter(a => a._kind === 'transition');
    for (const tr of existingTrans) {
      if (!_matchTransSpec(spec.trans, tr.transitionProperty)) tr.cancel();
    }
  }
  _applyElAnims(el, nowMs);
  return spec;
};
const syncAnims = root => {
  const r = root || document;
  const info = _getRootSheetInfo(r);
  if (!info.hasAnim && !info.kf.size) return;
  for (const rule of info.rules) {
    if (!rule.decls.some(d => d.prop.startsWith('animation'))) continue;
    let els = [];
    try { els = r.querySelectorAll(rule.sel); } catch { continue; }
    for (const el of els) _syncElCssAnims(el, info, false);
  }
  if (r.querySelectorAll) {
    for (const el of r.querySelectorAll('[style*="animation"]')) _syncElCssAnims(el, info, false);
  }
};
const beforeStyleMut = el => {
  if (!el || el.nodeType !== 1 || !el.isConnected) return null;
  const root = el.getRootNode();
  const info = _getRootSheetInfo(root);
  const inlineStr = el.getAttribute('style') || '';
  const hasEntry = _elAnims.has(el[ID]);
  if (!info.hasTrans && !inlineStr.includes('transition') && !hasEntry) return null;
  tickAnims();
  const preSpec = _computeElSpec(el, info);
  const props = new Set();
  if (preSpec.trans.length || info.hasTrans) {
    const wantAll = !preSpec.trans.length || preSpec.trans.some(t => t.property === 'all');
    if (wantAll) { for (const p of _ALL_TRANS_PROPS) props.add(p); }
    else {
      for (const t of preSpec.trans) {
        if (_TRANS_SHORTHAND[t.property]) for (const sp of _TRANS_SHORTHAND[t.property]) props.add(sp);
        else props.add(t.property);
      }
    }
  }
  if (!props.size) return null;
  const vals = {};
  for (const p of props) vals[p] = $.computedStyle(el[ID], p, '');
  return { root, vals };
};
const afterStyleMut = (el, snap) => {
  if (!el || el.nodeType !== 1 || !el.isConnected) return;
  const root = (snap && snap.root) || el.getRootNode();
  const info = _getRootSheetInfo(root);
  const spec = _syncElCssAnims(el, info, true);
  if (!snap || !spec.trans.length) return;
  const id = el[ID];
  const hadEntry = _elAnims.has(id);
  if (hadEntry) $.plat(460, 0, id, '');
  const nowMs = _animNow();
  const started = [];
  for (const prop of Object.keys(snap.vals)) {
    const tSpec = _matchTransSpec(spec.trans, prop);
    if (!tSpec || tSpec.duration <= 0) continue;
    const fromVal = snap.vals[prop];
    const toVal = $.computedStyle(id, prop, '');
    if (fromVal === toVal) continue;
    const entry = _elAnims.get(id);
    if (entry) {
      for (const old of entry.list.slice()) {
        if (old._kind === 'transition' && old.transitionProperty === prop) _unregisterAnim(old);
      }
    }
    const eff = new KeyframeEffect(el, [{ [prop]: fromVal }, { [prop]: toVal }], { duration: tSpec.duration, delay: tSpec.delay, iterations: 1, easing: tSpec.easing, fill: 'none' });
    const tr = new CSSTransition(eff, prop);
    tr.play();
    started.push(prop);
  }
  _applyElAnims(el, nowMs);
  for (const prop of started) {
    queueMicrotask(() => { if (el.isConnected) fire(el, new TransitionEvent('transitionrun', { bubbles: true, propertyName: prop, elapsedTime: 0 })); });
  }
};
const tickAnims = () => {
  if (_elAnims.size === 0) return;
  const nowMs = _animNow();
  for (const [id, entry] of Array.from(_elAnims.entries())) {
    if (!entry.el || !entry.el.isConnected) {
      _elAnims.delete(id);
      $.plat(460, 0, id, '');
      continue;
    }
    _applyElAnims(entry.el, nowMs);
  }
  _updateAnimFlag();
};
const elAnimate = (el, kf, opts) => {
  const eff = new KeyframeEffect(el, kf, opts);
  const anim = new Animation(eff, document.timeline);
  if (opts && typeof opts === 'object' && opts.id !== undefined) anim.id = String(opts.id);
  anim.play();
  return anim;
};
const _activeListFor = entry => entry ? entry.list.filter(a => a._playState === 'running' || a._playState === 'paused' || (a._playState === 'finished' && a._kind !== 'transition' && (a.effect._timing.fill === 'forwards' || a.effect._timing.fill === 'both'))) : [];
const getAnims = (el, opts) => {
  if (!el || el[ID] === undefined) return [];
  syncAnims(el.getRootNode());
  tickAnims();
  if (opts && opts.subtree) {
    const out = [];
    for (const entry of _elAnims.values()) {
      if (entry.el && el.contains(entry.el)) out.push(..._activeListFor(entry));
    }
    return out;
  }
  return _activeListFor(_elAnims.get(el[ID]));
};
const getRootAnims = root => {
  syncAnims(root);
  tickAnims();
  const out = [];
  for (const entry of _elAnims.values()) {
    if (entry.el && entry.el.isConnected && entry.el.getRootNode() === root) out.push(..._activeListFor(entry));
  }
  return out;
};

const wEnum = (...cs) => { for (const C of cs) { const p = C && C.prototype; if (!p) continue; if (C.name && !Object.prototype.hasOwnProperty.call(p, Symbol.toStringTag)) Object.defineProperty(p, Symbol.toStringTag, { value: C.name, writable: false, enumerable: false, configurable: true }); for (const k of Object.getOwnPropertyNames(p)) { if (k === 'constructor' || k[0] === '_') continue; const d = Object.getOwnPropertyDescriptor(p, k); if (d && d.configurable && !d.enumerable) { d.enumerable = true; Object.defineProperty(p, k, d); } } } };
wEnum(StyleSheet, StyleSheetList, MediaList, CSSStyleSheet, CSSRule, CSSStyleRule, CSSRuleList, CSSGroupingRule, CSSConditionRule, CSSMediaRule, CSSSupportsRule, CSSLayerBlockRule, CSSLayerStatementRule, CSSKeyframesRule, CSSKeyframeRule, CSSFontFaceRule, CSSImportRule, ElementInternals, CustomStateSet, URLPattern, CompressionStream, DecompressionStream, TextEncoderStream, TextDecoderStream, ImageData, CanvasRenderingContext2D, OffscreenCanvas, Path2D, CanvasGradient, CanvasPattern, TextMetrics, FontFace, FontFaceSet, TaskController, TaskSignal, PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceNavigationTiming, PerformanceResourceTiming, PerformanceEventTiming, PerformanceObserver, PerformanceObserverEntryList, DOMPointReadOnly, DOMPoint, DOMQuad, DOMMatrixReadOnly, DOMMatrix, Highlight, HighlightRegistry, SubtleCrypto, Animation, KeyframeEffect, CSSAnimation, CSSTransition, AnimationEvent, TransitionEvent);

return {
  ceDefine, ceGet, ceGetName, ceWhenDefined, ceUpgrade, ceNew, ceWatch, ceAttr, ceUpgradeOne, ceConnect, ceDisconnect, ceUpgradeTree, ceAdopt,
  formElems, formReset, formEntries, ric, blobStream, readStream,
  StyleSheet, StyleSheetList, MediaList, CSSStyleSheet, CSSRule, CSSStyleRule, CSSRuleList, CSSGroupingRule, CSSConditionRule, CSSMediaRule, CSSSupportsRule, CSSLayerBlockRule, CSSLayerStatementRule, CSSKeyframesRule, CSSKeyframeRule, CSSFontFaceRule, CSSImportRule, styleSheetFor, linkSheetFor, getStyleSheets, getAdopted, setAdopted,
  ElementInternals, CustomStateSet, attachInternals,
  URLPattern, CompressionStream, DecompressionStream, TextEncoderStream, TextDecoderStream,
  ImageData, CanvasRenderingContext2D, WebGLRenderingContext, OffscreenCanvas, Path2D, CanvasGradient, CanvasPattern, TextMetrics, makeCtx2d, makeCtxWebgl,
  FontFace, FontFaceSet, makeFonts, onFontsReady, scheduler, TaskController, TaskSignal,
  PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceNavigationTiming, PerformanceResourceTiming, PerformanceEventTiming, PerformanceObserver, PerformanceObserverEntryList,
  perfMark, perfMeasure, perfGetEntries, perfGetByType, perfGetByName, perfClearMarks, perfClearMeasures, perfNotifyResource,
  DOMPointReadOnly, DOMPoint, DOMQuad, DOMMatrixReadOnly, DOMMatrix, WebKitCSSMatrix: DOMMatrix,
  Highlight, HighlightRegistry, getHighlights, SubtleCrypto, getSubtle,
  Animation, KeyframeEffect, CSSAnimation, CSSTransition, AnimationEvent, TransitionEvent,
  elAnimate, getAnims, getRootAnims, syncAnims, beforeStyleMut, afterStyleMut, tickAnims
};
})
