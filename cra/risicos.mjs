/**
 * De risicoanalyse van Eigen Cloud als product (artikel 13, lid 2 tot en met 4). Per risico: wat er kan gebeuren, hoe erg dat is zonder en met
 * maatregelen, en waar in de code of de proeven staat dat een maatregel er echt is. test/cra.test.ts kijkt of dat bewijs bestaat.
 *
 * kans en gevolg zijn 1 (klein), 2 (gemiddeld) of 3 (groot). Het niveau rekent het dossier zelf uit: kans × gevolg, 1 en 2 is laag, 3 en 4 is
 * gemiddeld, 6 en 9 is hoog. Vul dus nooit een niveau in.
 *
 * Deze lijst is openbaar. Een zwakke plek die nog niet dicht is hoort hier nooit in; die gaat naar het adres in SECURITY.md. Wat overblijft (`rest`)
 * gaat over grenzen die gebruikers mogen en moeten kennen, zoals ze ook in TRUST.md staan.
 */

export const RISICOS = [
  {
    id: "account", naam: "Iemand anders logt in op je account",
    wat: "Een wachtwoord wordt geraden, hergebruikt of ontfutseld, of een sessie wordt gestolen. De ander ziet dan alles van die persoon.",
    voor: { kans: 3, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2a", "2b", "2d", "2l"],
    maatregelen: [
      { wat: "Een rem op pogingen per bezoeker en per account, en wie blijft proberen komt er een tijd niet meer in.", bewijs: ["src/security/rateLimit.ts", "src/security/blokkade.ts", "test/inloggrenzen.test.ts"] },
      { wat: "Een tweede stap bij het inloggen, passkeys, en goedkeuren op de telefoon. De eigenaar kan een tweede stap van iedereen eisen.", bewijs: ["src/security/totp.ts", "src/security/passkeys.ts", "src/security/telefoon.ts", "test/passkeys.test.ts", "test/eisen.test.ts"] },
      { wat: "Veelgebruikte en makkelijke wachtwoorden worden geweigerd, en bewaren gaat met scrypt en een eigen zout.", bewijs: ["src/security/wachtwoord.ts", "src/auth.ts", "test/wachtwoorden.test.ts"] },
      { wat: "Een nieuw apparaat of netwerk geeft bericht, iedereen ziet zijn eigen logboek, en een toestel is op afstand af te sluiten.", bewijs: ["src/security/logboek.ts", "src/toestellen/index.ts", "test/toestellen.test.ts"] },
    ],
    rest: "Wie zijn wachtwoord én tweede stap weggeeft, geeft zijn account weg.",
  },
  {
    id: "link", naam: "Een gedeelde link komt bij de verkeerde terecht",
    wat: "Wie een link heeft, kan zonder account bij wat er gedeeld is: een bestand, album, offerte, klantpagina of geheim bericht.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 2, gevolg: 1 }, eisen: ["2b", "2d", "2e", "2j"],
    maatregelen: [
      { wat: "Bestanden, mappen en albums delen met een link staat uit tot de eigenaar het met zijn wachtwoord aanzet.", bewijs: ["src/bestanden/linkslot.ts", "test/bestanden.test.ts"] },
      { wat: "Een link is lang en willekeurig, je ziet ze allemaal op één plek en trekt ze daar in. Ze verlopen vanzelf; alleen een boekingspagina en een bestelformulier blijven tot je ze weghaalt.", bewijs: ["src/bestanden/linkslot.ts", "src/deellinks.ts", "test/bestanden.test.ts"] },
      { wat: "Er kan een wachtwoord op, en bij een geheim bericht staat de sleutel alleen in de link zelf.", bewijs: ["src/geheimlink/index.ts", "test/geheimlink.test.ts"] },
      { wat: "De cloud waarschuwt voordat iets met gevoelige gegevens naar buiten gaat.", bewijs: ["src/lekken/deling.ts", "test/lekken-mail.test.ts"] },
    ],
    rest: "Wie de link krijgt, kan hem doorsturen en kan bewaren wat hij zag.",
  },
  {
    id: "invoer", naam: "Een fout in onze eigen code is van buiten te misbruiken",
    wat: "Een adres dat zonder inloggen antwoord geeft, verwerkt iets verkeerd. Een aanvaller leest of verandert dan gegevens, of voert iets uit op de server.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2a", "2d", "2f", "2j", "2k", "II.3"],
    maatregelen: [
      { wat: "Elk adres zonder inloggen staat in een lijst (cra/ingangen.mjs). Komt er een bij die er niet in staat, dan komt de versie er niet.", bewijs: ["cra/ingangen.mjs", "test/cra.test.ts"] },
      { wat: "Wat binnenkomt wordt aan een vaste vorm getoetst voordat er iets mee gebeurt.", bewijs: ["src/server.ts", "test/schemas.test.ts"] },
      { wat: "De webapp laadt en voert alleen eigen code uit, en pagina's voor bezoekers hebben geen scripts of alleen hun eigen.", bewijs: ["src/server.ts", "src/bestanden/linkslot.ts", "test/bestanden.test.ts"] },
      { wat: "Bij elk voorstel en elke week zoekt CodeQL naar fouten die de veiligheid raken, en duizenden proeven draaien voor elke uitgave.", bewijs: [".github/workflows/beveiliging.yml", ".github/workflows/ci.yml"] },
      { wat: "De server draait als afgesloten container zonder extra rechten, dus een fout geeft niet meteen de hele machine.", bewijs: ["src/cluster/cloudinit.ts", "Dockerfile"] },
    ],
    rest: "Software zonder fouten bestaat niet. Daarom telt ook hoe snel een herstel bij iedereen is: zie Updates.",
  },
  {
    id: "onderdelen", naam: "Een lek in een onderdeel van een ander",
    wat: "Eigen Cloud gebruikt onderdelen van anderen, zoals Node, SQLite, Caddy, ffmpeg en ClamAV. Een lek daarin is ook een lek in Eigen Cloud.",
    voor: { kans: 3, gevolg: 3 }, na: { kans: 2, gevolg: 2 }, eisen: ["2a", "2c", "II.1", "II.2"],
    maatregelen: [
      { wat: "Elke uitgave heeft een lijst van alle onderdelen met hun versie.", bewijs: ["scripts/softwarelijst.mjs", "test/meldadres.test.ts"] },
      { wat: "Bij elk voorstel en elke week wordt nagegaan of er een bekend lek in een onderdeel zit. Een lek van niveau hoog of kritiek houdt het voorstel tegen.", bewijs: [".github/workflows/beveiliging.yml"] },
      { wat: "Onderdelen staan vast op één versie en worden bij het ophalen op hun inhoud gecontroleerd.", bewijs: ["package-lock.json", "computer/go.sum", "scripts/face-models.mjs"] },
      { wat: "Zware onderdelen draaien als los hulpprogramma met grenzen, zodat een fout daar niet de hele cloud meeneemt.", bewijs: ["src/hulp.ts", "src/druk.ts", "test/druk.test.ts"] },
    ],
    rest: "Tussen het bekend worden van een lek en het herstel van de maker van dat onderdeel zit altijd tijd.",
  },
  {
    id: "bestand", naam: "Een schadelijke mail of een schadelijk bestand",
    wat: "Een mail, bijlage of gedeeld bestand probeert iets uit te voeren, je te volgen of je iets te laten geloven dat niet klopt.",
    voor: { kans: 3, gevolg: 3 }, na: { kans: 2, gevolg: 2 }, eisen: ["2f", "2i", "2j", "2k"],
    maatregelen: [
      { wat: "Een mail wordt in een afgesloten venster getoond, zonder scripts, en plaatjes van buiten laden pas na een tik.", bewijs: ["web/schermen/mail.js", "src/mail/lezen.ts", "test/leesmail.test.ts"] },
      { wat: "Bestanden openen nooit als webpagina van de cloud.", bewijs: ["src/bestanden/stuur.ts", "test/veilig-openen.test.ts"] },
      { wat: "Elk bestand van buiten krijgt een lichte controle, en wie wil een virusscanner. Wat besmet is gaat op slot.", bewijs: ["src/virus/licht.ts", "src/virus/clamav.ts", "test/virusscanner.test.ts"] },
      { wat: "Een spamfilter op de eigen server leert mee en waarschuwt voor links die ergens anders heen gaan dan ze zeggen.", bewijs: ["src/mail/spam", "test/spamfilter.test.ts"] },
    ],
    rest: "Een goed gemaakte nepmail kan iemand nog steeds overtuigen.",
  },
  {
    id: "spam", naam: "De cloud wordt gebruikt om anderen lastig te vallen",
    wat: "Met een gestolen account of een open mailserver gaat er spam de deur uit, of de cloud bestookt een andere dienst.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 1, gevolg: 2 }, eisen: ["2b", "2i"],
    maatregelen: [
      { wat: "Mail naar buiten staat op slot zolang er geen mailserver is ingesteld, en alleen de eigenaar kan hem met zijn wachtwoord openen.", bewijs: ["src/mail/slot.ts", "test/misbruik.test.ts"] },
      { wat: "Er zit een grens op hoeveel iemand per uur kan versturen.", bewijs: ["src/mail/slot.ts", "test/misbruik.test.ts"] },
      { wat: "Versturen kan alleen na inloggen: de cloud geeft nooit mail van een vreemde door aan een ander.", bewijs: ["src/mail/submission.ts", "src/mail/inbound.ts", "test/mailprogramma.test.ts"] },
    ],
    rest: "Binnen de grens kan een overgenomen account nog een aantal berichten versturen.",
  },
  {
    id: "springplank", naam: "De cloud wordt een springplank naar een ander netwerk",
    wat: "Iemand laat de cloud een adres ophalen dat naar het eigen netwerk of naar de aanbieder wijst, en komt zo ergens waar hij niet hoort.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 2 }, eisen: ["2d", "2i", "2j", "2k"],
    maatregelen: [
      { wat: "Iets ophalen van een adres dat iemand invult gaat langs één plek, die nooit naar een eigen netwerk gaat, ook niet na een doorverwijzing.", bewijs: ["src/veiligophalen.ts", "src/net.ts", "test/prive-adressen.test.ts"] },
      { wat: "De browser voor webtaken zit in een hok zonder netwerk, met één poortwachter die elk adres nakijkt. Banken, betalen en inloggen bij de overheid kunnen er nooit.", bewijs: ["hulp/hok.c", "src/webtaken/poortwachter.ts", "src/webtaken/nooit.ts", "test/webtaken-browser.test.ts"] },
    ],
    rest: "Een webtaak doet wat iemand hem voordeed. Een website kan intussen veranderd zijn, en daarom kan een stap eerst om een akkoord vragen.",
  },
  {
    id: "onderweg", naam: "Iemand leest onderweg mee of verandert iets",
    wat: "Gegevens tussen je apparaat, je servers en je opslag worden onderschept of aangepast.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 2 }, eisen: ["2e", "2f"],
    maatregelen: [
      { wat: "De app en de browser praten alleen versleuteld met de cloud (TLS 1.2 of 1.3), en mailprogramma's ook.", bewijs: ["Caddyfile", "src/mail/submission.ts", "test/mailprogramma.test.ts"] },
      { wat: "Berichten en bestanden tussen de servers zijn versleuteld en ondertekend.", bewijs: ["src/cluster/transport.ts", "src/cluster/crypto.ts", "test/cluster.test.ts"] },
      { wat: "Mail naar buiten gaat versleuteld als de ander dat kan, en met één keuze alleen nog met een geldig certificaat.", bewijs: ["src/mail/streng.ts", "test/mail-streng.test.ts"] },
      { wat: "Vraagt het domein van de ander zelf om een veilige verbinding (MTA-STS), dan gaat mail daar alleen zo naartoe. De eigenaar kan dat ook voor zijn eigen domein vragen.", bewijs: ["src/mail/mtasts.ts", "src/mailklaar/beleid.ts", "test/mail-eisen.test.ts", "test/mail-klaar.test.ts"] },
    ],
    rest: "Gewone internetmail is niet van begin tot eind versleuteld: de mailserver van de ontvanger kan hem lezen.",
  },
  {
    id: "schijf", naam: "Een schijf, back-up of aanbieder valt in verkeerde handen",
    wat: "Iemand krijgt een kopie van een schijf of van de opslag met back-ups in handen, of de aanbieder kijkt mee.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2e", "2f", "2m"],
    maatregelen: [
      { wat: "Alles in de opslag is versleuteld met een sleutel die de aanbieder van die opslag niet heeft.", bewijs: ["src/cluster/crypto.ts", "src/cluster/backup.ts", "test/versleuteling.test.ts"] },
      { wat: "Schijven van servers zijn versleuteld waar dat kan, en het scherm Versleuteling zegt eerlijk waar niet.", bewijs: ["src/cluster/cloudinit.ts", "web/features/versleuteling.js", "test/schijfslot.test.ts"] },
      { wat: "Wat in de Kluis staat is op het eigen apparaat versleuteld en op de server niet te openen.", bewijs: ["web/kluis/geheim.js", "test/kluis.test.ts"] },
    ],
    rest: "Wie volledige toegang heeft tot een draaiende server kan de gewone gegevens lezen, dus ook een aanbieder die dat zou willen. Alleen voor de Kluis geldt dat niet. Dat staat zo in TRUST.md en in de app.",
  },
  {
    id: "gehackt", naam: "Een server is overgenomen",
    wat: "Een aanvaller heeft een server in handen, versleutelt of wist alles en probeert ook de back-ups te raken.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2f", "2h", "2k", "2l"],
    maatregelen: [
      { wat: "Waar de opslag dat kan, mag de sleutel van de servers alleen iets aan de back-ups toevoegen. Weggooien kan dan alleen de eigenaar, met een sleutel die nooit op een server staat.", bewijs: ["src/console/opslot.ts", "src/cluster/opslagmaken.ts", "test/opslot.test.ts"] },
      { wat: "De eigenaar kan terug naar een moment van voor de inbraak en begint dan met allemaal nieuwe sleutels.", bewijs: ["src/cluster/terugkijken.ts", "src/console/nieuwesleutels.ts", "src/nainbraak/index.ts", "test/nieuwesleutels.test.ts", "test/nainbraak.test.ts"] },
      { wat: "Een kastje thuis haalt de kopie zelf op en neemt van de cloud alleen een taak uit een vaste lijst aan, nooit een opdracht of een programma. Wat in de cloud weg is, bewaart het zelf nog minstens dertig dagen. Dat kan de cloud niet korter maken.", bewijs: ["src/kastjes/routes.ts", "test/kastjes.test.ts"] },
      { wat: "Servers zitten achter twee firewalls, hebben geen inlog met een wachtwoord en halen zelf updates van het besturingssysteem.", bewijs: ["src/cluster/firewall.ts", "src/cluster/cloudinit.ts", "test/firewall.test.ts"] },
    ],
    rest: "Wat een aanvaller al heeft gelezen, is niet terug te halen. Wie de cloud beheert, kan een kastje thuis een schijf zonder kopie laten wissen.",
  },
  {
    id: "uitval", naam: "De cloud is onbereikbaar of overbelast",
    wat: "Een server valt uit, een aanbieder heeft storing, of iemand stuurt zoveel verzoeken dat niemand er meer bij kan.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 2, gevolg: 1 }, eisen: ["2h", "2i"],
    maatregelen: [
      { wat: "Met een reserveserver neemt die het vanzelf over, ook bij een andere aanbieder.", bewijs: ["src/cluster/raft.ts", "src/cluster/opvolging.ts", "test/overname.test.ts", "test/cluster.test.ts"] },
      { wat: "Grenzen per bezoeker en per onderdeel, en zwaar werk gaat om de beurt en wacht als het krap is.", bewijs: ["src/security/verbindingen.ts", "src/security/blokkade.ts", "src/druk.ts", "test/druk.test.ts"] },
      { wat: "De app werkt door zonder verbinding en stuurt later op wat je deed.", bewijs: ["web/sw-wachtrij.js", "test/browser/wachtrij.spec.ts"] },
    ],
    rest: "Met één server is de cloud weg zolang die server weg is. Tegen een heel grote aanval helpt alleen de aanbieder.",
  },
  {
    id: "verlies", naam: "Gegevens raken kwijt of beschadigd",
    wat: "Een schijf gaat stuk, een fout in de software wist iets, of iemand gooit per ongeluk iets weg.",
    voor: { kans: 3, gevolg: 3 }, na: { kans: 1, gevolg: 2 }, eisen: ["2f", "2h"],
    maatregelen: [
      { wat: "Elke wijziging gaat meteen naar de opslag, die op meer plekken kan staan, en een wijziging geldt pas als hij op een tweede plek staat.", bewijs: ["src/cluster/bestandeerst.ts", "src/cluster/bevestigen.ts", "test/bestandsverlies.test.ts", "test/bevestigd.test.ts"] },
      { wat: "De cloud test zelf of een back-up echt terug te zetten is.", bewijs: ["src/cluster/backuptest.ts", "test/backuptests.test.ts", "test/herstel.test.ts"] },
      { wat: "Wat je weggooit blijft minstens dertig dagen in de prullenbak, en met de tijdmachine haal je iets van eerder terug.", bewijs: ["src/prullenbak.ts", "src/cluster/timemachine.ts", "test/terughalen.test.ts"] },
    ],
    rest: "Zonder ingestelde opslag is er geen back-up. Het scherm Gezondheid zegt dat dan.",
  },
  {
    id: "valse-versie", naam: "Een valse versie wordt geïnstalleerd",
    wat: "Iemand zet een aangepaste versie klaar en servers, telefoons of computers installeren die.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2c", "2f", "II.7"],
    maatregelen: [
      { wat: "Een server installeert alleen een versie met onze handtekening of met de verklaring van GitHub dat hij hier gemaakt is.", bewijs: ["src/cluster/uitgave.ts", "scripts/echtheid.mjs", "test/echtheid.test.ts"] },
      { wat: "De app en het programma op de computer nemen alleen een versie aan met de handtekening van Eigen Cloud.", bewijs: ["android/app/src/main/java/nl/eigencloud/app/Updater.java", "computer/bijwerken/bijwerken.go", "computer/bijwerken/bijwerken_test.go"] },
      { wat: "Voordat een versie de nieuwste wordt, kijkt de vorige versie of hij hem zou installeren.", bewijs: ["scripts/echt-nagaan.sh", ".github/workflows/ci.yml"] },
    ],
    rest: "De handtekening bewijst waar een versie vandaan komt, niet dat er geen fout in zit.",
  },
  {
    id: "bouwstraat", naam: "Er komt iets kwaadaardigs in de code zelf",
    wat: "Een account van een ontwikkelaar, een onderdeel in de bouwstraat of een voorstel van buiten brengt schadelijke code in een echte versie.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2a", "2f", "II.3", "II.7"],
    maatregelen: [
      { wat: "Een voorstel van buiten kan nooit bij de sleutels, en elke stap in de bouwstraat heeft alleen de rechten die hij nodig heeft.", bewijs: [".github/workflows/ci.yml", ".github/workflows/checks.yml", "test/pijplijn.test.ts"] },
      { wat: "Hulpmiddelen van anderen in de bouwstraat staan vast op één exacte versie.", bewijs: [".github/workflows/ci.yml", ".github/workflows/beveiliging.yml", "test/pijplijn.test.ts"] },
      { wat: "De broncode en de hele weg van code naar versie zijn openbaar, dus iedereen kan ze nagaan.", bewijs: ["TRUST.md", "scripts/verify-release-manifest.py"] },
    ],
    rest: "Wie code op de hoofdlijn mag zetten, kan een echte versie maken.",
  },
  {
    id: "toestel", naam: "Een telefoon of computer raakt kwijt",
    wat: "Op een toestel staan een aanmelding en een deel van je gegevens. Een vinder of dief kan daarbij.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 1, gevolg: 2 }, eisen: ["2d", "2e", "2m"],
    maatregelen: [
      { wat: "Wat de app bewaart is versleuteld met een sleutel die in de beveiligde hardware van de telefoon zit.", bewijs: ["web/sw-slot.js", "android/app/src/main/java/nl/eigencloud/app/OfflineSleutel.java", "test/browser/offline-slot.spec.ts"] },
      { wat: "De app gaat op slot en opent met je vingerafdruk, gezicht of pincode.", bewijs: ["android/app/src/main/java/nl/eigencloud/app/SlotActivity.java", "test/browser/appslot.spec.ts"] },
      { wat: "Je sluit een toestel op afstand af, en het wist dan zelf wat het bewaarde zodra het weer verbinding heeft.", bewijs: ["src/toestellen/index.ts", "android/app/src/main/java/nl/eigencloud/app/Toestel.java", "test/toestellen.test.ts"] },
    ],
    rest: "Een browser heeft geen veilige plek voor een sleutel, en een toestel zonder verbinding wist niets. Daar beschermt het slot van het toestel zelf.",
  },
  {
    id: "sleutels", naam: "Een belangrijke sleutel is kwijt of gestolen",
    wat: "Het herstelblad, de hoofdsleutel of de sleutel van een aanbieder raakt zoek, of komt bij een ander.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2d", "2e", "2h"],
    maatregelen: [
      { wat: "Sterke sleutels staan alleen in de kluis van de eigenaar. De cloud maakt en krijgt beperkte sleutels.", bewijs: ["src/console/sterk.ts", "src/console/vault.ts", "test/sterk.test.ts"] },
      { wat: "Met het herstelblad gaat alles open, ook als alle apparaten weg zijn, en de app vraagt erom hem te maken.", bewijs: ["src/console/herstelblad.ts", "test/herstelblad.test.ts"] },
      { wat: "Alle sleutels zijn in één keer te vervangen.", bewijs: ["src/console/nieuwesleutels.ts", "test/nieuwesleutels.test.ts"] },
    ],
    rest: "Wie het herstelblad heeft, kan bij alles. Bewaar het als een paspoort.",
  },
  {
    id: "instelling", naam: "Een onveilige instelling",
    wat: "Iemand zonder technische kennis zet iets open zonder te weten wat dat betekent, of ziet niet dat iets niet goed staat.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 1, gevolg: 2 }, eisen: ["2b", "2j"],
    maatregelen: [
      { wat: "Delen met een link, mail naar buiten en koppelingen staan uit tot iemand ze zelf aanzet. Een app van een ander vraagt eerst toestemming.", bewijs: ["src/bestanden/linkslot.ts", "src/mail/slot.ts", "src/apps/index.ts"] },
      { wat: "De Veiligheidscheck en het scherm Gezondheid zeggen in gewone taal wat er beter kan, met de knop erbij.", bewijs: ["src/security/veiligheid.ts", "test/veiligheid.test.ts", "test/gezond.test.ts"] },
      { wat: "De beheerconsole zet servers zelf dicht: geen inlog van buiten en alleen de poorten die nodig zijn.", bewijs: ["src/cluster/cloudinit.ts", "src/cluster/firewall.ts", "test/firewall.test.ts"] },
    ],
    rest: "Wie zelf een server inricht zonder Beheer, is zelf verantwoordelijk voor die server.",
  },
  {
    id: "rechten", naam: "Iemand in dezelfde cloud ziet meer dan hij mag",
    wat: "Een gezinslid, medewerker, gast of kind komt bij gegevens van een ander, of kan iets wat alleen de eigenaar mag.",
    voor: { kans: 2, gevolg: 2 }, na: { kans: 1, gevolg: 2 }, eisen: ["2d", "2e", "2g", "2l"],
    maatregelen: [
      { wat: "Elke vraag aan de cloud kijkt wie het vraagt en van wie iets is. Rollen en rechten staan op één plek.", bewijs: ["src/auth.ts", "src/rechten/index.ts", "test/rechten.test.ts", "test/users.test.ts"] },
      { wat: "Een gast ziet alleen wat met hem gedeeld is, en een kinderaccount heeft eigen grenzen.", bewijs: ["src/gasten", "test/gasten.test.ts", "test/kinderen.test.ts"] },
      { wat: "Wie wat mag en wat er veranderde staat in het logboek van de cloud, zonder de inhoud.", bewijs: ["src/rollen/logboek.ts", "test/fundament.test.ts"] },
    ],
    rest: "De eigenaar beheert de accounts en kan een wachtwoord opnieuw instellen.",
  },
  {
    id: "koppeling", naam: "Een koppeling, app of andere cloud doet meer dan de bedoeling is",
    wat: "Een programma met een sleutel, een app van iemand anders of een verbonden cloud haalt meer op dan nodig, of wordt zelf gehackt.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 2 }, eisen: ["2d", "2g", "2j", "2k"],
    maatregelen: [
      { wat: "Elk programma krijgt een eigen sleutel met alleen de rechten die het nodig heeft, en is los in te trekken.", bewijs: ["src/platform/sleutels.ts", "test/platform-api.test.ts"] },
      { wat: "Een app van een ander draait nooit op de server, maar in een afgesloten venster zonder eigen netwerk.", bewijs: ["src/apps/venster.ts", "test/apps.test.ts"] },
      { wat: "Een andere cloud komt alleen bij dat ene ding dat gedeeld is, en bij elk verzoek wordt opnieuw gekeken of het nog mag.", bewijs: ["src/verbonden/slot.ts", "test/verbonden.test.ts", "test/verbonden-mappen.test.ts"] },
    ],
    rest: "Wat een ander programma met de gegevens doet die het mocht hebben, bepaalt dat programma.",
  },
  {
    id: "assistent", naam: "De assistent wordt om de tuin geleid",
    wat: "In een mail of document staat verborgen tekst die de assistent iets laat zeggen of doen wat de gebruiker niet wil.",
    voor: { kans: 3, gevolg: 2 }, na: { kans: 2, gevolg: 1 }, eisen: ["2e", "2g", "2k"],
    maatregelen: [
      { wat: "Het model leest en schrijft alleen tekst. Het voert niets uit en verstuurt niets.", bewijs: ["src/assistent/index.ts", "test/assistent.test.ts"] },
      { wat: "Bij een voorstel voor een antwoord leest het model alleen dat ene gesprek, zodat er niets van jou in terecht kan komen.", bewijs: ["src/assistent/voorstel.ts", "test/assistent-klaarzet.test.ts"] },
      { wat: "Het model draait op je eigen server of telefoon, en gesprekken worden niet bewaard.", bewijs: ["src/assistent/index.ts", "motor/LEESMIJ.md"] },
    ],
    rest: "Een antwoord van het model kan fout zijn. Daarom staan bij een vraag over je eigen gegevens de bronnen erbij, en versturen doe je zelf.",
  },
  {
    id: "aanbieder", naam: "Een fout bij de aanbieder raakt veel klanten tegelijk",
    wat: "De Dienst beheert clouds van meer klanten. Wie daar binnenkomt, of een medewerker die te veel mag, raakt ze allemaal.",
    voor: { kans: 2, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2d", "2g", "2i", "2l"],
    maatregelen: [
      { wat: "Medewerkers loggen altijd in twee stappen in, hebben een rol met alleen wat ze nodig hebben, en alles wat ze doen staat in een logboek.", bewijs: ["src/broker/staff.ts", "test/broker.test.ts", "test/dienst-beheer.test.ts"] },
      { wat: "De hoofdsleutel van een klant komt nooit bij de Dienst, dus de opslag en de back-ups zijn daar niet te lezen.", bewijs: ["BROKER.md", "src/broker/provision.ts"] },
      { wat: "Elke klant heeft zijn eigen servers, opslag en sleutels, en komt alleen bij wat van hemzelf is.", bewijs: ["src/broker/eigendom.ts", "test/dienst-eigendom.test.ts"] },
    ],
    rest: "Wie de accounts heeft waar de servers staan, kan een draaiende server uitzetten of overnemen. Dat staat zo in BROKER.md en TRUST.md.",
  },
  {
    id: "updates", naam: "Een herstel komt te laat of komt niet aan",
    wat: "Een lek is opgelost, maar een cloud of telefoon draait nog de oude versie, of er komen op een dag geen updates meer.",
    voor: { kans: 3, gevolg: 3 }, na: { kans: 1, gevolg: 3 }, eisen: ["2a", "2c", "II.2", "II.4", "II.7", "II.8"],
    maatregelen: [
      { wat: "Servers, telefoons en computers werken zichzelf bij, gratis, en melden het als dat niet lukt.", bewijs: ["src/cluster/updates.ts", "test/update.test.ts", "test/serversbijwerken.test.ts"] },
      { wat: "Voor een ernstige fout is er een aparte weg: dan werkt elke cloud meteen bij, ook buiten zijn eigen tijden.", bewijs: ["rustig.json", "src/cluster/rustig.ts", "src/cluster/bijwerktijd.ts", "test/rustig.test.ts", "test/bijwerktijd.test.ts"] },
      { wat: "Bij elke versie staat tot wanneer er updates komen.", bewijs: ["web/shared/cra.js", "scripts/cra.mjs"] },
    ],
    rest: "Wie automatisch bijwerken uitzet of een toestel lang uit laat staan, loopt achter.",
  },
  {
    id: "teveel", naam: "Er wordt meer bewaard of doorgegeven dan nodig is",
    wat: "Logboeken, meldingen of foutrapporten bevatten gegevens van mensen, of iets blijft langer bewaard dan nodig.",
    voor: { kans: 2, gevolg: 2 }, na: { kans: 1, gevolg: 1 }, eisen: ["2e", "2g", "2l", "2m"],
    maatregelen: [
      { wat: "De cloud stuurt niets over het gebruik naar de maker. Een foutrapport gaat alleen naar de eigen cloud, en eerst wordt eruit gehaald wat privé kan zijn.", bewijs: ["src/fouten.ts", "src/problemen.ts", "web/shared/schoon.js", "test/fouten.test.ts", "test/problemen.test.ts"] },
      { wat: "Hoe lang iets blijft is een keuze op één scherm, met een vaste grens per soort.", bewijs: ["src/bewaren.ts", "test/bewaartermijn.test.ts"] },
      { wat: "Van elk onderdeel met gegevens van mensen staat vast wat het bewaart en waarom.", bewijs: ["src/compliance/registers.ts", "test/compliance.test.ts"] },
    ],
    rest: "Wat mensen zelf in hun cloud zetten, bepalen ze zelf.",
  },
  {
    id: "weggaan", naam: "Gegevens blijven achter na het stoppen",
    wat: "Iemand stopt, verhuist of doet een toestel weg, en er staan nog gegevens op een server, in de opslag of op dat toestel.",
    voor: { kans: 2, gevolg: 2 }, na: { kans: 1, gevolg: 2 }, eisen: ["2b", "2m"],
    maatregelen: [
      { wat: "Alles gaat mee in één bestand, dat standaard op slot zit met een wachtwoord.", bewijs: ["src/export.ts", "src/slotzip.ts", "test/export-slot.test.ts"] },
      { wat: "Gaat iemand weg uit een cloud, dan worden zijn gegevens gewist of overgedragen, per onderdeel.", bewijs: ["src/vertrek/index.ts", "test/vertrek.test.ts"] },
      { wat: "Wat je definitief weggooit gaat ook uit de back-ups, op het moment dat je zelf kiest.", bewijs: ["src/cluster/weggegooid.ts", "test/weggegooid.test.ts"] },
    ],
    rest: "Een kopie die iemand anders eerder heeft gemaakt, blijft bij die ander.",
  },
];

/** Vaste regel voor het niveau: niemand vult het in. */
export const niveau = ({ kans, gevolg }) => (kans * gevolg >= 6 ? "hoog" : kans * gevolg >= 3 ? "gemiddeld" : "laag");
