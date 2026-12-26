/** Het tellen van de ruimte leest nooit de tabel met alle mail: dat hield een grote cloud zo lang op dat de reserve het overnam. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-ruimte-"));
process.env.DATA_DIR = dir;
const { db } = await import("../src/db.js");
const { storageUsage } = await import("../src/users.js");
after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("ruimte tellen: goede uitkomst, en alleen uit indexen", () => {
  const m = db.prepare("INSERT INTO messages (message_id, date, size, user_id) VALUES (?, 1, ?, ?)"), a = db.prepare("INSERT INTO attachments (message_id, size, path) VALUES (?, ?, ?)");
  const een = m.run("a@x", 100, 1).lastInsertRowid, twee = m.run("b@x", 30, 2).lastInsertRowid;
  m.run("c@x", 5, 1); a.run(een, 7, "p1"); a.run(een, 8, "p2"); a.run(twee, 9, "p3");
  const vragen: string[] = [], echt = db.prepare;
  db.prepare = ((q: string) => { vragen.push(q); return echt.call(db, q); }) as typeof db.prepare;
  let u: ReturnType<typeof storageUsage>;
  try { u = storageUsage(); } finally { db.prepare = echt; }
  assert.equal(u.get(1)!.mail, 120); assert.equal(u.get(2)!.mail, 39);
  const mail = vragen.filter((q) => /\bmessages\b/.test(q));
  assert.equal(mail.length, 2);
  for (const q of mail) for (const r of db.prepare(`EXPLAIN QUERY PLAN ${q}`).all() as { detail: string }[]) if (/^(SCAN|SEARCH)/.test(r.detail)) assert.match(r.detail, /COVERING INDEX/, q);
});
