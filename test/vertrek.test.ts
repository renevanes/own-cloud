/** Vertrek: iemand gaat weg en een ander neemt alles over, zonder verlies en niet zonder dat diegene het weet (src/vertrek/overdracht.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-vertrek-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "vertrek.test"; process.env.MAIL_FROM = "owner@vertrek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { recipientUser } = await import("../src/users.js");
const { registreerVertrek } = await import("../src/vertrek/index.js");
const { createFolder, trash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const ALLES = ["mail", "agenda", "bestanden", "fotos", "taken", "contacten", "adresboeken"], tel = (sql: string, ...w: unknown[]) => db.prepare(sql).pluck().get(...w) as number;
const bericht = (id: number, onderwerp: string) => Number(db.prepare("INSERT INTO messages (user_id, message_id, folder, subject, from_addr, date, is_read) VALUES (?,?,'inbox',?,'x@y.test',?,0)").run(id, `<${onderwerp}@x>`, onderwerp, Date.now()).lastInsertRowid);
const foto = (id: number, sha: string) => Number(db.prepare("INSERT INTO photos (user_id, sha256, filename, taken_at, path, added) VALUES (?,?,?,1,?,1)").run(id, sha, `${sha}.jpg`, `photos/${sha}`).lastInsertRowid);

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); db.exec("CREATE TABLE proef_klanten (user_id INTEGER, naam TEXT)"); registreerVertrek({ id: "proef-klanten", naam: "Klanten", tabellen: ["proef_klanten"] }); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alles gaat zonder verlies over naar een ander, en het oude adres blijft werken", async () => {
  const [sanneId, sanne] = await add("Sanne"), [timId, tim] = await add("Tim"), [noorId, noor] = await add("Noor");
  // Van Sanne, met overal iets wat bij Tim botst.
  const mail = bericht(sanneId, "Offerte"); bericht(timId, "Offerte"); db.prepare("INSERT INTO mail_labels VALUES (?,?,1)").run(sanneId, "Werk");
  const agenda = ok(await call("POST", "/api/calendars", { name: "Werk", color: "#112233" }, sanne)).id, vanTim = ok(await call("POST", "/api/calendars", { name: "Werk", color: "#112233" }, tim)).id;
  const ev = (u: number, c: number) => Number(db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, updated, user_id) VALUES ('zelfde', ?, 'Overleg', 1, 2, 1, ?)").run(c, u).lastInsertRowid), e1 = ev(sanneId, agenda); ev(timId, vanTim);
  const map = createFolder(sanneId, null, "Werk"), sub = createFolder(sanneId, map.id, "Klant A"), oud = createFolder(sanneId, null, "Oud"); createFolder(timId, null, "Werk"); trash(getFile(oud.id)!);
  const f1 = foto(sanneId, "aaa"), f2 = foto(sanneId, "bbb"), fTim = foto(timId, "aaa"), album = ok(await call("POST", "/api/albums", { name: "Feest" }, sanne)).id; ok(await call("POST", "/api/albums", { name: "Feest" }, tim)); ok(await call("POST", `/api/albums/${album}/photos`, { photo_ids: [f1, f2] }, sanne));
  const taak = ok(await call("POST", "/api/taken", { titel: "Bellen" }, sanne)).id, notitie = ok(await call("POST", "/api/notities", { titel: "Plan", tekst: "x" }, sanne)).id;
  db.prepare("INSERT INTO contacts (id,user_id,name,vcard,revision,updated) VALUES ('c1',?,'Klant','',1,1)").run(sanneId); db.prepare("INSERT INTO proef_klanten VALUES (?, 'A')").run(sanneId);
  // Gedeeld met Noor en met de ontvanger zelf, en met een groep waar Tim niet in zit.
  const deel = async (member: string, kind: string, resourceId: number, t: string) => { const id = ok(await call("POST", "/api/sharing", { kind, resourceId, member, role: "write" }, sanne)).id; if (t) ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, t)); };
  await deel("noor", "file", map.id, noor); await deel("tim", "calendar", agenda, tim);
  const boek = ok(await call("POST", "/api/adresboeken", { naam: "Vereniging" }, sanne)).id, inBoek = (id: string) => { db.prepare("INSERT INTO contacts (id,user_id,name,vcard,revision,updated) VALUES (?,?,'Lid','',1,1)").run(id, sanneId); db.prepare("INSERT INTO contact_boek VALUES (?,?)").run(id, boek); };
  inBoek("c2"); await deel("noor", "addressbook", boek, noor);
  const groep = ok(await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: sanneId }, { id: noorId }] })).id; await deel(`groep:${groep}`, "calendar", agenda, "");

  const url = `/api/users/${sanneId}/vertrek`, d = ok(await call("GET", url)); const kan: string[] = d.delen.map((x: any) => x.id); assert.deepEqual(kan.filter((x) => [...ALLES, "proef-klanten"].includes(x)), [...ALLES, "proef-klanten"]); assert.ok(kan.includes("facturen"));
  ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }), 409); ok(await call("POST", url, { naar: sanneId, delen: [] }), 400); ok(await call("POST", url, { naar: timId, delen: ["kluis"] }), 400); ok(await call("POST", url, { naar: timId, delen: ALLES }, tim), 403); ok(await call("GET", "/api/users/1/vertrek"), 400);
  assert.equal(ok(await call("POST", url, { naar: timId, delen: kan })).plan.stand, "gevraagd");
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.vertrek, true); assert.ok(ok(await call("GET", "/api/doen", undefined, sanne)).items.some((x: any) => x.id === "cloud:vertrek"));
  ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }), 409); ok(await call("PUT", "/api/vertrek", { akkoord: true }, tim), 404);
  assert.equal(ok(await call("PUT", "/api/vertrek", { akkoord: true }, sanne)).plan.stand, "akkoord"); ok(await call("POST", `${url}/uitvoeren`, { confirm: "tim" }), 400);
  const { postvak } = ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }));

  ok(await call("GET", "/api/me", undefined, sanne), 401); assert.equal(recipientUser("sanne@vertrek.test"), postvak);
  assert.equal(ok(await call("GET", `/api/mail/messages/${mail}`, undefined, tim)).subject, "Offerte"); ok(await call("GET", `/api/mail/messages/${mail}`, undefined, noor), 404); assert.equal(tel("SELECT COUNT(*) FROM mail_labels WHERE user_id=?", postvak), 1);
  assert.deepEqual(ok(await call("GET", "/api/calendars", undefined, tim)).map((c: any) => c.name).filter((n: string) => n.startsWith("Werk")).sort(), ["Werk", "Werk (Sanne)"]); assert.equal(ok(await call("GET", `/api/events/${e1}`, undefined, tim)).title, "Overleg");
  ok(await call("GET", `/api/events/${e1}`, undefined, noor)); assert.equal(ok(await call("GET", "/api/calendars", undefined, tim)).find((c: any) => c.id === agenda).role, "owner");
  const boven = ok(await call("GET", "/api/bestanden", undefined, tim)).items.map((f: any) => f.naam).sort(); assert.deepEqual(boven, ["Van Sanne", "Werk"]); ok(await call("GET", `/api/bestanden?map=${sub.id}`, undefined, tim)); ok(await call("GET", `/api/bestanden?map=${sub.id}`, undefined, noor)); assert.equal(getFile(oud.id), undefined, "wat in de prullenbak lag gaat niet mee");
  assert.deepEqual((db.prepare("SELECT photo_id FROM album_photos WHERE album_id=? ORDER BY photo_id").pluck().all(album) as number[]), [f2, fTim].sort((a, b) => a - b)); assert.equal(tel("SELECT COUNT(*) FROM photos WHERE user_id=?", timId), 2); assert.equal(tel("SELECT COUNT(*) FROM photos WHERE sha256='aaa'"), 1);
  assert.ok(ok(await call("GET", `/api/taken/${taak}`, undefined, tim))); assert.ok(ok(await call("GET", `/api/notities/${notitie}`, undefined, tim))); assert.equal(tel("SELECT COUNT(*) FROM contacts WHERE user_id=?", timId), 2); assert.equal(tel("SELECT owner_id FROM resource_shares WHERE kind='addressbook' AND member_id=?", noorId), timId); assert.equal(tel("SELECT user_id FROM adresboeken WHERE id=?", boek), timId); assert.equal(tel("SELECT user_id FROM proef_klanten"), timId);
  for (const t of ["messages", "calendars", "events", "files", "photos", "albums", "tasks", "user_notes", "contacts", "vertrek"]) assert.equal(tel(`SELECT COUNT(*) FROM ${t} WHERE user_id=?`, sanneId), 0, t);
  assert.equal(tel("SELECT COUNT(*) FROM resource_shares WHERE owner_id=? OR member_id=?", sanneId, sanneId), 0);
  // Een wijziging in de groep haalt het delen van Tim niet weg.
  ok(await call("PATCH", `/api/groepen/${groep}`, { leden: [{ id: noorId, beheer: true }] })); ok(await call("GET", `/api/events/${e1}`, undefined, noor));
  assert.match(JSON.stringify(ok(await call("GET", "/api/logboek?aantal=100")).regels), /"overgedragen"/); assert.equal(ok(await call("GET", "/api/users")).users.length, 3);
});

test("wie weggaat haalt er iets uit of weigert; zonder antwoord kan het na een week", async () => {
  const [id, t] = await add("Bo"), url = `/api/users/${id}/vertrek`; bericht(id, "Privé"); createFolder(id, null, "Werkmap");
  ok(await call("POST", url, { naar: 1, delen: ["mail", "bestanden"] })); ok(await call("PUT", "/api/vertrek", { akkoord: false }, t)); ok(await call("POST", `${url}/uitvoeren`, { confirm: "bo" }), 409);
  db.prepare("UPDATE vertrek SET gevraagd=1 WHERE user_id=?").run(id); ok(await call("POST", `${url}/uitvoeren`, { confirm: "bo" }), 409);
  ok(await call("POST", url, { naar: 1, delen: ["mail", "bestanden"] })); assert.deepEqual(ok(await call("PUT", "/api/vertrek", { akkoord: true, delen: ["bestanden", "fotos"] }, t)).plan.delen.map((d: any) => d.id), ["bestanden"]);
  const vak = ok(await call("POST", `${url}/uitvoeren`, { confirm: "bo@vertrek.test" })).postvak;
  assert.equal(tel("SELECT COUNT(*) FROM messages WHERE subject='Privé'"), 0); assert.equal(recipientUser("bo@vertrek.test"), vak); assert.ok(ok(await call("GET", "/api/bestanden")).items.some((f: any) => f.naam === "Van Bo"));

  const [id2, t2] = await add("Kai"), url2 = `/api/users/${id2}/vertrek`; createFolder(id2, null, "X");
  // Een adresboek dat niet meegaat, neemt zijn contacten ook niet mee via "Contacten".
  const boek = ok(await call("POST", "/api/adresboeken", { naam: "Prive" }, t2)).id; for (const c of ["los", "in-boek"]) db.prepare("INSERT INTO contacts (id,user_id,name,vcard,revision,updated) VALUES (?,?,?,'',1,1)").run(c, id2, c); db.prepare("INSERT INTO contact_boek VALUES ('in-boek',?)").run(boek);
  ok(await call("POST", url2, { naar: 1, delen: ["bestanden", "contacten"], adres: false })); db.prepare("UPDATE vertrek SET gevraagd=gevraagd-? WHERE user_id=?").run(7 * 864e5 + 1000, id2);
  setSetting("storage_limit:1", "1"); db.prepare("INSERT INTO files (user_id,is_folder,name,size,created,updated) VALUES (?,0,'groot',5000,1,1)").run(id2); ok(await call("POST", `${url2}/uitvoeren`, { confirm: "kai" }), 409); setSetting("storage_limit:1", "0");
  assert.equal(ok(await call("POST", `${url2}/uitvoeren`, { confirm: "kai" })).postvak, null); assert.equal(recipientUser("kai@vertrek.test"), 1);
  assert.deepEqual(db.prepare("SELECT id FROM contacts WHERE id IN ('los','in-boek')").pluck().all(), ["los"]); assert.equal(tel("SELECT COUNT(*) FROM contact_boek WHERE contact_id='in-boek'"), 0);
});

test("stoppen kan, en overdragen wacht tot elke server het kent", async () => {
  const [id, t] = await add("Lot"), url = `/api/users/${id}/vertrek`; ok(await call("POST", url, { naar: 1, delen: ["mail"] })); ok(await call("DELETE", url)); assert.equal(ok(await call("GET", "/api/vertrek", undefined, t)).plan, null);
  const echt = runtime.featureMissing;
  try { (runtime as any).featureMissing = (f: string) => f === "vertrek-v1"; ok(await call("POST", url, { naar: 1, delen: ["mail"] }), 409); } finally { (runtime as any).featureMissing = echt; }
});
