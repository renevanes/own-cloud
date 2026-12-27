/** Foto's: op schermformaat, HEIC, bewerken met behoud van het origineel, en een album delen met een link. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import exifr from "exifr";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-fotos-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { herstelMinis, netRecept, veeg } = await import("../src/photos/beeld.js");
const { setLinks } = await import("../src/bestanden/linksaan.js");
const { naarFoto, naarScherm } = await import("../web/features/fotobewerken.js" as string).catch(() => ({ naarFoto: null, naarScherm: null }));
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string, memberId: number;
const call = (method: string, url: string, payload?: unknown, token: string | null = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const RED = "#d02020", BLUE = "#2040d0";
/** Links rood, rechts blauw; `extra` onderscheidt foto's met dezelfde inhoud. */
const tweekleur = (b = 3000, h = 2000, extra = 0) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${b}" height="${h}"><rect width="${b / 2}" height="${h}" fill="${RED}"/><rect x="${b / 2}" width="${b / 2}" height="${h}" fill="${BLUE}"/><rect x="${extra}" width="1" height="1"/></svg>`));
/** Met ruis erover, zodat hij net zo groot is als een echte foto van een telefoon. */
const echt = async (extra = 0) => sharp(await tweekleur(3000, 2000, extra).composite([{ input: await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 20 } } }).png({ compressionLevel: 1 }).toBuffer(), blend: "soft-light" }]).png({ compressionLevel: 1 }).toBuffer());
const zet = async (buf: Buffer, naam: string, meta = {}, userId = 1) => { const f = path.join(tmp, naam); fs.writeFileSync(f, buf); return (await addPhotoFromFile(f, meta, { userId })).id; };
const kleur = async (buf: Buffer, x: number, y: number) => { const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels; return data[i] > data[i + 2] ? "rood" : "blauw"; };
const maten = async (buf: Buffer) => { const m = await sharp(buf).metadata(); return [m.width, m.height]; };
const haal = async (url: string, token: string | null = owner) => { const r = await call("GET", url, undefined, token); assert.equal(r.statusCode, 200, `${url}: ${r.body.slice(0, 200)}`); return r.rawPayload; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  memberId = ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false })).user.id;
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een grote foto komt op schermformaat, rechtop; een kleine en een gif blijven zoals ze zijn", async () => {
  const id = await zet(await (await echt()).withMetadata({ orientation: 6 }).jpeg().toBuffer(), "groot.jpg");
  const b = await haal(`/api/photos/${id}/beeld`);
  assert.deepEqual(await maten(b), [1365, 2048]); assert.equal(await kleur(b, 0.5, 0.1), "rood"); assert.equal(await kleur(b, 0.5, 0.9), "blauw");
  const klein = await tweekleur(300, 200).jpeg().toBuffer(), kid = await zet(klein, "klein.jpg");
  assert.ok((await haal(`/api/photos/${kid}/beeld`)).equals(klein));
  assert.equal((await call("GET", `/api/photos/${id}/beeld`, undefined, member)).statusCode, 404);
  assert.equal((await call("GET", `/api/photos/${id}/beeld`, undefined, null)).statusCode, 401);
});

test("HEIC: kleine foto, afmetingen en bekijken; oude foto's zonder kleine foto worden hersteld", async () => {
  const buf = fs.readFileSync("test/fixtures/foto.heic"), id = await zet(buf, "iphone.heic");
  const rij = () => db.prepare("SELECT width, height, thumb_path FROM photos WHERE id=?").get(id) as { width: number; height: number; thumb_path: string };
  assert.deepEqual([rij().width, rij().height], [1200, 800]); assert.ok(rij().thumb_path);
  const b = await haal(`/api/photos/${id}/beeld`);
  assert.deepEqual(await maten(b), [1200, 800]); assert.equal(await kleur(b, 0.1, 0.5), "rood"); assert.equal(await kleur(b, 0.9, 0.5), "blauw");
  fs.rmSync(path.join(process.env.DATA_DIR!, rij().thumb_path)); db.prepare("UPDATE photos SET thumb_path=NULL, width=NULL, height=NULL WHERE id=?").run(id);
  assert.equal(await herstelMinis(), 1); assert.equal(rij().width, 1200); assert.deepEqual(await maten(await haal(`/api/photos/${id}/thumb`)), [480, 320]);
  const stuk = await zet(Buffer.from("dit is geen foto"), "stuk.heic");
  assert.equal((await call("GET", `/api/photos/${stuk}/beeld`)).statusCode, 415);
});

test("bewerken: uitsnede, spiegelen, draaien en licht; het origineel blijft en is terug te zetten", async () => {
  const bron = await (await echt(5)).jpeg().toBuffer(), id = await zet(bron, "bewerk.jpg"), pad = `/api/photos/${id}`;
  const bewerk = (r: unknown, code = 200, token = owner) => call("PUT", `${pad}/bewerking`, r, token).then((x) => ok(x, code));
  await bewerk({ draai: 90 });
  let b = await haal(`${pad}/beeld`); assert.deepEqual(await maten(b), [1365, 2048]); assert.equal(await kleur(b, 0.5, 0.1), "rood");
  await bewerk({ spiegel: true, draai: 90 });
  b = await haal(`${pad}/beeld`); assert.equal(await kleur(b, 0.5, 0.1), "blauw", "eerst spiegelen, dan draaien");
  assert.equal(await kleur(await haal(`${pad}/thumb`), 0.5, 0.1), "blauw");
  await bewerk({ snij: [0.5, 0, 0.5, 0.5] });
  b = await haal(`${pad}/download`); assert.deepEqual(await maten(b), [1500, 1000]); assert.equal(await kleur(b, 0.02, 0.5), "blauw");
  const lijst = ok(await call("GET", "/api/photos")).find((p: any) => p.id === id); assert.ok(lijst.bewerkt > 0);
  assert.deepEqual(ok(await call("GET", pad)).bewerking, { snij: [0.5, 0, 0.5, 0.5] });
  // Licht: dezelfde som als brightness(1.5) in de browser.
  const grijs = await zet(await sharp({ create: { width: 400, height: 300, channels: 3, background: "#505050" } }).png().toBuffer(), "grijs.png");
  ok(await call("PUT", `/api/photos/${grijs}/bewerking`, { licht: 100, contrast: 0, kleur: -100 }));
  const punt = (await sharp(await haal(`/api/photos/${grijs}/beeld`)).raw().toBuffer())[0]; assert.ok(Math.abs(punt - 120) <= 2, String(punt));
  // Origineel altijd nog precies hetzelfde, ook tijdens het bewerken.
  assert.ok((await haal(`${pad}/original`)).equals(bron)); assert.ok((await haal(`${pad}/download?origineel=1`)).equals(bron));
  assert.deepEqual(await maten(await haal(`${pad}/beeld?origineel=1`)), [2048, 1365]);
  assert.equal((await bewerk({ snij: [0, 0, 1, 1], spiegel: false, draai: 0, licht: 0 })).bewerkt, null);
  assert.ok((await haal(`${pad}/download`)).equals(bron));
  await bewerk({ draai: 45 }, 400); await bewerk({ snij: [0, 0, 0.001, 1] }, 400); await bewerk({ licht: 101 }, 400); await bewerk({ draai: 90 }, 404, member);
});

test("rechttrekken en zwart maken: echt weg, en een ander met wie je deelt krijgt het origineel niet", async () => {
  // Een blauw scheef vlak op rood; in het midden daarvan een wit stuk dat niemand mag zien.
  const bron = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#d02020"/><polygon points="240,80 960,160 1080,720 120,640" fill="#2040d0"/><rect x="560" y="360" width="80" height="80" fill="#fff"/></svg>`)).jpeg({ quality: 95 }).toBuffer();
  const album = ok(await call("POST", "/api/albums", { name: "Papier" })).id, id = await zet(bron, "papier.jpg", { albums: ["Papier"] }), pad = `/api/photos/${id}`;
  const recht = [0.2, 0.1, 0.8, 0.2, 0.9, 0.9, 0.1, 0.8], zwart = [[0.45, 0.43, 0.55, 0.43, 0.55, 0.57, 0.45, 0.57]];
  const bewerk = (r: unknown, code = 200) => call("PUT", `${pad}/bewerking`, r).then((x) => ok(x, code));
  const licht = async (b: Buffer) => (await sharp(b).stats()).channels[1].max; // alleen het witte stuk heeft veel groen
  await bewerk({ recht });
  for (const wat of ["beeld", "download", "thumb"]) { const b = await haal(`${pad}/${wat}`); for (const [x, y] of [[0.02, 0.02], [0.98, 0.02], [0.98, 0.98], [0.02, 0.98]]) assert.equal(await kleur(b, x, y), "blauw", `${wat} ${x} ${y}`); assert.ok(await licht(b) > 200); }
  await bewerk({ recht, zwart, draai: 90 });
  for (const wat of ["beeld", "download", "thumb"]) { const b = await haal(`${pad}/${wat}`); assert.equal(await kleur(b, 0.02, 0.02), "blauw"); assert.ok(await licht(b) < 120, wat); }
  await bewerk({ zwart }); assert.deepEqual(await maten(await haal(`${pad}/download`)), [1200, 800]); assert.ok(await licht(await haal(`${pad}/download`)) < 120);
  // Gedeeld: de eigenaar ziet het origineel nog, de ander langs geen enkele weg.
  db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('zwart', 'album', ?, 1, ?, 'read', 'accepted', 1)").run(album, memberId);
  for (const wat of ["original", "download?origineel=1", "beeld?origineel=1"]) { assert.ok(await licht(await haal(`${pad}/${wat}`)) > 200, wat); const r = await call("GET", `${pad}/${wat}`, undefined, member); assert.equal(r.statusCode, 200, wat); assert.ok(await licht(r.rawPayload) < 120, wat); }
  await bewerk({ recht: [0.9, 0.1, 0.1, 0.1, 0.9, 0.9, 0.1, 0.9] }, 400); await bewerk({ zwart: [[0, 0, 1]] }, 400);
  assert.equal((await bewerk({ recht: [0, 0, 1, 0, 1, 1, 0, 1], zwart: [] })).bewerkt, null);
});

test("het recept: niets doen is geen bewerking, en een uitsnede valt nooit buiten de foto", () => {
  assert.equal(netRecept({ snij: [0, 0, 1, 1], draai: 0, spiegel: false, licht: 0 }), null);
  assert.deepEqual(netRecept({ snij: [0.6, 0.5, 0.9, 0.9] }), { snij: [0.6, 0.5, 0.4, 0.5] });
  if (naarFoto) for (const draai of [0, 90, 180, 270]) for (const spiegel of [false, true]) {
    const r = [0.1, 0.2, 0.3, 0.4], heen = naarFoto(naarScherm(r, { draai, spiegel }), { draai, spiegel });
    heen.forEach((n: number, i: number) => assert.ok(Math.abs(n - r[i]) < 1e-9, `${draai} ${spiegel}`));
  }
});

test("voorbeelden ruimen zichzelf op, het langst niet bekeken eerst", async () => {
  const map = path.join(process.env.DATA_DIR!, "voorbeeld"), voor = fs.readdirSync(map); assert.ok(voor.length > 3 && !voor.some((f) => f.startsWith(".")));
  const oud = path.join(map, voor[0]); fs.utimesSync(oud, 1, 1);
  const som = voor.reduce((n, f) => n + fs.statSync(path.join(map, f)).size, 0);
  await veeg(som - 1); assert.ok(!fs.existsSync(oud)); assert.equal(fs.readdirSync(map).length, voor.length - 1);
  await veeg(0); assert.equal(fs.readdirSync(map).length, 0);
});

test("een album delen met een link: alleen eigen foto's uit dat album, zonder plaats, met wachtwoord en intrekken", async () => {
  const album = ok(await call("POST", "/api/albums", { name: "Zee <b>" })).id, plek = { IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 5/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "4/1 18/1 0/1" } };
  const metPlek = await tweekleur(900, 600, 9).withExif(plek).jpeg().toBuffer(); assert.ok((await exifr.gps(metPlek))?.latitude, 'de testfoto heeft een plaats');
  const f1 = await zet(metPlek, "strand.jpg", { albums: ["Zee <b>"], takenAt: 2000 }), los = await zet(await tweekleur(900, 600, 11).jpeg().toBuffer(), "los.jpg");
  const film = path.join(tmp, "film.mp4"); execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=160x120:d=1", "-metadata", "comment=+52.0833+004.3000/", "-pix_fmt", "yuv420p", film]);
  const v = (await addPhotoFromFile(film, { albums: ["Zee <b>"], takenAt: 1000 })).id;
  const ander = await zet(await tweekleur(900, 600, 13).jpeg().toBuffer(), "ander.jpg", {}, memberId); db.prepare("INSERT INTO album_photos (album_id, photo_id) VALUES (?,?)").run(album, ander);
  const maak = (body = {}, token = owner) => call("POST", `/api/albums/${album}/links`, body, token);
  assert.equal(ok(await call("GET", `/api/albums/${album}/delen`)).linksAan, false); ok(await maak(), 403);
  setLinks(true); ok(await maak({}, member), 404);
  const { url, id: linkId } = ok(await maak({ dagen: 7 })), pad = new URL(url).pathname; assert.match(pad, /^\/d\/album\/[\w-]{43}$/);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM album_links").all()).includes(pad.split("/").pop()!), "alleen de hash wordt bewaard");
  const open = (p = "") => call("GET", pad + p, undefined, null);
  const r = await open(); assert.equal(r.statusCode, 200); assert.match(String(r.headers["content-security-policy"]), /default-src 'none'/);
  assert.ok(r.body.includes("Zee &lt;b&gt;") && r.body.includes("2 foto's") && r.body.includes(`${pad}/${f1}`)); assert.ok(!r.body.includes(`${pad}/${ander}`) && !r.body.includes("<script"));
  assert.equal(ok(await call("GET", `/api/albums/${album}/delen`)).links[0].geopend, 1);
  for (const wat of ["mini", "beeld", "download"]) { const b = await open(`/${f1}/${wat}`); assert.equal(b.statusCode, 200, wat); assert.equal(await exifr.gps(b.rawPayload).catch(() => undefined), undefined, `${wat} zonder plaats`); }
  assert.ok((await open(`/${f1}`)).body.includes(`${pad}/${v}`), "volgende");
  const clip = await open(`/${v}/video`); assert.equal(clip.statusCode, 200); assert.ok(!clip.rawPayload.includes("+52.0833")); assert.ok(fs.readFileSync(film).includes("+52.0833")); assert.equal((await open(`/${v}/mini`)).statusCode, 200);
  for (const p of [`/${los}`, `/${los}/beeld`, `/${ander}/beeld`, `/${ander}/mini`, `/${f1}/original`, `/${v}/beeld`]) assert.equal((await open(p)).statusCode, 404, p);
  // Met wachtwoord.
  const slot = new URL(ok(await maak({ wachtwoord: "geheim123" })).url).pathname, form = { "content-type": "application/x-www-form-urlencoded" };
  assert.ok((await call("GET", slot, undefined, null)).body.includes("Wachtwoord nodig")); assert.equal((await call("GET", `${slot}/${f1}/beeld`, undefined, null)).statusCode, 303);
  assert.equal((await call("POST", slot, "wachtwoord=fout", null, form)).statusCode, 403);
  const in_ = await call("POST", slot, "wachtwoord=geheim123", null, form); assert.equal(in_.statusCode, 303);
  assert.equal((await call("GET", `${slot}/${f1}/beeld`, undefined, null, { cookie: String(in_.headers["set-cookie"]).split(";")[0] })).statusCode, 200);
  // Intrekken, foto weg, album weg en alles uit: de link is dan meteen dood.
  ok(await call("DELETE", `/api/photos/${v}`)); assert.equal((await open(`/${v}/video`)).statusCode, 404);
  setLinks(false); assert.equal((await open()).statusCode, 404); setLinks(true); assert.equal((await open()).statusCode, 200);
  ok(await call("DELETE", `/api/albums/${album}/links/${linkId}`)); assert.equal((await open()).statusCode, 404);
  ok(await call("DELETE", `/api/albums/${album}`)); assert.equal((await call("GET", slot, undefined, null)).statusCode, 404); assert.equal(db.prepare("SELECT COUNT(*) FROM album_links").pluck().get(), 0);
});

test("veilig in je cloud: alleen eigen foto's die er echt staan, niet uit de prullenbak en niet als de tweede kopie nog moet komen", async () => {
  const buf = await tweekleur(900, 600, 21).jpeg().toBuffer(), sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex"), id = await zet(buf, "veilig.jpg"), s = sha(buf), weg = sha(Buffer.from("nooit gezien"));
  const vraag = async (token = owner) => ok(await call("POST", "/api/photos/aanwezig", { sha256: [weg, s] }, token)).veilig;
  assert.deepEqual(await vraag(), [s]); assert.deepEqual(await vraag(member), []);
  const pad = db.prepare("SELECT path FROM photos WHERE id=?").pluck().get(id) as string;
  db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER)"); db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(pad);
  assert.deepEqual(await vraag(), [], "wacht nog op de back-up"); db.exec("DROP TABLE blob_queue"); assert.deepEqual(await vraag(), [s]);
  ok(await call("DELETE", `/api/photos/${id}`)); assert.deepEqual(await vraag(), []); ok(await call("POST", `/api/photos/${id}/restore`));
  fs.rmSync(path.join(process.env.DATA_DIR!, pad)); assert.deepEqual(await vraag(), [], "bestand is er niet");
  ok(await call("POST", "/api/photos/aanwezig", { sha256: ["x"] }), 400);
});
