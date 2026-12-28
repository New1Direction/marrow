/// Array.prototype.
namespace marrow.js

pub fn Vm.array_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {
    if id < N_ARRAYP_AT { vm.array_static_native(id, this_val, args)? } else { vm.arrayp_native(id, this_val, args)? }
}
== Arrayp
at/1:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    let n: f64 = vm.length_of(o)?.to_f64()
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    let k: f64 = if i < 0.0 { n + i } else { i }
    if k < 0.0 || k >= n { UNDEF } else { vm.get(o, at_index(k.to_u64()))? }
push/1:
    if this_val.is_obj() && vm.h.objs[this_val.id().to_u64()].cls == Cls.Array && vm.h.objs[this_val.id().to_u64()].flags & (O_SPARSE | O_FROZEN_EXT | O_ELEMS_FROZEN | O_ELEMS_SEALED) == 0 {
        let at: u64 = this_val.id().to_u64()
        vm.h.charge(args.n.to_u64() * 8)
        for i in 0..args.n { vm.h.objs[at].elems.push(vm.arg(args, i)) }
        return Val.size(vm.h.objs[at].elems.len())
    }
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    let n: u64 = vm.length_of(o)?
    for i in 0..args.n { vm.burn(4)?; let _ = vm.set(o, at_index(n + i.to_u64()), vm.arg(args, i), true)? }
    vm.set_len(o, n + args.n.to_u64())?
    Val.size(n + args.n.to_u64())
pop/0:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    let n: u64 = vm.length_of(o)?
    if n == 0 {
        vm.set_len(o, 0)?
        return UNDEF
    }
    let v: Val = vm.get(o, at_index(n - 1))?
    if !vm.delete(o.id(), at_index(n - 1))? { fail vm.type_error("Cannot delete property of array") }
    vm.set_len(o, n - 1)?
    v
shift/0:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    let n: u64 = vm.length_of(o)?
    if n == 0 {
        vm.set_len(o, 0)?
        return UNDEF
    }
    let first: Val = vm.get(o, at_index(0))?
    if vm.dense(o.id()) {
        vm.h.objs[o.id().to_u64()].elems.drop_front(1)
        return first
    }
    vm.shift_range(o, 1, 0, n)?
    let _ = vm.delete(o.id(), at_index(n - 1))?
    vm.set_len(o, n - 1)?
    first
unshift/1:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    let n: u64 = vm.length_of(o)?
    let k: u64 = args.n.to_u64()
    if vm.dense(o.id()) {
        let all: Vec<Val> = []
        for i in 0..args.n { all.push(vm.arg(args, i)) }
        all.append_copy(vm.h.objs[o.id().to_u64()].elems)
        vm.h.charge(k * 8)
        vm.h.objs[o.id().to_u64()].elems = all
        return Val.size(n + k)
    }
    if k > 0 { vm.shift_range(o, 0, k, n)? }
    for i in 0..args.n { vm.burn(4)?; let _ = vm.set(o, at_index(i.to_u64()), vm.arg(args, i), true)? }
    vm.set_len(o, n + k)?
    Val.size(n + k)
splice/2:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let start: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let count: u64 = if args.n == 0 { 0 } else if args.n == 1 { n - start } else { std.num.min(std.num.max(vm.to_int(vm.arg(args, 1))?, 0.0), (n - start).to_f64()).to_u64() }
    let gone: Val = vm.species(o, count)?
    for i in 0..count { vm.burn(4)?; if vm.has(o.id(), at_index(start + i))? { vm.put_at(gone, i, vm.get(o, at_index(start + i))?)? } }
    vm.set_len(gone, count)?
    let add: Vec<Val> = []
    for i in 2..std.num.max(args.n, 2) { add.push(vm.arg(args, i)) }
    if vm.dense(o.id()) {
        let tail: Vec<Val> = vm.h.objs[o.id().to_u64()].elems.slice(start + count, n)
        vm.h.charge(add.len() * 8)
        vm.h.objs[o.id().to_u64()].elems.truncate(start)
        vm.h.objs[o.id().to_u64()].elems.append_copy(add)
        vm.h.objs[o.id().to_u64()].elems.append_copy(tail)
        return gone
    }
    vm.shift_range(o, start + count, start + add.len(), n)?
    let left: u64 = n - count + add.len()
    let i: u64 = n
    while i > left {
        vm.burn(4)?
        let _ = vm.delete(o.id(), at_index(i - 1))?
        i -= 1
    }
    for j in 0..add.len() { let _ = vm.set(o, at_index(start + j), add[j], true)? }
    vm.set_len(o, left)?
    gone
slice/2:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let from: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let to: u64 = std.num.max(vm.to_pos(vm.arg(args, 1), n, n)?, from)
    let out: Val = vm.species(o, to - from)?
    vm.need((to - from) * 8)?
    if vm.dense(o.id()) && vm.dense(out.id()) {
        let part: Vec<Val> = vm.h.objs[o.id().to_u64()].elems.slice(from, to)
        vm.h.charge(part.len() * 8)
        vm.h.objs[out.id().to_u64()].elems = part
        return out
    }
    for i in from..to { vm.burn(4)?; if vm.has(o.id(), at_index(i))? { vm.put_at(out, i - from, vm.get(o, at_index(i))?)? } }
    vm.set_len(out, to - from)?
    out
concat/1:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let out: Val = vm.species(o, 0)?
    let n: u64 = 0
    for i in 0..args.n + 1 {
        vm.burn(4)?
        let part: Val = if i == 0 { o } else { vm.arg(args, i - 1) }
        let spread: bool = part.is_obj() && vm.h.objs[part.id().to_u64()].cls == Cls.Array
        if !spread {
            vm.put_at(out, n, part)?
            n += 1
            continue
        }
        let len: u64 = vm.length_of(part)?
        vm.need(len * 8)?
        for k in 0..len { vm.burn(4)?; if vm.has(part.id(), at_index(k))? { vm.put_at(out, n + k, vm.get(part, at_index(k))?)? } }
        n += len
    }
    vm.set_len(out, n)?
    out
join/1:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let sep: str = if vm.arg(args, 0).is_undef() { "," } else { vm.to_text(vm.arg(args, 0))? }
    vm.join_array(o, sep)?
toString/0:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let f: Val = vm.get_str(o, "join")?
    if vm.callable(f) { return vm.call(f, o, [])? }
    let s: str = vm.class_tag(o)?
    vm.h.str(s)
toLocaleString/0:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    vm.join_array(o, ",")?
reverse/0:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    if vm.dense(o.id()) {
        vm.h.objs[o.id().to_u64()].elems.reverse()
        return o
    }
    let n: u64 = vm.length_of(o)?
    for i in 0..n / 2 {
        vm.burn(4)?
        let j: u64 = n - 1 - i
        let a: bool = vm.has(o.id(), at_index(i))?
        let b: bool = vm.has(o.id(), at_index(j))?
        let x: Val = vm.keep(vm.get(o, at_index(i))?)
        let y: Val = vm.keep(vm.get(o, at_index(j))?)
        if b { let _ = vm.set(o, at_index(i), y, true)? } else { let _ = vm.delete(o.id(), at_index(i))? }
        if a { let _ = vm.set(o, at_index(j), x, true)? } else { let _ = vm.delete(o.id(), at_index(j))? }
    }
    o
indexOf/1: vm.index_of(this_val, args, false)?
lastIndexOf/1: vm.index_of(this_val, args, true)?
includes/1:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    for i in vm.to_pos(vm.arg(args, 1), n, 0)?..n {
        vm.burn(4)?
        let v: Val = vm.get(o, at_index(i))?
        if vm.same_value(v, vm.arg(args, 0), false) { return TRUE }
    }
    FALSE
forEach/1: vm.each(this_val, args, 0)?
map/1: vm.each(this_val, args, 1)?
filter/1: vm.each(this_val, args, 2)?
some/1: vm.each(this_val, args, 3)?
every/1: vm.each(this_val, args, 4)?
find/1: vm.each(this_val, args, 5)?
findIndex/1: vm.each(this_val, args, 6)?
findLast/1: vm.each(this_val, args, 7)?
findLastIndex/1: vm.each(this_val, args, 8)?
reduce/1: vm.fold(this_val, args, false)?
reduceRight/1: vm.fold(this_val, args, true)?
sort/1:
    let f: Val = vm.arg(args, 0)
    if !f.is_undef() { vm.need_fn(f)? }
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let (xs, undefined) = vm.sortable(o, n)?
    let sorted: Vec<Val> = vm.sort_vals(xs, f)?
    let i: u64 = 0
    for v in sorted {
        let _ = vm.set(o, at_index(i), v, true)?
        i += 1
    }
    for _u in 0..undefined {
        vm.burn(4)?
        let _ = vm.set(o, at_index(i), UNDEF, true)?
        i += 1
    }
    for k in i..n { vm.burn(4)?; let _ = vm.delete(o.id(), at_index(k))? }
    o
toSorted/1:
    let f: Val = vm.arg(args, 0)
    if !f.is_undef() { vm.need_fn(f)? }
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let xs: Vec<Val> = []
    let undefined: u64 = 0
    for v in vm.list_of(o)? { if v.is_undef() { undefined += 1 } else { xs.push(vm.keep(v)) } }
    let sorted: Vec<Val> = vm.sort_vals(xs, f)?
    for _i in 0..undefined { sorted.push(UNDEF) }
    let _ = n
    vm.new_array(sorted)
toReversed/0:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let xs: Vec<Val> = vm.list_of(o)?
    xs.reverse()
    vm.new_array(xs)
toSpliced/2:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let xs: Vec<Val> = vm.list_of(o)?
    let n: u64 = xs.len()
    let start: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let count: u64 = if args.n == 0 { 0 } else if args.n == 1 { n - start } else { std.num.min(std.num.max(vm.to_int(vm.arg(args, 1))?, 0.0), (n - start).to_f64()).to_u64() }
    let out: Vec<Val> = xs.slice(0, start)
    for i in 2..std.num.max(args.n, 2) { out.push(vm.arg(args, i)) }
    for i in start + count..n { out.push(xs[i]) }
    vm.new_array(out)
with/2:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let xs: Vec<Val> = vm.list_of(o)?
    let i: f64 = vm.to_int(vm.arg(args, 0))?
    let k: f64 = if i < 0.0 { xs.len().to_f64() + i } else { i }
    if k < 0.0 || k >= xs.len().to_f64() { fail vm.range_error("Invalid index") }
    xs[k.to_u64()] = vm.arg(args, 1)
    vm.new_array(xs)
fill/1:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let from: u64 = vm.to_pos(vm.arg(args, 1), n, 0)?
    for i in from..std.num.max(vm.to_pos(vm.arg(args, 2), n, n)?, from) { vm.burn(4)?; let _ = vm.set(o, at_index(i), vm.arg(args, 0), true)? }
    o
copyWithin/2:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let n: u64 = vm.length_of(o)?
    let to: u64 = vm.to_pos(vm.arg(args, 0), n, 0)?
    let from: u64 = vm.to_pos(vm.arg(args, 1), n, 0)?
    let end: u64 = vm.to_pos(vm.arg(args, 2), n, n)?
    let count: u64 = std.num.min(if end > from { end - from } else { 0 }, n - to)
    for step in 0..count {
        vm.burn(4)?
        let i: u64 = if from < to { count - 1 - step } else { step }
        if vm.has(o.id(), at_index(from + i))? {
            let v: Val = vm.get(o, at_index(from + i))?
            let _ = vm.set(o, at_index(to + i), v, true)?
        } else { let _ = vm.delete(o.id(), at_index(to + i))? }
    }
    o
flat/0:
    let o: Val = vm.keep(Val.obj_id(vm.to_object(this_val)?))
    let depth: f64 = if vm.arg(args, 0).is_undef() { 1.0 } else { vm.to_int(vm.arg(args, 0))? }
    let out: Val = vm.keep(vm.new_array([]))
    vm.flat_into(out, o, depth, 0)?
    out
flatMap/1:
    let mapped: Val = vm.keep(vm.each(this_val, args, 1)?)
    let out: Val = vm.keep(vm.new_array([]))
    vm.flat_into(out, mapped, 1.0, 0)?
    out
keys/0:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    vm.new_iterator(o, 1, 0)
entries/0:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    vm.new_iterator(o, 2, 0)
values/0:
    let o: Val = Val.obj_id(vm.to_object(this_val)?)
    vm.new_iterator(o, 0, 0)
