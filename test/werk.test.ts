/** Klanten, uren en ritten: eigen gegevens, mail en afspraken vanzelf bij de goede klant, en uren die op een factuur staan liggen vast. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "werk-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { contactRonde, vergeetRonde } = await import("../src/werk/klanten.js");
const { draagOver } = await import("../src/vertrek/index.js");
const { csvCel } = await import("../src/werk/basis.js");
const { leesDuur, leesEuro, uurTekst, kilometers, euro } = await import("../web/shared/werkgetallen.js" as string);

const DAG = 864e5, TABELLEN = ["klanten", "klant_projecten", "klant_contact", "klant_koppelingen", "uren", "uren_overslaan", "uren_klok", "ritten"];
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0, nr = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => ok(await call(method, url, body, token));
const klant = (b: object = {}, token = eigenaar) => doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["@jansen.test"], ...b }, token);
const mail = (van: string, onderwerp: string, op = Date.now()) => storeRawMessage(Buffer.from(`From: ${van}\r\nTo: rene@huis.test\r\nSubject: ${onderwerp}\r\nMessage-ID: <w${++nr}@test>\r\nDate: ${new Date(op).toUTCString()}\r\n\r\nHallo\r\n`));
const verstuurd = async (aan: string, op = Date.now()) => { const id = await mail("rene@huis.test", "Van mij", op); db.prepare("UPDATE messages SET folder='sent', to_addrs=?, date=? WHERE id=?").run(JSON.stringify([{ address: aan }]), op, id); };
const afspraak = async (b: object) => (await doe("POST", "/api/events", { title: "Overleg", ...b })).id as number;
const dag = (ms: number) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  lidId = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of [...TABELLEN, "messages", "events", "tasks", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); db.prepare("DELETE FROM settings WHERE key LIKE 'werk:%'").run(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("getallen lezen zoals mensen ze intikken", () => {
  assert.deepEqual(["1:30", "1,5", "1.5", "90m", "2u", "0:05"].map(leesDuur), [90, 90, 90, 90, 120, 5]);
  for (const fout of ["", "0", "1:75", "abc", "-1"]) assert.throws(() => leesDuur(fout), fout);
  assert.deepEqual(["85", "85,50", "85.5", "1.250,50", "€ 1.250"].map(leesEuro), [8500, 8550, 8550, 125050, 125000]);
  assert.throws(() => leesEuro("veel"));
  assert.equal(uurTekst(95), "1:35"); assert.equal(kilometers(12500), "12,5"); assert.equal(euro(125050, false), "1250,50");
  assert.equal(csvCel("=HYPERLINK(1)"), "'=HYPERLINK(1)"); assert.equal(csvCel('a;"b"'), '"a;""b"""'); assert.equal(csvCel(1.5), "1,5");
});

test("een klant: mail, afspraken en contact staan op volgorde in zijn dossier", async () => {
  const k = await klant(), nu = Date.now();
  await mail("Jan <jan@jansen.test>", "Bestelling", nu - 3 * DAG); await mail("Els <els@anders.test>", "Iets anders"); await mail("x@nietjansen.test", "Lijkt erop"); await verstuurd("piet@jansen.test", nu - 2 * DAG); await verstuurd("piet@jansen.test.nl", nu);
  await afspraak({ start: nu - DAG, end: nu - DAG + 36e5, title: "Langs bij bakkerij jansen" }); const intake = await afspraak({ start: nu + DAG, end: nu + DAG + 36e5, title: "Intake" });
  db.prepare("INSERT INTO event_guests (event_id,user_id,address,name,status,sent) VALUES (?,1,'jan@jansen.test','','needs-action',0)").run(intake);
  await afspraak({ start: nu - DAG, end: nu - DAG + 36e5, title: "Bakkerij Jansensen" });
  await doe("POST", `/api/klanten/${k.id}/contact`, { soort: "bellen", tekst: "Wil meer broodjes" });
  const d = await doe("GET", `/api/klanten/${k.id}`);
  assert.deepEqual(d.tijdlijn.map((m: any) => m.soort), ["contact", "agenda", "mail", "mail"]); assert.equal(d.tijdlijn[2].uit, true); assert.equal(d.mails, 2);
  assert.deepEqual(d.straks.map((a: any) => a.titel), ["Intake"]);
  const [lijst] = (await doe("GET", "/api/klanten")).items; assert.ok(nu - lijst.laatst < DAG / 2);
  assert.deepEqual((await doe("GET", `/api/klanten/${k.id}/tijdlijn?voor=${d.tijdlijn[1].op}`)).items.length, 2);
  assert.equal((await doe("GET", "/api/klant-bij?adres=NIEUW@jansen.test")).klant.naam, "Bakkerij Jansen");
  assert.equal((await doe("GET", "/api/klant-bij?adres=x@nietjansen.test")).klant, null);
});

test("adressen: geen heel gmail, geen dubbele, en je ziet alleen je eigen klanten", async () => {
  assert.match((await call("POST", "/api/klanten", { naam: "A", adressen: ["@gmail.com"] })).json().error, /iedereen een adres/);
  assert.equal((await call("POST", "/api/klanten", { naam: "A", adressen: ["geen adres"] })).statusCode, 400);
  const k = await klant(); assert.equal((await call("POST", "/api/klanten", { naam: "B", adressen: ["@Jansen.test"] })).statusCode, 409);
  for (const [m, u, b] of [["GET", `/api/klanten/${k.id}`], ["PATCH", `/api/klanten/${k.id}`, { naam: "x" }], ["DELETE", `/api/klanten/${k.id}`], ["POST", `/api/klanten/${k.id}/contact`, { soort: "bellen" }], ["POST", "/api/uren", { klant: k.id, dag: "2026-12-01", minuten: 60 }], ["POST", "/api/uren/afrekenen", { klant: k.id }], ["POST", `/api/klanten/${k.id}/map`, {}]] as [string, string, object?][])
    assert.equal((await call(m, u, b, lid)).statusCode, 404, `${m} ${u}`);
  assert.deepEqual((await doe("GET", "/api/klanten", undefined, lid)).items, []);
  assert.equal((await app.inject("/api/klanten")).statusCode, 401);
  // Een taak van iemand anders koppelen kan niet.
  const t = await doe("POST", "/api/taken", { titel: "Van lid" }, lid); assert.equal((await call("POST", `/api/klanten/${k.id}/koppel`, { soort: "taak", ding: t.id })).statusCode, 404);
});

test("voorstellen: alleen mensen met wie je heen en weer mailt", async () => {
  await mail("Jan <jan@jansen.test>", "a"); await mail("Els <els@jansen.test>", "b"); await verstuurd("jan@jansen.test"); await verstuurd("els@jansen.test");
  await mail("Kim <kim@gmail.com>", "c"); await verstuurd("kim@gmail.com"); await mail("nieuws@winkel.test", "d"); await verstuurd("lid@huis.test"); await mail("lid@huis.test", "e");
  const v = (await doe("GET", "/api/klant-voorstellen")).items;
  assert.deepEqual(v.map((x: any) => [x.naam, x.adressen[0], x.bericht]), [["Jansen", "@jansen.test", 4], ["Kim", "kim@gmail.com", 2]]);
  const bij = (a: string) => doe("GET", `/api/klant-bij?adres=${a}`); assert.equal((await bij("Jan@jansen.test")).nieuw.naam, "Jansen"); assert.deepEqual(await bij("nieuws@winkel.test"), { klant: null, nieuw: null });
  await klant(); assert.equal((await doe("GET", "/api/klant-voorstellen")).items.length, 1);
});

test("uren: tarief van toen, factuur ligt vast, weer openzetten, en de klant kan niet zomaar weg", async () => {
  await doe("PUT", "/api/uren/keuzes", { tarief: 8000 });
  const k = await klant({ tarief: 9000 }), p = await doe("POST", `/api/klanten/${k.id}/projecten`, { naam: "Winkel", tarief: 10000, budget: 600 }), ander = await klant({ naam: "Ander", adressen: [] });
  const a = await doe("POST", "/api/uren", { klant: k.id, dag: "2026-11-30", minuten: 90, tekst: "Ontwerp" }), b = await doe("POST", "/api/uren", { project: p.id, dag: "2026-12-02", minuten: 60 }), intern = await doe("POST", "/api/uren", { dag: "2026-12-03", minuten: 30, tekst: "Boekhouding" });
  assert.deepEqual([a.bedrag, b.bedrag, b.klant, intern.bedrag, intern.declarabel], [13500, 10000, k.id, 0, false]);
  assert.equal((await call("POST", "/api/uren", { klant: ander.id, project: p.id, dag: "2026-12-02", minuten: 5 })).statusCode, 400);
  assert.equal((await call("POST", "/api/uren", { dag: "2026-02-31", minuten: 5 })).statusCode, 400);
  await doe("PATCH", `/api/klanten/${k.id}`, { tarief: 20000 });
  assert.equal((await doe("PATCH", `/api/uren/${a.id}`, { klant: k.id, minuten: 60 })).bedrag, 9000, "oud tarief blijft");
  const x = await doe("POST", "/api/uren/afrekenen", { klant: k.id, tot: "2026-11-30" }); assert.deepEqual([x.aantal, x.minuten, x.bedrag], [1, 60, 9000]);
  assert.equal((await call("PATCH", `/api/uren/${a.id}`, { minuten: 5 })).statusCode, 409); assert.equal((await call("DELETE", `/api/uren/${a.id}`)).statusCode, 409);
  assert.equal((await call("POST", "/api/uren/afrekenen", { klant: k.id, tot: "2026-11-30" })).statusCode, 409);
  assert.equal((await call("DELETE", `/api/klanten/${k.id}`)).statusCode, 409); assert.equal((await call("DELETE", `/api/projecten/${p.id}`)).statusCode, 409);
  const csv = await call("GET", `/api/uren/export.csv?factuur=${x.moment}`); assert.equal(csv.body.trim().split("\r\n").length, 2); assert.match(csv.body, /2026-11-30;Bakkerij Jansen;;;Ontwerp;1;Ja;90;90;/);
  const i = await doe("GET", "/api/uren/inzicht?jaar=2026"); assert.equal(i.minuten, 150); assert.equal(i.maanden[10].minuten, 60); assert.deepEqual(i.open, { minuten: 60, bedrag: 10000 }); assert.equal(i.doel, 1225);
  await doe("POST", "/api/uren/heropenen", { moment: x.moment }); await doe("DELETE", `/api/uren/${a.id}`);
  await doe("DELETE", `/api/klanten/${ander.id}`);
});

test("uren overnemen uit agenda en taken, elk maar één keer", async () => {
  const k = await klant(), nu = Date.now(), gister = nu - DAG;
  await afspraak({ start: gister, end: gister + 54e5, title: "Bakkerij Jansen: overleg" }); await afspraak({ start: nu + 36e5, end: nu + 72e5, title: "Bakkerij Jansen later" }); await afspraak({ start: gister, end: gister + 36e5, title: "Tandarts" });
  const t = await doe("POST", "/api/taken", { titel: "Offerte maken" }); await doe("POST", `/api/klanten/${k.id}/koppel`, { soort: "taak", ding: t.id }); await doe("POST", `/api/taken/${t.id}/klaar`, { klaar: true });
  const url = `/api/uren/voorstellen?van=${dag(nu - 7 * DAG)}&tot=${dag(nu)}&tz=Europe/Amsterdam`, v = (await doe("GET", url)).items;
  assert.deepEqual(v.map((x: any) => [x.tekst, x.minuten, x.klant]), [["Bakkerij Jansen: overleg", 90, k.id], ["Offerte maken", null, k.id]]);
  const u = { klant: k.id, dag: v[0].dag, minuten: 90, bron: v[0].bron }; await doe("POST", "/api/uren", u); assert.equal((await call("POST", "/api/uren", u)).statusCode, 409);
  await doe("POST", "/api/uren/overslaan", { bron: v[1].bron }); assert.deepEqual((await doe("GET", url)).items, []);
  assert.equal((await call("GET", "/api/uren/voorstellen?van=2020-01-01&tot=2026-01-01")).statusCode, 400);
});

test("Jira boekt per gebruiker, site en werkregel maar één keer en houdt rekening met de afspraak", async () => {
  const k = await klant({ tarief: 9000 }), p = await doe("POST", `/api/klanten/${k.id}/projecten`, { naam: "Beheer", tarief: 11000 });
  await doe("POST", `/api/klanten/${k.id}/afspraken`, { soort: "maand", naam: "Basis", minuten: 60, begin: "2026-03-01", bedrag: 15000 });
  const url = "/api/uren/jira", item = { id: "123", dag: "2026-03-03", tekst: "ABC-3", minuten: 60 };
  const body = { klant: k.id, project: p.id, site: "support", proef: false, items: [item, item, { ...item, id: "124", dag: "2026-03-04" }] };
  assert.equal((await doe("POST", url, { ...body, proef: true })).minuten, 120);
  assert.equal((await call("POST", url, body, lid)).statusCode, 404);
  assert.equal((await call("POST", url, { ...body, items: [item, { ...item, dag: "2026-02-31" }] })).statusCode, 400);
  assert.equal((await doe("GET", "/api/uren")).totaal, 0);
  assert.equal((await doe("POST", url, body)).overgeslagen, 1);
  assert.equal((await doe("POST", url, body)).overgeslagen, 3);
  const { items } = await doe("GET", "/api/uren");
  assert.equal(items.length, 2); assert.ok(items[1].afspraak); assert.equal(items[0].afspraak, null); assert.equal(items[0].bedrag, 11000);
});

test("stopwatch: loopt door, is bij te stellen en rondt af", async () => {
  const k = await klant(), nu = Date.now();
  assert.equal((await call("POST", "/api/uren/klok/stop", {})).statusCode, 409);
  await doe("POST", "/api/uren/klok", { klant: k.id, tekst: "Bouwen", begin: nu - 62 * 60_000 }); const { loopt } = await doe("GET", "/api/uren/klok"); assert.equal(loopt.klant, k.id);
  await doe("POST", "/api/uren/klok", { klant: k.id, tekst: "Bouwen en testen" }); assert.equal((await doe("GET", "/api/uren/klok")).loopt.begin, loopt.begin);
  const { uren } = await doe("POST", "/api/uren/klok/stop", { tz: "Europe/Amsterdam" }); assert.equal(uren.minuten, 65); assert.equal(uren.tekst, "Bouwen en testen");
  assert.equal((await call("POST", "/api/uren/klok", { begin: nu - 3 * DAG })).statusCode, 400);
  await doe("POST", "/api/uren/klok", {}); assert.equal((await doe("POST", "/api/uren/klok/stop", { weg: true })).uren, null); assert.equal((await doe("GET", "/api/uren")).totaal, 1);
});

test("ritten: heen en terug, vaste route en export", async () => {
  const r = await doe("POST", "/api/ritten", { dag: "2026-12-01", van: "Thuis", naar: "=Utrecht", meters: 12500, retour: true }); assert.equal(r.bedrag, 625);
  const l = await doe("GET", "/api/ritten?van=2026-01-01&tot=2026-12-31"); assert.deepEqual([l.meters, l.bedrag, l.vaak[0].meters], [25000, 625, 12500]);
  assert.match((await call("GET", "/api/uren/export.csv?soort=ritten")).body, /2026-12-01;;Thuis;'=Utrecht;Ja;25;0,25;6,25;/);
  assert.equal((await call("DELETE", `/api/ritten/${r.id}`, undefined, lid)).statusCode, 404); await doe("DELETE", `/api/ritten/${r.id}`);
});

test("een klantmap in Bestanden, en zoeken vindt de klant", async () => {
  const k = await klant({ telefoon: "0301234567" }), { id } = await doe("POST", `/api/klanten/${k.id}/map`, {}); assert.equal((await doe("POST", `/api/klanten/${k.id}/map`, {})).id, id);
  assert.equal((await doe("GET", `/api/klanten/${k.id}`)).map.id, id);
  const z = await doe("GET", "/api/zoeken?q=bakkerij"); assert.match(JSON.stringify(z), new RegExp(`werk/klant/${k.id}`));
});

test("lang geen contact geeft één stille melding", async () => {
  const k = await klant({ contactDagen: 30 }), nu = Date.now(); await mail("jan@jansen.test", "Oud", nu - 45 * DAG); db.prepare("UPDATE messages SET date = ?").run(nu - 45 * DAG);
  const n = () => db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.contact'").pluck().get();
  vergeetRonde(); await contactRonde(nu); assert.equal(n(), 1); vergeetRonde(); await contactRonde(nu + DAG); assert.equal(n(), 1);
  await doe("POST", `/api/klanten/${k.id}/contact`, { soort: "bellen" }); vergeetRonde(); await contactRonde(nu + 2 * DAG); assert.equal(n(), 1);
});

test("staat het onderdeel uit, dan is er niets van te zien en blijft alles bewaard", async () => {
  const k = await klant({ contactDagen: 1 });
  await doe("PUT", "/api/gebruik", { onderdelen: { werk: false } });
  assert.equal((await call("GET", "/api/klanten")).statusCode, 404); assert.equal((await call("GET", "/api/uren")).statusCode, 404);
  assert.doesNotMatch(JSON.stringify(await doe("GET", "/api/zoeken?q=bakkerij")), /werk\/klant/); assert.doesNotMatch(JSON.stringify(await doe("GET", "/api/zoeken?q=urenregistratie")), /#werk/);
  vergeetRonde(); await contactRonde(Date.now() + 9 * DAG); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 0);
  await doe("PUT", "/api/gebruik", { onderdelen: { werk: true } });
  assert.equal((await doe("GET", "/api/klanten")).items[0].id, k.id); assert.match(JSON.stringify(await doe("GET", "/api/zoeken?q=urenregistratie")), /#werk/);
});

test("overdragen: klanten en uren gaan mee, dezelfde afspraak botst niet", async () => {
  const bron = "agenda:7@1766000000000", u = { dag: "2026-12-01", minuten: 60, bron }; await doe("POST", "/api/uren", u); const k = await klant({}, lid); await doe("POST", "/api/uren", { ...u, klant: k.id }, lid); await doe("POST", "/api/uren/klok", {}, lid); await doe("POST", "/api/uren/klok", {});
  db.transaction(() => draagOver(lidId, 1))();
  assert.equal((await doe("GET", "/api/uren")).totaal, 2); assert.equal((await doe("GET", `/api/klanten/${k.id}`)).naam, "Bakkerij Jansen"); assert.deepEqual((await doe("GET", "/api/klanten", undefined, lid)).items, []);
});

test("wie weggaat laat niets achter", async () => {
  const k = await klant({}, lid); await doe("POST", "/api/uren", { klant: k.id, dag: "2026-12-01", minuten: 60 }, lid); await doe("PUT", "/api/uren/keuzes", { tarief: 1 }, lid);
  deleteUserData(lidId);
  for (const t of TABELLEN) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(lidId), 0, t);
  assert.equal(db.prepare("SELECT COUNT(*) FROM settings WHERE key = ?").pluck().get(`werk:${lidId}`), 0);
});
