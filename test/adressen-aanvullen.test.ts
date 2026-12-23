/** Aan wie een antwoord gaat, en welke adressen je tijdens het typen krijgt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aanvullen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0, n = 0;
const call = async (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const get = async (url: string, token = owner) => { const r = await call("GET", url, undefined, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const store = async (headers: string[], opts: Parameters<typeof storeRawMessage>[1] = {}) => (await storeRawMessage(Buffer.from([`Message-ID: <a${++n}@x.test>`, "Subject: Hoi", ...headers, "", "Hallo"].join("\r\n")), opts))!;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = (await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).json().user.id;
  lid = (await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).json().token;
  setSetting("gmail_address", "rene.prive@gmail.test");
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("antwoorden gaat naar Reply-To; allen laat je eigen adressen en dubbele weg", async () => {
  const id = await store(["From: Anna <anna@x.test>", "Reply-To: Anna werk <werk@x.test>", 'To: rene@huis.test, "Jansen, Piet" <piet@x.test>, Rene.Prive@gmail.test, lid@huis.test', "Cc: PIET@x.test, rene+lijst@huis.test, Klaas <klaas@x.test>"]);
  assert.deepEqual(await get(`/api/mail/messages/${id}/recipients`), { reply: ["Anna werk <werk@x.test>"], all: { to: ["Anna werk <werk@x.test>", "Jansen Piet <piet@x.test>", "lid@huis.test"], cc: ["Klaas <klaas@x.test>"] } });
  assert.equal((await get(`/api/mail/messages/${id}`)).has_others, true);
  assert.equal((await call("GET", `/api/mail/messages/${id}/recipients`, undefined, lid)).statusCode, 404, "niet van een ander");
});

test("alleen aan jou: geen allen; op je eigen bericht antwoord je de ontvangers", async () => {
  const alleen = await store(["From: anna@x.test", "To: rene@huis.test"]);
  assert.equal((await get(`/api/mail/messages/${alleen}`)).has_others, false);
  assert.deepEqual((await get(`/api/mail/messages/${alleen}/recipients`)).reply, ["anna@x.test"]);
  const eigen = await store(["From: rene@huis.test", "To: Bea <bea@x.test>", "Cc: cor@x.test"], { folder: "sent" });
  assert.deepEqual(await get(`/api/mail/messages/${eigen}/recipients`), { reply: ["Bea <bea@x.test>"], all: { to: ["Bea <bea@x.test>"], cc: ["cor@x.test"] } });
});

test("aanvullen: contacten eerst, dan aan wie je schreef, geen robots, spam of andermans adressen", async () => {
  await call("POST", "/api/contacts", { name: "Zoë Vos", email: "zoe@x.test" });
  await store(["From: rene@huis.test", "To: Zora <zora@x.test>"], { folder: "sent" });
  await store(["From: Zoef <zoef@x.test>", "To: rene@huis.test"]);
  await store(["From: Zo <noreply@zo.test>", "To: rene@huis.test"]);
  await store(["From: Zo Spam <zo@spam.test>", "To: rene@huis.test"], { folder: "spam" });
  await store(["From: Zorro <zorro@x.test>", "To: lid@huis.test"], { userId: lidId });
  assert.deepEqual(await get("/api/mail/addresses?q=zo"), ["Zoë Vos <zoe@x.test>", "Zora <zora@x.test>", "Zoef <zoef@x.test>"]);
  assert.deepEqual(await get("/api/mail/addresses?q=zoe%20vo"), ["Zoë Vos <zoe@x.test>"]);
  assert.deepEqual(await get("/api/mail/addresses?q=zo", lid), ["Zorro <zorro@x.test>"]);
  assert.deepEqual(await get("/api/mail/addresses?q=rene"), [], "je eigen adres niet");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM mail_outbox").get() as { n: number }).n, 0);
});
