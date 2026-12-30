# Data Provenance — `marrow-encoding`

All encoding labels and pointer-to-codepoint tables compiled into `src/data_enc.blood` are generated deterministically by `gen/generate_data.py` from the pinned upstream WHATWG Encoding Standard repository.

## Pinned Upstream Dataset

- **Source:** [WHATWG Encoding Standard](https://github.com/whatwg/encoding) (`https://encoding.spec.whatwg.org/`)
- **Pinned Git Commit:** `12e5ae955f719d0cbb597547af9e1c68b28db923`
- **License:** Creative Commons Attribution 4.0 International (CC BY 4.0) — see `THIRD_PARTY_NOTICES.md`
- **Inputs Used:**
  - `encodings.json` (all 40 encodings and 228 standard labels)
  - 27 single-byte index tables (`index-ibm866.txt` .. `index-x-mac-cyrillic.txt`)
  - 6 multi-byte/katakana index tables (`index-gb18030.txt`, `index-big5.txt`, `index-jis0208.txt`, `index-jis0212.txt`, `index-euc-kr.txt`, `index-iso-2022-jp-katakana.txt`)
  - `index-gb18030-ranges.txt` (207 four-byte GB18030 range anchors)

## Deterministic Regeneration

```sh
python3 gen/generate_data.py \
  --whatwg /path/to/whatwg-encoding \
  --out src/data_enc.blood
```

Running the generator twice against the pinned commit produces byte-identical output (verified by `diff` and SHA-256).

## Storage & Runtime Cost

- Tables are encoded with deterministic delta-varint packing and raw DEFLATE (`level=9, wbits=-15, memLevel=9`), embedded directly as read-only `[u8; N]` arrays (`~70.5 KiB` total).
- Zero tables are decompressed on initialization. Each table is inflated lazily on first use of an encoding that requires it and cached inside `IndexCache`.
