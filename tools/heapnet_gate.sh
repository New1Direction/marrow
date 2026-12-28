#!/bin/sh
# Phase 8 Track 1 gate: adaptive per-tab JS heap, transient compile/GC relief,
# bounded per-subresource fetch deadlines, and pure-Blood RFC 7932 Brotli (br)
# over HTTP/1.1 and HTTP/2.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 \
  -keyout "$d/key.pem" -out "$d/cert.pem" -subj /CN=localhost \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" 2>/dev/null
node tools/judge/heapnet.js "$d"
