/** Foto's zoeken op wat erop staat: aanzetten, op de achtergrond bekijken, zoeken met delen en uitzetten. Met een nagebootst model. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-inhoud-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", EIGEN_AI_BRON: "http://127.0.0.1:1" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { drainInhoud, zetKijker } = await import("../src/photos/inhoud/index.js");
const { haalModel, klaar, bestanden, MODEL, stand, zet } = await import("../src/photos/inhoud/model.js");
const { GeenRuimte, model: echtModel } = await import("../src/photos/inhoud/proces.js");
const { naarEngels } = await import("../src/photos/inhoud/woorden.js");
const { Woordstukjes, LENGTE } = await import("../src/photos/inhoud/woordstukjes.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, lid: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (...a: Parameters<typeof call>) => { const r = await call(...a); assert.equal(r.statusCode, 200, r.body); return r.json(); };

/** Rood = strand, blauw = taart, groen lijkt nergens op. */
const as = (i: number, ruis = 0) => { const v = new Float32Array(768); v[i] = 0.3; v[700] = ruis; v[701 + i] = Math.sqrt(1 - 0.09 - ruis * ruis); return v; };
const zinnen: string[] = []; let vol = false;
zetKijker({
  async foto(bestand) {
    if (vol) throw new GeenRuimte("vol");
    const [r, g, b] = (await sharp(bestand).stats()).channels.map((c) => c.mean);
    return r > 150 ? as(1) : b > 150 ? as(2) : g > 150 ? as(3) : Promise.reject(new Error("onleesbaar"));
  },
  async zin(zin) { zinnen.push(zin); const v = new Float32Array(768); v[zin.includes("beach") ? 1 : zin.includes("cake") ? 2 : 500] = 1; return v; },
});
let n = 0;
async function foto(kleur: { r: number; g: number; b: number }, userId = 1) {
  const f = path.join(tmp, `f${++n}.png`); await sharp({ create: { width: 40 + n, height: 40, channels: 3, background: kleur } }).png().toFile(f);
  return (await addPhotoFromFile(f, { takenAt: Date.UTC(2026, 0, n), filename: `IMG_${n}.png` }, { userId })).id;
}
const ROOD = { r: 220, g: 10, b: 10 }, BLAUW = { r: 10, g: 10, b: 220 }, GROEN = { r: 10, g: 220, b: 10 }, ZWART = { r: 0, g: 0, b: 0 };
const zoek = async (q: string, token = owner) => ((await ok("GET", `/api/photos?q=${encodeURIComponent(q)}`, undefined, token)) as { id: number }[]).map((p) => p.id);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  await ok("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord", invite: false });
  lid = (await ok("POST", "/api/login", { user: "lid", password: "lid-wachtwoord" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("staat uit tot de eigenaar het aanzet; daarna vind je foto's op wat erop staat, ook via de zoekbalk", async () => {
  const strand = await foto(ROOD), taart = await foto(BLAUW); await foto(GROEN); await foto(ZWART);
  assert.equal(await drainInhoud(), 0); assert.deepEqual(await zoek("strand"), []); assert.deepEqual(zinnen, []);
  assert.equal((await call("PUT", "/api/fotozoeken", { aan: true }, lid)).statusCode, 403);
  assert.equal((await ok("GET", "/api/fotozoeken", undefined, lid)).eigenaar, false);
  zet(true);
  vol = true; assert.equal(await drainInhoud(), 0, "zonder vrij geheugen wacht hij"); vol = false;
  await ok("PUT", "/api/fotozoeken", { aan: true });
  for (let i = 0; i < 100 && (await ok("GET", "/api/fotozoeken")).bekeken < 4; i++) { await drainInhoud(); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal((await ok("GET", "/api/fotozoeken")).bekeken, 4, "ook een foto die niet te lezen is telt als bekeken");
  assert.equal(await drainInhoud(), 0, "niets dubbel");
  assert.deepEqual(await zoek("Strand"), [strand]); assert.deepEqual(await zoek("taart met kaarsjes"), [taart]); assert.deepEqual(await zoek("olifant"), []);
  assert.deepEqual(await zoek("IMG_2"), [taart], "op naam blijft werken");
  const groep = (await ok("GET", "/api/zoeken?q=strand")).groepen.find((g: { soort: string }) => g.soort === "fotos");
  assert.deepEqual(groep.items.map((i: { id: number }) => i.id), [strand]);
  const keer = zinnen.filter((z) => z === "beach").length; await zoek("strand"); assert.equal(zinnen.filter((z) => z === "beach").length, keer, "dezelfde zin rekent hij niet opnieuw uit");
  db.prepare("UPDATE photos SET deleted_at = 1 WHERE id = ?").run(strand); assert.deepEqual(await zoek("strand"), []); db.prepare("UPDATE photos SET deleted_at = NULL WHERE id = ?").run(strand);
});

test("een ander vindt alleen eigen foto's en die uit een gedeeld album", async () => {
  const eigen = await foto({ r: 200, g: 0, b: 0 }, 2); await drainInhoud();
  const strand = (await zoek("strand"))[0];
  assert.deepEqual(await zoek("strand", lid), [eigen]);
  const a = await ok("POST", "/api/albums", { name: "Zomer" }); await ok("POST", `/api/albums/${a.id}/photos`, { photo_ids: [strand] });
  const ids = async () => (await ok("GET", "/api/zoeken?q=strand&soort=fotos", undefined, lid)).groepen[0].items.map((i: { id: number }) => i.id).sort();
  assert.deepEqual(await ids(), [eigen]);
  db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('s1','album',?,1,2,'read','accepted',0)").run(a.id);
  assert.deepEqual(await ids(), [strand, eigen].sort());
});

test("uitzetten wist wat er onthouden was", async () => {
  await ok("PUT", "/api/fotozoeken", { aan: false });
  assert.equal(db.prepare("SELECT COUNT(*) FROM foto_inhoud").pluck().get(), 0); assert.deepEqual(await zoek("taart"), []);
});

test("het model: ophalen, een verkeerd bestand weigeren, en opruimen", async () => {
  const inhoud = { beeld: crypto.randomBytes(5000), tekst: crypto.randomBytes(6000), woorden: crypto.randomBytes(300) }, oud = structuredClone(MODEL.bestanden);
  let stuk = true;
  const srv = http.createServer((req, res) => { const k = (Object.keys(inhoud) as (keyof typeof inhoud)[]).find((x) => req.url!.endsWith(MODEL.bestanden[x].pad))!; res.end(stuk && k === "tekst" ? Buffer.alloc(6000) : inhoud[k]); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); process.env.EIGEN_AI_BRON = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    for (const k of Object.keys(inhoud) as (keyof typeof inhoud)[]) Object.assign(MODEL.bestanden[k], { grootte: inhoud[k].length, sha256: crypto.createHash("sha256").update(inhoud[k]).digest("hex") });
    zet(true); await haalModel(); assert.equal(stand().stand, "fout"); assert.equal(klaar(), false);
    stuk = false; await haalModel(); assert.equal(stand().stand, "fout", "niet meteen opnieuw");
    await haalModel(Date.now() + 11 * 60_000); assert.equal(stand().stand, "klaar"); assert.deepEqual(fs.readFileSync(bestanden().tekst), inhoud.tekst);
    // Een kapot model laat alleen het eigen proces mislukken, met een gewone fout.
    await assert.rejects(echtModel.zin("strand"));
    zet(false); assert.equal(fs.existsSync(bestanden().tekst), false);
  } finally { Object.assign(MODEL.bestanden, oud); srv.closeAllConnections(); srv.close(); }
});

test("Nederlandse woorden gaan omgezet naar het model, onbekende blijven staan", () => {
  for (const [nl, en] of Object.entries({ "Een hond op het strand": "a dog on the beach", "rode auto's": "red auto's", "bomen": "tree", "katten": "cats", "huisje": "house", "kerken": "church", "Oma met taart": "grandmother with cake", "stroopwafel": "stroopwafel", "druiven": "grapes", "duiven": "pigeon" })) assert.equal(naarEngels(nl), en.replace("auto's", "car"), nl);
});

test("woordstukjes: samenvoegen op score, en onbekende tekens als bytes", () => {
  const stukje = (tekst: string, score: number) => { const t = Buffer.from(tekst), s = Buffer.alloc(4); s.writeFloatLE(score); const p = Buffer.concat([Buffer.from([10, t.length]), t, Buffer.from([21]), s]); return Buffer.concat([Buffer.from([10, p.length]), p]); };
  const f = path.join(tmp, "woorden"), rij: [string, number][] = [["<pad>", 0], ["<eos>", 0], ["<bos>", 0], ["<unk>", 0], ["s", -9], ["t", -9], ["r", -9], ["▁", -9], ["st", -1], ["str", -3], ["tr", -2], ["<0xC3>", 0], ["<0xA9>", 0]];
  fs.writeFileSync(f, Buffer.concat(rij.map(([a, b]) => stukje(a, b))));
  const w = new Woordstukjes(f);
  assert.deepEqual(w.splits("  STR  tr é"), [9, 7, 10, 7, 11, 12]);
  const v = w.voorModel("str"); assert.equal(v.length, LENGTE); assert.deepEqual([...v.slice(0, 3)], [9n, 1n, 0n]);
});
