import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { nieuweMail } from "../meldingen/mail.js";
import { mailEvents } from "./events.js";
import { assertGemak, gemakBlocked } from "./gemak.js";

/**
 * Mail later terugzien. Het bericht staat zolang gewoon in het archief (dus ook te vinden in een mailprogramma, en nooit
 * kwijt), met in mail_snooze wanneer het terug moet. Op dat moment gaat het ongelezen naar de inbox en staat het daar
 * bovenaan tot je het verplaatst. Haal je het zelf eerder uit het archief, dan vervalt de afspraak.
 */
const MAX = 5 * 366 * 864e5;
/** Wacht dit bericht nog? (voor in een WHERE op messages) */
export const SNOOZED_SQL = "EXISTS (SELECT 1 FROM mail_snooze s WHERE s.message_id = messages.id AND s.returned IS NULL)";
export const SNOOZE_COLS = `(SELECT until FROM mail_snooze s WHERE s.message_id = messages.id AND s.returned IS NULL) AS snoozed_until,
  (SELECT returned FROM mail_snooze s WHERE s.message_id = messages.id AND messages.folder = 'inbox') AS returned`;

export function forgetSnooze(messageId: number) {
  if (db.prepare("SELECT 1 FROM mail_snooze WHERE message_id=?").get(messageId)) db.prepare("DELETE FROM mail_snooze WHERE message_id=?").run(messageId);
}

/** Teruggekomen mail die nog in de inbox staat, nieuwste eerst. */
export function returnedIds(userId: number, limit: number): number[] {
  if (limit <= 0) return [];
  return db.prepare("SELECT s.message_id FROM mail_snooze s JOIN messages m ON m.id=s.message_id WHERE s.user_id=? AND s.returned IS NOT NULL AND m.folder='inbox' ORDER BY s.returned DESC, s.message_id DESC LIMIT ?")
    .pluck().all(userId, limit) as number[];
}

export function drainSnoozed(now = Date.now()): number {
  if (!runtime.isLeader() || gemakBlocked()) return 0;
  const moved = db.prepare("SELECT s.message_id FROM mail_snooze s JOIN messages m ON m.id=s.message_id WHERE m.folder != CASE WHEN s.returned IS NULL THEN 'archive' ELSE 'inbox' END").pluck().all() as number[];
  for (const id of moved) forgetSnooze(id);
  const due = db.prepare("SELECT message_id AS id, user_id FROM mail_snooze WHERE returned IS NULL AND until<=? ORDER BY until LIMIT 500").all(now) as { id: number; user_id: number }[];
  if (!due.length) return 0;
  db.transaction(() => {
    for (const d of due) {
      db.prepare("UPDATE messages SET folder='inbox', is_read=0 WHERE id=?").run(d.id);
      db.prepare("UPDATE mail_snooze SET returned=? WHERE message_id=?").run(now, d.id);
    }
  })();
  const users = [...new Set(due.map((d) => d.user_id))];
  nieuweMail(due.map((d) => ({ userId: d.user_id, id: d.id })), true, now); mailEvents.emit("new", users);
  return due.length;
}

export function snoozeRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** until = wanneer hij terugkomt; null = nu meteen terug in de inbox. */
  app.post<{ Params: { id: string }; Body: { until: number | null } }>("/api/mail/messages/:id/snooze", {
    schema: { body: object({ until: { anyOf: [integer(1), { type: "null" }] } }, ["until"]) },
  }, async (req, reply) => {
    assertGemak();
    const me = uid(req), { until } = req.body;
    const msg = db.prepare("SELECT id,folder FROM messages WHERE id=? AND user_id=?").get(req.params.id, me) as { id: number; folder: string } | undefined;
    if (!msg) return reply.code(404).send({ error: "Bericht niet gevonden" });
    if (!["inbox", "archive"].includes(msg.folder)) return reply.code(400).send({ error: "Dit kan alleen met mail uit je inbox of archief" });
    if (until !== null && (until <= Date.now() || until > Date.now() + MAX)) return reply.code(400).send({ error: "Kies een moment dat nog moet komen, binnen vijf jaar" });
    db.transaction(() => {
      forgetSnooze(msg.id);
      db.prepare("UPDATE messages SET folder=? WHERE id=?").run(until === null ? "inbox" : "archive", msg.id);
      if (until !== null) db.prepare("INSERT INTO mail_snooze (message_id,user_id,until) VALUES (?,?,?)").run(msg.id, me, until);
    })();
    return { ok: true, until };
  });
}
