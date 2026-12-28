import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { migrateFeatures } from "../src/migrations.js";
import { schema } from "../src/schema.js";

const botst = (keren: number, code = "SQLITE_SCHEMA") => {
  const db = new Database(":memory:"), echt = db.exec.bind(db); let n = 0;
  db.exec = (sql) => { if (n++ < keren) throw Object.assign(new Error("database schema has changed"), { code }); return echt(sql); };
  return { db, geteld: () => n };
};
test("verandert een andere server net de tabellen, dan proberen we het opnieuw", () => {
  const { db, geteld } = botst(2); schema(db, "CREATE TABLE IF NOT EXISTS a (b)"); assert.equal(geteld(), 3); assert.equal(db.prepare("SELECT name FROM sqlite_master").pluck().get(), "a");
});
test("een andere fout telt meteen, en we blijven niet eeuwig proberen", () => {
  const a = botst(1, "SQLITE_CORRUPT"); assert.throws(() => schema(a.db, "SELECT 1"), { code: "SQLITE_CORRUPT" }); assert.equal(a.geteld(), 1);
  const b = botst(99); assert.throws(() => schema(b.db, "SELECT 1", 3), { code: "SQLITE_SCHEMA" }); assert.equal(b.geteld(), 3);
});
test("ook bij het bijwerken van de tabellen: vragen of iets al gedaan is, en het doen", () => {
  const db = new Database(":memory:"), echt = db.prepare.bind(db), wacht = new Map([["SELECT 1 FROM _schema_migrations", 2], ["INSERT INTO _schema_migrations", 1]]); let botsingen = 0;
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY); CREATE TABLE messages (id INTEGER PRIMARY KEY, user_id, folder, thread_key, is_read); CREATE TABLE events (id INTEGER PRIMARY KEY); CREATE TABLE calendars (id INTEGER PRIMARY KEY); CREATE TABLE photos (id INTEGER PRIMARY KEY)");
  db.prepare = ((sql: string) => {
    for (const [begin, n] of wacht) if (sql.startsWith(begin) && n) { wacht.set(begin, n - 1); botsingen++; throw Object.assign(new Error("database schema has changed"), { code: "SQLITE_SCHEMA" }); }
    return echt(sql);
  }) as typeof db.prepare;
  migrateFeatures(db); assert.equal(botsingen, 3); assert.equal(echt("SELECT COUNT(*) FROM _schema_migrations").pluck().get(), echt("SELECT COUNT(DISTINCT id) FROM _schema_migrations").pluck().get()); assert.ok(echt("SELECT 1 FROM sqlite_master WHERE name = 'postvakken'").get());
});
