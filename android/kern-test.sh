#!/usr/bin/env bash
# Draait de tests van de kern (kern/tests/jvm, het basisframework uit René Tools) en controleert dat kern/ precies de
# kopie is die Tools gaf (kern/hulp/kopie.py). Draait ook de tests van de app die Android-klassen nodig hebben. De tests hebben echte Android-klassen nodig (org.json e.d.), geen stubs:
#   KERN_ANDROID_JAR=/pad/naar/android-all.jar android/kern-test.sh
# Zonder KERN_ANDROID_JAR haalt het script android-all (Robolectric, Android 14) eenmalig van Maven Central.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
cd "$REPO"
python3 kern/hulp/kopie.py controleer kern
OUT="$HERE/build/kern-test"
JAR="${KERN_ANDROID_JAR:-$OUT/android-all-14.jar}"
if [ ! -f "$JAR" ]; then
  mkdir -p "$OUT"
  PAD="org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar"
  # Maven Central weigert GitHub-machines soms (429); dan de kopie van Google. De SHA-256 hieronder geldt voor beide.
  curl -fsSL --retry 2 --retry-delay 5 -o "$JAR.tmp" "https://repo1.maven.org/maven2/$PAD" \
    || curl -fsSL --retry 4 --retry-delay 5 -o "$JAR.tmp" "https://maven-central.storage-download.googleapis.com/maven2/$PAD"
  echo "6be2218c6a53fe3c57bc22ebdc723edcb7270a8a6f187545708aa5c0ed813977  $JAR.tmp" | sha256sum -c --quiet - || { rm -f "$JAR.tmp"; echo "FAIL kern-test: android-all heeft een andere SHA-256"; exit 1; }
  mv "$JAR.tmp" "$JAR"
fi
# Klassen van de app die zonder toestel te testen zijn (tests in android/app/src/jvmtest); ze gebruiken de kern.
APP_ZUIVER="android/app/src/main/java/nl/eigencloud/app/FoutTekst.java android/app/src/main/java/nl/eigencloud/app/Storing.java android/app/src/main/java/nl/eigencloud/app/WidgetTekst.java android/app/src/main/java/nl/eigencloud/app/AppDownload.java android/app/src/main/java/nl/eigencloud/app/UpdateStand.java android/app/src/main/java/nl/eigencloud/app/UpdateRegel.java android/app/src/main/java/nl/eigencloud/app/Weigering.java android/app/src/main/java/nl/eigencloud/app/SlotRegel.java android/app/src/main/java/nl/eigencloud/app/ThemaRegel.java android/app/src/main/java/nl/eigencloud/app/VoorkantRegel.java android/app/src/main/java/nl/eigencloud/app/ThuisAdres.java android/app/src/main/java/nl/eigencloud/app/KastjeRegel.java android/app/src/main/java/nl/eigencloud/app/KastjeLijn.java android/app/src/main/java/nl/eigencloud/app/FotoKeuze.java android/app/src/main/java/nl/eigencloud/app/BewaarplekRegels.java android/app/src/main/java/nl/eigencloud/app/FactuurLijst.java android/app/src/main/java/nl/eigencloud/app/FactuurRegels.java android/app/src/main/java/nl/eigencloud/app/FactuurVerslag.java android/app/src/main/java/nl/eigencloud/app/WebtaakRegels.java android/app/src/main/java/nl/eigencloud/app/WebtaakLijst.java android/app/src/main/java/nl/eigencloud/app/WebtaakSpel.java android/app/src/main/java/nl/eigencloud/app/CloudSleutel.java android/app/src/main/java/nl/eigencloud/app/GedeeldeLink.java android/app/src/main/java/nl/eigencloud/app/ContactRegels.java android/app/src/main/java/nl/eigencloud/app/ContactSamen.java android/app/src/main/java/nl/eigencloud/app/AgendaRegels.java android/app/src/main/java/nl/eigencloud/app/VreemdVenster.java android/app/src/main/java/nl/eigencloud/app/KopieRegel.java android/app/src/main/java/nl/eigencloud/app/ZelfRegels.java android/app/src/main/java/nl/eigencloud/app/VersieLijst.java"
# kern/tests/jvm/org is een kleine org.json voor apps zonder android-all; hier geldt de echte.
rm -rf "$OUT/classes" && mkdir -p "$OUT/classes"
if ! javac -nowarn -encoding UTF-8 --release 11 -cp "$JAR" -sourcepath android/core/src/main/java -d "$OUT/classes" \
    $(find kern/java kern/tests/jvm/nl android/app/src/jvmtest -name '*.java') $APP_ZUIVER > "$OUT/javac.log" 2>&1; then
  grep -v "UnsupportedAppUsage\|^Picked up" "$OUT/javac.log"; echo "FAIL kern-test (compileren)"; exit 1
fi
fail=0
for f in $( (cd kern/tests/jvm && find . -name '*Test.java'; cd "$REPO/android/app/src/jvmtest/java" && find . -name '*Test.java') | sort); do
  cls=$(echo "${f#./}" | sed 's|\.java$||; s|/|.|g')
  if out=$(timeout 180 java -cp "$OUT/classes:$JAR" "$cls" 2>&1); then echo "✓ ${cls##*.}"
  else echo "✗ ${cls##*.}"; echo "$out" | grep -v "^Picked up" | tail -15; fail=1; fi
done
[ $fail = 0 ] && echo "PASS kern-test" || { echo "FAIL kern-test"; exit 1; }
