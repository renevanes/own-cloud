/**
 * Welke DNS-records clouds via de Dienst bij deSEC zetten. Alle klanten samen mogen daar maar een beperkt aantal vragen per dag stellen, en
 * clouds van een oudere versie sturen elke tien minuten alles opnieuw. Wat er al zo staat, sturen we daarom niet nog eens (dnsdoor.ts).
 */
import crypto from "node:crypto";
import type { Db } from "./db.js";

/** Na zoveel tijd sturen we het toch nog eens, voor als iemand het bij deSEC zelf veranderde. */
const GELDIG = 7 * 86400_000;
export interface Rrset { subname: string; type: string; ttl: number; records: string[] }

export const dnsTabel = (db: Db) => db.exec("CREATE TABLE IF NOT EXISTS dns_gezien (order_id TEXT NOT NULL, sub TEXT NOT NULL, type TEXT NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (order_id, sub, type)) WITHOUT ROWID");

const hash = (r: Rrset) => crypto.createHash("sha256").update(JSON.stringify([r.ttl, [...r.records].sort()])).digest("hex");
/** Welke hiervan zijn anders dan wat er staat? */
export function nieuweRrsets(db: Db, orderId: string, lijst: Rrset[], nu = Date.now()) {
  const q = db.prepare("SELECT hash FROM dns_gezien WHERE order_id = ? AND sub = ? AND type = ? AND at > ?").pluck();
  return lijst.filter((r) => q.get(orderId, r.subname, r.type, nu - GELDIG) !== hash(r));
}
export function onthoudDns(db: Db, orderId: string, lijst: Rrset[], nu = Date.now()) {
  const q = db.prepare("INSERT INTO dns_gezien (order_id, sub, type, hash, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(order_id, sub, type) DO UPDATE SET hash = excluded.hash, at = excluded.at");
  db.transaction(() => { for (const r of lijst) q.run(orderId, r.subname, r.type, hash(r), nu); })();
}
/** We weten niet (meer) wat er staat: alles van deze bestelling, of alleen deze records. */
export function vergeetDns(db: Db, orderId: string, lijst?: Pick<Rrset, "subname" | "type">[]) {
  if (!lijst) { db.prepare("DELETE FROM dns_gezien WHERE order_id = ?").run(orderId); return; }
  const q = db.prepare("DELETE FROM dns_gezien WHERE order_id = ? AND sub = ? AND type = ?");
  for (const r of lijst) q.run(orderId, r.subname, r.type);
}
