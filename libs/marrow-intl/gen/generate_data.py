#!/usr/bin/env python3
"""Deterministic generator for libs/marrow-intl pure-Blood data tables.

Reads pinned authoritative upstream datasets:
  - Unicode CLDR JSON 48.2.0 (commit bb334e8d6250c9363e957e131bf7e6d08ec72f91)
  - IANA Time Zone Database tzdata2026a
  - Unicode 17.0.0 UCD (WordBreakProperty.txt, SentenceBreakProperty.txt, emoji-data.txt)

Emits three self-contained pure-Blood .rodata files compressed with deterministic raw DEFLATE
(zlib level 9, wbits=-15) and encoded with an 85-character printable ASCII alphabet (Z85-safe,
zero escapes in Blood raw strings):
  - src/data_tz.blood
  - src/data_cldr.blood
  - src/data_seg.blood

Running this generator twice on identical inputs produces byte-identical output files.
"""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib

# Safe 85-character alphabet (ASCII 33..126 excluding ", #, \, ', `)
ALPH85 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!$&()*+,-./:;<=>?@[]^_|"
assert len(ALPH85) == 85 and len(set(ALPH85)) == 85
assert all(c not in ALPH85 for c in ('"', '#', '\\', "'", '`'))

CORE_LOCALES = [
    "root", "en", "en-001", "en-GB", "en-CA", "en-AU", "en-IN", "en-NZ", "en-SG", "en-ZA",
    "fr", "fr-CA", "fr-CH", "fr-BE",
    "de", "de-AT", "de-CH",
    "es", "es-419", "es-MX", "es-AR", "es-ES",
    "it", "it-CH",
    "pt", "pt-PT",
    "nl", "nl-BE",
    "pl", "ru", "uk", "cs", "sk", "bg", "hr", "sr", "sl", "ro", "hu",
    "sv", "da", "nb", "fi", "is", "el", "tr",
    "lt", "lv", "et", "ca", "eu", "gl", "cy", "ga", "mt", "af", "sw",
    "he", "ar", "ar-SA", "ar-EG", "ar-AE", "fa", "ur",
    "hi", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa",
    "th", "vi", "id", "ms", "fil",
    "zh", "zh-Hant", "zh-Hant-HK", "ja", "ko",
]

TOP_CURRENCIES = [
    "USD", "EUR", "GBP", "JPY", "CNY", "CAD", "AUD", "CHF", "HKD", "SGD",
    "INR", "KRW", "BRL", "MXN", "RUB", "SEK", "NOK", "DKK", "PLN", "TRY",
    "ZAR", "NZD", "TWD", "THB", "IDR", "MYR", "PHP", "VND", "AED", "SAR",
    "ILS", "EGP", "NGN", "KES", "ARS", "CLP", "COP", "PEN", "CZK", "HUF",
    "RON", "BGN", "UAH", "KWD", "BHD", "OMR", "QAR", "PKR", "BDT", "LKR",
    "ISK", "XOF", "XAF", "XCD", "XPF", "MAD", "TND", "JOD", "CLP", "UYU",
]
TOP_CURRENCIES = sorted(set(TOP_CURRENCIES))

TOP_LANG_NAMES = [
    "ar", "bg", "bn", "ca", "cs", "cy", "da", "de", "el", "en", "es", "et",
    "eu", "fa", "fi", "fil", "fr", "ga", "gl", "gu", "he", "hi", "hr", "hu",
    "id", "is", "it", "ja", "kn", "ko", "lt", "lv", "ml", "mr", "ms", "mt",
    "nb", "nl", "pa", "pl", "pt", "ro", "ru", "sk", "sl", "sr", "sv", "sw",
    "ta", "te", "th", "tr", "uk", "ur", "vi", "zh", "zh-Hans", "zh-Hant",
    "en-US", "en-GB", "en-CA", "en-AU", "fr-CA", "fr-CH", "de-AT", "de-CH",
    "pt-BR", "pt-PT", "es-MX", "es-419", "es-ES",
]

TOP_REGIONS = [
    "001", "150", "419", "AE", "AR", "AT", "AU", "BE", "BG", "BH", "BR", "CA",
    "CH", "CL", "CN", "CO", "CZ", "DE", "DK", "EG", "ES", "FI", "FR", "GB",
    "GR", "HK", "HR", "HU", "ID", "IE", "IL", "IN", "IS", "IT", "JP", "KE",
    "KR", "KW", "LT", "LU", "LV", "MA", "MX", "MY", "NG", "NL", "NO", "NZ",
    "OM", "PE", "PH", "PK", "PL", "PT", "QA", "RO", "RS", "RU", "SA", "SE",
    "SG", "SI", "SK", "TH", "TR", "TW", "UA", "US", "VN", "ZA",
]

TOP_SCRIPTS = [
    "Arab", "Armn", "Beng", "Cyrl", "Deva", "Ethi", "Geor", "Grek", "Gujr",
    "Guru", "Hang", "Hani", "Hans", "Hant", "Hebr", "Hira", "Jpan", "Kana",
    "Khmr", "Knda", "Kore", "Laoo", "Latn", "Mlym", "Mong", "Mymr", "Orya",
    "Sinh", "Taml", "Telu", "Thaa", "Thai", "Tibt", "Zinh", "Zyyy", "Zzzz",
]

SKELETON_KEYS = [
    "d", "E", "Ed", "Ehm", "EHm", "Ehms", "EHms",
    "Gy", "GyM", "GyMd", "GyMEd", "GyMMM", "GyMMMd", "GyMMMEd",
    "h", "H", "hm", "Hm", "hms", "Hms", "hmsv", "Hmsv", "hmv", "Hmv",
    "M", "Md", "MEd", "MMM", "MMMd", "MMMEd", "MMMMd", "MMMMW", "ms",
    "y", "yM", "yMd", "yMEd", "yMMM", "yMMMd", "yMMMEd", "yMMMM", "yMMMMd", "yMMMMEd",
    "yQQQ", "yQQQQ",
]


def encode_b85(raw: bytes) -> str:
    out = []
    n = len(raw)
    i = 0
    while i + 4 <= n:
        v = (raw[i] << 24) | (raw[i + 1] << 16) | (raw[i + 2] << 8) | raw[i + 3]
        i += 4
        c4 = ALPH85[v % 85]; v //= 85
        c3 = ALPH85[v % 85]; v //= 85
        c2 = ALPH85[v % 85]; v //= 85
        c1 = ALPH85[v % 85]; v //= 85
        c0 = ALPH85[v]
        out.append(c0 + c1 + c2 + c3 + c4)
    rem = n - i
    if rem > 0:
        v = 0
        for j in range(rem):
            v = (v << 8) | raw[i + j]
        v <<= (4 - rem) * 8
        chars = []
        for _ in range(5):
            chars.append(ALPH85[v % 85])
            v //= 85
        chars.reverse()
        out.append("".join(chars[:rem + 1]))
    return "".join(out)


def deflate_raw(raw: bytes) -> bytes:
    co = zlib.compressobj(level=9, method=zlib.DEFLATED, wbits=-15, memLevel=9, strategy=zlib.Z_DEFAULT_STRATEGY)
    return co.compress(raw) + co.flush()


def sha256_file(p: pathlib.Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def write_blob_blood(out_path: pathlib.Path, comment: str, const_prefix: str, raw: bytes) -> tuple[int, int]:
    comp = deflate_raw(raw)
    lines = []
    for i in range(0, len(comp), 24):
        lines.append("    " + ", ".join(str(b) for b in comp[i:i + 24]) + ",")
    arr = "\n".join(lines)
    text = (
        f"/// {comment}\n"
        f"/// Auto-generated deterministically by libs/marrow-intl/gen/generate_data.py.\n"
        f"/// Uncompressed: {len(raw)} bytes | Raw DEFLATE: {len(comp)} bytes\n"
        f"namespace marrow_intl\n\n"
        f"pub const {const_prefix}_RAW_LEN: u64 = {len(raw)}\n"
        f"pub const {const_prefix}_COMP: [u8; {len(comp)}] = [\n{arr}\n]\n"
    )
    out_path.write_text(text, encoding="utf-8")
    return len(raw), len(comp)


def trim_tzif_since_1970(data: bytes) -> bytes:
    """Keeps valid RFC 8536 TZif v2/v3 with full transitions from 1970 onwards + pre-1970 base type + POSIX footer."""
    if len(data) < 44 or data[:4] != b"TZif":
        return data
    ver = data[4:5]
    if ver not in (b"2", b"3", b"4"):
        return data
    # Parse v1 header to skip v1 body cleanly
    isut1, isstd1, leap1, time1, type1, char1 = struct.unpack(">6I", data[20:44])
    off = 44 + time1 * 4 + time1 + type1 * 6 + char1 + leap1 * 8 + isstd1 + isut1
    if off + 44 > len(data) or data[off:off + 4] != b"TZif":
        return data
    isut2, isstd2, leap2, time2, type2, char2 = struct.unpack(">6I", data[off + 20:off + 44])
    if leap2 != 0:
        return data
    p = off + 44
    trans = list(struct.unpack(f">{time2}q", data[p:p + time2 * 8]))
    p += time2 * 8
    tidx = list(data[p:p + time2])
    p += time2
    ttinfos = [data[p + i * 6:p + (i + 1) * 6] for i in range(type2)]
    p += type2 * 6
    chars = data[p:p + char2]
    p += char2
    isstd_bytes = data[p:p + isstd2]
    p += isstd2
    isut_bytes = data[p:p + isut2]
    p += isut2
    footer = data[p:]  # starts with \n, ends with \n

    # Keep transitions >= 1970-01-01 (and 1 transition right before 1970 for initial state accuracy!)
    # Also keep type 0 as the active state right before our first kept transition!
    CUTOFF = 0  # 1970-01-01T00:00:00Z
    first_keep = 0
    while first_keep < len(trans) and trans[first_keep] < CUTOFF:
        first_keep += 1
    if first_keep > 0:
        # Keep the last transition before 1970 as the initial state (or keep it at trans[first_keep-1])
        first_keep -= 1

    kept_trans = trans[first_keep:]
    kept_tidx = tidx[first_keep:]
    # Determine initial type before first kept transition
    init_type = kept_tidx[0] if kept_tidx else 0
    used_types = [init_type]
    for idx in kept_tidx:
        if idx not in used_types:
            used_types.append(idx)
    if not used_types:
        used_types = [0]
    remap = {old: new for new, old in enumerate(used_types)}

    # Rebuild compact designation string table
    new_ttinfos = bytearray()
    new_chars = bytearray()
    abbrev_map = {}
    for old_t in used_types:
        utoff, isdst, desig_idx = struct.unpack(">iBB", ttinfos[old_t])
        end = chars.find(b"\x00", desig_idx)
        abbr = chars[desig_idx:end] if end >= 0 else b"UTC"
        if abbr not in abbrev_map:
            abbrev_map[abbr] = len(new_chars)
            new_chars.extend(abbr)
            new_chars.append(0)
        new_ttinfos.extend(struct.pack(">iBB", utoff, isdst, abbrev_map[abbr]))

    new_tidx = bytes(remap[i] for i in kept_tidx)
    nt = len(kept_trans)
    ntype = len(used_types)
    nchar = len(new_chars)

    # Build minimal valid TZif v2: empty v1 block (1 type = type 0) + full v2 64-bit block + POSIX footer!
    v1_hdr = b"TZif2" + b"\x00" * 15 + struct.pack(">6I", 0, 0, 0, 0, 1, nchar)
    v1_body = bytes(new_ttinfos[:6]) + bytes(new_chars)
    v2_hdr = b"TZif2" + b"\x00" * 15 + struct.pack(">6I", 0, 0, 0, nt, ntype, nchar)
    v2_body = struct.pack(f">{nt}q", *kept_trans) + new_tidx + bytes(new_ttinfos) + bytes(new_chars)
    if not footer.startswith(b"\n") or not footer.endswith(b"\n"):
        footer = b"\n\n"
    return v1_hdr + v1_body + v2_hdr + v2_body + footer


def build_tz_blob(tzdata_dir: pathlib.Path) -> tuple[bytes, dict]:
    """Compiles IANA tzdata2026a via zic -b slim and packs deduplicated RFC 8536 TZif v2 blobs."""
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="marrow-zic-"))
    try:
        tz_files = ["africa", "antarctica", "asia", "australasia", "europe", "northamerica", "southamerica", "etcetera", "backward"]
        for fn in tz_files:
            p = tzdata_dir / fn
            if p.exists():
                subprocess.run(["zic", "-b", "slim", "-d", str(tmp), str(p)], check=True)

        # Parse canonical Link lines from backward & etcetera so we know primary canonical IANA names.
        links = {}  # alias -> target
        for fn in tz_files:
            p = tzdata_dir / fn
            if not p.exists():
                continue
            for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
                line = line.split("#", 1)[0].strip()
                if not line:
                    continue
                parts = line.split()
                if len(parts) >= 3 and parts[0] == "Link":
                    links[parts[2]] = parts[1]

        # Resolve link chains to primary canonical zone name
        def resolve_canon(name: str) -> str:
            seen = set()
            cur = name
            while cur in links and cur not in seen:
                seen.add(cur)
                cur = links[cur]
            return cur

        # Collect all compiled TZif files
        all_names = []
        for root, _dirs, files in os.walk(tmp):
            for fn in files:
                full = pathlib.Path(root) / fn
                rel = full.relative_to(tmp).as_posix()
                # Skip non-zone metadata files if any
                if rel in ("tzdata.zi", "leapseconds", "leap-seconds.list", "iso3166.tab", "zone.tab", "zone1970.tab", "zonenow.tab", "SECURITY"):
                    continue
                raw = full.read_bytes()
                if raw[:4] != b"TZif":
                    continue
                all_names.append(rel)
        all_names.sort()

        # Deduplicate trimmed TZif v2 blobs
        blob_map = {}  # trimmed_bytes -> blob_idx
        blobs = []
        entries = []  # (lower_name, orig_name, canon_name, blob_idx, is_canonical)
        for name in all_names:
            raw = (tmp / name).read_bytes()
            trimmed = trim_tzif_since_1970(raw)
            if trimmed not in blob_map:
                blob_map[trimmed] = len(blobs)
                blobs.append(trimmed)
            canon = resolve_canon(name)
            # Standard ECMA-402 canonicalization keeps UTC as UTC (not Etc/UTC), Etc/UTC -> UTC
            is_canon = (name not in links) and ("/" in name or name == "UTC")
            entries.append((name.lower(), name, canon, blob_map[trimmed], 1 if is_canon else 0))

        entries.sort(key=lambda x: x[0])

        # Binary layout:
        # u16 num_blobs
        #   for each blob: u16 len, [len bytes of valid RFC 8536 TZif v2]
        # u16 num_entries
        #   for each entry: u8 low_len, low_bytes, u8 orig_len, orig_bytes, u8 canon_len, canon_bytes, u16 blob_idx, u8 is_canon
        buf = bytearray()
        buf.extend(struct.pack("<H", len(blobs)))
        for b in blobs:
            buf.extend(struct.pack("<H", len(b)))
            buf.extend(b)
        buf.extend(struct.pack("<H", len(entries)))
        for low, orig, canon, bidx, is_c in entries:
            lb = low.encode("utf-8")
            ob = orig.encode("utf-8")
            cb = canon.encode("utf-8")
            buf.extend(struct.pack("<B", len(lb)))
            buf.extend(lb)
            buf.extend(struct.pack("<B", len(ob)))
            buf.extend(ob)
            buf.extend(struct.pack("<B", len(cb)))
            buf.extend(cb)
            buf.extend(struct.pack("<HB", bidx, is_c))

        meta = {
            "total_zones": len(entries),
            "unique_tzif_blobs": len(blobs),
            "canonical_zones": sum(1 for e in entries if e[4] == 1),
        }
        return bytes(buf), meta
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def strip_plural_samples(rule: str) -> str:
    return rule.split("@", 1)[0].strip()


def build_cldr_blob(cldr_root: pathlib.Path) -> tuple[bytes, dict]:
    """Packs CLDR 48.2.0 supplemental + core locale data into a compact deterministic text/record pack."""
    core_supp = cldr_root / "cldr-core/supplemental"

    # 1. Supplemental: aliases, likelySubtags, parentLocales, numberingSystems, currencyData, weekData, timeData, plurals, ordinals
    aliases_json = json.loads((core_supp / "aliases.json").read_text(encoding="utf-8"))["supplemental"]["metadata"]["alias"]
    likely_json = json.loads((core_supp / "likelySubtags.json").read_text(encoding="utf-8"))["supplemental"]["likelySubtags"]
    parent_json = json.loads((core_supp / "parentLocales.json").read_text(encoding="utf-8"))["supplemental"]["parentLocales"]["parentLocale"]
    numsys_json = json.loads((core_supp / "numberingSystems.json").read_text(encoding="utf-8"))["supplemental"]["numberingSystems"]
    curdata_json = json.loads((core_supp / "currencyData.json").read_text(encoding="utf-8"))["supplemental"]["currencyData"]["fractions"]
    weekdata_json = json.loads((core_supp / "weekData.json").read_text(encoding="utf-8"))["supplemental"]["weekData"]
    timedata_json = json.loads((core_supp / "timeData.json").read_text(encoding="utf-8"))["supplemental"]["timeData"]
    plurals_json = json.loads((core_supp / "plurals.json").read_text(encoding="utf-8"))["supplemental"]["plurals-type-cardinal"]
    ordinals_json = json.loads((core_supp / "ordinals.json").read_text(encoding="utf-8"))["supplemental"]["plurals-type-ordinal"]
    pranges_json = json.loads((core_supp / "pluralRanges.json").read_text(encoding="utf-8"))["supplemental"]["plurals"]

    lines = []
    def emit(tag: str, *fields: str):
        safe = [f.replace("\t", " ").replace("\n", " ").replace("\r", " ") for f in fields]
        lines.append("\t".join([tag] + safe))

    # Language/script/territory/variant aliases (type -> replacement)
    for kind, key in [("AL", "languageAlias"), ("AS", "scriptAlias"), ("AR", "territoryAlias"), ("AV", "variantAlias")]:
        tbl = aliases_json.get(key, {})
        for k in sorted(tbl.keys()):
            rep = tbl[k].get("_replacement", "")
            if rep:
                emit(kind, k, rep)

    # Likely subtags: keep all 2-letter languages, all `und*` entries, all CORE_LOCALES prefixes, and common 3-letter scripts/languages
    keep_3 = {
        "fil", "yue", "haw", "cmn", "kok", "mai", "mni", "sat", "doi", "ast",
        "ceb", "chr", "dsb", "hsb", "kab", "kea", "khq", "ksh", "lkt", "mas",
        "mer", "mfe", "mgh", "mgo", "mua", "naq", "nmg", "nnh", "nus", "nyn",
        "quc", "rof", "rwk", "sah", "saq", "sbp", "seh", "ses", "shi", "smn",
        "teo", "twq", "tzm", "vai", "vun", "wae", "xog", "yav", "zgh", "gsw",
        "ckb", "bho", "yue", "hak", "nan", "wuu", "scn", "vec", "lmo", "pms",
        "bar", "nds", "frr", "syr", "arc", "cop", "grc", "ang", "fro", "non",
        "tlh", "jbo", "art", "mul", "zxx", "mis", "root",
    }
    for k in sorted(likely_json.keys()):
        head = k.split("-", 1)[0]
        if head == "und" or len(head) == 2 or head in keep_3:
            emit("LS", k, likely_json[k])

    # Parent locales
    for k in sorted(parent_json.keys()):
        emit("PL", k, parent_json[k])

    # Numeric numbering systems
    for k in sorted(numsys_json.keys()):
        ent = numsys_json[k]
        if ent.get("_type") == "numeric" and "_digits" in ent:
            emit("NS", k, ent["_digits"])

    # Currency fraction digits (only non-default != 2)
    for k in sorted(curdata_json.keys()):
        if k == "DEFAULT":
            continue
        d = curdata_json[k].get("_digits")
        if d is not None and str(d) != "2":
            emit("CD", k, str(d))

    # Week data (firstDay, weekendStart, weekendEnd, minDays)
    for region, day in sorted(weekdata_json.get("firstDay", {}).items()):
        if not region.endswith("-alt-variant"):
            emit("WF", region, day)
    for region, day in sorted(weekdata_json.get("weekendStart", {}).items()):
        emit("WS", region, day)
    for region, day in sorted(weekdata_json.get("weekendEnd", {}).items()):
        emit("WE", region, day)
    for region, md in sorted(weekdata_json.get("minDays", {}).items()):
        emit("WM", region, str(md))

    # Time data (preferred & allowed hour cycles per region)
    for region, td in sorted(timedata_json.items()):
        emit("TD", region, td.get("_preferred", "H"), td.get("_allowed", "H"))

    # Full CLDR cardinal & ordinal plural rules for ALL languages!
    for loc in sorted(plurals_json.keys()):
        cats = []
        for ck, expr in plurals_json[loc].items():
            cat = ck.replace("pluralRule-count-", "")
            if cat == "other":
                continue
            cats.append(f"{cat}={strip_plural_samples(expr)}")
        emit("PC", loc, ";".join(cats))
    for loc in sorted(ordinals_json.keys()):
        cats = []
        for ck, expr in ordinals_json[loc].items():
            cat = ck.replace("pluralRule-count-", "")
            if cat == "other":
                continue
            cats.append(f"{cat}={strip_plural_samples(expr)}")
        emit("PO", loc, ";".join(cats))
    for loc in sorted(pranges_json.keys()):
        pairs = []
        for rk in sorted(pranges_json[loc].keys()):
            # pluralRange-start-X-end-Y
            parts = rk.split("-")
            if len(parts) == 5:
                pairs.append(f"{parts[2]}:{parts[4]}={pranges_json[loc][rk]}")
        if pairs:
            emit("PR", loc, ";".join(pairs))

    # 2. Per-locale CLDR data (with parent-diffing to stay ultra-compact!)
    loaded_locales = []
    # Keep track of parent values per key so child locales only emit diffs!
    def parent_of(loc: str) -> str | None:
        if loc == "root":
            return None
        if loc in parent_json and parent_json[loc] in CORE_LOCALES:
            return parent_json[loc]
        if "-" in loc:
            p = loc.rsplit("-", 1)[0]
            if p in CORE_LOCALES:
                return p
            if "-" in p:
                p2 = p.rsplit("-", 1)[0]
                if p2 in CORE_LOCALES:
                    return p2
        return "root"

    # Sort locales topologically so parents always precede children
    ordered = []
    seen_loc = set()
    def visit(l: str):
        if l in seen_loc or l not in CORE_LOCALES:
            return
        p = parent_of(l)
        if p:
            visit(p)
        seen_loc.add(l)
        ordered.append(l)
    for l in CORE_LOCALES:
        visit(l)

    cache = {}  # loc -> dict[key -> val_str]

    def read_cldr_file(pkg: str, loc: str, fname: str):
        p = cldr_root / pkg / "main" / loc / fname
        if not p.exists():
            return None
        return json.loads(p.read_text(encoding="utf-8"))["main"][loc]

    for loc in ordered:
        # Check if locale exists in cldr-numbers-full (root exists in cldr-numbers-full/main/root or und!)
        disk_loc = loc
        if loc == "root" and not (cldr_root / "cldr-numbers-full/main/root").exists():
            disk_loc = "und"
        num_doc = read_cldr_file("cldr-numbers-full", disk_loc, "numbers.json")
        if num_doc is None:
            continue
        loaded_locales.append(loc)
        parent = parent_of(loc)
        pdict = cache.get(parent, {}) if parent else {}
        cur = dict(pdict)

        def put(k: str, v: str):
            cur[k] = v

        # --- Numbers ---
        nums = num_doc.get("numbers", {})
        def_ns = nums.get("defaultNumberingSystem", "latn")
        put("num.ns", def_ns)
        syms = nums.get(f"symbols-numberSystem-{def_ns}") or nums.get("symbols-numberSystem-latn") or {}
        latn_syms = nums.get("symbols-numberSystem-latn") or syms
        for sk in ("decimal", "group", "percentSign", "plusSign", "minusSign", "infinity", "nan", "exponential"):
            if sk in latn_syms:
                put(f"sym.{sk}", latn_syms[sk])
        if def_ns != "latn":
            for sk in ("decimal", "group", "percentSign", "plusSign", "minusSign", "infinity", "nan", "exponential"):
                if sk in syms:
                    put(f"nsym.{sk}", syms[sk])

        dfmt = nums.get("decimalFormats-numberSystem-latn") or {}
        if "standard" in dfmt:
            put("fmt.dec", dfmt["standard"])
        for kind, ck in [("short", "cs"), ("long", "cl")]:
            tbl = dfmt.get(kind, {}).get("decimalFormat", {})
            for pk in sorted(tbl.keys()):
                # e.g. "1000-count-other": "0K"
                put(f"fmt.{ck}.{pk}", tbl[pk])

        pfmt = nums.get("percentFormats-numberSystem-latn") or {}
        if "standard" in pfmt:
            put("fmt.pct", pfmt["standard"])

        cfmt = nums.get("currencyFormats-numberSystem-latn") or {}
        if "standard" in cfmt:
            put("fmt.cur", cfmt["standard"])
        if "accounting" in cfmt:
            put("fmt.cur.acc", cfmt["accounting"])
        if "currencySpacing" in cfmt:
            cs = cfmt["currencySpacing"]
            bc = cs.get("beforeCurrency", {}).get("insertBetween", "")
            ac = cs.get("afterCurrency", {}).get("insertBetween", "")
            if bc:
                put("fmt.cur.spc.b", bc)
            if ac:
                put("fmt.cur.spc.a", ac)

        # --- Currencies ---
        cur_doc = read_cldr_file("cldr-numbers-full", disk_loc, "currencies.json")
        if cur_doc:
            ctbl = cur_doc.get("numbers", {}).get("currencies", {})
            for code in TOP_CURRENCIES:
                ce = ctbl.get(code)
                if not ce:
                    continue
                sym = ce.get("symbol", "")
                nsym = ce.get("symbol-alt-narrow", "")
                if sym and sym != code:
                    put(f"cur.s.{code}", sym)
                if nsym and nsym != sym and nsym != code:
                    put(f"cur.n.{code}", nsym)
                # Store displayName only for top 15 major locales to stay compact
                if loc in ("en", "en-GB", "en-CA", "fr", "fr-CA", "de", "es", "it", "pt", "pl", "ru", "ja", "zh", "zh-Hant", "ko", "ar", "hi"):
                    dn = ce.get("displayName", "")
                    if dn:
                        put(f"cur.d.{code}", dn)
                    for pc in ("one", "few", "many", "other"):
                        dnc = ce.get(f"displayName-count-{pc}", "")
                        if dnc and dnc != dn:
                            put(f"cur.d.{code}.{pc}", dnc)

        # --- Dates (Gregorian) ---
        cal_doc = read_cldr_file("cldr-dates-full", disk_loc, "ca-gregorian.json")
        if cal_doc:
            greg = cal_doc.get("dates", {}).get("calendars", {}).get("gregorian", {})
            for ctx, ck in [("format", "f"), ("stand-alone", "s")]:
                for width, wk in [("wide", "w"), ("abbreviated", "a"), ("narrow", "n")]:
                    m_obj = greg.get("months", {}).get(ctx, {}).get(width, {})
                    if len(m_obj) == 12:
                        put(f"cal.m.{ck}.{wk}", "|".join(m_obj[str(i)] for i in range(1, 13)))
                    d_obj = greg.get("days", {}).get(ctx, {}).get(width, {})
                    dkeys = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
                    if all(dk in d_obj for dk in dkeys):
                        put(f"cal.d.{ck}.{wk}", "|".join(d_obj[dk] for dk in dkeys))
                    dp_obj = greg.get("dayPeriods", {}).get(ctx, {}).get(width, {})
                    if "am" in dp_obj and "pm" in dp_obj:
                        put(f"cal.dp.{ck}.{wk}", f"{dp_obj['am']}|{dp_obj['pm']}")
            eras = greg.get("eras", {})
            for ek, wk in [("eraNames", "w"), ("eraAbbr", "a"), ("eraNarrow", "n")]:
                eo = eras.get(ek, {})
                if "0" in eo and "1" in eo:
                    put(f"cal.e.{wk}", f"{eo['0']}|{eo['1']}")
            for fk, pref in [("dateFormats", "df"), ("timeFormats", "tf")]:
                fo = greg.get(fk, {})
                for st in ("full", "long", "medium", "short"):
                    if st in fo and isinstance(fo[st], str):
                        put(f"cal.{pref}.{st}", fo[st])
            dtf = greg.get("dateTimeFormats", {})
            for st in ("full", "long", "medium", "short"):
                if st in dtf and isinstance(dtf[st], str):
                    put(f"cal.dtf.{st}", dtf[st])
            avail = dtf.get("availableFormats", {})
            for sk in SKELETON_KEYS:
                if sk in avail and isinstance(avail[sk], str):
                    put(f"cal.sk.{sk}", avail[sk])
            ifb = dtf.get("intervalFormats", {}).get("intervalFormatFallback")
            if isinstance(ifb, str):
                put("cal.ivfb", ifb)

        # --- TimeZoneNames (GMT format) ---
        tzn_doc = read_cldr_file("cldr-dates-full", disk_loc, "timeZoneNames.json")
        if tzn_doc:
            tzn = tzn_doc.get("dates", {}).get("timeZoneNames", {})
            for tk in ("hourFormat", "gmtFormat", "gmtZeroFormat"):
                if tk in tzn:
                    put(f"tz.{tk}", tzn[tk])

        # --- RelativeTimeFormat (dateFields.json: top 40 major locales; others inherit cleanly via parent/root) ---
        rt_locales = {
            "root", "en", "en-001", "en-GB", "en-CA", "en-AU", "en-IN",
            "fr", "fr-CA", "fr-CH", "de", "de-AT", "de-CH",
            "es", "es-419", "es-MX", "it", "pt", "pt-PT", "nl",
            "pl", "ru", "uk", "cs", "sk", "sv", "da", "nb", "fi",
            "el", "tr", "hu", "ro", "he", "ar", "ar-EG", "fa",
            "hi", "bn", "th", "vi", "id", "zh", "zh-Hant", "ja", "ko",
        }
        df_doc = read_cldr_file("cldr-dates-full", disk_loc, "dateFields.json") if loc in rt_locales else None
        if df_doc:
            fields = df_doc.get("dates", {}).get("fields", {})
            for unit in ("year", "quarter", "month", "week", "day", "hour", "minute", "second"):
                for suf, sk in [("", "l"), ("-short", "s"), ("-narrow", "n")]:
                    fe = fields.get(unit + suf, {})
                    if not fe:
                        continue
                    for rk in ("-2", "-1", "0", "1", "2"):
                        rv = fe.get(f"relative-type-{rk}")
                        if rv:
                            put(f"rt.{unit}.{sk}.r.{rk}", rv)
                    for dirk, dk in [("relativeTime-type-future", "f"), ("relativeTime-type-past", "p")]:
                        do = fe.get(dirk, {})
                        for ck, cv in sorted(do.items()):
                            cat = ck.replace("relativeTimePattern-count-", "")
                            put(f"rt.{unit}.{sk}.{dk}.{cat}", cv)
                    if suf == "" and "displayName" in fe:
                        put(f"dn.df.{unit}", fe["displayName"])

        # --- ListFormat (listPatterns.json) ---
        lp_doc = read_cldr_file("cldr-misc-full", disk_loc, "listPatterns.json")
        if lp_doc:
            lps = lp_doc.get("main", lp_doc).get("listPatterns", {})
            for lpk, shortk in [
                ("listPattern-type-standard", "c.l"),
                ("listPattern-type-standard-short", "c.s"),
                ("listPattern-type-standard-narrow", "c.n"),
                ("listPattern-type-or", "d.l"),
                ("listPattern-type-or-short", "d.s"),
                ("listPattern-type-or-narrow", "d.n"),
                ("listPattern-type-unit", "u.l"),
                ("listPattern-type-unit-short", "u.s"),
                ("listPattern-type-unit-narrow", "u.n"),
            ]:
                po = lps.get(lpk, {})
                if all(k in po for k in ("start", "middle", "end", "2")):
                    put(f"lp.{shortk}", f"{po['start']}|{po['middle']}|{po['end']}|{po['2']}")

        # --- DisplayNames (top 14 major locales to stay compact) ---
        if loc in ("root", "en", "en-GB", "en-CA", "fr", "fr-CA", "de", "es", "it", "pt", "pl", "ru", "ja", "zh", "zh-Hant", "ko", "ar", "hi"):
            for fn, rootk, pref, allow in [
                ("languages.json", "languages", "dn.l", TOP_LANG_NAMES),
                ("territories.json", "territories", "dn.r", TOP_REGIONS),
                ("scripts.json", "scripts", "dn.s", TOP_SCRIPTS),
            ]:
                ddoc = read_cldr_file("cldr-localenames-full", disk_loc, fn)
                if ddoc:
                    dtbl = ddoc.get("localeDisplayNames", {}).get(rootk, {})
                    for code in allow:
                        v = dtbl.get(code)
                        if v:
                            put(f"{pref}.{code}", v)

        # Emit ONLY keys that differ from parent!
        emit("L", loc, parent or "")
        for k in sorted(cur.keys()):
            if pdict.get(k) != cur[k]:
                emit("K", k, cur[k])
        cache[loc] = cur

    # Intern repeated locale keys into a compact header pool so DEFLATE stays within its 32 KiB window.
    key_pool: list[str] = []
    key_ids: dict[str, int] = {}
    packed_lines: list[str] = []
    for ln in lines:
        if ln.startswith("K\t"):
            _, k, v = ln.split("\t", 2)
            kid = key_ids.get(k)
            if kid is None:
                kid = len(key_pool)
                key_ids[k] = kid
                key_pool.append(k)
            packed_lines.append(f"K\t{kid}\t{v}")
        else:
            packed_lines.append(ln)
    header_lines = [f"I\t{k}" for k in key_pool]
    raw = ("\n".join(header_lines + packed_lines) + "\n").encode("utf-8")
    meta = {
        "locales_loaded": len(loaded_locales),
        "lines": len(lines),
        "raw_bytes": len(raw),
    }
    return raw, meta


def parse_ucd_ranges(path: pathlib.Path, prop_map: dict[str, int]) -> list[tuple[int, int, int]]:
    ranges = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split(";")]
        if len(parts) < 2:
            continue
        pname = parts[1]
        if pname not in prop_map:
            continue
        pid = prop_map[pname]
        if ".." in parts[0]:
            a, b = parts[0].split("..", 1)
            lo, hi = int(a, 16), int(b, 16)
        else:
            lo = hi = int(parts[0], 16)
        ranges.append((lo, hi, pid))
    ranges.sort()
    # Merge adjacent identical property ranges
    merged = []
    for lo, hi, pid in ranges:
        if merged and merged[-1][2] == pid and merged[-1][1] + 1 >= lo:
            merged[-1] = (merged[-1][0], max(merged[-1][1], hi), pid)
        else:
            merged.append((lo, hi, pid))
    return merged


def pack_uvarint(buf: bytearray, v: int):
    while v >= 0x80:
        buf.append((v & 0x7F) | 0x80)
        v >>= 7
    buf.append(v)


def pack_ranges(ranges: list[tuple[int, int, int]]) -> bytes:
    buf = bytearray()
    pack_uvarint(buf, len(ranges))
    prev = 0
    for lo, hi, pid in ranges:
        pack_uvarint(buf, lo - prev)
        pack_uvarint(buf, hi - lo)
        buf.append(pid)
        prev = hi
    return bytes(buf)


def parse_ucd_incb(path: pathlib.Path, want_val: str) -> list[tuple[int, int]]:
    ranges = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split(";")]
        if len(parts) < 3 or parts[1] != "InCB" or parts[2] != want_val:
            continue
        if ".." in parts[0]:
            a, b = parts[0].split("..", 1)
            lo, hi = int(a, 16), int(b, 16)
        else:
            lo = hi = int(parts[0], 16)
        ranges.append((lo, hi))
    ranges.sort()
    merged = []
    for lo, hi in ranges:
        if merged and merged[-1][1] + 1 >= lo:
            merged[-1] = (merged[-1][0], max(merged[-1][1], hi))
        else:
            merged.append((lo, hi))
    return merged


def build_seg_blob(ucd_dir: pathlib.Path) -> tuple[bytes, dict]:
    """Packs UCD 17.0.0 WordBreakProperty, Extended_Pictographic, and SentenceBreakProperty."""
    wb_props = {
        "CR": 1, "LF": 2, "Newline": 3, "Extend": 4, "ZWJ": 5,
        "Regional_Indicator": 6, "Format": 7, "Katakana": 8,
        "Hebrew_Letter": 9, "ALetter": 10, "Single_Quote": 11,
        "Double_Quote": 12, "MidNumLet": 13, "MidLetter": 14,
        "MidNum": 15, "Numeric": 16, "ExtendNumLet": 17, "WSegSpace": 18,
    }
    sb_props = {
        "CR": 1, "LF": 2, "Extend": 3, "Sep": 4, "Format": 5,
        "Sp": 6, "Lower": 7, "Upper": 8, "OLetter": 9, "Numeric": 10,
        "ATerm": 11, "STerm": 12, "Close": 13, "SContinue": 14,
    }
    wb = parse_ucd_ranges(ucd_dir / "WordBreakProperty.txt", wb_props)
    ep = parse_ucd_ranges(ucd_dir / "emoji-data.txt", {"Extended_Pictographic": 1})
    sb = parse_ucd_ranges(ucd_dir / "SentenceBreakProperty.txt", sb_props)
    incb_cons = parse_ucd_incb(ucd_dir / "DerivedCoreProperties.txt", "Consonant")
    incb_link = parse_ucd_incb(ucd_dir / "DerivedCoreProperties.txt", "Linker")

    b_wb = pack_ranges(wb)
    b_ep = pack_ranges(ep)
    b_sb = pack_ranges(sb)
    buf = bytearray()
    for part in (b_wb, b_ep, b_sb):
        buf.extend(struct.pack("<I", len(part)))
        buf.extend(part)
    meta = {
        "wb_ranges": len(wb),
        "ep_ranges": len(ep),
        "sb_ranges": len(sb),
        "incb_cons": incb_cons,
        "incb_link": [lo for lo, _ in incb_link],
    }
    return bytes(buf), meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cldr", required=True, help="Path to cldr-48.2.0/cldr-json")
    ap.add_argument("--tzdata", required=True, help="Path to extracted IANA tzdata2026a")
    ap.add_argument("--ucd", required=True, help="Path to UCD 17.0.0 directory")
    ap.add_argument("--out", required=True, help="Output src/ directory")
    args = ap.parse_args()

    out_dir = pathlib.Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    tz_raw, tz_meta = build_tz_blob(pathlib.Path(args.tzdata))
    tz_r, tz_b = write_blob_blood(out_dir / "data_tz.blood", "IANA tzdata2026a deduplicated RFC 8536 TZif v2 blobs", "TZ_DATA", tz_raw)

    cldr_raw, cldr_meta = build_cldr_blob(pathlib.Path(args.cldr))
    cldr_r, cldr_b = write_blob_blood(out_dir / "data_cldr.blood", "Unicode CLDR 48.2.0 (bb334e8d6250) supplemental & locale tables", "CLDR_DATA", cldr_raw)

    seg_raw, seg_meta = build_seg_blob(pathlib.Path(args.ucd))
    seg_r, seg_b = write_blob_blood(out_dir / "data_seg.blood", "Unicode 17.0.0 UAX #29 Word & Sentence break tables", "SEG_DATA", seg_raw)
    cons_lo = ", ".join(f"0x{lo:X}u32" for lo, _ in seg_meta["incb_cons"])
    cons_hi = ", ".join(f"0x{hi:X}u32" for _, hi in seg_meta["incb_cons"])
    link_cps = ", ".join(f"0x{cp:X}u32" for cp in seg_meta["incb_link"])
    with (out_dir / "data_seg.blood").open("a", encoding="utf-8") as f:
        f.write(f"\npub const INCB_CONS_LO: [u32; {len(seg_meta['incb_cons'])}] = [{cons_lo}]\n")
        f.write(f"pub const INCB_CONS_HI: [u32; {len(seg_meta['incb_cons'])}] = [{cons_hi}]\n")
        f.write(f"pub const INCB_LINKERS: [u32; {len(seg_meta['incb_link'])}] = [{link_cps}]\n")
    seg_meta_out = {
        "wb_ranges": seg_meta["wb_ranges"],
        "ep_ranges": seg_meta["ep_ranges"],
        "sb_ranges": seg_meta["sb_ranges"],
        "incb_cons_ranges": len(seg_meta["incb_cons"]),
        "incb_linkers": len(seg_meta["incb_link"]),
    }

    report = {
        "tz": {**tz_meta, "raw_bytes": tz_r, "b85_bytes": tz_b, "sha256": sha256_file(out_dir / "data_tz.blood")},
        "cldr": {**cldr_meta, "raw_bytes": cldr_r, "b85_bytes": cldr_b, "sha256": sha256_file(out_dir / "data_cldr.blood")},
        "seg": {**seg_meta_out, "raw_bytes": seg_r, "b85_bytes": seg_b, "sha256": sha256_file(out_dir / "data_seg.blood")},
        "total_b85_bytes": tz_b + cldr_b + seg_b,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
