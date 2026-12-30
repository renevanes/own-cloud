// Meldingen, het dagoverzicht en de assistent in de taal van wie ze leest.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-taalgebruik-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "family.test"; process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { dagOverzicht } = await import("../src/meldingen/rondes.js");
const { STANDAARD } = await import("../src/meldingen/instellingen.js");
const { opstellen } = await import("../src/assistent/index.js");
const { alleOnderdelen } = await import("../src/gebruik/index.js");
const { taalBerichten, vertaalBericht } = await import("../src/taal/berichten.js");

const tz = "Europe/Amsterdam", NU = Date.parse("2026-12-23T08:00:00+01:00");
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const call = async (method: string, url: string, payload?: unknown, kop: Record<string, string> = {}) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...kop } });
  assert.ok(r.statusCode < 300, r.body); return r.json();
};

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  const op = (s: string) => Date.parse(`${s}+01:00`);
  await call("POST", "/api/events", { title: "Morgen", location: "Kerkstraat 12", start: op("2026-12-23T15:00:00"), end: op("2026-12-23T15:30:00"), tz });
  await call("POST", "/api/events", { title: "Tandarts", start: op("2026-12-24T09:00:00"), end: op("2026-12-24T09:30:00"), tz });
  await call("POST", "/api/taken", { titel: "Agenda", datum: "2026-12-23" });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("dagoverzicht en proefmelding: onze woorden vertaald, eigen titels niet", async () => {
  const i = { ...structuredClone(STANDAARD), tz };
  assert.equal(dagOverzicht(1, i, NU)!.titel, "Vandaag: 1 afspraak en 1 taak");
  setSetting("taal_1", "en");
  const o = dagOverzicht(1, i, NU)!;
  assert.equal(o.titel, "Today: 1 appointment and 1 task"); assert.match(o.tekst, /Morgen/); assert.match(o.tekst, /Agenda/);
  await call("POST", "/api/meldingen/proef", { id: "mail.nieuw" });
  const m = (await call("GET", "/api/meldingen/telefoon?na=0")).nieuw[0];
  assert.equal(m.titel, "Test: New mail"); assert.equal(m.naam, "New mail");
});

test("de assistent: een Engelse vraag vindt de goede dag, en alles eromheen is Engels", async () => {
  const v = await opstellen(1, { vraag: "What is on my calendar tomorrow?", tz }, 3600, NU, "en"), laatste = v.berichten.at(-1)!.content;
  assert.match(laatste, /Tandarts/); assert.match(laatste, /tomorrow, Thursday,? 24 December/); assert.match(laatste, /Question: What is on my calendar tomorrow\?$/);
  assert.match(v.berichten[0].content, /You answer in English/i);
  assert.doesNotMatch(v.berichten.map((b) => b.content).join("\n"), /\b(vandaag|afspraak|Gegevens|Je bent)\b/);
});

test("de naam waaronder de app een onderdeel kent, wordt nooit vertaald, ook niet als het een gewoon woord is", async () => {
  await call("PUT", "/api/gebruik", { soort: "bedrijf" }); const namen: string[] = alleOnderdelen().map((o) => o.id); assert.ok(namen.includes("apparaten")); assert.equal(vertaalBericht("en", "apparaten", { los: true }), "devices", "een woord dat ook in de vertalingen staat");
  const als = (taal: string) => ({ cookie: `taal=${taal}`, "accept-language": taal }), lees = async (taal: string) => { const g = await call("GET", "/api/gebruik", undefined, als(taal)), u = await call("GET", "/api/uitbreidingen", undefined, als(taal)), m = await call("GET", "/api/me", undefined, als(taal)); return { g, namen: [g.onderdelen, g.delen.map((o: { id: string }) => o.id), u.onderdelen, u.pakketten.flatMap((p: { delen: { id: string }[] }) => p.delen.map((o) => o.id)), m.user.onderdelen ?? m.onderdelen] }; };
  const nl = await lees("nl"), en = await lees("en"); assert.deepEqual(en.namen, nl.namen); assert.ok(nl.g.onderdelen.includes("apparaten") && nl.g.onderdelen.every((id: string) => namen.includes(id)));
  assert.match(en.g.delen.find((o: { id: string }) => o.id === "apparaten").uitleg, /warranty/i); // de uitleg erbij wel
  const tekst = (await call("GET", "/api/meldingen/instellingen", undefined, als("en"))).onderdelen; assert.equal(tekst.fotos, "Photos"); // hier staat achter elke naam een tekst voor op het scherm
  // Ook bij de Dienst, waar bij elk onderdeel een naam en uitleg staat.
  const los = Fastify(); taalBerichten(los, /^\/api\//); los.get("/api/x", async () => ({ onderdelen: [{ id: "apparaten", naam: "Apparaten" }] })); const r = (await los.inject({ url: "/api/x", headers: { "accept-language": "en" } })).json(); await los.close(); assert.deepEqual(r.onderdelen, [{ id: "apparaten", naam: "Equipment" }]);
});
