/**
 * Wederverkopers: bedrijven die Eigen Cloud aan hun eigen klanten aanbieden, op deze Dienst. De Dienst levert, factureert en
 * blijft verantwoordelijk; de wederverkoper brengt klanten aan, helpt ze, en ziet alleen zijn eigen klanten.
 */
import crypto from "node:crypto";
import { type Db, type OrderRow, getOrder } from "../db.js";
import type { Ctx } from "../context.js";
import { UserError } from "../billing.js";
import { todayNl } from "../context.js";
import { getBrand } from "../brand.js";
import type { TicketRow } from "../support.js";

export interface Wederverkoper { id: string; naam: string; accent: string | null; email: string | null; telefoon: string | null; website: string | null; hulp: number; actief: number; created_at: number }

const maandNu = (now = Date.now()) => todayNl(new Date(now)).slice(0, 7);
const volgendeMaand = (m: string) => { const [j, n] = m.split("-").map(Number); return new Date(Date.UTC(j, n, 1)).toISOString().slice(0, 7); };

export const wederverkoper = (db: Db, id: string) => db.prepare("SELECT * FROM wederverkopers WHERE id = ?").get(id) as Wederverkoper | undefined;
export const alle = (db: Db) => db.prepare("SELECT * FROM wederverkopers ORDER BY naam COLLATE NOCASE").all() as Wederverkoper[];
export function nodig(db: Db, id: string) { const w = wederverkoper(db, id); if (!w) throw new UserError(404, "Deze wederverkoper bestaat niet"); return w; }
export const vanMedewerker = (db: Db, staffId: string) => db.prepare("SELECT w.* FROM wederverkoper_staff s JOIN wederverkopers w ON w.id = s.wederverkoper_id WHERE s.staff_id = ?").get(staffId) as Wederverkoper | undefined;
export const vanOrder = (db: Db, orderId: string) => db.prepare("SELECT w.* FROM wederverkoper_clouds c JOIN wederverkopers w ON w.id = c.wederverkoper_id WHERE c.order_id = ? AND c.tot IS NULL").get(orderId) as Wederverkoper | undefined;
export const vanCode = (db: Db, code: string) => db.prepare("SELECT w.* FROM wederverkoper_codes c JOIN wederverkopers w ON w.id = c.wederverkoper_id WHERE c.code = ?").get(code) as Wederverkoper | undefined;

// ───────── Gegevens ─────────

export function bewaar(db: Db, b: Record<string, unknown>, id?: string) {
  const oud = id ? nodig(db, id) : undefined;
  const tekst = (k: string, max: number, was: string | null | undefined) => (b[k] === undefined ? was ?? null : String(b[k] ?? "").trim().slice(0, max) || null);
  const naam = tekst("naam", 80, oud?.naam), accent = tekst("accent", 7, oud?.accent)?.toLowerCase() ?? null, email = tekst("email", 254, oud?.email), telefoon = tekst("telefoon", 40, oud?.telefoon), website = tekst("website", 500, oud?.website);
  if (!naam) throw new UserError(400, "Vul de naam van het bedrijf in");
  if (accent && !/^#[0-9a-f]{6}$/.test(accent)) throw new UserError(400, "Kies de accentkleur als #rrggbb, bijvoorbeeld #0c6b4e");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError(400, "Het e-mailadres voor contact klopt niet");
  if (telefoon && !/^[+0-9 ()-]{6,40}$/.test(telefoon)) throw new UserError(400, "Het telefoonnummer klopt niet");
  if (website && !/^https:\/\/[^\s<>"']{3,490}$/.test(website)) throw new UserError(400, "De website begint met https://");
  if (db.prepare("SELECT 1 FROM wederverkopers WHERE naam = ? COLLATE NOCASE AND id <> ?").get(naam, id ?? "")) throw new UserError(409, "Er is al een wederverkoper met deze naam");
  const aan = (k: string, was: number) => (b[k] === undefined ? was : b[k] === true ? 1 : 0);
  const procent = b.aandeel === undefined ? undefined : Number(String(b.aandeel).trim().replace(",", ".") || NaN);
  if (procent !== undefined && !(procent >= 0 && procent <= 100)) throw new UserError(400, "Het aandeel is een percentage van 0 tot en met 100");
  const nieuw = id ?? crypto.randomBytes(6).toString("hex");
  db.transaction(() => {
    db.prepare(`INSERT INTO wederverkopers (id, naam, accent, email, telefoon, website, hulp, actief, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, accent = excluded.accent, email = excluded.email, telefoon = excluded.telefoon, website = excluded.website, hulp = excluded.hulp, actief = excluded.actief`)
      .run(nieuw, naam, accent, email, telefoon, website, aan("hulp", oud?.hulp ?? 1), aan("actief", oud?.actief ?? 1), oud?.created_at ?? Date.now());
    // Een nieuw percentage geldt vanaf de volgende maand: wat al verdiend is, verandert niet meer.
    const over = !oud || b.overVergoeding === true ? "vergoeding" : aandeelIn(db, nieuw, "9999-12").over;
    if (procent !== undefined) db.prepare("INSERT INTO wederverkoper_aandeel (wederverkoper_id, vanaf, procent, over) VALUES (?, ?, ?, ?) ON CONFLICT(wederverkoper_id, vanaf) DO UPDATE SET procent = excluded.procent, over = excluded.over")
      .run(nieuw, oud ? volgendeMaand(maandNu()) : maandNu(), Math.round(procent * 100) / 100, over);
  })();
  return nodig(db, nieuw);
}

/** Waarover een aandeel gaat: wat de Dienst overhoudt na btw en geschatte kosten, of (oude afspraken) alles wat klanten betalen. */
export type Over = "vergoeding" | "omzet";
/** De afspraak in een maand (JJJJ-MM). */
export const aandeelIn = (db: Db, id: string, maand: string) => (db.prepare("SELECT procent, over FROM wederverkoper_aandeel WHERE wederverkoper_id = ? AND vanaf <= ? ORDER BY vanaf DESC LIMIT 1").get(id, maand) as { procent: number; over: Over } | undefined) ?? { procent: 0, over: "vergoeding" as Over };

export function kaart(db: Db, w: Wederverkoper) {
  const nu = aandeelIn(db, w.id, maandNu()), straks = aandeelIn(db, w.id, "9999-12");
  return {
    id: w.id, naam: w.naam, accent: w.accent, email: w.email, telefoon: w.telefoon, website: w.website, hulp: !!w.hulp, actief: !!w.actief,
    aandeel: nu.procent, over: nu.over, ...(straks.procent !== nu.procent || straks.over !== nu.over ? { aandeelStraks: straks.procent, overStraks: straks.over } : {}),
    clouds: orderIds(db, w.id).length, medewerkers: (db.prepare("SELECT COUNT(*) AS n FROM wederverkoper_staff WHERE wederverkoper_id = ?").get(w.id) as { n: number }).n,
  };
}

// ───────── Welke clouds horen bij wie ─────────

export const orderIds = (db: Db, id: string) => (db.prepare("SELECT order_id FROM wederverkoper_clouds WHERE wederverkoper_id = ? AND tot IS NULL").all(id) as { order_id: string }[]).map((r) => r.order_id);

export function koppel(db: Db, orderId: string, id: string | null, now = Date.now()) {
  if (!getOrder(db, orderId)) throw new UserError(404, "Deze bestelling bestaat niet");
  if (id) nodig(db, id);
  if ((vanOrder(db, orderId)?.id ?? null) === id) return;
  db.transaction(() => {
    db.prepare("UPDATE wederverkoper_clouds SET tot = ? WHERE order_id = ? AND tot IS NULL").run(now, orderId);
    if (id) db.prepare("INSERT INTO wederverkoper_clouds (order_id, wederverkoper_id, vanaf) VALUES (?, ?, ?)").run(orderId, id, now);
  })();
}

/** Bij een bestelling met een code van een wederverkoper hoort de nieuwe klant meteen bij hem. */
export function koppelViaCode(db: Db, orderId: string, code: string | null) {
  const w = code ? vanCode(db, code) : undefined;
  if (w) koppel(db, orderId, w.id);
}

/** Zijn eigen bestelling, of 404 (ook als hij wel bestaat maar van een ander is: dan is dat niet te merken). */
export function eigenOrder(db: Db, w: Wederverkoper, orderId: string): OrderRow {
  const o = getOrder(db, orderId);
  if (!o || vanOrder(db, o.id)?.id !== w.id) throw new UserError(404, "Deze klant bestaat niet");
  return o;
}

// ───────── Hulpvragen ─────────

/** Van welke wederverkoper een hulpvraag is. Zonder bestelling erbij alleen als alle clouds van die klant bij dezelfde horen. */
export function vanVraag(db: Db, t: Pick<TicketRow, "customer_id" | "order_id">): Wederverkoper | undefined {
  if (t.order_id) return vanOrder(db, t.order_id);
  return vanKlant(db, t.customer_id);
}
export function vanKlant(db: Db, customerId: string): Wederverkoper | undefined {
  const rijen = db.prepare(`SELECT DISTINCT c.wederverkoper_id AS id FROM orders o LEFT JOIN wederverkoper_clouds c ON c.order_id = o.id AND c.tot IS NULL
    WHERE o.customer_id = ? AND o.status NOT IN ('awaiting_payment', 'failed')`).all(customerId) as { id: string | null }[];
  return rijen.length === 1 && rijen[0].id ? wederverkoper(db, rijen[0].id) : undefined;
}
export const doorgezet = (db: Db, ticketId: string) => !!db.prepare("SELECT 1 FROM wederverkoper_doorgezet WHERE ticket_id = ?").get(ticketId);
export function zetDoor(db: Db, ticketId: string) { db.prepare("INSERT OR IGNORE INTO wederverkoper_doorgezet (ticket_id, at) VALUES (?, ?)").run(ticketId, Date.now()); }

/** Wie er als eerste helpt: de wederverkoper, zolang hij actief is, zelf helpt en de vraag niet doorzette. */
export function helper(db: Db, t: Pick<TicketRow, "id" | "customer_id" | "order_id">): Wederverkoper | undefined {
  const w = vanVraag(db, t);
  return w?.actief && w.hulp && !doorgezet(db, t.id) ? w : undefined;
}
export const postbus = (db: Db, w: Wederverkoper) => (db.prepare("SELECT s.email FROM wederverkoper_staff x JOIN staff s ON s.id = x.staff_id WHERE x.wederverkoper_id = ?").all(w.id) as { email: string }[]).map((r) => r.email);

// ───────── Wat de klant ziet ─────────

/** De naam onder een antwoord. Een medewerker van een wederverkoper antwoordt namens zijn eigen bedrijf. */
export const naamVan = (ctx: Ctx, staffId: string | null) => (staffId ? vanMedewerker(ctx.db, staffId)?.naam : undefined) ?? getBrand(ctx).name;

/**
 * De huisstijl bij een uitnodiging van een wederverkoper: zijn naam, kleur en contact. De voorwaarden blijven die van de
 * Dienst, want daarmee sluit de klant de overeenkomst; `leverancier` zegt wie dat is.
 */
export function merkVoor(ctx: Ctx, w: Wederverkoper | undefined): ReturnType<typeof getBrand> & { leverancier?: string } {
  const b = getBrand(ctx);
  if (!w?.actief) return b;
  return { ...b, name: w.naam, accentColor: w.accent ?? b.accentColor, contact: { email: w.email, phone: w.telefoon, website: w.website }, logoUrl: null, leverancier: b.name };
}
/** Wie een klant als eerste kan bellen of mailen, of null als dat gewoon de Dienst is. */
export function contactVoor(db: Db, customerId: string) {
  const w = vanKlant(db, customerId);
  return w?.actief && w.hulp ? { naam: w.naam, email: w.email, telefoon: w.telefoon } : null;
}
