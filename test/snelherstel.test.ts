import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-snelherstel-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js");
const { installReplication, setLease, setTerm, entriesAfter, lastSeq } = await import("../src/cluster/changelog.js");
const { makeSnapshot, restoreFromAny, uploadSegment, snapshotNodig } = await import("../src/cluster/backup.js");
const { makeStore } = await import("../src/cluster/stores.js");
const key = crypto.randomBytes(32);
db.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT NOT NULL)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 120_000);
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een opslag die telt wat er gelezen wordt en hoeveel tegelijk. */
function telOpslag(name: string) {
  const store = makeStore({ name, type: "fs", purpose: "backup", dir: path.join(tmp, name) });
  const tel = { gelezen: 0, tegelijk: 0, meest: 0 };
  const { get, getBuffer } = store;
  const geteld = async <T>(lees: () => Promise<T>) => {
    tel.gelezen++; tel.meest = Math.max(tel.meest, ++tel.tegelijk);
    try { await new Promise((r) => setTimeout(r, 5)); return await lees(); } finally { tel.tegelijk--; }
  };
  store.get = (k) => geteld(() => get.call(store, k));
  store.getBuffer = (k) => geteld(() => getBuffer.call(store, k));
  return { store, tel };
}

test("terughalen: de opslag die het verst is gaat voor, met een paar delen tegelijk; de rest wordt overgeslagen", async () => {
  const oud = telOpslag("oud"), bij = telOpslag("bij");
  const voeg = async (id: number, stores: (typeof oud.store)[]) => {
    const van = lastSeq(db);
    db.prepare("INSERT INTO notes VALUES (?,?)").run(id, `n${id}`);
    await uploadSegment(stores, key, entriesAfter(db, van));
  };
  db.prepare("INSERT INTO notes VALUES (1,'n1')").run();
  const snap = await makeSnapshot(db, key, tmp);
  for (const s of [oud.store, bij.store]) await s.put(snap.key, snap.open(), snap.size);
  snap.cleanup();
  for (let id = 2; id <= 40; id++) await voeg(id, id <= 20 ? [oud.store, bij.store] : [bij.store]);
  const dest = path.join(tmp, "terug.sqlite"), r = await restoreFromAny([oud.store, bij.store], key, dest);
  assert.equal(r?.store, "bij"); assert.equal(r?.seq, lastSeq(db));
  const kopie = new Database(dest, { readonly: true });
  assert.equal(kopie.prepare("SELECT COUNT(*) FROM notes").pluck().get(), 40); kopie.close();
  assert.equal(oud.tel.gelezen, 0);
  assert.ok(bij.tel.meest > 1 && bij.tel.meest <= 16, `tegelijk: ${bij.tel.meest}`);
});

test("volledige back-up: volgens het beleid, en eerder na veel wijzigingen", () => {
  const uur = 3600e3;
  assert.equal(snapshotNodig(3 * uur, 500, 24), false);
  assert.equal(snapshotNodig(25 * uur, 0, 24), true);
  assert.equal(snapshotNodig(3 * uur, 86_000, 24), true);
  assert.equal(snapshotNodig(0.5 * uur, 86_000, 24), false);
});
