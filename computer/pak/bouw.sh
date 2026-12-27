#!/usr/bin/env bash
# Bouwt het programma voor Windows en Linux, met de pakketten (computer/uit). Voor een Mac: mac.sh.   computer/pak/bouw.sh 1.12
# Nodig: Go, Node (met npm ci) en rpmbuild.
set -euo pipefail
V=$1; cd "$(dirname "$0")/.."; UIT="$PWD/uit"; mkdir -p "$UIT"; TIJDELIJK=$(mktemp -d); trap 'rm -rf "$TIJDELIJK" ./*.syso' EXIT
(cd .. && npx tsx scripts/computer-scherm.ts)
bouw() { CGO_ENABLED=0 GOOS=$1 GOARCH=$2 go build -trimpath -ldflags "-s -w -X main.versie=$V $4" -o "$3" .; }

# Windows: het icoon, de naam en de versie zitten in het programma. Het zet zichzelf neer bij de eerste start (systeem.Installeer).
go run github.com/tc-hib/go-winres@v0.3.3 make --in pak/winres.json --product-version "$V.0.0" --file-version "$V.0.0" --arch amd64,arm64
bouw windows amd64 "$UIT/Eigen-Cloud-$V-windows-amd64.exe" -H=windowsgui
bouw windows arm64 "$UIT/Eigen-Cloud-$V-windows-arm64.exe" -H=windowsgui

for A in amd64 arm64; do
  bouw linux $A "$UIT/Eigen-Cloud-$V-linux-$A" ""
  R="$TIJDELIJK/$A"; install -Dm755 "$UIT/Eigen-Cloud-$V-linux-$A" "$R/usr/bin/eigen-cloud"
  install -Dm644 pak/eigen-cloud.desktop "$R/usr/share/applications/eigen-cloud.desktop"
  install -Dm644 icoon/programma.png "$R/usr/share/icons/hicolor/256x256/apps/eigen-cloud.png"
  install -Dm644 ../web/icon.svg "$R/usr/share/icons/hicolor/scalable/apps/eigen-cloud.svg"
  install -Dm644 ../LICENSE "$R/usr/share/doc/eigen-cloud/copyright"
  cp -r "$R" "$R-deb"; mkdir "$R-deb/DEBIAN"
  cat > "$R-deb/DEBIAN/control" <<EOF
Package: eigen-cloud
Version: $V
Architecture: $A
Maintainer: Eigen Cloud <noreply@github.com>
Recommends: xdg-utils
Section: net
Priority: optional
Homepage: https://github.com/renevanes/own-cloud
Description: Eigen Cloud op je computer
 Houdt mappen op je computer gelijk met je eigen cloud, ook zonder verbinding.
EOF
  dpkg-deb --root-owner-group --build "$R-deb" "$UIT/Eigen-Cloud-$V-$A.deb" >/dev/null
  RA=$([ $A = amd64 ] && echo x86_64 || echo aarch64)
  rpmbuild --quiet -bb --target "$RA" --define "_topdir $TIJDELIJK/rpm-$A" --define "versie $V" --define "bron $R" --define "_build_id_links none" --define "__os_install_post %{nil}" --define "_binary_payload w6.gzdio" pak/eigen-cloud.spec
  cp "$TIJDELIJK/rpm-$A/RPMS/$RA"/*.rpm "$UIT/Eigen-Cloud-$V-$RA.rpm"
done
ls -la "$UIT"
