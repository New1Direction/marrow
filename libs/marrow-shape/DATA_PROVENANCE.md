# Data Provenance — `marrow-shape`

All Unicode properties and built-in fallback ASCII metrics/outlines compiled into `src/data_shape.blood` are generated deterministically by `gen/generate_data.py` from pinned upstream sources.

## Pinned Upstream Datasets

1. **Unicode Character Database (UCD) 17.0.0**
   - Source: `https://www.unicode.org/Public/17.0.0/ucd/`
   - License: Unicode License v3 (see `THIRD_PARTY_NOTICES.md`)
   - Files used: `DerivedBidiClass.txt`, `BidiBrackets.txt`, `BidiMirroring.txt`, `Scripts.txt`, `ArabicShaping.txt`
   - Validation files (test-time only): `BidiCharacterTest.txt`, `BidiTest.txt`

2. **Noto Sans Regular & Noto Sans Mono Regular (Built-in ASCII Fallback Subset)**
   - Source: `https://github.com/notofonts/notofonts.github.io` @ `e0ddd89f2ace818daaa29029b6f19374b8ce4d77`
   - License: SIL Open Font License 1.1 (see `THIRD_PARTY_NOTICES.md`)
   - Files used: `NotoSans-Regular.ttf` (`sha256=478c558ea716...`), `NotoSansMono-Regular.ttf` (`sha256=db4d43374dca...`)
   - Compact built-in fallback embeds a valid minimal TrueType subset for ASCII `U+0020..U+007E` + `.notdef` (raw DEFLATE `~9 KiB`). Full multilingual fonts are passed at runtime as plain bytes via `Font.parse(bytes)`.

## Deterministic Regeneration

```sh
python3 gen/generate_data.py \
  --ucd /path/to/ucd-17.0.0 \
  --fonts /path/to/fonts \
  --out src/data_shape.blood
```

Running the generator twice produces byte-identical output.
