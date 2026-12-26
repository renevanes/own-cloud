import type { FastifyInstance } from "fastify";
import { persoon, requireAuth } from "../auth.js";
import { contactAccessSql } from "../contacten/boeken.js";
import { db, getSetting, setSetting } from "../db.js";

/**
 * Hoe Mail zich gedraagt, door iedereen zelf te kiezen: wat openen, vegen, beantwoorden en versturen doet. De eerste waarde is de
 * standaard en dus hoe het zonder keuze werkt. Het scherm staat in web/features/mailgedrag.js. Een keuze hoort bij de mens, niet bij
 * het postvak: in een gedeeld postvak werkt Mail voor jou zoals jij het koos.
 */
const VEGEN = ["archive", "trash", "gelezen", "ster", "later", "niets"];
const TIJD = { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" };
export const KEUZES = {
  gelezen: ["meteen", "3", "10", "zelf"], afbeeldingen: ["vragen", "contacten", "altijd"], weergave: ["opmaak", "tekst"], daarna: ["lijst", "volgende"],
  rechts: VEGEN, links: ["trash", ...VEGEN.filter((v) => v !== "trash")], voorbeeld: ["ja", "nee"], regels: ["ruim", "compact"], aantal: ["50", "25", "100"],
  ongedaan: ["10", "0", "5", "20", "30"], antwoord: ["afzender", "allen"], citaat: ["ja", "nee"], handtekening: ["altijd", "nieuw"], beantwoord: ["laten", "archive"],
  bijlage: ["nee", "ja"], bevestig: ["nee", "ja"],
} as const;
type Naam = keyof typeof KEUZES | "ochtend" | "avond";
export type Mailgedrag = Record<Naam, string>;
export const STANDAARD = { ...Object.fromEntries(Object.entries(KEUZES).map(([k, v]) => [k, v[0]])), ochtend: "08:00", avond: "18:00" } as Mailgedrag;

const sleutel = (userId: number) => `mailgedrag:${userId}`;
/** Alleen wat iemand zelf koos. */
function eigen(userId: number): Partial<Mailgedrag> { try { return JSON.parse(getSetting(sleutel(userId)) || "{}"); } catch { return {}; } }
/** Voor /api/me: niets zolang iemand niets koos, dan geldt overal de standaard. */
export function mijnGedrag(userId: number) { const mailgedrag = eigen(userId); return Object.keys(mailgedrag).length ? { mailgedrag } : {}; }
export const mailgedrag = (userId: number): Mailgedrag => ({ ...STANDAARD, ...eigen(userId) });

/** Staat deze afzender in de contacten van deze persoon? */
export const isContact = (userId: number, adres: string | null) => !!adres && !!db.prepare(`SELECT 1 FROM contacts c WHERE ${contactAccessSql("c")} AND lower(email) = ?`).get(userId, userId, adres.toLowerCase());

/** Een beantwoord bericht uit de inbox halen, als deze persoon dat zo koos. Geeft terug of dat gebeurde. */
export function naAntwoord(userId: number, postvak: number, berichtId: number | undefined): boolean {
  if (!berichtId || mailgedrag(userId).beantwoord !== "archive") return false;
  return db.prepare("UPDATE messages SET folder = 'archive' WHERE id = ? AND user_id = ? AND folder = 'inbox'").run(berichtId, postvak).changes > 0;
}

const properties = { ...Object.fromEntries(Object.entries(KEUZES).map(([k, v]) => [k, { enum: [...v, null] }])), ochtend: { ...TIJD, type: ["string", "null"] }, avond: { ...TIJD, type: ["string", "null"] } };

export function gedragRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Alleen wat je meestuurt verandert; null = weer zoals standaard. */
  app.put<{ Body: Partial<Record<Naam, string | null>> }>("/api/settings/mailgedrag", { schema: { body: { type: "object", additionalProperties: false, properties } } }, async (req) => {
    const id = persoon(req), nieuw = Object.fromEntries(Object.entries({ ...eigen(id), ...req.body }).filter(([, v]) => v !== null));
    setSetting(sleutel(id), JSON.stringify(nieuw));
    return { ok: true, mailgedrag: mailgedrag(id) };
  });
}
