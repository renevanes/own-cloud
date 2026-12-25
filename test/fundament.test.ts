/** Rollen, logboek van de cloud, wie heeft toegang, en soort gebruik (FUNDAMENT.md). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-fundament-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "fundament.test"; process.env.MAIL_FROM = "owner@fundament.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { rolVan } = await import("../src/rollen/index.js");
const { lees, schrijf, MAX_REGELS } = await import("../src/rollen/logboek.js");
const { registreerOnderdeel, requireOnderdeel } = await import("../src/gebruik/index.js");
const { geldt, registreerInstelling, zetBeleid } = await import("../src/beleid/index.js");
const { draagOver, registreerVertrek } = await import("../src/vertrek/index.js");
const { deleteUserData } = await import("../src/users.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const soorten = async (q = "", token = owner) => ok(await call("GET", `/api/logboek?aantal=100${q}`, undefined, token)).regels.map((r: any) => `${r.wie} ${r.soort} ${r.over ?? ""} ${r.detail}`.trim());

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een betaler ziet en regelt de kosten, en verder niets extra", async () => {
  assert.equal(ok(await call("GET", "/api/kosten", undefined, sanne)).zichtbaar, false);
  ok(await call("PUT", "/api/kosten", { budget: 20 }, sanne), 403);
  assert.equal(ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "betaler" })).rol, "betaler");
  const me = ok(await call("GET", "/api/me", undefined, sanne)).user;
  assert.deepEqual([me.owner, me.costs, me.logboek], [false, true, false]);
  assert.equal(ok(await call("GET", "/api/kosten", undefined, sanne)).gebruikers.length, 3);
  ok(await call("PUT", "/api/kosten", { budget: 20 }, sanne));
  for (const url of ["/api/users", "/api/logboek", "/api/toegang", "/api/admin/resources", "/api/gebruik"]) ok(await call("GET", url, undefined, sanne), 403);
  assert.equal(ok(await call("GET", "/api/users")).users.find((u: any) => u.id === sanneId).rol, "betaler");
});

test("alleen de eigenaar geeft een rol, en een rol houdt op na de einddatum", async () => {
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "controleur" }, sanne), 403);
  ok(await call("PUT", `/api/users/${sanneId}/rol`, { rol: "controleur" }, sanne), 403);
  ok(await call("PUT", "/api/users/1/rol", { rol: "lid" }), 400);
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "baas" }), 400);
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "controleur", tot: Date.now() - 1000 }), 400);
  const tot = Date.now() + 864e5;
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "controleur", tot }));
  assert.deepEqual(rolVan(timId), { rol: "controleur", tot }); assert.equal(rolVan(timId, tot).rol, "lid");
  db.prepare("UPDATE rollen SET tot = 1 WHERE user_id = ?").run(timId);
  ok(await call("GET", "/api/logboek", undefined, tim), 403);
  db.prepare("UPDATE rollen SET rol = 'uit-de-toekomst', tot = NULL WHERE user_id = ?").run(timId); assert.equal(rolVan(timId).rol, "lid");
  ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "controleur" }));
});

test("het logboek zegt wat er gebeurde zonder te zeggen wat iemand deelt", async () => {
  const agenda = ok(await call("POST", "/api/calendars", { name: "Geheime verrassing", color: "#112233" }, sanne)).id;
  const id = ok(await call("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: "tim", role: "read" }, sanne)).id;
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, tim));
  const lijst = await soorten("", tim);
  for (const r of ["Owner persoon-bij Sanne", "Owner rol Sanne betaler", "Sanne deelt Tim calendar", "Tim doet-mee Sanne calendar"]) assert.ok(lijst.includes(r), `${r} in ${lijst.join(" | ")}`);
  assert.doesNotMatch(JSON.stringify(ok(await call("GET", "/api/logboek?aantal=100"))) + JSON.stringify(ok(await call("GET", "/api/toegang"))), /Geheime/);
  assert.ok((await soorten("&groep=delen")).every((r: string) => /deelt|doet-mee/.test(r)));
  // Een mislukt verzoek staat er niet in, een herhaald verzoek één keer.
  ok(await call("POST", "/api/users", { name: "Fout", localpart: "sanne", password: "lang-genoeg-woord" }), 400);
  const nog = () => call("PATCH", `/api/users/${sanneId}`, { disabled: false }, owner, { "idempotency-key": "zelfde-verzoek-1" });
  ok(await nog()); ok(await nog());
  assert.equal((await soorten()).filter((r: string) => r === "Owner persoon-aan Sanne").length, 1);
  await call("POST", "/api/login", { user: "sanne", password: "fout-fout-fout" });
  const veilig = ok(await call("GET", "/api/logboek?groep=inloggen", undefined, tim)); assert.equal(veilig.regels[0].soort, "veilig-mislukt"); assert.equal(veilig.regels[0].ip, undefined);
});

test("wie heeft toegang: een controleur kijkt, de eigenaar trekt in", async () => {
  const d = ok(await call("GET", "/api/toegang", undefined, tim)), s = d.delen[0];
  assert.equal(d.beheer, false); assert.deepEqual([s.van, s.met, s.soort, s.wijzigen, s.open], ["Sanne", "Tim", "calendar", false, false]);
  const album = ok(await call("POST", "/api/albums", { name: "Geheim album" }, sanne)).id;
  db.prepare("INSERT INTO album_links (id,user_id,album_id,token_hash,expires,created) VALUES ('l1',?,?,'h',?,1)").run(sanneId, album, Date.now() + 1e6);
  assert.equal(ok(await call("GET", "/api/toegang")).links[0].soort, "album");
  ok(await call("DELETE", `/api/toegang/delen/${s.id}`, undefined, tim), 403);
  ok(await call("DELETE", `/api/toegang/delen/${s.id}`)); ok(await call("DELETE", `/api/toegang/delen/${s.id}`), 404);
  ok(await call("DELETE", "/api/toegang/album/l1")); ok(await call("DELETE", "/api/toegang/constructor/x"), 404);
  const na = ok(await call("GET", "/api/toegang")); assert.deepEqual([na.beheer, na.delen.length, na.links.length], [true, 0, 0]);
  assert.ok((await soorten()).includes("Owner ingetrokken Sanne calendar"));
  assert.match((await call("GET", "/api/meldingen", undefined, sanne)).body, /stopte iets wat jij deelde/);
});

test("wie weg is heeft geen rol meer, en het logboek weet nog wie het was", async () => {
  ok(await call("DELETE", `/api/users/${sanneId}`, { confirm: "sanne" }));
  assert.equal(rolVan(sanneId).rol, "lid"); assert.equal(db.prepare("SELECT COUNT(*) FROM rollen WHERE user_id=?").pluck().get(sanneId), 0);
  const l = await soorten(); assert.ok(l.includes("Owner persoon-weg Sanne Sanne (sanne@fundament.test)"), l.join(" | ")); assert.ok(l.includes("Sanne deelt Tim calendar"));
});

test("het logboek blijft klein, en wacht tot elke server het kent", async () => {
  const n = () => db.prepare("SELECT COUNT(*) FROM cloud_log").pluck().get() as number;
  schrijf(1, { soort: "rol", over: timId }, Date.now() - 400 * 864e5); assert.equal(db.prepare("SELECT COUNT(*) FROM cloud_log WHERE at < ?").pluck().get(Date.now() - 366 * 864e5), 1);
  schrijf(1, { soort: "rol", over: timId }); assert.equal(db.prepare("SELECT COUNT(*) FROM cloud_log WHERE at < ?").pluck().get(Date.now() - 366 * 864e5), 0);
  assert.ok(n() < MAX_REGELS);
  const was = runtime.featureMissing, voor = n(); (runtime as any).featureMissing = (f: string) => f === "rollen-v1";
  try { ok(await call("PUT", `/api/users/${timId}/rol`, { rol: "betaler" }), 409); schrijf(1, { soort: "rol" }); assert.equal(n(), voor); } finally { (runtime as any).featureMissing = was; }
});

test("soort gebruik zet onderdelen aan; wat je zelf koos blijft staan", async () => {
  registreerOnderdeel({ id: "proef-klanten", naam: "Klanten", uitleg: "Proef", voor: ["zelfstandige", "bedrijf"] }); assert.throws(() => registreerOnderdeel({ id: "proef-klanten", naam: "", uitleg: "", voor: [] }));
  const aan = async () => ok(await call("GET", "/api/me", undefined, tim)).user.onderdelen.includes("proef-klanten");
  const deur = async () => { let code = 200; await requireOnderdeel("proef-klanten")({ userId: 1 } as any, { code: (c: number) => { code = c; return { send: () => {} }; } } as any); return code; };
  assert.equal(await aan(), false); assert.equal(await deur(), 404);
  const vraag = async (t: string) => ok(await call("GET", "/api/inrichten", undefined, t)).stappen.some((d: any) => d.id === "gebruik" && d.stand === "open"); assert.deepEqual([await vraag(owner), await vraag(tim)], [true, false]);
  ok(await call("PUT", "/api/gebruik", { soort: "zelfstandige" }, tim), 403);
  assert.equal(ok(await call("PUT", "/api/gebruik", { soort: "zelfstandige" })).soort, "zelfstandige"); assert.equal(await aan(), true); assert.equal(await deur(), 200); assert.equal(await vraag(owner), false);
  ok(await call("PUT", "/api/gebruik", { onderdelen: { "proef-klanten": false } })); ok(await call("PUT", "/api/gebruik", { soort: "bedrijf" })); assert.equal(await aan(), false);
  ok(await call("PUT", "/api/gebruik", { onderdelen: { "proef-klanten": true } })); setSetting("onderdelen_dienst", '{"proef-klanten":false}'); assert.equal(await aan(), false); setSetting("onderdelen_dienst", "");
  ok(await call("PUT", "/api/gebruik", { onderdelen: { bestaatniet: true } }), 400); ok(await call("PUT", "/api/gebruik", { soort: "iets" }), 400);
  setSetting("soort_gebruik", "nieuwer"); assert.equal(ok(await call("GET", "/api/gebruik")).soort, null);
});

test("het logboek kent ook iemand van buiten, en iedereen kan zijn eigen regels lezen", () => {
  schrijf("Hulp van je aanbieder", { soort: "rol", over: timId, detail: "lid" });
  const [r] = lees({ over: timId, aantal: 1 }).regels; assert.deepEqual([r.wie, r.buiten, r.over], ["Hulp van je aanbieder", true, "Tim"]);
  assert.equal(lees({ over: 99, aantal: 5 }).regels.length, 0);
});

test("instellingen met lagen: verplicht wint van boven, anders telt je eigen keuze", async () => {
  registreerInstelling({ id: "proef-link", naam: "Proef", uitleg: "", soort: "aan", standaard: true, strengst: (a, b) => a && b });
  const g = (id: number) => { db.prepare("INSERT INTO users (id,name,status,session_gen,created,updated) VALUES (?,'G','active',0,1,1)").run(id); db.prepare("INSERT INTO groepen (user_id,created) VALUES (?,1)").run(id); db.prepare("INSERT INTO groep_leden (groep_id,user_id,sinds) VALUES (?,?,1)").run(id, timId); };
  g(901); g(902);
  const nu = () => { const r = geldt("proef-link", timId); return [r.waarde, r.stand, r.laag]; };
  assert.deepEqual(nu(), [true, "vrij", "standaard"]);
  ok(await call("PUT", "/api/beleid", { id: "proef-link", stand: "voor", waarde: false })); assert.deepEqual(nu(), [false, "voor", "cloud"]);
  ok(await call("PUT", "/api/beleid/mij", { id: "proef-link", waarde: true }, tim)); assert.deepEqual(nu(), [true, "voor", "persoon"]);
  zetBeleid("groep:901", { "proef-link": { stand: "verplicht", waarde: true } }); zetBeleid("groep:902", { "proef-link": { stand: "verplicht", waarde: false } }); assert.deepEqual(nu(), [false, "verplicht", "groep"]);
  ok(await call("PUT", "/api/beleid/mij", { id: "proef-link", waarde: true }, tim), 403);
  zetBeleid("dienst", { "proef-link": { stand: "verplicht", waarde: true } }); assert.deepEqual(nu(), [true, "verplicht", "dienst"]);
  ok(await call("PUT", "/api/beleid", { id: "proef-link", stand: "vrij" }), 403); assert.equal(ok(await call("GET", "/api/beleid")).instellingen.find((i: { id: string }) => i.id === "proef-link").dienst.waarde, true);
  ok(await call("PUT", "/api/beleid", { id: "proef-link", stand: "voor", waarde: "ja" }), 403); zetBeleid("dienst", { "proef-link": null });
  ok(await call("PUT", "/api/beleid", { id: "proef-link", stand: "voor", waarde: "ja" }), 400); ok(await call("GET", "/api/beleid", undefined, tim), 403);
});

test("een onderdeel meldt aan wat er bij vertrek gewist of overgedragen wordt", () => {
  db.exec("CREATE TABLE proef_uren (user_id INTEGER, n INTEGER); CREATE TABLE proef_keuze (user_id INTEGER)");
  registreerVertrek({ id: "proef-uren", naam: "Uren", tabellen: ["proef_uren"] }); registreerVertrek({ id: "proef-keuze", naam: "Keuze", tabellen: ["proef_keuze"], eigen: true });
  db.exec(`INSERT INTO proef_uren VALUES (${timId}, 5); INSERT INTO proef_keuze VALUES (${timId})`);
  draagOver(timId, 1); assert.equal(db.prepare("SELECT n FROM proef_uren WHERE user_id=1").pluck().get(), 5); assert.equal(db.prepare("SELECT user_id FROM proef_keuze").pluck().get(), timId);
  deleteUserData(timId); assert.equal(db.prepare("SELECT COUNT(*) FROM proef_keuze").pluck().get(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM groep_leden WHERE user_id=?").pluck().get(timId), 0);
});
