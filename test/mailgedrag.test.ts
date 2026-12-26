/** Wat iemand zelf kiest over hoe Mail werkt: gelezen bij openen, archiveren na een antwoord. Zonder keuze blijft alles zoals het was. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailgedrag-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "gedrag.test", MAIL_FROM: "rene@gedrag.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { deleteUserData } = await import("../src/users.js");
const { STANDAARD } = (await import("../src/mail/gedrag.js")).mailgedrag;
let app: Awaited<ReturnType<typeof buildApp>>, rene = "", sanne = "", sanneId = 0, n = 0;
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const zet = (body: unknown, token = rene) => call("PUT", "/api/settings/mailgedrag", body, token);
const mijn = async (token = rene) => ({ ...STANDAARD, ...(await call("GET", "/api/me", undefined, token)).json().user.mailgedrag });
const mail = async (van = "anna@vriend.test") => (await storeRawMessage(Buffer.from(`Message-ID: <g${++n}@vriend.test>\r\nFrom: Anna <${van}>\r\nTo: rene@gedrag.test\r\nSubject: Bericht ${n}\r\n\r\nHallo`)))!;
const rij = (id: number) => db.prepare("SELECT is_read, folder FROM messages WHERE id = ?").get(id);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); rene = createToken();
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
  sanneId = (await call("GET", "/api/me", undefined, sanne)).json().user.id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("ieder zijn eigen keuzes, per stuk te wijzigen en terug te zetten", async () => {
  assert.deepEqual(await mijn(), STANDAARD);
  await zet({ gelezen: "zelf", ochtend: "07:30" }); await zet({ rechts: "gelezen" });
  assert.deepEqual(await mijn(), { ...STANDAARD, gelezen: "zelf", ochtend: "07:30", rechts: "gelezen" });
  assert.deepEqual(await mijn(sanne), STANDAARD);
  assert.deepEqual((await zet({ gelezen: null, ochtend: null, rechts: null })).json().mailgedrag, STANDAARD);
  for (const fout of [{ gelezen: "ooit" }, { ochtend: "25:00" }, { avond: "8" }, { iets: "ja" }]) assert.equal((await zet(fout)).statusCode, 400, JSON.stringify(fout));
  assert.equal((await zet({ gelezen: "zelf" }, "")).statusCode, 401);
});

test("openen zet een mail alleen op gelezen als je dat zo wilt", async () => {
  const id = await mail(), open = async () => (await call("GET", `/api/mail/messages/${id}`)).json().is_read;
  for (const keuze of ["zelf", "3", "10"]) { await zet({ gelezen: keuze }); assert.equal(await open(), 0); assert.equal((rij(id) as any).is_read, 0); }
  await zet({ gelezen: null }); assert.equal(await open(), 1); assert.equal((rij(id) as any).is_read, 1);
});

test("het bericht zegt of de afzender in je contacten staat", async () => {
  const id = await mail("Bekend@vriend.test"), contact = async () => (await call("GET", `/api/mail/messages/${id}`)).json().contact;
  assert.equal(await contact(), false);
  assert.equal((await call("POST", "/api/contacts", { name: "Bekend", email: "bekend@vriend.test" })).statusCode, 200);
  assert.equal(await contact(), true);
});

test("na een antwoord gaat de mail alleen uit de inbox als je dat koos", async () => {
  const antwoord = async (id: number) => (await call("POST", "/api/mail/later", { to: ["sanne@gedrag.test"], subject: "Re", text: "Ja", replyToId: id, sendAt: Date.now() + 5000 })).json();
  const een = await mail(); assert.equal((await antwoord(een)).gearchiveerd, undefined); assert.equal((rij(een) as any).folder, "inbox");
  await zet({ beantwoord: "archive" });
  const twee = await mail(); assert.equal((await antwoord(twee)).gearchiveerd, true); assert.equal((rij(twee) as any).folder, "archive");
  const drie = await mail(); db.prepare("UPDATE messages SET folder = 'trash' WHERE id = ?").run(drie);
  assert.equal((await antwoord(drie)).gearchiveerd, undefined); assert.equal((rij(drie) as any).folder, "trash");
  await zet({ beantwoord: null });
});

test("je keuzes gaan weg met je account", async () => {
  await zet({ gelezen: "zelf" }, sanne); const over = () => db.prepare("SELECT COUNT(*) FROM settings WHERE key = ?").pluck().get(`mailgedrag:${sanneId}`);
  assert.equal(over(), 1); deleteUserData(sanneId); assert.equal(over(), 0);
});
