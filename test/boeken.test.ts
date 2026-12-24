import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-boeken-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "boek.test"; process.env.MAIL_FROM = "owner@boek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setLinks } = await import("../src/bestanden/linkslot.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { STANDAARD, vrij } = await import("../src/calendar/boeken.js");
const { utcToWall, wallToUtc } = await import("../src/calendar/recurrence.js");
const { defaultCalendar } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ip = 0;
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const gast = (url: string, velden?: Record<string, string>) => app.inject({ method: velden ? "POST" : "GET", url, remoteAddress: `203.0.113.${(ip = (ip + 1) % 250) + 1}`, ...(velden ? { payload: new URLSearchParams(velden).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } } : {}) });
const afspraak = (o: Record<string, unknown>) => call("POST", "/api/events", { title: "Tandarts, geheim", ...o }).then((r) => ok(r).id as number);
const eerste = (html: string, soort: string) => Number(new RegExp(`\\?${soort}=(\\d+)`).exec(html)?.[1]);

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); setMailOut(true); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("vrije momenten: werktijd, pauze, hele dagen, herhaling en zomertijd", async () => {
  const k = { ...STANDAARD, duur: 60, vooraf: 0, weken: 2 }, nu = Date.UTC(2027, 2, 22, 5); // maandag, een week voor de zomertijd
  const uur = (dag: number, u: number) => wallToUtc(Date.UTC(2027, 2, dag, u), k.tz), op = (dag: number, o = {}) => (vrij(1, { ...k, ...o }, nu).get(Date.UTC(2027, 2, dag)) ?? []).map((t) => new Date(utcToWall(t, k.tz)).getUTCHours());
  assert.deepEqual(op(22), [9, 10, 11, 12, 13, 14, 15, 16]); assert.deepEqual(op(27), [], "zaterdag"); assert.deepEqual(op(29), [9, 10, 11, 12, 13, 14, 15, 16], "na de zomertijd");
  await afspraak({ start: uur(22, 11), end: uur(22, 12), rrule: "FREQ=WEEKLY", tz: k.tz });
  assert.deepEqual(op(22), [9, 10, 12, 13, 14, 15, 16]); assert.deepEqual(op(29), [9, 10, 12, 13, 14, 15, 16]); assert.deepEqual(op(22, { pauze: 15 }), [9, 13, 14, 15, 16]);
  await afspraak({ start: Date.UTC(2027, 2, 24), end: Date.UTC(2027, 2, 25), all_day: true }); assert.deepEqual(op(24), []); assert.equal(op(24, { heledag: false }).length, 8); assert.equal(op(25).length, 8);
  assert.equal(op(22, { vooraf: 8 }).join(), "14,15,16"); db.prepare("DELETE FROM events").run();
});

test("de link: uit tot de eigenaar links aanzet, en niets uit je agenda te zien", async () => {
  ok(await call("POST", "/api/boeken", { titel: "Kennismaken" }), 403); setLinks(true);
  ok(await call("POST", "/api/boeken", { titel: "Kennismaken", dagen: [] }), 400); ok(await call("POST", "/api/boeken", { titel: "Kennismaken", van: 600, tot: 610 }), 400); ok(await call("POST", "/api/boeken", { titel: " " }), 400);
  const p = ok(await call("POST", "/api/boeken", { titel: "Kennismaken <b>", dagen: [0, 1, 2, 3, 4, 5, 6], plaats: "Kantoor" })), pad = new URL(p.url).pathname;
  await afspraak({ start: Date.now(), end: Date.now() + 40 * 864e5 }).then((id) => db.prepare("UPDATE events SET end=start+3600000 WHERE id=?").run(id));
  const dagen = (await gast(pad)).body; assert.match(dagen, /Kennismaken &lt;b&gt;/); assert.doesNotMatch(dagen, /Tandarts|geheim/); assert.ok(eerste(dagen, "dag"));
  ok(await call("PATCH", `/api/boeken/${p.id}`, { aan: false })); assert.equal((await gast(pad)).statusCode, 404); ok(await call("PATCH", `/api/boeken/${p.id}`, { aan: true }));
  setLinks(false); assert.equal((await gast(pad)).statusCode, 404); setLinks(true); assert.equal((await gast("/d/afspraak/AAAAAAAAAAAAAAAAAAAAAA")).statusCode, 404);
});

test("een moment kiezen, maar één keer, met een melding en zonder mail; bekijken, verzetten en afzeggen", async () => {
  const p = ok(await call("GET", "/api/boeken")).paginas[0], pad = new URL(p.url).pathname, dag = eerste((await gast(pad)).body, "dag"), tijd = eerste((await gast(`${pad}?dag=${dag}`)).body, "tijd");
  assert.match((await gast(`${pad}?tijd=${tijd}`)).body, /name="contact"/); const velden = { tijd: String(tijd), naam: "Jan <Jansen>", contact: "jan@ver.test", opmerking: "Over de tuin" };
  assert.equal((await gast(pad, { ...velden, naam: "" })).statusCode, 400); assert.equal((await gast(pad, { ...velden, website: "x" })).statusCode, 400); assert.equal((await gast(pad, { ...velden, tijd: String(tijd + 60_000) })).statusCode, 409);
  const [a, b] = await Promise.all([gast(pad, velden), gast(pad, velden)]); assert.deepEqual([a.statusCode, b.statusCode].sort(), [303, 409]); const mijn = (a.statusCode === 303 ? a : b).headers.location as string;
  const e = db.prepare("SELECT * FROM events WHERE title LIKE 'Jan%'").get() as any; assert.equal(e.title, "Jan <Jansen>: Kennismaken <b>"); assert.equal(e.start, tijd); assert.equal(e.end - e.start, 30 * 60_000); assert.equal(e.description, "jan@ver.test\n\nOver de tuin"); assert.equal(e.calendar_id, defaultCalendar(1));
  assert.match(db.prepare("SELECT titel FROM meldingen WHERE soort='agenda.boeking'").pluck().get() as string, /Jan <Jansen> heeft een afspraak gemaakt/); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0, "er gaat nooit mail uit");
  assert.match((await gast(mijn)).body, /staat vast/); assert.equal(ok(await call("GET", "/api/boeken")).paginas[0].open, 1);
  ok(await call("PATCH", `/api/events/${e.id}`, { description: "Lastige klant", start: tijd + 864e5, end: tijd + 864e5 + 1800_000 })); const ics = (await gast(`${mijn}/afspraak.ics`)).body; assert.match(ics, /BEGIN:VEVENT/); assert.doesNotMatch(ics + (await gast(mijn)).body, /Lastige/);
  assert.equal((await gast(mijn, {})).statusCode, 303); assert.match((await gast(mijn)).body, /afgezegd/); assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE id=?").pluck().get(e.id), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='agenda.boeking'").pluck().get(), 2);
  const [tweede] = [await gast(pad, velden)]; db.prepare("DELETE FROM events WHERE title LIKE 'Jan%'").run(); assert.match((await gast(tweede.headers.location as string)).body, /gaat niet door/);
});

test("niet te veel van één plek, en alleen je eigen pagina's", async () => {
  const p = ok(await call("GET", "/api/boeken")).paginas[0], pad = new URL(p.url).pathname, zelfde = () => app.inject({ method: "POST", url: pad, remoteAddress: "198.51.100.9", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "naam=a&contact=b&tijd=1" });
  for (let i = 0; i < 5; i++) assert.equal((await zelfde()).statusCode, 409); assert.equal((await zelfde()).statusCode, 429);
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); const t = createToken({ id: 2, sessionGen: 0 } as never);
  assert.deepEqual(ok(await call("GET", "/api/boeken", undefined, t)).paginas, []); ok(await call("PATCH", `/api/boeken/${p.id}`, { aan: false }, t), 404); ok(await call("DELETE", `/api/boeken/${p.id}`, undefined, t), 404); ok(await call("POST", "/api/boeken", { titel: "X", agenda: defaultCalendar(1) }, t), 400);
  ok(await call("DELETE", `/api/boeken/${p.id}`)); assert.equal((await gast(pad)).statusCode, 404);
});
