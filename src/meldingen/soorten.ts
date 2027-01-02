/**
 * Alle soorten meldingen die de cloud kent. Een onderdeel meldt zijn soort hier (of in zijn eigen bestand) aan met
 * registreerSoort, en roept daarna alleen meld() aan (index.ts). Het instelscherm, de lijst, de telefoon en de computer
 * werken dan vanzelf ook voor die soort: er hoeft nergens anders iets bij.
 */
import { OWNER_ID } from "../users.js";

export const BELANG = ["stil", "gewoon", "dringend"] as const;
export type Belang = (typeof BELANG)[number];
export const ONDERDELEN = { mail: "Mail", agenda: "Agenda", taken: "Taken", werk: "Werk", fotos: "Foto's", gezin: "Gezin", delen: "Delen", team: "Team", chat: "Chat", wiki: "Wiki", luisteren: "Luisteren en lezen", persoonlijk: "Persoonlijk", automatisch: "Automatisch", cloud: "Je cloud" } as const;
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

/** Een bewaarde melding. */
export interface Rij {
  id: number; user_id: number; soort: string; sleutel: string | null; titel: string; tekst: string; link: string; bericht: number | null;
  lijst: number; telefoon: number; computer: number; wekker: number; wacht: number; gemaakt: number; gelezen: number | null;
}
/** Speelt het nog op het moment dat je de melding opent? */
export interface Nu { klaar: boolean; tekst: string }

export interface Soort {
  id: string; onderdeel: Onderdeel; naam: string; uitleg: string;
  /** Wat er staat als de inhoud verborgen is. Zonder deze: de naam. */
  kort?: string;
  opties?: Optie[]; standaard?: Partial<Keuze>;
  /** Gaat over het beheer van de cloud: alleen voor de eigenaar. */
  eigenaar?: boolean;
  /** Ook voor wie het technisch beheer doet (src/techniek). */
  techniek?: boolean;
  /** Hoort bij een onderdeel dat uit kan staan (src/gebruik): dan is er ook niets in te stellen. */
  deel?: string;
  /** Gaat over één ding (een mail, een afspraak, een factuur): een tik opent dat meteen. Anders opent het venster met uitleg (details.ts). */
  direct?: boolean;
  /** Wat je kunt doen, in hooguit drie korte stappen. Hoef je niets te doen, zeg dat dan. Mag per melding verschillen. */
  doen?: string[] | ((m: Rij) => string[]);
  /** Op de knop naar de link van de melding, en waar die heen gaat als de melding zelf geen link heeft. */
  knop?: string; naar?: string;
  /** Kijkt of het nog speelt. Niet te weten? Geef null. */
  nu?: (m: Rij) => Nu | null;
}
/** Bij het aanmelden kies je: `direct`, of uitleg met een knop. Zo komt er nooit een melding bij waar je niet verder mee kunt. */
export type Aanmelding = Soort & ({ direct: true } | { doen: NonNullable<Soort["doen"]>; knop: string });

const BASIS: Keuze = { telefoon: true, computer: true, lijst: true, belang: "gewoon", altijd: false, tijd: "08:00", van: "iedereen", belangrijk: [], nooit: [], vooraf: null, agendasUit: [] };
const alle = new Map<string, Soort>();

export function registreerSoort(s: Aanmelding) {
  if (!/^[a-z]+(\.[a-z]+)+$/.test(s.id)) throw new Error(`Ongeldige soort: ${s.id}`);
  if (alle.has(s.id)) throw new Error(`Soort bestaat al: ${s.id}`);
  alle.set(s.id, s);
}
/** Wie er naast de eigenaar meldingen over de techniek krijgt; src/techniek vult dit in, zodat dit bestand niets van rechten hoeft te weten. */
export const techniek: { wie: () => number[] } = { wie: () => [] };
/** Is deze soort er voor deze persoon? */
export const voorWie = (s: Soort, id: number) => !s.eigenaar || id === OWNER_ID || (!!s.techniek && techniek.wie().includes(id));
export const soort = (id: string) => alle.get(id);
export const soorten = () => [...alle.values()];
export const standaard = (s: Soort): Keuze => ({ ...BASIS, ...s.standaard });

// Mail staat al in je inbox: die hoeft niet ook nog in de lijst met meldingen.
registreerSoort({ id: "mail.nieuw", onderdeel: "mail", naam: "Nieuwe mail", uitleg: "Er komt een bericht in je inbox.", opties: ["van", "belangrijk", "nooit"], standaard: { lijst: false }, direct: true });
registreerSoort({ id: "mail.terug", onderdeel: "mail", naam: "Mail die je later wilde zien", uitleg: "Een bericht dat je uitstelde staat weer in je inbox.", kort: "Er staat weer een bericht in je inbox", standaard: { lijst: false }, direct: true });
registreerSoort({ id: "agenda.herinnering", onderdeel: "agenda", naam: "Herinnering aan een afspraak", uitleg: "Zo lang vooraf als je bij de afspraak koos.", opties: ["vooraf", "agendasUit"], standaard: { belang: "dringend", altijd: true }, direct: true });
registreerSoort({ id: "agenda.dag", onderdeel: "agenda", naam: "Overzicht van je dag", uitleg: "Elke dag je afspraken en taken in één bericht. Is er niets, dan komt er ook niets.", opties: ["tijd"], standaard: { telefoon: false, computer: false, lijst: false }, direct: true });
registreerSoort({ id: "taken.herinnering", onderdeel: "taken", naam: "Herinnering aan een taak", uitleg: "Op het moment dat je bij de taak koos.", standaard: { belang: "dringend", altijd: true }, direct: true });
registreerSoort({ id: "fotos.toen", onderdeel: "fotos", naam: "Op deze dag", uitleg: "Foto's die je in een eerder jaar op deze dag maakte.", opties: ["tijd"], standaard: { telefoon: false, computer: false, lijst: false, belang: "stil", tijd: "10:00" }, direct: true });
registreerSoort({ id: "delen.uitnodiging", onderdeel: "delen", naam: "Iemand deelt iets met je", uitleg: "Een agenda, album, map, bestand, takenlijst of notitie.", direct: true });
registreerSoort({ id: "delen.groep", onderdeel: "delen", naam: "Je zit in een nieuwe groep", uitleg: "Iemand zette je in een groep, zoals je gezin of je team.",
  doen: ["Je hoeft niets te doen. Wat de groep deelt, staat vanzelf bij jou.", "Bij Mijn groepen zie je wie erin zit en wat jullie samen hebben."], knop: "Naar je groepen" });
registreerSoort({ id: "delen.overdracht", onderdeel: "delen", naam: "Je kreeg de gegevens van een ander", uitleg: "Van iemand die uit de cloud wegging.",
  doen: ["Kijk rustig wat je kreeg. Mail, foto's, bestanden en afspraken staan bij die van jou, met de naam erbij."], knop: "Verder" });
registreerSoort({ id: "delen.antwoord", onderdeel: "delen", naam: "Antwoord op wat jij deelt", uitleg: "Iemand neemt je uitnodiging aan of slaat hem af.", standaard: { belang: "stil" },
  doen: ["Je hoeft niets te doen.", "Bij Samen zie je met wie je deelt, en kun je stoppen of iemand opnieuw vragen."], knop: "Naar Samen" });
registreerSoort({ id: "delen.ingetrokken", onderdeel: "delen", naam: "De eigenaar stopte iets wat jij deelt", uitleg: "Een link of iets wat je met een ander deelde.",
  doen: ["Wil je toch blijven delen? Deel het dan opnieuw.", "Stopte de eigenaar van de cloud het? Vraag dan eerst waarom."], knop: "Naar Samen" });
registreerSoort({ id: "delen.link", onderdeel: "delen", naam: "Je deellink is geopend", uitleg: "Hooguit één keer per dag voor elke link.", standaard: { telefoon: false, computer: false, belang: "stil" },
  doen: ["Verwachtte je dit? Dan hoef je niets te doen.", "Verwachtte je dit niet? Zoek het bestand op, kies Delen en haal de link weg."], knop: "Naar het bestand" });
registreerSoort({ id: "delen.ontvangen", onderdeel: "delen", naam: "Iemand stuurt je bestanden", uitleg: "Via een link die jij daarvoor maakte. Hooguit één keer per uur voor elke afzender.", direct: true });
registreerSoort({ id: "cloud.gezondheid", onderdeel: "cloud", naam: "Er is iets mis met je cloud", uitleg: "Bijvoorbeeld als de back-up niet lukt.", techniek: true,
  doen: (m) => (m.user_id === OWNER_ID ? ["Open Gezondheid. Daar staat bij elk punt wat je kunt doen."] : ["Je hoeft niets te doen. De eigenaar van de cloud krijgt deze melding ook en ziet wat er mis is.", "Merk je dat iets niet werkt? Vertel de eigenaar dan wat je ziet."]), knop: "Naar Gezondheid" });
registreerSoort({ id: "cloud.storing", onderdeel: "cloud", naam: "Je cloud is of was niet bereikbaar", uitleg: "Je telefoon merkt zelf dat je cloud langer dan een half uur niet te bereiken is. Werkt hij weer, dan lees je hoe lang het duurde.",
  doen: (m) => (m.user_id === OWNER_ID ? ["Je hoeft niets te doen. Je cloud werkt weer.", "Gebeurt dit vaker? Kijk bij Bewaking hoe druk hij het had op dat moment, of bij Gezondheid of er iets mis is."] : ["Je hoeft niets te doen. Je cloud werkt weer.", "Gebeurt dit vaker? Vraag de eigenaar van de cloud."]), knop: "Naar Bewaking" });
registreerSoort({ id: "veilig.nieuw", onderdeel: "cloud", naam: "Bericht over je beveiliging", uitleg: "Er is ingelogd op een nieuw apparaat of een nieuwe plek, of je beveiliging is gewijzigd. Het komt ook altijd in je postvak.", standaard: { belang: "dringend", altijd: true },
  doen: ["Was jij dit? Dan hoef je niets te doen.", "Was jij dit niet? Open Beveiliging, kies Toestellen en dan Overal uitloggen.", "Wijzig daarna je wachtwoord bij Account."], knop: "Naar Beveiliging" });
registreerSoort({ id: "cloud.vertrek", onderdeel: "cloud", naam: "Een account wordt gesloten en overgedragen", uitleg: "Een vraag over jouw gegevens, of het antwoord van een ander.", standaard: { belang: "dringend", altijd: true },
  doen: (m) => (m.link === "instellingen/vertrek" ? ["Kijk wat er naar wie gaat.", "Tik op Dit is goed, of op Niets overdragen."]
    : m.link === "instellingen/eigenaar" && m.user_id !== OWNER_ID ? ["Lees wat er verandert als jij de eigenaar wordt.", "Zeg daarna ja of nee. Tot dan verandert er niets."]
    : m.link === "instellingen/eigenaar" ? ["Je blijft zelf de eigenaar. Je kunt ook iemand anders vragen."]
    : m.link === "instellingen/gebruikers" ? ["Ga verder bij Gebruikers. Daar staat het antwoord bij de naam."] : ["Je hoeft niets te doen."]), knop: "Verder" });
registreerSoort({ id: "kosten.budget", onderdeel: "cloud", naam: "Je grens of budget is bijna bereikt", uitleg: "Of je komt erboven. Hooguit één keer per maand.",
  doen: ["Kijk bij Kosten waar het geld naartoe gaat.", "Ruim op wat je niet nodig hebt, of zet je grens of budget hoger als dit bedrag goed is."], knop: "Naar Kosten" });
registreerSoort({ id: "kosten.tegoed", onderdeel: "cloud", naam: "Tegoed bij een aanbieder raakt op", uitleg: "Op tijd aanvullen voorkomt dat je servers uitgaan.", standaard: { belang: "dringend" }, eigenaar: true,
  doen: ["Log in bij de aanbieder en vul je tegoed aan.", "Zet daar automatisch aanvullen aan als dat kan. Dan gebeurt dit niet nog eens."], knop: "Naar Kosten" });
registreerSoort({ id: "cloud.opslag", onderdeel: "cloud", naam: "Je opslag raakt vol", uitleg: "Als je meer dan 90 procent van je ruimte gebruikt.",
  doen: ["Kijk bij Opslag wat de meeste ruimte gebruikt en gooi weg wat je niet nodig hebt.", "Leeg daarna de prullenbak, want die telt mee.", "Heb je alles nodig? Dan kan de eigenaar van de cloud je meer ruimte geven."], knop: "Naar Opslag" });
registreerSoort({ id: "cloud.import", onderdeel: "cloud", naam: "Overstappen is klaar", uitleg: "Je gegevens van Google staan erin, of er ging iets mis.",
  doen: (m) => (m.sleutel?.endsWith(":klaar") ? ["Je hoeft niets te doen. Kijk of je vindt wat je verwacht."] : ["Lees hierboven waarom het stopte en los dat op.", "Start daarna opnieuw bij Importeren. Wat al binnen is, komt er niet dubbel in."]), knop: "Naar Importeren" });
registreerSoort({ id: "cloud.samenvatting", onderdeel: "cloud", naam: "Samenvatting na stille uren", uitleg: "Wat er binnenkwam terwijl het stil was, in één bericht.", standaard: { lijst: false }, direct: true });
