/** Een onderdeel aanpassen vanuit Alle onderdelen: een eigen naam, opnieuw starten, groter maken en resten opruimen. Met een nagebootste aanbieder. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RuwOnderdeel, Soort } from "../src/cluster/onderdelen/soorten.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-aanpassen-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { SOORTEN, LeesFout } = await import("../src/cluster/onderdelen/soorten.js");
const { alles, logVan } = await import("../src/cluster/onderdelen/bewaard.js");
const { leesNu, net, onderdelenRonde, werkBij } = await import("../src/cluster/onderdelen/ronde.js");
const { neemNaamMee } = await import("../src/cluster/onderdelen/namen.js");
const { WEG } = await import("../src/cluster/onderdelen/bij/weg.js");
const { herstartStap, HERSTART_MAX, machine, waaromNiet } = await import("../src/cluster/herstart.js");
const { place } = await import("../src/cluster/places.js");
const { metErbij } = await import("../src/cluster/costs.js");
const { achtergebleven, kost } = await import("../src/cluster/onderdelen/prijs.js");
const { oudeRonde, oudeServers, oudeStaanBij } = await import("../src/cluster/oudeservers.js");
const { profielRonde } = await import("../src/cluster/profiel.js");

const PW = "een-goed-wachtwoord-123", MIN = 60_000, UUR = 60 * MIN;
net.certificaat = async () => null;
/** De aanbieder: wat er staat, wat hij weigert, en wat er aan hem gevraagd is. */
const st = { l: [] as RuwOnderdeel[], mis: new Set<string>(), weg: [] as string[], start: [] as string[], fout: null as Error | null };
const maat = (size: string, cpus: number, ramGb: number, monthly: number | null) => ({ size, label: size, cpus, ramGb, monthly });
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }],
  create: () => ({ name: "Proef", restart: async (id: string) => { st.start.push(id); if (st.fout) throw st.fout; }, country: () => "NL" }) as never,
  fetchSizes: async () => [maat("klein", 2, 4, 5), maat("snel", 4, 4, 9), maat("groot", 4, 8, 12), maat("groot-duur", 4, 8, 20), maat("mini", 1, 2, 3), maat("geheim", 16, 64, null)], fetchBij: async () => 1,
  onderdelen: (_f, lees) => { for (const s of SOORTEN) void lees(s, async () => { if (st.mis.has(s)) throw new LeesFout("nee", 403); return structuredClone(st.l.filter((x) => x.soort === s)); }); },
  opruimen: { plek: (x) => (x.soort === "kopie" ? null : `/${x.soort}/${x.nummer}`), weg: async (_f, plek) => { st.weg.push(plek); if (st.fout) throw st.fout; } },
} });

const rij = (id: string, server: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "a", size: "klein", server_id: server, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 5, ...meer });
let nodes = [rij("n1", "s1")];
const over: string[] = [];
const svc = {
  db, self: { id: "n1" }, opslagMaten: [], stores: [], leider: true, raft: { isLeader: () => svc.leider, status: () => ({ leaderId: svc.self.id }), peers: new Map<string, { lastContact: number; ackSeq: number }>(), transferTo: async (id: string) => { over.push(id); svc.leider = false; return true; } },
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !waar.includes("kind='data'") || n.kind === "data"), event() {}, policy: () => ({ placement: [] }), provider: () => (adapter as any).create(), kostenStand: async () => ({ providers: [{ storage: 2 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: "t" } } as Record<string, Record<string, string>>, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [] },
} as any;
const { getAdapter } = await import("../src/cluster/adapters.js"), adapter = getAdapter("proef")!.servers!;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const id = (nummer: string) => alles(svc, true).find((x) => x.nummer === nummer)!.id;
const een = async (nummer: string) => (await vraag("GET", `/api/cluster/onderdelen/${id(nummer)}`)).json;
const haalWeg = (nummer: string, password = PW) => vraag("POST", `/api/security/onderdelen/${id(nummer)}/weg`, { password });

/** De schijf van de machine waar deze proef op draait telt niet mee: op GitHub is daar al meer op gebruikt dan een kleine server heeft. */
const echteSchijf = fs.statfsSync, schijfVan = (gebruikt: number) => { fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 100_000, bfree: 100_000 - gebruikt * 1000, bavail: 100_000 - gebruikt * 1000 })) as never; };
before(async () => { schijfVan(10); app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc); });
after(async () => { fs.statfsSync = echteSchijf; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(async () => {
  db.exec("DELETE FROM onderdelen; DELETE FROM onderdeel_log; DELETE FROM cluster_jobs; DELETE FROM settings WHERE key LIKE 'onderde%' OR key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key = 'node_info'");
  Object.assign(st, { mis: new Set(), weg: [], start: [], fout: null }); over.length = 0; svc.leider = true; svc.self.id = "n1"; svc.raft.peers.clear(); nodes = [rij("n1", "s1")];
  st.l = [{ soort: "server", nummer: "s1", naam: "eigen", stand: "aan", type: "klein", labels: { cluster: "thuis", node: "n1" }, aan: [{ soort: "schijf", nummer: "d1" }] }, { soort: "schijf", nummer: "d1", naam: "schijf", stand: "vast", gb: 25 },
    { soort: "schijf", nummer: "d2", naam: "thuis oude schijf", stand: "los", gb: 25 }, { soort: "schijf", nummer: "d3", naam: "beschermd", stand: "los", feiten: { beveiligd: true } }, { soort: "schijf", nummer: "d4", naam: "van een ander", stand: "los", labels: { cluster: "anders" } },
    { soort: "kopie", nummer: "k1", naam: "oude kopie" }, { soort: "adres", nummer: "a1", naam: "2.2.2.2", stand: "los" }, { soort: "netwerk", nummer: "net", naam: "netwerk" }];
  await leesNu(svc, "proef", Date.now() - 2 * UUR);
});

test("een eigen naam: overal in de app, in de zoekbalk en in wat er veranderde, en leeg is weer zoals eerst", async () => {
  const zet = (nummer: string, naam: string) => vraag("PUT", `/api/cluster/onderdelen/${id(nummer)}/naam`, { naam });
  assert.equal(place(nodes[0]), "Proef Aa"); assert.deepEqual((await zet("s1", "  Mijn\n server ")).json, { naam: "Mijn server" });
  assert.equal(place(nodes[0]), "Mijn server"); assert.equal((await een("s1")).naam, "Mijn server");
  assert.deepEqual(logVan(svc, id("s1"), 1e15, 5).map(({ wat, oud, nieuw, door }) => ({ wat, oud, nieuw, door })), [{ wat: "naam", oud: "Proef Aa", nieuw: "Mijn server", door: "jij" }]);
  // De volgende ronde ziet daar geen verandering in.
  werkBij(svc, Date.now()); assert.equal(logVan(svc, id("s1"), 1e15, 5).length, 1);
  await zet("d2", "Van voor de verhuizing"); assert.equal((await een("d2")).kan.naam.eigen, "Van voor de verhuizing");
  assert.equal((await zet("d3", "van voor de Verhuizing")).code, 409, "twee schijven met dezelfde naam haal je door elkaar"); assert.equal((await zet("d3", "x".repeat(41))).code, 400);
  const gevonden = async (q: string) => JSON.stringify((await vraag("GET", `/api/zoeken?q=${encodeURIComponent(q)}`)).json);
  assert.ok((await gevonden("mijn server")).includes(id("s1"))); assert.ok((await gevonden("van voor de verhuizing")).includes(id("d2")));
  // Komt er een andere server voor in de plaats, dan krijgt die de naam.
  neemNaamMee(svc, "n1", "n9"); assert.equal(place(rij("n9", "s9")), "Mijn server"); assert.equal(place(nodes[0]), "Proef Aa");
  await zet("d2", ""); assert.equal((await een("d2")).naam, "thuis oude schijf");
});

test("opruimen: alleen met het wachtwoord, alleen wat los is, en alleen als dat net nog eens is nagekeken", async () => {
  assert.deepEqual((await een("d2")).kan, { naam: { eigen: null }, herstart: null, groter: false, kleiner: false, maat: null, weg: { niet: null } });
  assert.equal((await haalWeg("d2", "fout")).code, 400); assert.deepEqual(st.weg, []);
  for (const n of ["d1", "s1", "net"]) { assert.equal((await een(n)).kan.weg, null, n); assert.equal((await haalWeg(n)).code, 409, n); }
  assert.match((await een("d3")).kan.weg.niet, /beschermd/); assert.match((await een("d4")).kan.weg.niet, /andere Eigen Cloud/); assert.match((await een("k1")).kan.weg.niet, /in je account bij Proef/);
  for (const n of ["d3", "d4", "k1"]) assert.equal((await haalWeg(n)).code, 409, n);
  // Sinds het scherm openging hangt de schijf aan een server.
  st.l[0].aan!.push({ soort: "schijf", nummer: "d2" }); st.l[2].stand = "vast"; assert.match((await haalWeg("d2")).json.error, /in gebruik/); assert.deepEqual(st.weg, []);
  st.l[0].aan!.pop(); st.l[2].stand = "los"; await onderdelenRonde(svc, Date.now() + 2 * UUR);
  // De sleutel mag de servers ineens niet meer zien: dan weten we niet of iets hem gebruikt.
  db.prepare("DELETE FROM settings WHERE key = 'onderdelen_gelezen'").run(); await onderdelenRonde(svc, Date.now() + 9 * UUR); st.mis.add("server");
  assert.match((await haalWeg("d2")).json.error, /niet nakijken/); st.mis.clear();
  // Tijdens werk aan de servers hangt een schijf soms even nergens aan.
  db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES ('j', 'move', '{}', '{}', 'running', 1, 1)").run(); assert.match((await haalWeg("d2")).json.error, /nog ergens mee bezig/); db.exec("DELETE FROM cluster_jobs");
  assert.deepEqual(st.weg, []);
  st.fout = new LeesFout("nee", 403); assert.match((await haalWeg("d2")).json.error, /sleutel van je cloud mag dit niet/); assert.ok(alles(svc).some((x) => x.nummer === "d2")); st.fout = null; st.weg = [];
  assert.deepEqual((await haalWeg("d2")).json, { naam: "thuis oude schijf" }); assert.deepEqual(st.weg, ["/schijf/d2"]);
  assert.deepEqual(logVan(svc, id("d2"), 1e15, 1).map(({ wat, door }) => ({ wat, door })), [{ wat: "weg", door: "jij" }]);
  // De aanbieder noemt hem nog even; dan komt hij niet terug in de lijst. Staat hij er na een uur nog, dan is hij echt niet weg.
  assert.equal((await haalWeg("a1")).code, 200); assert.ok(!alles(svc).some((x) => ["d2", "a1"].includes(x.nummer)));
  st.l = st.l.filter((x) => x.nummer !== "a1"); await leesNu(svc, "proef", Date.now() + 90 * MIN); assert.ok(alles(svc).some((x) => x.nummer === "d2")); assert.ok(!alles(svc).some((x) => x.nummer === "a1"));
  assert.ok(db.prepare("SELECT 1 FROM security_events WHERE soort = 'resten-weg' AND detail = 'thuis oude schijf'").get());
});

test("een oude server van voor een storing: gaat uit, blijft staan, en gaat pas weg met het wachtwoord", async () => {
  const uit: string[] = [], gewist: string[] = []; let staat = ["n-oud", "n-weg"], antwoord = true;
  const p = { list: async () => { if (!antwoord) throw new Error("storing"); return staat.map((nodeId) => ({ serverId: "x", nodeId })); }, power: async (n: string, aan: boolean) => { uit.push(`${n} ${aan}`); }, destroy: async (n: string) => { gewist.push(n); } };
  const eerder = svc.provider; svc.provider = () => p;
  const oud = (i: string, serverId: string) => ({ id: i, provider: "proef", region: "a", country: "NL", serverId, sinds: 1 });
  setSetting("oude_servers", JSON.stringify([oud("n-oud", "zone-1/S8"), oud("n-weg", "s7")]));
  st.l.push({ soort: "server", nummer: "s8", naam: "thuis n-oud", stand: "aan", labels: { cluster: "thuis", node: "n-oud" } }); await leesNu(svc, "proef", Date.now() - UUR);
  // De aanbieder ligt er nog uit: niets veranderd. Daarna staat er nog een, en die gaat één keer uit.
  antwoord = false; await oudeRonde(svc); assert.equal(oudeServers(svc).length, 2); assert.deepEqual(oudeStaanBij(svc), []);
  antwoord = true; staat = ["n-oud"]; await oudeRonde(svc); await oudeRonde(svc); assert.deepEqual([oudeServers(svc).map((x) => x.id), uit, oudeStaanBij(svc)], [["n-oud"], ["zone-1/S8 false"], ["Proef"]]);
  assert.deepEqual((await een("s8")).kan.weg, { niet: null }); assert.equal((await een("s1")).kan.weg, null, "de server van nu niet");
  assert.equal((await haalWeg("s8", "fout")).code, 400); assert.deepEqual(gewist, []);
  assert.equal((await haalWeg("s8")).code, 200); assert.deepEqual([gewist, oudeServers(svc)], [["zone-1/S8"], []]);
  svc.provider = eerder;
});

test("alleen de eigenaar kan iets aanpassen", async () => {
  const lid = (await vraag("POST", "/api/users", { name: "Kim", localpart: "kim", password: PW })).json.user, eigenaar = token, naam = id("s1"), rest = id("d2"); token = createToken({ id: lid.id, sessionGen: 0 }, "test");
  try {
    for (const [m, u, b] of [["PUT", `cluster/onderdelen/${naam}/naam`, { naam: "x" }], ["POST", `cluster/onderdelen/${naam}/herstart`, {}], ["GET", `cluster/onderdelen/${naam}/groter`], ["POST", `cluster/onderdelen/${naam}/groter`, { size: "groot", schijf: null, bedrag: 13 }], ["POST", `security/onderdelen/${rest}/weg`, { password: PW }]] as [string, string, unknown?][]) assert.equal((await vraag(m, `/api/${u}`, b)).code, 403, u);
  } finally { token = eigenaar; }
  assert.deepEqual(st.weg, []); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0);
});

test("een beheerde cloud: niets aan te passen bij de aanbieder", async () => {
  svc.cfg.providers.proef.api = "https://dienst.example";
  try { const k = (await een("d2")).kan; assert.equal(k.weg, null); assert.equal((await haalWeg("d2")).code, 409); assert.equal((await een("s1")).kan.groter, false); } finally { delete svc.cfg.providers.proef.api; }
  assert.deepEqual(st.weg, []);
});

/** Eén ronde van de opdracht, zoals jobs.ts hem draait: wat eruit komt wordt bewaard. */
async function stap(nu: number) {
  const j = db.prepare("SELECT * FROM cluster_jobs WHERE type = 'herstart' ORDER BY created DESC").get() as { id: string; params: string; state: string };
  const r = await herstartStap(svc, JSON.parse(j.params), JSON.parse(j.state), j.id, nu) ?? {};
  if (r.state) db.prepare("UPDATE cluster_jobs SET state = ? WHERE id = ?").run(JSON.stringify(r.state), j.id);
  return r;
}

test("de hoofdserver opnieuw starten: eerst neemt de reserve het over, en die vraagt het één keer", async (t) => {
  let aan: number | null = 1; const echt = machine.aan; machine.aan = async () => aan; t.after(() => { machine.aan = echt; });
  const nu = Date.now(), contact = (wie: string, at: number) => svc.raft.peers.set(wie, { lastContact: at, ackSeq: 1 });
  nodes = [rij("n1", "s1"), rij("n2", "s2"), rij("w", "s3", { kind: "witness" })]; setSetting("node_info", JSON.stringify({ n2: { version: "1", features: ["herstart-v1"] }, w: { version: "1" } })); werkBij(svc, nu);
  contact("n2", nu); contact("w", nu - 5 * MIN); assert.match(waaromNiet(svc, nodes[0] as never, nu)!, /geeft nu geen antwoord/); assert.equal(waaromNiet(svc, nodes[2] as never, nu), null, "de stille server zelf mag wel");
  contact("w", nu); assert.deepEqual((await een("s1")).kan.herstart, { niet: null, data: 2, beslist: 1 });
  assert.equal((await vraag("POST", `/api/cluster/onderdelen/${id("s1")}/herstart`, {})).code, 200); assert.equal((await vraag("POST", `/api/cluster/onderdelen/${id("s1")}/herstart`, {})).code, 409, "er loopt er al een");
  await stap(nu); assert.deepEqual([over, st.start], [["n2"], []]);
  // De reserve is nu de leider en gaat verder.
  svc.leider = true; svc.self.id = "n2"; svc.raft.peers.clear(); contact("n1", nu);
  assert.ok(!("fail" in await stap(nu)), "net leider: van de scheidsrechter nog niets gehoord, dus even wachten"); assert.deepEqual(st.start, []);
  contact("w", nu); await stap(nu); assert.deepEqual(st.start, ["s1"]);
  assert.deepEqual(await stap(nu + MIN), {}, "hij antwoordt nog, maar is niet opnieuw gestart"); aan = null; assert.deepEqual(await stap(nu + 2 * MIN), {});
  aan = nu + 90_000; assert.equal((await stap(nu + 3 * MIN)).done, true); assert.deepEqual(st.start, ["s1"], "één keer gevraagd");
});

test("één server: vastleggen gaat voor het starten, en wat niet lukt wordt gezegd", async (t) => {
  let aan: number | null = 1; const echt = machine.aan; machine.aan = async () => aan; t.after(() => { machine.aan = echt; });
  const nu = Date.now(); await vraag("POST", `/api/cluster/onderdelen/${id("s1")}/herstart`, {});
  const start = (adapter as any).create, bewaard: string[] = [];
  svc.provider = () => ({ restart: async () => { bewaard.push(db.prepare("SELECT state FROM cluster_jobs WHERE type = 'herstart'").pluck().get() as string); } }); t.after(() => { svc.provider = () => start(); });
  await stap(nu); assert.deepEqual(bewaard, [JSON.stringify({ gevraagd: nu })], "de server gaat zelf uit, dus dit moet er dan al staan"); assert.equal(getSetting("bewaking_herstart"), String(nu)); assert.deepEqual(over, []);
  assert.match((await stap(nu + HERSTART_MAX + 1)).fail!, /startte Proef Aa niet opnieuw/); aan = null; assert.match((await stap(nu + HERSTART_MAX + 1)).fail!, /nog geen antwoord/);
  svc.provider = () => ({ restart: async () => { throw new LeesFout("nee", 403); } }); db.exec("UPDATE cluster_jobs SET state = '{}'"); assert.match((await stap(nu)).fail!, /sleutel van je aanbieder/);
  svc.provider = () => ({ restart: async () => { throw new Error("stuk"); } }); db.exec("UPDATE cluster_jobs SET state = '{}'"); await stap(nu); await stap(nu); assert.match((await stap(nu)).fail!, /stuk/);
});

test("groter maken: de keuzes met prijs, en het plan dat daarna loopt", async () => {
  const g = (await vraag("GET", `/api/cluster/onderdelen/${id("s1")}/groter`)).json;
  assert.deepEqual(g.keuzes.map((k: any) => [k.size, k.bedrag]), [["snel", 10], ["groot", 13]], "niet kleiner, niet dubbel, en niets zonder prijs"); assert.equal(g.nu.bedrag, 6);
  const doe = (b: object) => vraag("POST", `/api/cluster/onderdelen/${id("s1")}/groter`, { size: "groot", schijf: null, bedrag: 13, ...b });
  assert.equal((await doe({ bedrag: 9 })).code, 409, "duurder dan wat er op het scherm stond"); assert.equal((await doe({ size: "mini" })).code, 409); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0);
  setSetting("plaats_basis", "2"); setSetting("plaats_voorkeur", JSON.stringify({ profiel: "balans", zelf: true })); await vraag("PUT", `/api/cluster/onderdelen/${id("s1")}/naam`, { naam: "Hoofd" });
  assert.equal((await doe({})).code, 200);
  const w = JSON.parse(getSetting("plaats_werk")!), j = db.prepare("SELECT type, params FROM cluster_jobs").all() as { type: string; params: string }[];
  assert.partialDeepStrictEqual(w, { fase: "bij", weg: ["n1"], bedrag: 15, groter: true, naam: "n1", servers: [{ size: "groot", nodeId: null }], vorige: [{ size: "klein", nodeId: "n1" }] });
  assert.deepEqual(j.map((x) => x.type), ["spawn"]); assert.partialDeepStrictEqual(JSON.parse(j[0].params), { kind: "data", provider: "proef", region: "a", size: "groot" });
  assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).zelf, true, "de rest van de cloud blijft doen wat hij koos"); assert.equal(JSON.parse(getSetting("plaats_maat")!).n1.size, "groot", "deze maat blijft voor deze server staan"); assert.equal(getSetting("plaats_basis"), "");
  assert.equal((await doe({})).code, 409, "er loopt er al een");
  // De nieuwe staat er: die krijgt de naam. Stop je alsnog, dan houdt de oude hem.
  nodes.push(rij("n5", "s5", { size: "groot" })); db.prepare("UPDATE cluster_jobs SET status = 'done', state = ?").run(JSON.stringify({ nodeId: "n5" })); await profielRonde(svc);
  assert.deepEqual([place(nodes[0]), place(nodes[1])], ["Proef Aa", "Hoofd"]); assert.equal(JSON.parse(getSetting("plaats_werk")!).fase, "kijk");
  assert.equal((await vraag("POST", "/api/cluster/profiel/stop", {})).code, 200); assert.deepEqual([place(nodes[0]), place(nodes[1])], ["Hoofd", "Proef Aa"]);
});

test("groter maken waar de schijf bij de prijs in zit: de hele schijf, en wat het met je grens doet", async (t) => {
  const { groter, maakGroter } = await import("../src/cluster/vergroten.js"), SCHIJF = { klein: 80, snel: 80, groot: 160, "groot-duur": 320 };
  registerAdapter({ ...getAdapter("proef")!, id: "vast", name: "Vast", servers: { ...adapter, schijf: { kies: true, inbegrepen: async () => SCHIJF } } });
  svc.cfg.providers.vast = { token: "t" }; t.after(() => { delete svc.cfg.providers.vast; });
  nodes = [rij("n1", "s1"), rij("n2", "s2", { provider: "vast" })]; const n2 = nodes[1] as never, meet = (schijf: number) => setSetting("node_info", JSON.stringify({ n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf } } }));
  const kort = async () => (await groter(svc, n2)).keuzes.map((k) => [k.size, k.schijf, k.bedrag]);
  meet(53); assert.deepEqual(await kort(), [["snel", 80, 10], ["groot", 160, 13], ["groot-duur", 320, 21], ["klein", 80, 6]], "de schijf alleen groter kan ook, voor dezelfde prijs");
  meet(84); assert.deepEqual((await kort()).map(([s]) => s), ["snel", "groot", "groot-duur"], "wie de hele schijf al heeft, krijgt hem niet nog eens aangeboden");
  // Met een langzamere schijf staat apart en achteraan, ook als hij het goedkoopst is.
  const vast = getAdapter("vast")!; registerAdapter({ ...vast, id: "vast2", servers: { ...vast.servers!, fetchSizes: async () => [{ size: "klein", label: "", cpus: 2, ramGb: 4, monthly: 5 }, { size: "snel", label: "", cpus: 4, ramGb: 4, monthly: 9 }, { size: "groot", label: "", cpus: 4, ramGb: 4, monthly: 4, traag: true }] } });
  svc.cfg.providers.vast2 = { token: "t" }; t.after(() => { delete svc.cfg.providers.vast2; });
  assert.deepEqual((await groter(svc, { ...(n2 as object), provider: "vast2" } as never)).keuzes.map((k) => [k.size, !!k.traag]), [["snel", false], ["groot", true]]);
  // Eén grens: die van Kosten en die van Profiel tellen allebei, en de laagste wint (src/kostengrens.ts).
  assert.equal((await groter(svc, n2)).grens, null); setSetting("cost_budget", "30"); t.after(() => setSetting("cost_budget", ""));
  assert.deepEqual((await groter(svc, n2)).grens, { max: 30, rest: 8, heel: true, keer: 1, stijgt: 0 }, "de andere server en je opslag");
  setSetting("plaats_voorkeur", JSON.stringify({ profiel: "gewoon", max: 15, zelf: false })); assert.equal((await groter(svc, n2)).grens!.max, 15);
  setSetting("plaats_voorkeur", JSON.stringify({ profiel: "gewoon", max: null, zelf: false })); assert.equal((await groter(svc, n2)).grens!.max, 30);
  setSetting("cost_budget", ""); assert.equal((await groter(svc, n2)).grens, null, "geen grens");
  meet(53); await maakGroter(svc, n2, { size: "groot", schijf: 160, bedrag: 13 });
  assert.partialDeepStrictEqual(JSON.parse(db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").pluck().get() as string), { provider: "vast", size: "groot", disk: 160 }, "zo groot wordt hij ook echt besteld");
});

test("wat het kost: eerst wat de aanbieder zegt, anders de prijslijst, en Kosten telt mee wat er is achtergebleven", async () => {
  const p = (aanbieder: string, soort: Soort, meer: object = {}) => { const k = kost(svc, { id: "x", aanbieder, soort, nummer: "1", naam: "x", regio: null, type: null, gb: 100, maand: null, hoort: "rest", los: true, hier: null, daar: null, ...meer } as never); return k === null ? null : Math.round(k * 100) / 100; };
  assert.deepEqual([p("hetzner", "kopie"), p("upcloud", "schijf", { type: "maxiops" }), p("upcloud", "schijf", { type: "iets nieuws" }), p("upcloud", "schijf", { maand: 3 })], [1.43, 22, null, 3]);
  assert.deepEqual([p("hetzner", "adres", { type: "Primary IP" }), p("hetzner", "adres", { type: "Floating IP" }), p("hetzner", "adres", { naam: "2a01:4f8::/64" })], [0.5, null, null], "alleen een gewoon IPv4-adres heeft de prijs uit de lijst");
  assert.equal(p("upcloud", "schijf", { type: "maxiops", hoort: "cloud", los: false }), null, "die zit in de prijs van de server"); assert.equal(p("upcloud", "firewall"), null);
  // De schijf die van je cloud was telt mee, het losse adres van iets anders niet.
  assert.equal(achtergebleven({ ...svc, db: null } as never), null); assert.deepEqual(achtergebleven(svc), { aantal: 1, onbekend: 1, per: new Map() });
  st.l[2].maand = 2.5; await leesNu(svc, "proef"); assert.deepEqual(achtergebleven(svc), { aantal: 1, onbekend: 0, per: new Map([["proef", 2.5]]) });
  assert.equal((await een("d2")).kosten.maand, 2.5);
  const e = metErbij({ providers: [], total: 0, complete: true }, new Map([["proef", { los: 2.5, tijdelijk: 0.1 }]]), () => "Proef"); assert.partialDeepStrictEqual(e, { total: 2.6, complete: true, providers: [{ los: 2.5, total: 2.6 }] });
});

test("bij elke aanbieder staat het op de goede plek, en alleen schijf, kopie en adres", () => {
  const p = (wie: keyof typeof WEG, soort: Soort, nummer: string, type: string | null = null) => WEG[wie]({ soort, nummer, type });
  assert.deepEqual([p("hetzner", "schijf", "1"), p("hetzner", "kopie", "2"), p("hetzner", "adres", "3", "Primary IP"), p("hetzner", "adres", "4", "Floating IP")], ["/volumes/1", "/images/2", "/primary_ips/3", "/floating_ips/4"]);
  assert.deepEqual([p("upcloud", "schijf", "u"), p("upcloud", "kopie", "k"), p("upcloud", "adres", "1.2.3.4")], ["/storage/u?backups=keep", "/storage/k", "/ip_address/1.2.3.4"]);
  assert.deepEqual([p("scaleway", "schijf", "nl-ams-1/x"), p("scaleway", "kopie", "nl-ams-1/x"), p("scaleway", "adres", "nl-ams-1/x")], ["/block/v1/zones/nl-ams-1/volumes/x", "/block/v1/zones/nl-ams-1/snapshots/x", "/instance/v1/zones/nl-ams-1/ips/x"]);
  assert.deepEqual([p("exoscale", "schijf", "ch/x"), p("exoscale", "kopie", "ch/x", "Instance"), p("exoscale", "kopie", "ch/x", "Block Storage"), p("exoscale", "kopie", "ch/x"), p("exoscale", "adres", "ch/x")], ["ch|/block-storage/x", "ch|/snapshot/x", "ch|/block-storage-snapshot/x", null, "ch|/elastic-ip/x"]);
  assert.deepEqual([p("openstack", "schijf", "R1/x"), p("openstack", "kopie", "R1/x"), p("openstack", "adres", "R1/x")], ["volume|R1|/volumes/x", "volume|R1|/snapshots/x", "network|R1|/floatingips/x"]);
  assert.deepEqual([p("ovh", "schijf", "x"), p("ovh", "kopie", "x"), p("ovh", "kopie", "x", "Instance"), p("ovh", "adres", "x")], ["/volume/x", "/volume/snapshot/x", "/snapshot/x", null]);
  assert.deepEqual([p("cloudscale", "adres", "1.2.3.4/32"), p("digitalocean", "adres", "1.2.3.4"), p("vultr", "schijf", "x"), p("akamai", "adres", "1.2.3.4"), p("ionos", "schijf", "dc/x"), p("ionos", "adres", "x")], ["/floating-ips/1.2.3.4", "/reserved_ips/1.2.3.4", "/blocks/x", null, "/datacenters/dc/volumes/x", "/ipblocks/x"]);
  assert.deepEqual([p("aws", "schijf", "eu-west-1/vol-1"), p("aws", "adres", "eu-west-1/eipalloc-1"), p("aws", "adres", "eu-west-1/1.2.3.4")], ["eu-west-1|DeleteVolume|VolumeId|vol-1", "eu-west-1|ReleaseAddress|AllocationId|eipalloc-1", null]);
  assert.equal(p("azure", "schijf", "groep/x"), "/resourceGroups/groep/providers/Microsoft.Compute/disks/x?api-version=2024-03-02");
  assert.deepEqual([p("google", "schijf", "europe-west4-a/x"), p("google", "adres", "europe-west4/x"), p("google", "adres", "x"), p("google", "kopie", "x")], ["/zones/europe-west4-a/disks/x", "/regions/europe-west4/addresses/x", "/global/addresses/x", "/global/snapshots/x"]);
  for (const wie of Object.keys(WEG) as (keyof typeof WEG)[]) for (const s of SOORTEN) if (!["schijf", "kopie", "adres"].includes(s)) assert.equal(p(wie, s, "a/b"), null, `${wie} ${s}`);
});
