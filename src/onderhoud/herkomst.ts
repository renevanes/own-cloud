/**
 * Wie elke keuze over bijwerken en onderhoud maakte, wanneer en waarom (web/features/herkomst.js laat het zien).
 *
 * Een keuze die gelijk is aan de standaard hoort bij niemand: dan legt het scherm uit waarom dat de standaard is. Onderhoud van buitenaf
 * ("Mijn cloud" op GitHub, waar Claude mee werkt) herkennen we aan zijn eigen sessie (`wieVraagt` in security/onderhoud.ts), niet aan wat het over zichzelf zegt. Wie een keuze
 * voor de eigenaar verandert, hoort er een reden bij te geven.
 */
export type Door = "jij" | "claude";
export interface Herkomst { door: Door; at: number; reden?: string }
export interface Wijziging extends Herkomst { wat: string; was: string; nu: string }
interface Bewaard { wie: Record<string, Herkomst>; laatst: Wijziging[] }
type Bron = { getSetting(k: string): string | undefined; setSettingRaw(k: string, v: string): void };

const INST = "keuze_herkomst", BEWAAR = 20;
export function herkomst(b: Pick<Bron, "getSetting">): Bewaard {
  try { const h = JSON.parse(b.getSetting(INST) || "{}") as Partial<Bewaard>; return { wie: h.wie ?? {}, laatst: h.laatst ?? [] }; } catch { return { wie: {}, laatst: [] }; }
}
/** `standaard`: wat het is als niemand iets koos. Alleen wat echt veranderde komt erin. `volgt`: keuzes die door deze wijziging weer meelopen met een andere. */
export function onthoudKeuzes(b: Bron, was: Record<string, unknown>, nu: Record<string, unknown>, standaard: Record<string, unknown>, van: { door: Door; reden?: string }, volgt: string[] = [], at = Date.now()) {
  const h = herkomst(b), tekst = (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x)), reden = van.reden?.trim().slice(0, 200);
  const anders = Object.keys(nu).filter((k) => !volgt.includes(k) && tekst(was[k]) !== tekst(nu[k])), los = volgt.filter((k) => h.wie[k]);
  if (!anders.length && !los.length) return;
  for (const k of los) delete h.wie[k];
  const hoe: Herkomst = { door: van.door, at, ...(reden ? { reden } : {}) };
  for (const wat of anders) {
    if (tekst(nu[wat]) === tekst(standaard[wat])) delete h.wie[wat]; else h.wie[wat] = hoe;
    h.laatst.unshift({ wat, was: tekst(was[wat]), nu: tekst(nu[wat]), ...hoe });
  }
  b.setSettingRaw(INST, JSON.stringify({ wie: h.wie, laatst: h.laatst.slice(0, BEWAAR) }));
}
