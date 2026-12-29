/**
 * Wat de eigenaar bij Back-ups koos: het schema voor elke opslagplaats, een ander voor één ervan, en hoe vaak er een volledige back-up komt.
 * Instelling `backup_schema`. Een keuze voor een opslagplaats staat bij zijn kenmerk: koppel je een andere met dezelfde naam, dan geldt daar weer het gewone.
 */
import { ALLES, DAG, leesSchema, type Schema } from "./bewaarschema.js";
import type { ClusterService } from "./service.js";
import { kenmerk, type StoreConfig } from "./stores.js";

const SETTING = "backup_schema";
export const UREN = [6, 12, 24, 48] as const;
/** Na een wijziging wacht je cloud eerst een dag voor hij iets weghaalt. Zo is een vergissing nog terug te draaien. */
export const BEDENKTIJD = DAG;
export interface Keuzes { standaard: Schema; eigen: Record<string, Schema>; /** Eerder haalt je cloud niets weg. */ vanaf: number; /** null = zoals het profiel van je cloud zegt. */ uren: number | null; /** Koos de eigenaar zelf iets? */ gekozen: boolean }

type Lees = Pick<ClusterService, "getSetting">;
export function keuzes(svc: Lees): Keuzes {
  let x: Partial<Record<keyof Keuzes, unknown>> = {}; try { x = JSON.parse(svc.getSetting(SETTING) || "{}") ?? {}; } catch { /* dan blijft alles staan */ }
  const standaard = leesSchema(x.standaard) ?? oudeKeuze(svc);
  return {
    standaard: standaard ?? ALLES, eigen: Object.fromEntries(Object.entries((x.eigen ?? {}) as Record<string, unknown>).flatMap(([k, s]) => { const g = leesSchema(s); return g ? [[k, g]] : []; })),
    vanaf: Number(x.vanaf) || 0, uren: UREN.find((u) => u === x.uren) ?? null, gekozen: !!standaard,
  };
}
/** In versie 1.307 tot 1.311 was dit een keuze bij Regels: alles van zoveel dagen, en daarna één per maand. */
function oudeKeuze(svc: Lees): Schema | null {
  try { const r = JSON.parse(svc.getSetting("beleid:cloud") || "{}")["back-ups-bewaren"] as { waarde?: number } | undefined; return r?.waarde ? leesSchema({ ...ALLES, alles: r.waarde, maand: -1 }) : null; } catch { return null; }
}
export const schemaVoor = (k: Keuzes, s: StoreConfig): Schema => k.eigen[kenmerk(s)] ?? k.standaard;

type Zet = Lees & Pick<ClusterService, "setSettingRaw">;
/** `plek`: het kenmerk van één opslagplaats, of niets voor allemaal. `schema: null`: die ene doet weer mee met de rest. */
export function zetSchema(svc: Zet, schema: Schema | null, plek: string | null, nu = Date.now()) {
  const { gekozen: _, ...k } = keuzes(svc);
  if (plek) { if (schema) k.eigen[plek] = schema; else delete k.eigen[plek]; } else if (schema) k.standaard = schema;
  svc.setSettingRaw(SETTING, JSON.stringify({ ...k, vanaf: nu + BEDENKTIJD }));
}
export function zetUren(svc: Zet, uren: number | null) { const { gekozen, ...k } = keuzes(svc); svc.setSettingRaw(SETTING, JSON.stringify({ ...k, standaard: gekozen ? k.standaard : null, uren })); }
