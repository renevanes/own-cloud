/** Samen plannen: wat een ander van je agenda ziet, een moment dat iedereen past, en ruimtes die niet dubbel bezet raken. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "samen-plannen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", tim = "", sanneId = 0, timId = 0, zaal = 0, auto = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const UUR = 3600e3, DAG = 24 * UUR;
/** Een maandag in januari van volgend jaar, middernacht in Nederland (wintertijd): altijd nog te komen, want een ruimte is alleen bezet door wat nog komt. */
const ACHT = Date.UTC(new Date().getUTCFullYear() + 1, 0, 8), MA = ACHT + ((8 - new Date(ACHT).getUTCDay()) % 7) * DAG - UUR;
const om = (dag: number, uur: number) => MA + dag * DAG + uur * UUR;
const maak = async (token: string, title: string, start: number, end: number, extra = {}) => ok(await call("POST", "/api/events", { title, start, end, tz: "Europe/Amsterdam", ...extra }, token)).id as number;
const boek = (id: number, ruimtes: number[], token = owner) => call("PUT", `/api/events/${id}/ruimtes`, { ruimtes }, token);
const bij = async (id: number, token = owner) => ok(await call("GET", `/api/events/${id}/ruimtes`, undefined, token)).ruimtes;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  zaal = ok(await call("POST", "/api/ruimtes", { naam: " Zaal 1 ", plekken: 8 })).id; auto = ok(await call("POST", "/api/ruimtes", { naam: "Auto", soort: "ding" })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wanneer iemand bezet is zie je pas als diegene dat wil, en nooit waarmee", async () => {
  await maak(sanne, "Geheime tandarts", om(0, 9), om(0, 10)); await maak(sanne, "Direct erna", om(0, 10), om(0, 11)); await maak(sanne, "Vrije dag", MA + UUR + DAG, MA + UUR + 2 * DAG, { all_day: true });
  const zie = async () => ok(await call("GET", `/api/agenda/samen?mensen=${sanneId},${timId},999&van=${om(0, 0)}&tot=${om(2, 0)}`));
  let r = await zie(); assert.deepEqual(r.mensen.map((m: any) => [m.naam === "Sanne", m.deelt, m.bezet.length]), [[false, true, 0], [true, false, 0], [false, false, 0]]);
  ok(await call("POST", "/api/agenda/samen/vraag", { wie: sanneId })); ok(await call("POST", "/api/agenda/samen/vraag", { wie: sanneId }));
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = ? AND soort = 'agenda.vrijbezet'").pluck().get(sanneId), 1);
  ok(await call("PUT", "/api/beleid/mij", { id: "vrij-bezet", waarde: true }, sanne));
  r = await zie(); assert.deepEqual(r.mensen[1].bezet, [[om(0, 9), om(0, 11)]], "twee afspraken zijn één blok"); assert.deepEqual(r.mensen[1].heledag, [[om(1, 0), om(2, 0)]]);
  assert.doesNotMatch(JSON.stringify(r), /tandarts|erna|Vrije/);
});

test("een moment dat iedereen past", async () => {
  await maak(owner, "Overleg", om(0, 11), om(0, 12));
  const zoek = async (extra = "") => ok(await call("GET", `/api/agenda/samen/momenten?mensen=${sanneId},${timId}&van=${om(0, 0)}&tot=${om(7, 0)}&duur=60${extra}`));
  const r = await zoek(); assert.deepEqual(r.momenten.slice(0, 4).map((m: any) => (m.start - MA) / UUR), [12, 13, 14, 24 + 9]);
  assert.deepEqual([r.momenten[0].heledag, r.momenten[3].heledag, r.onbekend], [[], ["Sanne"], [{ id: timId, naam: "Tim" }]]);
  const id = await maak(tim, "Verhuizing", om(0, 12), om(0, 15)); ok(await boek(id, [zaal], tim));
  assert.deepEqual((await zoek(`&ruimtes=${zaal}`)).momenten.slice(0, 2).map((m: any) => (m.start - MA) / UUR), [15, 16]);
  assert.deepEqual((await zoek()).momenten[0].ruimtes, [auto], "de zaal is dan bezet, de auto niet");
  assert.equal((await zoek("&begin=540&eind=1020&weekend=true")).momenten.length, 12);
  assert.equal((await call("GET", `/api/agenda/samen/momenten?van=1&tot=${200 * DAG}&duur=30`)).statusCode, 400);
});

test("een ruimte raakt niet dubbel bezet, ook niet als je een afspraak verschuift", async () => {
  const a = await maak(owner, "Team", om(0, 14), om(0, 15)), r = await boek(a, [zaal, auto]); assert.equal(r.statusCode, 409); assert.ok(r.json().error.includes(`Zaal 1 is op ${new Date(MA + UUR).toISOString().slice(0, 10).split("-").reverse().join("-")} om 12:00 al bezet door Tim`), r.json().error);
  assert.deepEqual(await bij(a), [], "ook de auto niet");
  ok(await call("PATCH", `/api/events/${a}`, { start: om(0, 15), end: om(0, 16) })); assert.deepEqual(ok(await boek(a, [zaal, auto])).ruimtes, [zaal, auto]);
  assert.equal((await call("PATCH", `/api/events/${a}`, { start: om(0, 14), end: om(0, 15) })).statusCode, 409); assert.equal(ok(await call("GET", `/api/events/${a}`)).start, om(0, 15));
  assert.equal((await boek(a, [], sanne)).statusCode, 404); assert.equal((await boek(a, [999])).statusCode, 400);
  const d = ok(await call("GET", `/api/ruimtes/${zaal}?van=${om(0, 0)}&tot=${om(1, 0)}`, undefined, sanne));
  assert.deepEqual([d.naam, d.reserveringen.map((x: any) => [(x.van - MA) / UUR, x.ik])], ["Zaal 1", [[12, false], [15, false]]]); assert.doesNotMatch(JSON.stringify(d), /Team|Verhuizing/);
});

test("een reeks houdt de ruimte vast, ook als één keer verschuift, en na terugzetten", async () => {
  const wk = await maak(sanne, "Weekstart", om(2, 9), om(2, 10), { rrule: "FREQ=WEEKLY" }); ok(await boek(wk, [zaal], sanne));
  const laat = await maak(owner, "Later", om(2 + 21, 9), om(2 + 21, 10)); assert.equal((await boek(laat, [zaal])).statusCode, 409);
  const e = ok(await call("GET", `/api/events/${wk}`, undefined, sanne)), deel = { calendar_id: e.calendar_id, title: e.title, all_day: false, tz: "Europe/Amsterdam", rrule: e.rrule, occurrence: om(9, 9), deel: "een" };
  const los = ok(await call("POST", `/api/events/${wk}/reeks`, { ...deel, start: om(9, 13), end: om(9, 14) }, sanne)).id; assert.deepEqual(await bij(los, sanne), [zaal]);
  ok(await boek(await maak(owner, "Vrijgekomen", om(9, 9), om(9, 10)), [zaal]));
  assert.equal((await call("POST", `/api/events/${wk}/reeks`, { ...deel, occurrence: om(16, 9), start: om(9, 9), end: om(9, 10) }, sanne)).statusCode, 409);
  const { was } = ok(await call("DELETE", `/api/events/${wk}`, undefined, sanne)); assert.equal(db.prepare("SELECT COUNT(*) FROM event_ruimtes WHERE event_id IN (?, ?)").pluck().get(wk, los), 0);
  ok(await call("POST", "/api/events/terug", { was }, sanne));
  assert.equal(db.prepare("SELECT COUNT(*) FROM event_ruimtes r JOIN events e ON e.id = r.event_id WHERE e.title = 'Weekstart' AND r.ruimte_id = ?").pluck().get(zaal), 2);
});

test("alleen de eigenaar beheert ruimtes; verwijderen laat de afspraken staan", async () => {
  assert.equal((await call("POST", "/api/ruimtes", { naam: "Van mij" }, tim)).statusCode, 403); assert.equal((await call("DELETE", `/api/ruimtes/${zaal}`, undefined, tim)).statusCode, 403);
  ok(await call("PATCH", `/api/ruimtes/${zaal}`, { plekken: 10 })); assert.equal(ok(await call("GET", "/api/ruimtes", undefined, tim)).ruimtes[0].plekken, 10);
  const n = db.prepare("SELECT COUNT(*) FROM events").pluck().get(); ok(await call("DELETE", `/api/ruimtes/${zaal}`));
  assert.equal(db.prepare("SELECT COUNT(*) FROM events").pluck().get(), n); assert.equal(db.prepare("SELECT COUNT(*) FROM event_ruimtes WHERE ruimte_id = ?").pluck().get(zaal), 0);
  ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" })); assert.equal(db.prepare("SELECT COUNT(*) FROM settings WHERE key = ?").pluck().get(`beleid:mij:${sanneId}`), 0);
});

test("zien wie bezet is gebruikt een eigen index, dus een volle agenda maakt het niet traag", () => {
  const plan = (sql: string) => JSON.stringify(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1, 1));
  assert.match(plan("SELECT * FROM events WHERE calendar_id = ? AND rrule IS NULL AND end > ?"), /events_agenda_eind/);
  assert.match(plan("SELECT * FROM events WHERE calendar_id = ? AND rrule IS NOT NULL AND start < ?"), /events_agenda_reeks/);
});
