/** Later versturen en terughalen: niets gaat te vroeg weg, en een teruggehaald bericht is compleet. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "later-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainOutbox } = await import("../src/mail/outbox.js");
const { storeRawMessage } = await import("../src/mail/store.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown, token = owner) => { const r = await call(method, url, payload, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const inbox = () => db.prepare("SELECT subject, date FROM messages WHERE folder='inbox' AND user_id=2").all() as { subject: string; date: number }[];
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  await ok("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await ok("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of ["mail_outbox", "mail_drafts", "messages"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("gaat pas weg op het gekozen moment, met die datum", async () => {
  const sendAt = Math.floor(Date.now() / 1000) * 1000 + 3600_000;
  const r = await ok("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: "Straks", text: "x", sendAt });
  assert.equal(r.status, "queued"); await drainOutbox(); assert.deepEqual(inbox(), []);
  assert.equal((await ok("GET", "/api/mail/outbox"))[0].sendAt, sendAt);
  assert.equal((await call("POST", `/api/mail/outbox/${r.outboxId}/retry`, {})).statusCode, 409);
  db.prepare("UPDATE mail_outbox SET next_attempt=1").run(); await drainOutbox();
  assert.deepEqual(inbox(), [{ subject: "Straks", date: sendAt }]);
  assert.equal((await call("POST", `/api/mail/outbox/${r.outboxId}/concept`, {})).statusCode, 409, "verstuurd is verstuurd");
});

test("na een paar tellen gaat het vanzelf, en /send blijft meteen versturen", async () => {
  const sendAt = Date.now() + 300;
  await ok("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: "Zo", text: "x", sendAt });
  assert.equal((await ok("POST", "/api/mail/send", { to: ["lid@huis.test"], subject: "Nu", text: "x" })).status, "sent");
  // Op een drukke machine duurt "Nu" soms langer dan die 300 ms; dan mag "Zo" er al zijn.
  const er = inbox().map((m) => m.subject), teVroeg = Date.now() < sendAt;
  assert.ok(er.includes("Nu")); if (teVroeg) assert.deepEqual(er, ["Nu"]);
  for (let i = 0; i < 50 && inbox().length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(inbox().length, 2);
});

test("terughalen geeft het hele bericht terug, met Bcc en bijlage, alleen aan de afzender", async () => {
  const orig = await storeRawMessage(Buffer.from("Message-ID: <o@x.test>\r\nFrom: lid@huis.test\r\nTo: rene@huis.test\r\nSubject: Vraag\r\n\r\nx"));
  const mail = { to: ["Lid <lid@huis.test>"], cc: [], bcc: ["rene@huis.test"], subject: "Re: Vraag", text: "Eén\n\nTwee", replyToId: orig, attachments: [{ filename: "a.txt", contentType: "text/plain", base64: Buffer.from("hoi").toString("base64") }] };
  const { outboxId } = await ok("POST", "/api/mail/later", { ...mail, sendAt: Date.now() + 3600_000 });
  assert.equal((await call("POST", `/api/mail/outbox/${outboxId}/concept`, {}, lid)).statusCode, 404);
  const back = await ok("POST", `/api/mail/outbox/${outboxId}/concept`, {});
  assert.deepEqual(back.mail, mail); assert.equal((await ok("GET", "/api/mail/drafts"))[0].id, back.id); assert.deepEqual(await ok("GET", "/api/mail/outbox"), []);
});

test("niet naar buiten als dat dicht is, niet verder dan een jaar en niet onbeperkt opsparen", async () => {
  const sendAt = Date.now() + 3600_000;
  assert.equal((await call("POST", "/api/mail/later", { to: ["a@elders.test"], subject: "x", text: "x", sendAt })).statusCode, 403);
  assert.equal((await call("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: "x", text: "x", sendAt: Date.now() + 400 * 864e5 })).statusCode, 400);
  assert.equal((await call("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: "x", text: "x" })).statusCode, 400);
  for (let i = 0; i < 50; i++) await ok("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: `${i}`, text: "x", sendAt });
  assert.equal((await call("POST", "/api/mail/later", { to: ["lid@huis.test"], subject: "x", text: "x", sendAt })).statusCode, 429);
});

test("vaste antwoorden: bewaren, zelfde naam vervangt, per gebruiker", async () => {
  await ok("POST", "/api/mail/templates", { name: "Groet", text: "Dag" }); await ok("POST", "/api/mail/templates", { name: " groet ", text: "Hoi", html: "<b>Hoi</b>" });
  const [t, ...rest] = await ok("GET", "/api/mail/templates"); assert.deepEqual([t.name, t.text, t.html, rest.length], ["groet", "Hoi", "<b>Hoi</b>", 0]);
  assert.deepEqual(await ok("GET", "/api/mail/templates", undefined, lid), []);
  await ok("DELETE", `/api/mail/templates/${t.id}`, undefined, lid); assert.equal((await ok("GET", "/api/mail/templates")).length, 1);
  await ok("DELETE", `/api/mail/templates/${t.id}`); assert.deepEqual(await ok("GET", "/api/mail/templates"), []);
});
