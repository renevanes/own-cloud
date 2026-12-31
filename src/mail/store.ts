import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ParsedMail } from "mailparser";
import { gesprekVerhuist } from "../postvakken/team.js";
import { db } from "../db.js";
import { paths, config } from "../config.js";
import { fsyncFile, reserveSpace } from "../work.js";
import type { Voor } from "../schijfruimte.js";
import { OWNER_ID, getUser, removeUnreferencedFiles } from "../users.js";
import { bestandBinnen } from "../virus/bij.js";
import { blobWritten, relData } from "../blobs.js";
import { alOud } from "../opslag/gebruik.js";
import { adressenUit, leesBericht } from "./lezen.js";
import { onthoudBeeld } from "./beelden.js";

export type Folder = "inbox" | "sent" | "archive" | "trash" | "spam" | "drafts";

export interface StoreOptions {
  folder?: Folder;
  labels?: string[];
  isRead?: boolean;
  isStarred?: boolean;
  /** Van wie is dit bericht (standaard de eigenaar). */
  userId?: number;
  dedupKey?: string;
  /** Wanneer het bericht binnenkwam volgens het archief of het andere postvak; telt als het zelf geen leesbare datum heeft. */
  datum?: number;
  /** Binnengehaald van elders: oude mail is dan ook hier al oud, en blijft niet eerst maanden op de server staan. */
  oud?: boolean;
  /** Hoeveel er vrij moet blijven (schijfruimte.ts). Zonder keuze gaat nieuwe mail het langst door, en wacht wat `oud` is. */
  voor?: Voor;
  reserved?: boolean;
  inbound?: boolean;
}

function normSubject(s: string | undefined) {
  return (s ?? "").replace(/^\s*((re|fw|fwd|aw|wg|antw|doorst)\s*:\s*)+/i, "").trim().toLowerCase();
}

function threadKey(m: ParsedMail, userId: number): string {
  const refs = Array.isArray(m.references) ? m.references : m.references ? [m.references] : [];
  const root = refs[0] ?? m.inReplyTo ?? m.messageId;
  if (root) {
    // Hergebruik de thread van een bekend bericht als dat er al is.
    const known = db.prepare("SELECT thread_key FROM messages WHERE message_id = ? AND user_id = ?").get(root, userId) as { thread_key: string } | undefined;
    if (known) return known.thread_key;
    if (refs.length || m.inReplyTo) return root;
  }
  return "subj:" + crypto.createHash("sha1").update(normSubject(m.subject)).digest("hex").slice(0, 16) + ":" + (m.messageId ?? crypto.randomUUID());
}

function snippetOf(text: string | undefined) {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

const GEEN_ONDERWERP = "(geen onderwerp)";
/** De naam van een bericht dat zelf geen Message-ID heeft. */
export const eigenId = (raw: Buffer, key = crypto.createHash("sha256").update(raw).digest("hex")) => `<incoming-${key}@eigen-cloud>`;

/** Bewaart een ruw RFC 822-bericht. Geeft het nieuwe id terug, of null als het al bestond. */
export async function storeRawMessage(raw: Buffer, opts: StoreOptions = {}): Promise<number | null> {
  const m = await leesBericht(raw);
  let userId = opts.userId ?? OWNER_ID;
  if (getUser(userId)?.status === "removed") {
    if (opts.inbound) userId = OWNER_ID;
    else throw Object.assign(new Error("Dit account is verwijderd"), { statusCode: 401 });
  }

  // Een onleesbare datum maakt de lezer stil tot "nu".
  const kopDatum = m.headerLines.find((h) => h.key === "date")?.line.replace(/^date:\s*/i, "").replace(/\s+/g, " ").trim(), eigenDatum = kopDatum && !isNaN(Date.parse(kopDatum)) ? m.date?.getTime() : undefined;
  let messageId = m.messageId ?? eigenId(raw, opts.dedupKey);
  {
    const zoek = db.prepare("SELECT id,raw_path,date,subject,body_text FROM messages WHERE message_id = ? AND user_id = ?");
    type Rij = { id: number; raw_path: string | null; date: number; subject: string | null; body_text: string | null };
    let exists = zoek.get(messageId, userId) as Rij | undefined;
    // Sommige afzenders geven elk bericht hetzelfde nummer. Ander moment én andere tekst = een ander bericht, dat we niet mogen weglaten.
    if (exists && eigenDatum !== undefined && exists.date !== eigenDatum && (exists.subject !== (m.subject ?? GEEN_ONDERWERP) || (exists.body_text ?? "") !== (m.text ?? ""))) {
      messageId = eigenId(raw); exists = zoek.get(messageId, userId) as Rij | undefined;
    }
    if (exists) {
      const sha = crypto.createHash("sha256").update(raw).digest("hex");
      if (exists.raw_path?.endsWith(sha + ".eml")) {
        const rawFile = path.join(config.dataDir, exists.raw_path);
        if (!fs.existsSync(rawFile)) { fs.mkdirSync(path.dirname(rawFile), { recursive: true }); fs.writeFileSync(rawFile, raw); fsyncFile(rawFile); blobWritten(exists.raw_path); }
        for (const att of m.attachments) {
          const hash = crypto.createHash("sha256").update(att.content).digest("hex"), file = path.join(paths.mailAttachments, hash.slice(0, 2), hash);
          if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, att.content); fsyncFile(file); blobWritten(relData(file)); }
        }
      }
      return null;
    }
  }
  const release = opts.reserved ? () => {} : reserveSpace(userId, raw.length + m.attachments.reduce((n, a) => n + a.size, 0), { voor: opts.voor ?? (opts.oud ? "oud" : "post") });
  try {

  const sha = crypto.createHash("sha256").update(raw).digest("hex");
  const rawPath = path.join(paths.mailRaw, sha.slice(0, 2), sha + ".eml");
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });
  if (!fs.existsSync(rawPath)) fs.writeFileSync(rawPath, raw);
  fsyncFile(rawPath);

  const from = adressenUit(m.from)[0];
  const date = eigenDatum ?? opts.datum ?? m.date?.getTime() ?? Date.now();

  // Bijlagen eerst naar schijf, daarna alles in één transactie in de database.
  const atts = m.attachments.map((att) => {
    const aSha = crypto.createHash("sha256").update(att.content).digest("hex");
    const aPath = path.join(paths.mailAttachments, aSha.slice(0, 2), aSha);
    fs.mkdirSync(path.dirname(aPath), { recursive: true });
    if (!fs.existsSync(aPath)) fs.writeFileSync(aPath, att.content);
    fsyncFile(aPath);
    return { filename: att.filename ?? "bijlage", mime: att.contentType, size: att.size, rel: relData(aPath) };
  });

  const insert = db.prepare(`
    INSERT INTO messages (message_id, thread_key, folder, labels, from_addr, from_name, to_addrs, cc_addrs,
                          subject, snippet, body_text, body_html, date, is_read, is_starred, raw_path, size, user_id)
    VALUES (@message_id, @thread_key, @folder, @labels, @from_addr, @from_name, @to_addrs, @cc_addrs,
            @subject, @snippet, @body_text, @body_html, @date, @is_read, @is_starred, @raw_path, @size, @user_id)`);
  const addAtt = db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?, ?, ?, ?, ?)");
  const rawRel = relData(rawPath);
  const tk = threadKey(m, userId);

  return db.transaction(() => {
    const id = Number(
      insert.run({
        message_id: messageId,
        thread_key: tk,
        folder: opts.folder ?? "inbox",
        labels: JSON.stringify(opts.labels ?? []),
        from_addr: from?.address ?? null,
        from_name: from?.name ?? null,
        to_addrs: JSON.stringify(adressenUit(m.to)),
        cc_addrs: JSON.stringify(adressenUit(m.cc)),
        subject: m.subject ?? GEEN_ONDERWERP,
        snippet: snippetOf(m.text),
        body_text: m.text ?? null,
        body_html: typeof m.html === "string" ? m.html : null,
        date,
        is_read: opts.isRead ? 1 : 0,
        is_starred: opts.isStarred ? 1 : 0,
        raw_path: rawRel,
        size: raw.length,
        user_id: userId,
      }).lastInsertRowid,
    );
    // Antwoorden die eerder binnenkwamen dan dit bericht (kopiëren gaat van nieuw naar oud) horen bij hetzelfde gesprek.
    // De plus houdt SQLite bij de index op gesprek; anders loopt het bij elk nieuw bericht de hele mailbox langs.
    if (m.messageId && tk !== m.messageId) db.prepare("UPDATE messages SET thread_key = ? WHERE thread_key = ? AND +user_id = ?").run(tk, m.messageId, userId).changes && gesprekVerhuist(userId, m.messageId, tk);
    // Bij twijfel de nieuwste datum: een afzender kan er alles in zetten.
    const sinds = opts.oud ? Math.max(date, opts.datum ?? 0) : Date.now();
    blobWritten(rawRel); alOud(rawRel, sinds, raw.length);
    for (const [i, a] of atts.entries()) {
      onthoudBeeld(Number(addAtt.run(id, a.filename, a.mime, a.size, a.rel).lastInsertRowid), m.attachments[i], m.html);
      blobWritten(a.rel); alOud(a.rel, sinds, a.size); if (!VAN_MIJ.has(opts.folder ?? "")) bestandBinnen(a.rel, a.filename, true, m.attachments[i].content);
    }
    return id;
  })();
  } finally { release(); }
}

/** Wat je zelf verstuurt of schrijft hoeft niet langs de lichte controle: dat komt niet van een ander. */
const VAN_MIJ = new Set(["sent", "drafts"]);

/** Definitief weg, met de bestanden op de schijf erbij als geen ander bericht ze gebruikt. In de back-up blijven ze nog bewaard. */
export function wisBerichten(ids: number[]) {
  const weg: string[] = [];
  db.transaction(() => {
    const raw = db.prepare("SELECT raw_path FROM messages WHERE id = ?").pluck(), atts = db.prepare("SELECT path FROM attachments WHERE message_id = ?").pluck(), del = db.prepare("DELETE FROM messages WHERE id = ?");
    for (const id of ids) { weg.push((raw.get(id) as string | null) ?? "", ...(atts.all(id) as string[])); del.run(id); }
  })();
  removeUnreferencedFiles(weg);
}
