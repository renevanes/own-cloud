/** Opslag (src/opslag): de verdeling klopt, opruimen wist alleen wat weg mag, en dubbele bestanden houden één exemplaar. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-opslag-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "opslag.test";
process.env.MAIL_FROM = "owner@opslag.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { storageUsage } = await import("../src/users.js");
const { schijf, wisResten } = await import("../src/opslag/schijf.js");
const sharp = (await import("sharp")).default;
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string;
const data = (...p: string[]) => path.join(process.env.DATA_DIR!, ...p);
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const upload = async (naam: string, inhoud: string, map?: number, token = owner) => ok(await call("POST", `/api/bestanden/upload${map ? `?map=${map}` : ""}`, `--g\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\n\r\n${inhoud}\r\n--g--\r\n`, token, { "content-type": "multipart/form-data; boundary=g" }))[0].id as number;
const mail = (onderwerp: string, folder: "inbox" | "trash" | "spam", bijlage: string, userId = 1) => storeRawMessage(Buffer.from([`From: a@b.test`, "To: owner@opslag.test", `Subject: ${onderwerp}`, `Message-ID: <${onderwerp}-${userId}@b.test>`, "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=x", "", "--x", "", "hallo", "--x", "Content-Type: application/pdf", `Content-Disposition: attachment; filename="${onderwerp}.pdf"`, "", bijlage, "--x--", ""].join("\r\n")), { folder, userId });
const paden = (id: number | null) => [db.prepare("SELECT raw_path FROM messages WHERE id=?").pluck().get(id) as string, ...(db.prepare("SELECT path FROM attachments WHERE message_id=?").pluck().all(id) as string[])];
const oud = (f: string) => { const t = Date.now() / 1000 - 3 * 86400; fs.utimesSync(f, t, t); };
const opruimen = async (id: string, token = owner) => ok(await call("GET", "/api/opslag?vers=1", undefined, token)).opruimen.find((o: any) => o.id === id);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  const id = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
  await mail("van-sanne", "trash", "S".repeat(4000), id);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de verdeling per persoon is samen precies wat voor de limiet telt, en de server telt op tot wat in gebruik is", async () => {
  await mail("rekening", "inbox", "A".repeat(150_000)); await mail("weg", "trash", "B".repeat(7000)); await mail("reclame", "spam", "C".repeat(5000));
  await upload("verslag.txt", "D".repeat(6000));
  const jpg = path.join(tmp, "a.jpg"); await sharp({ create: { width: 300, height: 200, channels: 3, background: "#c33" } }).jpeg().toFile(jpg); await addPhotoFromFile(jpg);
  const o = ok(await call("GET", "/api/opslag"));
  assert.equal(o.delen.reduce((n: number, d: any) => n + d.bytes, 0), storageUsage().get(1)!.total); assert.equal(o.telt, storageUsage().get(1)!.total);
  assert.deepEqual(o.delen.map((d: any) => d.id).sort(), ["bestanden", "fotos", "mail", "weg"]);
  assert.equal(o.schijf.delen.reduce((n: number, d: any) => n + d.bytes, 0), o.schijf.gebruikt);
  for (const id of ["app", "database", "mail", "fotos", "bestanden"]) assert.ok(o.schijf.delen.some((d: any) => d.id === id && d.bytes > 0), id);
  assert.deepEqual(o.mensen.map((m: any) => m.naam).sort().at(-1), "Sanne");
  const s = ok(await call("GET", "/api/opslag", undefined, sanne)); assert.equal(s.schijf, undefined); assert.equal(s.mensen, undefined);
  const g = ok(await call("GET", "/api/opslag/groot")).items; assert.equal(g[0].naam, "rekening"); assert.ok(!g.some((x: any) => ["weg", "reclame", "van-sanne"].includes(x.naam)));
});

test("een prullenbak legen wist ook de bestanden, maar niets van een ander en niets wat nog gebruikt wordt", async () => {
  const inbox = await mail("blijft", "inbox", "Z".repeat(3000)), weg = await mail("gaat", "trash", "Z".repeat(3000)); // zelfde bijlage
  const [eigen, bijlage] = paden(weg); assert.equal(bijlage, paden(inbox)[1]);
  const vanSanne = db.prepare("SELECT raw_path FROM messages WHERE user_id != 1").pluck().get() as string;
  assert.ok((await opruimen("mailprullenbak")).aantal >= 2);
  ok(await call("POST", "/api/opslag/opruimen", { wat: "mailprullenbak" }));
  assert.equal((await opruimen("mailprullenbak")).aantal, 0); assert.equal((await opruimen("spam")).aantal, 1, "spam is een aparte knop");
  assert.equal(fs.existsSync(data(eigen)), false); assert.ok(fs.existsSync(data(bijlage))); assert.ok(fs.existsSync(data(vanSanne)));
  assert.equal((await opruimen("mailprullenbak", sanne)).aantal, 1);
  const foto = db.prepare("SELECT id, path, thumb_path FROM photos").get() as any; ok(await call("DELETE", `/api/photos/${foto.id}`));
  ok(await call("POST", "/api/opslag/opruimen", { wat: "fotoprullenbak" }));
  assert.equal(fs.existsSync(data(foto.path)), false); assert.equal(fs.existsSync(data(foto.thumb_path)), false);
  // Ook het gewone verwijderen uit de prullenbak laat niets meer achter.
  const los = await mail("los", "trash", "L".repeat(2000)), p = paden(los); ok(await call("DELETE", `/api/mail/messages/${los}`)); for (const f of p) assert.equal(fs.existsSync(data(f)), false);
});

test("resten: alleen wat nergens meer bij hoort, ouder dan een dag, met een naam die de cloud zelf gaf", async () => {
  const zet = (rel: string, ouder = true) => { fs.mkdirSync(path.dirname(data(rel)), { recursive: true }); fs.writeFileSync(data(rel), "x".repeat(5000)); if (ouder) oud(data(rel)); return rel; };
  const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex"), a = sha("a"), b = sha("b"), c = sha("c");
  const rest = zet(`mail/raw/${a.slice(0, 2)}/${a}.eml`), wacht = zet(`files/${b.slice(0, 2)}/${b}`), nieuw = zet(`files/${c.slice(0, 2)}/${c}`, false), vreemd = zet("files/xx/iets-anders");
  const later = Date.now() + 2 * 864e5; // de ctime is niet terug te zetten; kijk daarom vanuit overmorgen
  db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER NOT NULL)"); db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(wacht);
  const gebruikt = (db.prepare("SELECT raw_path FROM messages UNION SELECT path FROM attachments UNION SELECT path FROM files").pluck().all() as string[]);
  assert.equal(await wisResten(), 0, "nog geen dag oud"); assert.ok(fs.existsSync(data(rest)));
  assert.ok(await wisResten(later) > 0);
  assert.equal(fs.existsSync(data(rest)), false); for (const f of [wacht, vreemd, ...gebruikt]) assert.ok(fs.existsSync(data(f)), f);
  assert.equal(fs.existsSync(data(nieuw)), false, "over twee dagen is dit ook een rest");
  ok(await call("POST", "/api/opslag/opruimen", { wat: "resten" }, sanne), 403); ok(await call("POST", "/api/opslag/opruimen", { wat: "oud" }, sanne), 403);
});

test("resten: ook een bestand dat half is blijven liggen, maar niet wat nog bezig is of van iets anders is", async () => {
  const sha = crypto.createHash("sha256").update("half").digest("hex"), kop = sha.slice(0, 2), later = Date.now() + 2 * 864e5;
  const zet = (rel: string) => { fs.mkdirSync(path.dirname(data(rel)), { recursive: true }); fs.writeFileSync(data(rel), "x".repeat(5000)); return rel; };
  // Zo heten ze bij het ophalen en uitpakken, bij het inpakken en bij het samenvoegen van dubbele inhoud (service/bestanden.ts en ingepakt.ts).
  const half = [`mail/raw/${kop}/${sha}.eml.0a1b2c3d.part`, `photos/originals/${kop}/${sha}.jpg.0a1b2c3d.part`, `files/${kop}/${sha}.0a1b2c3d.part`, `mail/raw/${kop}/${sha}.eml.gz.part`, `files/${kop}/${sha}.koppel.part`].map(zet);
  const blijft = ["import/1/een-lading.part", `files/${kop}/iets-anders.part`].map(zet);
  assert.equal(await wisResten(), 0, "nog geen dag oud: misschien wordt er nog aan gewerkt"); for (const f of half) assert.ok(fs.existsSync(data(f)), f);
  assert.ok(await wisResten(later) >= half.length * 5000);
  for (const f of half) assert.equal(fs.existsSync(data(f)), false, f);
  for (const f of blijft) { assert.ok(fs.existsSync(data(f)), f); fs.rmSync(data(f)); }
});

test("dubbele bestanden: het gedeelde of oudste exemplaar blijft, de rest ligt in de prullenbak", async () => {
  const map = ok(await call("POST", "/api/bestanden/map", { naam: "Kopie" })).id, een = await upload("plan.txt", "P".repeat(3000)), twee = await upload("plan-2.txt", "P".repeat(3000), map), drie = await upload("plan-3.txt", "P".repeat(3000));
  await upload("plan.txt", "P".repeat(3000), undefined, sanne);
  let d = ok(await call("GET", "/api/opslag/dubbel")).groepen; assert.equal(d.length, 1); assert.equal(d[0].houd.naam, "plan.txt"); assert.equal(d[0].bytes, 6000);
  assert.deepEqual(ok(await call("GET", "/api/opslag/dubbel", undefined, sanne)).groepen, []);
  db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('s','file',?,1,2,'read','accepted',1)").run(twee);
  const r = ok(await call("POST", "/api/opslag/dubbel", { sha256: d[0].sha256 })); assert.equal(r.aantal, 2);
  const weg = (id: number) => db.prepare("SELECT deleted_at IS NOT NULL FROM files WHERE id=?").pluck().get(id); assert.deepEqual([een, twee, drie].map(weg), [1, 0, 1]);
  d = ok(await call("GET", "/api/opslag/dubbel")).groepen; assert.deepEqual(d, []);
});

test("één inhoud onder twee namen telt één keer op de schijf", async () => {
  const f = db.prepare("SELECT path FROM files WHERE deleted_at IS NULL AND is_folder = 0 AND user_id = 1").pluck().get() as string, voor = (await schijf(true)).delen.find((x) => x.id === "tijdelijk")?.bytes ?? 0;
  const tel = (s: Awaited<ReturnType<typeof schijf>>) => s.delen.filter((x) => ["bestanden", "tijdelijk"].includes(x.id)).reduce((n, x) => n + x.bytes, 0), eerst = tel(await schijf(true));
  fs.mkdirSync(data("tmp"), { recursive: true }); fs.linkSync(data(f), data("tmp", "zelfde")); assert.equal(tel(await schijf(true)), eerst); assert.ok(voor >= 0);
});

test("veel mail en foto's: de database wordt in stukjes gelezen, en wat nog gebruikt wordt is geen rest", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 864e5 });
  const resten = async () => (await schijf(true)).delen.find((d) => d.id === "resten")?.aantal ?? 0, films = async () => (await schijf(true)).delen.find((d) => d.id === "videos")?.aantal ?? 0, r0 = await resten(), f0 = await films();
  const naam = (soort: string, i: number) => { const h = crypto.createHash("sha256").update(`${soort}${i}`).digest("hex"); return soort !== "film" ? `mail/raw/${h.slice(0, 2)}/${h}.eml` : `photos/originals/${h.slice(0, 2)}/${h}.mp4`; };
  const mailtje = db.prepare("INSERT INTO messages (message_id, to_addrs, date, raw_path, size, user_id) VALUES (?, '[]', 1, ?, ?, 1)"), film = db.prepare("INSERT INTO photos (sha256, filename, mime, size, taken_at, path, is_video, added, user_id) VALUES (?, 'f.mp4', 'video/mp4', 1, 1, ?, 1, 1, 1)");
  // Even grote mail, en oude mail zonder grootte: ook dan mag er op de rand van een stukje niets overgeslagen worden.
  db.transaction(() => { for (let i = 0; i < 9000; i++) mailtje.run(`veel-${i}`, naam("mail", i), i < 4500 ? 5000 : null); for (let i = 0; i < 4100; i++) film.run(`veel-${i}`, naam("film", i)); })();
  const op = (soort: string, n: number) => { for (let i = 0; i < n; i += 25) { const f = data(naam(soort, i)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); } return Math.ceil(n / 25); };
  op("mail", 9000); const nieuw = op("film", 4100), los = op("mail-weg", 50);
  assert.equal(await resten(), r0 + los); assert.equal(await films(), f0 + nieuw);
});
