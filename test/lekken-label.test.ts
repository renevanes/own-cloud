/** Het label Vertrouwelijk: op een map geldt het voor alles erin, en met een link gaat het alleen met een wachtwoord en niet te lang naar buiten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "label-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "label.test", MAIL_FROM: "rene@label.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addFile, copyTree, createFolder, destroy, restore, trash, uploadDir } = await import("../src/bestanden/store.js");
const { getFile } = await import("../src/bestanden/basis.js");
const { setLinks } = await import("../src/bestanden/linksaan.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { isVertrouwelijk } = await import("../src/lekken/label.js");
const { lekStand } = await import("../src/lekken/tellen.js");
const { lees } = await import("../src/rollen/logboek.js");

let app: Awaited<ReturnType<typeof buildApp>>, rene = "", lid = "", lidId = 0;
const DAG = 864e5, SLOT = "geheim-slot", BSN = "123456782";
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = rene) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = rene) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const map = (naam: string, in_: number | null = null) => createFolder(1, in_, naam).id;
const bestand = (naam: string, inhoud: string, in_: number | null = null) => { const p = path.join(uploadDir(), crypto.randomUUID()); fs.writeFileSync(p, inhoud); return addFile(p, { owner: 1, parent: in_, name: naam, size: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex") }).file.id; };
const label = (id: number, vertrouwelijk = true) => doe("PUT", `/api/bestanden/${id}/label`, { vertrouwelijk });
const link = async (id: number, body: object = {}) => new URL((await doe("POST", `/api/bestanden/${id}/links`, body)).url).pathname;
/** Als iemand zonder account; met `slot` eerst het wachtwoord invullen. */
const bezoek = async (pad: string, slot?: string) => {
  const wortel = pad.split("/").slice(0, 3).join("/");
  const cookie = slot ? String((await app.inject({ method: "POST", url: wortel, payload: `wachtwoord=${slot}`, headers: { "content-type": "application/x-www-form-urlencoded" } })).headers["set-cookie"]).split(";")[0] : "";
  return app.inject({ method: "GET", url: pad, headers: cookie ? { cookie } : {} });
};
const regel = (id: string, waarde: string | number | null) => zetBeleid("cloud", { [id]: waarde === null ? null : { stand: "verplicht", waarde } });

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("long-test-password"); rene = createToken(); setLinks(true); setMailOut(true);
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token; lidId = db.prepare("SELECT id FROM users WHERE name='Lid'").pluck().get() as number;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("op een map geldt het voor alles wat erin zit, en alleen de eigenaar zet het", async () => {
  const m = map("Personeel"), diep = map("2026", m), f = bestand("beoordeling.txt", "Gaat goed", diep);
  assert.deepEqual(await label(m), { vertrouwelijk: { eigen: true }, stil: 0 });
  assert.deepEqual((await doe("GET", `/api/bestanden/${f}`)).vertrouwelijk, { eigen: false, map: "Personeel" });
  assert.deepEqual((await doe("GET", `/api/bestanden?map=${diep}`)).vertrouwelijk, { eigen: false, map: "Personeel" });
  assert.match(await fout(409, "PUT", `/api/bestanden/${f}/label`, { vertrouwelijk: false }), /door de map Personeel/);
  await fout(404, "PUT", `/api/bestanden/${m}/label`, { vertrouwelijk: false }, lid);
  const s = (await doe("POST", "/api/sharing", { kind: "file", resourceId: diep, member: "lid", role: "write" })).id; await doe("POST", `/api/sharing/${s}/respond`, { accept: true }, lid);
  assert.deepEqual((await doe("GET", `/api/bestanden/${f}`, undefined, lid)).vertrouwelijk, { eigen: false }, "een ander ziet niet welke map het is");
  await fout(403, "PUT", `/api/bestanden/${f}/label`, { vertrouwelijk: true }, lid);
  assert.deepEqual((await doe("GET", "/api/bestanden?q=vertrouwelijk")).items.map((x: any) => x.naam), ["Personeel"], "zoeken op het label");
  assert.deepEqual(await label(m, false), {}); assert.equal(isVertrouwelijk(f), false);
  const log = lees({ groep: "delen", aantal: 50 }).regels.filter((r) => r.soort.startsWith("label-"));
  assert.deepEqual(log.map((r) => [r.soort, r.detail]), [["label-weg", ""], ["label-bij", ""]], "in het logboek, zonder naam van de map");
});

test("verplaatst, gekopieerd of teruggezet houdt het zijn label", async () => {
  const m = map("Contracten"), f = bestand("contract.txt", "Afspraak", m), open = map("Openbaar"); await label(m);
  await doe("PATCH", `/api/bestanden/${f}`, { map: open }); assert.equal(isVertrouwelijk(f), true, "uit de map gehaald");
  await label(f, false); await doe("PATCH", `/api/bestanden/${f}`, { map: m }); await doe("PATCH", `/api/bestanden/${f}`, { naam: "contract2.txt" });
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_labels WHERE file_id = ?").pluck().get(f), 0, "in een vertrouwelijke map is een eigen label niet nodig");
  copyTree(getFile(f)!, 1, open, "kopie.txt"); copyTree(getFile(m)!, 1, open, "Contracten kopie");
  const namen = db.prepare("SELECT f.name FROM file_labels l JOIN files f ON f.id = l.file_id WHERE f.parent_id = ? ORDER BY f.name").pluck();
  assert.deepEqual(namen.all(open), ["Contracten kopie", "kopie.txt"]);
  trash(getFile(f)!); trash(getFile(m)!); assert.equal(restore(getFile(f)!).parent_id, null); assert.equal(isVertrouwelijk(f), true, "teruggezet buiten de map");
  destroy([m]); assert.equal(db.prepare("SELECT COUNT(*) FROM file_labels WHERE file_id = ?").pluck().get(m), 0);
});

test("een link: alleen met een wachtwoord en niet te lang; links van eerder werken niet zolang het label erop zit", async () => {
  const f = bestand("cijfers.txt", "Omzet 12"), los = await link(f), dicht = await link(f, { wachtwoord: SLOT, dagen: 30 });
  assert.equal((await bezoek(los)).statusCode, 200);
  assert.deepEqual(await label(f), { vertrouwelijk: { eigen: true }, stil: 1 });
  assert.equal((await bezoek(los)).statusCode, 404); assert.equal((await bezoek(`${los}/${f}/inhoud/cijfers.txt`)).statusCode, 404);
  assert.equal((await bezoek(`${dicht}/${f}/inhoud/cijfers.txt`, SLOT)).body, "Omzet 12");
  const r = await doe("GET", `/api/bestanden/${f}/delen`); assert.deepEqual(r.vertrouwelijk, { map: null, mag: true, dagen: 7 });
  assert.deepEqual(r.links.map((l: any) => [l.wachtwoord, !!l.stil, Math.round((l.verloopt - l.gemaakt) / DAG)]), [[false, true, 7], [true, false, 7]], "ook een link van 30 dagen stopt na 7 dagen");
  db.prepare("UPDATE file_links SET created = created - ? WHERE password_hash IS NOT NULL AND file_id = ?").run(8 * DAG, f);
  assert.equal((await bezoek(dicht, SLOT)).statusCode, 404, "te lang geleden gemaakt");
  assert.match(await fout(400, "POST", `/api/bestanden/${f}/links`, {}), /Kies een wachtwoord/);
  assert.match(await fout(400, "POST", `/api/bestanden/${f}/links`, { wachtwoord: SLOT, dagen: 30 }), /hooguit 7 dagen/);
  const nieuw = await doe("POST", `/api/bestanden/${f}/links`, { wachtwoord: SLOT }); assert.equal(Math.round((nieuw.verloopt - Date.now()) / DAG), 7);
  regel("label-dagen", 1); assert.match(await fout(400, "POST", `/api/bestanden/${f}/links`, { wachtwoord: SLOT, dagen: 7 }), /hooguit 1 dag /); regel("label-dagen", null);
  regel("label-link", "niet"); assert.match(await fout(403, "POST", `/api/bestanden/${f}/links`, { wachtwoord: SLOT }), /regels van je cloud/);
  assert.equal((await bezoek(new URL(nieuw.url).pathname, SLOT)).statusCode, 404); regel("label-link", null);
  await label(f, false); assert.equal((await bezoek(los)).statusCode, 200, "zonder label werkt hij weer");
});

test("in een gedeelde map zonder wachtwoord is wat vertrouwelijk is er niet, ook niet in het zipbestand", async () => {
  const m = map("Project"), a = bestand("plan.txt", "Openbaar plan", m), g = map("Geld", m), b = bestand("salaris.txt", "GEHEIM-LOON", g), los = await link(m), dicht = await link(m, { wachtwoord: SLOT });
  await label(g);
  const voor = (await bezoek(los)).body; assert.match(voor, /plan\.txt/); assert.doesNotMatch(voor, /Geld/);
  for (const p of [`/${g}`, `/${g}/zip`, `/${b}/inhoud/salaris.txt`]) assert.equal((await bezoek(los + p)).statusCode, 404, p);
  const zip = (await bezoek(`${los}/zip`)).rawPayload; assert.ok(zip.includes("Openbaar plan")); assert.ok(!zip.includes("GEHEIM-LOON"));
  const zagen = async (id: number) => (await doe("GET", `/api/bestanden/${id}/gezien`)).items.length; assert.deepEqual([await zagen(a), await zagen(b)], [1, 0], "wat er niet in zat, is ook niet gedownload");
  assert.match((await bezoek(dicht, SLOT)).body, /Geld/); assert.ok((await bezoek(`${dicht}/zip`, SLOT)).rawPayload.includes("GEHEIM-LOON")); assert.equal(await zagen(b), 1);
  assert.equal((await bezoek(`${los}/${a}/inhoud/plan.txt`)).body, "Openbaar plan");
  assert.equal((await doe("GET", `/api/bestanden/${m}/delen`)).binnenin, true);
  assert.ok((await call("GET", `/api/bestanden/${m}/zip`)).rawPayload.includes("GEHEIM-LOON"), "zelf download je gewoon alles");
});

test("op een klantpagina staat het pas als er een wachtwoord op zit", async () => {
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const klant = (await doe("POST", "/api/klanten", { naam: "Bakker" })).id, f = bestand("offertebijlage.txt", "Prijs"), m = map("Bakker"), in_ = bestand("los.txt", "Los", m); await label(f); await label(in_);
  await doe("PUT", `/api/klanten/${klant}/pagina/dingen`, { erop: [{ soort: "bestand", id: String(f) }, { soort: "bestand", id: String(m) }] });
  const open = new URL((await doe("POST", `/api/klanten/${klant}/pagina/link`, {})).pagina.link).pathname, kijk = (pad = "", cookie = "") => app.inject({ method: "GET", url: open + pad, headers: cookie ? { cookie } : {} });
  assert.doesNotMatch((await kijk()).body, /offertebijlage/); assert.equal((await kijk(`/bestand/${f}`)).statusCode, 404); assert.equal((await kijk(`/bestand/${f}/${f}/inhoud/x`)).statusCode, 404);
  assert.doesNotMatch((await kijk(`/bestand/${m}`)).body, /los\.txt/); assert.equal((await kijk(`/bestand/${m}/${in_}/inhoud/los.txt`)).statusCode, 404);
  assert.deepEqual((await doe("GET", `/api/klanten/${klant}/pagina`)).erop.map((d: any) => [d.naam, !!d.dicht]), [["Bakker", false], ["offertebijlage.txt", true]], "zelf zie je dat het er nog op staat");
  await doe("POST", `/api/klanten/${klant}/pagina/link`, { wachtwoord: SLOT });
  const c = String((await app.inject({ method: "POST", url: open, payload: `wachtwoord=${SLOT}`, headers: { "content-type": "application/x-www-form-urlencoded" } })).headers["set-cookie"]).split(";")[0];
  assert.match((await kijk("", c)).body, /offertebijlage/); assert.match((await kijk(`/bestand/${m}`, c)).body, /los\.txt/);
});

test("mailen naar buiten: de cloud herkent het aan de inhoud, ook onder een andere naam", async () => {
  const f = bestand("voorstel.txt", "Ons geheime voorstel"), stuur = (naam: string, inhoud: string, token = rene) => call("POST", "/api/mail/later", { to: ["anna@vriend.test"], subject: "Hoi", text: "Zie bijlage", sendAt: Date.now() + 3600e3, nagekeken: [], attachments: [{ filename: naam, base64: Buffer.from(inhoud).toString("base64") }] }, token);
  regel("lek-nieuw", "niet"); assert.equal((await stuur("voorstel.txt", "Ons geheime voorstel")).statusCode, 200); await label(f);
  const r = await stuur("iets anders.txt", "Ons geheime voorstel"); assert.equal(r.statusCode, 409); assert.deepEqual(r.json().nakijken.map((p: any) => [p.soort, p.doe, p.bestand]), [["label", "vragen", "iets anders.txt"]]);
  assert.equal((await stuur("voorstel.txt", "Iets heel anders")).statusCode, 200);
  assert.equal((await stuur("voorstel.txt", "Ons geheime voorstel", lid)).statusCode, 200, "wie er niet bij mag, merkt niet dat een ander dit heeft");
  regel("label-mail", "tegenhouden"); assert.match((await stuur("voorstel.txt", "Ons geheime voorstel")).json().error, /label Vertrouwelijk/);
  regel("label-mail", null); regel("lek-nieuw", null);
});

test("een link zonder wachtwoord naar iets met gevoelige gegevens: eerst een vraag", async () => {
  const f = bestand("gegevens.txt", `Naam: Jan, bsn ${BSN}`), url = `/api/bestanden/${f}/links`, r = await call("POST", url, { nagekeken: [] });
  assert.equal(r.statusCode, 409); assert.ok(!r.body.includes(BSN)); const [p] = r.json().nakijken; assert.deepEqual([p.soort, p.bestand, p.wat], ["gevoelig", "gegevens.txt", [{ soort: "bsn", aantal: 1, zeker: true }]]);
  await doe("POST", url, { nagekeken: [], wachtwoord: SLOT }); await doe("POST", url, { nagekeken: [p.id] }); await doe("POST", url, {});
  regel("lek-gevoelig", "tegenhouden"); assert.match(await fout(409, "POST", url, {}), /Kies een wachtwoord/); await doe("POST", url, { wachtwoord: SLOT }); regel("lek-gevoelig", null);
  const m = map("Aanmelding"); bestand("kopie paspoort Jan.jpg", "x", m); assert.equal((await call("POST", `/api/bestanden/${m}/links`, { nagekeken: [] })).statusCode, 409, "in een map aan de naam");
});

test("gaat iemand weg, dan gaat het label mee naar wie het overneemt of verdwijnt het", async () => {
  const p = path.join(uploadDir(), "x"); fs.writeFileSync(p, "van lid"); const f = addFile(p, { owner: lidId, parent: null, name: "van lid.txt", size: 7, sha256: crypto.createHash("sha256").update("van lid").digest("hex") }).file.id;
  await doe("PUT", `/api/bestanden/${f}/label`, { vertrouwelijk: true }, lid); assert.ok(lekStand().label.aantal > 0);
  await doe("DELETE", `/api/users/${lidId}`, { password: "long-test-password" }).catch(() => {});
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_labels l WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = l.file_id)").pluck().get(), 0);
});
