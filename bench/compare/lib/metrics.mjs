import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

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

export function sampleMemory(rootPids) {
  const pids = collectTreePids(rootPids);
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
