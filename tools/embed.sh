#!/bin/sh
# Embeds dom/prelude.js (raw) and lazy dom/{intl,extras,idb,platform}.js (deterministic raw DEFLATE)
# as Blood constants/functions so the binary stays self-contained and compact.
cd "$(dirname "$0")/.." || exit 1
{ printf '/// Generated from `prelude.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const PRELUDE: str = r##"'; cat dom/prelude.js; printf '"##\n'; } > dom/prelude.blood
python3 - <<'PY'
import pathlib, zlib

specs = [
    ("dom/intl.js", "dom/intl.blood", "INTL_JS", "intl_js"),
    ("dom/extras.js", "dom/extras.blood", "EXTRAS_JS", "extras_js"),
    ("dom/idb.js", "dom/idb.blood", "IDB_JS", "idb_js"),
    ("dom/platform.js", "dom/platform.blood", "PLATFORM_JS", "platform_js"),
]
for src, dst, cname, fname in specs:
    raw = pathlib.Path(src).read_bytes()
    co = zlib.compressobj(level=9, method=zlib.DEFLATED, wbits=-15, memLevel=9, strategy=zlib.Z_DEFAULT_STRATEGY)
    comp = co.compress(raw) + co.flush()
    lines = []
    for i in range(0, len(comp), 24):
        lines.append("    " + ", ".join(str(b) for b in comp[i:i + 24]) + ",")
    arr = "\n".join(lines)
    out = (
        f"/// Generated from `{pathlib.Path(src).name}` by `tools/embed.sh`. Edit that file, not this one.\n"
        f"/// Uncompressed: {len(raw)} bytes | Raw DEFLATE: {len(comp)} bytes\n"
        f"namespace marrow.dom\n\n"
        f"priv const {cname}_COMP: [u8; {len(comp)}] = [\n{arr}\n]\n\n"
        f"pub fn {fname}() -> str {{\n"
        f"    let raw: Vec<u8> = std.compress.deflate.inflate_raw({cname}_COMP, {len(raw) + 64}u64) catch {{ _ => [] }}\n"
        f"    std.text.from_utf8_lossy(raw)\n"
        f"}}\n"
    )
    pathlib.Path(dst).write_text(out, encoding="utf-8")
PY
