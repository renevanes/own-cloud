import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-reeks-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "reeks.test"; process.env.MAIL_FROM = "owner@reeks.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { defaultCalendar } = await import("../src/users.js");
const { utcToWall, wallToUtc } = await import("../src/calendar/recurrence.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, cal: number;
const TZ = "Europe/Amsterdam", op = (maand: number, dag: number, uur: number, min = 0) => wallToUtc(Date.UTC(2027, maand - 1, dag, uur, min), TZ);
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
/** Elke keer als "dag-maand uur titel", op de wandklok. */
const lijst = async () => ok(await call("GET", `/api/events?from=${op(3, 1, 0)}&to=${op(5, 1, 0)}`)).map((e: any) => { const d = new Date(utcToWall(e.occurrence_start, TZ)); return `${d.getUTCDate()}-${d.getUTCMonth() + 1} ${d.getUTCHours()} ${e.title}`; });
const maak = async (o = {}) => { db.prepare("DELETE FROM events").run(); return ok(await call("POST", "/api/events", { title: "Sport", start: op(3, 1, 19), end: op(3, 1, 20), rrule: "FREQ=WEEKLY;COUNT=6", tz: TZ, ...o })).id as number; };
const body = (o: object) => ({ calendar_id: cal, title: "Sport", all_day: false, tz: TZ, rrule: "FREQ=WEEKLY;COUNT=6", ...o });
const ALLES = ["1-3 19 Sport", "8-3 19 Sport", "15-3 19 Sport", "22-3 19 Sport", "29-3 19 Sport", "5-4 19 Sport"];

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); cal = defaultCalendar(1); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen deze keer: de rest van de reeks blijft staan, ook voor een agendaprogramma", async () => {
  const id = await maak(); assert.deepEqual(await lijst(), ALLES);
  const los = ok(await call("POST", `/api/events/${id}/reeks`, body({ deel: "een", occurrence: op(3, 15, 19), start: op(3, 16, 20), end: op(3, 16, 21), title: "Sport elders" }))).id; assert.notEqual(los, id);
  assert.deepEqual(await lijst(), ["1-3 19 Sport", "8-3 19 Sport", "16-3 20 Sport elders", "22-3 19 Sport", "29-3 19 Sport", "5-4 19 Sport"]);
  const uit = (await call("GET", "/api/calendar/export.ics")).body; assert.match(uit, /RECURRENCE-ID:20270315T180000Z/);
  ok(await call("POST", `/api/events/${id}/reeks`, body({ deel: "een", occurrence: op(3, 15, 19), start: op(3, 16, 20), end: op(3, 16, 21) })), 409);
  // De hele reeks een uur later: de losse keer hoort er nog bij en gaat mee weg met de reeks.
  ok(await call("POST", `/api/events/${id}/reeks`, body({ deel: "alles", occurrence: op(3, 29, 19), start: op(3, 29, 20), end: op(3, 29, 21) })));
  assert.deepEqual(await lijst(), ["1-3 20 Sport", "8-3 20 Sport", "16-3 20 Sport elders", "22-3 20 Sport", "29-3 20 Sport", "5-4 20 Sport"], "ook na de zomertijd");
  const { was } = ok(await call("DELETE", `/api/events/${id}`)); assert.deepEqual(await lijst(), []); assert.equal(was.length, 2);
  ok(await call("POST", "/api/events/terug", { was })); assert.equal((await lijst()).length, 6); ok(await call("POST", "/api/events/terug", { was })); assert.equal((await lijst()).length, 6, "nooit dubbel");
});

test("deze en volgende: de oude reeks stopt, de nieuwe telt verder", async () => {
  const id = await maak(); ok(await call("DELETE", `/api/events/${id}?occurrence=${op(4, 5, 19)}`));
  ok(await call("POST", `/api/events/${id}/reeks`, body({ deel: "volgend", occurrence: op(3, 22, 19), start: op(3, 23, 18), end: op(3, 23, 19), title: "Later" })));
  assert.deepEqual(await lijst(), ["1-3 19 Sport", "8-3 19 Sport", "15-3 19 Sport", "23-3 18 Later", "30-3 18 Later"], "nog drie keer, waarvan de laatste al weg was");
  const twee = await maak(); ok(await call("POST", `/api/events/${twee}/reeks`, body({ deel: "volgend", occurrence: op(3, 1, 19), start: op(3, 1, 19), end: op(3, 1, 20), title: "Nieuw" }))); assert.deepEqual(await lijst(), ALLES.map((x) => x.replace("Sport", "Nieuw")), "vanaf de eerste keer is de hele reeks");
});

test("verwijderen: één keer, deze en volgende, en terugzetten", async () => {
  const id = await maak();
  const een = ok(await call("DELETE", `/api/events/${id}?occurrence=${op(3, 8, 19)}`)).was; assert.equal((await lijst()).length, 5); ok(await call("POST", "/api/events/terug", { was: een })); assert.deepEqual(await lijst(), ALLES);
  const rest = ok(await call("DELETE", `/api/events/${id}?occurrence=${op(3, 15, 19)}&deel=volgend`)).was; assert.deepEqual(await lijst(), ALLES.slice(0, 2)); ok(await call("POST", "/api/events/terug", { was: rest })); assert.deepEqual(await lijst(), ALLES);
  ok(await call("DELETE", `/api/events/${id}?occurrence=${op(3, 1, 19)}&deel=volgend`)); assert.deepEqual(await lijst(), []);
});

test("hele dagen, een ander begin en geen rechten", async () => {
  const id = await maak({ all_day: true, start: Date.UTC(2027, 2, 1), end: Date.UTC(2027, 2, 2), rrule: "FREQ=WEEKLY;UNTIL=20270329" });
  ok(await call("POST", `/api/events/${id}/reeks`, body({ deel: "volgend", occurrence: Date.UTC(2027, 2, 15), all_day: true, start: Date.UTC(2027, 2, 15), end: Date.UTC(2027, 2, 16), title: "B", rrule: "FREQ=WEEKLY;UNTIL=20270329" })));
  assert.deepEqual((await lijst()).map((x: string) => x.replace(/ \d+ /, " ")), ["1-3 Sport", "8-3 Sport", "15-3 B", "22-3 B", "29-3 B"]);
  const uur = await maak(); ok(await call("POST", `/api/events/${uur}/reeks`, body({ deel: "alles", occurrence: op(3, 8, 19), all_day: true, start: Date.UTC(2027, 2, 9), end: Date.UTC(2027, 2, 10) }))); assert.deepEqual((await lijst()).slice(0, 2).map((x: string) => x.split(" ")[0]), ["2-3", "9-3"]);
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); const eigen = token; token = createToken({ id: 2, sessionGen: 0 } as never);
  ok(await call("POST", `/api/events/${uur}/reeks`, body({ deel: "een", occurrence: op(3, 9, 0), start: 0, end: 1 })), 404); ok(await call("POST", "/api/events/terug", { was: [{ uid: "x", calendar_id: cal, title: "x", start: 0, end: 1 }] }), 403); token = eigen;
});
