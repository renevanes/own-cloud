/** Het deel van Compliance voor ISO 27001 dat over mensen en apparaten gaat: Veilig werken, nalopen wie erbij kan, en de lijsten Apparaten, Doelen en Verbeterpunten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-iso-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "norm.test", MAIL_FROM: "owner@norm.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db, setSetting } = await import("../src/db.js");
const { LESSEN } = await import("../src/compliance/lessen.js"), { leden, nogVoor } = await import("../src/compliance/akkoord.js"), { alles } = await import("../src/compliance/stand.js"), { complianceRonde } = await import("../src/compliance/ronde.js");
const { dossier } = await import("../src/compliance/dossier.js"), { rondes, wieErbijKan } = await import("../src/compliance/nalopen.js");

const DAG = 864e5, CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
(await import("../src/compliance/lekken.js")).BRON.adres = ""; // geen echt nieuws ophalen in een proef
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", sanneId = 0, kijker = "", kijkerId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => ok(await call("GET", "/api/compliance")), taak = async (id: string) => (await stand()).taken.find((t: any) => t.id === id), lijst = async (soort: string) => ok(await call("GET", `/api/compliance/register/${soort}`)).rijen as any[];
const meldingen = (wie: number) => db.prepare("SELECT soort, titel, telefoon, computer FROM meldingen WHERE user_id = ? AND soort LIKE 'veilig.%' ORDER BY id").all(wie) as any[];
before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  const maak = async (name: string, localpart: string) => { const id = ok(await call("POST", "/api/users", { name, localpart, password: `${localpart}-wachtwoord-1`, invite: false })).user.id; return [id, ok(await call("POST", "/api/login", { user: localpart, password: `${localpart}-wachtwoord-1` }, "", { "user-agent": CHROME })).token] as const; };
  [sanneId, sanne] = await maak("Sanne", "sanne"); [kijkerId, kijker] = await maak("Karel", "karel"); ok(await call("PUT", `/api/users/${kijkerId}/rol`, { rol: "controleur" }));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Veilig werken: pas aan nadat de afspraken zijn vastgelegd, en dan voor iedereen", async () => {
  ok(await call("GET", "/api/veiligwerken", undefined, sanne), 404); assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.veiligwerken ?? ok(await call("GET", "/api/me", undefined, sanne)).veiligwerken, undefined);
  // De eigenaar kan het vast bekijken en vindt het dus ook; een ander pas als het aanstaat.
  const vindt = async (wie?: string) => /veiligwerken/.test(JSON.stringify(ok(await call("GET", "/api/zoeken?q=korte%20lessen&soort=instellingen", undefined, wie)))); assert.deepEqual([await vindt(), await vindt(sanne)], [true, false]);
  ok(await call("PUT", "/api/compliance/samen", { aan: true, lessen: true }), 409);
  const t = await taak("stuk:afspraken"); assert.deepEqual([t.wie, t.doe], ["klaar", { hoe: "stuk", id: "afspraken" }]);
  const s = ok(await call("GET", "/api/compliance/stuk/afspraken")); assert.match(s.voorstel, /meld je dat meteen bij Veilig werken/); assert.doesNotMatch(s.voorstel, /\[/);
  ok(await call("POST", "/api/compliance/stuk/afspraken", { tekst: s.voorstel, maanden: 12 })); assert.equal((await taak("samen")).doe.hoe, "samen");
  ok(await call("PUT", "/api/compliance/samen", { aan: true, lessen: true }, kijker), 403); ok(await call("PUT", "/api/compliance/samen", { aan: true, lessen: true }));
  const v = ok(await call("GET", "/api/veiligwerken", undefined, sanne)); assert.deepEqual([v.aan, v.afspraken.akkoord, v.lessen.length, v.gemeld], [true, null, 6, []]); assert.match(JSON.stringify(ok(await call("GET", "/api/me", undefined, sanne))), /"veiligwerken":true/);
  assert.equal(await vindt(sanne), true);
  assert.ok(ok(await call("GET", "/api/doen", undefined, sanne)).items.some((d: any) => d.id === "mij:veiligwerken" && d.naar === "veiligwerken"));
});

test("akkoord geldt voor de tekst die iemand las: verandert hij, dan vragen we het opnieuw", async () => {
  const { afspraken } = ok(await call("GET", "/api/veiligwerken", undefined, sanne)); ok(await call("POST", "/api/veiligwerken/akkoord", { som: "x" }, sanne), 409);
  assert.ok(ok(await call("POST", "/api/veiligwerken/akkoord", { som: afspraken.som }, sanne)).afspraken.akkoord); assert.equal((await alles()).meting.samen.gelezen, 1);
  ok(await call("POST", "/api/compliance/stuk/afspraken", { tekst: `${afspraken.tekst}\n\nEen extra regel.`, maanden: 12 })); assert.equal((await alles()).meting.samen.gelezen, 0);
  const nieuw = ok(await call("GET", "/api/veiligwerken", undefined, sanne)).afspraken; assert.equal(nieuw.akkoord, null); ok(await call("POST", "/api/veiligwerken/akkoord", { som: nieuw.som }, sanne)); assert.equal(leden().find((l) => l.id === sanneId)!.lessen.length, 0);
});

test("een les is klaar als alles goed is, zegt waarom, en telt een jaar", async () => {
  assert.equal(LESSEN.length, 6); for (const l of LESSEN) { assert.ok(l.tekst.length <= 4 && l.vragen.length === 2); assert.ok(l.tekst.every((r) => r.length < 170), l.id); }
  const les = ok(await call("GET", "/api/veiligwerken/les/nepmail", undefined, sanne)); assert.equal(les.vragen[0].goed, undefined, "het antwoord staat er niet bij");
  const mis = ok(await call("POST", "/api/veiligwerken/les/nepmail", { antwoorden: [0, 2] }, sanne)); assert.deepEqual([mis.klaar, mis.uitslag.map((u: any) => u.goed)], [false, [false, true]]); assert.ok(mis.uitslag[0].waarom);
  for (const l of LESSEN) assert.equal(ok(await call("POST", `/api/veiligwerken/les/${l.id}`, { antwoorden: l.vragen.map((v) => v.goed) }, sanne)).klaar, true);
  assert.equal(nogVoor(sanneId), null); assert.equal(nogVoor(sanneId, Date.now() + 366 * DAG)!.lessen, 6); assert.equal((await alles()).meting.samen.klaar, 1);
  assert.equal(ok(await call("GET", "/api/veiligwerken/les/nepmail", undefined, sanne, { "accept-language": "en" })).naam, "Spotting fake mail");
});

test("herinneren: alleen wie nog niet klaar is, hooguit eens per week, en stil", async () => {
  const r = ok(await call("POST", "/api/compliance/samen/herinner")); assert.equal(r.verstuurd, 1); assert.equal(meldingen(sanneId).length, 0); assert.deepEqual(meldingen(kijkerId).map((m) => [m.soort, m.telefoon, m.computer]), [["veilig.afspraken", 0, 0]]);
  ok(await call("POST", "/api/compliance/samen/herinner"), 409); assert.match((await taak("samen:open")).titel, /2 mensen/);
  ok(await call("PUT", "/api/compliance/zelf", { werk: "herinneren", stand: "zelf" })); setSetting("compliance_ronde", ""); await complianceRonde(Date.now() + 32 * DAG); assert.equal(meldingen(kijkerId).length, 2);
});

test("iets melden: het staat bij Voorvallen, de eigenaar ziet het, en de melder volgt het", async () => {
  const v = ok(await call("POST", "/api/veiligwerken/melden", { soort: "verkeerd", naam: "Lijst naar verkeerde klant", wat: "Vanmorgen om tien uur." }, sanne)); assert.deepEqual(v.gemeld.map((g: any) => [g.naam, g.klaar]), [["Lijst naar verkeerde klant", false]]);
  const [r] = await lijst("voorvallen"); assert.deepEqual([r.waarden.soort, r.waarden.melder, r.door, r.waarden.risico], ["datalek", "Sanne", "Sanne", "zoek"]); assert.ok(r.let); assert.equal((await taak(`voorval:${r.id}`)).rang, 0);
  assert.equal(meldingen(1).at(-1)?.titel ?? db.prepare("SELECT titel FROM meldingen WHERE soort = 'veilig.gemeld'").pluck().get(), "Sanne meldt iets verdachts");
  assert.deepEqual(ok(await call("GET", "/api/veiligwerken", undefined, kijker)).gemeld, [], "een ander ziet hem niet");
  ok(await call("PUT", `/api/compliance/register/voorvallen/${r.id}`, { waarden: { ...r.waarden, risico: "nee", waarom: "De klant wiste hem", geleerd: "We kijken het adres na", klaar: "ja" } }));
  assert.deepEqual(ok(await call("GET", "/api/veiligwerken", undefined, sanne)).gemeld[0], { naam: "Lijst naar verkeerde klant", at: r.waarden.ontdekt, klaar: true, geleerd: "We kijken het adres na" });
});

test("nalopen wie erbij kan: alles beoordeeld, bewaard als bewijs, en wat weg moet blijft een taak", async () => {
  assert.equal((await taak("toegang")).doe.hoe, "toegang"); const l = ok(await call("GET", "/api/compliance/toegang")), ids = l.groepen.flatMap((g: any) => g.dingen.map((d: any) => d.id)); assert.ok(ids.includes("mens:1") && ids.includes(`mens:${sanneId}`));
  assert.match(l.groepen[0].dingen.find((d: any) => d.id === `mens:${kijkerId}`).detail, /Controleur/);
  // Een eigen rol heet zoals de eigenaar hem noemde, en wat iemand daarnaast extra mag staat er ook bij.
  const rol = ok(await call("POST", "/api/rechten/rollen", { naam: "Receptie" })).rol.id, detail = () => wieErbijKan((s) => s, "nl")[0].dingen.find((d) => d.id === `mens:${sanneId}`)!.detail; assert.match(detail(), /^Lid\.(?! Mag)/);
  ok(await call("PUT", `/api/rechten/van/${sanneId}`, { rol })); ok(await call("PUT", `/api/rechten/van/${sanneId}`, { punt: "recht-kosten", mag: true })); assert.match(detail(), /^Receptie\. Mag ook: Kosten bekijken en regelen\./);
  assert.match(String(dossier(await alles(), { t: (s) => s, taal: "nl", mensen: true }).find((s) => /Mensen/.test(s.naam))!.inhoud), /Receptie.*Kosten bekijken en regelen/);
  ok(await call("PUT", `/api/rechten/van/${sanneId}`, { wis: true })); ok(await call("PUT", `/api/rechten/van/${sanneId}`, { rol: "lid" }));
  ok(await call("POST", "/api/compliance/toegang", { goed: ids.slice(1), weg: [] }), 409); ok(await call("POST", "/api/compliance/toegang", { goed: ids, weg: [] }, kijker), 403);
  const weg = ok(await call("POST", "/api/compliance/toegang", { goed: ids.filter((x: string) => x !== `mens:${kijkerId}`), weg: [`mens:${kijkerId}`], notitie: "Karel is klaar met zijn controle" })).weg; assert.deepEqual(weg.map((x: any) => x.naam), ["Karel"]);
  const bij = (wanneer: number) => wieErbijKan((s) => s, "nl", wanneer)[0].dingen.find((d) => d.id === `mens:${sanneId}`)!.let; assert.equal(bij(Date.now()), "Geen tweede inlogstap."); assert.equal(bij(Date.now() + 91 * DAG), "Al 90 dagen niet gebruikt.");
  const o = (await alles()).onderwerpen.find((x) => x.id === "rechten")!; assert.match(o.verklaring!.tekst, /Eén daarvan moest weg\.$/); assert.equal(await taak("toegang"), undefined); assert.equal((await taak(`weg:mens:${kijkerId}`)).doe.naar, "gebruikers");
  assert.equal(rondes()[0].klopt, true); db.prepare("UPDATE compliance_nagelopen SET inhoud = replace(inhoud, 'Karel', 'Iemand')").run(); assert.equal(rondes()[0].klopt, false); db.prepare("UPDATE compliance_nagelopen SET inhoud = replace(inhoud, 'Iemand', 'Karel')").run();
});

test("Apparaten en doelen: je cloud vult in wat hij kent, en alleen als je norm erom vraagt", async () => {
  const b = await lijst("bezittingen"); assert.ok(b.some((r) => r.id === `van-${sanneId}` && r.waarden.naam === "Toestellen van Sanne"), "Sanne regelt de eigen toestellen zelf"); assert.ok(!JSON.stringify(b).includes("Windows"));
  setSetting("beleid_cloud", ""); ok(await call("PUT", "/api/beleid", { id: "toestellen-beheer", stand: "verplicht", waarde: true })); const c = await lijst("bezittingen"), pc = c.find((r) => r.waarden.wie === "Sanne"); assert.equal(pc.waarden.naam, "Computer met Windows"); assert.equal(pc.waarden.beveiligd, "zoek");
  ok(await call("PUT", `/api/compliance/register/bezittingen/${pc.id}`, { waarden: { ...pc.waarden, beveiligd: "ja", bij: "nee" } })); assert.match((await taak(`bezit:${pc.id}`)).titel, /Beveilig of vervang: Computer met Windows/);
  const doelen = await lijst("doelen"); assert.equal(doelen.length, 6); assert.deepEqual(doelen.find((r) => r.id === "stap").gemeten, { goed: false, tekst: "0 van de 3 mensen heeft er een." }); assert.equal(doelen.find((r) => r.id === "samen").gemeten.goed, false);
  assert.ok(await taak("lijst:doelen")); ok(await call("PUT", "/api/compliance/normen", { normen: ["avg"] })); const d = await stand(); assert.ok(!d.taken.some((t: any) => /doelen|bezit/.test(t.id))); assert.ok(!d.onderwerpen.find((o: any) => o.id === "toestellen").feiten.some((f: any) => /regel/.test(f.tekst))); ok(await call("PUT", "/api/compliance/normen", { normen: ["avg", "iso27001"] }));
});

test("verbeterpunten: een controleur schrijft er een op, de eigenaar maakt hem af, en hij gaat nooit weg", async () => {
  ok(await call("POST", "/api/compliance/bevinding", { naam: "Geen plan voor stroomuitval", gewicht: "groot" }, sanne), 403); ok(await call("POST", "/api/compliance/register/verbeteringen", { waarden: { naam: "x" } }, kijker), 403);
  const { id } = ok(await call("POST", "/api/compliance/bevinding", { naam: "Geen plan voor stroomuitval", gewicht: "groot" }, kijker)), t = await taak(`verbetering:${id}`); assert.equal(t.rang, 2);
  const r = (await lijst("verbeteringen"))[0]; assert.equal(r.waarden.bron, "controle"); ok(await call("DELETE", `/api/compliance/register/verbeteringen/${id}`), 400);
  ok(await call("PUT", `/api/compliance/register/verbeteringen/${id}`, { waarden: { ...r.waarden, voor: new Date(Date.now() - 5 * DAG).toISOString().slice(0, 10) } })); assert.equal((await lijst("verbeteringen"))[0].let, "Dit had al klaar moeten zijn.");
  const o = (await stand()).onderwerpen.find((x: any) => x.id === "nakijken"); assert.match(o.voorstel, /Verbeterpunten: 0 afgerond, 1 nog open/); assert.match(o.voorstel, /Onze doelen: \d van de \d zijn gehaald/); assert.match(o.voorstel, /1 van de 3 mensen deed de lessen/); assert.match(o.voorstel, /Nagelopen op/);
});

test("de kans op een risico volgt wat je cloud ziet", async () => {
  const r = (await lijst("risicos")).find((x) => x.id === "wachtwoord"); assert.equal(r.waarden.kans, "3", "zonder tweede inlogstap is de kans groter"); assert.equal((await lijst("risicos")).find((x) => x.id === "telang").waarden.kans, "2");
});

test("het dossier heeft het erbij, zonder namen als daar niet om gevraagd is", async () => {
  const zonder = dossier(await alles(), { t: (s) => s, taal: "nl", mensen: false }), met = dossier(await alles(), { t: (s) => s, taal: "nl", mensen: true }), alle = (l: typeof met) => l.map((s) => `${s.naam}\n${s.inhoud}`).join("\n");
  for (const naam of ["Apparaten en programma's", "Doelen", "Verbeterpunten", "Veilig werken", "Nagelopen wie erbij kan", "Afspraken voor iedereen"]) assert.ok(zonder.some((s) => s.naam.includes(naam)), naam);
  assert.doesNotMatch(alle(zonder), /Sanne|Karel/); assert.match(alle(met), /Sanne/); assert.match(alle(met), /Karel/);
});

test("weg is weg: gaat iemand weg, dan ook zijn akkoord en lessen", async () => {
  assert.ok(db.prepare("SELECT 1 FROM compliance_akkoord WHERE user_id = ?").get(sanneId)); ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" })); assert.equal(db.prepare("SELECT COUNT(*) FROM compliance_akkoord WHERE user_id = ?").pluck().get(sanneId), 0);
});
