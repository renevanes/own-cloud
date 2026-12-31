/**
 * De noodregel: een schijf die bijna vol is, of waar de database niet op terug past. Dit gaat vooral over wat er dan níet weg mag: een kopie die niet klopt,
 * een opslag die geen antwoord geeft, en alles op één plek terwijl de cloud gewoon draait.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nood-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: tmp, MAIL_DOMAINS: "nood.test", MAIL_FROM: "rene@nood.test" });
const { db, getSetting, setSetting } = await import("../src/db.js");
await import("../src/server.js");
const { EncryptStream, encryptedSize } = await import("../src/cluster/crypto.js");
const { S3Store, kenmerk, makeStore } = await import("../src/cluster/stores.js");
const { Elders } = await import("../src/cluster/verdelen.js");
const { duurVak } = await import("../src/cluster/vakken.js");
const { leesboek, vergeetLeesboek } = await import("../src/cluster/leesboek.js");
const { maakPlaats } = await import("../src/cluster/plaats.js");
const { MIS_MAX, noodNakijken, noodRuimte } = await import("../src/cluster/noodruimte.js");
const { leesNood, noodNu, vastgelopen } = await import("../src/cluster/noodstand.js");
const { noodChecks } = await import("../src/cluster/noodcontrole.js");
const { eisPlaatsVoorBackup, schijfRonde } = await import("../src/cluster/schijfwacht.js");
const { schijfCheck } = await import("../src/health.js");
const { schijfmeter } = await import("../src/schijfruimte.js");
const { VANZELF } = await import("../src/opslag/vanzelf.js");
const { fakeS3 } = await import("./helpers/fake-s3.js");
type StoreConfig = import("../src/cluster/stores.js").StoreConfig;
type Bestand = { rel: string; abs: string; inhoud: Buffer };

const DAG = 864e5, MB = 1024 ** 2, GROOT = 2 * MB, TOTAAL = 100 * MB, sleutel = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, echt = schijfmeter.ruimte;
const maak = (name: string, purpose: "replica" | "backup", region: string, over: Partial<StoreConfig> = {}): StoreConfig => ({ name, type: "s3", purpose, region, endpoint, bucket: name, accessKey: "a", secretKey: "b", ...over });
const AMS = maak("scaleway-nl-ams", "replica", "nl-ams"), PAR = maak("scaleway-fr-par-backup", "backup", "fr-par"), PAR2 = maak("scaleway-fr-par", "replica", "fr-par"), HEL = maak("upcloud-kopie", "backup", "fi-hel1");
const stuk = (c: StoreConfig): StoreConfig => ({ ...c, endpoint: "http://127.0.0.1:9" });
db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER NOT NULL)");
after(async () => { schijfmeter.ruimte = echt; await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let n = 0, map = "";
beforeEach(async () => {
  for (const t of ["files", "blob_queue", "bestand_gebruik"]) db.exec(`DELETE FROM ${t}`);
  for (const k of [VANZELF, "opslag_servers", "opslag_soorten", "plaats_voorkeur"]) setSetting(k, "");
  s3.buckets.clear(); for (const c of [AMS, PAR, PAR2, HEL]) await new S3Store(c).createBucket(false);
  map = path.join(tmp, `server-${++n}`); fs.mkdirSync(map);
});

/** Een groot bestand op de schijf, zoveel dagen niet geopend, en in deze opslagplaatsen. */
async function groot(waar: StoreConfig[], dagen = 10, size = GROOT): Promise<Bestand> {
  const inhoud = crypto.randomBytes(size), hash = crypto.createHash("sha256").update(inhoud).digest("hex"), rel = `files/${hash.slice(0, 2)}/${hash}`, abs = path.join(map, rel), t = (Date.now() - dagen * DAG) / 1000;
  fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, inhoud); fs.utimesSync(abs, t, t);
  db.prepare("INSERT INTO files (user_id, name, size, sha256, path, created, updated) VALUES (1,?,?,?,?,1,1)").run(hash, size, hash, rel);
  for (const c of waar) await new S3Store(c).put(`blobs/${rel}`, Readable.from([inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(size));
  return { rel, abs, inhoud };
}
const maakStuk = (c: StoreConfig, b: Bestand) => { const o = s3.buckets.get(c.bucket!)!.objects.get(`blobs/${b.rel}`)!.at(-1)!; o.body = Buffer.from(o.body!); o.body[o.body.length - 100] ^= 1; };
const er = (...l: Bestand[]) => l.map((b) => fs.existsSync(b.abs));
/** De schijf: `vrij` bytes over nu, en elk bestand dat weggaat komt daarbij. */
function schijf(vrij: number) {
  const op = () => (fs.readdirSync(map, { recursive: true, withFileTypes: true })).filter((d) => d.isFile() && d.parentPath.includes("files")).reduce((a, d) => a + fs.statSync(path.join(d.parentPath, d.name)).size, 0), begin = op();
  schijfmeter.ruimte = () => ({ totaal: TOTAAL, vrij: vrij + begin - op() });
}

// ───────── Vóór het terughalen: er is geen database ─────────

const terughalen = (configs: StoreConfig[], doel: number, minstens = doel) => { const stores = configs.map((c) => makeStore(c)); return maakPlaats({ map, stores, dbKey: sleutel, doel, herstel: { stores, key: sleutel, minstens } }); };

test("één server met alle opslag op één plek: weg mag wat in twee opslagplaatsen is opgehaald en klopt, en het staat opgeschreven", async () => {
  const a = await groot([PAR, PAR2], 30), b = await groot([PAR, PAR2], 20), c = await groot([PAR, PAR2], 10), enkel = await groot([PAR], 40); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2], 4 * MB), true);
  assert.deepEqual(er(a, b, c, enkel), [false, false, true, true], "de oudste eerst, niet meer dan nodig, en één opslag is niet genoeg");
  assert.deepEqual(new Elders(map).lijst.sort(), [a.rel, b.rel].sort(), "anders haalt hij ze meteen weer op");
  const s = leesNood(map); assert.deepEqual(s.een.sort(), [a.rel, b.rel].sort()); assert.partialDeepStrictEqual(s.herstel, { aantal: 2, bytes: 2 * GROOT, een: 2, genoeg: true });
  assert.equal(noodNu(map)!.een, 2);
});

const klasse = (c: StoreConfig, b: Bestand, naam: string) => { s3.buckets.get(c.bucket!)!.objects.get(`blobs/${b.rel}`)!.at(-1)!.klasse = naam; };
test("de goedkope klasse staat in één gebouw: twee daarvan in één stad zijn nooit genoeg, met een gewone kopie erbij of in twee steden wel", async () => {
  const beide = await groot([PAR, PAR2], 90), kapot = await groot([PAR, PAR2, AMS], 80), een = await groot([PAR, PAR2], 5);
  for (const b of [beide, kapot]) klasse(PAR, b, "ONEZONE_IA"); klasse(PAR2, beide, "ONEZONE_IA"); klasse(PAR2, een, "ONEZONE_IA"); maakStuk(PAR2, kapot); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2], 3 * MB), true); assert.deepEqual(er(beide, kapot, een), [true, true, false]); assert.deepEqual(leesNood(map).een, [een.rel]);
  // De gewone kopie is stuk: dan telt een andere stad, ook als die in de goedkope klasse staat.
  klasse(AMS, kapot, "ONEZONE_IA"); schijf(MB); assert.equal(await terughalen([PAR, PAR2, AMS], 3 * MB), true); assert.deepEqual(er(beide, kapot), [true, false]); assert.deepEqual(leesNood(map).een, [een.rel]);
});

test("een kopie die niet klopt: er gaat niets van de schijf", async () => {
  const a = await groot([PAR, PAR2]), b = await groot([AMS, HEL]); maakStuk(PAR2, a); maakStuk(HEL, b); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2], 3 * MB), false); assert.equal(await terughalen([AMS, HEL], 3 * MB), false);
  assert.deepEqual(er(a, b), [true, true]); assert.deepEqual(new Elders(map).lijst, []); assert.equal(noodNu(map), undefined);
});

test("een opslag die geen antwoord geeft: er gaat niets van de schijf, ook niet als hij pas op het laatst wegvalt", async () => {
  const a = await groot([PAR, PAR2]); schijf(MB);
  assert.equal(await terughalen([PAR, stuk(PAR2)], 3 * MB), false); assert.deepEqual(er(a), [true]);
  const stores = [PAR, PAR2].map((c) => makeStore(c)); stores[1].head = async () => { throw new Error("geen antwoord"); };
  assert.equal(await maakPlaats({ map, stores, dbKey: sleutel, doel: 3 * MB, herstel: { stores, key: sleutel, minstens: 3 * MB } }), false); assert.deepEqual(er(a), [true]); assert.equal(noodNu(map), undefined);
});

test("twee plekken gaan voor, en zolang er opslag op een tweede plek is geldt de uitzondering niet", async () => {
  const een = await groot([PAR, PAR2], 90), twee = await groot([PAR, AMS], 5); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2, AMS], 3 * MB), true); assert.deepEqual(er(een, twee), [true, false]); assert.deepEqual(leesNood(map).een, []); assert.equal(leesNood(map).herstel!.een, 0);
  assert.equal(await terughalen([PAR, PAR2, AMS], 6 * MB), false); assert.deepEqual(er(een), [true]);
});

test("levert het samen te weinig op, dan blijft alles staan", async () => {
  const a = await groot([PAR, PAR2]), b = await groot([PAR, PAR2]); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2], 50 * MB), false); assert.deepEqual(er(a, b), [true, true]);
  assert.equal(await terughalen([PAR, PAR2], 50 * MB, 4 * MB), false, "minder dan gehoopt, maar genoeg om te beginnen"); assert.deepEqual(er(a, b), [false, false]);
});

const gelezenBestand = () => path.join(map, "nood-gelezen.json");
test("vóór het terughalen kost lezen hooguit ongeveer € 1 per dag, ook na een herstart, en een dag later gaat hij verder", async (t) => {
  const a = await groot([PAR, PAR2], 30), b = await groot([PAR, PAR2], 20); schijf(MB);
  // Bijna op: er is nog ruimte voor één kopie van dit formaat (€ 0,01 per GB).
  const euro = 1 - (1.5 * encryptedSize(GROOT) * 0.01) / 1e9;
  fs.writeFileSync(gelezenBestand(), JSON.stringify({ at: Date.now(), euro, kopie: {} }));
  assert.equal(await terughalen([PAR, PAR2], 4 * MB), false); assert.deepEqual(er(a, b), [true, true], "nog geen twee goede kopieën");
  const na = JSON.parse(fs.readFileSync(gelezenBestand(), "utf8")); assert.equal(Object.keys(na.kopie).length, 1); assert.ok(na.euro > euro && na.euro <= 1); assert.equal(na.gestopt, true);
  vergeetLeesboek(); const gevraagd = t.mock.method(S3Store.prototype, "get");
  assert.equal(await terughalen([PAR, PAR2], 4 * MB), false); assert.equal(gevraagd.mock.callCount(), 0, "na een herstart telt wat er vandaag al gelezen is");
  fs.writeFileSync(gelezenBestand(), JSON.stringify({ ...na, at: Date.now() - DAG - 1 })); vergeetLeesboek();
  assert.equal(await terughalen([PAR, PAR2], 4 * MB), true); assert.deepEqual(er(a, b), [false, false]);
  assert.equal(gevraagd.mock.callCount(), 3, "de kopie van gisteren leest hij niet nog eens");
});

test("wat al is nagekeken en goed was gaat eerst; een kopie die niet klopte wordt pas weer gelezen als hij veranderd is", async (t) => {
  const kapot = await groot([PAR, PAR2], 30), goed = await groot([PAR, PAR2], 10); maakStuk(PAR, kapot); schijf(MB);
  assert.equal(await terughalen([PAR, PAR2], 5 * MB), false); assert.deepEqual(er(kapot, goed), [true, true], "samen te weinig");
  vergeetLeesboek(); const nieuw = await groot([PAR, PAR2], 20); schijf(MB); const gevraagd = t.mock.method(S3Store.prototype, "get");
  assert.equal(await terughalen([PAR, PAR2], 3 * MB), true); assert.deepEqual(er(kapot, goed, nieuw), [true, false, true], "het nagekeken bestand, ook al is het minder oud");
  assert.equal(gevraagd.mock.callCount(), 0, "daarvoor hoeft niets opnieuw opgehaald");
});

test("de grens telt wat echt gelezen is; gratis verkeer loopt door, en één groot bestand mag altijd", () => {
  let nu = Date.now(); const b = leesboek(path.join(map, "los"), () => nu);
  assert.equal(b.mag(0.1, 50e9), true, "één bestand boven de grens"); b.gelezen("a", 0.1, 0); assert.equal(b.mag(0.1, 50e9), true, "er kwam niets binnen, dus het telt niet");
  b.gelezen("a", 0.1, 50e9, true); assert.equal(b.mag(0.01, 1e6), false); assert.equal(b.mag(0, 500e9), true);
  assert.equal(b.weet("a"), true); nu += DAG; assert.equal(b.mag(0.01, 1e9), true); nu += 7 * DAG; assert.equal(b.weet("a"), undefined);
});

test("een map op de server zelf telt niet als tweede opslag", async () => {
  const a = await groot([]), dirs = ["x", "y"].map((x) => ({ name: x, type: "fs", purpose: "backup", dir: path.join(tmp, `${n}-${x}`) }) as unknown as StoreConfig); schijf(MB);
  for (const c of dirs) await makeStore(c).put(`blobs/${a.rel}`, Readable.from([a.inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(GROOT));
  assert.equal(await terughalen(dirs, 3 * MB), false); assert.deepEqual(er(a), [true]);
});

// ───────── De cloud draait ─────────

function server(configs: StoreConfig[]) {
  const timers: Record<string, number> = {};
  return { db, self: { id: "hier" }, dataDir: map, elders: new Elders(map), stores: configs.map((c) => makeStore(c)), cfg: { stores: configs, providers: {} }, keys: { blobs: sleutel, db: sleutel }, getSetting, setSettingRaw: setSetting,
    referencedBlobs: async () => db.prepare("SELECT path FROM files WHERE path IS NOT NULL").pluck().all(), due: (w: string, ms: number) => { if ((timers[w] ?? 0) + ms > Date.now()) return false; timers[w] = Date.now(); return true; }, event() {} } as any;
}
const uit = () => setSetting(VANZELF, JSON.stringify({ stand: "uit", vanaf: 0 }));

test("bijna vol: ook met verplaatsen uit of nog in de bedenktijd gaat er iets af, met de strenge controle en niet meer dan nodig", async () => {
  for (const zet of [uit, () => setSetting(VANZELF, JSON.stringify({ stand: "vraag", vanaf: null })), () => { setSetting(VANZELF, JSON.stringify({ stand: "aan", vanaf: 0 })); setSetting("opslag_servers", JSON.stringify({ hier: "houdt" })); }, () => setSetting(VANZELF, JSON.stringify({ stand: "aan", vanaf: Date.now() + 5 * DAG })), () => setSetting("plaats_voorkeur", JSON.stringify({ opslag: 0 }))]) {
    db.exec("DELETE FROM files"); fs.rmSync(map, { recursive: true }); fs.mkdirSync(map); setSetting("plaats_voorkeur", ""); zet();
    const oud = await groot([AMS, PAR], 30), kapot = await groot([AMS, PAR], 40), vers = await groot([AMS, PAR], 0), rest = await groot([AMS, PAR], 2); maakStuk(PAR, kapot); schijf(4 * MB);
    const svc = server([AMS, PAR]); assert.equal(await noodRuimte(svc, 5 * MB), true); assert.deepEqual(er(oud, kapot, vers, rest), [false, true, true, true]); assert.ok(svc.elders.has(oud.rel));
    assert.partialDeepStrictEqual(noodNu(map), { een: 0, werk: { aantal: 1, bytes: GROOT, genoeg: true } });
  }
});

test("bijna vol met kopieën in de goedkope klasse: twee steden is genoeg, twee keer dezelfde stad niet, en de inhoud wordt ook daar nagekeken", async () => {
  uit(); const goed = await groot([AMS, PAR], 10), zelfde = await groot([PAR, PAR2], 40), kapot = await groot([AMS, PAR], 30);
  for (const [c, b] of [[AMS, goed], [PAR, goed], [PAR2, zelfde], [AMS, kapot]] as const) klasse(c, b, "ONEZONE_IA"); maakStuk(AMS, kapot); schijf(4 * MB);
  assert.equal(await noodRuimte(server([AMS, PAR, PAR2]), 9 * MB), false); assert.deepEqual(er(goed, zelfde, kapot), [false, true, true]);
});

const OVH = maak("ovh-gra", "backup", "gra");
test("kost lezen in een klasse geld, dan leest de noodregel die kopie nooit; is hij al nagekeken, dan telt hij mee", async (t) => {
  uit(); await new S3Store(OVH).createBucket(false); const a = await groot([AMS, OVH]), gelezen: string[] = []; klasse(OVH, a, "STANDARD_IA"); schijf(4 * MB);
  const svc = server([AMS, OVH]); for (const s of svc.stores) { const get = s.get.bind(s); t.mock.method(s, "get", (k: string) => { gelezen.push(s.name); return get(k); }); }
  assert.equal(await noodRuimte(svc, 5 * MB), false); assert.deepEqual([er(a), gelezen], [[true], []]); assert.equal(noodNu(map)!.werk!.waarom, "betaald");
  assert.match(schijfCheck("disk", "Schijf", { totaal: TOTAAL, vrij: 4 * MB, nood: noodNu(map) }).detail, /waar lezen geld kost/);
  assert.equal(await terughalen([AMS, OVH], 5 * MB), false); assert.deepEqual(er(a), [true], "ook niet voor het terughalen");
  t.after(() => db.exec("DELETE FROM backup_vakken"));
  const bewijs = (...opslag: string[]) => { for (const o of opslag) for (let vak = 0; vak < 360; vak++) db.prepare("INSERT OR REPLACE INTO backup_vakken (opslag, vak, at) VALUES (?, ?, ?)").run(o, vak, Date.now() + 2 * 3600e3); };
  // De gewone controle slaat over wat geld kost om te lezen, en zegt dus niets over die kopie. Alleen zijn eigen controle telt.
  bewijs(kenmerk(AMS), kenmerk(OVH)); assert.equal(await noodRuimte(server([AMS, OVH]), 5 * MB), false); assert.deepEqual([er(a), gelezen], [[true], []]);
  bewijs(duurVak(kenmerk(OVH))); assert.equal(await noodRuimte(server([AMS, OVH]), 5 * MB), true); assert.deepEqual([er(a), gelezen], [[false], []]);
});

test("lezen zonder dat er iets weg kan stopt na een vaste hoeveelheid per dag, en gaat een dag later verder", async () => {
  uit(); const a = await groot([AMS, PAR], 30), b = await groot([AMS, PAR], 20); maakStuk(PAR, a); schijf(4 * MB);
  const nu = Date.now(), svc = server([AMS, PAR]); fs.writeFileSync(path.join(map, "nood.json"), JSON.stringify({ een: [], mis: { at: nu, bytes: MIS_MAX - 1 } }));
  assert.equal(await noodRuimte(svc, 5 * MB, nu), false); assert.deepEqual(er(a, b), [true, true]); assert.equal(noodNu(map)!.werk!.waarom, "later"); assert.ok(leesNood(map).mis!.bytes > MIS_MAX);
  assert.equal(await noodRuimte(svc, 5 * MB, nu + DAG + 1000), true); assert.deepEqual(er(a, b), [true, false], "eerst wat nog niet geprobeerd is");
});

test("de ronde op de server: onder 5% wel, boven 5% niet, en vóór een volledige back-up ook", async () => {
  uit(); const a = await groot([AMS, PAR]), b = await groot([AMS, PAR], 5); schijf(6 * MB); await schijfRonde(server([AMS, PAR])); assert.deepEqual(er(a, b), [true, true]);
  schijf(4.5 * MB); await schijfRonde(server([AMS, PAR])); assert.equal(er(a, b).filter(Boolean).length < 2, true);
  const c = await groot([PAR, PAR2]); fs.writeFileSync(path.join(map, "eigen-cloud.sqlite"), Buffer.alloc(8 * MB)); schijf(9 * MB);
  await assert.rejects(eisPlaatsVoorBackup(server([PAR, PAR2])), { code: "ENOSPC" }); assert.deepEqual(er(c), [true]);
});

test("draait de cloud, dan is één plek nooit genoeg; dan blijft alles staan en zegt Gezondheid waarom", async () => {
  const zeg = (vrij: number) => schijfCheck("disk", "Schijf", { totaal: TOTAAL, vrij, nood: noodNu(map) });
  const a = await groot([PAR, PAR2]); schijf(3 * MB); assert.equal(await noodRuimte(server([PAR, PAR2]), 10 * MB), false); assert.deepEqual(er(a), [true]); assert.match(zeg(3 * MB).detail, /op één plek/); assert.equal(zeg(3 * MB).status, "fail");
  assert.doesNotMatch(zeg(50 * MB).detail, /grotere server/, "er is weer ruimte"); assert.equal(vastgelopen(noodNu(map), 50 * MB), null);
  assert.equal(await noodRuimte(server([AMS, stuk(PAR)]), 10 * MB), false); assert.match(zeg(3 * MB).detail, /gaf geen antwoord/);
  const k = await groot([AMS, PAR]); maakStuk(AMS, k); assert.equal(await noodRuimte(server([AMS, PAR]), 10 * MB), false); assert.deepEqual(er(a, k), [true, true]); assert.match(zeg(3 * MB).detail, /geen goede kopie op twee plekken/);
  db.exec("DELETE FROM files"); await groot([AMS, PAR], 0); assert.equal(await noodRuimte(server([AMS, PAR]), 10 * MB), false); assert.match(zeg(3 * MB).detail, /vandaag nog open/);
  assert.equal(zeg(15 * MB).status, "warn"); fs.writeFileSync(path.join(map, "nood.json"), "{kapot"); assert.equal(noodNu(map), undefined);
});

test("na het terughalen: de eigenaar ziet het tot het bestand weer hier staat, ergens anders ook staat, of weg is", async (t) => {
  const l = [await groot([PAR, PAR2]), await groot([PAR, PAR2]), await groot([PAR, PAR2]), await groot([PAR, PAR2])]; schijf(MB); assert.equal(await terughalen([PAR, PAR2], 9 * MB), true);
  const gezegd: string[] = []; t.mock.method(console, "warn", (s: string) => gezegd.push(s)); const svc = server([PAR, PAR2]);
  await noodNakijken(svc); await noodNakijken(svc); assert.equal(gezegd.length, 1); assert.match(gezegd[0], /4 grote bestanden/); assert.doesNotMatch(gezegd[0], new RegExp(l[0].rel.slice(-20)));
  const [c] = noodChecks(noodNu(map), []); assert.deepEqual([c.id, c.status], ["noodkopie", "warn"]); assert.match(c.detail, /van deze server af gingen.*op één plek staan: 4\./); assert.equal(noodChecks(undefined, [{ id: "n2", naam: "Reserve", nood: { een: 1 } }, { id: "n3", naam: "x" }])[0].id, "noodkopie.n2");
  fs.writeFileSync(l[0].abs, l[0].inhoud); db.prepare("DELETE FROM files WHERE path = ?").run(l[1].rel);
  await new S3Store(AMS).put(`blobs/${l[2].rel}`, Readable.from([l[2].inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(GROOT));
  // In het archief van Scaleway staat ook een Amsterdamse kopie in Parijs: dat is geen tweede plek.
  await new S3Store(AMS).put(`blobs/${l[3].rel}`, Readable.from([l[3].inhoud]).pipe(new EncryptStream(sleutel)), encryptedSize(GROOT)); klasse(AMS, l[3], "GLACIER");
  await noodNakijken(server([PAR, PAR2, AMS])); assert.deepEqual(leesNood(map).een, [l[3].rel]); assert.equal(leesNood(map).herstel!.een, 4, "wat er gebeurde blijft staan");
});
