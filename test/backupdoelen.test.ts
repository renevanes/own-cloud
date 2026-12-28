/** De vier doelen van de back-uptests: is alles er, is alles nog heel, om de beurt een volledige proef, en het ritme. Met een nagebootste opslag. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { waitFor } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-doelen-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db, getSetting, setSetting } = await import("../src/db.js"), { installReplication, lastSeq, setLease, setTerm, entriesAfter } = await import("../src/cluster/changelog.js");
const { makeSnapshot, uploadSegment } = await import("../src/cluster/backup.js"), { kenmerk, S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer } = await import("../src/cluster/crypto.js");
const { beurt, perPlek, ritme, standaard, volgende, zetRitme } = await import("../src/cluster/backupdoelen.js"), { dekking, kiesVakken, VAKKEN, vakTijden } = await import("../src/cluster/backupheel.js");
const { backupRonde, doe, lopend, testNu } = await import("../src/cluster/backupronde.js"), { unlinkStore } = await import("../src/cluster/service/opslag.js"), { backuptestStap } = await import("../src/cluster/backuptest.js"), { createJob } = await import("../src/cluster/jobs.js");

const UUR = 3600e3, DAG = 24 * UUR, AANTAL = 720, keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32) }, s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const winkel = (name: string, bucket = name) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket, accessKey: "a", secretKey: "b" } as StoreConfig);
const een = winkel("een"), twee = winkel("twee"), drie = winkel("drie"), anders = winkel("twee", "twee-nieuw"); for (const s of [een, twee, drie, anders]) await s.createBucket(false);
const beleid = { drillEveryDays: 7 }; let leidt = true, gehaald: string[] = [];
const svc: any = {
  db, keys, dataDir: path.join(tmp, "server"), stores: [een, twee], storeProgress: new Map(), toCheck: new Set(), timers: {}, raft: { isLeader: () => leidt }, elders: { lijst: [] }, fetchQueue: new Set(),
  policy: () => beleid, nodes: () => [{ id: "a" }, { id: "b" }], getSetting, setSettingRaw: setSetting, fetchBlob: async () => false, blobQueueLength: () => 0,
  get cfg() { return { stores: this.stores.map((s: any) => s.config) }; },
  event: (kind: string, message: string, level = "info", data?: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null),
};
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);

const paden: string[] = [], inhoud = new Map<string, Buffer>();
for (let i = 0; i < AANTAL; i++) {
  const raw = Buffer.from(`bestand ${i}`), sha = crypto.createHash("sha256").update(raw).digest("hex"), rel = `files/${sha}`;
  db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, ?, ?, ?, ?, 0, 1, 1)").run(`f${i}`, rel, raw.length, sha);
  paden.push(rel); inhoud.set(rel, raw);
}
const dicht = new Map<string, Buffer>(); for (const [rel, raw] of inhoud) dicht.set(rel, await encryptBuffer(keys.blobs, raw));
const zetNeer = async (s: InstanceType<typeof S3Store>, rels = paden) => { for (let i = 0; i < rels.length; i += 50) await Promise.all(rels.slice(i, i + 50).map((r) => s.put(`blobs/${r}`, dicht.get(r)!))); };
const vul = async (s: InstanceType<typeof S3Store>) => { await zetNeer(s); const b = await makeSnapshot(db, keys.db, tmp); await s.put(b.key, b.open(), b.size); b.cleanup(); };
for (const s of [een, twee]) await vul(s);
/** Zoals de hoofdlus: de laatste wijzigingen gaan naar elke opslag, ook als de test er zelf een schrijft. */
let gestuurd = lastSeq(db), stuurt = false;
const sturen = setInterval(async () => { if (stuurt) return; stuurt = true; try { const e = entriesAfter(db, gestuurd); if (e.length) { await uploadSegment([een, twee, drie, anders], keys.db, e); gestuurd = e.at(-1)!.seq; } for (const s of [een, twee, drie, anders]) svc.storeProgress.set(s.name, gestuurd); } finally { stuurt = false; } }, 20);
after(() => clearInterval(sturen));

beforeEach(() => {
  leidt = true; svc.stores = [een, twee]; svc.toCheck.clear(); svc.timers = {}; beleid.drillEveryDays = 7; svc.fetchBlob = async () => false;
  db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs; DELETE FROM backup_vakken; DELETE FROM blob_queue"); setSetting("backup_ritme", ""); setSetting("backup_bezig", "");
  gehaald = []; s3.st.traag = (m, _b, key) => { if (m === "GET" && key.startsWith("blobs/files/")) gehaald.push(key.slice(6)); return null; };
});
const zet = (kind: string, at: number, uit: Record<string, string>, extra = {}) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, 'x', ?)")
  .run(at, Object.values(uit).includes("mis") ? "error" : Object.values(uit).every((u) => u === "goed") ? "info" : "warn", kind, JSON.stringify(Object.entries(uit).map(([store, stand]) => ({ store, kenmerk: kenmerk([een, twee, drie].find((s) => s.name === store)!.config), ok: stand === "goed", stand, durationMs: 1000, ...extra }))));
const drills = () => (db.prepare("SELECT params FROM cluster_jobs WHERE type = 'drill' ORDER BY created").pluck().all() as string[]).map((p) => JSON.parse(p).stores);

test("is alles er: alles staat er, zonder iets op te halen, en de uitslag zegt hoe je cloud er toen uitzag", async () => {
  const [a, b] = (await doe(svc, "compleet", false))!;
  assert.deepEqual([a.stand, a.ok, a.totaal, a.mist, b.stand], ["goed", true, AANTAL, 0, "goed"]); assert.deepEqual(gehaald, []);
  const e = db.prepare("SELECT level, data FROM cluster_events WHERE kind = 'proef.compleet'").get() as { level: string; data: string }, [r] = JSON.parse(e.data);
  assert.equal(e.level, "info"); assert.deepEqual([r.toen.servers, r.toen.opslag, typeof r.toen.versie], [2, 2, "string"]); assert.equal(lopend(svc), null);
});

test("er ontbreekt iets, er is iets afgekapt, of de lijst zelf klopt niet", async () => {
  const [weg, kort, onderweg] = paden;
  await twee.delete(`blobs/${weg}`); await twee.put(`blobs/${kort}`, dicht.get(kort)!.subarray(0, 40)); await twee.delete(`blobs/${onderweg}`);
  db.prepare("INSERT INTO blob_queue (rel, added) VALUES (?, 1)").run(onderweg);
  const [a, b] = (await doe(svc, "compleet", false))!;
  assert.deepEqual([a.stand, b.stand, b.mist, b.stuk, b.onderweg], ["goed", "mis", 1, 1, 1]); assert.deepEqual(gehaald, [kort], "alleen wat niet klopt wordt opgehaald");
  assert.equal(svc.timers.reconcile, 0, "wat ontbreekt gaat er meteen opnieuw heen"); assert.equal(perPlek(svc, "compleet")[1].mis, 1);
  // Een andere grootte die toch goed is (ingepakt voordat we dat bijhielden) is geen fout.
  await zetNeer(twee, [weg, kort, onderweg]); db.exec("DELETE FROM blob_queue");
  const groot = await encryptBuffer(keys.blobs, inhoud.get(kort)!); db.prepare("INSERT INTO opslag_klein (rel, bytes) VALUES (?, ?)").run(weg, 7); await twee.put(`blobs/${kort}`, groot);
  assert.equal((await doe(svc, "compleet", false))![1].stand, "goed"); db.exec("DELETE FROM opslag_klein");
});

test("een nieuwe opslagplaats die nog gevuld wordt is geen fout, een opslag die niet antwoordt ook niet, maar het bewijst niets", async () => {
  svc.stores = [een, drie]; svc.toCheck.add("drie"); for (const r of paden) db.prepare("INSERT INTO blob_queue (rel, added) VALUES (?, 1)").run(r);
  const [a, b] = (await doe(svc, "compleet", false))!; assert.deepEqual([a.stand, b.stand, b.onderweg], ["goed", "wacht", AANTAL]); assert.equal(beurt(svc)?.store, "een", "drie is nog niet aan de beurt");
  db.exec("DELETE FROM blob_queue"); svc.stores = [een, twee];
  const kapot = new S3Store({ ...twee.config, endpoint: "http://127.0.0.1:9" }); svc.stores = [een, kapot];
  const [, c] = (await doe(svc, "compleet", false))!; assert.equal(c.stand, "stil"); assert.ok(c.melding); assert.equal(perPlek(svc, "compleet")[1].mis, 0);
});

test("is alles nog heel: elke dag een deel, en na de gekozen tijd is alles een keer opgehaald", async () => {
  zetRitme(svc, "heel", 14); let nu = Date.now(); const per = Math.ceil(VAKKEN / 14), k = kenmerk(een.config), alles = new Set<string>(); svc.stores = [een];
  const [eerste] = (await doe(svc, "heel", true))!; assert.equal(eerste.stand, "goed"); assert.ok(eerste.totaal > 10 && eerste.totaal < AANTAL / 5, `een deel: ${eerste.totaal}`); assert.equal(new Set(gehaald).size, eerste.totaal);
  assert.equal(vakTijden(db, k, null).filter(Boolean).length, per); assert.ok(Math.abs(dekking(svc)[0].deel - per / VAKKEN) < 1e-9); assert.equal(dekking(svc)[0].alles, null);
  // De dagen erna, zonder te wachten: elke dag de vakken die nog niet aan de beurt waren.
  for (const r of gehaald) alles.add(r);
  for (let d = 1; d < 14; d++) { db.prepare("UPDATE backup_vakken SET at = at - ?").run(DAG); db.prepare("UPDATE cluster_events SET ts = ts - ?").run(DAG); gehaald = []; await doe(svc, "heel", true); for (const r of gehaald) alles.add(r); }
  assert.equal(alles.size, AANTAL); assert.equal(dekking(svc)[0].deel, 1); assert.ok(dekking(svc)[0].alles! < nu);
});

test("de vakken voor vandaag: gemiste dagen worden ingehaald, een onderbroken ronde telt mee, en een volledige proef ook", () => {
  const nu = Date.now(), nooit = new Array<number>(VAKKEN).fill(0);
  assert.equal(kiesVakken(nooit, 30, null, nu).length, 12); assert.equal(kiesVakken(nooit, 30, nu - DAG, nu).length, 12); assert.equal(kiesVakken(nooit, 30, nu - 2 * DAG, nu).length, 24); assert.equal(kiesVakken(nooit, 30, nu - 40 * DAG, nu).length, 36, "niet alles tegelijk");
  const half = nooit.map((_, i) => (i < 5 ? nu - UUR : 0)), rest = kiesVakken(half, 30, nu - DAG, nu); assert.equal(rest.length, 7); assert.ok(rest.every((v) => v >= 5));
  assert.deepEqual(kiesVakken(nooit.map(() => nu - UUR), 30, nu - DAG, nu), []);
});

test("een bestand dat stuk of weg is, wordt opnieuw neergezet; is er nergens een goed exemplaar, dan is het mis", async () => {
  svc.stores = [een]; zetRitme(svc, "heel", 14); const eerst = new Set<string>(); await doe(svc, "heel", true); for (const r of gehaald) eerst.add(r);
  const [stuk, weg, verloren] = eerst; db.exec("DELETE FROM backup_vakken; DELETE FROM cluster_events");
  const fout = Buffer.from(dicht.get(stuk)!); fout[fout.length - 3] ^= 1; await een.put(`blobs/${stuk}`, fout); await een.delete(`blobs/${weg}`);
  for (const r of [stuk, weg]) { const f = path.join(svc.dataDir, r); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, inhoud.get(r)!); }
  const [a] = (await doe(svc, "heel", true))!; assert.deepEqual([a.stand, a.hersteld, a.mist, a.stuk], ["goed", 2, 0, 0]);
  assert.deepEqual((await een.getBuffer(`blobs/${weg}`)) !== null, true);
  // Ook de kopie op de server is stuk: dan blijft de goede plek leeg en zegt hij het, en het vak telt niet als nagekeken.
  db.exec("DELETE FROM backup_vakken; DELETE FROM cluster_events"); await een.delete(`blobs/${verloren}`); const f = path.join(svc.dataDir, verloren); fs.writeFileSync(f, "iets anders");
  const [b] = (await doe(svc, "heel", true))!; assert.deepEqual([b.stand, b.mist, b.hersteld], ["mis", 1, undefined]); assert.equal(await een.head(`blobs/${verloren}`), false);
  assert.equal(vakTijden(db, kenmerk(een.config), null).filter(Boolean).length, Math.ceil(VAKKEN / 14) - 1);
  await zetNeer(een, [verloren]); fs.rmSync(svc.dataDir, { recursive: true, force: true });
});

test("kwam een bestand bij een test niet goed terug, dan bekijkt je cloud het meteen zelf en zet het zo nodig opnieuw neer", async () => {
  const { kijkNa } = await import("../src/cluster/backupheel.js"); await zetNeer(een, paden.slice(0, 4)); const [goed, stuk, nergens] = paden;
  await een.put(`blobs/${stuk}`, Buffer.from("rommel")); await een.delete(`blobs/${nergens}`);
  const f = path.join(svc.dataDir, stuk); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, inhoud.get(stuk)!); fs.rmSync(path.join(svc.dataDir, nergens), { force: true });
  assert.deepEqual(await kijkNa(svc, een, [{ p: goed, uit: "stil" }, { p: stuk, uit: "stuk" }, { p: nergens, uit: "weg" }, { p: "mail/raw/weggegooid.eml", uit: "weg" }]), { goed: 2, hersteld: 1, mis: 1, stil: 0 });
  assert.equal((await kijkNa(svc, een, [{ p: stuk, uit: "stuk" }])).goed, 1, "nu staat het er goed"); await zetNeer(een, [nergens]);
});

test("elke dag de lichte tests, en na iets wat misging eerder; een nieuwe opslagplaats wacht nergens op", () => {
  const nu = Date.now(); assert.equal(volgende(svc, "compleet"), 0); zet("proef.compleet", nu - UUR, { een: "goed", twee: "goed" });
  assert.equal(volgende(svc, "compleet"), nu - UUR + DAG); svc.stores = [een, twee, drie]; assert.equal(volgende(svc, "compleet"), 0);
  svc.stores = [een, anders]; assert.equal(volgende(svc, "compleet"), 0, "dezelfde naam op een andere plek is een andere opslag"); svc.stores = [een, twee];
  const rij: number[] = []; for (let i = 0; i < 4; i++) { zet("proef.compleet", nu + i, { een: "goed", twee: "mis" }); rij.push((volgende(svc, "compleet") - nu - i) / UUR); } assert.deepEqual(rij, [1, 6, 24, 24], "nooit langer dan het gewone ritme");
});

test("de volledige proef: om de beurt, een nieuwe plek eerst, en een mislukte eerder opnieuw", () => {
  const nu = Date.now(); svc.stores = [een, twee, drie];
  assert.equal(beurt(svc), null, "eerst moet alles er staan"); zet("proef.compleet", nu, { een: "goed", twee: "goed", drie: "goed" }); assert.deepEqual(beurt(svc), { store: "een", at: 0 });
  zet("drill", nu - 50 * DAG, { twee: "goed" }); zet("drill", nu - 20 * DAG, { een: "goed" }); assert.deepEqual(beurt(svc), { store: "drie", at: 0 });
  zet("drill", nu - 5 * DAG, { drie: "goed" }); assert.deepEqual(beurt(svc), { store: "twee", at: nu + 25 * DAG }, "de oudste, een maand na de vorige");
  zet("drill", nu, { een: "mis" }); assert.deepEqual(beurt(svc), { store: "een", at: nu + UUR }); zet("drill", nu + 1, { een: "mis" }); assert.deepEqual(beurt(svc), { store: "een", at: nu + 1 + 6 * UUR });
  svc.stores = [twee]; assert.deepEqual(beurt(svc), { store: "twee", at: nu - 20 * DAG }, "met één plek telt alleen die");
});

test("het ritme volgt het profiel, en een eigen keuze gaat voor", () => {
  assert.deepEqual([14, 7, 3].map((drillEveryDays) => (["compleet", "heel", "terug", "ramp"] as const).map((d) => standaard(d, { drillEveryDays }))), [[7, 90, 60, 180], [1, 30, 30, 90], [1, 14, 14, 90]]);
  zetRitme(svc, "terug", 90); assert.equal(ritme(svc, "terug"), 90); beleid.drillEveryDays = 3; assert.equal(ritme(svc, "terug"), 90); assert.equal(ritme(svc, "heel"), 14); zetRitme(svc, "terug", null); assert.equal(ritme(svc, "terug"), 14);
  setSetting("backup_ritme", JSON.stringify({ terug: 5 })); assert.equal(ritme(svc, "terug"), 14, "alleen wat te kiezen is");
});

test("de vaste ronde begint één ding tegelijk, en een update gaat voor", async () => {
  const klaar = () => waitFor("klaar", () => !lopend(svc), 20_000, 20), soorten = () => db.prepare("SELECT DISTINCT kind FROM cluster_events WHERE kind LIKE 'proef.%' ORDER BY id").pluck().all();
  db.prepare("INSERT INTO cluster_jobs (id, type, status, created, updated) VALUES ('u', 'update', 'running', 1, 1)").run();
  backupRonde(svc); assert.equal(lopend(svc), null); assert.equal(testNu(svc, "compleet"), false); db.exec("DELETE FROM cluster_jobs");
  backupRonde(svc); assert.equal(lopend(svc)?.doel, "compleet"); backupRonde(svc); await klaar(); assert.deepEqual(soorten(), ["proef.compleet"]);
  backupRonde(svc); assert.equal(lopend(svc)?.doel, "heel"); await klaar(); assert.deepEqual(soorten(), ["proef.compleet", "proef.heel"]);
  backupRonde(svc); assert.deepEqual(drills(), [["een"]]); backupRonde(svc); assert.equal(drills().length, 1, "die loopt al");
  // Dezelfde vraag is dezelfde test; een andere plek, of allemaal, komt erachteraan.
  assert.equal(testNu(svc, "terug", "een"), true); assert.equal(drills().length, 1); testNu(svc, "terug", "twee"); testNu(svc, "terug", "twee"); assert.deepEqual(drills().at(-1), ["twee"]); assert.equal(drills().length, 2);
  const id = createJob(svc, "drill", {}); assert.equal(createJob(svc, "drill", {}), id); assert.equal(drills().length, 3);
});

test("begint er een update of wisselt de leiding, dan stopt de test zonder uitslag", async () => {
  for (const stop of [() => db.prepare("INSERT INTO cluster_jobs (id, type, status, created, updated) VALUES ('u', 'update', 'pending', 1, 1)").run(), () => { leidt = false; }]) {
    db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs; DELETE FROM backup_vakken"); leidt = true; let n = 0;
    s3.st.traag = (m, _b, key) => (m === "GET" && key.startsWith("blobs/files/") ? new Promise((r) => { if (++n === 8) stop(); setTimeout(r, 150); }) : null);
    zetRitme(svc, "heel", 14); assert.equal(await doe(svc, "heel", false), null); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_events WHERE kind LIKE 'proef.%'").pluck().get(), 0); assert.ok(n < 60, `gestopt na ${n}`);
  }
});

test("een volledige proef van één plek laat de andere met rust", async () => {
  db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES ('d', 'drill', ?, '{}', 'running', ?, ?)").run(JSON.stringify({ stores: ["twee"] }), Date.now(), Date.now());
  const emmers = new Set<string>(); s3.st.traag = (m, b) => { if (m === "GET") emmers.add(b); return null; };
  const job = db.prepare("SELECT id, created FROM cluster_jobs").get() as { id: string; created: number };
  const r = await waitFor("de proef klaar", () => { const u = backuptestStap(svc, { stores: ["twee"] }, job); return (u?.done || u?.fail) && u; }, 60_000, 50);
  assert.equal(r.done, true); assert.deepEqual([...emmers], ["twee"]); const [p, q] = perPlek(svc, "terug"); assert.equal(p.gelukt, null); assert.ok(q.gelukt); assert.equal(dekking(svc)[1].deel, 1, "alles is daarmee nagekeken"); assert.equal(dekking(svc)[0].deel, 0);
});

test("een opslagplaats gaat pas weg als je cloud bewezen terugkomt uit een die blijft; een test van buiten telt niet", async () => {
  const los: string[] = []; svc.zetBeheer = async ({ stores }: any) => { los.push(...stores.map((s: any) => s.name)); };
  // Elke uitslag hieronder is zelf ook een wijziging: eerst staat die overal, anders is een opslag terecht nog niet bij.
  const bij = () => waitFor("alles staat er", () => [een, twee].every((s) => svc.storeProgress.get(s.name) >= lastSeq(db)), 10_000, 10);
  zet("drill-buiten", Date.now(), { twee: "goed" }); zet("drill", Date.now() - DAG, { een: "goed" }); await bij();
  assert.deepEqual(await unlinkStore(svc, "een", 1), { ok: false, test: true }); assert.deepEqual(drills(), [["twee"]]); assert.deepEqual(los, []);
  zet("drill", Date.now(), { twee: "goed" }); await bij(); assert.deepEqual(await unlinkStore(svc, "een", 1), { ok: true }); assert.deepEqual(los, ["twee"]);
});
