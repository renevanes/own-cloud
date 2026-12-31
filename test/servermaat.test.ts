/** Zelf een maat kiezen per server: die blijft staan, groter vraagt eerst, en de rest van de cloud gaat door. Met een nagebootste aanbieder. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-servermaat-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { groeiRonde, verplaatsen } = await import("../src/cluster/groeivoorstel.js");
const { krimpRonde } = await import("../src/cluster/krimpvoorstel.js");
const { leesGroei, leesKrimp, zetGroei, zetKrimp } = await import("../src/cluster/groeikeuze.js");
const { leesMaat, waaromMaat, erfMaat, zetMaatStand, wisMaat } = await import("../src/cluster/servermaat.js");
const { groter, maakGroter } = await import("../src/cluster/vergroten.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5, GB = 1e9;
const maat = (size: string, monthly: number, cpus: number, ramGb: number) => ({ size, label: size, cpus, ramGb, monthly });
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, prijsGb: 0.1 },
  create: () => ({ name: "Proef", country: () => "NL" }) as never,
  fetchSizes: async () => [maat("klein", 6, 2, 4), maat("midden", 10, 2, 4), maat("groot", 16, 4, 8)], fetchBij: async () => 0,
} });
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "a", size: "midden", server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 10, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>();
const svc = {
  db, self: { id: "n1" }, opslagMaten: [], stores: [] as unknown[], opslagStil: new Map(), leider: true, due: (k: string) => !klok.has(k) && !!klok.add(k),
  raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }), peers: new Map() }, verdeelNu() {}, referencedBlobs: () => [],
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }),
  kostenStand: async () => ({ providers: [{ id: "proef", storage: 0, verkeer: 0 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: "t" } }, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [], image: { ref: "proef@sha256:1" } },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const groei = async () => (await vraag("GET", "/api/cluster/groeien")).json.voorstel;
const krimp = async () => (await vraag("GET", "/api/cluster/krimpen")).json.voorstel;
const taken = () => db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").all();
const groeiR = (nu = Date.now()) => { klok.clear(); return groeiRonde(svc, nu); };
const krimpR = (nu = Date.now()) => { klok.clear(); return krimpRonde(svc, nu); };
const meet = () => setSetting("node_info", JSON.stringify({ n1: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 100 }, vult: { perDag: 0.1 * GB } }, n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 100 }, vult: { perDag: 0.5 * GB } } }));

const echteSchijf = fs.statfsSync, echt = { ruimtes: runtime.ruimtes, eraf: verplaatsen.eraf, aan: verplaatsen.aan };
before(async () => {
  fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 190_000, bavail: 190_000 })) as never;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [
    { id: "n1", naam: "Een", hier: true, ruimte: { totaal: 100 * GB, vrij: 50 * GB } },
    { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 100 * GB, vrij: 12 * GB } },
  ];
  verplaatsen.eraf = async () => 0; verplaatsen.aan = () => false;
});
after(async () => { fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt.ruimtes; verplaatsen.eraf = echt.eraf; verplaatsen.aan = echt.aan; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM prijslijsten; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key LIKE 'groei_%' OR key LIKE 'krimpen_%' OR key IN ('node_info')");
  nodes = [rij("n1", { size: "midden" }), rij("n2", { size: "midden" })]; meet();
  (runtime as any).ruimtes = async () => [
    { id: "n1", naam: "Een", hier: true, ruimte: { totaal: 100 * GB, vrij: 50 * GB } },
    { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 100 * GB, vrij: 12 * GB } },
  ];
  registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, prijsGb: 0.1 },
    create: () => ({ name: "Proef", country: () => "NL" }) as never,
    fetchSizes: async () => [maat("klein", 6, 2, 4), maat("midden", 10, 2, 4), maat("groot", 16, 4, 8)], fetchBij: async () => 0,
  } });
});

test("groter maken laat vanzelf aan voor de rest, en de gekozen maat blijft staan", async () => {
  setSetting("plaats_voorkeur", JSON.stringify({ profiel: "balans", zelf: true }));
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  zetGroei(svc, "vanzelf"); zetKrimp(svc, "vanzelf");
  const n1 = nodes[0] as never, g = await groter(svc, n1), k = g.keuzes.find((x) => x.size === "groot") ?? g.keuzes[0];
  await maakGroter(svc, n1, { size: k.size, schijf: k.schijf, bedrag: k.bedrag });
  assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).zelf, true);
  assert.equal(leesGroei(svc).stand, "vanzelf"); assert.equal(leesKrimp(svc).stand, "vanzelf");
  assert.equal(leesMaat(svc, "n1")?.size, k.size);
  assert.match(waaromMaat(svc, "n1", { cpus: k.cpus + 2, ram: k.ram, schijf: (k.schijf ?? 0) + 40 })!.reden, /groter dan de maat/);
});

test("groter dan de gekozen maat vraagt eerst, ook als vanzelf aan staat", async () => {
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  zetGroei(svc, "vanzelf");
  setSetting("plaats_maat", JSON.stringify({ n2: { size: "midden", schijf: 100, cpus: 2, ram: 4 } }));
  meet(); await groeiR(); const v = await groei();
  assert.ok(v, "er is een voorstel"); assert.equal(v.vooraf, undefined); assert.match(v.reden, /groter dan de maat/);
  await groeiR(Date.now() + DAG); assert.deepEqual(taken(), []);
});

test("een server met rust laten krimpt niet, de andere server wel", async () => {
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  zetKrimp(svc, "vanzelf");
  zetMaatStand(svc, "n2", "rust");
  nodes = [rij("n1", { size: "groot", monthly_cost: 30 }), rij("n2", { size: "groot", monthly_cost: 30 })];
  setSetting("node_info", JSON.stringify({ n1: { version: "1", maat: { cpus: 4, ram: 7.5, schijf: 190 } }, n2: { version: "1", maat: { cpus: 4, ram: 7.5, schijf: 190 } } }));
  (runtime as any).ruimtes = async () => [
    { id: "n1", naam: "Een", hier: true, ruimte: { totaal: 200 * GB, vrij: 160 * GB } },
    { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 200 * GB, vrij: 160 * GB } },
  ];
  setSetting("krimpen_ruim", JSON.stringify({ n1: Date.now() - 61 * DAG, n2: Date.now() - 61 * DAG }));
  await krimpR(); const v = await krimp(); assert.ok(v, JSON.stringify(v)); assert.equal(v.server, "n1", "n2 laat hij met rust");
});

test("eerst vragen per server, en de knop laat de cloud weer kiezen", async () => {
  await vraag("PUT", "/api/kosten", { budget: 80, bevestig: true });
  zetGroei(svc, "vanzelf");
  zetMaatStand(svc, "n2", "vraag");
  meet(); await groeiR(); const v = await groei(); assert.ok(v); assert.equal(v.vooraf, undefined); assert.match(v.reden, /eerst vragen/);
  wisMaat(svc, "n2"); assert.equal(leesMaat(svc, "n2"), null);
  await groeiR(); const weer = await groei(); assert.ok(weer?.vooraf, JSON.stringify(weer));
});

test("een server die een andere vervangt neemt de gekozen maat mee", () => {
  setSetting("plaats_maat", JSON.stringify({ n1: { size: "groot", schijf: 160, cpus: 4, ram: 8, stand: "vraag" } }));
  erfMaat(svc, "n1", "n9");
  assert.deepEqual(leesMaat(svc, "n9"), { size: "groot", schijf: 160, cpus: 4, ram: 8, stand: "vraag" });
});
