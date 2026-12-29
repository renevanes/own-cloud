/**
 * De stukken die de AVG op papier wil, gemaakt uit wat je cloud al weet: de privacyverklaring voor je klanten, het onderzoek naar een groot risico (DPIA),
 * een antwoord op een vraag van iemand, en de teksten bij een datalek. Het zijn voorstellen: iemand leest ze na en legt ze vast, of kopieert ze.
 *
 * Een stuk is gewone tekst. Een korte regel zonder punt, met een lege regel ervoor, is een kopje (`naarHtml`).
 */
import crypto from "node:crypto";
import { esc } from "../ondertekening/opmaak.js";
import type { Bedrijf } from "../facturen/rekenen.js";
import { DAG, maandenLater, type T } from "./basis.js";
import type { Rij } from "./registers.js";
import { REGISTERS, RISICOS } from "./registers.js";
import type { Alles } from "./stand.js";
import { datumIn } from "./voorstellen.js";

export interface Met { t: T; taal: string; nu: number; bedrijf: Bedrijf }
const w = (r: Rij, id: string) => String(r.waarden[id] ?? "").trim();
const keuze = (soort: "verwerkingen" | "verzoeken", r: Rij, id: string) => REGISTERS[soort].velden.find((v) => v.id === id)?.keuzes?.find(([k]) => k === r.waarden[id])?.[1] ?? "";
const contact = ({ t, bedrijf: b }: Met) => [b.naam || t("[vul hier de naam van je bedrijf in]"), [b.straat, [b.postcode, b.plaats].filter(Boolean).join(" ")].filter(Boolean).join(", "), b.kvk && t(`KVK-nummer ${b.kvk}`), b.mail || t("[vul hier je mailadres in]")].filter(Boolean).join("\n");
/** Alinea's onder elkaar, met een lege regel ertussen. */
const stuk = (...l: (string | false | null | undefined)[]) => l.filter(Boolean).join("\n\n");

/** Wat er in moet staan volgt uit artikel 13 en 14: wie je bent, waarvoor, op welke grond, wie het krijgt, hoe lang, welke rechten iemand heeft en waar je kunt klagen. */
export function privacyverklaring(a: Alles, m: Met): string {
  const { t } = m, rijen = a.lijsten.verwerkingen, mail = m.bedrijf.mail, bedrijven = a.lijsten.leveranciers.filter((r) => r.waarden.contract !== "nvt");
  const regel = (naam: string, tekst: string) => tekst && `${t(naam)} ${tekst}${/[.!?]$/.test(tekst) ? "" : "."}`;
  return stuk(t("Privacyverklaring"), t("Hier lees je welke gegevens wij van je hebben, waarom, en wat je daarover te zeggen hebt."), t("Wie wij zijn"), contact(m),
    ...rijen.flatMap((r) => [w(r, "naam"), [regel("Waarvoor:", w(r, "doel")), regel("Van wie:", w(r, "wie")), regel("Welke gegevens:", w(r, "gegevens")), regel("Waarom het mag:", t(keuze("verwerkingen", r, "grondslag"))), regel("Wie ze ook krijgt:", w(r, "ontvangers")), regel("Hoe lang we ze houden:", w(r, "bewaren"))].filter(Boolean).join("\n")]),
    t("Wie ons helpt"), bedrijven.length ? [t("Deze bedrijven bewaren of verwerken gegevens voor ons. Ze mogen er niets anders mee doen."), ...bedrijven.map((r) => [w(r, "naam"), w(r, "land") && `(${w(r, "land")})`, w(r, "doet") && `: ${w(r, "doet")}`].filter(Boolean).join(" ").replace(" :", ":"))].join("\n") : t("Wij bewaren alles zelf."),
    t(rijen.some((r) => r.waarden.buiten === "zoek") ? "[Zoek uit of er gegevens naar een land buiten Europa gaan, en schrijf dat hier op]" : rijen.some((r) => r.waarden.buiten === "ja") || !a.europa ? "Sommige gegevens gaan naar een land buiten Europa. Vraag ons gerust welke afspraken we daarover hebben." : "Je gegevens blijven in Europa."), t("Wat jij mag"),
    t("Je mag vragen welke gegevens we van je hebben. Je mag ze laten verbeteren of verwijderen, meenemen, en vragen om er minder mee te doen of ermee te stoppen. Gaf je toestemming, dan mag je die altijd intrekken."),
    t(mail ? `Mail daarvoor naar ${mail}. Je krijgt binnen een maand antwoord, en het kost niets.` : "Neem daarvoor contact met ons op. Je krijgt binnen een maand antwoord, en het kost niets."),
    t("Ben je het niet met ons eens, dan kun je een klacht indienen bij de Autoriteit Persoonsgegevens."), t("Beslissingen"), t("Wij laten geen computer alleen beslissen over iets wat voor jou belangrijk is."),
    t(`Deze verklaring is van ${datumIn(m.taal, m.nu)}.`));
}

/** Wat je van je mensen vraagt (ISO 27001, 5.10, 6.2, 6.4, 6.6, 6.7, 7.7). Kort genoeg om echt te lezen: iedereen zegt er ja op (samen.ts). */
export function afspraken(a: Alles, m: Met): string {
  const { t } = m, stap = !a.meting.zonderStap || a.meting.eis;
  return stuk(t("Afspraken over veilig werken"), t("Deze afspraken gelden voor iedereen die hier werkt, op kantoor en thuis."),
    t("Inloggen"), t("Je wachtwoord is alleen van jou, en je gebruikt het nergens anders."), t(stap ? "Je logt in met een tweede stap." : "Je zet een tweede inlogstap aan."), t("Loop je weg, dan vergrendel je je scherm."),
    t("Gegevens"), t("Wat je hier leest blijft hier, ook als je hier niet meer werkt."), t("Je deelt alleen met wie het nodig heeft, en leest het adres nog eens voordat je iets verstuurt."), t("Gegevens van klanten zet je niet in je eigen mail, in een andere cloud of in een gratis AI-dienst."), t("Je bewaart niets langer dan nodig is."),
    t("Toestellen en onderweg"), t("Je werkt je telefoon en computer bij zodra dat kan, en zet er alleen programma's op die je voor je werk nodig hebt."), t("Onderweg gebruik je je eigen verbinding, en geen open wifi."), t("Papieren met gegevens laat je niet liggen."),
    t("Als er iets misgaat"), t("Zie je iets wat je niet vertrouwt, of ging er iets fout, dan meld je dat meteen bij Veilig werken. Je krijgt daar geen verwijt over."),
    t("Als je weggaat"), t("Je levert alles in, en je account gaat dezelfde dag dicht."), t("Houdt iemand zich er niet aan, dan praten we daar eerst over. Gebeurt het vaker, dan volgt een waarschuwing."));
}

/** Waar de privacyverklaring uit gemaakt is, in één getal. Verandert het, dan klopt de vastgelegde tekst misschien niet meer. In elke taal hetzelfde. */
export function kenmerk(a: Alles, b: Bedrijf): string {
  const rij = (r: Rij) => (r.nagekeken || !r.ruw ? r.waarden : r.ruw), velden = ["naam", "doel", "wie", "gegevens", "grondslag", "ontvangers", "bewaren", "buiten"];
  return crypto.createHash("sha256").update(JSON.stringify([a.lijsten.verwerkingen.map((r) => velden.map((v) => rij(r)[v] ?? "")), a.lijsten.leveranciers.filter((r) => r.waarden.contract !== "nvt").map((r) => ["naam", "land", "doet"].map((v) => rij(r)[v] ?? "")), a.europa, b.naam, b.straat, b.postcode, b.plaats, b.kvk, b.mail])).digest("hex");
}

/** Een DPIA (artikel 35): wat je doet, of het nodig is, wat er mis kan gaan en wat je ertegen doet. De eerste en laatste vragen weet alleen een mens. */
export function dpia(r: Rij, a: Alles, m: Met): string {
  const { t } = m, stand = new Map(a.onderwerpen.map((o) => [o.id, o])), bij = RISICOS.filter((x) => ["wachtwoord", "verkeerd", "lek", "telang", "toestel"].includes(x.id));
  return stuk(t(`Onderzoek naar de risico's: ${w(r, "naam")}`), t("Wat we doen"), [w(r, "doel"), `${t("Van wie:")} ${w(r, "wie")}`, `${t("Welke gegevens:")} ${w(r, "gegevens")}`, `${t("Wie ze ook krijgt:")} ${w(r, "ontvangers")}`, `${t("Hoe lang we ze houden:")} ${w(r, "bewaren")}`].join("\n"),
    t("Waarom het nodig is"), t("[Leg uit waarom dit nodig is, en waarom het niet met minder gegevens kan]"), t("Wat er mis kan gaan"),
    ...bij.map((x) => { const vast = x.bij.flatMap((id) => { const o = stand.get(id); return o ? [...o.feiten.filter((f) => f.stand === "goed").map((f) => f.tekst), ...(o.vast ?? [])] : []; }); return [`${t(x.naam)}. ${t(x.gevolg)}`, vast.length ? `${t("Wat we ertegen doen:")} ${[...new Set(vast)].slice(0, 4).join(" ")}` : ""].filter(Boolean).join("\n"); }),
    r.id === "gezichten" && [t("Iemand die niet op de foto's herkend wil worden, wordt toch herkend."), `${t("Wat we ertegen doen:")} ${t("Het herkennen gebeurt op onze eigen server. Je zet het per persoon in je cloud aan of uit.")}`].join("\n"),
    t("Wat de mensen ervan vinden"), t("[Schrijf op of je het aan de mensen om wie het gaat hebt gevraagd, en wat ze zeiden]"), t("Ons besluit"),
    t("[Schrijf op of het risico klein genoeg is, wie dat besloot en wanneer. Blijft het risico groot, overleg dan eerst met de Autoriteit Persoonsgegevens]"));
}

export interface Vondst { titel: string; aantal: number }
/** Een antwoord op een vraag over iemands gegevens. `gevonden` is wat er in de cloud op naam en adres van die persoon staat. */
export function antwoord(r: Rij, gevonden: Vondst[], a: Alles, m: Met): { onderwerp: string; tekst: string } {
  const { t } = m, soort = String(r.waarden.soort), dag = typeof r.waarden.ontvangen === "string" ? datumIn(m.taal, Date.parse(r.waarden.ontvangen)) : "", staat = gevonden.filter((g) => g.aantal);
  const lijst = staat.map((g) => `${g.titel}: ${g.aantal}`).join("\n"), rijen = a.lijsten.verwerkingen;
  const midden: Record<string, string[]> = {
    inzage: [staat.length ? `${t("Dit hebben we van je gevonden:")}\n${lijst}` : t("We hebben geen gegevens van je gevonden."), ...(staat.length ? [t("Een kopie zit bij deze mail. [Voeg de kopie toe]"),
      `${t("Waarvoor we gegevens gebruiken en hoe lang we ze houden:")}\n${rijen.map((x) => `${w(x, "naam")}: ${w(x, "doel")}. ${w(x, "bewaren")}.`.replace(/\.\./g, ".")).join("\n")}`,
      t("Je mag je gegevens ook laten verbeteren of verwijderen, en vragen om ermee te stoppen.")] : [])],
    verbeteren: [t("We hebben aangepast wat niet klopte: [vul hier in wat er veranderd is]"), t("Aan wie we het eerder doorgaven, hebben we de verbetering ook laten weten.")],
    verwijderen: [t("We hebben je gegevens verwijderd. In onze back-ups kunnen ze langer blijven staan, tot die verlopen. We gebruiken ze daar niet meer."), t("Dit bewaren we nog, omdat de wet dat vraagt: [vul hier in wat blijft, bijvoorbeeld facturen, of haal deze zin weg]")],
    meenemen: [t("Je gegevens zitten bij deze mail, in een bestand dat andere programma's kunnen lezen. [Voeg het bestand toe]")],
    bezwaar: [t("We gebruiken je gegevens hier niet meer voor: [vul hier in waarvoor je stopt]")],
  };
  return { onderwerp: t("Je vraag over je gegevens"), tekst: stuk(t(`Beste ${w(r, "naam")},`), dag ? t(`Op ${dag} kregen we je vraag over je gegevens.`) : t("We kregen je vraag over je gegevens."), ...(midden[soort] ?? midden.inzage),
    t("Ben je het hier niet mee eens? Laat het ons weten. Je kunt ook een klacht indienen bij de Autoriteit Persoonsgegevens."), `${t("Met vriendelijke groet,")}\n${m.bedrijf.naam}`) };
}
/** Meer tijd nodig: dat vertel je binnen de eerste maand, met de reden (artikel 12 lid 3). */
export function uitstel(r: Rij, m: Met): { onderwerp: string; tekst: string } {
  const { t } = m, tot = datumIn(m.taal, maandenLater(Date.parse(String(r.waarden.ontvangen)), 3));
  return { onderwerp: t("Je vraag over je gegevens"), tekst: stuk(t(`Beste ${w(r, "naam")},`), t("Je vroeg ons naar je gegevens. We hebben meer tijd nodig om je goed te antwoorden, omdat [vul hier de reden in]."), t(`Je krijgt uiterlijk op ${tot} antwoord.`), t("Ben je het hier niet mee eens? Je kunt een klacht indienen bij de Autoriteit Persoonsgegevens."), `${t("Met vriendelijke groet,")}\n${m.bedrijf.naam}`) };
}

/** Wat artikel 33 in de melding aan de Autoriteit Persoonsgegevens wil, in de volgorde waarin je het nodig hebt. */
export function melding(r: Rij, m: Met): string {
  const { t } = m, of = (id: string, anders: string) => w(r, id) || t(anders), wanneer = typeof r.waarden.ontdekt === "number" ? new Date(r.waarden.ontdekt).toLocaleString(m.taal === "nl" ? "nl-NL" : "en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Amsterdam" }) : "";
  const laat = typeof r.waarden.ontdekt === "number" && m.nu > r.waarden.ontdekt + 3 * DAG;
  return stuk(t("Melding van een datalek"), `${t("Wie meldt:")}\n${contact(m)}`, t(`Ontdekt op ${wanneer}. [Schrijf op hoe het werd ontdekt en sinds wanneer het speelde]`), laat && t("We melden dit later dan 72 uur na het ontdekken, omdat [vul hier de reden in]."),
    `${t("Wat er gebeurde:")}\n${stuk(w(r, "naam"), of("wat", "[vul hier in wat er gebeurde]"))}`, `${t("Om welke gegevens het gaat:")} ${of("gegevens", "[vul hier in welke gegevens]")}`, `${t("Van hoeveel mensen:")} ${of("aantal", "[vul hier een aantal of een schatting in]")}`,
    t("Wat de gevolgen kunnen zijn: [vul hier in, bijvoorbeeld oplichting of identiteitsfraude]"), `${t("Wat we eraan deden en nog doen:")} ${of("geleerd", "[vul hier in, bijvoorbeeld wachtwoorden gewijzigd of het bericht laten wissen]")}`,
    t(r.waarden.ingelicht ? "De mensen om wie het gaat zijn ingelicht." : "De mensen om wie het gaat zijn nog niet ingelicht, omdat [vul hier de reden in]."));
}
/** Artikel 34: in gewone taal, met wat iemand zelf kan doen. */
export function bericht(r: Rij, m: Met): { onderwerp: string; tekst: string } {
  const { t } = m, of = (id: string, anders: string) => w(r, id) || t(anders);
  return { onderwerp: t("Er is iets misgegaan met je gegevens"), tekst: stuk(t("Beste [naam],"), t("Er is iets misgegaan met gegevens van jou. We vinden dat heel vervelend, en leggen uit wat er gebeurde en wat je kunt doen."), `${t("Wat er gebeurde:")} ${of("wat", "[vul hier in wat er gebeurde]")}`,
    `${t("Om welke gegevens het gaat:")} ${of("gegevens", "[vul hier in welke gegevens]")}`, t("Wat je ervan kunt merken: [vul hier in, bijvoorbeeld een valse mail of een telefoontje]"), `${t("Wat wij doen:")} ${of("geleerd", "[vul hier in, bijvoorbeeld wachtwoorden gewijzigd of het bericht laten wissen]")}`,
    t("Wat jij kunt doen: wijzig je wachtwoord als het om een account gaat, en klik niet op links in berichten die je niet verwacht."), t(m.bedrijf.mail ? `Heb je vragen? Mail naar ${m.bedrijf.mail}.` : "Heb je vragen? Neem contact met ons op."), `${t("Met vriendelijke groet,")}\n${m.bedrijf.naam}`) };
}

/** Voor de openbare pagina: kopjes en alinea's, verder niets. */
export function naarHtml(tekst: string): string {
  return tekst.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean).map((s, i) => (i === 0 && !/[.!?:]$/.test(s) && !s.includes("\n") ? `<h1>${esc(s)}</h1>` : !s.includes("\n") && s.length <= 70 && !/[.!?:,\]]$/.test(s) ? `<h2>${esc(s)}</h2>` : `<p>${esc(s).replace(/\n/g, "<br>")}</p>`)).join("\n");
}
