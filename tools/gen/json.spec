/// JSON and console entry points.
namespace marrow.js

/// `console.log` formatting: strings bare, everything else as JSON where it has a form.
pub fn Vm.inspect(mut vm: Vm, v: Val) -> str needs { Host } fails { Throw } {
    if v.is_str() || !v.is_obj() { return vm.show(v) }
    let at: u64 = v.id().to_u64()
    if vm.h.objs[at].cls == Cls.Error {
        let stack: Val = vm.get_name(v, vm.a.stack)?
        return if stack.is_str() { vm.h.text(stack.id()) } else { vm.error_text(v) }
    }
    if vm.callable(v) { return vm.fn_source(v)? }
    let text: Option<Vec<u8>> = vm.json_text(v, UNDEF, UNDEF) catch { e => { if e.fatal { fail e }; .None } }
    match text { .Some(t) => std.text.from_utf8_lossy(t), .None => "[object]" }
}
== Json
parse/2:
    let s: u32 = vm.to_str(vm.arg(args, 0))?
    let text: str = vm.h.text(s)
    let v: Val = vm.json_parse(std.bytes.of_str(text))?
    let f: Val = vm.arg(args, 1)
    if !vm.callable(f) { return v }
    let holder: Val = vm.keep(vm.new_object())
    let empty: u32 = vm.h.atom_of("")
    vm.h.put(holder.id(), empty, v, F_ALL)
    vm.revive(holder, named(empty), f, 0)?
stringify/3:
    let v: Val = vm.arg(args, 0)
    match vm.json_text(v, vm.arg(args, 1), vm.arg(args, 2))? { .Some(b) => Val.str_id(vm.h.str_bytes(b)), .None => UNDEF }
log/0:
    let line: str = ""
    for i in 0..args.n {
        if i > 0 { line.push(" ") }
        line.push(vm.inspect(vm.arg(args, i))?)
    }
    // Bounded, so a chatty page cannot grow the daemon.
    if vm.log.len() < 1000 { vm.log.push(line) }
    UNDEF
