/** Mail waarvan het bestand op geen enkele server meer staat, komt opnieuw uit het postvak waar hij vandaan kwam. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "terughalen-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.GMAIL_IMAP_HOST = "127.0.0.1";
process.env.GMAIL_IMAP_SECURE = "0";
const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;
const { db, setSetting } = await import("../src/db.js");
const { gmailRound } = await import("../src/gmail/sync.js");
const { haalMailTerug } = await import("../src/mail/terughalen.js");

const kop = (id: string | null, onderwerp: string) => `${id ? `Message-ID: <${id}@gmail.test>\r\n` : ""}From: Piet <piet@voorbeeld.nl>\r\nTo: rene@gmail.com\r\nSubject: ${onderwerp}\r\nDate: Wed, 20 Dec 2017 10:00:00 +0000\r\n`;
const mails = [
  `${kop("m1", "Met bijlage")}MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nZie bijlage\r\n--x\r\nContent-Type: text/plain; name="lijst.txt"\r\nContent-Disposition: attachment; filename="lijst.txt"\r\n\r\nappels\r\n--x--\r\n`,
  `${kop(null, "Zonder nummer")}\r\nzonder nummer\r\n`,
  `${kop("m3", "Blijft gewoon staan")}\r\nniets mee aan de hand\r\n`,
  `${kop("m4", "Weg bij Google")}\r\nook daar weggegooid\r\n`,
];
const imap = hoodiecrow({
  plugins: ["ID", "IDLE", "SPECIAL-USE", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"],
  users: { "rene@gmail.com": { password: "abcdefghijklmnop" } },
  storage: { INBOX: {}, "": { separator: "/", folders: { "[Gmail]": { flags: ["\\Noselect"], folders: { "All Mail": { "special-use": "\\All",
    messages: mails.map((raw) => ({ raw, internaldate: "20-Dec-2017 10:00:00 +0000" })) } } } } } },
});
after(async () => { await new Promise((r) => imap.close(r)); fs.rmSync(tmp, { recursive: true, force: true }); });

test("kwijtgeraakte mail en bijlagen komen uit Gmail terug, precies zoals ze waren", async () => {
  await new Promise<void>((r) => imap.listen(0, "127.0.0.1", () => r()));
  process.env.GMAIL_IMAP_PORT = String(imap.address().port);
  for (const [k, v] of [["gmail_mode", "naast"], ["gmail_address", "rene@gmail.com"], ["gmail_password", "abcdefghijklmnop"]]) setSetting(k, v);
  await gmailRound();
  const pad = (onderwerp: string) => db.prepare("SELECT raw_path FROM messages WHERE subject = ?").pluck().get(onderwerp) as string;
  const bijlage = db.prepare("SELECT path FROM attachments").pluck().get() as string, abs = (rel: string) => path.join(process.env.DATA_DIR!, rel);
  const weg = [pad("Met bijlage"), bijlage, pad("Zonder nummer"), pad("Weg bij Google")], inhoud = weg.map((rel) => fs.readFileSync(abs(rel)));
  assert.equal(await haalMailTerug(weg), 0, "wat er nog staat, wordt met rust gelaten");
  for (const rel of weg) fs.rmSync(abs(rel));
  imap.storage["[Gmail]/All Mail"]?.messages.splice(3, 1);
  imap.folderCache?.["[Gmail]/All Mail"]?.messages.splice(3, 1);

  assert.equal(await haalMailTerug(weg), 3);
  for (const i of [0, 1, 2]) assert.deepEqual(fs.readFileSync(abs(weg[i])), inhoud[i]);
  assert.equal(fs.existsSync(abs(weg[3])), false, "wat ook daar weg is, blijft gemeld als kwijt");
  assert.equal(db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), 4, "niets dubbel");
  assert.equal(await haalMailTerug(weg), 0, "niet elke vijf minuten opnieuw vragen");
});
