/// RegExp objects over the matcher in `regex.blood`.
namespace marrow.js

/// Compiles (or reuses) a pattern. Object layout: `prim` = source, `elems` = [flags], `data` = program.
pub fn Vm.new_regexp(mut vm: Vm, source: u32, flags: u32) -> Val fails { Throw } {
    let f: str = vm.h.text(flags)
    for i in 0..f.len() {
        if !"dgimsuvy".contains(f[i..i + 1]) || f[i + 1..].contains(f[i..i + 1]) { fail vm.error(E_SYNTAX, "Invalid flags supplied to RegExp constructor '$f'") }
    }
    let shown: str = vm.h.text(source)
    let key: str = "$f/$shown"
    let prog: u32 = NONE
    if vm.regex_index.lookup(key) is .Some(i) { prog = i } else {
        let units: Vec<u16> = vm.h.units_of(source)
        let re: Regex = Regex.compile(units, f) catch { ReError { message } => fail vm.error(E_SYNTAX, "Invalid regular expression: /$shown/: $message") }
        vm.regexes.push(move re)
        prog = (vm.regexes.len() - 1).to_u32()
        vm.h.charge(units.len() * 32 + 256)
        vm.regex_index.insert(key, prog)
    }
    let id: u32 = vm.h.obj(.RegExp, vm.r.regexp)
    vm.h.objs[id.to_u64()].data = prog
    vm.h.objs[id.to_u64()].prim = Val.str_id(source)
    vm.h.objs[id.to_u64()].flags = O_SPARSE
    let flags_key: u32 = vm.h.atom_of("__flags")
    // Hidden behind a private symbol, so no script can see or change it.
    let _ = flags_key
    vm.h.put(id, vm.a.last_index, Val.int(0), F_WRITE)
    vm.h.put(id, sym_key(vm.regex_flags), Val.str_id(flags), 0)
    Val.obj_id(id)
}

pub fn Vm.re_flags(mut vm: Vm, r: Val) -> str {
    let (slot, _f) = vm.h.find(r.id(), sym_key(vm.regex_flags))
    if slot == NONE { return "" }
    let v: Val = vm.h.objs[r.id().to_u64()].slots[slot.to_u64()]
    vm.h.text(v.id())
}

pub fn Vm.as_regexp(mut vm: Vm, v: Val, flags: str) -> Val needs { Host } fails { Throw } {
    if v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.RegExp { return v }
    let s: u32 = if v.is_undef() { vm.h.str_bytes([]) } else { vm.to_str(v)? }
    vm.roots.push(Val.str_id(s))
    let f: Val = vm.keep(vm.h.str(flags))
    vm.keep(vm.new_regexp(s, f.id())?)
}

/// Finds the first match at or after `from` (or exactly there when sticky), as capture offsets.
pub fn Vm.re_find(mut vm: Vm, r: Val, s: Vec<u16>, from: u64, sticky: bool) -> Option<Vec<u32>> fails { Throw } {
    let p: u64 = vm.h.objs[r.id().to_u64()].data.to_u64()
    let at: u64 = from
    let left: u64 = std.num.min(vm.fuel, 50_000_000)
    let start: u64 = left
    let out: Option<Vec<u32>> = .None
    let spent: bool = false
    while at <= s.len() {
        let m: Option<Vec<u32>> = vm.regexes[p].match_at(s, at.to_u32(), mut left) catch {
            _ => {
                spent = true
                .None
            }
        }
        if m.is_some() || spent || sticky {
            out = m
            break
        }
        at += 1
    }
    vm.fuel -= std.num.min(start - left, vm.fuel)
    if spent { fail vm.error(E_RANGE, "Regular expression took too long") }
    out
}

/// RegExp.prototype.exec: advances `lastIndex` for global and sticky patterns.
pub fn Vm.re_exec(mut vm: Vm, r: Val, s: u32) -> Option<Vec<u32>> needs { Host } fails { Throw } {
    let f: str = vm.re_flags(r)
    let sticky: bool = f.contains("y")
    let moves: bool = sticky || f.contains("g")
    let last: Val = vm.get_name(r, vm.a.last_index)?
    let from: f64 = if moves { std.num.max(vm.to_int(last)?, 0.0) } else { 0.0 }
    let units: Vec<u16> = vm.h.units_of(s)
    if from > units.len().to_f64() {
        vm.set_name(r, vm.a.last_index, Val.int(0))?
        return .None
    }
    let m: Option<Vec<u32>> = vm.re_find(r, units, from.to_u64(), sticky)?
    if moves { vm.set_name(r, vm.a.last_index, if m is .Some(c) { Val.int(c[1].to_i64()) } else { Val.int(0) })? }
    m
}

pub fn Vm.capture_val(mut vm: Vm, s: u32, c: Vec<u32>, g: u64) -> Val {
    if c[g * 2] == RE_NONE || c[g * 2 + 1] == RE_NONE { UNDEF } else { Val.str_id(vm.h.substr(s, c[g * 2].to_u64(), c[g * 2 + 1].to_u64())) }
}

/// The `groups` object, or undefined when the pattern names none.
pub fn Vm.named_groups(mut vm: Vm, r: Val, s: u32, c: Vec<u32>) -> Val {
    let names: Vec<(str, u32)> = vm.regexes[vm.h.objs[r.id().to_u64()].data.to_u64()].names.clone()
    if names.is_empty() { return UNDEF }
    let g: u32 = vm.h.obj(.Plain, NONE)
    vm.roots.push(Val.obj_id(g))
    for n in names {
        let v: Val = vm.capture_val(s, c, n.1.to_u64())
        let k: u32 = vm.h.atom_of(n.0)
        vm.h.put(g, k, v, F_ALL)
    }
    Val.obj_id(g)
}

pub fn Vm.match_array(mut vm: Vm, r: Val, s: u32, c: Vec<u32>) -> Val {
    let items: Vec<Val> = []
    for g in 0..c.len() / 2 { items.push(vm.capture_val(s, c, g)) }
    let out: Val = vm.new_array(items)
    vm.roots.push(out)
    vm.h.put(out.id(), vm.a.index, Val.int(c[0].to_i64()), F_ALL)
    vm.h.put(out.id(), vm.a.input, Val.str_id(s), F_ALL)
    let groups: Val = vm.named_groups(r, s, c)
    vm.h.put(out.id(), vm.a.groups, groups, F_ALL)
    out
}

/// Where to look after an empty match at `at`.
pub fn Vm.advance(vm: Vm, r: Val, units: Vec<u16>, at: u64) -> u64 {
    let unicode: bool = vm.regexes[vm.h.objs[r.id().to_u64()].data.to_u64()].unicode
    if unicode && at + 1 < units.len() && units[at] >= 0xD800 && units[at] < 0xDC00 && units[at + 1] >= 0xDC00 && units[at + 1] < 0xE000 { at + 2 } else { at + 1 }
}

/// Every match from the start, as `g` semantics want.
pub fn Vm.all_matches(mut vm: Vm, r: Val, s: u32, limit: u64) -> Vec<Vec<u32>> fails { Throw } {
    let units: Vec<u16> = vm.h.units_of(s)
    let sticky: bool = vm.re_flags(r).contains("y")
    let out: Vec<Vec<u32>> = []
    let at: u64 = 0
    while at <= units.len() && out.len() < limit {
        let .Some(c) = vm.re_find(r, units, at, sticky)? else { break }
        at = if c[1] == c[0] { vm.advance(r, units, c[1].to_u64()) } else { c[1].to_u64() }
        out.push(c)
        vm.burn(16)?
    }
    out
}

pub fn Vm.regexp_match(mut vm: Vm, r: Val, s: u32) -> Val needs { Host } fails { Throw } {
    if !vm.re_flags(r).contains("g") {
        let .Some(c) = vm.re_exec(r, s)? else { return NULL }
        return vm.match_array(r, s, c)
    }
    vm.set_name(r, vm.a.last_index, Val.int(0))?
    let out: Vec<Val> = []
    for c in vm.all_matches(r, s, std.u64.MAX)? { out.push(vm.capture_val(s, c, 0)) }
    if out.is_empty() { NULL } else { vm.new_array(out) }
}

pub fn Vm.regexp_match_all(mut vm: Vm, r: Val, s: u32) -> Val needs { Host } fails { Throw } {
    if !vm.re_flags(r).contains("g") { fail vm.type_error("String.prototype.matchAll called with a non-global RegExp argument") }
    let list: Val = vm.keep(vm.new_array([]))
    for c in vm.all_matches(r, s, std.u64.MAX)? {
        let keep: u64 = vm.roots.len()
        let m: Val = vm.match_array(r, s, c)
        vm.h.charge(8)
        vm.h.objs[list.id().to_u64()].elems.push(m)
        vm.roots.truncate(keep)
    }
    vm.new_iterator(list, 0, 0)
}

pub fn Vm.regexp_search(mut vm: Vm, r: Val, s: u32) -> Val needs { Host } fails { Throw } {
    let units: Vec<u16> = vm.h.units_of(s)
    let sticky: bool = vm.re_flags(r).contains("y")
    match vm.re_find(r, units, 0, sticky)? { .Some(c) => Val.int(c[0].to_i64()), .None => Val.int(-1) }
}

pub fn Vm.regexp_split(mut vm: Vm, r: Val, s: u32, limit: u64) -> Val needs { Host } fails { Throw } {
    let units: Vec<u16> = vm.h.units_of(s)
    let out: Val = vm.keep(vm.new_array([]))
    let at: u64 = out.id().to_u64()
    if limit == 0 { return out }
    if units.is_empty() {
        if vm.re_find(r, units, 0, true)?.is_none() { vm.h.objs[at].elems.push(Val.str_id(s)) }
        return out
    }
    let last: u64 = 0
    let from: u64 = 0
    while from < units.len() {
        let .Some(c) = vm.re_find(r, units, from, false)? else { break }
        let end: u64 = c[1].to_u64()
        if c[0].to_u64() >= units.len() { break }
        // An empty match right where the last piece ended splits nothing.
        if end == last || (c[0] == c[1] && c[0].to_u64() == last) {
            from = vm.advance(r, units, from)
            continue
        }
        let piece: u32 = vm.h.substr(s, last, c[0].to_u64())
        vm.h.objs[at].elems.push(Val.str_id(piece))
        if vm.h.objs[at].elems.len() >= limit { return out }
        for g in 1..c.len() / 2 {
            let v: Val = vm.capture_val(s, c, g)
            vm.h.objs[at].elems.push(v)
            if vm.h.objs[at].elems.len() >= limit { return out }
        }
        last = end
        from = if c[0] == c[1] { vm.advance(r, units, end) } else { end }
        vm.burn(16)?
    }
    let tail: u32 = vm.h.substr(s, last, units.len())
    vm.h.objs[at].elems.push(Val.str_id(tail))
    out
}

pub fn Vm.regexp_replace(mut vm: Vm, r: Val, s: u32, by: Val, all: bool) -> Val needs { Host } fails { Throw } {
    let global: bool = vm.re_flags(r).contains("g")
    if all && !global { fail vm.type_error("replaceAll must be called with a global RegExp") }
    let by_fn: bool = vm.callable(by)
    let template: Val = if by_fn { by } else { vm.keep(Val.str_id(vm.to_str(by)?)) }
    let found: Vec<Vec<u32>> = []
    if global {
        vm.set_name(r, vm.a.last_index, Val.int(0))?
        found = vm.all_matches(r, s, std.u64.MAX)?
    } else if vm.re_exec(r, s)? is .Some(c) { found.push(c.clone()) }
    let acc: Val = vm.h.str("")
    let last: u64 = 0
    for c in found {
        let keep: u64 = vm.roots.len()
        vm.roots.push(acc)
        let groups: Vec<Val> = []
        for g in 1..c.len() / 2 { groups.push(vm.keep(vm.capture_val(s, c, g))) }
        let names: Val = vm.named_groups(r, s, c)
        let whole: Val = vm.keep(vm.capture_val(s, c, 0))
        let piece: u32 = if by_fn {
            let call: Vec<Val> = [whole]
            call.append_copy(groups)
            call.push(Val.int(c[0].to_i64()))
            call.push(Val.str_id(s))
            if !names.is_undef() { call.push(names) }
            let v: Val = vm.call(by, UNDEF, call)?
            vm.to_str(v)?
        } else { vm.expand_template(template.id(), s, c[0].to_u64(), (c[1] - c[0]).to_u64(), groups, names)? }
        vm.roots.push(Val.str_id(piece))
        let lead: u32 = vm.h.substr(s, last, c[0].to_u64())
        acc = vm.keep(vm.join(acc.id(), lead)?)
        acc = vm.join(acc.id(), piece)?
        vm.roots.truncate(keep)
        last = c[1].to_u64()
    }
    vm.roots.push(acc)
    let tail: u32 = vm.h.substr(s, last, vm.h.str_len(s).to_u64())
    vm.join(acc.id(), tail)?
}

pub fn Vm.re_flag(mut vm: Vm, v: Val, flag: str) -> Val fails { Throw } {
    if v.is_obj() && v.id() == vm.r.regexp { return UNDEF }
    let _ = vm.need_cls(v, .RegExp, "RegExp.prototype flag getter")?
    Val.of_bool(vm.re_flags(v).contains(flag))
}
== Regexp
RegExp/2:
    let p: Val = vm.arg(args, 0)
    let f: Val = vm.arg(args, 1)
    let is_re: bool = p.is_obj() && vm.h.objs[p.id().to_u64()].cls == Cls.RegExp
    if is_re && args.new_target.is_undef() && f.is_undef() { return p }
    let source: u32 = if is_re { vm.h.objs[p.id().to_u64()].prim.id() } else if p.is_undef() { vm.h.str_bytes([]) } else { vm.to_str(p)? }
    vm.roots.push(Val.str_id(source))
    let flags: Val = if f.is_undef() {
        let own: str = if is_re { vm.re_flags(p) } else { "" }
        vm.h.str(own)
    } else { Val.str_id(vm.to_str(f)?) }
    vm.roots.push(flags)
    let r: Val = vm.new_regexp(source, flags.id())?
    if args.new_target.is_obj() { vm.h.objs[r.id().to_u64()].proto = vm.proto_for(args.new_target, vm.r.regexp)? }
    r
exec/1:
    let _ = vm.need_cls(this_val, .RegExp, "RegExp.prototype.exec")?
    let s: u32 = vm.to_str(vm.arg(args, 0))?
    vm.roots.push(Val.str_id(s))
    let .Some(c) = vm.re_exec(this_val, s)? else { return NULL }
    vm.match_array(this_val, s, c)
test/1:
    let _ = vm.need_cls(this_val, .RegExp, "RegExp.prototype.test")?
    let s: u32 = vm.to_str(vm.arg(args, 0))?
    vm.roots.push(Val.str_id(s))
    Val.of_bool(vm.re_exec(this_val, s)?.is_some())
toString/0:
    let src: Val = vm.get_str(this_val, "source")?
    let a: str = vm.to_text(src)?
    let fl: Val = vm.get_str(this_val, "flags")?
    let b: str = vm.to_text(fl)?
    vm.h.str("/$a/$b")
get:source/0:
    if this_val.is_obj() && this_val.id() == vm.r.regexp { return vm.h.str("(?:)") }
    let _ = vm.need_cls(this_val, .RegExp, "RegExp.prototype.source")?
    let src: str = vm.h.text(vm.h.objs[this_val.id().to_u64()].prim.id())
    if src.is_empty() { return vm.h.str("(?:)") }
    let out: str = ""
    let in_class: bool = false
    let i: u64 = 0
    let b: Vec<u8> = std.bytes.of_str(src)
    let r: Vec<u8> = []
    while i < b.len() {
        if b[i] == '\\' && i + 1 < b.len() {
            r.push(b[i])
            i += 1
        } else if b[i] == '[' { in_class = true } else if b[i] == ']' { in_class = false }
            else if b[i] == '/' && !in_class { r.push('\\') }
        if b[i] == '\n' { r.push_str("\\n") } else { r.push(b[i]) }
        i += 1
    }
    out = std.text.from_utf8_lossy(r)
    vm.h.str(out)
get:flags/0:
    let _ = vm.need_cls(this_val, .RegExp, "RegExp.prototype.flags")?
    let f: str = vm.re_flags(this_val)
    let out: str = ""
    for c in ["d", "g", "i", "m", "s", "u", "v", "y"] { if f.contains(c) { out.push(c) } }
    vm.h.str(out)
get:global/0: vm.re_flag(this_val, "g")?
get:ignoreCase/0: vm.re_flag(this_val, "i")?
get:multiline/0: vm.re_flag(this_val, "m")?
get:dotAll/0: vm.re_flag(this_val, "s")?
get:unicode/0: vm.re_flag(this_val, "u")?
get:sticky/0: vm.re_flag(this_val, "y")?
get:hasIndices/0: vm.re_flag(this_val, "d")?
