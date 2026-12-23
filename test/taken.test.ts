/** Notities en taken: eigen gegevens, herhalen, herinneringen, en nooit andermans of nieuwere tekst overschrijven. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "taken-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { allowPrivatePushForTests } = await import("../src/push.js");
const { deleteUserData } = await import("../src/users.js");
const { drainReminders, nextDue, purgeTaken, shiftDays } = await import("../src/taken/store.js");

const DAY = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const taak = async (b: object, token = owner) => ok(await call("POST", "/api/taken", b, token));
const titels = async (query = "") => ok(await call("GET", `/api/taken${query}`)).items.map((t: any) => t.titel);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of ["tasks", "task_lists", "user_notes"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { allowPrivatePushForTests(false); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de volgende keer van een herhalende taak", () => {
  assert.equal(nextDue("2026-12-23", "dag", "2026-12-23"), "2026-12-24");
  assert.equal(nextDue("2026-12-01", "dag", "2026-12-23"), "2026-12-24", "gemiste dagen niet inhalen");
  assert.equal(nextDue("2026-12-25", "werkdag", "2026-12-23"), "2026-12-28", "vrijdag naar maandag");
  assert.equal(nextDue("2026-12-21", "week", "2026-12-23"), "2026-12-28");
  assert.equal(nextDue("2026-12-21", "week", "2026-12-28"), "2027-01-04");
  assert.equal(nextDue("2026-12-31", "week", "2026-12-23"), "2027-01-07", "eerder klaar: toch de keer erna");
  assert.equal(nextDue("2027-01-31", "maand", "2027-01-31"), "2027-02-28");
  assert.equal(nextDue("2027-02-28", "maand", "2027-02-28", 31), "2027-03-31", "daarna weer de 31e");
  assert.equal(nextDue("2027-01-31", "maand", "2027-04-02"), "2027-04-30");
  assert.equal(nextDue("2028-02-29", "jaar", "2028-02-29"), "2029-02-28");
  assert.equal(nextDue("2020-05-10", "jaar", "2026-12-23"), "2027-05-10");
  // Over de zomertijd heen (28 maart 2027) blijft het 9 uur op de klok.
  const negen = Date.parse("2027-03-27T09:00:00+01:00");
  assert.equal(new Date(shiftDays(negen, 1, "Europe/Amsterdam")).toISOString(), "2027-03-28T07:00:00.000Z");
});

test("taken: maken, sorteren, zoeken, afvinken, weggooien en terugzetten", async () => {
  await taak({ titel: "Zonder datum" }); await taak({ titel: "Later", datum: "2030-01-02" });
  const t = await taak({ titel: "  Belasting   doen ", datum: "2026-01-05", notitie: "map 100% klaar" });
  assert.equal(t.titel, "Belasting doen");
  assert.deepEqual(await titels(), ["Belasting doen", "Later", "Zonder datum"]);
  assert.deepEqual(await titels("?tot=2026-12-31"), ["Belasting doen"]); assert.deepEqual(await titels("?van=2030-01-01&tot=2030-01-31"), ["Later"]);
  assert.deepEqual(await titels("?q=100%25"), ["Belasting doen"]); assert.deepEqual(await titels("?q=_"), []);
  assert.deepEqual([ok(await call("GET", "/api/taken?aantal=1&vanaf=1")).totaal, await titels("?aantal=1&vanaf=1")], [3, ["Later"]]);
  assert.ok(ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true })).klaar);
  assert.deepEqual(await titels("?klaar=1"), ["Belasting doen"]);
  assert.equal(ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: false })).klaar, null);
  ok(await call("DELETE", `/api/taken/${t.id}`)); assert.deepEqual(await titels(), ["Later", "Zonder datum"]);
  ok(await call("POST", `/api/taken/${t.id}/terugzetten`, {})); assert.equal((await titels()).length, 3);
  for (const b of [{ titel: "  " }, { titel: "x", datum: "2027-02-30" }, { titel: "x", herhaal: "week" }, { titel: "x", herhaal: "uur", datum: "2027-01-01" }, { titel: "x", tz: "Mars/Olympus" }, { titel: "x", extra: 1 }])
    ok(await call("POST", "/api/taken", b), 400);
});

test("een herhalende taak gaat door, twee keer tikken slaat niets over, en ongedaan maken klopt", async () => {
  const t = await taak({ titel: "Huur", datum: "2030-01-31", herhaal: "maand", herinnering: Date.parse("2030-01-31T09:00:00+01:00"), tz: "Europe/Amsterdam" });
  const een = ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true, datum: "2030-01-31" }));
  assert.deepEqual([een.datum, een.klaar, een.herinnering], ["2030-02-28", null, Date.parse("2030-02-28T09:00:00+01:00")]);
  assert.equal(ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true, datum: "2030-01-31" })).datum, "2030-02-28");
  const twee = ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true, datum: "2030-02-28" }));
  assert.deepEqual([twee.datum, twee.herinnering], ["2030-03-31", Date.parse("2030-03-31T09:00:00+02:00")]);
  ok(await call("PATCH", `/api/taken/${t.id}`, { datum: "2030-02-28", herinnering: een.herinnering }));
  assert.equal(ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true })).datum, "2030-03-31", "blijft de laatste van de maand");
});

test("lijsten: een lijst verwijderen gooit geen taken weg", async () => {
  const l = ok(await call("POST", "/api/taken/lijsten", { naam: "Boodschappen" }));
  await taak({ titel: "Melk", lijst: l.id }); await taak({ titel: "Los" });
  assert.deepEqual(ok(await call("GET", "/api/taken/lijsten")).map((x: any) => [x.naam, x.open]), [["Mijn taken", 1], ["Boodschappen", 1]]);
  assert.deepEqual([await titels(`?lijst=${l.id}`), await titels("?lijst=geen")], [["Melk"], ["Los"]]);
  ok(await call("PATCH", `/api/taken/lijsten/${l.id}`, { naam: "Winkel" })); ok(await call("DELETE", `/api/taken/lijsten/${l.id}`));
  assert.deepEqual(await titels("?lijst=geen"), ["Melk", "Los"]); ok(await call("GET", `/api/taken?lijst=${l.id}`), 404);
});

test("de zoekbalk vindt eigen taken en notities, open taken eerst, en niets uit de prullenbak of van een ander", async () => {
  const klaar = await taak({ titel: "Café Zomerlust bellen" }); ok(await call("POST", `/api/taken/${klaar.id}/klaar`, { klaar: true }));
  const open = await taak({ titel: "Reserveren", notitie: "bij zomerlust", datum: "2027-03-04" });
  const weg = await taak({ titel: "Zomerlust weg" }); ok(await call("DELETE", `/api/taken/${weg.id}`));
  await taak({ titel: "Zomerlust van een ander" }, lid);
  const n = ok(await call("POST", "/api/notities", { titel: "", tekst: "Menu van ZOMERLÚST\nsoep" })), n2 = ok(await call("POST", "/api/notities", { titel: "Zomerlust oud", tekst: "" }));
  ok(await call("DELETE", `/api/notities/${n2.id}`));
  const g = Object.fromEntries(ok(await call("GET", "/api/zoeken?q=zomerlust")).groepen.map((x: any) => { assert.ok(!x.fout, x.soort); return [x.soort, x]; }));
  assert.deepEqual(g.taken.items.map((x: any) => x.naar), [`#taken/${open.id}`, `#taken/${klaar.id}`]); assert.equal(g.taken.totaal, 2);
  assert.equal(new Date(g.taken.items[0].datum).toISOString().slice(0, 10), "2027-03-04"); assert.match(g.taken.items[1].sub, /klaar/);
  assert.deepEqual(g.notities.items.map((x: any) => [x.naar, x.titel]), [[`#notities/${n.id}`, "Menu van ZOMERLÚST soep"]]);
});

test("niemand anders ziet of wijzigt je taken en notities", async () => {
  const t = await taak({ titel: "Geheim" }), l = ok(await call("POST", "/api/taken/lijsten", { naam: "Privé" })), n = ok(await call("POST", "/api/notities", { titel: "Dagboek", tekst: "geheim" }));
  for (const [m, u, b] of [["GET", `/api/taken/${t.id}`], ["PATCH", `/api/taken/${t.id}`, { titel: "x" }], ["POST", `/api/taken/${t.id}/klaar`, { klaar: true }], ["DELETE", `/api/taken/${t.id}`], ["POST", `/api/taken/${t.id}/terugzetten`, {}],
    ["PATCH", `/api/taken/lijsten/${l.id}`, { naam: "x" }], ["DELETE", `/api/taken/lijsten/${l.id}`], ["GET", `/api/taken?lijst=${l.id}`], ["POST", "/api/taken", { titel: "x", lijst: l.id }],
    ["GET", `/api/notities/${n.id}`], ["PATCH", `/api/notities/${n.id}`, { tekst: "x", basis: n.gewijzigd }], ["DELETE", `/api/notities/${n.id}`], ["POST", `/api/notities/${n.id}/terugzetten`, {}]] as [string, string, unknown?][])
    ok(await call(m, u, b, lid), 404);
  assert.deepEqual([ok(await call("GET", "/api/taken", undefined, lid)).totaal, ok(await call("GET", "/api/notities?q=geheim", undefined, lid)).totaal, ok(await call("GET", "/api/taken/herinneringen", undefined, lid))], [0, 0, []]);
  assert.equal((await app.inject({ url: "/api/notities" })).statusCode, 401); ok(await call("GET", "/api/taken/abc"), 400);
  // Een gebruiker verwijderen neemt alleen zijn eigen gegevens mee.
  await taak({ titel: "Van lid" }, lid); deleteUserData(lidId);
  assert.deepEqual(db.prepare("SELECT title FROM tasks").pluck().all(), ["Geheim"]);
});

test("notities: bewaren, vastzetten, zoeken, prullenbak, en een nieuwere versie wordt nooit overschreven", async () => {
  ok(await call("POST", "/api/notities", { titel: " ", tekst: "\n" }), 400);
  const a = ok(await call("POST", "/api/notities", { titel: "Wifi", tekst: "code:\n1234" })), b = ok(await call("POST", "/api/notities", { tekst: "Alleen tekst" }));
  assert.ok(!("tekst" in a), "de tekst staat niet in het bewaarde antwoord");
  ok(await call("PATCH", `/api/notities/${a.id}`, { vast: true }));
  const items = ok(await call("GET", "/api/notities")).items; assert.deepEqual(items.map((n: any) => [n.id, n.begin]), [[a.id, "code: 1234"], [b.id, "Alleen tekst"]]);
  const nieuw = ok(await call("PATCH", `/api/notities/${a.id}`, { tekst: "code: 5678", basis: a.gewijzigd })); assert.ok(nieuw.gewijzigd > a.gewijzigd);
  ok(await call("PATCH", `/api/notities/${a.id}`, { tekst: "oud", basis: a.gewijzigd }), 409); ok(await call("PATCH", `/api/notities/${a.id}`, { tekst: "oud" }), 400);
  assert.equal(ok(await call("GET", `/api/notities/${a.id}`)).tekst, "code: 5678");
  assert.equal(ok(await call("GET", "/api/notities?q=5678")).totaal, 1);
  ok(await call("DELETE", `/api/notities/${a.id}`)); assert.equal(ok(await call("GET", "/api/notities?prullenbak=1")).items[0].id, a.id);
  ok(await call("PATCH", `/api/notities/${a.id}`, { tekst: "x", basis: nieuw.gewijzigd }), 409);
  ok(await call("POST", `/api/notities/${a.id}/terugzetten`, {})); ok(await call("DELETE", `/api/notities/${a.id}`)); ok(await call("DELETE", `/api/notities/${a.id}`)); ok(await call("GET", `/api/notities/${a.id}`), 404);
  // Na dertig dagen gaat het vanzelf weg.
  ok(await call("DELETE", `/api/notities/${b.id}`)); purgeTaken(Date.now() + 29 * DAY); assert.equal(db.prepare("SELECT COUNT(*) FROM user_notes").pluck().get(), 1);
  purgeTaken(Date.now() + 31 * DAY); assert.equal(db.prepare("SELECT COUNT(*) FROM user_notes").pluck().get(), 0);
});

test("een herinnering gaat één keer af, zonder de taak in het seintje, en niet als de taak klaar of weg is", async () => {
  const seen: Buffer[] = [], server = http.createServer((q, r) => { const c: Buffer[] = []; q.on("data", (x) => c.push(x)); q.on("end", () => { seen.push(Buffer.concat(c)); r.writeHead(201).end(); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); allowPrivatePushForTests(true);
  try {
    const key = crypto.createECDH("prime256v1").generateKeys().toString("base64url");
    ok(await call("POST", "/api/push/subscriptions", { endpoint: `http://127.0.0.1:${(server.address() as any).port}/up`, p256dh: key, auth: crypto.randomBytes(16).toString("base64url") }));
    const at = Date.now() + 60_000, t = await taak({ titel: "Tandarts bellen", herinnering: at }), klaar = await taak({ titel: "Klaar", herinnering: at }), weg = await taak({ titel: "Weg", herinnering: at });
    ok(await call("POST", `/api/taken/${klaar.id}/klaar`, { klaar: true })); ok(await call("DELETE", `/api/taken/${weg.id}`));
    assert.deepEqual(ok(await call("GET", "/api/taken/herinneringen")), [{ id: t.id, titel: "Tandarts bellen", datum: null, herinnering: at }]);
    assert.deepEqual([drainReminders(at - 1), drainReminders(at), drainReminders(at + 1)], [0, 1, 0]);
    for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(seen.length, 1); assert.ok(!seen[0].toString("latin1").includes("Tandarts"));
    // Uitstellen: dan gaat hij opnieuw af. Alleen de titel wijzigen: niet.
    ok(await call("PATCH", `/api/taken/${t.id}`, { titel: "Tandarts mailen" })); assert.equal(drainReminders(at + 2), 0);
    ok(await call("PATCH", `/api/taken/${t.id}`, { herinnering: at + 5000 })); assert.equal(drainReminders(at + 5000), 1);
  } finally { server.close(); }
});

test("zolang een server nog niet is bijgewerkt, schrijft niets in de nieuwe tabellen", async () => {
  await taak({ titel: "Al gemaakt", herinnering: Date.now() - 1 }); const echt = runtime.featureMissing;
  (runtime as any).featureMissing = (f: string) => f === "taken-v1";
  try {
    ok(await call("POST", "/api/taken", { titel: "x" }), 503); ok(await call("POST", "/api/notities", { titel: "x" }), 503);
    assert.equal(drainReminders(), 0); assert.deepEqual(await titels(), ["Al gemaakt"]);
  } finally { (runtime as any).featureMissing = echt; }
});

test("de export bevat taken, lijsten en notities", async () => {
  ok(await call("POST", "/api/notities", { titel: "Mee", tekst: "naar buiten" })); await taak({ titel: "Ook mee" });
  const r = await call("GET", "/api/export/download"); assert.equal(r.statusCode, 200);
  const zip = path.join(tmp, "export.zip"); fs.writeFileSync(zip, r.rawPayload);
  const { execFileSync } = await import("node:child_process");
  const m = JSON.parse(execFileSync("unzip", ["-p", zip, "metadata.json"]).toString());
  assert.deepEqual([m.notes[0].body, m.tasks[0].title, m.taskLists], ["naar buiten", "Ook mee", []]);
});
