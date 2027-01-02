/** Inloggen met een bedrijfsaccount, inloggen bij andere programma's met de cloud, en veel mensen tegelijk toevoegen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeOidc, type FakeOidc } from "./helpers/fake-oidc.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bedrijfslogin-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { vergeet } = await import("../src/inloggen/oidc.js");
const { zekerAdres } = await import("../src/inloggen/bedrijf.js");

let app: Awaited<ReturnType<typeof buildApp>>, idp: FakeOidc, owner = "", id = "", sanneId = 0, timId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, extra = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const koek = (r: any) => { const c = r.cookies.find((x: any) => x.name === "bedrijf"); return { cookie: `bedrijf=${c.value}` }; };
/** Helemaal tot en met het antwoord van de cloud. */
async function log(claims: object, o: { begin?: any; state?: string } = {}) {
  idp.claims = claims as never;
  const b = o.begin ?? await call("POST", `/api/login/bedrijf/${id}/begin`, {}, ""), { code, state } = idp.log(ok(b).url);
  return call("POST", "/api/login/bedrijf", { code, state: o.state ?? state }, "", koek(b));
}
const wieIs = async (r: any) => ok(await call("GET", "/api/me", undefined, ok(r).token)).user.name;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken(); lokaalVoorTests(true); idp = await fakeOidc();
});
after(async () => { lokaalVoorTests(false); await idp.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("veel mensen tegelijk: eerst nakijken, en alles of niets", async () => {
  const mensen = [{ name: "Sanne", localpart: "sanne", bedrijf: "Sanne@Bedrijf.test" }, { name: "Tim", localpart: "tim@zaak.test" }, { name: "Dubbel", localpart: "TIM" }, { name: "", localpart: "x" }];
  const p = ok(await call("POST", "/api/users/veel", { mensen, proef: true })); assert.deepEqual(p.rijen.map((r: any) => !!r.fout), [false, false, true, true]);
  assert.equal((await call("POST", "/api/users/veel", { mensen })).statusCode, 400); assert.equal(db.prepare("SELECT COUNT(*) FROM users WHERE localpart IS NOT NULL AND id > 1").pluck().get(), 0);
  const k = ok(await call("POST", "/api/users/veel", { mensen: mensen.slice(0, 2) })).mensen; [sanneId, timId] = k.map((m: any) => m.id);
  assert.deepEqual(k.map((m: any) => m.address), ["sanne@zaak.test", "tim@zaak.test"]); assert.match(k[0].inviteUrl, /uitnodiging=/);
  assert.equal(ok(await call("POST", "/api/users/veel", { mensen: [{ name: "S", localpart: "s", bedrijf: "sanne@bedrijf.test" }], proef: true })).rijen[0].fout, "sanne@bedrijf.test staat al bij iemand anders");
  const code = new URL(k[1].inviteUrl).searchParams.get("uitnodiging"); ok(await call("POST", `/api/invite/${code}`, { password: "Tim-wachtwoord-1" }, ""));
  assert.equal((await call("POST", "/api/users/veel", { mensen }, ok(await call("POST", "/api/login", { user: "tim", password: "Tim-wachtwoord-1" }, "")).token)).statusCode, 403);
});

test("veel mensen tegelijk, meteen met groep, rol en ruimte", async () => {
  const groep = ok(await call("POST", "/api/groepen", { naam: "Verkoop, Noord", soort: "team", leden: [{ id: timId, beheer: true }] })), kantoor = ok(await call("POST", "/api/groepen", { naam: "Kantoor", soort: "team", leden: [{ id: timId }] }));
  const id = (r: any, naam: string) => r.groepen.find((g: any) => g.naam === naam).id, tel = () => db.prepare("SELECT COUNT(*) FROM users").pluck().get(), was = tel();
  const mis = [{ groepen: "Bestaat niet" }, { rol: "baas" }, { ruimte: "veel" }, { ruimte: "0" }].map((m, i) => ({ name: `M${i}`, localpart: `m${i}`, ...m }));
  assert.deepEqual(ok(await call("POST", "/api/users/veel", { mensen: mis, proef: true })).rijen.map((r: any) => r.fout), ["Er is geen groep met de naam Bestaat niet", "Er is geen rol met de naam baas. Kies er een die bij Rechten staat, zoals Lid of Betaler.", ...Array(2).fill("Vul de ruimte in als een aantal GB, zoals 50")]);
  assert.equal((await call("POST", "/api/users/veel", { mensen: [{ name: "Goed", localpart: "goed" }, mis[0]] })).statusCode, 400); assert.equal(tel(), was, "alles of niets");
  const [a, b] = ok(await call("POST", "/api/users/veel", { mensen: [{ name: "Ada", localpart: "ada", groepen: "verkoop, noord", rol: "Controleur", ruimte: "2,5 GB" }, { name: "Bo", localpart: "bo", groepen: "Kantoor", rol: "", ruimte: "" }] })).mensen;
  const zit = (g: number) => db.prepare("SELECT user_id FROM groep_leden WHERE groep_id = ? ORDER BY user_id").pluck().all(g);
  assert.deepEqual([zit(id(groep, "Verkoop, Noord")), zit(id(kantoor, "Kantoor"))], [[timId, a.id], [timId, b.id]]);
  assert.equal(db.prepare("SELECT rol FROM rollen WHERE user_id = ?").pluck().get(a.id), "controleur"); assert.equal(getSetting(`storage_limit:${a.id}`), "2500000000"); assert.equal(getSetting(`storage_limit:${b.id}`), undefined);
});

test("instellen: het geheim blijft geheim, en elk-bedrijf-mag-erin kan niet", async () => {
  assert.equal((await call("POST", "/api/inloggen/bedrijf", { soort: "microsoft", waar: "common", client_id: "a", geheim: "b" })).statusCode, 400);
  const r = await call("POST", "/api/inloggen/bedrijf", { soort: "ander", naam: "Kantoor", waar: idp.url, client_id: "app-1", geheim: "geheim-1" }); id = ok(r).aanbieders[0].id;
  assert.doesNotMatch(r.body, /geheim-1/); assert.doesNotMatch(String(db.prepare("SELECT geheim FROM inlog_aanbieders").pluck().get()), /geheim-1/); assert.match(ok(r).terug, /\/api\/login\/bedrijf\/terug$/);
  assert.deepEqual(ok(await call("GET", "/api/login/info", undefined, "")).bedrijf, [{ id, naam: "Kantoor" }]);
});

test("de eerste keer binnen met het adres dat de eigenaar invulde; daarna telt het account en niet het adres", async () => {
  assert.equal((await log({ sub: "vreemd", email: "wie@bedrijf.test", email_verified: true })).statusCode, 403);
  assert.equal((await log({ sub: "s-sanne", email: "sanne@bedrijf.test" })).statusCode, 403, "adres niet bevestigd door de aanbieder");
  assert.equal(await wieIs(await log({ sub: "s-sanne", email: "sanne@bedrijf.test", email_verified: true })), "Sanne"); assert.equal(db.prepare("SELECT status FROM users WHERE id = ?").pluck().get(sanneId), "active");
  assert.equal(await wieIs(await log({ sub: "s-sanne", email: "getrouwd@bedrijf.test", email_verified: true })), "Sanne");
  assert.equal((await log({ sub: "ander-account", email: "sanne@bedrijf.test", email_verified: true })).statusCode, 403, "het adres is al gebruikt");
  ok(await call("PATCH", `/api/users/${sanneId}`, { disabled: true })); assert.equal((await log({ sub: "s-sanne" })).statusCode, 403); ok(await call("PATCH", `/api/users/${sanneId}`, { disabled: false }));
  assert.equal(zekerAdres({ soort: "microsoft", domein: "" }, { preferred_username: "a@b.nl", email: "baas@b.nl", email_verified: true } as never), "a@b.nl");
  assert.equal(zekerAdres({ soort: "google", domein: "b.nl" }, { email: "a@gmail.com", email_verified: true } as never), null);
});

test("vervalste, verlopen en hergebruikte antwoorden komen er niet in", async () => {
  const goed = { sub: "s-sanne" }, s = Math.floor(Date.now() / 1000);
  for (const [wat, knoei] of Object.entries({ nonce: { nonce: "x" }, iss: { iss: "https://ander.test" }, aud: { aud: "ander" }, exp: { exp: s - 600 }, azp: { aud: ["app-1", "ander"], azp: "ander" }, sub: { sub: "" } })) {
    idp.knoei = (x) => ({ ...x, ...knoei }); assert.equal((await log(goed)).statusCode, 401, wat);
  }
  idp.knoei = (x) => x; idp.vals = true; assert.equal((await log(goed)).statusCode, 401, "andere sleutel"); idp.vals = false;
  assert.equal((await log(goed, { state: "verkeerd" })).statusCode, 400);
  const b = await call("POST", `/api/login/bedrijf/${id}/begin`, {}, ""), { code, state } = idp.log(ok(b).url);
  assert.equal((await call("POST", "/api/login/bedrijf", { code, state }, "")).statusCode, 400, "een andere browser");
  ok(await call("POST", "/api/login/bedrijf", { code, state }, "", koek(b))); assert.equal((await call("POST", "/api/login/bedrijf", { code, state }, "", koek(b))).statusCode, 400, "code twee keer");
  const terug = await call("GET", "/api/login/bedrijf/terug?code=a%26b&state=c&next=//kwaad.test", undefined, ""); assert.equal(terug.headers.location, "/#bedrijf?code=a%26b&state=c");
  idp.nieuweSleutel(); vergeet(); assert.equal((await log(goed)).statusCode, 200); idp.basic = true; vergeet(); assert.equal((await log(goed)).statusCode, 200, "geheim in de kop");
});

test("de eigenaar koppelt alleen zelf, met wachtwoord; loskoppelen sluit niemand buiten", async () => {
  assert.equal((await call("PUT", "/api/users/1/bedrijfsadres", { adres: "baas@bedrijf.test" })).statusCode, 400);
  assert.equal((await call("POST", `/api/security/bedrijf/${id}/begin`, { password: "fout-wachtwoord" })).statusCode, 400);
  const begin = await call("POST", `/api/security/bedrijf/${id}/begin`, { password: "een-lang-wachtwoord" }); assert.deepEqual(ok(await log({ sub: "s-baas", email: "baas@bedrijf.test", email_verified: true }, { begin })), { gekoppeld: true });
  const weer = await call("POST", `/api/security/bedrijf/${id}/begin`, { password: "een-lang-wachtwoord" }); assert.equal((await log({ sub: "s-sanne" }, { begin: weer })).statusCode, 409);
  assert.equal(ok(await call("GET", "/api/security/bedrijf")).accounts[0].account, "baas@bedrijf.test");
  db.prepare("INSERT INTO user_mfa (user_id, secret, pending, last_step, recovery, updated) SELECT 1, 'x', NULL, 0, '[]', 0").run();
  const r = await log({ sub: "s-baas" }); assert.equal(r.statusCode, 401); assert.equal(r.json().mfaRequired, true); assert.ok(!r.json().token);
  db.prepare("DELETE FROM user_mfa").run();
  const sanne = ok(await log({ sub: "s-sanne" })).token; assert.equal((await call("DELETE", `/api/security/bedrijf/${id}`, undefined, sanne)).statusCode, 409, "heeft geen wachtwoord");
  ok(await call("DELETE", `/api/security/bedrijf/${id}`)); assert.equal((await log({ sub: "s-baas", email: "baas@bedrijf.test", email_verified: true })).statusCode, 403);
});

test("een ander programma laat inloggen met de cloud", async () => {
  const n = ok(await call("POST", "/api/inloggen/programmas", { naam: "Wiki", terug: ["https://wiki.test/terug"], voor: [sanneId] })), sanne = ok(await log({ sub: "s-sanne" })).token, tim = ok(await call("POST", "/api/login", { user: "tim", password: "Tim-wachtwoord-1" }, "")).token;
  assert.equal((await call("POST", "/api/inloggen/programmas", { naam: "X", terug: ["http://wiki.test/"] })).statusCode, 400); assert.doesNotMatch(String(getSetting("oidc_sleutel")), /PRIVATE/);
  const d = ok(await call("GET", "/.well-known/openid-configuration", undefined, "")), pad = (u: string) => u.replace(d.issuer, ""), bewijs = crypto.randomBytes(32).toString("base64url");
  const vraag = async (extra = {}) => String((await call("GET", `${pad(d.authorization_endpoint)}?${new URLSearchParams({ response_type: "code", client_id: n.id, redirect_uri: "https://wiki.test/terug", scope: "openid profile email groups", state: "st", nonce: "nn", code_challenge: crypto.createHash("sha256").update(bewijs).digest("base64url"), code_challenge_method: "S256", ...extra })}`, undefined, "")).headers.location);
  assert.equal(await vraag({ redirect_uri: "https://kwaad.test/" }), "/#oidc?fout=1"); assert.match(await vraag({ scope: "email" }), /^https:\/\/wiki\.test\/terug\?error=invalid_scope&state=st$/);
  const v = (await vraag()).split("v=")[1]; assert.deepEqual([ok(await call("POST", "/api/oidc/vraag", { v }, sanne)).mag, ok(await call("POST", "/api/oidc/vraag", { v }, tim)).mag], [true, false]);
  assert.equal((await call("POST", "/api/oidc/akkoord", { v }, tim)).statusCode, 403); assert.equal((await call("POST", "/api/oidc/akkoord", { v }, "")).statusCode, 401);
  const haal = async (extra: Record<string, string> = {}, geheim = n.geheim) => {
    const u = new URL(ok(await call("POST", "/api/oidc/akkoord", { v }, sanne)).url); assert.equal(u.searchParams.get("state"), "st"); const code = u.searchParams.get("code")!;
    const ruil = () => call("POST", pad(d.token_endpoint), new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: "https://wiki.test/terug", code_verifier: bewijs, client_id: n.id, client_secret: geheim, ...extra }).toString(), "", { "content-type": "application/x-www-form-urlencoded" });
    return [await ruil(), await ruil()];
  };
  const [een, twee] = await haal(); assert.equal(twee.json().error, "invalid_grant", "een code werkt één keer");
  const t = ok(een), [kop, inhoud, sig] = t.id_token.split("."), { keys } = ok(await call("GET", pad(d.jwks_uri), undefined, "")); assert.ok(!("d" in keys[0]));
  assert.ok(crypto.verify("sha256", Buffer.from(`${kop}.${inhoud}`), crypto.createPublicKey({ key: keys[0], format: "jwk" }), Buffer.from(sig, "base64url")));
  const c = JSON.parse(Buffer.from(inhoud, "base64url").toString()); assert.deepEqual([c.iss, c.aud, c.nonce, c.sub, c.email, c.groups], [d.issuer, n.id, "nn", `u${sanneId}`, "sanne@zaak.test", []]);
  assert.equal(ok(await call("GET", pad(d.userinfo_endpoint), undefined, t.access_token)).name, "Sanne"); assert.equal((await call("GET", "/api/me", undefined, t.access_token)).statusCode, 401, "het programma kan verder nergens bij");
  assert.equal((await haal({}, "fout"))[0].statusCode, 401); assert.equal((await haal({ code_verifier: "x" }))[0].json().error, "invalid_grant"); assert.equal((await haal({ redirect_uri: "https://wiki.test/anders" }))[0].json().error, "invalid_grant");
  // Een programma kan rechten geven op de naam van een groep. Die naam kiest de eigenaar: een groep die iemand zelf maakt gaat niet mee, en een beheerder hernoemt niet.
  const team = ok(await call("POST", "/api/groepen", { naam: "Verkoop", leden: [{ id: sanneId, beheer: true }] })).id, zelf = ok(await call("POST", "/api/groepen", { naam: "Beheerders", leden: [{ id: sanneId }] }, sanne)).id;
  const wie = async () => ok(await call("GET", pad(d.userinfo_endpoint), undefined, t.access_token)).groups; assert.deepEqual(await wie(), ["Verkoop"]);
  assert.equal((await call("PATCH", `/api/groepen/${team}`, { naam: "Beheerders" }, sanne)).statusCode, 403); ok(await call("PATCH", `/api/groepen/${team}`, { naam: "Verkoop", soort: "team" }, sanne)); ok(await call("PATCH", `/api/groepen/${zelf}`, { naam: "Club" }, sanne)); assert.deepEqual(await wie(), ["Verkoop"]);
  for (const [id, confirm] of [[team, "Verkoop"], [zelf, "Club"]]) ok(await call("DELETE", `/api/groepen/${id}`, { confirm }));
  ok(await call("PATCH", `/api/inloggen/programmas/${n.id}`, { voor: [timId] })); assert.equal((await call("GET", pad(d.userinfo_endpoint), undefined, t.access_token)).statusCode, 401);
  assert.deepEqual(ok(await call("GET", "/api/toegang")).programmas, [{ id: n.id, naam: "Wiki" }]); ok(await call("DELETE", `/api/inloggen/programmas/${n.id}`)); assert.equal(await vraag(), "/#oidc?fout=1");
});

test("antwoorden met een geheim of een uitnodigingslink blijven niet in de database staan", async () => {
  ok(await call("PATCH", `/api/users/${timId}`, { disabled: false })); ok(await call("POST", `/api/users/${timId}/reset`, {}));
  const over = (db.prepare("SELECT * FROM api_operations").all() as object[]).map((r) => JSON.stringify(r)).filter((r) => /inloggen|oidc|uitnodiging=|inviteUrl/.test(r));
  assert.ok(db.prepare("SELECT 1 FROM api_operations").get(), "de controle ziet wel iets"); assert.deepEqual(over, []);
});
