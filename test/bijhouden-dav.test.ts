/** Agenda's, contacten en taken bijhouden met een adres en een wachtwoord: Nextcloud, iCloud, en een andere Eigen Cloud. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { event, kaart, nepDav, todo } from "./helpers/nep-dav.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "davbij-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { bijhoudenRonde } = await import("../src/bijhouden/index.js");
const { DAV, taakUit, tekst } = await import("../src/bijhouden/dav.js");

type Plek = { id: number; soort: string; naam: string; voorstel: boolean; aan: boolean; doel: number | null; aantal: number; fout: string | null; mis: number; weg: boolean };
let app: Awaited<ReturnType<typeof buildApp>>, token = "", nc: Awaited<ReturnType<typeof nepDav>>, ic: Awaited<ReturnType<typeof nepDav>>;
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const bron = async (id: string) => (await doe("GET", "/api/bijhouden")).bronnen.find((b: { id: string }) => b.id === id) as { naam: string; dienst: string; plekken: Plek[]; fout: string | null; opnieuwAanmelden: boolean };
const ronde = async () => { db.prepare("UPDATE bijhouden_bron SET gekeken = NULL, wacht = 0").run(); db.prepare("UPDATE bijhouden_plek SET gekeken = NULL").run(); await bijhoudenRonde(); };
const koppel = async (dienst: string, velden: Record<string, string>, code = 200) => doe("POST", "/api/koppelingen", { dienst, velden }, code);
const titels = (agenda: number | null) => db.prepare("SELECT title FROM events WHERE calendar_id = ? ORDER BY start, uid").pluck().all(agenda);

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  nc = await nepDav("nextcloud"); ic = await nepDav("icloud", "ik@icloud.test");
  const i = DAV.find((d) => d.id === "icloud")!; Object.assign(i, { hosts: ["127.0.0.1"], agenda: () => [`${ic.adres}/`], contacten: () => [`${ic.adres}/`] });
});
after(async () => { lokaalVoorTests(false); await app.close(); nc.dicht(); ic.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Nextcloud: het adres van de site is genoeg, en je ziet wat er staat", async () => {
  const prive = nc.map("personal", { naam: "Persoonlijk & meer", soort: "calendar", kan: ["VEVENT", "VTODO"], kleur: "#0082c9ff" }), boek = nc.map("contacts", { naam: "Contacten", soort: "addressbook" }), klus = nc.map("klussen", { naam: "Klussen", soort: "calendar", kan: ["VTODO"] });
  nc.map("contact_birthdays", { naam: "Verjaardagen", soort: "calendar", kan: ["VEVENT"] }); nc.map("z-app-generated--contactsinteraction--recent", { naam: "Onlangs", soort: "addressbook" }); nc.map("inbox", { naam: "Inbox", soort: "" });
  nc.zet(prive, "een.ics", event("een", "Vergadering <1>", ";TZID=Europe/Amsterdam:20260105T100000", "DTEND;TZID=Europe/Amsterdam:20260105T110000")); nc.zet(prive, "a b@c.ics", event("twee", "Vrij", ";VALUE=DATE:20260106"));
  nc.zet(klus, "k1.ics", todo("k1", "Schuur verven", "DUE;TZID=Europe/Amsterdam:20260110T090000", "DESCRIPTION:Groen\\, twee lagen")); nc.zet(klus, "k2.ics", todo("k2", "Klaar", "STATUS:COMPLETED", "COMPLETED:20260101T100000Z"));
  for (let i = 0; i < 60; i++) nc.zet(boek, `p${i}.vcf`, kaart(`p${i}`, `Mens Nummer${i}`, `EMAIL;TYPE=HOME:mens${i}@buiten.test`)); nc.zet(boek, "leeg.vcf", ["BEGIN:VCARD", "VERSION:3.0", "UID:leeg", "END:VCARD"]);
  await koppel("dav-nextcloud", { adres: nc.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "fout" }, 401).catch(() => koppel("dav-nextcloud", { adres: nc.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "fout" }, 400));
  const k = await koppel("dav-nextcloud", { adres: nc.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234" }); assert.equal(k.naam, "Nextcloud, ik@voorbeeld.test"); await ronde();
  let b = await bron(k.id); assert.deepEqual(b.plekken.map((p) => [p.soort, p.naam, p.voorstel]), [["agenda", "Persoonlijk & meer", true], ["agenda", "Verjaardagen", false], ["contacten", "Contacten", true], ["contacten", "Onlangs", false], ["taken", "Klussen", true], ["taken", "Persoonlijk & meer", false]]);
  await doe("PUT", `/api/bijhouden/${k.id}`, { aan: b.plekken.filter((p) => p.voorstel).map((p) => p.id) }); await ronde(); b = await bron(k.id);
  assert.deepEqual(b.plekken.filter((p) => p.aan).map((p) => [p.naam, p.aantal, p.mis, p.fout]), [["Persoonlijk & meer", 2, 0, null], ["Contacten", 60, 1, null], ["Klussen", 2, 0, null]]); assert.ok(nc.staat.grootste <= 50);
  const agenda = b.plekken[0].doel; assert.deepEqual(titels(agenda), ["Vergadering <1>", "Vrij"]); assert.equal(db.prepare("SELECT color FROM calendars WHERE id = ?").pluck().get(agenda), "#0082c9");
  assert.deepEqual(db.prepare("SELECT title, note, due, done_at FROM tasks ORDER BY id").all(), [{ title: "Schuur verven", note: "Groen, twee lagen", due: "2026-01-10", done_at: null }, { title: "Klaar", note: "", due: null, done_at: Date.parse("2026-01-01T10:00:00Z") }]);

  // Niets veranderd: alleen vragen of er iets is.
  nc.staat.vragen.length = 0; await ronde(); assert.ok(!nc.staat.vragen.some((v) => v.startsWith("REPORT")), String(nc.staat.vragen));
  nc.zet(prive, "een.ics", event("een", "Vergadering verzet", ";TZID=Europe/Amsterdam:20260107T100000")); nc.weg(prive, "a b@c.ics"); nc.staat.vragen.length = 0; await ronde();
  assert.deepEqual(titels(agenda), ["Vergadering verzet"]); assert.equal(nc.staat.vragen.filter((v) => v.includes("multiget")).length, 1); assert.equal(nc.staat.anders, 0);
});

test("Nextcloud: wachtwoord ingetrokken, server druk, en een agenda die daar weg is", async () => {
  const id = (await doe("GET", "/api/bijhouden")).bronnen[0].id as string, agenda = (await bron(id)).plekken[0].doel;
  nc.staat.status = 503; await ronde(); let b = await bron(id); assert.ok(b.fout); assert.equal(b.opnieuwAanmelden, false); nc.staat.status = 0;
  const p = [...nc.staat.mappen.keys()].find((x) => x.includes("personal"))!, m = nc.staat.mappen.get(p)!; nc.staat.mappen.delete(p); await ronde(); b = await bron(id); assert.equal(b.fout, null); assert.equal(b.plekken[0].weg, true); assert.equal(titels(agenda).length, 1, "wat hier is blijft staan");
  nc.staat.mappen.set(p, m); await ronde(); assert.equal((await bron(id)).plekken[0].weg, false);
  db.prepare("UPDATE bijhouden_plek SET weg = 1 WHERE koppeling_id = ? AND soort = 'agenda' AND aan = 1").run(id); nc.staat.mappen.delete(p); await ronde();
  assert.ok(!(await bron(id)).plekken.some((x) => x.doel === agenda && x.aan)); assert.equal((await doe("GET", "/api/calendars")).find((c: { id: number }) => c.id === agenda).role, "owner", "na een paar dagen is hij gewoon van jou");
  nc.staat.wachtwoord = "ingetrokken"; await ronde(); b = await bron(id); assert.equal(b.opnieuwAanmelden, true); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.koppeling'").pluck().get(), 1);
  nc.staat.wachtwoord = "app-1234"; await doe("PATCH", `/api/koppelingen/${id}`, { velden: { adres: nc.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234" } }); await ronde(); assert.equal((await bron(id)).opnieuwAanmelden, false);
});

test("iCloud: van de ene server naar de andere, en groepen zijn geen mensen", async () => {
  const thuis = ic.map("home", { naam: "Thuis", soort: "calendar", kan: ["VEVENT"], kleur: "#FF2968FF" }), boek = ic.map("card", { naam: "", soort: "addressbook" });
  ic.zet(thuis, "a.ics", event("a", "Reeks", ";TZID=Europe/Amsterdam:20260105T100000", "RRULE:FREQ=DAILY;COUNT=3", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM"));
  ic.zet(boek, "anna.vcf", kaart("anna", "Anna Appel", "item1.TEL;type=pref:0612345678", "BDAY;value=date:1980-05-04")); ic.zet(boek, "groep.vcf", kaart("groep", "Vrienden", "X-ADDRESSBOOKSERVER-KIND:group", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:anna"));
  const k = await koppel("dav-icloud", { gebruiker: "ik@icloud.test", wachtwoord: "app-1234" }); await ronde(); let b = await bron(k.id); assert.deepEqual(b.plekken.map((p) => [p.soort, p.naam, p.voorstel]), [["agenda", "Thuis", true], ["contacten", "card", true]]);
  await doe("PUT", `/api/bijhouden/${k.id}`, { aan: b.plekken.map((p) => p.id) }); await ronde(); b = await bron(k.id); assert.deepEqual(b.plekken.map((p) => [p.aantal, p.mis, p.fout]), [[1, 0, null], [1, 0, null]]);
  assert.ok(db.prepare("SELECT 1 FROM contacts WHERE name = 'Anna Appel' AND phone LIKE '%0612345678%'").get()); assert.ok(!db.prepare("SELECT 1 FROM contacts WHERE name = 'Vrienden'").get());
  ic.staat.vragen.length = 0; await ronde(); assert.ok(!ic.staat.vragen.some((v) => v.includes("multiget")), "de groep vragen we niet steeds opnieuw"); assert.equal(ic.staat.anders, 0);
});

test("een andere Eigen Cloud: de echte server aan de andere kant", async () => {
  const poort = (await app.listen({ port: 0, host: "127.0.0.1" })).split(":").at(-1);
  const w = await doe("POST", "/api/security/credentials", { password: "een-lang-wachtwoord", label: "Andere cloud", scopes: ["caldav", "carddav"] }), eigen = (await doe("GET", "/api/calendars")).find((c: { role: string }) => c.role === "owner").id as number;
  await doe("POST", "/api/events", { calendar_id: eigen, title: "Uit de andere cloud", start: Date.parse("2026-05-01T10:00:00Z"), end: Date.parse("2026-05-01T11:00:00Z") });
  const k = await koppel("dav-server", { adres: `http://127.0.0.1:${poort}/`, gebruiker: w.username ?? "rene@huis.test", wachtwoord: w.password ?? w.secret }); await ronde();
  const b = await bron(k.id), er = b.plekken.filter((p) => p.soort === "agenda"); assert.ok(er.length >= 1); assert.ok(b.plekken.some((p) => p.soort === "contacten"));
  const bronAgenda = (await doe("GET", "/api/calendars")).find((c: { id: number }) => c.id === eigen).name as string; await doe("PUT", `/api/bijhouden/${k.id}`, { aan: [er.find((p) => p.naam === bronAgenda)!.id] }); await ronde();
  const p = (await bron(k.id)).plekken.find((x) => x.aan)!; assert.equal(p.fout, null); assert.ok(titels(p.doel).includes("Uit de andere cloud"));
});

test("rare antwoorden: taken zonder tijd, tekens en een pagina in plaats van een agenda", async () => {
  assert.deepEqual(taakUit(todo("x", " Twee\\nregels ", "DUE;VALUE=DATE:20260301", "STATUS:CANCELLED").join("\r\n")), { titel: "Twee regels", notitie: "", datum: "2026-03-01", klaar: 1 }); assert.equal(taakUit(event("x", "Geen taak", ":20260101T100000Z").join("\r\n")), null);
  assert.equal(tekst("a &lt;b&gt; &#x20AC; &amp;lt;"), "a <b> € &lt;"); assert.equal(tekst({ cdata: "x &amp; y" }), "x &amp; y");
  await koppel("dav-server", { adres: `${nc.adres}/index.html`, gebruiker: "iemand", wachtwoord: "fout" }, 401).catch(() => null);
  const leeg = await nepDav("icloud"); await koppel("dav-server", { adres: leeg.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234" }, 400); leeg.dicht();
});
