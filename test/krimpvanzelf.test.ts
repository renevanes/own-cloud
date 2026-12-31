/** Kleiner worden: eerst vragen blijft de standaard, en vanzelf pas na twee maanden ruimte. Met een nagebootste aanbieder. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-krimp-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { krimpRonde } = await import("../src/cluster/krimpvoorstel.js");
const { leesGroei, leesKrimp } = await import("../src/cluster/groeikeuze.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5, GB = 1e9;
const maat = (size: string, monthly: number, cpus: number, ramGb: number) => ({ size, label: size, cpus, ramGb, monthly });
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, prijsGb: 0.1 },
  create: () => ({ name: "Proef", country: () => "NL" }) as never,
  fetchSizes: async () => [maat("klein", 6, 2, 4), maat("groot", 10, 2, 4)], fetchBij: async () => 0,
} });
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "a", size: "groot", server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 10, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>();
const svc = {
  db, self: { id: "self" }, opslagMaten: [], stores: [] as unknown[], opslagStil: new Map(), leider: true, due: (k: string) => !klok.has(k) && !!klok.add(k),
  raft: { isLeader: () => true, status: () => ({ leaderId: "self" }), peers: new Map() }, verdeelNu() {}, referencedBlobs: () => [],
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }),
  kostenStand: async () => ({ providers: [{ id: "proef", storage: 0, verkeer: 0 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: "t" } }, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [], image: { ref: "proef@sha256:1" } },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const voorstel = async () => (await vraag("GET", "/api/cluster/krimpen")).json.voorstel;
const taken = () => db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").all();
const ronde = (nu = Date.now()) => { klok.clear(); return krimpRonde(svc, nu); };
/** n2 heeft een schijf van 200 GB en maar 40 GB in gebruik: minder dan de helft. */
const meet = () => setSetting("node_info", JSON.stringify({ n1: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 40 } }, n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 190 } } }));

const echteSchijf = fs.statfsSync, echt = runtime.ruimtes;
before(async () => {
  fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 190_000, bavail: 190_000 })) as never;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [
    { id: "n1", naam: "Een", hier: false, ruimte: { totaal: 40 * GB, vrij: 30 * GB } },
    { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 200 * GB, vrij: 160 * GB } },
  ];
});
after(async () => { fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM prijslijsten; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key LIKE 'groei_%' OR key LIKE 'krimpen_%' OR key IN ('node_info')");
  nodes = [rij("n1"), rij("n2")]; meet();
  registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, prijsGb: 0.1 },
    create: () => ({ name: "Proef", country: () => "NL" }) as never,
    fetchSizes: async () => [maat("klein", 6, 2, 4), maat("groot", 10, 2, 4)], fetchBij: async () => 0,
  } });
});

test("wie niets koos krijgt een vraag, en pas na 60 dagen ruimte", async () => {
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  await ronde(); assert.equal(await voorstel(), null, "de telling begint vandaag");
  setSetting("krimpen_ruim", JSON.stringify({ n2: Date.now() - 59 * DAG }));
  await ronde(); assert.equal(await voorstel(), null, "59 dagen is nog niet lang genoeg");
  setSetting("krimpen_ruim", JSON.stringify({ n2: Date.now() - 61 * DAG }));
  await ronde(); const v = await voorstel();
  assert.ok(v?.keus, JSON.stringify(v)); assert.ok(v.scheelt >= 3); assert.equal(v.vooraf, undefined);
  assert.ok(v.keus.schijf >= Math.ceil(40 / 0.7), "op de kleinere schijf blijft minstens 30% vrij");
  assert.equal(leesKrimp(svc).stand, "vraag"); assert.equal(leesGroei(svc).stand, "vraag");
  assert.deepEqual(taken(), []);
  assert.match(db.prepare("SELECT tekst FROM meldingen WHERE soort = 'cloud.krimpen'").pluck().get() as string, /Er gebeurt niets tot je ja zegt/);
});

test("vanzelf kondigt het een dag van tevoren aan, en groter worden blijft zoals het stond", async () => {
  const nu = Date.now();
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  assert.equal((await vraag("PUT", "/api/cluster/groeien/keuze", { stand: "vraag", krimpen: "vanzelf" })).code, 200);
  assert.equal(leesGroei(svc).stand, "vraag");
  setSetting("krimpen_ruim", JSON.stringify({ n2: nu - 61 * DAG }));
  await ronde(nu); const v = await voorstel(); assert.ok(v?.vooraf, JSON.stringify(v));
  assert.equal(v.vooraf.op, nu + DAG, "een dag van tevoren");
  assert.ok(v.keus.schijf >= Math.ceil(40 / 0.7), "op de kleinere schijf blijft minstens 30% vrij");
  assert.match(db.prepare("SELECT tekst FROM meldingen WHERE soort = 'cloud.krimpen' ORDER BY id DESC").pluck().get() as string, /morgen/);
  await ronde(nu + DAG / 2); assert.deepEqual(taken(), []);
  await ronde(nu + DAG + 60_000); assert.equal(taken().length, 1);
  assert.equal(JSON.parse((taken()[0] as { params: string }).params).krimpen.straks > 0, true);
});

test("minder dan € 3 per maand scheelt, dan komt er geen voorstel", async () => {
  registerAdapter({ ...{ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true }, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, prijsGb: 0.01 },
    create: () => ({ name: "Proef", country: () => "NL" }) as never,
    fetchSizes: async () => [maat("groot", 10, 2, 4)], fetchBij: async () => 0,
  } });
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  setSetting("krimpen_ruim", JSON.stringify({ n2: Date.now() - 61 * DAG }));
  await ronde(); assert.equal(await voorstel(), null);
});
