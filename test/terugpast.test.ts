/** Terugdraaien begint alleen als alles nog op de schijf van toen past. Anders noemt je cloud de goedkoopste maat die wel kan. Met nagebootste aanbieders. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-terug-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { vertaalBericht } = await import("../src/taal/berichten.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5;
const maat = (size: string, cpus: number, ramGb: number, monthly: number | null, traag = false) => ({ size, label: size.toUpperCase(), cpus, ramGb, monthly, ...(traag ? { traag: true as const } : {}) });
const SCHIJF: Record<string, number> = { mini: 500, klein: 40, midden: 80, groot: 160, sloom: 160, slomer: 320 };
let prijzen = true;
const maten = async () => [maat("mini", 1, 1, 2), maat("klein", 2, 4, 5), maat("midden", 2, 4, 9), maat("groot", 4, 8, 20), maat("sloom", 2, 4, 6, true), maat("slomer", 2, 4, 8, true), maat("raadsel", 2, 4, 7)].map((x) => (prijzen ? x : { ...x, monthly: null }));
/** `inbegrepen`: de schijf hoort bij het formaat. `heel`: zelf te kiezen, maar inbegrepen. `los`: zelf te kiezen, met een prijs per GB. */
for (const [id, schijf] of Object.entries({ inbegrepen: { inbegrepen: async () => SCHIJF }, heel: { kies: true, inbegrepen: async () => SCHIJF }, los: { kies: true, prijsGb: 0.1 } })) registerAdapter({ id, name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], create: () => ({ name: "Proef", country: () => "NL" }) as never, schijf, fetchSizes: maten, fetchBij: async () => 1,
} });
const rij = (id: string, provider: string, size: string, meer: object = {}) => ({ id, name: id, kind: "data", provider, region: "a", size, server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 20, ...meer });
const toen = (nodeId: string, provider: string, size: string, schijf?: number, meer: object = {}) => ({ kind: "data", provider, naam: "Proef", region: "a", stad: "Aa", country: "NL", size, bedrag: 6, nodeId, cpus: 2, ram: 3.8, ...(schijf ? { schijf } : {}), ...meer });
let nodes: ReturnType<typeof rij>[] = [];
const svc = {
  db, self: { id: "n0" }, opslagMaten: [], stores: [], raft: { isLeader: () => true, status: () => ({ leaderId: "n0" }), peers: new Map() }, due: () => false, referencedBlobs: async () => { throw new Error("nog niet"); },
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }), kostenStand: async () => ({ providers: [{ storage: 2, verkeer: 0 }] }), verdeling: null,
  cfg: { cluster: "thuis", domain: "x.nl", providers: { inbegrepen: { token: "t" }, heel: { token: "t" }, los: { token: "t" } }, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [] },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url: `/api/cluster/profiel${url}`, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const stand = async () => { const j = (await vraag("GET", "")).json; return { terug: j.terug, niet: j.terugNiet, over: j.terugOver }; };
const taken = () => (db.prepare("SELECT params FROM cluster_jobs WHERE type = 'spawn'").pluck().all() as string[]).map((x) => JSON.parse(x));

/** De schijf van de machine waar deze proef op draait telt niet mee. `vol`: zoveel GB staat er op deze server. */
const echt = fs.statfsSync, vol = (gb: number) => { fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 400_000, bfree: 400_000 - gb * 1000, bavail: 400_000 - gb * 1000 })) as never; };
/** De laatste aanpassing: van `vorige` naar de servers die er nu staan. */
const klaar = (vorige: object[], nu: ReturnType<typeof rij>[], meer: object = {}) => { nodes = nu; setSetting("plaats_werk", JSON.stringify({ fase: "klaar", begonnen: 1, sinds: Date.now() - DAG, vanzelf: false, servers: [], vorige, weg: [], spawn: [], beleid: null, voorkeur: null, bedrag: 0, ...meer })); };
const meet = (m: Record<string, number>) => setSetting("node_info", JSON.stringify(Object.fromEntries(Object.entries(m).map(([id, schijf]) => [id, { version: "1", maat: { cpus: 2, ram: 3.8, schijf } }]))));

before(async () => { vol(10); app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc); });
after(async () => { fs.statfsSync = echt; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { vol(10); prijzen = true; db.exec("DELETE FROM cluster_jobs; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key = 'node_info'"); });

test("past alles nog, dan gaat terugdraaien zoals altijd", async () => {
  klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n2", "inbegrepen", "groot")]); vol(30);
  assert.deepEqual(await stand(), { terug: true, niet: null, over: null });
  assert.equal((await vraag("POST", "/terug")).code, 200);
  assert.partialDeepStrictEqual(taken(), [{ kind: "data", provider: "inbegrepen", size: "klein" }]); assert.deepEqual(JSON.parse(getSetting("plaats_werk")!).weg, ["n2"]);
});

test("past het niet meer, dan begint er niets, en noemt je cloud de goedkoopste maat die wel kan", async () => {
  klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n2", "inbegrepen", "groot")]); vol(50);
  const { terug, niet, over } = await stand(); assert.deepEqual([terug, over], [true, null]);
  assert.equal(niet, "Terugdraaien kan nu niet, want alles past niet meer op de oude maat. De oude maat heeft een schijf van 40 GB. Je cloud heeft nu ongeveer 63 GB nodig, met 20% vrij. De kleinste maat die wel past bij Proef in Aa is MIDDEN, met een schijf van 80 GB, voor ongeveer € 10,00 per maand. Er verandert niets aan je cloud.");
  const was = getSetting("plaats_werk"), r = await vraag("POST", "/terug"); assert.deepEqual([r.code, r.json.error], [409, niet]);
  assert.deepEqual(taken(), []); assert.equal(getSetting("plaats_werk"), was);
  assert.doesNotMatch(vertaalBericht("en", niet), /schijf|oude|maat|voor ongeveer|kost daarna|grens|verandert/); assert.match(vertaalBericht("en", niet), /MIDDEN.*80 GB.*10/);
});

test("de grens per maand: hij ziet het vooraf, en het houdt terugdraaien zelf niet tegen", async () => {
  setSetting("cost_budget", "11"); klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n2", "inbegrepen", "groot")]); vol(50);
  assert.match((await stand()).niet, /Je hele cloud kost daarna ongeveer € 12,00 per maand\. Dat is meer dan je grens van € 11,00\./);
  assert.doesNotMatch(vertaalBericht("en", (await stand()).niet), /Je hele|Dat is/);
  setSetting("cost_btw", "21"); setSetting("cost_budget", "14"); assert.match((await stand()).niet, /ongeveer € 14,52 per maand/, "met btw");
  setSetting("cost_btw", ""); setSetting("cost_budget", "7"); vol(10); const s = await stand(); assert.equal(s.niet, null); assert.match(s.over, /€ 8,00 per maand\. Dat is meer dan je grens van € 7,00/);
  assert.equal((await vraag("POST", "/terug")).code, 200); assert.equal(getSetting("cost_budget"), "7");
});

test("geen maat die past, of geen prijzen: dat zegt je cloud", async () => {
  klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n2", "los", "groot")]); vol(300);
  const n = (await stand()).niet; assert.match(n, /Bij Proef in Aa is er nu geen maat waar alles op past\./); assert.doesNotMatch(n, /RAADSEL|SLOMER/);
  vol(50); prijzen = false; db.exec("DELETE FROM prijslijsten"); assert.match((await stand()).niet, /want de maten en prijzen van Proef zijn nu niet bekend/); db.exec("DELETE FROM prijslijsten");
});

test("een langzamere schijf noemt hij alleen als de server van toen die ook had", async () => {
  klaar([toen("n1", "inbegrepen", "midden", 81)], [rij("n2", "inbegrepen", "groot")]); vol(100); assert.match((await stand()).niet, /GROOT/);
  klaar([toen("n1", "inbegrepen", "sloom", 161)], [rij("n2", "inbegrepen", "groot")]); vol(180); assert.match((await stand()).niet, /SLOMER, met een schijf van 320 GB/);
});

test("kies je de schijf los: hetzelfde formaat met een kleinere schijf is ook terugdraaien, en de schijf wordt zo groot als toen", async () => {
  klaar([toen("n1", "los", "klein", 48)], [rij("n2", "los", "klein")]); meet({ n2: 96 });
  assert.equal((await stand()).niet, null); vol(60); assert.match((await stand()).niet, /een schijf van 50 GB.*75 GB nodig.*KLEIN, met een schijf van 75 GB, voor ongeveer € 11,00/);
  vol(20); assert.equal((await vraag("POST", "/terug")).code, 200); assert.partialDeepStrictEqual(taken(), [{ size: "klein", disk: 50 }]);
});

test("zit de schijf bij de prijs in, dan krijgt de server hem nu helemaal, ook als hij toen kleiner was", async () => {
  klaar([toen("n1", "heel", "klein", 24)], [rij("n2", "heel", "groot")]); meet({ n2: 155 }); vol(30);
  assert.equal((await stand()).niet, null); assert.equal((await vraag("POST", "/terug")).code, 200); assert.partialDeepStrictEqual(taken(), [{ size: "klein", disk: 40 }]);
});

test("wat er nog staat wordt niet nagekeken, een scheidsrechter ook niet, en zonder verschil is er niets terug te draaien", async () => {
  vol(100);
  klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n1", "inbegrepen", "klein"), rij("n2", "inbegrepen", "groot")]); assert.equal((await stand()).niet, null, "alleen de reserve gaat weg");
  klaar([toen("n1", "inbegrepen", "groot", 161), toen("g1", "inbegrepen", "klein", 41, { kind: "witness" })], [rij("n1", "inbegrepen", "groot")]); assert.equal((await stand()).niet, null, "op een scheidsrechter staat niets");
  klaar([toen("n1", "inbegrepen", "klein")], [rij("n1", "inbegrepen", "klein")]); assert.equal((await stand()).terug, false); assert.equal((await vraag("POST", "/terug")).code, 409);
  klaar([toen("n1", "inbegrepen", "klein", 41)], [rij("n2", "inbegrepen", "groot")], { sinds: Date.now() - 31 * DAG }); vol(10); assert.equal((await stand()).terug, false, "na dertig dagen niet meer");
});
