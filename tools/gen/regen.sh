#!/bin/sh
# Regenerates Blood sources from the specs beside this script.
cd "$(dirname "$0")/../.." || exit 1
for x in "core.spec lib_object 100" "core2.spec lib_core 200" "array.spec lib_array 600" "array2.spec lib_array_proto 610" "string.spec lib_string 700" "regexp.spec lib_regexp 1100" "date.spec lib_date 1200" "url.spec lib_url 1300" "json.spec lib_json 1400"; do set -- $x; python3 tools/gen/expand.py js/$2.blood $3 < tools/gen/$1 >/dev/null; done
