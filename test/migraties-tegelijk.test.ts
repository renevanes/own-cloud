/** Twee programma's die tegelijk dezelfde database bijwerken: wie tweede is, slaat over wat de eerste net deed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { migrateFeatures } from "../src/migrations.js";

test("een ander proces is net voor", async () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "migraties-"));
  Object.assign(process.env, { DATA_DIR: map, SESSION_SECRET: "geheim-voor-de-test" });
  const { db } = await import("../src/db.js"), bestand = db.name, laatste = db.prepare("SELECT MAX(id) FROM _schema_migrations").pluck().get() as number;
  db.prepare("DELETE FROM _schema_migrations WHERE id = ?").run(laatste);
  const ander = new Database(bestand), echt = db.prepare.bind(db); let voor = false;
  // Precies tussen kijken en schrijven doet het andere proces hetzelfde.
  db.prepare = ((sql: string) => {
    const s = echt(sql); if (!sql.startsWith("SELECT 1 FROM _schema_migrations")) return s;
    return { get: (id: number) => { const r = s.get(id); if (!r && !voor) { voor = true; migrateFeatures(ander); } return r; } };
  }) as typeof db.prepare;
  migrateFeatures(db); assert.ok(voor);
  assert.equal(ander.prepare("SELECT COUNT(*) FROM _schema_migrations WHERE id = ?").pluck().get(laatste), 1);
  ander.close(); db.close(); fs.rmSync(map, { recursive: true, force: true });
});
