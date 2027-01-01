/** Delen tot een einddatum (src/delen/einde.ts), leden die zelf iemand toevoegen, en het logboek voor jezelf en als lijst. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-einde-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "einde.test"; process.env.MAIL_FROM = "owner@einde.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { eindeRonde } = await import("../src/delen/einde.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number, noorId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const DAG = 864e5, namen = async (t: string) => ok(await call("GET", "/api/calendars", undefined, t)).map((c: any) => c.name);

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); [noorId] = await add("Noor"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("delen stopt vanzelf na de einddatum, met een persoon en met een groep, en de rest blijft", async () => {
  const agenda = async (name: string) => ok(await call("POST", "/api/calendars", { name, color: "#112233" })).id, deel = (id: number, member: string, tot?: number | null) => call("POST", "/api/sharing", { kind: "calendar", resourceId: id, member, role: "read", tot });
  const jaar = await agenda("Jaarcijfers"), altijd = await agenda("Altijd"), team = await agenda("Teamdag"), tot = Date.now() + DAG;
  ok(await deel(jaar, "sanne", Date.now() - 1), 400);
  for (const [id, t] of [[jaar, tot], [altijd, undefined]] as const) { const s = ok(await deel(id, "sanne", t)).id; ok(await call("POST", `/api/sharing/${s}/respond`, { accept: true }, sanne)); }
  const g = ok(await call("POST", "/api/groepen", { naam: "Team", leden: [{ id: 1, beheer: true }, { id: timId }] })).id; ok(await deel(team, `groep:${g}`, tot));
  assert.equal(ok(await call("GET", "/api/sharing", undefined, tim)).find((s: any) => s.resource_id === team).tot, tot, "een lid ziet het einde ook");
  assert.deepEqual(ok(await call("GET", "/api/toegang")).delen.map((d: any) => d.tot).sort(), [tot, tot, null].sort());
  eindeRonde(tot - 1); assert.ok((await namen(sanne)).includes("Jaarcijfers"));
  eindeRonde(tot);
  assert.deepEqual([(await namen(sanne)).includes("Jaarcijfers"), (await namen(sanne)).includes("Altijd"), (await namen(tim)).includes("Teamdag")], [false, true, false]);
  assert.match(ok(await call("GET", "/api/meldingen")).items.map((m: any) => m.titel).join("|"), /Delen met Sanne is gestopt/);
  // Opnieuw delen zonder einde: een oude datum telt niet meer mee.
  const s = ok(await deel(jaar, "sanne", tot)).id; ok(await deel(jaar, "sanne")); ok(await call("POST", `/api/sharing/${s}/respond`, { accept: true }, sanne));
  eindeRonde(tot + DAG); assert.ok((await namen(sanne)).includes("Jaarcijfers"));
});

test("in een open groep voegt elk lid iemand toe, maar beheert daarmee niet", async () => {
  const g = ok(await call("POST", "/api/groepen", { naam: "Buurt", leden: [{ id: sanneId, beheer: true }, { id: timId }] })).id;
  ok(await call("POST", `/api/groepen/${g}/leden`, { id: noorId }, tim), 403); ok(await call("PATCH", `/api/groepen/${g}`, { open: true }, tim), 403);
  assert.ok(ok(await call("GET", "/api/groepen", undefined, tim)).mensen, "wie een groep mag maken krijgt de lijst van mensen");
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "verplicht", waarde: false }));
  assert.equal(ok(await call("GET", "/api/groepen", undefined, tim)).mensen, undefined, "wie niets kan toevoegen krijgt geen lijst");
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "vrij" }));
  ok(await call("PATCH", `/api/groepen/${g}`, { open: true }, sanne));
  const na = ok(await call("POST", `/api/groepen/${g}/leden`, { id: noorId }, tim)); assert.deepEqual(na.groepen.find((x: any) => x.id === g).leden.map((l: any) => [l.naam, l.beheer]).sort(), [["Noor", false], ["Sanne", true], ["Tim", false]]);
  ok(await call("POST", `/api/groepen/${g}/leden`, { id: noorId }, tim), 409); ok(await call("POST", `/api/groepen/${g}/leden`, { id: 999 }, tim), 400);
  ok(await call("PATCH", `/api/groepen/${g}`, { leden: [{ id: timId, beheer: true }] }, tim), 403);
});

test("iedereen leest de regels over zichzelf; de hele lijst is voor de eigenaar en de controleur", async () => {
  const mij = ok(await call("GET", "/api/logboek/mij", undefined, sanne)); assert.ok(mij.regels.length && mij.regels.every((r: any) => r.over === "Sanne"));
  ok(await call("GET", "/api/logboek.csv", undefined, sanne), 403);
  ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "controleur" }));
  const lijst = await call("GET", "/api/logboek.csv", undefined, sanne); assert.equal(lijst.statusCode, 200); assert.match(lijst.body, /;Sanne;|Rol gewijzigd;Sanne;controleur/); assert.ok(lijst.body.split("\r\n").length > 5);
  assert.equal(ok(await call("GET", "/api/logboek?aantal=1")).regels[0].soort, "logboek-mee");
});
