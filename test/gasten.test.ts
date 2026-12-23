/** Gasten bij een afspraak: uitnodigen, wijzigen, afzeggen en antwoorden. Niets gaat ongevraagd naar buiten. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gasten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { setSenderResolver } = await import("../src/mail/afzender.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", relay: SMTPServer;
const outside: { to: string; raw: Buffer }[] = [];
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown, token = owner) => { const r = await call(method, url, payload, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const start = Date.UTC(2027, 5, 1, 8), make = async (extra = {}) => (await ok("POST", "/api/events", { title: "Overleg", start, end: start + 3600_000, tz: "Europe/Amsterdam", ...extra })).id as number;
const invites = () => db.prepare("SELECT id, subject FROM messages WHERE user_id=2 AND folder='inbox' ORDER BY id").all() as { id: number; subject: string }[];
const status = async (id: number) => (await ok("GET", `/api/events/${id}/guests`)).guests.map((g: any) => `${g.address} ${g.status} ${g.sent}`);
const ical = async (raw: Buffer) => { const m = await simpleParser(raw); return m.attachments.find((a) => a.contentType === "text/calendar" || a.contentType === "application/ics")!.content.toString().replace(/\r\n /g, ""); };

before(async () => {
  setSenderResolver(async (name, rr) => { if (rr === "TXT" && name === "elders.test") return [["v=spf1 ip4:192.0.2.10 -all"]]; throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); });
  relay = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS", "AUTH"], onData(stream, session, cb) { const c: Buffer[] = []; stream.on("data", (x) => c.push(x)); stream.on("end", () => { for (const r of session.envelope.rcptTo) outside.push({ to: r.address, raw: Buffer.concat(c) }); cb(); }); } });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  setSetting("mail_relay", `smtp://127.0.0.1:${(relay.server.address() as { port: number }).port}`);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  await ok("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await ok("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { setMailOut(false); outside.length = 0; for (const t of ["mail_outbox", "mail_invites", "events", "messages"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { setSenderResolver(); await app.close(); relay.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("binnen de cloud: uitnodiging, antwoord, wijziging en afzegging", async () => {
  const id = await make({ location: "Zaal 1" });
  assert.deepEqual((await ok("PUT", `/api/events/${id}/guests`, { guests: ["Lid <lid@huis.test>", "rene@huis.test"] })).sent, ["lid@huis.test"], "jezelf nodig je niet uit");
  let [first] = invites(); assert.equal(first.subject, "Uitnodiging: Overleg");
  const card = (await ok("GET", `/api/mail/messages/${first.id}`, undefined, lid)).invite;
  assert.deepEqual([card.title, card.start, card.location, card.organizer.address], ["Overleg", start, "Zaal 1", "rene@huis.test"]);
  assert.equal((await ok("POST", `/api/mail/messages/${first.id}/invite`, { answer: "yes" }, lid)).sent, true);
  assert.deepEqual(await status(id), ["lid@huis.test yes 1"]);
  assert.deepEqual((await ok("PUT", `/api/events/${id}/guests`, { guests: ["lid@huis.test"] })).sent, [], "niets veranderd: geen bericht");

  await ok("PATCH", `/api/events/${id}`, { start: start + 864e5, end: start + 864e5 + 3600_000 }); await ok("PUT", `/api/events/${id}/guests`, { guests: ["lid@huis.test"] });
  assert.equal(invites()[1].subject, "Gewijzigd: Overleg"); assert.deepEqual(await status(id), ["lid@huis.test pending 1"], "opnieuw gevraagd");
  assert.equal((await ok("GET", `/api/mail/messages/${invites()[1].id}`, undefined, lid)).invite.changed, true);

  await ok("DELETE", `/api/events/${id}`);
  assert.equal(invites()[2].subject, "Afgezegd: Overleg"); assert.equal((await ok("GET", `/api/mail/messages/${invites()[2].id}`, undefined, lid)).invite.cancelled, true);
  assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM event_guests) + (SELECT COUNT(*) FROM event_meetings)").pluck().get(), 0);
});

test("mail naar buiten dicht: niets weg en niets klaar; later openen en opslaan nodigt alsnog uit", async () => {
  const id = await make({ rrule: "FREQ=WEEKLY" });
  assert.deepEqual((await ok("PUT", `/api/events/${id}/guests`, { guests: ["anna@elders.test"] })).closed, ["anna@elders.test"]);
  assert.equal(outside.length, 0); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0); assert.deepEqual(await status(id), ["anna@elders.test pending 0"]);
  setMailOut(true); await ok("PUT", `/api/events/${id}/guests`, { guests: ["anna@elders.test"] });
  assert.equal(outside.length, 1); const text = await ical(outside[0].raw);
  for (const part of ["METHOD:REQUEST", "SEQUENCE:0", "DTSTART;TZID=Europe/Amsterdam:20270601T100000", "RRULE:FREQ=WEEKLY", "mailto:anna@elders.test", "ORGANIZER"]) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.doesNotMatch(text, /VALARM/);
  await ok("PUT", `/api/events/${id}/guests`, { guests: [] }); assert.match(await ical(outside[1].raw), /METHOD:CANCEL/); assert.deepEqual(await status(id), []);
});

test("alleen een bewezen echt antwoord van de gast zelf telt, en niet op een oude versie", async () => {
  setMailOut(true); const id = await make(); await ok("PUT", `/api/events/${id}/guests`, { guests: ["anna@elders.test", "bea@elders.test"] });
  const uid = db.prepare("SELECT uid FROM events").pluck().get();
  let n = 0;
  const reply = (from: string, who: string, ip: string, sequence = 0) => deliverInbound(withEnvelope(Buffer.from([`Message-ID: <a${++n}@elders.test>`, `From: ${from}`, "To: rene@huis.test", "Subject: Ja", "MIME-Version: 1.0", "Content-Type: text/calendar; method=REPLY; charset=utf-8", "",
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:x", "METHOD:REPLY", "BEGIN:VEVENT", `UID:${uid}`, `SEQUENCE:${sequence}`, "DTSTAMP:20270101T000000Z", "DTSTART:20270601T080000Z", "ORGANIZER:mailto:rene@huis.test", `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${who}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n")), ["rene@huis.test"]), { ip, helo: "mx.elders.test", sender: from });
  await reply("anna@elders.test", "anna@elders.test", "198.51.100.9"); await reply("bea@elders.test", "anna@elders.test", "192.0.2.10");
  assert.deepEqual(await status(id), ["anna@elders.test pending 1", "bea@elders.test pending 1"]);
  await reply("anna@elders.test", "anna@elders.test", "192.0.2.10"); assert.deepEqual((await status(id))[0], "anna@elders.test yes 1");
  await ok("PATCH", `/api/events/${id}`, { title: "Anders" }); await ok("PUT", `/api/events/${id}/guests`, { guests: ["anna@elders.test", "bea@elders.test"] });
  await reply("anna@elders.test", "anna@elders.test", "192.0.2.10", 0); assert.equal((await status(id))[0], "anna@elders.test pending 1");
});

test("niet voor andermans afspraak, niet als je zelf gast bent, geen onzin-adres", async () => {
  const id = await make();
  assert.equal((await call("PUT", `/api/events/${id}/guests`, { guests: ["a@b.test"] }, lid)).statusCode, 403);
  assert.deepEqual((await ok("GET", `/api/events/${id}/guests`, undefined, lid)).guests, []);
  for (const fout of ["geen adres", "a@b", "a@b..nl", "a@.nl", "a@b.nl.", "a@b@c.nl", "@b.nl", "!@" + "!.".repeat(300)])
    assert.equal((await call("PUT", `/api/events/${id}/guests`, { guests: [fout] })).statusCode, 400, fout);
  await ok("PUT", `/api/events/${id}/guests`, { guests: ["lid@huis.test"] }); await ok("POST", `/api/mail/messages/${invites()[0].id}/invite`, { answer: "yes" }, lid);
  const copy = db.prepare("SELECT id FROM events WHERE user_id=2").pluck().get();
  assert.equal((await call("PUT", `/api/events/${copy}/guests`, { guests: ["a@b.test"] }, lid)).statusCode, 403);
});
