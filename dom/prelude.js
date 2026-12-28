// The web platform classes, over the native arena operations in `$`. Runs once per page.
(function ($, W) {
'use strict';
const def = (o, props) => { for (const k of Reflect.ownKeys(props)) { const d = Object.getOwnPropertyDescriptor(props, k); d.enumerable = false; Object.defineProperty(o, k, d); } return o; };
const expose = o => def(W, o);
const lazy = (n, make) => Object.defineProperty(W, n, { configurable: true, enumerable: false, get() { const v = make(); Object.defineProperty(W, n, { value: v, writable: true, enumerable: false, configurable: true }); return v; }, set(v) { Object.defineProperty(W, n, { value: v, writable: true, enumerable: false, configurable: true }); } });
const ID = Symbol('id'), LS = Symbol('listeners'), HANDLERS = Symbol('handlers');
const nodes = new Map();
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
    this.target = null; this.currentTarget = null; this.eventPhase = 0; this.defaultPrevented = false; this.isTrusted = false;
    this.timeStamp = $.now() - $.started(); def(this, { _stop: 0, _path: [], _passive: false });
  }
  preventDefault() { if (this.cancelable && !this._passive) this.defaultPrevented = true; }
  stopPropagation() { this._stop = Math.max(this._stop, 1); }
  stopImmediatePropagation() { this._stop = 2; }
  composedPath() { return this._path.slice(); }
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
const MouseEvent = sub('MouseEvent', UIEvent, { button: 0, buttons: 0, clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, offsetX: 0, offsetY: 0, relatedTarget: null, ...mods });
def(MouseEvent.prototype, { getModifierState: getModState, initMouseEvent(t, b, c, v, d, sx, sy, cx, cy, ck, ak, sk, mk, btn, rt) { this.initEvent(t, b, c); this.view = v || null; this.detail = d || 0; this.screenX = sx || 0; this.screenY = sy || 0; this.clientX = cx || 0; this.clientY = cy || 0; this.ctrlKey = !!ck; this.altKey = !!ak; this.shiftKey = !!sk; this.metaKey = !!mk; this.button = btn || 0; this.relatedTarget = rt || null; } });
const PointerEvent = sub('PointerEvent', MouseEvent, { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: 0 });
const KeyboardEvent = sub('KeyboardEvent', UIEvent, { key: '', code: '', keyCode: 0, which: 0, charCode: 0, repeat: false, isComposing: false, location: 0, ...mods });
def(KeyboardEvent.prototype, { getModifierState: getModState, DOM_KEY_LOCATION_STANDARD: 0, DOM_KEY_LOCATION_LEFT: 1, DOM_KEY_LOCATION_RIGHT: 2, DOM_KEY_LOCATION_NUMPAD: 3 });
Object.assign(KeyboardEvent, { DOM_KEY_LOCATION_STANDARD: 0, DOM_KEY_LOCATION_LEFT: 1, DOM_KEY_LOCATION_RIGHT: 2, DOM_KEY_LOCATION_NUMPAD: 3 });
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

const report = e => { console.error('Uncaught', e); try { const ev = new ErrorEvent('error', { cancelable: true, message: e && e.message ? String(e.message) : String(e), error: e }); fire(W, ev); } catch {} };
const invoke = (t, ev, phase) => {
  const all = t[LS] && t[LS].get(ev.type);
  if (!all || all.length === 0) return;
  if (all.length === 1) {
    const l = all[0];
    if (ev._stop === 2 || l.gone || (phase === 1 && !l.capture) || (phase === 3 && l.capture)) return;
    if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);
    ev.currentTarget = t; ev._passive = l.passive;
    try { typeof l.fn === 'function' ? l.fn.call(t, ev) : l.fn.handleEvent(ev); } catch (e) { report(e); }
    return;
  }
  for (const l of all.slice()) {
    if (ev._stop === 2) return;
    if (l.gone || (phase === 1 && !l.capture) || (phase === 3 && l.capture)) continue;
    if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);
    ev.currentTarget = t; ev._passive = l.passive;
    try { typeof l.fn === 'function' ? l.fn.call(t, ev) : l.fn.handleEvent(ev); } catch (e) { report(e); }
  }
};
const parentOf = (t, composed) => t instanceof Node ? (t.parentNode || (t === document ? W : (composed && t instanceof ShadowRoot ? t.host : null))) : null;
const fire = (t, ev) => {
  const path = [t]; for (let p = parentOf(t, ev.composed); p; p = parentOf(p, ev.composed)) if (p !== W || ev.type !== 'load') path.push(p);
  ev.target = t; ev._path = path; ev._stop = 0;
  ev.eventPhase = 1; for (let i = path.length - 1; i > 0 && !ev._stop; i--) invoke(path[i], ev, 1);
  if (!ev._stop) { ev.eventPhase = 2; invoke(t, ev, 2); }
  if (ev.bubbles) { ev.eventPhase = 3; for (let i = 1; i < path.length && !ev._stop; i++) invoke(path[i], ev, 3); }
  ev.eventPhase = 0; ev.currentTarget = null;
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
    if (!map) Object.defineProperty(self, LS, { value: map = new Map() });
    const key = String(type);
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
    const self = this == null ? W : this;
    const all = self[LS] && self[LS].get(String(type)); if (!all) return;
    const cap = typeof o === 'boolean' ? o : !!(o && o.capture), i = all.findIndex(l => l.fn === fn && l.capture === cap);
    if (i >= 0) { all[i].gone = true; all.splice(i, 1); }
  }
  dispatchEvent(ev) { const self = this == null ? W : this; if (!(ev instanceof Event)) throw new TypeError("parameter 1 is not of type 'Event'"); return fire(self, ev); }
}
// `onclick`-style properties: one listener slot each, kept in first-assignment order.
let HD = Object.create(null);
const hDesc = n => HD[n] || (HD[n] = { configurable: true, enumerable: true,
  get() { return this[HANDLERS] && this[HANDLERS][n] || null; },
  set(f) {
    if (!this[HANDLERS]) Object.defineProperty(this, HANDLERS, { value: {} });
    const h = this[HANDLERS], fresh = !(n in h); h[n] = typeof f === 'function' ? f : null;
    if (fresh) this.addEventListener(n, function (ev) { const g = h[n]; if (!g) return; const r = n === 'error' && this === W ? g.call(this, ev.message, ev.filename, ev.lineno, ev.colno, ev.error) : g.call(this, ev); if (r === false) ev.preventDefault(); });
  } });
const handlers = (proto, names) => { for (const n of names) Object.defineProperty(proto, 'on' + n, hDesc(n)); };
const EVENTS = 'abort animationend animationstart auxclick beforeinput blur cancel change click close contextmenu copy cut dblclick drag dragend dragenter dragleave dragover dragstart drop error focus focusin focusout input invalid keydown keypress keyup load loadend loadstart mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup paste pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup progress readystatechange reset resize scroll select submit timeout toggle touchcancel touchend touchmove touchstart transitionend wheel'.split(' ');
const EVENTS_SET = new Set(EVENTS);

// ---- Nodes ----
const ID_DESC = { value: 0 };
const FORM_PROXY = {
  get(t, k, r) {
    if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, r);
    const els = r.elements;
    if (/^\d+$/.test(k)) return els[+k];
    const hits = els.filter(e => e.getAttribute('name') === k || e.id === k);
    if (hits.length === 0) return undefined;
    if (hits.length === 1) return hits[0];
    const nl = listOf(hits);
    Object.defineProperty(nl, 'value', {
      get() { const c = hits.find(x => x.checked); return c ? c.value : ''; },
      set(v) { v = String(v); for (const x of hits) if (x.type === 'radio') x.checked = (x.value === v); },
      configurable: true
    });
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
  let n = Object.create(proto);
  ID_DESC.value = id;
  Object.defineProperty(n, ID, ID_DESC);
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
    if ($.ns(id)) C = $.name(id) === 'svg' ? SVGSVGElement : SVGElement;
    else { const nm = $.name(id); C = TAGS[nm] || (nm.includes('-') ? HTMLElement : HTMLUnknownElement); }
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
class NodeList extends Array { static get [Symbol.species]() { return Array; } item(i) { return this[i] || null; } namedItem(n) { return this.find(e => e.id === n || e.getAttribute('name') === n) || null; } }
const HTMLCollection = NodeList;
const kids = (id, elems) => { const out = []; for (let c = $.first(id); c >= 0; c = $.next(c)) if (!elems || $.kind(c) === 1) out.push(wrap(c)); return listOf(out); };
const toNode = x => x instanceof Node ? x : document.createTextNode(String(x));
const observers = new Set();
const mutated = (target, rec) => { if (observers.size === 0) return; for (const o of observers) o._see(target, rec); };
let pendingScripts = [];
const attached = id => $.within(id, 0);
const placed = n => { // Newly connected scripts run, and custom elements connect.
  const root = n[ID];
  if (root === undefined) return;
  if (n instanceof CharacterData) return;
  const hits = $.scanPlaced(root, registry.size > 0);
  if (!hits) return;
  for (let i = 0; i < hits.length; i++) {
    const id = hits[i], name = $.name(id);
    if (name === 'script' && !$.ran(id)) { const e = wrap(id); $.script(id); void e; }
    else if (name.includes('-')) { const e = wrap(id); if (e.connectedCallback && !e._on) { def(e, { _on: true }); try { e.connectedCallback(); } catch (x) { report(x); } } }
  }
};
const unplaced = n => { if (n instanceof Element && n._on) { def(n, { _on: false }); if (n.disconnectedCallback) try { n.disconnectedCallback(); } catch (x) { report(x); } } };
const insert = (parent, n, before) => {
  const p = idOf(parent), c = idOf(n);
  if ($.within(p, c)) throw new DOMException('The new child element contains the parent.', 'HierarchyRequestError');
  if (before && before.parentNode !== parent) throw new DOMException('The node before which the new node is to be inserted is not a child of this node.', 'NotFoundError');
  const b = before ? idOf(before) : -1;
  if (!(n instanceof DocumentFragment)) {
    const prev = before ? before.previousSibling : parent.lastChild;
    if (b !== c) $.insert(p, c, b);
    if (observers.size > 0) mutated(parent, { type: 'childList', addedNodes: listOf([n]), removedNodes: listOf([]), previousSibling: prev === n ? null : prev, nextSibling: before || null });
    placed(n);
    return n;
  }
  const items = [...n.childNodes];
  const prev = before ? before.previousSibling : parent.lastChild;
  for (const i of items) { if (b === i[ID]) continue; $.insert(p, i[ID], b); }
  if (items.length && observers.size > 0) mutated(parent, { type: 'childList', addedNodes: listOf(items.slice()), removedNodes: listOf([]), previousSibling: prev, nextSibling: before || null });
  for (const i of items) placed(i);
  return n;
};
class Node extends EventTarget {
  get nodeType() { return $.kind(this[ID]); }
  get nodeName() { const k = this.nodeType; return k === 1 ? this.tagName : k === 3 ? '#text' : k === 8 ? '#comment' : k === 9 ? '#document' : k === 11 ? '#document-fragment' : $.name(this[ID]); }
  get nodeValue() { return null; } set nodeValue(v) {}
  get ownerDocument() { return this === document ? null : document; }
  get baseURI() { return document.baseURI; }
  get parentNode() { return wrap($.parent(this[ID])); }
  get parentElement() { const p = this.parentNode; return p instanceof Element ? p : null; }
  get childNodes() { return kids(this[ID]); }
  get firstChild() { return wrap($.first(this[ID])); } get lastChild() { return wrap($.last(this[ID])); }
  get previousSibling() { return wrap($.prev(this[ID])); } get nextSibling() { return wrap($.next(this[ID])); }
  get isConnected() { return attached(this[ID]); }
  get textContent() { return $.textContent(this[ID]); }
  set textContent(v) { if (observers.size === 0) { $.setTextContent(this[ID], str(v)); return; } const old = this.childNodes; $.setTextContent(this[ID], str(v)); mutated(this, { type: 'childList', addedNodes: this.childNodes, removedNodes: old }); }
  hasChildNodes() { return $.first(this[ID]) >= 0; }
  getRootNode(o) { let n = this; while (n.parentNode) n = n.parentNode; if (o && o.composed && n instanceof ShadowRoot && n.host) return n.host.getRootNode(o); return n; }
  contains(o) { return !!o && $.within(idOf(o), this[ID]); }
  appendChild(n) { return insert(this, n, null); }
  insertBefore(n, b) { return insert(this, n, b || null); }
  removeChild(n) { if (idOf(n) === undefined || n.parentNode !== this) throw new DOMException('The node to be removed is not a child of this node.', 'NotFoundError'); const prev = observers.size > 0 ? n.previousSibling : null, next = observers.size > 0 ? n.nextSibling : null; $.detach(n[ID]); if (observers.size > 0) mutated(this, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]), previousSibling: prev, nextSibling: next }); unplaced(n); return n; }
  replaceChild(n, old) { const next = old.nextSibling === n ? n.nextSibling : old.nextSibling; this.removeChild(old); insert(this, n, next); return old; }
  cloneNode(deep) { return wrap($.clone(this[ID], !!deep)); }
  isSameNode(o) { return this === o; }
  isEqualNode(o) { return !!o && $.html(this[ID], true) === $.html(idOf(o), true); }
  normalize() {}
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
  getElementsByTagName(n) { return this.querySelectorAll(n === '*' ? '*' : CSS.escape(n)); },
  getElementsByClassName(n) { const cs = String(n).trim().split(/\s+/).filter(Boolean); return cs.length ? this.querySelectorAll(cs.map(c => '.' + CSS.escape(c)).join('')) : listOf([]); },
  get children() { return kids(this[ID], true); }, get childElementCount() { return this.children.length; },
  get firstElementChild() { return this.children[0] || null; }, get lastElementChild() { const c = this.children; return c[c.length - 1] || null; } };
class CharacterData extends Node {
  get data() { return $.text(this[ID]); } set data(v) { if (observers.size === 0) { $.setText(this[ID], str(v)); return; } const old = this.data; $.setText(this[ID], str(v)); mutated(this, { type: 'characterData', oldValue: old }); }
  get nodeValue() { return this.data; } set nodeValue(v) { this.data = v; }
  get textContent() { return this.data; } set textContent(v) { this.data = v; }
  get length() { return this.data.length; }
  appendData(s) { this.data += s; } deleteData(a, n) { this.replaceData(a, n, ''); } insertData(a, s) { this.replaceData(a, 0, s); }
  replaceData(a, n, s) { const d = this.data; this.data = d.slice(0, a) + s + d.slice(a + n); } substringData(a, n) { return this.data.substr(a, n); }
}
def(CharacterData.prototype, childNode);
class Text extends CharacterData { constructor(s = '') { return wrap($.create(3, '', String(s), 0)); } get wholeText() { return this.data; } splitText(i) { const d = this.data, t = document.createTextNode(d.slice(i)); this.data = d.slice(0, i); if (this.parentNode) insert(this.parentNode, t, this.nextSibling); return t; } }
class Comment extends CharacterData { constructor(s = '') { return wrap($.create(8, '', String(s), 0)); } }
class DocumentType extends Node { get name() { return $.name(this[ID]); } get publicId() { return ''; } get systemId() { return ''; } }
def(DocumentType.prototype, childNode);
class DocumentFragment extends Node { constructor() { return wrap($.create(11, '', '', 0)); } getElementById(i) { return this.querySelector('#' + CSS.escape(i)); } }
def(DocumentFragment.prototype, parentNode);
class ShadowRoot extends DocumentFragment {
  constructor() { illegal(); }
  get innerHTML() { return $.html(this[ID], false); }
  set innerHTML(v) { $.setHtml(this[ID], str(v)); }
  get activeElement() { return focused && this.contains(focused) ? focused : null; }
  getAnimations() { return []; }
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
  forEach(f, t) { this._l().forEach((x, i) => f.call(t, x, i, this)); } toString() { return this.value; }
  entries() { return this._l().entries(); } keys() { return this._l().keys(); } values() { return this._l().values(); } [Symbol.iterator]() { return this._l().values(); }
}
const camel = s => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase()), dash = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const styleOf = e => {
  const read = () => { const o = {}; for (const d of (e.getAttribute('style') || '').split(/;(?![^(]*\))/)) { const i = d.indexOf(':'); if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); } return o; };
  const write = o => { const s = Object.entries(o).map(([k, v]) => `${k}: ${v};`).join(' '); if (s) e.setAttribute('style', s); else e.removeAttribute('style'); };
  const api = { getPropertyValue: k => (read()[k] || '').replace(/\s*!important$/, ''), getPropertyPriority: k => /!important$/.test(read()[k] || '') ? 'important' : '',
    setProperty(k, v, p) { const o = read(); if (v === '' || v === null) delete o[k]; else o[k] = String(v) + (p ? ' !important' : ''); write(o); },
    removeProperty(k) { const o = read(), v = o[k] || ''; delete o[k]; write(o); return v; }, item: i => Object.keys(read())[i] || '' };
  const name = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-');
  return new Proxy(api, { get: (t, k) => typeof k === 'symbol' ? undefined : k in t ? t[k] : k === 'cssText' ? e.getAttribute('style') || '' : k === 'length' ? Object.keys(read()).length : t.getPropertyValue(name(k)),
    set: (t, k, v) => { if (k === 'cssText') e.setAttribute('style', v); else t.setProperty(name(k), v); return true; }, has: () => true });
};
const cache = (e, k, make) => { if (!e[k]) Object.defineProperty(e, k, { value: make() }); return e[k]; };
const mkRect = (x = 0, y = 0, w = 0, h = 0) => ({ x, y, top: y, left: x, right: x + w, bottom: y + h, width: w, height: h, toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height, top: this.top, right: this.right, bottom: this.bottom, left: this.left }; } });
const rect = () => mkRect(0, 0, 0, 0);
class Attr { constructor(e, n) { def(this, { ownerElement: e }); this.name = n; } get localName() { return this.name; } get nodeName() { return this.name; } get value() { return this.ownerElement.getAttribute(this.name) || ''; } set value(v) { this.ownerElement.setAttribute(this.name, v); } get specified() { return true; } }
class Element extends Node {
  get tagName() { const n = $.name(this[ID]); return $.ns(this[ID]) ? n : n.toUpperCase(); } get localName() { return $.name(this[ID]); } get prefix() { return null; }
  get namespaceURI() { return ['http://www.w3.org/1999/xhtml', 'http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML'][$.ns(this[ID])]; }
  _k(n) { n = String(n); return $.ns(this[ID]) ? n : n.toLowerCase(); }
  getAttribute(n) { return $.attr(this[ID], this._k(n)); } hasAttribute(n) { return $.attr(this[ID], this._k(n)) !== null; } hasAttributes() { return $.attrs(this[ID]).length > 0; }
  setAttribute(n, v) { n = this._k(n); if (n === '' || /[\s"'>/=\0]/.test(n)) throw new DOMException(`'${n}' is not a valid attribute name.`, 'InvalidCharacterError'); const vs = String(v); const watch = observers.size > 0 || (this.constructor.observedAttributes && this.attributeChangedCallback); const old = watch ? $.attr(this[ID], n) : null; $.setAttr(this[ID], n, vs); if (watch || (n.length > 2 && n[0] === 'o' && n[1] === 'n')) this._changed(n, old, vs); }
  removeAttribute(n) { n = this._k(n); const old = $.attr(this[ID], n); if (old === null) return; $.removeAttr(this[ID], n); if (observers.size > 0 || (this.constructor.observedAttributes && this.attributeChangedCallback) || (n.length > 2 && n[0] === 'o' && n[1] === 'n')) this._changed(n, old, null); }
  _changed(n, old, v) { if (observers.size > 0) mutated(this, { type: 'attributes', attributeName: n, oldValue: old }); const o = this.constructor.observedAttributes; if (o && this.attributeChangedCallback && o.includes(n)) this.attributeChangedCallback(n, old, v); if (n.length > 2 && n[0] === 'o' && n[1] === 'n' && EVENTS_SET.has(n.slice(2))) inline(this, n.slice(2), v); }
  toggleAttribute(n, f) { const has = this.hasAttribute(n); if (f === undefined ? !has : f) { if (!has) this.setAttribute(n, ''); return true; } this.removeAttribute(n); return false; }
  getAttributeNS(x, n) { return this.getAttribute(n); } setAttributeNS(x, n, v) { this.setAttribute(n, v); } removeAttributeNS(x, n) { this.removeAttribute(n); } hasAttributeNS(x, n) { return this.hasAttribute(n); }
  getAttributeNames() { return $.attrs(this[ID]).filter((x, i) => i % 2 === 0); } getAttributeNode(n) { return this.hasAttribute(n) ? new Attr(this, this._k(n)) : null; }
  get attributes() { const l = this.getAttributeNames().map(n => new Attr(this, n)); for (const a of l) if (!(a.name in l)) l[a.name] = a; def(l, { item: i => l[i] || null, getNamedItem: n => l.find(a => a.name === n) || null }); return l; }
  get id() { return this.getAttribute('id') || ''; } set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; } set className(v) { this.setAttribute('class', v); }
  get classList() { return cache(this, '_cl', () => new DOMTokenList(this, 'class')); } set classList(v) { this.className = v; }
  get slot() { return this.getAttribute('slot') || ''; } get part() { return new DOMTokenList(this, 'part'); }
  get innerHTML() { return $.html(this[ID], false); }
  set innerHTML(v) { const old = this.childNodes; $.setHtml(this[ID], str(v)); mutated(this, { type: 'childList', addedNodes: this.childNodes, removedNodes: old }); old.forEach(unplaced); for (const e of this.querySelectorAll('*')) if (e.localName.includes('-')) placed(e); }
  get outerHTML() { return $.html(this[ID], true); } set outerHTML(v) { const t = document.createElement('template'); t.innerHTML = v; this.replaceWith(t.content); }
  insertAdjacentHTML(w, h) { const p = String(w).toLowerCase(); if ((p === 'beforebegin' || p === 'afterend') && !this.parentNode) throw new DOMException('The element has no parent.', 'NoModificationAllowedError'); const f = wrap($.fragment((p === 'afterbegin' || p === 'beforeend' ? this : this.parentElement || this)[ID], String(h))); this._adj(p, f); }
  insertAdjacentElement(w, e) { if (!(e instanceof Element)) throw new TypeError("Failed to execute 'insertAdjacentElement' on 'Element': parameter 2 is not of type 'Element'."); const p = String(w).toLowerCase(); if ((p === 'beforebegin' || p === 'afterend') && !this.parentNode) return null; this._adj(p, e); return e; }
  insertAdjacentText(w, s) { const p = String(w).toLowerCase(); if ((p === 'beforebegin' || p === 'afterend') && !this.parentNode) return; this._adj(p, document.createTextNode(s)); }
  _adj(w, n) { switch (String(w).toLowerCase()) { case 'beforebegin': insert(this.parentNode, n, this); break; case 'afterbegin': insert(this, n, this.firstChild); break; case 'beforeend': insert(this, n, null); break; case 'afterend': insert(this.parentNode, n, this.nextSibling); break; default: throw new DOMException('invalid position', 'SyntaxError'); } }
  matches(s) { const r = $.matches(this[ID], String(s)); if (r === null) throw new DOMException(`'${s}' is not a valid selector.`, 'SyntaxError'); return r; }
  closest(s) { for (let e = this; e; e = e.parentElement) if (e.matches(s)) return e; return null; }
  webkitMatchesSelector(s) { return this.matches(s); }
  getBoundingClientRect() { const b = $.layoutRect(this[ID]); return b ? mkRect(b[0], b[1], b[2], b[3]) : rect(); } getClientRects() { const b = $.layoutRect(this[ID]); return b ? [mkRect(b[0], b[1], b[2], b[3])] : []; } scrollIntoView() {} scroll() {} scrollTo() {} scrollBy() {}
  attachShadow(o = {}) { const f = makeNode(ShadowRoot.prototype, $.create(11, '', '', 0)); const mode = (o && o.mode) || 'open'; def(this, { shadowRoot: mode === 'closed' ? null : f }); def(f, { host: this, mode, delegatesFocus: !!(o && o.delegatesFocus), adoptedStyleSheets: [] }); return f; }
  animate() { return { finished: Promise.resolve(), cancel() {}, play() {}, pause() {}, finish() {}, addEventListener() {} }; } getAnimations() { return []; }
  setPointerCapture() {} releasePointerCapture() {} hasPointerCapture() { return false; }
  checkVisibility(o) { const vis = o && o.checkVisibilityCSS !== undefined ? !!o.checkVisibilityCSS : (o && o.visibilityProperty !== undefined ? !!o.visibilityProperty : true); return $.checkVisibility(this[ID], !!(o && (o.checkOpacity || o.opacityProperty)), vis); }
  isObscured() { return $.isObscured(this[ID]); }
}
for (const [i, n] of ['clientWidth', 'clientHeight', 'clientTop', 'clientLeft', 'scrollWidth', 'scrollHeight'].entries()) Object.defineProperty(Element.prototype, n, { get() { return $.layoutMetric(this[ID], i + 4); }, configurable: true });
for (const n of ['scrollTop', 'scrollLeft']) Object.defineProperty(Element.prototype, n, { get() { return 0; }, set() {}, configurable: true });
def(Element.prototype, childNode); def(Element.prototype, parentNode);
const inline = (e, n, code) => { if (code === null) { e['on' + n] = null; return; } let f; try { f = new Function('event', code); } catch (x) { report(x); return; } e['on' + n] = f; };
const upgrade = n => {
  const attrs = $.attrs(n[ID]);
  for (let i = 0; i < attrs.length; i += 2) {
    const a = attrs[i];
    if (a.length > 2 && a[0] === 'o' && a[1] === 'n' && EVENTS_SET.has(a.slice(2))) inline(n, a.slice(2), attrs[i + 1]);
  }
  if (registry.size > 0) { const C = registry.get($.name(n[ID])); if (C) construct(n, C); }
};
let RS = Object.create(null), RB = Object.create(null), RU = Object.create(null);
const reflect = (C, strs, bools = [], nums = []) => {
  for (const k of strs) { const a = { htmlFor: 'for', className: 'class', httpEquiv: 'http-equiv', acceptCharset: 'accept-charset', tabIndex: 'tabindex' }[k] || k.toLowerCase(); Object.defineProperty(C.prototype, k, RS[a] || (RS[a] = { get() { return this.getAttribute(a) || ''; }, set(v) { this.setAttribute(a, v); }, configurable: true, enumerable: true })); }
  for (const k of bools) Object.defineProperty(C.prototype, k, RB[k] || (RB[k] = { get() { return this.hasAttribute(k); }, set(v) { this.toggleAttribute(k, !!v); }, configurable: true, enumerable: true }));
  for (const [k, d] of nums) Object.defineProperty(C.prototype, k, { get() { const n = parseInt(this.getAttribute(k), 10); return isNaN(n) ? d : n; }, set(v) { this.setAttribute(k, v); }, configurable: true, enumerable: true });
};
const urls = (C, names) => { for (const k of names) Object.defineProperty(C.prototype, k, RU[k] || (RU[k] = { get() { const v = this.getAttribute(k); if (v === null) return ''; try { return new URL(v, document.baseURI).href; } catch { return v; } }, set(v) { this.setAttribute(k, v); }, configurable: true, enumerable: true })); };
let focused = null;
const focusTo = e => { if (focused === e) return; const old = focused; focused = e; if (old) { fire(old, new FocusEvent('blur')); fire(old, new FocusEvent('focusout', { bubbles: true })); } if (e) { fire(e, new FocusEvent('focus')); fire(e, new FocusEvent('focusin', { bubbles: true })); } };
class HTMLElement extends Element {
  constructor() { super(); const C = new.target; for (const [n, K] of registry) if (K === C) { if (building) { const b = building; building = null; return b; } const e = wrap($.create(1, n, '', 0)); return e; } illegal(); }
  get style() { return cache(this, '_st', () => styleOf(this)); } set style(v) { this.setAttribute('style', v); }
  get dataset() { const e = this, key = k => 'data-' + dash(k); return cache(this, '_ds', () => new Proxy({}, { get: (t, k) => typeof k === 'symbol' ? undefined : e.getAttribute(key(k)) ?? undefined, set: (t, k, v) => { e.setAttribute(key(k), v); return true; }, has: (t, k) => typeof k === 'string' && e.hasAttribute(key(k)), deleteProperty: (t, k) => { e.removeAttribute(key(k)); return true; }, ownKeys: () => e.getAttributeNames().filter(n => n.startsWith('data-')).map(n => camel(n.slice(5))), getOwnPropertyDescriptor: (t, k) => { const v = e.getAttribute(key(k)); return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; } })); }
  get innerText() { return $.innerText(this[ID]); } set innerText(v) { this.textContent = v; }
  get outerText() { return this.innerText; }
  get hidden() { return this.hasAttribute('hidden'); } set hidden(v) { this.toggleAttribute('hidden', !!v); }
  get tabIndex() { const n = parseInt(this.getAttribute('tabindex'), 10); return isNaN(n) ? (/^(a|button|input|select|textarea)$/.test(this.localName) ? 0 : -1) : n; } set tabIndex(v) { this.setAttribute('tabindex', v); }
  get isContentEditable() { const e = this.closest('[contenteditable]'); return !!e && e.getAttribute('contenteditable') !== 'false'; }
  get offsetParent() { return wrap($.offsetParent(this[ID])); }
  focus() { focusTo(this); } blur() { if (focused === this) focusTo(null); }
  click() { if (this.disabled) return; activate(this, new PointerEvent('click', { bubbles: true, cancelable: true, composed: true, view: W, detail: 1 })); }
}
for (const [i, n] of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft'].entries()) Object.defineProperty(HTMLElement.prototype, n, { get() { return $.layoutMetric(this[ID], i); }, configurable: true });
reflect(HTMLElement, ['title', 'lang', 'dir', 'accessKey', 'contentEditable', 'nonce', 'role'], ['autofocus', 'inert']);
handlers(HTMLElement.prototype, EVENTS);
class SVGAnimatedString {
  constructor(e) { def(this, { _e: e || null }); }
  get baseVal() { return this._e ? this._e.getAttribute('class') || '' : ''; }
  set baseVal(v) { if (this._e) this._e.setAttribute('class', v); }
  get animVal() { return this.baseVal; }
}
class SVGElement extends Element { get style() { return cache(this, '_st', () => styleOf(this)); } get className() { return new SVGAnimatedString(this); } get ownerSVGElement() { return this.parentElement && this.parentElement.closest('svg'); } getBBox() { return rect(); } focus() { focusTo(this); } blur() {} }
class SVGSVGElement extends SVGElement {}
def(SVGElement.prototype, { get dataset() { return Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'dataset').get.call(this); } }); handlers(SVGElement.prototype, EVENTS);
class HTMLUnknownElement extends HTMLElement {}
const TAGS = {};
const tag = (name, C, ...tags) => { Object.defineProperty(C, 'name', { value: name }); expose({ [name]: C }); for (const t of tags) TAGS[t] = C; return C; };
for (const t of 'abbr address article aside b bdi bdo cite code dd dfn dt em figcaption figure footer header hgroup i kbd main mark nav noscript rp rt ruby s samp section small strong sub summary sup u var wbr search center font'.split(' ')) TAGS[t] = HTMLElement;
for (const [n, ...t] of [['HTMLDivElement', 'div'], ['HTMLSpanElement', 'span'], ['HTMLParagraphElement', 'p'], ['HTMLHeadingElement', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'], ['HTMLUListElement', 'ul'], ['HTMLOListElement', 'ol'], ['HTMLLIElement', 'li'], ['HTMLDListElement', 'dl'], ['HTMLBRElement', 'br'], ['HTMLHRElement', 'hr'], ['HTMLPreElement', 'pre', 'listing'], ['HTMLQuoteElement', 'blockquote', 'q'], ['HTMLBodyElement', 'body'], ['HTMLHeadElement', 'head'], ['HTMLHtmlElement', 'html'], ['HTMLTitleElement', 'title'], ['HTMLTableCaptionElement', 'caption'], ['HTMLTableColElement', 'col', 'colgroup'], ['HTMLPictureElement', 'picture'], ['HTMLMapElement', 'map'], ['HTMLDataListElement', 'datalist'], ['HTMLModElement', 'ins', 'del'], ['HTMLMenuElement', 'menu']]) tag(n, class extends HTMLElement {}, ...t);
tag('HTMLSlotElement', class extends HTMLElement {
  get name() { return this.getAttribute('name') || ''; }
  set name(v) { this.setAttribute('name', v); }
  assignedNodes(o) {
    const root = this.getRootNode();
    if (!(root instanceof ShadowRoot) || !root.host) return [];
    const nm = this.name;
    const out = [...root.host.childNodes].filter(n => n instanceof Element ? (n.getAttribute('slot') || '') === nm : nm === '');
    return out.length === 0 && o && o.flatten ? [...this.childNodes] : out;
  }
  assignedElements(o) { return this.assignedNodes(o).filter(n => n instanceof Element); }
}, 'slot');
def(TAGS.title.prototype, { get text() { return this.textContent; }, set text(v) { this.textContent = v; } });
handlers(TAGS.body.prototype, ['hashchange', 'popstate', 'beforeunload', 'unload', 'message', 'storage']);

const urlParts = C => { for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin', 'username', 'password']) Object.defineProperty(C.prototype, k, { get() { try { return new URL(this.href)[k]; } catch { return ''; } }, set(v) { try { const u = new URL(this.href); u[k] = v; this.href = u.href; } catch {} }, configurable: true }); };
const HTMLAnchorElement = tag('HTMLAnchorElement', class extends HTMLElement { toString() { return this.href; } get text() { return this.textContent; } get relList() { return new DOMTokenList(this, 'rel'); } }, 'a');
reflect(HTMLAnchorElement, ['target', 'rel', 'download', 'hreflang', 'type', 'ping', 'referrerPolicy']); urls(HTMLAnchorElement, ['href']); urlParts(HTMLAnchorElement);
reflect(tag('HTMLAreaElement', class extends HTMLElement {}, 'area'), ['alt', 'coords', 'shape', 'target']); urls(TAGS.area, ['href']);
const HTMLImageElement = tag('HTMLImageElement', class extends HTMLElement { get complete() { return true; } get naturalWidth() { return 0; } get naturalHeight() { return 0; } get currentSrc() { return this.src; } decode() { return Promise.resolve(); } }, 'img');
reflect(HTMLImageElement, ['alt', 'srcset', 'sizes', 'crossOrigin', 'loading', 'decoding', 'useMap'], ['isMap'], [['width', 0], ['height', 0]]); urls(HTMLImageElement, ['src']);
expose({ Image: function Image(w, h) { const i = document.createElement('img'); if (w !== undefined) i.width = w; if (h !== undefined) i.height = h; return i; } });
const formControl = C => Object.defineProperty(C.prototype, 'form', { get() { const f = this.getAttribute('form'); return f ? document.getElementById(f) : this.closest('form'); }, configurable: true });
const validity = C => def(C.prototype, { get willValidate() { return !this.disabled; }, get validationMessage() { return this._msg || (this.validity.valid ? '' : 'Please fill out this field.'); }, setCustomValidity(m) { def(this, { _msg: String(m) }); }, checkValidity() { const ok = this.validity.valid; if (!ok) fire(this, new Event('invalid', { cancelable: true })); return ok; }, reportValidity() { return this.checkValidity(); },
  get validity() { const v = String(this.value ?? ''), t = this.type, r = this.hasAttribute('required') && !this.disabled && (t === 'checkbox' ? !this.checked : t === 'radio' ? !this._group().some(x => x.checked) : v === ''), bad = v !== '' && (t === 'email' ? !/^[^\s@]+@[^\s@]+$/.test(v) : t === 'url' ? !URL.canParse(v) : false), p = this.getAttribute('pattern'), pm = !!p && v !== '' && !new RegExp(`^(?:${p})$`).test(v), s = !!this._msg; return { valid: !r && !bad && !pm && !s, valueMissing: r, typeMismatch: bad, patternMismatch: pm, customError: s, badInput: false, rangeOverflow: false, rangeUnderflow: false, stepMismatch: false, tooLong: false, tooShort: false }; },
  get labels() { const id = this.id; return listOf([...(id ? document.querySelectorAll(`label[for="${CSS.escape(id)}"]`) : []), ...(this.closest('label') ? [this.closest('label')] : [])]); } });
const HTMLInputElement = tag('HTMLInputElement', class extends HTMLElement {
  get type() { const t = (this.getAttribute('type') || 'text').toLowerCase(); return /^(hidden|text|search|tel|url|email|password|date|month|week|time|datetime-local|number|range|color|checkbox|radio|file|submit|image|reset|button)$/.test(t) ? t : 'text'; } set type(v) { this.setAttribute('type', v); }
  get value() { const t = this.type; if (t === 'checkbox' || t === 'radio') return this.getAttribute('value') ?? 'on'; if (/^(hidden|submit|image|reset|button)$/.test(t)) return this.getAttribute('value') || ''; if (t === 'file') return ''; return $.value(this[ID]) ?? (this.getAttribute('value') || ''); }
  set value(v) { v = str(v); if (/^(checkbox|radio|hidden|submit|image|reset|button)$/.test(this.type)) this.setAttribute('value', v); else $.setValue(this[ID], this.type === 'number' && v !== '' && isNaN(Number(v)) ? '' : v.replace(/[\r\n]/g, '')); }
  get checked() { return $.checked(this[ID]); } set checked(v) { if (v && this.type === 'radio') for (const r of this._group()) if (r !== this) $.setChecked(r[ID], false); $.setChecked(this[ID], !!v); }
  _group() { const n = this.name; if (!n) return [this]; const root = this.form || this.getRootNode(); return [...root.querySelectorAll('input')].filter(r => r.type === 'radio' && r.name === n && r.form === this.form); }
  get defaultValue() { return this.getAttribute('value') || ''; } set defaultValue(v) { this.setAttribute('value', v); }
  get defaultChecked() { return this.hasAttribute('checked'); } set defaultChecked(v) { this.toggleAttribute('checked', !!v); }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); } get files() { return []; } get list() { return document.getElementById(this.getAttribute('list')); }
  get selectionStart() { return this._ss ?? this.value.length; } set selectionStart(v) { def(this, { _ss: v }); } get selectionEnd() { return this._se ?? this.value.length; } set selectionEnd(v) { def(this, { _se: v }); }
  setSelectionRange(a, b) { def(this, { _ss: a, _se: b }); } select() {}
}, 'input');
reflect(HTMLInputElement, ['name', 'placeholder', 'autocomplete', 'min', 'max', 'step', 'pattern', 'accept', 'alt', 'formAction', 'formMethod', 'inputMode'], ['disabled', 'required', 'multiple', 'indeterminate'], [['maxLength', -1], ['minLength', -1], ['size', 20]]); urls(HTMLInputElement, ['src']); formControl(HTMLInputElement); validity(HTMLInputElement);
Object.defineProperty(HTMLInputElement.prototype, 'readOnly', { get() { return this.hasAttribute('readonly'); }, set(v) { this.toggleAttribute('readonly', !!v); }, configurable: true });
const HTMLTextAreaElement = tag('HTMLTextAreaElement', class extends HTMLElement { get type() { return 'textarea'; } get value() { return $.value(this[ID]) ?? this.textContent; } set value(v) { $.setValue(this[ID], str(v)); } get defaultValue() { return this.textContent; } set defaultValue(v) { this.textContent = v; } get textLength() { return this.value.length; } get selectionStart() { return this.value.length; } get selectionEnd() { return this.value.length; } setSelectionRange() {} select() {} }, 'textarea');
reflect(HTMLTextAreaElement, ['name', 'placeholder', 'autocomplete', 'wrap'], ['disabled', 'required'], [['rows', 2], ['cols', 20], ['maxLength', -1]]); formControl(HTMLTextAreaElement); validity(HTMLTextAreaElement);
Object.defineProperty(HTMLTextAreaElement.prototype, 'readOnly', { get() { return this.hasAttribute('readonly'); }, set(v) { this.toggleAttribute('readonly', !!v); }, configurable: true });
const HTMLOptionElement = tag('HTMLOptionElement', class extends HTMLElement { get value() { return this.getAttribute('value') ?? this.text; } set value(v) { this.setAttribute('value', v); } get text() { return this.textContent.replace(/\s+/g, ' ').trim(); } set text(v) { this.textContent = v; } get label() { return this.getAttribute('label') || this.text; } get index() { const s = this.closest('select'); return s ? s.options.indexOf(this) : 0; } get form() { const s = this.closest('select'); return s && s.form; }
  get selected() { const s = this.closest('select'); return s && !s.multiple ? s.selectedOptions[0] === this : $.checked(this[ID]); } set selected(v) { const s = this.closest('select'); if (v && s && !s.multiple) for (const o of s.options) $.setChecked(o[ID], false); $.setChecked(this[ID], !!v); } get defaultSelected() { return this.hasAttribute('selected'); } set defaultSelected(v) { this.toggleAttribute('selected', !!v); } }, 'option');
reflect(HTMLOptionElement, [], ['disabled']); reflect(tag('HTMLOptGroupElement', class extends HTMLElement {}, 'optgroup'), ['label'], ['disabled']);
expose({ Option: function Option(t = '', v, d, s) { const o = document.createElement('option'); o.text = t; if (v !== undefined) o.value = v; if (d) o.setAttribute('selected', ''); if (s) o.selected = true; return o; } });
const HTMLSelectElement = tag('HTMLSelectElement', class extends HTMLElement { get options() { return this.querySelectorAll('option'); } get type() { return this.multiple ? 'select-multiple' : 'select-one'; } get length() { return this.options.length; }
  get selectedOptions() { const all = this.options, on = all.filter(o => $.checked(o[ID])); if (this.multiple) return listOf(on); const one = on[on.length - 1] || all.find(o => !o.disabled); return listOf(one ? [one] : []); }
  get selectedIndex() { const o = this.selectedOptions[0]; return o ? this.options.indexOf(o) : -1; } set selectedIndex(i) { this.options.forEach((o, k) => $.setChecked(o[ID], k === i)); }
  get value() { const o = this.selectedOptions[0]; return o ? o.value : ''; } set value(v) { const all = this.options, hit = all.find(o => o.value === String(v)); all.forEach(o => $.setChecked(o[ID], o === hit)); }
  item(i) { return this.options[i] || null; } add(o, b) { insert(this, o, typeof b === 'number' ? this.options[b] : b || null); } remove(i) { if (i === undefined) childNode.remove.call(this); else if (this.options[i]) this.options[i].remove(); } }, 'select');
reflect(HTMLSelectElement, ['name', 'autocomplete'], ['disabled', 'required', 'multiple'], [['size', 0]]); formControl(HTMLSelectElement); validity(HTMLSelectElement);
const HTMLButtonElement = tag('HTMLButtonElement', class extends HTMLElement { get type() { const t = (this.getAttribute('type') || '').toLowerCase(); return t === 'button' || t === 'reset' ? t : 'submit'; } set type(v) { this.setAttribute('type', v); } }, 'button');
reflect(HTMLButtonElement, ['name', 'value', 'formAction', 'formMethod'], ['disabled']); formControl(HTMLButtonElement); validity(HTMLButtonElement);
const HTMLFormElement = tag('HTMLFormElement', class extends HTMLElement {
  get elements() { const root = this.isConnected ? document : this, l = listOf([...root.querySelectorAll('button,input,select,textarea,fieldset,output')].filter(e => e.form === this && e.type !== 'image')); for (const e of l) { const n = e.getAttribute('name') || e.id; if (n && !(n in l)) def(l, { [n]: e }); } return l; }
  get length() { return this.elements.length; } get action() { const a = this.getAttribute('action'); try { return new URL(a || document.URL, document.baseURI).href; } catch { return a; } } set action(v) { this.setAttribute('action', v); }
  get method() { const m = (this.getAttribute('method') || 'get').toLowerCase(); return m === 'post' || m === 'dialog' ? m : 'get'; } set method(v) { this.setAttribute('method', v); }
  get enctype() { const e = (this.getAttribute('enctype') || '').toLowerCase(); return e === 'multipart/form-data' || e === 'text/plain' ? e : 'application/x-www-form-urlencoded'; } set enctype(v) { this.setAttribute('enctype', v); }
  checkValidity() { return this.elements.every(e => !e.checkValidity || e.checkValidity()); } reportValidity() { return this.checkValidity(); }
  submit() { sendForm(this, null); }
  requestSubmit(b = null) { if (!this.noValidate && !this.checkValidity()) return; if (fire(this, new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: b }))) sendForm(this, b); }
  reset() { if (!fire(this, new Event('reset', { bubbles: true, cancelable: true }))) return; for (const e of this.elements) { $.setValue(e[ID], null); $.setChecked(e[ID], null); if (e.options) for (const o of e.options) $.setChecked(o[ID], null); } }
}, 'form');
reflect(HTMLFormElement, ['name', 'target', 'acceptCharset', 'autocomplete']); Object.defineProperty(HTMLFormElement.prototype, 'noValidate', { get() { return this.hasAttribute('novalidate'); }, set(v) { this.toggleAttribute('novalidate', !!v); }, configurable: true });
const HTMLLabelElement = tag('HTMLLabelElement', class extends HTMLElement { get control() { const f = this.getAttribute('for'); return f ? document.getElementById(f) : this.querySelector('button,input:not([type=hidden]),select,textarea'); } get form() { const c = this.control; return c && c.form; } }, 'label'); reflect(HTMLLabelElement, ['htmlFor']);
const HTMLFieldSetElement = tag('HTMLFieldSetElement', class extends HTMLElement { get elements() { return this.querySelectorAll('button,input,select,textarea,fieldset,output'); } }, 'fieldset'); reflect(HTMLFieldSetElement, ['name'], ['disabled']); formControl(HTMLFieldSetElement); formControl(tag('HTMLLegendElement', class extends HTMLElement {}, 'legend'));
const HTMLOutputElement = tag('HTMLOutputElement', class extends HTMLElement { get value() { return this.textContent; } set value(v) { this.textContent = v; } }, 'output'); reflect(HTMLOutputElement, ['name']); formControl(HTMLOutputElement);
const HTMLTemplateElement = tag('HTMLTemplateElement', class extends HTMLElement { get content() { return wrap($.content(this[ID])); } }, 'template');
const HTMLScriptElement = tag('HTMLScriptElement', class extends HTMLElement { get text() { return this.textContent; } set text(v) { this.textContent = v; } static supports(t) { return t === 'classic' || t === 'module' || t === 'importmap'; } }, 'script'); reflect(HTMLScriptElement, ['type', 'charset', 'crossOrigin', 'integrity'], ['async', 'defer', 'noModule']); urls(HTMLScriptElement, ['src']);
const HTMLLinkElement = tag('HTMLLinkElement', class extends HTMLElement { get relList() { return new DOMTokenList(this, 'rel'); } get sheet() { return null; } }, 'link'); reflect(HTMLLinkElement, ['rel', 'type', 'media', 'as', 'crossOrigin', 'integrity'], ['disabled']); urls(HTMLLinkElement, ['href']);
const HTMLStyleElement = tag('HTMLStyleElement', class extends HTMLElement { get sheet() { const el = this; return cache(this, '_sheet', () => { const base = el.textContent; return { cssRules: [], insertRule(r, i = 0) { this.cssRules.splice(i, 0, { cssText: String(r) }); el.textContent = (base ? base + '\n' : '') + this.cssRules.map(x => x.cssText).join('\n'); return i; }, deleteRule(i) { this.cssRules.splice(i, 1); el.textContent = (base ? base + '\n' : '') + this.cssRules.map(x => x.cssText).join('\n'); } }; }); } }, 'style'); reflect(HTMLStyleElement, ['media', 'type']);
const HTMLMetaElement = tag('HTMLMetaElement', class extends HTMLElement {}, 'meta'); reflect(HTMLMetaElement, ['name', 'content', 'httpEquiv', 'charset']); reflect(tag('HTMLBaseElement', class extends HTMLElement {}, 'base'), ['target']); urls(TAGS.base, ['href']);
const HTMLIFrameElement = tag('HTMLIFrameElement', class extends HTMLElement { get contentWindow() { return null; } get contentDocument() { return null; } }, 'iframe'); reflect(HTMLIFrameElement, ['name', 'allow', 'srcdoc', 'width', 'height', 'loading']); urls(HTMLIFrameElement, ['src']);
const HTMLMediaElement = class HTMLMediaElement extends HTMLElement { play() { return Promise.reject(new DOMException('media is not supported', 'NotSupportedError')); } pause() {} load() {} canPlayType() { return ''; } get paused() { return true; } get currentTime() { return 0; } get duration() { return NaN; } }; reflect(HTMLMediaElement, ['preload'], ['autoplay', 'controls', 'loop', 'muted']); urls(HTMLMediaElement, ['src']);
tag('HTMLVideoElement', class extends HTMLMediaElement {}, 'video'); tag('HTMLAudioElement', class extends HTMLMediaElement {}, 'audio'); reflect(tag('HTMLSourceElement', class extends HTMLElement {}, 'source'), ['type', 'media', 'srcset', 'sizes']);
tag('HTMLCanvasElement', class extends HTMLElement { getContext() { return null; } toDataURL() { return 'data:,'; } }, 'canvas');
const HTMLDialogElement = tag('HTMLDialogElement', class extends HTMLElement { show() { this.open = true; } showModal() { this.open = true; } close(v) { if (!this.open) return; this.open = false; if (v !== undefined) this.returnValue = String(v); fire(this, new Event('close')); } }, 'dialog'); reflect(HTMLDialogElement, [], ['open']); reflect(tag('HTMLDetailsElement', class extends HTMLElement {}, 'details'), [], ['open']);
const HTMLTableElement = tag('HTMLTableElement', class extends HTMLElement { get rows() { return this.querySelectorAll('tr'); } get tBodies() { return this.querySelectorAll('tbody'); } get tHead() { return this.querySelector('thead'); } get tFoot() { return this.querySelector('tfoot'); } insertRow(i = -1) { const r = document.createElement('tr'), b = this.tBodies[0] || this.appendChild(document.createElement('tbody')); insert(b, r, i < 0 ? null : b.children[i] || null); return r; } }, 'table'); void HTMLTableElement;
tag('HTMLTableSectionElement', class extends HTMLElement { get rows() { return this.children; } }, 'tbody', 'thead', 'tfoot'); tag('HTMLTableRowElement', class extends HTMLElement { get cells() { return this.children; } get rowIndex() { const t = this.closest('table'); return t ? t.rows.indexOf(this) : -1; } insertCell(i = -1) { const c = document.createElement('td'); insert(this, c, i < 0 ? null : this.children[i] || null); return c; } }, 'tr'); reflect(tag('HTMLTableCellElement', class extends HTMLElement { get cellIndex() { return this.parentElement ? this.parentElement.children.indexOf(this) : -1; } }, 'td', 'th'), ['scope', 'headers'], [], [['colSpan', 1], ['rowSpan', 1]]);
tag('HTMLProgressElement', class extends HTMLElement { get value() { return Number(this.getAttribute('value')) || 0; } set value(v) { this.setAttribute('value', v); } get max() { return Number(this.getAttribute('max')) || 1; } }, 'progress'); tag('HTMLMeterElement', class extends HTMLElement { get value() { return Number(this.getAttribute('value')) || 0; } }, 'meter'); tag('HTMLTimeElement', class extends HTMLElement { get dateTime() { return this.getAttribute('datetime') || this.textContent; } }, 'time'); tag('HTMLDataElement', class extends HTMLElement { get value() { return this.getAttribute('value') || ''; } }, 'data'); tag('HTMLObjectElement', class extends HTMLElement {}, 'object'); tag('HTMLEmbedElement', class extends HTMLElement {}, 'embed');

// ---- Custom elements ----
const registry = new Map(), waiting = new Map(); let building = null;
const construct = (n, C) => { if (n._made) return; def(n, { _made: true }); Object.setPrototypeOf(n, C.prototype); building = n; try { new C(); } catch (x) { report(x); } finally { building = null; } const o = C.observedAttributes || []; if (n.attributeChangedCallback) for (const a of o) if (n.hasAttribute(a)) n.attributeChangedCallback(a, null, n.getAttribute(a)); };
class CustomElementRegistry {
  define(name, C) { name = String(name); if (!/^[a-z][^A-Z\s]*-[^A-Z\s]*$/.test(name)) throw new DOMException(`"${name}" is not a valid custom element name`, 'SyntaxError'); if (registry.has(name)) throw new DOMException(`the name "${name}" has already been used`, 'NotSupportedError'); registry.set(name, C); for (const e of document.querySelectorAll(name)) { construct(e, C); placed(e); } if (waiting.has(name)) waiting.get(name).resolve(C); }
  get(n) { return registry.get(n); } whenDefined(n) { if (registry.has(n)) return Promise.resolve(registry.get(n)); if (!waiting.has(n)) waiting.set(n, Promise.withResolvers()); return waiting.get(n).promise; } upgrade() {}
}

// ---- Default actions ----
const activate = (e, ev) => {
  const box = e.closest ? e.closest('input') : null, kind = box && box.type; let undo = null;
  if (kind === 'checkbox' || kind === 'radio') { const was = kind === 'radio' ? box._group().filter(r => r.checked) : box.checked; box.checked = kind === 'radio' ? true : !box.checked; undo = () => { if (kind === 'radio') { box.checked = false; was.forEach(r => { r.checked = true; }); } else box.checked = was; }; }
  if (!fire(e, ev)) { if (undo) undo(); return false; }
  if (undo) { if (box.isConnected) { fire(box, new InputEvent('input', { bubbles: true })); fire(box, new Event('change', { bubbles: true })); } return true; }
  for (let n = e; n; n = n.parentElement) {
    const t = n.localName;
    if (t === 'a' && n.hasAttribute('href')) { const h = n.href; if (/^javascript:/i.test(h)) { try { (0, eval)(decodeURIComponent(h.slice(11))); } catch (x) { report(x); } } else go(h, false); break; }
    if ((t === 'button' || t === 'input') && !n.disabled) { const f = n.form; if (f && (n.type === 'submit' || n.type === 'image')) f.requestSubmit(n); else if (f && n.type === 'reset') f.reset(); break; }
    if (t === 'summary' && n.parentElement && n.parentElement.localName === 'details') { n.parentElement.open = !n.parentElement.open; fire(n.parentElement, new Event('toggle')); break; }
    if (t === 'label') { const c = n.control; if (c && !c.contains(e) && !c.disabled) { c.focus(); c.click(); } break; }
  }
  return true;
};
const entriesOf = (f, b) => { const out = []; for (const e of f.elements) { const n = e.name; if (!n || e.disabled || $.disabled(e[ID]) || e.localName === 'fieldset') continue; const t = e.type; if (/^(button|submit|reset|image)$/.test(t)) { if (e === b) out.push([n, e.value]); continue; } if ((t === 'checkbox' || t === 'radio') && !e.checked) continue; if (e.localName === 'select') { for (const o of e.selectedOptions) if (!o.disabled) out.push([n, o.value]); continue; } out.push([n, e.value]); } return out; };
const sendForm = (f, b) => {
  const fd = new FormData(f, b);
  const url = new URL((b && b.getAttribute('formaction')) ? new URL(b.getAttribute('formaction'), document.baseURI).href : f.action), method = ((b && b.getAttribute('formmethod')) || f.method).toLowerCase();
  if (method === 'dialog') { const d = f.closest('dialog'); if (d) d.close(b ? b.value : undefined); return; }
  const pairs = []; for (const [k, v] of fd) pairs.push([k, v instanceof Blob ? (v.name || 'blob') : v]);
  if (method === 'get') { url.search = new URLSearchParams(pairs).toString(); $.navigate(url.href, false, 'GET', '', ''); return; }
  if (f.enctype === 'multipart/form-data') { const m = multipart(fd); $.navigate(url.href, false, 'POST', $.abIs(m.body) ? new TextDecoder().decode(m.body) : m.body, m.type); return; }
  $.navigate(url.href, false, 'POST', new URLSearchParams(pairs).toString(), 'application/x-www-form-urlencoded');
};

// ---- Document ----
let ready = 'loading', current = null, _ex = null;
const getExtras = () => _ex || (_ex = (0, eval)($.extrasSrc())($, W, document, Node, Element, CharacterData, Text, DOMException, CSS, wrap, ID, rect, def));
class Document extends Node {
  get URL() { return $.url(); } get documentURI() { return $.url(); } get baseURI() { const b = this.querySelector('base[href]'); if (b) try { return new URL(b.getAttribute('href'), $.url()).href; } catch {} return $.url(); }
  get defaultView() { return W; } get location() { return location; } set location(v) { location.href = v; } get domain() { return location.hostname; } get referrer() { return $.referrer(); }
  get documentElement() { return this.children[0] || null; } get head() { return this.querySelector('html > head'); } get body() { return this.querySelector('html > body'); } get scrollingElement() { return this.documentElement; }
  get doctype() { return this.childNodes.find(n => n.nodeType === 10) || null; } get compatMode() { return $.quirks() ? 'BackCompat' : 'CSS1Compat'; } get characterSet() { return 'UTF-8'; } get charset() { return 'UTF-8'; } get contentType() { return 'text/html'; }
  get readyState() { return ready; } get currentScript() { return current; } get activeElement() { return focused && focused.isConnected ? focused : this.body; } get hidden() { return false; } get visibilityState() { return 'visible'; } hasFocus() { return true; }
  get title() { const t = this.querySelector('title'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : ''; } set title(v) { let t = this.querySelector('title'); if (!t && this.head) t = this.head.appendChild(this.createElement('title')); if (t) t.textContent = v; }
  get cookie() { return $.cookie(); } set cookie(v) { $.setCookie(String(v)); }
  get forms() { return this.querySelectorAll('form'); } get links() { return this.querySelectorAll('a[href],area[href]'); } get images() { return this.querySelectorAll('img'); } get scripts() { return this.querySelectorAll('script'); } get styleSheets() { return []; } get adoptedStyleSheets() { return cache(this, '_as', () => []); } set adoptedStyleSheets(v) { def(this, { _as: Array.from(v || []) }); } get all() { return this.querySelectorAll('*'); }
  get implementation() { return cache(this, '_im', () => new (getExtras().DOMImplementation)()); } get fonts() { return { ready: Promise.resolve(), load: () => Promise.resolve([]), addEventListener() {}, check: () => true }; }
  getElementById(i) { return wrap($.byId(0, String(i))); } getElementsByName(n) { return this.querySelectorAll(`[name="${CSS.escape(n)}"]`); }
  createElement(n) {
    const known = typeof n === 'string' && TAGS[n];
    if (known) return makeNode(known.prototype, $.create(1, n, '', 0));
    n = String(n).toLowerCase();
    if (!/^[a-z][^\s/>\0]*$/.test(n)) throw new DOMException(`The tag name provided ('${n}') is not a valid name.`, 'InvalidCharacterError');
    const C = TAGS[n] || (n.includes('-') ? HTMLElement : HTMLUnknownElement);
    const e = makeNode(C.prototype, $.create(1, n, '', 0));
    if (registry.size > 0) { const R = registry.get(n); if (R) construct(e, R); }
    return e;
  }
  createElementNS(ns, n) { const k = ns === 'http://www.w3.org/2000/svg' ? 1 : ns === 'http://www.w3.org/1998/Math/MathML' ? 2 : 0; return wrap($.create(1, k ? String(n) : String(n).toLowerCase(), '', k)); }
  createTextNode(s) { return makeNode(Text.prototype, $.create(3, '', String(s), 0)); } createComment(s) { return makeNode(Comment.prototype, $.create(8, '', String(s), 0)); } createDocumentFragment() { return makeNode(DocumentFragment.prototype, $.create(11, '', '', 0)); }
  createEvent(t) { const C = { mouseevent: MouseEvent, mouseevents: MouseEvent, customevent: CustomEvent, keyboardevent: KeyboardEvent, uievent: UIEvent, uievents: UIEvent }[String(t).toLowerCase()] || Event, e = new C(''); if (C === CustomEvent) def(e, { initCustomEvent(t, b, c, d) { e.initEvent(t, b, c); e.detail = d; } }); return e; }
  createRange() { return new (getExtras().Range)(); }
  evaluate(expr, ctx, ns, type, res) { return new (getExtras().XPathEvaluator)().evaluate(expr, ctx || this, ns, type, res); }
  createTreeWalker(root, what = 0xFFFFFFFF, filter = null) { const ok = n => (what >> (n.nodeType - 1) & 1) && (!filter || (typeof filter === 'function' ? filter(n) : filter.acceptNode(n)) === 1); return { root, currentNode: root, nextNode() { for (let i = $.following(this.currentNode[ID], root[ID]); i >= 0; i = $.following(i, root[ID])) { const n = wrap(i); if (ok(n)) return this.currentNode = n; } return null; } }; }
  createNodeIterator(r, w, f) { return this.createTreeWalker(r, w, f); }
  importNode(n, d) { return n.cloneNode(d); } adoptNode(n) { if (n.parentNode) n.parentNode.removeChild(n); return n; }
  getSelection() { return getExtras().getSelection(); } elementFromPoint(x, y) { return wrap($.elementFromPoint(Number(x), Number(y))); } execCommand() { return false; } queryCommandSupported() { return false; }
  write(...a) { const at = current && current.isConnected ? current : null, t = document.createElement('template'); t.innerHTML = a.join(''); if (at) at.after(t.content); else if (this.body) this.body.append(t.content); } writeln(...a) { this.write(...a, '\n'); } open() { return this; } close() {}
}
def(Document.prototype, parentNode); handlers(Document.prototype, [...EVENTS, 'visibilitychange', 'selectionchange', 'DOMContentLoaded']);
const document = wrap(0);

// ---- Navigation ----
let entries = null, at = 0;
const hist = () => entries || (entries = [{ url: $.url(), state: null }]);
const go = (url, replace) => {
  let u; try { u = new URL(url, document.baseURI); } catch { throw new DOMException(`'${url}' is not a valid URL.`, 'SyntaxError'); }
  const now = new URL($.url());
  if (u.hash && u.href.split('#')[0] === now.href.split('#')[0]) { if (u.href === now.href) return; const old = now.href; $.setUrl(u.href); const e = hist(); if (replace) e[at] = { url: u.href, state: null }; else { e.length = ++at; e.push({ url: u.href, state: null }); } setTimeout(() => fire(W, new HashChangeEvent('hashchange', { oldURL: old, newURL: u.href })), 0); return; }
  if (/^https?:$/.test(u.protocol)) $.navigate(u.href, !!replace, 'GET', '', '');
};
const location = {}; for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(location, k, { enumerable: true, get() { return new URL($.url())[k]; }, set(v) { const u = new URL($.url()); u[k] = v; go(u.href, false); } });
Object.defineProperties(location, { href: { enumerable: true, get: () => $.url(), set: v => go(String(v), false) }, origin: { enumerable: true, get: () => new URL($.url()).origin }, assign: { value: v => go(String(v), false) }, replace: { value: v => go(String(v), true) }, reload: { value: () => $.navigate($.url(), true, 'GET', '', '') }, toString: { value: () => $.url() }, ancestorOrigins: { value: [] } });
const change = (state, url, push) => { let href = $.url(); if (url !== undefined && url !== null) { const u = new URL(url, document.baseURI); if (u.origin !== location.origin) throw new DOMException(`A history state object with URL '${u.href}' cannot be created in a document with origin '${location.origin}'.`, 'SecurityError'); href = u.href; } state = structuredClone(state ?? null); const e = hist(); if (push) { e.length = ++at; e.push({ url: href, state }); } else e[at] = { url: href, state }; $.setUrl(href); };
class History { get length() { return hist().length; } get state() { return hist()[at].state; } get scrollRestoration() { return 'auto'; } set scrollRestoration(v) {} pushState(s, t, u) { change(s, u, true); } replaceState(s, t, u) { change(s, u, false); } back() { this.go(-1); } forward() { this.go(1); }
  go(n = 0) { if (!n) return location.reload(); setTimeout(() => { const e = hist(), to = at + n; if (to < 0 || to >= e.length) return; const old = $.url(); at = to; $.setUrl(e[at].url); fire(W, new PopStateEvent('popstate', { state: e[at].state })); if (old.split('#')[0] === e[at].url.split('#')[0] && old !== e[at].url) fire(W, new HashChangeEvent('hashchange', { oldURL: old, newURL: e[at].url })); }, 0); } }

// ---- Storage ----
class Storage { getItem(k) { return $.storeGet(this._k, String(k)); } setItem(k, v) { if (!$.storeSet(this._k, String(k), String(v))) throw new DOMException('Setting the value exceeded the quota.', 'QuotaExceededError'); } removeItem(k) { $.storeRemove(this._k, String(k)); } clear() { $.storeKeys(this._k).forEach(k => $.storeRemove(this._k, k)); } key(i) { return $.storeKeys(this._k)[i] ?? null; } get length() { return $.storeKeys(this._k).length; } }
const storage = kind => { const s = def(new Storage(), { _k: kind }); return new Proxy(s, { get: (t, k) => typeof k === 'symbol' || k in t ? (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) : t.getItem(k) ?? undefined, set: (t, k, v) => { t.setItem(k, v); return true; }, has: (t, k) => k in t || (typeof k === 'string' && t.getItem(k) !== null), deleteProperty: (t, k) => { t.removeItem(k); return true; }, ownKeys: () => $.storeKeys(kind), getOwnPropertyDescriptor: (t, k) => { const v = typeof k === 'string' ? t.getItem(k) : null; return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true }; } }); };

// ---- Timers ----
const timers = new Map(); let nextTimer = 1;
const schedule = (f, ms, args, every, kind = 0) => { const id = nextTimer++; ms = Math.max(0, Number(ms) || 0); timers.set(id, { f, args, every, ms, kind }); $.timer(id, ms); return id; };
const setTimeout = (f, ms, ...a) => schedule(f, ms, a, false, 0);
const clear = (id, kind) => { const n = Number(id), t = timers.get(n); if (!t || (kind !== undefined && t.kind !== kind)) return; timers.delete(n); $.untimer(n); };
const onTimer = id => { const t = timers.get(id); if (!t) return; if (t.every) $.timer(id, Math.max(t.ms, 4)); else timers.delete(id); try { typeof t.f === 'function' ? t.f.apply(W, t.args) : (0, eval)(String(t.f)); } catch (e) { report(e); } };
const requestAnimationFrame = f => { if (typeof f !== 'function') throw new TypeError("Failed to execute 'requestAnimationFrame': parameter 1 is not of type 'Function'."); return schedule(() => f($.now() - $.started()), 16, [], false, 1); };
const cancelAnimationFrame = id => clear(id, 1);
const requestIdleCallback = f => { if (typeof f !== 'function') throw new TypeError("Failed to execute 'requestIdleCallback': parameter 1 is not of type 'Function'."); return schedule(() => f({ didTimeout: false, timeRemaining: () => 50 }), 1, [], false, 2); };
const cancelIdleCallback = id => clear(id, 2);
expose({ setTimeout, setInterval: (f, ms, ...a) => schedule(f, ms, a, true, 0), clearTimeout: id => clear(id, 0), clearInterval: id => clear(id, 0), requestAnimationFrame, cancelAnimationFrame, requestIdleCallback, cancelIdleCallback, setImmediate: (f, ...a) => schedule(f, 0, a, false, 0) });

// ---- Binary Buffers, TypedArrays, DataView, TextEncoder/TextDecoder ----
const toIndex = v => { if (v === undefined) return 0; const n = Math.trunc(Number(v)) || 0; if (n < 0 || !Number.isFinite(n) || n > 9007199254740991) throw new RangeError('Invalid typed array length or offset'); return n; };
const clampIdx = (v, len, defVal) => { if (v === undefined) return defVal; const n = Math.trunc(Number(v)) || 0; return n < 0 ? Math.max(len + n, 0) : Math.min(n, len); };
const isBufSrc = x => $.abIs(x) || $.taKind(x) >= 0;
class ArrayBuffer {
  constructor(n = 0) { return $.abNew(toIndex(n), new.target.prototype); }
  get byteLength() { const n = $.abLen(this); if (n < 0) throw new TypeError('Method get ArrayBuffer.prototype.byteLength called on incompatible receiver'); return n; }
  slice(a, b) { const len = this.byteLength, s = clampIdx(a, len, 0), e = clampIdx(b, len, len); return $.abSlice(this, s, Math.max(e, s), ArrayBuffer.prototype); }
  get [Symbol.toStringTag]() { return 'ArrayBuffer'; }
  static isView(v) { return $.taKind(v) >= 0; }
}
const SIZES = [1, 1, 1, 2, 2, 4, 4, 4, 8, 1, 8, 8];
const TA_NAMES = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', '', 'BigInt64Array', 'BigUint64Array'];
const isTAKind = k => k >= 0 && k < 12 && k !== 9;
const numCmp = (a, b) => typeof a === 'bigint' ? (a < b ? -1 : a > b ? 1 : 0) : a !== a && b !== b ? 0 : a !== a ? 1 : b !== b ? -1 : a < b ? -1 : a > b ? 1 : (a === 0 && b === 0 ? (1 / a < 1 / b ? -1 : 1 / a > 1 / b ? 1 : 0) : 0);
const checkTA = o => { const k = $.taKind(o); if (!isTAKind(k)) throw new TypeError('Method called on incompatible TypedArray receiver'); return k; };
class TypedArray {
  constructor(a, off, len) {
    const k = new.target.K; if (k === undefined) throw new TypeError('Abstract class TypedArray not directly constructable');
    const bpe = SIZES[k];
    if ($.abIs(a)) {
      const total = $.abLen(a), o = toIndex(off);
      if (o % bpe !== 0) throw new RangeError(`start offset of ${new.target.name} should be a multiple of ${bpe}`);
      if (o > total) throw new RangeError('Start offset is outside the bounds of the buffer');
      let n;
      if (len === undefined) {
        if ((total - o) % bpe !== 0) throw new RangeError(`byte length of ${new.target.name} should be a multiple of ${bpe}`);
        n = (total - o) / bpe;
      } else {
        n = toIndex(len);
        if (o + n * bpe > total) throw new RangeError('Invalid typed array length');
      }
      return $.taNew(k, a, o, n, new.target.prototype);
    }
    if (a !== null && typeof a === 'object') {
      const sk = $.taKind(a);
      if (isTAKind(sk)) {
        const n = $.taLen(a), buf = $.abNew(n * bpe, ArrayBuffer.prototype), ta = $.taNew(k, buf, 0, n, new.target.prototype);
        if (n > 0) $.taCopy(ta, 0, a);
        return ta;
      }
      const items = Array.from(a), n = items.length, buf = $.abNew(n * bpe, ArrayBuffer.prototype), ta = $.taNew(k, buf, 0, n, new.target.prototype);
      for (let i = 0; i < n; i++) ta[i] = items[i];
      return ta;
    }
    const n = toIndex(a), buf = $.abNew(n * bpe, ArrayBuffer.prototype);
    return $.taNew(k, buf, 0, n, new.target.prototype);
  }
  static from(a, f, t) { return new this(Array.from(a, f, t)); }
  static of(...a) { return new this(a); }
  get buffer() { checkTA(this); return $.taBuf(this); }
  get byteOffset() { checkTA(this); return $.taOff(this); }
  get length() { checkTA(this); return $.taLen(this); }
  get byteLength() { const k = checkTA(this); return $.taLen(this) * SIZES[k]; }
  get [Symbol.toStringTag]() { const k = $.taKind(this); return isTAKind(k) ? TA_NAMES[k] : undefined; }
  set(a, at = 0) {
    checkTA(this); const o = toIndex(at), len = $.taLen(this), sk = $.taKind(a);
    if (isTAKind(sk)) {
      const sl = $.taLen(a); if (o + sl > len) throw new RangeError('offset is out of bounds');
      if (sl > 0) $.taCopy(this, o, a);
      return;
    }
    const src = Object(a), sl = Math.max(0, Math.trunc(Number(src.length)) || 0);
    if (o + sl > len) throw new RangeError('offset is out of bounds');
    for (let i = 0; i < sl; i++) this[o + i] = src[i];
  }
  subarray(a, b) {
    const k = checkTA(this), len = $.taLen(this), s = clampIdx(a, len, 0), e = clampIdx(b, len, len);
    return $.taNew(k, $.taBuf(this), $.taOff(this) + s * SIZES[k], Math.max(e - s, 0), this.constructor.prototype);
  }
  slice(a, b) {
    const k = checkTA(this), len = $.taLen(this), s = clampIdx(a, len, 0), e = clampIdx(b, len, len), n = Math.max(e - s, 0);
    const bpe = SIZES[k], buf = $.abNew(n * bpe, ArrayBuffer.prototype), out = $.taNew(k, buf, 0, n, this.constructor.prototype);
    if (n > 0) $.taCopy(out, 0, this.subarray(s, e));
    return out;
  }
  map(f, t) { return new this.constructor(Array.prototype.map.call(this, f, t)); }
  filter(f, t) { return new this.constructor(Array.prototype.filter.call(this, f, t)); }
  sort(f) { checkTA(this); const s = Array.from(this).sort(f || numCmp); for (let i = 0; i < s.length; i++) this[i] = s[i]; return this; }
  toReversed() { return this.slice().reverse(); }
  toSorted(f) { return this.slice().sort(f); }
  with(i, v) { const len = $.taLen(this), k = Math.trunc(Number(i)) || 0, at = k < 0 ? len + k : k; if (at < 0 || at >= len) throw new RangeError('Invalid index'); const out = this.slice(); out[at] = v; return out; }
}
for (const m of ['at', 'copyWithin', 'entries', 'every', 'fill', 'find', 'findIndex', 'findLast', 'findLastIndex', 'forEach', 'includes', 'indexOf', 'join', 'keys', 'lastIndexOf', 'reduce', 'reduceRight', 'reverse', 'some', 'values', 'toString', 'toLocaleString']) def(TypedArray.prototype, { [m]: Array.prototype[m] });
def(TypedArray.prototype, { [Symbol.iterator]: Array.prototype.values });
TA_NAMES.forEach((name, k) => { if (!name) return; const C = class extends TypedArray {}; Object.defineProperty(C, 'name', { value: name }); def(C, { K: k, BYTES_PER_ELEMENT: SIZES[k] }); def(C.prototype, { BYTES_PER_ELEMENT: SIZES[k] }); expose({ [name]: C }); });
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
expose({ ArrayBuffer, DataView, TextEncoder, TextDecoder });

// ---- Fetch, Blob, File, FormData, AbortController ----
const token = n => { n = String(n); if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(n)) throw new TypeError(`Invalid header name: ${n}`); return n.toLowerCase(); };
class Headers {
  constructor(i) { def(this, { _m: new Map() }); if (!i) return; if (i instanceof Headers || typeof i[Symbol.iterator] === 'function') for (const [k, v] of i) this.append(k, v); else for (const k of Object.keys(i)) this.append(k, i[k]); }
  append(k, v) { k = token(k); v = String(v).trim(); this._m.set(k, this._m.has(k) ? this._m.get(k) + ', ' + v : v); } set(k, v) { this._m.set(token(k), String(v).trim()); } get(k) { return this._m.get(token(k)) ?? null; } has(k) { return this._m.has(token(k)); } delete(k) { this._m.delete(token(k)); } getSetCookie() { return []; }
  forEach(f, t) { for (const [k, v] of this) f.call(t, v, k, this); } *entries() { yield* [...this._m].sort((a, b) => a[0] < b[0] ? -1 : 1); } *keys() { for (const [k] of this) yield k; } *values() { for (const [, v] of this) yield v; } [Symbol.iterator]() { return this.entries(); }
  get [Symbol.toStringTag]() { return 'Headers'; }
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
  _take() { if (this.bodyUsed) return Promise.reject(new TypeError('body stream already read')); this.bodyUsed = true; return Promise.resolve(this._b); },
  text() { return this._take().then(b => $.abIs(b) ? new TextDecoder().decode(b) : b); },
  json() { return this.text().then(t => JSON.parse(t)); },
  arrayBuffer() { return this._take().then(b => $.abIs(b) ? b.slice(0) : $.utf8Buf(b, ArrayBuffer.prototype)); },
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
    this.url = from ? from.url : new URL(String(i), document.baseURI).href;
    this.method = String(o.method || (from && from.method) || 'GET').toUpperCase();
    this.headers = new Headers(o.headers || (from && from.headers));
    this.credentials = o.credentials || (from && from.credentials) || 'same-origin';
    this.mode = o.mode || (from && from.mode) || 'cors';
    this.redirect = o.redirect || 'follow';
    this.signal = (o && 'signal' in o) ? (o.signal || new AbortSignal(ABORT_TOK)) : ((from && from.signal) || new AbortSignal(ABORT_TOK));
    this.cache = o.cache || 'default'; this.referrer = 'about:client'; this.bodyUsed = false;
    const b = 'body' in o ? bodyOf(o.body) : from ? { body: $.abIs(from._b) ? from._b.slice(0) : from._b, type: null } : bodyOf(null);
    if ('body' in o && o.body !== null && o.body !== undefined && /^(GET|HEAD)$/.test(this.method)) throw new TypeError('Request with GET/HEAD method cannot have body.');
    def(this, { _b: b.body }); if (b.type && !this.headers.has('content-type')) this.headers.set('content-type', b.type);
  }
  clone() { return new Request(this); }
  get [Symbol.toStringTag]() { return 'Request'; }
}
class Response {
  constructor(b = null, o = {}) {
    this.status = o.status ?? 200;
    if (this.status !== 0 && (this.status < 200 || this.status > 599)) throw new RangeError(`The status provided (${this.status}) is outside the range [200, 599].`);
    this.statusText = o.statusText || ''; this.headers = new Headers(o.headers); this.ok = this.status >= 200 && this.status < 300;
    this.redirected = false; this.type = 'default'; this.url = ''; this.bodyUsed = false;
    const x = bodyOf(b); def(this, { _b: x.body }); if (x.type && !this.headers.has('content-type')) this.headers.set('content-type', x.type);
  }
  get body() {
    if (this._bs !== undefined) return this._bs;
    if (this._b === '' || this._b === null || this._b === undefined) return null;
    const src = this._b, self = this;
    const rs = new W.ReadableStream({
      start(c) {
        if (self.bodyUsed) { c.close(); return; }
        self.bodyUsed = true;
        const bytes = $.abIs(src) ? new W.Uint8Array(src.slice(0)) : new TextEncoder().encode(String(src));
        if (bytes.byteLength > 0) c.enqueue(bytes);
        c.close();
      }
    });
    def(this, { _bs: rs });
    return rs;
  }
  clone() { if (this.bodyUsed) throw new TypeError('body is already used'); const r = new Response(null, { status: this.status || 200, statusText: this.statusText, headers: this.headers }); def(r, { _b: $.abIs(this._b) ? this._b.slice(0) : this._b }); return Object.assign(r, { status: this.status, ok: this.ok, url: this.url, redirected: this.redirected, type: this.type }); }
  static json(v, o = {}) { return new Response(JSON.stringify(v), { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } }); }
  static error() { const r = new Response(); r.status = 0; r.ok = false; r.type = 'error'; return r; }
  static redirect(u, s = 302) { return new Response(null, { status: s, headers: { location: u } }); }
  get [Symbol.toStringTag]() { return 'Response'; }
}
def(Request.prototype, Body); def(Response.prototype, Body);
let blobUrls = null;
def(URL, {
  createObjectURL(b) { if (!(b instanceof Blob)) throw new TypeError("Failed to execute 'createObjectURL' on 'URL': parameter 1 is not of type 'Blob'."); const u = 'blob:' + location.origin + '/' + $.uuid(); (blobUrls || (blobUrls = new Map())).set(u, b); return u; },
  revokeObjectURL(u) { if (blobUrls) blobUrls.delete(String(u)); }
});
const calls = new Map(); let nextCall = 1;
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/;
const SIMPLE = /^(accept|accept-language|content-language)$/;
const start = (r, done) => {
  const u = new URL(r.url), same = u.origin === location.origin, h = [], custom = [];
  if (!/^https?:$/.test(u.protocol)) {
    if (u.protocol === 'data:') { const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(r.url); setTimeout(() => done(m ? { status: 200, url: r.url, headers: ['content-type', m[1] || 'text/plain'], body: m[2] ? atob(m[3]) : decodeURIComponent(m[3]) } : { error: 'bad data URL' }), 0); }
    else if (u.protocol === 'blob:') { const b = blobUrls && blobUrls.get(r.url); setTimeout(() => done(b ? { status: 200, url: r.url, headers: ['content-type', b.type || 'application/octet-stream'], body: b._ab ? '' : b._t, raw: b._ab ? b._ab.slice(0) : null } : { error: 'unknown blob URL' }), 0); }
    else setTimeout(() => done({ error: 'unsupported scheme' }), 0);
    return 0;
  }
  for (const [k, v] of r.headers) { if (FORBIDDEN.test(k)) continue; h.push(k, v); if (!SIMPLE.test(k) && !(k === 'content-type' && /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)/i.test(v))) custom.push(k); }
  const cred = r.credentials === 'include' || (same && r.credentials !== 'omit'), preflight = !same && (!/^(GET|HEAD|POST)$/.test(r.method) || custom.length > 0), id = nextCall++;
  calls.set(id, done); $.fetch(id, r.method, u.href.split('#')[0], h, r._b, cred, same ? 0 : r.mode === 'no-cors' ? 2 : r.mode === 'same-origin' ? 3 : 1, preflight ? custom.sort().join(',') || '*' : ''); return id;
};
const onFetch = (id, status, text, url, headers, body, error, opaque, raw) => {
  const f = calls.get(id); if (!f) return; calls.delete(id);
  if (raw && $.abIs(raw)) Object.setPrototypeOf(raw, ArrayBuffer.prototype);
  f(error ? { error } : { status, text, url, headers, body, opaque, raw });
};
const fetch = (i, o) => new Promise((ok, no) => {
  const r = new Request(i, o || {}); if (r.signal.aborted) return no(r.signal.reason);
  let settled = false, id = 0;
  const onAbort = () => { if (settled) return; settled = true; if (id) { calls.delete(id); $.abort(id); } no(r.signal.reason); };
  r.signal.addEventListener('abort', onAbort, { once: true });
  id = start(r, x => {
    if (settled) return; settled = true; r.signal.removeEventListener('abort', onAbort);
    if (x.error) return no(new TypeError('Failed to fetch'));
    const hs = []; for (let k = 0; k < x.headers.length; k += 2) hs.push([x.headers[k], x.headers[k + 1]]);
    const s = new Response(null, { status: x.opaque ? 200 : x.status, statusText: x.text, headers: x.opaque ? [] : hs });
    def(s, { _b: x.opaque ? '' : (x.raw || x.body) });
    if (x.opaque) { s.status = 0; s.ok = false; s.type = 'opaque'; } else { s.url = x.url; s.redirected = x.url !== r.url.split('#')[0]; s.type = 'basic'; }
    ok(s);
  });
});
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

// ---- Observers, Geometry, Media Queries & Utilities ----
class DOMRectReadOnly {
  constructor(x = 0, y = 0, w = 0, h = 0) { this.x = Number(x); this.y = Number(y); this.width = Number(w); this.height = Number(h); }
  get top() { return Math.min(this.y, this.y + this.height); } get bottom() { return Math.max(this.y, this.y + this.height); }
  get left() { return Math.min(this.x, this.x + this.width); } get right() { return Math.max(this.x, this.x + this.width); }
  toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height, top: this.top, right: this.right, bottom: this.bottom, left: this.left }; }
  static fromRect(o = {}) { return new this(o.x || 0, o.y || 0, o.width || 0, o.height || 0); }
}
class DOMRect extends DOMRectReadOnly {}
class MutationObserver {
  constructor(f) { if (typeof f !== 'function') throw new TypeError("Failed to construct 'MutationObserver': parameter 1 is not of type 'Function'."); def(this, { _f: f, _q: [], _t: [], _w: false }); }
  observe(n, o = {}) {
    if (!(n instanceof Node)) throw new TypeError("Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.");
    const cfg = { childList: !!o.childList, subtree: !!o.subtree, attributes: o.attributes !== undefined ? !!o.attributes : !!(o.attributeFilter || o.attributeOldValue), attributeOldValue: !!o.attributeOldValue, attributeFilter: o.attributeFilter ? Array.from(o.attributeFilter, String) : null, characterData: o.characterData !== undefined ? !!o.characterData : !!o.characterDataOldValue, characterDataOldValue: !!o.characterDataOldValue };
    if (!cfg.childList && !cfg.attributes && !cfg.characterData) throw new TypeError("Failed to execute 'observe' on 'MutationObserver': The options object must set 'childList', 'attributes', or 'characterData' to true.");
    const i = this._t.findIndex(x => x[0] === n);
    if (i >= 0) this._t[i][1] = cfg; else this._t.push([n, cfg]);
    observers.add(this);
  }
  disconnect() { this._t.length = 0; this._q.length = 0; observers.delete(this); }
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
const atob = s => { s = String(s).replace(/[\t\n\f\r ]/g, ''); const r = $.unbase64(s); if (r === null) throw new DOMException('The string to be decoded is not correctly encoded.', 'InvalidCharacterError'); return r; }, btoa = s => { const r = $.base64(String(s)); if (r === null) throw new DOMException('The string to be encoded contains characters outside of the Latin1 range.', 'InvalidCharacterError'); return r; };
const CSS = { escape(v) { v = String(v); return v.replace(/[\0]/g, '\uFFFD').replace(/^-?\d|[^\w\-\u0080-\uFFFF]/g, (c, i) => /\d/.test(c) ? (c.length > 1 ? '-' : '') + '\\' + c.slice(-1).charCodeAt(0).toString(16) + ' ' : c.charCodeAt(0) < 32 ? '\\' + c.charCodeAt(0).toString(16) + ' ' : '\\' + c); }, supports(a, b) { return getExtras().cssSupports(arguments.length, a, b); } };

// ---- Media Queries ----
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

// ---- Crypto ----
class Crypto {
  randomUUID() { return $.uuid(); }
  getRandomValues(a) {
    const rc = $.randBuf(a);
    if (rc === -1) throw new TypeError("Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not an integer TypedArray.");
    if (rc === -2) throw new DOMException("Failed to execute 'getRandomValues' on 'Crypto': The ArrayBufferView's byte length exceeds 65536.", 'QuotaExceededError');
    return a;
  }
  get [Symbol.toStringTag]() { return 'Crypto'; }
}

// ---- Lazy Intl & Extras (zero BootSnap / per-page cost until first accessed) ----
lazy('Intl', () => (0, eval)($.intlSrc())($, getLang, def));
for (const n of ['DOMImplementation', 'DOMParser', 'Range', 'Selection', 'CSSStyleSheet', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'XPathEvaluator', 'XPathResult', 'ReadableStream', 'WritableStream', 'TransformStream', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy']) lazy(n, () => getExtras()[n]);
const performance = {
  now: () => $.now() - $.started(), get timeOrigin() { return $.started(); },
  mark(n, o) { return getExtras().perfMark(n, o); },
  measure(n, s, e) { return getExtras().perfMeasure(n, s, e); },
  getEntries: () => _ex ? _ex.perfGetEntries() : [],
  getEntriesByType: t => _ex ? _ex.perfGetByType(t) : [],
  getEntriesByName: (n, t) => _ex ? _ex.perfGetByName(n, t) : [],
  clearMarks(n) { if (_ex) _ex.perfClearMarks(n); },
  clearMeasures(n) { if (_ex) _ex.perfClearMeasures(n); },
  timing: { get navigationStart() { return $.started(); } }
};
const _nTLS = Number.prototype.toLocaleString, _dTLS = Date.prototype.toLocaleString, _dTLDS = Date.prototype.toLocaleDateString, _dTLTS = Date.prototype.toLocaleTimeString, _sLC = String.prototype.localeCompare;
def(Number.prototype, { toLocaleString(l, o) { return l === undefined && o === undefined ? _nTLS.call(this) : new W.Intl.NumberFormat(l, o).format(Number(this)); } });
def(Date.prototype, {
  toLocaleString(l, o) { return l === undefined && o === undefined ? _dTLS.call(this) : new W.Intl.DateTimeFormat(l, o || { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(this); },
  toLocaleDateString(l, o) { return l === undefined && o === undefined ? _dTLDS.call(this) : new W.Intl.DateTimeFormat(l, o || { year: 'numeric', month: 'numeric', day: 'numeric' }).format(this); },
  toLocaleTimeString(l, o) { return l === undefined && o === undefined ? _dTLTS.call(this) : new W.Intl.DateTimeFormat(l, o || { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(this); }
});
def(String.prototype, { localeCompare(t, l, o) { return l === undefined && o === undefined ? _sLC.call(this, t) : new W.Intl.Collator(l, o).compare(String(this), String(t)); } });

let lang = null, frozenLang = null;
const getLang = () => lang || (lang = $.languages(), frozenLang = Object.freeze(lang), lang);
// Automation is declared, as the WebDriver specification asks: this is not a person's browser.
const navigator = {}; for (const [k, v] of Object.entries({ appName: 'Netscape', appCodeName: 'Mozilla', product: 'Gecko', platform: 'Linux x86_64', vendor: '', onLine: true, cookieEnabled: true, doNotTrack: null, webdriver: true, hardwareConcurrency: 1, maxTouchPoints: 0, plugins: [], mimeTypes: [] })) Object.defineProperty(navigator, k, { get: () => v, enumerable: true, configurable: true });
Object.defineProperties(navigator, { userAgent: { get: () => $.agent(), enumerable: true, configurable: true }, appVersion: { get: () => $.agent().replace(/^Mozilla\//, ''), enumerable: true, configurable: true }, language: { get: () => getLang()[0], enumerable: true, configurable: true }, languages: { get: () => (getLang(), frozenLang), enumerable: true, configurable: true } });
def(navigator, { sendBeacon(u, b) { try { fetch(u, { method: 'POST', body: b, credentials: 'include', mode: 'no-cors' }).catch(() => {}); return true; } catch { return false; } }, javaEnabled: () => false, clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) } });
let view = null;
const getView = () => view || (view = $.viewport());
class Navigator {} class Location {} class Screen {} Object.setPrototypeOf(navigator, Navigator.prototype); Object.setPrototypeOf(location, Location.prototype);
Object.setPrototypeOf(W, EventTarget.prototype); handlers(W, [...EVENTS, 'hashchange', 'popstate', 'beforeunload', 'unload', 'message', 'storage', 'pagehide', 'pageshow', 'online', 'offline', 'unhandledrejection', 'DOMContentLoaded']);
Object.defineProperty(W, 'location', { get: () => location, set: v => { location.href = v; }, enumerable: true });
const screen = new Screen();
Object.defineProperties(screen, { width: { get: () => getView()[0], enumerable: true, configurable: true }, height: { get: () => getView()[1], enumerable: true, configurable: true }, availWidth: { get: () => getView()[0], enumerable: true, configurable: true }, availHeight: { get: () => getView()[1], enumerable: true, configurable: true }, colorDepth: { value: 24, writable: true, enumerable: true, configurable: true }, pixelDepth: { value: 24, writable: true, enumerable: true, configurable: true } });
expose({ window: W, self: W, frames: W, parent: W, top: W, opener: null, length: 0, name: '', closed: false, document, navigator, history: new History(), localStorage: storage(0), sessionStorage: storage(1), customElements: new CustomElementRegistry(), screen, get innerWidth() { return getView()[0]; }, get innerHeight() { return getView()[1]; }, get outerWidth() { return getView()[0]; }, get outerHeight() { return getView()[1]; }, devicePixelRatio: 1, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, get isSecureContext() { return location.protocol === 'https:'; }, get origin() { return location.origin; },
  performance, crypto: new Crypto(), Crypto,
  fetch, Headers, Request, Response, FormData, FormDataEvent, Blob, File, AbortController, AbortSignal, XMLHttpRequest, MutationObserver, IntersectionObserver, ResizeObserver, PerformanceObserver, MediaQueryList, MediaQueryListEvent, DOMRect, DOMRectReadOnly, atob, btoa, CSS, DOMException, Storage, History, Navigator, Location, Screen, CustomElementRegistry,
  Event, UIEvent, MouseEvent, PointerEvent, KeyboardEvent, FocusEvent, InputEvent, CustomEvent, MessageEvent, PopStateEvent, HashChangeEvent, ErrorEvent, PromiseRejectionEvent, SubmitEvent, ProgressEvent, StorageEvent, EventTarget, Node, NodeList, HTMLCollection, CharacterData, Text, Comment, DocumentType, DocumentFragment, ShadowRoot, Document, HTMLDocument: Document, Element, HTMLElement, HTMLUnknownElement, SVGElement, SVGSVGElement, SVGAnimatedString, HTMLMediaElement, Attr, DOMTokenList, NodeFilter: { SHOW_ALL: 0xFFFFFFFF, SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_COMMENT: 128, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 }, Window: class Window {},
  getComputedStyle: e => { const id = idOf(e); const api = { getPropertyValue(k) { const s = String(k); return $.computedStyle(id, s.startsWith('--') ? s : s.toLowerCase()); }, getPropertyPriority() { return ''; }, setProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, removeProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, item() { return ''; }, length: 0 }; const key = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-'); return new Proxy(api, { get: (t, k) => typeof k === 'symbol' ? undefined : k in t ? t[k] : t.getPropertyValue(key(k)) }); },
  matchMedia, getSelection: () => getExtras().getSelection(),
  alert(m) { console.log('alert:', String(m)); }, confirm: m => { console.log('confirm:', String(m)); return true; }, prompt: () => null, print() {}, open: () => null, close() {}, stop() {}, focus() {}, blur() {}, scrollTo() {}, scrollBy() {}, scroll() {}, moveTo() {}, resizeTo() {}, reportError: report,
  postMessage(d, o) { const data = structuredClone(d), to = typeof o === 'string' ? o : o && o.targetOrigin; if (to && to !== '*' && to !== '/' && to !== location.origin) return; setTimeout(() => fire(W, new MessageEvent('message', { data, origin: location.origin, source: W })), 0); } });
HD = RS = RB = RU = null;

// ---- What the engine calls ----
const type = (e, v) => { e.focus(); const key = { bubbles: true, cancelable: true, key: v.slice(-1), composed: true }; fire(e, new KeyboardEvent('keydown', key)); if (e.isContentEditable && !('value' in e)) e.textContent = v; else { const P = e.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, v); } fire(e, new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText', composed: true })); fire(e, new KeyboardEvent('keyup', key)); fire(e, new Event('change', { bubbles: true })); return true; };
return {
  onTimer, onFetch,
  ready(s) { ready = s; fire(document, new Event('readystatechange')); if (s === 'interactive') fire(document, new Event('DOMContentLoaded', { bubbles: true })); if (s === 'complete') { fire(W, new Event('load')); fire(W, new Event('pageshow')); } },
  current(id) { current = id < 0 ? null : wrap(id); }, scriptEvent(id, ok) { fire(wrap(id), new Event(ok ? 'load' : 'error')); },
  rejected(p, r) { const ev = new PromiseRejectionEvent('unhandledrejection', { cancelable: true, promise: p, reason: r }); if (fire(W, ev)) console.error('Uncaught (in promise)', r); },
  click(id) { const e = wrap(id), o = { bubbles: true, cancelable: true, composed: true, view: W, detail: 1 }; for (const t of ['pointerdown', 'mousedown']) fire(e, new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o)); const f = e.closest('a[href],button,input,select,textarea,[tabindex]'); if (f && !f.disabled) focusTo(f); for (const t of ['pointerup', 'mouseup']) fire(e, new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o)); return activate(e, new PointerEvent('click', o)); },
  type(id, v) { return type(wrap(id), v); },
  select(id, v) { const e = wrap(id), all = e.options || [], hit = all.find(o => o.value === v) || all.find(o => o.text === v); if (!hit) return false; e.focus(); hit.selected = true; fire(e, new InputEvent('input', { bubbles: true })); fire(e, new Event('change', { bubbles: true })); return true; },
  submit(id) { const e = wrap(id), f = e.localName === 'form' ? e : e.form || e.closest('form'); if (!f) return false; f.requestSubmit(e !== f && e.type === 'submit' ? e : f.querySelector('button:not([type]),button[type=submit],input[type=submit]')); return true; },
  value(id) { const e = wrap(id); return 'value' in e ? String(e.value) : null; },
  wrap(id) { return wrap(id); },
  nodeId(n) { return n && typeof n === 'object' && n[ID] !== undefined ? n[ID] : -1; },
  focus(id) { const e = wrap(id); if (e) focusTo(e); },
  resetEnv(resized) { view = null; lang = null; frozenLang = null; if (resized) fire(W, new Event('resize')); },
  mouse(id, kind, x, y, btn, btns, clicks, mods) {
    const e = id >= 0 ? wrap(id) : (document.body || document.documentElement); if (!e) return;
    const o = { bubbles: true, cancelable: true, composed: true, view: W, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, button: btn, buttons: btns, detail: clicks, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
    if (kind === 'mousePressed') {
      fire(e, new PointerEvent('pointerdown', o)); fire(e, new MouseEvent('mousedown', o));
      const f = e.closest ? e.closest('a[href],button,input,select,textarea,[tabindex]') : null;
      if (f && !f.disabled) focusTo(f); else if (e.isContentEditable) focusTo(e);
    } else if (kind === 'mouseReleased') {
      fire(e, new PointerEvent('pointerup', o)); fire(e, new MouseEvent('mouseup', o));
      if (btn === 0) { activate(e, new PointerEvent('click', o)); if (clicks >= 2) fire(e, new MouseEvent('dblclick', o)); }
    } else if (kind === 'mouseMoved') {
      fire(e, new PointerEvent('pointermove', o)); fire(e, new MouseEvent('mousemove', o));
    } else if (kind === 'mouseWheel') {
      fire(e, new Event('wheel', { bubbles: true, cancelable: true, composed: true }));
    }
  },
  key(kind, key, code, keyCode, text, mods, repeat) {
    const e = document.activeElement || document.body || document.documentElement; if (!e) return;
    const o = { bubbles: true, cancelable: true, composed: true, view: W, key: key || '', code: code || '', keyCode: keyCode || 0, which: keyCode || 0, charCode: text ? text.charCodeAt(0) : 0, repeat: !!repeat, altKey: !!(mods & 1), ctrlKey: !!(mods & 2), metaKey: !!(mods & 4), shiftKey: !!(mods & 8) };
    const edit = (fn, data, it) => { if (e.disabled || e.readOnly) return; if (e.isContentEditable && !('value' in e)) e.textContent = fn(e.textContent); else if (e.localName === 'input' || e.localName === 'textarea') { const P = e.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, fn(e.value)); } else return; fire(e, new InputEvent('input', { bubbles: true, data, inputType: it, composed: true })); };
    if (kind === 'keyDown' || kind === 'rawKeyDown') {
      if (!fire(e, new KeyboardEvent('keydown', o))) return;
      if (key === 'Backspace') edit(v => v.slice(0, -1), null, 'deleteContentBackward');
      else if (key === 'Enter') { if (e.localName === 'textarea') edit(v => v + '\n', '\n', 'insertLineBreak'); else if (e.localName === 'input' && e.form) e.form.requestSubmit(); else if (e.localName === 'button' || e.localName === 'a') e.click(); }
      else if (text && kind === 'keyDown') { fire(e, new KeyboardEvent('keypress', o)); edit(v => v + text, text, 'insertText'); }
    } else if (kind === 'char') {
      if (fire(e, new KeyboardEvent('keypress', o)) && text) edit(v => v + text, text, 'insertText');
    } else if (kind === 'keyUp') {
      fire(e, new KeyboardEvent('keyup', o));
    }
  },
  insertText(text) {
    const e = document.activeElement || document.body; if (!e || !text || e.disabled || e.readOnly) return;
    if (e.isContentEditable && !('value' in e)) e.textContent += text;
    else if (e.localName === 'input' || e.localName === 'textarea') { const P = e.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(e, e.value + text); }
    else return;
    fire(e, new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText', composed: true })); fire(e, new Event('change', { bubbles: true }));
  }
};
})
