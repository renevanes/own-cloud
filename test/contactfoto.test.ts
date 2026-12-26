/** De foto van een contact: op de kaart in beide versies, ophalen, wijzigen, delen met CardDAV en inlezen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-contactfoto-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "foto.test"; process.env.MAIL_FROM = "owner@foto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { importVCards } = await import("../src/dav.js");
const { fotoVan, metFoto, MAX_FOTO } = await import("../src/contacten/foto.js");
const { voegKaarten } = await import("../src/contacten/dubbel.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, jpg: string;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const kaart = (versie: string, ...r: string[]) => ["BEGIN:VCARD", `VERSION:${versie}`, ...r, "END:VCARD", ""].join("\r\n");

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); jpg = (await sharp({ create: { width: 60, height: 60, channels: 3, background: "#c33" } }).jpeg().toBuffer()).toString("base64"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de foto staat op een kaart van versie 3 en 4, en alleen een echte afbeelding telt", () => {
  for (const v of ["3.0", "4.0"]) {
    const k = kaart(v, "FN:Anna", "X-SKYPE:anna"), met = metFoto(k, jpg);
    assert.equal(fotoVan(met)!.soort, "image/jpeg"); assert.equal(fotoVan(met)!.data.toString("base64"), jpg);
    assert.equal(metFoto(met, null), k, "weghalen laat de rest staan"); assert.equal(metFoto(met, undefined), met);
    assert.equal(metFoto(met, jpg).match(/^PHOTO/gm)!.length, 1);
  }
  const gevouwen = kaart("3.0", "FN:Anna", `item1.PHOTO;TYPE=JPEG;ENCODING=BASE64:${jpg.replace(/.{70}/g, "$&\r\n ")}`); assert.equal(fotoVan(gevouwen)!.data.toString("base64"), jpg);
  assert.equal(fotoVan(kaart("4.0", "FN:Anna", "PHOTO:https://elders.test/anna.jpg")), null, "niets van internet halen");
  assert.equal(fotoVan(kaart("4.0", "FN:Anna", `PHOTO:data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`)), null);
  for (const fout of ["", "PHN2Zz4=", "/9j/ niet base64", "/9j/" + "A".repeat(MAX_FOTO)]) assert.throws(() => metFoto(kaart("4.0", "FN:Anna"), fout));
});

test("maken, ophalen, wijzigen zonder de foto te raken, en weghalen", async () => {
  const { id } = ok(await call("POST", "/api/contacts", { name: "Anna", email: "anna@x.test", foto: jpg })), rij = async () => ok(await call("GET", "/api/contacts")).find((c: any) => c.id === id);
  assert.equal((await rij()).foto, true); assert.equal((await rij()).revision, 1);
  const r = await call("GET", `/api/contacts/${id}/foto`); assert.equal(r.statusCode, 200); assert.equal(r.headers["content-type"], "image/jpeg"); assert.equal(r.rawPayload.toString("base64"), jpg);
  assert.equal((await app.inject({ url: `/api/contacts/${id}/foto` })).statusCode, 401); assert.equal((await call("GET", "/api/contacts/bestaat-niet/foto")).statusCode, 404);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Anna B", email: "anna@x.test", phone: "06", revision: 1 })); assert.equal((await rij()).foto, true, "een telefoon die alleen naam en nummer stuurt");
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Anna B", details: (await rij()).details, revision: 2 })); assert.equal((await rij()).foto, true);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Anna B", foto: "PHN2Zz4=", revision: 3 }), 400);
  ok(await call("PUT", `/api/contacts/${id}`, { name: "Anna B", foto: null, revision: 3 })); assert.equal((await rij()).foto, undefined); assert.equal((await call("GET", `/api/contacts/${id}/foto`)).statusCode, 404);
});

test("samenvoegen en inlezen houden een kleine foto; een grote of een verwijzing gaat eraf", async () => {
  assert.equal(fotoVan(voegKaarten([kaart("4.0", "UID:a", "FN:Bram"), metFoto(kaart("3.0", "UID:b", "FN:Bram"), jpg)]))!.data.toString("base64"), jpg, "ook van een oudere kaart");
  const groot = kaart("3.0", "FN:Groot", `PHOTO;ENCODING=b;TYPE=JPEG:/9j/${"A".repeat(MAX_FOTO)}`, "TEL:1");
  assert.deepEqual(importVCards(metFoto(kaart("3.0", "FN:Klein", "TEL:2"), jpg) + groot + kaart("3.0", "FN:Link", "PHOTO:https://elders.test/x.jpg", "TEL:3"), 1), { added: 3, skipped: 0, failed: 0 });
  const uit = Object.fromEntries((ok(await call("GET", "/api/contacts")) as any[]).map((c) => [c.name, [!!c.foto, c.phone]]));
  assert.deepEqual([uit.Klein, uit.Groot, uit.Link], [[true, "2"], [false, "1"], [false, "3"]]);
});
