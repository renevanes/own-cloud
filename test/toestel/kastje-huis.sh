#!/bin/bash
# Een huis voor de proef met de app en een kastje (test/toestel/kastje.ts): één netwerk met een router die adressen uitdeelt, waar de telefoon op de wifi en het
# kastje aan de kabel zitten. De twee clouds staan erbuiten, op adressen die voor de telefoon en het kastje gewoon internet zijn. Als root:
#   test/toestel/kastje-huis.sh netwerk <map> <gebruiker>
#   test/toestel/kastje-huis.sh kastje <map met pc.img> <gebruiker>
set -euo pipefail
W=$2/huis; mkdir -p "$W"
if [ "$1" = netwerk ]; then
  ip link add br-thuis type bridge mcast_snooping 0; ip addr add 192.168.77.1/24 dev br-thuis; ip link set br-thuis up
  for t in tap-tel tap-kastje; do ip tuntap add "$t" mode tap user "$3"; ip link set "$t" master br-thuis up; done
  # De nagebootste wifi laat pakketten van meer dan 1480 bytes stilletjes vallen. De router vraagt daarom om 1400, en niemand plakt ze onderweg aan elkaar.
  for t in br-thuis tap-tel; do ethtool -K "$t" tx off sg off tso off gso off gro off >/dev/null; done
  ip link add internet type bridge; ip link set internet up; for n in 10 11; do ip addr add "198.51.100.$n/32" dev internet; done
  printf '198.51.100.10 cloud.proef.test\n198.51.100.11 anders.proef.test\n' >> /etc/hosts
  sysctl -qw net.ipv4.ip_forward=1 net.ipv4.ip_unprivileged_port_start=443
  iptables -I FORWARD -i br-thuis -j ACCEPT; iptables -I FORWARD -o br-thuis -j ACCEPT; iptables -t nat -A POSTROUTING -s 192.168.77.0/24 ! -o br-thuis -j MASQUERADE
  dnsmasq --conf-file=/dev/null --interface=br-thuis --bind-interfaces --except-interface=lo --dhcp-range=192.168.77.50,192.168.77.99,2h --dhcp-option-force=26,1400 --dhcp-leasefile="$W/adressen" \
    --address=/cloud.proef.test/198.51.100.10 --address=/anders.proef.test/198.51.100.11 --no-resolv --server=8.8.8.8 --log-queries --log-facility="$W/router.log"
  # Een eigen uitgever van certificaten. De clouds krijgen een certificaat van hem; het andere apparaat uit de proef maakt er zelf een, net als een kastje.
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Proef CA" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout "$W/ca.key" -out "$W/ca.crt" 2>/dev/null
  for h in cloud anders; do
    openssl req -newkey rsa:2048 -nodes -subj "/CN=$h.proef.test" -keyout "$W/$h.key" -out "$W/$h.csr" 2>/dev/null
    openssl x509 -req -in "$W/$h.csr" -CA "$W/ca.crt" -CAkey "$W/ca.key" -CAcreateserial -days 2 -extfile <(printf "subjectAltName=DNS:%s.proef.test\nauthorityKeyIdentifier=keyid\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n" "$h") -out "$W/$h.crt" 2>/dev/null
  done
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj "/CN=eigencloud.local" -keyout "$W/vreemd.key" -out "$W/vreemd.crt" 2>/dev/null
else
  # Het bestand zoals iemand het ophaalt, met alleen de uitgever van hierboven erbij: een echt kastje kent alleen de gewone.
  cp --sparse=always "$2/pc.img" "$W/stick.img"; L=$(losetup -fP --show "$W/stick.img"); udevadm settle || true; M=$(mktemp -d); mount "${L}p1" "$M"
  cp "$W/ca.crt" "$M/usr/local/share/ca-certificates/proef.crt"; chroot "$M" update-ca-certificates >/dev/null 2>&1; umount "$M"; losetup -d "$L"; rmdir "$M"; truncate -s 8G "$W/stick.img"
  truncate -s 20G "$W/schijf.img"; echo 'type=7' | sfdisk -q "$W/schijf.img"; L=$(losetup -fP --show "$W/schijf.img"); udevadm settle || true; mkfs.exfat -L Windows "${L}p1" >/dev/null; losetup -d "$L"
fi
chown -R "$3" "$W"
