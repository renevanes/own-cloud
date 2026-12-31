/** Hoe groot de schijf van een nieuwe server moet zijn: wat hij echt ophaalt, wat er in drie maanden bij komt, en 20% vrij. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schijfnodig-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: tmp, MAIL_DOMAINS: "schijf.test", MAIL_FROM: "rene@schijf.test" });
const { db, getSetting, setSetting } = await import("../src/db.js");
await import("../src/server.js");
const { config } = await import("../src/config.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { kenmerk } = await import("../src/cluster/stores.js");
const { VAKKEN } = await import("../src/cluster/vakken.js");
const { VANZELF } = await import("../src/opslag/vanzelf.js");
const { houdInhoudBij, meetInhoud, schijfNodig } = await import("../src/cluster/schijfnodig.js");

const DAG = 864e5, GB = 1e9, MB = 1024 ** 2, echt = fs.statfsSync;
runtime.isLeader = () => true; runtime.featureMissing = () => false; runtime.featuresBlocked = () => null;
let vol = 0;
(fs as any).statfsSync = (p: string) => (String(p) === config.dataDir ? { bsize: 1, blocks: 400 * GB, bfree: 400 * GB - vol, bavail: 400 * GB - vol } : echt(p));
after(() => { (fs as any).statfsSync = echt; fs.rmSync(tmp, { recursive: true, force: true }); });

const winkels = [["ams", "nl-ams"], ["par", "fr-par"]].map(([name, region]) => ({ name, type: "s3", purpose: "backup", region, endpoint: "https://s3.voorbeeld.eu", bucket: name, accessKey: "a", secretKey: "b" }));
let objecten: Record<string, { key: string; size: number; at: number; klasse?: string }[]>, rels: string[], groei: Record<string, number | undefined>, stuk: string[];
const maakSvc = (): any => ({
  self: { id: "n1" }, db, dataDir: tmp, keys: { blobs: Buffer.alloc(32) }, cfg: { stores: winkels, providers: {} }, getSetting, referencedBlobs: async () => rels, due: () => true,
  stores: winkels.map((c) => ({ name: c.name, config: c, list: async () => { if (stuk.includes(c.name)) throw new Error("weg"); return objecten[c.name]; } })),
  nodes: () => Object.keys(groei).map((id) => ({ id, status: "ready", kind: "data" })),
});
/** Een bestand van zoveel GB dat zoveel dagen in deze opslagplaatsen staat. `hier`: ook op de schijf van deze server, als bestand met gaten. */
function bestand(gb: number, dagen: number, waar: string[], hier: boolean) {
  const rel = `files/${crypto.randomBytes(1).toString("hex")}/${crypto.randomBytes(32).toString("hex")}`, size = Math.round(gb * GB);
  rels.push(rel); for (const w of waar) objecten[w].push({ key: `blobs/${rel}`, size, at: Date.now() - dagen * DAG });
  if (hier) { const abs = path.join(tmp, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, ""); fs.truncateSync(abs, size); vol += size; }
  return rel;
}
const nagekeken = (...welke: string[]) => { for (const c of winkels.filter((x) => welke.includes(x.name))) for (let v = 0; v < VAKKEN; v++) db.prepare("INSERT OR REPLACE INTO backup_vakken VALUES (?,?,?)").run(kenmerk(c as never), v, Date.now() - DAG / 2); };
const gb = (n: number) => Math.round(n / GB);

beforeEach(() => {
  objecten = { ams: [], par: [] }; rels = []; groei = {}; stuk = []; vol = 10 * GB;
  db.exec("DELETE FROM backup_vakken"); setSetting(VANZELF, JSON.stringify({ stand: "aan", vanaf: Date.now() - 1000 })); setSetting("plaats_voorkeur", ""); setSetting("node_info", "");
});

test("een nieuwe server haalt niet op wat veilig in de opslag staat, en wel wat hier alleen weg is omdat de schijf vol raakte", async () => {
  bestand(40, 200, ["ams", "par"], true); // oud, nog hier
  bestand(20, 200, ["ams", "par"], false); // oud, al van de schijf
  bestand(5, 40, ["ams", "par"], false); // jong, eerder weg omdat het krap was
  bestand(3, 200, ["ams"], true); // maar één kopie
  assert.deepEqual([gb((await meetInhoud(maakSvc())).gewoon), gb((await meetInhoud(maakSvc())).alles)], [78, 78], "nog niets nagekeken: alles moet erop");
  nagekeken("ams"); assert.equal(gb((await meetInhoud(maakSvc())).gewoon), 78, "één bewezen kopie is niet genoeg");
  nagekeken("ams", "par"); const m = await meetInhoud(maakSvc());
  assert.deepEqual([gb(m.gewoon), gb(m.alles)], [18, 78]);
  assert.deepEqual(m.treden.map(gb), [78, 78, 18, 13], "per keuze in het profiel: alles bij de hand, na een jaar, na drie maanden, na een maand");
  setSetting(VANZELF, JSON.stringify({ stand: "uit", vanaf: 0 })); assert.equal(gb((await meetInhoud(maakSvc())).gewoon), 78, "staat verplaatsen uit, dan haalt hij alles op");
});

test("de keuze bij Opslag en kosten telt mee, en per profiel rekent hij met wat dat profiel zou doen", async () => {
  bestand(40, 200, ["ams", "par"], true); bestand(5, 40, ["ams", "par"], true); nagekeken("ams", "par");
  // Zonder profiel voor je servers staat de keuze in een eigen instelling; de rij per profiel mag daar niet van veranderen.
  for (const [trede, over] of [["0", 55], ["2", 15], ["3", 10]] as const) { setSetting("opslag_profiel", trede); const m = await meetInhoud(maakSvc()); assert.deepEqual([gb(m.gewoon), m.treden.map(gb)], [over, [55, 55, 15, 10]], `trede ${trede}`); }
  setSetting("opslag_profiel", "");
});

test("het archief als eigen keuze verandert niet hoe groot de schijf moet zijn", async () => {
  bestand(40, 200, ["ams", "par"], true); nagekeken("ams"); objecten.par[0].klasse = "GLACIER";
  for (const archief of ["", "0", "1"]) { setSetting("opslag_profiel_archief", archief); assert.deepEqual((await meetInhoud(maakSvc())).treden.map(gb), [50, 50, 10, 10], `archief ${archief || "nooit gekozen"}`); }
  setSetting("opslag_profiel_archief", "");
});

test("daar komt drie maanden groei en 20% vrij bij, van de server die het hardst groeit", async () => {
  bestand(60, 200, ["ams", "par"], true); bestand(30, 10, ["ams", "par"], true); nagekeken("ams", "par"); const svc = maakSvc();
  assert.deepEqual(schijfNodig(svc)(null), { nu: 125, straks: 125, groei: false }, "nog niet uitgerekend: wat er nu op deze server staat");
  await houdInhoudBij(svc); assert.deepEqual(schijfNodig(svc)(null), { nu: 50, straks: 50, groei: false });
  assert.deepEqual(schijfNodig(svc)({ kopie: 0, opslag: 2 }).nu, 125, "met één back-up staat alles op de server");
  assert.deepEqual(schijfNodig(svc)({ kopie: 2, opslag: 0 }).nu, 125); assert.equal(schijfNodig(svc)({ kopie: 2, opslag: 2 }).nu, 50);
  groei = { n1: 0.1 * GB, n2: 0.5 * GB, n3: undefined }; setSetting("node_info", JSON.stringify(Object.fromEntries(Object.entries(groei).map(([id, perDag]) => [id, { at: Date.now(), vult: { perDag } }]))));
  assert.deepEqual(schijfNodig(svc)(null), { nu: 50, straks: 110, groei: true }, "40 GB, 45 GB erbij, en een kwart daarbovenop, afgerond op 5 GB");
});

test("geeft een opslag geen antwoord, dan blijft de vorige uitkomst staan en proberen we het eerder opnieuw", async () => {
  bestand(60, 200, ["ams", "par"], true); nagekeken("ams", "par"); const svc = maakSvc(), nu = Date.now();
  await houdInhoudBij(svc, nu); assert.equal(schijfNodig(svc)(null).nu, 0, "past in de gewone schijf");
  stuk = ["par"]; await houdInhoudBij(svc, nu + 7 * 3600e3); assert.equal(schijfNodig(svc)(null).nu, 0);
  svc.referencedBlobs = async () => { throw new Error("mag nog niet"); }; await houdInhoudBij(svc, nu + 7 * 3600e3 + 60_000);
  stuk = []; svc.referencedBlobs = async () => rels; bestand(50, 5, ["ams", "par"], true); await houdInhoudBij(svc, nu + 8 * 3600e3); assert.equal(schijfNodig(svc)(null).nu, 75);
});
