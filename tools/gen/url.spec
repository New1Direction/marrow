/// URL and URLSearchParams, over the standard library's WHATWG parser.
namespace marrow.js

/// URL objects keep their href in `prim`; `slots`-free, so every getter reparses a short string.
pub fn Vm.url_of(mut vm: Vm, v: Val) -> std.url.Url fails { Throw } {
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != Cls.Host || vm.h.objs[v.id().to_u64()].data != NONE || !vm.h.objs[v.id().to_u64()].prim.is_str() {
        fail vm.type_error("Illegal invocation")
    }
    let text: str = vm.h.text(vm.h.objs[v.id().to_u64()].prim.id())
    std.url.parse(text) catch { _ => fail vm.type_error("Invalid URL") }
}

pub fn url_origin(u: std.url.Url) -> str {
    if u.scheme != "http" && u.scheme != "https" && u.scheme != "ws" && u.scheme != "wss" && u.scheme != "ftp" { return "null" }
    "${u.scheme}://${url_host(u)}"
}

pub fn url_host(u: std.url.Url) -> str { if u.port is .Some(p) { "${u.host}:$p" } else { u.host.clone() } }

pub fn Vm.make_url(mut vm: Vm, args: Args) -> Option<std.url.Url> needs { Host } fails { Throw } {
    let text: str = vm.to_text(vm.arg(args, 0))?
    if vm.arg(args, 1).is_undef() { return (try std.url.parse(text)).ok() }
    let base: str = vm.to_text(vm.arg(args, 1))?
    (try std.url.resolve(base, text)).ok()
}

/// Query pairs live in `elems` as alternating name and value strings; `prim` is the owning URL.
pub fn Vm.pairs(mut vm: Vm, v: Val) -> u64 fails { Throw } {
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != Cls.Host || vm.h.objs[v.id().to_u64()].flags & O_SPARSE == 0 { fail vm.type_error("Illegal invocation") }
    v.id().to_u64()
}

pub fn Vm.new_params(mut vm: Vm, query: str, owner: Val) -> Val {
    let id: u32 = vm.h.obj(.Host, vm.url_params)
    let at: u64 = id.to_u64()
    vm.h.objs[at].flags = O_SPARSE
    vm.h.objs[at].prim = owner
    vm.roots.push(Val.obj_id(id))
    vm.load_pairs(at, query)
    Val.obj_id(id)
}

pub fn Vm.load_pairs(mut vm: Vm, at: u64, query: str) {
    vm.h.objs[at].elems.clear()
    for part in query.split("&") {
        if part.is_empty() { continue }
        let eq: u64 = part.find("=") ?? part.len()
        for text in [part[0..eq].clone(), if eq < part.len() { part[eq + 1..].clone() } else { "" }] {
            let s: Val = vm.h.str(form_decode(text))
            vm.h.charge(8)
            vm.h.objs[at].elems.push(s)
        }
    }
}

/// Percent and plus decoding that leaves malformed escapes alone.
pub fn form_decode(s: str) -> str {
    let b: [u8] = s
    let out: Vec<u8> = []
    let i: u64 = 0
    while i < b.len() {
        if b[i] == '%' && i + 2 < b.len() + 0 {
            if hex_digit(b[i + 1]) is .Some(hi) {
                if hex_digit(b[i + 2]) is .Some(lo) {
                    out.push((hi * 16 + lo).to_u8())
                    i += 3
                    continue
                }
            }
        }
        out.push(if b[i] == '+' { ' ' } else { b[i] })
        i += 1
    }
    std.text.from_utf8_lossy(out)
}

pub fn Vm.pairs_text(mut vm: Vm, at: u64) -> str {
    let out: str = ""
    for i in 0..vm.h.objs[at].elems.len() {
        if i > 0 { out.push(if i % 2 == 0 { "&" } else { "=" }) }
        let part: str = vm.h.text(vm.h.objs[at].elems[i].id())
        std.url.encode_form(mut out, part)
    }
    out
}

/// Writes changed pairs back into the URL they came from.
pub fn Vm.pairs_changed(mut vm: Vm, at: u64) {
    let owner: Val = vm.h.objs[at].prim
    if !owner.is_obj() { return }
    let q: str = vm.pairs_text(at)
    let href: str = vm.h.text(vm.h.objs[owner.id().to_u64()].prim.id())
    let hash: u64 = href.find("#") ?? href.len()
    let cut: u64 = std.num.min(href.find("?") ?? hash, hash)
    let next: str = href[0..cut].clone()
    if !q.is_empty() {
        next.push("?")
        next.push(q)
    }
    next.push(href[hash..])
    let v: Val = vm.h.str(next)
    vm.h.objs[owner.id().to_u64()].prim = v
}

pub fn Vm.set_url_part(mut vm: Vm, v: Val, args: Args, part: str) -> Val needs { Host } fails { Throw } {
    let u: std.url.Url = vm.url_of(v)?
    let x: str = vm.to_text(vm.arg(args, 0))?
    let scheme: str = u.scheme.clone()
    let host: str = url_host(u)
    let path: str = u.path.clone()
    let query: str = if u.query is .Some(q) { "?$q" } else { "" }
    let frag: str = if u.fragment is .Some(f) { "#$f" } else { "" }
    if part == "href" {
        let whole: std.url.Url = std.url.parse(x) catch { _ => fail vm.type_error("Invalid URL") }
        let s: Val = vm.h.str(whole.text)
        vm.h.objs[v.id().to_u64()].prim = s
        return UNDEF
    }
    if part == "hash" { frag = if x.is_empty() || x == "#" { "" } else if x.starts_with("#") { x } else { "#$x" } }
        else if part == "search" { query = if x.is_empty() || x == "?" { "" } else if x.starts_with("?") { x.replace("#", "%23") } else { "?${x.replace("#", "%23")}" } }
        else if part == "pathname" { path = (if x.starts_with("/") { x } else { "/$x" }).replace("?", "%3F").replace("#", "%23") }
        else if part == "protocol" { scheme = x.replace(":", "") }
        else if part == "host" { host = x }
        else if part == "hostname" { host = if u.port is .Some(p) { "$x:$p" } else { x } }
        else if part == "port" { host = if x.is_empty() { u.host.clone() } else { "${u.host}:$x" } }
    let user: str = if u.userinfo.is_empty() { "" } else { "${u.userinfo}@" }
    // An invalid new part leaves the URL unchanged, as the specification requires.
    if (try std.url.parse("$scheme://$user$host$path$query$frag")).ok() is .Some(next) {
        let s: Val = vm.h.str(next.text)
        vm.h.objs[v.id().to_u64()].prim = s
    }
    UNDEF
}
== Url
URL/1:
    vm.need_new(args, "URL")?
    let .Some(u) = vm.make_url(args)? else { fail vm.type_error("Invalid URL") }
    let id: u32 = vm.made(args, .Host, vm.url_proto)?
    let s: Val = vm.h.str(u.text)
    vm.h.objs[id.to_u64()].prim = s
    Val.obj_id(id)
canParse/1: Val.of_bool(vm.make_url(args)?.is_some())
parse/1:
    let .Some(u) = vm.make_url(args)? else { return NULL }
    let id: u32 = vm.h.obj(.Host, vm.url_proto)
    let s: Val = vm.h.str(u.text)
    vm.h.objs[id.to_u64()].prim = s
    Val.obj_id(id)
get:href/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(u.text)
get:origin/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(url_origin(u))
get:protocol/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str("${u.scheme}:")
get:username/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(u.userinfo[0..(u.userinfo.find(":") ?? u.userinfo.len())])
get:password/0:
    let u: std.url.Url = vm.url_of(this_val)?
    let at: u64 = u.userinfo.find(":") ?? u.userinfo.len()
    vm.h.str(if at < u.userinfo.len() { u.userinfo[at + 1..].clone() } else { "" })
get:host/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(url_host(u))
get:hostname/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(u.host)
get:port/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(if u.port is .Some(p) { "$p" } else { "" })
get:pathname/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(u.path)
get:search/0:
    let u: std.url.Url = vm.url_of(this_val)?
    let q: str = u.query ?? ""
    vm.h.str(if q.is_empty() { "" } else { "?$q" })
get:hash/0:
    let u: std.url.Url = vm.url_of(this_val)?
    let f: str = u.fragment ?? ""
    vm.h.str(if f.is_empty() { "" } else { "#$f" })
get:searchParams/0:
    let u: std.url.Url = vm.url_of(this_val)?
    let q: str = u.query ?? ""
    vm.new_params(q, this_val)
setHref/1: vm.set_url_part(this_val, args, "href")?
setProtocol/1: vm.set_url_part(this_val, args, "protocol")?
setHost/1: vm.set_url_part(this_val, args, "host")?
setHostname/1: vm.set_url_part(this_val, args, "hostname")?
setPort/1: vm.set_url_part(this_val, args, "port")?
setPathname/1: vm.set_url_part(this_val, args, "pathname")?
setSearch/1: vm.set_url_part(this_val, args, "search")?
setHash/1: vm.set_url_part(this_val, args, "hash")?
urlToString/0:
    let u: std.url.Url = vm.url_of(this_val)?
    vm.h.str(u.text)
URLSearchParams/0:
    vm.need_new(args, "URLSearchParams")?
    let v: Val = vm.arg(args, 0)
    let out: Val = vm.new_params("", UNDEF)
    let at: u64 = out.id().to_u64()
    if v.is_undef() { return out }
    if !v.is_obj() {
        let s: str = vm.to_text(v)?
        vm.load_pairs(at, if s.starts_with("?") { s[1..].clone() } else { s })
        return out
    }
    let it: Val = vm.get_key(v, vm.a.sym_iterator)?
    if it.is_nullish() {
        for k in vm.own_keys(v.id())? {
            if !vm.enumerable(v.id(), k)? { continue }
            let kv: Val = vm.keep(vm.key_to_val(k))
            let x: Val = vm.get(v, k)?
            let s: Val = Val.str_id(vm.to_str(x)?)
            vm.h.objs[at].elems.push(kv)
            vm.h.objs[at].elems.push(s)
        }
        return out
    }
    for pair in vm.iterate(v)? {
        let two: Vec<Val> = vm.list_of(pair)?
        if two.len() != 2 { fail vm.type_error("Each query pair must be an iterable [name, value] tuple") }
        for x in two {
            let s: Val = Val.str_id(vm.to_str(x)?)
            vm.h.objs[at].elems.push(s)
        }
    }
    out
paramGet/1:
    let at: u64 = vm.pairs(this_val)?
    let name: u32 = vm.to_str(vm.arg(args, 0))?
    for i in 0..vm.h.objs[at].elems.len() / 2 { if vm.h.str_eq(vm.h.objs[at].elems[i * 2].id(), name) { return vm.h.objs[at].elems[i * 2 + 1] } }
    NULL
paramGetAll/1:
    let at: u64 = vm.pairs(this_val)?
    let name: u32 = vm.to_str(vm.arg(args, 0))?
    let out: Vec<Val> = []
    for i in 0..vm.h.objs[at].elems.len() / 2 { if vm.h.str_eq(vm.h.objs[at].elems[i * 2].id(), name) { out.push(vm.h.objs[at].elems[i * 2 + 1]) } }
    vm.new_array(out)
paramHas/1:
    let at: u64 = vm.pairs(this_val)?
    let name: u32 = vm.to_str(vm.arg(args, 0))?
    for i in 0..vm.h.objs[at].elems.len() / 2 { if vm.h.str_eq(vm.h.objs[at].elems[i * 2].id(), name) { return TRUE } }
    FALSE
paramAppend/2:
    let at: u64 = vm.pairs(this_val)?
    for i in 0..2u32 {
        let s: Val = Val.str_id(vm.to_str(vm.arg(args, i))?)
        vm.h.charge(8)
        vm.h.objs[at].elems.push(s)
    }
    vm.pairs_changed(at)
    UNDEF
paramSet/2:
    let at: u64 = vm.pairs(this_val)?
    let name: u32 = vm.to_str(vm.arg(args, 0))?
    vm.roots.push(Val.str_id(name))
    let value: Val = vm.keep(Val.str_id(vm.to_str(vm.arg(args, 1))?))
    let out: Vec<Val> = []
    let done: bool = false
    for i in 0..vm.h.objs[at].elems.len() / 2 {
        let k: Val = vm.h.objs[at].elems[i * 2]
        if !vm.h.str_eq(k.id(), name) {
            out.push(k)
            out.push(vm.h.objs[at].elems[i * 2 + 1])
        } else if !done {
            done = true
            out.push(k)
            out.push(value)
        }
    }
    if !done {
        out.push(Val.str_id(name))
        out.push(value)
    }
    vm.h.objs[at].elems = out
    vm.pairs_changed(at)
    UNDEF
paramDelete/1:
    let at: u64 = vm.pairs(this_val)?
    let name: u32 = vm.to_str(vm.arg(args, 0))?
    let out: Vec<Val> = []
    for i in 0..vm.h.objs[at].elems.len() / 2 {
        let k: Val = vm.h.objs[at].elems[i * 2]
        if !vm.h.str_eq(k.id(), name) {
            out.push(k)
            out.push(vm.h.objs[at].elems[i * 2 + 1])
        }
    }
    vm.h.objs[at].elems = out
    vm.pairs_changed(at)
    UNDEF
paramSort/0:
    let at: u64 = vm.pairs(this_val)?
    let n: u64 = vm.h.objs[at].elems.len() / 2
    // Insertion sort: stable, and query strings are short.
    for i in 1..std.num.max(n, 1) {
        let j: u64 = i
        while j > 0 && vm.h.str_cmp(vm.h.objs[at].elems[j * 2 - 2].id(), vm.h.objs[at].elems[j * 2].id()) > 0 {
            for d in 0..2u64 {
                let t: Val = vm.h.objs[at].elems[j * 2 + d]
                vm.h.objs[at].elems[j * 2 + d] = vm.h.objs[at].elems[j * 2 - 2 + d]
                vm.h.objs[at].elems[j * 2 - 2 + d] = t
            }
            j -= 1
        }
    }
    vm.pairs_changed(at)
    UNDEF
paramToString/0:
    let at: u64 = vm.pairs(this_val)?
    let s: str = vm.pairs_text(at)
    vm.h.str(s)
paramForEach/1:
    let at: u64 = vm.pairs(this_val)?
    let f: Val = vm.arg(args, 0)
    vm.need_fn(f)?
    let i: u64 = 0
    while i + 1 < vm.h.objs[at].elems.len() {
        let _ = vm.call(f, vm.arg(args, 1), [vm.h.objs[at].elems[i + 1], vm.h.objs[at].elems[i], this_val])?
        i += 2
    }
    UNDEF
paramEntries/0:
    let at: u64 = vm.pairs(this_val)?
    let out: Val = vm.keep(vm.new_array([]))
    for i in 0..vm.h.objs[at].elems.len() / 2 {
        let p: Val = vm.new_array([vm.h.objs[at].elems[i * 2], vm.h.objs[at].elems[i * 2 + 1]])
        vm.h.objs[out.id().to_u64()].elems.push(p)
    }
    vm.new_iterator(out, 0, 0)
paramKeys/0:
    let at: u64 = vm.pairs(this_val)?
    let out: Vec<Val> = []
    for i in 0..vm.h.objs[at].elems.len() / 2 { out.push(vm.h.objs[at].elems[i * 2]) }
    let list: Val = vm.new_array(out)
    vm.new_iterator(list, 0, 0)
paramValues/0:
    let at: u64 = vm.pairs(this_val)?
    let out: Vec<Val> = []
    for i in 0..vm.h.objs[at].elems.len() / 2 { out.push(vm.h.objs[at].elems[i * 2 + 1]) }
    let list: Val = vm.new_array(out)
    vm.new_iterator(list, 0, 0)
get:paramSize/0: Val.size(vm.h.objs[vm.pairs(this_val)?].elems.len() / 2)
