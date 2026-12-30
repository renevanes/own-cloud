/**
 * Maakt je cloud uit zichzelf ruimte op je servers? Dat is de standaard: wie niets koos krijgt eerst bericht, en pas na de bedenktijd gaat er iets
 * van een server (vanzelfronde.ts). De automaat schrijft alleen in deze instelling en nooit in een eigen keuze, dus hij kan er geen overschrijven.
 * Zonder de database te laden: ook cluster/verdelen.ts leest dit.
 */
import { runtime } from "../cluster/runtime.js";

/** `vanaf`: eerder gaat er niets van een server. Leeg = nog niet aangekondigd. */
export interface Vanzelf { stand: "aan" | "uit"; vanaf: number }
export const VANZELF = "opslag_vanzelf", NU = "opslag_nu", VANZELF_FEATURE = "opslag-vanzelf-v1";
export const BEDENKTIJD = 7 * 864e5;

type Lees = { getSetting: (key: string) => string | null | undefined };
/** Is de instelling niet te lezen, dan telt dat als nog niets gekozen: er gaat dan niets weg. */
export function leesVanzelf(svc: Lees): Vanzelf | null {
  try {
    const v = JSON.parse(svc.getSetting(VANZELF) || "null") as Vanzelf | null;
    return v && (v.stand === "uit" || (v.stand === "aan" && Number.isFinite(v.vanaf))) ? v : null;
  } catch { return null; }
}
/** Mag de standaard nu werken? Zolang niet elke server hem kent, wacht hij. */
export const vanzelfNu = (svc: Lees, nu = Date.now()) => { const v = leesVanzelf(svc); return v?.stand === "aan" && v.vanaf <= nu && !runtime.featureMissing(VANZELF_FEATURE); };

/** Elke server begint meteen, niet alleen deze: de andere zien dit getal veranderen (service/bestanden.ts). */
export function nuOveral(svc: { setSettingRaw: (key: string, value: string) => void; verdeelNu: () => void }) { svc.setSettingRaw(NU, String(Date.now())); svc.verdeelNu(); }
