/** Terug naar een eerdere versie: welke versies mogen, en waarom een oudere versie met nieuwere gegevens overweg kan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { erbij, keuzes, magVersie, terugWacht, type Gedraaid } from "../src/cluster/vorige.js";
import { laadMigraties } from "../src/migrations.js";
import type { ClusterService } from "../src/cluster/service.js";

const UUR = 3600_000, DAG = 24 * UUR, NU = Date.UTC(2026, 11, 26, 11);
const g = (version: string, geleden: number): Gedraaid => ({ version, image: `x@${version}`, caddyImage: null, at: NU - geleden });
const kan = (lijst: Gedraaid[], nu: string, label = "") => keuzes(lijst, nu, label, NU).map((k) => k.version);

test("de laatste drie, en van de afgelopen week de laatste van elke dag", () => {
  const druk = [g("1.1", 9 * DAG), g("1.2", 8 * DAG), g("1.3", 3 * DAG), g("1.4", 3 * DAG - UUR), g("1.5", 2 * DAG), g("1.6", 5 * UUR), g("1.7", 4 * UUR), g("1.8", 3 * UUR), g("1.9", 2 * UUR), g("1.10", UUR)];
  // 1.6 tot en met 1.9 draaiden vandaag; 1.5 ook nog, tot vijf uur geleden. 1.4 was de laatste van 24 december, 1.3 van de 23e.
  assert.deepEqual(kan(druk, "1.10"), ["1.9", "1.8", "1.7", "1.4", "1.3"]);
  assert.deepEqual(kan([g("1.1", 60 * DAG), g("1.2", 29 * DAG), g("1.3", 20 * DAG)], "1.3"), ["1.2", "1.1"], "rustige cloud: de vorige blijft te kiezen");
  assert.deepEqual(kan([g("1.1", 60 * DAG), g("1.2", 40 * DAG), g("1.3", 20 * DAG)], "1.3"), ["1.2"], "langer dan 30 dagen niet gedraaid valt af");
  assert.deepEqual(kan([g("1.1", 3 * UUR), g("1.3", 2 * UUR), g("1.2", UUR)], "1.2"), ["1.1"], "na teruggaan alleen nog ouder, nooit nieuwer");
});

test("versies met een lek of fout vallen af", () => {
  assert.ok(magVersie("", "1.1") && magVersie(null, "1.1"));
  assert.ok(!magVersie("1.99", "1.98") && magVersie("1.99", "1.99") && magVersie("1.99", "1.100"));
  assert.ok(!magVersie("1.99 1.102-1.104", "1.103") && !magVersie("1.99 1.102-1.104", "1.104") && magVersie("1.99 1.102-1.104", "1.105"));
  assert.deepEqual(kan([g("1.1", 4 * UUR), g("1.2", 3 * UUR), g("1.3", 2 * UUR), g("1.4", UUR)], "1.4", "1.2 1.3-1.3"), ["1.2"]);
});

test("het label komt uit rustig.json", (t) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "terug-")), "r.json");
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true }));
  const label = (regels: object) => { fs.writeFileSync(f, JSON.stringify(regels)); const r = spawnSync("python3", ["-B", "scripts/terug.py", f], { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : "fout"; };
  assert.equal(label({}), "");
  assert.equal(label({ terugTot: "1.99", meteen: "1.140", tegenhouden: [{ van: "1.150", tot: "1.152" }] }), "1.140 1.150-1.152");
  assert.equal(label({ terugTot: "1.180", meteen: "1.99" }), "1.180");
  assert.equal(label({ terugTot: "x" }), "fout");
  assert.notEqual(label(JSON.parse(fs.readFileSync("rustig.json", "utf8"))), "fout");
});

test("bijhouden wat hier draaide", () => {
  const img = { image: "a", caddyImage: "b" };
  const een = erbij([], { version: "1.1", image: null, caddyImage: null }, 1)!;
  assert.equal(erbij(een, { version: "1.1", image: null, caddyImage: null }, 2), null, "niets nieuws, niets te schrijven");
  const met = erbij(een, { version: "1.1", ...img }, 2)!;
  assert.deepEqual(met, [{ version: "1.1", ...img, at: 1, slot: true, arm: true, getuige: true }]);
  const terug = erbij(erbij(met, { version: "1.2", ...img }, 3)!, { version: "1.1", image: null, caddyImage: null }, 4)!;
  assert.deepEqual(terug.map((x) => [x.version, x.image, x.at]), [["1.2", "a", 3], ["1.1", "a", 4]]);
  assert.equal(erbij([], { version: "1.1-dev", ...img }), null);
});

test("wachten duurt een week en vervalt als het teruggaan mislukte", () => {
  const db = new Database(":memory:"); db.exec("CREATE TABLE cluster_jobs (id TEXT, status TEXT); INSERT INTO cluster_jobs VALUES ('j', 'done')");
  const svc = { db, getSetting: () => JSON.stringify({ van: "1.2", naar: "1.1", job: "j", tot: NU }) } as unknown as ClusterService;
  assert.equal(terugWacht(svc, NU - 1)?.van, "1.2");
  assert.equal(terugWacht(svc, NU), null);
  db.exec("UPDATE cluster_jobs SET status = 'failed'");
  assert.equal(terugWacht(svc, NU - 1), null);
});

test("migraties voegen alleen iets toe, anders kan een cloud niet terug", async () => {
  for (const m of await laadMigraties(path.resolve("src/migraties"))) {
    const sql = m.sql.replace(/--.*$/gm, "");
    assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|VIEW)\b|\bRENAME\b/i, `${m.name}: haalt iets weg of hernoemt iets`);
    for (const a of sql.match(/ALTER\s+TABLE[^;]*/gi) ?? []) assert.ok(/ADD\s+COLUMN/i.test(a) && (!/NOT\s+NULL/i.test(a) || /DEFAULT/i.test(a)), `${m.name}: ${a}`);
  }
});

test("lukt de back-up vooraf niet, dan stopt het teruggaan en blijft er een uitweg", async () => {
  const { updateStep } = await import("../src/cluster/updates.js");
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cluster_events (kind TEXT, level TEXT, ts INTEGER);
    CREATE TABLE cluster_jobs (id TEXT, status TEXT, created INTEGER, attempts INTEGER); INSERT INTO cluster_jobs VALUES ('bezig', 'running', 5, 1), ('vast', 'running', 5, 3), ('leeg', 'done', 5, 0)`);
  const getSetting = (k: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(k) as { value: string } | undefined)?.value;
  const svc = { db, getSetting, stores: [{}], event: () => {} } as unknown as ClusterService;
  const stap = (backup: string) => updateStep(svc, { version: "1.1", terug: true }, { step: "backup", backup });
  assert.equal(await stap("bezig"), undefined, "nog even wachten");
  assert.match((await stap("vast"))!.fail!, /back-up vooraf lukte niet/);
  assert.equal(db.prepare("SELECT status FROM cluster_jobs WHERE id = 'vast'").pluck().get(), "failed", "blijft niet proberen");
  assert.ok((await stap("leeg"))!.fail, "klaar, maar geen opslagplaats nam hem aan");
  assert.equal(JSON.parse(getSetting("update_failed")!).backup, true, "het scherm biedt nu doorgaan zonder back-up");
  db.exec("INSERT INTO cluster_events VALUES ('snapshot', 'info', 6)");
  assert.deepEqual(await stap("leeg"), { state: { backup: "leeg" } });
});
