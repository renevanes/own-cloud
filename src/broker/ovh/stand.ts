/**
 * De servers die de Dienst bij OVHcloud huurt. OVHcloud verkoopt een VPS per maand of per jaar, dus wat een klant niet meer nodig heeft gaat niet
 * weg maar wordt gewist en staat klaar voor de volgende. Deze tabel is de waarheid over wie welke server heeft.
 *
 *   kopen      de bestelling wordt geplaatst (viel de Dienst toen uit: `nakijken`, want twee keer kopen kost geld)
 *   besteld    betaald, OVHcloud levert
 *   leveren    geleverd, OVHcloud is er nog mee bezig
 *   leeg       klaar om in te richten; met `order_id` gereserveerd voor een bestelling, zonder vrij voor iedereen
 *   inrichten  het opstartscript van een cloud wordt erop gezet
 *   draait     in gebruik; `uit` is hetzelfde, maar uitgezet
 *   wissen     de gegevens van de vorige klant gaan eraf
 *   nakijken   hier moet een mens naar kijken
 *   weg        de huur is afgelopen
 */
import crypto from "node:crypto";
import type { Ctx } from "../context.js";
import { type Db, getSetting, setSetting } from "../db.js";

export type Stand = "kopen" | "besteld" | "leveren" | "leeg" | "inrichten" | "draait" | "uit" | "wissen" | "nakijken" | "weg";
export interface OvhServer {
  id: string; order_id: string | null; plek: string; formaat: string; stand: Stand;
  node: string | null; cluster: string | null; soort: string | null; script: Buffer | null;
  /** Bestelnummer, naam en dienstnummer bij OVHcloud. */
  bestelling: number | null; dienst: string | null; dienst_id: number | null;
  taak: number | null; ipv4: string | null; ipv6: string | null;
  /** Huur betaald tot, en tot wanneer hij voor een jaar vastligt (YYYY-MM-DD). */
  betaald_tot: string | null; vast_tot: string | null; opgezegd: number;
  /** In centen per maand, zonder btw. */
  prijs: number; fout: string | null; pogingen: number; volgende_at: number; sinds: number; gekeken_at: number; gemaakt_at: number;
}

export const alle = (db: Db) => db.prepare("SELECT * FROM ovh_servers WHERE stand != 'weg' ORDER BY gemaakt_at, id").all() as OvhServer[];
export const vanOrder = (db: Db, orderId: string) => db.prepare("SELECT * FROM ovh_servers WHERE order_id = ? AND stand != 'weg' ORDER BY gemaakt_at, id").all(orderId) as OvhServer[];
export const eentje = (db: Db, id: string) => db.prepare("SELECT * FROM ovh_servers WHERE id = ?").get(id) as OvhServer | undefined;

export function nieuw(db: Db, x: { order_id: string | null; plek: string; formaat: string; prijs: number }): OvhServer {
  const id = `ovh-${crypto.randomBytes(6).toString("hex")}`, nu = Date.now();
  db.prepare("INSERT INTO ovh_servers (id, order_id, plek, formaat, stand, prijs, sinds, gemaakt_at) VALUES (?, ?, ?, ?, 'kopen', ?, ?, ?)").run(id, x.order_id, x.plek, x.formaat, x.prijs, nu, nu);
  return eentje(db, id)!;
}
/** Bijwerken; een andere stand begint met een schone lei. */
export function zet(db: Db, id: string, v: Partial<Omit<OvhServer, "id">>): OvhServer {
  const alles = v.stand ? { fout: null, pogingen: 0, volgende_at: 0, sinds: Date.now(), ...v } : v, namen = Object.keys(alles);
  db.prepare(`UPDATE ovh_servers SET ${namen.map((n) => `${n} = @${n}`).join(", ")} WHERE id = @id`).run({ ...alles, id });
  return eentje(db, id)!;
}

/** Mag de Dienst kopen, en hoeveel nieuwe servers hooguit in dertig dagen? Staat uit tot de eigenaar het aanzet. */
export interface Kopen { aan: boolean; hoogstens: number }
const KOPEN = "ovh_kopen";
export const kopenVan = (ctx: Ctx): Kopen => ({ aan: false, hoogstens: 5, ...getSetting<Partial<Kopen>>(ctx.db, KOPEN) });
export const zetKopen = (ctx: Ctx, k: Kopen) => setSetting(ctx.db, KOPEN, k);
export const gekocht = (db: Db, dagen = 30) => (db.prepare("SELECT COUNT(*) AS n FROM ovh_servers WHERE gemaakt_at > ?").get(Date.now() - dagen * 86_400_000) as { n: number }).n;

/** Een vrije server die binnen een paar dagen afloopt, geven we niet meer aan een klant: opzeggen terugdraaien kan dan te laat zijn. */
export const MARGE_DAGEN = 3;
export const nogBruikbaar = (s: Pick<OvhServer, "betaald_tot" | "opgezegd">, nu = Date.now()) => !s.opgezegd || !s.betaald_tot || Date.parse(s.betaald_tot) > nu + MARGE_DAGEN * 86_400_000;
