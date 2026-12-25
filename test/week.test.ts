/**
 * Bewijs voor het fundament: een tweede persoon werkt een week in de cloud (rol, groep, mail, agenda, bestanden, foto's, taken, delen),
 * en wordt daarna zonder verlies overgedragen en verwijderd. Alles gaat via de gewone routes; de bestanden zijn echt en worden
 * voor en na op inhoud vergeleken.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-week-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "week.test"; process.env.MAIL_FROM = "rene@week.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { recipientUser } = await import("../src/users.js");
const { storeRawMessage } = await import("../src/mail/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, baas: string;
const call = (method: string, url: string, payload: unknown, token: string, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body.slice(0, 300)); return r.json(); };
const breng = async (url: string, naam: string, inhoud: Buffer, token: string) => ok(await call("POST", url, Buffer.concat([Buffer.from(`--grens\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`), inhoud, Buffer.from("\r\n--grens--\r\n")]), token, { "content-type": "multipart/form-data; boundary=grens" }));
const erin = (naar: string, dag: number) => storeRawMessage(Buffer.from(`From: Klant <klant@buiten.test>\r\nTo: ${naar}\r\nMessage-ID: <dag${dag}@buiten.test>\r\nSubject: Vraag van dag ${dag}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nVraag ${dag}\r\n--b\r\nContent-Type: text/plain; name=bijlage${dag}.txt\r\nContent-Disposition: attachment; filename=bijlage${dag}.txt\r\n\r\nBijlage van dag ${dag}\r\n--b--\r\n`), { folder: "inbox", userId: recipientUser(naar)!, inbound: true } as any);

before(async () => { app = await buildApp(); setPassword("long-test-password"); baas = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een tweede persoon werkt een week mee, draagt over en vertrekt, en er is niets kwijt", async () => {
  // Maandag: erbij in één stap, met rol, groep en ruimte. Ze logt in met haar eigen wachtwoord.
  const groep = ok(await call("POST", "/api/groepen", { naam: "Kantoor", leden: [{ id: 1, beheer: true }] }, baas)).id;
  const id = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-password", rol: "controleur", groepen: [groep], ruimte: 5e9 }, baas)).user.id;
  const sanne = ok(await call("POST", "/api/login", { user: "sanne@week.test", password: "Sanne-password" }, "")).token;
  const ik = ok(await call("GET", "/api/me", undefined, sanne)).user; assert.equal(ik.owner, false); assert.equal(ik.groepen[0].id, groep); assert.equal((await call("GET", "/api/users", undefined, sanne)).statusCode, 403); ok(await call("GET", "/api/logboek", undefined, sanne));

  // De week zelf: elke dag mail met een bijlage, een afspraak, een bestand, een foto, een taak en een notitie.
  const agenda = ok(await call("POST", "/api/calendars", { name: "Werk", color: "#112233" }, sanne)).id, map = ok(await call("POST", "/api/bestanden/map", { naam: "Klanten" }, sanne)).id;
  const mails: number[] = [], foto: number[] = [], bestand = new Map<number, string>(), afspraak: number[] = [], taak: number[] = [], notitie: number[] = [];
  for (let dag = 1; dag <= 7; dag++) {
    mails.push((await erin("sanne@week.test", dag))!);
    const start = Date.UTC(2026, 11, dag, 9);
    afspraak.push(ok(await call("POST", "/api/events", { title: `Overleg ${dag}`, start, end: start + 36e5, calendar_id: agenda }, sanne)).id);
    bestand.set((await breng(`/api/bestanden/upload?map=${map}`, `verslag ${dag}.txt`, Buffer.from(`Verslag van dag ${dag}`), sanne))[0].id, `Verslag van dag ${dag}`);
    await breng("/api/photos/upload", `foto${dag}.jpg`, await sharp({ create: { width: 40 + dag, height: 40, channels: 3, background: { r: dag * 30, g: 90, b: 60 } } }).jpeg().toBuffer(), sanne);
    taak.push(ok(await call("POST", "/api/taken", { titel: `Bellen ${dag}` }, sanne)).id); notitie.push(ok(await call("POST", "/api/notities", { titel: `Dag ${dag}`, tekst: "Gedaan" }, sanne)).id);
    ok(await call("POST", "/api/contacts", { name: `Klant ${dag}`, email: `klant${dag}@buiten.test` }, sanne));
  }
  ok(await call("POST", "/api/sharing", { kind: "file", resourceId: map, member: `groep:${groep}`, role: "read" }, sanne)); assert.match((await call("GET", `/api/bestanden/${[...bestand.keys()][0]}/inhoud/x`, undefined, baas)).body, /Verslag van dag 1/);
  foto.push(...ok(await call("GET", "/api/photos", undefined, sanne)).map((p: any) => p.id)); assert.equal(foto.length, 7);
  // Wat zij bewaart is van haar: ook de eigenaar komt er niet bij.
  assert.equal((await call("GET", `/api/mail/messages/${mails[0]}`, undefined, baas)).statusCode, 404); assert.equal((await call("GET", `/api/photos/${foto[0]}/original`, undefined, baas)).statusCode, 404);
  const fotoVoor = await Promise.all(foto.map(async (f) => (await call("GET", `/api/photos/${f}/original`, undefined, sanne)).rawPayload)); const contacten = ok(await call("GET", "/api/contacts", undefined, sanne)).length;

  // Ze vertrekt: de eigenaar vraagt het, zij vindt het goed, en dan pas gaat het over.
  const url = `/api/users/${id}/vertrek`, d = ok(await call("GET", url, undefined, baas)); ok(await call("POST", url, { naar: 1, delen: d.delen.map((x: any) => x.id) }, baas));
  assert.equal((await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }, baas)).statusCode, 409); ok(await call("PUT", "/api/vertrek", { akkoord: true }, sanne)); const { postvak } = ok(await call("POST", `${url}/uitvoeren`, { confirm: "sanne" }, baas));

  // Zij is weg, en alles staat bij de eigenaar, met dezelfde inhoud.
  assert.equal((await call("GET", "/api/me", undefined, sanne)).statusCode, 401); assert.equal((await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" }, "")).statusCode, 401);
  assert.ok(!ok(await call("GET", "/api/users", undefined, baas)).users.some((u: any) => u.id === id));
  for (const [i, m] of mails.entries()) { const r = ok(await call("GET", `/api/mail/messages/${m}?postvak=${postvak}`, undefined, baas)); assert.equal(r.subject, `Vraag van dag ${i + 1}`); assert.match((await call("GET", `/api/mail/attachments/${r.attachments[0].id}?postvak=${postvak}`, undefined, baas)).body, new RegExp(`Bijlage van dag ${i + 1}`)); }
  for (const a of afspraak) ok(await call("GET", `/api/events/${a}`, undefined, baas));
  for (const [b, tekst] of bestand) assert.equal((await call("GET", `/api/bestanden/${b}/inhoud/x`, undefined, baas)).body, tekst);
  for (const [i, f] of foto.entries()) assert.ok(fotoVoor[i].equals((await call("GET", `/api/photos/${f}/original`, undefined, baas)).rawPayload), `foto ${i + 1}`);
  for (const t of taak) ok(await call("GET", `/api/taken/${t}`, undefined, baas)); for (const n of notitie) ok(await call("GET", `/api/notities/${n}`, undefined, baas));
  assert.equal(ok(await call("GET", "/api/contacts", undefined, baas)).length, contacten);
  // Nieuwe mail aan haar komt nog aan, en nergens staat nog iets op haar naam.
  const later = (await erin("sanne@week.test", 8))!; assert.equal(ok(await call("GET", `/api/mail/messages/${later}?postvak=${postvak}`, undefined, baas)).subject, "Vraag van dag 8");
  const tabellen = db.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name='user_id' WHERE m.type='table'").pluck().all() as string[]; assert.ok(tabellen.length > 40);
  const over = tabellen.filter((t) => db.prepare(`SELECT 1 FROM "${t}" WHERE user_id=? LIMIT 1`).get(id)); assert.deepEqual(over, []);
  assert.ok(ok(await call("GET", "/api/logboek", undefined, baas)).regels.some((r: any) => r.soort === "overgedragen"));
});
