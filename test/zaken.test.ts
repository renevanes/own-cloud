/** Meer dan één bedrijf (src/omgevingen/zaken.ts): eigen klanten, nummers, facturen, btw, bank en bewaarmap, en niets loopt door elkaar. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zaken-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { eigenFacturen } = await import("../src/inkoop/index.js");
const { zaken } = await import("../src/omgevingen/zaken.js");
const { werkRegels } = await import("../src/assistent/werk.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "", a = 0, b = 0, prive = 0;
/** In een omgeving, zoals de webapp: die staat in een cookie. 0 = Alles. */
const vraag = (omgeving: number, method: string, url: string, payload?: unknown, type?: string) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, cookie: `omgeving=${omgeving || ""}`, ...(type ? { "content-type": type } : {}) } });
const doe = async (omgeving: number, method: string, url: string, payload?: unknown, type?: string) => { const r = await vraag(omgeving, method, url, payload, type); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body}`); return r.json(); };
const fout = async (omgeving: number, method: string, url: string, payload: unknown, code: number) => { const r = await vraag(omgeving, method, url, payload); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json().error as string; };
const gegevens = (naam: string) => ({ naam, straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
const maakKlant = async (o: number, naam: string, extra = {}) => { const k = await doe(o, "POST", "/api/klanten", { naam, plaats: "Kade 2, 3511 AA Utrecht", ...extra }); return k as { id: string; bedrijf: number }; };
const factuur = async (o: number, klant: string, prijs: number) => {
  const f = await doe(o, "POST", "/api/facturen", { klant }); await doe(o, "PATCH", `/api/facturen/${f.id}`, { datum: "2026-05-04", regels: [{ tekst: "Werk", aantal: 10_000, eenheid: "stuk", prijs, btw: "hoog" }] });
  return doe(o, "POST", `/api/facturen/${f.id}/definitief`, { vandaag: "2026-05-04" }) as Promise<{ id: string; nummer: string; bedrijf: number; excl: number }>;
};
const inkoop = (id: string, incl: number, btw: number) => db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier,nummer,datum,incl,btw,valuta,iban,categorie,betalen,gelezen,gemaakt,gewijzigd) VALUES (?,1,'bestand',?,'x.pdf','goed','Kantoorzaak',?,'2026-05-06',?,?,'EUR','','kantoor','zelf','{}',1,1)").run(id, Number(id.slice(0, 3)), id.slice(0, 4), incl, btw);
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe(0, "PUT", "/api/gebruik", { soort: "zelfstandige" });
  const s = await doe(0, "GET", "/api/omgevingen"); [prive, a] = s.lijst.map((o: { id: number }) => o.id);
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let bakker = "", eerste: Awaited<ReturnType<typeof factuur>>, kapper: { id: string; bedrijf: number }, tweede: Awaited<ReturnType<typeof factuur>>;
test("met één bedrijf is er niets te kiezen", async () => {
  await doe(0, "PUT", "/api/facturen/bedrijf", gegevens("Zaak A")); const k = await maakKlant(0, "Bakker"); bakker = k.id; assert.equal(k.bedrijf, undefined);
  eerste = await factuur(0, bakker, 100_00); assert.match(eerste.nummer, /^2026-0*1$/); assert.equal(eerste.bedrijf, undefined);
  await doe(0, "GET", "/api/geld/btw?jaar=2026&kwartaal=2"); await doe(prive, "GET", "/api/geld/jaar?jaar=2026&vandaag=2026-06-01");
});

test("wat er al was, blijft bij het eerste bedrijf, en het tweede begint leeg met eigen nummers", async () => {
  b = (await doe(0, "POST", "/api/omgevingen", { naam: "Zaak B", soort: "bedrijf", kleur: "#aa3300" })).id; assert.deepEqual(zaken(1).map((z) => [z.id, z.maker]), [[a, 1], [b, -b]]);
  assert.deepEqual((await doe(b, "GET", "/api/klanten")).items, []); assert.equal((await doe(a, "GET", "/api/klanten")).items.length, 1);
  assert.equal((await doe(b, "GET", "/api/facturen")).items.length, 0); assert.equal((await doe(a, "GET", "/api/facturen")).items.length, 1);
  const leeg = await doe(b, "GET", "/api/facturen/bedrijf"); assert.deepEqual([leeg.naam, leeg.iban, leeg.compleet], ["Zaak B", "", false]);
  await doe(b, "PUT", "/api/facturen/bedrijf", gegevens("Zaak B")); assert.equal((await doe(a, "GET", "/api/facturen/bedrijf")).naam, "Zaak A");
  kapper = await maakKlant(b, "Kapper"); assert.equal(kapper.bedrijf, b); await doe(b, "POST", "/api/uren", { klant: kapper.id, dag: "2026-05-05", minuten: 60 });
  tweede = await factuur(b, kapper.id, 500_00); assert.match(tweede.nummer, /^2026-0*1$/); assert.equal(tweede.bedrijf, b);
  assert.equal(JSON.parse(db.prepare("SELECT kop FROM facturen WHERE id = ?").pluck().get(tweede.id) as string).bedrijf.naam, "Zaak B");
  // De klant bepaalt wie de factuur maakt, niet wat er open staat.
  const f = await doe(a, "POST", "/api/facturen", { klant: kapper.id }); assert.equal(f.bedrijf, b); await doe(a, "DELETE", `/api/facturen/${f.id}`);
  const o = await doe(0, "POST", "/api/offertes", { klant: kapper.id }); assert.equal(o.bedrijf, b); assert.equal((await doe(a, "GET", "/api/offertes")).items.length, 0); await doe(0, "DELETE", `/api/offertes/${o.id}`);
  assert.deepEqual([(await doe(0, "GET", "/api/facturen")).items.length, (await doe(0, "GET", "/api/klanten")).items.length], [2, 2]);
  assert.deepEqual([(await doe(a, "GET", "/api/uren")).totaal, (await doe(b, "GET", "/api/uren")).totaal], [0, 1]);
});

test("btw, je jaar en de bank gaan altijd over één bedrijf", async () => {
  const btw = async (o: number) => (await doe(o, "GET", "/api/geld/btw?jaar=2026&kwartaal=2")).vakken.find((v: { vak: string }) => v.vak === "1a").omzet; assert.deepEqual([await btw(a), await btw(b)], [100, 500]);
  for (const url of ["/api/geld/btw?jaar=2026&kwartaal=2", "/api/geld/jaar?jaar=2026&vandaag=2026-06-01", "/api/bank", "/api/boekhouden", "/api/aanleveren?jaar=2026&kwartaal=2", "/api/facturen/bedrijf"]) for (const o of [0, prive]) assert.equal(await fout(o, "GET", url, undefined, 428), "Kies eerst een bedrijf.");
  const alles = await doe(0, "GET", "/api/geld?vandaag=2026-06-01"); assert.equal(alles.btw, null); assert.equal(alles.ontvangen.aantal, 2); assert.equal((await doe(b, "GET", "/api/geld?vandaag=2026-06-01")).ontvangen.aantal, 1);
  await doe(b, "PUT", "/api/geld/btw", { jaar: 2026, kwartaal: 2, gedaan: true, vandaag: "2026-07-01" }); assert.ok((await doe(b, "GET", "/api/geld/btw?jaar=2026&kwartaal=2")).gedaan); assert.equal((await doe(a, "GET", "/api/geld/btw?jaar=2026&kwartaal=2")).gedaan, null);
  const jaar = await doe(b, "GET", "/api/geld/jaar?jaar=2026&vandaag=2026-08-01"); assert.deepEqual([jaar.omzet, jaar.klanten.length, jaar.let.gaten], [500_00, 1, 0]);
  const h = { zeg: (s: string) => s, dag: (d: string) => d, vandaag: "2026-06-01", maandag: "2026-06-01", vak: null, nu: Date.parse("2026-06-01") }, regels = (await werkRegels(1, "hoeveel btw moet ik betalen", ["btw"], h)).filter((r) => r.titel === "Btw");
  assert.deepEqual(regels.map((r) => r.tekst.slice(0, 7)), ["Werk. B", "Zaak B."]);
});

test("facturen van leveranciers horen bij één bedrijf en kunnen verhuizen", async () => {
  inkoop("101a0000-0000-4000-8000-000000000001", 121_00, 21_00); const aftrek = async (o: number) => (await doe(o, "GET", "/api/geld/btw?jaar=2026&kwartaal=2")).aftrek;
  assert.deepEqual([await aftrek(a), await aftrek(b)], [21, 0]); assert.equal((await doe(b, "GET", "/api/inkoop?wat=goed")).items.length, 0);
  db.prepare("INSERT INTO files (user_id, parent_id, is_folder, name, size, sha256, path, created, updated) VALUES (1, NULL, 0, 'x.pdf', 1, 'x', 'x', 1, 1)").run(); db.prepare("UPDATE inkoop SET file_id = (SELECT MAX(id) FROM files)").run();
  assert.equal((await doe(a, "PATCH", "/api/inkoop/101a0000-0000-4000-8000-000000000001", { bedrijf: b })).bedrijf, b); assert.deepEqual([await aftrek(a), await aftrek(b)], [0, 21]);
  const pad = (id: number): string => { const f = db.prepare("SELECT name, parent_id FROM files WHERE id = ?").get(id) as { name: string; parent_id: number | null }; return `${f.parent_id ? `${pad(f.parent_id)}/` : ""}${f.name}`; };
  assert.match(pad(db.prepare("SELECT file_id FROM inkoop").pluck().get() as number), /^Administratie Zaak B\/2026\/Kwartaal 2\/Inkoop\//);
  await eigenFacturen(1, Date.now() + 20_000);
  const waar = (id: string) => pad(db.prepare("SELECT file_id FROM bewaard WHERE wat = ? LIMIT 1").pluck().get(`factuur:${id}`) as number); assert.match(waar(eerste.id), /^Administratie\/2026/); assert.match(waar(tweede.id), /^Administratie Zaak B\/2026/);
  // De nieuwe map staat in de omgeving van dat bedrijf.
  assert.deepEqual((await doe(0, "GET", `/api/bestanden?omgeving=${b}`)).items.map((f: { naam: string }) => f.naam), ["Administratie Zaak B"]);
});

test("een bankrekening is van één bedrijf", async () => {
  const mt = (bedrag: string) => `:20:X\r\n:25:NL91ABNA0417164300\r\n:28C:1\r\n:60F:C260501EUR0,00\r\n:61:260506C${bedrag}NTRFNONREF\r\n:86:/NAME/Kapper/REMI/betaling\r\n:62F:C260506EUR0,00\r\n`;
  const r = await doe(b, "POST", "/api/bank", mt("605,00"), "application/octet-stream"); assert.equal(r.nieuw, 1); assert.equal(r.items[0].voorstel?.doelen[0].id, tweede.id);
  assert.equal((await doe(a, "GET", "/api/bank")).items.length, 0); const x = await vraag(a, "POST", "/api/bank", mt("1,00"), "application/octet-stream"); assert.equal(x.statusCode, 409); assert.match(x.json().error, /hoort bij Zaak B/);
});

test("een klant verhuist met zijn concepten; wat een nummer heeft, blijft waar het was", async () => {
  const c = await doe(a, "POST", "/api/facturen", { klant: bakker }); assert.equal(c.bedrijf, a);
  assert.equal((await doe(a, "PATCH", `/api/klanten/${bakker}`, { bedrijf: b })).bedrijf, b);
  assert.equal((await doe(a, "GET", `/api/facturen/${c.id}`)).bedrijf, b); assert.equal((await doe(a, "GET", `/api/facturen/${eerste.id}`)).bedrijf, a);
  const credit = await doe(b, "POST", `/api/facturen/${eerste.id}/credit`); assert.equal(credit.bedrijf, a); await doe(b, "DELETE", `/api/facturen/${credit.id}`); await doe(b, "DELETE", `/api/facturen/${c.id}`);
  await doe(b, "PATCH", `/api/klanten/${bakker}`, { bedrijf: a });
  // Dezelfde klant mag bij allebei staan, maar niet twee keer bij één.
  await doe(a, "PATCH", `/api/klanten/${bakker}`, { adressen: ["jan@bakker.test"] }); await fout(a, "POST", "/api/klanten", { naam: "Nog eens", adressen: ["jan@bakker.test"] }, 409); const dubbel = await maakKlant(b, "Bakker", { adressen: ["jan@bakker.test"] }); await doe(b, "DELETE", `/api/klanten/${dubbel.id}`);
});

test("een samenwerking heeft uren, geen facturen", async () => {
  const s = (await doe(0, "POST", "/api/omgevingen", { naam: "Project C", soort: "samenwerking", kleur: "#aa3300" })).id;
  await doe(s, "POST", "/api/uren", { klant: bakker, dag: "2026-05-07", minuten: 90 }); await doe(s, "POST", "/api/uren", { dag: "2026-05-07", minuten: 30 });
  assert.equal((await doe(s, "GET", "/api/uren")).minuten, 120); assert.equal((await doe(b, "GET", "/api/uren")).minuten, 60); assert.equal((await doe(a, "GET", "/api/uren")).minuten, 120);
  assert.equal((await doe(a, "GET", `/api/facturen/open?klant=${bakker}`)).items.length, 1);
});

test("een bedrijf met een administratie gaat niet weg; een leeg bedrijf wel, met zijn klanten naar een ander", async () => {
  assert.match(await fout(0, "DELETE", `/api/omgevingen/${a}`, { naar: b }, 409), /eerste bedrijf/); assert.match(await fout(0, "DELETE", `/api/omgevingen/${b}`, { naar: a }, 409), /eigen administratie/);
  await fout(0, "PATCH", `/api/omgevingen/${b}`, { soort: "prive" }, 409); await doe(0, "PATCH", `/api/omgevingen/${b}`, { naam: "Zaak Bee" });
  const c = (await doe(0, "POST", "/api/omgevingen", { naam: "Zaak D", soort: "bedrijf", kleur: "#aa3300" })).id, k = await maakKlant(c, "Smid"), f = await doe(c, "POST", "/api/facturen", { klant: k.id }); assert.equal(f.bedrijf, c);
  await doe(0, "DELETE", `/api/omgevingen/${c}`, { naar: b }); assert.equal((await doe(0, "GET", `/api/klanten/${k.id}`)).bedrijf, b); assert.equal((await doe(0, "GET", `/api/facturen/${f.id}`)).bedrijf, b);
  assert.equal(db.prepare("SELECT COUNT(*) FROM facturen WHERE maker NOT IN (1, ?)").pluck().get(-b), 0);
});
