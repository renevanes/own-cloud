import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-scannen-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "scan.test"; process.env.MAIL_FROM = "owner@scan.test"; process.env.EIGEN_OCR_LANGUAGES = "eng";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { afbeeldingen, drainScans } = await import("../src/bestanden/scannen.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const scan = (naam: string, bladen: [string, Buffer][], map?: number, token = owner) => {
  const b = "grens123";
  return call("POST", `/api/bestanden/scan?naam=${encodeURIComponent(naam)}${map ? `&map=${map}` : ""}`, Buffer.concat([...bladen.flatMap(([veld, d]) => [Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${veld}"; filename="x.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), d, Buffer.from("\r\n")]), Buffer.from(`--${b}--\r\n`)]), token, { "content-type": `multipart/form-data; boundary=${b}` });
};
const brief = (woord: string, w = 1240, h = 1754) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#fff"/><text x="120" y="300" font-size="72" font-family="DejaVu Sans, sans-serif">${woord} 2026</text></svg>`))
  .withExif({ IFD0: { Make: "GeheimeCamera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 5/1 0/1" } }).jpeg({ quality: 90 }).toBuffer();
const rij = (id: number) => db.prepare("SELECT f.*, t.status, t.text, t.pogingen FROM files f LEFT JOIN file_text t ON t.file_id = f.id WHERE f.id = ?").get(id) as any;
const inhoud = async (id: number, token = owner) => (await call("GET", `/api/bestanden/${id}/inhoud/x.pdf`, undefined, token)).rawPayload;
const vind = async (q: string, token = owner) => ok(await call("GET", `/api/zoeken?q=${q}&soort=bestanden`, undefined, token)).groepen[0].items;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false }));
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een scan staat meteen als pdf in de map, en is daarna te vinden op de tekst", async () => {
  const map = ok(await call("POST", "/api/bestanden/map", { naam: "Post" })).id;
  const r = ok(await scan("Brief gemeente é", [["kleur", await brief("INVOICE")], ["grijs", await brief("RECEIPT", 600, 1754)]], map));
  assert.equal(r.naam, "Brief gemeente é.pdf"); assert.equal(r.bladen, 2);
  const eerst = await inhoud(r.id), oud = rij(r.id);
  assert.equal(eerst.subarray(0, 5).toString(), "%PDF-"); assert.equal(eerst.length, oud.size); assert.equal(oud.status, "queued");
  // De verwijstabel klopt: elk object begint waar de tabel zegt.
  const t = eerst.toString("latin1"), tabel = t.slice(Number(/startxref\n(\d+)/.exec(t)![1])).split("\n").slice(3);
  for (let n = 1; n <= 9; n++) assert.ok(t.startsWith(`${n} 0 obj`, Number(tabel[n - 1].slice(0, 10))), `object ${n}`);
  assert.match(t, /DeviceRGB/); assert.match(t, /DeviceGray/); assert.doesNotMatch(t, /GeheimeCamera/, "gegevens van de foto blijven niet in de pdf staan");
  assert.match(t, /MediaBox \[0 0 595\.\d+ 841\.\d+\]/, "A4");
  assert.deepEqual(await vind("invoice"), []);

  await drainScans();
  const nieuw = rij(r.id); assert.equal(nieuw.status, "done"); assert.match(nieuw.text, /INVOICE[\s\S]*RECEIPT/);
  assert.equal(nieuw.name, oud.name); assert.equal(nieuw.parent_id, map); assert.equal(nieuw.updated, oud.updated); assert.notEqual(nieuw.sha256, oud.sha256);
  const pdf = await inhoud(r.id); assert.equal(pdf.length, nieuw.size); assert.match(pdf.toString("latin1"), /Tesseract/); assert.equal(fs.existsSync(path.join(process.env.DATA_DIR!, oud.path)), false, "de versie zonder tekst is opgeruimd");
  const [hit] = await vind("invoice"); assert.equal(hit.id, r.id); assert.match(hit.tekst, /INVOICE/);
  assert.equal((await vind("gemeente%20receipt"))[0].id, r.id, "een woord uit de naam en een uit de tekst");
  assert.equal(ok(await call("GET", "/api/bestanden?q=receipt")).items[0].id, r.id); assert.deepEqual(ok(await call("GET", "/api/bestanden?q=%25")).items, []);
  assert.deepEqual(await vind("invoice", member), [], "een ander vindt hem niet");
});

test("de bladzijden zijn uit onze pdf terug te halen, uit een andere niet", async () => {
  const r = ok(await scan("Los", [["kleur", await brief("ONE")]])), dir = fs.mkdtempSync(path.join(tmp, "uit-")), file = path.join(process.env.DATA_DIR!, rij(r.id).path);
  const [jpg] = afbeeldingen(file, dir), m = await sharp(jpg).metadata();
  assert.deepEqual([m.format, m.width, m.height, m.density], ["jpeg", 1240, 1754, 150]);
  fs.writeFileSync(path.join(dir, "x.pdf"), "%PDF-1.4 %EigenScan [[1,99999]]\n"); assert.throws(() => afbeeldingen(path.join(dir, "x.pdf"), dir));
  ok(await call("DELETE", `/api/bestanden/${r.id}`)); await drainScans(); assert.equal(rij(r.id).status, "queued", "in de prullenbak wacht hij");
  ok(await call("DELETE", `/api/bestanden/${r.id}`)); assert.equal(db.prepare("SELECT COUNT(*) FROM file_text WHERE file_id=?").pluck().get(r.id), 0, "definitief weg, ook de tekst");
});

test("weigert wat geen foto is, te weinig rechten en een server die nog niet bij is", async () => {
  ok(await scan("Kapot", [["kleur", Buffer.from("geen foto")]]), 400); ok(await scan("Leeg", []), 400); ok(await scan("a/b", [["kleur", await brief("X")]]), 400);
  const map = ok(await call("POST", "/api/bestanden/map", { naam: "Gezin" })).id;
  ok(await scan("Stiekem", [["kleur", await brief("X")]], map, member), 404);
  const deel = async (role: string) => { const s = ok(await call("POST", "/api/sharing", { kind: "file", resourceId: map, member: "member", role })); ok(await call("POST", `/api/sharing/${s.id}/respond`, { accept: true }, member)); return s.id; };
  const id = await deel("read"); ok(await scan("Mag niet", [["kleur", await brief("X")]], map, member), 403);
  ok(await call("DELETE", `/api/sharing/${id}`)); await deel("write");
  const r = ok(await scan("Samen", [["kleur", await brief("TOGETHER")]], map, member)); assert.equal(rij(r.id).user_id, 1, "in een gedeelde map van de eigenaar");
  await drainScans(); assert.equal((await vind("together", member))[0].id, r.id); assert.equal((await vind("together"))[0].id, r.id);
  const was = runtime.featureMissing; (runtime as any).featureMissing = (f: string) => f === "scannen-v1";
  try { ok(await scan("Later", [["kleur", await brief("X")]]), 503); } finally { (runtime as any).featureMissing = was; }
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR!, "tmp")).filter((d) => d.startsWith("bestand-")).length, 0, "niets blijft liggen");
});

test("lukt de tekst niet, dan blijft de scan staan en krijg je bericht; intussen vervangen blijft vervangen", async () => {
  const weg = process.env.EIGEN_TESSERACT, r = ok(await scan("Zonder tekst", [["kleur", await brief("NOTHING")]]));
  process.env.EIGEN_TESSERACT = "/bestaat/niet";
  try { await drainScans(); } finally { if (weg === undefined) delete process.env.EIGEN_TESSERACT; else process.env.EIGEN_TESSERACT = weg; }
  assert.equal(rij(r.id).status, "failed"); assert.equal((await inhoud(r.id)).length, rij(r.id).size);
  assert.match((db.prepare("SELECT tekst FROM meldingen WHERE soort='cloud.scan'").pluck().get() as string), /Zonder tekst\.pdf/);

  const v = ok(await scan("Vervangen", [["kleur", await brief("OLDTEXT")]]));
  db.prepare("UPDATE files SET sha256='iets-anders' WHERE id=?").run(v.id);
  await drainScans(); assert.equal(rij(v.id).sha256, "iets-anders"); assert.equal(rij(v.id).status, null);
});
