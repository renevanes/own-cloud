import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proefDienst } from "./helpers/dienst.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-cijfers-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "cijfers.test"; process.env.MAIL_FROM = "owner@cijfers.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { verslag, verstuurVerslag } = await import("../src/cijfers/index.js");
const { maandVan } = await import("../src/cijfers/lijst.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, bram: string;
const call = async (method: string, payload?: unknown, t = token, code = 200) => { const r = await app.inject({ method: method as any, url: "/api/gebruikscijfers", payload: payload as any, headers: { authorization: `Bearer ${t}` } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const aantal = () => db.prepare("SELECT COUNT(*) FROM gebruikscijfers").pluck().get();
const vorige = maandVan(new Date(new Date().toISOString().slice(0, 7) + "-01T00:00:00Z").getTime() - 1);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); bram = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("er wordt niets geteld tot iemand het zelf aanzet, en uitzetten wist alles", async () => {
  assert.equal((await call("GET")).aan, false); await call("POST", { functie: "mail" }); assert.equal(aantal(), 0);
  await call("PUT", { aan: true }); assert.equal((await call("GET", undefined, bram)).aan, false, "de eigenaar kan het niet voor een ander aanzetten");
  await call("POST", { functie: "mail" }); await call("POST", { functie: "mail" }); await call("POST", { functie: "mail" }, bram); assert.equal(aantal(), 1);
  for (const f of ["geheim-woord", "deel-onbekend", "Mail", "constructor", "__proto__"]) await call("POST", { functie: f }); assert.equal(aantal(), 1);
  await call("POST", { functie: "x".repeat(41) }, token, 400);
  const s = await call("GET"); assert.deepEqual(s.gemeten, ["Mail"]); assert.equal(s.aanbieder, false); assert.ok(s.kan.includes("Agenda"));
  await call("PUT", { aan: false }); assert.equal(aantal(), 0);
});

test("na afloop van de maand gaat er één optelling weg, zonder personen", async () => {
  const zet = (u: number, m: string, f: string) => db.prepare("INSERT INTO gebruikscijfers VALUES (?,?,?)").run(u, m, f), vul = () => { zet(1, vorige, "mail"); zet(2, vorige, "mail"); zet(2, vorige, "agenda"); };
  vul(); zet(1, maandVan(Date.now()), "taken"); const wil = { maand: vorige, mensen: 2, functies: { agenda: 1, mail: 2 } };
  assert.deepEqual(verslag(), wil);
  const weg: unknown[] = []; await verstuurVerslag(async (v) => { weg.push(v); return 500; }); assert.equal(aantal(), 4, "bij een nee blijft het staan");
  await verstuurVerslag(async (v) => { weg.push(v); return 200; }); assert.deepEqual(weg, [wil, wil]); assert.equal(aantal(), 1, "deze maand loopt nog"); assert.equal(verslag(), null);
  vul(); await verstuurVerslag(async () => { throw new Error("weg"); }); assert.equal(aantal(), 1, "liever missen dan dubbel tellen");
  vul(); await verstuurVerslag(null); assert.equal(aantal(), 1); zet(1, "2020-01", "mail"); await verstuurVerslag(async () => { throw new Error("te oud om te sturen"); }); assert.equal(aantal(), 1);
  zet(2, vorige, "mail"); deleteUserData(2); assert.equal(aantal(), 1);
});

test("de Dienst telt op zonder te bewaren van wie, en laat pas iets zien bij genoeg clouds", async (t) => {
  const d = await proefDienst(); t.after(() => d.stop());
  const beheer = d.medewerker("support", "Sam"), k = Array.from({ length: 5 }, (_, i) => d.klant(`k${i}`)), stuur = (i: number, body: object) => d.api("POST", `/v1/orders/${k[i].order}/gebruik`, body, k[i].cloud);
  const goed = { maand: vorige, mensen: 4, functies: { mail: 4, agenda: 1 } }, zien = async () => (await d.ok("GET", "/v1/admin/clouds", undefined, beheer.auth)).gebruik;
  for (const f of [{ ...goed, maand: maandVan(Date.now()) }, { ...goed, maand: "2020-01" }, { ...goed, mensen: 0 }, { ...goed, functies: { mail: 5 } }, { ...goed, functies: { "jan@test.nl": 1 } }, {}]) assert.equal((await stuur(0, f)).status, 400);
  assert.equal((await d.api("POST", `/v1/orders/${k[0].order}/gebruik`, goed, k[1].cloud)).status, 403);
  for (let i = 0; i < 4; i++) assert.equal((await stuur(i, i ? { ...goed, functies: { mail: 4 } } : goed)).status, 200);
  assert.deepEqual(await zien(), { maand: null, minstens: 5 });
  assert.equal((await stuur(4, { ...goed, functies: { mail: 2 } })).status, 200);
  assert.deepEqual(await zien(), { maand: vorige, mensen: 20, clouds: 5, minstens: 5, functies: [{ naam: "Mail", pct: 90 }] }, "Agenda kwam van één cloud en blijft dus weg");
  assert.ok(!JSON.stringify(d.db.prepare("SELECT * FROM functiegebruik").all()).includes(k[0].order));
});
