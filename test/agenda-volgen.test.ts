import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-volgen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "volg.test"; process.env.MAIL_FROM = "owner@volg.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { defaultCalendar } = await import("../src/users.js");
const { veiligAdres, haalOp, lokaalVoorTests } = await import("../src/veiligophalen.js");
const { bronnen, feestdagen, pasen, vakantiesUit, volgRonde, werkBij } = await import("../src/calendar/volgen.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, site: http.Server, basis: string, agenda = "", type = "text/calendar", status = 200;
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const ics = (...e: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...e.flatMap((x) => ["BEGIN:VEVENT", `DTSTAMP:${Date.now()}`, ...x, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const titels = (id: number) => db.prepare("SELECT title FROM events WHERE calendar_id = ? ORDER BY start, id").pluck().all(id) as string[];
const dag = (ms: number) => new Date(ms).toISOString().slice(0, 10);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  site = http.createServer((req, res) => { if (req.url === "/door") return res.writeHead(302, { location: "/agenda.ics" }).end(); if (req.url === "/intern") return res.writeHead(302, { location: "https://10.0.0.1/" }).end(); if (req.url === "/groot") return res.end("x".repeat(5000));
    if (req.url === "/vakanties") return res.end(VAKANTIE); res.writeHead(status, { "content-type": type }).end(agenda); });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`; bronnen.vakanties = `${basis}/vakanties`;
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const VAKANTIE = JSON.stringify([{ content: [{ schoolyear: "2026-2027", vacations: [
  { type: " Herfstvakantie ", regions: [{ region: "noord", startdate: "2026-10-09T22:00:00.000Z", enddate: "2026-10-18T21:59:00.000Z" }, { region: "zuid", startdate: "2026-10-16T22:00:00.000Z", enddate: "2026-10-25T22:59:00.000Z" }] },
  { type: "Kerstvakantie", regions: [{ region: "heel Nederland", startdate: "2026-12-18T23:00:00.000Z", enddate: "2027-01-02T23:00:00.000Z" }] }] }] }]);

test("pasen, feestdagen en schoolvakanties op de goede dag", () => {
  assert.deepEqual([2024, 2025, 2026, 2027, 2038].map((j) => dag(pasen(j))), ["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2038-04-25"]);
  const f = new Map(feestdagen(2025).map(([n, d]) => [n, dag(d)])); assert.equal(f.get("Koningsdag"), "2025-04-26"); assert.equal(f.get("Hemelvaartsdag"), "2025-05-29"); assert.equal(f.get("Tweede pinksterdag"), "2025-06-09");
  const v = vakantiesUit(VAKANTIE, "noord"); assert.deepEqual(v.map((e) => [e.title, dag(e.start), dag(e.end)]), [["Herfstvakantie", "2026-10-10", "2026-10-19"], ["Kerstvakantie", "2026-12-19", "2027-01-04"]]);
  assert.throws(() => vakantiesUit("<html>", "noord")); assert.throws(() => vakantiesUit("[]", "noord"));
});

test("alleen adressen op internet, ook na een doorverwijzing, en niet te groot", async () => {
  assert.equal(veiligAdres("webcal://club.example/a.ics").href, "https://club.example/a.ics"); assert.equal(veiligAdres("http://club.example/a").href, "https://club.example/a");
  for (const fout of ["https://10.0.0.1/", "https://[::1]/", "https://localhost/", "https://router.local/", "ftp://x.example/", "https://a:b@x.example/", "file:///etc/passwd", "zomaar", "https://169.254.169.254/latest", "https://2130706433/"]) assert.throws(() => veiligAdres(fout === "https://2130706433/" ? "https://0x0a000001/" : fout), undefined, fout);
  assert.equal((await haalOp(`${basis}/groot`)).tekst.length, 5000); await assert.rejects(haalOp(`${basis}/groot`, { max: 100 }), /te groot/); await assert.rejects(haalOp(`${basis}/intern`), /niet via internet/);
  lokaalVoorTests(false); await assert.rejects(haalOp(`${basis}/agenda.ics`)); lokaalVoorTests(true);
});

test("een agenda volgen: bijhouden, niet wijzigen, en je eigen afspraken blijven van jou", async () => {
  const eigen = defaultCalendar(1), start = Date.UTC(2027, 0, 5, 9);
  ok(await call("POST", "/api/calendar/import", { ics: ics(["UID:zelfde", "DTSTART:20270105T090000Z", "SUMMARY:Van mij"]), calendar_id: eigen }));
  agenda = ics(["UID:zelfde", "DTSTART:20270105T090000Z", "SUMMARY:Van de club", "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "END:VALARM"], ["UID:reeks", "DTSTART:20270106T090000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Training"], ["UID:reeks", "RECURRENCE-ID:20270113T090000Z", "DTSTART:20270114T090000Z", "SUMMARY:Training verzet"]);
  const { id, afspraken } = ok(await call("POST", "/api/agenda-volgen", { soort: "adres", bron: `${basis}/door`, naam: "Club" })); assert.equal(afspraken, 3);
  assert.equal(db.prepare("SELECT title FROM events WHERE uid='zelfde'").pluck().get(), "Van mij"); assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE reminder_min IS NOT NULL").pluck().get(), 0);
  assert.deepEqual(ok(await call("GET", `/api/events?from=${start - 864e5}&to=${start + 30 * 864e5}`)).filter((e: any) => e.calendar_id === id).map((e: any) => [e.title, dag(e.occurrence_start)]), [["Van de club", "2027-01-05"], ["Training", "2027-01-06"], ["Training verzet", "2027-01-14"], ["Training", "2027-01-20"]]);
  const c = ok(await call("GET", "/api/calendars")).find((x: any) => x.id === id); assert.deepEqual([c.role, c.volgt.soort, c.volgt.bron, c.volgt.fout], ["read", "adres", "127.0.0.1", null]);
  const e = db.prepare("SELECT id, updated FROM events WHERE calendar_id = ?").all(id) as any[];
  ok(await call("PATCH", `/api/events/${e[0].id}`, { title: "x" }), 404); ok(await call("DELETE", `/api/events/${e[0].id}`), 404); ok(await call("POST", "/api/events", { title: "x", start, end: start, calendar_id: id }), 400); ok(await call("PUT", `/api/events/${e[0].id}/guests`, { guests: ["a@b.test"] }), 403);
  assert.equal((await app.inject({ method: "PUT" as any, url: `/dav/calendars/1/${id}/x.ics`, headers: { authorization: `Bearer ${token}`, "content-type": "text/calendar" }, payload: ics(["UID:x", "DTSTART:20270105T090000Z", "SUMMARY:x"]) })).statusCode, 403);
  // Alleen een nieuw tijdstempel: niets geschreven. Eén afspraak anders: alleen die.
  agenda = agenda.replace(/DTSTAMP:\d+/g, "DTSTAMP:20260101T000000Z"); await werkBij(id); assert.deepEqual(db.prepare("SELECT id, updated FROM events WHERE calendar_id = ?").all(id), e);
  agenda = agenda.replace("Van de club", "Feest"); await new Promise((r) => setTimeout(r, 5)); await werkBij(id);
  const na = db.prepare("SELECT id, updated FROM events WHERE calendar_id = ?").all(id) as any[]; assert.deepEqual(na.filter((x, i) => x.updated !== e[i].updated).length, 1);
  // Even stuk: wat er stond blijft staan, met de reden erbij.
  type = "text/html"; const goed = agenda; agenda = "<html>"; await werkBij(id); assert.equal(titels(id).length, 3); assert.match(ok(await call("GET", "/api/calendars")).find((x: any) => x.id === id).volgt.fout, /webpagina/);
  ok(await call("POST", "/api/agenda-volgen", { soort: "adres", bron: `${basis}/pagina` }), 400); assert.equal(ok(await call("GET", "/api/calendars")).length, 2);
  type = "text/calendar"; agenda = goed.replace(/BEGIN:VEVENT\r\nDTSTAMP:\w+\r\nUID:reeks[\s\S]*?END:VEVENT\r\n/g, ""); assert.equal(ok(await call("POST", `/api/agenda-volgen/${id}/nu`)).fout, null); assert.deepEqual(titels(id), ["Feest"]);
  ok(await call("POST", "/api/agenda-volgen", { soort: "adres", bron: `${basis}/door` }), 409);
  ok(await call("DELETE", `/api/calendars/${eigen}`), 400); ok(await call("DELETE", `/api/calendars/${id}`)); assert.equal(db.prepare("SELECT COUNT(*) FROM agenda_volgen").pluck().get(), 0); assert.deepEqual(titels(id), []);
});

test("schoolvakanties en feestdagen", async () => {
  ok(await call("POST", "/api/agenda-volgen", { soort: "vakanties", bron: "mars" }), 400);
  const v = ok(await call("POST", "/api/agenda-volgen", { soort: "vakanties", bron: "zuid" })); assert.deepEqual(titels(v.id), ["Herfstvakantie", "Kerstvakantie"]);
  const f = ok(await call("POST", "/api/agenda-volgen", { soort: "feestdagen" })); assert.equal(f.afspraken, 44); ok(await call("POST", "/api/agenda-volgen", { soort: "feestdagen" }), 409);
});

test("verjaardagen komen vanzelf uit je contacten, met leeftijd en een melding op de dag zelf", async () => {
  const nu = Date.UTC(2027, 1, 28, 8, 5); // 9.05 uur in Nederland
  ok(await call("POST", "/api/contacts", { name: "Anna", details: { verjaardag: "1984-02-29" } })); ok(await call("POST", "/api/contacts", { name: "Bram", details: { verjaardag: "--07-01" } }));
  await volgRonde(nu); const id = db.prepare("SELECT calendar_id FROM agenda_volgen WHERE soort='verjaardagen'").pluck().get() as number;
  assert.ok(titels(id).includes("Anna wordt 43")); assert.ok(titels(id).includes("Verjaardag van Bram")); assert.equal(dag(db.prepare("SELECT start FROM events WHERE title='Anna wordt 44'").pluck().get() as number), "2028-02-29");
  await volgRonde(nu + 60_000); const m = db.prepare("SELECT titel FROM meldingen WHERE soort='agenda.verjaardag'").pluck().all(); assert.deepEqual(m, ["Anna wordt 43"]);
  const c = ok(await call("GET", "/api/contacts")).find((x: any) => x.name === "Bram"); ok(await call("DELETE", `/api/contacts/${c.id}`)); await volgRonde(nu); assert.ok(!titels(id).some((t) => t.includes("Bram")));
  ok(await call("DELETE", `/api/calendars/${id}`)); ok(await call("POST", "/api/contacts", { name: "Els", details: { verjaardag: "1990-01-01" } })); await volgRonde(nu);
  assert.equal(db.prepare("SELECT COUNT(*) FROM agenda_volgen WHERE soort='verjaardagen'").pluck().get(), 0);
  ok(await call("POST", "/api/agenda-volgen", { soort: "verjaardagen" }));
});
