/**
 * Wat deze server van zijn schijf haalde omdat die bijna vol was, in een bestand op de server zelf. De eigenaar ziet het bij Gezondheid en Opslag en kosten.
 * Zonder database: vóór het terughalen (noodherstel.ts) is die er nog niet.
 */
import fs from "node:fs";
import path from "node:path";
import { staatHier } from "../ingepakt.js";

/** `genoeg`: er was daarna ruimte genoeg. */
export interface Keer { at: number; aantal: number; bytes: number; genoeg: boolean }
/** `doel`: zoveel bytes moesten er vrij. `waarom`: waarom er niet meer weg kon. Alle opslag op één plek, een opslag die geen antwoord gaf, geen goede kopie op twee plekken, een kopie waar lezen geld kost, genoeg gelezen voor vandaag, of alles net nog open of te klein. */
export interface Werkkeer extends Keer { doel: number; waarom?: "plek" | "stil" | "betaald" | "later" | "kopie" | "vers" }
/** `een`: zoveel daarvan mochten weg met twee kopieën op één plek. */
export interface Herstelkeer extends Keer { een: number }
interface Bestand { /** Terwijl de cloud draaide. */ werk?: Werkkeer; /** Om de database terug te kunnen halen. */ herstel?: Herstelkeer; /** Bestanden waarvan de kopieën op één plek staan. */ een: string[]; gezegd?: boolean; /** Zoveel is er sinds `at` gelezen zonder dat er iets weg kon. */ mis?: { at: number; bytes: number } }
/** Wat een server hierover aan de leider vertelt. `een`: zoveel bestanden hangen nog van die ene plek af. */
export interface Nood { werk?: Werkkeer; herstel?: Herstelkeer; een: number }
/** Is de schijf nog te vol, en kon er niets meer af? */
export const vastgelopen = (n: Nood | undefined, vrij: number) => (n?.werk && !n.werk.genoeg && vrij < n.werk.doel ? n.werk : null);

const file = (map: string) => path.join(map, "nood.json");
export function leesNood(map: string): Bestand {
  try { const b = JSON.parse(fs.readFileSync(file(map), "utf8")) as Bestand; return { ...b, een: Array.isArray(b.een) ? b.een : [] }; } catch { return { een: [] }; }
}
/** Lukt schrijven niet omdat de schijf vol is, dan zegt dit nee; na het ruimte maken lukt het wel. */
export function zetNood(map: string, b: Bestand): boolean {
  try { fs.writeFileSync(`${file(map)}.tmp`, JSON.stringify(b), { mode: 0o600 }); fs.renameSync(`${file(map)}.tmp`, file(map)); return true; } catch { return false; }
}
/** Wie een bestand opent, haalt het terug op deze server: dan hangt het niet meer van die ene plek af. */
export const nogWeg = (map: string, rels: string[]) => rels.filter((rel) => !staatHier(path.join(map, rel)));
export function noodNu(map: string): Nood | undefined {
  const { werk, herstel, een } = leesNood(map);
  return werk || herstel || een.length ? { ...(werk ? { werk } : {}), ...(herstel ? { herstel } : {}), een: nogWeg(map, een).length } : undefined;
}
const UUR = 3600e3;
/** Alleen wat de eigenaar zou zien veranderen: de leider bewaart het pas opnieuw als dit verandert. */
export const noodKort = (n: Nood) => [n.een, ...[n.werk, n.herstel].map((k) => (k ? `${Math.floor(k.at / (6 * UUR))} ${k.aantal} ${k.genoeg}` : "")), n.werk?.waarom ?? ""].join("|");
