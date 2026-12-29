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
const makeRuleStyle = (sheet, idx, initialText, ownerRule) => {
  let curText = initialText || '';
  const read = () => { const o = {}; for (const d of curText.split(/;(?![^(]*\))/)) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); } return o; };
  const write = o => { curText = Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' '); $.plat(112, sheet._sid, idx, curText); };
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
    set: (t, k, v) => { if (typeof k === 'symbol') { t[k] = v; return true; } if (k === 'cssText') { curText = String(v || ''); $.plat(112, sheet._sid, idx, curText); } else t.setProperty(key(k), v); return true; },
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
const makeRuleList = sheet => {
  const sid = sheet._sid;
  const at = idx => {
    const row = $.plat(115, sid, idx);
    if (!row) return undefined;
    return row[0] === 1 ? new CSSStyleRule(row[1], row[2], row[3], sheet, idx) : new CSSRule(row[0], row[1], sheet);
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
class CSSStyleSheet {
  constructor(o = {}, _existingSid = 0, _owner = null) {
    const media = o && o.media !== undefined ? (typeof o.media === 'string' ? o.media : String(o.media.mediaText || o.media || '')) : '';
    const disabled = !!(o && o.disabled);
    const baseURL = o && o.baseURL !== undefined ? String(o.baseURL) : document.baseURI;
    const sid = _existingSid || $.plat(103, media, disabled, baseURL);
    def(this, { _sid: sid, _dis: disabled, _med: makeMediaList(this, media), _rl: null });
    this.title = null; this.ownerNode = _owner || null; this.href = null; this.type = 'text/css'; this.parentStyleSheet = null;
  }
  get disabled() { return this._dis; }
  set disabled(v) { this._dis = !!v; $.plat(108, this._sid, this._dis); }
  get media() { return this._med; }
  set media(v) { this._med.mediaText = typeof v === 'string' ? v : String(v && v.mediaText !== undefined ? v.mediaText : (v || '')); }
  get cssRules() { return this._rl || (this._rl = makeRuleList(this)); }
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
const styleSheetFor = el => {
  const media = el.getAttribute('media') || '', disabled = el.hasAttribute('disabled');
  const sid = $.plat(113, el[ID], el.textContent || '', media, disabled, document.baseURI);
  return new CSSStyleSheet({ media, disabled }, sid, el);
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
    this.readable = ts.readable;
    this.writable = ts.writable;
  }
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
    this.readable = ts.readable;
    this.writable = ts.writable;
  }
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
  constructor() { def(this, { _stops: [] }); }
  addColorStop(offset, color) {
    const o = Number(offset);
    if (!Number.isFinite(o) || o < 0 || o > 1) throw new DOMException('The provided offset is outside the range [0, 1].', 'IndexSizeError');
    this._stops.push([o, String(color)]);
  }
  get [Symbol.toStringTag]() { return 'CanvasGradient'; }
}
class CanvasPattern {
  setTransform() {}
  get [Symbol.toStringTag]() { return 'CanvasPattern'; }
}
class Path2D {
  constructor(p) { void p; }
  addPath() {} closePath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} arcTo() {} ellipse() {} rect() {} roundRect() {}
  get [Symbol.toStringTag]() { return 'Path2D'; }
}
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
  save() {
    if (this._stack.length < 256) {
      const s = this._st;
      this._stack.push({ ...s, dash: s.dash.slice(), mat: s.mat.slice() });
    }
  }
  restore() { if (this._stack.length > 0) this._st = this._stack.pop(); }
  reset() { this._st = defaultC2dState(); this._stack.length = 0; }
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
  getTransform() {
    const m = this._st.mat;
    const id = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
    return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5], m11: m[0], m12: m[1], m21: m[2], m22: m[3], m41: m[4], m42: m[5], is2D: true, isIdentity: id };
  }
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
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(3, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), 'rgba(0,0,0,0)', 0, '');
  }
  fillRect(x, y, w, h) {
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(1, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), this._st.fillStyle, 0, '');
  }
  strokeRect(x, y, w, h) {
    const [px, py] = this._pt(Number(x), Number(y));
    const m = this._st.mat;
    this._rec(2, px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3]), this._st.strokeStyle, this._st.lineWidth, '');
  }
  beginPath() { this._path.length = 0; }
  closePath() { if (this._path.length > 0) this._path.push(['Z']); }
  moveTo(x, y) { if (this._path.length < 128) this._path.push(['M', ...this._pt(Number(x), Number(y))]); }
  lineTo(x, y) { if (this._path.length < 128) this._path.push(['L', ...this._pt(Number(x), Number(y))]); }
  bezierCurveTo(a, b, c, d, x, y) { void a; void b; void c; void d; this.lineTo(x, y); }
  quadraticCurveTo(a, b, x, y) { void a; void b; this.lineTo(x, y); }
  arc(x, y, r) {
    if (this._path.length < 128) {
      const [px, py] = this._pt(Number(x), Number(y));
      const m = this._st.mat;
      this._path.push(['C', px, py, Number(r) * Math.hypot(m[0], m[1])]);
    }
  }
  arcTo(a, b, x, y) { void a; void b; this.lineTo(x, y); }
  ellipse(x, y, rx) { this.arc(x, y, rx); }
  rect(x, y, w, h) {
    if (this._path.length < 128) {
      const [px, py] = this._pt(Number(x), Number(y));
      const m = this._st.mat;
      this._path.push(['R', px, py, Number(w) * Math.hypot(m[0], m[1]), Number(h) * Math.hypot(m[2], m[3])]);
    }
  }
  roundRect(x, y, w, h) { this.rect(x, y, w, h); }
  fill() {
    for (const seg of this._path) {
      if (seg[0] === 'R') this._rec(1, seg[1], seg[2], seg[3], seg[4], this._st.fillStyle, 0, '');
      else if (seg[0] === 'C') this._rec(6, seg[1], seg[2], seg[3], 0, this._st.fillStyle, 0, '');
    }
  }
  stroke() {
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
  clip() {} drawFocusIfNeeded() {}
  isPointInPath() { return false; } isPointInStroke() { return false; }
  fillText(text, x, y) {
    const [px, py] = this._pt(Number(x), Number(y));
    const fm = /(\d+(?:\.\d+)?)px/i.exec(this._st.font);
    const fpx = fm ? Number(fm[1]) : 12;
    this._rec(4, px, py, 0, 0, this._st.fillStyle, fpx, String(text));
  }
  strokeText(text, x, y) {
    const [px, py] = this._pt(Number(x), Number(y));
    const fm = /(\d+(?:\.\d+)?)px/i.exec(this._st.font);
    const fpx = fm ? Number(fm[1]) : 12;
    this._rec(4, px, py, 0, 0, this._st.strokeStyle, fpx, String(text));
  }
  measureText(text) { return new TextMetrics(CANVAS_TOK, $.plat(420, this._st.font, String(text))); }
  drawImage() {}
  createLinearGradient() { return new CanvasGradient(); }
  createRadialGradient() { return new CanvasGradient(); }
  createConicGradient() { return new CanvasGradient(); }
  createPattern() { return new CanvasPattern(); }
  createImageData(w, h) {
    if (w instanceof ImageData) return new ImageData(w.width, w.height);
    return new ImageData(Math.abs(Math.trunc(Number(w))), Math.abs(Math.trunc(Number(h))));
  }
  getImageData(sx, sy, sw, sh) {
    void sx; void sy;
    const w = Math.abs(Math.trunc(Number(sw))), h = Math.abs(Math.trunc(Number(sh)));
    return new ImageData(w, h);
  }
  putImageData(imgData) {
    if (!(imgData instanceof ImageData)) throw new TypeError("Failed to execute 'putImageData' on 'CanvasRenderingContext2D': parameter 1 is not of type 'ImageData'.");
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
    return Promise.resolve(new Blob([], { type: mime }));
  }
  transferToImageBitmap() { return { width: this._w, height: this._h, close() {} }; }
  get [Symbol.toStringTag]() { return 'OffscreenCanvas'; }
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
  CSSStyleSheet, CSSRule, CSSStyleRule, CSSRuleList, styleSheetFor, getAdopted, setAdopted,
  ElementInternals, CustomStateSet, attachInternals,
  URLPattern, CompressionStream, DecompressionStream, TextEncoderStream, TextDecoderStream,
  ImageData, CanvasRenderingContext2D, OffscreenCanvas, Path2D, CanvasGradient, CanvasPattern, TextMetrics, makeCtx2d,
  FontFace, FontFaceSet, makeFonts, scheduler, TaskController, TaskSignal,
  PerformanceEntry, PerformanceMark, PerformanceMeasure, PerformanceNavigationTiming, PerformanceResourceTiming, PerformanceObserver,
  perfMark, perfMeasure, perfGetEntries, perfGetByType, perfGetByName, perfClearMarks, perfClearMeasures, perfNotifyResource
};
})
