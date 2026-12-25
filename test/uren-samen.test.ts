/** Samen uren schrijven: een collega schrijft op jouw project, jij keurt goed, en dan pas komt het op je factuur. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "samen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", sanneId = 0, tim = "", project = "", klant = "";
const call = (method: string, url: string, payload: unknown, token: string) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (token: string, method: string, url: string, body?: unknown, code = 200) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json(); };
const uren = async (token: string) => (await doe(token, "GET", "/api/uren?van=2026-03-01&tot=2026-03-31")) as { minuten: number; zelf: number; items: any[] };
const erbij = (token: string, naam: string) => doe(token, "POST", "/api/users", { name: naam, localpart: naam.toLowerCase(), password: "lid-wachtwoord-1", invite: false }).then(async (r) => [r.user.id as number, (await doe("", "POST", "/api/login", { user: naam.toLowerCase(), password: "lid-wachtwoord-1" })).token as string] as const);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken(); await doe(baas, "PUT", "/api/gebruik", { soort: "zelfstandige" });
  [sanneId, sanne] = await erbij(baas, "Sanne"); [, tim] = await erbij(baas, "Tim");
  klant = (await doe(baas, "POST", "/api/klanten", { naam: "Bakkerij", notitie: "geheim", tarief: 9000 })).id; project = (await doe(baas, "POST", `/api/klanten/${klant}/projecten`, { naam: "Website", budget: 600 })).id;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen wie meeschrijft ziet het project, en verder niets van de klant", async () => {
  assert.deepEqual((await doe(sanne, "GET", "/api/uren/klok")).samen, []); await doe(sanne, "POST", "/api/uren", { project, dag: "2026-03-02", minuten: 60 }, 404);
  const t = await doe(baas, "GET", `/api/projecten/${project}/team`); assert.deepEqual(t.mensen.map((m: any) => [m.naam, m.mee]).sort(), [["Sanne", false], ["Tim", false]]);
  await doe(sanne, "GET", `/api/projecten/${project}/team`, undefined, 404); await doe(sanne, "PUT", `/api/projecten/${project}/team`, { leden: [{ id: sanneId }] }, 404); await doe(baas, "PUT", `/api/projecten/${project}/team`, { leden: [{ id: 999 }] }, 400);
  await doe(baas, "PUT", `/api/projecten/${project}/team`, { leden: [{ id: sanneId, tarief: 7000 }] });
  assert.deepEqual((await doe(sanne, "GET", "/api/uren/klok")).samen.map((p: any) => [p.naam, p.klant]), [["Website", "Bakkerij"]]); assert.deepEqual((await doe(tim, "GET", "/api/uren/klok")).samen, []);
  await doe(sanne, "GET", `/api/klanten/${klant}`, undefined, 404); assert.equal((await doe(sanne, "GET", "/api/klanten")).items.length, 0); await doe(sanne, "POST", "/api/uren", { klant, project, dag: "2026-03-02", minuten: 60 }, 404);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = ? AND soort = 'werk.samen'").pluck().get(sanneId), 1);
});

test("van schrijven tot factuur: akkoord, terug, en nergens dubbel", async () => {
  const a = await doe(sanne, "POST", "/api/uren", { project, dag: "2026-03-02", minuten: 90, tekst: "Ontwerp" }), b = await doe(sanne, "POST", "/api/uren", { project, dag: "2026-03-03", minuten: 30, tekst: "Overleg" });
  assert.equal(a.samen.stand, "open"); assert.equal(a.project, project); assert.equal(a.klant, null); await doe(baas, "POST", "/api/uren", { klant, project, dag: "2026-03-02", minuten: 60, tekst: "Zelf" });
  // Zonder akkoord telt het bij de eigenaar nog niet mee.
  assert.equal((await uren(baas)).minuten, 60); assert.equal((await doe(baas, "GET", `/api/klanten/${klant}`)).projecten[0].minuten, 60); assert.deepEqual((await doe(baas, "GET", "/api/uren/klok")).wacht, { aantal: 2, minuten: 120 });
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = 1 AND soort = 'werk.samen'").pluck().get(), 1); // één keer per dag, niet per regel
  const lijst = (await doe(baas, "GET", "/api/uren/samen")).items; assert.deepEqual(lijst.map((x: any) => [x.wie, x.minuten, x.tekst]), [["Sanne", 90, "Ontwerp"], ["Sanne", 30, "Overleg"]]);
  await doe(tim, "POST", "/api/uren/samen", { ids: [a.id], goed: true }, 404); await doe(sanne, "POST", "/api/uren/samen", { ids: [a.id], goed: true }, 404);
  assert.equal((await doe(baas, "POST", "/api/uren/samen", { ids: [a.id], goed: true })).aantal, 1); assert.equal((await doe(baas, "POST", "/api/uren/samen", { ids: [a.id], goed: true })).aantal, 0);
  await doe(baas, "POST", "/api/uren/samen", { ids: [b.id], goed: false, reden: "Dit was een kwartier" });
  const mijn = await uren(baas), kopie = mijn.items.find((x) => x.door); assert.deepEqual([mijn.minuten, mijn.zelf, kopie.door, kopie.tarief, kopie.klant, kopie.bedrag], [150, 60, "Sanne", 7000, klant, 10500]);
  assert.equal((await doe(baas, "GET", "/api/uren/inzicht?jaar=2026")).minuten, 60); assert.equal((await doe(baas, "GET", `/api/klanten/${klant}`)).projecten[0].minuten, 150);
  const haar = await uren(sanne); assert.equal(haar.zelf, 120); assert.deepEqual(haar.items.map((x) => [x.samen.stand, x.samen.reden]), [["terug", "Dit was een kwartier"], ["goed", ""]]); assert.equal((await doe(sanne, "GET", "/api/uren/klok")).terug, 1);
  // Met akkoord ligt het vast; de kopie haalt de eigenaar niet zomaar weg. Wat terugkwam past ze aan en wacht dan weer.
  await doe(sanne, "PATCH", `/api/uren/${a.id}`, { minuten: 600 }, 409); await doe(sanne, "DELETE", `/api/uren/${a.id}`, undefined, 409); await doe(baas, "DELETE", `/api/uren/${kopie.id}`, undefined, 409); await doe(sanne, "PUT", "/api/uren/week", { items: [{ id: a.id, dag: "2026-03-02", minuten: 0 }] }, 409);
  assert.equal((await doe(sanne, "PATCH", `/api/uren/${b.id}`, { minuten: 15, klant: null, project })).samen.stand, "open");
  await doe(baas, "POST", "/api/uren/samen", { ids: [kopie.id], goed: false }); assert.equal((await uren(baas)).minuten, 60); await doe(sanne, "PUT", "/api/uren/week", { items: [{ id: a.id, dag: "2026-03-02", minuten: 75 }] }); await doe(baas, "POST", "/api/uren/samen", { ids: [a.id, b.id], goed: true }); assert.equal((await uren(baas)).minuten, 150);
  const r = await doe(baas, "POST", "/api/uren/afrekenen", { klant }); assert.equal(r.minuten, 150); await doe(baas, "POST", "/api/uren/samen", { ids: [a.id], goed: false }, 409);
  await doe(baas, "DELETE", `/api/projecten/${project}`, undefined, 409); await doe(baas, "DELETE", `/api/klanten/${klant}`, undefined, 409);
});

test("stopwatch, terugzetten, klaar project, en wie weggaat", async () => {
  await doe(sanne, "POST", "/api/uren/klok", { project, tekst: "Bouwen" }); assert.equal((await doe(sanne, "GET", "/api/uren/klok")).loopt.samen, "Bakkerij, Website"); const u = (await doe(sanne, "POST", "/api/uren/klok/stop", {})).uren; assert.equal(u.samen.stand, "open");
  const terug = (await doe(sanne, "DELETE", `/api/uren/${u.id}`)).terug; assert.equal((await doe(baas, "GET", "/api/uren/klok")).wacht.aantal, 0); const v = await doe(sanne, "POST", "/api/uren", terug); assert.equal(v.samen.stand, "open");
  // Loopt de stopwatch nog als het project klaar is, dan blijven de uren bewaard.
  await doe(sanne, "POST", "/api/uren/klok", { project }); await doe(baas, "PATCH", `/api/projecten/${project}`, { klaar: true }); assert.equal((await doe(sanne, "POST", "/api/uren/klok/stop", {})).uren.samen, undefined);
  assert.equal((await doe(sanne, "PATCH", `/api/uren/${v.id}`, { tekst: "Beter", klant: null, project })).samen.stand, "open"); await doe(sanne, "POST", "/api/uren", { project, dag: "2026-03-04", minuten: 5 }, 404);
  await doe(baas, "PATCH", `/api/projecten/${project}`, { klaar: false }); await doe(baas, "PUT", `/api/projecten/${project}/team`, { leden: [] }); assert.deepEqual((await doe(sanne, "GET", "/api/uren/klok")).samen, []); assert.equal((await doe(baas, "GET", "/api/uren/klok")).wacht.aantal, 1);
  const voor = (await uren(baas)).minuten; await deleteUserData(sanneId); assert.equal((await uren(baas)).minuten, voor); assert.equal((await doe(baas, "GET", "/api/uren/samen")).items.length, 0);
});
