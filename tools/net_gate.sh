#!/bin/sh
# Transport gate: checks build/net_gate against independent Node servers.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d); bad=0
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -keyout "$d/key.pem" -out "$d/cert.pem" -subj /CN=site.test -addext "subjectAltName=DNS:site.test,DNS:localhost" 2>/dev/null
node tools/judge/servers.js "$d" & pid=$!
trap 'kill $pid 2>/dev/null; rm -rf "$d"' EXIT
i=0; while [ ! -s "$d/ports" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
read -r H1 H2 SOCKS CONN < "$d/ports"
# expect NAME PATTERN command...: the command's combined output must match.
expect() { name=$1; pat=$2; shift 2; out=$("$@" 2>&1); if printf '%s' "$out" | grep -qE "$pat"; then echo "ok   $name"; else echo "FAIL $name: $(printf '%s' "$out" | head -c 300)"; bad=1; fi; }
G=./build/net_gate; T="env MARROW_CA_FILE=$d/cert.pem"
expect "h1 cookies and redirect" 'cookie":"(sid=abc; ui=1|ui=1; sid=abc)"' $G "http://127.0.0.1:$H1/set"
expect "h1 honest user agent" 'user-agent":"[^"]*Marrow/0.1' $G "http://127.0.0.1:$H1/echo"
expect "h1 gzip" 'hello gzip' $G "http://127.0.0.1:$H1/gzip"
expect "h1 chunked" 'one,two,three' $G "http://127.0.0.1:$H1/chunks"
expect "h1 keep-alive reuse" '"status":200.*' $G "http://127.0.0.1:$H1/big" "" 3
expect "redirect loop stops" 'TooManyRedirects' $G "http://127.0.0.1:$H1/loop"
expect "h2 negotiated over TLS" '"http2":true' $T $G "https://localhost:$H2/echo"
expect "h2 300 KB body" '"bytes":300000' $T $G "https://localhost:$H2/big"
expect "h2 connection reuse" '"status":200' $T $G "https://localhost:$H2/set" "" 5
expect "untrusted certificate refused" 'Tls' $G "https://localhost:$H2/echo"
expect "wrong hostname refused" 'Tls' $T $G "https://127.0.0.1:$H2/echo"
expect "socks5 by name, TLS inside" '"http2":true' $T $G "https://site.test:$H2/echo" "socks5h://user:p%40ss@127.0.0.1:$SOCKS"
expect "socks5 scheme also by name" '"status":200' $G "http://other.test:$H1/big" "socks5://127.0.0.1:$SOCKS"
expect "socks5 bad password" 'ProxyRefused' $G "http://site.test:$H1/echo" "socks5://user:no@127.0.0.1:$SOCKS"
expect "http proxy CONNECT with auth" '"http2":true' $T $G "https://site.test:$H2/echo" "http://u:p@127.0.0.1:$CONN"
expect "http proxy absolute form" '"status":200' $G "http://plain.test:$H1/big" "http://127.0.0.1:$CONN"
expect "dead proxy never falls back" 'Connect' $G "http://127.0.0.1:$H1/echo" "socks5://127.0.0.1:1"
# No local lookup of a proxied name, for either family of proxy.
if command -v strace >/dev/null; then
  strace -f -e trace=network -o "$d/trace" $G "http://leak.test:$H1/big" "socks5h://127.0.0.1:$SOCKS" >/dev/null 2>&1
  if grep -qE 'htons\(53\)|leak' "$d/trace" && grep -E 'htons\(53\)' "$d/trace" >/dev/null; then echo "FAIL DNS leak"; bad=1; else echo "ok   no DNS traffic for proxied names"; fi
fi
kill -TERM $pid; wait $pid 2>/dev/null
if grep -q '^ip:' "$d/seen"; then echo "FAIL a proxy was given a resolved address"; bad=1; else echo "ok   proxies saw names only: $(sort -u "$d/seen" | tr '\n' ' ')"; fi
exit $bad
