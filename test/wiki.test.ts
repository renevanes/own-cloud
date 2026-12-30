/** Wiki: wie een ruimte ziet ziet alle pagina's erin, en verder niemand; ook de eigenaar van de cloud niet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openLijn } from "./helpers/lijn.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-wiki-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "wiki.test"; process.env.MAIL_FROM = "owner@wiki.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { kiesOnderdeel } = await import("../src/gebruik/index.js");
const { ruimWiki } = await import("../src/wiki/index.js");
const { voerUit, delenLijst } = await import("../src/vertrek/overdracht.js");
const { deleteUserData } = await import("../src/users.js");
const { ding, verwijzingenNaar } = await import("../src/verwijzen.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, basis: string;
const t: Record<string, string> = {}, id: Record<string, number> = { eigenaar: 1 };
const call = (method: string, url: string, payload?: unknown, wie = "eigenaar") => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t[wie]}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const nee = (r: any, code: number) => assert.equal(r.statusCode, code, r.body);
const ruimte = async (naam: string, wie = "eigenaar") => ok(await call("POST", "/api/wiki/ruimtes", { naam }, wie)).id as number;
const pagina = async (r: number, titel: string, meer = {}, wie = "eigenaar") => ok(await call("POST", "/api/wiki/paginas", { ruimte: r, titel, ...meer }, wie));
const lees = async (nr: number, wie = "eigenaar") => ok(await call("GET", `/api/wiki/paginas/${nr}`, undefined, wie));
const boom = async (r: number, wie = "eigenaar") => ok(await call("GET", `/api/wiki/ruimtes/${r}`, undefined, wie)).paginas as { id: number; boven: number | null; titel: string }[];
const wijzig = (p: { id: number; gewijzigd: number }, body: object, wie = "eigenaar") => call("PATCH", `/api/wiki/paginas/${p.id}`, { basis: p.gewijzigd, ...body }, wie);
async function deel(r: number, wie: string, role: "read" | "write", van = "eigenaar") {
  const s = ok(await call("POST", "/api/sharing", { kind: "wiki", resourceId: r, member: `${wie}@wiki.test`, role }, van)).id as string; ok(await call("POST", `/api/sharing/${s}/respond`, { accept: true }, wie)); return s;
}
async function stuur(nr: number, naam: string, data: Buffer, wie = "eigenaar") {
  const grens = "xXx", body = Buffer.concat([Buffer.from(`--${grens}\r\nContent-Disposition: form-data; name="f"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`), data, Buffer.from(`\r\n--${grens}--\r\n`)]);
  return app.inject({ method: "POST", url: `/api/wiki/paginas/${nr}/bijlage`, payload: body, headers: { authorization: `Bearer ${t[wie]}`, "content-type": `multipart/form-data; boundary=${grens}` } });
}

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); t.eigenaar = createToken();
  for (const naam of ["Sanne", "Tim", "Els"]) {
    const wie = naam.toLowerCase(); id[wie] = ok(await call("POST", "/api/users", { name: naam, localpart: wie, password: `${naam}-password`, invite: false })).user.id;
    t[wie] = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: wie, password: `${naam}-password` } })).token;
  }
  basis = await app.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("staat uit tot je kiest waarvoor je de cloud gebruikt", async () => {
  nee(await call("GET", "/api/wiki"), 404); kiesOnderdeel("wiki", { aan: true });
  assert.deepEqual(ok(await call("GET", "/api/wiki")), { ruimtes: [], bewaarDagen: 30, weg: 0, ster: [], net: [] });
});

test("alleen met wie je een ruimte deelt ziet hem, en alleen lezen is alleen lezen", async () => {
  const r = await ruimte("Sannes ruimte", "sanne"), p = await pagina(r, " Hoe  werkt  dit ", { tekst: "# Begin\nEn dan __verder__", labels: ["Uitleg", "#uitleg", " Nieuw  werk "] }, "sanne");
  assert.equal(p.titel, "Hoe werkt dit"); assert.deepEqual(p.labels, ["nieuw werk", "uitleg"]);
  for (const wie of ["eigenaar", "tim"]) { nee(await call("GET", `/api/wiki/paginas/${p.id}`, undefined, wie), 404); nee(await call("GET", `/api/wiki/ruimtes/${r}`, undefined, wie), 404); nee(await wijzig(p, { titel: "x" }, wie), 404); assert.equal(ok(await call("GET", "/api/wiki", undefined, wie)).ruimtes.length, 0); assert.equal(ok(await call("GET", "/api/wiki/zoek?q=verder", undefined, wie)).totaal, 0); }
  await deel(r, "tim", "read", "sanne"); const zie = await lees(p.id, "tim"); assert.equal(zie.tekst, "# Begin\nEn dan __verder__"); assert.equal(zie.schrijven, false); assert.equal(zie.door.naam, "Sanne");
  nee(await wijzig(p, { titel: "x" }, "tim"), 403); nee(await call("POST", "/api/wiki/paginas", { ruimte: r, titel: "x" }, "tim"), 403); nee(await call("DELETE", `/api/wiki/paginas/${p.id}`, undefined, "tim"), 403); nee(await call("DELETE", `/api/wiki/ruimtes/${r}`, undefined, "tim"), 403);
  nee(await call("PATCH", `/api/wiki/ruimtes/${r}`, { naam: "x" }, "tim"), 403); nee(await call("POST", `/api/wiki/paginas/${p.id}/plek`, { boven: null }, "tim"), 403); nee(await stuur(p.id, "x.txt", Buffer.from("x"), "tim"), 403);
  const [mijn] = ok(await call("GET", "/api/wiki", undefined, "tim")).ruimtes; assert.deepEqual([mijn.naam, mijn.eigenaar, mijn.aantal, mijn.schrijven, mijn.beheer], ["Sannes ruimte", "Sanne", 1, false, false]);
  const s = await deel(r, "els", "write", "sanne"), els = await pagina(r, "Van Els", { boven: p.id }, "els"); assert.deepEqual(els.pad, [{ id: p.id, titel: "Hoe werkt dit" }]); nee(await call("DELETE", `/api/wiki/ruimtes/${r}`, undefined, "els"), 403);
  ok(await call("DELETE", `/api/sharing/${s}`, undefined, "sanne")); nee(await call("GET", `/api/wiki/paginas/${els.id}`, undefined, "els"), 404); assert.equal((await lees(els.id, "sanne")).maker.naam, "Els");
});

test("de boom: volgorde, verplaatsen, nooit onder zichzelf, en naar een andere ruimte", async () => {
  const r = await ruimte("Boom"), a = await pagina(r, "A"), b = await pagina(r, "B"), c = await pagina(r, "C", { boven: a.id }), d = await pagina(r, "D", { boven: c.id });
  nee(await call("POST", `/api/wiki/paginas/${a.id}/plek`, { boven: d.id }), 400); nee(await call("POST", `/api/wiki/paginas/${a.id}/plek`, { boven: a.id }), 400); nee(await call("POST", `/api/wiki/paginas/${a.id}/plek`, { boven: 99999 }), 404);
  ok(await call("POST", `/api/wiki/paginas/${b.id}/plek`, { boven: null, voor: a.id })); assert.deepEqual((await boom(r)).filter((p) => p.boven === null).map((p) => p.titel), ["B", "A"]);
  ok(await call("POST", `/api/wiki/paginas/${d.id}/plek`, { boven: a.id, voor: c.id })); assert.deepEqual((await lees(a.id)).onder.map((p: any) => p.titel), ["D", "C"]);
  const ander = await ruimte("Ander"); ok(await call("POST", `/api/wiki/paginas/${a.id}/plek`, { ruimte: ander, boven: null })); assert.deepEqual((await boom(ander)).map((p) => p.titel).sort(), ["A", "C", "D"]); assert.deepEqual((await boom(r)).map((p) => p.titel), ["B"]);
  nee(await call("POST", "/api/wiki/paginas", { ruimte: r, titel: "x", boven: a.id }), 404);
  const vreemd = await ruimte("Van Tim", "tim"); nee(await call("POST", `/api/wiki/paginas/${b.id}/plek`, { ruimte: vreemd, boven: null }), 404);
});

test("niets overschrijven, wel afvinken, en elke versie terug", async () => {
  const r = await ruimte("Versies"), p = await pagina(r, "Lijst", { tekst: "- [ ] een\n- [ ] twee" });
  const na = ok(await wijzig(p, { tekst: "- [ ] nul\n- [ ] een\n- [ ] twee" })); nee(await wijzig(p, { tekst: "kwijt" }), 409); nee(await call("PATCH", `/api/wiki/paginas/${p.id}`, { tekst: "kwijt" }), 400); assert.ok(na.gewijzigd > p.gewijzigd);
  assert.equal(ok(await call("POST", `/api/wiki/paginas/${p.id}/vink`, { regel: 0, tekst: "- [ ] een", aan: true })).tekst, "- [ ] nul\n- [x] een\n- [ ] twee", "de regel schoof op en wordt toch gevonden");
  nee(await call("POST", `/api/wiki/paginas/${p.id}/vink`, { regel: 0, tekst: "- [ ] bestaat niet", aan: true }), 409);
  // Zolang dezelfde persoon kort na elkaar schrijft, is het één keer.
  assert.equal((await lees(p.id)).versies, 0); db.prepare("UPDATE wiki_paginas SET gewijzigd = gewijzigd - 3600000, gemaakt = gemaakt - 7200000 WHERE id = ?").run(p.id);
  await deel(r, "sanne", "write"); db.prepare("UPDATE resource_shares SET created = 0 WHERE kind = 'wiki' AND resource_id = ?").run(r); let nu = await lees(p.id, "sanne"); ok(await wijzig(nu, { tekst: "alles anders", titel: "Nieuwe naam" }, "sanne"));
  const v = ok(await call("GET", `/api/wiki/paginas/${p.id}/versies`)); assert.equal(v.items.length, 1); assert.equal(v.nu.door[0].naam, "Sanne"); assert.equal(v.items[0].titel, "Lijst");
  const oud = ok(await call("GET", `/api/wiki/paginas/${p.id}/versies/${v.items[0].id}`)); assert.equal(oud.tekst, "- [ ] nul\n- [x] een\n- [ ] twee"); assert.deepEqual(oud.na, { titel: "Nieuwe naam", tekst: "alles anders" });
  const terug = ok(await call("POST", `/api/wiki/paginas/${p.id}/versies/${v.items[0].id}/terug`)); assert.equal(terug.titel, "Lijst"); assert.equal(terug.tekst, oud.tekst); assert.equal(terug.versies, 2, "ook terugzetten kun je weer terugdraaien");
  // Wie er later bij komt ziet niet wat er voor het delen stond.
  await deel(r, "tim", "read"); assert.deepEqual(ok(await call("GET", `/api/wiki/paginas/${p.id}/versies`, undefined, "tim")).items, []); nee(await call("GET", `/api/wiki/paginas/${p.id}/versies/${v.items[0].id}`, undefined, "tim"), 404);
});

test("samen typen: wat iemand typt staat meteen bij de ander, en een gewone wijziging gaat er niet overheen", async () => {
  const Y = await import("yjs"), r = await ruimte("Samen"), p = await pagina(r, "Samen", { tekst: "een\ntwee" }); await deel(r, "sanne", "write"); await deel(r, "tim", "read");
  const lijnA = await openLijn(basis, t.eigenaar), lijnB = await openLijn(basis, t.sanne), a = ok(await call("POST", `/api/samen/wiki/${p.id}/open`, {})), b = ok(await call("POST", `/api/samen/wiki/${p.id}/open`, {}, "sanne")); assert.equal(a.kamer, b.kamer); nee(await call("POST", `/api/samen/wiki/${p.id}/open`, {}, "els"), 404);
  const doc = new Y.Doc(); Y.applyUpdate(doc, Buffer.from(a.stuk, "base64")); assert.equal(doc.getText("tekst").toString(), "een\ntwee"); const stukken: Uint8Array[] = []; doc.on("update", (u: Uint8Array) => stukken.push(u)); doc.getText("tekst").insert(3, " [[#deel/wiki/1 Eerste]]");
  nee(await call("POST", `/api/samen/wiki/${p.id}/stukje`, { kamer: a.kamer, stuk: Buffer.from(Y.mergeUpdates(stukken)).toString("base64") }, "tim"), 403);
  ok(await call("POST", `/api/samen/wiki/${p.id}/stukje`, { kamer: a.kamer, stuk: Buffer.from(Y.mergeUpdates(stukken)).toString("base64"), nu: true })); const na = await lees(p.id, "sanne"); assert.equal(na.tekst, "een [[#deel/wiki/1 Eerste]]\ntwee"); assert.equal(na.door.naam, "Owner");
  nee(await wijzig(p, { tekst: "te oud" }, "sanne"), 409); ok(await wijzig(na, { tekst: `${na.tekst}\ndrie` }, "sanne")); assert.equal((await lees(p.id)).tekst, "een [[#deel/wiki/1 Eerste]]\ntwee\ndrie");
  lijnA.dicht(); lijnB.dicht();
});

test("weggooien gaat met alles eronder, komt ook zo terug, en verloopt vanzelf", async () => {
  const r = await ruimte("Weg"), a = await pagina(r, "Boven"), b = await pagina(r, "Midden", { boven: a.id }), c = await pagina(r, "Onder", { boven: b.id }), bak = async (wie?: string) => ok(await call("GET", "/api/wiki/weg", undefined, wie)).items as any[];
  assert.equal(ok(await call("DELETE", `/api/wiki/paginas/${b.id}`)).aantal, 2); nee(await call("GET", `/api/wiki/paginas/${c.id}`), 404); assert.deepEqual((await bak()).map((x) => [x.soort, x.naam, x.in, x.aantal]), [["pagina", "Midden", "Weg", 1]]); assert.deepEqual(await bak("sanne"), []);
  nee(await call("POST", `/api/wiki/weg/pagina/${b.id}/terug`, undefined, "sanne"), 404); nee(await call("POST", `/api/wiki/weg/pagina/${c.id}/terug`), 404);
  ok(await call("DELETE", `/api/wiki/paginas/${a.id}`)); ok(await call("POST", `/api/wiki/weg/pagina/${b.id}/terug`)); assert.deepEqual((await boom(r)).map((p) => [p.titel, p.boven]).sort(), [["Midden", null], ["Onder", b.id]], "wat erboven stond is weg: dan bovenaan");
  ok(await call("DELETE", `/api/wiki/weg/pagina/${a.id}`)); assert.equal(db.prepare("SELECT COUNT(*) FROM wiki_paginas WHERE id = ?").pluck().get(a.id), 0);
  await deel(r, "sanne", "write"); ok(await call("DELETE", `/api/wiki/ruimtes/${r}`)); nee(await call("GET", `/api/wiki/paginas/${b.id}`), 404); assert.equal((await bak("sanne")).length, 0); assert.equal((await bak())[0].soort, "ruimte");
  ok(await call("POST", `/api/wiki/weg/ruimte/${r}/terug`)); assert.equal((await lees(b.id, "sanne")).titel, "Midden", "wie erbij mocht, mag er weer bij");
  ok(await call("DELETE", `/api/wiki/paginas/${b.id}`)); await ruimWiki(Date.now() + 29 * 864e5); assert.equal((await bak()).length, 1); await ruimWiki(Date.now() + 31 * 864e5); assert.equal((await bak()).length, 0); assert.equal(db.prepare("SELECT COUNT(*) FROM wiki_paginas WHERE ruimte_id = ?").pluck().get(r), 0);
});

test("een plaatje staat in Bestanden van wie de ruimte is, en alleen wie de pagina leest kan erbij", async () => {
  const r = await ruimte("Foto/werk"), p = await pagina(r, "Met plaatje"); await deel(r, "sanne", "write"); const plaat = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#336699" } }).png().toBuffer();
  const [b] = ok(await stuur(p.id, "schets.png", plaat, "sanne")); assert.deepEqual([b.bijlage.naam, b.bijlage.kijk], ["schets.png", "beeld"]); const [c] = ok(await stuur(p.id, "lijst.pdf", Buffer.from("%PDF-1.4")));
  const f = db.prepare("SELECT f.user_id, m.name AS map, w.name AS wiki FROM wiki_bijlagen b JOIN files f ON f.id = b.file_id JOIN files m ON m.id = f.parent_id JOIN files w ON w.id = m.parent_id WHERE b.id = ?").get(b.bijlage.id); assert.deepEqual(f, { user_id: 1, map: "Foto-werk", wiki: "Wiki" });
  ok(await wijzig(await lees(p.id), { tekst: `![Zo ziet het eruit](bijlage:${b.bijlage.id} breed)` })); assert.deepEqual(Object.keys((await lees(p.id, "sanne")).bijlagen), [String(b.bijlage.id), String(c.bijlage.id)]);
  for (const hoe of ["klein", "beeld", "inhoud"]) { assert.equal((await call("GET", `/api/wiki/bijlage/${b.bijlage.id}/${hoe}`, undefined, "sanne")).statusCode, 200); nee(await call("GET", `/api/wiki/bijlage/${b.bijlage.id}/${hoe}`, undefined, "tim"), 404); }
  // Een kopie in een ruimte van een ander heeft zijn eigen plaatje.
  const s = await ruimte("Sanne privé", "sanne"), kopie = ok(await call("POST", `/api/wiki/paginas/${p.id}/kopie`, { ruimte: s, titel: "Kopie" }, "sanne")), nieuw = Object.keys(kopie.bijlagen); assert.equal(nieuw.length, 1, "alleen wat in de tekst staat gaat mee"); assert.equal(kopie.tekst, `![Zo ziet het eruit](bijlage:${nieuw[0]} breed)`);
  nee(await call("GET", `/api/wiki/bijlage/${nieuw[0]}/klein`), 404);
  // Wat nergens meer staat gaat na een maand weg, en alleen als geen andere pagina het gebruikt.
  await ruimWiki(Date.now() + 33 * 864e5); assert.deepEqual(Object.keys((await lees(p.id)).bijlagen), [String(b.bijlage.id)]); const los = db.prepare("SELECT deleted_at FROM files WHERE name = 'lijst.pdf'").get() as any; assert.ok(los.deleted_at);
  ok(await call("DELETE", `/api/wiki/paginas/${p.id}`)); ok(await call("DELETE", `/api/wiki/weg/pagina/${p.id}`)); assert.equal((await call("GET", `/api/wiki/bijlage/${nieuw[0]}/inhoud`, undefined, "sanne")).statusCode, 200);
});

test("verwijzen: een pagina weet wat ernaar wijst, en verklapt niets aan wie er niet bij mag", async () => {
  const r = await ruimte("Verwijzen"), doel = await pagina(r, "Doel"), taak = ok(await call("POST", "/api/taken", { titel: "Stoelen halen" })), geheim = await ruimte("Geheim"), g = await pagina(geheim, "Geheime naam");
  const p = await pagina(r, "Bron", { tekst: `[[#deel/wiki/${doel.id} oude naam]] [zie](#taken/${taak.id}) [[#deel/wiki/${g.id} Iets]]` }); ok(await wijzig(await lees(doel.id), { titel: "Nieuwe naam" })); await deel(r, "tim", "read");
  const zie = await lees(p.id); assert.equal(zie.dingen[`#deel/wiki/${doel.id}`].titel, "Nieuwe naam"); assert.equal(zie.dingen[`#taken/${taak.id}`].titel, "Stoelen halen"); assert.equal(zie.dingen[`#deel/wiki/${g.id}`].titel, "Geheime naam");
  const tim = await lees(p.id, "tim"); assert.equal(tim.dingen[`#deel/wiki/${g.id}`], null); assert.equal(tim.dingen[`#taken/${taak.id}`], null);
  assert.deepEqual((await lees(doel.id)).hierheen.map((d: any) => [d.soort, d.titel, d.naar]), [["wiki", "Bron", `#deel/wiki/${p.id}`]]); assert.deepEqual(verwijzingenNaar(1, "taken", String(taak.id)).map((d) => d.titel), ["Bron"]); assert.deepEqual(verwijzingenNaar(id.els, "taken", String(taak.id)), []);
  assert.deepEqual(ding(1, "wiki", String(doel.id)), { soort: "wiki", id: String(doel.id), titel: "Nieuwe naam", naar: `#deel/wiki/${doel.id}`, icoon: "wiki", sub: "Verwijzen" }); assert.equal(ding(id.els, "wiki", String(doel.id)), null);
  ok(await call("DELETE", `/api/wiki/paginas/${p.id}`)); assert.deepEqual((await lees(doel.id)).hierheen, []);
});

test("zoeken op woorden en label, reageren, een ster, en een sjabloon", async () => {
  const r = await ruimte("Zoeken"), p = await pagina(r, "Ideeën", { tekst: `${"vulling ".repeat(30)}de __blauwe__ fiets staat in de schuur`, labels: ["fiets"] }); await pagina(r, "Fietsen", { tekst: "niets" });
  const vind = async (q: string, meer = "", wie = "eigenaar") => ok(await call("GET", `/api/wiki/zoek?q=${encodeURIComponent(q)}${meer}`, undefined, wie)).items as any[];
  assert.deepEqual((await vind("fiets", `&ruimte=${r}`)).map((x) => x.titel), ["Fietsen", "Ideeën"], "eerst wat zo heet"); assert.match((await vind("blauwe fiets"))[0].tekst, /^… .*de blauwe fiets staat/); assert.equal((await vind("ideeen"))[0].id, p.id); assert.deepEqual((await vind("", "&label=fiets")).map((x) => x.id), [p.id]); assert.equal((await vind("fiets", "", "sanne")).length, 0);
  assert.deepEqual(ok(await call("GET", "/api/zoeken?q=schuur&soort=wiki")).groepen[0].items.map((x: any) => x.naar), [`#deel/wiki/${p.id}`]); assert.deepEqual(ok(await call("GET", `/api/wiki/ruimtes/${r}`)).labels, [{ label: "fiets", aantal: 1 }]);
  await deel(r, "sanne", "read"); ok(await call("POST", `/api/wiki/paginas/${p.id}/reacties`, { tekst: "Klopt dit nog?", citaat: "blauwe" }, "sanne")); const m = db.prepare("SELECT titel, link, telefoon, computer FROM meldingen WHERE user_id = 1 AND soort = 'wiki.reactie'").all(); assert.deepEqual(m, [{ titel: "Sanne reageerde op Ideeën", link: `deel/wiki/${p.id}`, telefoon: 0, computer: 0 }], "in de lijst, zonder geluid op je telefoon");
  const { reacties } = ok(await call("POST", `/api/wiki/paginas/${p.id}/reacties`, { tekst: "Ja" })); assert.equal(reacties.length, 2); nee(await call("PATCH", `/api/wiki/reacties/${reacties[0].id}`, { tekst: "x" }), 403); nee(await call("DELETE", `/api/wiki/reacties/${reacties[1].id}`, undefined, "sanne"), 403); assert.equal(ok(await call("DELETE", `/api/wiki/reacties/${reacties[0].id}`)).reacties.length, 1); nee(await call("DELETE", `/api/wiki/reacties/${reacties[1].id}`, undefined, "tim"), 404);
  ok(await call("PUT", `/api/wiki/paginas/${p.id}/ster`, { aan: true }, "sanne")); assert.deepEqual(ok(await call("GET", "/api/wiki", undefined, "sanne")).ster.map((x: any) => x.titel), ["Ideeën"]); assert.equal(ok(await call("GET", "/api/wiki")).ster.length, 0);
  const s = ok(await call("POST", `/api/wiki/paginas/${p.id}/kopie`, { titel: "Verslag", sjabloon: true })); assert.equal(s.sjabloon, true); const heel = ok(await call("GET", `/api/wiki/ruimtes/${r}`)); assert.deepEqual(heel.sjablonen.map((x: any) => x.titel), ["Verslag"]); assert.equal(heel.paginas.length, 2); assert.equal((await vind("Verslag")).length, 0);
});

test("weggaan: een ruimte met zijn plaatjes naar een ander, of alles weg", async () => {
  const r = await ruimte("Van Els", "els"), p = await pagina(r, "Blijft", {}, "els"), [b] = ok(await stuur(p.id, "plan.txt", Buffer.from("plan"), "els")); await deel(r, "sanne", "write", "els"); await deel(r, "tim", "read", "els"); assert.ok(delenLijst().some((d) => d.id === "wiki"));
  voerUit({ user_id: id.els, naar: id.sanne, delen: JSON.stringify(["wiki"]), adres: 0 as any }); const s = ok(await call("GET", "/api/wiki", undefined, "sanne")).ruimtes.find((x: any) => x.id === r); assert.equal(s.beheer, true);
  assert.equal((await call("GET", `/api/wiki/bijlage/${b.bijlage.id}/inhoud`, undefined, "tim")).body, "plan"); assert.deepEqual(db.prepare("SELECT f.user_id, m.name FROM files f JOIN files m ON m.id = f.parent_id WHERE f.name = 'plan.txt'").get(), { user_id: id.sanne, name: "Wiki (Els)" });
  const van = await ruimte("Van Tim 2", "tim"), q = await pagina(van, "Weg", {}, "tim"); db.transaction(() => deleteUserData(id.tim))(); assert.equal(db.prepare("SELECT COUNT(*) FROM wiki_ruimtes WHERE id = ?").pluck().get(van), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM wiki_paginas WHERE id = ?").pluck().get(q.id), 0);
});

test("een oudere server ernaast: lezen kan, wijzigen nog even niet", async () => {
  const was = runtime.featureMissing; runtime.featureMissing = (f: string) => f === "wiki-v1"; try { ok(await call("GET", "/api/wiki")); nee(await call("POST", "/api/wiki/ruimtes", { naam: "x" }), 503); } finally { runtime.featureMissing = was; }
});
