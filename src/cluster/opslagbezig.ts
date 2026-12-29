/**
 * Opslag die je cloud op dit moment klaarzet bij een aanbieder (opslagmaken.ts). Dat duurt van een halve minuut tot een halfuur, dus het loopt door als
 * je het scherm sluit. De sterke sleutel staat alleen in het geheugen van de server die bezig is: nooit in een instelling, taak, gebeurtenis of logboek.
 * Valt die server weg, dan is de sleutel ook weg en begin je opnieuw; wat er bij de aanbieder al stond wordt dan gebruikt.
 */
import type { ProviderAdapter } from "./adapters/types.js";
import { maakOpslag, type Wens } from "./opslagmaken.js";
import type { ClusterService } from "./service.js";

const SETTING = "opslag_maken";
export interface Bezig { aanbieder: string; plek: string; doel: "backup" | "werk"; sinds: number; /** De server die het doet. */ node: string; fout?: string }
const lopend = new WeakSet<ClusterService>();
const zet = (svc: ClusterService, b: Bezig | null) => svc.setSettingRaw(SETTING, b ? JSON.stringify(b) : "");

export function bezigMet(svc: ClusterService): Bezig | null {
  let b: Bezig | null = null;
  try { b = JSON.parse(svc.getSetting(SETTING) || "null") as Bezig | null; } catch { /* onleesbaar is hetzelfde als niets */ }
  if (!b || b.fout) return b;
  const leider = svc.raft.status().leaderId, weg = b.node === svc.self.id ? !lopend.has(svc) : !!leider && leider !== b.node;
  return weg ? { ...b, fout: "Je cloud begon intussen opnieuw of wisselde van server. Er is niets gekoppeld. Begin nog een keer, dan gaat hij verder met wat er al staat." } : b;
}
export const vergeet = (svc: ClusterService) => { if (!lopend.has(svc)) zet(svc, null); };

/** Begint, en komt meteen terug. `velden` is de sterke sleutel. */
export function begin(svc: ClusterService, a: ProviderAdapter, velden: Record<string, string>, w: Wens, zegt: (e: unknown) => string, klaar: () => void, wachtMs?: number) {
  const b: Bezig = { aanbieder: a.id, plek: w.plek, doel: w.doel === "replica" ? "werk" : "backup", sinds: Date.now(), node: svc.self.id };
  lopend.add(svc); zet(svc, b);
  void (async () => {
    let fout: string | undefined;
    try {
      const { store } = await maakOpslag(a, velden, w, { wachtMs });
      await svc.linkBackup({ ...store, uitApp: true });
      klaar();
    } catch (e) {
      // Wat de aanbieder terugzegt mag de sleutel niet meenemen.
      fout = Object.values(velden).filter((v) => v.length > 5).reduce((t, v) => t.replaceAll(v, "…"), zegt(e));
    } finally { lopend.delete(svc); }
    // Leidt deze server niet meer, dan ziet de volgende vanzelf dat het is afgebroken.
    try { zet(svc, fout ? { ...b, fout } : null); if (fout) svc.event("config", `Opslag klaarzetten bij ${a.name} lukte niet`, "warn"); } catch { /* zie bezigMet */ }
  })();
}
