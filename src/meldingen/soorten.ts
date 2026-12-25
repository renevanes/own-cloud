/**
 * Alle soorten meldingen die de cloud kent. Een onderdeel meldt zijn soort hier (of in zijn eigen bestand) aan met
 * registreerSoort, en roept daarna alleen meld() aan (index.ts). Het instelscherm, de lijst, de telefoon en de computer
 * werken dan vanzelf ook voor die soort: er hoeft nergens anders iets bij.
 */
export const BELANG = ["stil", "gewoon", "dringend"] as const;
export type Belang = (typeof BELANG)[number];
export const ONDERDELEN = { mail: "Mail", agenda: "Agenda", taken: "Taken", werk: "Werk", fotos: "Foto's", gezin: "Gezin", delen: "Delen", team: "Team", luisteren: "Luisteren en lezen", persoonlijk: "Persoonlijk", automatisch: "Automatisch", cloud: "Je cloud" } as const;
export type Onderdeel = keyof typeof ONDERDELEN;

/** Wat een gebruiker per soort kan kiezen. De onderste rij geldt alleen als de soort die optie heeft. */
export interface Keuze {
  telefoon: boolean; computer: boolean; lijst: boolean; belang: Belang;
  /** Ook tijdens stille uren en een pauze. */
  altijd: boolean;
  /** Dagelijks tijdstip, "08:00". */
  tijd: string;
  /** Mail: van wie; afzenders (adres of @domein) die altijd of juist nooit een melding geven. */
  van: "iedereen" | "contacten" | "gekozen"; belangrijk: string[]; nooit: string[];
  /** Agenda: minuten vooraf voor een afspraak zonder eigen herinnering (null = geen), en agenda's zonder herinneringen. */
  vooraf: number | null; agendasUit: number[];
}
export const OPTIES = ["tijd", "van", "belangrijk", "nooit", "vooraf", "agendasUit"] as const;
export type Optie = (typeof OPTIES)[number];

export interface Soort {
  id: string; onderdeel: Onderdeel; naam: string; uitleg: string;
  /** Wat er staat als de inhoud verborgen is. Zonder deze: de naam. */
  kort?: string;
  opties?: Optie[]; standaard?: Partial<Keuze>;
  /** Gaat over het beheer van de cloud: alleen voor de eigenaar. */
  eigenaar?: boolean;
  /** Hoort bij een onderdeel dat uit kan staan (src/gebruik): dan is er ook niets in te stellen. */
  deel?: string;
}

const BASIS: Keuze = { telefoon: true, computer: true, lijst: true, belang: "gewoon", altijd: false, tijd: "08:00", van: "iedereen", belangrijk: [], nooit: [], vooraf: null, agendasUit: [] };
const alle = new Map<string, Soort>();

export function registreerSoort(s: Soort) {
  if (!/^[a-z]+(\.[a-z]+)+$/.test(s.id)) throw new Error(`Ongeldige soort: ${s.id}`);
  if (alle.has(s.id)) throw new Error(`Soort bestaat al: ${s.id}`);
  alle.set(s.id, s);
}
export const soort = (id: string) => alle.get(id);
export const soorten = () => [...alle.values()];
export const standaard = (s: Soort): Keuze => ({ ...BASIS, ...s.standaard });

// Mail staat al in je inbox: die hoeft niet ook nog in de lijst met meldingen.
registreerSoort({ id: "mail.nieuw", onderdeel: "mail", naam: "Nieuwe mail", uitleg: "Er komt een bericht in je inbox.", opties: ["van", "belangrijk", "nooit"], standaard: { lijst: false } });
registreerSoort({ id: "mail.terug", onderdeel: "mail", naam: "Mail die je later wilde zien", uitleg: "Een bericht dat je uitstelde staat weer in je inbox.", kort: "Er staat weer een bericht in je inbox", standaard: { lijst: false } });
registreerSoort({ id: "agenda.herinnering", onderdeel: "agenda", naam: "Herinnering aan een afspraak", uitleg: "Zo lang vooraf als je bij de afspraak koos.", opties: ["vooraf", "agendasUit"], standaard: { belang: "dringend", altijd: true } });
registreerSoort({ id: "agenda.dag", onderdeel: "agenda", naam: "Overzicht van je dag", uitleg: "Elke dag je afspraken en taken in één bericht. Is er niets, dan komt er ook niets.", opties: ["tijd"], standaard: { telefoon: false, computer: false, lijst: false } });
registreerSoort({ id: "taken.herinnering", onderdeel: "taken", naam: "Herinnering aan een taak", uitleg: "Op het moment dat je bij de taak koos.", standaard: { belang: "dringend", altijd: true } });
registreerSoort({ id: "fotos.toen", onderdeel: "fotos", naam: "Op deze dag", uitleg: "Foto's die je in een eerder jaar op deze dag maakte.", opties: ["tijd"], standaard: { telefoon: false, computer: false, lijst: false, belang: "stil", tijd: "10:00" } });
registreerSoort({ id: "delen.uitnodiging", onderdeel: "delen", naam: "Iemand deelt iets met je", uitleg: "Een agenda, album, map, bestand, takenlijst of notitie." });
registreerSoort({ id: "delen.groep", onderdeel: "delen", naam: "Je zit in een nieuwe groep", uitleg: "Iemand zette je in een groep, zoals je gezin of je team." });
registreerSoort({ id: "delen.overdracht", onderdeel: "delen", naam: "Je kreeg de gegevens van een ander", uitleg: "Van iemand die uit de cloud wegging." });
registreerSoort({ id: "delen.antwoord", onderdeel: "delen", naam: "Antwoord op wat jij deelt", uitleg: "Iemand neemt je uitnodiging aan of slaat hem af.", standaard: { belang: "stil" } });
registreerSoort({ id: "delen.ingetrokken", onderdeel: "delen", naam: "De eigenaar stopte iets wat jij deelt", uitleg: "Een link of iets wat je met een ander deelde." });
registreerSoort({ id: "delen.link", onderdeel: "delen", naam: "Je deellink is geopend", uitleg: "Hooguit één keer per dag voor elke link.", standaard: { telefoon: false, computer: false, belang: "stil" } });
registreerSoort({ id: "delen.ontvangen", onderdeel: "delen", naam: "Iemand stuurt je bestanden", uitleg: "Via een link die jij daarvoor maakte. Hooguit één keer per uur voor elke afzender." });
registreerSoort({ id: "cloud.gezondheid", onderdeel: "cloud", naam: "Er is iets mis met je cloud", uitleg: "Bijvoorbeeld als de back-up niet lukt." });
registreerSoort({ id: "cloud.storing", onderdeel: "cloud", naam: "Je cloud is of was niet bereikbaar", uitleg: "Je telefoon merkt zelf dat je cloud langer dan een half uur niet te bereiken is. Werkt hij weer, dan lees je hoe lang het duurde.", eigenaar: true });
registreerSoort({ id: "veilig.nieuw", onderdeel: "cloud", naam: "Bericht over je beveiliging", uitleg: "Er is ingelogd op een nieuw apparaat of een nieuwe plek, of je beveiliging is gewijzigd. Het komt ook altijd in je postvak.", standaard: { belang: "dringend", altijd: true } });
registreerSoort({ id: "cloud.vertrek", onderdeel: "cloud", naam: "Een account wordt gesloten en overgedragen", uitleg: "Een vraag over jouw gegevens, of het antwoord van een ander.", standaard: { belang: "dringend", altijd: true } });
registreerSoort({ id: "kosten.budget", onderdeel: "cloud", naam: "Je budget is bijna op", uitleg: "Of je komt erboven. Hooguit één keer per maand." });
registreerSoort({ id: "kosten.tegoed", onderdeel: "cloud", naam: "Tegoed bij een aanbieder raakt op", uitleg: "Op tijd aanvullen voorkomt dat je servers uitgaan.", standaard: { belang: "dringend" }, eigenaar: true });
registreerSoort({ id: "cloud.opslag", onderdeel: "cloud", naam: "Je opslag raakt vol", uitleg: "Als je meer dan 90 procent van je ruimte gebruikt." });
registreerSoort({ id: "cloud.import", onderdeel: "cloud", naam: "Overstappen is klaar", uitleg: "Je gegevens van Google staan erin, of er ging iets mis." });
registreerSoort({ id: "cloud.samenvatting", onderdeel: "cloud", naam: "Samenvatting na stille uren", uitleg: "Wat er binnenkwam terwijl het stil was, in één bericht.", standaard: { lijst: false } });
