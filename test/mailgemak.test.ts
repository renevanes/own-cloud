/** Handtekening, afwezigheidsbericht, later terugzien en uitnodigingen. Belangrijkste eis: niets gaat ongevraagd naar buiten. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailgemak-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { setSenderResolver } = await import("../src/mail/afzender.js");
const { drainOutbox } = await import("../src/mail/outbox.js");
const { drainSnoozed } = await import("../src/mail/snooze.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { AWAY_PER_DAY, replyAway } = await import("../src/mail/away.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deleteUserData } = await import("../src/users.js");

const DAY = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0, relay: SMTPServer;
const outside: { to: string[]; raw: Buffer }[] = [];
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
let n = 0;
const from = { ip: "192.0.2.10", helo: "mx.vriend.test" };
/** Mail van buiten, zoals de SMTP-server hem aflevert. */
async function receive(opts: { from?: string; to?: string; headers?: string[]; sender?: string; body?: string; type?: string; rcpt?: string; ip?: string; date?: string } = {}) {
  const address = opts.from ?? "anna@vriend.test";
  const raw = Buffer.from([`Message-ID: <m${++n}@vriend.test>`, `Date: ${opts.date ?? new Date().toUTCString()}`, `From: Anna <${address}>`, `To: ${opts.to ?? "rene@huis.test"}`, `Subject: Bericht ${n}`, "MIME-Version: 1.0",
    `Content-Type: ${opts.type ?? "text/plain; charset=utf-8"}`, ...(opts.headers ?? []), "", opts.body ?? "Hallo"].join("\r\n"));
  const [id] = await deliverInbound(withEnvelope(raw, [opts.rcpt ?? "rene@huis.test"]), { ...from, ip: opts.ip ?? from.ip, sender: opts.sender ?? address });
  return id;
}
const away = (extra = {}, token = owner) => call("PUT", "/api/mail/prefs", { away: { on: true, from: Date.now() - DAY, until: Date.now() + 5 * DAY, text: "Ik ben er even niet.", ...extra } }, token);

before(async () => {
  // Nagebootste DNS: alleen vriend.test bestaat, en alleen 192.0.2.10 mag namens dat domein versturen.
  setSenderResolver(async (name, rr) => {
    if (rr === "TXT" && name === "vriend.test") return [["v=spf1 ip4:192.0.2.10 -all"]];
    if (rr === "TXT" && name === "_dmarc.vriend.test") return [["v=DMARC1; p=none"]];
    throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
  });
  relay = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS", "AUTH"], onData(stream, session, cb) {
    const chunks: Buffer[] = []; stream.on("data", (c) => chunks.push(c)); stream.on("end", () => { outside.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks) }); cb(); });
  } });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  setSetting("mail_relay", `smtp://127.0.0.1:${(relay.server.address() as { port: number }).port}`);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { setMailOut(false); outside.length = 0; for (const t of ["mail_prefs", "mail_away_log", "mail_outbox", "mail_invites", "events", "messages"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { setSenderResolver(); await app.close(); relay.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ───────── Voorkeuren ─────────

test("handtekening en afwezigheid zijn per gebruiker en worden gecontroleerd", async () => {
  ok(await call("PUT", "/api/mail/prefs", { signature: "Groeten,\r\nRene\n\n" }));
  assert.equal(ok(await call("GET", "/api/mail/prefs")).signature, "Groeten,\nRene");
  assert.equal(ok(await call("GET", "/api/mail/prefs", undefined, lid)).signature, "");
  ok(await away({ text: "  " }), 400); ok(await away({ until: Date.now() - 1 }), 400); ok(await away({ from: Date.now() + 6 * DAY }), 400); ok(await away({ until: Date.now() + 500 * DAY }), 400);
  const p = ok(await away()); assert.equal(p.away.active, true); assert.equal(p.signature, "Groeten,\nRene");
  assert.equal(ok(await away({ from: Date.now() + DAY })).away.active, false);
});

// ───────── Afwezigheid ─────────

test("staat mail naar buiten uit, dan gaat er niets weg en blijft er niets klaarstaan", async () => {
  ok(await away());
  await receive();
  assert.equal(count("mail_outbox"), 0);
  setMailOut(true); await drainOutbox();
  assert.equal(outside.length, 0);
});

test("binnen de cloud werkt het ook met mail naar buiten uit, en twee afwezigen antwoorden elkaar niet eindeloos", async () => {
  ok(await away()); ok(await away({ text: "Ook weg" }, lid));
  assert.equal(ok(await call("POST", "/api/mail/send", { to: ["rene@huis.test"], subject: "Hoi", text: "Ben je er?" }, lid)).status, "sent");
  for (let i = 0; i < 4; i++) await drainOutbox();
  const got = db.prepare("SELECT subject,body_text FROM messages WHERE user_id=? AND folder='inbox'").all(lidId) as any[];
  assert.equal(got.length, 1); assert.equal(got[0].subject, "Automatisch antwoord: Hoi"); assert.match(got[0].body_text, /even niet/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM messages WHERE user_id=1").pluck().get(), 1, "geen kopie in Verzonden en geen antwoord terug");
  assert.equal(outside.length, 0);
});

test("met mail naar buiten open: één antwoord per afzender per week, herkenbaar als automatisch", async () => {
  setMailOut(true); ok(await away());
  await receive(); await receive(); await drainOutbox();
  assert.equal(outside.length, 1); assert.deepEqual(outside[0].to, ["anna@vriend.test"]);
  const m = await simpleParser(outside[0].raw);
  assert.equal(m.headers.get("auto-submitted"), "auto-replied"); assert.ok(m.inReplyTo); assert.equal(m.text?.trim(), "Ik ben er even niet.");
  assert.doesNotMatch(m.text!, /Hallo/, "nooit de tekst van de afzender terugsturen");
  // Uit- en weer aanzetten telt niet als opnieuw beginnen; na een week wel.
  ok(await call("PUT", "/api/mail/prefs", { away: { on: false } })); ok(await away()); await receive(); await drainOutbox();
  assert.equal(outside.length, 1);
  db.prepare("UPDATE mail_away_log SET sent=sent-?").run(7 * DAY); await receive(); await drainOutbox();
  assert.equal(outside.length, 2);
});

test("geen antwoord op automatische mail, lijsten, robots, vervalste afzenders of mail die niet aan jou gericht is", async () => {
  setMailOut(true); ok(await away());
  for (const headers of [["Auto-Submitted: auto-replied"], ["Auto-Submitted: auto-generated"], ["Precedence: bulk"], ["List-Id: <x.vriend.test>"], ["List-Unsubscribe: <https://x.test>"], ["X-Auto-Response-Suppress: OOF, AutoReply"], ["Return-Path: <>"]]) await receive({ headers });
  for (const robot of ["noreply@vriend.test", "no-reply+1@vriend.test", "mailer-daemon@vriend.test", "lijst-bounces@vriend.test", "rene@huis.test"]) await receive({ from: robot });
  await receive({ to: "iemand-anders@huis.test" });                       // Bcc of catch-all
  await receive({ ip: "203.0.113.9" });                                    // server mag niet namens vriend.test versturen
  await receive({ from: "slachtoffer@onbekend.test", sender: "x@vriend.test" }); // vals Van-adres
  await receive({ from: "a@vriend.test>, Bob <b@vriend.test" });           // meer dan één afzender
  assert.equal(count("mail_outbox"), 0); assert.equal(count("mail_away_log"), 0);
  // Buiten de periode ook niet; zonder afzendercontrole ook niet.
  db.prepare("UPDATE mail_prefs SET away_until=?").run(Date.now() - 1); await receive(); assert.equal(count("mail_outbox"), 0);
  ok(await away()); setSetting("sender_check", "off");
  try { await receive(); assert.equal(count("mail_outbox"), 0); } finally { setSetting("sender_check", "on"); }
  await receive(); assert.equal(count("mail_outbox"), 1);
});

test("hooguit vijftig automatische antwoorden per dag", async () => {
  setMailOut(true); ok(await away());
  const ins = db.prepare("INSERT INTO mail_away_log VALUES (1,?,?)");
  for (let i = 0; i < AWAY_PER_DAY; i++) ins.run(`v${i}@vriend.test`, Date.now() - 1000);
  await receive(); assert.equal(count("mail_outbox"), 0);
});

test("zolang een server nog niet is bijgewerkt, schrijft niets in de nieuwe tabellen", async () => {
  ok(await away()); const id = await receive(), echt = runtime.featureMissing;
  (runtime as any).featureMissing = (f: string) => f === "mailgemak-v1";
  try {
    ok(await call("PUT", "/api/mail/prefs", { signature: "x" }), 409); ok(await call("POST", `/api/mail/messages/${id}/snooze`, { until: Date.now() + DAY }), 409);
    assert.equal(await replyAway(Buffer.from("From: lid@huis.test\r\nTo: rene@huis.test\r\n\r\nx"), 1, { local: true, sender: { status: "skipped" } as any }), false);
  } finally { (runtime as any).featureMissing = echt; }
});

// ───────── Later terugzien ─────────

test("een mail verdwijnt, staat onder Later en komt op tijd ongelezen bovenaan terug", async () => {
  const old = await receive({ date: "Thu, 01 Jan 2026 12:00:00 +0000" }), recent = await receive();
  await call("GET", `/api/mail/messages/${old}`);
  const list = async (folder: string, extra = "") => ok(await call("GET", `/api/mail/messages?folder=${folder}${extra}`)).map((m: any) => m.id);
  const until = Date.now() + DAY;
  ok(await call("POST", `/api/mail/messages/${old}/snooze`, { until: Date.now() - 1 }), 400);
  ok(await call("POST", `/api/mail/messages/${old}/snooze`, { until }, lid), 404);
  ok(await call("POST", `/api/mail/messages/${old}/snooze`, { until }));
  assert.deepEqual([await list("inbox"), await list("archive"), await list("snoozed")], [[recent], [], [old]]);
  const folders = ok(await call("GET", "/api/mail/folders")); assert.equal(folders.snoozed, 1); assert.equal(folders.folders.find((f: any) => f.folder === "archive").total, 0);
  assert.equal(drainSnoozed(until - 1), 0); assert.equal(drainSnoozed(until), 1); assert.equal(drainSnoozed(until + 1), 0);
  const inbox = ok(await call("GET", "/api/mail/messages?folder=inbox"));
  assert.deepEqual(inbox.map((m: any) => m.id), [old, recent]); assert.equal(inbox[0].is_read, 0); assert.equal(inbox[0].returned, until);
  assert.deepEqual(await list("inbox", `&before=${inbox[1].date}&beforeId=${recent}`), [], "niet nog eens op de volgende pagina");
  ok(await call("PATCH", `/api/mail/messages/${old}`, { folder: "archive" }));
  assert.deepEqual(await list("archive"), [old]); assert.equal(count("mail_snooze"), 0);
});

test("zelf verplaatst of verwijderd: dan komt hij niet terug", async () => {
  const [a, b, c] = [await receive(), await receive(), await receive()], until = Date.now() + DAY;
  for (const id of [a, b, c]) ok(await call("POST", `/api/mail/messages/${id}/snooze`, { until }));
  ok(await call("PATCH", `/api/mail/messages/${a}`, { folder: "archive" })); ok(await call("DELETE", `/api/mail/messages/${b}`)); ok(await call("POST", `/api/mail/messages/${c}/snooze`, { until: null }));
  assert.equal(drainSnoozed(until + 1), 0); assert.equal(count("mail_snooze"), 0);
  assert.deepEqual([a, b, c].map((id) => db.prepare("SELECT folder FROM messages WHERE id=?").pluck().get(id)), ["archive", "trash", "inbox"]);
  ok(await call("POST", `/api/mail/messages/${b}/snooze`, { until }), 400);
});

// ───────── Uitnodigingen ─────────

const TZ = ["BEGIN:VTIMEZONE", "TZID:Eigen Zone", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE"];
const ics = (o: { method?: string; uid?: string; seq?: number; start?: string; organizer?: string; extra?: string[]; more?: string[] } = {}) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//y", `METHOD:${o.method ?? "REQUEST"}`, ...TZ,
  "BEGIN:VEVENT", `UID:${o.uid ?? "overleg-1"}`, `SEQUENCE:${o.seq ?? 0}`, "DTSTAMP:20270101T000000Z", `DTSTART;TZID=Eigen Zone:${o.start ?? "20270310T100000"}`, "DURATION:PT1H", "SUMMARY:Overleg", "LOCATION:Kantoor",
  `ORGANIZER;CN=Anna:mailto:${o.organizer ?? "anna@vriend.test"}`, "ATTENDEE;CN=Rene;PARTSTAT=NEEDS-ACTION:mailto:Rene@huis.test", "ATTENDEE:mailto:bob@vriend.test", ...(o.extra ?? []), "END:VEVENT", ...(o.more ?? []), "END:VCALENDAR", ""].join("\r\n");
const invite = (o: Parameters<typeof ics>[0] = {}) => receive({ type: `text/calendar; charset=utf-8; method=${o.method ?? "REQUEST"}`, body: ics(o) });
const answer = (id: number, value: string) => call("POST", `/api/mail/messages/${id}/invite`, { answer: value });
const events = () => db.prepare("SELECT uid,title,start,end,exdates FROM events WHERE user_id=1 ORDER BY uid").all() as any[];
const START = Date.UTC(2027, 2, 10, 9);

test("uitnodiging: pas na je antwoord in de agenda, en met mail naar buiten uit gaat er niets weg", async () => {
  const id = await invite();
  const shown = ok(await call("GET", `/api/mail/messages/${id}`)).invite;
  assert.deepEqual([shown.title, shown.start, shown.end, shown.organizer.address, shown.answer], ["Overleg", START, START + 3600e3, "anna@vriend.test", null]);
  assert.equal(events().length, 0);
  assert.deepEqual(ok(await answer(id, "maybe")), { ok: true, sent: false, reason: "mail-uit" });
  assert.equal(events()[0].title, "Misschien: Overleg");
  ok(await answer(id, "yes")); assert.deepEqual(events().map((e) => [e.title, e.start]), [["Overleg", START]]);
  const after = ok(await call("GET", `/api/mail/messages/${id}`)).invite; assert.deepEqual([after.answer, after.sent, after.inCalendar], ["yes", false, true]);
  ok(await answer(id, "no")); assert.equal(events().length, 0);
  assert.equal(count("mail_outbox"), 0); setMailOut(true); await drainOutbox(); assert.equal(outside.length, 0);
  ok(await answer(id, "remove"), 400); ok(await call("POST", `/api/mail/messages/${id}/invite`, { answer: "yes" }, lid), 404);
});

test("uitnodiging met mail naar buiten open: de organisator krijgt alleen jouw antwoord", async () => {
  setMailOut(true); const id = await invite();
  assert.equal(ok(await answer(id, "yes")).sent, true); assert.equal(outside.length, 1); assert.deepEqual(outside[0].to, ["anna@vriend.test"]);
  const m = await simpleParser(outside[0].raw), part = m.attachments.find((a) => a.contentType === "text/calendar")!, text = part.content.toString().replace(/\r\n /g, "");
  assert.match(text, /METHOD:REPLY/); assert.match(text, /UID:overleg-1/); assert.match(text, /ATTENDEE;PARTSTAT=ACCEPTED;CN=Rene:mailto:rene@huis\.test/i); assert.match(text, /ORGANIZER;CN=Anna:mailto:anna@vriend\.test/); assert.doesNotMatch(text, /bob@/);
  assert.match(outside[0].raw.toString(), /text\/calendar;[^\n]*(\r\n[^\n]*)?method=REPLY/i);
});

test("gewijzigd, verouderd en afgezegd", async () => {
  const first = await invite(); ok(await answer(first, "yes"));
  const second = await invite({ seq: 1, start: "20270311T100000" });
  const shown = ok(await call("GET", `/api/mail/messages/${second}`)).invite; assert.deepEqual([shown.changed, shown.answer], [true, null]);
  ok(await answer(second, "yes")); assert.equal(events()[0].start, START + DAY);
  assert.match(ok(await answer(first, "yes"), 409).error, /nieuwere/);
  const fake = await invite({ method: "CANCEL", seq: 2, organizer: "kwaad@vriend.test" }); ok(await answer(fake, "remove"), 409); assert.equal(events().length, 1);
  const cancel = await invite({ method: "CANCEL", seq: 2 }); assert.equal(ok(await call("GET", `/api/mail/messages/${cancel}`)).invite.cancelled, true); ok(await answer(cancel, "yes"), 400);
  assert.equal(events().length, 1, "een afzegging haalt niets vanzelf weg"); ok(await answer(cancel, "remove")); assert.equal(events().length, 0);
});

test("een reeks: één keer afzeggen laat de rest staan", async () => {
  const id = await invite({ uid: "reeks", extra: ["RRULE:FREQ=WEEKLY;COUNT=4"] }); ok(await answer(id, "yes"));
  const cancel = await invite({ uid: "reeks", method: "CANCEL", start: "20270317T100000", extra: ["RECURRENCE-ID;TZID=Eigen Zone:20270317T100000"] }); ok(await answer(cancel, "remove"));
  assert.equal(events().length, 1); assert.deepEqual(JSON.parse(events()[0].exdates), [START + 7 * DAY]);
});

test("een uitnodiging kan niet stiekem andere afspraken aanpassen, en in spam kun je niet antwoorden", async () => {
  const mine = ok(await call("POST", "/api/events", { title: "Tandarts", start: START + 1800e3, end: START + 5400e3 })).id;
  const uid = db.prepare("SELECT uid FROM events WHERE id=?").pluck().get(mine) as string;
  const id = await invite({ more: ["BEGIN:VEVENT", `UID:${uid}`, "DTSTART:20270310T100000Z", "SUMMARY:Overgenomen", "END:VEVENT"] });
  assert.deepEqual(ok(await call("GET", `/api/mail/messages/${id}`)).invite.clashes, ["Tandarts"]);
  ok(await answer(id, "yes")); assert.equal(db.prepare("SELECT title FROM events WHERE id=?").pluck().get(mine), "Tandarts"); assert.equal(events().length, 2);
  ok(await call("PATCH", `/api/mail/messages/${id}`, { folder: "spam" })); ok(await answer(id, "yes"), 409);
  for (const body of ["geen agenda", ics({ uid: "a#1" }), ics({ method: "PUBLISH" })]) assert.equal(ok(await call("GET", `/api/mail/messages/${await receive({ type: "text/calendar", body })}`)).invite, null);
});

test("een uitnodiging uit Outlook: de tijd klopt, ook na het ingaan van de zomertijd", async () => {
  const id = await invite({ uid: "outlook", extra: ["RRULE:FREQ=WEEKLY;COUNT=4"] });
  const file = db.prepare("SELECT path FROM attachments WHERE message_id=?").pluck().get(id) as string, full = path.join(tmp, file);
  fs.writeFileSync(full, fs.readFileSync(full, "utf8").replaceAll("Eigen Zone", "W. Europe Standard Time"));
  ok(await answer(id, "yes"));
  const e = ok(await call("GET", `/api/events?from=${START - DAY}&to=${START + 30 * DAY}`)).map((x: any) => new Date(x.occurrence_start).toISOString().slice(5, 16));
  assert.deepEqual(e, ["03-10T09:00", "03-17T09:00", "03-24T09:00", "03-31T08:00"]);
});

test("een verwijderde gebruiker laat niets achter", async () => {
  ok(await away({}, lid)); deleteUserData(lidId);
  assert.equal(count("mail_prefs"), 0);
});
