/** Eén stap die lang duurt of blijft hangen houdt de rest niet op: de lus zelf, en een echte server met een trage opslag en een lange back-uptest. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Doorloop } from "../src/cluster/doorloop.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const even = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("na de grens gaat de lus door; dezelfde stap begint pas opnieuw als hij klaar is", async (t) => {
  process.env.EIGEN_STAP_MS = "40"; t.after(() => { delete process.env.EIGEN_STAP_MS; });
  const gezegd: string[] = [], d = new Doorloop((s, wat) => gezegd.push(`${s.naam} ${wat}`));
  let keer = 0, klaar = () => {};
  const lang = () => { keer++; return new Promise<void>((r) => { klaar = r; }); };
  const t0 = Date.now(); await d.stap("a", "A", lang); assert.ok(Date.now() - t0 < 500);
  await d.stap("a", "A", lang); assert.equal(keer, 1, "niet dubbel");
  let ander = false; await d.stap("b", "B", () => { ander = true; }); assert.ok(ander);
  assert.deepEqual([d.los().map((s) => s.naam), gezegd], [["a"], ["a los"]]);
  klaar(); await even(5); assert.deepEqual([d.los(), gezegd], [[], ["a los", "a klaar"]]);
  await d.stap("a", "A", async () => { keer++; }); assert.equal(keer, 2);
  await assert.rejects(d.stap("c", "C", async () => { throw new Error("mis"); }), /mis/); assert.equal(d.loopt("c"), false);
  await assert.rejects(d.stap("d", "D", () => { throw new Error("meteen mis"); }), /meteen mis/); assert.equal(d.loopt("d"), false);
});

test("echt: tijdens een lange back-uptest gaan wijzigingen, back-ups en andere opdrachten door, en een opslag die hangt houdt de andere niet op", { skip: process.env.SKIP_CLUSTER === "1", timeout: 180_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "doorloop-")), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "vier losse woorden achterelkaar";
  const maak = (name: string, purpose: StoreConfig["purpose"]): StoreConfig => ({ name, type: "s3", purpose, endpoint, region: "x", bucket: name, accessKey: "a", secretKey: "b" });
  const stores = [maak("werk", "replica"), maak("kopie", "backup"), maak("derde", "backup")];
  for (const s of stores) await new S3Store(s).createBucket(false);
  process.env.EIGEN_STAP_MS = "1500";
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] }, stores);
  delete process.env.EIGEN_STAP_MS;
  let laat = () => {};
  /** Op deze verzoeken antwoordt de opslag pas na `laat()`. */
  const houdVast = (welke: (methode: string, bucket: string, key: string) => boolean) => {
    const poort = new Promise<void>((r) => { laat = () => { s3.st.traag = () => null; r(); }; });
    s3.st.traag = (...v) => (welke(...v) ? poort : null);
  };
  t.after(async () => { laat(); killAll(h); await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${h.first.http}`, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const stuur = (p: string, body: unknown) => api(url, p, { method: "POST", token, body });
  /** Hoeveel wijzigingen elke opslag achterloopt. */
  const achter = async () => { const s = (await api(url, "/api/cluster/status", { token })).json; return Object.fromEntries(s.stores.map((x: { name: string; uploadedSeq: number | null }) => [x.name, s.lastSeq - (x.uploadedSeq ?? 0)])) as Record<string, number>; };
  const taak = (id: string) => readDb(data, (db) => db.prepare("SELECT status, created, updated FROM cluster_jobs WHERE id = ?").get(id) as { status: string; created: number; updated: number });
  const bij = (...namen: string[]) => waitFor(`${namen.join(" en ")} bij`, async () => { const a = await achter(); return namen.every((n) => a[n] === 0); }, 30_000);
  for (let i = 0; i < 3; i++) await stuur("/api/contacts", { name: `Klant ${i}` });
  await bij("werk", "kopie", "derde");
  await waitFor("de eerste test, die vanzelf begint", () => readDb(data, (db) => db.prepare("SELECT 1 FROM cluster_events WHERE kind = 'drill'").get()), 30_000);

  // Uit 'kopie' komt niets terug tot `laat()`: de test van die opslag blijft bezig.
  houdVast((m, bucket, key) => m === "GET" && bucket === "kopie" && key.startsWith("db/snapshots/"));
  const drill = (await stuur("/api/cluster/jobs", { type: "drill" })).json.id as string;
  assert.equal((await stuur("/api/cluster/jobs", { type: "drill" })).json.id, drill, "nog een keer vragen is dezelfde test");
  await waitFor("de eerste opslag getest", () => /"store":"werk"/.test(readDb(data, (db) => db.prepare("SELECT state FROM cluster_jobs WHERE id = ?").pluck().get(drill) as string) ?? ""), 30_000);
  for (let i = 0; i < 5; i++) await stuur("/api/contacts", { name: `Tijdens de test ${i}` });
  await bij("werk", "kopie", "derde");
  const snap = (await stuur("/api/cluster/jobs", { type: "snapshot" })).json.id as string;
  await waitFor("een back-up tijdens de test", () => taak(snap)?.status === "done", 30_000);
  assert.equal(taak(drill)?.status, "running", "de test loopt dan nog"); laat();
  await waitFor("de test klaar", () => taak(drill)?.status === "done", 60_000);
  const uitslag = readDb(data, (db) => db.prepare("SELECT level, data FROM cluster_events WHERE kind = 'drill' AND ts >= ?").all(taak(drill)!.created) as { level: string; data: string }[])!;
  assert.equal(uitslag.length, 1); assert.deepEqual(JSON.parse(uitslag[0].data).map((r: { store: string; ok: boolean }) => [r.store, r.ok]), [["werk", true], ["kopie", true], ["derde", true]]);

  // Eén opslag neemt niets meer aan zonder een fout te geven. De andere twee blijven bij, en er is te lezen wat er aan de hand is.
  houdVast((m, bucket) => m === "PUT" && bucket === "kopie");
  await stuur("/api/contacts", { name: "Terwijl er een hangt" });
  await waitFor("de lus gaat door", () => readDb(data, (db) => db.prepare("SELECT 1 FROM cluster_events WHERE kind = 'doorloop' AND message LIKE '%kopie%duurt langer%'").get()), 20_000);
  await stuur("/api/contacts", { name: "En daarna" });
  await bij("werk", "derde"); assert.ok((await achter()).kopie > 0, "de trage loopt achter, de andere niet");
  laat(); await bij("kopie");
});
