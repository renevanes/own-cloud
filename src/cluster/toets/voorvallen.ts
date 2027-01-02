/**
 * Datalekken en storingen bij aanbieders. De wekelijkse ronde vult dit aan (AANBIEDERS-TOETSEN.md); een regel eruit halen hoeft nooit, want na
 * TELT_MEE (criteria.ts) telt hij vanzelf niet meer mee. Een overname hoort niet hier maar in web/shared/soevereiniteit.js.
 *
 * `ernst`
 *   2  lek: iemand kwam binnen bij de cloud zelf, of bij gegevens of sleutels van klanten daar. Storing: langer dan vier uur konden klanten niet bij hun servers of
 *      opslag, of konden ze geen nieuwe servers maken.
 *   1  lek: klein, of bij een andere dienst van hetzelfde bedrijf. Storing: korter, een klein deel, of alleen het beheer.
 *   0  alleen vermelden, bijvoorbeeld een claim die de aanbieder tegenspreekt. Telt niet mee.
 */
export interface Voorval { aanbieder: string; soort: "lek" | "storing"; datum: string; ernst: 0 | 1 | 2; tekst: string; bron: string; via?: string }

/** Per aanbieder wanneer we voor het laatst naar nieuws zochten. Staat hij hier niet, dan weten we het niet en telt dat als onbekend. */
const OP = "2027-01-01";
export const GEZOCHT: Record<string, string> = Object.fromEntries(["scaleway", "hetzner", "upcloud", "exoscale", "ovh", "transip", "leaseweb", "aws", "azure", "google", "cyso", "leafcloud", "ionos", "syseleven", "infomaniak", "cloudscale", "safespring",
  "elastx", "binero", "stackit", "tcloud", "impossible", "intercolo", "storadera", "cubbit", "outscale", "clevercloud", "contabo", "digitalocean", "vultr", "akamai", "backblaze", "wasabi"].map((id) => [id, OP]));
/** Waar we zoeken als er niets te melden is. */
export const OVERZICHT = { bron: "https://cyberoutages.com/sector/data-centers", via: "overzicht van cyberoutages.com en nieuws" };

const c9 = (naam: string) => ({ bron: `https://c9group.dev/en/articles/${naam}-european-cloud-review`, via: "onderzoek van c9group" });
const gart = { bron: "https://gartsolutions.com/european-cloud-outages-2026-reliability-report/", via: "overzicht van Gart Solutions" };

export const VOORVALLEN: Voorval[] = [
  { aanbieder: "ionos", soort: "lek", datum: "2026-12-03", ernst: 2, tekst: "Iemand brak in bij de cloud en kon bij inloggegevens en instellingen. Of er ook bestanden van klanten zijn bekeken, wordt nog onderzocht.", bron: "https://www.ionos.de/newsroom/news/angriff-durch-cyberkriminelle-bei-ionos-schutzmassnahmen-fuer-kunden-eingeleitet/" },
  { aanbieder: "ionos", soort: "storing", datum: "2026-11-29", ernst: 2, tekst: "Na de inbraak werkten delen van de cloud dagenlang niet of beperkt.", bron: "https://breachnews.com/cyber-attacks/ionos-public-cloud-cyberattack/" },
  { aanbieder: "impossible", soort: "lek", datum: "2026-11-30", ernst: 2, tekst: "Iemand kwam binnen via een zwakke plek in software van een ander bedrijf, en kon bij gegevens over accounts. Bij de bestanden kwam volgens het onderzoek niemand.", bron: "https://status.impossiblecloud.com/incidents/257746" },
  { aanbieder: "impossible", soort: "storing", datum: "2026-11-30", ernst: 2, tekst: "Bijna 46 uur kon niemand bij zijn opslag, omdat alle sleutels geblokkeerd waren.", bron: "https://sliplane.io/blog/object-storage-outage-postmortem", via: "verslag van klant Sliplane" },
  { aanbieder: "contabo", soort: "lek", datum: "2026-11-14", ernst: 2, tekst: "Iemand had bijna 20 uur toegang tot het interne netwerk. Contabo verving alle wachtwoorden voor het beheer van servers en mailde klanten die meer risico liepen. Het zag geen aanwijzingen dat persoonsgegevens zijn gelekt.", bron: "https://help.contabo.com/en/support/solutions/articles/103000426255-potential-security-incident-of-14-november-2026-resolved-" },
  { aanbieder: "infomaniak", soort: "lek", datum: "2026-12-04", ernst: 1, tekst: "Van een paar honderd klanten met een website zijn back-ups van de database gestolen, met de sleutel erbij. De cloud zelf was niet geraakt.", bron: "https://infomaniakstatus.com/en/l1jPWM4PEW/" },
  { aanbieder: "infomaniak", soort: "storing", datum: "2026-04-08", ernst: 2, tekst: "De opslag werkte ruim twaalf uur niet.", ...c9("infomaniak") },
  { aanbieder: "infomaniak", soort: "storing", datum: "2026-07-13", ernst: 1, tekst: "In één datacenter was de verbinding bijna twee dagen slecht.", ...c9("infomaniak") },
  { aanbieder: "ovh", soort: "lek", datum: "2026-03-24", ernst: 0, tekst: "Iemand zei gegevens van klanten te hebben. OVHcloud vond daar geen bewijs voor.", bron: "https://www.secure.com/news/ovhcloud-data-breach-claim" },
  { aanbieder: "ovh", soort: "lek", datum: "2026-10-19", ernst: 1, tekst: "Iemand verstopte anderhalf uur lang schadelijke software in een hulpprogramma van OVHcloud. Wie het toen ophaalde, kon wachtwoorden en sleutels kwijtraken.", bron: "https://www.helpnetsecurity.com/2026/10/21/ovhcloud-cli-github-malware/", via: "bericht van Help Net Security" },
  { aanbieder: "ovh", soort: "storing", datum: "2026-01-12", ernst: 2, tekst: "Ruim 17 uur waren servers op veertien plekken niet te bereiken.", ...c9("ovhcloud") },
  { aanbieder: "ovh", soort: "storing", datum: "2026-09-23", ernst: 1, tekst: "In Parijs werkte het netwerk ruim drie uur slecht.", ...c9("ovhcloud") },
  { aanbieder: "ovh", soort: "storing", datum: "2026-12-30", ernst: 1, tekst: "In Parijs gaf de opslag ongeveer negen uur lang vaker fouten.", bron: "https://public-cloud.status-ovhcloud.com/incidents/1tjh337j3691" },
  { aanbieder: "scaleway", soort: "storing", datum: "2026-05-22", ernst: 1, tekst: "In één datacenter in Parijs viel bijna twee uur de stroom uit.", ...c9("scaleway") },
  { aanbieder: "scaleway", soort: "storing", datum: "2026-07-21", ernst: 1, tekst: "In één datacenter in Parijs ging het beheer van servers ongeveer acht uur niet goed.", ...c9("scaleway") },
  { aanbieder: "scaleway", soort: "storing", datum: "2026-12-24", ernst: 1, tekst: "Websites op gedeelde hosting lagen er bijna zes dagen uit. Dat was om veiligheidsredenen, maar welke zei Scaleway niet. Gewone servers en opslag werkten door.", bron: "https://status.scaleway.com/incidents/qpv2jpwqt48z" },
  { aanbieder: "hetzner", soort: "storing", datum: "2026-11-27", ernst: 2, tekst: "Van juni tot eind november konden sommige klanten geen nieuwe servers maken, omdat er te weinig hardware was.", bron: "https://status.hetzner.com/incident/0a75c7ae-3377-41dc-aabe-601063724d24" },
  { aanbieder: "hetzner", soort: "storing", datum: "2026-12-26", ernst: 1, tekst: "In één datacenter in Duitsland werkte een deel van de opslag ruim 18 uur niet goed.", bron: "https://pingoru.io/providers/hetzner/incidents/1006802" },
  { aanbieder: "upcloud", soort: "storing", datum: "2026-01-20", ernst: 2, tekst: "Door problemen met certificaten werkten diensten in alle datacenters ongeveer 17 uur niet goed.", ...c9("upcloud") },
  { aanbieder: "upcloud", soort: "storing", datum: "2026-08-25", ernst: 2, tekst: "In Frankfurt had de opslag onder de servers ongeveer zeven uur een storing.", ...c9("upcloud") },
  { aanbieder: "upcloud", soort: "storing", datum: "2026-12-23", ernst: 1, tekst: "In Helsinki waren sommige servers ongeveer zes uur traag of niet te bereiken.", bron: "https://status.upcloud.com/incidents/0ccpqrldfq47" },
  { aanbieder: "exoscale", soort: "storing", datum: "2026-09-01", ernst: 1, tekst: "Het beheer was in alle datacenters ongeveer zeven uur niet te gebruiken. Servers werkten door.", ...c9("exoscale") },
  { aanbieder: "leaseweb", soort: "storing", datum: "2026-06-29", ernst: 1, tekst: "Het klantportaal werkte een paar keer een paar uur niet.", ...c9("leaseweb") },
  { aanbieder: "aws", soort: "storing", datum: "2026-01-28", ernst: 1, tekst: "In Ierland hadden meerdere diensten ongeveer vijf uur last van een storing.", ...gart },
  { aanbieder: "azure", soort: "storing", datum: "2026-12-14", ernst: 2, tekst: "In Nederland waren inloggen en veel diensten ongeveer vijf uur niet te bereiken.", bron: "https://cyberoutages.com/incident/out-azure-dns-west-europe-dec14-2026" },
  { aanbieder: "azure", soort: "storing", datum: "2026-09-30", ernst: 2, tekst: "Op 18 plekken, waarvan zeven in Europa, werkten verbindingen ongeveer zeven uur niet.", ...gart },
  { aanbieder: "google", soort: "storing", datum: "2026-07-15", ernst: 2, tekst: "In Nederland vielen bijna 15 uur de stroom en koeling van een datacenter uit.", bron: "https://status.cloud.google.com/incidents/3BvH3LVGcupoYqV6F4Nw" },
  { aanbieder: "google", soort: "lek", datum: "2026-12-24", ernst: 1, tekst: "Iemand kwam in een testomgeving en nam code mee van twee AI-modellen. Bij gegevens van klanten kwam volgens Google niemand.", bron: "https://www.sec.gov/Archives/edgar/data/1652044/000165204426000091/goog-20261224.htm" },
  { aanbieder: "cyso", soort: "storing", datum: "2026-09-05", ernst: 1, tekst: "Anderhalf uur was er geen verkeer tussen Amsterdam en Frankfurt.", ...c9("cyso-cloud") },
  { aanbieder: "elastx", soort: "storing", datum: "2026-06-24", ernst: 1, tekst: "De opslag gaf twee dagen lang af en toe fouten.", ...c9("elastx") },
  { aanbieder: "stackit", soort: "storing", datum: "2026-07-08", ernst: 2, tekst: "In één regio werkten beheer, databases en een deel van de opslag ruim 17 uur niet goed.", ...c9("stackit") },
  { aanbieder: "tcloud", soort: "storing", datum: "2026-05-07", ernst: 2, tekst: "Door een brand in Almere was een datacenter bijna vier weken uit.", ...c9("t-cloud-public") },
  { aanbieder: "clevercloud", soort: "storing", datum: "2026-09-22", ernst: 1, tekst: "De opslag en het beheer werkten anderhalf uur niet goed.", ...c9("clever-cloud") },
  { aanbieder: "cloudscale", soort: "storing", datum: "2026-09-04", ernst: 1, tekst: "In één datacenter kwamen schijven ruim acht uur niet goed aan servers vast. De meeste servers werkten door.", bron: "https://status.vshn.net/incidents/247998", via: "melding van klant VSHN" },
  { aanbieder: "digitalocean", soort: "storing", datum: "2026-12-10", ernst: 2, tekst: "In Amsterdam waren servers, opslag en databases urenlang slecht te bereiken.", bron: "https://www.dutchitchannel.nl/news/767169/digitalocean-kampt-met-netwerkstoring-in-amsterdamse-regio" },
  { aanbieder: "vultr", soort: "storing", datum: "2026-07-06", ernst: 1, tekst: "In Amsterdam was er ongeveer een uur storing.", bron: "https://isdown.app/status/vultr/incidents/617939-amsterdam-outage" },
  { aanbieder: "wasabi", soort: "storing", datum: "2026-05-27", ernst: 1, tekst: "Het beheer in Amsterdam gaf ongeveer zeven uur af en toe fouten.", bron: "https://isdown.app/status/wasabi/outage-history" },
  { aanbieder: "backblaze", soort: "storing", datum: "2026-08-17", ernst: 2, tekst: "In Amsterdam mislukte ruim negen dagen een deel van het brengen en ophalen van bestanden.", bron: "https://pingoru.io/providers/backblaze/outage-history" },
  { aanbieder: "backblaze", soort: "lek", datum: "2026-12-03", ernst: 1, tekst: "Wie op de website een bestand aanklikte, stuurde zonder het te weten de naam ervan naar LinkedIn. Backblaze heeft dat weggehaald. De bestanden zelf gingen niet mee.", bron: "https://www.tomshardware.com/tech-industry/cyber-security/linkedin-tracking-pixel-caught-leaking-private-backblaze-b2-file-names-and-ids-repeat-of-2021-facebook-mishap-lands-amid-tos-backlash-over-ad-sales-and-ai", via: "bericht van Tom's Hardware" },
  { aanbieder: "akamai", soort: "lek", datum: "2026-12-20", ernst: 1, tekst: "Iemand kwam binnen bij Guardicore, een andere dienst van Akamai. Bij klanten kwam volgens Akamai niemand. Het onderzoek loopt nog.", bron: "https://www.akamaistatus.com/incidents/pzz0wgbr70h6" },
  { aanbieder: "outscale", soort: "storing", datum: "2026-12-01", ernst: 1, tekst: "Bij Parijs werkte het beheer ongeveer drie uur langzaam.", bron: "https://isdown.app/status/3ds-outscale/incidents/702662-eu-west-2-incident-api-degradation", via: "overzicht van IsDown" },
];
