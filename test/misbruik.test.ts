/** Misbruik tegenhouden: slot en limiet op mail naar buiten, en de rem op wachtwoorden raden. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "misbruik-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { setSetting, db } = await import("../src/db.js");
const { countMailOut, mailOutOpen, OUT_PER_DAY, OUT_PER_HOUR } = await import("../src/mail/slot.js");
const { visitorKey } = await import("../src/net.js");
const { sendNotice } = await import("../src/mail/send.js");
const { submitRaw } = await import("../src/mail/submission.js");

const PW = "een-heel-lang-wachtwoord";
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const login = (password: string, ip: string) => app.inject({ method: "POST", url: "/api/login", payload: { password }, headers: { "x-forwarded-for": ip }, remoteAddress: "127.0.0.1" });
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const send = (to: string[]) => call("POST", "/api/mail/send", { to, subject: "Hoi", text: "Hallo" });

before(async () => { app = await buildApp(); setPassword(PW); token = (await login(PW, "198.51.100.1")).json().token; });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder mailserver gaat er niets naar buiten; mail binnen de cloud werkt", async () => {
  assert.equal(mailOutOpen(), false);
  assert.equal((await send(["iemand@elders.test"])).statusCode, 403);
  assert.equal((await send(["rene@slot.test", "iemand@elders.test"])).statusCode, 403);
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0);
  assert.equal((await send(["rene@slot.test"])).json().status, "sent");
  await assert.rejects(sendNotice("iemand@elders.test", "x", "y"), /staat uit/);
  await assert.rejects(submitRaw(1, "rene@slot.test", ["iemand@elders.test"], Buffer.from("From: rene@slot.test\r\nTo: iemand@elders.test\r\nSubject: x\r\n\r\nx")), { responseCode: 550 });
});

test("een mailserver instellen opent het slot niet; dat kan alleen met het wachtwoord", async () => {
  assert.equal((await call("PUT", "/api/settings", { relay: { host: "127.0.0.1", port: 1, user: "u", password: "geheim" } })).statusCode, 200);
  assert.equal(mailOutOpen(), false);
  for (const body of [{ open: true }, { open: true, password: "verkeerd-wachtwoord" }]) assert.equal((await call("POST", "/api/security/mail-out", body)).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/api/security/mail-out", payload: { open: true, password: PW } })).statusCode, 401);
  assert.equal(mailOutOpen(), false);
  assert.equal((await call("POST", "/api/security/mail-out", { open: true, password: PW })).json().open, true);
  assert.equal((await call("GET", "/api/settings")).json().mailOut.open, true);
  const sent = (await send(["iemand@elders.test"])).json();
  assert.equal(sent.status, "retry");

  // Dicht: ook wat al klaarstond gaat niet meer weg.
  assert.equal((await call("POST", "/api/security/mail-out", { open: false })).json().open, false);
  await call("POST", `/api/mail/outbox/${sent.outboxId}/retry`);
  assert.match(String(db.prepare("SELECT error FROM mail_delivery WHERE outbox_id=?").pluck().get(sent.outboxId)), /staat uit/);
});

test("het bewaarde wachtwoord van de mailserver gaat niet mee naar een andere server", async () => {
  await call("PUT", "/api/settings", { relay: { host: "127.0.0.1", port: 2, user: "u" } });
  assert.equal((await call("GET", "/api/settings")).json().relay.hasPassword, true);
  await call("PUT", "/api/settings", { relay: { host: "elders.test", port: 25, user: "u" } });
  assert.equal((await call("GET", "/api/settings")).json().relay.hasPassword, false);
});

test("limiet per uur en per dag, ook als het postvak uit wordt geleegd", async () => {
  const t = Date.UTC(2030, 0, 1, 12);
  for (let h = 0; h < OUT_PER_DAY / OUT_PER_HOUR; h++) {
    countMailOut(7, OUT_PER_HOUR, t + h * 3600e3);
    assert.throws(() => countMailOut(7, 1, t + h * 3600e3), { statusCode: 429 });
  }
  assert.throws(() => countMailOut(7, 1, t + 10 * 3600e3), /morgen/);
  countMailOut(8, 1, t); countMailOut(7, 1, t + 24 * 3600e3);

  setSetting("mail_out", "on"); setSetting("mail_relay", "smtp://127.0.0.1:1"); setSetting("mail_out_count_1", "{}");
  const many = (n: number) => Array.from({ length: OUT_PER_HOUR }, (_, i) => `a${i}-${n}@elders.test`);
  const first = await send(many(1)); assert.equal(first.statusCode, 200);
  assert.equal((await call("DELETE", `/api/mail/outbox/${first.json().outboxId}`)).statusCode, 200);
  assert.equal((await send(["nog-een@elders.test"])).statusCode, 429);
  assert.equal((await send(["rene@slot.test"])).statusCode, 200);
});

test("raden vanaf veel adressen stopt, maar waar je al inlogde kun je blijven inloggen", async () => {
  let blocked = 0;
  for (let i = 0; i < 55; i++) if ((await login("fout-wachtwoord", `203.0.113.${i + 1}`)).statusCode === 429) blocked++;
  assert.equal(blocked, 5);
  assert.equal((await login(PW, "203.0.113.200")).statusCode, 429);
  assert.equal((await login(PW, "198.51.100.1")).statusCode, 200);
});

test("een heel IPv6-blok telt als één bezoeker", () => {
  assert.equal(visitorKey("2001:db8:1:2::1"), visitorKey("2001:0db8:1:2:aaaa:bbbb:cccc:dddd"));
  assert.notEqual(visitorKey("2001:db8:1:2::1"), visitorKey("2001:db8:1:3::1"));
  assert.equal(visitorKey("::ffff:192.0.2.1"), "192.0.2.1");
});
