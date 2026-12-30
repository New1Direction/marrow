# Third-Party Notices — `marrow-encoding`

## WHATWG Encoding Standard Data Tables

The label mappings (`encodings.json`) and pointer index tables (`index-*.txt`) compiled into `src/data_enc.blood` are derived from the WHATWG Encoding Standard:

- **Project:** WHATWG Encoding Standard
- **URL:** https://encoding.spec.whatwg.org/ / https://github.com/whatwg/encoding
- **Commit:** `12e5ae955f719d0cbb597547af9e1c68b28db923`
- **Copyright:** Copyright © WHATWG (Apple, Google, Mozilla, Microsoft)
- **License:** Creative Commons Attribution 4.0 International License (CC BY 4.0)
  https://creativecommons.org/licenses/by/4.0/

No upstream code is included; only factual encoding label and index data tables were transformed by `gen/generate_data.py` into compact read-only Blood arrays.
