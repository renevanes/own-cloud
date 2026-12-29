/**
 * Bytes in een gedeelde tabel (src/bytes.ts). Een wijziging reist als JSON naar de andere servers en de back-ups, en daar passen geen bytes in: op een cloud met
 * een reserve mislukte dan alles wat zo bewaard werd. Alle tests weigeren daarom kale bytes (EIGEN_BYTES), en hier gaat het de hele weg naar een tweede server.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bytes-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "bytes.test"; process.env.MAIL_FROM = "owner@bytes.test"; process.env.EIGEN_BYTES = "weiger";
const { db } = await import("../src/db.js"), { alsBytes, alsTekst } = await import("../src/bytes.js");
const { applyEntries, entriesAfter, installReplication, lastSeq, replicatedTables, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { modelVan } = await import("../src/mail/spam/stand.js"), { leerRonde, zoekVoorbeelden } = await import("../src/mail/spam/leren.js"), { storeRawMessage } = await import("../src/mail/store.js");
const { zetVast, inhoudVan } = await import("../src/compliance/vastzetten.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const bytes = Buffer.from([0, 255, 1, 128, 39, 34, 92]);

test("in de tests weigert elke gedeelde tabel kale bytes, ook op één losse server", () => {
  const bewaakt = new Set(db.prepare("SELECT tbl_name FROM sqlite_temp_master WHERE type = 'trigger'").pluck().all());
  assert.deepEqual(replicatedTables(db).map((t) => t.name).filter((n) => !bewaakt.has(n)), []);
  assert.throws(() => db.prepare("INSERT INTO settings (key, value) VALUES ('proef', ?)").run(bytes), /Kale bytes in de gedeelde tabel settings/);
  assert.deepEqual(alsBytes(alsTekst(bytes)), bytes); assert.equal(alsBytes(bytes), bytes, "wat er nog als bytes staat blijft leesbaar");
});

test("wat er op één server nog als bytes stond wordt tekst zodra er een reserve bij komt, en is daarna gewoon te wijzigen", () => {
  const los = new Database(":memory:"); los.exec("CREATE TABLE boeken (wie INTEGER, som TEXT, blad INTEGER, kaft BLOB, PRIMARY KEY (wie, som)); CREATE TABLE plat (id INTEGER PRIMARY KEY, tekst TEXT)");
  const zet = los.prepare("INSERT INTO boeken VALUES (?, ?, 1, ?)"); zet.run(1, "a", bytes); zet.run(1, "b", null); zet.run(2, "a", alsTekst(bytes)); zet.run(2, "b", Buffer.alloc(0));
  installReplication(los); setTerm(los, 1); setLease(los, Date.now() + 60_000);
  assert.deepEqual(los.prepare("SELECT kaft FROM boeken ORDER BY wie, som").pluck().all(), [alsTekst(bytes), null, alsTekst(bytes), ""]);
  assert.equal(lastSeq(los), 0, "elke server doet dit zelf: het reist niet mee");
  los.prepare("UPDATE boeken SET blad = 7 WHERE wie = 1 AND som = 'a'").run(); assert.equal(JSON.parse(entriesAfter(los, 0)[0].data).kaft, alsTekst(bytes));
  installReplication(los); assert.equal(los.prepare("SELECT kaft FROM boeken WHERE wie = 1 AND som = 'a'").pluck().get(), alsTekst(bytes), "een tweede start verandert niets meer"); los.close();
});

test("op een cloud met een reserve: het spamfilter leert, bewijs wordt vastgezet, en de tweede server heeft precies hetzelfde", async () => {
  await db.backup(path.join(tmp, "reserve.sqlite")); const reserve = new Database(path.join(tmp, "reserve.sqlite"));
  for (const d of [db, reserve]) installReplication(d); setTerm(db, 1); setLease(db, Date.now() + 600_000);
  const toen = Date.now() - 5 * 864e5;
  for (let i = 0; i < 12; i++) await storeRawMessage(Buffer.from(`From: buur${i}@echt.test\r\nTo: owner@bytes.test\r\nSubject: vergadering ${i}\r\nMessage-ID: <bytes-${i}@x.test>\r\nDate: ${new Date(toen).toUTCString()}\r\n\r\nDe vergadering begint om tien uur, groeten ${i}\r\n`), { isRead: true });
  await zoekVoorbeelden(1); while (await leerRonde());
  assert.equal(modelVan(1).model.aantalGoed, 12); const { id } = zetVast("voorval", Date.now(), undefined); assert.equal(inhoudVan(id)?.klopt, true);
  applyEntries(reserve, 0, 0, entriesAfter(db, 0, 10_000));
  for (const [tabel, volgorde] of [["spam_model", "user_id"], ["spam_geleerd", "message_id"], ["compliance_vastgezet", "id"]]) {
    const alles = `SELECT * FROM ${tabel} ORDER BY ${volgorde}`; assert.ok(db.prepare(alles).all().length, tabel); assert.deepEqual(reserve.prepare(alles).all(), db.prepare(alles).all(), tabel);
  }
  reserve.close();
});
