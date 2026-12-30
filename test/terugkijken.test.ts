/**
 * Terug naar een eerder moment, ook als er daarna rommel over de back-up heen is geschreven of alles gewist lijkt (src/cluster/gat.ts en terugkijken.ts).
 * Met een nagebootste opslag die oude versies bewaart, zoals bij een aanbieder; daarna met een gewone map, die dat niet doet.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "terugkijken-"));
process.env.DATA_DIR = path.join(base, "data"); fs.mkdirSync(process.env.DATA_DIR);
const { geldig, inGat } = await import("../src/cluster/gat.js"), { totWaar, zonderNa } = await import("../src/cluster/terugkijken.js");
const { makeStore } = await import("../src/cluster/stores.js"), { fakeS3 } = await import("./helpers/fake-s3.js");
type Config = import("../src/cluster/stores.js").StoreConfig;
const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
after(async () => { await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
async function emmer(prefix?: string): Promise<Config> {
  const c: Config = { name: `emmer-${++n}`, type: "s3", purpose: "backup", endpoint, region: "x", bucket: `emmer-${n}`, accessKey: "a", secretKey: "s", ...(prefix ? { prefix } : {}) };
  await (makeStore(c) as InstanceType<typeof import("../src/cluster/stores.js").S3Store>).createBucket(true); return c;
}
/** Alles in deze emmer schuift zoveel terug in de tijd, zodat een proef niet hoeft te wachten. */
const ouder = (c: Config, ms: number) => { for (const l of s3.buckets.get(c.bucket!)!.objects.values()) for (const v of l) v.at! -= ms; };
const zet = (c: Config, key: string, inhoud: string) => makeStore(c).put(key, Buffer.from(inhoud));
const lees = async (c: Config, key: string) => (await makeStore(c).getBuffer(key))?.toString() ?? null;
const sleutels = async (c: Config, map = "", na?: string) => (await makeStore(c).list(map, na)).map((o) => o.key);
const UUR = 3600e3;

test("welke versie telt", () => {
  const gat = [{ van: 100, tot: 200 }], v = (at: number | undefined, meer = {}) => ({ at, ...meer });
  assert.deepEqual([99, 100, 199, 200, undefined].map((t) => inGat(gat, t)), [false, true, true, false, true], "zegt de opslag niet wanneer, dan telt het niet");
  assert.equal(inGat(undefined, undefined), false); assert.equal(inGat([], 5), false);
  assert.equal(geldig([v(150), v(90), v(80)], gat, "db/x")!.at, 90); assert.equal(geldig([v(210), v(150), v(90)], gat, "db/x")!.at, 210, "wat de nieuwe cloud schreef gaat voor");
  assert.equal(geldig([v(150, { nu: true })], gat, "db/x"), null, "toen was het er nog niet"); assert.equal(geldig([v(150, { weg: true }), v(90)], gat, "db/x")!.at, 90, "wissen telt ook niet mee");
  assert.equal(geldig([v(95, { weg: true }), v(90)], gat, "db/x"), null, "wat ervoor al gewist was blijft weg");
  assert.equal(geldig([v(150, { nu: true })], gat, "blobs/x")!.at, 150, "een bestand wordt nog vergeleken met de database, dus dat mag"); assert.equal(geldig([v(150, { nu: true, weg: true })], gat, "blobs/x"), null);
  const zelfde = [{ at: 90, id: "nieuw" }, { at: 90, id: "oud" }]; assert.equal(geldig(zelfde, gat, "db/x")!.id, "nieuw", "in dezelfde seconde telt de laatste");
});

for (const prefix of [undefined, "klant-1"]) test(`overschreven, gewist en erbij gezet telt niet mee${prefix ? ", ook met een voorvoegsel" : ""}`, async () => {
  const c = await emmer(prefix);
  await zet(c, "manifest.enc", "eerst"); await zet(c, "manifest.enc", "goed"); await zet(c, "blobs/a", "foto"); await zet(c, "blobs/b & c", "mail"); await zet(c, "db/weg", "x"); await makeStore(c).delete("db/weg"); await zet(c, "manifest.enc.kopie", "ernaast");
  ouder(c, 2 * UUR); const moment = Date.now() - UUR;
  await zet(c, "manifest.enc", "rommel"); await zet(c, "manifest.enc", "nog meer rommel"); await zet(c, "blobs/a", "rommel"); await makeStore(c).delete("blobs/b & c"); await zet(c, "db/nep", "nep"); await zet(c, "blobs/nieuw", "nieuw"); await zet(c, "db/weg", "rommel");
  const [t] = await zonderNa([c], moment); s3.st.versiesPerBlad = 2;
  try {
    assert.deepEqual([await lees(t, "manifest.enc"), await lees(t, "blobs/a"), await lees(t, "blobs/b & c"), await lees(t, "db/nep"), await lees(t, "db/weg"), await lees(t, "bestaat-niet")], ["goed", "foto", "mail", null, null, null]);
    assert.deepEqual(await sleutels(t), ["blobs/a", "blobs/b & c", "blobs/nieuw", "manifest.enc", "manifest.enc.kopie"]); assert.deepEqual(await sleutels(t, "blobs/", "blobs/a"), ["blobs/b & c", "blobs/nieuw"]);
    assert.deepEqual((await makeStore(t).list("blobs/a")).map((o) => o.size), [4], "de grootte van de goede versie");
    assert.deepEqual(await Promise.all(["manifest.enc", "blobs/b & c", "db/nep", "db/weg"].map((k) => makeStore(t).head(k))), [true, true, false, false]);
    await makeStore(t).kopieer!("manifest.enc", "los/manifest"); assert.equal(await lees(c, "los/manifest"), "goed", "ook kopiëren neemt de goede versie"); await assert.rejects(async () => makeStore(t).kopieer!("db/nep", "los/nep"), /was er toen niet/);
    assert.deepEqual([await lees(c, "manifest.enc"), await lees(c, "db/nep")], ["nog meer rommel", "nep"], "zonder gat staat alles er zoals het nu is");
  } finally { s3.st.versiesPerBlad = 1000; }
  // De nieuwe cloud schrijft gewoon verder, en dat telt.
  await wacht(Math.max(0, t.over![0].tot - Date.now()) + 50);
  await zet(t, "manifest.enc", "van de nieuwe cloud"); await zet(t, "db/nep", "echt"); await makeStore(t).delete("blobs/a");
  assert.deepEqual([await lees(t, "manifest.enc"), await lees(t, "db/nep"), await lees(t, "blobs/a")], ["van de nieuwe cloud", "echt", null]); assert.ok(!(await sleutels(t)).includes("blobs/a"));
});

test("nog een keer terug: de gaten blijven allebei gelden, en een ouder moment slokt het vorige op", async () => {
  const c = await emmer(), nu = Date.now(), [een] = await zonderNa([c], nu - 5 * UUR), [twee] = await zonderNa([een], nu - UUR), [drie] = await zonderNa([twee], nu - 9 * UUR);
  assert.equal(twee.over!.length, 2); assert.equal(drie.over!.length, 1); assert.ok(drie.over![0].van <= nu - 9 * UUR); assert.equal(c.over, undefined, "de instellingen zelf veranderen niet");
});

test("een server met een oudere versie begint niet: die zou zonder iets te zeggen de laatste back-up terugzetten", async () => {
  const { startvak, STARTVAKKEN } = await import("../src/cluster/config.js"), { openJson, sealJson } = await import("../src/cluster/crypto.js"), k = crypto.randomBytes(32), c = await emmer(), met = { stores: await zonderNa([c], Date.now() - UUR) };
  assert.equal(startvak({ stores: [c] }), "bootstrap", "zonder gat blijft het zoals het was"); assert.ok(STARTVAKKEN.includes(startvak(met)));
  assert.throws(() => openJson(k, sealJson(k, met, startvak(met)), "bootstrap")); assert.equal(openJson<typeof met>(k, sealJson(k, met, startvak(met)), "bootstrap-gat").stores[0].over!.length, 1);
});

test("de klok van de opslag telt, niet die van dit toestel", async () => {
  const c = await emmer(), echt = Date.now; let t: Config;
  Date.now = () => echt() - 10 * 60_000; try { [t] = await zonderNa([c], echt() - UUR); } finally { Date.now = echt; }
  assert.ok(Math.abs(t!.over![0].tot - echt()) < 5000);
});

test("een opslag zonder oude versies: wat overschreven is, is er dan niet, en de rest wel", async () => {
  const c = await emmer(); s3.st.geenVersies.add(c.bucket!);
  await zet(c, "db/een", "goed"); await zet(c, "db/twee", "goed"); await zet(c, "blobs/a", "foto"); ouder(c, 2 * UUR); await zet(c, "db/twee", "rommel"); await zet(c, "blobs/b", "b");
  const [t] = await zonderNa([c], Date.now() - UUR);
  assert.deepEqual([await lees(t, "db/een"), await lees(t, "db/twee"), await lees(t, "blobs/b"), await lees(t, "blobs/niet")], ["goed", null, "b", null]); assert.deepEqual((await sleutels(t)).sort(), ["blobs/a", "blobs/b", "db/een"]);
  const dir = path.join(base, "map"), m: Config = { name: "map", type: "fs", purpose: "backup", dir };
  await zet(m, "db/een", "goed"); const f = path.join(dir, "db/een"), toen = new Date(Date.now() - 2 * UUR); fs.utimesSync(f, toen, toen); await zet(m, "db/twee", "rommel"); await zet(m, "blobs/b", "b");
  const [tm] = await zonderNa([m], Date.now() - UUR); assert.deepEqual([await lees(tm, "db/een"), await lees(tm, "db/twee"), await lees(tm, "blobs/b")], ["goed", null, "b"]); assert.deepEqual(await sleutels(tm), ["blobs/b", "db/een"]); assert.equal(await makeStore(tm).head("db/twee"), false);
});

test("een hele cloud terug terwijl de database en de bestanden overschreven zijn", async () => {
  const Database = (await import("better-sqlite3")).default, { db } = await import("../src/db.js"), { encryptBuffer } = await import("../src/cluster/crypto.js"), { verifyRestoredBlobs } = await import("../src/cluster/recovery.js");
  const { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js"), { makeSnapshot, restoreFromAny, uploadSegment } = await import("../src/cluster/backup.js");
  after(() => db.close());
  const c = await emmer(), store = makeStore(c), key = crypto.randomBytes(32), sha = (b: string) => crypto.createHash("sha256").update(b).digest("hex"), foto = `photos/originals/ab/${sha("vakantie")}.jpg`;
  installReplication(db); setTerm(db, 3); setLease(db, Date.now() + 120_000);
  const zetFoto = db.prepare("INSERT INTO photos (filename, path, mime, size, sha256, taken_at, added, user_id) VALUES ('x.jpg', ?, 'image/jpeg', ?, ?, 1, 1, 1)");
  const back = async () => { const s = await makeSnapshot(db, key, base); await store.put(s.key, s.open(), s.size); await s.cleanup(); }, stukje = async (f: () => unknown) => { const van = lastSeq(db); f(); await uploadSegment([store], key, entriesAfter(db, van)); };
  const instelling = (w: string) => db.prepare("INSERT INTO settings (key, value) VALUES ('proef', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(w);
  zetFoto.run(foto, 8, sha("vakantie")); await store.put(`blobs/${foto}`, await encryptBuffer(key, Buffer.from("vakantie"))); await back(); await stukje(() => instelling("goed")); const goed = lastSeq(db);
  ouder(c, 2 * UUR); const laatste = Math.max(...(await store.list("db/")).map((o) => o.at!)), moment = Date.now() - UUR;

  // Iemand met alle sleutels van de cloud: eigen wijzigingen, een nagemaakte back-up die nieuwer lijkt, en rommel over wat er al stond.
  await stukje(() => instelling("van de inbreker")); setTerm(db, 900); setLease(db, Date.now() + 120_000); await stukje(() => instelling("ook van de inbreker")); await back();
  const lijken = async (d: Config) => { const f = path.join(base, `terug-${++n}.sqlite`), r = await restoreFromAny([makeStore(d)], key, f), k = new Database(f, { readonly: true }); try { return { r, waarde: k.prepare("SELECT value FROM settings WHERE key = 'proef'").pluck().get(), blobs: await verifyRestoredBlobs(k, makeStore(d), key) }; } finally { k.close(); } };
  assert.equal((await lijken(c)).waarde, "ook van de inbreker", "de laatste back-up is dus de verkeerde");
  for (const k of [...s3.buckets.get(c.bucket!)!.objects.keys()]) await zet(c, k, "rommel");
  await assert.rejects(lijken(c), /niet te lezen/);

  const [t] = await zonderNa([c], moment), w = await totWaar([t]); assert.deepEqual([w.tot, w.term, w.stil], [laatste, 3, []]); assert.ok(w.oudste);
  const { r, waarde, blobs } = await lijken(t); assert.deepEqual([r!.seq, r!.term, waarde], [goed, 3, "goed"]); assert.deepEqual([blobs.checked, blobs.missing, blobs.damaged], [1, 0, 0]);
  assert.equal((await totWaar(await zonderNa([c], Date.now() - 5 * UUR))).tot, null, "toen was er nog geen back-up");
  s3.st.ingetrokken.add("weg"); assert.deepEqual((await totWaar(await zonderNa([{ ...c, accessKey: "weg" }], moment))).stil, [c.name]);
});
