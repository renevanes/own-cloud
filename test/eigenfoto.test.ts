/** Je eigen foto achter de app: drie maten, de kleuren uit de foto zelf, en alleen voor jou. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { FOTOS } from "../web/shared/achterfotos.js";
import { naarOklch } from "../web/shared/stijl.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-achterfoto-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { kleurVan, lettersOp } = await import("../src/eigenfoto.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const mij = async (token = owner) => ok(await call("GET", "/api/me", undefined, token)).user;
const MAP = "web/beelden/achterfotos", punten = (f: string) => sharp(f).resize(48, 48, { fit: "fill" }).removeAlpha().raw().toBuffer();
/** Een foto zoals van een telefoon: liggend, met een plaats erin. Links rood, rechts blauw. */
const foto = (breed = 4000, hoog = 3000) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${breed}" height="${hoog}"><rect width="${breed / 2}" height="${hoog}" fill="#a02020"/><rect x="${breed / 2}" width="${breed / 2}" height="${hoog}" fill="#203a90"/></svg>`))
  .withExif({ IFD0: { Make: "Toestel" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 5/1 0/1" } }).jpeg().toBuffer();

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de letters en de kleur die de cloud zelf uitzoekt passen bij wat wij met de hand kozen", async () => {
  for (const f of FOTOS as { id: string; letters: string; kleur: string }[]) for (const maat of ["", "-tel"]) assert.equal(lettersOp(await punten(`${MAP}/${f.id}${maat}.webp`)), f.letters, f.id + maat);
  const tint = async (id: string) => naarOklch(kleurVan(await punten(`${MAP}/${id}.webp`)));
  for (const [id, h] of [["matterhorn", 242], ["duin", 42], ["quiraing", 128], ["pastelzee", 62]] as const) assert.ok(Math.abs((await tint(id)).h - h) < 15, id);
  // Altijd een kleur waar een knop van te maken is, ook bij een foto die bijna zwart of bijna wit is.
  for (const { id } of FOTOS as { id: string }[]) { const { l } = await tint(id); assert.ok(l > 0.4 && l < 0.62, `${id}: ${l}`); }
  assert.equal(kleurVan(Buffer.alloc(300, 128)), "#4f6272");
});

test("een foto van je toestel: drie maten zonder gegevens erin, en alleen voor jou", async () => {
  assert.equal((await mij()).achterfoto, undefined);
  const { achterfoto: f } = ok(await call("PUT", "/api/achterfoto", await foto())); assert.deepEqual((await mij()).achterfoto, f); assert.match(f.kleur, /^#[0-9a-f]{6}$/); assert.equal(f.letters, "wit"); assert.equal(f.lettersTel, "wit");
  for (const klein of [f.pc, f.tel]) assert.ok(klein.length < 500);
  for (const [maat, breed, hoog] of [["pc", 2560, 1920], ["tel", 1080, 2340], ["klein", 400, 350]] as const) {
    const r = await call("GET", `/api/achterfoto/${maat}?v=${f.versie}`); assert.equal(r.statusCode, 200); const m = await sharp(r.rawPayload).metadata();
    assert.deepEqual([m.format, m.width, m.height, m.exif], ["webp", breed, hoog, undefined], maat);
    assert.equal((await call("GET", `/api/achterfoto/${maat}?v=${f.versie}`, undefined, sanne)).statusCode, 404); assert.equal((await app.inject({ url: `/api/achterfoto/${maat}?v=${f.versie}` })).statusCode, 401);
  }
  // Een nieuwe krijgt een nieuw nummer; het oude adres bestaat dan niet meer.
  const { achterfoto: g } = ok(await call("PUT", "/api/achterfoto", await foto(1200, 1600))); assert.ok(g.versie > f.versie); assert.equal((await call("GET", `/api/achterfoto/pc?v=${f.versie}`)).statusCode, 404);
  const tel = await sharp((await call("GET", `/api/achterfoto/tel?v=${g.versie}`)).rawPayload).metadata(); assert.deepEqual([tel.width, tel.height], [738, 1600]); // niet groter dan de foto zelf, wel in dezelfde verhouding
});

test("een foto van een iPhone (HEIC) kan ook", async () => {
  const { achterfoto: f } = ok(await call("PUT", "/api/achterfoto", fs.readFileSync("test/fixtures/foto.heic"))), m = await sharp((await call("GET", `/api/achterfoto/pc?v=${f.versie}`)).rawPayload).metadata(); assert.deepEqual([m.format, m.width, m.height], ["webp", 1200, 800]);
});

test("wat niet kan zegt waarom, en laat staan wat er stond", async () => {
  const { versie } = (await mij()).achterfoto;
  assert.match(ok(await call("PUT", "/api/achterfoto", await foto(500, 400)), 400).error, /te klein: 500 bij 400/); assert.match(ok(await call("PUT", "/api/achterfoto", Buffer.from("geen foto")), 415).error, /niet lezen/); ok(await call("PUT", "/api/achterfoto", Buffer.alloc(0)), 400);
  assert.equal((await call("GET", "/api/achterfoto/over?v=1")).statusCode, 400); assert.equal((await mij()).achterfoto.versie, versie);
  ok(await call("PUT", "/api/beleid", { id: "thema", stand: "verplicht", waarde: "zee" })); ok(await call("PUT", "/api/achterfoto", await foto(), sanne), 403); ok(await call("PUT", "/api/beleid", { id: "thema", stand: "vrij" }));
});

test("een foto uit Foto's, ook een die met je gedeeld is; van een ander kan niet", async () => {
  const pad = path.join(tmp, "vakantie.jpg"); fs.writeFileSync(pad, await foto(3000, 2000)); const { id } = await addPhotoFromFile(pad, {}, { userId: 1 });
  const { achterfoto: f } = ok(await call("POST", `/api/achterfoto/van/${id}`)); assert.equal((await mij()).achterfoto.versie, f.versie); ok(await call("POST", `/api/achterfoto/van/${id}`, undefined, sanne), 404); ok(await call("POST", "/api/achterfoto/van/9999"), 404);
  db.prepare("INSERT INTO albums (id, user_id, name) VALUES (7, 1, 'Samen')").run(); db.prepare("INSERT INTO album_photos (album_id, photo_id) VALUES (7, ?)").run(id);
  db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('samen', 'album', 7, 1, ?, 'read', 'accepted', 1)").run(sanneId); ok(await call("POST", `/api/achterfoto/van/${id}`, undefined, sanne)); ok(await call("DELETE", "/api/achterfoto", undefined, sanne));
  // Wat je aan een foto bewerkte telt mee: alleen het rode deel.
  ok(await call("PUT", `/api/photos/${id}/bewerking`, { snij: [0, 0, 0.5, 1] })); const { achterfoto: g } = ok(await call("POST", `/api/achterfoto/van/${id}`)); const { h } = naarOklch(g.kleur); assert.ok(h < 40 || h > 340, g.kleur);
});

test("weghalen, en weg met je account", async () => {
  ok(await call("PUT", "/api/settings/thema", { foto: "eigen", skin: "glas" })); ok(await call("DELETE", "/api/achterfoto")); const ik = await mij(); assert.equal(ik.achterfoto, undefined); assert.deepEqual(ik.thema, { skin: "glas" });
  ok(await call("PUT", "/api/achterfoto", await foto(), sanne)); const rijen = () => db.prepare("SELECT COUNT(*) FROM eigen_achterfoto").pluck().get(); assert.equal(rijen(), 1); ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" })); assert.equal(rijen(), 0);
});
