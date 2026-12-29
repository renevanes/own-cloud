/** Het bewaarschema uitvoeren (uitdunnen.ts), na de dagelijkse controle en pas een dag nadat de eigenaar het koos of veranderde. */
import type { DoelRij } from "./backupdoelen.js";
import { bekend, vergeetInhoud } from "./backupkaart.js";
import { keuzes, schemaVoor } from "./backupkeuzes.js";
import { doetMee, kanRuilen, kies, type Keuze, type Schema, type Wijzigingen } from "./bewaarschema.js";
import type { ClusterService } from "./service.js";
import type { ObjectStore } from "./stores.js";
import { dunUit, naarLang, som } from "./uitdunnen.js";

export const gb = (n: number) => `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;
const DICHT = "backup_dicht";
/** Opslagplaatsen (kenmerk) waar je cloud niets mag wissen, voor zover dat gebleken is. */
export const dichtePlekken = (svc: Pick<ClusterService, "getSetting">): string[] => { try { return JSON.parse(svc.getSetting(DICHT) || "[]"); } catch { return []; } };
/** Hoeveel er aan losse wijzigingen weg gaat bij deze keuze; null = nog niet geteld. */
export const wijzigingenWeg = (k: Keuze, w: Wijzigingen | null) => (!k.tot ? { aantal: 0, bytes: 0 } : w?.tot.get(k.tot) ?? null);

/** Bleek net dat je cloud hier wel of niets mag wissen? */
export function zetDicht(svc: ClusterService, kenmerk: string, dicht: boolean) {
  const was = dichtePlekken(svc); if (was.includes(kenmerk) !== dicht) svc.setSettingRaw(DICHT, JSON.stringify(dicht ? [...was, kenmerk] : was.filter((k) => k !== kenmerk)));
}

/** Na de dagelijkse controle (backupronde.ts); `rijen` is de uitslag daarvan, en wat er staat is dan net geteld (backupkaart.ts). */
export async function dunRonde(svc: ClusterService, rijen: DoelRij[], nu = Date.now()) {
  const k = keuzes(svc); if (nu < k.vanaf || !rijen.every((r) => r.stand === "goed")) return;
  const beurt: { s: ObjectStore; schema: Schema; rij: DoelRij; bytes: number }[] = [];
  for (const rij of rijen) {
    const s = svc.stores.find((x) => x.name === rij.store), schema = s && schemaVoor(k, s.config), i = s && bekend(svc, s); if (!s || !schema?.alles || !i || !doetMee(s)) continue;
    const plan = kies(i.stukken, i.wijzigingen, schema, { nu, ruil: kanRuilen(s.config, schema) });
    if (plan.naarLang.length) try {
      const klaar = await naarLang(s, schema, plan); vergeetInhoud(svc);
      if (klaar.length) svc.event("backup.lang", `Oudere back-ups bij ${s.name} staan nu ook in de soort opslag van je schema: ${klaar.length}, samen ${gb(som(klaar))}`, "info");
    } catch (e) { console.warn(`oudere back-ups verplaatsen (${s.name}):`, (e as Error).message); }
    const bytes = som(plan.weg) + (wijzigingenWeg(plan, i.wijzigingen)?.bytes ?? 0); if (bytes) beurt.push({ s, schema, rij, bytes });
  }
  for (const { s, schema, rij: r } of beurt.sort((a, b) => b.bytes - a.bytes)) {
    const uit = await dunUit(s, schema, nu); zetDicht(svc, r.kenmerk, uit === "dicht");
    if (uit === "dicht") continue;
    vergeetInhoud(svc);
    if (uit.snapshots.length || uit.segments.length) return svc.event("backup.uitgedund", `Oude back-ups uitgedund bij ${s.name}: ${uit.snapshots.length} volledige back-ups en ${uit.segments.length} losse wijzigingen weg, samen ${gb(som(uit.snapshots) + som(uit.segments))}`, "info");
  }
}
