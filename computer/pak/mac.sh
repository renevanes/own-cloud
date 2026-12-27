#!/usr/bin/env bash
# Bouwt op een Mac de schijfkopie met Eigen Cloud.app, voor zowel Apple- als Intel-processors.   computer/pak/mac.sh 1.12
set -euo pipefail
V=$1; cd "$(dirname "$0")/.."; UIT="$PWD/uit"; mkdir -p "$UIT"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
(cd .. && npx tsx scripts/computer-scherm.ts)
# macOS 13 is het oudste waar Go 1.27 op draait; hetzelfde getal staat in Info.plist.
export CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=13.0
for A in amd64 arm64; do
  CLANG=$([ $A = amd64 ] && echo x86_64 || echo arm64)
  CGO_CFLAGS="-arch $CLANG -mmacosx-version-min=13.0" CGO_LDFLAGS="-arch $CLANG -mmacosx-version-min=13.0" GOOS=darwin GOARCH=$A go build -trimpath -ldflags "-s -w -X main.versie=$V" -o "$T/$A" .
done
lipo -create -output "$T/samen" "$T/amd64" "$T/arm64"
# Zonder gekochte handtekening tekent een Mac hem met een lege: anders start hij niet op een Apple-processor.
codesign --force -s - --identifier nl.eigencloud.computer "$T/samen"
cp "$T/samen" "$UIT/Eigen-Cloud-$V-mac"
APP="$T/schijf/Eigen Cloud.app"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$T/samen" "$APP/Contents/MacOS/eigen-cloud"; cp icoon/programma.icns "$APP/Contents/Resources/programma.icns"
sed "s/VERSIE/$V/g" pak/Info.plist > "$APP/Contents/Info.plist"; plutil -lint "$APP/Contents/Info.plist"
codesign --force -s - "$APP"; codesign --verify --strict --verbose "$APP"
ln -s /Applications "$T/schijf/Apps"
for i in 1 2 3; do hdiutil create -quiet -volname "Eigen Cloud" -srcfolder "$T/schijf" -ov -format UDZO "$UIT/Eigen-Cloud-$V.dmg" && break; sleep 5; done
ls -la "$UIT"
