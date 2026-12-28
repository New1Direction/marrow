// The web platform classes, over the native arena operations in `$`. Runs once per page.
(function ($, W) {
'use strict';
const def = (o, props) => { for (const k of Reflect.ownKeys(props)) { const d = Object.getOwnPropertyDescriptor(props, k); d.enumerable = false; Object.defineProperty(o, k, d); } return o; };
const expose = o => def(W, o);
const ID = Symbol('id'), LS = Symbol('listeners'), HANDLERS = Symbol('handlers');
const nodes = new Map();
const str = v => v === null ? '' : String(v);
class DOMException extends Error { constructor(m = '', n = 'Error') { super(m); def(this, { name: n }); } get code() { return { NotFoundError: 8, SyntaxError: 12, AbortError: 20, HierarchyRequestError: 3 }[this.name] || 0; } }

// ---- Events ----
class Event {
  constructor(type, o = {}) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Event': 1 argument required");
    o = o || {};
    this.type = String(type); this.bubbles = !!o.bubbles; this.cancelable = !!o.cancelable; this.composed = !!o.composed;
    this.target = null; this.currentTarget = null; this.eventPhase = 0; this.defaultPrevented = false; this.isTrusted = false;
    this.timeStamp = $.now(); def(this, { _stop: 0, _path: [], _passive: false });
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
  initEvent(t, b, c) { this.type = t; this.bubbles = !!b; this.cancelable = !!c; }
}
const sub = (name, base, fields) => ({ [name]: class extends base { constructor(t, o = {}) { super(t, o); o = o || {}; for (const k in fields) this[k] = o[k] === undefined ? fields[k] : o[k]; } } })[name];
const UIEvent = sub('UIEvent', Event, { view: null, detail: 0 });
const mods = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
const MouseEvent = sub('MouseEvent', UIEvent, { button: 0, buttons: 0, clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, offsetX: 0, offsetY: 0, relatedTarget: null, ...mods });
const PointerEvent = sub('PointerEvent', MouseEvent, { pointerId: 1, pointerType: 'mouse', isPrimary: true });
const KeyboardEvent = sub('KeyboardEvent', UIEvent, { key: '', code: '', keyCode: 0, which: 0, charCode: 0, repeat: false, isComposing: false, location: 0, ...mods });
const FocusEvent = sub('FocusEvent', UIEvent, { relatedTarget: null });
const InputEvent = sub('InputEvent', UIEvent, { data: null, inputType: '', isComposing: false });
const CustomEvent = sub('CustomEvent', Event, { detail: null });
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
const parentOf = t => t instanceof Node ? (t.parentNode || (t === document ? W : null)) : null;
const fire = (t, ev) => {
  const path = [t]; for (let p = parentOf(t); p; p = parentOf(p)) if (p !== W || ev.type !== 'load') path.push(p);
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
    const isObj = o && typeof o === 'object';
    const cap = isObj ? !!o.capture : !!o;
    const sig = isObj ? o.signal : null;
    if (sig && sig.aborted) return;
    let map = this[LS];
    if (!map) Object.defineProperty(this, LS, { value: map = new Map() });
    const key = String(type);
    let all = map.get(key);
    if (!all) {
      map.set(key, [{ fn, capture: cap, once: isObj && !!o.once, passive: isObj && !!o.passive, gone: false }]);
    } else {
      for (let i = 0; i < all.length; i++) if (all[i].fn === fn && all[i].capture === cap) return;
      all.push({ fn, capture: cap, once: isObj && !!o.once, passive: isObj && !!o.passive, gone: false });
    }
    if (sig) sig.addEventListener('abort', () => this.removeEventListener(type, fn, o), { once: true });
  }
  removeEventListener(type, fn, o) {
    const all = this[LS] && this[LS].get(String(type)); if (!all) return;
    const cap = typeof o === 'boolean' ? o : !!(o && o.capture), i = all.findIndex(l => l.fn === fn && l.capture === cap);
    if (i >= 0) { all[i].gone = true; all.splice(i, 1); }
  }
  dispatchEvent(ev) { if (!(ev instanceof Event)) throw new TypeError("parameter 1 is not of type 'Event'"); return fire(this, ev); }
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
const makeNode = (proto, id) => {
  const n = Object.create(proto);
  ID_DESC.value = id;
  Object.defineProperty(n, ID, ID_DESC);
  nodes.set(id, n);
  return n;
};
const wrap = id => {
  if (id < 0) return null;
  let n = nodes.get(id); if (n) return n;
  const kind = $.kind(id);
  let C;
  if (kind === 1) {
    if ($.ns(id)) C = SVGElement;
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
    if (b !== c) $.insert(p, c, b);
    if (observers.size > 0) mutated(parent, { type: 'childList', addedNodes: listOf([n]), removedNodes: listOf([]) });
    placed(n);
    return n;
  }
  const items = [...n.childNodes];
  for (const i of items) { if (b === i[ID]) continue; $.insert(p, i[ID], b); }
  if (items.length && observers.size > 0) mutated(parent, { type: 'childList', addedNodes: listOf(items.slice()), removedNodes: listOf([]) });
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
  getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
  contains(o) { return !!o && $.within(idOf(o), this[ID]); }
  appendChild(n) { return insert(this, n, null); }
  insertBefore(n, b) { return insert(this, n, b || null); }
  removeChild(n) { if (idOf(n) === undefined || n.parentNode !== this) throw new DOMException('The node to be removed is not a child of this node.', 'NotFoundError'); $.detach(n[ID]); if (observers.size > 0) mutated(this, { type: 'childList', addedNodes: listOf([]), removedNodes: listOf([n]) }); unplaced(n); return n; }
  replaceChild(n, old) { const next = old.nextSibling === n ? n.nextSibling : old.nextSibling; this.removeChild(old); insert(this, n, next); return old; }
  cloneNode(deep) { return wrap($.clone(this[ID], !!deep)); }
  isSameNode(o) { return this === o; }
  isEqualNode(o) { return !!o && $.html(this[ID], true) === $.html(idOf(o), true); }
  normalize() {}
  compareDocumentPosition(o) { if (o === this) return 0; if (this.contains(o)) return 20; if (o.contains(this)) return 10; if (this.getRootNode() !== o.getRootNode()) return 37; for (let i = $.following(0, 0); i >= 0; i = $.following(i, 0)) { if (i === this[ID]) return 4; if (i === o[ID]) return 2; } return 37; }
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
  getElementsByClassName(n) { return this.querySelectorAll(String(n).trim().split(/\s+/).map(c => '.' + CSS.escape(c)).join('')); },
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
  insertAdjacentHTML(w, h) { const f = wrap($.fragment((/^(before|after)(begin|end)$/i.test(w) && /begin|end$/i.test(w) && !/^(beforebegin|afterend)$/i.test(w) ? this : this.parentElement || this)[ID], String(h))); this._adj(w, f); }
  insertAdjacentElement(w, e) { this._adj(w, e); return e; } insertAdjacentText(w, s) { this._adj(w, document.createTextNode(s)); }
  _adj(w, n) { switch (String(w).toLowerCase()) { case 'beforebegin': insert(this.parentNode, n, this); break; case 'afterbegin': insert(this, n, this.firstChild); break; case 'beforeend': insert(this, n, null); break; case 'afterend': insert(this.parentNode, n, this.nextSibling); break; default: throw new DOMException('invalid position', 'SyntaxError'); } }
  matches(s) { const r = $.matches(this[ID], String(s)); if (r === null) throw new DOMException(`'${s}' is not a valid selector.`, 'SyntaxError'); return r; }
  closest(s) { for (let e = this; e; e = e.parentElement) if (e.matches(s)) return e; return null; }
  webkitMatchesSelector(s) { return this.matches(s); }
  getBoundingClientRect() { const b = $.layoutRect(this[ID]); return b ? mkRect(b[0], b[1], b[2], b[3]) : rect(); } getClientRects() { const b = $.layoutRect(this[ID]); return b ? [mkRect(b[0], b[1], b[2], b[3])] : []; } scrollIntoView() {} scroll() {} scrollTo() {} scrollBy() {}
  attachShadow() { const f = document.createDocumentFragment(); def(this, { shadowRoot: f }); def(f, { host: this }); return f; }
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
class SVGElement extends Element { get style() { return cache(this, '_st', () => styleOf(this)); } get className() { return { baseVal: this.getAttribute('class') || '', animVal: this.getAttribute('class') || '' }; } get ownerSVGElement() { return this.parentElement && this.parentElement.closest('svg'); } getBBox() { return rect(); } focus() { focusTo(this); } blur() {} }
def(SVGElement.prototype, { get dataset() { return Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'dataset').get.call(this); } }); handlers(SVGElement.prototype, EVENTS);
class HTMLUnknownElement extends HTMLElement {}
const TAGS = {};
const tag = (name, C, ...tags) => { Object.defineProperty(C, 'name', { value: name }); expose({ [name]: C }); for (const t of tags) TAGS[t] = C; return C; };
for (const t of 'abbr address article aside b bdi bdo cite code dd dfn dt em figcaption figure footer header hgroup i kbd main mark nav noscript rp rt ruby s samp section small strong sub summary sup u var wbr search center font'.split(' ')) TAGS[t] = HTMLElement;
for (const [n, ...t] of [['HTMLDivElement', 'div'], ['HTMLSpanElement', 'span'], ['HTMLParagraphElement', 'p'], ['HTMLHeadingElement', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'], ['HTMLUListElement', 'ul'], ['HTMLOListElement', 'ol'], ['HTMLLIElement', 'li'], ['HTMLDListElement', 'dl'], ['HTMLBRElement', 'br'], ['HTMLHRElement', 'hr'], ['HTMLPreElement', 'pre', 'listing'], ['HTMLQuoteElement', 'blockquote', 'q'], ['HTMLBodyElement', 'body'], ['HTMLHeadElement', 'head'], ['HTMLHtmlElement', 'html'], ['HTMLTitleElement', 'title'], ['HTMLTableCaptionElement', 'caption'], ['HTMLTableColElement', 'col', 'colgroup'], ['HTMLPictureElement', 'picture'], ['HTMLMapElement', 'map'], ['HTMLDataListElement', 'datalist'], ['HTMLModElement', 'ins', 'del'], ['HTMLSlotElement', 'slot'], ['HTMLMenuElement', 'menu']]) tag(n, class extends HTMLElement {}, ...t);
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
  get selected() { const s = this.closest('select'); return s && !s.multiple ? s.selectedOptions[0] === this : $.checked(this[ID]); } set selected(v) { const s = this.closest('select'); if (v && s && !s.multiple) for (const o of s.options) $.setChecked(o[ID], false); $.setChecked(this[ID], !!v); } get defaultSelected() { return this.hasAttribute('selected'); } }, 'option');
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
  get elements() { const id = this.id, l = listOf([...document.querySelectorAll('button,input,select,textarea,fieldset,output')].filter(e => e.form === this && e.type !== 'image')); for (const e of l) { const n = e.getAttribute('name') || e.id; if (n && !(n in l)) def(l, { [n]: e }); } void id; return l; }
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
const HTMLScriptElement = tag('HTMLScriptElement', class extends HTMLElement { get text() { return this.textContent; } set text(v) { this.textContent = v; } static supports(t) { return t === 'classic'; } }, 'script'); reflect(HTMLScriptElement, ['type', 'charset', 'crossOrigin', 'integrity'], ['async', 'defer', 'noModule']); urls(HTMLScriptElement, ['src']);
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
  const pairs = entriesOf(f, b); const ev = new Event('formdata', { bubbles: true }); void ev;
  const url = new URL((b && b.getAttribute('formaction')) ? new URL(b.getAttribute('formaction'), document.baseURI).href : f.action), method = ((b && b.getAttribute('formmethod')) || f.method).toLowerCase();
  if (method === 'dialog') { const d = f.closest('dialog'); if (d) d.close(b ? b.value : undefined); return; }
  if (method === 'get') { url.search = new URLSearchParams(pairs).toString(); $.navigate(url.href, false, 'GET', '', ''); return; }
  if (f.enctype === 'multipart/form-data') { const fd = new FormData(); pairs.forEach(p => fd.append(...p)); const m = multipart(fd); $.navigate(url.href, false, 'POST', m.body, m.type); return; }
  $.navigate(url.href, false, 'POST', new URLSearchParams(pairs).toString(), 'application/x-www-form-urlencoded');
};

// ---- Document ----
class DOMImplementation { createHTMLDocument(t = '') { const d = document.createElement('div'); void t; return Object.assign(d, { body: d }); } createDocumentType() { return null; } hasFeature() { return true; } }
let ready = 'loading', current = null;
class Document extends Node {
  get URL() { return $.url(); } get documentURI() { return $.url(); } get baseURI() { const b = this.querySelector('base[href]'); if (b) try { return new URL(b.getAttribute('href'), $.url()).href; } catch {} return $.url(); }
  get defaultView() { return W; } get location() { return location; } set location(v) { location.href = v; } get domain() { return location.hostname; } get referrer() { return $.referrer(); }
  get documentElement() { return this.children[0] || null; } get head() { return this.querySelector('html > head'); } get body() { return this.querySelector('html > body'); } get scrollingElement() { return this.documentElement; }
  get doctype() { return this.childNodes.find(n => n.nodeType === 10) || null; } get compatMode() { return $.quirks() ? 'BackCompat' : 'CSS1Compat'; } get characterSet() { return 'UTF-8'; } get charset() { return 'UTF-8'; } get contentType() { return 'text/html'; }
  get readyState() { return ready; } get currentScript() { return current; } get activeElement() { return focused && focused.isConnected ? focused : this.body; } get hidden() { return false; } get visibilityState() { return 'visible'; } hasFocus() { return true; }
  get title() { const t = this.querySelector('title'); return t ? t.textContent.replace(/\s+/g, ' ').trim() : ''; } set title(v) { let t = this.querySelector('title'); if (!t && this.head) t = this.head.appendChild(this.createElement('title')); if (t) t.textContent = v; }
  get cookie() { return $.cookie(); } set cookie(v) { $.setCookie(String(v)); }
  get forms() { return this.querySelectorAll('form'); } get links() { return this.querySelectorAll('a[href],area[href]'); } get images() { return this.querySelectorAll('img'); } get scripts() { return this.querySelectorAll('script'); } get styleSheets() { return []; } get all() { return this.querySelectorAll('*'); }
  get implementation() { return cache(this, '_im', () => new DOMImplementation()); } get fonts() { return { ready: Promise.resolve(), load: () => Promise.resolve([]), addEventListener() {}, check: () => true }; }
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
  createRange() { return { setStart() {}, setEnd() {}, selectNodeContents() {}, collapse() {}, getBoundingClientRect: rect, getClientRects: () => [], cloneRange() { return this; }, commonAncestorContainer: this.body, createContextualFragment: h => wrap($.fragment((this.body || this.documentElement)[ID], String(h))) }; }
  createTreeWalker(root, what = 0xFFFFFFFF, filter = null) { const ok = n => (what >> (n.nodeType - 1) & 1) && (!filter || (typeof filter === 'function' ? filter(n) : filter.acceptNode(n)) === 1); return { root, currentNode: root, nextNode() { for (let i = $.following(this.currentNode[ID], root[ID]); i >= 0; i = $.following(i, root[ID])) { const n = wrap(i); if (ok(n)) return this.currentNode = n; } return null; } }; }
  createNodeIterator(r, w, f) { return this.createTreeWalker(r, w, f); }
  importNode(n, d) { return n.cloneNode(d); } adoptNode(n) { if (n.parentNode) n.parentNode.removeChild(n); return n; }
  getSelection() { return W.getSelection(); } elementFromPoint(x, y) { return wrap($.elementFromPoint(Number(x), Number(y))); } execCommand() { return false; } queryCommandSupported() { return false; }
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
const schedule = (f, ms, args, every) => { const id = nextTimer++; ms = Math.max(0, Number(ms) || 0); timers.set(id, { f, args, every, ms }); $.timer(id, ms); return id; };
const setTimeout = (f, ms, ...a) => schedule(f, ms, a, false), clear = id => { timers.delete(Number(id)); $.untimer(Number(id) || 0); };
const onTimer = id => { const t = timers.get(id); if (!t) return; if (t.every) $.timer(id, Math.max(t.ms, 4)); else timers.delete(id); try { typeof t.f === 'function' ? t.f.apply(W, t.args) : (0, eval)(String(t.f)); } catch (e) { report(e); } };
expose({ setTimeout, setInterval: (f, ms, ...a) => schedule(f, ms, a, true), clearTimeout: clear, clearInterval: clear, requestAnimationFrame: f => schedule(() => f($.now()), 16, [], false), cancelAnimationFrame: clear, requestIdleCallback: f => schedule(() => f({ didTimeout: false, timeRemaining: () => 50 }), 1, [], false), cancelIdleCallback: clear, setImmediate: (f, ...a) => schedule(f, 0, a, false) });

// ---- Fetch ----
const token = n => { n = String(n); if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(n)) throw new TypeError(`Invalid header name: ${n}`); return n.toLowerCase(); };
class Headers {
  constructor(i) { def(this, { _m: new Map() }); if (!i) return; if (i instanceof Headers || typeof i[Symbol.iterator] === 'function') for (const [k, v] of i) this.append(k, v); else for (const k of Object.keys(i)) this.append(k, i[k]); }
  append(k, v) { k = token(k); v = String(v).trim(); this._m.set(k, this._m.has(k) ? this._m.get(k) + ', ' + v : v); } set(k, v) { this._m.set(token(k), String(v).trim()); } get(k) { return this._m.get(token(k)) ?? null; } has(k) { return this._m.has(token(k)); } delete(k) { this._m.delete(token(k)); } getSetCookie() { return []; }
  forEach(f, t) { for (const [k, v] of this) f.call(t, v, k, this); } *entries() { yield* [...this._m].sort((a, b) => a[0] < b[0] ? -1 : 1); } *keys() { for (const [k] of this) yield k; } *values() { for (const [, v] of this) yield v; } [Symbol.iterator]() { return this.entries(); }
}
class Blob { constructor(p = [], o = {}) { def(this, { _t: p.map(x => x instanceof Blob ? x._t : String(x)).join('') }); this.type = o.type || ''; } get size() { return $.bytes(this._t); } text() { return Promise.resolve(this._t); } slice(a, b, t) { return new Blob([this._t.slice(a, b)], { type: t }); } }
class File extends Blob { constructor(p, n, o = {}) { super(p, o); this.name = n; this.lastModified = o.lastModified || 0; } }
class FormData {
  constructor(f, b) { def(this, { _l: [] }); if (f) for (const [k, v] of entriesOf(f, b || null)) this.append(k, v); }
  append(k, v) { this._l.push([String(k), v instanceof Blob ? v : String(v)]); } set(k, v) { const i = this._l.findIndex(p => p[0] === k); this.delete(k); this._l.splice(i < 0 ? this._l.length : i, 0, [String(k), v instanceof Blob ? v : String(v)]); } get(k) { const p = this._l.find(p => p[0] === k); return p ? p[1] : null; } getAll(k) { return this._l.filter(p => p[0] === k).map(p => p[1]); } has(k) { return this._l.some(p => p[0] === k); } delete(k) { this._l.splice(0, this._l.length, ...this._l.filter(p => p[0] !== k)); }
  forEach(f, t) { for (const [k, v] of this._l) f.call(t, v, k, this); } entries() { return this._l.values(); } keys() { return this._l.map(p => p[0]).values(); } values() { return this._l.map(p => p[1]).values(); } [Symbol.iterator]() { return this.entries(); }
}
const multipart = fd => { const b = '----MarrowFormBoundary' + Math.random().toString(36).slice(2, 18), q = s => String(s).replace(/"/g, '%22').replace(/\r?\n/g, '%0D%0A'); let s = ''; for (const [k, v] of fd) s += v instanceof Blob ? `--${b}\r\nContent-Disposition: form-data; name="${q(k)}"; filename="${q(v.name || 'blob')}"\r\nContent-Type: ${v.type || 'application/octet-stream'}\r\n\r\n${v._t}\r\n` : `--${b}\r\nContent-Disposition: form-data; name="${q(k)}"\r\n\r\n${v}\r\n`; return { body: s + `--${b}--\r\n`, type: 'multipart/form-data; boundary=' + b }; };
const bodyOf = b => b === null || b === undefined ? { text: '', type: null } : b instanceof URLSearchParams ? { text: b.toString(), type: 'application/x-www-form-urlencoded;charset=UTF-8' } : b instanceof FormData ? (m => ({ text: m.body, type: m.type }))(multipart(b)) : b instanceof Blob ? { text: b._t, type: b.type || null } : { text: String(b), type: 'text/plain;charset=UTF-8' };
const Body = { _take() { if (this.bodyUsed) return Promise.reject(new TypeError('body stream already read')); this.bodyUsed = true; return Promise.resolve(this._b); }, text() { return this._take(); }, json() { return this._take().then(t => JSON.parse(t)); }, blob() { return this._take().then(t => new Blob([t], { type: this.headers.get('content-type') || '' })); }, formData() { return this._take().then(t => { const f = new FormData(); new URLSearchParams(t).forEach((v, k) => f.append(k, v)); return f; }); } };
class Request { constructor(i, o = {}) { const from = i instanceof Request ? i : null; this.url = from ? from.url : new URL(String(i), document.baseURI).href; this.method = String(o.method || (from && from.method) || 'GET').toUpperCase(); this.headers = new Headers(o.headers || (from && from.headers)); this.credentials = o.credentials || (from && from.credentials) || 'same-origin'; this.mode = o.mode || (from && from.mode) || 'cors'; this.redirect = o.redirect || 'follow'; this.signal = o.signal || (from && from.signal) || new AbortController().signal; this.cache = o.cache || 'default'; this.referrer = 'about:client'; this.bodyUsed = false;
  const b = 'body' in o ? bodyOf(o.body) : from ? { text: from._b, type: null } : bodyOf(null); if ('body' in o && o.body !== null && o.body !== undefined && /^(GET|HEAD)$/.test(this.method)) throw new TypeError('Request with GET/HEAD method cannot have body.'); def(this, { _b: b.text }); if (b.type && !this.headers.has('content-type')) this.headers.set('content-type', b.type); } clone() { return new Request(this); } }
class Response { constructor(b = null, o = {}) { this.status = o.status ?? 200; if (this.status !== 0 && (this.status < 200 || this.status > 599)) throw new RangeError(`The status provided (${this.status}) is outside the range [200, 599].`); this.statusText = o.statusText || ''; this.headers = new Headers(o.headers); this.ok = this.status >= 200 && this.status < 300; this.redirected = false; this.type = 'default'; this.url = ''; this.bodyUsed = false; const x = bodyOf(b); def(this, { _b: x.text }); if (x.type && !this.headers.has('content-type')) this.headers.set('content-type', x.type); } get body() { return null; } clone() { if (this.bodyUsed) throw new TypeError('body is already used'); const r = new Response(null, { status: this.status || 200, statusText: this.statusText, headers: this.headers }); def(r, { _b: this._b }); return Object.assign(r, { status: this.status, ok: this.ok, url: this.url, redirected: this.redirected, type: this.type }); } static json(v, o = {}) { return new Response(JSON.stringify(v), { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } }); } static error() { const r = new Response(); r.status = 0; r.ok = false; r.type = 'error'; return r; } static redirect(u, s = 302) { return new Response(null, { status: s, headers: { location: u } }); } }
def(Request.prototype, Body); def(Response.prototype, Body);
const calls = new Map(); let nextCall = 1;
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/;
const SIMPLE = /^(accept|accept-language|content-language)$/;
const start = (r, done) => {
  const u = new URL(r.url), same = u.origin === location.origin, h = [], custom = [];
  if (!/^https?:$/.test(u.protocol)) { if (u.protocol === 'data:') { const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(r.url); setTimeout(() => done(m ? { status: 200, url: r.url, headers: ['content-type', m[1] || 'text/plain'], body: m[2] ? atob(m[3]) : decodeURIComponent(m[3]) } : { error: 'bad data URL' }), 0); } else setTimeout(() => done({ error: 'unsupported scheme' }), 0); return 0; }
  for (const [k, v] of r.headers) { if (FORBIDDEN.test(k)) continue; h.push(k, v); if (!SIMPLE.test(k) && !(k === 'content-type' && /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)/i.test(v))) custom.push(k); }
  const cred = r.credentials === 'include' || (same && r.credentials !== 'omit'), preflight = !same && (!/^(GET|HEAD|POST)$/.test(r.method) || custom.length > 0), id = nextCall++;
  calls.set(id, done); $.fetch(id, r.method, u.href.split('#')[0], h, r._b, cred, same ? 0 : r.mode === 'no-cors' ? 2 : r.mode === 'same-origin' ? 3 : 1, preflight ? custom.sort().join(',') || '*' : ''); return id;
};
const onFetch = (id, status, text, url, headers, body, error, opaque) => { const f = calls.get(id); if (!f) return; calls.delete(id); f(error ? { error } : { status, text, url, headers, body, opaque }); };
const fetch = (i, o) => new Promise((ok, no) => {
  const r = new Request(i, o || {}); if (r.signal.aborted) return no(r.signal.reason);
  const id = start(r, x => { if (x.error) return no(new TypeError('Failed to fetch')); const hs = []; for (let k = 0; k < x.headers.length; k += 2) hs.push([x.headers[k], x.headers[k + 1]]); const s = new Response(null, { status: x.opaque ? 200 : x.status, statusText: x.text, headers: x.opaque ? [] : hs }); def(s, { _b: x.opaque ? '' : x.body }); if (x.opaque) { s.status = 0; s.ok = false; s.type = 'opaque'; } else { s.url = x.url; s.redirected = x.url !== r.url.split('#')[0]; s.type = 'basic'; } ok(s); });
  r.signal.addEventListener('abort', () => { calls.delete(id); $.abort(id); no(r.signal.reason); }, { once: true });
});
class AbortSignal extends EventTarget { get aborted() { return !!this._a; } get reason() { return this._r; } throwIfAborted() { if (this._a) throw this._r; } static abort(r) { const c = new AbortController(); c.abort(r); return c.signal; } static timeout(ms) { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('signal timed out', 'TimeoutError')), ms); return c.signal; } static any(l) { const c = new AbortController(); for (const s of l) { if (s.aborted) c.abort(s.reason); else s.addEventListener('abort', () => c.abort(s.reason), { once: true }); } return c.signal; } }
handlers(AbortSignal.prototype, ['abort']);
class AbortController { constructor() { this.signal = new AbortSignal(); } abort(r) { const s = this.signal; if (s._a) return; def(s, { _a: true, _r: r === undefined ? new DOMException('signal is aborted without reason', 'AbortError') : r }); fire(s, new Event('abort')); } }
class XMLHttpRequest extends EventTarget {
  constructor() { super(); def(this, { _h: new Headers(), _r: null, _id: 0 }); this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.responseType = ''; this.responseURL = ''; this.timeout = 0; this.withCredentials = false; this.upload = new EventTarget(); }
  open(m, u) { def(this, { _q: { m: String(m).toUpperCase(), u: new URL(u, document.baseURI).href } }); this._s(1); } setRequestHeader(k, v) { this._h.append(k, v); } overrideMimeType() {} _s(n) { this.readyState = n; fire(this, new Event('readystatechange')); }
  send(b) { const o = { method: this._q.m, headers: this._h, credentials: this.withCredentials ? 'include' : 'same-origin' }; if (b !== undefined && b !== null && !/^(GET|HEAD)$/.test(o.method)) o.body = b; const end = t => { fire(this, new ProgressEvent(t)); fire(this, new ProgressEvent('loadend')); }; fire(this, new ProgressEvent('loadstart'));
    def(this, { _id: start(new Request(this._q.u, o), x => { if (this.timeout) clear(this._t); if (x.error) { this._s(4); return end('error'); } this.status = x.status; this.statusText = x.text || ''; this.responseURL = x.url; def(this, { _r: x.headers }); this._s(2); this.responseText = x.body; this._s(3); this._s(4); end('load'); }) }); if (this.timeout) def(this, { _t: setTimeout(() => { calls.delete(this._id); $.abort(this._id); this._s(4); end('timeout'); }, this.timeout) }); }
  abort() { if (this._id && calls.delete(this._id)) { $.abort(this._id); this._s(4); fire(this, new ProgressEvent('abort')); fire(this, new ProgressEvent('loadend')); } this.readyState = 0; }
  get response() { return this.responseType === 'json' ? (() => { try { return JSON.parse(this.responseText); } catch { return null; } })() : this.responseType === 'blob' ? new Blob([this.responseText]) : this.responseText; } get responseXML() { return null; }
  getResponseHeader(k) { k = String(k).toLowerCase(); const l = this._r || [], v = []; for (let i = 0; i < l.length; i += 2) if (l[i] === k) v.push(l[i + 1]); return v.length ? v.join(', ') : null; } getAllResponseHeaders() { const l = this._r || []; let s = ''; for (let i = 0; i < l.length; i += 2) s += `${l[i]}: ${l[i + 1]}\r\n`; return s; }
}
handlers(XMLHttpRequest.prototype, ['readystatechange', 'load', 'loadend', 'loadstart', 'error', 'abort', 'timeout', 'progress']); def(XMLHttpRequest, { UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 });

// ---- Observers and odds and ends ----
class MutationObserver { constructor(f) { def(this, { _f: f, _q: [], _t: [], _w: false }); } observe(n, o = {}) { this._t.push([n, { ...o, attributes: o.attributes ?? !!(o.attributeFilter || o.attributeOldValue), characterData: o.characterData ?? !!o.characterDataOldValue }]); observers.add(this); } disconnect() { this._t.length = 0; this._q.length = 0; observers.delete(this); } takeRecords() { return this._q.splice(0); }
  _see(target, r) { for (const [n, o] of this._t) if ((n === target || (o.subtree && n.contains(target))) && o[r.type] && !(o.attributeFilter && r.type === 'attributes' && !o.attributeFilter.includes(r.attributeName))) { this._q.push({ target, addedNodes: listOf([]), removedNodes: listOf([]), attributeName: null, oldValue: null, previousSibling: null, nextSibling: null, ...r }); if (!this._w) { this._w = true; queueMicrotask(() => { this._w = false; const q = this.takeRecords(); if (q.length) try { this._f(q, this); } catch (e) { report(e); } }); } return; } } }
class IntersectionObserver { constructor(f) { def(this, { _f: f }); } observe(e) { setTimeout(() => { const v = $.visible(e[ID]); this._f([{ target: e, isIntersecting: v, intersectionRatio: v ? 1 : 0, boundingClientRect: rect(), intersectionRect: rect(), rootBounds: null, time: $.now() }], this); }, 0); } unobserve() {} disconnect() {} takeRecords() { return []; } }
class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
class PerformanceObserver { observe() {} disconnect() {} takeRecords() { return []; } }
const atob = s => { s = String(s).replace(/[\t\n\f\r ]/g, ''); const r = $.unbase64(s); if (r === null) throw new DOMException('The string to be decoded is not correctly encoded.', 'InvalidCharacterError'); return r; }, btoa = s => { const r = $.base64(String(s)); if (r === null) throw new DOMException('The string to be encoded contains characters outside of the Latin1 range.', 'InvalidCharacterError'); return r; };
const CSS = { escape(v) { v = String(v); return v.replace(/[\0]/g, '\uFFFD').replace(/^-?\d|[^\w\-\u0080-\uFFFF]/g, (c, i) => /\d/.test(c) ? (c.length > 1 ? '-' : '') + '\\' + c.slice(-1).charCodeAt(0).toString(16) + ' ' : c.charCodeAt(0) < 32 ? '\\' + c.charCodeAt(0).toString(16) + ' ' : '\\' + c); }, supports: () => false };
class DOMParser { parseFromString(s) { const t = document.createElement('template'), d = document.createDocumentFragment(); t.innerHTML = String(s); d.append(t.content); return def(d, { body: d, head: d, documentElement: d }); } }
// Typed arrays own their elements: a view over an ArrayBuffer copies it instead of sharing.
class ArrayBuffer { constructor(n = 0) { def(this, { _b: $.typed(1, Number(n)) }); } get byteLength() { return this._b.length; } slice(a, b) { const r = new ArrayBuffer(0); def(r, { _b: $.typed(1, Array.prototype.slice.call(this._b, a, b)) }); return r; } static isView(v) { return v instanceof TypedArray || v instanceof DataView; } }
const packed = (t, k) => { const size = SIZES[k], out = [], v = [...t]; if (size === 1) return v.map(x => x & 255); for (const x of v) { let n = k >= 7 ? $.floatBits(x, size) : [x >>> 0]; for (let i = 0; i < size; i++) out.push((n[i >> 2] >>> (8 * (i & 3))) & 255); } return out; };
const unpacked = (b, k) => { const size = SIZES[k], out = []; for (let i = 0; i + size <= b.length; i += size) { let lo = 0, hi = 0; for (let j = 0; j < size; j++) if (j < 4) lo |= b[i + j] << (8 * j); else hi |= b[i + j] << (8 * (j - 4)); out.push(k >= 7 ? $.bitsFloat(lo >>> 0, hi >>> 0, size) : lo); } return out; };
const SIZES = [1, 1, 1, 2, 2, 4, 4, 4, 8];
class TypedArray {
  constructor(a = 0, off = 0, len) { const k = new.target.K; if (k === undefined) throw new TypeError('Abstract class TypedArray not directly constructable'); let t;
    if (a instanceof ArrayBuffer) { const n = len === undefined ? a.byteLength - off : len * SIZES[k]; t = $.typed(k, unpacked(Array.prototype.slice.call(a._b, off, off + n), k)); } else t = $.typed(k, a !== null && typeof a === 'object' ? Array.from(a, Number) : Number(a) || 0);
    return Object.setPrototypeOf(t, new.target.prototype); }
  static from(a, f, t) { return new this(Array.from(a, f, t)); } static of(...a) { return new this(a); }
  get buffer() { const b = new ArrayBuffer(0); def(b, { _b: $.typed(1, packed(this, this.constructor.K)) }); return b; } get byteLength() { return this.length * this.BYTES_PER_ELEMENT; } get byteOffset() { return 0; }
  set(a, at = 0) { a = Array.from(a); if (at + a.length > this.length) throw new RangeError('offset is out of bounds'); for (let i = 0; i < a.length; i++) this[at + i] = a[i]; }
  subarray(a, b) { return this.slice(a, b); } slice(a, b) { return new this.constructor(Array.prototype.slice.call(this, a, b)); } map(f, t) { return new this.constructor(Array.prototype.map.call(this, f, t)); } filter(f, t) { return new this.constructor(Array.prototype.filter.call(this, f, t)); }
  sort(f) { const s = Array.from(this).sort(f || ((a, b) => a - b)); for (let i = 0; i < s.length; i++) this[i] = s[i]; return this; } get [Symbol.toStringTag]() { return this.constructor.name; }
}
for (const m of ['at', 'copyWithin', 'entries', 'every', 'fill', 'find', 'findIndex', 'findLast', 'findLastIndex', 'forEach', 'includes', 'indexOf', 'join', 'keys', 'lastIndexOf', 'reduce', 'reduceRight', 'reverse', 'some', 'values', 'toString']) def(TypedArray.prototype, { [m]: Array.prototype[m] });
def(TypedArray.prototype, { [Symbol.iterator]: Array.prototype.values });
['Int8', 'Uint8', 'Uint8Clamped', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Float32', 'Float64'].forEach((n, k) => { const C = class extends TypedArray {}; Object.defineProperty(C, 'name', { value: n + 'Array' }); def(C, { K: k, BYTES_PER_ELEMENT: SIZES[k] }); def(C.prototype, { BYTES_PER_ELEMENT: SIZES[k] }); expose({ [n + 'Array']: C }); });
class DataView { constructor(b, off = 0, len) { def(this, { buffer: b, byteOffset: off, byteLength: len ?? b.byteLength - off }); } }
[['Int8', 0], ['Uint8', 1], ['Int16', 3], ['Uint16', 4], ['Int32', 5], ['Uint32', 6], ['Float32', 7], ['Float64', 8]].forEach(([n, k]) => { const size = SIZES[k]; def(DataView.prototype, {
  ['get' + n](at, le) { if (at < 0 || at + size > this.byteLength) throw new RangeError('Offset is outside the bounds of the DataView'); const b = Array.prototype.slice.call(this.buffer._b, this.byteOffset + at, this.byteOffset + at + size); if (!le) b.reverse(); return $.typed(k, unpacked(b, k))[0]; },
  ['set' + n](at, v, le) { if (at < 0 || at + size > this.byteLength) throw new RangeError('Offset is outside the bounds of the DataView'); const b = packed($.typed(k, [Number(v)]), k); if (!le) b.reverse(); b.forEach((x, i) => { this.buffer._b[this.byteOffset + at + i] = x; }); } }); });
class TextEncoder { get encoding() { return 'utf-8'; } encode(s = '') { return new W.Uint8Array($.utf8(String(s))); } }
class TextDecoder { constructor(e = 'utf-8') { this.encoding = String(e).toLowerCase(); } decode(b) { if (b === undefined) return ''; const s = $.unutf8(b instanceof ArrayBuffer ? b._b : b); return s.startsWith('\uFEFF') ? s.slice(1) : s; } }
expose({ ArrayBuffer, DataView, TextEncoder, TextDecoder });
def(Response.prototype, { arrayBuffer() { return this._take().then(t => new TextEncoder().encode(t).buffer); } }); def(Blob.prototype, { arrayBuffer() { return Promise.resolve(new TextEncoder().encode(this._t).buffer); } });
let lang = null, frozenLang = null;
const getLang = () => lang || (lang = $.languages(), frozenLang = Object.freeze(lang), lang);
// Automation is declared, as the WebDriver specification asks: this is not a person's browser.
const navigator = {}; for (const [k, v] of Object.entries({ userAgent: $.agent(), appName: 'Netscape', appVersion: $.agent().replace(/^Mozilla\//, ''), appCodeName: 'Mozilla', product: 'Gecko', platform: 'Linux x86_64', vendor: '', onLine: true, cookieEnabled: true, doNotTrack: null, webdriver: true, hardwareConcurrency: 1, maxTouchPoints: 0, plugins: [], mimeTypes: [] })) Object.defineProperty(navigator, k, { get: () => v, enumerable: true });
Object.defineProperties(navigator, { language: { get: () => getLang()[0], enumerable: true }, languages: { get: () => (getLang(), frozenLang), enumerable: true } });
def(navigator, { sendBeacon(u, b) { try { fetch(u, { method: 'POST', body: b, credentials: 'include', mode: 'no-cors' }).catch(() => {}); return true; } catch { return false; } }, javaEnabled: () => false, clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) } });
let view = null;
const getView = () => view || (view = $.viewport());
const hex = n => { let s = ''; while (s.length < n) s += Math.floor(Math.random() * 16).toString(16); return s; };
class Navigator {} class Location {} class Screen {} Object.setPrototypeOf(navigator, Navigator.prototype); Object.setPrototypeOf(location, Location.prototype);
Object.setPrototypeOf(W, EventTarget.prototype); handlers(W, [...EVENTS, 'hashchange', 'popstate', 'beforeunload', 'unload', 'message', 'storage', 'pagehide', 'pageshow', 'online', 'offline', 'unhandledrejection', 'DOMContentLoaded']);
Object.defineProperty(W, 'location', { get: () => location, set: v => { location.href = v; }, enumerable: true });
const screen = new Screen();
Object.defineProperties(screen, { width: { get: () => getView()[0], enumerable: true, configurable: true }, height: { get: () => getView()[1], enumerable: true, configurable: true }, availWidth: { get: () => getView()[0], enumerable: true, configurable: true }, availHeight: { get: () => getView()[1], enumerable: true, configurable: true }, colorDepth: { value: 24, writable: true, enumerable: true, configurable: true }, pixelDepth: { value: 24, writable: true, enumerable: true, configurable: true } });
expose({ window: W, self: W, frames: W, parent: W, top: W, opener: null, length: 0, name: '', closed: false, document, navigator, history: new History(), localStorage: storage(0), sessionStorage: storage(1), customElements: new CustomElementRegistry(), screen, get innerWidth() { return getView()[0]; }, get innerHeight() { return getView()[1]; }, get outerWidth() { return getView()[0]; }, get outerHeight() { return getView()[1]; }, devicePixelRatio: 1, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, get isSecureContext() { return location.protocol === 'https:'; }, get origin() { return location.origin; },
  performance: { now: () => $.now() - $.started(), get timeOrigin() { return $.started(); }, mark() {}, measure() {}, getEntriesByType: () => [], getEntriesByName: () => [], getEntries: () => [], clearMarks() {}, clearMeasures() {}, timing: { get navigationStart() { return $.started(); } } }, crypto: { randomUUID: () => { const h = $.uuid(); return h; }, getRandomValues(a) { for (let i = 0; i < a.length; i++) a[i] = $.random32(); return a; } },
  fetch, Headers, Request, Response, FormData, Blob, File, AbortController, AbortSignal, XMLHttpRequest, MutationObserver, IntersectionObserver, ResizeObserver, PerformanceObserver, atob, btoa, CSS, DOMParser, DOMException, Storage, History, Navigator, Location, Screen, CustomElementRegistry,
  Event, UIEvent, MouseEvent, PointerEvent, KeyboardEvent, FocusEvent, InputEvent, CustomEvent, MessageEvent, PopStateEvent, HashChangeEvent, ErrorEvent, PromiseRejectionEvent, SubmitEvent, ProgressEvent, StorageEvent, EventTarget, Node, NodeList, HTMLCollection, CharacterData, Text, Comment, DocumentType, DocumentFragment, Document, HTMLDocument: Document, Element, HTMLElement, HTMLUnknownElement, SVGElement, HTMLMediaElement, Attr, DOMTokenList, NodeFilter: { SHOW_ALL: 0xFFFFFFFF, SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_COMMENT: 128, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 }, Window: class Window {},
  getComputedStyle: e => { const id = idOf(e); const api = { getPropertyValue(k) { const s = String(k); return $.computedStyle(id, s.startsWith('--') ? s : s.toLowerCase()); }, getPropertyPriority() { return ''; }, setProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, removeProperty() { throw new DOMException('These styles are computed, and therefore read-only.', 'NoModificationAllowedError'); }, item() { return ''; }, length: 0 }; const key = k => k === 'cssFloat' ? 'float' : k.startsWith('--') ? k : dash(k).replace(/^(webkit|moz|ms)-/, '-$1-'); return new Proxy(api, { get: (t, k) => typeof k === 'symbol' ? undefined : k in t ? t[k] : t.getPropertyValue(key(k)) }); },
  matchMedia: q => Object.assign(new EventTarget(), { matches: /^\s*(all|screen)?\s*$/.test(q) || (m => !!m && getView()[0] >= +m[1])(/^\s*(?:screen and )?\(min-width:\s*(\d+)px\)\s*$/.exec(q)), media: q, onchange: null, addListener() {}, removeListener() {} }), getSelection: () => ({ rangeCount: 0, isCollapsed: true, anchorNode: null, focusNode: null, removeAllRanges() {}, addRange() {}, getRangeAt: () => document.createRange(), toString: () => '' }),
  alert(m) { console.log('alert:', String(m)); }, confirm: m => { console.log('confirm:', String(m)); return true; }, prompt: () => null, print() {}, open: () => null, close() {}, stop() {}, focus() {}, blur() {}, scrollTo() {}, scrollBy() {}, scroll() {}, moveTo() {}, resizeTo() {}, reportError: report,
  postMessage(d, o) { const data = structuredClone(d), to = typeof o === 'string' ? o : o && o.targetOrigin; if (to && to !== '*' && to !== '/' && to !== location.origin) return; setTimeout(() => fire(W, new MessageEvent('message', { data, origin: location.origin, source: W })), 0); } }); void hex;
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
  value(id) { const e = wrap(id); return 'value' in e ? String(e.value) : null; }
};
})
