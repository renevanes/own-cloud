/**
 * Hoe de schijf van deze server volliep: elke dag één meting per onderdeel (schijf.ts), in een bestand op de server zelf, want elke server heeft
 * zijn eigen schijf. Er staan alleen getallen in, geen namen. Hier geen database: ook het cluster leest dit, voor Gezondheid.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import type { Onderdeel, Schijf } from "./schijf.js";

const DAG = 864e5, HOOGUIT = 35;
/** Minder dan dit erbij is gewoon gebruik, geen groei om te noemen. */
const GROEI_MIN = 100e6;
type Delen = Partial<Record<Onderdeel, number>>;
interface Punt { at: number; vrij: number; delen: Delen }
interface Bestand { laatste: Schijf | null; punten: Punt[] }
export interface Groei { id: Onderdeel; bytes: number; dagen: number }
/** Wat de meeste ruimte inneemt en wat het hardst groeide. Gaat mee in wat een server over zichzelf vertelt (NodeInfo). */
export interface Vult { at: number; meest: { id: Onderdeel; bytes: number }; groei?: Groei }

const file = () => path.join(config.dataDir, "opslag-verloop.json");
let stand: Bestand | null = null;
function lees(): Bestand {
  if (stand) return stand;
  try { const s = JSON.parse(fs.readFileSync(file(), "utf8")) as Bestand; if (Array.isArray(s.punten)) return (stand = { laatste: s.laatste ?? null, punten: s.punten }); } catch { /* nog niets gemeten */ }
  return (stand = { laatste: null, punten: [] });
}
export const laatsteMeting = () => lees().laatste;

/** Eén punt per dag: een latere meting op dezelfde dag komt ervoor in de plaats. */
export function onthoud(s: Schijf) {
  const dag = (t: number) => Math.floor(t / DAG), punt: Punt = { at: s.gemeten, vrij: s.vrij, delen: Object.fromEntries(s.delen.map((d) => [d.id, d.bytes])) };
  stand = { laatste: s, punten: [...lees().punten.filter((p) => dag(p.at) < dag(punt.at)), punt].slice(-HOOGUIT) };
  // Een volle schijf mag het meten niet laten mislukken: dan is dit pas na een herstart weg.
  try { fs.writeFileSync(`${file()}.tmp`, JSON.stringify(stand), { mode: 0o600 }); fs.renameSync(`${file()}.tmp`, file()); } catch (e) { console.error("opslagverloop:", (e as Error).message); }
}

/** Wat er het meest bij kwam sinds ongeveer een week geleden; is er nog geen week gemeten, dan sinds de eerste meting. */
export function groei(): Groei | undefined {
  const { punten } = lees(), nu = punten.at(-1); if (!nu) return undefined;
  const eerder = punten.filter((p) => nu.at - p.at >= DAG / 2), toen = eerder.filter((p) => nu.at - p.at >= 6.5 * DAG).at(-1) ?? eerder[0]; if (!toen) return undefined;
  const [meest] = (Object.entries(nu.delen) as [Onderdeel, number][]).map(([id, n]) => ({ id, bytes: n - (toen.delen[id] ?? 0) })).sort((a, b) => b.bytes - a.bytes);
  return meest && meest.bytes >= GROEI_MIN ? { ...meest, dagen: Math.max(1, Math.round((nu.at - toen.at) / DAG)) } : undefined;
}

export function vult(): Vult | undefined {
  const s = laatsteMeting(), [meest] = [...(s?.delen ?? [])].sort((a, b) => b.bytes - a.bytes); if (!s || !meest) return undefined;
  const g = groei();
  return { at: s.gemeten, meest: { id: meest.id, bytes: meest.bytes }, ...(g ? { groei: g } : {}) };
}
/** Alleen wat groot genoeg is om te melden: de leider bewaart het pas opnieuw als dit verandert. */
export const vultKort = (v: Vult) => [v.meest.id, Math.round(v.meest.bytes / 2e9), v.groei?.id, Math.round((v.groei?.bytes ?? 0) / 1e9)].join(" ");
