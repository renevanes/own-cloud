/**
 * Een getekende handtekening als lijnen: per lijn [x, y, x, y, …] in hele getallen, waarbij het tekenvlak MAAT breed is. Er komt dus nooit een plaatje
 * van een vreemde binnen, alleen getallen die wij zelf opnieuw tekenen. Het tekenvlak zelf is web/shared/tekenvlak.js.
 */
export const MAAT = 2000;
const MAX_LIJNEN = 200, MAX_PUNTEN = 6000, KORT = 250;
export interface Tekening { b: number; h: number; lijnen: number[][] }

/** Leest wat het tekenvlak stuurde, strak om de lijnen heen. null: het is niets, of te weinig om een handtekening te zijn. */
export function leesTekening(ruw: unknown): Tekening | null {
  let l: unknown; try { l = typeof ruw === "string" ? JSON.parse(ruw) : ruw; } catch { return null; }
  if (!Array.isArray(l) || !l.length || l.length > MAX_LIJNEN) return null;
  let punten = 0, lang = 0, x0 = MAAT, y0 = MAAT, x1 = 0, y1 = 0;
  for (const s of l as unknown[]) {
    if (!Array.isArray(s) || s.length < 2 || s.length % 2 || (punten += s.length / 2) > MAX_PUNTEN) return null;
    if (!s.every((n) => Number.isInteger(n) && n >= 0 && n <= MAAT)) return null;
    for (let i = 0; i < s.length; i += 2) {
      x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
      if (i) lang += Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]);
    }
  }
  if (lang < KORT) return null;
  return { b: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0), lijnen: (l as number[][]).map((s) => s.map((n, i) => n - (i % 2 ? y0 : x0))) };
}
