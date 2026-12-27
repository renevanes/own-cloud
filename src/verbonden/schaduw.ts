/**
 * Wie er in een andere cloud zit, en welke schaduw daar hier bij hoort. Haalt alleen de database op, zodat elk onderdeel het kan vragen.
 *
 * Een schaduw is een rij in `users` en `gasten` zonder wachtwoord. Delen met een schaduw is gewoon delen; wat een ander met jou deelt is hier
 * van de schaduw. Inloggen kan hij nooit, en meldingen krijgt hij niet.
 */
import { db } from "../db.js";
import type { SharedKind } from "../delen/toegang.js";

export interface Mens {
  id: string; user_id: number; schaduw: number; host: string; extern: string; naam: string; email: string; sleutel: string; adres: string;
  gestopt: number; fout: string | null; gezien: number | null; gemaakt: number;
}
/** Wat je met een andere cloud kunt delen. */
export type Soort = "calendar" | "tasklist";
export const SOORTEN: readonly Soort[] = ["calendar", "tasklist"];
export const kanNaarCloud = (kind: SharedKind): kind is Soort => (SOORTEN as readonly string[]).includes(kind);

export const mens = (id: unknown) => (typeof id === "string" ? db.prepare("SELECT * FROM verbonden_mensen WHERE id = ?").get(id) as Mens | undefined : undefined);
export const bijSchaduw = (schaduw: number) => db.prepare("SELECT * FROM verbonden_mensen WHERE schaduw = ?").get(schaduw) as Mens | undefined;
export const isSchaduw = (id: number) => !!db.prepare("SELECT 1 FROM verbonden_mensen WHERE schaduw = ?").get(id);
export const mensenVan = (userId: number) => db.prepare("SELECT * FROM verbonden_mensen WHERE user_id = ? ORDER BY naam COLLATE NOCASE, id").all(userId) as Mens[];
/** In een WHERE op gasten: zonder de schaduwen. */
export const ECHTE_GAST = "user_id NOT IN (SELECT schaduw FROM verbonden_mensen)";
