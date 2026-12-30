/** De hackoefening: een nagespeelde inbraak in een tijdelijke map in elke back-up (src/cluster/hackoefening.ts). Met een nagebootste opslag. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { waitFor } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hacktest-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.CLUSTER_FAST = "1"; // de nagebootste opslag heeft maar één klok
const { db, getSetting, setSetting } = await import("../src/db.js"), { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js"), { kenmerk, makeStore, S3Store } = await import("../src/cluster/stores.js");
const { ritme, volgendeHack, zetRitme } = await import("../src/cluster/backupdoelen.js"), { backupRonde, doe, hackBeurt } = await import("../src/cluster/backupronde.js"), { hackPlekken, nagemaakt } = await import("../src/cluster/hackoefening.js"), { oefenRonde } = await import("../src/cluster/oefening/regie.js");

const DAG = 864e5, s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32), master: crypto.randomBytes(32) };
type Winkel = InstanceType<typeof S3Store>;
const winkel = (name: string, o: Partial<StoreConfig> = {}) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket: name, accessKey: name, secretKey: "b", ...o } as StoreConfig);
let leidt = true;
const svc: any = {
  db, keys, dataDir: tmp, stores: [] as Winkel[], timers: {}, raft: { isLeader: () => leidt }, policy: () => ({ drillEveryDays: 7 }), nodes: () => [{ id: "a" }], getSetting, setSettingRaw: setSetting, opslagStil: () => false, due: () => false,
  get cfg() { return { cluster: "x", providers: {}, stores: this.stores.map((s: Winkel) => s.config) }; },
  event: (kind: string, message: string, level = "info", data?: unknown) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null),
};
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
beforeEach(() => { leidt = true; db.exec("DELETE FROM cluster_events; DELETE FROM cluster_jobs"); for (const k of ["backup_ritme", "backup_bezig", "oefening_rest"]) setSetting(k, ""); s3.st.mag = null; s3.st.hangt = false; s3.st.geenVersies.clear(); });

/** Een back-up met versies en een slot van dertig dagen, waar je cloud alleen iets kan toevoegen of een merkteken "gewist" kan zetten. */
async function opSlot(name: string, o: Partial<StoreConfig> = {}) {
  const w = winkel(name, o); await w.createBucket(true); s3.buckets.get(name)!.retentionDays = 30;
  await w.put("manifest.enc", Buffer.from("echt")); await w.put("blobs/files/echt", Buffer.from("echt")); return w;
}
const beperkt = (...wie: string[]) => { s3.st.mag = (sleutel, actie) => !(wie.includes(sleutel) && /DeleteObjectVersion|Retention/.test(actie)); };
const inhoud = (name: string) => [...s3.buckets.get(name)!.objects].filter(([, l]) => l.length);
const uitslag = () => db.prepare("SELECT level, message, data FROM cluster_events WHERE kind = 'proef.hack' ORDER BY id DESC LIMIT 1").get() as { level: string; message: string; data: string };
const rest = () => JSON.parse(getSetting("oefening_rest") || "[]") as { via: string; id: string; na: number; tot: number }[];

test("alles overschreven en gewist, en toch komt alles terug; je echte back-up doet niet mee", async () => {
  const w = await opSlot("goed", { prefix: "klant-1" }); svc.stores = [w, winkel("werk", { purpose: "replica" })]; beperkt("goed");
  const voor = JSON.stringify(inhoud("goed").map(([k, l]) => [k, l.map((v) => v.id)]));
  const [r, ...anders] = (await doe(svc, "hack", false))!;
  assert.equal(anders.length, 0, "een werkopslag doet niet mee"); assert.deepEqual([r.stand, r.ok, r.totaal, r.mist, r.stuk, r.waarom], ["goed", true, 8, 0, 0, undefined]);
  const e = uitslag(); assert.equal(e.level, "info"); assert.match(e.message, /alles kwam terug uit goed/); assert.equal(JSON.parse(e.data)[0].toen.opslag, 2);
  // De inbraak was echt: in de tijdelijke map staat bovenop niets meer dat klopt.
  const [{ id, tot }] = rest(), map = `klant-1/oefening/${id}/`, erbij = inhoud("goed").filter(([k]) => k.startsWith(map));
  assert.ok(erbij.some(([k]) => k.endsWith("manifest.enc")) && erbij.some(([k]) => k.includes("/db/snapshots/")) && erbij.some(([k]) => k.includes("/db/segments/"))); assert.ok(erbij.every(([, l]) => l.length === 3 && !l.at(-1)!.body));
  assert.equal(JSON.stringify(inhoud("goed").filter(([k]) => !k.startsWith(map)).map(([k, l]) => [k, l.map((v) => v.id)])), voor, "van de echte back-up is niets aangeraakt"); assert.ok(tot > Date.now() + 200 * DAG);
  assert.ok(erbij.reduce((n, [, l]) => n + l.reduce((m, v) => m + (v.body?.length ?? 0), 0), 0) < 1e6, "klein genoeg om te laten staan");
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("hackoefening-")), []);
  // Zolang er een slot op zit blijft de map staan; daarna gaat hij vanzelf weg. Mag je cloud er nooit iets wissen, dan houdt hij na een tijd op.
  await oefenRonde(svc); assert.equal(rest().length, 1); assert.ok(rest()[0].na > Date.now());
  await oefenRonde(svc, tot + 8 * DAG); assert.deepEqual(rest(), []); assert.ok(inhoud("goed").some(([k]) => k.startsWith(map)));
});

test("kan je server oude versies zelf wissen, dan zegt hij dat, ook als er een slot op zit dat hij mag openen", async () => {
  const slot = await opSlot("sterk"), los = winkel("los"); await los.createBucket(true); await los.put("blobs/files/echt", Buffer.from("echt")); svc.stores = [slot, los];
  const l = (await doe(svc, "hack", false))!; assert.deepEqual(l.map((r) => [r.stand, r.waarom]), [["mis", "wisbaar"], ["mis", "wisbaar"]]);
  assert.equal(uitslag().level, "error"); assert.match(uitslag().message, /sterk, los/);
  for (const n of ["sterk", "los"]) assert.equal((await makeStore(winkel(n).config).getBuffer("blobs/files/echt"))!.toString(), "echt");
  // Buiten zijn eigen tijdelijke map mag dit nooit.
  await assert.rejects(slot.wisMetGeweld(), /alleen in een tijdelijke map/); await assert.rejects(winkel("los", { prefix: "oefening" }).wisMetGeweld(), /alleen in een tijdelijke map/);
});

test("komt niet alles terug, dan is het mis; een back-up die geen versies bewaart of laat zien telt niet mee", async () => {
  const goed = await opSlot("houdt"), zonder = winkel("zonder"), blind = await opSlot("blind"), kwijt = await opSlot("kwijt"); await zonder.createBucket(false); beperkt("houdt", "blind", "kwijt"); s3.st.geenVersies.add("blind");
  svc.stores = [goed, zonder, blind]; let l = (await doe(svc, "hack", false))!;
  assert.deepEqual(l.map((r) => [r.stand, r.waarom]), [["goed", undefined], ["leeg", "zonder"], ["leeg", "zicht"]]); assert.equal(uitslag().level, "info", "één die het doorstaat is genoeg");
  assert.equal(inhoud("zonder").length + inhoud("blind").filter(([k]) => k.startsWith("oefening/")).length, 0, "wat toch niet meetelt krijgt ook geen map");
  svc.stores = [zonder]; l = (await doe(svc, "hack", false))!; assert.equal(uitslag().level, "warn"); assert.match(uitslag().message, /geen van je back-ups bewaart oude versies/);
  // Tijdens de inbraak raakt er een oude versie echt weg, buiten je cloud om.
  svc.stores = [kwijt]; s3.st.traag = (m, b, key) => { if (m === "DELETE" && b === "kwijt" && key.includes("/blobs/")) { const o = s3.buckets.get(b)!.objects; o.set(key, o.get(key)!.slice(1)); s3.st.traag = () => null; } return null; };
  try { l = (await doe(svc, "hack", false))!; } finally { s3.st.traag = () => null; }
  assert.deepEqual([l[0].stand, l[0].waarom, l[0].mist + l[0].stuk], ["mis", "kwijt", 1]);
});

test("geen antwoord is geen uitslag, en zonder leiding stopt hij", async () => {
  const w = await opSlot("stil"); svc.stores = [w]; beperkt("stil"); const dood = winkel("stil", { endpoint: "http://127.0.0.1:1" });
  svc.stores = [dood]; const [r] = (await doe(svc, "hack", false))!; assert.deepEqual([r.stand, r.ok], ["stil", false]); assert.equal(uitslag().level, "warn"); assert.deepEqual(rest(), []);
  db.exec("DELETE FROM cluster_events"); svc.stores = [w]; leidt = false; assert.equal(await doe(svc, "hack", false), null); assert.equal(uitslag(), undefined);
});

test("hapert de opslag één keer, dan probeert hij het aan het eind nog eens", async () => {
  const w = await opSlot("hapert"), ander = await opSlot("ander"); svc.stores = [w, ander]; beperkt("hapert", "ander"); const mag = s3.st.mag!; let mis = 0;
  s3.st.mag = (sleutel, actie, bucket) => (bucket === "hapert" && actie === "s3:PutObject" && !mis++ ? false : mag(sleutel, actie, bucket));
  const l = (await doe(svc, "hack", false))!; assert.ok(mis > 1, "de eerste keer ging het echt mis");
  assert.deepEqual(l.map((r) => [r.store, r.stand]), [["hapert", "goed"], ["ander", "goed"]]); assert.equal(uitslag().level, "info");
});

test("de verzonnen database heeft alle tabellen, maar houdt alleen bij wat de oefening gebruikt", () => {
  const n = nagemaakt(db, path.join(tmp, "klein.sqlite")), namen = (d: typeof db, soort: string) => (d.prepare("SELECT name FROM sqlite_master WHERE type = ? ORDER BY name").all(soort) as { name: string }[]).map((r) => r.name);
  try {
    const gewoon = new Set((db.pragma("table_list") as { schema: string; name: string; type: string }[]).filter((t) => t.schema === "main" && t.type === "table").map((t) => t.name));
    assert.deepEqual(namen(n, "table"), namen(db, "table").filter((x) => gewoon.has(x)));
    // Voor elke tabel zes regels bijhouden zijn er duizenden: daar stond een kleine server seconden door stil.
    assert.ok(namen(db, "trigger").length > 500); assert.ok(namen(n, "trigger").length >= 6 && namen(n, "trigger").every((x) => /^_r[fc]_files_/.test(x)), namen(n, "trigger").join(", "));
  } finally { n.close(); }
});

test("elk kwartaal, na de eerste volledige test, en een nieuwe back-up meteen", async () => {
  const w = await opSlot("ritme"), nieuw = await opSlot("nieuw"), NU = Date.now(); svc.stores = [w]; beperkt("ritme", "nieuw");
  const zet = (at: number, level: string, ...l: Winkel[]) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, 'proef.hack', 'x', ?)").run(at, level, JSON.stringify(l.map((s) => ({ store: s.name, kenmerk: kenmerk(s.config), ok: level === "info", stand: level === "info" ? "goed" : "mis" }))));
  const wanneer = () => volgendeHack(svc, hackPlekken(svc.stores as Winkel[]));
  assert.equal(ritme(svc, "hack"), 90); assert.equal(wanneer(), 0); assert.equal(hackBeurt(svc), null, "eerst moet een volledige test gelukt zijn");
  zet(NU, "info", w); assert.equal(wanneer(), NU + 90 * DAG); svc.stores = [w, nieuw]; assert.equal(wanneer(), 0); svc.stores = [w];
  zet(NU + 1, "error", w); assert.equal(wanneer(), NU + 1 + DAG, "ging het mis, dan de volgende dag nog eens"); zetRitme(svc, "hack", 0); assert.equal(wanneer(), null);
  zetRitme(svc, "hack", 30); db.exec("DELETE FROM cluster_events"); zet(NU, "info", w); assert.equal(wanneer(), NU + 30 * DAG); svc.stores = [winkel("werk", { purpose: "replica" })]; assert.equal(wanneer(), null);
  // De vaste ronde begint er zelf aan, als de andere tests niet aan de beurt zijn.
  svc.stores = [w]; db.exec("DELETE FROM cluster_events"); const goed = JSON.stringify([{ store: w.name, kenmerk: kenmerk(w.config), ok: true, stand: "goed", durationMs: 1, blobs: { total: 3 }, detail: "x", totaal: 3 }]);
  for (const k of ["proef.compleet", "proef.heel", "drill"]) db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, 'info', ?, 'x', ?)").run(NU, k, goed);
  assert.equal(hackBeurt(svc), 0); backupRonde(svc); await waitFor("de hackoefening", () => !!uitslag(), 20_000); assert.equal(uitslag().level, "info");
});
