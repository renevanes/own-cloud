/** Wat de andere bestanden hier delen: mag er geschreven worden, en de datums waar alles mee rekent. */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";

export const DAG = 864e5, UUR = 36e5, JAAR = 365 * DAG;
const FEATURE = "compliance-v1";
FEATURES.push(FEATURE);
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien." : null);
export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
export const eis = () => { const d = dicht(); if (d) throw fout(409, d); };
export const magSchrijven = () => (!runtime.enabled || runtime.isLeader()) && !dicht();

/**
 * goed = zo hoort het; let = hier kun je iets aan doen; jij = dit weet je cloud niet, dus dat vul je zelf in of loop je na; info = goed om te weten, zonder
 * oordeel. `naar` is het scherm waar je het oplost, `regel` een instelling die je met één knop goed zet (src/beleid).
 */
export interface Feit { stand: "goed" | "let" | "jij" | "info"; tekst: string; naar?: string; regel?: { id: string; waarde: boolean | number; knop: string } }
