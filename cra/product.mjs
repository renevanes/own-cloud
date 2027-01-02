/**
 * Wat Eigen Cloud is, voor wie en waarvoor: deel 1 van het technische dossier (bijlage VII) en de informatie voor gebruikers (bijlage II).
 * Verandert er iets aan het doel, dan vraagt het dossier van de volgende versie of dat een ingrijpende wijziging is.
 * `null` = moet de maker nog invullen; het dossier zet er dan [vul in] neer. Verzin hier nooit een naam of adres.
 */

export const MAKER = {
  naam: "ESAPE",
  adres: null,
  kvk: null,
  contact: "support@esape.nl",
  site: "https://renevanes.github.io/own-cloud/",
  tekent: { naam: null, functie: null, plaats: null },
};

export const PRODUCT = {
  naam: "Eigen Cloud",
  soort: "Software met digitale elementen, geleverd als download en als kant-en-klaar serverprogramma",
  bron: "https://github.com/renevanes/own-cloud",
  licentie: "AGPL-3.0-only; de broncode is openbaar",
  doel: "Mail, agenda, contacten, foto's, bestanden en daarbij horende hulpmiddelen in eigen beheer: op servers die de gebruiker zelf huurt of thuis heeft, of die een aanbieder voor hem beheert.",
  voor: "Mensen thuis, gezinnen, zelfstandigen, verenigingen en kleine bedrijven, en aanbieders die clouds voor hen beheren. Er is geen technische kennis nodig.",
  nietVoor: [
    "besturen of bewaken van machines, voertuigen, medische apparaten of andere dingen waar iemand gewond kan raken als het uitvalt",
    "staatsgeheimen of andere gegevens waarvoor de wet een goedgekeurd systeem eist",
    "alarm slaan of hulp inroepen in nood",
  ],
};

/** De delen waar het product uit bestaat. `plek` = waar het draait. */
export const DELEN = [
  { id: "server", naam: "De cloud", plek: "één of meer Linux-servers van de gebruiker, als afgesloten containers", wat: "Bewaart en verwerkt alles, bezorgt en ontvangt mail, en houdt de servers onderling gelijk. Ook de webapp komt hiervandaan.", code: ["src", "web", "hulp", "Dockerfile"] },
  { id: "app", naam: "De Android-app", plek: "de telefoon of tablet van de gebruiker", wat: "De webapp in een eigen schil, met wat alleen een telefoon kan: foto's en agenda gelijk houden, werken zonder verbinding, meldingen en het slot met een vingerafdruk.", code: ["android"] },
  { id: "computer", naam: "Het programma op je computer", plek: "Windows, Mac en Linux", wat: "Houdt mappen op de computer gelijk met de cloud.", code: ["computer"] },
  { id: "beheer", naam: "Beheer", plek: "in de app, of op de computer van de eigenaar en alleen daar bereikbaar", wat: "Maakt servers en opslag aan bij een aanbieder, zet een cloud neer en herstelt hem uit een back-up. De sleutels staan in een kluis op slot.", code: ["src/console", "web-console", "android/core"] },
  { id: "dienst", naam: "De Eigen Cloud Dienst", plek: "een server van een aanbieder", wat: "Verkoopt en beheert clouds voor klanten: bestellen, betalen, servers maken en hulp geven. Hoort bij het product zodra een klant zijn cloud via een aanbieder heeft.", code: ["src/broker", "web-dienst"] },
  { id: "adressen", naam: "De gratis-adressendienst", plek: "een server van de maker", wat: "Geeft een gratis internetadres aan clouds zonder eigen domeinnaam.", code: ["src/adressen"] },
];

/** In welke groep het product valt, en waarom. Een oordeel van de maker; een jurist kijkt het na (vragen.mjs). */
export const INDELING = {
  groep: "Gewoon product (geen belangrijk of kritiek product van bijlage III of IV)",
  route: "Zelf beoordelen, zonder keuringsinstantie (module A, bijlage VIII)",
  waarom: [
    "Bij de indeling telt waar een product in de kern voor is, niet elk onderdeel dat erin zit (uitleg van de Europese Commissie, 27-07-2026). De kern is mail, agenda, foto's en bestanden in eigen beheer. Dat staat niet in bijlage III of IV.",
    "Er zit een wachtwoordkluis in en je kunt met je cloud inloggen bij andere programma's. Als los product zouden dat belangrijke producten zijn (bijlage III, klasse I). Hier zijn het hulpmiddelen naast de kern.",
  ],
};

/** De informatie en instructies voor gebruikers (bijlage II). `waar` = waar de gebruiker het leest. */
export const GEBRUIKERS = [
  { nr: "1", wat: "Naam, adres en contact van de maker", tekst: "Staat in de verklaring en op de pagina Veiligheid van de openbare site.", waar: ["site/veiligheid.html"] },
  { nr: "2", wat: "Eén plek om een lek te melden, en de afspraken daarover", tekst: "support@esape.nl. Hetzelfde adres staat op elke cloud in /.well-known/security.txt. De afspraken staan in SECURITY.md.", waar: ["SECURITY.md", "src/meldadres.ts"] },
  { nr: "3", wat: "Naam en versie van het product", tekst: "Het versienummer staat in de app onderaan elk scherm en bij Servers, Software.", waar: ["changelog.json"] },
  { nr: "4", wat: "Waar het voor bedoeld is en welke veiligheid het heeft", tekst: "Op de openbare site, en per soort gegevens bij Instellingen, Versleuteling.", waar: ["site/veiligheid.html", "web/features/versleuteling.js", "TRUST.md"] },
  { nr: "5", wat: "Gebruik dat onveilig kan worden", tekst: "Een link met iemand delen, het herstelblad niet goed bewaren, een browser gebruiken op de computer van een ander, en updates lang uitstellen. Staat op de pagina Veiligheid en bij het onderdeel zelf.", waar: ["site/veiligheid.html"] },
  { nr: "6", wat: "Waar de volledige verklaring staat", tekst: "Bij elke uitgave op GitHub, als deel van het technische dossier.", waar: ["scripts/cra.mjs"] },
  { nr: "7", wat: "Welke hulp er is en tot wanneer er updates komen", tekst: "Zie Hoe lang er updates komen, in dit dossier. De datum staat op de openbare site bij Veiligheid en bij de prijzen, en in de app bij Servers, Software. Wie een pakket bestelt, vindt daar ook de weg ernaartoe.", waar: ["web/shared/cra.js", "web/schermen/servers.js"] },
  { nr: "8a", wat: "Veilig beginnen en veilig blijven gebruiken", tekst: "De app loopt de eerste keren mee, en de Veiligheidscheck zegt daarna wat er beter kan.", waar: ["src/security/veiligheid.ts", "src/inrichten"] },
  { nr: "8b", wat: "Wat een wijziging voor je gegevens betekent", tekst: "Bij elke versie staat in gewone taal wat er verandert, in de app en bij de uitgave.", waar: ["changelog.json"] },
  { nr: "8c", wat: "Hoe je een veiligheidsupdate installeert", tekst: "Dat gaat vanzelf. Met de hand kan het bij Servers, Software, en in de app met de knop Bijwerken.", waar: ["CLUSTER.md", "src/cluster/bijwerktijd.ts"] },
  { nr: "8d", wat: "Veilig stoppen en alles weghalen", tekst: "Eerst alles meenemen (Mijn gegevens downloaden), daarna haalt Beheer de servers en de opslag weg. Een toestel sluit je af bij Toestellen.", waar: ["src/export.ts", "src/console/opruimen.ts", "src/toestellen/index.ts"] },
  { nr: "8e", wat: "Automatisch bijwerken uitzetten", tekst: "Bij Servers, Software: een pauze, eigen dagen en uren, of eerst een tijd aankijken.", waar: ["src/cluster/bijwerktijd.ts"] },
  { nr: "8f", wat: "Voor wie het in een ander product verwerkt", tekst: "De koppelingen zijn beschreven in de cloud zelf, op /api/v1.", waar: ["src/platform/openapi.ts"] },
  { nr: "9", wat: "Waar de lijst van onderdelen staat", tekst: "softwarelijst.cdx.json, bij elke uitgave op GitHub en in elke cloud bij Compliance.", waar: ["scripts/softwarelijst.mjs"] },
];
