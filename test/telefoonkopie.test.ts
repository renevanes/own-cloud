/**
 * Kopie op je telefoon: wat de cloud klaarzet en wie erbij mag, en met de echte code uit de app (KopieProef.java) ophalen, verdergaan, opruimen en
 * openen. Daarna doen we op die database precies de vragen van het scherm in de app (android/app/src/main/www/kopie-vragen.js).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "telefoonkopie-")), root = path.resolve(import.meta.dirname, "..");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "zeker.test", MAIL_FROM: "rene@zeker.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const PW = "vier losse woorden achterelkaar", MASTER = crypto.randomBytes(32).toString("hex"), DAG = 864e5, ID = "ab".repeat(16), JAVA = process.env.TELEFOON_JAVA;

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { keysFor } = await import("../src/cluster/config.js");
const { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot } = await import("../src/cluster/backup.js");
const { EncryptStream } = await import("../src/cluster/crypto.js");
const { FsStore } = await import("../src/cluster/stores.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { vergeetLijst } = await import("../src/zekerheid/thuiskopie.js");
const { databases, telefoonKopieCheck, voorTelefoon } = await import("../src/zekerheid/telefoonkopie.js");
const { besteTelefoon, telefoonKopieen, kiesDelen, VERS_TELEFOON_MS } = await import("../src/zekerheid/kopiestand.js");

const keys = keysFor({ masterKey: MASTER }), store = new FsStore({ name: "scaleway-nl-ams", type: "fs", purpose: "backup", dir: path.join(tmp, "opslag") } as never);
let app: Awaited<ReturnType<typeof buildApp>>, token = "", adres = "";
const vraag = async (method: string, url: string, payload?: unknown, t = token) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${t}` } }); let json: any; try { json = r.json(); } catch { json = null; } return { code: r.statusCode, json, tekst: r.body, ruw: r.rawPayload }; };
const zetBlob = async (rel: string, inhoud?: Buffer) => { const abs = path.join(process.env.DATA_DIR!, rel); if (inhoud) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, inhoud); } await store.put(`blobs/${rel}`, fs.createReadStream(abs).pipe(new EncryptStream(keys.blobs!))); };
const backup = async (at: number) => { const s = await makeSnapshot(db, keys.db!, tmp); await store.put(s.key.replace(/-\d+\.snap$/, `-${at}.snap`), s.open()); s.cleanup(); vergeetLijst(); return at; };
const nu = Date.now();

before(async () => {
  installReplication(db); setTerm(db, 1); setLease(db, Date.now() + DAG);
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); adres = await app.listen({ port: 0, host: "127.0.0.1" });
  const mail = (van: string, onderwerp: string, tekst: string, nr: number) => storeRawMessage(Buffer.from(`From: ${van}\r\nTo: rene@zeker.test\r\nSubject: ${onderwerp}\r\nMessage-ID: <${nr}@b.test>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${tekst}\r\n`));
  await mail("Zoë de Vries <zoe@b.test>", "=?utf-8?Q?Idee=C3=ABn_voor_de_offerte?=", "Hier zijn ze.", 1); await mail("info@c.test", "Factuur 100% klaar", "Bedankt", 2);
  for (const rel of db.prepare("SELECT raw_path FROM messages").pluck().all() as string[]) await zetBlob(rel);
  const doc = Buffer.from("de inhoud van het contract ".repeat(100_000)), hash = crypto.createHash("sha256").update(doc).digest("hex");
  await zetBlob(`files/${hash}`, doc); await zetBlob("photos/originals/een.jpg", Buffer.from("een foto"));
  db.prepare("INSERT INTO files (id,user_id,parent_id,is_folder,name,created,updated) VALUES (1,1,NULL,1,'Klanten',?,?)").run(nu, nu);
  db.prepare("INSERT INTO files (id,user_id,parent_id,is_folder,name,size,sha256,path,created,updated) VALUES (2,1,1,0,'Contract José.pdf',?,?,?,?,?)").run(doc.length, hash, `files/${hash}`, nu, nu);
  db.prepare("INSERT INTO contacts (id,user_id,name,email,phone,vcard,revision,updated) VALUES ('c1',1,'Zoë de Vries','zoe@b.test','0612345678','BEGIN:VCARD\nFN:Zoë de Vries\nEND:VCARD',1,?)").run(nu);
  const kal = (db.prepare("SELECT id FROM calendars WHERE user_id=1 LIMIT 1").pluck().get() ?? db.prepare("INSERT INTO calendars (name,user_id) VALUES ('Werk',1)").run().lastInsertRowid) as number;
  db.prepare("INSERT INTO events (uid,calendar_id,title,start,end,rrule,tz,updated,user_id) VALUES ('w',?,'Weekstart',?,?,'FREQ=WEEKLY','Europe/Amsterdam',?,1)").run(kal, Date.UTC(2026, 8, 7, 7), Date.UTC(2026, 8, 7, 8), nu);
  db.prepare("INSERT INTO tasks (user_id,title,due,tz,created,updated) VALUES (1,'Aangifte','2027-01-31','Europe/Amsterdam',?,?)").run(nu, nu);
  db.prepare("INSERT INTO user_notes (user_id,title,body,created,updated) VALUES (1,'Wifi','Het wachtwoord hangt in de gang',?,?)").run(nu, nu);
  // Iemand anders in dezelfde cloud: die mail hoort niet op het scherm van de eigenaar.
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run();
  db.prepare("INSERT INTO messages (folder,subject,from_addr,date,user_id) VALUES ('inbox','Van Bram alleen','x@y.test',?,2)").run(nu);
  await backup(nu - 2 * DAG); await backup(nu - DAG); await store.put("manifest.enc", Buffer.from("manifest")); await store.put("config/geheim.enc", Buffer.from("niet voor de telefoon"));
  setClusterService({ db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map(), raft: { isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => [], cfg: { stores: [store.config], dns: [] } } as never);
});
after(async () => { setClusterService(null as never); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let sleutels: { db: string; bestanden: string };
test("aanzetten kan alleen de eigenaar, met wachtwoord, en geeft nooit de herstelsleutel", async () => {
  const wil = { id: ID, naam: "Pixel 9" }, bram = createToken({ id: 2, sessionGen: 0 } as never);
  assert.equal(telefoonKopieCheck(), null, "wie het niet gebruikt krijgt er geen regel over");
  assert.equal((await vraag("POST", "/api/security/telefoonkopie", { ...wil, password: "fout" })).code, 400);
  assert.equal((await vraag("POST", "/api/security/telefoonkopie", { ...wil, id: "../x", password: PW })).code, 400);
  for (const [m, u] of [["GET", "/api/telefoonkopie"], ["GET", "/api/telefoonkopie/lijst"], ["GET", "/api/telefoonkopie/bestand?naam=manifest.enc"], ["POST", "/api/security/telefoonkopie"], ["DELETE", `/api/telefoonkopie/${ID}`]]) {
    assert.equal((await vraag(m, u, m === "POST" ? { ...wil, password: PW } : undefined, bram)).code, 403, u); assert.equal((await app.inject({ method: m as "GET", url: u })).statusCode, 401, u);
  }
  const r = await vraag("POST", "/api/security/telefoonkopie", { ...wil, password: PW }); assert.equal(r.code, 200); sleutels = r.json;
  assert.deepEqual(sleutels, { db: keys.db!.toString("hex"), bestanden: keys.blobs!.toString("hex") }); assert.ok(!r.tekst.includes(MASTER)); assert.ok(!r.tekst.includes(keys.cluster.toString("hex")));
  assert.equal(telefoonKopieen()[0].naam, "Pixel 9"); assert.equal(telefoonKopieCheck()!.status, "ok");
});
test("de lijst: de nieuwste back-up en alle bestanden, zonder foto's tenzij je die wilt, en niets anders is op te halen", async () => {
  const regels = async (delen = "bijlagen,bestanden,mail", max = 0) => (await vraag("GET", `/api/telefoonkopie/lijst?delen=${delen}&max=${max}`)).tekst.trim().split("\n"), l = await regels();
  assert.match(l[0], new RegExp(`^\\d+ db/snapshots/\\d+-\\d+-${nu - DAG}\\.snap$`), "de database gaat voor"); assert.equal(l.filter((x) => x.includes("snapshots")).length, 1);
  assert.equal(l.at(-1), `einde ${l.length - 1} 0 0`); assert.ok(!l.some((x) => x.includes("photos") || x.includes("config") || x.includes("programma")));
  assert.equal((await regels("fotos")).filter((x) => x.includes("blobs/photos/")).length, 1);
  assert.ok(l.findIndex((x) => x.includes("blobs/files/")) < l.findIndex((x) => x.includes("blobs/mail/raw/")), "de tekst van je mail zit al in de database");
  assert.equal((await regels("")).length, 4, "niets gekozen: alleen de database, de uitleg en het overzicht"); assert.ok(!(await regels("bestanden")).some((x) => x.includes("blobs/mail/")));
  for (const naam of ["config/geheim.enc", "../data/eigen-cloud.sqlite", "blobs/../config/geheim.enc", "blobs", ""]) assert.equal((await vraag("GET", `/api/telefoonkopie/bestand?naam=${encodeURIComponent(naam)}`)).code, 404, naam);
  assert.deepEqual(voorTelefoon([], ["fotos"]), { lijst: [], rest: 0, restBytes: 0 });
});
test("past niet alles, dan gaat het nieuwste voor, en foto's als laatste", async () => {
  const item = (sleutel: string, size: number) => ({ naam: "", sleutel, size, at: 1 }), wanneer: Record<string, number> = { "files/oud": 1, "files/nieuw": 9, "mail/attachments/midden": 5, "photos/thumbs/a": 99, "photos/originals/a": 99, "mail/raw/a": 99 };
  const alles = [item("db/snapshots/1-1-5.snap", 100), item("db/snapshots/1-2-9.snap", 100), item("LEESMIJ.txt", 0), ...Object.keys(wanneer).map((k) => item(`blobs/${k}`, 50))];
  const kies = (delen: string, max = 0) => { const k = voorTelefoon(alles, kiesDelen(delen), max, (rel) => wanneer[rel]); return [k.lijst.map((i) => i.sleutel!.replace("blobs/", "")), k.rest, k.restBytes]; };
  const vast = ["db/snapshots/1-2-9.snap", "LEESMIJ.txt"], ALLE = "bijlagen,bestanden,klein,mail,fotos";
  assert.deepEqual(kies(ALLE), [[...vast, "files/nieuw", "mail/attachments/midden", "files/oud", "photos/thumbs/a", "mail/raw/a", "photos/originals/a"], 0, 0]);
  assert.deepEqual(kies(ALLE, 320), [[...vast, "files/nieuw", "mail/attachments/midden"], 4, 200], "de database telt dubbel: de vorige blijft tot de nieuwe er is");
  assert.deepEqual(kies("fotos,onzin", 250), [[...vast, "photos/thumbs/a"], 1, 50], "bij grote foto's horen de kleine"); assert.deepEqual(kies(ALLE, 10)[0], vast, "de database altijd");
  alles.push(item("blobs/files/film", 400)); wanneer["files/film"] = 50; assert.deepEqual(kies("bestanden", 300), [[...vast, "files/nieuw", "files/oud"], 1, 400], "iets groots houdt de rest niet tegen");
  const r = (await vraag("GET", "/api/telefoonkopie/ruimte")).json; assert.ok(r.basis > 0 && r.bestanden > r.fotos && r.mail > 0 && r.fotos > 0); assert.equal(r.klein, 0);
});
test("Gezondheid zegt het als de kopie oud wordt, of als de telefoon vol is", async () => {
  const stand = (o: object) => vraag("POST", `/api/telefoonkopie/${ID}/stand`, { bytes: 1, bestanden: 1, totaal: 1, delen: "bestanden", max: 0, ...o });
  assert.equal((await stand({ reden: "vol" })).code, 200); assert.equal(telefoonKopieCheck()!.status, "warn"); assert.match(telefoonKopieCheck()!.detail, /te weinig ruimte voor de kopie op Pixel 9/);
  await stand({ heel: nu - DAG }); assert.equal(telefoonKopieCheck()!.status, "ok"); assert.equal(telefoonKopieCheck(nu + VERS_TELEFOON_MS)!.status, "warn");
  await stand({}); assert.equal(besteTelefoon()!.heel, nu - DAG, "een ronde die niets nieuws bracht maakt de kopie niet ouder");
  assert.equal((await vraag("POST", `/api/telefoonkopie/${"cd".repeat(16)}/stand`, { bytes: 1, bestanden: 1, totaal: 1, delen: "bestanden", max: 0 })).code, 404);
});

const ALLES = "bijlagen,bestanden,mail", map = path.join(tmp, "telefoon"), kopie = path.join(map, "kopie");
/** Nooit wachtend (execFileSync): de cloud die hij vraagt draait in dit proces. */
const java = (...a: (string | number)[]) => new Promise<any>((ja, nee) => execFile("java", ["-cp", JAVA!, "nl.eigencloud.core.KopieProef", ...a.map(String)], { timeout: 30_000 }, (e, uit, err) => { try { ja(JSON.parse(uit.trim().split("\n").at(-1)!)); } catch { nee(e ?? new Error(uit + err)); } }));
const ronde = (o: { delen?: string; max?: number; nu?: number; vrij?: number; stop?: number; sessie?: string; adres?: string; map?: string; slot?: string; akkoord?: boolean } = {}) => java("ronde", o.map ?? map, o.adres ?? adres, o.sessie ?? token, o.delen ?? ALLES, o.nu ?? nu, o.vrij ?? 50e9, o.stop ?? 0, o.max ?? 0, o.slot ?? "-", o.akkoord ? "ja" : "nee");
const staat = (m = kopie): string[] => (fs.readdirSync(m, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(m, path.join(f.parentPath, f.name))).sort());

test("de telefoon haalt alles op, gaat verder waar hij was, en ruimt pas laat op", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  assert.match((await ronde({ sessie: "fout" })).fout, /status 401/); assert.deepEqual(staat(), []);
  const vol = (await ronde({ vrij: 1e9 })); assert.equal(vol.vol, true); assert.equal(vol.klaar, false); assert.deepEqual(staat(), [], "er blijft altijd een gigabyte vrij");
  // Na de database van de lader gehaald: de volgende keer verder, zonder iets dubbel op te halen.
  const half = (await ronde({ stop: 2 })); assert.equal(half.klaar, false); assert.equal(half.heel, 0); assert.ok(staat().some((x) => x.startsWith("db/snapshots/")), "de database is er als eerste");
  const rest = (await ronde()); assert.equal(rest.klaar, true); assert.equal(rest.heel, nu - DAG); assert.equal(rest.bestanden, rest.totaal); assert.ok(!rest.namen.some((n: string) => n.startsWith("db/")), "de database niet nog eens");
  assert.ok(staat().some((x) => x === "LEESMIJ.txt")); assert.ok(!staat().some((x) => x.includes("photos"))); assert.ok(!fs.existsSync(path.join(map, "bezig")));
  assert.deepEqual((await ronde()).namen, ["manifest.enc"], "daarna alleen wat nieuw is");
  assert.ok((await ronde({ delen: `${ALLES},fotos` })).namen.includes("blobs/photos/originals/een.jpg")); assert.equal((await ronde()).klaar, true); assert.ok(!staat().some((x) => x.includes("photos")), "foto's weer uit: meteen weg");

  // Iets weg uit de back-up, en een nieuwe back-up van de database.
  await zetBlob("files/oud", Buffer.from("straks weg")); vergeetLijst(); assert.equal((await ronde()).klaar, true); fs.rmSync(path.join(tmp, "opslag/blobs/files/oud")); const laatst = await backup(nu);
  assert.equal((await ronde()).heel, laatst); assert.ok(staat().includes("blobs/files/oud"), "nog niet weg: misschien gooide iemand anders het weg");
  (await ronde({ nu: nu + 29 * DAG })); assert.ok(staat().includes("blobs/files/oud")); (await ronde({ nu: nu + 31 * DAG })); assert.ok(!staat().includes("blobs/files/oud"));
  assert.equal(staat().filter((x) => x.includes("snapshots")).length, 2, "de vorige database blijft ook");
  // Een cloud die niet deugt mag nergens anders schrijven, en een lijst die afbreekt telt niet.
  const eerder = staat(); const { createServer } = await import("node:http");
  for (const [lijst, reden] of [["5 ../../buiten\neinde 1 0 0\n", /klopt niet/], ["5 blobs/a/../../../x\neinde 1 0 0\n", /klopt niet/], ["5 blobs/files/a\n", /niet heel aan/], ["", /niet heel aan/]] as const) {
    const s = createServer((_q, r) => r.end(lijst)); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const uit = await ronde({ adres: `http://127.0.0.1:${(s.address() as { port: number }).port}` });
    s.close(); assert.match(uit.fout, reden); assert.deepEqual(staat(), eerder);
  }
  const t = (d: number) => `db/snapshots/000000000001-1-${nu - d * DAG}.snap`, op = (naam: string) => `${naam.match(/-(\d+)\.snap/)![1]}:${naam}`, houd = (...d: number[]) => java("houden", ...d.map(t).map(op));
  assert.deepEqual(await houd(0, 1, 2, 3, 8, 9, 20, 33, 60), [t(0), t(3), t(8), t(20), t(33)], "vandaag, een week en een maand terug, en wat dat straks wordt"); assert.deepEqual(await houd(0), [t(0)]);
  // Wat de cloud als tijd in de naam zet, telt niet: het gaat erom wanneer het hier binnenkwam.
  const vals = (jaar: number, binnen: number) => `${nu - binnen * DAG}:db/snapshots/000000000001-1-${nu + jaar * 365 * DAG}.snap`;
  assert.deepEqual((await java("houden", vals(9, 0), vals(8, 1), vals(7, 2), op(t(3)), op(t(9)), op(t(40)))).filter((x: string) => [t(3), t(9), t(40)].includes(x)), [t(3), t(9), t(40)]);
  // Elke dag een ronde, maanden lang: nooit meer dan vijf, en altijd een van een week en een van een maand terug.
  let l: string[] = []; for (let d = 80; d >= 0; d--) {
    l = await java("houden", ...l.map(op), op(t(d))) as string[]; const oud = l.map((x) => (nu - d * DAG - Number(x.match(/-(\d+)\.snap/)![1])) / DAG);
    assert.ok(l.length <= 5); if (d <= 72) assert.ok(oud.some((x) => x >= 7 && x <= 14), String(oud)); if (d <= 49) assert.ok(oud.some((x) => x >= 30), String(oud));
  }
});

test("met een limiet: het nieuwste staat erop, en hij gaat er nooit overheen", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  const hier = path.join(tmp, "krap"), vol = () => staat(path.join(hier, "kopie")).filter((x) => x.startsWith("blobs/files/")).map((x) => x.slice(12)).sort(), maat = () => staat(path.join(hier, "kopie")).reduce((n, x) => n + fs.statSync(path.join(hier, "kopie", x)).size, 0);
  const haal = (max: number, o: object = {}) => ronde({ map: hier, delen: "bestanden", max, ...o });
  // De bestanden zijn altijd een stuk groter dan een lege database, want die groeit met elke nieuwe tabel.
  vergeetLijst(); const base = (await vraag("GET", "/api/telefoonkopie/ruimte")).json.basis / 2;
  const MB = Math.max(1e6, Math.ceil(4 * base));
  for (let i = 1; i <= 4; i++) { await zetBlob(`files/krap${i}`, crypto.randomBytes(MB)); db.prepare("INSERT INTO files (id,user_id,parent_id,is_folder,name,size,sha256,path,created,updated) VALUES (?,1,NULL,0,?,?,?,?,?,?)").run(100 + i, `krap${i}`, MB, `k${i}`, `files/krap${i}`, nu, nu + i * 1000); }
  vergeetLijst();
  // Plek voor twee bestanden met alle vijf de databases erbij, en niet voor drie bestanden met de twee databases die er straks staan: daar precies tussenin.
  const twee = Math.ceil(2.5 * MB + 3.5 * base); assert.equal(databases(base, twee), 5);
  const a = await haal(twee); assert.equal(a.klaar, true); assert.ok(a.rest >= 2); assert.deepEqual(vol().filter((x) => x.startsWith("krap")), ["krap3", "krap4"]); assert.ok(maat() <= twee);
  // Er komt iets nieuws bij: het oudste maakt plaats, ook al is het net uit de lijst.
  await zetBlob("files/krap5", crypto.randomBytes(MB)); db.prepare("INSERT INTO files (id,user_id,parent_id,is_folder,name,size,sha256,path,created,updated) VALUES (105,1,NULL,0,'krap5',?,'k5','files/krap5',?,?)").run(MB, nu, nu + 5000); await backup(nu + 1);
  const b = await haal(twee); assert.equal(b.klaar, true); assert.equal(b.heel, nu + 1); assert.deepEqual(vol().filter((x) => x.startsWith("krap")), ["krap4", "krap5"]); assert.ok(maat() <= twee); assert.ok(staat(path.join(hier, "kopie")).filter((x) => x.includes("snapshots")).length >= 1);
  // Meer ruimte: alles past weer. Loopt de telefoon zelf vol, dan geeft de kopie ruimte terug.
  assert.equal((await haal(0)).rest, 0); assert.equal(vol().length, 6); const c = await haal(0, { vrij: 1e9 - 2e6 }); assert.equal(c.klaar, true); assert.equal(c.rest, 1); assert.deepEqual(vol(), ["krap1", "krap2", "krap3", "krap4", "krap5"], "het contract is het oudst");
  // Te klein, zelfs voor de database: dan blijft staan wat er staat.
  const voor = staat(path.join(hier, "kopie")), d = await haal(1000); assert.equal(d.vol, true); assert.equal(d.klaar, false); assert.deepEqual(staat(path.join(hier, "kopie")), voor);
  // Een deel uitzetten haalt het meteen weg.
  assert.equal((await haal(0, { delen: "-" })).klaar, true); assert.ok(!staat(path.join(hier, "kopie")).some((x) => x.startsWith("blobs/")));
  for (let i = 1; i <= 5; i++) fs.rmSync(path.join(tmp, `opslag/blobs/files/krap${i}`)); db.prepare("DELETE FROM files WHERE id > 100").run(); vergeetLijst();
});
test("de telefoon gelooft de cloud niet blind: ineens veel weg, iets anders onder dezelfde naam, of andere sleutels", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  const hier = path.join(tmp, "vast"), k = path.join(hier, "kopie"), namen = Array.from({ length: 80 }, (_, i) => `files/veel${String(i).padStart(2, "0")}`), weg = (l: string[]) => { for (const n of l) fs.rmSync(path.join(tmp, "opslag/blobs", n), { force: true }); vergeetLijst(); };
  const haal = (o: object = {}) => ronde({ map: hier, ...o }), er = () => staat(k).filter((x) => x.includes("files/veel")).length;
  for (const n of namen) await zetBlob(n, crypto.randomBytes(300)); vergeetLijst();
  const kenmerk = await java("kenmerk", sleutels.db, sleutels.bestanden), a = await haal(); assert.equal(a.klaar, true); assert.equal(a.slot, kenmerk, "aan twee kanten hetzelfde"); assert.equal((await haal({ slot: kenmerk })).klaar, true);

  // Een paar weg is gewoon opruimen. Ineens veel weg: niets doen, ook niets nieuws, tot de eigenaar het zegt.
  weg(namen.slice(0, 20)); const paar = await haal(); assert.equal(paar.veel, false); assert.equal(paar.klaar, true); assert.equal(er(), 80, "die blijven nog een maand");
  weg(namen.slice(20)); await zetBlob("files/nieuw", Buffer.from("iets nieuws")); vergeetLijst(); const voor = staat(k), veel = await haal({ nu: nu + 40 * DAG });
  assert.equal(veel.veel, true); assert.equal(veel.klaar, false); assert.deepEqual(veel.namen, []); assert.deepEqual(staat(k), voor); assert.equal((await haal({ nu: nu + 80 * DAG, max: 50_000 })).veel, true); assert.deepEqual(staat(k), voor, "ook niet als er weinig ruimte is");
  const ja = await haal({ akkoord: true }); assert.equal(ja.klaar, true); assert.ok(staat(k).includes("blobs/files/nieuw")); assert.equal(er(), 80, "ook dan nog een maand"); assert.equal((await haal()).veel, false, "daarna is er niets nieuws meer weg");

  // Onder dezelfde naam ineens iets anders: wat er stond blijft, en pas na een maand komt het nieuwe.
  const doc = () => fs.readFileSync(path.join(k, "blobs/files/nieuw")), goed = doc(); await zetBlob("files/nieuw", crypto.randomBytes(5000)); vergeetLijst();
  const anders = await haal(); assert.equal(anders.klaar, true); assert.ok(!anders.namen.includes("blobs/files/nieuw")); assert.ok(doc().equals(goed)); await haal({ nu: nu + 29 * DAG }); assert.ok(doc().equals(goed)); await haal({ nu: nu + 31 * DAG }); assert.ok(!doc().equals(goed));

  // Andere sleutels: samen in één map gaat het niet meer open.
  const vorige = staat(k), slot = await haal({ slot: "0".repeat(16) }); assert.equal(slot.anderSlot, true); assert.equal(slot.klaar, false); assert.deepEqual(slot.namen, []); assert.deepEqual(staat(k), vorige);
  // De database ineens veel kleiner.
  const snap = path.join(k, "db/snapshots", fs.readdirSync(path.join(k, "db/snapshots")).sort().at(-1)!); fs.appendFileSync(snap, Buffer.alloc(3e6)); const nieuw = path.join(tmp, "opslag/db/snapshots", `000000999999-1-${nu + 5}.snap`); fs.writeFileSync(nieuw, crypto.randomBytes(900_000)); vergeetLijst();
  assert.equal((await haal()).veel, true); assert.ok(!staat(k).some((x) => x.includes("000000999999"))); assert.equal((await haal({ akkoord: true })).klaar, true); assert.ok(staat(k).some((x) => x.includes("000000999999")));
  fs.rmSync(nieuw); weg(["files/nieuw"]);

  // De cloud hoort waarop hij wacht.
  const zeg = (reden: string) => vraag("POST", `/api/telefoonkopie/${ID}/stand`, { bytes: 1, bestanden: 1, totaal: 1, delen: "bestanden", max: 0, reden });
  await zeg("veel"); assert.equal(telefoonKopieCheck()!.status, "warn"); assert.match(telefoonKopieCheck()!.detail, /ineens veel weg/); await zeg("slot"); assert.match(telefoonKopieCheck()!.detail, /nieuwe sleutels/); await zeg("onzin"); assert.equal(telefoonKopieCheck()!.status, "ok");
});
test("de databases nemen samen hooguit de helft van de ruimte, als dat kan", () => {
  for (const [max, n] of [[1000, 5], [999, 3], [600, 3], [599, 2], [10, 2]]) assert.equal(databases(100, max), n);
});
test("met weinig ruimte blijven de nieuwste database en een oude, en die oude wordt nooit ouder dan een week of vijf", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  const hier = path.join(tmp, "smal"), er = () => fs.readdirSync(path.join(hier, "kopie/db/snapshots")).map((n) => (Number(n.match(/-(\d+)\.snap/)![1]) - begin) / DAG).sort((a, b) => a - b), begin = nu + 100 * DAG;
  const snaps = () => fs.readdirSync(path.join(tmp, "opslag/db/snapshots")), eerst = new Set(snaps());
  const dag = async (d: number) => { await backup(begin + d * DAG); const max = Math.ceil((await vraag("GET", "/api/telefoonkopie/ruimte")).json.basis / 2 * 3.3); assert.equal((await ronde({ map: hier, delen: "-", max, nu: begin + d * DAG })).klaar, true, `dag ${d}`); return er(); };
  for (const [d, blijft] of [[0, [0]], [1, [0, 1]], [2, [0, 2]], [10, [0, 2, 10]], [20, [0, 10, 20]], [34, [0, 20, 34]], [36, [20, 34, 36]], [37, [20, 36, 37]]] as const) assert.deepEqual(await dag(d), blijft, `dag ${d}`);
  for (const n of snaps()) if (!eerst.has(n)) fs.rmSync(path.join(tmp, "opslag/db/snapshots", n)); vergeetLijst();
});
test("zonder cloud open je hem met je herstelsleutel of met de sleutel op je telefoon", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  const snap = path.join(kopie, "db/snapshots", fs.readdirSync(path.join(kopie, "db/snapshots")).sort().at(-1)!), uit = path.join(tmp, "open.sqlite");
  assert.ok(!fs.readFileSync(snap).includes("offerte")); assert.match((await java("open", snap, uit, "db", "te kort")).fout, /8 groepen/); assert.match((await java("open", snap, uit, "db", "a".repeat(64))).fout, /sleutel past niet/);
  const kapot = path.join(tmp, "kapot"); const b = fs.readFileSync(snap);
  fs.writeFileSync(kapot, b.subarray(0, b.length - 20)); assert.match((await java("open", kapot, uit, "db", MASTER)).fout, /niet heel/); fs.writeFileSync(kapot, Buffer.concat([b, Buffer.from("x")])); assert.match((await java("open", kapot, uit, "db", MASTER)).fout, /beschadigd/);
  assert.equal((await java("open", snap, uit, "db", MASTER.match(/.{8}/g)!.join(" ").toUpperCase().replace(/0/g, "O"))).goed, true); const een = fs.readFileSync(uit);
  assert.equal((await java("open", snap, uit, "db", `sleutels:${sleutels.db}:${sleutels.bestanden}`)).goed, true); assert.ok(een.equals(fs.readFileSync(uit)));

  // Precies de vragen van het scherm.
  const V = await vragen(), o = new Database(uit, { readonly: true }), doe = ({ sql, waarden }: { sql: string; waarden: unknown[] }) => o.prepare(sql).all(...waarden) as any[];
  const [n] = doe(V.aantallen()); assert.deepEqual([n.mail, n.agenda, n.contacten, n.taken, n.notities, n.bestanden], [2, 1, 1, 1, 1, 1]);
  assert.deepEqual(doe(V.mails()).map((m) => m.subject).sort(), ["Factuur 100% klaar", "Ideeën voor de offerte"], "niet die van Bram");
  const zoek = (z: string) => doe(V.mails({ zoek: z })).filter((m) => V.past(z, m.subject, m.from_name, m.from_addr)).map((m) => m.subject);
  for (const z of ["ideeen", "IDEEËN offerte", "zoe"]) assert.deepEqual(zoek(z), ["Ideeën voor de offerte"], z); assert.deepEqual(zoek("100%"), ["Factuur 100% klaar"]); assert.deepEqual(zoek("bram"), []);
  const [m] = doe(V.mail(doe(V.mails({ zoek: "factuur" }))[0].id)); assert.match(m.tekst, /Bedankt/); doe(V.bijlagen(m.id)); doe(V.vakken()); assert.equal(doe(V.mappen())[0].aantal, 2);
  const { expand } = await import("../src/calendar/recurrence.js"), van = Date.UTC(2027, 0, 1), tot = Date.UTC(2027, 1, 1); assert.equal(doe(V.afspraken(van, tot)).flatMap((e) => expand(e, van, tot)).length, 4);
  assert.equal(doe(V.contacten())[0].naam, "Zoë de Vries"); assert.match(doe(V.contact("c1"))[0].vcard, /VCARD/); assert.equal(doe(V.taken())[0].titel, "Aangifte"); assert.match(doe(V.notitie(doe(V.notities())[0].id))[0].tekst, /gang/); doe(V.fotos());
  assert.equal(doe(V.bestanden())[0].naam, "Klanten"); assert.equal(doe(V.map(1))[0].naam, "Klanten"); const [c] = doe(V.bestanden({ map: 1 as never })); assert.equal(c.naam, "Contract José.pdf"); assert.equal(doe(V.bestanden({ zoek: "jose" })).length, 1);
  o.close();
  // En een bestand zelf: groter dan één blok.
  assert.equal((await java("open", path.join(kopie, "blobs", c.pad), uit, "bestand", MASTER)).goed, true); assert.equal(fs.statSync(uit).size, c.size); assert.ok(c.size > 1024 * 1024);
});
test("dezelfde kopie is ook op een computer terug te halen", { skip: !JAVA && "zonder de Java-klassen (android/core/test.sh)" }, async () => {
  const { terughalen } = await import("../src/zekerheid/terughalen.js"), r = await terughalen(kopie, path.join(tmp, "terug"), MASTER); assert.equal(r.bestanden.checked, r.bestanden.total);
});
test("uitzetten: de cloud vergeet de telefoon", async () => {
  assert.equal((await vraag("DELETE", `/api/telefoonkopie/${ID}`)).code, 200); assert.equal(telefoonKopieCheck(), null); assert.equal(getSetting("telefoonkopie") || "", "");
  setSetting("telefoonkopie", "kapot"); assert.deepEqual(telefoonKopieen(), []);
});

/** De module van het scherm, met het ene gedeelde bestand dat hij in de app van een vast adres haalt. */
async function vragen() {
  const bron = fs.readFileSync(path.join(root, "android/app/src/main/www/kopie-vragen.js"), "utf8").replace('"/shared/plat.js"', JSON.stringify(path.join(root, "web/shared/plat.js"))), f = path.join(tmp, "kopie-vragen.mjs");
  fs.writeFileSync(f, bron); return import(f);
}
