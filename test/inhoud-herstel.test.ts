import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { INHOUD, heeftInhoud, telInhoud } from "../src/cluster/testuitslag.js";

test("ook één nieuwe soort gegevens maakt de kopie bruikbaar, zonder de andere tabellen", () => {
  for (const [k,t] of Object.entries(INHOUD)) {
    const db = new Database(":memory:");
    try {
      db.exec(`CREATE TABLE ${t} (id INTEGER)`);
      assert.equal(heeftInhoud(db), false);
      db.exec(`INSERT INTO ${t} VALUES (1)`);
      assert.ok(heeftInhoud(db), t);
      const data = telInhoud(db, true);
      assert.equal(({ ...data, ...data.extra } as Record<string, unknown>)[k], 1, t);
      assert.equal(telInhoud(db).extra, undefined);
    } finally { db.close(); }
  }
});
