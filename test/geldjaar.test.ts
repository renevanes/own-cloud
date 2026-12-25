/** Je jaar: cijfers, per klant, en wat er nog mist. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "geldjaar-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", klant = "";
const doe = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const factuur = async (prijs: number, datum: string) => { const f = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${f.id}`, { datum, dagen: 14, regels: [{ tekst: "Werk", aantal: 10000, eenheid: "stuk", prijs, btw: "hoog" }] }); return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: datum }); };
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Proef", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bakker" })).id; await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Plein 2", postcode: "1234 AB", plaats: "Utrecht" });
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("omzet min creditfactuur, kosten zonder btw maar eten met, en per klant een echt uurtarief", async () => {
  const a = await factuur(100000, "2027-02-01"), b = await factuur(20000, "2027-02-10"); await factuur(5000, "2028-01-05");
  await doe("POST", `/api/facturen/${a.id}/betaald`, { dag: "2027-02-11" }); const c = await doe("POST", `/api/facturen/${b.id}/credit`);
  await doe("PATCH", `/api/facturen/${c.id}`, { datum: "2027-03-01" }); await doe("POST", `/api/facturen/${c.id}/definitief`, { vandaag: "2027-03-01" });
  await doe("POST", "/api/uren", { dag: "2027-02-01", minuten: 600, klant }); const zet = db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,incl,btw,valuta,categorie,datum,gemaakt,gewijzigd) VALUES (?,1,'bestand',?,'a.pdf',?,?,?,?,?,?,1,1)");
  zet.run("a", 1, "goed", 12100, 2100, "EUR", "kantoor", "2027-05-01"); zet.run("b", 2, "goed", 1090, 90, "EUR", "eten", "2027-05-02"); zet.run("c", 3, "goed", 5000, null, "USD", "kantoor", "2027-05-03"); zet.run("d", 4, "nieuw", 5000, null, "EUR", "", "2027-05-03");
  const j = await doe("GET", "/api/geld/jaar?jaar=2027&vandaag=2028-02-01"); assert.deepEqual([j.omzet, j.kosten, j.winst, j.klaar], [100000, 11090, 88910, true]);
  assert.deepEqual(j.klanten, [{ id: klant, naam: "Bakker", omzet: 100000, minuten: 600, dagen: 10, uurtarief: 10000 }]);
  assert.deepEqual(j.let, { gaten: 0, uren: 600, btw: [1, 2], concepten: 0, nakijken: 1, munt: 1 });
  assert.equal((await doe("GET", "/api/geld/jaar?vandaag=2028-02-01")).jaar, 2027, "in februari nog over vorig jaar"); assert.equal((await doe("GET", "/api/geld/jaar?vandaag=2028-06-01")).jaar, 2028);
  db.prepare("UPDATE facturen SET volg = volg + 2 WHERE id = ?").run(c.id); assert.equal((await doe("GET", "/api/geld/jaar?jaar=2027&vandaag=2028-02-01")).let.gaten, 2);
});
