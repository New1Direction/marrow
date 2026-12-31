#!/bin/sh
# Option B Crash-Safety Gate:
# - Dynamic worker scaling (1 idle -> up to 8 default) & --isolate-tabs (1 proc/tab)
# - Real SIGKILL crash survival (>= 43/49 default, 49/49 --isolate-tabs)
# - Zero replay of in-flight clicks/submits/purchases (-32025), automatic vault restore (URL, cookies, storage)
# - Clear agent notification in both JSON-RPC and MCP compact replies
# - Cross-worker security: atomic single-use approval_token (concurrent race + mid-crash death),
#   Swarm Firewall, leases, profile locks, and shared global origin rate limits.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/crash_safety.js "$d" || {
  echo "--- default marrowd.log ---"
  tail -40 "$d/marrowd_default.log" 2>/dev/null || true
  echo "--- isolate marrowd.log ---"
  tail -40 "$d/marrowd_iso.log" 2>/dev/null || true
  exit 1
}
