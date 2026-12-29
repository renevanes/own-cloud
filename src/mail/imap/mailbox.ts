import { db } from "../../db.js";
import { verplaatst } from "../spam/leren.js";
import { magMailNaar, mailVast } from "../../bewaartermijn/vast.js";
import { wisBerichten, type Folder } from "../store.js";

/** Mappen zoals mailprogramma's ze zien. Eigen mappen maken kan (nog) niet. */
export const MAILBOXES: { name: string; folder: Folder; use?: string }[] = [
  { name: "INBOX", folder: "inbox" },
  { name: "Drafts", folder: "drafts", use: "\\Drafts" },
  { name: "Sent", folder: "sent", use: "\\Sent" },
  { name: "Archive", folder: "archive", use: "\\Archive" },
  { name: "Junk", folder: "spam", use: "\\Junk" },
  { name: "Trash", folder: "trash", use: "\\Trash" },
];

export function mailboxByName(name: string) {
  const n = name.replace(/\/$/, "");
  return MAILBOXES.find((m) => m.name.toLowerCase() === n.toLowerCase()) ?? null;
}

export interface Row {
  uid: number; id: number; deleted: number; answered: number;
  is_read: number; is_starred: number; size: number; date: number; raw_path: string | null;
}

function folderState(userId: number, folder: string) {
  let s = db.prepare("SELECT uidvalidity, uidnext FROM imap_folders WHERE user_id=? AND folder=?").get(userId, folder) as { uidvalidity: number; uidnext: number } | undefined;
  if (!s) {
    // Uniek per map, zodat een mailprogramma nooit oude nummers hergebruikt na een herinstallatie.
    const uidvalidity = Math.max(1, Math.floor(Date.now() / 1000) % 2 ** 31);
    db.prepare("INSERT OR IGNORE INTO imap_folders (user_id, folder, uidvalidity, uidnext) VALUES (?,?,?,1)").run(userId, folder, uidvalidity);
    s = db.prepare("SELECT uidvalidity, uidnext FROM imap_folders WHERE user_id=? AND folder=?").get(userId, folder) as { uidvalidity: number; uidnext: number };
  }
  return s;
}

/**
 * Brengt de IMAP-nummering van een map bij: berichten die er niet meer staan vervallen, nieuwe krijgen
 * oplopende nummers (ook als ze uit een andere map komen). Daarna de lijst op volgorde van UID.
 */
export function syncMailbox(userId: number, folder: string): { uidvalidity: number; uidnext: number; rows: Row[] } {
  return db.transaction(() => {
    const state = folderState(userId, folder);
    db.prepare("DELETE FROM imap_uids WHERE user_id=? AND folder=? AND message_id NOT IN (SELECT id FROM messages WHERE user_id=? AND folder=?)").run(userId, folder, userId, folder);
    const fresh = db.prepare("SELECT id FROM messages WHERE user_id=? AND folder=? AND id NOT IN (SELECT message_id FROM imap_uids WHERE user_id=? AND folder=?) ORDER BY date, id")
      .all(userId, folder, userId, folder) as { id: number }[];
    let next = state.uidnext;
    if (fresh.length) {
      const ins = db.prepare("INSERT INTO imap_uids (user_id, folder, uid, message_id) VALUES (?,?,?,?)");
      for (const f of fresh) ins.run(userId, folder, next++, f.id);
      db.prepare("UPDATE imap_folders SET uidnext=? WHERE user_id=? AND folder=?").run(next, userId, folder);
    }
    const rows = db.prepare(`SELECT u.uid, u.message_id AS id, u.deleted, u.answered, m.is_read, m.is_starred, m.size, m.date, m.raw_path
      FROM imap_uids u JOIN messages m ON m.id = u.message_id WHERE u.user_id=? AND u.folder=? ORDER BY u.uid`).all(userId, folder) as Row[];
    return { uidvalidity: state.uidvalidity, uidnext: next, rows };
  })();
}

export function flagsOf(r: Row, folder: string): string[] {
  const f: string[] = [];
  if (r.is_read) f.push("\\Seen");
  if (r.is_starred) f.push("\\Flagged");
  if (r.answered) f.push("\\Answered");
  if (r.deleted) f.push("\\Deleted");
  if (folder === "drafts") f.push("\\Draft");
  return f;
}

export function setFlags(userId: number, folder: string, r: Row, flags: Set<string>) {
  const has = (f: string) => flags.has(f.toLowerCase());
  db.prepare("UPDATE messages SET is_read=?, is_starred=? WHERE id=? AND user_id=?").run(has("\\Seen") ? 1 : 0, has("\\Flagged") ? 1 : 0, r.id, userId);
  db.prepare("UPDATE imap_uids SET deleted=?, answered=? WHERE user_id=? AND folder=? AND uid=?").run(has("\\Deleted") ? 1 : 0, has("\\Answered") ? 1 : 0, userId, folder, r.uid);
  r.is_read = has("\\Seen") ? 1 : 0; r.is_starred = has("\\Flagged") ? 1 : 0; r.deleted = has("\\Deleted") ? 1 : 0; r.answered = has("\\Answered") ? 1 : 0;
}

/** Verplaatst berichten; geeft per bericht het nieuwe UID in de doelmap. */
export function moveMessages(userId: number, ids: number[], target: string): Map<number, number> {
  magMailNaar(userId, ids, target);
  return db.transaction(() => {
    const upd = db.prepare("UPDATE messages SET folder=? WHERE id=? AND user_id=?"), was = db.prepare("SELECT folder FROM messages WHERE id=? AND user_id=?").pluck();
    for (const id of ids) { const van = was.get(id, userId) as string | undefined; upd.run(target, id, userId); if (van) verplaatst(userId, id, van, target); }
    const { rows } = syncMailbox(userId, target);
    const out = new Map<number, number>();
    for (const r of rows) if (ids.includes(r.id)) out.set(r.id, r.uid);
    return out;
  })();
}

/** Weggooien zoals in de app: uit de prullenbak echt weg, anders naar de prullenbak. */
export function expungeMessages(userId: number, folder: string, ids: number[]) {
  if (folder === "trash") return wisBerichten(ids.filter((id) => db.prepare("SELECT 1 FROM messages WHERE id=? AND user_id=? AND folder='trash'").get(id, userId)));
  const vast = mailVast(userId, ids); // een programma krijgt hier geen uitleg te zien: wat vastligt blijft gewoon staan
  db.transaction(() => {
    for (const id of ids) if (!vast.has(id)) {
      db.prepare("UPDATE messages SET folder='trash' WHERE id=? AND user_id=? AND folder=?").run(id, userId, folder);
    }
  })();
}

export function mailboxStatus(userId: number, folder: string) {
  const { uidvalidity, uidnext, rows } = syncMailbox(userId, folder);
  return { messages: rows.length, unseen: rows.filter((r) => !r.is_read).length, uidvalidity, uidnext };
}
