/** Een volle schijf: op tijd zeggen, alleen opruimen wat zeker nog ergens anders staat, en niet beginnen aan terughalen dat niet past. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { installReplication } from "../src/cluster/changelog.js";
import { makeSnapshot, restoreFromAny, uploadSegment } from "../src/cluster/backup.js";
import { encryptBuffer } from "../src/cluster/crypto.js";
import { maakPlaats, nodigVoorHerstel, ruimKopieen } from "../src/cluster/plaats.js";
import { makeStore } from "../src/cluster/stores.js";
import { schijfCheck } from "../src/health.js";
import { schijfVol, schijfmeter } from "../src/schijfruimte.js";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "schijfvol-")), key = crypto.randomBytes(32), echt = schijfmeter.ruimte;
const stores = (["replica", "backup"] as const).map((purpose) => makeStore({ name: purpose, type: "fs", purpose, dir: path.join(base, purpose) } as never));
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
test.afterEach(() => { schijfmeter.ruimte = echt; });

test("opruimen: klad, databases die in beide opslagplaatsen staan en grote bestanden die daar ook staan; de rest blijft", async () => {
  const map = path.join(base, "data"), zet = (rel: string, b: Buffer | string) => { const f = path.join(map, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); return f; };
  const db = (naam: string, extra: string[] = []) => {
    const f = path.join(map, "orphans", naam, "eigen-cloud.sqlite"); fs.mkdirSync(path.dirname(f), { recursive: true });
    const d = new Database(f); d.exec("CREATE TABLE _changelog (seq INTEGER PRIMARY KEY, term INTEGER, ts INTEGER, tbl TEXT, op TEXT, data TEXT)");
    ["a", "b", ...extra].forEach((x, i) => d.prepare("INSERT INTO _changelog VALUES (?, 1, 5, 'events', 'I', ?)").run(i + 1, x)); d.close();
  };
  const e = (seq: number, data: string) => ({ seq, term: 1, ts: 5, tbl: "events", op: "I", data }) as never;
  for (const s of stores) await s.put("db/snapshots/000000000001-1-5.snap", Buffer.from("x"));
  await uploadSegment(stores, key, [e(1, "a"), e(2, "b")]); await uploadSegment([stores[0]], key, [e(3, "c")]);
  db("dubbel"); db("half", ["c"]); db("eigen", ["ANDERS"]);

  const groot = (n: number) => { const b = crypto.randomBytes(1100 * 1024 + n), rel = `files/${crypto.createHash("sha256").update(b).digest("hex")}`; zet(rel, b); return { rel, b }; };
  const [veilig, enkel] = [groot(1), groot(2)];
  for (const [f, waar] of [[veilig, stores], [enkel, [stores[0]]]] as const) for (const s of waar) { const x = await encryptBuffer(key, f.b); await s.put(`blobs/${f.rel}`, Readable.from([x]), x.length); }
  zet("tmp/snap-0123abcd.sqlite", "x"); zet("tmp/van-mij", "x"); zet(`${enkel.rel}.1a2b3c4d.part`, "x"); zet("import/0123456789abcdef.part", "x");

  schijfmeter.ruimte = () => ({ totaal: 100, vrij: 50 });
  assert.equal(await maakPlaats({ map, stores, dbKey: key, doel: 40 }), true); assert.ok(fs.existsSync(path.join(map, "tmp/snap-0123abcd.sqlite")), "genoeg ruimte: niets doen");
  schijfmeter.ruimte = () => ({ totaal: 100, vrij: 1 });
  assert.equal(await maakPlaats({ map, stores, dbKey: key, doel: 40, bestanden: false }), false);
  assert.deepEqual(fs.readdirSync(path.join(map, "orphans")).sort(), ["eigen", "half"], "alleen wat in beide opslagplaatsen staat");
  assert.deepEqual(fs.readdirSync(path.join(map, "tmp")), ["van-mij"]); assert.ok(fs.existsSync(path.join(map, "import/0123456789abcdef.part")), "een upload die nog loopt blijft");
  assert.ok(!fs.existsSync(path.join(map, `${enkel.rel}.1a2b3c4d.part`)) && fs.existsSync(path.join(map, veilig.rel)));
  await maakPlaats({ map, stores, dbKey: key, doel: 40 });
  assert.ok(!fs.existsSync(path.join(map, veilig.rel)) && fs.existsSync(path.join(map, enkel.rel)), "één kopie elders is niet genoeg");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(map, "elders.json"), "utf8")), [veilig.rel], "anders haalt hij het meteen weer op");
});

test("terughalen stopt voordat de schijf vol is, ruimt zijn klad op en laat wat er stond met rust", async () => {
  const bron = new Database(path.join(base, "bron.sqlite")); bron.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)"); installReplication(bron);
  const plek = [makeStore({ name: "r", type: "fs", purpose: "replica", dir: path.join(base, "r2") } as never)], snap = await makeSnapshot(bron, key, base);
  await plek[0].put(snap.key, snap.open(), snap.size); snap.cleanup();
  await uploadSegment(plek, key, [{ seq: snap.seq + 1, term: snap.term, ts: 1, tbl: "settings", op: "I", data: "{}" } as never]);
  const n = (await nodigVoorHerstel(plek))!; assert.ok(n.minstens > snap.size && n.ruim > n.minstens);
  assert.equal(await nodigVoorHerstel([]), null);
  const doel = path.join(base, "terug", "db.sqlite"); fs.mkdirSync(path.dirname(doel)); fs.writeFileSync(doel, "stond er al");
  schijfmeter.ruimte = () => ({ totaal: 100e9, vrij: 0.5e9 });
  assert.equal(schijfVol(base), true);
  await assert.rejects(restoreFromAny(plek, key, doel), { code: "ENOSPC" });
  assert.deepEqual(fs.readdirSync(path.dirname(doel)), ["db.sqlite"]); assert.equal(fs.readFileSync(doel, "utf8"), "stond er al");
  // Een back-up die halverwege niet past laat ook niets achter.
  bron.close(); fs.mkdirSync(path.join(base, "leeg"));
  await assert.rejects(makeSnapshot(bron, key, path.join(base, "leeg"))); assert.deepEqual(fs.readdirSync(path.join(base, "leeg")), []);
  assert.equal(ruimKopieen(path.join(base, "bestaat-niet")), 0);
});

test("Gezondheid: een krappe schijf is een waarschuwing, een bijna volle een probleem met uitleg", () => {
  const c = (vrij: number) => schijfCheck("disk.x", "Vrije schijfruimte op UpCloud Frankfurt", { totaal: 100e9, vrij });
  assert.deepEqual([c(50e9).status, c(15e9).status, c(4e9).status], ["ok", "warn", "fail"]); assert.match(c(4e9).detail, /4,0 GB vrij \(4%\).*grotere server/);
});

test("de reserve moet terughalen maar heeft geen ruimte: hij wacht, de cloud werkt door, en met ruimte gaat hij vanzelf verder", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  process.env.EIGEN_SCHIJF_PROEF = "1";
  const h = await startFirstNode(path.join(base, "cloud"), { autoReplaceAfterMin: 60 }), dirA = path.join(h.first.dir, "data"), url = `http://127.0.0.1:${h.first.http}`, PW = "slakkenhuis-geheim";
  t.after(() => killAll(h));
  await waitFor("3 servers klaar", () => (readDb(dirA, (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status='ready'").pluck().get() as number) ?? 0) === 3, 120_000, 500);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const maak = (title: string) => waitFor(title, async () => (await api(url, "/api/events", { token, method: "POST", body: { title, start: Date.UTC(2026, 11, 26, 9), end: Date.UTC(2026, 11, 26, 10) } })).status === 200);
  await maak("Vooraf");
  const r = readDb(dirA, (d) => d.prepare("SELECT id, cluster_url FROM nodes WHERE kind='data' AND id != 'n-first'").get() as { id: string; cluster_url: string })!, dirB = nodeDirs(h)[r.id];
  const schijf = (vrij: number) => fs.writeFileSync(path.join(dirB, "schijf-proef.json"), JSON.stringify({ totaal: 50e9, vrij }));
  await waitFor("hij heeft het", () => readDb(dirB, (d) => d.prepare("SELECT COUNT(*) FROM events WHERE title = 'Vooraf'").pluck().get()) === 1);

  schijf(1e9);
  await waitFor("de leider weet het van de reserve", () => { const i = readDb(dirA, (d) => d.prepare("SELECT value FROM settings WHERE key='node_info'").pluck().get() as string); return !!i && JSON.parse(i)[r.id]?.ruimte?.vrij === 1e9; }, 30_000);
  // Het overzicht bij Opslag vraagt het hem zelf: hoeveel er vrij is, en waar zijn schijf vol mee staat.
  const vraag = async () => (await api(url, "/api/opslag/servers", { token })).json.servers as { id: string; ruimte: { vrij: number }; stand: { schijf: { delen: { id: string; bytes: number }[] } | null } }[];
  const klein = await waitFor("de reserve heeft zijn schijf gemeten", async () => { const s = (await vraag()).find((x) => x.id === r.id); return s?.stand?.schijf && s; }, 60_000);
  assert.equal(klein.ruimte.vrij, 1e9); assert.ok(klein.stand.schijf!.delen.some((d) => d.id === "database" && d.bytes > 0)); assert.equal((await vraag()).length, readDb(dirA, (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE kind = 'data'").pluck().get()));
  fs.writeFileSync(path.join(dirB, "restore-pending"), "{}");
  const kind = execFileSync("ps", ["-eo", "pid=,ppid=,pgid="], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([pid, , pg]) => pg === pidOf(h, r.id) && pid !== pg);
  for (const [pid] of kind) { try { process.kill(pid, "SIGABRT"); } catch { /* al weg */ } }
  await waitFor("hij zegt dat hij geen ruimte heeft", async () => ((await (await fetch(`${r.cluster_url}/cluster/health`)).json()) as { vol?: boolean }).vol === true, 60_000);
  assert.ok(!fs.existsSync(path.join(dirB, "eigen-cloud.sqlite")), "niet begonnen");
  await maak("Tijdens het wachten");

  schijf(40e9);
  await waitFor("hij gaat vanzelf verder en is weer bij", () => readDb(dirB, (d) => d.prepare("SELECT COUNT(*) FROM events WHERE title IN ('Vooraf','Tijdens het wachten')").pluck().get()) === 2, 90_000);
  assert.equal(readDb(dirA, (d) => d.prepare("SELECT status FROM nodes WHERE id = ?").pluck().get(r.id)), "ready", "niet vervangen");
});
