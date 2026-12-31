/** Vanzelf groter worden: alleen als de eigenaar het koos, binnen zijn grens, met een dag om het tegen te houden. Met een nagebootste aanbieder. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-groeivanzelf-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { groeiRonde, verplaatsen } = await import("../src/cluster/groeivoorstel.js");
const { leesGroei } = await import("../src/cluster/groeikeuze.js");
const { runJobs } = await import("../src/cluster/jobs.js");
const { profielRonde, zet, ZELF_GESTOPT } = await import("../src/cluster/profiel.js");

const { bewaar, lees } = await import("../src/meldingen/instellingen.js");
const { OWNER_ID } = await import("../src/users.js");

const PW = "een-goed-wachtwoord-123", DAG = 864e5, GB = 1e9;
const maat = (size: string, monthly: number) => ({ size, label: size, cpus: 2, ramGb: 4, monthly });
const prijs: Record<string, number> = {}, gemaakt: string[] = [];
let maken: () => void = () => {}, bijPrijzen: () => void = () => {};
registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
  regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], schijf: { kies: true, inbegrepen: async () => ({ klein: 60, midden: 100, ruim: 120, groot: 200 }) },
  create: () => ({ name: "Proef", country: () => "NL" }) as never,
  fetchSizes: async () => { bijPrijzen(); return [maat("klein", 8), maat("midden", prijs.midden), maat("ruim", prijs.ruim), maat("groot", 21)]; }, fetchBij: async () => 0,
} });
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "a", size: "klein", server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 8, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>(), DNS = [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], opslag = { name: "op", config: {}, presignGet: () => "https://op.invalid/x", put: async () => {}, list: async () => [], head: async () => null };
const svc = {
  db, self: { id: "n1" }, opslagMaten: [], stores: [] as unknown[], opslagStil: new Map(), leider: true, due: (k: string) => !klok.has(k) && !!klok.add(k), raft: { isLeader: () => svc.leider, status: () => ({ leaderId: "n1" }), peers: new Map() },  verdeelNu() {},
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }), kostenStand: async () => ({ providers: [{ storage: 2 }] }),
  doorloop: { stap: (_i: string, _n: string, doe: () => Promise<unknown>) => doe() }, provider: () => ({ country: () => "NL", create: async () => { gemaakt.push("server"); maken(); throw new Error("de proef stopt hier"); } }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: "t" } } as Record<string, object>, dns: DNS as object[], stores: [], image: { ref: "proef@sha256:1" } },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const PAD = "/api/cluster/groeien", voorstel = async () => (await vraag("GET", PAD)).json.voorstel;
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'cloud.groeien' ORDER BY id").all() as { titel: string; tekst: string }[];
const taken = () => db.prepare("SELECT params, status, error FROM cluster_jobs WHERE type = 'spawn' ORDER BY created").all() as { params: string; status: string; error: string | null }[];
const werk = () => JSON.parse(getSetting("plaats_werk") || "null");
/** Hoeveel er op de tweede server vrij is, en hoeveel er per dag bij komt. */
let vrij = 0;
const meet = (gb: number, perDag: number) => { vrij = gb; setSetting("node_info", JSON.stringify({ n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 60 }, vult: { perDag: perDag * GB } } })); };
const ronde = (nu = Date.now()) => { klok.clear(); return groeiRonde(svc, nu); };
const grens = (n: number) => vraag("PUT", "/api/kosten", { budget: n, bevestig: true });
const kies = async (stand: string) => { const r = await vraag("PUT", `${PAD}/keuze`, { stand }); await new Promise((r) => setTimeout(r, 20)); return r; };
/** Vanzelf aan met een grens van € 60, en een server die over 22 dagen vol is: aangekondigd. */
async function aangekondigd() { await grens(60); meet(12, 0.5); assert.equal((await kies("vanzelf")).code, 200); await ronde(); const v = await voorstel(); assert.ok(v.vooraf, JSON.stringify(v)); return v; }
/** De prijzen worden na tien minuten opnieuw opgehaald; in de proef meteen. */
const oudePrijzen = () => db.prepare("UPDATE prijslijsten SET nagekeken = nagekeken - 660000").run();

const echteSchijf = fs.statfsSync, echt = { ruimtes: runtime.ruimtes, eraf: verplaatsen.eraf, aan: verplaatsen.aan, mist: runtime.featureMissing };
before(async () => {
  fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 190_000, bavail: 190_000 })) as never;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [{ id: "n1", naam: "Een", hier: true, ruimte: { totaal: 60 * GB, vrij: 50 * GB } }, { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 60 * GB, vrij: vrij * GB } }];
});
after(async () => { fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt.ruimtes; (runtime as any).featureMissing = echt.mist; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM nodes; DELETE FROM prijslijsten; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key LIKE 'groei_%' OR key LIKE 'melding%' OR key IN ('node_info','opslag_log','dienst_report')");
  nodes = [rij("n1"), rij("n2")]; svc.leider = true; svc.cfg.dns = DNS; prijs.midden = 14; prijs.ruim = 16; gemaakt.length = 0; maken = () => {}; bijPrijzen = () => {}; (runtime as any).featureMissing = () => false;
  verplaatsen.eraf = async () => 0; verplaatsen.aan = () => false;
});

test("wie niets koos krijgt een vraag, ook met een bevestigde grens, en er begint niets", async () => {
  await grens(60); meet(12, 0.5); await ronde(); const v = await voorstel(); assert.equal(v.vooraf, undefined); assert.equal(v.reden, undefined);
  await ronde(Date.now() + 2 * DAG); assert.deepEqual(taken(), []); assert.match(berichten()[0].tekst, /Er gebeurt niets tot je ja zegt\.$/);
  assert.partialDeepStrictEqual((await vraag("GET", `${PAD}/keuze`)).json, { enabled: true, stand: "vraag", grens: { bedrag: 60, bevestigd: true } });
});

test("vanzelf is pas te kiezen met een bevestigde grens, als elke server het kent, en niet als een ander betaalt", async () => {
  assert.match((await kies("vanzelf")).json.error, /Bevestig eerst/); setSetting("cost_budget", "60"); assert.equal((await kies("vanzelf")).code, 409, "wel een grens, nog niet bevestigd");
  await grens(60); (runtime as any).featureMissing = () => true; assert.match((await kies("vanzelf")).json.error, /nog bijgewerkt/); (runtime as any).featureMissing = () => false;
  svc.cfg.providers = { proef: { api: "x" } }; assert.equal((await kies("vanzelf")).code, 409); assert.deepEqual((await vraag("GET", `${PAD}/keuze`)).json, { enabled: false }); svc.cfg.providers = { proef: { token: "t" } };
  assert.equal(leesGroei(svc).stand, "vraag"); assert.equal((await kies("vanzelf")).code, 200); assert.equal(leesGroei(svc).stand, "vanzelf");
  assert.partialDeepStrictEqual(JSON.parse(getSetting("opslag_log")!)[0], { wat: "groeien", naar: "vanzelf" });
  setSetting("groei_vanzelf", "{kapot"); assert.equal(leesGroei(svc).stand, "vraag", "niet te lezen is geen ja");
});

test("vanzelf: een dag van tevoren bericht met het bedrag, en daarna pas begint het, zonder de keuze bij Profiel te veranderen", async () => {
  const nu = Date.now(); setSetting("plaats_voorkeur", JSON.stringify({ profiel: "gewoon", uitval: 2, max: 60, zelf: true }));
  await aangekondigd(); assert.equal(berichten().length, 1); assert.equal(berichten()[0].titel, "Je cloud maakt morgen een server groter");
  assert.match(berichten()[0].tekst, /€ 6,00 per maand extra\. Je hele cloud kost dan ongeveer € 24,00 per maand\. Eenmalig komt er ongeveer € 0,53 bij.*houd het dan tegen bij Opslag\.$/);
  await ronde(nu + DAG / 2); assert.deepEqual(taken(), []); assert.equal(berichten().length, 1);
  await ronde(nu + DAG + 60_000); assert.partialDeepStrictEqual(JSON.parse(taken()[0].params), { provider: "proef", region: "a", size: "midden", disk: 100, groei: { straks: 24, eenmalig: 0.53 } });
  assert.partialDeepStrictEqual(werk(), { fase: "bij", vanzelf: true, groter: true, alles: 24, weg: ["n2"] }); assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).zelf, true); assert.equal(await voorstel(), null); assert.equal(berichten().length, 1);
});

test("tegenhouden: er begint niets, en later is het een vraag", async () => {
  const nu = Date.now(); await aangekondigd(); assert.deepEqual((await vraag("POST", `${PAD}/tegen`)).json, { dagen: 11 }); assert.equal((await vraag("POST", `${PAD}/tegen`)).code, 409);
  await ronde(nu + 2 * DAG); assert.deepEqual(taken(), []); assert.equal(berichten().length, 1);
  await ronde(nu + 12 * DAG); assert.deepEqual(taken(), []); const v = await voorstel(); assert.equal(v.vooraf, undefined); assert.match(v.reden, /hield dit eerder tegen/); assert.match(berichten()[1].tekst, /Daarom beslis jij\. Er gebeurt niets tot je ja zegt\.$/);
  await kies("vraag"); await kies("vanzelf"); assert.ok((await voorstel()).vooraf, "wie het opnieuw kiest, wil het weer");
});

test("uitzetten telt meteen: na de aankondiging, tijdens het ophalen van de prijs, en vlak voor het bestellen", async () => {
  const nu = Date.now(); await aangekondigd(); await kies("vraag"); assert.equal((await voorstel()).vooraf, undefined); await ronde(nu + 2 * DAG); assert.deepEqual(taken(), []); assert.equal(berichten().length, 1, "hij weet het al, dus geen nieuw bericht");
  await kies("vanzelf"); assert.ok((await voorstel()).vooraf); const kijk = verplaatsen.eraf; verplaatsen.eraf = async () => { setSetting("groei_vanzelf", JSON.stringify({ stand: "vraag" })); return 0; };
  await ronde(nu + 3 * DAG); assert.deepEqual(taken(), []); assert.equal((await voorstel()).vooraf, undefined); verplaatsen.eraf = kijk;
  // Vlak voor het begint haalt hij de prijs nog eens op: juist dan zet iemand het uit, of tikt hij op Tegenhouden.
  db.exec("DELETE FROM meldingen"); await aangekondigd(); oudePrijzen(); let keer = 0; bijPrijzen = () => { keer++; setSetting("groei_vanzelf", JSON.stringify({ stand: "vraag" })); };
  await ronde(nu + DAG + 60_000); assert.equal(keer, 1); assert.deepEqual(taken(), []); assert.equal((await voorstel()).vooraf, undefined); bijPrijzen = () => {};
  // De opdracht staat al klaar, maar er is nog niets besteld.
  db.exec("DELETE FROM meldingen"); await aangekondigd(); await ronde(nu + DAG + 60_000); assert.equal(taken().length, 1); svc.stores = [opslag];
  await runJobs(svc); await kies("uit"); await runJobs(svc); assert.deepEqual(gemaakt, []); assert.partialDeepStrictEqual(taken()[0], { status: "failed", error: "Vanzelf groter worden staat niet meer aan." });
  await profielRonde(svc); assert.partialDeepStrictEqual(werk(), { fase: "gestopt" }); await ronde(nu + 5 * DAG); assert.equal(await voorstel(), null, "uit: ook geen voorstel");
});

test("een lagere grens vlak voor het bestellen houdt het ook tegen; anders bestelt je cloud wel", async () => {
  const nu = Date.now(); svc.stores = [opslag]; await aangekondigd(); await ronde(nu + DAG + 60_000); await runJobs(svc); await grens(20); await runJobs(svc);
  assert.deepEqual(gemaakt, []); assert.match(taken()[0].error!, /boven je grens/); await profielRonde(svc); assert.equal(werk().fase, "gestopt");
  await grens(60); await ronde(nu + 2 * DAG); assert.ok((await voorstel()).vooraf, "met weer genoeg ruimte in je grens kondigt hij het opnieuw aan"); await ronde(nu + 3 * DAG + 60_000); await runJobs(svc); await runJobs(svc); assert.equal(gemaakt.length, 1);
});

test("het blijft een vraag: boven je grens, met eigen DNS, zonder prijs, bij een aanbieder die je niet wilt, en als het bericht niet aankomt", async () => {
  const vraagt = async (reden: RegExp) => { db.exec("DELETE FROM settings WHERE key = 'plaats_groei'"); await ronde(); const v = await voorstel(); assert.equal(v.vooraf, undefined); assert.match(v.reden, reden); assert.match(berichten().at(-1)!.tekst, reden); };
  await grens(60); meet(12, 0.5); await kies("vanzelf");
  await grens(20); await vraagt(/boven je grens per maand/); await grens(24.2); await vraagt(/eenmalige kosten/); setSetting("cost_budget", "70"); await vraagt(/nog niet bevestigd|andere grens/); await grens(60);
  svc.cfg.dns = []; await vraagt(/pas je zelf je DNS aan/); svc.cfg.dns = DNS;
  nodes = [rij("n1", { size: "weg", monthly_cost: null }), rij("n2")]; await vraagt(/Niet van alles is de prijs/); nodes = [rij("n1"), rij("n2")];
  setSetting("plaats_aanbieders", JSON.stringify({ proef: "niet" })); await vraagt(/geen servers meer bij deze aanbieder/); setSetting("plaats_aanbieders", "");
  const stil = (soorten: object) => bewaar(OWNER_ID, { ...lees(OWNER_ID), soorten } as never); stil({ "cloud.groeien": { lijst: false, telefoon: false, computer: false } }); db.exec("DELETE FROM settings WHERE key = 'plaats_groei'"); await ronde(); assert.match((await voorstel()).reden, /niet van tevoren horen/); stil({});
  assert.deepEqual(taken(), []);
});

test("werd het intussen duurder, dan begint de dag opnieuw met een nieuw bericht", async () => {
  const nu = Date.now(); await aangekondigd(); prijs.midden = 15; oudePrijzen(); await ronde(nu + DAG + 60_000); assert.deepEqual(taken(), []);
  const v = await voorstel(); assert.equal(v.keus.bedrag, 15); assert.equal(v.vooraf.bedrag, 15); assert.equal(berichten().length, 2); assert.match(berichten()[1].tekst, /€ 7,00 per maand extra/);
});

test("hooguit één keer per 30 dagen, behalve als een server binnen 14 dagen vol is", async () => {
  const nu = Date.now(); await grens(60); await kies("vanzelf"); zet(svc, "plaats_werk", { fase: "klaar", sinds: nu - 5 * DAG, servers: [], vorige: [], weg: [], spawn: [] });
  meet(12, 0.5); await ronde(); assert.equal(berichten().length, 0, "er is nu niets te vragen"); assert.match((await voorstel()).reden, /net veranderd/); assert.equal((await voorstel()).vooraf, undefined);
  meet(6, 0.5); await ronde(); assert.ok((await voorstel()).vooraf, "over 10 dagen vol: dat kan niet wachten");
});

test("kan de aanbieder een formaat niet leveren, dan volgt het volgende binnen je grens, en daarna is het een vraag; zelf gestopt ook", async () => {
  const nu = Date.now(), mis = (extra: object) => zet(svc, "plaats_werk", { fase: "mislukt", sinds: Date.now() + 1000, vanzelf: true, groter: true, servers: [{ nodeId: null, size: "midden", kind: "data" }], vorige: [], weg: [], spawn: [], ...extra });
  await grens(60); await kies("vanzelf"); meet(12, 0.5);
  mis({ nietGemaakt: true }); await ronde(); assert.partialDeepStrictEqual(await voorstel(), { keus: { size: "ruim" }, niet: ["midden"], vooraf: { bedrag: 16 } });
  mis({ nietGemaakt: true, niet: ["midden"], servers: [{ nodeId: null, size: "ruim", kind: "data" }] }); await ronde(nu + DAG / 2); assert.partialDeepStrictEqual(await voorstel(), { keus: { size: "groot" }, reden: "De vorige keer lukte het niet. Daarom beslis jij." });
  mis({}); await ronde(nu + DAG / 2); assert.match((await voorstel()).reden, /vorige keer lukte/); mis({ fase: "gestopt", fout: ZELF_GESTOPT }); await ronde(nu + DAG / 2); assert.match((await voorstel()).reden, /stopte dit de vorige keer zelf/); assert.deepEqual(taken(), []);
});

test("na afloop staat het nieuwe bedrag in het bericht, en terugdraaien zet vanzelf weer op eerst vragen", async () => {
  await grens(60); await kies("vanzelf"); const oud = { nodeId: "n2", kind: "data", provider: "proef", naam: "Proef", region: "a", stad: "Aa", country: "NL", size: "klein", bedrag: 8, schijf: 60 }, een = { ...oud, nodeId: "n1" };
  zet(svc, "plaats_werk", { fase: "weg", sinds: Date.now(), begonnen: Date.now(), vanzelf: true, groter: true, alles: 24, bedrag: 24, servers: [een, { ...oud, nodeId: null, size: "midden", bedrag: 14, schijf: 100 }], vorige: [een, oud], weg: ["n2"], spawn: [], remove: [] });
  await profielRonde(svc); assert.equal(werk().fase, "klaar"); assert.deepEqual(JSON.parse(getSetting("plaats_gegroeid")!), { schijf: 100 });
  assert.match(db.prepare("SELECT tekst FROM meldingen WHERE soort = 'cloud.plaats' ORDER BY id DESC").pluck().get() as string, /Je hele cloud kost nu ongeveer € 24,00 per maand\. Terugdraaien kan nog 30 dagen/);
  nodes = [rij("n1"), rij("n3", { size: "midden", monthly_cost: 14 })]; setSetting("node_info", JSON.stringify({ n3: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: 100 } } }));
  setSetting("plaats_voorkeur", JSON.stringify({ profiel: "gewoon", uitval: 2, max: 60, zelf: true }));
  const r = await vraag("POST", "/api/cluster/profiel/terug"); assert.equal(r.code, 200, JSON.stringify(r.json)); assert.equal(leesGroei(svc).stand, "vraag"); assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).zelf, true, "de keuze bij Profiel deed dit niet");
});

test("zelf doorvoeren bij Profiel en vanzelf groeien zijn twee keuzes, die elkaar niet aan of uit zetten", async () => {
  const profiel = { profiel: "gewoon", uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 2, kracht: 0, ruimte: 0, kleiner: 0, max: 60 }, zelf = () => JSON.parse(getSetting("plaats_voorkeur")!).zelf, naast = async () => (await vraag("GET", `${PAD}/keuze`)).json.profiel;
  await grens(60); assert.equal(await naast(), null); assert.equal((await vraag("PUT", "/api/cluster/profiel", { ...profiel, zelf: true })).code, 200); assert.equal(leesGroei(svc).stand, "vraag"); assert.equal(await naast(), true);
  // Profiel aan, groeien niet: een volle server blijft een vraag.
  meet(12, 0.5); await ronde(); assert.equal((await voorstel()).vooraf, undefined); await ronde(Date.now() + 2 * DAG); assert.deepEqual(taken(), []);
  await kies("vanzelf"); assert.equal(zelf(), true); assert.equal((await vraag("PUT", "/api/cluster/profiel", { ...profiel, profiel: "veilig", zelf: false })).code, 200); assert.equal(leesGroei(svc).stand, "vanzelf", "een ander profiel laat dit staan"); assert.equal(await naast(), false);
  // Profiel uit, groeien aan: dan wordt een volle server wel vanzelf groter.
  await ronde(); assert.ok((await voorstel()).vooraf); await kies("uit"); assert.equal(zelf(), false);
});

test("kondigde Profiel al iets aan, dan komt er geen tweede aankondiging bij, en wacht groeien daar hooguit een dag langer op", async () => {
  const nu = Date.now(); await grens(60); meet(12, 0.5); zet(svc, "plaats_vooraf", { wat: "x", op: nu + DAG / 2 }); await kies("vanzelf");
  await ronde(nu); assert.equal(berichten().length, 0); assert.match((await voorstel()).reden, /binnenkort al aan je profiel/); assert.equal((await voorstel()).vooraf, undefined);
  await ronde(nu + 2 * DAG); assert.ok((await voorstel()).vooraf, "Profiel deed niets, dus nu wel"); assert.deepEqual(taken(), []);
});

test("terugdraaien van een verhuizing voor het profiel laat vanzelf groeien staan", async () => {
  await grens(60); await kies("vanzelf"); setSetting("plaats_voorkeur", JSON.stringify({ profiel: "gewoon", uitval: 2, max: 60, zelf: true }));
  const oud = { nodeId: "n2", kind: "data", provider: "proef", naam: "Proef", region: "a", stad: "Aa", country: "NL", size: "klein", bedrag: 8, schijf: 60 }, een = { ...oud, nodeId: "n1" };
  zet(svc, "plaats_werk", { fase: "klaar", sinds: Date.now(), begonnen: Date.now(), vanzelf: true, bedrag: 24, servers: [een, { ...oud, nodeId: null, size: "midden" }], vorige: [een, oud], weg: ["n2"], spawn: [], beleid: null, voorkeur: null });
  nodes = [rij("n1"), rij("n3", { size: "midden", monthly_cost: 14 })]; const r = await vraag("POST", "/api/cluster/profiel/terug"); assert.equal(r.code, 200, JSON.stringify(r.json));
  assert.equal(leesGroei(svc).stand, "vanzelf"); assert.equal(JSON.parse(getSetting("plaats_voorkeur")!).zelf, false);
});
