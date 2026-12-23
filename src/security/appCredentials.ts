import crypto from "node:crypto";
import { db } from "../db.js";
import { findLogin, getUser, mailDomain } from "../users.js";
import { postvakOpAdres } from "../postvakken/toegang.js";

export type AppScope = "caldav" | "carddav" | "mail" | "bestanden";

/**
 * Voor mailprogramma's: in een gedeeld postvak kom je met het adres van dat postvak en je eigen app-wachtwoord.
 * Geeft het postvak en de mens die inlogt.
 */
export function mailLogin(login: string, secret: string): { id: number; person: number } | null {
  const own = appCredentialFor(login, secret, "mail");
  if (own !== null) return { id: own, person: own };
  const [local, domain] = login.trim().toLowerCase().split("@"), box = domain === mailDomain() ? postvakOpAdres(local) : undefined;
  if (!box || !secret || secret.length > 200) return null;
  const hash = crypto.createHash("sha256").update(secret).digest("hex");
  const row = db.prepare("SELECT c.user_id, c.scopes, c.expires, c.generation FROM app_credentials c JOIN postvak_leden l ON l.user_id = c.user_id AND l.postvak_id = ? WHERE c.hash = ?").get(box.id, hash) as { user_id: number; scopes: string; expires: number; generation: number } | undefined;
  const user = row && getUser(row.user_id);
  if (!row || user?.status !== "active" || row.expires <= Date.now() || row.generation !== user.sessionGen || !(JSON.parse(row.scopes) as string[]).includes("mail")) return null;
  return { id: box.id, person: row.user_id };
}

/** Controleert een app-wachtwoord (uit Account → Beveiliging). Geeft gebruiker en rechten, of null. */
export function appCredential(login: string, secret: string): { id: number; scopes: string[] } | null {
  if (!login || !secret || login.length > 320 || secret.length > 200) return null;
  const user = findLogin(login);
  if (!user || user.status !== "active") return null;
  const hash = crypto.createHash("sha256").update(secret).digest("hex");
  const row = db.prepare("SELECT scopes, expires, generation FROM app_credentials WHERE hash=? AND user_id=?").get(hash, user.id) as { scopes: string; expires: number; generation: number } | undefined;
  if (!row || row.expires <= Date.now() || row.generation !== user.sessionGen) return null;
  return { id: user.id, scopes: JSON.parse(row.scopes) as string[] };
}

export function appCredentialFor(login: string, secret: string, scope: AppScope): number | null {
  const c = appCredential(login, secret);
  return c && c.scopes.includes(scope) ? c.id : null;
}
