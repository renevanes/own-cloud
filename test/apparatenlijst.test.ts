/** Apparaten: wie wat ziet, geven en terugkrijgen, garantie, overnemen, een lijst inlezen, en de koppeling met Tickets en Compliance. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "apparaten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { garantieRonde } = await import("../src/apparaten/basis.js");
const { leesLijst } = await import("../src/apparaten/overnemen.js");
const { bezittingenNu } = await import("../src/compliance/bezittingen.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", S = 0, T = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = baas, code = 200) => { const r = await call(method, `/api/apparaten${url}`, body, token); assert.equal(r.statusCode, code, r.body); return r.json() as any; };
const add = async (name: string) => { const id = (await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).json().user.id as number; return [id, (await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).json().token] as [number, string]; };
const DAG = 864e5, over = (n: number) => dagHier(Date.now() + n * DAG);

before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken(); await call("PUT", "/api/gebruik", { soort: "bedrijf" }); [S, sanne] = await add("Sanne"); [T, tim] = await add("Tim"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["apparaten", "apparaat_regels", "meldingen", "compliance_register", "tickets", "ticket_dingen"]) db.prepare(`DELETE FROM ${t}`).run(); });

test("wie iets heeft ziet het bij Van mij; een ander niet, en de prijs ziet alleen wie het beheert", async () => {
  const a = await doe("POST", "", { naam: "Laptop 14", soort: "laptop", serie: "PF-123", prijs: 89_900, notitie: "Kras op de klep", user_id: S, stand: "gebruik" }); assert.equal(a.wie.naam, "Sanne"); assert.equal(db.prepare("SELECT tekst FROM meldingen WHERE user_id = ? AND soort = 'team.apparaat'").pluck().get(S), "Dit staat nu op jouw naam."); assert.deepEqual(db.prepare("SELECT telefoon, computer FROM meldingen").get(), { telefoon: 0, computer: 0 });
  assert.equal((await doe("GET", "", undefined, sanne)).totaal, 1); const z = await doe("GET", `/${a.id}`, undefined, sanne); assert.equal(z.serie, "PF-123"); assert.ok(!("prijs" in z) && !("notitie" in z)); assert.equal(z.mag, false); assert.equal((await doe("GET", `/${a.id}`)).prijs, 89_900);
  await doe("GET", `/${a.id}`, undefined, tim, 404); await doe("GET", "?van=alles", undefined, tim, 403); for (const [m, u, b] of [["POST", "", { naam: "x" }], ["GET", "/lijst.csv"], ["GET", "/overnemen"], ["GET", `/${a.id}/qr.svg`], ["PUT", "/instellen", { vooraf: 0 }]] as const) assert.equal((await call(m, `/api/apparaten${u}`, b, tim)).statusCode, 403, u); await doe("PATCH", `/${a.id}`, { naam: "Van mij" }, sanne, 403); await doe("DELETE", `/${a.id}`, undefined, tim, 404);
  // Een printer is van iedereen: naam en plek, om er iets over te melden, en verder niets.
  const p = await doe("POST", "", { naam: "Printer hal", soort: "printer", plek: "Hal", serie: "geheim-1", stand: "gebruik" }); assert.deepEqual(await doe("GET", `/${p.id}`, undefined, tim), { id: p.id, naam: "Printer hal", soort: "printer", plek: "Hal", stand: "gebruik", kort: true, mag: false, meld: true, tickets: [] });
  const zoek = async (q: string, t: string) => ((await call("GET", `/api/zoeken?q=${q}`, undefined, t)).json() as any); assert.ok(JSON.stringify(await zoek("laptop", sanne)).includes("Laptop 14")); assert.ok(!JSON.stringify(await zoek("laptop", tim)).includes("Laptop 14"));
});

test("geven, reparatie, voorraad en weg; alles staat in het verloop", async () => {
  const a = await doe("POST", "", { naam: "Telefoon", soort: "telefoon", stand: "voorraad" }); let r = await doe("PATCH", `/${a.id}`, { user_id: S }); assert.deepEqual([r.stand, r.wie.id], ["gebruik", S]); r = await doe("PATCH", `/${a.id}`, { stand: "reparatie", reden: "Nieuw scherm" }); assert.equal(r.wie.id, S, "hij blijft van Sanne"); r = await doe("PATCH", `/${a.id}`, { stand: "gebruik" }); r = await doe("PATCH", `/${a.id}`, { bij: "Balie" }); assert.deepEqual(r.wie, { id: null, naam: "Balie" });
  r = await doe("PATCH", `/${a.id}`, { stand: "weg", reden: "Verkocht" }); assert.deepEqual([r.stand, r.wie], ["weg", null]); assert.deepEqual(r.regels.map((x: any) => [x.veld, x.naar]), [["stand", "weg"], ["wie", "Balie"], ["stand", "gebruik"], ["stand", "reparatie"], ["wie", "Sanne"], ["stand", "gebruik"], ["nieuw", ""]]); assert.equal(r.regels[0].reden, "Verkocht");
  assert.equal((await doe("GET", "?van=alles")).totaal, 0); assert.equal((await doe("GET", "?van=alles&stand=weg")).totaal, 1); await doe("PATCH", `/${a.id}`, { user_id: 9999 }, baas, 400); await doe("PATCH", `/${a.id}`, { gekocht: "2026-02-31" }, baas, 400); await doe("POST", "", { naam: "  " }, baas, 400); await doe("DELETE", `/${a.id}`); assert.equal(db.prepare("SELECT COUNT(*) FROM apparaat_regels").pluck().get(), 0);
});

test("gaat iemand weg, dan blijft staan wat nog terug moet komen", async () => {
  const [E] = await add("Eva"), a = await doe("POST", "", { naam: "Laptop Eva", soort: "laptop", user_id: E, stand: "gebruik" }); await doe("POST", "", { naam: "Scherm", soort: "scherm", user_id: S, stand: "gebruik" }); assert.equal((await doe("GET", "?van=alles&stand=let")).totaal, 0);
  const { wisAangemeld } = await import("../src/vertrek/index.js"); db.transaction(() => wisAangemeld(E))(); let r = await doe("GET", `/${a.id}`); assert.deepEqual([r.terug, r.wie], [true, { id: null, naam: "Eva" }]); assert.equal((await doe("GET", "?van=alles&stand=let")).items[0].naam, "Laptop Eva"); await doe("GET", `/${a.id}`, undefined, tim, 404);
  r = await doe("PATCH", `/${a.id}`, { stand: "voorraad" }); assert.deepEqual([r.terug, r.wie, r.stand], [false, null, "voorraad"]);
});

test("garantie: op tijd bericht, één keer, en alleen in de app", async () => {
  await doe("PUT", "/instellen", { vooraf: 30 }); const maak = (naam: string, garantie: string, stand = "gebruik") => doe("POST", "", { naam, garantie, stand }); await maak("Bijna", over(10)); await maak("Later", over(60)); await maak("Voorbij", over(-3)); await maak("Weg", over(5), "weg");
  const er = () => db.prepare("SELECT user_id, titel, telefoon, computer FROM meldingen WHERE soort = 'team.garantie'").all(); garantieRonde(); garantieRonde(Date.now() + DAG); assert.deepEqual(er(), [{ user_id: 1, titel: "Bijna", telefoon: 0, computer: 0 }]); assert.deepEqual((await doe("GET", "?van=alles&stand=let")).items.map((x: any) => x.naam), ["Bijna"]);
  await doe("PUT", "/instellen", { vooraf: 0 }); assert.equal((await doe("GET", "?van=alles&stand=let")).totaal, 0); garantieRonde(Date.now() + 40 * DAG); assert.equal(er().length, 1); await doe("PUT", "/instellen", { vooraf: 30 });
});

test("een lijst uit Excel: kolommen herkennen, dubbel overslaan en zeggen wat we niet begrijpen", async () => {
  const tekst = "\ufeffOmschrijving;Categorie;Merk;Model;Serienummer;Medewerker;Locatie;Aankoopdatum;Prijs;Garantie tot;Status\r\nLaptop Sanne;Notebook;Lenovo;T14;PF1;Sanne;Kantoor;3-2-2025;€ 1.249,50;2028-02-03;In gebruik\r\nPrinter;;HP;M400;PF2;Balie;Hal;gisteren ofzo;300;;\r\nOude laptop;Laptop;;;PF1;;;;;;\r\n;;;;;;;;;;\r\nReserve;Telefoon;;;PF3;;;;abc;;Magazijn\r\n";
  const g = leesLijst(tekst); assert.deepEqual([g.goed.length, g.dubbel, g.mis], [3, 1, [{ rij: 3, tekst: "De datum van aankoop begrijpen we niet" }, { rij: 6, tekst: "De prijs begrijpen we niet" }]]); assert.deepEqual(g.goed[0], { naam: "Laptop Sanne", soort: "laptop", model: "Lenovo T14", serie: "PF1", nummer: "", plek: "Kantoor", winkel: "", notitie: "", gekocht: "2025-02-03", garantie: "2028-02-03", prijs: 124_950, stand: "gebruik", user_id: S }); assert.deepEqual([g.goed[1].soort, g.goed[1].bij, g.goed[1].prijs, g.goed[2].stand], ["printer", "Balie", 30_000, "voorraad"]);
  const r = await doe("POST", "/inlezen", { tekst }); assert.equal(r.aantal, 3); assert.equal((await doe("GET", "/stand")).totaal, 0, "eerst alleen laten zien"); await doe("POST", "/inlezen", { tekst, doe: true }); assert.equal((await doe("GET", "/stand")).totaal, 3); assert.equal((await doe("POST", "/inlezen", { tekst })).dubbel, 4); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 0); await doe("POST", "/inlezen", { tekst: "Naam" }, baas, 400); await doe("POST", "/inlezen", { tekst: "foo;bar\n1;2" }, baas, 400);
  const uit = (await call("GET", "/api/apparaten/lijst.csv")).body; assert.match(uit, /Laptop Sanne;Laptop;Lenovo T14;PF1;;Sanne;Kantoor;In gebruik;2025-02-03;1249,50;;2028-02-03;/); assert.equal(leesLijst(uit).dubbel, 3, "wat je downloadt kun je weer inlezen");
});

test("overnemen wat de cloud al kent, en dan staat het bij Compliance niet dubbel", async () => {
  const nu = Date.now(); db.prepare("INSERT INTO compliance_register (soort, id, waarden, weg, gemaakt, gewijzigd, naam, door) VALUES ('bezittingen','x1',?,0,?,?,'',1)").run(JSON.stringify({ naam: "Beamer zaal", soort: "anders", wie: "Tim", beveiligd: "nvt", bij: "ja" }), nu, nu); db.prepare("INSERT INTO compliance_register (soort, id, waarden, weg, gemaakt, gewijzigd, naam, door) VALUES ('bezittingen','x2',?,0,?,?,'',1)").run(JSON.stringify({ naam: "Boekhoudpakket", soort: "programma" }), nu, nu);
  const { items } = await doe("GET", "/overnemen"); assert.deepEqual(items.filter((i: any) => /^x/.test(i.id)), [{ id: "x1", naam: "Beamer zaal", soort: "scherm", wie: "Tim" }]); const toestel = items.filter((i: any) => i.id.startsWith("toestel-")); const voor = bezittingenNu(true).length; assert.equal((await doe("POST", "/overnemen", { ids: items.map((i: any) => i.id) })).aantal, items.length); assert.equal((await doe("GET", "/overnemen")).items.length, 0);
  const na = bezittingenNu(true); assert.equal(na.length, voor + 1, "alleen de beamer komt erbij, en die houdt zijn eigen regel"); assert.equal(na.find((b) => b.id === "x1")!.bij, "ja"); for (const t of toestel) assert.equal(na.filter((b) => b.id === t.id).length, 1); const rijen = (await call("GET", "/api/compliance/register/bezittingen")).body; assert.equal(rijen.split("Beamer zaal").length - 1, 1); assert.equal(rijen.split("Boekhoudpakket").length - 1, 1, "een programma blijft bij Compliance");
});

test("een ticket hangt aan een apparaat, en je kunt alleen kiezen wat je mag zien", async () => {
  const a = await doe("POST", "", { naam: "Laptop 14", soort: "laptop", user_id: S, stand: "gebruik" }), b = await doe("POST", "", { naam: "Printer hal", soort: "printer", stand: "gebruik" }), kies = async (t: string, q = "") => (await call("GET", `/api/tickets/dingen?soort=apparaten&q=${q}`, undefined, t)).json().items.map((x: any) => x.titel);
  assert.deepEqual([await kies(sanne), await kies(tim), await kies(baas), await kies(baas, "print")], [["Laptop 14", "Printer hal"], ["Printer hal"], ["Laptop 14", "Printer hal"], ["Printer hal"]]); const t = (await call("POST", "/api/tickets", { titel: "Scherm flikkert", soort: "storing", dingen: [{ soort: "apparaten", id: String(a.id) }] }, sanne)).json(); assert.equal(t.dingen[0].titel, "Laptop 14"); assert.equal((await doe("GET", `/${a.id}`, undefined, sanne)).tickets[0].titel, "Scherm flikkert");
  const mis = (await call("POST", "/api/tickets", { titel: "Nieuwsgierig", soort: "vraag", dingen: [{ soort: "apparaten", id: String(a.id) }, { soort: "apparaten", id: String(b.id) }] }, tim)).json(); assert.deepEqual(mis.dingen.map((d: any) => d.titel), ["Printer hal"]); assert.match((await call("GET", `/api/apparaten/${b.id}/qr.svg`)).body, /<svg/);
});

test("met het recht Apparaten beheren doet een collega het", async () => {
  assert.equal((await doe("GET", "/stand", undefined, tim)).beheert, false); const r = await call("PUT", `/api/rechten/van/${T}`, { punt: "recht-apparaten", mag: true }); assert.equal(r.statusCode, 200, r.body); assert.equal((await doe("GET", "/stand", undefined, tim)).beheert, true); await doe("POST", "", { naam: "Muis", soort: "anders" }, tim);
});
