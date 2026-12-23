#!/usr/bin/env bash
# Pakketten voor de tests op een GitHub-machine. Blijft een pakketserver hangen, dan stopt de poging en volgt een nieuwe;
# anders houdt één hangende download de hele uitgave tegen. GitHub-machines halen alles bij één server (die van Azure); is die
# traag, dan helpt opnieuw proberen bij dezelfde server niet, dus gaan de volgende pogingen naar de andere uit de lijst.
set -uo pipefail
OPT=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=60)
for poging in 1 2 3; do
  sudo dpkg --configure -a
  sudo timeout -k 10 90 apt-get "${OPT[@]}" update \
    && sudo timeout -k 10 180 apt-get "${OPT[@]}" install -y --no-install-recommends "$@" && exit 0
  echo "::warning::Pakketten installeren lukte niet (poging $poging)."
  SERVERS="${APT_SERVERS:-/etc/apt/apt-mirrors.txt}"
  if grep -qsv 'azure\.' "$SERVERS" && grep -qs 'azure\.' "$SERVERS"; then sudo sed -i '/azure\./d' "$SERVERS"; fi
  sleep 5
done
exit 1
