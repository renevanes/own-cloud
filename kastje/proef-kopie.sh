#!/bin/bash
# De proef met een kastje dat een kopie bewaart van een cloud die er al is, op een nagebootste computer van vijftien jaar oud: geen UEFI, geen SSE4.2, 2 GB geheugen,
# het systeem op een USB-stick en een vaste schijf waar Windows op staat. Wat er gebeurt staat in test/kastje/kopie.ts.
#   kastje/proef-kopie.sh <map met pc.img>          als root; met /dev/kvm duurt het een paar minuten, zonder een half uur
set -euo pipefail
UIT=$1; HIER="$(cd "$(dirname "$0")" && pwd)"; W="$UIT/kopie"; rm -rf "$W"; mkdir -p "$W/beelden"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Proef CA" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout "$W/ca.key" -out "$W/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=proef" -keyout "$W/cloud.key" -out "$W/cloud.csr" 2>/dev/null
openssl x509 -req -in "$W/cloud.csr" -CA "$W/ca.crt" -CAkey "$W/ca.key" -CAcreateserial -days 2 -extfile <(printf "subjectAltName=IP:10.0.2.2\nauthorityKeyIdentifier=keyid\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n") -out "$W/cloud.crt" 2>/dev/null
cp --sparse=always "$UIT/pc.img" "$W/stick.img"; CA="$W/ca.crt" "$HIER/proefklaar.sh" "$W/stick.img" 1 10.0.2.2:5000; truncate -s 8G "$W/stick.img"
# De vaste schijf: één deel met de naam Windows erop.
truncate -s 20G "$W/schijf.img"; echo 'type=7' | sfdisk -q "$W/schijf.img"; L=$(losetup -fP --show "$W/schijf.img"); udevadm settle || true; mkfs.exfat -L Windows "${L}p1" >/dev/null; losetup -d "$L"
goed=0; (cd "$HIER/.." && W="$W" npx tsx test/kastje/kopie.ts) || goed=1
[ "$goed" = 0 ] || tail -c 3000 "$W/serieel.log" || true
exit $goed
