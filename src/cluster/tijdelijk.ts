/**
 * Servers die er maar even zijn: de extra server bij een update (extraserver.ts), die van de oefening (oefening/regie.ts) en dubbele servers bij een verhuizing (dubbel.ts). In een schatting
 * van een hele maand zou zo'n server veel te zwaar tellen, dus hier staat wat ze echt kostten.
 */
import type { ClusterService } from "./service.js";

const INST = "cost_tijdelijk", DAG = 86400_000;
export interface Tijdelijk { at: number; aanbieder: string; wat: "update" | "oefening" | "verhuizing"; bedrag: number }
const lees = (svc: Pick<ClusterService, "getSetting">): Tijdelijk[] => { try { return JSON.parse(svc.getSetting(INST) || "[]") as Tijdelijk[]; } catch { return []; } };

/** Wat ze de afgelopen 30 dagen kostten. */
export const tijdelijkeKosten = (svc: Pick<ClusterService, "getSetting">, nu = Date.now()) => lees(svc).filter((t) => nu - t.at < 30 * DAG);
export function noteerTijdelijk(svc: ClusterService, t: Tijdelijk) {
  if (t.bedrag > 0) svc.setSettingRaw(INST, JSON.stringify([...tijdelijkeKosten(svc, t.at), t]));
}
