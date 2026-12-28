/** Alleen echte versies: het kenmerk van een uitgave, wat een server ermee doet, en de weg terug als er met de ondertekening iets mis is. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { COMMIT, maakSleutel, NAAM, uitgaven, type Sleutel } from "./helpers/uitgaven.js";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "echt-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: data, EIGEN_VERSION: "1.300", CLUSTER_FAST: "1" });
const u = await import("../src/cluster/uitgave.js"), up = await import("../src/cluster/updates.js"), { bewijs } = await import("../src/cluster/bewijs.js"), { vergeetSleutels } = await import("../src/onderhoud/githubpas.js"), { openMsg, sealMsg } = await import("../src/cluster/transport.js");

let w: Awaited<ReturnType<typeof uitgaven>>, onze: Sleutel, vreemd: Sleutel;
const ECHT = [...u.SLEUTELS], bestand = (n: string) => path.join(data, n), lees = (n: string) => JSON.parse(fs.readFileSync(bestand(n), "utf8"));
before(async () => { w = await uitgaven(); onze = maakSleutel(w.map, "onze"); vreemd = maakSleutel(w.map, "vreemd"); });
after(() => { w.dicht(); fs.rmSync(data, { recursive: true, force: true }); });
beforeEach(() => {
  u.vergeetEcht(); vergeetSleutels(); u.SLEUTELS.splice(0, 9, onze.open); Object.assign(w.st, { stuk: false, github: true, pas: {} });
  for (const f of fs.readdirSync(data)) fs.rmSync(bestand(f), { recursive: true, force: true });
  fs.writeFileSync(bestand("updater.json"), "{}");
});
const nee = (r: RegExp) => (e: unknown) => { assert.ok(e instanceof u.NietEcht, `${e}`); assert.match((e as Error).message, r); return true; };

test("de sleutel in de code is die van het certificaat waarmee de app ondertekend is", () => {
  const k = new crypto.X509Certificate(fs.readFileSync("android/signing/eigen/certificaat.pem")).publicKey.export({ format: "jwk" });
  assert.deepEqual(ECHT[0], { e: k.e, n: k.n }, "de sleutel waarmee we nu ondertekenen staat bovenaan");
  assert.ok(fs.existsSync(u.UITGEVERS[0].github.bestand), "het bestand dat de verklaring van GitHub noemt bestaat");
});

test("een uitgave uit de echte scripts wordt goedgekeurd, met onze sleutel en ook met alleen de verklaring van GitHub", async () => {
  const x = await w.geefUit("1.301", onze);
  const r = await u.resolveImage(`${NAAM}/eigen-cloud:latest`);
  assert.equal(r.pinned, x.image); assert.equal(r.version, "1.301");
  assert.deepEqual({ ...r.echt, gemaakt: 0 }, { versie: "1.301", commit: COMMIT, server: x.image.split("@")[1], webserver: x.caddyImage.split("@")[1], gemaakt: 0, door: "sleutel", sleutel: u.vingerafdruk(onze.open) });
  assert.ok(Math.abs(r.echt!.gemaakt - Date.now()) < 60_000);
  assert.equal((await u.resolveImage(`${NAAM}/eigen-caddy:v1.301`)).pinned, x.caddyImage);

  // De sleutel is vervangen en deze server kent de nieuwe nog niet; de verklaring van GitHub is dan genoeg.
  const y = await w.geefUit("1.302", vreemd);
  assert.equal((await u.keurVersie("1.302", [y.image, y.caddyImage]))?.door, "github");
  // Zonder sleutel of zonder verklaring: de uitgave gaat door op de andere, en zegt dat.
  const z = await w.geefUit("1.303", null); assert.match(z.uit, /::warning::Onze eigen handtekening lukte niet/);
  assert.equal((await u.keurVersie("1.303", [z.image]))?.door, "github");
  const q = await w.geefUit("1.304", onze, { pasje: false }); assert.match(q.uit, /::warning::De verklaring van GitHub lukte niet/);
  w.st.github = false; assert.equal((await u.keurVersie("1.304", [q.image]))?.door, "sleutel", "dan is GitHub ook niet nodig");
  await assert.rejects(w.onderteken("1.304", null, { pasje: false }), /geen enkele server/);
  await assert.rejects(w.draai(["node", "scripts/echtheid.mjs", "tekst", NAAM, "1.304", "d".repeat(40), path.join(w.map, "x")]).then((r) => { if (r.code) throw new Error(r.uit); }), /hoort niet bij deze commit/);
  assert.doesNotMatch(x.uit + z.uit, /PRIVATE|eyJ/, "geen sleutel of pasje in het logboek");
});

test("wat er ook aan een versie verandert: hij wordt niet goedgekeurd", async () => {
  const x = await w.geefUit("1.310", onze), anders = await w.geefUit("1.311", onze), zelfde = (f: (a: Record<string, string>) => void) => { const a = { ...x.a }; f(a); w.plaats("1.310", a); u.vergeetEcht(); return u.keurVersie("1.310", [x.image, x.caddyImage]); };
  await assert.rejects(u.keurVersie("1.310", [x.image, anders.caddyImage]), nee(/niet wat wij uitgaven/));
  await assert.rejects(u.keurVersie("1.310", [anders.image]), nee(/niet wat wij uitgaven/));
  await assert.rejects(u.keurVersie("1.310", [`${NAAM}/eigen-cloud:latest`]), nee(/niet wat wij uitgaven/), "alleen een vaste verwijzing");
  await assert.rejects(u.keurVersie(null, [x.image]), nee(/geen nummer/));
  await assert.rejects(zelfde((a) => { a["nl.eigencloud.echt"] = a["nl.eigencloud.echt"].replace("1.310", "1.312"); }), nee(/klopt niet/));
  await assert.rejects(zelfde((a) => { a["nl.eigencloud.echt"] += "x"; }), nee(/niet te lezen/));
  await assert.rejects(zelfde((a) => { for (const k of Object.keys(a)) delete a[k]; }), nee(/niet te lezen/));
  await assert.rejects(zelfde((a) => Object.assign(a, anders.a)), nee(/andere versie/), "een goed kenmerk, maar van een andere versie");
  w.plaats("1.310", undefined); u.vergeetEcht(); await assert.rejects(u.keurVersie("1.310", [x.image]), nee(/geen echtheidskenmerk/));
  // Een verklaring van GitHub van iets anders: een andere repository, een ander bestand, een andere tak, een voorstel, of een andere tekst.
  const WF = "renevanes/own-cloud/.github/workflows/";
  for (const pas of [{ repository: "iemand/own-cloud" }, { repository_id: "1" }, { workflow_ref: `${WF}checks.yml@refs/heads/main` }, { job_workflow_ref: `iemand/x/.github/workflows/ci.yml@refs/heads/main` }, { ref: "refs/heads/claude/x" }, { event_name: "pull_request" }, { aud: "eigen-cloud:mijn.nl" }, { iss: "https://anders.test" }, { iat: 1_700_000_000 }]) {
    w.st.pas = pas; const y = await w.geefUit("1.313", vreemd); u.vergeetEcht();
    await assert.rejects(u.keurVersie("1.313", [y.image]), nee(/klopt niet/), JSON.stringify(pas));
  }
});

test("een storing is iets anders dan niet echt, en een eigen bouw kijken we niet na", async () => {
  const x = await w.geefUit("1.320", onze); w.st.stuk = true;
  await assert.rejects(u.keurVersie("1.320", [x.image]), (e) => !(e instanceof u.NietEcht) && /antwoordt 502/.test((e as Error).message));
  const vragen = w.st.vragen;
  assert.equal(await u.keurVersie("1.320", ["registry.bedrijf.nl/cloud/eigen-cloud@sha256:" + "a".repeat(64)]), null); assert.equal(await u.keurVersie("1.320", [`${NAAM}-anders/eigen-cloud:latest`]), null);
  assert.equal(w.st.vragen, vragen); assert.equal(u.vanOns(`${NAAM}/eigen-cloud:latest`), true); assert.equal(u.vanOns("eigen-cloud:latest"), false);
  // GitHub onbereikbaar, terwijl dat het enige bewijs is: later nog eens, dus geen oordeel.
  w.st.stuk = false; const y = await w.geefUit("1.321", null); w.st.github = false;
  await assert.rejects(u.keurVersie("1.321", [y.image]), (e) => !(e instanceof u.NietEcht) && /503/.test((e as Error).message));
});

test("een nieuwe server begint met precies de versie die is nagekeken, ook als de rustige versie nog geen kenmerk heeft", async () => {
  const x = await w.geefUit("1.330", onze, { tags: ["latest"] }), image = { ref: `${NAAM}/eigen-cloud:latest`, caddyRef: `${NAAM}/eigen-caddy:latest` };
  assert.deepEqual(await u.vasteImages(image), { appImage: x.image, caddyImage: x.caddyImage });
  assert.deepEqual(await u.vasteImages({ ref: "eigen-cloud:latest" }), {});
  w.pakket("eigen-cloud", "1.329", ["rustig"]); const rustig = { ref: `${NAAM}/eigen-cloud:rustig`, caddyRef: `${NAAM}/eigen-caddy:rustig` };
  assert.deepEqual(await u.vasteImages(rustig), { appImage: x.image, caddyImage: x.caddyImage });
  w.pakket("eigen-cloud", "1.331", ["latest"]); await assert.rejects(u.vasteImages(rustig), nee(/geen echtheidskenmerk/)); await assert.rejects(u.vasteImages(image), nee(/geen echtheidskenmerk/));
});

// ───────── Een server ─────────

const verzoek = (x: { version: string; image: string; caddyImage: string }) => ({ id: crypto.randomUUID(), app: x.image, caddy: x.caddyImage, version: x.version, saveApp: null, saveCaddy: null });
test("een server installeert alleen wat hij zelf goedkeurt, en onthoudt het bewijs", async () => {
  const x = await w.geefUit("1.340", onze), v = verzoek(x);
  await up.neemVerzoek(v, false);
  assert.deepEqual(lees("update-request.json"), v); assert.equal(bewijs(data, "1.340")?.door, "sleutel"); assert.equal(bewijs(data, "1.340")?.commit, COMMIT);
  fs.rmSync(bestand("update-request.json"));

  const vals = w.pakket("eigen-cloud", "1.340", [], "iets erbij"), f = { ...verzoek(x), app: vals };
  await up.neemVerzoek(f, false);
  assert.ok(!fs.existsSync(bestand("update-request.json")), "de updater hoort er niets van");
  assert.deepEqual({ ...lees("update-result.json"), at: 0 }, { id: f.id, version: "1.340", ok: false, rolledBack: false, error: "De inhoud van deze versie is niet wat wij uitgaven. Hij is niet geïnstalleerd", at: 0 });

  // Een storing: een paar keer proberen, en dan pas opgeven. Een versie die hier al draaide mag altijd.
  w.st.stuk = true; u.vergeetEcht(); const s = verzoek(x); await up.neemVerzoek(s, false);
  assert.match(lees("update-result.json").error, /was niet op te halen .*502/); assert.ok(!fs.existsSync(bestand("update-request.json")));
  const terug = { ...verzoek(x), version: "1.200" }; await up.neemVerzoek(terug, true);
  assert.equal(lees("update-request.json").id, terug.id); assert.equal(bewijs(data, "1.200")?.door, "toch");
  const eigen = { ...verzoek(x), app: "registry.bedrijf.nl/c/eigen-cloud@sha256:" + "b".repeat(64), caddy: null }; await up.neemVerzoek(eigen as never, false);
  assert.equal(lees("update-request.json").id, eigen.id, "een eigen bouw zoals altijd");
});

test("haalde een oudere versie deze op, dan kijkt de server hem na de start alsnog na", async () => {
  const x = await w.geefUit("1.300", onze), v = verzoek(x);
  assert.equal(await up.kijkZelfNa(), false, "geen update gehad");
  fs.writeFileSync(bestand("update-request.json"), JSON.stringify(v)); fs.writeFileSync(bestand("update-result.json"), JSON.stringify({ id: v.id, version: "1.300", ok: true, at: 1 }));
  w.st.stuk = true; assert.equal(await up.kijkZelfNa(), false); w.st.stuk = false;
  assert.equal(await up.kijkZelfNa(), true); assert.equal(up.localNodeInfo().echt?.door, "sleutel");
});

// ───────── De leider ─────────

const sleutel = crypto.randomBytes(32);
function cloud(draait = "1.300", ander = "") {
  const db = new Database(":memory:"), gebeurd: string[] = [];
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT DEFAULT 'pending', error TEXT, after TEXT, created INTEGER, updated INTEGER); CREATE TABLE nodes (id TEXT, provider TEXT, kind TEXT, status TEXT, cluster_url TEXT)");
  const getSetting = (k: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(k) as { value: string } | undefined)?.value, zet = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(k, v);
  const nodes = [{ id: "ik", provider: "x", kind: "data", status: "ready" }, { id: "ander", provider: "x", kind: "data", status: "ready", cluster_url: ander }];
  for (const n of nodes) db.prepare("INSERT INTO nodes VALUES (?, ?, ?, ?, ?)").run(n.id, n.provider, n.kind, n.status, n.cluster_url ?? null);
  zet("node_info", JSON.stringify({ ander: { version: draait, updater: true, at: Date.now() } })); zet("update_mode", "melden");
  const svc = { keys: { cluster: sleutel }, stores: [], cfg: { providers: {}, image: { ref: `${NAAM}/eigen-cloud:latest`, caddyRef: `${NAAM}/eigen-caddy:latest` } }, db, getSetting, setSettingRaw: zet, self: { id: "ik" }, raft: { isLeader: () => true, members: [], peers: new Map([["ander", { get lastContact() { return Date.now(); }, ackSeq: 1e9 }]]) }, nodes: () => nodes, policy: () => ({ minDataNodes: 1, placement: [] }), event: (_: string, m: string) => { gebeurd.push(m); } } as never;
  return { svc, db, gebeurd, getSetting, zet, taken: () => (db.prepare("SELECT params FROM cluster_jobs WHERE type = 'update'").all() as { params: string }[]).map((r) => JSON.parse(r.params)) };
}

test("de leider houdt een versie tegen die niet klopt, zegt waarom, en doet verder niets", async () => {
  await w.geefUit("1.350", onze); const c = cloud();
  assert.equal((await up.checkForUpdates(c.svc, { force: true }))?.echt?.door, "sleutel"); assert.equal(up.updateSummary(c.svc).available, "1.350"); assert.equal(up.onecht(c.svc), null);

  const vals = w.pakket("eigen-cloud", "1.351", ["latest"]); w.pakket("eigen-caddy", "1.351", ["latest"]);
  assert.equal(await up.checkForUpdates(c.svc, { force: true }), null); await up.checkForUpdates(c.svc, { force: true });
  const s = up.updateSummary(c.svc);
  assert.deepEqual({ ...s.echt.onecht, sinds: 0 }, { version: "1.351", image: vals, waarom: "Deze versie heeft geen echtheidskenmerk", sinds: 0 }); assert.equal(s.checkError, null);
  assert.deepEqual(c.gebeurd.filter((x) => /1\.351/.test(x)), ["Versie 1.351 is niet geïnstalleerd. Deze versie heeft geen echtheidskenmerk"], "één keer gemeld");
  // Een storing verandert daar niets aan, en een goede versie ruimt het op.
  w.st.stuk = true; await up.checkForUpdates(c.svc, { force: true }); assert.match(up.updateSummary(c.svc).checkError!, /502/); w.st.stuk = false;
  await w.geefUit("1.352", onze); await up.checkForUpdates(c.svc, { force: true }); assert.equal(up.onecht(c.svc), null); assert.equal(up.updateSummary(c.svc).available, "1.352");
});

test("een versie die ouder is dan wat er draait en geen kenmerk heeft: niets aan de hand", async () => {
  w.pakket("eigen-cloud", "1.299", ["latest"]); w.pakket("eigen-caddy", "1.299", ["latest"]); const c = cloud();
  await up.checkForUpdates(c.svc, { force: true }); assert.equal(up.onecht(c.svc), null); assert.deepEqual(c.gebeurd, []);
});

test("de uitweg: de eigenaar laat precies deze ene versie toe", async () => {
  const x = { image: w.pakket("eigen-cloud", "1.360", ["latest"]), caddy: w.pakket("eigen-caddy", "1.360", ["latest"]) }, c = cloud();
  await up.checkForUpdates(c.svc, { force: true });
  await assert.rejects(up.startNu(c.svc), /Versie 1\.360 is niet geïnstalleerd\. Deze versie heeft geen echtheidskenmerk/);
  await assert.rejects(up.laatToch(c.svc, "1.359"), /staat niet meer klaar/); assert.deepEqual(c.taken(), []);
  await up.laatToch(c.svc, "1.360");
  assert.equal(c.taken()[0].version, "1.360"); assert.equal(c.taken()[0].image, x.image); assert.equal(up.onecht(c.svc), null);
  assert.equal(up.zonderKenmerk(c.svc, x.image), true, "de servers krijgen te horen dat het mag");
  const anders = w.pakket("eigen-cloud", "1.360", ["latest"], "stiekem anders");
  assert.equal(up.zonderKenmerk(c.svc, anders), false); await up.checkForUpdates(c.svc, { force: true, alleenKijken: true });
  assert.equal(up.onecht(c.svc)?.image, anders, "dezelfde versie met andere inhoud mag niet mee");
});

test("elke server krijgt te horen of hij moet nakijken; bij een toegelaten versie en bij terug hoeft dat niet", async (t) => {
  const kreeg: { type: string; app: string; zonder?: boolean }[] = [];
  const srv = http.createServer((q, s) => { const d: Buffer[] = []; q.on("data", (x) => d.push(x)).on("end", () => { const m = openMsg<(typeof kreeg)[0]>(sleutel, Buffer.concat(d)); if (m.type === "applyUpdate") kreeg.push(m); s.end(sealMsg(sleutel, m.type === "nodeInfo" ? { version: "1.300", updater: true, features: [], result: null } : { ok: true })); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => { srv.closeAllConnections(); srv.close(); });
  const c = cloud("1.300", `http://127.0.0.1:${(srv.address() as AddressInfo).port}`), stuur = (image: string) => up.updateStep(c.svc, { version: "1.380", image }, { step: "next", queue: ["ander", "ik"], stil: [] }, { id: "u" });
  await stuur(`${NAAM}/eigen-cloud@sha256:${"1".repeat(64)}`); c.zet("echt_toch", JSON.stringify({ image: `${NAAM}/eigen-cloud@sha256:${"2".repeat(64)}` })); await stuur(`${NAAM}/eigen-cloud@sha256:${"2".repeat(64)}`);
  assert.deepEqual(kreeg.map((m) => m.zonder), [undefined, true]);
});

test("teruggaan naar een versie van vóór de kenmerken: alleen als hij hier al draaide", async () => {
  const oud = w.pakket("eigen-cloud", "1.290"), c = cloud();
  assert.equal(up.zonderKenmerk(c.svc, oud), false);
  c.zet("versies_gedraaid", JSON.stringify([{ version: "1.290", image: oud, caddyImage: null, vanaf: 1, tot: 2 }]));
  assert.equal(up.zonderKenmerk(c.svc, oud), true);
});

test("vóór een uitgave kijkt de versie die er al is of hij hem zou installeren (scripts/echt-nagaan.mjs)", async () => {
  // Zoals in het image: de gebouwde code in dist/.
  const app = path.join(w.map, "app"), bouw = spawnSync("npx", ["tsc", "-p", ".", "--outDir", path.join(app, "dist")], { encoding: "utf8" }); assert.equal(bouw.status, 0, bouw.stdout);
  fs.copyFileSync("package.json", path.join(app, "package.json")); fs.symlinkSync(path.resolve("node_modules"), path.join(app, "node_modules"));
  const kijk = (map: string, versie: string, a: Record<string, string>) => w.draai(["bash", "-c", 'cd "$1" && exec node --input-type=module - "$2" "$3" "$4" < "$5"', "_", map, NAAM, versie, JSON.stringify({ $manifest: a }), path.resolve("scripts/echt-nagaan.mjs")]);
  // De echte sleutel hebben we hier niet, dus GitHub bewijst het; dat onze handtekening niet klopt, komt erbij te staan.
  const x = await w.geefUit("1.370", onze), goed = await kijk(app, "1.370", x.a);
  assert.equal(goed.code, 0, goed.uit); assert.match(goed.uit, /::warning::herkent onze eigen handtekening onder deze versie niet\nkeurt versie 1\.370 goed/);
  w.st.pas = { ref: "refs/heads/anders" }; const y = await w.geefUit("1.371", onze), fout = await kijk(app, "1.371", y.a);
  assert.notEqual(fout.code, 0); assert.match(fout.uit, /echtheidskenmerk van deze versie klopt niet/);
  const leeg = path.join(w.map, "oud"); fs.mkdirSync(leeg); const voor = await kijk(leeg, "1.371", y.a);
  assert.equal(voor.code, 0); assert.match(voor.uit, /kent het kenmerk nog niet/);
});

test("de console in de app kijkt een handtekening net zo na als Node", async () => {
  (globalThis as any).EigenKern = { reken: (_: string, json: string) => { const a = JSON.parse(json); return JSON.stringify({ uit: crypto.createHash(a.soort).update(Buffer.from(a.data, "base64")).digest("base64") }); } };
  const tel = await import("../src/console/telefoon/crypto.js"), k = (s: { n: string; e: string }) => tel.createPublicKey({ key: { kty: "RSA", ...s }, format: "jwk" });
  const pem = fs.readFileSync(path.join(w.map, "onze.pem"), "utf8"), goed = crypto.sign("sha256", Buffer.from("proef"), pem), fout = Buffer.from(goed); fout[100] ^= 1;
  assert.equal(tel.verify("sha256", "proef", k(onze.open), goed), true);
  assert.equal(tel.verify("sha256", Buffer.from("proef"), k(onze.open), goed), true);
  for (const [tekst, s, teken] of [["proeF", onze, goed], ["proef", vreemd, goed], ["proef", onze, fout], ["proef", onze, goed.subarray(1)], ["proef", onze, Buffer.alloc(512)], ["proef", onze, Buffer.alloc(0)]] as const) assert.equal(tel.verify("sha256", tekst, k(s.open), teken), false);
  // Een handtekening van een andere soort (PSS, of een ander controlegetal) telt niet.
  assert.equal(tel.verify("sha256", "proef", k(onze.open), crypto.sign("sha256", Buffer.from("proef"), { key: pem, padding: crypto.constants.RSA_PKCS1_PSS_PADDING })), false);
  assert.equal(tel.verify("sha256", "proef", k(onze.open), crypto.sign("sha512", Buffer.from("proef"), pem)), false);
  assert.throws(() => tel.verify("sha512", "proef", k(onze.open), goed), /kan niet op de telefoon/);
});
