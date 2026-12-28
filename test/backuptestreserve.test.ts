/** De back-uptest op een reserve: wie het kan, dezelfde vraag is dezelfde test, stoppen als niemand meer vraagt, en verdergaan. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-testreserve-"));
// Een eigen map voor tijdelijke bestanden: andere tests lopen tegelijk.
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), TMPDIR: path.join(tmp, "tijdelijk") }); fs.mkdirSync(process.env.TMPDIR!);
const { db } = await import("../src/db.js"), { installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot } = await import("../src/cluster/backup.js"), { S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer } = await import("../src/cluster/crypto.js");
const { FUNCTIE, KanNiet, kiesReserve, maat, ReserveWeg, stopHier, testDaar, testHier } = await import("../src/cluster/backuptestreserve.js"), { localNodeInfo } = await import("../src/cluster/updates.js");
const { schijfmeter } = await import("../src/schijfruimte.js"), { geremd, doeNu } = await import("../src/druk.js");
type Antwoord = import("../src/cluster/backuptestreserve.js").Antwoord;

const AANTAL = 300, keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32), cluster: crypto.randomBytes(32) };
const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const config: StoreConfig = { name: "kopie", type: "s3", purpose: "backup", endpoint, region: "x", bucket: "kopie", accessKey: "a", secretKey: "b" }, st = new S3Store(config);
const echt = { ...maat }, ruimte = schijfmeter.ruimte;
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

await st.createBucket(false);
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
for (let i = 0; i < AANTAL; i++) {
  const raw = Buffer.from(`mail ${i}`), rel = `mail/raw/${crypto.createHash("sha256").update(raw).digest("hex")}.eml`;
  db.prepare("INSERT INTO messages(message_id,thread_key,folder,labels,to_addrs,cc_addrs,subject,date,raw_path,size,user_id) VALUES (?,?,'inbox','[]','[]','[]','test',1,?,?,1)").run(`t-${i}`, `t-${i}`, rel, raw.length);
  await st.put(`blobs/${rel}`, await encryptBuffer(keys.blobs, raw));
}
const snap = await makeSnapshot(db, keys.db, tmp); await st.put(snap.key, snap.open(), snap.size); snap.cleanup();

let nr = 0, gehaald = 0;
/** Een reserve met een eigen map. */
const reserve = (dataDir = path.join(tmp, `reserve-${nr++}`)): any => ({ dataDir, db, stores: [st], keys, self: { id: "b" }, raft: { leaderId: "a" } });
const vraag = (opdracht = `drill-${nr}`) => ({ opdracht, store: "kopie", verwacht: 0 }), niets = () => {}, even = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wacht = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await even(25); assert.ok(ok()); };
beforeEach(() => {
  Object.assign(maat, echt, { vraag: 20 }); schijfmeter.ruimte = ruimte; gehaald = 0; doeNu("backuptest");
  s3.st.traag = (m, _b, key) => { if (m === "GET" && key.startsWith("blobs/")) gehaald++; return null; };
});

test("de leider krijgt van de reserve dezelfde uitslag als van een eigen test, en ziet hoe ver hij is", async () => {
  const daar = reserve(), v = vraag(), ver: number[] = [];
  const r = await testDaar({ keys } as any, { cluster_url: "x" }, v, niets, (x) => ver.push(x.van), async () => JSON.parse(JSON.stringify(testHier(daar, v))) as Antwoord);
  assert.deepEqual([r.blobs.total, r.blobs.checked, r.blobs.missing, r.blobs.damaged, r.seq], [AANTAL, AANTAL, 0, 0, lastSeq(db)]);
  assert.ok(ver.length && ver.every((x) => x === AANTAL));
  const na = gehaald; assert.ok("klaar" in testHier(daar, v), "een nieuwe leider die hetzelfde vraagt krijgt meteen de uitslag"); assert.equal(gehaald, na);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith("drill-")), [], "er blijft niets achter");
});

test("vraagt niemand er meer naar, dan stopt hij; wie het daarna vraagt gaat verder", async () => {
  const daar = reserve(), v = vraag(); let laat = niets, vast = 0;
  s3.st.traag = (m, _b, key) => (m === "GET" && key.startsWith("blobs/") && ++gehaald > 250 ? (vast++, new Promise<void>((r) => { const was = laat; laat = () => { was(); r(); }; })) : null);
  testHier(daar, v); await wacht(() => vast > 0);
  maat.stil = 100; await even(150); laat(); s3.st.traag = (m, _b, key) => { if (m === "GET" && key.startsWith("blobs/")) gehaald++; return null; };
  // Zolang hij nog bezig is met stoppen vraagt niemand iets; daarna begint dezelfde vraag opnieuw.
  await stopHier(daar); maat.stil = echt.stil; const eerst = gehaald; gehaald = 0; assert.ok(eerst < AANTAL + 12);
  let a: Antwoord = testHier(daar, v); assert.ok("sinds" in a);
  await wacht(() => { a = testHier(daar, v); return "klaar" in a; });
  assert.ok("klaar" in a && a.klaar.eerder > 0 && a.klaar.blobs.checked === AANTAL && a.klaar.eerder + gehaald === AANTAL, "alleen wat nog niet was nagekeken");
});

test("wil de leider de uitslag niet meer, dan stopt de reserve meteen en niet pas na een tijd stilte", async () => {
  const daar = reserve(), v = vraag(); let door = true, vrij = niets;
  s3.st.traag = (m, _b, key) => (m === "GET" && key.startsWith("blobs/") && ++gehaald > 50 ? new Promise<void>((r) => { const was = vrij; vrij = () => { was(); r(); }; }) : null);
  const uit = testDaar({ keys } as any, { cluster_url: "x" }, v, () => { if (!door) throw new Error("er begint een update"); }, undefined, async (x) => testHier(daar, x));
  await wacht(() => gehaald > 50); door = false; await assert.rejects(uit, /update/);
  vrij(); s3.st.traag = () => null; await stopHier(daar); assert.ok(gehaald < AANTAL);
  assert.ok("sinds" in testHier(daar, v), "daarna kan dezelfde vraag opnieuw"); await wacht(() => "klaar" in testHier(daar, v));
});

test("wat de reserve niet kan, zegt hij meteen; een echte fout is een fout", async () => {
  const leidt = reserve(); leidt.raft.leaderId = "b"; assert.ok("kanNiet" in testHier(leidt, vraag()));
  assert.ok("kanNiet" in testHier(reserve(), { ...vraag(), store: "onbekend" }));
  schijfmeter.ruimte = () => ({ totaal: 50e9, vrij: 1.0005e9 }); assert.match((testHier(reserve(), vraag()) as { kanNiet: string }).kanNiet, /ruimte/); schijfmeter.ruimte = ruimte;
  await assert.rejects(testDaar({ keys } as any, { cluster_url: "x" }, vraag(), niets, undefined, async () => ({ kanNiet: "vol" })), KanNiet);
  const daar = reserve(), v = { ...vraag(), verwacht: lastSeq(db) + 5 };
  await assert.rejects(testDaar({ keys } as any, { cluster_url: "x" }, v, niets, undefined, async () => testHier(daar, v)), (e: Error) => !(e instanceof KanNiet) && /verwacht minstens/.test(e.message));
});

test("valt de reserve weg of begint hij steeds opnieuw, dan houdt de leider op en wacht hij even", async () => {
  maat.weg = 80; assert.equal(geremd("backuptest"), null);
  await assert.rejects(testDaar({ keys } as any, { cluster_url: "x" }, vraag(), niets, undefined, async () => { throw new Error("weg"); }), ReserveWeg);
  assert.ok(geremd("backuptest")); doeNu("backuptest"); maat.weg = echt.weg; let n = 0;
  await assert.rejects(testDaar({ keys } as any, { cluster_url: "x" }, vraag(), niets, undefined, async () => ({ sinds: ++n, ver: null })), ReserveWeg); assert.equal(n, maat.keer + 1);
  await assert.rejects(testDaar({ keys } as any, { cluster_url: "x" }, vraag(), () => { throw new Error("leiding weg"); }, undefined, async () => ({ sinds: 1, ver: null })), /leiding weg/);
});

test("de leider kiest een reserve die bij is, antwoordt en hetzelfde kan; zonder reserve is er geen", () => {
  const nu = localNodeInfo(), goed = { version: nu.version, features: [FUNCTIE], ruimte: { vrij: 5, totaal: 9 } }, stand = lastSeq(db);
  const kies = (n: Record<string, { info?: object; peer?: object; rij?: object }>) => kiesReserve({
    db, self: { id: "a" }, getSetting: () => JSON.stringify(Object.fromEntries(Object.entries(n).map(([id, x]) => [id, { ...goed, ...x.info }]))),
    nodes: () => [{ id: "a", cluster_url: "x" }, ...Object.entries(n).map(([id, x]) => ({ id, cluster_url: "x", ...x.rij }))],
    raft: { peers: new Map(Object.entries(n).map(([id, x]) => [id, { ackSeq: stand, lastContact: Date.now(), ...x.peer }])) },
  } as any)?.id ?? null;
  assert.equal(kies({}), null); assert.equal(kies({ b: {} }), "b"); assert.equal(kies({ b: {}, c: { info: { ruimte: { vrij: 8, totaal: 9 } } } }), "c");
  assert.equal(kies({ b: { info: { version: "0.1" } } }), null); assert.equal(kies({ b: { info: { features: [] } } }), null);
  assert.equal(kies({ b: { peer: { lastContact: Date.now() - 60_000 } } }), null); assert.equal(kies({ b: { peer: { ackSeq: stand - maat.achter - 1 } } }), null);
  assert.equal(kies({ b: { rij: { cluster_url: null } } }), null);
});
