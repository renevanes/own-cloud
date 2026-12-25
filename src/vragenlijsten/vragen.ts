/**
 * De vragen van een vragenlijst, wat een geldig antwoord is, en de uitslag. Zonder database, zodat het scherm in de app en de pagina
 * achter een link precies dezelfde regels hebben.
 */
export const SOORTEN = ["keuze", "meer", "cijfer", "tekst", "lang", "getal", "datum"] as const;
export type Soort = (typeof SOORTEN)[number];
export interface Vraag { soort: Soort; tekst: string; verplicht: boolean; opties?: string[]; /** Een cijfer van 1 tot en met dit. */ tot?: number }
/** Per vraag: het nummer van de keuze, een lijst nummers, een getal, tekst, een datum ("2027-01-31"), of niets. */
export type Antwoord = number | number[] | string | null;
export interface Ingevuld { naam: string; antwoorden: Antwoord[] }

export const MAX_VRAGEN = 50, MAX_OPTIES = 30, MAX_KORT = 300, MAX_LANG = 4000;
/** Bij een anonieme lijst is er pas een uitslag vanaf zoveel antwoorden, zodat niemand te herkennen is. */
export const ANONIEM_VANAF = 3;
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });

export function leesVragen(ruw: Vraag[]): Vraag[] {
  return ruw.map((v, i) => {
    const nr = i + 1, tekst = v.tekst.trim();
    if (!tekst) throw fout(400, `Vraag ${nr} heeft nog geen tekst`);
    const uit: Vraag = { soort: v.soort, tekst, verplicht: !!v.verplicht };
    if (v.soort === "keuze" || v.soort === "meer") {
      const opties = (v.opties ?? []).map((o) => o.trim()).filter(Boolean);
      if (opties.length < 2) throw fout(400, `Geef bij vraag ${nr} minstens twee keuzes`);
      if (new Set(opties).size !== opties.length) throw fout(400, `Bij vraag ${nr} staat dezelfde keuze er twee keer`);
      uit.opties = opties;
    }
    if (v.soort === "cijfer") uit.tot = v.tot === 10 ? 10 : 5;
    return uit;
  });
}

const leeg = (a: Antwoord) => a === null || a === "" || (Array.isArray(a) && !a.length);
const heel = (n: unknown, van: number, tot: number): n is number => Number.isInteger(n) && (n as number) >= van && (n as number) <= tot;
const isDatum = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const schoon = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f]/g, " ").trim();

/** Controleert wat iemand invulde. Een antwoord dat niet bij de vraag past, geeft een fout met het nummer van de vraag. */
export function leesAntwoorden(vragen: Vraag[], ruw: unknown[]): Antwoord[] {
  const uit = vragen.map((v, i): Antwoord => {
    const a = ruw[i], mis = () => fout(400, `Het antwoord op vraag ${i + 1} klopt niet`);
    if (a === null || a === undefined || a === "") return null;
    switch (v.soort) {
      case "keuze": if (!heel(a, 0, v.opties!.length - 1)) throw mis(); return a;
      case "meer": if (!Array.isArray(a) || a.some((x) => !heel(x, 0, v.opties!.length - 1))) throw mis(); return [...new Set(a as number[])].sort((x, y) => x - y);
      case "cijfer": if (!heel(a, 1, v.tot!)) throw mis(); return a;
      case "getal": if (typeof a !== "number" || !Number.isFinite(a) || Math.abs(a) > 1e12) throw mis(); return a;
      case "datum": if (typeof a !== "string" || !isDatum(a)) throw mis(); return a;
      default: {
        if (typeof a !== "string") throw mis();
        const s = schoon(a);
        if (s.length > (v.soort === "tekst" ? MAX_KORT : MAX_LANG)) throw fout(400, `Het antwoord op vraag ${i + 1} is te lang`);
        return s;
      }
    }
  });
  const mist = vragen.findIndex((v, i) => v.verplicht && leeg(uit[i]));
  if (mist >= 0) throw fout(400, `Vraag ${mist + 1} is nog niet ingevuld`);
  if (uit.every(leeg)) throw fout(400, "Vul minstens één vraag in");
  return uit;
}

/** Eén antwoord als leesbare tekst, voor een spreadsheet en de lijst per persoon. */
export function alsTekst(v: Vraag, a: Antwoord): string | number {
  if (leeg(a)) return "";
  if (v.soort === "keuze") return v.opties![a as number] ?? "";
  if (v.soort === "meer") return (a as number[]).map((x) => v.opties![x]).join(", ");
  return a as string | number;
}

export interface Uitslag { soort: Soort; tekst: string; aantal: number; opties?: { naam: string; aantal: number }[]; gemiddelde?: number; som?: number; teksten?: { naam: string; tekst: string }[] }
/** `open` = ook wat mensen zelf schreven, met hun naam erbij: alleen voor de maker. */
export function uitslag(vragen: Vraag[], rijen: Ingevuld[], open: boolean, hooguit = 200): Uitslag[] {
  return vragen.map((v, i) => {
    const er = rijen.filter((r) => !leeg(r.antwoorden[i])), u: Uitslag = { soort: v.soort, tekst: v.tekst, aantal: er.length }, van = er.map((r) => r.antwoorden[i]);
    const tel = (n: number) => van.filter((a) => (Array.isArray(a) ? a.includes(n) : a === n)).length;
    if (v.opties) u.opties = v.opties.map((naam, n) => ({ naam, aantal: tel(n) }));
    if (v.soort === "cijfer") u.opties = Array.from({ length: v.tot! }, (_, n) => ({ naam: String(n + 1), aantal: tel(n + 1) }));
    if ((v.soort === "cijfer" || v.soort === "getal") && er.length) {
      const som = (van as number[]).reduce((a, b) => a + b, 0);
      u.gemiddelde = Math.round((som / er.length) * 100) / 100;
      if (v.soort === "getal") u.som = Math.round(som * 100) / 100;
    }
    if (open && !u.opties) u.teksten = er.slice(0, hooguit).map((r) => ({ naam: r.naam, tekst: String(r.antwoorden[i]) }));
    return u;
  });
}
