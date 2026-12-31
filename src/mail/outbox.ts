import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { simpleParser, type AddressObject } from "mailparser";
import { db } from "../db.js";
import { config } from "../config.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { getUser, removeUnreferencedFiles } from "../users.js";
import { blobWritten, ensureLocal, relData } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { afStoppen, rondAf } from "../afronden.js";
import { boundedWork, fsyncFile, reserveSpace } from "../work.js";
import { compose, deliverPrepared, isLocalRecipient, neverConnected, senderFor, type OutgoingMail } from "./send.js";
import { assertMailOut, countMailOut } from "./slot.js";
import { storeRawMessage } from "./store.js";
import { formatAddress } from "./adressen.js";
import { mailInput, object, string } from "../apiContract.js";
import { checkRevision, revisionTag } from "../security/preconditions.js";
import { magMailen } from "../gezin/kinderen.js";
import { magGroepenMailen } from "../groepen/post.js";
import { eisMailBuiten } from "../rechten/doen.js";
import { alleenEigen, alsAfzender, magNietMeer, noteerMail, type Soort } from "../machtigen/post.js";

type Outbox = { id: string; user_id: number; mail: string; raw_path: string; status: string; created: number; updated: number; attempts: number; error: string | null; sent_id: number | null; next_attempt: number };
type Delivery = { address: string; status: string; attempts: number; error: string | null };
const running = new Map<string, Promise<void>>();
const address = (s: string) => {
  const clean = (/<([^<>]+)>$/.exec(s.trim())?.[1] ?? s.trim()).toLowerCase();
  if (!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(clean)) throw Object.assign(new Error("Controleer het e-mailadres van de ontvanger"), { statusCode: 400 });
  return clean;
};
export async function enqueueMail(mail: OutgoingMail, userId: number, operationKey: string = crypto.randomUUID()) {
  const recipients = [...new Set([...mail.to, ...(mail.cc ?? []), ...(mail.bcc ?? [])].map(address))];
  if (!recipients.length || recipients.length > 100) throw Object.assign(new Error("Kies tussen 1 en 100 ontvangers"), { statusCode: 400 });
  const hash = crypto.createHash("sha256").update(operationKey).digest("hex");
  const existing = db.prepare("SELECT id,status,sent_id FROM mail_outbox WHERE user_id=? AND request_hash=?").get(userId, hash) as { id: string; status: string; sent_id: number | null } | undefined;
  if (existing) return existing;
  const { sender, ...kant } = alsAfzender(userId, mail.by, senderFor(userId, mail.van).from, mail.soort), { from } = kant;
  const messageId = `<${crypto.randomUUID()}@${config.hostname}>`;
  const raw = await boundedWork("mail-compose", 2, () => compose({ ...mail, sender }, from, messageId));
  const klaar = await enqueuePrepared(raw, { ...kant, to: mail.to, cc: mail.cc, subject: mail.subject, auto: mail.auto, by: mail.by !== userId ? mail.by : undefined, voor: mail.voor }, recipients, messageId, userId, hash, mail.sendAt);
  if (kant.namens === "mail") noteerMail(userId, mail.by!);
  return klaar;
}

/** Een kant-en-klaar bericht (bijvoorbeeld uit een mailprogramma) in het postvak uit zetten. */
export async function enqueuePrepared(raw: Buffer, summary: { from: string; to: string[]; cc?: string[]; subject: string; auto?: boolean; by?: number; voor?: OutgoingMail["voor"]; namens?: Soort; kopie?: boolean }, rcpts: string[], messageId: string, userId: number, hash = crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex"), sendAt = 0) {
  const recipients = [...new Set(rcpts.map(address))];
  if (!recipients.length || recipients.length > 100) throw Object.assign(new Error("Kies tussen 1 en 100 ontvangers"), { statusCode: 400 });
  if (raw.length > config.maxMessageBytes) throw Object.assign(new Error("Bericht is te groot"), { statusCode: 413 });
  magMailen(summary.by ?? userId, recipients); magGroepenMailen(summary.by ?? userId, recipients);
  let outside = 0;
  for (const recipient of recipients) if (!(await isLocalRecipient(recipient))) outside++;
  if (outside) { eisMailBuiten(summary.by ?? userId); assertMailOut(); }
  const release = reserveSpace(userId, raw.length, { voor: "post" });
  try {
    if (getUser(userId)?.status !== "active") throw Object.assign(new Error("Dit account is niet meer actief"), { statusCode: 401 });
    const sha = crypto.createHash("sha256").update(raw).digest("hex");
    const file = path.join(config.dataDir, "mail", "outbox", sha + ".eml");
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, raw, { mode: 0o600 }); fsyncFile(file);
    const id = crypto.randomUUID(), now = Date.now();
    db.transaction(() => {
      // Een gedeeld postvak geeft niemand een extra portie: de limiet geldt per mens.
      countMailOut(summary.by ?? userId, outside);
      // Niet onbeperkt opsparen: anders gaat er op één moment alsnog een grote stapel de deur uit.
      if (sendAt && (db.prepare("SELECT COUNT(*) FROM mail_outbox WHERE user_id=? AND status='queued' AND next_attempt>?").pluck().get(userId, now) as number) >= 50) throw Object.assign(new Error("Er staan al 50 berichten klaar om later te versturen"), { statusCode: 429 });
      db.prepare("INSERT INTO mail_outbox (id,user_id,request_hash,mail,raw_path,message_id,status,created,updated,size,next_attempt) VALUES (?,?,?,?,?,?,'queued',?,?,?,?)")
        .run(id, userId, hash, JSON.stringify(summary), relData(file), messageId, now, now, raw.length, sendAt);
      const ins = db.prepare("INSERT INTO mail_delivery (outbox_id,address,status,updated) VALUES (?,?,'pending',?)");
      for (const recipient of recipients) ins.run(id, recipient, now);
      blobWritten(relData(file));
    })();
    return { id, status: "queued", sent_id: null };
  } finally { release(); }
}

/** A crashed 'sending' intent is held for user review: SMTP cannot promise exactly-once delivery. */
export async function processOutbox(id: string) {
  const active = running.get(id);
  if (active) return active;
  const work = rondAf(boundedWork("outbox", 2, async () => {
    if (!runtime.isLeader()) return;
    const row = db.prepare("SELECT * FROM mail_outbox WHERE id=?").get(id) as Outbox | undefined;
    if (!row || !["queued", "retry", "processing"].includes(row.status)) return;
    if (row.status === "queued" && row.next_attempt > Date.now()) return; // staat klaar voor later
    if (getUser(row.user_id)?.status !== "active") return;
    const file = await ensureLocal(row.raw_path); if (!file) return;
    const raw = fs.readFileSync(file), info = JSON.parse(row.mail) as { from: string; auto?: boolean; by?: number; namens?: Soort; kopie?: boolean };
    if (magNietMeer(id, row.user_id, info)) return;
    const deliveries = db.prepare("SELECT address,status,attempts,error FROM mail_delivery WHERE outbox_id=?").all(id) as Delivery[];
    for (const d of deliveries) {
      if (afStoppen() || !runtime.isLeader() || getUser(row.user_id)?.status !== "active" || !db.prepare("SELECT 1 FROM mail_outbox WHERE id=?").get(id)) return;
      if (d.status === "sending") { db.prepare("UPDATE mail_delivery SET status='uncertain',error='Versturen werd onderbroken; controleer de ontvanger',updated=? WHERE outbox_id=? AND address=?").run(Date.now(), id, d.address); continue; }
      if (!["pending", "retry"].includes(d.status)) continue;
      db.transaction(() => {
        db.prepare("UPDATE mail_outbox SET status='processing',updated=?,attempts=attempts+1 WHERE id=?").run(Date.now(), id);
        db.prepare("UPDATE mail_delivery SET status='sending',attempts=attempts+1,updated=? WHERE outbox_id=? AND address=?").run(Date.now(), id, d.address);
      })();
      if (runtime.enabled && !(await runtime.waitDurable())) {
        if (runtime.isLeader()) db.prepare("UPDATE mail_delivery SET status='retry',error='Wachten op een veilige kopie',updated=? WHERE outbox_id=? AND address=?").run(Date.now(), id, d.address);
        return;
      }
      try {
        await deliverPrepared(raw, d.address, info.from, row.user_id);
        db.prepare("UPDATE mail_delivery SET status='sent',error=NULL,updated=? WHERE outbox_id=? AND address=?").run(Date.now(), id, d.address);
      } catch (e) {
        if (!runtime.isLeader()) return;
        const err = e as Error & { responseCode?: number; code?: string; command?: string };
        // A connection loss after DATA has an unknown outcome; never retry it automatically.
        const status = err.responseCode && err.responseCode >= 500 ? "failed" : err.responseCode || neverConnected(err) ? "retry" : "uncertain";
        db.prepare("UPDATE mail_delivery SET status=?,error=?,updated=? WHERE outbox_id=? AND address=?").run(status, err.message.slice(0, 1000), Date.now(), id, d.address);
      }
    }
    if (!runtime.isLeader() || !db.prepare("SELECT 1 FROM mail_outbox WHERE id=?").get(id)) return;
    const all = db.prepare("SELECT status FROM mail_delivery WHERE outbox_id=?").all(id) as { status: string }[];
    const status = all.every((x) => x.status === "sent") ? "sent" : all.some((x) => x.status === "uncertain") ? "uncertain" : all.some((x) => ["pending", "retry"].includes(x.status)) ? "retry" : "failed";
    let sentId = row.sent_id;
    if (!info.auto && all.some((x) => x.status === "sent") && !sentId) sentId = await storeRawMessage(raw, { folder: "sent", isRead: true, userId: row.user_id });
    if (info.by && sentId && !row.sent_id) db.prepare("INSERT OR IGNORE INTO mail_sent_by (message_id, user_id) VALUES (?,?)").run(sentId, info.by);
    if (info.by && info.kopie && sentId && !row.sent_id) await storeRawMessage(raw, { folder: "sent", isRead: true, userId: info.by }).catch((e) => console.error("kopie bij verzonden:", (e as Error).message));
    // Verstuurd is verstuurd: terughalen kan niet meer, dus de tekst hoeft er geen tweede keer te staan.
    if (status === "sent") db.prepare("UPDATE mail_outbox SET mail=json_remove(mail,'$.voor') WHERE id=? AND json_type(mail,'$.voor') IS NOT NULL").run(id);
    db.prepare("UPDATE mail_outbox SET status=?,sent_id=COALESCE(sent_id,?),updated=?,next_attempt=? WHERE id=?")
      .run(status, sentId, Date.now(), Date.now() + Math.min(6 * 3600e3, 30_000 * 2 ** Math.min(row.attempts, 10)), id);
  }));
  running.set(id, work);
  try { await work; } finally { running.delete(id); }
}

export async function drainOutbox() {
  if (!runtime.isLeader()) return;
  const rows = db.prepare("SELECT id FROM mail_outbox WHERE status IN ('queued','retry','processing') AND next_attempt<=? ORDER BY created LIMIT 20").all(Date.now()) as { id: string }[];
  for (const row of rows) { if (afStoppen()) return; await processOutbox(row.id); }
}

export function outboxRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/outbox", async (req) => db.prepare("SELECT id,status,created,updated,attempts,error,sent_id,mail,CASE WHEN status='queued' AND attempts=0 THEN next_attempt ELSE 0 END AS sendAt FROM mail_outbox WHERE user_id=?" + alleenEigen(uid(req), persoon(req)) + " ORDER BY created DESC LIMIT 100").all(uid(req))
    .map((r: any) => ({ ...r, mail: { ...JSON.parse(r.mail), voor: undefined }, deliveries: db.prepare("SELECT address,status,error FROM mail_delivery WHERE outbox_id=?").all(r.id) })));
  app.post<{ Params: { id: string } }>("/api/mail/outbox/:id/retry", async (req, reply) => {
    const row = db.prepare("SELECT * FROM mail_outbox WHERE id=? AND user_id=?" + alleenEigen(uid(req), persoon(req))).get(req.params.id, uid(req)) as Outbox | undefined;
    if (!row) return reply.code(404).send({ error: "Niet gevonden" });
    if (row.status === "queued" && row.next_attempt > Date.now()) return reply.code(409).send({ error: "Dit bericht staat klaar voor later" });
    if (row.status === "uncertain" || row.status === "processing") return reply.code(409).send({ error: "Controleer eerst welke ontvangers het bericht hebben gekregen" });
    db.transaction(() => {
      db.prepare("UPDATE mail_delivery SET status='pending' WHERE outbox_id=? AND status IN ('retry','failed')").run(row.id);
      db.prepare("UPDATE mail_outbox SET status='queued',next_attempt=0 WHERE id=?").run(row.id);
    })();
    await processOutbox(row.id); return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { address: string; delivered: boolean } }>("/api/mail/outbox/:id/resolve", {
    schema: { body: object({ address: string(320), delivered: { type: "boolean" } }, ["address", "delivered"]) },
  }, async (req, reply) => {
    const row = db.prepare("SELECT id FROM mail_outbox WHERE id=? AND user_id=?" + alleenEigen(uid(req), persoon(req))).get(req.params.id, uid(req));
    if (!row) return reply.code(404).send({ error: "Niet gevonden" });
    const result = db.prepare("UPDATE mail_delivery SET status=?,error=NULL WHERE outbox_id=? AND address=? AND status='uncertain'")
      .run(req.body.delivered ? "sent" : "pending", req.params.id, req.body.address);
    if (!result.changes) return reply.code(409).send({ error: "Deze ontvanger wacht niet op controle" });
    db.prepare("UPDATE mail_outbox SET status='queued',next_attempt=0 WHERE id=?").run(req.params.id); return { ok: true };
  });
  /** Nog niet verstuurd: het bericht gaat uit het postvak uit en is weer een concept, van wie het terughaalt. */
  app.post<{ Params: { id: string } }>("/api/mail/outbox/:id/concept", async (req, reply) => {
    const me = uid(req), person = persoon(req), find = () => db.prepare("SELECT * FROM mail_outbox WHERE id=? AND user_id=?" + alleenEigen(me, person)).get(req.params.id, me) as Outbox | undefined;
    const waits = (r: Outbox | undefined) => r?.status === "queued" && r.attempts === 0 && !running.has(r.id);
    const row = find();
    if (!row) return reply.code(404).send({ error: "Niet gevonden" });
    const file = waits(row) ? await ensureLocal(row.raw_path) : null;
    if (!waits(row)) return reply.code(409).send({ error: "Dit bericht is al verstuurd" });
    if (!file) return reply.code(404).send({ error: "Bericht (nog) niet beschikbaar" });
    const m = await simpleParser(fs.readFileSync(file), { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
    const list = (a: AddressObject | AddressObject[] | undefined) => (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value).map((v) => formatAddress({ name: v.name ?? "", address: v.address ?? "" }));
    const to = list(m.to), cc = list(m.cc), shown = new Set([...to, ...cc].map(address));
    const bcc = (db.prepare("SELECT address FROM mail_delivery WHERE outbox_id=?").pluck().all(row.id) as string[]).filter((a) => !shown.has(a));
    const original = m.inReplyTo ? db.prepare("SELECT id FROM messages WHERE message_id=? AND user_id=?").pluck().get(m.inReplyTo, me) as number | undefined : undefined;
    const voor = (JSON.parse(row.mail) as { voor?: OutgoingMail["voor"] }).voor, tekst = voor ?? { text: (m.text ?? "").replace(/\n$/, ""), html: typeof m.html === "string" ? m.html : undefined };
    const mail = { to, cc, bcc, subject: m.subject ?? "", text: tekst.text, ...(tekst.html === undefined ? {} : { html: tekst.html }), ...(voor ? { ondertekening: true } : {}), ...(original ? { replyToId: original } : {}), ...(me !== person ? { postvak: me } : {}),
      attachments: m.attachments.filter((a) => !voor || a.cid !== voor.cid).map((a) => ({ filename: a.filename ?? "bijlage", contentType: a.contentType, base64: a.content.toString("base64") })) };
    const id = crypto.randomUUID(), updated = Date.now(), json = JSON.stringify(mail);
    const release = reserveSpace(person, Buffer.byteLength(json), { voor: "post" });
    try {
      // Tussen lezen en hier kan het versturen begonnen zijn: dan blijft het bericht staan en komt er geen concept.
      const moved = db.transaction(() => {
        if (!waits(find())) return false;
        db.prepare("DELETE FROM mail_outbox WHERE id=?").run(row.id);
        db.prepare("INSERT INTO mail_drafts VALUES (?,?,?,?)").run(id, person, json, updated);
        return true;
      })();
      if (!moved) return reply.code(409).send({ error: "Dit bericht is al verstuurd" });
    } finally { release(); }
    removeUnreferencedFiles([row.raw_path]);
    return { ok: true, id, updated, mail };
  });
  /** Niet meer versturen, of een afgehandeld bericht uit de lijst halen. De kopie in Verzonden blijft staan. */
  app.delete<{ Params: { id: string } }>("/api/mail/outbox/:id", async (req, reply) => {
    const row = db.prepare("SELECT id,raw_path,status FROM mail_outbox WHERE id=? AND user_id=?" + alleenEigen(uid(req), persoon(req))).get(req.params.id, uid(req)) as Outbox | undefined;
    if (!row) return reply.code(404).send({ error: "Niet gevonden" });
    if (row.status === "processing" || running.has(row.id)) return reply.code(409).send({ error: "Dit bericht wordt net verstuurd. Probeer het zo nog eens." });
    db.prepare("DELETE FROM mail_outbox WHERE id=?").run(row.id);
    removeUnreferencedFiles([row.raw_path]);
    return { ok: true };
  });
  app.get("/api/mail/drafts", async (req) => db.prepare("SELECT id,mail,updated FROM mail_drafts WHERE user_id=? ORDER BY updated DESC").all(uid(req)).map((r: any) => ({ ...r, mail: JSON.parse(r.mail) })));
  app.put<{ Params: { id: string }; Body: any }>("/api/mail/drafts/:id", { schema: { body: mailInput } }, async (req, reply) => {
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(req.params.id)) return reply.code(400).send({ error: "Ongeldig conceptnummer" });
    const row = db.prepare("SELECT user_id,updated,length(CAST(mail AS BLOB)) AS size FROM mail_drafts WHERE id=?").get(req.params.id) as { user_id: number; updated: number; size: number } | undefined;
    if (row && row.user_id !== uid(req)) return reply.code(404).send({ error: "Niet gevonden" });
    checkRevision(req, row ? revisionTag("draft", req.params.id, row.updated) : null);
    const updated = Math.max(Date.now(), (row?.updated ?? 0) + 1);
    const mail = JSON.stringify(req.body);
    const release = reserveSpace(uid(req), Math.max(0, Buffer.byteLength(mail) - (row?.size ?? 0)), { voor: "post" });
    try { db.prepare("INSERT INTO mail_drafts VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET mail=excluded.mail,updated=excluded.updated").run(req.params.id, uid(req), mail, updated); } finally { release(); }
    return { ok: true, id: req.params.id, updated };
  });
  app.delete<{ Params: { id: string } }>("/api/mail/drafts/:id", async (req) => { db.prepare("DELETE FROM mail_drafts WHERE id=? AND user_id=?").run(req.params.id, uid(req)); return { ok: true }; });
}
