#!/bin/sh
# Runs test262 shards in parallel and sums them. usage: tools/t262.sh TEST262_ROOT DIR...
root=$1; shift
out=build/t262; mkdir -p "$out"; rm -f "$out"/*
for d in "$@"; do
  # Split large groups one level down so no shard dominates.
  case $d in language/*|built-ins) for s in "$root/test/$d"/*/; do [ -d "$s" ] && echo "$d/$(basename "$s")"; done; echo "$d/." ;; *) echo "$d" ;; esac
done | xargs -P "$(nproc)" -I{} sh -c 'n=$(echo "{}" | tr /. __); ./build/test262 "$0" "'"$out"'/$n.fail" "{}" > "'"$out"'/$n.out" 2>&1 || echo "CRASH {}"; grep -l "blood trap" "'"$out"'/$n.out"' "$root"
cat "$out"/*.fail > build/t262_fail.txt
cat "$out"/*.out | sed -n 's/.*"run":\([0-9]*\),"passed":\([0-9]*\),"failed":\([0-9]*\),"skipped":\([0-9]*\).*/\1 \2 \3 \4/p' | awk '{r+=$1;p+=$2;f+=$3;s+=$4} END {printf "run %d passed %d failed %d skipped %d = %.2f%%\n",r,p,f,s,100*p/r}'
