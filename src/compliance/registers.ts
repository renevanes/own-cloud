/**
 * De lijsten waar een controle om vraagt: verwerkingen van persoonsgegevens, risico's, voorvallen, vragen van mensen en leveranciers. Wat je cloud al weet staat klaar als
 * voorstel. Pas als iemand een regel nakijkt en opslaat, komt hij in de database en telt hij mee; na een jaar vraagt hij opnieuw om aandacht.
 *
 * De velden hieronder bepalen het formulier (web/features/compliance.js), de controle op wat er binnenkomt en de lijst in het dossier (dossier.ts).
 *
 * Bewaart een nieuw onderdeel gegevens van mensen, zet het dan bij VERWERKINGEN. test/compliance.test.ts vraagt er anders om.
 */
import crypto from "node:crypto";
import { logboekDagen } from "../bewaren.js";
import { db } from "../db.js";
import { cloudGeldt } from "../beleid/index.js";
import { onderdelenAan } from "../gebruik/index.js";
import { streek, TALEN } from "../taal/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { getUser, OWNER_ID } from "../users.js";
import { DAG, fout, JAAR, maandenLater, UUR } from "./basis.js";
import type { Bezit } from "./bezittingen.js";
import { DOELEN, type Gemeten } from "./doelen.js";
import type { Leverancier } from "./leveranciers.js";
import type { Lijst } from "./onderwerpen.js";

export type Waarden = Record<string, string | number | null>;
/** regel = één regel tekst; tekst = meer regels; moment = dag en tijd (milliseconden); dag = jjjj-mm-dd. */
export interface Veld { id: string; naam: string; soort: "regel" | "tekst" | "keuze" | "dag" | "moment" | "getal"; keuzes?: [string, string][]; hulp?: string; nodig?: boolean }
export interface Weetje { tekst: string; bron?: string }
export interface Rij { id: string; /** Zelf toegevoegd, dus niet door je cloud voorgesteld. */ eigen: boolean; waarden: Waarden; nagekeken: number | null; door: string | null; /** Moet iemand hier nog naar kijken? */ open: boolean; weetjes: Weetje[]; /** Dit kan niet wachten. */ let: string | null; /** Wanneer het uiterlijk klaar moet zijn. */ tot: number | null; /** Wat er veranderde in je cloud nadat iemand deze regel opsloeg. */ anders: Verschil[]; /** Het voorstel van nu, zoals het in de code staat. */ ruw?: Waarden; /** Iemand anders schreef dit op en de eigenaar keek er nog niet naar. */ nieuw?: boolean; /** Hoe het er met een doel voor staat, volgens je cloud. */ gemeten?: Gemeten }
/** `veilig`: iemand liet dit veld zoals je cloud het voorstelde. Dan kan je cloud het ook zelf bijwerken. */
export interface Verschil { veld: string; naam: string; was: string; wordt: string; waarde: string | number | null; veilig: boolean }
interface Register { naam: string; uitleg: string; velden: Veld[]; toevoegen: string }

const DRIE: [string, string][] = [["1", "Klein"], ["2", "Middel"], ["3", "Groot"]];
export const REGISTERS: Record<Lijst, Register> = {
  verwerkingen: {
    naam: "Verwerkingen", toevoegen: "Verwerking toevoegen",
    uitleg: "Welke gegevens van mensen je gebruikt, en waarvoor. De AVG vraagt om deze lijst (artikel 30).",
    velden: [
      { id: "naam", naam: "Wat doe je?", soort: "regel", nodig: true },
      { id: "doel", naam: "Waarvoor?", soort: "tekst", nodig: true },
      { id: "wie", naam: "Van wie zijn de gegevens?", soort: "regel" },
      { id: "gegevens", naam: "Welke gegevens?", soort: "tekst" },
      { id: "grondslag", naam: "Waarom mag het?", soort: "keuze", hulp: "Gerechtvaardigd belang is een goede reden die zwaarder weegt dan iemands privacy (artikel 6).", keuzes: [["overeenkomst", "Nodig voor een overeenkomst"], ["wet", "Wettelijke plicht"], ["belang", "Gerechtvaardigd belang"], ["toestemming", "Toestemming"], ["taak", "Taak van algemeen belang"], ["zoek", "Nog uitzoeken"]] },
      { id: "ontvangers", naam: "Wie krijgt ze nog meer?", soort: "regel" },
      { id: "bewaren", naam: "Hoe lang blijven ze?", soort: "regel" },
      { id: "buiten", naam: "Gaan ze naar een land buiten Europa?", soort: "keuze", keuzes: [["nee", "Nee"], ["ja", "Ja"], ["zoek", "Nog uitzoeken"]] },
      { id: "hoog", naam: "Is er een groot risico voor mensen?", soort: "keuze", hulp: "Dan maak je eerst een DPIA: een onderzoek naar de risico's (artikel 35).", keuzes: [["nee", "Nee"], ["gedaan", "Ja, en dat is onderzocht"], ["zoek", "Nog uitzoeken"]] },
    ],
  },
  risicos: {
    naam: "Risico's", toevoegen: "Risico toevoegen",
    uitleg: "Wat er mis kan gaan. Geef aan hoe groot de kans en de gevolgen zijn met alles wat je nu doet, en wat je ermee wilt.",
    velden: [
      { id: "naam", naam: "Wat kan er misgaan?", soort: "regel", nodig: true },
      { id: "gevolg", naam: "Wat is het gevolg?", soort: "tekst" },
      { id: "kans", naam: "Hoe groot is de kans?", soort: "keuze", keuzes: DRIE },
      { id: "ernst", naam: "Hoe groot is de schade?", soort: "keuze", keuzes: DRIE },
      { id: "doen", naam: "Wat doe je ermee?", soort: "keuze", keuzes: [["kleiner", "Kleiner maken"], ["aanvaard", "Aanvaarden"], ["verzekerd", "Verzekeren of uitbesteden"], ["stoppen", "Ermee stoppen"]] },
      { id: "maatregel", naam: "Wat doe je er nog meer aan?", soort: "tekst" },
      { id: "wie", naam: "Wie zorgt daarvoor?", soort: "regel" },
    ],
  },
  voorvallen: {
    naam: "Voorvallen", toevoegen: "Voorval opschrijven",
    uitleg: "Alles wat misging of bijna misging. Een datalek schrijf je altijd op, ook als je het niet hoeft te melden (artikel 33).",
    velden: [
      { id: "naam", naam: "Wat is er gebeurd?", soort: "regel", nodig: true },
      { id: "soort", naam: "Wat voor voorval is het?", soort: "keuze", keuzes: [["datalek", "Datalek"], ["storing", "Storing"], ["anders", "Iets anders"], ["oefening", "Oefening"]] },
      { id: "ontdekt", naam: "Wanneer ontdekte je het?", soort: "moment", nodig: true },
      { id: "melder", naam: "Wie meldde het?", soort: "regel" },
      { id: "bij", naam: "Bij wie gebeurde het?", soort: "regel" },
      { id: "wat", naam: "Hoe ging het?", soort: "tekst" },
      { id: "gegevens", naam: "Om welke gegevens gaat het?", soort: "regel" },
      { id: "aantal", naam: "Van hoeveel mensen?", soort: "getal" },
      { id: "risico", naam: "Kan het mensen schaden?", soort: "keuze", hulp: "Bij een risico meld je het binnen 72 uur bij de Autoriteit Persoonsgegevens. Is het risico groot, dan vertel je het ook aan de mensen zelf.", keuzes: [["zoek", "Nog uitzoeken"], ["nee", "Nee, dat is niet te verwachten"], ["ja", "Ja, er is een risico"], ["hoog", "Ja, een groot risico"]] },
      { id: "gemeld", naam: "Gemeld bij de Autoriteit Persoonsgegevens op", soort: "moment" },
      { id: "ingelicht", naam: "Mensen of klanten ingelicht op", soort: "moment" },
      { id: "waarom", naam: "Niet gemeld? Schrijf op waarom", soort: "tekst" },
      { id: "geleerd", naam: "Wat doen jullie voortaan anders?", soort: "tekst" },
      { id: "klaar", naam: "Is het afgerond?", soort: "keuze", keuzes: [["nee", "Nee"], ["ja", "Ja"]] },
    ],
  },
  verzoeken: {
    naam: "Vragen van mensen", toevoegen: "Vraag opschrijven",
    uitleg: "Iemand vraagt welke gegevens je hebt, of wil ze laten verbeteren of verwijderen. Je antwoordt binnen een maand (artikel 12 tot en met 22).",
    velden: [
      { id: "naam", naam: "Van wie is de vraag?", soort: "regel", nodig: true },
      { id: "adres", naam: "Mailadres of telefoonnummer", soort: "regel", hulp: "Hiermee zoekt je cloud op wat je van iemand hebt." },
      { id: "soort", naam: "Wat vraagt iemand?", soort: "keuze", keuzes: [["inzage", "Welke gegevens je hebt"], ["verbeteren", "Iets verbeteren"], ["verwijderen", "Alles verwijderen"], ["meenemen", "Gegevens meenemen"], ["bezwaar", "Stoppen met gebruiken"]] },
      { id: "bericht", naam: "Wat schreef iemand?", soort: "tekst" },
      { id: "ontvangen", naam: "Wanneer kwam de vraag binnen?", soort: "dag", nodig: true },
      { id: "wie", naam: "Weet je zeker dat het deze persoon is?", soort: "keuze", hulp: "Twijfel je, vraag dan iets waaruit het blijkt. Geef nooit gegevens aan een ander.", keuzes: [["zoek", "Nog nakijken"], ["ja", "Ja"], ["nee", "Nee, en dat is teruggemeld"]] },
      { id: "gevonden", naam: "Wat heb je gevonden?", soort: "tekst" },
      { id: "uitstel", naam: "Heb je meer tijd nodig?", soort: "keuze", hulp: "Bij een lastige vraag mag je er twee maanden bij nemen. Dat vertel je binnen de eerste maand.", keuzes: [["nee", "Nee"], ["ja", "Ja, en dat is verteld"]] },
      { id: "beantwoord", naam: "Beantwoord op", soort: "dag" },
      { id: "uitkomst", naam: "Wat heb je gedaan?", soort: "tekst" },
      { id: "klaar", naam: "Is het afgerond?", soort: "keuze", keuzes: [["nee", "Nee"], ["ja", "Ja"]] },
    ],
  },
  leveranciers: {
    naam: "Leveranciers", toevoegen: "Leverancier toevoegen",
    uitleg: "Bedrijven die bij je gegevens kunnen of waar je werk van afhangt. Waar je cloud draait staat klaar; vul de rest zelf aan, zoals je boekhouder.",
    velden: [
      { id: "naam", naam: "Welk bedrijf?", soort: "regel", nodig: true },
      { id: "doet", naam: "Wat doet het voor je?", soort: "regel" },
      { id: "land", naam: "In welk land?", soort: "regel" },
      { id: "contract", naam: "Heb je een verwerkersovereenkomst?", soort: "keuze", hulp: "Nodig als het bedrijf voor jou gegevens van mensen bewaart (artikel 28). De meeste aanbieders hebben er een klaarstaan bij je account.", keuzes: [["zoek", "Nog uitzoeken"], ["ja", "Ja"], ["nee", "Nee, nog niet"], ["nvt", "Niet nodig"]] },
      { id: "sinds", naam: "Van welke datum?", soort: "dag" },
      { id: "belang", naam: "Hoe erg is het als dit bedrijf wegvalt?", soort: "keuze", keuzes: DRIE },
      { id: "notitie", naam: "Wat viel op bij het nakijken?", soort: "tekst" },
    ],
  },
  bezittingen: {
    naam: "Apparaten en programma's", toevoegen: "Iets toevoegen",
    uitleg: "Waar jullie mee werken en wie ervoor zorgt. Servers en toestellen die je cloud kent staan klaar. Vul de rest zelf aan, zoals een printer of een boekhoudprogramma.",
    velden: [
      { id: "naam", naam: "Wat is het?", soort: "regel", nodig: true },
      { id: "soort", naam: "Wat voor iets is het?", soort: "keuze", keuzes: [["toestel", "Computer of telefoon"], ["server", "Server"], ["programma", "Programma"], ["papier", "Papier"], ["anders", "Iets anders"]] },
      { id: "wie", naam: "Wie zorgt ervoor?", soort: "regel" },
      { id: "beveiligd", naam: "Is het beveiligd?", soort: "keuze", hulp: "Een toestel gaat vanzelf op slot en de schijf is versleuteld. Papier ligt achter slot.", keuzes: [["zoek", "Nog nakijken"], ["ja", "Ja"], ["nee", "Nee"], ["nvt", "Niet nodig"]] },
      { id: "bij", naam: "Krijgt het nog updates?", soort: "keuze", keuzes: [["zoek", "Nog nakijken"], ["ja", "Ja, vanzelf"], ["nee", "Nee, niet meer"], ["nvt", "Niet nodig"]] },
      { id: "notitie", naam: "Wat is er nog meer over te zeggen?", soort: "tekst" },
    ],
  },
  doelen: {
    naam: "Doelen", toevoegen: "Doel toevoegen",
    uitleg: "Wat jullie willen halen. ISO 27001 vraagt om doelen die je kunt meten. Bij de doelen die klaarstaan meet je cloud zelf hoe het gaat.",
    velden: [
      { id: "naam", naam: "Wat willen jullie halen?", soort: "regel", nodig: true },
      { id: "meten", naam: "Hoe weet je of het gelukt is?", soort: "tekst" },
      { id: "wie", naam: "Wie zorgt daarvoor?", soort: "regel" },
      { id: "voor", naam: "Voor wanneer?", soort: "dag" },
      { id: "stand", naam: "Hoe staat het ervoor?", soort: "tekst", hulp: "Alleen nodig als je cloud het niet zelf meet." },
    ],
  },
  verbeteringen: {
    naam: "Verbeterpunten", toevoegen: "Verbeterpunt opschrijven",
    uitleg: "Wat beter kan, waardoor het komt en wat jullie eraan doen. Een auditor kijkt vooral of je punten ook echt afmaakt.",
    velden: [
      { id: "naam", naam: "Wat kan er beter?", soort: "regel", nodig: true },
      { id: "bron", naam: "Hoe kwam het aan het licht?", soort: "keuze", keuzes: [["zelf", "Zelf gezien"], ["controle", "Bij een controle"], ["voorval", "Na een voorval"], ["idee", "Een idee van iemand"]] },
      { id: "gewicht", naam: "Hoe zwaar weegt het?", soort: "keuze", keuzes: [["klein", "Het kan beter"], ["groot", "We houden ons niet aan een eis"]] },
      { id: "oorzaak", naam: "Waardoor komt het?", soort: "tekst" },
      { id: "doen", naam: "Wat gaan jullie doen?", soort: "tekst" },
      { id: "wie", naam: "Wie doet dat?", soort: "regel" },
      { id: "voor", naam: "Voor wanneer?", soort: "dag" },
      { id: "werkt", naam: "Heeft het geholpen?", soort: "tekst" },
      { id: "klaar", naam: "Is het afgerond?", soort: "keuze", keuzes: [["nee", "Nee"], ["ja", "Ja"]] },
    ],
  },
};
export const isLijst = (s: string): s is Lijst => Object.hasOwn(REGISTERS, s);

// ───────── Wat er al klaarstaat ─────────

/** `als`: alleen als dit onderdeel aan staat. */
/** `als`: hoort bij dit onderdeel. `mits`: alleen als deze keuze bij Regels zo staat. */
interface Voorstel { id: string; als?: string; mits?: () => boolean; waarden: () => Waarden }
const TOT = "Tot iemand het weggooit", dagen = (id: string) => { const n = cloudGeldt(id) as number; return n ? `${n} dagen` : TOT; };
/** Wat een ander bij je invult (bewaartermijn/buiten.ts). */
const ingevuld = () => { const n = cloudGeldt("buiten-bewaren") as number; return n ? `${n} dagen na afloop` : TOT; };
export const VERWERKINGEN: Voorstel[] = [
  { id: "mail", waarden: () => ({ naam: "Mail", doel: "Berichten sturen en ontvangen", wie: "Klanten, leveranciers en andere contacten", gegevens: "Naam, mailadres en alles wat iemand schrijft of meestuurt", grondslag: "belang", ontvangers: "De mailserver van wie je mailt", bewaren: TOT, buiten: "nee" }) },
  { id: "agenda", waarden: () => ({ naam: "Agenda en contacten", doel: "Afspraken maken en mensen kunnen bereiken", wie: "Klanten, leveranciers en andere contacten", gegevens: "Naam, adres, telefoonnummer, mailadres, verjaardag en afspraken", grondslag: "belang", ontvangers: "Wie je voor een afspraak uitnodigt", bewaren: TOT, buiten: "nee" }) },
  { id: "bestanden", waarden: () => ({ naam: "Bestanden, notities en taken", doel: "Het gewone werk bewaren en delen", wie: "Iedereen die erin voorkomt", gegevens: "Wat er in de bestanden staat", grondslag: "belang", ontvangers: "Met wie je iets deelt", bewaren: TOT, buiten: "nee" }) },
  { id: "fotos", waarden: () => ({ naam: "Foto's", doel: "Foto's bewaren en delen", wie: "Wie op de foto staat", gegevens: "De foto, en de plaats en tijd waarop hij gemaakt is", grondslag: "belang", ontvangers: "Met wie je een album deelt", bewaren: TOT, buiten: "nee" }) },
  { id: "gezichten", als: "gezichten", waarden: () => ({ naam: "Gezichten herkennen op foto's", doel: "Foto's van dezelfde persoon bij elkaar zoeken", wie: "Wie op de foto staat", gegevens: "Een berekening van het gezicht. Dat is een bijzonder gegeven (artikel 9).", grondslag: "toestemming", ontvangers: "Niemand, het gebeurt op je eigen server", bewaren: "Tot je het herkennen uitzet", buiten: "nee", hoog: "zoek" }) },
  { id: "accounts", waarden: () => ({ naam: "Accounts en logboek", doel: "Mensen laten inloggen, en kunnen nagaan wat er gebeurde", wie: "Medewerkers en gasten", gegevens: "Naam, mailadres, toestellen, netwerkadres, wat iemand aan de cloud wijzigde, en of iemand de afspraken en lessen over veilig werken deed", grondslag: "belang", ontvangers: "Niemand", bewaren: `Een account tot het gesloten wordt, het logboek ${logboekDagen()} dagen`, buiten: "nee" }) },
  { id: "gezien", mits: () => cloudGeldt("gezien-bijhouden") === true, waarden: () => ({ naam: "Wie iets opende wat je deelt", doel: "Kunnen nagaan of een gedeeld bestand is aangekomen, en wie erbij was", wie: "Medewerkers, gasten en wie een link kreeg", gegevens: "Welk bestand, wanneer, en wie het opende. Bij een link alleen welke link het was.", grondslag: "belang", ontvangers: "Wie het bestand deelde", bewaren: dagen("gezien-bewaren"), buiten: "nee" }) },
  { id: "werk", als: "werk", waarden: () => ({ naam: "Klanten, uren en facturen", doel: "Werk uitvoeren, rekeningen sturen en de administratie bijhouden", wie: "Klanten en leveranciers", gegevens: "Naam, adres, KVK-nummer, rekeningnummer, gewerkte uren en bedragen", grondslag: "overeenkomst", ontvangers: "De Belastingdienst en je boekhouder", bewaren: "Zeven jaar, dat vraagt de Belastingdienst", buiten: "nee" }) },
  { id: "team", als: "team", waarden: () => ({ naam: "Personeel en verlof", doel: "Afspraken met medewerkers en verlof bijhouden", wie: "Medewerkers", gegevens: "Naam, functie, werkdagen en verlof", grondslag: "overeenkomst", ontvangers: "Niemand", bewaren: "Twee jaar na het vertrek", buiten: "nee" }) },
  { id: "rooster", als: "rooster", waarden: () => ({ naam: "Rooster", doel: "Plannen wie wanneer werkt", wie: "Medewerkers", gegevens: "Naam, diensten en wanneer iemand niet kan", grondslag: "overeenkomst", ontvangers: "Collega's in hetzelfde rooster", bewaren: dagen("rooster-bewaren"), buiten: "nee" }) },
  { id: "vereniging", als: "vereniging", waarden: () => ({ naam: "Ledenadministratie", doel: "Weten wie lid is en leden informeren", wie: "Leden, oud-leden en ouders van jonge leden", gegevens: "Naam, adres, geboortedatum, contactgegevens en lidmaatschap", grondslag: "overeenkomst", ontvangers: "Het bestuur, ieder wat bij zijn functie hoort", bewaren: dagen("oudleden-bewaren"), buiten: "nee" }) },
  { id: "contributie", als: "vereniging", waarden: () => ({ naam: "Contributie", doel: "Contributie innen en de administratie bijhouden", wie: "Leden, en wie voor een lid betaalt", gegevens: "Naam, rekeningnummer, bedragen en betalingen", grondslag: "overeenkomst", ontvangers: "De penningmeester en de kascommissie, en bij een incasso de bank", bewaren: dagen("contributie-bewaren"), buiten: "nee" }) },
  { id: "tickets", als: "tickets", waarden: () => ({ naam: "Tickets", doel: "Storingen en vragen oplossen", wie: "Medewerkers en klanten", gegevens: "Naam, mailadres, telefoonnummer, wat iemand meldt en het antwoord daarop, en wie wanneer storingsdienst heeft", grondslag: "belang", ontvangers: "Wie achter het loket zit", bewaren: dagen("tickets-bewaren"), buiten: "nee" }) },
  { id: "apparaten", als: "apparaten", waarden: () => ({ naam: "Apparaten", doel: "Bijhouden wie welk apparaat heeft", wie: "Medewerkers", gegevens: "Naam, welk apparaat iemand heeft of had, en wanneer", grondslag: "belang", ontvangers: "Wie de apparaten beheert of storingen oplost", bewaren: dagen("apparaten-bewaren"), buiten: "nee" }) },
  { id: "onkosten", als: "onkosten", waarden: () => ({ naam: "Onkosten", doel: "Gemaakte kosten terugbetalen", wie: "Medewerkers", gegevens: "Naam, rekeningnummer, bonnetjes en ritten", grondslag: "overeenkomst", ontvangers: "De administratie", bewaren: "Zeven jaar, dat vraagt de Belastingdienst", buiten: "nee" }) },
  { id: "chat", als: "chat", waarden: () => ({ naam: "Chat", doel: "Overleggen met collega's en gasten", wie: "Medewerkers en gasten", gegevens: "Naam en alles wat iemand schrijft", grondslag: "belang", ontvangers: "Wie in het gesprek zit", bewaren: dagen("chat-bewaren"), buiten: "nee" }) },
  { id: "wiki", als: "wiki", waarden: () => ({ naam: "Wiki", doel: "Kennis en afspraken bewaren en samen bijhouden", wie: "Medewerkers, en wie op een pagina genoemd wordt", gegevens: "Naam van wie schrijft of reageert, en wat er op de pagina's staat", grondslag: "belang", ontvangers: "Met wie je een ruimte deelt", bewaren: TOT, buiten: "nee" }) },
  { id: "tekenen", als: "tekenen", waarden: () => ({ naam: "Ondertekenen", doel: "Contracten laten tekenen en kunnen bewijzen wie dat deed", wie: "Wie tekent", gegevens: "Naam, mailadres, handtekening, netwerkadres en tijd", grondslag: "overeenkomst", ontvangers: "De andere ondertekenaars", bewaren: TOT, buiten: "nee" }) },
  { id: "papieren", als: "papieren", waarden: () => ({ naam: "Contracten en polissen", doel: "Contracten bewaren en op tijd opzeggen", wie: "Contactpersonen", gegevens: "Naam en wat er in het contract staat", grondslag: "overeenkomst", ontvangers: "Niemand", bewaren: TOT, buiten: "nee" }) },
  { id: "vragenlijsten", als: "vragenlijsten", waarden: () => ({ naam: "Vragenlijsten", doel: "Vragen wat mensen vinden of nodig hebben", wie: "Wie de vragen invult", gegevens: "De antwoorden, en de naam als je daarom vraagt", grondslag: "toestemming", ontvangers: "Niemand", bewaren: ingevuld(), buiten: "nee" }) },
];
/** Onderdelen die iemand voor zichzelf gebruikt, die geen gegevens van anderen bewaren of die alleen iets tonen of wijzigen wat elders al staat. */
export const GEEN_VERWERKING = ["pdf", "thuis", "stamgegevens", "formulieren", "id-kopie", "wachtwoorden", "authenticator", "ereader", "spotify", "later-lezen", "toiletten", "mijn-auto", "mijn-routes", "klembord", "reisverzoek", "checkin", "signalen", "muziek", "uitschrijven", "veilig-openen", "pakketten", "geheimlink", "webtaken"];

/** `bij`: de onderwerpen waarin je cloud of jij hier iets tegen doet. Het scherm laat hun stand erbij zien. */
interface RisicoVoorstel { id: string; bij: string[]; naam: string; gevolg: string; kans: 1 | 2 | 3; ernst: 1 | 2 | 3 }
export const RISICOS: RisicoVoorstel[] = [
  { id: "wachtwoord", bij: ["inloggen", "rechten"], naam: "Iemand logt in met een gestolen wachtwoord", gevolg: "Een ander leest mee, en kan namens jullie mailen.", kans: 2, ernst: 3 },
  { id: "toestel", bij: ["toestellen", "versleuteling"], naam: "Een telefoon of laptop raakt kwijt", gevolg: "Wie hem vindt, komt bij mail en bestanden.", kans: 2, ernst: 2 },
  { id: "phishing", bij: ["mensen", "malware"], naam: "Iemand klikt op een foute link in een mail", gevolg: "Een wachtwoord lekt uit, of er komt een virus op de computer.", kans: 3, ernst: 2 },
  { id: "verkeerd", bij: ["delen", "rechten"], naam: "Gegevens komen bij de verkeerde terecht", gevolg: "Een datalek, vaak door een mail of een link aan de verkeerde persoon.", kans: 2, ernst: 2 },
  { id: "vertrokken", bij: ["rechten", "mensen"], naam: "Iemand die weg is kan er nog bij", gevolg: "Gegevens gaan mee naar een ander bedrijf.", kans: 1, ernst: 2 },
  { id: "gijzel", bij: ["backup", "malware"], naam: "Een virus maakt alle bestanden onleesbaar", gevolg: "Het werk ligt stil tot alles is teruggehaald.", kans: 1, ernst: 3 },
  { id: "terug", bij: ["backup"], naam: "De back-up blijkt niet te werken", gevolg: "Gegevens zijn voorgoed kwijt.", kans: 1, ernst: 3 },
  { id: "uitval", bij: ["uitval", "bewaking"], naam: "Een server of datacenter valt uit", gevolg: "Niemand kan bij zijn mail en bestanden.", kans: 2, ernst: 2 },
  { id: "aanbieder", bij: ["leveranciers", "overstappen"], naam: "Een aanbieder stopt of wordt veel duurder", gevolg: "Je moet snel verhuizen.", kans: 1, ernst: 2 },
  { id: "beheerder", bij: ["beheer", "uitval"], naam: "De beheerder valt weg", gevolg: "Niemand kan storingen oplossen of mensen toevoegen.", kans: 1, ernst: 3 },
  { id: "lek", bij: ["bijwerken", "software", "netwerk"], naam: "Een lek in de software wordt misbruikt", gevolg: "Een aanvaller komt binnen zonder wachtwoord.", kans: 1, ernst: 3 },
  { id: "telang", bij: ["bewaren", "privacy"], naam: "Gegevens blijven staan die weg hadden gemoeten", gevolg: "Bij een lek ligt er meer op straat dan nodig, en je houdt je niet aan de AVG.", kans: 2, ernst: 1 },
  { id: "telaat", bij: ["voorvallen"], naam: "Een datalek wordt te laat gemeld", gevolg: "Een boete, en mensen kunnen zich niet op tijd beschermen.", kans: 1, ernst: 2 },
];

/** Staat het herkennen van gezichten bij iemand aan? */
const gezichten = () => !!db.prepare("SELECT 1 FROM face_users WHERE enabled = 1 LIMIT 1").get();

// ───────── Lezen en schrijven ─────────

interface DbRij { id: string; waarden: string; weg: number; door: number; naam: string; gewijzigd: number }
const rijen = (soort: Lijst) => new Map((db.prepare("SELECT id, waarden, weg, door, naam, gewijzigd FROM compliance_register WHERE soort = ? ORDER BY gemaakt, id").all(soort) as DbRij[]).map((r) => [r.id, r]));

/** Binnen 72 uur na het ontdekken meld je een datalek met risico; null = dit voorval hoeft niet (meer) gemeld. */
export function meldenVoor(w: Waarden): number | null {
  return w.soort === "datalek" && w.risico !== "nee" && !w.gemeld && w.klaar !== "ja" && typeof w.ontdekt === "number" ? w.ontdekt + 72 * UUR : null;
}
/** Binnen een maand antwoord je op een vraag over iemands gegevens, of binnen drie als je uitstel nam (artikel 12 lid 3); null = al klaar. */
export const antwoordVoor = (w: Waarden): number | null => (w.klaar !== "ja" && !w.beantwoord && typeof w.ontvangen === "string" ? maandenLater(Date.parse(w.ontvangen), w.uitstel === "ja" ? 3 : 1) : null);
/** Een lijst die je niet elk jaar naloopt: hij is klaar als elke regel is afgerond. */
export const perKeer = (soort: Lijst) => soort === "voorvallen" || soort === "verzoeken" || soort === "verbeteringen";
/** Kans maal schade: 1 en 2 laag, 3 en 4 middel, 6 en 9 hoog. */
export const zwaarte = (w: Waarden) => { const n = Number(w.kans) * Number(w.ernst); return n >= 6 ? "hoog" : n >= 3 ? "middel" : "laag"; };

const tekstVan = (v: Veld, w: string | number | null) => (v.soort === "keuze" ? v.keuzes!.find(([k]) => k === w)?.[1] ?? "" : String(w ?? ""));
/** Staat hier nog wat je cloud voorstelde? Dat kan in elke taal zijn opgeslagen. */
const zelfde = (bewaard: string | number | null, voorstel: string | number | null) => (bewaard ?? "") === (voorstel ?? "") || (typeof voorstel === "string" && TALEN.some((taal) => vertaalBericht(taal, voorstel, { los: true }) === bewaard));
function verschillen(soort: Lijst, waarden: Waarden, basis: Waarden, nieuw: Waarden, t: (s: string) => string): Verschil[] {
  return REGISTERS[soort].velden.flatMap((v) => {
    const was = basis[v.id] ?? null, wordt = nieuw[v.id] ?? null, nu = waarden[v.id] ?? null; if (was === wordt || zelfde(nu, wordt)) return [];
    const eigen = !zelfde(nu, was);
    return [{ veld: v.id, naam: v.naam, was: v.soort === "keuze" || !eigen ? t(tekstVan(v, eigen ? nu : was)) : tekstVan(v, nu), wordt: t(tekstVan(v, wordt)), waarde: typeof wordt === "string" && v.soort !== "keuze" ? t(wordt) : wordt, veilig: !eigen }];
  });
}

/** Waar de voorstellen vandaan komen. `kansen`: hoe groot je cloud de kans op een risico nu vindt (stand.ts). */
export interface Bij { leveranciers: Leverancier[]; bezittingen: Bezit[]; kansen: Record<string, 1 | 2 | 3> }
const NIETS: Bij = { leveranciers: [], bezittingen: [], kansen: {} };
/** `t` vertaalt wat van ons is: de voorstellen. Wat iemand opsloeg blijft zoals het is. */
export function lijst(soort: Lijst, { leveranciers, bezittingen, kansen } = NIETS, t = (s: string) => s, nu = Date.now(), taal = "nl"): Rij[] {
  const bewaard = rijen(soort), leeg = (w: Waarden): Waarden => Object.fromEntries(REGISTERS[soort].velden.map((v) => [v.id, typeof w[v.id] === "string" ? t(w[v.id] as string) : w[v.id] ?? (v.keuzes?.[0][0] ?? null)]));
  const basis = new Map((db.prepare("SELECT id, voorstel FROM compliance_basis WHERE soort = ?").all(soort) as { id: string; voorstel: string }[]).map((b) => [b.id, JSON.parse(b.voorstel) as Waarden]));
  const maak = (id: string, eigen: boolean, voor: Waarden, weetjes: Weetje[] = []): Rij | null => {
    const b = bewaard.get(id), toen = basis.get(id); bewaard.delete(id);
    if (b?.weg) return null;
    const waarden = b ? { ...leeg({}), ...JSON.parse(b.waarden) as Waarden } : leeg(voor), voorMelden = soort === "voorvallen" ? meldenVoor(waarden) : null, antwoord = soort === "verzoeken" ? antwoordVoor(waarden) : null;
    // Een voorval of een vraag is klaar als het afgerond is; al het andere loop je elk jaar na.
    const open = perKeer(soort) ? waarden.klaar !== "ja" : !b || b.gewijzigd < nu - JAAR;
    let let_op: string | null = null;
    if (voorMelden !== null) let_op = nu > voorMelden ? t("De 72 uur om dit te melden zijn om.") : t(`Meld dit binnen ${Math.max(1, Math.round((voorMelden - nu) / UUR))} uur, of leg uit waarom het niet hoeft.`);
    if (antwoord !== null && nu > antwoord - 7 * DAG) let_op = nu > antwoord + DAG ? t("Je had hier al op moeten antwoorden.") : t(`Antwoord uiterlijk op ${new Date(antwoord).toLocaleDateString(streek(taal), { day: "numeric", month: "long", timeZone: "UTC" })}.`);
    if (soort === "verbeteringen" && open && typeof waarden.voor === "string" && Date.parse(waarden.voor) + DAG < nu) let_op = t("Dit had al klaar moeten zijn.");
    return { id, eigen, waarden, nagekeken: b?.gewijzigd ?? null, door: b?.naam ?? null, open, weetjes, let: let_op, tot: voorMelden ?? antwoord, anders: b && toen && !eigen ? verschillen(soort, waarden, toen, voor, t) : [], ...(eigen ? {} : { ruw: voor }), ...(perKeer(soort) && b && b.door !== OWNER_ID ? { nieuw: true } : {}) };
  };
  const uit: (Rij | null)[] = [];
  if (soort === "verwerkingen") {
    const aan = new Set([...onderdelenAan(), ...(gezichten() ? ["gezichten"] : [])]);
    for (const v of VERWERKINGEN) { const nu = (!v.als || aan.has(v.als)) && (v.mits?.() ?? true); if (nu || bewaard.has(v.id)) uit.push(maak(v.id, false, v.waarden(), nu ? [] : [{ tekst: "Dit onderdeel staat nu uit." }])); }
  }
  if (soort === "risicos") for (const r of RISICOS) uit.push(maak(r.id, false, { naam: r.naam, gevolg: r.gevolg, kans: String(kansen[r.id] ?? r.kans), ernst: String(r.ernst), doen: "kleiner" }));
  if (soort === "leveranciers") for (const l of leveranciers) uit.push(maak(l.id, false, { naam: l.naam, doet: l.doet, land: l.land, contract: l.contract, belang: l.belang }, l.weetjes));
  if (soort === "bezittingen") for (const { id, weetjes, ...b } of bezittingen) uit.push(maak(id, false, b, weetjes));
  if (soort === "doelen") for (const d of DOELEN) uit.push(maak(d.id, false, { naam: d.naam, meten: d.meten }));
  const WEG: Partial<Record<Lijst, [RegExp, string]>> = { leveranciers: [/^plek-/, "Je cloud gebruikt dit bedrijf nu niet meer."], bezittingen: [/^(server|toestel|van|apparaat)-/, "Je cloud ziet dit nu niet meer. Is het weg, haal het dan uit de lijst."] };
  for (const id of [...bewaard.keys()]) uit.push(maak(id, true, {}, WEG[soort]?.[0].test(id) ? [{ tekst: WEG[soort]![1] }] : []));
  return uit.filter((r): r is Rij => !!r);
}

function schoon(soort: Lijst, w: Record<string, unknown>): Waarden {
  const uit: Waarden = {};
  for (const v of REGISTERS[soort].velden) {
    const x = w[v.id], tekst = typeof x === "string" ? x.trim() : "";
    if (v.soort === "moment" || v.soort === "getal") uit[v.id] = typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null;
    else if (v.soort === "keuze") uit[v.id] = v.keuzes!.some(([k]) => k === tekst) ? tekst : v.keuzes![0][0];
    else if (v.soort === "dag") uit[v.id] = /^\d{4}-\d{2}-\d{2}$/.test(tekst) ? tekst : null;
    else uit[v.id] = tekst.slice(0, v.soort === "tekst" ? 4000 : 300) || null;
    if (v.nodig && !uit[v.id]) throw fout(400, "Vul de velden met een sterretje in");
  }
  if (typeof uit.ontdekt === "number" && uit.ontdekt > Date.now() + DAG) throw fout(400, "Het moment van ontdekken ligt in de toekomst");
  return uit;
}
const MAX = 500;
/** `id` leeg = een nieuwe regel. `door` 0 = iemand van buiten, via de openbare pagina (pagina.ts). `ruw`: het voorstel van je cloud op dit moment, zodat hij later ziet wat er veranderde. Geeft het id. */
export function bewaar(soort: Lijst, id: string | null, waarden: Record<string, unknown>, door: number, bekend: boolean, nu = Date.now(), ruw?: Waarden): string {
  const w = schoon(soort, waarden);
  if (id && !bekend) throw fout(404, "Deze regel bestaat niet meer");
  if (!id && (db.prepare("SELECT COUNT(*) FROM compliance_register WHERE soort = ? AND weg = 0").pluck().get(soort) as number) >= MAX) throw fout(400, `Er kunnen hooguit ${MAX} regels in deze lijst`);
  const nr = id ?? crypto.randomUUID();
  db.prepare(`INSERT INTO compliance_register (id, soort, waarden, weg, door, naam, gemaakt, gewijzigd) VALUES (?,?,?,0,?,?,?,?)
    ON CONFLICT(soort, id) DO UPDATE SET waarden = excluded.waarden, weg = 0, door = excluded.door, naam = excluded.naam, gewijzigd = excluded.gewijzigd`)
    .run(nr, soort, JSON.stringify(w), door, getUser(door)?.name ?? "", nu, nu);
  if (ruw) onthoudVoorstel(soort, nr, ruw);
  return nr;
}
const onthoudVoorstel = (soort: Lijst, id: string, ruw: Waarden) => db.prepare("INSERT INTO compliance_basis (soort, id, voorstel) VALUES (?,?,?) ON CONFLICT(soort, id) DO UPDATE SET voorstel = excluded.voorstel").run(soort, id, JSON.stringify(ruw));
/** Neemt over wat er in je cloud veranderde. Wie de regel nakeek en wanneer blijft staan, want niemand las hem opnieuw. `alles`: ook wat iemand zelf invulde. */
export function werkBij(soort: Lijst, r: Rij, alles: boolean): Verschil[] {
  const neem = r.anders.filter((x) => alles || x.veilig); if (!neem.length || !r.ruw) return [];
  db.transaction(() => {
    db.prepare("UPDATE compliance_register SET waarden = ? WHERE soort = ? AND id = ?").run(JSON.stringify({ ...r.waarden, ...Object.fromEntries(neem.map((x) => [x.veld, x.waarde])) }), soort, r.id);
    // Wat nog niet is overgenomen blijft een verschil: voor dat veld houden we het oude voorstel.
    const toen = JSON.parse(db.prepare("SELECT voorstel FROM compliance_basis WHERE soort = ? AND id = ?").pluck().get(soort, r.id) as string) as Waarden, rest = r.anders.filter((x) => !neem.includes(x)).map((x) => x.veld);
    onthoudVoorstel(soort, r.id, { ...r.ruw!, ...Object.fromEntries(rest.map((v) => [v, toen[v] ?? null])) });
  })();
  return neem;
}
/** Een voorgestelde regel gaat niet weg maar uit beeld: anders stond hij er morgen weer. */
export function haalWeg(soort: Lijst, id: string, door: number, nu = Date.now()) {
  if (soort === "voorvallen" || soort === "verbeteringen") throw fout(400, soort === "voorvallen" ? "Een voorval blijft bewaard, want daar kan iemand later naar vragen. Rond het af als het klaar is." : "Een verbeterpunt blijft bewaard, want daar kan iemand later naar vragen. Rond het af als het klaar is.");
  db.prepare(`INSERT INTO compliance_register (id, soort, waarden, weg, door, naam, gemaakt, gewijzigd) VALUES (?,?,'{}',1,?,?,?,?)
    ON CONFLICT(soort, id) DO UPDATE SET weg = 1, door = excluded.door, naam = excluded.naam, gewijzigd = excluded.gewijzigd`).run(id, soort, door, getUser(door)?.name ?? "", nu, nu);
}
/** Is de eigenaar hier al mee begonnen? Pas dan staat er iets van in "Wat moet er nog". */
export const begonnen = () => !!db.prepare("SELECT 1 FROM compliance_verklaringen LIMIT 1").get() || !!db.prepare("SELECT 1 FROM compliance_register LIMIT 1").get();
