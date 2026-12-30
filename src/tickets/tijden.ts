/**
 * Afgesproken tijden: hoe snel iemand reageert en wanneer het klaar is, per voorrang. We tellen alleen werktijd: de werkdagen en uren die de eigenaar
 * koos, zonder de dagen waarop het bedrijf dicht is (src/team/vrijedagen.ts). Wacht het ticket op de melder of op akkoord, dan staat de tijd stil.
 */
import { utcToWall, wallToUtc } from "../calendar/recurrence.js";
import { STANDAARD as ZONE } from "../calendar/tijdzone.js";
import { getSetting, setSetting } from "../db.js";
import { vrijeDag } from "../team/vrijedagen.js";

const MIN = 6e4, DAG = 864e5;
/** Minuten, uren of werkdagen. Een werkdag is zo lang als de gekozen werktijd. */
export const DUREN = ["15m", "30m", "1u", "2u", "4u", "1d", "2d", "3d", "5d", "10d", "20d"] as const;
export type Duur = (typeof DUREN)[number] | null;
export interface Regels {
  /** 1 = maandag. `van` en `tot` in minuten vanaf middernacht. */
  dagen: number[]; van: number; tot: number;
  /** Bij de hoogste voorrang telt elk uur, ook 's nachts en in het weekend. */
  dagEnNacht: boolean;
  /** Per voorrang, de hoogste eerst. null = geen afspraak. */
  reageer: Duur[]; klaar: Duur[];
  /** Zoveel dagen na oplossen gaat het vanzelf dicht. 0 = nooit. */
  sluitNa: number;
  /** Maakt de cloud zelf een ticket als er iets stuk is, en bij welk loket (null = het eerste)? */
  vanzelf: boolean; vanzelfLoket: number | null;
}
export const STANDAARD: Regels = { dagen: [1, 2, 3, 4, 5], van: 540, tot: 1020, dagEnNacht: false, reageer: ["30m", "2u", "1d", "2d"], klaar: ["4u", "1d", "3d", "10d"], sluitNa: 7, vanzelf: true, vanzelfLoket: null };
export function regels(): Regels { try { return { ...STANDAARD, ...JSON.parse(getSetting("tickets:regels") ?? "{}") as Partial<Regels> }; } catch { return STANDAARD; } }
export function zetRegels(r: Partial<Regels>): Regels { setSetting("tickets:regels", JSON.stringify({ ...regels(), ...r })); return regels(); }

export type Klok = Pick<Regels, "dagen" | "van" | "tot">;
export const minutenVan = (d: Duur, k: Klok) => (d === null ? null : parseInt(d, 10) * (d.endsWith("m") ? 1 : d.endsWith("u") ? 60 : k.tot - k.van));
const open = (dag: number, k: Klok) => k.dagen.includes(((new Date(dag).getUTCDay() + 6) % 7) + 1) && !vrijeDag(dag);
/** Het moment waarop er zoveel werkminuten voorbij zijn. `altijd`: gewoon de klok rond. */
export function plusWerk(van: number, minuten: number, k: Klok, altijd = false): number {
  if (altijd) return van + minuten * MIN;
  const wand = utcToWall(van, ZONE); let over = minuten * MIN, dag = Math.floor(wand / DAG) * DAG;
  for (let i = 0; i < 4000; i++, dag += DAG) {
    if (!open(dag, k)) continue;
    const a = Math.max(wand, dag + k.van * MIN), b = dag + k.tot * MIN; if (a >= b) continue;
    if (over <= b - a) return wallToUtc(a + over, ZONE);
    over -= b - a;
  }
  return wallToUtc(dag, ZONE);
}
/** Is het nu werktijd? */
export const werktijd = (ms: number, k: Klok) => { const wand = utcToWall(ms, ZONE), dag = Math.floor(wand / DAG) * DAG, min = (wand - dag) / MIN; return open(dag, k) && min >= k.van && min < k.tot; };
/** Hoeveel werkminuten er tussen twee momenten zitten. */
export function werkMinuten(van: number, tot: number, k: Klok, altijd = false): number {
  if (tot <= van) return 0; if (altijd) return Math.round((tot - van) / MIN);
  const a = utcToWall(van, ZONE), b = utcToWall(tot, ZONE); let som = 0;
  for (let dag = Math.floor(a / DAG) * DAG; dag < b; dag += DAG) if (open(dag, k)) som += Math.max(0, Math.min(b, dag + k.tot * MIN) - Math.max(a, dag + k.van * MIN));
  return Math.round(som / MIN);
}
/** De voorrang volgt uit voor wie het is (1 = iedereen, 3 = één persoon) en hoeveel haast het heeft (1 = kan niet verder, 3 = kan wachten). */
export const voorrangVan = (gevolg: number, haast: number) => Math.max(1, gevolg + haast - 2);
