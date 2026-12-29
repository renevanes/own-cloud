/**
 * Soevereiniteit van de aanbieders: wie heeft er macht over je gegevens? Eén bestand voor de cloud, de beheerconsole en de
 * Android-app (alle drie laden web/shared), dus zonder kopie in TypeScript of Java. Uitleg en werkwijze: SOEVEREINITEIT.md.
 *
 * Feiten en oordeel staan los van elkaar:
 *   - een FEIT heeft altijd een tekst, een peildatum en een bron. `zelf: true` = de aanbieder zegt het zelf, `via` = we lazen
 *     het in een overzicht van een ander en niet in het stuk van de instantie zelf. Weten we iets niet, dan staat dat er.
 *     Een keurmerk in `keuren` heeft ook `stand` (ja, deels of nee): daar rekent de score voor beveiliging mee (src/cluster/toets).
 *   - het OORDEEL (`klasse`) rekent een vaste regel uit op `eigenaar.land`, `bedrijf.land` en `buiten`; niemand vult het in.
 *
 * De sleutel is de id van de adapter (src/cluster/adapters.ts). test/soevereiniteit.test.ts faalt als er een aanbieder bij
 * komt zonder beoordeling, of met een datacenter in een land dat hier niet staat.
 */

import { MEER } from "./aanbiederfeiten.js";

/** Wanneer we voor het laatst bronnen hebben nagelopen; bij elk feit staat zijn eigen datum. */
export const NAGEKEKEN = "2026-12-28";

// EU, EER en Zwitserland (de EU erkent de Zwitserse privacywet als gelijkwaardig). Het Verenigd Koninkrijk telt niet mee.
const EUROPA = new Set("AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK IS LI NO CH".split(" "));
export const inEuropa = (land) => EUROPA.has(land);

/** Landen met een wet die bedrijven dwingt gegevens te geven, waar ter wereld die ook staan. */
export const WETTEN = {
  US: { naam: "CLOUD Act", tekst: "Bedrijven onder Amerikaans recht moeten gegevens aan de Amerikaanse overheid geven, ook als die in Europa staan.", datum: "2026-12-22", bron: "https://www.justice.gov/criminal/media/999616/dl" },
  CN: { naam: "Nationale inlichtingenwet", tekst: "Chinese bedrijven moeten de inlichtingendiensten van hun land helpen.", datum: "2017", bron: "https://archive.dni.gov/files/NCSC/documents/SafeguardingOurFuture/FINAL_NCSC_SOF_Bulletin_PRC_Laws.pdf" },
};

/** Van sterk naar zwak. `toon` is de kleur. */
export const KLASSEN = {
  eigen: { naam: "In eigen hand", toon: "goed", uitleg: "Je beheert het zelf." },
  europees: { naam: "Europees", toon: "goed", uitleg: "Europese eigenaar, en geen vestiging of datacenter buiten Europa gevonden." },
  kanttekening: { naam: "Europees, let op", toon: "matig", uitleg: "Europese eigenaar, maar ook actief buiten Europa. Of we weten dat niet zeker. Een rechter daar kan dan iets eisen." },
  deels: { naam: "Deels Europees", toon: "matig", uitleg: "Een Europees bedrijf, maar een eigenaar van buiten Europa beslist." },
  niet: { naam: "Buiten de EU", toon: "slecht", uitleg: "De eigenaar zit buiten de EU. Het recht van dat land geldt ook voor gegevens die in Europa staan." },
  onbekend: { naam: "Onbekend", toon: "onbekend", uitleg: "We weten niet wie de eigenaar is." },
};
const VOLGORDE = Object.keys(KLASSEN);

/** De vaste regel. `buiten`: landen buiten Europa waar het bedrijf zit of servers heeft; [] = geen gevonden, null = niet bekend. */
export function klasse(a) {
  if (a.eigen) return "eigen";
  const land = a.eigenaar?.land;
  if (!land) return "onbekend";
  if (WETTEN[land] || WETTEN[a.bedrijf.land]) return "niet";
  if (!inEuropa(land)) return inEuropa(a.bedrijf.land) ? "deels" : "niet";
  return a.buiten?.length === 0 ? "europees" : "kanttekening";
}
/** De zwakste schakel telt, net als in het kader van de Europese Commissie. */
export const zwakste = (klassen) => [...klassen].sort((x, y) => VOLGORDE.indexOf(y) - VOLGORDE.indexOf(x))[0] ?? null;

const SEAL = "https://commission.europa.eu/news-and-media/news/commission-advances-cloud-sovereignty-through-strategic-procurement-2026-04-17_en";
const ANSSI = { datum: "2026-10-16", bron: "https://comparatif-nis2.fr/secnumcloud-offres-qualifiees/", via: "overzicht van de lijst van ANSSI" };
const seal = (niveau, tekst) => ({ keur: "EU-toets", niveau, tekst, datum: "2026-04-17", bron: SEAL });
const geenSeal = { keur: "EU-toets", niveau: null, tekst: "Geen beoordeling gevonden. Alleen de vier winnaars van één grote aanbesteding hebben er een.", datum: "2026-04-17", bron: SEAL };

/**
 * `eigenaar.wie` staat in de lijst; de feiten staan in het venster per aanbieder. `europa`: landen met datacenters, `buiten`
 * zie klasse(). Landen met datacenters buiten Europa staan in beide teksten.
 */
export const AANBIEDERS = {
  scaleway: {
    naam: "Scaleway", bedrijf: { naam: "Scaleway SAS", land: "FR" }, eigenaar: { wie: "Xavier Niel, via iliad", land: "FR", soort: "Familie" }, europa: ["FR", "NL", "PL", "IT"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Voor 99,56% van iliad, en dat is van Xavier Niel en zijn familie.", datum: "2025-12-31", bron: "https://eu-alt.eu/company/scaleway", via: "overzicht op basis van het jaarverslag" },
      recht: { tekst: "Frans bedrijf. Geen vestiging of datacenter buiten de EU gevonden.", datum: "2026-10-30", bron: "https://eu-alt.eu/company/scaleway", via: "overzicht van eu-alt" },
      centra: { tekst: "Frankrijk, Nederland, Polen en Italië.", datum: "2026-10-30", bron: "https://eu-alt.eu/company/scaleway", via: "overzicht van eu-alt" },
    },
    keuren: [seal(3, "Niveau 3 van 4 voor de cloud die Scaleway aan de EU-instellingen levert."),
      { keur: "SecNumCloud", stand: "nee", tekst: "Nog niet. De aanvraag loopt.", ...ANSSI },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, voor informatiebeveiliging.", datum: "2026-12-23", bron: "https://www.scaleway.com/en/security-and-compliance/", zelf: true }],
  },
  hetzner: {
    naam: "Hetzner", bedrijf: { naam: "Hetzner Online GmbH", land: "DE" }, eigenaar: { wie: "Martin Hetzner en familie", land: "DE", soort: "Familie", onzeker: true }, europa: ["DE", "FI"], buiten: ["US", "SG"],
    feiten: {
      eigenaar: { tekst: "Een Duits familiebedrijf van oprichter Martin Hetzner. De precieze verdeling is niet openbaar.", datum: "2026-05-12", bron: "https://europealternatives.com/en/company/hetzner/", via: "overzicht van europealternatives.com" },
      recht: { tekst: "Duits bedrijf, met eigen dochterbedrijven in de VS en Singapore. Of een Amerikaanse rechter daardoor iets kan eisen, hangt van de zaak af.", datum: "2026-12-03", bron: "https://euvetted.com/p/hetzner", via: "overzicht van de verwerkersovereenkomst" },
      centra: { tekst: "Duitsland en Finland. Ook in de VS en Singapore.", datum: "2026-12-14", bron: "https://en.wikipedia.org/wiki/Hetzner", via: "Wikipedia" },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "ja", tekst: "Ja, type 2, voor de Duitse en Finse locaties.", datum: "2025-11-17", bron: "https://docs.hetzner.com/de/general/company-and-policy/information-security-at-hetzner/", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, voor Duitsland en Finland.", datum: "2026-12-23", bron: "https://www.hetzner.com/de/unternehmen/zertifizierung?country=nl", zelf: true }],
  },
  upcloud: {
    naam: "UpCloud", bedrijf: { naam: "UpCloud Oy", land: "FI" }, eigenaar: { wie: "Oprichters en investeerders", land: "FI", soort: "Investeerders", onzeker: true }, europa: ["FI", "DK", "NO", "SE", "NL", "DE", "ES", "PL"], buiten: ["GB", "US", "SG", "AU"],
    feiten: {
      eigenaar: { tekst: "Volgens UpCloud in Europese handen. Bekende investeerders komen uit Finland, Nederland en Scandinavië. Wie de meerderheid heeft, is niet openbaar.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/upcloud-european-cloud-review", via: "onderzoek van c9group" },
      recht: { tekst: "Fins bedrijf en Fins recht, met eigen dochterbedrijven in de VS, het VK, Singapore en Australië. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2026-10-02", bron: "https://c9group.dev/en/articles/upcloud-european-cloud-review", via: "onderzoek van c9group" },
      centra: { tekst: "Acht Europese landen, waaronder Nederland en Finland. Ook in het VK, de VS, Singapore en Australië. De gebouwen in Amsterdam en Frankfurt zijn van het Amerikaanse Digital Realty.", datum: "2026-09-22", bron: "https://c9group.dev/en/articles/upcloud-european-cloud-review", via: "onderzoek van c9group" },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "nee", tekst: "Nee, niet gevonden.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/upcloud-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "deels", tekst: "Het certificaat dat wij vonden liep tot 20 oktober 2026. Een nieuw vonden we niet.", datum: "2026-10-20", bron: "https://upcloud.com/media/UpCloud_ISO27k.pdf" }],
  },
  exoscale: {
    naam: "Exoscale", bedrijf: { naam: "Exoscale, deel van A1 Digital", land: "CH" }, eigenaar: { wie: "América Móvil, via A1", land: "MX", soort: "Beursgenoteerd" }, europa: ["CH", "AT", "DE", "BG", "ES", "HR"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Van het Oostenrijkse A1. Daarvan heeft het Mexicaanse América Móvil 60,9% en de Oostenrijkse staat 28,4%.", datum: "2025-12-31", bron: "https://a1.com/wp-content/uploads/sites/6/2026/03/A1-Telekom-Austria-Group-Annual-financial-report-2025.pdf" },
      recht: { tekst: "Onderdeel van A1 Digital uit Oostenrijk. Of Mexico via de eigenaar iets kan eisen, hebben we niet kunnen vaststellen.", datum: "2026-12-23", bron: "https://exoscale.com/compliance", zelf: true },
      centra: { tekst: "Zwitserland, Oostenrijk, Duitsland, Bulgarije, Spanje en Kroatië.", datum: "2026-12-23", bron: "https://exoscale.com/compliance", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "ja", tekst: "Ja, voor alle locaties. Het type staat er niet bij.", datum: "2024-10-29", bron: "https://changelog.exoscale.com/exoscale-obtains-bsi-c5-attestation/", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-23", bron: "https://exoscale.com/compliance", zelf: true }],
  },
  ovh: {
    naam: "OVHcloud", bedrijf: { naam: "OVH Groupe SA", land: "FR" }, eigenaar: { wie: "Familie Klaba", land: "FR", soort: "Familie en beurs" }, europa: ["FR", "DE", "PL"], buiten: ["GB", "US", "CA", "AU"],
    feiten: {
      eigenaar: { tekst: "De familie Klaba heeft 74,3%. De rest staat vooral op de beurs in Parijs.", datum: "2026-10-23", bron: "https://corporate.ovhcloud.com/en/investor-relations/shareholders-and-governance/", zelf: true },
      recht: { tekst: "Frans bedrijf, met dochterbedrijven in de VS en Canada. Een rechter in Canada eiste in 2025 gegevens van servers in Frankrijk. OVHcloud ging in beroep. In april 2026 was daar nog geen uitspraak.", datum: "2026-04-22", bron: "https://www.julien.org/blog/industry-perspectives/2026-04-22_ten-percent-sovereign/", via: "artikel van Julien Simon" },
      centra: { tekst: "Onder meer Frankrijk, Duitsland en Polen. Ook buiten de EU, zoals in het VK, Canada en Australië.", datum: "2025-11", bron: "https://www.heise.de/en/news/Canadian-Court-OVHcloud-from-France-must-hand-over-user-data-11092029.html", via: "artikel van Heise en de regiolijst van OVHcloud" },
    },
    keuren: [seal(3, "Niveau 3 van 4, als partner van Post Telecom in Luxemburg. Niet voor alles wat OVHcloud verkoopt."),
      { keur: "SecNumCloud", stand: "deels", tekst: "Ja, voor drie diensten. Niet voor de gewone Public Cloud die Eigen Cloud gebruikt.", ...ANSSI },
      { keur: "C5", stand: "ja", tekst: "Ja, en ook SOC 2. Voor welke diensten staat er niet bij.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/ovhcloud-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 3 februari 2027.", datum: "2026-12-23", bron: "https://c9group.dev/en/articles/ovhcloud-european-cloud-review", via: "onderzoek van c9group" }],
  },
  transip: {
    naam: "TransIP", bedrijf: { naam: "TransIP B.V.", land: "NL" }, eigenaar: { wie: "Investeerder Hg, via team.blue", land: "GB", soort: "Investeerders", onzeker: true }, europa: ["NL"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Onderdeel van team.blue uit België. Daarvan is het Britse Hg de grootste investeerder. Een Canadees pensioenfonds heeft 20%, de oprichters en het bestuur hebben de rest.", datum: "2024-07-12", bron: "https://siliconcanals.com/?p=51521", via: "artikel van Silicon Canals" },
      recht: { tekst: "Nederlands bedrijf. Of het Verenigd Koninkrijk via de eigenaar iets kan eisen, hebben we niet kunnen vaststellen.", datum: "2024-07-12", bron: "https://siliconcanals.com/?p=51521", via: "artikel van Silicon Canals" },
      centra: { tekst: "Drie datacenters in Amsterdam. Bestanden in de opslag staan in alle drie.", datum: "2026-12-27", bron: "https://www.transip.eu/knowledgebase/ams-vs-ams2", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "ISO 27001", stand: "ja", tekst: "Ja. Ook NEN 7510, voor gegevens uit de zorg.", datum: "2026-12-27", bron: "https://press.team.blue/178126-transip-is-now-iso-27001-and-nen-7510-certified", zelf: true }],
  },
  leaseweb: {
    naam: "Leaseweb", bedrijf: { naam: "Leaseweb Netherlands B.V.", land: "NL" }, eigenaar: { wie: "Ocom B.V. in Amsterdam", land: "NL", soort: "Eigen bedrijf", onzeker: true }, europa: ["NL", "DE"], buiten: ["GB", "US", "CA", "SG", "JP", "AU"],
    feiten: {
      eigenaar: { tekst: "Van het Nederlandse Ocom. Een van de oprichters is nog steeds de directeur. Wie de aandelen heeft, is niet openbaar.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", via: "onderzoek van c9group" },
      recht: { tekst: "Nederlands bedrijf, met zusterbedrijven in onder meer de VS, Canada en het VK. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", via: "onderzoek van c9group" },
      centra: { tekst: "Nederland en Duitsland. Ook in het VK, de VS, Canada, Singapore, Japan en Australië. Je cloud gebruikt alleen Amsterdam en Duitsland.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", via: "onderzoek van c9group" },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "nee", tekst: "Nee, niet gevonden.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "deels", tekst: "Ja, maar volgens dit onderzoek niet voor de cloudservers en de opslag die Eigen Cloud gebruikt.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/leaseweb-european-cloud-review", via: "onderzoek van c9group" }],
  },
  aws: {
    naam: "Amazon Web Services", bedrijf: { naam: "Amazon Web Services", land: "US" }, eigenaar: { wie: "Amazon", land: "US", soort: "Beursgenoteerd" }, europa: ["DE", "IE", "FR", "SE", "IT", "ES", "CH"], buiten: ["US", "GB", "CA", "SG", "AU"],
    feiten: {
      eigenaar: { tekst: "Van Amazon, een Amerikaans beursbedrijf.", datum: "2025-12-31", bron: "https://s2.q4cdn.com/299287126/files/doc_financials/2026/ar/Amazon-2025-Annual-Report.pdf", zelf: true },
      recht: { tekst: "Valt onder Amerikaans recht. Amazon heeft ook een aparte Europese cloud (European Sovereign Cloud) met een Duits bedrijf, maar ook dat is van Amazon.", datum: "2026-12-23", bron: "https://www.aboutamazon.eu/news/aws/built-operated-controlled-and-secured-in-europe-aws-unveils-new-sovereign-controls-and-governance-structure-for-the-aws-european-sovereign-cloud", zelf: true },
      centra: { tekst: "Zeven Europese landen, waaronder Duitsland, Ierland en Frankrijk; niet Nederland. Daarbuiten over de hele wereld.", datum: "2026-12-22", bron: "https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html", zelf: true },
    },
    keuren: [geenSeal, { keur: "C5", stand: "ja", tekst: "Ja, type 2, tot en met september 2026.", datum: "2026-12-21", bron: "https://aws.amazon.com/blogs/security/aws-achieves-2026-c5-type-2-attestation-report-with-186-services-in-scope/", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-10-25", bron: "https://docs.aws.amazon.com/whitepapers/latest/gxp-systems-on-aws/aws-certifications-and-attestations.html", zelf: true }],
  },
  azure: {
    naam: "Microsoft Azure", bedrijf: { naam: "Microsoft", land: "US" }, eigenaar: { wie: "Microsoft", land: "US", soort: "Beursgenoteerd" }, europa: ["NL", "IE", "DE", "FR", "AT", "BE", "DK", "IT", "NO", "PL", "ES", "SE", "CH"], buiten: ["US", "GB"],
    feiten: {
      eigenaar: { tekst: "Van Microsoft, een Amerikaans beursbedrijf.", datum: "2026-12-23", bron: "https://www.techzine.eu/news/privacy-compliance/133348/as-expected-microsoft-cannot-guarantee-data-sovereignty-in-the-eu" },
      recht: { tekst: "Valt onder Amerikaans recht. Microsoft zei in 2025 in de Franse Senaat dat het niet kan garanderen dat Europese gegevens buiten bereik van de VS blijven.", datum: "2025-07-28", bron: "https://www.techzine.eu/news/privacy-compliance/133348/as-expected-microsoft-cannot-guarantee-data-sovereignty-in-the-eu" },
      centra: { tekst: "Dertien Europese landen, waaronder Nederland. Daarbuiten over de hele wereld.", datum: "2026-12-21", bron: "https://learn.microsoft.com/azure/reliability/regions-list", zelf: true },
    },
    keuren: [geenSeal, { keur: "C5", stand: "ja", tekst: "Ja. De datum van het laatste rapport staat er niet bij.", datum: "2025-03-21", bron: "https://learn.microsoft.com/compliance/regulatory/offering-c5-germany", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2023-05-26", bron: "https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-iso-27001", zelf: true }],
  },
  google: {
    naam: "Google Cloud", bedrijf: { naam: "Google", land: "US" }, eigenaar: { wie: "Alphabet", land: "US", soort: "Beursgenoteerd" }, europa: ["BE", "NL", "DE", "FI", "SE", "FR", "IT", "ES", "PL", "CH"], buiten: ["US", "GB"],
    feiten: {
      eigenaar: { tekst: "Van Alphabet, een Amerikaans beursbedrijf.", datum: "2025-12-31", bron: "https://s206.q4cdn.com/479360582/files/doc_financials/2025/q4/GOOG-10-K-2025.pdf", zelf: true },
      recht: { tekst: "Valt onder Amerikaans recht, ook voor gegevens in Europa.", datum: "2026-12-22", bron: "https://www.justice.gov/criminal/media/999616/dl" },
      centra: { tekst: "Tien Europese landen, waaronder Nederland en België. Daarbuiten over de hele wereld.", datum: "2026-12-15", bron: "https://docs.cloud.google.com/workstations/docs/locations", zelf: true },
    },
    keuren: [{ ...geenSeal, tekst: "Niet voor Google Cloud zelf. Een Europese variant op techniek van Google (S3NS, van Thales) kreeg niveau 2 van 4." },
      { keur: "C5", stand: "ja", tekst: "Ja. De datum van het rapport staat er niet bij.", datum: "2026-12-23", bron: "https://cloud.google.com/security/compliance/bsi-c5?hl=en", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-10-26", bron: "https://cloud.google.com/security/compliance/iso-27001", zelf: true }],
  },
  // Wat er later bij kwam staat in een eigen bestand (aanbiederfeiten.js).
  ...MEER,
  desec: {
    naam: "deSEC", dns: true, bedrijf: { naam: "deSEC e.V.", land: "DE" }, eigenaar: { wie: "Vereniging zonder winst", land: "DE", soort: "Vereniging" }, europa: ["DE"], buiten: ["US"],
    feiten: {
      eigenaar: { tekst: "Een Duitse vereniging zonder winstoogmerk. Er is geen eigenaar.", datum: "2026-12-23", bron: "https://europeanstack.com/software/desec", via: "overzicht van europeanstack.com" },
      recht: { tekst: "Duits recht. De sleutels waarmee je adres wordt ondertekend staan op een server in Duitsland.", datum: "2025-07-25", bron: "https://talk.desec.io/t/hosted-in-the-us/1437", zelf: true },
      centra: { tekst: "Je adres staat ook op servers buiten de EU, volgens een gebruiker onder meer in de VS. Dat zijn gegevens die toch al openbaar zijn.", datum: "2025-07-25", bron: "https://talk.desec.io/t/hosted-in-the-us/1437" },
    },
    keuren: [],
  },
  openprovider: {
    naam: "Openprovider", dns: true, bedrijf: { naam: "Hosting Concepts B.V.", land: "NL" }, eigenaar: { wie: "Oprichter Arno Vis", land: "NL", soort: "Oprichter", onzeker: true }, europa: ["NL"], buiten: null,
    feiten: {
      eigenaar: { tekst: "Een besloten bedrijf uit Rotterdam, geleid door oprichter Arno Vis. Een verkoop is niet bekend; de verdeling van de aandelen ook niet.", datum: "2026-12-23", bron: "https://webhosting.today/market-insights/company/openprovider/", via: "overzicht van webhosting.today" },
      recht: { tekst: "Nederlands bedrijf. We weten niet of er dochterbedrijven buiten Europa zijn.", datum: "2025-06-06", bron: "https://www.openprovider.com/blog/openprovider-achieves-iso-iec-270012022-certification", zelf: true },
      centra: { tekst: "Onbekend: niet gevonden waar de servers staan.", datum: "2026-12-23", bron: "https://webhosting.today/market-insights/company/openprovider/" },
    },
    keuren: [{ keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2025-06-06", bron: "https://www.openprovider.com/blog/openprovider-achieves-iso-iec-270012022-certification", zelf: true }],
  },
  custom: { naam: "Eigen opslag", eigen: true, bedrijf: { naam: "Jijzelf", land: null }, eigenaar: { wie: "Jijzelf", land: null, soort: "Eigen" }, europa: [], buiten: [], feiten: {}, keuren: [] },
};

/** Een aanbieder die de eigenaar zelf toevoegde: daar weten we alleen het land van dat hij invulde. */
export const zelfOordeel = (naam, land) => ({ naam, zelf: true, bedrijf: { naam, land }, eigenaar: { wie: "Door jou toegevoegd", land, soort: "Door jou ingevuld" }, europa: inEuropa(land) ? [land] : [], buiten: null, feiten: {}, keuren: [] });
/** De eigen aanbieders van deze cloud erbij zetten, en wie weg is eruit. De server stuurt ze mee waar een scherm ze nodig heeft. */
export function zetZelf(lijst = []) {
  for (const id of Object.keys(AANBIEDERS)) if (AANBIEDERS[id].zelf) delete AANBIEDERS[id];
  for (const z of lijst) AANBIEDERS[z.id] = zelfOordeel(z.naam, z.land);
}

/** Waar elke Eigen Cloud van afhankelijk is, welke aanbieder je ook kiest. `weg`: wat er gebeurt als het wegvalt. */
export const AFHANKELIJK = [
  { naam: "GitHub", icoon: "ophalen", doet: "Programmacode en updates", bedrijf: { land: "US" }, eigenaar: { wie: "Microsoft", land: "US" }, weg: "Je cloud draait door, maar krijgt geen updates tot er een andere plek is. Een kopie van het programma staat in je eigen opslag.", datum: "2026-12-23", bron: "https://en.wikipedia.org/wiki/GitHub" },
  { naam: "Docker", icoon: "pakket", doet: "Installeert een nieuwe server", bedrijf: { land: "US" }, eigenaar: { wie: "Docker, Inc.", land: "US" }, weg: "Je servers draaien door. Een nieuwe server maken lukt dan niet zonder aanpassing.", datum: "2026-12-23", bron: "https://en.wikipedia.org/wiki/Docker,_Inc." },
  { naam: "Let's Encrypt", icoon: "slot", doet: "Certificaat voor de beveiligde verbinding", bedrijf: { land: "US" }, eigenaar: { wie: "ISRG, zonder winstoogmerk", land: "US" }, weg: "Je certificaat verloopt na een tijd. Er zijn andere uitgevers, ook in Europa. Ze kunnen je gegevens niet lezen.", datum: "2026-12-23", bron: "https://www.sovereign.tech/tech/lets-encrypt-pqc" },
  { naam: "Android", icoon: "telefoon", doet: "Je telefoon, en meldingen in de browser", bedrijf: { land: "US" }, eigenaar: { wie: "Google (Alphabet)", land: "US" }, weg: "De app komt niet uit de Play Store. Je cloud werkt ook in elke browser.", datum: "2025-12-31", bron: "https://s206.q4cdn.com/479360582/files/doc_financials/2025/q4/GOOG-10-K-2025.pdf" },
  { naam: "Hugging Face", icoon: "assistent", doet: "Model van de assistent, één keer ophalen", bedrijf: { land: "US" }, eigenaar: { wie: "Hugging Face, Inc.", land: "US" }, weg: "Een model dat je al hebt blijft werken. Je gesprekken gaan er nooit heen.", datum: "2026-12-23", bron: "https://en.wikipedia.org/wiki/HuggingFace" },
  { naam: "Ubuntu", icoon: "server", doet: "Besturingssysteem van de servers", bedrijf: { land: "GB" }, eigenaar: { wie: "Canonical", land: "GB" }, weg: "Je servers draaien door zonder nieuwe beveiligingsupdates. Er zijn andere Linux-versies.", datum: "2026-12-23", bron: "https://canonical.com/legal/companies" },
  { naam: "Quad9", icoon: "wereld", doet: "Kijkt of je domein goed staat", bedrijf: { land: "CH" }, eigenaar: { wie: "Zwitserse stichting", land: "CH" }, buiten: null, weg: "Dan gaat het via DNS4EU, uit de EU.", datum: "2021-02-17", bron: "https://ncsc.admin.ch/ncsc/en/home/aktuell/im-fokus/stiftung-quad9.html" },
];

/** De onafhankelijke maatstaven, en hoe ver ze zijn. */
export const MAATSTAVEN = [
  { naam: "EU-toets (SEAL 0 tot 4)", tekst: "Het kader van de Europese Commissie voor soevereine cloud. Acht onderdelen, van eigenaar tot techniek. Het zwakste onderdeel bepaalt het niveau. Dit is de beste maatstaf, maar alleen de vier winnaars van één aanbesteding hebben een uitslag.", datum: "2026-06-01", bron: "https://commission.europa.eu/document/download/2ad80a48-166f-4c77-a513-80c53ca2a128_en" },
  { naam: "SecNumCloud", tekst: "Het zwaarste Franse keurmerk, van de overheidsdienst ANSSI. Het eist ook bescherming tegen wetten van buiten de EU. Geldt per dienst.", datum: "2026-12-23", bron: "https://www.cloud-temple.com/en/secnumcloud-3-2-strengthening-security-and-legal-sovereignty-in-the-cloud/" },
  { naam: "C5, SOC 2 en ISO 27001", tekst: "Deze gaan over goede beveiliging, niet over wie de baas is. Ook Amerikaanse aanbieders hebben ze.", datum: "2026-12-23", bron: "https://cloud.google.com/security/compliance/bsi-c5?hl=en" },
  { naam: "EUCS", tekst: "Het Europese keurmerk voor cloud. Nog niet klaar, dus niemand heeft het.", datum: "2026-11-23", bron: "https://eurokommerz.at/blog/eu-sovereign-cloud-explained/" },
  { naam: "Europese cloudwet (CADA)", tekst: "Voorstel van juni 2026 met vier niveaus. Vanaf niveau 3 moet de eigenaar Europees zijn. Nog niet aangenomen.", datum: "2026-11-19", bron: "https://www.globalpolicywatch.com/2026/06/the-eu-cloud-and-ai-development-act-in-depth/" },
];

// ───────── Tekenen (zelfde in de cloud en de console) ─────────

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const vlag = (cc) => (/^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");
/** De landen van de EU; Noorwegen, IJsland, Liechtenstein en Zwitserland horen bij Europa maar niet bij de EU. */
export const inEu = (land) => EUROPA.has(land) && !["IS", "LI", "NO", "CH"].includes(land);
export const landNaam = (cc) => (!cc ? "Onbekend" : new Intl.DisplayNames("nl", { type: "region" }).of(cc));
const dag = (d) => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, (m || 1) - 1, dd || 1).toLocaleDateString("nl-NL", { year: "numeric", ...(m ? { month: "short" } : {}), ...(dd ? { day: "numeric" } : {}) }); };

export const SOEV_CSS = `
.sv-merk { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 1.6; white-space: nowrap; background: var(--sunk); color: var(--muted); }
.sv-merk.goed { background: var(--accent-soft); color: var(--accent); }
.sv-merk.matig { background: var(--warn-soft); color: var(--warn); }
.sv-merk.slecht { background: var(--danger-soft); color: var(--danger); }
button.sv-merk { border: 0; cursor: pointer; min-height: 28px; }
@media (max-width: 820px) { .radios label:has(> .sv-merk) { flex-wrap: nowrap; max-width: 100%; } }
.sv-lijst { list-style: none; margin: 0 0 8px; padding: 0; }
.sv-lijst li { border-bottom: 1px solid var(--line); }
.sv-lijst li > button, .sv-lijst li > div { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 50px; padding: 6px 2px; border: 0; border-radius: 0; background: none; text-align: left; color: inherit; font-weight: 400; }
.sv-lijst li > button { cursor: pointer; }
.sv-lijst .sv-naam { flex: 1; min-width: 0; }
.sv-lijst b, .sv-lijst small { display: block; }
.sv-lijst small { color: var(--muted); font-size: 13px; }
.zoeklijst { width: 100%; box-sizing: border-box; margin: 0 0 8px; }
.zoekbladen { display: flex; align-items: center; justify-content: center; gap: 14px; padding: 8px 0; }
.zoekbladen[hidden], .sv-lijst li[hidden], .items li[hidden], .pa-lijst label[hidden] { display: none; }
.sv-stand { margin: 4px 0 12px; }
.sv-stand p { margin: 6px 0 0; }
dialog.sv-dlg { width: min(560px, 94vw); max-height: 90vh; overflow: auto; padding: 20px 22px; border: 0; border-radius: 18px; background: var(--panel); color: var(--text); }
.sv-dlg h2 { margin: 0 0 4px; font-size: 20px; }
.sv-dlg dl { margin: 12px 0; }
.sv-dlg dt { margin-top: 10px; font-weight: 600; }
.sv-dlg dd { margin: 0; }
.sv-bron { display: block; color: var(--muted); font-size: 12px; }
.sv-bron a { color: inherit; }
.sv-uit { display: flex; justify-content: flex-end; }
`;

export const merk = (k) => `<span class="sv-merk ${KLASSEN[k].toon}">${KLASSEN[k].naam}</span>`;
/** Label bij een aanbieder; een tik opent de uitleg (zet `koppelSoev` op een ouder). Onbekende aanbieder: niets. */
export const merkKnop = (id) => (AANBIEDERS[id] ? `<button type="button" class="sv-merk ${KLASSEN[klasse(AANBIEDERS[id])].toon}" data-soev="${esc(id)}" aria-label="Soevereiniteit van ${esc(AANBIEDERS[id].naam)}: ${KLASSEN[klasse(AANBIEDERS[id])].naam}">${KLASSEN[klasse(AANBIEDERS[id])].naam}</button>` : "");

export const bronRegel = (f) => `<span class="sv-bron">${f.zelf ? "Volgens de aanbieder zelf" : f.via ? `Via: ${esc(f.via)}` : "Bron"}, ${dag(f.datum)}: <a href="${esc(f.bron)}" target="_blank" rel="noopener">${esc(new URL(f.bron).hostname.replace(/^www\./, ""))}</a></span>`;
const feit = (kop, f) => (f ? `<dt>${esc(kop)}</dt><dd>${esc(f.tekst)}${bronRegel(f)}</dd>` : "");

/** Waarop je een aanbieder ook kunt vinden: het land van het bedrijf en van de eigenaar, waar hij datacenters heeft, en het oordeel (zoeklijst.js). */
export const zoekWoorden = (id) => { const a = AANBIEDERS[id]; return !a || a.eigen ? "" : [a.bedrijf.naam, a.eigenaar.wie, KLASSEN[klasse(a)].naam, ...new Set([a.bedrijf.land, a.eigenaar.land, ...a.europa].filter(Boolean).map(landNaam))].join(" "); };

/** Een regel in een lijst: naam, een korte tweede regel en het oordeel. */
export const rij = (id, sub) => `<li><button type="button" data-soev="${esc(id)}"><span class="sv-naam"><b>${esc(AANBIEDERS[id].naam)}</b><small>${esc(sub)}</small></span>${merk(klasse(AANBIEDERS[id]))}</button></li>`;

export function venster(html) {
  const d = document.createElement("dialog"); d.className = "sv-dlg";
  d.innerHTML = `${html}<div class="sv-uit"><button type="button" class="btn ghost" data-dicht>Sluiten</button></div>`;
  d.querySelector("[data-dicht]").onclick = () => d.close(); d.onclose = () => d.remove();
  document.body.append(d); d.showModal(); d.scrollTop = 0; return d;
}

/** De feiten over de eigenaar, het recht en de datacenters, met bron. `keur`: ook de keurmerken; het scherm Beoordeling heeft die bij beveiliging. */
export function feitenHtml(id, keur = true) {
  const a = AANBIEDERS[id], wet = WETTEN[a.eigenaar.land];
  return `<p>${esc(KLASSEN[klasse(a)].uitleg)}</p>
    ${a.zelf ? `<p class="muted">Je voegde deze aanbieder zelf toe. We gaan uit van het land dat je invulde (${esc(landNaam(a.eigenaar.land))}) en hebben verder niets nagekeken.</p>` : a.eigen ? "" : `<dl>${feit(`Eigenaar: ${landNaam(a.eigenaar.land)}, ${a.eigenaar.soort.toLowerCase()}`, a.feiten.eigenaar)}${feit("Recht", a.feiten.recht)}${wet ? feit(wet.naam, wet) : ""}${feit("Datacenters", a.feiten.centra)}
    ${a.keuren.filter((f) => keur || !f.stand).map((f) => feit(f.keur, f)).join("")}</dl>`}`;
}
/** Alles over één aanbieder: eerst ons oordeel, daarna de feiten. */
export function toonAanbieder(id) {
  if (AANBIEDERS[id]) venster(`<h2>${esc(AANBIEDERS[id].naam)}</h2><div>${merk(klasse(AANBIEDERS[id]))}</div>${feitenHtml(id)}`);
}
export function toonAfhankelijk(i) {
  const a = AFHANKELIJK[i], k = klasse(a);
  venster(`<h2>${esc(a.naam)}</h2><div>${merk(k)}</div><dl>${feit(`Eigenaar: ${a.eigenaar.wie}, ${landNaam(a.eigenaar.land)}`, { ...a, tekst: a.doet + "." })}<dt>Als het wegvalt</dt><dd>${esc(a.weg)}</dd></dl>`);
}

/** Maak alle labels en regels in `root` aantikbaar. */
export function koppelSoev(root) {
  if (root.dataset.soevKlaar) return; root.dataset.soevKlaar = "1";
  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-soev], [data-afh]"); if (!t || !root.contains(t)) return;
    e.preventDefault(); if (t.dataset.soev) toonAanbieder(t.dataset.soev); else toonAfhankelijk(Number(t.dataset.afh));
  });
}

/** De aanbieder bij de naam van een opslag ("upcloud-europe-1"); zelfde regel als storeOfferId in src/cluster/costs.ts. */
export const bijOpslag = (naam) => Object.keys(AANBIEDERS).filter((id) => naam.startsWith(`${id}-`)).sort((x, y) => y.length - x.length)[0] ?? null;

/** Welke aanbieders een cloud gebruikt: Map van id naar rollen, plus wat we niet kennen. */
export function inGebruik({ nodes = [], stores = [], dns = [], zelf }) {
  if (zelf) zetZelf(zelf);
  const ids = new Map(), vreemd = [];
  const zet = (id, rol, naam) => { if (!id || !AANBIEDERS[id]) { if (!vreemd.includes(naam)) vreemd.push(naam); return; } const r = ids.get(id) ?? []; if (!r.includes(rol)) r.push(rol); ids.set(id, r); };
  for (const n of nodes) if (n.provider && n.provider !== "manual" && n.status !== "removed") zet(n.provider, "Servers", n.provider);
  for (const s of stores) zet(bijOpslag(s.name), s.purpose === "backup" ? "Back-up" : "Opslag", s.name);
  for (const d of dns) zet(d, "Adres (DNS)", d);
  return { ids, vreemd };
}

/** "Je cloud nu": het oordeel over het geheel en de aanbieders die meedoen. */
export function nuHtml(gebruik) {
  const { ids, vreemd } = gebruik;
  if (!ids.size && !vreemd.length) return `<p class="muted">Deze cloud draait niet bij een aanbieder die we kennen.</p>`;
  const k = zwakste([...ids.keys()].map((id) => klasse(AANBIEDERS[id])).concat(vreemd.length ? ["onbekend"] : []));
  return `<div class="sv-stand">${merk(k)}<p>${esc(KLASSEN[k].uitleg)}${ids.size + vreemd.length > 1 ? " De zwakste schakel telt." : ""}</p></div>
    <ul class="sv-lijst">${[...ids].map(([id, rollen]) => rij(id, rollen.join(", "))).join("")}${vreemd.map((n) => `<li><div><span class="sv-naam"><b>${esc(n)}</b><small>Deze aanbieder is nog niet beoordeeld</small></span>${merk("onbekend")}</div></li>`).join("")}</ul>`;
}
export const afhankelijkHtml = () => `<ul class="sv-lijst">${AFHANKELIJK.map((a, i) => `<li data-teken="${a.icoon}"><button type="button" data-afh="${i}"><span class="sv-naam"><b>${esc(a.naam)}</b><small>${vlag(a.eigenaar.land)} ${esc(a.doet)}</small></span>${merk(klasse(a))}</button></li>`).join("")}</ul>`;
/** Hoe we meten: ons oordeel, los van de onafhankelijke maatstaven. */
export const metenHtml = () => `<p>Ons oordeel volgt een vaste regel. We kijken wie de eigenaar is, onder welk recht die valt, en of het bedrijf ook buiten Europa zit. Een Amerikaanse of Chinese eigenaar is altijd "Buiten de EU". Europa is hier de EU, Noorwegen, IJsland, Liechtenstein en Zwitserland.</p>
  <ul class="sv-lijst">${MAATSTAVEN.map((m) => `<li data-teken="medaille"><div><span class="sv-naam"><b>${esc(m.naam)}</b>${esc(m.tekst)}${bronRegel(m)}</span></div></li>`).join("")}</ul>
  <p class="muted">Nagekeken op ${dag(NAGEKEKEN)}. Dit is geen juridisch advies.</p>`;
