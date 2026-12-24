import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gmail-apart-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "huis.test";
process.env.MAIL_FROM = "rene@huis.test";
process.env.GMAIL_IMAP_HOST = "127.0.0.1";
process.env.GMAIL_IMAP_SECURE = "0";

const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");

const GMAIL = "rene@gmail.com", ALL = "[Gmail]/All Mail", EIGEN = 1;
const mail = (id: string | null, subject: string, extra = "") =>
  `${id ? `Message-ID: <${id}@gmail.test>\r\n` : ""}From: Piet <piet@voorbeeld.nl>\r\nTo: ${GMAIL}\r\nSubject: ${subject}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n${extra || `\r\n${subject}, de inhoud.\r\n`}`;
const bijlage = 'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nZie bijlage\r\n--x\r\nContent-Type: text/plain; name="lijst.txt"\r\nContent-Disposition: attachment; filename="lijst.txt"\r\n\r\nappels en peren\r\n--x--\r\n';
const beide = mail("beide", "Nieuwsbrief op twee adressen");
const imap = hoodiecrow({
  plugins: ["ID", "IDLE", "SPECIAL-USE", "X-GM-EXT-1", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"],
  users: { [GMAIL]: { password: "abcdefghijklmnop" } },
  storage: { INBOX: {}, "": { separator: "/", folders: { "[Gmail]": { flags: ["\\Noselect"], folders: { "All Mail": { "special-use": "\\All", messages: [
    { raw: mail("a1", "Ongelezen"), flags: [], "X-GM-LABELS": ["\\Inbox"] },
    { raw: mail("a2", "Met label"), flags: ["\\Seen"], "X-GM-LABELS": ["Familie"] },
    { raw: mail("a3", "Met bijlage", bijlage), flags: [], "X-GM-LABELS": ["\\Inbox"] },
    { raw: mail(null, "Zonder nummer"), flags: [], "X-GM-LABELS": ["\\Inbox"] },
    { raw: beide, flags: [], "X-GM-LABELS": ["\\Inbox"] },
  ] } } } } } },
});

let app: Awaited<ReturnType<typeof buildApp>>, auth: Record<string, string>;
const call = async (method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: auth });
  assert.equal(r.statusCode, 200, r.body); return r.json();
};
const sync = async () => assert.equal((await call("POST", "/api/gmail/sync?wait=1", {})).status.error, null);
const waar = (box: number) => db.prepare("SELECT subject FROM messages WHERE user_id = ? ORDER BY subject").pluck().all(box);

before(async () => {
  await new Promise<void>((r) => imap.listen(0, "127.0.0.1", () => r()));
  process.env.GMAIL_IMAP_PORT = String(imap.address().port);
  app = await buildApp(); setPassword("eerste-wachtwoord");
  auth = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } })).json().token };
});
after(async () => { await app.close(); await new Promise((r) => imap.close(r)); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Gmail achteraf een eigen postvak geven: wat er al stond verhuist mee, je eigen mail blijft, niets dubbel of weg", async () => {
  await deliverInbound(withEnvelope(Buffer.from(mail("eigen", "Rechtstreeks aan mijn cloud")), ["rene@huis.test"]));
  await deliverInbound(withEnvelope(Buffer.from(beide), ["rene@huis.test"]));
  await call("PUT", "/api/gmail", { mode: "naast", address: GMAIL, password: "abcdefghijklmnop" }); await sync();
  const vanGmail = ["Met bijlage", "Met label", "Ongelezen", "Zonder nummer"], vanMij = ["Nieuwsbrief op twee adressen", "Rechtstreeks aan mijn cloud"];
  assert.deepEqual(waar(EIGEN), [...vanGmail, ...vanMij].sort());
  assert.deepEqual((await call("GET", "/api/postvakken")).samen, [{ id: "gmail", address: GMAIL }]);
  // Wat je hier zelf met een bericht deed, gaat mee.
  const id = db.prepare("SELECT id FROM messages WHERE subject = 'Ongelezen'").pluck().get();
  await call("PATCH", `/api/mail/messages/${id}`, { folder: "archive", is_starred: true });
  const att = db.prepare("SELECT a.id, a.message_id FROM attachments a").get() as { id: number; message_id: number };
  db.prepare("INSERT OR REPLACE INTO bijlage_tekst (id, message_id, user_id, naam, text, updated) VALUES (?,?,1,'lijst.txt','appels en peren',1)").run(att.id, att.message_id);

  assert.equal((await call("PUT", "/api/gmail", { apart: true })).apart, true); await sync();
  const over = await call("GET", "/api/postvakken"), box = over.boxes[0].id;
  assert.deepEqual(over.samen, []); assert.equal(over.boxes[0].address, GMAIL);
  assert.deepEqual(waar(EIGEN), vanMij);
  assert.deepEqual(waar(box), [...vanGmail, "Nieuwsbrief op twee adressen"].sort());
  assert.deepEqual(db.prepare("SELECT id, folder, is_starred, user_id FROM messages WHERE subject = 'Ongelezen'").all(), [{ id, folder: "archive", is_starred: 1, user_id: box }]);
  assert.equal(db.prepare("SELECT user_id FROM bijlage_tekst WHERE id = ?").pluck().get(att.id), box);

  // Nieuwe mail komt meteen in het goede postvak, en een ronde zonder nieuws verandert niets.
  imap.appendMessage(ALL, [], new Date(), mail("a9", "Net binnen"), null, { "X-GM-LABELS": ["\\Inbox"] }); await sync(); await sync();
  assert.deepEqual([waar(EIGEN).length, waar(box).length], [2, 6]);
  assert.equal((await call("GET", "/api/mail/messages?folder=inbox&postvak=alle")).filter((m: any) => m.subject === "Net binnen").length, 1);

  // En weer terug.
  await call("PUT", "/api/gmail", { apart: false }); await sync();
  assert.deepEqual(waar(EIGEN), [...vanGmail, ...vanMij, "Net binnen"].sort());
});
