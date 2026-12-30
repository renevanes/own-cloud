/** Facturen ophalen bij websites: wat de telefoon mag weten, wanneer iets aan de beurt is, en dubbele pdf's. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "websites-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainInkoop } = await import("../src/inkoop/index.js");
const { adresGoed, codeUit, domeinGoed, hoofddomein, moment } = await import("../src/inkoop/websites.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const B = "/api/inkoop-websites", JAAR = new Date().getFullYear();
const stuur = (id: string, inhoud: string, naam = "F1.pdf", token = eigenaar) => app.inject({ method: "POST", url: `${B}/${id}/pdf`, headers: { authorization: `Bearer ${token}`, "content-type": "multipart/form-data; boundary=x" },
  payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/pdf\r\n\r\n${inhoud}\r\n--x--\r\n` });
const maak = (o: object = {}) => doe("POST", B, { naam: "Voorbeeld Telecom", adres: "mijn.voorbeeld.nl/login", ...o });

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("adressen: alleen https, en het domein waar ingevuld mag worden is niet te ruim", () => {
  assert.equal(adresGoed("mijn.kpn.com"), "https://mijn.kpn.com/");
  for (const x of ["http://kpn.com", "javascript:alert(1)", "https://a:b@kpn.com", "https://127.0.0.1/", "localhost", "https://"]) assert.throws(() => adresGoed(x), x);
  assert.deepEqual(["mijn.zakelijk.kpn.com", "x.shop.co.uk", "ikke.github.io"].map(hoofddomein), ["kpn.com", "shop.co.uk", "ikke.github.io"]);
  for (const x of ["github.io", "co.uk"]) assert.throws(() => domeinGoed(x), x);
});

test("de websites die we kennen zijn zo toe te voegen, elk met zijn eigen adressen", async () => {
  const { voorbeelden } = await doe("GET", B); assert.deepEqual(voorbeelden.map((v: { naam: string }) => v.naam), ["KPN", "KPN Zakelijk", "Ziggo", "Ziggo Factuurinzicht", "Cursor"]);
  for (const { naam, adres, facturen, domeinen, menu, knoppen } of voorbeelden) { const w = await doe("POST", B, { naam, adres, facturen, domeinen, menu, knoppen }); assert.equal(w.alleDomeinen.length, domeinen.length + 1, naam); assert.equal(w.schema, "maand"); await doe("DELETE", `${B}/${w.id}`); }
  assert.throws(() => adresGoed("http://localhost:4000/"), "localhost kan alleen in de proef op een toestel");
});

test("het vaste moment, ook in een korte maand en over het jaar heen", () => {
  const t = (s: string) => Date.parse(`${s}T12:00:00Z`), d = (n: number) => new Date(n).toISOString().slice(0, 10);
  assert.equal(d(moment("maand", 5, t("2026-03-10"))), "2026-03-05"); assert.equal(d(moment("maand", 5, t("2026-01-02"))), "2025-12-05");
  assert.equal(d(moment("maand", 31, t("2026-02-28"))), "2026-02-28"); assert.equal(d(moment("maand", 31, t("2026-03-01"))), "2026-02-28");
  assert.equal(d(moment("week", 1, t("2026-12-25"))), "2026-12-21"); assert.equal(d(moment("week", 5, t("2026-12-25"))), "2026-12-25"); assert.equal(d(moment("week", 7, t("2026-12-25"))), "2026-12-20");
});

test("ophalen: aan de beurt, pdf's één keer, en de naam van de website", async () => {
  const w = await maak(); assert.equal(w.adres, "https://mijn.voorbeeld.nl/login"); assert.deepEqual(w.alleDomeinen, ["voorbeeld.nl"]); assert.equal(w.beurt, true); assert.equal(w.vanaf, `${JAAR}-01-01`);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM inkoop_websites").all()).includes("wachtwoord"), false);
  assert.equal((await stuur(w.id, "<html>inloggen</html>")).statusCode, 400);
  assert.deepEqual((await stuur(w.id, "%PDF-1.4 een")).json(), [{ nieuw: true }]); assert.deepEqual((await stuur(w.id, "%PDF-1.4 een", "anders.pdf")).json(), [{ nieuw: false }]); assert.deepEqual((await stuur(w.id, "%PDF-1.4 oud", "F0.pdf")).json(), [{ nieuw: true }]);
  const tekst = (nr: string, datum: string) => `Uw rekening\nFactuur\nFactuurnummer: ${nr}\nFactuurdatum: ${datum}\nTotaal inclusief btw € 121,00\nBtw 21% € 21,00\n`;
  for (const [naam, t] of [["Voorbeeld Telecom F1.pdf", tekst("F-1001", `05-02-${JAAR}`)], ["Voorbeeld Telecom F0.pdf", tekst("F-0900", `05-02-${JAAR - 2}`)]]) {
    const f = db.prepare("SELECT id, sha256 FROM files WHERE name = ?").get(naam) as { id: number; sha256: string }; assert.ok(f, naam);
    db.prepare("INSERT OR REPLACE INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,1,?,'done',?,1,1)").run(f.id, f.sha256, t);
  }
  await drainInkoop();
  const l = await doe("GET", "/api/inkoop?wat=nieuw"); assert.deepEqual(l.items.map((r: { leverancier: string; nummer: string }) => [r.leverancier, r.nummer]), [["Voorbeeld Telecom", "F-1001"]]);
  assert.equal(l.stand.over, 1, "van voor de gekozen datum: bij overgeslagen");
  const k = await doe("POST", `${B}/${w.id}/klaar`, { reden: "", nieuw: 2, gehad: ["a1", "b2"], volledig: true }); assert.equal(k.beurt, false); assert.equal(k.aantal, 2); assert.equal(k.volledig, true);
  assert.deepEqual((await doe("GET", `${B}/${w.id}/werk`)).gehad, ["a1", "b2"]);
  await doe("PATCH", `${B}/${w.id}`, { naam: "Andere naam" }); assert.deepEqual((await doe("GET", `${B}/${w.id}/werk`)).gehad, ["a1", "b2"]);
  await doe("PATCH", `${B}/${w.id}`, { facturen: "https://mijn.voorbeeld.nl/facturen" }); assert.deepEqual((await doe("GET", `${B}/${w.id}/werk`)).gehad, [], "een andere pagina: opnieuw kijken");
  await doe("DELETE", `${B}/${w.id}`); assert.equal((await doe("GET", "/api/inkoop?wat=nieuw")).items.length, 1);
});

test("moet je zelf inloggen, dan één melding en geen nieuwe poging tot het volgende moment", async () => {
  const w = await maak({ schema: "maand", dag: 1 }), klaar = (reden: string) => doe("POST", `${B}/${w.id}/klaar`, { reden, nieuw: 0, gehad: [], volledig: false });
  assert.equal((await klaar("lijst")).beurt, false); db.prepare("UPDATE inkoop_websites SET geprobeerd = ? WHERE id = ?").run(Date.now() - 4 * 36e5, w.id);
  assert.equal((await doe("GET", B)).items[0].beurt, true, "na drie uur nog eens");
  const z = await klaar("code"); assert.equal(z.zelf, true); assert.equal(z.beurt, false); await klaar("code");
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.website'").pluck().get(), 1);
  assert.equal((await call("POST", `${B}/${w.id}/klaar`, { reden: "De website zegt: hallo", nieuw: 0, gehad: [], volledig: false })).statusCode, 400);
});

test("een ander kan er niet bij, en een code komt alleen uit mail van de website zelf", async () => {
  const w = await maak({ code: "mail" }), url = `${B}/${w.id}/code?sinds=${Date.now() - 6e4}`;
  for (const [m, u] of [["GET", `${B}/${w.id}/werk`], ["DELETE", `${B}/${w.id}`], ["GET", url]]) assert.equal((await call(m, u, undefined, lid)).statusCode, 404);
  assert.equal((await stuur(w.id, "%PDF-1.4 x", "x.pdf", lid)).statusCode, 404);
  const mail = (van: string, t: string, date = Date.now()) => db.prepare("INSERT INTO messages (user_id, folder, from_addr, subject, body_text, date) VALUES (1,'inbox',?,?,?,?)").run(van, "Inloggen", t, date);
  mail("no-reply@voorbeeld.nl.kwaad.test", "Je code is 111111"); mail("no-reply@voorbeeld.nl", "Je code is 222222", Date.now() - 36e5); assert.equal((await doe("GET", url)).code, null);
  mail("no-reply@mail.voorbeeld.nl", "Je inlogcode is: 482913"); assert.equal((await doe("GET", url)).code, "482913");
  await doe("PATCH", `${B}/${w.id}`, { code: "zelf" }); assert.equal((await doe("GET", url)).code, null);
  assert.equal(codeUit("Bel 0201234567 of ga naar de site"), null);
});

test("woorden op een knop: gewone woorden mogen, een patroon dat kan vastlopen niet", async () => {
  await maak({ naam: "Knoppen", knoppen: "download|\\bpdf\\b|\\.pdf|bekijk factuur" });
  for (const knoppen of ["(a+)+$", "factuur(", "a||b", "[a-z]*"]) assert.equal((await call("POST", B, { naam: "X", adres: "mijn.voorbeeld.nl", knoppen })).statusCode, 400, knoppen);
});
