#!/usr/bin/env bash
# Beschrijf je wijziging voor het wijzigingslog (dat ziet de gebruiker in de app bij "Wat is er nieuw").
#   scripts/wijziging.sh "Wat de gebruiker nu kan of wat beter is" ["nog een regel" ...]
#   scripts/wijziging.sh "Bij Profiel zie je wat je zelf anders koos." --plek "#instellingen/profiel"
#   MAJOR=1 scripts/wijziging.sh ...     → de volgende versie wordt een hoofdversie (1.9 → 2.0)
# --plek hoort bij de zin ervoor en noemt het scherm zoals de app het opent. De zin zelf blijft gewone taal.
# Zonder plek blijft de zin gewoon in de geschiedenis staan. Oude beschrijvingen zonder plek blijven werken.
# Maakt een eigen bestand in wijzigingen/ (geen botsingen als meerdere agents tegelijk werken). Het versienummer
# kies je niet zelf: dat doet scripts/publish.sh (of de CI bij het samenvoegen van een pull request).
# Schrijf de regels voor Rene: Nederlands, zonder technische termen.
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || { echo "Geef minstens één regel voor het wijzigingslog"; exit 1; }

regels=()
zinnen=0
wachtzin=0
wacht=""
for arg in "$@"; do
  if [ -n "$wacht" ]; then
    [[ "$arg" =~ ^#[A-Za-z0-9][A-Za-z0-9/_.-]{0,78}$ ]] || { echo "De plek is een scherm, bijvoorbeeld #instellingen/profiel"; exit 1; }
    regels+=("# plek $arg")
    wacht=""
    continue
  fi
  if [ "$arg" = "--plek" ]; then
    [ "$wachtzin" = 1 ] || { echo "Zet --plek na de zin die erbij hoort"; exit 1; }
    wacht=1
    wachtzin=0
    continue
  fi
  regels+=("$arg")
  zinnen=$((zinnen + 1))
  wachtzin=1
done
[ -z "$wacht" ] || { echo "Na --plek hoort het scherm, bijvoorbeeld #instellingen/profiel"; exit 1; }
[ "$zinnen" -gt 0 ] || { echo "Geef minstens één regel voor het wijzigingslog"; exit 1; }

mkdir -p wijzigingen
WHO=$(printf '%s' "${AGENT_NAME:-${USER:-iemand}}" | tr -c 'a-zA-Z0-9' '-' | cut -c1-20)
F="wijzigingen/$(date -u +%Y%m%d-%H%M%S)-$WHO-$RANDOM.txt"
{ [ "${MAJOR:-0}" = 1 ] && echo "!major"; printf '%s\n' "${regels[@]}"; } > "$F"
echo "Beschreven in $F. Publiceren: scripts/publish.sh"
