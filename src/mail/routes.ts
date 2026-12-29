import fs from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { persoon, requireAuth, tokenFrom, uid } from "../auth.js";
import { BINNEN } from "../platform/binnen.js";
import { getUser } from "../users.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { omgevingen } from "../omgevingen/index.js";
import { gesprek, hierSql, mailHier, plekGesprek, type Hier } from "../omgevingen/gesprek.js";
import { enqueueMail, processOutbox } from "./outbox.js";
import { viewType } from "../bestanden/store.js";
import { isMediaFile } from "../photos/store.js";
import { mailOpSlot, virusBij } from "../virus/stand.js";
import { ensureLocal, leesLokaal } from "../blobs.js";
import { wisBerichten } from "./store.js";
import { isNotLeader } from "../cluster/fence.js";
import { SNOOZED_SQL, SNOOZE_COLS, forgetSnooze, returnedIds } from "./snooze.js";
import { inviteFor } from "./invites.js";
import { nieuwsbriefVan } from "./nieuwsbrieven.js";
import { verplaatst } from "./spam/leren.js";
import { bijBericht } from "./spam/routes.js";
import { isContact, mailgedrag, naAntwoord } from "./gedrag.js";
import { wegwerpVan } from "./wegwerp.js";
import { hasOthers } from "./adressen.js";
import { labelsOf } from "./labels.js";
import { ernaast } from "../leesdraad.js";
import { IN_BIJLAGE } from "../documenttekst.js";
import { zoekfilter } from "./zoekfilter.js";
import { GEEN_BEELD, metBeelden } from "./beelden.js";
import { isNamens, leestNamens, noteerLezen } from "../machtigen/post.js";
import { agendaBij } from "../machtigen/agenda.js";
import { onderteken } from "../ondertekening/kern.js";
import { metTeam, teamSql, type Keuze } from "../postvakken/team.js";
import { magMailNaar } from "../bewaartermijn/vast.js";
import { kijkNa, oordeel } from "../lekken/mail.js";

const FOLDERS = ["inbox", "sent", "archive", "trash", "spam", "drafts"] as const;

const LIST_COLS = `id, thread_key, folder, labels, from_addr, from_name, to_addrs, subject, snippet, date, is_read, is_starred, user_id AS postvak, (SELECT COUNT(*) FROM attachments a WHERE a.message_id = messages.id AND ${GEEN_BEELD}) AS attachment_count, ${SNOOZE_COLS}`;

export function ftsQuery(q: string) {
  // Elk woord als prefix-term; quotes verwijderen om FTS-syntaxfouten te voorkomen.
  return q.split(/\s+/).filter(Boolean).map((w) => `"${w.replace(/["\0]/g, "")}"*`).join(" ");
}

/** Wat hier niet hoort telt niet mee; hoort het postvak zelf ergens anders, dan telt alleen wat je hierheen haalde. */
function foldersOf({ postvak: me, thuis, los }: Hier) {
  const alles = los && !thuis ? null : tellingOf(me), weg = los ? tellingOf(me, los) : null;
  if (!alles) return weg!;
  if (!weg) return alles;
  return { snoozed: alles.snoozed - weg.snoozed, folders: alles.folders.map((f, i) => ({ folder: f.folder, total: f.total - weg.folders[i].total, unread: f.unread - weg.folders[i].unread })), labels: alles.labels };
}
/** `alleen`: een SELECT van nummers, voor een deel van het postvak. */
function tellingOf(me: number, alleen?: string) {
  const rows = db.prepare(`SELECT folder, COUNT(*) AS total, SUM(is_read = 0) AS unread FROM messages WHERE user_id = ?${alleen ? ` AND id IN (${alleen})` : ""} GROUP BY folder`).all(me) as { folder: string; total: number; unread: number }[];
  // Mail die later terugkomt staat in het archief, maar telt daar niet mee.
  const later = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(m.is_read = 0), 0) AS unread FROM mail_snooze s JOIN messages m ON m.id = s.message_id WHERE s.user_id = ? AND s.returned IS NULL AND m.folder = 'archive'${alleen ? ` AND m.id IN (${alleen})` : ""}`).get(me) as { total: number; unread: number };
  const archive = rows.find((r) => r.folder === "archive");
  if (archive) { archive.total -= later.total; archive.unread -= later.unread; }
  return { snoozed: later.total, folders: FOLDERS.map((f) => ({ folder: f, total: 0, unread: 0, ...rows.find((r) => r.folder === f) })), labels: labelsOf(me, alleen) };
}

interface ListQuery { folder?: string; q?: string; label?: string; starred?: string; before?: string; beforeId?: string; limit?: string; postvak?: string; team?: Keuze }
interface ListRow { id: number; date: number; returned: number; snoozed_until: number }
/** Eén bladzijde uit één postvak; `top` is teruggekomen mail, die altijd bovenaan de inbox staat. */
async function messagesOf(vak: Hier, query: ListQuery, limit: number, ik: number): Promise<{ top: ListRow[]; rest: ListRow[] }> {
  const { folder, q, label, starred, before } = query, me = vak.postvak, hier = hierSql(vak);
  if (folder === "snoozed" && !q) return { top: [], rest: db.prepare(`SELECT ${LIST_COLS} FROM messages WHERE user_id = ? AND folder = 'archive' AND ${SNOOZED_SQL} AND ${hier} ORDER BY snoozed_until, id LIMIT ?`).all(me, limit) as ListRow[] };
  const where: string[] = ["user_id = ?", ...(vak.los ? [hier] : [])];
  const params: unknown[] = [me];
  if (q) {
    const f = zoekfilter(q); where.push(...f.where); params.push(...f.params);
    if (f.woorden) {
      where.push(`(id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) OR id IN (${IN_BIJLAGE}))`);
      params.push(ftsQuery(f.woorden), ftsQuery(f.woorden));
    }
  } else if (folder) {
    where.push("folder = ?");
    params.push(folder);
    if (folder === "archive") where.push(`NOT ${SNOOZED_SQL}`);
  }
  // Teruggekomen mail staat bovenaan de inbox, ook als hij oud is; op de volgende pagina's slaan we hem over.
  const terug = folder === "inbox" && !q && !label && !starred && !query.team ? returnedIds(me, Math.min(20, Math.floor(limit / 2))) : [];
  const top = terug.length && vak.los ? db.prepare(`SELECT id FROM messages WHERE id IN (${terug.join(",")}) AND ${hier}`).pluck().all() as number[] : terug;
  if (top.length) where.push(`id NOT IN (${top.join(",")})`);
  if (label) { where.push("labels <> '[]' AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value = ?)"); params.push(label); }
  if (starred) where.push("is_starred = 1");
  if (query.team) { where.push(teamSql(query.team)); if (query.team === "mij") params.push(ik); }
  if (before) { where.push("(date < ? OR (date = ? AND id < ?))"); params.push(Number(before), Number(before), Number(query.beforeId ?? 0)); }
  // Eerst alleen kiezen welke berichten: dat kan uit een index. Anders leest sorteren op datum van elk bericht de hele rij.
  const sql = `SELECT ${LIST_COLS} FROM messages WHERE id IN (SELECT id FROM messages WHERE ${where.join(" AND ")} ORDER BY date DESC, id DESC LIMIT ?) ORDER BY date DESC, id DESC`;
  // Zoeken kan alle mail langsgaan (van:jan, onderwerp:factuur); dat gebeurt naast de cloud. Een map openen leest alleen deze bladzijde.
  if (q || !(folder || label || starred)) return { top: [], rest: await ernaast<ListRow>(sql).all(...params, limit) };
  if (!top.length || before) return { top: [], rest: db.prepare(sql).all(...params, limit) as ListRow[] };
  const first = db.prepare(`SELECT ${LIST_COLS} FROM messages WHERE id IN (${top.join(",")}) ORDER BY returned DESC, id DESC`).all() as ListRow[];
  return { top: first, rest: db.prepare(sql).all(...params, limit - top.length) as ListRow[] };
}

export function mailRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  /** Met ?postvak=alle: je eigen mail en die van al je extra postvakken bij elkaar. Met ?omgeving=: alleen wat daar hoort, uit alle postvakken of uit dat ene. */
  const boxesOf = (req: FastifyRequest): Hier[] => {
    const { postvak, omgeving } = req.query as { postvak?: string; omgeving?: string }, me = persoon(req), o = omgeving ? omgevingen(me).find((x) => x.id === Number(omgeving)) : undefined;
    const vakken = postvak === "alle" || (omgeving && !postvak) ? mijnPostvakken(me) : [uid(req)];
    return vakken.flatMap((id) => (o ? mailHier(me, o, id) ?? [] : { postvak: id, thuis: true, los: null }));
  };
  /** Bij een gesprek dat ergens anders hoort dan zijn postvak staat welke omgeving dat is. */
  const metPlek = <T extends { postvak: number; thread_key: string }>(rijen: T[], me: number) => {
    const los = new Map(db.prepare("SELECT ding, omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding IN (SELECT value FROM json_each(?))").raw().all(me, JSON.stringify(rijen.map((r) => gesprek(r.postvak, r.thread_key)))) as [string, number][]);
    return los.size ? rijen.map((r) => { const omgeving = los.get(gesprek(r.postvak, r.thread_key)); return omgeving ? { ...r, omgeving } : r; }) : rijen;
  };

  app.get("/api/mail/folders", async (req) => {
    const all = boxesOf(req).map(foldersOf);
    return {
      snoozed: all.reduce((n, x) => n + x.snoozed, 0),
      folders: FOLDERS.map((folder, i) => ({ folder, total: all.reduce((n, x) => n + x.folders[i].total, 0), unread: all.reduce((n, x) => n + x.folders[i].unread, 0) })),
      labels: [...new Set(all.flatMap((x) => x.labels))].sort((a, b) => a.localeCompare(b, "nl", { sensitivity: "base" })),
    };
  });

  app.get<{ Querystring: ListQuery }>("/api/mail/messages", async (req) => {
    noteerLezen(uid(req), persoon(req));
    const boxes = boxesOf(req), limit = Math.min(Number(req.query.limit ?? 50), 200), later = req.query.folder === "snoozed" && !req.query.q;
    // Per postvak apart vragen (dat gaat via de index) en dan samenvoegen: snel genoeg, ook met grote archieven.
    const found = await Promise.all(boxes.map((box) => messagesOf(box, req.query, limit, persoon(req))));
    const uit = (rijen: ListRow[]) => metPlek(metTeam(rijen as (ListRow & { postvak: number; thread_key: string })[], persoon(req)), persoon(req));
    if (boxes.length === 1) return uit([...found[0].top, ...found[0].rest]);
    const top = found.flatMap((f) => f.top).sort((a, b) => b.returned - a.returned || b.id - a.id);
    const rest = found.flatMap((f) => f.rest).sort((a, b) => (later ? a.snoozed_until - b.snoozed_until || a.id - b.id : b.date - a.date || b.id - a.id));
    return uit([...top, ...rest].slice(0, Math.max(limit, top.length)));
  });

  // /bekijk: hetzelfde bericht, maar het blijft ongelezen. De app zet er vast berichten mee klaar voor als er geen verbinding is.
  for (const bekijk of [false, true]) app.get<{ Params: { id: string } }>(`/api/mail/messages/:id${bekijk ? "/bekijk" : ""}`, async (req, reply) => {
    const me = uid(req);
    const msg = db.prepare("SELECT * FROM messages WHERE id = ? AND user_id = ?").get(req.params.id, me) as Record<string, unknown> | undefined;
    if (!msg) return reply.code(404).send({ error: "Niet gevonden" });
    const namens = isNamens(me, persoon(req)); noteerLezen(me, persoon(req));
    // Een ander programma dat je mail leest (src/platform) laat hem ongelezen: jij hebt hem nog niet gezien.
    const zelf = !bekijk && !tokenFrom(req)?.startsWith(BINNEN);
    // Of openen genoeg is om hem op gelezen te zetten, kiest iedereen zelf; anders doet het scherm dat later, of jij met de knop.
    const gelezen = zelf && mailgedrag.van(persoon(req)).gelezen === "meteen";
    if (gelezen) try { db.prepare("UPDATE messages SET is_read = 1 WHERE id = ? AND is_read = 0").run(msg.id); } catch (e) { if (!isNotLeader(e)) throw e; }
    // Voordat de plaatjes erin staan: dan is er minder om door te zoeken.
    const nieuws = nieuwsbriefVan(me, msg.id as number, msg.from_addr as string | null), spam = bijBericht(me, msg as unknown as Parameters<typeof bijBericht>[1], !!nieuws.nieuwsbrief);
    const { html, erin } = await metBeelden(msg.id as number, msg.body_html as string | null); msg.body_html = html;
    const attachments = (db.prepare("SELECT id, filename, mime, size, path FROM attachments WHERE message_id = ? ORDER BY id").all(msg.id) as { id: number; filename: string | null; path: string }[]).filter((a) => !erin.has(a.id)).map(({ path: pad, ...a }) => ({ ...a, ...virusBij(pad), soort: viewType(a.filename ?? ""), foto: isMediaFile(a.filename ?? "") }));
    const thread = db.prepare(`SELECT ${LIST_COLS} FROM messages WHERE thread_key = ? AND user_id = ? ORDER BY date`).all(msg.thread_key, me) as { id: number; sent_by?: string }[];
    // In een gedeeld postvak: wie van jullie dit antwoord stuurde.
    const by = db.prepare("SELECT user_id FROM mail_sent_by WHERE message_id = ?").pluck();
    for (const t of thread) { const who = by.get(t.id) as number | undefined; if (who) t.sent_by = getUser(who)?.name ?? "Onbekend"; }
    msg.postvak = me; msg.omgeving = plekGesprek(persoon(req), me, msg.thread_key as string | null)?.id;
    msg.has_others = hasOthers(msg as unknown as Parameters<typeof hasOthers>[0], me);
    delete msg.raw_path;
    delete msg.user_id;
    msg.security = db.prepare("SELECT status,score,action,details FROM mail_security WHERE message_id=?").get(msg.id) ?? null;
    msg.snoozed_until = db.prepare("SELECT until FROM mail_snooze WHERE message_id = ? AND returned IS NULL").pluck().get(msg.id) ?? null;
    // Afmelden, blokkeren en wegwerpadressen regelt iedereen zelf, dus daar hoort namens een ander geen knop voor.
    return { ...msg, ...spam, ...(namens ? {} : { ...nieuws, wegwerp: wegwerpVan(me, msg.to_addrs, msg.cc_addrs) }), is_read: gelezen ? 1 : msg.is_read, contact: isContact(persoon(req), msg.from_addr as string | null), attachments, thread, invite: await inviteFor(msg.id as number, msg.folder as string, me, agendaBij(me, persoon(req))) };
  });

  app.patch<{ Params: { id: string }; Body: { folder?: string; is_read?: boolean; is_starred?: boolean } }>("/api/mail/messages/:id", async (req, reply) => {
    const { folder, is_read, is_starred } = req.body ?? {};
    if (folder && !FOLDERS.includes(folder as (typeof FOLDERS)[number])) return reply.code(400).send({ error: "Onbekende map" });
    const van = folder && db.prepare("SELECT folder FROM messages WHERE id = ? AND user_id = ?").pluck().get(req.params.id, uid(req)) as string | undefined;
    if (folder) magMailNaar(uid(req), [Number(req.params.id)], folder);
    const r = db.prepare(`UPDATE messages SET folder = COALESCE(?, folder), is_read = COALESCE(?, is_read), is_starred = COALESCE(?, is_starred) WHERE id = ? AND user_id = ?`)
      .run(folder ?? null, is_read === undefined ? null : Number(is_read), is_starred === undefined ? null : Number(is_starred), req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    if (folder && van) verplaatst(uid(req), Number(req.params.id), van, folder);
    if (folder) forgetSnooze(Number(req.params.id)); // zelf verplaatst: dan komt hij niet nog eens terug
    return { ok: true };
  });

  /** Verwijderen: eerst naar prullenbak, uit de prullenbak definitief. */
  app.delete<{ Params: { id: string } }>("/api/mail/messages/:id", async (req, reply) => {
    const msg = db.prepare("SELECT id, folder FROM messages WHERE id = ? AND user_id = ?").get(req.params.id, uid(req)) as { id: number; folder: string } | undefined;
    if (!msg) return reply.code(404).send({ error: "Niet gevonden" });
    if (msg.folder !== "trash") {
      magMailNaar(uid(req), [msg.id], "trash");
      db.prepare("UPDATE messages SET folder = 'trash' WHERE id = ?").run(msg.id);
      return { ok: true, movedToTrash: true };
    }
    if (isNamens(uid(req), persoon(req))) return reply.code(403).send({ error: "Voorgoed verwijderen kan alleen degene van wie de mail is" });
    wisBerichten([msg.id]);
    return { ok: true, deleted: true };
  });

  app.get<{ Params: { id: string } }>("/api/mail/attachments/:id", async (req, reply) => {
    const a = db.prepare("SELECT a.filename, a.mime, a.path FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ? AND m.user_id = ?").get(req.params.id, uid(req)) as { filename: string; mime: string; path: string } | undefined;
    if (!a) return reply.code(404).send({ error: "Niet gevonden" });
    const file = await ensureLocal(a.path);
    if (!file) return reply.code(404).send({ error: "Bestand (nog) niet beschikbaar" });
    reply.header("Content-Type", a.mime || "application/octet-stream");
    reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
    return reply.send(fs.createReadStream(file));
  });

  app.get<{ Params: { id: string } }>("/api/mail/messages/:id/raw", async (req, reply) => {
    const m = db.prepare("SELECT raw_path FROM messages WHERE id = ? AND user_id = ?").get(req.params.id, uid(req)) as { raw_path: string } | undefined;
    const slot = m && mailOpSlot(Number(req.params.id)); if (slot) return reply.code(423).send({ error: slot });
    const raw = m?.raw_path ? await leesLokaal(m.raw_path) : null;
    if (!raw) return reply.code(404).send({ error: "Niet gevonden" });
    reply.header("Content-Type", "message/rfc822");
    reply.header("Content-Disposition", `attachment; filename="bericht-${req.params.id}.eml"`);
    return reply.send(raw);
  });

  type SendBody = { to: string[] | string; cc?: string[]; bcc?: string[]; subject: string; text: string; html?: string; replyToId?: number; nagekeken?: string[];
            attachments?: { filename: string; base64: string; contentType?: string }[]; sendAt?: number; van?: string; ondertekening?: boolean };
  const send = async (req: FastifyRequest<{ Body: SendBody }>, reply: FastifyReply) => {
    const b = req.body;
    if (b.sendAt !== undefined && b.sendAt > Date.now() + 366 * 864e5) return reply.code(400).send({ error: "Kies een moment binnen een jaar" });
    const to = (Array.isArray(b.to) ? b.to : String(b.to ?? "").split(/[,;]/)).map((s) => s.trim()).filter(Boolean);
    if (!to.length) return reply.code(400).send({ error: "Geen ontvanger opgegeven" });

    let inReplyTo: string | undefined;
    let references: string[] | undefined;
    const box = uid(req), wie = persoon(req), leest = !isNamens(box, wie) || leestNamens(box, wie);
    if (b.replyToId) {
      const orig = db.prepare(`SELECT message_id FROM messages WHERE id = ? AND user_id IN (${[...mijnPostvakken(wie), ...(leest ? [box] : [])].join(",")})`).get(b.replyToId) as { message_id: string } | undefined;
      if (orig?.message_id) { inReplyTo = orig.message_id; references = [orig.message_id]; }
    }
    try {
      const bijlagen = (b.attachments ?? []).map((a) => ({ filename: a.filename, content: Buffer.from(a.base64, "base64"), contentType: a.contentType }));
      const nee = oordeel(await kijkNa(wie, box, { aan: [...to, ...(b.cc ?? [])], bcc: b.bcc, subject: b.subject ?? "", text: b.text ?? "", html: b.html, bijlagen, antwoordOp: inReplyTo ? b.replyToId : undefined }, { vragen: !!b.nagekeken }), b.nagekeken);
      if (nee) return reply.code(409).send(nee);
      const { beelden, ...tekst } = await onderteken({ text: b.text ?? "", html: b.html }, uid(req), b.ondertekening);
      const outbox = await enqueueMail({
        to, cc: b.cc, bcc: b.bcc, subject: b.subject ?? "", ...tekst, inReplyTo, references, sendAt: b.sendAt, by: persoon(req), van: b.van,
        attachments: [...bijlagen, ...beelden],
      }, uid(req), typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined);
      // Binnen een minuut: precies op tijd. Anders pakt de vaste ronde van het postvak uit hem op.
      const wait = (b.sendAt ?? 0) - Date.now();
      if (wait > 0 && wait < 60_000) setTimeout(() => void processOutbox(outbox.id).catch((e) => console.error("postvak uit:", (e as Error).message)), wait + 20).unref();
      await processOutbox(outbox.id);
      const current = db.prepare("SELECT status,sent_id FROM mail_outbox WHERE id=?").get(outbox.id) as { status: string; sent_id: number | null };
      return { ok: true, ...(leest && naAntwoord(wie, box, b.replyToId) ? { gearchiveerd: true } : {}), id: current.sent_id, outboxId: outbox.id, status: current.status, queued: current.status !== "sent" };
    } catch (e) {
      return reply.code((e as { statusCode?: number }).statusCode ?? 502).send({ error: (e as Error).message });
    }
  };
  app.post<{ Body: SendBody }>("/api/mail/send", (req, reply) => { delete req.body.sendAt; return send(req, reply); });
  app.post<{ Body: SendBody }>("/api/mail/later", send);
}
