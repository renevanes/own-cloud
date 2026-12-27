/**
 * Welke instellingen een eigen slot krijgen, en wanneer dat mag. Het gaat om wachtwoorden en toestemmingen van postvakken elders: die moet de
 * cloud zelf kunnen gebruiken, dus een controlegetal volstaat niet. getSetting en setSetting (db.ts) doen het openen en sluiten vanzelf.
 *
 * Een oudere versie kan een slot (en een zwaarder bewaard inlogwachtwoord, auth.ts) niet lezen. Daarom schrijven we de nieuwe vorm pas als alle
 * servers hem kennen én elke versie waar deze cloud nog naar terug kan ook (runtime.nieuwSlot, cluster/updates.ts). Lezen kan altijd allebei.
 */
import crypto from "node:crypto";
import type { Database } from "better-sqlite3";
import { open, seal } from "./cluster/crypto.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";

export const SLOTEN_FEATURE = "sloten-v1";
const BEGIN = "slot1:";
const sleutel = () => crypto.createHash("sha256").update(`instellingen:${config.sessionSecret}`).digest();
const geheim = (key: string) => ["gmail_password", "gmail_prev_send", "mail_relay", "mailkopie_bronnen"].includes(key) || key.startsWith("mailkopie_token_");

/** De waarde zoals hij in de database hoort te staan. */
export const opSlot = (key: string, value: string) =>
  value && geheim(key) && runtime.nieuwSlot() ? BEGIN + seal(sleutel(), value, `instelling:${key}`).toString("base64") : value;

/** De waarde zoals de rest van de cloud hem kent. Past de sleutel niet (een ander sessiegeheim), dan is hij er niet: opnieuw invullen. */
export function vanSlot(key: string, value: string | undefined): string | undefined {
  if (!value?.startsWith(BEGIN) || !geheim(key)) return value;
  try { return open(sleutel(), Buffer.from(value.slice(BEGIN.length), "base64"), `instelling:${key}`).toString("utf8"); }
  catch { console.error(`Instelling ${key} gaat niet open met de sleutel van deze server`); return undefined; }
}

/** Wat er nog zonder slot staat, alsnog op slot zodra het mag. */
export function sluitAlles(db: Database) {
  if (!runtime.nieuwSlot()) return;
  for (const { key, value } of db.prepare("SELECT key, value FROM settings WHERE key IN ('gmail_password', 'gmail_prev_send', 'mail_relay', 'mailkopie_bronnen') OR substr(key, 1, 16) = 'mailkopie_token_'").all() as { key: string; value: string }[])
    if (value && !value.startsWith(BEGIN)) db.prepare("UPDATE settings SET value = ? WHERE key = ? AND value = ?").run(opSlot(key, value), key, value);
}
