/**
 * De normen en wetten waar je cloud op voorbereid is, en wat ze betekenen voor wie de cloud gebruikt. Alles hier is voorbereiding: een certificaat
 * krijgt een organisatie van een auditor, nooit een app.
 *
 * `kies`: hier kan de eigenaar zelf mee te maken hebben, en de onderwerpen (onderwerpen.ts) zeggen welk stuk ervan ze raken. De andere gaan over de
 * app zelf en zijn het werk van de maker; hoe het daarmee staat, staat in COMPLIANCE.md.
 *
 * Een norm verandert soms. Bij elk staat wanneer we het nakeken en waar; loop ze na bij een nieuwe uitgave.
 */
export interface Norm { id: NormId; naam: string; /** In een paar woorden, voor in een lijst. */ kort: string; /** Voor wie het geldt. */ voor: string; /** Wie het controleert, en hoe. */ toets: string; versie: string; bron: string; kies: boolean }
export type NormId = "avg" | "iso27001" | "iso27701" | "cloud" | "nen7510" | "bio2" | "soc2" | "cbw" | "cra" | "dataact" | "asvs" | "toegankelijk";
export const NAGEKEKEN = "2026-12-28";

export const NORMEN: Norm[] = [
  { id: "avg", naam: "De AVG", kort: "De privacywet", kies: true, versie: "Verordening (EU) 2016/679",
    voor: "Iedereen die voor zijn werk gegevens van mensen bewaart, ook een zzp'er. Voor puur privégebruik geldt hij niet.",
    toets: "Er is geen verplicht certificaat. De Autoriteit Persoonsgegevens kan vragen hoe je het geregeld hebt, en je klanten ook.",
    bron: "https://eur-lex.europa.eu/eli/reg/2016/679/oj" },
  { id: "iso27001", naam: "ISO 27001", kort: "Informatiebeveiliging", kies: true, versie: "ISO/IEC 27001:2022, met de wijziging van 2024",
    voor: "Wie aan klanten wil laten zien dat de beveiliging op orde is. Veel grotere klanten vragen erom.",
    toets: "Een erkende auditor controleert je organisatie in twee rondes, en komt daarna elk jaar terug. Een certificaat geldt drie jaar.",
    bron: "https://www.iso.org/standard/27001" },
  { id: "cloud", naam: "ISO 27017 en 27018", kort: "Extra regels voor de cloud", kies: true, versie: "ISO/IEC 27017:2026 en ISO/IEC 27018:2025",
    voor: "Wie een clouddienst levert of gebruikt. Ze vullen ISO 27001 aan: wie doet wat, en hoe ga je om met gegevens van klanten.",
    toets: "Meestal samen met een controle voor ISO 27001.",
    bron: "https://webstore.ansi.org/preview-pages/ISO/preview_ISO+IEC+27017-2026.pdf" },
  { id: "iso27701", naam: "ISO 27701", kort: "Privacy aantoonbaar geregeld", kies: true, versie: "ISO/IEC 27701:2025",
    voor: "Wie wil laten zien dat ook de privacy geregeld is. Sinds 2025 kan dat ook zonder ISO 27001.",
    toets: "Een erkende auditor, net als bij ISO 27001.",
    bron: "https://www.dnv.com/assurance/Management-Systems/new-iso/transition/revision-of-iso-iec-27701/" },
  { id: "nen7510", naam: "NEN 7510", kort: "Informatiebeveiliging in de zorg", kies: true, versie: "NEN 7510:2024",
    voor: "Zorgverleners, en wie voor hen gegevens over gezondheid bewaart. Je cloud is geen patiëntendossier: wie elk dossier opende houdt hij niet bij, en dat vraagt NEN 7513 wel.",
    toets: "Zorgverleners moeten eraan voldoen. Een certificaat is mogelijk en volgt ISO 27001, met eisen voor de zorg erbij. Certificaten van de oude uitgave vervallen op 20 februari 2027.",
    bron: "https://brandcompliance.com/docs/overgang-nen-7510-1-2024" },
  { id: "bio2", naam: "BIO2", kort: "Informatiebeveiliging bij de overheid", kies: true, versie: "BIO2 versie 1.3",
    voor: "Gemeenten, provincies, waterschappen en het Rijk. Lever je aan hen, dan vragen ze jou om hetzelfde.",
    toets: "De overheid controleert zichzelf en legt verantwoording af. Jij toont het aan via je contract, vaak met ISO 27001.",
    bron: "https://www.nldigitalgovernment.nl/overview/government-information-security-baseline/" },
  { id: "cbw", naam: "Cyberbeveiligingswet", kort: "De Nederlandse wet bij NIS2", kies: true, versie: "In werking sinds 15 augustus 2026",
    voor: "Bedrijven vanaf 50 mensen of 10 miljoen euro omzet in belangrijke sectoren. Sommige diensten vallen er altijd onder, hoe klein ook, zoals DNS en domeinnamen. Lever je aan zo'n bedrijf, dan kan het jou om bewijs vragen.",
    toets: "Een toezichthouder kan controleren en boetes geven. Je meldt een ernstig voorval binnen 24 uur.",
    bron: "https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht" },
  { id: "soc2", naam: "SOC 2", kort: "Verslag voor klanten in Amerika", kies: true, versie: "Trust Services Criteria 2017 (uitleg uit 2022)",
    voor: "Wie zaken doet met Amerikaanse bedrijven. In Europa vragen klanten vaker om ISO 27001.",
    toets: "Een accountant schrijft een verslag. Bij type 2 kijkt die ook of het maandenlang goed ging. Er komt een nieuwe versie, naar verwachting voor verslagen na 2027.",
    bron: "https://cloudsecurityalliance.org/articles/soc-2-is-getting-an-update-what-the-revised-trust-services-criteria-mean-for-your-organization" },
  { id: "cra", naam: "Cyber Resilience Act", kort: "Veilige software en apparaten", kies: false, versie: "Verordening (EU) 2024/2847",
    voor: "De maker van Eigen Cloud: de app en het programma op je computer, met wat daarbij hoort.",
    toets: "De maker meldt misbruikte fouten sinds 11 september 2026 binnen 24 uur. De andere eisen gelden vanaf 11 december 2027.",
    bron: "https://digital-strategy.ec.europa.eu/en/factpages/cyber-resilience-act-implementation" },
  { id: "dataact", naam: "Data Act", kort: "Overstappen naar een andere cloud", kies: false, versie: "Verordening (EU) 2023/2854",
    voor: "Aanbieders die een Eigen Cloud verhuren. Een klant moet met al zijn gegevens weg kunnen.",
    toets: "Een toezichthouder kan controleren. Vanaf 12 januari 2027 mag overstappen niets extra kosten.",
    bron: "https://www.dlapiper.com/en-ae/insights/publications/law-in-tech/2026/cloud-exit-under-the-eu-data-act" },
  { id: "asvs", naam: "OWASP ASVS", kort: "Checklist voor veilige software", kies: false, versie: "Versie 5.0.0",
    voor: "De maker van Eigen Cloud. Beveiligers gebruiken deze lijst om een app te testen.",
    toets: "Er is geen certificaat. Het is een lijst waarmee iemand van buiten de app kan nalopen.",
    bron: "https://github.com/OWASP/ASVS" },
  { id: "toegankelijk", naam: "EN 301 549", kort: "Bruikbaar voor iedereen", kies: false, versie: "V4.1.1, met WCAG 2.2 niveau AA",
    voor: "De maker van Eigen Cloud, en overheden die software kopen. Het gaat om werken met een toetsenbord, een schermlezer of slechte ogen.",
    toets: "Met een onderzoek door iemand die de app met hulpmiddelen gebruikt.",
    bron: "https://www.deque.com/blog/en-301-549-v4-1-1-is-final-what-changed-what-it-means-and-what-you-should-do/" },
];
export const normVan = (id: string) => NORMEN.find((n) => n.id === id);
export const KIESBAAR = NORMEN.filter((n) => n.kies).map((n) => n.id);
/** Waar je mee begint: de wet die bijna altijd geldt, en de norm waar klanten het vaakst om vragen. */
export const STANDAARD: NormId[] = ["avg", "iso27001"];
