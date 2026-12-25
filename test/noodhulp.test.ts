/** Noodhulp: aanwijzen, vragen, ja, nee, 7 dagen stilte, wat er wel en niet mag, en wat er in het logboek komt (src/noodhulp). */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-noodhulp-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "nood.test"; process.env.MAIL_FROM = "owner@nood.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { clusterHealth } = await import("../src/settingsRoutes.js");
const { bewakingBron } = await import("../src/bewaking.js");
const { DAG, noodhulpRonde } = await import("../src/noodhulp/index.js");
const { helptNu } = await import("../src/noodhulp/stand.js");
const PW = "long-test-password";
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const kies = async (wie: number | null) => ok(await call("PUT", "/api/noodhulp", { wie, password: PW }));
const titels = (wie: number) => db.prepare("SELECT titel FROM meldingen WHERE user_id=? AND soort='veilig.noodhulp' ORDER BY id").pluck().all(wie) as string[];
const log = async () => ok(await call("GET", "/api/logboek?groep=mensen&aantal=50")).regels.filter((r: any) => r.soort.startsWith("noodhulp")).map((r: any) => [r.soort, r.wie, r.detail]).reverse();

before(async () => { app = await buildApp(); setPassword(PW); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); });
beforeEach(() => { for (const t of ["noodhulp", "meldingen", "cloud_log"]) db.prepare(`DELETE FROM ${t}`).run(); delete clusterHealth.fix; delete bewakingBron.herstart; });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar wijst iemand aan, met zijn wachtwoord", async () => {
  ok(await call("PUT", "/api/noodhulp", { wie: sanneId }), 400); ok(await call("PUT", "/api/noodhulp", { wie: sanneId, password: "fout" }), 400);
  ok(await call("PUT", "/api/noodhulp", { wie: sanneId, password: PW }, sanne), 403); ok(await call("PUT", "/api/noodhulp", { wie: 1, password: PW }), 400); ok(await call("PUT", "/api/noodhulp", { wie: 999, password: PW }), 400);
  assert.equal((await kies(sanneId)).wie.stand, "rust"); assert.match(titels(sanneId)[0], /gekozen als noodhulp/);
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.noodhulp, true); assert.equal(ok(await call("GET", "/api/me", undefined, tim)).user.noodhulp, undefined);
  const t = ok(await call("GET", "/api/noodhulp", undefined, tim)); assert.equal(t.wie, null); assert.equal(t.kan, undefined, "een ander ziet niet wie er is aangewezen");
  ok(await call("POST", "/api/noodhulp/vraag", {}, tim), 403); ok(await call("POST", "/api/noodhulp/stop", undefined, tim), 403); ok(await call("POST", "/api/noodhulp/ja", undefined, sanne), 403);
  // Aangewezen zijn geeft op zichzelf nog niets.
  ok(await call("GET", "/api/noodhulp/beheer", undefined, sanne), 403); ok(await call("GET", "/api/toegang", undefined, sanne), 403);
  assert.equal((await kies(null)).wie, null); assert.deepEqual((await log()).map((r: any) => r[0]), ["noodhulp-bij", "noodhulp-weg"]);
});

test("na een ja kan noodhulp herstellen en meelezen, en verder niets", async () => {
  await kies(sanneId); const gedaan: string[] = []; clusterHealth.fix = async (a) => { gedaan.push(a); return "Gelukt"; };
  const v = ok(await call("POST", "/api/noodhulp/vraag", { reden: "  Mail   doet het niet " }, sanne)); assert.equal(v.wie.stand, "wacht"); assert.equal(v.wie.reden, "Mail doet het niet");
  assert.match(titels(1)[0], /Sanne wil je helpen/); assert.equal(ok(await call("GET", "/api/doen")).items[0].id, "veilig:noodhulp"); ok(await call("POST", "/api/noodhulp/doe", { wat: "snapshot:run" }, sanne), 403);
  await new Promise((r) => setTimeout(r, 300)); assert.ok(ok(await call("GET", "/api/mail/messages")).items?.some?.((m: any) => /Sanne wil je helpen/.test(m.subject)) ?? /Sanne wil je helpen/.test((await call("GET", "/api/mail/messages")).body), "ook in het postvak");
  ok(await call("POST", "/api/noodhulp/ja")); assert.ok(helptNu(sanneId)); assert.ok(!helptNu(timId)); assert.ok(titels(sanneId).some((t) => /Je kunt nu helpen/.test(t)));
  ok(await call("GET", "/api/noodhulp/beheer", undefined, sanne)); ok(await call("GET", "/api/toegang", undefined, sanne)); ok(await call("GET", "/api/logboek", undefined, sanne)); assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.owner, false);
  assert.equal(ok(await call("POST", "/api/noodhulp/doe", { wat: "snapshot:run" }, sanne)).bericht, "Gelukt"); assert.deepEqual(gedaan, ["snapshot:run"]); ok(await call("POST", "/api/noodhulp/doe", { wat: "spawn" }, sanne), 400);
  ok(await call("POST", "/api/noodhulp/doe", { wat: "herstart" }, sanne), 400); // hier valt niets te herstarten
  // Alles wat van de eigenaar is, blijft van de eigenaar.
  const dicht: [string, string, unknown?][] = [["GET", "/api/users"], ["POST", "/api/users", { name: "X", localpart: "x" }], ["POST", `/api/users/${timId}/reset`, {}], ["DELETE", `/api/users/${timId}`, { confirm: "" }], ["PUT", `/api/users/${sanneId}/rol`, { rol: "betaler" }],
    ["PUT", "/api/settings", { alertEmail: "x@x.nl" }], ["POST", "/api/security/mail-out", { open: true, password: "Sanne-password" }], ["PUT", "/api/noodhulp", { wie: timId, password: "Sanne-password" }], ["POST", "/api/cluster/jobs", { type: "spawn" }], ["DELETE", "/api/toegang/link/x"], ["POST", "/api/bewaking/herstart"]];
  for (const [m, u, b] of dicht) { const r = await call(m, u, b, sanne); assert.ok([403, 404].includes(r.statusCode), `${m} ${u}: ${r.statusCode}`); if (r.statusCode === 404) assert.match(u, /cluster/); }
  ok(await call("POST", "/api/noodhulp/stop")); ok(await call("GET", "/api/noodhulp/beheer", undefined, sanne), 403); ok(await call("GET", "/api/toegang", undefined, sanne), 403);
  ok(await call("POST", "/api/noodhulp/vraag", {}, sanne), 409); // net gestopt: pas morgen weer
  assert.deepEqual(await log(), [["noodhulp-bij", "Owner", ""], ["noodhulp-vraagt", "Sanne", ""], ["noodhulp-ja", "Owner", ""], ["noodhulp-doet", "Sanne", "snapshot:run"], ["noodhulp-stop", "Owner", ""]]);
});

test("zonder antwoord gaat het na 7 dagen open, met berichten onderweg, en daarna vanzelf dicht", async () => {
  await kies(sanneId); ok(await call("POST", "/api/noodhulp/vraag", {}, sanne)); const nu = Date.now();
  noodhulpRonde(nu + DAG); assert.equal(titels(1).length, 1); noodhulpRonde(nu + 3 * DAG + 1000); noodhulpRonde(nu + 3 * DAG + 2000); assert.equal(titels(1).length, 2, "één herinnering per keer");
  assert.ok(!helptNu(sanneId, nu + 7 * DAG - 60_000)); assert.ok(helptNu(sanneId, nu + 7 * DAG + 1000));
  noodhulpRonde(nu + 7 * DAG + 1000); noodhulpRonde(nu + 7 * DAG + 2000); assert.match(titels(1).at(-1)!, /Sanne kan nu bij het beheer/); assert.equal(titels(1).length, 3); assert.match(titels(sanneId).at(-1)!, /Je kunt nu helpen/);
  assert.ok(!helptNu(sanneId, nu + 21 * DAG + 1000));
});

test("wie helpt kan zelf stoppen, en een ander aanwijzen of een account verwijderen sluit het", async () => {
  await kies(sanneId); ok(await call("POST", "/api/noodhulp/vraag", {}, sanne)); ok(await call("POST", "/api/noodhulp/stop", undefined, sanne)); assert.equal(ok(await call("POST", "/api/noodhulp/vraag", {}, sanne)).wie.stand, "wacht", "zelf ingetrokken mag meteen weer");
  ok(await call("POST", "/api/noodhulp/ja")); await kies(timId); assert.ok(!helptNu(sanneId)); assert.equal(ok(await call("GET", "/api/noodhulp")).wie.id, timId);
  const [id] = await add("Weg"); await kies(id); ok(await call("DELETE", `/api/users/${id}`, { confirm: "weg@nood.test" })); assert.equal(ok(await call("GET", "/api/noodhulp")).wie, null);
});
