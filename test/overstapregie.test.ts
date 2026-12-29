/** De regie van de oefening met overstappen, met drie nagebootste aanbieders: langs welke plekken, wat hij mag kosten, zelf opslag maken, wat er misgaat, en dat alles weer weg is. */
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import type { ProviderAdapter } from "../src/cluster/adapters/types.js";
import type { ClusterConfig } from "../src/cluster/config.js";
import type { Melding } from "../src/cluster/oefening/soort.js";
import type { StandOverstap } from "../src/cluster/oefening/overstap.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-overstapregie-"));
process.env.DATA_DIR = path.join(tmp, "data"); delete process.env.CLUSTER_FAST;
const { db, getSetting, setSetting } = await import("../src/db.js"), { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js"), { keysFor } = await import("../src/cluster/config.js");
const { makeStore } = await import("../src/cluster/stores.js"), { deriveKey, openJson, sealJson } = await import("../src/cluster/crypto.js"), { registerAdapter } = await import("../src/cluster/adapters.js"), { openMsg, sealMsg } = await import("../src/cluster/transport.js");
const { beginOverstap, kan, overstap, overstapRonde, stopOverstap, uitslagenOverstap, volgendeOverstap } = await import("../src/cluster/oefening/overstap.js"), { beginOefening, zetGrens } = await import("../src/cluster/oefening/regie.js");
const { oefenBeurt } = await import("../src/cluster/backupronde.js");
const { VAK, PLEKVAK, verpak } = await import("../src/cluster/oefening/soort.js"), { tijdelijkeKosten } = await import("../src/cluster/tijdelijk.js"), { lees: leesBriefje } = await import("../src/cluster/opvolging.js");

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR, BEGIN = Date.UTC(2027, 0, 5, 9), master = crypto.randomBytes(32), kast = path.join(tmp, "kast");
interface Nep { cluster: string; nodeId: string; aanbieder: string; plek: string; size: string; userData: string; aan: boolean; opgevolgd?: boolean }
const servers = new Map<string, Nep>(), op = new Set<string>(); let teller = 0, stroom: string[] = [], wegFout = false, besteld: () => void = () => {};
// Elke tijdelijke server antwoordt op zijn clusterpoort, zolang hij aanstaat.
const net = http.createServer((q, r) => { const x = servers.get(q.url!.split("/")[1]), k = keysFor({ masterKey: hoofd() }).cluster; const l: Buffer[] = []; q.on("data", (b) => l.push(b)).on("end", () => { if (!x?.aan) return void q.socket.destroy(); openMsg(k, Buffer.concat(l)); r.end(sealMsg(k, { role: "leader", opgevolgd: x.opgevolgd, members: [] })); }); });
await new Promise<void>((r) => net.listen(0, "127.0.0.1", r)); const poort = (net.address() as AddressInfo).port;
const maakProvider = (id: string, kanUit = true) => ({
  name: id, country: () => "DE",
  create: async (s: any) => { besteld(); if (op.has(`${id}/${s.region}`)) throw new Error(`POST https://x → 409 {"error":{"code":"resource_unavailable"}}`); const nr = `${id}-${++teller}`; servers.set(nr, { ...s, aanbieder: id, plek: s.region, aan: true }); return { serverId: nr, ipv4: "192.0.2.1", clusterUrl: `http://127.0.0.1:${poort}/${nr}` }; },
  destroy: async (nr: string) => { if (wegFout) throw new Error("storing"); servers.delete(nr); }, list: async (c: string) => [...servers].filter(([, s]) => s.cluster === c && s.aanbieder === id).map(([serverId, s]) => ({ serverId, nodeId: s.nodeId })),
  ...(kanUit ? { power: async (nr: string, aan: boolean) => { stroom.push(`${id} ${aan ? "aan" : "uit"}`); servers.get(nr)!.aan = aan; } } : {}),
});
const s3 = fakeS3(), s3poort = await s3.listening, gemaakt = new Set<string>(); let maakFout: string | null = null;
const adapter = (id: string, prijs: number, plekken: string[], extra: Partial<ProviderAdapter> = {}, kanUit = true): ProviderAdapter => { const p = maakProvider(id, kanUit); return { id, name: id[0].toUpperCase() + id.slice(1), owner: "x", home: "DE", signupUrl: "", keyHelp: "", fields: [],
  servers: { regions: plekken.map((r) => ({ id: r, label: r, country: "DE", city: r[0].toUpperCase() + r.slice(1) })), create: () => p as never, fetchSizes: async () => [{ size: "mini", label: "", ramGb: 1, cpus: 1, monthly: 1 }, { size: "klein", label: "", ramGb: 2, cpus: 2, monthly: prijs }, { size: "groot", label: "", ramGb: 8, cpus: 4, monthly: prijs * 4 }] }, ...extra } as ProviderAdapter; };
const opslag = { regions: [], priceStep: { gb: 250, price: 5 }, maken: { velden: [], metServers: true, plekken: [{ id: "fra", label: "Frankfurt", country: "DE", endpoint: "" }],
  maak: async (_v: unknown, w: { naam: string; bucket: string }) => { if (maakFout) throw new Error(maakFout); gemaakt.add(w.naam); s3.buckets.set(w.bucket, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }); return { endpoint: `http://127.0.0.1:${s3poort}`, region: "fra", accessKey: "a", secretKey: "b" }; },
  weg: async (_v: unknown, w: { naam: string; bucket: string }) => { const er = gemaakt.delete(w.naam); s3.buckets.delete(w.bucket); return !er; } } } as unknown as ProviderAdapter["storage"];
for (const a of [adapter("alfa", 10, ["berlijn"], { storage: opslag }), adapter("beta", 4, ["bern", "bremen"]), adapter("gamma", 6, ["gent"]), adapter("delta", 30, ["delft"], {}, false)]) registerAdapter(a);
const ADAPTERS = new Map(["alfa", "beta", "gamma", "delta"].map((id) => [id, null]));

let leidt = true;
const winkel = makeStore({ name: "parijs", type: "fs", purpose: "replica", dir: kast });
const svc: any = {
  db, keys: { master }, stores: [winkel], timers: {} as Record<string, number>, raft: { isLeader: () => leidt }, self: { id: "n-1" }, policy: () => ({ drillEveryDays: 7, placement: [] }), nodes: () => [], getSetting, setSettingRaw: setSetting, opslagStil: () => false,
  provider: (id: string) => svc.adapters.get(id).servers.create({}), adapters: new Map<string, ProviderAdapter>(),
  cfg: { cluster: "slak", clusterPort: 7946, image: { ref: "ghcr.io/iemand/eigen-cloud:latest" }, providers: {}, get stores() { return svc.stores.map((s: any) => s.config); } },
  due: (n: string, ms: number) => { if ((svc.timers[n] ?? 0) + ms > Date.now()) return false; svc.timers[n] = Date.now(); return true; },
  event: (kind: string, message: string, level = "info", data?: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null),
};
const { getAdapter } = await import("../src/cluster/adapters.js"); for (const id of ADAPTERS.keys()) svc.adapters.set(id, getAdapter(id)!);
after(async () => { mock.timers.reset(); db.close(); net.close(); net.closeAllConnections(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
installReplication(db); setTerm(db, 1); setLease(db, BEGIN + 1000 * DAG); mock.timers.enable({ apis: ["Date"], now: BEGIN });
const later = (ms: number) => mock.timers.setTime(Date.now() + ms);
beforeEach(() => {
  mock.timers.setTime(BEGIN); leidt = true; wegFout = false; maakFout = null; besteld = () => {}; stroom = []; servers.clear(); op.clear(); gemaakt.clear(); s3.buckets.clear(); svc.timers = {}; svc.cfg.providers = { alfa: {}, beta: {}, gamma: {} };
  db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs; DELETE FROM prijslijsten"); for (const k of ["overstap", "overstap_later", "overstap_ooit", "oefening", "oefening_grens", "backup_ritme", "plaats_aanbieders", "cost_tijdelijk"]) setSetting(k, ""); fs.rmSync(kast, { recursive: true, force: true }); fs.mkdirSync(kast);
});

const nu = () => overstap(svc)!, hoofd = (s: Pick<StandOverstap, "id"> = nu()) => deriveKey(master, `oefening:${s.id}:sleutel`).toString("hex"), ronde = () => overstapRonde(svc);
const kluis = () => makeStore(nu().kluis ? openJson<any>(deriveKey(master, `oefening:${nu().id}:opslag`), Buffer.from(nu().kluis!, "base64"), "opslag") : { ...winkel.config, dir: path.join(kast, "oefening", nu().id) });
let tik = 1;
const zeg = (nr: number, m: Partial<Melding>) => kluis().put(VAK[PLEKVAK[nr]], verpak(hoofd(), PLEKVAK[nr], { at: tik++, stap: "starten", ...m } as Melding));
/** De proefcloud op deze plek legt zijn stand vast, zoals de echte leider doet. */
const stand = (nr: number) => { const x = nu().servers[nr]; return kluis().put("manifest.enc", sealJson(keysFor({ masterKey: hoofd() }).manifest!, { cluster: "overstap-slak", state: "awake", term: nr * 2 + 1, lastSeq: 1, updated: Date.now() + nr, leader: x.id, nodes: [{ id: x.id, kind: "data", status: "ready", clusterUrl: x.clusterUrl }], topology: [] }, "manifest")); };
const totOpslag = async () => { for (let i = 0; i < 200 && nu()?.fase === "opslag"; i++) { await ronde(); await new Promise((r) => setTimeout(r, 10)); } };
const klaar = async (nr: number, o: Partial<Melding> = {}) => { await stand(nr); await zeg(nr, { stap: "klaar", tel: nr * 10, proef: { hoort: nr * 4, er: nr * 4, vond: nr * 10 }, ...o }); await ronde(); };
const opgeruimd = async () => { for (let i = 0; i < 6 && nu(); i++) await ronde(); assert.equal(nu(), null); assert.equal(servers.size, 0); assert.equal(gemaakt.size, 0); assert.deepEqual(fs.readdirSync(kast, { recursive: true }).filter((f) => fs.statSync(path.join(kast, String(f))).isFile()), []); };
const meld = () => db.prepare("SELECT message, level FROM cluster_events WHERE kind = 'oefening' ORDER BY id DESC").get() as { message: string; level: string };
/** Van een nieuwe server op plek `nr` tot het einde van het slot op de vorige. */
async function slot(nr: number) { await ronde(); await zeg(nr - 1, { stap: "slot", slot: { na: 40_000, leidde: false } }); [...servers.values()][0].opgevolgd = true; await ronde(); await stand(nr); await zeg(nr, { stap: "klaar", tel: nr * 10 + 3, proef: { hoort: nr * 4, er: nr * 4, vond: nr * 10 } }); await ronde(); }

test("van begin tot eind: eigen opslag, drie aanbieders, de oude steeds op slot, en daarna is alles weg", async () => {
  const k = await kan(svc); assert.ok(!("waarom" in k)); assert.deepEqual(k.route.map((r) => `${r[0].provider}/${r[0].size}`), ["alfa/klein", "beta/klein", "gamma/klein"], "eerst waar de opslag komt, dan de goedkoopste; nooit te klein"); assert.equal(k.prijs, 0.09); assert.equal(k.uren, 7, "ook met steeds de duurste keus blijft het onder de grens"); assert.equal(k.opslag!.aanbieder, "alfa");
  assert.equal(volgendeOverstap(svc), 0); assert.equal(await beginOverstap(svc, false), null); assert.equal(await beginOverstap(svc, false), "bezig"); assert.equal(await beginOefening(svc, false), "bezig", "geen twee oefeningen tegelijk"); await totOpslag();
  const s = nu(); assert.equal(s.fase, "begin"); assert.match(s.nieuw!.naam, /^eigen-cloud-werk-[0-9a-f]{12}$/); assert.deepEqual([...gemaakt], [s.nieuw!.naam]); assert.ok(!getSetting("overstap")!.includes(hoofd()) && !getSetting("overstap")!.includes("secretKey"), "geen sleutels in de database");
  await ronde(); const [[, a]] = [...servers]; assert.equal(a.cluster, "overstap-slak"); assert.match(a.userData, /shutdown -P \+/); assert.match(a.userData, /eigen-tijdelijk\.service/); assert.doesNotMatch(a.userData, /ufw allow 443/);
  const cfg = openJson<ClusterConfig>(deriveKey(Buffer.from(/JOIN_TOKEN=(\S+)/.exec(a.userData)![1], "hex"), "bootstrap"), (await kluis().getBuffer(`bootstrap/${a.nodeId}.enc`))!, "bootstrap");
  assert.deepEqual([cfg.providers, cfg.dns, cfg.domain, cfg.masterKey, cfg.stores.length, cfg.bootstrapTerm, cfg.adminOverride, cfg.oefening], [{}, [], undefined, hoofd(), 1, 0, undefined, { rol: "overstap", nr: 0 }]); assert.notEqual(cfg.masterKey, master.toString("hex"));
  const b1 = (await leesBriefje([kluis()], keysFor({ masterKey: hoofd() }).manifest!)).laatste!; assert.equal(b1.node, a.nodeId);
  await klaar(0, { tel: 10 }); assert.equal(nu().fase, "uit"); await ronde(); assert.equal(nu().fase, "begin"); assert.deepEqual(stroom, ["alfa uit"]); assert.equal(nu().servers[0].tel, 10);
  later(5 * MIN); await ronde(); assert.equal(servers.size, 2); const b = [...servers.values()][1], cb = openJson<ClusterConfig>(deriveKey(Buffer.from(/JOIN_TOKEN=(\S+)/.exec(b.userData)![1], "hex"), "bootstrap"), (await kluis().getBuffer(`bootstrap/${b.nodeId}.enc`))!, "bootstrap");
  assert.deepEqual([b.aanbieder, cb.bootstrapTerm, cb.oudBewaren, cb.adminOverride, cb.oefening], ["beta", 2, true, { settings: {}, nietVanzelf: true }, { rol: "overstap", nr: 1 }], "zoals Beheer een echte cloud ergens anders laat verdergaan"); assert.ok((await leesBriefje([kluis()], keysFor({ masterKey: hoofd() }).manifest!)).laatste!.nr > b1.nr);
  await klaar(1); assert.equal(nu().fase, "slot"); await slot(1); assert.deepEqual(stroom, ["alfa uit", "alfa aan"]); assert.deepEqual([...servers.values()].map((x) => x.aanbieder), ["beta"]); assert.equal(nu().fase, "uit");
  // Zo kwam het ook in de laatste: beta staat uit, gamma gaat verder.
  await zeg(1, { stap: "klaar", tel: 20, proef: { hoort: 4, er: 4, vond: 10 } }); await ronde(); await ronde(); await klaar(2); assert.equal(uitslagenOverstap(svc).length, 0); await slot(2);
  const [u] = uitslagenOverstap(svc); assert.equal(u.ok, true, u.detail); assert.deepEqual(u.plekken.map((p) => [p.aanbieder, p.hoort, p.er, !!p.uit, p.slot?.na ?? null]), [["alfa", 0, 0, true, 40_000], ["beta", 4, 4, true, 40_000], ["gamma", 8, 8, false, null]]); assert.equal(u.opslag.plek, "Frankfurt (Alfa)"); assert.ok(u.kosten > 0 && u.kosten <= 0.05, String(u.kosten));
  await opgeruimd(); assert.match(meld().message, /en de opslag van de oefening met overstappen zijn weg/); assert.ok(tijdelijkeKosten(svc).length >= 3); assert.equal(volgendeOverstap(svc), u.at + 90 * DAG);
  // De volgende keer eerst langs wie het langst niet aan de beurt was; de opslag blijft de eerste.
  svc.cfg.providers.delta = {}; const n = await kan(svc); assert.deepEqual((n as any).route.map((r: any) => r[0].provider), ["alfa", "delta", "beta"]);
});

test("waar hij langs kan, en wat het mag kosten", async () => {
  svc.cfg.providers = { alfa: {} }; assert.deepEqual(await kan(svc), { waarom: "aanbieder" }, "één plek is niet genoeg");
  svc.cfg.providers = { beta: {} }; const een = await kan(svc) as any; assert.equal(een.opslag, null); assert.deepEqual(een.route.map((r: any) => r[0].region).sort(), ["bern", "bremen"], "met één aanbieder gaat hij naar een andere plek");
  svc.cfg.providers = { beta: {}, gamma: { api: "https://dienst" } }; assert.equal(((await kan(svc)) as any).route.length, 2, "een aanbieder die alles zelf regelt telt niet mee");
  setSetting("plaats_aanbieders", JSON.stringify({ alfa: "niet" })); svc.cfg.providers = { alfa: {}, beta: {}, gamma: {} }; const zonder = await kan(svc) as any; assert.equal(zonder.opslag, null); assert.deepEqual(zonder.route.map((r: any) => r[0].provider), ["beta", "gamma"], "wat de eigenaar uitsloot doet niet mee"); setSetting("plaats_aanbieders", "");
  // Samen met de oefening zonder je servers blijft het onder de grens.
  zetGrens(svc, 0.5); assert.ok(!("waarom" in await kan(svc))); svc.event("drill-buiten", "x", "info", [{ oefening: true, ok: true, kosten: 0.45 }]); const g = await kan(svc) as any; assert.equal(g.waarom, "grens"); assert.equal(await beginOverstap(svc, true), "grens"); zetGrens(svc, 1); assert.ok(!("waarom" in await kan(svc)));
  db.prepare("INSERT INTO cluster_jobs (id, type, status, params, state, created, updated) VALUES ('u', 'update', 'running', '{}', '{}', 1, 1)").run(); assert.equal(((await kan(svc)) as any).waarom, "bezig");
  db.exec("DELETE FROM cluster_jobs"); svc.stores = []; svc.cfg.providers = { beta: {}, gamma: {} }; assert.deepEqual(await kan(svc), { waarom: "opslag" }); svc.stores = [winkel];
});

test("lukt opslag maken niet, dan gaat de rest door in een tijdelijke map, en de uitslag blijft eerlijk", async () => {
  svc.cfg.providers = { alfa: {}, gamma: {} }; maakFout = "De aanbieder weigert deze sleutel."; const log = mock.method(console, "error", () => {}); assert.equal(await beginOverstap(svc, true), null); await totOpslag(); log.mock.restore();
  assert.equal(nu().map!.via, "parijs"); assert.equal(nu().nieuw!.poging, 3); await ronde(); assert.equal(servers.size, 1); await klaar(0, { tel: 5 }); await ronde(); await ronde(); await klaar(1); await slot(1);
  const [u] = uitslagenOverstap(svc); assert.deepEqual([u.ok, u.stap, u.opslag.fout], [false, "opslag", "De aanbieder weigert deze sleutel."]); assert.equal(u.plekken[1].er, 4); assert.match(db.prepare("SELECT message FROM cluster_events WHERE kind = 'oefening-overstap'").pluck().get() as string, /lukte het maken van opslag niet: De aanbieder weigert deze sleutel\. De rest lukte wel$/);
  await opgeruimd(); assert.equal(volgendeOverstap(svc), u.at + DAG);
});

test("wat er misgaat komt in de uitslag, en alles gaat altijd weg", async () => {
  svc.cfg.providers = { beta: {}, gamma: {} }; const fout = async (m: RegExp, stap: string) => { const [u] = uitslagenOverstap(svc); assert.match(u.detail, m); assert.equal(u.stap, stap); await opgeruimd(); later(UUR); };
  const totEerste = async () => { assert.equal(await beginOverstap(svc, true), null); await ronde(); await ronde(); }, totTweede = async () => { await totEerste(); await klaar(0, { tel: 10 }); await ronde(); await ronde(); };
  // Er is even geen server over: dan op een andere plek van dezelfde aanbieder. Is er nergens een, dan stopt hij.
  op.add("beta/bern"); await totEerste(); await ronde(); assert.deepEqual([...servers.values()].map((x) => x.plek), ["bremen"]); stopOverstap(svc); await opgeruimd(); op.add("beta/bremen"); await totEerste(); for (let i = 0; i < 6; i++) await ronde(); await fout(/nu geen server over/, "server"); op.clear();
  besteld = () => { throw new Error("quota"); }; await totEerste(); await ronde(); later(16 * MIN); await fout(/maakte geen server: quota/, "server"); besteld = () => {};
  await totEerste(); later(31 * MIN); await ronde(); await fout(/kwam niet op gang/, "server");
  await totEerste(); await zeg(0, { stap: "starten" }); await ronde(); later(11 * MIN); await ronde(); await fout(/liet niets meer horen/, "starten");
  await totEerste(); await zeg(0, { stap: "mis", bij: "nakijken", fout: "een notitie opslaan geeft 500" }); await ronde(); await fout(/een notitie opslaan geeft 500/, "gegevens");
  // Op de volgende plek ontbreekt iets, of een wijziging die bevestigd was.
  await totTweede(); await klaar(1, { proef: { hoort: 4, er: 3, vond: 10 } }); await fout(/3 van de 4 dingen/, "gegevens"); await totTweede(); await klaar(1, { proef: { hoort: 4, er: 4, vond: 7 } }); await fout(/ontbraken 3 bevestigde wijzigingen/, "gegevens");
  // De oude gaat niet op slot, of hij zegt het alleen maar.
  await totTweede(); await klaar(1); await ronde(); for (let i = 0; i < 4 && nu().fase === "slot"; i++) { later(4 * MIN); await zeg(0, { stap: "terug" }); await ronde(); } await fout(/ging niet op slot/, "slot");
  await totTweede(); await klaar(1); await ronde(); await zeg(0, { stap: "slot", slot: { na: 1, leidde: true } }); for (let i = 0; i < 5 && nu().fase === "slot"; i++) { await zeg(1, { stap: "klaar", tel: 20 + i }); await ronde(); later(4 * MIN); } await fout(/ging de nieuwe .* niet goed verder/, "slot");
  await totTweede(); await klaar(1); await ronde(); await zeg(0, { stap: "mis", bij: "terug", fout: "de oude cloud nam na het slot nog iets aan" }); await ronde(); await fout(/nam na het slot nog iets aan/, "slot");
  await totEerste(); later(9 * UUR); await ronde(); await fout(/duurde langer dan 8 uur/, "tijd");
});

test("een aanbieder die geen server uit kan zetten, de leiding wisselt, de eigenaar stopt hem, en opruimen houdt vol", async () => {
  // Zonder uitzetten blijft de oude aanstaan, en ook dan moet hij op slot.
  svc.cfg.providers = { delta: {}, gamma: {} }; setSetting("oefening_grens", "2"); assert.equal(await beginOverstap(svc, false), null); nu().route; const wissel = nu(); wissel.route.reverse(); if (wissel.route[0][0].provider !== "delta") wissel.route.reverse(); setSetting("overstap", JSON.stringify(wissel));
  await ronde(); await ronde(); await klaar(0, { tel: 2 }); await ronde(); assert.deepEqual([nu().fase, nu().nr, stroom.length], ["begin", 1, 0]); await ronde(); await klaar(1); await slot(1); assert.equal(uitslagenOverstap(svc)[0].ok, true); assert.equal(uitslagenOverstap(svc)[0].plekken[0].uit, undefined); await opgeruimd();
  // Tijdens het bestellen viel de leider weg: de server komt er later alsnog en wordt gevonden op naam. Je eigen servers en die van de andere oefening blijven staan.
  svc.cfg.providers = { beta: {}, gamma: {} }; await beginOverstap(svc, false); await ronde(); const s = nu(); setSetting("overstap", JSON.stringify({ ...s, servers: [{ ...s.route[0][0], besteld: Date.now() }] })); await ronde(); assert.match(uitslagenOverstap(svc)[0].detail, /onderbroken/);
  const los = (cluster: string): Nep => ({ cluster, nodeId: "n-9", aanbieder: "beta", plek: "bern", size: "s", userData: "", aan: true }); servers.set("laat", los("overstap-slak")).set("echt", los("slak")).set("ander", los("oefening-slak")); await ronde(); assert.deepEqual([...servers.keys()], ["echt", "ander"]); assert.ok(nu()); later(16 * MIN); await ronde(); await ronde(); assert.equal(nu(), null); servers.clear();
  // Wie niet leidt doet niets.
  await beginOverstap(svc, false); leidt = false; const log = mock.method(console, "error", () => {}); besteld = () => { throw new Error("x"); }; await ronde(); await ronde(); assert.equal(uitslagenOverstap(svc).length, 2); leidt = true; besteld = () => {}; setSetting("overstap", "");
  // Stoppen is geen uitslag, en hij begint niet meteen opnieuw. Lukt opruimen niet, dan één waarschuwing en blijven proberen.
  svc.cfg.providers = { alfa: {}, gamma: {} }; await beginOverstap(svc, false); await totOpslag(); await ronde(); assert.equal(servers.size, 1); assert.ok(stopOverstap(svc)); assert.ok(!stopOverstap(svc)); wegFout = true; await ronde(); assert.equal(servers.size, 1); later(31 * MIN); await ronde(); await ronde();
  assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_events WHERE kind = 'oefening' AND level = 'error'").pluck().get(), 1); assert.match(meld().message, /bij Alfa, Gamma is nog niet weg/); wegFout = false; log.mock.restore(); await opgeruimd(); assert.equal(uitslagenOverstap(svc).length, 2); assert.ok(volgendeOverstap(svc)! > Date.now() + 80 * DAG);
  // Gestopt terwijl de opslag nog gemaakt wordt: ook die gaat weg. En wat na een storing toch bleef staan, vindt een latere ronde.
  await beginOverstap(svc, false); await ronde(); stopOverstap(svc); await new Promise((r) => setTimeout(r, 100)); await opgeruimd(); servers.set("vergeten", los("overstap-slak")); servers.get("vergeten")!.aanbieder = "gamma"; gemaakt.add(JSON.parse(getSetting("overstap_ooit")!).nieuw.naam); later(7 * UUR); await ronde(); assert.deepEqual([servers.size, gemaakt.size], [0, 0]);
  // De aanbieder is losgekoppeld: je cloud kan er niet meer bij en zegt dat.
  await beginOverstap(svc, false); await totOpslag(); await ronde(); svc.cfg.providers = { beta: {} }; stopOverstap(svc); await ronde(); assert.equal(nu(), null); assert.equal(meld().level, "error"); assert.match(meld().message, /koppeling met Alfa, Gamma is weg/);
});

test("vanzelf: staat de oefening zonder je servers binnen een dag gepland, dan wacht deze daarop; kan die niet beginnen, dan gaat deze door", async () => {
  // Gisteren mislukt, dus vandaag probeert je cloud hem opnieuw.
  svc.event("drill-buiten", "mislukt", "error", [{ store: "parijs", stand: "mis", oefening: { id: "x" }, kosten: 0.04 }]); later(2 * UUR);
  await oefenBeurt(svc, Date.now()); assert.equal(nu(), null, "hij wacht"); assert.equal(getSetting("oefening") || null, null);
  // Net begonnen, of net op een andere plek verder: eerst een volledige test van de back-up hier.
  later(23 * UUR); await oefenBeurt(svc, Date.now()); assert.equal(nu(), null, "er is hier nog geen geslaagde volledige test");
  svc.event("drill", "gelukt", "info", { files: 3 }); svc.cfg.opvolging = Date.now() + 1; await oefenBeurt(svc, Date.now()); assert.equal(nu(), null, "die test was nog van de vorige plek");
  svc.cfg.opvolging = undefined; await oefenBeurt(svc, Date.now()); assert.equal(getSetting("oefening") || null, null, "die kan hier niet beginnen"); assert.equal(nu()?.vanzelf, true);
  stopOverstap(svc); await opgeruimd();
});
