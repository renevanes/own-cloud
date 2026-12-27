/** Wat iemand koos bij Papieren. Eén regel per persoon; wat er niet in staat heeft de waarde hieronder. */
import { db, getSetting, setSetting } from "../db.js";
import { dagHier } from "../dag.js";
import { dagenErbij } from "./termijn.js";

export const DEEL = "papieren", PAPIEREN_FEATURE = "papieren-v1";
export const INDELINGEN = ["soort-afzender", "soort", "afzender", "jaar"] as const, WAAR = ["vandaag", "taken", "beide", "nergens"] as const;
export interface Keuzes {
  /** Elke scan in Bestanden, bijlagen in je mail vanaf een dag, en ook alles wat al in Bestanden staat. */
  scans: boolean; mail: boolean; vanaf: string; alles: boolean;
  /** Na het nakijken naar de map Papieren, hoe die is ingedeeld, en of het bestand een duidelijke naam krijgt. */
  opbergen: boolean; indeling: (typeof INDELINGEN)[number]; hernoem: boolean;
  /** Hoeveel dagen van tevoren het onder je aandacht komt, en waar. */
  vooraf: number; waar: (typeof WAAR)[number];
}
const sleutel = (me: number) => `papieren:${me}`;
export function keuzesVan(me: number): Keuzes {
  let k: Partial<Keuzes> = {}; try { k = JSON.parse(getSetting(sleutel(me)) || "{}"); } catch { /* onleesbaar: dan de standaard */ }
  return { scans: true, mail: true, vanaf: dagenErbij(dagHier(), -365), alles: false, opbergen: true, indeling: "soort-afzender", hernoem: true, vooraf: 30, waar: "vandaag", ...k };
}
export function zetKeuzes(me: number, k: Partial<Keuzes>): Keuzes {
  // De begindag ligt vast vanaf de eerste keuze: anders schuift hij elke dag een dag op.
  setSetting(sleutel(me), JSON.stringify({ ...keuzesVan(me), ...k })); return keuzesVan(me);
}
const mapBereik = (me: number) => [`papieren-map:${me}:`, `papieren-map:${me}:a`];
const mapSleutel = (me: number, omgeving: number) => `papieren-map:${me}:${omgeving}`;
export const mapNummer = (me: number, omgeving: number) => Number(getSetting(mapSleutel(me, omgeving))) || null;
export const zetMapNummer = (me: number, omgeving: number, map: number) => setSetting(mapSleutel(me, omgeving), String(map));
export const mapNummers = (me: number) => (db.prepare("SELECT value FROM settings WHERE key >= ? AND key < ?").pluck().all(...mapBereik(me)) as string[]).map(Number);
export const wisKeuzes = (me: number) => { db.prepare("DELETE FROM settings WHERE key = ? OR (key >= ? AND key < ?)").run(sleutel(me), ...mapBereik(me)); };
