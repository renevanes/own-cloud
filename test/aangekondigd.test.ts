/** Aangekondigde prijsverhogingen: je grens telt het hoogste van deze en volgende maand. Met een nagebootste Scaleway, nooit een echt account. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-aangekondigd-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { groeiRonde, verplaatsen } = await import("../src/cluster/groeivoorstel.js");
const { groter, samenMet } = await import("../src/cluster/vergroten.js");
const { opslagStijgt, serverStijgt } = await import("../src/cluster/aangekondigd.js");
const { SCALEWAY_ADRES, scalewaySchijf } = await import("../src/cluster/tarieven.js");
const { r2 } = await import("../src/cluster/costs.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5, GB = 1e9;
const DEC30 = Date.UTC(2026, 11, 30, 12), JAN2 = Date.UTC(2027, 0, 2, 12), VANAF = Date.UTC(2026, 11, 31, 23);
const OUD = scalewaySchijf(VANAF - 1), NIEUW = scalewaySchijf(VANAF);
const maat = (size: string, monthly: number) => ({ size, label: size, cpus: size === "DEV1-M" ? 4 : 2, ramGb: size === "DEV1-M" ? 8 : 4, monthly });
const prijs = { "DEV1-S": 8, "DEV1-M": 14 };
let schijfPrijs = OUD;
registerAdapter({ id: "scaleway", name: "Scaleway", owner: "", home: "FR", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "nl-ams-1", label: "Amsterdam 1", city: "Amsterdam", country: "NL" }],
  schijf: { kies: true, get prijsGb() { return schijfPrijs; } },
  create: () => ({ name: "Scaleway", country: () => "NL" }) as never,
  fetchSizes: async () => [maat("DEV1-S", prijs["DEV1-S"]), maat("DEV1-M", prijs["DEV1-M"])],
  fetchBij: async () => SCALEWAY_ADRES + 25 * schijfPrijs,
} });
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, inbegrepen: async () => ({ klein: 60, midden: 100 }) },
  create: () => ({ name: "Proef", country: () => "NL" }) as never,
  fetchSizes: async () => [{ size: "klein", label: "klein", cpus: 2, ramGb: 4, monthly: 8 }, { size: "midden", label: "midden", cpus: 2, ramGb: 4, monthly: 14 }], fetchBij: async () => 0,
} });
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 8, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>(), DNS = [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }];
const svc = {
  db, self: { id: "n1" }, opslagMaten: [], stores: [] as unknown[], opslagStil: new Map(), leider: true, due: (k: string) => !klok.has(k) && !!klok.add(k), raft: { isLeader: () => svc.leider, status: () => ({ leaderId: "n1" }), peers: new Map() }, verdeelNu() {},
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }),
  referencedBlobs: () => [], kostenStand: async () => ({ providers: [{ id: nodes[0].provider, storage: 2 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { scaleway: { token: "t" }, proef: { token: "t" } } as Record<string, object>, dns: DNS as object[], stores: [], image: { ref: "proef@sha256:1" } },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const PAD = "/api/cluster/groeien", voorstel = async () => (await vraag("GET", PAD)).json.voorstel;
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'cloud.groeien' ORDER BY id").all() as { titel: string; tekst: string }[];
const taken = () => db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").all();
let vrij = 0;
const meet = (gb: number, perDag: number) => { vrij = gb; setSetting("node_info", JSON.stringify({ n1: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 25 } }, n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 25 }, vult: { perDag: perDag * GB } } })); };
const ronde = (nu = Date.now()) => { klok.clear(); return groeiRonde(svc, nu); };
const grens = (n: number) => vraag("PUT", "/api/kosten", { budget: n, bevestig: true });
const kies = async (stand: string) => { const r = await vraag("PUT", `${PAD}/keuze`, { stand }); await new Promise((r) => setTimeout(r, 20)); return r; };
const lijst = (aanbieder: string, regio: string, soort: string, nagekeken: number, inhoud: object) => db.prepare("INSERT OR REPLACE INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)").run(aanbieder, regio, soort, nagekeken, nagekeken, null, JSON.stringify(inhoud));

const echteSchijf = fs.statfsSync, echt = { ruimtes: runtime.ruimtes, eraf: verplaatsen.eraf, aan: verplaatsen.aan, now: Date.now };
before(async () => {
  fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 190_000, bavail: 190_000 })) as never;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [{ id: "n1", naam: "Een", hier: true, ruimte: { totaal: 60 * GB, vrij: 50 * GB } }, { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 60 * GB, vrij: vrij * GB } }];
});
after(async () => { Date.now = echt.now; fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt.ruimtes; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  Date.now = () => DEC30; schijfPrijs = OUD; prijs["DEV1-S"] = 8; prijs["DEV1-M"] = 14;
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM nodes; DELETE FROM prijslijsten; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key LIKE 'groei_%' OR key LIKE 'melding%' OR key IN ('node_info','opslag_log','dienst_report')");
  nodes = [rij("n1"), rij("n2")]; svc.leider = true; svc.cfg.providers = { scaleway: { token: "t" }, proef: { token: "t" } };
  lijst("scaleway", "nl-ams", "opslag", DEC30, { gewoon: 0.01 });
  verplaatsen.eraf = async () => 0; verplaatsen.aan = () => false;
});

test("op 30 december telt de verhoging van 1 januari; een andere aanbieder niet, en na een verse lijst niets dubbel", async () => {
  const oud = { sizes: [], schijf: {}, bij: SCALEWAY_ADRES + 25 * OUD };
  lijst("scaleway", "nl-ams-1", "servers", DEC30, oud);
  const kaal = 8, disk = 25 * (NIEUW - OUD), verwacht = r2(kaal * 0.115 + disk);
  assert.equal(r2(serverStijgt(svc, { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", schijf: 25, bedrag: 8 + SCALEWAY_ADRES + 25 * OUD, kind: "data" }, DEC30)), verwacht);
  assert.equal(serverStijgt(svc, { provider: "proef", region: "a", size: "klein", schijf: 60, bedrag: 8, kind: "data" }, DEC30), 0);
  lijst("scaleway", "nl-ams", "opslag", DEC30, { gewoon: 0.01 });
  assert.equal(r2(opslagStijgt(svc, [{ id: "scaleway", storage: 11 }], DEC30)), 1);
  assert.equal(opslagStijgt(svc, [{ id: "proef", storage: 11 }], DEC30), 0);
  Date.now = () => JAN2; schijfPrijs = NIEUW;
  lijst("scaleway", "nl-ams-1", "servers", JAN2, { sizes: [], schijf: {}, bij: SCALEWAY_ADRES + 25 * NIEUW });
  lijst("scaleway", "nl-ams", "opslag", JAN2, { gewoon: 0.01 });
  assert.equal(serverStijgt(svc, { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", schijf: 25, bedrag: 8 * 1.115 + SCALEWAY_ADRES + 25 * NIEUW, kind: "data" }, JAN2), 0, "de nieuwe prijs staat er al in");
  assert.equal(opslagStijgt(svc, [{ id: "scaleway", storage: 12 }], JAN2), 0);
});

test("na 1 januari met een oude lijst komt alleen nog bij wat in die lijst zat", async () => {
  Date.now = () => JAN2; schijfPrijs = NIEUW;
  lijst("scaleway", "nl-ams-1", "servers", DEC30, { sizes: [], schijf: {}, bij: SCALEWAY_ADRES + 25 * OUD });
  const extra = 10, bedrag = 8 + SCALEWAY_ADRES + 25 * OUD + extra * NIEUW;
  const stijgt = serverStijgt(svc, { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", schijf: 35, bedrag, kind: "data" }, JAN2);
  assert.equal(r2(stijgt), r2(8 * 0.115 + 25 * (NIEUW - OUD)), "de extra schijfruimte rekent je cloud al met de nieuwe prijs");
});

test("op 30 december vraagt je cloud in plaats van te kopen als het nu past maar op 1 januari niet", async () => {
  await grens(200); meet(12, 0.5); await ronde();
  const v0 = await voorstel(); assert.ok(v0.keus, JSON.stringify(v0));
  const n2 = nodes.find((n) => n.id === "n2")!, g = await groter(svc, n2 as never), zonder = r2(g.grens!.rest + v0.keus.bedrag * g.grens!.keer), straks = samenMet(g.grens!, v0.keus);
  assert.ok(straks > zonder + 0.5, `volgende maand ${straks} moet hoger zijn dan nu ${zonder}`);
  const midden = r2((zonder + straks) / 2); assert.ok(zonder < midden && midden < straks);
  await grens(midden); await kies("vanzelf"); await ronde();
  const v = await voorstel(); assert.equal(v.vooraf, undefined); assert.match(v.reden, /boven je grens/); assert.equal(v.uitgave.stijgt, true);
  await ronde(DEC30 + 2 * DAG); assert.deepEqual(taken(), []);
});

test("een andere aanbieder merkt de verhoging van Scaleway niet", async () => {
  nodes = [rij("n1", { provider: "proef", region: "a", size: "klein" }), rij("n2", { provider: "proef", region: "a", size: "klein" })];
  await grens(200); meet(12, 0.5); await ronde(); const v0 = await voorstel(); assert.ok(v0.keus, JSON.stringify(v0));
  assert.equal(v0.keus.stijgt, undefined); assert.equal(v0.uitgave.stijgt, undefined);
  await kies("vanzelf"); await ronde();
  assert.ok((await voorstel()).vooraf, "zonder aangekondigde verhoging mag het binnen de grens");
});

test("na 1 januari met een verse lijst telt de nieuwe prijs, niet nog eens de verhoging", async () => {
  Date.now = () => JAN2; schijfPrijs = NIEUW; prijs["DEV1-S"] = r2(8 * 1.115); prijs["DEV1-M"] = r2(14 * 1.115);
  lijst("scaleway", "nl-ams", "opslag", JAN2, { gewoon: 0.012 });
  await grens(200); meet(12, 0.5); await ronde(); const v0 = await voorstel(); assert.ok(v0.keus, JSON.stringify(v0));
  assert.equal(v0.keus.stijgt, undefined); assert.equal(v0.uitgave.stijgt, undefined);
  await kies("vanzelf"); await ronde();
  const v = await voorstel(); assert.ok(v.vooraf, JSON.stringify(v)); assert.doesNotMatch(berichten().at(-1)!.tekst, /aangekondigde prijsverhoging/);
});
