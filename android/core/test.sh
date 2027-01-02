#!/usr/bin/env bash
# Compileert de Java-kern (nl.eigencloud.core) en draait alle tests.
#
#   android/core/test.sh
#
# Wat er gebeurt:
#   1. javac --release 11 van src/main (zonder externe bibliotheken) en src/test → android/core/build/
#   2. hulpdiensten op vrije poorten: moto_server (S3), lokale SMTP-servers (Node smtp-server), de gedeelde console-code zoals
#      die in de app zit (scripts/android-kern.ts) en een echte cloud die kwijtraakt en teruggehaald wordt
#   3. scripts/golden.ts maakt vaste testgegevens met de TypeScript-code; de Java-tests vergelijken daarmee
#   4. de Java-tests (elk een main-programma)
#   5. alle gestarte processen worden aan het eind gestopt (per procesgroep van de PID die we zelf startten)
#
# Uitvoer: PASS/FAIL per test; exitcode ≠ 0 als er iets faalt.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BUILD="$HERE/build"
JAVA_OPTS=(-Dstdout.encoding=UTF-8 -Dbuild.dir="$BUILD")
CP="$BUILD/classes:$BUILD/test-classes"

GROUPS_STARTED=()   # PIDs van procesgroep-leiders die dit script zelf startte (via setsid)

cleanup() {
  for p in "${GROUPS_STARTED[@]}"; do kill -TERM -- "-$p" 2>/dev/null; done
  sleep 2
  for p in "${GROUPS_STARTED[@]}"; do kill -KILL -- "-$p" 2>/dev/null; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Buiten het bereik waaruit het systeem zelf poorten uitdeelt, zodat een ander programma hem niet tussentijds pakt.
free_port() { python3 -c '
import random, socket
while True:
    p = random.randint(12000, 31999)
    with socket.socket() as s:
        try: s.bind(("127.0.0.1", p))
        except OSError: continue
    print(p); break'; }
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_for() { # wait_for <seconds> <command...>
  local n=$(( $1 * 5 )); shift
  for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 0.2; done
  return 1
}

echo "== Compileren"
rm -rf "$BUILD/classes" "$BUILD/test-classes" "$BUILD/java-out"
mkdir -p "$BUILD/classes" "$BUILD/test-classes"
if ! javac --release 11 -Xlint:all -Werror -encoding UTF-8 -d "$BUILD/classes" $(find "$HERE/src/main/java" -name '*.java') > "$BUILD/javac-main.log" 2>&1; then cat "$BUILD/javac-main.log"; echo "FAIL compile (main)"; exit 1; fi
if [ ! -f "$BUILD/classes/nl/eigencloud/core/Json.class" ]; then echo "FAIL compile (main)"; exit 1; fi
if ! javac --release 11 -encoding UTF-8 -cp "$BUILD/classes" -d "$BUILD/test-classes" $(find "$HERE/src/test/java" -name '*.java') > "$BUILD/javac-test.log" 2>&1; then cat "$BUILD/javac-test.log"; echo "FAIL compile (tests)"; exit 1; fi
if [ ! -f "$BUILD/test-classes/nl/eigencloud/core/T.class" ]; then echo "FAIL compile (tests)"; exit 1; fi
echo "PASS compile"

cd "$REPO" || exit 1

echo "== Hulpdiensten starten"
MOTO_PORT=$(free_port)
setsid moto_server -H 127.0.0.1 -p "$MOTO_PORT" >"$BUILD/moto.log" 2>&1 &
GROUPS_STARTED+=($!)
rm -f "$BUILD/smtp-info.json"
setsid npx tsx scripts/android-smtp-server.ts "$BUILD/smtp-info.json" >"$BUILD/smtp.log" 2>&1 &
GROUPS_STARTED+=($!)

export KERN_URL="http://127.0.0.1:$(free_port)"
setsid npx tsx scripts/android-kern.ts "${KERN_URL##*:}" >"$BUILD/kern.log" 2>&1 &
GROUPS_STARTED+=($!)
wait_for 30 port_open "$MOTO_PORT" || { echo "FAIL moto_server start niet"; cat "$BUILD/moto.log"; exit 1; }
wait_for 60 test -s "$BUILD/smtp-info.json" || { echo "FAIL smtp-server start niet"; cat "$BUILD/smtp.log"; exit 1; }
wait_for 30 port_open "${KERN_URL##*:}" || { echo "FAIL gedeelde console-code start niet"; cat "$BUILD/kern.log"; exit 1; }
rm -f "$BUILD/herstel-info.json"
MOTO_URL="http://127.0.0.1:$MOTO_PORT" setsid npx tsx scripts/android-herstel.ts "$BUILD/herstel-info.json" >"$BUILD/herstel.log" 2>&1 &
GROUPS_STARTED+=($!)
echo "   moto op :$MOTO_PORT, smtp $(cat "$BUILD/smtp-info.json" | head -c 60)…"

FAILED=0
RESULTS=()
run() { # run <naam> <commando...>
  local name=$1; shift
  echo "== $name"
  if "$@" 2>&1 | grep -v '^Picked up'; [ "${PIPESTATUS[0]}" -eq 0 ]; then
    RESULTS+=("PASS $name"); echo "PASS $name"
  else
    RESULTS+=("FAIL $name"); echo "FAIL $name"; FAILED=1
  fi
}
jrun() { local t=$1; shift; run "$t" env "$@" java "${JAVA_OPTS[@]}" -cp "$CP" "nl.eigencloud.core.$t"; }

run golden.ts npx tsx scripts/golden.ts "$BUILD/golden.json"
jrun RekenbrugTest
jrun WebbrugTest
jrun BeheerLinkTest
jrun JsonTest
jrun AiMotorTest
jrun AiSpraakTest
jrun AiModellenTest
jrun VertalerTest
jrun VaultTest
jrun SmtpTest SMTP_INFO="$BUILD/smtp-info.json"
jrun ConsoleApiTest

# De telefoon die meestemt over de leiding: eerst de regels, dan de lijn met een cloud van echte servers.
run android-scheids.ts npx tsx scripts/android-scheids.ts "$BUILD/scheids.json"
jrun ScheidsTest SCHEIDS_JSON="$BUILD/scheids.json"
run telefoon-cloud env TELEFOON_JAVA="$CP" npm test -- test/telefoon-cloud.test.ts test/telefoon-loskoppelen.test.ts

# De kopie op deze telefoon: ophalen van een echte cloud, binnen de limiet blijven, en openen zonder cloud.
run telefoonkopie env TELEFOON_JAVA="$CP" npm test -- test/telefoonkopie.test.ts

# Agenda en foto's op deze telefoon: ICS gelijk aan de cloud, reservekopie/herstel, Takeout, foto-cache.
run telefoon-golden.ts npx tsx scripts/telefoon-golden.ts maak "$BUILD/telefoon-golden.json"
jrun AgendaIcsTest
run telefoon-golden.ts-controle npx tsx scripts/telefoon-golden.ts controleer "$BUILD"
jrun AgendaBackupTest
jrun SlotTest
jrun TakeoutTest
jrun FotoCacheTest
# Gmail op deze telefoon: MIME/HTML/opbouw zonder netwerk, daarna sync tegen een nep-Gmail (IMAP + SMTP) met echte SQLite.
jrun GmailMimeTest
jrun GmailSyncTest SQLITE_BRIDGE="$HERE/src/test/node/sqlite-bridge.cjs"
jrun GmailExtrasTest SQLITE_BRIDGE="$HERE/src/test/node/sqlite-bridge.cjs"
jrun GmailSlotTest SQLITE_BRIDGE="$HERE/src/test/node/sqlite-bridge.cjs"

echo "== Wachten op de cloud die straks kwijt is"
if wait_for 180 test -s "$BUILD/herstel-info.json"; then
  jrun HerstelTest HERSTEL_INFO="$BUILD/herstel-info.json"
else
  echo "   decor niet klaar:"; tail -40 "$BUILD/herstel.log"
  RESULTS+=("FAIL HerstelTest"); echo "FAIL HerstelTest"; FAILED=1
fi

echo
echo "== Resultaat"
for r in "${RESULTS[@]}"; do echo "$r"; done
if [ "$FAILED" -eq 0 ]; then echo "ALLE TESTS GESLAAGD"; else echo "ER ZIJN TESTS MISLUKT"; fi
exit "$FAILED"
