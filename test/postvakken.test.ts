/** Extra en gedeelde postvakken: wie erin mag ziet alles, wie er niet in mag ziet niets. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak, mailtje } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "postvakken-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { ImapFlow } = await import("imapflow");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { countUsers, hasExtraUsers, recipientUser } = await import("../src/users.js");
const { wieMelden } = await import("../src/postvakken/toegang.js");
const { mailLogin } = await import("../src/security/appCredentials.js");
const { submitRaw } = await import("../src/mail/submission.js");
const { startImapServer } = await import("../src/mail/imap/server.js");
const { runtime } = await import("../src/cluster/runtime.js");

let app: Awaited<ReturnType<typeof buildApp>>, rene = "", sanne = "", tim = "", sanneId = 0, timId = 0, info = 0;
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const add = async (name: string) => [ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord`, invite: false })).user.id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord` })).token] as [number, string];
let n = 0;
const receive = async (to: string, extra: string[] = [], body = "Hallo") => (await deliverInbound(withEnvelope(Buffer.from([`Message-ID: <p${++n}@klant.test>`, `Date: ${new Date(Date.now() + n * 1000).toUTCString()}`, "From: Klant <klant@klant.test>", `To: ${to}`, `Subject: Vraag ${n}`, ...extra, "", body].join("\r\n")), to.split(", "))))[0];
const lijst = async (query: string, token = rene) => (ok(await call("GET", `/api/mail/messages?${query}`, undefined, token)) as any[]);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); rene = createToken();
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een postvak maken: alleen de eigenaar, met een vrij adres, en het is geen gebruiker", async () => {
  info = ok(await call("POST", "/api/postvakken", { name: "Info", localpart: "Info@huis.test", members: [1] })).id;
  assert.equal(countUsers(), 1); assert.equal(hasExtraUsers(), false, "het inlogscherm vraagt niet om een adres");
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  assert.equal((await call("POST", "/api/postvakken", { name: "Van Sanne", localpart: "x", members: [sanneId] }, sanne)).statusCode, 403);
  for (const localpart of ["info", "sanne", "rene", "abuse", "met spatie", "x@elders.test"]) assert.equal((await call("POST", "/api/postvakken", { name: "X", localpart, members: [1] })).statusCode, 400, localpart);
  assert.equal((await call("POST", "/api/postvakken", { name: "X", localpart: "leeg", members: [] })).statusCode, 400);
  assert.equal((await call("POST", "/api/postvakken", { name: "X", localpart: "raar", members: [info] })).statusCode, 400, "een postvak is geen mens");
  assert.equal((await call("POST", "/api/users", { name: "X", localpart: "info", password: "een-lang-wachtwoord" })).statusCode, 400);
  assert.ok(!ok(await call("GET", "/api/users")).users.some((u: any) => u.id === info));
  assert.ok(!ok(await call("GET", "/api/sharing/people", undefined, sanne)).some((u: any) => u.id === info));
  // Niemand kan er een wachtwoord of uitnodiging op zetten, en dus ook nooit op inloggen.
  for (const [m, u, b] of [["POST", "reset", { password: "een-lang-wachtwoord" }], ["POST", "reset", {}]] as const) assert.equal((await call(m, `/api/users/${info}/${u}`, b)).statusCode, 400);
  assert.equal((await call("PATCH", `/api/users/${info}`, { disabled: true })).statusCode, 400);
  assert.equal((await call("DELETE", `/api/users/${info}`, { confirm: "info@huis.test" })).statusCode, 400);
  assert.equal((await call("POST", "/api/login", { user: "info", password: "" })).statusCode, 401);
});

test("oudere servers in het cluster: dan nog geen nieuw postvak", async () => {
  const was = runtime.featureMissing; runtime.featureMissing = (f) => f === "postvakken-v1";
  try { assert.equal((await call("POST", "/api/postvakken", { name: "Y", localpart: "later", members: [1] })).statusCode, 409); } finally { runtime.featureMissing = was; }
});

test("mail komt in het postvak; apart te zien en alles samen, met bladeren in de goede volgorde", async () => {
  assert.equal(recipientUser("info+bon@huis.test"), info);
  const eigen = await receive("rene@huis.test"), gedeeld = await receive("info@huis.test");
  assert.deepEqual((await lijst("folder=inbox")).map((m) => m.id), [eigen]);
  assert.deepEqual((await lijst(`folder=inbox&postvak=${info}`)).map((m) => [m.id, m.postvak]), [[gedeeld, info]]);
  assert.deepEqual((await lijst("folder=inbox&postvak=alle")).map((m) => [m.id, m.postvak]), [[gedeeld, info], [eigen, 1]]);
  for (let i = 0; i < 5; i++) await receive(i % 2 ? "rene@huis.test" : "info@huis.test");
  const all = await lijst("folder=inbox&postvak=alle"), seen: number[] = [];
  for (let last: any; ;) { const page = await lijst(`folder=inbox&postvak=alle&limit=2${last ? `&before=${last.date}&beforeId=${last.id}` : ""}`); if (!page.length) break; seen.push(...page.map((m) => m.id)); last = page.at(-1); }
  assert.equal(all.length, 7); assert.deepEqual(seen, all.map((m) => m.id));
  const inbox = (x: any) => x.folders.find((f: any) => f.folder === "inbox").unread;
  assert.equal(inbox(ok(await call("GET", "/api/mail/folders"))), 3); assert.equal(inbox(ok(await call("GET", `/api/mail/folders?postvak=${info}`))), 4); assert.equal(inbox(ok(await call("GET", "/api/mail/folders?postvak=alle"))), 7);
  // Uitgestelde mail die terugkomt staat ook in de lijst met alles bovenaan.
  ok(await call("POST", `/api/mail/messages/${gedeeld}/snooze`, { until: Date.now() + 1000 }));
  assert.deepEqual((await lijst("folder=snoozed&postvak=alle")).map((m) => m.id), [gedeeld]);
  (await import("../src/mail/snooze.js")).drainSnoozed(Date.now() + 5000);
  assert.equal((await lijst("folder=inbox&postvak=alle"))[0].id, gedeeld);
  // Eén bericht aan twee adressen staat in allebei.
  await receive("rene@huis.test, info@huis.test");
  assert.equal((await lijst("folder=inbox&postvak=alle")).length, 9);
});

test("wie er niet in mag, komt er langs geen enkele weg in", async () => {
  const id = await receive("info@huis.test", ["MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b"'], '--b\r\nContent-Type: text/plain\r\n\r\ngeheimpje\r\n--b\r\nContent-Type: text/plain; name="a.txt"\r\nContent-Disposition: attachment; filename="a.txt"\r\n\r\nbijlage\r\n--b--');
  const att = db.prepare("SELECT id FROM attachments WHERE message_id = ?").pluck().get(id);
  assert.equal(ok(await call("GET", `/api/mail/attachments/${att}`)), "bijlage");
  const reads = [`messages/${id}`, `messages/${id}/raw`, `messages/${id}/recipients`, `attachments/${att}`];
  for (const url of reads) assert.equal((await call("GET", `/api/mail/${url}`, undefined, sanne)).statusCode, 404, url);
  for (const url of reads) assert.equal((await call("GET", `/api/mail/${url}?postvak=${info}`, undefined, sanne)).statusCode, 404, url);
  for (const url of ["messages?folder=inbox", "folders?x=1", "rules?x=1", "prefs?x=1", "outbox?x=1", "drafts?x=1", "addresses?q=klant"]) assert.equal((await call("GET", `/api/mail/${url}&postvak=${info}`, undefined, sanne)).statusCode, 404, url);
  for (const [m, url, b] of [["PATCH", `messages/${id}`, { folder: "trash" }], ["DELETE", `messages/${id}`, undefined], ["POST", `messages/${id}/spam`, { spam: true }], ["POST", `messages/${id}/snooze`, { until: Date.now() + 1e6 }],
    ["POST", `send?postvak=${info}`, { to: "tim@huis.test", subject: "x", text: "x" }], ["POST", `rules?postvak=${info}`, { field: "from", pattern: "x", folder: "trash" }], ["PUT", `prefs?postvak=${info}`, { signature: "x" }]] as const)
    assert.equal((await call(m, `/api/mail/${url}`, b, sanne)).statusCode, 404, url);
  assert.equal((await call("GET", `/api/mail/messages?postvak=${sanneId}`)).statusCode, 404, "ook de eigenaar leest niet mee met een ander");
  assert.equal((await lijst("folder=inbox&postvak=alle", sanne)).length, 0);
  assert.equal(ok(await call("GET", "/api/postvakken", undefined, sanne)).boxes.length, 0);
  assert.equal(ok(await call("GET", "/api/zoeken?q=geheimpje", undefined, sanne)).groepen.find((g: any) => g.soort === "mail").totaal, 0);
  const found = ok(await call("GET", "/api/zoeken?q=geheimpje")).groepen.find((g: any) => g.soort === "mail");
  assert.equal(found.totaal, 1); assert.match(found.items[0].sub, /Info/);
  // Buiten de mail telt het postvak nooit mee: daar blijf je jezelf.
  assert.equal(ok(await call("GET", `/api/account?postvak=${info}`)).id, 1);
});

test("samen in één postvak: lezen, antwoorden namens het postvak, en zien wie dat deed", async () => {
  ok(await call("PATCH", `/api/postvakken/${info}`, { members: [1, sanneId] }));
  assert.deepEqual(wieMelden(info).sort(), [1, sanneId]); assert.deepEqual(wieMelden(timId), [timId]);
  const view = ok(await call("GET", "/api/postvakken", undefined, sanne));
  assert.equal(view.manage, false); assert.equal(view.people, undefined); assert.deepEqual(view.boxes[0].members.map((m: any) => m.name), ["Rene", "Sanne"]);
  ok(await call("PUT", `/api/postvakken/${info}/melding`, { on: false }, sanne)); assert.deepEqual(wieMelden(info), [1]);
  assert.equal((await call("PUT", `/api/postvakken/${info}/melding`, { on: false }, tim)).statusCode, 404);

  assert.equal((await call("PUT", `/api/mail/filter?postvak=${info}`, { url: "", threshold: 6 }, sanne)).statusCode, 403);
  const id = await receive("info@huis.test");
  // De melding gaat naar wie erin zit en meldingen aan heeft, met de naam van het postvak erbij.
  const gemeld = db.prepare("SELECT user_id, tekst FROM meldingen WHERE bericht = ?").all(id) as { user_id: number; tekst: string }[];
  assert.deepEqual(gemeld.map((m) => m.user_id), [1]); assert.match(gemeld[0].tekst, /\(Info\)$/);
  const sent = ok(await call("POST", `/api/mail/send?postvak=${info}`, { to: "tim@huis.test", subject: "Re: Vraag", text: "Komt goed", replyToId: id }, sanne));
  assert.equal(sent.status, "sent");
  const got = (await lijst("folder=inbox", tim))[0]; assert.equal(got.from_addr, "info@huis.test"); assert.equal(got.from_name, "Info");
  assert.equal((await lijst("folder=sent", sanne)).length, 0, "staat bij Verzonden van het postvak, niet bij haar eigen mail");
  assert.equal((await lijst(`folder=sent&postvak=${info}`))[0].id, sent.id);
  const seen = ok(await call("GET", `/api/mail/messages/${id}`)); assert.equal(seen.postvak, info); assert.equal(seen.thread.find((t: any) => t.id === sent.id).sent_by, "Sanne");
  // Vanaf je eigen adres antwoorden op een bericht uit het postvak blijft hetzelfde gesprek.
  ok(await call("POST", "/api/mail/send", { to: "tim@huis.test", subject: "Re: Vraag", text: "Ik", replyToId: id }, sanne));
  assert.ok(db.prepare("SELECT COUNT(DISTINCT thread_key) FROM messages WHERE user_id = ? AND subject = 'Re: Vraag'").pluck().get(timId) === 1);
  // Regels en handtekening van het postvak zijn van iedereen erin, en los van je eigen.
  ok(await call("PUT", `/api/mail/prefs?postvak=${info}`, { signature: "Team Info" }, sanne));
  assert.equal(ok(await call("GET", `/api/mail/prefs?postvak=${info}`)).signature, "Team Info"); assert.equal(ok(await call("GET", "/api/mail/prefs", undefined, sanne)).signature, "");

  // Later versturen vanuit het postvak: ieder lid kan het terughalen, en het concept is dan van die persoon.
  const later = ok(await call("POST", `/api/mail/later?postvak=${info}`, { to: "tim@huis.test", subject: "Straks", text: "Tot dan", sendAt: Date.now() + 3600e3 }, sanne));
  assert.ok(ok(await call("GET", `/api/mail/outbox?postvak=${info}`)).some((o: any) => o.id === later.outboxId));
  assert.equal((await call("POST", `/api/mail/outbox/${later.outboxId}/concept?postvak=${info}`, {}, tim)).statusCode, 404);
  const back = ok(await call("POST", `/api/mail/outbox/${later.outboxId}/concept?postvak=${info}`, {}, sanne)); assert.equal(back.mail.postvak, info);
  assert.ok(ok(await call("GET", "/api/mail/drafts", undefined, sanne)).some((d: any) => d.id === back.id)); assert.ok(!ok(await call("GET", "/api/mail/drafts")).some((d: any) => d.id === back.id));
});

test("de limiet op mail naar buiten geldt per mens, niet per postvak", async () => {
  setSetting("mail_out", "on"); setSetting("mail_relay", "smtp://127.0.0.1:1");
  ok(await call("POST", `/api/mail/send?postvak=${info}`, { to: "iemand@elders.test", subject: "x", text: "x" }, sanne));
  const used = (id: number) => Object.values(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(`mail_out_count_${id}`) as string ?? "{}")).length;
  assert.equal(used(sanneId), 1); assert.equal(used(info), 0);
  setSetting("mail_out", "off"); db.prepare("DELETE FROM mail_outbox").run();
  assert.equal((await call("POST", `/api/mail/send?postvak=${info}`, { to: "iemand@elders.test", subject: "x", text: "x" }, sanne)).statusCode, 403, "het slot geldt ook hier");
});

test("mailprogramma: het adres van het postvak met je eigen app-wachtwoord, tot je eruit gaat", async () => {
  const secret = ok(await call("POST", "/api/security/credentials", { label: "Thunderbird", scopes: ["mail"], password: "Sanne-wachtwoord" }, sanne)).password;
  assert.deepEqual(mailLogin("info@huis.test", secret), { id: info, person: sanneId }); assert.deepEqual(mailLogin("sanne@huis.test", secret), { id: sanneId, person: sanneId });
  assert.equal(mailLogin("info@huis.test", "fout"), null); assert.equal(mailLogin("tim@huis.test", secret), null);
  const imap = startImapServer({ port: 0, host: "127.0.0.1", insecureForTests: true }) as any; await new Promise((r) => (imap.listening ? r(0) : imap.once("listening", r)));
  const c = new ImapFlow({ host: "127.0.0.1", port: imap.address().port, secure: false, doSTARTTLS: false, auth: { user: "info@huis.test", pass: secret }, logger: false } as never); c.on("error", () => {});
  await c.connect(); assert.ok((await c.status("INBOX", { messages: true }) as any).messages > 0);
  await submitRaw(info, "info@huis.test", ["tim@huis.test"], Buffer.from("From: info@huis.test\r\nTo: tim@huis.test\r\nSubject: Via Thunderbird\r\n\r\nx"), sanneId);
  await assert.rejects(submitRaw(info, "sanne@huis.test", ["tim@huis.test"], Buffer.from("From: sanne@huis.test\r\nTo: tim@huis.test\r\n\r\nx"), sanneId));
  ok(await call("PATCH", `/api/postvakken/${info}`, { members: [1] }));
  assert.equal(mailLogin("info@huis.test", secret), null);
  await assert.rejects(async () => { const s = await c.status("INBOX", { messages: true }); if (!s) throw new Error("geweigerd"); }, "ook een open verbinding stopt");
  c.close(); imap.close();
  assert.equal((await call("GET", `/api/mail/messages?postvak=${info}`, undefined, sanne)).statusCode, 404);
});

test("een uitnodiging in een gedeeld postvak komt in de agenda van wie antwoordt", async () => {
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10).replace(/-/g, "");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:samen-1", "SEQUENCE:0", `DTSTART:${day}T100000Z`, `DTEND:${day}T110000Z`, "SUMMARY:Overleg", "ORGANIZER:mailto:tim@huis.test", "ATTENDEE:mailto:info@huis.test", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const id = await receive("info@huis.test", ["MIME-Version: 1.0", "Content-Type: text/calendar; charset=utf-8; method=REQUEST"], ics);
  assert.equal(ok(await call("POST", `/api/mail/messages/${id}/invite`, { answer: "yes" })).sent, true);
  assert.deepEqual(db.prepare("SELECT user_id FROM events WHERE uid = 'samen-1'").pluck().all(), [1]);
  assert.equal(ok(await call("GET", `/api/mail/messages/${id}`)).invite.inCalendar, true);
});

test("gekopieerde mail in een eigen postvak, ook als je dat later kiest", async () => {
  const kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim" });
  process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  try {
    const id = ok(await call("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added;
    const nu = async () => ok(await call("POST", `/api/mail-kopie/${id}/nu?wait=1`, {})).sources[0];
    const van = () => db.prepare("SELECT user_id, COUNT(*) AS n FROM messages WHERE message_id LIKE '%@elders.test>' GROUP BY user_id").all() as { user_id: number; n: number }[];
    ok(await call("PATCH", `/api/mail-kopie/${id}`, { on: true, days: 0, folder: "" })); await nu();
    assert.deepEqual(van(), [{ user_id: 1, n: 4 }]);
    ok(await call("PATCH", `/api/mail-kopie/${id}`, { apart: true })); const s = await nu(); assert.equal(s.apart, true); assert.equal(s.status.error, null);
    const box = ok(await call("GET", "/api/postvakken")).boxes.find((b: any) => b.kind === "kopie");
    assert.deepEqual(van(), [{ user_id: box.id, n: 4 }], "alles verhuisd, niets dubbel"); assert.equal(box.address, "rene@kpnmail.nl"); assert.equal(box.source, "rene@kpnmail.nl");
    // Een nieuwsbrief die ook op je eigen adres binnenkwam, blijft daar staan.
    const both = mailtje("beide", "Aan allebei"); await deliverInbound(withEnvelope(Buffer.from(both), ["rene@huis.test"]));
    kpn.imap.appendMessage("INBOX", [], new Date(), both); await nu();
    assert.deepEqual(van(), [{ user_id: 1, n: 1 }, { user_id: box.id, n: 5 }]);
    assert.equal((await call("POST", `/api/mail/send?postvak=${box.id}`, { to: "tim@huis.test", subject: "x", text: "x" })).statusCode, 400);
    const msg = (await lijst(`folder=inbox&postvak=${box.id}`))[0]; ok(await call("GET", `/api/mail/messages/${msg.id}`)); ok(await call("GET", `/api/mail/messages/${msg.id}/recipients`)); ok(await call("GET", `/api/mail/addresses?q=ann&postvak=${box.id}`));
    assert.equal((await call("DELETE", `/api/postvakken/${box.id}`, { confirm: "rene@kpnmail.nl" })).statusCode, 409, "er wordt nog in gekopieerd");
    ok(await call("PATCH", `/api/mail-kopie/${id}`, { apart: false })); await nu();
    assert.deepEqual(van(), [{ user_id: 1, n: 5 }, { user_id: box.id, n: 1 }]);
    ok(await call("DELETE", `/api/mail-kopie/${id}`)); ok(await call("DELETE", `/api/postvakken/${box.id}`, { confirm: "rene@kpnmail.nl" }));
  } finally { await kpn.close(); }
});

test("weg is weg: een vertrekkend lid, en een verwijderd postvak", async () => {
  ok(await call("PATCH", `/api/postvakken/${info}`, { members: [timId] }));
  assert.equal((await call("GET", `/api/mail/messages?postvak=${info}`)).statusCode, 404, "de eigenaar zit er nu niet in");
  assert.equal(ok(await call("GET", "/api/postvakken")).boxes[0].unread, undefined);
  ok(await call("DELETE", `/api/users/${timId}`, { confirm: "tim@huis.test" }));
  assert.deepEqual(wieMelden(info), [1], "een postvak zonder mensen gaat naar de eigenaar");
  assert.equal((await call("DELETE", `/api/postvakken/${info}`, { confirm: "iets" })).statusCode, 400);
  ok(await call("DELETE", `/api/postvakken/${info}`, { confirm: "info@huis.test" }));
  for (const [t, c] of [["messages", "user_id"], ["postvakken", "user_id"], ["postvak_leden", "postvak_id"]]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE ${c} = ?`).pluck().get(info), 0, t);
  assert.equal(recipientUser("info@huis.test"), 1, "mail aan dat adres gaat weer naar de eigenaar");
});
