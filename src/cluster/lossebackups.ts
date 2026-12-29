/**
 * Losse back-ups: een volledige back-up die je zelf maakt of vasthoudt, met een reden en een einddatum. Bijvoorbeeld de stand op 31 december voor je
 * administratie, of alles van vlak voor een verhuizing. Een bewaarschema (bewaarschema.ts) raakt hem niet aan: hij staat apart in `db/los/`.
 *
 *  - De leider maakt ze op de achtergrond, en gaat verder waar een vorige leider bleef. Elke opslagplaats staat apart in `plekken`: hapert er één, dan
 *    is hij op de andere al klaar en probeert je cloud die ene later nog eens.
 *  - Op slot (object-lock) kan hij tot zijn einddatum niet weg, ook niet door iemand die in je cloud kan. Kent een opslagplaats dat niet, dan staat dat erbij.
 *  - Na de einddatum gaat hij weg. Een bestand in `db/los/` waar geen regel bij hoort laat je cloud altijd staan.
 */
import type Database from "better-sqlite3";
import { geremd, volg } from "../druk.js";
import { vergeetInhoud } from "./backupkaart.js";
import { MAP, soortNaam } from "./bewaarschema.js";
import { laagVan, type Laag } from "./lagen.js";
import { eenTegelijk, verseBackup } from "./service/opslag.js";
import type { ClusterService } from "./service.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { haalWeg, zetNeer } from "./uitdunnen.js";

const MIN = 60_000, UUR = 3600e3;
/** Zoveel losse back-ups hooguit tegelijk. Elke is een volledige kopie van de database. */
export const HOOGUIT = 50;
/** wacht = wordt gemaakt of nog eens geprobeerd; klaar; dicht = hij mag weg, maar je cloud mag hier niets weghalen; weg. */
export interface LosPlek { naam: string; stand: "wacht" | "klaar" | "dicht" | "weg"; laag?: Laag; /** Op slot tot; 0 = gevraagd, maar deze opslagplaats bevestigt het niet. */ slotTot?: number; keer?: number; na?: number; fout?: "archief" | "weg" | "stil" }
export interface Los { id: string; naam: string; reden: string; door: number | null; gevraagd: number; bron: string; bestand: string; moment: number; grootte: number; tot: number; laag: Laag; slot: boolean; weg: number; plekken: Record<string, LosPlek> }

type Rij = Omit<Los, "slot" | "plekken"> & { slot: number; plekken: string };
export function lijst(db: Database.Database): Los[] {
  try { return (db.prepare("SELECT * FROM losse_backups ORDER BY gevraagd DESC").all() as Rij[]).map((r) => ({ ...r, slot: !!r.slot, plekken: JSON.parse(r.plekken) as Los["plekken"] })); } catch { return []; } // nog geen tabel
}
const bewaar = (svc: ClusterService, r: Los) => svc.db!.prepare("UPDATE losse_backups SET bestand = ?, moment = ?, grootte = ?, plekken = ? WHERE id = ?").run(r.bestand, r.moment, r.grootte, JSON.stringify(r.plekken), r.id);
export const doel = (bestand: string) => `${MAP.los}${bestand}.snap`;
/** Mag weg: verlopen, of iemand haalde hem weg. */
export const magWeg = (r: Pick<Los, "tot" | "weg">, nu = Date.now()) => !!r.weg || (r.tot > 0 && r.tot <= nu);
/** Hoort een bestand dat er van `van` (0 = altijd al) tot `weg` was bij een losse back-up die er nog is? Dan mag het nog niet uit de back-up: iemand hield die stand met opzet vast. */
export const losHoudtVast = (db: Database.Database, van: number, weg: number, nu = Date.now()) => lijst(db).some((r) => !magWeg(r, nu) && (r.moment || r.gevraagd) >= van && (r.moment || r.gevraagd) <= weg);
/** Voor de sleutel van de eigenaar (console/backupsuitdunnen.ts): deze mogen weg en staan er nog. */
export const teWissen = (db: Database.Database, nu = Date.now()) => lijst(db).filter((r) => r.bestand && magWeg(r, nu)).map((r) => doel(r.bestand));

const opKenmerk = (svc: ClusterService, k: string) => svc.stores.find((s) => kenmerk(s.config) === k);
const later = (p: LosPlek, fout: LosPlek["fout"], nu: number): LosPlek => ({ ...p, keer: (p.keer ?? 0) + 1, na: nu + Math.min(12 * UUR, MIN * 5 ** Math.min(p.keer ?? 0, 5)), fout });

const bezig = new WeakSet<ClusterService>();
/** Op de leider, elke paar seconden (service.ts). */
export async function losRonde(svc: ClusterService, nu = Date.now()) {
  if (bezig.has(svc)) return;
  const alle = lijst(svc.db!), aanDeBeurt = (p: LosPlek) => (p.na ?? 0) <= nu, weg = alle.filter((r) => magWeg(r, nu) && Object.values(r.plekken).some((p) => p.stand !== "weg" && aanDeBeurt(p)));
  const maak = geremd("backup") ? undefined : alle.filter((r) => !magWeg(r, nu) && Object.values(r.plekken).some((p) => p.stand === "wacht" && aanDeBeurt(p))).at(-1);
  if (!weg.length && !maak) return;
  bezig.add(svc);
  try {
    for (const r of weg) await ruimOp(svc, r, nu);
    if (maak) await volg("backup", () => eenTegelijk(svc, () => breng(svc, maak, nu)));
  } finally { bezig.delete(svc); vergeetInhoud(svc); }
}

async function ruimOp(svc: ClusterService, r: Los, nu: number) {
  for (const [k, p] of Object.entries(r.plekken)) if (p.stand !== "weg" && (p.na ?? 0) <= nu) {
    const s = opKenmerk(svc, k);
    // Een opslagplaats die er niet meer bij hoort kunnen we niet bereiken. Op een eigen machine mag de cloud niets wissen: daar blijft het bestand, en houden we het niet meer bij.
    if (!s || !r.bestand || s.config.eigen) p.stand = "weg";
    else try { const ok = await haalWeg(s, [doel(r.bestand)]); r.plekken[k] = ok ? { naam: p.naam, stand: "weg" } : { ...p, stand: "dicht", na: nu + 24 * UUR }; } catch { r.plekken[k] = later(p, "stil", nu); }
  }
  if (Object.values(r.plekken).some((p) => p.stand !== "weg")) return void bewaar(svc, r);
  svc.db!.prepare("DELETE FROM losse_backups WHERE id = ?").run(r.id);
  svc.event("backup.los", r.weg ? "Een losse back-up is weggehaald, zoals gevraagd" : "Een losse back-up is over zijn einddatum en is weggehaald", "info");
}

/** Waar deze back-up al staat: in deze opslagplaats zelf, en anders in een andere. */
async function bronVan(svc: ClusterService, bestand: string, eerst: ObjectStore) {
  for (const s of [eerst, ...svc.stores.filter((x) => x !== eerst)]) for (const map of [MAP.los, MAP.nieuw, MAP.lang]) {
    if (s === eerst && map === MAP.los) continue; // daar moet hij juist komen
    const o = (await s.list(`${map}${bestand}.snap`).catch(() => []))[0]; if (o && laagVan(o.klasse) !== "archief") return { store: s, key: o.key, size: o.size };
  }
  return null;
}

async function breng(svc: ClusterService, r: Los, nu: number) {
  const open = Object.entries(r.plekken).filter(([, p]) => p.stand === "wacht" && (p.na ?? 0) <= nu);
  const klaar = async (k: string, s: ObjectStore, size: number) => {
    const o = (await s.list(doel(r.bestand))).find((x) => x.key === doel(r.bestand)); if (o?.size !== size) throw new Error(`${s.name}: de losse back-up staat er niet goed`);
    const slot = r.slot ? await s.slotVan?.(o.key).catch(() => null) : null;
    r.grootte = size; r.plekken[k] = { naam: s.name, stand: "klaar", laag: laagVan(o.klasse), ...(r.slot ? { slotTot: slot ?? 0 } : {}) }; bewaar(svc, r);
  };
  /** Met het slot; weigert deze opslagplaats dat, dan zonder. */
  const zet = async (s: ObjectStore, doe: (o: { klasse?: string; slotTot?: number }) => Promise<unknown>) => {
    const klasse = soortNaam(s.config, r.laag); if (!r.slot) return doe({ klasse });
    try { await doe({ klasse, slotTot: r.tot }); } catch (e) { if (e instanceof InArchief || !/→ (400|403|405|409|501)/.test((e as Error).message)) throw e; await doe({ klasse }); }
  };
  const mis = (k: string, e: unknown) => { r.plekken[k] = later(r.plekken[k], e instanceof InArchief ? "archief" : "stil", nu); bewaar(svc, r); console.warn("losse back-up:", (e as Error).message); };

  if (!r.bestand && r.bron) { r.bestand = r.bron; r.moment = Number(r.bron.split("-")[2]); bewaar(svc, r); }
  if (r.bestand) {
    const zonder: string[] = [];
    for (const [k] of open) {
      const s = opKenmerk(svc, k); if (!s) { r.plekken[k].stand = "weg"; bewaar(svc, r); continue; }
      try { const b = await bronVan(svc, r.bestand, s); if (!b) { zonder.push(k); continue; } await zet(s, (o) => zetNeer(b.store, b.key, s, doel(r.bestand), b.size, o)); await klaar(k, s, b.size); } catch (e) { mis(k, e); }
    }
    if (!zonder.length) return melden(svc, r);
    if (r.bron || Object.values(r.plekken).some((p) => p.stand === "klaar")) { for (const k of zonder) r.plekken[k] = later(r.plekken[k], r.bron ? "weg" : "stil", nu); return void bewaar(svc, r); }
    r.bestand = ""; // de vorige leider kwam niet ver genoeg: opnieuw beginnen
  }
  await verseBackup(svc, async (snap) => {
    r.bestand = snap.key.slice(MAP.nieuw.length, -5); r.moment = Number(r.bestand.split("-")[2]); bewaar(svc, r);
    for (const [k] of open) { const s = opKenmerk(svc, k); if (!s) { r.plekken[k].stand = "weg"; continue; } try { await zet(s, (o) => s.put(doel(r.bestand), snap.open(), snap.size, o.klasse, o.slotTot)); await klaar(k, s, snap.size); } catch (e) { mis(k, e); } }
  });
  melden(svc, r);
}
function melden(svc: ClusterService, r: Los) {
  const n = Object.values(r.plekken).filter((p) => p.stand === "klaar").length;
  if (n) svc.event("backup.los", `Een losse back-up staat klaar in ${n === 1 ? "1 opslagplaats" : `${n} opslagplaatsen`}`, "info");
}
