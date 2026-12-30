/** Inkomende facturen: uit mail en de map Binnen, nakijken, leren, en de bewaarmap die niets kwijtraakt. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inkoop-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainInkoop } = await import("../src/inkoop/index.js");
const { childByName, addFile, uploadDir, purgeTrash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { deleteUserData } = await import("../src/users.js");
const { maakUbl } = await import("../src/facturen/ubl.js");
const { PROEF } = await import("../src/facturen/opmaak.js");
const { zoekIn } = await import("../src/zoeken.js");
const crypto = await import("node:crypto");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0, teller = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const JAAR = new Date().getFullYear(), D = (md: string) => `${JAAR}-${md}`;
const tekst = (o: { nr?: string; bedrag?: string; van?: string; iban?: string; datum?: string } = {}) => `${o.van ?? "Voorbeeld Energie B.V."}\nFactuur\nFactuurnummer: ${o.nr ?? "F-2026-00123"}\nFactuurdatum: ${o.datum ?? D("02-05")}\nKvK 12345678 IBAN ${o.iban ?? "NL91 ABNA 0417 1643 00"}\nBTW 21% € 21,00\nTotaal te betalen € ${o.bedrag ?? "121,00"}`;
/** Een mail met bijlagen, en de tekst zoals documenttekst.ts die erbij zet. */
function mail(bijlagen: [string, string, string?][], o: { van?: string; naam?: string; onderwerp?: string; map?: string; dag?: string; wie?: number } = {}) {
  const m = Number(db.prepare("INSERT INTO messages (user_id, message_id, folder, from_addr, from_name, to_addrs, subject, date) VALUES (?,?,?,?,?,?,?,?)").run(o.wie ?? 1, `<${++teller}@x>`, o.map ?? "inbox", o.van ?? "facturen@energie.test", o.naam ?? "Voorbeeld Energie", "[]", o.onderwerp ?? "Je factuur", Date.parse(o.dag ?? D("02-06"))).lastInsertRowid);
  const ids = bijlagen.map(([naam, t, inhoud]) => {
    const rel = `att/${++teller}`; fs.mkdirSync(path.join(tmp, "att"), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), inhoud ?? `%PDF ${teller}`);
    const a = Number(db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?,?,'application/pdf',9,?)").run(m, naam, rel).lastInsertRowid);
    db.prepare("INSERT INTO bijlage_tekst (id,message_id,user_id,naam,text,updated) VALUES (?,?,?,?,?,1)").run(a, m, o.wie ?? 1, naam, t); return a;
  });
  return { m, ids };
}
const lijst = async (wat = "nieuw", token = eigenaar) => { await drainInkoop(); return doe("GET", `/api/inkoop?wat=${wat}`, undefined, token); };
const eerste = async () => { const l = await lijst(); assert.equal(l.items.length, 1, JSON.stringify(l)); return doe("GET", `/api/inkoop/${l.items[0].id}`); };
const inMap = (...delen: string[]) => { let op: number | null = null; for (const d of delen) { const f = childByName(1, op, d); if (!f) return undefined; op = f.id; } return getFile(op!); };
function bestand(naam: string, map: number, t: string | null, inhoud = `x${++teller}`, wie = 1) {
  const dir = uploadDir(), f = path.join(dir, "0"), sha256 = crypto.createHash("sha256").update(inhoud).digest("hex"); fs.writeFileSync(f, inhoud);
  const r = addFile(f, { owner: wie, parent: map, name: naam, size: inhoud.length, sha256 }).file; if (t !== null) db.prepare("INSERT INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,?,?,'done',?,1,1)").run(r.id, wie, sha256, t); return r;
}

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  lidId = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of ["bewaard", "inkoop", "inkoop_gezien", "inkoop_leer", "leveranciers", "meldingen", "file_text", "files", "attachments", "messages", "facturen", "klanten"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een factuur uit je mail nakijken: hij komt in de bewaarmap en ligt vast", async () => {
  mail([["Factuur 123.pdf", tekst()], ["Algemene voorwaarden.pdf", "Algemene voorwaarden\nArtikel 1. Definities en toepasselijkheid van deze voorwaarden."]]);
  mail([["Factuur 9.pdf", tekst({ nr: "OUD-0009" })]], { dag: `${JAAR - 2}-12-30` }); // tot en met maart telt ook het vorige jaar nog mee
  mail([["Factuur 8.pdf", tekst({ nr: "ZELF-0008" })]], { map: "sent" });
  const r = await eerste(); assert.deepEqual([r.leverancier, r.nummer, r.datum, r.incl, r.btw, r.iban, r.anderIban, r.dubbel], ["Voorbeeld Energie", "F-2026-00123", D("02-05"), 12100, 2100, "NL91ABNA0417164300", false, null]);
  assert.equal((await call("GET", `/api/inkoop/${r.id}/document/x.pdf`)).statusCode, 200);
  const g = await doe("POST", `/api/inkoop/${r.id}/goed`, { categorie: "kantoor" }); assert.equal(g.status, "goed"); assert.equal(g.tot, `${JAAR + 7}-12-31`);
  const f = inMap("Administratie", String(JAAR), "Kwartaal 1", "Inkoop", `${D("02-05")} Voorbeeld Energie F-2026-00123.pdf`)!; assert.equal(f.id, g.bestand);
  assert.match(await fout(423, "DELETE", `/api/bestanden/${f.id}`), /bewaren/); assert.match(await fout(423, "DELETE", `/api/bestanden/${inMap("Administratie")!.id}`), /In deze map/);
  assert.throws(() => { const d = uploadDir(), t = path.join(d, "0"); fs.writeFileSync(t, "anders"); addFile(t, { owner: 1, parent: f.parent_id, name: f.name, size: 6, sha256: "a".repeat(64) }, true); }, /bewaren/); assert.equal(getFile(f.id)!.sha256, f.sha256);
  // Weggooien van de mail raakt hem niet; de datum wijzigen verhuist hij mee.
  await doe("PATCH", `/api/inkoop/${r.id}`, { datum: D("05-01") }); assert.equal(inMap("Administratie", String(JAAR), "Kwartaal 2", "Inkoop", `${D("05-01")} Voorbeeld Energie F-2026-00123.pdf`)!.id, f.id);
  assert.match((await call("GET", `/api/inkoop/export.csv?jaar=${JAAR}&kwartaal=2`)).body, /Voorbeeld Energie;F-2026-00123;121;21;EUR/);
  // Op eigen verzoek kan het wel, en weer terug.
  await doe("DELETE", `/api/inkoop/${r.id}`); assert.ok(getFile(f.id)!.deleted_at); await doe("POST", `/api/inkoop/${r.id}/terug`, {}); await doe("POST", `/api/inkoop/${r.id}/goed`, {}); assert.equal(getFile(f.id)!.deleted_at, null); await fout(423, "DELETE", `/api/bestanden/${f.id}`);
});

test("pdf en e-factuur in één mail worden er één, met de gegevens uit de e-factuur", async () => {
  const xml = maakUbl({ ...PROEF, nummer: "2027-0042", datum: D("03-01"), vervalt: D("03-15"), bedrijf: { ...PROEF.bedrijf, naam: "Jansen & Zn.", iban: "NL91ABNA0417164300", btw: "NL123456789B01", kvk: "12345678" } }, Buffer.from("%PDF"));
  for (const volgorde of [0, 1]) {
    const b: [string, string, string?][] = [["2027-0042.pdf", "Jansen & Zn.\nFactuur 2027-0042\nTotaal 1,00 en nog wat tekst zodat het lang genoeg is"], ["2027-0042.xml", "x", xml]]; mail(volgorde ? b.reverse() : b, { naam: "Jansen" });
    const r = await eerste(); assert.deepEqual([r.nummer, r.datum, r.vervalt, r.efactuur, r.naam], ["2027-0042", D("03-01"), D("03-15"), true, "2027-0042.pdf"]); assert.ok(r.incl > 100);
    await doe("POST", `/api/inkoop/${r.id}/goed`, {}); const map = inMap("Administratie", String(JAAR), "Kwartaal 1", "Inkoop")!.id; assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE parent_id = ?").pluck().get(map), 2);
    assert.equal(db.prepare("SELECT COUNT(*) FROM bewaard").pluck().get(), 2); for (const t of ["bewaard", "inkoop", "leveranciers", "files"]) db.prepare(`DELETE FROM ${t}`).run();
  }
});

test("een ander rekeningnummer, een dubbele factuur en een herinnering vallen op", async () => {
  mail([["Factuur a.pdf", tekst({ nr: "F-1001" })]]); await doe("POST", `/api/inkoop/${(await eerste()).id}/goed`, {});
  mail([["Factuur a.pdf", tekst({ nr: "F-1001" })]], { onderwerp: "Herinnering" }); let l = await lijst(); assert.equal(l.items.length, 0); assert.equal(l.stand.over, 1);
  mail([["Factuur b.pdf", tekst({ nr: "F-1001", bedrag: "99,00", iban: "BE68 5390 0754 7034" })]]); const r = await eerste(); assert.equal(r.anderIban, true); assert.equal(r.dubbel.nummer, "F-1001");
  await doe("POST", `/api/inkoop/${r.id}/geen`, { leer: true }); assert.equal(db.prepare("SELECT COUNT(*) FROM inkoop_leer").pluck().get(), 0, "van een dubbele leren we niets");
  mail([["Factuur c.pdf", tekst({ nr: "F-1002" })]]); assert.equal((await eerste()).anderIban, false);
});

test("leren: de juiste velden, de naam, de soort, en wat geen factuur is", async () => {
  const water = (n: number, dag: string, b: string) => `Voorbeeld Water\nOns kenmerk W/2026/${n}\nDocument opgesteld ${dag}\nKlant 998877\nBedrag dat wij van u ontvangen € ${b}`;
  mail([["water rekening 1.pdf", water(345, `7-1-${JAAR}`, "33,40")]], { van: "noreply@water.test", naam: "noreply" }); mail([["water rekening 2.pdf", water(346, `7-2-${JAAR}`, "35,40")]], { van: "noreply@water.test", naam: "noreply" });
  const l = await lijst(), r = l.items[0]; assert.equal(l.items.length, 2);
  await doe("POST", `/api/inkoop/${r.id}/goed`, { leverancier: "Waterbedrijf", nummer: "W/2026/345", datum: D("01-07"), incl: 3340, categorie: "huur" });
  assert.equal((await doe("GET", `/api/inkoop/${l.items[1].id}`)).leverancier, "Waterbedrijf");
  mail([["water rekening 3.pdf", water(402, `7-3-${JAAR}`, "41,15")]], { van: "noreply@water.test", naam: "noreply" }); await drainInkoop();
  const n = (await lijst()).items.at(-1); assert.deepEqual([n.leverancier, n.nummer, n.datum, n.incl, n.categorie], ["Waterbedrijf", "W/2026/402", D("03-07"), 4115, "huur"]);
  assert.deepEqual((await doe("GET", "/api/inkoop/leveranciers")).items.map((x: any) => [x.naam, x.facturen, x.incl]), [["Waterbedrijf", 1, 3340]]);
  const rapport = "Verbruiksoverzicht nota\nUw verbruik in deze maand was 230 kWh. Totaal € 45,00";
  mail([["verbruik 1.pdf", rapport]], { van: "x@meter.test", naam: "Meter", onderwerp: "Je overzicht" }); const v = (await lijst()).items.at(-1); assert.equal(v.leverancier, "Meter"); await doe("POST", `/api/inkoop/${v.id}/geen`, { leer: true });
  mail([["verbruik 2.pdf", rapport]], { van: "x@meter.test", naam: "Meter", onderwerp: "Je overzicht" }); assert.ok(!(await lijst()).items.some((x: any) => x.leverancier === "Meter"));
  assert.equal((await lijst("over")).items.filter((x: any) => x.leverancier === "Meter").length >= 1, true, "je kunt hem altijd terugvinden");
});

test("de map Binnen: scans, foto's en bestanden van je computer; het bestand verhuist", async () => {
  const { map } = await doe("POST", "/api/inkoop/binnen", {}); assert.equal((await doe("POST", "/api/inkoop/binnen", {})).map, map);
  const pdf = bestand("bon.pdf", map, "Bakkerij Jansen B.V.\nKassabon\nBon 48213\nDatum 3-4-" + JAAR + "\nTotaal € 12,50"), wacht = bestand("wacht.pdf", map, null); bestand("foto.jpg", map, null); bestand("lijst.txt", map, null);
  const l = await lijst(); assert.equal(l.items.length, 2); assert.equal(l.stand.lezen, 1, "de tekst van wacht.pdf komt nog"); assert.deepEqual([l.items[0].incl, l.items[0].datum], [1250, D("04-03")]);
  assert.match(await fout(400, "POST", `/api/inkoop/${l.items[1].id}/goed`, {}), /van wie/); assert.match(await fout(400, "POST", `/api/inkoop/${l.items[1].id}/goed`, { leverancier: "Kiosk" }), /totaalbedrag/);
  await doe("POST", `/api/inkoop/${l.items[1].id}/goed`, { leverancier: "Kiosk/Station", incl: 300 }); assert.ok(db.prepare("SELECT 1 FROM files WHERE name LIKE '% Kiosk-Station.jpg'").get());
  await doe("POST", `/api/inkoop/${l.items[0].id}/goed`, { leverancier: "Bakkerij Jansen" }); assert.notEqual(getFile(pdf.id)!.parent_id, map); assert.equal(getFile(wacht.id)!.parent_id, map);
  // Twee keer dezelfde naam op dezelfde dag botst niet.
  const nog = bestand("bon.pdf", map, "Bakkerij Jansen B.V.\nBon 48213\nDatum 3-4-" + JAAR + "\nTotaal € 12,50"); const r = (await lijst()).items[0]; assert.ok((await doe("GET", `/api/inkoop/${r.id}`)).dubbel); await doe("POST", `/api/inkoop/${r.id}/goed`, {}); assert.match(getFile(nog.id)!.name, /\(2\)\.pdf$/);
});

test("je eigen definitieve facturen komen vanzelf in de bewaarmap, één keer", async () => {
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio Test", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00" });
  const k = await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", plaats: "Dorpsstraat 1, 1234 AB Zeist" }), f = await doe("POST", "/api/facturen", { klant: k.id }); await doe("PATCH", `/api/facturen/${f.id}`, { regels: [{ tekst: "Advies", aantal: 10000, eenheid: "stuk", prijs: 10000, btw: "hoog" }] });
  await drainInkoop(); assert.equal(inMap("Administratie"), undefined); const v = await doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: D("08-20") });
  await drainInkoop(); await drainInkoop(); const map = inMap("Administratie", String(JAAR), "Kwartaal 3", "Verkoop")!; assert.deepEqual(db.prepare("SELECT name FROM files WHERE parent_id = ? ORDER BY name").pluck().all(map.id), [`${D("08-20")} Bakkerij Jansen ${v.nummer}.pdf`, `${D("08-20")} Bakkerij Jansen ${v.nummer}.xml`]);
  await fout(423, "DELETE", `/api/bestanden/${map.id}`);
  mail([["mijn factuur.pdf", tekst({ nr: v.nummer })]], { van: "klant@jansen.test" }); assert.equal((await lijst()).items.length, 0, "je eigen factuur is geen inkoop");
});

test("iedereen ziet alleen zijn eigen facturen; een ander kijkt pas in zijn mail als hij dat aanzet", async () => {
  mail([["Factuur 1.pdf", tekst()]], { wie: lidId }); assert.equal((await lijst("nieuw", lid)).items.length, 0);
  await doe("PUT", "/api/inkoop/keuzes", { mail: true }, lid); const r = (await lijst("nieuw", lid)).items[0]; assert.equal((await lijst()).items.length, 0);
  for (const [m, u, b] of [["GET", ""], ["PATCH", "", {}], ["POST", "/goed", {}], ["POST", "/geen", {}], ["POST", "/terug", {}], ["DELETE", ""], ["GET", "/document/x.pdf"]] as const) await fout(404, m, `/api/inkoop/${r.id}${u}`, b);
  for (const [token, n] of [[lid, 1], [eigenaar, 0]] as const) assert.equal((await zoekIn("inkoop", token === lid ? lidId : 1, ["energie", "00123"], 5)).totaal, n);
  await doe("POST", `/api/inkoop/${r.id}/goed`, {}, lid); db.transaction(() => deleteUserData(lidId))(); for (const t of ["inkoop", "inkoop_gezien", "leveranciers", "bewaard", "inkoop_leer"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(lidId), 0, t);
});

test("er komt één melding, en niet bij de eerste keer", async () => {
  mail([["Factuur 1.pdf", tekst({ nr: "F-2001" })]]); await drainInkoop(); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 0);
  mail([["Factuur 2.pdf", tekst({ nr: "F-2002" })]]); await drainInkoop(); const m = db.prepare("SELECT * FROM meldingen").all() as any[]; assert.equal(m.length, 1); assert.match(m[0].titel, /2 facturen/); purgeTrash();
});
