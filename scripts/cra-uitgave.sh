#!/usr/bin/env bash
# Maakt het technisch dossier van een uitgave (cra/LEESMIJ.md) en zet het als pdf bij de versie op GitHub, met dossier.json om de volgende keer mee te vergelijken.
# Draait als allerlaatste stap van ci.yml. Lukt er iets niet, dan is de versie gewoon uit; opnieuw kan met de hand.
#   V=1.360 GITHUB_REPOSITORY=… GITHUB_RUN_ID=… GITHUB_SHA=… GH_TOKEN=… scripts/cra-uitgave.sh [map]     met ALLEEN_MAKEN=1 wordt er niets geplaatst
set -euo pipefail
cd "$(dirname "$0")/.."
MAP=${1:-build/dossier}; mkdir -p "$MAP"
# Zonder uitslagen is het dossier nog steeds iets waard: het zegt dan zelf dat ze ontbreken.
node scripts/cra-uitslagen.mjs "$MAP" || echo "::warning::De uitslagen van de proeven konden niet in het dossier." >&2
CRA_VERSIE="$V" CRA_COMMIT="$GITHUB_SHA" node scripts/cra.mjs maak "$MAP" "$MAP/vorige.json" "$MAP/proeven.json"
DOSSIER="$MAP/Technisch-dossier-v$V.html"; mv "$MAP/technisch-dossier.html" "$DOSSIER"
CHROME=${CHROME:-$(command -v google-chrome || command -v chromium || true)}
if [ -n "$CHROME" ] && timeout 90 "$CHROME" --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf="$PWD/${DOSSIER%.html}.pdf" "file://$PWD/$DOSSIER" 2>/dev/null \
  && [ "$(head -c 5 "${DOSSIER%.html}.pdf")" = "%PDF-" ]; then DOSSIER="${DOSSIER%.html}.pdf"; else echo "::warning::Er kwam geen pdf; het dossier gaat mee als webpagina." >&2; fi
echo "Klaar: $DOSSIER"
[ -n "${ALLEEN_MAKEN:-}" ] || scripts/nogeens.sh gh release upload "v$V" "$DOSSIER" "$MAP/dossier.json" --clobber
