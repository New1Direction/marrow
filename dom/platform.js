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

// ---- Native CSSOM: CSSStyleSheet, CSSRule, CSSRuleList & adoptedStyleSheets ----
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
const makeRuleStyle = (sheet, idx, initialText) => {
  let curText = initialText || '';
  const read = () => { const o = {}; for (const d of curText.split(/;(?![^(]*\))/)) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); } return o; };
  const write = o => { curText = Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' '); $.plat(112, sheet._sid, idx, curText); };
  const dash = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  const key = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-');
  const api = {
    getPropertyValue: k => (read()[k] || '').replace(/\s*!important$/i, ''),
    getPropertyPriority: k => /!important$/i.test(read()[k] || '') ? 'important' : '',
    setProperty(k, v, p) { const o = read(); if (v === '' || v === null || v === undefined) delete o[k]; else o[k] = String(v) + (p ? ' !important' : ''); write(o); },
    removeProperty(k) { const o = read(), v = o[k] || ''; delete o[k]; write(o); return v; },
    item: i => Object.keys(read())[i] || ''
  };
  return new Proxy(api, {
    get: (t, k) => typeof k === 'symbol' ? undefined : k in t ? t[k] : k === 'cssText' ? curText : k === 'length' ? Object.keys(read()).length : t.getPropertyValue(key(k)),
    set: (t, k, v) => { if (k === 'cssText') { curText = String(v || ''); $.plat(112, sheet._sid, idx, curText); } else t.setProperty(key(k), v); return true; },
    has: () => true
  });
};
class CSSStyleRule extends CSSRule {
  constructor(cssText, selector, styleText, sheet, idx) {
    super(1, cssText, sheet);
    def(this, { _sel: selector, _idx: idx, _st: makeRuleStyle(sheet, idx, styleText) });
  }
  get selectorText() { return this._sel; }
  set selectorText(v) { const s = String(v || '').trim(); if (s && $.plat(111, this.parentStyleSheet._sid, this._idx, s)) { this._sel = s; this.cssText = `${s} { ${this._st.cssText} }`; } }
  get style() { return this._st; }
}
class CSSRuleList extends Array {
  static get [Symbol.species]() { return Array; }
  item(i) { return this[i] || null; }
}
const makeMediaList = (sheet, initMedia) => {
  let mt = String(initMedia || '');
  const list = () => mt ? mt.split(',').map(s => s.trim()).filter(Boolean) : [];
  return {
    get mediaText() { return mt; },
    set mediaText(v) { mt = String(v ?? ''); $.plat(109, sheet._sid, mt); },
    get length() { return list().length; },
    item(i) { return list()[i] ?? null; },
    appendMedium(m) { const l = list(); m = String(m).trim(); if (m && !l.includes(m)) { l.push(m); this.mediaText = l.join(', '); } },
    deleteMedium(m) { const l = list().filter(x => x !== String(m).trim()); this.mediaText = l.join(', '); },
    toString() { return mt; },
    [Symbol.iterator]() { return list()[Symbol.iterator](); }
  };
};
class CSSStyleSheet {
  constructor(o = {}) {
    const media = o && o.media !== undefined ? (typeof o.media === 'string' ? o.media : String(o.media.mediaText || o.media || '')) : '';
    const disabled = !!(o && o.disabled);
    const baseURL = o && o.baseURL !== undefined ? String(o.baseURL) : document.baseURI;
    const sid = $.plat(103, media, disabled, baseURL);
    def(this, { _sid: sid, _dis: disabled, _med: makeMediaList(this, media) });
    this.title = null; this.ownerNode = null; this.href = null; this.type = 'text/css'; this.parentStyleSheet = null;
  }
  get disabled() { return this._dis; }
  set disabled(v) { this._dis = !!v; $.plat(108, this._sid, this._dis); }
  get media() { return this._med; }
  set media(v) { this._med.mediaText = typeof v === 'string' ? v : String(v && v.mediaText !== undefined ? v.mediaText : (v || '')); }
  get cssRules() {
    const flat = $.plat(107, this._sid), out = [];
    for (let i = 0; i < flat.length; i += 4) {
      const tp = flat[i], txt = flat[i + 1], sel = flat[i + 2], st = flat[i + 3], idx = i / 4;
      out.push(tp === 1 ? new CSSStyleRule(txt, sel, st, this, idx) : new CSSRule(tp, txt, this));
    }
    Object.setPrototypeOf(out, CSSRuleList.prototype);
    return out;
  }
  get rules() { return this.cssRules; }
  replaceSync(text) { $.plat(104, this._sid, String(text ?? '')); }
  replace(text) { this.replaceSync(text); return Promise.resolve(this); }
  insertRule(rule, index = 0) {
    const idx = Math.trunc(Number(index) || 0);
    const rc = $.plat(105, this._sid, String(rule), idx);
    if (rc === -1) throw new DOMException(`Failed to execute 'insertRule' on 'CSSStyleSheet': The index provided (${idx}) is larger than the maximum index.`, 'IndexSizeError');
    if (rc === -2) throw new DOMException(`Failed to execute 'insertRule' on 'CSSStyleSheet': Failed to parse the rule '${rule}'.`, 'SyntaxError');
    return rc;
  }
  deleteRule(index) {
    const idx = Math.trunc(Number(index) || 0);
    if (!$.plat(106, this._sid, idx)) throw new DOMException(`Failed to execute 'deleteRule' on 'CSSStyleSheet': The index provided (${idx}) is larger than the maximum index.`, 'IndexSizeError');
  }
  addRule(sel = 'undefined', style = '', idx) { return this.insertRule(`${sel} { ${style} }`, idx === undefined ? this.cssRules.length : idx); }
  removeRule(idx = 0) { this.deleteRule(idx); }
  get [Symbol.toStringTag]() { return 'CSSStyleSheet'; }
}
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
  get labels() { const id = this._el.id; return listOf([...(id ? document.querySelectorAll(`label[for="${CSS.escape(id)}"]`) : []), ...(this._el.closest('label') ? [this._el.closest('label')] : [])]); }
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
  constructor(format) { const ts = makeCompStream(0, format); this.readable = ts.readable; this.writable = ts.writable; }
  get [Symbol.toStringTag]() { return 'CompressionStream'; }
}
class DecompressionStream {
  constructor(format) { const ts = makeCompStream(1, format); this.readable = ts.readable; this.writable = ts.writable; }
  get [Symbol.toStringTag]() { return 'DecompressionStream'; }
}

// ---- FontFace & FontFaceSet (`document.fonts`) ----
class FontFace {
  constructor(family, source, desc = {}) {
    this.family = String(family);
    this.style = (desc && desc.style) || 'normal';
    this.weight = (desc && desc.weight) || 'normal';
    this.stretch = (desc && desc.stretch) || 'normal';
    this.unicodeRange = (desc && desc.unicodeRange) || 'U+0-10FFFF';
    this.variant = (desc && desc.variant) || 'normal';
    this.display = (desc && desc.display) || 'auto';
    this.status = 'loaded';
    this.loaded = Promise.resolve(this);
    void source;
  }
  load() { return this.loaded; }
  get [Symbol.toStringTag]() { return 'FontFace'; }
}
class FontFaceSet extends EventTarget {
  constructor() { super(); def(this, { _s: new Set() }); this.status = 'loaded'; this.ready = Promise.resolve(this); }
  get size() { return this._s.size; }
  add(ff) { this._s.add(ff); return this; }
  delete(ff) { return this._s.delete(ff); }
  has(ff) { return this._s.has(ff); }
  clear() { this._s.clear(); }
  check(font, text) { void text; return typeof font === 'string' && font.trim().length > 0; }
  load(font, text) { void font; void text; return Promise.resolve([...this._s]); }
  forEach(f, t) { this._s.forEach((v, k) => f.call(t, v, k, this)); }
  entries() { return this._s.entries(); }
  keys() { return this._s.keys(); }
  values() { return this._s.values(); }
  [Symbol.iterator]() { return this._s.values(); }
  get [Symbol.toStringTag]() { return 'FontFaceSet'; }
}
handlers(FontFaceSet.prototype, ['loading', 'loadingdone', 'loadingerror']);
const makeFonts = () => new FontFaceSet();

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
class PerformanceEntry { constructor(n, t, s, d) { this.name = String(n); this.entryType = String(t); this.startTime = Number(s); this.duration = Number(d); } toJSON() { return { name: this.name, entryType: this.entryType, startTime: this.startTime, duration: this.duration }; } }
class PerformanceMark extends PerformanceEntry { constructor(n, o = {}) { super(n, 'mark', o && o.startTime !== undefined ? Number(o.startTime) : $.now() - $.started(), 0); this.detail = o && o.detail !== undefined ? structuredClone(o.detail) : null; } }
class PerformanceMeasure extends PerformanceEntry { constructor(n, s, d, det = null) { super(n, 'measure', s, d); this.detail = det; } }
class PerformanceResourceTiming extends PerformanceEntry {
  constructor(name, initType, start, dur, xfer, status) {
    super(name, 'resource', start, dur);
    this.initiatorType = initType || 'fetch';
    this.fetchStart = start; this.responseStart = start + dur; this.responseEnd = start + dur;
    this.transferSize = xfer || 0; this.encodedBodySize = xfer || 0; this.decodedBodySize = xfer || 0;
    this.responseStatus = status || 0;
  }
}
class PerformanceNavigationTiming extends PerformanceResourceTiming {
  constructor(url, domInter, loadEnd, xfer) {
    super(url, 'navigation', 0, loadEnd, xfer, 200);
    this.entryType = 'navigation'; this.type = 'navigate';
    this.domInteractive = domInter; this.domContentLoadedEventStart = domInter; this.domContentLoadedEventEnd = domInter;
    this.domComplete = loadEnd; this.loadEventStart = loadEnd; this.loadEventEnd = loadEnd;
  }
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
const makePerfList = list => ({
  getEntries: () => list.slice(),
  getEntriesByType: t => list.filter(e => e.entryType === String(t)),
  getEntriesByName: (n, t) => list.filter(e => e.name === String(n) && (t === undefined || e.entryType === String(t)))
});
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

return {
  ceDefine, ceGet, ceGetName, ceWhenDefined, ceUpgrade, ceNew, ceWatch, ceAttr, ceUpgradeOne, ceConnect, ceDisconnect, ceUpgradeTree, ceAdopt,
  formElems, formReset, formEntries, ric, blobStream, readStream,
  CSSStyleSheet, CSSRule, CSSStyleRule, CSSRuleList, getAdopted, setAdopted,
  ElementInternals, CustomStateSet, attachInternals,
  URLPattern, CompressionStream, DecompressionStream,
  FontFace, FontFaceSet, makeFonts, scheduler, TaskController, TaskSignal,
  PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceNavigationTiming, PerformanceResourceTiming, PerformanceObserver,
  perfMark, perfMeasure, perfGetEntries, perfGetByType, perfGetByName, perfClearMarks, perfClearMeasures, perfNotifyResource
};
})
