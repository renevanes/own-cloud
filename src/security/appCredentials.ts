import crypto from "node:crypto";
import { db } from "../db.js";
import { findLogin } from "../users.js";

export type AppScope = "caldav" | "carddav" | "mail" | "bestanden";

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
