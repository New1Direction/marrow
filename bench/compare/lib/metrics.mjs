import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const IS_DARWIN = process.platform === 'darwin';

const DARWIN_RUSAGE_PY = `
import ctypes, json, sys

class RusageInfoV4(ctypes.Structure):
    _fields_ = [
        ("ri_uuid", ctypes.c_uint8 * 16),
        ("ri_user_time", ctypes.c_uint64),
        ("ri_system_time", ctypes.c_uint64),
        ("ri_pkg_idle_wkups", ctypes.c_uint64),
        ("ri_interrupt_wkups", ctypes.c_uint64),
        ("ri_pageins", ctypes.c_uint64),
        ("ri_wired_size", ctypes.c_uint64),
        ("ri_resident_size", ctypes.c_uint64),
        ("ri_phys_footprint", ctypes.c_uint64),
        ("ri_proc_start_abstime", ctypes.c_uint64),
        ("ri_proc_exit_abstime", ctypes.c_uint64),
        ("ri_child_user_time", ctypes.c_uint64),
        ("ri_child_system_time", ctypes.c_uint64),
        ("ri_child_pkg_idle_wkups", ctypes.c_uint64),
        ("ri_child_interrupt_wkups", ctypes.c_uint64),
        ("ri_child_pageins", ctypes.c_uint64),
        ("ri_child_elapsed_abstime", ctypes.c_uint64),
        ("ri_diskio_bytesread", ctypes.c_uint64),
        ("ri_diskio_byteswritten", ctypes.c_uint64),
        ("ri_cpu_time_qos_default", ctypes.c_uint64),
        ("ri_cpu_time_qos_maintenance", ctypes.c_uint64),
        ("ri_cpu_time_qos_background", ctypes.c_uint64),
        ("ri_cpu_time_qos_utility", ctypes.c_uint64),
        ("ri_cpu_time_qos_legacy", ctypes.c_uint64),
        ("ri_cpu_time_qos_user_initiated", ctypes.c_uint64),
        ("ri_cpu_time_qos_user_interactive", ctypes.c_uint64),
        ("ri_billed_system_time", ctypes.c_uint64),
        ("ri_serviced_system_time", ctypes.c_uint64),
        ("ri_logical_writes", ctypes.c_uint64),
        ("ri_lifetime_max_phys_footprint", ctypes.c_uint64),
        ("ri_instructions", ctypes.c_uint64),
        ("ri_cycles", ctypes.c_uint64),
        ("ri_billed_energy", ctypes.c_uint64),
        ("ri_serviced_energy", ctypes.c_uint64),
        ("ri_interval_max_phys_footprint", ctypes.c_uint64),
        ("ri_runnable_time", ctypes.c_uint64),
    ]

class MachTimebase(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]

lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
tb = MachTimebase()
lib.mach_timebase_info(ctypes.byref(tb))
scale_ms = (tb.numer / tb.denom) / 1e6

phys = 0
res = 0
user_ms = 0.0
sys_ms = 0.0
counted = 0
for raw in sys.argv[1:]:
    pid = int(raw)
    info = RusageInfoV4()
    if lib.proc_pid_rusage(pid, 4, ctypes.byref(info)) == 0:
        phys += info.ri_phys_footprint
        res += info.ri_resident_size
        user_ms += (info.ri_user_time + info.ri_child_user_time) * scale_ms
        sys_ms += (info.ri_system_time + info.ri_child_system_time) * scale_ms
        counted += 1

print(json.dumps({
    "phys_bytes": phys,
    "res_bytes": res,
    "user_ms": user_ms,
    "sys_ms": sys_ms,
    "counted": counted,
}))
`;

let cachedClkTck = null;
export function getClkTck() {
  if (cachedClkTck !== null) return cachedClkTck;
  try {
    const out = execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim();
    const n = Number(out);
    cachedClkTck = Number.isFinite(n) && n > 0 ? n : 100;
  } catch {
    cachedClkTck = 100;
  }
  return cachedClkTck;
}

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function collectTreePids(rootPids) {
  const ids = new Set(rootPids.filter(p => Number.isInteger(p) && p > 0));
  if (IS_DARWIN) {
    const parent = new Map();
    try {
      const out = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000 });
      for (const line of out.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(\d+)$/);
        if (m) parent.set(Number(m[1]), Number(m[2]));
      }
    } catch {
      return ids;
    }
    for (let prev = 0; prev !== ids.size; ) {
      prev = ids.size;
      for (const [pid, ppid] of parent) {
        if (ids.has(ppid)) ids.add(pid);
      }
    }
    const alive = new Set();
    for (const pid of ids) {
      if (parent.has(pid)) alive.add(pid);
    }
    return alive;
  }
  const parent = new Map();
  let entries;
  try {
    entries = readdirSync('/proc');
  } catch {
    return ids;
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const st = readFileSync(`/proc/${name}/status`, 'utf8');
      const m = st.match(/^PPid:\s+(\d+)/m);
      if (m) parent.set(Number(name), Number(m[1]));
    } catch {}
  }
  for (let prev = 0; prev !== ids.size; ) {
    prev = ids.size;
    for (const [pid, ppid] of parent) {
      if (ids.has(ppid)) ids.add(pid);
    }
  }
  // Keep only currently alive PIDs
  const alive = new Set();
  for (const pid of ids) {
    if (parent.has(pid)) alive.add(pid);
  }
  return alive;
}

function sampleDarwinRusage(pids) {
  const list = [...pids].map(String);
  if (!list.length) {
    return { phys_bytes: 0, res_bytes: 0, user_ms: 0, sys_ms: 0, counted: 0 };
  }
  try {
    const out = execFileSync('python3', ['-c', DARWIN_RUSAGE_PY, ...list], {
      encoding: 'utf8',
      timeout: 5000
    });
    return JSON.parse(out.trim());
  } catch {
    return { phys_bytes: 0, res_bytes: 0, user_ms: 0, sys_ms: 0, counted: 0 };
  }
}

function sampleDarwinPsRssMib(pids) {
  const list = [...pids];
  if (!list.length) return 0;
  try {
    const out = execFileSync('ps', ['-o', 'rss=', '-p', list.join(',')], {
      encoding: 'utf8',
      timeout: 5000
    });
    let kib = 0;
    for (const line of out.split('\n')) {
      const v = Number(line.trim());
      if (Number.isFinite(v) && v > 0) kib += v;
    }
    return round2(kib / 1024);
  } catch {
    return 0;
  }
}

export function sampleMemory(rootPids) {
  const pids = collectTreePids(rootPids);
  if (IS_DARWIN) {
    const r = sampleDarwinRusage(pids);
    const physMib = round2(r.phys_bytes / (1024 * 1024));
    const rssMib = r.counted > 0 ? round2(r.res_bytes / (1024 * 1024)) : sampleDarwinPsRssMib(pids);
    const psRssMib = sampleDarwinPsRssMib(pids);
    return {
      pss_mib: physMib,
      phys_footprint_mib: physMib,
      rss_mib: rssMib,
      ps_rss_mib: psRssMib,
      processes: r.counted || pids.size,
      metric: 'phys_footprint'
    };
  }
  let pssKib = 0;
  let rssKib = 0;
  let counted = 0;
  for (const pid of pids) {
    try {
      const s = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const p = s.match(/^Pss:\s+(\d+)/m);
      const r = s.match(/^Rss:\s+(\d+)/m);
      if (p) pssKib += Number(p[1]);
      if (r) rssKib += Number(r[1]);
      counted++;
    } catch {}
  }
  return {
    pss_mib: round2(pssKib / 1024),
    rss_mib: round2(rssKib / 1024),
    processes: counted
  };
}

export function sampleCpu(rootPids) {
  const pids = collectTreePids(rootPids);
  if (IS_DARWIN) {
    const r = sampleDarwinRusage(pids);
    return {
      user_ms: r.user_ms,
      sys_ms: r.sys_ms,
      total_ms: r.user_ms + r.sys_ms
    };
  }
  const hz = getClkTck();
  let userTicks = 0;
  let sysTicks = 0;
  for (const pid of pids) {
    try {
      const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = raw.lastIndexOf(')');
      if (closeParen < 0) continue;
      const fields = raw.slice(closeParen + 2).trim().split(/\s+/);
      // Field 3 is fields[0]; fields 14..17 are utime, stime, cutime, cstime -> indices 11..14
      const utime = Number(fields[11] || 0);
      const stime = Number(fields[12] || 0);
      const cutime = Number(fields[13] || 0);
      const cstime = Number(fields[14] || 0);
      userTicks += utime + cutime;
      sysTicks += stime + cstime;
    } catch {}
  }
  const msPerTick = 1000 / hz;
  return {
    user_ms: userTicks * msPerTick,
    sys_ms: sysTicks * msPerTick,
    total_ms: (userTicks + sysTicks) * msPerTick
  };
}

export function diffCpu(before, after) {
  const user = Math.max(0, after.user_ms - before.user_ms);
  const sys = Math.max(0, after.sys_ms - before.sys_ms);
  return {
    user_ms: round2(user),
    sys_ms: round2(sys),
    total_ms: round2(user + sys)
  };
}

export function pct(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

export function median(values) {
  return pct(values, 0.5);
}

export function summarize(values) {
  const clean = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  const mean = clean.reduce((a, b) => a + b, 0) / clean.length;
  return {
    count: clean.length,
    median: round2(pct(sorted, 0.5)),
    min: round2(sorted[0]),
    max: round2(sorted[sorted.length - 1]),
    mean: round2(mean),
    p50: round2(pct(sorted, 0.5)),
    p95: round2(pct(sorted, 0.95)),
    p99: round2(pct(sorted, 0.99))
  };
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

export function round3(n) {
  return Math.round(n * 1000) / 1000;
}
