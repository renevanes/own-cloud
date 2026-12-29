// taal: niet vertalen (een contract is in de taal van je klant; elke voorbeeldtekst staat hier in beide talen)
/**
 * Een contract maken: een voorbeeldtekst waar de gegevens van jou en je klant vanzelf in komen, en die je daarna helemaal kunt wijzigen. De voorbeelden
 * zijn kort en in gewone taal. Ze zijn geen juridisch advies, en dat zegt het scherm er ook bij.
 *
 * In een tekst: {klant} wordt ingevuld. [ … {eind} … ] valt weg als dat woord leeg is, en [!eind: … ] staat er juist alleen als het leeg is. Een regel met
 * "# " ervoor is de titel, met "## " een kopje.
 */
import { A4, Pdf } from "../facturen/pdf.js";
import { streek } from "../taal/index.js";
import { STEMPEL, type Veld } from "./pdfdraad.js";

export const WOORDEN = ["mijn naam", "mijn adres", "mijn kvk", "klant", "klant adres", "klant kvk", "opdracht", "bedrag", "begin", "eind", "opzegtermijn", "betalen", "vandaag"] as const;
export type Woord = (typeof WOORDEN)[number];
export const SOORTEN = ["opdracht", "onderhoud", "geheim", "verwerker"] as const;
export type Soort = (typeof SOORTEN)[number];
export const TALEN = ["nl", "en"] as const;

const NL: Record<Soort, string> = {
  opdracht: `# Overeenkomst van opdracht
{mijn naam}[, {mijn adres}][, KVK-nummer {mijn kvk}], hierna de opdrachtnemer, en {klant}[, {klant adres}][, KVK-nummer {klant kvk}], hierna de opdrachtgever, spreken het volgende af.

## 1. De opdracht
{opdracht}
De opdrachtnemer doet dit werk zelfstandig en naar eigen inzicht, zoals van een goede vakman mag worden verwacht.

## 2. Begin en einde
De opdracht begint op {begin}[ en eindigt op {eind}][!eind: en eindigt als het werk klaar is].[ Allebei kunnen ze eerder schriftelijk opzeggen, ook per mail, met een termijn van {opzegtermijn}.] Werk dat dan al gedaan is, wordt betaald.

## 3. Prijs en betaling
[De prijs is {bedrag}. ]De opdrachtnemer stuurt een factuur. De opdrachtgever betaalt binnen {betalen} dagen na de factuurdatum.
Extra werk wordt pas gedaan en betaald als ze het daar allebei schriftelijk over eens zijn, ook per mail.

## 4. Het resultaat
Na volledige betaling mag de opdrachtgever het resultaat gebruiken waarvoor het bedoeld is. De auteursrechten blijven bij de opdrachtnemer, tenzij ze schriftelijk iets anders afspreken.

## 5. Vertrouwelijk
Ze houden allebei geheim wat ze van elkaar horen en waarvan duidelijk is dat het vertrouwelijk is, ook nadat de opdracht is afgelopen.

## 6. Aansprakelijkheid
De opdrachtnemer vergoedt directe schade door een fout die de opdrachtnemer te verwijten is, tot hooguit het bedrag dat voor deze opdracht is betaald. Deze grens geldt niet bij opzet of bewuste roekeloosheid.

## 7. Tot slot
Een wijziging geldt pas als ze die allebei schriftelijk bevestigen. Op deze overeenkomst is Nederlands recht van toepassing.`,
  onderhoud: `# Overeenkomst voor onderhoud
{mijn naam}[, {mijn adres}][, KVK-nummer {mijn kvk}], hierna de leverancier, en {klant}[, {klant adres}][, KVK-nummer {klant kvk}], hierna de klant, spreken het volgende af.

## 1. Wat de leverancier doet
{opdracht}

## 2. Looptijd en opzeggen
Deze overeenkomst begint op {begin}[ en loopt tot en met {eind}. Daarna stopt hij vanzelf][!eind: en loopt door tot een van beide opzegt].[ Opzeggen kan schriftelijk, ook per mail, met een termijn van {opzegtermijn}.]

## 3. Prijs en betaling
[De prijs is {bedrag}. ]De leverancier stuurt een factuur. De klant betaalt binnen {betalen} dagen na de factuurdatum.
De leverancier kan de prijs één keer per jaar aanpassen en laat dat minstens twee maanden van tevoren weten. De klant kan dan opzeggen voordat de nieuwe prijs ingaat.

## 4. Storingen
De klant meldt een storing zo snel mogelijk. De leverancier begint er zo snel als redelijk is aan. Kan iets niet wachten, dan spreken ze dat per keer af.

## 5. Aansprakelijkheid
De leverancier vergoedt directe schade door een fout die de leverancier te verwijten is, tot hooguit het bedrag dat de klant in de laatste twaalf maanden betaalde. Deze grens geldt niet bij opzet of bewuste roekeloosheid.

## 6. Tot slot
Een wijziging geldt pas als ze die allebei schriftelijk bevestigen. Op deze overeenkomst is Nederlands recht van toepassing.`,
  geheim: `# Afspraak over geheimhouding
{mijn naam}[, {mijn adres}][, KVK-nummer {mijn kvk}] en {klant}[, {klant adres}][, KVK-nummer {klant kvk}] spreken het volgende af.

## 1. Waar het over gaat
Ze delen vertrouwelijke informatie met elkaar voor het volgende doel: {opdracht}

## 2. Wat geheim is
Geheim is alles waarvan de ander zegt of duidelijk is dat het vertrouwelijk is, op papier, digitaal of mondeling. Niet geheim is wat al openbaar is, wat iemand al wist, of wat iemand op een eerlijke manier van een ander hoorde.

## 3. Wat ze beloven
Ze gebruiken de informatie alleen voor dit doel, geven haar niet door en bewaren haar zorgvuldig. Medewerkers en adviseurs mogen haar alleen zien als dat nodig is en als ook zij haar geheim houden.
Moet iemand iets delen van de wet of een rechter, dan laat die dat eerst weten als dat mag.

## 4. Hoe lang
Deze afspraak begint op {begin}[ en geldt tot en met {eind}][!eind: en geldt tot vijf jaar na het laatste contact over dit doel].

## 5. Daarna
Vraagt een van beide erom, dan geeft de ander de informatie terug of verwijdert die.

## 6. Tot slot
Op deze afspraak is Nederlands recht van toepassing.`,
  verwerker: `# Verwerkersovereenkomst
{mijn naam}[, {mijn adres}][, KVK-nummer {mijn kvk}], hierna de verwerker, en {klant}[, {klant adres}][, KVK-nummer {klant kvk}], hierna de klant, spreken het volgende af.

## 1. Waar het over gaat
De verwerker krijgt voor dit werk gegevens van mensen van de klant: {opdracht}
De klant bepaalt waarvoor die gegevens gebruikt worden. De verwerker doet er alleen iets mee als dat voor dit werk nodig is, of als de klant daar schriftelijk om vraagt. Is de verwerker het door een wet verplicht, dan zegt de verwerker dat vooraf, als dat mag.
Vindt de verwerker dat een opdracht tegen de privacywet ingaat, dan zegt de verwerker dat meteen.

## 2. Geheimhouding
Alleen mensen die de gegevens voor dit werk nodig hebben, kunnen erbij. Zij moeten ze geheimhouden, ook als het werk is afgelopen.

## 3. Beveiliging
De verwerker beveiligt de gegevens zoals dat past bij hoe gevoelig ze zijn. Op dit moment betekent dat:
%MAATREGELEN%

## 4. Bedrijven die helpen
%BEDRIJVEN%
De verwerker mag een ander bedrijf inschakelen, en meldt dat minstens 30 dagen van tevoren. De klant kan daar bezwaar tegen maken. Met elk bedrijf spreekt de verwerker dezelfde bescherming af, en de verwerker blijft er zelf verantwoordelijk voor.
Gegevens gaan alleen naar een land buiten de Europese Economische Ruimte als de klant dat vooraf goed vindt en de wet het toestaat.

## 5. Als er iets misgaat
Ontdekt de verwerker een datalek, dan hoort de klant dat zo snel mogelijk en uiterlijk binnen 24 uur. De verwerker vertelt wat er gebeurde, om welke gegevens en hoeveel mensen het gaat, en wat eraan gedaan wordt. De klant beslist of het gemeld wordt bij de Autoriteit Persoonsgegevens en aan de mensen zelf.

## 6. Hulp aan de klant
Vraagt iemand naar eigen gegevens, dan stuurt de verwerker die vraag door en helpt de klant met het antwoord. De verwerker helpt ook als de klant de risico's voor mensen moet onderzoeken of met de toezichthouder moet overleggen.

## 7. Nakijken
De verwerker laat zien dat deze afspraken worden nagekomen, en geeft de klant de informatie die daarvoor nodig is. De klant mag dat één keer per jaar nakijken of laten nakijken, en vaker als daar een goede reden voor is.

## 8. Begin en einde
Deze overeenkomst begint op {begin} en geldt zolang de verwerker gegevens van de klant heeft. Daarna geeft de verwerker de gegevens terug of verwijdert ze, wat de klant kiest. Dat gebeurt binnen 30 dagen, behalve voor gegevens die de verwerker van de wet langer moet bewaren. In back-ups kunnen ze langer blijven staan, tot die verlopen. De verwerker gebruikt ze daar niet meer.

## 9. Tot slot
Gaat iets in een andere afspraak tussen hen tegen deze overeenkomst in, dan geldt voor persoonsgegevens wat hier staat. Op deze overeenkomst is Nederlands recht van toepassing.`,
};
const EN: Record<Soort, string> = {
  opdracht: `# Agreement for services
{mijn naam}[, {mijn adres}][, Chamber of Commerce number {mijn kvk}], the contractor, and {klant}[, {klant adres}][, Chamber of Commerce number {klant kvk}], the client, agree as follows.

## 1. The work
{opdracht}
The contractor does this work independently and in their own way, as may be expected of a good professional.

## 2. Start and end
The work starts on {begin}[ and ends on {eind}][!eind: and ends when it is finished].[ Either of them can end it earlier in writing, email included, with {opzegtermijn} notice.] Work already done by then is paid for.

## 3. Price and payment
[The price is {bedrag}. ]The contractor sends an invoice. The client pays within {betalen} days of the invoice date.
Extra work is only done and paid for once both agree on it in writing, email included.

## 4. The result
After full payment the client may use the result for its intended purpose. The copyright stays with the contractor, unless they agree otherwise in writing.

## 5. Confidential
Both keep secret what they hear from each other and what is clearly confidential, also after the work has ended.

## 6. Liability
The contractor pays for direct damage caused by a fault of the contractor, up to the amount paid for this work. This limit does not apply to intent or deliberate recklessness.

## 7. Finally
A change only counts once both confirm it in writing. Dutch law applies to this agreement.`,
  onderhoud: `# Maintenance agreement
{mijn naam}[, {mijn adres}][, Chamber of Commerce number {mijn kvk}], the supplier, and {klant}[, {klant adres}][, Chamber of Commerce number {klant kvk}], the client, agree as follows.

## 1. What the supplier does
{opdracht}

## 2. Term and notice
This agreement starts on {begin}[ and runs up to and including {eind}. After that it ends by itself][!eind: and continues until one of them ends it].[ Notice is given in writing, email included, {opzegtermijn} in advance.]

## 3. Price and payment
[The price is {bedrag}. ]The supplier sends an invoice. The client pays within {betalen} days of the invoice date.
The supplier can change the price once a year and says so at least two months in advance. The client can then end the agreement before the new price starts.

## 4. Faults
The client reports a fault as soon as possible. The supplier starts on it as soon as is reasonable. If something cannot wait, they agree on that each time.

## 5. Liability
The supplier pays for direct damage caused by a fault of the supplier, up to the amount the client paid in the last twelve months. This limit does not apply to intent or deliberate recklessness.

## 6. Finally
A change only counts once both confirm it in writing. Dutch law applies to this agreement.`,
  geheim: `# Confidentiality agreement
{mijn naam}[, {mijn adres}][, Chamber of Commerce number {mijn kvk}] and {klant}[, {klant adres}][, Chamber of Commerce number {klant kvk}] agree as follows.

## 1. What it is about
They share confidential information with each other for this purpose: {opdracht}

## 2. What is confidential
Everything the other says is confidential, or that clearly is, on paper, digital or spoken. Not confidential is what is already public, what someone already knew, or what someone heard from others in a fair way.

## 3. What they promise
They use the information only for this purpose, do not pass it on and keep it with care. Staff and advisers may only see it if that is necessary and if they keep it secret too.
If the law or a court requires someone to share something, they say so first if that is allowed.

## 4. How long
This agreement starts on {begin}[ and applies up to and including {eind}][!eind: and applies until five years after the last contact about this purpose].

## 5. Afterwards
If one of them asks, the other returns the information or deletes it.

## 6. Finally
Dutch law applies to this agreement.`,
  verwerker: `# Data processing agreement
{mijn naam}[, {mijn adres}][, Chamber of Commerce number {mijn kvk}], the processor, and {klant}[, {klant adres}][, Chamber of Commerce number {klant kvk}], the client, agree as follows.

## 1. What it is about
For this work the processor receives data about people from the client: {opdracht}
The client decides what the data is used for. The processor only does something with it if this work requires it, or if the client asks for it in writing. If a law requires the processor to do so, the processor says so first, if that is allowed.
If the processor thinks an instruction goes against privacy law, the processor says so right away.

## 2. Confidentiality
Only people who need the data for this work have access to it. They must keep it secret, also after the work has ended.

## 3. Security
The processor protects the data in a way that fits how sensitive it is. At this moment that means:
%MAATREGELEN%

## 4. Companies that help
%BEDRIJVEN%
The processor may bring in another company, and says so at least 30 days in advance. The client can object to that. The processor agrees the same protection with each company, and stays responsible for it.
Data only goes to a country outside the European Economic Area if the client agrees to it beforehand and the law allows it.

## 5. If something goes wrong
If the processor discovers a data breach, the client hears about it as soon as possible and within 24 hours at the latest. The processor tells what happened, which data and how many people it concerns, and what is being done about it. The client decides whether it is reported to the supervisory authority and to the people themselves.

## 6. Help for the client
If someone asks about their own data, the processor passes the request on and helps the client with the answer. The processor also helps if the client has to assess the risks for people or consult the supervisory authority.

## 7. Checking
The processor shows that these agreements are kept, and gives the client the information needed for that. The client may check this or have it checked once a year, and more often if there is a good reason.

## 8. Start and end
This agreement starts on {begin} and applies as long as the processor holds data from the client. After that the processor returns the data or deletes it, whichever the client chooses. This happens within 30 days, except for data the processor must keep longer by law. In backups the data may remain longer, until those expire. The processor no longer uses it there.

## 9. Finally
If another agreement between them conflicts with this one, what is written here applies to personal data. Dutch law applies to this agreement.`,
};
/** Wat er in een verwerkersovereenkomst staat over jouw kant: hoe het beveiligd is en welke bedrijven helpen (src/compliance/verwerker.ts). Weten we dat niet, dan staat er een zin die ook klopt. */
const ZO = {
  account: ["Iedereen logt in met een eigen account.", "Everyone logs in with their own account."], stap: ["Iedereen logt in met een eigen account en een tweede inlogstap.", "Everyone logs in with their own account and a second login step."],
  verkeer: ["Verbindingen en back-ups zijn versleuteld.", "Connections and backups are encrypted."], schijf: ["De schijven van de servers zijn versleuteld.", "The disks of the servers are encrypted."],
  backup: ["Er zijn back-ups, en er wordt regelmatig getest of alles terug te halen is.", "There are backups, and it is regularly tested whether everything can be restored."], uitval: ["Valt een server uit, dan neemt een andere het over.", "If a server fails, another one takes over."],
  lekken: ["Bij mail en links let het systeem op herkenbare gevoelige gegevens, zoals een burgerservicenummer.", "With mail and links, the system watches for recognisable sensitive data, such as a citizen service number."],
  logboek: ["In een logboek is terug te zien wie wat wijzigde.", "A log shows who changed what."], updates: ["Beveiligingsupdates komen er vanzelf op.", "Security updates are installed by themselves."], europa: ["De gegevens staan in Europa.", "The data is stored in Europe."],
} satisfies Record<string, [string, string]>;
export type Maatregel = keyof typeof ZO;
export interface Bijlage { maatregelen: Maatregel[]; bedrijven: string[] }
export function voorbeeld(soort: Soort, taal: string, b: Bijlage = { maatregelen: ["account", "logboek"], bedrijven: [] }): string {
  const en = taal === "en", lijst = (l: string[]) => l.map((x) => `- ${x.replace(/[{}[\]]/g, "")}`).join("\n");
  return (en ? EN : NL)[soort].replace("%MAATREGELEN%", () => lijst(b.maatregelen.map((m) => ZO[m][en ? 1 : 0])))
    .replace("%BEDRIJVEN%", () => (b.bedrijven.length ? `${en ? "These companies help the processor, and the client agrees to that:" : "Deze bedrijven helpen de verwerker, en de klant vindt dat goed:"}\n${lijst(b.bedrijven)}` : en ? "If other companies help the processor, the client gets a list of them before the work starts." : "Helpen andere bedrijven de verwerker, dan krijgt de klant daar een lijst van voordat het werk begint."));
}

export interface Velden { opdracht: string; bedrag: string; begin: string | null; eind: string | null; /** zoals in Papieren: "30d" of "1m" */ opzeg: string; betalen: number }
export interface Partij { naam: string; adres: string; kvk: string }
export interface Contract { soort: string; tekst: string; velden: Velden; ik: Partij; klant: Partij }

const datum = (d: string | null, taal: string) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");
export function termijnTekst(t: string, taal: string): string {
  const m = /^([1-9]\d{0,2})([dwm])$/.exec(t); if (!m) return ""; const n = Number(m[1]), een = n === 1;
  return `${n} ${(taal === "en" ? { d: een ? "day" : "days", w: een ? "week" : "weeks", m: een ? "month" : "months" } : { d: een ? "dag" : "dagen", w: een ? "week" : "weken", m: een ? "maand" : "maanden" })[m[2] as "d" | "w" | "m"]}`;
}
export function woorden(c: Pick<Contract, "velden" | "ik" | "klant">, taal: string, vandaag: string): Record<Woord, string> {
  const { velden: v, ik, klant } = c;
  return { "mijn naam": ik.naam, "mijn adres": ik.adres, "mijn kvk": ik.kvk, klant: klant.naam, "klant adres": klant.adres, "klant kvk": klant.kvk, opdracht: v.opdracht.trim(), bedrag: v.bedrag.trim(), begin: datum(v.begin, taal), eind: datum(v.eind, taal), opzegtermijn: termijnTekst(v.opzeg, taal), betalen: String(v.betalen), vandaag: datum(vandaag, taal) };
}
/** Vult de tekst in. `mist`: woorden die gebruikt worden maar leeg zijn, buiten de blokken die dan vanzelf wegvallen. */
export function vul(tekst: string, w: Record<Woord, string>): { tekst: string; mist: Woord[] } {
  const is = (s: string): s is Woord => (WOORDEN as readonly string[]).includes(s), mist = new Set<Woord>();
  const uit = tekst.replace(/\[!([a-z ]+):([^[\]]*)\]|\[([^[\]]*)\]/g, (heel, niet: string | undefined, dan: string | undefined, blok: string | undefined) => {
    if (niet !== undefined) return is(niet.trim()) ? (w[niet.trim() as Woord] ? "" : dan!) : heel;
    const er = [...blok!.matchAll(/\{([a-z ]+)\}/g)].map((m) => m[1]).filter(is); return er.length ? (er.every((x) => w[x]) ? blok! : "") : heel;
  }).replace(/\{([a-z ]+)\}/g, (heel, naam: string) => { if (!is(naam)) return heel; if (!w[naam]) mist.add(naam); return w[naam] || "…"; });
  return { tekst: uit, mist: [...mist] };
}

const RAND = 62, BREED = A4.b - 2 * RAND, ONDER = 66, GRIJS = "#5b6470";
/** Zo hoog is een handtekening op de bladzijde, met de naam erboven. */
const VAK = 10 + STEMPEL.h;
interface Uit { pdf: Buffer; velden: Veld[] }
interface In { titel: string; maker: string; taal: string; tekst: string; namen: string[] }
/** De pdf zelf. `velden`: de plek van elke handtekening, in de volgorde van `namen`. */
export function contractPdf(o: In): Uit {
  // Handtekeningen staan liever niet alleen op een bladzijde: past het niet, dan gaat het laatste stuk tekst mee.
  const eerst = zetNeer(o, false), samen = eerst.los ? zetNeer(o, true) : eerst; return samen.los ? eerst : samen;
}
function zetNeer(o: In, samen: boolean): Uit & { los: boolean } {
  const p = new Pdf({ titel: o.titel, maker: o.maker, taal: o.taal }), regels = o.tekst.split(/\r?\n/), laatste = samen ? regels.map((r) => r.startsWith("## ")).lastIndexOf(true) : -1; let y = 0;
  const nieuw = () => { p.blad(); y = 78; }, past = (h: number) => { if (y + h > A4.h - ONDER) nieuw(); };
  nieuw();
  for (const [nr, ruw] of regels.entries()) {
    const r = ruw.trimEnd(); if (nr === laatste && y > 78) nieuw();
    if (!r.trim()) { y += 7; continue; }
    if (r.startsWith("# ")) { for (const x of p.regels(r.slice(2).trim(), BREED, 20, "vet")) { past(28); p.tekst(x, RAND, y, { maat: 20, dikte: "vet" }); y += 26; } y += 6; continue; }
    // Een kopje blijft bij de eerste regels die erbij horen.
    if (r.startsWith("## ")) { past(48); y += 6; for (const x of p.regels(r.slice(3).trim(), BREED, 11.5, "vet")) { p.tekst(x, RAND, y, { maat: 11.5, dikte: "vet" }); y += 16.5; } continue; }
    for (const x of p.regels(r, BREED, 10)) { past(15); p.tekst(x, RAND, y, { maat: 10 }); y += 15; }
  }
  const velden: Veld[] = [], naast = (BREED - 2 * STEMPEL.b) >= 20, rijHoog = VAK + 24, tekstTot = p.aantal; y += 18; past(20 + VAK); const los = p.aantal > tekstTot;
  p.tekst(o.taal === "en" ? "Signatures" : "Ondertekening", RAND, y, { maat: 11.5, dikte: "vet" }); y += 20;
  o.namen.forEach((naam, i) => {
    const kolom = naast ? i % 2 : 0; if (i && !kolom) { y += rijHoog; past(VAK); }
    const x = kolom ? A4.b - RAND - STEMPEL.b : RAND, [kort] = p.regels(naam, STEMPEL.b, 9); p.tekst(kort, x, y, { maat: 9, kleur: GRIJS });
    velden.push({ blad: p.aantal - 1, x: x / A4.b, y: (y + 10) / A4.h, b: STEMPEL.b / A4.b, h: STEMPEL.h / A4.h });
  });
  const n = p.aantal; if (n > 1) for (let i = 1; i <= n; i++) p.tekst(o.taal === "en" ? `${i} of ${n}` : `${i} van ${n}`, A4.b - RAND, A4.h - 34, { maat: 8, kleur: GRIJS, rechts: true, blad: i });
  return { pdf: p.klaar(), velden, los };
}
