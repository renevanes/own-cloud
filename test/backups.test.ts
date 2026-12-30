/** Het scherm Back-ups (src/backups) en de losse back-ups (src/cluster/lossebackups.ts), tegen nagebootste opslag: Scaleway met slot en archief, UpCloud zonder, en een werkopslag. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fakeS3 } from "./helpers/fake-s3.js";
import { waitFor } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-backups-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "backups.test", MAIL_FROM: "owner@backups.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db, getSetting, setSetting } = await import("../src/db.js");
const { kenmerk, makeStore } = await import("../src/cluster/stores.js"), { setClusterService } = await import("../src/cluster/routes.js"), { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot, uploadSegment, restoreFromAny } = await import("../src/cluster/backup.js"), { losHoudtVast, losRonde, lijst, teWissen } = await import("../src/cluster/lossebackups.js"), { vergeetInhoud } = await import("../src/cluster/backupkaart.js");
const { PROFIELEN, ALLES } = await import("../src/cluster/bewaarschema.js"), { snapshot } = await import("../src/cluster/service/opslag.js"), { timeMachine } = await import("../src/cluster/timemachine.js");
const DAG = 864e5, NU = Date.now(), key = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const winkel = (name: string, region: string, country: string, purpose = "backup") => ({ name, type: "s3", purpose, region, country, endpoint, bucket: name, accessKey: "cloud", secretKey: "x" });
const AMS = "scaleway-nl-ams-backup", UPC = "upcloud-europe-2", WERK = "replica-nl";
const configs = [winkel(AMS, "nl-ams", "NL"), winkel(UPC, "europe-2", "DE"), winkel(WERK, "x", "NL", "replica")] as any[], [ams, upc, werk] = configs.map((c) => kenmerk(c));
const gezegd: string[] = [];
const svc: any = {
  db, dataDir: path.join(tmp, "data"), keys: { db: key }, self: { id: "n-1" }, stores: configs.map((c) => makeStore(c)), timers: {}, storeProgress: new Map(), storeFout: new Map(), metSnapshot: new Set(), nodes: () => [], pauseStore: () => {}, due: () => true,
  policy: () => ({ snapshotEveryHours: 24, drillEveryDays: 7, placement: [] }), opslagStil: () => false, raft: { isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, kopie: { alles: async () => true },
  gewonePrijs: (n: string) => (n === AMS ? 0.0146 : 0.02), getSetting, setSettingRaw: setSetting, event: (kind: string, tekst: string) => gezegd.push(`${kind} ${tekst}`), lastSnapshotAt: NU, cfg: { dns: [], providers: {}, stores: configs },
};
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "";
const vraag = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, token = owner) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const er = (bucket: string, map = "db/") => [...s3.buckets.get(bucket)!.objects].filter(([k, v]) => k.startsWith(map) && v.at(-1)?.body).map(([k]) => k).sort(), object = (b: string, k: string) => s3.buckets.get(b)!.objects.get(k)!.at(-1)!;
const overzicht = async () => (await vraag("GET", "/api/backups")).json, klaar = async (id: string) => { const r = await waitFor("losse back-up", () => { const r = lijst(db).find((x) => x.id === id); return r && Object.values(r.plekken).every((p) => p.stand === "klaar") && gezegd.some((z) => z.includes("staat klaar")) && r; }, 15_000, 50); await new Promise((r) => setTimeout(r, 50)); return r; };

/** Elke dag een back-up, `DAGEN` lang: één echte inhoud, met de tijd van toen in de naam. */
const DAGEN = 100; let bron: { key: string; body: Buffer }[] = [];
before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await app.inject({ method: "POST", url: "/api/users", headers: { authorization: `Bearer ${owner}` }, payload: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
  db.exec("CREATE TABLE dagboek(id INTEGER PRIMARY KEY)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 3600_000);
  const s = { name: "x", put: async (k: string, body: Buffer) => void bron.push({ key: k, body }) } as never; let tot = lastSeq(db);
  for (let d = 0; d < DAGEN; d++) {
    db.prepare("INSERT INTO dagboek VALUES (?)").run(d + 1); const ts = NU - (DAGEN - 1 - d) * DAG, e = entriesAfter(db, tot).map((x) => ({ ...x, ts: ts - 3600e3 })); await uploadSegment([s], key, e); tot = e.at(-1)!.seq;
    const b = await makeSnapshot(db, key, tmp); bron.push({ key: b.key.replace(/\d+\.snap$/, `${ts}.snap`), body: fs.readFileSync(b.file) }); await b.cleanup();
  }
});
beforeEach(async () => {
  db.exec("DELETE FROM losse_backups"); for (const k of ["backup_schema", "backup_dicht", "backup_ontdooid"]) setSetting(k, ""); gezegd.length = 0;
  Object.assign(s3.st, { geenSlot: new Set([UPC]), nietWissen: new Set() });
  for (const c of configs) s3.buckets.set(c.name, { lock: c.name === AMS, versioning: c.name === AMS, retentionDays: 0, objects: new Map() });
  for (const c of configs) for (const { key: k, body } of bron) s3.buckets.get(c.name)!.objects.set(k, [{ id: "1", body, lockedUntil: 0 }]);
  vergeetInhoud(svc); setClusterService(svc); timeMachine.svc = svc;
  await overzicht(); await waitFor("geteld", async () => !(await overzicht()).plekken.some((p: any) => p.telt), 15_000, 50);
});
after(async () => { setClusterService(null as never); timeMachine.svc = undefined; await app.close(); db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar; een losse server en een cloud via een aanbieder zeggen waarom er niets te kiezen is", async () => {
  for (const [m, u] of [["GET", "/api/backups"], ["GET", "/api/backups/lijst"], ["POST", "/api/backups/los"], ["PUT", "/api/backups/schema"]] as const) assert.equal((await vraag(m, u, m === "GET" ? undefined : {}, sanne)).code, 403, u);
  setClusterService({ ...svc, cfg: { ...svc.cfg, providers: { x: { api: "https://dienst.test" } } } }); assert.deepEqual(await overzicht(), { enabled: false, beheerd: true, weggegooid: { dagen: 0, plekken: [] } }); assert.equal((await vraag("PUT", "/api/backups/schema", ALLES)).code, 409);
  setClusterService(null as never); assert.deepEqual(await overzicht(), { enabled: false }); assert.equal((await vraag("PUT", "/api/backups/schema", ALLES)).code, 400);
});

test("het overzicht: per opslagplaats wat er staat, wat het kost en welke soorten hij heeft", async () => {
  const d = await overzicht(), [a, u, w] = d.plekken; assert.deepEqual([d.profiel, d.gekozen, d.vanaf, d.uren.nu, d.uren.eigen, d.profielen.length], ["alles", false, null, 24, null, PROFIELEN.length]);
  assert.deepEqual([a.naam, a.land, a.doel, a.aantal, a.weg.aantal, a.weg.wijzigingen], ["Amsterdam · Scaleway", "NL", "backup", DAGEN, 0, 0]); assert.equal(a.wijzigingen.aantal, DAGEN); assert.equal(a.grootte, bron.at(-1)!.body.length);
  assert.deepEqual([a.soorten.archief.prijs, a.soorten.gewoon.prijs, u.soorten.zuinig, u.soorten.archief], [0.00254, 0.0146, null, null]); assert.ok(Math.abs(a.kost - (a.bytes + a.wijzigingen.bytes) / 1e9 * 0.0146) < 1e-9);
  assert.deepEqual([w.doel, w.schema, w.weg], ["werk", null, null], "een werkopslag ruimt zelf op"); assert.equal(a.straks.jaar.recent, 366); assert.equal(a.straks.vol, null);
});

test("een voorbeeld laat zien wat er weg zou gaan zonder iets te veranderen, en kiezen gaat pas morgen in", async () => {
  const schema = { ...PROFIELEN.find((p) => p.id === "generaties")!.schema, lang: "archief" as const }, voor = er(AMS), v = (await vraag("POST", "/api/backups/voorbeeld", { schema })).json;
  assert.equal(v.profiel, "generaties"); assert.deepEqual(v.plekken.map((p: any) => p.id), [ams, upc]); const [a, u] = v.plekken; assert.ok(a.weg.aantal > 70 && a.weg.wijzigingen > 80 && a.weg.bytes > 0); assert.equal(a.weg.aantal, u.weg.aantal); assert.ok(a.naarLang > 0); assert.equal(u.naarLang, 0, "UpCloud heeft geen archief");
  assert.ok(a.straks.jaar.kost < u.straks.jaar.kost); assert.ok(a.straks.vol === null || a.straks.vol.dagen > 365); assert.deepEqual(er(AMS), voor); assert.equal((await overzicht()).profiel, "alles");
  assert.equal((await vraag("PUT", "/api/backups/schema", schema)).code, 200); let d = await overzicht(); assert.equal(d.profiel, "generaties"); assert.ok(d.vanaf > Date.now() + 0.9 * DAG); assert.deepEqual(d.schema, schema);
  // Eén opslagplaats anders, en weer terug.
  assert.equal((await vraag("PUT", `/api/backups/schema/${upc}`, ALLES)).code, 200); d = await overzicht(); assert.deepEqual(d.plekken.map((p: any) => [p.profiel, p.anders]), [["generaties", false], ["alles", true], [null, false]]);
  assert.deepEqual((await vraag("POST", "/api/backups/voorbeeld", { schema })).json.plekken.map((p: any) => p.id), [ams], "wie een eigen keuze heeft doet niet mee");
  assert.equal((await vraag("DELETE", `/api/backups/schema/${upc}`)).code, 200); assert.equal((await overzicht()).plekken[1].profiel, "generaties"); assert.equal((await vraag("PUT", `/api/backups/schema/${werk}`, ALLES)).code, 404);
  for (const fout of [{ ...schema, alles: 1 }, { ...schema, kort: "archief" }, { alles: 7 }]) assert.equal((await vraag("PUT", "/api/backups/schema", fout)).code, 400);
  assert.equal((await vraag("PUT", "/api/backups/uren", { uren: 12 })).code, 200); assert.equal((await overzicht()).uren.eigen, 12); await vraag("PUT", "/api/backups/uren", { uren: 0 }); assert.equal((await overzicht()).uren.eigen, null); assert.equal((await vraag("PUT", "/api/backups/uren", { uren: 5 })).code, 400);
  const log = db.prepare("SELECT soort FROM cloud_log WHERE soort LIKE 'backup%'").pluck().all(); assert.equal(log.length, 3);
});

test("staat alles een tijd op slot, dan zegt het overzicht dat het langer blijft", async () => {
  s3.buckets.get(AMS)!.retentionDays = 30; const eigen = { ...svc, stores: configs.map((c) => makeStore(c)) }; setClusterService(eigen);
  const [a, u] = (await vraag("POST", "/api/backups/voorbeeld", { schema: PROFIELEN[1].schema })).json.plekken; assert.deepEqual([a.slot, u.slot], [31, 0]); assert.ok(a.weg.aantal < u.weg.aantal);
});

test("de lijst: elke back-up één keer, met waarom hij blijft, in stukken", async () => {
  let l = (await vraag("GET", "/api/backups/lijst")).json; assert.deepEqual([l.aantal, l.lijst.length, l.stil], [DAGEN, 30, []]); assert.equal(l.lijst[0].plekken.length, 3); assert.deepEqual(l.lijst[0].waarom, []);
  const heel = async () => { const uit = [...l.lijst]; while (uit.length < l.aantal) uit.push(...(await vraag("GET", `/api/backups/lijst?voor=${uit.at(-1).at}`)).json.lijst); return uit; }; assert.equal(new Set((await heel()).map((b) => b.naam)).size, DAGEN);
  await vraag("PUT", "/api/backups/schema", PROFIELEN[1].schema); l = (await vraag("GET", "/api/backups/lijst")).json; assert.ok(l.lijst[0].waarom.includes("recent")); assert.ok((await heel()).some((b: any) => b.waarom.includes("maand") && !b.waarom.includes("recent")), "de eerste van een maand; van 31 december tot 7 januari staat die niet bij de eerste dertig"); assert.ok(l.lijst.some((b: any) => b.plekken.find((p: any) => p.id === ams).weg));
  const ouder = (await vraag("GET", "/api/backups/lijst?alleen=ouder")).json; assert.ok(ouder.aantal > 5 && ouder.aantal < 30); assert.equal((await vraag("GET", "/api/backups/lijst?alleen=los")).json.aantal, 0);
  assert.equal((await vraag("GET", `/api/backups/lijst?plek=${upc}`)).json.lijst[0].plekken.length, 1);
});

test("een losse back-up maken: in het archief, op slot waar dat kan, en apart van het schema", async () => {
  db.prepare("INSERT INTO dagboek VALUES (1000)").run(); const tot = NU + 400 * DAG;
  const r = await vraag("POST", "/api/backups/los", { naam: " Jaarafsluiting ", reden: "Administratie", tot, laag: "archief", slot: true, plekken: [ams, upc] }); assert.equal(r.code, 200, JSON.stringify(r.json));
  const l = await klaar(r.json.id), los = `db/los/${l.bestand}.snap`; assert.deepEqual(er(AMS, "db/los/"), [los]); assert.equal(object(AMS, los).klasse, "GLACIER"); assert.ok(Math.abs(object(AMS, los).lockedUntil - tot) < 1000);
  assert.deepEqual(Object.values(l.plekken).map((p) => [p.laag, Math.abs((p.slotTot ?? 0) - tot) < 1000]), [["archief", true], ["gewoon", false]], "UpCloud heeft geen archief en geen slot, en dat staat erbij");
  const [o] = (await overzicht()).los; assert.deepEqual([o.naam, o.reden, o.tot, o.slot, o.gaatWeg, o.plekken.length, o.plekken[1].slotTot], ["Jaarafsluiting", "Administratie", tot, true, false, 2, 0]); assert.ok(o.door);
  // Terughalen uit alleen deze plek: het exemplaar bij UpCloud is meteen te lezen, dat bij Scaleway pas als het uit het archief is.
  const file = path.join(tmp, "los.sqlite"), terug = async (i: number) => { const t = await restoreFromAny([svc.stores[i]], key, file, { until: l.moment }); const x = new Database(file, { readonly: true }); try { return [t?.snapshot, x.prepare("SELECT MAX(id) FROM dagboek").pluck().get()]; } finally { x.close(); } };
  assert.deepEqual(await terug(1), [los, 1000]); assert.notEqual((await terug(0))[0], los);
  // Bekijken met de tijdmachine; en uit het archief halen kan alleen waar hij in het archief staat.
  assert.equal((await vraag("POST", "/api/timemachine/preview", { at: l.moment })).code, 200);
  assert.equal((await vraag("POST", "/api/backups/ontdooi", { plek: upc, naam: l.bestand })).code, 404); assert.equal((await vraag("POST", "/api/backups/ontdooi", { plek: ams, naam: l.bestand })).code, 200);
  const rij = (await vraag("GET", "/api/backups/lijst?alleen=los")).json.lijst[0]; assert.deepEqual([rij.los.naam, rij.plekken.find((p: any) => p.id === ams).laag, rij.plekken.find((p: any) => p.id === ams).dooi.klaar], ["Jaarafsluiting", "archief", true]); assert.deepEqual(await terug(0), [los, 1000]);
  // Het schema raakt hem niet aan, en op slot gaat hij niet weg.
  await vraag("PUT", "/api/backups/schema", PROFIELEN[1].schema); assert.equal((await vraag("GET", "/api/backups/lijst?alleen=los")).json.lijst[0].plekken.some((p: any) => p.weg), false);
  const weg = await vraag("DELETE", `/api/backups/los/${l.id}`); assert.deepEqual([weg.code, /op slot/.test(weg.json.error)], [409, true]); assert.equal((await vraag("PATCH", `/api/backups/los/${l.id}`, { tot: NU + 30 * DAG })).code, 409);
  assert.equal((await vraag("PATCH", `/api/backups/los/${l.id}`, { naam: "Jaar 2026", tot: 0 })).code, 200); assert.deepEqual((await overzicht()).los.map((x: any) => [x.naam, x.tot, x.reden]), [["Jaar 2026", null, "Administratie"]]);
  db.prepare("DELETE FROM dagboek WHERE id = 1000").run();
});

test("alleen in het archief: de tijdmachine zegt dat, in plaats van iets van een ander moment te laten zien", async () => {
  const b = (await vraag("GET", `/api/backups/lijst?plek=${ams}`)).json.lijst[20]; for (const c of configs) for (const k of er(c.name, "db/snapshots/")) if (k.includes(b.naam)) object(c.name, k).klasse = "GLACIER";
  for (const c of configs) { const o = s3.buckets.get(c.name)!.objects; for (const k of er(c.name, "db/segments/")) o.delete(k); } vergeetInhoud(svc);
  const r = await vraag("POST", "/api/timemachine/preview", { at: b.at }); assert.equal(r.code, 409); assert.match(r.json.error, /staat in het archief/);
});

test("vasthouden: een eigen exemplaar van een back-up die er al is", async () => {
  const l0 = (await vraag("GET", "/api/backups/lijst")).json.lijst, b = l0[10], body = { naam: "Voor de verhuizing", plekken: [ams, upc], bron: b.naam };
  const r = await vraag("POST", "/api/backups/los", body), l = await klaar(r.json.id); assert.deepEqual([l.bestand, l.moment, l.tot], [b.naam, b.at, 0]); assert.deepEqual(object(AMS, `db/los/${b.naam}.snap`).body, object(AMS, `db/snapshots/${b.naam}.snap`).body);
  assert.match((await vraag("POST", "/api/backups/los", body)).json.error, /houd je al vast/); assert.equal((await vraag("POST", "/api/backups/los", { ...body, bron: "1-1-1" })).code, 404);
  // Staat hij op één plek niet meer, dan komt hij van een andere.
  const c = l0[12]; s3.buckets.get(UPC)!.objects.delete(`db/snapshots/${c.naam}.snap`); const t = await vraag("POST", "/api/backups/los", { ...body, naam: "x", bron: c.naam }); await klaar(t.json.id); assert.ok(er(UPC, "db/los/").some((k) => k.includes(c.naam)));
  // Weghalen: het eigen exemplaar gaat weg, met zijn oude versies; de gewone blijft.
  assert.equal((await vraag("DELETE", `/api/backups/los/${l.id}`)).code, 200); await waitFor("weg", () => !lijst(db).some((x) => x.id === l.id), 5000, 50); assert.ok(!er(AMS, "db/los/").some((k) => k.includes(b.naam)) && er(AMS, "db/snapshots/").some((k) => k.includes(b.naam)));
  assert.ok(gezegd.every((z) => !z.includes("verhuizing")), "geen namen in het logboek van de servers");
});

test("na de einddatum gaat hij weg; mag je cloud ergens niets wissen, dan wacht hij op de sleutel van de eigenaar", async () => {
  const { id } = (await vraag("POST", "/api/backups/los", { naam: "Kort", tot: NU + 2 * DAG, plekken: [ams, upc] })).json, l = await klaar(id), k = `db/los/${l.bestand}.snap`; s3.st.nietWissen.add(AMS);
  assert.deepEqual([losHoudtVast(db, 0, l.moment - 1), losHoudtVast(db, 0, l.moment + 1), losHoudtVast(db, l.moment + 1, l.moment + 2), losHoudtVast(db, 0, l.moment + 1, NU + 3 * DAG)], [false, true, false, false], "welke bestanden bij een losse back-up horen");
  await losRonde(svc, NU + DAG); assert.equal(er(UPC, "db/los/").length, 1, "nog niet"); assert.deepEqual(teWissen(db, NU + DAG), []);
  await losRonde(svc, NU + 3 * DAG); assert.deepEqual(er(UPC, "db/los/"), []); assert.deepEqual(er(AMS, "db/los/"), [k]); assert.deepEqual(teWissen(db, NU + 3 * DAG), [k]); assert.equal(lijst(db)[0].plekken[ams].stand, "dicht");
  s3.buckets.get(AMS)!.objects.delete(k); await losRonde(svc, NU + 3 * DAG + 3600e3); assert.equal(lijst(db).length, 1, "niet elke ronde opnieuw proberen"); await losRonde(svc, NU + 5 * DAG); assert.deepEqual(lijst(db), []);
});

test("hapert een opslagplaats, dan staat hij op de andere en volgt die ene later; ook een nieuwe leider maakt het af", async () => {
  s3.st.traag = (m, b, k) => { if (b === UPC && k.startsWith("db/los/") && m === "PUT") s3.st.ingetrokken.add("stuk"); return null; }; const upcStore = svc.stores[1], echt = upcStore.put; upcStore.put = async () => { throw new Error("upcloud-europe-2: PUT → 503"); };
  try {
    const { id } = (await vraag("POST", "/api/backups/los", { naam: "Half", plekken: [ams, upc] })).json; await waitFor("eerste plek", () => lijst(db)[0].plekken[ams].stand === "klaar" && lijst(db)[0].plekken[upc].fout, 15_000, 50);
    assert.equal((await overzicht()).los[0].plekken[1].fout, "stil"); upcStore.put = echt; const l = lijst(db)[0]; await losRonde({ ...svc }, NU + DAG); assert.deepEqual([(await klaar(id)).bestand, er(UPC, "db/los/")], [l.bestand, [`db/los/${l.bestand}.snap`]], "dezelfde, uit de opslag die hem al had");
  } finally { upcStore.put = echt; s3.st.traag = () => null; s3.st.ingetrokken.clear(); }
  // Viel de vorige leider weg voor er iets stond, dan begint de nieuwe opnieuw.
  db.exec("DELETE FROM losse_backups"); db.prepare("INSERT INTO losse_backups (id, naam, gevraagd, bestand, moment, plekken) VALUES ('w', 'x', ?, '9-9-9', 9, ?)").run(NU, JSON.stringify({ [ams]: { naam: AMS, stand: "wacht" } })); await losRonde(svc); assert.notEqual((await klaar("w")).bestand, "9-9-9");
});

test("wat je niet kunt vragen", async () => {
  const goed = { naam: "x", plekken: [ams] }, nee = async (o: object, code: number, zin: RegExp) => { const r = await vraag("POST", "/api/backups/los", { ...goed, ...o }); assert.equal(r.code, code, JSON.stringify(r.json)); assert.match(r.json.error ?? r.json.message, zin); };
  await nee({ tot: NU + 1000 }, 400, /vanaf morgen/); await nee({ tot: NU + 20 * 366 * DAG }, 400, /zestien jaar/); await nee({ slot: true }, 400, /einddatum/); await nee({ plekken: [werk] }, 404, /geen back-up/); await nee({ naam: "  " }, 400, /naam/); await nee({ plekken: [] }, 400, /./);
  db.transaction(() => { for (let i = 0; i < 50; i++) db.prepare("INSERT INTO losse_backups (id, naam, gevraagd) VALUES (?, 'x', 1)").run(`v${i}`); })(); await nee({}, 409, /al 50/); assert.equal((await vraag("DELETE", "/api/backups/los/bestaatniet")).code, 404);
});

test("een nieuwe volledige back-up komt meteen in de gekozen soort opslag, en in een werkopslag gewoon", async () => {
  await vraag("PUT", "/api/backups/schema", { ...ALLES, kort: "zuinig" }); await snapshot(svc); const nieuw = er(AMS, "db/snapshots/").find((k) => !bron.some((b) => b.key === k))!;
  assert.deepEqual([object(AMS, nieuw).klasse, object(UPC, nieuw).klasse, object(WERK, nieuw).klasse], ["ONEZONE_IA", undefined, undefined]); assert.equal((await overzicht()).plekken[0].aantal, DAGEN + 1);
});
