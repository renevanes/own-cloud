/** Takenlijsten en notities delen: wie wat ziet en mag, van wie een taak is, en wat er gebeurt als het delen stopt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lijstjes-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { drainReminders, purgeTaken } = await import("../src/taken/store.js");

const DAY = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", tim = "", sanneId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const deel = async (kind: string, resourceId: number, role: string) => {
  const id = ok(await call("POST", "/api/sharing", { kind, resourceId, member: "sanne", role })).id as string;
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, sanne)); return id;
};
const titels = async (query: string, token = sanne) => ok(await call("GET", `/api/taken${query}`, undefined, token)).items.map((t: any) => t.titel).sort();
const stand = async (deel: string, token: string) => ok(await call("GET", "/api/stand", undefined, token))[deel] as string;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [, tim] = await add("Tim");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een gedeelde takenlijst: eerst aannemen, dan alleen kijken of samen wijzigen", async () => {
  const lijst = ok(await call("POST", "/api/taken/lijsten", { naam: "Boodschappen" })).id as number;
  const melk = ok(await call("POST", "/api/taken", { titel: "Melk", lijst, datum: "2027-01-05" })); ok(await call("POST", "/api/taken", { titel: "Geheim" }));
  assert.equal((await call("POST", "/api/sharing", { kind: "tasklist", resourceId: lijst, member: "tim", role: "write" }, sanne)).statusCode, 403, "alleen de eigenaar deelt");
  const uitnodiging = ok(await call("POST", "/api/sharing", { kind: "tasklist", resourceId: lijst, member: "sanne", role: "read" })).id;
  assert.equal((await call("GET", `/api/taken?lijst=${lijst}`, undefined, sanne)).statusCode, 404, "nog niet aangenomen");
  assert.equal(ok(await call("GET", "/api/sharing", undefined, sanne))[0].name, "Boodschappen");
  ok(await call("POST", `/api/sharing/${uitnodiging}/respond`, { accept: true }, sanne));

  // Alleen kijken: in de lijst zelf, niet tussen wat je zelf moet doen.
  const [, bij] = ok(await call("GET", "/api/taken/lijsten", undefined, sanne)); assert.deepEqual({ naam: bij.naam, open: bij.open, eigenaar: !!bij.eigenaar, schrijven: bij.schrijven, deling: bij.deling }, { naam: "Boodschappen", open: 1, eigenaar: true, schrijven: false, deling: uitnodiging });
  assert.equal(ok(await call("GET", "/api/taken/lijsten"))[1].gedeeld, true);
  assert.deepEqual(await titels(`?lijst=${lijst}`), ["Melk"]); assert.deepEqual(await titels(""), []); assert.deepEqual(await titels("?tot=2027-02-01"), []);
  for (const [m, url, body] of [["PATCH", `/${melk.id}`, { titel: "x" }], ["POST", `/${melk.id}/klaar`, { klaar: true }], ["DELETE", `/${melk.id}`], ["POST", "", { titel: "x", lijst }], ["PATCH", `/lijsten/${lijst}`, { naam: "x" }], ["DELETE", `/lijsten/${lijst}`]] as const)
    assert.equal((await call(m, `/api/taken${url}`, body, sanne)).statusCode, 403, `${m} ${url}`);
  assert.equal((await call("GET", `/api/taken/${melk.id}`, undefined, tim)).statusCode, 404);

  // Samen wijzigen.
  await deel("tasklist", lijst, "write");
  const voor = await stand("taken", owner), kaas = ok(await call("POST", "/api/taken", { titel: "Kaas", lijst }, sanne));
  assert.notEqual(await stand("taken", owner), voor, "het scherm van de eigenaar ververst");
  assert.deepEqual(await titels(""), ["Kaas", "Melk"]); assert.deepEqual(await titels("", owner), ["Geheim", "Kaas", "Melk"]);
  assert.equal(ok(await call("POST", `/api/taken/${melk.id}/klaar`, { klaar: true }, sanne)).klaar > 0, true); assert.deepEqual(await titels("?klaar=1", owner), ["Melk"]);
  ok(await call("DELETE", `/api/taken/${kaas.id}`, undefined, sanne)); ok(await call("POST", `/api/taken/${kaas.id}/terugzetten`, {}, sanne));
  assert.equal((await call("PATCH", `/api/taken/lijsten/${lijst}`, { naam: "x" }, sanne)).statusCode, 403, "de naam blijft van de eigenaar");
  assert.deepEqual(ok(await call("GET", "/api/zoeken?q=kaas&soort=taken", undefined, sanne)).groepen[0].items.map((i: any) => i.titel), ["Kaas"]); assert.equal(ok(await call("GET", "/api/zoeken?q=kaas&soort=taken", undefined, tim)).groepen[0].totaal, 0);

  // Uit de lijst halen maakt de taak van Sanne; weer erin zetten van de eigenaar.
  ok(await call("PATCH", `/api/taken/${kaas.id}`, { lijst: null }, sanne)); assert.deepEqual(await titels("", owner), ["Geheim"]);
  ok(await call("PATCH", `/api/taken/${kaas.id}`, { lijst }, sanne)); assert.deepEqual(await titels("", owner), ["Geheim", "Kaas"]);
  assert.equal((await call("PATCH", `/api/taken/${kaas.id}`, { lijst }, tim)).statusCode, 404);

  // Een herinnering is voor iedereen die mee mag doen, en niet dubbel.
  const om = Date.now() + 60_000; ok(await call("PATCH", `/api/taken/${kaas.id}`, { herinnering: om }));
  assert.deepEqual(ok(await call("GET", "/api/taken/herinneringen", undefined, sanne)).map((t: any) => t.titel), ["Kaas"]);
  assert.equal(drainReminders(om + 1), 1); assert.equal(drainReminders(om + 2), 0);
  assert.deepEqual(db.prepare("SELECT user_id FROM meldingen WHERE soort='taken.herinnering' ORDER BY user_id").pluck().all(), [1, sanneId]);

  // De lijst weg: de taken blijven bij de eigenaar, het delen stopt.
  ok(await call("DELETE", `/api/taken/lijsten/${lijst}`)); assert.deepEqual(await titels("", owner), ["Geheim", "Kaas"]);
  assert.deepEqual(await titels(""), []); assert.deepEqual(ok(await call("GET", "/api/sharing")), []);
});

test("een gedeelde notitie: samen schrijven zonder elkaars tekst kwijt te raken", async () => {
  const n = ok(await call("POST", "/api/notities", { titel: "", tekst: "Vakantie: tent" })); ok(await call("PATCH", `/api/notities/${n.id}`, { vast: true }));
  await deel("note", n.id, "read");
  assert.equal(ok(await call("GET", "/api/sharing", undefined, sanne))[0].name, "Notitie zonder titel");
  const [rij] = ok(await call("GET", "/api/notities", undefined, sanne)).items; assert.deepEqual([rij.id, rij.vast, !!rij.eigenaar], [n.id, false, true]);
  let zij = ok(await call("GET", `/api/notities/${n.id}`, undefined, sanne)); assert.deepEqual([zij.tekst, zij.schrijven, zij.eigenaar !== null], ["Vakantie: tent", false, true]);
  assert.equal((await call("PATCH", `/api/notities/${n.id}`, { tekst: "x", basis: zij.gewijzigd }, sanne)).statusCode, 403);

  const deling = await deel("note", n.id, "write"); zij = ok(await call("GET", `/api/notities/${n.id}`, undefined, sanne)); assert.equal(zij.schrijven, true);
  const na = ok(await call("PATCH", `/api/notities/${n.id}`, { tekst: "Vakantie: tent, haringen", basis: zij.gewijzigd }, sanne));
  assert.equal((await call("PATCH", `/api/notities/${n.id}`, { tekst: "oud", basis: zij.gewijzigd })).statusCode, 409, "de eigenaar overschrijft niet per ongeluk");
  const hij = ok(await call("GET", `/api/notities/${n.id}`)); assert.deepEqual([hij.tekst, hij.gewijzigd, hij.vast, hij.gedeeld, hij.eigenaar], ["Vakantie: tent, haringen", na.gewijzigd, true, true, null]);
  for (const [m, body] of [["PATCH", { vast: true }], ["DELETE", undefined]] as const) assert.equal((await call(m, `/api/notities/${n.id}`, body, sanne)).statusCode, 403, m);
  assert.equal((await call("GET", `/api/notities/${n.id}`, undefined, tim)).statusCode, 404);

  // In de prullenbak van de eigenaar is hij voor Sanne weg; teruggezet is hij er weer.
  ok(await call("DELETE", `/api/notities/${n.id}`)); assert.equal(ok(await call("GET", "/api/notities", undefined, sanne)).totaal, 0); assert.equal(ok(await call("GET", "/api/notities?prullenbak=1", undefined, sanne)).totaal, 0);
  assert.equal((await call("GET", `/api/notities/${n.id}`, undefined, sanne)).statusCode, 404);
  ok(await call("POST", `/api/notities/${n.id}/terugzetten`, {})); assert.equal(ok(await call("GET", "/api/notities", undefined, sanne)).totaal, 1);
  // Zelf ermee stoppen.
  ok(await call("DELETE", `/api/sharing/${deling}`, undefined, sanne)); assert.equal(ok(await call("GET", "/api/notities", undefined, sanne)).totaal, 0);

  await deel("note", n.id, "read"); ok(await call("DELETE", `/api/notities/${n.id}`)); purgeTaken(Date.now() + 31 * DAY);
  assert.equal(db.prepare("SELECT COUNT(*) FROM resource_shares").pluck().get(), 0, "definitief weg: het delen ook");
});

test("zolang niet elke server zover is, kan er nog niets nieuws gedeeld worden", async () => {
  const n = ok(await call("POST", "/api/notities", { titel: "Later" })), echt = runtime.featureMissing;
  try { (runtime as any).featureMissing = (f: string) => f === "lijstjes-delen-v1"; assert.equal((await call("POST", "/api/sharing", { kind: "note", resourceId: n.id, member: "sanne", role: "read" })).statusCode, 503); }
  finally { (runtime as any).featureMissing = echt; }
});
