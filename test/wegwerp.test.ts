import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { freePort } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-wegwerp-")), poort = await freePort();
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "weg.test"; process.env.MAIL_FROM = "owner@weg.test"; process.env.SMTP_PORT = String(poort);
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { adresFout, deleteUserData, recipientUser } = await import("../src/users.js");
const { startSmtpServer } = await import("../src/mail/smtp.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { bedenk } = await import("../src/mail/wegwerp.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, bram: string, smtp: ReturnType<typeof startSmtpServer>, nr = 0;
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const naar = (adres: string) => deliverInbound(withEnvelope(Buffer.from(`From: Winkel <shop@ver.test>\r\nTo: ${adres}\r\nSubject: Bestelling\r\nMessage-ID: <w${++nr}@ver.test>\r\n\r\nHoi\r\n`), [adres]));
/** Wat de mailserver van buiten zegt op RCPT TO. */
const vraag = (adres: string) => new Promise<number>((klaar, mis) => {
  const s = net.connect(poort, "127.0.0.1"), stappen = ["EHLO x.test", "MAIL FROM:<shop@ver.test>", `RCPT TO:<${adres}>`]; let buf = "";
  s.on("error", mis); s.on("data", (d) => { buf += d; const m = /^(\d{3}) .*\r\n$/m.exec(buf); if (!m) return; buf = ""; const st = stappen.shift(); if (st) s.write(`${st}\r\n`); else { s.end("QUIT\r\n"); klaar(Number(m[1])); } });
});

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); smtp = startSmtpServer(); setMailOut(false);
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); bram = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { await new Promise<void>((r) => smtp.close(() => r())); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een adres maken: herkenbaar, niet te raden en nooit van een ander", async () => {
  assert.match(bedenk("Bol.com"), /^bol-com-[a-z2-9]{5}$/); assert.match(bedenk("Café Één"), /^cafe-een-/); assert.match(bedenk("日本"), /^post-/); for (let i = 0; i < 50; i++) assert.equal(adresFout(bedenk("x".repeat(60))), null);
  ok(await call("POST", "/api/mail/wegwerp", { doel: "  " }), 400);
  const a = ok(await call("POST", "/api/mail/wegwerp", { doel: "Bol.com" }, bram)); assert.match(a.adres, /^bol-com-.*@weg\.test$/); assert.match(adresFout(a.id)!, /al in gebruik/);
  assert.deepEqual(ok(await call("GET", "/api/mail/wegwerp")).adressen, []); ok(await call("PATCH", `/api/mail/wegwerp/${a.id}`, { aan: false }), 404);
});

test("mail komt in de inbox van de maker; uitgezet komt er niets meer bij, ook niet bij de eigenaar", async () => {
  const a = ok(await call("GET", "/api/mail/wegwerp", undefined, bram)).adressen[0], [id] = await naar(a.adres);
  assert.deepEqual(db.prepare("SELECT user_id, folder FROM messages WHERE id=?").get(id), { user_id: 2, folder: "inbox" });
  const m = ok(await call("GET", `/api/mail/messages/${id}`, undefined, bram)); assert.equal(m.wegwerp.doel, "Bol.com"); assert.equal(m.has_others, false, "je eigen wegwerpadres is geen andere ontvanger"); assert.equal(m.wegwerp.aantal, 1);
  assert.equal(recipientUser(a.adres), 2); ok(await call("PATCH", `/api/mail/wegwerp/${a.id}`, { aan: false }, bram)); assert.equal(recipientUser(a.adres), null);
  // Al aangenomen voordat het uitging: nog steeds van Bram.
  const [later] = await naar(a.adres); assert.equal(db.prepare("SELECT user_id FROM messages WHERE id=?").pluck().get(later), 2); ok(await call("PATCH", `/api/mail/wegwerp/${a.id}`, { aan: true }, bram));
});

test("van buiten pas als mail naar buiten openstaat; binnen de cloud meteen", async () => {
  const a = ok(await call("GET", "/api/mail/wegwerp", undefined, bram)).adressen[0];
  assert.equal(await vraag(a.adres), 550); assert.equal(await vraag("bram@weg.test"), 250);
  ok(await call("POST", "/api/mail/send", { to: [a.adres], subject: "Van binnen", text: "Hoi" })); for (let i = 0; i < 50 && !db.prepare("SELECT 1 FROM messages WHERE user_id=2 AND subject='Van binnen'").get(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE user_id=2 AND subject='Van binnen'").get());
  setMailOut(true); assert.equal(await vraag(a.adres), 250); ok(await call("PATCH", `/api/mail/wegwerp/${a.id}`, { aan: false }, bram)); assert.equal(await vraag(a.adres), 550); setMailOut(false);
});

test("na het verwijderen van een gebruiker komt zijn wegwerpadres bij niemand uit", async () => {
  const a = ok(await call("GET", "/api/mail/wegwerp", undefined, bram)).adressen[0]; ok(await call("PATCH", `/api/mail/wegwerp/${a.id}`, { aan: true }, bram));
  deleteUserData(2); assert.equal(recipientUser(a.adres), null); assert.ok(adresFout(a.id));
});
