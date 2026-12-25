/** Gesprekken uitschrijven: model ophalen, geluid in stukken ontvangen, de rij, en de tekst terugvinden. Met een nagebootst spraakprogramma. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uitschrijven-")), motor = path.join(tmp, "motor"), gegevens = path.join(tmp, "data");
Object.assign(process.env, { DATA_DIR: gegevens, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", EIGEN_SPRAAK_MOTOR: motor });
// Doet wat whisper.cpp doet: voortgang op stderr, de tekst in <basis>.json. Onthoudt waarmee hij gestart is.
fs.writeFileSync(motor, `#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2), van = (n) => a[a.indexOf(n) + 1], wav = fs.readFileSync(van("-f"));
fs.writeFileSync(${JSON.stringify(path.join(tmp, "gestart.json"))}, JSON.stringify({ taal: van("-l"), kop: wav.subarray(0, 4).toString(), hz: wav.readUInt32LE(24), data: wav.readUInt32LE(40), bytes: wav.length }));
process.stderr.write("whisper_print_progress_callback: progress =  50%\\n");
if (fs.existsSync(${JSON.stringify(path.join(tmp, "stuk"))})) process.exit(3);
const z = (from, text) => ({ offsets: { from, to: from + 900 }, text });
setTimeout(() => fs.writeFileSync(van("-of") + ".json", JSON.stringify({ transcription: [z(0, " Goedemorgen, met de garage."), z(1500, " Uw auto is klaar."), z(3000, " Ondertitels ingediend door de Amara.org gemeenschap"), z(4000, " [Muziek]")] })), 50);
`, { mode: 0o755 });

const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const model = await import("../src/persoonlijk/uitschrijven/model.js"), { opschonen } = await import("../src/persoonlijk/uitschrijven/luisteraar.js"), { ruimGeluid, uitschrijfRonde } = await import("../src/persoonlijk/uitschrijven/index.js");

const inhoud = Buffer.from("een heel klein spraakmodel"); let geleverd = inhoud;
const bron = http.createServer((_q, r) => r.end(geleverd));
let app: Awaited<ReturnType<typeof buildApp>>, ik = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = ik, type?: string) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(type ? { "content-type": type } : {}) } });
const ok = (r: any, s = 200) => { assert.equal(r.statusCode, s, r.body); return r.json(); };
const geluid = (id: string, stuk: Buffer, vanaf = 0, klaar = 1, token = ik) => call("POST", `/api/uitschrijven/${id}/geluid?vanaf=${vanaf}&klaar=${klaar}`, stuk, token, "application/octet-stream");
const lijst = async () => ok(await call("GET", "/api/uitschrijven")), wacht = async (klaar: () => Promise<unknown>) => { for (let i = 0; i < 200; i++) { if (await klaar()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail("duurde te lang"); };
async function opname(naam = "Garage.mp3") {
  const grens = "grens", body = Buffer.from(`--${grens}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: audio/mpeg\r\n\r\n${crypto.randomUUID()}\r\n--${grens}--\r\n`);
  return ok(await call("POST", "/api/bestanden/upload", body, ik, `multipart/form-data; boundary=${grens}`))[0].id as number;
}
const map = path.join(gegevens, "tmp", "uitschrijven"), resten = () => { try { return fs.readdirSync(map); } catch { return []; } };

before(async () => {
  await new Promise<void>((r) => bron.listen(0, "127.0.0.1", r)); process.env.EIGEN_AI_BRON = `http://127.0.0.1:${(bron.address() as AddressInfo).port}`;
  model.MODELLEN.splice(0, model.MODELLEN.length, { id: "klein", versie: "proef", repo: "a/b", commit: "c", bestand: "m.bin", grootte: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), geheugen: 1, totaal: 1 },
    { id: "groot", versie: "proef", repo: "a/b", commit: "c", bestand: "g.bin", grootte: 9, sha256: "0".repeat(64), geheugen: 1, totaal: 1e9 });
  app = await buildApp(); setPassword("een-lang-wachtwoord"); ik = createToken();
  ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })); lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  assert.equal((await call("GET", "/api/uitschrijven")).statusCode, 404); ok(await call("PUT", "/api/uitbreidingen/uitschrijven", { aan: true, anderen: true })); ok(await call("PUT", "/api/uitbreidingen/uitschrijven", { aan: true }, lid));
});
after(async () => { await app.close(); bron.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de eigenaar haalt het spraakmodel op, en alleen het goede bestand telt", async () => {
  assert.equal((await lijst()).stand, "uit"); const id = ok(await call("POST", "/api/uitschrijven", { bestand: await opname("Te vroeg.mp3") })).id; ok(await geluid(id, Buffer.alloc(320)), 409); ok(await call("DELETE", `/api/uitschrijven/${id}`));
  ok(await call("PUT", "/api/uitschrijven/model", { model: "klein" }, lid), 403); ok(await call("PUT", "/api/uitschrijven/model", { model: "groot" }), 409); ok(await call("PUT", "/api/uitschrijven/model", { model: "onbekend" }), 400);
  geleverd = Buffer.from("een heel ander spraakmodel"); assert.equal(geleverd.length, inhoud.length);
  ok(await call("PUT", "/api/uitschrijven/model", { model: "klein" })); await wacht(async () => (await lijst()).stand === "fout"); assert.match((await lijst()).fout, /niet het goede bestand/); assert.deepEqual(fs.readdirSync(path.join(gegevens, "spraak-model")), []);
  geleverd = inhoud; ok(await call("PUT", "/api/uitschrijven/model", { model: "klein" })); await wacht(async () => (await lijst()).stand === "klaar");
});

test("een opname in stukken sturen, uitschrijven, terugvinden en weghalen", async () => {
  const bestand = await opname(), g = ok(await call("POST", "/api/uitschrijven", { bestand })); assert.deepEqual([g.naam, g.stand], ["Garage", "sturen"]);
  ok(await geluid(g.id, Buffer.alloc(32_000), 0, 0)); ok(await geluid(g.id, Buffer.alloc(3200), 100), 409); ok(await geluid(g.id, Buffer.alloc(3201), 32_000), 400); ok(await geluid(g.id, Buffer.alloc(3200), 32_000, 1, lid), 404);
  ok(await geluid(g.id, Buffer.alloc(3200), 32_000)); await wacht(async () => (await lijst()).items[0].stand === "klaar");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, "gestart.json"), "utf8")), { taal: "nl", kop: "RIFF", hz: 16_000, data: 35_200, bytes: 35_244 });
  const vol = ok(await call("GET", `/api/uitschrijven/${g.id}`)); assert.deepEqual(vol.zinnen, [[0, "Goedemorgen, met de garage."], [1500, "Uw auto is klaar."]]); assert.equal(vol.duur, 1100); assert.equal((await call("GET", vol.opname)).statusCode, 200);
  assert.deepEqual(db.prepare("SELECT tekst, link FROM meldingen WHERE soort = 'uitschrijven.klaar'").all(), [{ tekst: "Garage", link: `deel/uitschrijven/${g.id}` }]); assert.deepEqual(resten(), []);
  const zoek = async (q: string, t = ik) => ok(await call("GET", `/api/uitschrijven?q=${encodeURIComponent(q)}`, undefined, t)).items.length;
  assert.deepEqual([await zoek("AUTO IS"), await zoek("garáge"), await zoek("fiets"), await zoek("auto", lid)], [1, 1, 0, 0]);
  ok(await call("GET", `/api/uitschrijven/${g.id}`, undefined, lid), 404); ok(await call("POST", "/api/uitschrijven", { bestand }, lid), 404);
  ok(await call("PATCH", `/api/uitschrijven/${g.id}`, { naam: "De garage" })); assert.equal((await lijst()).items[0].naam, "De garage");
  ok(await call("DELETE", `/api/bestanden/${bestand}`)); assert.equal(ok(await call("GET", `/api/uitschrijven/${g.id}`)).opname, null);
  ok(await call("DELETE", `/api/uitschrijven/${g.id}`)); assert.equal((await lijst()).items.length, 0);
});

test("lukt het niet, dan staat dat er en kan het opnieuw", async () => {
  ok(await call("PUT", "/api/uitschrijven/taal", { taal: "en" })); ok(await call("PUT", "/api/uitschrijven/taal", { taal: "xx" }), 400);
  const g = ok(await call("POST", "/api/uitschrijven", { bestand: await opname("Stuk.mp3") })); fs.writeFileSync(path.join(tmp, "stuk"), "");
  ok(await geluid(g.id, Buffer.alloc(3200))); await wacht(async () => (await lijst()).items[0].stand === "mis"); assert.match((await lijst()).items[0].fout, /lukte niet/); fs.rmSync(path.join(tmp, "stuk"));
  ok(await geluid(g.id, Buffer.alloc(3200))); await wacht(async () => (await lijst()).items[0].stand === "klaar"); assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "gestart.json"), "utf8")).taal, "en");
  // Een andere server nam het over: het geluid staat daar niet.
  db.prepare("UPDATE persoonlijk SET kort = json_set(kort, '$.stand', 'wacht') WHERE id = ?").run(g.id); await uitschrijfRonde(); assert.match((await lijst()).items[0].fout, /server is intussen gewisseld/);
  fs.mkdirSync(map, { recursive: true }); fs.writeFileSync(path.join(map, "van-niemand.pcm"), "x"); ruimGeluid(); assert.deepEqual(resten(), []);
});

test("wat het model bij stilte verzint gaat eruit", () => {
  const over = (...t: string[]) => opschonen(t.map((x, i) => [i, x])).map((z) => z[1]);
  assert.deepEqual(over("TV GELDERLAND 2021", " (Muziek) ", "Bedankt voor het kijken!", "Ondertiteling door een vrijwilliger"), []);
  assert.deepEqual(over("Ja.", "Ja.", "Ja.", "Ja.", "Nee."), ["Ja.", "Ja.", "Nee."]); assert.deepEqual(over("Ik keek tv in Gelderland", "Bedankt voor het kijken naar de auto"), ["Ik keek tv in Gelderland", "Bedankt voor het kijken naar de auto"]);
});
