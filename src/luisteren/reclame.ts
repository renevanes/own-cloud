/**
 * Welke stukken van een aflevering je overslaat: hoofdstukken met reclame (Podcasting 2.0) en een vast stuk aan het begin en eind.
 * Dezelfde regels en testgevallen als PodcastOverslaan in René Tools. Alle tijden in seconden.
 */
const WOORD = "reclames?|reclameblok\\w*|reclamespot\\w*|reclameboodschap\\w*|reclamepauze|advertenties?|advertorial|advertisements?|sponsors?|sponsoren|sponsored|gesponsord\\w*|ad ?break|ad ?read|ad ?spot";
const ZIN = /\b(brought to you by|commerciele (boodschap|onderbreking)|mid ?roll|pre ?roll|post ?roll)\b/;
const STERK = new RegExp(`\\b(${WOORD})\\b`), KORT = /^(ad|ads|advert|adverts|advertising|commercial|commercials|promo|promos|commercial break)( \d+)?$/;
const VOORAAN = new RegExp(`^[^\\p{L}\\p{N}]*((${WOORD})\\s*(:|\\s[-–—]\\s|[–—])|(ads?|promos?)\\s*:)`, "u"), EIND = /\b(onze|our|deze|this|todays|today s)( \w+){0,2} (sponsor|sponsors|sponsoren)$/;

const zonderAccent = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
export function isReclame(titel: string): boolean {
  const t = zonderAccent(titel).replace(/[^a-z0-9]+/g, " ").trim();
  return !!t && (ZIN.test(t) || KORT.test(t) || STERK.test(t) && t.split(" ").length <= 3 || EIND.test(t) || VOORAAN.test(zonderAccent(titel)));
}

export interface Hoofdstuk { van: number; tot: number | null; titel: string }
export function leesHoofdstukken(json: string): Hoofdstuk[] {
  let ruw: unknown; try { ruw = (JSON.parse(json) as { chapters?: unknown }).chapters; } catch { return []; }
  if (!Array.isArray(ruw)) return [];
  const goed = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e6;
  const h = ruw.slice(0, 500).filter((x) => x && typeof x === "object" && x.toc !== false && goed(x.startTime))
    .map((x): Hoofdstuk => ({ van: x.startTime, tot: goed(x.endTime) && x.endTime > x.startTime ? x.endTime : null, titel: String(x.title ?? "").slice(0, 200) })).sort((a, b) => a.van - b.van);
  return h.map((x, i) => ({ ...x, tot: x.tot ?? h.slice(i + 1).find((y) => y.van > x.van)?.van ?? null }));
}

export interface Over { van: number; tot: number; waarom: "reclame" | "begin" | "eind" }
/** Bij een korte aflevering slaan we niets over, en een aflevering die vooral reclame is blijft heel. */
export function overslaan(h: Hoofdstuk[], duur: number, k: { reclame: boolean; begin: number; eind: number }): Over[] {
  const uit: Over[] = [];
  if (k.begin > 0 && (!duur || k.begin < duur / 2)) uit.push({ van: 0, tot: k.begin, waarom: "begin" });
  if (k.reclame) {
    const stukken: Over[] = [];
    for (const x of h) {
      if (!isReclame(x.titel)) continue;
      const tot = Math.min(x.tot ?? (duur || -1), duur || Infinity), vorige = stukken.at(-1);
      if (tot <= x.van) continue;
      if (vorige && x.van <= vorige.tot + 1) vorige.tot = Math.max(vorige.tot, tot); else stukken.push({ van: x.van, tot, waarom: "reclame" });
    }
    uit.push(...stukken.filter((s) => !duur || s.tot - s.van <= duur / 2));
  }
  if (k.eind > 0 && duur && k.eind < duur / 2) uit.push({ van: duur - k.eind, tot: duur, waarom: "eind" });
  return uit.sort((a, b) => a.van - b.van);
}
