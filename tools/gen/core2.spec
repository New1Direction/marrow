/// Object.prototype, Function.prototype, errors, symbols, generators, Reflect, Proxy and globals.
namespace marrow.js

/// `Object.prototype.toString`'s tag.
pub fn Vm.class_tag(mut vm: Vm, v: Val) -> str needs { Host } fails { Throw } {
    if v.is_undef() { return "[object Undefined]" }
    if v.same(NULL) { return "[object Null]" }
    let o: u32 = vm.to_object(v)?
    vm.roots.push(Val.obj_id(o))
    let builtin: str = match vm.h.objs[o.to_u64()].cls {
        .Array => "Array", .Function | .Native | .Bound => "Function", .Error => "Error", .Boolean => "Boolean",
        .Number => "Number", .String => "String", .Date => "Date", .RegExp => "RegExp", .Arguments => "Arguments", _ => "Object",
    }
    let tag: Val = vm.get_key(Val.obj_id(o), vm.a.sym_to_string_tag)?
    let shown: str = if tag.is_str() { vm.h.text(tag.id()) } else { builtin }
    "[object $shown]"
}

// ---- Proxy ----

/// `(handler, target, trap)`; the trap is undefined when the handler has none.
pub fn Vm.trap(mut vm: Vm, id: u32, name: str) -> (Val, Val, Val) needs { Host } fails { Throw } {
    let target: Val = vm.h.objs[id.to_u64()].prim
    if !target.is_obj() { fail vm.type_error("Cannot perform '$name' on a proxy that has been revoked") }
    let handler: Val = vm.h.objs[id.to_u64()].slots[0]
    let f: Val = vm.get_str(handler, name)?
    if !f.is_nullish() { vm.need_fn(f)? }
    (handler, target, if f.is_nullish() { UNDEF } else { f })
}

/// Whether an object accepts new properties, asking a proxy's handler.
pub fn Vm.extensible(mut vm: Vm, id: u32) -> bool needs { Host } fails { Throw } {
    if vm.h.objs[id.to_u64()].cls != Cls.Proxy { return vm.h.objs[id.to_u64()].flags & O_FROZEN_EXT == 0 }
    let (h, t, f) = vm.trap(id, "isExtensible")?
    let real: bool = vm.extensible(t.id())?
    if f.is_undef() { return real }
    let v: Val = vm.call(f, h, [t])?
    if vm.truthy(v) != real { fail vm.type_error("'isExtensible' on proxy: trap result does not reflect extensibility of proxy target") }
    real
}

/// [[PreventExtensions]].
pub fn Vm.prevent(mut vm: Vm, id: u32) -> bool needs { Host } fails { Throw } {
    if vm.h.objs[id.to_u64()].cls != Cls.Proxy {
        vm.lock(id, 1)?
        return true
    }
    let (h, t, f) = vm.trap(id, "preventExtensions")?
    if f.is_undef() { return vm.prevent(t.id())? }
    let v: Val = vm.call(f, h, [t])?
    if !vm.truthy(v) { return false }
    if vm.extensible(t.id())? { fail vm.type_error("'preventExtensions' on proxy: trap returned truish but the proxy target is extensible") }
    true
}

/// [[SetPrototypeOf]].
pub fn Vm.change_proto(mut vm: Vm, id: u32, p: Val) -> bool needs { Host } fails { Throw } {
    if vm.h.objs[id.to_u64()].cls != Cls.Proxy { return vm.set_proto(id, if p.is_obj() { p.id() } else { NONE }) }
    let (h, t, f) = vm.trap(id, "setPrototypeOf")?
    if f.is_undef() { return vm.change_proto(t.id(), p)? }
    let v: Val = vm.call(f, h, [t, p])?
    if !vm.truthy(v) { return false }
    if !vm.extensible(t.id())? {
        let now: u32 = vm.proto_through(t.id())?
        if (if p.is_obj() { p.id() } else { NONE }) != now { fail vm.type_error("'setPrototypeOf' on proxy: trap returned truish for a non-extensible target") }
    }
    true
}

/// The target's own property as the invariant checks see it.
pub fn Vm.target_prop(mut vm: Vm, t: Val, k: Key) -> Prop needs { Host } fails { Throw } {
    if vm.h.objs[t.id().to_u64()].cls != Cls.Proxy { return vm.own(t.id(), k) }
    let d: Val = vm.proxy_descriptor(t.id(), k)?
    if !d.is_obj() { return ABSENT }
    vm.roots.push(d)
    let x: Desc = vm.to_desc(d)?
    let flags: u8 = (if x.writable == 1 { F_WRITE } else { 0 }) | (if x.enumerable == 1 { F_ENUM } else { 0 }) | (if x.configurable == 1 { F_CONFIG } else { 0 })
    Prop { kind: if x.get.is_empty() && x.set.is_empty() { 1 } else { 0 }, flags, val: x.value }
}

pub fn Vm.proxy_get(mut vm: Vm, id: u32, k: Key, receiver: Val) -> Val needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "get")?
    if f.is_undef() { return vm.get_from(t.id(), k, receiver)? }
    let kv: Val = vm.key_to_val(k)
    let v: Val = vm.call(f, h, [t, kv, receiver])?
    let p: Prop = if vm.h.objs[t.id().to_u64()].cls == Cls.Proxy { ABSENT } else { vm.own(t.id(), k) }
    if p.kind == 1 && p.flags & (F_CONFIG | F_WRITE) == 0 && !vm.same_value(v, p.val, true) {
        fail vm.type_error("'get' on proxy: property is a read-only and non-configurable data property but the proxy returned a different value")
    }
    if p.kind == 2 && p.flags & F_CONFIG == 0 && vm.h.objs[p.val.id().to_u64()].slots[0].is_undef() && !v.is_undef() {
        fail vm.type_error("'get' on proxy: property is a non-configurable accessor property without a getter but the trap returned a value")
    }
    v
}

pub fn Vm.proxy_has(mut vm: Vm, id: u32, k: Key) -> bool needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "has")?
    if f.is_undef() { return vm.has(t.id(), k)? }
    let kv: Val = vm.key_to_val(k)
    let v: Val = vm.call(f, h, [t, kv])?
    let yes: bool = vm.truthy(v)
    if !yes {
        let p: Prop = vm.target_prop(t, k)?
        if p.kind != 0 && (p.flags & F_CONFIG == 0 || !vm.extensible(t.id())?) { fail vm.type_error("'has' on proxy: trap returned falsish for a property the target cannot lose") }
    }
    yes
}

pub fn Vm.proxy_set(mut vm: Vm, id: u32, k: Key, v: Val, receiver: Val) -> bool needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "set")?
    if f.is_undef() { return vm.set_from(t.id(), k, v, receiver, false)? }
    let kv: Val = vm.key_to_val(k)
    let r: Val = vm.call(f, h, [t, kv, v, receiver])?
    if !vm.truthy(r) { return false }
    let p: Prop = vm.target_prop(t, k)?
    if p.kind == 1 && p.flags & (F_CONFIG | F_WRITE) == 0 && !vm.same_value(v, p.val, true) { fail vm.type_error("'set' on proxy: trap returned truish for a read-only property with a different value") }
    if p.kind == 2 && p.flags & F_CONFIG == 0 && vm.h.objs[p.val.id().to_u64()].slots[1].is_undef() { fail vm.type_error("'set' on proxy: trap returned truish for an accessor property without a setter") }
    true
}

pub fn Vm.proxy_delete(mut vm: Vm, id: u32, k: Key) -> bool needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "deleteProperty")?
    if f.is_undef() { return vm.delete(t.id(), k)? }
    let kv: Val = vm.key_to_val(k)
    let r: Val = vm.call(f, h, [t, kv])?
    if !vm.truthy(r) { return false }
    let p: Prop = vm.target_prop(t, k)?
    if p.kind != 0 && (p.flags & F_CONFIG == 0 || !vm.extensible(t.id())?) { fail vm.type_error("'deleteProperty' on proxy: trap returned truish for a property the target cannot lose") }
    true
}

pub fn Vm.proxy_define(mut vm: Vm, id: u32, k: Key, v: Val, flags: u8) -> bool needs { Host } fails { Throw } {
    let kind: u8 = if flags & F_ACCESSOR != 0 { 2 } else { 1 }
    let d: Val = vm.keep(vm.from_prop(Prop { kind, flags, val: v }))
    vm.proxy_define_desc(id, k, d)?
}

pub fn Vm.proxy_define_desc(mut vm: Vm, id: u32, k: Key, d: Val) -> bool needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "defineProperty")?
    if f.is_undef() { return vm.define_from(t.id(), k, d)? }
    let kv: Val = vm.key_to_val(k)
    let r: Val = vm.call(f, h, [t, kv, d])?
    if !vm.truthy(r) { return false }
    let p: Prop = vm.target_prop(t, k)?
    let want: Desc = vm.to_desc(d)?
    if p.kind == 0 {
        if !vm.extensible(t.id())? || want.configurable == 0 { fail vm.type_error("'defineProperty' on proxy: trap returned truish for adding a property the target cannot hold") }
    } else {
        if want.configurable == 0 && p.flags & F_CONFIG != 0 { fail vm.type_error("'defineProperty' on proxy: trap returned truish for a non-configurable property that is configurable in the target") }
        if p.kind == 1 && p.flags & F_CONFIG == 0 && p.flags & F_WRITE != 0 && want.writable == 0 { fail vm.type_error("'defineProperty' on proxy: trap returned truish for a non-writable property that is writable in the target") }
        if p.flags & F_CONFIG == 0 && ((want.enumerable != 2 && (want.enumerable == 1) != (p.flags & F_ENUM != 0)) || want.configurable == 1
            || (p.kind == 1 && p.flags & F_WRITE == 0 && !want.value.is_empty() && !vm.same_value(want.value, p.val, true))) { fail vm.type_error("'defineProperty' on proxy: trap returned truish for an incompatible property descriptor") }
    }
    true
}

pub fn Vm.proxy_descriptor(mut vm: Vm, id: u32, k: Key) -> Val needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "getOwnPropertyDescriptor")?
    if f.is_undef() { return vm.own_desc(t.id(), k)? }
    let kv: Val = vm.key_to_val(k)
    let d: Val = vm.keep(vm.call(f, h, [t, kv])?)
    let mine: Prop = vm.target_prop(t, k)?
    if d.is_undef() {
        if mine.kind != 0 && (mine.flags & F_CONFIG == 0 || !vm.extensible(t.id())?) { fail vm.type_error("'getOwnPropertyDescriptor' on proxy: trap returned undefined for a property the target cannot lose") }
        return d
    }
    if !d.is_obj() { fail vm.type_error("'getOwnPropertyDescriptor' on proxy: trap returned neither object nor undefined") }
    let parsed: Desc = vm.to_desc(d)?
    if mine.kind == 0 && !vm.extensible(t.id())? { fail vm.type_error("'getOwnPropertyDescriptor' on proxy: trap returned a descriptor for a property a non-extensible target lacks") }
    if parsed.configurable != 1 && (mine.kind == 0 || mine.flags & F_CONFIG != 0 || (parsed.writable == 0 && mine.kind == 1 && mine.flags & F_WRITE != 0)) { fail vm.type_error("'getOwnPropertyDescriptor' on proxy: trap reported non-configurability for a property which is configurable in the target") }
    if mine.kind != 0 && mine.flags & F_CONFIG == 0 && (parsed.configurable == 1 || (parsed.enumerable == 1) != (mine.flags & F_ENUM != 0)) { fail vm.type_error("'getOwnPropertyDescriptor' on proxy: trap returned an incompatible descriptor") }
    let flags: u8 = (if parsed.writable == 1 { F_WRITE } else { 0 }) | (if parsed.enumerable == 1 { F_ENUM } else { 0 }) | (if parsed.configurable == 1 { F_CONFIG } else { 0 })
    if parsed.get.is_empty() && parsed.set.is_empty() {
        return vm.from_prop(Prop { kind: 1, flags, val: if parsed.value.is_empty() { UNDEF } else { parsed.value } })
    }
    d
}

pub fn Vm.proxy_keys(mut vm: Vm, id: u32) -> Vec<Key> needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "ownKeys")?
    if f.is_undef() { return vm.own_keys(t.id())? }
    let r: Val = vm.keep(vm.call(f, h, [t])?)
    let out: Vec<Key> = []
    for v in vm.list_of(r)? {
        if !v.is_str() && !v.is_sym() { fail vm.type_error("proxy ownKeys must return only strings and symbols") }
        let k: Key = vm.to_key(v)?
        for o in out { if o.idx == k.idx && o.id == k.id { fail vm.type_error("'ownKeys' on proxy: trap returned duplicate entries") } }
        out.push(k)
    }
    let open: bool = vm.extensible(t.id())?
    let real: Vec<Key> = vm.own_keys(t.id())?
    for k in real {
        let listed: bool = false
        for o in out { if o.idx == k.idx && o.id == k.id { listed = true } }
        if !listed && (!open || vm.target_prop(t, k)?.flags & F_CONFIG == 0) { fail vm.type_error("'ownKeys' on proxy: trap result did not include a key the target cannot lose") }
    }
    if !open && out.len() != real.len() { fail vm.type_error("'ownKeys' on proxy: trap returned extra keys but proxy target is non-extensible") }
    out
}

pub fn Vm.proxy_proto(mut vm: Vm, id: u32) -> Val needs { Host } fails { Throw } {
    let (h, t, f) = vm.trap(id, "getPrototypeOf")?
    if !f.is_undef() {
        let v: Val = vm.call(f, h, [t])?
        if !v.is_obj() && !v.same(NULL) { fail vm.type_error("'getPrototypeOf' on proxy: trap returned neither object nor null") }
        if !vm.extensible(t.id())? && vm.proto_through(t.id())? != (if v.is_obj() { v.id() } else { NONE }) { fail vm.type_error("'getPrototypeOf' on proxy: proxy target is non-extensible but the trap did not return its actual prototype") }
        return v
    }
    let p: u32 = vm.proto_through(t.id())?
    if p == NONE { NULL } else { Val.obj_id(p) }
}

pub fn Vm.proxy_call(mut vm: Vm, id: u32, this_val: Val, args: Vec<Val>, new_target: Val) -> Val needs { Host } fails { Throw } {
    let building: bool = !new_target.is_undef()
    let (h, t, f) = vm.trap(id, if building { "construct" } else { "apply" })?
    let me: Val = Val.obj_id(id)
    let nt: Val = if new_target.same(me) { t } else { new_target }
    if f.is_undef() { return if building { vm.construct(t, args, nt)? } else { vm.call(t, this_val, args)? } }
    let list: Val = vm.keep(vm.new_array(args.clone()))
    let r: Val = vm.call(f, h, if building { [t, list, new_target] } else { [t, this_val, list] })?
    if building && !r.is_obj() { fail vm.type_error("proxy [[Construct]] must return an object") }
    r
}

/// The value of `this` for a primitive wrapper method.
pub fn Vm.unwrap(mut vm: Vm, v: Val, cls: Cls, what: str) -> Val fails { Throw } {
    if v.is_obj() && vm.h.objs[v.id().to_u64()].cls == cls { return vm.h.objs[v.id().to_u64()].prim }
    let ok: bool = match cls { .Symbol => v.is_sym(), .Boolean => v.is_bool(), .Number => v.is_num(), .BigInt => v.is_bigint(), .String => v.is_str(), _ => false }
    if !ok { fail vm.type_error("$what requires that 'this' be a primitive of its own type") }
    v
}

const HEX: str = "0123456789ABCDEF"

/// encodeURI and friends: escapes every UTF-8 byte whose ASCII character is not in `keep`.
pub fn Vm.encode_uri(mut vm: Vm, v: Val, keep: str) -> Val needs { Host } fails { Throw } {
    let id: u32 = vm.to_str(v)?
    let units: Vec<u16> = vm.h.units_of(id)
    for i in 0..units.len() {
        let u: u16 = units[i]
        let bad: bool = if u >= 0xD800 && u < 0xDC00 { i + 1 >= units.len() || units[i + 1] < 0xDC00 || units[i + 1] >= 0xE000 }
            else { u >= 0xDC00 && u < 0xE000 && (i == 0 || units[i - 1] < 0xD800 || units[i - 1] >= 0xDC00) }
        if bad { fail vm.error(E_URI, "URI malformed") }
    }
    let text: str = vm.h.text(id)
    let out: str = ""
    let bytes: [u8] = text
    for i in 0..bytes.len() {
        let c: u8 = bytes[i]
        let plain: bool = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
        if plain || (c < 0x80 && keep.contains(text[i..i + 1])) { out.push(text[i..i + 1]) } else {
            out.push("%")
            out.push(HEX[(c >> 4).to_u64()..(c >> 4).to_u64() + 1])
            out.push(HEX[(c & 15).to_u64()..(c & 15).to_u64() + 1])
        }
    }
    vm.h.str(out)
}

pub fn Vm.decode_uri(mut vm: Vm, v: Val, reserved: str) -> Val needs { Host } fails { Throw } {
    let text: str = vm.to_text(v)?
    let s: [u8] = text
    let out: Vec<u8> = []
    let i: u64 = 0
    while i < s.len() {
        if s[i] != '%' {
            out.push(s[i])
            i += 1
            continue
        }
        let start: u64 = i
        let seq: Vec<u8> = []
        let need: u64 = 1
        while seq.len() < need {
            if i + 2 >= s.len() + 0 && i + 2 > s.len() - 1 || s[i] != '%' { fail vm.error(E_URI, "URI malformed") }
            let .Some(hi) = hex_digit(s[i + 1]) else { fail vm.error(E_URI, "URI malformed") }
            let .Some(lo) = hex_digit(s[i + 2]) else { fail vm.error(E_URI, "URI malformed") }
            let b: u8 = (hi * 16 + lo).to_u8()
            if seq.len() == 0 { need = if b < 0x80 { 1 } else if b >= 0xC2 && b < 0xE0 { 2 } else if b >= 0xE0 && b < 0xF0 { 3 } else if b >= 0xF0 && b < 0xF5 { 4 } else { 9 } }
            if need == 9 { fail vm.error(E_URI, "URI malformed") }
            seq.push(b)
            i += 3
            if seq.len() < need && i >= s.len() { fail vm.error(E_URI, "URI malformed") }
        }
        if !std.bytes.is_valid_utf8(seq) { fail vm.error(E_URI, "URI malformed") }
        if need == 1 && reserved.contains(std.text.from_utf8_lossy(seq)) { out.append_copy(s[start..i].to_vec()) } else { out.append_copy(seq) }
    }
    Val.str_id(vm.h.str_bytes(out))
}
== Object_proto
hasOwnProperty/1:
    let k: Key = vm.to_key(vm.arg(args, 0))?
    let o: u32 = vm.to_object(this_val)?
    let d: Val = vm.own_desc(o, k)?
    Val.of_bool(!d.is_undef())
isPrototypeOf/1:
    let v: Val = vm.arg(args, 0)
    if !v.is_obj() { return FALSE }
    let me: u32 = vm.to_object(this_val)?
    let p: u32 = vm.proto_through(v.id())?
    while p != NONE {
        if p == me { return TRUE }
        p = vm.proto_through(p)?
    }
    FALSE
propertyIsEnumerable/1:
    let k: Key = vm.to_key(vm.arg(args, 0))?
    let o: u32 = vm.to_object(this_val)?
    Val.of_bool(vm.enumerable(o, k)?)
toString/0:
    let s: str = vm.class_tag(this_val)?
    vm.h.str(s)
toLocaleString/0:
    let f: Val = vm.get_name(this_val, vm.a.to_string)?
    vm.call(f, this_val, [])?
valueOf/0: Val.obj_id(vm.to_object(this_val)?)
get:__proto__/0:
    let o: u32 = vm.to_object(this_val)?
    let p: u32 = vm.proto_through(o)?
    if p == NONE { NULL } else { Val.obj_id(p) }
__setProto/1:
    let p: Val = vm.arg(args, 0)
    if this_val.is_obj() && (p.is_obj() || p.same(NULL)) {
        if !vm.change_proto(this_val.id(), p)? { fail vm.type_error("Cyclic __proto__ value") }
    }
    UNDEF
__defineGetter__/2:
    let k: Key = vm.to_key(vm.arg(args, 0))?
    let o: u32 = vm.to_object(this_val)?
    vm.define_accessor(o, k, vm.arg(args, 1), false, F_ALL)?
    UNDEF
__defineSetter__/2:
    let k: Key = vm.to_key(vm.arg(args, 0))?
    let o: u32 = vm.to_object(this_val)?
    vm.define_accessor(o, k, vm.arg(args, 1), true, F_ALL)?
    UNDEF
== Misc
Function/1: vm.make_function(args, "function")?
AsyncFunction/1: vm.make_function(args, "async function")?
call/1:
    vm.need_fn(this_val)?
    let rest: Vec<Val> = []
    for i in 1..std.num.max(args.n, 1) { rest.push(vm.arg(args, i)) }
    vm.call(this_val, vm.arg(args, 0), rest)?
apply/2:
    vm.need_fn(this_val)?
    let list: Vec<Val> = if vm.arg(args, 1).is_nullish() { [] } else { vm.list_of(vm.arg(args, 1))? }
    vm.call(this_val, vm.arg(args, 0), list)?
bind/1:
    vm.need_fn(this_val)?
    let rest: Vec<Val> = []
    for i in 1..std.num.max(args.n, 1) { rest.push(vm.arg(args, i)) }
    let n: Val = vm.get_name(this_val, vm.a.length)?
    let length: f64 = if n.is_num() { std.num.max(n.f().trunc() - rest.len().to_f64(), 0.0) } else { 0.0 }
    let own: Val = vm.keep(vm.get_name(this_val, vm.a.name)?)
    let name: str = if own.is_str() { vm.h.text(own.id()) } else { "" }
    let data: u32 = vm.h.bounds.put(Bound { target: this_val, this_val: vm.arg(args, 0), args: rest })
    let id: u32 = vm.h.obj(.Bound, vm.h.objs[this_val.id().to_u64()].proto)
    vm.h.objs[id.to_u64()].data = data
    if vm.is_ctor(this_val) { vm.h.objs[id.to_u64()].flags = O_CTOR }
    vm.roots.push(Val.obj_id(id))
    vm.h.add(id, vm.a.length, Val.num(length), F_CONFIG)
    let s: Val = vm.h.str("bound $name")
    vm.h.add(id, vm.a.name, s, F_CONFIG)
    Val.obj_id(id)
fnToString/0:
    let s: str = vm.fn_source(this_val)?
    vm.h.str(s)
@@hasInstance/1: Val.of_bool(vm.ordinary_instance(vm.arg(args, 0), this_val)?)
fnProto/0: UNDEF
Error/1: vm.error_ctor(args, NONE)?
TypeError/1: vm.error_ctor(args, 0)?
RangeError/1: vm.error_ctor(args, 1)?
SyntaxError/1: vm.error_ctor(args, 2)?
ReferenceError/1: vm.error_ctor(args, 3)?
EvalError/1: vm.error_ctor(args, 4)?
URIError/1: vm.error_ctor(args, 5)?
AggregateError/2: vm.error_ctor(args, 6)?
errorToString/0:
    if !this_val.is_obj() { fail vm.type_error("Error.prototype.toString requires that 'this' be an Object") }
    let n: Val = vm.get_name(this_val, vm.a.name)?
    let name: str = if n.is_undef() { "Error" } else { vm.to_text(n)? }
    let m: Val = vm.get_name(this_val, vm.a.message)?
    let msg: str = if m.is_undef() { "" } else { vm.to_text(m)? }
    vm.h.str(if name.is_empty() { msg } else if msg.is_empty() { name } else { "$name: $msg" })
Symbol/0:
    if !args.new_target.is_undef() { fail vm.type_error("Symbol is not a constructor") }
    let d: Val = vm.arg(args, 0)
    if !d.is_undef() { d = Val.str_id(vm.to_str(d)?) }
    vm.h.symbol(d)
for/1:
    let id: u32 = vm.to_str(vm.arg(args, 0))?
    let key: str = vm.h.text(id)
    if vm.symbols.lookup(key) is .Some(s) { return Val.sym_id(s) }
    let s: Val = vm.h.symbol(Val.str_id(id))
    vm.h.syms[s.id().to_u64()].registered = Val.str_id(id)
    vm.symbols.insert(key, s.id())
    s
keyFor/1:
    let s: Val = vm.arg(args, 0)
    if !s.is_sym() { fail vm.type_error("Symbol.keyFor requires a symbol") }
    vm.h.syms[s.id().to_u64()].registered
symToString/0:
    let s: Val = vm.unwrap(this_val, .Symbol, "Symbol.prototype.toString")?
    let text: str = vm.show(s)
    vm.h.str(text)
symValueOf/0: vm.unwrap(this_val, .Symbol, "Symbol.prototype.valueOf")?
get:description/0:
    let s: Val = vm.unwrap(this_val, .Symbol, "Symbol.prototype.description")?
    vm.h.syms[s.id().to_u64()].desc
Boolean/1:
    let b: Val = Val.of_bool(vm.truthy(vm.arg(args, 0)))
    if args.new_target.is_undef() { return b }
    let id: u32 = vm.made(args, .Boolean, vm.r.boolean)?
    vm.h.objs[id.to_u64()].prim = b
    Val.obj_id(id)
boolToString/0:
    let b: Val = vm.unwrap(this_val, .Boolean, "Boolean.prototype.toString")?
    vm.h.str(if b.same(TRUE) { "true" } else { "false" })
boolValueOf/0: vm.unwrap(this_val, .Boolean, "Boolean.prototype.valueOf")?
iterSelf/0: this_val
genNext/1:
    let _ = vm.need_cls(this_val, .Generator, "[Generator].prototype.next")?
    let (v, done) = vm.gen_step(this_val.id(), vm.arg(args, 0), 0)?
    vm.roots.push(v)
    vm.iter_result(v, done)
genReturn/1:
    let _ = vm.need_cls(this_val, .Generator, "[Generator].prototype.return")?
    let (v, done) = vm.gen_step(this_val.id(), vm.arg(args, 0), 2)?
    vm.roots.push(v)
    vm.iter_result(v, done)
genThrow/1:
    let _ = vm.need_cls(this_val, .Generator, "[Generator].prototype.throw")?
    let (v, done) = vm.gen_step(this_val.id(), vm.arg(args, 0), 1)?
    vm.roots.push(v)
    vm.iter_result(v, done)
agenNext/1:
    let _ = vm.need_cls(this_val, .Generator, "[AsyncGenerator].prototype.next")?
    vm.async_gen_request(this_val.id(), vm.arg(args, 0), 0)?
agenReturn/1:
    let _ = vm.need_cls(this_val, .Generator, "[AsyncGenerator].prototype.return")?
    vm.async_gen_request(this_val.id(), vm.arg(args, 0), 2)?
agenThrow/1:
    let _ = vm.need_cls(this_val, .Generator, "[AsyncGenerator].prototype.throw")?
    vm.async_gen_request(this_val.id(), vm.arg(args, 0), 1)?
Proxy/2:
    vm.need_new(args, "Proxy")?
    let t: Val = vm.arg(args, 0)
    let h: Val = vm.arg(args, 1)
    if !t.is_obj() || !h.is_obj() { fail vm.type_error("Cannot create proxy with a non-object as target or handler") }
    let id: u32 = vm.h.obj(.Proxy, NONE)
    vm.h.objs[id.to_u64()].prim = t
    vm.h.objs[id.to_u64()].slots = [h]
    // `data` 1 marks a callable proxy.
    if vm.callable(t) { vm.h.objs[id.to_u64()].data = 1 }
    if vm.is_ctor(t) { vm.h.objs[id.to_u64()].flags = O_CTOR }
    Val.obj_id(id)
reflectApply/3:
    vm.need_fn(vm.arg(args, 0))?
    let list: Vec<Val> = vm.list_of(vm.arg(args, 2))?
    vm.call(vm.arg(args, 0), vm.arg(args, 1), list)?
reflectConstruct/2:
    let f: Val = vm.arg(args, 0)
    let nt: Val = if args.n > 2 { vm.arg(args, 2) } else { f }
    if !vm.is_ctor(f) || !vm.is_ctor(nt) { fail vm.type_error("Reflect.construct requires a constructor") }
    let list: Vec<Val> = vm.list_of(vm.arg(args, 1))?
    vm.construct(f, list, nt)?
reflectGet/2:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.get called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    vm.get_from(o.id(), k, if args.n > 2 { vm.arg(args, 2) } else { o })?
reflectSet/3:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.set called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    Val.of_bool(vm.set_from(o.id(), k, vm.arg(args, 2), if args.n > 3 { vm.arg(args, 3) } else { o }, false)?)
reflectHas/2:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.has called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    Val.of_bool(vm.has(o.id(), k)?)
reflectOwnKeys/1:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.ownKeys called on non-object") }
    let out: Vec<Val> = []
    for k in vm.own_keys(o.id())? { out.push(vm.key_to_val(k)) }
    vm.new_array(out)
reflectDelete/2:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.deleteProperty called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    Val.of_bool(vm.delete(o.id(), k)?)
reflectDefine/3:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.defineProperty called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    Val.of_bool(vm.define_from(o.id(), k, vm.arg(args, 2))?)
reflectSetProto/2:
    let o: Val = vm.arg(args, 0)
    let p: Val = vm.arg(args, 1)
    if !o.is_obj() || (!p.is_obj() && !p.same(NULL)) { fail vm.type_error("Reflect.setPrototypeOf requires objects") }
    Val.of_bool(vm.change_proto(o.id(), p)?)
reflectPrevent/1:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.preventExtensions called on non-object") }
    Val.of_bool(vm.prevent(o.id())?)
reflectExtensible/1:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.isExtensible called on non-object") }
    Val.of_bool(vm.extensible(o.id())?)
reflectGetProto/1:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.getPrototypeOf called on non-object") }
    let p: u32 = vm.proto_through(o.id())?
    if p == NONE { NULL } else { Val.obj_id(p) }
reflectGetDesc/2:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Reflect.getOwnPropertyDescriptor called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    vm.own_desc(o.id(), k)?
revocable/2:
    let ctor: Val = Val.obj_id(args.callee)
    let p: Val = vm.keep(vm.misc_native(N_MISC_PROXY, UNDEF, Args { at: args.at, n: args.n, new_target: ctor, callee: args.callee })?)
    let revoke: Val = vm.keep(vm.native_fn(N_MISC_REVOKE, "", 0, [p]))
    let o: Val = vm.keep(vm.new_object())
    vm.set_str(o, "proxy", p)?
    vm.set_str(o, "revoke", revoke)?
    o
revoke/0:
    let p: Val = vm.captured(args, 0)
    if p.is_obj() {
        vm.h.objs[p.id().to_u64()].prim = NULL
        vm.h.objs[args.callee.to_u64()].elems[0] = NULL
    }
    UNDEF
restricted/0: fail vm.type_error("'caller', 'callee', and 'arguments' properties may not be accessed on strict mode functions or the arguments objects for calls to them")
BigInt/1:
    if !args.new_target.is_undef() { fail vm.type_error("BigInt is not a constructor") }
    vm.call_bigint(vm.arg(args, 0))?
asIntN/2:
    let bits: u64 = vm.to_index(vm.arg(args, 0))?
    let bv: Val = vm.to_bigint(vm.arg(args, 1))?
    vm.roots.push(bv)
    vm.bigint_as_n(bits, bv.id(), true)?
asUintN/2:
    let bits: u64 = vm.to_index(vm.arg(args, 0))?
    let bv: Val = vm.to_bigint(vm.arg(args, 1))?
    vm.roots.push(bv)
    vm.bigint_as_n(bits, bv.id(), false)?
bigintToString/0:
    let bv: Val = vm.unwrap(this_val, .BigInt, "BigInt.prototype.toString")?
    let r: f64 = if vm.arg(args, 0).is_undef() { 10.0 } else { vm.to_int(vm.arg(args, 0))? }
    if r < 2.0 || r > 36.0 { fail vm.range_error("toString() radix argument must be between 2 and 36") }
    vm.h.str(vm.h.bigint_to_str(bv.id(), r.to_u32()))
bigintValueOf/0: vm.unwrap(this_val, .BigInt, "BigInt.prototype.valueOf")?
bigintToLocaleString/0:
    let bv: Val = vm.unwrap(this_val, .BigInt, "BigInt.prototype.toLocaleString")?
    vm.h.str(vm.h.bigint_to_str(bv.id(), 10))
== Promise
Promise/1:
    vm.need_new(args, "Promise")?
    let f: Val = vm.arg(args, 0)
    if !vm.callable(f) { fail vm.type_error("Promise resolver is not a function") }
    let proto: u32 = vm.proto_for(args.new_target, vm.r.promise)?
    let p: Val = vm.keep(vm.promise_with(proto))
    let fns: (Val, Val) = vm.resolving(p)
    vm.roots.push(fns.0)
    vm.roots.push(fns.1)
    let _ = vm.call(f, UNDEF, [fns.0, fns.1]) catch {
        e => {
            if e.fatal { fail e }
            let err: Val = vm.exc
            vm.call(fns.1, UNDEF, [err])?
        }
    }
    p
then/2:
    if !vm.is_promise(this_val) { fail vm.type_error("Promise.prototype.then called on a non-promise") }
    let c: Val = Val.obj_id(vm.r.promise_ctor)
    if vm.h.objs[this_val.id().to_u64()].proto != vm.r.promise {
        let own: Val = vm.get_name(this_val, vm.a.constructor)?
        if own.is_obj() {
            let sp: Val = vm.get_key(own, vm.a.sym_species)?
            if !sp.is_nullish() { c = sp }
        }
    }
    let cap: Val = vm.capability(c)?
    vm.subscribe(this_val, Reaction { on_ok: vm.arg(args, 0), on_err: vm.arg(args, 1), target: cap, resume: NONE })
    vm.cap_promise(cap)
catch/1:
    let f: Val = vm.get_name(this_val, vm.a.then)?
    vm.call(f, this_val, [UNDEF, vm.arg(args, 0)])?
finally/1:
    let f: Val = vm.arg(args, 0)
    let then: Val = vm.keep(vm.get_name(this_val, vm.a.then)?)
    if !vm.callable(f) { return vm.call(then, this_val, [f, f])? }
    let a: Val = vm.keep(vm.native_fn(N_FINALLY, "", 1, [f, FALSE]))
    let b: Val = vm.keep(vm.native_fn(N_FINALLY, "", 1, [f, TRUE]))
    vm.call(then, this_val, [a, b])?
== Global
resolve/1:
    let v: Val = vm.arg(args, 0)
    if vm.is_promise(v) {
        let c: Val = vm.get_name(v, vm.a.constructor)?
        if c.same(this_val) { return v }
    }
    let cap: Val = vm.capability(this_val)?
    vm.resolve_any(cap, v, false)?
    vm.cap_promise(cap)
reject/1:
    let cap: Val = vm.capability(this_val)?
    vm.resolve_any(cap, vm.arg(args, 0), true)?
    vm.cap_promise(cap)
all/1: vm.combine(this_val, vm.arg(args, 0), 0)?
allSettled/1: vm.combine(this_val, vm.arg(args, 0), 1)?
any/1: vm.combine(this_val, vm.arg(args, 0), 2)?
race/1: vm.combine(this_val, vm.arg(args, 0), 3)?
withResolvers/0:
    let p: Val = vm.keep(vm.new_promise())
    let fns: (Val, Val) = vm.resolving(p)
    vm.roots.push(fns.0)
    vm.roots.push(fns.1)
    let o: Val = vm.keep(vm.new_object())
    vm.set_str(o, "promise", p)?
    vm.set_str(o, "resolve", fns.0)?
    vm.set_str(o, "reject", fns.1)?
    o
parseInt/2:
    let s: str = trim_js(vm.to_text(vm.arg(args, 0))?, true, true)
    let r: i32 = to_int32(vm.to_num(vm.arg(args, 1))?)
    let neg: bool = s.starts_with("-")
    let i: u64 = if neg || s.starts_with("+") { 1 } else { 0 }
    let hex: bool = i + 1 < s.len() && s.byte(i) == '0' && s.byte(i + 1) | 0x20 == 'x'
    if r != 0 && (r < 2 || r > 36) { return Val.num(std.f64.NAN) }
    if hex && (r == 0 || r == 16) {
        i += 2
        r = 16
    }
    if r == 0 { r = 10 }
    let start: u64 = i
    let x: f64 = 0.0
    while i < s.len() {
        let c: u8 = s.byte(i)
        let d: i32 = if c >= '0' && c <= '9' { (c - '0').to_i32() } else if c | 0x20 >= 'a' && c | 0x20 <= 'z' { ((c | 0x20) - 'a').to_i32() + 10 } else { 99 }
        if d >= r { break }
        x = x * r.to_f64() + d.to_f64()
        i += 1
    }
    if i == start { return Val.num(std.f64.NAN) }
    if r == 10 && x >= 9007199254740992.0 { x = parse_decimal(s[start..i]) }
    Val.num(if neg { -x } else { x })
parseFloat/1:
    let s: str = trim_js(vm.to_text(vm.arg(args, 0))?, true, false)
    let n: u64 = decimal_prefix(s)
    Val.num(if n == 0 { std.f64.NAN } else { parse_decimal(s[0..n]) })
isNaN/1:
    let x: f64 = vm.to_num(vm.arg(args, 0))?
    Val.of_bool(x != x)
isFinite/1: Val.of_bool(vm.to_num(vm.arg(args, 0))?.is_finite())
encodeURIComponent/1: vm.encode_uri(vm.arg(args, 0), "-_.!~*'()")?
encodeURI/1: vm.encode_uri(vm.arg(args, 0), "-_.!~*'();/?:@&=+$$,#")?
decodeURIComponent/1: vm.decode_uri(vm.arg(args, 0), "")?
decodeURI/1: vm.decode_uri(vm.arg(args, 0), ";/?:@&=+$$,#")?
eval/1:
    let v: Val = vm.arg(args, 0)
    if !v.is_str() { return v }
    let s: str = vm.h.text(v.id())
    vm.run_script(s, "eval")?
queueMicrotask/1:
    let f: Val = vm.arg(args, 0)
    vm.need_fn(f)?
    vm.jobs.push_back(Job { kind: 3, gen: NONE, mode: 0, a: f, b: EMPTY, c: UNDEF })
    UNDEF
structuredClone/1:
    let seen: Vec<(u32, Val)> = []
    vm.clone_value(vm.arg(args, 0), mut seen)?
