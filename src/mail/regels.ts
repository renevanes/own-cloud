import crypto from "node:crypto";
import { simpleParser, type AddressObject } from "mailparser";
import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { cleanLabel, addLabel, existing } from "./labels.js";
import { forgetSnooze } from "./snooze.js";
import { geblokkeerd } from "./nieuwsbrieven.js";
import type { Folder } from "./store.js";

/**
 * Mailregels. Een regel heeft één of meer voorwaarden (die moeten allemaal kloppen) en doet één of meer dingen.
 * De eerste regel die verplaatst, bepaalt de map; labels, gelezen en ster van alle kloppende regels tellen op.
 *
 * Een eenvoudige regel (één voorwaarde, alleen verplaatsen) staat helemaal in mail_rules, zoals altijd. Al het andere staat
 * in mail_rule_extra; die maken we pas als alle servers dat begrijpen, want een oude server zou alleen de helft uitvoeren.
 */
export const REGELS_FEATURE = "mailregels-v2";
export const regelsBlocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(REGELS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
export function assertRegels() {
  const why = regelsBlocked();
  if (why) throw Object.assign(new Error(why), { statusCode: 409 });
}

export const FIELDS = ["from", "to", "subject", "body", "attachment"] as const;
const MOVES = ["inbox", "archive", "spam", "trash"] as const;
type Field = (typeof FIELDS)[number];
type Move = (typeof MOVES)[number];
export interface Condition { field: Field; pattern: string }
export interface Rule { id: string; conditions: Condition[]; folder: Move | null; label: string | null; read: boolean; star: boolean; enabled: boolean }
/** Wat een regel over een bericht moet weten. */
interface Facts { from: string; to: string; subject: string; body: string; attachment: boolean }
export interface Outcome { folder: Move | null; labels: string[]; isRead: boolean; isStarred: boolean }

type Row = { id: string; field: Field; pattern: string; folder: Move; enabled: number; more: string | null; moves: number | null; label: string | null; mark_read: number | null; star: number | null };
export function rulesOf(userId: number, only?: string): Rule[] {
  return (db.prepare(`SELECT r.id, r.field, r.pattern, r.folder, r.enabled, x.more, x.moves, x.label, x.mark_read, x.star FROM mail_rules r LEFT JOIN mail_rule_extra x ON x.rule_id = r.id
    WHERE r.user_id = ? ${only ? "AND r.id = ?" : ""} ORDER BY r.created, r.id`).all(...(only ? [userId, only] : [userId])) as Row[])
    .map((r) => ({ id: r.id, conditions: [{ field: r.field, pattern: r.pattern }, ...(JSON.parse(r.more ?? "[]") as Condition[])], folder: r.moves === 0 ? null : r.folder, label: r.label, read: !!r.mark_read, star: !!r.star, enabled: !!r.enabled }));
}

const fits = (c: Condition, f: Facts) => (c.field === "attachment" ? f.attachment : (f[c.field] ?? "").toLowerCase().includes(c.pattern.toLowerCase()));
function judge(rules: Rule[], f: Facts): Outcome {
  const hits = rules.filter((r) => r.enabled && r.conditions.every((c) => fits(c, f)));
  return { folder: hits.find((r) => r.folder)?.folder ?? null, labels: [...new Set(hits.flatMap((r) => (r.label ? [r.label] : [])))], isRead: hits.some((r) => r.read), isStarred: hits.some((r) => r.star) };
}

const text = (a: AddressObject | AddressObject[] | undefined) => (Array.isArray(a) ? a : a ? [a] : []).map((x) => x.text).join(", ");
/** Past de regels van een gebruiker toe op een nieuw bericht. Alleen voor nieuwe mail, niet voor een archief dat binnenkomt. */
export async function applyRules(raw: Buffer, userId: number): Promise<Outcome> {
  const rules = rulesOf(userId).filter((r) => r.enabled), dicht = geblokkeerd(userId);
  if (!rules.length && !dicht.size) return { folder: null, labels: [], isRead: false, isStarred: false };
  const body = rules.some((r) => r.conditions.some((c) => c.field === "body"));
  const m = await simpleParser(raw, { skipHtmlToText: !body, skipTextToHtml: true, skipImageLinks: true });
  if (dicht.has((m.from?.value[0]?.address ?? "").toLowerCase())) return { folder: "trash", labels: [], isRead: true, isStarred: false };
  return judge(rules, { from: m.from?.text ?? "", to: [text(m.to), text(m.cc)].filter(Boolean).join(", "), subject: m.subject ?? "", body: m.text ?? "", attachment: m.attachments.length > 0 });
}

/** Kloppen al deze voorwaarden voor een bericht dat al in de mailbox staat (automatisch/uitvoeren.ts)? Leest de kolommen uit BERICHT_SQL. */
export const pastBij = (voorwaarden: Condition[], m: Record<string, any>) => { const f = feitenVan(m); return voorwaarden.every((c) => fits(c, f)); };
export const BERICHT_SQL = "id, folder, date, from_name, from_addr, to_addrs, cc_addrs, subject, body_text, EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id) AS att";
const feitenVan = (m: Record<string, any>): Facts => ({ from: `${m.from_name ?? ""} <${m.from_addr ?? ""}>`, to: [people(m.to_addrs), people(m.cc_addrs)].join(", "), subject: m.subject ?? "", body: m.body_text ?? "", attachment: !!m.att });

const people = (json: string | null) => (JSON.parse(json || "[]") as { name: string; address: string }[]).map((a) => `${a.name} <${a.address}>`).join(", ");
/** Eén regel op de mail die nu in de inbox staat. Geeft terug hoeveel berichten het waren. */
function runOnInbox(userId: number, rule: Rule): number {
  const rows = db.prepare(`SELECT id, from_name, from_addr, to_addrs, cc_addrs, subject, ${rule.conditions.some((c) => c.field === "body") ? "body_text" : "NULL AS body_text"},
    EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id) AS att FROM messages WHERE user_id = ? AND folder = 'inbox'`).iterate(userId) as IterableIterator<Record<string, any>>;
  const hits: number[] = [];
  for (const m of rows) {
    if (pastBij(rule.conditions, m)) hits.push(m.id);
  }
  const move = db.prepare("UPDATE messages SET folder = COALESCE(?, folder), is_read = MAX(is_read, ?), is_starred = MAX(is_starred, ?) WHERE id = ?");
  db.transaction(() => {
    for (const id of hits) {
      move.run(rule.folder, Number(rule.read), Number(rule.star), id);
      if (rule.label) addLabel(id, rule.label);
      if (rule.folder && rule.folder !== "inbox") forgetSnooze(id);
    }
  })();
  return hits.length;
}

type Body = { field?: Field; pattern?: string; conditions?: Condition[]; folder?: Move | ""; label?: string; read?: boolean; star?: boolean; existing?: boolean };
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
function parse(b: Body): Omit<Rule, "id" | "enabled"> {
  const given = b.conditions ?? (b.field ? [{ field: b.field, pattern: b.pattern ?? "" }] : []);
  const conditions = given.map((c) => ({ field: c.field, pattern: c.field === "attachment" ? "1" : c.pattern.trim() })).filter((c) => c.pattern);
  if (!conditions.length) throw bad("Vul in op welke mail de regel let");
  const label = b.label ? cleanLabel(b.label) : null;
  if (!b.folder && !label && !b.read && !b.star) throw bad("Kies wat er met de mail moet gebeuren");
  return { conditions, folder: b.folder || null, label, read: !!b.read, star: !!b.star };
}
function write(userId: number, id: string, r: Omit<Rule, "id" | "enabled">, created: number) {
  const [first, ...more] = r.conditions, label = r.label && existing(userId, r.label);
  const extra = more.length > 0 || !r.folder || !!r.label || r.read || r.star || ["body", "attachment"].includes(first.field);
  if (extra) assertRegels();
  db.transaction(() => {
    db.prepare(`INSERT INTO mail_rules (id,user_id,field,pattern,folder,created) VALUES (?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET field=excluded.field, pattern=excluded.pattern, folder=excluded.folder`).run(id, userId, first.field, first.pattern, r.folder ?? "inbox", created);
    if (!regelsBlocked()) db.prepare("DELETE FROM mail_rule_extra WHERE rule_id=?").run(id);
    if (extra) db.prepare("INSERT INTO mail_rule_extra (rule_id,user_id,more,moves,label,mark_read,star) VALUES (?,?,?,?,?,?,?)").run(id, userId, JSON.stringify(more), r.folder ? 1 : 0, label, Number(r.read), Number(r.star));
    if (label) db.prepare("INSERT OR IGNORE INTO mail_labels (user_id,name,created) VALUES (?,?,?)").run(userId, label, Date.now());
  })();
}

const boolean = { type: "boolean" };
const schema = { body: object({
  field: { enum: FIELDS }, pattern: string(200), conditions: list(object({ field: { enum: FIELDS }, pattern: string(200) }, ["field", "pattern"]), 10),
  folder: { enum: [...MOVES, ""] }, label: string(100), read: boolean, star: boolean, existing: boolean,
}) };
export function regelRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  // field, pattern en folder staan er nog bij voor schermen van vóór deze versie.
  app.get("/api/mail/rules", async (req) => rulesOf(uid(req)).map((r) => ({ ...r, ...r.conditions[0] })));
  app.post<{ Body: Body }>("/api/mail/rules", { schema }, async (req) => {
    const me = uid(req), rule = parse(req.body);
    if ((db.prepare("SELECT COUNT(*) AS n FROM mail_rules WHERE user_id=?").get(me) as { n: number }).n >= 100) throw bad("Maximaal 100 mailregels");
    const id = crypto.randomUUID();
    write(me, id, rule, Date.now());
    return { ok: true, id, changed: req.body.existing ? runOnInbox(me, rulesOf(me, id)[0]) : 0 };
  });
  app.put<{ Params: { id: string }; Body: Body }>("/api/mail/rules/:id", { schema }, async (req, reply) => {
    const me = uid(req), rule = parse(req.body);
    if (!rulesOf(me, req.params.id).length) return reply.code(404).send({ error: "Deze regel bestaat niet meer" });
    write(me, req.params.id, rule, 0);
    return { ok: true, id: req.params.id, changed: req.body.existing ? runOnInbox(me, rulesOf(me, req.params.id)[0]) : 0 };
  });
  app.delete<{ Params: { id: string } }>("/api/mail/rules/:id", async (req) => {
    if (!regelsBlocked()) db.prepare("DELETE FROM mail_rule_extra WHERE rule_id=? AND user_id=?").run(req.params.id, uid(req));
    db.prepare("DELETE FROM mail_rules WHERE id=? AND user_id=?").run(req.params.id, uid(req)); return { ok: true };
  });
}
