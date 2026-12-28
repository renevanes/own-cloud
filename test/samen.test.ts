/** Samen typen in een notitie: alles van iedereen komt erin, niets staat dubbel, en wie er niet (meer) bij mag krijgt niets te zien. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as Y from "yjs";
import { openLijn, type TestLijn } from "./helpers/lijn.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-samen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "samen.test"; process.env.MAIL_FROM = "owner@samen.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { openKamers, bewaarNu } = await import("../src/samen/index.js");
const { onthoudVersie, ruimVersies } = await import("../src/taken/versies.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, basis: string, owner: string, sanne: string, tim: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64"), bytes = (t: string) => new Uint8Array(Buffer.from(t, "base64"));
const even = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rij = (id: number) => db.prepare("SELECT title, body, updated FROM user_notes WHERE id = ?").get(id) as { title: string; body: string; updated: number };

/** Een app die een notitie open heeft, zoals web/features/samen.js. */
class Toestel {
  doc = new Y.Doc(); lijn!: TestLijn; open!: any; private los: Uint8Array[] = [];
  constructor(readonly id: number, readonly token: string) { this.doc.on("update", (u: Uint8Array, van: unknown) => { if (van !== "ver") this.los.push(u); }); }
  async start() { this.lijn ??= await openLijn(basis, this.token); this.open = ok(await call("POST", `/api/samen/notitie/${this.id}/open`, { lijn: this.lijn.id, ...(this.open ? { reeks: this.open.reeks, kent: b64(Y.encodeStateVector(this.doc)) } : {}) }, this.token)); Y.applyUpdate(this.doc, bytes(this.open.stuk), "ver"); return this; }
  t = (v = "tekst") => this.doc.getText(v); tekst = (v = "tekst") => this.t(v).toString();
  /** Alles wat er intussen over de lijn kwam. */
  bij() { for (const o of this.lijn.berichten.splice(0)) if (o.samen?.stuk) Y.applyUpdate(this.doc, bytes(o.samen.stuk), "ver"); }
  async stuur(meer = {}) { const stuk = Y.mergeUpdates(this.los.splice(0)); return call("POST", `/api/samen/notitie/${this.id}/stukje`, { kamer: this.open.kamer, lijn: this.lijn.id, stuk: b64(stuk), ...meer }, this.token); }
  weg() { this.lijn.dicht(); return this.lijn.klaar; }
}
const notitie = async (titel: string, tekst: string, met: string | null = "sanne", role = "write") => {
  const id = ok(await call("POST", "/api/notities", { titel, tekst })).id as number;
  if (met) { const deel = ok(await call("POST", "/api/sharing", { kind: "note", resourceId: id, member: met, role })).id; ok(await call("POST", `/api/sharing/${deel}/respond`, { accept: true }, met === "sanne" ? sanne : tim)); return { id, deel }; }
  return { id, deel: "" };
};

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  for (const name of ["Sanne", "Tim"]) {
    ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, invite: false }));
    const token = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: name.toLowerCase(), password: `${name}-password` } })).token;
    if (name === "Sanne") sanne = token; else tim = token;
  }
  basis = await app.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("twee mensen typen tegelijk: alles komt erin, en beiden horen wanneer het bewaard is", async () => {
  const { id } = await notitie("Boodschappen", "melk\nbrood"), a = await new Toestel(id, owner).start(), b = await new Toestel(id, sanne).start();
  assert.equal(b.tekst("titel"), "Boodschappen"); assert.equal(b.tekst(), "melk\nbrood");
  const { samen } = await a.lijn.wacht((o) => o.samen?.mensen?.length === 2); assert.deepEqual(samen.mensen.map((m: any) => m.naam).sort(), ["Sanne", ok(await call("GET", "/api/me")).user.name].sort()); assert.equal(samen.bij, `notitie:${id}`);
  a.t().insert(4, " halfvol"); b.t().insert(b.t().length, "\nkaas"); b.t("titel").insert(12, " za");
  const [ra, rb] = [ok(await a.stuur({ plek: "x" })), ok(await b.stuur())]; assert.ok(rb.nr === ra.nr + 1);
  const { samen: van } = await b.lijn.wacht((o) => o.samen?.stuk); assert.equal(van.van.plek, "x"); assert.ok(van.van.typte > Date.now() - 5000); Y.applyUpdate(b.doc, bytes(van.stuk), "ver");
  const { samen: klaar } = await a.lijn.wacht((o) => o.samen?.bewaard >= rb.nr); await b.lijn.wacht((o) => o.samen?.bewaard >= rb.nr); a.bij();
  assert.equal(a.tekst(), "melk halfvol\nbrood\nkaas"); assert.equal(b.tekst(), a.tekst());
  assert.deepEqual(rij(id), { title: "Boodschappen za", body: a.tekst(), updated: klaar.gewijzigd });
  assert.equal(db.prepare("SELECT COUNT(*) FROM api_operations WHERE url LIKE '/api/samen%'").pluck().get(), 0);
  await a.weg(); await b.lijn.wacht((o) => o.samen?.mensen?.length === 1); await b.weg();
});

test("meteen bewaren geeft pas antwoord als het staat, ook zonder open lijn", async () => {
  const { id } = await notitie("Los", "een", null), t = new Toestel(id, owner);
  t.open = ok(await call("POST", `/api/samen/notitie/${id}/open`, {})); Y.applyUpdate(t.doc, bytes(t.open.stuk), "ver"); assert.equal(t.open.ik.id, null);
  t.t().insert(3, " twee"); t.lijn = { id: "" } as TestLijn; const r = ok(await t.stuur({ nu: true, lijn: undefined }));
  assert.equal(rij(id).body, "een twee"); assert.equal(r.gewijzigd, rij(id).updated); assert.ok(r.bewaard >= r.nr);
  // Niets te bewaren: dan ook geen nieuwe tijd erbij.
  const voor = rij(id); ok(await t.stuur({ nu: true, lijn: undefined })); assert.deepEqual(rij(id), voor);
});

test("alleen kijken, niet meer gedeeld, weggegooid: dan houdt het op", async () => {
  const { id, deel } = await notitie("Plan", "tekst", "sanne", "read"), a = await new Toestel(id, owner).start(), b = await new Toestel(id, sanne).start();
  assert.equal(b.open.schrijven, false); b.t().insert(0, "stiekem "); assert.equal((await b.stuur()).statusCode, 403);
  assert.equal((await call("POST", `/api/samen/notitie/${id}/open`, {}, tim)).statusCode, 404); assert.equal((await call("POST", "/api/samen/iets/1/open", {})).statusCode, 404);
  a.t().insert(5, " erbij"); ok(await a.stuur()); assert.ok(await b.lijn.wacht((o) => o.samen?.stuk)); // meelezen kan wel
  db.prepare("UPDATE resource_shares SET role = 'write' WHERE id = ?").run(deel); assert.equal((await b.lijn.wacht((o) => o.samen && "schrijven" in o.samen)).samen.schrijven, true);
  ok(await call("DELETE", `/api/sharing/${deel}`)); await b.lijn.wacht((o) => o.samen?.weg); b.lijn.berichten.length = 0;
  a.t().insert(0, "geheim "); ok(await a.stuur()); await even(300); assert.ok(!b.lijn.berichten.some((o) => o.samen));
  ok(await call("DELETE", `/api/notities/${id}`)); await a.lijn.wacht((o) => o.samen?.weg);
  assert.equal(rij(id).body, "geheim tekst erbij"); // wat er net getypt was ligt mee in de prullenbak
  assert.equal((await a.stuur()).statusCode, 404); await a.weg(); await b.weg();
});

test("wat ergens anders wijzigt komt erbij, ook terwijl iemand typt", async () => {
  const { id } = await notitie("Lijst", "☐ melk\n☑ brood\n", null), a = await new Toestel(id, owner).start();
  a.t().insert(a.t().length, "☐ kaas\n"); ok(await a.stuur());
  // Een regel van Automatisch zet er iets bij, met de tekst van vóór het typen.
  db.prepare("UPDATE user_notes SET body = ?, updated = ? WHERE id = ?").run("☐ melk\n☐ brood\n", rij(id).updated + 1, id);
  await a.lijn.wacht((o) => { if (o.samen?.stuk) Y.applyUpdate(a.doc, bytes(o.samen.stuk), "ver"); return o.samen?.stuk; });
  assert.equal(a.tekst(), "☐ melk\n☐ brood\n☐ kaas\n"); await a.lijn.wacht((o) => o.samen?.bewaard); assert.equal(rij(id).body, a.tekst());
  // Een oudere app stuurt de hele tekst: die hoort eerst dat er iets nieuwer is.
  const oud = rij(id).updated; a.t().insert(0, "Zaterdag\n"); ok(await a.stuur());
  assert.equal((await call("PATCH", `/api/notities/${id}`, { tekst: "alles weg", basis: oud })).statusCode, 409);
  const nu = ok(await call("GET", `/api/notities/${id}`)); assert.ok(nu.tekst.startsWith("Zaterdag\n"));
  ok(await call("PATCH", `/api/notities/${id}`, { tekst: `${nu.tekst}☐ thee`, basis: nu.gewijzigd })); await a.lijn.wacht((o) => o.samen?.stuk && o.samen.gewijzigd && (Y.applyUpdate(a.doc, bytes(o.samen.stuk), "ver"), true));
  assert.equal(a.tekst(), "Zaterdag\n☐ melk\n☐ brood\n☐ kaas\n☐ thee"); await a.weg();
});

test("een andere server neemt het over: het toestel gaat verder waar het was en er staat niets dubbel", async () => {
  const { id } = await notitie("Overname", "begin\n", null), a = await new Toestel(id, owner).start();
  a.t().insert(6, "een\n"); ok(await a.stuur({ nu: true }));
  // Terwijl niemand het bewaart wijzigt er elders iets, en het toestel typt door zonder dat het aankomt.
  db.prepare("UPDATE user_notes SET body = ?, updated = updated + 1 WHERE id = ?").run("begin\neen\nelders\n", id); await even(400); a.bij(); assert.equal(a.tekst(), "begin\neen\nelders\n");
  const staat = db.prepare("SELECT * FROM notitie_samen WHERE note_id = ?").get(id) as any; a.t().insert(0, "boven\n");
  // De nieuwe server kent de laatste staat nog niet, wel de nieuwe tekst: hij maakt hetzelfde stukje.
  const { Kamer } = await import("../src/samen/kamer.js"); const kaal = { velden: { titel: 500, tekst: 200_000 }, regel: ["titel"], onderdeel: "x", mag: () => true, schrijf: () => 0, schrijfStaat: () => {} };
  const eerder = new Y.Doc(); Y.applyUpdate(eerder, new Uint8Array(Buffer.from(staat.staat, "base64")));
  const start = new Y.Doc(); start.getText("titel").insert(0, "T"); start.getText("tekst").insert(0, "begin\neen\n"); const s0 = { reeks: "r", staat: Y.encodeStateAsUpdate(start), versie: 1 };
  const kamers = [0, 1].map(() => new Kamer({ ...kaal, lees: () => null, leesStaat: () => s0 }, 1, { velden: { titel: "T", tekst: "begin\neen\nelders\n" }, versie: 2 }, () => {}));
  const samen = new Y.Doc(); for (const k of kamers) Y.applyUpdate(samen, bytes(k.verschil().stuk)); assert.equal(samen.getText("tekst").toString(), "begin\neen\nelders\n"); for (const k of kamers) k.sluit();
  // En in het echt: de lijn valt weg, de kamer is dicht, het toestel komt terug met dezelfde reeks.
  await a.weg(); for (let i = 0; i < 50 && openKamers(); i++) { bewaarNu("notitie", id); await even(20); if (i === 5) break; }
  a.lijn = undefined as any; const reeks = a.open.reeks; await a.start(); assert.equal(a.open.reeks, reeks);
  ok(await call("POST", `/api/samen/notitie/${id}/stukje`, { kamer: a.open.kamer, lijn: a.lijn.id, stuk: b64(Y.encodeStateAsUpdate(a.doc, bytes(a.open.kent))), nu: true }));
  assert.equal(rij(id).body, "boven\nbegin\neen\nelders\n"); assert.equal(rij(id).body, a.tekst()); await a.weg();
});

test("mist er een stukje, dan vraagt de server om de rest; onzin wordt geweigerd", async () => {
  const { id } = await notitie("Gat", "abc", null), a = await new Toestel(id, owner).start(), los: Uint8Array[] = [];
  a.doc.on("update", (u: Uint8Array) => los.push(u)); a.t().insert(3, "d"); a.t().insert(4, "e");
  const stuk = (s: Uint8Array) => call("POST", `/api/samen/notitie/${id}/stukje`, { kamer: a.open.kamer, lijn: a.lijn.id, stuk: b64(s), nu: true });
  const r = ok(await stuk(los[1])); assert.ok(r.mist); assert.equal(rij(id).body, "abc");
  assert.ok(!ok(await stuk(Y.encodeStateAsUpdate(a.doc, bytes(r.mist)))).mist); assert.equal(rij(id).body, "abcde");
  assert.equal((await stuk(new Uint8Array([9, 9, 9, 9, 9]))).statusCode, 400); await a.lijn.wacht((o) => o.samen?.opnieuw);
  assert.equal((await stuk(los[0])).statusCode, 409); await a.start();
  const vreemd = new Y.Doc(); vreemd.getMap("iets").set("a", 1); assert.equal((await stuk(Y.encodeStateAsUpdate(vreemd))).statusCode, 400);
  assert.equal(rij(id).body, "abcde"); await a.weg();
});

test("samen te lang: het einde valt eraf, bij iedereen hetzelfde", async () => {
  const { id } = await notitie("Lang", "x".repeat(199_990)), a = await new Toestel(id, owner).start(), b = await new Toestel(id, sanne).start();
  a.t().insert(0, "aaaaaaaa"); b.t().insert(0, "bbbbbbbb"); ok(await a.stuur()); ok(await b.stuur({ nu: true })); await even(200); a.bij(); b.bij();
  assert.equal(rij(id).body.length, 200_000); assert.equal(a.tekst(), rij(id).body); assert.equal(b.tekst(), rij(id).body); await a.weg(); await b.weg();
});

test("drie toestellen typen door elkaar met een trage lijn, en elders verandert ook iets: overal dezelfde tekst", async () => {
  const { id } = await notitie("Door elkaar", "een\ntwee\ndrie\n"), alle = [await new Toestel(id, owner).start(), await new Toestel(id, sanne).start(), await new Toestel(id, owner).start()];
  let n = 0; const merk: string[] = [], rand = (max: number) => Math.floor(Math.random() * (max + 1));
  for (let ronde = 0; ronde < 40; ronde++) {
    for (const [i, t] of alle.entries()) {
      if (Math.random() < 0.6) t.bij();
      const regels = t.tekst().split("\n").length, m = `[${i}-${n++}]`; merk.push(m); const op = t.tekst().split("\n").slice(0, rand(regels - 1)).join("\n").length; t.t().insert(op, m);
      if (Math.random() < 0.7) ok(await t.stuur({ nu: Math.random() < 0.2 }));
    }
    if (ronde % 13 === 12) { const r = rij(id), m = `[elders-${n++}]\n`; merk.push(m); db.prepare("UPDATE user_notes SET body = ?, updated = ? WHERE id = ?").run(m + r.body, r.updated + 1, id); await even(200); }
  }
  for (const t of alle) ok(await t.stuur({ nu: true })); await even(400); for (const t of alle) t.bij();
  const eind = rij(id).body; for (const t of alle) assert.equal(t.tekst(), eind);
  for (const m of merk.map((x) => x.trim())) assert.equal(eind.split(m).length, 2, `${m} staat er ${eind.split(m).length - 1} keer in`);
  for (const t of alle) await t.weg();
});

test("eerdere versies: één per keer schrijven, ook als een ander verdergaat, en niets van voor het delen", async () => {
  const id = ok(await call("POST", "/api/notities", { titel: "Verhaal", tekst: "eerste" })).id as number, ik = ok(await call("GET", "/api/me")).user.id as number;
  const versies = async (token = owner) => ok(await call("GET", `/api/notities/${id}/versies`, undefined, token)).items as any[];
  const schrijf = async (tekst: string, token = owner) => ok(await call("PATCH", `/api/notities/${id}`, { tekst, basis: rij(id).updated }, token));
  await schrijf("eerste zin"); assert.equal((await versies()).length, 0); // net gemaakt: hoort bij hetzelfde begin
  db.prepare("UPDATE user_notes SET updated = updated - 3600000, created = created - 7200000 WHERE id = ?").run(id);
  await schrijf("tweede"); await schrijf("tweede keer"); assert.deepEqual((await versies()).map((v) => [v.begin, v.gewijzigdDoor]), [["eerste zin", [null]]]);
  const deel = ok(await call("POST", "/api/sharing", { kind: "note", resourceId: id, member: "sanne", role: "write" })).id; ok(await call("POST", `/api/sharing/${deel}/respond`, { accept: true }, sanne));
  assert.equal((await versies(sanne)).length, 0); assert.equal((await call("GET", `/api/notities/${id}/versies`, undefined, tim)).statusCode, 404);
  db.prepare("UPDATE resource_shares SET created = ? WHERE id = ?").run(rij(id).updated, deel);
  await schrijf("van sanne", sanne); await schrijf("weer van mij"); await schrijf("en sanne", sanne);
  const v = await versies(); assert.deepEqual(v.map((x) => x.begin), ["tweede keer", "eerste zin"]); assert.deepEqual(v[0].gewijzigdDoor, ["Sanne", null]);
  assert.deepEqual((await versies(sanne)).map((x) => x.begin), ["tweede keer"]); assert.equal((await call("GET", `/api/notities/${id}/versies/${v[1].id}`, undefined, sanne)).statusCode, 404);
  assert.equal(ok(await call("GET", `/api/notities/${id}/versies/${v[1].id}`)).tekst, "eerste zin");
  // Meer dan er bewaard mag blijven, of te oud.
  const n = db.prepare("SELECT * FROM user_notes WHERE id = ?").get(id) as any; for (let i = 0; i < 60; i++) onthoudVersie({ ...n, body: `v${i}`, updated: 1 }, [ik]); assert.equal((await versies()).length, 50);
  db.prepare("UPDATE notitie_versies SET gemaakt = gemaakt - ? WHERE id <> (SELECT MAX(id) FROM notitie_versies)").run(31 * 864e5); ruimVersies(); assert.equal((await versies()).length, 1);
  ok(await call("DELETE", `/api/notities/${id}`)); ok(await call("DELETE", `/api/notities/${id}`)); assert.equal(db.prepare("SELECT COUNT(*) FROM notitie_versies WHERE note_id = ?").pluck().get(id), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM notitie_samen WHERE note_id = ?").pluck().get(id), 0);
});

test("draait er nog een oudere server mee, dan bewaart de app zoals altijd", async () => {
  const { id } = await notitie("Oud", "x", null), was = runtime.featureMissing; runtime.featureMissing = (n) => n === "samen-v1";
  try { assert.equal((await call("POST", `/api/samen/notitie/${id}/open`, {})).statusCode, 503); ok(await call("PATCH", `/api/notities/${id}`, { tekst: "y", basis: rij(id).updated })); } finally { runtime.featureMissing = was; }
});

test("de webapp gebruikt dezelfde versie van Yjs als de server", () => {
  const versie = (n: string) => JSON.parse(fs.readFileSync(`node_modules/${n}/package.json`, "utf8")).version;
  assert.ok(fs.readFileSync("web/yjs/yjs.mjs", "utf8").startsWith(`/* yjs ${versie("yjs")}, lib0 ${versie("lib0")} `), "draai: node scripts/yjs.mjs");
});
