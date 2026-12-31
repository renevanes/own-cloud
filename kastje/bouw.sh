#!/bin/bash
# Maakt het kant-en-klare bestand voor een kastje thuis (kastje/LEESMIJ.md): een kaartje voor een Raspberry Pi ("pi") of een schijf voor een kleine
# computer ("pc"). Draait als root, op een machine met dezelfde soort processor. In GitHub Actions: .github/workflows/kastje.yml.
#
#   kastje/bouw.sh pi|pc <map voor het resultaat> <versie>
#
# De basis komt van Raspberry Pi en Debian zelf, met hun eigen controlegetal. Er zitten geen sleutels, wachtwoorden of accounts in: die maakt elk kastje
# zelf, de eerste keer dat het aangaat. Niemand kan erop inloggen, ook niet met een toetsenbord eraan.
set -euo pipefail
SOORT=$1; UIT=$2; VERSIE=$3; HIER="$(cd "$(dirname "$0")" && pwd)"; REPO="$(dirname "$HIER")"
BEELD="$UIT/$SOORT.img"; R="$UIT/$SOORT.root"; mkdir -p "$UIT" "$R"
haal() { curl -fsSL --retry 5 --retry-delay 5 "$@"; }

# ───────── De basis ophalen en nakijken ─────────
if [ "$SOORT" = pi ]; then
  read -r URL SHA < <(haal https://downloads.raspberrypi.com/os_list_imagingutility_v4.json | python3 -I -c '
import json, sys
def alle(l):
    for x in l:
        yield x
        yield from alle(x.get("subitems") or [])
x = next(x for x in alle(json.load(sys.stdin)["os_list"]) if x.get("name") == "Raspberry Pi OS Lite (64-bit)")
print(x["url"], x["extract_sha256"])')
  case "$URL" in https://downloads.raspberrypi.com/*) ;; *) echo "onverwacht adres: $URL" >&2; exit 1;; esac
  haal "$URL" | xz -dc > "$BEELD"; echo "$SHA  $BEELD" | sha256sum -c -
  WORTEL=2; START=1; STARTMAP=/boot/firmware
else
  B=https://cloud.debian.org/images/cloud/trixie/latest; N=debian-13-nocloud-amd64.tar.xz; URL=$B/$N
  haal "$URL" -o "$UIT/$N"; haal "$B/SHA512SUMS" | grep " $N\$" | (cd "$UIT" && sha512sum -c -)
  tar -xJf "$UIT/$N" -O disk.raw > "$BEELD"; rm "$UIT/$N"
  WORTEL=1; START=15; STARTMAP=/boot/efi
fi
echo "basis: $URL"

# ───────── Openmaken, met wat ruimte erbij ─────────
truncate -s +2G "$BEELD"; growpart "$BEELD" "$WORTEL"
LUS=$(losetup -fP --show "$BEELD"); udevadm settle || true
klaar() { set +e; for m in proc sys dev/pts dev run; do umount -l "$R/$m" 2>/dev/null; done; umount -R "$R" 2>/dev/null; losetup -d "$LUS" 2>/dev/null; }
trap klaar EXIT
e2fsck -fy "${LUS}p$WORTEL" >/dev/null || [ $? -le 2 ]; resize2fs "${LUS}p$WORTEL"
mount "${LUS}p$WORTEL" "$R"; mkdir -p "$R$STARTMAP"; mount "${LUS}p$START" "$R$STARTMAP"
mount -t proc proc "$R/proc"; mount -t sysfs sys "$R/sys"; mount --bind /dev "$R/dev"; mount --bind /dev/pts "$R/dev/pts"; mount -t tmpfs run "$R/run"
rm -f "$R/etc/resolv.conf.kastje"; [ ! -e "$R/etc/resolv.conf" ] && [ ! -L "$R/etc/resolv.conf" ] || mv "$R/etc/resolv.conf" "$R/etc/resolv.conf.kastje"
cp -L /etc/resolv.conf "$R/etc/resolv.conf"
printf '#!/bin/sh\nexit 101\n' > "$R/usr/sbin/policy-rc.d"; chmod 755 "$R/usr/sbin/policy-rc.d" # niets starten tijdens het bouwen

# ───────── Wat er in moet ─────────
mkdir -p "$R/opt/eigen"; cp -r "$HIER/host" "$R/opt/eigen/host"; chown -R root:root "$R/opt/eigen"; echo "$VERSIE" > "$R/opt/eigen/kastje-versie"
(cd "$REPO" && npx tsx -e 'import { hostLock } from "./src/cluster/cloudinit.ts"; console.log(hostLock())') > "$R/root/slot.sh"
CADDY=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["caddy"])' "$HIER/host/beelden.json")
docker pull -q "$CADDY"; docker save "$CADDY" -o "$R/opt/eigen/caddy.tar"
cat > "$R/root/inrichten.sh" <<'BINNEN'
#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8
SOORT=$1
[ "$SOORT" = pi ] || sed -i -E 's/^(Components: ).*/\1main contrib non-free-firmware/' /etc/apt/sources.list.d/*.sources
apt-get update -q
apt-get install -yq --no-install-recommends ca-certificates curl
install -m 0755 -d /etc/apt/keyrings; curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc; chmod a+r /etc/apt/keyrings/docker.asc
printf 'Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: trixie\nComponents: stable\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/docker.asc\n' "$(dpkg --print-architecture)" > /etc/apt/sources.list.d/docker.sources
apt-get update -q
apt-get full-upgrade -yq
# exfatprogs en ntfs-3g: om te zien wat er op een aangesloten schijf staat; aankoppelen doet de kernel zelf.
apt-get install -yq --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin avahi-daemon qrencode nftables openssl unattended-upgrades python3 e2fsprogs cloud-guest-utils util-linux udev systemd-timesyncd exfatprogs fdisk dosfstools gdisk smartmontools
systemctl mask smartmontools.service smartd.service 2>/dev/null || true # het kastje kijkt zelf of een schijf stukgaat, en vertelt het de cloud (schijf.py)
[ "$SOORT" = pi ] || apt-get install -yq --no-install-recommends linux-image-amd64 grub-pc-bin grub-efi-amd64-bin efibootmgr firmware-realtek firmware-misc-nonfree intel-microcode amd64-microcode

# De server zelf dichtzetten, net als een server bij een aanbieder (hostLock in src/cluster/cloudinit.ts). Er is hier geen SSH-sleutel, dus SSH gaat uit.
rm -rf /root/.ssh; bash /root/slot.sh || true
cat /etc/docker/daemon.json >/dev/null
sed -i 's/{ "origin=Docker"; }/{ "origin=Docker"; "origin=Raspberry Pi Foundation"; }/' /etc/apt/apt.conf.d/52eigen
systemctl mask ssh.service ssh.socket sshd.service 2>/dev/null || true
passwd -l root; usermod -s /usr/sbin/nologin root
for g in $(awk -F: '$3 >= 1000 && $3 < 60000 { print $1 }' /etc/passwd); do userdel -rf "$g" 2>/dev/null || true; done
# Geen inlogscherm op het beeldscherm: daar staat hoe je bij je cloud komt (kastje.py).
systemctl mask getty@tty1.service serial-getty@ttyS0.service serial-getty@ttyAMA0.service serial-getty@ttyAMA10.service console-getty.service userconfig.service 2>/dev/null || true
rm -rf /etc/systemd/system/getty@tty1.service.d /etc/systemd/system/serial-getty@*.service.d
# Het lettertype van de kernel zelf op dat scherm. De code om te scannen bestaat uit halve blokjes, en die ontbreken in de lettertypes van console-setup.
mkdir -p /etc/udev/rules.d; ln -sf /dev/null /etc/udev/rules.d/90-console-setup.rules; systemctl mask console-setup.service 2>/dev/null || true
if [ -f /etc/default/console-setup ]; then
  sed -i -E 's/^ *(FONTFACE|FONTSIZE)=.*/\1=""/' /etc/default/console-setup; rm -f /etc/console-setup/cached_setup_font.sh; update-initramfs -u -k all
fi
for I in /boot/initrd.img-*; do if lsinitramfs "$I" | grep '\.psf'; then echo "$I zet een ander lettertype op het scherm" >&2; exit 1; fi; done
mkdir -p /etc/systemd/logind.conf.d /etc/systemd/journald.conf.d
printf '[Login]\nNAutoVTs=0\nReserveVT=0\nHandlePowerKey=poweroff\n' > /etc/systemd/logind.conf.d/eigen.conf
printf '[Journal]\nStorage=persistent\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/eigen.conf
# Alleen dit kastje richt zichzelf in, niet een bestand dat iemand op het kaartje zet.
[ ! -d /etc/cloud ] || touch /etc/cloud/cloud-init.disabled
echo eigencloud > /etc/hostname; sed -i '/^127\.0\.1\.1/d' /etc/hosts; printf '127.0.1.1\teigencloud\n' >> /etc/hosts
ln -sf /usr/share/zoneinfo/Europe/Amsterdam /etc/localtime; echo Europe/Amsterdam > /etc/timezone
sed -i -E 's/^#?(use-ipv6=).*/\1no/; s/^#?(deny-interfaces=).*/\1docker0/' /etc/avahi/avahi-daemon.conf

install -m 644 /opt/eigen/host/systemd/* /etc/systemd/system/
for U in /opt/eigen/host/systemd/*; do systemctl enable "$(basename "$U")" 2>/dev/null || true; done
# Docker wacht op het netwerk. Twee poorten met één kabel, of even geen router: niet langer dan 20 seconden.
for D in systemd-networkd-wait-online NetworkManager-wait-online; do mkdir -p "/etc/systemd/system/$D.service.d"; done
printf '[Service]\nExecStart=\nExecStart=/usr/lib/systemd/systemd-networkd-wait-online --any --timeout=20\n' > /etc/systemd/system/systemd-networkd-wait-online.service.d/eigen.conf
printf '[Service]\nEnvironment=NM_ONLINE_TIMEOUT=20\n' > /etc/systemd/system/NetworkManager-wait-online.service.d/eigen.conf
systemctl enable docker.service avahi-daemon.service systemd-timesyncd.service

if [ "$SOORT" = pi ]; then
  # De kernel met gewone blokken van 4 kB: niet elk programma in je cloud kan tegen de 16 kB van een Pi 5.
  printf '\n# Eigen Cloud\n[pi5]\nkernel=kernel8.img\n[all]\ndisable_splash=1\n' >> /boot/firmware/config.txt
  sed -i -E '1s/$/ quiet loglevel=3 vt.global_cursor_default=0/' /boot/firmware/cmdline.txt
  # De inlogvraag bij de eerste start hoort bij een computer, niet bij een kastje.
  rm -f /boot/firmware/user-data /boot/firmware/network-config /boot/firmware/meta-data /boot/firmware/userconf.txt /boot/firmware/ssh
else
  mkdir -p /etc/default/grub.d
  printf 'GRUB_TIMEOUT=1\nGRUB_CMDLINE_LINUX="console=tty0"\nGRUB_CMDLINE_LINUX_DEFAULT="quiet loglevel=3 vt.global_cursor_default=0"\nGRUB_TERMINAL=console\n' > /etc/default/grub.d/99_eigen.cfg
  apt-get purge -yq 'linux-image-*cloud*' 2>/dev/null || true
  update-grub
  # Elke netwerkpoort die er is, met een adres van je router.
  if [ -d /etc/systemd/network ] && systemctl is-enabled systemd-networkd >/dev/null 2>&1; then printf '[Match]\nType=ether\nKind=!*\n[Network]\nDHCP=yes\n' > /etc/systemd/network/50-eigen.network; fi
fi

# ───────── Wat van dit ene kastje zou zijn, hoort er niet in ─────────
apt-get clean; rm -rf /var/lib/apt/lists/* /var/cache/man/* /var/log/journal/* /var/lib/docker/* /root/.cache /root/inrichten.sh /root/slot.sh /tmp/* /var/tmp/*
find /var/log -type f -exec truncate -s 0 {} +
rm -f /etc/ssh/ssh_host_* /var/lib/systemd/random-seed /var/lib/dbus/machine-id /var/lib/systemd/credential.secret; : > /etc/machine-id
[ ! -e /opt/eigen/web ] && [ ! -e /opt/eigen/data ]
BINNEN
chroot "$R" /bin/bash /root/inrichten.sh "$SOORT"

# ───────── Dichtmaken ─────────
rm -f "$R/usr/sbin/policy-rc.d" "$R/etc/resolv.conf"; [ ! -e "$R/etc/resolv.conf.kastje" ] && [ ! -L "$R/etc/resolv.conf.kastje" ] || mv "$R/etc/resolv.conf.kastje" "$R/etc/resolv.conf"
# Een echte sleutel, met inhoud: alleen het woord staat ook in programma's zoals Caddy.
MET=$(grep -rlaPzs -- '-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{24}' "$R/opt" "$R/etc/ssh" "$R/root" "$R/home" | tr '\0' ' ' || true)
[ -z "$MET" ] || { echo "er zit een sleutel in het bestand: $MET" >&2; exit 1; }
[ -z "$(awk -F: '$2 !~ /^[!*]/ { print $1 }' "$R/etc/shadow")" ] || { echo "iemand kan inloggen" >&2; exit 1; }
df -h "$R" | tail -1; fstrim "$R" || true
klaar; trap - EXIT; rmdir "$R"
echo "klaar: $BEELD"
