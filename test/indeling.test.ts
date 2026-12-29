import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-indeling-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "indeling.test";
process.env.MAIL_FROM = "owner@indeling.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
const zet = (body: unknown, token = owner) => call("PUT", "/api/settings/indeling", body, token);
const mijn = async (token = owner) => (await call("GET", "/api/me", undefined, token)).json().indeling;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
  sanneId = (await call("GET", "/api/me", undefined, sanne)).json().user.id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("indeling: ieder zijn eigen, per deel te wijzigen en terug te zetten", async () => {
  assert.deepEqual(await mijn(), {});
  const telefoon = { aan: ["mail", "taken"], uit: ["agenda"] }, computer = { aan: ["agenda"], uit: [] };
  assert.equal((await zet({ telefoon })).statusCode, 200);
  assert.equal((await zet({ computer, start: "mail" })).statusCode, 200);
  assert.deepEqual(await mijn(), { telefoon, computer, start: "mail" });
  assert.deepEqual(await mijn(sanne), {});
  await zet({ telefoon: null, start: null });
  assert.deepEqual(await mijn(), { computer });
});

test("indeling: niets anders dan namen, en alleen met een login", async () => {
  const eerst = await mijn();
  for (const fout of [{ telefoon: { aan: ["<img src=x>"], uit: [] } }, { telefoon: { aan: ["mail", "mail"], uit: [] } }, { start: "#mail" }, { telefoon: { aan: Array.from({ length: 121 }, (_, i) => `a${i}`), uit: [] } }])
    assert.equal((await zet(fout)).statusCode, 400, JSON.stringify(fout));
  assert.deepEqual(await mijn(), eerst);
  assert.equal((await zet({ start: "mail" }, "")).statusCode, 401);
});

test("indeling: de opbouw per scherm van een andere stijl; hoe die het doet komt mee, een onbekende stijl telt niet", async () => {
  assert.equal((await zet({ opbouw: { vandaag: "helder", balk: "gewoon" } })).statusCode, 200); const i = await mijn();
  assert.deepEqual(i.opbouw, { vandaag: "helder", balk: "gewoon" }); assert.deepEqual(Object.keys(i.opbouwen), ["helder"]); assert.ok(i.opbouwen.helder.vandaag.telefoon.includes("lucht"));
  await zet({ opbouw: { mail: "bestaatniet" } }); assert.deepEqual((await mijn()).opbouwen, {});
  for (const fout of [{ opbouw: { zolder: "helder" } }, { opbouw: { vandaag: "<b>" } }, { opbouw: "helder" }, { opbouwen: {} }]) assert.equal((await zet(fout)).statusCode, 400, JSON.stringify(fout));
  await zet({ opbouw: null }); const weg = await mijn(); assert.equal(weg.opbouw, undefined); assert.equal(weg.opbouwen, undefined);
});

test("indeling: ook een app van een ander kan in de balk, en /api/me zegt welke je hebt", async () => {
  const wie = async (token = owner) => (await call("GET", "/api/me", undefined, token)).json().user.apps;
  assert.deepEqual(await wie(), []);
  const { lijst } = (await call("GET", "/api/apps")).json(), { nr } = (await call("POST", "/api/apps", { pakket: lijst[0].pakket, rechten: [] })).json();
  assert.deepEqual(await wie(), [{ nr, naam: lijst[0].naam }]); assert.deepEqual(await wie(sanne), []);
  // Op de computer passen er veel naast elkaar, ook met alles aan.
  const aan = [`app-${nr}`, ...Array.from({ length: 60 }, (_, i) => `deel-x${i}`)];
  assert.equal((await zet({ computer: { aan, uit: [] } })).statusCode, 200); assert.deepEqual((await mijn()).computer.aan, aan);
  // Zet de eigenaar apps uit voor de anderen, dan hebben zij er geen meer om te openen.
  await call("POST", "/api/apps", { pakket: lijst[0].pakket, rechten: [] }, sanne); assert.equal((await wie(sanne)).length, 1);
  await call("PUT", "/api/beleid", { id: "apps", stand: "verplicht", waarde: "uit" }); assert.deepEqual(await wie(sanne), []); assert.equal((await wie()).length, 1);
});

test("indeling: gaat weg met de gebruiker", async () => {
  await zet({ start: "agenda" }, sanne);
  const bewaard = () => db.prepare("SELECT COUNT(*) FROM settings WHERE key = ?").pluck().get(`indeling:${sanneId}`);
  assert.equal(bewaard(), 1);
  deleteUserData(sanneId); assert.equal(bewaard(), 0);
});
