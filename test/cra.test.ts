/** De papieren voor de Cyber Resilience Act (cra/): kloppen de ingangen met wat er echt open staat, bestaat het bewijs, en staat alles wat de wet vraagt in het dossier. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openAdressen } from "./helpers/ingangen.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-cra-")), REPO = path.resolve(import.meta.dirname, "..");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "x.test", MAIL_FROM: "owner@x.test" });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const haal = (p: string) => import(new URL(`../${p}`, import.meta.url).href) as Promise<any>;
const { WEB, POORTEN, TOESTEMMINGEN, APPDELEN } = await haal("cra/ingangen.mjs"), { RISICOS, niveau } = await haal("cra/risicos.mjs"), { EISEN } = await haal("cra/eisen.mjs"), product = await haal("cra/product.mjs");
const cra = await haal("scripts/cra.mjs"), belofte = await haal("web/shared/cra.js");
const HULP = "Zet het in cra/ingangen.mjs (uitleg: cra/LEESMIJ.md).";

/** Hoort dit adres bij een ingang uit de lijst? Alles onder een genoemd adres telt mee; "*" is alleen de webapp zelf. */
const hoortBij = (route: string, adres: string) => {
  const r = route === "*" ? "*" : route.replace(/\*$/, "").toLowerCase(), a = adres.toLowerCase();
  return r === a || (a !== "*" && r.startsWith(`${a}/`));
};

async function naast(deel: string, app: Parameters<typeof openAdressen>[0]) {
  const echt = await openAdressen(app), lijst: string[] = WEB.filter((i: any) => i.deel === deel).flatMap((i: any) => i.adressen);
  assert.deepEqual(echt.filter((r) => !lijst.some((a) => hoortBij(r, a))), [], `Dit adres antwoordt zonder inloggen en staat nog niet in de lijst. ${HULP}`);
  assert.deepEqual(lijst.filter((a) => !echt.some((r) => hoortBij(r, a))), [], "Deze ingang bestaat niet meer. Haal hem uit cra/ingangen.mjs.");
}

test("elke ingang van je cloud, de Dienst, de adressendienst en een leeg kastje staat in de lijst", async () => {
  const { buildApp } = await import("../src/server.js"), { setPassword } = await import("../src/auth.js"), { db } = await import("../src/db.js");
  const app = await buildApp(); setPassword("een-lang-proefwachtwoord"); await app.ready();
  try { await naast("server", app); } finally { await app.close(); db.close(); }
  const { createBroker } = await import("../src/broker/app.js"), { loadConfig } = await import("../src/broker/config.js");
  const dienst = await createBroker(loadConfig({ BROKER_DATA_DIR: path.join(tmp, "dienst"), BROKER_PUBLIC_URL: "https://dienst.test", BROKER_LIST_URL: "uit", BROKER_COMPANY_NAME: "Proef B.V." }), { zonderSlot: true });
  try { await dienst.app.ready(); await naast("dienst", dienst.app); } finally { await dienst.close(); }
  const { createAdressen } = await import("../src/adressen/app.js"), { loadAdresConfig } = await import("../src/adressen/config.js");
  const adressen = await createAdressen(loadAdresConfig({ ADRES_DATA_DIR: path.join(tmp, "adressen") }));
  try { await adressen.app.ready(); await naast("adressen", adressen.app); } finally { await adressen.close(); }
  const kastje = (await (await import("../src/kastje/begin.js")).beginApp(path.join(tmp, "leeg", "cluster.json"), path.join(tmp, "leeg"))).app;
  try { await kastje.ready(); await naast("kastje", kastje); } finally { await kastje.close(); }
});

test("poorten, toestemmingen en open delen van de app staan in de lijst", async () => {
  const { portsFor } = await import("../src/cluster/firewall.js"), poorten = (soort: string) => POORTEN.filter((p: any) => soort === "data" || p.soort === "alle").map((p: any) => p.poort).sort((a: number, b: number) => a - b);
  for (const soort of ["data", "witness"]) assert.deepEqual(poorten(soort), portsFor(soort, 7946).sort((a, b) => a - b), HULP);
  const m = fs.readFileSync(path.join(REPO, "android/app/src/main/AndroidManifest.xml"), "utf8");
  const rechten = [...m.matchAll(/<uses-permission[^>]*android:name="android\.permission\.([^"]+)"/g)].map((x) => x[1]).sort();
  assert.deepEqual(TOESTEMMINGEN.flatMap((t: any) => t.rechten).sort(), rechten, `De app vraagt iets anders van de telefoon dan er in de lijst staat. ${HULP}`);
  const delen = [...m.matchAll(/<(?:activity|activity-alias|service|receiver|provider)\s([^>]*)>/g)].filter((x) => /android:exported="true"/.test(x[1])).map((x) => /android:name="\.?([^"]+)"/.exec(x[1])![1]).sort();
  assert.deepEqual(APPDELEN.flatMap((a: any) => a.delen).sort(), delen, `Een andere app kan een deel van onze app aanroepen dat niet in de lijst staat. ${HULP}`);
});

test("elk risico en elke eis is ingevuld, en het bewijs bestaat", () => {
  const ids = RISICOS.map((r: any) => r.id), eisen = EISEN.map((e: any) => e.id);
  assert.equal(new Set(ids).size, ids.length); assert.equal(new Set(eisen).size, eisen.length);
  // Bijlage I: deel I punt 1 en 2a tot en met 2m, deel II punt 1 tot en met 8.
  assert.deepEqual(eisen, ["1", ..."abcdefghijklm"].map((x, i) => (i ? `2${x}` : x)).concat([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `II.${n}`)));
  const bestaat = (b: string, bij: string) => assert.ok(fs.existsSync(path.join(REPO, b)), `${bij}: ${b} bestaat niet meer. Verwijs naar het bestand waar het nu staat, of pas de maatregel aan (cra/LEESMIJ.md)`);
  for (const r of RISICOS) {
    assert.ok(r.naam && r.wat && r.rest && r.maatregelen.length, r.id);
    for (const s of [r.voor, r.na]) assert.ok([1, 2, 3].includes(s.kans) && [1, 2, 3].includes(s.gevolg), r.id);
    assert.ok(r.na.kans * r.na.gevolg <= r.voor.kans * r.voor.gevolg, r.id); assert.notEqual(niveau(r.na), "hoog", `${r.id}: een hoog risico na de maatregelen mag niet zo uitgegeven worden`);
    for (const e of r.eisen) assert.ok(eisen.includes(e), `${r.id}: ${e}`);
    for (const m of r.maatregelen) { assert.ok(m.bewijs.length, `${r.id}: ${m.wat}`); for (const b of m.bewijs) bestaat(b, r.id); }
  }
  for (const e of EISEN) for (const b of e.bewijs) bestaat(b, `eis ${e.id}`);
  for (const g of product.GEBRUIKERS) for (const b of g.waar) bestaat(b, `informatie ${g.nr}`);
  for (const d of product.DELEN) for (const b of d.code) bestaat(b, d.id);
  for (const i of [...WEB, ...POORTEN, ...TOESTEMMINGEN, ...APPDELEN]) { assert.ok(i.risicos.length, i.naam); for (const r of i.risicos) assert.ok(ids.includes(r), `${i.naam}: risico ${r}`); }
});

test("het contactadres is overal hetzelfde, en een maker of handtekening is nooit verzonnen", () => {
  for (const f of ["SECURITY.md", "src/meldadres.ts"]) assert.ok(fs.readFileSync(path.join(REPO, f), "utf8").includes(product.MAKER.contact), f);
  if (belofte.VERKLARING) for (const k of ["versie", "datum", "plaats", "naam", "functie"]) assert.ok(belofte.VERKLARING[k], k);
  if (belofte.VERKLARING) assert.ok(product.MAKER.adres && belofte.GEKOZEN, "tekenen kan pas als het adres en de termijn vaststaan");
});

test("de datum tot wanneer er updates komen hangt aan de uitgave, en staat stil als het product stopt", () => {
  assert.equal(belofte.updatesTot("2026-12-30", null), "2031-12-31"); assert.equal(belofte.updatesTot("2027-01-01", null), "2032-12-31");
  assert.equal(belofte.updatesTot("2030-05-01", "2031-12-31"), "2031-12-31"); assert.equal(belofte.updatesTot(undefined, null), null);
  assert.ok(belofte.JAREN >= 5, "de wet vraagt in de regel minstens vijf jaar");
});

const onderdelen = [{ name: "a", version: "1", properties: [{ value: "server" }] }];
const nu = () => cra.stand({ versie: "2.0", datum: "2027-03-01", commit: "c".repeat(40), onderdelen });
test("het verschil met de vorige versie: gewoon, te beoordelen, en dat blijft staan tot er een oordeel is", () => {
  assert.equal(cra.vergelijk(null, nu()).eerste, true);
  const gelijk = cra.vergelijk(nu(), nu()); assert.deepEqual([gelijk.gewoon, gelijk.open], [[], []]);
  // Een nieuwe ingang en een nieuw onderdeel, onder risico's die er al stonden.
  const oud = nu(); delete oud.ingangen["web:keuken"]; oud.ingangen["web:links"].open.pop(); oud.onderdelen = { a: "0.9", b: "1" };
  const v = cra.vergelijk(oud, nu()); assert.deepEqual(v.open, []); assert.equal(v.gewoon.length, 4, v.gewoon.join("\n"));
  assert.ok(v.gewoon.some((x: string) => /Nieuwe ingang: Het keukenscherm.*Valt onder/.test(x))); assert.ok(v.gewoon.some((x: string) => x.includes("a 0.9 naar 1")));
  // Een nieuw risico, een groter risico en een ander doel.
  const eerder = nu(); delete eerder.risicos.assistent; eerder.risicos.link.na = 1; eerder.doel = "anders"; eerder.open = [{ id: "risico:oud@1", wat: "Nog van eerder.", sinds: "1.9" }];
  const w = cra.vergelijk(eerder, nu()); assert.equal(w.open.length, 4); assert.deepEqual(w.open.map((o: any) => o.sinds).sort(), ["1.9", "2.0", "2.0", "2.0"]);
  const oordelen = w.open.map((o: any) => ({ id: o.id, oordeel: "niet ingrijpend", waarom: "proef", datum: "2027-03-01", door: "Proef" }));
  const x = cra.vergelijk(eerder, nu(), oordelen); assert.deepEqual([x.open.length, x.beoordeeld.length, x.ingrijpend], [0, 4, false]);
  assert.equal(cra.vergelijk(eerder, nu(), [{ ...oordelen[0], oordeel: "ingrijpend" }]).ingrijpend, true);
});

test("het dossier heeft alles wat bijlage VII vraagt, en zegt eerlijk wat nog ontbreekt", () => {
  const st = nu(), v = cra.vergelijk(null, st);
  const html: string = cra.dossier(st, { verschil: v, onderdelen, proeven: { uitgave: [{ naam: "Proef <1>", uitslag: "geslaagd" }], voorstellen: [{ nummer: 7, titel: "<b>x</b>", goed: 3, fout: [] }] }, aantal: cra.telProeven() });
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.match(html, new RegExp(`<td>VII ${n}</td>`));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) assert.match(html, new RegExp(`<h2>${n}\\. `));
  assert.ok(html.includes("Proef &lt;1&gt;") && !html.includes("<b>x</b>"), "tekst van een voorstel wordt nooit opmaak");
  assert.ok(!/undefined|\[object|NaN/.test(html));
  const klaar = !!belofte.VERKLARING; assert.equal(/nog niet geldig/.test(html), !klaar); if (!product.MAKER.adres) assert.match(html, /\[vul in\]/);
  if (!belofte.GEKOZEN) assert.match(html, /nog niet vastgesteld/);
  assert.doesNotMatch(html, /gecertificeerd|voldoet aan/i);
  assert.ok(cra.telProeven().proeven > 1000);
});

test("een opgelost lek en een oordeel hebben een vaste vorm", () => {
  const lees = (f: string) => JSON.parse(fs.readFileSync(path.join(REPO, "cra", f), "utf8")) as Record<string, string>[];
  for (const l of lees("lekken.json")) {
    for (const k of ["datum", "wat", "gevolg", "ernst", "versies", "opgelost", "doen"]) assert.ok(l[k], `cra/lekken.json: ${k}`);
    assert.ok(["laag", "gemiddeld", "hoog", "kritiek"].includes(l.ernst)); assert.match(l.datum, /^\d{4}-\d\d-\d\d$/); assert.match(l.opgelost, /^\d+\.\d+$/);
    for (const k of ["wat", "gevolg", "doen"]) assert.ok((l.en as unknown as Record<string, string>)?.[k], `cra/lekken.json, Engels: ${k}`);
  }
  for (const o of lees("oordelen.json")) { for (const k of ["id", "waarom", "datum", "door"]) assert.ok(o[k], `cra/oordelen.json: ${k}`); assert.ok(["ingrijpend", "niet ingrijpend"].includes(o.oordeel)); }
});
