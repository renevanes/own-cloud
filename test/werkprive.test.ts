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
  assert.equal(n(), 1); assert.deepEqual(await doe("PUT", `/api/werk-prive/${agenda}`, { prive: true }), { aan: true, agendas: [agenda] }); assert.equal(n(), 0);
  db.prepare("INSERT INTO klant_koppelingen (user_id, klant_id, soort, ding) VALUES (1,?,'agenda',?)").run(klant, e); assert.equal(n(), 1);
  assert.deepEqual((await doe("PUT", `/api/werk-prive/${agenda}`, { prive: false })).agendas, []);
});
