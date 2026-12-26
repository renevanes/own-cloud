/** Meer foto's tegelijk: weg en terug, favoriet, tag, album, alles kiezen en downloaden als zip. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-samen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { eigenNaam } = await import("../src/photos/samen.js");
const { Zip } = await import("../web/shared/zip.js" as string);
let app: Awaited<ReturnType<typeof buildApp>>, ik: string, ander: string, anderId: number, mijn: number[] = [], zijn: number;
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown, token = ik) => { const r = await call(method, url, payload, token); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body.slice(0, 300)}`); return r.json(); };
let n = 0;
const zet = async (naam: string, userId = 1) => { const f = path.join(tmp, `${++n}-x.jpg`); fs.writeFileSync(f, await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: n * 20, g: 90, b: 90 } } }).jpeg().toBuffer()); return (await addPhotoFromFile(f, { filename: naam, takenAt: Date.UTC(2026, 1, n) }, { userId })).id; };
const samen = (body: object, token = ik) => ok("POST", "/api/photos/samen", body, token);
const lijst = async (vraag = "") => ((await ok("GET", `/api/photos?${vraag}`)) as { id: number }[]).map((p) => p.id);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); ik = createToken();
  anderId = (await ok("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  ander = (await ok("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
  mijn = [await zet("IMG_1.jpg"), await zet("IMG_1.jpg"), await zet("img_1.JPG")]; zijn = await zet("van-sanne.jpg", anderId);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("weggooien en terugzetten: alleen je eigen foto's, en alleen wat echt veranderde", async () => {
  await ok("DELETE", `/api/photos/${mijn[0]}`);
  const r = await samen({ ids: [...mijn, zijn], weg: true });
  assert.deepEqual(r.gedaan.sort(), [mijn[1], mijn[2]]); assert.equal(r.ander, 1); assert.deepEqual(await lijst(), []); assert.equal((await lijst("trash=1")).length, 3);
  assert.equal(db.prepare("SELECT deleted_at FROM photos WHERE id=?").pluck().get(zijn), null);
  await samen({ ids: r.gedaan, weg: false }); assert.deepEqual((await lijst()).sort(), [mijn[1], mijn[2]]); // wat al weg was, blijft weg
  await samen({ ids: mijn, weg: false }); assert.equal((await lijst()).length, 3);
});

test("favoriet, tag en alle nummers bij een filter", async () => {
  assert.deepEqual((await samen({ ids: [mijn[0]], favoriet: true })).gedaan, [mijn[0]]);
  assert.deepEqual((await samen({ ids: [...mijn, zijn], favoriet: true })).gedaan.sort(), mijn.slice(1)); assert.deepEqual(await ok("GET", "/api/photos?ids=1&favorites=1&limit=1"), [...mijn].reverse());
  assert.equal((await samen({ ids: [...mijn, zijn], tag: " Strand " })).gedaan.length, 3); assert.equal((await samen({ ids: mijn, tag: "strand" })).gedaan.length, 0);
  assert.equal((await lijst("tag=strand")).length, 3); await samen({ ids: [mijn[0]], tagWeg: "Strand" }); assert.equal((await lijst("tag=strand")).length, 2);
  assert.equal((await call("POST", "/api/photos/samen", { ids: [], weg: true })).statusCode, 400);
});

test("in en uit een album: niet uit andermans album, en een gedeeld album telt andermans foto's apart", async () => {
  const a = (await ok("POST", "/api/albums", { name: "Zomer" })).id;
  assert.deepEqual((await ok("POST", `/api/albums/${a}/photos`, { photo_ids: [...mijn, zijn] })).nieuw, mijn); assert.deepEqual((await ok("POST", `/api/albums/${a}/photos`, { photo_ids: mijn })).nieuw, []);
  assert.equal((await call("POST", "/api/photos/samen", { ids: mijn, uitAlbum: a }, ander)).statusCode, 404); assert.equal((await lijst(`album=${a}`)).length, 3);
  db.prepare("INSERT INTO album_photos (album_id, photo_id) VALUES (?,?)").run(a, zijn);
  const r = await samen({ ids: [mijn[0], zijn], uitAlbum: a }); assert.equal(r.gedaan.length, 2); assert.equal(r.eigen, 1); assert.equal((await lijst(`album=${a}`)).length, 2); assert.equal((await lijst()).length, 3);
});

test("een zip met elke foto erin, bewerkt als hij bewerkt is, en nooit een foto van een ander", async () => {
  await ok("PUT", `/api/photos/${mijn[0]}/bewerking`, { draai: 90 });
  const r = await call("GET", `/api/photos/zip?ids=${[...mijn, zijn].join(".")}`); assert.equal(r.statusCode, 200, r.body); assert.match(String(r.headers["content-disposition"]), /fotos-.*\.zip/);
  const zip = Zip.lees(new Uint8Array(r.rawPayload).buffer); assert.deepEqual([...zip.delen.keys()].sort(), ["IMG_1-bewerkt.jpg", "IMG_1.jpg", "img_1 (2).JPG"]);
  const m = await sharp(Buffer.from(await zip.bytes("IMG_1-bewerkt.jpg"))).metadata(); assert.deepEqual([m.width, m.height], [40, 60]);
  assert.equal((await call("GET", `/api/photos/zip?ids=${zijn}`)).statusCode, 404); assert.equal((await call("GET", "/api/photos/zip?ids=1;2")).statusCode, 400);
  assert.equal((await call("GET", `/api/photos/zip?ids=${Array.from({ length: 501 }, (_, i) => i + 1).join(".")}`)).statusCode, 413);
  assert.equal(eigenNaam("../../etc/x.jpg", new Set()), "__.._etc_x.jpg");
});
