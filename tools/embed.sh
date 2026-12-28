#!/bin/sh
# Embeds dom/prelude.js as a Blood constant, so the binary stays self-contained.
cd "$(dirname "$0")/.." || exit 1
{ printf '/// Generated from `prelude.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const PRELUDE: str = r##"'; cat dom/prelude.js; printf '"##\n'; } > dom/prelude.blood
