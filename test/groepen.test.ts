/** Groepen: eigen map, agenda, takenlijst, album en postvak; leden erbij en eraf; delen met een groep; vertrek (src/groepen). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-groepen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "groep.test"; process.env.MAIL_FROM = "owner@groep.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { recipientUser } = await import("../src/users.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { createFolder, trash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number, noor: string, noorId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const agendas = async (t: string) => ok(await call("GET", "/api/calendars", undefined, t)).map((c: any) => c.name);
const groepen = async (t = owner) => ok(await call("GET", "/api/groepen", undefined, t)).groepen;
let thuis: number, delen: any;

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [noorId, noor] = await add("Noor"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een nieuwe groep heeft een eigen map, agenda, lijst en album, en leden kunnen er meteen bij", async () => {
  ok(await call("POST", "/api/groepen", { naam: " ", leden: [{ id: sanneId }] }), 400); ok(await call("POST", "/api/groepen", { naam: "X", leden: [] }), 400);
  ok(await call("POST", "/api/groepen", { naam: "X", leden: [{ id: 999 }] }), 400);
  const r = ok(await call("POST", "/api/groepen", { naam: "Thuis/wij", soort: "gezin", leden: [{ id: sanneId, beheer: true }, { id: timId }], delen: ["file", "calendar", "tasklist", "album"] }));
  thuis = r.id; delen = r.groepen[0].delen;
  assert.deepEqual([r.groepen[0].lid, r.groepen[0].leden.map((l: any) => [l.naam, l.beheer])], [false, [["Sanne", true], ["Tim", false]]]);
  assert.ok((await agendas(sanne)).includes("Thuis/wij")); assert.ok(!(await agendas(noor)).includes("Thuis/wij")); assert.ok(!(await agendas(owner)).includes("Thuis/wij"), "de eigenaar van de cloud kijkt niet vanzelf mee");
  ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, noor), 404); ok(await call("GET", `/api/bestanden?map=${delen.file}`), 404);
  assert.equal(ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, tim)).items.length, 0);
  // Wat Tim erin zet is van de groep, en Sanne kan het wijzigen.
  const taak = ok(await call("POST", "/api/taken", { titel: "Melk", lijst: delen.tasklist }, tim)).id; ok(await call("POST", `/api/taken/${taak}/klaar`, { klaar: true }, sanne)); ok(await call("GET", `/api/taken/${taak}`, undefined, noor), 404);
  const afspraak = ok(await call("POST", "/api/events", { title: "Eten", start: Date.now(), end: Date.now() + 36e5, calendar_id: delen.calendar }, tim)).id; ok(await call("GET", `/api/events/${afspraak}`, undefined, sanne)); ok(await call("GET", `/api/events/${afspraak}`, undefined, noor), 404);
  // Een groep is geen mens: niet om op in te loggen, geen gebruiker en geen los postvak.
  assert.equal(ok(await call("GET", "/api/users")).count, 4); ok(await call("DELETE", `/api/users/${thuis}`, { confirm: "" }), 400); assert.deepEqual(ok(await call("GET", "/api/postvakken")).boxes, []);
  assert.deepEqual(ok(await call("GET", "/api/me", undefined, tim)).user.groepen, [{ id: thuis, naam: "Thuis/wij", soort: "gezin" }]);
  assert.match(ok(await call("GET", "/api/meldingen", undefined, tim)).items[0].titel, /groep Thuis\/wij/);
});

test("een beheerder kiest de leden; een gewoon lid en een buitenstaander niet", async () => {
  ok(await call("PATCH", `/api/groepen/${thuis}`, { naam: "Hacked" }, tim), 403); ok(await call("PATCH", `/api/groepen/${thuis}`, { naam: "Hacked" }, noor), 404);
  ok(await call("PATCH", `/api/groepen/${thuis}`, { adres: "thuis" }, sanne), 403); ok(await call("DELETE", `/api/groepen/${thuis}`, { confirm: "Thuis/wij" }, sanne), 403);
  ok(await call("PATCH", `/api/groepen/${thuis}`, { naam: "Thuis", leden: [{ id: sanneId, beheer: true }, { id: noorId }] }, sanne));
  assert.ok((await agendas(noor)).includes("Thuis"), "de agenda heet mee"); assert.ok(!(await agendas(tim)).includes("Thuis")); ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, tim), 404);
  // Een lid stopt niet zelf met één ding van de groep.
  const uit = ok(await call("GET", "/api/sharing", undefined, noor)); assert.deepEqual([...new Set(uit.map((s: any) => s.groep))], ["Thuis"]); ok(await call("DELETE", `/api/sharing/${uit[0].id}`, undefined, noor), 409);
  assert.equal(ok(await call("GET", "/api/calendars", undefined, noor)).find((c: any) => c.id === delen.calendar).shareId, null);
  ok(await call("DELETE", `/api/calendars/${delen.calendar}`, undefined, noor), 404);
});

test("wat uit de map van de groep weg is, haalt elk lid terug, ook als de oude map er niet meer is", async () => {
  const sub = createFolder(thuis, delen.file, "Bonnen"), los = createFolder(thuis, sub.id, "Mei"); trash(getFile(los.id)!); trash(getFile(sub.id)!);
  ok(await call("GET", `/api/groepen/${thuis}/prullenbak`, undefined, tim), 404); ok(await call("GET", `/api/groepen/${thuis}/prullenbak`), 403); ok(await call("POST", `/api/groepen/${thuis}/prullenbak/${los.id}`, {}, tim), 404);
  assert.equal(ok(await call("GET", `/api/groepen/${thuis}/prullenbak`, undefined, noor)).items.length, 2);
  ok(await call("POST", `/api/groepen/${thuis}/prullenbak/${los.id}`, {}, noor));
  assert.deepEqual(ok(await call("GET", `/api/bestanden?map=${delen.file}`, undefined, sanne)).items.map((f: any) => f.naam), ["Mei"]);
  const vanSanne = createFolder(sanneId, null, "Privé"); trash(getFile(vanSanne.id)!); ok(await call("POST", `/api/groepen/${thuis}/prullenbak/${vanSanne.id}`, {}, noor), 404);
});

test("iets van jezelf met een groep delen volgt de leden, en stopt als je eruit gaat", async () => {
  const agenda = ok(await call("POST", "/api/calendars", { name: "Sport", color: "#112233" }, sanne)).id, deel = (member: string, t = sanne, role = "read") => call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member, role }, t);
  assert.deepEqual(ok(await call("GET", "/api/sharing/people", undefined, sanne)).filter((p: any) => p.groep).map((p: any) => p.address), [`groep:${thuis}`]);
  ok(await deel(`groep:${thuis}`, tim), 403); ok(await deel("groep:99999"), 400); ok(await deel("groep:x"), 400);
  const los = ok(await deel("tim")).id; ok(await call("POST", `/api/sharing/${los}/respond`, { accept: true }, tim));
  const id = ok(await deel(`groep:${thuis}`)).id; assert.ok((await agendas(noor)).includes("Sport"));
  assert.equal(ok(await call("GET", "/api/sharing", undefined, sanne)).filter((s: any) => s.resource_id === agenda && s.kind === "calendar").length, 2, "één regel voor de groep, één voor Tim");
  ok(await deel("noor"), 409); ok(await call("DELETE", `/api/sharing/${id}`, undefined, noor), 404);
  // Tim komt en gaat: wat rechtstreeks met Tim gedeeld was, blijft.
  ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: sanneId, beheer: true }, { id: noorId }, { id: timId }] })); ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: sanneId, beheer: true }, { id: noorId }] })); assert.ok((await agendas(tim)).includes("Sport"));
  // Rechtstreeks stoppen met Noor kan niet, met de groep wel; en wie toegang heeft staat op één plek.
  const t = ok(await call("GET", "/api/toegang")); assert.deepEqual(t.groepen.map((g: any) => [g.naam, g.leden]), [["Thuis", ["Sanne", "Noor"]]]); assert.deepEqual(t.delen.map((d: any) => d.met).sort(), ["Thuis", "Tim"]);
  ok(await call("DELETE", `/api/sharing/${id}`, undefined, sanne)); assert.ok(!(await agendas(noor)).includes("Sport"));
  ok(await deel(`groep:${thuis}`)); ok(await call("DELETE", `/api/toegang/delen/${id}`)); assert.ok(!(await agendas(noor)).includes("Sport"));
  ok(await deel(`groep:${thuis}`)); ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: noorId }] })); assert.ok(!(await agendas(noor)).includes("Sport"), "Sanne zit er niet meer in");
  assert.equal(db.prepare("SELECT COUNT(*) FROM groep_delingen WHERE owner_id=?").pluck().get(sanneId), 0);
  // Een nieuwe agenda met hetzelfde nummer erft het delen niet.
  ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: noorId }, { id: sanneId, beheer: true }] })); ok(await deel(`groep:${thuis}`)); ok(await call("DELETE", `/api/calendars/${agenda}`, undefined, sanne));
  assert.equal(db.prepare("SELECT COUNT(*) FROM groep_delingen WHERE kind='calendar' AND resource_id=?").pluck().get(agenda), 0);
});

test("een groep met een adres is een gedeeld postvak, en dat regel je bij de groep", async () => {
  ok(await call("PATCH", `/api/groepen/${thuis}`, { adres: "sanne" }), 400); ok(await call("PATCH", `/api/groepen/${thuis}`, { adres: "thuis@elders.test" }), 400);
  ok(await call("PATCH", `/api/groepen/${thuis}`, { adres: "Thuis" })); assert.equal(recipientUser("thuis@groep.test"), thuis);
  const box = ok(await call("GET", "/api/postvakken", undefined, noor)).boxes[0]; assert.deepEqual([box.name, box.address, box.groep], ["Thuis", "thuis@groep.test", true]);
  ok(await call("PATCH", `/api/postvakken/${thuis}`, { members: [timId] }), 409); ok(await call("DELETE", `/api/postvakken/${thuis}`, { confirm: "thuis@groep.test" }), 409);
  ok(await call("GET", `/api/mail/messages?postvak=${thuis}`, undefined, noor)); ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: sanneId, beheer: true }] }));
  assert.notEqual((await call("GET", `/api/mail/messages?postvak=${thuis}`, undefined, noor)).statusCode, 200);
});

test("gaat het laatste lid weg, dan blijft alles van de groep bestaan bij de eigenaar", async () => {
  ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" }));
  const [g] = await groepen(); assert.deepEqual(g.leden.map((l: any) => l.id), [1]); assert.ok((await agendas(owner)).includes("Thuis")); assert.equal(ok(await call("GET", `/api/bestanden?map=${delen.file}`)).items.length, 1);
  assert.equal(ok(await call("GET", "/api/postvakken")).boxes[0].member, true);
});

test("een groep verwijderen haalt alles van de groep weg en laat de rest staan", async () => {
  const map = createFolder(1, null, "Van mij"); ok(await call("PATCH", `/api/groepen/${thuis}`, { leden: [{ id: 1 }, { id: noorId }] }));
  ok(await call("POST", "/api/sharing", { kind: "file", resourceId: map.id, member: `groep:${thuis}`, role: "write" })); assert.equal(ok(await call("GET", `/api/bestanden?map=${map.id}`, undefined, noor)).items.length, 0);
  ok(await call("DELETE", `/api/groepen/${thuis}`, { confirm: "fout" }), 400); ok(await call("DELETE", `/api/groepen/${thuis}`, { confirm: "thuis" }));
  assert.deepEqual(await groepen(), []); ok(await call("GET", `/api/bestanden?map=${map.id}`, undefined, noor), 404); ok(await call("GET", `/api/bestanden?map=${map.id}`));
  for (const tabel of ["groep_delingen", "groep_leden", "groepen", "resource_shares"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${tabel} WHERE ${tabel === "resource_shares" ? "id LIKE 'groep:%'" : "1"}`).pluck().get(), 0, tabel);
  const log = ok(await call("GET", "/api/logboek?aantal=200")).regels.map((r: any) => r.soort); for (const s of ["groep-bij", "groep-leden", "groep-weg"]) assert.ok(log.includes(s), s);
});

test("een groep maken wacht tot elke server het kent", async () => {
  const echt = runtime.featureMissing;
  try { (runtime as any).featureMissing = (f: string) => f === "groepen-v1"; ok(await call("POST", "/api/groepen", { naam: "Later", leden: [{ id: 1 }] }), 409); } finally { (runtime as any).featureMissing = echt; }
});

test("een lid maakt een groep voor mensen die hij kiest, tot de eigenaar dat uitzet", async () => {
  const r = ok(await call("POST", "/api/groepen", { naam: "Club", leden: [{ id: timId }], delen: ["calendar"] }, noor));
  const g = r.groepen.find((x: any) => x.id === r.id);
  assert.deepEqual([g.lid, g.beheer, g.leden.map((l: any) => [l.naam, l.beheer]).sort()], [true, true, [["Noor", true], ["Tim", false]]]);
  assert.ok((await agendas(noor)).includes("Club")); assert.ok((await agendas(tim)).includes("Club")); assert.ok(!(await agendas(owner)).includes("Club"));
  ok(await call("POST", "/api/groepen", { naam: "Met adres", adres: "club", leden: [{ id: noorId }] }, noor), 403);
  ok(await call("PATCH", `/api/groepen/${r.id}`, { adres: "club" }, noor), 403);
  ok(await call("DELETE", `/api/groepen/${r.id}`, { confirm: "Club" }, noor), 403);
  ok(await call("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [noorId] }, noor), 403);
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "verplicht", waarde: false }));
  assert.equal(ok(await call("GET", "/api/me", undefined, noor)).user.groepmaken, undefined);
  assert.equal(ok(await call("GET", "/api/groepen", undefined, tim)).maken, false);
  ok(await call("POST", "/api/groepen", { naam: "Dicht", leden: [{ id: timId }] }, tim), 403);
  ok(await call("POST", "/api/groepen", { naam: "Eigenaar", leden: [{ id: 1 }] }));
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "vrij" }));
  const echt = runtime.featureMissing;
  try { (runtime as any).featureMissing = (f: string) => f === "groepen-lid-v1"; ok(await call("POST", "/api/groepen", { naam: "Later lid", leden: [{ id: noorId }] }, noor), 409); ok(await call("POST", "/api/groepen", { naam: "Later eigenaar", leden: [{ id: 1 }] })); } finally { (runtime as any).featureMissing = echt; }
  ok(await call("DELETE", `/api/groepen/${r.id}`, { confirm: "Club" }));
});

test("in de lijst van een groep doen alleen leden een taak, en wie eruit gaat doet hem niet meer", async () => {
  const [bo, boToken] = await add("Bo"), r = ok(await call("POST", "/api/groepen", { naam: "Klus", leden: [{ id: 1, beheer: true }, { id: bo }], delen: ["tasklist"] })), lijst = r.groepen.find((g: any) => g.id === r.id).delen.tasklist;
  ok(await call("POST", "/api/taken", { titel: "Verven", lijst, voor: r.id }), 400);
  const taak = ok(await call("POST", "/api/taken", { titel: "Verven", lijst, voor: bo })).id, voor = async () => ok(await call("GET", `/api/taken/${taak}`)).voor?.id ?? null;
  assert.equal(await voor(), bo); ok(await call("GET", `/api/taken/${taak}`, undefined, boToken));
  ok(await call("PATCH", `/api/groepen/${r.id}`, { leden: [{ id: 1, beheer: true }] })); assert.equal(await voor(), null);
});
