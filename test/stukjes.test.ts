/** Werk dat bij veel gegevens lang duurt, gaat in stukjes: anders staat de server stil en neemt de reserve het over. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { installReplication, trim } from "../src/cluster/changelog.js";
import { ClusterService } from "../src/cluster/service.js";

test("het wijzigingenlogboek opruimen: oudste eerst, in stukjes, en de laatste blijft staan", () => {
  const db = new Database(":memory:"); installReplication(db);
  const zet = db.prepare("INSERT INTO _changelog (term, ts, tbl, op, data) VALUES (1, 1, 'x', 'I', ?)");
  for (let i = 0; i < 230; i++) zet.run("x");
  assert.equal(trim(db, 201, 0), true, "zonder tijd is er nog werk");
  assert.equal(db.prepare("SELECT COUNT(*) FROM _changelog").pluck().get(), 230);
  assert.equal(trim(db, 201), false);
  assert.deepEqual(db.prepare("SELECT MIN(seq), MAX(seq), COUNT(*) FROM _changelog").raw().get(), [201, 230, 30]);
  assert.equal(trim(db, 1e9), false);
  assert.deepEqual(db.prepare("SELECT seq FROM _changelog").pluck().all(), [230]);
  db.close();
});

test("alle bestanden waar de database naar verwijst, ook als het er veel zijn; is de database dicht, dan geen halve lijst", async () => {
  const db = new Database(":memory:");
  for (const [t, k] of [["messages", "raw_path TEXT"], ["attachments", "path TEXT"], ["photos", "path TEXT, thumb_path TEXT"], ["mail_outbox", "raw_path TEXT"], ["import_chunks", "path TEXT"], ["kluis_delen", "path TEXT"], ["appbackup_delen", "path TEXT"], ["file_versions", "path TEXT"], ["files", "path TEXT"]]) db.exec(`CREATE TABLE ${t} (${k})`);
  const zet = db.prepare("INSERT INTO messages VALUES (?)"); for (let i = 0; i < 12_001; i++) zet.run(`mail/raw/${i}`);
  db.exec("INSERT INTO messages VALUES (NULL), ('mail/raw/1'); INSERT INTO photos VALUES ('photos/a', 'photos/t'), ('photos/b', NULL); INSERT INTO files VALUES (NULL), ('files/a'), ('/etc/passwd')");
  const svc = Object.assign(Object.create(ClusterService.prototype) as ClusterService, { db }), l = await svc.referencedBlobs();
  assert.equal(l.length, 12_001 + 4); assert.equal(new Set(l).size, l.length); assert.ok(l.includes("photos/t") && l.includes("files/a") && !l.includes("/etc/passwd"));
  const half = svc.referencedBlobs(); svc.db = null as never;
  await assert.rejects(half, /dicht/); db.close();
});
