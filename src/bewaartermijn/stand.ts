/** Van wie iemand de bewaartermijnen mag kiezen, en wat er op hem wacht. Klein gehouden: ook "Wat moet er nog" (src/doen.ts) en Compliance vragen het hier. */
import { wegDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { beheertGroep, groepenVan } from "../groepen/index.js";
import { postvakkenVan } from "../postvakken/toegang.js";
import { FEATURE, type Regel } from "./vast.js";

/** `naam` is leeg voor wat van jezelf is. */
export interface Eigenaar { id: number; naam: string; bestanden: boolean; mail: boolean }
/** Je eigen bestanden en mail, de postvakken waar je in mag en de mappen van groepen die je beheert. */
export function eigenaren(ik: number): Eigenaar[] {
  const uit = new Map<number, Eigenaar>([[ik, { id: ik, naam: "", bestanden: true, mail: true }]]);
  for (const p of postvakkenVan(ik)) uit.set(p.id, { id: p.id, naam: p.name, bestanden: false, mail: true });
  for (const g of groepenVan(ik)) if (beheertGroep(g.id, ik)) uit.set(g.id, { id: g.id, naam: g.naam, bestanden: true, mail: uit.get(g.id)?.mail ?? false });
  return [...uit.values()];
}
const kan = () => !runtime.featureMissing(FEATURE);
/** Hoeveel lijsten er klaarliggen om te bekijken. */
export function wachtOpJa(ik: number): number {
  if (!kan()) return 0;
  const tel = db.prepare("SELECT COUNT(*) FROM bewaarregels WHERE user_id = ? AND daarna = 'vraag' AND open > 0").pluck();
  return eigenaren(ik).reduce((n, e) => n + (tel.get(e.id) as number), 0);
}
/** Feiten over de hele cloud, zonder namen: hoeveel termijnen er zijn, wat er vastligt en wanneer er het laatst iets weg ging. */
export function bewaarFeiten() {
  if (!kan()) return null;
  const een = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
  return { termijnen: een("SELECT COUNT(*) FROM bewaarregels"), metLijst: een("SELECT COUNT(*) FROM bewaarregels WHERE daarna <> 'niets'"), vastDoorTermijn: een("SELECT COUNT(*) FROM bewaarregels WHERE vast > 0"),
    vastgezet: een("SELECT COUNT(*) FROM vastgezet WHERE tot >= ?", dagHier()), wacht: een("SELECT COUNT(*) FROM bewaarregels WHERE daarna = 'vraag' AND open > 0"),
    /** Zoveel dagen blijft wat weggegooid is nog in de back-ups; 0 = altijd. */ inBackups: wegDagen(),
    laatst: db.prepare("SELECT MAX(op) FROM bewaar_verslag").pluck().get() as number | null };
}
export const regelVan = (ik: number, id: string): Regel | undefined => { const r = db.prepare("SELECT * FROM bewaarregels WHERE id = ?").get(id) as Regel | undefined; return r && eigenaren(ik).some((e) => e.id === r.user_id && (r.soort === "map" ? e.bestanden : e.mail)) ? r : undefined; };
