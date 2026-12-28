#!/bin/sh
# Embeds dom/prelude.js and dom/intl.js as Blood constants, so the binary stays self-contained.
cd "$(dirname "$0")/.." || exit 1
{ printf '/// Generated from `prelude.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const PRELUDE: str = r##"'; cat dom/prelude.js; printf '"##\n'; } > dom/prelude.blood
{ printf '/// Generated from `intl.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const INTL_JS: str = r##"'; cat dom/intl.js; printf '"##\n'; } > dom/intl.blood
