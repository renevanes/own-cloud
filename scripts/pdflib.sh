#!/usr/bin/env bash
# Zet pdf-lib (de bijgehouden versie van Cantoo, MIT) in web/pdf: daarmee maken en wijzigen we pdf's in de browser.
# Nieuwe versie: pas VERSIE aan en draai dit script.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSIE=2.11.1
MAP=$(mktemp -d); trap 'rm -rf "$MAP"' EXIT
(cd "$MAP" && npm pack --silent "@cantoo/pdf-lib@$VERSIE" >/dev/null && tar xzf ./*.tgz)
sed '/^\/\/# sourceMappingURL=/d' "$MAP"/package/dist/pdf-lib.esm.min.js > web/pdf/pdf-lib.min.mjs
{ echo "@cantoo/pdf-lib $VERSIE"; echo; cat "$MAP"/package/LICENSE.md; } > web/pdf/PDF-LIB-LICENSE.txt
