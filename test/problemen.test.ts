import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-problemen-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { bewaarProbleem, MAX } = await import("../src/problemen.js");
const { foutHaak } = await import("../src/afronden.js");
const { plek, schoon } = await import(new URL("../web/shared/schoon.js", import.meta.url).href) as { plek: (p: string) => string; schoon: (t: string, max?: number) => string };
const { gebeurd, misluktVerzoek, rapport, schermFout } = await import(new URL("../web/shared/probleem.js", import.meta.url).href) as any;

const file = path.join(tmp, "data", "problemen.json");
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar: string, ander: string;
const haal = (url: string, token = eigenaar) => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });

before(async () => {
  app = await buildApp();
  app.get("/api/proef/:naam/stuk", async () => { throw new Error("Kan bericht van jan@voorbeeld.nl niet lezen met token=abc123def", { cause: new Error("SQLITE_BUSY") }); });
  app.get("/api/proef/zelf", async (_req, reply) => reply.code(502).send({ error: "De aanbieder gaf geen antwoord", extra: 1 }));
  app.get("/api/proef/fout-van-jou", async (_req, reply) => reply.code(400).send({ error: "Vul een naam in" }));
  setPassword("long-test-password"); eigenaar = createToken();
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run();
  ander = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wat privé is gaat uit een foutmelding, en waar het om gaat blijft staan", () => {
  for (const [voor, na] of [
    ["Kan jan.de-boer@voorbeeld.nl niet bereiken", "Kan [e-mail] niet bereiken"],
    ["wachtwoord: Zomer2026! klopt niet", "wachtwoord: [geheim] klopt niet"],
    ["Authorization: Bearer eyJhbGciOi.J9abc", "Authorization: [geheim]"],
    ["sleutel SCWABCDEFGH12345678901 geweigerd", "sleutel [geheim] geweigerd"],
    ["Bestand 'Belasting 2025.pdf' ontbreekt", "Bestand '[bestand]' ontbreekt"],
    ["rekening NL91 ABNA 0417 1643 00 en tel 06 12345678", "rekening [rekening] en tel [nummer]"],
    ["GET https://api.voorbeeld.nl/v1/servers/88?token=geheim1 gaf 502", "GET https://api.voorbeeld.nl/v1/servers/#?… gaf 502"],
    ["connect ECONNREFUSED 10.0.0.3:8443 (cloud-1)", "connect ECONNREFUSED 10.0.0.3:8443 (cloud-1)"],
    ["TypeError: Cannot read properties of undefined (reading 'map')", "TypeError: Cannot read properties of undefined (reading 'map')"],
  ]) assert.equal(schoon(voor), na);
  assert.equal(schoon("-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY----- weg"), "[geheim] weg");
  assert.equal(schoon("x".repeat(50), 10), `${"x".repeat(10)}…`);
  assert.equal(plek("/api/mail/messages/12?zoek=geheim"), "/api/mail/messages/#");
  assert.equal(plek("/api/mail/labels/Dokter Jansen/leeg"), "/api/mail/labels/…/…", "na een naam kan alles een naam zijn");
});

test("een storing krijgt een kenmerk, en de eigenaar vindt daarmee de oorzaak", async () => {
  const r = await haal("/api/proef/Dokter%20Jansen/stuk?zoek=ziekte"), { error, kenmerk } = r.json();
  assert.equal(r.statusCode, 500); assert.match(error, /^Er ging iets mis aan onze kant/); assert.match(kenmerk, /^EC-[2-9A-HJ-NP-Z]{6}$/);
  const { probleem } = (await haal(`/api/probleem?kenmerk=${kenmerk}`)).json();
  assert.equal(probleem.wat, "GET /api/proef/:naam/stuk"); assert.equal(probleem.status, 500);
  assert.match(probleem.tekst, /Kan bericht van \[e-mail\] niet lezen met token=\[geheim\]/);
  assert.match(probleem.tekst, /Oorzaak: Error: SQLITE_BUSY/); assert.match(probleem.tekst, /at .*problemen\.test\.ts:\d+/);

  assert.equal((await haal("/api/proef/iemand/stuk")).json().kenmerk, kenmerk, "dezelfde fout kort erna is hetzelfde probleem");
  assert.equal((await haal(`/api/probleem?kenmerk=${kenmerk}`)).json().probleem.keer, 2);

  const zelf = (await haal("/api/proef/zelf")).json();
  assert.equal(zelf.extra, 1); assert.match(zelf.kenmerk, /^EC-/, "ook als de route zelf de zin maakte");
  assert.deepEqual((await haal("/api/proef/fout-van-jou")).json(), { error: "Vul een naam in" }, "een gewone weigering blijft zoals hij was");
});

test("alleen de eigenaar ziet wat er in de cloud misging, en zonder inlog niets", async () => {
  const { kenmerk } = (await haal("/api/proef/x/stuk")).json();
  assert.deepEqual(Object.keys((await haal(`/api/probleem?kenmerk=${kenmerk}`, ander)).json()).sort(), ["eigenaar", "versie"]);
  assert.equal((await app.inject({ method: "GET", url: `/api/probleem?kenmerk=${kenmerk}` })).statusCode, 401);
  const r = (await haal("/api/probleem")).json();
  assert.equal(r.eigenaar, true); assert.equal(r.probleem, null); assert.ok(r.eerder.length); assert.ok(Array.isArray(r.gebeurd));
});

test("het blijft bij de laatste honderd, en staat er na een herstart nog", () => {
  for (let i = 0; i < MAX + 20; i++) bewaarProbleem("GET /api/x", 500, new Error(`soort ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i}`));
  foutHaak.bewaar!("de server stopte", new TypeError("x is undefined"), true);
  const l = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(l.length, MAX); assert.equal(l[0].wat, "de server stopte"); assert.match(l[0].tekst, /^TypeError: x is undefined/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("het rapport is te lezen, en er zit niets in wat iemand meestuurde", () => {
  Object.assign(globalThis, { location: { hash: "#instellingen/gezondheid", pathname: "/", origin: "https://cloud.test" } });
  misluktVerzoek("POST", "/api/mail/labels/Dokter/5?q=ziekte", { message: "Geen antwoord van jan@voorbeeld.nl", status: 502, kenmerk: "EC-ABC234" });
  misluktVerzoek("GET", "/api/me", { message: "Niet ingelogd", status: 401 });
  assert.equal(gebeurd.length, 1, "uitgelogd zijn is geen probleem");
  const e = new TypeError("a.map is not a function"); e.stack = "TypeError: a.map is not a function\n    at teken (https://cloud.test/features/taken.js:12:3)"; schermFout(e);
  const t = rapport({ p: gebeurd[1], notitie: "Ik tikte op bewaren", versies: [["Cloud", "versie 1.2"], ["App", null]], nu: Date.UTC(2026, 11, 27, 12),
    controles: [{ id: "mail", title: "Mail", status: "fail", detail: "Post van bram@family.test blijft liggen" }],
    cloud: { server: "cloud-1", probleem: { kenmerk: "EC-ABC234", at: 1, versie: "1.2", wat: "POST /api/mail/labels/:naam/:id", status: 502, keer: 1, tekst: "Error: ETIMEDOUT\n    at x (src/a.ts:1:2)" }, servers: [{ naam: "cloud-1", soort: "main", waar: "scaleway fr-par", stand: "ready" }] } });
  assert.match(t, /^Probleem in Eigen Cloud \(kenmerk EC-ABC234\)\n/);
  for (const deel of ["In mijn woorden: Ik tikte op bewaren", "Foutmelding: Geen antwoord van [e-mail]", "Scherm: #instellingen/gezondheid", "Verzoek: POST /api/mail/labels/…/#, antwoord 502", "Cloud: versie 1.2",
    "Wat er in de cloud misging (EC-ABC234)", "Error: ETIMEDOUT", "- Probleem, Mail: Post van [e-mail] blijft liggen [mail]", "TypeError: a.map is not a function", "- cloud-1 (doet nu het werk): main, scaleway fr-par, ready"]) assert.ok(t.includes(deel), `${deel}\n\n${t}`);
  for (const weg of ["voorbeeld.nl", "family.test", "Dokter", "ziekte", "App:", "undefined", "null"]) assert.ok(!t.includes(weg), `${weg}\n\n${t}`);
});
