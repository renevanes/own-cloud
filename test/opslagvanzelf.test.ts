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
const { EncryptStream, encryptedSize } = await import("../src/cluster/crypto.js");
const { S3Store, kenmerk } = await import("../src/cluster/stores.js");
const { STANDAARD, TEMPO, plekVan, rijp, teVerplaatsen } = await import("../src/cluster/lagen.js");
const { Elders, tempo, verdeelRonde, vergeetVaste } = await import("../src/cluster/verdelen.js");
const { vakVan } = await import("../src/cluster/vakken.js");
const { VANZELF, NU, leesVanzelf, vanzelfNu, nuOveral, BEDENKTIJD } = await import("../src/opslag/vanzelf.js");
const { bericht, vanzelfRonde, waaromNiet } = await import("../src/opslag/vanzelfronde.js");
const { verdeel } = await import("../src/cluster/service/bestanden.js");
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
runtime.isLeader = () => leider; runtime.featureMissing = (naam: string) => mist && naam === "opslag-vanzelf-v1"; runtime.featuresBlocked = () => null;

/** Een server met een eigen schijf en deze opslagplaatsen. */
async function server(configs: StoreConfig[], dir = path.join(tmp, `server-${++n}`)) {
  fs.mkdirSync(dir, { recursive: true }); const timers: Record<string, number> = {};
  for (const c of configs) if (!s3.buckets.has(c.bucket!)) await new S3Store(c).createBucket(c.purpose === "backup");
  return { db, dataDir: dir, timers, elders: new Elders(dir), stores: configs.map((c) => new S3Store(c)), bronnen: [], cfg: { stores: configs, providers: {} }, keys: { blobs: sleutel }, raft: { isLeader: () => leider }, verdeelt: false, verdeling: null,
    getSetting, setSettingRaw: setSetting, referencedBlobs: async () => db.prepare("SELECT path FROM files WHERE path IS NOT NULL").pluck().all(), due: (w: string, ms: number) => { if ((timers[w] ?? 0) + ms > Date.now()) return false; timers[w] = Date.now(); return true; },
    verdeelNu() { timers.verdeel = 0; }, haalOp(r: string[]) { this.gehaald.push(...r); }, gehaald: [] as string[], event() {}, gewonePrijs: () => 0.015, nodes: () => [] } as any;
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
  for (const k of [VANZELF, NU, "opslag_soorten", "plaats_voorkeur", "lagen_ooit", "cluster_mode"]) setSetting(k, "");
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
test("de standaard laat de soort opslag met rust, ook wat al goedkoop stond", () => {
  const l = (klasse?: string) => new Map([[AMS.name, new Map([[F, { key: F, size: MB, at: 1, klasse }]])], [PAR.name, new Map([[F, { key: F, size: MB, at: 1 }]])]]);
  for (const k of [undefined, "ONEZONE_IA"]) assert.deepEqual(teVerplaatsen(() => STANDAARD, AMS, l(k), () => null, Date.now()), []);
});

test("drie maanden is drie maanden, ook voor een heel groot bestand; wat je vaak opent blijft langer", () => {
  const nu = Date.now(), na = (dagen: number, size: number, g?: { laatst: number; dagen: number }) => rijp(STANDAARD, size, g, nu - dagen * DAG, nu, true);
  assert.equal(na(89, 500e6), false); assert.equal(na(91, 500e6), true); assert.equal(na(91, MB), true); assert.equal(rijp(TEMPO[2]!, 500e6, undefined, nu - 60 * DAG, nu, true), true, "bij een profiel wel eerder, zoals altijd");
  assert.equal(na(400, MB, { laatst: nu - 91 * DAG, dagen: 3 }), false);
});

// ───────── Weghalen ─────────

test("een oud bestand met twee goede kopieën gaat van de server; klein of recent blijft, en de opslag verandert niet", async () => {
  aan(); const a = await oud(), b = await oud({ dagen: 80 }), c = await oud({ size: MB / 2 });
  await verdeelRonde(svc);
  assert.deepEqual([a, b, c].map((x) => fs.existsSync(x.abs)), [false, true, true]); assert.deepEqual(new Elders(svc.dataDir).lijst, [a.rel], "onthouden, dus hij komt niet vanzelf terug");
  for (const s of [AMS, PAR]) { assert.equal(object(s, a.rel).klasse, undefined); assert.ok(object(s, a.rel).body); assert.equal(s3.buckets.get(s.bucket!)!.objects.get(`blobs/${a.rel}`)!.length, 1); }
  assert.equal(getSetting("lagen_ooit") || "", "");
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
  const b = await oud(); if (vakVan(b.rel) !== vakVan(a.rel)) { await verdeelRonde(svc); assert.deepEqual([...new Set(gehaald)], [`blobs/${b.rel}`]); }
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
  assert.ok(await tijdens((a) => { const id = db.prepare("SELECT id FROM files WHERE path = ?").pluck().get(a.rel); db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze, at) VALUES (?, 1, 'snel', 1)").run(id); }), "iemand koos altijd snel");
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
  svc.cfg.providers = { x: { api: "https://dienst.example" } }; await niet("de aanbieder beheert dit"); svc.cfg.providers = {};
  svc.cfg.stores = [PAR]; await niet("één opslag"); svc.cfg.stores = [PAR, { ...PAR, name: "scaleway-fr-par", bucket: "b" }]; await niet("één plek"); assert.equal(waaromNiet(svc), "plek");
  svc.cfg.stores = ["eu-west-1", "eu-north-1"].map((r) => maak(`aws-${r}`, "backup", r)); await niet("ophalen kan geld kosten"); assert.equal(waaromNiet(svc), "prijs");
  svc.cfg.stores = [svc.cfg.stores[0], maak("zolder", "backup", "", { eigen: "zolder" })]; assert.equal(waaromNiet(svc), null, "van je eigen machine ophalen is gratis");
  svc.cfg.stores = [AMS, HEL]; assert.equal(waaromNiet(svc), null); svc.cfg.stores = [AMS, PAR];
  kies({ fotos: k("snel"), mail: k("profiel"), bestanden: k("snel") }); assert.equal(await vanzelfRonde(svc), true, "mail volgt een profiel dat er niet is"); assert.equal(meldingen().length, 1);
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
