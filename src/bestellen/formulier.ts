/**
 * Wat er op een bestelformulier staat, wat een geldige bestelling is, en wat die kost. Zonder database, zodat het scherm in de app, de
 * openbare pagina en de tests dezelfde regels hebben.
 *
 * Een prijs is met btw als iedereen mag bestellen, en zonder btw als het formulier alleen voor bedrijven is: zo zien klanten de prijs die
 * bij hen hoort. Het totaal rekent de server altijd zelf uit; van de bezoeker nemen we alleen aantallen over.
 */
import { HEEL, telOp, zonderBtw, type Btw, type Eenheid, type Regel, type Totaal } from "../facturen/rekenen.js";
import { alsTekst, leesAntwoorden, type Antwoord, type Vraag } from "../vragenlijsten/vragen.js";

export const FORMULIER_BTW = ["hoog", "laag", "nul", "vrij"] as const satisfies readonly Btw[];
export const VELD = ["niet", "mag", "moet"] as const;
export type Veld = (typeof VELD)[number];
export interface Ding { id: string; naam: string; uitleg: string; /** null: prijs op aanvraag. */ prijs: number | null; btw: (typeof FORMULIER_BTW)[number]; eenheid: Eenheid; max: number; /** Even niet te bestellen. */ op: boolean }
export interface Levering { naam: string; prijs: number; /** Dan vragen we naar een adres. */ adres: boolean }
export interface Inhoud {
  soort: "bestelling" | "aanvraag"; wie: "iedereen" | "bedrijven"; uitleg: string; dingen: Ding[]; vragen: Vraag[]; velden: { telefoon: Veld; adres: Veld; bedrijf: Veld };
  leveren: Levering[]; voorwaarden: string; /** Mag een consument herroepen? */ bedenktijd: boolean; perDag: number; daarna: string;
}
export const MAX_DINGEN = 60, MAX_VRAGEN = 10, MAX_LEVEREN = 5, BEDENKTIJD = 14;
export const nieuwFormulier = (soort: Inhoud["soort"]): Inhoud => ({
  soort, wie: "iedereen", uitleg: "", dingen: [], vragen: [], velden: { telefoon: "mag", adres: soort === "bestelling" ? "moet" : "niet", bedrijf: "mag" }, leveren: [], voorwaarden: "", bedenktijd: true, perDag: 50, daarna: "",
});
const fout = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 400 });

/** Voor je een formulier opslaat. */
export function leesInhoud(i: Inhoud): Inhoud {
  const namen = new Set<string>(), dingen = i.dingen.map((d) => {
    const naam = d.naam.trim(); if (!naam) throw fout("Geef elk product of elke dienst een naam"); if (namen.has(d.id)) throw fout("Een product staat er twee keer in"); namen.add(d.id);
    return { ...d, naam, uitleg: d.uitleg.trim() };
  });
  const leveren = i.leveren.map((l) => { const naam = l.naam.trim(); if (!naam) throw fout("Geef elke manier van leveren een naam"); return { ...l, naam }; });
  return { ...i, uitleg: i.uitleg.trim(), voorwaarden: i.voorwaarden.trim(), daarna: i.daarna.trim(), dingen, leveren };
}

// ───────── Wat iemand invult ─────────

export type Velden = Record<string, string | undefined>;
export interface Bestelling {
  aantallen: [string, number][]; lever: number | null; naam: string; mail: string; telefoon: string; bedrijf: string; straat: string; postcode: string; plaats: string; kenmerk: string; opmerking: string; antwoorden: Antwoord[];
}
/** Een regel van de bestelling. `open`: de prijs spreek je nog af. */
export type BestelRegel = Regel & { open?: true };

const schoon = (s: unknown, max: number) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\0-\x09\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, " ").trim().slice(0, max);
const regel = (s: unknown, max: number) => schoon(s, max).replace(/\s+/g, " ");
const LINK = /https?:|www\.|:\/\/|\[url|<a\s/i;
export const linksIn = (s: string) => (s.match(/https?:\/\/|www\./gi) ?? []).length;
const naamGoed = (s: string, wat: string) => { if (LINK.test(s)) throw fout(`Zet geen link in ${wat}`); return s; };
/** Alles wat een bezoeker instuurt, opgeschoond en nagekeken. Een fout zegt wat er nog mist. `ruw`: de antwoorden op de extra vragen. */
export function leesBestelling(i: Inhoud, b: Velden, ruw: unknown[]): Bestelling {
  const aantallen = i.dingen.flatMap((d): [string, number][] => {
    const s = (b[`n_${d.id}`] ?? "").trim(); if (!s || s === "0") return [];
    const n = Number(s); if (!Number.isInteger(n) || n < 0) throw fout(`Vul bij ${d.naam} een heel getal in`);
    if (d.op) throw fout(`${d.naam} is er even niet. Haal het uit je lijst.`);
    if (n > d.max) throw fout(d.max === 1 ? `Van ${d.naam} kun je er één kiezen` : `Van ${d.naam} kun je er hooguit ${d.max} kiezen`);
    return [[d.id, n]];
  });
  const uit: Bestelling = { aantallen, lever: null, naam: naamGoed(regel(b.naam, 100), "je naam"), mail: regel(b.mail, 200).toLowerCase(), telefoon: regel(b.telefoon, 40), bedrijf: naamGoed(regel(b.bedrijf, 120), "de naam van je bedrijf"), straat: naamGoed(regel(b.straat, 150), "je adres"), postcode: regel(b.postcode, 12).toUpperCase(), plaats: naamGoed(regel(b.plaats, 80), "je adres"), kenmerk: regel(b.kenmerk, 100), opmerking: schoon(b.opmerking, 2000), antwoorden: [] };
  if (i.dingen.length && !aantallen.length && !(i.soort === "aanvraag" && uit.opmerking)) throw fout(i.soort === "aanvraag" ? "Kies iets uit de lijst, of schrijf bij Opmerking wat je zoekt" : "Kies eerst wat je wilt bestellen");
  if (i.leveren.length) { const n = i.leveren.length === 1 ? 0 : Number(b.lever || NaN); if (!Number.isInteger(n) || !i.leveren[n]) throw fout("Kies hoe je het wilt krijgen"); uit.lever = n; }
  if (!uit.naam) throw fout("Vul je naam in");
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;.]+$/.test(uit.mail)) throw fout("Vul een geldig mailadres in");
  if (i.velden.telefoon === "moet" && !uit.telefoon) throw fout("Vul je telefoonnummer in");
  if (uit.telefoon && !/^[+()\d\s./-]{6,40}$/.test(uit.telefoon)) throw fout("Dit telefoonnummer klopt niet");
  if (!uit.bedrijf && (i.wie === "bedrijven" || i.velden.bedrijf === "moet")) throw fout("Vul de naam van je bedrijf in");
  const adres = [uit.straat, uit.postcode, uit.plaats].filter(Boolean).length, nodig = i.velden.adres === "moet" || (uit.lever !== null && i.leveren[uit.lever].adres);
  if (nodig ? adres < 3 : adres > 0 && adres < 3) throw fout("Vul je hele adres in: straat, postcode en plaats");
  const leeg = ruw.every((a) => a === null || a === undefined || a === "" || (Array.isArray(a) && !a.length));
  uit.antwoorden = leeg && !i.vragen.some((v) => v.verplicht) ? i.vragen.map(() => null) : leesAntwoorden(i.vragen, ruw);
  return uit;
}
/** Lijkt dit op reclame? Dan komt het bij "Mogelijk spam", zonder melding. `ms`: hoe lang iemand over het formulier deed. */
export const verdacht = (b: Bestelling, ms: number) => ms < 4000 || linksIn([b.opmerking, ...b.antwoorden.filter((a): a is string => typeof a === "string")].join(" ")) > 2;

/** De regels en het totaal. Bezorgkosten hebben het tarief van wat je bestelt, en bij verschillende tarieven het hoogste. */
export function reken(i: Inhoud, b: Pick<Bestelling, "aantallen" | "lever">, kor: boolean): { regels: BestelRegel[]; totaal: Totaal; open: boolean } {
  const met = i.wie === "iedereen", prijs = (c: number, btw: Btw) => (met ? { prijs: zonderBtw(c, btw), met: c } : { prijs: c });
  const regels = b.aantallen.map(([id, n]): BestelRegel => { const d = i.dingen.find((x) => x.id === id)!; return { tekst: d.naam, aantal: n * HEEL, eenheid: d.eenheid, ...prijs(d.prijs ?? 0, d.btw), btw: d.btw, ...(d.prijs === null ? { open: true as const } : {}) }; });
  const l = b.lever === null ? undefined : i.leveren[b.lever], tarief = FORMULIER_BTW.find((x) => regels.some((r) => r.btw === x)) ?? "hoog";
  if (l?.prijs) regels.push({ tekst: l.naam, aantal: HEEL, eenheid: "stuk", ...prijs(l.prijs, tarief), btw: tarief });
  return { regels, totaal: telOp(regels, kor), open: regels.some((r) => r.open) };
}
/** Een antwoord op een eigen vraag, om te lezen. Een datum voluit, zoals je hem in die taal schrijft. */
export function antwoordTekst(q: Vraag, a: Antwoord | undefined, taal: string): string {
  const t = String(alsTekst(q, a ?? null)); return q.soort === "datum" && t ? new Date(`${t}T12:00:00Z`).toLocaleDateString(taal, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : t;
}
/** Voor een offerte of factuur. */
export const kaal = (regels: BestelRegel[]): Regel[] => regels.map(({ open: _, ...r }) => r);
