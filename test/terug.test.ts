/**
 * Na een hapering terug naar de gekozen hoofdcloud: met echte processen (de hoofdserver staat even stil en krijgt daarna de leiding
 * terug, behalve als dat uit staat), en de rem met een nagebootste klok.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { api, killAll, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";
import { oorzaak, terugRonde, wachttijd } from "../src/cluster/terug.js";
import { VERSION } from "../src/version.js";

const MIN = 60_000, UUR = 60 * MIN;

test("de reden: opnieuw opgestart, stilgestaan of niet bereikbaar", () => {
  assert.match(oorzaak("A", 5 * MIN, { draaitMs: 4 * MIN, haperingen: [] })!, /^A is opnieuw opgestart/);
  assert.match(oorzaak("A", 5 * MIN, { draaitMs: 9 * UUR, haperingen: [{ geleden: 5 * MIN, ms: 12_000 }] })!, /^A stond 12 seconden stil/);
  assert.match(oorzaak("A", 10 * MIN, { draaitMs: 9 * UUR, haperingen: [{ geleden: 5 * MIN, ms: 5 * MIN }] })!, /^A stond 300 seconden stil/, "lang stil: het overnemen valt middenin");
  assert.match(oorzaak("A", 5 * MIN, { draaitMs: 9 * UUR, haperingen: [{ geleden: 3 * UUR, ms: 12_000 }] })!, /niet te bereiken/);
  assert.equal(oorzaak("A", 5 * MIN, { draaitMs: undefined, haperingen: undefined }), null, "oudere versie zegt niets");
});

test("de rem: steeds langer wachten, na drie keer stoppen, en na een etmaal weer gewoon", async () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE nodes (id TEXT, kind TEXT, provider TEXT, region TEXT, status TEXT, cluster_url TEXT);
    CREATE TABLE cluster_jobs (id TEXT, type TEXT, status TEXT); CREATE TABLE changelog (seq INTEGER PRIMARY KEY AUTOINCREMENT, term INTEGER);
    CREATE TABLE cluster_events (ts INTEGER, level TEXT, kind TEXT, message TEXT);
    INSERT INTO nodes VALUES ('ams','data','scaleway','nl-ams-1','ready','x'), ('fra','data','upcloud','de-fra1','ready','x')`);
  let nu = Date.UTC(2026, 0, 1), beurten = 0, contact = true;
  const inst: Record<string, string> = { cluster_hoofd: "ams", node_info: JSON.stringify({ ams: { version: VERSION() } }) }, beleid: { terugNaarHoofd?: boolean } = {};
  const svc: any = {
    db, self: { id: "fra" }, policy: () => beleid, getSetting: (k: string) => inst[k], setSettingRaw: (k: string, v: string) => { inst[k] = v; },
    nodes: (w: string) => db.prepare(`SELECT * FROM nodes WHERE ${w}`).all(),
    event: (kind: string, m: string, level = "info") => db.prepare("INSERT INTO cluster_events VALUES (?,?,?,?)").run(nu, level, kind, m),
    raft: { term: 1, overgenomen: null, isLeader: () => true, peers: new Map([["ams", { get lastContact() { return contact ? nu : 0; }, ackSeq: 1e9 }]]), transferTo: async () => { beurten++; return true; } },
  };
  const loop = async (ms: number) => { for (const tot = nu + ms; nu < tot; nu += 5000) await terugRonde(svc, nu); };
  const opnieuw = () => { svc.raft.term++; }; // de reserve nam het weer over

  await loop(9 * MIN); assert.equal(beurten, 0, "eerst tien minuten stabiel");
  contact = false; await loop(MIN); contact = true;
  await loop(9 * MIN); assert.equal(beurten, 0, "een hapering ertussen begint opnieuw");
  beleid.terugNaarHoofd = false; await loop(UUR); assert.equal(beurten, 0, "uitgezet"); delete beleid.terugNaarHoofd;
  db.exec("INSERT INTO cluster_jobs VALUES ('u','update','running')"); await loop(20 * MIN); assert.equal(beurten, 0, "niet tijdens een update"); db.exec("DELETE FROM cluster_jobs");
  db.exec("INSERT INTO cluster_jobs VALUES ('d','drill','running')"); await loop(MIN); assert.equal(beurten, 1, "wel tijdens een back-uptest"); db.exec("DELETE FROM cluster_jobs");
  opnieuw(); await loop(55 * MIN); assert.equal(beurten, 1); await loop(10 * MIN); assert.equal(beurten, 2, "tweede keer na een uur");
  opnieuw(); await loop(5.5 * UUR); assert.equal(beurten, 2); await loop(UUR); assert.equal(beurten, 3, "derde keer na zes uur");
  opnieuw(); await loop(12 * UUR); assert.equal(beurten, 3, "daarna niet meer vanzelf");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM cluster_events WHERE level='warn'").get() as any).n, 1, "en dat één keer melden");
  await loop(12 * UUR); assert.ok(beurten > 3, "na een etmaal weer");
  assert.equal(wachttijd(3), null);

  // Vervangen door een nieuwe server op dezelfde plek: die wordt de hoofdcloud.
  db.exec("UPDATE nodes SET status='removed' WHERE id='ams'; INSERT INTO nodes VALUES ('ams2','data','scaleway','nl-ams-1','ready','x')");
  await terugRonde(svc, nu); assert.equal(inst.cluster_hoofd, "ams2");
});

test("de hoofdserver staat even stil: hij krijgt de leiding vanzelf terug, tenzij dat uit staat", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  process.env.EIGEN_TERUG_FACTOR = "0.01"; // tien minuten wordt zes seconden
  const h = await startFirstNode(fs.mkdtempSync(path.join(os.tmpdir(), "terug-")), { autoReplaceAfterMin: 10 });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`, PW = "slakkenhuis-geheim";
  await waitFor("3 servers klaar", () => (readDb(path.join(h.first.dir, "data"), (db) => db.prepare("SELECT COUNT(*) AS n FROM nodes WHERE status = 'ready'").get() as { n: number })?.n ?? 0) === 3, 120_000, 500);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const stand = async () => (await api(url, "/api/cluster/status", { token })).json;
  const zeg = (s: any, re: RegExp) => s.events.some((e: any) => re.test(e.message));
  // Op een drukke machine kan de leiding al gewisseld zijn: kies dan de eerste server en wacht tot hij leidt.
  await waitFor("eerste server is hoofdcloud", async () => { if ((await stand()).leader === "n-first") return (await api(url, "/api/cluster/hoofd", { method: "POST", token, body: { nodeId: "n-first" } })).status === 200; await api(url, "/api/cluster/hoofd", { method: "POST", token, body: { nodeId: "n-first" } }); return false; }, 60_000, 3000);
  // Tot de reserve echt leidt, hoe druk de machine ook is.
  const stil = async () => {
    process.kill(-pidOf(h, "n-first")!, "SIGSTOP");
    try { await new Promise((r) => setTimeout(r, 9000)); } finally { process.kill(-pidOf(h, "n-first")!, "SIGCONT"); }
  };

  await stil();
  const s = await waitFor("terug bij de eerste server", async () => { const x = await stand(); return x.leader === "n-first" && zeg(x, /neemt de leiding terug/) && x; }, 90_000, 500);
  assert.ok(zeg(s, /gaf \d+ seconden geen antwoord/), "de reden: geen antwoord");
  assert.ok(zeg(s, /stond \d+ seconden stil|is opnieuw opgestart/), "en wat er met de server was");

  // Vlak na de wissel kan het vastleggen nog even niet (503) of de leiding nog eens wisselen: opnieuw sturen tot het lukt.
  const uit = await waitFor("uitzetten", async () => { if ((await stand()).leader !== "n-first") return false; const r = await api(url, "/api/cluster/policy", { method: "PUT", token, body: { terugNaarHoofd: false } }); return r.status === 200 && r; }, 60_000, 1000);
  assert.equal(uit.json.policy.terugNaarHoofd, false);
  const eerder = (await stand()).events.filter((e: any) => /neemt de leiding terug/.test(e.message)).length;
  await stil();
  await waitFor("de reserve leidt", async () => (await stand()).leader !== "n-first", 30_000, 500);
  await new Promise((r) => setTimeout(r, 15_000));
  const na = await stand();
  assert.notEqual(na.leader, "n-first", "uitgezet: de reserve blijft het doen");
  assert.equal(na.events.filter((e: any) => /neemt de leiding terug/.test(e.message)).length, eerder);
});
