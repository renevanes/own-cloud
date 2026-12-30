/** Vereniging: een functie in het bestuur overdragen, ook als de voorganger niet meer kan helpen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vereniging-over-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "club.test", MAIL_FROM: "rene@club.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { plusDagen } = await import("../src/vereniging/basis.js");
const { deelMetGroep, delingenVan } = await import("../src/groepen/delen.js");
const { isGroepslid } = await import("../src/groepen/index.js");
const { wachtOpBestuur } = await import("../src/vereniging/overdracht.js");
const { createFolder } = await import("../src/bestanden/store.js");
const { runtime } = await import("../src/cluster/runtime.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", v = 0, f: any[] = []; const wie: Record<string, { id: number; token: string }> = {};
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (naam: string, method: string, url: string, body?: unknown, code = 200) => ok(await call(method, `/api/vereniging${url}`, body, naam === "baas" ? baas : wie[naam].token), code);
const bestuur = async () => (await doe("Sanne", "GET", `/bestuur?v=${v}`)).functies as any[], wissel = (id: number, naam: string, code = 200) => doe(naam, "GET", `/overdracht/${id}`, undefined, code), punt = (o: any, id: string) => o.punten.find((p: any) => p.id === id);
const nu = dagHier(), geef = (user: number, soort: "file" | "calendar" | "tasklist" | "note" | "album", id: number) => deelMetGroep({ groep_id: v, kind: soort, resource_id: id, owner_id: user, role: "write" }), rij = (sql: string, ...w: unknown[]) => Number(db.prepare(sql).run(...w).lastInsertRowid);
const vanGroep = (soort: string) => delingenVan({ groep: v, owner: v }).filter((d) => d.kind === soort).map((d) => d.resource_id);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken();
  for (const naam of ["Sanne", "Tim", "Eva", "Bo"]) { const id = ok(await call("POST", "/api/users", { name: naam, localpart: naam.toLowerCase(), password: `${naam}-wachtwoord-1`, invite: false })).user.id as number; wie[naam] = { id, token: ok(await call("POST", "/api/login", { user: naam.toLowerCase(), password: `${naam}-wachtwoord-1` })).token }; }
  ok(await call("PUT", "/api/gebruik", { soort: "vereniging" })); v = (await doe("baas", "POST", "", { naam: "Tennisclub De Bal", bestuur: [{ wie: wie.Sanne.id, functie: 1 }, { wie: wie.Tim.id, functie: 2 }] })).id; f = await bestuur();
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const functie = (naam: string) => f.find((x) => x.naam === naam), zit = async (naam: string) => (await bestuur()).find((x) => x.naam === naam).wie as any[];

test("samen inwerken: allebei erbij, de lijst vult zichzelf, en na het afronden kan de vorige er niet meer bij", async () => {
  const pm = functie("Penningmeester"), oud = pm.wie[0], w = { v, functie: pm.id, naar: wie.Eva.id, van: oud.id, dag: plusDagen(nu, 14) };
  await doe("Tim", "POST", "/overdracht", w, 403); await doe("Bo", "POST", "/overdracht", w, 404); await doe("Sanne", "POST", "/overdracht", { ...w, naar: wie.Tim.id }, 400); await doe("Sanne", "POST", "/overdracht", { ...w, dag: plusDagen(nu, -1) }, 400);
  await doe("Sanne", "POST", "/overdracht", { ...w, functie: functie("Voorzitter").id }, 404); const { id } = await doe("Sanne", "POST", "/overdracht", w); await doe("Sanne", "POST", "/overdracht", w, 409);
  // Eva ziet meteen wat bij de functie hoort, en Tim nog steeds.
  for (const n of ["Eva", "Tim"]) assert.ok((await doe(n, "GET", "")).deze.mag.includes("geld"), n); assert.deepEqual((await zit("Penningmeester")).map((t) => [t.naam, t.wissel]), [["Tim", id], ["Eva", id]]); assert.equal((await zit("Penningmeester"))[0].tot, w.dag);
  await wissel(id, "Bo", 404); let o = await wissel(id, "Eva"); assert.deepEqual([o.rol, o.afronden, o.van.naam, o.naar.naam], ["nieuw", false, "Tim", "Eva"]); assert.equal((await wissel(id, "Tim")).afronden, true); assert.deepEqual((await wissel(id, "Sanne")).rol, "regelt");

  // Wat de cloud zelf kan zien: de rekening en de incasso. Met de hand: bank, KVK en de rest.
  assert.deepEqual([punt(o, "rekening").af, punt(o, "rekening").mist], [false, ["iban"]]); await doe("Tim", "PATCH", "", { v, gegevens: { iban: "NL91ABNA0417164300" } }); assert.equal(punt(await wissel(id, "Eva"), "rekening").af, true);
  await doe("Eva", "PATCH", `/overdracht/${id}`, { punt: "kvk", stand: "gedaan" }); await doe("Tim", "PATCH", `/overdracht/${id}`, { punt: "kas", stand: "nvt" }); await doe("Tim", "PATCH", `/overdracht/${id}`, { punt: "rekening", stand: "gedaan" }, 400); assert.equal(punt(o, "tips").af, false); await doe("Tim", "PUT", "/zo", { v, functie: pm.id, tekst: "Bel de bank op maandag. " });
  o = await wissel(id, "Eva"); assert.deepEqual([punt(o, "kvk").vink.wie, punt(o, "kas").vink.nvt, punt(o, "tips").af], ["Eva", true, true]); await doe("Eva", "PATCH", `/overdracht/${id}`, { punt: "kvk", stand: "open" }); assert.equal(punt(await wissel(id, "Eva"), "kvk").af, false);
  db.prepare("INSERT INTO vereniging_bankregels (groep_id, id, dag, bedrag, naam, iban, tekst, stand, gemaakt) VALUES (?, 'x', ?, 100, 'A', '', '', 'open', 1)").run(v, nu); o = await wissel(id, "Eva"); assert.deepEqual([punt(o, "uitzoeken").af, punt(o, "uitzoeken").n, punt(o, "afschrift").dag], [false, 1, nu]);
  o = await wissel(id, "Sanne"); assert.deepEqual([punt(o, "uitzoeken").af, punt(o, "uitzoeken").n, o.feiten.laat, o.feiten.leden], [false, undefined, undefined, 0], "de secretaris regelt de wissel, maar ziet geen geld"); assert.equal((await wissel(id, "baas")).feiten.leden, undefined);

  // Wat Tim van zichzelf met het bestuur deelt, blijft als kopie: map, agenda, takenlijst en notitie.
  const map = createFolder(wie.Tim.id, null, "Begroting"); createFolder(wie.Tim.id, map.id, "2026"); const ag = rij("INSERT INTO calendars (name, color, user_id) VALUES ('Kas', '#123456', ?)", wie.Tim.id), lijst = rij("INSERT INTO task_lists (user_id, name, created) VALUES (?, 'Elk jaar', 1)", wie.Tim.id);
  for (const uid of ["a", "a#5"]) db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, updated, user_id) VALUES (?,?,'Kascontrole',1,2,1,?)").run(uid, ag, wie.Tim.id); db.prepare("INSERT INTO tasks (user_id, list_id, title, tz, created, updated) VALUES (?,?,'Subsidie aanvragen','Europe/Amsterdam',1,1)").run(wie.Tim.id, lijst);
  geef(wie.Tim.id, "file", map.id); geef(wie.Tim.id, "calendar", ag); geef(wie.Tim.id, "tasklist", lijst); geef(wie.Tim.id, "note", rij("INSERT INTO user_notes (user_id, title, body, created, updated) VALUES (?, 'Codes van de kluis', 'x', 1, 1)", wie.Tim.id));
  assert.deepEqual([punt(await wissel(id, "Eva"), "spullen").dingen.length, punt(await wissel(id, "Eva"), "spullen").af], [4, true]); const album = rij("INSERT INTO albums (name, user_id) VALUES ('Feest', ?)", wie.Tim.id); geef(wie.Tim.id, "album", album); assert.equal(punt(await wissel(id, "Eva"), "spullen").af, false, "een album zet hij zelf over");

  assert.deepEqual([wachtOpBestuur(wie.Eva.id).map((d) => d.id), wachtOpBestuur(wie.Tim.id).map((d) => d.id), wachtOpBestuur(wie.Sanne.id).length, wachtOpBestuur(wie.Sanne.id, plusDagen(nu, 15)).map((d) => d.id)], [["mij:overnemen"], ["mij:overdragen"], 0, ["mij:wisselen"]]);
  assert.ok(ok(await call("GET", "/api/doen", undefined, wie.Eva.token)).items.some((d: any) => d.naar === `deel/vereniging/overdracht/${id}`));
  await doe("Eva", "POST", `/overdracht/${id}/klaar`, {}, 403); await doe("Sanne", "POST", `/overdracht/${id}/klaar`, {}); await doe("Sanne", "POST", `/overdracht/${id}/klaar`, {}, 409);
  assert.equal((await doe("Tim", "GET", "")).deze, null, "Tim zit niet meer in het bestuur"); await wissel(id, "Tim", 404); assert.equal(isGroepslid(v, wie.Tim.id), false); assert.deepEqual((await zit("Penningmeester")).map((t) => t.naam), ["Eva"]);
  const naamVan = (t: string, soort: string) => vanGroep(soort).map((x) => db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(x) as any), agenda = naamVan("calendars", "calendar").find((c) => c.name === "Kas"), hoofd = vanGroep("file")[0], kopie = db.prepare("SELECT * FROM files WHERE parent_id = ? AND name = 'Begroting'").get(hoofd) as any;
  assert.equal(kopie.user_id, v); assert.equal((db.prepare("SELECT name FROM files WHERE parent_id = ?").pluck().get(kopie.id)), "2026"); assert.deepEqual(db.prepare("SELECT uid FROM events WHERE calendar_id = ? ORDER BY uid").pluck().all(agenda.id), [`bestuur-${agenda.id}-a`, `bestuur-${agenda.id}-a#5`]);
  assert.equal(db.prepare("SELECT title FROM tasks WHERE list_id = ? AND user_id = ?").pluck().get(naamVan("task_lists", "tasklist")[0].id, v), "Subsidie aanvragen"); assert.equal(naamVan("user_notes", "note")[0].title, "Codes van de kluis"); assert.deepEqual(delingenVan({ groep: v, owner: wie.Tim.id }), []);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE calendar_id = ?").pluck().get(ag), 2, "Tim houdt zijn eigen agenda"); const mijn = ok(await call("GET", "/api/calendars", undefined, wie.Eva.token)); assert.ok(JSON.stringify(mijn).includes('"Kas"'), "Eva ziet de kopie");
  assert.ok((await doe("Sanne", "GET", `/bestuur?v=${v}`)).logboek.some((r: any) => r.wat === "overgedragen" && r.gegevens.naar === "Eva")); o = await wissel(id, "Eva"); assert.deepEqual([o.stand, o.punten], ["klaar", []]);
  // Wat Tim opschreef blijft bij de functie, ook nu hij weg is. De eigenaar van de cloud zonder functie leest het niet.
  const zo = await doe("Eva", "GET", `/zo?v=${v}`); assert.deepEqual([zo.functie.naam, zo.eigen, zo.tip.tekst, zo.tip.wie, zo.lijst.length], ["Penningmeester", true, "Bel de bank op maandag.", "Tim", 1]); assert.equal((await doe("Sanne", "GET", `/zo?v=${v}`)).functie.naam, "Secretaris"); assert.equal((await doe("Sanne", "GET", `/zo?v=${v}&functie=${pm.id}`)).tip.wie, "Tim");
  await doe("baas", "GET", `/zo?v=${v}&functie=${pm.id}`, undefined, 404); await doe("baas", "PUT", "/zo", { v, functie: pm.id, tekst: "x" }, 403); await doe("Eva", "PUT", "/zo", { v, functie: functie("Secretaris").id, tekst: "x" }, 403);
});

test("de vorige kan niet meer helpen: hij stopt meteen, en de opvolger rondt zelf af", async () => {
  const oud = (await zit("Penningmeester"))[0], kas = rij("INSERT INTO calendars (name, color, user_id) VALUES ('Van Eva', '#123456', ?)", wie.Eva.id); geef(wie.Eva.id, "calendar", kas);
  const { id } = await doe("Sanne", "POST", "/overdracht", { v, functie: functie("Penningmeester").id, naar: wie.Bo.id, van: oud.id, meteen: true, tot: plusDagen(nu, 1000) }); assert.equal((await doe("Eva", "GET", "")).deze, null);
  assert.ok(vanGroep("calendar").some((x) => db.prepare("SELECT 1 FROM calendars WHERE id = ? AND name = 'Van Eva'").get(x))); const o = await wissel(id, "Bo"); assert.deepEqual([o.afronden, o.terug, !!o.van.einde, o.dag], [true, false, true, nu]); assert.equal(punt(o, "spullen"), undefined);
  await doe("Sanne", "POST", `/overdracht/${id}/terug`, {}, 409); await doe("Bo", "POST", `/overdracht/${id}/klaar`, {}); assert.deepEqual((await zit("Penningmeester")).map((t) => [t.naam, t.wissel]), [["Bo", null]]);
  // Ook als iemand al eerder stopte zonder opvolger begint de nieuwe met de lijst.
  await doe("Bo", "POST", `/bestuur/${(await zit("Penningmeester"))[0].id}/stop`, { uit: true }); const eerder = (await doe("Sanne", "GET", `/bestuur?v=${v}`)).eerder.find((t: any) => t.functie === functie("Penningmeester").id); assert.equal(eerder.naam, "Bo");
  const twee = await doe("Sanne", "POST", "/overdracht", { v, functie: functie("Penningmeester").id, naar: wie.Tim.id, van: eerder.id }); assert.equal((await wissel(twee.id, "Tim")).afronden, true); await doe("Tim", "POST", `/overdracht/${twee.id}/klaar`, {});
});

test("het gaat toch niet door, iemand treedt af zonder opvolger, en een server die nog moet bijwerken", async () => {
  const [oud] = await zit("Penningmeester"), w = { v, functie: functie("Penningmeester").id, naar: wie.Eva.id, van: oud.id }, { id } = await doe("Sanne", "POST", "/overdracht", w);
  await doe("Tim", "POST", `/overdracht/${id}/terug`, {}, 403); await doe("Sanne", "POST", `/overdracht/${id}/terug`, {}); assert.deepEqual((await zit("Penningmeester")).map((t) => t.naam), ["Tim"]); assert.equal(isGroepslid(v, wie.Eva.id), false, "zij kwam er alleen hierdoor in");
  await doe("Sanne", "PATCH", `/bestuur/${oud.id}`, { tot: plusDagen(nu, 40) }); assert.deepEqual(wachtOpBestuur(wie.Sanne.id), []); await doe("Sanne", "PATCH", `/bestuur/${oud.id}`, { tot: plusDagen(nu, 20) }); assert.deepEqual(wachtOpBestuur(wie.Sanne.id).map((d) => [d.id, d.uitleg]), [["mij:opvolger", "Tim treedt af."]]);
  assert.deepEqual((await doe("Sanne", "GET", "")).deze.aftredend.map((t: any) => [t.functie, t.naam]), [["Penningmeester", "Tim"]]); assert.deepEqual(wachtOpBestuur(1), [], "de eigenaar alleen als niemand het bestuur regelt");
  const echt = runtime.featureMissing; try { (runtime as any).featureMissing = (x: string) => x === "vereniging-overdracht-v1"; await doe("Sanne", "POST", "/overdracht", w, 503); } finally { (runtime as any).featureMissing = echt; }
});
