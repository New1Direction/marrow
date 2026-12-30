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

/// Queued browser-side WebSocket command from JS to `Tab`.
pub enum WsCmd {
    Open { id: u64, url: str, protocols: Vec<str> }
    SendText { id: u64, text: str }
    SendBin { id: u64, data: Vec<u8> }
    Close { id: u64, code: u16, reason: str }
}

/// Queued browser-side EventSource (SSE) command from JS to `Tab`.
pub enum SseCmd {
    Open { id: u64, url: str, with_credentials: bool }
    Close { id: u64 }
}

/// Queued frame command from JS to `Tab` (iframe sync, cross-frame postMessage, iframe navigation).
pub enum FrameCmd {
    Sync { owner_node: u32 }
    PostMsg { from_frame: u32, to_frame: u32, target_origin: str, payload_json: str }
    Navigate { frame_id: u32, url: str, method: str, body: str, content_type: str }
}

/// Lightweight metadata exposed synchronously to JS for each child iframe.
pub struct FrameLinkInfo {
    pub frame_id: u32
    pub owner_node: u32
    pub parent_frame_id: u32 = 0
    pub depth: u32 = 1
    pub name: str
    pub url: str
    pub origin: str
    pub same_origin: bool
    pub sub_doc: u32
    pub loaded: bool
}

/// One structured-cloned `BroadcastChannel` message scoped strictly to `(profile_id, origin, channel)`.
pub struct BroadcastMsg {
    pub seq: u64 = 0
    pub profile_id: u64 = 0
    pub origin: str
    pub channel: str
    pub payload_json: str
    pub sender_tab: u64 = 0
    pub sender_vm: u32 = 0
}

pub const MAX_BROADCAST_MSGS: u64 = 256

/// Bounded per-daemon / multi-tab `BroadcastChannel` bus strictly isolated by `(profile_id, origin)`.
/// Zero heap allocation while unused.
pub struct BroadcastBus {
    pub next_seq: u64 = 1
    pub msgs: Vec<BroadcastMsg> = []
}

pub fn BroadcastBus.new() -> BroadcastBus {
    BroadcastBus { next_seq: 1, msgs: [] }
}

pub fn BroadcastBus.publish(mut bus: BroadcastBus, profile_id: u64, origin: str, channel: str, payload_json: str, sender_tab: u64, sender_vm: u32) -> u64 {
    if origin.is_empty() || origin == "null" || channel.is_empty() { return 0 }
    let seq: u64 = bus.next_seq
    bus.next_seq += 1
    bus.msgs.push(BroadcastMsg {
        seq,
        profile_id,
        origin: origin.clone(),
        channel: channel.clone(),
        payload_json: payload_json.clone(),
        sender_tab,
        sender_vm,
    })
    while bus.msgs.len() > MAX_BROADCAST_MSGS {
        let _ = try bus.msgs.remove(0)
    }
    seq
}

pub fn BroadcastBus.drain_for(bus: BroadcastBus, profile_id: u64, tab_uid: u64, since_seq: u64) -> (Vec<BroadcastMsg>, u64) {
    let head: u64 = if bus.next_seq > 0 { bus.next_seq - 1 } else { 0 }
    if bus.msgs.is_empty() || head <= since_seq { return ([], head) }
    let out: Vec<BroadcastMsg> = []
    for m in bus.msgs {
        if m.seq > since_seq && m.profile_id == profile_id && m.sender_tab != tab_uid {
            out.push(BroadcastMsg {
                seq: m.seq,
                profile_id: m.profile_id,
                origin: m.origin.clone(),
                channel: m.channel.clone(),
                payload_json: m.payload_json.clone(),
                sender_tab: m.sender_tab,
                sender_vm: m.sender_vm,
            })
        }
    }
    (out, head)
}

/// Packed node id bit layout: `(doc_idx << 22) | local_id` (`doc_idx == 0` is the main document).
pub const DOC_SHIFT: u32 = 22
pub const NODE_MASK: u32 = 0x003F_FFFF

pub fn pack_node(doc_idx: u32, local_id: u32) -> u32 {
    if local_id == NIL { return NIL }
    (doc_idx << DOC_SHIFT) | (local_id & NODE_MASK)
}

pub fn node_doc(packed: u32) -> u32 { packed >> DOC_SHIFT }
pub fn node_local(packed: u32) -> u32 { packed & NODE_MASK }

/// Bitflags tracking `<canvas>` context / interactive event signals on a Tier-2 page (zero alloc).
pub const CANVAS_CTX_2D: u8 = 1
pub const CANVAS_WEBGL: u8 = 2
pub const CANVAS_WEBGL_MOUNTED: u8 = 4
pub const CANVAS_EVENT: u8 = 8
pub const CANVAS_CTX_MOUNTED: u8 = 16

/// A recorded subresource timing entry for `performance.getEntriesByType('resource')`.
pub struct PerfResource {
    pub name: str
    pub initiator_type: str
    pub start_ms: f64
    pub duration_ms: f64
    pub transfer_size: u64
    pub status: u32
}

/// Everything a page's scripts can touch outside the JavaScript heap.
pub struct Page {
    pub dom: Dom
    /// Same-origin child iframe documents (indexed by `doc_idx - 1`, empty when unused).
    pub sub_doms: Vec<Dom>
    pub sub_urls: Vec<str>
    pub frame_links: Vec<FrameLinkInfo>
    pub frame_cmds: Vec<FrameCmd>
    pub next_frame_id: u32
    pub frame_id: u32
    pub parent_frame_id: u32
    pub frame_depth: u32 = 0
    pub frame_name: str
    pub opaque_origin: bool
    pub allow_scripts: bool
    pub allow_forms: bool
    pub bc_outbox: Vec<BroadcastMsg> = []
    pub worker_fw_blocks: Vec<FwBlockRecord> = []
    pub url: str
    pub referrer: str
    pub jar: marrow.vault.Jar
    pub local: Vec<marrow.vault.StorageItem>
    pub session: Vec<marrow.vault.StorageItem>
    pub idb: Vec<marrow.vault.StorageItem>
    pub languages: Vec<str>
    pub timezone: str
    pub user_agent: str
    pub viewport: (u32, u32)
    /// `(id, due)` in milliseconds on the monotonic clock.
    pub timers: Vec<(u64, i64)>
    /// Timer ids scheduled with original delay > 500 ms (long polling/heartbeat intervals; 0 heap when unused).
    pub long_timers: Vec<u64> = []
    pub calls: Vec<Call>
    pub aborted: Vec<u64>
    pub ws_cmds: Vec<WsCmd>
    pub sse_cmds: Vec<SseCmd>
    pub worker_cmds: Vec<WorkerCmd>
    pub worker_id: u32
    pub worker_net: Vec<WorkerNetCtx>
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
    /// Per-action state effect accumulator (preserved across document commits; empty on clean reads).
    pub effects: EffectLog
    /// Normalized MIME type of the committed document response (e.g. `text/html`, `application/pdf`).
    pub content_type: str = "text/html"
    /// Canvas/WebGL usage signals recorded during Tier-2 script execution.
    pub canvas_flags: u8 = 0
    /// Bounded vector draw commands per `<canvas>` (empty when unused -> 0 heap allocs).
    pub canvas_scenes: Vec<CanvasScene> = []
    /// Lazy native Custom Elements v1 store (empty when unused -> 0 heap allocs).
    pub custom_elems: Vec<CustomElemStore> = []
    /// Lazy native CSSOM Constructable Stylesheets store (empty when unused -> 0 heap allocs).
    pub cssom: Vec<CssomStore> = []
    /// Navigation & subresource performance timing records (zero heap when no subresources fetched).
    pub perf_nav_interactive: i64 = 0
    pub perf_nav_load_end: i64 = 0
    pub perf_nav_transfer: u64 = 0
    pub perf_resources: Vec<PerfResource> = []
    /// Viewport scroll offset in CSS pixels (`(0, 0)` at rest; zero heap).
    pub scroll_x: f64 = 0.0
    pub scroll_y: f64 = 0.0
    /// Native JS dialog policy & secret-redacted dialog records (empty at rest -> 0 heap allocs).
    pub dialog_policy: u8 = DIALOG_POLICY_ACCEPT
    pub dialog_prompt_text: str = ""
    pub dialog_seq: u64 = 0
    pub dialogs: Vec<DialogRecord> = []
    /// Pending popup requests from `<a target="_blank">` or `window.open(url)` (empty at rest -> 0 heap).
    pub popup_reqs: Vec<PopupRequest> = []
    /// Pending download requests from `<a download>` (empty at rest -> 0 heap).
    pub download_reqs: Vec<DownloadRequest> = []
    /// Most recent HTML5 constraint validation failures from blocked `requestSubmit` (empty at rest -> 0 heap).
    pub validation_seq: u64 = 0
    pub last_validation_errors: Vec<ValidationErrorRecord> = []
    /// Lazily-created `marrow_intl` store used only by `PageHost` (tests/CLI); stays empty in `marrowd`.
    pub intl: Vec<marrow_intl.IntlStore> = []
}

pub fn Page.is_long_timer(p: Page, id: u64) -> bool {
    if p.long_timers.is_empty() { return false }
    for tid in p.long_timers { if tid == id { return true } }
    false
}

pub fn Page.mark_long_timer(mut p: Page, id: u64, delay_ms: i64) {
    if delay_ms > QUIESCE_SHORT_TIMER_MS {
        if !p.is_long_timer(id) { p.long_timers.push(id) }
    } else {
        p.unmark_long_timer(id)
    }
}

pub fn Page.unmark_long_timer(mut p: Page, id: u64) {
    if p.long_timers.is_empty() { return }
    if p.long_timers.find_index({ x => x == id }) is .Some(i) {
        let _ = try p.long_timers.remove(i)
    }
}

pub fn Page.blank() -> Page {
    Page {
        dom: Dom.new(), sub_doms: [], sub_urls: [], frame_links: [], frame_cmds: [],
        next_frame_id: 1, frame_id: 0, parent_frame_id: 0, frame_name: "", opaque_origin: false, allow_scripts: true, allow_forms: true,
        url: "about:blank", referrer: "", jar: marrow.vault.Jar.new(), local: [], session: [], idb: [],
        languages: ["en-US"], timezone: "UTC", user_agent: "", viewport: (1280, 800), timers: [], calls: [], aborted: [], ws_cmds: [], sse_cmds: [], worker_cmds: [], worker_id: 0, worker_net: [], nav: .None, ran: Set.new(),
        scripts: [], selectors: Map.new(), started: 0, dirty: false, layout: .None, effects: EffectLog.new(),
        content_type: "text/html", canvas_flags: 0, canvas_scenes: [],
        bc_outbox: [], worker_fw_blocks: [],
        custom_elems: [], cssom: [], perf_nav_interactive: 0, perf_nav_load_end: 0, perf_nav_transfer: 0, perf_resources: [],
    }
}

/// Parses HTML `sandbox` attribute tokens into `(allow_scripts, allow_same_origin, allow_forms)`.
pub fn parse_sandbox_attr(has_sandbox: bool, val: str) -> (bool, bool, bool) {
    if !has_sandbox { return (true, true, true) }
    let allow_scripts: bool = false
    let allow_same_origin: bool = false
    let allow_forms: bool = false
    let low: str = marrow.vault.ascii_lower(val)
    let b: [u8] = low
    let start: u64 = 0
    for i in 0..b.len() + 1 {
        if i < b.len() && !is_space(b[i]) { continue }
        if i > start {
            match low[start..i] {
                "allow-scripts" => allow_scripts = true,
                "allow-same-origin" => allow_same_origin = true,
                "allow-forms" => allow_forms = true,
                _ => {},
            }
        }
        start = i + 1
    }
    (allow_scripts, allow_same_origin, allow_forms)
}

pub fn Page.origin(p: Page) -> str {
    if p.opaque_origin { return "null" }
    let .Some(u) = (try std.url.parse(p.url)).ok() else { return "null" }
    marrow.js.url_origin(u)
}

/// Per-origin limit on web storage, as browsers have.
const STORAGE_QUOTA: u64 = 5_242_880
/// Per-origin limit on IndexedDB storage (encrypted inside the profile vault).
const IDB_QUOTA: u64 = 52_428_800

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
pub layer PageHost(boot: BootSnap): marrow.js.Host needs { marrow.net.Sys, marrow.vault.Sys, marrow.js.WasmSys } {
    fn boot(mut vm: marrow.js.Vm) -> Option<u32> { if boot.unit.protos.is_empty() { .None } else { .Some(vm.load(boot.unit, "marrow:prelude", "")) } }
    fn boot_snap(cap: u64, fuel: u64) -> Option<(marrow.js.Vm, marrow.js.Val)> {
        if boot.vm is .Some(snap) { .Some((marrow.js.Vm.copy_from(snap, cap, fuel), boot.hooks)) } else { .None }
    }
    fn call(mut vm: marrow.js.Vm, id: u32, this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
        if id == N_DOM_INTL_OP {
            let st: marrow_intl.IntlStore = vm.page.intl.pop() ?? marrow_intl.IntlStore.new()
            let res = try dom_intl_op(mut vm, mut st, args)
            vm.page.intl.push(move st)
            return match res { .Ok(v) => v, .Err(e) => fail e }
        }
        dom_native(mut vm, id, this_val, args)?
    }
    fn get(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> Option<marrow.js.Val> { .None }
    fn set(mut _vm: marrow.js.Vm, _data: u32, _key: u32, _v: marrow.js.Val) -> bool fails { marrow.js.Throw } { false }
    fn remove(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> bool { false }
    fn keys(mut _vm: marrow.js.Vm, _data: u32) -> Vec<str> { [] }
    fn now_ms() -> f64 { marrow.net.Sys.det_unix_ms().to_f64() }
    fn random() -> f64 {
        let v: u64 = if marrow.net.Sys.det_mode() != 0 { marrow.net.Sys.det_random_u64() } else { random_u64() }
        (v >> 11).to_f64() / 9007199254740992.0
    }
    fn cancelled() -> bool { marrow.net.Sys.lane_cancelled() != 0 }
    fn wasm_call(mut vm: marrow.js.Vm, id: u32, this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
        provide { PageHost(boot) } { vm.wasm_native_impl(id, this_val, args)? }
    }
    fn wasm_sweep(mut vm: marrow.js.Vm) { vm.sweep_wasm_impl() }
    fn wasm_close(mut vm: marrow.js.Vm) { vm.close_wasm_impl() }
    fn wasm_clone_mod(mut vm: marrow.js.Vm, obj_id: u32) -> marrow.js.Val fails { marrow.js.Throw } { vm.wasm_clone_module_impl(obj_id)? }
    fn wasm_clone_rt(src: marrow.js.WasmRuntime) -> marrow.js.WasmRuntime { marrow.js.WasmRuntime.clone_full(src) }
    fn unit_cache_enabled() -> bool { false }
    fn unit_cache_get(_source: str, _strict_mode: bool, _is_module: bool) -> Option<marrow.js.Unit> { .None }
    fn unit_cache_put(_source: str, _strict_mode: bool, _is_module: bool, _unit: marrow.js.Unit) {}
    fn unit_cache_load(mut _vm: marrow.js.Vm, _source: str, _url: str, _keep_src: str, _strict_mode: bool, _is_module: bool) -> Option<u32> { .None }
    fn unit_cache_store_load(mut vm: marrow.js.Vm, _source: str, url: str, keep_src: str, _strict_mode: bool, _is_module: bool, move unit: marrow.js.Unit) -> u32 {
        vm.load_owned(move unit, url, keep_src)
    }
    fn net_cache_lookup(_req: marrow.net.Request) -> Option<marrow.net.Response> { .None }
    fn net_cache_store(_req: marrow.net.Request, _resp: marrow.net.Response) {}
    fn net_rate_check(_url: str) -> i64 { 0 }
    fn net_rate_observe(_url: str, _status: u32, _retry_after: Option<str>) {}
    fn tz_offset_at(mut vm: marrow.js.Vm, tz: str, epoch_ms: f64) -> Option<f64> {
        if tz.is_empty() || tz == "UTC" || tz == "Etc/UTC" || !epoch_ms.is_finite() { return .None }
        let st: marrow_intl.IntlStore = vm.page.intl.pop() ?? marrow_intl.IntlStore.new()
        let r: Option<f64> = dom_intl_tz_offset(mut st, tz, epoch_ms)
        vm.page.intl.push(move st)
        r
    }
}

/// Unified daemon-shared state for Stage 2 / Pillar 1: CoW auth sessions, bounded public
/// static asset cache (`<= 16 MiB`), and per-origin adaptive rate-limiter.
/// Compiled-JS `Unit` templates live in a separate lock-minimal `SharedUnitCache`.
pub struct SwarmCacheState {
    pub sessions: marrow.vault.SessionStore
    pub asset_cache: marrow.net.SharedAssetCache
    pub origin_sched: marrow.net.OriginScheduler
    pub broadcast_bus: BroadcastBus = BroadcastBus.new()
    pub tools: marrow.vault.ToolRegistry = marrow.vault.ToolRegistry.new()
}

pub fn SwarmCacheState.new() -> SwarmCacheState {
    SwarmCacheState {
        sessions: marrow.vault.SessionStore.new(),
        asset_cache: marrow.net.SharedAssetCache.default_new(),
        origin_sched: marrow.net.OriginScheduler.default_new(),
        broadcast_bus: BroadcastBus.new(),
        tools: marrow.vault.ToolRegistry.new(),
    }
}

pub fn swarm_pack_flags_ex(cow_workers: u64, rl_active: bool, asset_nonempty: bool, bc_active: bool) -> u64 {
    (cow_workers & 0xFFFF_FFFF)
        | (if bc_active { 1u64 << 61 } else { 0u64 })
        | (if asset_nonempty { 1u64 << 62 } else { 0u64 })
        | (if rl_active { 1u64 << 63 } else { 0u64 })
}

pub fn swarm_pack_flags(cow_workers: u64, rl_active: bool) -> u64 {
    swarm_pack_flags_ex(cow_workers, rl_active, false, false)
}

pub fn SwarmCacheState.pack_flags(s: SwarmCacheState) -> u64 {
    swarm_pack_flags_ex(
        s.sessions.workers_by_id.len(),
        s.origin_sched.is_active(),
        !s.asset_cache.entries.is_empty(),
        !s.broadcast_bus.msgs.is_empty(),
    ) | (if !s.tools.is_empty() { 1u64 << 60 } else { 0u64 })
}

pub fn swarm_cow_count(flags: u64) -> u64 { flags & 0xFFFF_FFFF }
pub fn swarm_tools_active(flags: u64) -> bool { ((flags >> 60) & 1) != 0 }
pub fn swarm_bc_active(flags: u64) -> bool { ((flags >> 61) & 1) != 0 }
pub fn swarm_asset_nonempty(flags: u64) -> bool { ((flags >> 62) & 1) != 0 }
pub fn swarm_rl_active(flags: u64) -> bool { (flags >> 63) != 0 }

/// Daemon-wide `Host` layer combining `PageHost` with lock-minimal shared content-addressed
/// compiled-JS `Unit` cache, strictly isolated public static asset cache (`<= 16 MiB`),
/// and per-origin adaptive rate-limiter.
/// Used exclusively by `marrowd` so the JS/DOM engine monomorphizes exactly once (zero binary bloat).
pub layer SwarmPageHost(
    boot: BootSnap,
    swarm_state: Shared<Mutex<SwarmCacheState>>,
    swarm_units: Shared<Mutex<marrow.js.SharedUnitCache>>,
    swarm_flags: Shared<std.sync.Atomic<u64>>,
    asset_fast_misses: Shared<std.sync.Atomic<u64>>,
    asset_fast_bypassed: Shared<std.sync.Atomic<u64>>,
    swarm_intl: Shared<Mutex<Vec<marrow_intl.IntlStore>>>,
): marrow.js.Host needs { marrow.net.Sys, marrow.vault.Sys, marrow.js.WasmSys } {
    fn boot(mut vm: marrow.js.Vm) -> Option<u32> { if boot.unit.protos.is_empty() { .None } else { .Some(vm.load(boot.unit, "marrow:prelude", "")) } }
    fn boot_snap(cap: u64, fuel: u64) -> Option<(marrow.js.Vm, marrow.js.Val)> {
        if boot.vm is .Some(snap) { .Some((marrow.js.Vm.copy_from(snap, cap, fuel), boot.hooks)) } else { .None }
    }
    fn call(mut vm: marrow.js.Vm, id: u32, this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
        if id == N_DOM_INTL_OP {
            let res = swarm_intl.with_mutex { mut slot => {
                if slot.is_empty() { slot.push(marrow_intl.IntlStore.new()) }
                try dom_intl_op(mut vm, mut slot[0], args)
            } }
            return match res { .Ok(v) => v, .Err(e) => fail e }
        }
        dom_native(mut vm, id, this_val, args)?
    }
    fn get(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> Option<marrow.js.Val> { .None }
    fn set(mut _vm: marrow.js.Vm, _data: u32, _key: u32, _v: marrow.js.Val) -> bool fails { marrow.js.Throw } { false }
    fn remove(mut _vm: marrow.js.Vm, _data: u32, _key: u32) -> bool { false }
    fn keys(mut _vm: marrow.js.Vm, _data: u32) -> Vec<str> { [] }
    fn now_ms() -> f64 { marrow.net.Sys.det_unix_ms().to_f64() }
    fn random() -> f64 {
        let v: u64 = if marrow.net.Sys.det_mode() != 0 { marrow.net.Sys.det_random_u64() } else { random_u64() }
        (v >> 11).to_f64() / 9007199254740992.0
    }
    fn cancelled() -> bool { marrow.net.Sys.lane_cancelled() != 0 }
    fn wasm_call(mut vm: marrow.js.Vm, id: u32, this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
        provide { SwarmPageHost(boot, swarm_state, swarm_units, swarm_flags, asset_fast_misses, asset_fast_bypassed, swarm_intl) } { vm.wasm_native_impl(id, this_val, args)? }
    }
    fn wasm_sweep(mut vm: marrow.js.Vm) { vm.sweep_wasm_impl() }
    fn wasm_close(mut vm: marrow.js.Vm) { vm.close_wasm_impl() }
    fn wasm_clone_mod(mut vm: marrow.js.Vm, obj_id: u32) -> marrow.js.Val fails { marrow.js.Throw } { vm.wasm_clone_module_impl(obj_id)? }
    fn wasm_clone_rt(src: marrow.js.WasmRuntime) -> marrow.js.WasmRuntime { marrow.js.WasmRuntime.clone_full(src) }
    fn unit_cache_enabled() -> bool { true }
    fn unit_cache_get(source: str, strict_mode: bool, is_module: bool) -> Option<marrow.js.Unit> {
        let key: str = marrow.js.unit_cache_key(source, strict_mode, is_module)
        let hit: Option<Shared<marrow.js.Unit>> = swarm_units.with_mutex { mut uc => uc.get_shared(key) }
        match move hit {
            .Some(su) => {
                let cloned: marrow.js.Unit = su.with { u => u.clone_unit() }
                Shared.release(move su)
                .Some(cloned)
            },
            .None => .None,
        }
    }
    fn unit_cache_put(source: str, strict_mode: bool, is_module: bool, unit: marrow.js.Unit) {
        let approx: u64 = unit.approx_bytes()
        if approx > marrow.js.DEFAULT_UNIT_CACHE_MAX_ENTRY_BYTES { return }
        let key: str = marrow.js.unit_cache_key(source, strict_mode, is_module)
        let su: Shared<marrow.js.Unit> = Shared.new(unit.clone_unit())
        let _ = swarm_units.with_mutex { mut uc => uc.put_shared(key, source.len(), strict_mode, is_module, approx, move su) }
    }
    fn unit_cache_load(mut vm: marrow.js.Vm, source: str, url: str, keep_src: str, strict_mode: bool, is_module: bool) -> Option<u32> {
        let key: str = marrow.js.unit_cache_key(source, strict_mode, is_module)
        let hit: Option<Shared<marrow.js.Unit>> = swarm_units.with_mutex { mut uc => uc.get_shared(key) }
        match move hit {
            .Some(su) => {
                let code: u32 = su.with { u => vm.load(u, url, keep_src) }
                Shared.release(move su)
                .Some(code)
            },
            .None => .None,
        }
    }
    fn unit_cache_store_load(mut vm: marrow.js.Vm, source: str, url: str, keep_src: str, strict_mode: bool, is_module: bool, move unit: marrow.js.Unit) -> u32 {
        let u: marrow.js.Unit = unit
        if keep_src.is_empty() {
            for p in mut u.protos {
                if !p.lines.is_empty() { p.lines = [] }
            }
        }
        let approx: u64 = u.approx_bytes()
        let key: str = marrow.js.unit_cache_key(source, strict_mode, is_module)
        if approx + key.len() + 96 <= marrow.js.DEFAULT_UNIT_CACHE_MAX_ENTRY_BYTES {
            let su: Shared<marrow.js.Unit> = Shared.new(move u)
            let store_ref: Shared<marrow.js.Unit> = su.share()
            let _ = swarm_units.with_mutex { mut uc => uc.put_shared(key, source.len(), strict_mode, is_module, approx, move store_ref) }
            let code: u32 = su.with { cu => vm.load(cu, url, keep_src) }
            Shared.release(move su)
            return code
        }
        vm.load_owned(move u, url, keep_src)
    }
    fn net_cache_lookup(req: marrow.net.Request) -> Option<marrow.net.Response> {
        let fl: u64 = swarm_flags.with { a => a.load(.Acquire) }
        if !swarm_asset_nonempty(fl) {
            if std.text.eq_ignore_ascii_case(req.method, "GET") {
                asset_fast_misses.with { a => { let _ = a.fetch_add(1, .Relaxed) } }
            }
            return .None
        }
        let now_ms: i64 = marrow.net.Sys.now_ms()
        swarm_state.with_mutex { mut sw => sw.asset_cache.lookup(req, now_ms) }
    }
    fn net_cache_store(req: marrow.net.Request, resp: marrow.net.Response) {
        let pre: u8 = marrow.net.precheck_asset_store(req, resp, marrow.net.DEFAULT_ASSET_CACHE_MAX_ENTRY_BYTES)
        if pre == 0 { return }
        if pre == 1 {
            asset_fast_bypassed.with { a => { let _ = a.fetch_add(1, .Relaxed) } }
            return
        }
        let now_ms: i64 = marrow.net.Sys.now_ms()
        let next_fl: u64 = swarm_state.with_mutex { mut sw => {
            let _ = sw.asset_cache.store(req, resp, now_ms)
            sw.pack_flags()
        } }
        swarm_flags.with { a => a.store(next_fl, .Release) }
    }
    fn net_rate_check(url: str) -> i64 {
        let fl: u64 = swarm_flags.with { a => a.load(.Acquire) }
        if !swarm_rl_active(fl) { return 0 }
        let now_ms: i64 = marrow.net.Sys.now_ms()
        swarm_state.with_mutex { mut sw => sw.origin_sched.check_or_acquire(url, now_ms) }
    }
    fn net_rate_observe(url: str, status: u32, retry_after: Option<str>) {
        let fl: u64 = swarm_flags.with { a => a.load(.Acquire) }
        if status != 429 && !swarm_rl_active(fl) { return }
        let now_ms: i64 = marrow.net.Sys.now_ms()
        let now_unix_ms: i64 = marrow.net.Sys.unix_ms()
        let ent: u64 = random_u64()
        let next_fl: u64 = swarm_state.with_mutex { mut sw => {
            let _ = sw.origin_sched.on_response(url, status, retry_after, now_ms, now_unix_ms, ent)
            sw.pack_flags()
        } }
        swarm_flags.with { a => a.store(next_fl, .Release) }
    }
    fn tz_offset_at(mut _vm: marrow.js.Vm, tz: str, epoch_ms: f64) -> Option<f64> {
        if tz.is_empty() || tz == "UTC" || tz == "Etc/UTC" || !epoch_ms.is_finite() { return .None }
        swarm_intl.with_mutex { mut slot => {
            if slot.is_empty() { slot.push(marrow_intl.IntlStore.new()) }
            dom_intl_tz_offset(mut slot[0], tz, epoch_ms)
        } }
    }
}

priv fn random_u64() -> u64 needs { marrow.vault.Sys } {
    let b: Vec<u8> = Vec.filled(8, 0)
    let _ = marrow.vault.Sys.random(mut b)
    let v: u64 = 0
    for x in b { v = (v << 8) | x.to_u64() }
    v
}

/// A node argument, checked against the main arena or a same-origin sub-document arena.
priv fn node_at_doc(mut vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> (u32, u32) fails { marrow.js.Throw } {
    let v: marrow.js.Val = vm.arg(args, i)
    let packed: u32 = v.index()
    let di: u32 = packed >> DOC_SHIFT
    let li: u32 = packed & NODE_MASK
    let ok: bool = if di == 0 {
        li.to_u64() < vm.page.dom.nodes.len()
    } else {
        let si: u64 = (di - 1).to_u64()
        si < vm.page.sub_doms.len() && li.to_u64() < vm.page.sub_doms[si].nodes.len()
    }
    if !ok { fail vm.type_error("parameter is not of type 'Node'") }
    (di, li)
}

priv fn dom_view(page: Page, di: u32) -> view Dom {
    if di == 0 { page.dom } else { page.sub_doms[(di - 1).to_u64()] }
}

priv fn packed_val(di: u32, id: u32) -> marrow.js.Val {
    if id == NIL { marrow.js.Val.int(-1) } else { marrow.js.Val.int(pack_node(di, id).to_i64()) }
}

/// A node argument, checked against the main arena.
priv fn node_at(mut vm: marrow.js.Vm, args: marrow.js.Args, i: u32) -> u32 fails { marrow.js.Throw } {
    let (di, li) = node_at_doc(mut vm, args, i)?
    if di != 0 { fail vm.type_error("parameter is not of type 'Node'") }
    li
}

priv fn node_val(id: u32) -> marrow.js.Val { if id == NIL { marrow.js.Val.int(-1) } else { marrow.js.Val.int(id.to_i64()) } }

priv fn dom_set_text_op(mut d: Dom, id: u32, t: str) {
    if d.nodes[id.to_u64()].text != t {
        let old_len: u64 = d.nodes[id.to_u64()].text.len()
        let new_len: u64 = t.len()
        if new_len >= old_len {
            d.bytes += new_len - old_len
        } else {
            let diff: u64 = old_len - new_len
            d.bytes = if d.bytes > diff { d.bytes - diff } else { 0 }
        }
        d.version += 1
        d.text_changed += 1
        d.nodes[id.to_u64()].text = t.clone()
    }
}

priv fn dom_set_text_content_op(mut d: Dom, id: u32, t: str) {
    if d.nodes[id.to_u64()].first == NIL && t.is_empty() { return }
    let old_text: str = d.text_of(id)
    for c in d.children(id) { d.detach(c) }
    if !t.is_empty() {
        let n: u32 = d.make(TEXT, "", t)
        d.append(id, n)
    }
    if old_text != t { d.text_changed += 1 }
}

priv fn dom_create_op(mut d: Dom, kind: u8, name: str, text: str, ns: u8) -> u32 {
    let id: u32 = d.make(kind, name, text)
    d.nodes[id.to_u64()].ns = ns
    let is_tmpl: bool = kind == ELEMENT && (ns & NS_MASK) == NS_HTML && (name == "template" || ((ns & NS_PREFIX_BIT) != 0 && name.ends_with(":template")))
    if is_tmpl {
        let c: u32 = d.make(FRAGMENT, "", "")
        d.nodes[id.to_u64()].content = c
    }
    id
}

/// Marks every HTML `<script>` inside `root` (and recursively inside `<template>` contents) as already started.
priv fn mark_scripts_ran(d: Dom, root: u32, di: u32, mut ran: Set<u32>) {
    let n: u32 = d.following(root, root)
    while n != NIL {
        if d.is(n, "script") { let _ = ran.insert(pack_node(di, n)) }
        let tc: u32 = d.at(n).content
        if tc != NIL { mark_scripts_ran(d, tc, di, mut ran) }
        n = d.following(n, root)
    }
}

/// Copies the HTML5 script "already started" flag from source nodes to cloned/imported nodes.
priv fn sync_cloned_scripts_ran(src_d: Dom, src: u32, sdi: u32, dst_d: Dom, dst: u32, ddi: u32, mut ran: Set<u32>) {
    if src_d.is(src, "script") && ran.contains(pack_node(sdi, src)) { let _ = ran.insert(pack_node(ddi, dst)) }
    let sc: u32 = src_d.at(src).content
    let dc: u32 = dst_d.at(dst).content
    if sc != NIL && dc != NIL { sync_cloned_scripts_ran(src_d, sc, sdi, dst_d, dc, ddi, mut ran) }
    let a: u32 = src_d.at(src).first
    let b: u32 = dst_d.at(dst).first
    while a != NIL && b != NIL {
        sync_cloned_scripts_ran(src_d, a, sdi, dst_d, b, ddi, mut ran)
        a = src_d.at(a).next
        b = dst_d.at(b).next
    }
}

priv fn dom_set_value_op(mut d: Dom, id: u32, v: Option<str>) {
    let def_v: str = if d.is(id, "input") { d.attr(id, "value") ?? "" } else { d.text_of(id) }
    let old_eff: str = d.nodes[id.to_u64()].value.clone() ?? def_v.clone()
    let new_eff: str = v.clone() ?? def_v
    d.nodes[id.to_u64()].value = v.clone()
    if new_eff != old_eff {
        d.version += 1
        d.attrs_changed += 1
    }
}

priv fn dom_set_checked_op(mut d: Dom, id: u32, v: Option<bool>) {
    let old_chk: bool = d.is_checked(id)
    d.nodes[id.to_u64()].checked = v
    let new_chk: bool = d.is_checked(id)
    if new_chk != old_chk {
        d.version += 1
        d.attrs_changed += 1
    }
}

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
    if b.len() > 64 {
        let buf: std.bytes.Bytes = std.bytes.Bytes.with_capacity(b.len())
        let need_sp: bool = !out.is_empty() && !out.ends_with(" ") && !out.ends_with("\n")
        let from: u64 = 0
        for i in 0..b.len() + 1 {
            if i < b.len() && !is_space(b[i]) { continue }
            if i > from {
                buf.push_bytes(b[from..i])
                need_sp = true
            }
            if i < b.len() && need_sp {
                buf.push_byte(' ')
                need_sp = false
            }
            from = i + 1
        }
        if !buf.is_empty() { out.push(std.bytes.Bytes.into_str_lossy(move buf)) }
        return
    }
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
    vm.install(o.id(), FNS_HYDRATION)
    vm.install(o.id(), FNS_ACTION)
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
    let data: u32 = vm.h.buffers.put(marrow.js.ArrayBuf { bytes, detached: false })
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
        if vm.h.buffers.items[d].detached { return .Some([]) }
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
        if vm.h.buffers.items[bd].detached || tv_off + byte_len > vm.h.buffers.items[bd].bytes.len() { return .Some([]) }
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
kind/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.int(dom_view(vm.page, di).at(li).kind.to_i64())
name/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let n: str = dom_view(vm.page, di).at(li).name.clone()
    vm.h.str(n)
ns/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.int(dom_view(vm.page, di).at(li).ns.to_i64())
parent/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).parent)
first/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).first)
last/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).last)
prev/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).prev)
next/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).next)
following/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let (dr, lr) = node_at_doc(mut vm, args, 1)?
    if di != dr { return node_val(NIL) }
    packed_val(di, dom_view(vm.page, di).following(li, lr))
within/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    if num_at(vm, args, 1) < 0.0 {
        return marrow.js.Val.of_bool(dom_view(vm.page, di).connected(li))
    }
    let (dr, lr) = node_at_doc(mut vm, args, 1)?
    marrow.js.Val.of_bool(di == dr && dom_view(vm.page, di).within(li, lr))
content/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    packed_val(di, dom_view(vm.page, di).at(li).content)
text/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let t: str = dom_view(vm.page, di).at(li).text.clone()
    vm.h.str(t)
setText/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let t: str = text_at(mut vm, args, 1)
    if di == 0 { dom_set_text_op(mut vm.page.dom, li, t) } else { dom_set_text_op(mut vm.page.sub_doms[(di - 1).to_u64()], li, t) }
    grew(mut vm, 0)?
    marrow.js.UNDEF
textContent/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let t: str = dom_view(vm.page, di).text_of(li)
    vm.h.str(t)
setTextContent/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let t: str = text_at(mut vm, args, 1)
    if di == 0 { dom_set_text_content_op(mut vm.page.dom, li, t) } else { dom_set_text_content_op(mut vm.page.sub_doms[(di - 1).to_u64()], li, t) }
    grew(mut vm, 0)?
    marrow.js.UNDEF
innerText/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let t: str = dom_view(vm.page, di).inner_text(li)
    vm.h.str(t)
attr/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let n: str = text_at(mut vm, args, 1)
    match dom_view(vm.page, di).attr(li, n) { .Some(v) => vm.h.str(v), .None => marrow.js.NULL }
setAttr/3:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let raw_n: str = text_at(mut vm, args, 1)
    let v: str = text_at(mut vm, args, 2)
    if vm.arg(args, 3).is_num() && num_at(vm, args, 3) != 0.0 {
        let d: view Dom = dom_view(vm.page, di)
        let html_ns: bool = (d.at(li).ns & 0x7F) == 0
        let n: str = if html_ns {
            let has_up: bool = false
            let nb: [u8] = raw_n
            for b in nb { if b >= 'A' && b <= 'Z' { has_up = true; break } }
            if has_up { marrow.vault.ascii_lower(raw_n) } else { raw_n }
        } else { raw_n }
        if !is_valid_attr_local_name(n) { return marrow.js.Val.int(-1) }
        let tag_is_iframe: bool = d.at(li).name == "iframe"
        if di == 0 { vm.page.dom.set_attr(li, n, v) } else { vm.page.sub_doms[(di - 1).to_u64()].set_attr(li, n, v) }
        grew(mut vm, 0)?
        if n == "popover" { return marrow.js.Val.int(2) }
        if (n.len() > 2 && n.byte(0) == 'o' && n.byte(1) == 'n')
            || (tag_is_iframe && (n == "src" || n == "srcdoc" || n == "sandbox" || n == "name")) {
            return marrow.js.Val.int(1)
        }
        return marrow.js.Val.int(0)
    }
    if di == 0 { vm.page.dom.set_attr(li, raw_n, v) } else { vm.page.sub_doms[(di - 1).to_u64()].set_attr(li, raw_n, v) }
    grew(mut vm, 0)?
    marrow.js.UNDEF
removeAttr/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let n: str = text_at(mut vm, args, 1)
    if di == 0 { vm.page.dom.remove_attr(li, n) } else { vm.page.sub_doms[(di - 1).to_u64()].remove_attr(li, n) }
    marrow.js.UNDEF
attrs/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let all: Vec<Attr> = dom_view(vm.page, di).at(li).attrs.clone()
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
    let ns: u8 = num_at(vm, args, 3).to_u8()
    let di: u32 = if vm.arg(args, 4).is_num() { num_at(vm, args, 4).to_u32() } else { 0 }
    if di > 0 && (di - 1).to_u64() >= vm.page.sub_doms.len() { di = 0 }
    let id: u32 = if di == 0 { dom_create_op(mut vm.page.dom, kind, name, text, ns) } else { dom_create_op(mut vm.page.sub_doms[(di - 1).to_u64()], kind, name, text, ns) }
    grew(mut vm, 0)?
    packed_val(di, id)
insert/3:
    let (dp, p) = node_at_doc(mut vm, args, 0)?
    let (dc, id) = node_at_doc(mut vm, args, 1)?
    let fast: bool = vm.arg(args, 3).is_num() && num_at(vm, args, 3) != 0.0
    if fast {
        if dp == dc && dom_view(vm.page, dp).within(p, id) { return marrow.js.Val.int(-1) }
        let b: u32 = if num_at(vm, args, 2) < 0.0 { NIL } else {
            let (db, lb) = node_at_doc(mut vm, args, 2)?
            if db != dp || dom_view(vm.page, dp).at(lb).parent != p { return marrow.js.Val.int(-2) }
            lb
        }
        if dp != dc { fail vm.type_error("cannot insert node from another document directly; use importNode") }
        if dp == 0 { vm.page.dom.insert(p, id, b) } else { vm.page.sub_doms[(dp - 1).to_u64()].insert(p, id, b) }
        let d: view Dom = dom_view(vm.page, dp)
        // Fast leaf/non-connected check before walking subtree for scripts or iframes.
        if d.at(id).first == NIL {
            if d.at(id).kind != ELEMENT { return marrow.js.Val.int(0) }
            let nm: view str = d.at(id).name
            if nm != "script" && nm != "iframe" { return marrow.js.Val.int(0) }
            return marrow.js.Val.int(if d.connected(id) { 1 } else { 0 })
        }
        if !d.connected(id) { return marrow.js.Val.int(0) }
        let cur: u32 = id
        while cur != NIL {
            if d.at(cur).kind == ELEMENT {
                let nm: view str = d.at(cur).name
                if (nm == "script" && !vm.page.ran.contains(pack_node(dp, cur))) || nm == "iframe" {
                    return marrow.js.Val.int(1)
                }
            }
            cur = d.following(cur, id)
        }
        return marrow.js.Val.int(0)
    }
    if dp != dc { fail vm.type_error("cannot insert node from another document directly; use importNode") }
    let b: u32 = if num_at(vm, args, 2) < 0.0 { NIL } else {
        let (db, lb) = node_at_doc(mut vm, args, 2)?
        if db != dp { fail vm.type_error("invalid insertion") }
        lb
    }
    if dom_view(vm.page, dp).within(p, id) || (b != NIL && dom_view(vm.page, dp).at(b).parent != p) { fail vm.type_error("invalid insertion") }
    if dp == 0 { vm.page.dom.insert(p, id, b) } else { vm.page.sub_doms[(dp - 1).to_u64()].insert(p, id, b) }
    marrow.js.UNDEF
detach/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    if di == 0 { vm.page.dom.detach(li) } else { vm.page.sub_doms[(di - 1).to_u64()].detach(li) }
    marrow.js.UNDEF
html/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let h: str = dom_view(vm.page, di).html(li, vm.truthy(vm.arg(args, 1)))
    vm.h.str(h)
setHtml/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let h: str = text_at(mut vm, args, 1)
    if di == 0 {
        set_inner(mut vm.page.dom, li, h)
        let root: u32 = if vm.page.dom.at(li).content != NIL { vm.page.dom.at(li).content } else { li }
        mark_scripts_ran(vm.page.dom, root, 0, mut vm.page.ran)
    } else {
        set_inner(mut vm.page.sub_doms[(di - 1).to_u64()], li, h)
        let root: u32 = if vm.page.sub_doms[(di - 1).to_u64()].at(li).content != NIL { vm.page.sub_doms[(di - 1).to_u64()].at(li).content } else { li }
        mark_scripts_ran(vm.page.sub_doms[(di - 1).to_u64()], root, di, mut vm.page.ran)
    }
    grew(mut vm, 0)?
    marrow.js.UNDEF
fragment/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let h: str = text_at(mut vm, args, 1)
    let allow_scripts: bool = vm.truthy(vm.arg(args, 2))
    let f: u32 = if di == 0 {
        let r: u32 = parse_fragment(mut vm.page.dom, li, h, true)
        if !allow_scripts { mark_scripts_ran(vm.page.dom, r, 0, mut vm.page.ran) }
        r
    } else {
        let r: u32 = parse_fragment(mut vm.page.sub_doms[(di - 1).to_u64()], li, h, true)
        if !allow_scripts { mark_scripts_ran(vm.page.sub_doms[(di - 1).to_u64()], r, di, mut vm.page.ran) }
        r
    }
    grew(mut vm, 0)?
    packed_val(di, f)
clone/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let deep: bool = vm.truthy(vm.arg(args, 1))
    let c: u32 = if di == 0 {
        let out: u32 = vm.page.dom.clone_node(li, deep)
        if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.dom, li, 0, vm.page.dom, out, 0, mut vm.page.ran) }
        out
    } else {
        let out: u32 = vm.page.sub_doms[(di - 1).to_u64()].clone_node(li, deep)
        if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.sub_doms[(di - 1).to_u64()], li, di, vm.page.sub_doms[(di - 1).to_u64()], out, di, mut vm.page.ran) }
        out
    }
    grew(mut vm, 0)?
    packed_val(di, c)
query/3:
    let (di, root) = node_at_doc(mut vm, args, 0)?
    let sel: str = text_at(mut vm, args, 1)
    if !selector(mut vm, sel) { return marrow.js.NULL }
    let .Some(s) = vm.page.selectors.get_view(sel) else { return marrow.js.NULL }
    let hits: Vec<u32> = s.select(dom_view(vm.page, di), root, if vm.truthy(vm.arg(args, 2)) { std.u64.MAX } else { 1 })
    vm.new_array(hits.map { i => packed_val(di, i) })
matches/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let sel: str = text_at(mut vm, args, 1)
    if !selector(mut vm, sel) { return marrow.js.NULL }
    let .Some(s) = vm.page.selectors.get_view(sel) else { return marrow.js.NULL }
    marrow.js.Val.of_bool(s.matches(dom_view(vm.page, di), li, li))
byId/2:
    let (di, root) = node_at_doc(mut vm, args, 0)?
    let want: str = text_at(mut vm, args, 1)
    let d: view Dom = dom_view(vm.page, di)
    let n: u32 = d.following(root, root)
    while n != NIL {
        for a in d.at(n).attrs { if a.name == "id" && a.value == want && !want.is_empty() { return packed_val(di, n) } }
        n = d.following(n, root)
    }
    node_val(NIL)
value/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let v: Option<str> = dom_view(vm.page, di).at(li).value.clone()
    match v { .Some(s) => vm.h.str(s), .None => marrow.js.NULL }
setValue/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let v: Option<str> = if vm.arg(args, 1).is_nullish() { .None } else { .Some(text_at(mut vm, args, 1)) }
    if di == 0 { dom_set_value_op(mut vm.page.dom, li, v) } else { dom_set_value_op(mut vm.page.sub_doms[(di - 1).to_u64()], li, v) }
    marrow.js.UNDEF
checked/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.of_bool(dom_view(vm.page, di).is_checked(li))
setChecked/2:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let v: Option<bool> = if vm.arg(args, 1).is_nullish() { .None } else { .Some(vm.truthy(vm.arg(args, 1))) }
    if di == 0 { dom_set_checked_op(mut vm.page.dom, li, v) } else { dom_set_checked_op(mut vm.page.sub_doms[(di - 1).to_u64()], li, v) }
    marrow.js.UNDEF
visible/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.of_bool(dom_view(vm.page, di).visible(li))
disabled/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.of_bool(dom_view(vm.page, di).is_disabled(li))
ran/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    marrow.js.Val.of_bool(vm.page.ran.contains(pack_node(di, li)))
script/1:
    let (di, li) = node_at_doc(mut vm, args, 0)?
    let mark_only: bool = vm.truthy(vm.arg(args, 1))
    let packed: u32 = pack_node(di, li)
    let inserted: bool = vm.page.ran.insert(packed)
    if inserted && !mark_only { vm.page.scripts.push(packed) }
    if mark_only { marrow.js.Val.of_bool(inserted) } else { marrow.js.UNDEF }
quirks/0:
    marrow.js.Val.of_bool(vm.page.dom.quirks)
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
    if vm.truthy(vm.arg(args, 5)) && !vm.page.allow_forms { return marrow.js.UNDEF }
    let n: Nav = Nav { url: text_at(mut vm, args, 0), replace: vm.truthy(vm.arg(args, 1)), method: text_at(mut vm, args, 2), body: text_at(mut vm, args, 3), content_type: text_at(mut vm, args, 4) }
    vm.page.nav = .Some(n)
    marrow.js.UNDEF
cookie/0:
    if vm.page.opaque_origin { return vm.h.str("") }
    let .Some(t) = marrow.net.target_of(vm.page.url) else { return vm.h.str("") }
    let c: str = vm.page.jar.header(t, marrow.net.Sys.det_unix_ms() / 1000, true)
    vm.h.str(c)
setCookie/1:
    if vm.page.opaque_origin { return marrow.js.UNDEF }
    let s: str = text_at(mut vm, args, 0)
    let now: i64 = marrow.net.Sys.det_unix_ms() / 1000
    if marrow.net.target_of(vm.page.url) is .Some(t) {
        if marrow.vault.parse_set_cookie(s, t, now) is .Some(c) {
            // Scripts can neither create nor overwrite HttpOnly cookies.
            let guarded: bool = c.http_only
            for old in vm.page.jar.cookies { if old.http_only && old.name == c.name && old.domain == c.domain && old.path == c.path { guarded = true } }
            if !guarded {
                let dom: str = c.domain.clone()
                let nm: str = c.name.clone()
                let delta: u8 = vm.page.jar.store_delta(move c, now)
                if delta == marrow.vault.COOKIE_SET {
                    vm.page.dirty = true
                    vm.page.effects.record_cookie_set(dom, nm)
                } else if delta == marrow.vault.COOKIE_REMOVED {
                    vm.page.dirty = true
                    vm.page.effects.record_cookie_removed(dom, nm)
                }
            }
        }
    }
    marrow.js.UNDEF
storeGet/2:
    if vm.page.opaque_origin { return marrow.js.NULL }
    let k: str = text_at(mut vm, args, 1)
    let local: bool = store_of(vm, args)
    match store_find(vm, local, k) {
        .Some(i) => { let v: str = if local { vm.page.local[i].value.clone() } else { vm.page.session[i].value.clone() }
            vm.h.str(v) },
        .None => marrow.js.NULL,
    }
storeSet/3:
    if vm.page.opaque_origin { return marrow.js.FALSE }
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
                    vm.page.effects.record_storage_set(true, k)
                }
            } else if vm.page.session[i].value != v {
                vm.page.session[i].value = v
                vm.page.dirty = true
                vm.page.effects.record_storage_set(false, k)
            }
        },
        .None => {
            let key_name: str = k.clone()
            let item: marrow.vault.StorageItem = marrow.vault.StorageItem { origin, key: k, value: v }
            if local { vm.page.local.push(item) } else { vm.page.session.push(item) }
            vm.page.dirty = true
            vm.page.effects.record_storage_set(local, key_name)
        },
    }
    marrow.js.TRUE
storeRemove/2:
    if vm.page.opaque_origin { return marrow.js.UNDEF }
    let k: str = text_at(mut vm, args, 1)
    let local: bool = store_of(vm, args)
    if store_find(vm, local, k) is .Some(i) {
        if local { let _ = try vm.page.local.remove(i) } else { let _ = try vm.page.session.remove(i) }
        vm.page.dirty = true
        vm.page.effects.record_storage_remove(local, k)
    }
    marrow.js.UNDEF
storeKeys/1:
    if vm.page.opaque_origin { return vm.new_array([]) }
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
    let delay: i64 = std.num.min(ms, 2147483647.0).to_i64()
    if marrow.net.Sys.det_mode() != 0 && delay < 1 { delay = 1 }
    vm.page.timers.push((id, marrow.net.Sys.det_now_ms() + delay))
    vm.page.mark_long_timer(id, delay)
    marrow.js.UNDEF
untimer/1:
    let id: u64 = num_at(vm, args, 0).to_u64()
    if vm.page.timers.find_index({ t => t.0 == id }) is .Some(i) { let _ = try vm.page.timers.remove(i) }
    vm.page.unmark_long_timer(id)
    marrow.js.UNDEF
now/0:
    marrow.js.Val.num((marrow.net.Sys.det_now_ms() - vm.page.started).to_f64() + vm.page.started.to_f64())
started/0:
    marrow.js.Val.num(vm.page.started.to_f64())
scanPlaced/2:
    let (di, root) = node_at_doc(mut vm, args, 0)?
    let check_custom: bool = vm.truthy(vm.arg(args, 1))
    let d: view Dom = dom_view(vm.page, di)
    if !d.connected(root) { return marrow.js.NULL }
    let hits: Vec<marrow.js.Val> = []
    let id: u32 = root
    while id != NIL {
        if d.at(id).kind == ELEMENT {
            let name: view str = d.at(id).name
            if name == "script" && !vm.page.ran.contains(pack_node(di, id)) {
                hits.push(packed_val(di, id))
            } else if di == 0 && name == "iframe" {
                hits.push(packed_val(di, id))
            } else if check_custom && name.contains("-") {
                hits.push(packed_val(di, id))
            }
        }
        id = d.following(id, root)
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
bytes/1:
    marrow.js.Val.size(text_at(mut vm, args, 0).len())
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
agent/0:
    let ua: str = if !vm.page.user_agent.is_empty() { vm.page.user_agent.clone() } else { marrow.vault.USER_AGENT.clone() }
    vm.h.str(ua)
languages/0:
    let all: Vec<str> = vm.page.languages.clone()
    let out: Vec<marrow.js.Val> = []
    for l in all { out.push(vm.h.str(l)) }
    vm.new_array(out)
viewport/0:
    vm.new_array([marrow.js.Val.int(vm.page.viewport.0.to_i64()), marrow.js.Val.int(vm.page.viewport.1.to_i64())])
timezone/0:
    let tz: str = vm.page.timezone.clone()
    vm.h.str(tz)
intlSrc/0:
    vm.h.str(intl_js())
extrasSrc/0:
    vm.h.str(extras_js())
abNew/2:
    let n: f64 = num_at(vm, args, 0)
    if n < 0.0 || n > 67108864.0 || n != n { fail vm.range_error("Invalid array buffer length") }
    vm.need(32 + n.to_u64())?
    let bytes: Vec<u8> = Vec.filled(n.to_u64(), 0)
    make_ab(mut vm, move bytes, proto_at(vm, args, 1))?
abLen/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.ArrayBuffer { return marrow.js.Val.int(-1) }
    let bd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    if vm.h.buffers.items[bd].detached { return marrow.js.Val.size(0) }
    marrow.js.Val.size(vm.h.buffers.items[bd].bytes.len())
abSlice/4:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() || vm.h.objs[v.id().to_u64()].cls != marrow.js.Cls.ArrayBuffer { fail vm.type_error("Incompatible receiver") }
    let bd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    if vm.h.buffers.items[bd].detached { fail vm.type_error("Cannot perform ArrayBuffer.prototype.slice on a detached ArrayBuffer") }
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
    if vm.h.buffers.items[bd].detached { fail vm.type_error("Cannot construct view over a detached ArrayBuffer") }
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
    let vd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
    if vm.h.buffers.items[bd].detached { return marrow.js.Val.size(0) }
    marrow.js.Val.size(vm.h.views.items[vd].offset.to_u64())
taLen/1:
    let v: marrow.js.Val = vm.arg(args, 0)
    if !v.is_obj() { return marrow.js.Val.int(-1) }
    let cls: marrow.js.Cls = vm.h.objs[v.id().to_u64()].cls
    if cls != marrow.js.Cls.Typed && cls != marrow.js.Cls.DataView { return marrow.js.Val.int(-1) }
    let vd: u64 = vm.h.objs[v.id().to_u64()].data.to_u64()
    let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
    if vm.h.buffers.items[bd].detached { return marrow.js.Val.size(0) }
    marrow.js.Val.size(vm.h.views.items[vd].len.to_u64())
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
    if vm.h.buffers.items[dbd].detached || vm.h.buffers.items[sbd].detached {
        fail vm.type_error("Cannot perform TypedArray operation on a detached ArrayBuffer")
    }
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
    if vm.h.buffers.items[bd].detached { fail vm.type_error("Cannot perform DataView operation on a detached ArrayBuffer") }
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
    if vm.h.buffers.items[bd].detached { fail vm.type_error("Cannot perform DataView operation on a detached ArrayBuffer") }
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
        let off: u64 = vm.h.views.items[vd].offset.to_u64()
        let bd: u64 = vm.h.objs[vm.h.views.items[vd].buf.to_u64()].data.to_u64()
        if vm.h.buffers.items[bd].detached { return marrow.js.Val.int(-1) }
        let tmp: Vec<u8> = Vec.filled(byte_len, 0)
        if marrow.net.Sys.det_mode() != 0 { marrow.net.Sys.det_random_bytes(mut tmp) } else { let _ = marrow.vault.Sys.random(mut tmp) }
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
    if vm.h.buffers.items[bd].detached { dst_len = 0 }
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
    if marrow.net.Sys.det_mode() != 0 { marrow.net.Sys.det_random_bytes(mut b) } else { let _ = marrow.vault.Sys.random(mut b) }
    b[6] = (b[6] & 15) | 0x40
    b[8] = (b[8] & 63) | 0x80
    let h: Vec<u8> = []
    for i in 0..16u64 {
        if i == 4 || i == 6 || i == 8 || i == 10 { h.push('-') }
        h.push_hex(b[i].to_u64(), 2, .Lower)
    }
    vm.h.str(std.text.from_utf8_lossy(h))
storeClear/1:
    if vm.page.opaque_origin { return marrow.js.UNDEF }
    let local: bool = store_of(vm, args)
    let origin: str = vm.page.origin()
    let removed_keys: Vec<str> = []
    let kept: Vec<marrow.vault.StorageItem> = []
    let prev: Vec<marrow.vault.StorageItem> = if local { std.mem.take(mut vm.page.local) } else { std.mem.take(mut vm.page.session) }
    for it in move prev {
        if it.origin == origin {
            removed_keys.push(it.key.clone())
        } else {
            kept.push(move it)
        }
    }
    if local { vm.page.local = kept } else { vm.page.session = kept }
    if !removed_keys.is_empty() {
        vm.page.dirty = true
        vm.page.effects.record_storage_clear(local, removed_keys)
    }
    marrow.js.UNDEF
idb/3:
    let op: u32 = num_at(vm, args, 0).to_u32()
    if op == 0 { return vm.h.str(idb_js()) }
    if vm.page.opaque_origin {
        return match op { 1 => marrow.js.NULL, 4 => vm.new_array([]), _ => marrow.js.FALSE }
    }
    let origin: str = vm.page.origin()
    match op {
        1 => {
            let name: str = text_at(mut vm, args, 1)
            if vm.page.idb.find_index({ i => i.key == name && i.origin == origin }) is .Some(idx) {
                let v: str = vm.page.idb[idx].value.clone()
                return vm.h.str(v)
            }
            marrow.js.NULL
        },
        2 => {
            let name: str = text_at(mut vm, args, 1)
            let data: str = text_at(mut vm, args, 2)
            let used: u64 = name.len() + data.len()
            for it in vm.page.idb { if it.origin == origin && it.key != name { used += it.key.len() + it.value.len() } }
            if used > IDB_QUOTA { return marrow.js.FALSE }
            match vm.page.idb.find_index({ i => i.key == name && i.origin == origin }) {
                .Some(idx) => {
                    if vm.page.idb[idx].value != data {
                        vm.page.idb[idx].value = data
                        vm.page.dirty = true
                        vm.page.effects.record_idb_set(name)
                    }
                },
                .None => {
                    let db_name: str = name.clone()
                    vm.page.idb.push(marrow.vault.StorageItem { origin, key: name, value: data })
                    vm.page.dirty = true
                    vm.page.effects.record_idb_set(db_name)
                },
            }
            marrow.js.TRUE
        },
        3 => {
            let name: str = text_at(mut vm, args, 1)
            if vm.page.idb.find_index({ i => i.key == name && i.origin == origin }) is .Some(idx) {
                let _ = try vm.page.idb.remove(idx)
                vm.page.dirty = true
                vm.page.effects.record_idb_removed(name)
                return marrow.js.TRUE
            }
            marrow.js.FALSE
        },
        4 => {
            let out: Vec<marrow.js.Val> = []
            let pairs: Vec<(str, str)> = []
            for it in vm.page.idb { if it.origin == origin { pairs.push((it.key.clone(), it.value.clone())) } }
            for pair in pairs {
                out.push(vm.h.str(pair.0))
                out.push(vm.h.str(pair.1))
            }
            vm.new_array(out)
        },
        _ => marrow.js.UNDEF,
    }
stream/4:
    let op: u32 = num_at(vm, args, 0).to_u32()
    let id: u64 = num_at(vm, args, 1).to_u64()
    match op {
        0 => {
            let url: str = text_at(mut vm, args, 2)
            let plist: marrow.js.Val = vm.arg(args, 3)
            let protocols: Vec<str> = []
            if plist.is_obj() {
                let items: Vec<marrow.js.Val> = vm.h.objs[plist.id().to_u64()].elems.clone()
                for it in items { protocols.push(vm.show(it)) }
            }
            vm.page.ws_cmds.push(.Open { id, url, protocols })
        },
        1 => {
            let payload: marrow.js.Val = vm.arg(args, 2)
            if buf_bytes_copy(vm, payload) is .Some(bytes) {
                vm.page.ws_cmds.push(.SendBin { id, data: bytes })
            } else {
                vm.page.ws_cmds.push(.SendText { id, text: text_at(mut vm, args, 2) })
            }
        },
        2 => {
            let code: u16 = num_at(vm, args, 2).to_u16()
            let reason: str = text_at(mut vm, args, 3)
            vm.page.ws_cmds.push(.Close { id, code, reason })
        },
        3 => {
            let url: str = text_at(mut vm, args, 2)
            let with_credentials: bool = vm.truthy(vm.arg(args, 3))
            vm.page.sse_cmds.push(.Open { id, url, with_credentials })
        },
        4 => vm.page.sse_cmds.push(.Close { id }),
        _ => {},
    }
    marrow.js.UNDEF
frame/6:
    let op: u32 = num_at(vm, args, 0).to_u32()
    match op {
        0 => {
            let di: u32 = num_at(vm, args, 1).to_u32()
            let u: str = if di == 0 || (di - 1).to_u64() >= vm.page.sub_urls.len() { vm.page.url.clone() } else { vm.page.sub_urls[(di - 1).to_u64()].clone() }
            vm.h.str(u)
        },
        1 => marrow.js.Val.int(vm.page.frame_id.to_i64()),
        2 => {
            let s: str = vm.page.frame_name.clone()
            vm.h.str(s)
        },
        3 => {
            vm.page.frame_name = text_at(mut vm, args, 1)
            marrow.js.UNDEF
        },
        4 => {
            let o: str = vm.page.origin()
            vm.h.str(o)
        },
        5 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let valid_doc: bool = di == 0 || (di - 1).to_u64() < vm.page.sub_doms.len()
            if valid_doc && dom_view(vm.page, di).is(li, "iframe") && dom_view(vm.page, di).connected(li) {
                let parent_fid: u32 = vm.page.frame_id
                let parent_depth: u32 = vm.page.frame_depth
                if di > 0 {
                    for fl in vm.page.frame_links {
                        if fl.same_origin && fl.sub_doc == di {
                            parent_fid = fl.frame_id
                            parent_depth = fl.depth
                            break
                        }
                    }
                }
                let child_depth: u32 = parent_depth + 1
                if child_depth <= 4 {
                    let packed_owner: u32 = pack_node(di, li)
                    vm.page.frame_cmds.push(.Sync { owner_node: packed_owner })
                    if vm.page.frame_id == 0 {
                        let existing: Option<u64> = vm.page.frame_links.find_index({ fl => fl.owner_node == packed_owner })
                        let fname: str = dom_view(vm.page, di).attr(li, "name") ?? ""
                        let has_sb: bool = dom_view(vm.page, di).has_attr(li, "sandbox")
                        let (_as, allow_so, _af) = parse_sandbox_attr(has_sb, dom_view(vm.page, di).attr(li, "sandbox") ?? "")
                        let has_srcdoc: bool = dom_view(vm.page, di).has_attr(li, "srcdoc")
                        let src_attr: str = (dom_view(vm.page, di).attr(li, "src") ?? "").trim().clone()
                        let parent_orig: str = vm.page.origin()
                        let base_u: str = if di == 0 { vm.page.url.clone() } else {
                            let su: str = vm.page.sub_urls[(di - 1).to_u64()].clone()
                            if su == "about:srcdoc" || su == "about:blank" { vm.page.url.clone() } else { su }
                        }
                        let is_blank: bool = !has_srcdoc && (src_attr.is_empty() || src_attr == "about:blank")
                        let pred_url: str = if has_srcdoc { "about:srcdoc" } else if is_blank { "about:blank" } else if src_attr.starts_with("data:") { src_attr.clone() } else {
                            if (try std.url.resolve(base_u, src_attr)).ok() is .Some(u) { u.text.clone() } else { "about:blank" }
                        }
                        let opaque: bool = !allow_so || pred_url.starts_with("data:")
                        let is_inherited: bool = has_srcdoc || pred_url == "about:blank"
                        let pred_orig: str = if opaque { "null" } else if is_inherited { parent_orig.clone() } else { origin_of(pred_url) }
                        let pred_same: bool = !opaque && (is_inherited || (pred_orig == parent_orig && parent_orig != "null"))
                        match existing {
                            .Some(idx) => { vm.page.frame_links[idx].name = fname },
                            .None => {
                                if vm.page.frame_links.len() < 64 {
                                    let fid: u32 = vm.page.next_frame_id
                                    vm.page.next_frame_id += 1
                                    let sub_doc: u32 = 0
                                    let loaded: bool = false
                                    if pred_same && is_blank && vm.page.sub_doms.len() < 64 {
                                        vm.page.sub_doms.push(parse("<html><head></head><body></body></html>", true))
                                        vm.page.sub_urls.push("about:blank")
                                        sub_doc = vm.page.sub_doms.len().to_u32()
                                        loaded = true
                                    }
                                    vm.page.frame_links.push(FrameLinkInfo {
                                        frame_id: fid, owner_node: packed_owner, parent_frame_id: parent_fid, depth: child_depth,
                                        name: fname, url: pred_url, origin: pred_orig,
                                        same_origin: pred_same, sub_doc, loaded,
                                    })
                                }
                            },
                        }
                    }
                }
            }
            marrow.js.UNDEF
        },
        6 => {
            let from_f: u32 = num_at(vm, args, 1).to_u32()
            let to_f: u32 = num_at(vm, args, 2).to_u32()
            let target_origin: str = text_at(mut vm, args, 3)
            let payload_json: str = text_at(mut vm, args, 4)
            vm.page.frame_cmds.push(.PostMsg { from_frame: from_f, to_frame: to_f, target_origin, payload_json })
            marrow.js.UNDEF
        },
        7 => {
            let fid: u32 = num_at(vm, args, 1).to_u32()
            let url: str = text_at(mut vm, args, 2)
            let method: str = text_at(mut vm, args, 3)
            let body: str = text_at(mut vm, args, 4)
            let content_type: str = text_at(mut vm, args, 5)
            vm.page.frame_cmds.push(.Navigate { frame_id: fid, url, method, body, content_type })
            marrow.js.UNDEF
        },
        8 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let packed: u32 = pack_node(di, li)
            for fl in vm.page.frame_links {
                if fl.owner_node == packed {
                    let fid: u32 = fl.frame_id
                    let same: bool = fl.same_origin
                    let sd: u32 = fl.sub_doc
                    let furl: str = fl.url.clone()
                    let forig: str = fl.origin.clone()
                    let fname: str = fl.name.clone()
                    let ld: bool = fl.loaded
                    return vm.new_array([
                        marrow.js.Val.int(fid.to_i64()),
                        marrow.js.Val.of_bool(same),
                        marrow.js.Val.int(sd.to_i64()),
                        vm.h.str(furl),
                        vm.h.str(forig),
                        vm.h.str(fname),
                        marrow.js.Val.of_bool(ld),
                    ])
                }
            }
            marrow.js.NULL
        },
        9 => {
            let parent_fid: u32 = if vm.arg(args, 1).is_nullish() { vm.page.frame_id } else { num_at(vm, args, 1).to_u32() }
            let out: Vec<marrow.js.Val> = []
            let copy_links: Vec<FrameLinkInfo> = []
            for fl in vm.page.frame_links {
                if fl.parent_frame_id != parent_fid { continue }
                let od: u32 = node_doc(fl.owner_node)
                let ol: u32 = node_local(fl.owner_node)
                let ok_doc: bool = od == 0 || (od - 1).to_u64() < vm.page.sub_doms.len()
                if ok_doc && dom_view(vm.page, od).connected(ol) {
                    copy_links.push(FrameLinkInfo {
                        frame_id: fl.frame_id, owner_node: fl.owner_node,
                        parent_frame_id: fl.parent_frame_id, depth: fl.depth,
                        name: fl.name.clone(), url: fl.url.clone(), origin: fl.origin.clone(),
                        same_origin: fl.same_origin, sub_doc: fl.sub_doc, loaded: fl.loaded,
                    })
                }
            }
            for fl in copy_links {
                out.push(marrow.js.Val.int(fl.frame_id.to_i64()))
                out.push(marrow.js.Val.int(fl.owner_node.to_i64()))
                out.push(marrow.js.Val.of_bool(fl.same_origin))
                out.push(marrow.js.Val.int(fl.sub_doc.to_i64()))
                out.push(vm.h.str(fl.name))
                out.push(vm.h.str(fl.url))
                out.push(vm.h.str(fl.origin))
            }
            vm.new_array(out)
        },
        10 => {
            let parent_fid: u32 = if vm.arg(args, 1).is_nullish() { vm.page.frame_id } else { num_at(vm, args, 1).to_u32() }
            let cnt: i64 = 0
            for fl in vm.page.frame_links {
                if fl.parent_frame_id != parent_fid { continue }
                let od: u32 = node_doc(fl.owner_node)
                let ol: u32 = node_local(fl.owner_node)
                let ok_doc: bool = od == 0 || (od - 1).to_u64() < vm.page.sub_doms.len()
                if ok_doc && dom_view(vm.page, od).connected(ol) { cnt += 1 }
            }
            marrow.js.Val.int(cnt)
        },
        11 => {
            let (dh, host) = node_at_doc(mut vm, args, 1)?
            let (dr, root) = node_at_doc(mut vm, args, 2)?
            if dh != dr { fail vm.type_error("shadow root document mismatch") }
            let closed: bool = vm.truthy(vm.arg(args, 3))
            if dh == 0 { vm.page.dom.attach_shadow(host, root, closed) } else { vm.page.sub_doms[(dh - 1).to_u64()].attach_shadow(host, root, closed) }
            marrow.js.UNDEF
        },
        12 => {
            let ch_name: str = text_at(mut vm, args, 1)
            let payload: str = text_at(mut vm, args, 2)
            let orig: str = if vm.page.worker_id != 0 && !vm.page.worker_net.is_empty() {
                vm.page.worker_net[0].base_origin.clone()
            } else {
                vm.page.origin()
            }
            if !vm.page.opaque_origin && !orig.is_empty() && orig != "null" && !ch_name.is_empty() {
                vm.page.bc_outbox.push(BroadcastMsg {
                    seq: 0,
                    profile_id: 0,
                    origin: orig,
                    channel: ch_name,
                    payload_json: payload,
                    sender_tab: 0,
                    sender_vm: 0,
                })
            }
            marrow.js.UNDEF
        },
        13 => marrow.js.Val.int(vm.page.parent_frame_id.to_i64()),
        _ => marrow.js.UNDEF,
    }
canvasSignal/3:
    let (di, id) = node_at_doc(mut vm, args, 0)?
    let kind: i64 = num_at(vm, args, 1).to_i64()
    let arg: str = marrow.vault.ascii_lower(text_at(mut vm, args, 2)).trim().clone()
    let mounted: bool = if di == 0 { vm.page.dom.within(id, 0) } else { false }
    if kind == 1 {
        if arg == "webgl" || arg == "webgl2" || arg == "experimental-webgl" || arg == "webgpu" {
            vm.page.canvas_flags = vm.page.canvas_flags | CANVAS_WEBGL
            if mounted { vm.page.canvas_flags = vm.page.canvas_flags | CANVAS_WEBGL_MOUNTED }
        } else if !arg.is_empty() {
            vm.page.canvas_flags = vm.page.canvas_flags | CANVAS_CTX_2D
            if mounted { vm.page.canvas_flags = vm.page.canvas_flags | CANVAS_CTX_MOUNTED }
        }
    } else if kind == 2 {
        vm.page.canvas_flags = vm.page.canvas_flags | CANVAS_EVENT
    }
    marrow.js.UNDEF
worker/7:
    let op: u32 = num_at(vm, args, 0).to_u32()
    match op {
        0 => {
            if vm.page.worker_id != 0 { return marrow.js.Val.of_bool(false) }
            let wid: u32 = num_at(vm, args, 1).to_u32()
            let url: str = text_at(mut vm, args, 2)
            let is_module: bool = vm.truthy(vm.arg(args, 3))
            let name: str = text_at(mut vm, args, 4)
            let raw_inline: marrow.js.Val = vm.arg(args, 5)
            let has_inline: bool = !raw_inline.is_nullish()
            let inline_src: str = if has_inline { text_at(mut vm, args, 5) } else { "" }
            let blobs: Vec<(str, str)> = []
            let raw_blobs: marrow.js.Val = vm.arg(args, 6)
            if raw_blobs.is_obj() {
                let flat: Vec<marrow.js.Val> = vm.h.objs[raw_blobs.id().to_u64()].elems.clone()
                for bi in 0..flat.len() / 2 {
                    let bu: str = vm.show(flat[bi * 2])
                    let bt: str = vm.show(flat[bi * 2 + 1])
                    if !bu.is_empty() { blobs.push((bu, bt)) }
                }
            }
            vm.page.worker_cmds.push(.Spawn { id: wid, url, is_module, name, inline_src, has_inline, blobs })
            marrow.js.Val.of_bool(true)
        },
        1 => {
            let wid: u32 = num_at(vm, args, 1).to_u32()
            let payload_json: str = text_at(mut vm, args, 2)
            vm.page.worker_cmds.push(.ToWorker { id: wid, payload_json })
            marrow.js.UNDEF
        },
        2 => {
            let wid: u32 = num_at(vm, args, 1).to_u32()
            vm.page.worker_cmds.push(.Terminate { id: wid })
            marrow.js.UNDEF
        },
        3 => {
            if vm.page.worker_id != 0 {
                let payload_json: str = text_at(mut vm, args, 1)
                vm.page.worker_cmds.push(.ToParent { id: vm.page.worker_id, payload_json })
            }
            marrow.js.UNDEF
        },
        4 => {
            if vm.page.worker_id != 0 {
                vm.page.worker_cmds.push(.CloseSelf { id: vm.page.worker_id })
            }
            marrow.js.UNDEF
        },
        5 => {
            let raw_url: str = text_at(mut vm, args, 1)
            let src: str = worker_import_script(mut vm, raw_url)?
            vm.h.str(src)
        },
        6 => {
            if vm.page.worker_id != 0 {
                let msg: str = text_at(mut vm, args, 1)
                vm.page.worker_cmds.push(.Error { id: vm.page.worker_id, message: msg })
            }
            marrow.js.UNDEF
        },
        _ => marrow.js.UNDEF,
    }
topLayer/3:
    let op: u32 = num_at(vm, args, 0).to_u32()
    match op {
        0 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let on: bool = vm.truthy(vm.arg(args, 2))
            if di == 0 { vm.page.dom.set_top_layer(li, on) } else { vm.page.sub_doms[(di - 1).to_u64()].set_top_layer(li, on) }
            marrow.js.UNDEF
        },
        1 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            marrow.js.Val.of_bool(dom_view(vm.page, di).is_modal_dialog(li))
        },
        2 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let on: bool = vm.truthy(vm.arg(args, 2))
            if di == 0 { vm.page.dom.set_popover_open(li, on) } else { vm.page.sub_doms[(di - 1).to_u64()].set_popover_open(li, on) }
            marrow.js.UNDEF
        },
        3 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            marrow.js.Val.of_bool(dom_view(vm.page, di).is_popover_open(li))
        },
        4 => {
            let (di, _li) = node_at_doc(mut vm, args, 1)?
            let list: Vec<u32> = dom_view(vm.page, di).open_popover_ids()
            let out: Vec<marrow.js.Val> = []
            for pid in list {
                if dom_view(vm.page, di).connected(pid) {
                    out.push(marrow.js.Val.int(pack_node(di, pid).to_i64()))
                }
            }
            vm.new_array(out)
        },
        5 => {
            let (di, _li) = node_at_doc(mut vm, args, 1)?
            let mid: u32 = dom_view(vm.page, di).top_modal_dialog()
            packed_val(di, mid)
        },
        _ => marrow.js.UNDEF,
    }
intlOp/5:
    fail vm.abort("handled by host layer")
plat/9=10300:
    // Single multiplexed Phase-8 platform builtin to keep BootSnap tiny:
    //   0..99:   Custom Elements v1 & ElementInternals (`ce_native`)
    //   100..199: CSSOM & `PLATFORM_JS` source (`cssom_native`, op - 100)
    //   200..299: URLPattern (`url_pattern_native`, op - 200)
    //   300..301: CompressionStream / DecompressionStream (`op - 300`: 0=compress, 1=decompress)
    //   400..402: Performance timing (`op - 400`: 0=nav, 1=resources, 2=clear)
    //   410:      ResizeObserver exact border/content box sizes (`layout_box_sizes_native`)
    //   411:      Hit-testing all elements at point (`layout_elements_from_point_native`)
    //   420:      Headless Canvas 2D text metrics (`canvas_measure_text_native`)
    //   421:      Bounded Canvas 2D draw command recording (`canvas_record_native`)
    //   430:      WebCrypto SHA-256 digest via BoringSSL (`marrow.vault.Sys.sha256`)
    let raw_op: u32 = num_at(vm, args, 0).to_u32()
    if raw_op < 100 {
        ce_native(mut vm, args)?
    } else if raw_op < 200 {
        cssom_native(mut vm, raw_op - 100, args)?
    } else if raw_op < 300 {
        url_pattern_native(mut vm, raw_op - 200, args)?
    } else if raw_op < 400 {
        let op: u32 = raw_op - 300
        let fmt: u32 = num_at(vm, args, 1).to_u32()
        let src: marrow.js.Val = vm.arg(args, 2)
        let proto: u32 = proto_at(vm, args, 3)
        let input: Vec<u8> = []
        if buf_bytes_copy(vm, src) is .Some(b) {
            input = b
        } else if src.is_obj() {
            let items: Vec<marrow.js.Val> = vm.h.objs[src.id().to_u64()].elems.clone()
            for it in items {
                if buf_bytes_copy(vm, it) is .Some(chunk) {
                    vm.need(input.len() + chunk.len())?
                    input.append_copy(chunk)
                } else {
                    fail vm.type_error("The provided chunk is not a BufferSource")
                }
            }
        } else {
            fail vm.type_error("The provided value is not a BufferSource")
        }
        let max_out: u64 = 33_554_432
        let out: Vec<u8> = if op == 0 {
            match fmt {
                0 => std.compress.gzip.compress(input),
                1 => std.compress.deflate.deflate_zlib(input),
                2 => std.compress.deflate.deflate(input),
                _ => fail vm.type_error("Unsupported compression format"),
            }
        } else if op == 1 {
            let opts: std.compress.deflate.Options = std.compress.deflate.Options { max_out }
            match fmt {
                0 => std.compress.gzip.decompress(input, max_out) catch { _ => fail vm.type_error("Corrupt gzip stream or size limit exceeded") },
                1 => std.compress.deflate.inflate_zlib(input, opts) catch { _ => fail vm.type_error("Corrupt deflate stream or size limit exceeded") },
                2 => std.compress.deflate.inflate(input, opts) catch { _ => fail vm.type_error("Corrupt deflate-raw stream or size limit exceeded") },
                _ => fail vm.type_error("Unsupported decompression format"),
            }
        } else {
            fail vm.type_error("Invalid compression operation")
        }
        make_ab(mut vm, move out, proto)?
    } else if raw_op == 410 {
        layout_box_sizes_native(mut vm, args)?
    } else if raw_op == 411 {
        layout_elements_from_point_native(mut vm, args)?
    } else if raw_op == 420 {
        canvas_measure_text_native(mut vm, args)?
    } else if raw_op == 421 {
        canvas_record_native(mut vm, args)?
    } else if raw_op == 430 {
        let alg: u32 = num_at(vm, args, 1).to_u32()
        let src: marrow.js.Val = vm.arg(args, 2)
        let proto: u32 = proto_at(vm, args, 3)
        let .Some(input) = buf_bytes_copy(vm, src) else { fail vm.type_error("The provided value is not a BufferSource") }
        let out: Vec<u8> = match alg {
            1 => {
                let o: Vec<u8> = Vec.filled(20, 0)
                marrow.vault.Sys.sha1(input, mut o)
                o
            },
            2 => {
                let o: Vec<u8> = Vec.filled(32, 0)
                marrow.vault.Sys.sha256(input, mut o)
                o
            },
            3 => {
                let o: Vec<u8> = Vec.filled(48, 0)
                marrow.vault.Sys.sha384(input, mut o)
                o
            },
            4 => {
                let o: Vec<u8> = Vec.filled(64, 0)
                marrow.vault.Sys.sha512(input, mut o)
                o
            },
            _ => fail vm.type_error("Unsupported digest algorithm"),
        }
        make_ab(mut vm, move out, proto)?
    } else {
        match raw_op - 400 {
            0 => {
                let u: str = vm.page.url.clone()
                let inter: f64 = vm.page.perf_nav_interactive.to_f64()
                let load_e: f64 = vm.page.perf_nav_load_end.to_f64()
                let xfer: f64 = vm.page.perf_nav_transfer.to_f64()
                vm.new_array([vm.h.str(u), marrow.js.Val.num(inter), marrow.js.Val.num(load_e), marrow.js.Val.num(xfer)])
            },
            1 => {
                let copy: Vec<(str, str, f64, f64, u64, u32)> = []
                for r in vm.page.perf_resources {
                    copy.push((r.name.clone(), r.initiator_type.clone(), r.start_ms, r.duration_ms, r.transfer_size, r.status))
                }
                let out: Vec<marrow.js.Val> = []
                for item in copy {
                    out.push(vm.h.str(item.0))
                    out.push(vm.h.str(item.1))
                    out.push(marrow.js.Val.num(item.2))
                    out.push(marrow.js.Val.num(item.3))
                    out.push(marrow.js.Val.num(item.4.to_f64()))
                    out.push(marrow.js.Val.int(item.5.to_i64()))
                }
                vm.new_array(out)
            },
            2 => {
                vm.page.perf_resources.clear()
                marrow.js.UNDEF
            },
            _ => marrow.js.UNDEF,
        }
    }

== Tail
// ---- Phase 8 Track 2: Pure-Blood Hydration, Namespace & Traversal Bridge (10200, single multiplexed builtin) ----

const N_HYD_OP: u32 = 10200
const FNS_HYDRATION: [(str, u32, u32); 1] = [("hyd", 5, N_HYD_OP)]

@inline(never)
priv fn hydration_native(mut vm: marrow.js.Vm, _id: u32, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
    let op: u32 = num_at(vm, args, 0).to_u32()
    match op {
        0 => marrow.js.Val.of_bool(is_valid_element_local_name(text_at(mut vm, args, 1))),
        1 => marrow.js.Val.of_bool(is_valid_attr_local_name(text_at(mut vm, args, 1))),
        2 => {
            let ns_uri: str = text_at(mut vm, args, 1)
            let qname: str = text_at(mut vm, args, 2)
            let err: u8 = validate_qname_ns(ns_uri, qname, false)
            if err == 1 { return marrow.js.Val.int(-1) }
            if err == 2 { return marrow.js.Val.int(-2) }
            let di: u32 = if vm.arg(args, 3).is_num() { num_at(vm, args, 3).to_u32() } else { 0 }
            if di > 0 && (di - 1).to_u64() >= vm.page.sub_doms.len() { di = 0 }
            let pbit: u8 = if qname.contains(":") { NS_PREFIX_BIT } else { 0 }
            let out: u32 = if di == 0 {
                let code: u8 = vm.page.dom.ns_code(ns_uri, false) | pbit
                dom_create_op(mut vm.page.dom, ELEMENT, qname, "", code)
            } else {
                let code: u8 = vm.page.sub_doms[(di - 1).to_u64()].ns_code(ns_uri, false) | pbit
                dom_create_op(mut vm.page.sub_doms[(di - 1).to_u64()], ELEMENT, qname, "", code)
            }
            grew(mut vm, 0)?
            packed_val(di, out)
        },
        3 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let d: view Dom = dom_view(vm.page, di)
            match d.ns_uri(d.at(li).ns, false) { .Some(u) => vm.h.str(u), .None => marrow.js.NULL }
        },
        4 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let ns_uri: str = text_at(mut vm, args, 2)
            let local: str = text_at(mut vm, args, 3)
            match dom_view(vm.page, di).attr_ns(li, ns_uri, local) { .Some(v) => vm.h.str(v), .None => marrow.js.NULL }
        },
        5 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let ns_uri: str = text_at(mut vm, args, 2)
            let local: str = text_at(mut vm, args, 3)
            marrow.js.Val.of_bool(dom_view(vm.page, di).has_attr_ns(li, ns_uri, local))
        },
        6 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let ns_uri: str = text_at(mut vm, args, 2)
            let qname: str = text_at(mut vm, args, 3)
            let val: str = text_at(mut vm, args, 4)
            let err: u8 = validate_qname_ns(ns_uri, qname, true)
            if err == 1 { return marrow.js.Val.int(-1) }
            if err == 2 { return marrow.js.Val.int(-2) }
            if di == 0 { vm.page.dom.set_attr_ns(li, ns_uri, qname, val) } else { vm.page.sub_doms[(di - 1).to_u64()].set_attr_ns(li, ns_uri, qname, val) }
            grew(mut vm, 0)?
            marrow.js.Val.int(0)
        },
        7 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let ns_uri: str = text_at(mut vm, args, 2)
            let local: str = text_at(mut vm, args, 3)
            let old: Option<str> = if di == 0 { vm.page.dom.remove_attr_ns(li, ns_uri, local) } else { vm.page.sub_doms[(di - 1).to_u64()].remove_attr_ns(li, ns_uri, local) }
            match old { .Some(v) => vm.h.str(v), .None => marrow.js.NULL }
        },
        8 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            if di == 0 { vm.page.dom.normalize(li) } else { vm.page.sub_doms[(di - 1).to_u64()].normalize(li) }
            marrow.js.UNDEF
        },
        9 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let t: str = dom_view(vm.page, di).whole_text(li)
            vm.h.str(t)
        },
        10 => {
            let (d1, l1) = node_at_doc(mut vm, args, 1)?
            let (d2, l2) = node_at_doc(mut vm, args, 2)?
            marrow.js.Val.of_bool(Dom.is_equal_node(dom_view(vm.page, d1), l1, dom_view(vm.page, d2), l2))
        },
        11 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let (dr, lr) = node_at_doc(mut vm, args, 2)?
            if di != dr { return node_val(NIL) }
            packed_val(di, dom_view(vm.page, di).skip(li, lr))
        },
        12 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let (dr, lr) = node_at_doc(mut vm, args, 2)?
            if di != dr { return node_val(NIL) }
            packed_val(di, dom_view(vm.page, di).preceding(li, lr))
        },
        13 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let (dr, lr) = node_at_doc(mut vm, args, 2)?
            if di != dr { return node_val(NIL) }
            let what: u32 = num_at(vm, args, 3).to_u32()
            packed_val(di, dom_view(vm.page, di).walk_next(li, lr, what))
        },
        14 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let (dr, lr) = node_at_doc(mut vm, args, 2)?
            if di != dr { return node_val(NIL) }
            let what: u32 = num_at(vm, args, 3).to_u32()
            packed_val(di, dom_view(vm.page, di).walk_prev(li, lr, what))
        },
        15 => {
            let (di, root) = node_at_doc(mut vm, args, 1)?
            let qname: str = text_at(mut vm, args, 2)
            let hits: Vec<u32> = dom_view(vm.page, di).by_tag(root, qname)
            vm.new_array(hits.map { i => packed_val(di, i) })
        },
        16 => {
            let (di, root) = node_at_doc(mut vm, args, 1)?
            let ns_uri: str = text_at(mut vm, args, 2)
            let local: str = text_at(mut vm, args, 3)
            let star_ns: bool = vm.truthy(vm.arg(args, 4))
            let hits: Vec<u32> = dom_view(vm.page, di).by_tag_ns(root, ns_uri, local, star_ns)
            vm.new_array(hits.map { i => packed_val(di, i) })
        },
        17 => {
            let (ddi, _dli) = node_at_doc(mut vm, args, 1)?
            let (sdi, sli) = node_at_doc(mut vm, args, 2)?
            let deep: bool = vm.truthy(vm.arg(args, 3))
            let out: u32 = if ddi == sdi {
                if ddi == 0 {
                    let c: u32 = vm.page.dom.clone_node(sli, deep)
                    if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.dom, sli, 0, vm.page.dom, c, 0, mut vm.page.ran) }
                    c
                } else {
                    let c: u32 = vm.page.sub_doms[(ddi - 1).to_u64()].clone_node(sli, deep)
                    if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.sub_doms[(ddi - 1).to_u64()], sli, ddi, vm.page.sub_doms[(ddi - 1).to_u64()], c, ddi, mut vm.page.ran) }
                    c
                }
            } else if ddi == 0 {
                let c: u32 = vm.page.dom.import_from(vm.page.sub_doms[(sdi - 1).to_u64()], sli, deep)
                if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.sub_doms[(sdi - 1).to_u64()], sli, sdi, vm.page.dom, c, 0, mut vm.page.ran) }
                c
            } else if sdi == 0 {
                let c: u32 = vm.page.sub_doms[(ddi - 1).to_u64()].import_from(vm.page.dom, sli, deep)
                if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.dom, sli, 0, vm.page.sub_doms[(ddi - 1).to_u64()], c, ddi, mut vm.page.ran) }
                c
            } else {
                let tmp: Dom = std.mem.replace(mut vm.page.sub_doms[(ddi - 1).to_u64()], Dom.empty())
                let c: u32 = tmp.import_from(vm.page.sub_doms[(sdi - 1).to_u64()], sli, deep)
                if !vm.page.ran.is_empty() { sync_cloned_scripts_ran(vm.page.sub_doms[(sdi - 1).to_u64()], sli, sdi, tmp, c, ddi, mut vm.page.ran) }
                vm.page.sub_doms[(ddi - 1).to_u64()] = tmp
                c
            }
            grew(mut vm, 0)?
            packed_val(ddi, out)
        },
        18 => {
            let (di, li) = node_at_doc(mut vm, args, 1)?
            let name: str = text_at(mut vm, args, 2)
            let d: view Dom = dom_view(vm.page, di)
            for a in d.at(li).attrs {
                if a.name == name {
                    let ans: u8 = d.attr_ns_code(li, a.name)
                    let uri: marrow.js.Val = match d.ns_uri(ans, true) { .Some(u) => vm.h.str(u), .None => marrow.js.NULL }
                    let pfx: marrow.js.Val = match attr_prefix(a.name, ans) { .Some(p) => vm.h.str(p), .None => marrow.js.NULL }
                    let loc: marrow.js.Val = vm.h.str(attr_local_name(a.name, ans))
                    return vm.new_array([uri, pfx, loc])
                }
            }
            marrow.js.NULL
        },
        _ => fail vm.abort("unknown hydration builtin"),
    }
}

// ---- Track 1A: Actionability, Dialogs, Popups, Downloads, Scroll & Validation Bridge (10400) ----

const N_ACT_OP: u32 = 10400
const FNS_ACTION: [(str, u32, u32); 1] = [("actOp", 5, N_ACT_OP)]

@inline(never)
priv fn action_native(mut vm: marrow.js.Vm, _id: u32, args: marrow.js.Args) -> marrow.js.Val fails { marrow.js.Throw } {
    let op: u32 = num_at(vm, args, 0).to_u32()
    match op {
        // 0: native JS dialog (sub: 0=alert, 1=confirm, 2=prompt; arg2=message, arg3=default)
        0 => {
            let sub: u32 = num_at(vm, args, 1).to_u32()
            let raw_msg: str = text_at(mut vm, args, 2)
            let (safe_msg, _) = redact_sensitive_text(raw_msg)
            vm.page.dialog_seq += 1
            let seq: u64 = vm.page.dialog_seq
            if sub == 0 {
                vm.page.dialogs.push(DialogRecord { seq, kind: "alert", message: safe_msg, accepted: true, response: .None })
                while vm.page.dialogs.len() > MAX_DIALOG_RECORDS { let _ = try vm.page.dialogs.remove(0) }
                return marrow.js.UNDEF
            }
            let accept: bool = vm.page.dialog_policy == DIALOG_POLICY_ACCEPT
            if sub == 1 {
                vm.page.dialogs.push(DialogRecord { seq, kind: "confirm", message: safe_msg, accepted: accept, response: .None })
                while vm.page.dialogs.len() > MAX_DIALOG_RECORDS { let _ = try vm.page.dialogs.remove(0) }
                return marrow.js.Val.of_bool(accept)
            }
            // prompt
            if accept {
                let raw_resp: str = vm.page.dialog_prompt_text.clone()
                let (safe_resp, _) = redact_sensitive_text(raw_resp)
                vm.page.dialogs.push(DialogRecord { seq, kind: "prompt", message: safe_msg, accepted: true, response: .Some(safe_resp) })
                while vm.page.dialogs.len() > MAX_DIALOG_RECORDS { let _ = try vm.page.dialogs.remove(0) }
                return vm.h.str(raw_resp)
            }
            vm.page.dialogs.push(DialogRecord { seq, kind: "prompt", message: safe_msg, accepted: false, response: .None })
            while vm.page.dialogs.len() > MAX_DIALOG_RECORDS { let _ = try vm.page.dialogs.remove(0) }
            marrow.js.NULL
        },
        // 1: scroll get (sub: 0=scrollX, 1=scrollY)
        1 => {
            let sub: u32 = num_at(vm, args, 1).to_u32()
            marrow.js.Val.num(if sub == 0 { vm.page.scroll_x } else { vm.page.scroll_y })
        },
        // 2: queue popup request (arg1=url, arg2=target)
        2 => {
            let url: str = text_at(mut vm, args, 1).trim().clone()
            let target: str = text_at(mut vm, args, 2)
            if url.is_empty() { url = "about:blank" }
            if vm.page.popup_reqs.len() < MAX_POPUP_REQS {
                vm.page.popup_reqs.push(PopupRequest {
                    url,
                    target,
                    referrer: vm.page.url.clone(),
                })
                return marrow.js.TRUE
            }
            marrow.js.FALSE
        },
        // 3: queue <a download> request (arg1=url, arg2=filename)
        3 => {
            let url: str = text_at(mut vm, args, 1).trim().clone()
            let fname: str = text_at(mut vm, args, 2)
            if !url.is_empty() && vm.page.download_reqs.len() < MAX_DOWNLOAD_REQS {
                vm.page.download_reqs.push(DownloadRequest {
                    url,
                    filename: fname,
                    referrer: vm.page.url.clone(),
                })
                return marrow.js.TRUE
            }
            marrow.js.FALSE
        },
        // 4: record HTML5 validation errors from blocked requestSubmit (arg1=flat [nodeId, msg, ...])
        4 => {
            vm.page.last_validation_errors.clear()
            vm.page.validation_seq += 1
            let arr_v: marrow.js.Val = vm.arg(args, 1)
            let flat: Vec<marrow.js.Val> = if arr_v.is_obj() { vm.h.objs[arr_v.id().to_u64()].elems.clone() } else { [] }
            let i: u64 = 0
            while i + 1 < flat.len() && vm.page.last_validation_errors.len() < MAX_VALIDATION_ERRORS {
                let id_v: marrow.js.Val = flat[i]
                let nid_f: f64 = if id_v.is_num() { id_v.f() } else { -1.0 }
                let raw_m: str = vm.show(flat[i + 1])
                let (safe_m, _) = redact_sensitive_text(raw_m)
                if nid_f >= 0.0 {
                    vm.page.last_validation_errors.push(ValidationErrorRecord {
                        node_id: nid_f.to_u32(),
                        message: safe_m,
                    })
                }
                i += 2
            }
            marrow.js.UNDEF
        },
        // 5: scroll set (sub: 0=scrollTo(x,y), 1=scrollBy(dx,dy), 2=scrollIntoView(nodeId))
        5 => {
            let sub: u32 = num_at(vm, args, 1).to_u32()
            if sub == 2 {
                let (di, li) = node_at_doc(mut vm, args, 2)?
                if di != 0 { return marrow.js.FALSE }
                return marrow.js.Val.of_bool(vm.page.scroll_into_view_node(li))
            }
            let a: f64 = num_at(vm, args, 2)
            let b: f64 = num_at(vm, args, 3)
            let changed: bool = if sub == 0 {
                vm.page.set_scroll(a, b)
            } else {
                vm.page.set_scroll(vm.page.scroll_x + a, vm.page.scroll_y + b)
            }
            marrow.js.Val.of_bool(changed)
        },
        _ => fail vm.abort("unknown action builtin"),
    }
}
