/** Mail en bestanden komen van iedereen, ook van wie kwaad wil. Eén raar bericht mag je cloud nooit ophouden, en niet voor iemand anders doorgaan. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vreemd-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, splitEnvelope, withEnvelope } = await import("../src/mail/inbound.js");
const { leesBericht, onleesbaar } = await import("../src/mail/lezen.js");
const { startSmtpServer, ontvangst } = await import("../src/mail/smtp.js");
const { startImapServer } = await import("../src/mail/imap/server.js");
const { submitRaw } = await import("../src/mail/submission.js");
const { flushSpool, spoolDir } = await import("../src/cluster/service/spool.js");
const { adminProof, verifyAdminProof } = await import("../src/cluster/admin.js");
const { leesApart, grenzen } = await import("../src/documentdraad.js");
const { kaartenIn } = await import("../src/dav.js");
const { ALLEEN_BEELD } = await import("../src/photos/beeld.js");
const { expand } = await import("../src/calendar/recurrence.js");
const { gewoonAdres } = await import("../src/weg.js");
const { isMail } = await import("../web/shared/leesmail.js" as string);
const { Zip } = await import("../web/shared/zip.js" as string);
const { ImapFlow } = await import("imapflow");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
before(async () => { app = await buildApp(); setPassword("vier losse woorden achterelkaar"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let n = 0;
const mail = (koppen: string, tekst: string, soort = "text/plain") => Buffer.from(`From: Kwaad <kwaad@elders.test>\r\nTo: rene@slot.test\r\nSubject: Vreemd ${++n}\r\nMessage-ID: <v${n}@elders.test>\r\nDate: Sat, 26 Dec 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: ${soort}\r\n${koppen}\r\n${tekst}`);
const bezorg = (raw: Buffer) => deliverInbound(withEnvelope(raw, ["rene@slot.test"]), { local: true });
/** Ruim genomen: zonder grens duurden deze berichten tientallen seconden tot uren. */
const vlot = async <T>(wat: string, werk: () => Promise<T> | T, ms = 8000): Promise<T> => { const begin = performance.now(), uit = await werk(), duur = performance.now() - begin; assert.ok(duur < ms, `${wat} duurde ${Math.round(duur)} ms`); return uit; };

test("een bericht dat gemaakt is om te vertragen houdt niets op", async () => {
  const gevallen: [string, Buffer][] = [
    ["veel losse stukjes opmaak", mail("", "<b>x</b>".repeat(250_000) + "einde", "text/html")],
    ["diep in elkaar", mail("", "<div>".repeat(200_000) + "einde", "text/html")],
    ["tabellen in tabellen", mail("", "<table><tr><td>x".repeat(60_000), "text/html")],
    ["afmeldregel vol spaties", mail(`List-Unsubscribe: <${" ".repeat(400_000)}x\r\n`, "x")],
    ["duizenden ontvangers", mail(`Cc: ${Array.from({ length: 20_000 }, (_, i) => `a${i}@elders.test`).join(", ")}\r\n`, "x")],
  ];
  for (const [wat, raw] of gevallen) assert.equal((await vlot(wat, () => bezorg(raw))).length, 1, wat);
  const m = db.prepare("SELECT body_text, body_html FROM messages WHERE subject='Vreemd 1'").get() as { body_text: string; body_html: string };
  assert.match(m.body_text, /x\s*x/); assert.match(m.body_text, /einde/); assert.match(m.body_html, /<b>x<\/b>/);
});

test("gewone opmaak wordt nog steeds nette tekst", async () => {
  const m = await leesBericht(mail("", "<h1>Hallo</h1><p>Eerste &amp; tweede</p><ul><li>punt</li></ul><p><a href=\"https://elders.test/x\">hier</a></p>", "text/html"));
  assert.match(m.text ?? "", /hallo/i); assert.match(m.text ?? "", /Eerste & tweede/); assert.match(m.text ?? "", /hier \[https:\/\/elders\.test\/x\]/);
});

test("een mailprogramma opent ook de map met vreemde berichten", async () => {
  const binnen = `From: ${",".repeat(60_000)}\r\nTo: ${'"'.repeat(60_000)}\r\nCc: A <a@elders.test>, "B, C" <b@elders.test>\r\nSubject: nul\0 erin\r\nMessage-ID: <b1@elders.test>\r\n\r\nhallo`;
  await bezorg(mail("X-Nul: a\0b\r\n", `--g\r\nContent-Type: message/rfc822\r\n\r\n${binnen}\r\n--g\r\nContent-Type: text/plain; name="a\0b.txt"\r\n\r\nx\r\n--g--`, "multipart/mixed; boundary=g"));
  const r = await vraag("POST", "/api/security/credentials", { password: "vier losse woorden achterelkaar", label: "Programma", scopes: ["mail"] }), { username: user, password: pass } = r.json();
  const imap = startImapServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!; await new Promise((k) => imap.once("listening", k));
  const c = new ImapFlow({ host: "127.0.0.1", port: (imap.address() as net.AddressInfo).port, secure: false, doSTARTTLS: false, auth: { user, pass }, logger: false, disableAutoIdle: true } as never);
  try {
    await c.connect(); const slot = await c.getMailboxLock("INBOX");
    try {
      const alles = await vlot("de map lezen", async () => { const uit = []; for await (const m of c.fetch("1:*", { envelope: true, bodyStructure: true })) uit.push(m); return uit; });
      const m = alles.find((x) => x.envelope?.subject === `Vreemd ${n}`); assert.ok(m, "het bericht staat in de map");
      assert.equal(m.bodyStructure?.childNodes?.length, 2);
    } finally { slot.release(); }
    await c.logout();
  } finally { imap.close(); }
});

test("documenten: een vreemd bestand loopt niet vast en stopt na een tijd vanzelf", async () => {
  const schrijf = (naam: string, inhoud: string | Buffer) => { const f = path.join(tmp, naam); fs.writeFileSync(f, inhoud); return f; };
  const lees = (file: string, soort: string, max = 1000) => leesApart({ file, naam: path.basename(file), soort, max });
  await vlot("een pagina zonder eind", () => lees(schrijf("a.html", `<${"a".repeat(1_000_000)}`), "html"));
  await vlot("een mail vol lege regels", () => lees(schrijf("a.eml", `a:\n${"\t\n".repeat(2000)}x`), "eml").catch(() => ""));
  assert.equal(isMail(Buffer.from("From: a@b.c\r\nSubject: hallo\r\n vervolg\r\n\r\ntekst")), true);
  await vlot("herkennen", () => assert.equal(isMail(Buffer.from(`a:\n${"\t\n".repeat(2000)}x`)), false), 1000);
  const gewoon = schrijf("b.txt", "gewone tekst"), was = grenzen.tijd;
  assert.equal(await lees(gewoon, "txt"), "gewone tekst");
  grenzen.tijd = 1; await assert.rejects(lees(schrijf("c.html", "<p>x</p>".repeat(900_000)), "html", 1e7));
  grenzen.tijd = was; assert.equal(await lees(gewoon, "txt"), "gewone tekst"); // de volgende gaat gewoon door
});

test("een ingepakt bestand dat uitgepakt reusachtig is, wordt niet uitgepakt", async () => {
  const klein = zlib.deflateRawSync(Buffer.alloc(200 * 1024 ** 2)), naam = Buffer.from("word/document.xml");
  const kop = Buffer.alloc(30), lijst = Buffer.alloc(46), eind = Buffer.alloc(22), zegt = 1000; // zegt dat het klein is
  kop.writeUInt32LE(0x04034b50, 0); kop.writeUInt16LE(8, 8); kop.writeUInt32LE(klein.length, 18); kop.writeUInt32LE(zegt, 22); kop.writeUInt16LE(naam.length, 26);
  lijst.writeUInt32LE(0x02014b50, 0); lijst.writeUInt16LE(8, 10); lijst.writeUInt32LE(klein.length, 20); lijst.writeUInt32LE(zegt, 24); lijst.writeUInt16LE(naam.length, 28);
  const begin = 30 + naam.length + klein.length;
  eind.writeUInt32LE(0x06054b50, 0); eind.writeUInt16LE(1, 8); eind.writeUInt16LE(1, 10); eind.writeUInt32LE(46 + naam.length, 12); eind.writeUInt32LE(begin, 16);
  const zip = Zip.lees(Buffer.concat([kop, naam, klein, lijst, naam, eind]));
  await assert.rejects(async () => zip.bytes("word/document.xml"), /groot/i);
});

test("een uitnodiging met een onmogelijke herhaling houdt je agenda niet tegen", async () => {
  const start = Date.UTC(2026, 11, 27, 10), keren = (rrule: string) => expand({ id: 1, uid: "x", calendar_id: 1, title: "x", description: null, location: null, start, end: start + 36e5, all_day: 0, tz: "UTC", rrule, exdates: "[]", reminder_min: null }, start, start + 7 * 864e5).length;
  // Nooit: 30 februari. Zonder grens zoekt hij tot het jaar 9999.
  for (const f of ["DAILY", "WEEKLY", "HOURLY;COUNT=3", "SECONDLY;COUNT=3"]) await vlot(f, () => assert.equal(keren(`FREQ=${f};BYMONTH=2;BYMONTHDAY=30`), 0), 2000);
  // Een stap die het gevraagde uur of de minuut altijd overslaat: dat zocht eeuwig. Nu staat de afspraak er één keer.
  for (const r of ["FREQ=HOURLY;INTERVAL=2;BYHOUR=1;COUNT=5", "FREQ=MINUTELY;INTERVAL=2;BYMINUTE=1;COUNT=5", "FREQ=MINUTELY;INTERVAL=150;BYHOUR=3;COUNT=5", "FREQ=SECONDLY;INTERVAL=2;BYSECOND=1;COUNT=5", "onzin"]) assert.equal(keren(r), 1, r);
  assert.deepEqual(["FREQ=DAILY", "FREQ=DAILY;TZID=Bestaat/Niet", "FREQ=HOURLY;INTERVAL=2;BYHOUR=12,14;COUNT=4", "FREQ=WEEKLY;BYDAY=MO,TU"].map(keren), [7, 7, 4, 2]);
});

test("adreskaarten: een kaart zonder eind kost geen tijd", async () => {
  assert.deepEqual([...kaartenIn("BEGIN:VCARD\r\nFN:A\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:B\r\nEND:VCARD\r\n")].length, 2);
  await vlot("kaarten", () => assert.equal([...kaartenIn("BEGIN:VCARD\r\n".repeat(200_000))].length, 0), 3000);
});

test("mail aannemen: een trage of onleesbare afzender houdt de rest niet op", async () => {
  const server = startSmtpServer(); await new Promise((k) => server.server.once("listening", k)); const port = (server.server.address() as net.AddressInfo).port;
  const praat = async (tekst: string, af: boolean) => {
    const s = net.connect(port, "127.0.0.1"); let uit = ""; s.setEncoding("latin1"); s.on("data", (d) => { uit += d; }); s.on("error", () => {});
    const na = async (code: RegExp) => { for (let i = 0; i < 400 && !code.test(uit); i++) await new Promise((k) => setTimeout(k, 20)); assert.match(uit, code); uit = ""; };
    await na(/^220 /m); for (const r of ["HELO x.test", "MAIL FROM:<kwaad@elders.test>", "RCPT TO:<rene@slot.test>"]) { s.write(`${r}\r\n`); await na(/^250 /m); }
    s.write("DATA\r\n"); await na(/^354 /m); s.write(tekst + (af ? "\r\n.\r\n" : "")); return { s, na };
  };
  const was = ontvangst.tijd; ontvangst.tijd = 1500;
  const traag = await Promise.all([1, 2, 3, 4].map(() => praat("Subject: ik ben nog bezig\r\n", false))), weg = Promise.all(traag.map((t) => new Promise((k) => t.s.once("close", k))));
  ontvangst.tijd = was;
  try {
    const goed = await praat("Subject: tussendoor\r\n\r\nhallo", true); await goed.na(/^250 /m); goed.s.destroy();
    const raar = await praat(`Subject: raar\r\n${`X-A: ${"a".repeat(900)}\r\n`.repeat(4000)}\r\nx`, true); await raar.na(/^554 /m); raar.s.destroy(); // voorgoed geweigerd, dus niet eeuwig opnieuw
    await weg; // wie te lang doet over één bericht gaat eruit
  } finally { for (const t of traag) t.s.destroy(); server.close(); }
  assert.equal(db.prepare("SELECT count(*) FROM messages WHERE subject='tussendoor'").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM messages WHERE subject='ik ben nog bezig'").pluck().get(), 0);
});

test("mail via de reserve: één kapot bericht blokkeert de rij niet, en de afzender reist mee", async () => {
  const van = { ip: "203.0.113.9", helo: "x.test", sender: "kwaad@elders.test" }, mee = withEnvelope(mail("", "x"), ["rene@slot.test"], van), los = splitEnvelope(mee);
  assert.deepEqual([los.recipients, los.van], [["rene@slot.test"], van]); assert.match(los.raw.toString(), /^From: Kwaad/);
  // Een server van voor deze versie stuurt die regel niet mee.
  assert.equal(splitEnvelope(withEnvelope(mail("", "x"), ["rene@slot.test"])).van, undefined);
  const cluster = { dataDir: path.join(tmp, "reserve"), raft: { isLeader: () => true } } as never, dir = spoolDir(cluster);
  const zet = (raw: Buffer) => fs.writeFileSync(path.join(dir, `${crypto.createHash("sha256").update(raw).digest("hex")}.eml`), raw);
  const kapot = mail("X-A: " + "a".repeat(3 * 1024 ** 2) + "\r\n", "x"); await assert.rejects(leesBericht(kapot), onleesbaar);
  zet(withEnvelope(kapot, ["rene@slot.test"])); const goed = [mail("", "een"), mail("", "twee"), mail("", "drie")]; for (const g of goed) zet(withEnvelope(g, ["rene@slot.test"]));
  await flushSpool(cluster);
  assert.equal(db.prepare("SELECT count(*) FROM messages WHERE body_text IN ('een','twee','drie')").pluck().get(), 3);
  assert.deepEqual(fs.readdirSync(dir).map((f) => f.replace(/^\w+/, "")), [".eml.onleesbaar"]);
});

test("versturen vanuit een mailprogramma: precies één afzender, en de tekst blijft zoals hij is", async () => {
  const stuur = (koppen: string, tekst = "hallo") => submitRaw(1, "rene@slot.test", ["rene@slot.test"], Buffer.from(`${koppen}\r\nTo: rene@slot.test\r\nSubject: uit ${++n}\r\nMessage-ID: <u${n}@slot.test>\r\n\r\n${tekst}`));
  for (const van of ["From: rene@slot.test, baas@slot.test", "From: rene@slot.test\r\nFrom: baas@slot.test", "From: baas@slot.test"]) await assert.rejects(stuur(van), van);
  const klaar = await stuur("From: Rene <rene@slot.test>\r\nBcc: geheim@slot.test,\r\n nog@slot.test", "Hallo\r\nBcc: dit hoort in de tekst\r\n");
  const tekst = fs.readFileSync(path.join(process.env.DATA_DIR!, db.prepare("SELECT raw_path FROM mail_outbox WHERE id=?").pluck().get(klaar.id) as string), "utf8");
  assert.match(tekst, /Bcc: dit hoort in de tekst/); assert.doesNotMatch(tekst, /geheim@slot|nog@slot/);
});

test("een adres anders geschreven krijgt dezelfde controles", async () => {
  assert.equal(gewoonAdres("/%61pi/%6De?q=%61#x"), "/api/me?q=%61"); assert.equal(gewoonAdres("/api/a%2Fb/%252e%C3%A9"), "/api/a%2Fb/%252e%C3%A9");
  const los = await app.inject({ method: "POST", url: "/%61pi/contacts", payload: {} }); assert.equal(los.statusCode, 401);
  const ik = await vraag("GET", "/%61pi/me"); assert.equal(ik.statusCode, 200); assert.equal(ik.headers["cache-control"], "no-store");
});

test("een bewijs van de console met rare tekens is gewoon ongeldig", () => {
  const sleutel = "ab".repeat(32), goed = adminProof(sleutel, { x: 1 });
  assert.equal(verifyAdminProof(sleutel, { x: 1 }, goed), true);
  for (const mac of ["é".repeat(64), "", undefined, "0".repeat(64)]) assert.equal(verifyAdminProof(sleutel, { x: 1 }, { ts: goed.ts, mac: mac as string }), false);
  assert.equal(verifyAdminProof(sleutel, { x: 1 }, { ts: "x" as never, mac: goed.mac }), false);
});

test("een afspeellijst die zich als film voordoet wordt niet geopend", (t) => {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { return t.skip("ffmpeg ontbreekt"); }
  const f = (naam: string) => path.join(tmp, naam), ff = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...a], { stdio: "ignore" });
  ff("-f", "lavfi", "-i", "testsrc=d=1:s=64x48", f("film.mp4")); fs.writeFileSync(f("lijst.mp4"), "ffconcat version 1.0\nfile film.mp4\n");
  ff(...ALLEEN_BEELD, "-i", f("film.mp4"), "-frames:v", "1", f("goed.jpg")); assert.ok(fs.existsSync(f("goed.jpg")));
  assert.throws(() => ff(...ALLEEN_BEELD, "-i", f("lijst.mp4"), "-frames:v", "1", f("fout.jpg")));
});
