/** De back-uptest van één opslag: veel bestanden tegelijk, na een herstart verder waar hij was, en toch elk bestand nagekeken. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-tussenstand-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js");
const { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot } = await import("../src/cluster/backup.js"), { S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer } = await import("../src/cluster/crypto.js");
const { testApart, TEGELIJK } = await import("../src/cluster/backuptestdraad.js"), { ruimTussenstand, Tussenstand, tussenstandVan } = await import("../src/cluster/backuptesttussenstand.js");

const AANTAL = 500, dbKey = crypto.randomBytes(32), blobKey = crypto.randomBytes(32), dataDir = path.join(tmp, "server");
const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const config: StoreConfig = { name: "kopie", type: "s3", purpose: "backup", endpoint, region: "x", bucket: "kopie", accessKey: "a", secretKey: "b" }, st = new S3Store(config);
const paden: string[] = [], tussenstand = tussenstandVan(dataDir, "drill-1", config);
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

await st.createBucket(false);
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
for (let i = 0; i < AANTAL; i++) {
  const raw = Buffer.from(`mail ${i}`), rel = `mail/raw/${crypto.createHash("sha256").update(raw).digest("hex")}.eml`;
  db.prepare("INSERT INTO messages(message_id,thread_key,folder,labels,to_addrs,cc_addrs,subject,date,raw_path,size,user_id) VALUES (?,?,'inbox','[]','[]','[]','test',1,?,?,1)").run(`t-${i}`, `t-${i}`, rel, raw.length);
  await st.put(`blobs/${rel}`, await encryptBuffer(blobKey, raw)); paden.push(rel);
}
const snap = await makeSnapshot(db, dbKey, tmp); await st.put(snap.key, snap.open(), snap.size); snap.cleanup();

let gehaald: string[] = [];
beforeEach(() => { gehaald = []; s3.st.traag = (m, _b, key) => { if (m === "GET" && key.startsWith("blobs/")) gehaald.push(key.slice(6)); return null; }; });
/** Zoals testOpslag het doet; `na`: na zoveel bestanden stopt de server. */
let beurt = 0;
const doe = (na = Infinity) => {
  const map = path.join(tmp, `map-${beurt++}`); let n = 0; fs.mkdirSync(map);
  return testApart({ store: config, db: dbKey, blobs: blobKey, map, verwacht: 0, tussenstand }, async () => { if (++n > na) throw new Error("gestopt"); });
};

test("na een herstart gaat hij verder waar hij was, en telt alles mee", async () => {
  await assert.rejects(doe(450), /gestopt/);
  const eerste = new Set(gehaald); gehaald = [];
  assert.ok(eerste.size >= 400, "de eerste keer kwam hij een eind");
  // Er komt intussen niets bij wat al goed was; een halve laatste regel (de server stopte midden in het schrijven) telt niet.
  const stond = fs.readFileSync(tussenstand, "utf8").split("\n").filter((r) => / mail\/raw\//.test(r)).map((r) => r.split(" ")[1]);
  assert.ok(stond.length >= 400 && stond.every((p) => eerste.has(p)));
  fs.appendFileSync(tussenstand, `6 ${paden.find((p) => !eerste.has(p))!.slice(0, -1)}`);
  const r = await doe();
  assert.deepEqual([r.blobs.total, r.blobs.checked, r.blobs.missing, r.blobs.damaged], [AANTAL, AANTAL, 0, 0]);
  assert.equal(r.eerder, stond.length); assert.equal(r.blobs.bytes, paden.reduce((n, _p, i) => n + `mail ${i}`.length, 0));
  assert.deepEqual(gehaald.sort(), paden.filter((p) => !stond.includes(p)).sort(), "alleen wat nog niet was nagekeken");
});

test("wat ontbreekt of kapot is komt niet in de tussenstand en blijft fout", async () => {
  ruimTussenstand(dataDir);
  const kapot = paden[3], weg = paden[4], goed = await encryptBuffer(blobKey, Buffer.from("mail 4"));
  await st.put(`blobs/${kapot}`, await encryptBuffer(blobKey, Buffer.from("iets anders"))); await st.delete(`blobs/${weg}`);
  for (const eerder of [0, AANTAL - 2]) {
    const r = await doe();
    assert.deepEqual([r.blobs.total, r.blobs.checked, r.blobs.missing, r.blobs.damaged, r.eerder], [AANTAL, AANTAL - 2, 1, 1, eerder]);
    assert.deepEqual(r.blobs.failures.sort(), [`Beschadigd: ${kapot}`, `Ontbreekt: ${weg}`]);
  }
  await st.put(`blobs/${kapot}`, await encryptBuffer(blobKey, Buffer.from("mail 3"))); await st.put(`blobs/${weg}`, goed);
});

test("hij haalt er veel tegelijk op", async () => {
  ruimTussenstand(dataDir);
  let nu = 0, meest = 0;
  s3.st.traag = (m, _b, key) => (m === "GET" && key.startsWith("blobs/") ? new Promise((r) => { meest = Math.max(meest, ++nu); setTimeout(() => { nu--; r(); }, 20); }) : null);
  const r = await doe();
  assert.equal(r.blobs.checked, AANTAL); assert.equal(meest, TEGELIJK); assert.ok(r.duur.bestanden > 0 && r.duur.database > 0);
});

test("een tussenstand geldt voor één opdracht, één plek en één etmaal", () => {
  ruimTussenstand(dataDir);
  const van = (opdracht: string, c = config) => tussenstandVan(dataDir, opdracht, c), a = van("drill-1"), b = van("drill-2");
  assert.notEqual(a, van("drill-1", { ...config, bucket: "nieuw" }), "een andere plek met dezelfde naam");
  const eerst = new Tussenstand(a); eerst.goed("x", 5); eerst.schrijf(); new Tussenstand(b);
  assert.deepEqual([new Tussenstand(a).had("x"), new Tussenstand(b).had("x")], [5, undefined]);
  ruimTussenstand(dataDir, "drill-1"); assert.deepEqual([fs.existsSync(a), fs.existsSync(b)], [true, false]);
  fs.writeFileSync(a, fs.readFileSync(a, "utf8").replace(/^begonnen \d+/, `begonnen ${Date.now() - 25 * 3600_000}`));
  assert.equal(new Tussenstand(a).had("x"), undefined, "ouder dan een etmaal");
  ruimTussenstand(dataDir); assert.equal(fs.existsSync(a), false);
});

test("de duur van vóór de herstart telt mee", () => {
  const a = tussenstandVan(dataDir, "drill-3", config);
  fs.writeFileSync(a, `begonnen ${Date.now()}\n1 a\nduurt 1000\n1 b\nduurt 3000\nverder\n1 c\nduurt 500\n`);
  const s = new Tussenstand(a); assert.equal(s.eerderMs, 3500); assert.deepEqual([s.had("a"), s.had("c"), s.had("d")], [1, 1, undefined]); assert.equal(s.overgeslagen, 2);
});
