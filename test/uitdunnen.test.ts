/** Oude back-ups uitdunnen (src/cluster/uitdunnen.ts): wat er weg mag, dat terughalen blijft werken, en dat er zonder keuze van de eigenaar niets weggaat. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type { Keten } from "../src/cluster/backup.js";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uitdunnen-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js"), { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { aaneenTot, listChain, makeSnapshot, pad, restoreFromStore, uploadSegment } = await import("../src/cluster/backup.js"), { kenmerk, S3Store } = await import("../src/cluster/stores.js");
const { dun, dunUit, uitdunplan } = await import("../src/cluster/uitdunnen.js"), { dichtePlekken, dunRonde } = await import("../src/cluster/uitdunronde.js");
const { dunBackupsUit } = await import("../src/console/backupsuitdunnen.js"), { instellingen } = await import("../src/beleid/lijst.js");

const DAG = 864e5, NU = Date.UTC(2027, 6, 15, 12), key = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een echte database: elke dag een notitie erbij, met de tijd van toen in de wijzigingen en in de naam van de back-up. */
db.exec("CREATE TABLE dagboek(id INTEGER PRIMARY KEY, tekst TEXT)"); installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
const winkel = (bucket: string, name = bucket) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket, accessKey: "cloud", secretKey: "b" } as StoreConfig);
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
const vul = async (naam: string, slot = false) => {
  const s = winkel(naam); s3.buckets.set(naam, { lock: slot, versioning: true, retentionDays: slot ? 30 : 0, objects: new Map() });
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
  const k: Keten = { snapshots: [], segments: [] };
  for (let d = 0; d < dagen; d++) { for (let i = 0; i < 10; i++) k.segments.push(seg(d * 100 + i * 10 + 1, d * 100 + i * 10 + 10)); k.snapshots.unshift(snap((d + 1) * 100, tot - (dagen - 1 - d) * DAG)); }
  return k;
}
const zonder = (k: Keten, dagen: number, nu = NU): Keten => { const p = uitdunplan(k, dagen, nu); return { snapshots: k.snapshots.filter((s) => !p.snapshots.includes(s)), segments: k.segments.filter((s) => !p.segments.includes(s)) }; };
/** Tot welke wijziging je komt als je naar dit moment terug wilt; in deze keten hoort bij elke dag 100. */
const terugNaar = (k: Keten, at: number) => { const s = k.snapshots.find((x) => x.ts <= at)!; return aaneenTot({ snapshots: [s], segments: k.segments }); };

test("van de laatste drie maanden blijft alles, van daarvoor de laatste van elke maand", () => {
  const k = dagelijks(300), na = zonder(k, 92), grens = NU - 92 * DAG;
  assert.deepEqual(na.snapshots.filter((s) => s.ts >= grens), k.snapshots.filter((s) => s.ts >= grens));
  assert.deepEqual(na.snapshots.filter((s) => s.ts < grens).map((s) => new Date(s.ts).toISOString().slice(0, 10)), ["2027-04-13", "2027-03-31", "2027-02-28", "2027-01-31", "2026-12-31", "2026-11-30", "2026-10-31", "2026-09-30"]);
  for (let d = 0; d <= 92; d++) assert.equal(terugNaar(na, NU - d * DAG), aaneenTot(k), `${d} dagen terug sluit alles nog aan`);
  assert.equal(terugNaar(na, Date.UTC(2027, 1, 10)), na.snapshots.find((s) => s.ts < Date.UTC(2027, 1, 10))!.seq, "in een uitgedunde maand kom je uit bij die ene back-up");
  assert.deepEqual(zonder(na, 92), na, "een tweede keer verandert er niets");
  assert.equal(uitdunplan(k, 365, NU).snapshots.length, 0);
});

test("elke dag opnieuw komt op hetzelfde uit als één keer aan het eind", () => {
  const alles = dagelijks(260); let k: Keten = { snapshots: [], segments: [] };
  for (let d = 0; d < 260; d++) {
    const ts = NU - (259 - d) * DAG;
    k = zonder({ snapshots: [...alles.snapshots.filter((s) => s.ts === ts), ...k.snapshots], segments: [...k.segments, ...alles.segments.slice(d * 10, d * 10 + 10)] }, 92, ts);
  }
  assert.deepEqual(k, zonder(alles, 92));
});

test("bij twijfel gaat er niets weg", () => {
  const niets = { snapshots: [], segments: [] }, k = dagelijks(300);
  assert.deepEqual(uitdunplan({ ...k, segments: k.segments.filter((_, i) => i !== 2500) }, 92, NU), { snapshots: uitdunplan(k, 92, NU).snapshots, segments: uitdunplan(k, 92, NU).segments }, "een gat dat een volledige back-up opvult is er geen");
  assert.deepEqual(uitdunplan({ ...k, segments: [...k.segments, seg(30_050, 30_060)] }, 92, NU), niets, "niet aaneengesloten tot het eind");
  assert.deepEqual(uitdunplan(dagelijks(300, NU - 400 * DAG), 92, NU).snapshots.length, uitdunplan(k, 92, NU).snapshots.length, "staat je cloud uit, dan telt het vanaf de nieuwste back-up");
  const uit = zonder(dagelijks(80, NU - 400 * DAG), 92); assert.equal(uit.snapshots.length, 80);
  for (const dagen of [0, 1, 30, NaN]) assert.deepEqual(uitdunplan(k, dagen, NU), niets, `${dagen} dagen is geen keuze`);
  assert.deepEqual(uitdunplan({ snapshots: [], segments: k.segments }, 92, NU), niets); assert.deepEqual(uitdunplan({ snapshots: [], segments: [] }, 92, NU), niets);
  // Een klok die een dag verkeerd stond: van na die back-up verdwijnt niets.
  const raar = { ...k, snapshots: k.snapshots.map((s) => (s.seq === 29_000 ? snap(29_000, NU - 2000 * DAG) : s)) }, na = zonder(raar, 92);
  for (let d = 0; d <= 92; d++) if (d !== 10) assert.equal(terugNaar(na, NU - d * DAG), aaneenTot(k));
});

test("wat een afgezette leider maakte gaat weg, en telt nooit als de back-up van een maand", () => {
  const k = dagelijks(300), fout = snap(10_050, k.snapshots.find((s) => s.seq === 10_000)!.ts + 3600e3, 1);
  // Vanaf wijziging 10.001 schreef een nieuwe leider (term 2); de oude maakte daarna nog een volledige back-up.
  const t2 = { snapshots: [fout, ...k.snapshots.map((s) => (s.seq > 10_000 ? snap(s.seq, s.ts, 2) : s))].sort((a, b) => b.seq - a.seq), segments: k.segments.map((s) => (s.start > 10_000 ? seg(s.start, s.end, 2) : s)) };
  const plan = uitdunplan(t2, 92, NU); assert.ok(plan.snapshots.includes(fout)); assert.equal(aaneenTot(zonder(t2, 92)), aaneenTot(t2));
});

test("terughalen na het uitdunnen: elk moment van de laatste drie maanden, en daarvoor de back-up van die maand", async () => {
  const s = await vul("echt"), voor = versies("echt"), eerst = await Promise.all([1, 40, 91].map((d) => dagboek(s, NU - d * DAG))), uit = await dunUit(s, 92, NU);
  assert.ok(uit !== "dicht" && uit.snapshots.length > 2 && uit.segments.length > 20);
  const na = versies("echt"), weg = voor.filter((k) => !na.includes(k)); assert.deepEqual(weg, [...uit.snapshots, ...uit.segments].map((x) => x.key).sort(), "ook de oude versies zijn echt weg, en verder niets");
  assert.ok(na.includes("blobs/fotos/a.jpg") && na.includes("manifest.enc"));
  assert.deepEqual(await Promise.all([1, 40, 91].map((d) => dagboek(s, NU - d * DAG))), eerst); assert.deepEqual(eerst, [DAGEN - 1, DAGEN - 40, DAGEN - 91]);
  assert.equal(await dagboek(s, Infinity), DAGEN);
  gehaald = []; const maart = (await listChain(s)).snapshots.at(-1)!, n = await dagboek(s, maart.ts + 5 * DAG);
  assert.equal(n, Math.round((maart.ts - dagVan(0)) / DAG) + 1, "de laatste van die maand"); assert.deepEqual(gehaald, [maart.key], "na het gat wordt er niets voor niets opgehaald");
});

test("terug naar een oud moment haalt niet alles van daarna op", async () => {
  const s = await vul("ver"), at = dagVan(22); gehaald = []; assert.equal(await dagboek(s, at), 23);
  assert.ok(gehaald.filter((k) => k.includes("segments")).length <= 6, `${gehaald.length} opgehaald`);
});

test("mag de sleutel niets wissen, dan verandert er niets; op slot ook niet", async () => {
  const s = await vul("dicht"), voor = versies("dicht"); s3.st.nietWissen.add("dicht");
  assert.equal(await dunUit(s, 92, NU), "dicht"); assert.deepEqual(versies("dicht"), voor);
  const op = await vul("slot", true), vol = versies("slot"); assert.equal(await dunUit(op, 92, NU), "dicht"); assert.deepEqual(versies("slot"), vol);
});

test("de vaste ronde: alleen als de eigenaar het koos, één opslagplaats per dag, en alleen als alles goed is", async () => {
  const een = await vul("een"), twee = await vul("twee"), drie = await vul("drie"), instelling = new Map<string, string>(), gezegd: string[] = [], keuze = instellingen.get("back-ups-bewaren")!;
  const svc = { stores: [een, twee, drie], getSetting: (k: string) => instelling.get(k) ?? "", setSettingRaw: (k: string, v: string) => void instelling.set(k, v), event: (soort: string, zin: string) => void gezegd.push(`${soort} ${zin}`) } as never;
  const rijen = async () => Promise.all([een, twee, drie].map(async (s) => ({ store: s.name, kenmerk: kenmerk(s.config), ok: true, stand: "goed" as "goed" | "mis", durationMs: 1, totaal: 1, mist: 0, stuk: 0, dun: dun(await listChain(s), NU) })));
  const vol = versies("een"), aantal = () => ["een", "twee", "drie"].filter((n) => versies(n).length < vol.length);
  assert.equal(keuze.standaard, 0); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), [], "zonder keuze blijft alles");
  keuze.standaard = 92;
  try {
    const mis = await rijen(); mis[2].stand = "mis"; await dunRonde(svc, mis, NU); assert.deepEqual(aantal(), [], "eerst moet alles in orde zijn");
    s3.st.nietWissen.add("een");
    await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["twee"]); assert.deepEqual(dichtePlekken(svc), [kenmerk(een.config)]);
    await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["twee", "drie"]); assert.equal(gezegd.length, 2);
    assert.match(gezegd[0], /^backup\.uitgedund Oude back-ups uitgedund bij twee: \d+ volledige back-ups en \d+ losse wijzigingen weg, samen 0,0 GB$/);
    s3.st.nietWissen.clear(); await dunRonde(svc, await rijen(), NU); assert.deepEqual(aantal(), ["een", "twee", "drie"]); assert.deepEqual(dichtePlekken(svc), [], "mag het weer, dan staat dat er ook");
    await dunRonde(svc, await rijen(), NU); assert.equal(gezegd.length, 3, "er is niets meer te doen");
  } finally { keuze.standaard = 0; }
});

test("vanuit GitHub: alleen met een bewaartijd, alleen bij Scaleway, met de sleutel van de eigenaar en zonder aantallen in het openbare logboek", async () => {
  await vul("ams"); await vul("upc"); const log: string[] = [], vol = versies("ams"), eigenaar = { accessKey: "eigenaar", secretKey: "e" };
  const x = { stores: [winkel("ams", "scaleway-nl-ams-backup").config, winkel("upc", "upcloud-kopie").config], eigenaar, log: (s: string) => void log.push(s), nu: NU };
  assert.equal(await dunBackupsUit({ ...x, dagen: 0 }), true); assert.deepEqual(versies("ams"), vol); assert.match(log[0], /bewaart nu altijd alles/);
  s3.st.ingetrokken.add("cloud"); // alleen de sleutel van de eigenaar werkt nog
  try { assert.equal(await dunBackupsUit({ ...x, dagen: 92 }), true); assert.equal(await dunBackupsUit({ ...x, dagen: 92 }), true); } finally { s3.st.ingetrokken.clear(); }
  assert.ok(versies("ams").length < vol.length); assert.deepEqual(versies("upc"), vol);
  assert.deepEqual(log.slice(1), ["✓ scaleway-nl-ams-backup: oude back-ups zijn uitgedund", "○ scaleway-nl-ams-backup: er is nog niets oud genoeg om weg te halen"]);
  s3.st.nietWissen.add("upc"); assert.equal(await dunBackupsUit({ ...x, stores: [winkel("upc", "scaleway-fr-par-backup").config], dagen: 92 }), false); assert.match(log.at(-1)!, /mag hier ook niets wissen/);
});
