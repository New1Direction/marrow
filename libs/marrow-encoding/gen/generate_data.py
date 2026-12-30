#!/usr/bin/env python3
"""Deterministic generator for `marrow_encoding` WHATWG data tables.

Reads pinned WHATWG `encodings.json` and `index-*.txt` files and emits pure-Blood
raw-DEFLATE read-only byte arrays (`src/data_enc.blood`) plus label lookup tables.
"""

import argparse
import hashlib
import json
import pathlib
import struct
import zlib

# Canonical order of the 27 distinct single-byte index files.
# Note: ISO-8859-8 and ISO-8859-8-I both use `index-iso-8859-8.txt`.
SB_FILES = [
    ("Ibm866", "ibm866"),
    ("Iso8859_2", "iso-8859-2"),
    ("Iso8859_3", "iso-8859-3"),
    ("Iso8859_4", "iso-8859-4"),
    ("Iso8859_5", "iso-8859-5"),
    ("Iso8859_6", "iso-8859-6"),
    ("Iso8859_7", "iso-8859-7"),
    ("Iso8859_8", "iso-8859-8"),
    ("Iso8859_10", "iso-8859-10"),
    ("Iso8859_13", "iso-8859-13"),
    ("Iso8859_14", "iso-8859-14"),
    ("Iso8859_15", "iso-8859-15"),
    ("Iso8859_16", "iso-8859-16"),
    ("Koi8R", "koi8-r"),
    ("Koi8U", "koi8-u"),
    ("Macintosh", "macintosh"),
    ("Windows874", "windows-874"),
    ("Windows1250", "windows-1250"),
    ("Windows1251", "windows-1251"),
    ("Windows1252", "windows-1252"),
    ("Windows1253", "windows-1253"),
    ("Windows1254", "windows-1254"),
    ("Windows1255", "windows-1255"),
    ("Windows1256", "windows-1256"),
    ("Windows1257", "windows-1257"),
    ("Windows1258", "windows-1258"),
    ("XMacCyrillic", "x-mac-cyrillic"),
]

ENC_ENUM_BY_NAME = {
    "UTF-8": "Utf8",
    "IBM866": "Ibm866",
    "ISO-8859-2": "Iso8859_2",
    "ISO-8859-3": "Iso8859_3",
    "ISO-8859-4": "Iso8859_4",
    "ISO-8859-5": "Iso8859_5",
    "ISO-8859-6": "Iso8859_6",
    "ISO-8859-7": "Iso8859_7",
    "ISO-8859-8": "Iso8859_8",
    "ISO-8859-8-I": "Iso8859_8I",
    "ISO-8859-10": "Iso8859_10",
    "ISO-8859-13": "Iso8859_13",
    "ISO-8859-14": "Iso8859_14",
    "ISO-8859-15": "Iso8859_15",
    "ISO-8859-16": "Iso8859_16",
    "KOI8-R": "Koi8R",
    "KOI8-U": "Koi8U",
    "macintosh": "Macintosh",
    "windows-874": "Windows874",
    "windows-1250": "Windows1250",
    "windows-1251": "Windows1251",
    "windows-1252": "Windows1252",
    "windows-1253": "Windows1253",
    "windows-1254": "Windows1254",
    "windows-1255": "Windows1255",
    "windows-1256": "Windows1256",
    "windows-1257": "Windows1257",
    "windows-1258": "Windows1258",
    "x-mac-cyrillic": "XMacCyrillic",
    "GBK": "Gbk",
    "gb18030": "Gb18030",
    "Big5": "Big5",
    "EUC-JP": "EucJp",
    "ISO-2022-JP": "Iso2022Jp",
    "Shift_JIS": "ShiftJis",
    "EUC-KR": "EucKr",
    "replacement": "Replacement",
    "UTF-16BE": "Utf16Be",
    "UTF-16LE": "Utf16Le",
    "x-user-defined": "XUserDefined",
}


def load_index(path: pathlib.Path) -> dict[int, int]:
    """Parse WHATWG index-*.txt splitting strictly on U+000A LF per spec."""
    mp: dict[int, int] = {}
    raw = path.read_text(encoding="utf-8")
    for line in raw.split("\n"):
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        ptr = int(parts[0].strip(), 10)
        cp = int(parts[1].strip(), 16)
        mp[ptr] = cp
    return mp


def deflate_raw(data: bytes) -> bytes:
    co = zlib.compressobj(
        level=9,
        method=zlib.DEFLATED,
        wbits=-15,
        memLevel=9,
        strategy=zlib.Z_DEFAULT_STRATEGY,
    )
    return co.compress(data) + co.flush()


def pack_delta_varint(mp: dict[int, int]) -> bytes:
    """Packs sparse pointer -> codepoint map as contiguous runs + zigzag delta varints."""
    mx = max(mp.keys())
    out = bytearray()

    def put_uvar(v: int) -> None:
        while v >= 0x80:
            out.append((v & 0x7F) | 0x80)
            v >>= 7
        out.append(v)

    def put_svar(v: int) -> None:
        z = (v << 1) if v >= 0 else ((-v << 1) - 1)
        put_uvar(z)

    ptrs = sorted(mp.keys())
    runs: list[tuple[int, list[int]]] = []
    i = 0
    while i < len(ptrs):
        j = i
        while j + 1 < len(ptrs) and ptrs[j + 1] == ptrs[j] + 1:
            j += 1
        runs.append((ptrs[i], ptrs[i : j + 1]))
        i = j + 1

    put_uvar(mx + 1)
    put_uvar(len(runs))
    prev_end = 0
    prev_cp = 0
    for start, ps in runs:
        put_uvar(start - prev_end)
        put_uvar(len(ps))
        for p in ps:
            cp = mp[p]
            put_svar(cp - prev_cp)
            prev_cp = cp
        prev_end = start + len(ps)
    return bytes(out)


def fmt_u8_array(name: str, data: bytes) -> str:
    lines = []
    for i in range(0, len(data), 24):
        lines.append("    " + ", ".join(str(b) for b in data[i : i + 24]) + ",")
    body = "\n".join(lines)
    return f"pub const {name}: [u8; {len(data)}] = [\n{body}\n]"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--whatwg", required=True, help="Path to pinned whatwg-encoding directory")
    ap.add_argument("--out", required=True, help="Output Blood file path")
    args = ap.parse_args()

    root = pathlib.Path(args.whatwg)
    hasher = hashlib.sha256()

    enc_json_path = root / "encodings.json"
    enc_json_bytes = enc_json_path.read_bytes()
    hasher.update(b"encodings.json\0" + enc_json_bytes)
    enc_groups = json.loads(enc_json_bytes.decode("utf-8"))

    # Collect all label -> enum pairs in deterministic order.
    labels_by_enum: dict[str, list[str]] = {v: [] for v in ENC_ENUM_BY_NAME.values()}
    total_labels = 0
    for grp in enc_groups:
        for enc in grp["encodings"]:
            ename = ENC_ENUM_BY_NAME[enc["name"]]
            for lbl in enc["labels"]:
                labels_by_enum[ename].append(lbl)
                total_labels += 1

    # Single-byte tables (27 * 128 u16 LE; 0xFFFF = unmapped)
    sb_raw = bytearray()
    for _ename, fname in SB_FILES:
        p = root / f"index-{fname}.txt"
        hasher.update(p.name.encode("utf-8") + b"\0" + p.read_bytes())
        mp = load_index(p)
        for idx in range(128):
            cp = mp.get(idx, 0xFFFF)
            assert cp <= 0xFFFF
            sb_raw += struct.pack("<H", cp)
    sb_comp = deflate_raw(bytes(sb_raw))

    # Multi-byte tables
    mb_specs = [
        ("GB18030", "gb18030"),
        ("BIG5", "big5"),
        ("JIS0208", "jis0208"),
        ("JIS0212", "jis0212"),
        ("EUC_KR", "euc-kr"),
    ]
    mb_blobs = {}
    for const_name, fname in mb_specs:
        p = root / f"index-{fname}.txt"
        hasher.update(p.name.encode("utf-8") + b"\0" + p.read_bytes())
        mp = load_index(p)
        raw = pack_delta_varint(mp)
        comp = deflate_raw(raw)
        mb_blobs[const_name] = (len(raw), comp)

    # gb18030-ranges (207 pairs of u32 ptr, u32 cp)
    gr_path = root / "index-gb18030-ranges.txt"
    hasher.update(gr_path.name.encode("utf-8") + b"\0" + gr_path.read_bytes())
    gr_mp = load_index(gr_path)
    gr_ptrs = sorted(gr_mp.keys())
    gr_raw = bytearray()
    for ptr in gr_ptrs:
        gr_raw += struct.pack("<II", ptr, gr_mp[ptr])
    gr_comp = deflate_raw(bytes(gr_raw))

    # iso-2022-jp-katakana (63 entries, ptr 0..62 -> u16 cp)
    kk_path = root / "index-iso-2022-jp-katakana.txt"
    hasher.update(kk_path.name.encode("utf-8") + b"\0" + kk_path.read_bytes())
    kk_mp = load_index(kk_path)
    assert len(kk_mp) == 63
    kk_vals = [kk_mp[i] for i in range(63)]

    corpus_sha = hasher.hexdigest()
    total_comp = len(sb_comp) + len(gr_comp) + sum(len(c) for _, c in mb_blobs.values())

    parts: list[str] = []
    parts.append("/// Generated by `libs/marrow-encoding/gen/generate_data.py` from pinned WHATWG Encoding Standard.")
    parts.append("/// Do not edit manually. Regenerate via `gen/generate_data.py`.")
    parts.append("namespace marrow_encoding")
    parts.append("")
    parts.append('pub const WHATWG_DATA_COMMIT: str = "12e5ae955f719d0cbb597547af9e1c68b28db923"')
    parts.append(f'pub const WHATWG_DATA_SHA256: str = "{corpus_sha}"')
    parts.append(f"pub const WHATWG_LABEL_COUNT: u32 = {total_labels}")
    parts.append("")
    parts.append(f"pub const SB_RAW_LEN: u64 = {len(sb_raw)}")
    parts.append(fmt_u8_array("SB_COMP", sb_comp))
    parts.append("")
    for const_name, _fname in mb_specs:
        raw_len, comp = mb_blobs[const_name]
        parts.append(f"pub const {const_name}_RAW_LEN: u64 = {raw_len}")
        parts.append(fmt_u8_array(f"{const_name}_COMP", comp))
        parts.append("")
    parts.append(f"pub const GB18030_RANGES_COUNT: u64 = {len(gr_ptrs)}")
    parts.append(f"pub const GB18030_RANGES_RAW_LEN: u64 = {len(gr_raw)}")
    parts.append(fmt_u8_array("GB18030_RANGES_COMP", gr_comp))
    parts.append("")
    kk_lines = []
    for i in range(0, len(kk_vals), 12):
        kk_lines.append("    " + ", ".join(f"0x{v:04X}" for v in kk_vals[i : i + 12]) + ",")
    parts.append("pub const ISO2022_KATAKANA: [u16; 63] = [\n" + "\n".join(kk_lines) + "\n]")
    parts.append("")

    # Emit compact deterministic byte table `[enc_id, len, ascii_bytes...]` for all WHATWG labels
    enum_to_id = {
        "Utf8": 0, "Ibm866": 1, "Iso8859_2": 2, "Iso8859_3": 3, "Iso8859_4": 4,
        "Iso8859_5": 5, "Iso8859_6": 6, "Iso8859_7": 7, "Iso8859_8": 8, "Iso8859_8I": 9,
        "Iso8859_10": 10, "Iso8859_13": 11, "Iso8859_14": 12, "Iso8859_15": 13, "Iso8859_16": 14,
        "Koi8R": 15, "Koi8U": 16, "Macintosh": 17, "Windows874": 18, "Windows1250": 19,
        "Windows1251": 20, "Windows1252": 21, "Windows1253": 22, "Windows1254": 23, "Windows1255": 24,
        "Windows1256": 25, "Windows1257": 26, "Windows1258": 27, "XMacCyrillic": 28, "Gbk": 29,
        "Gb18030": 30, "Big5": 31, "EucJp": 32, "Iso2022Jp": 33, "ShiftJis": 34,
        "EucKr": 35, "Replacement": 36, "Utf16Be": 37, "Utf16Le": 38, "XUserDefined": 39,
    }
    lbl_blob = bytearray()
    for ename in sorted(labels_by_enum.keys()):
        eid = enum_to_id[ename]
        for l in sorted(set(labels_by_enum[ename])):
            lb = l.encode("ascii")
            lbl_blob.append(eid)
            lbl_blob.append(len(lb))
            lbl_blob.extend(lb)
    parts.append(fmt_u8_array("WHATWG_LABELS_TBL", bytes(lbl_blob)))
    parts.append("")
    parts.append("/// Matches an already ASCII-whitespace-trimmed, ASCII-lowercased WHATWG label.")
    parts.append("pub fn match_lower_label(lower: str) -> Option<Encoding> {")
    parts.append("    let target: [u8] = lower")
    parts.append("    let tlen: u64 = target.len()")
    parts.append("    if tlen == 0 || tlen > 64 { return .None }")
    parts.append(f"    let n: u64 = {len(lbl_blob)}u64")
    parts.append("    let i: u64 = 0")
    parts.append("    while i + 2 <= n {")
    parts.append("        let eid: u8 = WHATWG_LABELS_TBL[i]")
    parts.append("        let llen: u64 = WHATWG_LABELS_TBL[i + 1].to_u64()")
    parts.append("        let start: u64 = i + 2")
    parts.append("        if llen == tlen {")
    parts.append("            let eq: bool = true")
    parts.append("            for k in 0u64..tlen {")
    parts.append("                if WHATWG_LABELS_TBL[start + k] != target[k] { eq = false; break }")
    parts.append("            }")
    parts.append("            if eq { return Encoding.from_id(eid) }")
    parts.append("        }")
    parts.append("        i = start + llen")
    parts.append("    }")
    parts.append("    .None")
    parts.append("}")
    parts.append("")

    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(parts), encoding="utf-8")
    print(
        f"Generated {out_path}: {total_labels} labels, total compressed tables = {total_comp} bytes, sha256={corpus_sha[:16]}"
    )


if __name__ == "__main__":
    main()
