/** De assistent en je werk: wie moet er nog betalen, hoeveel uur, wat weten we van een klant. Alleen lezen, alleen van jezelf. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "assistentwerk-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { verzamel, SOORTEN } = await import("../src/assistent/gegevens.js");
const NU = Date.parse("2026-12-23T12:40:00+01:00"); // een woensdag
let app: Awaited<ReturnType<typeof buildApp>>, token = "", jansen = "";
const doe = async (method: string, url: string, body?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const vraag = (v: string, o: { me?: number; taal?: string; soorten?: (typeof SOORTEN)[number][] } = {}) => verzamel(o.me ?? 1, v, { tz: "Europe/Amsterdam", ruimte: 3600, soorten: o.soorten ?? [...SOORTEN], nu: NU, taal: o.taal });
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  jansen = (await doe("POST", "/api/klanten", { naam: "Jansen Bouw BV", telefoon: "030-1234567" })).id;
  await doe("POST", "/api/facturen-inlezen", { bewaar: true, tekst: "Factuurnummer;Datum;Vervaldatum;Klant;Excl;Incl;Openstaand\n2026-1;1-10-2026;15-10-2026;Jansen Bouw BV;1000;1210;1210\n2026-2;1-12-2026;31-12-2026;Bakkerij Smit;100;121;121\n2026-3;1-12-2026;31-12-2026;Bakkerij Smit;500;605;0\n" });
  for (const [dag, minuten] of [["2026-12-21", 120], ["2026-12-22", 90], ["2026-12-01", 60], ["2026-03-01", 30]]) await doe("POST", "/api/uren", { klant: jansen, dag, minuten });
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wie moet er nog betalen, met het totaal al uitgerekend", async () => {
  const a = await vraag("Wie moet mij nog betalen?"); assert.match(a.tekst, /samen € 1\.331,00, 2 facturen, waarvan te laat € 1\.210,00 \(1\)/); assert.match(a.tekst, /Jansen Bouw BV, factuur 2026-1: nog € 1\.210,00, te laat, moest betaald zijn op donderdag 15 oktober/); assert.match(a.tekst, /Bakkerij Smit, factuur 2026-2: nog € 121,00, uiterlijk/); assert.doesNotMatch(a.tekst, /2026-3/);
  assert.ok(a.bronnen.some((b) => b.soort === "werk" && b.naar === "#werk/facturen"));
  const j = (await vraag("Heeft Jansen de factuur al betaald?")).tekst; assert.match(j, /2026-1:/); assert.doesNotMatch(j, /2026-2:/);
  assert.match((await vraag("Wat moet ik zelf nog betalen?")).tekst, /geen facturen van leveranciers open/); assert.doesNotMatch((await vraag("Wat moet ik zelf nog betalen?")).tekst, /2026-1:/);
});
test("uren per week, per dag en per klant", async () => {
  assert.match((await vraag("Hoeveel uur heb ik deze maand gewerkt?")).tekst, /deze week 3:30, deze maand 4:30, dit jaar 5:00\. Nog op een factuur te zetten: 5:00/);
  assert.match((await vraag("Hoeveel uren gisteren voor jansen?")).tekst, /voor Jansen Bouw BV: gisteren, dinsdag 22 december 1:30/);
});
test("klant, omzet, btw en een vraag in het Engels", async () => {
  const k = (await vraag("Wat is het telefoonnummer van Jansen?")).tekst; assert.match(k, /Klant Jansen Bouw BV, telefoon 030-1234567/); assert.doesNotMatch(k, /Nog te ontvangen|1\.210/);
  assert.match((await vraag("Wat is mijn omzet dit jaar?")).tekst, /omzet € 1\.600,00, kosten € 0,00/);
  assert.match((await vraag("Hoeveel btw moet ik afdragen?")).tekst, /Btw over kwartaal 4 2026 tot nu toe: je moet betalen € 336/);
  const e = (await vraag("Who still has to pay me?", { taal: "en" })).tekst; assert.match(e, /€ 1\.331,00/); assert.doesNotMatch(e, /Klanten moeten|te laat/);
});
test("niet als je hem uitzet, en nooit van een ander", async () => {
  assert.doesNotMatch((await vraag("Wie moet mij nog betalen?", { soorten: ["agenda"] })).tekst, /Jansen/);
  const lid = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id; assert.doesNotMatch((await vraag("Wie moet mij nog betalen, Jansen?", { me: lid })).tekst, /Jansen Bouw|1\.210/);
  assert.equal((await doe("GET", "/api/assistent")).werk, true); await doe("PUT", "/api/gebruik", { soort: "alleen" }); assert.equal((await doe("GET", "/api/assistent")).werk, false); assert.doesNotMatch((await vraag("Wie moet mij nog betalen?")).tekst, /1\.210/);
});
