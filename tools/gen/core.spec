/// Object, Function, Error, Symbol, Boolean, iterators, generators, Promise, Reflect and globals.
namespace marrow.js

pub const N_RESOLVE_FN: u32 = 1
pub const N_REJECT_FN: u32 = 2
pub const N_PUMP: u32 = 3
priv const N_ALL_ITEM: u32 = 4
priv const N_FINALLY: u32 = 5
priv const N_VALUE: u32 = 6
priv const N_THROWER: u32 = 7
priv const N_CAPABILITY: u32 = 8
priv const N_SYNC_NEXT: u32 = 9
priv const N_SYNC_UNWRAP: u32 = 10
pub const N_ITER_NEXT: u32 = 11
pub const N_MOD_FULFILLED: u32 = 12
pub const N_MOD_REJECTED: u32 = 13
pub const N_MOD_DYN_OK: u32 = 14
pub const N_MOD_DYN_ERR: u32 = 15
pub const N_IMPORT_META_RESOLVE: u32 = 16

/// A property descriptor under construction. Absent parts are `EMPTY`.
priv struct Desc {
    value: Val
    get: Val
    set: Val
    /// 0 false, 1 true, 2 absent.
    writable: u8
    enumerable: u8
    configurable: u8
}

pub fn Vm.desc_flag(mut vm: Vm, o: Val, name: u32) -> u8 needs { Host } fails { Throw } {
    if !vm.has(o.id(), named(name))? { return 2 }
    let v: Val = vm.get_name(o, name)?
    if vm.truthy(v) { 1 } else { 0 }
}

pub fn Vm.desc_part(mut vm: Vm, o: Val, name: u32) -> Val needs { Host } fails { Throw } {
    if !vm.has(o.id(), named(name))? { return EMPTY }
    let v: Val = vm.get_name(o, name)?
    vm.keep(v)
}

pub fn Vm.to_desc(mut vm: Vm, o: Val) -> Desc needs { Host } fails { Throw } {
    if !o.is_obj() {
        let what: str = vm.show(o)
        fail vm.type_error("Property description must be an object: $what")
    }
    let d: Desc = Desc {
        enumerable: vm.desc_flag(o, vm.a.enumerable)?,
        configurable: vm.desc_flag(o, vm.a.configurable)?,
        value: vm.desc_part(o, vm.a.value)?,
        writable: vm.desc_flag(o, vm.a.writable)?,
        get: vm.desc_part(o, vm.a.get)?,
        set: vm.desc_part(o, vm.a.set)?,
    }
    for f in [d.get, d.set] {
        if !f.is_empty() && !f.is_undef() && !vm.callable(f) { fail vm.type_error("Getter or setter must be a function") }
    }
    if (!d.get.is_empty() || !d.set.is_empty()) && (!d.value.is_empty() || d.writable != 2) {
        fail vm.type_error("Invalid property descriptor. Cannot both specify accessors and a value or writable attribute")
    }
    d
}

/// ValidateAndApplyPropertyDescriptor. False when the change is not allowed.
pub fn Vm.apply_desc(mut vm: Vm, id: u32, k: Key, d: Desc) -> bool needs { Host } fails { Throw } {
    let is_accessor: bool = !d.get.is_empty() || !d.set.is_empty()
    let old: Prop = vm.own(id, k)
    if old.kind == 0 {
        if vm.h.objs[id.to_u64()].flags & O_FROZEN_EXT != 0 { return false }
        let flags: u8 = (if d.enumerable == 1 { F_ENUM } else { 0 }) | (if d.configurable == 1 { F_CONFIG } else { 0 })
        if is_accessor {
            vm.define_accessor(id, k, if d.get.is_empty() { UNDEF } else { d.get }, false, flags)?
            vm.define_accessor(id, k, if d.set.is_empty() { UNDEF } else { d.set }, true, flags)?
            return true
        }
        return vm.define(id, k, if d.value.is_empty() { UNDEF } else { d.value }, flags | (if d.writable == 1 { F_WRITE } else { 0 }))?
    }
    let was_accessor: bool = old.kind == 2
    if old.flags & F_CONFIG == 0 {
        if d.configurable == 1 { return false }
        if d.enumerable != 2 && (d.enumerable == 1) != (old.flags & F_ENUM != 0) { return false }
        let generic: bool = !is_accessor && d.value.is_empty() && d.writable == 2
        if !generic && is_accessor != was_accessor { return false }
        if was_accessor {
            let pair: u64 = old.val.id().to_u64()
            if !d.get.is_empty() && !d.get.same(vm.h.objs[pair].slots[0]) { return false }
            if !d.set.is_empty() && !d.set.same(vm.h.objs[pair].slots[1]) { return false }
        } else if old.flags & F_WRITE == 0 {
            if d.writable == 1 { return false }
            if !d.value.is_empty() && !vm.same_value(d.value, old.val, true) { return false }
        }
    }
    let flags: u8 = 0
    if (if d.enumerable == 2 { old.flags & F_ENUM != 0 } else { d.enumerable == 1 }) { flags = flags | F_ENUM }
    if (if d.configurable == 2 { old.flags & F_CONFIG != 0 } else { d.configurable == 1 }) { flags = flags | F_CONFIG }
    if is_accessor || (was_accessor && d.value.is_empty() && d.writable == 2) {
        let pair: (Val, Val) = if was_accessor { (vm.h.objs[old.val.id().to_u64()].slots[0], vm.h.objs[old.val.id().to_u64()].slots[1]) } else { (UNDEF, UNDEF) }
        let made: u32 = vm.h.obj(.Accessor, NONE)
        vm.h.objs[made.to_u64()].slots = [if d.get.is_empty() { pair.0 } else { d.get }, if d.set.is_empty() { pair.1 } else { d.set }]
        if k.idx != NONE { let _ = vm.delete(id, k)? }
        return vm.define(id, k, Val.obj_id(made), flags | F_ACCESSOR)?
    }
    if (if d.writable == 2 { !was_accessor && old.flags & F_WRITE != 0 } else { d.writable == 1 }) { flags = flags | F_WRITE }
    let v: Val = if !d.value.is_empty() { d.value } else if was_accessor { UNDEF } else { old.val }
    vm.define(id, k, v, flags)?
}

pub fn Vm.from_prop(mut vm: Vm, p: Prop) -> Val {
    if p.kind == 0 { return UNDEF }
    let o: Val = vm.new_object()
    if p.kind == 2 {
        let pair: u64 = p.val.id().to_u64()
        vm.h.add(o.id(), vm.a.get, vm.h.objs[pair].slots[0], F_ALL)
        vm.h.add(o.id(), vm.a.set, vm.h.objs[pair].slots[1], F_ALL)
    } else {
        vm.h.add(o.id(), vm.a.value, p.val, F_ALL)
        vm.h.add(o.id(), vm.a.writable, Val.of_bool(p.flags & F_WRITE != 0), F_ALL)
    }
    vm.h.add(o.id(), vm.a.enumerable, Val.of_bool(p.flags & F_ENUM != 0), F_ALL)
    vm.h.add(o.id(), vm.a.configurable, Val.of_bool(p.flags & F_CONFIG != 0), F_ALL)
    o
}

pub fn Vm.own_desc(mut vm: Vm, id: u32, k: Key) -> Val needs { Host } fails { Throw } {
    if vm.h.objs[id.to_u64()].cls == Cls.Proxy { return vm.proxy_descriptor(id, k)? }
    if vm.h.objs[id.to_u64()].cls == Cls.ModuleNs { return vm.module_ns_own_desc(id, k)? }
    let p: Prop = vm.own(id, k)
    vm.from_prop(p)
}

pub fn Vm.define_from(mut vm: Vm, id: u32, k: Key, d: Val) -> bool needs { Host } fails { Throw } {
    if vm.h.objs[id.to_u64()].cls == Cls.Proxy { return vm.proxy_define_desc(id, k, d)? }
    if vm.h.objs[id.to_u64()].cls == Cls.ModuleNs { return vm.module_ns_define(id, k, d)? }
    let parsed: Desc = vm.to_desc(d)?
    vm.apply_desc(id, k, parsed)?
}

pub fn Vm.define_all(mut vm: Vm, id: u32, from: Val) needs { Host } fails { Throw } {
    let src: u32 = vm.to_object(from)?
    for k in vm.own_keys(src)? {
        if !vm.enumerable(src, k)? { continue }
        let d: Val = vm.get(Val.obj_id(src), k)?
        vm.roots.push(d)
        if !vm.define_from(id, k, d)? { fail vm.type_error("Cannot redefine property") }
    }
}

/// `level`: 1 prevent extensions, 2 seal, 3 freeze.
pub fn Vm.lock(mut vm: Vm, id: u32, level: u8) needs { Host } fails { Throw } {
    let at: u64 = id.to_u64()
    if vm.h.objs[at].cls == Cls.ModuleNs {
        if level >= 2 { vm.module_ns_check_all_tdz(id)? }
        if level == 3 && !vm.h.mod_ns.items[vm.h.objs[at].data.to_u64()].keys.is_empty() {
            fail vm.type_error("Cannot freeze module namespace object with exports")
        }
        return
    }
    if vm.h.objs[at].cls == Cls.Proxy {
        if !vm.prevent(id)? { fail vm.type_error("'preventExtensions' on proxy: trap returned falsish") }
        for k in vm.own_keys(id)? {
            let d: Val = vm.proxy_descriptor(id, k)?
            if !d.is_obj() { continue }
            vm.roots.push(d)
            let have: Desc = vm.to_desc(d)?
            let change: Val = vm.keep(vm.new_object())
            vm.h.put(change.id(), vm.a.configurable, FALSE, F_ALL)
            if level == 3 && have.get.is_empty() && have.set.is_empty() { vm.h.put(change.id(), vm.a.writable, FALSE, F_ALL) }
            if !vm.proxy_define_desc(id, k, change)? { fail vm.type_error("'defineProperty' on proxy: trap returned falsish") }
        }
        return
    }
    vm.thaw_if(id)
    vm.h.objs[at].flags = vm.h.objs[at].flags | O_FROZEN_EXT | (if level == 3 { O_ELEMS_FROZEN } else if level == 2 { O_ELEMS_SEALED } else { 0 })
    if level == 1 { return }
    for p in vm.h.named_keys(id) {
        let f: u8 = p.1 & (F_ENUM | F_ACCESSOR | (if level == 2 { F_WRITE } else { 0 }))
        if f == p.1 { continue }
        let (slot, _f) = vm.h.find(id, p.0)
        vm.h.set_flags(id, slot, f)
    }
}

pub fn Vm.is_locked(mut vm: Vm, id: u32, frozen: bool) -> bool needs { Host } fails { Throw } {
    let at: u64 = id.to_u64()
    if vm.h.objs[at].cls == Cls.ModuleNs {
        vm.module_ns_check_all_tdz(id)?
        if !frozen { return true }
        return vm.h.mod_ns.items[vm.h.objs[at].data.to_u64()].keys.is_empty()
    }
    if vm.h.objs[at].flags & O_FROZEN_EXT == 0 { return false }
    for k in vm.own_keys(id)? {
        let p: Prop = vm.own(id, k)
        if k.id == vm.a.length && vm.h.objs[at].cls == Cls.Array { continue }
        if p.flags & F_CONFIG != 0 || (frozen && p.kind == 1 && p.flags & F_WRITE != 0) { return false }
    }
    true
}

/// `mode`: 0 values, 1 keys, 2 entries.
pub fn Vm.entries(mut vm: Vm, v: Val, mode: u8) -> Val needs { Host } fails { Throw } {
    let o: u32 = vm.to_object(v)?
    let out: Val = vm.keep(vm.new_array([]))
    for k in vm.own_keys(o)? {
        if (k.id != NONE && is_sym_key(k.id)) || !vm.enumerable(o, k)? { continue }
        let kv: Val = if mode == 0 { UNDEF } else { vm.key_to_val(k) }
        vm.roots.push(kv)
        let x: Val = kv
        if mode != 1 {
            x = vm.get(Val.obj_id(o), k)?
            if mode == 2 { x = vm.new_array([kv, x]) }
        }
        let _ = try vm.roots.pop()
        vm.h.charge(8)
        vm.h.objs[out.id().to_u64()].elems.push(x)
    }
    out
}

/// Sets a prototype, refusing cycles and non-extensible objects.
pub fn Vm.set_proto(mut vm: Vm, id: u32, p: u32) -> bool {
    let at: u64 = id.to_u64()
    if vm.h.objs[at].proto == p { return true }
    if vm.h.objs[at].flags & O_FROZEN_EXT != 0 { return false }
    let q: u32 = p
    while q != NONE {
        if q == id { return false }
        q = vm.h.objs[q.to_u64()].proto
    }
    vm.h.objs[at].proto = p
    true
}

pub fn Vm.native_fn(mut vm: Vm, id: u32, name: str, arity: u32, captured: Vec<Val>) -> Val {
    let f: u32 = vm.h.obj(.Native, vm.r.function)
    vm.h.objs[f.to_u64()].data = id
    vm.h.objs[f.to_u64()].elems = captured.clone()
    vm.h.add(f, vm.a.length, Val.int(arity.to_i64()), F_CONFIG)
    let s: Val = vm.h.str(name)
    vm.h.add(f, vm.a.name, s, F_CONFIG)
    Val.obj_id(f)
}

/// Installs a table of functions. `@@x` names a well-known symbol and `get:x` a getter.
pub fn Vm.install(mut vm: Vm, on: u32, fns: [(str, u32, u32)]) {
    for f in fns {
        if f.0.starts_with("get:") {
            let name: str = f.0[4..].clone()
            let key: u32 = if name.starts_with("@@") { vm.well_known(name) } else { vm.h.atom_of(name) }
            let g: Val = vm.native_fn(f.2, "get $name", 0, [])
            let pair: u32 = vm.h.obj(.Accessor, NONE)
            vm.h.objs[pair.to_u64()].slots = [g, UNDEF]
            vm.h.put(on, key, Val.obj_id(pair), F_CONFIG | F_ACCESSOR)
            continue
        }
        let symbol: bool = f.0.starts_with("@@")
        let name: str = if symbol { "[Symbol.${f.0[2..]}]" } else { f.0.clone() }
        let key: u32 = if symbol { vm.well_known(f.0) } else { vm.h.atom_of(f.0) }
        let v: Val = vm.native_fn(f.2, name, f.1, [])
        vm.h.put(on, key, v, F_HIDDEN)
    }
}

pub fn Vm.well_known(vm: Vm, name: str) -> u32 {
    if name == "@@iterator" { vm.a.sym_iterator } else if name == "@@asyncIterator" { vm.a.sym_async_iterator }
        else if name == "@@hasInstance" { vm.a.sym_has_instance } else if name == "@@toPrimitive" { vm.a.sym_to_primitive }
        else if name == "@@species" { vm.a.sym_species } else { vm.a.sym_to_string_tag }
}

/// Registers a constructor on the global object, linked to its prototype.
pub fn Vm.ctor(mut vm: Vm, id: u32, name: str, arity: u32, proto: u32) -> u32 {
    let f: Val = vm.native_fn(id, name, arity, [])
    let at: u64 = f.id().to_u64()
    vm.h.objs[at].flags = vm.h.objs[at].flags | O_CTOR
    vm.h.put(f.id(), vm.a.prototype, Val.obj_id(proto), 0)
    vm.h.put(proto, vm.a.constructor, f, F_HIDDEN)
    let key: u32 = vm.h.atom_of(name)
    vm.h.put(vm.r.global, key, f, F_HIDDEN)
    f.id()
}

pub fn Vm.tag(mut vm: Vm, on: u32, name: str) {
    let s: Val = vm.h.str(name)
    vm.h.put(on, vm.a.sym_to_string_tag, s, F_CONFIG)
}

/// Creates the object a constructor call makes, honoring `new.target` for subclasses.
pub fn Vm.made(mut vm: Vm, args: Args, cls: Cls, proto: u32) -> u32 needs { Host } fails { Throw } {
    let p: u32 = vm.proto_for(args.new_target, proto)?
    vm.h.obj(cls, p)
}

pub fn Vm.need_new(mut vm: Vm, args: Args, name: str) fails { Throw } {
    if args.new_target.is_undef() { fail vm.type_error("Constructor $name requires 'new'") }
}

pub fn Vm.need_cls(mut vm: Vm, v: Val, cls: Cls, what: str) -> u64 fails { Throw } {
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != cls {
        let shown: str = vm.describe(v)
        fail vm.type_error("Method $what called on incompatible receiver $shown")
    }
    vm.h.objs[v.id().to_u64()].data.to_u64()
}

pub fn Vm.need_fn(mut vm: Vm, f: Val) fails { Throw } {
    if !vm.callable(f) {
        let shown: str = vm.describe(f)
        fail vm.type_error("$shown is not a function")
    }
}

/// Runs a built-in by id.
pub fn Vm.native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {
    match id / 100 {
        0 => vm.internal_native(id, this_val, args)?,
        1 => vm.object_native(id, this_val, args)?,
        2 => vm.object_proto_native(id, this_val, args)?,
        3 => vm.misc_native(id, this_val, args)?,
        4 => vm.promise_native(id, this_val, args)?,
        5 => vm.global_native(id, this_val, args)?,
        6 => vm.array_native(id, this_val, args)?,
        7 => vm.string_native(id, this_val, args)?,
        8 => vm.number_native(id, this_val, args)?,
        9 => vm.math_native(id, this_val, args)?,
        10 => vm.map_native(id, this_val, args)?,
        11 => vm.regexp_native(id, this_val, args)?,
        12 => vm.date_native(id, this_val, args)?,
        13 => vm.url_native(id, this_val, args)?,
        14 => vm.json_native(id, this_val, args)?,
        _ => fail vm.abort("unknown builtin"),
    }
}

/// A value captured by a native function when it was created.
pub fn Vm.captured(vm: Vm, args: Args, i: u64) -> Val { vm.h.objs[args.callee.to_u64()].elems[i] }

pub fn Vm.internal_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {
    let v: Val = vm.arg(args, 0)
    match id {
        N_RESOLVE_FN | N_REJECT_FN => {
            let once: u64 = vm.captured(args, 1).id().to_u64()
            if vm.h.objs[once].prim.same(TRUE) { return UNDEF }
            vm.h.objs[once].prim = TRUE
            let p: Val = vm.captured(args, 0)
            if id == N_RESOLVE_FN { vm.resolve(p, v)? } else { vm.reject(p, v) }
            UNDEF
        },
        N_PUMP => {
            let gen: u32 = vm.captured(args, 0).f().to_u32()
            if vm.h.gens.items[gen.to_u64()].state != 2 && vm.h.gens.items[gen.to_u64()].state != GEN_FREE { vm.async_gen_pump(gen)? }
            UNDEF
        },
        // [values, index, state, mode]: one input of all, allSettled or any settled.
        N_ALL_ITEM => {
            let me: u64 = args.callee.to_u64()
            let i: Val = vm.captured(args, 1)
            if i.is_empty() { return UNDEF }
            vm.h.objs[me].elems[1] = EMPTY
            let mode: f64 = vm.captured(args, 3).f()
            let item: Val = v
            if mode == 1.0 || mode == 2.0 {
                item = vm.new_object()
                vm.roots.push(item)
                let status: Val = vm.h.str(if mode == 1.0 { "fulfilled" } else { "rejected" })
                vm.set_str(item, "status", status)?
                vm.set_str(item, if mode == 1.0 { "value" } else { "reason" }, v)?
            }
            let values: Val = vm.captured(args, 0)
            vm.h.objs[values.id().to_u64()].elems[i.f().to_u64()] = item
            vm.all_done(values, vm.captured(args, 2), mode == 3.0)?
            UNDEF
        },
        // [callback, is_reject]
        N_FINALLY => {
            let r: Val = vm.keep(vm.call(vm.captured(args, 0), UNDEF, [])?)
            let p: Val = vm.keep(vm.as_promise(r)?)
            let after: Val = vm.keep(vm.native_fn(if vm.captured(args, 1).same(TRUE) { N_THROWER } else { N_VALUE }, "", 0, [v]))
            let out: Val = vm.keep(vm.new_promise())
            vm.subscribe(p, Reaction { on_ok: after, on_err: UNDEF, target: out, resume: NONE })
            out
        },
        N_VALUE => vm.captured(args, 0),
        N_THROWER => fail vm.throw(vm.captured(args, 0)),
        // The executor of a subclass promise: stores resolve and reject in its record.
        N_CAPABILITY => {
            let rec: u64 = vm.captured(args, 0).id().to_u64()
            if !vm.h.objs[rec].elems[1].is_undef() || !vm.h.objs[rec].elems[2].is_undef() { fail vm.type_error("Promise executor has already been invoked") }
            vm.h.objs[rec].elems[1] = v
            vm.h.objs[rec].elems[2] = vm.arg(args, 1)
            UNDEF
        },
        // [iterator, next, mode]: a sync iterator's step as a promise of an awaited result.
        N_SYNC_NEXT => {
            let iter: Val = vm.captured(args, 0)
            let is_return: bool = vm.captured(args, 2).same(TRUE)
            let f: Val = if is_return { vm.get_name(iter, vm.a.ret)? } else { vm.captured(args, 1) }
            if is_return && f.is_nullish() {
                let done: Val = vm.iter_result(v, true)
                return vm.as_promise(done)?
            }
            let r: Val = vm.keep(vm.call(f, iter, if args.n > 0 { [v] } else { [] })?)
            if !r.is_obj() { fail vm.type_error("Iterator result is not an object") }
            let done: Val = vm.get_name(r, vm.a.done)?
            let x: Val = vm.keep(vm.get_name(r, vm.a.value)?)
            let p: Val = vm.keep(vm.as_promise(x)?)
            let unwrap: Val = vm.keep(vm.native_fn(N_SYNC_UNWRAP, "", 1, [Val.of_bool(vm.truthy(done))]))
            let out: Val = vm.keep(vm.new_promise())
            vm.subscribe(p, Reaction { on_ok: unwrap, on_err: UNDEF, target: out, resume: NONE })
            out
        },
        N_SYNC_UNWRAP => vm.iter_result(v, vm.captured(args, 0).same(TRUE)),
        N_ITER_NEXT => {
            let _ = vm.need_cls(this_val, .Iterator, "%IteratorPrototype%.next")?
            let (x, done) = vm.step_native(this_val.id())?
            vm.roots.push(x)
            vm.iter_result(x, done)
        },
        N_MOD_FULFILLED => {
            let mod_id: u32 = vm.captured(args, 0).f().to_u32()
            vm.on_module_fulfilled(mod_id)?
            UNDEF
        },
        N_MOD_REJECTED => {
            let mod_id: u32 = vm.captured(args, 0).f().to_u32()
            vm.on_module_rejected(mod_id, v)
            UNDEF
        },
        N_MOD_DYN_OK => {
            let p: Val = vm.captured(args, 0)
            let mod_id: u32 = vm.captured(args, 1).f().to_u32()
            let ns: Val = vm.get_module_namespace(mod_id)
            vm.roots.push(ns)
            vm.resolve(p, ns)?
            let _ = try vm.roots.pop()
            UNDEF
        },
        N_MOD_DYN_ERR => {
            let p: Val = vm.captured(args, 0)
            vm.reject(p, v)
            UNDEF
        },
        N_IMPORT_META_RESOLVE => {
            let mod_id: u32 = vm.captured(args, 0).f().to_u32()
            vm.import_meta_resolve(mod_id, v)?
        },
        _ => fail vm.abort("unknown builtin"),
    }
}

pub fn Vm.wrap_sync_iterator(mut vm: Vm, iter: Val, next: Val) -> Val {
    let o: Val = vm.new_object()
    let n: Val = vm.native_fn(N_SYNC_NEXT, "next", 1, [iter, next, FALSE])
    vm.h.put(o.id(), vm.a.next, n, F_HIDDEN)
    let r: Val = vm.native_fn(N_SYNC_NEXT, "return", 1, [iter, next, TRUE])
    vm.h.put(o.id(), vm.a.ret, r, F_HIDDEN)
    o
}

/// `state` is a record: elems[0] = remaining count, elems[1] = the result capability.
pub fn Vm.all_done(mut vm: Vm, values: Val, state: Val, is_any: bool) needs { Host } fails { Throw } {
    let s: u64 = state.id().to_u64()
    let left: f64 = vm.h.objs[s].elems[0].f() - 1.0
    vm.h.objs[s].elems[0] = Val.num(left)
    if left > 0.0 { return }
    let target: Val = vm.h.objs[s].elems[1]
    if !is_any { return vm.resolve_any(target, values, false)? }
    let e: Val = vm.make_error(vm.r.errors[E_AGGREGATE], "All promises were rejected")
    vm.roots.push(e)
    let key: u32 = vm.h.atom_of("errors")
    vm.h.put(e.id(), key, values, F_HIDDEN)
    vm.resolve_any(target, e, true)?
}

/// A promise from constructor `c`: a real promise, or a record `[promise, resolve, reject]`.
pub fn Vm.capability(mut vm: Vm, c: Val) -> Val needs { Host } fails { Throw } {
    if c.is_obj() && c.id() == vm.r.promise_ctor { return vm.keep(vm.new_promise()) }
    if !vm.is_ctor(c) { fail vm.type_error("Promise resolve or reject function is not callable") }
    let rec: Val = vm.keep(vm.new_array([UNDEF, UNDEF, UNDEF]))
    let exec: Val = vm.keep(vm.native_fn(N_CAPABILITY, "", 2, [rec]))
    let p: Val = vm.construct(c, [exec], c)?
    vm.h.objs[rec.id().to_u64()].elems[0] = p
    vm.need_fn(vm.h.objs[rec.id().to_u64()].elems[1])?
    vm.need_fn(vm.h.objs[rec.id().to_u64()].elems[2])?
    rec
}

pub fn Vm.cap_promise(vm: Vm, cap: Val) -> Val { if vm.is_promise(cap) { cap } else { vm.h.objs[cap.id().to_u64()].elems[0] } }

/// `then` with built-in reactions.
pub fn Vm.then(mut vm: Vm, p: Val, ok: Val, err: Val) -> Val {
    let out: Val = vm.new_promise()
    vm.subscribe(p, Reaction { on_ok: ok, on_err: err, target: out, resume: NONE })
    out
}

/// Promise.all, allSettled, any and race. `mode`: 0 all, 1 allSettled, 2 any, 3 race.
pub fn Vm.combine(mut vm: Vm, c: Val, source: Val, mode: u8) -> Val needs { Host } fails { Throw } {
    let cap: Val = vm.capability(c)?
    let out: Val = vm.cap_promise(cap)
    vm.combine_into(c, source, mode, cap) catch {
        e => {
            if e.fatal { fail e }
            let err: Val = vm.exc
            vm.resolve_any(cap, err, true)?
        }
    }
    out
}

pub fn Vm.combine_into(mut vm: Vm, c: Val, source: Val, mode: u8, cap: Val) needs { Host } fails { Throw } {
    let resolver: Val = vm.keep(vm.get_str(c, "resolve")?)
    vm.need_fn(resolver)?
    let items: Vec<Val> = vm.iterate(source)?
    let values: Val = vm.keep(vm.new_array(Vec.filled(items.len(), UNDEF)))
    let state: Val = vm.keep(vm.new_array([Val.size(items.len() + 1), cap]))
    let settle: (Val, Val) = if vm.is_promise(cap) { vm.resolving(cap) } else { (vm.h.objs[cap.id().to_u64()].elems[1], vm.h.objs[cap.id().to_u64()].elems[2]) }
    vm.roots.push(settle.0)
    vm.roots.push(settle.1)
    for i in 0..items.len() {
        let p: Val = vm.keep(vm.call(resolver, c, [items[i]])?)
        let at: Val = Val.size(i)
        let ok: Val = settle.0
        let bad: Val = settle.1
        if mode == 0 || mode == 1 { ok = vm.keep(vm.native_fn(N_ALL_ITEM, "", 1, [values, at, state, Val.int(if mode == 0 { 0 } else { 1 })])) }
        if mode == 1 { bad = vm.keep(vm.native_fn(N_ALL_ITEM, "", 1, [values, at, state, Val.int(2)])) }
        if mode == 2 { bad = vm.keep(vm.native_fn(N_ALL_ITEM, "", 1, [values, at, state, Val.int(3)])) }
        let then: Val = vm.get_name(p, vm.a.then)?
        let _ = vm.call(then, p, [ok, bad])?
    }
    if mode != 3 { vm.all_done(values, state, mode == 2)? }
}

/// Function.prototype.toString.
pub fn Vm.fn_source(mut vm: Vm, v: Val) -> str fails { Throw } {
    vm.need_fn(v)?
    let o: u64 = v.id().to_u64()
    if vm.h.objs[o].cls == Cls.Function {
        let code: view Code = vm.codes[vm.h.closures.items[vm.h.objs[o].data.to_u64()].code.to_u64()]
        let src: view str = vm.scripts[code.script.to_u64()].source
        if code.end > code.start && code.end.to_u64() <= src.len() { return src[code.start.to_u64()..code.end.to_u64()].clone() }
    }
    let p: (u32, u8) = vm.h.find(v.id(), vm.a.name)
    let name: str = if p.0 == NONE { "" } else { vm.show(vm.h.objs[o].slots[p.0.to_u64()]) }
    "function $name() { [native code] }"
}

/// `new Function(...)`: compiled in the global scope.
pub fn Vm.make_function(mut vm: Vm, args: Args, prefix: str) -> Val needs { Host } fails { Throw } {
    let params: str = ""
    let body: str = ""
    for i in 0..args.n {
        let part: str = vm.to_text(vm.arg(args, i))?
        if i + 1 == args.n { body = part } else {
            if i > 0 { params.push(",") }
            params.push(part)
        }
    }
    // Parse both parts alone first, so neither can close the wrapper early.
    let checked: bool = parses("($prefix ($params\n) {})") && parses("($prefix () {\n$body\n})")
    if !checked { fail vm.error(E_SYNTAX, "Invalid function body or parameters") }
    vm.run_script("($prefix anonymous($params\n) {\n$body\n})", "anonymous")?
}

priv fn parses(src: str) -> bool { try { let _ = parse(src)?; true } catch { _ => false } }

pub fn Vm.error_ctor(mut vm: Vm, args: Args, kind: u32) -> Val needs { Host } fails { Throw } {
    let fallback: u32 = if kind == NONE { vm.r.error } else { vm.r.errors[kind.to_u64()] }
    let proto: u32 = vm.proto_for(args.new_target, fallback)?
    let id: u32 = vm.h.obj(.Error, proto)
    vm.roots.push(Val.obj_id(id))
    let first: u32 = if kind.to_u64() == E_AGGREGATE { 1 } else { 0 }
    if !vm.arg(args, first).is_undef() {
        let m: u32 = vm.to_str(vm.arg(args, first))?
        vm.h.put(id, vm.a.message, Val.str_id(m), F_HIDDEN)
    }
    let opts: Val = vm.arg(args, first + 1)
    if opts.is_obj() && vm.has(opts.id(), named(vm.a.cause))? {
        let c: Val = vm.get_name(opts, vm.a.cause)?
        vm.h.put(id, vm.a.cause, c, F_HIDDEN)
    }
    if first == 1 {
        let items: Vec<Val> = vm.iterate(vm.arg(args, 0))?
        let list: Val = vm.new_array(items)
        let key: u32 = vm.h.atom_of("errors")
        vm.h.put(id, key, list, F_HIDDEN)
    }
    vm.add_stack(id)
    Val.obj_id(id)
}
== Object
Object/1:
    let v: Val = vm.arg(args, 0)
    if !args.new_target.is_undef() && !(args.new_target.is_obj() && args.new_target.id() == args.callee) {
        return Val.obj_id(vm.made(args, .Plain, vm.r.object)?)
    }
    if v.is_nullish() { vm.new_object() } else { Val.obj_id(vm.to_object(v)?) }
keys/1: vm.entries(vm.arg(args, 0), 1)?
values/1: vm.entries(vm.arg(args, 0), 0)?
entries/1: vm.entries(vm.arg(args, 0), 2)?
assign/2:
    let to: Val = Val.obj_id(vm.to_object(vm.arg(args, 0))?)
    for i in 1..std.num.max(args.n, 1) {
        let from: Val = vm.arg(args, i)
        if from.is_nullish() { continue }
        let src: u32 = vm.to_object(from)?
        vm.roots.push(Val.obj_id(src))
        for k in vm.own_keys(src)? {
            if !vm.enumerable(src, k)? { continue }
            let v: Val = vm.get(Val.obj_id(src), k)?
            let _ = vm.set(to, k, v, true)?
        }
    }
    to
create/2:
    let p: Val = vm.arg(args, 0)
    if !p.is_obj() && !p.same(NULL) { fail vm.type_error("Object prototype may only be an Object or null") }
    let id: u32 = vm.h.obj(.Plain, if p.is_obj() { p.id() } else { NONE })
    vm.roots.push(Val.obj_id(id))
    if !vm.arg(args, 1).is_undef() { vm.define_all(id, vm.arg(args, 1))? }
    Val.obj_id(id)
getPrototypeOf/1:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let p: u32 = vm.proto_through(o)?
    if p == NONE { NULL } else { Val.obj_id(p) }
setPrototypeOf/2:
    let o: Val = vm.arg(args, 0)
    let p: Val = vm.arg(args, 1)
    if o.is_nullish() { fail vm.type_error("Object.setPrototypeOf called on null or undefined") }
    if !p.is_obj() && !p.same(NULL) { fail vm.type_error("Object prototype may only be an Object or null") }
    if o.is_obj() && !vm.change_proto(o.id(), p)? { fail vm.type_error("Cannot set prototype: cyclic or not extensible") }
    o
defineProperty/3:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Object.defineProperty called on non-object") }
    let k: Key = vm.to_key(vm.arg(args, 1))?
    if !vm.define_from(o.id(), k, vm.arg(args, 2))? {
        let name: Val = vm.key_to_val(k)
        let shown: str = vm.show(name)
        fail vm.type_error("Cannot redefine property: $shown")
    }
    o
defineProperties/2:
    let o: Val = vm.arg(args, 0)
    if !o.is_obj() { fail vm.type_error("Object.defineProperties called on non-object") }
    vm.define_all(o.id(), vm.arg(args, 1))?
    o
getOwnPropertyNames/1:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let out: Vec<Val> = []
    for k in vm.own_keys(o)? { if k.id == NONE || !is_sym_key(k.id) { out.push(vm.key_to_val(k)) } }
    vm.new_array(out)
getOwnPropertySymbols/1:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let out: Vec<Val> = []
    for k in vm.own_keys(o)? { if k.id != NONE && is_sym_key(k.id) { out.push(key_val(k.id)) } }
    vm.new_array(out)
getOwnPropertyDescriptor/2:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let k: Key = vm.to_key(vm.arg(args, 1))?
    vm.own_desc(o, k)?
getOwnPropertyDescriptors/1:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let out: Val = vm.keep(vm.new_object())
    for k in vm.own_keys(o)? {
        let d: Val = vm.own_desc(o, k)?
        let _ = vm.define(out.id(), k, d, F_ALL)?
    }
    out
freeze/1:
    let o: Val = vm.arg(args, 0)
    if o.is_obj() { vm.lock(o.id(), 3)? }
    o
seal/1:
    let o: Val = vm.arg(args, 0)
    if o.is_obj() { vm.lock(o.id(), 2)? }
    o
preventExtensions/1:
    let o: Val = vm.arg(args, 0)
    if o.is_obj() && !vm.prevent(o.id())? { fail vm.type_error("'preventExtensions' on proxy: trap returned falsish") }
    o
isFrozen/1:
    let o: Val = vm.arg(args, 0)
    Val.of_bool(!o.is_obj() || vm.is_locked(o.id(), true)?)
isSealed/1:
    let o: Val = vm.arg(args, 0)
    Val.of_bool(!o.is_obj() || vm.is_locked(o.id(), false)?)
isExtensible/1:
    let o: Val = vm.arg(args, 0)
    Val.of_bool(o.is_obj() && vm.extensible(o.id())?)
is/2: Val.of_bool(vm.same_value(vm.arg(args, 0), vm.arg(args, 1), true))
fromEntries/1:
    let out: Val = vm.keep(vm.new_object())
    for pair in vm.iterate(vm.arg(args, 0))? {
        if !pair.is_obj() { fail vm.type_error("Iterator value is not an entry object") }
        let kv: Val = vm.keep(vm.get(pair, Key { idx: 0, id: NONE })?)
        let v: Val = vm.keep(vm.get(pair, Key { idx: 1, id: NONE })?)
        let k: Key = vm.to_key(kv)?
        let _ = vm.define(out.id(), k, v, F_ALL)?
    }
    out
hasOwn/2:
    let o: u32 = vm.to_object(vm.arg(args, 0))?
    let k: Key = vm.to_key(vm.arg(args, 1))?
    let d: Val = vm.own_desc(o, k)?
    Val.of_bool(!d.is_undef())
groupBy/2:
    let f: Val = vm.arg(args, 1)
    vm.need_fn(f)?
    let id: u32 = vm.h.obj(.Plain, NONE)
    let out: Val = vm.keep(Val.obj_id(id))
    let i: u64 = 0
    for v in vm.iterate(vm.arg(args, 0))? {
        let kv: Val = vm.call(f, UNDEF, [v, Val.size(i)])?
        let k: Key = vm.to_key(kv)?
        let list: Val = vm.get(out, k)?
        if list.is_undef() {
            list = vm.new_array([])
            let _ = vm.define(id, k, list, F_ALL)?
        }
        vm.h.charge(8)
        vm.h.objs[list.id().to_u64()].elems.push(v)
        i += 1
    }
    out
