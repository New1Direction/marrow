// Lazy W3C IndexedDB implementation backed by Marrow's AES-256-GCM encrypted per-profile vault.
// Compiled once per page only when `window.indexedDB` or an `IDB*` global is first accessed.
(function ($, W, Event, EventTarget, DOMException, def, fire, handlers) {
'use strict';

class DOMStringList extends Array {
  static get [Symbol.species]() { return Array; }
  contains(s) { return this.includes(String(s)); }
  item(i) { return i >= 0 && i < this.length ? this[i] : null; }
}
const strList = a => { const l = new DOMStringList(); for (const x of a) l.push(String(x)); return l; };

class IDBVersionChangeEvent extends Event {
  constructor(type, o = {}) {
    super(type, o);
    this.oldVersion = Number((o && o.oldVersion) || 0);
    this.newVersion = (o && o.newVersion !== undefined) ? (o.newVersion === null ? null : Number(o.newVersion)) : null;
  }
}

// ---- Spec Key Validation & Comparison ----
const binBytes = v => {
  if ($.abIs(v)) return new W.Uint8Array(v);
  if ($.taKind(v) >= 0) return new W.Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return null;
};
const keyKind = (k, seen) => {
  if (typeof k === 'number') return Number.isNaN(k) ? 0 : 1;
  if (k instanceof Date) return Number.isNaN(k.getTime()) ? 0 : 2;
  if (typeof k === 'string') return 3;
  if (k && typeof k === 'object') {
    if ($.abIs(k) || $.taKind(k) >= 0) return 4;
    if (Array.isArray(k)) {
      if (!seen) seen = new Set();
      if (seen.has(k)) return 0;
      seen.add(k);
      for (let i = 0; i < k.length; i++) {
        if (!(i in k) || !keyKind(k[i], seen)) { seen.delete(k); return 0; }
      }
      seen.delete(k);
      return 5;
    }
  }
  return 0;
};
const validKey = k => {
  if (!keyKind(k)) throw new DOMException('The parameter is not a valid key.', 'DataError');
  return cloneKey(k);
};
const cloneKey = k => {
  if (typeof k === 'number' || typeof k === 'string') return k;
  if (k instanceof Date) return new Date(k.getTime());
  if (Array.isArray(k)) return k.map(cloneKey);
  const b = binBytes(k);
  if (b) { const out = new W.Uint8Array(b.length); out.set(b); return out.buffer; }
  return k;
};
const cmpKey = (a, b) => {
  const ka = keyKind(a), kb = keyKind(b);
  if (!ka || !kb) throw new DOMException('The parameter is not a valid key.', 'DataError');
  if (ka !== kb) return ka < kb ? -1 : 1;
  if (ka === 1) return a < b ? -1 : a > b ? 1 : 0;
  if (ka === 2) { const ta = a.getTime(), tb = b.getTime(); return ta < tb ? -1 : ta > tb ? 1 : 0; }
  if (ka === 3) return a < b ? -1 : a > b ? 1 : 0;
  if (ka === 4) {
    const ba = binBytes(a), bb = binBytes(b), n = Math.min(ba.length, bb.length);
    for (let i = 0; i < n; i++) if (ba[i] !== bb[i]) return ba[i] < bb[i] ? -1 : 1;
    return ba.length < bb.length ? -1 : ba.length > bb.length ? 1 : 0;
  }
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const c = cmpKey(a[i], b[i]); if (c !== 0) return c; }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
};

class IDBKeyRange {
  constructor(lower, upper, lowerOpen, upperOpen) {
    this.lower = lower; this.upper = upper;
    this.lowerOpen = !!lowerOpen; this.upperOpen = !!upperOpen;
  }
  includes(key) {
    const k = validKey(key);
    if (this.lower !== undefined) {
      const c = cmpKey(k, this.lower);
      if (c < 0 || (c === 0 && this.lowerOpen)) return false;
    }
    if (this.upper !== undefined) {
      const c = cmpKey(k, this.upper);
      if (c > 0 || (c === 0 && this.upperOpen)) return false;
    }
    return true;
  }
  static only(v) { const k = validKey(v); return new IDBKeyRange(k, k, false, false); }
  static lowerBound(lower, open = false) { return new IDBKeyRange(validKey(lower), undefined, !!open, true); }
  static upperBound(upper, open = false) { return new IDBKeyRange(undefined, validKey(upper), true, !!open); }
  static bound(lower, upper, lowerOpen = false, upperOpen = false) {
    const l = validKey(lower), u = validKey(upper), c = cmpKey(l, u);
    if (c > 0 || (c === 0 && (lowerOpen || upperOpen))) throw new DOMException('The lower key is greater than the upper key.', 'DataError');
    return new IDBKeyRange(l, u, !!lowerOpen, !!upperOpen);
  }
}
const toRange = q => q === undefined || q === null ? null : (q instanceof IDBKeyRange ? q : IDBKeyRange.only(q));

// ---- Rich Structured Codec for Encrypted Vault Persistence ----
const b64Of = u8 => {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return W.btoa(s);
};
const u8OfB64 = b64 => {
  const s = W.atob(b64), out = new W.Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const TA_CTORS = {
  Int8Array: () => W.Int8Array, Uint8Array: () => W.Uint8Array, Uint8ClampedArray: () => W.Uint8ClampedArray,
  Int16Array: () => W.Int16Array, Uint16Array: () => W.Uint16Array, Int32Array: () => W.Int32Array,
  Uint32Array: () => W.Uint32Array, Float32Array: () => W.Float32Array, Float64Array: () => W.Float64Array,
  BigInt64Array: () => W.BigInt64Array, BigUint64Array: () => W.BigUint64Array
};
const packVal = v => {
  if (v === undefined) return { __$idb: 'u' };
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { __$idb: 'n', v: 'NaN' };
    if (v === Infinity) return { __$idb: 'n', v: 'Inf' };
    if (v === -Infinity) return { __$idb: 'n', v: '-Inf' };
    if (Object.is(v, -0)) return { __$idb: 'n', v: '-0' };
    return v;
  }
  if (typeof v === 'bigint') return { __$idb: 'bi', v: String(v) };
  if (v instanceof Date) return { __$idb: 'd', v: v.getTime() };
  if (v instanceof RegExp) return { __$idb: 'r', s: v.source, f: v.flags };
  if (W.File && v instanceof W.File) {
    const ab = v._ab ? new W.Uint8Array(v._ab) : new W.TextEncoder().encode(String(v._t || ''));
    return { __$idb: 'file', n: v.name || '', t: v.type || '', lm: v.lastModified || 0, v: b64Of(ab) };
  }
  if (W.Blob && v instanceof W.Blob) {
    const ab = v._ab ? new W.Uint8Array(v._ab) : new W.TextEncoder().encode(String(v._t || ''));
    return { __$idb: 'blob', t: v.type || '', v: b64Of(ab) };
  }
  if ($.abIs(v)) return { __$idb: 'ab', v: b64Of(new W.Uint8Array(v)) };
  if ($.taKind(v) >= 0) {
    const tag = Object.prototype.toString.call(v).slice(8, -1);
    const bytes = new W.Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return { __$idb: 'ta', k: tag, v: b64Of(bytes) };
  }
  if (v instanceof Map) return { __$idb: 'm', v: [...v.entries()].map(([k, x]) => [packVal(k), packVal(x)]) };
  if (v instanceof Set) return { __$idb: 's', v: [...v.values()].map(packVal) };
  if (Array.isArray(v)) return v.map(packVal);
  if (typeof v === 'object') {
    const o = {};
    if ('__$idb' in v) o.__$esc = true;
    for (const k of Object.keys(v)) o[k] = packVal(v[k]);
    return o;
  }
  return null;
};
const unpackVal = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(unpackVal);
  if ('__$idb' in v && !v.__$esc) {
    switch (v.__$idb) {
      case 'u': return undefined;
      case 'n': return v.v === 'NaN' ? NaN : v.v === 'Inf' ? Infinity : v.v === '-Inf' ? -Infinity : -0;
      case 'bi': return BigInt(v.v);
      case 'd': return new Date(v.v);
      case 'r': return new RegExp(v.s, v.f);
      case 'file': {
        const u8 = u8OfB64(v.v);
        return new W.File([u8.buffer], v.n || '', { type: v.t || '', lastModified: v.lm || 0 });
      }
      case 'blob': {
        const u8 = u8OfB64(v.v);
        return new W.Blob([u8.buffer], { type: v.t || '' });
      }
      case 'ab': return u8OfB64(v.v).buffer;
      case 'ta': {
        const u8 = u8OfB64(v.v);
        if (v.k === 'DataView') return new W.DataView(u8.buffer);
        const C = TA_CTORS[v.k] ? TA_CTORS[v.k]() : W.Uint8Array;
        return new C(u8.buffer);
      }
      case 'm': return new Map(v.v.map(([k, x]) => [unpackVal(k), unpackVal(x)]));
      case 's': return new Set(v.v.map(unpackVal));
    }
  }
  const o = {};
  for (const k of Object.keys(v)) {
    if (k === '__$esc') continue;
    o[k] = unpackVal(v[k]);
  }
  return o;
};

const serializeDb = data => JSON.stringify({
  v: data.version,
  s: Object.keys(data.stores).map(sn => {
    const st = data.stores[sn];
    return {
      n: st.name, kp: st.keyPath, ai: st.autoIncrement, nk: st.nextKey,
      ix: Object.keys(st.indexes).map(inm => {
        const ix = st.indexes[inm];
        return { n: ix.name, kp: ix.keyPath, u: ix.unique, m: ix.multiEntry };
      }),
      r: st.records.map(([k, val]) => [packVal(k), packVal(val)])
    };
  })
});
const deserializeDb = (name, raw) => {
  const j = JSON.parse(raw);
  const stores = Object.create(null);
  for (const st of (j.s || [])) {
    const indexes = Object.create(null);
    for (const ix of (st.ix || [])) indexes[ix.n] = { name: ix.n, keyPath: ix.kp, unique: !!ix.u, multiEntry: !!ix.m };
    const records = (st.r || []).map(([k, v]) => [unpackVal(k), unpackVal(v)]);
    records.sort((a, b) => cmpKey(a[0], b[0]));
    stores[st.n] = { name: st.n, keyPath: st.kp, autoIncrement: !!st.ai, nextKey: st.nk || 1, indexes, records };
  }
  return { name, version: j.v || 1, stores };
};
const cloneDbData = data => deserializeDb(data.name, serializeDb(data));

// ---- KeyPath Extraction & Injection ----
const validKeyPathPart = s => typeof s === 'string' && (s === '' || /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(s));
const checkKeyPath = kp => {
  if (kp === null || kp === undefined) return null;
  if (Array.isArray(kp)) {
    if (kp.length === 0) throw new DOMException('Invalid keyPath', 'SyntaxError');
    const out = kp.map(String);
    for (const p of out) if (!validKeyPathPart(p)) throw new DOMException('Invalid keyPath', 'SyntaxError');
    return out;
  }
  const s = String(kp);
  if (!validKeyPathPart(s)) throw new DOMException('Invalid keyPath', 'SyntaxError');
  return s;
};
const evalSinglePath = (val, path) => {
  if (path === '') return { ok: true, value: val };
  const parts = path.split('.');
  let cur = val;
  for (let i = 0; i < parts.length; i++) {
    if (cur === null || cur === undefined) return { ok: false };
    const p = parts[i];
    if (typeof cur === 'string' && p === 'length') { cur = cur.length; continue; }
    if (typeof cur !== 'object') return { ok: false };
    if (!(p in cur)) return { ok: false };
    cur = cur[p];
  }
  return { ok: true, value: cur };
};
const extractKeyPath = (val, kp) => {
  if (Array.isArray(kp)) {
    const out = [];
    for (let i = 0; i < kp.length; i++) {
      const r = evalSinglePath(val, kp[i]);
      if (!r.ok || !keyKind(r.value)) return { ok: false };
      out.push(cloneKey(r.value));
    }
    return { ok: true, value: out };
  }
  const r = evalSinglePath(val, kp);
  if (!r.ok || !keyKind(r.value)) return { ok: false };
  return { ok: true, value: cloneKey(r.value) };
};
const injectKeyPath = (val, kp, key) => {
  if (typeof kp !== 'string' || kp === '' || !val || typeof val !== 'object') return false;
  const parts = kp.split('.');
  let cur = val;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (cur[p] === undefined) cur[p] = {};
    if (!cur[p] || typeof cur[p] !== 'object') return false;
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = key;
  return true;
};

// ---- Index Entry Computation ----
const indexKeysFor = (val, ix) => {
  if (ix.multiEntry && typeof ix.keyPath === 'string') {
    const r = evalSinglePath(val, ix.keyPath);
    if (!r.ok) return [];
    if (Array.isArray(r.value)) {
      const out = [];
      for (let i = 0; i < r.value.length; i++) {
        if (i in r.value && keyKind(r.value[i])) {
          const k = cloneKey(r.value[i]);
          if (!out.some(x => cmpKey(x, k) === 0)) out.push(k);
        }
      }
      return out;
    }
    return keyKind(r.value) ? [cloneKey(r.value)] : [];
  }
  const r = extractKeyPath(val, ix.keyPath);
  return r.ok ? [r.value] : [];
};
const buildIndexEntries = (storeData, ix) => {
  const entries = [];
  for (let i = 0; i < storeData.records.length; i++) {
    const [pk, val] = storeData.records[i];
    const iks = indexKeysFor(val, ix);
    for (let j = 0; j < iks.length; j++) entries.push([iks[j], pk, val]);
  }
  entries.sort((a, b) => {
    const c = cmpKey(a[0], b[0]);
    return c !== 0 ? c : cmpKey(a[1], b[1]);
  });
  return entries;
};

// ---- Requests & Cursors ----
class IDBRequest extends EventTarget {
  constructor(source, tx) {
    super();
    this.source = source || null;
    this.transaction = tx || null;
    this.readyState = 'pending';
    def(this, { _res: undefined, _err: null });
  }
  get result() {
    if (this.readyState !== 'done') throw new DOMException('The request has not finished.', 'InvalidStateError');
    return this._res;
  }
  get error() {
    if (this.readyState !== 'done') throw new DOMException('The request has not finished.', 'InvalidStateError');
    return this._err;
  }
}
handlers(IDBRequest.prototype, ['success', 'error']);

class IDBOpenDBRequest extends IDBRequest {
  constructor() { super(null, null); }
}
handlers(IDBOpenDBRequest.prototype, ['blocked', 'upgradeneeded']);

class IDBCursor {
  constructor(req, source, direction, entries, keysOnly) {
    def(this, { _req: req, _entries: entries, _idx: 0, _got: true, _keysOnly: !!keysOnly });
    this.source = source;
    this.direction = direction;
    this._sync();
  }
  _sync() {
    const e = this._entries[this._idx];
    this.key = e ? cloneKey(e[0]) : undefined;
    this.primaryKey = e ? cloneKey(e[1]) : undefined;
    if (!this._keysOnly) this.value = e ? unpackVal(packVal(e[2])) : undefined;
  }
  continue(key) {
    if (!this._got) throw new DOMException('The cursor is already iterating.', 'InvalidStateError');
    const tx = this._req.transaction;
    tx._checkActive();
    let targetKey = undefined;
    if (key !== undefined) {
      targetKey = validKey(key);
      const rev = this.direction === 'prev' || this.direction === 'prevunique';
      const c = cmpKey(targetKey, this.key);
      if ((!rev && c <= 0) || (rev && c >= 0)) throw new DOMException('The parameter is less than or equal to this cursor\'s position.', 'DataError');
    }
    this._got = false;
    this._req.readyState = 'pending';
    const cur = this;
    tx._enqueue(this._req, () => {
      const rev = cur.direction === 'prev' || cur.direction === 'prevunique';
      cur._idx++;
      if (targetKey !== undefined) {
        while (cur._idx < cur._entries.length) {
          const c = cmpKey(cur._entries[cur._idx][0], targetKey);
          if ((!rev && c >= 0) || (rev && c <= 0)) break;
          cur._idx++;
        }
      }
      if (cur._idx >= cur._entries.length) return null;
      cur._sync(); cur._got = true;
      return cur;
    });
  }
  advance(count) {
    count = Math.trunc(Number(count));
    if (!Number.isFinite(count) || count <= 0) throw new TypeError('count must be a positive integer');
    if (!this._got) throw new DOMException('The cursor is already iterating.', 'InvalidStateError');
    const tx = this._req.transaction;
    tx._checkActive();
    this._got = false;
    this._req.readyState = 'pending';
    const cur = this;
    tx._enqueue(this._req, () => {
      cur._idx += count;
      if (cur._idx >= cur._entries.length) return null;
      cur._sync(); cur._got = true;
      return cur;
    });
  }
  update(value) {
    const tx = this._req.transaction;
    tx._checkWritable();
    const store = this.source instanceof IDBIndex ? this.source.objectStore : this.source;
    const st = store._st();
    const req = store._putImpl(value, st.keyPath === null ? this.primaryKey : undefined, false);
    const cur = this, idx = this._idx;
    if (cur._entries[idx]) cur._entries[idx][2] = unpackVal(packVal(value));
    return req;
  }
  delete() {
    const tx = this._req.transaction;
    tx._checkWritable();
    const store = this.source instanceof IDBIndex ? this.source.objectStore : this.source;
    return store.delete(this.primaryKey);
  }
}
class IDBCursorWithValue extends IDBCursor {}

// ---- Index & ObjectStore ----
const filterCursorEntries = (entries, range, direction) => {
  const rev = direction === 'prev' || direction === 'prevunique';
  const uniq = direction === 'nextunique' || direction === 'prevunique';
  let filtered = range ? entries.filter(e => range.includes(e[0])) : entries.slice();
  if (rev) filtered.reverse();
  if (uniq) {
    const out = [];
    for (let i = 0; i < filtered.length; i++) {
      if (out.length === 0 || cmpKey(out[out.length - 1][0], filtered[i][0]) !== 0) out.push(filtered[i]);
    }
    filtered = out;
  }
  return filtered;
};
const checkDir = d => {
  if (d !== 'next' && d !== 'nextunique' && d !== 'prev' && d !== 'prevunique') throw new TypeError(`Invalid direction '${d}'`);
  return d;
};

class IDBIndex {
  constructor(store, ix) {
    this.objectStore = store;
    this.name = ix.name;
    this.keyPath = Array.isArray(ix.keyPath) ? ix.keyPath.slice() : ix.keyPath;
    this.unique = ix.unique;
    this.multiEntry = ix.multiEntry;
  }
  _ix() {
    const ix = this.objectStore._st().indexes[this.name];
    if (!ix) throw new DOMException('The index has been deleted.', 'InvalidStateError');
    return ix;
  }
  _entries() { return buildIndexEntries(this.objectStore._st(), this._ix()); }
  get(q) {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q);
    if (!range) throw new DOMException('A key or key range is required.', 'DataError');
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hit = this._entries().find(e => range.includes(e[0]));
      return hit ? unpackVal(packVal(hit[2])) : undefined;
    });
    return req;
  }
  getKey(q) {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q);
    if (!range) throw new DOMException('A key or key range is required.', 'DataError');
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hit = this._entries().find(e => range.includes(e[0]));
      return hit ? cloneKey(hit[1]) : undefined;
    });
    return req;
  }
  getAll(q, count) {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q), lim = count === undefined ? Infinity : Math.max(0, Math.trunc(Number(count)));
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hits = range ? this._entries().filter(e => range.includes(e[0])) : this._entries();
      return hits.slice(0, lim).map(e => unpackVal(packVal(e[2])));
    });
    return req;
  }
  getAllKeys(q, count) {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q), lim = count === undefined ? Infinity : Math.max(0, Math.trunc(Number(count)));
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hits = range ? this._entries().filter(e => range.includes(e[0])) : this._entries();
      return hits.slice(0, lim).map(e => cloneKey(e[1]));
    });
    return req;
  }
  count(q) {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => (range ? this._entries().filter(e => range.includes(e[0])) : this._entries()).length);
    return req;
  }
  openCursor(q, direction = 'next') {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q), dir = checkDir(direction);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const list = filterCursorEntries(this._entries(), range, dir);
      return list.length ? new IDBCursorWithValue(req, this, dir, list, false) : null;
    });
    return req;
  }
  openKeyCursor(q, direction = 'next') {
    const tx = this.objectStore.transaction; tx._checkActive();
    const range = toRange(q), dir = checkDir(direction);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const list = filterCursorEntries(this._entries(), range, dir);
      return list.length ? new IDBCursor(req, this, dir, list, true) : null;
    });
    return req;
  }
}

class IDBObjectStore {
  constructor(tx, name) {
    this.transaction = tx;
    this.name = name;
  }
  _st() {
    const st = this.transaction.db._data.stores[this.name];
    if (!st) throw new DOMException('The object store has been deleted.', 'InvalidStateError');
    return st;
  }
  get keyPath() { const kp = this._st().keyPath; return Array.isArray(kp) ? kp.slice() : kp; }
  get autoIncrement() { return this._st().autoIncrement; }
  get indexNames() { return strList(Object.keys(this._st().indexes).sort()); }
  _putImpl(value, keyArg, noOverwrite) {
    const tx = this.transaction;
    tx._checkWritable();
    const st = this._st();
    const cloned = unpackVal(packVal(value));
    if (st.keyPath !== null && keyArg !== undefined) {
      throw new DOMException('The object store uses in-line keys and the key parameter was provided.', 'DataError');
    }
    let explicitKey = undefined;
    if (st.keyPath === null) {
      if (keyArg !== undefined) explicitKey = validKey(keyArg);
      else if (!st.autoIncrement) throw new DOMException('The object store uses out-of-line keys and has no key generator and the key parameter was not provided.', 'DataError');
    } else if (!st.autoIncrement) {
      const ex = extractKeyPath(cloned, st.keyPath);
      if (!ex.ok) throw new DOMException('Evaluating the object store\'s key path did not yield a value.', 'DataError');
      explicitKey = ex.value;
    }
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const s = this._st();
      let useKey = explicitKey;
      if (useKey === undefined) {
        if (s.keyPath !== null) {
          const ex = extractKeyPath(cloned, s.keyPath);
          if (ex.ok) {
            useKey = ex.value;
          } else {
            useKey = s.nextKey++;
            if (!injectKeyPath(cloned, s.keyPath, useKey)) throw new DOMException('Evaluating the object store\'s key path did not yield a value.', 'DataError');
          }
        } else {
          useKey = s.nextKey++;
        }
      }
      if (s.autoIncrement && typeof useKey === 'number' && Number.isFinite(useKey) && useKey >= 1) {
        const next = Math.floor(useKey) + 1;
        if (next > s.nextKey) s.nextKey = next;
      }
      const existingIdx = s.records.findIndex(r => cmpKey(r[0], useKey) === 0);
      if (noOverwrite && existingIdx >= 0) throw new DOMException('Key already exists in the object store.', 'ConstraintError');
      // Check unique index constraints against all other records.
      for (const inm of Object.keys(s.indexes)) {
        const ix = s.indexes[inm];
        if (!ix.unique) continue;
        const newKeys = indexKeysFor(cloned, ix);
        if (!newKeys.length) continue;
        for (let i = 0; i < s.records.length; i++) {
          if (i === existingIdx) continue;
          const oldKeys = indexKeysFor(s.records[i][1], ix);
          for (const nk of newKeys) {
            if (oldKeys.some(ok => cmpKey(ok, nk) === 0)) throw new DOMException(`Unable to add key to index '${inm}': at least one key does not satisfy the uniqueness requirements.`, 'ConstraintError');
          }
        }
      }
      if (existingIdx >= 0) s.records[existingIdx] = [cloneKey(useKey), cloned];
      else {
        s.records.push([cloneKey(useKey), cloned]);
        s.records.sort((a, b) => cmpKey(a[0], b[0]));
      }
      tx._dirty = true;
      return cloneKey(useKey);
    });
    return req;
  }
  put(value, key) { return this._putImpl(value, key, false); }
  add(value, key) { return this._putImpl(value, key, true); }
  get(q) {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q);
    if (!range) throw new DOMException('A key or key range is required.', 'DataError');
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hit = this._st().records.find(r => range.includes(r[0]));
      return hit ? unpackVal(packVal(hit[1])) : undefined;
    });
    return req;
  }
  getKey(q) {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q);
    if (!range) throw new DOMException('A key or key range is required.', 'DataError');
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const hit = this._st().records.find(r => range.includes(r[0]));
      return hit ? cloneKey(hit[0]) : undefined;
    });
    return req;
  }
  getAll(q, count) {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q), lim = count === undefined ? Infinity : Math.max(0, Math.trunc(Number(count)));
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const recs = this._st().records;
      const hits = range ? recs.filter(r => range.includes(r[0])) : recs;
      return hits.slice(0, lim).map(r => unpackVal(packVal(r[1])));
    });
    return req;
  }
  getAllKeys(q, count) {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q), lim = count === undefined ? Infinity : Math.max(0, Math.trunc(Number(count)));
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const recs = this._st().records;
      const hits = range ? recs.filter(r => range.includes(r[0])) : recs;
      return hits.slice(0, lim).map(r => cloneKey(r[0]));
    });
    return req;
  }
  count(q) {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const recs = this._st().records;
      return (range ? recs.filter(r => range.includes(r[0])) : recs).length;
    });
    return req;
  }
  delete(q) {
    const tx = this.transaction; tx._checkWritable();
    const range = toRange(q);
    if (!range) throw new DOMException('A key or key range is required.', 'DataError');
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const s = this._st(), before = s.records.length;
      s.records = s.records.filter(r => !range.includes(r[0]));
      if (s.records.length !== before) tx._dirty = true;
      return undefined;
    });
    return req;
  }
  clear() {
    const tx = this.transaction; tx._checkWritable();
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const s = this._st();
      if (s.records.length > 0) { s.records = []; tx._dirty = true; }
      return undefined;
    });
    return req;
  }
  openCursor(q, direction = 'next') {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q), dir = checkDir(direction);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const entries = this._st().records.map(r => [r[0], r[0], r[1]]);
      const list = filterCursorEntries(entries, range, dir);
      return list.length ? new IDBCursorWithValue(req, this, dir, list, false) : null;
    });
    return req;
  }
  openKeyCursor(q, direction = 'next') {
    const tx = this.transaction; tx._checkActive();
    const range = toRange(q), dir = checkDir(direction);
    const req = new IDBRequest(this, tx);
    tx._enqueue(req, () => {
      const entries = this._st().records.map(r => [r[0], r[0], r[1]]);
      const list = filterCursorEntries(entries, range, dir);
      return list.length ? new IDBCursor(req, this, dir, list, true) : null;
    });
    return req;
  }
  createIndex(name, keyPath, opts = {}) {
    const tx = this.transaction;
    if (tx.mode !== 'versionchange') throw new DOMException('The database is not running a version change transaction.', 'InvalidStateError');
    tx._checkActive();
    name = String(name);
    const st = this._st();
    if (name in st.indexes) throw new DOMException(`An index with the name '${name}' already exists.`, 'ConstraintError');
    const kp = checkKeyPath(keyPath);
    if (kp === null) throw new DOMException('Invalid keyPath', 'SyntaxError');
    const unique = !!(opts && opts.unique), multiEntry = !!(opts && opts.multiEntry);
    if (multiEntry && Array.isArray(kp)) throw new DOMException('multiEntry cannot be true with array keyPath.', 'InvalidAccessError');
    const ix = { name, keyPath: kp, unique, multiEntry };
    if (unique) {
      const entries = buildIndexEntries(st, ix);
      for (let i = 1; i < entries.length; i++) {
        if (cmpKey(entries[i - 1][0], entries[i][0]) === 0) throw new DOMException(`Existing records violate unique constraint on index '${name}'.`, 'ConstraintError');
      }
    }
    st.indexes[name] = ix;
    tx._dirty = true;
    return new IDBIndex(this, ix);
  }
  deleteIndex(name) {
    const tx = this.transaction;
    if (tx.mode !== 'versionchange') throw new DOMException('The database is not running a version change transaction.', 'InvalidStateError');
    tx._checkActive();
    name = String(name);
    const st = this._st();
    if (!(name in st.indexes)) throw new DOMException(`No index named '${name}' exists.`, 'NotFoundError');
    delete st.indexes[name];
    tx._dirty = true;
  }
  index(name) {
    this.transaction._checkActive();
    name = String(name);
    const ix = this._st().indexes[name];
    if (!ix) throw new DOMException(`No index named '${name}' exists.`, 'NotFoundError');
    return new IDBIndex(this, ix);
  }
}

// ---- Transaction & Database ----
class IDBTransaction extends EventTarget {
  constructor(db, storeNames, mode, onFinished) {
    super();
    this.db = db;
    this.mode = mode;
    this.objectStoreNames = strList(storeNames);
    this.error = null;
    def(this, {
      _q: [], _active: true, _done: false, _aborted: false, _dirty: false,
      _scheduled: false, _snap: mode === 'readonly' ? null : cloneDbData(db._data),
      _onFinished: onFinished || null
    });
    this._schedule();
  }
  _checkActive() {
    if (this._done || this._aborted) throw new DOMException('The transaction has finished.', 'TransactionInactiveError');
  }
  _checkWritable() {
    this._checkActive();
    if (this.mode === 'readonly') throw new DOMException('The transaction is read-only.', 'ReadOnlyError');
  }
  objectStore(name) {
    name = String(name);
    if (!this.objectStoreNames.contains(name) && !(this.mode === 'versionchange' && name in this.db._data.stores)) {
      throw new DOMException(`No objectStore named '${name}' in this transaction.`, 'NotFoundError');
    }
    return new IDBObjectStore(this, name);
  }
  _enqueue(req, fn) {
    this._q.push({ req, fn });
    this._schedule();
  }
  _schedule() {
    if (this._scheduled || this._done) return;
    this._scheduled = true;
    W.setTimeout(() => this._pump(), 0);
  }
  _pump() {
    this._scheduled = false;
    if (this._done) return;
    if (this._aborted) { this._finishAbort(); return; }
    if (this._q.length > 0) {
      const { req, fn } = this._q.shift();
      this._active = true;
      let val, err = null;
      try { val = fn(); } catch (e) { err = e instanceof Error ? e : new DOMException(String(e), 'DataError'); }
      req.readyState = 'done';
      if (err) {
        req._err = err; req._res = undefined;
        const ev = new Event('error', { bubbles: true, cancelable: true });
        fire(req, ev);
        if (!ev._stop) { ev.target = req; fire(this, ev); }
        if (!ev._stop) { ev.target = req; fire(this.db, ev); }
        if (!ev.defaultPrevented) {
          this.error = err;
          if (!this._aborted) { this._aborted = true; this._finishAbort(); return; }
        }
      } else {
        req._err = null; req._res = val;
        fire(req, new Event('success', { bubbles: false, cancelable: false }));
      }
      if (!this._done) this._schedule();
      return;
    }
    this._commit();
  }
  _commit() {
    if (this._done || this._aborted) return;
    this._done = true; this._active = false;
    if (this.mode !== 'readonly' && this._dirty) {
      const encoded = serializeDb(this.db._data);
      if (!$.idb(2, this.db.name, encoded)) {
        this._aborted = true;
        this.error = new DOMException('IndexedDB quota exceeded.', 'QuotaExceededError');
        if (this._snap) this.db._data = this._snap;
        fire(this, new Event('abort', { bubbles: true }));
        if (this._onFinished) this._onFinished(false, this.error);
        return;
      }
      liveDbs.set(this.db.name, this.db._data);
    }
    fire(this, new Event('complete', { bubbles: false }));
    if (this._onFinished) this._onFinished(true, null);
  }
  _finishAbort() {
    if (this._done) return;
    this._done = true; this._active = false;
    this._q.length = 0;
    if (this._snap) {
      this.db._data = this._snap;
      if (liveDbs.get(this.db.name)) liveDbs.set(this.db.name, this._snap);
    }
    fire(this, new Event('abort', { bubbles: true }));
    if (this._onFinished) this._onFinished(false, this.error || new DOMException('The transaction was aborted.', 'AbortError'));
  }
  abort() {
    if (this._done) throw new DOMException('The transaction has already finished.', 'InvalidStateError');
    this._aborted = true;
    this._schedule();
  }
  commit() {
    this._checkActive();
    this._schedule();
  }
}
handlers(IDBTransaction.prototype, ['abort', 'complete', 'error']);

class IDBDatabase extends EventTarget {
  constructor(data) {
    super();
    def(this, { _data: data, _closed: false, _upgradeTx: null });
  }
  get name() { return this._data.name; }
  get version() { return this._data.version; }
  get objectStoreNames() { return strList(Object.keys(this._data.stores).sort()); }
  createObjectStore(name, opts = {}) {
    if (!this._upgradeTx || this._upgradeTx._done) throw new DOMException('The database is not running a version change transaction.', 'InvalidStateError');
    name = String(name);
    if (name in this._data.stores) throw new DOMException(`An object store with the name '${name}' already exists.`, 'ConstraintError');
    const kp = opts && opts.keyPath !== undefined && opts.keyPath !== null ? checkKeyPath(opts.keyPath) : null;
    const ai = !!(opts && opts.autoIncrement);
    if (ai && (kp === '' || Array.isArray(kp))) throw new DOMException('autoIncrement cannot be true with empty or array keyPath.', 'InvalidAccessError');
    this._data.stores[name] = { name, keyPath: kp, autoIncrement: ai, nextKey: 1, indexes: Object.create(null), records: [] };
    this._upgradeTx._dirty = true;
    if (!this._upgradeTx.objectStoreNames.contains(name)) this._upgradeTx.objectStoreNames.push(name);
    return new IDBObjectStore(this._upgradeTx, name);
  }
  deleteObjectStore(name) {
    if (!this._upgradeTx || this._upgradeTx._done) throw new DOMException('The database is not running a version change transaction.', 'InvalidStateError');
    name = String(name);
    if (!(name in this._data.stores)) throw new DOMException(`No object store named '${name}' exists.`, 'NotFoundError');
    delete this._data.stores[name];
    const idx = this._upgradeTx.objectStoreNames.indexOf(name);
    if (idx >= 0) this._upgradeTx.objectStoreNames.splice(idx, 1);
    this._upgradeTx._dirty = true;
  }
  transaction(storeNames, mode = 'readonly') {
    if (this._closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
    if (mode !== 'readonly' && mode !== 'readwrite') throw new TypeError(`Invalid transaction mode '${mode}'`);
    const list = typeof storeNames === 'string' ? [storeNames] : Array.from(storeNames, String);
    if (list.length === 0) throw new DOMException('storeNames cannot be empty.', 'InvalidAccessError');
    const uniq = [...new Set(list)];
    for (const s of uniq) {
      if (!(s in this._data.stores)) throw new DOMException(`One of the specified object stores ('${s}') was not found.`, 'NotFoundError');
    }
    return new IDBTransaction(this, uniq, mode);
  }
  close() { this._closed = true; }
}
handlers(IDBDatabase.prototype, ['abort', 'close', 'error', 'versionchange']);

// ---- IDBFactory ----
const liveDbs = new Map();
const loadDbData = name => {
  if (liveDbs.has(name)) return liveDbs.get(name);
  const raw = $.idb(1, name);
  if (raw === null) return null;
  const d = deserializeDb(name, raw);
  liveDbs.set(name, d);
  return d;
};

class IDBFactory {
  cmp(a, b) { return cmpKey(a, b); }
  open(name, version) {
    name = String(name);
    let hasVer = version !== undefined;
    let ver = 1;
    if (hasVer) {
      ver = Number(version);
      if (!Number.isFinite(ver) || ver < 1 || Math.floor(ver) !== ver) throw new TypeError(`Value ${version} is not a valid positive integer version.`);
    }
    const req = new IDBOpenDBRequest();
    W.setTimeout(() => {
      const existing = loadDbData(name);
      const oldVer = existing ? existing.version : 0;
      const targetVer = hasVer ? ver : (existing ? oldVer : 1);
      if (existing && hasVer && targetVer < oldVer) {
        req.readyState = 'done';
        req._err = new DOMException(`The requested version (${targetVer}) is less than the existing version (${oldVer}).`, 'VersionError');
        fire(req, new Event('error', { bubbles: true, cancelable: true }));
        return;
      }
      if (!existing || targetVer > oldVer) {
        const data = existing || { name, version: targetVer, stores: Object.create(null) };
        const prevSnap = existing ? cloneDbData(existing) : null;
        data.version = targetVer;
        const db = new IDBDatabase(data);
        const tx = new IDBTransaction(db, Object.keys(data.stores), 'versionchange', (ok, err) => {
          db._upgradeTx = null;
          req.transaction = null;
          if (!ok) {
            if (prevSnap) liveDbs.set(name, prevSnap);
            else liveDbs.delete(name);
            req.readyState = 'done';
            req._res = undefined;
            req._err = err || new DOMException('Upgrade transaction aborted.', 'AbortError');
            fire(req, new Event('error', { bubbles: true, cancelable: true }));
            return;
          }
          req.readyState = 'done';
          req._res = db;
          req._err = null;
          fire(req, new Event('success', { bubbles: false }));
        });
        tx._dirty = true;
        db._upgradeTx = tx;
        req.transaction = tx;
        req.readyState = 'done';
        req._res = db;
        fire(req, new IDBVersionChangeEvent('upgradeneeded', { oldVersion: oldVer, newVersion: targetVer }));
        return;
      }
      const db = new IDBDatabase(existing);
      req.readyState = 'done';
      req._res = db;
      req._err = null;
      fire(req, new Event('success', { bubbles: false }));
    }, 0);
    return req;
  }
  deleteDatabase(name) {
    name = String(name);
    const req = new IDBOpenDBRequest();
    W.setTimeout(() => {
      const existing = loadDbData(name);
      const oldVer = existing ? existing.version : 0;
      liveDbs.delete(name);
      $.idb(3, name);
      req.readyState = 'done';
      req._res = undefined;
      req._err = null;
      fire(req, new IDBVersionChangeEvent('success', { oldVersion: oldVer, newVersion: null }));
    }, 0);
    return req;
  }
  databases() {
    const flat = $.idb(4);
    const out = [];
    for (let i = 0; i < flat.length; i += 2) {
      try { const j = JSON.parse(flat[i + 1]); out.push({ name: flat[i], version: j.v || 1 }); } catch {}
    }
    return Promise.resolve(out);
  }
}

const indexedDB = new IDBFactory();
return {
  indexedDB, IDBFactory, IDBDatabase, IDBObjectStore, IDBIndex, IDBTransaction,
  IDBRequest, IDBOpenDBRequest, IDBCursor, IDBCursorWithValue, IDBKeyRange, IDBVersionChangeEvent
};
})
