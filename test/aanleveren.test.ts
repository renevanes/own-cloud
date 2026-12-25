/** Een kwartaal bij elkaar voor je boekhouder: de facturen, twee lijsten, en verder niets. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aanleveren-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { aanleverRonde } = await import("../src/geld/aanleveren.js");
const { db } = await import("../src/db.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown) => { const r = await call(method, url, body); assert.equal(r.statusCode, 200, r.body); return r.json(); };
before(async () => { app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("facturen en lijsten in één map, twee keer aanleveren geeft geen dubbele", async () => {
  const jaar = new Date().getFullYear(), dag = `${jaar}-01-15`, k = { jaar, kwartaal: 1 }; assert.equal((await call("POST", "/api/aanleveren", k)).statusCode, 409);
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  const klant = (await doe("POST", "/api/klanten", { naam: "=Bakkerij" })).id; await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Dorp 1", postcode: "1234 AB", plaats: "Zeist" });
  const f = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${f.id}`, { datum: dag, regels: [{ tekst: "Werk", aantal: 10000, eenheid: "uur", prijs: 10000, btw: "hoog" }] }); await doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: dag });
  await doe("PATCH", `/api/facturen/${(await doe("POST", "/api/facturen", { klant })).id}`, { datum: dag }); assert.deepEqual(await doe("GET", `/api/aanleveren?jaar=${jaar}&kwartaal=1`), { inkoop: 0, verkoop: 1, linksAan: false, per: "kwartaal", mail: "", nakijken: 0, concepten: 1 });
  const { map } = await doe("POST", "/api/aanleveren", k); assert.equal((await doe("POST", "/api/aanleveren", k)).map, map);
  const namen = db.prepare("WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id=t.id) SELECT name FROM files WHERE id IN t AND is_folder=0 AND deleted_at IS NULL ORDER BY name").pluck().all(map) as string[];
  assert.equal(namen.length, 3); assert.equal(namen[2], "Lijst aan klanten.csv"); assert.ok(namen[0].endsWith(".pdf") && namen[1].endsWith(".xml"));
  const lijst = fs.readFileSync(path.resolve(tmp, db.prepare("SELECT path FROM files WHERE name = 'Lijst aan klanten.csv' AND deleted_at IS NULL").pluck().get() as string), "utf8"); assert.match(lijst, /'=Bakkerij;100;21;121/, "een naam wordt nooit een formule");
  const zip = await call("GET", `/api/bestanden/${map}/zip`); assert.equal(zip.rawPayload.subarray(0, 2).toString(), "PK");
});

test("vanaf de tiende staat het vanzelf klaar, één keer, en er gaat geen mail uit", async () => {
  const jaar = new Date().getFullYear(), op = async (d: string) => { await aanleverRonde(Date.parse(`${d}T10:00:00Z`)); return (db.prepare("SELECT link FROM meldingen WHERE soort = 'werk.aanleveren' ORDER BY id").pluck().all() as string[]); };
  const mails = () => db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), eerst = mails();
  assert.deepEqual(await op(`${jaar}-04-09`), [], "facturen van leveranciers komen vaak wat later");
  assert.equal((await call("PUT", "/api/aanleveren/keuze", { mail: "geen adres" })).statusCode, 400);
  await doe("PUT", "/api/aanleveren/keuze", { per: "nooit" }); assert.deepEqual(await op(`${jaar}-04-10`), []);
  assert.deepEqual(await doe("PUT", "/api/aanleveren/keuze", { per: "kwartaal", mail: "kantoor@boek.test" }), { per: "kwartaal", mail: "kantoor@boek.test" });
  assert.deepEqual(await op(`${jaar}-06-20`), [], "lang geleden laten we met rust");
  assert.deepEqual(await op(`${jaar}-04-10`), [`werk/aanleveren/${jaar}-1`]); assert.equal((await op(`${jaar}-04-11`)).length, 1);
  // Per maand: alleen een maand waarin iets gebeurde.
  await doe("PUT", "/api/aanleveren/keuze", { per: "maand" }); assert.equal((await op(`${jaar}-05-12`)).length, 1); assert.equal(mails(), eerst);
});
