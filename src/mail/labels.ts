import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { forgetSnooze } from "./snooze.js";
import { verplaatst } from "./spam/leren.js";
import { assertRegels } from "./regelsKlaar.js";
import { labelAnders, magLabelAf, magMailNaar } from "../bewaartermijn/vast.js";

/** Labels staan als lijstje bij elk bericht. mail_labels onthoudt daarnaast welke je zelf maakte, ook als er nog geen mail in zit. */
export function cleanLabel(name: string): string {
  const clean = name.replace(/[\p{Cc}\\"]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!clean) throw Object.assign(new Error("Geef het label een naam"), { statusCode: 400 });
  return clean;
}
/**
 * `alleen`: een SELECT van nummers, voor een deel van het postvak; zelfgemaakte labels zonder mail horen daar niet bij. Altijd uit de index met
 * labels: per bericht opzoeken leest de hele rij, en dat hield een cloud met een koude schijf een halve minuut op.
 */
export function labelsOf(userId: number, alleen?: string): string[] {
  const gebruikt = `SELECT DISTINCT j.value AS n FROM (SELECT DISTINCT labels FROM messages INDEXED BY messages_labels WHERE user_id = ? AND labels <> '[]'${alleen ? ` AND id IN (${alleen})` : ""}) l, json_each(l.labels) j`;
  const names = (alleen ? db.prepare(gebruikt).pluck().all(userId) : db.prepare(`${gebruikt} UNION SELECT name FROM mail_labels WHERE user_id = ?`).pluck().all(userId, userId)) as string[];
  return names.sort((a, b) => a.localeCompare(b, "nl", { sensitivity: "base" }));
}
/** Dezelfde naam met andere hoofdletters is hetzelfde label. */
export const existing = (userId: number, name: string) => labelsOf(userId).find((l) => l.toLowerCase() === name.toLowerCase()) ?? name;
const setLabels = (id: number, change: (labels: string[]) => string[]) => {
  const now = JSON.parse(db.prepare("SELECT labels FROM messages WHERE id=?").pluck().get(id) as string) as string[], next = [...new Set(change(now))];
  if (JSON.stringify(next) !== JSON.stringify(now)) db.prepare("UPDATE messages SET labels=? WHERE id=?").run(JSON.stringify(next), id);
};
export const addLabel = (id: number, label: string) => setLabels(id, (l) => [...l, label]);

const FOLDERS = ["inbox", "sent", "archive", "trash", "spam", "drafts"];
export function labelRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Body: { name: string } }>("/api/mail/labels", { schema: { body: object({ name: string(200) }, ["name"]) } }, async (req) => {
    assertRegels();
    const me = uid(req), name = existing(me, cleanLabel(req.body.name));
    if ((db.prepare("SELECT COUNT(*) FROM mail_labels WHERE user_id=?").pluck().get(me) as number) >= 500) throw Object.assign(new Error("Maximaal 500 eigen labels"), { statusCode: 400 });
    db.prepare("INSERT OR IGNORE INTO mail_labels (user_id,name,created) VALUES (?,?,?)").run(me, name, Date.now());
    return { ok: true, name };
  });
  /** Naam wijzigen (ook samenvoegen met een bestaand label), of met een lege naam weghalen. De mail zelf blijft staan. */
  app.put<{ Body: { from: string; to: string } }>("/api/mail/labels", { schema: { body: object({ from: string(1000), to: string(200) }, ["from", "to"]) } }, async (req, reply) => {
    assertRegels();
    const me = uid(req), { from } = req.body;
    if (!labelsOf(me).includes(from)) return reply.code(404).send({ error: "Dit label bestaat niet meer" });
    let to = req.body.to.trim() ? cleanLabel(req.body.to) : null;
    if (to && to.toLowerCase() !== from.toLowerCase()) to = existing(me, to);
    if (to === from) return { ok: true, name: to };
    db.transaction(() => {
      labelAnders(me, from, to);
      for (const id of db.prepare("SELECT id FROM messages WHERE user_id=? AND labels <> '[]' AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value=?)").pluck().all(me, from) as number[])
        setLabels(id, (l) => l.flatMap((x) => (x === from ? (to ? [to] : []) : [x])));
      db.prepare("DELETE FROM mail_labels WHERE user_id=? AND name=?").run(me, from);
      if (to) db.prepare("INSERT OR IGNORE INTO mail_labels (user_id,name,created) VALUES (?,?,?)").run(me, to, Date.now());
      db.prepare("UPDATE mail_rule_extra SET label=? WHERE user_id=? AND label=?").run(to, me, from);
      // Een regel die alleen dit label gaf, doet nu niets meer.
      const idle = db.prepare("SELECT rule_id FROM mail_rule_extra WHERE user_id=? AND label IS NULL AND moves=0 AND mark_read=0 AND star=0").pluck().all(me) as string[];
      for (const id of idle) { db.prepare("DELETE FROM mail_rule_extra WHERE rule_id=?").run(id); db.prepare("DELETE FROM mail_rules WHERE id=?").run(id); }
    })();
    return { ok: true, name: to };
  });

  /** Meerdere berichten in één keer. Geeft de oude stand terug, zodat het scherm het ongedaan kan maken. */
  app.post<{ Body: { ids: number[]; folder?: string; is_read?: boolean; is_starred?: boolean; addLabel?: string; removeLabel?: string } }>("/api/mail/bulk", {
    schema: { body: object({ ids: { ...list(integer(1), 200), minItems: 1 }, folder: { enum: FOLDERS }, is_read: { type: "boolean" }, is_starred: { type: "boolean" }, addLabel: string(200), removeLabel: string(1000) }, ["ids"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, add = b.addLabel ? existing(me, cleanLabel(b.addLabel)) : null;
    if (add) assertRegels();
    if (b.folder) magMailNaar(me, b.ids, b.folder);
    if (b.removeLabel) magLabelAf(me, b.ids, b.removeLabel);
    const find = db.prepare("SELECT id, folder, (SELECT until FROM mail_snooze s WHERE s.message_id=messages.id AND s.returned IS NULL) AS until FROM messages WHERE id=? AND user_id=?");
    const change = db.prepare("UPDATE messages SET folder=COALESCE(?,folder), is_read=COALESCE(?,is_read), is_starred=COALESCE(?,is_starred) WHERE id=?");
    const flag = (v?: boolean) => (v === undefined ? null : Number(v));
    const before = db.transaction(() => {
      const rows = [...new Set(b.ids)].map((id) => find.get(id, me) as { id: number; folder: string; until: number | null } | undefined).filter((r) => !!r);
      for (const r of rows) {
        if (b.folder !== undefined || b.is_read !== undefined || b.is_starred !== undefined) change.run(b.folder ?? null, flag(b.is_read), flag(b.is_starred), r.id);
        if (b.folder && b.folder !== r.folder) { forgetSnooze(r.id); verplaatst(me, r.id, r.folder, b.folder); }
        if (add) addLabel(r.id, add);
        if (b.removeLabel) setLabels(r.id, (l) => l.filter((x) => x !== b.removeLabel));
      }
      if (add && rows.length) db.prepare("INSERT OR IGNORE INTO mail_labels (user_id,name,created) VALUES (?,?,?)").run(me, add, Date.now());
      return rows.map(({ id, folder, until }) => ({ id, folder, until }));
    })();
    return { ok: true, changed: before.length, before };
  });
}
