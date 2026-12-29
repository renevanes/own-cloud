/**
 * Leren van wat jij doet. Een tik op Spam of Geen spam, of een bericht naar Spam slepen in Outlook, komt eerst in een lijstje (`spam_geleerd`). Een
 * ronde op de achtergrond verwerkt dat in één keer. Bedenk je je, dan gaat het er ook weer uit.
 *
 * Een nieuw postvak begint niet met niets: wat je al las en bewaarde is goede mail, en wat al een tijdje in Spam staat is spam. Wat dit filter zelf
 * naar Spam bracht telt niet mee, anders leert het van zijn eigen fouten.
 */
import { db } from "../../db.js";
import { adem } from "../../druk.js";
import { runtime } from "../../cluster/runtime.js";
import { ernaast } from "../../leesdraad.js";
import { OWNER_ID } from "../../users.js";
import { kenmerken, type Bericht } from "./kenmerken.js";
import { dicht, keuze, modelVan } from "./stand.js";
import { alsTekst } from "../../bytes.js";

/** Jij zegt wat het is. */
export function leer(postvak: number, id: number, spam: boolean, now = Date.now()) {
  if (dicht() || !keuze(postvak).aan) return;
  db.prepare("INSERT INTO spam_geleerd (message_id,user_id,moet,zelf,at) SELECT id,user_id,?,1,? FROM messages WHERE id=? AND user_id=? ON CONFLICT(message_id) DO UPDATE SET user_id=excluded.user_id, moet=excluded.moet, zelf=1, at=excluded.at").run(Number(spam), now, id, postvak);
}
/** Een bericht ging van de ene map naar de andere. Van Spam naar de prullenbak is opruimen: daar leren we niets van. */
export function verplaatst(postvak: number, id: number, van: string, naar: string) {
  if (naar === "spam" && van !== "spam") leer(postvak, id, true);
  else if (van === "spam" && (naar === "inbox" || naar === "archive")) leer(postvak, id, false);
}

const DAG = 864e5, START = 1500, PER_DAG = 200, BLAD = 100;
type Rij = Record<"adres" | "naam" | "onderwerp" | "tekst" | "html" | "bijlagen", string | null>;
/** Hetzelfde bericht als bij binnenkomst (nieuw.ts), maar dan uit de database. */
const uitRij = (r: Rij): Bericht => ({ adres: r.adres ?? "", naam: r.naam ?? "", onderwerp: r.onderwerp ?? "", tekst: r.tekst ?? "", html: r.html ?? "", bijlagen: JSON.parse(r.bijlagen ?? "[]") });
const KOLOMMEN = "m.from_addr AS adres, m.from_name AS naam, m.subject AS onderwerp, substr(m.body_text,1,20000) AS tekst, substr(m.body_html,1,200000) AS html, (SELECT json_group_array(filename) FROM attachments a WHERE a.message_id=m.id) AS bijlagen";

/** Eén blad van het lijstje. Geeft terug hoeveel het er waren. */
async function verwerk(postvak: number): Promise<number> {
  const rijen = await ernaast<Rij & { id: number; moet: number; nu: number | null }>(`SELECT g.message_id AS id, g.moet, g.nu, ${KOLOMMEN} FROM spam_geleerd g JOIN messages m ON m.id=g.message_id WHERE g.user_id=? AND g.moet IS NOT g.nu LIMIT ${BLAD}`, "achtergrond").all(postvak);
  if (!rijen.length) return 0;
  const { at, model } = modelVan(postvak), erbij: Parameters<typeof model.met>[0] = [];
  for (const [i, r] of rijen.entries()) {
    const k = kenmerken(uitRij(r)); if (r.nu !== null) erbij.push({ kenmerken: k, spam: !!r.nu, keer: -1 });
    erbij.push({ kenmerken: k, spam: !!r.moet, keer: 1 });
    if (i % 10 === 9) await adem();
  }
  const nieuw = model.met(erbij), inhoud = await nieuw.bewaar();
  if (!runtime.isLeader() || dicht()) return 0;
  db.transaction(() => {
    // Koos iemand intussen Opnieuw beginnen, dan geldt dit niet meer.
    if (((db.prepare("SELECT at FROM spam_model WHERE user_id=?").pluck().get(postvak) as number | undefined) ?? 0) !== at) return;
    db.prepare("INSERT OR REPLACE INTO spam_model (user_id,at,goed,spam,inhoud) VALUES (?,?,?,?,?)").run(postvak, Math.max(Date.now(), at + 1), nieuw.aantalGoed, nieuw.aantalSpam, alsTekst(inhoud));
    const klaar = db.prepare("UPDATE spam_geleerd SET nu=? WHERE message_id=? AND nu IS ?"); for (const r of rijen) klaar.run(r.moet, r.id, r.nu);
  })();
  return rijen.length;
}

/** Zoekt voorbeelden: eerst uit de mail die er al is, daarna elke dag een paar. Alles uit de index, en buiten de cloud om gelezen. */
export async function zoekVoorbeelden(postvak: number, now = Date.now()) {
  const { goed, spam } = (db.prepare("SELECT goed, spam FROM spam_model WHERE user_id=?").get(postvak) ?? { goed: 0, spam: 0 }) as { goed: number; spam: number };
  for (const [moet, had, waar] of [[0, goed, "folder IN ('inbox','archive') AND is_read=1"], [1, spam, "folder='spam' AND NOT EXISTS (SELECT 1 FROM spam_oordeel o WHERE o.message_id=messages.id)"]] as const) {
    const begin = had < START, sinds = begin ? 0 : now - 14 * DAG;
    // Twee dagen rust: dan heb je de tijd gehad om er zelf iets van te vinden.
    const ids = await ernaast(`SELECT id FROM messages INDEXED BY messages_tellen WHERE user_id=? AND ${waar} AND date>? AND date<? AND NOT EXISTS (SELECT 1 FROM spam_geleerd g WHERE g.message_id=messages.id) ORDER BY date DESC LIMIT ?`, "achtergrond").pluck<number>()
      .all(postvak, sinds, now - 2 * DAG, begin ? START - had : PER_DAG);
    for (let i = 0; i < ids.length; i += 200) {
      if (!runtime.isLeader() || dicht()) return;
      const erin = db.prepare("INSERT OR IGNORE INTO spam_geleerd (message_id,user_id,moet,zelf,at) SELECT id,user_id,?,0,? FROM messages WHERE id=? AND user_id=?");
      db.transaction(() => { for (const id of ids.slice(i, i + 200)) erin.run(moet, now, id, postvak); })(); await adem();
    }
  }
  // Na een kwartaal bedenkt niemand zich nog: dan hoeven we niet meer te weten waarvan het leerde.
  db.prepare("DELETE FROM spam_geleerd WHERE message_id IN (SELECT message_id FROM spam_geleerd WHERE user_id=? AND at<? AND moet IS nu LIMIT 2000)").run(postvak, now - 90 * DAG);
}

let bezig = false; const gezocht = new Map<number, number>();
/** Elke tien seconden. Bijna altijd is er niets te doen, en kost dat één blik in een lege index. */
export async function leerRonde(budget = 1500, now = Date.now()): Promise<number> {
  if (bezig || !runtime.isLeader() || dicht()) return 0;
  bezig = true;
  try {
    const eind = Date.now() + budget; let n = 0;
    for (const id of db.prepare("SELECT DISTINCT user_id FROM spam_geleerd WHERE moet IS NOT nu").pluck().all() as number[]) while (Date.now() < eind) { const x = await verwerk(id); n += x; if (x < BLAD) break; }
    if (n) return n;
    // Eén postvak per keer, en elk hooguit één keer per dag.
    const alle = [OWNER_ID, ...db.prepare("SELECT id FROM users WHERE status<>'removed' ORDER BY id").pluck().all() as number[]], wie = alle.find((id) => (gezocht.get(id) ?? 0) < now - DAG && keuze(id).aan);
    if (wie !== undefined) { gezocht.set(wie, now); await zoekVoorbeelden(wie, now); }
    return n;
  } finally { bezig = false; }
}

/** Alles vergeten en opnieuw beginnen met de mail die er nu is. */
export function begonnen(postvak: number) {
  db.transaction(() => { for (const t of ["spam_model", "spam_geleerd"]) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(postvak); })();
  gezocht.delete(postvak);
}
