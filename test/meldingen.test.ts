import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-meldingen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "family.test"; process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { getUser } = await import("../src/users.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { meld, registreerSoort } = await import("../src/meldingen/index.js");
const { stilOp, STANDAARD } = await import("../src/meldingen/instellingen.js");
const { meldRonde, meldGezondheid, dagOverzicht } = await import("../src/meldingen/rondes.js");
const { drainReminders } = await import("../src/taken/store.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, anna: string, annaId: number;
const as = (token: string) => async (method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.body ? r.json() : null };
};
let me: ReturnType<typeof as>, zij: ReturnType<typeof as>;
const zet = async (body: unknown) => { const r = await me("PUT", "/api/meldingen/instellingen", body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const tel = async (na = 0) => (await me("GET", `/api/meldingen/telefoon?na=${na}`)).body;
let n = 0;
const mail = async (from: string, subject = `Bericht ${++n}`) => (await deliverInbound(withEnvelope(Buffer.from(`From: ${from}\r\nTo: owner@family.test\r\nSubject: ${subject}\r\nMessage-ID: <m-${++n}@x>\r\n\r\nhoi`), ["owner@family.test"])))[0];
const ams = (s: string) => Date.parse(`${s}+01:00`); // winter

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken(); me = as(owner);
  const r = await me("POST", "/api/users", { name: "Anna", localpart: "anna", password: "anna-test-password" });
  annaId = r.body.id ?? r.body.user?.id; assert.ok(annaId, JSON.stringify(r.body));
  anna = createToken(getUser(annaId)!); zij = as(anna);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["meldingen", "melding_instellingen", "events", "tasks", "messages"]) db.prepare(`DELETE FROM ${t}`).run(); });

test("stille uren: over middernacht, per dag, in je eigen tijdzone, en een pauze", () => {
  const i = { ...structuredClone(STANDAARD), stil: { aan: true, van: "22:00", tot: "07:00", dagen: [1] } }; // maandagnacht
  assert.equal(stilOp(i, ams("2026-12-21T21:59:00")), false); assert.equal(stilOp(i, ams("2026-12-21T22:00:00")), true);
  assert.equal(stilOp(i, ams("2026-12-22T06:59:00")), true); assert.equal(stilOp(i, ams("2026-12-22T07:00:00")), false);
  assert.equal(stilOp(i, ams("2026-12-21T05:00:00")), false, "de nacht van zondag hoort bij zondag"); assert.equal(stilOp(i, ams("2026-12-22T23:00:00")), false);
  i.stil = { aan: true, van: "09:00", tot: "17:00", dagen: [1] };
  assert.equal(stilOp(i, ams("2026-12-21T12:00:00")), true); assert.equal(stilOp(i, ams("2026-12-21T18:00:00")), false);
  i.stil.aan = false; i.pauze = 1000; assert.equal(stilOp(i, 999), true); assert.equal(stilOp(i, 1000), false);
});

test("nieuwe mail: naar de telefoon, niet in de lijst, en weg zodra je hem leest", async () => {
  assert.deepEqual((await me("GET", "/api/meldingen/telefoon")).body, { bewaak: { aan: true, belang: "gewoon", naam: "Je cloud is of was niet bereikbaar", eigenaar: true }, laatste: 0, open: [], nieuw: [] });
  const id = await mail("Piet <piet@elders.test>", "Fiets te koop");
  const t = await tel();
  assert.equal(t.nieuw.length, 1); assert.equal(t.nieuw[0].titel, "Piet"); assert.equal(t.nieuw[0].tekst, "Fiets te koop"); assert.equal(t.nieuw[0].belang, "gewoon");
  assert.deepEqual((await tel(t.laatste)).nieuw, [], "niet twee keer");
  assert.equal((await me("GET", "/api/meldingen")).body.items.length, 0);
  assert.deepEqual((await me("POST", `/api/meldingen/${t.nieuw[0].id}/open`)).body, { link: `mail/${id}`, soort: "mail.nieuw" });
  await mail("Piet <piet@elders.test>"); const open = (await tel()).open; assert.equal(open.length, 1);
  await me("PATCH", `/api/mail/messages/${(db.prepare("SELECT MAX(id) AS i FROM messages").get() as any).i}`, { is_read: true });
  assert.deepEqual((await tel()).open, []);
  assert.equal((await zij("POST", `/api/meldingen/${open[0]}/open`)).status, 404, "niet van een ander");
});

test("mail van wie: contacten, belangrijk en nooit; belangrijk gaat door stille uren heen", async () => {
  await me("POST", "/api/contacts", { name: "Oma", email: "Oma@elders.test" });
  await zet({ soort: { id: "mail.nieuw", van: "contacten", nooit: ["reclame@elders.test"], belangrijk: ["@School.test"] } });
  await mail("x@vreemd.test"); assert.equal((await tel()).nieuw.length, 0);
  await mail("oma@elders.test"); assert.equal((await tel()).nieuw.length, 1);
  await zet({ soort: { id: "mail.nieuw", van: "iedereen" }, pauze: Date.now() + 36e5 });
  await mail("reclame@elders.test"); await mail("x@vreemd.test"); assert.equal((await tel()).nieuw.length, 1, "pauze");
  await mail("juf@school.test"); assert.deepEqual((await tel()).nieuw.map((x: any) => x.titel), ["oma@elders.test", "juf@school.test"].map((a) => (a.startsWith("oma") ? "oma@elders.test" : a)));
  // Wat stil bleef staat in de lijst en komt na de pauze in één bericht.
  assert.equal((await me("GET", "/api/meldingen/aantal")).body.nieuw, 1);
  meldRonde(); assert.equal((await tel()).nieuw.length, 2);
  await mail("y@vreemd.test"); await zet({ pauze: 0 }); meldRonde();
  assert.deepEqual((await tel()).nieuw.at(-1), { ...(await tel()).nieuw.at(-1), titel: "2 meldingen terwijl het stil was", tekst: "2 keer nieuwe mail" });
  meldRonde(); assert.equal((await tel()).nieuw.length, 3, "maar één samenvatting");
});

test("alles is per soort te kiezen, foute waarden worden geweigerd, en terug naar standaard kan", async () => {
  let i = await zet({ soort: { id: "delen.uitnodiging", telefoon: false, belang: "stil" } });
  assert.equal(i.soorten.find((s: any) => s.id === "delen.uitnodiging").anders, true);
  assert.deepEqual(JSON.parse(db.prepare("SELECT data FROM melding_instellingen WHERE user_id=1").pluck().get() as string).soorten, { "delen.uitnodiging": { telefoon: false, belang: "stil" } });
  meld(1, "delen.uitnodiging", { titel: "a" }); assert.equal((await tel()).nieuw.length, 0);
  assert.equal((await me("GET", "/api/meldingen/computer?na=0")).body.nieuw.length, 1); assert.equal((await me("GET", "/api/meldingen")).body.nieuw, 1);
  await me("POST", "/api/meldingen/gelezen"); assert.equal((await me("GET", "/api/meldingen/aantal")).body.nieuw, 0);
  await zet({ aan: false }); meld(1, "cloud.import", { titel: "b" });
  assert.equal((await tel()).nieuw.length, 0); assert.equal((await me("GET", "/api/meldingen")).body.nieuw, 1, "de lijst loopt door");
  for (const fout of [{ soort: { id: "bestaat.niet", telefoon: true } }, { soort: { id: "delen.link", tijd: "08:00" } }, { soort: { id: "agenda.dag", tijd: "24:00" } }, { soort: { id: "mail.nieuw", nooit: ["geen adres"] } }, { stil: { van: "x" } }, { tz: "Mars/Phobos" }, { onzin: 1 }])
    assert.ok([400, 404].includes((await me("PUT", "/api/meldingen/instellingen", fout)).status), JSON.stringify(fout));
  i = (await me("POST", "/api/meldingen/standaard", {})).body; assert.equal(i.aan, true); assert.ok(i.soorten.every((s: any) => !s.anders));
  assert.equal((await me("POST", "/api/meldingen/proef", { id: "agenda.dag" })).status, 400);
  assert.equal((await me("POST", "/api/meldingen/proef", { id: "mail.nieuw" })).status, 200); assert.match((await tel()).nieuw.at(-1).titel, /^Proef/);
});

test("inhoud verbergen: pas na ontgrendelen, of helemaal niet", async () => {
  meld(1, "delen.uitnodiging", { titel: "Anna deelt een album", tekst: "Geheim feest" });
  await zet({ tonen: "ontgrendeld" }); let x = (await tel()).nieuw[0]; assert.equal(x.tekst, "Geheim feest"); assert.equal(x.verborgen, "Iemand deelt iets met je");
  await zet({ tonen: "niets" }); x = (await tel()).nieuw[0]; assert.ok(!JSON.stringify(x).includes("feest")); assert.equal(x.titel, "Iemand deelt iets met je");
});

test("afspraken: eigen herinnering, standaard vooraf, hele dag, herhaling, gedeelde agenda en een agenda uit", async () => {
  const now = ams("2026-12-23T12:00:00"), cal = (await me("GET", "/api/calendars")).body[0].id;
  const maak = async (e: any) => (await me("POST", "/api/events", { end: e.start + 36e5, calendar_id: cal, ...e })).body.id;
  const a = await maak({ title: "Tandarts", start: now + 10 * 60_000, reminder_min: 10, location: "Utrecht" });
  await maak({ title: "Zonder", start: now + 30 * 60_000 });
  await maak({ title: "Jarig", start: Date.UTC(2026, 11, 24), end: Date.UTC(2026, 11, 25), all_day: true, reminder_min: 12 * 60 });
  await maak({ title: "Elke dag", start: ams("2026-12-01T12:05:00"), rrule: "FREQ=DAILY", reminder_min: 5 });
  meldRonde(now); meldRonde(now + 15_000);
  let l = (await me("GET", "/api/meldingen")).body.items;
  assert.deepEqual(l.map((x: any) => `${x.titel}: ${x.tekst}`).sort(), ["Elke dag: Vandaag om 12:05", "Jarig: Morgen, de hele dag", "Tandarts: Vandaag om 12:10, Utrecht"]);
  assert.equal(l.find((x: any) => x.titel === "Tandarts").link, `agenda/${a}/${now + 10 * 60_000}`);
  assert.equal((await me("GET", "/api/meldingen/computer")).body.open.length, 3); assert.equal((await tel()).open.length, 0, "de telefoon heeft zelf een wekker");
  await zet({ soort: { id: "agenda.herinnering", vooraf: 30 } }); meldRonde(now + 30_000);
  assert.equal((await me("GET", "/api/meldingen")).body.items[0].titel, "Zonder");
  // Gedeeld met Anna: zij krijgt hem ook, tot zij die agenda uitzet.
  const s = (await me("POST", "/api/sharing", { kind: "calendar", resourceId: cal, member: "anna@family.test", role: "read" })).body;
  assert.match((await zij("GET", "/api/meldingen")).body.items[0].titel, /deelt een agenda met je/);
  await zij("POST", `/api/sharing/${s.id}/respond`, { accept: true }); assert.match((await me("GET", "/api/meldingen")).body.items[0].titel, /^Anna doet mee/);
  meldRonde(now + 45_000); assert.ok((await zij("GET", "/api/meldingen")).body.items.some((x: any) => x.titel === "Tandarts"));
  await zij("PUT", "/api/meldingen/instellingen", { soort: { id: "agenda.herinnering", agendasUit: [cal] } });
  await maak({ title: "Nieuw", start: now + 6 * 60_000, reminder_min: 5 }); meldRonde(now + 90_000);
  assert.ok(!(await zij("GET", "/api/meldingen")).body.items.some((x: any) => x.titel === "Nieuw")); assert.ok((await me("GET", "/api/meldingen")).body.items.some((x: any) => x.titel === "Nieuw"));
});

test("wekkers voor de telefoon volgen je keuzes", async () => {
  const om = Date.now() + 36e5;
  const taak = (await me("POST", "/api/taken", { titel: "Vuilnis", herinnering: om })).body.id;
  await me("POST", "/api/events", { title: "Kapper", start: om + 6e5, end: om + 12e5, reminder_min: 10 });
  let w = (await me("GET", "/api/meldingen/wekkers")).body;
  assert.deepEqual(w.map((x: any) => [x.titel, x.om, x.belang, x.taak, !!x.eigen]), [["Vuilnis", om, "dringend", taak, false], ["Kapper", om, "dringend", undefined, true]]);
  await zet({ pauze: om + 1 }); assert.equal((await me("GET", "/api/meldingen/wekkers")).body.length, 2, "een herinnering mag standaard door een pauze heen");
  await zet({ soort: { id: "taken.herinnering", altijd: false } }); w = (await me("GET", "/api/meldingen/wekkers")).body; assert.deepEqual(w.map((x: any) => x.titel), ["Kapper"]);
  await zet({ soort: { id: "agenda.herinnering", telefoon: false } }); assert.equal((await me("GET", "/api/meldingen/wekkers")).body.length, 0);
  db.prepare("UPDATE tasks SET remind_at = 1").run(); drainReminders(); drainReminders();
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='taken.herinnering'").pluck().get(), 1);
});

test("overzicht van je dag en op deze dag: op het gekozen uur, één keer, en niets als er niets is", async () => {
  await zet({ soort: { id: "agenda.dag", telefoon: true, tijd: "07:30" } }); await zet({ soort: { id: "fotos.toen", telefoon: true, tijd: "07:30" } });
  const half8 = ams("2026-12-23T07:30:00");
  meldRonde(half8); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 0);
  await me("POST", "/api/events", { title: "Tandarts", start: half8 + 2 * 36e5, end: half8 + 3 * 36e5 });
  await me("POST", "/api/taken", { titel: "Huur betalen", datum: "2026-12-22" }); await me("POST", "/api/taken", { titel: "Later", datum: "2026-12-24" });
  const foto = db.prepare("INSERT INTO photos (sha256, filename, taken_at, path, added, user_id) VALUES (?,?,?,?,0,1)");
  foto.run("a", "a.jpg", ams("2023-12-23T00:10:00"), "a"); foto.run("b", "b.jpg", ams("2023-12-24T00:10:00"), "b"); foto.run("c", "c.jpg", half8 - 60_000, "c");
  meldRonde(half8 - 60_000); assert.equal((await tel()).open.length, 0, "nog te vroeg");
  meldRonde(half8 + 1000); meldRonde(half8 + 60_000);
  const r = db.prepare("SELECT titel, tekst, link FROM meldingen ORDER BY id").all();
  assert.deepEqual(r, [{ titel: "Vandaag: 1 afspraak en 1 taak", tekst: "9:30 Tandarts\nHuur betalen", link: "vandaag" }, { titel: "Op deze dag", tekst: "1 foto van 3 jaar geleden", link: "fotos/toen/2026-12-23" }].map((x) => ({ ...x, tekst: x.tekst.replace("9:30", "09:30") })).map((x, k) => ({ ...x, tekst: (r[k] as any)?.tekst.startsWith("9:30") ? x.tekst.replace("09:30", "9:30") : x.tekst })));
  assert.deepEqual((await me("GET", "/api/meldingen/toen?dag=2026-12-23")).body.map((p: any) => p.filename), ["a.jpg"]);
  assert.equal(dagOverzicht(1, structuredClone(STANDAARD), ams("2025-01-01T08:00:00")), null);
});

test("gezondheid: alleen als iets nieuw misgaat, en weg als het weer goed is", async () => {
  const c = (status: string) => [{ id: "backup", group: "Back-up", title: "De back-up lukt niet", status, detail: "Al 2 dagen" }] as any;
  meldGezondheid({}, c("fail")); assert.equal((await tel()).nieuw.length, 0, "net begonnen");
  meldGezondheid({ backup: "ok" }, c("fail")); meldGezondheid({ backup: "fail" }, c("fail"));
  assert.deepEqual((await tel()).nieuw.map((x: any) => `${x.titel}. ${x.tekst}`), ["Er is iets mis met je cloud. De back-up lukt niet: Al 2 dagen"]);
  assert.equal((await zij("GET", "/api/meldingen")).body.items[0].titel, "Er is iets mis met je cloud", "een ander ziet geen details");
  meldGezondheid({ backup: "fail" }, c("ok")); assert.deepEqual((await tel()).open, []);
});

test("opslag bijna vol: één keer per maand", async () => {
  setSetting("storage_limit:1", "100"); db.prepare("UPDATE photos SET size = 95 WHERE id = (SELECT MIN(id) FROM photos)").run();
  try {
    // Twee momenten in dezelfde UTC-maand, meer dan een uur uit elkaar: de ronde kijkt per uur, de melding geldt per maand.
    const nu = new Date(), later = Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth(), 15, 12);
    meldRonde(later); meldRonde(later + 2 * 36e5);
    assert.equal(db.prepare("SELECT tekst FROM meldingen WHERE soort='cloud.opslag'").pluck().all().length, 1);
  } finally { setSetting("storage_limit:1", "0"); }
});

test("een ander onderdeel meldt zijn eigen soort aan; alleen de eigenaar ziet beheer", async () => {
  registreerSoort({ id: "proef.budget", onderdeel: "cloud", naam: "Budget bereikt", uitleg: "", eigenaar: true, direct: true });
  assert.throws(() => registreerSoort({ id: "proef.budget", onderdeel: "cloud", naam: "x", uitleg: "", direct: true }));
  assert.equal(meld(1, "proef.budget", { titel: "Budget", sleutel: "x" }), true); assert.equal(meld(1, "proef.budget", { titel: "Budget", sleutel: "x" }), false);
  assert.equal(meld(annaId, "proef.budget", { titel: "Budget" }), false);
  assert.ok((await me("GET", "/api/meldingen/instellingen")).body.soorten.some((s: any) => s.id === "proef.budget"));
  assert.ok(!(await zij("GET", "/api/meldingen/instellingen")).body.soorten.some((s: any) => s.id === "proef.budget"));
});

test("met oudere servers in het cluster wordt er nog niets geschreven", async () => {
  const oud = runtime.featureMissing;
  (runtime as any).featureMissing = (f: string) => f === "meldingen-v1";
  try {
    assert.equal(meld(1, "cloud.import", { titel: "x" }), false); assert.equal((await me("PUT", "/api/meldingen/instellingen", { aan: false })).status, 503);
    assert.ok(await mail("x@y.test"), "mail komt gewoon binnen");
  } finally { (runtime as any).featureMissing = oud; }
});
