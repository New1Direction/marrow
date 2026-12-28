/// Date. Local time is the profile's fixed UTC offset, set by the embedder.
namespace marrow.js

const DAY_MS: f64 = 86400000.0

priv fn days_civil(year: i64, month: i64, day: i64) -> i64 {
    let y: i64 = if month <= 2 { year - 1 } else { year }
    let era: i64 = (if y >= 0 { y } else { y - 399 }) / 400
    let yoe: i64 = y - era * 400
    let doy: i64 = (153 * ((month + 9) % 12) + 2) / 5 + day - 1
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

/// `[year, month 0-11, day, hours, minutes, seconds, ms, weekday]` of a finite time value.
priv fn date_parts(t: f64) -> Vec<i64> {
    let day: f64 = (t / DAY_MS).floor()
    let ms: i64 = (t - day * DAY_MS).to_i64()
    let z: i64 = day.to_i64() + 719468
    let era: i64 = (if z >= 0 { z } else { z - 146096 }) / 146097
    let doe: i64 = z - era * 146097
    let yoe: i64 = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
    let doy: i64 = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp: i64 = (5 * doy + 2) / 153
    let m: i64 = if mp < 10 { mp + 3 } else { mp - 9 }
    let y: i64 = yoe + era * 400 + (if m <= 2 { 1 } else { 0 })
    let week: i64 = (day.to_i64() % 7 + 11) % 7
    [y, m - 1, doy - (153 * mp + 2) / 5 + 1, ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, ms % 1000, week]
}

/// MakeDate over possibly out-of-range or non-finite parts.
priv fn make_time(p: Vec<f64>) -> f64 {
    for x in p { if !x.is_finite() { return std.f64.NAN } }
    let q: Vec<f64> = p.map { x => x.trunc() }
    let y: f64 = q[0] + (q[1] / 12.0).floor()
    if y.abs() > 400000.0 { return std.f64.NAN }
    let m: f64 = q[1] - (q[1] / 12.0).floor() * 12.0
    let day: f64 = days_civil(y.to_i64(), m.to_i64() + 1, 1).to_f64() + q[2] - 1.0
    day * DAY_MS + q[3] * 3600000.0 + q[4] * 60000.0 + q[5] * 1000.0 + q[6]
}

priv fn time_clip(t: f64) -> f64 { if !t.is_finite() || t.abs() > 8.64e15 { std.f64.NAN } else { t.trunc() + 0.0 } }

priv fn pad_num(n: i64, width: u64) -> str {
    let s: str = "${n.abs()}"
    while s.len() < width { s = "0$s" }
    s
}

const DAY_NAMES: [str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTH_NAMES: [str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

pub fn iso_string(t: f64) -> str {
    let p: Vec<i64> = date_parts(t)
    let year: str = if p[0] >= 0 && p[0] <= 9999 { pad_num(p[0], 4) } else { "${if p[0] < 0 { "-" } else { "+" }}${pad_num(p[0], 6)}" }
    "$year-${pad_num(p[1] + 1, 2)}-${pad_num(p[2], 2)}T${pad_num(p[3], 2)}:${pad_num(p[4], 2)}:${pad_num(p[5], 2)}.${pad_num(p[6], 3)}Z"
}

/// ISO 8601 as ECMAScript profiles it, else the looser `Tue Mar 01 2022 10:00:00 GMT+0100` forms.
priv fn parse_date(raw: str, offset_min: f64) -> f64 {
    let s: Vec<u8> = std.bytes.of_str(raw.trim())
    let at: u64 = 0
    let year: f64 = 0.0
    let sign: f64 = 1.0
    let digits: u64 = 4
    if s.len() > 0 && (s[0] == '+' || s[0] == '-') {
        if s[0] == '-' { sign = -1.0 }
        at = 1
        digits = 6
    }
    let ok: bool = true
    let year_part: Option<f64> = fixed_num(s, mut at, digits)
    if year_part is .Some(y) { year = y * sign } else { ok = false }
    if ok && (at == s.len() || s[at] == '-' || s[at] == 'T') {
        let p: Vec<f64> = [year, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0]
        if at < s.len() && s[at] == '-' {
            at += 1
            let .Some(m) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
            if m < 1.0 || m > 12.0 { return std.f64.NAN }
            p[1] = m - 1.0
            if at < s.len() && s[at] == '-' {
                at += 1
                let .Some(d) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
                if d < 1.0 || d > 31.0 { return std.f64.NAN }
                p[2] = d
            }
        }
        if at == s.len() { return time_clip(make_time(p)) }
        if s[at] != 'T' && s[at] != ' ' { return std.f64.NAN }
        at += 1
        let .Some(h) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
        if at >= s.len() || s[at] != ':' { return std.f64.NAN }
        at += 1
        let .Some(mi) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
        p[3] = h
        p[4] = mi
        if at < s.len() && s[at] == ':' {
            at += 1
            let .Some(sec) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
            p[5] = sec
            if at < s.len() && s[at] == '.' {
                at += 1
                let scale: f64 = 100.0
                while at < s.len() && s[at] >= '0' && s[at] <= '9' {
                    p[6] = p[6] + (s[at] - '0').to_f64() * scale
                    scale = scale / 10.0
                    at += 1
                }
                p[6] = p[6].floor()
            }
        }
        if h > 24.0 || mi > 59.0 || p[5] > 59.0 || (h == 24.0 && (mi > 0.0 || p[5] > 0.0 || p[6] > 0.0)) { return std.f64.NAN }
        let shift: f64 = offset_min
        if at < s.len() {
            if s[at] == 'Z' {
                shift = 0.0
                at += 1
            } else {
                let west: bool = s[at] == '-'
                if !west && s[at] != '+' { return std.f64.NAN }
                at += 1
                let .Some(oh) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
                if at < s.len() && s[at] == ':' { at += 1 }
                let .Some(om) = fixed_num(s, mut at, 2) else { return std.f64.NAN }
                shift = (oh * 60.0 + om) * (if west { -1.0 } else { 1.0 })
            }
        }
        if at != s.len() { return std.f64.NAN }
        return time_clip(make_time(p) - shift * 60000.0)
    }
    loose_date(raw, offset_min)
}

priv fn fixed_num(s: Vec<u8>, mut at: u64, n: u64) -> Option<f64> {
    if at + n > s.len() { return .None }
    let v: f64 = 0.0
    for i in at..at + n {
        if s[i] < '0' || s[i] > '9' { return .None }
        v = v * 10.0 + (s[i] - '0').to_f64()
    }
    at += n
    .Some(v)
}

priv fn loose_date(raw: str, offset_min: f64) -> f64 {
    let p: Vec<f64> = [std.f64.NAN, std.f64.NAN, std.f64.NAN, 0.0, 0.0, 0.0, 0.0]
    let shift: f64 = offset_min
    let spaced: str = raw.replace(",", " ")
    for tok in spaced.split(" ") {
        let t: str = tok.trim().clone()
        if t.is_empty() || t.starts_with("(") { continue }
        let low: str = std.text.ascii_lower_str(t)
        if low == "gmt" || low == "utc" || low == "z" { shift = 0.0 } else if low.starts_with("gmt+") || low.starts_with("gmt-") || low.starts_with("utc+") || low.starts_with("utc-") {
            let digits: str = low[4..].clone()
            let d: str = digits.replace(":", "")
            let n: f64 = (std.num.parse_u64(d) ?? 0).to_f64()
            shift = ((n / 100.0).floor() * 60.0 + n % 100.0) * (if low.byte(3) == '-' { -1.0 } else { 1.0 })
        } else if low == "pm" || low == "am" {
            if low == "pm" && p[3] < 12.0 { p[3] = p[3] + 12.0 } else if low == "am" && p[3] == 12.0 { p[3] = 0.0 }
        } else if t.contains(":") {
            let i: u64 = 3
            for part in t.split(":") {
                if i > 5 { return std.f64.NAN }
                p[i] = (std.num.parse_u64(part) ?? { return std.f64.NAN }).to_f64()
                i += 1
            }
        } else if t.contains("/") {
            let q: Vec<str> = t.split("/")
            if q.len() != 3 { return std.f64.NAN }
            let n: Vec<f64> = q.map { x => (std.num.parse_u64(x) ?? 0).to_f64() }
            let order: [u64; 3] = if q[0].len() == 4 { [0, 1, 2] } else { [2, 0, 1] }
            p[0] = n[order[0]]
            p[1] = n[order[1]] - 1.0
            p[2] = n[order[2]]
        } else if low.byte(0) >= 'a' && low.byte(0) <= 'z' {
            if low.len() < 3 { return std.f64.NAN }
            for m in 0..12u64 { if std.text.ascii_lower_str(MONTH_NAMES[m]) == low[0..3] { p[1] = m.to_f64() } }
        } else {
            let n: f64 = (std.num.parse_u64(t) ?? { return std.f64.NAN }).to_f64()
            if p[2] != p[2] && t.len() <= 2 { p[2] = n } else { p[0] = if n < 50.0 { n + 2000.0 } else if n < 100.0 { n + 1900.0 } else { n } }
        }
    }
    time_clip(make_time(p) - shift * 60000.0)
}

pub fn Vm.date_val(mut vm: Vm, v: Val, what: str) -> f64 fails { Throw } {
    let _ = vm.need_cls(v, .Date, "Date.prototype.$what")?
    vm.h.objs[v.id().to_u64()].prim.f()
}

/// One field of a date; `local` applies the profile's offset.
pub fn Vm.date_part(mut vm: Vm, v: Val, i: u64, local: bool) -> Val fails { Throw } {
    let t: f64 = vm.date_val(v, "get")?
    if t != t { return Val.num(t) }
    Val.int(date_parts(if local { t + vm.tz_offset * 60000.0 } else { t })[i])
}

/// Replaces fields `first..` with the arguments.
pub fn Vm.date_set(mut vm: Vm, v: Val, args: Args, first: u64, most: u32, local: bool) -> Val needs { Host } fails { Throw } {
    let t: f64 = vm.date_val(v, "set")?
    let shift: f64 = if local { vm.tz_offset * 60000.0 } else { 0.0 }
    let base: f64 = if t != t && first == 0 { 0.0 } else { t + shift }
    let given: Vec<f64> = []
    for i in 0..std.num.max(std.num.min(args.n, most), 1) { given.push(vm.to_num(vm.arg(args, i))?) }
    let r: f64 = std.f64.NAN
    if base == base {
        let p: Vec<f64> = date_parts(base).slice(0, 7).map { x => x.to_f64() }
        for i in 0..given.len() { p[first + i] = given[i] }
        r = time_clip(make_time(p) - shift)
    }
    vm.h.objs[v.id().to_u64()].prim = Val.num(r)
    Val.num(r)
}

/// `mode`: 0 full, 1 date, 2 time, 3 UTC.
pub fn Vm.date_text(mut vm: Vm, t: f64, mode: u8) -> str {
    if t != t { return "Invalid Date" }
    let off: f64 = if mode == 3 { 0.0 } else { vm.tz_offset }
    let p: Vec<i64> = date_parts(t + off * 60000.0)
    let day: str = DAY_NAMES[p[7].to_u64()].clone()
    let mon: str = MONTH_NAMES[p[1].to_u64()].clone()
    let clock: str = "${pad_num(p[3], 2)}:${pad_num(p[4], 2)}:${pad_num(p[5], 2)}"
    if mode == 3 { return "$day, ${pad_num(p[2], 2)} $mon ${pad_num(p[0], 4)} $clock GMT" }
    let date: str = "$day $mon ${pad_num(p[2], 2)} ${pad_num(p[0], 4)}"
    let a: i64 = off.abs().to_i64()
    let zone: str = "GMT${if off < 0.0 { "-" } else { "+" }}${pad_num(a / 60, 2)}${pad_num(a % 60, 2)}"
    match mode { 1 => date, 2 => "$clock $zone", _ => "$date $clock $zone" }
}
== Date
Date/7:
    let now: f64 = Host.now_ms().floor()
    if args.new_target.is_undef() {
        let s: str = vm.date_text(now, 0)
        return vm.h.str(s)
    }
    let t: f64 = now
    if args.n == 1 {
        let v: Val = vm.arg(args, 0)
        if v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.Date { t = vm.h.objs[v.id().to_u64()].prim.f() } else {
            let p: Val = vm.to_primitive(v, 0)?
            t = if p.is_str() { parse_date(vm.h.text(p.id()), vm.tz_offset) } else { time_clip(vm.to_num(p)?) }
        }
    } else if args.n > 1 {
        let p: Vec<f64> = [0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0]
        for i in 0..std.num.min(args.n, 7) { p[i.to_u64()] = vm.to_num(vm.arg(args, i))? }
        if p[0] >= 0.0 && p[0] <= 99.0 { p[0] = p[0].trunc() + 1900.0 }
        t = time_clip(make_time(p) - vm.tz_offset * 60000.0)
    }
    let id: u32 = vm.made(args, .Date, vm.r.date)?
    vm.h.objs[id.to_u64()].prim = Val.num(t)
    Val.obj_id(id)
now/0: Val.num(Host.now_ms().floor())
parse/1:
    let s: str = vm.to_text(vm.arg(args, 0))?
    Val.num(parse_date(s, vm.tz_offset))
UTC/7:
    let p: Vec<f64> = [std.f64.NAN, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0]
    for i in 0..std.num.min(args.n, 7) { p[i.to_u64()] = vm.to_num(vm.arg(args, i))? }
    if p[0] >= 0.0 && p[0] <= 99.0 { p[0] = p[0].trunc() + 1900.0 }
    Val.num(time_clip(make_time(p)))
getTime/0: Val.num(vm.date_val(this_val, "getTime")?)
valueOf/0: Val.num(vm.date_val(this_val, "valueOf")?)
getFullYear/0: vm.date_part(this_val, 0, true)?
getMonth/0: vm.date_part(this_val, 1, true)?
getDate/0: vm.date_part(this_val, 2, true)?
getHours/0: vm.date_part(this_val, 3, true)?
getMinutes/0: vm.date_part(this_val, 4, true)?
getSeconds/0: vm.date_part(this_val, 5, true)?
getMilliseconds/0: vm.date_part(this_val, 6, true)?
getDay/0: vm.date_part(this_val, 7, true)?
getUTCFullYear/0: vm.date_part(this_val, 0, false)?
getUTCMonth/0: vm.date_part(this_val, 1, false)?
getUTCDate/0: vm.date_part(this_val, 2, false)?
getUTCHours/0: vm.date_part(this_val, 3, false)?
getUTCMinutes/0: vm.date_part(this_val, 4, false)?
getUTCSeconds/0: vm.date_part(this_val, 5, false)?
getUTCMilliseconds/0: vm.date_part(this_val, 6, false)?
getUTCDay/0: vm.date_part(this_val, 7, false)?
getTimezoneOffset/0:
    let t: f64 = vm.date_val(this_val, "getTimezoneOffset")?
    Val.num(if t != t { t } else { 0.0 - vm.tz_offset })
setTime/1:
    let _ = vm.date_val(this_val, "setTime")?
    let t: Val = Val.num(time_clip(vm.to_num(vm.arg(args, 0))?))
    vm.h.objs[this_val.id().to_u64()].prim = t
    t
setFullYear/3: vm.date_set(this_val, args, 0, 3, true)?
setMonth/2: vm.date_set(this_val, args, 1, 2, true)?
setDate/1: vm.date_set(this_val, args, 2, 1, true)?
setHours/4: vm.date_set(this_val, args, 3, 4, true)?
setMinutes/3: vm.date_set(this_val, args, 4, 3, true)?
setSeconds/2: vm.date_set(this_val, args, 5, 2, true)?
setMilliseconds/1: vm.date_set(this_val, args, 6, 1, true)?
setUTCFullYear/3: vm.date_set(this_val, args, 0, 3, false)?
setUTCMonth/2: vm.date_set(this_val, args, 1, 2, false)?
setUTCDate/1: vm.date_set(this_val, args, 2, 1, false)?
setUTCHours/4: vm.date_set(this_val, args, 3, 4, false)?
setUTCMinutes/3: vm.date_set(this_val, args, 4, 3, false)?
setUTCSeconds/2: vm.date_set(this_val, args, 5, 2, false)?
setUTCMilliseconds/1: vm.date_set(this_val, args, 6, 1, false)?
toISOString/0:
    let t: f64 = vm.date_val(this_val, "toISOString")?
    if t != t { fail vm.range_error("Invalid time value") }
    vm.h.str(iso_string(t))
toJSON/1:
    let p: Val = vm.to_primitive(this_val, 1)?
    if p.is_num() && !p.f().is_finite() { return NULL }
    let f: Val = vm.get_str(this_val, "toISOString")?
    vm.call(f, this_val, [])?
toString/0:
    let s: str = vm.date_text(vm.date_val(this_val, "toString")?, 0)
    vm.h.str(s)
toDateString/0:
    let s: str = vm.date_text(vm.date_val(this_val, "toDateString")?, 1)
    vm.h.str(s)
toTimeString/0:
    let s: str = vm.date_text(vm.date_val(this_val, "toTimeString")?, 2)
    vm.h.str(s)
toUTCString/0:
    let s: str = vm.date_text(vm.date_val(this_val, "toUTCString")?, 3)
    vm.h.str(s)
toLocaleString/0:
    let t: f64 = vm.date_val(this_val, "toLocaleString")?
    if t != t { return vm.h.str("Invalid Date") }
    let p: Vec<i64> = date_parts(t + vm.tz_offset * 60000.0)
    vm.h.str("${p[1] + 1}/${p[2]}/${p[0]}, ${(p[3] + 11) % 12 + 1}:${pad_num(p[4], 2)}:${pad_num(p[5], 2)} ${if p[3] < 12 { "AM" } else { "PM" }}")
toLocaleDateString/0:
    let t: f64 = vm.date_val(this_val, "toLocaleDateString")?
    if t != t { return vm.h.str("Invalid Date") }
    let p: Vec<i64> = date_parts(t + vm.tz_offset * 60000.0)
    vm.h.str("${p[1] + 1}/${p[2]}/${p[0]}")
toLocaleTimeString/0:
    let t: f64 = vm.date_val(this_val, "toLocaleTimeString")?
    if t != t { return vm.h.str("Invalid Date") }
    let p: Vec<i64> = date_parts(t + vm.tz_offset * 60000.0)
    vm.h.str("${(p[3] + 11) % 12 + 1}:${pad_num(p[4], 2)}:${pad_num(p[5], 2)} ${if p[3] < 12 { "AM" } else { "PM" }}")
@@toPrimitive/1:
    if !this_val.is_obj() { fail vm.type_error("Date.prototype[Symbol.toPrimitive] called on non-object") }
    let hint: str = vm.show(vm.arg(args, 0))
    if hint != "default" && hint != "string" && hint != "number" { fail vm.type_error("Invalid hint: $hint") }
    let first: u32 = if hint == "number" { vm.a.value_of } else { vm.a.to_string }
    let second: u32 = if hint == "number" { vm.a.to_string } else { vm.a.value_of }
    for name in [first, second] {
        let f: Val = vm.get_name(this_val, name)?
        if !vm.callable(f) { continue }
        let r: Val = vm.call(f, this_val, [])?
        if !r.is_obj() { return r }
    }
    fail vm.type_error("Cannot convert object to primitive value")
