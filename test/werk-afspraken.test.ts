/** Weekstaat, soorten uren, vaste afspraken, urenbriefjes en abonnementen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "afspraken-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { abonnement, abonnementRonde, vergeetAbonnementRonde } = await import("../src/inkoop/abonnementen.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", klant = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const uur = (dag: string, minuten: number, o: object = {}) => doe("POST", "/api/uren", { klant, dag, minuten, ...o }), open = async () => (await doe("GET", `/api/facturen/open?klant=${klant}`)).items.reduce((n: number, x: { minuten: number }) => n + x.minuten, 0);

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); await doe("PUT", "/api/uren/keuzes", { tarief: 10000, reis: 50 });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  klant = (await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen" })).id;
});
beforeEach(() => { for (const t of ["uren", "uren_soort", "uren_dekking", "klant_afspraken", "urenbriefjes", "facturen", "factuur_bron", "factuur_herhalen", "inkoop", "leveranciers", "inkoop_los", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("file_links", "on"); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("soorten uren: reistijd tegen een eigen tarief, administratie nooit op een factuur", async () => {
  const r = await uur("2027-01-04", 60, { soort: "reis" }); assert.deepEqual([r.soort, r.tarief, r.declarabel], ["reis", 5000, true]);
  const a = await uur("2027-01-04", 30, { soort: "admin", declarabel: true }); assert.equal(a.declarabel, false); assert.equal(await open(), 60);
  const w = await doe("PATCH", `/api/uren/${a.id}`, { soort: "werk" }); assert.deepEqual([w.soort, w.tarief, w.declarabel], ["werk", 10000, true]); assert.equal((await doe("PATCH", `/api/uren/${r.id}`, { minuten: 90 })).tarief, 5000);
  const f = await doe("POST", "/api/facturen", { klant, tot: "2027-01-31" }); assert.deepEqual(f.regels.map((x: { tekst: string; prijs: number }) => [x.tekst, x.prijs]), [["Reistijd", 5000], ["Werkzaamheden", 10000]]);
});

test("weekstaat: in één keer nieuw, anders en weg, en niets als er iets niet mag", async () => {
  const a = await uur("2027-01-04", 60), b = await uur("2027-01-05", 60);
  await doe("PUT", "/api/uren/week", { items: [{ id: a.id, dag: a.dag, minuten: 90 }, { id: b.id, dag: b.dag, minuten: 0 }, { klant, dag: "2027-01-06", minuten: 30, soort: "reis", tekst: "Naar Zeist" }, { dag: "2027-01-07", minuten: 0 }] });
  assert.deepEqual((await doe("GET", "/api/uren?van=2027-01-04&tot=2027-01-10")).items.map((u: { minuten: number; soort: string }) => [u.minuten, u.soort]), [[30, "reis"], [90, "werk"]]);
  await doe("POST", "/api/uren/afrekenen", { klant, tot: "2027-01-04" }); await fout(409, "PUT", "/api/uren/week", { items: [{ klant, dag: "2027-01-08", minuten: 15 }, { id: a.id, dag: a.dag, minuten: 10 }] }); assert.equal(db.prepare("SELECT COUNT(*) FROM uren").pluck().get(), 2);
  await fout(404, "PUT", "/api/uren/week", { items: [{ id: a.id, dag: a.dag, minuten: 1 }] }, lid);
});

test("strippenkaart: uren gaan eraf op volgorde, wat er niet op past komt op een factuur", async () => {
  await uur("2026-12-31", 60); await uur("2027-01-05", 90); await uur("2027-01-06", 60); await uur("2027-01-07", 45); assert.equal(await open(), 255);
  const k = await doe("POST", `/api/klanten/${klant}/afspraken`, { soort: "kaart", naam: "Strippenkaart", minuten: 120, bedrag: 18000, begin: "2027-01-01", factuur: true }); assert.equal((await doe("GET", `/api/facturen/${k.factuur}`)).excl, 18000);
  assert.equal(await open(), 105, "voor de begindag en na de laatste strip"); let a = (await doe("GET", `/api/klanten/${klant}/afspraken`)).items[0]; assert.equal(a.gebruikt, 150); assert.equal((await doe("GET", "/api/klanten")).items[0].openMinuten, 105);
  await doe("PATCH", `/api/afspraken/${k.id}`, { minuten: 600 }); assert.equal(await open(), 60); const nieuw = await uur("2027-01-08", 30); assert.equal(nieuw.afspraak, k.id); await doe("DELETE", `/api/uren/${nieuw.id}`); a = (await doe("GET", `/api/klanten/${klant}/afspraken`)).items[0]; assert.equal(a.gebruikt, 195);
  await fout(404, "DELETE", `/api/afspraken/${k.id}`, undefined, lid); await fout(404, "GET", `/api/klanten/${klant}/afspraken`, undefined, lid); await doe("DELETE", `/api/afspraken/${k.id}`); assert.equal(await open(), 255);
});

test("vast bedrag per maand: elke maand een nieuwe bak, en de factuur herhaalt zichzelf", async () => {
  const k = await doe("POST", `/api/klanten/${klant}/afspraken`, { soort: "maand", naam: "Onderhoud", minuten: 60, bedrag: 9000, begin: "2027-01-01", factuur: true }); assert.ok(k.herhaal); assert.equal((await doe("GET", "/api/facturen-herhalen")).items[0].regels[0].tekst, "Onderhoud {maand}");
  await uur("2027-01-10", 60); await uur("2027-01-20", 30); await uur("2027-02-01", 45); assert.equal(await open(), 30); assert.equal((await doe("GET", `/api/klanten/${klant}/afspraken?dag=2027-02-15`)).items[0].gebruikt, 45);
  await doe("PATCH", `/api/afspraken/${k.id}`, { minuten: null }); assert.equal(await open(), 0); await doe("PATCH", `/api/afspraken/${k.id}`, { eind: "2027-01-31" }); assert.equal(await open(), 45);
});

test("urenbriefje: vast als het er is, akkoord via de link en een melding", async () => {
  await fout(409, "POST", `/api/klanten/${klant}/briefjes`, { van: "2027-01-01", tot: "2027-01-31" }); const u = await uur("2027-01-05", 90, { tekst: "Ontwerp <b>" }); await uur("2027-01-05", 30, { soort: "admin" });
  const b = await doe("POST", `/api/klanten/${klant}/briefjes`, { van: "2027-01-01", tot: "2027-01-31" }); assert.equal(b.minuten, 90); await doe("PATCH", `/api/uren/${u.id}`, { minuten: 10 }); assert.equal((await doe("GET", `/api/klanten/${klant}/briefjes`)).items[0].minuten, 90);
  assert.equal((await call("GET", `/api/briefjes/${b.id}/pdf`)).rawPayload.subarray(0, 5).toString(), "%PDF-"); await fout(404, "GET", `/api/briefjes/${b.id}/pdf`, undefined, lid);
  const url = new URL(b.link).pathname, p = await app.inject({ url }); assert.equal(p.statusCode, 200); assert.match(p.body, /1:30/);
  const post = () => app.inject({ method: "POST", url, payload: "naam=Jan&antwoord=ja", headers: { "content-type": "application/x-www-form-urlencoded" } }); assert.equal((await post()).statusCode, 303); await post();
  assert.equal((await doe("GET", `/api/klanten/${klant}/briefjes`)).items[0].status, "akkoord"); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.briefje'").pluck().get(), 1);
  db.prepare("UPDATE urenbriefjes SET status = 'open', gemaakt = 1").run(); await post(); assert.equal((await doe("GET", `/api/klanten/${klant}/briefjes`)).items[0].status, "open", "verlopen"); await doe("DELETE", `/api/briefjes/${b.id}`); assert.equal((await app.inject({ url })).statusCode, 404);
});

test("abonnementen: ritme, duurder, ontbreekt en opgezegd", async () => {
  const r = (datum: string, incl = 1000) => ({ id: datum, leverancier_id: "l", leverancier: "Hosting BV", datum, incl, valuta: "EUR" }), maand = [r("2027-01-05"), r("2027-02-05"), r("2027-03-05", 1200)];
  const a = abonnement(maand, "2027-03-20")!; assert.deepEqual([a.ritme, a.perJaar, a.duurder, a.mist], ["maand", 14400, true, false]); assert.equal(abonnement(maand, "2027-04-20")!.mist, true); assert.equal(abonnement(maand, "2027-07-01"), null); assert.equal(abonnement(maand.slice(1), "2027-03-20"), null);
  assert.equal(abonnement([r("2027-01-05"), r("2027-01-15"), r("2027-03-05")], "2027-03-20"), null); assert.equal(abonnement([r("2026-02-01"), r("2027-02-03")], "2027-03-20")!.ritme, "jaar"); assert.equal(abonnement([r("2026-07-01"), r("2026-10-01"), r("2027-01-02")], "2027-03-20")!.ritme, "kwartaal");
  const l = crypto.randomUUID(); db.prepare("INSERT INTO leveranciers (id,user_id,naam,gemaakt) VALUES (?,1,'Hosting BV',1)").run(l);
  maand.forEach((x, i) => db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier_id,leverancier,datum,incl,gemaakt,gewijzigd) VALUES (?,1,'bestand',?,'x.pdf','goed',?,'Hosting BV',?,?,1,1)").run(crypto.randomUUID(), i + 1, l, x.datum, x.incl));
  const ronde = (d: string) => { vergeetAbonnementRonde(); abonnementRonde(Date.parse(`${d}T10:00:00Z`)); return db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.abonnement'").pluck().get(); };
  assert.equal(ronde("2027-03-20"), 1); assert.equal(ronde("2027-03-21"), 1); assert.equal(ronde("2027-04-25"), 2); assert.equal((await doe("GET", "/api/abonnementen?vandaag=2027-03-20")).perJaar, 14400);
  await fout(404, "PUT", `/api/abonnementen/${l}`, { los: true }, lid); await doe("PUT", `/api/abonnementen/${l}`, { los: true }); assert.equal((await doe("GET", "/api/abonnementen?vandaag=2027-03-20")).items.length, 0);
});
