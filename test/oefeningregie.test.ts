/** De regie van een oefening zonder je servers, met een nagebootste aanbieder: wanneer hij begint, wat hij mag kosten, wat er misgaat, en dat alles altijd weer weg is. */
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-regie-"));
process.env.DATA_DIR = path.join(tmp, "data"); delete process.env.CLUSTER_FAST;
const { db, getSetting, setSetting } = await import("../src/db.js"), { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeStore } = await import("../src/cluster/stores.js"), { deriveKey, openJson } = await import("../src/cluster/crypto.js"), { userData } = await import("../src/cluster/cloudinit.js");
const { beginOefening, grens, kan, oefening, oefenRonde, stopOefening, volgendeKeer, zetGrens } = await import("../src/cluster/oefening/regie.js"), { VAK, verpak } = await import("../src/cluster/oefening/soort.js");
const { leesUitslag } = await import("../src/zekerheid/backuptests.js");
import type { Lid, Melding } from "../src/cluster/oefening/soort.js";

const UUR = 3600e3, DAG = 24 * UUR, BEGIN = Date.UTC(2027, 0, 5, 9), master = crypto.randomBytes(32), kast = path.join(tmp, "kast");
const winkel = makeStore({ name: "parijs", type: "fs", purpose: "replica", dir: kast }), tweede = makeStore({ name: "helsinki", type: "fs", purpose: "backup", dir: path.join(tmp, "kast2") });
let leidt = true, servers = new Map<string, { cluster: string; nodeId: string; userData: string }>(), bestel: () => void = () => {}, wegFout = false, prijs: number | null = 10, plekken: object[] = [];
const provider = {
  name: "wolk", country: () => "DE",
  create: async (s: any) => { bestel(); const id = `srv-${servers.size + 1}-${s.nodeId}`; servers.set(id, s); return { serverId: id, ipv4: `192.0.2.${servers.size}` }; },
  destroy: async (id: string) => { if (wegFout) throw new Error("storing"); servers.delete(id); },
  list: async (cluster: string) => [...servers].filter(([, s]) => s.cluster === cluster).map(([serverId, s]) => ({ serverId, nodeId: s.nodeId })),
};
const svc: any = {
  db, keys: { master, db: deriveKey(master, "db"), blobs: deriveKey(master, "blobs") }, stores: [winkel, tweede], storeProgress: new Map([["parijs", 100], ["helsinki", 100]]), timers: {} as Record<string, number>, raft: { isLeader: () => leidt }, self: { id: "n-1" }, verdeling: null,
  policy: () => ({ drillEveryDays: 7, placement: plekken }), nodes: () => [{ id: "n-1", kind: "data", provider: "hier", region: "x", size: "s" }], getSetting, setSettingRaw: setSetting, opslagStil: () => false, provider: () => provider,
  cfg: { cluster: "slak", clusterPort: 7946, image: { ref: "ghcr.io/iemand/eigen-cloud:latest" }, providers: { wolk: {}, hier: {} }, get stores() { return svc.stores.map((s: any) => s.config); } },
  bootstrapKey: (token: string) => deriveKey(Buffer.from(token, "hex"), "bootstrap"), due: (n: string, ms: number) => { if ((svc.timers[n] ?? 0) + ms > Date.now()) return false; svc.timers[n] = Date.now(); return true; },
  event: (kind: string, message: string, level = "info", data?: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null),
};
after(() => { mock.timers.reset(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
installReplication(db); setTerm(db, 1); setLease(db, BEGIN + 1000 * DAG);
db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, 'f', 'files/x', 1, 'x', 0, 1, 1)").run();
mock.timers.enable({ apis: ["Date"], now: BEGIN });

const proef = (store: string, ok = true) => svc.event("drill", "x", ok ? "info" : "error", [{ store, ok, stand: ok ? "goed" : "mis", durationMs: 1 }]);
const later = (ms: number) => mock.timers.setTime(Date.now() + ms);
beforeEach(() => {
  mock.timers.setTime(BEGIN); leidt = true; wegFout = false; prijs = 10; bestel = () => {}; servers = new Map(); svc.timers = {}; plekken = [{ provider: "wolk", region: "fra", size: "s", country: "DE" }];
  db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs"); for (const k of ["oefening", "oefening_grens", "oefening_later", "oefening_ooit", "oefening_rest", "backup_ritme"]) setSetting(k, "");
  setSetting("cost_servers", JSON.stringify({ "wolk/fra/s": prijs, "wolk/s": prijs })); fs.rmSync(kast, { recursive: true, force: true }); fs.mkdirSync(kast);
  proef("parijs"); proef("helsinki", false);
});
const uitslagen = () => db.prepare("SELECT id, ts, kind, level, message, data FROM cluster_events WHERE kind = 'drill-buiten' ORDER BY id").all() as any[];
const map = () => path.join(kast, "oefening", oefening(svc)!.id), hoofd = () => deriveKey(master, `oefening:${oefening(svc)!.id}:sleutel`).toString("hex");
let tik = 1;
const zeg = (wie: "eerste" | "reserve", m: Partial<Melding>) => { const f = path.join(map(), VAK[wie]); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, verpak(hoofd(), wie, { at: tik++, stap: "database", ...m } as Melding)); };
const ronde = () => oefenRonde(svc);
const terug = { stap: "klaar" as const, seq: 120, lastTs: BEGIN, inhoud: { mails: 3, afspraken: 0, fotos: 0, bestanden: 1 }, blobs: { total: 4, checked: 4, missing: 0, damaged: 0, archief: 0, bytes: 10 }, duur: { database: 1000, bestanden: 2000, starten: 3000 } };
/** Tot en met het punt waarop de reserve alles heeft. */
async function totReserve() { assert.equal(await beginOefening(svc, false), null); await ronde(); await ronde(); zeg("eerste", terug); later(20 * 60_000); await ronde(); await ronde(); await ronde(); zeg("reserve", { stap: "bij" }); zeg("eerste", { ...terug, tel: 41 }); await ronde(); assert.equal(oefening(svc)!.fase, "uitval"); }
const opgeruimd = async () => { for (let i = 0; i < 4 && oefening(svc); i++) await ronde(); assert.equal(oefening(svc), null); assert.equal(servers.size, 0); assert.deepEqual(fs.existsSync(path.join(kast, "oefening")) ? fs.readdirSync(path.join(kast, "oefening"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()) : [], []); };

test("van begin tot eind: elke server krijgt alleen wat hij nodig heeft, en daarna is alles weg", async () => {
  const k = await kan(svc); assert.ok(!("waarom" in k)); assert.equal((k as any).bron.name, "parijs", "alleen een back-up waarvan de volledige proef gelukt is"); assert.equal((k as any).prijs, 0.06);
  assert.equal(await beginOefening(svc, false), null); assert.equal(await beginOefening(svc, false), "bezig"); assert.equal((await ronde(), servers.size), 1);
  const s = oefening(svc)!, [[, a]] = [...servers]; assert.equal(a.cluster, "oefening-slak"); assert.ok(!JSON.stringify(s).includes(hoofd()) && !getSetting("oefening")!.includes(master.toString("hex")), "geen sleutels in de database");
  // Het opstartscript: geen webserver, alleen de poort voor de andere server, en hij zet zichzelf uit.
  assert.match(a.userData, /shutdown -P \+/); assert.match(a.userData, /ufw allow 7946\/tcp/); assert.doesNotMatch(a.userData, /ufw allow 443|eigen-caddy$|enable --now eigen-update\.path/m); assert.equal(spawnSync("bash", ["-n"], { input: a.userData }).status, 0);
  await ronde();
  const token = /JOIN_TOKEN=(\S+)/.exec(a.userData)![1], cfg = openJson<any>(svc.bootstrapKey(token), fs.readFileSync(path.join(map(), "start", `${s.eerste.id}.enc`)), "bootstrap");
  assert.deepEqual([cfg.providers, cfg.dns, cfg.domain, cfg.stores.length, cfg.bootstrapLeader], [{}, [], undefined, 1, true]); assert.notEqual(cfg.masterKey, master.toString("hex")); assert.equal(cfg.oefening.haal.bron.name, "parijs"); assert.ok(cfg.stores[0].dir.endsWith(`oefening/${s.id}`));
  zeg("eerste", { stap: "bestanden", gedaan: 2, van: 4 }); later(60_000); await ronde(); assert.deepEqual([oefening(svc)!.stap, oefening(svc)!.gedaan, oefening(svc)!.van], ["bestanden", 2, 4]); assert.ok(!fs.existsSync(path.join(map(), "start", `${s.eerste.id}.enc`)), "zijn gegevens blijven niet staan");
  zeg("eerste", terug); later(10 * 60_000); await ronde(); assert.equal(servers.size, 1); await ronde(); assert.equal(servers.size, 2); await ronde();
  const leden = openJson<Lid[]>(deriveKey(Buffer.from(hoofd(), "hex"), "oefening"), fs.readFileSync(path.join(map(), VAK.leden)), "leden"); assert.deepEqual(leden.map((l) => [l.kind, l.clusterUrl]), [["data", "http://192.0.2.2:7946"], ["witness", "http://192.0.2.2:7946/getuige"]]);
  zeg("eerste", { ...terug, tel: 41 }); zeg("reserve", { stap: "bij" }); later(5 * 60_000); await ronde(); await ronde(); assert.deepEqual([...servers.values()].map((x) => x.nodeId), [s.tweede.id], "de eerste valt echt uit"); assert.equal(uitslagen().length, 0);
  zeg("reserve", { stap: "overgenomen", tel: 41, stil: 8600 }); await ronde();
  const [u] = uitslagen(); assert.equal(u.level, "info"); assert.match(u.message, /na 9 seconden/); await opgeruimd();
  const l = leesUitslag(u, () => ({ naam: "Parijs", land: "FR" })); assert.equal(l.uit, "goed"); assert.equal(l.oefening!.stil, 8600); assert.equal(l.oefening!.kosten, 0.03); assert.equal(l.plekken[0].inhoud!.mails, 3); assert.equal(l.toen!.opslag, 2);
  assert.equal(volgendeKeer(svc), u.ts + 90 * DAG);
});

test("wat het mag kosten, en wanneer hij niet begint", async () => {
  assert.equal(grens(svc), 1); setSetting("cost_servers", JSON.stringify({ "wolk/fra/s": 365, "wolk/s": 365 }));
  assert.deepEqual(await kan(svc), { waarom: "grens", prijs: 2 }); assert.equal(await beginOefening(svc, true), "grens"); assert.equal(oefening(svc), null); zetGrens(svc, 2); assert.equal(((await kan(svc)) as any).prijs, 2);
  setSetting("cost_servers", "{}"); assert.deepEqual(await kan(svc), { waarom: "prijs" });
  plekken = [{ provider: "onbekend", region: "x", size: "s" }]; svc.cfg.providers = {}; assert.deepEqual(await kan(svc), { waarom: "aanbieder" }); svc.cfg.providers = { wolk: {}, hier: {} };
  db.exec("DELETE FROM cluster_events"); plekken = [{ provider: "wolk", region: "fra", size: "s" }]; assert.deepEqual(await kan(svc), { waarom: "bewijs" });
  proef("parijs"); setSetting("cost_servers", JSON.stringify({ "wolk/fra/s": 10, "wolk/s": 10 })); db.prepare("INSERT INTO cluster_jobs (id, type, status, params, state, created, updated) VALUES ('u', 'update', 'running', '{}', '{}', 1, 1)").run(); assert.equal(((await kan(svc)) as any).waarom, "bezig");
});

test("wat er misgaat komt in de uitslag, en de servers gaan altijd weg", async () => {
  // De aanbieder maakt geen server.
  bestel = () => { throw new Error("quota"); }; await beginOefening(svc, true); await ronde(); assert.match(uitslagen()[0].message, /maakte geen server: quota/); assert.equal(JSON.parse(uitslagen()[0].data)[0].stap, "server"); later(16 * 60_000); await opgeruimd(); bestel = () => {};
  assert.equal(volgendeKeer(svc), uitslagen()[0].ts + DAG, "morgen nog eens");
  // De server meldt zich nooit, of houdt op met melden.
  await beginOefening(svc, true); await ronde(); await ronde(); later(31 * 60_000); await ronde(); assert.match(uitslagen()[1].message, /kwam niet op gang/); await opgeruimd(); assert.equal(volgendeKeer(svc), uitslagen()[1].ts + 3 * DAG);
  await beginOefening(svc, true); await ronde(); zeg("eerste", { stap: "bestanden" }); await ronde(); later(9 * 60_000); await ronde(); assert.equal(oefening(svc)!.fase, "terug"); later(2 * 60_000); await ronde(); assert.match(uitslagen()[2].message, /liet niets meer horen/); await opgeruimd(); assert.equal(volgendeKeer(svc), uitslagen()[2].ts + 90 * DAG);
  // Er is iets stuk in de back-up; dat zegt de server zelf.
  await beginOefening(svc, true); await ronde(); zeg("eerste", { ...terug, stap: "mis", bij: "bestanden", fout: "1 bestanden ontbreken en 0 zijn beschadigd", blobs: { ...terug.blobs, checked: 3, missing: 1 } }); await ronde();
  const l = leesUitslag(uitslagen()[3], () => ({ naam: "Parijs", land: "FR" })); assert.deepEqual([l.uit, l.plekken[0].reden, l.plekken[0].mist], ["mis", "bestanden", 1]); await opgeruimd();
  // Eén bestand niet goed: de rest van de oefening gaat door, je cloud kijkt dat bestand zelf na, en de uitslag blijft eerlijk.
  const een = { ...terug, blobs: { ...terug.blobs, checked: 3, damaged: 1, mis: [{ p: "files/x", uit: "stuk" as const, fout: "Inhoud of grootte klopt niet" }] } };
  await beginOefening(svc, true); await ronde(); await ronde(); zeg("eerste", een); await ronde(); assert.equal(oefening(svc)!.fase, "tweede"); await ronde(); await ronde(); zeg("eerste", { ...een, tel: 40 }); zeg("reserve", { stap: "bij" }); await ronde(); await ronde(); zeg("reserve", { stap: "overgenomen", tel: 40, stil: 5000 }); await ronde();
  const e = leesUitslag(uitslagen()[4], () => ({ naam: "Parijs", land: "FR" })); assert.match(uitslagen()[4].message, /1 bestand is beschadigd\. De rest lukte wel/); assert.deepEqual([e.uit, e.plekken[0].reden, e.plekken[0].stuk, e.oefening!.stil, e.plekken[0].nagekeken?.mis, e.plekken[0].fouten], ["mis", "bestanden", 1, 5000, 1, ["Inhoud of grootte klopt niet"]]); await opgeruimd();
  db.prepare("DELETE FROM cluster_events WHERE id = ?").run(uitslagen()[4].id);
  // De laatste wijzigingen ontbreken.
  await beginOefening(svc, true); await ronde(); zeg("eerste", { ...terug, seq: 99 }); await ronde(); assert.equal(JSON.parse(uitslagen()[4].data)[0].stap, "achter"); await opgeruimd();
  // De reserve heeft niet alles wat bevestigd was, of neemt het niet over.
  await totReserve(); await ronde(); zeg("reserve", { stap: "overgenomen", tel: 38, stil: 5000 }); await ronde(); assert.match(uitslagen()[5].message, /miste 3 bevestigde wijzigingen/); await opgeruimd();
  await totReserve(); await ronde(); for (let i = 0; i < 4; i++) { later(5 * 60_000); zeg("reserve", { stap: "bij" }); await ronde(); } assert.match(uitslagen()[6].message, /nam het niet over/); await opgeruimd();
  // Hij duurt langer dan betaald mag worden.
  await beginOefening(svc, true); await ronde(); later(13 * UUR); await ronde(); assert.match(uitslagen()[7].message, /duurde langer dan 12 uur/); await opgeruimd();
});

test("de leiding wisselt, de eigenaar stopt hem, en opruimen houdt vol", async () => {
  // Tijdens het bestellen viel de leider weg: de server komt er later alsnog en wordt gevonden op naam.
  await beginOefening(svc, false); const s = oefening(svc)!; setSetting("oefening", JSON.stringify({ ...s, eerste: { ...s.eerste, besteld: Date.now() } }));
  await ronde(); assert.match(uitslagen()[0].message, /onderbroken/); await ronde(); assert.equal(oefening(svc)!.fase, "opruimen"); servers.set("laat", { cluster: "oefening-slak", nodeId: s.eerste.id, userData: "" }); servers.set("echt", { cluster: "slak", nodeId: "n-1", userData: "" });
  await ronde(); assert.deepEqual([...servers.keys()], ["echt"], "je eigen servers blijven staan"); assert.ok(oefening(svc)); later(16 * 60_000); await ronde(); await ronde(); assert.equal(oefening(svc), null); servers.delete("echt");
  // Wie niet leidt doet niets.
  await beginOefening(svc, false); leidt = false; bestel = () => { throw Object.assign(new Error("x"), { code: "x" }); }; await ronde(); assert.equal(uitslagen().length, 1); leidt = true; bestel = () => {}; setSetting("oefening", "");
  // Stoppen is geen uitslag, en hij begint niet meteen opnieuw.
  await beginOefening(svc, false); await ronde(); assert.equal(servers.size, 1); assert.ok(stopOefening(svc)); assert.ok(!stopOefening(svc)); wegFout = true; await ronde(); assert.equal(servers.size, 1); later(31 * 60_000); await ronde(); await ronde();
  assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_events WHERE kind = 'oefening' AND level = 'error'").pluck().get(), 1, "één keer een waarschuwing dat er nog iets staat"); wegFout = false; await opgeruimd(); assert.equal(uitslagen().length, 1); assert.ok(volgendeKeer(svc)! > Date.now() + 80 * DAG);
  // De aanbieder is losgekoppeld: je cloud kan er niet meer bij en zegt dat, één keer.
  db.exec("DELETE FROM cluster_events WHERE kind = 'oefening'"); assert.equal(await beginOefening(svc, false), null); await ronde(); svc.cfg.providers = { hier: {} }; stopOefening(svc); await ronde(); assert.equal(oefening(svc), null); assert.equal(servers.size, 1);
  assert.match(db.prepare("SELECT message FROM cluster_events WHERE kind = 'oefening' AND level = 'error'").pluck().get() as string, /losgekoppeld/); svc.cfg.providers = { wolk: {}, hier: {} }; servers.clear();
  // Blijft er toch iets staan, dan vindt een latere ronde het.
  servers.set("vergeten", { cluster: "oefening-slak", nodeId: "n-9", userData: "" }); later(7 * UUR); await ronde(); assert.equal(servers.size, 0);
});

test("ook met alleen back-ups op slot: hij oefent, en ruimt alles op zodra het slot eraf is", async (t) => {
  const { fakeS3 } = await import("./helpers/fake-s3.js"), s3 = fakeS3(), poort = await s3.listening, gewoon = svc.stores;
  t.after(async () => { svc.stores = gewoon; s3.st.hangt = false; await s3.close(); });
  const emmer = (naam: string, slot: boolean) => { s3.buckets.set(naam, { lock: slot, versioning: slot, retentionDays: slot ? 30 : 0, objects: new Map() }); return makeStore({ name: naam, type: "s3", purpose: "backup", endpoint: `http://127.0.0.1:${poort}`, bucket: naam, accessKey: "a", secretKey: "b" }); };
  const dicht = emmer("dicht", true), los = emmer("los", false), inhoud = (b: string) => [...s3.buckets.get(b)!.objects].filter(([, v]) => v.length).map(([k]) => k), heel = () => resten().length;
  const resten = () => JSON.parse(getSetting("oefening_rest") || "[]") as { via: string; na: number }[], begin = () => beginOefening(svc, false);
  await dicht.put("blobs/files/x", Buffer.from("van de echte cloud")); svc.stores = [dicht]; proef("dicht"); s3.st.versiesPerBlad = 3;

  const zeg3 = (naam: string, m: object) => s3.buckets.get(naam)!.objects.set(`oefening/${oefening(svc)!.id}/${VAK.eerste}`, [{ id: "m", body: Buffer.from(verpak(hoofd(), "eerste", { at: tik++, stap: "database", ...m } as Melding)), lockedUntil: 0 }]);
  assert.equal(await begin(), null); await ronde(); await ronde(); const { id } = oefening(svc)!; assert.ok(inhoud("dicht").some((k) => k.startsWith(`oefening/${id}/start/`)), "de instellingen staan klaar in de back-up");
  const map = makeStore({ ...dicht.config, prefix: `oefening/${id}` }); for (let i = 0; i < 8; i++) await map.put(`db/${i}`, Buffer.from("x"));
  assert.ok(stopOefening(svc)); for (let i = 0; i < 4 && oefening(svc); i++) await ronde();
  assert.equal(oefening(svc), null); assert.equal(servers.size, 0); assert.deepEqual((await dicht.list("oefening/")), [], "voor je cloud is de map leeg");
  await ronde(); assert.ok(inhoud("dicht").length > 8, "op slot: nog niet echt weg"); assert.equal(heel(), 1); assert.ok(resten()[0].na >= Date.now() + 7 * DAG);
  later(31 * DAG); await ronde(); assert.deepEqual(inhoud("dicht"), ["blobs/files/x"], "alleen de tijdelijke map gaat weg, ook de oude versies"); assert.equal(heel(), 0);

  // Is er ook een back-up die geen oude versies bewaart, dan gaat hij daarheen. Doet die het niet, dan toch de andere; en doet niets het, dan komt er geen server.
  svc.stores = [dicht, los]; assert.equal(await begin(), null); assert.equal(oefening(svc)!.via, "los"); await ronde(); stopOefening(svc); for (let i = 0; i < 4 && oefening(svc); i++) await ronde(); await ronde(); assert.deepEqual([inhoud("los"), heel()], [[], 0]);
  s3.st.ingetrokken.add("a"); assert.equal(await begin(), "opslag"); assert.equal(oefening(svc), null); assert.equal(servers.size, 0); s3.st.ingetrokken.clear();
  s3.buckets.delete("los"); assert.equal(await begin(), null); assert.equal(oefening(svc)!.via, "dicht"); setSetting("oefening", "");
  // Mag de sleutel niets wissen, dan liever een andere opslag. Is die er niet, dan blijft de map staan en eindigt de oefening gewoon.
  emmer("los", false); s3.st.nietWissen.add("dicht"); assert.equal(await begin(), null); assert.equal(oefening(svc)!.via, "los"); setSetting("oefening", "");
  svc.stores = [dicht]; assert.equal(await begin(), null); assert.equal(oefening(svc)!.blijft, true); await ronde(); await ronde(); assert.equal(servers.size, 1); zeg3("dicht", terug); await ronde(); assert.equal(oefening(svc)!.fase, "tweede", "ook als zijn instellingen niet weg mogen");
  stopOefening(svc); for (let i = 0; i < 4 && oefening(svc); i++) await ronde(); assert.deepEqual([oefening(svc), servers.size, heel()], [null, 0, 0]); assert.match(db.prepare("SELECT message FROM cluster_events WHERE kind = 'oefening' ORDER BY id DESC").pluck().get() as string, /blijven in dicht staan/);
  // Een eigen machine telt niet mee: daar kan je cloud niets weghalen.
  svc.stores = [makeStore({ ...dicht.config, name: "nas", eigen: "NAS" })]; assert.deepEqual(await kan(svc), { waarom: "opslag" });
});

test("de opslag heeft de derde stem alleen bij een aanbieder die het belooft, en de uitslag zegt wie het was", async () => {
  const { kanBijOefening } = await import("../src/cluster/opslagstem/leden.js"), bij = (name: string, region: string) => makeStore({ name, type: "s3", purpose: "replica", region, endpoint: "http://127.0.0.1:9", bucket: "b", accessKey: "a", secretKey: "b" });
  assert.deepEqual([bij("scaleway-nl-ams", "nl-ams"), bij("hetzner-fsn1", "fsn1"), winkel].map((s) => kanBijOefening(svc, s)), [true, false, false]);
  for (const scheids of ["opslag", "server", undefined] as const) {
    db.exec("DELETE FROM cluster_events"); proef("parijs"); await beginOefening(svc, false); await ronde(); await ronde(); zeg("eerste", terug); await ronde(); await ronde(); await ronde();
    zeg("eerste", { ...terug, tel: 41 }); zeg("reserve", { stap: "bij", scheids }); await ronde(); await ronde(); zeg("reserve", { stap: "overgenomen", tel: 41, stil: 8600 }); await ronde();
    const [u] = uitslagen(); assert.equal(leesUitslag(u, () => ({ naam: "Parijs", land: "FR" })).oefening!.scheids, scheids ?? null); assert.equal(/geen derde server/.test(u.message), scheids === "opslag"); await opgeruimd();
  }
});

test("een gewone server krijgt hetzelfde opstartscript als altijd", () => {
  const u = userData(svc.cfg, { nodeId: "n-2", kind: "data", bootstrapUrl: "https://x", joinToken: "t" }); assert.doesNotMatch(u, /shutdown -P/); assert.match(u, /ufw allow 443/); assert.match(u, /# eigen-caddy$/m); assert.match(u, /eigen-update\.path/); assert.match(u, /52eigen/); assert.doesNotMatch(u, /rm -f \/etc\/apt/);
});
