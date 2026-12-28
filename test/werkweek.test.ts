/** Mijn week: lege dagen, projecten die bijna op zijn, en de seintjes die maar één keer komen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "werkweek-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { maandag, weekRonde, weekStand } = await import("../src/werk/week.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const berichten = (soort: string) => (db.prepare("SELECT tekst FROM meldingen WHERE soort = ? ORDER BY id").pluck().all(soort) as string[]);
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("lege dagen tellen alleen op dagen waarop je meestal werkt", async () => {
  assert.equal(maandag("2027-03-07"), "2027-03-01"); assert.equal(maandag("2027-03-01"), "2027-03-01");
  // Drie weken achter elkaar op maandag, dinsdag en donderdag; in de week van 1 maart alleen maandag.
  for (const dag of ["2027-02-08", "2027-02-09", "2027-02-11", "2027-02-15", "2027-02-16", "2027-02-18", "2027-02-22", "2027-02-23", "2027-02-25", "2027-03-01"]) await doe("POST", "/api/uren", { dag, minuten: 60 });
  assert.deepEqual((await weekStand(1, "2027-03-01", "2027-03-05")).leeg, ["2027-03-02", "2027-03-04"]); assert.deepEqual((await weekStand(1, "2027-03-01", "2027-03-03")).leeg, ["2027-03-02"], "donderdag moet nog komen");
  const w = await doe("GET", "/api/werk/week?van=2027-03-03&vandaag=2027-03-05"); assert.deepEqual([w.van, w.minuten, w.vorige], ["2027-03-01", 60, 180]);
});
test("vrijdagmiddag één bericht, in Nederlandse tijd", async () => {
  await weekRonde(Date.parse("2027-03-05T13:30:00Z")); assert.equal(berichten("werk.week").length, 0, "half drie"); await weekRonde(Date.parse("2027-03-05T14:05:00Z")); await weekRonde(Date.parse("2027-03-05T16:05:00Z"));
  assert.deepEqual(berichten("werk.week"), ["1:00 uur geschreven, nog 2 dagen leeg."]);
});
test("de stopwatch vergeten, en een project dat bijna op en daarna op is", async () => {
  await doe("POST", "/api/uren/klok", {}); const nu = Date.now(); await weekRonde(nu + 9 * 36e5); assert.equal(berichten("werk.klok").length, 0); await weekRonde(nu + 11 * 36e5); await weekRonde(nu + 12 * 36e5); assert.equal(berichten("werk.klok").length, 1);
  const k = await doe("POST", "/api/klanten", { naam: "Bakker" }), p = (await doe("POST", `/api/klanten/${k.id}/projecten`, { naam: "Website", budget: 600 })).id ?? db.prepare("SELECT id FROM klant_projecten").pluck().get();
  const uur = (minuten: number) => doe("POST", "/api/uren", { dag: "2027-03-01", minuten, klant: k.id, project: p });
  await uur(500); await weekRonde(); assert.equal(berichten("werk.budget").length, 0); await uur(50); await weekRonde(); await weekRonde(); assert.deepEqual(berichten("werk.budget"), ["Bijna alle afgesproken uren zijn gebruikt."]); await uur(60); await weekRonde(); assert.equal(berichten("werk.budget").length, 2);
  assert.equal((await weekStand(1, "2027-03-01", "2027-03-05")).budget[0].naam, "Website");
});
