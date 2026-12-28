/** Notities zoeken op betekenis: aanzetten, op de achtergrond lezen, zoeken met delen, de assistent, en uitzetten. Met nagebootst rekenwerk. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-betekenis-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", EIGEN_AI_BRON: "http://127.0.0.1:1" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { leesNotities, zetRekenen, stukken, notitiesOver } = await import("../src/betekenis/index.js");
const { GeenRuimte } = await import("../src/zoekmodel/proces.js");
const { verzamel } = await import("../src/assistent/gegevens.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, lid: string, lidId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (...a: Parameters<typeof call>) => { const r = await call(...a); assert.ok(r.statusCode < 300, r.body); return r.json(); };
/** Alles over cadeaus lijkt op elkaar, alles over de auto ook; de rest staat er los van. */
let vol = false; const gerekend: string[] = [];
zetRekenen(async (soort, tekst) => {
  if (vol) throw new GeenRuimte("vol");
  gerekend.push(`${soort}: ${tekst}`);
  const v = new Float32Array(384); v[/cadeau|verjaardag/i.test(tekst) ? 1 : /auto|garage/i.test(tekst) ? 2 : 100 + (tekst.length % 200)] = 1; return v;
});
const later = () => leesNotities(8000, Date.now() + 120_000);
const maak = async (titel: string, tekst: string, token = owner) => (await ok("POST", "/api/notities", { titel, tekst }, token)).id as number;
const ids = (r: { items: { id: number }[] }) => r.items.map((x) => x.id);
let feest: number, garage: number;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = (await ok("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id; lid = (await ok("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  feest = await maak("Ideeën voor papa", "Voor zijn verjaardag een boek over schepen."); garage = await maak("Garage", "Nieuwe banden kosten 300 euro.");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("uit: alleen op woorden, en alleen de eigenaar kan het aanzetten", async () => {
  assert.equal((await ok("GET", "/api/betekenis")).stand, "uit");
  assert.equal(await later(), 0);
  assert.deepEqual(ids(await ok("GET", "/api/notities?q=cadeau%20kopen")), []);
  assert.equal((await call("PUT", "/api/betekenis", { aan: true }, lid)).statusCode, 403);
  await ok("PUT", "/api/betekenis", { aan: true });
});

test("lezen: pas als je even klaar bent met typen, en opnieuw na een wijziging", async () => {
  assert.equal(await leesNotities(), 0, "net getypt");
  vol = true; assert.equal(await later(), 0); vol = false;
  await ok("PUT", "/api/betekenis", { aan: true }); // begint de pauze opnieuw
  assert.equal(await later(), 2); assert.equal(await later(), 0);
  const s = await ok("GET", "/api/betekenis"); assert.deepEqual([s.stand, s.gelezen, s.totaal], ["klaar", 2, 2]);
  db.prepare("UPDATE user_notes SET updated = updated + 1 WHERE id = ?").run(garage); assert.equal(await later(), 1);
});

test("zoeken bij Notities, in de zoekbalk en voor de assistent", async () => {
  assert.deepEqual(ids(await ok("GET", "/api/notities?q=cadeau%20kopen")), [feest]);
  const beide = await maak("Cadeau kopen", "Niet vergeten."); await later();
  assert.deepEqual(ids(await ok("GET", "/api/notities?q=cadeau%20kopen")), [beide, feest], "eerst waar de woorden in staan");
  const g = (await ok("GET", "/api/zoeken?q=cadeau%20kopen")).groepen.find((x: { soort: string }) => x.soort === "notities");
  assert.equal(g.totaal, 2); assert.deepEqual(ids(g), [beide, feest]);
  const blad = await ok("GET", "/api/zoeken?q=cadeau%20kopen&soort=notities&aantal=1&vanaf=1"); assert.deepEqual(ids(blad.groepen[0]), [feest]);
  const v = await verzamel(1, "Wat kan ik cadeau geven?", { tz: "Europe/Amsterdam", ruimte: 4000, soorten: ["notities"], nu: Date.now(), over: await notitiesOver(1, "Wat kan ik cadeau geven?") } as never);
  assert.match(v.tekst, /boek over schepen/);
  assert.deepEqual(ids(await ok("GET", "/api/notities?q=ruimtevaart")), [], "niets lijkt erop");
});

test("van een ander zie je niets, tenzij het gedeeld is; de prullenbak doet niet mee", async () => {
  assert.deepEqual(await notitiesOver(lidId, "cadeau kopen"), []);
  db.prepare("UPDATE user_notes SET deleted_at = ? WHERE id = ?").run(Date.now(), feest);
  assert.ok(!(await notitiesOver(1, "een cadeau zoeken")).includes(feest));
  db.prepare("UPDATE user_notes SET deleted_at = NULL WHERE id = ?").run(feest);
});

test("een lange notitie gaat in stukken met de titel erbij", () => {
  const s = stukken("Reis", "Een gewone zin over de reis naar zee. ".repeat(60));
  assert.ok(s.length >= 3 && s.length <= 5, String(s.length)); assert.ok(s.every((x) => x.startsWith("Reis\n") && x.length <= 710));
  assert.deepEqual(stukken("", "123 456"), []);
});

test("uitzetten wist wat onthouden is, en een weggehaalde notitie laat niets achter", async () => {
  const n = () => db.prepare("SELECT COUNT(*) FROM notitie_betekenis").pluck().get() as number, was = n();
  db.prepare("DELETE FROM user_notes WHERE id = ?").run(garage); assert.equal(n(), was - 1);
  await ok("PUT", "/api/betekenis", { aan: false }); assert.equal(n(), 0);
  assert.deepEqual(ids(await ok("GET", "/api/notities?q=een%20verrassing")), []);
});
