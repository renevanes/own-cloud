/** Praten met de assistent: alleen met een model in de eigen cloud, het geluid blijft nergens staan, en alleen de eigenaar kiest het model. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spraak-")), log = path.join(tmp, "motor.json"), motor = path.join(tmp, "motor.sh");
fs.writeFileSync(motor, `#!/bin/sh\nEIGEN_SPRAAK_LOG="${log}" exec "${process.execPath}" "${path.resolve("test/helpers/nep-spraak.mjs")}" "$@"\n`, { mode: 0o755 });
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test",
  EIGEN_AI_MOTOR: path.resolve("test/helpers/nep-motor.mjs"), EIGEN_SPRAAK_MOTOR: motor });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { MODELLEN, modelPad } = await import("../src/persoonlijk/uitschrijven/model.js");
const { venster } = await import("../src/persoonlijk/uitschrijven/luisteraar.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "";
const wav = fs.readFileSync("test/fixtures/vraag.wav"), vraag = wav.subarray(wav.indexOf("data") + 8);
const spreek = (pcm: Buffer, token = owner, taal = "nl") => app.inject({ method: "POST", url: "/api/assistent/spraak", payload: pcm, headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "accept-language": taal } });
const kies = (model: string | null, token = owner) => app.inject({ method: "PUT", url: "/api/assistent/spraakmodel", payload: { model }, headers: { authorization: `Bearer ${token}` } });
const stand = async (token = owner) => (await app.inject({ url: "/api/assistent", headers: { authorization: `Bearer ${token}` } })).json().spraak;
const bestanden = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));

before(async () => {
  app = await buildApp(); setPassword("wachtwoord-voor-test"); owner = createToken(undefined, "test");
  const h = { authorization: `Bearer ${owner}` };
  await app.inject({ method: "POST", url: "/api/users", headers: h, payload: { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false } });
  lid = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "lid", password: "lid-wachtwoord-1" } })).json().token;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder spraakmodel verstaat hij niets, en alleen de eigenaar kan er een kiezen", async () => {
  assert.equal((await stand()).stand, "uit"); assert.ok((await stand()).modellen.length >= 3);
  assert.equal((await stand(lid)).modellen, undefined);
  assert.equal((await spreek(vraag)).statusCode, 409);
  assert.equal((await kies("klein", lid)).statusCode, 403);
  assert.equal((await kies("bestaatniet")).statusCode, 400);
});

test("het model wordt opgehaald en gecontroleerd; daarna wordt een vraag tekst en blijft er niets van het geluid over", async () => {
  const m = MODELLEN.find((x) => x.id === "klein")!, inhoud = crypto.randomBytes(5000), echt = { ...m }, oud = globalThis.fetch; let gevraagd = "";
  Object.assign(m, { grootte: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), geheugen: 1, totaal: 1 });
  globalThis.fetch = (async (u: string) => { gevraagd = String(u); return new Response(inhoud); }) as never;
  try {
    assert.equal((await kies("klein")).statusCode, 200);
    for (let i = 0; i < 100 && (await stand()).stand !== "klaar"; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal((await stand()).stand, "klaar"); assert.equal((await stand(lid)).stand, "klaar"); assert.ok(gevraagd.endsWith(m.bestand));
    const voor = bestanden(tmp).sort();
    const r = await spreek(vraag); assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().tekst, "Wat is de code van de wifi in het vakantiehuis?");
    const met = JSON.parse(fs.readFileSync(log, "utf8")); fs.rmSync(log);
    assert.deepEqual(met, { taal: "nl", venster: 0, bytes: vraag.length }); // het kleinste model bekijkt altijd alles
    assert.deepEqual([venster(3, 190e6), venster(10, 190e6), venster(25, 190e6), venster(3, 60e6)], [512, 756, 0, 0]);
    assert.deepEqual(bestanden(tmp).sort(), voor); // het geluid stond nergens op schijf
    assert.equal(JSON.stringify(db.prepare("SELECT * FROM settings").all()).includes("vakantiehuis"), false);
    assert.equal((await spreek(vraag, lid)).json().tekst, "Wat is de code van de wifi in het vakantiehuis?");
    // Bij stilte verzint een spraakmodel een ondertitel; die komt er niet door.
    assert.equal((await spreek(Buffer.alloc(64_000))).json().tekst, "");
    assert.equal((await spreek(Buffer.alloc(100))).json().tekst, "");
    assert.equal((await spreek(Buffer.alloc(20_001))).statusCode, 400);
    assert.equal((await spreek(Buffer.alloc(4_000_000))).statusCode, 413);
    // Twee vragen tegelijk van dezelfde persoon: de tweede wacht niet maar krijgt een uitleg.
    const twee = await Promise.all([spreek(vraag), spreek(vraag)]); assert.deepEqual(twee.map((x) => x.statusCode).sort(), [200, 429]);
    // Te weinig geheugen vrij: een duidelijke melding, geen vastgelopen server.
    m.geheugen = Number.MAX_SAFE_INTEGER; const vol = await spreek(vraag); assert.equal(vol.statusCode, 507); assert.match(vol.json().error, /geheugen/); m.geheugen = 1;
    assert.equal((await kies(null)).statusCode, 200); assert.equal(fs.existsSync(modelPad(m)), false); assert.equal((await stand()).stand, "uit");
  } finally { globalThis.fetch = oud; Object.assign(m, echt); }
});

test("de microfoon hoort wanneer je uitgesproken bent, en maakt er 16.000 metingen per seconde van", async () => {
  const w = await import(path.resolve("web/shared/inspreken.js"));
  const loop = (stukken: [number, number][]) => { const f = w.uitgesproken(); let t = 0, r = { klaar: false, gehoord: false }; for (const [n, ms] of stukken) for (let i = 0; i < ms && !r.klaar; i += 50) { t += 50; r = f(n, 50); } return { ...r, t }; };
  assert.deepEqual(loop([[0.1, 500], [0.7, 1500], [0.1, 900], [0.7, 1000], [0.1, 5000]]), { klaar: true, gehoord: true, t: 5900 }); // een korte denkpauze telt niet
  assert.deepEqual(loop([[0.1, 20_000]]), { klaar: true, gehoord: false, t: 10_000 });
  assert.equal(loop([[0.1, 500], [0.8, 50], [0.1, 4000]]).klaar, false); // een tik
  assert.deepEqual(loop([[0.4, 3000], [0.8, 1500], [0.4, 5000]]), { klaar: true, gehoord: true, t: 6500 }); // een kamer met geruis
  assert.equal(loop([[0.7, 200_000]]).t, 120_000);
  for (const hz of [16_000, 44_100, 48_000]) {
    const s = Float32Array.from({ length: hz }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / hz)), uit = w.naar16k([s.subarray(0, 1000), s.subarray(1000)], hz) as Int16Array;
    assert.ok(Math.abs(uit.length - 16_000) <= 1); let nul = 0; for (let i = 1; i < uit.length; i++) if (uit[i - 1]! < 0 && uit[i]! >= 0) nul++;
    assert.ok(Math.abs(nul - 440) <= 1, `${hz}: ${nul}`);
  }
});
