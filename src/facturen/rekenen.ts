/** Wat er op een factuur staat en hoe het optelt. Bedragen in centen, aantallen in tienduizendsten: 1 uur en 20 minuten is 13333. */

/** Tarieven volgens de Belastingdienst; `cat` is de letter die een e-factuur ervoor gebruikt (EN 16931). */
export const BTW = {
  hoog: { pct: 21, cat: "S" }, laag: { pct: 9, cat: "S" }, nul: { pct: 0, cat: "Z" }, verlegd: { pct: 0, cat: "AE" },
  eu: { pct: 0, cat: "K" }, export: { pct: 0, cat: "G" }, vrij: { pct: 0, cat: "E" },
} as const;
export type Btw = keyof typeof BTW;
export const BTW_SOORTEN = Object.keys(BTW) as Btw[];
/** De code is die van de Verenigde Naties (UN/ECE 20), voor de e-factuur. */
export const EENHEDEN = { uur: "HUR", km: "KMT", dag: "DAY", maand: "MON", stuk: "C62" } as const;
export type Eenheid = keyof typeof EENHEDEN;
export const HEEL = 10_000;

export interface Regel { tekst: string; aantal: number; eenheid: Eenheid; prijs: number; btw: Btw; /** Een afgesproken prijs met btw, zoals bij een consument. `prijs` is dan dezelfde prijs zonder btw, op hele centen afgerond. */ met?: number; /** uur:<id> of rit:<id> waar deze regel uit komt */ bron?: string[] }
export interface Bedrijf {
  naam: string; straat: string; postcode: string; plaats: string; land: string; kvk: string; btw: string; iban: string; tenaamstelling: string; mail: string; telefoon: string; site: string;
  /** Kleineondernemersregeling: geen btw op de factuur. */ kor: boolean;
  dagen: number; standaardBtw: Btw; samen: "tekst" | "regel" | "totaal"; kleur: string; logo: string | null; voet: string;
  /** Alles voor het volgnummer, met {jaar} erin; `begin` geldt alleen voor de reeks waarin je hem koos. */ reeks: string; cijfers: number; begin: number; beginReeks: string;
}
export interface Aan { naam: string; tav: string; straat: string; postcode: string; plaats: string; land: string; mail: string; kvk: string; btw: string; nummer: string }
export interface KlantKeuzes { tav: string; straat: string; postcode: string; plaats: string; land: string; mail: string; dagen: number | null; btwSoort: Btw | null; taal: "nl" | "en"; ritten: boolean; kenmerk: string }
/** Alles wat een pdf of e-factuur nodig heeft. */
export interface Stuk {
  soort: "factuur" | "credit" | "offerte" | "bestelling"; nummer: string | null; datum: string; vervalt: string; van: string | null; tot: string | null; kenmerk: string; tekst: string; taal: "nl" | "en";
  regels: Regel[]; bedrijf: Bedrijf; aan: Aan; creditVan: { nummer: string; datum: string } | null; definitief: number | null;
}

/** Halve centen altijd van nul af, zodat een correctie precies het spiegelbeeld is. */
const rond = (n: number) => Math.sign(n) * Math.round(Math.abs(n) + 1e-9);
export const regelBedrag = (r: Pick<Regel, "aantal" | "prijs">) => rond((r.aantal * r.prijs) / HEEL);
/** Uit een bedrag met btw. */
export const zonderBtw = (incl: number, soort: Btw) => rond((incl * 100) / (100 + BTW[soort].pct));
/** Laat `prijs` bij een afgesproken prijs met btw altijd meelopen met het tarief. */
export const metPrijs = (r: Regel): Regel => (r.met === undefined ? r : { ...r, prijs: zonderBtw(r.met, r.btw) });
/** De prijs zonder btw van één stuk, in centen. Bij een prijs met btw komt dat meestal niet op een hele cent uit. */
export const stukprijs = (r: Pick<Regel, "prijs" | "met" | "btw">, kor = false) => (r.met === undefined ? r.prijs : kor ? r.met : (r.met * 100) / (100 + BTW[r.btw].pct));
/** Per regel het bedrag zonder btw. Bij prijzen met btw verdelen we de afronding zo dat je klant precies het afgesproken bedrag betaalt. */
export function regelBedragen(regels: Regel[], kor = false): number[] {
  const tot = new Map<Btw, number>();
  return regels.map((r) => {
    if (r.met === undefined) return regelBedrag(r);
    const incl = regelBedrag({ aantal: r.aantal, prijs: r.met }); if (kor) return incl;
    const eerder = tot.get(r.btw) ?? 0; tot.set(r.btw, eerder + incl); return zonderBtw(eerder + incl, r.btw) - zonderBtw(eerder, r.btw);
  });
}
export interface Totaal { excl: number; btw: number; incl: number; per: { soort: Btw; pct: number; grondslag: number; btw: number }[] }
/** Btw per tarief over het totaal van dat tarief, zoals een e-factuur het voorschrijft. */
export function telOp(regels: Regel[], kor = false): Totaal {
  const bedragen = regelBedragen(regels, kor);
  const per = BTW_SOORTEN.map((soort) => {
    const mee = regels.map((r, i) => ({ r, excl: bedragen[i] })).filter(({ r }) => (kor ? "vrij" : r.btw) === soort), los = mee.filter(({ r }) => r.met === undefined).reduce((n, x) => n + x.excl, 0);
    // Wat met btw is afgesproken: de btw is wat er overblijft, zodat het totaal niet verandert.
    const samen = mee.filter(({ r }) => r.met !== undefined), rest = samen.reduce((n, { r, excl }) => n + regelBedrag({ aantal: r.aantal, prijs: r.met! }) - excl, 0);
    return { soort, aantal: mee.length, pct: BTW[soort].pct, grondslag: mee.reduce((n, x) => n + x.excl, 0), btw: rond((los * BTW[soort].pct) / 100) + rest };
  }).filter((p) => p.aantal).map(({ aantal: _, ...p }) => p);
  const excl = per.reduce((n, p) => n + p.grondslag, 0), btw = per.reduce((n, p) => n + p.btw, 0);
  return { excl, btw, incl: excl + btw, per };
}

export const dagErbij = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const ibanSchoon = (s: string) => s.replace(/[\s.-]/g, "").toUpperCase();
/** De controle die elke bank doet (ISO 13616): een verkeerd getypt cijfer valt altijd op. */
export function ibanGoed(s: string) {
  const i = ibanSchoon(s); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i) || i.startsWith("NL") && i.length !== 18) return false;
  let rest = 0; for (const c of i.slice(4) + i.slice(0, 4)) rest = Number(`${rest}${parseInt(c, 36)}`) % 97;
  return rest === 1;
}
export const ibanTekst = (s: string) => s.replace(/(.{4})(?=.)/g, "$1 ");
export const btwSchoon = (s: string) => s.replace(/[\s.-]/g, "").toUpperCase();
/** Van een Nederlands nummer controleren we de vorm, van een buitenlands alleen dat er een land voor staat. */
export const btwGoed = (s: string) => { const b = btwSchoon(s); return b.startsWith("NL") ? /^NL[A-Z0-9+*]{10}\d{2}$/.test(b) && b[11] === "B" : /^[A-Z]{2}[A-Z0-9+*]{2,13}$/.test(b); };

export const reeksVan = (b: Pick<Bedrijf, "reeks">, jaar: string) => b.reeks.replace("{jaar}", jaar);
export const nummerVan = (reeks: string, volg: number, cijfers: number) => `${reeks}${String(volg).padStart(cijfers, "0")}`;
/** "2027-0043" zoals iemand het invult: alles tot de laatste cijfers is de reeks, en een jaartal daarin loopt vanzelf mee. */
export function leesNummer(s: string, jaar: string) {
  const m = /^(.*?)(\d{1,9})$/.exec(s.trim()); if (!m || !/^[\w./ -]{0,20}$/.test(m[1]) || !Number(m[2])) return null;
  let [, voor, cijfers] = m;
  // 20270043 zonder streepje: het jaar vooraan hoort niet bij het volgnummer.
  if (!voor && cijfers.length > 5 && cijfers.startsWith(jaar)) { voor = jaar; cijfers = cijfers.slice(4); }
  if (!Number(cijfers)) return null;
  return { reeks: voor.replace(jaar, "{jaar}"), cijfers: cijfers.length, begin: Number(cijfers), beginReeks: voor };
}

/** Wat een bankapp uit de QR-code leest: de Europese afspraak voor overschrijven (EPC069-12). */
export const betaalCode = (s: Stuk, incl: number) => s.soort === "factuur" && s.nummer && s.bedrijf.iban && incl > 0 && incl < 1e11
  ? ["BCD", "002", "1", "SCT", "", (s.bedrijf.tenaamstelling || s.bedrijf.naam).slice(0, 70), s.bedrijf.iban, `EUR${(incl / 100).toFixed(2)}`, "", "", s.nummer.slice(0, 140)].join("\n") : null;
