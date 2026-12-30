/** Team: akkoord op een bestand, mededelingen, verlof, lijstjes, en wat een collega juist niet ziet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "team-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { werkdagen } = await import("../src/team/afwezig.js");
const { draagOver } = await import("../src/vertrek/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", tim = "", eva = "", sanneId = 0, timId = 0, evaId = 0, groep = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const doe = async (method: string, url: string, body?: unknown, token = owner, code = 200) => ok(await call(method, `/api/team${url}`, body, token), code);
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const upload = async (naam: string, tekst: string, token = owner, extra = "") => {
  const grens = "g7", payload = Buffer.from(`--${grens}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: text/plain\r\n\r\n${tekst}\r\n--${grens}--\r\n`);
  const r = await app.inject({ method: "POST", url: `/api/bestanden/upload${extra}`, payload, headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${grens}` } });
  assert.ok(r.statusCode < 300, r.body); return db.prepare("SELECT id, sha256 FROM files WHERE name = ? ORDER BY id DESC LIMIT 1").get(naam) as { id: number; sha256: string };
};
const meldingen = (wie: number, soort: string) => db.prepare("SELECT titel, tekst FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").all(wie, soort) as { titel: string; tekst: string }[];

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [evaId, eva] = await add("Eva");
  // Een groep met Sanne als beheerder en Tim als lid; het scherm daarvoor komt van een ander onderdeel.
  groep = Number(db.prepare("INSERT INTO users (localpart,name,status,session_gen,created,updated) VALUES (NULL,'Verkoop','active',0,1,1)").run().lastInsertRowid);
  const vul = (tabel: string, rij: Record<string, unknown>) => {
    const k = (db.pragma(`table_info(${tabel})`) as { name: string; notnull: number; dflt_value: unknown; type: string }[]).filter((c) => c.name in rij || (c.notnull && c.dflt_value === null));
    db.prepare(`INSERT INTO ${tabel} (${k.map((c) => c.name)}) VALUES (${k.map(() => "?")})`).run(...k.map((c) => rij[c.name] ?? (c.type === "TEXT" ? "" : 0)));
  };
  vul("postvakken", { user_id: groep }); vul("groepen", { user_id: groep, soort: "team" });
  vul("groep_leden", { groep_id: groep, user_id: sanneId, beheer: 1 }); vul("groep_leden", { groep_id: groep, user_id: timId, beheer: 0 });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("hoort bij een bedrijf, en staat anders uit", async () => {
  await doe("GET", "", undefined, owner, 404);
  const soorten = async () => ok(await call("GET", "/api/meldingen/instellingen")).soorten.filter((s: any) => s.onderdeel === "team").length;
  assert.equal(await soorten(), 0);
  ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" }));
  const r = await doe("GET", ""); assert.equal(r.mensen.length, 4); assert.equal(r.leidt, true); assert.ok(await soorten() >= 5);
  const t = await doe("GET", "", undefined, tim); assert.deepEqual([t.leidt, t.eigenaar, t.groepen.length], [false, false, 1]);
});

test("akkoord vragen: over welke versie het ging, en opnieuw na een wijziging", async () => {
  const f = await upload("offerte.txt", "prijs 100");
  await doe("POST", "/akkoord", { bestand: f.id, wie: [1] }, owner, 400); await doe("POST", "/akkoord", { bestand: f.id, wie: [sanneId] }, tim, 404);
  await doe("POST", "/akkoord", { bestand: f.id, wie: [groep] }, owner, 400);
  const { id } = await doe("POST", "/akkoord", { bestand: f.id, wie: [sanneId, timId], vraag: "Zo versturen?" });
  assert.deepEqual(meldingen(sanneId, "team.akkoord").map((m) => m.tekst), ["offerte.txt"]);
  assert.equal((await doe("GET", "", undefined, sanne)).open.akkoord, 1);
  const v = (await doe("GET", "/akkoord", undefined, sanne)).items[0]; assert.equal(v.bestand.versie, f.sha256); assert.equal(v.vraag, "Zo versturen?");
  ok(await call("GET", `/api/bestanden/${f.id}`, undefined, sanne)); await doe("POST", `/akkoord/${id}/antwoord`, { goed: true, versie: f.sha256 }, eva, 404);
  assert.equal((await call("GET", `/api/bestanden/${f.id}`, undefined, eva)).statusCode, 404);
  await doe("POST", `/akkoord/${id}/antwoord`, { goed: true, versie: "iets-anders" }, sanne, 409);
  await doe("POST", `/akkoord/${id}/antwoord`, { goed: false, versie: f.sha256 }, tim, 400);
  await doe("POST", `/akkoord/${id}/antwoord`, { goed: true, versie: f.sha256 }, sanne); await doe("POST", `/akkoord/${id}/antwoord`, { goed: false, versie: f.sha256, reden: "Te duur" }, tim);
  await doe("POST", `/akkoord/${id}/antwoord`, { goed: false, versie: f.sha256, reden: "Toch niet" }, sanne, 409);
  let d = (await doe("GET", "/akkoord?voor=door")).items[0]; assert.deepEqual(d.wie.map((w: any) => [w.antwoord, w.reden, w.oud]), [[true, "", false], [false, "Te duur", false]]);
  const { addFile } = await import("../src/bestanden/store.js"); const nieuw = path.join(tmp, "nieuw"); fs.writeFileSync(nieuw, "prijs 90");
  const sha = (await import("node:crypto")).createHash("sha256").update("prijs 90").digest("hex"); addFile(nieuw, { owner: 1, parent: null, name: "offerte.txt", size: 8, sha256: sha }, true);
  d = (await doe("GET", "/akkoord?voor=door")).items[0]; assert.deepEqual(d.wie.map((w: any) => w.oud), [true, true]); assert.equal(d.bestand.versie, sha);
  d = await doe("POST", `/akkoord/${id}/antwoord`, { goed: true, versie: sha }, tim); assert.deepEqual(d.wie.map((w: any) => [w.antwoord, w.oud]), [[true, true], [true, false]]);
  await doe("DELETE", `/akkoord/${id}`, undefined, sanne, 404); await doe("DELETE", `/akkoord/${id}`); assert.equal((await doe("GET", "/akkoord", undefined, sanne)).items.length, 0);
  // Een bestand van een ander kun je wel laten goedkeuren, maar niet verder delen.
  await doe("POST", "/akkoord", { bestand: f.id, wie: [timId] }, sanne); await doe("POST", "/akkoord", { bestand: f.id, wie: [evaId] }, sanne, 400);
});

test("mededelingen: alleen wie iets leidt schrijft, en de schrijver ziet wie nog niet las", async () => {
  await doe("POST", "/mededelingen", { titel: "Hoi" }, sanne, 403); await doe("POST", "/mededelingen", { titel: "Hoi", groep }, tim, 403);
  const alle = (await doe("POST", "/mededelingen", { titel: "Nieuwe openingstijden", tekst: "Vanaf maandag", bevestig: true })).id, verkoop = (await doe("POST", "/mededelingen", { titel: "Overleg", groep }, sanne)).id;
  assert.deepEqual((await doe("GET", "/mededelingen", undefined, eva)).items.map((m: any) => [m.id, m.gelezen, m.nogNiet]), [[alle, false, undefined]]);
  await doe("POST", `/mededelingen/${verkoop}/gelezen`, {}, eva, 404); await doe("POST", `/mededelingen/${alle}/gelezen`, {}, eva); await doe("POST", `/mededelingen/${alle}/gelezen`, {}, eva);
  assert.equal((await doe("GET", "", undefined, eva)).open.mededelingen, 0); assert.equal((await doe("GET", "", undefined, tim)).open.mededelingen, 2);
  const m = (await doe("GET", "/mededelingen")).items.find((x: any) => x.id === alle); assert.deepEqual([m.aantal, m.gelezenDoor, m.nogNiet], [3, 1, ["Sanne", "Tim"]]);
  assert.deepEqual(await doe("POST", `/mededelingen/${alle}/herinner`, {}), { aantal: 2 }); await doe("POST", `/mededelingen/${alle}/herinner`, {}, owner, 429); await doe("POST", `/mededelingen/${alle}/herinner`, {}, tim, 404);
  assert.deepEqual([meldingen(timId, "team.mededeling").length, meldingen(evaId, "team.mededeling").length], [3, 1]);
  await doe("DELETE", `/mededelingen/${alle}`, undefined, sanne, 404); await doe("DELETE", `/mededelingen/${alle}`);
});

test("dagen dat het bedrijf dicht is, gaan niet van je verlof af", async () => {
  const vrij = (jaar = 2027, token = tim) => doe("GET", `/vrij?jaar=${jaar}`, undefined, token), dagen = (van: string, tot: string, half = 0) => werkdagen({ van, tot, half }, 2027);
  assert.deepEqual((await vrij()).feest.filter((f: any) => !f.vrij).map((f: any) => f.naam), ["Goede Vrijdag", "Bevrijdingsdag"]);
  assert.deepEqual([dagen("2027-03-22", "2027-04-02"), dagen("2027-05-06", "2027-05-06", 1), dagen("2027-12-20", "2027-12-31")], [9, 0, 10]); // tweede paasdag; Hemelvaart; kerst 2027 valt in het weekend
  const zet = (body: object, token = owner, code = 200) => doe("PUT", "/vrij", { jaar: 2027, niet: [], eigen: [], ...body }, token, code);
  await zet({}, sanne, 403); await zet({ eigen: [{ dag: "2026-12-31", naam: "x" }] }, owner, 400); await zet({ eigen: [{ dag: "2027-02-30", naam: "x" }] }, owner, 400);
  assert.deepEqual((await zet({ eigen: [{ dag: "2027-05-07", naam: " Brugdag " }] })).eigen, [{ dag: "2027-05-07", naam: "Brugdag" }]); assert.equal(dagen("2027-05-03", "2027-05-07"), 2, "ook Bevrijdingsdag is nu vrij");
  assert.deepEqual((await vrij(2028)).eigen, []); await doe("PUT", "/vrij", { jaar: 2028, niet: ["Goede Vrijdag", "Bevrijdingsdag"], eigen: [] }); assert.equal((await vrij()).eigen.length, 1, "een ander jaar blijft staan");
  await doe("PUT", "/vrij", { jaar: 2027, niet: ["Goede Vrijdag", "Bevrijdingsdag"], eigen: [] });
});

test("verlof: wie beslist, wat het tegoed doet, en wat collega's zien", async () => {
  assert.equal(werkdagen({ van: "2026-12-28", tot: "2027-01-05", half: 0 }, 2026), 4); assert.equal(werkdagen({ van: "2026-12-28", tot: "2027-01-05", half: 0 }, 2027), 2, "Nieuwjaarsdag telt niet mee");
  await doe("PUT", "/verlof/tegoed", { wie: timId, jaar: 2027, dagen: 25 }, tim, 403); await doe("PUT", "/verlof/tegoed", { wie: timId, jaar: 2027, dagen: 25 }, sanne); await doe("PUT", "/verlof/tegoed", { wie: evaId, jaar: 2027, dagen: 25 }, sanne, 403);
  const vraag = (van: string, tot: string, token: string, extra = {}, code = 200) => doe("POST", "/verlof", { soort: "verlof", van, tot, ...extra }, token, code);
  await vraag("2027-01-12", "2027-01-11", tim, {}, 400); await vraag("2027-02-30", "2027-03-01", tim, {}, 400); await vraag("2027-01-11", "2027-01-12", tim, { half: true }, 400);
  const a = await vraag("2027-01-11", "2027-01-15", tim, { notitie: "Naar oma" }); assert.deepEqual([a.stand, a.dagen], ["gevraagd", 5]); await vraag("2027-01-15", "2027-01-16", tim, {}, 409);
  // Sanne beheert de groep van Tim; de aanvraag gaat naar haar en niet naar de eigenaar. Eva zit in geen groep.
  assert.deepEqual([meldingen(sanneId, "team.verlofvraag").length, meldingen(1, "team.verlofvraag").length], [1, 0]);
  const e = await vraag("2027-01-13", "2027-01-13", eva, { half: true }); assert.equal(e.dagen, 0.5); assert.equal(meldingen(1, "team.verlofvraag").length, 1);
  await doe("POST", `/verlof/${a.id}/besluit`, { goed: true }, tim, 404); await doe("POST", `/verlof/${a.id}/besluit`, { goed: true }, eva, 404); await doe("POST", `/verlof/${e.id}/besluit`, { goed: true }, sanne, 404);
  await doe("POST", `/verlof/${e.id}/besluit`, { goed: true }); const rij = (await doe("GET", "/verlof?jaar=2027", undefined, sanne)).beslissen; assert.deepEqual([rij[0].notitie, rij[0].ook], ["Naar oma", ["Eva"]]);
  await doe("POST", `/verlof/${a.id}/besluit`, { goed: true }, sanne); await doe("POST", `/verlof/${a.id}/besluit`, { goed: false }, owner, 409);
  assert.deepEqual((await doe("GET", "/verlof?jaar=2027", undefined, tim)).tegoed, { jaar: 2027, recht: 25, op: 5, gevraagd: 0 });
  // Ziek: meteen goed, zonder reden, en voor een collega alleen "er niet".
  const z = await doe("POST", "/verlof", { soort: "ziek", van: "2027-01-12", tot: "2027-01-14", notitie: "Griep" }, eva); assert.deepEqual([z.stand, z.notitie], ["goed", ""]);
  const zie = async (token: string) => (await doe("GET", "/afwezig?van=2027-01-11&tot=2027-01-15", undefined, token)).items.map((x: any) => [x.wie.naam, x.soort]);
  assert.deepEqual(await zie(tim), [["Tim", "verlof"], ["Eva", undefined], ["Eva", undefined]]); assert.deepEqual((await zie(owner)).map((x: any) => x[1]), ["verlof", "ziek", "verlof"]);
  assert.equal((await doe("PATCH", `/verlof/${z.id}`, { tot: "2027-01-12" }, eva)).tot, "2027-01-12"); await doe("PATCH", `/verlof/${z.id}`, { tot: "2027-01-12" }, owner, 404);
  assert.equal((await doe("POST", "/verlof", { soort: "verlof", van: "2027-03-01", tot: "2027-03-01" })).stand, "goed");
  // Wie vrij heeft, wordt niet ingepland, ook al laat hij zijn agenda niet zien.
  const van = Date.UTC(2027, 0, 10, 23), m = ok(await call("GET", `/api/agenda/samen/momenten?mensen=${timId}&van=${van}&tot=${van + 9 * 864e5}&duur=60`));
  assert.equal(new Date(m.momenten[0].start).toISOString().slice(0, 10), "2027-01-18"); assert.equal(m.onbekend.length, 1);
  await doe("DELETE", `/verlof/${a.id}`, undefined, sanne, 404); await doe("DELETE", `/verlof/${a.id}`, undefined, tim); assert.match(meldingen(sanneId, "team.verlofvraag").at(-1)!.titel, /trekt verlof in/);
});

test("in dienst: een gedeelde takenlijst met datums, op naam van wie helpt", async () => {
  const VOLGEND = new Date().getUTCFullYear() + 1; // altijd nog te komen: er is dan niets te laat
  await doe("POST", "/lijstjes", { soort: "in", naam: "Bo", dag: `${VOLGEND}-02-01` }, tim, 403); await doe("PUT", "/lijstjes", { in: [{ titel: "Koffie", dagen: 0 }] }, sanne, 403);
  const r = await doe("POST", "/lijstjes", { soort: "in", naam: "Bo", dag: `${VOLGEND}-02-01`, met: [sanneId] }); assert.ok(r.aantal > 5);
  const t = ok(await call("GET", `/api/taken?lijst=${r.lijst}`, undefined, sanne)); assert.equal(t.totaal, r.aantal); assert.equal(t.items[0].datum, `${VOLGEND}-01-25`); assert.ok(t.items.every((x: any) => x.voor.id === sanneId));
  assert.equal(ok(await call("GET", "/api/taken/lijsten", undefined, sanne)).find((l: any) => l.id === r.lijst).naam, "In dienst: Bo");
  assert.deepEqual((await doe("GET", "")).mensen.find((m: any) => m.id === sanneId).taken, { open: r.aantal, laat: 0 }); assert.equal((await doe("GET", "", undefined, tim)).mensen.find((m: any) => m.id === sanneId).taken, null);
  await doe("PUT", "/lijstjes", { in: [{ titel: "Koffie", dagen: 0 }] }); assert.equal((await doe("POST", "/lijstjes", { soort: "in", naam: "Al", dag: `${VOLGEND}-02-01` })).aantal, 1);
  assert.equal((await doe("PUT", "/lijstjes", { standaard: true })).in.length, r.aantal);
});

test("weg uit de cloud: verlof verdwijnt, een mededeling kan mee naar een ander", async () => {
  const m = (await doe("POST", "/mededelingen", { titel: "Blijft", groep }, sanne)).id;
  db.transaction(() => draagOver(sanneId, 1))(); assert.equal(db.prepare("SELECT user_id FROM mededelingen WHERE id = ?").pluck().get(m), 1);
  await doe("POST", "/verlof", { soort: "ziek", van: "2027-05-03", tot: "2027-05-03" }, eva); ok(await call("DELETE", `/api/users/${evaId}`, { confirm: "eva" }));
  for (const t of ["afwezig", "verlof_recht", "akkoord_wie", "mededeling_gelezen"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(evaId), 0, t);
});
