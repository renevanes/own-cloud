/**
 * Waar je bij een dienst op moet letten: iemand heeft vrij, kan dan niet, staat al ergens anders, of rust te kort. We houden niets tegen: de
 * planner beslist. De grenzen komen uit de Arbeidstijdenwet voor wie 18 jaar of ouder is (rijksoverheid.nl, bekeken op 28-12-2026); in een cao
 * kan iets anders staan. Het scherm maakt er zinnen van.
 */
import { db } from "../db.js";
import type { Afwezig } from "../team/afwezig.js";
import { lijn, maandag, MINUTEN, netto, nietVan, planVan, plus, raakt, weekdag, type Dienst, type Niet } from "./basis.js";

export const WET = { rust: 11 * 60, dienst: 12 * 60, week: 60 * 60, pauze: [[10 * 60, 45], [5.5 * 60, 30]] as const, vooraf: 4 };
export type Let = { wat: "verlof" | "ziek" | "gevraagd" | "half" | "niet" | "dubbel" | "rust" | "lang" | "pauze" | "week"; n?: number };

/** Verlof en ziekte in deze dagen, ook als er nog niet over beslist is. */
export const wegTussen = (van: string, tot: string, wie?: number) => db.prepare(`SELECT * FROM afwezig WHERE stand <> 'nee' AND van <= ? AND tot >= ? ${wie === undefined ? "" : "AND user_id = ?"} ORDER BY van, id`).all(tot, van, ...(wie === undefined ? [] : [wie])) as Afwezig[];
/** Kan iemand dan zelf niet? */
export const kanNiet = (d: Pick<Dienst, "dag" | "begin" | "eind">, wie: number, niet: Pick<Niet, "dag" | "weekdag" | "begin" | "eind">[] = nietVan(wie)) => niet.some((n) => [d.dag, ...(d.eind > MINUTEN ? [plus(d.dag, 1)] : [])].some((dag) => (n.dag ? n.dag === dag : n.weekdag === weekdag(dag)) && raakt({ dag, begin: n.begin, eind: n.eind }, d)));

/** Wat we al van iemand weten: de rest van de diensten in deze weken, wanneer die er niet is en wanneer die niet kan. Voor een hele week tegelijk scheelt dat een vraag per dienst. */
export interface Bekend { andere: Dienst[]; weg: Afwezig[]; niet: Niet[] }
export function letOp(d: Dienst, bekend?: Bekend): Let[] {
  const uit: Let[] = [], lang = netto(d); let nodig = 0; for (const [boven, min] of WET.pauze) if (!nodig && d.eind - d.begin - d.pauze > boven) nodig = min;
  if (d.user_id !== null) {
    const laatste = d.eind > MINUTEN ? plus(d.dag, 1) : d.dag, weg = bekend ? bekend.weg.filter((a) => a.van <= laatste && a.tot >= d.dag) : wegTussen(d.dag, laatste, d.user_id);
    const zeker = weg.find((a) => a.stand === "goed" && !a.half); if (zeker) uit.push({ wat: zeker.soort });
    else if (weg.length) uit.push({ wat: weg.some((a) => a.stand === "goed") ? "half" : "gevraagd" });
    if (kanNiet(d, d.user_id, bekend?.niet)) uit.push({ wat: "niet" });
    const rest = (bekend?.andere ?? planVan(d.user_id, plus(d.dag, -8), plus(d.dag, 8))).filter((x) => x.id !== d.id), [van, tot] = lijn(d);
    if (rest.some((x) => raakt(x, d))) uit.push({ wat: "dubbel" });
    else {
      // Een dienst vlak ervoor op dezelfde dag (ochtend en avond) is een onderbroken dienst en geen nachtrust.
      const gaten = rest.filter((x) => x.dag !== d.dag).map((x) => { const [v, t] = lijn(x); return v >= tot ? v - tot : van - t; }), kort = Math.min(...gaten, Infinity);
      if (kort < WET.rust) uit.push({ wat: "rust", n: kort });
    }
    const ma = maandag(d.dag), week = [...rest.filter((x) => maandag(x.dag) === ma), d].reduce((n, x) => n + netto(x), 0); if (week > WET.week) uit.push({ wat: "week", n: week });
  }
  if (lang > WET.dienst) uit.push({ wat: "lang", n: lang });
  if (d.pauze < nodig) uit.push({ wat: "pauze", n: nodig });
  return uit;
}
/** Past dit bij wie hem zou overnemen? Alleen wat echt niet kan. */
export const botst = (d: Dienst, eigen: Dienst[]) => eigen.some((x) => x.id !== d.id && raakt(x, d));
