import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-huisstijl-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "huisstijl.test";
process.env.MAIL_FROM = "owner@huisstijl.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { contrast, setjes, VLAKKEN } = await import("../src/huisstijl/kleur.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } });
const zet = async (body: unknown) => { const r = await call("PUT", "/api/huisstijl", body); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const openbaar = async (token = "") => (await call("GET", "/huisstijl.json", undefined, token)).json();

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("huisstijl: elke kleur is leesbaar, in licht en in donker", () => {
  for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
    const kleur = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`, s = setjes(kleur);
    for (const thema of ["licht", "donker"] as const) for (const vlak of [...VLAKKEN[thema], s[thema].zacht, s[thema].ink]) assert.ok(contrast(s[thema].accent, vlak) >= 4.5, `${kleur} ${thema} op ${vlak}`);
  }
  assert.equal(setjes("#0c6b4e").licht.accent, "#0c6b4e"); // wat al goed is, blijft precies zo
});

test("huisstijl: zonder keuze verandert er niets", async () => {
  assert.deepEqual(await openbaar(), { naam: null, logo: null });
  assert.equal((await call("GET", "/huisstijl.css", undefined, "")).body, "");
  assert.equal((await call("GET", "/huisstijl/logo", undefined, "")).statusCode, 404);
  assert.equal((await call("GET", "/manifest.webmanifest", undefined, "")).json().name, "Eigen Cloud");
});

test("huisstijl: naam en kleur, met letters zolang er geen logo is", async () => {
  await zet({ naam: "  Bakkerij  <Jansen> ", kleur: "#FFCC00" });
  const h = await openbaar(); assert.equal(h.naam, "Bakkerij <Jansen>");
  const logo = await call("GET", h.logo, undefined, "");
  assert.match(String(logo.headers["content-type"]), /svg/); assert.match(logo.body, />B&lt;<\/text>/);
  const css = await call("GET", "/huisstijl.css", undefined, "");
  assert.match(String(css.headers["content-type"]), /text\/css/); assert.match(css.body, /--accent:#/); assert.doesNotMatch(css.body, /#ffcc00;--accent-ink:#ffffff/);
  const m = (await call("GET", "/manifest.webmanifest", undefined, "")).json(); assert.equal(m.name, "Bakkerij <Jansen>"); assert.equal(m.icons[0].src, h.logo);
  assert.equal((await call("PUT", "/api/huisstijl", { kleur: "red" })).statusCode, 400);
  assert.equal((await call("PUT", "/api/huisstijl", { kleur: "#12345}" })).statusCode, 400);
});

test("huisstijl: een logo geeft zelf een kleur als je er nog geen koos", async () => {
  await call("DELETE", "/api/huisstijl");
  const png = await sharp({ create: { width: 900, height: 300, channels: 4, background: "#1f5fbf" } }).extend({ top: 50, bottom: 50, background: "#ffffff" }).png().toBuffer();
  const r = (await call("PUT", "/api/huisstijl/logo", png)).json(); assert.equal(r.eigenLogo, true); assert.match(r.kleur, /^#1[c-f]5[c-f][bc][0-9a-f]$/);
  const beeld = await call("GET", r.logo, undefined, ""), maat = await sharp(beeld.rawPayload).metadata();
  assert.equal(beeld.headers["content-type"], "image/webp"); assert.equal(maat.width, 384);
  assert.equal((await call("PUT", "/api/huisstijl/logo", Buffer.from("geen plaatje"))).statusCode, 400);
  const weg = (await call("DELETE", "/api/huisstijl/logo")).json(); assert.equal(weg.logo, null); assert.ok(weg.kleur);
});

test("huisstijl: alleen de eigenaar kiest, iedereen ziet hem, en van buiten kan hij verborgen zijn", async () => {
  assert.equal((await call("PUT", "/api/huisstijl", { naam: "Sanne" }, sanne)).statusCode, 403);
  assert.equal((await call("GET", "/api/huisstijl", undefined, "")).statusCode, 401);
  await zet({ naam: "Jansen", buiten: false });
  assert.deepEqual(await openbaar(), { naam: null, logo: null });
  assert.equal((await call("GET", "/huisstijl/logo", undefined, "")).statusCode, 404);
  assert.equal((await openbaar(sanne)).naam, "Jansen");
});

test("huisstijl: overnemen van je facturen, en alles weer terug", async () => {
  await call("DELETE", "/api/huisstijl");
  const { zetBedrijf, bedrijfVan } = await import("../src/facturen/index.js") as any;
  zetBedrijf(1, { ...bedrijfVan(1), naam: "Van Es Advies", kleur: "#6741d9" });
  assert.equal((await call("GET", "/api/huisstijl")).json().voorstel.naam, "Van Es Advies");
  const r = (await call("POST", "/api/huisstijl/facturen")).json(); assert.equal(r.naam, "Van Es Advies"); assert.equal(r.kleur, "#6741d9");
  await call("DELETE", "/api/huisstijl"); assert.deepEqual(await openbaar(), { naam: null, logo: null });
});
