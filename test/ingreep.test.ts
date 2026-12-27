/** Ingrepen aan een server: alleen met een vangnet, de oude schijf blijft bewaard, en voorgoed weggooien alleen na een ja. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeServers } from "./helpers/fake-servers.js";
import { SCW, fakeScaleway } from "./helpers/fake-scaleway.js";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-ingreep-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js"), k = await import("../src/onderhoud/keuze.js");
const { ingreepRonde, magVervangen, opVerzoek, schoonmaken, vangnet } = await import("../src/onderhoud/ingreep.js");
const { UpCloudProvider } = await import("../src/cluster/adapters/upcloud.js"), { ScalewayProvider, kopieNaam } = await import("../src/cluster/adapters/scaleway.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const UUR = 36e5;

function nep() {
  const kwijt: string[] = [], inst: Record<string, string> = {}, weg: string[] = [], herstart: string[] = [], los: string[] = [], contact: Record<string, number> = { fra: Date.now(), hel: Date.now() };
  const rij = (id: string, kind: string, provider: string) => ({ id, kind, provider, region: null, status: "ready", server_id: `s-${id}`, ipv4: `10.0.0.${id.length}`, created: 0 });
  const nodes = [rij("ams", "data", "scaleway"), rij("fra", "data", "upcloud"), rij("hel", "witness", "hetzner")];
  const prov: any = { rebuild: async () => "", destroyKeepDisk: async () => {}, looseDisks: async () => los, deleteDisk: async (s: string) => { weg.push(s); los.splice(0); }, restart: async (s: string) => { herstart.push(s); } };
  db.exec("DELETE FROM cluster_jobs");
  const svc: any = {
    db, self: { id: "ams" }, cfg: { cluster: "c", domain: "proef.nl", providers: { scaleway: {}, upcloud: {} } }, stores: [{ name: "o" }], storeProgress: new Map([["o", 1e9]]), lastSnapshotAt: Date.now(),
    kwijt: () => kwijt, ontbreekt: () => 0, getSetting: (x: string) => inst[x], setSettingRaw: (x: string, v: string) => { inst[x] = v; }, event() {}, provider: () => prov, policy: () => ({ placement: [{ provider: "upcloud", region: "de-fra1", size: "x", country: "DE" }] }),
    nodes: (w: string) => nodes.filter((n) => !/kind = 'data'/.test(w) || n.kind === "data"),
    raft: { isLeader: () => true, status: () => ({ leaderSince: 1 }), transferTo: async (id: string) => { svc.self.id = id; }, peers: { get: (id: string) => ({ lastContact: contact[id], ackSeq: 1e9 }) } },
  };
  const zet = (w: Parameters<typeof k.nieuweKeuzes>[1]) => k.bewaar(svc, w, k.nieuweKeuzes(svc, w));
  return { svc, kwijt, inst, weg, los, herstart, contact, nodes, prov, zet };
}
const jobs = () => db.prepare("SELECT type, params FROM cluster_jobs ORDER BY created, rowid").all().map((j: any) => ({ type: j.type, ...JSON.parse(j.params) }));
const dns = async () => ["10.0.0.3"];

test("vangnet: iedereen doet mee, alles staat in de opslag, en er is een verse back-up", async () => {
  const n = nep(); assert.equal(await vangnet(n.svc, "fra"), null);
  n.contact.fra = 1; assert.equal(await vangnet(n.svc, "fra"), null, "om wie het gaat mag stil zijn"); n.contact.hel = 1; assert.match((await vangnet(n.svc, "fra"))!, /andere server/); n.contact.hel = Date.now();
  n.svc.storeProgress.set("o", -5000); assert.match((await vangnet(n.svc, "fra"))!, /opslag/); n.svc.storeProgress.set("o", 1e9);
  n.svc.lastSnapshotAt = Date.now() - 7 * UUR; assert.match((await vangnet(n.svc, "fra"))!, /back-up/); assert.deepEqual(jobs().map((j) => j.type), ["snapshot"]);
  db.exec("UPDATE cluster_jobs SET status = 'failed'"); await vangnet(n.svc, "fra"); assert.equal(jobs().length, 1, "mislukt de back-up, dan niet meteen weer");
});

test("vervangen: met vangnet vanzelf; lukt dat uren niet, of blijft de schijf niet bewaard, dan beslist de eigenaar", async () => {
  const n = nep(), fra = n.nodes[1] as any, nu = Date.now(); n.contact.fra = 1;
  assert.equal(await magVervangen(n.svc, fra, "Parijs"), true);
  n.contact.hel = 1; assert.equal(await magVervangen(n.svc, fra, "Parijs", nu), false); assert.equal(k.vragen(n.svc).length, 0, "eerst even wachten");
  assert.equal(await magVervangen(n.svc, fra, "Parijs", nu + 3 * UUR), false); assert.match(k.vragen(n.svc)[0].tekst, /Let op: een andere server/);
  assert.equal(await magVervangen(n.svc, fra, "Parijs", nu + 300 * UUR), false, "geen antwoord is dan geen ja");
  k.antwoord(n.svc, "vervangen:fra:s-fra", true); assert.equal(await magVervangen(n.svc, fra, "Parijs", nu + 300 * UUR), true);
  const m = nep(); delete m.prov.destroyKeepDisk; assert.equal(await magVervangen(m.svc, m.nodes[1] as any, "Parijs"), false); assert.match(k.vragen(m.svc)[0].tekst, /niet bewaard/);
});

test("een schone schijf: pas als de DNS klopt en er geen oude meer ligt, en vanzelf na een etmaal vol", async () => {
  const n = nep(), fra = n.nodes[1] as any;
  assert.match((await schoonmaken(n.svc, fra, "Vol.", async () => ["1.2.3.4"])).niet!, /DNS/); n.los.push("d1"); assert.match((await schoonmaken(n.svc, fra, "Vol.", dns)).niet!, /oude schijf/); n.los.splice(0);
  // De hoofdcloud zelf: alleen als de reserve alles heeft en bezoekers die kunnen vinden.
  const ams = n.nodes[0] as any, zelf = (mist?: number, waar = dns, kwijt = 0) => schoonmaken(n.svc, ams, "Oud.", waar, undefined, async () => ({ mist, kwijt })); ams.ipv4 = "10.0.0.9";
  assert.match((await zelf(900)).niet!, /nog 900/); assert.match((await zelf()).niet!, /antwoordt nu niet/); assert.match((await zelf(0, async () => ["10.0.0.9"])).niet!, /reserve/); assert.equal(jobs().length, 0);
  assert.deepEqual(await zelf(54, dns, 54), { begonnen: true }, "wat nergens is houdt het niet tegen"); assert.deepEqual(jobs(), [{ type: "move", nodeId: "ams", kind: "data", zelfde: true }]); db.exec("DELETE FROM cluster_jobs"); ams.ipv4 = "10.0.0.3";
  n.zet({ stand: "ingrepen" }); assert.deepEqual(await schoonmaken(n.svc, fra, "Vol.", dns), { vraag: true }); assert.equal(jobs().length, 0);
  n.zet({ stand: "regel" }); n.inst.node_info = JSON.stringify({ fra: { version: "1", ruimte: { totaal: 100, vrij: 5 } } });
  const nu = Date.now(); await ingreepRonde(n.svc, nu, dns); assert.equal(jobs().length, 0);
  n.contact.fra = n.contact.hel = n.svc.lastSnapshotAt = nu + 25 * UUR; await ingreepRonde(n.svc, nu + 25 * UUR, dns); assert.deepEqual(jobs(), [{ type: "move", nodeId: "fra", kind: "data", zelfde: true }]);
});

test("een oude schijf gaat alleen weg na een ja, en alleen als twee servers alles hebben", async () => {
  const n = nep(); n.los.push("d1"); n.svc.cfg.providers = { upcloud: {} };
  const nu = Date.now(); await ingreepRonde(n.svc, nu); await ingreepRonde(n.svc, nu + 500 * UUR); assert.deepEqual(n.weg, []);
  const q = k.vragen(n.svc)[0]; assert.match(q.titel, /Upcloud weggooien/); assert.equal(k.wachttijd(n.svc, q), 0); k.antwoord(n.svc, q.id, true);
  const info = { mist: 0, kwijt: 0, aan: 1 as number | undefined }, ronde = (nu?: number) => ingreepRonde(n.svc, nu, undefined, async () => info);
  n.contact.fra = 1; await ronde(); assert.deepEqual(n.weg, [], "de reserve doet niet mee"); n.contact.fra = Date.now();
  n.kwijt.push("mail/x"); await ronde(); assert.deepEqual(n.weg, [], "er is iets kwijt dat er nog op kan staan"); n.kwijt.splice(0);
  info.mist = 7; await ronde(); assert.deepEqual([n.weg, n.herstart], [[], []], "de andere server haalt nog bestanden op"); info.mist = 0;
  // De server die ervoor in de plaats kwam start één keer opnieuw; leidt hij, dan neemt de andere het eerst over.
  n.svc.self.id = "fra"; n.contact.ams = Date.now(); await ronde(); assert.deepEqual([n.svc.self.id, n.herstart, n.weg], ["ams", [], []]);
  await ronde(); assert.deepEqual([n.herstart, n.weg], [["s-fra"], []]); await ronde(); assert.deepEqual([n.herstart, n.weg], [["s-fra"], []], "hij is nog niet terug, en start niet nog eens");
  info.aan = Date.now() + 60_000; await ronde(); assert.deepEqual(n.weg, ["d1"]); assert.deepEqual(k.vragen(n.svc), []);
});

test("twee oude schijven bij verschillende aanbieders: de servers starten na elkaar opnieuw, nooit tegelijk", async () => {
  const n = nep(); n.los.push("d1"); n.svc.self.id = "fra"; n.contact.ams = Date.now(); let over = 0; const geef = n.svc.raft.transferTo; n.svc.raft.transferTo = async (id: string) => { over++; await geef(id); };
  await ingreepRonde(n.svc); for (const q of k.vragen(n.svc)) k.antwoord(n.svc, q.id, true);
  const aan: Record<string, number> = { ams: 1, fra: 1 }, ronde = () => ingreepRonde(n.svc, undefined, undefined, async (_s, x) => ({ mist: 0, kwijt: 0, aan: aan[x.id] }));
  await ronde(); assert.deepEqual([n.herstart, over], [["s-ams"], 0], "de leider blijft leiden zolang de ander opnieuw start");
  aan.ams = Date.now() + 60_000; n.prov.deleteDisk = async (s: string) => { n.weg.push(s); };
  await ronde(); assert.deepEqual([n.herstart, over, n.svc.self.id, n.weg], [["s-ams"], 1, "ams", ["d1"]]);
  await ronde(); assert.deepEqual([n.herstart, over], [["s-ams", "s-fra"], 1]);
});

test("op verzoek van GitHub: alleen als het nodig is, en volgens de keuze van de eigenaar", async () => {
  const n = nep(); assert.match((await opVerzoek(n.svc, "reserve-herstarten")).niet!, /niet nodig/); assert.match((await opVerzoek(n.svc, "reserve-vervangen")).niet!, /niet nodig/); assert.deepEqual(n.herstart, []);
  n.contact.fra = 1; n.zet({ stand: "alles" }); assert.deepEqual(await opVerzoek(n.svc, "reserve-herstarten"), { vraag: true }); assert.deepEqual(await opVerzoek(n.svc, "reserve-vervangen"), { vraag: true }); assert.deepEqual(n.herstart, []);
  n.zet({ stand: "regel" }); assert.deepEqual(await opVerzoek(n.svc, "reserve-herstarten"), { begonnen: true }); assert.deepEqual(n.herstart, ["s-fra"]);
  assert.deepEqual(await opVerzoek(n.svc, "reserve-vervangen"), { begonnen: true }); assert.equal(jobs()[0].bewaar, true); assert.match((await opVerzoek(n.svc, "reserve-vervangen")).niet!, /bezig/);
  // Het verzoek voor de hoofdcloud komt nog eens aan bij de reserve die net de leiding kreeg: die krijgt niet ook een schone schijf.
  assert.deepEqual(await opVerzoek(n.svc, "hoofd-schone-schijf"), { begonnen: true }); assert.equal(jobs().length, 1);
});

test("de aanbieders: server weg, schijf bewaard, en pas later weg", async (t) => {
  const upc = fakeServers("tok"), scw = fakeScaleway();
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`; process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await upc.close(); await scw.close(); delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_SCW_API; });
  const s = { cluster: "c", nodeId: "n1", kind: "data" as const, userData: "x" };
  for (const [p, region, size] of [[new UpCloudProvider({ token: "tok", disk: "50" }), "de-fra1", "1xCPU-2GB"], [new ScalewayProvider({ secretKey: SCW.secretKey, projectId: "proj-1", disk: "25" }), "nl-ams-1", "DEV1-L"]] as const) {
    const i = await p.create({ ...s, region, size }); assert.deepEqual(await p.looseDisks("c oude schijf"), []);
    await p.destroyKeepDisk(i.serverId, "c oude schijf"); await p.destroyKeepDisk(i.serverId, "c oude schijf"); assert.deepEqual(await p.list("c"), []);
    const [los, ...meer] = await p.looseDisks("c oude schijf"); assert.ok(los); assert.equal(meer.length, 0); await p.deleteDisk(los); assert.deepEqual(await p.looseDisks("c oude schijf"), []);
  }
  // Een kopie van de schijf: alleen die van de eigen vervangen servers.
  const p = new ScalewayProvider({ secretKey: SCW.secretKey, projectId: "proj-1", disk: "25" }), i = await p.create({ ...s, region: "nl-ams-1", size: "DEV1-L" });
  await p.bewaarSchijven(i.serverId, kopieNaam("n-oud"), 1); await p.bewaarSchijven(i.serverId, kopieNaam("n-ander"), 1);
  const kopieen = await p.oudeKopieen(["n-oud"]); assert.equal(kopieen.length, 1); assert.match(kopieen[0], /^nl-ams-1\/.+\/kopie$/);
  await p.deleteDisk(kopieen[0]); assert.deepEqual(await p.oudeKopieen(["n-oud"]), []); assert.equal((await p.oudeKopieen(["n-ander"])).length, 1);
  assert.equal(new Set((await p.list("c")).map((x) => x.serverId.split("/")[1])).size, 1, "de server zelf blijft"); // de nabootsing geeft hem in elke zone
});
