/** Waar je gegevens staan (eerlijk over wat er gebeurt als iets wegvalt) en de kopie thuis: ophalen als een NAS, en terughalen met alleen de herstelsleutel. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "../src/cluster/adapters/local.js";
import { maakSleutel, NAAM, uitgaven } from "./helpers/uitgaven.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zekerheid-")), root = path.resolve(import.meta.dirname, "..");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "zeker.test", MAIL_FROM: "rene@zeker.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const PW = "vier losse woorden achterelkaar", MASTER = crypto.randomBytes(32).toString("hex"), DAG = 864e5;

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { keysFor } = await import("../src/cluster/config.js");
const { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot } = await import("../src/cluster/backup.js");
const { EncryptStream, encryptedSize } = await import("../src/cluster/crypto.js");
const { FsStore, InArchief } = await import("../src/cluster/stores.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { blijftWerken, gevolgenVan, nietsKwijt, uitval } = await import("../src/zekerheid/plekken.js");
const { thuisCheck, vergeetLijst, SNAPSHOTS } = await import("../src/zekerheid/thuiskopie.js");
const { terughalen } = await import("../src/zekerheid/terughalen.js");
const { bronnen, compleet, haalCode, leesKopie, samenstellen, zetIn } = await import("../src/cluster/programma.js"), { SLEUTELS } = await import("../src/cluster/uitgave.js");
type Plek = import("../src/zekerheid/plekken.js").Plek;

const plek = (soort: Plek["soort"], stad: string, land: string, cloud: string, werkt = true): Plek => ({ soort, stad, land, cloud, naam: cloud, werkt });

test("wat er gebeurt als iets wegvalt: drie clouds, maar twee servers in één land", () => {
  const p = [plek("hoofd", "Amsterdam", "NL", "scaleway"), plek("reserve", "Frankfurt", "DE", "upcloud"), plek("getuige", "Neurenberg", "DE", "hetzner"), plek("kopie", "Parijs", "FR", "scaleway")];
  const g = gevolgenVan(p);
  assert.ok(g.stad.every((x) => x.uitslag === "door")); assert.ok(g.cloud.every((x) => x.uitslag === "door"));
  assert.deepEqual(g.land[0], { waar: "DE", uitslag: "stil" }, "de ene server die overblijft heeft geen meerderheid");
  assert.equal(blijftWerken(g), "kan");
  p[2] = plek("getuige", "Helsinki", "FI", "hetzner");
  assert.equal(blijftWerken(gevolgenVan(p)), "sterk");
  // Is de reserve al weg, dan telt hij niet mee als vangnet.
  p[1].werkt = false;
  assert.equal(uitval(p, (x) => x.stad === "Amsterdam"), "terug");
});
test("één server, geen back-up, en een kopie thuis", () => {
  const een = [plek("hoofd", "Amsterdam", "NL", "scaleway")];
  assert.equal(uitval(een, () => true), "weg"); assert.equal(nietsKwijt(een, true), "zwak"); assert.equal(blijftWerken(gevolgenVan(een)), "zwak");
  const thuis: Plek = { soort: "thuis", stad: null, land: null, cloud: null, naam: "thuis", werkt: true };
  assert.equal(gevolgenVan([...een, thuis]).cloud[0].uitslag, "thuis");
  const drie = [...een, plek("kopie", "Parijs", "FR", "scaleway"), thuis];
  assert.equal(nietsKwijt(drie, true), "sterk"); assert.equal(nietsKwijt(drie, false), "kan", "nooit getest is niet sterk");
  assert.equal(gevolgenVan([]).stad.length, 0); assert.equal(blijftWerken(gevolgenVan([])), "zwak");
});

const keys = keysFor({ masterKey: MASTER }), opslag = path.join(tmp, "opslag"), store = new FsStore({ name: "scaleway-nl-ams", type: "fs", purpose: "backup", dir: opslag, country: "NL", region: "nl-ams" });
const nodes = [{ id: "n-1", kind: "data", provider: "scaleway", region: "nl-ams-1", country: "NL", status: "ready", ipv4: "192.0.2.1" }, { id: "n-2", kind: "data", provider: "upcloud", region: "de-fra1", country: "DE", status: "ready", ipv4: "192.0.2.2" }];
const svc: any = {
  db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map([["scaleway-nl-ams", 1]]),
  raft: { isLeader: () => true, status: () => ({ leaderId: "n-2" }), peers: new Map([["n-2", { lastContact: Date.now() }]]) }, nodes: () => nodes,
  policy: () => ({ drillEveryDays: 7, retentionDays: 30, autoHeal: true }), recoveryInfo: () => ({ lastSuccessfulRestoreAt: Date.now() - DAG }), getSetting: (k: string) => (k === "cluster_hoofd" ? "n-1" : undefined),
  cfg: { cluster: "c", domain: "zeker.test", dns: [], providers: {}, stores: [store.config] },
};
let app: Awaited<ReturnType<typeof buildApp>>, token = "", nas = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json(), tekst: r.body }; };
const haal = (method: string, url: string, headers: Record<string, string> = {}, wie = nas) => app.inject({ method: method as "GET", url, headers: { authorization: wie, ...headers } });

before(async () => {
  installReplication(db); setTerm(db, 1); setLease(db, Date.now() + DAG);
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test");
  await storeRawMessage(Buffer.from("From: a@b.test\r\nTo: rene@zeker.test\r\nSubject: Bewaar mij & <goed>\r\nMessage-ID: <1@b.test>\r\n\r\nHallo\r\n"));
  const rel = db.prepare("SELECT raw_path FROM messages").pluck().get() as string, abs = path.join(process.env.DATA_DIR!, rel);
  await store.put(`blobs/${rel}`, fs.createReadStream(abs).pipe(new EncryptStream(keys.blobs!)));
  assert.equal(fs.statSync(path.join(opslag, "blobs", rel)).size, encryptedSize(fs.statSync(abs).size));
  const snap = await makeSnapshot(db, keys.db!, tmp);
  // Tien oude back-ups met dezelfde inhoud: alleen de nieuwste horen klaar te staan.
  for (let i = 9; i >= 0; i--) await store.put(snap.key.replace(/-\d+\.snap$/, `-${Date.now() - i * DAG}.snap`), snap.open());
  snap.cleanup(); await store.put("manifest.enc", Buffer.from("manifest")); await store.put("config/geheim.enc", Buffer.from("niet voor de nas"));
  // Het programma staat er ook, met de code; ondertekend met een weggooisleutel (helpers/uitgaven.ts).
  const w = await uitgaven(), sleutel = maakSleutel(w.map, "zeker"); SLEUTELS.splice(0, 9, sleutel.open); await w.geefUit("1.301", sleutel);
  const p = await samenstellen("1.301", `${NAAM}/eigen-cloud:latest`), { code, inhoud } = await haalCode(p); await zetIn(store, { ...p, code }, bronnen([], inhoud)); w.dicht();
  await store.put("programma/blobs/sha256/oud", Buffer.from("van een vorige versie"));
  setClusterService(svc);
});
after(async () => { setClusterService(null as never); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het scherm vertelt waar alles staat, zonder adressen, en dat een andere server het werk doet", async () => {
  const r = await vraag("GET", "/api/zekerheid");
  assert.equal(r.code, 200); assert.deepEqual(r.json.plekken.map((p: Plek) => [p.soort, p.stad, p.werkt]), [["reserve", "Amsterdam", true], ["hoofd", "Frankfurt", true], ["kopie", "Amsterdam", true]]);
  assert.deepEqual(r.json.wissel, { nu: "Frankfurt", anders: "Amsterdam" }); assert.doesNotMatch(r.tekst, /192\.0\.2|bucket|accessKey/);
  // De eigenaar kan van een plek naar de gegevens van die server; een ander in de cloud ziet niet eens welke het is.
  assert.equal(r.json.plekken[0].onderdeel, "n-1"); db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run();
  const bram = await app.inject({ url: "/api/zekerheid", headers: { authorization: `Bearer ${createToken({ id: 2, sessionGen: 0 } as never)}` } }); assert.equal(bram.statusCode, 200); assert.doesNotMatch(bram.body, /onderdeel|192\.0\.2|n-1|bucket|accessKey/);
  db.prepare("DELETE FROM users WHERE id = 2").run();
  assert.equal(r.json.gevolgen.stad[0].uitslag, "stil", "twee servers zonder derde: valt de hoofdserver weg, dan neemt niemand het over");
  assert.equal((await app.inject({ url: "/api/zekerheid" })).statusCode, 401);
});

test("instellen kan alleen met wachtwoord, en het wachtwoord van de NAS kan nergens anders bij", async () => {
  assert.equal((await vraag("POST", "/api/security/thuiskopie", { password: "fout" })).code, 400);
  assert.equal(thuisCheck(), null, "wie het niet gebruikt krijgt er geen regel over");
  const r = await vraag("POST", "/api/security/thuiskopie", { password: PW });
  assert.equal(r.code, 200); nas = `Basic ${Buffer.from(`${r.json.gebruiker}:${r.json.wachtwoord}`).toString("base64")}`;
  assert.equal((await haal("PROPFIND", "/dav/files/", { depth: "1" })).statusCode, 401);
  for (const url of ["/dav/calendars/1/", "/dav/addressbooks/1/"]) assert.equal((await haal("PROPFIND", url, { depth: "1" })).statusCode, 403, url);
  assert.equal((await haal("PROPFIND", "/dav/thuis/", { depth: "1" }, "Basic " + Buffer.from("rene@zeker.test:fout").toString("base64"))).statusCode, 401);
  for (const m of ["PUT", "DELETE", "MKCOL", "MOVE"]) assert.equal((await haal(m, "/dav/thuis/manifest.enc")).statusCode, 403, m);
  assert.equal((await haal("GET", "/dav/thuis/../../etc/passwd")).statusCode, 404); assert.equal((await haal("GET", "/dav/thuis/config/geheim.enc")).statusCode, 404);
});

test("een NAS haalt alles op, en met alleen de herstelsleutel komt je cloud terug", async () => {
  const kopie = path.join(tmp, "nas"), gezien: string[] = [];
  const loop = async (url: string): Promise<void> => {
    const r = await haal("PROPFIND", url, { depth: "1" }); assert.equal(r.statusCode, 207);
    for (const m of r.body.matchAll(/<D:href>([^<]+)<\/D:href>.*?<\/D:response>/g)) {
      if (m[1] === url) continue;
      if (m[0].includes("<D:collection/>")) { await loop(m[1]); continue; }
      const f = await haal("GET", m[1]); assert.equal(f.statusCode, 200, m[1]);
      assert.equal(f.rawPayload.length, Number(/getcontentlength>(\d+)/.exec(m[0])![1]), m[1]);
      const pad = path.join(kopie, decodeURIComponent(m[1].slice("/dav/thuis/".length))); fs.mkdirSync(path.dirname(pad), { recursive: true }); fs.writeFileSync(pad, f.rawPayload); gezien.push(m[1]);
      const tag = String(f.headers.etag); assert.equal((await haal("GET", m[1], { "if-none-match": tag })).statusCode, 304);
    }
  };
  await loop("/dav/thuis/");
  assert.equal(gezien.filter((x) => x.includes("/snapshots/")).length, SNAPSHOTS); assert.ok(gezien.includes("/dav/thuis/LEESMIJ.txt"));
  // Ook het programma zelf, compleet en na te kijken, zonder wat er van een vorige versie nog stond.
  const thuis = new FsStore({ name: "thuis", type: "fs", purpose: "backup", dir: kopie }), p = (await leesKopie(thuis))!; assert.equal(p.versie, "1.301"); assert.equal(await compleet(thuis, p), true);
  assert.equal(fs.existsSync(path.join(kopie, "programma/blobs/sha256/oud")), false); assert.ok(gezien.some((x) => /programma\/code\/[0-9a-f]{64}\.tar\.gz$/.test(x)));
  assert.match(fs.readFileSync(path.join(kopie, "LEESMIJ.txt"), "utf8"), /tar -C \S+ -cf - oci-layout index\.json manifest\.json blobs \| docker load/);
  assert.ok(!fs.readFileSync(path.join(kopie, "db/snapshots", fs.readdirSync(path.join(kopie, "db/snapshots"))[0])).includes("Bewaar mij"), "versleuteld");
  const s = (await vraag("GET", "/api/thuiskopie")).json; assert.equal(s.totaal, 1); assert.ok(Date.now() - s.backup < DAG, "de nieuwste back-up telt");

  await assert.rejects(terughalen(kopie, path.join(tmp, "x"), "a".repeat(64)), /Klopt de herstelsleutel/); assert.ok(!fs.existsSync(path.join(tmp, "x", "eigen-cloud.sqlite")));
  await assert.rejects(terughalen(tmp, path.join(tmp, "x"), MASTER), /LEESMIJ/); await assert.rejects(terughalen(kopie, path.join(tmp, "x"), "te kort"), /8 groepen/);

  // Met een nieuw blad: de sleutel daarop opent de kluis in de kopie, en daar staat de sleutel van de back-ups in. Of die volgt eruit.
  const { bewaarKluis } = await import("../src/console/herstelsleutel.js"), blad = "ab".repeat(32);
  await assert.rejects(terughalen(kopie, path.join(tmp, "y"), blad), /Klopt de herstelsleutel/);
  assert.equal(await bewaarKluis({ masterKey: MASTER, stores: [{ name: "thuis", type: "fs", purpose: "backup", dir: kopie }], console: { herstel: { sleutel: blad, at: 1 } } } as never), 1);
  assert.equal((await terughalen(kopie, path.join(tmp, "y"), blad)).bestanden.total, 1);

  // Het echte programma, met de sleutel zoals iemand hem van papier overtypt; daarna inloggen en de mail lezen.
  const poort = await freePort(), naar = path.join(tmp, "terug"), getypt = MASTER.match(/.{8}/g)!.join(" ").toUpperCase().replace(/0/g, "O");
  const kind = spawn(process.execPath, ["--import", "./scripts/ts.mjs", "src/zekerheid/terughalen.ts", kopie, naar], { cwd: root, env: { ...process.env, HERSTELSLEUTEL: getypt, HTTP_PORT: String(poort) }, stdio: ["ignore", "pipe", "pipe"] });
  let uit = ""; kind.stdout.on("data", (d) => { uit += d; }); kind.stderr.on("data", (d) => { uit += d; });
  try {
    for (const tot = Date.now() + 60_000; !uit.includes("Klaar. Open") && Date.now() < tot && kind.exitCode === null;) await new Promise((r) => setTimeout(r, 200));
    assert.match(uit, /1 van 1 bestanden gecontroleerd[\s\S]*Klaar\. Open/);
    const basis = `http://127.0.0.1:${poort}`, login = await fetch(`${basis}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PW }) });
    assert.equal(login.status, 200); assert.doesNotMatch(login.headers.get("set-cookie") ?? "", /secure/i, "thuis is er geen https");
    const mail = await (await fetch(`${basis}/api/mail/messages?folder=inbox`, { headers: { authorization: `Bearer ${(await login.json() as { token: string }).token}` } })).json() as { subject: string }[];
    assert.ok(mail.some((m) => m.subject === "Bewaar mij & <goed>"));
  } finally { kind.kill("SIGKILL"); }
});

test("staat een bestand in het archief, dan komt het van de server zelf", async () => {
  const get = store.get.bind(store); (store as any).get = async (k: string) => { if (k.startsWith("blobs/")) throw new InArchief(k); return get(k); };
  try {
    const rel = db.prepare("SELECT raw_path FROM messages").pluck().get() as string, r = await haal("GET", `/dav/thuis/blobs/${rel}`);
    assert.equal(r.statusCode, 200); assert.equal(r.rawPayload.length, fs.statSync(path.join(opslag, "blobs", rel)).size);
  } finally { (store as any).get = get; }
});

test("je hoort het als de kopie thuis oud wordt of niet meer mag", async () => {
  const zet = (o: object) => setSetting("thuiskopie", JSON.stringify({ ...JSON.parse(getSetting("thuiskopie")!), ...o }));
  zet({ heel: Date.now() - DAG / 2 }); assert.equal(thuisCheck()!.status, "ok"); assert.ok((await vraag("GET", "/api/zekerheid")).json.plekken.some((p: Plek) => p.soort === "thuis" && p.werkt));
  zet({ heel: Date.now() - 9 * DAG }); assert.match(thuisCheck()!.detail, /9 dagen oud/); assert.equal(thuisCheck()!.status, "warn");
  zet({ heel: undefined, sinds: Date.now() - 5 * DAG, gezien: Date.now() - 3 * DAG }); assert.equal(thuisCheck()!.status, "warn");
  db.prepare("DELETE FROM app_credentials").run(); assert.match(thuisCheck()!.detail, /kan er niet meer bij/);
  assert.equal((await vraag("DELETE", "/api/security/thuiskopie")).code, 200); assert.equal(thuisCheck(), null);
  vergeetLijst(); setClusterService(null as never); assert.deepEqual((await vraag("GET", "/api/zekerheid")).json, { cluster: false, plekken: [] });
  assert.equal((await vraag("POST", "/api/security/thuiskopie", { password: PW })).code, 400);
});

test("opslag bij UpCloud staat in de stad van zijn regio, zodat hij niet als extra plek telt", async () => {
  const { plekkenVan } = await import("../src/zekerheid/routes.js");
  const winkel = { name: "backup-upcloud", type: "s3", purpose: "backup", country: "DE", endpoint: "https://x.upcloudobjects.com", region: "europe-2", bucket: "b" };
  const svc = { raft: { status: () => ({ leaderId: "a" }), peers: new Map() }, self: { id: "a" }, nodes: () => [], cfg: { stores: [winkel, { ...winkel, region: "onbekend" }] }, storeProgress: new Map() };
  assert.deepEqual(plekkenVan(svc as never).map((p) => [p.stad, p.land, p.kaart]), [["Frankfurt", "DE", "upcloud/europe-2"], [null, "DE", "upcloud/onbekend"]]);
});
