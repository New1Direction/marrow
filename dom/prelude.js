// The web platform classes, over the native arena operations in `$`. Runs once per page.
(function ($, W) {
'use strict';
const _OC = Object.create, _ODP = Object.defineProperty, _OGOPD = Object.getOwnPropertyDescriptor, _OGOPN = Object.getOwnPropertyNames, _OGPO = Object.getPrototypeOf, _HOP = Object.prototype.hasOwnProperty, _ROK = Reflect.ownKeys, _Arr = Array, _isArray = Array.isArray;
const def = (o, props) => { for (const k of _ROK(props)) { const d = _OGOPD(props, k); d.enumerable = false; _ODP(o, k, d); } return o; };
const _strTrim = String.prototype.trim, _strLower = String.prototype.toLowerCase, _URL = W.URL;
const expose = o => def(W, o);
const lazy = (n, make) => _ODP(W, n, { configurable: true, enumerable: false, get() { const v = make(); _ODP(W, n, { value: v, writable: true, enumerable: false, configurable: true }); return v; }, set(v) { _ODP(W, n, { value: v, writable: true, enumerable: false, configurable: true }); } });
const ID = Symbol('id'), LS = Symbol('listeners'), HANDLERS = Symbol('handlers'), RAW_ON = Symbol('rawOn'), OD = Symbol('od'), INT = Symbol('int');
const nodes = new Map();
const clearMainNodes = () => { for (const k of nodes.keys()) if (k !== 0 && (k >>> 22) === 0) nodes.delete(k); };
const str = v => v === null ? '' : String(v);
let DOM_CODES = null;
class DOMException extends Error { constructor(m = '', n = 'Error') { super(m); def(this, { name: String(n) }); } get code() { return (DOM_CODES || (DOM_CODES = { IndexSizeError: 1, HierarchyRequestError: 3, WrongDocumentError: 4, InvalidCharacterError: 5, NoModificationAllowedError: 7, NotFoundError: 8, NotSupportedError: 9, InvalidStateError: 11, SyntaxError: 12, InvalidModificationError: 13, NamespaceError: 14, InvalidAccessError: 15, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19, AbortError: 20, URLMismatchError: 21, QuotaExceededError: 22, TimeoutError: 23, InvalidNodeTypeError: 24, DataCloneError: 25 }))[this.name] || 0; } }
const DOM_ERRS = { INDEX_SIZE_ERR: 1, HIERARCHY_REQUEST_ERR: 3, WRONG_DOCUMENT_ERR: 4, INVALID_CHARACTER_ERR: 5, NO_MODIFICATION_ALLOWED_ERR: 7, NOT_FOUND_ERR: 8, NOT_SUPPORTED_ERR: 9, INVALID_STATE_ERR: 11, SYNTAX_ERR: 12, INVALID_MODIFICATION_ERR: 13, NAMESPACE_ERR: 14, INVALID_ACCESS_ERR: 15, TYPE_MISMATCH_ERR: 17, SECURITY_ERR: 18, NETWORK_ERR: 19, ABORT_ERR: 20, URL_MISMATCH_ERR: 21, QUOTA_EXCEEDED_ERR: 22, TIMEOUT_ERR: 23, INVALID_NODE_TYPE_ERR: 24, DATA_CLONE_ERR: 25 };
Object.assign(DOMException, DOM_ERRS); def(DOMException.prototype, DOM_ERRS);

// ---- Events ----
class Event {
  constructor(type, o = {}) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Event': 1 argument required");
    o = o || {};
    this.type = String(type); this.bubbles = !!o.bubbles; this.cancelable = !!o.cancelable; this.composed = !!o.composed;
    this.target = null; this.currentTarget = null; this.eventPhase = 0; this.defaultPrevented = false;
    def(this, { _ts: $.now() - $.started(), _stop: 0, _path: [], _passive: false });
  }
  get timeStamp() { return this._ts; }
  get isTrusted() { return false; }
  preventDefault() { if (this.cancelable && !this._passive) this.defaultPrevented = true; }
  stopPropagation() { this._stop = Math.max(this._stop, 1); }
  stopImmediatePropagation() { this._stop = 2; }
  composedPath() {
    if (!this.eventPhase || !this._path.length) return [];
    return shadowCount === 0 ? this._path.slice() : _ex.composedPath(this);
  }
  get srcElement() { return this.target; }
  get returnValue() { return !this.defaultPrevented; }
  set returnValue(v) { if (!v) this.preventDefault(); }
  get cancelBubble() { return this._stop > 0; }
  set cancelBubble(v) { if (v) this.stopPropagation(); }
  initEvent(t, b, c) { this.type = String(t); this.bubbles = !!b; this.cancelable = !!c; }
}
const EV_PHASES = { NONE: 0, CAPTURING_PHASE: 1, AT_TARGET: 2, BUBBLING_PHASE: 3 };
Object.assign(Event, EV_PHASES); def(Event.prototype, EV_PHASES);
const sub = (name, base, fields) => ({ [name]: class extends base { constructor(t, o = {}) { super(t, o); o = o || {}; for (const k in fields) this[k] = o[k] === undefined ? fields[k] : o[k]; } } })[name];
const UIEvent = sub('UIEvent', Event, { view: null, detail: 0 });
const mods = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
const getModState = function (k) { return k === 'Control' ? !!this.ctrlKey : k === 'Shift' ? !!this.shiftKey : k === 'Alt' ? !!this.altKey : k === 'Meta' ? !!this.metaKey : false; };
const MouseEvent = sub('MouseEvent', UIEvent, { button: 0, buttons: 0, clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, offsetX: 0, offsetY: 0, movementX: 0, movementY: 0, relatedTarget: null, ...mods });
Object.defineProperty(MouseEvent.prototype, 'which', { get() { if (this._which !== undefined) return this._which; const t = this.type; if (t === 'mousemove' || t === 'mouseover' || t === 'mouseout' || t === 'mouseenter' || t === 'mouseleave') return this.buttons ? (this.button + 1) : 0; return this.button + 1; }, configurable: true, enumerable: true });
def(MouseEvent.prototype, { getModifierState: getModState, initMouseEvent(t, b, c, v, d, sx, sy, cx, cy, ck, ak, sk, mk, btn, rt) { this.initEvent(t, b, c); this.view = v || null; this.detail = d || 0; this.screenX = sx || 0; this.screenY = sy || 0; this.clientX = cx || 0; this.clientY = cy || 0; this.ctrlKey = !!ck; this.altKey = !!ak; this.shiftKey = !!sk; this.metaKey = !!mk; this.button = btn || 0; this.relatedTarget = rt || null; } });
const PointerEvent = sub('PointerEvent', MouseEvent, { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: 0 });
const WheelEvent = sub('WheelEvent', MouseEvent, { deltaX: 0, deltaY: 0, deltaZ: 0, deltaMode: 0 });
Object.assign(WheelEvent, { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 });
def(WheelEvent.prototype, { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 });
const KeyboardEvent = sub('KeyboardEvent', UIEvent, { key: '', code: '', keyCode: 0, which: 0, charCode: 0, repeat: false, isComposing: false, location: 0, ...mods });
Object.assign(KeyboardEvent, { DOM_KEY_LOCATION_STANDARD: 0, DOM_KEY_LOCATION_LEFT: 1, DOM_KEY_LOCATION_RIGHT: 2, DOM_KEY_LOCATION_NUMPAD: 3 });
def(KeyboardEvent.prototype, { getModifierState: getModState, DOM_KEY_LOCATION_STANDARD: 0, DOM_KEY_LOCATION_LEFT: 1, DOM_KEY_LOCATION_RIGHT: 2, DOM_KEY_LOCATION_NUMPAD: 3 });
const FocusEvent = sub('FocusEvent', UIEvent, { relatedTarget: null });
const InputEvent = sub('InputEvent', UIEvent, { data: null, inputType: '', isComposing: false });
const CustomEvent = sub('CustomEvent', Event, { detail: null });
def(CustomEvent.prototype, { initCustomEvent(t, b, c, d) { this.initEvent(t, b, c); this.detail = d; } });
const MessageEvent = sub('MessageEvent', Event, { data: null, origin: '', lastEventId: '', source: null, ports: [] });
const PopStateEvent = sub('PopStateEvent', Event, { state: null });
const HashChangeEvent = sub('HashChangeEvent', Event, { oldURL: '', newURL: '' });
const ErrorEvent = sub('ErrorEvent', Event, { message: '', filename: '', lineno: 0, colno: 0, error: null });
const PromiseRejectionEvent = sub('PromiseRejectionEvent', Event, { promise: null, reason: undefined });
const SubmitEvent = sub('SubmitEvent', Event, { submitter: null });
const ProgressEvent = sub('ProgressEvent', Event, { lengthComputable: false, loaded: 0, total: 0 });
const StorageEvent = sub('StorageEvent', Event, { key: null, oldValue: null, newValue: null, url: '', storageArea: null });

let _rep = false;
const report = e => { const cdpHandled = $.actOp(18, e); if (!cdpHandled) console.error('Uncaught', e); if (_rep) return; _rep = true; try { const ev = new ErrorEvent('error', { cancelable: true, message: e && e.message ? String(e.message) : String(e), error: e }); fire(W, ev); } catch {} finally { _rep = false; } };
let _evDepth = 0;
const invoke = (t, ev, phase, raw) => {
  if (!raw && _ex) return _ex.invokeFramed(t, ev, phase, invoke);
  const all = t[LS] && t[LS].get(ev.type);
  if (!all || all.length === 0) return;
  const checkpoint = !!ev.isTrusted && _evDepth === 1;
  if (all.length === 1) {
    const l = all[0];
    if (ev._stop === 2 || l.gone || (phase === 1 && !l.capture) || (phase === 3 && l.capture)) return;
    if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);
    ev.currentTarget = t; ev._passive = l.passive;
    try { typeof l.fn === 'function' ? l.fn.call(t, ev) : (l.fn && typeof l.fn.handleEvent === 'function' ? l.fn.handleEvent(ev) : undefined); } catch (e) { report(e); }
    if (checkpoint) $.actOp(19);
    return;
  }
  for (const l of all.slice()) {
    if (ev._stop === 2) return;
    if (l.gone || (phase === 1 && !l.capture) || (phase === 3 && l.capture)) continue;
    if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);
    ev.currentTarget = t; ev._passive = l.passive;
    try { typeof l.fn === 'function' ? l.fn.call(t, ev) : (l.fn && typeof l.fn.handleEvent === 'function' ? l.fn.handleEvent(ev) : undefined); } catch (e) { report(e); }
    if (checkpoint) $.actOp(19);
  }
};
let shadowCount = 0;
let _animActive = false;
const _hasAnimKw = s => s && (s.includes('@keyframes') || s.includes('animation') || s.includes('transition'));
const parentOf = t => t instanceof Node ? (t.parentNode || (t === document ? W : (_ex && t.nodeType === 9 ? (t.defaultView || W) : null))) : null;
const fire = (t, ev) => {
  if (shadowCount > 0) return _ex.fireShadow(t, ev);
  const win = _ex && t instanceof Node ? ((t.nodeType === 9 ? t : t.ownerDocument).defaultView || W) : W;
  const path = [t]; for (let p = parentOf(t); p; p = parentOf(p)) if (p !== win || ev.type !== 'load') path.push(p);
  const prevEv = W.event;
  W.event = ev;
  ev.target = t; ev._path = path; ev._stop = 0;
  _evDepth++;
  try {
    ev.eventPhase = 1; for (let i = path.length - 1; i > 0 && !ev._stop; i--) invoke(path[i], ev, 1);
    if (!ev._stop) { ev.eventPhase = 2; invoke(t, ev, 1); if (!ev._stop) invoke(t, ev, 3); }
    if (ev.bubbles) { ev.eventPhase = 3; for (let i = 1; i < path.length && !ev._stop; i++) invoke(path[i], ev, 3); }
  } finally {
    _evDepth--;
    ev.eventPhase = 0; ev.currentTarget = null; ev._path = [];
    W.event = prevEv;
  }
  return !ev.defaultPrevented;
};
class EventTarget {
  addEventListener(type, fn, o) {
    if (!fn) return;
    const self = this == null ? W : this;
    const isObj = o && typeof o === 'object';
    const cap = isObj ? !!o.capture : !!o;
    const sig = isObj ? o.signal : null;
    if (sig && sig.aborted) return;
    let map = self[LS];
    if (!map) _ODP(self, LS, { value: map = new Map(), writable: true, configurable: true });
    let key = String(type);
    let all = map.get(key);
    if (!all) {
      map.set(key, [{ fn, capture: cap, once: isObj && !!o.once, passive: isObj && !!o.passive, gone: false }]);
    } else {
      for (let i = 0; i < all.length; i++) if (all[i].fn === fn && all[i].capture === cap) return;
      all.push({ fn, capture: cap, once: isObj && !!o.once, passive: isObj && !!o.passive, gone: false });
    }
    if (sig) sig.addEventListener('abort', () => self.removeEventListener(type, fn, o), { once: true });
  }
  removeEventListener(type, fn, o) {
    if (!fn) return;
    const self = this == null ? W : this;
    const all = self[LS] && self[LS].get(String(type)); if (!all) return;
    const cap = typeof o === 'boolean' ? o : !!(o && o.capture), i = all.findIndex(l => l.fn === fn && l.capture === cap);
    if (i >= 0) { all[i].gone = true; all.splice(i, 1); }
  }
  dispatchEvent(ev) { const self = this == null ? W : this; if (!(ev instanceof Event)) throw new TypeError("parameter 1 is not of type 'Event'"); return fire(self, ev); }
}
// `onclick`-style properties: one listener slot each, kept in first-assignment order.
// Inline `on*` content attributes are compiled lazily per WHATWG HTML §8.1.7.1.1 (only on read or dispatch).
const compileRaw = (el, n) => {
  const raw = el[RAW_ON];
  if (!raw || !(n in raw)) return null;
  const code = raw[n];
  delete raw[n];
  if (el[ID] !== undefined && (el[ID] >>> 22) > 0) {
    getExtras().inlineFrame(el, n, code);
    return el[HANDLERS] && el[HANDLERS][n] || null;
  }
  let fn = null;
  try { fn = new Function('event', code + '\n'); } catch (x) { report(x); }
  if (!el[HANDLERS]) Object.defineProperty(el, HANDLERS, { value: {}, writable: true, configurable: true });
  el[HANDLERS][n] = fn;
  return fn;
};
let HD = Object.create(null);
const hDesc = n => (HD || (HD = Object.create(null)))[n] || (HD[n] = { configurable: true, enumerable: true,
  get() {
    if (this[RAW_ON] && (n in this[RAW_ON])) compileRaw(this, n);
    return this[HANDLERS] && this[HANDLERS][n] || null;
  },
  set(f) {
    if (this[RAW_ON] && (n in this[RAW_ON])) delete this[RAW_ON][n];
    if (!this[HANDLERS]) Object.defineProperty(this, HANDLERS, { value: {}, writable: true, configurable: true });
    const h = this[HANDLERS], fresh = !(n in h); h[n] = typeof f === 'function' ? f : null;
    if (fresh) this.addEventListener(n, function (ev) { let g = h[n]; if (!g && this[RAW_ON] && (n in this[RAW_ON])) g = compileRaw(this, n); if (!g) return; const r = n === 'error' && this === W ? g.call(this, ev.message, ev.filename, ev.lineno, ev.colno, ev.error) : g.call(this, ev); if (n === 'beforeunload') { if (r !== null && r !== undefined) { ev._buPrompt = true; if (ev.returnValue === '') ev.returnValue = String(r); } } else if (r === false) ev.preventDefault(); });
  } });
const handlers = (proto, names) => { for (const n of names) Object.defineProperty(proto, 'on' + n, hDesc(n)); };
const EVENTS = 'abort animationend animationstart auxclick beforeinput beforetoggle blur cancel change click close contextmenu copy cut dblclick drag dragend dragenter dragleave dragover dragstart drop error focus focusin focusout input invalid keydown keypress keyup load loadend loadstart mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup paste pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup progress readystatechange reset resize scroll select submit timeout toggle touchcancel touchend touchmove touchstart transitionend wheel'.split(' ');
const EVENTS_SET = new Set(EVENTS);

// ---- Nodes ----
const ID_DESC = { value: 0, writable: true, configurable: true };
const FORM_PROXY = {
  get(t, k, r) {
    if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, r);
    const els = r.elements;
    if (/^\d+$/.test(k)) return els[+k];
    const hits = els.filter(e => e.getAttribute('name') === k || e.id === k);
    if (hits.length === 0) return undefined;
    if (hits.length === 1) return hits[0];
    const nl = Object.setPrototypeOf(hits, RadioNodeList.prototype);
    return nl;
  },
  has(t, k) {
    if (k in t) return true;
    if (typeof k !== 'string') return false;
    const form = nodes.get(t[ID]) || t, els = form.elements;
    if (/^\d+$/.test(k)) return +k < els.length;
    return els.some(e => e.getAttribute('name') === k || e.id === k);
  }
};
const makeNode = (proto, id) => {
  let n = _OC(proto);
  ID_DESC.value = id;
  _ODP(n, ID, ID_DESC);
  if (typeof HTMLFormElement !== 'undefined' && proto === HTMLFormElement.prototype) n = new Proxy(n, FORM_PROXY);
  nodes.set(id, n);
  return n;
};
const wrap = id => {
  if (id < 0) return null;
  let n = nodes.get(id); if (n) return n;
  const kind = $.kind(id);
  let C;
  if (kind === 1) {
    const ns = $.ns(id) & 0x7F;
    if (ns === 1) { C = getExtras().svgCtor($.name(id)); }
    else if (ns === 2) C = getExtras().MathMLElement;
    else if (ns >= 3) C = Element;
    else { const raw = $.name(id), nm = ($.ns(id) & 0x80) ? raw.slice(raw.indexOf(':') + 1) : raw; C = TAGS[nm] || (nm.includes('-') ? HTMLElement : HTMLUnknownElement); }
  } else {
    C = kind === 3 ? Text : kind === 8 || kind === 7 ? Comment : kind === 9 ? Document : kind === 11 ? DocumentFragment : DocumentType;
  }
  n = makeNode(C.prototype, id);
  if (kind === 1) upgrade(n);
  return n;
};
const illegal = () => { throw new TypeError('Illegal constructor'); };
const idOf = n => { if (!n || n[ID] === undefined) throw new TypeError("parameter is not of type 'Node'"); return n[ID]; };
const listOf = a => { Object.setPrototypeOf(a, NodeList.prototype); return a; };
class NodeList extends Array { static get [Symbol.species]() { return Array; } get length() { const d = _OGOPD(this, 'length'); return d && 'value' in d ? d.value : 0; } item(i) { return this[i] || null; } namedItem(n) { return this.find(e => e.id === n || e.getAttribute('name') === n) || null; } }
class RadioNodeList extends NodeList {
  get value() { const c = this.find(x => x && x.type === 'radio' && x.checked); return c ? c.value : ''; }
  set value(v) { v = String(v); for (const x of this) if (x && x.type === 'radio' && x.value === v) { x.checked = true; break; } }
}
const HTMLCollection = NodeList;
const liveCol = queryFn => {
  const base = Object.create(HTMLCollection.prototype);
  return new Proxy(base, {
    get(t, k, r) {
      if (k === 'length') return queryFn().length;
      if (k === Symbol.iterator) return () => queryFn()[Symbol.iterator]();
      if (k === 'item') return i => { const a = queryFn(); const n = Number(i); return (Number.isInteger(n) && n >= 0 && n < a.length) ? a[n] : null; };
      if (k === 'namedItem') return nm => { const s = String(nm); return queryFn().find(e => e.id === s || e.getAttribute('name') === s) || null; };
      if (typeof k === 'string' && /^\d+$/.test(k)) return queryFn()[+k];
      if (k === 'slice' || k === 'map' || k === 'filter' || k === 'forEach' || k === 'find' || k === 'some' || k === 'every' || k === 'indexOf' || k === 'includes' || k === 'reduce') {
        return (...args) => queryFn()[k](...args);
      }
      const v = Reflect.get(t, k, r);
      return typeof v === 'function' ? v.bind(queryFn()) : v;
    },
    has(t, k) {
      if (typeof k === 'string' && /^\d+$/.test(k)) return +k < queryFn().length;
      return k in t;
    },
    ownKeys() {
      const len = queryFn().length, out = [];
      for (let i = 0; i < len; i++) out.push(String(i));
      return out;
    },
    getOwnPropertyDescriptor(t, k) {
      if (k === 'length') return { value: queryFn().length, writable: false, enumerable: false, configurable: true };
      if (typeof k === 'string' && /^\d+$/.test(k)) {
        const a = queryFn(), idx = +k;
        if (idx < a.length) return { value: a[idx], writable: false, enumerable: true, configurable: true };
      }
      return Reflect.getOwnPropertyDescriptor(t, k);
    },
  });
};
const kids = (id, elems) => { const out = []; for (let c = $.first(id); c >= 0; c = $.next(c)) if (!elems || $.kind(c) === 1) out.push(wrap(c)); return listOf(out); };
const toNode = x => x instanceof Node ? x : document.createTextNode(String(x));
let hasObs = false;
const mutated = (target, rec) => { if (hasObs) _ex.mutated(target, rec); };
let pendingScripts = [];
const attached = id => $.within(id, -1);
const placed = n => { // Newly connected scripts run, iframes register, and custom elements connect.
  const root = n[ID];
  if (root === undefined) return;
  if (n instanceof CharacterData) return;
  const hits = $.scanPlaced(root, false);
  if (hits) {
    for (let i = 0; i < hits.length; i++) {
      const id = hits[i], name = $.name(id);
      if (name === 'script' && !$.ran(id)) {
        const e = wrap(id);
        const st = (_elGetAttr.call(e, 'type') || '').split(';')[0].trim().toLowerCase();
        const isClassic = st === '' || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(st);
        const nonce = _elGetAttr.call(e, 'nonce') || '';
        const di = id >>> 22;
        if (isClassic && !_elHasAttr.call(e, 'src') && !_elHasAttr.call(e, 'nomodule')) {
          if (!$.plat(458, 'script-src', '', 1, nonce, di)) {
            $.script(id, true);
            e._cspBlocked = true;
            fire(e, new Event('error'));
            continue;
          }
          if (di === 0) {
            const code = $.textContent(id);
            if (code && code.trim().length > 0) {
              if ($.script(id, true)) {
                const prevCur = current; current = e;
                try { (0, eval)(code); } catch (err) { report(err); } finally { current = prevCur; }
              }
              continue;
            }
          }
        } else if (_elHasAttr.call(e, 'src')) {
          const src = _elGetAttr.call(e, 'src') || '';
          if (src && !$.plat(458, 'script-src', src, 0, nonce, di)) {
            $.script(id, true);
            e._cspBlocked = true;
            setTimeout(() => fire(e, new Event('error')), 0);
            continue;
          }
        }
        $.script(id);
      }
      else if (name === 'iframe' || name === 'frame') { $.frame(5, id); }
      else if (name === 'style') { const tc = $.textContent(id); if (_hasAnimKw(tc)) { _animActive = true; getPlat().syncAnims(wrap(id).getRootNode()); } }
    }
  }
  if (ceActive) _plat.ceConnect(root);
};
const unplaced = n => { if (ceActive && n && n[ID] !== undefined && !(n instanceof CharacterData)) _plat.ceDisconnect(n[ID]); };
const adoptDocId = (pId, n) => {
  const cId = idOf(n);
  if ((pId >>> 22) === (cId >>> 22)) return cId;
  const oldP = n.parentNode;
  if (oldP) oldP.removeChild(n);
  const newId = $.hyd(17, pId, cId, true);
  nodes.delete(cId);
  Object.defineProperty(n, ID, { value: newId, writable: true, configurable: true });
  nodes.set(newId, n);
  def(n, { [OD]: null });
  return newId;
};
const _notifyStyleLink = n => {
  if (n instanceof HTMLStyleElement || n instanceof HTMLLinkElement) getExtras().notifyStyleLink(n);
};
const insert = (parent, n, before) => {
  const p = idOf(parent);
  let c = idOf(n);
  if (!(n instanceof DocumentFragment)) {
    if ((p >>> 22) !== (c >>> 22)) c = adoptDocId(p, n);
    else {
      if (!nodes.has(c)) nodes.set(c, n);
      if (n[OD]) def(n, { [OD]: parent.nodeType === 9 ? parent : (parent[OD] || null) });
    }
  }
  if (!(n instanceof DocumentFragment) && !hasObs && !ceActive && shadowCount === 0) {
    const b = before ? idOf(before) : -1;
    if (b === c) {
      if ($.within(p, c)) throw new DOMException('The new child element contains the parent.', 'HierarchyRequestError');
      if (before && before.parentNode !== parent) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');
      placed(n);
      return n;
    }
    const rc = $.insert(p, c, b, 1);
    if (rc === -1) throw new DOMException('The new child element contains the parent.', 'HierarchyRequestError');
    if (rc === -2) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');
    if (rc === 1) placed(n);
    _notifyStyleLink(n);
    return n;
  }
  if ($.within(p, c)) throw new DOMException('The new child element contains the parent.', 'HierarchyRequestError');
  if (before && before.parentNode !== parent) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');
  const b = before ? idOf(before) : -1;
  if (!(n instanceof DocumentFragment)) {
    const oldP = (hasObs || shadowCount > 0) ? n.parentNode : null;
    const oldPrev = (hasObs && oldP) ? n.previousSibling : null;
    const oldNext = (hasObs && oldP) ? n.nextSibling : null;
    const ref = hasObs ? (before === n ? n.nextSibling : (before || null)) : null;
    const wasConn = ceActive && $.within(c, -1);
    if (b !== c) {
      if (wasConn) _plat.ceDisconnect(c);
      $.insert(p, c, b);
    }
    if (hasObs) {
      if (oldP) _ex.mutated(oldP, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]), previousSibling: oldPrev, nextSibling: oldNext });
      _ex.mutated(parent, { type: 'childList', addedNodes: listOf([n]), removedNodes: listOf([]), previousSibling: n.previousSibling, nextSibling: ref });
    }
    placed(n);
    _notifyStyleLink(n);
    if (shadowCount > 0) { if (oldP && oldP !== parent) _ex.notifySlotTree(oldP); _ex.notifySlotTree(parent); }
    return n;
  }
  const items = [...n.childNodes];
  const prev = hasObs ? (before ? before.previousSibling : parent.lastChild) : null;
  for (const i of items) { const cid = (p >>> 22) !== (i[ID] >>> 22) ? adoptDocId(p, i) : i[ID]; if (b === cid) continue; if (ceActive && $.within(cid, -1)) _plat.ceDisconnect(cid); $.insert(p, cid, b); }
  if (items.length && hasObs) {
    _ex.mutated(n, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf(items.slice()), previousSibling: null, nextSibling: null });
    _ex.mutated(parent, { type: 'childList', addedNodes: listOf(items.slice()), removedNodes: listOf([]), previousSibling: prev, nextSibling: before || null });
  }
  for (const i of items) placed(i);
  if (shadowCount > 0 && items.length) _ex.notifySlotTree(parent);
  return n;
};
class Node extends EventTarget {
  get nodeType() { return $.kind(this[ID]); }
  get nodeName() { const k = this.nodeType; return k === 1 ? this.tagName : k === 3 ? '#text' : k === 8 ? '#comment' : k === 9 ? '#document' : k === 11 ? '#document-fragment' : $.name(this[ID]); }
  get nodeValue() { return null; } set nodeValue(v) {}
  get ownerDocument() { if (this[OD]) return this[OD]; const id = this[ID]; return id === 0 ? null : (id >>> 22) === 0 ? document : (this.nodeType === 9 ? null : (_ex ? _ex.subDoc(id >>> 22) : document)); }
  get baseURI() {
    const d = this[ID] >>> 22;
    const raw = d === 0 ? $.url() : $.frame(0, d);
    let base = raw;
    if (d > 0 && (raw === 'about:srcdoc' || raw === 'about:blank')) {
      const fe = _ex ? _ex.frameElOfSubDoc(d) : null;
      base = fe ? (fe.ownerDocument || document).baseURI : $.url();
    }
    const b = $.query(d << 22, 'base[href]', false);
    if (b && b.length) { const h = $.attr(b[0], 'href'); if (h !== null) try { return new _URL(h, base).href; } catch {} }
    return base;
  }
  get parentNode() { return wrap($.parent(this[ID])); }
  get parentElement() { const p = this.parentNode; return p instanceof Element ? p : null; }
  get childNodes() { return kids(this[ID]); }
  get firstChild() { return wrap($.first(this[ID])); } get lastChild() { return wrap($.last(this[ID])); }
  get previousSibling() { return wrap($.prev(this[ID])); } get nextSibling() { return wrap($.next(this[ID])); }
  get isConnected() { return attached(this[ID]); }
  get textContent() { return $.textContent(this[ID]); }
  set textContent(v) { const vs = str(v); if (ceActive && $.within(this[ID], -1)) { for (let c = $.first(this[ID]); c >= 0; c = $.next(c)) _plat.ceDisconnect(c); } if (!hasObs) { $.setTextContent(this[ID], vs); if (shadowCount > 0) _ex.notifySlotTree(this); if (this.nodeType === 1 && this.localName === 'style' && this.isConnected && _hasAnimKw(vs)) { _animActive = true; getPlat().syncAnims(this.getRootNode()); } return; } const old = this.childNodes; $.setTextContent(this[ID], vs); _ex.mutated(this, { type: 'childList', addedNodes: this.childNodes, removedNodes: old }); if (shadowCount > 0) _ex.notifySlotTree(this); if (this.nodeType === 1 && this.localName === 'style' && this.isConnected && _hasAnimKw(vs)) { _animActive = true; getPlat().syncAnims(this.getRootNode()); } }
  hasChildNodes() { return $.first(this[ID]) >= 0; }
  getRootNode(o) { let n = this; while (n.parentNode) n = n.parentNode; if (o && o.composed && n instanceof ShadowRoot && n.host) return n.host.getRootNode(o); return n; }
  contains(o) { return !!o && $.within(idOf(o), this[ID]); }
  appendChild(n) { return insert(this, n, null); }
  insertBefore(n, b) { return insert(this, n, b || null); }
  removeChild(n) { if (idOf(n) === undefined || n.parentNode !== this) throw new DOMException('The node to be removed is not a child of this node.', 'NotFoundError'); const prev = hasObs ? n.previousSibling : null, next = hasObs ? n.nextSibling : null, wasConn = ceActive && $.within(n[ID], -1); $.detach(n[ID]); if (hasObs) _ex.mutated(this, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]), previousSibling: prev, nextSibling: next }); if (wasConn) _plat.ceDisconnect(n[ID]); if (shadowCount > 0) _ex.notifySlotTree(this); return n; }
  replaceChild(n, old) { const next = old.nextSibling === n ? n.nextSibling : old.nextSibling; this.removeChild(old); insert(this, n, next); return old; }
  cloneNode(deep) { const c = wrap($.clone(this[ID], !!deep)); if (ceActive) _plat.ceUpgradeTree(c[ID]); return c; }
  isSameNode(o) { return this === o; }
  isEqualNode(o) { return !!o && $.hyd(10, this[ID], idOf(o)); }
  normalize() { $.hyd(8, this[ID]); }
  lookupNamespaceURI(prefix) {
    const p = prefix === null || prefix === undefined ? null : String(prefix);
    let el = this.nodeType === 1 ? this : (this.nodeType === 9 ? this.documentElement : this.parentElement);
    while (el) {
      if (p === null) { if (el.namespaceURI && !el.prefix) return el.namespaceURI; const v = el.getAttribute('xmlns'); if (v !== null) return v || null; }
      else { if (el.prefix === p && el.namespaceURI) return el.namespaceURI; const v = el.getAttribute('xmlns:' + p); if (v !== null) return v || null; }
      el = el.parentElement;
    }
    return null;
  }
  compareDocumentPosition(o) {
    if (!(o instanceof Node)) throw new TypeError("Failed to execute 'compareDocumentPosition' on 'Node': parameter 1 is not of type 'Node'.");
    if (o === this) return 0;
    if (this.contains(o)) return 20;
    if (o.contains(this)) return 10;
    const r = this.getRootNode();
    if (r !== o.getRootNode()) return 37;
    const rid = r[ID];
    for (let i = $.following(rid, rid); i >= 0; i = $.following(i, rid)) {
      if (i === this[ID]) return 4;
      if (i === o[ID]) return 2;
    }
    return 37;
  }
}
const KINDS = { ELEMENT_NODE: 1, ATTRIBUTE_NODE: 2, TEXT_NODE: 3, CDATA_SECTION_NODE: 4, PROCESSING_INSTRUCTION_NODE: 7, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_TYPE_NODE: 10, DOCUMENT_FRAGMENT_NODE: 11, DOCUMENT_POSITION_DISCONNECTED: 1, DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINS: 8, DOCUMENT_POSITION_CONTAINED_BY: 16 };
Object.assign(Node, KINDS); def(Node.prototype, KINDS);
const childNode = { remove() { const p = this.parentNode; if (p) p.removeChild(this); },
  before(...a) { const p = this.parentNode; if (p) for (const x of a) insert(p, toNode(x), this); },
  after(...a) { const p = this.parentNode, n = this.nextSibling; if (p) for (const x of a) insert(p, toNode(x), n); },
  replaceWith(...a) { const p = this.parentNode, n = this.nextSibling; if (!p) return; p.removeChild(this); for (const x of a) insert(p, toNode(x), n); },
  get nextElementSibling() { let n = this.nextSibling; while (n && n.nodeType !== 1) n = n.nextSibling; return n; },
  get previousElementSibling() { let n = this.previousSibling; while (n && n.nodeType !== 1) n = n.previousSibling; return n; } };
const query = (root, sel, all) => { const r = $.query(root[ID], String(sel), all); if (r === null) throw new DOMException(`'${sel}' is not a valid selector.`, 'SyntaxError'); return r; };
const parentNode = { append(...a) { for (const x of a) insert(this, toNode(x), null); },
  prepend(...a) { const f = this.firstChild; for (const x of a) insert(this, toNode(x), f); },
  replaceChildren(...a) { for (const c of this.childNodes) this.removeChild(c); for (const x of a) insert(this, toNode(x), null); },
  querySelector(s) { const r = query(this, s, false); return r.length ? wrap(r[0]) : null; },
  querySelectorAll(s) { return listOf(query(this, s, true).map(wrap)); },
  getElementsByTagName(n) { const s = String(n); return liveCol(() => $.hyd(15, this[ID], s).map(wrap)); },
  getElementsByTagNameNS(ns, n) { const s = ns == null ? '' : String(ns), nm = String(n), star = s === '*'; return liveCol(() => $.hyd(16, this[ID], s, nm, star).map(wrap)); },
  getElementsByClassName(n) { const cs = String(n).trim().split(/\s+/).filter(Boolean); const sel = cs.length ? cs.map(c => '.' + CSS.escape(c)).join('') : ''; return liveCol(() => sel ? query(this, sel, true).map(wrap) : []); },
  get children() { return kids(this[ID], true); }, get childElementCount() { return this.children.length; },
  get firstElementChild() { return this.children[0] || null; }, get lastElementChild() { const c = this.children; return c[c.length - 1] || null; } };
class CharacterData extends Node {
  get data() { return $.text(this[ID]); } set data(v) { if (!hasObs) { $.setText(this[ID], str(v)); return; } const old = this.data; $.setText(this[ID], str(v)); _ex.mutated(this, { type: 'characterData', oldValue: old }); }
  get nodeValue() { return this.data; } set nodeValue(v) { this.data = v; }
  get textContent() { return this.data; } set textContent(v) { this.data = v; }
  get length() { return this.data.length; }
  appendData(s) { this.data += s; } deleteData(a, n) { this.replaceData(a, n, ''); } insertData(a, s) { this.replaceData(a, 0, s); }
  replaceData(a, n, s) { const d = this.data; this.data = d.slice(0, a) + s + d.slice(a + n); } substringData(a, n) { return this.data.substr(a, n); }
}
def(CharacterData.prototype, childNode);
class Text extends CharacterData { constructor(s = '') { return wrap($.create(3, '', String(s), 0)); } get wholeText() { return $.hyd(9, this[ID]); } get assignedSlot() { return shadowCount > 0 ? _ex.assignedSlot(this) : null; } splitText(i) { const d = this.data, t = document.createTextNode(d.slice(i)); this.data = d.slice(0, i); if (this.parentNode) insert(this.parentNode, t, this.nextSibling); return t; } }
class Comment extends CharacterData { constructor(s = '') { return wrap($.create(8, '', String(s), 0)); } }
const _dtParts = id => { const raw = $.text(id) || ''; const m = /^"([^"]*)"\s+"([^"]*)"$/.exec(raw); return m ? [m[1], m[2]] : ['', '']; };
class DocumentType extends Node { get name() { return $.name(this[ID]); } get publicId() { return _dtParts(this[ID])[0]; } get systemId() { return _dtParts(this[ID])[1]; } get textContent() { return null; } set textContent(v) {} }
def(DocumentType.prototype, childNode);
class DocumentFragment extends Node { constructor() { return wrap($.create(11, '', '', 0)); } getElementById(i) { return this.querySelector('#' + CSS.escape(i)); } }
def(DocumentFragment.prototype, parentNode);
class ShadowRoot extends DocumentFragment {
  constructor() { illegal(); }
  get innerHTML() { return $.html(this[ID], false); }
  set innerHTML(v) { if (ceActive && $.within(this[ID], -1)) { for (let c = $.first(this[ID]); c >= 0; c = $.next(c)) _plat.ceDisconnect(c); } $.setHtml(this[ID], str(v)); if (ceActive) { if ($.within(this[ID], -1)) _plat.ceConnect(this[ID]); else _plat.ceUpgradeTree(this[ID]); } if (shadowCount > 0) _ex.signalSlots(this); }
  getHTML(o) { return getExtras().getHTML(this, o); }
  elementFromPoint(x, y) { const e = document.elementFromPoint(x, y); return e && this.contains(e) ? e : null; }
  elementsFromPoint(x, y) { return $.plat(411, Number(x), Number(y)).map(wrap).filter(e => e && this.contains(e)); }
  get activeElement() {
    if (!focused || !focused.isConnected) return null;
    let cur = focused;
    while (cur) {
      const r = cur.getRootNode();
      if (r === this) return cur;
      if (r instanceof ShadowRoot && r.host) cur = r.host;
      else if ((cur[ID] >>> 22) > 0 && _ex) cur = _ex.frameElOfSubDoc(cur[ID] >>> 22);
      else break;
    }
    return null;
  }
  getAnimations() { if (!_animActive && !$.plat(460, 2)) return []; _animActive = true; return getPlat().getRootAnims(this); }
  getSelection() { return W.getSelection(); }
}

class DOMTokenList {
  constructor(e, a) { def(this, { _e: e, _a: a }); return new Proxy(this, { get: (t, k) => typeof k === 'string' && /^\d+$/.test(k) ? t._l()[k] : typeof t[k] === 'function' ? t[k].bind(t) : Reflect.get(t, k, t), set: (t, k, v) => Reflect.set(t, k, v, t) }); }
  _l() { return [...new Set((this._e.getAttribute(this._a) || '').split(/[\t\n\f\r ]+/).filter(Boolean))]; }
  _s(l) { this._e.setAttribute(this._a, l.join(' ')); }
  _c(t) { t = String(t); if (t === '') throw new DOMException('The token provided must not be empty.', 'SyntaxError'); if (/\s/.test(t)) throw new DOMException('The token provided contains whitespace.', 'InvalidCharacterError'); return t; }
  get length() { return this._l().length; } get value() { return this._e.getAttribute(this._a) || ''; } set value(v) { this._e.setAttribute(this._a, v); }
  item(i) { return this._l()[i] || null; } contains(t) { return this._l().includes(String(t)); }
  add(...a) { const l = this._l(); for (const t of a) if (!l.includes(this._c(t))) l.push(String(t)); this._s(l); }
  remove(...a) { const r = a.map(t => this._c(t)); if (this._e.hasAttribute(this._a)) this._s(this._l().filter(t => !r.includes(t))); }
  toggle(t, f) { t = this._c(t); const has = this.contains(t); if (f === undefined ? !has : f) { if (!has) this.add(t); return true; } if (has) this.remove(t); return false; }
  replace(a, b) { const l = this._l(), i = l.indexOf(a); if (i < 0) return false; l[i] = this._c(b); this._s([...new Set(l)]); return true; }
  supports(t) { return getExtras().tokenSupports(this._e, this._a, t); }
  forEach(f, t) { this._l().forEach((x, i) => f.call(t, x, i, this)); } toString() { return this.value; }
  entries() { return this._l().entries(); } keys() { return this._l().keys(); } values() { return this._l().values(); } [Symbol.iterator]() { return this._l().values(); }
}
class CSSStyleDeclaration {
  constructor() { illegal(); }
  get cssText() { return ''; } set cssText(v) {}
  get length() { return 0; }
  get parentRule() { return null; }
  get cssFloat() { return this.getPropertyValue('float'); } set cssFloat(v) { this.setProperty('float', v); }
  getPropertyValue() { return ''; }
  getPropertyPriority() { return ''; }
  setProperty() {}
  removeProperty() { return ''; }
  item() { return ''; }
  get [Symbol.toStringTag]() { return 'CSSStyleDeclaration'; }
}
const camel = s => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase()), dash = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const styleOf = e => {
  const read = () => { const o = {}; for (const d of (_elGetAttr.call(e, 'style') || '').split(/;(?![^(]*\))/)) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); } return o; };
  const write = o => { const s = Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' '); if (s) _elSetAttr.call(e, 'style', s); else _elRemAttr.call(e, 'style'); };
  const api = Object.create(CSSStyleDeclaration.prototype);
  Object.assign(api, {
    getPropertyValue: k => (read()[String(k).toLowerCase()] || '').replace(/\s*!important$/i, ''),
    getPropertyPriority: k => /!important$/i.test(read()[String(k).toLowerCase()] || '') ? 'important' : '',
    setProperty(k, v, p) { k = String(k); const key = k.startsWith('--') ? k : k.toLowerCase(); const o = read(); if (v === '' || v === null || v === undefined) delete o[key]; else o[key] = String(v) + (p ? ' !important' : ''); write(o); },
    removeProperty(k) { k = String(k); const key = k.startsWith('--') ? k : k.toLowerCase(); const o = read(), v = o[key] || ''; delete o[key]; write(o); return v; },
    item: i => Object.keys(read())[i] || '',
    [Symbol.iterator]() { return Object.keys(read())[Symbol.iterator](); }
  });
  const name = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-');
  return new Proxy(api, {
    get: (t, k) => typeof k === 'symbol' ? t[k] : k === 'cssText' ? (_elGetAttr.call(e, 'style') || '') : k === 'length' ? Object.keys(read()).length : k === 'parentRule' ? null : Object.prototype.hasOwnProperty.call(t, k) || k === 'constructor' || k === 'toString' || k === 'valueOf' ? t[k] : /^\d+$/.test(k) ? t.item(+k) : t.getPropertyValue(name(k)),
    set: (t, k, v) => { if (typeof k === 'symbol') { t[k] = v; return true; } if (k === 'cssText') _elSetAttr.call(e, 'style', v == null ? '' : String(v)); else t.setProperty(name(k), v); return true; },
    has: (t, k) => typeof k === 'symbol' ? k in t : true
  });
};
const cache = (e, k, make) => { if (!e[k]) Object.defineProperty(e, k, { value: make(), writable: true, configurable: true }); return e[k]; };
const mkRect = (x = 0, y = 0, w = 0, h = 0) => new DOMRect(x, y, w, h);
const rect = () => new DOMRect(0, 0, 0, 0);
class Element extends Node {
  get tagName() { const n = $.name(this[ID]); return ($.ns(this[ID]) & 0x7F) === 0 ? n.toUpperCase() : n; }
  get localName() { const n = $.name(this[ID]); if ($.ns(this[ID]) & 0x80) { const i = n.indexOf(':'); if (i >= 0) return n.slice(i + 1); } return n; }
  get prefix() { if ($.ns(this[ID]) & 0x80) { const n = $.name(this[ID]), i = n.indexOf(':'); if (i >= 0) return n.slice(0, i); } return null; }
  get namespaceURI() { const c = $.ns(this[ID]) & 0x7F; return c === 0 ? 'http://www.w3.org/1999/xhtml' : c === 1 ? 'http://www.w3.org/2000/svg' : c === 2 ? 'http://www.w3.org/1998/Math/MathML' : c === 3 ? null : $.hyd(3, this[ID]); }
  _k(n) { n = String(n); return ($.ns(this[ID]) & 0x7F) === 0 ? n.toLowerCase() : n; }
  getAttribute(n) { return $.attr(this[ID], this._k(n)); } hasAttribute(n) { return $.attr(this[ID], this._k(n)) !== null; } hasAttributes() { return $.attrs(this[ID]).length > 0; }
  setAttribute(n, v) { const raw = String(n), vs = String(v); if (!_animActive && (raw === 'style' || raw === 'STYLE') && (vs.includes('transition') || vs.includes('animation'))) { _animActive = true; getPlat(); } if (!hasObs && !ceActive && shadowCount === 0 && !_animActive) { const rc = $.setAttr(this[ID], raw, vs, 1); if (rc === 0) return; if (rc === -1) throw new DOMException(`'${this._k(raw)}' is not a valid attribute name.`, 'InvalidCharacterError'); const k = this._k(raw); if (rc === 2 && $.topLayer(3, this[ID])) getExtras().popoverHide(this); if (rc === 1) this._changed(k, null, vs); return; } n = this._k(raw); if (!$.hyd(1, n)) throw new DOMException(`'${n}' is not a valid attribute name.`, 'InvalidCharacterError'); const isF = (n === 'src' || n === 'srcdoc' || n === 'sandbox' || n === 'name') && (this.localName === 'iframe' || this.localName === 'frame'); const watch = hasObs || (ceActive && _plat.ceWatch(this[ID], n)); const old = watch ? $.attr(this[ID], n) : null; const aSnap = _animActive && (n === 'class' || n === 'style') ? _plat.beforeStyleMut(this) : null; $.setAttr(this[ID], n, vs); if (_animActive && (n === 'class' || n === 'style')) _plat.afterStyleMut(this, aSnap); if (n === 'popover' && $.topLayer(3, this[ID])) getExtras().popoverHide(this); if (watch || isF || (n.length > 2 && n[0] === 'o' && n[1] === 'n') || (shadowCount > 0 && (n === 'slot' || (n === 'name' && this.localName === 'slot')))) this._changed(n, old, vs); }
  removeAttribute(n) { n = this._k(n); const old = $.attr(this[ID], n); if (old === null) return; const aSnap = _animActive && (n === 'class' || n === 'style') ? _plat.beforeStyleMut(this) : null; $.removeAttr(this[ID], n); if (_animActive && (n === 'class' || n === 'style')) _plat.afterStyleMut(this, aSnap); if (n === 'open' && this.localName === 'dialog') $.topLayer(0, this[ID], false); if (n === 'popover' && $.topLayer(3, this[ID])) getExtras().popoverHide(this); const isF = (n === 'src' || n === 'srcdoc' || n === 'sandbox' || n === 'name') && (this.localName === 'iframe' || this.localName === 'frame'); if (hasObs || isF || (ceActive && _plat.ceWatch(this[ID], n)) || (n.length > 2 && n[0] === 'o' && n[1] === 'n') || (shadowCount > 0 && (n === 'slot' || (n === 'name' && this.localName === 'slot')))) this._changed(n, old, null); }
  _changed(n, old, v) { if (hasObs) _ex.mutated(this, { type: 'attributes', attributeName: n, oldValue: old }); if (ceActive) _plat.ceAttr(this, n, old, v); if (n.length > 2 && n[0] === 'o' && n[1] === 'n' && EVENTS_SET.has(n.slice(2))) inline(this, n.slice(2), v); if ((n === 'src' || n === 'srcdoc' || n === 'sandbox' || n === 'name') && (this.localName === 'iframe' || this.localName === 'frame') && this.isConnected) $.frame(5, this[ID]); if (shadowCount > 0 && (n === 'slot' || (n === 'name' && this.localName === 'slot'))) _ex.slotAttrChanged(this, n); }
  toggleAttribute(n, f) { const has = _elHasAttr.call(this, n); if (f === undefined ? !has : f) { if (!has) _elSetAttr.call(this, n, ''); return true; } _elRemAttr.call(this, n); return false; }
  getAttributeNS(x, n) { return $.hyd(4, this[ID], x == null ? '' : String(x), String(n)); }
  hasAttributeNS(x, n) { return $.hyd(5, this[ID], x == null ? '' : String(x), String(n)); }
  setAttributeNS(x, n, v) { const ns = x == null ? '' : String(x), qn = String(n), vs = String(v), loc = ns && qn.includes(':') ? qn.slice(qn.indexOf(':') + 1) : qn, watch = hasObs || (ceActive && _plat.ceWatch(this[ID], loc)), old = watch ? $.hyd(4, this[ID], ns, loc) : null, rc = $.hyd(6, this[ID], ns, qn, vs); if (rc === -1) throw new DOMException(`'${qn}' is not a valid attribute name.`, 'InvalidCharacterError'); if (rc === -2) throw new DOMException(`The namespace URI provided ('${ns}') is not valid for the qualified name provided ('${qn}').`, 'NamespaceError'); if (watch) this._changed(loc, old, vs); }
  removeAttributeNS(x, n) { const ns = x == null ? '' : String(x), loc = String(n), old = $.hyd(7, this[ID], ns, loc); if (old !== null && (hasObs || (ceActive && _plat.ceWatch(this[ID], loc)))) this._changed(loc, old, null); }
  getAttributeNames() { return $.attrs(this[ID]).filter((x, i) => i % 2 === 0); } getAttributeNode(n) { return this.hasAttribute(n) ? new (getExtras().Attr)(this, this._k(n)) : null; }
  setAttributeNode(a) { return getExtras().setAttrNode(this, a); }
  setAttributeNodeNS(a) { return getExtras().setAttrNode(this, a); }
  removeAttributeNode(a) { return getExtras().removeAttrNode(this, a); }
  get attributes() { return cache(this, '_am', () => getExtras().makeAttrsMap(this)); }
  get id() { return _elGetAttr.call(this, 'id') || ''; } set id(v) { _elSetAttr.call(this, 'id', v); }
  get className() { return _elGetAttr.call(this, 'class') || ''; } set className(v) { _elSetAttr.call(this, 'class', v); }
  get classList() { return cache(this, '_cl', () => new DOMTokenList(this, 'class')); } set classList(v) { this.className = v; }
  get slot() { return _elGetAttr.call(this, 'slot') || ''; } set slot(v) { _elSetAttr.call(this, 'slot', v); } get assignedSlot() { return shadowCount > 0 ? _ex.assignedSlot(this) : null; }
  get part() { return cache(this, '_pt', () => new DOMTokenList(this, 'part')); } set part(v) { this.setAttribute('part', str(v)); }
  get innerHTML() { return $.html(this[ID], false); }
  set innerHTML(v) { const dis = ceActive && $.within(this[ID], -1); const old = hasObs ? this.childNodes : null; if (dis) { for (let c = $.first(this[ID]); c >= 0; c = $.next(c)) _plat.ceDisconnect(c); } $.setHtml(this[ID], str(v)); if (hasObs) mutated(this, { type: 'childList', addedNodes: this.childNodes, removedNodes: old }); if (ceActive) { if ($.within(this[ID], -1)) _plat.ceConnect(this[ID]); else _plat.ceUpgradeTree(this[ID]); } for (const e of this.querySelectorAll('iframe,frame')) placed(e); if (shadowCount > 0) _ex.notifySlotTree(this); }
  get outerHTML() { return $.html(this[ID], true); }
  set outerHTML(v) { const p = this.parentNode; if (!p) return; if (p.nodeType === 9) throw new DOMException('This element has no parent node or its parent is a Document.', 'NoModificationAllowedError'); const ctx = p.nodeType === 1 ? p : (document.body || document.documentElement || this); const f = wrap($.fragment(ctx[ID], str(v))); this.replaceWith(f); }
  getHTML(o) { return getExtras().getHTML(this, o); }
  insertAdjacentHTML(w, h) { const p = String(w).toLowerCase(); if (p !== 'beforebegin' && p !== 'afterbegin' && p !== 'beforeend' && p !== 'afterend') throw new DOMException('invalid position', 'SyntaxError'); if ((p === 'beforebegin' || p === 'afterend') && (!this.parentNode || this.parentNode.nodeType === 9)) throw new DOMException('The element has no parent.', 'NoModificationAllowedError'); const ctx = (p === 'afterbegin' || p === 'beforeend') ? this : (this.parentNode.nodeType === 1 ? this.parentNode : (document.body || document.documentElement || this)); const f = wrap($.fragment(ctx[ID], String(h))); this._adj(p, f); }
  insertAdjacentElement(w, e) { if (!(e instanceof Element)) throw new TypeError("Failed to execute 'insertAdjacentElement' on 'Element': parameter 2 is not of type 'Element'."); const p = String(w).toLowerCase(); if (p !== 'beforebegin' && p !== 'afterbegin' && p !== 'beforeend' && p !== 'afterend') throw new DOMException('invalid position', 'SyntaxError'); if ((p === 'beforebegin' || p === 'afterend') && !this.parentNode) return null; this._adj(p, e); return e; }
  insertAdjacentText(w, s) { const p = String(w).toLowerCase(); if (p !== 'beforebegin' && p !== 'afterbegin' && p !== 'beforeend' && p !== 'afterend') throw new DOMException('invalid position', 'SyntaxError'); if ((p === 'beforebegin' || p === 'afterend') && !this.parentNode) return; this._adj(p, document.createTextNode(s)); }
  _adj(w, n) { switch (String(w).toLowerCase()) { case 'beforebegin': insert(this.parentNode, n, this); break; case 'afterbegin': insert(this, n, this.firstChild); break; case 'beforeend': insert(this, n, null); break; case 'afterend': insert(this.parentNode, n, this.nextSibling); break; default: throw new DOMException('invalid position', 'SyntaxError'); } }
  matches(s) { const r = $.matches(this[ID], String(s)); if (r === null) throw new DOMException(`'${s}' is not a valid selector.`, 'SyntaxError'); return r; }
  closest(s) { for (let e = this; e; e = e.parentElement) if (e.matches(s)) return e; return null; }
  webkitMatchesSelector(s) { return this.matches(s); }
  getBoundingClientRect() { if (_animActive) _plat.tickAnims(); const b = $.layoutRect(this[ID]); return b ? mkRect(b[0], b[1], b[2], b[3]) : rect(); } getClientRects() { if (_animActive) _plat.tickAnims(); const b = $.layoutRect(this[ID]); return b ? [mkRect(b[0], b[1], b[2], b[3])] : []; }
  scrollIntoView(arg) {
    let bm = 0, im = 0;
    if (arg === true) { bm = 1; im = 0; }
    else if (arg === false) { bm = 3; im = 0; }
    else if (arg && typeof arg === 'object') {
      const m = v => v === 'start' ? 1 : v === 'center' ? 2 : v === 'end' ? 3 : 0;
      bm = m(arg.block); im = m(arg.inline);
    }
    const r = $.actOp(5, 2, this[ID], bm, im);
    if (!r) return;
    if (r === -1) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); }
    else if (Array.isArray(r)) { for (const sid of r) { if (sid === -1) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); } else { const el = wrap(sid); if (el) fire(el, new Event('scroll')); } } }
    if (_ex) _ex.onScroll();
  }
  scroll(a, b) { this.scrollTo(a, b); }
  scrollTo(a, b) { const x = typeof a === 'object' && a ? Number(a.left ?? this.scrollLeft) : Number(a ?? 0), y = typeof a === 'object' && a ? Number(a.top ?? this.scrollTop) : Number(b ?? 0); this.scrollLeft = x; this.scrollTop = y; }
  scrollBy(a, b) { const dx = typeof a === 'object' && a ? Number(a.left ?? 0) : Number(a ?? 0), dy = typeof a === 'object' && a ? Number(a.top ?? 0) : Number(b ?? 0); this.scrollTo(this.scrollLeft + dx, this.scrollTop + dy); }
  get shadowRoot() {
    if (this._sr) return this._sr.mode === 'closed' ? null : this._sr;
    const sid = $.plat(18, this[ID], 1);
    if (sid < 0) return null;
    let f = nodes.get(sid);
    if (!f) {
      f = makeNode(ShadowRoot.prototype, sid);
      def(f, { host: this, mode: 'open', delegatesFocus: false, slotAssignment: 'named', serializable: $.text(sid) === 's' });
      shadowCount++;
    }
    def(this, { _sr: f });
    return f;
  }
  attachShadow(o) { return getExtras().attachShadow(this, o); }
  attachInternals() { return getPlat().attachInternals(this); }
  animate(kf, opts) { _animActive = true; return getPlat().elAnimate(this, kf, opts); } getAnimations(opts) { if (!_animActive && !$.plat(460, 2)) return []; _animActive = true; return getPlat().getAnims(this, opts); }
  setPointerCapture() {} releasePointerCapture() {} hasPointerCapture() { return false; }
  checkVisibility(o) { const vis = o && o.checkVisibilityCSS !== undefined ? !!o.checkVisibilityCSS : (o && o.visibilityProperty !== undefined ? !!o.visibilityProperty : true); return $.checkVisibility(this[ID], !!(o && (o.checkOpacity || o.opacityProperty)), vis); }
  isObscured() { return $.isObscured(this[ID]); }
}
const _elGetAttr = Element.prototype.getAttribute, _elSetAttr = Element.prototype.setAttribute, _elRemAttr = Element.prototype.removeAttribute, _elHasAttr = Element.prototype.hasAttribute, _elToggleAttr = Element.prototype.toggleAttribute, _elAttrNames = Element.prototype.getAttributeNames;
for (const [prop, attr] of [
  ['ariaLabelledByElements', 'aria-labelledby'],
  ['ariaDescribedByElements', 'aria-describedby'],
  ['ariaControlsElements', 'aria-controls'],
  ['ariaOwnsElements', 'aria-owns'],
  ['ariaDetailsElements', 'aria-details'],
  ['ariaErrorMessageElements', 'aria-errormessage'],
  ['ariaFlowToElements', 'aria-flowto'],
]) Object.defineProperty(Element.prototype, prop, {
  get() {
    if (this._ariaRefs && (attr in this._ariaRefs)) {
      const list = this._ariaRefs[attr];
      return list ? list.filter(x => x && x.isConnected) : null;
    }
    const raw = _elGetAttr.call(this, attr);
    if (raw === null) return null;
    const root = this.getRootNode ? this.getRootNode() : document;
    const out = [];
    for (const id of raw.split(/[ \t\n\f\r]+/)) {
      if (!id) continue;
      const hit = root && root.getElementById ? root.getElementById(id) : document.getElementById(id);
      if (hit) out.push(hit);
    }
    return out;
  },
  set(v) {
    if (!this._ariaRefs) def(this, { _ariaRefs: Object.create(null) });
    if (v === null || v === undefined) {
      delete this._ariaRefs[attr];
      _elRemAttr.call(this, attr);
      return;
    }
    const arr = Array.from(v).filter(x => x instanceof Element);
    this._ariaRefs[attr] = arr;
    _elSetAttr.call(this, attr, '');
  },
  configurable: true,
  enumerable: true,
});
Object.defineProperty(Element.prototype, 'ariaActiveDescendantElement', {
  get() {
    if (this._ariaRefs && ('aria-activedescendant' in this._ariaRefs)) {
      const el = this._ariaRefs['aria-activedescendant'];
      return el && el.isConnected ? el : null;
    }
    const id = _elGetAttr.call(this, 'aria-activedescendant');
    if (!id) return null;
    const root = this.getRootNode ? this.getRootNode() : document;
    return (root && root.getElementById ? root.getElementById(id) : document.getElementById(id)) || null;
  },
  set(v) {
    if (!this._ariaRefs) def(this, { _ariaRefs: Object.create(null) });
    if (v === null || v === undefined) {
      delete this._ariaRefs['aria-activedescendant'];
      _elRemAttr.call(this, 'aria-activedescendant');
      return;
    }
    if (v instanceof Element) {
      this._ariaRefs['aria-activedescendant'] = v;
      _elSetAttr.call(this, 'aria-activedescendant', '');
    }
  },
  configurable: true,
  enumerable: true,
});
for (const [i, n] of ['clientWidth', 'clientHeight', 'clientTop', 'clientLeft', 'scrollWidth', 'scrollHeight'].entries()) Object.defineProperty(Element.prototype, n, { get() { return $.layoutMetric(this[ID], i + 4); }, configurable: true });
Object.defineProperty(Element.prototype, 'scrollTop', { get() { return this === document.documentElement ? $.actOp(1, 1) : $.actOp(10, 0, this[ID], 1); }, set(v) { const n = Number(v) || 0; if (this === document.documentElement) { if ($.actOp(5, 0, $.actOp(1, 0), n)) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); } } else if ($.actOp(10, 1, this[ID], $.actOp(10, 0, this[ID], 0), n)) { fire(this, new Event('scroll')); } }, configurable: true });
Object.defineProperty(Element.prototype, 'scrollLeft', { get() { return this === document.documentElement ? $.actOp(1, 0) : $.actOp(10, 0, this[ID], 0); }, set(v) { const n = Number(v) || 0; if (this === document.documentElement) { if ($.actOp(5, 0, n, $.actOp(1, 1))) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); } } else if ($.actOp(10, 1, this[ID], n, $.actOp(10, 0, this[ID], 1))) { fire(this, new Event('scroll')); } }, configurable: true });
def(Element.prototype, childNode); def(Element.prototype, parentNode);
const inline = (e, n, code) => {
  if (code === null) {
    if (e[RAW_ON]) delete e[RAW_ON][n];
    e['on' + n] = null;
    return;
  }
  if (!e[RAW_ON]) Object.defineProperty(e, RAW_ON, { value: Object.create(null), writable: true, configurable: true });
  if (!e[HANDLERS]) Object.defineProperty(e, HANDLERS, { value: {}, writable: true, configurable: true });
  const h = e[HANDLERS], fresh = !(n in h);
  h[n] = null;
  e[RAW_ON][n] = String(code);
  if (fresh) e.addEventListener(n, function (ev) {
    let g = h[n];
    if (!g && this[RAW_ON] && (n in this[RAW_ON])) g = compileRaw(this, n);
    if (!g) return;
    const r = n === 'error' && this === W ? g.call(this, ev.message, ev.filename, ev.lineno, ev.colno, ev.error) : g.call(this, ev);
    if (r === false) ev.preventDefault();
  });
};
const upgrade = n => {
  const attrs = $.attrs(n[ID]);
  for (let i = 0; i < attrs.length; i += 2) {
    const a = attrs[i];
    if (a.length > 2 && a[0] === 'o' && a[1] === 'n' && EVENTS_SET.has(a.slice(2))) inline(n, a.slice(2), attrs[i + 1]);
  }
  if (ceActive && $.within(n[ID], -1)) _plat.ceUpgradeOne(n);
};
let RS = Object.create(null), RB = Object.create(null), RU = Object.create(null);
const reflect = (C, strs, bools = [], nums = []) => {
  for (const k of strs) { const a = { htmlFor: 'for', className: 'class', httpEquiv: 'http-equiv', acceptCharset: 'accept-charset', tabIndex: 'tabindex' }[k] || k.toLowerCase(); Object.defineProperty(C.prototype, k, RS[a] || (RS[a] = { get() { return _elGetAttr.call(this, a) || ''; }, set(v) { _elSetAttr.call(this, a, v); }, configurable: true, enumerable: true })); }
  for (const k of bools) Object.defineProperty(C.prototype, k, RB[k] || (RB[k] = { get() { return _elHasAttr.call(this, k); }, set(v) { if (v) _elSetAttr.call(this, k, ''); else _elRemAttr.call(this, k); }, configurable: true, enumerable: true }));
  for (const [k, d] of nums) Object.defineProperty(C.prototype, k, { get() { const n = parseInt(_elGetAttr.call(this, k), 10); return isNaN(n) ? d : n; }, set(v) { _elSetAttr.call(this, k, v); }, configurable: true, enumerable: true });
};
const urls = (C, names) => { for (const k of names) Object.defineProperty(C.prototype, k, RU[k] || (RU[k] = { get() { const v = _elGetAttr.call(this, k); if (v === null) return ''; try { return new _URL(v, (this.ownerDocument || document).baseURI).href; } catch { return v; } }, set(v) { _elSetAttr.call(this, k, v); }, configurable: true, enumerable: true })); };
let focused = null, _selCtrl = null;
const focusTo = (e, quiet) => {
  if (focused === e) {
    if (!quiet && e && e[ID] !== undefined) $.actOp(9, 1, e[ID]);
    return;
  }
  const old = focused; focused = e;
  $.actOp(9, quiet ? 5 : 1, e && e[ID] !== undefined ? e[ID] : -1);
  if (old) { fire(old, new FocusEvent('blur', { relatedTarget: e })); fire(old, new FocusEvent('focusout', { bubbles: true, relatedTarget: e })); }
  if (e) { fire(e, new FocusEvent('focus', { relatedTarget: old })); fire(e, new FocusEvent('focusin', { bubbles: true, relatedTarget: old })); }
};
const _getCtrlSelText = () => {
  const c = _selCtrl && _selCtrl.isConnected ? _selCtrl : (focused && focused.isConnected && (focused.localName === 'input' || focused.localName === 'textarea') ? focused : null);
  if (!c || (c.localName !== 'input' && c.localName !== 'textarea')) return '';
  if (c._ss === undefined || c._se === undefined || c._se <= c._ss) return '';
  return String(c.value || '').slice(c._ss, c._se);
};
const _isLabelable = el => {
  if (!el || el.nodeType !== 1) return false;
  const ln = el.localName;
  if (ln === 'input') return el.type !== 'hidden';
  if (ln === 'button' || ln === 'meter' || ln === 'output' || ln === 'progress' || ln === 'select' || ln === 'textarea') return true;
  return !!(el.constructor && el.constructor.formAssociated);
};
const _labelsOf = el => {
  if (!_isLabelable(el)) return null;
  const root = el.getRootNode();
  if (!root || !root.querySelectorAll) return listOf([]);
  const out = [];
  for (const l of root.querySelectorAll('label')) if (l.control === el) out.push(l);
  return listOf(out);
};
const datasetOf = e => { const key = k => 'data-' + dash(k); return cache(e, '_ds', () => new Proxy({}, { get: (t, k) => typeof k === 'symbol' ? undefined : _elGetAttr.call(e, key(k)) ?? undefined, set: (t, k, v) => { _elSetAttr.call(e, key(k), v); return true; }, has: (t, k) => typeof k === 'string' && _elHasAttr.call(e, key(k)), deleteProperty: (t, k) => { _elRemAttr.call(e, key(k)); return true; }, ownKeys: () => _elAttrNames.call(e).filter(n => n.startsWith('data-')).map(n => camel(n.slice(5))), getOwnPropertyDescriptor: (t, k) => { const v = _elGetAttr.call(e, key(k)); return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; } })); };
class HTMLElement extends Element {
  constructor() { super(); if (ceActive) { const r = _plat.ceNew(new.target); if (r) return r; } illegal(); }
  get style() { return cache(this, '_st', () => styleOf(this)); } set style(v) { _elSetAttr.call(this, 'style', v); }
  get dataset() { return datasetOf(this); }
  get innerText() { return $.innerText(this[ID]); } set innerText(v) { this.textContent = v; }
  get outerText() { return this.innerText; }
  get hidden() { return this.hasAttribute('hidden'); } set hidden(v) { this.toggleAttribute('hidden', !!v); }
  get tabIndex() { const n = parseInt(this.getAttribute('tabindex'), 10); return isNaN(n) ? (/^(a|button|input|select|textarea)$/.test(this.localName) ? 0 : -1) : n; } set tabIndex(v) { this.setAttribute('tabindex', v); }
  get isContentEditable() { const e = this.closest('[contenteditable]'); return !!e && e.getAttribute('contenteditable') !== 'false'; }
  get offsetParent() { return wrap($.offsetParent(this[ID])); }
  get popover() { const v = this.getAttribute('popover'); if (v === null) return null; const s = v.toLowerCase(); return s === '' || s === 'auto' ? 'auto' : 'manual'; }
  set popover(v) { if (v === null) this.removeAttribute('popover'); else this.setAttribute('popover', String(v)); }
  showPopover(o) { getExtras().popoverShow(this, o); }
  hidePopover() { getExtras().popoverHide(this); }
  togglePopover(f) { return getExtras().popoverToggle(this, f); }
  focus() {
    const ln = this.localName;
    const ok = this.isConnected && !this.disabled && (this.hasAttribute('tabindex') || this.isContentEditable || ((ln === 'a' || ln === 'area') && this.hasAttribute('href')) || /^(button|input|select|textarea|iframe|summary)$/.test(ln));
    if (ok) focusTo(this);
  } blur() { if (focused === this) focusTo(null); }
  click() { if (this.disabled) return; activate(this, new PointerEvent('click', { bubbles: true, cancelable: true, composed: true, view: W, detail: 1 })); }
}
for (const [i, n] of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft'].entries()) Object.defineProperty(HTMLElement.prototype, n, { get() { return $.layoutMetric(this[ID], i); }, configurable: true });
reflect(HTMLElement, ['title', 'lang', 'dir', 'accessKey', 'contentEditable', 'nonce', 'role'], ['autofocus', 'inert']);
handlers(HTMLElement.prototype, EVENTS);
class SVGAnimatedString {
  constructor(e) { def(this, { _e: e || null }); }
  get baseVal() { return this._e ? _elGetAttr.call(this._e, 'class') || '' : ''; }
  set baseVal(v) { if (this._e) _elSetAttr.call(this._e, 'class', v); }
  get animVal() { return this.baseVal; }
}
class SVGElement extends Element { get style() { return cache(this, '_st', () => styleOf(this)); } set style(v) { _elSetAttr.call(this, 'style', v); } get dataset() { return datasetOf(this); } get className() { return new SVGAnimatedString(this); } get ownerSVGElement() { return this.parentElement && this.parentElement.closest('svg'); } getBBox() { return rect(); } focus() { focusTo(this); } blur() {} }
handlers(SVGElement.prototype, EVENTS);
class HTMLUnknownElement extends HTMLElement {}
const TAGS = {};
const tag = (name, C, ...tags) => { Object.defineProperty(C, 'name', { value: name }); expose({ [name]: C }); for (const t of tags) TAGS[t] = C; return C; };
for (const t of 'abbr address article aside b bdi bdo cite code dd dfn dt em figcaption figure footer header hgroup i kbd main mark nav noscript rp rt ruby s samp section small strong sub summary sup u var wbr search center font'.split(' ')) TAGS[t] = HTMLElement;
for (const [n, ...t] of [['HTMLDivElement', 'div'], ['HTMLSpanElement', 'span'], ['HTMLParagraphElement', 'p'], ['HTMLHeadingElement', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'], ['HTMLUListElement', 'ul'], ['HTMLOListElement', 'ol'], ['HTMLLIElement', 'li'], ['HTMLDListElement', 'dl'], ['HTMLBRElement', 'br'], ['HTMLHRElement', 'hr'], ['HTMLPreElement', 'pre', 'listing'], ['HTMLQuoteElement', 'blockquote', 'q'], ['HTMLBodyElement', 'body'], ['HTMLHeadElement', 'head'], ['HTMLHtmlElement', 'html'], ['HTMLTitleElement', 'title'], ['HTMLTableCaptionElement', 'caption'], ['HTMLTableColElement', 'col', 'colgroup'], ['HTMLPictureElement', 'picture'], ['HTMLMapElement', 'map'], ['HTMLDataListElement', 'datalist'], ['HTMLModElement', 'ins', 'del'], ['HTMLMenuElement', 'menu']]) tag(n, class extends HTMLElement {}, ...t);
tag('HTMLSlotElement', class extends HTMLElement {
  get name() { return this.getAttribute('name') || ''; }
  set name(v) { this.setAttribute('name', v); }
  assignedNodes(o) { return shadowCount > 0 ? _ex.slotAssigned(this, o) : (o && o.flatten ? [...this.childNodes] : []); }
  assignedElements(o) { return this.assignedNodes(o).filter(n => n instanceof Element); }
}, 'slot');
def(TAGS.title.prototype, { get text() { return this.textContent; }, set text(v) { this.textContent = v; } });
handlers(TAGS.body.prototype, ['hashchange', 'popstate', 'beforeunload', 'unload', 'message', 'storage']);

const urlParts = C => { for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin', 'username', 'password']) Object.defineProperty(C.prototype, k, { get() { try { return new _URL(this.href)[k]; } catch { return ''; } }, set(v) { try { const u = new _URL(this.href); u[k] = v; this.href = u.href; } catch {} }, configurable: true }); };
const HTMLAnchorElement = tag('HTMLAnchorElement', class extends HTMLElement { toString() { return this.href; } get text() { return this.textContent; } get relList() { return new DOMTokenList(this, 'rel'); } }, 'a');
reflect(HTMLAnchorElement, ['target', 'rel', 'download', 'hreflang', 'type', 'ping', 'referrerPolicy']); urls(HTMLAnchorElement, ['href']); urlParts(HTMLAnchorElement);
reflect(tag('HTMLAreaElement', class extends HTMLElement {}, 'area'), ['alt', 'coords', 'shape', 'target']); urls(TAGS.area, ['href']);
const pickSrcset = (ss, base, dpr) => {
  if (!ss) return '';
  const cands = [];
  for (const part of String(ss).split(',')) {
    const t = part.trim(); if (!t) continue;
    const m = /^(\S+)(?:\s+([\d.]+)(x|w))?/.exec(t);
    if (!m) continue;
    const d = m[2] ? (m[3] === 'w' ? Number(m[2]) / 300 : Number(m[2])) : 1;
    cands.push([m[1], Number.isFinite(d) && d > 0 ? d : 1]);
  }
  if (!cands.length) return '';
  cands.sort((a, b) => a[1] - b[1]);
  let chosen = cands[cands.length - 1][0];
  for (const c of cands) if (c[1] >= dpr) { chosen = c[0]; break; }
  try { return new _URL(chosen, base).href; } catch { return chosen; }
};
const HTMLImageElement = tag('HTMLImageElement', class extends HTMLElement {
  get complete() { const m = $.plat(448, this[ID]); return m ? m[2] !== 0 : true; }
  get naturalWidth() { const m = $.plat(448, this[ID]); return m ? m[0] : 0; }
  get naturalHeight() { const m = $.plat(448, this[ID]); return m ? m[1] : 0; }
  get width() { if (this.hasAttribute('width')) return parseInt(this.getAttribute('width'), 10) || 0; const r = $.layoutRect(this[ID]); return r ? Math.round(r[2]) : this.naturalWidth; }
  set width(v) { this.setAttribute('width', String(v)); }
  get height() { if (this.hasAttribute('height')) return parseInt(this.getAttribute('height'), 10) || 0; const r = $.layoutRect(this[ID]); return r ? Math.round(r[3]) : this.naturalHeight; }
  set height(v) { this.setAttribute('height', String(v)); }
  get currentSrc() {
    const base = (this.ownerDocument || document).baseURI, dpr = W.devicePixelRatio || 1;
    const p = this.parentElement;
    if (p && p.localName === 'picture') {
      for (let c = p.firstElementChild; c; c = c.nextElementSibling) {
        if (c === this) break;
        if (c.localName !== 'source') continue;
        const mq = c.getAttribute('media');
        if (mq && W.matchMedia && !W.matchMedia(mq).matches) continue;
        const u = pickSrcset(c.getAttribute('srcset'), base, dpr);
        if (u) return u;
      }
    }
    const u = pickSrcset(this.getAttribute('srcset'), base, dpr);
    return u || this.src;
  }
  get src() { const v = _elGetAttr.call(this, 'src'); if (v === null) return ''; try { return new _URL(v, (this.ownerDocument || document).baseURI).href; } catch { return v; } }
  set src(v) {
    const s = str(v); _elSetAttr.call(this, 'src', s);
    if (s) {
      let resolved = s;
      try { resolved = new _URL(s, (this.ownerDocument || document).baseURI).href; } catch {}
      $.plat(454, this[ID], resolved);
    }
  }
  decode() { return Promise.resolve(); }
}, 'img');
reflect(HTMLImageElement, ['alt', 'srcset', 'sizes', 'crossOrigin', 'loading', 'decoding', 'useMap'], ['isMap'], []);
expose({ Image: function Image(w, h) { const i = document.createElement('img'); if (w !== undefined) i.width = w; if (h !== undefined) i.height = h; return i; } });
let FORM_DESC = { get() { const f = this.getAttribute('form'); return f ? (this.ownerDocument || document).getElementById(f) : this.closest('form'); }, configurable: true };
const formControl = C => Object.defineProperty(C.prototype, 'form', FORM_DESC);
class ValidityState {
  constructor(v) { def(this, { _v: v || {} }); }
  get valid() { return !!this._v.valid; }
  get valueMissing() { return !!this._v.valueMissing; }
  get typeMismatch() { return !!this._v.typeMismatch; }
  get patternMismatch() { return !!this._v.patternMismatch; }
  get customError() { return !!this._v.customError; }
  get badInput() { return !!this._v.badInput; }
  get rangeOverflow() { return !!this._v.rangeOverflow; }
  get rangeUnderflow() { return !!this._v.rangeUnderflow; }
  get stepMismatch() { return !!this._v.stepMismatch; }
  get tooLong() { return !!this._v.tooLong; }
  get tooShort() { return !!this._v.tooShort; }
  get [Symbol.toStringTag]() { return 'ValidityState'; }
}
let VAL_PROPS = {
  get willValidate() {
    if (this.disabled || this.readOnly) return false;
    if (this.localName === 'button') return false;
    if (this.localName === 'input' && /^(hidden|submit|button|reset|image)$/.test(this.type)) return false;
    let p = this.parentElement;
    while (p) { if (p.localName === 'fieldset' && p.hasAttribute('disabled')) return false; p = p.parentElement; }
    return true;
  },
  get validationMessage() {
    if (this._msg) return this._msg;
    if (!this.willValidate) return '';
    const st = this.validity;
    if (st.valid) return '';
    if (st.valueMissing) return this.localName === 'select' ? 'Please select an item in the list.' : (this.type === 'checkbox' ? 'Please check this box if you want to proceed.' : 'Please fill out this field.');
    if (st.badInput) return 'Please enter a number.';
    if (st.typeMismatch) return this.type === 'email' ? 'Please enter an email address.' : (this.type === 'url' ? 'Please enter a URL.' : 'Please enter a valid value.');
    if (st.rangeUnderflow) return `Value must be greater than or equal to ${this.getAttribute('min')}.`;
    if (st.rangeOverflow) return `Value must be less than or equal to ${this.getAttribute('max')}.`;
    if (st.tooShort) return `Please lengthen this text to ${this.getAttribute('minlength')} characters or more (you are currently using ${String(this.value ?? '').length} characters).`;
    if (st.tooLong) return `Please shorten this text to ${this.getAttribute('maxlength')} characters or less (you are currently using ${String(this.value ?? '').length} characters).`;
    if (st.patternMismatch) return 'Please match the requested format.';
    return 'Please fill out this field.';
  },
  setCustomValidity(m) { def(this, { _msg: String(m) }); },
  checkValidity() {
    if (!this.willValidate) return true;
    const t = this.type || '';
    if (!this._msg && !this._badNum && t !== 'email' && t !== 'url' && !this.hasAttribute('required') && !this.hasAttribute('pattern') && !this.hasAttribute('minlength') && !this.hasAttribute('maxlength') && !this.hasAttribute('min') && !this.hasAttribute('max')) return true;
    const ok = this.validity.valid;
    if (!ok) fire(this, new Event('invalid', { cancelable: true }));
    return ok;
  },
  reportValidity() { return this.checkValidity(); },
  get validity() {
    const wv = this.willValidate;
    const v = String(this.value ?? ''), t = this.type || '';
    const bi = wv && t === 'number' && !!this._badNum;
    const r = wv && !bi && this.hasAttribute('required') && (t === 'checkbox' ? !this.checked : t === 'radio' ? !this._group().some(x => x.checked) : v === '');
    const bad = wv && v !== '' && (t === 'email' ? !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(v) : t === 'url' ? !_URL.canParse(v) : false);
    let ru = false, ro = false;
    if (wv && (t === 'number' || t === 'range') && v !== '' && !bi) {
      const nv = Number(v);
      if (Number.isFinite(nv)) {
        const mn = this.getAttribute('min'), mx = this.getAttribute('max');
        if (mn !== null && mn !== '' && Number.isFinite(Number(mn)) && nv < Number(mn)) ru = true;
        if (mx !== null && mx !== '' && Number.isFinite(Number(mx)) && nv > Number(mx)) ro = true;
      }
    }
    let ts = false, tl = false;
    const isText = this.localName === 'textarea' || (this.localName === 'input' && /^(text|search|url|tel|email|password)$/.test(t));
    if (wv && isText && v !== '') {
      const minL = parseInt(this.getAttribute('minlength'), 10);
      if (Number.isFinite(minL) && minL >= 0 && v.length < minL) ts = true;
      const maxL = parseInt(this.getAttribute('maxlength'), 10);
      if (Number.isFinite(maxL) && maxL >= 0 && v.length > maxL) tl = true;
    }
    let pm = false;
    const p = this.getAttribute('pattern');
    if (wv && p !== null && p !== '' && v !== '') {
      try { pm = !new RegExp(`^(?:${p})$`).test(v); } catch {}
    }
    const s = !!this._msg;
    return new ValidityState({ valid: !r && !bad && !pm && !s && !bi && !ru && !ro && !ts && !tl, valueMissing: r, typeMismatch: bad, patternMismatch: pm, customError: s, badInput: bi, rangeOverflow: ro, rangeUnderflow: ru, stepMismatch: false, tooLong: tl, tooShort: ts });
  },
  get labels() { return _labelsOf(this); }
};
const validity = C => def(C.prototype, VAL_PROPS);
let RO_DESC = { get() { return this.hasAttribute('readonly'); }, set(v) { this.toggleAttribute('readonly', !!v); }, configurable: true };
const HTMLInputElement = tag('HTMLInputElement', class extends HTMLElement {
  get type() { const t = (this.getAttribute('type') || 'text').toLowerCase(); return /^(hidden|text|search|tel|url|email|password|date|month|week|time|datetime-local|number|range|color|checkbox|radio|file|submit|image|reset|button)$/.test(t) ? t : 'text'; } set type(v) { this.setAttribute('type', v); }
  get value() { const t = this.type; if (t === 'checkbox' || t === 'radio') return this.getAttribute('value') ?? 'on'; if (/^(hidden|submit|image|reset|button)$/.test(t)) return this.getAttribute('value') || ''; if (t === 'file') return this._fl && this._fl.length > 0 ? 'C:\\fakepath\\' + this._fl[0].name : ''; return $.value(this[ID]) ?? (this.getAttribute('value') || ''); }
  set value(v) {
    v = str(v);
    if (this._badNum) def(this, { _badNum: false });
    const t = this.type;
    if (/^(checkbox|radio|hidden|submit|image|reset|button)$/.test(t)) this.setAttribute('value', v);
    else if (t === 'file') { if (v === '') def(this, { _fl: getExtras().makeFileList([]) }); }
    else {
      let clean = v.replace(/[\r\n]/g, '');
      if (t === 'number' && clean !== '' && isNaN(Number(clean))) clean = '';
      else if (t === 'color' && /^#[0-9a-fA-F]{6}$/.test(clean)) clean = clean.toLowerCase();
      else if (t === 'datetime-local') clean = clean.replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):00(?:\.000)?$/, '$1');
      $.setValue(this[ID], clean);
    }
  }
  get checked() { return $.checked(this[ID]); } set checked(v) { if (v && this.type === 'radio') for (const r of this._group()) if (r !== this) $.setChecked(r[ID], false); $.setChecked(this[ID], !!v); }
  _group() { const n = this.name; if (!n) return [this]; const root = this.form || this.getRootNode(); return [...root.querySelectorAll('input')].filter(r => r.type === 'radio' && r.name === n && r.form === this.form); }
  get defaultValue() { return this.getAttribute('value') || ''; } set defaultValue(v) { this.setAttribute('value', v); }
  get defaultChecked() { return this.hasAttribute('checked'); } set defaultChecked(v) { this.toggleAttribute('checked', !!v); }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); } set valueAsNumber(v) { const n = Number(v); this.value = Number.isNaN(n) ? '' : String(n); }
  get files() { return this._fl || getExtras().makeFileList([]); }
  set files(v) { const FL = getExtras().FileList; if (v !== null && !(v instanceof FL)) throw new TypeError("Failed to set the 'files' property on 'HTMLInputElement': Failed to convert value to 'FileList'."); def(this, { _fl: v || getExtras().makeFileList([]) }); }
  get list() { return document.getElementById(this.getAttribute('list')); }
  get selectionStart() { return this._ss ?? this.value.length; } set selectionStart(v) { def(this, { _ss: v }); _selCtrl = this; } get selectionEnd() { return this._se ?? this.value.length; } set selectionEnd(v) { def(this, { _se: v }); _selCtrl = this; }
  setSelectionRange(a, b) { const len = this.value.length; const s = Math.max(0, Math.min(len, Number(a) || 0)), e = Math.max(s, Math.min(len, Number(b) || 0)); def(this, { _ss: s, _se: e }); _selCtrl = this; if (_ex) _ex.getSelection().removeAllRanges(); }
  select() { def(this, { _ss: 0, _se: this.value.length }); _selCtrl = this; if (_ex) _ex.getSelection().removeAllRanges(); }
  showPicker() {
    if (this.type !== 'file') return;
    if (!$.actOp(13, 0)) throw new DOMException("Failed to execute 'showPicker' on 'HTMLInputElement': HTMLInputElement::showPicker() requires a user gesture.", 'NotAllowedError');
    $.actOp(11, this[ID], (this.multiple || this.hasAttribute('webkitdirectory')) ? 1 : 0);
  }
}, 'input');
reflect(HTMLInputElement, ['name', 'placeholder', 'autocomplete', 'min', 'max', 'step', 'pattern', 'accept', 'alt', 'formAction', 'formMethod', 'inputMode'], ['disabled', 'required', 'multiple', 'indeterminate', 'webkitdirectory'], [['maxLength', -1], ['minLength', -1], ['size', 20]]); urls(HTMLInputElement, ['src']); formControl(HTMLInputElement); validity(HTMLInputElement);
Object.defineProperty(HTMLInputElement.prototype, 'readOnly', RO_DESC);
const HTMLTextAreaElement = tag('HTMLTextAreaElement', class extends HTMLElement { get type() { return 'textarea'; } get value() { return $.value(this[ID]) ?? this.textContent; } set value(v) { $.setValue(this[ID], str(v)); } get defaultValue() { return this.textContent; } set defaultValue(v) { this.textContent = v; } get textLength() { return this.value.length; } get selectionStart() { return this._ss ?? this.value.length; } set selectionStart(v) { def(this, { _ss: v }); _selCtrl = this; } get selectionEnd() { return this._se ?? this.value.length; } set selectionEnd(v) { def(this, { _se: v }); _selCtrl = this; } setSelectionRange(s, e) { const len = this.value.length; const a = Math.max(0, Math.min(len, Number(s) || 0)), b = Math.max(a, Math.min(len, Number(e) || 0)); def(this, { _ss: a, _se: b }); _selCtrl = this; if (_ex) _ex.getSelection().removeAllRanges(); } select() { def(this, { _ss: 0, _se: this.value.length }); _selCtrl = this; if (_ex) _ex.getSelection().removeAllRanges(); } }, 'textarea');
reflect(HTMLTextAreaElement, ['name', 'placeholder', 'autocomplete', 'wrap'], ['disabled', 'required'], [['rows', 2], ['cols', 20], ['maxLength', -1], ['minLength', -1]]); formControl(HTMLTextAreaElement); validity(HTMLTextAreaElement);
Object.defineProperty(HTMLTextAreaElement.prototype, 'readOnly', RO_DESC); RO_DESC = null;
const HTMLOptionElement = tag('HTMLOptionElement', class extends HTMLElement { get value() { return this.getAttribute('value') ?? this.text; } set value(v) { this.setAttribute('value', v); } get text() { return this.textContent.replace(/\s+/g, ' ').trim(); } set text(v) { this.textContent = v; } get label() { return this.getAttribute('label') || this.text; } set label(v) { this.setAttribute('label', v); } get index() { const s = this.closest('select'); return s ? s.options.indexOf(this) : 0; } get form() { const s = this.closest('select'); return s && s.form; }
  get selected() { const s = this.closest('select'); return s && !s.multiple ? s.selectedOptions[0] === this : $.checked(this[ID]); }
  set selected(v) {
    const s = this.closest('select');
    if (s && !s.multiple) {
      if (v) { def(s, { _selNone: false }); for (const o of s.options) $.setChecked(o[ID], false); $.setChecked(this[ID], true); }
      else { $.setChecked(this[ID], false); if (!s.options.some(o => $.checked(o[ID]))) def(s, { _selNone: true }); }
      return;
    }
    $.setChecked(this[ID], !!v);
  }
  get defaultSelected() { return this.hasAttribute('selected'); } set defaultSelected(v) { this.toggleAttribute('selected', !!v); } }, 'option');
reflect(HTMLOptionElement, [], ['disabled']); reflect(tag('HTMLOptGroupElement', class extends HTMLElement {}, 'optgroup'), ['label'], ['disabled']);
expose({ Option: function Option(t = '', v, d, s) { const o = document.createElement('option'); o.text = t; if (v !== undefined) o.value = v; if (d) o.setAttribute('selected', ''); if (s) o.selected = true; return o; } });
const HTMLSelectElement = tag('HTMLSelectElement', class extends HTMLElement { get options() { return this.querySelectorAll('option'); } get type() { return this.multiple ? 'select-multiple' : 'select-one'; } get length() { return this.options.length; }
  get selectedOptions() {
    const all = this.options, on = all.filter(o => $.checked(o[ID]));
    if (this.multiple) return listOf(on);
    if (on.length > 0) return listOf([on[on.length - 1]]);
    if (this._selNone || this.size > 1) return listOf([]);
    const one = all.find(o => !o.disabled);
    return listOf(one ? [one] : []);
  }
  get selectedIndex() { const o = this.selectedOptions[0]; return o ? this.options.indexOf(o) : -1; }
  set selectedIndex(i) { const idx = Math.trunc(Number(i)); const all = this.options; def(this, { _selNone: idx < 0 || idx >= all.length }); all.forEach((o, k) => $.setChecked(o[ID], k === idx)); }
  get value() { const o = this.selectedOptions[0]; return o ? o.value : ''; }
  set value(v) { const all = this.options, hit = all.find(o => o.value === String(v)); def(this, { _selNone: !hit }); all.forEach(o => $.setChecked(o[ID], o === hit)); }
  item(i) { return this.options[i] || null; } add(o, b) { insert(this, o, typeof b === 'number' ? this.options[b] : b || null); } remove(i) { if (i === undefined) childNode.remove.call(this); else if (this.options[i]) this.options[i].remove(); } }, 'select');
reflect(HTMLSelectElement, ['name', 'autocomplete'], ['disabled', 'required', 'multiple'], [['size', 0]]); formControl(HTMLSelectElement); validity(HTMLSelectElement);
let PI_DESC = {
  popoverTargetElement: { configurable: true, enumerable: false,
    get() { if (this._pte !== undefined) return this._pte; const id = this.getAttribute('popovertarget'); if (!id) return null; const r = this.getRootNode(); return r && r.getElementById ? r.getElementById(id) : null; },
    set(v) { if (v !== null && !(v instanceof Element)) throw new TypeError("Failed to set 'popoverTargetElement': value must be an Element or null."); def(this, { _pte: v }); if (v === null) this.removeAttribute('popovertarget'); } },
  popoverTargetAction: { configurable: true, enumerable: false,
    get() { const a = (this.getAttribute('popovertargetaction') || 'toggle').toLowerCase(); return a === 'show' || a === 'hide' ? a : 'toggle'; },
    set(v) { this.setAttribute('popovertargetaction', String(v)); } }
};
const HTMLButtonElement = tag('HTMLButtonElement', class extends HTMLElement { get type() { const t = (this.getAttribute('type') || '').toLowerCase(); return t === 'button' || t === 'reset' ? t : 'submit'; } set type(v) { this.setAttribute('type', v); } }, 'button');
reflect(HTMLButtonElement, ['name', 'value', 'formAction', 'formMethod'], ['disabled']); formControl(HTMLButtonElement); validity(HTMLButtonElement); Object.defineProperties(HTMLButtonElement.prototype, PI_DESC); Object.defineProperties(HTMLInputElement.prototype, PI_DESC); PI_DESC = null;
const HTMLFormElement = tag('HTMLFormElement', class extends HTMLElement {
  get elements() {
    const doc = this.ownerDocument || document, root = this.isConnected ? doc : this;
    const base = [...root.querySelectorAll('button,input,select,textarea,fieldset,output')].filter(e => e.form === this && e.type !== 'image');
    if (ceActive) _plat.formElems(this, doc, root, base);
    const l = listOf(base);
    for (const e of l) { const n = e.getAttribute('name') || e.id; if (n && !(n in l)) def(l, { [n]: e }); }
    return l;
  }
  get length() { return this.elements.length; } get action() { const doc = this.ownerDocument || document, a = this.getAttribute('action'); try { return new _URL(a || doc.URL, doc.baseURI).href; } catch { return a; } } set action(v) { this.setAttribute('action', v); }
  get method() { const m = (this.getAttribute('method') || 'get').toLowerCase(); return m === 'post' || m === 'dialog' ? m : 'get'; } set method(v) { this.setAttribute('method', v); }
  get enctype() { const e = (this.getAttribute('enctype') || '').toLowerCase(); return e === 'multipart/form-data' || e === 'text/plain' ? e : 'application/x-www-form-urlencoded'; } set enctype(v) { this.setAttribute('enctype', v); }
  checkValidity() { let ok = true; for (const e of this.elements) { const v = e[INT] ? e[INT].checkValidity() : (!e.checkValidity || e.checkValidity()); if (!v) ok = false; } return ok; } reportValidity() { return this.checkValidity(); }
  submit() { sendForm(this, null); }
  requestSubmit(b = null) {
    if (!this.noValidate && !(b && b.hasAttribute && b.hasAttribute('formnovalidate'))) {
      const bad = [];
      for (const e of this.elements) {
        const ok = e[INT] ? e[INT].checkValidity() : (!e.checkValidity || e.checkValidity());
        if (!ok) bad.push(e[ID], (e[INT] ? e[INT].validationMessage : e.validationMessage) || 'Please fill out this field.');
      }
      if (bad.length > 0) { $.actOp(4, bad); return; }
    }
    if (fire(this, new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: b }))) sendForm(this, b);
  }
  reset() { if (!fire(this, new Event('reset', { bubbles: true, cancelable: true }))) return; for (const e of this.elements) { if (ceActive && _plat.formReset(e)) continue; $.setValue(e[ID], null); $.setChecked(e[ID], null); if (e.options) for (const o of e.options) $.setChecked(o[ID], null); } }
}, 'form');
reflect(HTMLFormElement, ['name', 'target', 'acceptCharset', 'autocomplete']); Object.defineProperty(HTMLFormElement.prototype, 'noValidate', { get() { return this.hasAttribute('novalidate'); }, set(v) { this.toggleAttribute('novalidate', !!v); }, configurable: true });
const HTMLLabelElement = tag('HTMLLabelElement', class extends HTMLElement {
  get control() {
    if (this.hasAttribute('for')) {
      const f = this.getAttribute('for');
      if (!f) return null;
      const r = this.getRootNode();
      const el = r && r.getElementById ? r.getElementById(f) : null;
      return el && _isLabelable(el) ? el : null;
    }
    const id = this[ID];
    for (let c = $.following(id, id); c >= 0; c = $.following(c, id)) {
      if ($.kind(c) === 1) { const el = wrap(c); if (el && _isLabelable(el)) return el; }
    }
    return null;
  }
  get form() { const c = this.control; return c && c.form; }
}, 'label'); reflect(HTMLLabelElement, ['htmlFor']);
const HTMLFieldSetElement = tag('HTMLFieldSetElement', class extends HTMLElement { get elements() { return this.querySelectorAll('button,input,select,textarea,fieldset,output'); } }, 'fieldset'); reflect(HTMLFieldSetElement, ['name'], ['disabled']); formControl(HTMLFieldSetElement); formControl(tag('HTMLLegendElement', class extends HTMLElement {}, 'legend'));
const HTMLOutputElement = tag('HTMLOutputElement', class extends HTMLElement { get value() { return this.textContent; } set value(v) { this.textContent = v; } }, 'output'); reflect(HTMLOutputElement, ['name']); formControl(HTMLOutputElement); validity(HTMLOutputElement);
const HTMLMeterElement = tag('HTMLMeterElement', class extends HTMLElement { get value() { return Number(this.getAttribute('value')) || 0; } set value(v) { this.setAttribute('value', String(v)); } get min() { return Number(this.getAttribute('min')) || 0; } set min(v) { this.setAttribute('min', String(v)); } get max() { return this.hasAttribute('max') ? Number(this.getAttribute('max')) : 1; } set max(v) { this.setAttribute('max', String(v)); } get labels() { return _labelsOf(this); } }, 'meter');
const HTMLProgressElement = tag('HTMLProgressElement', class extends HTMLElement { get value() { return Number(this.getAttribute('value')) || 0; } set value(v) { this.setAttribute('value', String(v)); } get max() { return this.hasAttribute('max') ? Number(this.getAttribute('max')) : 1; } set max(v) { this.setAttribute('max', String(v)); } get position() { return this.hasAttribute('value') ? this.value / (this.max || 1) : -1; } get labels() { return _labelsOf(this); } }, 'progress');
const HTMLTemplateElement = tag('HTMLTemplateElement', class extends HTMLElement { get content() { return wrap($.content(this[ID])); } }, 'template');
const HTMLScriptElement = tag('HTMLScriptElement', class extends HTMLElement { get text() { return this.textContent; } set text(v) { this.textContent = v; } static supports(t) { return t === 'classic' || t === 'module' || t === 'importmap'; } }, 'script'); reflect(HTMLScriptElement, ['type', 'charset', 'crossOrigin', 'integrity'], ['async', 'defer', 'noModule']); urls(HTMLScriptElement, ['src']);
const HTMLLinkElement = tag('HTMLLinkElement', class extends HTMLElement { get relList() { return new DOMTokenList(this, 'rel'); } get sheet() { if (this._sheet) return this._sheet; const s = getPlat().linkSheetFor(this); if (s) Object.defineProperty(this, '_sheet', { value: s, writable: true, configurable: true }); return s; } }, 'link'); reflect(HTMLLinkElement, ['rel', 'type', 'media', 'as', 'crossOrigin', 'integrity', 'hreflang', 'sizes', 'referrerPolicy', 'imageSrcset', 'imageSizes', 'fetchPriority', 'charset', 'rev', 'target'], ['disabled']); urls(HTMLLinkElement, ['href']);
const HTMLStyleElement = tag('HTMLStyleElement', class extends HTMLElement { get sheet() { return cache(this, '_sheet', () => getPlat().styleSheetFor(this)); } }, 'style'); reflect(HTMLStyleElement, ['media', 'type']);
const HTMLMetaElement = tag('HTMLMetaElement', class extends HTMLElement {}, 'meta'); reflect(HTMLMetaElement, ['name', 'content', 'httpEquiv', 'charset']); reflect(tag('HTMLBaseElement', class extends HTMLElement {}, 'base'), ['target']); urls(TAGS.base, ['href']);
const HTMLIFrameElement = tag('HTMLIFrameElement', class extends HTMLElement {
  get sandbox() { return cache(this, '_sb', () => new DOMTokenList(this, 'sandbox')); }
  set sandbox(v) { this.setAttribute('sandbox', v); }
  get contentWindow() { return getExtras().iframeWin(this); }
  get contentDocument() { return getExtras().iframeDoc(this); }
}, 'iframe'); reflect(HTMLIFrameElement, ['name', 'allow', 'srcdoc', 'width', 'height', 'loading'], ['credentialless']); urls(HTMLIFrameElement, ['src']);
const HTMLFrameElement = tag('HTMLFrameElement', class extends HTMLElement {
  get contentWindow() { return getExtras().iframeWin(this); }
  get contentDocument() { return getExtras().iframeDoc(this); }
}, 'frame'); reflect(HTMLFrameElement, ['name']); urls(HTMLFrameElement, ['src']);
const EMPTY_TR = { length: 0, start() { throw new DOMException('IndexSizeError', 'IndexSizeError'); }, end() { throw new DOMException('IndexSizeError', 'IndexSizeError'); } };
const HTMLMediaElement = class HTMLMediaElement extends HTMLElement {
  play() { def(this, { _paused: false }); return Promise.resolve(); }
  pause() { def(this, { _paused: true }); }
  load() { def(this, { _ct: 0, _paused: true }); }
  canPlayType() { return ''; }
  addTextTrack(kind = 'subtitles', label = '', language = '') {
    const tl = this.textTracks, tr = { kind: String(kind), label: String(label), language: String(language), id: '', mode: 'showing', cues: [], activeCues: [], addCue() {}, removeCue() {} };
    tl._l.push(tr); tl[tl._l.length - 1] = tr;
    return tr;
  }
  get paused() { return this._paused !== undefined ? this._paused : true; }
  get ended() { return false; } get seeking() { return false; }
  get currentTime() { return this._ct || 0; } set currentTime(v) { const n = Number(v); if (Number.isFinite(n) && n >= 0) def(this, { _ct: n }); }
  get duration() { return NaN; }
  get volume() { return this._vol !== undefined ? this._vol : 1; } set volume(v) { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1) throw new DOMException('The volume provided is outside the range [0, 1].', 'IndexSizeError'); def(this, { _vol: n }); }
  get muted() { return this._muted !== undefined ? this._muted : this.hasAttribute('muted'); } set muted(v) { def(this, { _muted: !!v }); }
  get defaultMuted() { return this.hasAttribute('muted'); } set defaultMuted(v) { this.toggleAttribute('muted', !!v); }
  get playbackRate() { return this._pbr !== undefined ? this._pbr : 1; } set playbackRate(v) { const n = Number(v); if (Number.isFinite(n)) def(this, { _pbr: n }); }
  get defaultPlaybackRate() { return this._dpbr !== undefined ? this._dpbr : 1; } set defaultPlaybackRate(v) { const n = Number(v); if (Number.isFinite(n)) def(this, { _dpbr: n }); }
  get readyState() { return 0; } get networkState() { return 0; }
  get currentSrc() { return this.src; } get error() { return null; }
  get buffered() { return EMPTY_TR; } get played() { return EMPTY_TR; } get seekable() { return EMPTY_TR; }
  get srcObject() { return this._so ?? null; } set srcObject(v) { def(this, { _so: v ?? null }); }
  get textTracks() { return cache(this, '_ttl', () => new (getExtras().TextTrackList)()); } get preservesPitch() { return true; } set preservesPitch(v) {}
};
const MEDIA_CONSTS = { NETWORK_EMPTY: 0, NETWORK_IDLE: 1, NETWORK_LOADING: 2, NETWORK_NO_SOURCE: 3, HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3, HAVE_ENOUGH_DATA: 4 };
Object.assign(HTMLMediaElement, MEDIA_CONSTS); def(HTMLMediaElement.prototype, MEDIA_CONSTS);
reflect(HTMLMediaElement, ['preload', 'crossOrigin'], ['autoplay', 'controls', 'loop']); urls(HTMLMediaElement, ['src']);
handlers(HTMLMediaElement.prototype, ['play', 'playing', 'pause', 'ended', 'loadeddata', 'loadedmetadata', 'canplay', 'canplaythrough', 'timeupdate', 'volumechange', 'waiting', 'stalled', 'emptied', 'seeking', 'seeked', 'durationchange', 'ratechange']);
const HTMLVideoElement = tag('HTMLVideoElement', class extends HTMLMediaElement { get videoWidth() { return 0; } get videoHeight() { return 0; } }, 'video');
reflect(HTMLVideoElement, [], ['playsInline'], [['width', 0], ['height', 0]]); urls(HTMLVideoElement, ['poster']);
tag('HTMLAudioElement', class extends HTMLMediaElement {}, 'audio');
expose({ Audio: function Audio(src) { const a = document.createElement('audio'); a.preload = 'auto'; if (src !== undefined) a.src = String(src); return a; } });
reflect(tag('HTMLSourceElement', class extends HTMLElement {}, 'source'), ['type', 'media', 'srcset', 'sizes']); urls(TAGS.source, ['src']);
const HTMLTrackElement = tag('HTMLTrackElement', class extends HTMLElement { get readyState() { return 0; } get track() { return null; } }, 'track'); reflect(HTMLTrackElement, ['kind', 'srclang', 'label'], ['default']); urls(HTMLTrackElement, ['src']);
const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const HTMLCanvasElement = tag('HTMLCanvasElement', class extends HTMLElement {
  getContext(t, opts) {
    const kind = String(t || '');
    $.canvasSignal(this[ID], 1, kind);
    const kl = kind.toLowerCase();
    if (kl === '2d') { if (this._cgl) return null; return this._c2d || (def(this, { _c2d: getPlat().makeCtx2d(this, opts) }), this._c2d); }
    if (kl === 'webgl' || kl === 'experimental-webgl' || kl === 'webgl2') { if (this._c2d) return null; return this._cgl || (def(this, { _cgl: getPlat().makeCtxWebgl(this, opts) }), this._cgl); }
    return null;
  }
  toDataURL() {
    const w = this.width, h = this.height;
    if (w <= 0 || h <= 0) return 'data:,';
    return $.plat(447, this[ID], w, h, 1, ArrayBuffer.prototype);
  }
  toBlob(cb, type) {
    if (typeof cb !== 'function') return;
    const w = this.width, h = this.height;
    const mime = String(type || 'image/png');
    if (w <= 0 || h <= 0) { setTimeout(() => cb(null), 0); return; }
    const ab = $.plat(447, this[ID], w, h, 0, ArrayBuffer.prototype);
    setTimeout(() => cb(new Blob([new Uint8Array(ab)], { type: mime })), 0);
  }
  addEventListener(type, fn, o) {
    if (/^(click|dblclick|contextmenu|mouse|pointer|touch|wheel|key)/.test(String(type))) $.canvasSignal(this[ID], 2, String(type));
    return super.addEventListener(type, fn, o);
  }
}, 'canvas');
for (const [prop, defv] of [['width', 300], ['height', 150]]) {
  Object.defineProperty(HTMLCanvasElement.prototype, prop, {
    configurable: true, enumerable: true,
    get() { const a = $.attr(this[ID], prop); if (a === null) return defv; const n = parseInt(a, 10); return Number.isFinite(n) && n >= 0 ? n : defv; },
    set(v) { const n = Math.max(0, Math.trunc(Number(v) || 0)); $.setAttr(this[ID], prop, String(n)); if (this._c2d) this._c2d.reset(); if (this._cgl) this._cgl._2d.reset(); }
  });
}
const HTMLDialogElement = tag('HTMLDialogElement', class extends HTMLElement {
  get returnValue() { return this._rv ?? ''; }
  set returnValue(v) { def(this, { _rv: String(v) }); }
  show() { getExtras().dialogShow(this, false); }
  showModal() { getExtras().dialogShow(this, true); }
  close(v) { getExtras().dialogClose(this, v, arguments.length > 0); }
  requestClose(v) { getExtras().dialogRequestClose(this, v, arguments.length > 0); }
}, 'dialog'); reflect(HTMLDialogElement, [], ['open']); reflect(tag('HTMLDetailsElement', class extends HTMLElement {}, 'details'), [], ['open']);
const HTMLTableElement = tag('HTMLTableElement', class extends HTMLElement { get rows() { return this.querySelectorAll('tr'); } get tBodies() { return this.querySelectorAll('tbody'); } get tHead() { return this.querySelector('thead'); } get tFoot() { return this.querySelector('tfoot'); } insertRow(i = -1) { const r = document.createElement('tr'), b = this.tBodies[0] || this.appendChild(document.createElement('tbody')); insert(b, r, i < 0 ? null : b.children[i] || null); return r; } }, 'table'); void HTMLTableElement;
tag('HTMLTableSectionElement', class extends HTMLElement { get rows() { return this.children; } }, 'tbody', 'thead', 'tfoot'); tag('HTMLTableRowElement', class extends HTMLElement { get cells() { return this.children; } get rowIndex() { const t = this.closest('table'); return t ? t.rows.indexOf(this) : -1; } insertCell(i = -1) { const c = document.createElement('td'); insert(this, c, i < 0 ? null : this.children[i] || null); return c; } }, 'tr'); reflect(tag('HTMLTableCellElement', class extends HTMLElement { get cellIndex() { return this.parentElement ? this.parentElement.children.indexOf(this) : -1; } }, 'td', 'th'), ['scope', 'headers'], [], [['colSpan', 1], ['rowSpan', 1]]);
tag('HTMLTimeElement', class extends HTMLElement { get dateTime() { return this.getAttribute('datetime') || this.textContent; } set dateTime(v) { this.setAttribute('datetime', v); } }, 'time'); tag('HTMLDataElement', class extends HTMLElement { get value() { return this.getAttribute('value') || ''; } }, 'data'); reflect(tag('HTMLObjectElement', class extends HTMLElement {}, 'object'), ['type', 'name', 'width', 'height']); urls(TAGS.object, ['data']); reflect(tag('HTMLEmbedElement', class extends HTMLElement {}, 'embed'), ['type', 'width', 'height']); urls(TAGS.embed, ['src']);

// ---- Custom elements v1 (lazy platform bindings over Pure-Blood `$.ce`) ----
let ceActive = false;
const adoptTree = (n, oldDoc, newDoc) => { if (oldDoc !== newDoc) getPlat().ceAdopt(n, oldDoc, newDoc); };
class CustomElementRegistry {
  define(n, C, o) { getPlat().ceDefine(n, C, o); }
  get(n) { return ceActive ? _plat.ceGet(n) : undefined; }
  getName(C) { return ceActive ? _plat.ceGetName(C) : null; }
  whenDefined(n) { return getPlat().ceWhenDefined(n); }
  upgrade(r) { getPlat().ceUpgrade(r); }
}

// ---- Default actions ----
const activate = (e, ev) => {
  const box = e.closest ? e.closest('input') : null, kind = box && box.type; let undo = null;
  if (kind === 'checkbox' || kind === 'radio') {
    const was = kind === 'radio' ? box._group().filter(r => $.checked(r[ID])) : $.checked(box[ID]);
    if (kind === 'radio') { for (const r of box._group()) if (r !== box) $.setChecked(r[ID], false); $.setChecked(box[ID], true); }
    else $.setChecked(box[ID], !was);
    undo = () => { if (kind === 'radio') { $.setChecked(box[ID], false); was.forEach(r => { $.setChecked(r[ID], true); }); } else $.setChecked(box[ID], was); };
  }
  if (!fire(e, ev)) { if (undo) undo(); return false; }
  if (_ex && _ex.hasPopovers()) _ex.lightDismiss(e);
  if (undo) { if (box.isConnected) { fire(box, new InputEvent('input', { bubbles: true })); fire(box, new Event('change', { bubbles: true })); } return true; }
  for (let n = e; n; n = n.parentElement) {
    const t = n.localName;
    if (t === 'a' && n.hasAttribute('href')) {
      const h = n.href, di = n[ID] >>> 22;
      if (/^javascript:/i.test(h)) { try { (0, eval)(decodeURIComponent(h.slice(11))); } catch (x) { report(x); } }
      else if (n.hasAttribute('download') || (ev && ev.altKey)) {
        let dlUrl = h;
        if (/^blob:/i.test(dlUrl)) {
          const b = blobUrls && blobUrls.get(dlUrl);
          if (b) {
            const rawTxt = b._ab ? new TextDecoder().decode(b._ab) : String(b._t || '');
            dlUrl = `data:${b.type || 'application/octet-stream'},${encodeURIComponent(rawTxt)}`;
          }
        }
        $.actOp(3, dlUrl, n.getAttribute('download') || '');
      }
      else if ((n.getAttribute('target') || '').toLowerCase() === '_blank' || (ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey))) {
        const modOpen = !!(ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey)) && (n.getAttribute('target') || '').toLowerCase() !== '_blank';
        const rel = (n.getAttribute('rel') || '').toLowerCase().split(/\s+/);
        const hasOp = !modOpen && rel.includes('opener') && !rel.includes('noopener') && !rel.includes('noreferrer');
        const fid = di > 0 && _ex ? _ex.fidOfSubDoc(di) : 0;
        $.actOp(2, h, modOpen ? '\x00detached' : '_blank', '', (fid << 1) | (hasOp ? 0 : 1));
      }
      else {
        const aTgt = n.getAttribute('target') || '', aLow = aTgt.toLowerCase();
        let framed = false;
        if (aTgt && aLow !== '_self' && aLow !== '_parent' && aLow !== '_top') {
          const fl = $.frame(9);
          for (let fi = 0; fi < fl.length; fi += 7) {
            if (fl[fi + 4] === aTgt) { $.frame(7, fl[fi], h, 'GET', '', ''); framed = true; break; }
          }
        }
        if (!framed) {
          if (di > 0 && _ex) { _ex.navSubDoc(di, new _URL(n.getAttribute('href'), n.ownerDocument.baseURI).href, 'GET', '', ''); }
          else if (_ex && _ex.tryNavIntercept(h)) {}
          else go(h, false);
        }
      }
      break;
    }
    if ((t === 'button' || t === 'input') && !n.disabled) {
      if (t === 'input' && n.type === 'file') { if ($.actOp(13, 0)) $.actOp(11, n[ID], (n.multiple || n.hasAttribute('webkitdirectory')) ? 1 : 0); break; }
      if (n.hasAttribute('popovertarget') || n._pte) { getExtras().popoverInvoke(n); break; }
      const f = n.form; if (f && (n.type === 'submit' || n.type === 'image')) f.requestSubmit(n); else if (f && n.type === 'reset') f.reset(); break;
    }
    if (t === 'summary' && n.parentElement && n.parentElement.localName === 'details') { n.parentElement.open = !n.parentElement.open; fire(n.parentElement, new Event('toggle')); break; }
    if (t === 'label') { const c = n.control; if (c && !c.contains(e) && !c.disabled) { c.focus(); c.click(); } break; }
  }
  return true;
};
const sendForm = (f, b) => getExtras().sendForm(f, b);

// ---- Document ----
let ready = 'loading', current = null, _ex = null, _sel0 = null, EMPTY_SEL = null;
const noop = () => {};
const getSel = () => {
  if (_ex) return _ex.getSelection();
  if (!_sel0) {
    EMPTY_SEL = { rangeCount: 0, anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0, isCollapsed: true, type: 'None', removeAllRanges: noop, empty: noop, removeRange: noop, containsNode: () => false, toString: () => _getCtrlSelText() };
    for (const m of ['addRange', 'getRangeAt', 'collapse', 'collapseToStart', 'collapseToEnd', 'selectAllChildren', 'setBaseAndExtent', 'deleteFromDocument']) EMPTY_SEL[m] = function (...a) { return getExtras().getSelection()[m](...a); };
    _sel0 = _OC(EMPTY_SEL);
  }
  return _sel0;
};
const readBlobUrl = (u, asData) => {
  const b = blobUrls && blobUrls.get(String(u));
  if (!b) return null;
  if (asData) {
    const u8 = b._ab ? new Uint8Array(b._ab) : new TextEncoder().encode(String(b._t || ''));
    let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return `data:${b.type || 'application/octet-stream'};base64,${btoa(s)}`;
  }
  return b._ab ? new TextDecoder().decode(b._ab) : String(b._t || '');
};
const snapshotBlobs = () => { const out = []; if (blobUrls) for (const [u, b] of blobUrls) out.push(u, b._ab ? new TextDecoder().decode(b._ab) : String(b._t || '')); return out; };
const _oDefs = [Object.create, Object.defineProperty, Object.defineProperties, Object.getOwnPropertyDescriptor, Object.getOwnPropertyNames, Object.getPrototypeOf, Object.setPrototypeOf, Object.assign, Object.keys, Object.values, Object.entries, Object.freeze, Object.prototype.hasOwnProperty];
const _oNames = ['create', 'defineProperty', 'defineProperties', 'getOwnPropertyDescriptor', 'getOwnPropertyNames', 'getPrototypeOf', 'setPrototypeOf', 'assign', 'keys', 'values', 'entries', 'freeze'];
const _withPristineObj = fn => {
  const saved = [];
  for (let i = 0; i < _oNames.length; i++) { const k = _oNames[i]; saved[i] = Object[k]; if (Object[k] !== _oDefs[i]) Object[k] = _oDefs[i]; }
  const savedHop = Object.prototype.hasOwnProperty;
  if (savedHop !== _oDefs[12]) Object.prototype.hasOwnProperty = _oDefs[12];
  const hadArr = _HOP.call(W, 'Array'), savedArr = W.Array;
  if (!hadArr || savedArr !== _Arr) _ODP(W, 'Array', { value: _Arr, writable: true, enumerable: false, configurable: true });
  try {
    return fn();
  } finally {
    for (let i = 0; i < _oNames.length; i++) { const k = _oNames[i]; if (Object[k] !== saved[i]) Object[k] = saved[i]; }
    if (Object.prototype.hasOwnProperty !== savedHop) Object.prototype.hasOwnProperty = savedHop;
    if (!hadArr) delete W.Array;
    else if (W.Array !== savedArr) _ODP(W, 'Array', { value: savedArr, writable: true, enumerable: false, configurable: true });
  }
};
const getExtras = () => _ex || (_ex = _withPristineObj(() => (0, eval)($.extrasSrc())($, W, document, Node, Element, CharacterData, Text, DOMException, CSS, wrap, ID, rect, def, fire, activate, focusTo, _sel0, Event, EventTarget, MessageEvent, ArrayBuffer, handlers, ShadowRoot, Document, makeNode, nodes, EVENTS, report, invoke, setTimeout, setInterval, clearTimeout, clearInterval, () => ++shadowCount, getView, clear, sub, toIndex, isBufSrc, HTMLFormElement, listOf, start, calls, Headers, Request, ProgressEvent, v => { hasObs = v; }, multipart, readBlobUrl, snapshotBlobs, adoptTree, DOMRectReadOnly, OD, _URL, _getCtrlSelText, () => focused, _ISO_CORE)));
class Document extends Node {
  get URL() { const d = this[ID] >>> 22; return d === 0 ? $.url() : $.frame(0, d); } get documentURI() { return this.URL; }
  get defaultView() { const d = this[ID] >>> 22; return d === 0 ? W : (_ex ? _ex.subWin(d) : W); } get location() { const d = this[ID] >>> 22; return d === 0 ? location : (_ex ? _ex.subLoc(d) : location); } set location(v) { this.location.href = v; } get domain() { return location.hostname; } get referrer() { return $.referrer(); }
  get documentElement() { return this.children[0] || null; } get head() { return this.querySelector('html > head'); } get body() { return this.querySelector('html > body') || this.querySelector('html > frameset'); } get scrollingElement() { return this.documentElement; }
  get doctype() { return this.childNodes.find(n => n.nodeType === 10) || null; } get compatMode() { return $.quirks() ? 'BackCompat' : 'CSS1Compat'; } get characterSet() { return $.encOp(2, this[ID] >>> 22); } get charset() { return this.characterSet; } get inputEncoding() { return this.characterSet; } get contentType() { return (this[ID] >>> 22) === 0 ? ($.plat(455) || 'text/html') : 'text/html'; } get xmlVersion() { return null; } get timeline() { return cache(this, '_tl', () => new (getExtras().DocumentTimeline)()); } getAnimations() { if (!_animActive && !$.plat(460, 2)) return []; _animActive = true; return getPlat().getRootAnims(this); }
  get readyState() { return (this[ID] >>> 22) === 0 ? ready : (this._rs || 'complete'); } get currentScript() { return (this[ID] >>> 22) === 0 ? current : (this._cs || null); }
  get activeElement() {
    const d = this[ID] >>> 22;
    if (focused && focused.isConnected) {
      let cur = focused;
      for (let hop = 0; hop < 32 && cur; hop++) {
        const cd = cur[ID] >>> 22;
        if (cd === d) {
          let r = cur.getRootNode();
          while (r instanceof ShadowRoot && r.host) { cur = r.host; r = cur.getRootNode(); }
          return cur;
        }
        if (cd === 0 || !_ex) break;
        cur = _ex.frameElOfSubDoc(cd);
      }
    }
    return this.body;
  }
  get hidden() { return false; } get visibilityState() { return 'visible'; }
  hasFocus() {
    if (!$.actOp(9, 3)) return false;
    const d = this[ID] >>> 22;
    if (d === 0) return true;
    if (!focused || !focused.isConnected) return false;
    let cur = focused;
    for (let hop = 0; hop < 32 && cur; hop++) {
      const cd = cur[ID] >>> 22;
      if (cd === d) return true;
      if (cd === 0 || !_ex) break;
      cur = _ex.frameElOfSubDoc(cd);
    }
    return false;
  }
  get title() { const t = this.querySelector('title'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : ''; } set title(v) { let t = this.querySelector('title'); if (!t && this.head) t = this.head.appendChild(this.createElement('title')); if (t) t.textContent = v; }
  get cookie() { return $.cookie(); } set cookie(v) { $.setCookie(String(v)); }
  get forms() { return this.querySelectorAll('form'); } get links() { return this.querySelectorAll('a[href],area[href]'); } get images() { return this.querySelectorAll('img'); } get scripts() { return this.querySelectorAll('script'); } get styleSheets() { return getPlat().getStyleSheets(this); } get all() { return this.querySelectorAll('*'); }
  get implementation() { return cache(this, '_im', () => new (getExtras().DOMImplementation)()); } get fonts() { return cache(this, '_fn', () => getPlat().makeFonts()); }
  getElementById(i) { return wrap($.byId(this[ID], String(i))); } getElementsByName(n) { return this.querySelectorAll(`[name="${CSS.escape(n)}"]`); }
  get textContent() { return null; } set textContent(v) {}
  createElement(n) {
    const di = this[ID] >>> 22, known = typeof n === 'string' && TAGS[n];
    if (known) return makeNode(known.prototype, $.create(1, n, '', 0, di));
    const raw = String(n);
    if (!$.hyd(0, raw)) throw new DOMException(`The tag name provided ('${raw}') is not a valid name.`, 'InvalidCharacterError');
    n = raw.replace(/[A-Z]/g, c => _strLower.call(c));
    const C = TAGS[n] || (n.includes('-') ? HTMLElement : HTMLUnknownElement);
    const e = makeNode(C.prototype, $.create(1, n, '', 0, di));
    if (ceActive) _plat.ceUpgradeOne(e);
    return e;
  }
  createElementNS(ns, n) { const nsStr = ns == null ? '' : String(ns), qn = String(n), id = $.hyd(2, nsStr, qn, this[ID] >>> 22); if (id === -1) throw new DOMException(`The qualified name provided ('${qn}') contains invalid characters.`, 'InvalidCharacterError'); if (id === -2) throw new DOMException(`The namespace URI provided ('${nsStr}') is not valid for the qualified name provided ('${qn}').`, 'NamespaceError'); const e = wrap(id); if (ceActive && $.ns(id) === 0 && e.localName.includes('-')) _plat.ceUpgradeOne(e); return e; }
  createTextNode(s) { return makeNode(Text.prototype, $.create(3, '', String(s), 0, this[ID] >>> 22)); } createComment(s) { return makeNode(Comment.prototype, $.create(8, '', String(s), 0, this[ID] >>> 22)); } createDocumentFragment() { return makeNode(DocumentFragment.prototype, $.create(11, '', '', 0, this[ID] >>> 22)); }
  createEvent(t) { const C = { mouseevent: MouseEvent, mouseevents: MouseEvent, customevent: CustomEvent, keyboardevent: KeyboardEvent, uievent: UIEvent, uievents: UIEvent }[String(t).toLowerCase()] || Event, e = new C(''); if (C === CustomEvent) def(e, { initCustomEvent(t, b, c, d) { e.initEvent(t, b, c); e.detail = d; } }); return e; }
  createRange() { return new (getExtras().Range)(); }
  evaluate(expr, ctx, ns, type, res) { return new (getExtras().XPathEvaluator)().evaluate(expr, ctx || this, ns, type, res); }
  createTreeWalker(root, what = 0xFFFFFFFF, filter = null) { return getExtras().createTreeWalker(root, what, filter); }
  createNodeIterator(root, what = 0xFFFFFFFF, filter = null) { return getExtras().createNodeIterator(root, what, filter); }
  importNode(n, d = false) { const c = wrap($.hyd(17, this[ID], idOf(n), !!d)); if (ceActive) _plat.ceUpgradeTree(c[ID]); return c; } adoptNode(n) { const oldDoc = n.ownerDocument || document; if (n.parentNode) n.parentNode.removeChild(n); adoptTree(n, oldDoc, this); return n; }
  getSelection() { return getSel(); } elementFromPoint(x, y) { return wrap($.elementFromPoint(Number(x), Number(y), this[ID] >>> 22)); } elementsFromPoint(x, y) { return $.plat(411, Number(x), Number(y), this[ID] >>> 22).map(wrap).filter(Boolean); } caretPositionFromPoint(x, y) { const h = $.plat(429, Number(x), Number(y)); return h ? { offsetNode: wrap(h[0]), offset: h[1], getClientRect() { const r = document.createRange(); r.setStart(wrap(h[0]), h[1]); r.setEnd(wrap(h[0]), Math.min(h[1] + 1, (wrap(h[0]).data || '').length)); return r.getBoundingClientRect(); } } : null; } caretRangeFromPoint(x, y) { const h = $.plat(429, Number(x), Number(y)); if (!h) return null; const r = document.createRange(); const n = wrap(h[0]); r.setStart(n, h[1]); r.setEnd(n, h[1]); return r; } execCommand(c, ui, v) { return getExtras().execCommand(c, ui, v); } queryCommandSupported(c) { return getExtras().queryCommandSupported(c); }
  write(...a) {
    const html = a.join('');
    const di = this[ID] >>> 22;
    if (this._docOpen) {
      this._docBuf = (this._docBuf || '') + html;
      this._docParsed = true;
      $.plat(451, this._docBuf, di);
      if (ceActive) _plat.ceUpgradeTree(di ? this[ID] : 0);
      return;
    }
    if (!html) return;
    const at = di === 0 && current && current.isConnected ? current : null;
    const p = at ? at.parentNode : (this.body || this.documentElement);
    if (!p) return;
    const ctx = p.nodeType === 1 ? p : (this.body || this.documentElement || p);
    const frag = wrap($.fragment(ctx[ID], html, true));
    insert(p, frag, at ? at.nextSibling : null);
    if (ceActive) _plat.ceUpgradeTree(di ? this[ID] : 0);
  }
  writeln(...a) { this.write(...a, '\n'); }
  open() {
    const di = this[ID] >>> 22;
    this._docOpen = true;
    this._docBuf = '';
    this._docParsed = false;
    $.plat(450, di);
    if (di === 0) {
      ready = 'loading';
      if (this[LS]) this[LS].clear();
      if (W[LS]) W[LS].clear();
    } else {
      if (this[LS]) this[LS].clear();
      const sw = _ex && _ex.subWin(di);
      if (sw && sw[LS]) sw[LS].clear();
    }
    return this;
  }
  close() {
    const di = this[ID] >>> 22;
    if (this._docOpen) {
      this._docOpen = false;
      const buf = this._docBuf || '';
      const parsed = !!this._docParsed;
      this._docBuf = '';
      this._docParsed = false;
      $.plat(452, buf, di, parsed);
      if (ceActive) _plat.ceUpgradeTree(di ? this[ID] : 0);
    }
  }
}
def(Document.prototype, parentNode); handlers(Document.prototype, [...EVENTS, 'visibilitychange', 'selectionchange', 'DOMContentLoaded']);
{ const ad = { get() { return getPlat().getAdopted(this); }, set(v) { getPlat().setAdopted(this, v); }, configurable: true }; Object.defineProperty(Document.prototype, 'adoptedStyleSheets', ad); Object.defineProperty(ShadowRoot.prototype, 'adoptedStyleSheets', ad); }
const document = wrap(0);

// ---- Navigation ----
let entries = null, at = 0;
const hist = () => entries || (entries = [{ url: $.url(), state: null }]);
const go = (url, replace) => {
  let u; try { u = new _URL(url, document.baseURI); } catch { throw new DOMException(`'${url}' is not a valid URL.`, 'SyntaxError'); }
  const now = new _URL($.url());
  if ((u.hash || u.href.includes('#')) && u.href.split('#')[0] === now.href.split('#')[0]) { if (u.href === now.href) return; const old = now.href; $.setUrl(u.href); const e = hist(); if (replace) e[at] = { url: u.href, state: null }; else { e.length = ++at; e.push({ url: u.href, state: null }); } setTimeout(() => fire(W, new HashChangeEvent('hashchange', { oldURL: old, newURL: u.href })), 0); return; }
  if (/^https?:$/.test(u.protocol)) $.navigate(u.href, !!replace, 'GET', '', '');
};
const location = {}; for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(location, k, { enumerable: true, get() { return new _URL($.url())[k]; }, set(v) { const u = new _URL($.url()); u[k] = v; go(u.href, false); } });
Object.defineProperties(location, { href: { enumerable: true, get: () => $.url(), set: v => go(String(v), false) }, origin: { enumerable: true, get: () => new _URL($.url()).origin }, assign: { value: v => go(String(v), false) }, replace: { value: v => go(String(v), true) }, reload: { value: () => $.navigate($.url(), true, 'GET', '', '') }, toString: { value: () => $.url() }, ancestorOrigins: { value: [] } });
const change = (state, url, push) => { let href = $.url(); if (url !== undefined && url !== null) { const u = new _URL(url, document.baseURI); if (u.origin !== location.origin) throw new DOMException(`A history state object with URL '${u.href}' cannot be created in a document with origin '${location.origin}'.`, 'SecurityError'); href = u.href; } state = structuredClone(state ?? null); const e = hist(); if (push) { e.length = ++at; e.push({ url: href, state }); } else e[at] = { url: href, state }; $.setUrl(href, push ? 1 : 0); };
class History { get length() { return hist().length; } get state() { return hist()[at].state; } get scrollRestoration() { return 'auto'; } set scrollRestoration(v) {} pushState(s, t, u) { change(s, u, true); } replaceState(s, t, u) { change(s, u, false); } back() { this.go(-1); } forward() { this.go(1); }
  go(n = 0) { if (!n) return location.reload(); setTimeout(() => { const e = hist(), to = at + n; if (to < 0 || to >= e.length) return; const old = $.url(); at = to; $.setUrl(e[at].url, 2); fire(W, new PopStateEvent('popstate', { state: e[at].state })); if (old.split('#')[0] === e[at].url.split('#')[0] && old !== e[at].url) fire(W, new HashChangeEvent('hashchange', { oldURL: old, newURL: e[at].url })); }, 0); } }

// ---- Storage ----
class Storage { getItem(k) { return $.storeGet(this._k, String(k)); } setItem(k, v) { if (!$.storeSet(this._k, String(k), String(v))) throw new DOMException('Setting the value exceeded the quota.', 'QuotaExceededError'); } removeItem(k) { $.storeRemove(this._k, String(k)); } clear() { $.storeClear(this._k); } key(i) { return $.storeKeys(this._k)[i] ?? null; } get length() { return $.storeKeys(this._k).length; } }
const storage = kind => { const s = def(new Storage(), { _k: kind }); return new Proxy(s, { get: (t, k) => typeof k === 'symbol' || k in t ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : t.getItem(k) ?? undefined, set: (t, k, v) => { t.setItem(k, v); return true; }, has: (t, k) => k in t || (typeof k === 'string' && t.getItem(k) !== null), deleteProperty: (t, k) => { t.removeItem(k); return true; }, ownKeys: () => $.storeKeys(kind), getOwnPropertyDescriptor: (t, k) => { const v = typeof k === 'string' ? t.getItem(k) : null; return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; } }); };

// ---- Timers ----
const timers = new Map(); let nextTimer = 1;
const _TM = Symbol('tm');
const schedule = (f, ms, args, every, kind = 0) => { const id = nextTimer++; ms = Math.max(0, Number(ms) || 0); timers.set(id, { f, args, every, ms, kind }); $.timer(id, ms); return id; };
const setTimeout = (f, ms, ...a) => schedule(f, ms, a, false, 0);
const clear = (id, kind) => { const n = Number(id), t = timers.get(n); if (!t || (kind !== undefined && t.kind !== kind)) return; timers.delete(n); $.untimer(n); };
const onTimer = id => {
  const t = timers.get(id); if (!t) return;
  if (t.every) $.timer(id, Math.max(t.ms, 4)); else timers.delete(id);
  try {
    if (typeof t.f === 'function') {
      const prev = W[_TM]; W[_TM] = t.f;
      try { t.args.length ? W[_TM](...t.args) : W[_TM](); } finally { W[_TM] = prev; }
    } else (0, eval)(String(t.f));
  } catch (e) { report(e); }
};
const requestAnimationFrame = f => { if (typeof f !== 'function') throw new TypeError("Failed to execute 'requestAnimationFrame': parameter 1 is not of type 'Function'."); return schedule(() => f($.now() - $.started()), 16, [], false, 1); };
const cancelAnimationFrame = id => clear(id, 1);
const requestIdleCallback = (f, o) => getPlat().ric(f, o);
const cancelIdleCallback = id => clear(id, 2);
expose({ setTimeout, setInterval: (f, ms, ...a) => schedule(f, ms, a, true, 0), clearTimeout: id => clear(id, 0), clearInterval: id => clear(id, 0), requestAnimationFrame, cancelAnimationFrame, requestIdleCallback, cancelIdleCallback, setImmediate: (f, ...a) => schedule(f, 0, a, false, 0) });

// ---- Binary Buffers, TypedArrays, DataView (native in js/lib_typed.blood), TextEncoder/TextDecoder ----
const toIndex = v => { if (v === undefined) return 0; const n = Math.trunc(Number(v)) || 0; if (n < 0 || !Number.isFinite(n) || n > 9007199254740991) throw new RangeError('Invalid typed array length or offset'); return n; };
const clampIdx = (v, len, defVal) => { if (v === undefined) return defVal; const n = Math.trunc(Number(v)) || 0; return n < 0 ? Math.max(len + n, 0) : Math.min(n, len); };
const isBufSrc = x => $.abIs(x) || $.taKind(x) >= 0;
const ArrayBuffer = W.ArrayBuffer;
const DataView = W.DataView;
const SIZES = [1, 1, 1, 2, 2, 4, 4, 4, 8, 1, 8, 8];
class TextEncoder {
  get encoding() { return 'utf-8'; }
  get [Symbol.toStringTag]() { return 'TextEncoder'; }
  encode(s = '') { const ab = $.utf8Buf(String(s), ArrayBuffer.prototype); return $.taNew(1, ab, 0, $.abLen(ab), W.Uint8Array.prototype); }
  encodeInto(s = '', dst) { const r = $.utf8Into(String(s), dst); return { read: r[0], written: r[1] }; }
}
class TextDecoder {
  constructor(label = 'utf-8', o = undefined) {
    if (o !== undefined && o !== null && typeof o !== 'object') throw new TypeError("Failed to construct 'TextDecoder': parameter 2 is not of type 'TextDecoderOptions'.");
    const hit = $.encOp(0, String(label));
    if (!hit) throw new RangeError(`The encoding label provided ('${label}') is invalid.`);
    def(this, { _k: hit[0], _st: null });
    this.encoding = hit[1]; this.fatal = !!(o && o.fatal); this.ignoreBOM = !!(o && o.ignoreBOM);
  }
  get [Symbol.toStringTag]() { return 'TextDecoder'; }
  decode(b, o) {
    if (o !== undefined && o !== null && typeof o !== 'object') throw new TypeError("Failed to execute 'decode' on 'TextDecoder': parameter 2 is not of type 'TextDecodeOptions'.");
    const stream = !!(o && o.stream);
    if (b === undefined && !stream && this._st === null) return '';
    const flags = (this.fatal ? 1 : 0) | (this.ignoreBOM ? 2 : 0) | (stream ? 4 : 0);
    const res = $.decBytes(b, this._st, this._k, flags);
    if (res === null) { this._st = null; throw new TypeError('The encoded data was not valid for encoding ' + this.encoding); }
    this._st = stream ? res[1] : null;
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
  text() { return Promise.resolve(this._ab ? new TextDecoder().decode(this._ab) : (this._t.charCodeAt(0) === 0xFEFF ? this._t.slice(1) : this._t)); }
  arrayBuffer() { return Promise.resolve(this._ab ? this._ab.slice(0) : $.utf8Buf(this._t, ArrayBuffer.prototype)); }
  bytes() { return this.arrayBuffer().then(b => new W.Uint8Array(b)); }
  slice(a = 0, b, t = '') { const ab = this._ab || $.utf8Buf(this._t, ArrayBuffer.prototype); return new Blob([ab.slice(a, b)], { type: t }); }
  stream() { return getPlat().blobStream(this); }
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
const entriesOf = (f, b) => {
  const out = [];
  for (const e of f.elements) {
    if (ceActive && _plat.formEntries(e, out)) continue;
    const n = e.name; if (!n || e.disabled || $.disabled(e[ID]) || e.localName === 'fieldset') continue; const t = e.type; if (/^(button|submit|reset|image)$/.test(t)) { if (e === b) out.push([n, e.value]); continue; } if (t === 'file') { const fl = e.files; if (!fl || fl.length === 0) out.push([n, new File([], '', { type: 'application/octet-stream' })]); else for (let fi = 0; fi < fl.length; fi++) out.push([n, fl[fi]]); continue; } if ((t === 'checkbox' || t === 'radio') && !e.checked) continue; if (e.localName === 'select') { for (const o of e.selectedOptions) if (!o.disabled) out.push([n, o.value]); continue; } out.push([n, e.value]);
  }
  return out;
};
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
expose({ TextEncoder, TextDecoder, Blob, File, FormData, FormDataEvent });

// ---- Fetch & AbortController ----
const token = n => { n = String(n); if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(n)) throw new TypeError(`Invalid header name: ${n}`); return n.toLowerCase(); };
class Headers {
  constructor(i) { def(this, { _m: new Map() }); if (!i) return; if (i instanceof Headers || typeof i[Symbol.iterator] === 'function') for (const [k, v] of i) this.append(k, v); else for (const k of Object.keys(i)) this.append(k, i[k]); }
  append(k, v) { k = token(k); v = String(v).trim(); this._m.set(k, this._m.has(k) ? this._m.get(k) + ', ' + v : v); } set(k, v) { this._m.set(token(k), String(v).trim()); } get(k) { return this._m.get(token(k)) ?? null; } has(k) { return this._m.has(token(k)); } delete(k) { this._m.delete(token(k)); } getSetCookie() { return []; }
  forEach(f, t) { for (const [k, v] of this) f.call(t, v, k, this); } *entries() { yield* [...this._m].sort((a, b) => a[0] < b[0] ? -1 : 1); } *keys() { for (const [k] of this) yield k; } *values() { for (const [, v] of this) yield v; } [Symbol.iterator]() { return this.entries(); }
  get [Symbol.toStringTag]() { return 'Headers'; }
}
const bodyOf = b => {
  if (b === null || b === undefined) return { body: '', type: null };
  if (b instanceof URLSearchParams) return { body: b.toString(), type: 'application/x-www-form-urlencoded;charset=UTF-8' };
  if (b instanceof FormData) return multipart(b);
  if (b instanceof Blob) return { body: b._ab ? b._ab.slice(0) : b._t, type: b.type || null };
  if ($.abIs(b)) return { body: b.slice(0), type: null };
  if ($.taKind(b) >= 0) { const off = $.taOff(b), len = $.taKind(b) === 9 ? $.taLen(b) : $.taLen(b) * SIZES[$.taKind(b)]; return { body: $.abSlice($.taBuf(b), off, off + len, ArrayBuffer.prototype), type: null }; }
  return { body: String(b), type: 'text/plain;charset=UTF-8' };
};
const Body = {
  _take() {
    if (this._bu) return Promise.reject(new TypeError('body stream already read'));
    this._bu = true;
    if (this._sp) { const p = this._sp; this._sp = null; return p; }
    const b = this._b;
    this._b = null;
    if (this._bs && b === null) return getPlat().readStream(this._bs);
    return Promise.resolve(b);
  },
  text() { return this._take().then(b => $.abIs(b) ? new TextDecoder().decode(b) : (typeof b === 'string' && b.charCodeAt(0) === 0xFEFF ? b.slice(1) : b)); },
  json() { return this.text().then(t => JSON.parse(t)); },
  arrayBuffer() { return this._take().then(b => $.abIs(b) ? b : $.utf8Buf(b, ArrayBuffer.prototype)); },
  bytes() { return this.arrayBuffer().then(ab => new W.Uint8Array(ab)); },
  blob() { return this._take().then(b => new Blob([b], { type: this.headers.get('content-type') || '' })); },
  formData() { return this.text().then(t => parseFormData(t, this.headers.get('content-type') || '')); }
};
const ABORT_TOK = Symbol('abort');
class AbortSignal extends EventTarget {
  constructor(tok) { if (tok !== ABORT_TOK) illegal(); super(); def(this, { _a: false, _r: undefined }); }
  get aborted() { return this._a; }
  get reason() { return this._r; }
  throwIfAborted() { if (this._a) throw this._r; }
  get [Symbol.toStringTag]() { return 'AbortSignal'; }
  static abort(r) { const c = new AbortController(); c.abort(r); return c.signal; }
  static timeout(ms) {
    const n = Number(ms); if (!Number.isFinite(n) || n < 0) throw new TypeError("Failed to execute 'timeout' on 'AbortSignal': value is outside the range of unsigned long long.");
    const c = new AbortController(); setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), Math.trunc(n)); return c.signal;
  }
  static any(l) {
    const c = new AbortController(), sigs = [...l];
    for (const s of sigs) if (!(s instanceof AbortSignal)) throw new TypeError("Failed to execute 'any' on 'AbortSignal': element is not of type 'AbortSignal'");
    for (const s of sigs) if (s.aborted) { c.abort(s.reason); return c.signal; }
    for (const s of sigs) s.addEventListener('abort', () => c.abort(s.reason), { once: true });
    return c.signal;
  }
}
handlers(AbortSignal.prototype, ['abort']);
class AbortController {
  constructor() { this.signal = new AbortSignal(ABORT_TOK); }
  abort(r) { const s = this.signal; if (s._a) return; s._a = true; s._r = r === undefined ? new DOMException('The operation was aborted.', 'AbortError') : r; fire(s, new Event('abort')); }
  get [Symbol.toStringTag]() { return 'AbortController'; }
}
class Request {
  constructor(i, o = {}) {
    const from = i instanceof Request ? i : null;
    if (o && o.signal !== undefined && o.signal !== null && !(o.signal instanceof AbortSignal)) throw new TypeError("Failed to construct 'Request': member signal is not of type AbortSignal.");
    const url = from ? from.url : new _URL(String(i), document.baseURI).href;
    const method = String(o.method || (from && from.method) || 'GET').toUpperCase();
    const headers = new Headers(o.headers || (from && from.headers));
    const credentials = o.credentials || (from && from.credentials) || 'same-origin';
    const mode = o.mode || (from && from.mode) || 'cors';
    const redirect = o.redirect || 'follow';
    const signal = (o && 'signal' in o) ? (o.signal || new AbortSignal(ABORT_TOK)) : ((from && from.signal) || new AbortSignal(ABORT_TOK));
    const cacheMode = o.cache || 'default';
    const b = 'body' in o ? bodyOf(o.body) : from ? { body: $.abIs(from._b) ? from._b.slice(0) : from._b, type: null } : bodyOf(null);
    if ('body' in o && o.body !== null && o.body !== undefined && /^(GET|HEAD)$/.test(method)) throw new TypeError('Request with GET/HEAD method cannot have body.');
    def(this, { _url: url, _m: method, _h: headers, _cred: credentials, _mode: mode, _red: redirect, _sig: signal, _cache: cacheMode, _ref: 'about:client', _dest: String(o._dest || (from && from._dest) || ''), _bu: false, _b: b.body });
    if (b.type && !headers.has('content-type')) headers.set('content-type', b.type);
  }
  get url() { return this._url; }
  get method() { return this._m; }
  get headers() { return this._h; }
  get credentials() { return this._cred; }
  get mode() { return this._mode; }
  get redirect() { return this._red; }
  get signal() { return this._sig; }
  get cache() { return this._cache; }
  get referrer() { return this._ref; }
  get destination() { return this._dest || ''; }
  get bodyUsed() { return this._bu; }
  clone() { return new Request(this); }
  get [Symbol.toStringTag]() { return 'Request'; }
}
class Response {
  constructor(b = null, o = {}) {
    const status = o.status ?? 200;
    if (status !== 0 && (status < 200 || status > 599)) throw new RangeError(`The status provided (${status}) is outside the range [200, 599].`);
    const headers = new Headers(o.headers);
    def(this, { _st: status, _stt: o.statusText || '', _h: headers, _ok: status >= 200 && status < 300, _red: false, _tp: 'default', _url: '', _bu: false });
    if (b && typeof b === 'object' && typeof b.getReader === 'function') { def(this, { _b: null, _bs: b }); return; }
    const x = bodyOf(b); def(this, { _b: x.body }); if (x.type && !headers.has('content-type')) headers.set('content-type', x.type);
  }
  get status() { return this._st; }
  get statusText() { return this._stt; }
  get headers() { return this._h; }
  get ok() { return this._ok; }
  get redirected() { return this._red; }
  get type() { return this._tp; }
  get url() { return this._url; }
  get bodyUsed() { return this._bu; }
  get body() {
    if (this._bs !== undefined) return this._bs;
    if (this._b === '' || this._b === null || this._b === undefined) return null;
    const src = this._b, self = this;
    const rs = new W.ReadableStream({
      pull(c) {
        if (self._bu) { c.close(); return; }
        self._bu = true;
        const bytes = $.abIs(src) ? new W.Uint8Array(src.slice(0)) : new W.TextEncoder().encode(String(src));
        if (bytes.byteLength > 0) c.enqueue(bytes);
        c.close();
      }
    });
    def(this, { _bs: rs });
    return rs;
  }
  clone() { if (this._bu) throw new TypeError('body is already used'); const r = new Response(null, { status: this._st || 200, statusText: this._stt, headers: this._h }); def(r, { _b: $.abIs(this._b) ? this._b.slice(0) : this._b, _st: this._st, _ok: this._ok, _url: this._url, _red: this._red, _tp: this._tp }); return r; }
  static json(v, o = {}) { return new Response(JSON.stringify(v), { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } }); }
  static error() { const r = new Response(); def(r, { _st: 0, _ok: false, _tp: 'error' }); return r; }
  static redirect(u, s = 302) { return new Response(null, { status: s, headers: { location: u } }); }
  get [Symbol.toStringTag]() { return 'Response'; }
}
def(Request.prototype, Body); def(Response.prototype, Body);
let blobUrls = null;
def(URL, {
  createObjectURL(b) { if (!(b instanceof Blob)) throw new TypeError("Failed to execute 'createObjectURL' on 'URL': parameter 1 is not of type 'Blob'."); const u = 'blob:' + location.origin + '/' + $.uuid(); (blobUrls || (blobUrls = new Map())).set(u, b); return u; },
  revokeObjectURL(u) { if (blobUrls) blobUrls.delete(String(u)); }
});
const calls = new Map(); let nextCall = 1, streamRes = null;
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/;
const SIMPLE = /^(accept|accept-language|content-language)$/;
const start = (r, done, isXhr, fid) => {
  const u = new _URL(r.url), same = u.origin === location.origin, h = [], custom = [];
  if (!/^https?:$/.test(u.protocol)) {
    if (u.protocol === 'data:') {
      const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(r.url);
      setTimeout(() => {
        if (!m) return done({ error: 'bad data URL' });
        let raw = null, body = '';
        if (m[2]) { const bin = atob(m[3]), u8 = new W.Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k); raw = u8.buffer; }
        else body = decodeURIComponent(m[3]);
        done({ status: 200, url: r.url, headers: ['content-type', m[1] || 'text/plain'], body, raw });
      }, 0);
    }
    else if (u.protocol === 'blob:') {
      const b = blobUrls && blobUrls.get(r.url);
      if (b) { setTimeout(() => done({ status: 200, url: r.url, headers: ['content-type', b.type || 'application/octet-stream'], body: b._ab ? '' : b._t, raw: b._ab ? b._ab.slice(0) : null }), 0); return 0; }
      if (typeof W.importScripts === 'function') {
        const id = nextCall++; calls.set(id, done); $.fetch(id, r.method, r.url, [], '', false, 0, ''); return id;
      }
      setTimeout(() => done({ error: 'unknown blob URL' }), 0);
    }
    else setTimeout(() => done({ error: 'unsupported scheme' }), 0);
    return 0;
  }
  for (const [k, v] of r.headers) { if (FORBIDDEN.test(k)) continue; h.push(k, v); if (!SIMPLE.test(k) && !(k === 'content-type' && /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)/i.test(v))) custom.push(k); }
  const cred = r.credentials === 'include' || (same && r.credentials !== 'omit'), preflight = !same && r.mode !== 'no-cors' && (!/^(GET|HEAD|POST)$/.test(r.method) || custom.length > 0), id = nextCall++;
  const modeBits = (same ? 0 : r.mode === 'no-cors' ? 2 : r.mode === 'same-origin' ? 3 : 1) | (isXhr ? 128 : 0) | ((fid || 0) << 8);
  calls.set(id, done); $.fetch(id, r.method, u.href.split('#')[0], h, r._b, cred, modeBits, preflight ? custom.sort().join(',') || '*' : ''); return id;
};
const onFetchHeaders = (id, status, text, url, headers, opaque) => {
  const f = calls.get(id); if (!f) return; calls.delete(id);
  let okB, noB;
  const sp = new Promise((ok, no) => { okB = ok; noB = no; });
  (streamRes || (streamRes = new Map())).set(id, [okB, noB]);
  f({ status, text, url, headers, body: '', opaque, streamP: sp });
};
const onFetch = (id, status, text, url, headers, body, error, opaque, raw) => {
  if (raw && $.abIs(raw)) Object.setPrototypeOf(raw, ArrayBuffer.prototype);
  if (!error && _plat) _plat.perfNotifyResource(url);
  if (streamRes && streamRes.has(id)) {
    const pair = streamRes.get(id); streamRes.delete(id);
    if (error) pair[1](new TypeError('Failed to fetch'));
    else pair[0](opaque ? '' : (raw || body));
    return;
  }
  const f = calls.get(id); if (!f) return; calls.delete(id);
  f(error ? { error } : { status, text, url, headers, body, opaque, raw });
};
const fetch = (i, o, fid) => new Promise((ok, no) => {
  const r = new Request(i, o || {}); if (r.signal.aborted) return no(r.signal.reason);
  let settled = false, id = 0;
  const onAbort = () => { if (settled) return; settled = true; if (id) { calls.delete(id); if (streamRes && streamRes.has(id)) { const p = streamRes.get(id); streamRes.delete(id); p[1](r.signal.reason); } $.abort(id); } no(r.signal.reason); };
  r.signal.addEventListener('abort', onAbort, { once: true });
  id = start(r, x => {
    if (settled) return; settled = true; r.signal.removeEventListener('abort', onAbort);
    if (x.error) return no(new TypeError(String(x.error).startsWith('SpeculativeBlocked') ? x.error : 'Failed to fetch'));
    const hs = []; for (let k = 0; k < x.headers.length; k += 2) hs.push([x.headers[k], x.headers[k + 1]]);
    const s = new Response(null, { status: x.opaque ? 200 : x.status, statusText: x.text, headers: x.opaque ? [] : hs });
    def(s, { _b: x.opaque ? '' : (x.raw || x.body) });
    if (x.streamP) def(s, { _sp: x.streamP });
    if (x.opaque) { def(s, { _st: 0, _ok: false, _tp: 'opaque' }); } else { def(s, { _url: x.url, _red: x.url !== r.url.split('#')[0], _tp: 'basic' }); }
    ok(s);
  }, false, fid || 0);
});
// ---- Geometry & Utilities ----
class DOMRectReadOnly {
  constructor(x = 0, y = 0, w = 0, h = 0) {
    x = Number(x); y = Number(y); w = Number(w); h = Number(h);
    if (new.target === DOMRectReadOnly) Object.defineProperties(this, { x: { value: x, enumerable: true }, y: { value: y, enumerable: true }, width: { value: w, enumerable: true }, height: { value: h, enumerable: true } });
    else { this.x = x; this.y = y; this.width = w; this.height = h; }
  }
  get top() { return Math.min(this.y, this.y + this.height); } get bottom() { return Math.max(this.y, this.y + this.height); }
  get left() { return Math.min(this.x, this.x + this.width); } get right() { return Math.max(this.x, this.x + this.width); }
  toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height, top: this.top, right: this.right, bottom: this.bottom, left: this.left }; }
  static fromRect(o = {}) { return new this(o.x || 0, o.y || 0, o.width || 0, o.height || 0); }
}
class DOMRect extends DOMRectReadOnly {}
const atob = s => { s = String(s).replace(/[\t\n\f\r ]/g, ''); const r = $.unbase64(s); if (r === null) throw new DOMException('The string to be decoded is not correctly encoded.', 'InvalidCharacterError'); return r; }, btoa = s => { const r = $.base64(String(s)); if (r === null) throw new DOMException('The string to be encoded contains characters outside of the Latin1 range.', 'InvalidCharacterError'); return r; };
const CSS = { escape(v) { return $.plat(100, String(v)); }, supports(a, b) { return arguments.length >= 2 ? $.plat(101, String(a), String(b)) : $.plat(102, String(a)); }, get highlights() { return getPlat().getHighlights(); } };

// ---- Crypto ----
class Crypto {
  get subtle() { return getPlat().getSubtle(); }
  randomUUID() { return $.uuid(); }
  getRandomValues(a) {
    const rc = $.randBuf(a);
    if (rc === -1) throw new TypeError("Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not an integer TypedArray.");
    if (rc === -2) throw new DOMException("Failed to execute 'getRandomValues' on 'Crypto': The ArrayBufferView's byte length exceeds 65536.", 'QuotaExceededError');
    return a;
  }
  get [Symbol.toStringTag]() { return 'Crypto'; }
}

// ---- Lazy Intl, Extras, Platform & IndexedDB (zero BootSnap / per-page cost until first accessed) ----
class Window extends EventTarget {}
lazy('Intl', () => _withPristineObj(() => (0, eval)($.intlSrc())($, getLang, def)));
let _plat = null;
const getPlat = () => _plat || (_plat = _withPristineObj(() => (0, eval)($.plat(199))($, W, document, Node, Element, HTMLElement, ShadowRoot, DOMException, CSS, Event, EventTarget, ArrayBuffer, DOMRectReadOnly, HTMLFormElement, FormData, Blob, wrap, makeNode, nodes, ID, OD, INT, def, fire, handlers, report, schedule, setTimeout, clearTimeout, listOf, isBufSrc, getExtras, () => { ceActive = true; })));
let _idb = null;
const getIdb = () => _idb || (_idb = _withPristineObj(() => (0, eval)($.idb(0))($, W, Event, EventTarget, DOMException, def, fire, handlers)));
const LAZY_MAP = Object.create(null);
const regLazy = (names, load) => { for (const n of names) LAZY_MAP[n] = load; };
regLazy(['Touch', 'TouchList', 'TouchEvent', 'DeviceOrientationEvent', 'DeviceMotionEvent', 'PublicKeyCredential', 'DOMImplementation', 'DOMParser', 'XMLSerializer', 'Range', 'Selection', 'TreeWalker', 'NodeIterator', 'MathMLElement', 'SVGGraphicsElement', 'SVGGeometryElement', 'SVGSVGElement', 'SVGAElement', 'SVGGElement', 'SVGDefsElement', 'SVGUseElement', 'SVGImageElement', 'SVGTextElement', 'SVGTSpanElement', 'SVGForeignObjectElement', 'SVGPathElement', 'SVGCircleElement', 'SVGRectElement', 'SVGLineElement', 'SVGPolygonElement', 'SVGPolylineElement', 'SVGSymbolElement', 'SVGClipPathElement', 'SVGLinearGradientElement', 'SVGRadialGradientElement', 'SVGStopElement', 'SVGFilterElement', 'SVGScriptElement', 'SVGTitleElement', 'SVGDescElement', 'SVGStyleElement', 'SVGMaskElement', 'SVGPatternElement', 'SVGMarkerElement', 'ScreenOrientation', 'VisualViewport', 'Navigation', 'ServiceWorkerContainer', 'ServiceWorkerRegistration', 'ServiceWorker', 'ServiceWorkerGlobalScope', 'ExtendableEvent', 'FetchEvent', 'CacheStorage', 'Cache', 'caches', 'SharedWorker', 'DocumentTimeline', 'TextTrackList', 'PerformanceNavigation', 'SecurityPolicyViolationEvent', 'navigation', 'visualViewport', 'XPathEvaluator', 'XPathResult', 'ReadableStream', 'WritableStream', 'TransformStream', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy', 'XMLHttpRequest', 'XMLHttpRequestEventTarget', 'XMLHttpRequestUpload', 'MutationObserver', 'MutationRecord', 'IntersectionObserver', 'IntersectionObserverEntry', 'ResizeObserver', 'ResizeObserverEntry', 'MediaQueryList', 'MediaQueryListEvent', 'CloseEvent', 'ToggleEvent', 'Attr', 'NamedNodeMap', 'FileReader', 'FileList', 'DataTransfer', 'DataTransferItem', 'DataTransferItemList', 'DragEvent', 'ClipboardEvent', 'Lock', 'LockManager', 'WebSocket', 'EventSource', 'Worker', 'WorkerGlobalScope', 'DedicatedWorkerGlobalScope', 'WorkerNavigator', 'BroadcastChannel', 'MessageChannel', 'MessagePort'], getExtras);
regLazy(['StyleSheet', 'StyleSheetList', 'MediaList', 'CSSStyleSheet', 'CSSRule', 'CSSStyleRule', 'CSSRuleList', 'CSSGroupingRule', 'CSSConditionRule', 'CSSMediaRule', 'CSSSupportsRule', 'CSSLayerBlockRule', 'CSSLayerStatementRule', 'CSSKeyframesRule', 'CSSKeyframeRule', 'CSSFontFaceRule', 'CSSImportRule', 'ElementInternals', 'CustomStateSet', 'URLPattern', 'CompressionStream', 'DecompressionStream', 'TextEncoderStream', 'TextDecoderStream', 'ImageData', 'CanvasRenderingContext2D', 'WebGLRenderingContext', 'OffscreenCanvas', 'Path2D', 'CanvasGradient', 'CanvasPattern', 'TextMetrics', 'FontFace', 'FontFaceSet', 'scheduler', 'TaskController', 'TaskSignal', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceNavigationTiming', 'PerformanceResourceTiming', 'PerformanceEventTiming', 'PerformanceObserver', 'PerformanceObserverEntryList', 'DOMPointReadOnly', 'DOMPoint', 'DOMQuad', 'DOMMatrixReadOnly', 'DOMMatrix', 'WebKitCSSMatrix', 'Highlight', 'HighlightRegistry', 'SubtleCrypto', 'Animation', 'KeyframeEffect', 'CSSAnimation', 'CSSTransition', 'AnimationEvent', 'TransitionEvent'], getPlat);
regLazy(['indexedDB', 'IDBFactory', 'IDBDatabase', 'IDBObjectStore', 'IDBIndex', 'IDBTransaction', 'IDBRequest', 'IDBOpenDBRequest', 'IDBCursor', 'IDBCursorWithValue', 'IDBKeyRange', 'IDBVersionChangeEvent'], getIdb);
// Define core WebIDL globals as own lazy properties on `window` so top-level `var Foo = typeof Foo === 'function' ? Foo : ...`
// never shadows Window.prototype with `undefined` (WebIDL [Global=Window]).
const lazyFrom = n => _ODP(W, n, { configurable: true, enumerable: false, get() { const v = LAZY_MAP[n]()[n]; _ODP(W, n, { value: v, writable: true, enumerable: false, configurable: true }); return v; }, set(v) { _ODP(W, n, { value: v, writable: true, enumerable: false, configurable: true }); } });
for (const n of ['IntersectionObserver', 'IntersectionObserverEntry', 'ResizeObserver', 'ResizeObserverEntry', 'MutationObserver', 'MutationRecord', 'XMLHttpRequest', 'DOMParser', 'XMLSerializer', 'Range', 'Selection', 'TreeWalker', 'NodeIterator', 'Worker', 'SharedWorker', 'WebSocket', 'EventSource', 'BroadcastChannel', 'MessageChannel', 'MessagePort', 'ReadableStream', 'WritableStream', 'TransformStream', 'FileReader', 'PerformanceObserver', 'PerformanceEntry', 'PerformanceResourceTiming', 'PerformanceNavigationTiming', 'DOMMatrix', 'DOMPoint', 'CSSStyleSheet', 'indexedDB', 'caches']) lazyFrom(n);
// HTML §7.2.2.3 Named access on the Window object (WindowProperties exotic prototype).
let _inWinNamed = false;
const winNamed = (k, wantVal) => {
  if (_inWinNamed || typeof k !== 'string' || !k || $.first(0) < 0) return wantVal ? undefined : false;
  _inWinNamed = true;
  try {
    if ($.frame(10) > 0) {
      const fl = $.frame(9);
      for (let i = 0; i < fl.length; i += 7) {
        if (fl[i + 4] === k) return wantVal ? wrap(fl[i + 1]).contentWindow : true;
      }
    }
    const r = $.byId(0, k, 1);
    if (_isArray(r)) return wantVal ? liveCol(() => { const x = $.byId(0, k, 1); return _isArray(x) ? x.map(wrap) : x >= 0 ? [wrap(x)] : []; }) : true;
    if (r >= 0) return wantVal ? wrap(r) : true;
    return wantVal ? undefined : false;
  } finally { _inWinNamed = false; }
};
const _winPropsProto = new Proxy(_OC(EventTarget.prototype), {
  get(t, k, r) {
    if (typeof k === 'string' && k in LAZY_MAP) {
      const v = LAZY_MAP[k]()[k];
      if (r === W) _ODP(W, k, { value: v, writable: true, enumerable: false, configurable: true });
      return v;
    }
    if (Reflect.has(t, k)) return Reflect.get(t, k, r);
    if (r === W) return winNamed(k, true);
    return undefined;
  },
  has(t, k) {
    if (typeof k === 'string' && k in LAZY_MAP) return true;
    if (Reflect.has(t, k)) return true;
    return winNamed(k, false);
  },
  getOwnPropertyDescriptor(t, k) {
    const d = Reflect.getOwnPropertyDescriptor(t, k);
    if (d) return d;
    if (typeof k === 'string' && k && !(k in LAZY_MAP) && !Reflect.has(t, k)) {
      const v = winNamed(k, true);
      if (v !== undefined) return { value: v, writable: true, enumerable: false, configurable: true };
    }
    return undefined;
  }
});
Object.setPrototypeOf(Window.prototype, _winPropsProto);
const _perfOrigin = () => Date.now() - Math.max(0, $.now() - $.started());
class Performance extends EventTarget {
  now() { return $.now() - $.started(); }
  get timeOrigin() { return _perfOrigin(); }
  mark(n, o) { return getPlat().perfMark(n, o); }
  measure(n, s, e) { return getPlat().perfMeasure(n, s, e); }
  getEntries() { return getPlat().perfGetEntries(); }
  getEntriesByType(t) { return getPlat().perfGetByType(t); }
  getEntriesByName(n, t) { return getPlat().perfGetByName(n, t); }
  clearMarks(n) { if (_plat) _plat.perfClearMarks(n); }
  clearMeasures(n) { if (_plat) _plat.perfClearMeasures(n); }
  clearResourceTimings() { $.plat(402); }
  setResourceTimingBufferSize() {}
  get timing() { return cache(this, '_tm', () => getExtras().getPerfTiming(_perfOrigin)); }
  get navigation() { return cache(this, '_nav', () => new (getExtras().PerformanceNavigation)()); }
  toJSON() { return { timeOrigin: this.timeOrigin, timing: this.timing, navigation: this.navigation.toJSON() }; }
  get [Symbol.toStringTag]() { return 'Performance'; }
}
const performance = new Performance();
def(Number.prototype, { toLocaleString(l = undefined, o = undefined) { const n = Number.prototype.valueOf.call(this); return new W.Intl.NumberFormat(l, o).format(n); } });
if (typeof BigInt !== 'undefined' && BigInt.prototype) {
  def(BigInt.prototype, { toLocaleString(l = undefined, o = undefined) { const n = BigInt.prototype.valueOf.call(this); return new W.Intl.NumberFormat(l, o).format(n); } });
}
const _dtOpts = (o, mode) => {
  const opts = o === undefined ? {} : Object.assign({}, o);
  if (opts.dateStyle !== undefined || opts.timeStyle !== undefined) return opts;
  const hasD = opts.weekday !== undefined || opts.year !== undefined || opts.month !== undefined || opts.day !== undefined;
  const hasT = opts.dayPeriod !== undefined || opts.hour !== undefined || opts.minute !== undefined || opts.second !== undefined || opts.fractionalSecondDigits !== undefined;
  if (mode === 0 && !hasD && !hasT) { opts.year = 'numeric'; opts.month = 'numeric'; opts.day = 'numeric'; opts.hour = 'numeric'; opts.minute = '2-digit'; opts.second = '2-digit'; }
  else if (mode === 1 && !hasD) { opts.year = 'numeric'; opts.month = 'numeric'; opts.day = 'numeric'; }
  else if (mode === 2 && !hasT) { opts.hour = 'numeric'; opts.minute = '2-digit'; opts.second = '2-digit'; }
  return opts;
};
def(Date.prototype, {
  toLocaleString(l = undefined, o = undefined) { const t = Date.prototype.valueOf.call(this); return Number.isFinite(t) ? new W.Intl.DateTimeFormat(l, _dtOpts(o, 0)).format(t) : 'Invalid Date'; },
  toLocaleDateString(l = undefined, o = undefined) { const t = Date.prototype.valueOf.call(this); return Number.isFinite(t) ? new W.Intl.DateTimeFormat(l, _dtOpts(o, 1)).format(t) : 'Invalid Date'; },
  toLocaleTimeString(l = undefined, o = undefined) { const t = Date.prototype.valueOf.call(this); return Number.isFinite(t) ? new W.Intl.DateTimeFormat(l, _dtOpts(o, 2)).format(t) : 'Invalid Date'; }
});
def(String.prototype, { localeCompare(t, l = undefined, o = undefined) { if (this === null || this === undefined) throw new TypeError("String.prototype.localeCompare called on null or undefined"); return new W.Intl.Collator(l, o).compare(String(this), String(t)); } });

let lang = null, frozenLang = null;
const getLang = () => lang || (lang = $.languages(), frozenLang = Object.freeze(lang), lang);
class Navigator {} class Location {} class Screen {}
// Automation is declared, as the WebDriver specification asks: this is not a person's browser.
for (const [k, v] of Object.entries({ appName: 'Netscape', appCodeName: 'Mozilla', product: 'Gecko', vendor: '', cookieEnabled: true, doNotTrack: null, webdriver: true, hardwareConcurrency: 1 })) Object.defineProperty(Navigator.prototype, k, { value: v, writable: false, enumerable: true, configurable: true });
Object.defineProperties(Navigator.prototype, {
  platform: { get() { return $.actOp(16, 4) || 'Linux x86_64'; }, enumerable: true, configurable: true },
  onLine: { get() { return !!$.actOp(16, 0); }, enumerable: true, configurable: true },
  maxTouchPoints: { get() { return $.actOp(16, 1) | 0; }, enumerable: true, configurable: true },
  geolocation: { get() { return getExtras().navProp(this, 'geolocation'); }, enumerable: true, configurable: true },
});
Object.defineProperties(Navigator.prototype, {
  plugins: { value: Object.freeze([]), writable: false, enumerable: true, configurable: true },
  mimeTypes: { value: Object.freeze([]), writable: false, enumerable: true, configurable: true },
  userAgent: { get: () => $.agent(), enumerable: true, configurable: true },
  appVersion: { get: () => $.agent().replace(/^Mozilla\//, ''), enumerable: true, configurable: true },
  language: { get: () => getLang()[0], enumerable: true, configurable: true },
  languages: { get: () => (getLang(), frozenLang), enumerable: true, configurable: true },
  clipboard: { get() { return getExtras().navProp(this, 'clipboard'); }, enumerable: true, configurable: true },
  locks: { get() { return cache(this, '_locks', () => getExtras().getLocks()); }, enumerable: true, configurable: true },
  serviceWorker: { get() { return cache(this, '_sw', () => new (getExtras().ServiceWorkerContainer)()); }, enumerable: true, configurable: true },
  permissions: { get() { return getExtras().navProp(this, 'permissions'); }, enumerable: true, configurable: true },
  mediaDevices: { get() { return getExtras().navProp(this, 'mediaDevices'); }, enumerable: true, configurable: true },
  storage: { get() { return getExtras().navProp(this, 'storage'); }, enumerable: true, configurable: true },
  connection: { get() { return getExtras().navProp(this, 'connection'); }, enumerable: true, configurable: true }
});
def(Navigator.prototype, {
  sendBeacon(u, b) { try { fetch(u, { method: 'POST', body: b, credentials: 'include', mode: 'no-cors' }).catch(() => {}); return true; } catch { return false; } },
  javaEnabled() { return false; }
});
const navigator = Object.create(Navigator.prototype);
if (W.console) {
  const _c = W.console; let _cnts = null, _tms = null;
  const _nTimeEnd = _c.timeEnd, _nCount = _c.count;
  def(_c, {
    dirxml(...a) { _c.dir ? _c.dir(...a) : _c.log(...a); },
    count(l = 'default') { const m = _cnts || (_cnts = new Map()), k = String(l), n = (m.get(k) || 0) + 1; m.set(k, n); if (_nCount) _nCount.call(_c, `${k}: ${n}`); else _c.log(`${k}: ${n}`); },
    countReset(l = 'default') { if (_cnts) _cnts.delete(String(l)); },
    time(l = 'default') { const m = _tms || (_tms = new Map()), k = String(l); if (!m.has(k)) m.set(k, $.now()); },
    timeLog(l = 'default', ...a) { const s = _tms && _tms.get(String(l)); if (s !== undefined) _c.log(`${l}: ${$.now() - s} ms`, ...a); },
    timeEnd(l = 'default') { const k = String(l), s = _tms && _tms.get(k); if (s !== undefined) { _tms.delete(k); if (_nTimeEnd) _nTimeEnd.call(_c, `${k}: ${$.now() - s} ms`); else _c.log(`${k}: ${$.now() - s} ms`); } },
  });
}
let view = null;
const getView = () => view || (view = $.viewport());
const _vw = () => getView()[0], _vh = () => getView()[1], _noop = () => {}, _retNull = () => null;
Object.setPrototypeOf(location, Location.prototype);
Object.setPrototypeOf(W, Window.prototype); handlers(W, [...EVENTS, 'hashchange', 'popstate', 'beforeunload', 'unload', 'message', 'storage', 'pagehide', 'pageshow', 'online', 'offline', 'unhandledrejection', 'DOMContentLoaded']);
Object.defineProperty(W, 'location', { get: () => location, set: v => { location.href = v; }, enumerable: true, configurable: true });
const screen = new Screen();
let _vwD = { get: _vw, enumerable: true, configurable: true }, _vhD = { get: _vh, enumerable: true, configurable: true };
Object.defineProperties(screen, { width: _vwD, height: _vhD, availWidth: _vwD, availHeight: _vhD, colorDepth: { value: 24, writable: true, enumerable: true, configurable: true }, pixelDepth: { value: 24, writable: true, enumerable: true, configurable: true }, orientation: { get() { return cache(this, '_ori', () => new (getExtras().ScreenOrientation)()); }, enumerable: true, configurable: true } });
let _openerProxy = null;
let _popupHandles = null;
const _ensureOpenerProxy = () => _openerProxy || (_openerProxy = {
  closed: false, focus: _noop, blur: _noop, close: _noop,
  postMessage(d, o, tr) { getExtras().postMessageCrossTab(0, d, o, tr); },
});
const _openFrom = (u, t, f, fid, base) => {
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
        _ODP(fr, 'contentDocument', { value: { readyState: 'complete', body: {} }, configurable: true });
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
    open() { return _pDoc; }, write: _noop, writeln: _noop, close: _noop,
  };
  def(_pBodyEl, { [OD]: _pDoc });
  const h = {
    closed: false, location: { href: resolved }, console: W.console, navigator: W.navigator,
    document: _pDoc,
    Promise: W.Promise, Object: W.Object, Array: _Arr, Error: W.Error, TypeError: W.TypeError,
    Map: W.Map, Set: W.Set, Date: W.Date, RegExp: W.RegExp, URL: _URL,
    get innerWidth() { return fw > 0 ? fw : _vw(); }, get innerHeight() { return fh > 0 ? fh : _vh(); },
    get outerWidth() { return fw > 0 ? fw : _vw(); }, get outerHeight() { return fh > 0 ? fh : _vh(); },
    close() { if (!h.closed) { h.closed = true; $.actOp(6, idx); } }, focus: _noop, blur: _noop,
    alert(m) { $.actOp(0, 0, m === undefined ? '' : String(m), '', idx); },
    confirm(m) { return $.actOp(0, 1, m === undefined ? '' : String(m), '', idx); },
    prompt(m, d) { return $.actOp(0, 2, m === undefined ? '' : String(m), d === undefined ? '' : String(d), idx); },
    postMessage(d, o, tr) { getExtras().postMessageCrossTab(idx, d, o, tr); },
    addEventListener: _noop, removeEventListener: _noop, dispatchEvent: () => false,
  };
  if ('ontouchstart' in W) h.ontouchstart = null;
  (_popupHandles || (_popupHandles = new Map())).set(idx, h);
  return h;
};
expose({ window: W, self: W,
  get frames() { return getExtras().getFramesProxy(); },
  parent: W, top: W, frameElement: null,
  get opener() { return $.actOp(7) ? _ensureOpenerProxy() : null; },
  set opener(v) { Object.defineProperty(W, 'opener', { value: v, writable: true, enumerable: true, configurable: true }); },
  get length() { return $.frame(10); },
  get name() { return $.frame(2); }, set name(v) { $.frame(3, String(v)); },
  get closed() { return false; }, get document() { return document; }, navigator, history: new History(),
  localStorage: storage(0), sessionStorage: storage(1),
  customElements: new CustomElementRegistry(), screen,
  get devicePixelRatio() { return $.actOp(16, 2) || 1; },
  get scrollX() { return $.actOp(1, 0); }, get scrollY() { return $.actOp(1, 1); }, get pageXOffset() { return $.actOp(1, 0); }, get pageYOffset() { return $.actOp(1, 1); },
  get isSecureContext() { const h = location.hostname; return location.protocol === 'https:' || h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]' || h === '::1'; }, get origin() { return location.origin; },
  performance, Performance, crypto: new Crypto(), Crypto,
  fetch, Headers, Request, Response, AbortController, AbortSignal, DOMRect, DOMRectReadOnly, atob, btoa, CSS, CSSStyleDeclaration, DOMException, Storage, History, Navigator, Location, Screen, CustomElementRegistry,
  Event, UIEvent, MouseEvent, PointerEvent, WheelEvent, KeyboardEvent, FocusEvent, InputEvent, CustomEvent, MessageEvent, PopStateEvent, HashChangeEvent, ErrorEvent, PromiseRejectionEvent, SubmitEvent, ProgressEvent, StorageEvent, EventTarget, Node, NodeList, RadioNodeList, HTMLCollection, CharacterData, Text, Comment, DocumentType, DocumentFragment, ShadowRoot, Document, HTMLDocument: Document, Element, HTMLElement, HTMLUnknownElement, SVGElement, SVGAnimatedString, HTMLMediaElement, DOMTokenList, ValidityState, NodeFilter: { SHOW_ALL: 0xFFFFFFFF, SHOW_ELEMENT: 1, SHOW_ATTRIBUTE: 2, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_ENTITY_REFERENCE: 16, SHOW_ENTITY: 32, SHOW_PROCESSING_INSTRUCTION: 64, SHOW_COMMENT: 128, SHOW_DOCUMENT: 256, SHOW_DOCUMENT_TYPE: 512, SHOW_DOCUMENT_FRAGMENT: 1024, SHOW_NOTATION: 2048, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 }, Window, event: undefined,
  getComputedStyle: (e, pseudo) => { const id = idOf(e); const pRaw = pseudo ? String(pseudo).trim().toLowerCase() : ''; const pNorm = (pRaw === '::before' || pRaw === ':before') ? '::before' : (pRaw === '::after' || pRaw === ':after') ? '::after' : ''; const api = Object.create(CSSStyleDeclaration.prototype); Object.assign(api, { getPropertyValue(k) { if (_animActive) _plat.tickAnims(); const s = String(k); return $.computedStyle(id, s.startsWith('--') ? s : s.toLowerCase(), pNorm); }, getPropertyPriority() { return ''; }, setProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, removeProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, item() { return ''; }, [Symbol.iterator]: function* () {} }); const key = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-'); return new Proxy(api, { get: (t, k) => typeof k === 'symbol' ? t[k] : k === 'cssText' ? '' : k === 'length' ? 0 : k === 'parentRule' ? null : Object.prototype.hasOwnProperty.call(t, k) || k === 'constructor' || k === 'toString' || k === 'valueOf' ? t[k] : t.getPropertyValue(key(k)) }); },
  matchMedia: q => getExtras().matchMedia(q), getSelection: () => getSel(),
  alert(m) { $.actOp(0, 0, m === undefined ? '' : String(m), ''); },
  confirm(m) { return !!$.actOp(0, 1, m === undefined ? '' : String(m), ''); },
  prompt(m, d) { return $.actOp(0, 2, m === undefined ? '' : String(m), d === undefined ? '' : String(d)); },
  print: _noop,
  open(u, t, f) { return _openFrom(u, t, f, 0, document.baseURI); },
  _openFrom,
  close() { $.actOp(8); }, stop() { $.actOp(21); }, focus: _noop, blur: _noop,
  scrollTo(a, b) { const x = typeof a === 'object' && a ? Number(a.left ?? $.actOp(1, 0)) : Number(a ?? 0), y = typeof a === 'object' && a ? Number(a.top ?? $.actOp(1, 1)) : Number(b ?? 0); if ($.actOp(5, 0, x, y)) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); if (_ex) _ex.onScroll(); } },
  scrollBy(a, b) { const dx = typeof a === 'object' && a ? Number(a.left ?? 0) : Number(a ?? 0), dy = typeof a === 'object' && a ? Number(a.top ?? 0) : Number(b ?? 0); if ($.actOp(5, 1, dx, dy)) { fire(document, new Event('scroll')); fire(W, new Event('scroll')); if (_ex) _ex.onScroll(); } },
  scroll(a, b) { W.scrollTo(a, b); }, moveTo: _noop, resizeTo: _noop, reportError: report,
  postMessage(d, o, tr) { if (_ex) return _ex.postMessageW(d, o, tr); const data = structuredClone(d), to = o === undefined ? '/' : (typeof o === 'string' ? o : o && o.targetOrigin); if (to && to !== '*' && to !== '/' && to !== location.origin) return; const ports = Array.isArray(tr) ? tr : (o && typeof o === 'object' && Array.isArray(o.transfer) ? o.transfer : []); setTimeout(() => fire(W, new MessageEvent('message', { data, origin: location.origin, source: W, ports })), 0); } });
{ const wD = { get: _vw, enumerable: false, configurable: true }, hD = { get: _vh, enumerable: false, configurable: true }; Object.defineProperties(W, { innerWidth: wD, innerHeight: hD, outerWidth: wD, outerHeight: hD }); }
_vwD = _vhD = null;
// WebIDL §3.7.1, §3.7.3–3.7.4: interface prototype `[Symbol.toStringTag]` & enumerable operations/attributes.
{
  const done = new Set();
  for (const C of [EventTarget, Event, UIEvent, MouseEvent, PointerEvent, WheelEvent, KeyboardEvent, FocusEvent, InputEvent, CustomEvent, MessageEvent, PopStateEvent, HashChangeEvent, ErrorEvent, PromiseRejectionEvent, SubmitEvent, ProgressEvent, StorageEvent, Node, NodeList, RadioNodeList, CharacterData, Text, Comment, DocumentType, DocumentFragment, ShadowRoot, Document, Element, HTMLElement, HTMLUnknownElement, SVGElement, SVGAnimatedString, HTMLMediaElement, DOMTokenList, ValidityState, CSSStyleDeclaration, CustomElementRegistry, Performance, Headers, Request, Response, AbortSignal, AbortController, FormData, Blob, File, DOMRectReadOnly, DOMRect, Crypto, Storage, History, Navigator, Location, Screen, Window, ...Object.values(TAGS)]) {
    const p = C && C.prototype;
    if (!p || done.has(p)) continue;
    done.add(p);
    if (C.name && !Object.prototype.hasOwnProperty.call(p, Symbol.toStringTag)) {
      Object.defineProperty(p, Symbol.toStringTag, { value: C.name, writable: false, enumerable: false, configurable: true });
    }
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k === 'constructor' || k[0] === '_') continue;
      const d = Object.getOwnPropertyDescriptor(p, k);
      if (d && d.configurable && !d.enumerable) { d.enumerable = true; Object.defineProperty(p, k, d); }
    }
  }
}
// Lazy ES2025 Iterator.prototype helpers (zero generator/closure cost in BootSnap until first accessed).
const IterProto = Object.getPrototypeOf(Object.getPrototypeOf([].values()));
if (IterProto && !IterProto.find) for (const m of ['map', 'filter', 'take', 'drop', 'flatMap', 'find', 'some', 'every', 'forEach', 'reduce', 'toArray']) Object.defineProperty(IterProto, m, { configurable: true, enumerable: false, get() { return getExtras().iterHelp(IterProto)[m]; }, set(v) { Object.defineProperty(this, m, { value: v, writable: true, enumerable: this !== IterProto, configurable: true }); } });
HD = RS = RB = RU = FORM_DESC = VAL_PROPS = null;

// ---- What the engine calls ----
const type = (e, v, isClear = false) => {
  e.focus();
  const strV = String(v ?? '');
  const key = { bubbles: true, cancelable: true, key: isClear ? 'Backspace' : strV.slice(-1), composed: true };
  fire(e, new KeyboardEvent('keydown', key));
  const inputType = isClear || strV === '' ? 'deleteContentBackward' : 'insertText';
  const evData = isClear || strV === '' ? null : strV;
  const biOk = fire(e, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: evData, inputType, composed: true }));
  if (biOk) {
    if (e.localName === 'input' || e.localName === 'textarea') {
      const P = e.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement;
      const badNum = e.localName === 'input' && e.type === 'number' && strV !== '' && isNaN(Number(strV));
      Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, strV);
      if (e.localName === 'input' && e.type === 'number') def(e, { _badNum: badNum });
    } else {
      e.textContent = strV;
    }
  }
  fire(e, new InputEvent('input', { bubbles: true, data: evData, inputType, composed: true }));
  fire(e, new KeyboardEvent('keyup', key));
  fire(e, new Event('change', { bubbles: true }));
  return true;
};
const clickEl = e => {
  $.actOp(13, 1);
  const o = { bubbles: true, cancelable: true, composed: true, view: W, detail: 1 };
  for (const t of ['pointerdown', 'mousedown']) fire(e, new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o));
  const f = e.closest('a[href],button,input,select,textarea,[tabindex],[contenteditable],[role="textbox"],[role="combobox"]');
  if (f && !f.disabled) focusTo(f);
  for (const t of ['pointerup', 'mouseup']) fire(e, new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o));
  return activate(e, new PointerEvent('click', o));
};
const _ISO_W_KEYS = Object.getOwnPropertyNames(W).join('\0');
const _ISO_CORE = {
  _cr: Object.create, _dp: Object.defineProperty, _gopn: Object.getOwnPropertyNames, _gopd: Object.getOwnPropertyDescriptor,
  _jp: JSON.parse, _js: JSON.stringify, _m: Math, _r: Reflect,
  Object, Function, Array, Boolean, Number, String, Symbol, BigInt, Error, TypeError, RangeError, SyntaxError, ReferenceError, URIError, EvalError,
  Promise, Map, Set, WeakMap, WeakSet, Proxy, RegExp, Date, ArrayBuffer, DataView,
  Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, BigInt64Array, BigUint64Array,
  Node, Element, HTMLElement, Document, Event, CustomEvent, EventTarget, URL: _URL, URLSearchParams, Headers, Request, Response, Blob, File, FormData, AbortController, AbortSignal, DOMException,
  setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame, cancelAnimationFrame, queueMicrotask, fetch,
};
return {
  onTimer, onFetch, onFetchHeaders, readBlob: readBlobUrl,
  ext(op, a, b, c, d, e, f) {
    if (op === 5) { const el = wrap(a); if (el) fire(el, new Event('load')); return; }
    if (op <= 1) { if (_ex) _ex.ext(op, a, b, c, d, e, f); return; }
    return getExtras().ext(op, a, b, c, d, e, f);
  },
  ready(s) {
    ready = s;
    fire(document, new Event('readystatechange'));
    if (s === 'interactive') {
      if (!_animActive && $.plat(460, 2)) { _animActive = true; getPlat().syncAnims(document); }
      if (!focused && $.actOp(9, 6)) { const af = document.querySelector('[autofocus]'); if (af && !af.disabled) focusTo(af); }
      fire(document, new Event('DOMContentLoaded', { bubbles: true }));
    }
    if (s === 'complete') {
      if (!_animActive && $.plat(460, 2)) { _animActive = true; getPlat().syncAnims(document); }
      fire(W, new Event('load')); fire(W, new Event('pageshow'));
    }
  },
  tickAnims() { if (_animActive) _plat.tickAnims(); },
  fontsReady() { if (_plat && _plat.onFontsReady) _plat.onFontsReady(); },
  current(id) { current = id < 0 ? null : wrap(id); }, scriptEvent(id, ok) { const el = wrap(id); if (el && !el._cspBlocked) fire(el, new Event(ok ? 'load' : 'error')); },
  rejected(p, r) { const ev = new PromiseRejectionEvent('unhandledrejection', { cancelable: true, promise: p, reason: r }); if (fire(W, ev)) { if (!$.actOp(18, r)) console.error('Uncaught (in promise)', r); } },
  click(id) { return clickEl(wrap(id)); },
  type(id, v) { return type(wrap(id), v, false); },
  clear(id) { return type(wrap(id), '', true); },
  select(id, v) {
    const e = wrap(id);
    if (e.localName === 'select') {
      const all = e.options || [], hit = all.find(o => o.value === v) || all.find(o => o.text === v);
      if (!hit) return false;
      e.focus(); hit.selected = true; fire(e, new InputEvent('input', { bubbles: true })); fire(e, new Event('change', { bubbles: true }));
      return true;
    }
    const role = (e.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox' || role === 'listbox' || role === 'menu' || e.hasAttribute('aria-controls') || e.hasAttribute('aria-owns')) {
      return getExtras().ariaSelect(e, v, clickEl);
    }
    return false;
  },
  submit(id) { const e = wrap(id), f = e.localName === 'form' ? e : e.form || e.closest('form'); if (!f) return false; f.requestSubmit(e !== f && e.type === 'submit' ? e : f.querySelector('button:not([type]),button[type=submit],input[type=submit]')); return true; },
  value(id) { const e = wrap(id); return 'value' in e ? String(e.value) : null; },
  wrap(id) { return wrap(id); },
  nodeId(n) { return n && typeof n === 'object' && n[ID] !== undefined ? n[ID] : -1; },
  focus(id) { const e = wrap(id); if (e) focusTo(e); },
  focusQuiet(id) { const e = wrap(id); if (e) focusTo(e, true); },
  sweepDetached() {
    for (const k of nodes.keys()) {
      if (k !== 0 && !attached(k)) nodes.delete(k);
    }
    if (focused && !focused.isConnected) focused = null;
    if (_selCtrl && !_selCtrl.isConnected) _selCtrl = null;
    if (_ex && _ex.sweepDetached) _ex.sweepDetached();
  },
  resetEnv(resized) { view = null; lang = null; frozenLang = null; if (resized) fire(W, new Event('resize')); },
  mouse(id, kind, x, y, btn, btns, clicks, mods, dx, dy) { getExtras().cdpMouse(id, kind, x, y, btn, btns, clicks, mods, dx, dy); },
  touch(id, kind, ptsJson, mods) { getExtras().cdpTouch(id, kind, ptsJson, mods); },
  drag(id, kind, x, y, mods, dataJson) { getExtras().cdpDrag(id, kind, x, y, mods, dataJson); },
  setFiles(id, flat) { getExtras().cdpSetFiles(id, flat); },
  emitScroll(ids) { getExtras().cdpEmitScroll(ids); },
  key(kind, key, code, keyCode, text, mods, repeat, cmds) { return getExtras().cdpKey(kind, key, code, keyCode, text, mods, repeat, cmds); },
  insertText(text) { getExtras().cdpInsertText(text); },
  mediaChanged() { if (_ex) _ex.cdpMediaChanged(); },
  geoUpdate() { if (_ex) _ex.cdpGeoUpdate(); },
  permChanged() { if (_ex) _ex.cdpPermChanged(); },
  onlineChanged(isOnline) { fire(W, new Event(isOnline ? 'online' : 'offline')); },
  touchChanged(enabled) {
    if (enabled) { if (!('ontouchstart' in W)) W.ontouchstart = null; }
    else { try { delete W.ontouchstart; } catch {} }
  },
  beforeUnload() {
    const ev = new Event('beforeunload', { cancelable: true });
    _ODP(ev, 'returnValue', { value: '', writable: true, configurable: true, enumerable: true });
    fire(W, ev);
    return !!(ev.defaultPrevented || ev._buPrompt || (ev.returnValue !== '' && ev.returnValue !== false && ev.returnValue !== null && ev.returnValue !== undefined));
  },
  makeIsolatedWorld(targetWin) {
    return getExtras().makeIsolatedWorld(targetWin, _ISO_W_KEYS, _ISO_CORE, LAZY_MAP, _vw, _vh);
  },
  crossTabMsg(fromPopupSeq, senderOrigin, targetOrigin, payloadJson) {
    if (targetOrigin && targetOrigin !== '*' && targetOrigin !== location.origin) return;
    const data = getExtras().pmDecode(payloadJson);
    const source = fromPopupSeq > 0
      ? ((_popupHandles && _popupHandles.get(fromPopupSeq)) || null)
      : (_openerProxy || ($.actOp(7) ? _ensureOpenerProxy() : null));
    fire(W, new MessageEvent('message', { data, origin: senderOrigin, source }));
  },
  installBinding(name, targetObj) {
    const fn = function (payload) {
      if (arguments.length !== 1 || typeof payload !== 'string') {
        throw new TypeError('binding should be called with a single string argument');
      }
      $.plat(453, name, payload);
    };
    _ODP(targetObj || W, name, { value: fn, writable: true, configurable: true, enumerable: true });
  }
};
})
