#!/usr/bin/env bash
# Zet de pdf-lezer (PDF.js van Mozilla, Apache-2.0) in web/pdf. De Android-app heeft hem nodig: een WebView kan zelf geen
# pdf tonen. Nieuwe versie: pas VERSIE aan en draai dit script.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSIE=6.5.438
MAP=$(mktemp -d); trap 'rm -rf "$MAP"' EXIT
(cd "$MAP" && npm pack --silent "pdfjs-dist@$VERSIE" >/dev/null && tar xzf ./*.tgz)
mkdir -p web/pdf # aanvulling.js en worker.js zijn van onszelf, pdf-lib.min.mjs komt uit scripts/pdflib.sh: laat die staan
# "legacy" werkt ook op telefoons met een oudere WebView. De twee fallbacks zijn voor gescande pdf's (zonder WebAssembly, dat mag niet van onze CSP).
cp "$MAP"/package/legacy/build/pdf.min.mjs "$MAP"/package/legacy/build/pdf.worker.min.mjs web/pdf/
cp "$MAP"/package/wasm/{jbig2,openjpeg}_nowasm_fallback.js web/pdf/
cat "$MAP"/package/LICENSE "$MAP"/package/wasm/LICENSE_{JBIG2,PDFJS_JBIG2,OPENJPEG,PDFJS_OPENJPEG} > web/pdf/LICENSE.txt
echo "$VERSIE" > web/pdf/VERSIE.txt
