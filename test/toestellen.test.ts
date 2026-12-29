/** Toestellen: op welke telefoons en computers iemand is ingelogd, wie dat mag zien, en wat er gebeurt als er een wordt afgesloten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "toestellen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { getUser } = await import("../src/users.js");
const { db } = await import("../src/db.js");
const { zetBeleid, zetEigen } = await import("../src/beleid/index.js");
const { watVoor } = await import("../src/toestellen/index.js");
const { ONDERHOUD } = await import("../src/security/logboek.js");

const DAG = 864e5, CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const WEBVIEW = "Mozilla/5.0 (Linux; Android 15; SM-S911B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36", APP = "Eigen Cloud-app op samsung SM-S911B", IN_APP = `${WEBVIEW} (${APP})`;
let app: Awaited<ReturnType<typeof buildApp>>, eigenaar: Browser, sanneId = 0, timId = 0;
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };

/** Een browser onthoudt zijn cookies; een app stuurt een kop mee. */
class Browser {
  cookies: Record<string, string> = {};
  constructor(public ua = CHROME) {}
  async vraag(method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { "user-agent": this.ua, ...headers }, cookies: this.cookies });
    for (const c of r.cookies) if (c.value) this.cookies[c.name] = c.value; else delete this.cookies[c.name];
    return r;
  }
  async doe(method: string, url: string, payload?: unknown, code = 200) { return ok(await this.vraag(method, url, payload), code); }
  async inloggen(user: string, password = `${user}-wachtwoord-1`) { await this.doe("POST", "/api/login", { user, password }); return this; }
  mijn() { return this.doe("GET", "/api/toestellen"); }
}
const namen = (l: any[]) => l.map((t) => t.naam).sort();
const logboek = (id: number) => db.prepare("SELECT soort, detail FROM security_events WHERE user_id = ? AND soort = 'toestel-dicht' ORDER BY at").all(id) as { soort: string; detail: string }[];
const postvak = (id: number) => db.prepare("SELECT subject, body_text AS tekst FROM messages WHERE user_id = ? ORDER BY id").all(id) as { subject: string; tekst: string }[];
const wacht = async (klaar: () => boolean) => { for (let i = 0; i < 100 && !klaar(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(klaar()); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = await new Browser(FIREFOX).inloggen("rene@zaak.test", "een-lang-wachtwoord");
  const maak = async (name: string) => (await eigenaar.doe("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name.toLowerCase()}-wachtwoord-1` })).user.id as number;
  sanneId = await maak("Sanne"); timId = await maak("Tim");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de naam van een toestel komt uit wat de browser of de app over zichzelf zegt", () => {
  assert.deepEqual(watVoor(CHROME), { soort: "browser", model: "Chrome op Windows" });
  for (const ua of [APP, IN_APP, `Passkey · ${IN_APP}`]) assert.deepEqual(watVoor(ua), { soort: "app", model: "Samsung SM-S911B" });
  assert.deepEqual(watVoor(`${WEBVIEW} (Eigen Cloud-app op motorola moto g(30))`), { soort: "app", model: "Motorola moto g(30)" });
  assert.deepEqual(watVoor(WEBVIEW), { soort: "app", model: "SM-S911B" }); // een app van voor deze versie
});

test("opnieuw inloggen blijft hetzelfde toestel, een andere browser is een ander, en jezelf uitloggen haalt het weg", async () => {
  const laptop = await new Browser().inloggen("sanne"), eerste = laptop.cookies.toestel; assert.match(eerste, /^[\w-]{43}$/);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM toestellen").all()).includes(eerste)); // alleen een hash
  delete laptop.cookies.session; await laptop.inloggen("sanne"); assert.equal(laptop.cookies.toestel, eerste);
  const werk = await new Browser(FIREFOX).inloggen("sanne"), l = (await laptop.mijn()).toestellen;
  assert.deepEqual(l.map((t: any) => [t.naam, t.soort, t.ingelogd, t.dit]), [["Firefox op Linux", "browser", true, false], ["Chrome op Windows", "browser", true, true]].sort((a, b) => l.findIndex((t: any) => t.naam === a[0]) - l.findIndex((t: any) => t.naam === b[0])));
  await laptop.doe("PATCH", `/api/toestellen/${l.find((t: any) => t.dit).id}`, { naam: "Laptop thuis" }); assert.deepEqual(namen((await werk.mijn()).toestellen), ["Firefox op Linux", "Laptop thuis"]);
  await laptop.doe("PATCH", `/api/toestellen/${l.find((t: any) => t.dit).id}`, { naam: "" });
  await werk.doe("POST", "/api/logout"); assert.deepEqual(namen((await laptop.mijn()).toestellen), ["Chrome op Windows"]);
  // Iemand anders in dezelfde browser: elk zijn eigen toestel, en het getal blijft gelijk.
  await laptop.inloggen("tim"); assert.equal(laptop.cookies.toestel, eerste); assert.deepEqual(namen((await laptop.mijn()).toestellen), ["Chrome op Windows"]);
  await laptop.doe("POST", "/api/logout"); assert.equal(db.prepare("SELECT COUNT(*) FROM toestellen WHERE user_id = ?").pluck().get(timId), 0);
});

test("de sessie van de app en die van de pagina erin zijn samen één telefoon, ook van voor deze versie", async () => {
  const tim = getUser(timId)!, tokens = [APP, APP, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1", ONDERHOUD].map((l) => createToken(tim, l));
  const eerder = (nr: number, van: number, tot: number) => db.prepare("UPDATE auth_sessions SET created = ?, last_used = ? WHERE id = ?").run(Date.now() - van * DAG, Date.now() - tot * DAG, tokens[nr].split(".")[2]);
  eerder(0, 29, 5); eerder(1, 4, 1); // de tweede kwam in plaats van de eerste
  const telefoon = new Browser(IN_APP); telefoon.cookies.session = tokens[1];
  assert.deepEqual(namen((await telefoon.mijn()).toestellen), ["Safari op iPhone", "Samsung SM-S911B"]); assert.equal(telefoon.cookies.toestel, undefined);
  await telefoon.doe("GET", "/api/me"); const getal = telefoon.cookies.toestel; assert.ok(getal);
  const voor = db.prepare("SELECT total_changes()").pluck().get(); await telefoon.doe("GET", "/api/me"); assert.equal(db.prepare("SELECT total_changes()").pluck().get(), voor); assert.equal(telefoon.cookies.toestel, getal);
  // De app logt na een maand zelf weer in en zegt erbij welk toestel het is.
  const nieuw = ok(await app.inject({ method: "POST", url: "/api/login", headers: { "user-agent": APP, "x-toestel": getal }, payload: { user: "tim", password: "tim-wachtwoord-1" } })).token;
  telefoon.cookies.session = nieuw; await telefoon.doe("GET", "/api/me"); assert.equal(telefoon.cookies.toestel, getal);
  assert.deepEqual(namen((await telefoon.mijn()).toestellen), ["Safari op iPhone", "Samsung SM-S911B"]);
  // Een nieuw wachtwoord geeft een nieuwe sessie: nog steeds dezelfde telefoon.
  await telefoon.doe("POST", "/api/settings/password", { current: "tim-wachtwoord-1", next: "tim-wachtwoord-2" }); await telefoon.doe("GET", "/api/me");
  assert.deepEqual((await telefoon.mijn()).toestellen.map((t: any) => [t.naam, t.dit]), [["Samsung SM-S911B", true]]);
  await telefoon.doe("POST", "/api/settings/password", { current: "tim-wachtwoord-2", next: "tim-wachtwoord-1" });
  await telefoon.doe("POST", "/api/toestellen/dicht", {}, 404); // er is niets anders ingelogd
  await telefoon.doe("POST", "/api/logout"); assert.equal(db.prepare("SELECT COUNT(*) FROM toestellen WHERE user_id = ? AND dicht_op IS NULL AND soort = 'app'").pluck().get(timId), 0);
});

test("twee telefoons van hetzelfde model blijven er twee", async () => {
  const tim = getUser(timId)!, [een, twee] = [createToken(tim, APP), createToken(tim, APP)].map((session) => { const b = new Browser(IN_APP); b.cookies.session = session; return b; });
  const nr = (b: Browser) => b.cookies.session.split(".")[2], zet = (b: Browser, created: number, laatst: number) => db.prepare("UPDATE auth_sessions SET created = ?, last_used = ? WHERE id = ?").run(created, laatst, nr(b)), nu = Date.now();
  zet(een, nu - 9 * DAG, nu - 1000); zet(twee, nu - 5 * DAG, nu - 1000); assert.equal((await een.mijn()).toestellen.length, 2);
  // Ook als de eerste net even stil lag toen de lijst voor het eerst werd gemaakt.
  db.prepare("DELETE FROM toestellen WHERE user_id = ?").run(timId); db.prepare("DELETE FROM toestel_sessies WHERE user_id = ?").run(timId);
  zet(een, nu - 9 * DAG, nu - 6 * DAG); zet(twee, nu - 5 * DAG, nu - 1000); assert.equal((await twee.mijn()).toestellen.length, 1); await twee.doe("GET", "/api/me"); await een.doe("GET", "/api/me");
  const l = (await een.mijn()).toestellen; assert.equal(l.length, 2); assert.notEqual(een.cookies.toestel, twee.cookies.toestel);
  await een.doe("POST", "/api/toestellen/dicht", { id: l.find((t: any) => !t.dit).id }); await een.doe("GET", "/api/me"); await twee.doe("GET", "/api/me", undefined, 401);
  await een.doe("POST", "/api/logout"); assert.equal(db.prepare("SELECT COUNT(*) FROM toestellen WHERE user_id = ? AND dicht_op IS NULL").pluck().get(timId), 0);
});

test("thuis kiest ieder zelf of de eigenaar meekijkt, in een bedrijf staat het aan, en de eigenaar kan het vastleggen", async () => {
  const laptop = await new Browser().inloggen("sanne"), mens = async (id: number) => (await eigenaar.mijn()).mensen.find((m: any) => m.id === id);
  let ik = await laptop.mijn(); assert.deepEqual([ik.keuze, ik.beheerders, ik.mensen], [{ aan: false, vast: false }, [], []]);
  assert.deepEqual(await mens(sanneId), { id: sanneId, naam: "Sanne", adres: "sanne@zaak.test", mag: false, uit: false, aantal: 0, laatst: null });
  await eigenaar.doe("GET", `/api/toestellen/${sanneId}`, undefined, 403); await eigenaar.doe("POST", "/api/toestellen/dicht", { persoon: sanneId }, 403);
  await laptop.doe("PUT", "/api/beleid/mij", { id: "toestellen-beheer", waarde: true });
  ik = await laptop.mijn(); assert.deepEqual([ik.keuze.aan, ik.beheerders], [true, ["Rene"]]);
  const m = await mens(sanneId); assert.deepEqual([m.mag, m.aantal], [true, 2]); assert.equal(m.laatst % DAG, 0); // de vorige proef liet Sannes eerste browser staan
  const van = await eigenaar.doe("GET", `/api/toestellen/${sanneId}`); assert.ok(van.toestellen.every((t: any) => t.laatst % DAG === 0 && t.sinds % DAG === 0 && !t.dit));
  assert.doesNotMatch(JSON.stringify(van), /127\.0\.0\.1|session/);
  // Een ander lid ziet niets, ook niet als Sanne de eigenaar toelaat.
  const tim = await new Browser().inloggen("tim"); await tim.doe("GET", `/api/toestellen/${sanneId}`, undefined, 404); await tim.doe("POST", "/api/toestellen/dicht", { persoon: sanneId }, 404); await tim.doe("GET", "/api/toestellen/1", undefined, 404);
  await laptop.doe("PUT", "/api/beleid/mij", { id: "toestellen-beheer", waarde: null });
  await eigenaar.doe("PUT", "/api/gebruik", { soort: "bedrijf" }); assert.equal((await mens(sanneId)).mag, true); assert.equal((await laptop.mijn()).keuze.vast, false);
  zetEigen(sanneId, "toestellen-beheer", false); assert.equal((await mens(sanneId)).mag, false);
  zetBeleid("cloud", { "toestellen-beheer": { stand: "verplicht", waarde: true } }); assert.equal((await mens(sanneId)).mag, true); assert.deepEqual((await laptop.mijn()).keuze, { aan: true, vast: true });
  zetBeleid("cloud", { "toestellen-beheer": null }); zetEigen(sanneId, "toestellen-beheer", null); await eigenaar.doe("PUT", "/api/gebruik", { soort: "gezin" });
});

test("de eigenaar sluit één toestel af: dat hoort het en meldt zich, de rest blijft werken, en Sanne leest wie het deed", async () => {
  zetEigen(sanneId, "toestellen-beheer", true);
  const laptop = await new Browser().inloggen("sanne"), telefoon = await new Browser(IN_APP).inloggen("sanne"), getal = telefoon.cookies.toestel, brieven = postvak(sanneId).length;
  const t = (await eigenaar.doe("GET", `/api/toestellen/${sanneId}`)).toestellen.find((x: any) => x.soort === "app");
  db.prepare("INSERT INTO telefoon_sleutels (id,user_id,public_key,label,created) VALUES ('s1',?,'x','samsung SM-S911B',1), ('s2',?,'y','Google Pixel 9',1)").run(sanneId, sanneId);
  assert.deepEqual(await new Browser().doe("GET", "/api/toestel/stand"), {}); assert.deepEqual(await telefoon.doe("GET", "/api/toestel/stand"), {}); assert.deepEqual(await telefoon.doe("POST", "/api/toestel/gewist"), { ok: false });
  await eigenaar.doe("POST", "/api/toestellen/dicht", { persoon: sanneId, id: t.id }); await eigenaar.doe("POST", "/api/toestellen/dicht", { persoon: sanneId, id: t.id }, 404);
  await laptop.doe("GET", "/api/me"); assert.deepEqual(db.prepare("SELECT id FROM telefoon_sleutels").pluck().all(), ["s2"]);
  const nee = await telefoon.doe("GET", "/api/me", undefined, 401); assert.equal(nee.afgesloten.door, "Rene"); assert.ok(Math.abs(nee.afgesloten.op - Date.now()) < 60_000);
  // Ook zonder sessie (na 30 dagen is die cookie weg) en met een token dat al verlopen was.
  const zonder = new Browser(IN_APP); zonder.cookies.toestel = getal; assert.equal((await zonder.doe("GET", "/api/toestel/stand")).afgesloten.door, "Rene");
  // De app mag niet zelf terugkomen met het wachtwoord dat hij bewaarde, met of zonder getal; iemand die het typt wel.
  const zelf = (headers: Record<string, string>) => app.inject({ method: "POST", url: "/api/login", headers: { "user-agent": APP, ...headers }, payload: { user: "sanne", password: "sanne-wachtwoord-1" } });
  for (const h of [{ "x-toestel": getal }, {}] as Record<string, string>[]) assert.equal(ok(await zelf(h), 401).afgesloten.door, "Rene");
  const nieuw = await zelf({ "x-toestel": "" }); assert.equal(nieuw.statusCode, 200); assert.match(String(nieuw.headers["x-toestel"]), /^[\w-]{43}$/); // een nieuwe app die niets meer weet: iemand heeft net zelf ingelogd
  assert.equal((await eigenaar.doe("GET", `/api/toestellen/${sanneId}`)).toestellen.find((x: any) => x.id === t.id).dicht.gewist, false);
  assert.deepEqual(await telefoon.doe("POST", "/api/toestel/gewist"), { ok: true }); assert.deepEqual(telefoon.cookies, {});
  const klaar = (await eigenaar.doe("GET", `/api/toestellen/${sanneId}`)).toestellen.find((x: any) => x.id === t.id); assert.deepEqual([klaar.dicht.gewist, klaar.dicht.door, klaar.ingelogd], [true, "Rene", false]);
  assert.equal((await zelf({})).statusCode, 200); // gewist: een oude app op net zo'n telefoon mag weer
  await telefoon.inloggen("sanne"); assert.notEqual(telefoon.cookies.toestel, getal); await telefoon.doe("GET", "/api/me");
  assert.match(logboek(sanneId).at(-1)!.detail, /^Samsung SM-S911B · Door Rene$/);
  const brief = () => postvak(sanneId).slice(brieven).find((m) => m.subject === "Rene sloot een toestel van je af");
  await wacht(() => !!brief() && !!db.prepare("SELECT 1 FROM meldingen WHERE user_id = ? AND soort = 'veilig.toestel'").get(sanneId)); assert.match(brief()!.tekst, /Samsung SM-S911B/);
  const regel = db.prepare("SELECT wie, over, detail FROM cloud_log WHERE soort = 'toestel-dicht'").all(); assert.deepEqual(regel, [{ wie: 1, over: sanneId, detail: "" }]);
});

test("je eigen toestellen: niet het toestel waar je op werkt, wel alle andere, en zonder brief aan jezelf", async () => {
  const hier = await new Browser().inloggen("tim"), daar = await new Browser(FIREFOX).inloggen("tim"), dit = (await hier.mijn()).toestellen.find((t: any) => t.dit).id, brieven = postvak(timId).length;
  await hier.doe("POST", "/api/toestellen/dicht", { id: dit }, 400); await daar.doe("PATCH", `/api/toestellen/${dit}`, { naam: "x".repeat(61) }, 400);
  await hier.doe("POST", "/api/toestellen/dicht", {}); await hier.doe("GET", "/api/me"); assert.equal((await daar.doe("GET", "/api/me", undefined, 401)).afgesloten.door, "Tim");
  assert.equal(postvak(timId).length, brieven); assert.equal(db.prepare("SELECT COUNT(*) FROM cloud_log WHERE soort = 'toestel-dicht' AND over = ?").pluck().get(timId), 0);
  // Overal uitloggen doet hetzelfde als het scherm dat zegt, en anders alleen de sessies.
  const derde = await new Browser(FIREFOX).inloggen("tim"), vierde = await new Browser(FIREFOX).inloggen("tim");
  await hier.doe("POST", "/api/security/sessions/revoke-others", {}); assert.equal((await derde.doe("GET", "/api/me", undefined, 401)).afgesloten, undefined);
  await derde.inloggen("tim"); await hier.doe("POST", "/api/security/sessions/revoke-others", { wissen: true }); assert.equal((await derde.doe("GET", "/api/me", undefined, 401)).afgesloten.door, "Tim"); void vierde;
  await hier.doe("GET", "/api/me"); assert.equal((await hier.mijn()).toestellen.find((t: any) => t.dit).id, dit);
});

test("kwijt of gestolen: ook passkeys en app-wachtwoorden weg, maar wie geen wachtwoord heeft houdt zijn passkeys", async () => {
  const hier = await new Browser().inloggen("tim"), oud = await new Browser(FIREFOX).inloggen("tim");
  const app1 = await hier.doe("POST", "/api/security/credentials", { password: "tim-wachtwoord-1", label: "Agenda op iPhone", scopes: ["caldav"] }), app2 = await hier.doe("POST", "/api/security/credentials", { password: "tim-wachtwoord-1", label: "Mailprogramma", scopes: ["mail"] });
  assert.deepEqual((await hier.mijn()).programmas.map((p: any) => [p.naam, p.wat]).sort(), [["Agenda op iPhone", ["caldav"]], ["Mailprogramma", ["mail"]]]);
  const dav = async (p: any) => (await app.inject({ method: "PROPFIND" as "GET", url: "/dav/", headers: { authorization: `Basic ${Buffer.from(`${p.username}:${p.password}`).toString("base64")}`, depth: "0" } })).statusCode;
  assert.equal(await dav(app1), 207); await hier.doe("POST", "/api/toestellen/dicht", { programma: app1.id }); assert.equal(await dav(app1), 401); assert.equal((await hier.mijn()).programmas.length, 1);
  const sleutel = () => db.prepare("INSERT INTO telefoon_sleutels (id,user_id,public_key,label,created) VALUES ('kwijt',?,'x','Pixel',1) ON CONFLICT DO NOTHING").run(timId), heeft = () => !!db.prepare("SELECT 1 FROM telefoon_sleutels WHERE id = 'kwijt'").get();
  const id = (await oud.mijn()).toestellen.find((t: any) => t.dit).id; sleutel();
  await hier.doe("POST", "/api/toestellen/dicht", { id, kwijt: true }); assert.equal(heeft(), false); assert.equal((await hier.mijn()).programmas.length, 0); assert.ok(app2.id);
  const nog = await new Browser(FIREFOX).inloggen("tim"), nogId = (await nog.mijn()).toestellen.find((t: any) => t.dit).id, was = db.prepare("SELECT password_hash FROM users WHERE id = ?").pluck().get(timId); sleutel();
  db.prepare("UPDATE users SET password_hash = NULL WHERE id = ?").run(timId); await hier.doe("POST", "/api/toestellen/dicht", { id: nogId, kwijt: true }); assert.equal(heeft(), true);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(was, timId);
});

test("bij een kind gaan de ouders erover, niet de eigenaar en niet het kind zelf", async () => {
  const kind = (await eigenaar.doe("POST", "/api/users", { name: "Noor", localpart: "noor", password: "noor-wachtwoord-1" })).user.id as number, noor = await new Browser(IN_APP).inloggen("noor"), sanne = await new Browser().inloggen("sanne");
  await eigenaar.doe("POST", "/api/groepen", { naam: "Thuis", adres: "thuis", soort: "gezin", leden: [{ id: sanneId, beheer: true }, { id: kind }], delen: ["calendar"] });
  db.prepare("INSERT INTO kinderen (user_id,niveau,mail,buiten,stil_aan,stil_van,stil_tot,sinds,door) VALUES (?,'jong','goed','vragen',0,'19:30','07:00',1,1)").run(kind); // de eigenaar maakt de eerste afspraken als hij zelf ouder is
  const ik = await noor.mijn(); assert.deepEqual([ik.keuze, ik.beheerders], [null, ["Sanne"]]);
  assert.deepEqual((await sanne.mijn()).mensen.map((m: any) => [m.naam, m.aantal]), [["Noor", 1]]); assert.equal((await eigenaar.mijn()).mensen.find((m: any) => m.id === kind).mag, false);
  await eigenaar.doe("POST", "/api/toestellen/dicht", { persoon: kind }, 403); await sanne.doe("POST", "/api/toestellen/dicht", { persoon: kind });
  assert.equal((await noor.doe("GET", "/api/me", undefined, 401)).afgesloten.door, "Sanne");
});

test("een account uitzetten of weghalen: de toestellen zijn dan nog af te sluiten, en wissen zich na het weghalen vanzelf", async () => {
  zetEigen(timId, "toestellen-beheer", null); const tim = await new Browser(IN_APP).inloggen("tim"), ander = await new Browser(FIREFOX).inloggen("tim");
  await eigenaar.doe("PATCH", `/api/users/${timId}`, { disabled: true }); assert.equal((await tim.doe("GET", "/api/me", undefined, 401)).afgesloten, undefined);
  const m = (await eigenaar.mijn()).mensen.find((x: any) => x.id === timId); assert.deepEqual([m.mag, m.uit], [true, true]);
  const app1 = (await eigenaar.doe("GET", `/api/toestellen/${timId}`)).toestellen.find((t: any) => t.soort === "app" && !t.dicht); await eigenaar.doe("POST", "/api/toestellen/dicht", { persoon: timId, id: app1.id });
  assert.equal((await tim.doe("GET", "/api/me", undefined, 401)).afgesloten.door, "Rene");
  await eigenaar.doe("DELETE", `/api/users/${timId}`, { confirm: "tim@zaak.test" }); assert.equal((await ander.doe("GET", "/api/me", undefined, 401)).afgesloten.door, "Rene");
  assert.equal(db.prepare("SELECT COUNT(*) FROM toestellen WHERE user_id = ? AND (naam != '' OR dicht_op IS NULL)").pluck().get(timId), 0);
});

test("wat lang geleden is afgesloten gaat vanzelf weg", async () => {
  db.prepare("UPDATE toestellen SET dicht_op = ? WHERE dicht_op IS NOT NULL").run(Date.now() - 400 * DAG);
  await new Browser().inloggen("sanne"); assert.equal(db.prepare("SELECT COUNT(*) FROM toestellen WHERE dicht_op IS NOT NULL").pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM toestel_sessies WHERE toestel NOT IN (SELECT id FROM toestellen)").pluck().get(), 0);
});

test("de cloud weet welke versie van de app op je telefoon staat zodra je hem opent, en alleen jij ziet dat", async () => {
  const eva = (await eigenaar.doe("POST", "/api/users", { name: "Eva", localpart: "eva", password: "eva-wachtwoord-1" })).user.id as number;
  const pagina = (v: string) => `${WEBVIEW} EigenCloudApp/${v} (${APP})`, apps = async (b: Browser) => (await b.doe("GET", "/api/toestellen/apps")).apps.map((a: any) => [a.naam, a.versie, a.dit]);
  const tel = await new Browser(APP).inloggen("eva"), laptop = await new Browser().inloggen("eva"); // de app logt zelf in, en zegt dan nog geen versie
  assert.deepEqual(await apps(laptop), [["Samsung SM-S911B", null, false]]);
  tel.ua = pagina("1.328"); await tel.doe("GET", "/api/me"); await laptop.doe("GET", "/api/me");
  assert.deepEqual(await apps(tel), [["Samsung SM-S911B", "1.328", true]]); assert.deepEqual(await apps(laptop), [["Samsung SM-S911B", "1.328", false]]);
  tel.ua = pagina("1.330"); await tel.doe("GET", "/api/me"); assert.deepEqual(await apps(laptop), [["Samsung SM-S911B", "1.330", false]]); // bijgewerkt
  tel.ua = pagina("<b>1</b>"); await tel.doe("GET", "/api/me"); assert.deepEqual(await apps(laptop), [["Samsung SM-S911B", "1.330", false]]); // onzin telt niet
  assert.deepEqual((await eigenaar.doe("GET", "/api/toestellen/apps")).apps.filter((a: any) => a.versie), []);
  assert.ok(!JSON.stringify(await eigenaar.vraag("GET", `/api/toestellen/${eva}`).then((r) => r.json())).includes("1.330"));
  // Afgesloten: dan staat hij er niet meer bij.
  const id = (await laptop.mijn()).toestellen.find((t: any) => t.soort === "app").id; await laptop.doe("POST", "/api/toestellen/dicht", { id }); assert.deepEqual(await apps(laptop), []);
});
