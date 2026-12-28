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
    pub timezone: str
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
    /// True when cookies, web storage, or committed URL mutated since the last vault flush.
    pub dirty: bool
    /// Lazily computed CSS style cascade and box layout cache (allocated only on geometry/style queries).
    pub layout: Option<LayoutCache>
}

pub fn Page.blank() -> Page {
    Page {
        dom: Dom.new(), url: "about:blank", referrer: "", jar: marrow.vault.Jar.new(), local: [], session: [],
        languages: ["en-US"], timezone: "UTC", viewport: (1280, 800), timers: [], calls: [], aborted: [], nav: .None, ran: Set.new(),
        scripts: [], selectors: Map.new(), started: 0, dirty: false, layout: .None,
    }
}

pub fn Page.origin(p: Page) -> str {
    let .Some(u) = (try std.url.parse(p.url)).ok() else { return "null" }
    marrow.js.url_origin(u)
}

/// Per-origin limit on web storage, as browsers have.
const STORAGE_QUOTA: u64 = 5_242_880

/// Pre-compiled and pre-booted prelude snapshot shared read-only across pages.
/// Only Marrow's own built-in DOM prelude is snapshotted (never page scripts or URLs).
pub struct BootSnap {
    pub unit: marrow.js.Unit
    pub vm: Option<marrow.js.Vm>
    pub hooks: marrow.js.Val
}

/// The host layer a page's engine runs under.
///
/// `boot` holds the compiled prelude and a pristine GC-compacted VM snapshot created once at startup.
/// Only Marrow's own code is shared: a cache of page scripts would let a site time whether another
/// profile had loaded one.
pub layer PageHost(boot: BootSnap): marrow.js.Host needs { marrow.net.Sys, marrow.vault.Sys } {
    fn boot(mut vm: marrow.js.Vm) -> Option<u32> { if boot.unit.protos.is_empty() { .None } else { .Some(vm.load(boot.unit, "marrow:prelude", "")) } }
    fn boot_snap(cap: u64, fuel: u64) -> Option<(marrow.js.Vm, marrow.js.Val)> {
        if boot.vm is .Some(snap) { .Some((marrow.js.Vm.copy_from(snap, cap, fuel), boot.hooks)) } else { .None }
    }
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
    vm.install(o.id(), FNS_LAYOUT)
    o
}

priv fn proto_at(vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> u32 {
    let v: marrow.js.Val = vm.arg(args, i)
    if v.is_obj() { v.id() } else { vm.r.object }
}

pub fn make_ab(mut vm: marrow.js.Vm, move bytes: Vec<u8>, proto: u32) -> marrow.js.Val fails { marrow.js.Throw } {
    let n: u64 = bytes.len()
    vm.need(32 + n)?
    vm.h.charge(32 + n)
    let data: u32 = vm.h.buffers.put(marrow.js.ArrayBuf { bytes })
    let id: u32 = vm.h.obj(.ArrayBuffer, proto)
    vm.h.objs[id.to_u64()].data = data
    marrow.js.Val.obj_id(id)
}

priv fn buf_bytes_copy(vm: marrow.js.Vm, v: marrow.js.Val) -> Option<Vec<u8>> {
    if !v.is_obj() { return .None }
    let at: u64 = v.id().to_u64()
    let cls: marrow.js.Cls = vm.h.objs[at].cls
    if cls == marrow.js.Cls.ArrayBuffer {
        let d: u64 = vm.h.objs[at].data.to_u64()
        return .Some(vm.h.buffers.items[d].bytes.clone())
    }
    if cls == marrow.js.Cls.Typed || cls == marrow.js.Cls.DataView {
        let vd: u64 = vm.h.objs[at].data.to_u64()
        let tv_buf: u32 = vm.h.views.items[vd].buf
        let tv_kind: u8 = vm.h.views.items[vd].kind
        let tv_off: u64 = vm.h.views.items[vd].offset.to_u64()
        let tv_len: u64 = vm.h.views.items[vd].len.to_u64()
        let byte_len: u64 = if cls == marrow.js.Cls.DataView { tv_len } else { tv_len * marrow.js.typed_elem_size(tv_kind).to_u64() }
        let bd: u64 = vm.h.objs[tv_buf.to_u64()].data.to_u64()
        return .Some(vm.h.buffers.items[bd].bytes.slice(tv_off, tv_off + byte_len))
    }
    .None
}

const CP1252: [u16; 32] = [
    0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
    0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
    0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
]

/// Decodes raw bytes per WHATWG Encoding Standard: 0 utf-8, 1 windows-1252, 2 utf-16le, 3 utf-16be.
/// Returns `.None` on fatal decoding error.
priv fn decode_bytes(data: Vec<u8>, enc: u32, fatal: bool, strip_bom: bool, stream: bool) -> Option<(Vec<u16>, Vec<u8>, bool)> {
    let units: Vec<u16> = []
    let pending: Vec<u8> = []
    let bom_done: bool = !strip_bom
    if enc == 1 {
        for b in data { units.push(if b >= 0x80 && b <= 0x9F { CP1252[(b - 0x80).to_u64()] } else { b.to_u16() }) }
        return .Some((units, pending, true))
    }
    if enc == 2 || enc == 3 {
        let le: bool = enc == 2
        let i: u64 = 0
        let hi_sur: u32 = 0
        while i + 1 < data.len() {
            let u: u16 = if le { data[i].to_u16() | (data[i + 1].to_u16() << 8) } else { (data[i].to_u16() << 8) | data[i + 1].to_u16() }
            i += 2
            if hi_sur != 0 {
                if u >= 0xDC00 && u <= 0xDFFF {
                    units.push(hi_sur.to_u16())
                    units.push(u)
                    hi_sur = 0
                    continue
                }
                if fatal { return .None }
                units.push(0xFFFD)
                hi_sur = 0
            }
            if u >= 0xD800 && u <= 0xDBFF {
                bom_done = true
                hi_sur = u.to_u32()
            } else if u >= 0xDC00 && u <= 0xDFFF {
                if fatal { return .None }
                bom_done = true
                units.push(0xFFFD)
            } else if !bom_done && u == 0xFEFF {
                bom_done = true
            } else {
                bom_done = true
                units.push(u)
            }
        }
        if hi_sur != 0 {
            if stream {
                if le {
                    pending.push((hi_sur & 255).to_u8())
                    pending.push((hi_sur >> 8).to_u8())
                } else {
                    pending.push((hi_sur >> 8).to_u8())
                    pending.push((hi_sur & 255).to_u8())
                }
            } else {
                if fatal { return .None }
                units.push(0xFFFD)
            }
        }
        if i < data.len() {
            if stream { pending.push(data[i]) } else {
                if fatal { return .None }
                units.push(0xFFFD)
            }
        }
        return .Some((units, pending, bom_done))
    }
    // UTF-8 WHATWG state machine.
    let cp: u32 = 0
    let needed: u32 = 0
    let seen: u32 = 0
    let lower: u8 = 0x80
    let upper: u8 = 0xBF
    let seq_start: u64 = 0
    let i: u64 = 0
    while i < data.len() {
        let b: u8 = data[i]
        if needed == 0 {
            if b < 0x80 {
                bom_done = true
                units.push(b.to_u16())
                i += 1
            } else if b >= 0xC2 && b <= 0xDF {
                seq_start = i
                needed = 1
                cp = (b & 0x1F).to_u32()
                lower = 0x80
                upper = 0xBF
                i += 1
            } else if b >= 0xE0 && b <= 0xEF {
                seq_start = i
                needed = 2
                cp = (b & 0x0F).to_u32()
                lower = if b == 0xE0 { 0xA0 } else { 0x80 }
                upper = if b == 0xED { 0x9F } else { 0xBF }
                i += 1
            } else if b >= 0xF0 && b <= 0xF4 {
                seq_start = i
                needed = 3
                cp = (b & 0x07).to_u32()
                lower = if b == 0xF0 { 0x90 } else { 0x80 }
                upper = if b == 0xF4 { 0x8F } else { 0xBF }
                i += 1
            } else {
                if fatal { return .None }
                bom_done = true
                units.push(0xFFFD)
                i += 1
            }
        } else {
            if b < lower || b > upper {
                if fatal { return .None }
                bom_done = true
                units.push(0xFFFD)
                cp = 0
                needed = 0
                seen = 0
                lower = 0x80
                upper = 0xBF
            } else {
                lower = 0x80
                upper = 0xBF
                cp = (cp << 6) | (b & 0x3F).to_u32()
                seen += 1
                i += 1
                if seen == needed {
                    let out_cp: u32 = cp
                    cp = 0
                    needed = 0
                    seen = 0
                    if !bom_done && out_cp == 0xFEFF {
                        bom_done = true
                    } else {
                        bom_done = true
                        marrow.js.push_unit(mut units, out_cp)
                    }
                }
            }
        }
    }
    if needed > 0 {
        if stream {
            for k in seq_start..data.len() { pending.push(data[k]) }
        } else {
            if fatal { return .None }
            bom_done = true
            units.push(0xFFFD)
        }
    }
    .Some((units, pending, bom_done))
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
    let next: str = text_at(mut vm, args, 0)
    if next != vm.page.url {
        vm.page.url = next
        vm.page.dirty = true
    }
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
            if !guarded {
                vm.page.jar.store(c.clone(), now)
                vm.page.dirty = true
            }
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
        .Some(i) => {
            if local {
                if vm.page.local[i].value != v {
                    vm.page.local[i].value = v
                    vm.page.dirty = true
                }
            } else if vm.page.session[i].value != v {
                vm.page.session[i].value = v
                vm.page.dirty = true
            }
        },
        .None => {
            let item: marrow.vault.StorageItem = marrow.vault.StorageItem { origin, key: k, value: v }
            if local { vm.page.local.push(item) } else { vm.page.session.push(item) }
            vm.page.dirty = true
        },
    }
    marrow.js.TRUE
storeRemove/2:
    let k: str = text_at(mut vm, args, 1)
    let local: bool = store_of(vm, args)
    if store_find(vm, local, k) is .Some(i) {
        if local { let _ = try vm.page.local.remove(i) } else { let _ = try vm.page.session.remove(i) }
        vm.page.dirty = true
    }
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
started/0: marrow.js.Val.num(vm.page.started.to_f64())
scanPlaced/2:
    let root: u32 = node_at(mut vm, args, 0)?
    let check_custom: bool = vm.truthy(vm.arg(args, 1))
    if !vm.page.dom.within(root, 0) { return marrow.js.NULL }
    let hits: Vec<marrow.js.Val> = []
    let id: u32 = root
    while id != NIL {
        if vm.page.dom.at(id).kind == ELEMENT {
            let name: view str = vm.page.dom.at(id).name
            if name == "script" && !vm.page.ran.contains(id) {
                hits.push(node_val(id))
            } else if check_custom && name.contains("-") {
                hits.push(node_val(id))
            }
        }
        id = vm.page.dom.following(id, root)
    }
    if hits.is_empty() { marrow.js.NULL } else { vm.new_array(hits) }
fetch/8:
    if vm.page.calls.len() > 1000 { fail vm.range_error("Too many requests") }
    let list: marrow.js.Val = vm.arg(args, 3)
    let flat: Vec<marrow.js.Val> = if list.is_obj() { vm.h.objs[list.id().to_u64()].elems.clone() } else { [] }
    let headers: Vec<(str, str)> = []
    for i in 0..flat.len() / 2 { headers.push((vm.show(flat[i * 2]), vm.show(flat[i * 2 + 1]))) }
    let raw_body: marrow.js.Val = vm.arg(args, 4)
    let body: Vec<u8> = match buf_bytes_copy(vm, raw_body) {
        .Some(b) => b,
        .None => std.bytes.of_str(text_at(mut vm, args, 4)),
    }
    let c: Call = Call {
        id: num_at(vm, args, 0).to_u64(), method: text_at(mut vm, args, 1), url: text_at(mut vm, args, 2), headers,
        body, credentials: vm.truthy(vm.arg(args, 5)),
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
timezone/0:
    let tz: str = vm.page.timezone.clone()
    vm.h.str(tz)
intlSrc/0: vm.h.str(INTL_JS)
extrasSrc/0: vm.h.str(EXTRAS_JS)
abNew/2:
    let n: f64 = num_at(vm, args, 0)
    if n < 0.0 || n > 67108864.0 || n != n { fail vm.range_error("Invalid array buffer length") }
    vm.need(32 + n.to_u64())?
    let bytes: Vec<u8> = Vec.filled(n.to_u64(), 0)
    make_ab(mut vm, move bytes, proto_at(vm, args, 1))?
abLen/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.ArrayBuffer { return marrow.js.Val.int(-1) }
    marrow.js.Val.size(vm.h.buffers.items[vm.h.objs[v.id().to_u64()].data.to_u64()].bytes.len())
abSlice/4:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.ArrayBuffer { fail vm.type_error("Incompatible receiver") }
    let bd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let cap: u64 = vm.h.buffers.items[bd].bytes.len()
    let sf: f64 = num_at(vm, args, 1)
    let ef: f64 = num_at(vm, args, 2)
    let s: u64 = if sf <= 0.0 || !sf.is_finite() { 0 } else { std.num.min(sf.to_u64(), cap) }
    let e: u64 = if ef <= 0.0 || !ef.is_finite() { 0 } else { std.num.min(ef.to_u64(), cap) }
    let n: u64 = if e > s { e - s } else { 0 }
    vm.need(32 + n)?
    let part: Vec<u8> = if n > 0 { vm.h.buffers.items[bd].bytes.slice(s, e) } else { [] }
    make_ab(mut vm, move part, proto_at(vm, args, 3))?
abIs/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    marrow.js.Val.of_bool(v.is_obj() && vm.h.objs[v.id().to_u64()].cls == marrow.js.Cls.ArrayBuffer)
abConcat/2:
    let arr: marrow.js.Val = vm.arg(args, 0)
    let out: Vec<u8> = []
    if arr.is_obj() {
        let items: Vec<marrow.js.Val> = vm.h.objs[arr.id().to_u64()].elems.clone()
        for item in items {
            if item.is_str() {
                let b: Vec<u8> = std.bytes.of_str(vm.h.text(item.id()))
                vm.need(out.len() + b.len())?
                out.append_copy(b)
            } else if buf_bytes_copy(vm, item) is .Some(b) {
                vm.need(out.len() + b.len())?
                out.append_copy(b)
            }
        }
    }
    make_ab(mut vm, move out, proto_at(vm, args, 1))?
taNew/5:
    let kind: u8 = num_at(vm, args, 0).to_u8()
    if kind > 11 { fail vm.range_error("Invalid view kind") }
    let buf: marrow.js.Val = vm.arg(args, 1)
    if !buf.is_obj() || vm.h.objs[buf.id().to_u64()].cls != marrow.js.Cls.ArrayBuffer { fail vm.type_error("Invalid ArrayBuffer") }
    let off_f: f64 = num_at(vm, args, 2)
    let len_f: f64 = num_at(vm, args, 3)
    if !off_f.is_finite() || off_f < 0.0 || !len_f.is_finite() || len_f < 0.0 { fail vm.range_error("Invalid view bounds") }
    let bd: u64 = vm.h.objs[buf.id().to_u64()].data.to_u64()
    let cap: u64 = vm.h.buffers.items[bd].bytes.len()
    let bpe: u64 = if kind == 9 { 1 } else { marrow.js.typed_elem_size(kind).to_u64() }
    if off_f > cap.to_f64() || len_f * bpe.to_f64() > (cap - off_f.to_u64()).to_f64() { fail vm.range_error("Invalid view bounds") }
    let off: u32 = off_f.to_u32()
    let len: u32 = len_f.to_u32()
    let proto: u32 = proto_at(vm, args, 4)
    let cls: marrow.js.Cls = if kind == 9 { .DataView } else { .Typed }
    vm.h.charge(32)
    let data: u32 = vm.h.views.put(marrow.js.TypedView { buf: buf.id(), kind, offset: off, len })
    let id: u32 = vm.h.obj(cls, proto)
    vm.h.objs[id.to_u64()].data = data
    marrow.js.Val.obj_id(id)
taBuf/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() { return marrow.js.NULL }
    let cls: marrow.js.Cls = vm.h.objs[v.id().to_u64()].cls
    if cls != marrow.js.Cls.Typed && cls != marrow.js.Cls.DataView { return marrow.js.NULL }
    marrow.js.Val.obj_id(vm.h.views.items[vm.h.objs[v.id().to_u64()].data.to_u64()].buf)
taOff/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() { return marrow.js.Val.int(-1) }
    let cls: marrow.js.Cls = vm.h.objs[v.id().to_u64()].cls
    if cls != marrow.js.Cls.Typed && cls != marrow.js.Cls.DataView { return marrow.js.Val.int(-1) }
    marrow.js.Val.size(vm.h.views.items[vm.h.objs[v.id().to_u64()].data.to_u64()].offset.to_u64())
taLen/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() { return marrow.js.Val.int(-1) }
    let cls: marrow.js.Cls = vm.h.objs[v.id().to_u64()].cls
    if cls != marrow.js.Cls.Typed && cls != marrow.js.Cls.DataView { return marrow.js.Val.int(-1) }
    marrow.js.Val.size(vm.h.views.items[vm.h.objs[v.id().to_u64()].data.to_u64()].len.to_u64())
taKind/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() { return marrow.js.Val.int(-1) }
    let cls: marrow.js.Cls = vm.h.objs[v.id().to_u64()].cls
    if cls != marrow.js.Cls.Typed && cls != marrow.js.Cls.DataView { return marrow.js.Val.int(-1) }
    marrow.js.Val.int(vm.h.views.items[vm.h.objs[v.id().to_u64()].data.to_u64()].kind.to_i64())
taCopy/3:
    let dst: marrow.js.Val = vm.arg(args, 0)
    let dst_at_f: f64 = num_at(vm, args, 1)
    let src: marrow.js.Val = vm.arg(args, 2)
    if !dst.is_obj() || vm.h.objs[dst.id().to_u64()].cls != marrow.js.Cls.Typed || !src.is_obj() || vm.h.objs[src.id().to_u64()].cls != marrow.js.Cls.Typed { fail vm.type_error("Incompatible receiver") }
    let dv: u64 = vm.h.objs[dst.id().to_u64()].data.to_u64()
    let sv: u64 = vm.h.objs[src.id().to_u64()].data.to_u64()
    let dlen: u64 = vm.h.views.items[dv].len.to_u64()
    let slen: u64 = vm.h.views.items[sv].len.to_u64()
    if !dst_at_f.is_finite() || dst_at_f < 0.0 || dst_at_f > dlen.to_f64() || slen > dlen - dst_at_f.to_u64() { fail vm.range_error("offset is out of bounds") }
    let dst_at: u64 = dst_at_f.to_u64()
    let dbuf: u32 = vm.h.views.items[dv].buf
    let dkind: u8 = vm.h.views.items[dv].kind
    let doff: u64 = vm.h.views.items[dv].offset.to_u64()
    let sbuf: u32 = vm.h.views.items[sv].buf
    let skind: u8 = vm.h.views.items[sv].kind
    let soff: u64 = vm.h.views.items[sv].offset.to_u64()
    let dbd: u64 = vm.h.objs[dbuf.to_u64()].data.to_u64()
    let sbd: u64 = vm.h.objs[sbuf.to_u64()].data.to_u64()
    let sbpe: u64 = marrow.js.typed_elem_size(skind).to_u64()
    let dbpe: u64 = marrow.js.typed_elem_size(dkind).to_u64()
    vm.need(slen * sbpe)?
    let src_bytes: Vec<u8> = vm.h.buffers.items[sbd].bytes.slice(soff, soff + slen * sbpe)
    let dst_big: bool = dkind == 10 || dkind == 11
    let src_big: bool = skind == 10 || skind == 11
    if dst_big != src_big { fail vm.type_error("Cannot mix BigInt and other types, use explicit conversions") }
    if dkind == skind || (dst_big && src_big) {
        let base: u64 = doff + dst_at * dbpe
        for i in 0..src_bytes.len() { vm.h.buffers.items[dbd].bytes[base + i] = src_bytes[i] }
    } else {
        let base: u64 = doff + dst_at * dbpe
        for i in 0..slen {
            let x: f64 = marrow.js.read_typed_at(src_bytes, skind, i * sbpe, true)
            marrow.js.write_typed_at(mut vm.h.buffers.items[dbd].bytes, dkind, base + i * dbpe, x, true)
        }
    }
    marrow.js.UNDEF
dvGet/4:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.DataView { fail vm.type_error("Incompatible receiver") }
    let kind: u8 = num_at(vm, args, 1).to_u8()
    let at_f: f64 = num_at(vm, args, 2)
    let le: bool = vm.truthy(vm.arg(args, 3))
    let vd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let size: u64 = marrow.js.typed_elem_size(kind).to_u64()
    let vlen: u64 = vm.h.views.items[vd].len.to_u64()
    if !at_f.is_finite() || at_f < 0.0 || size > vlen || at_f > (vlen - size).to_f64() { fail vm.range_error("Offset is outside the bounds of the DataView") }
    let pos: u64 = vm.h.views.items[vd].offset.to_u64() + at_f.to_u64()
    let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
    if kind == 10 || kind == 11 {
        let u: u64 = marrow.js.read_u64_at(vm.h.buffers.items[bd].bytes, pos, le)
        return if kind == 10 { vm.h.bigint_i64(u.to_i64()) } else { vm.h.bigint_u64(u) }
    }
    marrow.js.Val.num(marrow.js.read_typed_at(vm.h.buffers.items[bd].bytes, kind, pos, le))
dvSet/5:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.DataView { fail vm.type_error("Incompatible receiver") }
    let kind: u8 = num_at(vm, args, 1).to_u8()
    let at_f: f64 = num_at(vm, args, 2)
    let val_arg: marrow.js.Val = vm.arg(args, 3)
    let le: bool = vm.truthy(vm.arg(args, 4))
    let vd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let size: u64 = marrow.js.typed_elem_size(kind).to_u64()
    let vlen: u64 = vm.h.views.items[vd].len.to_u64()
    if !at_f.is_finite() || at_f < 0.0 || size > vlen || at_f > (vlen - size).to_f64() { fail vm.range_error("Offset is outside the bounds of the DataView") }
    let pos: u64 = vm.h.views.items[vd].offset.to_u64() + at_f.to_u64()
    let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
    if kind == 10 || kind == 11 {
        if !val_arg.is_bigint() { fail vm.type_error("Cannot convert value to a BigInt") }
        let raw: u64 = vm.h.bigint_low_u64(val_arg.id())
        marrow.js.write_u64_at(mut vm.h.buffers.items[bd].bytes, pos, raw, le)
        return marrow.js.UNDEF
    }
    let x: f64 = num_at(vm, args, 3)
    marrow.js.write_typed_at(mut vm.h.buffers.items[bd].bytes, kind, pos, x, le)
    marrow.js.UNDEF
randBuf/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.Typed { return marrow.js.Val.int(-1) }
    let vd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let kind: u8 = vm.h.views.items[vd].kind
    if kind > 6 && kind != 10 && kind != 11 { return marrow.js.Val.int(-1) }
    let byte_len: u64 = vm.h.views.items[vd].len.to_u64() * marrow.js.typed_elem_size(kind).to_u64()
    if byte_len > 65536 { return marrow.js.Val.int(-2) }
    if byte_len > 0 {
        let tmp: Vec<u8> = Vec.filled(byte_len, 0)
        let _ = marrow.vault.Sys.random(mut tmp)
        let off: u64 = vm.h.views.items[vd].offset.to_u64()
        let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
        for i in 0..byte_len { vm.h.buffers.items[bd].bytes[off + i] = tmp[i] }
    }
    marrow.js.Val.int(0)
utf8Buf/2:
    let bytes: Vec<u8> = std.bytes.of_str(text_at(mut vm, args, 0))
    make_ab(mut vm, move bytes, proto_at(vm, args, 1))?
utf8Into/2:
    let s_val: marrow.js.Val = vm.arg(args, 0)
    let dst: marrow.js.Val = vm.arg(args, 1)
    if !dst.is_obj() || vm.h.objs[dst.id().to_u64()].cls != marrow.js.Cls.Typed { fail vm.type_error("destination must be a Uint8Array") }
    let vd: u64 = vm.h.objs[dst.id().to_u64()].data.to_u64()
    if vm.h.views.items[vd].kind != 1 { fail vm.type_error("destination must be a Uint8Array") }
    let dst_off: u64 = vm.h.views.items[vd].offset.to_u64()
    let dst_len: u64 = vm.h.views.items[vd].len.to_u64()
    let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
    let units: Vec<u16> = if s_val.is_str() { vm.h.units_of(s_val.id()) } else { [] }
    let i: u64 = 0
    let written: u64 = 0
    while i < units.len() {
        let u: u32 = units[i].to_u32()
        let cp: u32 = u
        let step: u64 = 1
        if u >= 0xD800 && u <= 0xDBFF {
            if i + 1 < units.len() && units[i + 1] >= 0xDC00 && units[i + 1] <= 0xDFFF {
                cp = 0x10000 + ((u - 0xD800) << 10) + (units[i + 1].to_u32() - 0xDC00)
                step = 2
            } else {
                cp = 0xFFFD
            }
        } else if u >= 0xDC00 && u <= 0xDFFF {
            cp = 0xFFFD
        }
        let need: u64 = if cp < 0x80 { 1 } else if cp < 0x800 { 2 } else if cp < 0x10000 { 3 } else { 4 }
        if written + need > dst_len { break }
        let at: u64 = dst_off + written
        if need == 1 {
            vm.h.buffers.items[bd].bytes[at] = cp.to_u8()
        } else if need == 2 {
            vm.h.buffers.items[bd].bytes[at] = (0xC0 | (cp >> 6)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 1] = (0x80 | (cp & 0x3F)).to_u8()
        } else if need == 3 {
            vm.h.buffers.items[bd].bytes[at] = (0xE0 | (cp >> 12)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 1] = (0x80 | ((cp >> 6) & 0x3F)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 2] = (0x80 | (cp & 0x3F)).to_u8()
        } else {
            vm.h.buffers.items[bd].bytes[at] = (0xF0 | (cp >> 18)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 1] = (0x80 | ((cp >> 12) & 0x3F)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 2] = (0x80 | ((cp >> 6) & 0x3F)).to_u8()
            vm.h.buffers.items[bd].bytes[at + 3] = (0x80 | (cp & 0x3F)).to_u8()
        }
        written += need
        i += step
    }
    vm.new_array([marrow.js.Val.size(i), marrow.js.Val.size(written)])
decBytes/4:
    let src: marrow.js.Val = vm.arg(args, 0)
    let pend: marrow.js.Val = vm.arg(args, 1)
    let enc: u32 = num_at(vm, args, 2).to_u32()
    let flags: u32 = num_at(vm, args, 3).to_u32()
    let data: Vec<u8> = []
    if pend.is_obj() {
        for x in vm.h.objs[pend.id().to_u64()].elems { if x.is_num() { data.push(x.f().to_u8()) } }
    }
    if !src.is_undef() {
        let .Some(chunk) = buf_bytes_copy(vm, src) else { fail vm.type_error("The provided value is not of type '(ArrayBuffer or ArrayBufferView)'") }
        vm.need(data.len() * 2 + chunk.len() * 2 + 64)?
        data.append_copy(chunk)
    }
    let .Some((units, next_pend, bom_done)) = decode_bytes(data, enc, flags & 1 != 0, flags & 2 != 0, flags & 4 != 0) else {
        return marrow.js.NULL
    }
    let s: marrow.js.Val = marrow.js.Val.str_id(vm.h.str_units(units))
    vm.roots.push(s)
    let p_vals: Vec<marrow.js.Val> = []
    for b in next_pend { p_vals.push(marrow.js.Val.int(b.to_i64())) }
    let p_arr: marrow.js.Val = vm.new_array(p_vals)
    vm.new_array([s, p_arr, marrow.js.Val.of_bool(bom_done)])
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
