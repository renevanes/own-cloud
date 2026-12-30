/** Tickets: melden, wie mag wat zien, de klok, akkoord, oplossen en weer openen, en wat de cloud zelf doet. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tickets-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { zoekIn } = await import("../src/zoeken.js");
const { standVan } = await import("../src/stand.js");
const { plusWerk, werkMinuten, voorrangVan, STANDAARD } = await import("../src/tickets/tijden.js");
const { gezondheidTickets, ticketRonde, ruimTickets } = await import("../src/tickets/vanzelf.js");
const { ding, verwijzingenNaar } = await import("../src/verwijzen.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", eva = "", sanneId = 0, timId = 0, evaId = 0, groep = 0, hr = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.body.startsWith("{") || r.body.startsWith("[") ? r.json() : r.body; };
const doe = async (method: string, url: string, body?: unknown, token = tim, code = 200) => ok(await call(method, `/api/tickets${url}`, body, token), code);
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string]; };
const meldingen = (wie: number, soort: string) => (db.prepare("SELECT titel FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").pluck().all(wie, soort) as string[]);
const lijst = async (vraag: string, token = tim) => (await doe("GET", `?${vraag}`, undefined, token)).items.map((t: any) => t.id) as number[];
const U = (s: string) => new Date(s).getTime();

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva");
  ok(await call("GET", "/api/tickets/stand"), 404); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" }));
  groep = ok(await call("POST", "/api/groepen", { naam: "Personeelszaken", soort: "team", leden: [{ id: sanneId, beheer: true }] })).id;
  await doe("GET", "/stand", undefined, baas); hr = (await doe("POST", "/loketten", { naam: "Personeelszaken", uitleg: "Verlof en contracten", groep_id: groep }, baas)).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["tickets", "ticket_regels", "ticket_mensen", "ticket_gezien", "ticket_stappen", "ticket_dingen", "ticket_bijlagen", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("tickets:regels", "{}"); });

test("de klok telt alleen werktijd, ook over het weekend", () => {
  const k = STANDAARD; // ma-vr 9 tot 17, in Nederland (in januari een uur voor op UTC)
  assert.equal(new Date(plusWerk(U("2027-01-08T15:00Z"), 120, k)).toISOString(), "2027-01-11T09:00:00.000Z", "vrijdag 16.00 plus twee uur is maandag 10.00");
  assert.equal(new Date(plusWerk(U("2027-01-09T10:00Z"), 30, k)).toISOString(), "2027-01-11T08:30:00.000Z", "in het weekend begint de tijd maandag");
  assert.equal(new Date(plusWerk(U("2027-01-08T15:00Z"), 120, k, true)).toISOString(), "2027-01-08T17:00:00.000Z", "de klok rond");
  assert.equal(werkMinuten(U("2027-01-08T15:00Z"), U("2027-01-11T09:00Z"), k), 120); assert.equal(werkMinuten(U("2027-01-09T00:00Z"), U("2027-01-10T00:00Z"), k), 0);
  assert.deepEqual([[1, 1], [1, 2], [2, 1], [3, 1], [3, 2], [3, 3]].map(([g, h]) => voorrangVan(g, h)), [1, 1, 1, 2, 3, 4]);
});

test("melden, oppakken, vragen, oplossen en bevestigen; een ander ziet er niets van", async () => {
  const s = await doe("GET", "/stand"); assert.deepEqual([s.eigenaar, s.helpt, s.loketten.map((l: any) => [l.naam, l.mijn])], [false, false, [["IT", false], ["Personeelszaken", false]]]); assert.ok(s.keuzes.length >= 5);
  const stuk = s.keuzes.find((k: any) => k.naam === "Er doet iets niet"), voor = standVan(1).tickets, t = await doe("POST", "", { titel: "De printer boven doet het niet", tekst: "Hij piept.", keuze: stuk.id, antwoorden: ["Een rood lampje", ""] });
  assert.deepEqual([t.stand, t.soort, t.voorrang, t.loket.naam, t.mag.helpen, t.wie], ["nieuw", "storing", 3, "IT", false, null]); assert.match(t.tekst, /Hij piept\.\n\nWat zie je op je scherm\?\nEen rood lampje$/); assert.ok(t.klaarVoor > Date.now());
  assert.notEqual(standVan(1).tickets, voor, "het scherm van de eigenaar ververst vanzelf"); assert.deepEqual(meldingen(1, "team.ticketnieuw"), ["Nieuw ticket van Tim"]); assert.equal(meldingen(timId, "team.ticketnieuw").length, 0);
  for (const [m, u, b] of [["GET", "", undefined], ["POST", "/regels", { tekst: "Hoi" }], ["PATCH", "", { stand: "bezig" }], ["POST", "/akkoord", { goed: true }], ["PUT", "/stappen", { stappen: [] }]] as const) await doe(m, `/${t.id}${u}`, b, eva, 404);
  await doe("PATCH", `/${t.id}`, { voorrang: 1 }, tim, 403); await doe("POST", `/${t.id}/regels`, { tekst: "Stiekem", intern: true }, tim, 403); await doe("DELETE", `/${t.id}`, undefined, tim, 403);

  const haar = standVan(timId).tickets; await doe("PATCH", `/${t.id}`, { wie: 1 }, baas); assert.notEqual(standVan(timId).tickets, haar, "en dat van de melder ook"); await doe("POST", `/${t.id}/regels`, { tekst: "Alweer die printer", intern: true }, baas); const v = await doe("POST", `/${t.id}/regels`, { tekst: "Staat er een code bij?", daarna: "wacht" }, baas);
  assert.deepEqual([v.stand, v.staatStil, v.klaarVoor, v.wie.naam], ["wacht", true, null, v.wie.naam]); assert.equal(v.regels.filter((r: any) => r.soort === "notitie").length, 1);
  const bij = await doe("GET", `/${t.id}`); assert.equal(bij.regels.some((r: any) => r.soort === "notitie"), false, "een notitie ziet de melder nooit"); assert.deepEqual(meldingen(timId, "team.ticket").length, 1); assert.equal((await doe("GET", "/stand")).tel.antwoord, 1);
  const a = await doe("POST", `/${t.id}/regels`, { tekst: "Ja, E42" }); assert.deepEqual([a.stand, a.staatStil], ["bezig", false]); assert.ok(a.klaarVoor);
  await doe("POST", `/${t.id}/regels`, { tekst: "", daarna: "opgelost" }, baas, 400); const o = await doe("POST", `/${t.id}/regels`, { tekst: "Nieuwe rol erin gezet.", daarna: "opgelost" }, baas); assert.deepEqual([o.stand, o.oplossing], ["opgelost", "Nieuwe rol erin gezet."]); assert.ok(o.sluitOp > Date.now());
  assert.equal(o.regels.at(-1).stap.oplossing, "Nieuwe rol erin gezet.");
  await doe("POST", `/${t.id}/melder`, { doe: "open" }, tim, 400); const w = await doe("POST", `/${t.id}/melder`, { doe: "open", tekst: "Hij piept weer" }); assert.equal(w.stand, "bezig"); await doe("POST", `/${t.id}/melder`, { doe: "goed" }, tim, 409);
  await doe("PATCH", `/${t.id}`, { stand: "opgelost", oplossing: "Echt gemaakt" }, baas); assert.equal((await doe("POST", `/${t.id}/melder`, { doe: "klaar" })).stand, "dicht"); assert.equal((await doe("POST", `/${t.id}/melder`, { doe: "goed" })).cijfer, 1); await doe("POST", `/${t.id}/regels`, { tekst: "Nog iets" }, tim, 409);
  assert.deepEqual([await lijst("van=mij"), await lijst("van=mij&stand=klaar"), await lijst("van=alles&stand=alles", eva)], [[], [t.id], []]);
  assert.deepEqual([(await zoekIn("tickets", timId, ["printer"], 5)).totaal, (await zoekIn("tickets", evaId, ["printer"], 5)).totaal], [1, 0]);
  const c = await doe("GET", "/cijfers?dagen=30", undefined, baas); assert.deepEqual([c.open, c.nieuw, c.klaar, c.goed, c.heropend, c.opTijd, c.vaak[0].naam], [0, 1, 1, 100, 1, 100, "Er doet iets niet"]); await doe("GET", "/cijfers", undefined, tim, 403);
  const csv = await call("GET", "/api/tickets/export.csv", undefined, baas); assert.equal(csv.statusCode, 200); assert.match(csv.body, /De printer boven doet het niet/); assert.equal((await call("GET", "/api/tickets/export.csv", undefined, tim)).statusCode, 404);
});

test("een loket met een groep: de eigenaar leest niet mee, en doorzetten verandert wie het ziet", async () => {
  const t = await doe("POST", "", { titel: "Vraag over mijn contract", loket: hr }); assert.equal(t.soort, "vraag"); assert.deepEqual([meldingen(sanneId, "team.ticketnieuw").length, meldingen(1, "team.ticketnieuw").length], [1, 0]);
  await doe("GET", `/${t.id}`, undefined, baas, 404); assert.equal((await zoekIn("tickets", 1, ["contract"], 5)).totaal, 0); const h = await doe("GET", "/stand", undefined, sanne); assert.deepEqual([h.helpt, h.tel.vrij], [true, 1]);
  const c = await doe("GET", "/cijfers?dagen=30", undefined, baas); assert.equal(c.open, 1, "wel de aantallen"); assert.equal((await call("GET", "/api/tickets/export.csv", undefined, baas)).statusCode, 404, "geen titels en namen");
  await doe("PATCH", `/${t.id}`, { wie: timId }, sanne, 400); const it = (await doe("GET", "/stand")).loketten[0].id; assert.deepEqual(await doe("PATCH", `/${t.id}`, { loket: it }, sanne), { weg: true }); await doe("GET", `/${t.id}`, undefined, sanne, 404); assert.equal((await doe("GET", `/${t.id}`, undefined, baas)).loket.naam, "IT");
  // Meekijken: lezen en schrijven, maar niets beslissen.
  await doe("POST", `/${t.id}/volgers`, { wie: [evaId] }); assert.equal((await doe("POST", `/${t.id}/regels`, { tekst: "Ik ook" }, eva)).mag.helpen, false); await doe("PATCH", `/${t.id}`, { stand: "bezig" }, eva, 403); assert.deepEqual(await lijst("van=volg", eva), [t.id]);
  // Een loket sluiten: de tickets blijven, nieuwe kunnen er niet meer bij.
  const x = (await doe("POST", "/loketten", { naam: "Gebouw", groep_id: null }, baas)).id, g = await doe("POST", "", { titel: "Lamp stuk", loket: x }); await doe("POST", "/loketten", { naam: "gebouw", groep_id: null }, baas, 409); await doe("DELETE", `/loketten/${x}`, undefined, baas); await doe("POST", "", { titel: "Nog een", loket: x }, tim, 400); assert.equal((await doe("GET", `/${g.id}`, undefined, baas)).mag.helpen, true); await doe("POST", "/loketten", { naam: "Van mij", groep_id: null }, tim, 403);
});

test("akkoord: de tijd staat stil, alleen wie erover gaat beslist, en nee sluit het", async () => {
  const k = (await doe("GET", "/stand")).keuzes.find((x: any) => x.naam === "Nieuw apparaat of programma"), t = await doe("POST", "", { titel: "Een laptop", keuze: k.id, antwoorden: ["Laptop", "Thuiswerken"] });
  assert.deepEqual([t.akkoord.stand, t.akkoord.wie.length, t.klaarVoor, t.staatStil, t.stappen.length], ["gevraagd", 1, null, true, 4]); assert.equal(meldingen(1, "team.ticketakkoord").length, 1); assert.deepEqual(await lijst("van=akkoord", baas), [t.id]);
  await doe("POST", `/${t.id}/akkoord`, { goed: true }, tim, 409); await doe("PATCH", `/${t.id}`, { stand: "opgelost", oplossing: "Klaar" }, baas, 409); const g = await doe("POST", `/${t.id}/akkoord`, { goed: true }, baas); assert.deepEqual([g.akkoord.stand, g.staatStil, g.volgende], ["goed", false, null]); assert.ok(g.klaarVoor);
  const s = await doe("PUT", `/${t.id}/stappen`, { stappen: [{ id: g.stappen[0].id, tekst: "Bestellen", klaar: true }, { tekst: "Sticker erop", klaar: false }] }, baas); assert.deepEqual(s.stappen.map((x: any) => [x.tekst, !!x.klaar]), [["Bestellen", true], ["Sticker erop", false]]);
  const n = await doe("POST", "", { titel: "Nog een laptop", keuze: k.id }); await doe("POST", `/${n.id}/akkoord`, { goed: false }, baas, 400); assert.equal((await doe("POST", `/${n.id}/akkoord`, { goed: false, reden: "Eén is genoeg" }, baas)).stand, "dicht"); assert.equal(meldingen(timId, "team.ticket").filter((m) => /gaat niet door/.test(m)).length, 1);
  // Sanne vraagt iemand anders; wie gevraagd wordt mag het ticket dan ook zien.
  const e = await doe("POST", "", { titel: "Naar een ander gebouw", loket: hr }); await doe("POST", `/${e.id}/akkoord/vraag`, { wie: [evaId] }, sanne); assert.equal((await doe("GET", `/${e.id}`, undefined, eva)).mag.beslissen, true); await doe("POST", `/${e.id}/akkoord/vraag`, { terug: true }, sanne); await doe("POST", `/${e.id}/akkoord`, { goed: true }, eva, 409);
});

test("één oorzaak, meer meldingen: samen oplossen; en waar een ticket over gaat", async () => {
  const p = await doe("POST", "", { titel: "Het netwerk ligt eruit", soort: "probleem" }, baas), a = await doe("POST", "", { titel: "Geen internet", soort: "storing" }), b = await doe("POST", "", { titel: "Traag", soort: "storing" }, eva);
  await doe("PATCH", `/${a.id}`, { hoort_bij: p.id }, baas); await doe("PATCH", `/${b.id}`, { hoort_bij: p.id }, baas); await doe("PATCH", `/${p.id}`, { hoort_bij: a.id }, baas, 400); assert.equal((await doe("GET", `/${p.id}`, undefined, baas)).eronder.length, 2);
  assert.equal((await doe("GET", `/${a.id}`)).hoortBij, null, "de melder ziet het andere ticket niet, want dat is niet van hem");
  await doe("POST", `/${p.id}/regels`, { tekst: "Router vervangen", daarna: "opgelost", ook: true }, baas); assert.deepEqual([(await doe("GET", `/${a.id}`)).stand, (await doe("GET", `/${b.id}`, undefined, eva)).oplossing], ["opgelost", "Router vervangen"]);
  const c = await doe("POST", "", { titel: "Over het netwerk", dingen: [{ soort: "tickets", id: String(a.id) }, { soort: "tickets", id: String(p.id) }, { soort: "onbekend", id: "1" }] }); assert.deepEqual(c.dingen.map((d: any) => d.titel), ["Geen internet"], "alleen wat je zelf mag zien"); assert.equal(ding(evaId, "tickets", String(a.id)), null);
  assert.deepEqual(verwijzingenNaar(timId, "tickets", String(a.id)).map((d) => d.titel), ["Over het netwerk"]); assert.deepEqual(verwijzingenNaar(evaId, "tickets", String(a.id)), []);
  assert.deepEqual((await doe("PUT", `/${c.id}/dingen`, { dingen: [] })).dingen, []);
  const plan = await doe("PATCH", `/${p.id}`, { soort: "wijziging", stand: "bezig", plan_van: Date.now() + 864e5, plan_tot: Date.now() + 9e7, risico: 2, terugweg: "Oude router terug" }, baas); assert.equal(plan.plan.risico, 2); assert.deepEqual(await lijst("stand=gepland", baas), [p.id]); await doe("PATCH", `/${p.id}`, { plan_tot: 5 }, baas, 400);
});

test("een bijlage blijft in Bestanden van wie hem toevoegt, en een notitie met bijlage blijft intern", async () => {
  const { map } = await doe("POST", "/map", {}, baas), grens = "x", up = await app.inject({ method: "POST", url: `/api/bestanden/upload?map=${map}`, headers: { authorization: `Bearer ${baas}`, "content-type": `multipart/form-data; boundary=${grens}` }, payload: `--${grens}\r\nContent-Disposition: form-data; name="f"; filename="log.txt"\r\nContent-Type: text/plain\r\n\r\ngeheime regel\r\n--${grens}--\r\n` }), f = ok(up)[0].id;
  const t = await doe("POST", "", { titel: "Iets met een log" }); await doe("POST", `/${t.id}/regels`, { tekst: "", intern: true, bijlagen: [{ soort: "bestand", id: f }] }, baas); const b = (await doe("GET", `/${t.id}`, undefined, baas)).bijlagen[0]; assert.equal(b.naam, "log.txt"); assert.equal((await call("GET", `/api/tickets/bijlage/${b.id}/inhoud`)).body, "geheime regel");
  assert.equal((await doe("GET", `/${t.id}`)).bijlagen.length, 0); await doe("GET", `/bijlage/${b.id}/inhoud`, undefined, tim, 404); await doe("POST", `/${t.id}/regels`, { tekst: "", bijlagen: [{ soort: "bestand", id: f }] }, baas); const z = (await doe("GET", `/${t.id}`)).bijlagen[0]; assert.equal((await call("GET", `/api/tickets/bijlage/${z.id}/inhoud`, undefined, tim)).body, "geheime regel"); await doe("GET", `/bijlage/${z.id}/inhoud`, undefined, eva, 404);
  assert.equal((await call("POST", `/api/tickets/${t.id}/regels`, { tekst: "", bijlagen: [{ soort: "bestand", id: f }] }, tim)).statusCode >= 400, true, "een bestand van een ander kun je niet meesturen");
});

test("de cloud zelf: een storing wordt één ticket, lost zichzelf op, en oude tickets gaan vanzelf dicht", async () => {
  const fout_ = { id: "schijf", title: "Schijfruimte", status: "fail", detail: "De schijf is bijna vol." } as never, goed = { id: "schijf", title: "Schijfruimte", status: "ok", detail: "" } as never;
  gezondheidTickets({}, [fout_]); assert.equal(db.prepare("SELECT COUNT(*) FROM tickets").pluck().get(), 0, "de eerste ronde na een start telt niet"); gezondheidTickets({ schijf: "ok" }, [fout_]); gezondheidTickets({ schijf: "ok" }, [fout_]);
  const [id] = await lijst("van=loket", baas), t = await doe("GET", `/${id}`, undefined, baas); assert.equal(db.prepare("SELECT COUNT(*) FROM tickets").pluck().get(), 1); assert.deepEqual([t.titel, t.bron, t.melder.id, t.voorrang], ["Schijfruimte", "cloud", 0, 1]); assert.equal(meldingen(1, "team.ticketnieuw").length, 0);
  gezondheidTickets({ schijf: "fail" }, [goed]); assert.equal((await doe("GET", `/${id}`, undefined, baas)).stand, "opgelost"); ticketRonde(Date.now() + 6 * 864e5); assert.equal((await doe("GET", `/${id}`, undefined, baas)).stand, "opgelost"); ticketRonde(Date.now() + 8 * 864e5); assert.equal((await doe("GET", `/${id}`, undefined, baas)).stand, "dicht");
  ruimTickets(Date.now() + 9000 * 864e5); await doe("GET", `/${id}`, undefined, baas); // standaard blijft alles staan
  await doe("PUT", "/regels", { vanzelf: false }, baas); gezondheidTickets({ schijf: "ok" }, [fout_]); assert.equal(db.prepare("SELECT COUNT(*) FROM tickets").pluck().get(), 1);
  const l = await doe("POST", "", { titel: "Blijft liggen" }); ticketRonde(Date.now() + 60 * 864e5); ticketRonde(Date.now() + 60 * 864e5); assert.deepEqual(meldingen(1, "team.tickettijd"), [`Ticket ${l.id} is te laat`]);
});

test("instellen: keuzes, tijden en wie het mag", async () => {
  const s = await doe("GET", "/instellen", undefined, baas); await doe("GET", "/instellen", undefined, sanne, 403); assert.equal(s.regels.sluitNa, 7); await doe("PUT", "/regels", { van: 600, tot: 500 }, baas, 400); await doe("PUT", "/regels", { klaar: ["1u", "1d", "9x", null] }, baas, 400);
  const t = await doe("POST", "", { titel: "Zonder afspraak" }); await doe("PUT", "/regels", { klaar: ["4u", "1d", null, null], reageer: [null, null, null, null] }, baas); assert.equal((await doe("GET", `/${t.id}`)).klaarVoor, null, "wat openstaat rekent mee");
  const k = { loket: hr, naam: "Verlof aanvragen", uitleg: "", soort: "vraag", gevolg: 3, haast: 3, akkoord: "", vragen: ["Van wanneer?"], stappen: [], volgorde: 0 }, { id } = await doe("POST", "/keuzes", k, baas); await doe("PUT", `/keuzes/${id}`, { ...k, naam: "Vrij vragen" }, baas); assert.ok((await doe("GET", "/stand")).keuzes.some((x: any) => x.naam === "Vrij vragen")); await doe("DELETE", `/keuzes/${id}`, undefined, baas); assert.ok(!(await doe("GET", "/stand")).keuzes.some((x: any) => x.id === id));
  // Het recht "Tickets oplossen" geeft toegang tot loketten zonder groep, en alleen daartoe.
  const van = await doe("POST", "", { titel: "Voor Personeelszaken", loket: hr }); await doe("GET", `/${t.id}`, undefined, eva, 404); ok(await call("PUT", `/api/rechten/van/${evaId}`, { punt: "recht-tickets", mag: true }));
  assert.equal((await doe("GET", `/${t.id}`, undefined, eva)).mag.helpen, true); await doe("GET", `/${van.id}`, undefined, eva, 404); assert.deepEqual((await doe("GET", `/${t.id}`, undefined, baas)).behandelaars.map((b: any) => b.id).sort(), [1, evaId]);
  // Gaat Eva weg, dan ligt haar werk weer open en blijft staan wat ze schreef, zonder haar naam.
  await doe("PATCH", `/${t.id}`, { wie: evaId }, eva); await doe("POST", `/${t.id}/regels`, { tekst: "Ik kijk ernaar" }, eva); ok(await call("DELETE", `/api/users/${evaId}`, { confirm: "eva" }));
  const na = await doe("GET", `/${t.id}`); assert.deepEqual([na.stand, na.wie, na.regels.find((r: any) => r.tekst === "Ik kijk ernaar").wie.naam], ["nieuw", null, null]);
});
