import crypto from "node:crypto";
import { db } from "../db.js";
import { findLogin, getUser, mailDomain } from "../users.js";
import { postvak, postvakOpAdres } from "../postvakken/toegang.js";
import { wieHeeft } from "../domeinen/index.js";
import { regels } from "../inlogregels.js";

export type AppScope = "caldav" | "carddav" | "mail" | "bestanden" | "thuiskopie";

/** Controleert een app-wachtwoord (uit Account → Beveiliging). Geeft gebruiker en rechten, of null. */
export function appCredential(login: string, secret: string): { id: number; scopes: string[]; sleutel: string; naam: string } | null {
  if (!login || !secret || login.length > 320 || secret.length > 200) return null;
  const user = findLogin(login);
  if (!user || user.status !== "active") return null;
  const hash = crypto.createHash("sha256").update(secret).digest("hex");
  const row = db.prepare("SELECT id, label, scopes, expires, generation FROM app_credentials WHERE hash=? AND user_id=?").get(hash, user.id) as { id: string; label: string; scopes: string; expires: number; generation: number } | undefined;
  if (!row || row.expires <= Date.now() || row.generation !== user.sessionGen) return null;
  return { id: user.id, scopes: regels.rechten.programma(user.id, JSON.parse(row.scopes) as string[]), sleutel: row.id, naam: row.label };
}

export function appCredentialFor(login: string, secret: string, scope: AppScope): number | null {
  const c = appCredential(login, secret);
  return c && c.scopes.includes(scope) ? c.id : null;
}

/**
 * Voor mailprogramma's: in een gedeeld postvak kom je met het adres van dat postvak en je eigen app-wachtwoord.
 * Geeft het postvak en de mens die inlogt.
 */
export function mailLogin(login: string, secret: string): { id: number; person: number } | null {
  const own = appCredentialFor(login, secret, "mail");
  if (own !== null) return { id: own, person: own };
  const [local, domain] = login.trim().toLowerCase().split("@"), extra = wieHeeft(login), box = extra !== undefined ? postvak(extra) : domain === mailDomain() ? postvakOpAdres(local) : undefined;
  if (!box) return null;
  // Van elk lid gelden dezelfde controles als bij inloggen met het eigen adres.
  for (const person of db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ?").pluck().all(box.id) as number[]) {
    if (appCredentialFor(getUser(person)?.address ?? "", secret, "mail") === person) return { id: box.id, person };
  }
  return null;
}
