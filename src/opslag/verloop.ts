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
interface Punt { at: number; vrij: number; delen: Delen; /** Sinds het vorige punt kwam er veel ineens binnen, zoals een import (onderweg.ts). */ haalt?: true }
interface Bestand { laatste: Schijf | null; punten: Punt[] }
export interface Groei { id: Onderdeel; bytes: number; dagen: number }
/** Wat de meeste ruimte inneemt en wat het hardst groeide. Gaat mee in wat een server over zichzelf vertelt (NodeInfo). */
export interface Vult { at: number; meest: { id: Onderdeel; bytes: number }; groei?: Groei; /** Zoveel bytes komen er op een gewone dag bij. Weggelaten zolang dat niet bekend is. */ perDag?: number }

const file = () => path.join(config.dataDir, "opslag-verloop.json");
let stand: Bestand | null = null;
function lees(): Bestand {
  if (stand) return stand;
  try { const s = JSON.parse(fs.readFileSync(file(), "utf8")) as Bestand; if (Array.isArray(s.punten)) return (stand = { laatste: s.laatste ?? null, punten: s.punten }); } catch { /* nog niets gemeten */ }
  return (stand = { laatste: null, punten: [] });
}
export const laatsteMeting = () => lees().laatste;
/** Wanneer het vorige punt gemeten is; null als dit de eerste dag is. */
export const vorigPunt = (nu: number) => lees().punten.filter((p) => Math.floor(p.at / DAG) < Math.floor(nu / DAG)).at(-1)?.at ?? null;

/** Eén punt per dag: een latere meting op dezelfde dag komt ervoor in de plaats. */
export function onthoud(s: Schijf, haalt = false) {
  const dag = (t: number) => Math.floor(t / DAG), punt: Punt = { at: s.gemeten, vrij: s.vrij, delen: Object.fromEntries(s.delen.map((d) => [d.id, d.bytes])), ...(haalt ? { haalt } : {}) };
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

/**
 * Hoeveel er op een gewone dag bij komt, over de laatste twee weken. Dagen met een import tellen niet mee. Eén uitschieter, zoals een map die iemand
 * ineens neerzet of opruimt, telt maar voor een deel: anders lijkt het alsof dat elke dag gebeurt.
 */
export function perDag(): number | undefined {
  const { punten, laatste } = lees(), som = (p: Punt) => Object.values(p.delen).reduce((n, b) => n + b, 0);
  const dagen = punten.slice(1).flatMap((p, i) => (p.haalt ? [] : [{ dagen: (p.at - punten[i].at) / DAG, bytes: som(p) - som(punten[i]) }])).slice(-14), duur = dagen.reduce((n, d) => n + d.dagen, 0);
  if (!laatste || dagen.length < 3 || duur < 2.5) return undefined;
  const tempo = dagen.map((d) => d.bytes / d.dagen).sort((a, b) => a - b), midden = Math.abs(tempo[Math.floor(tempo.length / 2)]), klein = laatste.totaal * 0.01;
  const binnen = (n: number) => Math.max(-Math.max(klein, midden), Math.min(Math.max(klein, 5 * midden), n));
  return Math.max(0, Math.round(dagen.reduce((n, d) => n + binnen(d.bytes / d.dagen) * d.dagen, 0) / duur));
}

export function vult(): Vult | undefined {
  const s = laatsteMeting(), [meest] = [...(s?.delen ?? [])].sort((a, b) => b.bytes - a.bytes); if (!s || !meest) return undefined;
  const g = groei(), dag = perDag();
  return { at: s.gemeten, meest: { id: meest.id, bytes: meest.bytes }, ...(g ? { groei: g } : {}), ...(dag === undefined ? {} : { perDag: dag }) };
}
/** Alleen wat groot genoeg is om te melden: de leider bewaart het pas opnieuw als dit verandert. */
export const vultKort = (v: Vult) => [v.meest.id, Math.round(v.meest.bytes / 2e9), v.groei?.id, Math.round((v.groei?.bytes ?? 0) / 1e9), v.perDag === undefined ? "" : Math.round(v.perDag / 1e8)].join(" ");
