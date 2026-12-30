/** Samen aan een takenlijst: wie doet wat, hoe ver is het, reacties, en wat anderen dan zien. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "taken-samen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { drainReminders, purgeTaken } = await import("../src/taken/store.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", tim = "", sanneId = 0, timId = 0, lijst = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).token] as [number, string];
};
const deel = async (member: string, role: string, token: string) => {
  const id = ok(await call("POST", "/api/sharing", { kind: "tasklist", resourceId: lijst, member, role })).id as string;
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, token)); return id;
};
const titels = async (query: string, token: string) => ok(await call("GET", `/api/taken${query}`, undefined, token)).items.map((t: any) => t.titel).sort();
const taak = async (titel: string, extra: object = {}, token = owner) => ok(await call("POST", "/api/taken", { titel, lijst, ...extra }, token));
const meldingen = (id: number, soort: string) => db.prepare("SELECT titel, tekst, link FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").all(id, soort) as { titel: string; tekst: string; link: string }[];
const stand = async (token: string) => ok(await call("GET", "/api/stand", undefined, token)).taken as string;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  lijst = ok(await call("POST", "/api/taken/lijsten", { naam: "Verbouwing" })).id;
  await deel("sanne", "write", sanne); await deel("tim", "write", tim);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een taak uitdelen: alleen bij wie hem doet in het overzicht, met een melding", async () => {
  const mensen = ok(await call("GET", "/api/taken/lijsten", undefined, sanne)).find((l: any) => l.id === lijst).mensen;
  assert.deepEqual(mensen.map((m: any) => m.id).sort(), [1, sanneId, timId].sort());
  await taak("Voor iedereen"); const verf = await taak("Verf kopen", { voor: sanneId, datum: "2027-01-05" });
  assert.deepEqual(verf.voor, { id: sanneId, naam: "Sanne" });
  assert.deepEqual(meldingen(sanneId, "taken.toegewezen").map((m) => [m.tekst, m.link]), [["Verf kopen", `taken/${verf.id}`]]);
  assert.match(meldingen(sanneId, "taken.toegewezen")[0].titel, /heeft een taak voor je/);
  assert.deepEqual(await titels("", sanne), ["Verf kopen", "Voor iedereen"]);
  assert.deepEqual(await titels("", tim), ["Voor iedereen"]); assert.deepEqual(await titels("", owner), ["Voor iedereen"]);
  assert.deepEqual(await titels(`?lijst=${lijst}`, tim), ["Verf kopen", "Voor iedereen"], "in de lijst zelf staat alles");
  assert.deepEqual(await titels("?voor=mij", sanne), ["Verf kopen"]); assert.deepEqual(await titels("?voor=mij", tim), []);
  assert.deepEqual(await titels("?voor=anderen", owner), ["Verf kopen"]); assert.deepEqual(await titels("?voor=anderen", tim), []);
  // Jezelf kiezen geeft geen melding; iemand die er niet bij hoort kan niet, en dan komt de taak er ook niet.
  await taak("Zelf", { voor: timId }, tim); assert.equal(meldingen(timId, "taken.toegewezen").length, 0);
  assert.equal((await call("POST", "/api/taken", { titel: "Privé", voor: sanneId })).statusCode, 400);
  assert.deepEqual(await titels("?q=Priv%C3%A9", owner), []);
});

test("afvinken: de uitdeler hoort het, en een taak die terugkomt begint weer vooraan", async () => {
  const jaar = new Date().getUTCFullYear() + 1; // altijd nog te komen: wat al voorbij is slaat een herhaling over
  const t = await taak("Week plannen", { voor: sanneId, datum: `${jaar}-01-04`, herhaal: "week" });
  const voor = await stand(tim);
  assert.equal(ok(await call("PATCH", `/api/taken/${t.id}`, { stand: "bezig" }, sanne)).stand, "bezig");
  assert.notEqual(await stand(tim), voor, "het bord van een ander ververst");
  const na = ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true, datum: `${jaar}-01-04` }, sanne));
  assert.deepEqual([na.klaar, na.datum, na.stand, na.voor.id], [null, `${jaar}-01-11`, "", sanneId]);
  assert.deepEqual(meldingen(1, "taken.klaar").map((m) => m.tekst), ["Week plannen"]);
  assert.equal((await call("PATCH", `/api/taken/${t.id}`, { stand: "weg" })).statusCode, 400);
});

test("reacties: wie erbij hoort leest en schrijft mee, en krijgt een melding", async () => {
  const t = await taak("Tegels", { voor: sanneId });
  ok(await call("POST", `/api/taken/${t.id}/reacties`, { tekst: "Wit of grijs?" }, sanne));
  ok(await call("POST", `/api/taken/${t.id}/reacties`, { tekst: "Wit <b>graag</b>" }));
  const lijstje = ok(await call("GET", `/api/taken/${t.id}/reacties`, undefined, sanne));
  assert.deepEqual(lijstje.map((r: any) => [r.tekst, r.ik]), [["Wit of grijs?", true], ["Wit <b>graag</b>", false]]);
  assert.equal(ok(await call("GET", `/api/taken/${t.id}`)).reacties, 2);
  assert.equal(meldingen(1, "taken.reactie").length, 1); assert.equal(meldingen(sanneId, "taken.reactie").length, 1); assert.equal(meldingen(timId, "taken.reactie").length, 0);
  assert.equal((await call("DELETE", `/api/taken/${t.id}/reacties/${lijstje[0].id}`)).statusCode, 404, "die van een ander niet");
  ok(await call("DELETE", `/api/taken/${t.id}/reacties/${lijstje[0].id}`, undefined, sanne));
  assert.equal((await call("POST", `/api/taken/${t.id}/reacties`, { tekst: "  " })).statusCode, 400);
  const eigen = ok(await call("POST", "/api/taken", { titel: "Geheim" }));
  for (const m of ["GET", "POST"]) assert.equal((await call(m, `/api/taken/${eigen.id}/reacties`, m === "POST" ? { tekst: "x" } : undefined, tim)).statusCode, 404);
});

test("de herinnering gaat alleen naar wie het doet", async () => {
  const om = Date.now() + 60_000, t = await taak("Bellen", { voor: timId, herinnering: om });
  const wekkers = async (token: string) => ok(await call("GET", "/api/taken/herinneringen", undefined, token)).map((x: any) => x.titel);
  assert.deepEqual([await wekkers(owner), await wekkers(sanne), await wekkers(tim)], [[], [], ["Bellen"]]);
  drainReminders(om + 1);
  assert.deepEqual([1, sanneId, timId].map((id) => meldingen(id, "taken.herinnering").length), [0, 0, 1]); assert.ok(t.id);
});

test("wie stopt, alleen nog kijkt of weggaat, heeft er geen taken meer; de taak zelf blijft", async () => {
  const wie = async (id: number) => ok(await call("GET", `/api/taken/${id}`)).voor;
  const a = await taak("Stopt", { voor: timId }); await deel("tim", "read", tim); assert.equal(await wie(a.id), null);
  assert.equal((await call("PATCH", `/api/taken/${a.id}`, { voor: timId })).statusCode, 400, "alleen kijken is niet genoeg");
  const deling = await deel("tim", "write", tim); ok(await call("PATCH", `/api/taken/${a.id}`, { voor: timId }));
  ok(await call("DELETE", `/api/sharing/${deling}`, undefined, tim)); assert.equal(await wie(a.id), null); assert.ok((await titels("", owner)).includes("Stopt"));
  // Uit de lijst gehaald: dan is hij gewoon van jou.
  const b = await taak("Mee", { voor: sanneId, stand: "wacht" }); const los = ok(await call("PATCH", `/api/taken/${b.id}`, { lijst: null })); assert.deepEqual([los.voor, los.stand], [null, "wacht"]);
  const c = await taak("Weg", { voor: sanneId }); ok(await call("POST", `/api/taken/${c.id}/reacties`, { tekst: "Hoi" }, sanne)); await call("DELETE", `/api/taken/${c.id}`); purgeTaken(Date.now() + 40 * 864e5);
  assert.equal(db.prepare("SELECT COUNT(*) FROM taak_reacties WHERE task_id = ?").pluck().get(c.id), 0);
  const d = await taak("Blijft", { voor: sanneId }); ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" })); assert.equal(await wie(d.id), null);
});
