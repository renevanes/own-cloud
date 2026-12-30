#!/bin/bash
# De proef met het echte bestand voor het kastje: aanzetten in een nagebootste computer (pc) of in een eigen hokje op een ARM-machine (pi), en dan alles doen
# wat iemand thuis doet (test/kastje/proef.ts). Alleen voor GitHub Actions; als root.   kastje/proef.sh pi|pc <map met het bestand>
set -euo pipefail
SOORT=$1; UIT=$2; HIER="$(cd "$(dirname "$0")" && pwd)"; export BEELDEN="$UIT/beelden"; mkdir -p "$BEELDEN"; P="$UIT/$SOORT-proef.img"
cp --sparse=always "$UIT/$SOORT.img" "$P"
if [ "$SOORT" = pc ]; then
  "$HIER/proefklaar.sh" "$P" 1 10.0.2.2:5000; truncate -s 24G "$P" # een grotere schijf dan het bestand: het kastje hoort die zelf in gebruik te nemen
  USB="$UIT/usb.img"; truncate -s 9G "$USB"; echo 'type=7' | sfdisk -q "$USB"; L=$(losetup -fP --show "$USB"); udevadm settle; mkfs.exfat -L Reisschijf "${L}p1" >/dev/null; losetup -d "$L"
  export USB QMP="$UIT/qmp.sock" ADRES=https://127.0.0.1:8443
  qemu-system-x86_64 -machine q35,accel=kvm -cpu host -smp 4 -m 4096 -bios /usr/share/ovmf/OVMF.fd -display none -vga std -serial "file:$UIT/serieel.log" -qmp "unix:$QMP,server,nowait" \
    -drive "file=$P,format=raw,if=none,id=sys,cache=unsafe" -device ich9-ahci,id=sata -device ide-hd,drive=sys,bus=sata.0,bootindex=1 \
    -netdev user,id=net,hostfwd=tcp:127.0.0.1:8443-:443,hostfwd=tcp:127.0.0.1:8080-:80 -device e1000e,netdev=net \
    -device qemu-xhci,id=usb -drive "file=$USB,format=raw,if=none,id=usbdata" -device usb-storage,id=usbschijf,drive=usbdata,bus=usb.0 &
else
  # Zonder eigen netwerk, en zonder de regels van Docker: het hokje deelt het netwerk met deze machine, waar ook een Docker draait.
  "$HIER/proefklaar.sh" "$P" 2 localhost:5000 '{"bridge":"none","iptables":false,"ip6tables":false}'
  # Op een echt kaartje neemt het kastje zelf de hele ruimte in gebruik (ruimte.sh); in een hokje kan dat niet, dus doen we het hier.
  truncate -s 24G "$P"; growpart "$P" 2
  L=$(losetup -fP --show "$P"); udevadm settle; e2fsck -fy "${L}p2" >/dev/null || [ $? -le 2 ]; resize2fs "${L}p2"; M=$(mktemp -d); mount "${L}p2" "$M"; mount "${L}p1" "$M/boot/firmware"; export ADRES=https://127.0.0.1
  # Het netwerk is dat van deze machine: daar mag het hokje niets aan veranderen, en wachten op een eigen adres heeft geen zin.
  for d in NetworkManager NetworkManager-wait-online systemd-networkd systemd-networkd-wait-online; do ln -sf /dev/null "$M/etc/systemd/system/$d.service"; done
  # Wat het hokje op zijn scherm zet moet iemand lezen (read-only), anders blijft het bij het afsluiten hangen.
  # Bij een herstart stopt het hokje met code 133; dan zetten we het weer aan, zoals een echt kastje dat zelf doet.
  # Zijn poort 80 of 443 hier al bezet, dan kan de voordeur in het hokje niet open. Op een echt kastje draait er niets anders.
  BEZET=$(ss -Hltnp '( sport = :80 or sport = :443 )'); [ -z "$BEZET" ] || { echo "Al bezet op deze machine, dus eerst vrijmaken: $BEZET"; fuser -k 80/tcp 443/tcp || true; sleep 2; ss -Hltnp '( sport = :80 or sport = :443 )'; }
  hokje() { while :; do systemd-nspawn -q --keep-unit --boot -D "$M" --machine=kastje --capability=all --system-call-filter="add_key keyctl bpf" --bind=/dev/fuse --console=read-only --kill-signal=SIGRTMIN+3 >> "$UIT/serieel.log" 2>&1 || true; sleep 1; done; }
  hokje &
fi
BAAN=$!; trap 'kill $BAAN 2>/dev/null || true' EXIT
goed=0; (cd "$HIER/.." && npx tsx test/kastje/proef.ts) || goed=1
[ "$goed" = 0 ] || { tail -c 4000 "$UIT/serieel.log" || true; [ "$SOORT" = pc ] || { systemctl -M kastje kill --kill-whom=main -s RTMIN+1 systemd-journald || true; sleep 2; journalctl -D "$M/var/log/journal" --no-pager -u eigen-kastje -u docker -n 120; cat "$M/opt/eigen/web/wacht/stand.json"; echo; ss -ltnp; tail -qn 15 "$M"/var/lib/docker/containers/*/*.log "$M"/var/lib/docker/containers/*/local-logs/*.log | cut -c1-600; journalctl -D "$M/var/log/journal" --no-pager -n 400 | grep -v ' containerd\[' | tail -n 80; } || true; }
exit $goed
