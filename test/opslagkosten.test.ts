/** Opslag en kosten: het profiel voor je opslag, het archief als eigen keuze, wat elk profiel scheelt, en wat je cloud over een half jaar kost. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opslagkosten-")); process.env.DATA_DIR = tmp;
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const k = await import("../src/kosten.js");
const { groeiKost } = await import("../src/cluster/opslagkosten.js");
const { ARCHIEF, archiefBijKeuze, metArchief, opslagTrede, tempoVanTrede } = await import("../src/cluster/opslagprofiel.js");
const { scheeltPerProfiel } = await import("../src/cluster/opslagprofielkosten.js");
const { profielTempo, tempo } = await import("../src/cluster/verdelen.js");
const { PROFIELEN } = await import("../src/cluster/afweging.js");

const DAG = 864e5, GB = 1e9, nu = Date.now(), pad = "/api/cluster/opslagkosten";
const ams = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" }, par = { name: "scaleway-fr-par", type: "s3", purpose: "backup", region: "fr-par" }, upc = { name: "upcloud-kopie", type: "s3", purpose: "backup" };
let app: any, token: string, prijs: number | null = 0.01606;
const maat = (name: string, bytes: number | null, p: number | null, step: { gb: number; price: number } | null = null) => ({ name, provider: name.split("-")[0], bytes, pricePerGbMonth: p, step, archief: false });
const svc: any = { db, self: { id: "n1" }, dataDir: tmp, cfg: { providers: {}, stores: [ams, par, upc] }, stores: [ams, par, upc].map((c) => ({ name: c.name, config: c })), nodes: () => [], raft: { isLeader: () => true }, elders: { lijst: [] }, policy: () => ({ drillEveryDays: 7 }),
  getSetting, setSettingRaw: setSetting, gewonePrijs: () => prijs, verdeelNu() {}, opslagMaten: [maat(ams.name, 100 * GB, 0.016), maat(par.name, 100 * GB, 0.016), maat(upc.name, 100 * GB, null, { gb: 250, price: 5 })] };
const lees = (s: Record<string, string>) => ({ getSetting: (key: string) => s[key] }), voorkeur = (opslag: number) => JSON.stringify({ profiel: "gewoon", opslag, kopie: 2, max: 60, zelf: false });
const call = (method: string, payload?: unknown) => app.inject({ method, url: pad, headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json" } : {}) }, ...(payload ? { payload } : {}) });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); setClusterService(svc); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM settings WHERE key IN ('plaats_voorkeur', 'opslag_profiel', 'opslag_profiel_archief', 'opslag_vanzelf', 'opslag_soorten', 'opslag_log', 'cost_budget', 'cost_grens')"); prijs = 0.01606; svc.verdeling = null;
  k.kostenBron.stand = async () => ({ providers: [{ id: "scaleway", name: "Scaleway", servers: 30, storage: 8, verkeer: 0, bytes: 3e11, total: 38, source: "geschat", spent: null, balance: null }], total: 38, complete: true, sleeping: false, at: nu }) as never;
});

test("wie Na een maand al had houdt het archief; wie er nu voor kiest krijgt het niet ongevraagd", () => {
  const had = lees({ plaats_voorkeur: voorkeur(3) }); assert.equal(metArchief(had), true); assert.equal(profielTempo(had)!.backup, "archief"); assert.equal(archiefBijKeuze(had, 3), null, "opnieuw opslaan verandert niets");
  assert.equal(archiefBijKeuze(lees({ plaats_voorkeur: voorkeur(2) }), 3), "0"); assert.equal(archiefBijKeuze(lees({}), 3), "0"); assert.equal(archiefBijKeuze(lees({ [ARCHIEF]: "1" }), 3), null, "wat hij zelf koos blijft staan");
  assert.equal(profielTempo(lees({ plaats_voorkeur: voorkeur(3), [ARCHIEF]: "0" }))!.backup, "zuinig"); assert.equal(profielTempo(lees({ plaats_voorkeur: voorkeur(2), [ARCHIEF]: "1" }))!.backup, "zuinig", "alleen bij Na een maand");
  assert.equal(tempoVanTrede(3, false)!.dagen, 30); assert.equal(PROFIELEN.find((p) => p.id === "zuinig")!.v.opslag, 3);
});

test("een profiel voor de opslag kan ook zonder profiel voor je servers", () => {
  assert.equal(opslagTrede(lees({})), undefined); assert.equal(profielTempo(lees({})), undefined, "dan geldt de standaard");
  assert.equal(profielTempo(lees({ opslag_profiel: "0" })), null); assert.equal(profielTempo(lees({ opslag_profiel: "3" }))!.backup, "zuinig"); assert.equal(opslagTrede(lees({ opslag_profiel: "9" })), undefined);
  assert.equal(opslagTrede(lees({ opslag_profiel: "3", plaats_voorkeur: voorkeur(2) })), 2, "het gekozen profiel gaat voor");
});

test("over een half jaar: elke opslag groeit mee, ook die per blok rekent, en zonder prijs geen bedrag", () => {
  assert.equal(groeiKost(svc.opslagMaten, 0), 0);
  assert.equal(groeiKost(svc.opslagMaten, GB, 100), 3.2, "twee keer 100 GB, en het blok van 250 GB is nog niet vol"); assert.equal(groeiKost(svc.opslagMaten, GB, 200), 11.4, "nu wel");
  assert.equal(groeiKost([maat("aws-x", 10 * GB, null)], GB), null); assert.equal(groeiKost([maat("scaleway-x", null, 0.016)], GB), null);
});

test("wat elk profiel scheelt met de bestanden die er staan; eigen keuzes tellen niet mee, en een back-up blijft zoals hij is", async () => {
  const rij = (i: number, dagen: number, klasse?: string) => { const rel = `files/aa/${String(i).padStart(64, "0")}`; return [rel, { key: rel, size: 100 * GB / 25, at: nu - dagen * DAG, klasse }] as const; };
  const alles = [...Array.from({ length: 25 }, (_, i) => rij(i, 10)), ...Array.from({ length: 25 }, (_, i) => rij(100 + i, 40)), ...Array.from({ length: 25 }, (_, i) => rij(200 + i, 400))];
  const l = new Map(svc.stores.map((s: any) => [s.name, new Map(alles)])) as any, doe = async (gebruik = new Map()) => scheeltPerProfiel(svc, l, (p) => tempo(svc, new Map(), { alsof: true, profiel: p }), gebruik, nu);
  const p = await doe(); assert.equal(p[0], 0); assert.ok(p[2]! < 0 && p[3]! < p[2]! * 1.8, JSON.stringify(p));
  l.set(ams.name, new Map([...alles.slice(0, 50), ...alles.slice(50).map(([r, o]) => [r, { ...o, klasse: "ONEZONE_IA" }] as const)]));
  const q = await doe(); assert.deepEqual([Math.round(q[0]! * 100), q[2]], [Math.round(-p[2]! * 100), 0], "terug naar alles bij de hand kost weer meer"); assert.ok(q[3]! < 0);
  setSetting("opslag_soorten", JSON.stringify({ bestanden: { wijze: "snel", dagen: 90 } })); assert.deepEqual(Object.values(await doe()).map((x) => x === q[0]), [true, true, true, true], "wie zelf altijd snel koos, krijgt van elke keuze hetzelfde");
  setSetting("opslag_soorten", ""); prijs = null; assert.equal((await doe())[0], null, "zonder prijs geen bedrag");
});

test("het scherm: wat het kost, je grens en de keuze; kiezen verandert alleen de opslag", async () => {
  let x = ok(await call("GET")); assert.deepEqual([x.bedrag, x.grens.bedrag, x.trede, x.plekken, x.straks, x.meet, x.gerekend], [38, null, null, 3, null, true, false]); assert.deepEqual(x.profielen.map((p: any) => [p.trede, p.verschil]), [[0, null], [1, null], [2, null], [3, null]]);
  svc.verdeling = { at: nu, server: { bytes: 0, aantal: 0 }, opslag: [{ naam: ams.name, doel: "replica", bytes: { gewoon: 1, zuinig: 5 * GB, archief: 0 }, kosten: 1, zonder: 1.5 }], profielen: { 0: 0.5, 1: -0.4, 2: 0, 3: -1.25 } };
  x = ok(await call("GET")); assert.deepEqual([x.goedkoper, x.profielen.find((p: any) => p.trede === 3).verschil], [{ bytes: 5 * GB, scheelt: 0.5 }, -1.25]); assert.ok(x.archief.kan && x.archief.scheelt > 0 && !x.archief.aan);
  ok(await call("PUT", { trede: 3 })); assert.deepEqual([getSetting("opslag_profiel"), getSetting(ARCHIEF), getSetting("plaats_voorkeur")], ["3", "0", undefined]);
  ok(await call("PUT", { trede: 3, archief: true })); x = ok(await call("GET")); assert.deepEqual([x.trede, x.archief.aan], [3, true]);
});

test("met een profiel verandert alleen de trede voor oude bestanden", async () => {
  setSetting("plaats_voorkeur", voorkeur(3)); assert.equal(ok(await call("GET")).archief.aan, true, "had hij al");
  ok(await call("PUT", { trede: 2 })); assert.deepEqual(JSON.parse(getSetting("plaats_voorkeur")!), { ...JSON.parse(voorkeur(2)) }); assert.equal(getSetting("opslag_profiel"), undefined);
  ok(await call("PUT", { trede: 3 })); assert.equal(ok(await call("GET")).archief.aan, false, "wie eraf ging en terugkomt, kiest het archief zelf");
  assert.deepEqual(JSON.parse(getSetting("opslag_log")!).map((r: any) => `${r.wat}:${r.naar}`), ["opslagprofiel:3", "opslagprofiel:2"]);
  ok(await call("PUT", { trede: 1 })); assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).opslag, 1);
  const { runtime } = await import("../src/cluster/runtime.js"), mist = runtime.featureMissing;
  try { (runtime as { featureMissing: (n: string) => boolean }).featureMissing = (n) => n === "opslagprofiel-jaar-v1"; assert.deepEqual(ok(await call("GET")).profielen.map((p: { trede: number }) => p.trede), [0, 2, 3]); ok(await call("PUT", { trede: 1 }), 409); }
  finally { runtime.featureMissing = mist; }
  svc.cfg.stores = [ams, upc]; ok(await call("PUT", { trede: 3, archief: true }), 409); svc.cfg.stores = [ams, par, upc];
});

test("mist er een prijs, dan komt er geen voorspelling", async () => {
  k.kostenBron.stand = async () => ({ providers: [{ id: "aws", name: "AWS", servers: 0, storage: null, verkeer: 0, bytes: 1, total: 0, source: "geschat", spent: null, balance: null }], total: 0, complete: false, sleeping: false, at: nu }) as never;
  const x = ok(await call("GET")); assert.deepEqual([x.bekend, x.straks], [false, null]);
});
