import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak, mailtje } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailstart-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "vanes.test";
process.env.MAIL_FROM = "rene@vanes.test";
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { bronnen } = await import("../src/mail/kopie.js");
const { zoek, zoekAanbieder } = await import("../src/mail/zoekserver.js");
const { net } = await import("../src/health.js");
const { processTakeout, newProgress } = await import("../src/import/takeout.js");
const { ZipArchive } = await import("archiver");
const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;

let app: Awaited<ReturnType<typeof buildApp>>, auth: Record<string, string>, kpn: Awaited<ReturnType<typeof fakePostvak>>;
const call = (method: string, url: string, payload?: unknown, headers = auth) => app.inject({ method: method as "GET", url, payload: payload as never, headers });
const good = async (method: string, url: string, payload?: unknown) => { const r = await call(method, url, payload); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const row = (id: string) => db.prepare("SELECT user_id, folder, labels, is_read FROM messages WHERE message_id = ?").get(`<${id}@elders.test>`) as { user_id: number; folder: string; labels: string; is_read: number } | undefined;

before(async () => {
  net.resolver = { resolveMx: async () => [], resolveTxt: async () => [], resolve4: async () => [], reverse: async () => [] } as unknown as typeof net.resolver;
  kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim" }); process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  app = await buildApp(); setPassword("eerste-wachtwoord");
  auth = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } })).json().token };
});
after(async () => { await app.close(); await kpn.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("aanbieder herkennen: aan het domein, het MX-record, of een server die echt antwoordt", async () => {
  const gevraagd: string[] = [];
  const mx: Record<string, string[]> = { "bedrijf.nl": ["bedrijf-nl.mail.protection.outlook.com"], "dane.nl": ["dane-nl.o-v1.mx.microsoft"], "google.nl": ["ASPMX.L.GOOGLE.COM."], "namaak.nl": ["evilgoogle.com"], "stil.nl": ["mail.protonmail.ch"], "hoster.nl": ["mx1.hosting.example"] };
  zoek.mx = async (d) => mx[d] ?? []; zoek.srv = async () => []; zoek.answers = async (h) => { gevraagd.push(h); return h === "imap.hosting.example"; };
  const wie = (a: string) => zoekAanbieder(a);
  assert.deepEqual(await wie("jij@hotmail.nl"), { provider: "microsoft", ownDomain: false });
  assert.deepEqual(await wie("jij@gmail.com"), { provider: "gmail", ownDomain: false });
  assert.deepEqual(await wie("jij@proton.me"), { file: "Proton", ownDomain: false });
  assert.deepEqual(gevraagd, [], "bekende domeinen worden niet afgetast");
  assert.deepEqual(await wie("jij@bedrijf.nl"), { provider: "microsoft", ownDomain: true });
  assert.deepEqual(await wie("jij@dane.nl"), { provider: "microsoft", ownDomain: true });
  assert.deepEqual(await wie("jij@google.nl"), { provider: "gmail", ownDomain: true });
  assert.deepEqual(await wie("jij@stil.nl"), { file: "Proton", ownDomain: true });
  assert.deepEqual(await wie("jij@namaak.nl"), { provider: "anders", host: undefined, ownDomain: true });
  assert.deepEqual(await wie("jij@hoster.nl"), { provider: "anders", host: "imap.hosting.example", ownDomain: true });
  zoek.srv = async () => { throw new Error("ENOTFOUND"); }; zoek.mx = zoek.srv;
  assert.equal((await wie("jij@weg.nl") as { host?: string }).host, undefined);
  assert.equal((await call("POST", "/api/mail-start/zoek", { address: "geen adres" })).statusCode, 400);
  assert.equal((await call("POST", "/api/mail-start/zoek", { address: "a@b.nl" }, {})).statusCode, 401);
});

let id = "";
test("één keer ophalen: alles komt binnen, daarna stopt het en is het wachtwoord weg", async () => {
  assert.equal((await good("GET", "/api/mail-start")).empty, true);
  id = (await good("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added;
  await good("PATCH", `/api/mail-kopie/${id}`, { on: true, days: 0, folder: "", once: true });
  for (let i = 0; i < 50 && bronnen()[0].on; i++) await new Promise((r) => setTimeout(r, 100));
  const b = bronnen()[0]; assert.equal(b.on, false); assert.equal(b.password, undefined);
  const s = await good("GET", "/api/mail-start"); assert.equal(s.empty, false); assert.ok(s.sources[0].finished); assert.equal(s.sources[0].imported, 4); assert.ok(!JSON.stringify(s).includes("geheim"));
  kpn.imap.appendMessage("INBOX", [], new Date(), mailtje("later", "Na afloop"));
  const nee = await call("PATCH", `/api/mail-kopie/${id}`, { on: true }); assert.equal(nee.statusCode, 400); assert.match(nee.json().error, /wachtwoord/);
  assert.equal(row("later"), undefined);
  // Met het wachtwoord erbij kan het gewoon weer, nu doorlopend.
  await good("PATCH", `/api/mail-kopie/${id}`, { on: true, once: false, password: "geheim" });
  await good("POST", `/api/mail-kopie/${id}/nu?wait=1`, {});
  assert.ok(row("later")); assert.equal(bronnen()[0].on, true); assert.equal((await good("GET", "/api/mail-start")).sources[0].finished, null);
});

test("verhuisplan: afvinken, weghalen, en opgeruimd als het postvak weg is", async () => {
  let s = await good("PUT", `/api/mail-start/plan/${id}`, { done: ["adressen", "adressen"] });
  assert.deepEqual(s.sources[0].plan, ["adressen"]); assert.equal(s.sources[0].ownDomain, false);
  assert.equal((await call("PUT", `/api/mail-start/plan/${id}`, { done: ["iets"] })).statusCode, 400);
  assert.equal((await call("PUT", "/api/mail-start/plan/bestaatniet", { done: [] })).statusCode, 404);
  assert.deepEqual(await good("GET", "/api/mail-start/bereik"), { in: false, out: false });
  s = await good("DELETE", `/api/mail-start/plan/${id}`); assert.equal(s.sources[0].plan, null);
});

test("voor een gezinslid: het postvak is alleen van die persoon, en de koppeling van de eigenaar blijft van hem", async () => {
  const u = await good("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord", invite: false }), wie = (u.user ?? u).id ?? (db.prepare("SELECT id FROM users WHERE localpart = 'sanne'").pluck().get() as number);
  await good("DELETE", `/api/mail-kopie/${id}`); db.prepare("DELETE FROM messages").run();
  id = (await good("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added;
  await good("PATCH", `/api/mail-kopie/${id}`, { on: true, days: 0, folder: "", apart: true, members: [wie] }); await good("POST", `/api/mail-kopie/${id}/nu?wait=1`, {});
  const vak = bronnen()[0].postvak!; assert.equal(row("i2")!.user_id, vak);
  assert.deepEqual(db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ?").pluck().all(vak), [wie]);
  const sanne = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-wachtwoord" } })).json().token };
  const r = await call("GET", "/api/mail-start", undefined, sanne); assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().owner, false); assert.equal(r.json().empty, false); assert.deepEqual(r.json().sources, []); assert.ok(r.json().providers);
  assert.equal((await call("POST", "/api/mail-start/zoek", { address: "a@b.nl" }, sanne)).statusCode, 200);
  assert.equal((await call("PUT", `/api/mail-start/plan/${id}`, { done: [] }, sanne)).statusCode, 404);
  assert.equal((await call("GET", "/api/gmail", undefined, sanne)).statusCode, 403);
  assert.deepEqual((await call("GET", "/api/mail-kopie", undefined, sanne)).json().sources, []);
});

test("een lid haalt zelf oude mail op, alleen in het eigen postvak", async () => {
  const wie = db.prepare("SELECT id FROM users WHERE localpart = 'sanne'").pluck().get() as number;
  const sanne = { authorization: "Bearer " + (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-wachtwoord" } })).json().token };
  const eigen = await fakePostvak("sanne@kpnmail.nl", { password: "sanne-geheim" }), was = process.env.MAILKOPIE_TEST_IMAP;
  process.env.MAILKOPIE_TEST_IMAP = eigen.address;
  try {
    const added = (await call("POST", "/api/mail-kopie", { provider: "kpn", address: "sanne@kpnmail.nl", password: "sanne-geheim" }, sanne)).json().added as string;
    assert.equal((await call("PATCH", `/api/mail-kopie/${added}`, { on: true, days: 0, folder: "", apart: true }, sanne)).statusCode, 403);
    assert.equal((await call("PATCH", `/api/mail-kopie/${id}`, { on: false }, sanne)).statusCode, 404, "niet het postvak van de eigenaar");
    await call("PATCH", `/api/mail-kopie/${added}`, { on: true, days: 0, folder: "" }, sanne);
    const nu = await call("POST", `/api/mail-kopie/${added}/nu?wait=1`, {}, sanne); assert.equal(nu.statusCode, 200, nu.body);
    const hier = db.prepare("SELECT user_id FROM messages WHERE message_id = ? AND user_id = ?").get("<i2@elders.test>", wie) as { user_id: number } | undefined;
    assert.equal(hier?.user_id, wie); assert.equal(db.prepare("SELECT 1 FROM messages WHERE message_id = ? AND user_id = 1").get("<i2@elders.test>"), undefined, "niet bij de eigenaar");
    assert.deepEqual((await call("GET", "/api/mail-kopie", undefined, auth)).json().sources.map((s: { address: string }) => s.address), ["rene@kpnmail.nl"]);
    const start = await call("GET", "/api/mail-start", undefined, sanne); assert.equal(start.json().sources[0].address, "sanne@kpnmail.nl");
    await call("DELETE", `/api/mail-kopie/${added}`, undefined, sanne);
  } finally { process.env.MAILKOPIE_TEST_IMAP = was; await eigen.close(); }
});

test("een tweede Gmail: labels en mappen zoals in Gmail, één label kan ook, en niet dubbel met de Gmail-koppeling", async () => {
  const g = hoodiecrow({ plugins: ["ID", "SPECIAL-USE", "X-GM-EXT-1", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"], users: { "werk@gmail.com": { password: "abcdefghijklmnop" } },
    storage: { INBOX: {}, "": { separator: "/", folders: { Klanten: { messages: [{ raw: mailtje("g2", "Klant") }] }, "[Gmail]": { flags: ["\\Noselect"], folders: { "All Mail": { "special-use": "\\All", messages: [
      { raw: mailtje("g1", "In de inbox"), "X-GM-LABELS": ["\\Inbox"] }, { raw: mailtje("g2", "Klant"), flags: ["\\Seen"], "X-GM-LABELS": ["Klanten"] }, { raw: mailtje("g3", "Verstuurd"), "X-GM-LABELS": ["\\Sent"] }] }, Trash: { "special-use": "\\Trash" } } } } } } });
  await new Promise<void>((r) => g.listen(0, "127.0.0.1", () => r())); const was = process.env.MAILKOPIE_TEST_IMAP; process.env.MAILKOPIE_TEST_IMAP = `127.0.0.1:${g.address().port}`;
  try {
    setSetting("gmail_mode", "naast"); setSetting("gmail_address", "werk@gmail.com");
    assert.match((await call("POST", "/api/mail-kopie", { provider: "gmail", address: "werk@gmail.com", password: "abcd efgh ijkl mnop" })).json().error, /al gekoppeld/);
    setSetting("gmail_mode", "uit");
    const d = await good("POST", "/api/mail-kopie", { provider: "gmail", address: "werk@gmail.com", password: "abcd efgh ijkl mnop" }), s = d.sources.find((x: { id: string }) => x.id === d.added);
    assert.deepEqual(s.folders, ["INBOX", "Klanten"]);
    await good("PATCH", `/api/mail-kopie/${d.added}`, { on: true, days: 0, folder: "Klanten" }); let r = (await good("POST", `/api/mail-kopie/${d.added}/nu?wait=1`, {})).sources.find((x: { id: string }) => x.id === d.added);
    assert.equal(r.status.error, null); assert.deepEqual([row("g1"), row("g2")!.folder, row("g2")!.labels], [undefined, "archive", '["Klanten"]']);
    await good("PATCH", `/api/mail-kopie/${d.added}`, { on: true, folder: "" }); r = (await good("POST", `/api/mail-kopie/${d.added}/nu?wait=1`, {})).sources.find((x: { id: string }) => x.id === d.added);
    assert.equal(r.status.error, null); assert.equal(row("g1")!.folder, "inbox"); assert.equal(row("g3")!.folder, "sent"); assert.equal(r.status.imported, 3);
  } finally { process.env.MAILKOPIE_TEST_IMAP = was; await new Promise((r) => g.close(r)); }
});

test("bestanden van Apple Mail, Thunderbird, Proton en losse berichten komen in de juiste map", async () => {
  const zip = new ZipArchive(), mbox = (...m: string[]) => Buffer.from(m.map((x) => `From piet@voorbeeld.nl Mon Jan  1 10:00:00 2024\r\n${x}\r\n`).join(""));
  zip.append(mbox(mailtje("a1", "Apple")), { name: "Vakantie.mbox/mbox" }); zip.append(Buffer.from("x"), { name: "Vakantie.mbox/table_of_contents" });
  zip.append(mbox(mailtje("t-in", "Inbox"), mailtje("t-in2", "Inbox 2")), { name: "Mail/server/Inbox" }); zip.append(mbox(mailtje("t-uit", "Uit")), { name: "Mail/server/Sent" }); zip.append(Buffer.from("rommel"), { name: "Mail/server/Inbox.msf" });
  zip.append(Buffer.from(mailtje("p1", "Proton")), { name: "jij@proton.me/mail_20261223_101010/abc.eml" }); zip.append(Buffer.from("{}"), { name: "jij@proton.me/mail_20261223_101010/abc.metadata.json" });
  zip.append(Buffer.from(mailtje("e1", "Los in map")), { name: "Belasting/bericht.eml" });
  const file = path.join(tmp, "mail.zip"), eml = path.join(tmp, "x.eml"); await new Promise<void>((r) => { zip.pipe(fs.createWriteStream(file)).on("close", () => r()); void zip.finalize(); }); fs.writeFileSync(eml, mailtje("los", "Los bericht"));
  const p = newProgress(); await processTakeout([{ path: file, name: "mail.zip" }, { path: eml, name: "x.eml" }], tmp, p, () => {});
  const waar = (x: string) => [row(x)?.folder, JSON.parse(row(x)?.labels ?? "[]")];
  assert.deepEqual(waar("a1"), ["archive", ["Vakantie"]]); assert.deepEqual(waar("t-in2"), ["inbox", []]); assert.deepEqual(waar("t-uit"), ["sent", []]);
  assert.deepEqual(waar("p1"), ["archive", []]); assert.deepEqual(waar("e1"), ["archive", ["Belasting"]]); assert.deepEqual(waar("los"), ["inbox", []]);
  assert.equal(p.mail.failed, 0); assert.equal(p.mail.added, 7);
});
