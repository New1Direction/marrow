#!/bin/sh
# Phase 9 Track 2 (`sitezero`) Gate:
# - RFC 7541 §4.2 SETTINGS_HEADER_TABLE_SIZE=0 dynamic table size update
# - HTTP/2 GOAWAY & pooled keep-alive transparent retry for GET/HEAD ONLY
#   (negative controls: 0 duplicate POST/PUT/PATCH/DELETE, max 1 retry cap)
# - Next-wave Web Platform APIs (CSSStyleDeclaration, style Symbol setter,
#   FrameWindow intrinsics + isolation, TextEncoderStream/TextDecoderStream,
#   IntersectionObserverEntry/ResizeObserverEntry/MutationRecord, FileList/DataTransfer,
#   Audio/HTMLMediaElement, ImageData & Headless Canvas 2D metrics)
# - Negative control: canvas_ui auto-escalation detection stays 100% intact
# - Smart concurrent soft_rss adaptive heap scaling (4-way concurrent heavy SPAs
#   complete with 0 halts; >=24 tabs clamps back to 32 MiB)
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 \
  -keyout "$d/key.pem" -out "$d/cert.pem" -subj /CN=localhost \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" 2>/dev/null
node tools/judge/sitezero.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
