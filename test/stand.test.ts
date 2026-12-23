import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-stand-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "stand.test";
process.env.MAIL_FROM = "owner@stand.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, tim: string;
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
/** Welke onderdelen bij wie een andere stand kregen door `werk`. */
const gewijzigd = async (werk: () => Promise<unknown>) => {
  const lees = async () => [ok(await call("GET", "/api/stand")), ok(await call("GET", "/api/stand", undefined, sanne)), ok(await call("GET", "/api/stand", undefined, tim))];
  const voor = await lees(); await werk(); const na = await lees();
  return voor.map((v, i) => Object.keys(v).filter((k) => v[k] !== na[i][k]).join());
};
let tint = 0;
const upload = async (token = owner, album?: number) => {
  const beeld = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: ++tint * 9, g: 80, b: 20 } } }).png().toBuffer();
  return ok(await call("POST", `/api/photos/upload${album ? `?album=${album}` : ""}`, Buffer.concat([Buffer.from(`--b1\r\nContent-Disposition: form-data; name="file"; filename="f${tint}.png"\r\nContent-Type: image/png\r\n\r\n`), beeld, Buffer.from("\r\n--b1--\r\n")]), token, { "content-type": "multipart/form-data; boundary=b1" }))[0].id as number;
};

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  for (const name of ["Sanne", "Tim"]) {
    ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, invite: false }));
    const token = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: name.toLowerCase(), password: `${name}-password` } })).token;
    if (name === "Sanne") sanne = token; else tim = token;
  }
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de stand verandert alleen bij het onderdeel en de persoon waar iets wijzigt", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/api/stand" })).statusCode, 401);
  assert.deepEqual(await gewijzigd(async () => { ok(await call("GET", "/api/photos")); ok(await call("GET", "/api/mail/messages")); }), ["", "", ""]);
  assert.deepEqual(await gewijzigd(() => upload()), ["fotos", "", ""]);
  assert.deepEqual(await gewijzigd(() => upload(sanne)), ["", "fotos", ""]);
  assert.deepEqual(await gewijzigd(async () => ok(await call("POST", "/api/taken", { titel: "Melk" }))), ["taken", "", ""]);
  assert.deepEqual(await gewijzigd(async () => ok(await call("POST", "/api/notities", { titel: "Idee", tekst: "" }))), ["notities", "", ""]);
  assert.deepEqual(await gewijzigd(async () => ok(await call("POST", "/api/contacts", { name: "Anna", email: "", phone: "" }))), ["contacten", "", ""]);
  assert.deepEqual(await gewijzigd(async () => ok(await call("POST", "/api/bestanden/map", { naam: "Huis", map: null }))), ["bestanden", "", ""]);
  const [mail] = await gewijzigd(() => storeRawMessage(Buffer.from("From: a@b.test\r\nTo: owner@stand.test\r\nSubject: Hoi\r\nMessage-ID: <1@b.test>\r\n\r\nHoi")));
  assert.match(mail, /^mail/);
});

test("wie iets met je deelt telt mee, zolang het gedeeld is", async () => {
  const album = ok(await call("POST", "/api/albums", { name: "Vakantie" })).id;
  let deel = "";
  const [, bijSanne, bijTim] = await gewijzigd(async () => {
    deel = ok(await call("POST", "/api/sharing", { kind: "album", resourceId: album, member: "sanne", role: "write" })).id;
    ok(await call("POST", `/api/sharing/${deel}/respond`, { accept: true }, sanne));
  });
  assert.match(bijSanne, /fotos/); assert.equal(bijTim, "");
  assert.deepEqual(await gewijzigd(() => upload(owner, album)), ["fotos", "fotos", ""]);
  // Een foto van Sanne in het album van de eigenaar: weggooien ziet de eigenaar ook.
  const foto = await upload(sanne, album);
  assert.deepEqual(await gewijzigd(async () => ok(await call("DELETE", `/api/photos/${foto}`, undefined, sanne))), ["fotos", "fotos", ""]);
  assert.match((await gewijzigd(async () => ok(await call("DELETE", `/api/sharing/${deel}`))))[1], /fotos/);
  assert.deepEqual(await gewijzigd(() => upload(owner, album)), ["fotos", "", ""]);
});
