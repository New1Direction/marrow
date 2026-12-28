/**
 * Deterministically builds a valid 179-byte WebAssembly MVP module exporting:
 *   - memory (min 1 page, max 4 pages)
 *   - fib(n: i32) -> i32 (iterative Fibonacci)
 *   - sum_bytes(ptr: i32, len: i32) -> i32 (sums bytes in linear memory, stores i32 result at offset 0, returns sum)
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildComputeWasm() {
  const leb = n => {
    const out = [];
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      out.push(b);
    } while (n);
    return out;
  };
  const sec = (id, body) => [id, ...leb(body.length), ...body];
  const str = s => [...leb(s.length), ...Buffer.from(s, 'utf8')];

  const typeSec = sec(1, [
    2,
    0x60, 1, 0x7f, 1, 0x7f,        // type 0: (i32) -> (i32)
    0x60, 2, 0x7f, 0x7f, 1, 0x7f   // type 1: (i32, i32) -> (i32)
  ]);
  const funcSec = sec(3, [2, 0, 1]);
  const memSec = sec(5, [1, 0x01, 1, 4]);
  const expSec = sec(7, [
    3,
    ...str('memory'), 0x02, 0,
    ...str('fib'), 0x00, 0,
    ...str('sum_bytes'), 0x00, 1
  ]);
  const fibBody = [
    1, 4, 0x7f,
    0x41, 0, 0x21, 1,
    0x41, 1, 0x21, 2,
    0x41, 0, 0x21, 3,
    0x02, 0x40,
      0x03, 0x40,
        0x20, 3, 0x20, 0, 0x4e,
        0x0d, 1,
        0x20, 1, 0x20, 2, 0x6a, 0x21, 4,
        0x20, 2, 0x21, 1,
        0x20, 4, 0x21, 2,
        0x20, 3, 0x41, 1, 0x6a, 0x21, 3,
        0x0c, 0,
      0x0b,
    0x0b,
    0x20, 1,
    0x0b
  ];
  const sumBody = [
    1, 2, 0x7f,
    0x41, 0, 0x21, 2,
    0x41, 0, 0x21, 3,
    0x02, 0x40,
      0x03, 0x40,
        0x20, 2, 0x20, 1, 0x4e,
        0x0d, 1,
        0x20, 3,
        0x20, 0, 0x20, 2, 0x6a,
        0x2d, 0, 0,
        0x6a, 0x21, 3,
        0x20, 2, 0x41, 1, 0x6a, 0x21, 2,
        0x0c, 0,
      0x0b,
    0x0b,
    0x41, 0, 0x20, 3, 0x36, 2, 0,
    0x20, 3,
    0x0b
  ];
  const codeSec = sec(10, [
    2,
    ...leb(fibBody.length), ...fibBody,
    ...leb(sumBody.length), ...sumBody
  ]);
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...typeSec, ...funcSec, ...memSec, ...expSec, ...codeSec
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(dirname(fileURLToPath(import.meta.url)), 'compute.wasm');
  const buf = buildComputeWasm();
  if (!WebAssembly.validate(buf)) throw new Error('Generated WASM failed validation');
  writeFileSync(out, buf);
  console.log(`Wrote ${out} (${buf.length} bytes)`);
}
