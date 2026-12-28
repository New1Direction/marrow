/// Array and its iterators.
namespace marrow.js

/// A new array from the receiver's species, or a plain one.
pub fn Vm.species(mut vm: Vm, from: Val, n: u64) -> Val needs { Host } fails { Throw } {
    if from.is_obj() && vm.h.objs[from.id().to_u64()].cls == Cls.Array && vm.h.objs[from.id().to_u64()].proto != vm.r.array {
        let c: Val = vm.get_name(from, vm.a.constructor)?
        if c.is_obj() {
            let s: Val = vm.get_key(c, vm.a.sym_species)?
            if !s.is_nullish() { return vm.keep(vm.construct(s, [Val.size(n)], s)?) }
        }
    }
    vm.keep(vm.new_array([]))
}

/// Appends or defines element `i`, taking the dense path for ordinary arrays.
pub fn Vm.put_at(mut vm: Vm, o: Val, i: u64, v: Val) needs { Host } fails { Throw } {
    if !vm.define(o.id(), at_index(i), v, F_ALL)? { fail vm.type_error("Cannot add property $i, object is not extensible") }
}

priv fn at_index(i: u64) -> Key { Key { idx: i.to_u32(), id: NONE } }

/// Whether the elements can be edited directly: a plain dense array without holes or limits.
pub fn Vm.dense(vm: Vm, o: u32) -> bool {
    let x: view Obj = vm.h.objs[o.to_u64()]
    if x.cls != Cls.Array || x.flags & (O_SPARSE | O_FROZEN_EXT | O_ELEMS_FROZEN | O_ELEMS_SEALED) != 0 { return false }
    for v in x.elems { if v.is_empty() { return false } }
    true
}

pub fn Vm.set_len(mut vm: Vm, o: Val, n: u64) needs { Host } fails { Throw } {
    let _ = vm.set(o, named(vm.a.length), Val.size(n), true)?
}

/// Calls `f(value, index, array)` for each present element until `visit` answers false.
/// `mode`: 0 forEach, 1 map, 2 filter, 3 some, 4 every, 5 find, 6 findIndex, 7 findLast, 8 findLastIndex.
pub fn Vm.each(mut vm: Vm, this_val: Val, args: Args, mode: u8) -> Val needs { Host } fails { Throw } {
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let f: Val = vm.arg(args, 0)
    vm.need_fn(f)?
    let out: Val = if mode == 1 { vm.species(o, n)? } else if mode == 2 { vm.species(o, 0)? } else { UNDEF }
    let kept: u64 = 0
    let back: bool = mode == 7 || mode == 8
    for step in 0..n {
        vm.burn(4)?
        let i: u64 = if back { n - 1 - step } else { step }
        let k: Key = at_index(i)
        if mode < 5 && !vm.has(o.id(), k)? { continue }
        let v: Val = vm.get(o, k)?
        vm.roots.push(v)
        let r: Val = vm.call(f, vm.arg(args, 1), [v, Val.size(i), o])?
        let yes: bool = vm.truthy(r)
        match mode {
            1 => vm.put_at(out, i, r)?,
            2 => {
                if yes {
                    vm.put_at(out, kept, v)?
                    kept += 1
                }
            },
            3 => { if yes { return TRUE } },
            4 => { if !yes { return FALSE } },
            5 | 7 => { if yes { return v } },
            6 | 8 => { if yes { return Val.size(i) } },
            _ => {},
        }
        let _ = try vm.roots.pop()
        vm.burn(8)?
    }
    if mode == 1 && vm.h.objs[out.id().to_u64()].elems.len() < n && vm.h.objs[out.id().to_u64()].cls == Cls.Array { vm.grow(out.id(), n)? }
    match mode { 1 | 2 => out, 3 => FALSE, 4 => TRUE, 6 | 8 => Val.int(-1), _ => UNDEF }
}

pub fn Vm.fold(mut vm: Vm, this_val: Val, args: Args, back: bool) -> Val needs { Host } fails { Throw } {
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let f: Val = vm.arg(args, 0)
    vm.need_fn(f)?
    let acc: Val = if args.n > 1 { vm.arg(args, 1) } else { EMPTY }
    for step in 0..n {
        vm.burn(4)?
        let i: u64 = if back { n - 1 - step } else { step }
        if !vm.has(o.id(), at_index(i))? { continue }
        let v: Val = vm.get(o, at_index(i))?
        if acc.is_empty() {
            acc = v
            continue
        }
        vm.roots.push(acc)
        acc = vm.call(f, UNDEF, [acc, v, Val.size(i), o])?
        let _ = try vm.roots.pop()
        vm.burn(8)?
    }
    if acc.is_empty() { fail vm.type_error("Reduce of empty array with no initial value") }
    acc
}

/// Stable merge sort calling script comparators, so a throwing comparator leaves `xs` intact.
pub fn Vm.sort_vals(mut vm: Vm, move xs: Vec<Val>, f: Val) -> Vec<Val> needs { Host } fails { Throw } {
    let keys: Vec<Val> = []
    if f.is_undef() {
        for x in xs { keys.push(vm.keep(Val.str_id(vm.to_str(x)?))) }
    }
    let n: u64 = xs.len()
    let order: Vec<u32> = []
    for i in 0..n { order.push(i.to_u32()) }
    let width: u64 = 1
    while width < n {
        let next: Vec<u32> = Vec.with_capacity(n)
        let lo: u64 = 0
        while lo < n {
            let mid: u64 = std.num.min(lo + width, n)
            let hi: u64 = std.num.min(lo + width * 2, n)
            let a: u64 = lo
            let b: u64 = mid
            while a < mid && b < hi {
                let x: u64 = order[a].to_u64()
                let y: u64 = order[b].to_u64()
                let take_b: bool = if f.is_undef() { vm.h.str_cmp(keys[x].id(), keys[y].id()) > 0 } else {
                    let r: Val = vm.call(f, UNDEF, [xs[x], xs[y]])?
                    vm.burn(8)?
                    vm.to_num(r)? > 0.0
                }
                if take_b {
                    next.push(order[b])
                    b += 1
                } else {
                    next.push(order[a])
                    a += 1
                }
            }
            for i in a..mid { next.push(order[i]) }
            for i in b..hi { next.push(order[i]) }
            lo = hi
        }
        order = next
        width *= 2
    }
    order.map { i => xs[i.to_u64()] }
}

/// The present, defined elements (rooted), and how many were undefined.
pub fn Vm.sortable(mut vm: Vm, o: Val, n: u64) -> (Vec<Val>, u64) needs { Host } fails { Throw } {
    let xs: Vec<Val> = []
    let undefined: u64 = 0
    for i in 0..n {
        vm.burn(4)?
        if !vm.has(o.id(), at_index(i))? { continue }
        let v: Val = vm.get(o, at_index(i))?
        if v.is_undef() { undefined += 1 } else { xs.push(vm.keep(v)) }
    }
    (xs, undefined)
}

pub fn Vm.flat_into(mut vm: Vm, out: Val, from: Val, depth: f64, level: u32) needs { Host } fails { Throw } {
    if level > 100 { fail vm.range_error("Maximum call stack size exceeded") }
    for i in 0..vm.length_of(from)? {
        vm.burn(4)?
        if !vm.has(from.id(), at_index(i))? { continue }
        let v: Val = vm.get(from, at_index(i))?
        if depth > 0.0 && v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.Array {
            vm.flat_into(out, v, depth - 1.0, level + 1)?
        } else {
            vm.h.charge(8)
            vm.h.objs[out.id().to_u64()].elems.push(v)
            if vm.h.over { vm.need(1)? }
        }
    }
}

/// Joins elements, printing cycles as empty.
pub fn Vm.join_array(mut vm: Vm, o: Val, sep: str) -> Val needs { Host } fails { Throw } {
    for v in vm.joining { if v.same(o) { return vm.h.str("") } }
    vm.joining.push(o)
    let r: Result<Val, Throw> = try vm.join_inner(o, sep)
    let _ = try vm.joining.pop()
    match r { .Ok(v) => v, .Err(e) => fail e }
}

pub fn Vm.join_inner(mut vm: Vm, o: Val, sep: str) -> Val needs { Host } fails { Throw } {
    let glue: Val = vm.keep(vm.h.str(sep))
    let acc: Val = vm.h.str("")
    let n: u64 = vm.length_of(o)?
    if n > 1 && sep.len() > 0 { vm.need((n - 1) * 8)? }
    for i in 0..n {
        vm.burn(4)?
        vm.roots.push(acc)
        if i > 0 { acc = vm.join(acc.id(), glue.id())? }
        vm.roots.push(acc)
        let v: Val = vm.get(o, at_index(i))?
        if !v.is_nullish() {
            let s: u32 = vm.to_str(v)?
            acc = vm.join(acc.id(), s)?
        }
        vm.roots.truncate(vm.roots.len() - 2)
    }
    acc
}

/// Moves elements `from..n` to start at `to`, preserving holes.
pub fn Vm.shift_range(mut vm: Vm, o: Val, from: u64, to: u64, n: u64) needs { Host } fails { Throw } {
    if from == to || n <= from { return }
    for step in 0..n - from {
        vm.burn(4)?
        let i: u64 = if to > from { n - from - 1 - step } else { step }
        if vm.has(o.id(), at_index(from + i))? {
            let v: Val = vm.get(o, at_index(from + i))?
            let _ = vm.set(o, at_index(to + i), v, true)?
        } else {
            let _ = vm.delete(o.id(), at_index(to + i))?
        }
    }
}

pub fn Vm.index_of(mut vm: Vm, this_val: Val, args: Args, back: bool) -> Val needs { Host } fails { Throw } {
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    if n == 0 { return Val.int(-1) }
    let x: Val = vm.arg(args, 0)
    if back {
        let from: f64 = if args.n > 1 { vm.to_int(vm.arg(args, 1))? } else { n.to_f64() - 1.0 }
        let i: f64 = if from < 0.0 { n.to_f64() + from } else { std.num.min(from, n.to_f64() - 1.0) }
        while i >= 0.0 {
            vm.burn(4)?
            if vm.has(o.id(), at_index(i.to_u64()))? {
                let v: Val = vm.get(o, at_index(i.to_u64()))?
                if vm.strict_eq(v, x) { return Val.num(i) }
            }
            i = i - 1.0
        }
        return Val.int(-1)
    }
    for i in vm.to_pos(vm.arg(args, 1), n, 0)?..n {
        vm.burn(4)?
        if !vm.has(o.id(), at_index(i))? { continue }
        let v: Val = vm.get(o, at_index(i))?
        if vm.strict_eq(v, x) { return Val.size(i) }
    }
    Val.int(-1)
}
== Array_static
Array/1:
    let id: u32 = vm.made(args, .Array, vm.r.array)?
    if args.n == 1 && vm.arg(args, 0).is_num() {
        let x: f64 = vm.arg(args, 0).f()
        if x < 0.0 || x.trunc() != x || x > 4294967295.0 { fail vm.range_error("Invalid array length") }
        vm.roots.push(Val.obj_id(id))
        vm.grow(id, x.to_u64())?
    } else {
        for i in 0..args.n { vm.h.objs[id.to_u64()].elems.push(vm.arg(args, i)) }
        vm.h.charge(args.n.to_u64() * 8)
    }
    Val.obj_id(id)
isArray/1:
    let v: Val = vm.arg(args, 0)
    while v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.Proxy { v = vm.h.objs[v.id().to_u64()].prim }
    Val.of_bool(v.is_obj() && vm.h.objs[v.id().to_u64()].cls == Cls.Array)
of/0:
    let out: Val = vm.keep(if vm.is_ctor(this_val) { vm.construct(this_val, [Val.int(args.n.to_i64())], this_val)? } else { vm.new_array([]) })
    for i in 0..args.n { vm.put_at(out, i.to_u64(), vm.arg(args, i))? }
    vm.set_len(out, args.n.to_u64())?
    out
from/1:
    let source: Val = vm.arg(args, 0)
    let f: Val = vm.arg(args, 1)
    if !f.is_undef() { vm.need_fn(f)? }
    if source.is_nullish() { fail vm.type_error("Array.from requires an array-like or iterable object") }
    let it: Val = vm.get_key(source, vm.a.sym_iterator)?
    let items: Vec<Val> = []
    if it.is_nullish() {
        let o: Val = vm.keep(Val.obj_id(vm.to_object(source)?))
        items = vm.list_of(o)?
    } else {
        items = vm.iterate(source)?
    }
    let out: Val = vm.keep(if vm.is_ctor(this_val) { vm.construct(this_val, [], this_val)? } else { vm.new_array([]) })
    for i in 0..items.len() {
        vm.burn(4)?
        let v: Val = if f.is_undef() { items[i] } else { vm.call(f, vm.arg(args, 2), [items[i], Val.size(i)])? }
        vm.put_at(out, i, v)?
    }
    vm.set_len(out, items.len())?
    out
get:@@species/0: this_val
