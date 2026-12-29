/** Wat de andere bestanden hier delen: mag er geschreven worden, en de datums waar alles mee rekent. */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";

export const DAG = 864e5, UUR = 36e5, JAAR = 365 * DAG;
/** v4: ook de tabellen voor Veilig werken, nalopen, lekken en vastgezet bewijs. Kent een server die nog niet, dan wachten we met schrijven tot hij bij is. */
const FEATURE = "compliance-v4";
FEATURES.push("compliance-v1", "compliance-v2", "compliance-v3", FEATURE);
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien." : null);
export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
export const eis = () => { const d = dicht(); if (d) throw fout(409, d); };
export const magSchrijven = () => (!runtime.enabled || runtime.isLeader()) && !dicht();

/**
 * goed = zo hoort het; let = hier kun je iets aan doen; jij = dit weet je cloud niet, dus dat vul je zelf in of loop je na; info = goed om te weten, zonder
 * oordeel. `naar` is het scherm waar je het oplost, `regel` een instelling die je met één knop goed zet (src/beleid).
 */
export interface Feit { stand: "goed" | "let" | "jij" | "info"; tekst: string; naar?: string; /** Komt uit een lijst: de takenlijst zegt dan zelf wat er moet. */ lijst?: boolean; regel?: { id: string; waarde: boolean | number | string; knop: string } }
/** Vertaalt wat van ons is; wat iemand zelf schreef blijft zoals het is. */
export type T = (s: string) => string;
/** Zoveel maanden na een dag. Bestaat die dag dan niet, dan de laatste van de maand: een maand na 31 januari is 28 februari. */
export function maandenLater(t: number, n: number): number {
  const d = new Date(t), dag = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(dag, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.getTime();
}
