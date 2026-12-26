/** Waar inloggen ophoudt: intrekken werkt meteen, een oud adres blijft van dezelfde persoon, en een doorgestuurd verzoek houdt zijn bezoeker. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-inloggrenzen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "grens.test"; process.env.MAIL_FROM = "owner@grens.test"; process.env.ICAL_TOKEN = "kalender-token-eerste";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const users = await import("../src/users.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { ruimOp } = await import("../src/operations.js");
const { draagCloudOver } = await import("../src/eigenaar/index.js");
const { strafpunt, SCAN_PUNTEN, deblokkeer } = await import("../src/security/blokkade.js");
const { startImapServer } = await import("../src/mail/imap/server.js");
const { startSubmissionServer } = await import("../src/mail/submission.js");
const WW = "long-test-password";
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, timId: number, tim: string;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const login = (user: string, ip: string, headers: Record<string, string> = {}) => app.inject({ method: "POST", url: "/api/login", payload: { user, password: "verkeerd-wachtwoord" }, remoteAddress: ip, headers });

before(async () => {
  app = await buildApp(); setPassword(WW); owner = createToken();
  timId = ok(await call("POST", "/api/users", { name: "Tim", localpart: "tim", password: "Tim-password" })).user.id; tim = createToken(users.getUser(timId)!);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een kale verbinding: stuurt regels en geeft terug wat er binnenkomt tot het patroon er staat (of de verbinding sluit). */
const open = new Set<net.Socket>();
async function lijn(poort: number) {
  const s = net.connect(poort, "127.0.0.1"); open.add(s); let buf = "", dicht = false;
  s.on("data", (d) => { buf += d; }); s.on("close", () => { dicht = true; }); s.on("error", () => { dicht = true; });
  const tot = async (p: RegExp) => { for (let i = 0; i < 250; i++) { if (p.test(buf) || dicht) { const r = buf; buf = ""; return r; } await new Promise((r) => setTimeout(r, 20)); } throw new Error(`geen antwoord: ${buf}`); };
  return { tot, zeg: async (r: string, p: RegExp) => { s.write(`${r}\r\n`); return tot(p); } };
}
const appWachtwoord = async () => { const r = ok(await call("POST", "/api/security/credentials", { password: WW, label: "Mail", scopes: ["mail"] })); return { id: r.id as string, plain: Buffer.from(`\0${r.username}\0${r.password}`).toString("base64") }; };

test("een ingetrokken app-wachtwoord sluit ook een mailprogramma dat nog verbonden is", async () => {
  const imap = startImapServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!; await new Promise((r) => imap.once("listening", r));
  const smtp = startSubmissionServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!; await new Promise((r) => setTimeout(r, 100));
  try {
    const een = await appWachtwoord(), i = await lijn((imap.address() as net.AddressInfo).port), s = await lijn(((smtp as any).server.address() as net.AddressInfo).port);
    await i.tot(/\* OK/); assert.match(await i.zeg(`a AUTHENTICATE PLAIN ${een.plain}`, /^a /m), /a OK/); assert.match(await i.zeg("b SELECT INBOX", /^b /m), /b OK/);
    await s.tot(/^220 /m); await s.zeg("EHLO x", /^250 /m); assert.match(await s.zeg(`AUTH PLAIN ${een.plain}`, /^\d{3} /m), /^235/); assert.match(await s.zeg("MAIL FROM:<owner@grens.test>", /^\d{3} /m), /^250/); await s.zeg("RSET", /^250/m);
    ok(await call("DELETE", `/api/security/credentials/${een.id}`));
    assert.doesNotMatch(await i.zeg("c SELECT INBOX", /^c |BYE/m), /c OK/);
    assert.match(await s.zeg("MAIL FROM:<owner@grens.test>", /^\d{3} /m), /^421/);
  } finally { for (const s of open) s.destroy(); imap.close(); smtp.close(); }
});

test("een code of wachtwoord uit een verzoek is niet terug te vinden in de database", async () => {
  const { code } = ok(await call("POST", "/api/meekijken", { delen: ["techniek"], minuten: 60 }));
  const rijen = JSON.stringify(db.prepare("SELECT * FROM api_operations").all()); assert.ok(!rijen.includes(code));
  // Wie de database heeft, mag een wachtwoord niet snel kunnen raden door hetzelfde verzoek na te rekenen.
  const body = { naar: timId, password: WW }; ok(await call("POST", "/api/eigenaar", body, owner, { "idempotency-key": "vraag-0001" }));
  const na = crypto.createHash("sha256").update(JSON.stringify(["POST", "/api/eigenaar", body, null, null])).digest("hex");
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM api_operations").all()).includes(na));
  assert.equal((await call("POST", "/api/eigenaar", body, owner, { "idempotency-key": "vraag-0001" })).headers["idempotency-replayed"], "true");
  ok(await call("POST", "/api/eigenaar", { ...body, naar: 1 }, owner, { "idempotency-key": "vraag-0001" }), 409);
});

test("bewaarde antwoorden verdwijnen na een maand, en die van vóór deze versie na twee dagen", () => {
  const nu = Date.now(), zet = db.prepare("INSERT INTO api_operations (id,user_id,method,url,request_hash,status,created) VALUES (?,1,'POST','/api/x',?,200,?)"), DAG = 864e5;
  zet.run("oud", "a".repeat(64), nu - 3 * DAG); zet.run("oud-vers", "a".repeat(64), nu - DAG); zet.run("nieuw", `h1:${"a".repeat(64)}`, nu - 3 * DAG); zet.run("nieuw-oud", `h1:${"a".repeat(64)}`, nu - 31 * DAG);
  ruimOp(nu);
  assert.deepEqual(db.prepare("SELECT id FROM api_operations WHERE url='/api/x' ORDER BY id").pluck().all(), ["nieuw", "oud-vers"]);
  // Een achterstand gaat in kleine stappen: elke rij moet ook naar de andere servers.
  for (let i = 0; i < 150; i++) zet.run(`rij-${i}`, "a".repeat(64), nu - 3 * DAG);
  assert.equal(ruimOp(nu), 100); assert.equal(ruimOp(nu), 50);
});

test("te vaak een verkeerd wachtwoord geeft voor een onbekende naam hetzelfde antwoord", async () => {
  const laatste = async (naam: string, blok: number) => { let r: any; for (let i = 0; i < 51; i++) r = await login(naam, `198.${blok}.${Math.floor(i / 4)}.7`); return [r.statusCode, r.json().error]; };
  const echt = await laatste("tim", 51), vreemd = await laatste("bestaatniet", 52);
  assert.equal(echt[0], 429); assert.deepEqual(vreemd, echt); deblokkeer();
});

test("een andere server van de cloud geeft de echte bezoeker door; een bezoeker kan dat zelf niet", async () => {
  const gezien: http.IncomingHttpHeaders[] = [];
  const leider = http.createServer((req, res) => { gezien.push(req.headers); req.resume(); res.setHeader("content-type", "application/json"); res.end('{"van":"leider"}'); }); await new Promise<void>((r) => leider.listen(0, "127.0.0.1", r));
  const { leaderApiUrl } = runtime;
  try {
    runtime.enabled = true; runtime.leaderApiUrl = () => `http://127.0.0.1:${(leider.address() as net.AddressInfo).port}`;
    // Zelf zeggen dat je al bent doorgestuurd helpt niet: anders raad je op elke server apart verder.
    for (const kop of [{}, { "x-eigen-proxied": "1" }, { "x-eigen-bezoeker": "203.0.113.1 verzonnen" }]) assert.equal((await login("niemand", "203.0.113.9", kop as Record<string, string>)).json().van, "leider");
    const kop = String(gezien.at(-1)!["x-eigen-bezoeker"]); assert.match(kop, /^203\.0\.113\.9 /);
    // Komt een echt doorgestuurd verzoek hier aan, dan gaat het niet nog eens verder.
    assert.equal((await login("niemand", "192.0.2.50", { "x-eigen-bezoeker": kop })).statusCode, 401);
    runtime.leaderApiUrl = () => null;
    for (let i = 0; i < 2; i++) strafpunt("203.0.113.9", SCAN_PUNTEN);
    assert.equal((await login("niemand", "192.0.2.51", { "x-eigen-bezoeker": kop })).statusCode, 429, "de blokkade geldt voor de bezoeker, niet voor de server ertussen");
    assert.equal((await login("niemand", "192.0.2.51", { "x-eigen-bezoeker": kop.replace("203.0.113.9", "203.0.113.8") })).statusCode, 401);
    assert.equal(db.prepare("SELECT COUNT(*) FROM security_events WHERE ip = '203.0.113.8'").pluck().get(), 0);
  } finally { runtime.enabled = false; runtime.leaderApiUrl = leaderApiUrl; leider.close(); deblokkeer(); }
});

test("na een overdracht blijft een agenda-adres van dezelfde persoon, en ziet de nieuwe eigenaar wie er buiten staat", async () => {
  const uur = Date.now() + 3600e3, van = async (t: string) => new URL(ok(await call("GET", "/api/settings", undefined, t)).icalUrl).pathname;
  ok(await call("POST", "/api/events", { title: "Afspraak van de eerste", start: uur, end: uur + 1 })); ok(await call("POST", "/api/events", { title: "Afspraak van Tim", start: uur, end: uur + 1 }, tim));
  const eerste = await van(owner), vanTim = await van(tim);
  draagCloudOver(timId); assert.equal(users.OWNER_ID, timId);
  for (const [adres, wel, niet] of [[eerste, "van de eerste", "van Tim"], [vanTim, "van Tim", "van de eerste"]]) { const r = await app.inject({ url: adres }); assert.equal(r.statusCode, 200); assert.match(r.body, new RegExp(wel)); assert.doesNotMatch(r.body, new RegExp(niet)); }
  assert.equal(await van(owner), eerste); assert.equal(await van(tim), vanTim);
  for (let i = 0; i < 2; i++) strafpunt("203.0.113.77", SCAN_PUNTEN);
  assert.equal(db.prepare("SELECT user_id FROM security_events WHERE soort = 'geblokkeerd' AND ip = '203.0.113.77'").pluck().get(), timId);
});
