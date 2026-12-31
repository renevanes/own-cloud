/**
 * Je cloud begon na een inbraak opnieuw met nieuwe sleutels (../console/nieuwesleutels.ts). Dit gebeurt op de eerste server, in dezelfde stap als waarmee hij
 * zijn nieuwe instellingen krijgt en dus voordat er iemand kan inloggen. Alleen de database, want de rest van de cloud draait dan nog niet.
 *
 * Wat blijft: passkeys en telefoons die inloggen goedkeuren. Daarvan staat hier alleen het openbare deel, en daar kan een inbreker niets mee.
 */
import type { Database } from "better-sqlite3";

export const INBRAAK = "na_inbraak";
/** `mensen`: wie een nieuwe uitnodiging nodig heeft. `tweestap`: wie zijn tweede inlogstap opnieuw instelt. `gedaan`: wat de eigenaar zelf afvinkte. */
export interface NaInbraak { at: number; mensen: number[]; tweestap: number[]; /** Er was een kastje thuis (src/kastjes). */ kastje?: boolean; gedaan: string[]; klaar?: number }

export function sluitAf(db: Database, at: number): NaInbraak {
  const ids = (sql: string) => db.prepare(sql).pluck().all() as number[], nu = Date.now(), eigenaar = Number(db.prepare("SELECT value FROM settings WHERE key = 'owner_id'").pluck().get()) || 1;
  // De back-up kan van een versie zijn die een tabel nog niet had.
  const er = (tabel: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabel);
  // Een wachtwoord dat iemand typte terwijl de inbreker meekeek, kent die ook. De eigenaar koos zijn nieuwe al in Beheer.
  const mensen = ids(`SELECT id FROM users WHERE id != ${eigenaar} AND password_hash IS NOT NULL AND status IN ('active', 'invited') ORDER BY id`);
  const anders = ["passkeys", "telefoon_sleutels", "inlog_koppelingen"].filter(er).map((t) => db.prepare(`SELECT 1 FROM ${t} WHERE user_id = ?`));
  const nodig = mensen.filter((id) => !anders.some((q) => q.get(id)));
  db.prepare("UPDATE users SET password_hash = NULL, invite_hash = NULL, invite_expires = NULL, session_gen = session_gen + 1, updated = ? WHERE id != ?").run(nu, eigenaar);
  for (const id of nodig) db.prepare("UPDATE users SET status = 'invited' WHERE id = ?").run(id);
  db.prepare("INSERT INTO settings (key, value) VALUES ('owner_session_gen', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1").run();
  // Alles waarmee een toestel of programma vanzelf binnenkomt. Sleutels voor andere programma's vervallen al met het nummer hierboven, maar weg is duidelijker.
  if (er("auth_sessions")) db.prepare("UPDATE auth_sessions SET revoked = 1").run();
  for (const tabel of ["app_credentials", "koppelsleutels"].filter(er)) db.prepare(`DELETE FROM ${tabel}`).run();
  const tweestap = er("user_mfa") ? ids("SELECT user_id FROM user_mfa WHERE secret IS NOT NULL ORDER BY user_id") : [];
  if (er("user_mfa")) db.prepare("DELETE FROM user_mfa").run();
  // De kopie op een NAS begint opnieuw, in een nieuwe map: wat er al stond is met de oude sleutels op slot.
  db.prepare("UPDATE settings SET value = json_object('sinds', json_extract(value, '$.sinds')) WHERE key = 'thuiskopie' AND json_valid(value) AND json_extract(value, '$.sinds') IS NOT NULL").run();
  // Kastjes thuis horen dat ze weg zijn, en zijn daarna opnieuw aan te melden. Wat er op hun schijf staat blijft staan (kastje/host/kopie.py).
  const kastje = er("kastjes") && ids("SELECT 1 FROM kastjes WHERE ingetrokken IS NULL").length > 0;
  if (er("kastjes")) { db.prepare("UPDATE kastjes SET ingetrokken = ?, rol = NULL, schijf = NULL, stand = '{}' WHERE ingetrokken IS NULL").run(nu); db.prepare("DELETE FROM kastje_codes").run(); }
  // De handtekening onder je mail: zonder sleutel maakt de cloud een nieuwe, en zet die in je DNS als hij dat voor je bijhoudt.
  db.prepare("DELETE FROM settings WHERE key = 'dkim_private'").run();
  const s: NaInbraak = { at, mensen: nodig, tweestap, ...(kastje ? { kastje } : {}), gedaan: [] };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(INBRAAK, JSON.stringify(s));
  return s;
}
