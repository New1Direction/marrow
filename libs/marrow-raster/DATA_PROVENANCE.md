# Data Provenance — `marrow-raster`

`marrow-raster` contains zero external datasets, lookup tables, or embedded binary blobs.
All rasterization, scanline coverage, Bézier flattening, stroke expansion, gradient interpolation,
Porter-Duff alpha compositing, and RFC 2083 PNG encoding algorithms are pure deterministic Blood code
using only Blood's standard library (`std.compress.deflate.deflate_zlib` for PNG `IDAT` compression).
