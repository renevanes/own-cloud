/** De lijst van losse back-ups (lossebackups.ts), en wat ze vasthouden. Los van het maken ervan, zodat ook wie opruimt het kan vragen. */
import type Database from "better-sqlite3";
import { wegDagen } from "../bewaren.js";
import type { Laag } from "./lagen.js";
import type { Weggooikeuze } from "./weggegooid.js";

/** Zo staat het in de kolom `slot`; 1 = een gewoon slot, dat de eigenaar bij de aanbieder zelf nog kan openen. */
export const VOOR_NIEMAND = 2;
/** Bestanden op slot zetten gaat in stukken. `na`: tot en met dit bestand gedaan; `later`: hier zat nog een ander slot op; `sinds`: toen begon deze keer; `vanaf`: wat er eerder in kwam is al gedaan; `rust`: eerst dan weer verder. */
export interface Mee { klaar?: boolean; na?: string; aantal: number; later: number; /** Zoveel wachtten er de vorige keer nog op hun eerste slot. */ wacht?: number; sinds: number; vanaf?: number; rust?: number; /** De stand van je cloud staat ook vast. */ stand?: boolean; /** false = de sleutel van je cloud mag hier niets op slot zetten. */ mag?: false }
/** wacht = wordt gemaakt of nog eens geprobeerd; klaar; dicht = hij mag weg, maar je cloud mag hier niets weghalen; weg. */
export interface LosPlek { naam: string; stand: "wacht" | "klaar" | "dicht" | "weg"; laag?: Laag; /** Op slot tot; 0 = gevraagd, maar deze opslagplaats bevestigt het niet. */ slotTot?: number; /** Alleen bij `voorNiemand` (langslot.ts): hoe ver de bestanden zijn die erbij horen. */ mee?: Mee; keer?: number; na?: number; fout?: "slot" | "archief" | "weg" | "stil" }
export interface Los { id: string; naam: string; reden: string; door: number | null; gevraagd: number; bron: string; bestand: string; moment: number; grootte: number; tot: number; laag: Laag; slot: boolean; /** Maakt je cloud zelf elke maand (langslot.ts): tot de einddatum kan niemand hem openen of weghalen. */ voorNiemand: boolean; weg: number; plekken: Record<string, LosPlek> }

type Rij = Omit<Los, "slot" | "voorNiemand" | "plekken"> & { slot: number; plekken: string };
export function lijst(db: Database.Database): Los[] {
  try { return (db.prepare("SELECT * FROM losse_backups ORDER BY gevraagd DESC").all() as Rij[]).map((r) => ({ ...r, slot: !!r.slot, voorNiemand: r.slot === VOOR_NIEMAND, plekken: JSON.parse(r.plekken) as Los["plekken"] })); } catch { return []; } // nog geen tabel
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
