import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import ajvPkg from "ajv/dist/2020.js";
import formatsPkg from "ajv-formats";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-platform-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "platform.test"; process.env.MAIL_FROM = "owner@platform.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { PUNTEN } = await import("../src/platform/punten.js");
const { omschrijving } = await import("../src/platform/openapi.js");
const { ALLE, maakSleutel } = await import("../src/platform/sleutels.js");
const { openBinnen } = await import("../src/platform/binnen.js");
const WACHTWOORD = "long-test-password";
let app: Awaited<ReturnType<typeof buildApp>>, token: string, alles: string, basis: string;

const ajv = new (ajvPkg as any).default({ strict: false }); ((formatsPkg as any).default ?? formatsPkg)(ajv);
const beschrijving = omschrijving(PUNTEN, "https://cloud.test") as any, geraakt = new Set<string>();
/** Een verzoek aan /api/v1; het antwoord moet precies kloppen met de beschrijving. */
async function api(method: string, url: string, body?: unknown, code?: number, sleutel = alles, kop: Record<string, string> = {}) {
  const r = await app.inject({ method: method as any, url: `/api/v1${url}`, payload: body as any, headers: { authorization: `Bearer ${sleutel}`, ...kop } }), pad = url.split("?")[0];
  if (code !== undefined) assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`);
  if (r.statusCode < 300) {
    const naam = Object.keys(beschrijving.paths).filter((p) => beschrijving.paths[p][method.toLowerCase()] && new RegExp(`^${p.replace("{id}", "[^/]+")}$`).test(pad))[0];
    geraakt.add(`${method} ${naam}`);
    const uit = beschrijving.paths[naam][method.toLowerCase()].responses[r.statusCode];
    assert.ok(uit, `${method} ${naam} gaf ${r.statusCode}`);
    const s = uit.content?.["application/json"]?.schema;
    if (s) assert.ok(ajv.validate(s, r.json()), `${method} ${naam}: ${ajv.errorsText()} ${r.body.slice(0, 500)}`);
  }
  return r.headers["content-type"]?.toString().includes("json") ? r.json() : r;
}
const eigen = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });

before(async () => {
  app = await buildApp(); setPassword(WACHTWOORD); token = createToken();
  await app.listen({ port: 0, host: "127.0.0.1" }); basis = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run();
  alles = maakSleutel(1, "Alles", [...ALLE], null).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een sleutel maken vraagt je wachtwoord, en je ziet hem maar één keer", async () => {
  const maak = (b: object) => eigen("POST", "/api/sleutels", { naam: "Mijn script", rechten: ["tasks:read"], password: WACHTWOORD, ...b });
  assert.equal((await maak({ password: "fout" })).statusCode, 400);
  assert.equal((await maak({ rechten: ["admin"] })).statusCode, 400);
  const r = await maak({ dagen: 1 }), { id, token: s } = r.json();
  assert.equal(r.statusCode, 200, r.body); assert.match(s, /^ec_[\w-]{43}$/);
  const lijst = (await eigen("GET", "/api/sleutels")).json();
  assert.ok(!JSON.stringify(lijst).includes(s)); assert.deepEqual(lijst.sleutels.find((x: any) => x.id === id).rechten, ["tasks:read"]);
  for (const tabel of ["koppelsleutels", "api_operations", "security_events"]) assert.ok(!JSON.stringify(db.prepare(`SELECT * FROM ${tabel}`).all()).includes(s), tabel);

  await api("GET", "/tasks", undefined, 200, s);
  assert.match((await api("POST", "/tasks", { title: "Mag niet" }, 403, s)).error, /tasks:write/);
  await api("GET", "/notes", undefined, 403, s);
  // Een sleutel werkt alleen op het koppelvlak, en een gewone inlog er juist niet.
  for (const u of ["/api/me", "/api/taken", "/api/sleutels", "/api/security"]) assert.equal((await eigen("GET", u, undefined, s)).statusCode, 401, u);
  assert.equal((await eigen("POST", "/api/taken", { titel: "x" }, s)).statusCode, 401);
  await api("GET", "/tasks", undefined, 401, token);

  db.prepare("UPDATE koppelsleutels SET verloopt = 1 WHERE id = ?").run(id);
  await api("GET", "/tasks", undefined, 401, s);
  assert.equal((await eigen("DELETE", `/api/sleutels/${id}`, undefined, createToken({ id: 2, sessionGen: 0 } as never))).statusCode, 404);
  assert.equal((await eigen("DELETE", `/api/sleutels/${id}`)).statusCode, 200);
});

test("de eigenaar ziet elke sleutel, trekt hem in, en het staat in het logboek van de cloud", async () => {
  const r = (await eigen("POST", "/api/sleutels", { naam: "Kassa", rechten: ["contacts:read"], password: WACHTWOORD })).json();
  const zie = async () => (await eigen("GET", "/api/toegang")).json().sleutels.filter((s: any) => s.naam === "Kassa"), [s] = await zie();
  assert.deepEqual(s.rechten, ["contacts:read"]); assert.ok(!JSON.stringify(s).includes(r.token));
  assert.equal((await eigen("DELETE", `/api/toegang/sleutels/${s.id}`)).statusCode, 200); assert.deepEqual(await zie(), []);
  await api("GET", "/contacts", undefined, 401, r.token);
  const log = (await eigen("GET", "/api/logboek?groep=delen")).json().regels; assert.equal(log.find((x: any) => x.soort === "sleutel-bij").detail, "Kassa"); assert.ok(log.some((x: any) => x.soort === "ingetrokken" && x.detail === "sleutels"));
});

test("agenda, taken, notities en contacten: maken, wijzigen, ophalen en weggooien", async () => {
  assert.deepEqual((await api("GET", "/me", undefined, 200)).address, "owner@platform.test");
  assert.equal((await api("GET", "/calendars", undefined, 200)).items[0].can_write, true);
  const e = await api("POST", "/events", { title: "Overleg", starts_at: "2027-03-01T09:00:00+01:00", ends_at: "2027-03-01T10:00:00+01:00", recurrence: "FREQ=WEEKLY;COUNT=3", location: null }, 201);
  assert.equal(e.starts_at, "2027-03-01T08:00:00.000Z");
  assert.equal((await api("GET", "/events?from=2027-03-01T00:00:00Z&to=2027-04-01T00:00:00Z", undefined, 200)).items.length, 3);
  assert.equal((await api("PATCH", `/events/${e.id}`, { title: "Ander overleg" }, 200)).title, "Ander overleg");
  await api("DELETE", `/events/${e.id}?occurrence=2027-03-08T08:00:00Z`, undefined, 204);
  assert.equal((await api("GET", "/events?from=2027-03-01T00:00:00Z&to=2027-04-01T00:00:00Z&q=ander", undefined, 200)).items.length, 2);
  await api("GET", `/events/${e.id}`, undefined, 200); await api("DELETE", `/events/${e.id}`, undefined, 204); await api("GET", `/events/${e.id}`, undefined, 404);
  await api("GET", "/events", undefined, 400); await api("POST", "/events", { title: "x", start: 1 }, 400);

  assert.equal((await api("GET", "/task-lists", undefined, 200)).items[0].id, null);
  const t = await api("POST", "/tasks", { title: "Planten water geven", due_on: "2027-01-04", repeats: "weekly" }, 201);
  assert.equal(t.repeats, "weekly"); assert.equal(t.completed_at, null);
  assert.equal((await api("POST", `/tasks/${t.id}/complete`, undefined, 200)).due_on > "2027-01-04", true);
  await api("POST", `/tasks/${t.id}/reopen`, undefined, 200); await api("PATCH", `/tasks/${t.id}`, { remind_at: "2027-02-01T08:00:00Z", list_id: null }, 200);
  const l = await api("GET", "/tasks?list_id=none&completed=false", undefined, 200); assert.equal(l.total, 1); assert.equal(l.items[0].remind_at, "2027-02-01T08:00:00.000Z");
  await api("GET", `/tasks/${t.id}`, undefined, 200); await api("DELETE", `/tasks/${t.id}`, undefined, 204);

  const n = await api("POST", "/notes", { title: "Idee", text: "Eerste versie" }, 201);
  const n2 = await api("PATCH", `/notes/${n.id}`, { text: "Tweede versie", revision: n.revision }, 200);
  await api("PATCH", `/notes/${n.id}`, { text: "Botsing", revision: n.revision }, 409);
  assert.equal(n2.text, "Tweede versie"); assert.equal((await api("GET", "/notes?q=tweede", undefined, 200)).total, 1);
  await api("GET", `/notes/${n.id}`, undefined, 200); await api("DELETE", `/notes/${n.id}`, undefined, 204);
  await api("DELETE", `/notes/${n.id}`, undefined, 404); // voorgoed wissen kan niet met een sleutel
  assert.ok(db.prepare("SELECT 1 FROM user_notes WHERE id = ?").get(n.id));

  const c = await api("POST", "/contacts", { name: "Anna de Vries", emails: [{ value: "anna@voorbeeld.nl", type: "work" }], company: "Voorbeeld" }, 201);
  assert.deepEqual(c.emails, [{ value: "anna@voorbeeld.nl", type: "work" }]);
  const c2 = await api("PATCH", `/contacts/${c.id}`, { phones: [{ value: "0612345678", type: "mobile" }], revision: c.revision }, 200);
  assert.equal(c2.name, "Anna de Vries"); assert.equal(c2.emails.length, 1); assert.equal(c2.phones[0].type, "mobile");
  await api("PATCH", `/contacts/${c.id}`, { name: "Botsing", revision: c.revision }, 409);
  assert.equal((await api("GET", "/contacts?q=VOORBEELD", undefined, 200)).total, 1); assert.equal((await api("GET", `/contacts?q=${encodeURIComponent("vóórbeeld")}`, undefined, 200)).total, 1); assert.equal((await api("GET", "/contacts?q=niemand", undefined, 200)).total, 0);
  await api("GET", `/contacts/${c.id}`, undefined, 200); await api("DELETE", `/contacts/${c.id}`, undefined, 204);
});

test("bestanden: uploaden en ophalen, ook een groot bestand en een stuk ervan", async () => {
  const map = await api("POST", "/folders", { name: "Van een programma" }, 201), groot = crypto.randomBytes(20 * 1024 * 1024);
  const f = new FormData(); f.append("file", new Blob([groot]), "groot.bin");
  const r = await fetch(`${basis}/api/v1/files?folder_id=${map.id}`, { method: "POST", body: f, headers: { authorization: `Bearer ${alles}` } }), { items } = await r.json() as any;
  assert.equal(r.status, 201); geraakt.add("POST /files"); assert.equal(items[0].error, null);
  const haal = (kop = {}, url = `/files/${items[0].id}/content`) => fetch(`${basis}/api/v1${url}`, { headers: { authorization: `Bearer ${alles}`, ...kop } });
  const heel = await haal(); assert.equal(heel.status, 200); assert.ok(Buffer.from(await heel.arrayBuffer()).equals(groot)); geraakt.add("GET /files/{id}/content");
  const deel = await haal({ range: "bytes=100-199" }); assert.equal(deel.status, 206); assert.ok(Buffer.from(await deel.arrayBuffer()).equals(groot.subarray(100, 200)));
  assert.equal((await haal({}, "/files/99999/content")).status, 404); assert.equal((await haal({ authorization: "Bearer ec_nee" })).status, 401);
  const l = await api("GET", `/files?folder_id=${map.id}`, undefined, 200); assert.equal(l.items[0].size, groot.length);
  assert.equal((await api("PATCH", `/files/${items[0].id}`, { name: "anders.bin", folder_id: null }, 200)).folder_id, null);
  await api("GET", `/files/${items[0].id}`, undefined, 200); await api("DELETE", `/files/${items[0].id}`, undefined, 204); await api("DELETE", `/files/${items[0].id}`, undefined, 404);
  await api("POST", "/files", { nee: 1 }, 415);
});

test("mail lezen laat hem ongelezen, een concept wacht op jou, en foto's bladeren", async () => {
  for (let i = 1; i <= 3; i++) db.prepare("INSERT INTO messages (id,user_id,folder,from_addr,from_name,to_addrs,subject,snippet,body_text,date,is_read,thread_key,raw_path) VALUES (?,1,'inbox','x@y.nl','X',?,?,?,'Hallo',?,0,?,?)").run(i, JSON.stringify([{ address: "owner@platform.test", name: "" }]), `Bericht ${i}`, "Hallo", i * 1000, `t${i}`, "bestaat-niet");
  db.prepare("INSERT INTO messages (id,user_id,folder,subject,body_text,date,is_read) VALUES (9,2,'inbox','Van Bram','x',1,0)").run();
  const een = await api("GET", "/messages?limit=2", undefined, 200); assert.deepEqual(een.items.map((m: any) => m.id), [3, 2]); assert.deepEqual(een.items[0].to, ["owner@platform.test"]);
  const twee = await api("GET", `/messages?limit=2&cursor=${een.next}`, undefined, 200); assert.deepEqual(twee.items.map((m: any) => m.id), [1]); assert.equal(twee.next, null);
  const m = await api("GET", "/messages/3", undefined, 200); assert.equal(m.text, "Hallo"); assert.equal(m.is_read, false);
  assert.equal(db.prepare("SELECT is_read FROM messages WHERE id = 3").pluck().get(), 0);
  await api("GET", "/messages/9", undefined, 404);
  await eigen("GET", "/api/mail/messages/3"); assert.equal(db.prepare("SELECT is_read FROM messages WHERE id = 3").pluck().get(), 1);
  const { id } = await api("POST", "/drafts", { to: ["klant@voorbeeld.nl"], subject: "Offerte", text: "Beste klant" }, 201);
  assert.ok((await eigen("GET", "/api/mail/drafts")).json().some((d: any) => d.id === id && d.mail.subject === "Offerte"));
  assert.ok(!PUNTEN.some((p) => /send|outbox/.test(p.pad)), "er is geen manier om te versturen");

  db.prepare("INSERT INTO photos (id,user_id,filename,mime,path,size,sha256,taken_at,added) VALUES (1,1,'a.jpg','image/jpeg','x',1,'a',1000,1),(2,1,'b.jpg','image/jpeg','x',1,'b',2000,1),(3,2,'c.jpg','image/jpeg','x',1,'c',3000,1)").run();
  const p = await api("GET", "/photos?limit=1", undefined, 200); assert.equal(p.items[0].id, 2); assert.equal((await api("GET", `/photos?limit=1&cursor=${p.next}`, undefined, 200)).items[0].id, 1);
  await api("GET", "/photos/1", undefined, 200); await api("GET", "/photos/3", undefined, 404); await api("GET", "/albums", undefined, 200);
});

test("een melding noemt altijd de sleutel", async () => {
  assert.equal((await api("POST", "/notifications", { title: "Klaar", text: "De back-up is gelukt" }, 200)).shown, true);
  assert.equal(db.prepare("SELECT titel FROM meldingen WHERE soort = 'cloud.programma'").pluck().get(), "Alles: Klaar");
});

test("hetzelfde verzoeknummer maakt maar één ding", async () => {
  const kop = { "idempotency-key": "verzoek-12345" }, a = await api("POST", "/tasks", { title: "Eén keer" }, 201, alles, kop), b = await api("POST", "/tasks", { title: "Eén keer" }, 201, alles, kop);
  assert.equal(a.id, b.id);
});

test("de toegang binnen de cloud bestaat alleen tijdens het verzoek, en een nieuw wachtwoord trekt sleutels in", async () => {
  const b = openBinnen(2); assert.equal((await eigen("GET", "/api/me", undefined, b.token)).statusCode, 200);
  b.dicht(); assert.equal((await eigen("GET", "/api/me", undefined, b.token)).statusCode, 401);
  assert.equal((await eigen("GET", "/api/me", undefined, "binnen.raad-eens")).statusCode, 401);

  const vanBram = maakSleutel(2, "Bram", ["tasks:read"], null).token; await api("GET", "/tasks", undefined, 200, vanBram);
  db.prepare("UPDATE users SET session_gen = session_gen + 1 WHERE id = 2").run(); await api("GET", "/tasks", undefined, 401, vanBram);
  deleteUserData(2); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelsleutels WHERE user_id = 2").pluck().get(), 0);
});

test("team: wie er niet is, zonder waarom, en de mededelingen", async () => {
  const lezer = maakSleutel(1, "Rooster", ["team:read"], null).token, dagen = "from=2027-03-01&to=2027-03-31"; await api("GET", `/absences?${dagen}`, undefined, 404, lezer);
  await eigen("PUT", "/api/gebruik", { soort: "bedrijf" }); assert.equal((await eigen("POST", "/api/team/verlof", { soort: "ziek", van: "2027-03-08", tot: "2027-03-09" })).statusCode, 200); assert.equal((await eigen("POST", "/api/team/mededelingen", { titel: "Dicht", tekst: "Vrijdag" })).statusCode, 200);
  await api("GET", "/absences", undefined, 400, lezer); await api("GET", "/tasks", undefined, 403, lezer);
  const [a] = (await api("GET", `/absences?${dagen}`, undefined, 200, lezer)).items; assert.deepEqual([a.person_id, a.from, a.to, a.half_day], [1, "2027-03-08", "2027-03-09", false]); assert.doesNotMatch(JSON.stringify(a), /ziek|sick/);
  const [m] = (await api("GET", "/announcements", undefined, 200, lezer)).items; assert.deepEqual([m.title, m.group, m.read], ["Dicht", null, true]); await eigen("PUT", "/api/gebruik", { soort: "alleen" });
});

test("tickets: melden, antwoorden en oplossen, met alleen de rechten van de sleutel", async () => {
  await api("GET", "/tickets", undefined, 404); await eigen("PUT", "/api/gebruik", { soort: "bedrijf" }); const [d] = (await api("GET", "/ticket-desks", undefined, 200)).items; assert.deepEqual([d.name, d.member], ["IT", true]);
  const t = await api("POST", "/tickets", { title: "Schijf vol op de kassa", text: "Nog 2 procent over.", kind: "incident", impact: 2, urgency: 1 }, 201); assert.deepEqual([t.kind, t.status, t.priority, t.desk, t.assignee], ["incident", "new", 1, "IT", null]); assert.equal((await api("GET", `/tickets/${t.id}`, undefined, 200)).text, "Nog 2 procent over.");
  await api("POST", `/tickets/${t.id}/replies`, { text: "Ik kijk ernaar", internal: true }, 201); await api("PATCH", `/tickets/${t.id}`, { status: "solved" }, 400); assert.equal((await api("PATCH", `/tickets/${t.id}`, { status: "solved", solution: "Opgeruimd" }, 200)).solution, "Opgeruimd");
  assert.equal((await api("GET", "/tickets", undefined, 200)).total, 0); assert.equal((await api("GET", "/tickets?state=solved&kind=incident&q=kassa", undefined, 200)).items[0].status, "solved");
  const lezer = maakSleutel(1, "Lezer", ["tickets:read"], null).token; await api("GET", "/tickets?state=all", undefined, 200, lezer); await api("POST", "/tickets", { title: "Nee" }, 403, lezer); await eigen("PUT", "/api/gebruik", { soort: "alleen" });
});

test("werk: klanten, uren en facturen", async () => {
  await api("GET", "/clients", undefined, 404); // wie Werk niet gebruikt, heeft daar niets
  await eigen("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const k = await api("POST", "/clients", { name: "Bakkerij Jansen", kind: "company", hourly_rate: 8000, addresses: ["info@bakker.test"] }, 201); assert.deepEqual([k.name, k.status, k.hourly_rate, k.addresses], ["Bakkerij Jansen", "active", 8000, ["info@bakker.test"]]);
  assert.equal((await api("PATCH", `/clients/${k.id}`, { city: "Utrecht" }, 200)).name, "Bakkerij Jansen"); assert.equal((await api("GET", `/clients/${k.id}`, undefined, 200)).city, "Utrecht"); assert.equal((await api("GET", "/clients", undefined, 200)).items.length, 1);
  const p = (await eigen("POST", `/api/klanten/${k.id}/projecten`, { naam: "Website" })).json(); assert.ok(p); const project = (await api("GET", "/projects", undefined, 200)).items[0]; assert.deepEqual([project.name, project.client_id], ["Website", k.id]);
  const u = await api("POST", "/time-entries", { date: "2027-03-01", minutes: 90, client_id: k.id, project_id: project.id, description: "Ontwerp" }, 201); assert.deepEqual([u.minutes, u.billable, u.hourly_rate, u.kind, u.invoiced], [90, true, 8000, "work", false]);
  assert.equal((await api("PATCH", `/time-entries/${u.id}`, { minutes: 120 }, 200)).minutes, 120); assert.equal((await api("GET", `/time-entries?from=2027-03-01&to=2027-03-31&client_id=${k.id}`, undefined, 200)).total, 1);
  const weg = await api("POST", "/time-entries", { date: "2027-03-02", minutes: 5 }, 201); await api("DELETE", `/time-entries/${weg.id}`, undefined, 204);
  const lezer = maakSleutel(1, "Lezer", ["work:read"], null).token; await api("POST", "/time-entries", { date: "2027-03-02", minutes: 5 }, 403, lezer);
  const f = await api("POST", "/invoices", { client_id: k.id, until: "2027-03-31" }, 201); assert.deepEqual([f.number, f.net, f.finalised_at], [null, 16000, null]); await api("DELETE", `/time-entries/${u.id}`, undefined, 409);
  assert.equal((await api("GET", "/invoices?show=drafts", undefined, 200)).total, 1); assert.equal((await api("GET", `/invoices/${f.id}`, undefined, 200, lezer)).client_id, k.id);
  const pdf = await fetch(`${basis}/api/v1/invoices/${f.id}/content`, { headers: { authorization: `Bearer ${lezer}` } }); assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF"); geraakt.add("GET /invoices/{id}/content");
  db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,leverancier,incl,btw,gemaakt,gewijzigd) VALUES ('11111111-1111-4111-8111-111111111111',1,'bestand',999,'a.pdf','KPN',4235,735,1,1)").run();
  const i = (await api("GET", "/supplier-invoices", undefined, 200)).items[0]; assert.deepEqual([i.supplier, i.status, i.total], ["KPN", "new", 4235]); await api("GET", `/supplier-invoices/${i.id}`, undefined, 200);
});

test("de beschrijving is te lezen zonder sleutel, en elk punt is hierboven geprobeerd", async () => {
  const r = await app.inject("/api/v1/openapi.json"); assert.equal(r.json().openapi, "3.1.0");
  const h = await app.inject("/api/v1"); assert.equal(h.statusCode, 200); assert.ok(!h.body.includes("<script")); for (const p of PUNTEN) assert.ok(h.body.includes(`<code>${p.pad}</code>`));
  // Webhooks staan in seintjes.test.ts. Deze sturen een bestand door langs dezelfde weg als /files/{id}/content.
  const zelfdeWeg = ["GET /photos/{id}/thumbnail", "GET /photos/{id}/content", "GET /attachments/{id}"];
  assert.deepEqual(PUNTEN.map((p) => `${p.methode} ${p.pad}`).filter((x) => !geraakt.has(x) && !zelfdeWeg.includes(x) && !x.includes("/webhooks")), []);
});
