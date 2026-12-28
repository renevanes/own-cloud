/** Het scherm Back-uptests (src/zekerheid/backuptests.ts): de laatste uitslag, de volgende keer en de geschiedenis. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-backuptests-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "tests.test", MAIL_FROM: "owner@tests.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js"), { testNodig, volgendeTest } = await import("../src/cluster/proefritme.js");
const DAG = 864e5, NU = Date.now();
const winkel = (name: string, region: string, country: string) => ({ name, type: "s3", purpose: "backup", region, country });
const svc: any = {
  db, self: { id: "n-1" }, stores: [], storeProgress: new Map(), nodes: () => [], policy: () => ({ drillEveryDays: 7 }), raft: { isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, getSetting: () => undefined,
  cfg: { dns: [], providers: {}, stores: [winkel("scaleway-nl-ams", "nl-ams", "NL"), winkel("scaleway-fr-par", "fr-par", "FR")] },
};
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "";
const haal = async (url = "/api/backuptests", token = owner) => { const r = await app.inject({ url, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const blobs = (o = {}) => ({ total: 120, checked: 120, bytes: 5e9, missing: 0, damaged: 0, archief: 0, failures: [], ...o });
const zet = (at: number, ok: boolean, data: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, 'drill', 'x', ?)").run(at, ok ? "info" : "error", data === null ? null : JSON.stringify(data));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await app.inject({ method: "POST", url: "/api/users", headers: { authorization: `Bearer ${owner}` }, payload: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
beforeEach(() => { db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs"); setClusterService(svc); });
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar, en een losse server heeft geen tests", async () => {
  assert.equal((await haal(undefined, sanne)).code, 403); assert.equal((await app.inject({ url: "/api/backuptests" })).statusCode, 401);
  setClusterService(null as never); assert.deepEqual((await haal()).json, { cluster: false, tests: [] });
});

test("de laatste test: per plek met een gewone naam, ook uit een uitslag van een oudere versie", async () => {
  zet(NU - 2 * DAG, true, [
    { store: "scaleway-nl-ams", ok: true, seq: 9, lastTs: NU - 2 * DAG - 5000, durationMs: 60_000, blobs: blobs(), detail: "seq 9, 76 mails, 5 afspraken, 40 foto's, 3 in Bestanden, 120/120 bestanden gecontroleerd; 0 ontbreken, 0 beschadigd" },
    { store: "weg-ermee", ok: true, seq: 9, lastTs: NU, durationMs: 1, blobs: blobs({ checked: 118, archief: 2 }), inhoud: { mails: 1, afspraken: 2, fotos: 3, bestanden: 4 }, detail: "" },
  ]);
  const { json } = await haal(), [a, b] = json.tests[0].plekken;
  assert.deepEqual([a.naam, a.land, a.ok, a.goed, a.totaal, a.duur, a.reden], ["Amsterdam · Scaleway", "NL", true, 120, 120, 60_000, null]);
  assert.deepEqual(a.inhoud, { mails: 76, afspraken: 5, fotos: 40, bestanden: 3 });
  assert.deepEqual([b.naam, b.land, b.archief, b.inhoud.bestanden], ["weg-ermee", null, 2, 4], "een opslag die er niet meer is houdt zijn oude naam");
  assert.deepEqual([json.elkeDagen, json.aantal, json.mislukt, json.bezig, json.volgende], [7, 1, 0, null, NU + 5 * DAG]);
});

test("mislukt: de reden in een vast woord, en na een uur opnieuw", async () => {
  zet(NU - 9 * DAG, true, null);
  zet(NU - DAG, false, [
    { store: "scaleway-nl-ams", ok: false, detail: "seq 9, …", durationMs: 5, blobs: blobs({ checked: 117, missing: 2, damaged: 1 }) },
    { store: "scaleway-fr-par", ok: false, detail: "hersteld tot seq 4, verwacht minstens 9", durationMs: 5 },
    { store: "c", ok: false, detail: "geen bruikbare snapshot", durationMs: 5 }, { store: "d", ok: false, detail: "socket hang up", durationMs: 5 },
  ]);
  const { json } = await haal(), t = json.tests[0];
  assert.deepEqual(t.plekken.map((p: any) => p.reden), ["bestanden", "achter", "leeg", "anders"]); assert.deepEqual([t.plekken[0].mist, t.plekken[0].stuk], [2, 1]);
  assert.deepEqual(t.plekken.map((p: any) => p.melding), [null, null, null, "socket hang up"]);
  assert.deepEqual([json.aantal, json.mislukt, json.volgende], [2, 1, NU - DAG + 3600e3]); assert.deepEqual(json.tests[1], { id: json.tests[1].id, at: NU - 9 * DAG, ok: true, plekken: [] });
});

test("nog nooit getest, en een test die nu loopt", async () => {
  assert.deepEqual((await haal()).json, { cluster: true, elkeDagen: 7, aantal: 0, mislukt: 0, gelukt: null, bezig: null, volgende: null, tests: [] });
  db.prepare("INSERT INTO cluster_jobs (id, type, status, created, updated) VALUES ('d', 'drill', 'pending', ?, ?)").run(NU, NU);
  assert.equal((await haal()).json.bezig, NU);
});

test("een lange geschiedenis komt in stukken, zonder gat of dubbele", async () => {
  for (let i = 45; i > 0; i--) zet(NU - i * DAG, i % 10 !== 0, null);
  const alle: number[] = []; let voor = "";
  for (let n = 0; n < 3; n++) { const { json } = await haal(`/api/backuptests${voor}`); assert.equal(json.aantal, 45); alle.push(...json.tests.map((t: any) => t.at)); voor = `?voor=${json.tests.at(-1).id}`; }
  assert.deepEqual(alle, Array.from({ length: 45 }, (_, i) => NU - (i + 1) * DAG)); assert.equal((await haal(voor.replace(/^/, "/api/backuptests"))).json.tests.length, 0);
});

test("na elke mislukte test op rij wacht je cloud langer, tot het gewone ritme", async () => {
  const UUR = 3600e3; let at = NU - 60 * DAG; zet(at, true, null); assert.equal(volgendeTest(db, 7), at + 7 * DAG);
  // Hij begint precies als hij aan de beurt is, en niet eerder; zo spelen we de vaste ronde na.
  const wacht = (dagen: number) => { const v = volgendeTest(db, dagen)!; assert.deepEqual([testNodig(db, dagen, v - 1), testNodig(db, dagen, v)], [false, true]); return (v - at) / UUR; };
  const rij: number[] = []; for (let i = 0; i < 6; i++) { at = volgendeTest(db, 7)!; zet(at, false, null); rij.push(wacht(7)); }
  assert.deepEqual(rij, [1, 6, 24, 72, 168, 168]);
  assert.equal(wacht(3), 72, "nooit langer dan tussen gewone tests"); assert.equal(wacht(14), 336); assert.equal((await haal()).json.volgende, at + 7 * DAG);
  // Lukt hij weer, dan begint het opnieuw.
  at += DAG; zet(at, true, null); assert.equal(wacht(7), 168); at += DAG; zet(at, false, null); assert.equal(wacht(7), 1); assert.equal(wacht(1), 1);
});

test("nog nooit getest: meteen, maar nooit twee tegelijk", () => {
  assert.equal(testNodig(db, 7), true); db.prepare("INSERT INTO cluster_jobs (id, type, status, created, updated) VALUES ('d', 'drill', 'running', ?, ?)").run(NU, NU); assert.equal(testNodig(db, 7), false);
  db.prepare("UPDATE cluster_jobs SET status = 'failed'").run(); zet(Date.now(), false, null); assert.equal(testNodig(db, 7), false, "net mislukt: eerst een uur wachten");
});
