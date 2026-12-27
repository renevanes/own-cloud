/** Agenda's, contacten en taken uit een Microsoft-account bijhouden: aanmelden (ook met de app van OneDrive), reeksen met losse keren, veranderingen, en een account dat niet alles heeft. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepOutlook } from "./helpers/outlook.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mbij-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MICROSOFT } = await import("../src/gdrive/onedrive.js");
const { bijhoudenRonde } = await import("../src/bijhouden/index.js");
const { regel, reeks } = await import("../src/bijhouden/microsoft.js");
const { expand } = await import("../src/calendar/recurrence.js");

type Plek = { id: number; soort: string; naam: string; voorstel: boolean; eigen: boolean; aan: boolean; doel: number | null; aantal: number; fout: string | null };
type Stand = { id: string; naam: string; plekken: Plek[]; fout: string | null; opnieuwAanmelden: boolean };
let app: Awaited<ReturnType<typeof buildApp>>, m: Awaited<ReturnType<typeof nepOutlook>>, token = "", id = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const stand = async (nr = id) => (await doe("GET", "/api/bijhouden")).bronnen.find((b: Stand) => b.id === nr) as Stand;
const plek = async (naam: string) => (await stand()).plekken.find((p) => p.naam === naam)!;
const ronde = async () => { db.prepare("UPDATE bijhouden_bron SET gekeken = NULL, wacht = 0").run(); db.prepare("UPDATE bijhouden_plek SET gekeken = NULL").run(); m.outlook.vragen.length = 0; await bijhoudenRonde(); return m.outlook.vragen; };
const meldAan = async (k: { id: string }) => {
  const { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), r = await app.inject({ url: m.log(adres), headers: { host: "cloud.huis.test" } }), code = /<h2>([\d ]+)<\/h2>/.exec(r.body)![1];
  return { af: await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code }), scope: new URL(adres).searchParams.get("scope")! };
};
const afspraken = (agenda: number | null) => db.prepare("SELECT title, description, start, end, all_day, tz, rrule, exdates, reminder_min, location, uid FROM events WHERE calendar_id = ? ORDER BY start, uid").all(agenda) as { title: string; description: string | null; start: number; end: number; all_day: number; tz: string | null; rrule: string | null; exdates: string; reminder_min: number | null; location: string | null; uid: string }[];
const taken = () => db.prepare("SELECT id, list_id, title, note, due, done_at FROM tasks WHERE deleted_at IS NULL ORDER BY id").all() as { id: number; list_id: number | null; title: string; note: string; due: string | null; done_at: number | null }[];
const contact = (naam: string) => db.prepare("SELECT id, vcard FROM contacts WHERE name = ?").get(naam) as { id: string; vcard: string } | undefined;
const T = Date.parse, week = (dagen: string[], o = {}) => ({ pattern: { type: "weekly", interval: 1, daysOfWeek: dagen, firstDayOfWeek: "monday" }, range: { type: "noEnd", startDate: "2026-01-06", endDate: "0001-01-01", recurrenceTimeZone: "W. Europe Standard Time", ...o } });
let werk = "", club = "", sport: ReturnType<typeof m.afspraak>, tand: ReturnType<typeof m.afspraak>, todo = "", klus = "", anna: { id: string };

before(async () => {
  m = await nepOutlook(); Object.assign(MICROSOFT, { aanmelden: `${m.basis}/auth`, token: `${m.basis}/token`, basis: m.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  werk = m.agenda("Agenda", { hexColor: "#0078d4" }); club = m.agenda("Van Piet", { owner: { name: "Piet", address: "piet@outlook.test" }, canEdit: false }); m.agenda("Feestdagen", { canEdit: false });
  tand = m.afspraak(werk, "Tandarts", "2026-01-05T10:00:00+01:00", "2026-01-05T10:30:00+01:00", { location: { displayName: "Dorpsstraat 1" }, body: { content: "Neem je pasje mee\r\n" }, isReminderOn: true });
  m.afspraak(werk, "Vrij", "2026-02-02", "2026-02-04");
  m.afspraak(werk, "Afgezegd", "2026-02-05T10:00:00Z", "2026-02-05T11:00:00Z", { isCancelled: true }); m.afspraak(werk, "Geen zin", "2026-02-06T10:00:00Z", "2026-02-06T11:00:00Z", { responseStatus: { response: "declined" } });
  sport = m.afspraak(werk, "Sporten", "2026-01-06T19:00:00+01:00", "2026-01-06T20:00:00+01:00", { recurrence: week(["tuesday"]) });
  m.keer(sport, "2026-01-13T19:00:00+01:00", { subject: "Sporten, later", van: "2026-01-13T20:00:00+01:00", tot: "2026-01-13T21:00:00+01:00" }); m.vervalt(sport, "2026-01-20"); m.keer(sport, "2026-01-27T19:00:00+01:00", { van: "2026-01-27T19:00:00+01:00", tot: "2026-01-27T20:00:00+01:00", response: "declined" });
  anna = m.contact({ displayName: "Anna Bakker", emailAddresses: [{ name: "Anna", address: "anna@voorbeeld.test" }], mobilePhone: "0612345678", homePhones: [], businessPhones: ["0101234567"], homeAddress: { street: "Kade 3", city: "Gouda", postalCode: "2801 AA" }, businessAddress: {}, birthday: "1980-05-04T00:00:00Z", companyName: null, personalNotes: "Buurvrouw", categories: ["Straat"] });
  m.outlook.fotos.set(anna.id, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])); m.contact({ displayName: "", givenName: "Bram", surname: "Visser", birthday: "1604-03-02T11:59:00Z", emailAddresses: [{ address: "/o=ExchangeLabs/cn=bram" }] }); m.contact({ displayName: "", companyName: "Bakkerij Smit", businessPhones: ["0182111222"] });
  m.contact({ displayName: "Cato Club" }, m.adresboek("Club"));
  todo = m.lijst("Tasks"); klus = m.lijst("Klussen"); m.lijst("Flagged Emails", { wellknownListName: "flaggedEmails" });
  m.taak(todo, "Melk halen", { dueDateTime: { dateTime: "2026-03-01T23:00:00.0000000", timeZone: "UTC" }, body: { content: "Halfvolle", contentType: "text" } }, "melk"); m.taak(todo, "Al gedaan", { status: "completed", completedDateTime: { dateTime: "2026-01-02T00:00:00.0000000", timeZone: "UTC" }, dueDateTime: { dateTime: "2026-01-02T00:00:00.0000000", timeZone: "UTC" } });
  m.taak(todo, " "); m.taak(klus, "Schutting", { checklistItems: [{ displayName: "Verf kopen", isChecked: true }, { displayName: "Schuren", isChecked: false }] });
});
after(async () => { await app.close(); m.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("herhalingen: elke soort van Outlook, ook de 31e en een einde", () => {
  const h = (type: string, p = {}, range = {}) => regel({ pattern: { type, interval: 1, ...p }, range: { type: "noEnd", ...range } }, false, "Europe/Amsterdam");
  assert.equal(h("daily", { interval: 3 }), "FREQ=DAILY;INTERVAL=3");
  assert.equal(h("weekly", { daysOfWeek: ["monday", "friday"], firstDayOfWeek: "monday" }, { type: "numbered", numberOfOccurrences: 4 }), "FREQ=WEEKLY;BYDAY=MO,FR;WKST=MO;COUNT=4");
  assert.equal(h("absoluteMonthly", { dayOfMonth: 15 }, { type: "endDate", endDate: "2026-06-30" }), "FREQ=MONTHLY;BYMONTHDAY=15;UNTIL=20260630T215959Z");
  assert.equal(h("relativeMonthly", { daysOfWeek: ["thursday"], index: "last" }), "FREQ=MONTHLY;BYDAY=TH;BYSETPOS=-1"); assert.equal(h("relativeYearly", { month: 3, daysOfWeek: ["sunday"], index: "second" }), "FREQ=YEARLY;BYMONTH=3;BYDAY=SU;BYSETPOS=2");
  assert.equal(h("weekly", { daysOfWeek: [] }), null); assert.equal(h("iets nieuws"), null); assert.equal(regel(null, false, "UTC"), null);
  const keren = (type: string, p: object, van: string, tot: string, n: number) => expand({ ...reeks({ id: "x", subject: "x", isAllDay: true, start: { dateTime: `${van}T00:00:00.0000000`, timeZone: "UTC" }, end: { dateTime: `${van}T00:00:00.0000000`, timeZone: "UTC" }, recurrence: { pattern: { type, interval: 1, ...p }, range: { type: "noEnd" } } }, "x")[0] }, T(van), T(tot)).map((k) => new Date(k.occurrence_start).toISOString().slice(5, 10)).slice(0, n);
  assert.deepEqual(keren("absoluteMonthly", { dayOfMonth: 31 }, "2026-01-31", "2026-07-01", 6), ["01-31", "02-28", "03-31", "04-30", "05-31", "06-30"]);
  assert.deepEqual(keren("absoluteYearly", { dayOfMonth: 29, month: 2 }, "2028-02-29", "2032-03-01", 5), ["02-29", "02-28", "02-28", "02-28", "02-29"]);
});

test("koppelen met de app van OneDrive: alleen nog toestemming geven, en alleen leesrechten", async () => {
  const dienst = async () => (await doe("GET", "/api/koppelingen")).diensten.find((d: { id: string }) => d.id === "outlook"); assert.equal((await dienst()).zelfde, null); await doe("POST", "/api/koppelingen", { dienst: "outlook", velden: {}, zelfde: true }, 400);
  const od = await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1", geheim: m.staat.geheim } }); assert.equal((await dienst()).zelfde, null, "pas als die is aangemeld"); await meldAan(od);
  assert.equal((await dienst()).zelfde, "OneDrive, ik@werk.test");
  const k = await doe("POST", "/api/koppelingen", { dienst: "outlook", velden: {}, zelfde: true }), { af, scope } = await meldAan(k); id = k.id;
  assert.equal(af.naam, "Outlook, ik@outlook.test"); assert.deepEqual(scope.split(" ").map((s) => s.split("/").pop()).sort(), ["Calendars.Read", "Contacts.Read", "Tasks.Read", "offline_access"]);
  await ronde(); const s = await stand();
  assert.deepEqual(s.plekken.map((p) => [p.soort, p.naam, p.voorstel, p.eigen]).sort(), [["agenda", "Agenda", true, true], ["agenda", "Feestdagen", false, true], ["agenda", "Van Piet", false, false], ["contacten", "Club", true, true], ["contacten", "Contacten", true, true], ["taken", "Flagged Emails", false, true], ["taken", "Klussen", true, true], ["taken", "Tasks", true, true]]);
});

test("alles komt binnen: een reeks met een verzette en een vervallen keer, contacten met foto, en taken met stappen", async () => {
  await doe("PUT", `/api/bijhouden/${id}`, { aan: (await stand()).plekken.filter((p) => p.voorstel).map((p) => p.id) }); await ronde();
  const a = afspraken((await plek("Agenda")).doel); assert.deepEqual(a.map((e) => e.title), ["Tandarts", "Sporten", "Sporten, later", "Vrij"]);
  assert.deepEqual([a[0].start, a[0].end, a[0].location, a[0].description, a[0].reminder_min], [T("2026-01-05T09:00:00Z"), T("2026-01-05T09:30:00Z"), "Dorpsstraat 1", "Neem je pasje mee", null], "een herinnering geeft Outlook zelf al");
  assert.deepEqual([a[1].start, a[1].rrule, a[1].tz, JSON.parse(a[1].exdates).includes(T("2026-01-20T18:00:00Z")), JSON.parse(a[1].exdates).includes(T("2026-01-27T18:00:00Z"))], [T("2026-01-06T18:00:00Z"), "FREQ=WEEKLY;BYDAY=TU", "Europe/Berlin", true, true]);
  assert.deepEqual([a[2].start, a[3].all_day, a[3].start, a[3].end], [T("2026-01-13T19:00:00Z"), 1, T("2026-02-02"), T("2026-02-04")]);
  const zien = (await doe("GET", `/api/events?from=${T("2026-01-01")}&to=${T("2026-04-10")}`)).filter((e: { title: string }) => e.title.startsWith("Sporten")).map((e: { occurrence_start: number }) => new Date(e.occurrence_start).toISOString().slice(5, 16)); assert.deepEqual(zien.slice(0, 3), ["01-06T18:00", "01-13T19:00", "02-03T18:00"]); assert.equal(zien.at(-1), "04-07T17:00", "in de zomertijd nog steeds om zeven uur");
  const kaart = contact("Anna Bakker")!.vcard; for (const w of ["anna@voorbeeld.test", "0612345678", "0101234567", "Kade 3", "1980", "Buurvrouw", "Straat", "PHOTO"]) assert.ok(kaart.includes(w), w);
  assert.match(contact("Bram Visser")!.vcard, /BDAY[^\r\n]*:--03-?02/); assert.doesNotMatch(contact("Bram Visser")!.vcard, /ExchangeLabs/); assert.ok(contact("Bakkerij Smit")); assert.ok(contact("Cato Club"));
  const t = taken(); assert.deepEqual(t.map((x) => [x.title, x.due, !!x.done_at]), [["Melk halen", "2026-03-02", false], ["Al gedaan", "2026-01-02", true], ["Schutting", null, false]]); assert.equal(t[0].list_id, null); assert.equal(t[2].note, "[x] Verf kopen\n[ ] Schuren");
  assert.deepEqual((await stand()).plekken.filter((p) => p.fout), []); assert.equal(m.outlook.anders + m.staat.anders, 0);
});

test("niets veranderd kost een paar vragen; een wijziging, een losse keer en iets wat weg is komen mee", async () => {
  const stil = await ronde(); assert.ok(!stil.some((v) => /\/events\/./.test(v)), "geen vraag per reeks"); assert.ok(stil.filter((v) => /\/events$/.test(v)).length <= 1); assert.ok(!stil.some((v) => /photo/.test(v)));
  const a = async () => afspraken((await plek("Agenda")).doel);
  m.keer(sport, "2026-02-10T19:00:00+01:00", { subject: "Sporten, vroeg", van: "2026-02-10T08:00:00+01:00", tot: "2026-02-10T09:00:00+01:00" }); await ronde(); assert.ok((await a()).some((e) => e.title === "Sporten, vroeg"), "aan de reeks zelf is dat niet te zien");
  m.vervalt(sport, "2026-02-17"); await ronde(); assert.ok(JSON.parse((await a()).find((e) => e.title === "Sporten")!.exdates).includes(T("2026-02-17T18:00:00Z")));
  m.wijzig(tand, { subject: "Tandarts, controle" }); const l = m.outlook.afspraken.get(werk)!; l.splice(l.findIndex((e) => e.subject === "Vrij"), 1); m.wijzig(anna, { mobilePhone: "0699999999" }); m.taak(todo, "Melk halen", { status: "completed", completedDateTime: { dateTime: "2026-03-01T10:00:00.0000000", timeZone: "UTC" } }, "melk"); m.taak(klus, "Dakgoot");
  await ronde(); assert.deepEqual((await a()).map((e) => e.title), ["Tandarts, controle", "Sporten", "Sporten, later", "Sporten, vroeg"]); assert.match(contact("Anna Bakker")!.vcard, /0699999999/); assert.deepEqual(taken().map((t) => [t.title, !!t.done_at]), [["Melk halen", true], ["Al gedaan", true], ["Schutting", false], ["Dakgoot", false]]);
});

test("storingen: druk, een vervallen plek, een vraag die niet kan, en een account zonder agenda of taken", async () => {
  m.outlook.storing = "druk"; await ronde(); assert.deepEqual((await stand()).plekken.filter((p) => p.aan && p.fout), []); assert.equal(taken().length, 4); m.outlook.storing = "verlopen"; m.taak(klus, "Hek"); await ronde(); assert.ok(taken().some((t) => t.title === "Hek"));
  m.outlook.storing = "telt"; m.wijzig(tand, { subject: "Tandarts, weer" }); await ronde(); assert.ok(afspraken((await plek("Agenda")).doel).some((e) => e.title === "Tandarts, weer"));
  m.outlook.storing = "geenTaken"; await ronde(); const s = await stand(); assert.equal(s.opnieuwAanmelden, false); assert.equal(taken().length, 5, "wat er is blijft staan"); assert.ok(s.plekken.find((p) => p.naam === "Agenda")!.fout === null);
  m.outlook.storing = "geenAgenda"; const k = await doe("POST", "/api/koppelingen", { dienst: "outlook", velden: { id: "app-1", geheim: m.staat.geheim } }), { af } = await meldAan(k); assert.equal(af.fout, "Bij dit account hoort geen agenda van Microsoft.");
  m.outlook.storing = ""; await doe("DELETE", `/api/koppelingen/${k.id}`); await ronde(); assert.deepEqual((await stand()).plekken.filter((p) => p.aan && p.fout), []);
  const er = afspraken((await plek("Agenda")).doel).length, doel = (await plek("Agenda")).doel; await doe("DELETE", `/api/koppelingen/${id}`); await ronde(); assert.equal(afspraken(doel).length, er, "ontkoppelen laat alles staan"); assert.equal(m.outlook.anders + m.staat.anders, 0);
});
