/** Wat van een groep is deelt een beheerder van die groep met een collega of een gast, namens de groep (src/sharing.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-uitdelen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "groep.test"; process.env.MAIL_FROM = "owner@groep.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, groep: number, delen: any;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const mens: Record<string, { id: number; token: string }> = {};
const deel = (kind: string, resourceId: number, member: string, token: string, role = "read") => call("POST", "/api/sharing", { kind, resourceId, member, role }, token);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  for (const n of ["sanne", "tim", "noor"]) { const id = ok(await call("POST", "/api/users", { name: n[0].toUpperCase() + n.slice(1), localpart: n, password: `${n}-password` })).user.id; mens[n] = { id, token: ok(await call("POST", "/api/login", { user: n, password: `${n}-password` })).token }; }
  const r = ok(await call("POST", "/api/groepen", { naam: "Verkoop", soort: "team", leden: [{ id: mens.sanne.id, beheer: true }, { id: mens.tim.id }], delen: ["file", "calendar", "tasklist"] })); groep = r.id; delen = r.groepen[0].delen;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen een beheerder die er zelf in zit deelt namens de groep", async () => {
  ok(await deel("tasklist", delen.tasklist, "noor", mens.tim.token), 403); ok(await deel("tasklist", delen.tasklist, "noor", mens.noor.token), 403);
  ok(await deel("tasklist", delen.tasklist, "noor", owner), 403); // de eigenaar van de cloud zit er niet in
  ok(await deel("tasklist", delen.tasklist, `groep:${groep}`, mens.sanne.token), 400); ok(await deel("tasklist", delen.tasklist, "tim", mens.sanne.token), 409); ok(await deel("tasklist", delen.tasklist, "sanne", mens.sanne.token), 400);
  const lijst = (t: string) => call("GET", "/api/taken/lijsten", undefined, t).then((r) => ok(r).find((l: any) => l.id === delen.tasklist)?.beheer);
  assert.deepEqual([await lijst(mens.sanne.token), await lijst(mens.tim.token)], [true, false]);
  assert.equal(ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, mens.sanne.token)).van.beheer, true); assert.equal(ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, mens.tim.token)).van.beheer, false);
});

test("een collega van buiten de groep krijgt één ding, en een beheerder stopt dat weer", async () => {
  const { id } = ok(await deel("tasklist", delen.tasklist, "noor", mens.sanne.token, "write"));
  assert.match(ok(await call("GET", "/api/meldingen", undefined, mens.noor.token)).items[0].titel, /^Sanne deelt een takenlijst/);
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, mens.noor.token));
  assert.equal(ok(await call("GET", "/api/meldingen", undefined, mens.sanne.token)).items[0].titel, "Noor doet mee", "de beheerder hoort het");
  ok(await call("POST", "/api/taken", { titel: "Bellen", lijst: delen.tasklist }, mens.noor.token)); ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, mens.noor.token), 404);
  const zie = async (t: string) => ok(await call("GET", "/api/sharing", undefined, t)).filter((s: any) => s.id === id).map((s: any) => [s.owner, s.member, s.beheer]);
  assert.deepEqual([await zie(mens.sanne.token), await zie(mens.tim.token), await zie(mens.noor.token)], [[["Verkoop", "Noor", true]], [], [["Verkoop", "Noor", false]]]);
  ok(await call("DELETE", `/api/sharing/${id}`, undefined, mens.tim.token), 404); ok(await call("DELETE", `/api/sharing/groep:${groep}:tasklist:${delen.tasklist}`, undefined, mens.sanne.token), 404);
  ok(await call("DELETE", `/api/sharing/${id}`, undefined, mens.sanne.token)); assert.equal(ok(await call("GET", "/api/taken/lijsten", undefined, mens.noor.token)).length, 1);
});

test("een gast in een map van de groep: alleen als je gasten mag uitnodigen", async () => {
  ok(await call("POST", "/api/gasten", { naam: "Klant", email: "klant@elders.test", dagen: 30 }));
  ok(await deel("file", delen.file, "klant@elders.test", mens.sanne.token), 403);
  ok(await call("PUT", "/api/beleid", { id: "gasten-uitnodigen", stand: "verplicht", waarde: true }));
  ok(await deel("file", delen.file, "klant@elders.test", mens.sanne.token));
  assert.equal(db.prepare("SELECT status FROM resource_shares WHERE kind='file' AND owner_id=? AND id NOT LIKE 'groep:%'").pluck().get(groep), "accepted");
  assert.ok(ok(await call("GET", "/api/toegang")).delen.length, "de eigenaar ziet het bij Wie heeft toegang");
});
