#!/bin/sh
# Regenerates Blood sources from the specs beside this script.
cd "$(dirname "$0")/../.." || exit 1
python3 tools/gen/expand.py dom/bridge.blood 10000 < tools/gen/dom.spec >/dev/null
sed -i 's/pub fn Vm.dom_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {/priv fn dom_native(mut vm: marrow.js.Vm, id: u32, _this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val needs { marrow.net.Sys, marrow.vault.Sys } fails { marrow.js.Throw } {\n    if id >= 10100 \&\& id < 10200 { return layout_native(mut vm, id, args)? }/' dom/bridge.blood
