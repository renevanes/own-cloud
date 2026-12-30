/**
 * Afspraken van een ander met een einde dat niet kan. Van Rene, 30-12-2026: na het koppelen van zijn agenda bij Google stond een verjaardag tientallen keren op
 * elke dag, en in het venster van de afspraak lag het eind vóór het begin.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "einde-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const { eindVan, expand } = await import("../src/calendar/recurrence.js"), { exportIcs } = await import("../src/calendar/ics.js"), { defaultCalendar } = await import("../src/users.js");
type Rij = import("../src/calendar/recurrence.js").EventRow;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const DAG = 864e5, JARIG = Date.UTC(2014, 3, 5), jaar = new Date().getUTCFullYear() + 1, dag = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const rij = (extra: Partial<Rij>): Rij => ({ id: 1, uid: "x", calendar_id: 1, title: "Els is jarig!", description: null, location: null, start: JARIG, end: JARIG + DAG, all_day: 1, tz: null, rrule: "FREQ=YEARLY", exdates: "[]", reminder_min: null, ...extra });
const heelJaar = (e: Rij) => expand(e, Date.UTC(jaar, 0, 1), Date.UTC(jaar + 1, 0, 1)).map((k) => [dag(k.occurrence_start), dag(k.occurrence_end)]);

test("een verjaardag staat één keer per jaar op zijn eigen dag, wat de bron ook als einde geeft", () => {
  for (const end of [JARIG + DAG, JARIG, JARIG - DAG, 0, Date.UTC(2026, 3, 5), Date.UTC(2288, 3, 5), Date.UTC(9999, 11, 31)]) assert.deepEqual(heelJaar(rij({ end })), [[`${jaar}-04-05`, `${jaar}-04-06`]], dag(end));
});

test("een einde dat wel kan blijft zoals het is", () => {
  const start = JARIG, blijft = (e: Partial<Rij>) => assert.equal(eindVan(rij(e)), e.end, JSON.stringify(e));
  blijft({ end: start + 14 * DAG }); blijft({ end: start + 366 * DAG }); blijft({ end: start + 700 * DAG, rrule: "FREQ=YEARLY;INTERVAL=2" }); blijft({ end: start + 31 * DAG, rrule: "FREQ=MONTHLY" }); blijft({ end: start + 2 * DAG, rrule: "FREQ=DAILY" });
  blijft({ end: start + 4000 * DAG, rrule: null }); blijft({ end: start, all_day: 0 }); blijft({ end: start + 36e5, all_day: 0, rrule: "FREQ=WEEKLY" });
  assert.equal(eindVan(rij({ end: start - 36e5, all_day: 0 })), start); assert.equal(eindVan(rij({ end: start + 4000 * DAG, all_day: 0 })), start + 36e5);
});

test("ook wat al fout in je agenda staat komt goed in beeld: in de maand, in het venster en in een ander agendaprogramma", async () => {
  const cal = defaultCalendar(1), zet = db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, all_day, rrule, updated, user_id) VALUES (?,?,?,?,?,1,?,1,1) RETURNING id").pluck();
  const vraag = async (url: string) => { const r = await app.inject({ url, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const op = async (van: number, tot: number) => (await vraag(`/api/events?from=${van}&to=${tot}`)).map((e: { title: string }) => e.title) as string[];
  const kort = zet.get("kort", cal, "Kort", JARIG, JARIG, "FREQ=YEARLY"); zet.get("lang", cal, "Lang", JARIG, Date.UTC(2288, 3, 5), "FREQ=YEARLY"); zet.get("los", cal, "Los", Date.UTC(jaar, 5, 1), Date.UTC(jaar, 5, 1), null);
  assert.deepEqual(await op(Date.UTC(jaar, 11, 1), Date.UTC(jaar, 11, 31)), []); assert.deepEqual((await op(Date.UTC(jaar, 3, 1), Date.UTC(jaar, 3, 30))).sort(), ["Kort", "Lang"]);
  assert.deepEqual(await op(Date.UTC(jaar, 5, 1, 5), Date.UTC(jaar, 5, 2, 5)), ["Los"], "ook als de dag bij jou later begint");
  const e = await vraag(`/api/events/${kort}`); assert.deepEqual([dag(e.start), dag(e.end)], ["2014-04-05", "2014-04-06"]);
  assert.match(exportIcs(db.prepare("SELECT * FROM events WHERE id = ?").all(kort) as Rij[]), /DTSTART;VALUE=DATE:20140405\r\nDTEND;VALUE=DATE:20140406/);
});

test("bij het ophalen komt hij meteen goed binnen, en een oude import met het verkeerde einde is nog steeds dezelfde afspraak", async () => {
  const { importIcs } = await import("../src/calendar/ics.js"), cal = Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES ('Privé', '#9fc6e7', 1)").run().lastInsertRowid);
  importIcs(["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:els", "DTSTART;VALUE=DATE:20140405", "DTEND;VALUE=DATE:20140405", "RRULE:FREQ=YEARLY", "SUMMARY:Els is jarig!", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"), cal, 1, { volgt: { voor: "volg9:", gezien: new Set() } });
  assert.equal(db.prepare("SELECT end - start FROM events WHERE calendar_id = ?").pluck().get(cal), DAG);
  db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, all_day, rrule, updated, user_id) VALUES ('els', ?, 'Els is jarig!', ?, ?, 1, 'FREQ=YEARLY', 1, 1)").run(defaultCalendar(1), JARIG, JARIG);
  const { ontdubbel } = await import("../src/bijhouden/index.js"); db.prepare("UPDATE events SET uid = ? WHERE calendar_id = ?").run(`volg${cal}:els`, cal);
  assert.equal(ontdubbel({ id: 0, user_id: 1, doel: cal, dubbel: defaultCalendar(1) } as Parameters<typeof ontdubbel>[0]), 1);
});
