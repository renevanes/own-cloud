/** De lijst van losse back-ups (lossebackups.ts), en wat ze vasthouden. Los van het maken ervan, zodat ook wie opruimt het kan vragen. */
import type Database from "better-sqlite3";
import { wegDagen } from "../bewaren.js";
import type { Laag } from "./lagen.js";
import type { Weggooikeuze } from "./weggegooid.js";

/** wacht = wordt gemaakt of nog eens geprobeerd; klaar; dicht = hij mag weg, maar je cloud mag hier niets weghalen; weg. */
export interface LosPlek { naam: string; stand: "wacht" | "klaar" | "dicht" | "weg"; laag?: Laag; /** Op slot tot; 0 = gevraagd, maar deze opslagplaats bevestigt het niet. */ slotTot?: number; keer?: number; na?: number; fout?: "archief" | "weg" | "stil" }
export interface Los { id: string; naam: string; reden: string; door: number | null; gevraagd: number; bron: string; bestand: string; moment: number; grootte: number; tot: number; laag: Laag; slot: boolean; weg: number; plekken: Record<string, LosPlek> }

type Rij = Omit<Los, "slot" | "plekken"> & { slot: number; plekken: string };
export function lijst(db: Database.Database): Los[] {
  try { return (db.prepare("SELECT * FROM losse_backups ORDER BY gevraagd DESC").all() as Rij[]).map((r) => ({ ...r, slot: !!r.slot, plekken: JSON.parse(r.plekken) as Los["plekken"] })); } catch { return []; } // nog geen tabel
}
/** Mag weg: verlopen, of iemand haalde hem weg. */
export const magWeg = (r: Pick<Los, "tot" | "weg">, nu = Date.now()) => !!r.weg || (r.tot > 0 && r.tot <= nu);
/** Wat losse back-ups vasthouden: `op` = de momenten, `sinds` = wanneer er voor het laatst een oudere back-up vastgezet werd. Eén keer lezen, en dan voor elk bestand `vast` vragen. Is de lijst niet te lezen, dan een fout: wie wil opruimen moet dan wachten. */
export function vastgehouden(db: Database.Database, nu = Date.now()) {
  const er = (db.prepare("SELECT moment, gevraagd, bron, tot, weg FROM losse_backups").all() as Pick<Los, "moment" | "gevraagd" | "bron" | "tot" | "weg">[]).filter((r) => !magWeg(r, nu)), op = er.map((r) => r.moment || r.gevraagd);
  return { op, sinds: Math.max(0, ...er.filter((r) => r.bron).map((r) => r.gevraagd)), vast: (van: number, weg: number) => op.some((t) => t >= van && t <= weg) };
}
/** Hoe lang wat je weggooide in je back-ups blijft, voor de sleutel van de eigenaar (console/weggegooidwissen.ts). */
export function weggooikeuze(db: Database.Database): Weggooikeuze { try { return { dagen: wegDagen(), vanaf: vastgehouden(db).sinds }; } catch { return { dagen: 0, vanaf: 0 }; } } // dan gaat er niets weg
/** Hoort een bestand dat er van `van` (0 = altijd al) tot `weg` was bij een losse back-up die er nog is? Dan mag het nog niet uit de back-up: iemand hield die stand met opzet vast. */
export const losHoudtVast = (db: Database.Database, van: number, weg: number, nu = Date.now()) => vastgehouden(db, nu).vast(van, weg);
