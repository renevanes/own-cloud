#!/usr/bin/env bash
# Pakketten voor de tests op een GitHub-machine. Blijft een pakketserver hangen, dan stopt de poging en volgt een nieuwe;
# anders houdt één hangende download de hele uitgave tegen.
set -uo pipefail
OPT=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=60)
for poging in 1 2 3; do
  sudo dpkg --configure -a
  sudo timeout -k 10 90 apt-get "${OPT[@]}" update \
    && sudo timeout -k 10 180 apt-get "${OPT[@]}" install -y --no-install-recommends "$@" && exit 0
  echo "::warning::Pakketten installeren lukte niet (poging $poging)."
  sleep 5
done
exit 1
