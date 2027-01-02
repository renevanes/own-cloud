/** Wat een cloud van iedereen eist: een tweede inlogstap, korter ingelogd blijven en een einddatum op links; en het overzicht ervan. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eisen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { setLinks } = await import("../src/bestanden/linksaan.js");
const { base32Decode, totpCode } = await import("../src/security/totp.js");

const DAG = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", sanneId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, extra = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const inlog = async () => ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord-1" }, "")).token as string;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord-1" })).user.id; sanne = await inlog();
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("korter ingelogd blijven geldt ook voor wie al was ingelogd, en de strengste groep wint niet van de cloud", async () => {
  ok(await call("GET", "/api/me", undefined, sanne));
  const echt = Date.now; Date.now = () => echt() + 2 * DAG;
  try {
    ok(await call("GET", "/api/me", undefined, sanne));
    zetBeleid("cloud", { "ingelogd-blijven": { stand: "verplicht", waarde: 1 } }); ok(await call("GET", "/api/me", undefined, sanne), 401);
    ok(await call("GET", "/api/me", undefined, await inlog()));
    ok(await call("PUT", "/api/beleid/mij", { id: "ingelogd-blijven", waarde: 30 }, await inlog()), 403);
    zetBeleid("cloud", { "ingelogd-blijven": null }); ok(await call("GET", "/api/me", undefined, sanne));
  } finally { Date.now = echt; }
});

test("een link mag niet langer werken dan de cloud toestaat", async () => {
  setLinks(true); const map = ok(await call("POST", "/api/bestanden/map", { naam: "Offertes" }, sanne)).id;
  zetBeleid("cloud", { "link-einddatum": { stand: "verplicht", waarde: 1 } });
  const d = ok(await call("GET", `/api/bestanden/${map}/delen`, undefined, sanne)); assert.deepEqual([d.dagen, d.hooguit], [1, 1]);
  assert.match(ok(await call("POST", `/api/bestanden/${map}/links`, { dagen: 7, wachtwoord: "" }, sanne), 400).error, /hooguit 1 dag/);
  ok(await call("POST", `/api/bestanden/${map}/links`, { dagen: 1, wachtwoord: "" }, sanne)); ok(await call("POST", `/api/bestanden/${map}/links`, {}, sanne)); // zonder keuze: wat mag
  assert.ok((db.prepare("SELECT MAX(expires) FROM file_links").pluck().get() as number) <= Date.now() + DAG);
  zetBeleid("cloud", { "link-einddatum": null }); ok(await call("POST", `/api/bestanden/${map}/links`, { dagen: 90, wachtwoord: "" }, sanne));
});

test("een tweede stap is verplicht: eerst een week de tijd, dan dicht, en na instellen weer open", async () => {
  ok(await call("PUT", "/api/beleid/mij", { id: "tweede-stap", waarde: false }, sanne), 400);
  ok(await call("PUT", "/api/beleid", { id: "tweede-stap", stand: "vrij" }), 403);
  const me = ok(await call("GET", "/api/me", undefined, sanne)); assert.equal(me.tweedeStap.nu, false); assert.ok(me.tweedeStap.tot > Date.now() + 6 * DAG);
  ok(await call("GET", "/api/calendars", undefined, sanne));
  const ding = ok(await call("GET", "/api/doen", undefined, sanne)).items.find((d: any) => d.id === "veilig:tweestap"); assert.equal(ding.weg, false); assert.match(ding.uitleg, /verplicht/);

  setSetting(`tweede_stap_sinds:${sanneId}`, String(Date.now() - 8 * DAG));
  for (const [m, u] of [["GET", "/api/calendars"], ["GET", "/api/messages"], ["GET", "/api/contacts"], ["POST", "/api/security/credentials"], ["POST", "/api/security/links"], ["GET", "/api/calendars?x=/api/me"], ["GET", "/api/me/../calendars"], ["GET", "/api//calendars"]] as const) {
    const r = await call(m, u, m === "POST" ? { password: "sanne-wachtwoord-1", label: "x", scopes: ["mail"] } : undefined, sanne); assert.ok([403, 404].includes(r.statusCode), `${u} ${r.statusCode}`);
  }
  assert.equal(ok(await call("GET", "/api/calendars", undefined, sanne), 403).tweedeStap, true);
  assert.equal((await app.inject({ method: "PROPFIND" as never, url: "/dav/", headers: { authorization: `Bearer ${sanne}` } })).statusCode, 401);
  sanne = await inlog(); ok(await call("GET", "/api/calendars", undefined, sanne), 403); // opnieuw inloggen helpt niet
  let i = ok(await call("GET", "/api/security/iedereen")); assert.equal(i.eis, true); assert.deepEqual(i.mensen.map((m: any) => [m.naam, m.tweedeStap, m.moet, m.dicht]).find((m: any) => m[0] === "Sanne"), ["Sanne", false, true, true]);
  ok(await call("GET", "/api/security/iedereen", undefined, sanne), 403);

  const { secret } = ok(await call("POST", "/api/security/mfa/enrol", { password: "sanne-wachtwoord-1" }, sanne)); const bevestigd = ok(await call("POST", "/api/security/mfa/confirm", { code: totpCode(base32Decode(secret)) }, sanne)); sanne = bevestigd.token;
  ok(await call("GET", "/api/calendars", undefined, sanne)); assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).tweedeStap, undefined); assert.equal(getSetting(`tweede_stap_sinds:${sanneId}`), "");
  assert.match(ok(await call("POST", "/api/security/mfa/disable", { password: "sanne-wachtwoord-1", code: totpCode(base32Decode(secret), Date.now() + 30_000) }, sanne), 403).error, /verplicht/);
  const nieuw = ok(await call("POST", "/api/security/mfa/recovery", { password: "sanne-wachtwoord-1", code: bevestigd.recoveryCodes[0] }, sanne)); assert.equal(nieuw.recoveryCodes.length, 10); assert.ok(ok(await call("GET", "/api/security/log", undefined, sanne)).regels.some((r: any) => r.soort === "herstelcodes"));
  ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord-1", code: bevestigd.recoveryCodes[1] }, ""), 401);
  i = ok(await call("GET", "/api/security/iedereen")); assert.equal(i.zonder, 1); // de eigenaar zelf nog
  assert.equal(ok(await call("GET", "/api/security", undefined, sanne)).mfaNodig, true);
});

test("wie alleen met een bedrijfsaccount inlogt dat zelf een tweede stap vraagt, hoeft niets meer", async () => {
  const id = ok(await call("POST", "/api/users", { name: "Tim", localpart: "tim", invite: true })).user.id;
  db.prepare("UPDATE users SET status='active' WHERE id=?").run(id);
  db.prepare("INSERT INTO inlog_aanbieders (id, soort, naam, adres, issuer, client_id, geheim, domein, tweestap, created) VALUES ('a','ander','A','https://a.test','https://a.test','c','g','',1,1)").run();
  const kolommen = db.prepare("SELECT name FROM pragma_table_info('inlog_koppelingen')").pluck().all() as string[];
  db.prepare(`INSERT INTO inlog_koppelingen (${kolommen.join(",")}) VALUES (${kolommen.map(() => "?").join(",")})`).run(...kolommen.map((k) => ({ user_id: id, aanbieder_id: "a" } as Record<string, unknown>)[k] ?? "1"));
  const tim = async () => ok(await call("GET", "/api/security/iedereen")).mensen.find((m: any) => m.naam === "Tim").tweedeStap;
  assert.equal(await tim(), true); db.prepare("UPDATE inlog_aanbieders SET tweestap = 0").run(); assert.equal(await tim(), false);
});
