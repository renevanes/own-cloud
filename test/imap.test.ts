import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-imap-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { startImapServer, tokenize } = await import("../src/mail/imap/server.js");
const { startSubmissionServer } = await import("../src/mail/submission.js");
const { ImapFlow } = await import("imapflow");
const nodemailer = (await import("nodemailer")).default;

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, imap: net.Server, submit: ReturnType<typeof startSubmissionServer>, port = 0, smtpPort = 0;
let user = "", pass = "";
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${owner}` } });
const client = (p = pass) => new ImapFlow({ host: "127.0.0.1", port, secure: false, doSTARTTLS: false, auth: { user, pass: p }, logger: false, disableAutoIdle: true } as any);

const multipart = Buffer.from([
  "From: Anna <anna@outside.test>", "To: owner@family.test", "Subject: =?UTF-8?Q?Foto's_van_de_verjaardag?=", "Date: Fri, 18 Dec 2026 10:00:00 +0000",
  "Message-ID: <multi-1@outside.test>", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="grens"', "",
  "--grens", "Content-Type: text/plain; charset=utf-8", "", "Hoi, hierbij de foto's.", "--grens",
  'Content-Type: application/pdf; name="uitnodiging.pdf"', "Content-Transfer-Encoding: base64", 'Content-Disposition: attachment; filename="uitnodiging.pdf"', "",
  Buffer.from("%PDF-1.4 test").toString("base64"), "--grens--", "",
].join("\r\n"));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  imap = startImapServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!;
  await new Promise((r) => imap.once("listening", r)); port = (imap.address() as net.AddressInfo).port;
  submit = startSubmissionServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!;
  await new Promise((r) => setTimeout(r, 100)); smtpPort = ((submit as any).server.address() as net.AddressInfo).port;
  const r = await call("POST", "/api/security/credentials", { password: "long-test-password", label: "Thunderbird", scopes: ["mail"] });
  assert.equal(r.statusCode, 200, r.body); user = r.json().username; pass = r.json().password;
  await deliverInbound(withEnvelope(Buffer.from("From: a@outside.test\r\nTo: owner@family.test\r\nSubject: Eerste\r\nMessage-ID: <een@x>\r\nDate: Thu, 17 Dec 2026 09:00:00 +0000\r\n\r\nhallo daar"), ["owner@family.test"]));
  await deliverInbound(withEnvelope(multipart, ["owner@family.test"]));
});
after(async () => { imap.close(); submit?.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("tokenize: haken, aanhalingstekens, letterlijk blok en BODY[...]", () => {
  const t = tokenize('1:* (UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]<0.100>) "a \\"b\\"" \u00000\u0000 NIL', [Buffer.from("x")]);
  assert.deepEqual(t[0], "1:*");
  assert.deepEqual(t[1], ["UID", "BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]<0.100>"]);
  assert.equal(t[2], 'a "b"'); assert.ok(Buffer.isBuffer(t[3])); assert.equal(t[4], null);
});

test("inloggen alleen met een app-wachtwoord met recht op mail", async () => {
  await assert.rejects(client("verkeerd").connect());
  const dav = await call("POST", "/api/security/credentials", { password: "long-test-password", label: "Agenda", scopes: ["caldav"] });
  await assert.rejects(client(dav.json().password).connect(), "agenda-wachtwoord geeft geen toegang tot mail");
  const c = client(); await c.connect(); await c.logout();
});

test("mappen, berichten lezen, vlaggen en zoeken met een echt IMAP-programma", async () => {
  const c = client(); await c.connect();
  try {
    const boxes = await c.list();
    const byUse = Object.fromEntries(boxes.filter((b) => b.specialUse).map((b) => [b.specialUse, b.path]));
    assert.deepEqual(byUse, { "\\Inbox": "INBOX", "\\Drafts": "Drafts", "\\Sent": "Sent", "\\Archive": "Archive", "\\Junk": "Junk", "\\Trash": "Trash" });
    const box = await c.mailboxOpen("INBOX");
    assert.equal(box.exists, 2);
    const msgs = [];
    for await (const m of c.fetch("1:*", { uid: true, flags: true, envelope: true, bodyStructure: true, size: true })) msgs.push(m);
    assert.equal(msgs.length, 2);
    const multi = msgs.find((m) => m.envelope?.messageId === "<multi-1@outside.test>")!;
    assert.equal(multi.envelope!.subject, "Foto's van de verjaardag");
    assert.equal(multi.envelope!.from![0].address, "anna@outside.test");
    assert.equal(multi.bodyStructure!.type, "multipart/mixed");
    assert.equal(multi.bodyStructure!.childNodes![1].type, "application/pdf");
    assert.equal(multi.bodyStructure!.childNodes![1].dispositionParameters?.filename, "uitnodiging.pdf");
    assert.ok(!multi.flags!.has("\\Seen"));

    const part = await c.download(String(multi.uid), "2", { uid: true });
    const chunks: Buffer[] = []; for await (const x of part.content) chunks.push(x as Buffer);
    assert.equal(Buffer.concat(chunks).toString(), "%PDF-1.4 test", "bijlage gedecodeerd");
    const src = await c.fetchOne(String(multi.uid), { source: true }, { uid: true });
    assert.ok(src && src.source!.equals(multipart.subarray(0)) || src!.source!.toString().includes("Hoi, hierbij"));

    await c.messageFlagsAdd(String(multi.uid), ["\\Seen", "\\Flagged"], { uid: true });
    const row = db.prepare("SELECT is_read, is_starred FROM messages WHERE message_id='<multi-1@outside.test>'").get() as any;
    assert.deepEqual([row.is_read, row.is_starred], [1, 1], "vlaggen staan ook in de app");

    assert.deepEqual(await c.search({ seen: false }, { uid: true }), [msgs.find((m) => m !== multi)!.uid]);
    assert.deepEqual(await c.search({ subject: "verjaardag" }, { uid: true }), [multi.uid]);
    assert.deepEqual(await c.search({ subject: "vérjáardag" }, { uid: true }), [multi.uid], "accenten maken niet uit");
    assert.deepEqual(await c.search({ since: new Date("2026-12-18") }, { uid: true }), [multi.uid]);
  } finally { await c.logout(); }
});

test("verplaatsen, weggooien en concepten bewaren", async () => {
  const c = client(); await c.connect();
  try {
    await c.mailboxOpen("INBOX");
    const first = (await c.search({ subject: "Eerste" }, { uid: true }))[0];
    const moved = await c.messageMove(String(first), "Archive", { uid: true });
    assert.ok(moved && moved.uidMap && moved.uidMap.size === 1);
    assert.equal((db.prepare("SELECT folder FROM messages WHERE message_id='<een@x>'").get() as any).folder, "archive");
    assert.equal((await c.status("Archive", { messages: true })).messages, 1);

    // Weggooien in de inbox: gaat naar de prullenbak (zoals in de app), niet meteen echt weg.
    const multi = (await c.search({ all: true }, { uid: true }))[0];
    await c.messageDelete(String(multi), { uid: true });
    assert.equal((db.prepare("SELECT folder FROM messages WHERE message_id='<multi-1@outside.test>'").get() as any).folder, "trash");

    const draft = (n: number) => `From: owner@family.test\r\nTo: x@outside.test\r\nSubject: Concept\r\nMessage-ID: <concept@family.test>\r\nDate: Sat, 19 Dec 2026 10:00:00 +0000\r\n\r\nversie ${n}\r\n`;
    const a1 = await c.append("Drafts", draft(1), ["\\Seen"]);
    assert.ok(a1 && a1.uid);
    await c.append("Drafts", draft(2), ["\\Seen"]);
    const drafts = db.prepare("SELECT body_text FROM messages WHERE folder='drafts'").all() as any[];
    assert.equal(drafts.length, 1, "nieuwe versie vervangt de oude");
    assert.match(drafts[0].body_text, /versie 2/);
  } finally { await c.logout(); }
});

test("IDLE meldt nieuwe mail", async () => {
  const c = client(); await c.connect();
  try {
    await c.mailboxOpen("INBOX");
    const seen = new Promise<number>((resolve) => c.on("exists", (d: any) => resolve(d.count)));
    void c.idle();
    await new Promise((r) => setTimeout(r, 100));
    await deliverInbound(withEnvelope(Buffer.from("From: b@outside.test\r\nTo: owner@family.test\r\nSubject: Nieuw\r\nMessage-ID: <nieuw@x>\r\n\r\nhoi"), ["owner@family.test"]));
    const count = await Promise.race([seen, new Promise<number>((_, rej) => setTimeout(() => rej(new Error("geen melding")), 3000))]);
    assert.equal(count, 1);
  } finally { await c.logout(); }
});

test("versturen vanuit een mailprogramma: eigen adres verplicht, daarna in het postvak uit", async () => {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('mail_out', 'on')").run();
  const t = (p = pass) => nodemailer.createTransport({ host: "127.0.0.1", port: smtpPort, secure: false, ignoreTLS: true, auth: { user, pass: p } });
  await assert.rejects(t("fout").sendMail({ from: "owner@family.test", to: "x@outside.test", subject: "x", text: "x" }), /535|app-wachtwoord/);
  await assert.rejects(t().sendMail({ from: "iemand@anders.test", to: "x@outside.test", subject: "x", text: "x" }), /eigen adres/);
  await assert.rejects(t().sendMail({ envelope: { from: "owner@family.test", to: ["x@outside.test"] }, from: "baas@anders.test", to: "x@outside.test", subject: "x", text: "x" } as any), /eigen adres/);
  const info = await t().sendMail({ from: "Owner <owner@family.test>", to: "x@outside.test", bcc: "geheim@outside.test", subject: "Vanuit Thunderbird", text: "hallo" });
  assert.equal(info.accepted.length, 2);
  const row = db.prepare("SELECT o.id, o.raw_path, o.mail FROM mail_outbox o ORDER BY created DESC LIMIT 1").get() as any;
  const { processOutbox } = await import("../src/mail/outbox.js"); await processOutbox(row.id);
  assert.equal(JSON.parse(row.mail).subject, "Vanuit Thunderbird");
  const raw = fs.readFileSync(path.join(process.env.DATA_DIR!, row.raw_path), "utf8");
  assert.doesNotMatch(raw, /^Bcc:/im, "Bcc staat niet in het bericht");
  const rcpts = (db.prepare("SELECT address FROM mail_delivery d JOIN mail_outbox o ON o.id=d.outbox_id WHERE o.mail LIKE '%Vanuit Thunderbird%' ORDER BY address").all() as any[]).map((r) => r.address);
  assert.deepEqual(rcpts, ["geheim@outside.test", "x@outside.test"]);
});
