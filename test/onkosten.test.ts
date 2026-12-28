/** Onkosten: indienen, wie mag wat zien, goedkeuren naar de administratie, uitbetalen, en de regels van de eigenaar. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "onkosten-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { addFile, uploadDir } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { zoekIn } = await import("../src/zoeken.js");
const { standVan } = await import("../src/stand.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", eva = "", sanneId = 0, timId = 0, evaId = 0, teller = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (method: string, url: string, body?: unknown, token = tim, code = 200) => ok(await call(method, `/api/onkosten${url}`, body, token), code);
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
/** Een bestand met de tekst die de scanner erin las (null = nog niet gelezen). */
function bon(naam: string, tekst: string | null, wie = timId) {
  const inhoud = `bon ${++teller}`, f = path.join(uploadDir(), "0"), sha256 = crypto.createHash("sha256").update(inhoud).digest("hex"); fs.writeFileSync(f, inhoud);
  const r = addFile(f, { owner: wie, parent: null, name: naam, size: inhoud.length, sha256 }).file;
  db.prepare("INSERT INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,?,?,?,?,1,1)").run(r.id, wie, sha256, tekst === null ? "queued" : "done", tekst ?? ""); return r.id;
}
const meldingen = (wie: number, soort: string) => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").all(wie, soort) as { titel: string; tekst: string; link: string }[];
const KASSABON = "Bouwmarkt Jansen B.V.\nDorpsstraat 1\nDatum: 12-03-2026\nSchroeven 4,95\nVerf 40,42\nTotaal € 45,37\nBtw 21% € 7,87\nPin";
const dien = async (o: object = {}, token = tim) => { const { id } = await doe("POST", "", { soort: "zonder" }, token); return doe("POST", `/${id}/indienen`, { winkel: "Bakker", datum: "2026-03-10", bedrag: 1250, omschrijving: "Broodjes voor de klant", categorie: "eten", ...o }, token); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva");
  ok(await call("GET", "/api/onkosten"), 404); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" }));
  ok(await call("POST", "/api/groepen", { naam: "Bouw", soort: "team", leden: [{ id: sanneId, beheer: true }, { id: timId }] }));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(async () => { for (const t of ["onkosten", "onkosten_rekening", "inkoop", "bewaard", "meldingen", "files", "file_text"]) db.prepare(`DELETE FROM ${t}`).run(); await doe("PUT", "/regels", { km: 25, bonVanaf: null, vanzelf: 0, zaak: null }, baas); });

test("een bonnetje: gelezen, ingediend bij de beheerder van de groep, goedgekeurd naar de administratie, en uitbetaald", async () => {
  const f = bon("bon.pdf", KASSABON), { id } = await doe("POST", "", { bestand: f }); assert.equal((await doe("POST", "", { bestand: f })).id, id, "hetzelfde bonnetje opent wat er al is");
  const c = await doe("GET", `/${id}`); assert.deepEqual([c.winkel, c.datum, c.bedrag, c.btw, c.stand, c.leest], ["Bouwmarkt Jansen", "2026-03-12", 4537, 787, "concept", false]); assert.deepEqual(c.beslissers, ["Sanne"]);
  for (const t of [sanne, baas, eva]) await doe("GET", `/${id}`, undefined, t, 404);
  const voor = standVan(sanneId).onkosten; const i = await doe("POST", `/${id}/indienen`, { winkel: c.winkel, datum: c.datum, bedrag: c.bedrag, btw: c.btw, omschrijving: "Verf voor de gevel", categorie: "inkoop" });
  assert.equal(i.stand, "gevraagd"); assert.notEqual(standVan(sanneId).onkosten, voor, "het scherm van Sanne ververst vanzelf");
  assert.deepEqual([meldingen(sanneId, "team.onkostenvraag").map((m) => [m.titel, m.link]), meldingen(1, "team.onkostenvraag").length], [[["Tim dient onkosten in", `deel/onkosten/${id}`]], 0]);
  // Het bonnetje ligt vast tot er beslist is, en alleen wie beslist ziet het.
  const weg = await call("DELETE", `/api/bestanden/${f}`, undefined, tim); assert.equal(weg.statusCode, 423); assert.match(weg.json().error, /Trek ze eerst terug/);
  assert.equal((await call("GET", i.bon.adres, undefined, sanne)).body, "bon 1"); assert.equal((await call("GET", i.bon.adres, undefined, eva)).statusCode, 404); assert.equal((await call("GET", `/api/bestanden/${f}`, undefined, sanne)).statusCode, 404);
  await doe("PATCH", `/${id}`, { bedrag: 9999 }, tim, 409); await doe("POST", `/${id}/besluit`, { goed: true }, tim, 403); await doe("POST", `/${id}/besluit`, { goed: true }, eva, 404);
  assert.deepEqual((await doe("GET", "/beslissen", undefined, sanne)).items.map((r: any) => [r.wie.naam, r.bedrag]), [["Tim", 4537]]);
  assert.equal((await doe("POST", `/${id}/besluit`, { goed: true }, sanne)).stand, "goed"); await doe("POST", `/${id}/besluit`, { goed: true }, baas, 409);
  // In de administratie van de eigenaar: een kopie die vastligt, en een regel die meetelt voor kosten en btw.
  const r = db.prepare("SELECT * FROM inkoop").get() as any; assert.deepEqual([r.user_id, r.status, r.leverancier, r.incl, r.btw, r.categorie, r.betalen, r.notitie], [1, "goed", "Bouwmarkt Jansen", 4537, 787, "inkoop", "vanzelf", "Onkosten van Tim. Verf voor de gevel"]);
  const kopie = getFile(r.file_id)!, map = getFile(kopie.parent_id!)!; assert.deepEqual([kopie.user_id, kopie.name, map.name, getFile(map.parent_id!)!.name], [1, "2026-03-12 Bouwmarkt Jansen Tim.pdf", "Inkoop", "Kwartaal 1"]);
  assert.equal((await call("DELETE", `/api/bestanden/${kopie.id}`)).statusCode, 423); assert.equal(ok(await call("GET", `/api/inkoop/${r.id}`)).tot, "2033-12-31");
  ok(await call("DELETE", `/api/bestanden/${f}`, undefined, tim)); assert.equal((await call("GET", i.bon.adres, undefined, tim)).body, "bon 1", "het eigen bestand mag weg, de bon blijft te zien");
  assert.equal(meldingen(timId, "team.onkosten")[0].titel, "Je onkosten zijn goedgekeurd"); assert.deepEqual(meldingen(1, "team.uitbetalen").map((m) => m.titel), ["Tim krijgt onkosten terug"]);
  // Uitbetalen: met de rekening van Tim en een QR-code voor de bank.
  assert.equal((await doe("GET", "")).krijgt, 4537); await doe("GET", "/uitbetalen", undefined, tim, 403); await doe("GET", "/uitbetalen", undefined, sanne, 403);
  await doe("PUT", "/rekening", { iban: "NL00 FOUT 1234", naam: "T" }, tim, 400); await doe("GET", `/uitbetalen/${timId}`, undefined, baas); assert.equal((await call("GET", `/api/onkosten/uitbetalen/${timId}/qr.svg`)).statusCode, 404);
  await doe("PUT", "/rekening", { iban: "nl91 abna 0417 1643 00", naam: "T. Smit" }); const u = await doe("GET", `/uitbetalen/${timId}`, undefined, baas); assert.deepEqual([u.bedrag, u.rekening, u.items.length, u.qr], [4537, { iban: "NL91ABNA0417164300", naam: "T. Smit" }, 1, true]);
  assert.match((await call("GET", `/api/onkosten/uitbetalen/${timId}/qr.svg`)).body, /^<svg/);
  const vandaag = dagHier(); await doe("POST", "/uitbetaald", { wie: timId, ids: [id], dag: "2099-01-01" }, baas, 400); assert.deepEqual(await doe("POST", "/uitbetaald", { wie: timId, ids: [id], dag: vandaag }, baas), { bedrag: 4537, aantal: 1 }); await doe("POST", "/uitbetaald", { wie: timId, ids: [id], dag: vandaag }, baas, 409);
  assert.deepEqual([(await doe("GET", `/${id}`)).stand, (await doe("GET", "")).krijgt], ["betaald", 0]); assert.equal(meldingen(timId, "team.onkosten").at(-1)!.titel, "Je onkosten zijn overgemaakt");
  await doe("POST", `/${id}/terug`, {}, baas, 409); assert.deepEqual((await doe("GET", "/uitbetalen", undefined, baas)).eerder.map((e: any) => [e.wie.naam, e.betaald, e.bedrag]), [["Tim", vandaag, 4537]]);
  await doe("POST", "/uitbetaald/terug", { wie: timId, dag: vandaag }, baas); assert.equal((await doe("GET", "")).krijgt, 4537);
});

test("kilometers: heen en terug, met het bedrag van de eigenaar, en een kleine pdf in de administratie", async () => {
  const { id } = await doe("POST", "", { soort: "km" }); await doe("POST", `/${id}/indienen`, { naar: "Utrecht" }, tim, 400); await doe("POST", `/${id}/indienen`, { meters: 32_500 }, tim, 400);
  const p = await doe("PATCH", `/${id}`, { van: "Amersfoort", naar: "Utrecht", meters: 32_500, retour: true, datum: "2026-03-10", omschrijving: "Overleg", met: "zaak" }); assert.deepEqual([p.bedrag, p.meters, p.met], [1625, 65_000, "eigen"], "een rit is altijd eigen geld");
  assert.equal((await doe("PATCH", `/${id}`, { retour: false })).bedrag, 813); await doe("PUT", "/regels", { km: 30 }, tim, 403); await doe("PUT", "/regels", { km: 30 }, baas);
  const i = await doe("POST", `/${id}/indienen`, { retour: true }); assert.deepEqual([i.bedrag, i.tarief, i.categorie], [1950, 30, "vervoer"]); await doe("POST", `/${id}/besluit`, { goed: true }, sanne);
  const r = db.prepare("SELECT * FROM inkoop").get() as any, f = getFile(r.file_id)!; assert.deepEqual([r.leverancier, r.btw, f.name], ["Kilometers Tim", null, "2026-03-10 Kilometers Tim.pdf"]); assert.equal(fs.readFileSync(path.join(tmp, f.path!)).subarray(0, 5).toString(), "%PDF-");
  // Twee gelijke ritten op één dag krijgen elk een eigen bestand.
  const b = (await doe("POST", "", { soort: "km" })).id; const j = await doe("POST", `/${b}/indienen`, { van: "Amersfoort", naar: "Utrecht", meters: 32_500, retour: true, datum: "2026-03-10", omschrijving: "Overleg" }); assert.equal(j.dubbel.id, id);
  assert.equal((await doe("GET", `/${b}`, undefined, sanne)).dubbel.wie, "Tim"); await doe("POST", `/${b}/besluit`, { goed: true }, sanne); assert.equal(db.prepare("SELECT COUNT(DISTINCT file_id) FROM inkoop").pluck().get(), 2);
});

test("afwijzen met uitleg, verbeteren en opnieuw, en een besluit terugnemen", async () => {
  const a = await dien(); await doe("POST", `/${a.id}/besluit`, { goed: false }, sanne, 400); assert.equal((await doe("POST", `/${a.id}/besluit`, { goed: false, reden: "Zet erbij voor welke klant" }, sanne)).stand, "nee");
  const n = await doe("GET", `/${a.id}`); assert.deepEqual([n.reden, n.door, n.mag.wijzigen], ["Zet erbij voor welke klant", "Sanne", true]); assert.equal(meldingen(timId, "team.onkosten")[0].titel, "Je onkosten zijn niet goedgekeurd");
  const o = await doe("POST", `/${a.id}/indienen`, { project: "Klant De Wit" }); assert.deepEqual([o.stand, o.reden, o.project, o.bedrag], ["gevraagd", "", "Klant De Wit", 1250]); assert.equal(meldingen(sanneId, "team.onkostenvraag").length, 2);
  assert.equal((await doe("POST", `/${a.id}/intrekken`, {})).stand, "concept"); await doe("POST", `/${a.id}/besluit`, { goed: true }, sanne, 404); await doe("POST", `/${a.id}/indienen`, {});
  await doe("POST", `/${a.id}/besluit`, { goed: true, categorie: "reizen" }, sanne); const bon_ = (db.prepare("SELECT file_id FROM inkoop").get() as any).file_id; await doe("POST", `/${a.id}/intrekken`, {}, tim, 409); await doe("DELETE", `/${a.id}`, undefined, tim, 409);
  const t = await doe("POST", `/${a.id}/terug`, {}, sanne); assert.deepEqual([t.stand, t.categorie], ["gevraagd", "reizen"]); assert.equal(db.prepare("SELECT COUNT(*) FROM inkoop").pluck().get(), 0); assert.notEqual(getFile(bon_)!.deleted_at, null);
  // Staat het al in het boekhoudpakket, dan kan het niet meer terug.
  await doe("POST", `/${a.id}/besluit`, { goed: true }, baas); const ink = db.prepare("SELECT id FROM inkoop").pluck().get() as string; db.prepare("INSERT INTO boekhoud_over (user_id,doel,soort,ding,extern,tijd) VALUES (1,'x','inkoop',?,'99',1)").run(ink);
  assert.match((await doe("POST", `/${a.id}/terug`, {}, sanne, 409)).error, /boekhoudpakket/); db.prepare("DELETE FROM boekhoud_over").run();
});

test("de regels: zonder bon, vanzelf goedkeuren, de pas van de zaak, en wat er mist", async () => {
  await dien({ omschrijving: "" }, eva).then(() => assert.fail(), () => {}); await doe("PUT", "/regels", { bonVanaf: 1000, vanzelf: 5000 }, baas);
  const { id } = await doe("POST", "", { soort: "zonder" }), w = { winkel: "Kiosk", datum: "2026-03-10", bedrag: 1000, omschrijving: "Krant" }; assert.match((await doe("POST", `/${id}/indienen`, w, tim, 400)).error, /is een bon nodig/); assert.equal((await doe("POST", `/${id}/indienen`, { ...w, bedrag: 999 })).stand, "gevraagd", "zonder bon kijkt er altijd iemand naar");
  await doe("POST", `/${id}/intrekken`, {}); const f = bon("kiosk.jpg", null); assert.equal((await doe("PUT", `/${id}/bon`, { bestand: f })).soort, "bon");
  assert.equal((await doe("GET", `/${id}`)).leest, false, "alles staat er al in"); const g = await doe("POST", `/${id}/indienen`, { ...w, datum: "2026-03-11" }); assert.deepEqual([g.stand, g.door], ["goed", null]); assert.equal(meldingen(sanneId, "team.onkostenvraag").length, 1);
  // Hetzelfde nog eens: dan kijkt er wel iemand naar. En met de pas van de zaak krijgt niemand iets terug.
  const h = (await doe("POST", "", { bestand: bon("kiosk2.jpg", "") })).id; assert.equal((await doe("POST", `/${h}/indienen`, { ...w, datum: "2026-03-11" })).stand, "gevraagd");
  const z = (await doe("POST", "", { bestand: bon("diner.jpg", "") })).id; assert.equal((await doe("POST", `/${z}/indienen`, { ...w, winkel: "Eethuis", met: "zaak" })).stand, "goed"); assert.equal((await doe("GET", "")).krijgt, 1000);
  await doe("POST", `/${(await doe("POST", "", { soort: "zonder" })).id}/indienen`, { ...w, bedrag: 100, datum: "2099-01-01" }, tim, 400); await doe("POST", "", { bestand: bon("van-eva.jpg", "", evaId) }, tim, 403); await doe("POST", "", { bestand: bon("lied.mp3", "") }, tim, 400);
  // Een bon in dollars: het bedrag vult hij zelf in, want de bank rekent om.
  const d = (await doe("POST", "", { bestand: bon("us.pdf", "Hardware Store Inc.\nDate: 2026-03-10\nTotal USD 45.37") })).id, us = await doe("GET", `/${d}`); assert.deepEqual([us.bedrag, us.munt, us.datum], [null, "USD", "2026-03-10"]);
  const l = (await doe("POST", "", { bestand: bon("straks.pdf", null) })).id; assert.equal((await doe("GET", `/${l}`)).leest, true);
});

test("de eigenaar beslist over zichzelf, de rol Administratie betaalt uit en ziet verder niets", async () => {
  const mijn = await dien({}, baas); assert.deepEqual([mijn.stand, mijn.door], ["goed", "Baas"]); const t = await dien(); await dien({ datum: "2026-03-09" }, eva); assert.equal(meldingen(1, "team.onkostenvraag").length, 1, "Eva zit in geen groep");
  ok(await call("PUT", `/api/users/${evaId}/rol`, { rol: "administratie" })); await doe("GET", `/${t.id}`, undefined, eva, 404); await doe("POST", `/${t.id}/besluit`, { goed: true }, sanne);
  assert.equal((await doe("GET", `/${t.id}`, undefined, eva)).bedrag, 1250); await doe("POST", `/${t.id}/terug`, {}, eva, 409); assert.deepEqual((await doe("GET", "/uitbetalen", undefined, eva)).items.map((i: any) => i.wie.naam), ["Baas", "Tim"]); assert.equal(meldingen(evaId, "team.uitbetalen").length, 1);
  const csv = (await call("GET", "/api/onkosten/export.csv?jaar=2026&van=alle", undefined, eva)).body; assert.match(csv, /2026-03-10;Tim;Bakker;Broodjes voor de klant;;eten;;12,5;;Eigen geld;Goedgekeurd;/); assert.equal((await call("GET", "/api/onkosten/export.csv?jaar=2026&van=alle", undefined, tim)).statusCode, 403);
  assert.equal((await call("GET", "/api/onkosten/export.csv?jaar=2026", undefined, tim)).body.trim().split("\n").length, 2); assert.deepEqual([JSON.stringify(await zoekIn("onkosten", timId, ["broodjes"], 5)).includes(t.id), JSON.stringify(await zoekIn("onkosten", sanneId, ["broodjes"], 5)).includes(t.id)], [true, false]);
  // Wie nog geld terugkrijgt, kan niet zomaar weg.
  assert.match(ok(await call("DELETE", `/api/users/${timId}`, { confirm: "tim" }), 409).error, /Tim krijgt nog €\s12,50 aan onkosten terug/); await doe("POST", "/uitbetaald", { wie: timId, ids: [t.id], dag: dagHier() }, eva);
  ok(await call("DELETE", `/api/users/${timId}`, { confirm: "tim" })); assert.equal(db.prepare("SELECT COUNT(*) FROM onkosten WHERE user_id = ?").pluck().get(timId), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM inkoop").pluck().get(), 2, "wat in de administratie staat, blijft");
});
