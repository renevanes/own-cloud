/** Rechten: wat iemand wel en niet mag, per persoon, groep of rol, en dat de cloud het ook echt bewaakt (src/rechten). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-rechten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "rechten.test"; process.env.MAIL_FROM = "owner@rechten.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { rechtenVan } = await import("../src/rechten/index.js"), { magApp } = await import("../src/rechten/stand.js");
const { meld } = await import("../src/meldingen/index.js"), { heeftRecht } = await import("../src/rollen/index.js");
const { magKoppelen } = await import("../src/rechten/doen.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number, noor: string, noorId: number;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const zet = async (wie: number | string, body: unknown, code = 200) => ok(await call("PUT", `/api/rechten/van/${wie}`, body), code);
const punt = (x: any, id: string) => x.punten.find((p: any) => p.id === id);
const wis = async (wie: number) => { await zet(wie, { wis: true }); await zet(wie, { rol: "lid" }); };

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [noorId, noor] = await add("Noor"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een app die voor iemand uit staat is overal dicht, en alles blijft bewaard", async () => {
  const id = ok(await call("POST", "/api/taken", { titel: "Melk halen" }, sanne)).id;
  assert.equal(ok(await call("GET", "/api/zoeken?q=melk", undefined, sanne)).groepen.find((g: any) => g.soort === "taken").totaal, 1);
  let x = await zet(sanneId, { punt: "app-taken", mag: false }); assert.deepEqual([punt(x, "app-taken").mag, punt(x, "app-taken").door], [false, "persoon"]);
  const dicht = await call("GET", "/api/taken", undefined, sanne); assert.equal(ok(dicht, 403).appUit, "taken"); assert.match(dicht.body, /eigenaar van de cloud/);
  ok(await call("GET", `/api/taken/${id}`, undefined, sanne), 403); ok(await call("POST", "/api/taken", { titel: "Meer" }, sanne), 403);
  assert.ok(!ok(await call("GET", "/api/zoeken?q=melk", undefined, sanne)).groepen.some((g: any) => g.soort === "taken")); ok(await call("GET", "/api/notities", undefined, sanne));
  assert.deepEqual(ok(await call("GET", "/api/me", undefined, sanne)).user.magNiet, ["app-taken"]); assert.equal(ok(await call("GET", "/api/me", undefined, tim)).user.magNiet, undefined);
  assert.equal(meld(sanneId, "taken.herinnering", { titel: "Melk" }), false); ok(await call("GET", "/api/taken", undefined, tim));
  const wijst = ok(await call("GET", "/api/zoeken/wijzer", undefined, sanne)).items.map((i: any) => i.naar); assert.ok(!wijst.includes("#taken") && !wijst.includes("#instellingen/takengedrag") && wijst.includes("#notities"));
  x = await zet(sanneId, { punt: "app-taken", mag: true }); assert.equal(punt(x, "app-taken").eigen, false, "wat weer gewoon is, wordt niet bewaard");
  assert.equal(ok(await call("GET", `/api/taken/${id}`, undefined, sanne)).titel, "Melk halen"); assert.equal(db.prepare("SELECT COUNT(*) FROM rechten").pluck().get(), 0);
});

test("alleen de eigenaar deelt rechten uit; een controleur kijkt mee; de eigenaar zelf mag altijd alles", async () => {
  for (const [m, u, b] of [["PUT", `/api/rechten/van/${sanneId}`, { punt: "recht-kosten", mag: true }], ["POST", "/api/rechten/rollen", { naam: "Baas" }], ["GET", "/api/rechten"], ["GET", `/api/rechten/van/${sanneId}`], ["GET", "/api/rechten/rollen/betaler"]] as const) ok(await call(m, u, b, sanne), 403);
  await zet(timId, { rol: "controleur" }); const x = ok(await call("GET", "/api/rechten", undefined, tim)); assert.equal(x.beheer, false); assert.equal(x.mensen.find((m: any) => m.id === timId).rolNaam, "Controleur");
  ok(await call("PUT", `/api/rechten/van/${timId}`, { punt: "recht-kosten", mag: true }, tim), 403); ok(await call("PUT", "/api/rechten/rollen/betaler", { naam: "X" }, tim), 403); ok(await call("DELETE", "/api/rechten/rollen/betaler", undefined, tim), 403);
  await zet(1, { punt: "app-mail", mag: false }, 400); await zet(1, { rol: "mail-agenda" }, 400); assert.equal(magApp(1, "mail"), true); await zet(9999, { rol: "lid" }, 404); await zet("ander", { rol: "lid" }, 404);
  await zet(sanneId, { punt: "app-bestaat-niet", mag: false }, 400); await zet(sanneId, { punt: "recht-alles", mag: true }, 400); await zet(sanneId, { rol: "baas" }, 404);
  await wis(timId); ok(await call("GET", "/api/rechten", undefined, tim), 403);
});

test("een rol zet de apps goed, en een keuze voor de persoon gaat voor", async () => {
  let x = await zet(sanneId, { rol: "mail-agenda" }); assert.deepEqual(["app-mail", "app-agenda", "app-fotos", "app-kluis"].map((p) => punt(x, p).mag), [true, true, false, false]); assert.deepEqual([punt(x, "app-fotos").door, punt(x, "app-fotos").wie], ["rol", "Alleen mail en agenda"]);
  ok(await call("GET", "/api/photos", undefined, sanne), 403); ok(await call("GET", "/api/calendars", undefined, sanne));
  x = await zet(sanneId, { punt: "app-fotos", mag: true }); assert.equal(punt(x, "app-fotos").door, "persoon"); ok(await call("GET", "/api/photos", undefined, sanne));
  // Een andere rol: wat apart gekozen is blijft staan, de rest gaat mee.
  x = await zet(sanneId, { rol: "betaler" }); assert.deepEqual([punt(x, "app-kluis").mag, punt(x, "recht-kosten").mag, x.rol.naam], [true, true, "Betaler"]); assert.equal(heeftRecht(sanneId, "kosten"), true);
  x = await zet(sanneId, { punt: "recht-kosten", mag: false }); assert.equal(heeftRecht(sanneId, "kosten"), false);
  x = await zet(sanneId, { wis: true }); assert.equal(heeftRecht(sanneId, "kosten"), true); assert.ok(!x.punten.some((p: any) => p.eigen)); await wis(sanneId);
});

test("een einddatum past alleen bij een rol die iets extra's geeft", async () => {
  const tot = Date.now() + 864e5; await zet(sanneId, { rol: "tijdelijk", tot }, 400); await zet(sanneId, { rol: "betaler", tot: 1 }, 400); ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "werkvloer", tot }), 400);
  assert.equal((await zet(sanneId, { rol: "betaler", tot })).rol.tot, tot); db.prepare("UPDATE rollen SET tot = 1 WHERE user_id = ?").run(sanneId);
  assert.equal(heeftRecht(sanneId, "kosten"), false); assert.equal(ok(await call("GET", "/api/rechten")).mensen.find((m: any) => m.id === sanneId).rol, "lid"); await wis(sanneId);
});

test("een eigen rol maak je zelf, en die werkt meteen bij iedereen die hem heeft", async () => {
  ok(await call("POST", "/api/rechten/rollen", { naam: "betaler" }), 409); ok(await call("POST", "/api/rechten/rollen", { naam: "  " }), 400); ok(await call("PUT", "/api/rechten/rollen/betaler", { punt: "app-mail", mag: false }), 400); ok(await call("DELETE", "/api/rechten/rollen/lid"), 400);
  const r = ok(await call("POST", "/api/rechten/rollen", { naam: "Stagiair", uitleg: "Voor een half jaar", van: "tijdelijk" })); assert.deepEqual([r.rol.eigen, punt(r, "delen-buiten").mag, punt(r, "app-kluis").mag], [true, false, true]);
  await zet(sanneId, { rol: r.rol.id }); ok(await call("GET", "/api/kluis", undefined, sanne)); assert.equal(magKoppelen(sanneId), false);
  let x = ok(await call("PUT", `/api/rechten/rollen/${r.rol.id}`, { punt: "app-kluis", mag: false })); assert.deepEqual([punt(x, "app-kluis").mag, punt(x, "app-kluis").eigen, x.wie.map((w: any) => w.naam)], [false, true, ["Sanne"]]); ok(await call("GET", "/api/kluis", undefined, sanne), 403);
  x = ok(await call("PUT", `/api/rechten/rollen/${r.rol.id}`, { naam: "Stagiaire" })); assert.equal(x.rol.naam, "Stagiaire"); ok(await call("PUT", `/api/rechten/rollen/${r.rol.id}`, { naam: "Controleur" }), 409);
  assert.equal(ok(await call("GET", "/api/users")).users.find((u: any) => u.id === sanneId).rolNaam, "Stagiaire"); assert.match(ok(await call("DELETE", `/api/rechten/rollen/${r.rol.id}`), 409).error, /Sanne/);
  // Meteen bij het toevoegen, ook met de naam in een lijst.
  const kim = ok(await call("POST", "/api/users", { name: "Kim", localpart: "kim", password: "Kim-password-1", rol: r.rol.id })).user; assert.equal(magApp(kim.id, "kluis"), false);
  const veel = ok(await call("POST", "/api/users/veel", { proef: true, mensen: [{ name: "Bo", localpart: "bo", rol: "stagiaire" }, { name: "Ko", localpart: "ko", rol: "Kapitein" }] })).rijen; assert.equal(veel[0].fout, null); assert.match(veel[1].fout, /Kapitein/);
  for (const id of [sanneId, kim.id]) await wis(id); const na = ok(await call("DELETE", `/api/rechten/rollen/${r.rol.id}`)); assert.ok(!na.rollen.some((y: any) => y.eigen));
  const log = ok(await call("GET", "/api/logboek?aantal=100")).regels; assert.ok(log.some((l: any) => l.soort === "rol" && l.over === "Sanne" && l.detail === "Stagiair")); assert.ok(["rolsoort-bij", "rolsoort", "rolsoort-weg", "recht-nee"].every((s) => log.some((l: any) => l.soort === s)));
});

test("een groep geeft rechten door; mag niet wint, en alleen de eigenaar kiest dan wie erin zit", async () => {
  const maak = async (naam: string, leden: unknown[]) => ok(await call("POST", "/api/groepen", { naam, leden })).id as number;
  const winkel = await maak("Winkel", [{ id: sanneId, beheer: true }, { id: timId }]), kassa = await maak("Kassa", [{ id: timId }]);
  ok(await call("PATCH", `/api/groepen/${winkel}`, { leden: [{ id: sanneId, beheer: true }, { id: timId }, { id: noorId }] }, sanne)); assert.equal(magApp(noorId, "fotos"), true);
  let x = await zet(winkel, { punt: "app-fotos", mag: false }); assert.deepEqual([x.wie.soort, x.leden], ["groep", 3]); assert.equal(magApp(noorId, "fotos"), false); assert.equal(magApp(kassa, "fotos"), true);
  x = ok(await call("GET", `/api/rechten/van/${timId}`)); assert.deepEqual([punt(x, "app-fotos").door, punt(x, "app-fotos").wie], ["groep", "Winkel"]);
  await zet(kassa, { rol: "betaler" }); assert.equal(heeftRecht(timId, "kosten"), true); assert.equal(heeftRecht(sanneId, "kosten"), false);
  // Anders gaf een beheerder van de groep rechten weg, of nam hij ze af.
  const uit = await call("PATCH", `/api/groepen/${winkel}`, { leden: [{ id: sanneId, beheer: true }, { id: timId }] }, sanne); assert.match(ok(uit, 403).error, /eigenaar van de cloud/); ok(await call("POST", `/api/groepen/${winkel}/leden`, { id: 1 }, sanne), 403);
  ok(await call("PATCH", `/api/groepen/${winkel}`, { naam: "De winkel", leden: [{ id: noorId }, { id: timId }, { id: sanneId, beheer: true }] }, sanne)); ok(await call("PATCH", `/api/groepen/${winkel}`, { leden: [{ id: sanneId, beheer: true }, { id: timId }] }));
  assert.equal(magApp(noorId, "fotos"), true); await zet(timId, { punt: "app-fotos", mag: true }); assert.equal(magApp(timId, "fotos"), true); await wis(timId);
  ok(await call("DELETE", `/api/groepen/${kassa}`, { confirm: "Kassa" })); assert.equal(heeftRecht(timId, "kosten"), false); assert.equal(db.prepare("SELECT COUNT(*) FROM rollen WHERE user_id = ?").pluck().get(kassa), 0);
  ok(await call("DELETE", `/api/groepen/${winkel}`, { confirm: "De winkel" })); assert.equal(magApp(sanneId, "fotos"), true); assert.equal(db.prepare("SELECT COUNT(*) FROM rechten").pluck().get(), 0);
});

test("voor iedereen iets uitzetten, en één persoon mag het toch", async () => {
  let x = await zet("iedereen", { punt: "app-notities", mag: false }); assert.deepEqual([punt(x, "app-notities").door, x.punten.some((p: any) => p.soort === "beheer" || p.id === "apps-overig")], ["iedereen", false]);
  ok(await call("GET", "/api/notities", undefined, sanne), 403); ok(await call("GET", "/api/notities")); await zet(sanneId, { punt: "app-notities", mag: true }); ok(await call("GET", "/api/notities", undefined, sanne)); ok(await call("GET", "/api/notities", undefined, tim), 403);
  await zet("iedereen", { punt: "app-notities", mag: true }); await wis(sanneId);
  // Koppelen en delen lopen via Regels: hetzelfde slot, op twee plekken te zien.
  x = await zet("iedereen", { punt: "koppelen", mag: false }); assert.equal(magKoppelen(timId), false); assert.equal(ok(await call("GET", "/api/beleid")).instellingen.find((i: any) => i.id === "koppelen").cloud.waarde, false);
  ok(await call("POST", "/api/sleutels", { naam: "Robot", rechten: ["calendar:read"], password: "Tim-password" }, tim), 403); await zet(timId, { punt: "koppelen", mag: true }); assert.equal(magKoppelen(timId), true); assert.equal(magKoppelen(sanneId), false);
  await zet("iedereen", { punt: "koppelen", mag: true }); await wis(timId); assert.equal(magKoppelen(sanneId), true); await zet("iedereen", { punt: "recht-kosten", mag: true }, 400); await zet("iedereen", { rol: "betaler" }, 400); await zet("iedereen", { wis: true }, 400);
});

test("eigen programma's en mail naar buiten", async () => {
  const nieuw = (label: string) => call("POST", "/api/security/credentials", { label, scopes: ["caldav", "carddav"], password: "Sanne-password" }, sanne), { password } = ok(await nieuw("Laptop"));
  const base = await app.listen({ port: 0, host: "127.0.0.1" }), agenda = `/dav/calendars/${sanneId}/`, dav = async (pad: string) => (await fetch(base + pad, { method: "PROPFIND", headers: { authorization: `Basic ${Buffer.from(`sanne@rechten.test:${password}`).toString("base64")}`, depth: "0" } })).status;
  assert.equal(await dav(agenda), 207);
  await zet(sanneId, { punt: "eigen-programmas", mag: false }); assert.notEqual(await dav(agenda), 207); assert.match(ok(await nieuw("Nog een"), 403).error, /eigen programma/);
  await zet(sanneId, { punt: "eigen-programmas", mag: true }); assert.equal(await dav(agenda), 207, "het oude wachtwoord werkt weer"); await zet(sanneId, { punt: "app-agenda", mag: false }); assert.notEqual(await dav(agenda), 207); await wis(sanneId);
  await zet(sanneId, { punt: "mail-buiten", mag: false }); const mail = (to: string) => call("POST", "/api/mail/send", { to, subject: "Hoi", text: "Dag" }, sanne);
  assert.match(ok(await mail("iemand@buiten.example"), 403).error, /alleen mailen met mensen in deze cloud/); const binnen = await mail("tim@rechten.test"); assert.ok(binnen.statusCode < 300, binnen.body); await wis(sanneId);
});

test("een oudere server kent nieuwe rollen en rechten niet: dan kan het nog even niet", async () => {
  const was = runtime.featureMissing; (runtime as any).featureMissing = (f: string) => f === "rechten-v1";
  try { await zet(sanneId, { punt: "app-mail", mag: false }, 409); ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "werkvloer" }), 409); ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "betaler" })); } finally { (runtime as any).featureMissing = was; }
  await wis(sanneId);
});

test("wat jij mag, het overzicht voor Compliance, en na het verwijderen blijft er niets over", async () => {
  await zet(noorId, { rol: "werkvloer" }); const x = ok(await call("GET", "/api/rechten/mij", undefined, noor)); assert.equal(x.rol.naam, "Werkvloer"); assert.equal(punt(x, "app-mail").mag, false); assert.ok(!x.punten.some((p: any) => p.soort === "beheer"));
  assert.equal(ok(await call("GET", "/api/rechten/mij", undefined, noor, { "accept-language": "en" })).rol.naam.length > 0, true); const r = rechtenVan(noorId); assert.deepEqual([r.naam, r.rol.id, r.eigenaar, r.punten.find((p) => p.id === "app-mail")!.door], ["Noor", "werkvloer", false, "rol"]);
  await zet(noorId, { punt: "app-mail", mag: true }); ok(await call("DELETE", `/api/users/${noorId}`, { confirm: "noor@rechten.test" }));
  for (const t of ["rollen", "rechten"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(noorId), 0, t);
});
