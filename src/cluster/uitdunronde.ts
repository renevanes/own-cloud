/** Oude back-ups uitdunnen (uitdunnen.ts) na de dagelijkse controle, als de eigenaar bij Regels een bewaartijd koos. */
import { backupDagen } from "../bewaren.js";
import type { DoelRij } from "./backupdoelen.js";
import type { ClusterService } from "./service.js";
import { dunUit, som } from "./uitdunnen.js";

const gb = (n: number) => `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;
const DICHT = "backup_dicht";
/** Opslagplaatsen (kenmerk) waar je cloud niets mag wissen, voor zover dat gebleken is. */
export const dichtePlekken = (svc: Pick<ClusterService, "getSetting">): string[] => { try { return JSON.parse(svc.getSetting(DICHT) || "[]"); } catch { return []; } };

/** Na de dagelijkse controle (backupronde.ts); `rijen` is de uitslag daarvan. */
export async function dunRonde(svc: ClusterService, rijen: DoelRij[], nu = Date.now()) {
  const dagen = backupDagen(); if (!dagen || !rijen.every((r) => r.stand === "goed")) return;
  const beurt = rijen.filter((r) => r.dun?.weg[dagen]?.bytes).sort((a, b) => b.dun!.weg[dagen].bytes - a.dun!.weg[dagen].bytes);
  for (const r of beurt) {
    const s = svc.stores.find((x) => x.name === r.store); if (!s) continue;
    const uit = await dunUit(s, dagen, nu), was = dichtePlekken(svc), nuDicht = [...was.filter((k) => k !== r.kenmerk), ...(uit === "dicht" ? [r.kenmerk] : [])];
    if (nuDicht.length !== was.length) svc.setSettingRaw(DICHT, JSON.stringify(nuDicht));
    if (uit === "dicht") continue;
    return svc.event("backup.uitgedund", `Oude back-ups uitgedund bij ${s.name}: ${uit.snapshots.length} volledige back-ups en ${uit.segments.length} losse wijzigingen weg, samen ${gb(som(uit.snapshots) + som(uit.segments))}`, "info");
  }
}
