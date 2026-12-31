/**
 * Wat een server vóór het terughalen aan kopieën las (noodherstel.ts). Er is dan nog geen database en de cloud ligt stil, dus dit staat in een bestand op de
 * server zelf. Zo leest hij na een herstart niet alles opnieuw, en kost lezen hooguit ongeveer € 1 per dag aan verkeer. Een schijf die te vol is om dit te
 * bewaren houdt niets tegen: dan telt wat er in het geheugen staat.
 */
import fs from "node:fs";
import path from "node:path";
import { aanbieder } from "./lagen.js";
import type { StoreConfig } from "./stores.js";
import { vastVerkeer } from "./tarieven.js";

const DAG = 864e5, file = (map: string) => path.join(map, "nood-gelezen.json");
/** Euro per dag, gerekend met de prijs voor verkeer zonder wat er gratis is. Eén bestand mag altijd, ook als dat meer kost. */
export const LEES_EURO = 1;
/** Euro per GB als we de prijs van een aanbieder niet weten. */
const ONBEKEND = 0.1;
/** Een goede of kapotte kopie blijft zo lang bekend. Verandert hij in de opslag, dan leest de server hem opnieuw. */
const WEET = 7 * DAG;
interface Boek { at: number; euro: number; gestopt?: boolean; kopie: Record<string, { goed: boolean; tot: number }> }

const boeken = new Map<string, Boek>();
export const leesprijs = (s: StoreConfig) => (s.eigen || s.type === "fs" ? 0 : vastVerkeer("opslag", aanbieder(s) ?? "")?.gb ?? ONBEKEND);

export function leesboek(map: string, nu = Date.now) {
  let b = boeken.get(map);
  if (!b) {
    try { b = JSON.parse(fs.readFileSync(file(map), "utf8")) as Boek; } catch { /* nog niets gelezen */ }
    if (!b || typeof b.at !== "number" || typeof b.euro !== "number" || typeof b.kopie !== "object" || !b.kopie) b = { at: 0, euro: 0, kopie: {} };
    boeken.set(map, b);
  }
  const boek = b; let op = 0;
  const bewaar = () => { op = nu(); try { fs.writeFileSync(`${file(map)}.tmp`, JSON.stringify(boek), { mode: 0o600 }); fs.renameSync(`${file(map)}.tmp`, file(map)); } catch { /* de schijf is vol */ } };
  return {
    /** Alles staat op de schijf. */ bewaar,
    /** Wat we van deze kopie weten; undefined = nog niet gelezen. */
    weet: (kopie: string) => { const k = boek.kopie[kopie]; return k && k.tot > nu() ? k.goed : undefined; },
    /** Mag er vandaag nog zoveel gelezen worden? */
    mag(prijs: number, bytes: number) {
      if (nu() - boek.at >= DAG) { boek.at = nu(); boek.euro = 0; delete boek.gestopt; for (const [k, v] of Object.entries(boek.kopie)) if (v.tot <= nu()) delete boek.kopie[k]; }
      if (!prijs || !boek.euro || boek.euro + (prijs * bytes) / 1e9 <= LEES_EURO) return true;
      if (!boek.gestopt) { boek.gestopt = true; bewaar(); console.warn("De server heeft vandaag genoeg kopieën gelezen om ruimte te maken. Morgen gaat hij verder met de rest."); }
      return false;
    },
    /** `goed` weglaten: er kwam geen antwoord, dus we weten nog niets van deze kopie. */
    gelezen(kopie: string, prijs: number, bytes: number, goed?: boolean) {
      boek.euro += (prijs * bytes) / 1e9;
      if (goed !== undefined) boek.kopie[kopie] = { goed, tot: nu() + WEET };
      if (nu() - op > 5000) bewaar(); // het kunnen er duizenden zijn
    },
  };
}
export type Leesboek = ReturnType<typeof leesboek>;
/** Alleen voor proeven: zoals na een herstart. */
export const vergeetLeesboek = () => boeken.clear();
