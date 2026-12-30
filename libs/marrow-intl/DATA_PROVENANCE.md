# Data Provenance — `marrow-intl`

All embedded locale, time zone, and Unicode segmentation tables in `libs/marrow-intl/src/data_*.blood` are deterministically generated offline from pinned upstream releases by [`gen/generate_data.py`](gen/generate_data.py). No data is fetched at runtime.

## Pinned Authoritative Inputs

| Dataset | Version / Ref | Source | Pinned SHA-256 / Commit | License |
|---|---|---|---|---|
| Unicode CLDR JSON | `48.2.0` | `https://github.com/unicode-org/cldr-json` | commit `bb334e8d6250c9363e957e131bf7e6d08ec72f91` | Unicode-3.0 |
| IANA Time Zone Database | `tzdata2026a` | `https://data.iana.org/time-zones/releases/tzdata2026a.tar.gz` | `77b541725937bb53bd92bd484c0b43bec8545e2d3431ee01f04ef8f2203ba2b7` | Public Domain |
| Unicode Character Database | `17.0.0` | `https://www.unicode.org/Public/17.0.0/ucd/` | See table below | Unicode-3.0 |

### Unicode 17.0.0 UCD File SHA-256 Checksums

- `auxiliary/WordBreakProperty.txt`: `72274cac1e6b919507db35655c3e175aa27274668a1ece95c28d2069f2ad9852`
- `auxiliary/SentenceBreakProperty.txt`: `871c0c985ad95125e25b302414065a10839d068970bceb383ecec138f22a0a18`
- `emoji/emoji-data.txt`: `2cb2bb9455cda83e8481541ecf5b6dfda66a3bb89efa3fa7c5297eccf607b72b`
- `DerivedCoreProperties.txt`: `24c7fed1195c482faaefd5c1e7eb821c5ee1fb6de07ecdbaa64b56a99da22c08`
- Conformance test files (offline verification only, never embedded):
  - `auxiliary/GraphemeBreakTest.txt`: `e2d134d2c52919bace503ebb6a551c1855fe1a1faec18478c78fff254a1793ec`
  - `auxiliary/WordBreakTest.txt`: `1de23a75f37904abc7d206239ee8d34f8fdf0fb4ab32a7174dfbabbde25419b2`
  - `auxiliary/SentenceBreakTest.txt`: `12cb47d028ded0c1cb8a28558f95479cbcd24559c46977015c82f3b50a1cc6e4`

## Deterministic Generated Outputs

| File | Contents | Uncompressed | Raw DEFLATE | Base85 `.rodata` | SHA-256 |
|---|---|---:|---:|---:|---|
| `src/data_tz.blood` | 597 IANA zones, 340 deduplicated RFC 8536 TZif v2 blobs (`zic -b slim`) | 187,594 B | 42,027 B | 52,534 B | `51ef37fa080d1c2b737e6d00ab2ff7700c32b4d1a111ed4f64b0834946d828b6` |
| `src/data_cldr.blood` | 82 locales, parent-diffed CLDR 48.2.0 supplemental + locale tables | 670,057 B | 122,393 B | 152,992 B | `6ab55dee6a3341a4af02fb45516b306e8477850b4665aad1c8cddc5a633648ab` |
| `src/data_seg.blood` | UCD 17.0.0 Word/Sentence/Emoji + InCB ranges | 11,434 B | 4,578 B | 5,723 B | `df4918dcf0f1730898b64453a81bd2da0611c70e82998266b8ffd3abaa320ea3` |

## Regeneration Command

```sh
python3 gen/generate_data.py \
  --cldr /path/to/cldr-48.2.0/cldr-json \
  --tzdata /path/to/iana/tzdata2026a \
  --ucd /path/to/ucd-17.0.0 \
  --out src
```

Re-running into a clean directory produces byte-identical outputs across all three generated files.
