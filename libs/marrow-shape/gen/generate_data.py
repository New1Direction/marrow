#!/usr/bin/env python3
"""Deterministic generator for `marrow_shape` UCD 17.0.0 tables and compact OFL ASCII fallback TTF."""

import argparse
import hashlib
import pathlib
import struct
import zlib

BIDI_CLASSES = {
    "L": 0, "R": 1, "AL": 2, "EN": 3, "ES": 4, "ET": 5, "AN": 6, "CS": 7,
    "NSM": 8, "BN": 9, "B": 10, "S": 11, "WS": 12, "ON": 13,
    "LRE": 14, "LRO": 15, "RLE": 16, "RLO": 17, "PDF": 18,
    "LRI": 19, "RLI": 20, "FSI": 21, "PDI": 22,
}

SCRIPTS = {
    "Common": 0, "Inherited": 1, "Latin": 2, "Arabic": 3, "Hebrew": 4,
    "Devanagari": 5, "Thai": 6, "Han": 7, "Hiragana": 8, "Katakana": 9,
    "Hangul": 10, "Cyrillic": 11, "Greek": 12, "Bengali": 13, "Tamil": 14,
    "Telugu": 15, "Kannada": 16, "Malayalam": 17, "Gujarati": 18, "Gurmukhi": 19,
    "Oriya": 20, "Sinhala": 21, "Myanmar": 22, "Khmer": 23, "Lao": 24,
    "Tibetan": 25, "Georgian": 26, "Armenian": 27, "Ethiopic": 28,
}

JOIN_TYPES = {"U": 0, "R": 1, "L": 2, "D": 3, "C": 4, "T": 5}


def parse_ranges(path: pathlib.Path, col: int = 1) -> list[tuple[int, int, str]]:
    items: list[tuple[int, int, str]] = []
    for line in path.read_text(encoding="utf-8").split("\n"):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split(";")]
        if len(parts) <= col:
            continue
        r = parts[0]
        if ".." in r:
            a, b = r.split("..")
            lo, hi = int(a, 16), int(b, 16)
        else:
            lo = hi = int(r, 16)
        items.append((lo, hi, parts[col]))
    items.sort()
    merged: list[tuple[int, int, str]] = []
    for lo, hi, v in items:
        if merged and merged[-1][2] == v and merged[-1][1] + 1 == lo:
            merged[-1] = (merged[-1][0], hi, v)
        else:
            merged.append((lo, hi, v))
    return merged


def pack_ranges(ranges: list[tuple[int, int, str]], val_map: dict[str, int], skip_val: str) -> bytes:
    out = bytearray()

    def uvar(v: int) -> None:
        while v >= 0x80:
            out.append((v & 0x7F) | 0x80)
            v >>= 7
        out.append(v)

    kept = [(lo, hi, val_map[v]) for lo, hi, v in ranges if v != skip_val and v in val_map]
    uvar(len(kept))
    prev = 0
    for lo, hi, code in kept:
        uvar(lo - prev)
        uvar(hi - lo)
        out.append(code)
        prev = hi + 1
    return bytes(out)


def deflate_raw(data: bytes) -> bytes:
    co = zlib.compressobj(level=9, method=zlib.DEFLATED, wbits=-15, memLevel=9, strategy=zlib.Z_DEFAULT_STRATEGY)
    return co.compress(data) + co.flush()


def build_minimal_ascii_ttf(ttf_path: pathlib.Path, family_name: str) -> bytes:
    """Extracts ASCII 0x20..0x7E + .notdef into a valid standalone TrueType font (head/hhea/maxp/hmtx/cmap/loca/glyf/name)."""
    b = ttf_path.read_bytes()
    _sfnt, ntables = struct.unpack_from(">IH", b, 0)
    tabs: dict[str, tuple[int, int]] = {}
    for i in range(ntables):
        tag, _, off, ln = struct.unpack_from(">4sIII", b, 12 + i * 16)
        tabs[tag.decode("latin1")] = (off, ln)

    head_off = tabs["head"][0]
    upem = struct.unpack_from(">H", b, head_off + 18)[0]
    xmin, ymin, xmax, ymax = struct.unpack_from(">hhhh", b, head_off + 36)
    loca_fmt = struct.unpack_from(">h", b, head_off + 50)[0]

    hhea_off = tabs["hhea"][0]
    asc, desc, gap = struct.unpack_from(">hhh", b, hhea_off + 4)
    nhm = struct.unpack_from(">H", b, hhea_off + 34)[0]
    hmtx_off = tabs["hmtx"][0]
    loca_off = tabs["loca"][0]
    glyf_off = tabs["glyf"][0]

    # Lookup cmap format 4
    cmap_off = tabs["cmap"][0]
    _, nsub = struct.unpack_from(">HH", b, cmap_off)
    f4 = 0
    for k in range(nsub):
        _pid, _eid, so = struct.unpack_from(">HHI", b, cmap_off + 4 + k * 8)
        if struct.unpack_from(">H", b, cmap_off + so)[0] == 4:
            f4 = cmap_off + so
            break
    seg2 = struct.unpack_from(">H", b, f4 + 6)[0]
    segs = seg2 // 2
    end_c = [struct.unpack_from(">H", b, f4 + 14 + i * 2)[0] for i in range(segs)]
    start_c = [struct.unpack_from(">H", b, f4 + 16 + seg2 + i * 2)[0] for i in range(segs)]
    id_delta = [struct.unpack_from(">h", b, f4 + 16 + seg2 * 2 + i * 2)[0] for i in range(segs)]
    id_ro_pos = f4 + 16 + seg2 * 3
    id_ro = [struct.unpack_from(">H", b, id_ro_pos + i * 2)[0] for i in range(segs)]

    def cmap_gid(cp: int) -> int:
        for i in range(segs):
            if start_c[i] <= cp <= end_c[i]:
                if id_ro[i] == 0:
                    return (cp + id_delta[i]) & 0xFFFF
                addr = id_ro_pos + i * 2 + id_ro[i] + (cp - start_c[i]) * 2
                g = struct.unpack_from(">H", b, addr)[0]
                return (g + id_delta[i]) & 0xFFFF if g else 0
        return 0

    def get_glyf(gid: int) -> bytes:
        if loca_fmt == 0:
            o0 = struct.unpack_from(">H", b, loca_off + gid * 2)[0] * 2
            o1 = struct.unpack_from(">H", b, loca_off + (gid + 1) * 2)[0] * 2
        else:
            o0 = struct.unpack_from(">I", b, loca_off + gid * 4)[0]
            o1 = struct.unpack_from(">I", b, loca_off + (gid + 1) * 4)[0]
        return b[glyf_off + o0 : glyf_off + o1]

    # Build 96 glyphs: gid 0 = .notdef, gid 1..95 = U+0020..U+007E (only simple outlines, flatten/drop composites if any)
    cps = [0] + list(range(0x20, 0x7F))
    nglyphs = len(cps)
    hmtx = bytearray()
    glyf = bytearray()
    offsets = []
    max_adv = 0
    for cp in cps:
        src_gid = 0 if cp == 0 else cmap_gid(cp)
        adv, lsb = struct.unpack_from(">Hh", b, hmtx_off + min(src_gid, nhm - 1) * 4)
        max_adv = max(max_adv, adv)
        hmtx += struct.pack(">Hh", adv, lsb)
        offsets.append(len(glyf))
        gbytes = get_glyf(src_gid)
        if len(gbytes) >= 10:
            n_cont = struct.unpack_from(">h", gbytes, 0)[0]
            if n_cont < 0:
                # Composite glyph in ASCII range (rare); keep empty outline safely
                gbytes = b""
        glyf += gbytes
        while len(glyf) % 4 != 0:
            glyf.append(0)
    offsets.append(len(glyf))

    # loca (long 32-bit offsets, indexToLocFormat = 1)
    loca = b"".join(struct.pack(">I", o) for o in offsets)

    # head (54 bytes)
    head = struct.pack(
        ">IIIIHHqqhhhhHHhhh",
        0x00010000, 0x00010000, 0, 0x5F0F3CF5, 0, upem,
        0, 0, xmin, ymin, xmax, ymax, 0, 8, 2, 1, 0,
    )
    assert len(head) == 54

    # hhea (36 bytes): version(I) + 3*h + H + 11*h + H = 4 + 32 = 36
    hhea = struct.pack(
        ">IhhhHhhhhhhhhhhhH",
        0x00010000, asc, desc, gap, max_adv, 0, 0, xmax, 1, 0, 0, 0, 0, 0, 0, 0, nglyphs,
    )
    assert len(hhea) == 36

    # maxp v0.5 (6 bytes) or v1.0 (32 bytes)
    maxp = struct.pack(">IH", 0x00010000, nglyphs) + b"\x00" * 26

    # cmap format 4 with 2 segments: [0x20..0x7E] delta = -(0x20 - 1) = -31, plus sentinel 0xFFFF
    seg_cnt = 2
    seg2_w = seg_cnt * 2
    sub4 = struct.pack(
        ">HHHHHHHHHHHHHH",
        4, 28, 0, seg2_w, 4, 1, 0,
        0x007E, 0xFFFF,  # endCode
        0,               # reservedPad
        0x0020, 0xFFFF,  # startCode
        (-31) & 0xFFFF, 1,  # idDelta
    ) + struct.pack(">HH", 0, 0)  # idRangeOffset (total 32 bytes)
    # Fix length field in format 4 header (32 bytes)
    sub4 = struct.pack(">H", 4) + struct.pack(">H", len(sub4)) + sub4[4:]
    cmap = struct.pack(">HH", 0, 1) + struct.pack(">HHI", 3, 1, 12) + sub4

    # name table (format 0, 1 record: platform 3, enc 1, lang 0x0409, nameID 1 = family_name in UTF-16BE)
    fam_u16 = family_name.encode("utf-16-be")
    name_tbl = struct.pack(">HHH", 0, 1, 18) + struct.pack(">HHHHHH", 3, 1, 0x0409, 1, len(fam_u16), 0) + fam_u16

    table_list = sorted([
        ("cmap", cmap),
        ("glyf", bytes(glyf)),
        ("head", head),
        ("hhea", hhea),
        ("hmtx", bytes(hmtx)),
        ("loca", loca),
        ("maxp", maxp),
        ("name", name_tbl),
    ])
    nt = len(table_list)
    sfnt_hdr = struct.pack(">IHHHH", 0x00010000, nt, 128, 3, nt * 16 - 128 if nt * 16 >= 128 else 0)
    dir_entries = bytearray()
    body = bytearray()
    base_off = 12 + nt * 16
    for tag, tdata in table_list:
        off = base_off + len(body)
        dir_entries += struct.pack(">4sIII", tag.encode("ascii"), 0, off, len(tdata))
        body += tdata
        while len(body) % 4 != 0:
            body.append(0)
    return bytes(sfnt_hdr + dir_entries + body)


def fmt_u8_array(name: str, data: bytes) -> str:
    lines = []
    for i in range(0, len(data), 24):
        lines.append("    " + ", ".join(str(b) for b in data[i : i + 24]) + ",")
    return f"pub const {name}: [u8; {len(data)}] = [\n" + "\n".join(lines) + "\n]"


def extract_ascii_advances(ttf_bytes: bytes) -> tuple[list[int], int, int, int, int]:
    """Reads exact ASCII [0x20..=0x7E] design-unit advances + (upem, asc, desc, gap) from minimal TTF."""
    nt = struct.unpack(">H", ttf_bytes[4:6])[0]
    tabs = {}
    for i in range(nt):
        tag, _, off, ln = struct.unpack(">4sIII", ttf_bytes[12 + i * 16 : 28 + i * 16])
        tabs[tag.decode("ascii")] = (off, ln)
    upem = struct.unpack(">H", ttf_bytes[tabs["head"][0] + 18 : tabs["head"][0] + 20])[0]
    asc, desc, gap = struct.unpack(">hhh", ttf_bytes[tabs["hhea"][0] + 4 : tabs["hhea"][0] + 10])
    hmtx_off = tabs["hmtx"][0]
    # Glyph 1..=95 correspond to ASCII 0x20..=0x7E
    advs = [struct.unpack(">H", ttf_bytes[hmtx_off + (g * 4) : hmtx_off + (g * 4) + 2])[0] for g in range(1, 96)]
    return advs, upem, asc, desc, gap


def fmt_u16_array(name: str, vals: list[int]) -> str:
    lines = []
    for i in range(0, len(vals), 16):
        lines.append("    " + ", ".join(f"{v}u16" for v in vals[i : i + 16]) + ",")
    return f"pub const {name}: [u16; {len(vals)}] = [\n" + "\n".join(lines) + "\n]"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ucd", required=True)
    ap.add_argument("--fonts", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    ucd = pathlib.Path(args.ucd)
    fdir = pathlib.Path(args.fonts)
    hasher = hashlib.sha256()

    for fn in ["DerivedBidiClass.txt", "BidiBrackets.txt", "BidiMirroring.txt", "Scripts.txt", "ArabicShaping.txt"]:
        p = ucd / fn
        hasher.update(fn.encode() + b"\0" + p.read_bytes())

    bidi_raw = pack_ranges(parse_ranges(ucd / "DerivedBidiClass.txt"), BIDI_CLASSES, skip_val="L")
    scr_raw = pack_ranges(parse_ranges(ucd / "Scripts.txt"), SCRIPTS, skip_val="Common")
    arab_raw = pack_ranges(parse_ranges(ucd / "ArabicShaping.txt", col=2), JOIN_TYPES, skip_val="U")

    mir = []
    for line in (ucd / "BidiMirroring.txt").read_text(encoding="utf-8").split("\n"):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        a, b = [x.strip() for x in line.split(";")]
        mir.append((int(a, 16), int(b, 16)))
    mir.sort()

    br = []
    for line in (ucd / "BidiBrackets.txt").read_text(encoding="utf-8").split("\n"):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        a, b, t = [x.strip() for x in line.split(";")]
        br.append((int(a, 16), int(b, 16), 1 if t == "o" else 2))
    br.sort()

    mb_raw = bytearray()
    mb_raw += struct.pack("<HH", len(mir), len(br))
    for a, b in mir:
        mb_raw += struct.pack("<II", a, b)
    for a, b, t in br:
        mb_raw += struct.pack("<IIB", a, b, t)

    # Build compact built-in OFL NotoSans-Regular ASCII subset TTF (real TrueType outlines + metrics!)
    sans_path = fdir / "NotoSans-Regular.ttf"
    mono_path = fdir / "NotoSansMono-Regular.ttf"
    hasher.update(b"NotoSans-Regular.ttf\0" + sans_path.read_bytes())
    hasher.update(b"NotoSansMono-Regular.ttf\0" + mono_path.read_bytes())
    sans_ttf = build_minimal_ascii_ttf(sans_path, "Noto Sans")
    mono_ttf = build_minimal_ascii_ttf(mono_path, "Noto Sans Mono")
    sans_advs, sans_upem, sans_asc, sans_desc, sans_gap = extract_ascii_advances(sans_ttf)
    mono_advs, mono_upem, mono_asc, mono_desc, mono_gap = extract_ascii_advances(mono_ttf)

    def extract_l1_punct_advs(ttf_path: pathlib.Path) -> list[int]:
        data = ttf_path.read_bytes()
        nt = struct.unpack_from(">H", data, 4)[0]
        tabs = {}
        for i in range(nt):
            tag = data[12 + i * 16 : 16 + i * 16].decode("ascii")
            off, _ln = struct.unpack_from(">II", data, 20 + i * 16)
            tabs[tag] = off
        nhm = struct.unpack_from(">H", data, tabs["hhea"] + 34)[0]
        hmtx = tabs["hmtx"]
        advs = [struct.unpack_from(">H", data, hmtx + i * 4)[0] for i in range(nhm)]
        cmap = tabs["cmap"]
        nsub = struct.unpack_from(">H", data, cmap + 2)[0]
        c2g = {}
        for i in range(nsub):
            _pid, _eid, suboff = struct.unpack_from(">HHI", data, cmap + 4 + i * 8)
            so = cmap + suboff
            if struct.unpack_from(">H", data, so)[0] == 12:
                ng = struct.unpack_from(">I", data, so + 12)[0]
                for g in range(ng):
                    sc, ec, sg = struct.unpack_from(">III", data, so + 16 + g * 12)
                    for cp in range(max(sc, 0xA0), min(ec, 0xBF) + 1):
                        c2g[cp] = sg + (cp - sc)
                break
        return [advs[c2g.get(cp, 0)] if c2g.get(cp, 0) < nhm else advs[-1] for cp in range(0xA0, 0xC0)]

    sans_l1_advs = extract_l1_punct_advs(sans_path)
    mono_l1_advs = extract_l1_punct_advs(mono_path)

    bidi_c = deflate_raw(bidi_raw)
    scr_c = deflate_raw(scr_raw)
    arab_c = deflate_raw(arab_raw)
    mb_c = deflate_raw(bytes(mb_raw))
    sans_c = deflate_raw(sans_ttf)
    mono_c = deflate_raw(mono_ttf)

    sha = hasher.hexdigest()
    total = len(bidi_c) + len(scr_c) + len(arab_c) + len(mb_c) + len(sans_c) + len(mono_c)

    parts = [
        "/// Generated deterministically by `libs/marrow-shape/gen/generate_data.py`.",
        "/// Sources: Unicode UCD 17.0.0 + OFL NotoSans-Regular & NotoSansMono-Regular ASCII fallback subsets.",
        "namespace marrow_shape",
        "",
        'pub const UCD_VERSION: str = "17.0.0"',
        f'pub const SHAPE_DATA_SHA256: str = "{sha}"',
        "",
        f"pub const BIDI_RAW_LEN: u64 = {len(bidi_raw)}",
        fmt_u8_array("BIDI_COMP", bidi_c),
        "",
        f"pub const SCRIPTS_RAW_LEN: u64 = {len(scr_raw)}",
        fmt_u8_array("SCRIPTS_COMP", scr_c),
        "",
        f"pub const ARABIC_RAW_LEN: u64 = {len(arab_raw)}",
        fmt_u8_array("ARABIC_COMP", arab_c),
        "",
        f"pub const MIRROR_BRACKETS_RAW_LEN: u64 = {len(mb_raw)}",
        fmt_u8_array("MIRROR_BRACKETS_COMP", mb_c),
        "",
        f"pub const BUILTIN_SANS_RAW_LEN: u64 = {len(sans_ttf)}",
        fmt_u8_array("BUILTIN_SANS_COMP", sans_c),
        "",
        f"pub const BUILTIN_MONO_RAW_LEN: u64 = {len(mono_ttf)}",
        fmt_u8_array("BUILTIN_MONO_COMP", mono_c),
        "",
        f"pub const BUILTIN_SANS_UPEM: u16 = {sans_upem}",
        f"pub const BUILTIN_SANS_ASC: i16 = {sans_asc}",
        f"pub const BUILTIN_SANS_DESC: i16 = {sans_desc}",
        f"pub const BUILTIN_SANS_GAP: i16 = {sans_gap}",
        fmt_u16_array("BUILTIN_SANS_ADV", sans_advs),
        fmt_u16_array("BUILTIN_SANS_L1_ADV", sans_l1_advs),
        "",
        f"pub const BUILTIN_MONO_UPEM: u16 = {mono_upem}",
        f"pub const BUILTIN_MONO_ASC: i16 = {mono_asc}",
        f"pub const BUILTIN_MONO_DESC: i16 = {mono_desc}",
        f"pub const BUILTIN_MONO_GAP: i16 = {mono_gap}",
        fmt_u16_array("BUILTIN_MONO_ADV", mono_advs),
        fmt_u16_array("BUILTIN_MONO_L1_ADV", mono_l1_advs),
        "",
    ]

    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(parts), encoding="utf-8")
    print(
        f"Generated {out_path}: ucd={len(bidi_c)+len(scr_c)+len(arab_c)+len(mb_c)} B, "
        f"sans_ttf={len(sans_c)} B (raw {len(sans_ttf)}), mono_ttf={len(mono_c)} B (raw {len(mono_ttf)}), "
        f"total={total} B, sha={sha[:16]}"
    )


if __name__ == "__main__":
    main()
