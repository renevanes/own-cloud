/**
 * De feiten achter het oordeel over de aanbieders die er op 27-12-2026 bij kwamen. Vorm en regels staan in soevereiniteit.js, dat ze in zijn
 * lijst opneemt; hier staan alleen gegevens, zodat dat bestand leesbaar blijft.
 */

const SEAL = "https://commission.europa.eu/news-and-media/news/commission-advances-cloud-sovereignty-through-strategic-procurement-2026-04-17_en";
const geenSeal = { keur: "EU-toets", niveau: null, tekst: "Geen beoordeling gevonden. Alleen de vier winnaars van één grote aanbesteding hebben er een.", datum: "2026-04-17", bron: SEAL };
const CLOUD_ACT = { tekst: "Valt onder Amerikaans recht, ook voor gegevens in Europa.", datum: "2026-12-22", bron: "https://www.justice.gov/criminal/media/999616/dl" };

export const MEER = {
  cyso: {
    naam: "Cyso Cloud", bedrijf: { naam: "Cyso Group B.V.", land: "NL" }, eigenaar: { wie: "Cyso Group uit Alkmaar", land: "NL", soort: "Eigen bedrijf", onzeker: true }, europa: ["NL"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Volgens dit overzicht helemaal in Nederlandse handen. Wie de aandelen heeft, staat er niet bij.", datum: "2026-12-27", bron: "https://european.cloud/cyso-cloud", via: "overzicht van european.cloud" },
      recht: { tekst: "Nederlands bedrijf. Geen vestiging buiten Nederland gevonden.", datum: "2026-12-27", bron: "https://european.cloud/cyso-cloud", via: "overzicht van european.cloud" },
      centra: { tekst: "Nederland. Je cloud gebruikt Amsterdam.", datum: "2026-12-27", bron: "https://european.cloud/cyso-cloud", via: "overzicht van european.cloud" },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja. Ook NEN 7510, voor gegevens uit de zorg.", datum: "2026-12-27", bron: "https://european.cloud/cyso-cloud", via: "overzicht van european.cloud" },
      { keur: "SOC 2", stand: "ja", tekst: "Ja, type 2. Het rapport is alleen op aanvraag te lezen.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/cyso-cloud-european-cloud-review", via: "onderzoek van c9group" }],
  },
  leafcloud: {
    naam: "Leafcloud", bedrijf: { naam: "Leafcloud B.V.", land: "NL" }, eigenaar: { wie: "Oprichters en The Sharing Group", land: "NL", soort: "Oprichters", onzeker: true }, europa: ["NL"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Het Nederlandse The Sharing Group kocht in januari 2025 een minderheid van de aandelen. Hoe de rest verdeeld is, is niet openbaar.", datum: "2025-01-21", bron: "https://siliconcanals.com/the-sharing-group-acquires-stake-in-leafcloud/", via: "artikel van Silicon Canals" },
      recht: { tekst: "Nederlands bedrijf. Er is geen Amerikaans moederbedrijf en er zijn geen Amerikaanse investeerders.", datum: "2026-12-26", bron: "https://leaf.cloud/faq", zelf: true },
      centra: { tekst: "Amsterdam.", datum: "2026-12-26", bron: "https://leaf.cloud/faq", zelf: true },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-26", bron: "https://leaf.cloud/faq", zelf: true },
      { keur: "SOC 2", stand: "ja", tekst: "Ja, type 2. Het rapport is alleen op aanvraag te lezen.", datum: "2024", bron: "https://www.leaf.cloud/compliance", zelf: true }],
  },
  ionos: {
    naam: "IONOS Cloud", bedrijf: { naam: "IONOS SE", land: "DE" }, eigenaar: { wie: "United Internet", land: "DE", soort: "Beursgenoteerd" }, europa: ["DE", "FR", "ES"], buiten: ["GB", "US", "CA", "MX"],
    feiten: {
      eigenaar: { tekst: "Onderdeel van United Internet. Daarvan heeft oprichter Ralph Dommermuth 48,94%.", datum: "2025-12-31", bron: "https://report.united-internet.de/annual-report/2025/management-report/disclosures-required-by-takeover-law.html", zelf: true },
      recht: { tekst: "Duits bedrijf, ook actief in de VS, Canada, Mexico en het VK. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2025-12-31", bron: "https://report.united-internet.de/annual-report/2025/management-report/group-and-company-profile/business-model.html", zelf: true },
      centra: { tekst: "Duitsland, Frankrijk en Spanje. Ook in het VK en de VS.", datum: "2026-12-27", bron: "https://cloud.ionos.com/data-centers", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "deels", tekst: "Type 1: de opzet is gekeurd, nog niet of het in de praktijk ook zo gaat.", datum: "2026-05-28", bron: "https://c9group.dev/en/articles/ionos-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 13 september 2028.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/ionos-european-cloud-review", via: "onderzoek van c9group" }],
  },
  syseleven: {
    naam: "SysEleven (secunet)", bedrijf: { naam: "SysEleven GmbH", land: "DE" }, eigenaar: { wie: "Giesecke+Devrient, via secunet", land: "DE", soort: "Beursgenoteerd" }, europa: ["DE"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Van secunet, een Duits beveiligingsbedrijf. Het Duitse Giesecke+Devrient heeft daar sinds 2009 de meerderheid van.", datum: "2026-12-27", bron: "https://en.wikipedia.org/wiki/Secunet_Security_Networks", via: "Wikipedia" },
      recht: { tekst: "Duits bedrijf. Geen vestiging buiten Duitsland gevonden.", datum: "2026-12-27", bron: "https://en.wikipedia.org/wiki/Secunet_Security_Networks", via: "Wikipedia" },
      centra: { tekst: "Duitsland: Hamburg en Düsseldorf.", datum: "2026-12-27", bron: "https://documentation.syseleven.de/en/discover/apis-and-regions/openstack/", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "ja", tekst: "Ja, voor alle clouddiensten.", datum: "2025", bron: "https://www.secunet.com/en/about-us/press/article/compliance-fuer-souveraene-cloud-dienste-syseleven-und-secunet-jetzt-mit-it-grundschutz-iso-27001-und-c5", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2025", bron: "https://www.secunet.com/en/about-us/press/article/compliance-fuer-souveraene-cloud-dienste-syseleven-und-secunet-jetzt-mit-it-grundschutz-iso-27001-und-c5", zelf: true }],
  },
  infomaniak: {
    naam: "Infomaniak", bedrijf: { naam: "Infomaniak Network SA", land: "CH" }, eigenaar: { wie: "Stichting en medewerkers", land: "CH", soort: "Stichting" }, europa: ["CH"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Sinds mei 2026 heeft de Infomaniak-stichting de meeste stemmen. Er zijn geen investeerders van buiten.", datum: "2026-05-13", bron: "https://news.infomaniak.com/en/infomaniak-foundation-sovereign-cloud/", zelf: true },
      recht: { tekst: "Zwitsers bedrijf. De EU erkent de Zwitserse privacywet als gelijkwaardig.", datum: "2026-05-13", bron: "https://news.infomaniak.com/en/infomaniak-foundation-sovereign-cloud/", zelf: true },
      centra: { tekst: "Alleen Zwitserland, in eigen datacenters.", datum: "2026-05-13", bron: "https://news.infomaniak.com/en/infomaniak-foundation-sovereign-cloud/", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "nee", tekst: "Nee, niet gevonden.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/infomaniak-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 29 maart 2027.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/infomaniak-european-cloud-review", via: "onderzoek van c9group" }],
  },
  cloudscale: {
    naam: "cloudscale.ch", bedrijf: { naam: "cloudscale.ch AG", land: "CH" }, eigenaar: { wie: "Niet openbaar", land: null, soort: "Onbekend", onzeker: true }, europa: ["CH"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Een besloten bedrijf uit Zürich. Wie de aandelen heeft, vonden we niet.", datum: "2026-12-27", bron: "https://cloudscale.ch/en/about" },
      recht: { tekst: "Zwitsers bedrijf, met alles in Zwitserland.", datum: "2026-12-27", bron: "https://cloudscale.ch/en/about", zelf: true },
      centra: { tekst: "Zwitserland: Rümlang bij Zürich, en Lupfig.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/cloudscale", via: "overzicht van europeanpurpose.com" },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/cloudscale", via: "overzicht van europeanpurpose.com" }],
  },
  safespring: {
    naam: "Safespring", bedrijf: { naam: "Safespring AB", land: "SE" }, eigenaar: { wie: "Netteam Sweden AB", land: "SE", soort: "Eigen bedrijf" }, europa: ["SE", "NO"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Dochterbedrijf van het Zweedse Netteam.", datum: "2026-12-27", bron: "https://www.bolagsfakta.se/5590750245-Safespring_AB", via: "Zweeds bedrijvenregister Bolagsfakta" },
      recht: { tekst: "Zweeds bedrijf. Geen vestiging buiten Europa gevonden.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/safespring", via: "overzicht van europeanpurpose.com" },
      centra: { tekst: "Zweden. Voor opslag ook Noorwegen.", datum: "2026-12-27", bron: "https://www.safespring.com/en/services/storage/", zelf: true },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/safespring", via: "overzicht van europeanpurpose.com" }],
  },
  elastx: {
    naam: "Elastx", bedrijf: { naam: "Elastx AB", land: "SE" }, eigenaar: { wie: "Zweedse eigenaren", land: "SE", soort: "Eigen bedrijf", onzeker: true }, europa: ["SE"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Volgens Elastx zelf in Zweedse handen. Wie de aandelen heeft, staat er niet bij.", datum: "2026-12-27", bron: "https://elastx.se/en/about-elastx", zelf: true },
      recht: { tekst: "Zweeds bedrijf. Geen vestiging buiten Zweden gevonden.", datum: "2026-12-27", bron: "https://elastx.se/en/about-elastx", zelf: true },
      centra: { tekst: "Drie datacenters bij Stockholm.", datum: "2026-12-27", bron: "https://elastx.se/en/about-elastx", zelf: true },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-27", bron: "https://elastx.se/en/about-elastx", zelf: true },
      { keur: "C5", stand: "nee", tekst: "Nee, niet gevonden.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/elastx-european-cloud-review", via: "onderzoek van c9group" }],
  },
  binero: {
    naam: "Binero", bedrijf: { naam: "Binero Group AB", land: "SE" }, eigenaar: { wie: "TiliaFlore AB", land: "SE", soort: "Beursgenoteerd" }, europa: ["SE"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Het Zweedse TiliaFlore heeft 50,8%. De rest staat op de beurs.", datum: "2026-12-27", bron: "https://www.inderes.dk/en/companies/Binero-Group/ownership", via: "overzicht van Inderes" },
      recht: { tekst: "Zweeds bedrijf. Geen vestiging buiten Zweden gevonden.", datum: "2026-12-27", bron: "https://www.inderes.dk/en/companies/Binero-Group/ownership", via: "overzicht van Inderes" },
      centra: { tekst: "Twee datacenters bij Stockholm.", datum: "2026-12-27", bron: "https://docs.binero.com/regions-and-availability-zones.html", zelf: true },
    },
    keuren: [geenSeal],
  },
  stackit: {
    naam: "STACKIT", bedrijf: { naam: "Schwarz Digits", land: "DE" }, eigenaar: { wie: "Schwarz Gruppe", land: "DE", soort: "Familie" }, europa: ["DE", "AT"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Van de Schwarz Gruppe, het bedrijf achter Lidl en Kaufland. Er zijn geen investeerders van buiten.", datum: "2026-12-26", bron: "https://stackit.com/en/facts", zelf: true },
      recht: { tekst: "Duits bedrijf. Geen datacenter buiten de EU gevonden.", datum: "2026-12-26", bron: "https://stackit.com/en/facts", zelf: true },
      centra: { tekst: "Duitsland en Oostenrijk.", datum: "2026-12-26", bron: "https://stackit.com/en/facts", zelf: true },
    },
    keuren: [geenSeal, { keur: "C5", stand: "ja", tekst: "Ja, type 2.", datum: "2026-12-26", bron: "https://stackit.com/en/facts", zelf: true }, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-26", bron: "https://stackit.com/en/facts", zelf: true }],
  },
  tcloud: {
    naam: "T Cloud Public (Telekom)", bedrijf: { naam: "T-Systems International GmbH", land: "DE" }, eigenaar: { wie: "Deutsche Telekom", land: "DE", soort: "Beursgenoteerd" }, europa: ["DE", "NL"], buiten: ["US"],
    feiten: {
      eigenaar: { tekst: "Van Deutsche Telekom. De Duitse staat heeft daar 27,8% van, de rest staat op de beurs.", datum: "2024-06-04", bron: "https://en.wikipedia.org/wiki/Deutsche_Telekom", via: "Wikipedia" },
      recht: { tekst: "Duits bedrijf. Het moederbedrijf heeft ook de meerderheid van T-Mobile in de VS. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2026-12-21", bron: "https://en.wikipedia.org/wiki/Deutsche_Telekom", via: "Wikipedia" },
      centra: { tekst: "Duitsland en Nederland.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/t-cloud-public", via: "overzicht van europeanpurpose.com" },
    },
    keuren: [geenSeal,
      { keur: "C5", stand: "ja", tekst: "Ja, type 2. Het rapport is alleen op aanvraag te lezen.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/t-cloud-public-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 3 december 2027.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/t-cloud-public-european-cloud-review", via: "onderzoek van c9group" }],
  },
  impossible: {
    naam: "Impossible Cloud", bedrijf: { naam: "Impossible Cloud GmbH", land: "DE" }, eigenaar: { wie: "Oprichters en investeerders", land: "DE", soort: "Investeerders", onzeker: true }, europa: ["DE", "NL", "FR", "DK"], buiten: ["GB"],
    feiten: {
      eigenaar: { tekst: "Van de oprichters en Europese investeerders, waaronder die van Giesecke+Devrient. De precieze verdeling is niet openbaar.", datum: "2026-12-27", bron: "https://www.impossiblecloud.com/about-us", zelf: true },
      recht: { tekst: "Duits bedrijf uit Hamburg. Je kunt er ook opslag buiten Europa kiezen. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2026-12-27", bron: "https://www.impossiblecloud.com/about-us", zelf: true },
      centra: { tekst: "Duitsland, Nederland, Frankrijk en Denemarken. Ook in het VK en verder buiten Europa.", datum: "2026-12-27", bron: "https://www.impossiblecloud.com/about-us", zelf: true },
    },
    keuren: [geenSeal, { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-27", bron: "https://www.impossiblecloud.com/about-us", zelf: true }],
  },
  intercolo: {
    naam: "Intercolo", bedrijf: { naam: "intercolo GmbH", land: "DE" }, eigenaar: { wie: "Duits bedrijf uit Frankfurt", land: "DE", soort: "Eigen bedrijf", onzeker: true }, europa: ["DE"], buiten: [],
    feiten: {
      eigenaar: { tekst: "Een klein besloten bedrijf uit Frankfurt. Wie de aandelen heeft, is niet openbaar.", datum: "2026-12-27", bron: "https://intercolo.de/object-storage", zelf: true },
      recht: { tekst: "Duits bedrijf. Geen vestiging buiten Duitsland gevonden.", datum: "2026-12-27", bron: "https://intercolo.de/object-storage", zelf: true },
      centra: { tekst: "Frankfurt, op eigen servers.", datum: "2026-12-27", bron: "https://intercolo.de/object-storage", zelf: true },
    },
    keuren: [geenSeal],
  },
  storadera: {
    naam: "Storadera", bedrijf: { naam: "Storadera OÜ", land: "EE" }, eigenaar: { wie: "Oprichter Tommi Kannisto en investeerders", land: "EE", soort: "Oprichter", onzeker: true }, europa: ["EE"], buiten: null,
    feiten: {
      eigenaar: { tekst: "Van de oprichter, met investeerders uit Estland en Finland.", datum: "2022-04-05", bron: "https://www.storagenewsletter.com/2022/04/05/start-up-profile-storadera/", via: "artikel van StorageNewsletter" },
      recht: { tekst: "Estisch bedrijf. We weten niet of er dochterbedrijven buiten Europa zijn.", datum: "2022-04-05", bron: "https://www.storagenewsletter.com/2022/04/05/start-up-profile-storadera/", via: "artikel van StorageNewsletter" },
      centra: { tekst: "Je cloud gebruikt Tallinn in Estland. Er waren plannen voor meer plekken, ook in de VS; of die er zijn weten we niet.", datum: "2022-04-05", bron: "https://www.storagenewsletter.com/2022/04/05/start-up-profile-storadera/", via: "artikel van StorageNewsletter" },
    },
    keuren: [geenSeal],
  },
  cubbit: {
    naam: "Cubbit", bedrijf: { naam: "Cubbit S.r.l.", land: "IT" }, eigenaar: { wie: "Oprichters en investeerders", land: "IT", soort: "Investeerders", onzeker: true }, europa: ["IT"], buiten: null,
    feiten: {
      eigenaar: { tekst: "Van de oprichters en investeerders, waaronder de Italiaanse staatsbank CDP en twee Britse fondsen. De verdeling is niet openbaar.", datum: "2024-07-16", bron: "https://blog.cubbit.io/cubbit-round/", zelf: true },
      recht: { tekst: "Italiaans bedrijf uit Bologna. We weten niet of er dochterbedrijven buiten Europa zijn.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/cubbit", via: "overzicht van europeanpurpose.com" },
      centra: { tekst: "Je bestanden worden in stukken verdeeld over meer datacenters. In welk land, spreek je af als je bestelt.", datum: "2026-12-27", bron: "https://europeanpurpose.com/tool/cubbit", via: "overzicht van europeanpurpose.com" },
    },
    keuren: [geenSeal],
  },
  outscale: {
    naam: "OUTSCALE", bedrijf: { naam: "Outscale SAS", land: "FR" }, eigenaar: { wie: "Dassault Systèmes", land: "FR", soort: "Beursgenoteerd" }, europa: ["FR"], buiten: ["US", "JP"],
    feiten: {
      eigenaar: { tekst: "Van het Franse softwarebedrijf Dassault Systèmes.", datum: "2026-12-27", bron: "https://en.outscale.com/storage/", zelf: true },
      recht: { tekst: "Frans bedrijf, met ook servers in de VS en Japan. Of een rechter daar iets kan eisen, hangt van de zaak af.", datum: "2021-12-20", bron: "https://en.outscale.com/press-releases/archives/3ds-outscale-french-leader-guaranteeing-fully-trusted-cloud-around-the-world/", zelf: true },
      centra: { tekst: "Bij Parijs, met een apart deel voor de overheid. Ook in de VS en Japan.", datum: "2021-12-20", bron: "https://en.outscale.com/press-releases/archives/3ds-outscale-french-leader-guaranteeing-fully-trusted-cloud-around-the-world/", zelf: true },
    },
    keuren: [geenSeal, { keur: "SecNumCloud", stand: "deels", tekst: "Ja, voor de plek die voor de overheid is.", datum: "2023-12", bron: "https://www.3ds.com/newsroom/press-releases/outscale-first-cloud-qualified-secnumcloud-32", zelf: true },
      { keur: "SOC 2", stand: "ja", tekst: "Ja, type 2.", datum: "2026-08-26", bron: "https://en.outscale.com/our-certifications/", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-08-26", bron: "https://en.outscale.com/our-certifications/", zelf: true }],
  },
  clevercloud: {
    naam: "Clever Cloud", bedrijf: { naam: "Clever Cloud SAS", land: "FR" }, eigenaar: { wie: "Niet openbaar", land: null, soort: "Onbekend", onzeker: true }, europa: ["FR"], buiten: null,
    feiten: {
      eigenaar: { tekst: "Een besloten bedrijf uit Nantes. Wie de aandelen heeft, vonden we niet.", datum: "2026-12-27", bron: "https://www.clever.cloud/about/" },
      recht: { tekst: "Frans bedrijf, met kantoren in vijf Franse steden.", datum: "2026-12-27", bron: "https://www.clever.cloud/about/", zelf: true },
      centra: { tekst: "De opslag staat in Frankrijk.", datum: "2026-12-27", bron: "https://clever.cloud/product/cellar-object-storage/", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "SecNumCloud", stand: "nee", tekst: "Nog niet. De aanvraag loopt.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/clever-cloud-european-cloud-review", via: "onderzoek van c9group" },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 14 maart 2027.", datum: "2026-10-16", bron: "https://c9group.dev/en/articles/clever-cloud-european-cloud-review", via: "onderzoek van c9group" }],
  },
  contabo: {
    naam: "Contabo", bedrijf: { naam: "Contabo GmbH", land: "DE" }, eigenaar: { wie: "Investeerder KKR", land: "US", soort: "Investeerders" }, europa: ["DE"], buiten: ["US"],
    feiten: {
      eigenaar: { tekst: "Het Amerikaanse KKR kocht in 2022 de meerderheid.", datum: "2022-06-08", bron: "https://irei.com/news/kkr-acquire-majority-stake-global-cloud-infrastructure-hosting-provider/", via: "artikel van IREI" },
      recht: { tekst: "Duits bedrijf met een Amerikaanse eigenaar.", datum: "2022-06-08", bron: "https://irei.com/news/kkr-acquire-majority-stake-global-cloud-infrastructure-hosting-provider/", via: "artikel van IREI" },
      centra: { tekst: "Duitsland. Ook buiten Europa, zoals in de VS.", datum: "2026-12-27", bron: "https://contabo.com/en/object-storage", zelf: true },
    },
    keuren: [geenSeal],
  },
  digitalocean: {
    naam: "DigitalOcean", bedrijf: { naam: "DigitalOcean Holdings, Inc.", land: "US" }, eigenaar: { wie: "DigitalOcean", land: "US", soort: "Beursgenoteerd" }, europa: ["NL", "DE"], buiten: ["US", "GB", "CA", "SG", "IN"],
    feiten: {
      eigenaar: { tekst: "Een Amerikaans beursbedrijf.", datum: "2026-12-21", bron: "https://en.wikipedia.org/wiki/DigitalOcean", via: "Wikipedia" }, recht: CLOUD_ACT,
      centra: { tekst: "Amsterdam en Frankfurt. Ook in het VK, de VS, Canada, Singapore en India.", datum: "2026-12-21", bron: "https://en.wikipedia.org/wiki/DigitalOcean", via: "Wikipedia" },
    },
    keuren: [geenSeal,
      { keur: "SOC 2", stand: "ja", tekst: "Ja.", datum: "2026-12-28", bron: "https://www.digitalocean.com/trust/controls", zelf: true }],
  },
  vultr: {
    naam: "Vultr", bedrijf: { naam: "The Constant Company, LLC", land: "US" }, eigenaar: { wie: "Een besloten Amerikaans bedrijf", land: "US", soort: "Besloten" }, europa: ["NL", "DE", "FR", "SE", "PL", "ES"], buiten: ["US", "GB"],
    feiten: {
      eigenaar: { tekst: "Een besloten bedrijf uit de Amerikaanse staat Florida.", datum: "2026-12-27", bron: "https://en.wikipedia.org/wiki/Vultr", via: "Wikipedia" }, recht: CLOUD_ACT,
      centra: { tekst: "Zes landen in de EU, waaronder Nederland. Ook in het VK, de VS en verder over de hele wereld.", datum: "2026-12-27", bron: "https://www.vultr.com/features/datacenter-locations/", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "SOC 2", stand: "ja", tekst: "Ja, type 2.", datum: "2026-12-28", bron: "https://www.vultr.com/trust-center/", zelf: true },
      { keur: "ISO 27001", stand: "ja", tekst: "Ja.", datum: "2026-12-28", bron: "https://www.vultr.com/trust-center/", zelf: true }],
  },
  akamai: {
    naam: "Akamai (Linode)", bedrijf: { naam: "Akamai Technologies, Inc.", land: "US" }, eigenaar: { wie: "Akamai", land: "US", soort: "Beursgenoteerd" }, europa: ["NL", "DE", "FR", "SE", "IT", "ES"], buiten: ["US", "GB"],
    feiten: {
      eigenaar: { tekst: "Een Amerikaans beursbedrijf. Het kocht Linode in 2022.", datum: "2026-12-14", bron: "https://en.wikipedia.org/wiki/Akamai_Technologies", via: "Wikipedia" }, recht: CLOUD_ACT,
      centra: { tekst: "Zes landen in de EU, waaronder Nederland. Ook in het VK, de VS en verder over de hele wereld.", datum: "2026-12-27", bron: "https://www.akamai.com/why-akamai/global-infrastructure/availability", zelf: true },
    },
    keuren: [geenSeal],
  },
  backblaze: {
    naam: "Backblaze B2", bedrijf: { naam: "Backblaze, Inc.", land: "US" }, eigenaar: { wie: "Backblaze", land: "US", soort: "Beursgenoteerd" }, europa: ["NL"], buiten: ["US", "CA"],
    feiten: {
      eigenaar: { tekst: "Een Amerikaans beursbedrijf.", datum: "2026-12-14", bron: "https://en.wikipedia.org/wiki/Backblaze", via: "Wikipedia" }, recht: CLOUD_ACT,
      centra: { tekst: "Eén datacenter in Europa, in Amsterdam. De andere staan in de VS en Canada.", datum: "2026-12-14", bron: "https://en.wikipedia.org/wiki/Backblaze", via: "Wikipedia" },
    },
    keuren: [geenSeal],
  },
  wasabi: {
    naam: "Wasabi", bedrijf: { naam: "Wasabi Technologies LLC", land: "US" }, eigenaar: { wie: "Oprichters en investeerders", land: "US", soort: "Investeerders" }, europa: ["NL", "DE", "FR", "IT"], buiten: ["US", "GB"],
    feiten: {
      eigenaar: { tekst: "Een besloten bedrijf uit Boston, van de oprichters en investeerders.", datum: "2026-12-14", bron: "https://en.wikipedia.org/wiki/Wasabi_Technologies", via: "Wikipedia" }, recht: CLOUD_ACT,
      centra: { tekst: "Nederland, Duitsland, Frankrijk en Italië. Ook in het VK, de VS en verder over de hele wereld.", datum: "2026-12-27", bron: "https://docs.wasabi.com/docs/may-2026-wasabi-pricing.md", zelf: true },
    },
    keuren: [geenSeal,
      { keur: "ISO 27001", stand: "ja", tekst: "Ja, tot 9 juni 2028.", datum: "2026-12-28", bron: "https://docs.wasabi.com/docs/what-third-party-compliances-have-been-attained-by-wasabi", zelf: true }],
  },
};
