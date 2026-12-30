#!/bin/sh
# Regenerates dom/bridge.blood deterministically from tools/gen/dom.spec (portable macOS + Linux).
set -e
cd "$(dirname "$0")/../.." || exit 1
python3 tools/gen/expand.py dom/bridge.blood 10000 < tools/gen/dom.spec >/dev/null
python3 - <<'PY'
import pathlib

p = pathlib.Path("dom/bridge.blood")
text = p.read_text(encoding="utf-8")
old = "pub fn Vm.dom_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {"
new = (
    "priv fn dom_native(mut vm: marrow.js.Vm, id: u32, _this_val: marrow.js.Val, args: marrow.js.Args) -> marrow.js.Val needs { marrow.net.Sys, marrow.vault.Sys } fails { marrow.js.Throw } {\n"
    "    if id >= 10100 && id < 10200 { return layout_native(mut vm, id, args)? }\n"
    "    if id >= 10200 && id < 10300 { return hydration_native(mut vm, id, args)? }\n"
    "    if id >= 10400 && id < 10500 { return action_native(mut vm, id, args)? }"
)
assert old in text, "expected expand.py dom_native signature not found"
p.write_text(text.replace(old, new, 1), encoding="utf-8")
PY
