#!/bin/sh
# Embeds dom/prelude.js, dom/intl.js, dom/extras.js, and dom/idb.js as Blood constants, so the binary stays self-contained.
cd "$(dirname "$0")/.." || exit 1
{ printf '/// Generated from `prelude.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const PRELUDE: str = r##"'; cat dom/prelude.js; printf '"##\n'; } > dom/prelude.blood
{ printf '/// Generated from `intl.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const INTL_JS: str = r##"'; cat dom/intl.js; printf '"##\n'; } > dom/intl.blood
{ printf '/// Generated from `extras.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const EXTRAS_JS: str = r##"'; cat dom/extras.js; printf '"##\n'; } > dom/extras.blood
{ printf '/// Generated from `idb.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const IDB_JS: str = r##"'; cat dom/idb.js; printf '"##\n'; } > dom/idb.blood
{ printf '/// Generated from `platform.js` by `tools/embed.sh`. Edit that file, not this one.\nnamespace marrow.dom\n\npub const PLATFORM_JS: str = r##"'; cat dom/platform.js; printf '"##\n'; } > dom/platform.blood
