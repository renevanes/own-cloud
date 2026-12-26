/**
 * Overstappen met een groot archief, zonder dat er iets stil verdwijnt: elk bericht en elke foto uit het archief staat daarna
 * byte voor byte in de cloud, of wordt met naam genoemd. Dezelfde proef met tienduizenden stuks: scripts/proef-groot.ts.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { ZipArchive } from "archiver";
import { plaatje, schrijfMbox, schrijfTakeout, sha } from "./helpers/archief.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "groot-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "groot.test"; process.env.MAIL_FROM = "rene@groot.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainImports } = await import("../src/import/persistent.js");
const { controleerMail, controleerFotos } = await import("./helpers/archief-controle.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const call = async (method: string, url: string, payload?: unknown, headers = {}) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...headers } }); return { status: r.statusCode, json: r.json() }; };
const upload = async (file: string, blok = 1 << 20) => {
  const data = fs.readFileSync(file), r = await call("POST", "/api/import/uploads", { name: path.basename(file), size: data.length }); assert.equal(r.status, 200, JSON.stringify(r.json));
  for (let o = 0; o < data.length; o += blok) { const p = await call("PUT", `/api/import/uploads/${r.json.id}?offset=${o}`, data.subarray(o, o + blok), { "content-type": "application/octet-stream" }); assert.equal(p.status, 200, JSON.stringify(p.json)); }
};
const importeer = async (...files: string[]) => {
  for (const f of files) await upload(f);
  assert.equal((await call("POST", "/api/import/start", {})).status, 200);
  for (;;) { const s = (await call("GET", "/api/import/status")).json; if (!s.running) return s; await new Promise((r) => setTimeout(r, 50)); }
};
const zip = async (name: string, inhoud: Record<string, Buffer | string>, na?: (b: Buffer) => void) => {
  const file = path.join(tmp, name), z = new ZipArchive({ store: true }), out = fs.createWriteStream(file), klaar = once(out, "close");
  z.pipe(out); for (const [n, d] of Object.entries(inhoud)) z.append(d, { name: n, date: new Date(Date.UTC(2026, 11, 1)) }); await z.finalize(); await klaar;
  if (na) { const b = fs.readFileSync(file); na(b); fs.writeFileSync(file, b); }
  return file;
};
const foto = (inhoud: Buffer) => db.prepare("SELECT * FROM photos WHERE sha256=?").get(sha(inhoud)) as Record<string, any> | undefined;
const meta = (at: number, extra = {}) => JSON.stringify({ title: "x", photoTakenTime: { timestamp: String(at / 1000) }, ...extra });
const G = "Takeout/Google Foto's", AT = Date.UTC(2015, 4, 5, 12);

before(async () => { app = await buildApp(); setPassword("groot-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("mailarchief: elk bericht staat erin, ook zonder nummer, met een dubbel nummer of met kapotte opmaak", async () => {
  const file = path.join(tmp, "Alle e-mail.mbox"), { uniek } = await schrijfMbox(file, 1000);
  const s = await importeer(file); assert.equal(s.status, "done", s.error);
  assert.deepEqual(await controleerMail(uniek), []);
  assert.deepEqual([s.progress.mail.added, s.progress.mail.failed], [uniek.size, 0]);
  const nog = await importeer(file); assert.equal(nog.progress.mail.added, 0, "nog eens inlezen geeft geen dubbele mail");
});

test("fotoverzameling over meerdere zips: elke foto met de goede datum, omschrijving, ster en albums", async () => {
  const { zips, fotos } = await schrijfTakeout(tmp, 300, 3);
  const s = await importeer(...zips); assert.equal(s.status, "done", s.error);
  assert.deepEqual(await controleerFotos(fotos), []);
  assert.deepEqual([s.progress.photos.added, s.progress.photos.failed], [fotos.size, 0]);
});

test("bijzondere namen, mappen en soorten blijven niet stil achter", async () => {
  const p = await Promise.all(Array.from({ length: 9 }, (_, i) => plaatje(i, "bijzonder")));
  const s = await importeer(await zip("bijzonder.zip", {
    [`${G}/Feest... 2015/a.jpg`]: p[0], [`${G}/Feest... 2015/a.jpg.json`]: meta(AT), [`${G}/Feest... 2015/metadata.json`]: JSON.stringify({ title: "Feest: 2015?" }),
    [`${G}/Foto's uit 2015/b..jpg`]: p[1], [`${G}/Archief/c.jpg`]: p[2], [`${G}/Archief/c.jpg.json`]: meta(AT),
    [`${G}/Foto's uit 2015/d.jfif`]: p[3], [`${G}/Foto's uit 2015/oud.mpg`]: p[4], [`${G}/Foto's uit 2015/raw.CR2`]: p[5],
    // Bewegende foto: het filmpje heeft geen eigen gegevens, maar hoort bij de foto met dezelfde naam.
    [`${G}/Foto's uit 2015/IMG_9.HEIC`]: p[6], [`${G}/Foto's uit 2015/IMG_9.HEIC.supplemental-metadata.json`]: meta(AT), [`${G}/Foto's uit 2015/IMG_9.MP4`]: p[7],
    [`${G}/Prullenbak/weg.jpg`]: p[8], "Takeout/Drive/werk.docx": "x",
  }));
  assert.equal(s.status, "done", s.error);
  assert.deepEqual(p.map((x) => !!foto(x)), [true, true, true, true, true, true, true, true, false]);
  assert.equal(foto(p[0])!.taken_at, AT); assert.equal(foto(p[7])!.taken_at, AT);
  assert.deepEqual(db.prepare("SELECT a.name FROM albums a JOIN album_photos ap ON ap.album_id=a.id WHERE ap.photo_id=?").pluck().all(foto(p[0])!.id), ["Feest: 2015?"]);
  assert.deepEqual(db.prepare("SELECT COUNT(*) FROM album_photos WHERE photo_id=?").pluck().get(foto(p[2])!.id), 0, "Archief is geen album");
  assert.ok(db.prepare("SELECT 1 FROM files WHERE name='werk.docx'").get(), "een document uit Drive staat in Bestanden");
  assert.match(s.progress.log.join("\n"), /prullenbak/i);
});

test("iets kapots houdt de rest niet tegen en wordt met naam genoemd", async () => {
  const goed = await plaatje(1, "goed"), stuk = await plaatje(1, "stuk"), laatste = await plaatje(2, "goed");
  const agenda = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:groot@x\r\nDTSTART:20260105T100000Z\r\nDTEND:20260105T110000Z\r\nSUMMARY:Grote agenda\r\nDESCRIPTION:${"x".repeat(11e6)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const file = await zip("stuk.zip", { [`${G}/Foto's uit 2016/a.jpg`]: goed, [`${G}/Foto's uit 2016/stuk.jpg`]: stuk, [`${G}/Foto's uit 2016/a.jpg.json`]: `{"title":"${"y".repeat(3e6)}"}`, "Takeout/Agenda/Werk.ics": agenda, [`${G}/Foto's uit 2016/z.jpg`]: laatste },
    (b) => { b[b.indexOf(stuk) + 40] ^= 0xff; });
  const half = path.join(tmp, "half.zip"); fs.writeFileSync(half, fs.readFileSync(file).subarray(0, 5e6));
  const s = await importeer(half, file);
  assert.equal(s.status, "done", s.error); assert.ok(foto(goed)); assert.ok(foto(laatste)); assert.equal(foto(stuk), undefined);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE title='Grote agenda'").get(), "een agenda van meer dan 10 MB gaat mee");
  const mis = s.progress.mislukt.join("\n"); assert.match(mis, /stuk\.jpg/); assert.match(mis, /half\.zip/);
});

test("account vol halverwege: de import wacht, er gaat niets verloren, en met meer ruimte komt de rest alsnog", async () => {
  const file = path.join(tmp, "Later.mbox"), oud = db.prepare("SELECT COUNT(*) FROM messages").pluck().get() as number;
  fs.writeFileSync(file, Array.from({ length: 40 }, (_, i) => `From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <vol-${i}@x>\r\nSubject: vol ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n\r\n${"z".repeat(50_000)}\r\n\r\n`).join(""));
  await upload(file);
  const { storageUsage } = await import("../src/users.js");
  const limiet = (bytes: number | null) => call("PUT", "/api/admin/resources", { bytes, userId: 1 });
  await limiet(storageUsage().get(1)!.total - fs.statSync(file).size + 500_000);
  assert.equal((await call("POST", "/api/import/start", {})).status, 200); await drainImports();
  let s = (await call("GET", "/api/import/status")).json; while (s.running) { await new Promise((r) => setTimeout(r, 50)); s = (await call("GET", "/api/import/status")).json; }
  assert.equal(s.status, "paused"); assert.match(s.error, /vol/); assert.equal((await call("GET", "/api/import/uploads")).json.length, 1, "het archief blijft staan");
  await limiet(null); assert.equal((await call("POST", `/api/import/jobs/${s.id}/resume`, {})).status, 200); await drainImports();
  assert.equal((await call("GET", "/api/import/status")).json.status, "done"); assert.equal(db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), oud + 40);
});
