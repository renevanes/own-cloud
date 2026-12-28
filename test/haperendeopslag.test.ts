/** Een back-up terughalen terwijl de opslag af en toe hapert: dat is geen kapot bestand. Wat echt niet goed is, wordt eerlijk geteld en blijft niet half staan. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-hapert-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), CLUSTER_FAST: "1" });
const { db } = await import("../src/db.js"), { encryptBuffer } = await import("../src/cluster/crypto.js"), { makeStore } = await import("../src/cluster/stores.js"), { misZin, verifyRestoredBlobs } = await import("../src/cluster/recovery.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const key = crypto.randomBytes(32), kast = makeStore({ name: "kast", type: "fs", purpose: "backup", dir: path.join(tmp, "kast") }), paden: string[] = [];
for (let i = 0; i < 12; i++) {
  const b = Buffer.from(`mail ${i}`), p = `mail/raw/${crypto.createHash("sha256").update(b).digest("hex")}.eml`; paden.push(p);
  db.prepare("INSERT INTO messages (message_id, thread_key, folder, labels, to_addrs, cc_addrs, subject, date, raw_path, size, user_id) VALUES (?, ?, 'inbox', '[]', '[]', '[]', 'x', 1, ?, ?, 1)").run(`m${i}`, `m${i}`, p, b.length);
  await kast.put(`blobs/${p}`, await encryptBuffer(key, b));
}
/** Dezelfde opslag, die op deze bestanden zo vaak geen antwoord geeft. */
const hapert = (keer: Record<string, number>) => ({ ...kast, name: "kast", get: async (k: string) => { const p = k.slice(6); if ((keer[p] ?? 0) > 0) { keer[p]--; throw new Error(`kast: GET ${k} → 503 SlowDown`); } return kast.get(k); } }) as unknown as typeof kast;

test("geeft de opslag een tijdje geen antwoord op een bestand, dan komt dat later nog eens aan de beurt", async () => {
  const naar = path.join(tmp, "terug"), b = await verifyRestoredBlobs(db, hapert({ [paden[0]]: 4, [paden[5]]: 10 }), key, naar, 4);
  assert.deepEqual([b.total, b.checked, b.missing, b.damaged, b.mis], [12, 12, 0, 0, undefined]); assert.ok(paden.every((p) => fs.existsSync(path.join(naar, p))));
});

test("blijft het stil, dan zegt de uitslag dat, en niet dat het bestand stuk is; een stuk bestand blijft niet staan", async () => {
  const goed = (await kast.getBuffer(`blobs/${paden[1]}`))!, fout = Buffer.from(goed); fout[fout.length - 3] ^= 1; await kast.put(`blobs/${paden[1]}`, fout); await kast.delete(`blobs/${paden[2]}`);
  const naar = path.join(tmp, "terug2"), b = await verifyRestoredBlobs(db, hapert({ [paden[0]]: Infinity }), key, naar, 4);
  assert.deepEqual([b.checked, b.missing, b.damaged, b.stil], [9, 1, 2, 1]); assert.deepEqual(new Map(b.mis!.map((m) => [m.p, m.uit])), new Map([[paden[2], "weg"], [paden[1], "stuk"], [paden[0], "stil"]]));
  const waarom = b.mis!.find((m) => m.uit === "stil")!.fout!; assert.match(waarom, /503 SlowDown/); assert.ok(!waarom.includes(paden[0]), "zonder de naam van het bestand");
  assert.ok(!fs.existsSync(path.join(naar, paden[1])) && fs.existsSync(path.join(naar, paden[3])));
  assert.equal(misZin(b), "1 bestand ontbreekt, 1 bestand is beschadigd, op 1 bestand gaf de opslag geen antwoord"); assert.equal(misZin({ missing: 0, damaged: 3 }), "3 bestanden zijn beschadigd");
});
