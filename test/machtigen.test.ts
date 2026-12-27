/** Namens een ander mailen en de agenda bijhouden: wat er mag, wat juist niet, en dat het stopt als het moet stoppen (src/machtigen). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { simpleParser } from "mailparser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-machtigen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { config } = await import("../src/config.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { drainOutbox } = await import("../src/mail/outbox.js");
const { machtigRonde } = await import("../src/machtigen/index.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { deleteUserData } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, baas = "";
const id: Record<string, number> = {}, t: Record<string, string> = {}, agenda: Record<string, number> = {};
const call = (method: string, url: string, payload?: unknown, wie = "sanne", kop: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t[wie] ?? wie}`, ...kop } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const wil = (o: object = {}) => ({ mail: "nee", zichtbaar: true, agendas: [], tot: null, ...o });
const geef = async (o: object, wie = "sanne", code = 200) => ok(await call("PUT", `/api/namens/${id[wie]}`, wil(o), "tim"), code);
const bericht = (n: number, onderwerp = `Bericht ${n}`) => storeRawMessage(Buffer.from(`From: Klant <klant@buiten.test>\r\nTo: tim@zaak.test\r\nSubject: ${onderwerp}\r\nMessage-ID: <m${n}@buiten.test>\r\nDate: Mon, 21 Dec 2026 10:00:00 +0000\r\n\r\nHallo Tim`), { folder: "inbox", isRead: false, userId: id.tim });
const vanTim = (url: string) => `${url}${url.includes("?") ? "&" : "?"}postvak=${id.tim}`;
async function stuur(body: object = {}, wie = "sanne") {
  const r = ok(await call("POST", vanTim("/api/mail/send"), { to: ["kees@zaak.test"], subject: "Offerte", text: "Dag Kees", ...body }, wie));
  for (let i = 0; i < 100 && db.prepare("SELECT status FROM mail_outbox WHERE id=?").pluck().get(r.outboxId) !== "sent"; i++) await new Promise((k) => setTimeout(k, 20));
  const rij = db.prepare("SELECT raw_path, user_id FROM mail_outbox WHERE id=?").get(r.outboxId) as { raw_path: string; user_id: number };
  return { m: await simpleParser(fs.readFileSync(path.join(config.dataDir, rij.raw_path))), box: rij.user_id, id: r.outboxId as string };
}
const log = (soort: string, wie = "sanne") => db.prepare("SELECT COUNT(*) FROM cloud_log WHERE soort=? AND wie=? AND over=?").pluck().get(soort, id[wie], id.tim) as number;
const titels = (wie: string) => db.prepare("SELECT titel FROM meldingen WHERE user_id=? AND soort='delen.namens' ORDER BY id").pluck().all(id[wie]) as string[];

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); baas = createToken(); t.baas = baas; id.baas = 1;
  for (const n of ["tim", "sanne", "kees"]) {
    id[n] = ok(await call("POST", "/api/users", { name: n[0].toUpperCase() + n.slice(1), localpart: n, password: `${n}-password` }, "baas")).user.id; t[n] = ok(await call("POST", "/api/login", { user: n, password: `${n}-password` })).token;
    agenda[n] = ok(await call("GET", "/api/calendars", undefined, n))[0].id;
  }
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder toestemming kom je nergens bij, en alleen iemand zelf geeft die", async () => {
  const m = await bericht(1) as number;
  ok(await call("GET", vanTim("/api/mail/messages")), 404); ok(await call("GET", `/api/mail/messages/${m}`), 404); ok(await call("POST", vanTim("/api/mail/send"), { to: ["kees@zaak.test"], subject: "x", text: "x" }), 404);
  ok(await call("GET", vanTim("/api/mail/messages"), undefined, "baas"), 404);
  await geef({}, "sanne", 400); await geef({ mail: "sturen" }, "tim", 400); await geef({ agendas: [agenda.kees] }, "sanne", 400); await geef({ mail: "sturen", tot: Date.now() - 1 }, "sanne", 400); await geef({ mail: "alles" }, "sanne", 400);
  const box = ok(await call("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [1] }, "baas")).id ?? db.prepare("SELECT user_id FROM postvakken").pluck().get();
  id.info = box; await geef({ mail: "sturen" }, "info", 400);
  const o = ok(await call("GET", "/api/namens", undefined, "tim")); assert.deepEqual([o.kan, o.mijn, o.voor, o.mensen.map((x: any) => x.naam).sort()], [true, [], [], ["Kees", "Sanne", ok(await call("GET", "/api/me", undefined, "baas")).user.name].sort()]);
});

test("alleen versturen: de ontvanger ziet wie het deed, en de mail van de ander blijft dicht", async () => {
  await geef({ mail: "sturen" }); assert.deepEqual(titels("sanne"), ["Je mag nu dingen doen namens Tim"]);
  assert.equal(db.prepare("SELECT telefoon + computer FROM meldingen WHERE user_id=? AND soort='delen.namens'").pluck().get(id.sanne), 0, "geen melding op de telefoon");
  const vakken = ok(await call("GET", "/api/postvakken")); assert.deepEqual(vakken.namens, [{ id: id.tim, name: "Tim", address: "tim@zaak.test", zichtbaar: true }]);
  assert.deepEqual(Object.keys(ok(await call("GET", vanTim("/api/mail/prefs")))), ["signature", "bedrijf"], "niet of hij afwezig is, en wat hij dan antwoordt");
  const { m, box } = await stuur();
  assert.equal(box, id.tim); assert.equal(m.from?.text, '"Sanne namens Tim" <tim@zaak.test>'); assert.equal((m.headers.get("sender") as any).text, "sanne@zaak.test");
  const verzonden = (n: string) => db.prepare("SELECT COUNT(*) FROM messages WHERE user_id=? AND folder='sent' AND subject='Offerte'").pluck().get(id[n]); assert.deepEqual([verzonden("tim"), verzonden("sanne"), log("namens-mail")], [1, 1, 1]);
  // Lezen, zoeken, voorkeuren wijzigen en regels blijven van Tim.
  const b = db.prepare("SELECT id FROM messages WHERE user_id=? AND folder='inbox'").pluck().get(id.tim);
  for (const [wat, url, body] of [["GET", vanTim("/api/mail/messages")], ["GET", vanTim("/api/mail/folders")], ["GET", `/api/mail/messages/${b}`], ["GET", `/api/mail/messages/${b}/raw`], ["PATCH", `/api/mail/messages/${b}`, { is_read: true }], ["DELETE", `/api/mail/messages/${b}`],
    ["PUT", vanTim("/api/mail/prefs"), { signature: "x" }], ["GET", vanTim("/api/mail/rules")], ["GET", vanTim("/api/mail/drafts")]] as const) ok(await call(wat, url, body), 404);
  // Een antwoord op mail die ze niet mag lezen verraadt niets.
  assert.equal((await stuur({ replyToId: b, subject: "Re" })).m.inReplyTo, undefined);
  // In het postvak uit staan alleen haar eigen berichten.
  ok(await call("POST", "/api/mail/send", { to: ["kees@zaak.test"], subject: "Van Tim zelf", text: "x" }, "tim"));
  assert.deepEqual([...new Set(ok(await call("GET", vanTim("/api/mail/outbox"))).map((r: any) => r.mail.subject))].sort(), ["Offerte", "Re"]);
  const eigen = db.prepare("SELECT id FROM mail_outbox WHERE user_id=? AND json_extract(mail,'$.subject')='Van Tim zelf'").pluck().get(id.tim); ok(await call("DELETE", vanTim(`/api/mail/outbox/${eigen}`)), 404);
});

test("onzichtbaar als Tim dat kiest; het logboek weet het wel", async () => {
  await geef({ mail: "sturen", zichtbaar: false }); assert.equal(titels("sanne").at(-1), "Wat je namens Tim mag, is veranderd");
  const n = log("namens-mail"), { m } = await stuur(); assert.equal(m.from?.value[0].address, "tim@zaak.test"); assert.ok(!/Sanne/.test(m.from!.text)); assert.equal(m.headers.get("sender"), undefined); assert.equal(log("namens-mail"), n + 1);
  const o = ok(await call("GET", "/api/namens", undefined, "tim")); assert.deepEqual([o.log[0].soort, o.log[0].wie, o.mijn[0].naam], ["namens-mail", "Sanne", "Sanne"]);
});

test("ook lezen: opruimen mag, voorgoed weghalen niet", async () => {
  await geef({ mail: "lezen" });
  const lijst = ok(await call("GET", vanTim("/api/mail/messages?folder=inbox"))), rij = (lijst.messages ?? lijst)[0]; assert.equal(rij.subject, "Bericht 1");
  const m = ok(await call("GET", `/api/mail/messages/${rij.id}`)); assert.match(m.text ?? m.body_text ?? JSON.stringify(m), /Hallo Tim/); assert.equal(m.wegwerp, undefined);
  ok(await call("GET", vanTim("/api/mail/messages?folder=inbox"))); assert.equal(log("namens-lezen"), 1, "één keer per dag");
  assert.equal((await stuur({ replyToId: rij.id, subject: "Re: Bericht 1" })).m.inReplyTo, "<m1@buiten.test>");
  const kopie = db.prepare("SELECT COUNT(*) FROM messages WHERE user_id=? AND subject='Re: Bericht 1'").pluck(); assert.deepEqual([kopie.get(id.sanne), kopie.get(id.tim)], [0, 1], "ze ziet de map Verzonden al");
  // Bij alles samen staat het er niet tussen: dan zou de mail van Tim tussen die van Sanne staan.
  const alles = ok(await call("GET", "/api/mail/messages?folder=inbox&postvak=alle")); assert.ok(!(alles.messages ?? alles).some((r: any) => r.subject === "Bericht 1"));
  assert.equal(ok(await call("DELETE", `/api/mail/messages/${rij.id}`)).movedToTrash, true); ok(await call("DELETE", `/api/mail/messages/${rij.id}`), 403);
  ok(await call("PUT", vanTim("/api/mail/prefs"), { signature: "x" }), 404); ok(await call("GET", vanTim("/api/mail/rules")), 404);
  const stand = async () => ok(await call("GET", "/api/stand")).mail, was = await stand(); await bericht(2); assert.notEqual(await stand(), was, "het scherm van Sanne ververst mee");
  assert.equal(ok(await call("GET", "/api/postvakken")).namens[0].unread, 1);
});

test("een programma met een sleutel kan nooit namens een ander", async () => {
  const r = ok(await call("POST", "/api/sleutels", { naam: "Script", rechten: ["mail:read"], password: "sanne-password" })), s = r.geheim ?? r.token; assert.ok(s, JSON.stringify(r));
  const nr = db.prepare("SELECT id FROM messages WHERE user_id=? AND subject='Bericht 2'").pluck().get(id.tim), eigen = db.prepare("SELECT id FROM messages WHERE user_id=? LIMIT 1").pluck().get(id.sanne);
  ok(await call("GET", `/api/mail/messages/${nr}`)); ok(await call("GET", `/api/v1/messages/${eigen}`, undefined, s)); assert.equal((await call("GET", `/api/v1/messages/${nr}`, undefined, s)).statusCode, 404);
});

test("de agenda bijhouden: afspraken en gasten gaan uit naam van Tim", async () => {
  const start = Date.UTC(2027, 2, 1, 9); ok(await call("POST", "/api/events", { title: "x", start, end: start + 36e5, calendar_id: agenda.tim }), 400);
  await geef({ agendas: [agenda.tim] }); ok(await call("GET", vanTim("/api/mail/messages")), 404);
  const e = ok(await call("POST", "/api/events", { title: "Overleg", start, end: start + 36e5, calendar_id: agenda.tim })), nr = e.id ?? e.event?.id; assert.equal(log("namens-agenda"), 1);
  ok(await call("PATCH", `/api/events/${nr}`, { title: "Groot overleg" })); assert.equal(log("namens-agenda"), 1, "één regel per kwartier");
  assert.deepEqual(ok(await call("PUT", `/api/events/${nr}/guests`, { guests: ["kees@zaak.test"] })).sent, ["kees@zaak.test"]);
  for (let i = 0; i < 100 && !db.prepare("SELECT 1 FROM messages WHERE user_id=? AND folder='inbox' AND subject LIKE '%Groot overleg%'").get(id.kees); i++) await new Promise((k) => setTimeout(k, 20));
  const raw = db.prepare("SELECT raw_path FROM mail_outbox WHERE user_id=? AND json_extract(mail,'$.namens')='agenda'").pluck().get(id.tim) as string, m = await simpleParser(fs.readFileSync(path.join(config.dataDir, raw)));
  assert.equal(m.from?.value[0].name, "Sanne namens Tim"); const ics = m.attachments.find((a) => /calendar/.test(a.contentType))?.content.toString() ?? String((m as any).text); assert.match(ics.replace(/\r?\n /g, ""), /ORGANIZER[^\r\n]*tim@zaak\.test/i);
  // Kees antwoordt; dat komt bij Tim in de agenda.
  const uitn = db.prepare("SELECT id FROM messages WHERE user_id=? AND folder='inbox' AND subject LIKE '%Groot overleg%'").pluck().get(id.kees); ok(await call("POST", `/api/mail/messages/${uitn}/invite`, { answer: "yes" }, "kees"));
  for (let i = 0; i < 100 && db.prepare("SELECT status FROM event_guests WHERE event_id=?").pluck().get(nr) === "pending"; i++) await new Promise((k) => setTimeout(k, 20));
  assert.equal(db.prepare("SELECT status FROM event_guests WHERE event_id=?").pluck().get(nr), "yes");
  // Een agenda die alleen gedeeld is, geeft dat recht niet.
  const van = (await call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda.kees, member: "sanne", role: "write" }, "kees")).json(); ok(await call("POST", `/api/sharing/${van.id}/respond`, { accept: true }));
  const k = ok(await call("POST", "/api/events", { title: "Van Kees", start, end: start + 36e5, calendar_id: agenda.kees })); ok(await call("PUT", `/api/events/${k.id ?? k.event?.id}/guests`, { guests: ["tim@zaak.test"] }), 403);
});

test("een uitnodiging in de mail van Tim: antwoorden kan alleen wie ook zijn agenda bijhoudt", async () => {
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:borrel-1\r\nDTSTAMP:20261201T090000Z\r\nDTSTART:20270305T160000Z\r\nDTEND:20270305T170000Z\r\nSUMMARY:Borrel\r\nORGANIZER:mailto:kees@zaak.test\r\nATTENDEE:mailto:tim@zaak.test\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const nr = await storeRawMessage(Buffer.from(`From: kees@zaak.test\r\nTo: tim@zaak.test\r\nSubject: Borrel\r\nMessage-ID: <borrel@zaak.test>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nKom je?\r\n--x\r\nContent-Type: text/calendar; method=REQUEST; name=uitnodiging.ics\r\nContent-Disposition: attachment; filename=uitnodiging.ics\r\n\r\n${ics}\r\n--x--\r\n`), { folder: "inbox", isRead: false, userId: id.tim });
  await geef({ mail: "lezen" }); let i = ok(await call("GET", `/api/mail/messages/${nr}`)).invite; assert.match(i.refusal, /agenda bijhoudt/); assert.deepEqual(i.clashes, []); ok(await call("POST", `/api/mail/messages/${nr}/invite`, { answer: "yes" }), 409);
  await geef({ mail: "lezen", agendas: [agenda.tim] }); i = ok(await call("GET", `/api/mail/messages/${nr}`)).invite; assert.equal(i.refusal, null); ok(await call("POST", `/api/mail/messages/${nr}/invite`, { answer: "yes" }));
  assert.equal(db.prepare("SELECT user_id FROM events WHERE title='Borrel'").pluck().get(), id.tim);
});

test("stoppen haalt alles weg, ook wat nog klaarstond, en zet terug wat er al was", async () => {
  // Sanne kon de agenda van Tim al bekijken; dat hoort daarna weer zo te zijn.
  ok(await call("DELETE", `/api/namens/${id.sanne}`, undefined, "tim")); assert.equal(titels("sanne").at(-1), "Je doet niets meer namens Tim"); ok(await call("GET", vanTim("/api/mail/messages")), 404);
  const s = ok(await call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda.tim, member: "sanne", role: "read" }, "tim")); ok(await call("POST", `/api/sharing/${s.id}/respond`, { accept: true }));
  const deling = () => db.prepare("SELECT id, role FROM resource_shares WHERE kind='calendar' AND resource_id=? AND member_id=?").get(agenda.tim, id.sanne) as { id: string; role: string } | undefined;
  await geef({ mail: "sturen", agendas: [agenda.tim] }); assert.equal(deling()!.role, "write"); await geef({ mail: "sturen", agendas: [agenda.tim] });
  const later = ok(await call("POST", vanTim("/api/mail/later"), { to: ["kees@zaak.test"], subject: "Straks", text: "x", sendAt: Date.now() + 36e5 }));
  ok(await call("DELETE", `/api/namens/voor/${id.tim}`)); assert.deepEqual(deling(), { id: s.id, role: "read" }); assert.equal(titels("tim").at(-1), "Sanne doet niets meer namens jou");
  const rij = () => db.prepare("SELECT status FROM mail_outbox WHERE id=?").pluck().get(later.outboxId); assert.equal(rij(), "failed");
  db.prepare("UPDATE mail_outbox SET status='queued', next_attempt=0 WHERE id=?").run(later.outboxId); db.prepare("UPDATE mail_delivery SET status='pending' WHERE outbox_id=?").run(later.outboxId); await drainOutbox(); assert.equal(rij(), "failed", "ook vlak voor het versturen wordt nog gekeken");
  ok(await call("DELETE", `/api/sharing/${s.id}`));
  // Kon ze er al bij via een groep, dan hangt dit daar niet van af: uit de groep blijft het, en stopt het, dan geldt de groep weer.
  const groep = ok(await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: id.tim, beheer: true }, { id: id.sanne }] }, "baas")).groepen.find((g: any) => g.naam === "Team").id;
  ok(await call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda.tim, member: `groep:${groep}`, role: "write" }, "tim")); assert.match(deling()!.id, /^groep:/);
  await geef({ agendas: [agenda.tim] }); assert.match(deling()!.id, /^namens:/); ok(await call("PATCH", `/api/groepen/${groep}`, { leden: [{ id: id.tim, beheer: true }] }, "tim")); assert.match(deling()!.id, /^namens:/);
  ok(await call("PATCH", `/api/groepen/${groep}`, { leden: [{ id: id.tim, beheer: true }, { id: id.sanne }] }, "tim")); ok(await call("DELETE", `/api/namens/${id.sanne}`, undefined, "tim")); assert.match(deling()!.id, /^groep:/); ok(await call("DELETE", `/api/groepen/${groep}`, { confirm: "Team" }, "baas"));
});

test("een einddatum telt meteen, en de ronde ruimt op", async () => {
  await geef({ mail: "lezen", agendas: [agenda.tim], tot: Date.now() + 60_000 }); ok(await call("GET", vanTim("/api/mail/messages")));
  db.prepare("UPDATE machtigingen SET tot=?").run(Date.now() - 1); ok(await call("GET", vanTim("/api/mail/messages")), 404); assert.deepEqual(ok(await call("GET", "/api/postvakken")).namens, []);
  machtigRonde(); assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM machtigingen) + (SELECT COUNT(*) FROM resource_shares WHERE id LIKE 'namens:%')").pluck().get(), 0); assert.equal(titels("tim").at(-1), "Sanne doet niets meer namens jou");
  // Stopt Tim het delen van zijn agenda bij Samen, dan blijft er geen lege toestemming over.
  await geef({ agendas: [agenda.tim] }); ok(await call("DELETE", `/api/sharing/${encodeURIComponent(`namens:${id.tim}:${id.sanne}:${agenda.tim}`)}`, undefined, "tim")); machtigRonde(); assert.deepEqual(ok(await call("GET", "/api/namens", undefined, "tim")).mijn, []);
});

test("de eigenaar ziet het bij Wie waarbij kan, trekt het in, of zet het uit voor iedereen", async () => {
  await geef({ mail: "lezen", agendas: [agenda.tim] }); const o = ok(await call("GET", "/api/toegang", undefined, "baas")); assert.deepEqual(o.namens, [{ id: `${id.tim}-${id.sanne}`, van: "Tim", met: "Sanne", mail: "lezen", agenda: true, tot: null }]); assert.ok(!o.delen.some((d: any) => d.id.startsWith("namens:")));
  ok(await call("DELETE", `/api/toegang/namens/${o.namens[0].id}`), 403); ok(await call("DELETE", `/api/toegang/namens/${o.namens[0].id}`, undefined, "baas")); ok(await call("DELETE", `/api/toegang/namens/${o.namens[0].id}`, undefined, "baas"), 404); ok(await call("DELETE", "/api/toegang/namens/x", undefined, "baas"), 404);
  ok(await call("GET", vanTim("/api/mail/messages")), 404);
  await geef({ mail: "lezen" }); zetBeleid("cloud", { machtigen: { stand: "verplicht", waarde: false } }); ok(await call("GET", vanTim("/api/mail/messages")), 404); await geef({ mail: "lezen" }, "kees", 403); assert.equal(ok(await call("GET", "/api/namens", undefined, "tim")).kan, false);
  machtigRonde(); zetBeleid("cloud", { machtigen: null }); ok(await call("GET", vanTim("/api/mail/messages")), 404);
});

test("wie weggaat of een kind is, doet niets namens een ander", async () => {
  await geef({ mail: "lezen", agendas: [agenda.tim] }, "kees"); await geef({ mail: "lezen", agendas: [agenda.tim] });
  ok(await call("PATCH", `/api/users/${id.sanne}`, { disabled: true }, "baas")); machtigRonde(); assert.deepEqual(ok(await call("GET", "/api/namens", undefined, "tim")).mijn.map((m: any) => m.naam), ["Kees"]);
  deleteUserData(id.kees); assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM machtigingen) + (SELECT COUNT(*) FROM resource_shares WHERE member_id=?)").pluck().get(id.kees), 0);
});
