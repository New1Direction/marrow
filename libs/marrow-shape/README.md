# `marrow-shape` (`marrow_shape`)

Standalone, zero-dependency, **100% pure Blood** OpenType text shaping, Unicode UAX #9 BiDi, font fallback, line breaking, hit-testing, and TrueType outline extraction library.

## Features

- **Pure Blood (`caps: []`):** Zero FFI, zero `unsafe`, zero HarfBuzz/FreeType/CoreText dependencies.
- **Bounded OpenType Parser:** `head`, `hhea`, `maxp`, `OS/2`, `hmtx`, `cmap` (formats 0/4/6/12), `name`, `kern`, `GDEF`, `GSUB` (types 1–7), `GPOS` (types 1–9), `loca` & `glyf` (simple + composite outlines). Strictly rejects truncated, out-of-bounds, cyclic, or malformed fonts.
- **Unicode 17.0.0 UAX #9 BiDi:** Full paragraph/embedding/isolate/bracket/weak/neutral/implicit/reordering/mirroring algorithm.
- **Multi-Script Shaping:** Latin kerning & ligatures, combining diacritics, Arabic joining (`isol`/`init`/`medi`/`fina` + `rlig` + marks), Hebrew + digits, Devanagari `dev2` syllable reordering (Reph + pre-base `ि` + conjuncts), Thai `U+0E33` decomposition + tone marks, CJK, and Emoji ZWJ ligatures.
- **Explicit Font Fallback & Layout:** Explicit font chains returning resolved face metadata, line wrapping, caret hit-testing, and DOM range bounding boxes.

## Install

Install with `blood pkg add` (Blood `0.0.25+`):

```sh
blood pkg add github:New1Direction/marrow@v0.9.0 --path libs/marrow-shape --name marrow_shape
```

Or add `marrow_shape` directly to your project's `package.blood`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    caps: [.Stdio]
    deps: [
        Dep {
            name: "marrow_shape",
            source: .Git {
                url: "https://github.com/New1Direction/marrow.git",
                tag: "v0.9.0",
                path: "libs/marrow-shape",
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
let st: marrow_shape.ShapeStore = marrow_shape.ShapeStore.new()
let runs: Vec<marrow_shape.ShapedRun> = marrow_shape.shape_text(mut st, [], "Hello", 16.0, .Ltr, [])
```

## Build, Test, Example & Benchmark

```sh
blood check --all-errors
blood test
blood run marrow_shape_example.main
blood run --release marrow_shape_bench.main
```
