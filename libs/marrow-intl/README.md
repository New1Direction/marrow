# `marrow-intl` (`marrow_intl` v0.1.0)

Standalone, pure-Blood Unicode CLDR `48.2.0` / UTS 35 / IANA `tzdata2026a` / Unicode `17.0.0` / ECMA-402 locale engine.

- **100% pure Blood:** Zero FFI, zero C/C++ wrappers, zero `unsafe`, zero runtime network or filesystem I/O.
- **Lazy & shared:** Compressed `.rodata` tables inflate once on first API use via Blood's pure `std.compress.deflate.inflate_raw`; zero overhead before use.
- **Reuses tested Blood primitives:** Uses Blood's official `time.TimeZone` (`parse`, `offset_at`, `resolve_local`) for RFC 8536 TZif + POSIX TZ evaluation and `std.text.next_grapheme_bytes` (with a UAX #29 GB9c guard) for grapheme segmentation.
- **Zero Marrow dependency:** Imports only Blood's standard library and official `time` package.

## Install

Install with `blood pkg add` (Blood `0.0.25+`), then add the transitive `time` grant shown below to `package.blood`:

```sh
blood pkg add github:New1Direction/marrow@v0.9.0 --path libs/marrow-intl --name marrow_intl --caps Fs
```

Or add `marrow_intl` directly to your project's `package.blood`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    caps: [.Stdio, .Fs]
    deps: [
        Dep {
            name: "marrow_intl",
            source: .Git {
                url: "https://github.com/New1Direction/marrow.git",
                tag: "v0.9.0",
                path: "libs/marrow-intl",
            },
            caps: [.Fs],
        }
    ]
    grants: [
        // Blood 0.0.29+ (required by Blood Bank):
        Grant { via: ["marrow_intl", "time"], source: .Blood, caps: [.Fs] }
        // Blood 0.0.25–0.0.26: omit `source: .Blood`:
        // Grant { via: ["marrow_intl", "time"], caps: [.Fs] }
    ]
}
```

Then lock, fetch, and run:

```sh
blood pkg lock && blood pkg fetch && blood run
```

*(Note: `marrow_intl` itself performs zero filesystem I/O; the `.Fs` grant satisfies the transitive capability declaration of Blood's official `time` package.)*

## Public API Overview (`namespace marrow_intl`)

- **Store lifecycle:** `IntlStore.new()` (lazy, zero tables inflated until called; safe to share behind a `Mutex` across VMs/threads).
- **Locale & BCP 47 / UTS 35:** `parse_locale`, `canonicalize_locale`, `get_canonical_locales`, `maximize_locale`, `minimize_locale`, `resolve_locale`, `supported_locales_of`, `locale_text_info`, `locale_week_info`, `default_hour_cycle`, `supported_values_of`.
- **Time zones (`tzdata2026a`):** `canonicalize_timezone`, `is_valid_timezone`, `supported_timezones`, `timezone_offset_at`, `resolve_local_time`, `parse_offset_timezone`.
- **NumberFormat:** `resolve_number_format`, `format_number`, `format_number_to_parts`, `format_number_range`, `format_number_range_to_parts` (decimal, currency with symbol/narrowSymbol/code/name & accounting, percent, sanctioned units, compact short/long, scientific/engineering, Indian & locale grouping, rounding modes, signDisplay).
- **DateTimeFormat:** `resolve_datetime_format`, `format_datetime`, `format_datetime_to_parts`, `format_datetime_range`, `format_datetime_range_to_parts` (instant-specific DST offsets across all 597 IANA zones, CLDR skeletons, `dateStyle`/`timeStyle`, `h11`/`h12`/`h23`/`h24`, `timeZoneName` short/long/shortOffset/longOffset/shortGeneric/longGeneric).
- **PluralRules:** `select_plural`, `select_plural_operands`, `select_plural_range`, `plural_categories` (CLDR 48.2.0 cardinal, ordinal & range rules for all 82 embedded locales including Polish, Arabic, Russian, Welsh, etc.).
- **Collator:** `resolve_collator`, `compare_strings` (`usage`, `sensitivity`, `numeric`, `caseFirst`, `ignorePunctuation`, accent/diacritic folding).
- **RelativeTimeFormat / ListFormat / DisplayNames:** `resolve_relative_time`, `format_relative_time`, `format_relative_time_to_parts`, `resolve_list_format`, `format_list`, `format_list_to_parts`, `resolve_display_names`, `display_name_of`.
- **Segmenter (UAX #29 Unicode 17.0.0):** `segment_graphemes`, `segment_words`, `segment_sentences`, `segment`, `segment_containing` with exact UTF-16 code-unit indices. Verified **3,222 / 3,222 (100%)** against Unicode 17.0.0 `GraphemeBreakTest.txt` (766/766), `WordBreakTest.txt` (1,944/1,944), and `SentenceBreakTest.txt` (512/512).

## Supported Locales & Known Scope Limits

- **Embedded CLDR 48.2.0 locales (82):** `root`, `en` (and `en-001`, `en-AU`, `en-CA`, `en-GB`, `en-IN`, `en-NZ`, `en-SG`, `en-ZA`), `fr` (`fr-CA`, `fr-CH`, `fr-BE`), `de` (`de-AT`, `de-CH`), `es` (`es-419`, `es-AR`, `es-CO`, `es-MX`, `es-US`), `pt` (`pt-PT`), `it`, `nl`, `pl`, `ru`, `uk`, `cs`, `sk`, `hr`, `sr`, `bg`, `ro`, `hu`, `el`, `tr`, `sv`, `da`, `nb`, `nn`, `fi`, `is`, `et`, `lv`, `lt`, `ca`, `eu`, `gl`, `ga`, `cy`, `ar` (`ar-EG`, `ar-SA`), `he`, `fa`, `ur`, `hi`, `bn`, `ta`, `te`, `mr`, `gu`, `kn`, `ml`, `pa`, `th`, `vi`, `id`, `ms`, `fil`, `zh` (`zh-Hans`, `zh-Hant`, `zh-HK`, `zh-TW`), `ja`, `ko`, `sw`, `am`, `af`, `zu`. Unlisted tags negotiate cleanly via UTS 35 parent fallback to `root`.
- **Calendars:** `gregory`, `iso8601` (non-Gregorian calendars such as `hebrew`/`islamic`/`buddhist`/`japanese` are not yet embedded and fall back or report unsupported in `supportedValuesOf`).
- **Numbering systems:** `latn`, `arab`, `arabext`, `deva`, `beng`, `thai`, `hanidec` (digit transliteration).
- **Collation:** Base/accent/case/variant + numeric + punctuation collation; full UCA DUCET tailoring for every locale script is not embedded.

## Usage, Tests & Benchmarks

```sh
# Unit tests
blood check --all-errors
blood test

# Standalone example
cd examples/basic && blood run

# Standalone microbenchmark
cd bench && blood run

# Unicode 17.0.0 UAX #29 conformance verification
cd bench && blood run -- --ucd-dir /path/to/ucd-17.0.0
```

See [DATA_PROVENANCE.md](DATA_PROVENANCE.md) for dataset hashes and deterministic regeneration.
