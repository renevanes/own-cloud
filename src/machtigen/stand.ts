/**
 * Wie mag er namens een ander mailen of zijn agenda bijhouden? Alleen lezen; geven en stoppen staat in index.ts.
 *
 * Dit is de poort: elk verzoek over de mail van een ander komt hierlangs, en wat hier niet bij staat mag niet. Regels, handtekening,
 * afwezigheid, concepten en voorgoed verwijderen blijven dus altijd van de persoon zelf.
 */
import { db } from "../db.js";

export type Mailrecht = "nee" | "sturen" | "lezen";
export interface Machtiging { gever: number; wie: number; mail: Mailrecht; zichtbaar: boolean; agendas: number[]; tot: number | null; sinds: number }
/** Gevuld door index.ts: mag dit volgens de regels van de cloud nog, en is geen van beiden een kind? */
export const regel = { mag: (_gever: number, _wie: number): boolean => true };

interface Rij { user_id: number; wie: number; mail: Mailrecht; zichtbaar: number; agendas: string; tot: number | null; sinds: number }
const lees = (r: Rij): Machtiging => ({ gever: r.user_id, wie: r.wie, mail: r.mail, zichtbaar: !!r.zichtbaar, agendas: JSON.parse(r.agendas), tot: r.tot, sinds: r.sinds });
export const machtigingen = (o: { gever?: number; wie?: number } = {}) => (db.prepare("SELECT * FROM machtigingen WHERE (@gever IS NULL OR user_id = @gever) AND (@wie IS NULL OR wie = @wie) ORDER BY sinds, user_id, wie")
  .all({ gever: o.gever ?? null, wie: o.wie ?? null }) as Rij[]).map(lees);
export const geldig = (m: Machtiging, nu = Date.now()) => (!m.tot || m.tot > nu) && regel.mag(m.gever, m.wie);
/** Wat `wie` nu namens `gever` mag, of null. Een voorbije einddatum telt meteen. */
export function machtiging(gever: number, wie: number, nu = Date.now()): Machtiging | null {
  const r = db.prepare("SELECT * FROM machtigingen WHERE user_id = ? AND wie = ?").get(gever, wie) as Rij | undefined, m = r && lees(r);
  return m && geldig(m, nu) ? m : null;
}

const U = "[0-9a-f-]{36}", pad = (s: string) => new RegExp(`^/api/mail/${s}$`);
type Regel = [methode: string, pad: RegExp];
/** Een bericht schrijven, en kijken wat er met je eigen berichten gebeurde (src/mail/outbox.ts laat alleen die zien). */
const STUREN: Regel[] = [["GET", pad("prefs")], ["POST", pad("(send|later)")], ["GET", pad("outbox")], ["DELETE", pad(`outbox/${U}`)], ["POST", pad(`outbox/${U}/(concept|retry|resolve)`)]];
/** De mail lezen en opruimen. */
const LEZEN: Regel[] = [...STUREN, ["GET", pad("(folders|messages)")], ["POST", pad("(bulk|labels)")], ["GET", pad("messages/\\d{1,15}(/(bekijk|raw|recipients))?")], ["PATCH", pad("messages/\\d{1,15}")], ["DELETE", pad("messages/\\d{1,15}")],
  ["POST", pad("messages/\\d{1,15}/(spam|snooze|invite)")], ["GET", pad("attachments/\\d{1,15}(/bekijk/.*)?")], ["POST", pad("attachments/\\d{1,15}/bewaar")]];
/** Mag dit verzoek over het postvak van `gever`? */
export function magVerzoek(gever: number, wie: number, methode: string, adres: string): boolean {
  const m = machtiging(gever, wie), als = methode === "HEAD" ? "GET" : methode;
  return !!m && m.mail !== "nee" && (m.mail === "lezen" ? LEZEN : STUREN).some(([doe, p]) => doe === als && p.test(adres));
}
