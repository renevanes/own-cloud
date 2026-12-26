/** Teruggehaald is teruggehaald: ook wat na de laatste volledige back-up kwam, staat in het bestand waarmee de cloud daarna start. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "terughalen-compleet-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js");
const { installReplication, setLease, setTerm, entriesAfter, lastSeq } = await import("../src/cluster/changelog.js");
const { makeSnapshot, restoreFromAny, uploadSegment } = await import("../src/cluster/backup.js");
const { makeStore } = await import("../src/cluster/stores.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de wijzigingen van na de volledige back-up gaan mee, ook als er veel tegelijk gebeurt", async () => {
  const key = crypto.randomBytes(32), store = makeStore({ name: "opslag", type: "fs", purpose: "replica", dir: path.join(tmp, "opslag") });
  db.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT NOT NULL)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 120_000);
  db.prepare("INSERT INTO notes VALUES (1,'ervoor')").run();
  const snap = await makeSnapshot(db, key, tmp); await store.put(snap.key, snap.open(), snap.size); snap.cleanup();
  for (let i = 2; i <= 21; i++) db.prepare("INSERT INTO notes VALUES (?,'erna')").run(i);
  await uploadSegment([store], key, entriesAfter(db, snap.seq));
  const tellen = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const dest = path.join(tmp, `kopie-${i}`, "db.sqlite"), r = await restoreFromAny([store], key, dest);
    assert.equal(r?.seq, lastSeq(db));
    const kopie = new Database(dest, { readonly: true });
    try { return kopie.prepare("SELECT COUNT(*) FROM notes").pluck().get(); } finally { kopie.close(); }
  }));
  assert.deepEqual(tellen, Array(8).fill(21));
});
