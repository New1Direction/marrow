# marrow-raster

Pure-Blood (`caps: []`, zero FFI, zero native dependencies) deterministic CPU 2D software rasterizer and RFC 2083 PNG encoder targeting bounded offscreen RGBA surfaces.

## Color Space, Premultiplication & Rounding Specification

- **Pixel Buffer Format:** Tightly packed row-major 8-bit sRGB `R, G, B, A` bytes (`[u8]` of length `width * height * 4`), **unpremultiplied (straight alpha)** in memory for direct compatibility with HTML Canvas `ImageData` and PNG color type 6.
- **Blending Arithmetic:** All Porter-Duff compositing operations convert source and destination channels into premultiplied sRGB space, evaluate exact fractional Porter-Duff equations with **round-half-up** (`(v + 127) / 255` for integer paths, `(v + 0.5).floor()` for float paths), and unpremultiply back to straight 8-bit sRGB with round-half-up clamping to `[0, 255]`.
- **Memory Guard:** Surface creation enforces `1 <= width <= 16384`, `1 <= height <= 16384`, and `width * height * 4 <= 67,108,864` (64 MiB) **before allocating any pixel buffer**.

## Capabilities

- Paths: `move_to`, `line_to`, `quad_to`, `cubic_to`, `arc`, `ellipse`, `rect`, `round_rect`, `close`
- Fills: Non-Zero and Even-Odd winding rules with 4×4 subpixel scanline antialiasing (plus exact pixel-aligned fast path)
- Strokes: `line_width`, `Butt`/`Round`/`Square` caps, `Miter` (`miter_limit`)/`Round`/`Bevel` joins, dash arrays + dash offset
- Transforms: 2D affine matrix (`Affine2D`) + `save()` / `restore()` state and clip-mask stack
- Paints: solid RGBA, linear/radial/conic gradients with arbitrary sorted stops, and nearest/bilinear image patterns & `draw_image`
- Compositing: all 12 Porter-Duff operators (`source-over`, `copy`, `source-in`, `source-out`, `source-atop`, `destination-over`, `destination-in`, `destination-out`, `destination-atop`, `lighter`, `xor`, `clear`)
- TrueType quadratic glyph outline rasterization (consumes plain contour point structs compatible with `marrow_shape.GlyphOutline`)
- Bounded `get_image_data` / `put_image_data` pixel read/write and RFC 2083 PNG encoding (`encode_png`)

## Install

Install with `blood pkg add` (Blood `0.0.25+`):

```sh
blood pkg add github:New1Direction/marrow@v0.9.0 --path libs/marrow-raster --name marrow_raster
```

Or add `marrow_raster` directly to your project's `package.blood`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    caps: [.Stdio]
    deps: [
        Dep {
            name: "marrow_raster",
            source: .Git {
                url: "https://github.com/New1Direction/marrow.git",
                tag: "v0.9.0",
                path: "libs/marrow-raster",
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

## Usage

```blood
let cv: marrow_raster.Canvas = marrow_raster.Canvas.new(3, 3)?
cv.fill_rect(1.0, 1.0, 1.0, 1.0, marrow_raster.Paint.solid(marrow_raster.Rgba.rgba(255, 0, 0, 255)))
let png: Vec<u8> = marrow_raster.encode_png(cv.surface)
```
