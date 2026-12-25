/** Het keukenscherm: koppelen met een code die één keer werkt, wat er te zien is, afvinken, en ontkoppelen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keuken-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagVan, weekdag } = await import("../src/gezin/basis.js");
const { begin } = await import("../src/gezin/week.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", noor = "", noorId = 0, groep = 0, koekje = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar, code = 200) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const formulier = (url: string, velden: Record<string, string>, cookie = koekje, ip = "192.0.2.1") => app.inject({ method: "POST", url, remoteAddress: ip, payload: new URLSearchParams(velden).toString(), headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) } });
const scherm = async (cookie = koekje) => (await app.inject({ url: "/d/keuken", headers: cookie ? { cookie } : {} })).body;
const vandaag = dagVan();

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "gezin" });
  noorId = (await doe("POST", "/api/users", { name: "Noor", localpart: "noor", password: "noor-wachtwoord-1", invite: false })).user.id;
  noor = (await doe("POST", "/api/login", { user: "noor", password: "noor-wachtwoord-1" })).token;
  groep = (await doe("POST", "/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: noorId }], delen: ["calendar"] })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen: alleen een ouder maakt een code, en die werkt één keer", async () => {
  await doe("POST", "/api/gezin/schermen", { naam: "Keuken" }, noor, 403);
  assert.match(await scherm(""), /name="code"/);
  const c = await doe("POST", "/api/gezin/schermen", { naam: "Keuken" });
  assert.match(c.code, /^\d{8}$/); assert.ok(c.adres.endsWith("/d/keuken")); assert.deepEqual(await doe("GET", "/api/gezin/schermen"), []);
  for (const t of ["api_operations", "keukenschermen"]) assert.ok(!JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes(c.code), `${t} bevat de code`);
  assert.equal((await formulier("/d/keuken/koppel", { code: "00000000" }, "", "192.0.2.9")).statusCode, 403);
  // Alleen de link openen koppelt nog niets: een voorbeeld in een chat mag de code niet opmaken.
  assert.match((await app.inject({ url: `/d/keuken?code=${c.code}` })).body, new RegExp(`value="${c.code}"`));
  const r = await formulier("/d/keuken/koppel", { code: `${c.code.slice(0, 4)} ${c.code.slice(4)}` }, "");
  assert.equal(r.statusCode, 303); const zet = String(r.headers["set-cookie"]); assert.match(zet, /HttpOnly/); assert.match(zet, /SameSite=Strict/); assert.match(zet, /Path=\/d\/keuken/);
  koekje = zet.split(";")[0]; assert.ok(!JSON.stringify(db.prepare("SELECT * FROM keukenschermen").all()).includes(koekje.split("=")[1]));
  assert.equal((await formulier("/d/keuken/koppel", { code: c.code }, "")).statusCode, 403);
  assert.equal((await doe("GET", "/api/gezin/schermen")).length, 1);
});

test("een verlopen code werkt niet", async () => {
  const c = await doe("POST", "/api/gezin/schermen", { naam: "Gang" }); db.prepare("UPDATE keukenschermen SET code_tot=1 WHERE sleutel_hash IS NULL").run();
  assert.equal((await formulier("/d/keuken/koppel", { code: c.code }, "")).statusCode, 403);
});

test("het scherm toont wat van het gezin is, en niets van iemand zelf", async () => {
  const agenda = (wie: number, naam: string) => Number(db.prepare("INSERT INTO calendars (name,color,user_id) VALUES (?,'#000',?)").run(naam, wie).lastInsertRowid), om10 = begin(vandaag) + 10 * 36e5;
  const zet = (cal: number, titel: string) => db.prepare("INSERT INTO events (uid,calendar_id,title,start,end,updated) VALUES (?,?,?,?,?,?)").run(titel, cal, titel, om10, om10 + 36e5, Date.now());
  zet(db.prepare("SELECT id FROM calendars WHERE user_id=?").pluck().get(groep) as number, "Zwemles <b>"); zet(agenda(1, "Prive"), "Geheime afspraak");
  const gedeeld = agenda(noorId, "School"); zet(gedeeld, "Schoolreis");
  assert.doesNotMatch(await scherm(), /Schoolreis/);
  db.prepare("INSERT INTO groep_delingen (groep_id,kind,resource_id,owner_id,role,created) VALUES (?,'calendar',?,?,'read',?)").run(groep, gedeeld, noorId, Date.now());
  await doe("POST", "/api/gezin/gegevens", { naam: "Alarmcode", waarde: "4711" });
  const s = await scherm(); assert.match(s, /Zwemles &lt;b&gt;/); assert.match(s, /Schoolreis/); assert.doesNotMatch(s, /Geheime afspraak|4711|Alarmcode/);
});

test("boodschappen erbij en afvinken, klusjes afvinken zonder iemand geld te geven", async () => {
  assert.equal((await formulier("/d/keuken/erbij", { tekst: "2 melk, brood" })).statusCode, 303); assert.match(await scherm(), /brood/);
  const id = db.prepare("SELECT id FROM boodschappen WHERE naam='brood'").pluck().get() as string;
  await formulier("/d/keuken/boodschap", { id }, ""); assert.equal(db.prepare("SELECT af FROM boodschappen WHERE id=?").pluck().get(id), null);
  await formulier("/d/keuken/boodschap", { id }); assert.ok(db.prepare("SELECT af FROM boodschappen WHERE id=?").pluck().get(id));
  const klus = async (naam: string, extra: object) => { await doe("POST", "/api/gezin/klusjes", { naam, ritme: "dag", dagen: [weekdag(vandaag)], ...extra }); return db.prepare("SELECT id FROM klusjes WHERE naam=?").pluck().get(naam) as string; };
  const afwas = await klus("Afwas", { wie: [noorId], centen: 50 }), auto = await klus("Auto wassen", { wie: [], centen: 200 });
  const s = await scherm(); assert.match(s, /Afwas/); assert.doesNotMatch(s, /Auto wassen/);
  await formulier("/d/keuken/klusje", { id: afwas }); await formulier("/d/keuken/klusje", { id: auto });
  assert.deepEqual(db.prepare("SELECT klus_id, wie, goed FROM klus_gedaan").all(), [{ klus_id: afwas, wie: noorId, goed: 0 }]); assert.equal(db.prepare("SELECT COUNT(*) FROM zakgeld").pluck().get(), 0);
});

test("de sleutel opent alleen dit scherm, is te zien bij Wie heeft toegang en stopt meteen", async () => {
  assert.equal((await app.inject({ url: "/api/gezin", headers: { cookie: koekje } })).statusCode, 401);
  const l = (await doe("GET", "/api/toegang")).links.filter((x: { soort: string }) => x.soort === "keuken"); assert.equal(l.length, 1); assert.equal(l[0].van, "Thuis");
  assert.ok((await doe("GET", "/api/logboek")).regels.some((r: { soort: string }) => r.soort === "keuken-bij"));
  await doe("PUT", "/api/gebruik", { onderdelen: { thuis: false } }); assert.match(await scherm(), /name="code"/); await doe("PUT", "/api/gebruik", { onderdelen: { thuis: true } });
  await doe("DELETE", `/api/gezin/schermen/${l[0].id}`, undefined, noor, 403);
  await doe("DELETE", `/api/toegang/keuken/${l[0].id}`); assert.match(await scherm(), /name="code"/);
});
