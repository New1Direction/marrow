// Lossless observation encoder for Marrow <-> Chromium verification.
// Encodes values BEFORE crossing the CDP JSON.stringify boundary without invoking
// arbitrary getters, toJSON hooks, or arbitrary thenables.

export const OBSERVE_ENCODER_SOURCE = `
const __marrowCreateObserverEncoder = (preReg) => {
  const _hasOwn = Object.prototype.hasOwnProperty;
  const _getOwnPropDesc = Object.getOwnPropertyDescriptor;
  const _getOwnPropNames = Object.getOwnPropertyNames;
  const _isArray = Array.isArray;
  const _objIs = Object.is;
  const _toString = Object.prototype.toString;
  const _nodeTypeGet = (typeof Node !== 'undefined' && _getOwnPropDesc(Node.prototype, 'nodeType'))
    ? _getOwnPropDesc(Node.prototype, 'nodeType').get : null;
  const _getAttr = (typeof Element !== 'undefined' && Element.prototype.getAttribute)
    ? Element.prototype.getAttribute : null;
  const _domExcCodeGet = (typeof DOMException !== 'undefined' && _getOwnPropDesc(DOMException.prototype, 'code'))
    ? _getOwnPropDesc(DOMException.prototype, 'code').get : null;

  const ids = new Map();
  let nextObjId = 1;
  if (preReg) {
    for (const [label, target] of preReg) {
      if (target !== null && (typeof target === 'object' || typeof target === 'function')) {
        ids.set(target, label);
      }
    }
  }

  const stableId = (v) => {
    let id = ids.get(v);
    if (!id) {
      id = 'obj#' + (nextObjId++);
      ids.set(v, id);
    }
    return id;
  };

  const safeDataStr = (obj, key) => {
    let cur = obj;
    for (let depth = 0; cur && depth < 8; depth++) {
      const d = _getOwnPropDesc(cur, key);
      if (d) {
        if ('value' in d) return d.value === undefined ? null : String(d.value);
        return null;
      }
      cur = Object.getPrototypeOf(cur);
    }
    return null;
  };

  const isDomNode = (v) => typeof Node !== 'undefined' && v instanceof Node;
  const isDomExc = (v) => typeof DOMException !== 'undefined' && v instanceof DOMException;
  const isErrorObj = (v) => {
    if (v instanceof Error) return true;
    if (typeof Error.isError === 'function' && Error.isError(v)) return true;
    return isDomExc(v);
  };

  const encodeError = (v) => {
    const id = stableId(v);
    const domExc = isDomExc(v);
    let name = safeDataStr(v, 'name');
    if (name === null && domExc) {
      const d = _getOwnPropDesc(DOMException.prototype, 'name');
      if (d && typeof d.get === 'function') {
        try { name = String(d.get.call(v)); } catch { name = 'DOMException'; }
      }
    }
    let message = safeDataStr(v, 'message');
    if (message === null && domExc) {
      const d = _getOwnPropDesc(DOMException.prototype, 'message');
      if (d && typeof d.get === 'function') {
        try { message = String(d.get.call(v)); } catch { message = ''; }
      }
    }
    let code = null;
    if (domExc && _domExcCodeGet) {
      try { code = _domExcCodeGet.call(v); } catch { code = null; }
    }
    return {
      $t: 'error',
      id,
      name: name ?? 'Error',
      message: message ?? '',
      isDOMException: domExc,
      code,
    };
  };

  const active = new Set();

  const encode = (v) => {
    if (v === undefined) return { $t: 'undef' };
    if (v === null) return { $t: 'null' };
    const ty = typeof v;
    if (ty === 'boolean') return { $t: 'bool', v };
    if (ty === 'string') return { $t: 'str', v };
    if (ty === 'bigint') return { $t: 'bigint', v: v.toString() };
    if (ty === 'symbol') return { $t: 'sym', desc: v.description === undefined ? null : v.description };
    if (ty === 'number') {
      if (Number.isNaN(v)) return { $t: 'num', special: 'NaN' };
      if (v === Infinity) return { $t: 'num', special: '+Infinity' };
      if (v === -Infinity) return { $t: 'num', special: '-Infinity' };
      if (_objIs(v, -0)) return { $t: 'num', special: '-0' };
      return { $t: 'num', v };
    }
    if (ty === 'function') {
      return { $t: 'fn', id: stableId(v), name: safeDataStr(v, 'name') };
    }
    if (isDomNode(v)) {
      const id = stableId(v);
      let nodeType = null;
      if (_nodeTypeGet) {
        try { nodeType = _nodeTypeGet.call(v); } catch { nodeType = null; }
      }
      let domId = null;
      if (nodeType === 1 && _getAttr) {
        try { domId = _getAttr.call(v, 'id'); } catch { domId = null; }
      }
      return { $t: 'node', id, nodeType, domId };
    }
    if (isErrorObj(v)) {
      return encodeError(v);
    }
    const id = stableId(v);
    if (active.has(v)) {
      return { $t: 'cycle', id };
    }
    active.add(v);
    try {
      if (_isArray(v)) {
        const len = v.length;
        const items = [];
        for (let i = 0; i < len; i++) {
          if (!_hasOwn.call(v, i)) {
            items.push({ $t: 'hole' });
          } else {
            const d = _getOwnPropDesc(v, i);
            if (!d) {
              items.push({ $t: 'hole' });
            } else if ('value' in d) {
              items.push(encode(d.value));
            } else {
              items.push({ $t: 'accessor', get: typeof d.get === 'function', set: typeof d.set === 'function' });
            }
          }
        }
        return { $t: 'array', id, len, items };
      }
      const tag = _toString.call(v);
      const keys = _getOwnPropNames(v);
      const entries = [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const d = _getOwnPropDesc(v, k);
        if (!d) continue;
        if ('value' in d) {
          entries.push([k, encode(d.value)]);
        } else {
          entries.push([k, { $t: 'accessor', get: typeof d.get === 'function', set: typeof d.set === 'function' }]);
        }
      }
      return { $t: 'obj', id, tag, entries };
    } finally {
      active.delete(v);
    }
  };

  const run = (fn) => {
    let out;
    try {
      out = fn();
    } catch (err) {
      return JSON.stringify({ $outcome: 'throw', error: encode(err) });
    }
    if (typeof Promise !== 'undefined' && out instanceof Promise) {
      return out.then(
        (val) => JSON.stringify({ $outcome: 'resolve', value: encode(val) }),
        (err) => JSON.stringify({ $outcome: 'reject', error: encode(err) })
      );
    }
    return JSON.stringify({ $outcome: 'return', value: encode(out) });
  };

  return { encode, run, stableId };
};
`;

/**
 * Builds an in-page JS expression that runs `fnExpr` (a 0-arg function `() => ...`
 * or `async () => ...`) and returns a JSON string encoding the full lossless result
 * BEFORE crossing JSON.stringify.
 */
export function buildObservedExpression(fnExpr, preRegExpr = 'null') {
  return `(() => {
${OBSERVE_ENCODER_SOURCE}
const __enc = __marrowCreateObserverEncoder(${preRegExpr});
return __enc.run(${fnExpr});
})()`;
}

/**
 * Evaluates a lossless observation expression over CDP with awaitPromise: true.
 */
export async function evalObserved(cdp, sessionId, fnExpr, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30000;
  const preRegExpr = opts.preRegExpr ?? 'null';
  const expression = buildObservedExpression(fnExpr, preRegExpr);
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId, timeoutMs);
  if (r.exceptionDetails) {
    const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'CDP wrapper exception';
    throw new Error(`Observe wrapper threw unexpectedly: ${desc}`);
  }
  if (!r.result || typeof r.result.value !== 'string') {
    throw new Error(`Observe wrapper returned non-string: ${JSON.stringify(r)}`);
  }
  return JSON.parse(r.result.value);
}

/**
 * Local JS helper for unit-testing the exact same encoder code directly in Node.
 */
export function runEncoderLocally(fn, preReg = null) {
  const factory = new Function(`${OBSERVE_ENCODER_SOURCE}\nreturn __marrowCreateObserverEncoder;`)();
  const enc = factory(preReg);
  const res = enc.run(fn);
  if (res instanceof Promise) {
    return res.then(s => JSON.parse(s));
  }
  return JSON.parse(res);
}
