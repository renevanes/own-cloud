/** Een grote agenda en veel klanten: compleet, zonder een vraag per rij, en de rest van de cloud loopt intussen door. Alles nameten: scripts/proef-schermen.ts. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "grote-agenda-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "groot.test" });
let vragen: string[] = []; const echt = Database.prototype.prepare;
Database.prototype.prepare = function (this: Database.Database, q: string) { vragen.push(q); return echt.call(this, q); } as typeof echt;
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { defaultCalendar } = await import("../src/users.js");
const app = await buildApp();
after(async () => { Database.prototype.prepare = echt; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const N = 12_000, cal = defaultCalendar(1), nu = Date.now();
setPassword("long-test-password"); const token = createToken();
const zet = db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, tz, updated, user_id) VALUES (?,?,?,?,?,'Europe/Amsterdam',?,1)");
db.transaction(() => { for (let i = 0; i < N; i++) zet.run(`e${i}`, cal, `Afspraak ${i}`, nu + i * 36e5, nu + i * 36e5 + 18e5, nu); })();

test("een agenda met meer dan tienduizend afspraken komt compleet aan, en houdt de cloud niet op", async () => {
  vragen = []; let beurten = 0, loopt = true; const tel = () => { beurten++; if (loopt) setImmediate(tel); }; setImmediate(tel);
  const r = await app.inject({ method: "PROPFIND" as "GET", url: `/dav/calendars/1/${cal}/`, headers: { authorization: `Bearer ${token}`, "content-type": "application/xml", depth: "1" }, payload: "" }); loopt = false;
  assert.equal(r.statusCode, 207, r.body.slice(0, 200)); assert.equal(r.body.match(/<D:getetag>/g)?.length, N);
  assert.ok(vragen.length < 60, `${vragen.length} vragen`); assert.ok(beurten > 3, "tussendoor komt er ander werk aan de beurt");
});

test("de klantenlijst telt mail uit de index en leest geen berichten", async () => {
  const mail = db.prepare("INSERT INTO messages (message_id,folder,labels,from_addr,to_addrs,subject,body_text,date,size,user_id) VALUES (?,?,'[]',?,'[]','x','tekst',?,9,1)");
  for (let i = 0; i < 30; i++) mail.run(`m${i}`, i % 3 ? "inbox" : "trash", "Piet@Klant.test", nu - i * 1000);
  const { mailDruk } = await import("../src/werk/klanten.js"); vragen = [];
  assert.equal(mailDruk(1).get("piet@klant.test")?.in, 20);
  for (const q of vragen.filter((x) => /FROM messages/.test(x) && !/WHERE id = \?/.test(x)))
    for (const { detail } of db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...Array((q.match(/\?/g) ?? []).length).fill(1)) as { detail: string }[]) if (/messages/.test(detail)) assert.match(detail, /COVERING INDEX/, `${detail}\n${q}`);
});
