// Lazy Intl runtime, compiled once per page only when `Intl` is accessed.
(function ($, getLang, def) {
'use strict';
const canonTag = t => {
  t = String(t).trim();
  if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(t)) throw new RangeError(`Invalid language tag: ${t}`);
  const p = t.split('-'); p[0] = p[0].toLowerCase();
  for (let i = 1; i < p.length; i++) {
    if (p[i].length === 1) { p[i] = p[i].toLowerCase(); break; }
    p[i] = p[i].length === 4 ? p[i][0].toUpperCase() + p[i].slice(1).toLowerCase() : p[i].length === 2 ? p[i].toUpperCase() : p[i].toLowerCase();
  }
  return p.join('-');
};
const getCanonicalLocales = l => {
  if (l === undefined) return [];
  const list = typeof l === 'string' ? [l] : [...l], out = [];
  for (const x of list) { const c = canonTag(x); if (!out.includes(c)) out.push(c); }
  return out;
};
const pickLocale = l => { const c = getCanonicalLocales(l); return c[0] || getLang()[0] || 'en-US'; };
const CUR_SYM = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: 'CN¥', CAD: 'CA$', AUD: 'A$', INR: '₹', KRW: '₩', CHF: 'CHF', BRL: 'R$', MXN: 'MX$', RUB: '₽', SEK: 'kr', NOK: 'kr', DKK: 'kr', PLN: 'zł', TRY: '₺', ZAR: 'R' };
const ZERO_DEC = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'TWD']);
const DOT_GRP = new Set(['de', 'es', 'it', 'nl', 'pt', 'tr', 'vi', 'id', 'da', 'nb', 'no', 'el']);
const SPC_GRP = new Set(['fr', 'ru', 'pl', 'sv', 'fi', 'cs', 'uk', 'sk']);
const TZ_OFF = { UTC: 0, 'Etc/UTC': 0, GMT: 0, 'Etc/GMT': 0, 'Europe/London': 0, 'Europe/Dublin': 0, 'Europe/Lisbon': 0, 'Europe/Paris': 60, 'Europe/Berlin': 60, 'Europe/Madrid': 60, 'Europe/Rome': 60, 'Europe/Amsterdam': 60, 'Europe/Zurich': 60, 'Europe/Stockholm': 60, 'Europe/Warsaw': 60, 'Europe/Athens': 120, 'Europe/Helsinki': 120, 'Europe/Moscow': 180, 'Asia/Dubai': 240, 'Asia/Kolkata': 330, 'Asia/Bangkok': 420, 'Asia/Singapore': 480, 'Asia/Shanghai': 480, 'Asia/Hong_Kong': 480, 'Asia/Taipei': 480, 'Asia/Seoul': 540, 'Asia/Tokyo': 540, 'Australia/Sydney': 600, 'Pacific/Auckland': 720, 'America/Sao_Paulo': -180, 'America/New_York': -300, 'America/Toronto': -300, 'America/Chicago': -360, 'America/Denver': -420, 'America/Los_Angeles': -480, 'America/Vancouver': -480, 'America/Anchorage': -540, 'Pacific/Honolulu': -600 };
const tzOffsetMin = tz => {
  if (tz in TZ_OFF) return TZ_OFF[tz];
  const m = /^(?:UTC|GMT)?([+-])(\d{2}):?(\d{2})$/i.exec(tz);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
};
const MONTHS_L = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WDAYS_L = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WDAYS_S = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad2 = n => (n < 10 ? '0' : '') + n;

function NumberFormat(locales, o = {}) {
  if (!(this instanceof NumberFormat)) return new NumberFormat(locales, o);
  o = o || {};
  const locale = pickLocale(locales), lang0 = locale.split('-')[0];
  const style = o.style || 'decimal';
  if (!['decimal', 'currency', 'percent', 'unit'].includes(style)) throw new RangeError(`Value ${style} out of range for NumberFormat options property style`);
  let currency, currencyDisplay;
  if (style === 'currency') {
    if (!o.currency) throw new TypeError('Currency code is required with currency style.');
    currency = String(o.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`Invalid currency code : ${o.currency}`);
    currencyDisplay = o.currencyDisplay || 'symbol';
  }
  const unit = style === 'unit' ? String(o.unit || '') : undefined;
  if (style === 'unit' && !unit) throw new TypeError('Unit is required with unit style.');
  const notation = o.notation || 'standard', compactDisplay = o.compactDisplay || 'short', signDisplay = o.signDisplay || 'auto';
  const useGrouping = o.useGrouping === false ? false : (o.useGrouping || 'auto');
  const minInt = Math.max(1, Math.min(21, o.minimumIntegerDigits ?? 1));
  const curDigits = style === 'currency' ? (ZERO_DEC.has(currency) ? 0 : 2) : 0;
  const minFrac = o.minimumFractionDigits ?? curDigits;
  const maxFrac = o.maximumFractionDigits ?? (style === 'currency' ? Math.max(minFrac, curDigits) : style === 'percent' ? Math.max(minFrac, 0) : notation === 'compact' ? Math.max(minFrac, 1) : Math.max(minFrac, 3));
  if (o.minimumFractionDigits !== undefined && o.maximumFractionDigits !== undefined && minFrac > maxFrac) throw new RangeError('minimumFractionDigits value is out of range.');
  const minSig = o.minimumSignificantDigits, maxSig = o.maximumSignificantDigits;
  const grp = DOT_GRP.has(lang0) ? '.' : SPC_GRP.has(lang0) ? '\u202F' : ',', dec = DOT_GRP.has(lang0) || SPC_GRP.has(lang0) ? ',' : '.';
  def(this, { _o: { locale, numberingSystem: 'latn', style, ...(currency ? { currency, currencyDisplay } : {}), ...(unit ? { unit, unitDisplay: o.unitDisplay || 'short' } : {}), minimumIntegerDigits: minInt, minimumFractionDigits: minFrac, maximumFractionDigits: maxFrac, ...(minSig ? { minimumSignificantDigits: minSig } : {}), ...(maxSig ? { maximumSignificantDigits: maxSig } : {}), useGrouping, notation, ...(notation === 'compact' ? { compactDisplay } : {}), signDisplay }, _g: grp, _d: dec });
}
NumberFormat.prototype = {
  constructor: NumberFormat,
  formatToParts(v) {
    const o = this._o; let n = Number(v); const parts = [];
    if (isNaN(n)) return [{ type: 'nan', value: 'NaN' }];
    const neg = n < 0 || Object.is(n, -0); n = Math.abs(n);
    const showPlus = o.signDisplay === 'always' || (o.signDisplay === 'exceptZero' && n !== 0);
    const showMinus = neg && o.signDisplay !== 'never' && !(o.signDisplay === 'exceptZero' && n === 0);
    if (showMinus) parts.push({ type: 'minusSign', value: '-' });
    else if (showPlus) parts.push({ type: 'plusSign', value: '+' });
    if (o.style === 'currency') {
      const sym = o.currencyDisplay === 'code' || o.currencyDisplay === 'name' ? o.currency + '\u00A0' : (CUR_SYM[o.currency] || o.currency + '\u00A0');
      parts.push({ type: 'currency', value: sym });
    }
    if (!Number.isFinite(n)) { parts.push({ type: 'infinity', value: '∞' }); return parts; }
    if (o.style === 'percent') n *= 100;
    let suffix = '';
    if (o.notation === 'compact') {
      const tiers = [[1e12, 'T', ' trillion'], [1e9, 'B', ' billion'], [1e6, 'M', ' million'], [1e3, 'K', ' thousand']];
      for (const [lim, sh, lg] of tiers) if (n >= lim) { n /= lim; suffix = o.compactDisplay === 'long' ? lg : sh; break; }
    }
    let raw;
    if (o.notation === 'scientific' || o.notation === 'engineering') {
      raw = n.toExponential(o.maximumFractionDigits);
      const [mant, exp] = raw.split('e');
      parts.push({ type: 'integer', value: mant }); parts.push({ type: 'exponentSeparator', value: 'E' }); parts.push({ type: 'exponentInteger', value: exp.replace(/^\+/, '') });
    } else {
      if (o.minimumSignificantDigits || o.maximumSignificantDigits) {
        raw = n === 0 ? '0' : n.toPrecision(o.maximumSignificantDigits || o.minimumSignificantDigits);
        if (raw.includes('e')) raw = n.toFixed(o.maximumFractionDigits);
      } else {
        raw = n.toFixed(o.maximumFractionDigits);
        if (o.maximumFractionDigits > o.minimumFractionDigits && raw.includes('.')) {
          let [iw, fw] = raw.split('.');
          while (fw.length > o.minimumFractionDigits && fw.endsWith('0')) fw = fw.slice(0, -1);
          raw = fw ? iw + '.' + fw : iw;
        }
      }
      if (raw.includes('e')) {
        parts.push({ type: 'integer', value: raw });
      } else {
        let [iw, fw = ''] = raw.split('.');
        while (iw.length < o.minimumIntegerDigits) iw = '0' + iw;
        if (o.useGrouping && iw.length > (o.useGrouping === 'min2' ? 4 : 3)) {
          const rem = iw.length % 3 || 3;
          parts.push({ type: 'integer', value: iw.slice(0, rem) });
          for (let i = rem; i < iw.length; i += 3) { parts.push({ type: 'group', value: this._g }); parts.push({ type: 'integer', value: iw.slice(i, i + 3) }); }
        } else parts.push({ type: 'integer', value: iw });
        if (fw) { parts.push({ type: 'decimal', value: this._d }); parts.push({ type: 'fraction', value: fw }); }
      }
    }
    if (suffix) parts.push({ type: 'compact', value: suffix });
    if (o.style === 'percent') parts.push({ type: 'percentSign', value: '%' });
    if (o.style === 'unit') { parts.push({ type: 'literal', value: ' ' }); parts.push({ type: 'unit', value: o.unit }); }
    return parts;
  },
  get format() { return this._bf || (this._bf = v => this.formatToParts(v).map(p => p.value).join('')); },
  resolvedOptions() { return { ...this._o }; },
  [Symbol.toStringTag]: 'Intl.NumberFormat'
};
NumberFormat.supportedLocalesOf = getCanonicalLocales;

function DateTimeFormat(locales, o = {}) {
  if (!(this instanceof DateTimeFormat)) return new DateTimeFormat(locales, o);
  o = o || {};
  const locale = pickLocale(locales), timeZone = o.timeZone !== undefined ? String(o.timeZone) : ($.timezone() || 'UTC');
  if (!timeZone || !/^[A-Za-z0-9_\/+-:]+$/.test(timeZone)) throw new RangeError(`Invalid time zone specified: ${timeZone}`);
  const resolved = { locale, calendar: 'gregory', numberingSystem: 'latn', timeZone };
  const fields = ['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZoneName', 'dateStyle', 'timeStyle', 'hourCycle'];
  let any = false;
  for (const k of fields) if (o[k] !== undefined) { resolved[k] = o[k]; any = true; }
  if (o.hour12 !== undefined) resolved.hour12 = !!o.hour12;
  if (!any) { resolved.year = 'numeric'; resolved.month = 'numeric'; resolved.day = 'numeric'; }
  if (resolved.dateStyle) {
    if (resolved.dateStyle === 'full') { resolved.weekday = 'long'; resolved.year = 'numeric'; resolved.month = 'long'; resolved.day = 'numeric'; }
    else if (resolved.dateStyle === 'long') { resolved.year = 'numeric'; resolved.month = 'long'; resolved.day = 'numeric'; }
    else if (resolved.dateStyle === 'medium') { resolved.year = 'numeric'; resolved.month = 'short'; resolved.day = 'numeric'; }
    else { resolved.year = '2-digit'; resolved.month = 'numeric'; resolved.day = 'numeric'; }
  }
  if (resolved.timeStyle) {
    resolved.hour = 'numeric'; resolved.minute = '2-digit';
    if (resolved.timeStyle !== 'short') resolved.second = '2-digit';
    if (resolved.timeStyle === 'full' || resolved.timeStyle === 'long') resolved.timeZoneName = 'short';
  }
  if (resolved.hour && resolved.hour12 === undefined) resolved.hour12 = resolved.hourCycle ? (resolved.hourCycle === 'h11' || resolved.hourCycle === 'h12') : locale.startsWith('en');
  def(this, { _o: resolved, _off: tzOffsetMin(timeZone) });
}
DateTimeFormat.prototype = {
  constructor: DateTimeFormat,
  formatToParts(d) {
    const ms = d === undefined ? Date.now() : (d instanceof Date ? d.getTime() : Number(d));
    if (!Number.isFinite(ms)) throw new RangeError('Invalid time value');
    const dt = new Date(ms + this._off * 60000), o = this._o, parts = [];
    const Y = dt.getUTCFullYear(), M = dt.getUTCMonth(), D = dt.getUTCDate(), Wd = dt.getUTCDay(), H = dt.getUTCHours(), Mi = dt.getUTCMinutes(), S = dt.getUTCSeconds(), Ms = dt.getUTCMilliseconds();
    const push = (t, v) => parts.push({ type: t, value: String(v) });
    const hasDate = o.weekday || o.year || o.month || o.day;
    if (o.weekday) { push('weekday', o.weekday === 'long' ? WDAYS_L[Wd] : o.weekday === 'narrow' ? WDAYS_S[Wd][0] : WDAYS_S[Wd]); if (o.month || o.day || o.year) push('literal', ', '); }
    if (o.month === 'long' || o.month === 'short' || o.month === 'narrow') {
      push('month', o.month === 'long' ? MONTHS_L[M] : o.month === 'narrow' ? MONTHS_S[M][0] : MONTHS_S[M]);
      if (o.day) { push('literal', ' '); push('day', o.day === '2-digit' ? pad2(D) : D); }
      if (o.year) { push('literal', o.day ? ', ' : ' '); push('year', o.year === '2-digit' ? pad2(Y % 100) : Y); }
    } else if (o.month || o.day || o.year) {
      const dp = [];
      if (o.month) dp.push(['month', o.month === '2-digit' ? pad2(M + 1) : M + 1]);
      if (o.day) dp.push(['day', o.day === '2-digit' ? pad2(D) : D]);
      if (o.year) dp.push(['year', o.year === '2-digit' ? pad2(Y % 100) : Y]);
      dp.forEach(([t, v], idx) => { if (idx) push('literal', '/'); push(t, v); });
    }
    if (o.hour || o.minute || o.second) {
      if (hasDate) push('literal', ', ');
      const h12 = !!o.hour12, hr = h12 ? (H % 12 || 12) : H;
      if (o.hour) push('hour', o.hour === '2-digit' ? pad2(hr) : hr);
      if (o.minute) { if (o.hour) push('literal', ':'); push('minute', o.minute === '2-digit' || o.hour ? pad2(Mi) : Mi); }
      if (o.second) { if (o.minute || o.hour) push('literal', ':'); push('second', o.second === '2-digit' || o.minute ? pad2(S) : S); }
      if (o.fractionalSecondDigits) { push('literal', '.'); push('fractionalSecond', String(Ms).padStart(3, '0').slice(0, o.fractionalSecondDigits)); }
      if (h12 && o.hour) { push('literal', ' '); push('dayPeriod', H < 12 ? 'AM' : 'PM'); }
    }
    if (o.timeZoneName) {
      if (parts.length) push('literal', ' ');
      let tzn = o.timeZone;
      if (o.timeZoneName === 'longOffset' || o.timeZoneName === 'shortOffset') {
        const off = this._off;
        if (off === 0) tzn = o.timeZoneName === 'longOffset' ? 'GMT+00:00' : 'GMT';
        else {
          const sign = off < 0 ? '-' : '+', a = Math.abs(off), hh = Math.floor(a / 60), mm = a % 60;
          tzn = o.timeZoneName === 'longOffset' ? `GMT${sign}${pad2(hh)}:${pad2(mm)}` : (mm ? `GMT${sign}${hh}:${pad2(mm)}` : `GMT${sign}${hh}`);
        }
      }
      push('timeZoneName', tzn);
    }
    return parts;
  },
  get format() { return this._bf || (this._bf = d => this.formatToParts(d).map(p => p.value).join('')); },
  formatRange(a, b) { const x = this.format(a), y = this.format(b); return x === y ? x : `${x} – ${y}`; },
  resolvedOptions() { return { ...this._o }; },
  [Symbol.toStringTag]: 'Intl.DateTimeFormat'
};
DateTimeFormat.supportedLocalesOf = getCanonicalLocales;

function Collator(locales, o = {}) {
  if (!(this instanceof Collator)) return new Collator(locales, o);
  o = o || {};
  const locale = pickLocale(locales);
  def(this, { _o: { locale, usage: o.usage || 'sort', sensitivity: o.sensitivity || 'variant', ignorePunctuation: !!o.ignorePunctuation, collation: 'default', numeric: !!o.numeric, caseFirst: o.caseFirst || 'false' } });
}
Collator.prototype = {
  constructor: Collator,
  get compare() {
    if (this._bc) return this._bc;
    const o = this._o;
    const norm = s => { s = String(s); if (o.ignorePunctuation) s = s.replace(/[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]+/g, ''); return s; };
    const ci = o.sensitivity === 'base' || o.sensitivity === 'accent';
    const cmpStr = (a, b) => {
      const x = ci ? a.toLowerCase() : a, y = ci ? b.toLowerCase() : b;
      if (x !== y) {
        if (!ci && o.caseFirst !== 'false' && a.toLowerCase() === b.toLowerCase()) {
          const up = a < b; return o.caseFirst === 'upper' ? (up ? -1 : 1) : (up ? 1 : -1);
        }
        return x < y ? -1 : 1;
      }
      return 0;
    };
    return this._bc = (a, b) => {
      a = norm(a); b = norm(b);
      if (!o.numeric) return cmpStr(a, b);
      const pa = a.split(/(\d+)/), pb = b.split(/(\d+)/), n = Math.min(pa.length, pb.length);
      for (let i = 0; i < n; i++) {
        if (pa[i] === pb[i]) continue;
        if (/^\d+$/.test(pa[i]) && /^\d+$/.test(pb[i])) { const d = Number(pa[i]) - Number(pb[i]); if (d !== 0) return d < 0 ? -1 : 1; }
        const c = cmpStr(pa[i], pb[i]); if (c !== 0) return c;
      }
      return pa.length === pb.length ? 0 : pa.length < pb.length ? -1 : 1;
    };
  },
  resolvedOptions() { return { ...this._o }; },
  [Symbol.toStringTag]: 'Intl.Collator'
};
Collator.supportedLocalesOf = getCanonicalLocales;

class PluralRules {
  constructor(l, o = {}) { def(this, { _o: { locale: pickLocale(l), type: (o && o.type) || 'cardinal', minimumIntegerDigits: 1, minimumFractionDigits: 0, maximumFractionDigits: 3, pluralCategories: (o && o.type) === 'ordinal' ? ['one', 'two', 'few', 'other'] : ['one', 'other'] } }); }
  select(n) { n = Math.abs(Number(n)); if (this._o.type === 'ordinal') { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? 'one' : m10 === 2 && m100 !== 12 ? 'two' : m10 === 3 && m100 !== 13 ? 'few' : 'other'; } return n === 1 ? 'one' : 'other'; }
  resolvedOptions() { return { ...this._o }; }
  static supportedLocalesOf(l) { return getCanonicalLocales(l); }
}
class RelativeTimeFormat {
  constructor(l, o = {}) { def(this, { _o: { locale: pickLocale(l), style: (o && o.style) || 'long', numeric: (o && o.numeric) || 'always', numberingSystem: 'latn' } }); }
  formatToParts(v, unit) {
    const n = Number(v); if (!Number.isFinite(n)) throw new RangeError('Value need to be finite number');
    const u = String(unit).replace(/s$/, '');
    if (this._o.numeric === 'auto' && Math.abs(n) <= 1) {
      const auto = { day: ['yesterday', 'today', 'tomorrow'], week: ['last week', 'this week', 'next week'], month: ['last month', 'this month', 'next month'], year: ['last year', 'this year', 'next year'] }[u];
      if (auto) return [{ type: 'literal', value: auto[n + 1] }];
    }
    const a = Math.abs(n), lbl = a === 1 ? u : u + 's';
    return n < 0 ? [{ type: 'integer', value: String(a), unit: u }, { type: 'literal', value: ` ${lbl} ago` }] : [{ type: 'literal', value: 'in ' }, { type: 'integer', value: String(a), unit: u }, { type: 'literal', value: ` ${lbl}` }];
  }
  format(v, u) { return this.formatToParts(v, u).map(p => p.value).join(''); }
  resolvedOptions() { return { ...this._o }; }
  static supportedLocalesOf(l) { return getCanonicalLocales(l); }
}
class ListFormat {
  constructor(l, o = {}) { def(this, { _o: { locale: pickLocale(l), type: (o && o.type) || 'conjunction', style: (o && o.style) || 'long' } }); }
  formatToParts(list) {
    const items = [...list].map(String), n = items.length, conj = this._o.type === 'disjunction' ? 'or' : 'and';
    if (n === 0) return []; if (n === 1) return [{ type: 'element', value: items[0] }];
    if (n === 2) return [{ type: 'element', value: items[0] }, { type: 'literal', value: ` ${conj} ` }, { type: 'element', value: items[1] }];
    const out = []; for (let i = 0; i < n; i++) { if (i) out.push({ type: 'literal', value: i === n - 1 ? `, ${conj} ` : ', ' }); out.push({ type: 'element', value: items[i] }); }
    return out;
  }
  format(l) { return this.formatToParts(l).map(p => p.value).join(''); }
  resolvedOptions() { return { ...this._o }; }
  static supportedLocalesOf(l) { return getCanonicalLocales(l); }
}
class DisplayNames {
  constructor(l, o = {}) { if (!o || !o.type) throw new TypeError('DisplayNames requires type option'); def(this, { _o: { locale: pickLocale(l), style: o.style || 'long', type: String(o.type), fallback: o.fallback || 'code' } }); }
  of(c) { return String(c); }
  resolvedOptions() { return { ...this._o }; }
  static supportedLocalesOf(l) { return getCanonicalLocales(l); }
}
class Segmenter {
  constructor(l, o = {}) { def(this, { _o: { locale: pickLocale(l), granularity: (o && o.granularity) || 'grapheme' } }); }
  segment(s) {
    s = String(s); const g = this._o.granularity;
    return { *[Symbol.iterator]() {
      if (g === 'word') { for (const m of s.matchAll(/\w+|[^\w]+/g)) yield { segment: m[0], index: m.index, input: s, isWordLike: /^\w+$/.test(m[0]) }; }
      else if (g === 'sentence') { for (const m of s.matchAll(/[^.!?]+[.!?]*\s*/g)) yield { segment: m[0], index: m.index, input: s }; }
      else { let idx = 0; for (const ch of s) { yield { segment: ch, index: idx, input: s }; idx += ch.length; } }
    } };
  }
  resolvedOptions() { return { ...this._o }; }
  static supportedLocalesOf(l) { return getCanonicalLocales(l); }
}
class Locale {
  constructor(tag, o = {}) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Intl.Locale': 1 argument required.");
    const raw = tag instanceof Locale ? tag.toString() : String(tag).trim();
    if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(raw)) throw new RangeError(`Incorrect locale information provided: ${raw}`);
    const parts = raw.split('-');
    let language = parts[0].toLowerCase(), script, region;
    let idx = 1;
    if (idx < parts.length && /^[A-Za-z]{4}$/.test(parts[idx])) {
      script = parts[idx][0].toUpperCase() + parts[idx].slice(1).toLowerCase();
      idx++;
    }
    if (idx < parts.length && (/^[A-Za-z]{2}$/.test(parts[idx]) || /^\d{3}$/.test(parts[idx]))) {
      region = parts[idx].toUpperCase();
      idx++;
    }
    let calendar, caseFirst, collation, hourCycle, numberingSystem, numeric = false;
    while (idx < parts.length) {
      if (parts[idx].toLowerCase() === 'u') {
        idx++;
        while (idx < parts.length && parts[idx].length > 1) {
          const k = parts[idx].toLowerCase();
          if (k.length === 2 && idx + 1 < parts.length && parts[idx + 1].length > 2) {
            const v = parts[idx + 1].toLowerCase();
            if (k === 'ca') calendar = v;
            else if (k === 'kf') caseFirst = v;
            else if (k === 'co') collation = v;
            else if (k === 'hc') hourCycle = v;
            else if (k === 'nu') numberingSystem = v;
            else if (k === 'kn') numeric = v !== 'false';
            idx += 2;
          } else {
            if (k === 'kn') numeric = true;
            idx++;
          }
        }
        break;
      }
      idx++;
    }
    o = o && typeof o === 'object' ? o : {};
    if (o.language !== undefined) {
      const l = String(o.language).toLowerCase();
      if (!/^[a-z]{2,8}$/.test(l)) throw new RangeError(`Invalid language: ${o.language}`);
      language = l;
    }
    if (o.script !== undefined) {
      const s = String(o.script);
      if (!/^[A-Za-z]{4}$/.test(s)) throw new RangeError(`Invalid script: ${o.script}`);
      script = s[0].toUpperCase() + s.slice(1).toLowerCase();
    }
    if (o.region !== undefined) {
      const r = String(o.region);
      if (!/^([A-Za-z]{2}|\d{3})$/.test(r)) throw new RangeError(`Invalid region: ${o.region}`);
      region = r.toUpperCase();
    }
    if (o.calendar !== undefined) calendar = String(o.calendar).toLowerCase();
    if (o.collation !== undefined) collation = String(o.collation).toLowerCase();
    if (o.hourCycle !== undefined) {
      const hc = String(o.hourCycle);
      if (!['h11', 'h12', 'h23', 'h24'].includes(hc)) throw new RangeError(`Invalid hourCycle: ${hc}`);
      hourCycle = hc;
    }
    if (o.caseFirst !== undefined) {
      const cf = String(o.caseFirst);
      if (!['upper', 'lower', 'false'].includes(cf)) throw new RangeError(`Invalid caseFirst: ${cf}`);
      caseFirst = cf;
    }
    if (o.numberingSystem !== undefined) numberingSystem = String(o.numberingSystem).toLowerCase();
    if (o.numeric !== undefined) numeric = !!o.numeric;
    const baseParts = [language];
    if (script) baseParts.push(script);
    if (region) baseParts.push(region);
    const baseName = baseParts.join('-');
    const uParts = [];
    if (calendar) uParts.push('ca', calendar);
    if (collation) uParts.push('co', collation);
    if (hourCycle) uParts.push('hc', hourCycle);
    if (caseFirst) uParts.push('kf', caseFirst);
    if (numeric) uParts.push('kn');
    if (numberingSystem) uParts.push('nu', numberingSystem);
    const full = uParts.length ? `${baseName}-u-${uParts.join('-')}` : baseName;
    def(this, { _s: full, _b: baseName, _l: language, _sc: script, _r: region, _ca: calendar, _cf: caseFirst, _co: collation, _hc: hourCycle, _nu: numberingSystem, _kn: numeric });
  }
  get baseName() { return this._b; }
  get language() { return this._l; }
  get script() { return this._sc; }
  get region() { return this._r; }
  get calendar() { return this._ca; }
  get caseFirst() { return this._cf; }
  get collation() { return this._co; }
  get hourCycle() { return this._hc; }
  get numberingSystem() { return this._nu; }
  get numeric() { return this._kn; }
  maximize() {
    const lk = { en: ['Latn', 'US'], zh: ['Hans', 'CN'], ja: ['Jpan', 'JP'], ko: ['Kore', 'KR'], fr: ['Latn', 'FR'], de: ['Latn', 'DE'], es: ['Latn', 'ES'], pt: ['Latn', 'BR'], it: ['Latn', 'IT'], ru: ['Cyrl', 'RU'], ar: ['Arab', 'EG'], hi: ['Deva', 'IN'] }[this._l] || ['Latn', 'US'];
    return new Locale(this._s, { script: this._sc || lk[0], region: this._r || lk[1] });
  }
  minimize() { return new Locale(this._l); }
  toString() { return this._s; }
  get [Symbol.toStringTag]() { return 'Intl.Locale'; }
}
const SUPPORTED_VALUES = {
  calendar: ['gregory', 'iso8601'],
  collation: ['default', 'eor', 'search'],
  currency: ['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'DKK', 'EUR', 'GBP', 'HKD', 'INR', 'JPY', 'KRW', 'MXN', 'NOK', 'NZD', 'PLN', 'SEK', 'SGD', 'USD', 'ZAR'],
  numberingSystem: ['latn'],
  timeZone: ['Africa/Cairo', 'Africa/Johannesburg', 'Africa/Lagos', 'Africa/Nairobi', 'America/Anchorage', 'America/Argentina/Buenos_Aires', 'America/Bogota', 'America/Chicago', 'America/Denver', 'America/Halifax', 'America/Lima', 'America/Los_Angeles', 'America/Mexico_City', 'America/New_York', 'America/Phoenix', 'America/Santiago', 'America/Sao_Paulo', 'America/St_Johns', 'America/Toronto', 'America/Vancouver', 'Asia/Bangkok', 'Asia/Dhaka', 'Asia/Dubai', 'Asia/Hong_Kong', 'Asia/Jakarta', 'Asia/Jerusalem', 'Asia/Karachi', 'Asia/Kathmandu', 'Asia/Kolkata', 'Asia/Kuala_Lumpur', 'Asia/Manila', 'Asia/Riyadh', 'Asia/Seoul', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Taipei', 'Asia/Tehran', 'Asia/Tokyo', 'Atlantic/Azores', 'Atlantic/Reykjavik', 'Australia/Adelaide', 'Australia/Brisbane', 'Australia/Darwin', 'Australia/Melbourne', 'Australia/Perth', 'Australia/Sydney', 'Europe/Amsterdam', 'Europe/Athens', 'Europe/Berlin', 'Europe/Brussels', 'Europe/Bucharest', 'Europe/Dublin', 'Europe/Helsinki', 'Europe/Istanbul', 'Europe/Lisbon', 'Europe/London', 'Europe/Madrid', 'Europe/Moscow', 'Europe/Oslo', 'Europe/Paris', 'Europe/Prague', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Vienna', 'Europe/Warsaw', 'Europe/Zurich', 'Pacific/Auckland', 'Pacific/Fiji', 'Pacific/Guam', 'Pacific/Honolulu', 'UTC'],
  unit: ['acre', 'bit', 'byte', 'celsius', 'centimeter', 'day', 'degree', 'fahrenheit', 'fluid-ounce', 'foot', 'gallon', 'gigabit', 'gigabyte', 'gram', 'hectare', 'hour', 'inch', 'kilobit', 'kilobyte', 'kilogram', 'kilometer', 'liter', 'megabit', 'megabyte', 'meter', 'microsecond', 'mile', 'mile-scandinavian', 'milliliter', 'millimeter', 'millisecond', 'minute', 'month', 'nanosecond', 'ounce', 'percent', 'petabyte', 'pound', 'second', 'stone', 'terabit', 'terabyte', 'week', 'yard', 'year']
};
const supportedValuesOf = key => {
  const k = String(key);
  if (!Object.prototype.hasOwnProperty.call(SUPPORTED_VALUES, k)) throw new RangeError(`Invalid key : ${k}`);
  return SUPPORTED_VALUES[k].slice();
};
const intl = { getCanonicalLocales, supportedValuesOf, Locale, NumberFormat, DateTimeFormat, Collator, PluralRules, RelativeTimeFormat, ListFormat, DisplayNames, Segmenter };
Object.defineProperty(intl, Symbol.toStringTag, { value: 'Intl', configurable: true });
return intl;
})
