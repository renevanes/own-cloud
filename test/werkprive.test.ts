/** Een privéagenda komt niet in Werk, behalve een afspraak die je zelf aan een klant koppelt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "werkprive-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { voorstellenUren } = await import("../src/werk/uren.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("privé telt niet mee, tenzij zelf gekoppeld", async () => {
  assert.equal((await doe("GET", "/api/werk-prive")).aan, false); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const klant = (await doe("POST", "/api/klanten", { naam: "Bakker Jansen" })).id, agenda = (await doe("GET", "/api/calendars"))[0].id, begin = Date.parse("2026-03-04T10:00:00Z");
  const e = Number(db.prepare("INSERT INTO events (calendar_id, user_id, uid, title, start, end, updated) VALUES (?,1,'a@x','Bakker Jansen bellen',?,?,1)").run(agenda, begin, begin + 36e5).lastInsertRowid);
  const n = () => voorstellenUren(1, "2026-03-02", "2026-03-08", "Europe/Amsterdam").length;
  assert.equal(n(), 1); assert.deepEqual((await doe("PUT", `/api/werk-prive/${agenda}`, { prive: true })).agendas, [agenda]); assert.equal(n(), 0);
  db.prepare("INSERT INTO klant_koppelingen (user_id, klant_id, soort, ding) VALUES (1,?,'agenda',?)").run(klant, e); assert.equal(n(), 1);
  assert.deepEqual((await doe("PUT", `/api/werk-prive/${agenda}`, { prive: false })).agendas, []);
});

test("meldingen van werk alleen onder werktijd, de rest daarna in één bericht", async () => {
  const { meld } = await import("../src/meldingen/index.js"), { meldRonde } = await import("../src/meldingen/rondes.js");
  const wo = (uur: string) => Date.parse(`2026-03-04T${uur}:00+01:00`), rij = (s: string) => db.prepare("SELECT telefoon, wacht FROM meldingen WHERE sleutel = ?").get(s) as { telefoon: number; wacht: number };
  assert.deepEqual((await doe("GET", "/api/werk-prive")).uren, { aan: false, van: "08:00", tot: "18:00", dagen: [1, 2, 3, 4, 5] });
  const m = (sleutel: string, nu: number, extra = {}) => meld(1, "werk.offerte", { titel: "Akkoord", sleutel, ...extra }, nu);
  m("uit", wo("22:00")); assert.equal(rij("uit").wacht, 0);
  assert.equal((await doe("PUT", "/api/werk-prive", { uren: { aan: true } })).uren.van, "08:00");
  m("overdag", wo("10:00")); m("avond", wo("22:00")); m("zaterdag", wo("10:00") + 3 * 864e5); m("toch", wo("22:00"), { buitenWerktijd: true }); meld(1, "agenda.boeking", { titel: "Kapper", sleutel: "thuis" }, wo("22:00"));
  assert.deepEqual(["overdag", "avond", "zaterdag", "toch", "thuis"].map((s) => rij(s).wacht), [0, 1, 1, 0, 0]);
  meldRonde(wo("23:00")); assert.equal(rij("avond").wacht, 1); meldRonde(wo("08:01") + 864e5); assert.equal(rij("avond").wacht, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.samenvatting'").pluck().get(), 1);
  const r = await app.inject({ method: "PUT", url: "/api/werk-prive", payload: { postvak: 99 }, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 404);
});

test("mail van een klant wacht op antwoord tot je terugschrijft of archiveert", async () => {
  const { wachtOpAntwoord } = await import("../src/werk/week.js"), nu = Date.now(), dag = 864e5;
  await doe("POST", "/api/klanten", { naam: "Els", adressen: ["els@els.test"] });
  const mail = (folder: string, van: string, naar: string, date: number) => Number(db.prepare("INSERT INTO messages (user_id, message_id, thread_key, folder, from_addr, to_addrs, subject, date) VALUES (1,?,?,?,?,?,'Vraag',?)").run(`${van}${date}`, "t", folder, van, JSON.stringify([{ address: naar }]), date).lastInsertRowid);
  const wie = () => wachtOpAntwoord(1, nu).map((x) => x.klant);
  mail("inbox", "nieuws@winkel.test", "rene@huis.test", nu - 2 * dag); mail("inbox", "els@els.test", "rene@huis.test", nu - 36e5); assert.deepEqual(wie(), []);
  const id = mail("inbox", "Els@els.test", "rene@huis.test", nu - 2 * dag); assert.deepEqual(wie(), ["Els"]);
  mail("sent", "rene@huis.test", "els@els.test", nu - 3 * dag); assert.deepEqual(wie(), ["Els"]); const terug = mail("sent", "rene@huis.test", "ELS@els.test", nu - dag); assert.deepEqual(wie(), []);
  db.prepare("DELETE FROM messages WHERE id = ?").run(terug); db.prepare("UPDATE messages SET folder = 'archive' WHERE id = ?").run(id); assert.deepEqual(wie(), []);
});
