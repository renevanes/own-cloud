/**
 * Beheer maakt zelf een opslagplaats bij je aanbieder (../cluster/opslagmaken.ts), op je telefoon of computer. De sterke sleutel gaat dus nooit langs je
 * cloud; die krijgt alleen de beperkte sleutel die eruit komt. Het duurt van een halve minuut tot een halfuur en loopt door als je naar een ander scherm
 * gaat. Sluit je Beheer, dan stopt het; begin je opnieuw, dan gaat het verder met wat er al stond.
 */
import type { ProviderAdapter } from "../cluster/adapters/types.js";
import { maakOpslag, wensVoor } from "../cluster/opslagmaken.js";
import type { StoreConfig } from "../cluster/stores.js";
import { doorgaan } from "./bezig.js";
import type { AdminConfig } from "./vault.js";

export interface Bezig { aanbieder: string; naam: string; plek: string; sinds: number; fout?: string; klaar?: boolean }
let nu: Bezig | null = null;
export const stand = () => nu;
export const vergeet = () => { if (nu?.fout || nu?.klaar) nu = null; };

/** Begint, en komt meteen terug. `erbij` zet de opslag in de kluis, en stuurt hem naar je cloud als die draait. */
export function begin(c: AdminConfig, a: ProviderAdapter, plek: string, werk: boolean, velden: Record<string, string>, erbij: (s: StoreConfig) => void, wachtMs?: number): Promise<void> {
  if (nu && !nu.fout && !nu.klaar) throw new Error("Er wordt al opslag gemaakt. Wacht tot dat klaar is.");
  const w = wensVoor(c.masterKey!, a, plek, werk);
  if (c.stores.some((s) => s.name === w.wens.naam)) throw new Error("Op deze plek heb je al zo'n opslag. Kies een andere locatie.");
  const b: Bezig = nu = { aanbieder: a.id, naam: a.name, plek: w.plek.label, sinds: Date.now() };
  return doorgaan(() => maakOpslag(a, velden, w.wens, { wachtMs })).then(({ store }) => {
    try { erbij(store); } catch (e) { throw new Error(`De opslag is gemaakt, maar staat nog niet in Beheer (${(e as Error).message}). Begin opnieuw, dan gaat het verder met wat er al staat.`); }
    b.klaar = true;
  }).catch((e: Error) => {
    // Wat de aanbieder terugzegt mag de sleutel niet meenemen.
    b.fout = Object.values(velden).filter((v) => v.length > 5).reduce((t, v) => t.replaceAll(v, "…"), e.message);
  });
}
