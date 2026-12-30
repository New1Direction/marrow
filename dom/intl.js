// Thin lazy ECMA-402 Intl binding delegating all CLDR/UTS35/IANA-TZ/UAX29 work to pure-Blood `marrow_intl` via `$.intlOp`.
(function ($, getLang, def) {
'use strict';
const op = (code, a, b, c, d) => $.intlOp(code, a, b, c, d);
const defineRO = (obj, k, v) => Object.defineProperty(obj, k, { value: v, writable: false, enumerable: false, configurable: false });
const defineTag = (proto, name) => Object.defineProperty(proto, Symbol.toStringTag, { value: name, writable: false, enumerable: false, configurable: true });
const defineFn = (obj, k, fn) => Object.defineProperty(obj, k, { value: fn, writable: true, enumerable: false, configurable: true });

// ECMA-402 ToString that throws TypeError on Symbol (unlike String(sym))
const toStr = v => {
  if (typeof v === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
  return '' + v;
};

const toLocaleList = locales => {
  if (locales === undefined) return [];
  if (typeof locales === 'string') return [locales];
  if (locales !== null && typeof locales === 'object' && locales instanceof Locale) return [locales._r.tag];
  if (locales === null || typeof locales === 'symbol') throw new TypeError('Language ID should be string or object.');
  const obj = Object(locales);
  const len = Number(obj.length);
  const out = [];
  if (Number.isFinite(len) && len >= 0) {
    const n = Math.min(Math.trunc(len), 0x10000);
    for (let i = 0; i < n; i++) {
      if (!(i in obj)) continue;
      const v = obj[i];
      if (typeof v === 'string') out.push(v);
      else if (v !== null && typeof v === 'object') out.push(v instanceof Locale ? v._r.tag : toStr(v));
      else throw new TypeError('Language ID should be string or object.');
    }
    return out;
  }
  return [];
};

const toOpts = o => {
  if (o === undefined) return {};
  if (o === null) throw new TypeError('Cannot convert undefined or null to object');
  return Object(o);
};

// Reads an option property ONCE, coercing via ECMA-402 ToString; rejects empty string when `nonEmpty`.
const strOpt = (o, k, nonEmpty = true) => {
  const v = o[k];
  if (v === undefined) return undefined;
  const s = toStr(v);
  if (nonEmpty && s === '') throw new RangeError(`Value "" out of range for ${k}`);
  return s;
};
const intOpt = (o, k) => {
  const v = o[k];
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new RangeError(`${k} value is out of range.`);
  return Math.trunc(n);
};
const checkMatcher = o => {
  const lm = strOpt(o, 'localeMatcher');
  if (lm !== undefined && lm !== 'lookup' && lm !== 'best fit') throw new RangeError(`Value ${lm} out of range for localeMatcher`);
};
const checkValidTagType = (s, name) => {
  if (!/^[A-Za-z0-9]{3,8}(?:-[A-Za-z0-9]{3,8})*$/.test(s)) throw new RangeError(`Invalid ${name}: ${s}`);
  return s;
};

function getCanonicalLocales(locales) { return op(0, toLocaleList(locales)); }
function supportedValuesOf(key) { return op(1, toStr(key)); }
function supportedLocalesOf(locales, options = undefined) {
  const list = toLocaleList(locales);
  if (options !== undefined) checkMatcher(toOpts(options));
  return op(2, list);
}

class Locale {
  constructor(tag, options = undefined) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Intl.Locale': 1 argument required.");
    if (typeof tag !== 'string' && (tag === null || typeof tag !== 'object')) {
      throw new TypeError("First argument to Intl.Locale constructor can't be empty or missing");
    }
    const raw = tag instanceof Locale ? tag._r.tag : toStr(tag);
    const o = options === undefined ? {} : toOpts(options);
    const clean = {};
    const vBase = o.baseName;
    if (vBase !== undefined) { toStr(vBase); }
    for (const k of ['language', 'script', 'region', 'calendar', 'collation', 'hourCycle', 'caseFirst', 'numberingSystem']) {
      const v = o[k];
      if (v !== undefined) {
        const s = toStr(v);
        if (s === '') throw new RangeError(`Invalid ${k}: ""`);
        if (k === 'calendar' || k === 'collation' || k === 'numberingSystem') checkValidTagType(s, k);
        clean[k] = s;
      }
    }
    const vNum = o.numeric;
    if (vNum !== undefined) clean.numeric = Boolean(vNum);
    const r = op(3, raw, clean);
    def(this, { _r: r });
  }
  get baseName() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.baseName; }
  get language() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.language; }
  get script() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.script; }
  get region() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.region; }
  get calendar() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.calendar; }
  get caseFirst() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.caseFirst; }
  get collation() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.collation; }
  get hourCycle() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.hourCycle; }
  get numberingSystem() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.numberingSystem; }
  get numeric() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.numeric; }
  maximize() {
    if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver');
    const r = op(4, 'max', this._r.tag);
    const inst = Object.create(Locale.prototype);
    def(inst, { _r: r });
    return inst;
  }
  minimize() {
    if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver');
    const r = op(4, 'min', this._r.tag);
    const inst = Object.create(Locale.prototype);
    def(inst, { _r: r });
    return inst;
  }
  getCalendars() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'calendars', this._r.tag); }
  getCollations() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'collations', this._r.tag); }
  getHourCycles() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'hourCycles', this._r.tag); }
  getNumberingSystems() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'numberingSystems', this._r.tag); }
  getTimeZones() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'timeZones', this._r.tag); }
  getTextInfo() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'text', this._r.tag); }
  getWeekInfo() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return op(4, 'week', this._r.tag); }
  toString() { if (!(this instanceof Locale)) throw new TypeError('Incompatible receiver'); return this._r.tag; }
}
defineTag(Locale.prototype, 'Intl.Locale');

function toNumArg(v) {
  if (typeof v === 'bigint') return Number(v);
  return Number(v);
}

function NumberFormat(locales = undefined, options = undefined) {
  if (!(this instanceof NumberFormat)) return new NumberFormat(locales, options);
  const locs = toLocaleList(locales);
  const o = toOpts(options);
  checkMatcher(o);
  const clean = {};
  const nu = strOpt(o, 'numberingSystem');
  if (nu !== undefined) clean.numberingSystem = checkValidTagType(nu, 'numberingSystem');
  const style = strOpt(o, 'style');
  if (style !== undefined) clean.style = style;
  const effStyle = style || 'decimal';
  const cur = strOpt(o, 'currency');
  if (cur !== undefined) clean.currency = cur;
  else if (effStyle === 'currency') throw new TypeError('Currency code is required with currency style.');
  const cd = strOpt(o, 'currencyDisplay'); if (cd !== undefined) clean.currencyDisplay = cd;
  const cs = strOpt(o, 'currencySign'); if (cs !== undefined) clean.currencySign = cs;
  const unit = strOpt(o, 'unit');
  if (unit !== undefined) clean.unit = unit;
  else if (effStyle === 'unit') throw new TypeError('Unit is required with unit style.');
  const ud = strOpt(o, 'unitDisplay'); if (ud !== undefined) clean.unitDisplay = ud;
  const nt = strOpt(o, 'notation'); if (nt !== undefined) clean.notation = nt;
  const cpd = strOpt(o, 'compactDisplay'); if (cpd !== undefined) clean.compactDisplay = cpd;
  const sd = strOpt(o, 'signDisplay'); if (sd !== undefined) clean.signDisplay = sd;
  const ugv = o.useGrouping;
  if (ugv !== undefined) {
    if (ugv === false || ugv === '' || ugv === null || ugv === 0) clean.useGrouping = 'false';
    else if (ugv === true) clean.useGrouping = 'always';
    else {
      const ugs = toStr(ugv);
      if (!['always', 'auto', 'min2', 'false'].includes(ugs)) throw new RangeError(`Invalid useGrouping: ${ugs}`);
      clean.useGrouping = ugs;
    }
  }
  const rm = strOpt(o, 'roundingMode'); if (rm !== undefined) clean.roundingMode = rm;
  const rp = strOpt(o, 'roundingPriority'); if (rp !== undefined) clean.roundingPriority = rp;
  const tzd = strOpt(o, 'trailingZeroDisplay'); if (tzd !== undefined) clean.trailingZeroDisplay = tzd;
  for (const k of ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits', 'roundingIncrement']) {
    const iv = intOpt(o, k);
    if (iv !== undefined) clean[k] = iv;
  }
  const resolved = op(5, locs, clean);
  def(this, { _o: resolved });
}
defineRO(NumberFormat, 'prototype', NumberFormat.prototype);
defineFn(NumberFormat, 'supportedLocalesOf', supportedLocalesOf);
Object.defineProperties(NumberFormat.prototype, {
  constructor: { value: NumberFormat, writable: true, enumerable: false, configurable: true },
  format: {
    get() {
      if (!(this instanceof NumberFormat)) throw new TypeError('Incompatible receiver');
      return this._bf || (this._bf = v => op(6, this._o, toNumArg(v), 0));
    },
    enumerable: false, configurable: true
  },
  formatToParts: { value: function formatToParts(v = undefined) { if (!(this instanceof NumberFormat)) throw new TypeError('Incompatible receiver'); return op(6, this._o, toNumArg(v), 1); }, writable: true, enumerable: false, configurable: true },
  formatRange: { value: function formatRange(start, end) { if (!(this instanceof NumberFormat)) throw new TypeError('Incompatible receiver'); if (start === undefined || end === undefined) throw new TypeError('start and end are required'); return op(7, this._o, toNumArg(start), toNumArg(end), 0); }, writable: true, enumerable: false, configurable: true },
  formatRangeToParts: { value: function formatRangeToParts(start, end) { if (!(this instanceof NumberFormat)) throw new TypeError('Incompatible receiver'); if (start === undefined || end === undefined) throw new TypeError('start and end are required'); return op(7, this._o, toNumArg(start), toNumArg(end), 1); }, writable: true, enumerable: false, configurable: true },
  resolvedOptions: { value: function resolvedOptions() { if (!(this instanceof NumberFormat)) throw new TypeError('Incompatible receiver'); return { ...this._o }; }, writable: true, enumerable: false, configurable: true },
});
defineTag(NumberFormat.prototype, 'Intl.NumberFormat');

function toEpochMs(d) {
  const ms = d === undefined ? Date.now() : (d instanceof Date ? d.getTime() : Number(d));
  if (!Number.isFinite(ms)) throw new RangeError('Invalid time value');
  return ms;
}

function DateTimeFormat(locales = undefined, options = undefined) {
  if (!(this instanceof DateTimeFormat)) return new DateTimeFormat(locales, options);
  const locs = toLocaleList(locales);
  const o = toOpts(options);
  checkMatcher(o);
  const clean = {};
  const cal = strOpt(o, 'calendar');
  if (cal !== undefined) clean.calendar = checkValidTagType(cal, 'calendar');
  const nu = strOpt(o, 'numberingSystem');
  if (nu !== undefined) clean.numberingSystem = checkValidTagType(nu, 'numberingSystem');
  const h12v = o.hour12;
  if (h12v !== undefined) clean.hour12 = Boolean(h12v);
  const hc = strOpt(o, 'hourCycle');
  if (hc !== undefined) clean.hourCycle = hc;
  const tz = strOpt(o, 'timeZone');
  if (tz !== undefined) clean.timeZone = tz;
  for (const k of ['weekday', 'era', 'year', 'month', 'day', 'dayPeriod', 'hour', 'minute', 'second', 'timeZoneName', 'dateStyle', 'timeStyle']) {
    const v = strOpt(o, k);
    if (v !== undefined) clean[k] = v;
  }
  const fsd = intOpt(o, 'fractionalSecondDigits');
  if (fsd !== undefined) clean.fractionalSecondDigits = fsd;
  const resolved = op(8, locs, clean);
  def(this, { _o: resolved });
}
defineRO(DateTimeFormat, 'prototype', DateTimeFormat.prototype);
defineFn(DateTimeFormat, 'supportedLocalesOf', supportedLocalesOf);
Object.defineProperties(DateTimeFormat.prototype, {
  constructor: { value: DateTimeFormat, writable: true, enumerable: false, configurable: true },
  format: {
    get() {
      if (!(this instanceof DateTimeFormat)) throw new TypeError('Incompatible receiver');
      return this._bf || (this._bf = d => op(9, this._o, toEpochMs(d), 0));
    },
    enumerable: false, configurable: true
  },
  formatToParts: { value: function formatToParts(d = undefined) { if (!(this instanceof DateTimeFormat)) throw new TypeError('Incompatible receiver'); return op(9, this._o, toEpochMs(d), 1); }, writable: true, enumerable: false, configurable: true },
  formatRange: { value: function formatRange(start, end) { if (!(this instanceof DateTimeFormat)) throw new TypeError('Incompatible receiver'); if (start === undefined || end === undefined) throw new TypeError('start and end are required'); return op(10, this._o, toEpochMs(start), toEpochMs(end), 0); }, writable: true, enumerable: false, configurable: true },
  formatRangeToParts: { value: function formatRangeToParts(start, end) { if (!(this instanceof DateTimeFormat)) throw new TypeError('Incompatible receiver'); if (start === undefined || end === undefined) throw new TypeError('start and end are required'); return op(10, this._o, toEpochMs(start), toEpochMs(end), 1); }, writable: true, enumerable: false, configurable: true },
  resolvedOptions: { value: function resolvedOptions() { if (!(this instanceof DateTimeFormat)) throw new TypeError('Incompatible receiver'); return { ...this._o }; }, writable: true, enumerable: false, configurable: true },
});
defineTag(DateTimeFormat.prototype, 'Intl.DateTimeFormat');

class PluralRules {
  constructor(locales = undefined, options = undefined) {
    const locs = toLocaleList(locales);
    const o = toOpts(options);
    checkMatcher(o);
    const clean = {};
    const t = strOpt(o, 'type'); if (t !== undefined) clean.type = t;
    for (const k of ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits', 'minimumSignificantDigits', 'maximumSignificantDigits']) {
      const iv = intOpt(o, k);
      if (iv !== undefined) clean[k] = iv;
    }
    def(this, { _o: op(11, locs, clean) });
  }
  select(n) {
    if (!(this instanceof PluralRules)) throw new TypeError('Incompatible receiver');
    return op(12, this._o, Number(n), false, 0);
  }
  selectRange(start, end) {
    if (!(this instanceof PluralRules)) throw new TypeError('Incompatible receiver');
    if (start === undefined || end === undefined) throw new TypeError('start and end are required');
    return op(12, this._o, Number(start), true, Number(end));
  }
  resolvedOptions() {
    if (!(this instanceof PluralRules)) throw new TypeError('Incompatible receiver');
    return { ...this._o, pluralCategories: this._o.pluralCategories.slice() };
  }
  static supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); }
}
defineTag(PluralRules.prototype, 'Intl.PluralRules');

function Collator(locales = undefined, options = undefined) {
  if (!(this instanceof Collator)) return new Collator(locales, options);
  const locs = toLocaleList(locales);
  const o = toOpts(options);
  const clean = {};
  const u = strOpt(o, 'usage'); if (u !== undefined) clean.usage = u;
  checkMatcher(o);
  const co = strOpt(o, 'collation'); if (co !== undefined) clean.collation = checkValidTagType(co, 'collation');
  if (o.numeric !== undefined) clean.numeric = Boolean(o.numeric);
  const cf = strOpt(o, 'caseFirst'); if (cf !== undefined) clean.caseFirst = cf;
  const sn = strOpt(o, 'sensitivity'); if (sn !== undefined) clean.sensitivity = sn;
  if (o.ignorePunctuation !== undefined) clean.ignorePunctuation = Boolean(o.ignorePunctuation);
  def(this, { _o: op(13, locs, clean) });
}
defineRO(Collator, 'prototype', Collator.prototype);
defineFn(Collator, 'supportedLocalesOf', supportedLocalesOf);
Object.defineProperties(Collator.prototype, {
  constructor: { value: Collator, writable: true, enumerable: false, configurable: true },
  compare: {
    get() {
      if (!(this instanceof Collator)) throw new TypeError('Incompatible receiver');
      return this._bc || (this._bc = (a, b) => op(14, this._o, toStr(a), toStr(b)));
    },
    enumerable: false, configurable: true
  },
  resolvedOptions: { value: function resolvedOptions() { if (!(this instanceof Collator)) throw new TypeError('Incompatible receiver'); return { ...this._o }; }, writable: true, enumerable: false, configurable: true },
});
defineTag(Collator.prototype, 'Intl.Collator');

class RelativeTimeFormat {
  constructor(locales = undefined, options = undefined) {
    const locs = toLocaleList(locales);
    const o = toOpts(options);
    checkMatcher(o);
    const clean = {};
    const nu = strOpt(o, 'numberingSystem'); if (nu !== undefined) clean.numberingSystem = checkValidTagType(nu, 'numberingSystem');
    const s = strOpt(o, 'style'); if (s !== undefined) clean.style = s;
    const n = strOpt(o, 'numeric'); if (n !== undefined) clean.numeric = n;
    def(this, { _o: op(15, locs, clean) });
  }
  format(value, unit) {
    if (!(this instanceof RelativeTimeFormat)) throw new TypeError('Incompatible receiver');
    return op(16, this._o, Number(value), toStr(unit), 0);
  }
  formatToParts(value, unit) {
    if (!(this instanceof RelativeTimeFormat)) throw new TypeError('Incompatible receiver');
    return op(16, this._o, Number(value), toStr(unit), 1);
  }
  resolvedOptions() {
    if (!(this instanceof RelativeTimeFormat)) throw new TypeError('Incompatible receiver');
    return { ...this._o };
  }
  static supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); }
}
defineTag(RelativeTimeFormat.prototype, 'Intl.RelativeTimeFormat');

class ListFormat {
  constructor(locales = undefined, options = undefined) {
    const locs = toLocaleList(locales);
    const o = toOpts(options);
    checkMatcher(o);
    const clean = {};
    const t = strOpt(o, 'type'); if (t !== undefined) clean.type = t;
    const s = strOpt(o, 'style'); if (s !== undefined) clean.style = s;
    def(this, { _o: op(17, locs, clean) });
  }
  format(list = undefined) {
    if (!(this instanceof ListFormat)) throw new TypeError('Incompatible receiver');
    const items = list === undefined ? [] : [...list].map(x => {
      if (typeof x !== 'string') throw new TypeError('Iterable yielded non-string');
      return x;
    });
    return op(18, this._o, items, 0);
  }
  formatToParts(list = undefined) {
    if (!(this instanceof ListFormat)) throw new TypeError('Incompatible receiver');
    const items = list === undefined ? [] : [...list].map(x => {
      if (typeof x !== 'string') throw new TypeError('Iterable yielded non-string');
      return x;
    });
    return op(18, this._o, items, 1);
  }
  resolvedOptions() {
    if (!(this instanceof ListFormat)) throw new TypeError('Incompatible receiver');
    return { ...this._o };
  }
  static supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); }
}
defineTag(ListFormat.prototype, 'Intl.ListFormat');

class DisplayNames {
  constructor(locales, options) {
    if (options === undefined) throw new TypeError('DisplayNames requires options object with type');
    const locs = toLocaleList(locales);
    const o = toOpts(options);
    checkMatcher(o);
    const s = strOpt(o, 'style');
    const t = strOpt(o, 'type');
    if (t === undefined) throw new TypeError('DisplayNames requires type option');
    const fb = strOpt(o, 'fallback');
    const ld = strOpt(o, 'languageDisplay');
    const clean = { type: t };
    if (s !== undefined) clean.style = s;
    if (fb !== undefined) clean.fallback = fb;
    if (ld !== undefined) clean.languageDisplay = ld;
    def(this, { _o: op(19, locs, clean) });
  }
  of(code) {
    if (!(this instanceof DisplayNames)) throw new TypeError('Incompatible receiver');
    return op(20, this._o, toStr(code));
  }
  resolvedOptions() {
    if (!(this instanceof DisplayNames)) throw new TypeError('Incompatible receiver');
    return { ...this._o };
  }
  static supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); }
}
defineTag(DisplayNames.prototype, 'Intl.DisplayNames');

class Segmenter {
  constructor(locales = undefined, options = undefined) {
    const locs = toLocaleList(locales);
    const o = toOpts(options);
    checkMatcher(o);
    const clean = {};
    const g = strOpt(o, 'granularity');
    if (g !== undefined) clean.granularity = g;
    def(this, { _o: op(21, locs, clean) });
  }
  segment(input) {
    if (!(this instanceof Segmenter)) throw new TypeError('Incompatible receiver');
    const s = toStr(input);
    const gran = this._o.granularity;
    let cached = null;
    const ensure = () => cached || (cached = op(22, gran, s));
    return {
      containing(index = undefined) {
        const idx = Math.trunc(Number(index) || 0);
        if (idx < 0 || idx >= s.length) return undefined;
        const arr = ensure();
        let lo = 0, hi = arr.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const item = arr[mid];
          const start = item.index;
          const end = start + item.segment.length;
          if (idx < start) hi = mid - 1;
          else if (idx >= end) lo = mid + 1;
          else return gran === 'word'
            ? { segment: item.segment, index: start, input: s, isWordLike: item.isWordLike }
            : { segment: item.segment, index: start, input: s };
        }
        return undefined;
      },
      *[Symbol.iterator]() {
        const arr = ensure();
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          yield gran === 'word'
            ? { segment: item.segment, index: item.index, input: s, isWordLike: item.isWordLike }
            : { segment: item.segment, index: item.index, input: s };
        }
      }
    };
  }
  resolvedOptions() {
    if (!(this instanceof Segmenter)) throw new TypeError('Incompatible receiver');
    return { ...this._o };
  }
  static supportedLocalesOf(locales, options = undefined) { return supportedLocalesOf(locales, options); }
}
defineTag(Segmenter.prototype, 'Intl.Segmenter');

const intl = {};
for (const [k, v] of [
  ['getCanonicalLocales', getCanonicalLocales],
  ['supportedValuesOf', supportedValuesOf],
  ['Locale', Locale],
  ['NumberFormat', NumberFormat],
  ['DateTimeFormat', DateTimeFormat],
  ['Collator', Collator],
  ['PluralRules', PluralRules],
  ['RelativeTimeFormat', RelativeTimeFormat],
  ['ListFormat', ListFormat],
  ['DisplayNames', DisplayNames],
  ['Segmenter', Segmenter],
]) {
  defineFn(intl, k, v);
}
defineTag(intl, 'Intl');
return intl;
})
