/**
 * Eén vraag aan de database houdt de hele cloud stil zolang hij duurt. Duurt er een te lang, dan komt hij met naam in het logboek, en onthoudt
 * deze server hem, zodat bij een overname te zien is waardoor het kwam (cluster/raft.ts, cluster/terug.ts). Alleen de vraag zelf, zonder de
 * waarden: er staat dus niets van de gebruiker in.
 */
import type Database from "better-sqlite3";

const TE_LANG = 1000;
let laatste: { tot: number; ms: number; wat: string } | null = null;

const kortWeg = (wat: string) => wat.replace(/\s+/g, " ").trim().replace(/'(?:[^']|'')*'/g, "'…'").slice(0, 200);
export function noteerTraag(wat: string, ms: number, nu = Date.now()) {
  const kort = kortWeg(wat);
  laatste = { tot: nu, ms, wat: kort };
  console.warn(`traag: ${(ms / 1000).toFixed(1)} s voor ${kort}`);
}
/** De trage vraag die in deze stilstand viel, of undefined. */
export const watWasTraag = (van: number, tot: number) => (laatste && laatste.tot >= van && laatste.tot - laatste.ms <= tot && laatste.ms * 2 > tot - van ? laatste.wat : undefined);

/** Alle vragen sinds de vorige keer dat iemand dit vroeg (stilstand.ts): veel korte achter elkaar houden de cloud net zo goed op als één lange. */
export interface Vragen { aantal: number; ms: number; langste: number; wat: string }
let samen: Vragen = { aantal: 0, ms: 0, langste: 0, wat: "" };
export function vragenSinds(): Vragen { const was = samen; samen = { aantal: 0, ms: 0, langste: 0, wat: "" }; return { ...was, wat: kortWeg(was.wat) }; }
function tel(wat: string, ms: number) { samen.aantal++; samen.ms += ms; if (ms > samen.langste) { samen.langste = ms; samen.wat = wat; } }

/** Geldt voor elke database in dit proces: de vragen delen één soort. */
export function meetVragen(db: Database.Database, teLang = TE_LANG) {
  const soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, ((...a: unknown[]) => unknown) & { gemeten?: true }>;
  for (const naam of ["all", "get", "run"]) {
    const echt = soort[naam];
    if (echt.gemeten) continue;
    soort[naam] = Object.assign(function (this: { source: string }, ...a: unknown[]) {
      const t = performance.now();
      try { return echt.apply(this, a); } finally { const ms = performance.now() - t; tel(this.source, ms); if (ms >= teLang) noteerTraag(this.source, ms); }
    }, { gemeten: true as const });
  }
  // Rij voor rij: het lezen gebeurt pas bij elke volgende rij. Wat er met die rij wordt gedaan telt niet mee.
  const rijen = soort.iterate;
  if (!rijen.gemeten) soort.iterate = Object.assign(function* (this: { source: string }, ...a: unknown[]) {
    let ms = 0; const meet = <T>(fn: () => T) => { const t = performance.now(); try { return fn(); } finally { ms += performance.now() - t; } };
    const it = meet(() => rijen.apply(this, a)) as IterableIterator<unknown>;
    try { for (let r = meet(() => it.next()); !r.done; r = meet(() => it.next())) yield r.value; }
    finally { it.return?.(); tel(this.source, ms); if (ms >= teLang) noteerTraag(this.source, ms); }
  }, { gemeten: true as const });
}
