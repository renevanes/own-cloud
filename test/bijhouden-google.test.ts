/** Agenda's, contacten en taken uit Google bijhouden: kiezen, veranderingen, hier gewijzigd of weggegooid, overnemen en ontkoppelen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepDrive } from "./helpers/google-drive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gbij-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { bijhoudenRonde } = await import("../src/bijhouden/index.js");
const { neemOver } = await import("../src/contacten/bijhouden.js");

type Plek = { id: number; soort: string; naam: string; voorstel: boolean; aan: boolean; doel: number | null; aantal: number; fout: string | null; mis: number; hierWeg: number; dubbel: string | null };
let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, a: Awaited<ReturnType<typeof nepDrive>>["account"], token = "", s: { id: string };
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const stand = async () => (await doe("GET", "/api/bijhouden")).bronnen.find((b: { id: string }) => b.id === s.id) as { plekken: Plek[]; gekozen: boolean; fout: string | null; opnieuwAanmelden: boolean };
const plek = async (naam: string) => (await stand()).plekken.find((p) => p.naam === naam)!;
const ronde = async () => { db.prepare("UPDATE bijhouden_bron SET gekeken = NULL, wacht = 0").run(); db.prepare("UPDATE bijhouden_plek SET gekeken = NULL").run(); await bijhoudenRonde(); };
/** Inloggen bij Google; `zonder` zijn de vinkjes die iemand daar weghaalt. */
const meldAan = async (id: string, zonder?: RegExp) => { const { adres } = await doe("POST", `/api/koppelingen/${id}/aanmelden`), p = await app.inject({ method: "GET", url: g.log(adres, zonder) }); assert.equal(p.statusCode, 200, p.body); return { adres: new URL(adres), af: await doe("POST", `/api/koppelingen/${id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] }) }; };
const afspraken = (agenda: number | null) => db.prepare("SELECT title, start, end, all_day, rrule, exdates, reminder_min, location, uid FROM events WHERE calendar_id = ? ORDER BY start, uid").all(agenda) as { title: string; start: number; end: number; all_day: number; rrule: string | null; exdates: string; reminder_min: number | null; location: string | null; uid: string }[];
const taken = () => db.prepare("SELECT id, list_id, title, note, due, done_at, deleted_at FROM tasks ORDER BY id").all() as { id: number; list_id: number | null; title: string; note: string; due: string | null; done_at: number | null; deleted_at: number | null }[];
const contact = (naam: string) => db.prepare("SELECT id, name, vcard FROM contacts WHERE name = ?").get(naam) as { id: string; vcard: string } | undefined;

before(async () => {
  g = await nepDrive(); a = g.account; Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, intrekken: `${g.basis}/revoke`, basis: g.basis, mensen: g.basis, taken: g.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  a.agenda("ik@voorbeeld.test", "Privé", { primary: true }); a.agenda("club", "Voetbalclub", { accessRole: "reader", selected: false }); a.agenda("bezet", "Collega", { accessRole: "freeBusyReader" });
  a.afspraak("ik@voorbeeld.test", "tand", { summary: "Tandarts", location: "Dorpsstraat 1", start: { dateTime: "2026-01-05T10:00:00+01:00", timeZone: "Europe/Amsterdam" }, end: { dateTime: "2026-01-05T10:30:00+01:00" }, reminders: { useDefault: true } });
  a.afspraak("ik@voorbeeld.test", "vrij", { summary: "Vrij", start: { date: "2026-02-02" }, end: { date: "2026-02-04" }, reminders: { useDefault: false } });
  a.afspraak("ik@voorbeeld.test", "gym", { summary: "Sporten", start: { dateTime: "2026-01-06T19:00:00+01:00", timeZone: "Europe/Amsterdam" }, end: { dateTime: "2026-01-06T20:00:00+01:00" }, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=5"] });
  a.afspraak("ik@voorbeeld.test", "gym_2", { summary: "Sporten, later", recurringEventId: "gym", iCalUID: "gym@google.com", originalStartTime: { dateTime: "2026-01-13T19:00:00+01:00" }, start: { dateTime: "2026-01-13T20:00:00+01:00", timeZone: "Europe/Amsterdam" }, end: { dateTime: "2026-01-13T21:00:00+01:00" } });
  a.afspraak("ik@voorbeeld.test", "gym_3", { recurringEventId: "gym", iCalUID: "gym@google.com", status: "cancelled", originalStartTime: { dateTime: "2026-01-20T19:00:00+01:00" } });
  a.afspraak("ik@voorbeeld.test", "nee", { summary: "Borrel", start: { dateTime: "2026-01-07T19:00:00+01:00" }, end: { dateTime: "2026-01-07T20:00:00+01:00" }, attendees: [{ self: true, responseStatus: "declined" }] });
  a.afspraak("club", "wed", { summary: "Wedstrijd", start: { date: "2026-03-01" }, end: { date: "2026-03-02" } });
  a.lijst("std", "Mijn taken"); a.lijst("klus", "Klussen"); a.taak("std", "t1", { title: "Melk halen", due: "2026-01-09T00:00:00.000Z" }); a.taak("std", "t2", { title: "Bellen", notes: "Over de auto" }); a.taak("std", "leeg", { title: "" }); a.taak("klus", "t3", { title: "Schuur verven", status: "completed", completed: "2026-01-01T10:00:00.000Z" });
  a.staat.groepen.set("contactGroups/f1", "Familie");
  a.mens("1a", { names: [{ displayName: "Anna de Vries" }], emailAddresses: [{ value: "anna@buiten.test", type: "home" }], phoneNumbers: [{ value: "06 12345678", type: "mobile" }], birthdays: [{ date: { month: 5, day: 4 } }], memberships: [{ contactGroupMembership: { contactGroupResourceName: "contactGroups/f1" } }] });
  a.mens("2b", { names: [{ displayName: "Bram Bakker" }], phoneNumbers: [{ value: "0101234567", type: "work" }] }); a.mens("3c", { names: [{ displayName: "Carla" }], emailAddresses: [{ value: "carla@buiten.test" }] });
});
after(async () => { lokaalVoorTests(false); await app.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("inloggen bij Google: alleen leesrechten, en een duidelijke zin als er iets uit staat of geen toestemming is", async () => {
  s = await doe("POST", "/api/koppelingen", { dienst: "google-agenda", velden: { id: "client-1", geheim: g.staat.geheim } });
  const niets = await meldAan(s.id, /readonly/); assert.match(niets.af.fout, /geen toestemming/); assert.equal((await doe("GET", "/api/bijhouden")).bronnen.length, 0);
  a.staat.uit = "contacten"; assert.match((await meldAan(s.id)).af.fout, /People API/); a.staat.uit = "";
  const { adres, af } = await meldAan(s.id); assert.equal(af.fout, null); assert.equal(af.naam, "Google, ik@voorbeeld.test");
  assert.deepEqual(adres.searchParams.get("scope")!.split(" ").map((x) => x.split("/").pop()), ["openid", "email", "calendar.calendarlist.readonly", "calendar.events.readonly", "contacts.readonly", "tasks.readonly"]);
});

test("wie een vinkje weghaalt krijgt de rest; en met een app die er al is hoeft niemand iets in te vullen", async () => {
  const k = await doe("POST", "/api/koppelingen", { dienst: "google-agenda", velden: {}, zelfde: true }); assert.equal((await meldAan(k.id, /contacts/)).af.fout, null); await ronde();
  const b = (await doe("GET", "/api/bijhouden")).bronnen.find((x: { id: string }) => x.id === k.id) as { plekken: Plek[] }; assert.deepEqual([...new Set(b.plekken.map((p) => p.soort))].sort(), ["agenda", "taken"]); await doe("DELETE", `/api/koppelingen/${k.id}`);
  // Iemand anders in deze cloud gebruikt de app van de eigenaar, maar nooit diens aanmelding of geheim.
  const { user } = await doe("POST", "/api/users", { name: "Kim", localpart: "kim", password: "nog-een-lang-wachtwoord", invite: false }), eigen = token; token = (await doe("POST", "/api/login", { user: "kim", password: "nog-een-lang-wachtwoord" })).token; assert.notEqual(user.id, 1);
  try {
    const { diensten } = await doe("GET", "/api/koppelingen"); assert.equal(diensten.find((d: { id: string }) => d.id === "google-drive").zelfde, true);
    const van = await doe("POST", "/api/koppelingen", { dienst: "google-agenda", velden: {}, zelfde: true }); assert.equal(van.aanmelden, true); assert.doesNotMatch(JSON.stringify(van), new RegExp(g.staat.geheim)); assert.equal((await doe("GET", "/api/bijhouden")).bronnen.length, 0); await doe("DELETE", `/api/koppelingen/${van.id}`);
  } finally { token = eigen; }
});

test("eerst alleen kijken wat er is; daarna komt mee wat je koos", async () => {
  await ronde(); const b = await stand(); assert.equal(b.gekozen, false);
  assert.deepEqual(b.plekken.map((p) => [p.soort, p.naam, p.voorstel, p.aan]), [["agenda", "Privé", true, false], ["agenda", "Voetbalclub", false, false], ["contacten", "Contacten", true, false], ["taken", "Mijn taken", true, false], ["taken", "Klussen", true, false]]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events").pluck().get(), 0);
  // Dit contact kwam al van de telefoon met hetzelfde account.
  neemOver(1, { toestel: "telefoon-1", rekening: "com.google|ik@voorbeeld.test" }, [{ sleutel: "s:2b", hash: "x", naam: "Bram Bakker", details: { phones: [{ waarde: "0101234567", soort: "work" }] } }]);
  await doe("PUT", `/api/bijhouden/${s.id}`, { aan: b.plekken.map((p) => p.id) }); await ronde();
  const na = await stand(); assert.deepEqual(na.plekken.map((p) => [p.naam, p.aantal, p.fout, p.mis]), [["Privé", 4, null, 0], ["Voetbalclub", 1, null, 0], ["Contacten", 3, null, 0], ["Mijn taken", 2, null, 0], ["Klussen", 1, null, 0]]);

  const l = afspraken((await plek("Privé")).doel); assert.deepEqual(l.map((e) => e.title), ["Tandarts", "Sporten", "Sporten, later", "Vrij"]);
  assert.deepEqual([l[0].start, l[0].end - l[0].start, l[0].location, l[0].reminder_min], [Date.parse("2026-01-05T09:00:00Z"), 18e5, "Dorpsstraat 1", null], "geen dubbele herinnering");
  assert.equal(l[1].rrule, "FREQ=WEEKLY;COUNT=5"); assert.ok(JSON.parse(l[1].exdates).includes(Date.parse("2026-01-20T18:00:00Z"))); assert.deepEqual([l[3].all_day, l[3].end - l[3].start], [1, 2 * 864e5]);
  const agendas = await doe("GET", "/api/calendars"); assert.equal(agendas.find((c: { name: string }) => c.name === "Privé").role, "read");

  const t = taken(); assert.deepEqual(t.map((x) => [x.title, x.due, x.note, !!x.done_at]), [["Melk halen", "2026-01-09", "", false], ["Bellen", null, "Over de auto", false], ["Schuur verven", null, "", true]]);
  assert.equal(db.prepare("SELECT name FROM task_lists WHERE id = ?").pluck().get(t[2].list_id), "Klussen");
  assert.equal(db.prepare("SELECT COUNT(*) FROM contacts WHERE name = 'Bram Bakker'").pluck().get(), 1); assert.match(contact("Anna de Vries")!.vcard, /Familie/); assert.match(contact("Anna de Vries")!.vcard, /BDAY[^:]*:--?-?05-?04/);
  assert.equal(g.staat.anders, 0, "bij Google verandert niets");
});

test("wat daar verandert komt mee, wat je hier wijzigde of weggooide blijft zoals jij het wilt", async () => {
  const prive = (await plek("Privé")).doel; a.staat.vragen.length = 0; await ronde(); assert.ok(!a.staat.vragen.some((v) => /^(agenda events|contacten contactGroups)/.test(v) && !v.endsWith(" bij")), `niets veranderd: alleen vragen of er iets is (${a.staat.vragen})`);
  a.afspraak("ik@voorbeeld.test", "tand", { summary: "Tandarts verzet", start: { dateTime: "2026-01-08T10:00:00+01:00", timeZone: "Europe/Amsterdam" }, end: { dateTime: "2026-01-08T10:30:00+01:00" } }); a.afspraak("ik@voorbeeld.test", "vrij", { status: "cancelled" });
  a.taak("std", "t1", { title: "Melk en brood halen", due: "2026-01-10T00:00:00.000Z" }); a.taak("std", "t2", { status: "completed", completed: "2026-01-02T10:00:00.000Z" }); a.taak("klus", "t4", { title: "Heg snoeien" });
  db.prepare("UPDATE tasks SET due = '2026-01-20' WHERE title = 'Melk halen'").run();
  await doe("DELETE", `/api/contacts/${contact("Carla")!.id}`); a.mens("3c", { names: [{ displayName: "Carla" }], phoneNumbers: [{ value: "0612121212" }] }); a.mens("1a", { emailAddresses: [{ value: "anna@nieuw.test", type: "home" }] });
  await ronde();
  assert.deepEqual(afspraken(prive).map((e) => e.title), ["Sporten", "Tandarts verzet", "Sporten, later"]);
  const t = taken(); assert.deepEqual([t[0].title, t[0].due, !!t[1].done_at, t[3].title], ["Melk en brood halen", "2026-01-20", true, "Heg snoeien"], "de datum die je hier koos blijft");
  assert.equal(contact("Carla"), undefined); assert.match(contact("Anna de Vries")!.vcard, /anna@nieuw\.test/); assert.doesNotMatch(contact("Anna de Vries")!.vcard, /anna@buiten/);

  // Hier weg: pas terug als je dat vraagt.
  const heg = t[3].id; await doe("DELETE", `/api/taken/${heg}`).catch(() => db.prepare("UPDATE tasks SET deleted_at = 1 WHERE id = ?").run(heg)); a.taak("klus", "t4", { notes: "achter" }); await ronde();
  assert.equal(taken().filter((x) => x.title === "Heg snoeien" && !x.deleted_at).length, 0); assert.equal((await plek("Klussen")).hierWeg, 1); assert.equal((await plek("Contacten")).hierWeg, 1);
  await doe("POST", `/api/bijhouden/plek/${(await plek("Klussen")).id}/terughalen`); await doe("POST", `/api/bijhouden/plek/${(await plek("Contacten")).id}/terughalen`); await ronde();
  assert.deepEqual(taken().filter((x) => x.title === "Heg snoeien").map((x) => !!x.deleted_at), [false]); assert.ok(contact("Carla")); assert.equal((await plek("Klussen")).hierWeg, 0);

  // Daar weg: blijft hier, tenzij je dat anders koos.
  a.taak("std", "t2", { deleted: true }); a.mensWeg("1a"); await ronde(); assert.ok(taken().find((x) => x.title === "Bellen" && !x.deleted_at)); assert.ok(contact("Anna de Vries"));
  await doe("PUT", `/api/bijhouden/${s.id}`, { wissen: true }); a.taak("klus", "t4", { deleted: true }); a.mensWeg("3c"); await ronde();
  assert.ok(!taken().some((x) => x.title === "Heg snoeien" && !x.deleted_at)); assert.equal(contact("Carla"), undefined);
});

test("na een lange stilte leest hij alles opnieuw, zonder dubbele", async () => {
  a.staat.verlopen = true; a.afspraak("ik@voorbeeld.test", "extra", { summary: "Extra", start: { date: "2026-04-01" }, end: { date: "2026-04-02" } }); await ronde(); a.staat.verlopen = false;
  const l = afspraken((await plek("Privé")).doel).map((e) => e.title); assert.deepEqual(l, ["Sporten", "Tandarts verzet", "Sporten, later", "Extra"]); assert.equal((await stand()).fout, null);
  a.staat.uit = "taken"; await ronde(); const b = await stand(); assert.equal(b.opnieuwAanmelden, false); a.staat.uit = ""; await ronde(); assert.ok((await stand()).plekken.every((p) => !p.fout));
});

test("eerder geïmporteerd: dubbele afspraken zijn te zien en op te ruimen", async () => {
  const oud = (await doe("POST", "/api/calendars", { name: "Oude import", color: "#a73528" })).id as number, prive = (await plek("Privé")).doel!;
  for (const e of afspraken(prive)) db.prepare("INSERT INTO events (uid, calendar_id, user_id, title, start, end, all_day, rrule, exdates, location, updated) SELECT substr(uid, ?), ?, user_id, title, start, end, all_day, rrule, exdates, location, 1 FROM events WHERE uid = ?").run(`volg${prive}:`.length + 1, oud, e.uid);
  db.prepare("INSERT INTO events (uid, calendar_id, user_id, title, start, end, all_day, exdates, updated) VALUES ('zelf', ?, 1, 'Zelf gemaakt', 1, 2, 0, '[]', 1)").run(oud);
  a.afspraak("ik@voorbeeld.test", "extra", { summary: "Extra lang" }); await ronde();
  const p = await plek("Privé"); assert.equal(p.dubbel, "Oude import"); assert.equal((await doe("POST", `/api/bijhouden/plek/${p.id}/ontdubbel`)).opgeruimd, 3);
  assert.deepEqual(afspraken(oud).map((e) => e.title), ["Zelf gemaakt", "Extra"], "wat hier anders is blijft"); assert.equal((await plek("Privé")).dubbel, null);
});

test("overnemen maakt er een gewone agenda van, uitvinken haalt hem weg, ontkoppelen laat alles staan", async () => {
  const prive = await plek("Privé"), club = await plek("Voetbalclub"), aan = async (zonder: number) => (await stand()).plekken.filter((p) => p.aan && p.id !== zonder).map((p) => p.id);
  await doe("POST", `/api/bijhouden/plek/${prive.id}/overnemen`); assert.equal((await plek("Privé")).aan, false);
  const l = afspraken(prive.doel); assert.equal(l.find((e) => e.title === "Tandarts verzet")!.reminder_min, 30); assert.ok(l.every((e) => !e.uid.startsWith("volg"))); assert.equal((await doe("GET", "/api/calendars")).find((c: { name: string }) => c.name === "Privé").role, "owner");
  a.afspraak("ik@voorbeeld.test", "tand", { summary: "Tandarts weer anders" }); await ronde(); assert.ok(afspraken(prive.doel).some((e) => e.title === "Tandarts verzet"), "wat daar nog verandert komt niet meer");
  await doe("PUT", `/api/bijhouden/${s.id}`, { aan: await aan(club.id) }); assert.equal(db.prepare("SELECT COUNT(*) FROM calendars WHERE id = ?").pluck().get(club.doel), 0);
  await doe("PUT", `/api/bijhouden/${s.id}`, { aan: [...await aan(0), club.id] }); await ronde(); const weer = await plek("Voetbalclub"); assert.equal(weer.aantal, 1);
  const n = taken().length; await doe("DELETE", `/api/koppelingen/${s.id}`); await ronde();
  assert.equal((await doe("GET", "/api/bijhouden")).bronnen.length, 0); assert.equal(afspraken(weer.doel).length, 1); assert.equal((await doe("GET", "/api/calendars")).find((c: { id: number }) => c.id === weer.doel).role, "owner"); assert.equal(taken().length, n);
  for (const t of ["bijhouden_bron", "bijhouden_plek", "bijhouden_ding"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
});
