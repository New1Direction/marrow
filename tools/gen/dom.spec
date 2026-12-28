/// The arena operations behind the prelude's `$`. Node arguments are plain numbers; -1 is "none".
namespace marrow.dom

/// A navigation a page asked for.
pub struct Nav {
    pub url: str
    pub replace: bool
    pub method: str
    pub body: str
    pub content_type: str
}

/// A `fetch` waiting to be sent. `mode`: 0 same-origin, 1 cors, 2 no-cors, 3 same-origin only.
pub struct Call {
    pub id: u64
    pub method: str
    pub url: str
    pub headers: Vec<(str, str)>
    pub body: Vec<u8>
    pub credentials: bool
    pub mode: u8
    /// Header names a preflight must clear, `*` for a method alone, or empty.
    pub preflight: str
}

/// Everything a page's scripts can touch outside the JavaScript heap.
pub struct Page {
    pub dom: Dom
    pub url: str
    pub referrer: str
    pub jar: marrow.vault.Jar
    pub local: Vec<marrow.vault.StorageItem>
    pub session: Vec<marrow.vault.StorageItem>
    pub languages: Vec<str>
    pub viewport: (u32, u32)
    /// `(id, due)` in milliseconds on the monotonic clock.
    pub timers: Vec<(u64, i64)>
    pub calls: Vec<Call>
    pub aborted: Vec<u64>
    pub nav: Option<Nav>
    /// Script elements that already ran or were queued, and those a script just inserted.
    pub ran: Set<u32>
    pub scripts: Vec<u32>
    pub selectors: Map<str, Selector>
    pub started: i64
}

pub fn Page.blank() -> Page {
    Page {
        dom: Dom.new(), url: "about:blank", referrer: "", jar: marrow.vault.Jar.new(), local: [], session: [],
        languages: ["en-US"], viewport: (1280, 800), timers: [], calls: [], aborted: [], nav: .None, ran: Set.new(),
        scripts: [], selectors: Map.new(), started: 0,
    }
}

pub fn Page.origin(p: Page) -> str {
    let .Some(u) = (try std.url.parse(p.url)).ok() else { return "null" }
    marrow.js.url_origin(u)
}

/// Per-origin limit on web storage, as browsers have.
const STORAGE_QUOTA: u64 = 5_242_880

/// The host layer a page's engine runs under.
///
/// `prelude` is compiled once by [[prelude_unit]] and shared by every page. Only Marrow's own code is
/// shared: a cache of page scripts would let a site time whether another profile had loaded one.
pub layer PageHost(prelude: marrow.js.Unit): marrow.js.Host needs { marrow.net.Sys, marrow.vault.Sys } {
    fn boot(mut vm: marrow.js.Vm) -> Option<u32> { if prelude.protos.is_empty() { .None } else { .Some(vm.load(prelude, "marrow:prelude", "")) } }
    fn call(mut vm: marrow.js.Vm, id: u32, this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } { dom_native(mut vm, id, this_val, args)? }
    fn get(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> Option<marrow.js.Val> { .None }
    fn set(mut _vm: marrow.js.Vm, _data: u32, _key: u32, _v: marrow.js.Val) -> bool fails { marrow.js.Throw } { false }
    fn remove(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> bool { false }
    fn keys(mut _vm: marrow.js.Vm, _data: u32) -> Vec<str> { [] }
    fn now_ms() -> f64 { marrow.net.Sys.unix_ms().to_f64() }
    fn random() -> f64 { (random_u64() >> 11).to_f64() / 9007199254740992.0 }
}

priv fn random_u64() -> u64 needs { marrow.vault.Sys } {
    let b: Vec<u8> = Vec.filled(8, 0)
    let _ = marrow.vault.Sys.random(mut b)
    let v: u64 = 0
    for x in b { v = (v << 8) | x.to_u64() }
    v
}

/// A node argument, checked against the arena.
priv fn node_at(mut vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> u32 fails { marrow.js.Throw } {
    let v: marrow.js.Val = vm.arg(args, i)
    let id: u32 = v.index()
    if id.to_u64() >= vm.page.dom.nodes.len() { fail vm.type_error("parameter is not of type 'Node'") }
    id
}

priv fn node_val(id: u32) -> marrow.js.Val { if id == NIL { marrow.js.Val.int(-1) } else { marrow.js.Val.int(id.to_i64()) } }

/// The prelude has already converted arguments, so reading them never runs script.
priv fn text_at(mut vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> str { vm.show(vm.arg(args, i)) }

priv fn num_at(vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> f64 {
    let v: marrow.js.Val = vm.arg(args, i)
    if v.is_num() { v.f() } else { 0.0 }
}

/// Charges arena growth to the page's heap cap.
priv fn grew(mut vm: marrow.js.Vm, before: u64) fails { marrow.js.Throw } {
    let now: u64 = vm.page.dom.bytes
    if now > MAX_DOM_BYTES || vm.page.dom.nodes.len() > MAX_NODES { fail vm.range_error("The document is too large") }
    let _ = before
}

const MAX_DOM_BYTES: u64 = 67_108_864

/// Runs `body` against a parsed, cached selector. `.None` when the selector is invalid.
priv fn selector(mut vm: marrow.js.Vm, text: str) -> bool {
    if vm.page.selectors.contains(text) { return true }
    let s: Selector = Selector.parse(text) catch { _ => return false }
    if vm.page.selectors.len() > 500 { vm.page.selectors = Map.new() }
    vm.page.selectors.insert(text.clone(), s)
    true
}

/// Replaces the children of `id` with parsed markup.
pub fn set_inner(mut d: Dom, id: u32, html_text: str) {
    let into: u32 = if d.at(id).content != NIL { d.at(id).content } else { id }
    let frag: u32 = parse_fragment(mut d, if d.at(id).kind == ELEMENT { id } else { 0 }, html_text, true)
    for c in d.children(into) { d.detach(c) }
    for c in d.children(frag) { d.append(into, c) }
}

/// Rendered-text approximation: hidden parts dropped, blocks on their own lines.
pub fn Dom.inner_text(d: Dom, root: u32) -> str {
    let out: str = ""
    let n: u32 = d.following(root, root)
    while n != NIL {
        let x: view Node = d.at(n)
        if x.kind == ELEMENT && !d.visible(n) {
            n = d.skip(n, root)
            continue
        }
        if x.kind == TEXT { push_flow(mut out, x.text) } else if x.kind == ELEMENT && (is_block(x.name) || x.name == "br") && !out.is_empty() && !out.ends_with("\n") {
            while out.ends_with(" ") { out = out[0..out.len() - 1].clone() }
            out.push("\n")
        }
        let next: u32 = d.following(n, root)
        // Leaving a block ends its line too.
        if next != NIL && !out.is_empty() && !out.ends_with("\n") {
            let up: u32 = n
            while up != NIL && up != root && !d.within(next, up) {
                if d.at(up).kind == ELEMENT && is_block(d.at(up).name) { out.push("\n") }
                up = d.at(up).parent
                if out.ends_with("\n") { break }
            }
        }
        n = next
    }
    out.trim().clone()
}

/// Appends text with whitespace collapsed against what is already there.
pub fn push_flow(mut out: str, s: str) {
    let b: [u8] = s
    let from: u64 = 0
    for i in 0..b.len() + 1 {
        if i < b.len() && !is_space(b[i]) { continue }
        if i > from { out.push(s[from..i]) }
        if i < b.len() && !out.is_empty() && !out.ends_with(" ") && !out.ends_with("\n") { out.push(" ") }
        from = i + 1
    }
}

pub fn is_block(name: str) -> bool {
    match name {
        "address" | "article" | "aside" | "blockquote" | "body" | "dd" | "details" | "dialog" | "div" | "dl" | "dt" | "fieldset"
        | "figcaption" | "figure" | "footer" | "form" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "header" | "hr" | "li"
        | "main" | "nav" | "ol" | "p" | "pre" | "section" | "summary" | "table" | "tbody" | "tfoot" | "thead" | "tr" | "ul" => true,
        _ => false,
    }
}

priv fn store_of(vm: marrow.js.Vm, args: marrow.js.Args) -> bool { vm.arg(args, 0).index() == 0 }

/// Position of an item in the given storage, for this page's origin.
priv fn store_find(vm: marrow.js.Vm, local: bool, key: str) -> Option<u64> {
    let origin: str = vm.page.origin()
    let items: view Vec<marrow.vault.StorageItem> = if local { vm.page.local } else { vm.page.session }
    items.find_index({ i => i.key == key && i.origin == origin })
}

/// Installs the operations as methods of a fresh object.
pub fn bridge(mut vm: marrow.js.Vm) -> marrow.js.Val {
    let o: marrow.js.Val = vm.new_object()
    vm.install(o.id(), FNS_DOM)
    o
}
== Dom
kind/1: marrow.js.Val.int(vm.page.dom.at(node_at(mut vm, args, 0)?).kind.to_i64())
name/1:
    let n: str = vm.page.dom.at(node_at(mut vm, args, 0)?).name.clone()
    vm.h.str(n)
ns/1: marrow.js.Val.int(vm.page.dom.at(node_at(mut vm, args, 0)?).ns.to_i64())
parent/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).parent)
first/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).first)
last/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).last)
prev/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).prev)
next/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).next)
following/2: node_val(vm.page.dom.following(node_at(mut vm, args, 0)?, node_at(mut vm, args, 1)?))
within/2: marrow.js.Val.of_bool(vm.page.dom.within(node_at(mut vm, args, 0)?, node_at(mut vm, args, 1)?))
content/1: node_val(vm.page.dom.at(node_at(mut vm, args, 0)?).content)
text/1:
    let t: str = vm.page.dom.at(node_at(mut vm, args, 0)?).text.clone()
    vm.h.str(t)
setText/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let t: str = text_at(mut vm, args, 1)
    vm.page.dom.bytes += t.len()
    vm.page.dom.version += 1
    vm.page.dom.nodes[id.to_u64()].text = t
    grew(mut vm, 0)?
    marrow.js.UNDEF
textContent/1:
    let t: str = vm.page.dom.text_of(node_at(mut vm, args, 0)?)
    vm.h.str(t)
setTextContent/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let t: str = text_at(mut vm, args, 1)
    for c in vm.page.dom.children(id) { vm.page.dom.detach(c) }
    if !t.is_empty() {
        let n: u32 = vm.page.dom.make(TEXT, "", t)
        vm.page.dom.append(id, n)
    }
    grew(mut vm, 0)?
    marrow.js.UNDEF
innerText/1:
    let t: str = vm.page.dom.inner_text(node_at(mut vm, args, 0)?)
    vm.h.str(t)
attr/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let n: str = text_at(mut vm, args, 1)
    match vm.page.dom.attr(id, n) { .Some(v) => vm.h.str(v), .None => marrow.js.NULL }
setAttr/3:
    let id: u32 = node_at(mut vm, args, 0)?
    let n: str = text_at(mut vm, args, 1)
    let v: str = text_at(mut vm, args, 2)
    vm.page.dom.set_attr(id, n, v)
    grew(mut vm, 0)?
    marrow.js.UNDEF
removeAttr/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let n: str = text_at(mut vm, args, 1)
    vm.page.dom.remove_attr(id, n)
    marrow.js.UNDEF
attrs/1:
    let all: Vec<Attr> = vm.page.dom.at(node_at(mut vm, args, 0)?).attrs.clone()
    let out: Vec<marrow.js.Val> = []
    for a in all {
        out.push(vm.h.str(a.name))
        out.push(vm.h.str(a.value))
    }
    vm.new_array(out)
create/4:
    let kind: u8 = num_at(vm, args, 0).to_u8()
    let name: str = text_at(mut vm, args, 1)
    let text: str = text_at(mut vm, args, 2)
    let id: u32 = vm.page.dom.make(kind, name, text)
    vm.page.dom.nodes[id.to_u64()].ns = num_at(vm, args, 3).to_u8()
    if kind == ELEMENT && name == "template" {
        let c: u32 = vm.page.dom.make(FRAGMENT, "", "")
        vm.page.dom.nodes[id.to_u64()].content = c
    }
    grew(mut vm, 0)?
    node_val(id)
insert/3:
    let p: u32 = node_at(mut vm, args, 0)?
    let id: u32 = node_at(mut vm, args, 1)?
    let b: u32 = if num_at(vm, args, 2) < 0.0 { NIL } else { node_at(mut vm, args, 2)? }
    if vm.page.dom.within(p, id) || (b != NIL && vm.page.dom.at(b).parent != p) { fail vm.type_error("invalid insertion") }
    vm.page.dom.insert(p, id, b)
    marrow.js.UNDEF
detach/1:
    let id: u32 = node_at(mut vm, args, 0)?
    vm.page.dom.detach(id)
    marrow.js.UNDEF
html/2:
    let h: str = vm.page.dom.html(node_at(mut vm, args, 0)?, vm.truthy(vm.arg(args, 1)))
    vm.h.str(h)
setHtml/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let h: str = text_at(mut vm, args, 1)
    set_inner(mut vm.page.dom, id, h)
    // Scripts set through innerHTML never run.
    let n: u32 = vm.page.dom.following(id, id)
    while n != NIL {
        if vm.page.dom.is(n, "script") { let _ = vm.page.ran.insert(n) }
        n = vm.page.dom.following(n, id)
    }
    grew(mut vm, 0)?
    marrow.js.UNDEF
fragment/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let h: str = text_at(mut vm, args, 1)
    let f: u32 = parse_fragment(mut vm.page.dom, id, h, true)
    let n: u32 = vm.page.dom.following(f, f)
    while n != NIL {
        if vm.page.dom.is(n, "script") { let _ = vm.page.ran.insert(n) }
        n = vm.page.dom.following(n, f)
    }
    grew(mut vm, 0)?
    node_val(f)
clone/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let c: u32 = vm.page.dom.clone_node(id, vm.truthy(vm.arg(args, 1)))
    grew(mut vm, 0)?
    node_val(c)
query/3:
    let root: u32 = node_at(mut vm, args, 0)?
    let sel: str = text_at(mut vm, args, 1)
    if !selector(mut vm, sel) { return marrow.js.NULL }
    let .Some(s) = vm.page.selectors.get_view(sel) else { return marrow.js.NULL }
    let hits: Vec<u32> = s.select(vm.page.dom, root, if vm.truthy(vm.arg(args, 2)) { std.u64.MAX } else { 1 })
    vm.new_array(hits.map { i => node_val(i) })
matches/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let sel: str = text_at(mut vm, args, 1)
    if !selector(mut vm, sel) { return marrow.js.NULL }
    let .Some(s) = vm.page.selectors.get_view(sel) else { return marrow.js.NULL }
    marrow.js.Val.of_bool(s.matches(vm.page.dom, id, id))
byId/2:
    let root: u32 = node_at(mut vm, args, 0)?
    let want: str = text_at(mut vm, args, 1)
    let n: u32 = vm.page.dom.following(root, root)
    while n != NIL {
        for a in vm.page.dom.at(n).attrs { if a.name == "id" && a.value == want && !want.is_empty() { return node_val(n) } }
        n = vm.page.dom.following(n, root)
    }
    node_val(NIL)
value/1:
    let v: Option<str> = vm.page.dom.at(node_at(mut vm, args, 0)?).value.clone()
    match v { .Some(s) => vm.h.str(s), .None => marrow.js.NULL }
setValue/2:
    let id: u32 = node_at(mut vm, args, 0)?
    let v: Option<str> = if vm.arg(args, 1).is_nullish() { .None } else { .Some(text_at(mut vm, args, 1)) }
    vm.page.dom.nodes[id.to_u64()].value = v
    vm.page.dom.version += 1
    marrow.js.UNDEF
checked/1: marrow.js.Val.of_bool(vm.page.dom.is_checked(node_at(mut vm, args, 0)?))
setChecked/2:
    let id: u32 = node_at(mut vm, args, 0)?
    vm.page.dom.nodes[id.to_u64()].checked = if vm.arg(args, 1).is_nullish() { .None } else { .Some(vm.truthy(vm.arg(args, 1))) }
    vm.page.dom.version += 1
    marrow.js.UNDEF
visible/1: marrow.js.Val.of_bool(vm.page.dom.visible(node_at(mut vm, args, 0)?))
disabled/1: marrow.js.Val.of_bool(vm.page.dom.is_disabled(node_at(mut vm, args, 0)?))
ran/1: marrow.js.Val.of_bool(vm.page.ran.contains(node_at(mut vm, args, 0)?))
script/1:
    let id: u32 = node_at(mut vm, args, 0)?
    if vm.page.ran.insert(id) { vm.page.scripts.push(id) }
    marrow.js.UNDEF
quirks/0: marrow.js.Val.of_bool(vm.page.dom.quirks)
url/0:
    let u: str = vm.page.url.clone()
    vm.h.str(u)
setUrl/1:
    vm.page.url = text_at(mut vm, args, 0)
    marrow.js.UNDEF
referrer/0:
    let u: str = vm.page.referrer.clone()
    vm.h.str(u)
navigate/5:
    let n: Nav = Nav { url: text_at(mut vm, args, 0), replace: vm.truthy(vm.arg(args, 1)), method: text_at(mut vm, args, 2), body: text_at(mut vm, args, 3), content_type: text_at(mut vm, args, 4) }
    vm.page.nav = .Some(n)
    marrow.js.UNDEF
cookie/0:
    let .Some(t) = marrow.net.target_of(vm.page.url) else { return vm.h.str("") }
    let c: str = vm.page.jar.header(t, marrow.net.Sys.unix_ms() / 1000, true)
    vm.h.str(c)
setCookie/1:
    let s: str = text_at(mut vm, args, 0)
    let now: i64 = marrow.net.Sys.unix_ms() / 1000
    if marrow.net.target_of(vm.page.url) is .Some(t) {
        if marrow.vault.parse_set_cookie(s, t, now) is .Some(c) {
            // Scripts can neither create nor overwrite HttpOnly cookies.
            let guarded: bool = c.http_only
            for old in vm.page.jar.cookies { if old.http_only && old.name == c.name && old.domain == c.domain && old.path == c.path { guarded = true } }
            if !guarded { vm.page.jar.store(c.clone(), now) }
        }
    }
    marrow.js.UNDEF
storeGet/2:
    let k: str = text_at(mut vm, args, 1)
    let local: bool = store_of(vm, args)
    match store_find(vm, local, k) {
        .Some(i) => { let v: str = if local { vm.page.local[i].value.clone() } else { vm.page.session[i].value.clone() }
            vm.h.str(v) },
        .None => marrow.js.NULL,
    }
storeSet/3:
    let k: str = text_at(mut vm, args, 1)
    let v: str = text_at(mut vm, args, 2)
    let local: bool = store_of(vm, args)
    let origin: str = vm.page.origin()
    let used: u64 = k.len() + v.len()
    for i in (if local { vm.page.local } else { vm.page.session }) { if i.origin == origin && i.key != k { used += i.key.len() + i.value.len() } }
    if used > STORAGE_QUOTA { return marrow.js.FALSE }
    match store_find(vm, local, k) {
        .Some(i) => { if local { vm.page.local[i].value = v } else { vm.page.session[i].value = v } },
        .None => {
            let item: marrow.vault.StorageItem = marrow.vault.StorageItem { origin, key: k, value: v }
            if local { vm.page.local.push(item) } else { vm.page.session.push(item) }
        },
    }
    marrow.js.TRUE
storeRemove/2:
    let k: str = text_at(mut vm, args, 1)
    let local: bool = store_of(vm, args)
    if store_find(vm, local, k) is .Some(i) { if local { let _ = try vm.page.local.remove(i) } else { let _ = try vm.page.session.remove(i) } }
    marrow.js.UNDEF
storeKeys/1:
    let local: bool = store_of(vm, args)
    let origin: str = vm.page.origin()
    let names: Vec<str> = []
    for i in (if local { vm.page.local } else { vm.page.session }) { if i.origin == origin { names.push(i.key.clone()) } }
    let out: Vec<marrow.js.Val> = []
    for n in names { out.push(vm.h.str(n)) }
    vm.new_array(out)
timer/2:
    let id: u64 = num_at(vm, args, 0).to_u64()
    let ms: f64 = num_at(vm, args, 1)
    if vm.page.timers.len() > 10_000 { fail vm.range_error("Too many timers") }
    vm.page.timers.push((id, marrow.net.Sys.now_ms() + std.num.min(ms, 2147483647.0).to_i64()))
    marrow.js.UNDEF
untimer/1:
    let id: u64 = num_at(vm, args, 0).to_u64()
    if vm.page.timers.find_index({ t => t.0 == id }) is .Some(i) { let _ = try vm.page.timers.remove(i) }
    marrow.js.UNDEF
now/0: marrow.js.Val.num((marrow.net.Sys.now_ms() - vm.page.started).to_f64() + vm.page.started.to_f64())
fetch/8:
    if vm.page.calls.len() > 1000 { fail vm.range_error("Too many requests") }
    let list: marrow.js.Val = vm.arg(args, 3)
    let flat: Vec<marrow.js.Val> = if list.is_obj() { vm.h.objs[list.id().to_u64()].elems.clone() } else { [] }
    let headers: Vec<(str, str)> = []
    for i in 0..flat.len() / 2 { headers.push((vm.show(flat[i * 2]), vm.show(flat[i * 2 + 1]))) }
    let c: Call = Call {
        id: num_at(vm, args, 0).to_u64(), method: text_at(mut vm, args, 1), url: text_at(mut vm, args, 2), headers,
        body: std.bytes.of_str(text_at(mut vm, args, 4)), credentials: vm.truthy(vm.arg(args, 5)),
        mode: num_at(vm, args, 6).to_u8(), preflight: text_at(mut vm, args, 7),
    }
    vm.page.calls.push(c)
    marrow.js.UNDEF
abort/1:
    let id: u64 = num_at(vm, args, 0).to_u64()
    vm.page.aborted.push(id)
    marrow.js.UNDEF
bytes/1: marrow.js.Val.size(text_at(mut vm, args, 0).len())
base64/1:
    if !vm.arg(args, 0).is_str() { return marrow.js.NULL }
    let s: u32 = vm.arg(args, 0).id()
    let out: Vec<u8> = []
    for u in vm.h.units_of(s) {
        if u > 255 { return marrow.js.NULL }
        out.push(u.to_u8())
    }
    vm.h.str(marrow.net.base64(out))
unbase64/1:
    let s: str = text_at(mut vm, args, 0).replace("=", "")
    if s.len() % 4 == 1 { return marrow.js.NULL }
    let abc: str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    let out: Vec<u16> = []
    let acc: u32 = 0
    let bits: u32 = 0
    for i in 0..s.len() {
        let c: u8 = s.byte(i)
        if c >= 0x80 { return marrow.js.NULL }
        let v: u64 = abc.find(std.text.from_utf8_lossy([c])) ?? { return marrow.js.NULL }
        acc = ((acc << 6) | v.to_u32()) & 0xFF_FFFF
        bits += 6
        if bits >= 8 {
            bits -= 8
            out.push(((acc >> bits) & 255).to_u16())
        }
    }
    marrow.js.Val.str_id(vm.h.str_units(out))
agent/0: vm.h.str(marrow.vault.USER_AGENT)
languages/0:
    let all: Vec<str> = vm.page.languages.clone()
    let out: Vec<marrow.js.Val> = []
    for l in all { out.push(vm.h.str(l)) }
    vm.new_array(out)
viewport/0: vm.new_array([marrow.js.Val.int(vm.page.viewport.0.to_i64()), marrow.js.Val.int(vm.page.viewport.1.to_i64())])
random32/0: marrow.js.Val.size(random_u64() >> 32)
typed/2:
    let kind: u32 = num_at(vm, args, 0).to_u32()
    let src: marrow.js.Val = vm.arg(args, 1)
    let out: Vec<marrow.js.Val> = []
    if src.is_obj() {
        for x in vm.h.objs[src.id().to_u64()].elems { out.push(marrow.js.Val.num(marrow.js.coerce(kind, if x.is_num() { x.f() } else { 0.0 }))) }
    } else {
        let n: f64 = num_at(vm, args, 1)
        if n < 0.0 || n > 16777216.0 { fail vm.range_error("Invalid typed array length") }
        vm.need(n.to_u64() * 8)?
        out = Vec.filled(n.to_u64(), marrow.js.Val.int(0))
    }
    vm.need(out.len() * 8)?
    let id: u32 = vm.h.obj(.Typed, vm.r.object)
    vm.h.charge(out.len() * 8)
    vm.h.objs[id.to_u64()].data = kind
    vm.h.objs[id.to_u64()].elems = out
    marrow.js.Val.obj_id(id)
utf8/1:
    let t: str = text_at(mut vm, args, 0)
    let out: Vec<marrow.js.Val> = []
    for b in std.bytes.of_str(t) { out.push(marrow.js.Val.int(b.to_i64())) }
    vm.new_array(out)
unutf8/1:
    let src: marrow.js.Val = vm.arg(args, 0)
    if !src.is_obj() { return vm.h.str("") }
    let b: Vec<u8> = []
    for x in vm.h.objs[src.id().to_u64()].elems { b.push(if x.is_num() { x.f().to_u8() } else { 0 }) }
    vm.h.str(std.text.from_utf8_lossy(b))
floatBits/2:
    let x: f64 = num_at(vm, args, 0)
    if num_at(vm, args, 1) == 4.0 { return vm.new_array([marrow.js.Val.size(x.to_f32().to_bits().to_u64())]) }
    vm.new_array([marrow.js.Val.size(x.to_bits() & 0xFFFF_FFFF), marrow.js.Val.size(x.to_bits() >> 32)])
bitsFloat/3:
    let lo: u64 = num_at(vm, args, 0).to_u64()
    if num_at(vm, args, 2) == 4.0 { return marrow.js.Val.num(std.f32.from_bits(lo.to_u32()).to_f64()) }
    marrow.js.Val.num(std.f64.from_bits(lo | (num_at(vm, args, 1).to_u64() << 32)))
uuid/0:
    let b: Vec<u8> = Vec.filled(16, 0)
    let _ = marrow.vault.Sys.random(mut b)
    b[6] = (b[6] & 15) | 0x40
    b[8] = (b[8] & 63) | 0x80
    let h: Vec<u8> = []
    for i in 0..16u64 {
        if i == 4 || i == 6 || i == 8 || i == 10 { h.push('-') }
        h.push_hex(b[i].to_u64(), 2, .Lower)
    }
    vm.h.str(std.text.from_utf8_lossy(h))
