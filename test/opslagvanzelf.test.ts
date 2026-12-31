/**
 * Je cloud maakt zelf ruimte op je servers (src/opslag/vanzelf.ts). Het gevaarlijke deel is het weghalen van een bestand van de schijf, dus dit gaat
 * vooral over wanneer dat níet gebeurt: één plek, twee keer dezelfde plek, geen antwoord, een kapotte kopie, of iemand die er net aan zit.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vanzelf-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: tmp, MAIL_DOMAINS: "vanzelf.test", MAIL_FROM: "rene@vanzelf.test" });
const { db, getSetting, setSetting } = await import("../src/db.js");
await import("../src/server.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { DecryptStream, EncryptStream, encryptedSize } = await import("../src/cluster/crypto.js");
const { S3Store, kenmerk } = await import("../src/cluster/stores.js");
const { STANDAARD, TEMPO, per100, plekVan, rijp, teVerplaatsen, zekerGoedkoper } = await import("../src/cluster/lagen.js");
const { Elders, kanVrij, tempo, verdeelRonde, vergeetVaste } = await import("../src/cluster/verdelen.js");
const { proefVan } = await import("../src/cluster/klasseproef.js");
const { vakVan } = await import("../src/cluster/vakken.js");
const { VANZELF, NU, leesVanzelf, vanzelfNu, nuOveral, BEDENKTIJD, erfServer, leesOpdracht, zetOpdracht, zetServerMee, doetServerMee } = await import("../src/opslag/vanzelf.js");
const { bericht, vanzelfRonde, vanzelfStand, waaromNiet } = await import("../src/opslag/vanzelfronde.js");
const { genoeg, vraagRonde, vraagTekst } = await import("../src/opslag/ruimtevraag.js");
const { ruimteHier } = await import("../src/cluster/ruimtestand.js");
const { Teruggehaald } = await import("../src/cluster/teruggehaald.js");
const { fetchBlob, verdeel, zetBlob } = await import("../src/cluster/service/bestanden.js");
const { default: Fastify } = await import("fastify");
const { soortenRoutes } = await import("../src/cluster/soortenroutes.js");
const { vertaalBericht } = await import("../src/taal/berichten.js");
const { fakeS3 } = await import("./helpers/fake-s3.js");
type StoreConfig = import("../src/cluster/stores.js").StoreConfig;
type Store = InstanceType<typeof S3Store>;

const DAG = 864e5, MB = 1024 ** 2, sleutel = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const maak = (name: string, purpose: "replica" | "backup", region: string, over: Partial<StoreConfig> = {}): StoreConfig => ({ name, type: "s3", purpose, region, endpoint, bucket: name, accessKey: "a", secretKey: "b", ...over });
const AMS = maak("scaleway-nl-ams", "replica", "nl-ams"), PAR = maak("scaleway-fr-par-backup", "backup", "fr-par"), HEL = maak("upcloud-kopie", "backup", "fi-hel1", { endpoint });
db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER NOT NULL)");
after(async () => { await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let svc: any, mist = false, leider = true, n = 0;
runtime.isLeader = () => leider; runtime.featureMissing = (naam: string) => mist && ["opslag-vanzelf-v1", "opslag-zelf-v1"].includes(naam); runtime.featuresBlocked = () => null;

/** Een server met een eigen schijf en deze opslagplaatsen. */
async function server(configs: StoreConfig[], dir = path.join(tmp, `server-${++n}`), id = "n-een") {
  fs.mkdirSync(dir, { recursive: true }); const timers: Record<string, number> = {};
  for (const c of configs) if (!s3.buckets.has(c.bucket!)) await new S3Store(c).createBucket(c.purpose === "backup");
  return { policy: () => ({ drillEveryDays: 7 }), self: { id }, terug: new Teruggehaald(dir), opdrachtKlaar: 0, db, dataDir: dir, timers, elders: new Elders(dir), stores: configs.map((c) => new S3Store(c)), bronnen: [], cfg: { stores: configs, providers: {} }, keys: { blobs: sleutel }, raft: { isLeader: () => leider }, verdeelt: false, verdeling: null,
    getSetting, setSettingRaw: setSetting, referencedBlobs: async () => db.prepare("SELECT path FROM files WHERE path IS NOT NULL").pluck().all(), due: (w: string, ms: number) => { if ((timers[w] ?? 0) + ms > Date.now()) return false; timers[w] = Date.now(); return true; },
    verdeelNu() { timers.verdeel = 0; }, haalOp(r: string[]) { this.gehaald.push(...r); }, fetchBlob: async () => false, zetBlob(s: Store, rel: string, abs: string, size: number) { return zetBlob(this, s, rel, abs, size); }, gehaald: [] as string[], event() {}, gewonePrijs: () => 0.015, nodes: () => [] } as any;
}
/** Een bestand dat 200 dagen niet open was: op de schijf van deze server, en in de opslagplaatsen in `waar`. */
async function oud(o: { waar?: StoreConfig[]; size?: number; dagen?: number; op?: any; naam?: string } = {}) {
  const inhoud = crypto.randomBytes(o.size ?? 2 * MB), hash = crypto.createHash("sha256").update(inhoud).digest("hex"), rel = `files/${hash.slice(0, 2)}/${hash}`, s = o.op ?? svc;
  db.prepare("INSERT INTO files (user_id, name, size, sha256, path, created, updated) VALUES (1,?,?,?,?,?,?)").run(o.naam ?? hash, inhoud.length, hash, rel, 1, 1);
  opSchijf(s, rel, inhoud, o.dagen);
  for (const c of o.waar ?? s.cfg.stores) await new S3Store(c).put(`blobs/${rel}`, Readable.from([inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(inhoud.length));
  return { rel, inhoud, abs: path.join(s.dataDir, rel) };
}
function opSchijf(s: any, rel: string, inhoud: Buffer, dagen = 200) { const abs = path.join(s.dataDir, rel), t = (Date.now() - dagen * DAG) / 1000; fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, inhoud); fs.utimesSync(abs, t, t); }
const aan = (vanaf = Date.now() - 1000) => setSetting(VANZELF, JSON.stringify({ stand: "aan", vanaf })), uit = () => setSetting(VANZELF, JSON.stringify({ stand: "uit", vanaf: 0 }));
const kies = (k: object | null) => setSetting("opslag_soorten", k ? JSON.stringify(k) : ""), profiel = (p: object | null) => setSetting("plaats_voorkeur", p ? JSON.stringify(p) : "");
const object = (c: StoreConfig, rel: string) => s3.buckets.get(c.bucket!)!.objects.get(`blobs/${rel}`)!.at(-1)!;
/** Zo lang geleden is de eerste keer inloggen. */
const oudste = (ms: number) => { for (const t of ["users", "files", "photos", "nodes", "auth_sessions", "security_events", "cluster_events"]) db.exec(`DELETE FROM ${t}`); db.prepare("INSERT INTO cluster_events (ts, level, kind, message) VALUES (?, 'info', 'node', 'begin')").run(Date.now() - ms); };
const meldingen = () => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE soort = 'cloud.verplaatsen'").all() as { titel: string; tekst: string; link: string }[];

beforeEach(async () => {
  for (const k of [VANZELF, NU, "opslag_opdracht", "opslag_servers", "opslag_gevraagd", "opslag_soorten", "plaats_voorkeur", "lagen_ooit", "opslag_proef", "onderdelen_dienst", "dienst_report", "cluster_mode"]) setSetting(k, "");
  for (const t of ["files", "blob_queue", "bestand_gebruik", "opslag_vast", "opslag_klein", "backup_vakken", "meldingen"]) db.exec(`DELETE FROM ${t}`);
  oudste(400 * DAG);
  s3.buckets.clear(); mist = false; leider = true; svc = await server([AMS, PAR]);
});

// ───────── Welke keuze wint ─────────

const F = "files/ab/" + "a".repeat(64), M = "mail/raw/x.eml", nuTempo = () => tempo(svc, new Map())(F);
test("de standaard komt als laatste: map, soort, uit en profiel gaan voor", () => {
  assert.equal(nuTempo(), undefined, "niet aangekondigd: er gebeurt niets");
  aan(Date.now() + DAG); assert.equal(nuTempo(), undefined, "nog in de bedenktijd");
  aan(); assert.equal(nuTempo(), STANDAARD); assert.equal(tempo(svc, new Map())(M), STANDAARD);
  profiel({ opslag: 0 }); assert.equal(nuTempo(), null, "een profiel met alles bij de hand blijft zo"); profiel({ opslag: 2 }); assert.equal(nuTempo(), TEMPO[2]);
  uit(); assert.equal(nuTempo(), undefined, "uit gaat voor het profiel, en haalt niets terug");
  kies({ bestanden: { wijze: "goedkoop", dagen: 30 }, mail: { wijze: "profiel", dagen: 90 }, fotos: { wijze: "snel", dagen: 90 } });
  assert.deepEqual(nuTempo(), { dagen: 30, backup: "zuinig" }, "een keuze per soort gaat voor uit"); assert.equal(tempo(svc, new Map())(M), undefined); assert.equal(tempo(svc, new Map())("photos/originals/x"), null);
  assert.equal(tempo(svc, new Map([[F, { wijze: "snel" } as any]]))(F), null, "en een keuze voor dit bestand gaat voor alles");
  profiel(null); setSetting(VANZELF, ""); assert.equal(tempo(svc, new Map())(M), null, "volg mijn profiel zonder profiel: zoals het was"); aan(); assert.equal(tempo(svc, new Map())(M), STANDAARD);
  profiel({ opslag: 2, kopie: 0 }); assert.equal(nuTempo(), null, "met één back-up blijft alles op de server");
});
test("een server zonder deze mogelijkheid houdt de standaard tegen, en een onleesbare instelling ook", () => {
  aan(); assert.equal(vanzelfNu(svc), true); mist = true; assert.equal(vanzelfNu(svc), false); assert.equal(nuTempo(), undefined); mist = false;
  setSetting(VANZELF, "{kapot"); assert.equal(leesVanzelf(svc), null); assert.equal(vanzelfNu(svc), false); setSetting(VANZELF, '{"stand":"aan"}'); assert.equal(vanzelfNu(svc), false, "zonder datum gebeurt er niets");
});
test("een plek is een aanbieder met een regio", () => {
  const p = (c: Partial<StoreConfig>, laag?: any) => plekVan({ name: "x", purpose: "backup", ...c }, laag);
  assert.notEqual(plekVan(AMS), plekVan(PAR)); assert.equal(plekVan(PAR), plekVan({ ...PAR, name: "scaleway-tweede", bucket: "ander" }));
  assert.equal(plekVan(AMS, "archief"), plekVan(PAR), "het archief van Scaleway staat altijd in Parijs");
  assert.notEqual(p({ endpoint: "https://a.voorbeeld.eu", region: "x" }), p({ endpoint: "https://a.voorbeeld.eu", region: "y" })); assert.equal(p({ endpoint: "https://a.voorbeeld.eu" }), p({ endpoint: "https://b.voorbeeld.eu" }), "zonder regio weten we het niet: dan telt het als dezelfde plek");
  assert.notEqual(p({ eigen: "zolder" }), p({ eigen: "schuur" })); assert.equal(p({ type: "fs" }), p({ type: "fs", name: "y" }));
});
const lijstje = (ams: object, ander: object | null, naam = PAR.name) => new Map([[AMS.name, new Map([[F, { key: F, size: MB, at: 1, ...ams }]])], [naam, new Map(ander ? [[F, { key: F, size: MB, at: 1, ...ander }]] : [])]]);
test("de standaard gebruikt de goedkope soort alleen als dat zeker scheelt en er een kopie in een andere stad staat", () => {
  const nu = Date.now(), dubbel = { ...PAR, name: "scaleway-tweede", region: "nl-ams" };
  const naar = (l: ReturnType<typeof lijstje>, o: object = {}, s = AMS) => teVerplaatsen(() => STANDAARD, s, l, { nu, alle: [AMS, PAR, dubbel], gebruikt: () => null, goedkoper: true, ...o }).map((w) => w.naar);
  assert.deepEqual(naar(lijstje({}, {})), ["zuinig"]); assert.deepEqual(naar(lijstje({}, {}), { goedkoper: false }), [], "prijs onbekend of niet lager");
  assert.deepEqual(naar(lijstje({}, null)), []); assert.deepEqual(naar(lijstje({}, {}, dubbel.name)), [], "dezelfde stad"); assert.deepEqual(naar(lijstje({}, { klasse: "GLACIER" })), [], "de andere is niet meteen te lezen"); assert.deepEqual(naar(lijstje({}, { size: MB - 1 })), [], "een halve kopie");
  const op = (dagen: number) => naar(lijstje({ at: nu - dagen * DAG }, {})); assert.deepEqual([op(96), op(98)], [[], ["zuinig"]], "een week nadat het van de servers mag");
  const z = { klasse: "ONEZONE_IA" }; assert.deepEqual(naar(lijstje(z, {}), { goedkoper: false }), [], "wat er al staat blijft"); assert.deepEqual(naar(lijstje(z, { klasse: "GLACIER" })), []);
  assert.deepEqual([naar(lijstje(z, null)), naar(lijstje(z, {}, dubbel.name))], [["gewoon"], ["gewoon"]], "de kopie in de andere stad viel weg"); assert.deepEqual(naar(lijstje(z, null), { nodig: () => false }), [], "het bestand is gewist");
  assert.deepEqual(teVerplaatsen(() => undefined, AMS, lijstje(z, null), { nu, alle: [AMS, PAR], gebruikt: () => null }), [], "uit laat alles staan"); assert.deepEqual(teVerplaatsen(() => TEMPO[2], AMS, lijstje(z, null), { nu, alle: [AMS, PAR], gebruikt: () => null }), [], "een eigen keuze ook");
  // Bij OVHcloud en AWS kost lezen geld, dus daar kiest je cloud het nooit zelf.
  for (const wie of ["ovh-gra", "aws-eu-west-1"]) assert.equal(zekerGoedkoper(maak(wie, "replica", "x"), 0.02), false); assert.deepEqual([0.015, 0.008, null].map((p) => zekerGoedkoper(AMS, p)), [true, false, false]);
  assert.equal(per100(STANDAARD, [AMS, PAR], () => 0.01606).scheelt!.toFixed(2), "0.80"); assert.equal(per100(STANDAARD, [AMS, dubbel], () => 0.01606).scheelt, 0); assert.equal(per100(STANDAARD, [AMS, PAR], () => null).scheelt, 0);
});

test("drie maanden is drie maanden, ook voor een heel groot bestand; wat je vaak opent blijft langer", () => {
  const nu = Date.now(), na = (dagen: number, size: number, g?: { laatst: number; dagen: number }) => rijp(STANDAARD, size, g, nu - dagen * DAG, nu, true);
  assert.equal(na(89, 500e6), false); assert.equal(na(91, 500e6), true); assert.equal(na(91, MB), true); assert.equal(rijp(TEMPO[2]!, 500e6, undefined, nu - 60 * DAG, nu, true), true, "bij een profiel wel eerder, zoals altijd");
  assert.equal(na(400, MB, { laatst: nu - 91 * DAG, dagen: 3 }), false);
});

// ───────── Weghalen ─────────

test("een oud bestand met twee goede kopieën gaat van de server; klein of recent blijft, en wat niet is nagekeken houdt zijn soort opslag", async () => {
  aan(); const a = await oud(), b = await oud({ dagen: 80 }), c = await oud({ size: MB / 2 });
  await verdeelRonde(svc);
  assert.deepEqual([a, b, c].map((x) => fs.existsSync(x.abs)), [false, true, true]); assert.deepEqual(new Elders(svc.dataDir).lijst, [a.rel], "onthouden, dus hij komt niet vanzelf terug");
  for (const s of [AMS, PAR]) { assert.equal(object(s, a.rel).klasse, undefined); assert.ok(object(s, a.rel).body); assert.equal(s3.buckets.get(s.bucket!)!.objects.get(`blobs/${a.rel}`)!.length, 1); }
  uit(); await verdeelRonde(svc); assert.deepEqual(svc.gehaald, [], "uitzetten haalt niets terug");
});
test("staat het maar op één plek, dan blijft het", async () => {
  aan(); const een = await oud({ waar: [AMS] }), wacht = await oud(); db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(wacht.rel);
  await verdeelRonde(svc); assert.ok(fs.existsSync(een.abs)); assert.ok(fs.existsSync(wacht.abs), "nog onderweg naar de opslag");
});
test("twee opslagplaatsen op dezelfde plek tellen als één, ook bij een eigen keuze", async () => {
  const dubbel = maak("scaleway-fr-par-tweede", "replica", "fr-par"); svc = await server([dubbel, PAR]); aan(); const a = await oud();
  await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
  kies({ bestanden: { wijze: "goedkoop", dagen: 30 }, mail: { wijze: "snel", dagen: 90 }, fotos: { wijze: "snel", dagen: 90 } }); await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
});
test("een kopie in het archief telt niet mee voor de standaard", async () => {
  aan(); const a = await oud(); object(PAR, a.rel).klasse = "GLACIER"; await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
});
test("een opslag die geen antwoord geeft: het bestand blijft, ook als hij pas vlak voor het wissen wegvalt", async () => {
  aan(); const a = await oud(), goed = svc.stores[1] as Store;
  svc.stores[1] = new S3Store({ ...PAR, endpoint: "http://127.0.0.1:9" }); await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs), "al weg bij het begin van de ronde");
  svc.stores[1] = goed; const head = goed.head.bind(goed);
  goed.head = async () => { throw new Error("geen antwoord"); }; await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs), "weg op het laatste moment");
  goed.head = async () => false; await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs), "intussen daar weggehaald");
  goed.head = head; await verdeelRonde(svc); assert.ok(!fs.existsSync(a.abs), "en daarna mag het");
});
/** De dagelijkse controle vond de kopie in deze opslag goed. */
const nagekeken = (rel: string, c: StoreConfig = PAR) => { object(c, rel).at = Date.now() - 100 * DAG; db.prepare("INSERT OR REPLACE INTO backup_vakken VALUES (?,?,?)").run(kenmerk(c), vakVan(rel), Date.now() - DAG); };
const inhoudVan = async (c: StoreConfig, rel: string) => { const uit: Buffer[] = []; for await (const d of (await new S3Store(c).get(`blobs/${rel}`))!.pipe(new DecryptStream(sleutel))) uit.push(d as Buffer); return Buffer.concat(uit); };
test("vanzelf goedkoper in de opslag: pas als de kopie in de andere stad is nagekeken, en niet als je cloud het eerst vraagt", async () => {
  aan(); const a = await oud(), b = await oud(), jong = await oud({ dagen: 1 }); for (const x of [a, b, jong]) object(AMS, x.rel).at = Date.now() - 100 * DAG; nagekeken(a.rel); nagekeken(jong.rel);
  db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 1)").run(jong.rel, Date.now() - DAG); if (vakVan(b.rel) === vakVan(a.rel)) return;
  kiesVraag(); await verdeelRonde(svc); assert.equal(object(AMS, a.rel).klasse, undefined, "eerst vragen"); aan();
  leider = false; await verdeelRonde(svc); assert.equal(object(AMS, a.rel).klasse, undefined, "alleen de leider"); leider = true;
  await verdeelRonde(svc); assert.deepEqual([a, b, jong].map((x) => object(AMS, x.rel).klasse), ["ONEZONE_IA", undefined, undefined]); assert.equal(object(PAR, a.rel).klasse, undefined, "de back-up blijft zoals hij is");
  assert.ok((await inhoudVan(AMS, a.rel)).equals(a.inhoud)); uit(); await verdeelRonde(svc); assert.equal(object(AMS, a.rel).klasse, "ONEZONE_IA", "uitzetten verplaatst niets");
});
const altijdHier = { fotos: { wijze: "snel", dagen: 90 }, mail: { wijze: "snel", dagen: 90 }, bestanden: { wijze: "snel", dagen: 90 } }, goedkoop = { ...altijdHier, bestanden: { wijze: "goedkoop", dagen: 30 } };
/** Vier oude bestanden die in de opslag aan de beurt zijn, en welke daarvan verhuisden. `na`: wat er gebeurt zodra het eerste over is. */
async function klaarOmTeVerhuizen(na = () => {}) {
  const l = [await oud(), await oud(), await oud(), await oud()], s = svc.stores[0] as Store, zet = s.zetKlasse.bind(s), over: string[] = []; for (const x of l) { object(AMS, x.rel).at = Date.now() - 100 * DAG; nagekeken(x.rel); }
  s.zetKlasse = async (k, w) => { await zet(k, w); if (k.startsWith("blobs/") && over.push(k.slice(6)) === 1) na(); };
  return { l, over };
}
const ANDERS: Record<string, () => void> = { uit, "eerst vragen": () => kiesVraag(), "een nieuwe bedenktijd": () => aan(Date.now() + DAG), "deze soort altijd bij de hand": () => kies(altijdHier) };
for (const [wat, kiesAnders] of Object.entries(ANDERS)) test(`halverwege een ronde kiest iemand ${wat}: wat nog moest verhuizen blijft staan`, async () => {
  aan(); const a = await klaarOmTeVerhuizen(kiesAnders); await verdeelRonde(svc); assert.equal(a.over.length, 1, "alleen wat al over was");
  // En als de ronde dan nog met de schijf van de server bezig is.
  db.exec("DELETE FROM files; DELETE FROM backup_vakken"); s3.buckets.clear(); kies(null); aan(); svc = await server([AMS, PAR]); const b = await klaarOmTeVerhuizen(); let eerste = true;
  await verdeelRonde(svc, Date.now(), async () => { if (eerste) { eerste = false; kiesAnders(); } }); assert.equal(eerste, false); assert.deepEqual(b.over, []);
});
test("een profiel of een eigen keuze telt halverwege een ronde ook opnieuw, en wat gelijk bleef gaat gewoon door", async () => {
  profiel({ opslag: 2 }); const a = await klaarOmTeVerhuizen(() => profiel({ opslag: 0 })); await verdeelRonde(svc); assert.equal(a.over.length, 1);
  profiel(null); kies(goedkoop); await verdeelRonde(svc); assert.equal(a.over.length, 4, "niemand koos iets anders");
});
test("het diepe archief: haalt iemand het er halverwege uit, dan gaat de rest er niet meer in; en andersom blijft wat er weer in moet", async () => {
  const diep = (rels: string[]) => { db.exec("DELETE FROM opslag_vast; DELETE FROM opslag_archief"); for (const r of rels) { const id = db.prepare("SELECT id FROM files WHERE path = ?").pluck().get(r); db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?, 1, 'diep')").run(id); db.prepare("INSERT INTO opslag_archief (file_id, user_id, sinds, door) VALUES (?, 1, ?, 'zelf')").run(id, Date.now() - DAG); } vergeetVaste(svc); };
  const a = await klaarOmTeVerhuizen(() => { db.exec("DELETE FROM opslag_vast; DELETE FROM opslag_archief"); }), rels = a.l.map((x) => x.rel); diep(rels); await verdeelRonde(svc);
  const inDiep = () => rels.filter((r) => object(AMS, r).klasse === "GLACIER"); assert.equal(a.over.length, 1); assert.deepEqual(inDiep(), a.over);
  diep(rels); await verdeelRonde(svc); assert.equal(inDiep().length, 4, "opnieuw gekozen: dan gaat alles");
  db.exec("DELETE FROM opslag_vast; DELETE FROM opslag_archief"); vergeetVaste(svc); setSetting("lagen_ooit", "1");
  // Alles moet er weer uit, maar na het eerste kiest iemand toch weer het archief.
  for (const x of a.l) fs.writeFileSync(x.abs, x.inhoud); const zetBlobEcht = svc.zetBlob; let terug = 0; svc.zetBlob = async function (...r: any[]) { await zetBlobEcht.apply(this, r); if (++terug === 1) diep(rels); };
  await verdeelRonde(svc); assert.equal(terug, 1); assert.equal(inDiep().length, 3);
});
test("terug naar gewoon: het bestand gaat opnieuw naar Scaleway, van de schijf of uit een goede kopie", async () => {
  const snel = { fotos: { wijze: "snel", dagen: 90 }, mail: { wijze: "snel", dagen: 90 }, bestanden: { wijze: "snel", dagen: 90 } }, zuinig = (x: { rel: string }) => { object(AMS, x.rel).klasse = "ONEZONE_IA"; };
  await assert.rejects((async () => { const x = await oud(); zuinig(x); await svc.stores[0].zetKlasse(`blobs/${x.rel}`, "STANDARD"); })(), /400/, "Scaleway zet het niet zelf terug"); db.exec("DELETE FROM files");
  const hier = await oud(), weg = await oud(), stuk = await oud(), hierStuk = await oud(); for (const x of [hier, weg, stuk, hierStuk]) zuinig(x); for (const x of [weg, stuk]) fs.rmSync(x.abs); svc.elders.bewaar([weg.rel, stuk.rel]);
  const o = object(AMS, stuk.rel); o.body = Buffer.from(o.body!); o.body[60] ^= 1; const bytes = Buffer.from(hierStuk.inhoud); bytes[9] ^= 1; fs.writeFileSync(hierStuk.abs, bytes);
  setSetting("lagen_ooit", "1"); kies(snel); await verdeelRonde(svc);
  for (const x of [hier, weg, stuk, hierStuk]) { assert.equal(object(AMS, x.rel).klasse, undefined); assert.ok((await inhoudVan(AMS, x.rel)).equals(x.inhoud), "de goede inhoud"); }
  assert.deepEqual(fs.readdirSync(path.join(svc.dataDir, "tmp")), [], "niets achtergebleven"); await verdeelRonde(svc); assert.equal(getSetting("lagen_ooit"), "", "klaar");
});
const proefBestand = () => s3.buckets.get(AMS.bucket!)!.objects.get("test/goedkoop");
test("eerst een klein eigen bestand heen en terug, dan pas de bestanden van mensen; daarna niet nog eens", async () => {
  aan(); const a = await oud(), s = svc.stores[0] as Store, stappen: string[] = []; object(AMS, a.rel).at = Date.now() - 100 * DAG; nagekeken(a.rel);
  const zet = s.zetKlasse.bind(s), put = s.put.bind(s); s.zetKlasse = async (k, n) => { stappen.push(`${n} ${k.split("/")[0]}`); return zet(k, n); }; s.put = (async (k: string, ...r: [any, any]) => { stappen.push(`put ${k.split("/")[0]}`); return put(k, ...r); }) as any;
  assert.equal(proefVan(svc, AMS), null); await verdeelRonde(svc);
  assert.deepEqual(stappen, ["put test", "ONEZONE_IA test", "put test", "ONEZONE_IA blobs"]); assert.equal(object(AMS, a.rel).klasse, "ONEZONE_IA"); assert.equal(proefBestand(), undefined, "opgeruimd"); assert.equal(proefVan(svc, AMS)!.fout, null);
  const b = await oud(); object(AMS, b.rel).at = Date.now() - 100 * DAG; nagekeken(b.rel); stappen.length = 0; await verdeelRonde(svc); assert.deepEqual(stappen, ["ONEZONE_IA blobs"]);
  assert.equal(proefVan(svc, { ...AMS, bucket: "nieuw" }), null, "een andere opslag moet het zelf bewijzen");
});
test("lukt de proef niet, dan blijft elk bestand staan waar het staat, ook bij een eigen keuze, tot het een dag later wel lukt", async () => {
  aan(); const a = await oud(), s = svc.stores[0] as Store; object(AMS, a.rel).at = Date.now() - 100 * DAG; nagekeken(a.rel); const nu = Date.now(), echt = { zet: s.zetKlasse.bind(s), put: s.put.bind(s), del: s.delete.bind(s) }; let keer = 0;
  const herstel = () => { s.zetKlasse = echt.zet; s.put = echt.put; s.delete = echt.del; }, proef = (k: string) => k.startsWith("test/");
  const mis: Record<string, () => void> = {
    schrijven: () => { s.put = (async (k: string, ...r: [any, any]) => { if (proef(k)) throw new Error("PUT 403"); return echt.put(k, ...r); }) as any; },
    heen: () => { s.zetKlasse = async () => { /* de aanbieder zegt ja en doet niets */ }; },
    terug: () => { let n = 0; s.put = (async (k: string, ...r: [any, any]) => { if (proef(k) && ++n === 2) return; return echt.put(k, ...r); }) as any; },
    inhoud: () => { s.zetKlasse = async (k, n) => { await echt.zet(k, n); const o = proefBestand()!.at(-1)!; o.body = Buffer.from(o.body!); o.body[7] ^= 1; }; },
    wissen: () => { s.delete = async () => { throw new Error("DELETE 403"); }; },
  };
  for (const [stap, doe] of Object.entries(mis)) for (const eigen of [false, true]) {
    setSetting("opslag_proef", ""); kies(eigen ? { bestanden: { wijze: "goedkoop", dagen: 30 }, mail: { wijze: "snel", dagen: 90 }, fotos: { wijze: "snel", dagen: 90 } } : null); doe();
    await verdeelRonde(svc, nu); assert.equal(proefVan(svc, AMS)!.fout, stap); assert.equal(object(AMS, a.rel).klasse, undefined, stap); herstel(); keer++;
  }
  assert.equal(keer, 10); s3.buckets.get(AMS.bucket!)!.objects.delete("test/goedkoop"); await verdeelRonde(svc, nu + DAG - 1000); assert.equal(object(AMS, a.rel).klasse, undefined, "niet elke ronde opnieuw");
  leider = false; await verdeelRonde(svc, nu + DAG); assert.equal(proefVan(svc, AMS)!.fout, "wissen", "alleen de leider"); leider = true;
  await verdeelRonde(svc, nu + DAG); assert.equal(object(AMS, a.rel).klasse, "ONEZONE_IA"); assert.equal(proefVan(svc, AMS)!.fout, null); assert.equal(proefBestand(), undefined);
});
test("is er nergens een goede kopie, of nu geen plek op de schijf, dan blijft het in de opslag zoals het was", async () => {
  const x = await oud(); object(AMS, x.rel).klasse = "ONEZONE_IA"; fs.rmSync(x.abs); svc.elders.bewaar([x.rel]); for (const c of [AMS, PAR]) { const o = object(c, x.rel); o.body = Buffer.from(o.body!); o.body[60] ^= 1; }
  setSetting("lagen_ooit", "1"); kies({ fotos: { wijze: "snel", dagen: 90 }, mail: { wijze: "snel", dagen: 90 }, bestanden: { wijze: "snel", dagen: 90 } }); const was = object(AMS, x.rel).body;
  await verdeelRonde(svc); assert.equal(object(AMS, x.rel).klasse, "ONEZONE_IA"); assert.equal(object(AMS, x.rel).body, was); assert.equal(getSetting("lagen_ooit"), "1", "de volgende ronde weer");
  const y = await oud(), echt = fs.statfsSync; object(AMS, y.rel).klasse = "ONEZONE_IA"; fs.rmSync(y.abs); svc.elders.bewaar([y.rel]); (fs as any).statfsSync = () => ({ blocks: 1000, bavail: 40, bsize: MB });
  try { await verdeelRonde(svc); assert.equal(object(AMS, y.rel).klasse, "ONEZONE_IA", "de schijf is bijna vol"); } finally { (fs as any).statfsSync = echt; }
  await verdeelRonde(svc); assert.equal(object(AMS, y.rel).klasse, undefined);
});
test("een beschadigde kopie met de goede grootte: het bestand blijft, tot er een derde goede plek is", async () => {
  aan(); const a = await oud(), o = object(PAR, a.rel); o.body = Buffer.from(o.body!); o.body[o.body.length - 100] ^= 1;
  await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
  // Dezelfde grootte en netjes versleuteld, maar van een ander bestand.
  const b = await oud(), c = await oud(); object(AMS, b.rel).body = object(AMS, c.rel).body; await verdeelRonde(svc); assert.ok(fs.existsSync(b.abs)); assert.ok(!fs.existsSync(c.abs));
  const drie = await server([AMS, PAR, HEL], svc.dataDir); await new S3Store(HEL).put(`blobs/${a.rel}`, Readable.from([a.inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(a.inhoud.length));
  await verdeelRonde(drie); assert.ok(!fs.existsSync(a.abs), "Amsterdam en Helsinki zijn goed");
});
test("wat de dagelijkse controle al bewees wordt niet nog eens opgehaald", async () => {
  aan(); const a = await oud(), nu = Date.now(), gehaald: string[] = [];
  for (const s of svc.stores as Store[]) { const get = s.get.bind(s); s.get = (async (k: string) => { gehaald.push(k); return get(k); }) as any; object(s.config, a.rel).at = nu - 30 * DAG; db.prepare("INSERT INTO backup_vakken VALUES (?,?,?)").run(kenmerk(s.config), vakVan(a.rel), nu - DAG); }
  let b = await oud(); while (vakVan(b.rel) === vakVan(a.rel)) b = await oud(); // Twee in hetzelfde vak: dan is de tweede ook al nagekeken.
  await verdeelRonde(svc); assert.ok(gehaald.includes(`blobs/${b.rel}`)); assert.ok(!gehaald.includes(`blobs/${a.rel}`));
  assert.ok(!fs.existsSync(a.abs));
});
test("een controle van vóór het neerzetten bewijst niets", async () => {
  aan(); const a = await oud(); for (const s of [AMS, PAR]) db.prepare("INSERT INTO backup_vakken VALUES (?,?,?)").run(kenmerk(s), vakVan(a.rel), Date.now() - DAG);
  const o = object(PAR, a.rel); o.body = Buffer.from(o.body!); o.body[50] ^= 1; await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
});
test("geopend, gewijzigd, vastgezet of uitgezet terwijl hij bezig is: het bestand blijft", async () => {
  const tijdens = async (wat: (a: { rel: string; abs: string; inhoud: Buffer }) => void) => {
    aan(); vergeetVaste(svc); const a = await oud(), s = svc.stores[1] as Store, head = S3Store.prototype.head.bind(s); let keer = 0;
    s.head = async (k: string) => { const r = await head(k); if (k.endsWith(a.rel)) { keer++; wat(a); } return r; };
    await verdeelRonde(svc); assert.equal(keer, 1); s.head = head; return fs.existsSync(a.abs);
  };
  const nu = () => Date.now() / 1000;
  assert.equal(await tijdens(() => {}), false, "zonder ingrijpen gaat hij weg");
  assert.ok(await tijdens((a) => fs.utimesSync(a.abs, nu(), fs.statSync(a.abs).mtimeMs / 1000)), "geopend op deze server");
  assert.ok(await tijdens((a) => db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 1)").run(a.rel, Date.now())), "geopend door iemand, via een andere server");
  assert.ok(await tijdens((a) => fs.writeFileSync(a.abs, a.inhoud)), "opnieuw geschreven");
  assert.ok(await tijdens((a) => db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(a.rel)), "moet weer naar de opslag");
  assert.ok(await tijdens((a) => { const id = db.prepare("SELECT id FROM files WHERE path = ?").pluck().get(a.rel); db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?, 1, 'snel')").run(id); }), "iemand koos altijd snel");
  assert.ok(await tijdens(() => uit()), "uitgezet");
  assert.ok(await tijdens(() => kies({ bestanden: { wijze: "snel", dagen: 90 }, mail: { wijze: "snel", dagen: 90 }, fotos: { wijze: "snel", dagen: 90 } })), "alle bestanden op altijd snel"); kies(null);
  assert.ok(await tijdens(() => { mist = true; }), "er kwam een server bij die dit niet kent"); mist = false;
});
test("wisselt de leiding halverwege, of valt de server uit: niets kwijt, en de volgende ronde gaat verder", async () => {
  aan(); const lijst = [await oud(), await oud(), await oud()], s = svc.stores[1] as Store, head = S3Store.prototype.head.bind(s); let keer = 0;
  s.head = async (k: string) => { if (++keer === 2) leider = false; return head(k); };
  await verdeelRonde(svc); assert.equal(lijst.filter((x) => fs.existsSync(x.abs)).length, 0, "elke server doet zijn eigen schijf, of hij nu de leiding heeft of niet");
  for (const x of lijst) assert.ok(object(AMS, x.rel).body && object(PAR, x.rel).body);
  // De database gaat dicht (de server stopt): wat al weg was staat op de lijst, de rest staat er nog.
  leider = true; const twee = [await oud(), await oud()]; keer = 0; s.head = async (k: string) => { if (++keer === 2) svc.db = null; return head(k); };
  await verdeelRonde(svc).catch(() => null); svc.db = db; const weg = twee.filter((x) => !fs.existsSync(x.abs)); assert.equal(weg.length, 1); assert.ok(new Elders(svc.dataDir).has(weg[0].rel));
});
test("de zeven dagen gelden ook na een herstart en na een wissel van leiding", async () => {
  const nu = Date.now(), a = await oud(); assert.equal(await vanzelfRonde(svc, nu), true); const v = leesVanzelf(svc)!; assert.equal(v.vanaf, nu + BEDENKTIJD);
  await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs));
  const ander = await server([AMS, PAR], svc.dataDir); // dezelfde schijf, een nieuw begin
  for (const s of [svc, ander]) { assert.equal(await vanzelfRonde(s, nu + 3 * DAG), false, "niet nog eens"); await verdeelRonde(s, nu + 7 * DAG - 1000); }
  assert.deepEqual(leesVanzelf(ander), v); assert.ok(fs.existsSync(a.abs)); assert.equal(vanzelfNu(ander, v.vanaf - 1), false); assert.equal(vanzelfNu(ander, v.vanaf), true); assert.equal(meldingen().length, 1);
  aan(); await verdeelRonde(ander); assert.ok(!fs.existsSync(a.abs));
});

// ───────── Aankondigen ─────────

test("een bestaande cloud krijgt één bericht, met hoeveel het vrijmaakt en hoe je weigert", async () => {
  await oud(); const nu = Date.UTC(2026, 11, 31, 12); assert.equal(await vanzelfRonde(svc, nu), true); const [m] = meldingen();
  assert.equal(m.titel, "Je cloud maakt vanaf 7 januari zelf ruimte"); assert.equal(m.link, "instellingen/opslagsoorten"); assert.ok(m.tekst.length < 500);
  for (const w of ["drie maanden", "van je servers af", "Er raakt niets kwijt", "langer", "kies Niet doen", "bijna vol"]) assert.ok(m.tekst.includes(w), w);
  assert.match(bericht(nu, 12.3e9).tekst, /ongeveer 12 GB/); assert.ok(bericht(nu, 999e9).tekst.length < 500);
  const en = vertaalBericht("en", bericht(nu, 12.3e9).tekst), kop = vertaalBericht("en", m.titel); assert.doesNotMatch(en, /servers af|Tik op/); assert.match(en, /about 12 GB/); assert.match(kop, /January/); assert.ok(en.length < 500);
  uit(); assert.equal(await vanzelfRonde(svc, nu + 90 * DAG), false, "wie weigert hoort er niets meer over"); assert.equal(meldingen().length, 1);
});
test("een nieuwe cloud begint meteen en zonder bericht", async () => {
  oudste(3600e3); const nu = Date.now(); assert.equal(await vanzelfRonde(svc, nu), true); assert.deepEqual(leesVanzelf(svc), { stand: "aan", vanaf: nu }); assert.equal(meldingen().length, 0);
});
test("bij twijfel is een cloud niet nieuw", async () => {
  const wel = async (waarom: string) => { assert.equal(await vanzelfRonde(svc), true, waarom); assert.equal(meldingen().length, 1, waarom); assert.ok(leesVanzelf(svc)!.vanaf > Date.now() + 6 * DAG, waarom); setSetting(VANZELF, ""); db.exec("DELETE FROM meldingen"); };
  const lid = () => db.prepare("INSERT INTO users (id, name, status, session_gen, created, updated) VALUES (7, 'Sam', 'active', 0, ?, ?)").run(Date.now(), Date.now());
  oudste(400 * DAG); lid(); await wel("een oude cloud van één persoon waar vandaag iemand bij kwam");
  oudste(3600e3); db.exec("DELETE FROM cluster_events"); await wel("niets bekend");
  oudste(3600e3); await oud(); db.exec("UPDATE files SET created = " + Date.now()); await wel("er zou meteen iets weggaan");
});
test("niet aankondigen als er al gekozen is, als het niet kan, of als iemand anders de leiding heeft", async () => {
  const niet = async (waarom: string) => { assert.equal(await vanzelfRonde(svc), false, waarom); assert.equal(getSetting(VANZELF) || "", "", waarom); assert.equal(meldingen().length, 0, waarom); };
  profiel({ opslag: 2 }); await niet("profiel"); profiel(null);
  const k = (w: string) => ({ wijze: w, dagen: 90 }); kies({ fotos: k("snel"), mail: k("goedkoop"), bestanden: k("snel") }); await niet("elke soort gekozen"); kies(null);
  mist = true; await niet("een oudere server"); mist = false; leider = false; await niet("niet de leider"); leider = true;
  setSetting("onderdelen_dienst", JSON.stringify({ "zelf-ruimte": false })); await niet("niet in het pakket"); assert.equal(waaromNiet(svc), "pakket"); setSetting("onderdelen_dienst", "");
  svc.cfg.stores = [PAR]; await niet("één opslag"); svc.cfg.stores = [PAR, { ...PAR, name: "scaleway-fr-par", bucket: "b" }]; await niet("één plek"); assert.equal(waaromNiet(svc), "plek");
  svc.cfg.stores = ["eu-west-1", "eu-north-1"].map((r) => maak(`aws-${r}`, "backup", r)); await niet("ophalen kan geld kosten"); assert.equal(waaromNiet(svc), "prijs");
  svc.cfg.stores = [svc.cfg.stores[0], maak("zolder", "backup", "", { eigen: "zolder" })]; assert.equal(waaromNiet(svc), null, "van je eigen machine ophalen is gratis");
  svc.cfg.stores = [AMS, HEL]; assert.equal(waaromNiet(svc), null); svc.cfg.stores = [AMS, PAR];
  kies({ fotos: k("snel"), mail: k("profiel"), bestanden: k("snel") }); assert.equal(await vanzelfRonde(svc), true, "mail volgt een profiel dat er niet is"); assert.equal(meldingen().length, 1);
});
test("wie huurt bij een aanbieder krijgt hetzelfde bericht, zonder kosten te noemen", async () => {
  svc.cfg.providers = { x: { api: "https://dienst.example" } }; await oud(); assert.equal(await vanzelfRonde(svc), true); const [m] = meldingen() as { titel: string; tekst: string }[];
  assert.match(m.tekst, /Je abonnement wordt er niet duurder van/); assert.doesNotMatch(m.tekst, /iets kosten/); assert.doesNotMatch(vertaalBericht("en", m.tekst), /abonnement|servers af/); assert.ok(leesVanzelf(svc)!.vanaf > Date.now() + 6 * DAG); svc.cfg.providers = {};
  const duur = ["eu-west-1", "eu-north-1"].map((r) => maak(`aws-${r}`, "backup", r)); svc.cfg.stores = duur; assert.equal(vanzelfStand(svc).kan, true, "je eigen rekening");
  setSetting("dienst_report", JSON.stringify({ url: "https://dienst.example", orderId: "o", token: "t" })); assert.equal(vanzelfStand(svc).kan, false, "ook met alleen servers bij Scaleway betaalt de aanbieder"); setSetting("dienst_report", ""); svc.cfg.stores = [AMS, PAR];
});
test("de aanbieder zet het uit in een pakket: er gaat niets meer af, en je eigen keuze blijft bewaard", async () => {
  aan(); const a = await oud(); setSetting("onderdelen_dienst", JSON.stringify({ "zelf-ruimte": false })); await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs)); assert.equal(vanzelfNu(svc), false); assert.equal(leesVanzelf(svc)!.stand, "aan");
  profiel({ opslag: 2 }); await verdeelRonde(svc); assert.ok(fs.existsSync(a.abs), "ook niet door een profiel"); profiel(null);
  setSetting("onderdelen_dienst", "{}"); await verdeelRonde(svc); assert.ok(!fs.existsSync(a.abs), "staat het er weer bij, dan geldt weer wat er stond");
});
test("wie huurt ziet geen prijzen of servers, kan ja of nee zeggen en verder niets kiezen", async () => {
  const app = Fastify(); app.addHook("onRequest", async (r) => { r.userId = 1; }); soortenRoutes(app, () => svc); const pad = "/api/cluster/opslagsoorten", vraag = async (method: "GET" | "PUT" | "POST", url: string, payload?: object) => app.inject({ method, url: pad + url, payload });
  svc.cfg.providers = { x: { api: "https://dienst.example" } };
  const beeld = (await vraag("GET", "")).json(); assert.equal(beeld.enabled, false); assert.equal(beeld.vanzelf.kan, true); assert.deepEqual(Object.keys(beeld).sort(), ["beheerd", "enabled", "log", "opties", "vanzelf"]);
  assert.equal((await vraag("PUT", "/vanzelf", { stand: "vraag" })).statusCode, 409); assert.equal((await vraag("PUT", "/vanzelf", { stand: "uit" })).statusCode, 200); assert.equal(leesVanzelf(svc)!.stand, "uit"); assert.equal(await vanzelfRonde(svc), false, "nee blijft nee");
  const k = { wijze: "archief", dagen: 90 }; assert.equal((await vraag("PUT", "", { fotos: k, mail: k, bestanden: k })).statusCode, 409); assert.equal((await vraag("POST", "/nu", { hoeveel: "zoveel", server: null })).statusCode, 409); assert.deepEqual((await vraag("GET", "/servers")).json(), { servers: [] });
  setSetting("onderdelen_dienst", JSON.stringify({ "zelf-ruimte": false })); const nee = await vraag("PUT", "/vanzelf", { stand: "aan" }); assert.equal(nee.statusCode, 409); assert.match(nee.json().message ?? nee.json().error, /niet in je pakket/);
  setSetting("onderdelen_dienst", ""); assert.equal((await vraag("PUT", "/vanzelf", { stand: "aan" })).statusCode, 200); assert.equal(vanzelfNu(svc), true);
  svc.cfg.stores = ["eu-west-1", "eu-north-1"].map((r) => maak(`aws-${r}`, "backup", r)); assert.equal((await vraag("GET", "")).json().vanzelf.kan, false, "ophalen kan de aanbieder geld kosten"); await vraag("PUT", "/vanzelf", { stand: "uit" }); assert.equal((await vraag("PUT", "/vanzelf", { stand: "aan" })).statusCode, 409);
  svc.cfg.stores = [AMS, PAR]; svc.cfg.providers = {}; await app.close();
});
test("lukt het bericht niet, dan is er ook geen datum", async () => {
  const eerst = runtime.featureMissing; runtime.featureMissing = (naam: string) => naam === "meldingen-v1"; assert.equal(await vanzelfRonde(svc), false); assert.equal(getSetting(VANZELF) || "", ""); runtime.featureMissing = eerst;
  assert.equal(await vanzelfRonde(svc), true);
});

test("nu verplaatsen: elke server begint meteen, niet alleen de hoofdserver", async () => {
  aan(); const reserve = await server([AMS, PAR]), a = await oud(); opSchijf(reserve, a.rel, a.inhoud);
  const weg = async (s: any) => { for (let i = 0; i < 100 && fs.existsSync(path.join(s.dataDir, a.rel)); i++) await new Promise((r) => setTimeout(r, 50)); return !fs.existsSync(path.join(s.dataDir, a.rel)); };
  const net = (s: any) => { s.timers.verdeel = Date.now(); }; for (const s of [svc, reserve]) { verdeel(s); while (s.verdeelt) await new Promise((r) => setTimeout(r, 20)); }
  for (const s of [svc, reserve]) { opSchijf(s, a.rel, a.inhoud); net(s); verdeel(s); assert.equal(s.verdeelt, false, "nog lang niet aan de beurt"); }
  nuOveral(svc); leider = false; for (const s of [reserve, svc]) { verdeel(s); assert.ok(await weg(s)); }
});

// ───────── Zelf kiezen: eerst vragen, één keer en per server ─────────

const kiesVraag = () => setSetting(VANZELF, JSON.stringify({ stand: "vraag", vanaf: 0 })), houdt = (id = "n-een") => zetServerMee(svc, id, false, ["n-een", "n-twee", "n-drie"]);
const eenKeer = (hoeveel: "gewoon" | "zoveel", server: string | null = null, at = Date.now()) => zetOpdracht(svc, { at, hoeveel, server });
const er = (x: { abs: string }) => fs.existsSync(x.abs);

test("elke keuze naast elke andere: de sterkste wint, en wat iemand snel wil gaat nooit weg", async () => {
  const k = (wijze: string) => ({ fotos: { wijze: "profiel", dagen: 90 }, mail: { wijze: "profiel", dagen: 90 }, bestanden: { wijze, dagen: 90 } });
  /** Hoe een bestand van 200 dagen oud (lang) en van 5 dagen (kort) het doet. null: het blijft, wat er ook gebeurt. */
  type Uit = "blijft" | "lang" | "kort";
  const verwacht = (map: string, soort: string, houd: boolean, stand: string, prof: number | null, op: string): Uit => {
    if (map === "snel") return "blijft";
    if (map === "goedkoop") return "kort"; // al na een dag
    if (soort === "snel") return "blijft";
    if (soort === "goedkoop") return op === "zoveel" ? "kort" : "lang";
    if (houd) return "blijft";
    if (prof === 0) return "blijft"; // het profiel houdt alles bij de hand; ook een opdracht haalt dan niets weg
    if (op === "zoveel") return "kort";
    return stand === "aan" || op === "gewoon" ? "lang" : stand === "uit" || stand === "vraag" || stand === "straks" && prof === null || stand === "" && prof === null ? "blijft" : "lang";
  };
  const lang = await oud(), kort = await oud({ dagen: 5 }), fout: string[] = []; let keer = 0;
  // Alles staat goed in de opslag en is al nagekeken, dus het gaat hier alleen om de keuze.
  for (const s of [AMS, PAR]) for (const b of [lang, kort]) { object(s, b.rel).at = Date.now() - 30 * DAG; db.prepare("INSERT INTO backup_vakken VALUES (?,?,?)").run(kenmerk(s), vakVan(b.rel), Date.now()); }
  for (const map of ["", "snel", "goedkoop"]) for (const soort of ["profiel", "snel", "goedkoop"]) for (const houd of [false, true]) for (const stand of ["", "straks", "aan", "vraag", "uit"]) for (const prof of [null, 0, 2]) for (const op of ["", "gewoon", "zoveel"]) {
    db.exec("DELETE FROM opslag_vast"); if (map) for (const b of [lang, kort]) db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?, 1, ?)").run(db.prepare("SELECT id FROM files WHERE path = ?").pluck().get(b.rel), map);
    kies(soort === "profiel" ? null : k(soort)); setSetting("opslag_servers", ""); if (houd) houdt(); profiel(prof === null ? null : { opslag: prof });
    if (stand === "") setSetting(VANZELF, ""); else if (stand === "straks") aan(Date.now() + 5 * DAG); else if (stand === "aan") aan(); else if (stand === "vraag") kiesVraag(); else uit();
    if (op) eenKeer(op as "gewoon"); else zetOpdracht(svc, null);
    svc.elders.eraf(svc.elders.lijst); opSchijf(svc, lang.rel, lang.inhoud); opSchijf(svc, kort.rel, kort.inhoud, 5); vergeetVaste(svc);
    await verdeelRonde(svc); keer++;
    const wil = verwacht(map, soort, houd, stand, prof, op), kreeg = er(lang) ? "blijft" : er(kort) ? "lang" : "kort";
    if (wil !== kreeg) fout.push(`${JSON.stringify({ map, soort, houd, stand, prof, op })}: ${kreeg}, hoort ${wil}`);
  }
  assert.equal(keer, 810); assert.deepEqual(fout.slice(0, 10), [], `${fout.length} fout`);
});

test("eerst vragen: er gaat niets weg tot iemand ja zegt, en dan alleen wat er toen al af kon", async () => {
  kiesVraag(); const a = await oud(), b = await oud({ dagen: 88 }), jong = await oud({ dagen: 3 });
  await verdeelRonde(svc); assert.ok([a, b, jong].every(er)); profiel({ opslag: 2 }); await verdeelRonde(svc); assert.ok([a, b, jong].every(er), "ook niet door een profiel"); profiel(null);
  eenKeer("gewoon"); await verdeelRonde(svc, Date.now() + 2.5 * DAG); assert.deepEqual([a, b, jong].map(er), [false, true, true], "wat pas daarna drie maanden oud werd, hoort niet bij dit ja");
  const later = await oud(); await verdeelRonde(svc, Date.now() + 4 * DAG); assert.ok(er(later), "een ja geldt niet voor altijd"); assert.deepEqual(svc.gehaald, [], "en er komt niets terug");
});
test("zoveel mogelijk: alles boven 1 MB dat een dag niet open was; wat na de opdracht open was blijft", async () => {
  uit(); const kort = await oud({ dagen: 2 }), net = await oud({ dagen: 0.5 }), klein = await oud({ size: MB / 2 }), vaak = await oud(), open = await oud();
  db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 20)").run(vaak.rel, Date.now() - 3 * DAG); db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 1)").run(open.rel, Date.now() - 3600e3);
  const som = await kanVrij(svc); assert.equal(som.zoveel, 4 * MB); assert.equal(som.gewoon, 0, "vaak geopend en pas nog open"); assert.ok([kort, net, klein, vaak, open].every(er), "uitrekenen haalt niets weg");
  eenKeer("zoveel"); await verdeelRonde(svc, Date.now() + 2 * DAG); assert.deepEqual([kort, net, klein, vaak, open].map(er), [false, true, true, false, true]);
  assert.equal(leesVanzelf(svc)!.stand, "uit", "de schakelaar verandert er niet van");
});
test("een opdracht slaat de controle van de kopieën niet over", async () => {
  uit(); eenKeer("zoveel"); const een = await oud({ waar: [AMS] }), stuk = await oud(), o = object(PAR, stuk.rel); o.body = Buffer.from(o.body!); o.body[o.body.length - 100] ^= 1;
  const wacht = await oud(); db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(wacht.rel); assert.equal((await verdeelRonde(svc))?.meer, false); assert.ok([een, stuk, wacht].every(er));
  profiel({ opslag: 0, kopie: 0 }); const goed = await oud(); await verdeelRonde(svc); assert.ok(er(goed), "met één back-up blijft alles op de server");
});
test("een opdracht gaat meteen door tot er niets meer af gaat, en zet zichzelf klaar", async () => {
  uit(); const a = await oud(), nog = async () => { for (let i = 0; i < 100 && svc.verdeelt; i++) await new Promise((r) => setTimeout(r, 20)); }; zetOpdracht(svc, { at: Date.now(), hoeveel: "zoveel", server: null });
  assert.equal((await ruimteHier(svc, false)).bezig, true); nuOveral(svc); verdeel(svc); await nog(); assert.ok(!er(a)); assert.equal(svc.timers.verdeel, 0, "nog een ronde"); assert.equal(svc.opdrachtKlaar, 0);
  verdeel(svc); await nog(); const s = await ruimteHier(svc, false); assert.equal(s.bezig, false); assert.equal(s.eraf.aantal, 1); assert.ok(s.eraf.bytes! >= 2 * MB);
});
test("ingetrokken of op uit gezet terwijl hij bezig is: het bestand blijft", async () => {
  const tijdens = async (wat: () => void) => { zetOpdracht(svc, { at: Date.now(), hoeveel: "zoveel", server: null }); const a = await oud(), s = svc.stores[1] as Store, head = S3Store.prototype.head.bind(s); s.head = async (k: string) => { const r = await head(k); if (k.endsWith(a.rel)) wat(); return r; }; await verdeelRonde(svc); s.head = head; return er(a); };
  uit(); assert.equal(await tijdens(() => {}), false); assert.ok(await tijdens(() => zetOpdracht(svc, null))); assert.ok(await tijdens(() => houdt()), "deze server doet niet meer mee");
});

test("een server die niet meedoet houdt alles, en haalt terug wat er al af was; de andere gaat gewoon door", async () => {
  aan(); const twee = await server([AMS, PAR], undefined, "n-twee"), a = await oud(); opSchijf(twee, a.rel, a.inhoud); const daar = { abs: path.join(twee.dataDir, a.rel) };
  houdt("n-twee"); for (const s of [svc, twee]) await verdeelRonde(s); assert.ok(!er(a)); assert.ok(er(daar)); assert.deepEqual(twee.gehaald, []);
  eenKeer("zoveel"); await verdeelRonde(twee); assert.ok(er(daar), "ook een opdracht voor alle servers slaat hem over"); assert.deepEqual(await kanVrij(twee), { gewoon: 0, zoveel: 0 });
  houdt("n-een"); await verdeelRonde(svc); assert.deepEqual(svc.gehaald, [a.rel]); assert.equal(svc.elders.lijst.length, 0);
  // De keuze gaat alleen over de schijf van deze server; in de opslag geldt hij niet.
  assert.equal(tempo(svc, new Map())(F), STANDAARD); assert.equal(tempo(svc, new Map(), { hier: true })(F), null);
});
test("wordt de schijf krap, dan kijkt een server meteen, en alleen wat mag gaat eraf", async () => {
  const nog = async () => { for (let i = 0; i < 100 && svc.verdeelt; i++) await new Promise((r) => setTimeout(r, 20)); }, echt = fs.statfsSync, stil = async () => { verdeel(svc); await nog(); };
  let over = 500; (fs as any).statfsSync = () => ({ blocks: 1000, bavail: over, bsize: MB });
  try {
    aan(); const a = await oud({ dagen: 10 }); await stil(); assert.ok(er(a), "ruimte genoeg: na tien dagen blijft het nog staan"); assert.ok(svc.timers.verdeel > 0);
    over = 100; await stil(); assert.ok(er(a), "hij kijkt hooguit elke minuut"); svc.timers.verdeelKijk = 0; await stil(); assert.ok(!er(a), "niet pas na zes uur");
    // Bij een schijf die krap blijft begint er niet telkens een extra ronde.
    const b = await oud({ dagen: 10 }); svc.timers.verdeelKijk = 0; svc.timers.verdeelWordtKrap = 0; await stil(); assert.ok(er(b));
    over = 500; svc.timers.verdeelKijk = 0; await stil(); assert.ok(er(b)); uit(); over = 100; svc.timers.verdeelKijk = 0; svc.timers.verdeelWordtKrap = 0; await stil(); assert.equal(svc.timers.verdeel > 0, true); assert.ok(er(b), "uit is uit, ook als het krap is");
  } finally { (fs as any).statfsSync = echt; }
});
test("krap: een keuze die tijdens de ronde verandert telt voor elk bestand dat nog moet", async () => {
  const echt = fs.statfsSync; (fs as any).statfsSync = () => ({ blocks: 1000, bavail: 100, bsize: MB });
  const tijdens = async (wat: () => void) => { aan(); kies(null); const l = [await oud({ dagen: 12 }), await oud({ dagen: 11 }), await oud({ dagen: 10 })], s = svc.stores[1] as Store, head = S3Store.prototype.head.bind(s); s.head = async (k: string) => { const r = await head(k); if (k.endsWith(l[1].rel)) wat(); return r; }; await verdeelRonde(svc); s.head = head; return l.map(er); };
  try {
    assert.deepEqual(await tijdens(() => {}), [false, false, false]);
    assert.deepEqual(await tijdens(uit), [false, true, true], "uitgezet"); assert.deepEqual(await tijdens(() => kies({ bestanden: { wijze: "snel", dagen: 90 } })), [false, true, true], "altijd bij de hand");
    assert.deepEqual(await tijdens(() => houdt()), [false, true, true], "deze server doet niet meer mee");
  } finally { (fs as any).statfsSync = echt; }
});
test("een opdracht voor één server laat de andere met rust", async () => {
  uit(); const twee = await server([AMS, PAR], undefined, "n-twee"), a = await oud(); opSchijf(twee, a.rel, a.inhoud);
  eenKeer("gewoon", "n-twee"); for (const s of [svc, twee]) await verdeelRonde(s); assert.ok(er(a)); assert.ok(!fs.existsSync(path.join(twee.dataDir, a.rel)));
});
test("wordt een server vervangen, dan houdt de nieuwe alles als de oude dat deed, en gaat een opdracht mee", () => {
  houdt("n-een"); eenKeer("zoveel", "n-een"); erfServer(svc, "n-een", "n-drie"); assert.equal(doetServerMee(svc, "n-drie"), false); assert.equal(doetServerMee(svc, "n-twee"), true); assert.equal(leesOpdracht(svc)!.server, "n-drie");
  erfServer(svc, "n-twee", "n-vier"); assert.equal(doetServerMee(svc, "n-vier"), true); erfServer(svc, "n-een", undefined);
  zetServerMee(svc, "n-drie", true, ["n-twee", "n-drie"]); assert.equal(getSetting("opslag_servers"), "{}", "wat weg is blijft niet staan"); assert.equal(doetServerMee(svc, "n-drie"), true);
});
test("onleesbare of vreemde instellingen halen niets weg", async () => {
  uit(); const a = await oud(); for (const t of ["{kapot", '{"at":1}', '{"at":"x","hoeveel":"zoveel","server":null}', JSON.stringify({ at: Date.now(), hoeveel: "alles", server: null }), JSON.stringify({ at: Date.now() + DAG, hoeveel: "zoveel", server: null }), JSON.stringify({ at: Date.now(), hoeveel: "zoveel" })]) { setSetting("opslag_opdracht", t); await verdeelRonde(svc); assert.ok(er(a), t); }
  setSetting("opslag_opdracht", ""); setSetting("opslag_servers", "{kapot"); assert.equal(doetServerMee(svc, "n-een"), true);
});

test("terug omdat iemand het opende telt; wat de cloud zelf ophaalt niet", async () => {
  aan(); const a = await oud(), b = await oud(); await verdeelRonde(svc); assert.equal(svc.elders.lijst.length, 2);
  Object.assign(svc, { fetching: new Map(), inArchief: new Map(), zoektocht: { gevonden() {}, nergens() {}, heeftNiet() {} }, raft: { isLeader: () => false, leader: () => undefined, members: [] } });
  svc.terug.gevraagd.add(a.rel); assert.deepEqual(await Promise.all([fetchBlob(svc, a.rel), fetchBlob(svc, a.rel), fetchBlob(svc, b.rel)]), [true, true, true]); await new Promise((r) => setImmediate(r));
  assert.deepEqual(svc.terug.som(), { aantal: 1, bytes: 2 * MB }); assert.deepEqual(new Teruggehaald(svc.dataDir).som(), { aantal: 1, bytes: 2 * MB }, "ook na een herstart");
  assert.equal(svc.terug.som(Date.now() + 40 * DAG).aantal, 0, "alleen de laatste dertig dagen"); assert.equal(svc.elders.lijst.length, 0);
});

test("de vraag komt pas als het de moeite is, hooguit één keer per week, en niet na een ander antwoord", async () => {
  const st = (gewoon: number, totaal: number | null = 100e9) => [{ id: "a", naam: "A", hier: true, mee: true, stand: { eraf: { aantal: 0, bytes: 0 }, terug: { aantal: 0, bytes: 0 }, bezig: false, kan: { gewoon, zoveel: gewoon }, totaal } }];
  assert.equal(genoeg(st(4.9e9)), false); assert.equal(genoeg(st(5e9, 1e12)), true); assert.equal(genoeg(st(2e9, 40e9)), true, "5% van een kleine schijf"); assert.equal(genoeg(st(0, 0)), false); assert.equal(genoeg(st(2e9, null)), false); assert.equal(genoeg([{ ...st(0)[0], stand: null }]), false);
  assert.match(vraagTekst([...st(8e9), ...st(4.4e9)]).titel, /ongeveer 12 GB/); assert.doesNotMatch(vertaalBericht("en", vraagTekst(st(8e9)).titel), /Je cloud/); assert.ok(vertaalBericht("en", vraagTekst(st(8e9)).tekst).startsWith("Your servers"));
  // Een schijf die klein genoeg is om met één bestand boven 5% te komen.
  const { schijfmeter } = await import("../src/schijfruimte.js"), echt = schijfmeter.ruimte; schijfmeter.ruimte = () => ({ totaal: 20 * MB, vrij: 15 * MB }) as any; svc.nodes = () => [{ id: "n-een", kind: "data", provider: "hetzner", region: "fsn1" }]; svc.due = () => true;
  const vragen = () => (db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.ruimtevraag'").pluck().get() as number), nu = Date.now();
  try {
    const a = await oud(); uit(); assert.equal(await vraagRonde(svc, nu), false); aan(); assert.equal(await vraagRonde(svc, nu), false, "wie het vanzelf laat gaan krijgt geen vraag"); kiesVraag();
    leider = false; assert.equal(await vraagRonde(svc, nu), false); leider = true; mist = true; assert.equal(await vraagRonde(svc, nu), false); mist = false; houdt(); assert.equal(await vraagRonde(svc, nu), false, "de enige server houdt alles"); setSetting("opslag_servers", "");
    assert.equal(await vraagRonde(svc, nu), true); assert.equal(vragen(), 1); await verdeelRonde(svc); assert.ok(er(a), "geen antwoord is nee");
    assert.equal(await vraagRonde(svc, nu + 6 * DAG), false); assert.equal(await vraagRonde(svc, nu + 7 * DAG), true); assert.equal(vragen(), 2); assert.equal(getSetting("opslag_gevraagd"), String(nu + 7 * DAG));
    eenKeer("gewoon"); await verdeelRonde(svc); assert.ok(!er(a)); assert.equal(await vraagRonde(svc, nu + 15 * DAG), false, "er is niets meer wat eraf kan");
  } finally { schijfmeter.ruimte = echt; }
});
