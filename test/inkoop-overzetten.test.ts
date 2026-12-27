/** Facturen verhuizen uit René Tools: de lijst lezen, pdf's op vingerafdruk koppelen, en natellen wat er mist. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "overzetten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainInkoop } = await import("../src/inkoop/index.js");
const { leesDossier } = await import("../src/inkoop/overzetten.js"), { leesCsv } = await import("../src/csv.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const O = "/api/inkoop-overzetten", sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const stuur = async (inhoud: string, naam = "F.pdf") => (await app.inject({ method: "POST", url: `${O}/pdf`, headers: { authorization: `Bearer ${eigenaar}`, "content-type": "multipart/form-data; boundary=x" },
  payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/pdf\r\n\r\n${inhoud}\r\n--x--\r\n` })).json();
/** Precies de kop die Tools schrijft (FacturenDossier.csv). */
const KOP = "\ufeffOpgehaald;Leverancier;Bestand;Factuurnummer;Factuurdatum;Bedrag;Btw;Uiterste betaaldatum;Betaald op;Categorie;Notitie;Bron;Afzender;Onderwerp;Plekken;Aangeleverd;SHA-256;Btw 21%;Btw 9%;Btw 0%;Betaalwijze\r\n";
const regel = (pdf: string, o: { lev?: string; naam?: string; nr?: string; datum?: string; bedrag?: string; btw?: string; betaald?: string; cat?: string; notitie?: string; bron?: string; wijze?: string } = {}) =>
  `2025-03-01 10:00;${o.lev ?? "Voorbeeld Telecom"};${o.naam ?? "F.pdf"};${o.nr ?? ""};${o.datum ?? ""};${o.bedrag ?? ""};${o.btw ?? ""};;${o.betaald ?? ""};${o.cat ?? ""};${o.notitie ?? ""};${o.bron ?? "mail"};;;in de app;;${sha(pdf)};;;;${o.wijze ?? ""}\r\n`;
/** Doet alsof de tekst uit de pdf gelezen is. */
const gelezen = (pdf: string, tekst: string) => { const f = db.prepare("SELECT id, sha256 FROM files WHERE sha256 = ? AND deleted_at IS NULL ORDER BY id DESC").get(sha(pdf)) as { id: number; sha256: string }; assert.ok(f); db.prepare("INSERT OR REPLACE INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,1,?,'done',?,1,1)").run(f.id, f.sha256, tekst); };
const factuur = (nr: string, bedrag: string) => `Uw rekening\nFactuur\nFactuurnummer: ${nr}\nFactuurdatum: 05-02-2025\nTotaal inclusief btw € ${bedrag}\n`;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de lijst: aanhalingstekens, puntkomma's in een cel, Excel-veilig en verkeerde bestanden", () => {
  assert.deepEqual(leesCsv('a;"b;""c""";d\r\n;;\r\n\r\n'), [["a", 'b;"c"', "d"], ["", "", ""]]);
  const [r] = leesDossier(KOP + regel("x", { lev: '"Jansen; Zoon"', nr: "'-12", datum: "2025-02-05", bedrag: "-121,5", btw: "onzin", cat: "Internet en telefoon", wijze: "Pin" }));
  assert.deepEqual([r.leverancier, r.nummer, r.datum, r.incl, r.btw, r.categorie, r.voldaan], ["Jansen; Zoon", "-12", "2025-02-05", -12150, null, "telefoon", true]);
  assert.throws(() => leesDossier("Datum;Bedrag\r\n1;2\r\n"), /niet de lijst/);
  assert.equal(leesDossier(KOP + "a;b;c\r\n").length, 0);
});

test("verhuizen: goed is meteen bewaard, twijfel kijk je na, en wat mist staat in de lijst", async () => {
  const p = ["%PDF-1.4 een", "%PDF-1.4 twee", "%PDF-1.4 drie", "%PDF-1.4 vier"];
  const lijst = KOP + regel(p[0], { nr: "T-1", datum: "2025-02-05", bedrag: "121,00", btw: "21,00", betaald: "2025-02-20", cat: "Telefoon", notitie: "Zakelijk", bron: "website" }) + regel(p[1], { nr: "T-2", datum: "2025-03-05", bedrag: "99,00", cat: "Feest" }) + regel(p[2], { lev: "Bouwmarkt" }) + regel(p[3], { lev: "Verzekeraar", nr: "V-9", datum: "2025-01-02", bedrag: "10,00" });
  let s = await doe("POST", `${O}/lijst`, { tekst: lijst }); assert.deepEqual([s.totaal, s.klaar, s.mist.length], [4, 0, 4]); assert.deepEqual(s.websites, ["Voorbeeld Telecom"]);
  assert.deepEqual(await stuur(p[0]), { uitslag: "nieuw" }); assert.deepEqual(await stuur(p[0]), { uitslag: "gehad" }); assert.deepEqual(await stuur("%PDF-1.4 vreemd"), { uitslag: "onbekend" });
  await stuur(p[1]); await stuur(p[2], "bon.pdf"); s = await doe("GET", O); assert.deepEqual([s.lezen, s.mist.map((m: { leverancier: string }) => m.leverancier)], [3, ["Verzekeraar"]]);
  gelezen(p[0], factuur("T-1", "121,00")); gelezen(p[1], factuur("T-2", "88,00")); gelezen(p[2], "Een bon zonder gegevens");
  await drainInkoop(10_000); s = await doe("GET", O); assert.deepEqual([s.klaar, s.nakijken, s.lezen, s.mist.length], [1, 2, 0, 1]);
  const goed = (await doe("GET", "/api/inkoop?wat=goed")).items; assert.equal(goed.length, 1); const g = await doe("GET", `/api/inkoop/${goed[0].id}`);
  assert.deepEqual([g.leverancier, g.nummer, g.incl, g.btw, g.betaald, g.categorie, g.notitie], ["Voorbeeld Telecom", "T-1", 12100, 2100, "2025-02-20", "telefoon", "Zakelijk"]); assert.ok(g.tot >= "2032", "ligt vast");
  const nieuw = (await doe("GET", "/api/inkoop?wat=nieuw")).items as { id: string; nummer: string; incl: number | null; leverancier: string }[], t2 = nieuw.find((r) => r.nummer === "T-2")!; assert.equal(t2.incl, 9900, "wat Tools wist, maar het bedrag verschilt dus kijk jij"); assert.ok(nieuw.some((r) => r.leverancier === "Bouwmarkt"));
  assert.match((await doe("GET", `/api/inkoop/${t2.id}`)).notitie, /Feest/);
  await doe("POST", `/api/inkoop/${t2.id}/goed`, {}); assert.equal((await doe("GET", O)).klaar, 2);
  s = await doe("POST", `${O}/lijst`, { tekst: lijst }); assert.deepEqual([s.totaal, s.klaar], [4, 2], "dezelfde lijst nog eens verandert niets");
});

test("stond hij hier al, dan komt hij er niet dubbel bij", async () => {
  const p = "%PDF-1.4 vijf", q = "%PDF-1.4 zes";
  // Dezelfde factuur als T-1, maar een andere pdf: gekoppeld aan de goede, zonder pdf te vragen.
  let s = await doe("POST", `${O}/lijst`, { tekst: KOP + regel(p, { nr: "t 1", datum: "2025-02-05", bedrag: "121,00" }) }); assert.deepEqual([s.totaal, s.klaar], [5, 3]);
  // Ergens in Bestanden: die pakken we zelf, en het origineel blijft staan.
  const r = await app.inject({ method: "POST", url: "/api/bestanden/upload", headers: { authorization: `Bearer ${eigenaar}`, "content-type": "multipart/form-data; boundary=x" }, payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="oud.pdf"\r\nContent-Type: application/pdf\r\n\r\n${q}\r\n--x--\r\n` }); assert.equal(r.statusCode, 200, r.body);
  s = await doe("POST", `${O}/lijst`, { tekst: KOP + regel(q, { nr: "Z-6", datum: "2025-04-01", bedrag: "5,00" }) }); assert.equal(s.lezen, 1);
  gelezen(q, factuur("Z-6", "5,00")); await drainInkoop(10_000); assert.equal((await doe("GET", O)).klaar, 4);
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE sha256 = ? AND deleted_at IS NULL").pluck().get(sha(q)), 2);
  assert.equal((await doe("GET", "/api/inkoop?wat=goed")).items.length, 3);
});

test("een ander ziet jouw lijst niet, en klaar haalt alleen de lijst weg", async () => {
  assert.notEqual((await call("GET", O, undefined, lid)).json().totaal, 6);
  await doe("DELETE", O); assert.equal((await doe("GET", O)).totaal, 0); assert.equal((await doe("GET", "/api/inkoop?wat=goed")).items.length, 3);
});
