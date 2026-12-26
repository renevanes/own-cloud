import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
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
