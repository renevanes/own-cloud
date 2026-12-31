/** De inhoud nakijken waar lezen geld kost of uren duurt: minder vaak, nooit ongezien, en een kleine steekproef uit het archief. Met een nagebootste opslag. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-duurlezen-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db, getSetting, setSetting } = await import("../src/db.js"), { S3Store, kenmerk } = await import("../src/cluster/stores.js"), { encryptBuffer } = await import("../src/cluster/crypto.js");
const { kijkDeelNa, VAKKEN, vakTijden } = await import("../src/cluster/backupheel.js"), { duurVak } = await import("../src/cluster/vakken.js"), { archiefProefVan, kiesSteekproef } = await import("../src/cluster/archiefproef.js");
const { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
const { lijsten } = await import("../src/cluster/verdelen.js"), { nakijker } = await import("../src/cluster/goedekopie.js");

const DAG = 864e5, AANTAL = 40, blobs = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const maak = (name: string, region: string, purpose: "replica" | "backup" = "backup") => new S3Store({ name, type: "s3", purpose, endpoint, region, bucket: name, accessKey: "a", secretKey: "b" } as StoreConfig);
const ovh = maak("ovh-eu-west-par", "eu-west-par", "replica"), ovh2 = maak("ovh-gra", "gra"), gewoon = maak("upcloud-kopie", "x"), koud = maak("scaleway-fr-par", "fr-par");
for (const s of [ovh, ovh2, gewoon, koud]) await s.createBucket(false);
let gehaald: string[] = [];
const svc: any = { db, keys: { blobs }, dataDir: path.join(tmp, "server"), stores: [ovh, gewoon], timers: {}, raft: { isLeader: () => true }, elders: { lijst: [], has: () => false }, policy: () => ({ drillEveryDays: 7 }), getSetting, setSettingRaw: setSetting, fetchBlob: async () => false, due: () => true,
  get cfg() { return { stores: this.stores.map((s: any) => s.config) }; }, event() {}, gewonePrijs: () => 0.013 };
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const paden: string[] = [], open = new Map<string, Buffer>(), dicht = new Map<string, Buffer>();
for (let i = 0; i < AANTAL; i++) {
  const raw = Buffer.from(`bestand ${i}`), sha = crypto.createHash("sha256").update(raw).digest("hex"), rel = `files/${sha}`;
  db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, ?, ?, ?, ?, 0, 1, 1)").run(`f${i}`, rel, raw.length, sha);
  paden.push(rel); open.set(rel, raw); dicht.set(rel, await encryptBuffer(blobs, raw));
}
const vers = (s: InstanceType<typeof S3Store>, rel: string) => s3.buckets.get(s.config.bucket!)!.objects.get(`blobs/${rel}`)!.at(-1)!;
/** Zet alles neer in deze klasse, 200 dagen geleden. */
async function vul(s: InstanceType<typeof S3Store>, klasse?: string) { for (const r of paden) { await s.put(`blobs/${r}`, dicht.get(r)!); Object.assign(vers(s, r), { klasse, at: Date.now() - 200 * DAG }); } }
const ronde = { tussendoor: async () => {}, ver: () => {} };
/** Alle vakken in één keer, alsof er zoveel dagen verstreken zijn sinds alles voor het laatst is gelezen. */
const lees = (s: InstanceType<typeof S3Store>, dagen: number, duur = dagen) => { for (const [k, d] of [[kenmerk(s.config), dagen], [duurVak(kenmerk(s.config)), duur]] as const) for (let v = 0; v < VAKKEN; v++) db.prepare("INSERT INTO backup_vakken (opslag, vak, at) VALUES (?, ?, ?) ON CONFLICT(opslag, vak) DO UPDATE SET at = excluded.at").run(k, v, Date.now() - d * DAG); };
const uit = (s: InstanceType<typeof S3Store>) => gehaald.filter((x) => x.startsWith(`${s.config.bucket} `)).length;
/** Rondes tot elk vak een keer aan de beurt was. */
async function rond() { gehaald = []; let later = 0; const rijen = []; for (let i = 0; i < 30; i++) { const r = await kijkDeelNa(svc, ronde, true); later += r.reduce((n, x) => n + (x.later ?? 0), 0); rijen.push(...r); if (svc.stores.every((s: any) => Math.min(...vakTijden(db, kenmerk(s.config), null)) > Date.now() - DAG / 2)) break; } return { later, rijen }; }

beforeEach(async () => {
  db.exec("DELETE FROM backup_vakken; DELETE FROM cluster_events; DELETE FROM blob_queue"); setSetting("archief_proef", ""); setSetting("backup_ritme", ""); fs.rmSync(svc.dataDir, { recursive: true, force: true });
  svc.stores = [ovh, gewoon]; s3.st.terugMs = 0; s3.st.traag = (m, b, key) => { if (m === "GET" && key.startsWith("blobs/files/")) gehaald.push(`${b} ${key}`); return null; };
});

test("waar lezen geld kost slaat je cloud over wat een andere plek net goed vond, tot het een half jaar geleden is", async () => {
  await vul(ovh, "STANDARD_IA"); await vul(gewoon);
  lees(ovh, 31, 100); lees(gewoon, 31);
  const a = await rond(); assert.deepEqual([uit(ovh), uit(gewoon), a.later], [0, AANTAL, AANTAL]); assert.ok(a.rijen.every((r) => r.ok));
  lees(ovh, 31, 175); lees(gewoon, 31);
  const b = await rond(); assert.deepEqual([uit(ovh), b.later], [AANTAL, 0], "de volgende keer zou te laat zijn");
  assert.ok(Math.min(...vakTijden(db, duurVak(kenmerk(ovh.config)), null)) > Date.now() - DAG);
});

test("is de andere plek te lang niet nagekeken, weg, of is het bestand hier nieuw, dan wordt het gewoon gelezen", async () => {
  await vul(ovh, "STANDARD_IA"); await vul(gewoon);
  lees(ovh, 31, 40); lees(gewoon, 60); await rond(); assert.equal(uit(ovh), AANTAL, "te lang geleden");
  lees(ovh, 31, 40); lees(gewoon, 31); await gewoon.delete(`blobs/${paden[0]}`); vers(ovh, paden[1]).at = Date.now() - 2 * DAG;
  const herstel = await rond(); assert.equal(uit(ovh), 2, "wat elders ontbreekt en wat hier net kwam"); assert.ok(herstel.later === AANTAL - 2);
});

test("twee plekken waar lezen geld kost wachten niet op elkaar: de eerste leest in het gewone ritme", async () => {
  svc.stores = [ovh, ovh2]; await vul(ovh, "STANDARD_IA"); await vul(ovh2, "STANDARD_IA");
  lees(ovh, 31); lees(ovh2, 31); await rond(); assert.deepEqual([uit(ovh), uit(ovh2)], [AANTAL, 0]);
});

test("overgeslagen is niet bewezen: van de server gaat iets pas als het daar zelf is gelezen", async () => {
  await vul(ovh, "STANDARD_IA"); await vul(gewoon);
  const b = { rel: paden[0], grootte: dicht.get(paden[0])!.length, mtime: Date.now() - 150 * DAG }, goed = async () => !!(await nakijker(svc, await lijsten(svc), { alleenBewezen: true }).waarGoed(b, { dagen: 90, backup: "gewoon" }, false));
  lees(gewoon, 1); lees(ovh, 1, 170); assert.equal(await goed(), false);
  lees(ovh, 1, 1); assert.equal(await goed(), true);
});

test("uit het archief leest je cloud elk kwartaal een paar bestanden: eerst terugvragen, later nakijken", async () => {
  svc.stores = [gewoon, koud]; await vul(gewoon); await vul(koud, "GLACIER");
  const gevraagd = () => paden.filter((r) => vers(koud, r).terug !== undefined).length, proef = () => archiefProefVan(svc, koud.config);
  await rond(); const n = gevraagd(); assert.ok(n >= 1 && n <= 5); assert.deepEqual([proef()!.goed, proef()!.mis], [n, 0], "teruggevraagd, en in een volgende ronde gelezen");
  lees(koud, 31); lees(gewoon, 31); await rond(); assert.equal(gevraagd(), n, "dit kwartaal niet nog eens");
});

test("is een bestand uit het archief stuk, dan komt er een goed exemplaar voor terug, en anders is het niet goed", async () => {
  svc.stores = [gewoon, koud]; await vul(gewoon); await vul(koud, "GLACIER");
  for (const r of paden) vers(koud, r).body = await encryptBuffer(blobs, Buffer.from("knoeiwerk"));
  const { rijen } = await rond(); assert.ok(archiefProefVan(svc, koud.config)!.mis! >= 1); assert.ok(rijen.some((r) => r.store === koud.name && r.stand === "mis"));
  setSetting("archief_proef", ""); lees(koud, 31); lees(gewoon, 31);
  svc.fetchBlob = async (rel: string) => { const abs = path.join(svc.dataDir, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, open.get(rel)!); return true; };
  await rond(); const p = archiefProefVan(svc, koud.config)!; assert.ok(p.goed! >= 1 && p.mis === 0);
  svc.fetchBlob = async () => false;
});

test("een steekproef blijft klein", () => {
  assert.equal(kiesSteekproef(Array.from({ length: 50 }, () => ({ size: 1e6 }))).length, 5);
  assert.equal(kiesSteekproef([{ size: 60e6 }, { size: 60e6 }, { size: 2e9 }, { size: null }]).length, 1);
});
