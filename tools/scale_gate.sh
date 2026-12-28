#!/bin/sh
# Gate 4: the 10,000-profile benchmark. Writes build/scale_report.json.
cd "$(dirname "$0")/.." || exit 1
r=build/react
if [ ! -s $r/react-dom.production.min.js ]; then
  mkdir -p $r && for p in react react-dom; do (cd $r && t=$(npm pack $p@18.3.1 --silent) && tar -xzf "$t" --strip-components=2 package/umd/$p.production.min.js && rm "$t") || exit 1; done
fi
d=$(mktemp -d); trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -keyout "$d/key.pem" -out "$d/cert.pem" -subj /CN=localhost -addext subjectAltName=DNS:localhost 2>/dev/null
node tools/judge/scale.js "$d" $r
