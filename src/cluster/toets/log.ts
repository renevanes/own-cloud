/** Wat er in de loop van de tijd veranderde aan de beoordeling van aanbieders. Schrijven doet ronde.ts; hier staat alleen lezen. */
import type { ClusterService } from "../service.js";
import type { Cijfer, Stand } from "./criteria.js";

export interface Wijziging { at: number; aanbieder: string; criterium: string; oud: Cijfer; nieuw: Cijfer; punten: { id: string; oud: Stand | null; nieuw: Stand | null }[] }
export const RANG: Record<Cijfer, number> = { goed: 0, redelijk: 1, onbekend: 2, zwak: 3 };
/** Is dit een verslechtering? Van bekend naar onbekend ook. */
export const zwakker = (w: Pick<Wijziging, "oud" | "nieuw">) => RANG[w.nieuw] > RANG[w.oud];

export const wijzigingen = (svc: ClusterService, hoeveel: number): Wijziging[] => (svc.db!.prepare("SELECT at, aanbieder, criterium, oud, nieuw, punten FROM aanbieder_wijzigingen ORDER BY at DESC, id DESC LIMIT ?").all(hoeveel) as (Omit<Wijziging, "punten"> & { punten: string })[])
  .map((w) => ({ ...w, punten: JSON.parse(w.punten) as Wijziging["punten"] }));

/** Ging deze aanbieder op dit criterium achteruit, voor zover we dat nog weten, en is het daarna niet hersteld? */
export function ooitZwakker(svc: ClusterService, aanbieder: string, criterium: string): boolean {
  const l = (svc.db?.prepare("SELECT oud, nieuw FROM aanbieder_wijzigingen WHERE aanbieder = ? AND criterium = ? ORDER BY at, id").all(aanbieder, criterium) ?? []) as Pick<Wijziging, "oud" | "nieuw">[];
  return l.length > 0 && zwakker({ oud: l[0].oud, nieuw: l.at(-1)!.nieuw });
}
