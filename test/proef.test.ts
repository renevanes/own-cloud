/** Proefdraaien bij een update (src/cluster/proef.ts): wanneer het wachten stopt, en wat de oude hoofdserver doet als hij de leiding terugkrijgt. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-proefstap-"));
process.env.DATA_DIR = tmp; process.env.CLUSTER_FAST = "1"; process.env.EIGEN_VERSION = "1.300";
const { db } = await import("../src/db.js");
const { besluit, loopt, proefDuur } = await import("../src/cluster/proef.js");
const { kiesProef, updateStep, updateSummary } = await import("../src/cluster/updates.js");
const { bijwerkStand } = await import("../src/cluster/bijwerkstand.js");
const { LEEG, plan, wijzig } = await import("../src/cluster/bijwerktijd.js");
const { VERSION } = await import("../src/version.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const MIN = 60_000;

test("wanneer het wachten stopt", () => {
  const p = { van: "ams", naar: "fra", minuten: 10, keer: 0, sinds: 0, tot: 10 * MIN }, goed = { bij: true, haast: false, keuze: null };
  assert.equal(besluit(p, goed, 9 * MIN), "wacht"); assert.deepEqual(besluit(p, goed, 10 * MIN), { door: "tijd" });
  assert.deepEqual(besluit(p, { ...goed, haast: true }, MIN), { door: "haast" }); assert.deepEqual(besluit(p, { ...goed, keuze: "door" }, MIN), { door: "knop" });
  assert.equal(besluit(p, { ...goed, haast: true, keuze: "terug" }, 11 * MIN), "terug", "de eigenaar gaat voor");
  assert.equal(besluit({ ...p, achter: MIN }, { ...goed, bij: false }, 1.5 * MIN), "wacht"); assert.deepEqual(besluit({ ...p, achter: MIN }, { ...goed, bij: false }, 2 * MIN), { door: "achter" });
  assert.ok(loopt(p)); assert.ok(!loopt({ ...p, klaar: 5 })); assert.ok(!loopt({ van: "a", naar: "b", minuten: 1, keer: 1 })); assert.equal(proefDuur({ ...p, sinds: 1, klaar: 6 }), 5);
  assert.equal(plan({ getSetting: () => '{"proef":60}' }).proef, 60); assert.equal(plan({ getSetting: () => '{"proef":7}' }).proef, 0); assert.match(wijzig(LEEG, { proef: 7 }) as string, /proefdraait/);
});

function nep(zelf: string) {
  const naar: string[] = [], gebeurd: string[] = [];
  const zet = (k: string, v: unknown) => db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(k, typeof v === "string" ? v : JSON.stringify(v));
  db.exec("DELETE FROM cluster_jobs; DELETE FROM nodes; DELETE FROM settings WHERE key IN ('update_plan','update_failed','update_proef','node_info','versies_gedraaid','release_latest')");
  for (const [id, provider] of [["ams", "scaleway"], ["fra", "upcloud"]]) db.prepare("INSERT INTO nodes (id, kind, provider, status, cluster_url, created, updated) VALUES (?, 'data', ?, 'ready', 'http://127.0.0.1:1', 1, 1)").run(id, provider);
  const svc: any = { db, cfg: { providers: {} }, stores: [], keys: {}, self: { id: zelf }, getSetting: (k: string) => db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(k), setSettingRaw: zet, policy: () => ({ minDataNodes: 2, placement: [] }),
    nodes: (w = "1") => db.prepare(`SELECT * FROM nodes WHERE ${w}`).all(), event: (_: string, m: string) => { gebeurd.push(m); },
    raft: { isLeader: () => true, peers: new Map(["ams", "fra"].map((id) => [id, { get lastContact() { return Date.now(); }, ackSeq: 1e9 }])), transferTo: async (id: string) => { naar.push(id); return true; } } };
  const taak = (state: object, params: object) => db.prepare("INSERT OR REPLACE INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES ('u1', 'update', ?, ?, 'running', ?, 1)").run(JSON.stringify(params), JSON.stringify(state), Date.now() - 30 * MIN);
  const staat = () => JSON.parse(db.prepare("SELECT state FROM cluster_jobs WHERE id = 'u1'").pluck().get() as string);
  return { svc, naar, gebeurd, zet, taak, staat };
}

test("de oude hoofdserver draagt over, en stopt de update als hij de leiding terugkrijgt", async () => {
  const { svc, naar, zet, taak, staat } = nep("ams"), p = { version: "99.1", image: "x@99" }, s = { step: "next", queue: ["ams"], stil: [] };
  zet("node_info", { fra: { version: "99.1", updater: true } });
  taak(s, p); await updateStep(svc, p, s, { id: "u1" }); assert.deepEqual(naar, ["fra"]); assert.equal(staat().proef, undefined, "zonder keuze gaat het zoals altijd");
  zet("update_plan", { proef: 60 }); zet("release_latest", { version: "99.1", image: "x@99", dringend: "1.300" });
  taak(s, p); await updateStep(svc, p, s, { id: "u1" }); assert.equal(staat().proef, undefined, "bij een ernstige fout wachten we niet");
  zet("release_latest", { version: "99.1", image: "x@99" });
  await updateStep(svc, p, s, { id: "u1" }); assert.deepEqual(staat().proef, { van: "ams", naar: "fra", minuten: 60, keer: 1 });
  await updateStep(svc, p, staat(), { id: "u1" }); assert.equal(staat().proef.keer, 2, "de reserve begon nog niet: nog eens");

  zet("versies_gedraaid", [{ version: VERSION(), image: "x@oud", caddyImage: null, sinds: 1, laatst: Date.now() }]);
  const loop = { ...s, proef: { van: "ams", naar: "fra", minuten: 60, keer: 0, sinds: Date.now() - MIN, tot: Date.now() + 59 * MIN } };
  const r = await updateStep(svc, p, loop, { id: "u1" }) as { fail: string }; assert.match(r.fail, /hield het als hoofdserver niet vol/);
  db.prepare("UPDATE cluster_jobs SET status = 'failed' WHERE id = 'u1'").run();
  const terug = db.prepare("SELECT id, params FROM cluster_jobs WHERE status = 'pending'").get() as { id: string; params: string }, tp = JSON.parse(terug.params);
  assert.deepEqual([tp.version, tp.image, tp.terug, tp.naProef], [VERSION(), "x@oud", true, true]); assert.equal(updateSummary(svc).failed!.version, "99.1");
  await updateStep(svc, tp, {}, { id: terug.id }); assert.equal(updateSummary(svc).failed!.version, "99.1", "blijft staan, anders begint de update vanzelf opnieuw");
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE titel LIKE '%99.1%'").pluck().get(), 1);
});

test("de reserve begint, wacht, en gaat door of geeft de leiding terug", async () => {
  const { svc, naar, gebeurd, taak, zet } = nep("fra"), p = { version: VERSION(), image: "x@99" }, s: any = { step: "next", queue: ["ams"], stil: [], proef: { van: "ams", naar: "fra", minuten: 60, keer: 1 } };
  zet("node_info", { ams: { version: "0.1", updater: true } });
  const begin = await updateStep(svc, p, s, { id: "u1" }) as { state: any }; assert.equal(begin.state.proef.tot - begin.state.proef.sinds, 60 * MIN);
  taak(begin.state, p); assert.deepEqual(await updateStep(svc, p, begin.state, { id: "u1" }), {}, "wachten schrijft niets");
  assert.equal(bijwerkStand(true), null, "de strook onderin blijft weg"); assert.deepEqual(updateSummary(svc).running!.proef, { tot: begin.state.proef.tot, op: "UpCloud", van: "Scaleway" });
  kiesProef(svc, "terug"); await updateStep(svc, p, begin.state, { id: "u1" }); assert.deepEqual(naar, ["ams"]);
  zet("update_proef", { job: "een-andere", keuze: "terug" }); assert.deepEqual(await updateStep(svc, p, begin.state, { id: "u1" }), {}, "een oude keuze telt niet");
  const klaar = await updateStep(svc, p, { ...begin.state, proef: { ...begin.state.proef, sinds: Date.now() - 20 * MIN, tot: Date.now() - 1 } }, { id: "u1" }) as { state: any };
  assert.ok(klaar.state.proef.klaar); assert.ok(gebeurd.some((m) => /ging goed/.test(m)));
  taak(klaar.state, p); const b = bijwerkStand(true)!; assert.ok(b.bezig < 11 * MIN, "de proef telt niet als bijwerken"); assert.throws(() => kiesProef(svc, "door"));
});
