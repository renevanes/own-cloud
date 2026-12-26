/**
 * Eén vraag aan de database houdt de hele cloud stil zolang hij duurt. Duurt er een te lang, dan komt hij met naam in het logboek, en onthoudt
 * deze server hem, zodat bij een overname te zien is waardoor het kwam (cluster/raft.ts, cluster/terug.ts). Alleen de vraag zelf, zonder de
 * waarden: er staat dus niets van de gebruiker in.
 */
import type Database from "better-sqlite3";

const TE_LANG = 1000;
let laatste: { tot: number; ms: number; wat: string } | null = null;

export function noteerTraag(wat: string, ms: number, nu = Date.now()) {
  const kort = wat.replace(/\s+/g, " ").trim().replace(/'(?:[^']|'')*'/g, "'…'").slice(0, 200);
  laatste = { tot: nu, ms, wat: kort };
  console.warn(`traag: ${(ms / 1000).toFixed(1)} s voor ${kort}`);
}
/** De trage vraag die in deze stilstand viel, of undefined. */
export const watWasTraag = (van: number, tot: number) => (laatste && laatste.tot >= van && laatste.tot - laatste.ms <= tot && laatste.ms * 2 > tot - van ? laatste.wat : undefined);

/** Geldt voor elke database in dit proces: de vragen delen één soort. */
export function meetVragen(db: Database.Database, teLang = TE_LANG) {
  const soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, ((...a: unknown[]) => unknown) & { gemeten?: true }>;
  for (const naam of ["all", "get", "run"]) {
    const echt = soort[naam];
    if (echt.gemeten) continue;
    soort[naam] = Object.assign(function (this: { source: string }, ...a: unknown[]) {
      const t = performance.now();
      try { return echt.apply(this, a); } finally { const ms = performance.now() - t; if (ms >= teLang) noteerTraag(this.source, ms); }
    }, { gemeten: true as const });
  }
}
