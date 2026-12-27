/** De app leest Google Takeout op de telefoon en stuurt mee wat Google van elke foto weet (TakeoutRun.java); de cloud bewaart dat, ook bij foto's die er al stonden. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-takeout-telefoon-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, ik: string, n = 0;
const KLOK = "2026:07:01 12:00:00", UTC = (uur: number) => Date.UTC(2026, 6, 1, uur);
const plaatje = (exif = true) => { const p = sharp({ create: { width: 60, height: 40, channels: 3, background: { r: ++n * 5, g: 90, b: 90 } } }); return (exif ? p.withExif({ IFD2: { DateTimeOriginal: KLOK } }) : p).jpeg().toBuffer(); };
/** Zoals CloudPhotos.multipartHead: eerst de velden, dan het bestand. */
async function stuur(velden: Record<string, string>, ...fotos: [string, Buffer][]) {
  const rand = "----eigen-proef", deel = (naam: string, rest: string) => Buffer.from(`--${rand}\r\nContent-Disposition: form-data; name="${naam}"${rest}`);
  const body = Buffer.concat([...Object.entries({ lastModified: String(UTC(20)), ...velden }).map(([k, v]) => deel(k, `\r\n\r\n${v}\r\n`)),
    ...fotos.flatMap(([naam, data]) => [deel("file", `; filename="${naam}"\r\nContent-Type: image/jpeg\r\n\r\n`), data, Buffer.from("\r\n")]), Buffer.from(`--${rand}--\r\n`)]);
  const r = await app.inject({ method: "POST", url: "/api/photos/upload", payload: body, headers: { authorization: `Bearer ${ik}`, "content-type": `multipart/form-data; boundary=${rand}` } });
  assert.equal(r.statusCode, 200, r.body); return r.json() as { id: number; duplicate: boolean; error?: string }[];
}
const foto = (id: number) => db.prepare("SELECT taken_at, lat, lon, description, is_favorite FROM photos WHERE id = ?").get(id) as { taken_at: number; lat: number | null; lon: number | null; description: string | null; is_favorite: number };
const albums = (id: number) => db.prepare("SELECT a.name FROM albums a JOIN album_photos p ON p.album_id = a.id WHERE p.photo_id = ? ORDER BY a.name").pluck().all(id);
const GOOGLE = { takenAt: String(UTC(5)), lat: "41.9", lon: "12.5", description: "Zon, zee\nen strand", favorite: "1", album: "Vakantie Italië" };
const ALLES = { taken_at: UTC(5), lat: 41.9, lon: 12.5, description: "Zon, zee\nen strand", is_favorite: 1 }, KAAL = { taken_at: UTC(10), lat: null, lon: null, description: null, is_favorite: 0 };

before(async () => { app = await buildApp(); setPassword("long-test-password"); ik = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een foto uit Takeout houdt plek, omschrijving, favoriet, album en tijd", async () => {
  const kan = (await app.inject({ url: "/api/capabilities", headers: { authorization: `Bearer ${ik}` } })).json().features; assert.ok(kan.includes("photo-upload-meta"), "de app vraagt dit eerst");
  const [r] = await stuur(GOOGLE, ["a.jpg", await plaatje()]); assert.equal(r.duplicate, false);
  assert.deepEqual(foto(r.id), ALLES); assert.deepEqual(albums(r.id), ["Vakantie Italië"]);
});

test("wat eerder kaal binnenkwam krijgt bij opnieuw importeren alles alsnog", async () => {
  const a = await plaatje(), b = await plaatje(false), [r] = await stuur({}, ["a.jpg", a]), [zonder] = await stuur({}, ["b.jpg", b]);
  assert.deepEqual(foto(r.id), KAAL); assert.deepEqual(foto(zonder.id), { ...KAAL, taken_at: UTC(20) });
  const [nog] = await stuur(GOOGLE, ["a.jpg", a]); assert.deepEqual([nog.id, nog.duplicate], [r.id, true]);
  assert.deepEqual(foto(r.id), ALLES); assert.deepEqual(albums(r.id), ["Vakantie Italië"]);
  await stuur(GOOGLE, ["b.jpg", b]); assert.deepEqual(foto(zonder.id), ALLES);
  await stuur({ album: "Zomer" }, ["a.jpg", a]); assert.deepEqual(foto(r.id), ALLES); assert.deepEqual(albums(r.id), ["Vakantie Italië", "Zomer"], "dezelfde foto uit een tweede album");
});

test("wat je zelf koos blijft staan, en Google herhaalt soms alleen de klok van de camera", async () => {
  const a = await plaatje(), [r] = await stuur({}, ["a.jpg", a]);
  const p = await app.inject({ method: "PATCH", url: `/api/photos/${r.id}`, payload: { description: "Van mij", taken_at: UTC(8) }, headers: { authorization: `Bearer ${ik}` } }); assert.equal(p.statusCode, 200, p.body);
  await stuur(GOOGLE, ["a.jpg", a]); assert.deepEqual(foto(r.id), { ...ALLES, description: "Van mij", taken_at: UTC(8) });
  const b = await plaatje(), [k] = await stuur({}, ["b.jpg", b]); await stuur({ takenAt: String(UTC(12)) }, ["b.jpg", b]); assert.equal(foto(k.id).taken_at, UTC(10));
  await stuur({ takenAt: String(UTC(12)), lat: "40.7", lon: "-74" }, ["b.jpg", b]); assert.equal(foto(k.id).taken_at, UTC(16), "nu weten we dat het New York was");
});

test("onzin telt niet, en gegevens van de ene foto komen niet bij de andere", async () => {
  const [r] = await stuur({ takenAt: "gisteren", lat: "999", lon: "12", description: "", favorite: "nee", album: "  " }, ["a.jpg", await plaatje()]); assert.deepEqual(foto(r.id), KAAL); assert.deepEqual(albums(r.id), []);
  const [t] = await stuur({ takenAt: String(Date.now() + 9 * 864e5), lat: "0", lon: "0" }, ["b.jpg", await plaatje()]); assert.deepEqual(foto(t.id), KAAL);
  const [een, twee] = await stuur(GOOGLE, ["c.jpg", await plaatje()], ["d.jpg", await plaatje()]); assert.deepEqual(foto(een.id), ALLES); assert.deepEqual(foto(twee.id), KAAL); assert.deepEqual(albums(twee.id), []);
});
