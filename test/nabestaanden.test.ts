import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-nabestaanden-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "rust.test";
process.env.MAIL_FROM = "owner@rust.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { addPhotoFromFile } = await import("../src/photos/store.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { momenten, nabestaandenRonde, nieuweCode } = await import("../src/nabestaanden/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, fotoId: number;
const DAG = 864e5, PAD = "/d/nabestaanden";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
let ip = 0;
/** Een bezoeker van buiten met een eigen netwerk en eigen koekjes. */
function bezoeker() {
  const remoteAddress = `203.0.113.${++ip}`; let cookie = "";
  const doe = async (method: string, url: string, form?: Record<string, string>) => {
    const r = await app.inject({ method: method as any, url: PAD + url, remoteAddress, headers: { cookie, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, payload: form && new URLSearchParams(form).toString() });
    const c = r.cookies.find((x) => x.name === "nabestaande"); if (c) cookie = `nabestaande=${c.value}`;
    return r;
  };
  return { get: (u = "") => doe("GET", u), post: (u: string, f: Record<string, string> = {}) => doe("POST", u, f) };
}
const kies = async (delen: string[], dagen = 30, naam = "Tim") => ok(await call("POST", "/api/nabestaanden", { naam, delen, dagen })) as { id: string; code: string; adres: string };
const rij = (id: string) => db.prepare("SELECT * FROM nabestaanden WHERE id=?").get(id) as any;
/** Alsof de aanvraag zoveel dagen geleden is gedaan. */
const verder = (id: string, dagen: number) => db.prepare("UPDATE nabestaanden SET gevraagd=gevraagd-?, vanaf=vanaf-?, tot=tot-? WHERE id=?").run(dagen * DAG, dagen * DAG, dagen * DAG, id);
const berichten = async () => { await new Promise((r) => setTimeout(r, 150)); return db.prepare("SELECT COUNT(*) FROM messages WHERE user_id=1 AND from_addr LIKE 'beveiliging@%' AND subject LIKE '%nabestaande%'").pluck().get() as number; };
async function open(delen: string[]) { const k = await kies(delen, 7), b = bezoeker(); ok(await b.post("", { code: k.code }), 303); ok(await b.post("/vraag", { naam: "Tim" }), 303); verder(k.id, 8); return { ...k, b }; }

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-password", invite: false })).user.id; sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })).token;
  const foto = path.join(tmp, "strand.jpg"); await sharp({ create: { width: 40, height: 30, channels: 3, background: "#08c" } }).jpeg().toFile(foto);
  await addPhotoFromFile(foto, { takenAt: Date.UTC(2024, 6, 3) }); fotoId = db.prepare("SELECT id FROM photos").pluck().get() as number;
  ok(await call("POST", "/api/contacts", { name: "Tante <b>Bep</b>", phone: "010 1234567" })); ok(await call("POST", "/api/contacts", { name: "Geheim van Sanne" }, sanne));
  ok(await call("POST", "/api/notities", { titel: "Begrafenis", tekst: "Graag geel <script>" }));
  await storeRawMessage(Buffer.from("From: Bank <bank@geld.test>\r\nTo: owner@rust.test\r\nSubject: Jaaroverzicht\r\nMessage-ID: <1@geld.test>\r\nContent-Type: text/plain\r\n\r\nUw saldo"));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de code: lang, uniek, nergens leesbaar bewaard en niet te raden", async () => {
  assert.match(nieuweCode(), /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/);
  const k = await kies(["fotos"]); assert.match(k.adres, /\/d\/nabestaanden$/);
  assert.doesNotMatch(JSON.stringify(rij(k.id)), new RegExp(k.code)); assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM api_operations").all()), new RegExp(k.code)); assert.doesNotMatch(JSON.stringify(ok(await call("GET", "/api/nabestaanden"))), new RegExp(k.code));
  const b = bezoeker(); assert.match(ok(await b.get()), /Code van het blad/);
  assert.match(ok(await b.post("", { code: "AAAA-BBBB" }), 403), /klopt niet/); ok(await b.get("/fotos"), 404); ok(await b.post("/vraag", { naam: "X" }), 303); assert.equal(rij(k.id).gevraagd, null);
  for (let i = 0; i < 9; i++) await b.post("", { code: `FOUT-${i}` }); ok(await b.post("", { code: k.code }), 429);
  // Overtypen mag met kleine letters en zonder streepjes.
  ok(await bezoeker().post("", { code: k.code.toLowerCase().replace(/-/g, " ") }), 303);
  ok(await call("DELETE", `/api/nabestaanden/${k.id}`, undefined, sanne), 404); ok(await call("DELETE", `/api/nabestaanden/${k.id}`)); ok(await bezoeker().post("", { code: k.code }), 403);
});

test("aanvragen: de eigenaar krijgt bericht op vaste momenten, en ervoor is er niets te zien", async () => {
  assert.deepEqual(momenten(30), [0, 15, 27, 28, 29]); assert.deepEqual(momenten(7), [0, 3, 4, 5, 6]);
  const k = await kies(["fotos", "mail"]), b = bezoeker(), eerst = await berichten(); ok(await b.post("", { code: k.code }), 303);
  assert.match(ok(await b.get()), /30 dagen/); ok(await b.post("/vraag", { naam: "Tim de Boer" }), 303); assert.match(ok(await b.get()), /vraag is binnen/); ok(await b.get("/fotos"), 404); ok(await b.get(`/fotos/${fotoId}/beeld`), 404);
  assert.equal(await berichten(), eerst + 1); ok(await b.post("/vraag", { naam: "Nog eens" }), 303); assert.equal(await berichten(), eerst + 1); assert.equal(rij(k.id).aanvrager, "Tim de Boer");
  assert.ok(db.prepare("SELECT 1 FROM meldingen WHERE user_id=1 AND soort='veilig.nabestaande'").get());
  assert.ok(ok(await call("GET", "/api/doen")).items.some((d: any) => d.naar === "nabestaanden" && !d.weg));
  nabestaandenRonde(); assert.equal(await berichten(), eerst + 1); verder(k.id, 16); nabestaandenRonde(); nabestaandenRonde(); assert.equal(await berichten(), eerst + 2);
  verder(k.id, 13); nabestaandenRonde(); assert.equal(await berichten(), eerst + 3); ok(await b.get("/fotos"), 404); // dag 29: één bericht, ook al waren het er drie
  ok(await call("POST", `/api/nabestaanden/${k.id}/stop`)); assert.equal(rij(k.id).vanaf, null); assert.match(ok(await b.post("/vraag", { naam: "Tim" }), 409), /week later/);
  db.prepare("UPDATE nabestaanden SET gestopt=gestopt-? WHERE id=?").run(8 * DAG, k.id); ok(await b.post("/vraag", { naam: "Tim" }), 303); assert.ok(rij(k.id).vanaf);
  ok(await b.post("/terug"), 303); assert.equal(rij(k.id).vanaf, null); ok(await call("DELETE", `/api/nabestaanden/${k.id}`));
});

test("inloggen stopt een aanvraag, ook als de toegang al open was; een ander die inlogt niet", async () => {
  const { id, b } = await open(["fotos"]); ok(await b.get("/fotos"));
  ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })); assert.ok(rij(id).vanaf);
  ok(await call("POST", "/api/login", { password: "long-test-password" })); assert.equal(rij(id).vanaf, null); ok(await b.get("/fotos"), 404); ok(await b.get(`/fotos/${fotoId}/origineel`), 404);
  ok(await call("DELETE", `/api/nabestaanden/${id}`));
});

test("na de wachttijd: bekijken en downloaden wat is aangevinkt, en verder niets", async () => {
  const { id, b } = await open(["fotos", "contacten", "notities", "mail"]), start = ok(await b.get());
  assert.match(start, /\/contacten/); assert.doesNotMatch(start, /\/bestanden|\/agenda/); ok(await b.get("/bestanden"), 404); ok(await b.get("/agenda/agenda.ics"), 404); assert.ok(rij(id).geopend);
  assert.match(ok(await b.get("/fotos")), /jaar=2024/); assert.match(ok(await b.get("/fotos?jaar=2024")), new RegExp(`/fotos/${fotoId}/mini`)); ok(await b.get(`/fotos/${fotoId}`)); assert.equal((await b.get(`/fotos/${fotoId}/beeld`)).statusCode, 200);
  const zip = await b.get("/fotos/jaar/2024"); ok(zip); assert.equal(zip.rawPayload.subarray(0, 2).toString(), "PK"); assert.match(zip.rawPayload.toString("latin1"), /2024-07-03-/);
  const c = ok(await b.get("/contacten")); assert.match(c, /Tante &lt;b&gt;Bep/); assert.doesNotMatch(c, /Geheim van Sanne/); assert.match(ok(await b.get("/contacten/contacten.vcf")), /BEGIN:VCARD/);
  const noot = db.prepare("SELECT id FROM user_notes").pluck().get(); assert.match(ok(await b.get("/notities")), /Begrafenis/); assert.match(ok(await b.get(`/notities/${noot}`)), /geel &lt;script&gt;/); assert.match((await b.get("/notities/alles")).rawPayload.toString("latin1"), /Begrafenis\.txt/);
  const m = db.prepare("SELECT id FROM messages WHERE subject='Jaaroverzicht'").pluck().get(); assert.match(ok(await b.get("/mail?q=bank")), /Jaaroverzicht/); assert.match(ok(await b.get(`/mail?q=${encodeURIComponent("jááròverzicht")}`)), /Jaaroverzicht/); assert.doesNotMatch(ok(await b.get("/mail?q=%25x")), /Jaaroverzicht/); assert.match(ok(await b.get(`/mail/${m}`)), /Uw saldo/);
  const zicht = ok(await call("GET", "/api/toegang")).links.find((l: any) => l.soort === "nabestaande"); assert.equal(zicht.id, id); assert.deepEqual(ok(await call("GET", "/api/logboek?groep=delen")).regels.slice(0, 2).map((r: any) => [r.soort, r.wie, r.buiten]), [["nabestaande-binnen", "Tim", true], ["nabestaande-vraagt", "Tim", true]]);
  // Wat de eigenaar later uitvinkt, is meteen dicht; en na 90 dagen alles.
  ok(await call("PATCH", `/api/nabestaanden/${id}`, { delen: ["fotos"] })); ok(await b.get("/mail"), 404); ok(await b.get("/fotos"));
  db.prepare("UPDATE nabestaanden SET tot=? WHERE id=?").run(Date.now() - 1, id); ok(await b.get("/fotos"), 404); assert.match(ok(await b.get()), /Toegang vragen/);
  // Een nieuw blad: het oude, en wie daarmee binnen was, doet niets meer.
  const nieuw = ok(await call("POST", `/api/nabestaanden/${id}/code`)); assert.match(ok(await b.get()), /Code van het blad/); ok(await bezoeker().post("", { code: nieuw.code }), 303);
  const weer = await open(["fotos"]); ok(await call("DELETE", `/api/toegang/nabestaande/${weer.id}`)); ok(await weer.b.get("/fotos"), 404); ok(await call("DELETE", `/api/nabestaanden/${weer.id}`));
  ok(await call("DELETE", `/api/nabestaanden/${id}`));
});

test("bestanden: door mappen heen, niets uit de prullenbak en niets van een ander", async () => {
  const map = ok(await call("POST", "/api/bestanden/map", { naam: "Papieren", map: null })).id, van = ok(await call("POST", "/api/bestanden/map", { naam: "Privé", map: null }, sanne)).id, weg = ok(await call("POST", "/api/bestanden/map", { naam: "Oud", map: null })).id;
  db.prepare("UPDATE files SET deleted_at=? WHERE id=?").run(Date.now(), weg);
  const { id, b } = await open(["bestanden"]), top = ok(await b.get("/bestanden")); assert.match(top, /Papieren/); assert.doesNotMatch(top, /Privé|Oud/);
  ok(await b.get(`/bestanden/${map}`)); ok(await b.get(`/bestanden/${van}`), 404); ok(await b.get(`/bestanden/${weg}`), 404); ok(await b.get(`/bestanden/${van}/zip`), 404); ok(await call("DELETE", `/api/nabestaanden/${id}`));
});

test("grenzen: hooguit vijf mensen, geldige keuzes, en alles weg met het account", async () => {
  for (const b of [{ naam: "X", delen: [], dagen: 30 }, { naam: "X", delen: ["kluis"], dagen: 30 }, { naam: "X", delen: ["fotos"], dagen: 1 }, { naam: " ", delen: ["fotos"], dagen: 7 }]) ok(await call("POST", "/api/nabestaanden", b, sanne), 400);
  for (let i = 0; i < 5; i++) ok(await call("POST", "/api/nabestaanden", { naam: `P${i}`, delen: ["fotos"], dagen: 7 }, sanne)); ok(await call("POST", "/api/nabestaanden", { naam: "P6", delen: ["fotos"], dagen: 7 }, sanne), 400);
  deleteUserData(sanneId); assert.equal(db.prepare("SELECT COUNT(*) FROM nabestaanden WHERE user_id=?").pluck().get(sanneId), 0);
});
