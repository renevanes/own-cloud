/** Hoe laat een foto gemaakt is (src/photos/opnametijd.ts), en foto's van eerder rechtzetten met een weg terug (src/photos/fototijd.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-fototijd-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { voegFotoToe } = await import("../src/import/photos.js");
const { opnameUit } = await import("../src/photos/opnametijd.js");
const { drainFototijd, fototijdTeDoen } = await import("../src/photos/fototijd.js");
const { bewaar, lees } = await import("../src/meldingen/instellingen.js");
let app: Awaited<ReturnType<typeof buildApp>>, ik: string, zij: string, sanne: number, n = 0;
const call = (method: string, url: string, payload?: unknown, wie = ik) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${wie}` } });
const ok = async (method: string, url: string, payload?: unknown, wie = ik) => { const r = await call(method, url, payload, wie); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body.slice(0, 300)}`); return r.json(); };

const KLOK = "2026:07:01 12:00:00", UTC = (uur: number, min = 0) => Date.UTC(2026, 6, 1, uur, min);
const NEW_YORK = { GPSLatitudeRef: "N", GPSLatitude: "40/1 42/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "74/1 0/1 0/1" };
async function plaatje(ifd2: Record<string, string> = {}, plek?: Record<string, string>) {
  const f = path.join(tmp, `${++n}-x.jpg`);
  await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: n * 5, g: 90, b: 90 } } }).withExif({ IFD0: { Make: "Proef" }, IFD2: ifd2, ...(plek ? { IFD3: plek } : {}) }).jpeg().toFile(f);
  return f;
}
const zet = async (f: string, meta = {}, userId = 1) => (await addPhotoFromFile(f, { filename: path.basename(f), ...meta }, { userId })).id;
const tijd = (id: number) => db.prepare("SELECT taken_at FROM photos WHERE id = ?").pluck().get(id) as number;
/** Zoals een foto er stond voordat dit goed ging. */
const zoalsEerst = (id: number, op = UTC(12)) => { db.prepare("UPDATE photos SET taken_at = ? WHERE id = ?").run(op, id); return id; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ik = createToken();
  sanne = (await ok("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  zij = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de tijdzone in de foto telt, dan de plek, dan die van de eigenaar", async () => {
  const uit = async (ifd2: Record<string, string>, plek?: Record<string, string>, userId = 1) => tijd(await zet(await plaatje(ifd2, plek), {}, userId));
  assert.equal(await uit({ DateTimeOriginal: KLOK }), UTC(10), "zomer in Nederland");
  assert.equal(await uit({ DateTimeOriginal: "2026:01:15 12:00:00" }), Date.UTC(2026, 0, 15, 11), "winter in Nederland");
  assert.equal(await uit({ DateTimeOriginal: KLOK, OffsetTimeOriginal: "+05:30" }, NEW_YORK), UTC(6, 30), "de foto zegt het zelf");
  assert.equal(await uit({ DateTimeOriginal: KLOK, OffsetTimeOriginal: "-04:00" }), UTC(16));
  assert.equal(await uit({ DateTimeOriginal: KLOK }, NEW_YORK), UTC(16), "de plek");
  assert.equal(await uit({ DateTimeOriginal: KLOK, OffsetTimeOriginal: "   :  " }), UTC(10), "een leeg veld telt niet");
  assert.equal(await uit({ DateTimeOriginal: "0000:00:00 00:00:00", DateTimeDigitized: KLOK }), UTC(10), "een lege datum telt niet");
  bewaar(sanne, { ...lees(sanne), tz: "America/New_York" }); assert.equal(await uit({ DateTimeOriginal: KLOK }, undefined, sanne), UTC(16), "ieders eigen tijdzone");
  bewaar(sanne, { ...lees(sanne), tz: "Europe/Amsterdam" });
});

test("rare waarden geven geen fout, en zonder datum telt die van het bestand", async () => {
  const uit = (v: Record<string, unknown>) => opnameUit({ DateTimeOriginal: KLOK, ...v }, "Europe/Amsterdam")?.moment;
  assert.equal(uit({ latitude: 0, longitude: 0 }), UTC(10)); assert.equal(uit({ latitude: 999, longitude: NaN }), UTC(10));
  assert.equal(uit({ OffsetTimeOriginal: "+99:00" }), UTC(10)); assert.equal(uit({ OffsetTimeOriginal: "Z" }), UTC(12)); assert.equal(uit({ OffsetTime: "-04:00" }), UTC(16));
  assert.equal(opnameUit({ DateTimeOriginal: "2026:13:45 12:00:00" }, "Europe/Amsterdam"), undefined); assert.equal(opnameUit(undefined, "Europe/Amsterdam"), undefined);
  const f = await plaatje(); fs.utimesSync(f, UTC(9) / 1000, UTC(9) / 1000); assert.equal(tijd(await zet(f)), UTC(9));
});

test("via de browser: de datum van het bestand verandert niets aan een foto die zelf een datum heeft", async () => {
  const f = await plaatje({ DateTimeOriginal: KLOK }), rand = "x-rand", deel = (naam: string) => `--${rand}\r\nContent-Disposition: form-data; name="${naam}"`;
  const body = Buffer.concat([Buffer.from(`${deel("lastModified")}\r\n\r\n${UTC(20)}\r\n${deel("file")}; filename="web.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), fs.readFileSync(f), Buffer.from(`\r\n--${rand}--\r\n`)]);
  const r = await app.inject({ method: "POST", url: "/api/photos/upload", payload: body, headers: { authorization: `Bearer ${ik}`, "content-type": `multipart/form-data; boundary=${rand}` } });
  assert.equal(tijd(r.json()[0].id), UTC(10));
});

test("Google weet het tijdstip, behalve als het precies de klok van de camera noemt", async () => {
  const google = async (takenAt: number, ifd2: Record<string, string> = { DateTimeOriginal: KLOK }) => tijd((await voegFotoToe(await plaatje(ifd2), { meta: { filename: `g${n}.jpg`, takenAt, google: true }, google: true }, 1)).id);
  assert.equal(await google(UTC(5)), UTC(5)); assert.equal(await google(UTC(12)), UTC(10)); assert.equal(await google(UTC(12), {}), UTC(12));
  assert.equal(await google(UTC(12), { DateTimeOriginal: KLOK, OffsetTimeOriginal: "+00:00" }), UTC(12), "echt in Engeland");
});

test("eerdere foto's: alleen wat verkeerd stond verandert, en iedereen kan het zelf terugdraaien", async () => {
  const f = () => plaatje({ DateTimeOriginal: KLOK });
  const fout = zoalsEerst(await zet(await f(), { filename: "strand.jpg" })), kopie = zoalsEerst(await zet(await plaatje(), { filename: "strand-bewerkt.jpg" })), telefoon = zoalsEerst(await zet(await plaatje({ DateTimeOriginal: KLOK, OffsetTimeOriginal: "+02:00" })));
  const goed = await zet(await f()), import_ = zoalsEerst(await zet(await f()), UTC(3)), zelf = zoalsEerst(await zet(await f())), later = zoalsEerst(await zet(await f())), vanSanne = zoalsEerst(await zet(await f(), {}, sanne)), weg = zoalsEerst(await zet(await f()));
  await ok("PATCH", `/api/photos/${zelf}`, { taken_at: UTC(8) });
  const pad = db.prepare("SELECT path FROM photos WHERE id = ?").pluck().get(weg) as string; fs.rmSync(path.join(process.env.DATA_DIR!, pad));
  setSetting("fototijd", ""); assert.ok(fototijdTeDoen()! >= 9); assert.ok((await ok("GET", "/api/photos/tijd")).nog >= 8);

  await drainFototijd(); assert.equal(await drainFototijd(), 0, "een foto die er even niet is: straks opnieuw"); assert.ok(fototijdTeDoen());
  for (let i = 1; i < 8; i++) await drainFototijd(8000, Date.now() + i * 11 * 60_000);
  assert.equal(fototijdTeDoen(), null, "en na een uur verder"); assert.equal(JSON.parse(getSetting("fototijd")!).bij, JSON.parse(getSetting("fototijd")!).tot);
  assert.deepEqual([fout, kopie, telefoon, goed, import_, zelf, later, vanSanne, weg].map(tijd), [UTC(10), UTC(10), UTC(10), UTC(10), UTC(3), UTC(8), UTC(10), UTC(10), UTC(12)]);

  const s = await ok("GET", "/api/photos/tijd"); assert.deepEqual([s.aantal, s.nog, s.oud, s.zone], [4, 0, false, "Europe/Amsterdam"]); assert.equal(s.voorbeelden.length, 2); assert.deepEqual([s.voorbeelden[0].was, s.voorbeelden[0].werd], [UTC(12), UTC(10)]);
  // Een datum die je daarna zelf kiest is van jou: die gaat niet mee terug.
  await ok("PATCH", `/api/photos/${later}`, { taken_at: UTC(7) });
  assert.equal((await ok("PUT", "/api/photos/tijd", { oud: true })).oud, true); assert.deepEqual([fout, kopie, telefoon, goed, later, vanSanne].map(tijd), [UTC(12), UTC(12), UTC(12), UTC(10), UTC(7), UTC(10)]);
  assert.equal((await ok("GET", "/api/photos/tijd", undefined, zij)).aantal, 1); assert.equal((await ok("GET", "/api/photos/tijd", undefined, zij)).oud, false);
  assert.equal((await ok("PUT", "/api/photos/tijd", { oud: false })).oud, false); assert.deepEqual([fout, kopie, telefoon, later].map(tijd), [UTC(10), UTC(10), UTC(10), UTC(7)]);
  assert.equal((await call("PUT", "/api/photos/tijd", {})).statusCode, 400);
});

test("wie de oude tijden terug wilde, houdt die ook bij wat daarna wordt nagekeken", async () => {
  await ok("PUT", "/api/photos/tijd", { oud: true }, zij); const id = zoalsEerst(await zet(await plaatje({ DateTimeOriginal: KLOK }), {}, sanne));
  setSetting("fototijd", JSON.stringify({ bij: id - 1, tot: id })); assert.equal(await drainFototijd(8000, Date.now() + 24 * 36e5), 1);
  assert.equal(tijd(id), UTC(12)); await ok("PUT", "/api/photos/tijd", { oud: false }, zij); assert.equal(tijd(id), UTC(10));
  assert.equal((await ok("GET", "/api/achtergrond")).taken.some((t: any) => t.id === "fototijd"), false, "klaar: niet meer op het scherm");
});
