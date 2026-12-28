#!/usr/bin/env bash
# Pakketten voor de tests op een GitHub-machine. Blijft een pakketserver hangen, dan stopt de poging en volgt een nieuwe;
# anders houdt één hangende download de hele uitgave tegen. GitHub-machines halen alles bij één server (die van Azure); is die
# traag, dan helpt opnieuw proberen bij dezelfde server niet, dus gaan de volgende pogingen naar de andere uit de lijst.
# De eerste poging krijgt weinig tijd: gewoon duurt de lijst hooguit 27 tellen en het ophalen 9 (183 keer gemeten, 28-12-2026), en
# wie op een trage server bleef wachten was 2 tot 4,5 minuut kwijt. Daarna is er ruim de tijd, voor als alle servers traag zijn.
# Ophalen en installeren gaan apart, zodat de korte tijd nooit een installatie halverwege afbreekt.
set -uo pipefail
OPT=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=60)
binnen() { sudo timeout -k 10 "$1" apt-get "${OPT[@]}" "${@:2}"; }
LIJST=30 OPHALEN=30
for poging in 1 2 3; do
  sudo dpkg --configure -a
  binnen "$LIJST" update \
    && binnen "$OPHALEN" install -y --no-install-recommends --download-only "$@" \
    && binnen 180 install -y --no-install-recommends "$@" && exit 0
  echo "::warning::Pakketten installeren lukte niet (poging $poging)."
  LIJST=90 OPHALEN=180
  SERVERS="${APT_SERVERS:-/etc/apt/apt-mirrors.txt}"
  if grep -qsv 'azure\.' "$SERVERS" && grep -qs 'azure\.' "$SERVERS"; then sudo sed -i '/azure\./d' "$SERVERS"; fi
  sleep 5
done
exit 1
