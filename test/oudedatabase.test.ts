/** Een database die na een overname opzij staat (src/cluster/oudedatabase.ts): alleen bewaren wat nergens anders staat, en pas wissen als de eigenaar dat wil. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oudedatabase-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "cloud"), MAIL_DOMAINS: "groot.test" });
const { db: eigen } = await import("../src/db.js");
const { applyEntries, installReplication, lastSeqTerm, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { uploadSegment } = await import("../src/cluster/backup.js");
const { bekijkOude, watMist, zoekRest } = await import("../src/cluster/oudedatabase.js");
const { makeStore } = await import("../src/cluster/stores.js");
const { Logdoos } = await import("../src/centraallog/opslag.js"); const { zetLogdoos } = await import("../src/centraallog/vang.js");
const { instellingen } = await import("../src/beleid/lijst.js");
const key = crypto.randomBytes(32), winkel = (naam: string) => makeStore({ name: naam, type: "fs", purpose: "replica", dir: path.join(tmp, naam) } as never);
after(() => { eigen.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

type DB = Database.Database; type Entry = Parameters<typeof uploadSegment>[2][number];
const maak = (file: string, term: number) => {
  fs.mkdirSync(path.dirname(file), { recursive: true }); const d = new Database(file); d.exec("CREATE TABLE IF NOT EXISTS notities (id INTEGER PRIMARY KEY, tekst TEXT); CREATE TABLE IF NOT EXISTS stand (naam TEXT PRIMARY KEY, n INTEGER)");
  installReplication(d); setTerm(d, term); setLease(d, Date.now() + 60_000); return d;
};
const zet = (d: DB, id: number, tekst: string) => d.prepare("INSERT INTO notities VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET tekst = excluded.tekst").run(id, tekst);
const log = (d: DB, van = 0) => d.prepare("SELECT seq, term, ts, tbl, op, data FROM _changelog WHERE seq > ? ORDER BY seq").all(van) as Entry[];
const map = path.join(tmp, "data"), opzij = (n: string) => path.join(map, "orphans", n), oudBestand = (n: string) => path.join(opzij(n), "eigen-cloud.sqlite");

/** De oude leider schreef na de overname nog `na`; de nieuwe leider ging verder vanaf wat ze samen hadden. */
async function splits(naam: string, na: (d: DB) => void, nieuw: (d: DB) => void) {
  const oud = maak(oudBestand(naam), 1), s = winkel(`winkel-${naam}`); zet(oud, 1, "samen"); zet(oud, 2, "ook samen"); oud.prepare("INSERT INTO stand VALUES ('mail', 1)").run();
  const samen = log(oud), leider = maak(path.join(tmp, `nieuw-${naam}.sqlite`), 2); applyEntries(leider, 0, 0, samen); na(oud); oud.close();
  await uploadSegment([s], key, samen); const van = lastSeqTerm(leider).seq; nieuw(leider); const later = log(leider, van); if (later.length) await uploadSegment([s], key, later);
  return { s, leider };
}

test("alleen wat na de splitsing kwam en nu nergens staat; ook wat de vorige leider nog zelf in de opslag zette telt daarbij", async () => {
  const { s, leider } = await splits("a", (d) => { zet(d, 3, "nooit aangekomen"); zet(d, 1, "eerst dit"); zet(d, 1, "gewijzigd"); d.prepare("UPDATE stand SET n = 2").run(); d.prepare("DELETE FROM notities WHERE id = 2").run(); },
    (d) => { d.prepare("UPDATE stand SET n = 2").run(); zet(d, 9, "van de nieuwe leider"); });
  const uit = (await zoekRest(oudBestand("a"), [s], key))!; assert.equal(uit.rest.length, 5); assert.equal(uit.samen.seq, 3);
  assert.deepEqual(watMist(leider, uit.rest).map((e) => [e.tbl, e.op, JSON.parse(e.data)]), [["notities", "I", { id: 3, tekst: "nooit aangekomen" }], ["notities", "U", { id: 1, tekst: "gewijzigd" }], ["notities", "D", { id: 2 }]]);
  await uploadSegment([s], key, uit.rest.slice(0, 2)); assert.equal((await zoekRest(oudBestand("a"), [s], key))!.rest.length, 5);
  leider.close();
});

test("wissen kan uit; staat het aan, dan blijft het uittreksel", async () => {
  fs.rmSync(path.join(map, "orphans"), { recursive: true, force: true });
  const { s, leider } = await splits("b", (d) => zet(d, 3, "nooit aangekomen"), (d) => zet(d, 9, "nieuw")), svc = { dataDir: map, stores: [s], keys: { db: key }, db: leider }, keuze = instellingen.get("oude-databases")!;
  assert.equal(keuze.standaard, true); keuze.standaard = false; // uitgezet bij Regels
  await bekijkOude(svc); const rest = JSON.parse(fs.readFileSync(path.join(opzij("b"), "rest.json"), "utf8"));
  assert.deepEqual([rest.alles, rest.mist.length, JSON.parse(rest.mist[0].data).tekst], [1, 1, "nooit aangekomen"]); assert.ok(fs.existsSync(oudBestand("b")), "dan blijft hij staan");
  const boek = new Logdoos(tmp); zetLogdoos(boek); await bekijkOude(svc); zetLogdoos(null); // ook als hij al bekeken is, staat elke dag in het logboek wat er nog is
  assert.match(boek.lees({ aantal: 9, soorten: ["taak"] }).map((r) => r.tekst).join(), /die er nog staan: 1, samen [\d,]+ GB\. Wijzigingen daaruit die nergens anders staan: 1 \(notities 1\), apart bewaard\./); boek.sluit();
  keuze.standaard = true;
  try {
    await bekijkOude(svc); assert.deepEqual(fs.readdirSync(opzij("b")), ["rest.json"]);
    await bekijkOude(svc); assert.ok(fs.existsSync(opzij("b"))); await bekijkOude(svc, Date.now() + 366 * 864e5); assert.ok(!fs.existsSync(opzij("b")), "na een jaar is ook het uittreksel weg");
    const c = await splits("c", (d) => zet(d, 9, "zelfde"), (d) => zet(d, 9, "zelfde")); await bekijkOude({ ...svc, stores: [c.s], db: c.leider }); assert.ok(!fs.existsSync(opzij("c")), "er mist niets"); c.leider.close();
  } finally { leider.close(); }
});

test("bij twijfel gebeurt er niets", async () => {
  const geen = await splits("d", (d) => zet(d, 3, "x"), () => {}); assert.equal(await zoekRest(oudBestand("d"), [geen.s], key), null, "de nieuwe leider schreef nog niets"); geen.leider.close();
  const gat = await splits("e", (d) => { zet(d, 3, "x"); d.prepare("DELETE FROM _changelog WHERE seq <= 3").run(); }, (d) => zet(d, 9, "y")); assert.equal(await zoekRest(oudBestand("e"), [gat.s], key), null, "het begin van het verschil is er niet meer"); gat.leider.close();
  const leeg = winkel("leeg"); assert.equal(await zoekRest(oudBestand("d"), [leeg], key), null); assert.equal(await zoekRest(oudBestand("d"), [], key), null);
  fs.mkdirSync(opzij("kapot"), { recursive: true }); fs.writeFileSync(oudBestand("kapot"), "geen database"); const db = maak(path.join(tmp, "f.sqlite"), 2);
  await bekijkOude({ dataDir: map, stores: [leeg], keys: { db: key }, db }); assert.ok(fs.existsSync(oudBestand("kapot")) && !fs.existsSync(path.join(opzij("kapot"), "rest.json"))); db.close();
});
