/** Rooster: plannen en delen, waar de planner op moet letten, een week overnemen, diensten overnemen, je agenda, de uren en vertrekken. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rooster-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { maandag, plus } = await import("../src/rooster/basis.js"), { roosterRonde } = await import("../src/rooster/index.js"), { letOp } = await import("../src/rooster/letop.js");
const { standVan } = await import("../src/stand.js"), { staatErIn } = await import("../src/calendar/bezet.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", eva = "", sanneId = 0, timId = 0, evaId = 0, groep = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (method: string, url: string, body?: unknown, token = sanne, code = 200) => ok(await call(method, `/api/rooster${url}`, body, token), code);
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const meldingen = (wie: number, soort: string) => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").all(wie, soort) as { titel: string; tekst: string; link: string }[];
/** De week na de volgende: altijd in de toekomst, en ver genoeg voor een oproepkracht. */
const WEEK = plus(maandag(dagHier()), 14), dag = (n: number) => plus(WEEK, n), VROEG = { begin: 540, eind: 1020, pauze: 30 };
const zet = async (wie: number | null, dagen: string[], o: object = {}, token = sanne) => (await doe("POST", "/plan", { rooster: groep, wie, dagen, ...VROEG, taak: "Balie", ...o }, token)).ids as string[];
const deel = (week = WEEK, token = sanne) => doe("POST", "/delen", { rooster: groep, week }, token);
const plan = (week = WEEK, token = sanne) => doe("GET", `/plan?week=${week}&rooster=${groep}`, undefined, token);
const mij = (token = tim) => doe("GET", "", undefined, token);
const verlof = async (token: string, van: string, tot: string, soort = "verlof") => ok(await call("POST", "/api/team/verlof", { soort, van, tot }, token)).id as number;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva");
  ok(await call("GET", "/api/rooster"), 404); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" }));
  groep = ok(await call("POST", "/api/groepen", { naam: "Winkel", soort: "team", leden: [{ id: sanneId, beheer: true }, { id: timId }, { id: evaId }] })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(async () => { for (const t of ["diensten", "rooster_plan", "rooster_verzoek", "rooster_niet", "rooster_mens", "afwezig", "meldingen", "calendars"]) db.prepare(`DELETE FROM ${t}`).run(); db.prepare("DELETE FROM settings WHERE key LIKE 'rooster%'").run(); });

test("plannen, delen en wijzigen: het team ziet alleen wat gedeeld is, en krijgt één bericht", async () => {
  await doe("POST", "/plan", { rooster: groep, wie: timId, dagen: [dag(0)], ...VROEG }, tim, 403); await doe("GET", `/plan?week=${WEEK}&rooster=${groep}`, undefined, tim, 403); await doe("POST", "/plan", { rooster: 0, wie: timId, dagen: [dag(0)], ...VROEG }, sanne, 403);
  await doe("POST", "/plan", { rooster: groep, wie: 1, dagen: [dag(0)], ...VROEG }, sanne, 400); await doe("POST", "/plan", { rooster: groep, wie: timId, dagen: [dag(0)], begin: 600, eind: 540 }, sanne, 400);
  const [a, b] = await zet(timId, [dag(0), dag(1)]); let p = await plan();
  assert.equal(p.teDelen, 2); assert.equal(p.diensten.every((d: any) => d.nieuw), true); assert.equal(p.mensen.find((m: any) => m.id === timId).gepland, 900); assert.deepEqual(p.vaak, [{ ...VROEG, taak: "Balie" }]); assert.deepEqual((await mij()).mijn, []);
  const stand = standVan(timId).rooster; assert.deepEqual(await deel(), { gedeeld: 2, mensen: 1 }); assert.notEqual(standVan(timId).rooster, stand); assert.equal((await plan()).teDelen, 0);
  const m = await mij(); assert.deepEqual(m.mijn.map((d: any) => d.id), [a, b]); assert.deepEqual(m.maak, []); assert.equal(meldingen(timId, "team.rooster").length, 1); assert.match(meldingen(timId, "team.rooster")[0].titel, /staat klaar/); assert.match(meldingen(timId, "team.rooster")[0].tekst, /9:00 tot 17:00; .*9:00 tot 17:00/);
  // In zijn agenda, op Nederlandse tijd, en hij telt dan als bezet.
  const ev = db.prepare("SELECT e.*, v.soort FROM events e JOIN agenda_volgen v ON v.calendar_id = e.calendar_id WHERE e.user_id = ? ORDER BY e.start").all(timId) as any[]; assert.deepEqual(ev.map((e) => [e.title, e.soort]), [["Balie", "rooster"], ["Balie", "rooster"]]);
  assert.equal(new Date(ev[0].start).toLocaleString("sv-SE", { timeZone: "Europe/Amsterdam" }), `${dag(0)} 09:00:00`); assert.equal(staatErIn(timId, ev[0].start, ev[0].end).length > 0, true);

  // Een wijziging ziet Tim pas als Sanne weer deelt; terugzetten naar wat het was telt niet als wijziging.
  await doe("PATCH", `/plan/${a}`, { begin: 600 }); assert.equal((await mij()).mijn[0].begin, 540); assert.equal((await plan()).teDelen, 1); await doe("PATCH", `/plan/${a}`, { begin: 540 }); assert.equal((await plan()).teDelen, 0);
  await doe("PATCH", `/plan/${a}`, { wie: evaId }); const { dienst } = await doe("DELETE", `/plan/${b}`); p = await plan(); assert.equal(p.teDelen, 2); assert.equal(p.weggehaald, 1); const { id: _, ...rest } = dienst; await doe("PUT", `/plan/${b}`, rest); assert.equal((await plan()).teDelen, 1); await doe("DELETE", `/plan/${b}`);
  assert.deepEqual(await deel(), { gedeeld: 2, mensen: 2 }); assert.deepEqual((await mij()).mijn, []); assert.equal((await mij(eva)).mijn.length, 1); assert.match(meldingen(timId, "team.rooster").at(-1)!.titel, /gewijzigd/); assert.match(meldingen(timId, "team.rooster").at(-1)!.tekst, /niet te werken/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE user_id = ?").pluck().get(timId), 0); await doe("PATCH", `/plan/${a}`, { begin: 600 }, tim, 404);
  // Verschuift een dienst naar een andere week, dan is hij na het delen niet dubbel.
  await doe("PATCH", `/plan/${a}`, { dag: plus(WEEK, 8) }); await deel(); assert.deepEqual((await mij(eva)).mijn.map((d: any) => d.dag), [plus(WEEK, 8)]);
});

test("waar je op moet letten: verlof, ziek, niet kunnen, dubbel, rust, lange dagen en pauze", async () => {
  await verlof(tim, dag(0), dag(0)); await verlof(tim, dag(1), dag(1), "ziek"); await doe("POST", "/niet", { weekdag: 3, begin: 0, eind: 600 }, tim); await doe("POST", "/niet", {}, tim, 400);
  const kijk = async (dagen: string[], o: object = {}, wie: number | null = timId) => (await doe("POST", "/plan/kijk", { rooster: groep, wie, dagen, ...VROEG, ...o })).let.map((l: any) => [l.wat, ...(l.n === undefined ? [] : [l.n])]);
  assert.deepEqual(await kijk([dag(0)]), [["gevraagd"]]); assert.deepEqual(await kijk([dag(1)]), [["ziek"]]); assert.deepEqual(await kijk([dag(2)]), [["niet"]]); assert.deepEqual(await kijk([dag(2)], { begin: 600 }), []); assert.deepEqual(await kijk([dag(1)], { begin: 1320, eind: 1800, pauze: 30 }), [["ziek"], ["niet"]]); // de nacht op woensdag
  await zet(timId, [dag(3)]); assert.deepEqual(await kijk([dag(3)], { begin: 960, eind: 1200, pauze: 0 }), [["dubbel"]]); assert.deepEqual(await kijk([dag(4)], { begin: 240, eind: 480, pauze: 0 }), []); // precies elf uur mag
  assert.deepEqual(await kijk([dag(4)], { begin: 180, eind: 480, pauze: 0 }), [["rust", 600]]); assert.deepEqual(await kijk([dag(3)], { begin: 1080, eind: 1260, pauze: 0 }), []); // een onderbroken dienst
  assert.deepEqual(await kijk([dag(4)], { begin: 480, eind: 1290, pauze: 60 }), [["lang", 750]]); assert.deepEqual(await kijk([dag(4)], { pauze: 0 }), [["pauze", 30]]); assert.deepEqual(await kijk([dag(4)], { begin: 480, eind: 1110, pauze: 30 }), []); assert.deepEqual(await kijk([dag(4)], { begin: 480, eind: 1170, pauze: 30 }, null), [["pauze", 45]]);
  const veel = [0, 1, 2, 3, 4, 5].map((n) => ({ id: String(n), rooster: 0, user_id: evaId, dag: dag(n), begin: 480, eind: 1140, pauze: 45, taak: "", notitie: "" })); assert.deepEqual(letOp(veel[5], { andere: veel, weg: [], niet: [] }), [{ wat: "week", n: 3690 }]); assert.deepEqual(letOp(veel[5], { andere: veel.slice(1), weg: [], niet: [] }), []);

  // De planner ziet het bij de dienst, en later nog als iemand intussen ziek wordt. Collega's zien alleen dat iemand er niet is.
  const [d] = await zet(evaId, [dag(5)]); await zet(timId, [dag(0)]); await deel(); let p = await plan(); assert.deepEqual(p.diensten.map((x: any) => [x.wie, x.let.map((l: any) => l.wat)]), [[timId, ["gevraagd"]], [timId, []], [evaId, []]]); assert.deepEqual(p.mensen.find((m: any) => m.id === timId).niet, [{ weekdag: 3, dag: null, begin: 0, eind: 600 }]);
  await verlof(eva, dag(5), dag(6), "ziek"); p = await plan(); assert.deepEqual(p.diensten.find((x: any) => x.id === d).let, [{ wat: "ziek" }]); assert.deepEqual((await mij(sanne)).botst.map((x: any) => x.naam), WEEK > plus(dagHier(), 9) ? [] : ["Eva"]);
  const w = await doe("GET", `/week?week=${dag(3)}`, undefined, tim); assert.deepEqual(w.weg.filter((x: any) => x.wie === evaId), [{ wie: evaId, van: dag(5), tot: dag(6) }]); assert.equal(JSON.stringify(w).includes("ziek"), false); assert.equal(w.mensen.length, 3); assert.equal(w.dagen.length, 7);
  // Wie over het verlof beslist ziet dat er dan een dienst staat.
  assert.deepEqual(ok(await call("GET", `/api/team/verlof?jaar=${dag(0).slice(0, 4)}`, undefined, sanne)).beslissen.map((a: any) => a.diensten), [1]);
});

test("een week overnemen: wie verlof heeft krijgt een open dienst, en twee keer kopiëren geeft niets dubbel", async () => {
  await zet(timId, [dag(0), dag(1)]); await zet(evaId, [dag(1)]); await zet(null, [dag(2)]); const naar = plus(WEEK, 7), id = await verlof(tim, dag(8), dag(8)); ok(await call("POST", `/api/team/verlof/${id}/besluit`, { goed: true }, sanne));
  await doe("POST", "/plan/kopie", { rooster: groep, van: plus(WEEK, 70), naar }, sanne, 404); assert.deepEqual(await doe("POST", "/plan/kopie", { rooster: groep, van: WEEK, naar }), { gemaakt: 4, open: 1 });
  const p = await plan(naar); assert.deepEqual(p.diensten.map((d: any) => [d.dag, d.wie]).sort(), [[dag(7), timId], [dag(8), evaId], [dag(8), null], [dag(9), null]].sort()); assert.equal((await doe("POST", "/plan/kopie", { rooster: groep, van: WEEK, naar })).gemaakt, 0);
});

test("een dienst laten overnemen: vragen, melden, en wie het rooster maakt zegt ja", async () => {
  const [a] = await zet(timId, [dag(0)]), [vrij] = await zet(null, [dag(1)]), [botst] = await zet(evaId, [dag(3)]); await deel(); assert.match(meldingen(evaId, "team.dienstvrij")[0].titel, /Er is een dienst vrij/);
  await doe("POST", `/diensten/${a}/neem`, undefined, eva, 409); await doe("POST", `/diensten/${a}/zoekt`, {}, eva, 404); await doe("POST", `/diensten/${a}/zoekt`, {}, tim); assert.match(meldingen(evaId, "team.dienstvrij").at(-1)!.titel, /Tim zoekt iemand/); assert.deepEqual((await mij()).mijn[0].zoekt, { aan: null });
  const e = await mij(eva); assert.deepEqual(e.vrij.map((d: any) => [d.id, d.van, d.past, d.gevraagd]), [[a, "Tim", true, false], [vrij, null, true, false]]); const was = [1, sanneId, timId].map((id) => standVan(id).rooster); assert.deepEqual(await doe("POST", `/diensten/${a}/neem`, undefined, eva), { klaar: false }); assert.ok([1, sanneId, timId].every((id, n) => standVan(id).rooster !== was[n]), "ook het scherm van de eigenaar hoort het meteen"); await doe("POST", `/diensten/${a}/neem`, undefined, eva);
  assert.match(meldingen(sanneId, "team.dienstvraag")[0].titel, /Eva wil een dienst overnemen/); assert.equal(meldingen(sanneId, "team.dienstvraag").length, 1); const s = await mij(sanne); assert.deepEqual(s.beslis.map((v: any) => [v.van, v.naar, v.dag]), [["Tim", "Eva", dag(0)]]); assert.deepEqual((await mij()).mijn[0].wil, ["Eva"]);
  await doe("POST", `/verzoeken/${s.beslis[0].id}/besluit`, { goed: true }, tim, 404); await doe("POST", `/verzoeken/${s.beslis[0].id}/besluit`, { goed: true }); assert.deepEqual((await mij()).mijn, []); assert.equal((await mij(eva)).mijn[0].id, a); assert.equal((await plan()).teDelen, 0); assert.match(meldingen(timId, "team.rooster").at(-1)!.titel, /Eva neemt je dienst over/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE user_id = ?").pluck().get(evaId), 2);
  // Twee mensen willen de open dienst: de ene krijgt hem, de ander hoort dat het niet doorgaat.
  await doe("POST", `/diensten/${vrij}/neem`, undefined, eva); await doe("POST", `/diensten/${vrij}/neem`, undefined, tim); const l = (await mij(sanne)).beslis; assert.equal(l.length, 2); await doe("POST", `/verzoeken/${l.find((v: any) => v.naar === "Tim").id}/besluit`, { goed: true }); assert.match(meldingen(evaId, "team.rooster").at(-1)!.titel, /krijgt deze dienst niet/); assert.deepEqual((await mij(sanne)).beslis, []);
  // Rechtstreeks aan iemand vragen, en je bedenken.
  await doe("POST", `/diensten/${botst}/zoekt`, { aan: timId }, eva); assert.equal((await mij()).vrij.length, 1); assert.equal((await mij(sanne)).vrij.length, 0); await doe("DELETE", `/diensten/${botst}/zoekt`, undefined, eva); assert.equal((await mij()).vrij.length, 0);
  // De eigenaar kiest: meteen, of helemaal niet.
  await doe("PUT", "/regels", { ruilen: "vrij" }, sanne, 403); await doe("PUT", "/regels", { ruilen: "vrij" }, baas); await doe("POST", `/diensten/${botst}/zoekt`, {}, eva); assert.deepEqual(await doe("POST", `/diensten/${botst}/neem`, undefined, tim), { klaar: true }); await zet(timId, [dag(4)]); const [x] = await zet(null, [dag(4)], { begin: 600 }); await deel(); await doe("POST", `/diensten/${x}/neem`, undefined, tim, 409);
  await doe("PUT", "/regels", { ruilen: "uit" }, baas); await doe("POST", `/diensten/${x}/neem`, undefined, eva, 403); assert.deepEqual((await mij(eva)).vrij, []);
});

test("alleen jezelf zien, je agenda weghalen, oproepkrachten en het rooster voor iedereen", async () => {
  await zet(timId, [dag(0)]); await zet(evaId, [dag(0)]); await deel(); await doe("PUT", "/regels", { zien: "eigen" }, baas); const w = await doe("GET", `/week?week=${WEEK}`, undefined, tim); assert.deepEqual(w.diensten.map((d: any) => d.wie), [timId]); assert.deepEqual([w.mensen.length, w.weg], [1, []]); assert.equal((await doe("GET", `/week?week=${WEEK}`)).diensten.length, 2);
  assert.equal((await mij()).agenda, true); await doe("PUT", "/agenda", { aan: false }, tim); await zet(timId, [dag(1)]); await deel(); assert.equal((await mij()).agenda, false); assert.equal((await doe("PUT", "/agenda", { aan: true }, tim)).aan, true); assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE user_id = ?").pluck().get(timId), 2);
  // Kort van tevoren iets veranderen bij een oproepkracht: dat zeggen we voor het delen.
  await doe("PUT", `/mensen/${timId}`, { uren: 1200, oproep: true }, tim, 403); await doe("PUT", `/mensen/${timId}`, { uren: 1200, oproep: true }); const nu = dagHier(); await zet(timId, [nu]); await zet(evaId, [nu]); const p = await plan(nu); assert.deepEqual(p.telaat, ["Tim"]); assert.deepEqual([p.mensen.find((m: any) => m.id === timId).uren, p.mensen.find((m: any) => m.id === timId).oproep], [1200, true]); assert.deepEqual((await plan()).telaat, []);
  // Zonder groep maakt de eigenaar één rooster voor iedereen.
  await doe("POST", "/plan", { rooster: 0, wie: evaId, dagen: [dag(2)], ...VROEG }, baas); await doe("POST", "/delen", { rooster: 0, week: WEEK }, baas); assert.equal((await mij(eva)).mijn.some((d: any) => d.rooster === 0), true); assert.deepEqual((await mij(baas)).maak.map((r: any) => r.naam), ["", "Winkel"]); assert.deepEqual((await mij(sanne)).maak.map((r: any) => r.id), [groep]);
  assert.deepEqual(ok(await call("GET", "/api/team", undefined, sanne)).mensen.find((m: any) => m.id === timId).werkt, null); await doe("PUT", "/regels", { zien: "team" }, baas); await deel(nu); assert.deepEqual(ok(await call("GET", "/api/team", undefined, sanne)).mensen.find((m: any) => m.id === timId).werkt, { begin: 540, eind: 1020 });
});

test("de uren van een maand, opruimen, en wie weggaat laat open diensten achter", async () => {
  const m = dag(0).slice(0, 7), zelfde = [0, 1, 2].map(dag).filter((d) => d.startsWith(m)); await zet(timId, zelfde); await zet(evaId, [dag(0)], { begin: 1320, eind: 1800, taak: "=Nacht" }); await deel();
  const u = await doe("GET", `/uren?maand=${m}&rooster=${groep}`); assert.deepEqual(u.mensen.map((x: any) => [x.naam, x.diensten, x.uren]), [["Eva", 1, 450], ["Sanne", 0, 0], ["Tim", zelfde.length, 450 * zelfde.length]]); assert.deepEqual((await doe("GET", `/uren?maand=${m}&rooster=${groep}`, undefined, tim)).mensen.map((x: any) => x.naam), ["Tim"]);
  const csv = (await call("GET", `/api/rooster/uren.csv?maand=${m}&rooster=${groep}`, undefined, sanne)).body; assert.match(csv, /Eva;Werk;[\d-]+;22:00;06:00;30;7,5;;'=Nacht/); assert.match(csv, /Tim;Totaal/);
  // Een oud rooster gaat weg na de tijd bij Regels; een jaar oud blijft staan.
  const [id, ad] = await add("Ad"); ok(await call("PATCH", `/api/groepen/${groep}`, { leden: [{ id: sanneId, beheer: true }, { id: timId }, { id: evaId }, { id }] })); const oud = plus(dagHier(), -400), ouder = plus(dagHier(), -800); await zet(id, [oud, ouder, dag(0)]); for (const w of [oud, ouder, WEEK]) await deel(w);
  await roosterRonde(); assert.deepEqual((await mij(ad)).mijn.length, 1); assert.equal(db.prepare("SELECT COUNT(*) FROM diensten WHERE user_id = ?").pluck().get(id), 2);
  ok(await call("DELETE", `/api/users/${id}`, { confirm: "ad" })); assert.deepEqual(db.prepare("SELECT dag, user_id, naam FROM diensten WHERE naam <> '' OR (user_id IS NULL AND dag = ?) ORDER BY dag").all(dag(0)), [{ dag: oud, user_id: null, naam: "Ad" }, { dag: dag(0), user_id: null, naam: "" }]); assert.equal((await plan()).teDelen, 0); assert.equal((await doe("GET", `/uren?maand=${oud.slice(0, 7)}&rooster=${groep}`)).mensen.find((x: any) => x.naam === "Ad").uren, 450);
});

test("een groot team: niemand wacht op ieders agenda, en wie er een mist krijgt hem bij de vaste ronde", async () => {
  const { heeftVanzelf } = await import("../src/calendar/volgen.js"), agendas = () => db.prepare("SELECT user_id FROM agenda_volgen WHERE soort = 'rooster' ORDER BY user_id").pluck().all() as number[];
  const extra: number[] = []; for (const n of ["Noor", "Olaf", "Puk", "Quint", "Roos", "Stijn"]) extra.push((await add(n))[0]);
  db.prepare("DELETE FROM calendars WHERE id IN (SELECT calendar_id FROM agenda_volgen WHERE soort = 'rooster')").run(); db.prepare("DELETE FROM settings WHERE key LIKE 'rooster_uit:%'").run();
  for (const id of extra) await doe("POST", "/plan", { rooster: 0, wie: id, dagen: [dag(2)], ...VROEG }, baas); const r = await doe("POST", "/delen", { rooster: 0, week: WEEK }, baas); assert.ok(r.mensen >= 6);
  for (let i = 0; i < 100 && !extra.every((id) => heeftVanzelf(id, "rooster")); i++) await new Promise((k) => setTimeout(k, 50)); assert.ok(extra.every((id) => agendas().includes(id)));
  db.prepare("DELETE FROM calendars WHERE id = ?").run(heeftVanzelf(extra[0], "rooster")); db.prepare("INSERT INTO settings (key, value) VALUES (?, '1')").run(`rooster_uit:${extra[1]}`); db.prepare("DELETE FROM calendars WHERE id = ?").run(heeftVanzelf(extra[1], "rooster"));
  await roosterRonde(); assert.ok(heeftVanzelf(extra[0], "rooster")); assert.equal(heeftVanzelf(extra[1], "rooster"), undefined);
  await doe("POST", "/plan", { rooster: 0, wie: null, dagen: [dag(0), "2027-02-31"], ...VROEG }, baas, 400); await doe("POST", "/plan", { rooster: 999, wie: null, dagen: [dag(0)], ...VROEG }, baas, 403);
});
