/**
 * Wat er met iemands gegevens gebeurt als hij weggaat. Elk onderdeel meldt zich in zijn eigen bestand aan:
 *
 *   registreerVertrek({ id: "klanten", naam: "Klanten en uren", tabellen: ["klanten", "klant_uren"] });
 *
 * `tabellen` hebben een kolom user_id: bij wissen gaan de regels weg, bij overdragen krijgen ze de nieuwe eigenaar. Past dat niet,
 * geef dan `wissen` of `overdragen` mee. Beide draaien binnen één transactie: gooi een fout en er verandert niets.
 */
import type Database from "better-sqlite3";
import { db } from "../db.js";

export interface Vertrek {
  id: string;
  /** Hoe het heet bij het overdragen: "Klanten en uren". */
  naam: string;
  tabellen?: string[];
  wissen?: (userId: number) => void;
  overdragen?: (van: number, naar: number) => void;
  /** Alleen persoonlijk (een voorkeur, een sleutel): gaat nooit mee naar een ander. */
  eigen?: boolean;
}
const aangemeld = new Map<string, Vertrek>();
export function registreerVertrek(v: Vertrek) {
  if (aangemeld.has(v.id)) throw new Error(`Vertrek ${v.id} is al aangemeld`);
  for (const t of v.tabellen ?? []) if (!/^[a-z_]+$/.test(t)) throw new Error(`Tabel ${t} kan niet`);
  aangemeld.set(v.id, v);
}
export const vertrekDelen = () => [...aangemeld.values()];
/** Loopt er een vraag om de gegevens van deze persoon over te dragen (overdracht.ts)? */
export const vertrekGevraagd = (userId: number) => !!db.prepare("SELECT 1 FROM vertrek WHERE user_id=?").get(userId);
/** Wat naar een ander kan. */
export const overdraagbaar = () => vertrekDelen().filter((v) => !v.eigen && (v.tabellen?.length || v.overdragen));

const elk = (v: Vertrek, sql: (tabel: string) => string, ...waarden: unknown[]) => { for (const t of v.tabellen ?? []) (db.prepare(sql(t)) as Database.Statement).run(...waarden); };
/** Aanroepen binnen een transactie. */
export function wisAangemeld(userId: number) {
  for (const v of aangemeld.values()) { v.wissen?.(userId); elk(v, (t) => `DELETE FROM ${t} WHERE user_id = ?`, userId); }
}
/** Aanroepen binnen een transactie. Wat alleen persoonlijk is, blijft staan tot het gewist wordt. `delen`: alleen deze onderdelen. */
export function draagOver(van: number, naar: number, delen?: Set<string>) {
  for (const v of overdraagbaar()) if (!delen || delen.has(v.id)) { v.overdragen?.(van, naar); elk(v, (t) => `UPDATE ${t} SET user_id = ? WHERE user_id = ?`, naar, van); }
}
