#!/usr/bin/env bash
# Vóór een versie de nieuwste wordt: installeren de servers die er al zijn hem ook? Daarvoor kijkt de versie die nu uit is ernaar, en de nieuwe
# zelf, elk in zijn eigen image. Zegt één van de twee nee, dan gaat de uitgave niet door: anders blijven alle clouds op de oude versie staan.
#   scripts/echt-nagaan.sh ghcr.io/renevanes 1.275 <map met annotaties.json, of -> <tag> [<tag> …]
set -euo pipefail
NAAM=$1; V=$2; MAP=$3; shift 3; HIER="$(cd "$(dirname "$0")" && pwd)"
ANNOTATIES=""; [ "$MAP" = - ] || ANNOTATIES=$(cat "$MAP/annotaties.json")
for TAG in "$@"; do
  "$HIER/nogeens.sh" docker pull -q "$NAAM/eigen-cloud:$TAG" > /dev/null
  UIT=$("$HIER/nogeens.sh" bash -c 'docker run --rm -i --entrypoint node "$1" --input-type=module - "$2" "$3" "$4" < "$5"' _ "$NAAM/eigen-cloud:$TAG" "$NAAM" "$V" "$ANNOTATIES" "$HIER/echt-nagaan.mjs") \
    || { echo "$UIT"; echo "::error::Eigen Cloud $TAG keurt versie $V niet goed. Servers met die versie zouden hem niet installeren, dus hij wordt niet uitgegeven (TRUST.md, 'Is een versie echt?')."; exit 1; }
  sed -E "s/^(::warning::)?/\1Eigen Cloud $TAG /" <<< "$UIT"
done
