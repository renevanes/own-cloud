/** Een album delen met iemand in een andere cloud (src/verbonden/fotos.ts en albums.ts): Rene hier, Anna in een tweede, echte Eigen Cloud. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import exifr from "exifr";
import sharp from "sharp";
import { tweedeCloud, type Cloud } from "./helpers/tweede-cloud.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verbonden-albums-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "rene.test", MAIL_FROM: "rene@rene.test", SESSION_SECRET: "geheim-van-rene" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js"), { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { werkMensBij } = await import("../src/verbonden/ronde.js"), { toegangTot } = await import("../src/verbonden/slot.js"), { bijSchaduw } = await import("../src/verbonden/schaduw.js"), { addPhotoFromFile } = await import("../src/photos/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", adres = "", anna: Cloud, lid = "", album = 0, deling = "", bij = "";
const doe = async (method: string, url: string, body?: unknown, code = 200): Promise<any> => { const r = await fetch(adres + url, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text(); assert.equal(r.status, code, `${method} ${url}: ${t.slice(0, 300)}`); return t ? JSON.parse(t) : null; };
const samen = async () => { for (let i = 0; i < 2; i++) { for (const id of db.prepare("SELECT id FROM verbonden_mensen").pluck().all() as string[]) await werkMensBij(id); await anna.bij(); } };
const haal = async (waar: string, sleutel: string, pad: string, kop: Record<string, string> = {}, o: RequestInit = {}) => { const r = await fetch(waar + pad, { ...o, headers: { authorization: `Bearer ${sleutel}`, ...kop } }); return { status: r.status, soort: r.headers.get("content-type"), kop: r.headers, data: Buffer.from(await r.arrayBuffer()) }; };
const bijAnna = (pad: string) => haal(anna.adres, anna.token, pad);
let nr = 0;
/** Een foto met een plaats erin. */
const plaatje = async (naam: string) => { const f = path.join(tmp, naam); await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 20 * ++nr, g: 90, b: 60 } } }).withExif({ IFD0: { Make: "Proef" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 5/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "4/1 19/1 0/1" } }).jpeg().toFile(f); return f; };
const foto = async (naam: string, dag: number, userId = 1) => (await addPhotoFromFile(await plaatje(naam), { filename: naam, takenAt: Date.UTC(2026, 6, dag) }, { userId })).id;
const albums = async () => (await anna.doe("GET", "/api/verbonden/albums")) as { id: string; name: string; ownerName: string; role: string; count: number; cover_id: string | null }[];
const fotos = async (vraag = "") => (await anna.doe("GET", `/api/verbonden/albums/${bij}/fotos${vraag}`)) as { id: string; filename: string; taken_at: number; lat: null; van: string; is_video: number }[];
const ids: number[] = []; let vanSanne = 0;

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await app.listen({ port: 0, host: "127.0.0.1" }); adres = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; anna = await tweedeCloud("Anna");
  await anna.doe("POST", "/api/verbonden", { link: (await doe("POST", "/api/verbonden/link")).url }); lid = (await doe("GET", "/api/verbonden")).mensen[0].lid;
  for (const d of [1, 2, 3]) ids.push(await foto(`Dag ${d}.jpg`, d)); await foto("Geheim.jpg", 9);
  album = (await doe("POST", "/api/albums", { name: "Zomer" })).id; await doe("POST", `/api/albums/${album}/photos`, { photo_ids: ids });
  // Een huisgenoot zette er ook een foto in; die is niet van Rene.
  await doe("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }); const sanne = db.prepare("SELECT id FROM users WHERE name = 'Sanne'").get() as { id: number }; vanSanne = await foto("Van Sanne.jpg", 4, sanne.id); db.prepare("INSERT INTO album_photos (album_id, photo_id) VALUES (?,?)").run(album, vanSanne);
});
after(async () => { lokaalVoorTests(false); await anna?.stop(); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een album om te bekijken: pas na ja, alleen eigen foto's, en zonder de plaats", async () => {
  deling = (await doe("POST", "/api/sharing", { kind: "album", resourceId: album, member: lid, role: "read" })).id; await samen();
  assert.deepEqual(await albums(), []); const [u] = await anna.doe("GET", "/api/sharing"); assert.deepEqual([u.name, u.kind, u.status], ["Zomer", "album", "invited"]);
  await anna.doe("POST", `/api/sharing/${u.id}/respond`, { accept: true }); await samen();
  const [a] = await albums(); assert.deepEqual([a.name, a.ownerName, a.role, a.count], ["Zomer", "Rene", "read", 3]); bij = a.id;
  const l = await fotos(); assert.deepEqual(l.map((f) => f.filename), ["Dag 3.jpg", "Dag 2.jpg", "Dag 1.jpg"]); assert.deepEqual([l[0].lat, l[0].van, l[0].taken_at], [null, "Rene", Date.UTC(2026, 6, 3)]); assert.equal(a.cover_id, l[0].id);
  // Per bladzijde, en alleen films.
  const een = await fotos("?limit=2"); assert.deepEqual((await fotos(`?limit=2&before=${een[1].taken_at}&beforeId=${een[1].id}`)).map((f) => f.filename), ["Dag 1.jpg"]); assert.deepEqual(await fotos("?videos=1"), []);
  // De foto zelf, langs de gewone adressen; het origineel met de plaats erin komt er niet uit.
  const klein = await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`), groot = await bijAnna(`/api/verbonden/fotos/${l[0].id}/beeld`), vol = await bijAnna(`/api/verbonden/fotos/${l[0].id}/download?naam=Dag%203.jpg`);
  assert.deepEqual([klein.status, klein.soort, groot.status, groot.soort, vol.status, vol.soort], [200, "image/webp", 200, "image/webp", 200, "image/jpeg"]); assert.match(vol.kop.get("content-disposition")!, /Dag%203\.jpg/);
  assert.equal((await sharp(vol.data).metadata()).width, 900); assert.ok((await exifr.gps(path.join(tmp, "Dag 3.jpg")))?.latitude); assert.equal(await exifr.gps(vol.data).catch(() => undefined), undefined);
  assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/original`)).status, 404); assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM photos"))[0].n, 0, "bij Anna staat geen kopie");
  // Alleen kijken is alleen kijken.
  await anna.doe("DELETE", `/api/verbonden/fotos/${l[0].id}`, undefined, 403); await anna.doe("POST", `/api/verbonden/albums/${bij}/fotos`, { photo_ids: [1] }, 403);
});

test("met de sleutel van dit album kom je nergens anders bij", async () => {
  const d = db.prepare("SELECT * FROM resource_shares WHERE id = ?").get(deling) as { id: string; kind: string; member_id: number }, { pad, sleutel } = toegangTot(bijSchaduw(d.member_id)!, d), buiten = db.prepare("SELECT id FROM photos WHERE filename = 'Geheim.jpg'").pluck().get();
  const vraag = (p: string, s = sleutel, o?: RequestInit) => haal(adres, s, p, {}, o).then((r) => r.status);
  assert.equal(await vraag(`${pad}lijst`), 200); assert.equal(await vraag(`${pad}${ids[0]}/klein`), 200);
  assert.equal(await vraag(`${pad}${buiten}/vol`), 404); assert.equal(await vraag(`${pad}${vanSanne}/klein`), 404); assert.equal(await vraag(`${pad}${ids[0]}/origineel`), 404);
  assert.equal(await vraag(`${pad}lijst`, "x".repeat(64)), 401); assert.equal(await vraag(`${pad}lijst`, sleutel.slice(0, 63) + (sleutel.endsWith("a") ? "b" : "a")), 404); assert.equal(await vraag(`/ocm/foto/${crypto.randomUUID()}/lijst`), 404);
  assert.equal(await vraag("/ocm/dav/"), 404, "past niet op bestanden"); assert.equal(await vraag("/api/photos"), 401); assert.equal(await vraag(`${pad.slice(0, -1)}?naam=x.jpg&tijd=1`, sleutel, { method: "PUT", body: "x" }), 403); assert.equal(await vraag(`${pad}${ids[0]}`, sleutel, { method: "DELETE" }), 403);
});

test("wat er verandert zie je meteen, en bewaren maakt een eigen kopie", async () => {
  await doe("PATCH", `/api/photos/${ids[1]}`, { description: "Op het strand" }); await doe("DELETE", `/api/photos/${ids[0]}`); const l = await fotos(); assert.deepEqual(l.map((f) => f.filename), ["Dag 3.jpg", "Dag 2.jpg"]);
  await samen(); assert.equal((await albums())[0].count, 2); await doe("PATCH", `/api/albums/${album}`, { name: "Zomer 2026" }); await samen(); assert.equal((await albums())[0].name, "Zomer 2026");
  const r = await anna.doe("POST", `/api/verbonden/fotos/${l[1].id}/bewaar`, { tijd: l[1].taken_at, naam: l[1].filename, tekst: "Op het strand" }); assert.equal(r.dubbel, false);
  assert.deepEqual(await anna.sql("SELECT filename, taken_at, description FROM photos"), [{ filename: "Dag 2.jpg", taken_at: Date.UTC(2026, 6, 2), description: "Op het strand" }]);
  assert.equal((await anna.doe("POST", `/api/verbonden/fotos/${l[1].id}/bewaar`, { tijd: l[1].taken_at, naam: l[1].filename })).dubbel, true);
});

test("samen: Anna zet er een foto in en haalt er een uit", async () => {
  deling = (await doe("POST", "/api/sharing", { kind: "album", resourceId: album, member: lid, role: "write" })).id; await samen(); assert.equal((await albums())[0].role, "write");
  const f = new FormData(); f.append("file", new Blob([new Uint8Array(fs.readFileSync(await plaatje("Van Anna.jpg")))]), "Van Anna.jpg"); const [op] = await (await fetch(`${anna.adres}/api/photos/upload`, { method: "POST", headers: { authorization: `Bearer ${anna.token}` }, body: f })).json() as { id: number }[];
  assert.deepEqual((await anna.doe("POST", `/api/verbonden/albums/${bij}/fotos`, { photo_ids: [op.id] })).nieuw, [op.id]);
  const hier = db.prepare("SELECT p.id, p.user_id, p.path, p.lat FROM photos p JOIN album_photos ap ON ap.photo_id = p.id WHERE ap.album_id = ? AND p.filename = 'Van Anna.jpg'").get(album) as { id: number; user_id: number; path: string; lat: number | null };
  assert.deepEqual([hier.user_id, hier.lat], [1, null], "de foto komt bij Rene, zonder de plaats"); assert.equal(await exifr.gps(path.join(tmp, hier.path)).catch(() => undefined), undefined);
  const l = await fotos(); assert.ok(l.some((x) => x.filename === "Van Anna.jpg")); await anna.doe("DELETE", `/api/verbonden/fotos/${l.find((x) => x.filename === "Dag 3.jpg")!.id}`);
  assert.deepEqual((await fotos()).map((x) => x.filename).sort(), ["Dag 2.jpg", "Van Anna.jpg"]); assert.equal(db.prepare("SELECT deleted_at FROM photos WHERE id = ?").pluck().get(ids[2]), null, "bij Rene blijft de foto zelf staan");
  // Iets wat geen foto is komt er niet in.
  const d = db.prepare("SELECT * FROM resource_shares WHERE id = ?").get(deling) as { id: string; kind: string; member_id: number }, { pad, sleutel } = toegangTot(bijSchaduw(d.member_id)!, d); assert.equal((await haal(adres, sleutel, `${pad.slice(0, -1)}?naam=x.html&tijd=1`, {}, { method: "PUT", body: "<script>" })).status, 415);
});

test("intrekken werkt meteen, en uitzetten ook", async () => {
  const l = await fotos(); assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`)).status, 200);
  await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "verplicht", waarde: false }); assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`)).status, 424);
  await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "vrij" }); assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`)).status, 200);
  await anna.doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "verplicht", waarde: false }); assert.deepEqual(await albums(), []); assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`)).status, 404); await anna.doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "vrij" }); assert.equal((await albums()).length, 1);
  await doe("DELETE", `/api/sharing/${deling}`); assert.equal((await bijAnna(`/api/verbonden/fotos/${l[0].id}/thumb`)).status, 404); await samen(); assert.deepEqual(await albums(), []); assert.deepEqual(await anna.sql("SELECT id FROM koppelingen"), []);
  assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM photos"))[0].n, 2, "wat Anna zelf bewaarde blijft");
});
