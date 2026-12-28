/**
 * Wat we per aanbieder weten over de punten uit criteria.ts. Elk feit heeft een stand, een zin, een datum en een bron. Weten we iets niet,
 * dan staat het er niet; dan telt het als onbekend. Verander een stand alleen met een bron (AANBIEDERS-TOETSEN.md).
 *
 * Staat ergens anders en hoort hier dus niet:
 *   eigenaar, recht, datacenters en keurmerken  web/shared/soevereiniteit.js en aanbiederfeiten.js
 *   datalekken en storingen                     voorvallen.ts
 *   prijzen                                     de eigen prijslijst van elke cloud (../prijzen.ts)
 */
import type { Stand } from "./criteria.js";

/** `zelf`: de aanbieder zegt het zelf. `via`: we lazen het in een overzicht van een ander. */
export interface Feit { stand: Stand; tekst: string; datum: string; bron: string; zelf?: boolean; via?: string }
type Bron = Pick<Feit, "datum" | "bron" | "zelf" | "via">;

const OP = "2026-12-28";
/** Per aanbieder wanneer we voor het laatst alle punten hieronder hebben nagelopen (maandelijkse ronde). */
export const NAGELOPEN: Record<string, string> = Object.fromEntries(["scaleway", "hetzner", "upcloud", "exoscale", "ovh", "transip", "leaseweb", "aws", "azure", "google", "cyso", "leafcloud", "ionos", "syseleven", "infomaniak", "cloudscale", "safespring",
  "elastx", "binero", "stackit", "tcloud", "impossible", "intercolo", "storadera", "cubbit", "outscale", "clevercloud", "contabo", "digitalocean", "vultr", "akamai", "backblaze", "wasabi"].map((id) => [id, OP]));

/** Het onderzoek van c9group naar deze aanbieder. */
const c9 = (naam: string): Bron => ({ datum: "2026-10-16", bron: `https://c9group.dev/en/articles/${naam}-european-cloud-review`, via: "onderzoek van c9group" });
const eigen = (datum: string, bron: string): Bron => ({ datum, bron, zelf: true });
const ja = (tekst: string, b: Bron): Feit => ({ stand: "ja", tekst, ...b });
const deels = (tekst: string, b: Bron): Feit => ({ stand: "deels", tekst, ...b });
const nee = (tekst: string, b: Bron): Feit => ({ stand: "nee", tekst, ...b });

// Zinnen die bij veel aanbieders terugkomen, zodat ze overal hetzelfde heten en maar één keer vertaald worden.
const belooft = (pct: string, b: Bron) => ja(`Belooft dat een server ${pct}% van de tijd werkt. Lukt dat niet, dan krijg je korting.`, b);
const opslagBelooft = (pct: string, b: Bron) => ja(`Belooft dat de opslag ${pct}% van de tijd werkt. Lukt dat niet, dan krijg je korting.`, b);
const openbaar = (b: Bron) => ja("Ja, met een overzicht van eerdere storingen.", b);
const overeenkomst = (b: Bron) => ja("Ja, voor iedereen te lezen.", b);
const lijst = (b: Bron) => ja("Ja, voor iedereen te lezen.", b);
const geenLijst = (b: Bron) => nee("Een openbare lijst vonden we niet.", b);
const gratis = (b: Bron) => ja("Gratis.", b);
const perUur = (b: Bron) => ja("Je betaalt per uur of korter. Er is geen vaste looptijd.", b);

export const FEITEN: Record<string, Record<string, Feit>> = {
  scaleway: {
    belofte: deels("Voor de gewone servers die Eigen Cloud gebruikt belooft Scaleway niets. Voor opslag is dat 99,9%, voor duurdere servers 99 tot 99,5%.", eigen("2026-12-28", "https://www.scaleway.com/en/virtual-instances/sla/")),
    status: openbaar(eigen("2026-10-16", "https://status.scaleway.com/")),
    verwerker: overeenkomst(c9("scaleway")), lijst: lijst(eigen("2025-07", "https://www.scaleway.com/en/subprocessorlist/")), europa: ja("Alles staat standaard in de EU.", c9("scaleway")),
    ophalen: deels("Van een server gratis. Uit de opslag € 10 per 1.000 GB, na de eerste 75 GB.", c9("scaleway")), looptijd: perUur(c9("scaleway")),
  },
  hetzner: {
    belofte: ja("Belooft dat een cloudserver 99,9% van de tijd werkt, met korting als dat niet lukt. Voor opslag geldt dat niet.", c9("hetzner")),
    status: deels("Ja, maar je ziet alleen de laatste zeven dagen.", c9("hetzner")),
    verwerker: overeenkomst({ datum: "2026-12-03", bron: "https://euvetted.com/p/hetzner", via: "overzicht van euvetted.com" }), lijst: lijst({ datum: "2026-12-03", bron: "https://euvetted.com/p/hetzner", via: "overzicht van euvetted.com" }),
    europa: ja("Ja, als je Duitsland of Finland kiest. Andere bedrijven werken alleen mee in de VS en Singapore.", c9("hetzner")),
    ophalen: ja("20.000 GB per server per maand is gratis. Daarna € 1 per 1.000 GB.", c9("hetzner")), looptijd: perUur(c9("hetzner")),
  },
  upcloud: {
    belofte: belooft("99,99", c9("upcloud")), status: openbaar(eigen("2026-10-16", "https://status.upcloud.com/")),
    verwerker: overeenkomst(c9("upcloud")), lijst: ja("Ja. Het zijn alleen eigen dochterbedrijven, en geen daarvan werkt mee aan de Europese datacenters.", c9("upcloud")), europa: ja("Ja, gegevens blijven in het datacenter dat je kiest.", c9("upcloud")),
    ophalen: ja("Gratis bij gewoon gebruik.", c9("upcloud")), looptijd: perUur(c9("upcloud")),
  },
  exoscale: {
    belofte: belooft("99,95", c9("exoscale")), status: openbaar(eigen("2026-12-28", "https://exoscalestatus.com/incidents")),
    verwerker: overeenkomst(c9("exoscale")), lijst: deels("Ja, maar twee bedrijven die op de site genoemd worden staan er niet op.", c9("exoscale")), europa: ja("Al zijn datacenters staan in Europa.", eigen("2026-12-23", "https://exoscale.com/compliance")),
    ophalen: deels("Ongeveer 1.000 GB per server per maand is gratis. Daarna ongeveer € 21 per 1.000 GB.", c9("exoscale")), looptijd: perUur(c9("exoscale")),
  },
  ovh: {
    belofte: belooft("99,99", c9("ovhcloud")), status: openbaar(eigen("2026-10-16", "https://www.status-ovhcloud.com/")),
    verwerker: overeenkomst(c9("ovhcloud")), lijst: lijst(c9("ovhcloud")), europa: deels("Meestal wel. Dochterbedrijven in Canada en het VK kunnen meewerken.", c9("ovhcloud")),
    ophalen: gratis(c9("ovhcloud")), looptijd: perUur(c9("ovhcloud")),
  },
  transip: {
    belofte: belooft("99,99", eigen("2023-10", "https://transip.nl/beschikbaarheidsregeling")), status: nee("Een openbare pagina met storingen vonden we niet.", { datum: "2026-12-28", bron: "https://statusgator.com/services/transip", via: "overzicht van StatusGator" }),
    verwerker: ja("Ja, voor elke klant.", eigen("2025-03", "https://transip.nl/algemene-voorwaarden/")), lijst: geenLijst(eigen("2026-12-28", "https://transip.eu/legal-and-security/")), europa: ja("Al zijn datacenters staan in Amsterdam.", eigen("2026-12-27", "https://www.transip.eu/knowledgebase/ams-vs-ams2")),
    looptijd: ja("Je betaalt per maand en kunt elke maand opzeggen.", eigen("2025-03", "https://transip.nl/algemene-voorwaarden/")),
  },
  leaseweb: {
    belofte: belooft("99,99", c9("leaseweb")), status: deels("Ja, maar eerdere storingen zie je alleen als klant.", c9("leaseweb")),
    verwerker: ja("Ja, het staat in de voorwaarden.", c9("leaseweb")), lijst: nee("Alleen op aanvraag.", c9("leaseweb")), europa: ja("Ja, gegevens blijven in Nederland.", c9("leaseweb")),
    ophalen: ja("1.000 GB per maand is gratis. Daarna € 2,20 per 1.000 GB.", c9("leaseweb")), looptijd: perUur(c9("leaseweb")),
  },
  aws: {
    belofte: deels("99,5% voor één server. Pas met servers op twee plekken is het 99,99%.", eigen("2022-05-25", "https://aws.amazon.com/ec2-sla/")),
    verwerker: ja("Ja, het hoort vanzelf bij de voorwaarden.", eigen("2018-05-22", "https://aws.amazon.com/blogs/security/aws-gdpr-data-processing-addendum")), lijst: lijst(eigen("2026-12-14", "https://aws.amazon.com/compliance/sub-processors/")),
    europa: deels("Meestal wel. Voor hulp, verbetering en een paar diensten kan er iets naar de VS en andere landen.", eigen("2026-12-14", "https://aws.amazon.com/compliance/sub-processors/")),
    ophalen: deels("100 GB per maand is gratis, daarna is het duur. Ga je helemaal weg, dan is het gratis na een aanvraag.", eigen("2026-12-28", "https://aws.amazon.com/blogs/aws/free-data-transfer-out-to-internet-when-moving-out-of-aws")),
  },
  azure: {
    belofte: belooft("99,9", { datum: "2026-12-28", bron: "https://opsiocloud.com/sv/knowledge-base/vad-ar-azure-sla/", via: "overzicht van Opsio" }),
    europa: deels("Meestal wel. Voor beveiliging, hulp en beheer gaat er soms iets naar andere landen.", eigen("2026-12-09", "https://learn.microsoft.com/en-us/privacy/eudb/eu-data-boundary-transfers-for-all-services")),
    ophalen: deels("100 GB per maand is gratis, daarna is het duur. Ga je helemaal weg, dan is het gratis na een aanvraag.", eigen("2026-10-27", "https://azure.microsoft.com/en-us/pricing/details/bandwidth/")),
  },
  google: {
    belofte: belooft("99,9", eigen("2026-10-14", "https://cloud.google.com/compute/sla")), status: openbaar(eigen("2026-12-28", "https://status.cloud.google.com")),
    verwerker: overeenkomst(eigen("2026-12-28", "https://cloud.google.com/terms/data-processing-terms")), lijst: lijst(eigen("2026-08-20", "https://cloud.google.com/terms/subprocessors")),
    europa: nee("Bedrijven in onder meer India en de VS kunnen erbij als ze helpen.", eigen("2026-08-20", "https://cloud.google.com/terms/subprocessors")),
    ophalen: deels("Bij gewoon gebruik is het duur. Ga je helemaal weg, dan is het gratis.", eigen("2024-01-11", "https://cloud.google.com/blog/products/networking/eliminating-data-transfer-fees-when-migrating-off-google-cloud")),
  },
  cyso: {
    belofte: deels("99,99%, maar alleen met servers op twee plekken. Voor één server belooft Cyso niets.", c9("cyso-cloud")), status: openbaar(eigen("2026-10-16", "https://status.cyso.cloud")),
    verwerker: deels("Een eigen overeenkomst vonden we niet. Er staat alleen een artikel in de voorwaarden.", c9("cyso-cloud")), lijst: nee("Alleen een lijst uit 2018. Of die nog klopt is niet duidelijk.", c9("cyso-cloud")),
    ophalen: deels("Van een server gratis. Uit de opslag € 55 per 1.000 GB.", c9("cyso-cloud")), looptijd: deels("Je betaalt per uur, maar in de voorwaarden staat een looptijd van een jaar.", c9("cyso-cloud")),
  },
  leafcloud: {
    belofte: belooft("99,9", eigen("2026-06-15", "https://www.leaf.cloud/downloads/compliance/Leafcloud_SLA_06152026.pdf")), status: ja("Ja.", eigen("2026-12-28", "https://www.leaf.cloud/compliance")),
    verwerker: overeenkomst(eigen("2024", "https://www.leaf.cloud/compliance")), lijst: geenLijst(eigen("2026-12-28", "https://www.leaf.cloud/compliance")),
  },
  ionos: {
    belofte: belooft("99,95", c9("ionos")), status: openbaar(eigen("2026-12-14", "https://status.ionos.cloud/history")),
    verwerker: ja("Ja, het staat in de voorwaarden.", c9("ionos")), lijst: ja("Ja. Alleen het moederbedrijf werkt mee.", c9("ionos")), europa: ja("Ja, tenzij een dienst niet anders kan.", c9("ionos")),
    ophalen: deels("2.000 GB per maand is gratis. Daarna ongeveer € 31 per 1.000 GB.", c9("ionos")), looptijd: perUur(c9("ionos")),
  },
  syseleven: { belofte: belooft("99,95", eigen("2025-11-17", "https://www.syseleven.de/wp-content/uploads/2026/02/20251117_Service-Level-Agreement_LKO_v1.pdf")) },
  infomaniak: {
    belofte: belooft("99,99", c9("infomaniak")), status: ja("Ja, met de storingen van de laatste 60 dagen.", c9("infomaniak")),
    verwerker: overeenkomst(c9("infomaniak")), lijst: geenLijst(c9("infomaniak")), europa: ja("Ja, buiten Europa mag alleen met jouw toestemming.", c9("infomaniak")),
    ophalen: ja("Van een server gratis. Uit de opslag is 10.000 GB per maand gratis.", c9("infomaniak")), looptijd: perUur(c9("infomaniak")),
  },
  cloudscale: {
    belofte: belooft("99,99", eigen("2021-03-26", "https://www.cloudscale.ch/en/tos.pdf")),
    verwerker: overeenkomst(eigen("2023-09-01", "https://www.cloudscale.ch/de/avv.pdf")), lijst: nee("In de overeenkomst staan geen namen.", eigen("2023-09-01", "https://www.cloudscale.ch/de/avv.pdf")),
  },
  safespring: {
    belofte: belooft("99,99", eigen("2026-10-29", "https://www.safespring.com/compliance/service_level_agreement")),
    verwerker: overeenkomst(eigen("2026-10-29", "https://www.safespring.com/compliance/data_processing_agreement/")), lijst: lijst(eigen("2026-10-29", "https://www.safespring.com/compliance/data_processing_agreement/")), europa: ja("Ja, er gaat niets naar buiten Europa.", eigen("2026-10-29", "https://www.safespring.com/compliance/data_processing_agreement/")),
  },
  elastx: {
    belofte: deels("99,5% voor één server. Pas met servers op twee plekken is het 99,99%.", c9("elastx")), status: openbaar(eigen("2026-10-16", "https://status.elastx.se/")),
    verwerker: deels("Alleen op aanvraag.", c9("elastx")), lijst: nee("Er is geen lijst. Volgens Elastx werkt er niemand mee aan gegevens van klanten.", c9("elastx")),
    ophalen: nee("Ongeveer € 45 per 1.000 GB, en brengen kost net zoveel.", c9("elastx")), looptijd: ja("Je betaalt per uur, en opzeggen kan met 30 dagen.", c9("elastx")),
  },
  binero: {
    verwerker: overeenkomst(eigen("2022-09", "https://binero.com/wp-content/uploads/2023/09/dpa-bineroab-2022-09-incl-appendix.pdf")), lijst: ja("Ja. Er staat één bedrijf uit Denemarken op.", eigen("2022-09", "https://binero.com/wp-content/uploads/2023/09/dpa-bineroab-2022-09-incl-appendix.pdf")),
  },
  stackit: {
    belofte: opslagBelooft("99,9", c9("stackit")), status: openbaar(eigen("2026-10-16", "https://status.stackit.cloud/")),
    verwerker: overeenkomst(c9("stackit")), lijst: ja("Ja, met veertien bedrijven, allemaal in de EU.", c9("stackit")), europa: ja("Ja, buiten Europa mag alleen met jouw toestemming.", c9("stackit")),
    ophalen: gratis(c9("stackit")), looptijd: perUur(c9("stackit")),
  },
  tcloud: {
    belofte: deels("99,95% is een streven. Geld terug krijg je alleen met een duurder contract.", c9("t-cloud-public")), status: openbaar(eigen("2026-10-16", "https://status.otc-service.com")),
    verwerker: overeenkomst(c9("t-cloud-public")), lijst: ja("Ja, met alleen bedrijven in de EU.", c9("t-cloud-public")), europa: ja("Ja, er gaat niets naar een land zonder goede privacywet.", c9("t-cloud-public")),
    ophalen: deels("Bij gewoon gebruik ongeveer € 74 per 1.000 GB. Stap je helemaal over, dan is het gratis.", c9("t-cloud-public")), looptijd: ja("Je betaalt per uur, en opzeggen kan met vier weken.", c9("t-cloud-public")),
  },
  impossible: { status: openbaar(eigen("2026-12-28", "https://status.impossiblecloud.com/incidents/236826")), ophalen: ja("Gratis bij gewoon gebruik.", eigen("2026-12-28", "https://impossiblecloud.com/features")) },
  intercolo: {
    belofte: deels("99,95%, maar of je geld terugkrijgt staat er niet bij.", eigen("2026-12-28", "https://intercolo.de/llms-full.txt")), status: ja("Ja.", eigen("2026-12-28", "https://intercolo.de/llms-full.txt")),
    verwerker: ja("Ja, voor elke klant.", eigen("2026-12-28", "https://intercolo.de/llms-full.txt")),
    ophalen: ja("Elke maand mag je zoveel ophalen als er staat. Daarna € 2,99 per 1.000 GB.", eigen("2026-12-28", "https://intercolo.de/llms-full.txt")), looptijd: ja("Je betaalt vooraf, zonder vaste looptijd.", eigen("2026-12-28", "https://intercolo.de/llms-full.txt")),
  },
  storadera: { ophalen: gratis({ datum: "2026-12-28", bron: "https://euro-stack.com/solutions/storadera", via: "overzicht van euro-stack.com" }) },
  cubbit: { belofte: opslagBelooft("99,95", eigen("2024-10-08", "https://www.cubbit.io/legal/service-level-agreement")) },
  outscale: { status: openbaar(eigen("2026-12-28", "https://status.outscale.com/")) },
  clevercloud: {
    belofte: opslagBelooft("99,9", c9("clever-cloud")), status: openbaar(eigen("2026-10-16", "https://www.clevercloudstatus.com/")),
    verwerker: overeenkomst(c9("clever-cloud")), lijst: lijst(c9("clever-cloud")), europa: deels("Je bestanden wel. Voor telefoon en klantbeheer werken er twee Amerikaanse bedrijven mee.", c9("clever-cloud")),
    ophalen: deels("Bij gewoon gebruik € 90 per 1.000 GB. Ga je helemaal weg, dan is het gratis na een aanvraag.", c9("clever-cloud")), looptijd: perUur(c9("clever-cloud")),
  },
  contabo: {
    belofte: deels("99,9% per jaar, maar er staat niets over geld terug.", eigen("2025-12", "https://contabo.com/en-us/legal/terms-and-conditions/")),
    verwerker: ja("Ja, voor elke klant.", eigen("2025-12", "https://contabo.com/en-us/legal/terms-and-conditions/")), looptijd: deels("Minstens een maand, en opzeggen moet vier weken vooraf.", eigen("2025-12", "https://contabo.com/en-us/legal/terms-and-conditions/")),
  },
  digitalocean: {
    belofte: belooft("99,99", eigen("2025-06-03", "https://www.digitalocean.com/sla/cpu-droplets")), status: openbaar(eigen("2026-12-28", "https://status.digitalocean.com")),
    verwerker: overeenkomst(eigen("2026-10-14", "https://digitalocean.com/legal/data-processing-agreement")), lijst: lijst(eigen("2026-10-14", "https://digitalocean.com/legal/data-processing-agreement")), europa: nee("Gegevens mogen naar de VS.", eigen("2026-10-14", "https://digitalocean.com/legal/data-processing-agreement")),
    ophalen: deels("Elke server heeft een ruim tegoed. Daarna ongeveer € 10 per 1.000 GB.", eigen("2026-12-28", "https://docs.digitalocean.com/platform/billing/bandwidth/")),
  },
  vultr: {
    belofte: ja("Belooft 100%. Je krijgt korting die oploopt met de duur van de storing.", eigen("2026-12-28", "https://www.vultr.com/company/sla/")), status: ja("Ja.", eigen("2026-12-28", "https://www.vultr.com/trust-center/")),
    verwerker: deels("Alleen op aanvraag.", eigen("2026-12-28", "https://www.vultr.com/trust-center/")), lijst: geenLijst(eigen("2026-12-28", "https://www.vultr.com/trust-center/")),
  },
  akamai: { belofte: ja("Belooft dat een server 99,99% van de tijd werkt, met korting als dat niet lukt. Voor opslag geldt dat niet.", eigen("2026-02-20", "https://www.akamai.com/legal/sla-compute")) },
  backblaze: {
    belofte: opslagBelooft("99,9", eigen("2019-03-27", "https://www.backblaze.com/company/sla.html")),
    verwerker: overeenkomst(eigen("2022-09-20", "https://www.backblaze.com/company/policy/dpa-for-eea-eu-residents")), lijst: lijst(eigen("2026-11-10", "https://www.backblaze.com/company/policy/subprocessors")),
    europa: deels("Je bestanden staan in Amsterdam, maar gegevens over je account staan in de VS.", eigen("2026-11-10", "https://www.backblaze.com/company/policy/subprocessors")),
  },
  wasabi: {},
};
