/** Beveiligingslogboek, bericht bij een nieuw apparaat, aanvallers buitensluiten en de Veiligheidscheck. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "veiligheid-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { apparaat, noteer, regels, MAX_FAILED } = await import("../src/security/logboek.js");
const { deblokkeer, geblokkeerd, isScan, PER_MINUUT, strafpunt, teDruk } = await import("../src/security/blokkade.js");
const { perBezoeker } = await import("../src/security/verbindingen.js");
const { teMakkelijk } = await import("../src/security/wachtwoord.js");

const PW = "vier losse woorden achterelkaar";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = (method: string, url: string, o: { ip?: string; ua?: string; payload?: unknown; token?: string } = {}) => app.inject({ method: method as "GET", url, payload: o.payload as never,
  headers: { "x-forwarded-for": o.ip ?? "198.51.100.1", "user-agent": o.ua ?? CHROME, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) }, remoteAddress: "127.0.0.1" });
const login = (password: string, ip: string, ua = CHROME) => vraag("POST", "/api/login", { ip, ua, payload: { password } });
const berichten = () => db.prepare("SELECT subject FROM messages ORDER BY id").pluck().all() as string[];
const wacht = async (n: number) => { for (let i = 0; i < 100 && berichten().length < n; i++) await new Promise((r) => setTimeout(r, 20)); return berichten(); };

before(async () => { app = await buildApp(); setPassword(PW); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een nieuw apparaat of een nieuwe plek geeft een bericht, het eerste en een bekend apparaat niet", async () => {
  token = (await login(PW, "198.51.100.1")).json().token;
  assert.equal((await login(PW, "198.51.77.9")).statusCode, 200); // zelfde netwerk, ander adres
  assert.deepEqual(regels(1).map((r) => r.soort), ["login", "login"]);
  assert.equal((await login(PW, "198.51.100.1", FIREFOX)).statusCode, 200);
  assert.deepEqual(await wacht(1), ["Nieuw apparaat ingelogd: Firefox op Linux"]);
  // En één melding op je toestellen, dringend en ook in stille uren.
  assert.deepEqual(db.prepare("SELECT soort, titel, link, telefoon, computer FROM meldingen").all(), [{ soort: "veilig.nieuw", titel: "Nieuw apparaat ingelogd: Firefox op Linux", link: "instellingen/veiligheid", telefoon: 1, computer: 1 }]);
  assert.equal((await login(PW, "203.0.113.5")).statusCode, 200);
  assert.equal((await wacht(2))[1], "Ingelogd vanaf een nieuwe plek: Chrome op Windows");
  assert.equal((await login(PW, "203.0.113.5")).statusCode, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(berichten().length, 2);
});

test("wie blijft raden komt er niet meer in; wie al is ingelogd merkt niets", async () => {
  const ip = "192.0.2.10";
  for (let i = 0; i < 5; i++) assert.equal((await login(`fout-${i}`, ip)).statusCode, 401);
  assert.equal(geblokkeerd(ip), false);
  for (let i = 0; i < 15; i++) strafpunt(ip, 1, `anders-${i}`);
  assert.equal(geblokkeerd(ip), true);
  assert.equal((await vraag("GET", "/", { ip })).statusCode, 429);
  assert.equal((await login(PW, ip)).statusCode, 429, "ook het goede wachtwoord werkt dan niet");
  assert.equal((await vraag("GET", "/api/me", { ip, token })).statusCode, 200);
  assert.equal((await vraag("GET", "/", { ip: "192.0.2.11" })).statusCode, 200, "een ander adres heeft er geen last van");
  const log = (await vraag("GET", "/api/security/log", { token })).json().regels;
  assert.equal(log.find((r: { soort: string }) => r.soort === "geblokkeerd").ip, ip);
  assert.equal(log.find((r: { soort: string }) => r.soort === "mislukt").aantal, 5);
  assert.ok(!JSON.stringify(log).includes("fout-1"), "geprobeerde wachtwoorden staan nergens");
  const check = (await vraag("GET", "/api/security/check", { token })).json();
  assert.deepEqual(check.geblokkeerd.map((b: { ip: string }) => b.ip), [ip]);
  assert.equal((await vraag("POST", "/api/security/deblokkeer", { ip, payload: {} })).statusCode, 429);
  assert.equal((await vraag("POST", "/api/security/deblokkeer", { payload: {}, token })).statusCode, 200);
  assert.equal(geblokkeerd(ip), false);
});

test("hetzelfde foute wachtwoord telt één keer, je eigen netwerk nooit, en een blokkade loopt af", () => {
  const nu = Date.now();
  for (let i = 0; i < 50; i++) strafpunt("192.0.2.20", 1, "oud wachtwoord", nu);
  assert.equal(geblokkeerd("192.0.2.20", nu), false);
  for (let i = 0; i < 50; i++) strafpunt("192.168.1.5", 1, undefined, nu);
  assert.equal(geblokkeerd("192.168.1.5", nu), false);
  for (let i = 0; i < 15; i++) strafpunt("192.0.2.21", 1, undefined, nu);
  assert.equal(geblokkeerd("192.0.2.21", nu + 59 * 60_000), true);
  assert.equal(geblokkeerd("192.0.2.21", nu + 61 * 60_000), false);
  for (let i = 0; i < 15; i++) strafpunt("192.0.2.21", 1, undefined, nu + 61 * 60_000);
  assert.equal(geblokkeerd("192.0.2.21", nu + 4 * 3600e3), true, "de tweede keer langer");
  deblokkeer();
});

test("zoeken naar bekende lekken blokkeert, gewone adressen en eigen bestanden niet", async () => {
  for (const u of ["/.env", "/wp-login.php", "/.git/config", "/cgi-bin/x", "/index.php?a=1"]) assert.equal(isScan(u), true, u);
  for (const u of ["/", "/app.js", "/.well-known/caldav", "/.well-known/acme-challenge/x.y", "/dav/bestanden/1/site/index.php", "/d/abc/x.sql", "/api/bestanden/1", "/healthz", "/features/mail.js", "/manifest.webmanifest"]) assert.equal(isScan(u), false, u);
  const ip = "192.0.2.30";
  assert.equal((await vraag("GET", "/.env", { ip })).statusCode, 404);
  assert.equal((await vraag("GET", "/", { ip })).statusCode, 200);
  await vraag("GET", "/wp-login.php", { ip });
  assert.equal((await vraag("GET", "/", { ip })).statusCode, 429);
  deblokkeer();
});

test("één bezoeker kan je cloud niet bezet houden met verzoeken of verbindingen", async () => {
  const ip = "192.0.2.50", nu = Date.now();
  for (let i = 0; i < PER_MINUUT; i++) assert.equal(teDruk(ip, nu), false);
  assert.equal(teDruk(ip, nu), true);
  assert.equal((await vraag("GET", "/", { ip })).statusCode, 429);
  assert.equal((await vraag("GET", "/api/me", { ip, token })).statusCode, 200, "ingelogd werkt door");
  assert.equal(teDruk(ip, nu + 61_000), false);

  const past = perBezoeker(2), a = {};
  assert.deepEqual([past.erbij(a, "192.0.2.51"), past.erbij({}, "192.0.2.51"), past.erbij({}, "192.0.2.51"), past.erbij({}, "192.0.2.52")], [true, true, false, true]);
  past.dicht(a); past.dicht(a);
  assert.deepEqual([past.erbij({}, "192.0.2.51"), past.erbij({}, "192.0.2.51")], [true, false]);
});

test("een onbekende naam geeft hetzelfde antwoord als een fout wachtwoord", async () => {
  const a = await vraag("POST", "/api/login", { ip: "192.0.2.40", payload: { user: "bestaatniet", password: "x" } });
  const b = await vraag("POST", "/api/login", { ip: "192.0.2.41", payload: { user: "rene", password: "x" } });
  assert.equal(a.statusCode, 401); assert.equal(a.body, b.body);
});

test("te makkelijke wachtwoorden worden bij het kiezen geweigerd", () => {
  for (const w of ["wachtwoord123", "Welkom2026!!", "P@ssw0rd1234", "aaaaaaaaaaaa", "123456789012", "qwertyuiopas", "Amsterdam2026", "abcabcabcabc"]) assert.equal(teMakkelijk(w), true, w);
  for (const w of [PW, "een-heel-lang-wachtwoord", "browser-test-password", "sanne-password", "kX9#mQ2$vL7p", "testfiets klimop raam"]) assert.equal(teMakkelijk(w), false, w);
  assert.throws(() => setPassword("wachtwoord123"), /te makkelijk/);
});

test("Veiligheidscheck: tweede stap, wachtwoordwijziging en overal uitloggen", async () => {
  const c = (await vraag("GET", "/api/security/check", { token })).json().punten as { id: string; status: string }[];
  assert.equal(c.find((p) => p.id === "tweestap")!.status, "warn");
  assert.equal(c.find((p) => p.id === "nieuw")!.status, "warn");
  assert.equal(c.find((p) => p.id === "mailuit")!.status, "ok");
  assert.equal((await vraag("GET", "/api/security/check")).statusCode, 401);
  assert.equal((await vraag("POST", "/api/security/deblokkeer", { payload: {} })).statusCode, 401);
  const oud = token;
  token = (await vraag("POST", "/api/security/sessions/revoke-others", { token, payload: {} })).json().token;
  assert.equal((await vraag("GET", "/api/me", { token: oud })).statusCode, 401);
  assert.ok(regels(1).some((r) => r.soort === "uitgelogd"));
});

test("het logboek blijft klein en een aanvaller duwt je eigen regels er niet uit", () => {
  const eerst = regels(1, 1000).filter((r) => r.soort !== "mislukt").length;
  for (let i = 0; i < MAX_FAILED + 50; i++) noteer(1, "mislukt", { ip: `192.0.2.${i}` }, Date.now() + i);
  const na = regels(1, 1000);
  assert.equal(na.filter((r) => r.soort === "mislukt").length, MAX_FAILED);
  assert.equal(na.filter((r) => r.soort !== "mislukt").length, eerst);
});

test("beveiligingskoppen, en namen van apparaten", async () => {
  const h = (await vraag("GET", "/")).headers;
  assert.equal(h["cross-origin-opener-policy"], "same-origin");
  assert.match(String(h["permissions-policy"]), /camera=\(\), microphone=\(self\), geolocation=\(self\)/);
  assert.equal(apparaat(CHROME), "Chrome op Windows"); assert.equal(apparaat(`Passkey · ${FIREFOX}`), "Firefox op Linux"); assert.equal(apparaat(undefined), "Onbekend apparaat");
  assert.equal(apparaat("Eigen Cloud <script>"), "Eigen Cloud script");
});
