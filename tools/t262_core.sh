#!/bin/sh
# The core subset: all of language/ except modules, and every built-in the engine provides.
root=${1:?usage: tools/t262_core.sh TEST262_ROOT}
cd "$(dirname "$0")/.." || exit 1
t=$root/test
lang=$(ls "$t/language" | grep -vE '^(expressions|statements|module-code|import|export)$' | sed 's#^#language/#')
deep=$(for g in Array Object String RegExp Function Promise Proxy; do echo "built-ins/$g/."; for d in "$t/built-ins/$g"/*/; do echo "built-ins/$g/$(basename "$d")"; done; done)
flat=$(for g in ArrayIteratorPrototype AsyncFunction AsyncGeneratorFunction AsyncGeneratorPrototype AsyncIteratorPrototype BigInt Boolean Date Error GeneratorFunction GeneratorPrototype Infinity JSON Map MapIteratorPrototype Math NaN NativeErrors Number Reflect RegExpStringIteratorPrototype Set SetIteratorPrototype StringIteratorPrototype Symbol WeakMap WeakSet decodeURI decodeURIComponent encodeURI encodeURIComponent eval global isFinite isNaN parseFloat parseInt undefined; do echo "built-ins/$g"; done)
# shellcheck disable=SC2086
exec tools/t262.sh "$root" language/expressions language/statements $lang $deep $flat
