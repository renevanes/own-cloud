/** Chat: wie in een gesprek zit ziet alles van dat gesprek, en verder niemand; ook de eigenaar van de cloud niet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { openLijn } from "./helpers/lijn.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-chat-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "chat.test"; process.env.MAIL_FROM = "owner@chat.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { kiesOnderdeel, onderdeelAan } = await import("../src/gebruik/index.js");
const { ruimChat } = await import("../src/chat/index.js");
const { cloudGeldt } = await import("../src/beleid/index.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { resetRateLimitsForTests } = await import("../src/security/rateLimit.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
let app: Awaited<ReturnType<typeof buildApp>>, basis: string;
const t: Record<string, string> = {}, id: Record<string, number> = { eigenaar: 1 };
const call = (method: string, url: string, payload?: unknown, wie = "eigenaar") => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t[wie]}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const nee = (r: any, code: number) => assert.equal(r.statusCode, code, r.body);
const zeg = (g: number, tekst: string, wie = "eigenaar", meer = {}) => call("POST", `/api/chat/${g}/berichten`, { tekst, sleutel: crypto.randomUUID(), ...meer }, wie);
const lees = async (g: number, wie = "eigenaar", vraag = "") => ok(await call("GET", `/api/chat/${g}${vraag}`, undefined, wie));
const teksten = async (g: number, wie = "eigenaar", vraag = "") => (await lees(g, wie, vraag)).berichten.filter((b: any) => !b.wat).map((b: any) => b.tekst ?? "(weg)");
const lijst = async (wie = "eigenaar") => ok(await call("GET", "/api/chat", undefined, wie)).items as any[];
const begin = async (body: object, wie = "eigenaar") => ok(await call("POST", "/api/chat/gesprekken", body, wie)).id as number;
const nieuw = async (wie: string) => ok(await call("GET", "/api/chat/aantal", undefined, wie)).nieuw as number;
const bestand = async (naam: string, inhoud: string | Buffer, wie = "eigenaar", map = "") => {
  const grens = "xXx", data = Buffer.concat([Buffer.from(`--${grens}\r\nContent-Disposition: form-data; name="f"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.from(inhoud), Buffer.from(`\r\n--${grens}--\r\n`)]);
  return ok(await app.inject({ method: "POST", url: `/api/bestanden/upload${map}`, payload: data, headers: { authorization: `Bearer ${t[wie]}`, "content-type": `multipart/form-data; boundary=${grens}` } }))[0].id as number;
};

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); t.eigenaar = createToken();
  for (const naam of ["Sanne", "Tim", "Els"]) {
    const wie = naam.toLowerCase(); id[wie] = ok(await call("POST", "/api/users", { name: naam, localpart: wie, password: `${naam}-password`, invite: false })).user.id;
    t[wie] = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: wie, password: `${naam}-password` } })).token;
  }
  basis = await app.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("staat uit tot je kiest waarvoor je de cloud gebruikt, en is per persoon uit te zetten", async () => {
  nee(await call("GET", "/api/chat"), 404); kiesOnderdeel("chat", { aan: true }); assert.deepEqual(await lijst(), []);
  assert.equal(onderdeelAan("chat", id.sanne), true);
  const m = ok(await call("GET", "/api/chat/mensen")); assert.deepEqual(m.mensen.map((x: any) => x.naam), ["Els", "Sanne", "Tim"]); assert.equal(m.ik.id, 1);
});

test("twee mensen: één gesprek, meteen te zien, en hoeveel er nieuw is", async () => {
  const g = await begin({ mens: id.sanne }); assert.equal(await begin({ mens: 1 }, "sanne"), g, "van twee mensen is er één gesprek");
  assert.equal((await lijst("sanne")).length, 0, "een leeg gesprek staat nog nergens");
  const lijn = await openLijn(basis, t.sanne), een = ok(await zeg(g, "  Hoi Sanne! ")); assert.equal(een.tekst, "Hoi Sanne!");
  const { chat } = await lijn.wacht((o) => o.chat); assert.deepEqual(chat, { id: g, nr: een.nr }, "over de lijn gaat alleen dát er iets is"); await lijn.wacht((o) => o.stand);
  assert.equal(await nieuw("sanne"), 1); assert.equal(await nieuw("eigenaar"), 0);
  const [rij] = await lijst("sanne"); assert.equal(rij.nieuw, 1); assert.equal(rij.laatst.tekst, "Hoi Sanne!"); assert.equal(rij.mensen.length, 1);
  ok(await call("POST", `/api/chat/${g}/typt`, {}, "eigenaar")); assert.equal((await lijn.wacht((o) => o.chat?.typt)).chat.typt.id, 1);
  assert.equal(ok(await call("POST", `/api/chat/${g}/gelezen`, { nr: 99 }, "sanne")).nieuw, 0); assert.equal(await nieuw("sanne"), 0);
  // Hetzelfde bericht nog eens sturen, omdat het antwoord niet aankwam, geeft geen tweede.
  const sleutel = crypto.randomUUID(), a = ok(await zeg(g, "Alles goed?", "sanne", { sleutel, antwoord: een.nr })), b = ok(await zeg(g, "Alles goed?", "sanne", { sleutel, antwoord: een.nr }));
  assert.equal(a.nr, b.nr); assert.deepEqual(await teksten(g), ["Hoi Sanne!", "Alles goed?"]); assert.deepEqual(a.antwoord, { nr: een.nr, van: 1, tekst: "Hoi Sanne!" });
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'chat.bericht'").pluck().get(), 0, "geen meldingen zolang je ze niet zelf aanzet");
  assert.equal(db.prepare("SELECT COUNT(*) FROM api_operations WHERE response LIKE '%Alles goed%'").pluck().get(), 0, "een bericht staat alleen in het gesprek");
  lijn.dicht(); await lijn.klaar;
});

test("wie er niet in zit komt er niet in: ook de eigenaar niet, en ook niet met een nummer uit een ander gesprek", async () => {
  const g = await begin({ mens: id.tim }, "sanne"), b = ok(await zeg(g, "Dit is geheim", "sanne"));
  for (const wie of ["eigenaar", "els"]) {
    nee(await call("GET", `/api/chat/${g}`, undefined, wie), 404); nee(await zeg(g, "hallo", wie), 404); nee(await call("POST", `/api/chat/${g}/gelezen`, { nr: 1 }, wie), 404); nee(await call("DELETE", `/api/chat/${g}/berichten/${b.nr}`, undefined, wie), 404);
    nee(await call("POST", `/api/chat/${g}/leden`, { mensen: [id[wie]] }, wie), 404); nee(await call("PATCH", `/api/chat/${g}`, { naam: "x" }, wie), 404); nee(await call("POST", `/api/chat/${g}/typt`, {}, wie), 404);
    assert.ok(!(await lijst(wie)).some((x) => x.id === g)); assert.equal(ok(await call("GET", "/api/chat/zoek?q=geheim", undefined, wie)).totaal, 0);
    assert.ok(!ok(await call("GET", "/api/zoeken?q=geheim", undefined, wie)).groepen.some((x: any) => x.soort === "chat" && x.totaal));
  }
  assert.equal(ok(await call("GET", "/api/chat/zoek?q=GEHEIM", undefined, "tim")).totaal, 1);
  // Een bericht van een ander wijzig je niet; dat van jezelf wel, en weg is echt weg.
  nee(await call("PATCH", `/api/chat/${g}/berichten/${b.nr}`, { tekst: "anders" }, "tim"), 403); nee(await call("DELETE", `/api/chat/${g}/berichten/${b.nr}`, undefined, "tim"), 403);
  assert.equal(ok(await call("PATCH", `/api/chat/${g}/berichten/${b.nr}`, { tekst: "Dit is niet geheim" }, "sanne")).gewijzigd, true); assert.deepEqual(await teksten(g, "tim"), ["Dit is niet geheim"]);
  ok(await call("DELETE", `/api/chat/${g}/berichten/${b.nr}`, undefined, "sanne")); assert.deepEqual(await teksten(g, "tim"), ["(weg)"]);
  assert.equal(db.prepare("SELECT tekst FROM chat_berichten WHERE gesprek_id = ? AND nr = ?").pluck().get(g, b.nr), ""); assert.equal(await nieuw("tim"), 0);
});

test("met meer mensen: erbij zetten, eruit halen, weggaan en een naam", async () => {
  const g = await begin({ mensen: [id.sanne, id.tim], naam: "Feest" }); ok(await zeg(g, "Els is jarig, verklap niets"));
  assert.equal(await nieuw("tim"), 1); ok(await call("PATCH", `/api/chat/${g}`, { stil: true }, "tim")); assert.equal(await nieuw("tim"), 0, "een stil gesprek telt niet mee"); assert.equal((await lijst("tim"))[0].nieuw, 1);
  ok(await call("POST", `/api/chat/${g}/leden`, { mensen: [id.els, id.tim] }, "sanne")); const na = ok(await zeg(g, "Welkom Els", "sanne", { antwoord: 2 }));
  assert.deepEqual(await teksten(g, "els"), ["Welkom Els"], "wie erbij komt ziet niet wat er eerder stond"); assert.deepEqual((await lees(g, "els")).berichten.at(-1).antwoord, { nr: null, van: null, tekst: "" }, "ook niet in een antwoord"); assert.equal(na.antwoord.tekst, "Els is jarig, verklap niets");
  assert.equal(ok(await call("GET", "/api/chat/zoek?q=jarig", undefined, "els")).totaal, 0); nee(await zeg(g, "Wat dan?", "els", { antwoord: 2 }), 404);
  nee(await call("DELETE", `/api/chat/${g}/leden/${id.tim}`, undefined, "sanne"), 403); ok(await call("DELETE", `/api/chat/${g}/leden/${id.els}`)); nee(await call("GET", `/api/chat/${g}`, undefined, "els"), 404);
  ok(await call("PATCH", `/api/chat/${g}`, { naam: "Verrassing" }, "tim")); assert.deepEqual((await lees(g)).berichten.filter((b: any) => b.wat).map((b: any) => b.wat), ["begin", "erbij", "eruit", "naam"]);
  ok(await call("DELETE", `/api/chat/${g}/leden/1`)); nee(await call("GET", `/api/chat/${g}`), 404); assert.equal((await lees(g, "sanne")).gesprek.begonnen, true, "een ander neemt het over");
  ok(await call("DELETE", `/api/chat/${g}/leden/${id.sanne}`, undefined, "sanne")); ok(await call("DELETE", `/api/chat/${g}/leden/${id.tim}`, undefined, "tim"));
  assert.equal(db.prepare("SELECT COUNT(*) FROM chat_berichten WHERE gesprek_id = ?").pluck().get(g), 0, "is iedereen weg, dan is het gesprek weg");
});

test("een groep en een project: wie erbij mag praat mee, en wie eruit gaat niet meer", async () => {
  const groep = ok(await call("POST", "/api/groepen", { naam: "Team", soort: "team", leden: [{ id: id.sanne, beheer: false }, { id: 1, beheer: true }] })).id as number;
  nee(await call("POST", "/api/chat/gesprekken", { over: "groep", ding: String(groep) }, "tim"), 404);
  const g = await begin({ over: "groep", ding: String(groep) }, "sanne"); assert.equal(await begin({ over: "groep", ding: String(groep) }), g); ok(await zeg(g, "Morgen vergadering"));
  assert.equal((await lijst("sanne")).find((x) => x.id === g).naam, "Team");
  const zet = async (leden: number[]) => ok(await call("PATCH", `/api/groepen/${groep}`, { leden: leden.map((x) => ({ id: x, beheer: x === 1 })) }));
  await zet([1, id.tim]); nee(await call("GET", `/api/chat/${g}`, undefined, "sanne"), 404); assert.ok(!(await lijst("sanne")).some((x) => x.id === g));
  assert.ok((await lijst("tim")).some((x) => x.id === g), "je groep staat er vanzelf"); assert.deepEqual(await teksten(g, "tim"), []); ok(await zeg(g, "Hoi Tim")); assert.deepEqual(await teksten(g, "tim"), ["Hoi Tim"]);
  // De groep verdwijnt: het gesprek blijft van wie erin zaten.
  ok(await call("DELETE", `/api/groepen/${groep}`, { confirm: "Team" })); assert.deepEqual(await teksten(g), ["Morgen vergadering", "Hoi Tim"]); assert.equal((await lees(g, "tim")).gesprek.soort, "mensen"); assert.equal((await lees(g, "tim")).gesprek.naam, "Team");

  kiesOnderdeel("werk", { aan: true });
  const klant = ok(await call("POST", "/api/klanten", { naam: "Bakker" })).id as string, project = ok(await call("POST", `/api/klanten/${klant}/projecten`, { naam: "Website" })).id as string;
  db.prepare("INSERT INTO project_team (project_id, user_id, erbij) VALUES (?,?,?)").run(project, id.els, Date.now());
  const p = await begin({ over: "project", ding: project }); ok(await zeg(p, "Eerste schets staat klaar")); assert.deepEqual(await teksten(p, "els"), ["Eerste schets staat klaar"]); nee(await call("GET", `/api/chat/${p}`, undefined, "tim"), 404);
  const k = await begin({ over: "klant", ding: klant }, "els"); assert.deepEqual((await lees(k)).gesprek.mensen.map((m: any) => m.id).sort(), [1, id.els]);
  db.prepare("DELETE FROM project_team WHERE user_id = ?").run(id.els); nee(await call("GET", `/api/chat/${p}`, undefined, "els"), 404); nee(await call("GET", `/api/chat/${k}`, undefined, "els"), 404); assert.equal(await nieuw("els"), 0);
});

test("foto's en bestanden: te zien voor wie in het gesprek zit, zolang het bericht er staat", async () => {
  const g = await begin({ mens: id.sanne }), f = await bestand("offerte.txt", "drie euro"), klein = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c33" } }).jpeg().toBuffer(), plaatje = await bestand("rood.jpg", klein);
  const pad = path.join(tmp, "foto.jpg"); await sharp({ create: { width: 80, height: 60, channels: 3, background: "#3c3" } }).withExif({ IFD3: { GPSLatitude: "52/1 0/1 0/1", GPSLatitudeRef: "N", GPSLongitude: "5/1 0/1 0/1", GPSLongitudeRef: "E" } }).jpeg().toFile(pad);
  const foto = (await addPhotoFromFile(pad, { filename: "strand.jpg" }) as any).id as number;
  const b = ok(await zeg(g, "", "eigenaar", { bijlagen: [{ soort: "bestand", id: f }, { soort: "bestand", id: plaatje }, { soort: "foto", id: foto }] }));
  assert.deepEqual(b.bijlagen.map((x: any) => [x.naam, x.kijk, x.foto, x.weg]), [["offerte.txt", "", false, false], ["rood.jpg", "beeld", false, false], ["strand.jpg", "beeld", true, false]]);
  assert.match((await lijst("sanne")).find((x) => x.id === g).laatst.tekst, /^offerte\.txt, rood\.jpg/); assert.equal(ok(await call("GET", "/api/chat/zoek?q=strand", undefined, "sanne")).totaal, 1);
  const [doc, jpg, strand] = b.bijlagen.map((x: any) => `/api/chat/bijlage/${x.id}`);
  assert.equal((await call("GET", `${doc}/inhoud`, undefined, "sanne")).body, "drie euro"); for (const u of [`${jpg}/klein`, `${strand}/klein`, `${strand}/inhoud`]) { const r = await call("GET", u, undefined, "sanne"); nee(r, 200); assert.match(String(r.headers["content-type"]), /^image\//); }
  assert.equal((await sharp((await call("GET", `${strand}/inhoud`, undefined, "sanne")).rawPayload).metadata()).exif, undefined, "waar de foto gemaakt is gaat niet mee");
  for (const wie of ["tim", "els"]) for (const u of [`${doc}/inhoud`, `${strand}/klein`]) nee(await call("GET", u, undefined, wie), 404);
  nee(await call("GET", `/api/bestanden/${f}`, undefined, "sanne"), 404); assert.equal(ok(await call("GET", "/api/bestanden")).items.find((x: any) => x.id === f).gedeeld, true, "in Bestanden zie je dat een ander het kan zien");
  // Wat van een ander is, stuur je niet door naar wie het niet mag zien.
  const tim = await begin({ mens: id.tim }, "sanne"), deel = ok(await call("POST", "/api/sharing", { kind: "file", resourceId: f, member: "sanne", role: "read" })).id; ok(await call("POST", `/api/sharing/${deel}/respond`, { accept: true }, "sanne"));
  nee(await zeg(tim, "kijk", "sanne", { bijlagen: [{ soort: "bestand", id: f }] }), 403); nee(await zeg(tim, "kijk", "sanne", { bijlagen: [{ soort: "bestand", id: plaatje }] }), 404); nee(await zeg(tim, "kijk", "sanne", { bijlagen: [{ soort: "foto", id: foto }] }), 404);
  ok(await zeg(g, "deze", "sanne", { bijlagen: [{ soort: "bestand", id: f }] }));
  // In de prullenbak of het bericht weg: dan kan niemand er meer bij.
  ok(await call("DELETE", `/api/bestanden/${f}`)); nee(await call("GET", `${doc}/inhoud`, undefined, "sanne"), 404); assert.equal((await lees(g, "sanne")).berichten.find((x: any) => x.nr === b.nr).bijlagen[0].weg, true);
  ok(await call("DELETE", `/api/chat/${g}/berichten/${b.nr}`)); nee(await call("GET", `${strand}/klein`, undefined, "sanne"), 404); assert.equal(ok(await call("GET", "/api/bestanden")).items.find((x: any) => x.id === plaatje).gedeeld, false);
  const m = ok(await call("POST", "/api/chat/map", {}, "sanne")).map; assert.equal(ok(await call("POST", "/api/chat/map", {}, "sanne")).map, m);
});

test("bladeren door een lang gesprek, en naar een bericht springen", async () => {
  const g = await begin({ mens: 1 }); resetRateLimitsForTests(); for (let i = 1; i <= 30; i++) ok(await zeg(g, `regel ${i}`));
  assert.equal((await lijst())[0].zelf, true, "met jezelf praten kan ook"); assert.equal(await nieuw("eigenaar") >= 0, true);
  const laatst = await lees(g, "eigenaar", "?aantal=10"); assert.deepEqual([laatst.berichten.length, laatst.eerder, laatst.later], [10, true, false]);
  assert.deepEqual(await teksten(g, "eigenaar", `?aantal=10&voor=${laatst.berichten[0].nr}`), Array.from({ length: 10 }, (_, i) => `regel ${i + 11}`)); assert.deepEqual(await teksten(g, "eigenaar", "?na=28"), ["regel 29", "regel 30"]);
  const rond = await lees(g, "eigenaar", "?rond=15&aantal=6"); assert.deepEqual([rond.berichten.map((b: any) => b.nr), rond.eerder, rond.later], [[12, 13, 14, 15, 16, 17], true, true]);
  ok(await call("POST", `/api/chat/${g}/leeg`, {})); assert.deepEqual(await teksten(g), []); assert.ok(!(await lijst()).some((x) => x.id === g));
  nee(await zeg(g, "   "), 400); nee(await zeg(g, "x".repeat(10_001)), 400);
  resetRateLimitsForTests(); let laat = 0; for (let i = 0; i < 125; i++) if ((await zeg(g, "a")).statusCode === 429) laat++; assert.equal(laat, 5); resetRateLimitsForTests();
});

test("een gast praat alleen mee waar iemand hem bij zette", async () => {
  const uit = ok(await call("POST", "/api/gasten", { naam: "Gerda", email: "gerda@klant.example", dagen: 30 })), code = new URL(uit.inviteUrl).searchParams.get("uitnodiging")!; id.gerda = uit.id;
  t.gerda = ok(await app.inject({ method: "POST", url: `/api/invite/${code}`, payload: { password: "Gerda-password-1" } })).token;
  nee(await call("POST", "/api/chat/gesprekken", { mensen: [id.gerda, id.tim] }, "sanne"), 403); assert.ok(!ok(await call("GET", "/api/chat/mensen", undefined, "sanne")).mensen.some((m: any) => m.gast));
  const g = await begin({ mensen: [id.gerda, id.sanne], naam: "Verbouwing" }); ok(await zeg(g, "Dag Gerda")); assert.deepEqual((await lijst("gerda")).map((x) => x.id), [g]); assert.equal(ok(await call("GET", "/api/chat", undefined, "gerda")).gast, true);
  ok(await zeg(g, "Goedemiddag", "gerda")); ok(await call("POST", `/api/chat/${g}/gelezen`, { nr: 3 }, "gerda")); const lijn = await openLijn(basis, t.gerda); lijn.dicht(); await lijn.klaar;
  for (const [m, u, b] of [["GET", "/api/chat/mensen"], ["GET", "/api/chat/zoek?q=dag"], ["POST", "/api/chat/gesprekken", { mens: id.tim }], ["POST", `/api/chat/${g}/leden`, { mensen: [id.tim] }], ["PATCH", `/api/chat/${g}`, { naam: "x" }], ["DELETE", `/api/chat/${g}/leden/${id.sanne}`], ["POST", "/api/chat/map", {}]] as [string, string, object?][]) nee(await call(m, u, b, "gerda"), 403);
  assert.equal(ok(await call("GET", "/api/gasten")).gasten.find((x: any) => x.id === id.gerda).gesprekken, 1); assert.equal(ok(await call("GET", "/api/toegang")).gasten.find((x: any) => x.id === id.gerda).gesprekken, 1);
  // Bij een bestand praat een gast nooit vanzelf mee, ook niet als het met hem gedeeld is.
  const f = await bestand("plan.txt", "x"); for (const wie of ["gerda@klant.example", "sanne"]) ok(await call("POST", "/api/sharing", { kind: "file", resourceId: f, member: wie, role: "read" })); db.prepare("UPDATE resource_shares SET status = 'accepted' WHERE resource_id = ? AND kind = 'file'").run(f);
  assert.deepEqual((await lees(await begin({ over: "bestand", ding: String(f) }))).gesprek.mensen.map((m: any) => m.id).sort(), [1, id.sanne].sort());
});

test("bewaren zolang de eigenaar koos, en wat er blijft als iemand weggaat", async () => {
  assert.equal(cloudGeldt("chat-bewaren"), 0); const g = await begin({ mens: id.els }), oud = ok(await zeg(g, "van vorig jaar")); ok(await zeg(g, "van nu", "els"));
  db.prepare("UPDATE chat_berichten SET gemaakt = ? WHERE gesprek_id = ? AND nr = ?").run(Date.now() - 400 * 864e5, g, oud.nr); ruimChat(); assert.equal((await teksten(g)).length, 2, "standaard blijft alles");
  ok(await call("PUT", "/api/beleid", { id: "chat-bewaren", stand: "verplicht", waarde: 365 })); assert.equal(cloudGeldt("chat-bewaren"), 365); ruimChat(); assert.deepEqual(await teksten(g), ["van nu"]); assert.equal((await lees(g)).bewaren, 365);
  const mee = ok(await call("GET", `/api/chat/${g}`)); assert.equal(mee.gesprek.weg, false);
  ok(await call("DELETE", `/api/users/${id.els}`, { confirm: "Els" })); assert.deepEqual(await teksten(g), ["van nu"], "wat iemand je schreef blijft van jou"); assert.equal((await lees(g)).gesprek.weg, true); nee(await zeg(g, "ben je er nog?"), 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM chat_leden WHERE user_id = ?").pluck().get(id.els), 0);
});

test("schrijven wacht tot elke server Chat kent", async () => {
  const g = await begin({ mens: id.sanne }), was = runtime.featureMissing; runtime.featureMissing = (f: string) => f === "chat-v1";
  try { nee(await zeg(g, "te vroeg"), 503); nee(await call("GET", `/api/chat/${g}`), 200); } finally { runtime.featureMissing = was; }
});
