/** Bewaarschema's (src/cluster/bewaarschema.ts, uitdunnen.ts): wat er blijft, dat terughalen blijft werken, ook uit een andere soort opslag, en dat er zonder keuze van de eigenaar niets weggaat. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type { Keten } from "../src/cluster/backup.js";
import type { Schema } from "../src/cluster/bewaarschema.js";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uitdunnen-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js"), { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { aaneenTot, listChain, makeSnapshot, pad, restoreFromStore, uploadSegment } = await import("../src/cluster/backup.js"), { kenmerk, S3Store } = await import("../src/cluster/stores.js");
const { dunUit, naarLang, uitdunplan } = await import("../src/cluster/uitdunnen.js"), { dichtePlekken, dunRonde } = await import("../src/cluster/uitdunronde.js"), { onthoudInhoud } = await import("../src/cluster/backupkaart.js");
const { ALLES, KEUZES, PROFIELEN, leesSchema, naVerloop, profielVan, volNa } = await import("../src/cluster/bewaarschema.js"), { BEDENKTIJD, keuzes, schemaVoor, zetSchema, zetUren } = await import("../src/cluster/backupkeuzes.js");
const { dunBackupsUit } = await import("../src/console/backupsuitdunnen.js");
const profiel = (id: string): Schema => PROFIELEN.find((p) => p.id === id)!.schema, MAANDEN = profiel("maanden");

const DAG = 864e5, NU = Date.UTC(2027, 6, 15, 12), key = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een echte database: elke dag een notitie erbij, met de tijd van toen in de wijzigingen en in de naam van de back-up. */
db.exec("CREATE TABLE dagboek(id INTEGER PRIMARY KEY, tekst TEXT)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
const winkel = (bucket: string, name = bucket) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: name.startsWith("scaleway-") ? "nl-ams" : "x", bucket, accessKey: "cloud", secretKey: "b" } as StoreConfig);
const DAGEN = 130, dagVan = (d: number) => NU - (DAGEN - 1 - d) * DAG, bron: { key: string; body: Buffer }[] = [];
{
  const s = { name: "x", put: async (k: string, body: Buffer) => void bron.push({ key: k, body }) } as never;
  let tot = lastSeq(db);
  for (let d = 0; d < DAGEN; d++) {
    db.prepare("INSERT INTO dagboek VALUES (?, ?)").run(d + 1, `dag ${d}`);
    const e = entriesAfter(db, tot).map((x) => ({ ...x, ts: dagVan(d) - 3600e3 })); await uploadSegment([s], key, e); tot = e.at(-1)!.seq;
    if (d % 5 && d < DAGEN - 3) continue; // niet elke dag een volledige: dat scheelt tijd, en zo komen de losse wijzigingen er ook aan te pas
    const b = await makeSnapshot(db, key, tmp); bron.push({ key: b.key.replace(/\d+\.snap$/, `${dagVan(d)}.snap`), body: fs.readFileSync(b.file) }); b.cleanup();
  }
}
const vul = async (naam: string, slot = false, heet = naam) => {
  const s = winkel(naam, heet); s3.buckets.set(naam, { lock: slot, versioning: true, retentionDays: slot ? 30 : 0, objects: new Map() });
  for (const { key: k, body } of bron) await s.put(k, body);
  await s.put("blobs/fotos/a.jpg", Buffer.from("foto")); await s.put("manifest.enc", Buffer.from("m")); return s;
};
const versies = (naam: string) => [...s3.buckets.get(naam)!.objects].filter(([, v]) => v.length).map(([k]) => k).sort();
const dagboek = async (s: InstanceType<typeof S3Store>, until: number) => {
  const file = path.join(tmp, `terug-${crypto.randomUUID()}.sqlite`), r = await restoreFromStore(s, key, file, { until }); if (!r) return null;
  const d = new Database(file, { readonly: true }); try { return d.prepare("SELECT COUNT(*) FROM dagboek").pluck().get() as number; } finally { d.close(); }
};
let gehaald: string[] = []; beforeEach(() => { gehaald = []; s3.st.nietWissen.clear(); s3.st.traag = (m, _b, k) => { if (m === "GET" && k.startsWith("db/")) gehaald.push(k); return null; }; });

const seg = (start: number, end: number, term = 1) => ({ key: `db/segments/${pad(start)}-${pad(end)}-${term}-${term}.seg`, start, end, termMin: term, termMax: term, size: 10 });
const snap = (seq: number, ts: number, term = 1) => ({ key: `db/snapshots/${pad(seq)}-${term}-${ts}.snap`, seq, term, ts, size: 1000 });
/** Elke dag een volledige back-up en tien stukken met wijzigingen; de laatste is van `tot`. */
function dagelijks(dagen: number, tot = NU): Keten {
  const k: Keten = { snapshots: [], apart: [], segments: [] };
  for (let d = 0; d < dagen; d++) { for (let i = 0; i < 10; i++) k.segments.push(seg(d * 100 + i * 10 + 1, d * 100 + i * 10 + 10)); k.snapshots.unshift(snap((d + 1) * 100, tot - (dagen - 1 - d) * DAG)); }
  return k;
}
const zonder = (k: Keten, schema: Schema, nu = NU): Keten => { const p = uitdunplan(k, schema, { nu }), weg = new Set(p.snapshots.map((s) => s.key)); return { snapshots: k.snapshots.filter((s) => !weg.has(s.key)), apart: k.apart.filter((s) => !weg.has(s.key)), segments: k.segments.filter((s) => !p.segments.includes(s)) }; };
const dagen = (k: Keten) => k.snapshots.map((s) => new Date(s.ts).toISOString().slice(0, 10));
/** Tot welke wijziging je komt als je naar dit moment terug wilt; in deze keten hoort bij elke dag 100. */
const terugNaar = (k: Keten, at: number) => { const s = k.snapshots.find((x) => x.ts <= at)!; return aaneenTot({ snapshots: [s], segments: k.segments }); };

test("van de eerste dagen blijft alles, van daarvoor de eerste van elke maand", () => {
  const k = dagelijks(300), na = zonder(k, MAANDEN), grens = NU - 92 * DAG;
  assert.deepEqual(na.snapshots.filter((s) => s.ts >= grens), k.snapshots.filter((s) => s.ts >= grens));
  assert.deepEqual(dagen(na).filter((d) => d < "2027-04-14"), ["2027-04-13", "2027-04-01", "2027-03-01", "2027-02-01", "2027-01-01", "2026-12-01", "2026-11-01", "2026-10-01", "2026-09-19"], "de dag vóór de grens is het begin van alles wat blijft");
  for (let d = 0; d <= 92; d++) assert.equal(terugNaar(na, NU - d * DAG), aaneenTot(k), `${d} dagen terug sluit alles nog aan`);
  assert.equal(terugNaar(na, Date.UTC(2027, 1, 10)), na.snapshots.find((s) => s.ts < Date.UTC(2027, 1, 10))!.seq, "in een uitgedunde maand kom je uit bij die ene back-up");
  assert.deepEqual(zonder(na, MAANDEN), na, "een tweede keer verandert er niets");
  assert.equal(uitdunplan(k, { ...ALLES, alles: 365 }, { nu: NU }).snapshots.length, 0); assert.equal(uitdunplan(k, ALLES, { nu: NU }).segments.length, 0);
});

test("grootvader, vader, zoon; en een jaar terug met maanden, kwartalen en een jaar", () => {
  const k = dagelijks(800), gvz = dagen(zonder(k, profiel("generaties")));
  // NU is donderdag 15 juli 2027: acht dagen alles, vier maandagen, twaalf keer de eerste van de maand.
  assert.deepEqual(gvz, ["2027-07-15", "2027-07-14", "2027-07-13", "2027-07-12", "2027-07-11", "2027-07-10", "2027-07-09", "2027-07-08", "2027-07-07", "2027-07-05", "2027-07-01", "2027-06-28", "2027-06-21",
    "2027-06-01", "2027-05-01", "2027-04-01", "2027-03-01", "2027-02-01", "2027-01-01", "2026-12-01", "2026-11-01", "2026-10-01", "2026-09-01", "2026-08-01"]);
  const jaar = dagen(zonder(k, profiel("jaar"))); assert.equal(jaar.filter((d) => d >= "2027-06-14").length, 32);
  assert.deepEqual(jaar.filter((d) => d < "2027-06-14"), ["2027-06-01", "2027-05-01", "2027-04-01", "2027-03-01", "2027-02-01", "2027-01-01", "2026-12-01", "2026-11-01", "2026-10-01", "2026-09-01", "2026-08-01"], "kwartaal en jaar delen de eerste van de maand");
  const los = dagen(zonder(k, { ...ALLES, alles: 7, kwartaal: 4, jaar: 2 })); assert.deepEqual(los.filter((d) => d < "2027-07-07"), ["2027-07-01", "2027-04-01", "2027-01-01", "2026-10-01", "2026-01-01"]);
});

test("elke dag opnieuw komt op hetzelfde uit als één keer aan het eind, bij elk profiel", () => {
  const alles = dagelijks(260);
  for (const { id, schema } of PROFIELEN) {
    let k: Keten = { snapshots: [], apart: [], segments: [] };
    for (let d = 0; d < 260; d++) {
      const ts = NU - (259 - d) * DAG;
      k = zonder({ ...k, snapshots: [alles.snapshots[259 - d], ...k.snapshots], segments: [...k.segments, ...alles.segments.slice(d * 10, d * 10 + 10)] }, schema, ts);
    }
    assert.deepEqual(k, zonder(alles, schema), id);
  }
});

test("bij twijfel gaat er niets weg", () => {
  const niets = { snapshots: [], segments: [], naarLang: [] }, k = dagelijks(300), plan = (x: Keten, s: Schema = MAANDEN) => uitdunplan(x, s, { nu: NU });
  assert.deepEqual(plan({ ...k, segments: k.segments.filter((_, i) => i !== 2500) }), plan(k), "een gat dat een volledige back-up opvult is er geen");
  assert.deepEqual(plan({ ...k, segments: [...k.segments, seg(30_050, 30_060)] }), niets, "niet aaneengesloten tot het eind");
  assert.deepEqual(plan(dagelijks(300, NU - 400 * DAG)).snapshots.length, plan(k).snapshots.length, "staat je cloud uit, dan telt het vanaf de nieuwste back-up");
  const uit = zonder(dagelijks(80, NU - 400 * DAG), MAANDEN); assert.equal(uit.snapshots.length, 80);
  assert.deepEqual(plan({ ...k, snapshots: [] }), niets); assert.deepEqual(plan({ snapshots: [], apart: [], segments: [] }), niets);
  // Alleen wat te kiezen is; iets anders is geen schema, en dan blijft alles.
  for (const x of [null, "x", {}, { ...MAANDEN, alles: 1 }, { ...MAANDEN, maand: 13 }, { ...MAANDEN, lang: "warm" }, { ...MAANDEN, kort: "archief" }]) assert.equal(leesSchema(x), null);
  for (const { id, schema } of PROFIELEN) { assert.deepEqual(leesSchema({ ...schema, extra: 1 }), schema); assert.equal(profielVan({ ...schema, lang: "zuinig" }), id); }
  assert.equal(profielVan({ ...MAANDEN, dag: 7 }), "eigen"); assert.ok(KEUZES.alles.every((d) => d === 0 || d >= 7));
  // Een klok die een dag verkeerd stond: van na die back-up verdwijnt niets.
  const raar = { ...k, snapshots: k.snapshots.map((s) => (s.seq === 29_000 ? snap(29_000, NU - 2000 * DAG) : s)) }, na = zonder(raar, MAANDEN);
  for (let d = 0; d <= 92; d++) if (d !== 10) assert.equal(terugNaar(na, NU - d * DAG), aaneenTot(k));
});

test("wat een afgezette leider maakte gaat weg, en telt nooit als de back-up van een maand", () => {
  const k = dagelijks(300), fout = snap(10_050, k.snapshots.find((s) => s.seq === 10_000)!.ts + 3600e3, 1);
  // Vanaf wijziging 10.001 schreef een nieuwe leider (term 2); de oude maakte daarna nog een volledige back-up.
  const t2 = { apart: [], snapshots: [fout, ...k.snapshots.map((s) => (s.seq > 10_000 ? snap(s.seq, s.ts, 2) : s))].sort((a, b) => b.seq - a.seq), segments: k.segments.map((s) => (s.start > 10_000 ? seg(s.start, s.end, 2) : s)) };
  const plan = uitdunplan(t2, MAANDEN, { nu: NU }); assert.ok(plan.snapshots.some((s) => s.key === fout.key)); assert.equal(aaneenTot(zonder(t2, MAANDEN)), aaneenTot(t2));
});

test("vooruitkijken: hoeveel er na een jaar staan, en wanneer er niets meer bij komt", () => {
  assert.deepEqual(naVerloop(ALLES, 365), { recent: 366, ouder: 0 }); assert.deepEqual([volNa(ALLES), volNa(MAANDEN)], [null, null]);
  const g = profiel("generaties"), vol = volNa(g)!; assert.ok(vol > 365 && vol < 400); assert.deepEqual(naVerloop(g, vol), naVerloop(g, vol * 2), "vol is echt vol"); assert.equal(naVerloop(g, vol).recent, 9);
  const a = profiel("administratie"), oudste = naVerloop(a, volNa(a)!); assert.ok(oudste.ouder >= 17 && oudste.ouder <= 19, "elf maanden en zeven jaren, naast de laatste 30 dagen");
});

test("terughalen na het uitdunnen: elk moment van de laatste drie maanden, en daarvoor de back-up van die maand", async () => {
  const s = await vul("echt"), voor = versies("echt"), eerst = await Promise.all([1, 40, 91].map((d) => dagboek(s, NU - d * DAG))), uit = await dunUit(s, MAANDEN, NU);
  assert.ok(uit !== "dicht" && uit.snapshots.length > 2 && uit.segments.length > 20);
  const na = versies("echt"), weg = voor.filter((k) => !na.includes(k)); assert.deepEqual(weg, [...uit.snapshots, ...uit.segments].map((x) => x.key).sort(), "ook de oude versies zijn echt weg, en verder niets");
  assert.ok(na.includes("blobs/fotos/a.jpg") && na.includes("manifest.enc"));
  assert.deepEqual(await Promise.all([1, 40, 91].map((d) => dagboek(s, NU - d * DAG))), eerst); assert.deepEqual(eerst, [DAGEN - 1, DAGEN - 40, DAGEN - 91]);
  assert.equal(await dagboek(s, Infinity), DAGEN);
  gehaald = []; const maart = (await listChain(s)).snapshots.at(-1)!, n = await dagboek(s, maart.ts + 5 * DAG);
  assert.equal(n, Math.round((maart.ts - dagVan(0)) / DAG) + 1, "de ene van die maand"); assert.deepEqual(gehaald, [maart.key], "na het gat wordt er niets voor niets opgehaald");
});

test("wat ouder is in het archief: eerst een kopie, dan pas de gewone weg, en terug te halen zodra hij eruit is", async () => {
  const s = await vul("archief", false, "scaleway-nl-ams-a"), schema: Schema = { ...ALLES, alles: 30, maand: 12, lang: "archief" }, plan = async () => uitdunplan(await listChain(s), schema, { nu: NU, ruil: true });
  const eerst = await plan(); assert.ok(eerst.naarLang.length >= 3); assert.ok(eerst.naarLang.every((x) => !eerst.snapshots.includes(x)), "zolang er geen kopie is, blijft hij");
  const klaar = await naarLang(s, schema, eerst); assert.equal(klaar.length, eerst.naarLang.length);
  const lang = versies("archief").filter((k) => k.startsWith("db/lang/")); assert.deepEqual(lang, eerst.naarLang.map((x) => x.key.replace("snapshots", "lang")).sort()); assert.ok(lang.every((k) => s3.buckets.get("archief")!.objects.get(k)!.at(-1)!.klasse === "GLACIER"));
  const uit = await dunUit(s, schema, NU); assert.ok(uit !== "dicht" && eerst.naarLang.every((x) => uit.snapshots.some((y) => y.key === x.key))); assert.deepEqual((await plan()), { snapshots: [], segments: [], naarLang: [] }, "daarna is er niets meer te doen");
  assert.equal(await dagboek(s, NU - 20 * DAG), DAGEN - 20, "de laatste dagen staan er gewoon nog");
  const oud = eerst.naarLang.at(-1)!; await assert.rejects(dagboek(s, oud.ts), /staat in het archief/);
  await s.uitArchief(`db/lang/${oud.naam}.snap`, 7); assert.equal(await dagboek(s, oud.ts), Math.round((oud.ts - dagVan(0)) / DAG) + 1);
  // Een kopie die niet klopt telt niet: dan blijft de gewone staan, en komt er een nieuwe.
  const t = await vul("half", false, "scaleway-nl-ams-b"), [een] = (await (async () => uitdunplan(await listChain(t), schema, { nu: NU, ruil: true }))()).naarLang; await t.put(`db/lang/${een.naam}.snap`, Buffer.from("half"));
  const weer = uitdunplan(await listChain(t), schema, { nu: NU, ruil: true }); assert.ok(weer.naarLang.some((x) => x.key === een.key) && !weer.snapshots.some((x) => x.key === een.key));
});

test("terug naar een oud moment haalt niet alles van daarna op", async () => {
  const s = await vul("ver"), at = dagVan(22); gehaald = []; assert.equal(await dagboek(s, at), 23);
  assert.ok(gehaald.filter((k) => k.includes("segments")).length <= 6, `${gehaald.length} opgehaald`);
});

test("mag de sleutel niets wissen, dan verandert er niets; wat nog op slot staat wacht", async () => {
  const s = await vul("dicht"), voor = versies("dicht"); s3.st.nietWissen.add("dicht");
  assert.equal(await dunUit(s, MAANDEN, NU), "dicht"); assert.deepEqual(versies("dicht"), voor);
  const op = await vul("slot", true), vol = versies("slot"); assert.equal(await dunUit(op, MAANDEN, NU), "dicht"); assert.deepEqual(versies("slot"), vol);
  // Zeven dagen kiezen terwijl alles 30 dagen op slot staat: dan blijft alles 31 dagen, en is dat geen weigering.
  const { metSlot } = await import("../src/cluster/uitdunnen.js"); assert.equal((await metSlot(op, profiel("generaties"))).alles, 31); assert.equal((await metSlot(s, profiel("generaties"))).alles, 7); assert.equal((await metSlot(op, MAANDEN)).alles, 92); assert.equal((await metSlot(op, ALLES)).alles, 0);
});

test("de vaste ronde: alleen als de eigenaar het koos, een dag later, één opslagplaats per dag, en alleen als alles goed is", async () => {
  const een = await vul("een"), twee = await vul("twee"), drie = await vul("drie"), instelling = new Map<string, string>(), gezegd: string[] = [];
  const svc = { stores: [een, twee, drie], getSetting: (k: string) => instelling.get(k) ?? "", setSettingRaw: (k: string, v: string) => void instelling.set(k, v), event: (soort: string, zin: string) => void gezegd.push(`${soort} ${zin}`) } as never;
  const rijen = async () => Promise.all([een, twee, drie].map(async (s) => { onthoudInhoud(svc, s, await listChain(s)); return { store: s.name, kenmerk: kenmerk(s.config), ok: true, stand: "goed" as "goed" | "mis", durationMs: 1, totaal: 1, mist: 0, stuk: 0 }; }));
  const vol = versies("een"), aantal = () => ["een", "twee", "drie"].filter((n) => versies(n).length < vol.length);
  assert.deepEqual(keuzes(svc), { standaard: ALLES, eigen: {}, vanaf: 0, uren: null, gekozen: false }); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), [], "zonder keuze blijft alles");
  zetSchema(svc, MAANDEN, null, NU - BEDENKTIJD + 60_000); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), [], "je kunt je nog een dag bedenken");
  zetSchema(svc, MAANDEN, null, NU - BEDENKTIJD);
  const mis = await rijen(); mis[2].stand = "mis"; await dunRonde(svc, mis, NU); assert.deepEqual(aantal(), [], "eerst moet alles in orde zijn");
  s3.st.nietWissen.add("een");
  await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["twee"]); assert.deepEqual(dichtePlekken(svc), [kenmerk(een.config)]);
  // Eén opslagplaats met een eigen schema, en daarna weer gewoon.
  zetSchema(svc, ALLES, kenmerk(drie.config), NU - BEDENKTIJD); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["twee"]); assert.deepEqual([schemaVoor(keuzes(svc), drie.config), schemaVoor(keuzes(svc), twee.config)], [ALLES, MAANDEN]);
  zetSchema(svc, null, kenmerk(drie.config), NU - BEDENKTIJD);
  await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["twee", "drie"]); assert.equal(gezegd.length, 2);
  assert.match(gezegd[0], /^backup\.uitgedund Oude back-ups uitgedund bij twee: \d+ volledige back-ups en \d+ losse wijzigingen weg, samen 0,0 GB$/);
  s3.st.nietWissen.clear(); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["een", "twee", "drie"]); assert.deepEqual(dichtePlekken(svc), [], "mag het weer, dan staat dat er ook");
  await dunRonde(svc, await rijen(), NU); assert.equal(gezegd.length, 3, "er is niets meer te doen");
  zetUren(svc, 12); assert.deepEqual([keuzes(svc).uren, keuzes(svc).standaard], [12, MAANDEN]);
});

test("wat eerder bij Regels gekozen was geldt nog, en een kapotte instelling bewaart alles", () => {
  const met = (o: Record<string, string>) => keuzes({ getSetting: (k: string) => o[k] } as never);
  assert.deepEqual(met({ "beleid:cloud": JSON.stringify({ "back-ups-bewaren": { stand: "verplicht", waarde: 92 } }) }).standaard, MAANDEN); assert.deepEqual(met({ "beleid:cloud": "{}" }).standaard, ALLES);
  assert.deepEqual(met({ backup_schema: "{stuk" }).standaard, ALLES); assert.deepEqual(met({ backup_schema: JSON.stringify({ standaard: { alles: 7 }, eigen: { a: { alles: 1 } }, uren: 1 }) }), { standaard: ALLES, eigen: {}, vanaf: 0, uren: null, gekozen: false });
});

test("vanuit GitHub: alleen met een schema, alleen bij Scaleway, met de sleutel van de eigenaar en zonder aantallen in het openbare logboek", async () => {
  await vul("ams"); await vul("upc"); const log: string[] = [], vol = versies("ams"), eigenaar = async () => ({ accessKey: "eigenaar", secretKey: "e" }), AMS = "scaleway-nl-ams-backup";
  const x = { stores: [winkel("ams", AMS).config, winkel("upc", "upcloud-kopie").config], eigenaar, log: (s: string) => void log.push(s), nu: NU }, met = (schema: Schema, o = {}) => ({ vanaf: 0, schemas: { [AMS]: schema, "upcloud-kopie": schema, "scaleway-fr-par-backup": schema }, los: [] as string[], ...o });
  for (const opruimen of [undefined, met(ALLES), met({ alles: 1 } as never), met(MAANDEN, { vanaf: NU + 1 })]) assert.equal(await dunBackupsUit({ ...x, opruimen }), true); assert.deepEqual(versies("ams"), vol); assert.match(log[0], /bewaart nu altijd alles/); assert.match(log[3], /gaat morgen in/);
  s3.st.ingetrokken.add("cloud"); // alleen de sleutel van de eigenaar werkt nog
  try { assert.equal(await dunBackupsUit({ ...x, opruimen: met(MAANDEN) }), true); assert.equal(await dunBackupsUit({ ...x, opruimen: met(MAANDEN) }), true); } finally { s3.st.ingetrokken.clear(); }
  assert.ok(versies("ams").length < vol.length); assert.deepEqual(versies("upc"), vol);
  assert.deepEqual(log.slice(4), [`✓ ${AMS}: wat niet meer hoeft te blijven is weg`, `○ ${AMS}: er is niets om weg te halen`]);
  // Losse back-ups die over hun datum zijn, ook zonder schema; en nooit iets buiten hun map.
  const los = winkel("ams", AMS); for (const k of ["db/los/1-1-1.snap", "db/los/2-1-2.snap"]) await los.put(k, Buffer.from("x")); const er = versies("ams");
  assert.equal(await dunBackupsUit({ ...x, opruimen: met(ALLES, { los: ["db/los/1-1-1.snap", "manifest.enc", "db/los/../../blobs/fotos/a.jpg"] }) }), true); assert.deepEqual(er.filter((k) => !versies("ams").includes(k)), ["db/los/1-1-1.snap"]);
  s3.st.nietWissen.add("upc"); assert.equal(await dunBackupsUit({ ...x, stores: [winkel("upc", "scaleway-fr-par-backup").config], opruimen: met(MAANDEN) }), false); assert.match(log.at(-1)!, /mag hier niets wissen/);
});
