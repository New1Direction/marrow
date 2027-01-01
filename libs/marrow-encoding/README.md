# `marrow-encoding` (`marrow_encoding`)

Standalone, zero-dependency, **100% pure Blood** implementation of the [WHATWG Encoding Standard](https://encoding.spec.whatwg.org/).

## Highlights

- **Pure Blood (`caps: []`):** Zero FFI, zero `unsafe`, zero external packages, zero runtime I/O or network calls.
- **Complete WHATWG Coverage:** All 40 standard encodings and 228 labels/aliases:
  - `UTF-8`, `UTF-16LE`, `UTF-16BE`
  - All 28 legacy single-byte encodings (`IBM866`, `ISO-8859-2..16`, `KOI8-R`, `KOI8-U`, `macintosh`, `windows-874`, `windows-1250..1258`, `x-mac-cyrillic`)
  - Legacy multi-byte: `GBK`, `gb18030` (including 4-byte `gb18030-ranges` & asymmetric PUA encoder), `Big5` (including HKSCS & 4 two-codepoint sequences), `EUC-JP` (`jis0208` + `jis0212`), `ISO-2022-JP` (full 6-state decoder & 3-state encoder), `Shift_JIS` (including Windows EUDC), `EUC-KR`
  - Miscellaneous: `replacement`, `x-user-defined`
- **True Streaming State Machines:** Arbitrary chunk splits, BOM handling (`ignoreBOM` & BOM sniff), fatal vs replacement error modes, `flush`, `reset`, and bounded output buffers with exact `read`/`written` counts.
- **Fast Paths & Lazy Tables:** Zero-allocation ASCII/valid-UTF-8 fast paths; compressed read-only tables (`~70.5 KiB`) inflated lazily per encoding family.
- **Web Integration Helpers:** `bom_sniff`, `parse_content_type_charset`, WHATWG HTML 1,024-byte `<meta charset>` prescan (`sniff_html_charset`), and `application/x-www-form-urlencoded` serialization with HTML `&#N;` fallback.

## Install

Install with `blood pkg add` (Blood `0.0.25+`):

```sh
blood pkg add github:New1Direction/marrow@v0.9.0 --path libs/marrow-encoding --name marrow_encoding
```

Or add `marrow_encoding` directly to your project's `package.blood`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    caps: [.Stdio]
    deps: [
        Dep {
            name: "marrow_encoding",
            source: .Git {
                url: "https://github.com/New1Direction/marrow.git",
                tag: "v0.9.0",
                path: "libs/marrow-encoding",
            },
            caps: [],
        }
    ]
}
```

Then lock, fetch, and run:

```sh
blood pkg lock && blood pkg fetch && blood run
```

## Quick Start

```blood
let cache: marrow_encoding.IndexCache = marrow_encoding.IndexCache.new()
let enc: marrow_encoding.Encoding = marrow_encoding.lookup_label("shift_jis") ?? .Utf8
let dec: marrow_encoding.Decoder = marrow_encoding.Decoder.new(enc, false, false)
let part1: str = dec.decode_to_str(mut cache, [0x93, 0xFA, 0x96], false) catch { _ => "" }
let part2: str = dec.decode_to_str(mut cache, [0x7B, 0x8C, 0xEA], true) catch { _ => "" }
// part1 + part2 == "日本語"
```

## Build, Test, Example & Benchmark

```sh
blood check --all-errors
blood test
blood run marrow_encoding_example.main
blood run --release marrow_encoding_bench.main
```

## Regenerating Data Tables

See [`DATA_PROVENANCE.md`](DATA_PROVENANCE.md).
