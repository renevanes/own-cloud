/** Op tijd voorstellen om een server groter te maken, en hoe lang het overzetten daarna mag duren. Met een nagebootste aanbieder. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-groei-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { groeiRonde, verplaatsen } = await import("../src/cluster/groeivoorstel.js");
const { sindsVooruit, verder } = await import("../src/cluster/kopieertijd.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5, GB = 1e9;
const maat = (size: string, cpus: number, ramGb: number, monthly: number, traag = false) => ({ size, label: size, cpus, ramGb, monthly, ...(traag ? { traag: true as const } : {}) });
const SCHIJF = { klein: 60, midden: 100, groot: 200, sloom: 200 }, prijs = { groot: 21 };
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], create: () => ({ name: "Proef", country: () => "NL" }) as never, schijf: { kies: true, inbegrepen: async () => SCHIJF },
  fetchSizes: async () => [maat("klein", 2, 4, 8), maat("midden", 2, 4, 14), maat("groot", 2, 4, prijs.groot), maat("sloom", 2, 4, 10, true)], fetchBij: async () => 0,
} });
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "a", size: "klein", server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 8, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>();
const svc = {
  db, self: { id: "n1" }, opslagMaten: [], stores: [], leider: true, due: (k: string) => !klok.has(k) && !!klok.add(k), raft: { isLeader: () => svc.leider, status: () => ({ leaderId: "n1" }), peers: new Map() },
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }), kostenStand: async () => ({ providers: [{ storage: 2 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: "t" } } as Record<string, object>, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [] },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const voorstel = async () => (await vraag("GET", "/api/cluster/groeien")).json.voorstel;
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'cloud.groeien' ORDER BY id").all() as { titel: string; tekst: string }[];
/** Hoe vol de tweede server is, en hoeveel er per dag bij komt. */
let vrij = 0, stil = false;
const meet = (gb: number, perDag: number) => { vrij = gb; setSetting("node_info", JSON.stringify({ n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 60 }, vult: { perDag: perDag * GB } } })); };
const ronde = (nu = Date.now()) => { klok.clear(); return groeiRonde(svc, nu); };

/** De schijf van de machine waar deze proef op draait telt niet mee: op GitHub is daar al meer op gebruikt dan een kleine server heeft. */
const echteSchijf = fs.statfsSync, schijfVan = (gebruikt: number) => { fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 200_000 - gebruikt * 1000, bavail: 200_000 - gebruikt * 1000 })) as never; };
const echt = { ruimtes: runtime.ruimtes, eraf: verplaatsen.eraf, aan: verplaatsen.aan };
before(async () => {
  schijfVan(10);   app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [{ id: "n1", naam: "Een", hier: true, ruimte: { totaal: 60 * GB, vrij: 50 * GB } }, { id: "n2", naam: "Twee", hier: false, ruimte: stil ? null : { totaal: 60 * GB, vrij: vrij * GB } }];
});
after(async () => { fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt.ruimtes; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key IN ('node_info','cost_budget')");
  nodes = [rij("n1"), rij("n2")]; svc.leider = true; stil = false; prijs.groot = 21; verplaatsen.eraf = async () => 0; verplaatsen.aan = () => false;
});

test("binnen dertig dagen vol: één melding met wat het extra kost, en daarna niet elke dag opnieuw", async () => {
  meet(40, 0.5); await ronde(); assert.equal(await voorstel(), null, "over 78 dagen vol: nog niets te vragen");
  meet(12, 0.5); await ronde(); const v = await voorstel();
  assert.partialDeepStrictEqual(v, { server: "n2", dagen: 22, keus: { size: "midden", schijf: 100, bedrag: 14 }, nu: { bedrag: 8 }, extra: 6 }); assert.equal(v.boven, undefined);
  assert.equal(berichten().length, 1); assert.match(berichten()[0].tekst, /over ongeveer 22 dagen vol\. Dat kost ongeveer € 6,00 per maand extra\. Er gebeurt niets tot je ja zegt\.$/);
  await ronde(); assert.equal(berichten().length, 1);
  // Iets beter is nog niet goed genoeg: anders komt en gaat het elke dag.
  meet(20, 0.5); await ronde(); assert.equal((await voorstel()).dagen, 38); meet(40, 0.5); await ronde(); assert.equal(await voorstel(), null);
  assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0, "er begint niets vanzelf");
});

test("een langzamere schijf stelt je cloud niet voor, ook niet als hij goedkoper is", async () => {
  meet(6, 1.5); await ronde(); assert.partialDeepStrictEqual(await voorstel(), { keus: { size: "groot", bedrag: 21 }, extra: 13 }, "de goedkopere 'sloom' heeft evenveel ruimte");
});

test("verplaatsen gaat voor: doet je cloud dat al en is het genoeg, dan komt er geen vraag", async () => {
  meet(12, 0.5); verplaatsen.eraf = async () => 30 * GB; verplaatsen.aan = () => true; await ronde(); assert.equal(await voorstel(), null); assert.equal(berichten().length, 0);
  verplaatsen.aan = () => false; await ronde(); assert.equal((await voorstel()).eraf, 30 * GB, "staat het uit, dan staat het erbij als andere mogelijkheid");
  verplaatsen.aan = () => true; verplaatsen.eraf = async () => 2 * GB; await ronde(); assert.equal((await voorstel()).server, "n2", "te weinig om het te redden");
});

test("boven je grens staat het erbij, en zonder grotere server ook", async () => {
  setSetting("cost_budget", "20"); meet(12, 0.5); await ronde(); assert.deepEqual((await voorstel()).boven, { totaal: 24, grens: 20, naar: 25 });
  setSetting("cost_btw", "21"); await ronde(); assert.deepEqual((await voorstel()).boven, { totaal: 29.04, grens: 20, naar: 30 }, "de nieuwe server telt ook met btw"); setSetting("cost_btw", "");
  meet(2, 5); await ronde(); const v = await voorstel(); assert.equal(v.keus, null); assert.equal(v.extra, null); assert.equal((await vraag("POST", "/api/cluster/groeien/doen", { size: "groot", schijf: 200, bedrag: 21 })).code, 409); assert.match(berichten()[0].titel, /meer ruimte nodig/);
});

test("de grens hoger zetten koopt niets: daarna staat Doen er weer gewoon", async () => {
  setSetting("cost_budget", "20"); meet(12, 0.5); await ronde(); const { naar } = (await voorstel()).boven;
  assert.equal((await vraag("PUT", "/api/kosten", { budget: naar, bevestig: true })).code, 200);
  const v = await voorstel(); assert.equal(v.boven, undefined); assert.equal(v.keus.bedrag, 14); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0);
  setSetting("cost_budget", "10"); assert.deepEqual((await voorstel()).boven, { totaal: 24, grens: 10, naar: 25 }, "een lagere grens telt ook meteen"); setSetting("cost_budget", "");
});

test("doen: alleen voor de prijs die je zag, en daarna is het voorstel weg", async () => {
  meet(6, 1.5); await ronde(); const doe = (bedrag: number) => vraag("POST", "/api/cluster/groeien/doen", { size: "groot", schijf: 200, bedrag });
  assert.equal((await doe(15)).code, 409); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0); assert.equal((await voorstel()).keus.bedrag, 21, "hij staat er nog, met de prijs van nu");
  assert.equal((await doe(21)).code, 200); assert.equal(await voorstel(), null);
  assert.partialDeepStrictEqual(JSON.parse(getSetting("plaats_werk")!), { fase: "bij", weg: ["n2"], groter: true });
  assert.partialDeepStrictEqual(JSON.parse(db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").pluck().get() as string), { provider: "proef", size: "groot", disk: 200 });
  await ronde(); assert.equal(await voorstel(), null, "terwijl er iets loopt vraagt je cloud niets"); assert.equal((await doe(21)).code, 409);
});

test("later: je cloud vraagt het opnieuw voor de server vol is", async () => {
  const nu = Date.now(); meet(12, 0.5); await ronde(nu); assert.deepEqual((await vraag("POST", "/api/cluster/groeien/later")).json, { dagen: 11 });
  await ronde(nu + 5 * DAG); assert.equal(berichten().length, 1); assert.ok((await voorstel()).later > nu, "het staat nog wel bij Opslag");
  await ronde(nu + 12 * DAG); assert.equal(berichten().length, 2); assert.equal((await voorstel()).later, undefined);
});

test("een server die even niets zegt haalt het voorstel niet weg, en een eigen machine krijgt er geen", async () => {
  meet(12, 0.5); await ronde(); stil = true; await ronde(); assert.equal((await voorstel()).server, "n2"); stil = false; await ronde(); assert.equal(berichten().length, 1);
  nodes = [rij("n1"), rij("n2", { provider: "manual" })]; await ronde(); assert.equal(await voorstel(), null);
  nodes = [rij("n1"), rij("n2")]; svc.leider = false; await ronde(); assert.equal(await voorstel(), null, "alleen de leider vraagt het");
});

test("overzetten: zolang er bestanden bij komen loopt de tijd door, en nieuwe mail telt niet als vooruitgang", () => {
  const MIN = 60_000, a = verder(undefined, 5000, 0)!; assert.deepEqual(a, { rest: 5000, at: 0 });
  assert.equal(verder(a, 4900, 5 * MIN), null, "niet vaker dan elke tien minuten vastleggen"); const b = verder(a, 4000, 20 * MIN)!; assert.deepEqual(b, { rest: 4000, at: 20 * MIN });
  assert.equal(verder(b, null, DAG), null); assert.equal(verder(b, 4000, DAG), null); assert.equal(verder(b, 4300, DAG), null); assert.equal(verder(b, 4100, 2 * DAG), null, "minder dan net, maar niet minder dan ooit");
  assert.deepEqual(verder(b, 0, 21 * MIN), { rest: 0, at: 21 * MIN }); assert.equal(sindsVooruit(DAG, b), DAG); assert.equal(sindsVooruit(0, b), 20 * MIN);
});
