/** Weggegooide bestanden in je back-ups (src/cluster/weggegooid.ts): onthouden sinds wanneer, laten zien, en pas wissen als de eigenaar dat koos en het lang genoeg weg is. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "weggegooid-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db, getSetting, setSetting } = await import("../src/db.js"), { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot, uploadSegment } = await import("../src/cluster/backup.js"), { S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer, openJson } = await import("../src/cluster/crypto.js");
const { doe } = await import("../src/cluster/backupronde.js"), { instellingen } = await import("../src/beleid/lijst.js"), { runtime } = await import("../src/cluster/runtime.js");
const { tel, teller, LIJSTEN, MACHINELIJST, WACHT } = await import("../src/cluster/weggegooid.js"), { weggegooid } = await import("../src/cluster/weggegooidronde.js");
const { wisWeggegooid } = await import("../src/console/weggegooidwissen.js"), { ruimWeggegooid } = await import("../src/opslag/main.js"), { bewaarFeiten } = await import("../src/bewaartermijn/stand.js");

const DAG = 864e5, keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32), manifest: crypto.randomBytes(32) }, s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const winkel = (name: string, extra: Partial<StoreConfig> = {}) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket: name, accessKey: "cloud", secretKey: "b", ...extra } as StoreConfig);
const een = winkel("een"), twee = winkel("twee"), schot = winkel("scaleway-dicht"), machine = winkel("machine", { eigen: "Zolder" }), allen = [een, twee, schot, machine];
for (const s of allen) s3.buckets.set(s.name, { lock: false, versioning: true, retentionDays: 0, objects: new Map() });
s3.st.nietWissen.add("scaleway-dicht"); s3.st.nietWissen.add("machine");
const svc: any = {
  db, keys, dataDir: path.join(tmp, "server"), stores: [een, twee], storeProgress: new Map(), toCheck: new Set(), timers: {}, raft: { isLeader: () => true }, elders: { lijst: [] }, fetchQueue: new Set(),
  policy: () => ({ drillEveryDays: 7 }), nodes: () => [{ id: "a" }], getSetting, setSettingRaw: setSetting, fetchBlob: async () => false, blobQueueLength: () => 0,
  get cfg() { return { stores: this.stores.map((s: any) => s.config) }; },
  event: (kind: string, message: string, level = "info", data?: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null),
};
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);

/** Zoals de hoofdlus: wijzigingen in de database gaan naar elke opslag. */
let gestuurd = 0, stuurt = false;
const sturen = setInterval(async () => { if (stuurt) return; stuurt = true; try { const e = entriesAfter(db, gestuurd); if (e.length) { await uploadSegment(allen, keys.db, e); gestuurd = e.at(-1)!.seq; } for (const s of allen) svc.storeProgress.set(s.name, gestuurd); } finally { stuurt = false; } }, 20);
after(async () => { clearInterval(sturen); db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const inhoud = new Map<string, Buffer>();
async function maak(naam: string, map = "files") {
  const raw = Buffer.from(`inhoud van ${naam}`), sha = crypto.createHash("sha256").update(raw).digest("hex"), rel = `${map}/${sha}`;
  inhoud.set(rel, await encryptBuffer(keys.blobs, raw)); for (const s of allen) await s.put(`blobs/${rel}`, inhoud.get(rel)!);
  gebruik(rel, naam, raw.length); return rel;
}
const gebruik = (rel: string, naam: string, size = `inhoud van ${naam}`.length) => db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, ?, ?, ?, ?, 0, 1, 1)").run(naam, rel, size, rel.split("/").at(-1));
const gooiWeg = (...rels: string[]) => rels.forEach((r) => db.prepare("DELETE FROM files WHERE path = ?").run(r));
/** Zoveel dagen verder: de teller en wat hij onthield. */
const verstrijk = (dagen: number) => { db.prepare("UPDATE blob_los SET sinds = sinds - ?, weg = weg - ?, van = MAX(1, van - ?)").run(dagen * DAG, dagen * DAG, dagen * DAG); for (const b of s3.buckets.values()) for (const vs of b.objects.values()) for (const v of vs) v.at! -= dagen * DAG; };
const los = () => db.prepare("SELECT rel FROM blob_los ORDER BY rel").pluck().all() as string[];
/** Ook oude versies en merktekens tellen: pas als er niets meer van over is, is het echt weg. */
const staat = (s: { name: string }, rel: string) => !!s3.buckets.get(s.name)!.objects.get(`blobs/${rel}`)?.length;
const controle = async () => (await doe(svc, "compleet", false))!;
const gezegd = () => db.prepare("SELECT message FROM cluster_events WHERE kind = 'backup.weggegooid' ORDER BY id").pluck().all() as string[];
const keuze = instellingen.get("weg-uit-back-ups")!, zoLang = async <T>(dagen: number, fn: () => Promise<T>) => { keuze.standaard = dagen; try { return await fn(); } finally { keuze.standaard = 0; } };

const blijft = [await maak("blijft 1"), await maak("blijft 2", "mail/raw"), await maak("blijft 3", "photos/originals")];
{ const b = await makeSnapshot(db, keys.db, tmp); for (const s of allen) await s.put(b.key, b.open(), b.size); b.cleanup(); gestuurd = lastSeq(db); }
beforeEach(() => { svc.stores = [een, twee]; db.exec("DELETE FROM cluster_events; DELETE FROM blob_los; DELETE FROM blob_queue; DELETE FROM losse_backups"); setSetting("backup_dicht", ""); setSetting("backup_bezig", "");
  // Wat een vorige proef achterliet telt hier niet mee.
  for (const r of db.prepare("SELECT path FROM files").pluck().all() as string[]) if (!blijft.includes(r)) gooiWeg(r);
  for (const b of s3.buckets.values()) for (const k of [...b.objects.keys()]) if (k.startsWith("weg/") || (k.startsWith("blobs/") && !blijft.includes(k.slice(6)))) b.objects.delete(k);
});

test("de teller loopt alleen als je cloud kijkt, en nooit vooruit door een stilstand of een klok die springt", () => {
  const bak = new Map<string, string>(), t = (nu: number) => tel(db, (k) => bak.get(k), (k, v) => void bak.set(k, v), nu), NU = Date.UTC(2027, 0, 1);
  assert.equal(t(NU), NU); assert.equal(t(NU + DAG), NU + DAG); assert.equal(t(NU + 8 * DAG), NU + 8 * DAG, "elke week kijken is gewoon");
  assert.equal(t(NU + 408 * DAG), NU + 23 * DAG, "een jaar uit telt niet als een jaar"); assert.equal(t(NU + 9 * DAG), NU + 23 * DAG, "een klok die teruggaat telt niet terug"); assert.equal(t(NU + 10 * DAG), NU + 24 * DAG);
  bak.set([...bak.keys()][0], "stuk"); db.prepare("INSERT INTO blob_los (rel, size, sinds, weg) VALUES ('files/x', 1, ?, 1)").run(NU + 24 * DAG);
  assert.equal(t(NU), NU + 24 * DAG, "zonder teller gaat hij verder vanaf de hoogste stand"); assert.equal(teller((k) => bak.get(k))!.at, NU);
});

test("zonder keuze ziet de eigenaar wat er nog staat, en gaat er nooit iets weg", async () => {
  const [a, foto, mail] = [await maak("weg 1"), await maak("weg 2", "photos/originals"), await maak("weg 3", "mail/raw")]; let [r] = await controle(); assert.equal(r.over!.aantal, 0); assert.deepEqual(los(), []);
  gooiWeg(a, foto, mail); [r] = await controle();
  assert.equal(r.stand, "goed"); assert.equal(r.over!.aantal, 3); assert.deepEqual(Object.keys(r.over!.soorten).sort(), ["bestanden", "fotos", "mail"]); assert.equal(r.over!.bytes, [a, foto, mail].reduce((n, x) => n + inhoud.get(x)!.length, 0));
  assert.deepEqual(r.over!.klaar, { 183: [0, 0], 365: [0, 0], 730: [0, 0] }); assert.ok(Date.now() - r.over!.eerst < 60_000);
  verstrijk(400); const [x, y] = await controle(); assert.equal(x.over!.klaar[365][0], 3); assert.equal(x.over!.klaar[730][0], 0); assert.equal(y.over!.klaar[183][0], 3);
  assert.ok([een, twee].every((s) => [a, foto, mail].every((rel) => staat(s, rel)))); assert.deepEqual(gezegd(), []); assert.deepEqual(db.prepare("SELECT rel FROM blob_queue").all(), []);
  const beeld = weggegooid(svc, (naam) => ({ naam: naam.toUpperCase(), land: null })); assert.equal(beeld.dagen, 0); assert.deepEqual(beeld.plekken.map((p) => [p.naam, p.dicht, p.eigen, p.aantal]), [["EEN", false, false, 3], ["TWEE", false, false, 3]]);
  assert.equal(bewaarFeiten()!.inBackups, 0);
});

test("met een keuze gaat het na die tijd echt weg, één opslagplaats per dag, en verder niets", async () => {
  const oud = [await maak("oud 1"), await maak("oud 2", "mail/raw")], jong = await maak("jong"); gooiWeg(...oud); await controle(); verstrijk(366);
  await zoLang(365, async () => {
    gooiWeg(jong); assert.equal(oud.some((r) => !staat(een, r) || !staat(twee, r)), false); await controle();
    assert.equal(oud.filter((r) => staat(een, r)).length + oud.filter((r) => staat(twee, r)).length, 2, "de eerste dag één opslagplaats"); assert.equal(gezegd().length, 1);
    assert.match(gezegd()[0], /^Weggegooide bestanden voorgoed gewist bij (een|twee): 2, samen 0,0 GB$/);
    await controle(); assert.ok(oud.every((r) => !staat(een, r) && !staat(twee, r))); assert.equal(gezegd().length, 2);
    const uit = await controle(); assert.equal(gezegd().length, 2, "er is niets meer te doen"); assert.deepEqual(uit.map((r) => [r.stand, r.over!.aantal]), [["goed", 1], ["goed", 1]]); assert.deepEqual(los(), [jong]);
  });
  for (const s of [een, twee]) { assert.ok(staat(s, jong)); assert.ok(blijft.every((r) => staat(s, r))); assert.ok([...s3.buckets.get(s.name)!.objects.keys()].some((k) => k.startsWith("db/snapshots/"))); }
});

test("wat weer gebruikt wordt blijft, en begint later opnieuw", async () => {
  const a = await maak("terug"); gooiWeg(a); await controle(); verstrijk(500); gebruik(a, "terug");
  await zoLang(365, async () => {
    await controle(); assert.ok(staat(een, a) && staat(twee, a)); assert.deepEqual(los(), []); gooiWeg(a); const [r] = await controle(); assert.deepEqual(r.over!.klaar[183], [0, 0]); assert.ok(staat(een, a) && staat(twee, a));
    // Net na het vergelijken gebruikt iemand het weer: vlak voor het wissen kijkt je cloud nog eens.
    verstrijk(500); const eerst = s3.st.traag; let keer = 0; s3.st.traag = (m, _b, key) => { if (m === "GET" && !key && ++keer === 5) gebruik(a, "terug"); return null; };
    try { await controle(); } finally { s3.st.traag = eerst; }
    for (const s of [een, twee]) assert.ok(staat(s, a) || db.prepare("SELECT 1 FROM blob_queue WHERE rel = ?").get(a), "of het staat er nog, of het gaat er meteen opnieuw heen");
  });
  if (!staat(een, a)) await een.put(`blobs/${a}`, inhoud.get(a)!); if (!staat(twee, a)) await twee.put(`blobs/${a}`, inhoud.get(a)!);
});

test("is er iets niet in orde, of zijn niet alle servers bijgewerkt, dan gaat er niets weg", async () => {
  const a = await maak("wacht"); gooiWeg(a); await controle(); verstrijk(500);
  await zoLang(365, async () => {
    await twee.wisVersies("blobs/files/", new Set([`blobs/${blijft[0]}`])); assert.equal((await controle())[1].stand, "mis"); assert.ok(staat(een, a) && staat(twee, a)); await twee.put(`blobs/${blijft[0]}`, inhoud.get(blijft[0])!);
    const echt = runtime.featureMissing; runtime.featureMissing = (n) => n === "weggegooid-v1"; try { const [r] = await controle(); assert.equal(r.over, undefined); assert.ok(staat(een, a) && staat(twee, a)); } finally { runtime.featureMissing = echt; }
    await controle(); await controle(); assert.ok(!staat(een, a) && !staat(twee, a));
  });
});

test("waar je cloud niets mag wissen komt een lijst voor de eigenaar, en die wist pas na twee weken", async () => {
  svc.stores = [een, schot]; const a = await maak("op slot"); gooiWeg(a); await controle(); verstrijk(366); const later = await maak("later"), log: string[] = [];
  const x = { stores: [schot.config, een.config], eigenaar: async () => ({ accessKey: "eigenaar", secretKey: "e" }), sleutel: keys.manifest, log: (s: string) => void log.push(s) };
  await zoLang(365, async () => { await controle(); await controle(); await controle(); });
  assert.ok(staat(schot, a) && !staat(een, a)); assert.deepEqual(JSON.parse(getSetting("backup_dicht")!).length, 1);
  const lijsten = await schot.list(LIJSTEN); assert.equal(lijsten.length, 1); assert.equal(s3.buckets.get(schot.name)!.objects.get(lijsten[0].key)!.length, 1, "één keer per maand, niet elke dag");
  assert.deepEqual((openJson(keys.manifest, (await schot.getBuffer(lijsten[0].key))!, LIJSTEN) as { weg: string[] }).weg, [a]); assert.ok(!(await schot.getBuffer(lijsten[0].key))!.toString().includes(a), "versleuteld");
  // De sleutel van de eigenaar mag wel wissen.
  s3.st.nietWissen.delete(schot.name);
  try {
    assert.equal(await wisWeggegooid({ ...x, keuze: undefined }), true); assert.match(log[0], /Er is niets gewist/);
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: 0 } }), true); assert.ok(staat(schot, a), "de lijst staat er nog geen twee weken");
    const nu = Date.now() + WACHT + DAG; assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 730, vanaf: 0 }, nu }), true); assert.ok(staat(schot, a), "de eigenaar koos intussen langer");
    // Een vervalste lijst met alles erop: wat er korter staat dan gekozen gaat niet weg.
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: 0 }, nu }), true); assert.ok(!staat(schot, a)); assert.ok(staat(schot, later) && blijft.every((r) => staat(schot, r)));
    assert.deepEqual(log.slice(1).map((l) => l[0]), ["○", "○", "✓"]); assert.ok(!log.some((l) => /\d{2,}/.test(l)), "geen aantallen in het openbare logboek");
    const { sealJson } = await import("../src/cluster/crypto.js"); await schot.put(`${LIJSTEN}2099-01.enc`, sealJson(keys.manifest, { at: 1, dagen: 365, weg: [later, "../db/snapshots"] }, LIJSTEN));
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: 0 }, nu: Date.now() + WACHT + DAG }), true); assert.ok(staat(schot, later));
    s3.st.nietWissen.add(schot.name); for (const v of s3.buckets.get(schot.name)!.objects.get(`blobs/${later}`)!) v.at! -= 400 * DAG;
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: 0 }, nu: Date.now() + WACHT + DAG }), false); assert.match(log.at(-1)!, /mag hier ook niets wissen/);
  } finally { s3.st.nietWissen.add(schot.name); }
});

test("ook met één gewone map als enige opslag, en een opslag die niet antwoordt houdt het tegen", async () => {
  const { FsStore } = await import("../src/cluster/stores.js"), map = new FsStore({ name: "map", type: "fs", purpose: "replica", dir: path.join(tmp, "map") }), hier = (rel: string) => fs.existsSync(path.join(tmp, "map/blobs", rel));
  const a = await maak("in een map"); allen.push(map as never); for (const o of await een.list("")) await map.put(o.key, (await een.getBuffer(o.key))!); gooiWeg(a); svc.stores = [map];
  try {
    await controle(); verstrijk(200); await zoLang(183, async () => {
      svc.stores = [map, winkel("weg-is-weg")]; const [, stil] = await controle(); assert.equal(stil.stand, "stil"); assert.ok(hier(a)); assert.deepEqual(los(), [a], "wie niet antwoordt kan het nog hebben");
      svc.stores = [map]; const [r] = await controle(); assert.equal(r.stand, "goed"); assert.ok(!hier(a) && blijft.every(hier)); await controle(); assert.deepEqual(los(), []);
    });
  } finally { allen.pop(); }
});

test("een eigen machine krijgt een lijst en ruimt zelf op, met een maand speling", async () => {
  svc.stores = [een, machine]; const a = await maak("op zolder"); gooiWeg(a); await controle(); verstrijk(366); assert.equal((await machine.list(LIJSTEN)).length, 0, "zonder keuze geen lijst");
  await zoLang(365, async () => { await controle(); }); const lijst = JSON.parse((await machine.getBuffer(MACHINELIJST))!.toString()); assert.deepEqual([lijst.dagen, lijst.weg], [365, [a]]); assert.ok(staat(machine, a));
  await controle(); assert.deepEqual(JSON.parse((await machine.getBuffer(MACHINELIJST))!.toString()).weg, [], "zet de eigenaar het uit, dan is de lijst meteen leeg");
  const dir = path.join(tmp, "zolder"), nu = Date.now(), zet = (rel: string, dagen: number) => { const f = path.join(dir, "blobs", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); fs.utimesSync(f, new Date(nu - dagen * DAG), new Date(nu - dagen * DAG)); return f; };
  const oud = zet("files/oud", 400), nieuw = zet("files/nieuw", 20), rest = zet("files/rest", 400), geef = (l: object) => { fs.mkdirSync(path.join(dir, "weg"), { recursive: true }); fs.writeFileSync(path.join(dir, MACHINELIJST), JSON.stringify(l)); };
  assert.equal(ruimWeggegooid(dir, nu), 0); const weg = ["files/oud", "files/nieuw", "../../buiten", "files/bestaat niet"];
  geef({ at: nu - 5 * DAG, dagen: 365, weg }); assert.equal(ruimWeggegooid(dir, nu), 0, "een oude lijst telt niet"); geef({ at: nu, dagen: 1, weg }); assert.equal(ruimWeggegooid(dir, nu), 0, "een dag is geen keuze");
  geef({ at: nu, dagen: 365, weg }); assert.equal(ruimWeggegooid(dir, nu), 1); assert.ok(!fs.existsSync(oud) && fs.existsSync(nieuw) && fs.existsSync(rest));
  assert.ok(fs.existsSync(path.join(dir, ".oud", new Date(nu).toISOString().slice(0, 10), "blobs/files/oud")), "nog een maand opzij");
});

test("een losse back-up houdt vast wat erbij hoort, tot hij weg mag", async () => {
  const houd = (id: string, moment: number, tot = 0, bron = "") => db.prepare("INSERT INTO losse_backups (id, naam, gevraagd, bron, moment, tot) VALUES (?, ?, ?, ?, ?, ?)").run(id, id, Date.now(), bron, moment, tot);
  svc.stores = [een, schot]; const a = await maak("bij het jaareinde"); gooiWeg(a); await controle(); verstrijk(400); const weg = Date.now() - 400 * DAG;
  db.prepare("UPDATE blob_los SET van = van - ?").run(9 * DAG); // het stond er toen al een week
  houd("jaareinde", weg - 1000); houd("later gemaakt", weg + 30 * DAG); const [r] = await controle(); assert.deepEqual([r.over!.aantal, r.over!.vast![0], r.over!.klaar[365][0]], [1, 1, 0]);
  await zoLang(365, async () => {
    await controle(); await controle(); assert.ok(staat(een, a) && staat(schot, a)); assert.deepEqual(gezegd(), []); assert.equal((await schot.list(LIJSTEN)).length, 0);
    // Net na het uitzoeken houdt iemand die stand nog vast: dan gaat er deze keer niets weg.
    db.exec("DELETE FROM losse_backups WHERE id = 'jaareinde'"); const eerst = s3.st.traag; let keer = 0; s3.st.traag = (m, _b, key) => { if (m === "GET" && !key && ++keer === 5) houd("net op tijd", weg - 1000, 0, "1-1-1"); return null; };
    try { await controle(); } finally { s3.st.traag = eerst; }
    assert.ok(keer >= 5 && staat(een, a), "op het laatste moment vastgehouden");
    const { weggooikeuze } = await import("../src/cluster/lossebackups.js"), k = weggooikeuze(db); assert.equal(k.dagen, 365); assert.ok(Date.now() - k.vanaf < 60_000, "een lijst van daarvoor telt niet meer");
    db.exec("UPDATE losse_backups SET tot = 1 WHERE id = 'net op tijd'"); assert.equal(weggooikeuze(db).vanaf, 0); await controle(); await controle(); assert.ok(!staat(een, a));
  });
  // Wat al op de lijst voor de eigenaar stond, blijft als er daarna nog iets vastgehouden is.
  const log: string[] = [], x = { stores: [schot.config], eigenaar: async () => ({ accessKey: "eigenaar", secretKey: "e" }), sleutel: keys.manifest, log: (s: string) => void log.push(s), nu: Date.now() + WACHT + DAG }; assert.equal((await schot.list(LIJSTEN)).length, 1);
  s3.st.nietWissen.delete(schot.name);
  try {
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: Date.now() + 1000 } }), true); assert.ok(staat(schot, a));
    assert.equal(await wisWeggegooid({ ...x, keuze: { dagen: 365, vanaf: 0 } }), true); assert.ok(!staat(schot, a));
  } finally { s3.st.nietWissen.add(schot.name); }
});

test("ook uit een werkopslag zonder oude versies", async () => {
  const werk = winkel("werk", { purpose: "replica" }); s3.buckets.set("werk", { lock: false, versioning: false, retentionDays: 0, objects: new Map() });
  allen.push(werk); try {
    for (const o of await een.list("")) await werk.put(o.key, (await een.getBuffer(o.key))!);
    const a = await maak("in het werk"); gooiWeg(a); svc.stores = [een, werk]; const r = await controle(); assert.deepEqual(r.map((x) => [x.store, x.stand, x.over!.aantal]), [["een", "goed", 1], ["werk", "goed", 1]]); verstrijk(400);
    await zoLang(365, async () => { await controle(); await controle(); }); assert.ok(!staat(een, a) && !staat(werk, a)); assert.ok(blijft.every((x) => staat(werk, x)));
  } finally { allen.pop(); }
});
