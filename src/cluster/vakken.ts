/** De bestanden zijn op hun naam verdeeld over vaste vakken. Per opslagplaats staat hier wanneer elk vak voor het laatst helemaal goed was (backupheel.ts). */
import crypto from "node:crypto";
import type Database from "better-sqlite3";

export const VAKKEN = 360;
export const vakVan = (rel: string) => crypto.createHash("sha256").update(rel).digest().readUInt32BE(0) % VAKKEN;

/** Waar lezen geld kost kijkt je cloud minder vaak na (backupheel.ts). Dat houdt hij apart bij, onder deze naam. */
export const duurVak = (kenmerk: string) => `${kenmerk}#ophalen`;

/** Wanneer elk vak voor het laatst goed was; 0 = nog nooit. `sinds`: toen begon de laatste volledige proef die lukte. */
export function vakTijden(db: Database.Database, k: string, sinds: number | null): number[] {
  const uit = new Array<number>(VAKKEN).fill(sinds ?? 0);
  for (const r of db.prepare("SELECT vak, at FROM backup_vakken WHERE opslag = ?").all(k) as { vak: number; at: number }[]) if (r.vak < VAKKEN && r.at > uit[r.vak]) uit[r.vak] = r.at;
  return uit;
}
