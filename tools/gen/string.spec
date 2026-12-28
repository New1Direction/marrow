/// String, Number, Math, collections and JSON.
namespace marrow.js

/// `this` as a string id, refusing null and undefined.
pub fn Vm.this_str(mut vm: Vm, v: Val, what: str) -> u32 needs { Host } fails { Throw } {
    if v.is_nullish() { fail vm.type_error("String.prototype.$what called on null or undefined") }
    let id: u32 = vm.to_str(v)?
    vm.roots.push(Val.str_id(id))
    vm.h.flatten(id)
    id
}

/// The first position of `needle` in `hay` at or after `from`, in units.
pub fn Vm.str_find(mut vm: Vm, hay: u32, needle: u32, from: u64) -> Option<u64> {
    vm.h.flatten(hay)
    vm.h.flatten(needle)
    let n: u64 = vm.h.str_len(hay).to_u64()
    let m: u64 = vm.h.str_len(needle).to_u64()
    if m == 0 { return if from <= n { .Some(from) } else { .None } }
    if m > n { return .None }
    let first: u32 = vm.h.unit(needle, 0)
    let i: u64 = from
    while i + m <= n {
        if vm.h.unit(hay, i) == first {
            let k: u64 = 1
            while k < m && vm.h.unit(hay, i + k) == vm.h.unit(needle, k) { k += 1 }
            if k == m { return .Some(i) }
        }
        i += 1
    }
    .None
}

pub fn Vm.not_regexp(mut vm: Vm, v: Val, what: str) fails { Throw } {
    if v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.RegExp { fail vm.type_error("First argument to String.prototype.$what must not be a regular expression") }
}

/// Expands `$$`, `$&`, `$1`, `$<name>` and friends in a replacement template.
pub fn Vm.expand_template(mut vm: Vm, template: u32, subject: u32, at: u64, len: u64, groups: Vec<Val>, names: Val) -> u32 needs { Host } fails { Throw } {
    let t: Vec<u16> = vm.h.units_of(template)
    if !t.contains('$') { return template }
    let s: Vec<u16> = vm.h.units_of(subject)
    let out: Vec<u16> = []
    let i: u64 = 0
    while i < t.len() {
        if t[i] != '$' || i + 1 >= t.len() {
            out.push(t[i])
            i += 1
            continue
        }
        let c: u16 = t[i + 1]
        i += 2
        if c == '$' { out.push('$') } else if c == '&' { out.append_copy(s.slice(at, at + len)) }
            else if c == '`' { out.append_copy(s.slice(0, at)) }
            else if c == '\'' { out.append_copy(s.slice(std.num.min(at + len, s.len()), s.len())) }
            else if c >= '0' && c <= '9' {
                let n: u64 = (c - '0').to_u64()
                if i < t.len() && t[i] >= '0' && t[i] <= '9' && n * 10 + (t[i] - '0').to_u64() <= groups.len() && n * 10 + (t[i] - '0').to_u64() > 0 {
                    n = n * 10 + (t[i] - '0').to_u64()
                    i += 1
                }
                if n >= 1 && n <= groups.len() {
                    if !groups[n - 1].is_undef() {
                        let g: u32 = vm.to_str(groups[n - 1])?
                        out.append_copy(vm.h.units_of(g))
                    }
                } else {
                    out.push('$')
                    out.push(c)
                }
            } else if c == '<' && !names.is_undef() {
                let end: u64 = i
                while end < t.len() && t[end] != '>' { end += 1 }
                if end >= t.len() {
                    out.push('$')
                    out.push('<')
                    continue
                }
                let name: u32 = vm.h.str_units(t.slice(i, end))
                let k: Key = vm.to_key(Val.str_id(name))?
                let v: Val = vm.get(names, k)?
                if !v.is_undef() {
                    let g: u32 = vm.to_str(v)?
                    out.append_copy(vm.h.units_of(g))
                }
                i = end + 1
            } else {
                out.push('$')
                out.push(c)
            }
    }
    vm.h.str_units(out)
}

pub fn Vm.replace_str(mut vm: Vm, this_val: Val, args: Args, all: bool) -> Val needs { Host } fails { Throw } {
    if this_val.is_nullish() { fail vm.type_error("String.prototype.replace called on null or undefined") }
    let pat: Val = vm.arg(args, 0)
    if pat.is_obj() && vm.h.objs[pat.id().to_u64()].cls == Cls.RegExp {
        let s: u32 = vm.this_str(this_val, "replace")?
        return vm.regexp_replace(pat, s, vm.arg(args, 1), all)?
    }
    let s: u32 = vm.this_str(this_val, "replace")?
    let p: u32 = vm.to_str(pat)?
    vm.roots.push(Val.str_id(p))
    let by: Val = vm.arg(args, 1)
    let by_fn: bool = vm.callable(by)
    if !by_fn { by = vm.keep(Val.str_id(vm.to_str(by)?)) }
    let m: u64 = vm.h.str_len(p).to_u64()
    let acc: Val = vm.h.str("")
    let from: u64 = 0
    let search: u64 = 0
    while vm.str_find(s, p, search) is .Some(at) {
        vm.roots.push(acc)
        let r: u32 = if by_fn {
            let v: Val = vm.call(by, UNDEF, [Val.str_id(p), Val.size(at), Val.str_id(s)])?
            vm.to_str(v)?
        } else { vm.expand_template(by.id(), s, at, m, [], UNDEF)? }
        vm.roots.push(Val.str_id(r))
        let lead: u32 = vm.h.substr(s, from, at)
        acc = vm.join(acc.id(), lead)?
        acc = vm.join(acc.id(), r)?
        vm.roots.truncate(vm.roots.len() - 2)
        from = at + m
        search = if m == 0 { at + 1 } else { from }
        if !all { break }
        vm.burn(16)?
    }
    let tail: u32 = vm.h.substr(s, from, vm.h.str_len(s).to_u64())
    vm.join(acc.id(), tail)?
}

pub fn Vm.pad(mut vm: Vm, this_val: Val, args: Args, front: bool) -> Val needs { Host } fails { Throw } {
    let s: u32 = vm.this_str(this_val, if front { "padStart" } else { "padEnd" })?
    let want: f64 = vm.to_int(vm.arg(args, 0))?
    let have: u64 = vm.h.str_len(s).to_u64()
    if want <= have.to_f64() { return Val.str_id(s) }
    let fill: Vec<u16> = if vm.arg(args, 1).is_undef() { [32] } else {
        let f: u32 = vm.to_str(vm.arg(args, 1))?
        vm.h.units_of(f)
    }
    if fill.is_empty() { return Val.str_id(s) }
    if want > MAX_STRING.to_f64() { fail vm.range_error("Invalid string length") }
    let n: u64 = want.to_u64() - have
    vm.need(want.to_u64() * 2)?
    let pad: Vec<u16> = Vec.with_capacity(n)
    for i in 0..n { pad.push(fill[i % fill.len()]) }
    let p: u32 = vm.h.str_units(pad)
    if front { vm.join(p, s)? } else { vm.join(s, p)? }
}

/// Simple case mapping, with the full expansions scripts notice most.
pub fn Vm.change_case(mut vm: Vm, this_val: Val, upper: bool) -> Val needs { Host } fails { Throw } {
    let s: u32 = vm.this_str(this_val, if upper { "toUpperCase" } else { "toLowerCase" })?
    let text: str = vm.h.text(s)
    vm.h.str(if upper { std.text.upper(text) } else { std.text.lower(text) })
}

/// Correctly rounded fixed-point text of the exact value of a double, for 0..=100 digits.
pub fn to_fixed(x: f64, digits: u64) -> str {
    let bits: u64 = x.abs().to_bits()
    let exp: i64 = (bits >> 52).to_i64()
    let mant: u64 = bits & 0xF_FFFF_FFFF_FFFF
    if exp == 0 { exp = 1 } else { mant = mant | (1 << 52) }
    // value = mant * 2^shift, scaled by 10^digits and rounded half up on the exact integer.
    let shift: i64 = exp - 1075
    let n: Vec<u32> = [mant.to_u32(), (mant >> 32).to_u32()]
    for _i in 0..digits { big_mul(mut n, 10) }
    if shift >= 0 { for _i in 0..shift { big_mul(mut n, 2) } } else {
        let down: u64 = (-shift).to_u64()
        let half: u64 = down - 1
        let round: bool = (half / 32) < n.len() && (n[half / 32] >> (half % 32).to_u32()) & 1 == 1
        big_shr(mut n, down)
        if round { big_add(mut n, 1) }
    }
    let text: str = big_text(move n)
    while text.len() <= digits { text = "0$text" }
    let whole: u64 = text.len() - digits
    let body: str = if digits == 0 { text } else { "${text[0..whole]}.${text[whole..]}" }
    let zero: bool = true
    for i in 0..body.len() { if body.byte(i) != '0' && body.byte(i) != '.' { zero = false } }
    if x < 0.0 && !zero { "-$body" } else if x < 0.0 { "-$body" } else { body }
}

priv fn big_mul(mut n: Vec<u32>, by: u64) {
    let carry: u64 = 0
    for i in 0..n.len() {
        let v: u64 = n[i].to_u64() * by + carry
        n[i] = v.to_u32()
        carry = v >> 32
    }
    if carry > 0 { n.push(carry.to_u32()) }
}

priv fn big_add(mut n: Vec<u32>, by: u64) {
    let carry: u64 = by
    for i in 0..n.len() {
        let v: u64 = n[i].to_u64() + carry
        n[i] = v.to_u32()
        carry = v >> 32
    }
    if carry > 0 { n.push(carry.to_u32()) }
}

priv fn big_shr(mut n: Vec<u32>, by: u64) {
    let words: u64 = by / 32
    let bits: u32 = (by % 32).to_u32()
    let out: Vec<u32> = []
    for i in words..std.num.max(n.len(), words) {
        let hi: u64 = if i + 1 < n.len() { n[i + 1].to_u64() } else { 0 }
        out.push((((hi << 32) | n[i].to_u64()) >> bits).to_u32())
    }
    n = out
}

priv fn big_text(move n: Vec<u32>) -> str {
    let parts: Vec<u64> = []
    loop {
        let rem: u64 = 0
        let any: bool = false
        let i: u64 = n.len()
        while i > 0 {
            i -= 1
            let v: u64 = (rem << 32) | n[i].to_u64()
            n[i] = (v / 1_000_000_000).to_u32()
            rem = v % 1_000_000_000
            if n[i] != 0 { any = true }
        }
        parts.push(rem)
        if !any { break }
    }
    let out: str = ""
    let k: u64 = parts.len()
    while k > 0 {
        k -= 1
        let s: str = "${parts[k]}"
        if k + 1 < parts.len() { while s.len() < 9 { s = "0$s" } }
        out.push(s)
    }
    out
}

/// The first `count` significant digits (1..=101) of a positive finite double, and the exponent.
priv fn significant(x: f64, count: u64) -> (str, i64) {
    let e: i64 = shortest_digits(x).1 - 1
    // Enough fixed places to hold `count` digits, then round once more only if the carry moved.
    let places: i64 = count.to_i64() - 1 - e
    if places >= 0 {
        let s: str = to_fixed_long(x, places.to_u64()).replace(".", "")
        let from: u64 = 0
        while from < s.len() && s.byte(from) == '0' { from += 1 }
        let d: str = s[from..].clone()
        return if d.len() > count { (d[0..count].clone(), e + 1) } else { (d, e) }
    }
    let whole: str = to_fixed(x, 0)
    let digits: Vec<u8> = std.bytes.of_str(whole[0..count])
    if whole.byte(count) >= '5' {
        let i: u64 = count
        loop {
            if i == 0 {
                let one: str = "1"
                for _k in 1..count { one.push("0") }
                return (one, e + 1)
            }
            i -= 1
            if digits[i] == '9' { digits[i] = '0' } else {
                digits[i] += 1
                break
            }
        }
    }
    (std.text.from_utf8_lossy(digits), e)
}

priv fn to_fixed_long(x: f64, digits: u64) -> str { to_fixed(x, digits) }

priv fn radix_text(x: f64, radix: u32) -> str {
    if x != x { return "NaN" }
    if !x.is_finite() { return if x > 0.0 { "Infinity" } else { "-Infinity" } }
    let digits: str = "0123456789abcdefghijklmnopqrstuvwxyz"
    let r: f64 = radix.to_f64()
    let whole: f64 = x.abs().trunc()
    let frac: f64 = x.abs() - whole
    let rev: Vec<u8> = []
    while whole >= 1.0 {
        rev.push(digits.byte((whole % r).to_u64()))
        whole = (whole / r).trunc()
    }
    if rev.is_empty() { rev.push('0') }
    if x < 0.0 { rev.push('-') }
    rev.reverse()
    if frac > 0.0 {
        rev.push('.')
        // Stop once the remainder is below half the spacing between neighbouring doubles.
        let delta: f64 = std.num.max(0.5 * (std.f64.from_bits(x.abs().to_bits() + 1) - x.abs()), 5e-324)
        loop {
            frac = frac * r
            delta = delta * r
            let d: u64 = frac.to_u64()
            frac = frac - d.to_f64()
            if frac > 0.5 && frac + delta > 1.0 {
                rev.push(digits.byte(std.num.min(d + 1, radix.to_u64() - 1)))
                break
            }
            rev.push(digits.byte(d))
            if frac < delta { break }
        }
    }
    std.text.from_utf8_lossy(rev)
}

// ---- Map and Set ----

/// A key two SameValueZero-equal values share. Strings and BigInts use their interned id.
pub fn Vm.map_key(mut vm: Vm, v: Val) -> u64 {
    if v.is_num() && v.f() == 0.0 { return 0 }
    if v.is_str() { return Val.str_id(vm.h.atom(v.id())).bits }
    if v.is_bigint() { return Val.bigint_id(vm.h.bigint_atom(v.id())).bits }
    v.bits
}

pub fn Vm.map_put(mut vm: Vm, m: u64, k: Val, v: Val, is_map: bool) {
    let tag: u64 = vm.map_key(k)
    if vm.h.maps.items[m].index.lookup(tag) is .Some(i) {
        if is_map { vm.h.maps.items[m].vals[i.to_u64()] = v }
        return
    }
    let at: u32 = vm.h.maps.items[m].keys.len().to_u32()
    // The stored key is the atom itself, which keeps its id alive and stable.
    let key: Val = if k.is_str() || k.is_bigint() { Val { bits: tag } } else if k.is_num() && k.f() == 0.0 { Val.num(0.0) } else { k }
    vm.h.charge(40)
    vm.h.maps.items[m].index.insert(tag, at)
    vm.h.maps.items[m].keys.push(key)
    if is_map { vm.h.maps.items[m].vals.push(v) }
    vm.h.maps.items[m].live += 1
}

pub fn Vm.map_find(mut vm: Vm, m: u64, k: Val) -> Option<u64> {
    let tag: u64 = vm.map_key(k)
    match vm.h.maps.items[m].index.lookup(tag) { .Some(i) => .Some(i.to_u64()), .None => .None }
}

pub fn Vm.map_drop(mut vm: Vm, m: u64, k: Val) -> bool {
    let tag: u64 = vm.map_key(k)
    let .Some(i) = vm.h.maps.items[m].index.remove(tag) else { return false }
    vm.h.maps.items[m].keys[i.to_u64()] = EMPTY
    if vm.h.maps.items[m].vals.len() > 0 { vm.h.maps.items[m].vals[i.to_u64()] = UNDEF }
    vm.h.maps.items[m].live -= 1
    true
}

/// Which collection a method was called on, checked against the classes it accepts.
pub fn Vm.collection(mut vm: Vm, v: Val, a: Cls, b: Cls, what: str) -> u64 fails { Throw } {
    if v.is_obj() && (vm.h.objs[v.id().to_u64()].cls == a || vm.h.objs[v.id().to_u64()].cls == b) { return vm.h.objs[v.id().to_u64()].data.to_u64() }
    vm.need_cls(v, a, what)?
}

pub fn Vm.new_collection(mut vm: Vm, args: Args, cls: Cls, proto: u32, adder: str) -> Val needs { Host } fails { Throw } {
    vm.need_new(args, "collection")?
    let id: u32 = vm.made(args, cls, proto)?
    let data: u32 = vm.h.maps.put(MapData { index: Map.new(), keys: [], vals: [], live: 0, epoch: 0 })
    vm.h.objs[id.to_u64()].data = data
    let me: Val = vm.keep(Val.obj_id(id))
    let source: Val = vm.arg(args, 0)
    if source.is_nullish() { return me }
    let add: Val = vm.keep(vm.get_str(me, adder)?)
    vm.need_fn(add)?
    for x in vm.iterate(source)? {
        if adder == "add" { let _ = vm.call(add, me, [x])? } else {
            if !x.is_obj() { fail vm.type_error("Iterator value is not an entry object") }
            let k: Val = vm.keep(vm.get(x, at_index(0))?)
            let v: Val = vm.get(x, at_index(1))?
            let _ = vm.call(add, me, [k, v])?
        }
    }
    me
}

// ---- JSON ----

priv struct JsonIn {
    s: Vec<u8>
    at: u64
}

pub fn Vm.json_bad(mut vm: Vm, j: JsonIn) -> Throw {
    if j.at >= j.s.len() { return vm.error(E_SYNTAX, "Unexpected end of JSON input") }
    vm.error(E_SYNTAX, "Unexpected token in JSON at position ${j.at}")
}

priv fn JsonIn.skip(mut j: JsonIn) { while j.at < j.s.len() && (j.s[j.at] == ' ' || (j.s[j.at] >= 9 && j.s[j.at] <= 13 && j.s[j.at] != 11 && j.s[j.at] != 12)) { j.at += 1 } }

pub fn Vm.json_str(mut vm: Vm, mut j: JsonIn) -> u32 fails { Throw } {
    j.at += 1
    let start: u64 = j.at
    while j.at < j.s.len() && j.s[j.at] != '"' && j.s[j.at] != '\\' && j.s[j.at] >= 0x20 { j.at += 1 }
    if j.at < j.s.len() && j.s[j.at] == '"' {
        j.at += 1
        return vm.h.str_bytes(j.s.view_of()[start..j.at - 1])
    }
    let out: Vec<u8> = j.s.slice(start, j.at)
    loop {
        if j.at >= j.s.len() || j.s[j.at] < 0x20 { fail vm.json_bad(j) }
        let c: u8 = j.s[j.at]
        j.at += 1
        if c == '"' { break }
        if c != '\\' {
            out.push(c)
            continue
        }
        if j.at >= j.s.len() { fail vm.json_bad(j) }
        let e: u8 = j.s[j.at]
        j.at += 1
        let plain: u8 = match e { '"' => '"', '\\' => '\\', '/' => '/', 'b' => 8, 'f' => 12, 'n' => 10, 'r' => 13, 't' => 9, _ => 0 }
        if plain != 0 {
            out.push(plain)
            continue
        }
        if e != 'u' || j.at + 4 > j.s.len() { fail vm.json_bad(j) }
        let cp: u32 = 0
        for _i in 0..4u32 {
            let .Some(d) = hex_digit(j.s[j.at]) else { fail vm.json_bad(j) }
            cp = cp * 16 + d
            j.at += 1
        }
        push_wtf8(mut out, cp)
    }
    vm.h.str_bytes(out)
}

pub fn Vm.json_parse(mut vm: Vm, move s: Vec<u8>) -> Val fails { Throw } {
    let j: JsonIn = JsonIn { s, at: 0 }
    let v: Val = vm.json_value(mut j, 0)?
    j.skip()
    if j.at < j.s.len() { fail vm.json_bad(j) }
    v
}

pub fn Vm.json_value(mut vm: Vm, mut j: JsonIn, depth: u32) -> Val fails { Throw } {
    if depth > 500 { fail vm.range_error("JSON is nested too deeply") }
    if vm.h.over { vm.need(1)? }
    j.skip()
    if j.at >= j.s.len() { fail vm.json_bad(j) }
    let c: u8 = j.s[j.at]
    if c == '"' { return Val.str_id(vm.json_str(mut j)?) }
    if c == '[' {
        let out: Vec<Val> = []
        j.at += 1
        j.skip()
        if j.at < j.s.len() && j.s[j.at] == ']' {
            j.at += 1
            return vm.new_array([])
        }
        loop {
            out.push(vm.json_value(mut j, depth + 1)?)
            j.skip()
            if j.at >= j.s.len() || (j.s[j.at] != ',' && j.s[j.at] != ']') { fail vm.json_bad(j) }
            j.at += 1
            if j.s[j.at - 1] == ']' { break }
        }
        return vm.new_array(out)
    }
    if c == '{' {
        let o: Val = vm.new_object()
        j.at += 1
        j.skip()
        if j.at < j.s.len() && j.s[j.at] == '}' {
            j.at += 1
            return o
        }
        loop {
            j.skip()
            if j.at >= j.s.len() || j.s[j.at] != '"' { fail vm.json_bad(j) }
            let raw: u32 = vm.json_str(mut j)?
            let name: u32 = vm.h.atom(raw)
            j.skip()
            if j.at >= j.s.len() || j.s[j.at] != ':' { fail vm.json_bad(j) }
            j.at += 1
            let v: Val = vm.json_value(mut j, depth + 1)?
            let idx: u32 = vm.h.atom_index(name)
            if idx == NONE { vm.h.put(o.id(), name, v, F_ALL) } else { vm.json_index(o.id(), idx, name, v) }
            j.skip()
            if j.at >= j.s.len() || (j.s[j.at] != ',' && j.s[j.at] != '}') { fail vm.json_bad(j) }
            j.at += 1
            if j.s[j.at - 1] == '}' { break }
        }
        return o
    }
    for w in [("true", TRUE), ("false", FALSE), ("null", NULL)] {
        if c == w.0.byte(0) {
            for i in 0..w.0.len() {
                if j.at >= j.s.len() || j.s[j.at] != w.0.byte(i) { fail vm.json_bad(j) }
                j.at += 1
            }
            return w.1
        }
    }
    // -? int frac? exp?, with no leading zeros.
    let start: u64 = j.at
    if c == '-' { j.at += 1 }
    let first: u8 = if j.at < j.s.len() { j.s[j.at] } else { 0 }
    let digits: u64 = j.digits()
    if digits == 0 || (first == '0' && digits > 1) { fail vm.json_bad(j) }
    if j.at < j.s.len() && j.s[j.at] == '.' {
        j.at += 1
        if j.digits() == 0 { fail vm.json_bad(j) }
    }
    if j.at < j.s.len() && j.s[j.at] | 0x20 == 'e' {
        j.at += 1
        if j.at < j.s.len() && (j.s[j.at] == '+' || j.s[j.at] == '-') { j.at += 1 }
        if j.digits() == 0 { fail vm.json_bad(j) }
    }
    Val.num(parse_decimal(std.text.from_utf8_lossy(j.s.view_of()[start..j.at])))
}

priv fn JsonIn.digits(mut j: JsonIn) -> u64 {
    let n: u64 = 0
    while j.at < j.s.len() && j.s[j.at] >= '0' && j.s[j.at] <= '9' {
        j.at += 1
        n += 1
    }
    n
}

pub fn Vm.json_index(mut vm: Vm, o: u32, idx: u32, name: u32, v: Val) {
    let at: u64 = o.to_u64()
    if idx.to_u64() <= vm.h.objs[at].elems.len() + 64 && vm.h.objs[at].flags & O_SPARSE == 0 {
        while vm.h.objs[at].elems.len() <= idx.to_u64() { vm.h.objs[at].elems.push(EMPTY) }
        vm.h.charge(8)
        vm.h.objs[at].elems[idx.to_u64()] = v
    } else {
        vm.h.objs[at].flags = vm.h.objs[at].flags | O_SPARSE
        vm.h.put(o, name, v, F_ALL)
    }
}

/// Applies a reviver bottom up.
pub fn Vm.revive(mut vm: Vm, holder: Val, k: Key, f: Val, depth: u32) -> Val needs { Host } fails { Throw } {
    if depth > 500 { fail vm.range_error("JSON is nested too deeply") }
    let v: Val = vm.get(holder, k)?
    vm.roots.push(v)
    if v.is_obj() {
        for key in vm.own_keys(v.id())? {
            if !vm.enumerable(v.id(), key)? { continue }
            let r: Val = vm.revive(v, key, f, depth + 1)?
            if r.is_undef() { let _ = vm.delete(v.id(), key)? } else { let _ = vm.define(v.id(), key, r, F_ALL)? }
        }
    }
    let kv: Val = vm.keep(vm.key_to_val(k))
    let out: Val = vm.call(f, holder, [kv, v])?
    let _ = try vm.roots.pop()
    let _ = try vm.roots.pop()
    out
}

priv struct JsonOut {
    out: Vec<u8>
    gap: str
    indent: str
    replacer: Val
    only: Vec<Key>
    filtered: bool
    path: Vec<Val>
}

/// Quotes text, escaping lone surrogates as `\udXXX`.
pub fn Vm.json_quote(mut vm: Vm, id: u32, mut out: Vec<u8>) {
    out.push('"')
    vm.h.flatten(id)
    let n: u64 = vm.h.str_len(id).to_u64()
    for i in 0..n {
        let u: u32 = vm.h.unit(id, i)
        let esc: u8 = match u { '"' => '"', '\\' => '\\', 8 => 'b', 12 => 'f', 10 => 'n', 13 => 'r', 9 => 't', _ => 0 }
        if esc != 0 {
            out.push('\\')
            out.push(esc)
            continue
        }
        let lone: bool = if u >= 0xD800 && u < 0xDC00 { i + 1 >= n || vm.h.unit(id, i + 1) < 0xDC00 || vm.h.unit(id, i + 1) > 0xDFFF }
            else { u >= 0xDC00 && u < 0xE000 && (i == 0 || vm.h.unit(id, i - 1) < 0xD800 || vm.h.unit(id, i - 1) > 0xDBFF) }
        if u < 0x20 || lone {
            out.push_str("\\u")
            out.push_hex(u.to_u64(), 4, .Lower)
        } else { push_wtf8(mut out, u) }
    }
    out.push('"')
}

/// Serializes `holder[k]`. False when the value has no JSON form.
pub fn Vm.json_write(mut vm: Vm, mut j: JsonOut, holder: Val, k: Key, move v: Val) -> bool needs { Host } fails { Throw } {
    vm.roots.push(v)
    if v.is_obj() || v.is_bigint() {
        let f: Val = vm.get_name(v, vm.a.to_json)?
        if vm.callable(f) {
            let kv: Val = vm.keep(vm.key_to_val(k))
            v = vm.keep(vm.call(f, v, [kv])?)
        }
    }
    if !j.replacer.is_undef() {
        let kv: Val = vm.keep(vm.key_to_val(k))
        v = vm.keep(vm.call(j.replacer, holder, [kv, v])?)
    }
    if v.is_obj() {
        let cls: Cls = vm.h.objs[v.id().to_u64()].cls
        if cls == Cls.Number { v = Val.num(vm.to_num(v)?) } else if cls == Cls.String { v = vm.keep(Val.str_id(vm.to_str(v)?)) }
            else if cls == Cls.Boolean || cls == Cls.BigInt { v = vm.h.objs[v.id().to_u64()].prim }
    }
    if v.is_bigint() { fail vm.type_error("Do not know how to serialize a BigInt") }
    if v.same(NULL) || (v.is_num() && !v.f().is_finite()) { j.out.push_str("null") }
        else if v.is_num() { j.out.push_str(num_to_str(v.f())) }
        else if v.is_bool() { j.out.push_str(if v.same(TRUE) { "true" } else { "false" }) }
        else if v.is_str() { vm.json_quote(v.id(), mut j.out) }
        else if !v.is_obj() || vm.callable(v) { return false }
        else { vm.json_nested(mut j, v)? }
    true
}

pub fn Vm.json_nested(mut vm: Vm, mut j: JsonOut, v: Val) needs { Host } fails { Throw } {
    for p in j.path { if p.same(v) { fail vm.type_error("Converting circular structure to JSON") } }
    if j.path.len() > 400 { fail vm.range_error("JSON is nested too deeply") }
    vm.need(j.out.len())?
    j.path.push(v)
    let outer: str = j.indent.clone()
    j.indent.push(j.gap)
    let is_array: bool = vm.h.objs[v.id().to_u64()].cls == Cls.Array || (vm.h.objs[v.id().to_u64()].cls == Cls.Proxy && vm.h.objs[vm.h.objs[v.id().to_u64()].prim.id().to_u64()].cls == Cls.Array)
    j.out.push(if is_array { '[' } else { '{' })
    let any: bool = false
    let keep: u64 = vm.roots.len()
    if is_array {
        for i in 0..vm.length_of(v)? {
            if any { j.out.push(',') }
            any = true
            j.newline()
            let x: Val = vm.get(v, at_index(i))?
            if !vm.json_write(mut j, v, at_index(i), x)? { j.out.push_str("null") }
            vm.roots.truncate(keep)
        }
    } else {
        let keys: Vec<Key> = if j.filtered { j.only.clone() } else { vm.own_keys(v.id())? }
        for k in keys {
            if (k.id != NONE && is_sym_key(k.id)) || !vm.enumerable(v.id(), k)? { continue }
            let x: Val = vm.get(v, k)?
            let mark: u64 = j.out.len()
            if any { j.out.push(',') }
            j.newline()
            let name: Val = vm.key_to_val(k)
            vm.json_quote(name.id(), mut j.out)
            j.out.push(':')
            if !j.gap.is_empty() { j.out.push(' ') }
            if vm.json_write(mut j, v, k, x)? { any = true } else { j.out.truncate(mark) }
            vm.roots.truncate(keep)
        }
    }
    j.indent = outer
    if any { j.newline() }
    j.out.push(if is_array { ']' } else { '}' })
    let _ = try j.path.pop()
}

priv fn JsonOut.newline(mut j: JsonOut) {
    if j.gap.is_empty() { return }
    j.out.push('\n')
    j.out.push_str(j.indent)
}

/// `JSON.stringify(v, replacer, space)`, or `.None` for undefined and functions.
pub fn Vm.json_text(mut vm: Vm, v: Val, replacer: Val, space: Val) -> Option<Vec<u8>> needs { Host } fails { Throw } {
    let gap: str = ""
    if space.is_num() || (space.is_obj() && vm.h.objs[space.id().to_u64()].cls == Cls.Number) {
        for _i in 0..std.num.clamp(vm.to_int(space)?, 0.0, 10.0).to_u64() { gap.push(" ") }
    } else if space.is_str() || (space.is_obj() && vm.h.objs[space.id().to_u64()].cls == Cls.String) {
        let s: u32 = vm.to_str(space)?
        let cut: u32 = vm.h.substr(s, 0, std.num.min(vm.h.str_len(s).to_u64(), 10))
        gap = vm.h.text(cut)
    }
    let only: Vec<Key> = []
    let filtered: bool = replacer.is_obj() && vm.h.objs[replacer.id().to_u64()].cls == Cls.Array
    if filtered {
        for x in vm.list_of(replacer)? {
            if !x.is_str() && !x.is_num() && !x.is_obj() { continue }
            let k: Key = vm.to_key(x)?
            let dup: bool = false
            for o in only { if o.idx == k.idx && o.id == k.id { dup = true } }
            if !dup { only.push(k) }
        }
    }
    let j: JsonOut = JsonOut { out: [], gap, indent: "", replacer: if vm.callable(replacer) { replacer } else { UNDEF }, only, filtered, path: [] }
    let holder: Val = vm.keep(vm.new_object())
    let empty: u32 = vm.h.atom_of("")
    vm.h.put(holder.id(), empty, v, F_ALL)
    if vm.json_write(mut j, holder, named(empty), v)? { .Some(j.out) } else { .None }
}

priv fn Vm.clone_error(mut vm: Vm, msg: str) -> Throw needs { Host } {
    let key: u32 = vm.h.atom_of("DOMException")
    let (slot, f) = vm.h.find(vm.r.global, key)
    if slot != NONE && f & F_ACCESSOR == 0 {
        let ctor: Val = vm.h.objs[vm.r.global.to_u64()].slots[slot.to_u64()]
        if vm.is_ctor(ctor) {
            let m: Val = vm.h.str(msg)
            let n: Val = vm.h.str("DataCloneError")
            if (try vm.construct(ctor, [m, n], ctor)).ok() is .Some(err) { return vm.throw(err) }
        }
    }
    let e: Val = vm.make_error(vm.r.error, msg)
    let name: Val = vm.h.str("DataCloneError")
    vm.h.put(e.id(), vm.a.name, name, F_HIDDEN)
    vm.throw(e)
}

/// structuredClone for data: primitives, plain objects, arrays, dates, regexps, maps, sets,
/// errors, ArrayBuffers, TypedArrays and DataViews (preserving cycles and shared buffers).
pub fn Vm.clone_value(mut vm: Vm, v: Val, mut seen: Vec<(u32, Val)>) -> Val needs { Host } fails { Throw } {
    if v.is_sym() || vm.callable(v) { fail vm.clone_error("value could not be cloned") }
    if !v.is_obj() { return v }
    for s in seen { if s.0 == v.id() { return s.1 } }
    if seen.len() > 10_000 { fail vm.range_error("value is too large to clone") }
    let at: u64 = v.id().to_u64()
    let cls: Cls = vm.h.objs[at].cls
    if cls == Cls.RegExp {
        let src: u32 = vm.h.objs[at].prim.id()
        let (fslot, _ff) = vm.h.find(v.id(), sym_key(vm.regex_flags))
        let flags_id: u32 = if fslot != NONE { vm.h.objs[at].slots[fslot.to_u64()].id() } else { vm.h.str_bytes([]) }
        let out: Val = vm.new_regexp(src, flags_id)?
        vm.roots.push(out)
        seen.push((v.id(), out))
        return out
    }
    if cls == Cls.ArrayBuffer {
        let bytes: Vec<u8> = vm.h.buffers.items[vm.h.objs[at].data.to_u64()].bytes.clone()
        vm.need(32 + bytes.len())?
        vm.h.charge(32 + bytes.len())
        let data: u32 = vm.h.buffers.put(ArrayBuf { bytes })
        let id: u32 = vm.h.obj(.ArrayBuffer, vm.h.objs[at].proto)
        vm.h.objs[id.to_u64()].data = data
        let out: Val = Val.obj_id(id)
        vm.roots.push(out)
        seen.push((v.id(), out))
        return out
    }
    if cls == Cls.Typed || cls == Cls.DataView {
        let vd: u64 = vm.h.objs[at].data.to_u64()
        let buf_id: u32 = vm.h.views.items[vd].buf
        let kind: u8 = vm.h.views.items[vd].kind
        let offset: u32 = vm.h.views.items[vd].offset
        let len: u32 = vm.h.views.items[vd].len
        let proto: u32 = vm.h.objs[at].proto
        let cloned_buf: Val = vm.clone_value(Val.obj_id(buf_id), mut seen)?
        vm.h.charge(32)
        let data: u32 = vm.h.views.put(TypedView { buf: cloned_buf.id(), kind, offset, len })
        let id: u32 = vm.h.obj(cls, proto)
        vm.h.objs[id.to_u64()].data = data
        let out: Val = Val.obj_id(id)
        vm.roots.push(out)
        seen.push((v.id(), out))
        return out
    }
    if cls == Cls.Date || cls == Cls.Number || cls == Cls.String || cls == Cls.Boolean || cls == Cls.BigInt {
        let id: u32 = vm.h.obj(cls, vm.h.objs[at].proto)
        vm.h.objs[id.to_u64()].prim = vm.h.objs[at].prim
        let out: Val = Val.obj_id(id)
        vm.roots.push(out)
        seen.push((v.id(), out))
        return out
    }
    let out: Val = match cls {
        .Array => vm.new_array([]),
        .Map | .Set => {
            let id: u32 = vm.h.obj(cls, if cls == Cls.Map { vm.r.map } else { vm.r.set })
            let data: u32 = vm.h.maps.put(MapData { index: Map.new(), keys: [], vals: [], live: 0, epoch: 0 })
            vm.h.objs[id.to_u64()].data = data
            Val.obj_id(id)
        },
        .Error => Val.obj_id(vm.h.obj(.Error, vm.h.objs[at].proto)),
        .Plain | .Arguments => vm.new_object(),
        _ => fail vm.clone_error("value could not be cloned"),
    }
    vm.roots.push(out)
    seen.push((v.id(), out))
    if cls == Cls.Map || cls == Cls.Set {
        let from: u64 = vm.h.objs[at].data.to_u64()
        let to: u64 = vm.h.objs[out.id().to_u64()].data.to_u64()
        for i in 0..vm.h.maps.items[from].keys.len() {
            let k: Val = vm.h.maps.items[from].keys[i]
            if k.is_empty() { continue }
            let k2: Val = vm.clone_value(k, mut seen)?
            let x: Val = if cls == Cls.Map { vm.clone_value(vm.h.maps.items[from].vals[i], mut seen)? } else { UNDEF }
            vm.map_put(to, k2, x, cls == Cls.Map)
        }
        return out
    }
    let src_len: u64 = if cls == Cls.Array { vm.h.objs[at].elems.len() } else { 0 }
    for k in vm.own_keys(v.id())? {
        if k.id != NONE && is_sym_key(k.id) { continue }
        let is_enum: bool = vm.enumerable(v.id(), k)?
        if !is_enum && cls != Cls.Error { continue }
        if k.id == vm.a.length && cls == Cls.Array { continue }
        let x: Val = vm.get(v, k)?
        let c: Val = vm.clone_value(x, mut seen)?
        let fl: u8 = if cls == Cls.Error && !is_enum { F_HIDDEN } else { F_ALL }
        let _ = vm.define(out.id(), k, c, fl)?
    }
    if cls == Cls.Array && vm.h.objs[out.id().to_u64()].elems.len() < src_len { vm.grow(out.id(), src_len)? }
    out
}
== String
String/1:
    let v: Val = vm.arg(args, 0)
    if args.new_target.is_undef() && v.is_sym() {
        let s: str = vm.show(v)
        return vm.h.str(s)
    }
    let s: Val = if args.n == 0 { vm.h.str("") } else { Val.str_id(vm.to_str(v)?) }
    if args.new_target.is_undef() { return s }
    vm.roots.push(s)
    let id: u32 = vm.made(args, .String, vm.r.string)?
    vm.h.objs[id.to_u64()].prim = s
    Val.obj_id(id)
fromCharCode/1:
    let u: Vec<u16> = []
    for i in 0..args.n { u.push(to_int32(vm.to_num(vm.arg(args, i))?).to_u16()) }
    Val.str_id(vm.h.str_units(u))
fromCodePoint/1:
    let u: Vec<u16> = []
    for i in 0..args.n {
        let x: f64 = vm.to_num(vm.arg(args, i))?
        if x.trunc() != x || x < 0.0 || x > 1114111.0 { fail vm.range_error("Invalid code point") }
        push_unit(mut u, x.to_u32())
    }
    Val.str_id(vm.h.str_units(u))
raw/1:
    let t: Val = Val.obj_id(vm.to_object(vm.arg(args, 0))?)
    let raw: Val = vm.keep(vm.get_name(t, vm.a.raw)?)
    let acc: Val = vm.h.str("")
    for i in 0..vm.length_of(raw)? {
        vm.roots.push(acc)
        let v: Val = vm.get(raw, at_index(i))?
        let s: u32 = vm.to_str(v)?
        acc = vm.keep(vm.join(acc.id(), s)?)
        if i + 1 < vm.length_of(raw)? && i.to_u32() + 1 < args.n {
            let a: u32 = vm.to_str(vm.arg(args, i.to_u32() + 1))?
            acc = vm.join(acc.id(), a)?
        }
    }
    acc
at/1:
    let s: u32 = vm.this_str(this_val, "at")?
    let n: f64 = vm.h.str_len(s).to_f64()
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    let k: f64 = if i < 0.0 { n + i } else { i }
    if k < 0.0 || k >= n { UNDEF } else { Val.str_id(vm.h.substr(s, k.to_u64(), k.to_u64() + 1)) }
charAt/1:
    let s: u32 = vm.this_str(this_val, "charAt")?
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    if i < 0.0 || i >= vm.h.str_len(s).to_f64() { vm.h.str("") } else { Val.str_id(vm.h.substr(s, i.to_u64(), i.to_u64() + 1)) }
charCodeAt/1:
    let s: u32 = vm.this_str(this_val, "charCodeAt")?
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    if i < 0.0 || i >= vm.h.str_len(s).to_f64() { Val.num(std.f64.NAN) } else { Val.int(vm.h.unit(s, i.to_u64()).to_i64()) }
codePointAt/1:
    let s: u32 = vm.this_str(this_val, "codePointAt")?
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    if i < 0.0 || i >= n.to_f64() { return UNDEF }
    let u: u32 = vm.h.unit(s, i.to_u64())
    if u >= 0xD800 && u < 0xDC00 && i.to_u64() + 1 < n {
        let lo: u32 = vm.h.unit(s, i.to_u64() + 1)
        if lo >= 0xDC00 && lo < 0xE000 { return Val.int((0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00)).to_i64()) }
    }
    Val.int(u.to_i64())
concat/1:
    let s: u32 = vm.this_str(this_val, "concat")?
    let acc: Val = Val.str_id(s)
    for i in 0..args.n {
        let t: u32 = vm.to_str(vm.arg(args, i))?
        acc = vm.keep(vm.join(acc.id(), t)?)
    }
    acc
includes/1:
    let s: u32 = vm.this_str(this_val, "includes")?
    vm.not_regexp(vm.arg(args, 0), "includes")?
    let p: u32 = vm.to_str(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    Val.of_bool(vm.str_find(s, p, std.num.clamp(vm.to_int(vm.arg(args, 1))?, 0.0, n.to_f64()).to_u64()).is_some())
startsWith/1:
    let s: u32 = vm.this_str(this_val, "startsWith")?
    vm.not_regexp(vm.arg(args, 0), "startsWith")?
    let p: u32 = vm.to_str(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    let at: u64 = std.num.clamp(vm.to_int(vm.arg(args, 1))?, 0.0, n.to_f64()).to_u64()
    let m: u64 = vm.h.str_len(p).to_u64()
    if at + m > n { return FALSE }
    vm.h.flatten(p)
    for i in 0..m { if vm.h.unit(s, at + i) != vm.h.unit(p, i) { return FALSE } }
    TRUE
endsWith/1:
    let s: u32 = vm.this_str(this_val, "endsWith")?
    vm.not_regexp(vm.arg(args, 0), "endsWith")?
    let p: u32 = vm.to_str(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    let end: u64 = if vm.arg(args, 1).is_undef() { n } else { std.num.clamp(vm.to_int(vm.arg(args, 1))?, 0.0, n.to_f64()).to_u64() }
    let m: u64 = vm.h.str_len(p).to_u64()
    if m > end { return FALSE }
    vm.h.flatten(p)
    for i in 0..m { if vm.h.unit(s, end - m + i) != vm.h.unit(p, i) { return FALSE } }
    TRUE
indexOf/1:
    let s: u32 = vm.this_str(this_val, "indexOf")?
    let p: u32 = vm.to_str(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    match vm.str_find(s, p, std.num.clamp(vm.to_int(vm.arg(args, 1))?, 0.0, n.to_f64()).to_u64()) { .Some(i) => Val.size(i), .None => Val.int(-1) }
lastIndexOf/1:
    let s: u32 = vm.this_str(this_val, "lastIndexOf")?
    let p: u32 = vm.to_str(vm.arg(args, 0))?
    let n: u64 = vm.h.str_len(s).to_u64()
    let x: f64 = vm.to_num(vm.arg(args, 1))?
    let limit: f64 = if x != x { n.to_f64() } else { std.num.clamp(x.trunc(), 0.0, n.to_f64()) }
    let best: Val = Val.int(-1)
    let from: u64 = 0
    while vm.str_find(s, p, from) is .Some(i) {
        if i.to_f64() > limit { break }
        best = Val.size(i)
        from = i + 1
    }
    best
slice/2:
    let s: u32 = vm.this_str(this_val, "slice")?
    let n: u64 = vm.h.str_len(s).to_u64()
    let a: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let b: u64 = vm.to_pos(vm.arg(args, 1), n, n)?
    Val.str_id(vm.h.substr(s, a, std.num.max(a, b)))
substring/2:
    let s: u32 = vm.this_str(this_val, "substring")?
    let n: f64 = vm.h.str_len(s).to_f64()
    let a: u64 = std.num.clamp(vm.to_int(vm.arg(args, 0))?, 0.0, n).to_u64()
    let b: u64 = if vm.arg(args, 1).is_undef() { n.to_u64() } else { std.num.clamp(vm.to_int(vm.arg(args, 1))?, 0.0, n).to_u64() }
    Val.str_id(vm.h.substr(s, std.num.min(a, b), std.num.max(a, b)))
substr/2:
    let s: u32 = vm.this_str(this_val, "substr")?
    let n: u64 = vm.h.str_len(s).to_u64()
    let a: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let len: f64 = if vm.arg(args, 1).is_undef() { n.to_f64() } else { std.num.max(vm.to_int(vm.arg(args, 1))?, 0.0) }
    Val.str_id(vm.h.substr(s, a, std.num.min(a.to_f64() + len, n.to_f64()).to_u64()))
toUpperCase/0: vm.change_case(this_val, true)?
toLowerCase/0: vm.change_case(this_val, false)?
toLocaleUpperCase/0: vm.change_case(this_val, true)?
toLocaleLowerCase/0: vm.change_case(this_val, false)?
trim/0:
    let s: u32 = vm.this_str(this_val, "trim")?
    let t: str = trim_js(vm.h.text(s), true, true)
    vm.h.str(t)
trimStart/0:
    let s: u32 = vm.this_str(this_val, "trimStart")?
    let t: str = trim_js(vm.h.text(s), true, false)
    vm.h.str(t)
trimEnd/0:
    let s: u32 = vm.this_str(this_val, "trimEnd")?
    let t: str = trim_js(vm.h.text(s), false, true)
    vm.h.str(t)
padStart/1: vm.pad(this_val, args, true)?
padEnd/1: vm.pad(this_val, args, false)?
repeat/1:
    let s: u32 = vm.this_str(this_val, "repeat")?
    let k: f64 = vm.to_int(vm.arg(args, 0))?
    if k < 0.0 || !k.is_finite() { fail vm.range_error("Invalid count value") }
    let n: u64 = vm.h.str_len(s).to_u64()
    if n == 0 || k == 0.0 { return vm.h.str("") }
    if k * n.to_f64() > MAX_STRING.to_f64() { fail vm.range_error("Invalid string length") }
    let wide: u64 = if vm.h.strs[s.to_u64()].wide { 2 } else { 1 }
    vm.need(k.to_u64() * n * wide)?
    let one: Vec<u16> = vm.h.units_of(s)
    let out: Vec<u16> = Vec.with_capacity(k.to_u64() * n)
    for _i in 0..k.to_u64() { out.append_copy(one) }
    Val.str_id(vm.h.str_units(out))
split/2:
    if this_val.is_nullish() { fail vm.type_error("String.prototype.split called on null or undefined") }
    let sep: Val = vm.arg(args, 0)
    let s: u32 = vm.this_str(this_val, "split")?
    let limit: u64 = if vm.arg(args, 1).is_undef() { 0xFFFF_FFFF } else { to_int32(vm.to_num(vm.arg(args, 1))?).to_u32().to_u64() }
    if sep.is_obj() && vm.h.objs[sep.id().to_u64()].cls == Cls.RegExp { return vm.regexp_split(sep, s, limit)? }
    let n: u64 = vm.h.str_len(s).to_u64()
    if limit == 0 { return vm.new_array([]) }
    if sep.is_undef() { return vm.new_array([Val.str_id(s)]) }
    let p: u32 = vm.to_str(sep)?
    vm.roots.push(Val.str_id(p))
    let m: u64 = vm.h.str_len(p).to_u64()
    let out: Vec<Val> = []
    if m == 0 {
        vm.need(std.num.min(n, limit) * 8)?
        for i in 0..std.num.min(n, limit) { out.push(Val.str_id(vm.h.substr(s, i, i + 1))) }
        return vm.new_array(out)
    }
    let from: u64 = 0
    while vm.str_find(s, p, from) is .Some(i) {
        out.push(Val.str_id(vm.h.substr(s, from, i)))
        if out.len() >= limit { return vm.new_array(out) }
        from = i + m
    }
    out.push(Val.str_id(vm.h.substr(s, from, n)))
    vm.new_array(out)
replace/2: vm.replace_str(this_val, args, false)?
replaceAll/2: vm.replace_str(this_val, args, true)?
match/1:
    let s: u32 = vm.this_str(this_val, "match")?
    let r: Val = vm.as_regexp(vm.arg(args, 0), "")?
    vm.regexp_match(r, s)?
matchAll/1:
    let s: u32 = vm.this_str(this_val, "matchAll")?
    let r: Val = vm.as_regexp(vm.arg(args, 0), "g")?
    vm.regexp_match_all(r, s)?
search/1:
    let s: u32 = vm.this_str(this_val, "search")?
    let r: Val = vm.as_regexp(vm.arg(args, 0), "")?
    vm.regexp_search(r, s)?
localeCompare/1:
    let s: u32 = vm.this_str(this_val, "localeCompare")?
    let t: u32 = vm.to_str(vm.arg(args, 0))?
    Val.int(vm.h.str_cmp(s, t).to_i64())
normalize/0:
    let s: u32 = vm.this_str(this_val, "normalize")?
    Val.str_id(s)
toString/0: vm.unwrap(this_val, .String, "String.prototype.toString")?
valueOf/0: vm.unwrap(this_val, .String, "String.prototype.valueOf")?
@@iterator/0:
    let s: u32 = vm.this_str(this_val, "[Symbol.iterator]")?
    vm.new_iterator(Val.str_id(s), 3, 0)
== Number
Number/1:
    let x: Val = UNDEF
    if args.n == 0 {
        x = Val.num(0.0)
    } else {
        let p: Val = vm.to_primitive(vm.arg(args, 0), 1)?
        x = Val.num(if p.is_bigint() { vm.h.bigint_to_f64(p.id()) } else { vm.to_num(p)? })
    }
    if args.new_target.is_undef() { return x }
    let id: u32 = vm.made(args, .Number, vm.r.number)?
    vm.h.objs[id.to_u64()].prim = x
    Val.obj_id(id)
isInteger/1:
    let v: Val = vm.arg(args, 0)
    Val.of_bool(v.is_num() && v.f().is_finite() && v.f().trunc() == v.f())
isSafeInteger/1:
    let v: Val = vm.arg(args, 0)
    Val.of_bool(v.is_num() && v.f().is_finite() && v.f().trunc() == v.f() && v.f().abs() <= 9007199254740991.0)
isFinite/1:
    let v: Val = vm.arg(args, 0)
    Val.of_bool(v.is_num() && v.f().is_finite())
isNaN/1:
    let v: Val = vm.arg(args, 0)
    Val.of_bool(v.is_num() && v.f() != v.f())
toString/1:
    let x: f64 = vm.unwrap(this_val, .Number, "Number.prototype.toString")?.f()
    let r: f64 = if vm.arg(args, 0).is_undef() { 10.0 } else { vm.to_int(vm.arg(args, 0))? }
    if r < 2.0 || r > 36.0 { fail vm.range_error("toString() radix must be between 2 and 36") }
    vm.h.str(if r == 10.0 { num_to_str(x) } else { radix_text(x, r.to_u32()) })
toLocaleString/0:
    let x: f64 = vm.unwrap(this_val, .Number, "Number.prototype.toLocaleString")?.f()
    if !x.is_finite() { return vm.h.str(num_to_str(x)) }
    let s: str = num_to_str((x.abs() * 1000.0).round() / 1000.0)
    let dot: u64 = s.find(".") ?? s.len()
    let out: str = if x < 0.0 { "-" } else { "" }
    for i in 0..dot {
        if i > 0 && (dot - i) % 3 == 0 { out.push(",") }
        out.push(s[i..i + 1])
    }
    out.push(s[dot..])
    vm.h.str(out)
valueOf/0: vm.unwrap(this_val, .Number, "Number.prototype.valueOf")?
toFixed/1:
    let x: f64 = vm.unwrap(this_val, .Number, "Number.prototype.toFixed")?.f()
    let d: f64 = vm.to_int(vm.arg(args, 0))?
    if d < 0.0 || d > 100.0 { fail vm.range_error("toFixed() digits argument must be between 0 and 100") }
    vm.h.str(if x != x || x.abs() >= 1e21 { num_to_str(x) } else { to_fixed(if x == 0.0 { 0.0 } else { x }, d.to_u64()) })
toPrecision/1:
    let x: f64 = vm.unwrap(this_val, .Number, "Number.prototype.toPrecision")?.f()
    if vm.arg(args, 0).is_undef() { return vm.h.str(num_to_str(x)) }
    let p: f64 = vm.to_int(vm.arg(args, 0))?
    if !x.is_finite() { return vm.h.str(num_to_str(x)) }
    if p < 1.0 || p > 100.0 { fail vm.range_error("toPrecision() argument must be between 1 and 100") }
    let count: u64 = p.to_u64()
    if x == 0.0 { return vm.h.str(to_fixed(0.0, count - 1)) }
    let (d, e) = significant(x.abs(), count)
    let sign: str = if x < 0.0 { "-" } else { "" }
    if e < -6 || e >= count.to_i64() {
        let m: str = if count > 1 { "${d[0..1]}.${d[1..]}" } else { d }
        return vm.h.str("$sign${m}e${if e < 0 { "-" } else { "+" }}${e.abs()}")
    }
    if e >= 0 {
        let whole: u64 = e.to_u64() + 1
        return vm.h.str(if whole == count { "$sign$d" } else { "$sign${d[0..whole]}.${d[whole..]}" })
    }
    let zeros: str = ""
    for _i in 0..(-e - 1) { zeros.push("0") }
    vm.h.str("${sign}0.$zeros$d")
toExponential/1:
    let x: f64 = vm.unwrap(this_val, .Number, "Number.prototype.toExponential")?.f()
    let p: f64 = vm.to_int(vm.arg(args, 0))?
    if !x.is_finite() { return vm.h.str(num_to_str(x)) }
    if p < 0.0 || p > 100.0 { fail vm.range_error("toExponential() argument must be between 0 and 100") }
    let pair: (str, i64) = ("0", 0)
    if x == 0.0 { for _i in 0..p.to_u64() { pair.0.push("0") } }
        else if vm.arg(args, 0).is_undef() {
            let s: (str, i64) = shortest_digits(x.abs())
            pair = (s.0, s.1 - 1)
        } else { pair = significant(x.abs(), p.to_u64() + 1) }
    let m: str = if pair.0.len() > 1 { "${pair.0[0..1]}.${pair.0[1..]}" } else { pair.0.clone() }
    vm.h.str("${if x < 0.0 { "-" } else { "" }}${m}e${if pair.1 < 0 { "-" } else { "+" }}${pair.1.abs()}")
== Math
abs/1: Val.num(vm.to_num(vm.arg(args, 0))?.abs())
floor/1: Val.num(vm.to_num(vm.arg(args, 0))?.floor())
ceil/1: Val.num(vm.to_num(vm.arg(args, 0))?.ceil())
trunc/1: Val.num(vm.to_num(vm.arg(args, 0))?.trunc())
round/1:
    let x: f64 = vm.to_num(vm.arg(args, 0))?
    // Half rounds toward positive infinity, and a tiny negative keeps its sign.
    if !x.is_finite() || x.trunc() == x { return Val.num(x) }
    let r: f64 = x.floor()
    let up: f64 = if x - r >= 0.5 { r + 1.0 } else { r }
    Val.num(if up == 0.0 && x < 0.0 { -0.0 } else { up })
sign/1:
    let x: f64 = vm.to_num(vm.arg(args, 0))?
    Val.num(if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x })
sqrt/1: Val.num(vm.to_num(vm.arg(args, 0))?.sqrt())
cbrt/1: Val.num(vm.to_num(vm.arg(args, 0))?.cbrt())
pow/2: Val.num(js_pow(vm.to_num(vm.arg(args, 0))?, vm.to_num(vm.arg(args, 1))?))
max/2:
    let best: f64 = -std.f64.INFINITY
    for i in 0..args.n { best = best.maximum(vm.to_num(vm.arg(args, i))?) }
    Val.num(best)
min/2:
    let best: f64 = std.f64.INFINITY
    for i in 0..args.n { best = best.minimum(vm.to_num(vm.arg(args, i))?) }
    Val.num(best)
random/0: Val.num(Host.random())
hypot/2:
    let sum: f64 = 0.0
    let inf: bool = false
    for i in 0..args.n {
        let x: f64 = vm.to_num(vm.arg(args, i))?
        if x.is_infinite() { inf = true }
        sum = if args.n == 2 && i == 1 { sum.sqrt().hypot(x) } else { sum + x * x }
    }
    Val.num(if inf { std.f64.INFINITY } else if args.n == 2 { sum } else { sum.sqrt() })
sin/1: Val.num(vm.to_num(vm.arg(args, 0))?.sin())
cos/1: Val.num(vm.to_num(vm.arg(args, 0))?.cos())
tan/1: Val.num(vm.to_num(vm.arg(args, 0))?.tan())
asin/1: Val.num(vm.to_num(vm.arg(args, 0))?.asin())
acos/1: Val.num(vm.to_num(vm.arg(args, 0))?.acos())
atan/1: Val.num(vm.to_num(vm.arg(args, 0))?.atan())
atan2/2: Val.num(vm.to_num(vm.arg(args, 0))?.atan2(vm.to_num(vm.arg(args, 1))?))
sinh/1: Val.num(vm.to_num(vm.arg(args, 0))?.sinh())
cosh/1: Val.num(vm.to_num(vm.arg(args, 0))?.cosh())
tanh/1: Val.num(vm.to_num(vm.arg(args, 0))?.tanh())
exp/1: Val.num(vm.to_num(vm.arg(args, 0))?.exp())
expm1/1: Val.num(vm.to_num(vm.arg(args, 0))?.expm1())
log/1: Val.num(vm.to_num(vm.arg(args, 0))?.ln())
log2/1: Val.num(vm.to_num(vm.arg(args, 0))?.log2())
log10/1: Val.num(vm.to_num(vm.arg(args, 0))?.log10())
log1p/1: Val.num(vm.to_num(vm.arg(args, 0))?.log1p())
fround/1: Val.num(vm.to_num(vm.arg(args, 0))?.to_f32().to_f64())
imul/2: Val.num(to_int32(vm.to_num(vm.arg(args, 0))?).wrapping_mul(to_int32(vm.to_num(vm.arg(args, 1))?)).to_f64())
clz32/1: Val.int(to_int32(vm.to_num(vm.arg(args, 0))?).to_u32().leading_zeros().to_i64())
== Map
newMap/0: vm.new_collection(args, .Map, vm.r.map, "set")?
newSet/0: vm.new_collection(args, .Set, vm.r.set, "add")?
newWeakMap/0: vm.new_collection(args, .WeakMap, vm.r.weak_map, "set")?
newWeakSet/0: vm.new_collection(args, .WeakSet, vm.r.weak_set, "add")?
get/1:
    let m: u64 = vm.collection(this_val, .Map, .WeakMap, "Map.prototype.get")?
    match vm.map_find(m, vm.arg(args, 0)) { .Some(i) => vm.h.maps.items[m].vals[i], .None => UNDEF }
set/2:
    let m: u64 = vm.collection(this_val, .Map, .WeakMap, "Map.prototype.set")?
    if vm.h.objs[this_val.id().to_u64()].cls == Cls.WeakMap && !vm.arg(args, 0).is_obj() && !vm.arg(args, 0).is_sym() { fail vm.type_error("Invalid value used as weak map key") }
    vm.map_put(m, vm.arg(args, 0), vm.arg(args, 1), true)
    this_val
add/1:
    let m: u64 = vm.collection(this_val, .Set, .WeakSet, "Set.prototype.add")?
    if vm.h.objs[this_val.id().to_u64()].cls == Cls.WeakSet && !vm.arg(args, 0).is_obj() && !vm.arg(args, 0).is_sym() { fail vm.type_error("Invalid value used in weak set") }
    vm.map_put(m, vm.arg(args, 0), UNDEF, false)
    this_val
hasInMap/1:
    let m: u64 = vm.collection(this_val, .Map, .WeakMap, "Map.prototype.has")?
    Val.of_bool(vm.map_find(m, vm.arg(args, 0)).is_some())
hasInSet/1:
    let m: u64 = vm.collection(this_val, .Set, .WeakSet, "Set.prototype.has")?
    Val.of_bool(vm.map_find(m, vm.arg(args, 0)).is_some())
deleteFromMap/1:
    let m: u64 = vm.collection(this_val, .Map, .WeakMap, "Map.prototype.delete")?
    Val.of_bool(vm.map_drop(m, vm.arg(args, 0)))
deleteFromSet/1:
    let m: u64 = vm.collection(this_val, .Set, .WeakSet, "Set.prototype.delete")?
    Val.of_bool(vm.map_drop(m, vm.arg(args, 0)))
clear/0:
    let m: u64 = vm.collection(this_val, .Map, .Set, "Map.prototype.clear")?
    // Entries become holes, so live iterators simply run past them.
    for i in 0..vm.h.maps.items[m].keys.len() { vm.h.maps.items[m].keys[i] = EMPTY }
    for i in 0..vm.h.maps.items[m].vals.len() { vm.h.maps.items[m].vals[i] = UNDEF }
    vm.h.maps.items[m].index = Map.new()
    vm.h.maps.items[m].live = 0
    UNDEF
get:size/0:
    let m: u64 = vm.collection(this_val, .Map, .Set, "get size")?
    Val.int(vm.h.maps.items[m].live.to_i64())
forEach/1:
    let m: u64 = vm.collection(this_val, .Map, .Set, "forEach")?
    let f: Val = vm.arg(args, 0)
    vm.need_fn(f)?
    let is_map: bool = vm.h.objs[this_val.id().to_u64()].cls == Cls.Map
    let i: u64 = 0
    while i < vm.h.maps.items[m].keys.len() {
        let k: Val = vm.h.maps.items[m].keys[i]
        if !k.is_empty() { let _ = vm.call(f, vm.arg(args, 1), [if is_map { vm.h.maps.items[m].vals[i] } else { k }, k, this_val])? }
        i += 1
    }
    UNDEF
entries/0:
    let _ = vm.collection(this_val, .Map, .Set, "entries")?
    vm.new_iterator(this_val, if vm.h.objs[this_val.id().to_u64()].cls == Cls.Map { 4 } else { 5 }, 2)
keys/0:
    let _ = vm.collection(this_val, .Map, .Set, "keys")?
    vm.new_iterator(this_val, if vm.h.objs[this_val.id().to_u64()].cls == Cls.Map { 4 } else { 5 }, 1)
values/0:
    let _ = vm.collection(this_val, .Map, .Set, "values")?
    vm.new_iterator(this_val, if vm.h.objs[this_val.id().to_u64()].cls == Cls.Map { 4 } else { 5 }, 0)
