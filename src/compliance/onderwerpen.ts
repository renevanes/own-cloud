/**
 * De onderwerpen waar een controle over gaat, in gewone taal. Eén onderwerp dekt meer eisen tegelijk: `iso` zijn de maatregelen uit bijlage A (iso.ts),
 * `hoofdstuk` de hoofdstukken van ISO 27001 zelf, en de andere velden waar het bij een andere norm of wet zit.
 *
 * Wat je cloud zelf weet, meet hij (meten.ts). Wat altijd zo is, staat bij `vast`: schrijf daar alleen op wat de code echt doet, en pas het aan als de code
 * verandert. Wat alleen de eigenaar weet, vraagt `vraag`, met een `voorstel` dat klaarstaat. `lijst`: dit onderwerp hoort bij een lijst (registers.ts).
 *
 * Is er een maatregel die nergens bij past, dan faalt test/compliance.test.ts.
 */
import type { NormId } from "./normen.js";

export type GroepId = "afspraken" | "toegang" | "gegevens" | "door" | "techniek" | "anderen";
export const GROEPEN: [GroepId, string][] = [["afspraken", "Beleid en afspraken"], ["toegang", "Wie erbij kan"], ["gegevens", "Gegevens van mensen"], ["door", "Blijven werken"], ["techniek", "Servers en software"], ["anderen", "Leveranciers en gebouw"]];
export type Lijst = "verwerkingen" | "risicos" | "voorvallen" | "verzoeken" | "leveranciers" | "bezittingen" | "doelen" | "verbeteringen";
export interface Onderwerp {
  id: string; groep: GroepId; naam: string; /** Waar het om gaat, in één of twee zinnen. */ wat: string;
  vast?: string[]; vraag?: string; voorstel?: string; /** Na zoveel maanden opnieuw nakijken. */ maanden?: number;
  lijst?: Lijst; /** Het scherm waar je er iets aan doet: [adres, naam]. */ naar?: [string, string];
  iso: string; hoofdstuk?: string; avg?: string; /** Letter in artikel 21 lid 2 van NIS2; de Nederlandse wet neemt die tien over. */ cbw?: string; soc2?: string; /** Tabel in bijlage A van ISO 27701. */ privacy?: string; /** Extra bij ISO 27017 en 27018. */ cloud?: string;
}

export const ONDERWERPEN: Onderwerp[] = [
  { id: "kader", groep: "afspraken", naam: "Beleid en taken", wat: "Wat je beschermt, waarom, en wie waarvoor zorgt. Hier begint elke controle.",
    vraag: "Wat willen jullie beschermen, en wie is waarvoor verantwoordelijk?",
    voorstel: "Wij beschermen de gegevens van onze klanten en medewerkers. Dit geldt voor alles wat in deze cloud staat en voor de apparaten waarmee we werken. De directie is verantwoordelijk. Wie de cloud beheert, voert het uit. Elk jaar kijken we of deze afspraken nog kloppen.",
    maanden: 12, lijst: "doelen", iso: "5.1 5.2 5.3 5.4 5.36 5.37", hoofdstuk: "4 5 6 7", avg: "24", cbw: "a", soc2: "CC1.1,CC1.2,CC1.3,CC2.2,CC5.3", privacy: "A.3", cloud: "5.38" },
  { id: "risico", groep: "afspraken", naam: "Risico's", wat: "Wat er mis kan gaan, hoe erg dat is en wat je ertegen doet. De meest voorkomende staan al klaar.",
    lijst: "risicos", iso: "5.7 5.8", hoofdstuk: "6 8", avg: "32 35", cbw: "a", soc2: "CC3.1,CC3.2,CC3.3,CC3.4,CC5.1,CC5.2", privacy: "A.3" },
  { id: "mensen", groep: "afspraken", naam: "Mensen", wat: "Weten je mensen wat er van ze verwacht wordt, vanaf hun eerste dag tot na hun vertrek?",
    vast: ["Een account sluit je in één keer. De gegevens gaan naar een collega of worden verwijderd."],
    vraag: "Welke afspraken heb je met je mensen, en hoe houd je hun kennis bij?",
    voorstel: "Nieuwe medewerkers tekenen voor geheimhouding. Voor een functie met veel toegang vragen we een Verklaring Omtrent het Gedrag. Iedereen vergrendelt zijn scherm, laat geen papieren liggen, werkt onderweg alleen op een eigen netwerk en meldt iets verdachts meteen. Elk jaar bespreken we dit samen. Wie vertrekt, levert alles in en zijn account gaat dezelfde dag dicht. Houdt iemand zich er niet aan, dan volgt een gesprek en daarna een waarschuwing.",
    maanden: 12, naar: ["gebruikers", "Mensen"], iso: "5.10 5.11 6.1 6.2 6.3 6.4 6.5 6.6 6.7 7.7", hoofdstuk: "7", avg: "29 32", cbw: "g i", soc2: "CC1.4,CC1.5,CC2.2", privacy: "A.3" },
  { id: "nakijken", groep: "afspraken", naam: "Zelf nakijken", wat: "Eén keer per jaar loop je alles na en bespreek je de uitkomst met de leiding. Een auditor vraagt altijd naar het verslag.",
    vast: ["Je cloud houdt van elk onderwerp bij wanneer de stand veranderde."],
    vraag: "Wanneer keken jullie alles na, wie deed dat en wat kwam eruit?",
    voorstel: "", maanden: 12, lijst: "verbeteringen", iso: "5.35 8.34", hoofdstuk: "9 10", avg: "32", cbw: "f", soc2: "CC2.1,CC4.1,CC4.2", privacy: "A.3" },
  { id: "wetten", groep: "afspraken", naam: "Wetten en contracten", wat: "Welke wetten en contracten gelden voor jullie, en wie volgt of er iets verandert?",
    vraag: "Aan welke wetten en contracten houden jullie je, en bij wie kun je terecht?",
    voorstel: "Wij houden ons aan de AVG en aan de bewaarplicht van de Belastingdienst. Met klanten voor wie wij persoonsgegevens verwerken, hebben we een verwerkersovereenkomst. We gebruiken alleen software waarvoor we een licentie hebben. Bij een datalek melden we ons bij de Autoriteit Persoonsgegevens. Nieuws over beveiliging volgen we via het Nationaal Cyber Security Centrum.",
    maanden: 12, iso: "5.5 5.6 5.31 5.32", hoofdstuk: "4", avg: "5 6 24", soc2: "CC2.3", privacy: "A.1 A.2" },

  { id: "inloggen", groep: "toegang", naam: "Inloggen", wat: "Alleen wie je kent komt binnen, en een wachtwoord alleen is niet genoeg.",
    vast: ["Te makkelijke wachtwoorden worden geweigerd, en je cloud kan een wachtwoord zelf niet teruglezen.", "Wie te vaak een fout wachtwoord probeert, komt er een tijd niet in."],
    naar: ["iedereen", "Ieders veiligheid"], iso: "5.17 8.5", avg: "32", cbw: "j", soc2: "CC6.1", privacy: "A.3" },
  { id: "rechten", groep: "toegang", naam: "Wie mag wat", wat: "Iedereen kan alleen bij wat nodig is. Kijk dat af en toe na, want mensen krijgen er een ander werk bij of gaan weg.",
    vast: ["Iedereen ziet alleen zijn eigen gegevens en wat met hem gedeeld is."],
    vraag: "Heb je nagekeken wie erbij kan, en klopt het nog?",
    voorstel: "",
    maanden: 6, naar: ["toegang", "Wie heeft toegang"], iso: "5.15 5.16 5.18 8.3", avg: "25 32", cbw: "i", soc2: "CC6.2,CC6.3", privacy: "A.3" },
  { id: "beheer", groep: "toegang", naam: "Beheer van de cloud", wat: "Wie de cloud beheert kan veel. Daarom is dat er zo weinig mogelijk, en is te zien wat die doet.",
    vast: ["Eén persoon is eigenaar. Wat die aan mensen, rechten en regels wijzigt, komt in het logboek.", "Sleutels van aanbieders staan versleuteld in je cloud en komen niet terug op het scherm.", "Een technisch beheerder regelt servers en back-ups, en kan niet bij de gegevens van mensen."],
    naar: ["noodhulp", "Noodhulp"], iso: "8.2 8.18", avg: "32", cbw: "i", soc2: "CC6.1,CC6.3", privacy: "A.3" },
  { id: "toestellen", groep: "toegang", naam: "Telefoons en computers", wat: "Een toestel dat kwijt is, mag geen open deur zijn.",
    vast: ["Een toestel sluit je op afstand af. Zodra het weer verbinding heeft, wist het zelf wat de app bewaarde.", "Wat de app offline bewaart, staat versleuteld op het toestel."],
    lijst: "bezittingen", naar: ["ieders", "Ieders toestellen"], iso: "5.9 7.9 8.1", avg: "32", cbw: "i", soc2: "CC6.7", privacy: "A.3" },
  { id: "delen", groep: "toegang", naam: "Delen naar buiten", wat: "Wat je deelt met mensen buiten je cloud, houd je in de hand.",
    vast: ["Links naar bestanden en albums verlopen vanzelf, en er kan een wachtwoord op."],
    naar: ["afspraken", "Regels"], iso: "5.14 8.12", avg: "25 32", cbw: "j", soc2: "CC6.7,C1.1", privacy: "A.3" },

  { id: "gegevens", groep: "gegevens", naam: "Wat gevoelig is", wat: "Je kunt pas beschermen wat je kent. Spreek af welke gegevens gevoelig zijn en waar die horen.",
    vast: ["De Kluis gaat op je toestel op slot. Je cloud kan niet lezen wat erin zit."],
    vraag: "Welke gegevens zijn gevoelig, en waar horen die te staan?",
    voorstel: "Openbaar: wat op onze website staat. Intern: ons gewone werk, dat staat in Bestanden. Vertrouwelijk: contracten, personeel en geld, dat staat in een map met het label Vertrouwelijk, die alleen gedeeld is met wie het nodig heeft. Geheim: identiteitsbewijzen, wachtwoorden en medische gegevens, die staan in de Kluis.",
    maanden: 12, naar: ["versleuteling", "Versleuteling"], iso: "5.9 5.12 5.13 8.11", avg: "9 25 32", cbw: "i", soc2: "CC6.1,C1.1", privacy: "A.3" },
  { id: "privacy", groep: "gegevens", naam: "Register van verwerkingen", wat: "Welke gegevens van mensen je hebt, waarvoor en hoe lang. De AVG vraagt om deze lijst. Wat je cloud al weet staat klaar.",
    lijst: "verwerkingen", iso: "5.34", avg: "5 6 13 14 25 30", soc2: "P1.1,P2.1,P3.1", privacy: "A.1 A.2", cloud: "Toestemming en doel (27018)" },
  { id: "bewaren", groep: "gegevens", naam: "Bewaren en weggooien", wat: "Je bewaart gegevens niet langer dan nodig is, en wat weg moet gaat echt weg.",
    vast: ["Wat je verwijdert, gaat na de prullenbak weg uit je cloud. In een back-up kan het langer blijven staan."],
    vraag: "Hoe lang bewaren jullie wat, en wie ruimt op?",
    voorstel: "Onze administratie bewaren we zeven jaar, dat vraagt de Belastingdienst. Gegevens van sollicitanten gaan vier weken na de procedure weg. Een personeelsdossier bewaren we twee jaar na het vertrek. Gegevens van klanten gaan weg twee jaar na de laatste opdracht, behalve wat bij de administratie hoort. Elk jaar ruimen we op.",
    maanden: 12, naar: ["afspraken", "Regels"], iso: "5.33 8.10", avg: "5 17", soc2: "C1.2,P4.2,P4.3", privacy: "A.1 A.2", cloud: "Gegevens teruggeven en wissen (27018)" },
  { id: "verzoeken", groep: "gegevens", naam: "Vragen van mensen", wat: "Iemand mag vragen wat je over hem hebt, en je vragen het te verbeteren of te verwijderen. Je antwoordt binnen een maand.",
    vast: ["Iedereen met een account downloadt zijn gegevens zelf, en verbetert of verwijdert ze ook zelf.", "Met één zoekopdracht vind je iemand terug in je mail, afspraken, contacten, taken en bestanden."],
    vraag: "Wie beantwoordt zo'n vraag, en hoe?",
    voorstel: "Vragen over persoonsgegevens komen binnen op ons algemene mailadres. Wie de cloud beheert, zoekt alles op, kijkt of het echt de persoon zelf is en antwoordt binnen een maand. We schrijven op wat er gevraagd is en wat we deden.",
    maanden: 12, lijst: "verzoeken", naar: ["gegevens", "Je gegevens meenemen"], iso: "5.34", avg: "12 15 16 17 18 20 21", soc2: "P5.1,P5.2,P8.1", privacy: "A.1 A.2" },
  { id: "versleuteling", groep: "gegevens", naam: "Versleuteling", wat: "Wie een schijf, een back-up of een bericht onderschept, kan er niets mee.",
    vast: ["De verbinding met de app en de browser is versleuteld, en ook die tussen je servers.", "Back-ups gaan op slot voordat ze naar de opslag gaan. Het opslagbedrijf kan ze niet lezen."],
    naar: ["versleuteling", "Versleuteling"], iso: "8.24", avg: "32", cbw: "h", soc2: "CC6.1,CC6.7", privacy: "A.3" },
  { id: "overstappen", groep: "gegevens", naam: "Weggaan met alles", wat: "Je zit nergens aan vast. Met al je gegevens kun je naar een ander, en dat is ook een eis aan clouddiensten.",
    vast: ["Alles is te downloaden in gewone bestanden die andere programma's kunnen lezen.", "Een hele cloud verhuist naar een andere aanbieder of naar je eigen servers."],
    naar: ["gegevens", "Je gegevens meenemen"], iso: "5.23", avg: "20 28", cloud: "5.39", privacy: "A.2" },

  { id: "backup", groep: "door", naam: "Back-ups", wat: "Je krijgt alles terug, en dat is bewezen in plaats van gehoopt.",
    naar: ["backuptests", "Back-uptests"], iso: "8.13", avg: "32", cbw: "c", soc2: "A1.2,A1.3", privacy: "A.3" },
  { id: "uitval", groep: "door", naam: "Als er iets uitvalt", wat: "Valt een server of een mens weg, dan gaat het werk door.",
    vraag: "Wat doen jullie als de cloud een dag niet werkt, of als de beheerder er niet is?",
    voorstel: "Is de cloud weg, dan bellen we elkaar en werken we verder met wat de app offline bewaart. Wie de cloud beheert kijkt eerst bij Gezondheid. Is die er niet, dan neemt de noodhulp het over. De herstelsleutel ligt op papier op twee plekken. Eén keer per jaar oefenen we dit.",
    maanden: 12, naar: ["zekerheid", "Waar alles staat"], iso: "5.29 5.30 8.14", avg: "32", cbw: "c", soc2: "A1.2,CC7.5,CC9.1", privacy: "A.3" },
  { id: "bewaking", groep: "door", naam: "Bewaking", wat: "Je merkt een probleem voordat je klanten het merken.",
    vast: ["Je cloud controleert zichzelf en zegt wat er is en wat je eraan doet.", "Alle servers gebruiken dezelfde tijd."],
    naar: ["gezondheid", "Gezondheid"], iso: "8.6 8.16 8.17", avg: "32", cbw: "b", soc2: "CC7.1,CC7.2,A1.1", privacy: "A.3" },
  { id: "logboek", groep: "door", naam: "Logboek", wat: "Achteraf is te zien wie wat wijzigde.",
    vast: ["In de app kan niemand een regel in het logboek wijzigen of weghalen."],
    naar: ["logboek", "Logboek van de cloud"], iso: "5.28 8.15", avg: "5 32", cbw: "b", soc2: "CC2.1,CC7.2,CC7.3", privacy: "A.3" },
  { id: "voorvallen", groep: "door", naam: "Voorvallen en datalekken", wat: "Gaat er iets mis, dan weet je wie beslist, wat je opschrijft en binnen hoeveel uur je het meldt.",
    vraag: "Wie beslist wat er gebeurt bij een voorval, en hoe leren jullie ervan?",
    voorstel: "Wie iets verdachts ziet, meldt dat meteen aan wie de cloud beheert. Die schrijft het op bij Voorvallen, sluit af wat nodig is en overlegt met de directie. Zijn er gegevens van mensen gelekt met risico voor hen, dan melden we dat binnen 72 uur bij de Autoriteit Persoonsgegevens. Na afloop bespreken we hoe we het voortaan voorkomen.",
    maanden: 12, lijst: "voorvallen", iso: "5.24 5.25 5.26 5.27 6.8", hoofdstuk: "10", avg: "33 34", cbw: "b", soc2: "CC7.3,CC7.4,CC7.5", privacy: "A.3", cloud: "Een lek melden aan de klant (27018)" },

  { id: "bijwerken", groep: "techniek", naam: "Bijwerken", wat: "Een lek in software is snel gedicht, zonder dat jij erachteraan hoeft.",
    vast: ["Servers en app werken zichzelf bij, tenzij je dat uitzet. Ze nemen alleen een versie die echt van Eigen Cloud komt.", "Je kunt terug naar een vorige versie."],
    naar: ["onderhoud", "Onderhoud en back-ups"], iso: "8.8 8.19 8.32", avg: "32", cbw: "e", soc2: "CC7.1,CC8.1", privacy: "A.3" },
  { id: "software", groep: "techniek", naam: "Hoe de software gemaakt wordt", wat: "Dit regelt de maker van Eigen Cloud. Je kunt het zelf nakijken, want alle code is openbaar.",
    vast: ["Elke wijziging gaat eerst door automatische tests, en een zoektocht naar lekken in de code en in de onderdelen van anderen.", "Testen gebeurt met verzonnen gegevens, nooit met die van jou.", "De lijst van alle onderdelen van anderen zit in het dossier voor de auditor.", "Een lek melden kan op een vast adres. Je cloud wijst de weg ernaartoe (security.txt).", "Bij elke versie staat op GitHub een technisch dossier, met de risicoanalyse van de software en de uitslagen van de tests."],
    iso: "8.4 8.25 8.26 8.27 8.28 8.29 8.30 8.31 8.33", avg: "25", cbw: "e", soc2: "CC8.1", privacy: "A.3" },
  { id: "netwerk", groep: "techniek", naam: "Servers en netwerk", wat: "Je servers staan alleen open voor wat nodig is, en zijn allemaal hetzelfde ingericht.",
    vast: ["Elke server wordt met hetzelfde recept ingericht. Er gaat niets met de hand."],
    naar: ["veilig", "Beveiliging"], iso: "8.9 8.20 8.21 8.22", avg: "32", cbw: "e g", soc2: "CC6.6,CC7.1", privacy: "A.3", cloud: "8.35 8.36" },
  { id: "malware", groep: "techniek", naam: "Spam en virussen", wat: "Schadelijke mail, bestanden en websites krijgen geen kans.",
    vast: ["Bestanden die iemand je stuurt, voert je cloud nooit uit. Een bestand bekijken kan zonder het te openen op je computer.", "Nieuwe mail gaat langs een spamfilter dat van iedereen apart leert. Een link die ergens anders heen gaat dan er staat, zet je cloud uit.", "Nepmail meldt iedereen met een knop in de mail. Wie dezelfde link krijgt, wordt gewaarschuwd.", "Een bijlage of bestand met een virus gaat op slot. Hoe grondig je cloud kan kijken, hangt af van je server en staat bij Virusscanner."],
    vraag: "Hoe zijn jullie computers beschermd tegen virussen en foute websites?",
    voorstel: "Op alle computers staat de virusscanner van het systeem aan en worden updates vanzelf gezet. Medewerkers installeren zelf geen software. De browser waarschuwt voor foute websites, en die waarschuwing negeren we niet. Nepmail melden we met de knop in de mail.",
    maanden: 12, iso: "8.7 8.23", avg: "32", cbw: "g", soc2: "CC6.8", privacy: "A.3" },

  { id: "leveranciers", groep: "anderen", naam: "Leveranciers", wat: "Bedrijven waar je gegevens staan of langskomen. Met elk daarvan heb je een contract, en je weet hoe goed ze het doen.",
    lijst: "leveranciers", naar: ["beoordeling", "Beoordeling"], iso: "5.19 5.20 5.21 5.22 5.23", avg: "28 44", cbw: "d", soc2: "CC9.2", privacy: "A.1 A.2", cloud: "5.38 5.39" },
  { id: "gebouw", groep: "anderen", naam: "Gebouwen en apparaten", wat: "De servers staan in datacenters van je aanbieder. Voor je eigen kantoor en apparaten zorg je zelf.",
    vraag: "Hoe is je kantoor beveiligd, en wat doe je met oude apparaten?",
    voorstel: "Ons kantoor gaat op slot als er niemand is. Bezoek loopt niet alleen rond. Er staan geen servers op kantoor. Een oude computer of telefoon wissen we voordat hij weggaat.",
    maanden: 12, iso: "7.1 7.2 7.3 7.4 7.5 7.6 7.8 7.10 7.11 7.12 7.13 7.14", avg: "32", cbw: "i", soc2: "CC6.4,CC6.5,A1.2", privacy: "A.3" },
];
export const onderwerpVan = (id: string) => ONDERWERPEN.find((o) => o.id === id);
const delen = (s?: string) => (s ? s.split(/[ ,]/) : []);
export const isoVan = (o: Onderwerp) => delen(o.iso);

/** Welk stuk van een norm dit onderwerp raakt. Leeg = deze norm vraagt hier niets. NEN 7510 en BIO2 gebruiken dezelfde maatregelen en nummers als ISO 27001. */
export function verwijst(o: Onderwerp, norm: NormId): string[] {
  switch (norm) {
    case "iso27001": case "nen7510": case "bio2": return [...delen(o.hoofdstuk).map((h) => `Hoofdstuk ${h}`), ...isoVan(o)];
    case "avg": return delen(o.avg).map((a) => `Artikel ${a}`);
    case "cbw": return delen(o.cbw).map((l) => `Maatregel ${l}`);
    case "soc2": return delen(o.soc2);
    case "iso27701": return delen(o.privacy).map((t) => `Tabel ${t}`);
    // Een naam met spaties is één ding, een rij nummers zijn er meer.
    case "cloud": return [...(/^\d/.test(o.cloud ?? "") ? delen(o.cloud) : o.cloud ? [o.cloud] : []), ...isoVan(o)];
    default: return [];
  }
}
