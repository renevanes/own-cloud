/** Wat de cloud laat haperen: een trage vraag staat met naam in het logboek, en een grote database nakijken houdt niets op. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { keurDatabase } from "../src/cluster/keuren.js";
import { sindsVorige, waardoor } from "../src/stilstand.js";
import { meetVragen, noteerTraag, watWasTraag } from "../src/tragevragen.js";

const map = fs.mkdtempSync(path.join(os.tmpdir(), "haperen-"));
test.after(() => fs.rmSync(map, { recursive: true, force: true }));

test("een trage vraag krijgt een naam, zonder wat er gezocht werd; een snelle niet", (t) => {
  const regels: string[] = []; t.mock.method(console, "warn", (r: string) => { regels.push(r); });
  const db = new Database(":memory:"); db.function("wacht", (ms: number) => { const t0 = performance.now(); while (performance.now() - t0 < ms); return 1; });
  meetVragen(db, 40); meetVragen(db, 40);
  assert.equal(db.prepare("SELECT ? AS x").pluck().get(5), 5); assert.equal(regels.length, 0);
  assert.equal(db.prepare("SELECT  wacht(?) AS x\n WHERE 'geheim' <> ?").pluck().get(60, "ook geheim"), 1);
  assert.equal(regels.length, 1); assert.match(regels[0], /^traag: 0\.\d s voor SELECT wacht\(\?\) AS x WHERE '…' <> \?$/);
  assert.throws(() => db.prepare("INSERT INTO sqlite_master VALUES (1)").run()); db.close();
  noteerTraag("SELECT 1", 9000, 100_000);
  assert.equal(watWasTraag(90_500, 100_200), "SELECT 1"); assert.equal(watWasTraag(200_000, 209_000), undefined); assert.equal(watWasTraag(60_000, 100_000), undefined, "die verklaart de rest niet");
});

test("een database nakijken: de cloud loopt door, en schade wordt gezien", async () => {
  const f = path.join(map, "a.sqlite"), db = new Database(f);
  db.exec("CREATE TABLE a (id INTEGER PRIMARY KEY, t TEXT); CREATE INDEX ai ON a(t); CREATE TABLE b (a INTEGER REFERENCES a(id))");
  db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400000) INSERT INTO a SELECT i, hex(randomblob(40)) FROM n"); 
  let langst = 0, vorige = performance.now(); const klok = setInterval(() => { const nu = performance.now(); langst = Math.max(langst, nu - vorige); vorige = nu; }, 5);
  const t0 = performance.now(); await keurDatabase(f); const duur = performance.now() - t0; clearInterval(klok);
  assert.ok(langst < duur / 2, `langst stil ${langst.toFixed(0)} ms van ${duur.toFixed(0)} ms`);
  db.pragma("foreign_keys = OFF"); db.exec("INSERT INTO b VALUES (999999999)"); db.close();
  await assert.rejects(keurDatabase(f), /Verwijzingen/);
  const fd = fs.openSync(f, "r+"); fs.writeSync(fd, Buffer.alloc(4096 * 40, 7), 0, 4096 * 40, 4096 * 200); fs.closeSync(fd);
  await assert.rejects(keurDatabase(f));
  await assert.rejects(keurDatabase(path.join(map, "bestaat-niet.sqlite")));
});

test("na een stilstand staat erbij waardoor: ook veel korte vragen achter elkaar", () => {
  const db = new Database(":memory:"); db.function("wacht2", (ms: number) => { const t0 = performance.now(); while (performance.now() - t0 < ms); return 1; });
  meetVragen(db); sindsVorige();
  for (let i = 0; i < 6; i++) db.prepare("SELECT wacht2(?) WHERE 'geheim' <> ?").get(i === 3 ? 60 : 20, "x");
  const w = sindsVorige();
  // Rij voor rij telt ook, als één vraag; ook als er halverwege wordt gestopt. Wat je zelf met een rij doet telt niet mee.
  let n = 0; for (const r of db.prepare("SELECT wacht2(20) AS w FROM (SELECT 1 UNION ALL SELECT 1 UNION ALL SELECT 1 UNION ALL SELECT 1)").iterate() as Iterable<{ w: number }>) { const t0 = performance.now(); while (performance.now() - t0 < 50); if ((n += r.w) === 3) break; }
  const { vragen } = sindsVorige(); assert.equal(vragen.aantal, 1); assert.ok(vragen.ms >= 55 && vragen.ms < 110, String(vragen.ms)); assert.equal(db.prepare("SELECT 1").pluck().get(), 1); db.close(); sindsVorige();
  assert.equal(w.vragen.aantal, 6); assert.ok(w.vragen.ms >= 155 && w.vragen.langste >= 55 && w.vragen.langste < w.vragen.ms);
  assert.match(waardoor(w), /^0\.\d s in 6 vragen aan de database \(langste 0\.\d s: SELECT wacht2\(\?\) WHERE '…' <> \?\); \d+\.\d s rekenen; \d+\.\d s wachten op de processor; \d+ keer geheugen terug van de schijf$/);
  assert.match(waardoor(sindsVorige()), /^geen vragen aan de database; /, "elke keer opnieuw geteld");
});
