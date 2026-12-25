import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-vragen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "vraag.test"; process.env.MAIL_FROM = "owner@vraag.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setLinks } = await import("../src/bestanden/linkslot.js");
const { mijnDeellinks } = await import("../src/deellinks.js");
const { overzicht } = await import("../src/rollen/toegang.js");
const { wisAangemeld } = await import("../src/vertrek/index.js");
const { leesAntwoorden, leesVragen, uitslag } = await import("../src/vragenlijsten/vragen.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, sanne: string, tim: string, ip = 0;
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const gast = (url: string, velden?: Record<string, string>, extra: Record<string, string> = {}) => app.inject({ method: velden ? "POST" : "GET", url, remoteAddress: `203.0.113.${(ip = (ip + 1) % 250) + 1}`, headers: { ...(velden ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...extra }, ...(velden ? { payload: new URLSearchParams(velden).toString() } : {}) });
const keuze = (tekst: string, opties = ["Ja", "Nee"], verplicht = true) => ({ soort: "keuze", tekst, verplicht, opties });
const maak = async (o: object = {}) => ok(await call("POST", "/api/vragenlijsten", { titel: "Etentje", vragen: [keuze("Kom je?")], ...o }));
const deel = (id: string, wie: number[], dagen: number | null = null) => call("PUT", `/api/vragenlijsten/${id}/delen`, { wie, dagen });
const vulIn = async (id: string, antwoorden: unknown[], t: string) => call("POST", `/api/vragenlijsten/${id}/antwoord`, { antwoorden, versie: ok(await call("GET", `/api/vragenlijsten/${id}/invullen`, undefined, t)).versie }, t);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  for (const name of ["Sanne", "Tim"]) {
    ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, invite: false }));
    const t = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: name.toLowerCase(), password: `${name}-password` } })).token; if (name === "Sanne") sanne = t; else tim = t;
  }
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wat een geldige vraag en een geldig antwoord is, en de uitslag", () => {
  const v = leesVragen([keuze("A"), { soort: "meer", tekst: "B", verplicht: true, opties: ["x", "y", "z"] }, { soort: "cijfer", tekst: "C", verplicht: false, tot: 10 }, { soort: "getal", tekst: "D", verplicht: false }, { soort: "datum", tekst: "E", verplicht: false }, { soort: "tekst", tekst: "F", verplicht: false }] as never);
  const goed = (r: unknown[]) => leesAntwoorden(v, r), mis = (r: unknown[], re: RegExp) => assert.throws(() => goed(r), re);
  assert.deepEqual(goed([0, [2, 0, 2], 10, -1.5, "2028-02-29", " hoi\0 "]), [0, [0, 2], 10, -1.5, "2028-02-29", "hoi"]);
  mis([2, [0]], /vraag 1 klopt niet/); mis(["0", [0]], /vraag 1/); mis([0, []], /Vraag 2 is nog niet/); mis([null, [0]], /Vraag 1 is nog niet/); mis([0, [3]], /vraag 2/); mis([0, [0], 11], /vraag 3/); mis([0, [0], 0], /vraag 3/);
  mis([0, [0], null, Infinity], /vraag 4/); mis([0, [0], null, null, "2027-02-30"], /vraag 5/); mis([0, [0], null, null, null, "x".repeat(301)], /te lang/);
  assert.throws(() => leesVragen([keuze("A", ["x"])] as never), /minstens twee/); assert.throws(() => leesVragen([keuze("A", ["x", "x "])] as never), /twee keer/); assert.throws(() => leesVragen([keuze(" ")] as never), /geen tekst/);
  const u = uitslag(v, [{ naam: "S", antwoorden: [0, [0, 2], 8, 2, null, "ja"] }, { naam: "T", antwoorden: [1, [0], 5, 1, null, null] }], true);
  assert.deepEqual(u[1].opties!.map((o) => o.aantal), [2, 0, 1]); assert.equal(u[2].gemiddelde, 6.5); assert.equal(u[2].opties!.length, 10); assert.equal(u[3].som, 3); assert.deepEqual(u[5].teksten, [{ naam: "S", tekst: "ja" }]);
  assert.equal(uitslag(v, [], false)[5].teksten, undefined);
});

test("staat uit tot iemand het aanzet; opstellen, delen, antwoorden en wijzigen", async () => {
  ok(await call("GET", "/api/vragenlijsten"), 404); ok(await call("PUT", "/api/uitbreidingen/vragenlijsten", { aan: true, anderen: true }));
  ok(await call("POST", "/api/vragenlijsten", { titel: " ", vragen: [keuze("x")] }), 400); ok(await call("POST", "/api/vragenlijsten", { titel: "x", vragen: [] }), 400);
  const l = await maak(); assert.equal(l.status, "concept"); ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, sanne), 404);
  ok(await deel(l.id, []), 400); ok(await deel(l.id, [99]), 400); ok(await deel(l.id, [1, 2]));
  assert.match(db.prepare("SELECT titel FROM meldingen WHERE soort='delen.vragenlijst' AND user_id=2").pluck().get() as string, /stelt je een vraag/); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='delen.vragenlijst'").pluck().get(), 1, "niet aan jezelf en niet aan Tim");
  assert.equal(ok(await call("GET", "/api/vragenlijsten", undefined, sanne)).voorMij[0].klaar, false); assert.deepEqual(ok(await call("GET", "/api/vragenlijsten", undefined, tim)).voorMij, []);
  // Alleen de maker ziet of wijzigt iets; wie niet gevraagd is, komt er niet bij.
  for (const [m, u, b] of [["GET", ""], ["GET", "/uitslag"], ["GET", "/antwoorden"], ["GET", "/antwoorden.csv"], ["GET", "/delen"], ["DELETE", ""], ["DELETE", "/link"], ["PUT", "/delen", { wie: [2], dagen: null }], ["POST", "/kopie", {}], ["POST", "/status", { open: false }], ["POST", "/herinner", {}]] as [string, string, unknown?][]) ok(await call(m, `/api/vragenlijsten/${l.id}${u}`, b, sanne), 404);
  ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, tim), 404); ok(await call("POST", `/api/vragenlijsten/${l.id}/antwoord`, { antwoorden: [0], versie: "x" }, tim), 404);
  ok(await vulIn(l.id, [null], sanne), 400); ok(await call("POST", `/api/vragenlijsten/${l.id}/antwoord`, { antwoorden: [0], versie: "oud" }, sanne), 409);
  ok(await vulIn(l.id, [0], sanne)); ok(await vulIn(l.id, [1], sanne)); ok(await vulIn(l.id, [0], token));
  const u = ok(await call("GET", `/api/vragenlijsten/${l.id}/uitslag`)); assert.equal(u.aantal, 2); assert.deepEqual(u.uitslag[0].opties, [{ naam: "Ja", aantal: 1 }, { naam: "Nee", aantal: 1 }]);
  assert.equal(ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, sanne)).uitslag, null, "uitslag niet gedeeld");
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='delen.vragenantwoord'").pluck().get(), 1);
  // De vragen liggen nu vast, de naam niet. Een antwoord blijft staan als je iemand niet meer aanvinkt.
  ok(await call("PUT", `/api/vragenlijsten/${l.id}`, { titel: "Etentje", vragen: [keuze("Iets anders?")] }), 409); assert.equal(ok(await call("PUT", `/api/vragenlijsten/${l.id}`, { titel: "Diner", vragen: [keuze("Kom je?")] })).titel, "Diner");
  assert.equal(ok(await deel(l.id, [3])).wie.length, 3); assert.equal(ok(await call("POST", `/api/vragenlijsten/${l.id}/kopie`, {})).aantal, 0);
  ok(await call("POST", `/api/vragenlijsten/${l.id}/herinner`, {})); ok(await call("POST", `/api/vragenlijsten/${l.id}/herinner`, {}), 429);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='delen.vragenlijst' AND user_id=3").pluck().get(), 2); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='delen.vragenlijst' AND user_id=2").pluck().get(), 1, "Sanne antwoordde al");
  ok(await call("POST", `/api/vragenlijsten/${l.id}/status`, { open: false })); ok(await vulIn(l.id, [0], tim), 409); ok(await call("POST", `/api/vragenlijsten/${l.id}/status`, { open: true }));
  ok(await call("PUT", `/api/vragenlijsten/${l.id}`, { titel: "Diner", vragen: [keuze("Kom je?")], tot: Date.now() - 1000 })); ok(await vulIn(l.id, [0], tim), 409); ok(await call("POST", `/api/vragenlijsten/${l.id}/status`, { open: true }), 400);
  // Een antwoord weghalen geeft diegene opnieuw de kans.
  const rij = ok(await call("GET", `/api/vragenlijsten/${l.id}/antwoorden`)).items.find((a: any) => a.naam === "Sanne"); assert.deepEqual(rij.antwoorden, ["Nee"]); ok(await call("DELETE", `/api/vragenlijsten/${l.id}/antwoorden/${rij.id}`)); ok(await call("DELETE", `/api/vragenlijsten/${l.id}/antwoorden/${rij.id}`), 404);
  assert.equal(ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, sanne)).klaar, false);
  assert.equal(ok(await call("GET", "/api/zoeken?q=diner")).groepen.some((g: any) => g.soort === "vragenlijsten"), true);
});

test("anoniem: niet te zien van wie een antwoord is, ook niet in de database of bij te weinig antwoorden", async () => {
  const l = await maak({ anoniem: true, samen: true, vragen: [keuze("Tevreden?"), { soort: "lang", tekst: "Waarom?", verplicht: false }] }); ok(await deel(l.id, [1, 2, 3]));
  ok(await vulIn(l.id, [1, "Te druk"], sanne)); ok(await vulIn(l.id, [0, null], sanne), 409); ok(await vulIn(l.id, [0, null], token));
  const kijk = async () => ok(await call("GET", `/api/vragenlijsten/${l.id}/uitslag`)); let u = await kijk();
  assert.equal(u.uitslag, null); assert.equal(u.klaar, 2); assert.ok(u.wie.every((w: any) => !("klaar" in w)), "niet wie er antwoordde");
  assert.deepEqual(ok(await call("GET", `/api/vragenlijsten/${l.id}/antwoorden`)), { totaal: 0, items: [] }); ok(await call("GET", `/api/vragenlijsten/${l.id}/antwoorden.csv`), 409);
  assert.equal(ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, sanne)).uitslag, null);
  ok(await vulIn(l.id, [0, null], tim)); u = await kijk(); assert.deepEqual(u.uitslag[1].teksten, [{ naam: "", tekst: "Te druk" }]);
  assert.ok((db.prepare("SELECT * FROM vragenlijst_antwoorden WHERE lijst_id=?").all(l.id) as any[]).every((r) => r.user_id === null && r.naam === "" && r.gemaakt === null));
  const bij = ok(await call("GET", `/api/vragenlijsten/${l.id}/invullen`, undefined, sanne)); assert.deepEqual(bij.uitslag[0].opties.map((o: any) => o.aantal), [2, 1]); assert.equal(bij.uitslag[1].teksten, undefined); assert.equal(bij.mijn, null);
  ok(await call("PUT", `/api/vragenlijsten/${l.id}`, { titel: l.titel, vragen: l.vragen, anoniem: false, samen: true }), 409);
});

test("met een link: zonder account, volgens de regels voor links, en veilig in beeld", async () => {
  const l = await maak({ titel: "Feest <b>", samen: true, vragen: [keuze("Kom je?", ["Ja <i>", "Nee"]), { soort: "meer", tekst: "Eten?", verplicht: false, opties: ["Vis", "Vlees", "Vega"] }, { soort: "getal", tekst: "Hoeveel?", verplicht: false }, { soort: "tekst", tekst: "Nog iets?", verplicht: false }] });
  ok(await deel(l.id, [], 7), 403); setLinks(true); ok(await deel(l.id, [], 91), 400); const d = ok(await deel(l.id, [], 7)), pad = new URL(d.url).pathname;
  const blad = await gast(pad); assert.equal(blad.statusCode, 200); assert.match(blad.body, /Feest &lt;b&gt;/); assert.match(blad.body, /Ja &lt;i&gt;/); assert.doesNotMatch(blad.body, /<script/); assert.match(String(blad.headers["content-security-policy"]), /default-src 'none'/); assert.match((await gast(pad, undefined, { "accept-language": "en" })).body, /Your name/);
  const versie = /name="versie" value="(\w+)"/.exec(blad.body)![1], velden = { versie, naam: "=Jan <x>", v0: "0", v1_0: "1", v1_2: "1", v2: "2,5", v3: "Tot dan" };
  const fout = await gast(pad, { ...velden, v0: "", v3: "Bewaar \"mij\"" }); assert.equal(fout.statusCode, 400); assert.match(fout.body, /Vraag 1 is nog niet ingevuld/); assert.match(fout.body, /Bewaar &quot;mij&quot;/); assert.match(fout.body, /name="v1_2" value="1" checked/);
  assert.equal((await gast(pad, { ...velden, naam: " " })).statusCode, 400); assert.equal((await gast(pad, { ...velden, website: "x" })).statusCode, 400); assert.equal((await gast(pad, { ...velden, v0: "7" })).statusCode, 400); assert.equal((await gast(pad, { ...velden, versie: "oud" })).statusCode, 409);
  const goed = await gast(pad, velden); assert.equal(goed.statusCode, 303); const dank = await gast(pad, undefined, { cookie: String(goed.headers["set-cookie"]).split(";")[0] }); assert.match(dank.body, /antwoord is binnen/); assert.match(dank.body, /Ja &lt;i&gt;<\/span><b>1 \(100%\)/); assert.doesNotMatch(dank.body, /Jan|Tot dan/);
  assert.deepEqual(ok(await call("GET", `/api/vragenlijsten/${l.id}/antwoorden`)).items[0].antwoorden, ["Ja <i>", "Vis, Vega", 2.5, "Tot dan"]);
  const csv = (await call("GET", `/api/vragenlijsten/${l.id}/antwoorden.csv`)).body; assert.match(csv, /'=Jan <x>;/); assert.match(csv, /Vis, Vega;2,5;Tot dan/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0, "er gaat nooit mail uit");
  assert.equal(mijnDeellinks(1).find((x) => x.soort === "vragen")?.aantal, 1); assert.ok(overzicht().links.some((x) => x.soort === "vragen" && x.id === l.id));
  assert.ok(ok(await call("GET", "/api/logboek?groep=delen")).regels.some((r: any) => r.soort === "link-bij" && r.detail === "vragen"));
  // Dicht: uitgezet voor de hele cloud, voor de maker, verlopen, ingetrokken.
  const weg = async () => assert.equal((await gast(pad)).statusCode, 404), er = async () => assert.equal((await gast(pad)).statusCode, 200);
  setLinks(false); await weg(); setLinks(true); await er(); ok(await call("PUT", "/api/uitbreidingen/vragenlijsten", { aan: false, anderen: true })); await weg(); ok(await call("PUT", "/api/uitbreidingen/vragenlijsten", { aan: true })); await er();
  ok(await call("POST", `/api/vragenlijsten/${l.id}/status`, { open: false })); assert.match((await gast(pad)).body, /gesloten/); assert.equal((await gast(pad, velden)).statusCode, 409); ok(await call("POST", `/api/vragenlijsten/${l.id}/status`, { open: true }));
  db.prepare("UPDATE vragenlijsten SET link_tot=? WHERE id=?").run(Date.now() - 1, l.id); await weg(); assert.equal(new URL(ok(await deel(l.id, [], 1)).url).pathname, pad, "verlengen houdt dezelfde link");
  ok(await call("DELETE", `/api/toegang/vragen/${l.id}`)); await weg(); assert.notEqual(new URL(ok(await deel(l.id, [], 1)).url).pathname, pad, "een ingetrokken link komt niet terug"); assert.equal((await gast("/d/vragen/AAAAAAAAAAAAAAAAAAAAAA")).statusCode, 404);
});

test("niet te veel van één plek", async () => {
  const l = await maak({ anoniem: true }), pad = new URL(ok(await deel(l.id, [], 7)).url).pathname, versie = /name="versie" value="(\w+)"/.exec((await gast(pad)).body)![1];
  assert.doesNotMatch((await gast(pad)).body, /name="naam"/);
  const zelfde = () => app.inject({ method: "POST", url: pad, remoteAddress: "198.51.100.9", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: `versie=${versie}&v0=1` });
  for (let i = 0; i < 20; i++) assert.equal((await zelfde()).statusCode, 303); assert.equal((await zelfde()).statusCode, 429);
});

test("weggaan: eigen lijsten met alle antwoorden weg, en je antwoorden bij een ander ook", async () => {
  const l = await maak(); ok(await deel(l.id, [2, 3])); ok(await vulIn(l.id, [0], sanne)); ok(await vulIn(l.id, [0], tim));
  const van = ok(await call("POST", "/api/vragenlijsten", { titel: "Van Sanne", vragen: [keuze("?")] }, sanne)); ok(await call("PUT", `/api/vragenlijsten/${van.id}/delen`, { wie: [3], dagen: null }, sanne)); ok(await vulIn(van.id, [0], tim));
  db.transaction(() => wisAangemeld(2))(); const tel = (id: string) => db.prepare("SELECT COUNT(*) FROM vragenlijst_antwoorden WHERE lijst_id=?").pluck().get(id);
  assert.equal(tel(van.id), 0); assert.equal(tel(l.id), 1); ok(await call("GET", `/api/vragenlijsten/${l.id}`)); ok(await call("DELETE", `/api/vragenlijsten/${l.id}`)); assert.equal(tel(l.id), 0);
});
