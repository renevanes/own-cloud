/** Agenda's van de telefoon bijhouden: kiezen, alleen sturen wat nieuw is, wat op de telefoon weg is, twee telefoons, en overnemen met herinneringen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tbij-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { bijhoudenRonde, kijkNu } = await import("../src/bijhouden/index.js");

const EEN = "a1".repeat(8), TWEE = "b2".repeat(8), DAG = 864e5, NU = Date.now();
type Antwoord = { id: string; gekozen: boolean; agendas: { id: number; extern: string; merk: string | null }[] };
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const werk = { extern: "com.google|rene@gmail.test", naam: "rene@gmail.test", kleur: "#0078d4", eigen: true, voorstel: true }, club = { extern: "com.google|club@group.test", naam: "Club", eigen: false, voorstel: false };
const meld = (toestel = EEN, agendas = [werk, club]) => doe("POST", `/api/bijhouden/telefoon/${toestel}`, { agendas }) as Promise<Antwoord>;
const bron = async () => (await doe("GET", "/api/bijhouden")).bronnen[0], plek = async (naam: string) => (await bron()).plekken.find((p: { naam: string }) => p.naam === naam);
const stempel = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
const vers = (n: string | number) => String(n).padStart(16, "0");
const ics = (id: string, titel: string, start: number, extra: string[] = []) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${id}`, `DTSTART:${stempel(start)}`, `DTEND:${stempel(start + 36e5)}`, `SUMMARY:${titel}`, ...extra, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
/** Wat de app in één ronde doet: `staat` is wat er op de telefoon staat. */
async function stuur(id: number, staat: Record<string, [string, string]>, toestel = EEN, merk = vers(Object.values(staat).map(([v]) => v.slice(-3)).join("").slice(0, 16))) {
  const pad = `/api/bijhouden/telefoon/${toestel}/${id}`, { stand } = await doe("GET", pad), nieuw = Object.entries(staat).filter(([k, [v]]) => stand[k] !== v).map(([k, [versie, tekst]]) => ({ id: k, versie, ics: tekst }));
  if (nieuw.length) await doe("POST", pad, { afspraken: nieuw });
  await doe("POST", `${pad}/klaar`, { ids: Object.keys(staat), merk }); return nieuw.map((n) => n.id);
}
const titels = (doel: number) => db.prepare("SELECT title FROM events WHERE calendar_id = ? ORDER BY start, title").pluck().all(doel) as string[];

before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const staat: Record<string, [string, string]> = {
  tand: [vers(1), ics("tand", "Tandarts", NU + 3 * DAG)], sport: [vers(2), ics("sport", "Sporten", NU - 60 * DAG, ["RRULE:FREQ=WEEKLY"])],
  lang: [vers(3), ics("lang", "Lang geleden", NU - 90 * DAG)], cursus: [vers(4), ics("cursus", "Cursus", NU - 200 * DAG, ["RRULE:FREQ=WEEKLY;COUNT=5"])],
};
let doel = 0, id = 0;

test("de telefoon noemt zijn agenda's; ophalen begint pas als iemand kiest", async () => {
  const eerst = await meld(); assert.deepEqual([eerst.gekozen, eerst.agendas], [false, []]);
  const b = await bron(); assert.deepEqual([b.id, b.naam, b.telefoon, b.fout, b.lezen], [eerst.id, "Je telefoon", true, null, false]);
  assert.deepEqual(b.plekken.map((p: { naam: string; voorstel: boolean; eigen: boolean }) => [p.naam, p.voorstel, p.eigen]), [["rene@gmail.test", true, true], ["Club", false, false]]);
  assert.equal((await doe("GET", "/api/koppelingen")).koppelingen.length, 0); // geen dienst waar je inlogt
  id = (await plek("rene@gmail.test")).id; await doe("GET", `/api/bijhouden/telefoon/${EEN}/${id}`, undefined, 404); await doe("PUT", `/api/bijhouden/${b.id}`, { aan: [id] });
  const daarna = await meld(); assert.deepEqual([daarna.gekozen, daarna.agendas], [true, [{ id, extern: werk.extern, merk: null }]]); await doe("GET", `/api/bijhouden/telefoon/${TWEE}/${id}`, undefined, 404);
});

test("alleen wat nieuw of anders is gaat over, zonder herinneringen, en de app zet het niet terug op dezelfde telefoon", async () => {
  assert.equal((await stuur(id, staat)).length, 4); doel = (await plek("rene@gmail.test")).doel; assert.deepEqual(titels(doel), ["Cursus", "Lang geleden", "Sporten", "Tandarts"]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE reminder_min IS NOT NULL").pluck().get(), 0); assert.deepEqual((await meld()).agendas[0].merk, vers("001002003004"));
  staat.tand = [vers(5), ics("tand", "Tandarts, later", NU + 4 * DAG)]; assert.deepEqual(await stuur(id, staat), ["tand"]); assert.ok(titels(doel).includes("Tandarts, later"));
  const zoek = (extra: string) => doe("GET", `/api/events?from=${NU}&to=${NU + 10 * DAG}${extra}`); assert.ok((await zoek("")).length >= 2); assert.equal((await zoek(`&toestel=${EEN}`)).length, 0); assert.ok((await zoek(`&toestel=${TWEE}`)).length >= 2);
  // Onze eigen rondes en "Nu bijwerken" blijven er van af.
  kijkNu(); await bijhoudenRonde(); await doe("POST", `/api/bijhouden/${(await bron()).id}/nu`); assert.deepEqual([(await bron()).fout, (await plek("rene@gmail.test")).fout, (await bron()).lezen], [null, null, false]);
  assert.equal((await meld()).agendas[0].merk, vers("005002003004"));
});

test("weg op de telefoon is hier ook weg, behalve wat langer dan een maand geleden was", async () => {
  const { sport, ...rest } = staat; await stuur(id, { tand: rest.tand }); assert.deepEqual(titels(doel), ["Cursus", "Lang geleden", "Tandarts, later"]);
  await stuur(id, { tand: rest.tand, sport }); assert.equal(titels(doel).length, 4);
});

test("ineens veel weg: eerst een dag wachten, en terug is terug", async () => {
  const veel = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`v${i}`, [vers(100 + i), ics(`v${i}`, `Afspraak ${i}`, NU + (i + 1) * DAG)] as [string, string]])), alles = { tand: staat.tand, sport: staat.sport, ...veel }, half = { tand: staat.tand };
  await stuur(id, alles, EEN, vers(9)); assert.equal(titels(doel).length, 34); await stuur(id, half, EEN, vers(8)); assert.equal(titels(doel).length, 34); assert.equal((await meld()).agendas[0].merk, null);
  assert.deepEqual(await stuur(id, alles, EEN, vers(9)), []); assert.equal(db.prepare("SELECT COUNT(*) FROM bijhouden_ding WHERE weg <> 0").pluck().get(), 0);
  await stuur(id, half); db.prepare("UPDATE bijhouden_ding SET weg = weg - ? WHERE weg <> 0").run(DAG); await stuur(id, half); assert.deepEqual(titels(doel), ["Cursus", "Lang geleden", "Tandarts, later"]);
});

test("een tweede telefoon met dezelfde agenda: niets dubbel, en hij neemt het over als de eerste stil is", async () => {
  assert.deepEqual((await meld(TWEE)).agendas, []); assert.equal((await bron()).plekken.length, 2);
  db.prepare("UPDATE bijhouden_plek SET gekeken = gekeken - ?").run(8 * DAG); assert.equal((await meld(TWEE)).agendas[0].id, id); assert.deepEqual((await meld()).agendas, []);
  assert.deepEqual(await stuur(id, { tand: staat.tand }, TWEE), []);
  // Staat hij daar niet meer, dan mag de eerste meteen weer.
  await meld(TWEE, [club]); assert.equal((await plek("rene@gmail.test")).weg, true); assert.equal((await meld()).agendas[0].id, id); assert.equal((await plek("rene@gmail.test")).weg, false);
});

test("al dagen stil: dat hoor je op het scherm", async () => {
  db.prepare("UPDATE bijhouden_bron SET gekeken = gekeken - ?").run(4 * DAG); assert.match((await bron()).fout, /al een paar dagen niets/); await meld(); assert.equal((await bron()).fout, null);
});

test("overnemen: alles komt nog één keer, met herinneringen, en is daarna van jezelf", async () => {
  await doe("POST", `/api/bijhouden/plek/${id}/overnemen`); assert.equal((await plek("rene@gmail.test")).over, true); assert.deepEqual(await stuur(id, { tand: staat.tand }), ["tand"]);
  assert.equal(db.prepare("SELECT reminder_min FROM events WHERE title = 'Tandarts, later'").pluck().get(), 15); assert.equal(db.prepare("SELECT COUNT(*) FROM agenda_volgen WHERE calendar_id = ?").pluck().get(doel), 0);
  assert.equal((await plek("rene@gmail.test")).aan, false); assert.equal(titels(doel).length, 3); assert.deepEqual((await meld()).agendas, []);
  // Is de telefoon al een tijd stil, dan wachten we niet op hem.
  const c = (await plek("Club")).id; await doe("PUT", `/api/bijhouden/${(await bron()).id}`, { aan: [c] }); await meld(); await doe("POST", `/api/bijhouden/plek/${c}/overnemen`, undefined, 400);
  await stuur(c, { x: [vers(7), ics("x", "Wedstrijd", NU + DAG)] }); db.prepare("UPDATE bijhouden_plek SET gekeken = gekeken - ? WHERE id = ?").run(2 * DAG, c); await doe("POST", `/api/bijhouden/plek/${c}/overnemen`); assert.equal((await plek("Club")).aan, false);
});
