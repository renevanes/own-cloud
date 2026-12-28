/** Wanneer je cloud zich bijwerkt: dagen en uren, eerst aankijken, pauze, een eigen moment, en haast bij een ernstige fout. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { LEEG, beurt, isDringend, onthoud, past, plan, rijp, wanneer, wijzig, type Gezien } from "../src/cluster/bijwerktijd.js";
import { maybeStartUpdate, updateSummary } from "../src/cluster/updates.js";
import type { ClusterService } from "../src/cluster/service.js";

const DAG = 864e5, UUR = 36e5;
const ma = Date.UTC(2026, 11, 28, 11), op = (t: number) => new Date(t).toISOString().slice(0, 16); // maandag 28 december 2026, 12:00 in Nederland

test("dagen en uren, ook over middernacht heen", () => {
  const p = { ...LEEG, dagen: [6] };
  assert.ok(past(LEEG, [0, 24], ma)); assert.ok(!past(LEEG, [3, 5], ma)); assert.ok(!past(p, [0, 24], ma));
  assert.equal(op(wanneer(LEEG, [3, 5], 0, false, ma)), "2026-12-29T02:00", "vannacht om drie uur");
  assert.equal(op(wanneer(p, [3, 5], 0, false, ma)), "2027-01-02T02:00", "zaterdag om drie uur");
  assert.ok(past(p, [22, 4], Date.UTC(2027, 0, 2, 22)), "zaterdag 23 uur"); assert.ok(past(p, [22, 4], Date.UTC(2027, 0, 3, 1)), "de nacht erna hoort bij zaterdag");
  assert.ok(!past(p, [22, 4], Date.UTC(2027, 0, 2, 1)), "de nacht ervoor niet");
  assert.equal(wanneer(LEEG, [0, 24], 0, false, ma), ma);
});

test("pauze, aankijken, een eigen moment en haast", () => {
  assert.equal(wanneer({ ...LEEG, pauze: ma + 7 * DAG }, [0, 24], 0, false, ma), ma + 7 * DAG);
  assert.equal(wanneer({ ...LEEG, wacht: 3 }, [0, 24], ma - DAG, false, ma), ma + 2 * DAG);
  assert.equal(wanneer({ ...LEEG, pauze: ma + 7 * DAG, dagen: [6], keer: ma + UUR }, [3, 5], 0, false, ma), ma + UUR, "een eigen moment gaat voor");
  assert.equal(wanneer({ ...LEEG, pauze: ma + 7 * DAG }, [3, 5], 0, true, ma), ma); assert.equal(wanneer({ ...LEEG, pauze: ma + 7 * DAG, dringend: false }, [0, 24], 0, true, ma), ma + 7 * DAG);
  assert.ok(isDringend({ dringend: "1.200" }, ["1.200"])); assert.ok(!isDringend({ dringend: "1.200" }, ["1.201"])); assert.ok(!isDringend({}, ["1.1"]));
  assert.ok(isDringend({ terug: "1.140 1.182-1.184" }, ["1.190", "1.183"])); assert.ok(!isDringend({ terug: "1.140 1.182-1.184" }, ["1.100"]), "alleen oud is geen haast");
});

test("clouds van klanten beginnen verspreid over een dag; wie zelf een tijd koos, houdt die", () => {
  const om = (i: number, v = "1.200") => beurt(LEEG, [0, 24], `cloud-${i}`, v, ma) - ma, uren = Array(24).fill(0);
  for (let i = 0; i < 500; i++) { assert.ok(om(i) >= 0 && om(i) < DAG); uren[Math.floor(om(i) / UUR)]++; }
  assert.ok(Math.max(...uren) < 45, `hooguit ${Math.max(...uren)} van de 500 in één uur`); assert.ok(Math.min(...uren) > 5);
  assert.equal(om(1), om(1), "elke keer hetzelfde moment"); assert.notEqual(om(1), om(1, "1.201"), "niet steeds dezelfde cloud voorop");
  assert.equal(beurt(LEEG, [3, 5], "c", "1.200", ma), 0); assert.equal(beurt({ ...LEEG, dagen: [6] }, [0, 24], "c", "1.200", ma), 0); assert.equal(beurt({ ...LEEG, wacht: 3 }, [0, 24], "c", "1.200", ma), 0);
});

test("aankijken komt ook aan de beurt als er elke dag een nieuwe versie is", () => {
  let l: Gezien[] = []; const rel = (v: string) => ({ version: v, image: `x@${v}` });
  for (let u = 0; u < 10 * 24; u += 4) l = onthoud(l, rel(`1.${u}`), ma + u * UUR) ?? l;
  assert.ok(l.length <= 20); const nu = ma + 239 * UUR, r = rijp(l, rel("1.236"), 3, nu)!;
  assert.ok(nu - l.find((g) => g.version === r.version)!.at >= 3 * DAG); assert.equal(r.version, "1.156");
  assert.equal(rijp(l, { ...rel("1.236"), terug: "1.150-1.160" }, 3, nu)!.version, "1.144", "een teruggetrokken versie niet"); assert.equal(rijp([], rel("1.9"), 1, nu), null);
});

test("wijzigen: alleen wat kan, en iets onleesbaars is de standaard", () => {
  assert.equal(wijzig(LEEG, { dagen: [] }), "Kies minstens één dag"); assert.match(wijzig(LEEG, { pauze: Date.now() + 60 * DAG }) as string, /vijf weken/);
  assert.match(wijzig(LEEG, { keer: Date.now() - 1 }) as string, /dertig dagen/); assert.match(wijzig(LEEG, { wacht: 2 }) as string, /wacht/);
  assert.deepEqual(wijzig(LEEG, { dagen: [7, 6], wacht: 7 }), { ...LEEG, dagen: [6, 7], wacht: 7 });
  assert.match(wijzig(LEEG, { extraElke: 1 }) as string, /extra server/); assert.match(wijzig(LEEG, { rust: 0 }) as string, /elke server/); assert.match(wijzig(LEEG, { alleen: 5 }) as string, /stille server/);
  assert.deepEqual(wijzig(LEEG, { extraElke: 30, rust: 5, alleen: 1440 }), { ...LEEG, extraElke: 30, rust: 5, alleen: 1440 });
  for (const s of [undefined, "{", "null", '{"dagen":[],"wacht":99,"pauze":"x"}']) assert.deepEqual(plan({ getSetting: () => s }), LEEG);
});

test("de leider houdt zich eraan, en een eigen moment geldt één keer", async () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT DEFAULT '{}', status TEXT DEFAULT 'pending', created INTEGER, updated INTEGER, error TEXT, after INTEGER)");
  const get = (k: string) => db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k) as string | undefined, zet = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(k, v);
  const node = { id: "ander", kind: "data", status: "ready", provider: "x", region: null };
  const svc = { cfg: { image: { ref: "ghcr.io/x/eigen-cloud:latest" } }, db, getSetting: get, setSettingRaw: zet, self: { id: "ik" }, nodes: () => [node], policy: () => ({ minDataNodes: 1 }), event: () => {}, raft: { isLeader: () => true, peers: { get: () => ({ lastContact: Date.now() }) } } } as unknown as ClusterService;
  zet("node_info", JSON.stringify({ ander: { version: "1.100", updater: true } })); zet("onderhoud", '{"stand":"regel"}');
  const nieuwste = { version: "1.103", image: "x@3" }, jobs = () => db.prepare("SELECT params FROM cluster_jobs").pluck().all().map((x) => JSON.parse(x as string).version), zetPlan = (p: object) => zet("update_plan", JSON.stringify({ ...LEEG, ...p }));
  zet("release_latest", JSON.stringify(nieuwste));
  zetPlan({ pauze: Date.now() + DAG }); await maybeStartUpdate(svc); assert.deepEqual(jobs(), []); assert.equal(updateSummary(svc).komt!.version, "1.103"); assert.ok(updateSummary(svc).komt!.om > Date.now() + DAG - UUR);
  zet("release_latest", JSON.stringify({ ...nieuwste, dringend: "1.100" })); await maybeStartUpdate(svc); assert.deepEqual(jobs(), ["1.103"], "een ernstige fout wacht niet op de pauze");
  db.exec("DELETE FROM cluster_jobs"); zet("release_latest", JSON.stringify(nieuwste));
  zet("releases_gezien", JSON.stringify([{ version: "1.101", image: "x@1", at: Date.now() - 4 * DAG }, { version: "1.102", image: "x@2", at: Date.now() - DAG }]));
  zetPlan({ wacht: 3 }); await maybeStartUpdate(svc); assert.deepEqual(jobs(), ["1.101"], "de nieuwste die drie dagen uit is");
  db.exec("DELETE FROM cluster_jobs"); zet("update_mode", "melden"); zetPlan({ keer: Date.now() + UUR }); await maybeStartUpdate(svc); assert.deepEqual(jobs(), []);
  zetPlan({ keer: Date.now() - 1, wacht: 7 }); await maybeStartUpdate(svc); assert.deepEqual(jobs(), ["1.103"], "zelf een moment kiezen is een ja"); assert.equal(plan(svc).keer, 0);
  db.close();
});

test("rustig.json zegt tot welke versie bijwerken haast heeft", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dringend-")), "r.json"), uit = (r: object) => { fs.writeFileSync(f, JSON.stringify(r)); const x = spawnSync("python3", ["-B", "scripts/terug.py", f, "dringend"], { encoding: "utf8" }); return x.status === 0 ? x.stdout.trim() : "fout"; };
  assert.equal(uit({ dringendTot: "1.200" }), "1.200"); assert.equal(uit({}), ""); assert.equal(uit({ dringendTot: "x" }), "fout");
});
