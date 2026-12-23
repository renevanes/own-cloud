import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeMicrosoft, fakePostvak, mailtje } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailkopie-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "vanes.test";
process.env.MAIL_FROM = "rene@vanes.test";

const { ImapFlow } = await import("imapflow");
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { bronnen, forget, stand, tickKopie, isBusy } = await import("../src/mail/kopie.js");
const { kopieCheck } = await import("../src/health.js");

const APP = "11111111-2222-3333-4444-555555555555";
let app: Awaited<ReturnType<typeof buildApp>>, auth: Record<string, string>;
let kpn: Awaited<ReturnType<typeof fakePostvak>>, outlook: typeof kpn, ms: Awaited<ReturnType<typeof fakeMicrosoft>>;
const call = async (method: string, url: string, payload?: unknown) => app.inject({ method: method as "GET", url, payload: payload as never, headers: auth });
const good = async (method: string, url: string, payload?: unknown) => { const r = await call(method, url, payload); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const row = (id: string) => db.prepare("SELECT folder, labels, is_read, is_starred FROM messages WHERE message_id = ?").get(`<${id}@elders.test>`) as { folder: string; labels: string; is_read: number; is_starred: number } | undefined;
const count = () => (db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n;
const nu = async (id: string) => (await good("POST", `/api/mail-kopie/${id}/nu?wait=1`, {})).sources.find((s: { id: string }) => s.id === id);
const start = async (id: string, body: object) => { await good("PATCH", `/api/mail-kopie/${id}`, { on: true, ...body }); return nu(id); };

before(async () => {
  kpn = await fakePostvak("rene@kpnmail.nl", { password: "geheim wachtwoord" });
  outlook = await fakePostvak("rene@outlook.com", { accessToken: "toegang-1", plugins: [] });
  ms = await fakeMicrosoft("toegang-1");
  process.env.MAILKOPIE_TEST_IMAP = kpn.address;
  process.env.MAILKOPIE_TEST_MICROSOFT = ms.url;
  app = await buildApp();
  setPassword("eerste-wachtwoord");
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } });
  auth = { authorization: "Bearer " + r.json().token };
});
after(async () => { await app.close(); await Promise.all([kpn.close(), outlook.close(), ms.close()]); fs.rmSync(tmp, { recursive: true, force: true }); });

let id = "";
test("postvak toevoegen: fout wachtwoord geweigerd, goed wachtwoord geeft de mappen en kopieert nog niets", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/api/mail-kopie" })).statusCode, 401);
  let r = await call("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "fout" });
  assert.equal(r.statusCode, 400); assert.match(r.json().error, /KPN Mail accepteert dit adres of wachtwoord niet/);
  assert.equal((await call("POST", "/api/mail-kopie", { provider: "anders", address: "rene@x.nl", password: "p", host: "127.0.0.1" })).statusCode, 400);
  assert.equal((await call("POST", "/api/mail-kopie", { provider: "microsoft", address: "rene@outlook.com", password: "p" })).statusCode, 400);
  r = await call("POST", "/api/mail-kopie", { provider: "kpn", address: "Rene@kpnmail.nl", password: "geheim wachtwoord" });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(!r.body.includes("geheim wachtwoord"), "wachtwoord komt niet terug uit de API");
  id = r.json().added;
  assert.deepEqual(r.json().sources[0].folders, ["INBOX", "Verzonden", "Familie"], "zonder prullenbak en ongewenste mail");
  assert.equal(r.json().sources[0].on, false);
  tickKopie(); assert.equal(isBusy(id), false);
  assert.equal(count(), 0);
  assert.equal((await call("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim wachtwoord" })).statusCode, 400, "niet dubbel");
});

test("klein beginnen: één map en de laatste 30 dagen, daarna ruimer zonder dubbele mail", async () => {
  let s = await start(id, { days: 30, folder: "INBOX" });
  assert.equal(s.status.error, null); assert.deepEqual(s.status.progress, { done: 1, total: 1 });
  assert.equal(count(), 1); assert.deepEqual(row("i2"), { folder: "inbox", labels: "[]", is_read: 0, is_starred: 0 });
  s = await start(id, { days: 30, folder: "" });
  assert.equal(count(), 2); assert.equal(row("s1")!.folder, "sent");
  s = await start(id, { days: 0, folder: "" });
  assert.equal(s.status.error, null); assert.deepEqual(s.status.progress, { done: 3, total: 3 });
  assert.equal(count(), 4); assert.equal(s.status.imported, 4);
  assert.equal(row("i1")!.is_read, 1);
  assert.deepEqual(row("f1"), { folder: "archive", labels: '["Familie"]', is_read: 1, is_starred: 1 });
  assert.equal(row("t1"), undefined); assert.equal(row("j1"), undefined);
});

test("doorlopend: nieuwe mail, gelezen, en verplaatst naar een map; het andere postvak blijft onaangeroerd", async () => {
  kpn.imap.appendMessage("INBOX", [], new Date(), mailtje("i3", "Net binnen"));
  const c = new ImapFlow({ host: "127.0.0.1", port: kpn.imap.address().port, secure: false, doSTARTTLS: false, auth: { user: "rene@kpnmail.nl", pass: "geheim wachtwoord" }, logger: false } as never);
  await c.connect();
  const lock = await c.getMailboxLock("INBOX"); await c.messageFlagsAdd("2", ["\\Seen"], { uid: true }); lock.release(); await c.logout();
  kpn.imap.appendMessage("Familie", ["\\Seen"], new Date(), mailtje("i1", "Oude inbox")); // verplaatst uit de inbox
  const s = await nu(id);
  assert.equal(s.status.error, null); assert.equal(count(), 5);
  assert.equal(row("i3")!.is_read, 0); assert.equal(row("i2")!.is_read, 1);
  assert.deepEqual([row("i1")!.folder, row("i1")!.labels], ["archive", '["Familie"]']);
  assert.deepEqual(kpn.imap.getMailbox("INBOX").messages.map((m: { flags: string[] }) => m.flags.includes("\\Seen")), [true, true, false], "kopiëren markeert niets als gelezen");
});

test("wachtwoord veranderd bij de aanbieder: pauze en melding, en met het nieuwe wachtwoord weer verder", async () => {
  kpn.imap.users["rene@kpnmail.nl"].password = "nieuw";
  let s = await nu(id);
  assert.match(s.status.error, /accepteert dit adres of wachtwoord niet/);
  assert.ok(stand(id).pauseUntil! > Date.now() + 30 * 60_000);
  tickKopie(); assert.equal(isBusy(id), false);
  assert.equal((await call("PATCH", `/api/mail-kopie/${id}`, { password: "weer fout" })).statusCode, 400);
  s = await start(id, { password: "nieuw" });
  assert.equal(s.status.error, null); assert.equal(stand(id).pauseUntil, null); assert.equal(count(), 5);
});

test("antwoorden die eerder binnen waren dan het eerste bericht komen in één gesprek", async () => {
  await storeRawMessage(Buffer.from(mailtje("g3", "Re: Plan", "In-Reply-To: <g2@elders.test>\r\n")));
  await storeRawMessage(Buffer.from(mailtje("g2", "Re: Plan", "In-Reply-To: <g1@elders.test>\r\nReferences: <g1@elders.test>\r\n")));
  await storeRawMessage(Buffer.from(mailtje("g1", "Plan")));
  const keys = db.prepare("SELECT DISTINCT thread_key FROM messages WHERE message_id LIKE '<g_@elders.test>'").all();
  assert.equal(keys.length, 1);
});

let msId = "";
test("Microsoft: inloggen met een code, zonder wachtwoord, en daarna kopiëren", async () => {
  process.env.MAILKOPIE_TEST_IMAP = outlook.address;
  const url = "/api/mail-kopie/microsoft", address = "rene@outlook.com";
  assert.match((await call("POST", url, { address })).json().error, /app-ID/);
  assert.equal((await call("POST", url, { address, appId: "raar" })).statusCode, 400);
  assert.match((await call("POST", url, { address, appId: "99999999-2222-3333-4444-555555555555" })).json().error, /herkent het app-ID niet/);
  const l = await good("POST", url, { address, appId: APP });
  assert.equal(l.code, "ABCD1234"); assert.ok(!JSON.stringify(l).includes("apparaat-geheim"));
  const wait = () => new Promise((r) => setTimeout(r, 1100));
  await wait(); assert.deepEqual(await good("POST", `${url}/${l.login}`, {}), { waiting: true });
  ms.state.approved = true; await wait();
  const r = await call("POST", `${url}/${l.login}`, {});
  assert.equal(r.statusCode, 200, r.body); assert.ok(!/toegang-1|ververs-/.test(r.body), "geen sleutels naar het scherm");
  msId = r.json().added; assert.equal(r.json().microsoftReady, true);
  assert.equal(bronnen().find((b) => b.id === msId)!.password, undefined);
  for (const i of ["i1", "i2", "i3", "s1", "f1"]) db.prepare("DELETE FROM messages WHERE message_id = ?").run(`<${i}@elders.test>`);
  const s = await start(msId, { days: 0, folder: "" });
  assert.equal(s.status.error, null); assert.equal(s.status.imported, 4);
  // Zonder CONDSTORE: gelezen komt mee, maar wat je hier al las wordt niet weer ongelezen.
  db.prepare("UPDATE messages SET is_read = 1 WHERE message_id = '<i2@elders.test>'").run();
  await nu(msId); assert.equal(row("i2")!.is_read, 1);
});

test("Microsoft: toestemming wordt vernieuwd en bewaard; ingetrokken = opnieuw inloggen", async () => {
  const { saveToken } = await import("../src/mail/kopie.js");
  saveToken(msId, { access: "oud", refresh: ms.state.refresh, expires: 0 });
  assert.equal((await nu(msId)).status.error, null);
  assert.equal(getSetting(`mailkopie_token_${msId}`), "ververs-2");
  ms.state.revoked = true; saveToken(msId, { access: "oud", refresh: "ververs-2", expires: 0 });
  const s = await nu(msId);
  assert.equal(s.status.loginAgain, true); assert.match(s.status.error, /opnieuw inlogt/);
  assert.equal(kopieCheck()!.status, "warn");
  ms.state.revoked = false; ms.state.refresh = "ververs-9";
  const l = await good("POST", "/api/mail-kopie/microsoft", { address: "", source: msId });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await good("POST", `/api/mail-kopie/microsoft/${l.login}`, {})).added, msId);
  assert.equal((await nu(msId)).status.error, null); assert.equal(kopieCheck()!.status, "ok");
});

test("weghalen: de gekopieerde mail blijft, de toegang verdwijnt", async () => {
  const before = count();
  await good("DELETE", `/api/mail-kopie/${msId}`);
  assert.equal(count(), before);
  assert.equal(db.prepare("SELECT 1 FROM settings WHERE key LIKE ?").get(`mailkopie_%_${msId}`), undefined);
  assert.equal(bronnen().length, 1); forget(id); assert.equal(kopieCheck(), null);
});

test("een server in het eigen netwerk wordt geweigerd", async () => {
  delete process.env.MAILKOPIE_TEST_IMAP;
  const { connect, newBron } = await import("../src/mail/kopie.js");
  await assert.rejects(connect(newBron("anders", "a@b.nl", "localhost", "x")), /eigen netwerk/);
});
