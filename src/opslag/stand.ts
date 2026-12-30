/**
 * Wat één server over zijn schijf vertelt: de laatste meting (schijf.ts) en wat er de laatste tijd bij kwam (verloop.ts). Niemand wacht hier op een
 * nieuwe meting: is de laatste te oud, dan begint er rustig een op de achtergrond. De leider vraagt dit aan de andere servers (cluster/schijfstand.ts).
 */
import { config } from "../config.js";
import { adem, zwaarRonde } from "../druk.js";
import { schijfmeter, type Ruimte } from "../schijfruimte.js";
import { gemeten, metenBezig, meetRustig, oudeDatabases, schijf, type Schijf } from "./schijf.js";
import { groei, laatsteMeting, type Groei } from "./verloop.js";

export interface Schijfstand { ruimte: Ruimte | null; schijf: Schijf | null; groei?: Groei; oud: { bytes: number; aantal: number }; bezig: boolean }

const UUR = 3600_000, KRAP = 0.2;
/** Eén keer per dag, en vaker als er weinig vrij is: dan wil je weten waardoor. */
const teOud = (nu: number) => { const m = laatsteMeting(), r = schijfmeter.ruimte(config.dataDir); return !m || nu - m.gemeten > (r && r.vrij < r.totaal * KRAP ? 6 : 22) * UUR; };
const meten = () => zwaarRonde("inpakken", () => meetRustig(adem));
export const meetRonde = async (nu = Date.now()) => { if (teOud(nu)) await meten(); };

const opAchtergrond = () => { if (!metenBezig()) void meten().catch((e) => console.error("opslag meten:", (e as Error).message)); };
/** Voor het scherm van deze server. Alleen de eerste keer, na opruimen en als iemand erom vraagt wacht je op de meting. */
export async function schijfNu(vers: boolean, nu = Date.now()): Promise<Schijf> {
  const m = gemeten();
  if (vers || !m) return schijf(true);
  if (nu - m.gemeten > UUR) opAchtergrond();
  return m;
}

/** `vers`: iemand kijkt en wil nieuwe getallen. */
export function schijfstand(vers = false, nu = Date.now()): Schijfstand {
  const m = laatsteMeting(), oud = oudeDatabases(), g = groei();
  if (!m || nu - m.gemeten > (vers ? 60_000 : UUR)) opAchtergrond();
  return { ruimte: schijfmeter.ruimte(config.dataDir), schijf: m, ...(g ? { groei: g } : {}), oud: { bytes: oud.reduce((n, o) => n + o.bytes, 0), aantal: oud.length }, bezig: metenBezig() };
}
