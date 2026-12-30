/**
 * Technisch beheer (src/techniek): wie het krijgt en kwijtraakt, dat een beheerder de cloud ook echt draaiend houdt, en waar het ophoudt: de grens op de
 * kosten, de tweede inlogstap, en wat altijd van de eigenaar blijft. Dat een beheerder nergens bij iemands gegevens komt meet techniek-dicht.test.ts.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-techniek-")), PW = "long-test-password", DAG = 864e5;
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "tech.test", MAIL_FROM: "owner@tech.test" });
const { buildApp } = await import("../src/server.js"), { nepCluster } = await import("./helpers/nepcluster.js"), { setPassword, createToken } = await import("../src/auth.js"), { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js"), { runtime } = await import("../src/cluster/runtime.js"), { bewakingBron } = await import("../src/bewaking.js"), { clusterHealth } = await import("../src/settingsRoutes.js");
const health = await import("../src/health.js");
const { techniekRonde } = await import("../src/techniek/index.js"), { gebruikt, reserveer, technici, technisch } = await import("../src/techniek/stand.js"), { opnieuw } = await import("../src/techniek/gezond.js");
const { zetRol } = await import("../src/rechten/stand.js"), { meld } = await import("../src/meldingen/index.js");
const nep = await nepCluster(), { svc, rij } = nep;
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", sanneId = 0, tim = "", timId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: Awaited<ReturnType<typeof call>>, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token as string] as const; };
const geef = async (wie: number, tot: number | null = null) => ok(await call("PUT", "/api/techniek", { wie, tot }));
const stap = (wie: number) => db.prepare("INSERT OR REPLACE INTO user_mfa (user_id, secret, recovery, updated) VALUES (?, 'x', '[]', 1)").run(wie);
const doe = async (body: object, code = 200, token = sanne) => ok(await call("POST", "/api/techniek/doe", body, token), code);
const beheer = async () => ok(await call("GET", "/api/techniek/beheer", undefined, sanne));
const titels = (wie: number, soort = "veilig.techniek") => db.prepare("SELECT titel FROM meldingen WHERE user_id = ? AND soort = ? ORDER BY id").pluck().all(wie, soort) as string[];
const log = () => (db.prepare("SELECT wie, detail FROM cloud_log WHERE soort = 'techniek-doet' ORDER BY at, id").all() as { wie: number; detail: string }[]).map((r) => (r.wie === sanneId ? r.detail : `${r.wie}: ${r.detail}`));
const klus = () => db.prepare("SELECT type, params FROM cluster_jobs ORDER BY created, rowid").all().map((j: any) => ({ type: j.type, ...JSON.parse(j.params) }));

before(async () => { app = await buildApp(); setPassword(PW); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim"); });
beforeEach(() => {
  db.exec("DELETE FROM meldingen; DELETE FROM cloud_log; DELETE FROM cluster_jobs; DELETE FROM cluster_events; DELETE FROM user_mfa; DELETE FROM rechten; DELETE FROM rollen; DELETE FROM settings WHERE key LIKE 'techniek_%' OR key LIKE 'plaats_%' OR key LIKE 'onderhoud%' OR key LIKE 'release_%' OR key = 'cluster_mode'");
  nep.leeg(); setClusterService(svc); delete clusterHealth.fix; delete bewakingBron.herstart; opnieuw();
  health.net.resolver = { resolveMx: async () => [], resolveTxt: async () => [], resolve4: async () => [], reverse: async () => [] } as never; health.net.tlsDaysLeft = async () => 60;
});
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar geeft het, met een einddatum als hij wil, en iedereen die het aangaat hoort het", async () => {
  ok(await call("PUT", "/api/techniek", { wie: sanneId }, sanne), 403); ok(await call("PUT", "/api/techniek", { wie: 1 }), 400); ok(await call("PUT", "/api/techniek", { wie: 999 }), 400); ok(await call("PUT", "/api/techniek", { wie: sanneId, tot: 5 }), 400);
  const niets = ok(await call("GET", "/api/techniek", undefined, sanne)); assert.deepEqual([niets.eigenaar, niets.mag, niets.wie, niets.kan], [false, false, undefined, undefined], "een ander ziet niet wie het doet");
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.techniek, undefined);

  const tot = Date.now() + 40 * DAG, d = await geef(sanneId, tot);
  assert.deepEqual(d.wie, [{ id: sanneId, naam: "Sanne", tot, via: null, stap: false }]); assert.deepEqual(d.kan.map((p: any) => p.id), [timId]);
  assert.deepEqual(titels(1), ["Sanne doet nu het technisch beheer"]); assert.deepEqual(titels(sanneId), ["Je doet nu het technisch beheer van deze cloud"]);
  await new Promise((r) => setTimeout(r, 300)); assert.match((await call("GET", "/api/mail/messages")).body, /Sanne doet nu het technisch beheer/, "ook in het postvak");
  assert.equal(ok(await call("GET", "/api/me", undefined, sanne)).user.techniek, true); assert.equal(ok(await call("GET", "/api/me")).user.techniek, undefined);
  techniekRonde(); assert.equal(titels(1).length, 1, "één keer"); ok(await call("PUT", "/api/techniek", { wie: sanneId }), 400);

  assert.deepEqual(ok(await call("DELETE", `/api/techniek/${sanneId}`)).wie, []); assert.equal(titels(1).at(-1), "Sanne doet het technisch beheer niet meer"); ok(await call("GET", "/api/techniek/beheer", undefined, sanne), 403); ok(await call("DELETE", `/api/techniek/${sanneId}`), 404);
  ok(await call("DELETE", "/api/techniek/1"), 404); ok(await call("DELETE", `/api/techniek/${timId}`, undefined, sanne), 403);
  // Na de einddatum houdt het vanzelf op, en ook dan komt er bericht.
  await geef(sanneId, tot); db.prepare("UPDATE rollen SET tot = ? WHERE user_id = ?").run(Date.now() - 1, sanneId); ok(await call("GET", "/api/techniek/beheer", undefined, sanne), 403);
  const eerder = titels(1).length; techniekRonde(); assert.deepEqual(titels(1).slice(eerder), ["Sanne doet het technisch beheer niet meer"]);
});

test("ook als het via Rechten, een groep of een eigen rol komt, hoort de eigenaar het en stopt het hier", async () => {
  ok(await call("PUT", `/api/rechten/van/${sanneId}`, { punt: "recht-techniek", mag: true })); techniekRonde(); assert.deepEqual(titels(1), ["Sanne doet nu het technisch beheer"]);
  assert.equal(ok(await call("GET", "/api/techniek")).wie[0].via, "apart"); ok(await call("DELETE", `/api/techniek/${sanneId}`)); assert.ok(!technisch(sanneId));
  const groep = ok(await call("POST", "/api/groepen", { naam: "ICT", leden: [{ id: timId }] })).id; ok(await call("PUT", `/api/rechten/van/${groep}`, { punt: "recht-techniek", mag: true }));
  assert.ok(technisch(timId)); assert.ok(!technici().includes(groep)); assert.equal(ok(await call("GET", "/api/techniek")).wie[0].via, "groep");
  assert.deepEqual(ok(await call("DELETE", `/api/techniek/${timId}`)).wie, []); assert.ok(!technisch(timId), "een nee voor de persoon zelf gaat voor de groep");
  ok(await call("DELETE", `/api/groepen/${groep}`, { confirm: "ICT" }));
  // Heeft iemand al een andere rol, dan raakt hij die niet ongemerkt kwijt.
  zetRol(timId, "controleur", null); assert.match(ok(await call("PUT", "/api/techniek", { wie: timId }), 409).error, /heeft al de rol Controleur/); zetRol(timId, "lid", null);
});

test("nooit voor een gast of een kind, en noodhulp is iets anders", async () => {
  const gezin = ok(await call("POST", "/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: timId }] })).id; zetRol(timId, "techniek", null); assert.ok(technisch(timId));
  for (const [tabel, zet] of [["gasten", "INSERT INTO gasten (user_id, email, tot, door, created) VALUES (?, 'g@x.test', NULL, 1, 1)"], ["kinderen", "INSERT INTO kinderen (user_id, niveau, mail, buiten, stil_aan, stil_van, stil_tot, sinds, door) VALUES (?, 'jong', 'goed', 'vragen', 0, '20:00', '07:00', 1, 1)"]]) {
    db.prepare(zet).run(timId); assert.ok(!technisch(timId), tabel); assert.ok(!technici().includes(timId)); ok(await call("GET", "/api/techniek/beheer", undefined, tim), 403); ok(await call("PUT", "/api/techniek", { wie: timId }), 400); db.exec(`DELETE FROM ${tabel}`);
  }
  zetRol(timId, "lid", null); ok(await call("DELETE", `/api/groepen/${gezin}`, { confirm: "Thuis" }));
  ok(await call("PUT", "/api/noodhulp", { wie: timId, password: PW })); ok(await call("POST", "/api/noodhulp/vraag", {}, tim)); ok(await call("POST", "/api/noodhulp/ja")); ok(await call("GET", "/api/noodhulp/beheer", undefined, tim));
  assert.ok(!technisch(timId)); ok(await call("GET", "/api/techniek/beheer", undefined, tim), 403); ok(await call("PUT", "/api/noodhulp", { wie: null, password: PW }));
});

test("kijken kan meteen, iets doen pas met een tweede inlogstap", async () => {
  await geef(sanneId); assert.equal((await beheer()).soort, "eigen");
  const r = await doe({ wat: "herstart", server: "n2" }, 403); assert.equal(r.tweedeStap, true); assert.deepEqual(klus(), []);
  stap(sanneId); await doe({ wat: "herstart", server: "n2" }); assert.deepEqual(klus(), [{ type: "herstart", nodeId: "n2" }]); await doe({ wat: "herstart", server: "n2" }, 403, tim);
});

test("de cloud draaiend houden: servers, back-ups, versie en herstellen, en alles komt in het logboek", async () => {
  await geef(sanneId); stap(sanneId); db.exec("DELETE FROM meldingen");
  const vrijmaken = () => db.exec("UPDATE cluster_jobs SET status = 'done'"), b = await beheer();
  assert.deepEqual(b.servers.map((n: any) => [n.id, n.soort, n.hoofd, n.stand, n.bedrag]), [["n1", "data", true, "goed", 5], ["n2", "data", false, "goed", 5], ["n3", "data", false, "goed", 5], ["w1", "witness", false, "goed", 5], ["w2", "witness", false, "goed", 5]]);
  assert.deepEqual(Object.keys(b.servers[1].kan), ["herstart", "hoofd", "vernieuw", "groter", "weg"]); assert.equal(b.servers[0].kan.hoofd, undefined, "die is het al");

  await doe({ wat: "herstart", server: "n2" }); await doe({ wat: "vernieuw", server: "n2" }, 409); vrijmaken();
  await doe({ wat: "vernieuw", server: "n2" }); vrijmaken(); await doe({ wat: "hoofd", server: "n2" }); assert.deepEqual(nep.hoofd, ["n2"]); await doe({ wat: "hoofd", server: "w1" }, 409);
  await doe({ wat: "backup" }); await doe({ wat: "backup" }, 409); await doe({ wat: "test" }); await doe({ wat: "test" }, 409); vrijmaken();
  assert.deepEqual(klus(), [{ type: "herstart", nodeId: "n2" }, { type: "move", nodeId: "n2", to: { provider: "proef", region: "b", size: "klein", country: "NL", kind: "data" } }, { type: "snapshot" }, { type: "drill", stores: ["opslag"] }]);

  const gedaan: string[] = []; clusterHealth.fix = async (a) => { gedaan.push(a); return "Gelukt"; }; await doe({ wat: "dns:publish" }); assert.deepEqual(gedaan, ["dns:publish"]);
  let opnieuwAan = 0; bewakingBron.herstart = () => { opnieuwAan++; }; await doe({ wat: "herstart-cloud" }); await new Promise((r) => setTimeout(r, 1500)); assert.equal(opnieuwAan, 1);
  await doe({ wat: "spawn" }, 400); await doe({ wat: "bijwerken" }, 400); await doe({ wat: "terug", versie: "1.0" }, 409); await doe({ wat: "proef-door" }, 409);

  assert.deepEqual(log(), ["herstart|Proef Bb", "vernieuw|Proef Bb", "hoofd|Proef Bb", "backup", "test", "dns:publish", "herstart-cloud"]);
  assert.deepEqual(titels(1, "cloud.techniek"), ["Sanne vervangt een server"], "alleen wat je servers of kosten verandert");
  assert.deepEqual(ok(await call("GET", "/api/techniek")).laatst.slice(-1).map((x: any) => [x.naam, x.wat]), [["Sanne", "hoofd|Proef Bb"]]);
});

test("weghalen kan alleen wat over is, en een eigen server nooit", async () => {
  await geef(sanneId); stap(sanneId); const mag = async (id: string) => (await beheer()).servers.find((n: any) => n.id === id).kan.weg;
  assert.equal(await mag("n3"), true); assert.equal(await mag("w2"), true);
  nep.stil.add("n2"); assert.match(await mag("n3"), /heeft deze server nodig/, "een stille server telt niet mee"); nep.stil.clear();
  await doe({ wat: "weg", server: "n3" }); assert.deepEqual(klus(), [{ type: "remove", nodeId: "n3" }]); db.exec("DELETE FROM cluster_jobs");
  nep.nodes.splice(2, 1); assert.match(await mag("n2"), /heeft deze server nodig/); await doe({ wat: "weg", server: "n2" }, 409);
  nep.nodes.splice(3, 1); assert.match(await mag("w1"), /heeft deze server nodig/); assert.deepEqual(klus(), []);
  nep.nodes.push(rij("thuis", null, { provider: "manual", region: null, size: null })); const t = (await beheer()).servers.find((n: any) => n.id === "thuis"); assert.equal(t.eigen, true); assert.deepEqual(Object.keys(t.kan).filter((k) => ["vernieuw", "weg", "groter"].includes(k)), []);
});

test("wat het extra mag kosten: tot de grens, en daarna alleen de eigenaar", async () => {
  await geef(sanneId); stap(sanneId); ok(await call("PUT", "/api/techniek/grens", { bedrag: 25 }, sanne), 403); ok(await call("PUT", "/api/techniek/grens", { bedrag: 7 }), 400);
  const vrij = async (n: number) => assert.equal(ok(await call("GET", "/api/techniek", undefined, sanne)).grens.vrij, n); await vrij(10);
  const e = ok(await call("GET", "/api/techniek/erbij/data", undefined, sanne)); assert.deepEqual([e.plek, e.bedrag, e.vrij], ["Proef Aa", 6, 10]);
  await doe({ wat: "erbij", soort: "data", bedrag: 4 }, 409); await vrij(10); // duurder dan wat er op het scherm stond
  await doe({ wat: "erbij", soort: "data", bedrag: 6 }); await vrij(4); assert.partialDeepStrictEqual(klus(), [{ type: "spawn", kind: "data", provider: "proef", region: "a", size: "klein" }]);
  await doe({ wat: "erbij", soort: "witness", bedrag: 6 }, 409); await vrij(4); db.exec("DELETE FROM cluster_jobs"); // er loopt al iets
  assert.match((await doe({ wat: "erbij", soort: "witness", bedrag: 6 }, 403)).error, /nu nog € 4,00/); assert.deepEqual(klus(), []);

  const g = ok(await call("GET", "/api/techniek/groter/n2", undefined, sanne)); assert.deepEqual(g.keuzes.map((k: any) => [k.size, k.bedrag, k.erbij]), [["snel", 10, 4], ["groot", 13, 7]]);
  await doe({ wat: "groter", server: "n2", size: "groot", schijf: null, bedrag: 13 }, 403); await doe({ wat: "groter", server: "n2", size: "geheim", schijf: null, bedrag: 1 }, 409); await vrij(4);
  await doe({ wat: "groter", server: "n2", size: "snel", schijf: null, bedrag: 10 }); await vrij(0); assert.equal(klus()[0].type, "spawn");
  // Weghalen geeft geen nieuwe ruimte, de eigenaar wel, en na 30 dagen begint het opnieuw.
  assert.equal(ok(await call("PUT", "/api/techniek/grens", { bedrag: 25 })).grens.vrij, 15); assert.equal(gebruikt(Date.now() + 31 * DAG), 0);
  assert.throws(() => reserveer(sanneId, null), /niet bekend/); reserveer(1, 500); assert.equal(gebruikt(), 10, "de eigenaar heeft geen grens");
  assert.deepEqual(titels(1, "cloud.techniek"), ["Sanne zet er een server bij", "Sanne maakt een server groter"]); assert.ok(db.prepare("SELECT 1 FROM cloud_log WHERE soort = 'techniek-grens'").get());
});

test("een vraag van de cloud: gewoon onderhoud wel, voorgoed iets weggooien niet", async () => {
  await geef(sanneId); stap(sanneId); const v = (id: string, actie: string, meer = {}) => ({ id, actie, titel: `Vraag ${id}`, tekst: "Mag dit?", sinds: 1, ...meer });
  const { mag } = await import("../src/onderhoud/keuze.js"), bron = { getSetting, setSettingRaw: setSetting }; mag(bron, "wissen", { sleutel: "wissen:x", titel: "Oude back-ups weggooien?", tekst: "Voorgoed" });
  const sleutel = db.prepare("SELECT key FROM settings WHERE value LIKE '%Oude back-ups weggooien?%'").pluck().get() as string; assert.deepEqual(titels(sanneId, "cloud.vraag"), [], "de beheerder krijgt dat ook niet te horen");
  setSetting(sleutel, JSON.stringify([v("vervangen:n2", "vervangen"), v("wissen:x", "wissen"), v("herstarten:n3", "herstarten", { altijd: true })]));
  assert.deepEqual((await beheer()).vragen.map((x: any) => x.id), ["vervangen:n2"]);
  await doe({ wat: "vraag-ja", vraag: "wissen:x" }, 404); await doe({ wat: "vraag-ja", vraag: "herstarten:n3" }, 404); await doe({ wat: "vraag-nee", vraag: "vervangen:n2" });
  assert.deepEqual(JSON.parse(getSetting(sleutel)!).map((x: any) => x.antwoord), ["nee", undefined, undefined]); assert.deepEqual((await beheer()).vragen, []);
});

test("de beheerder hoort wat er met de servers is, zonder wat er over mensen in staat", async () => {
  await geef(sanneId);
  meld(1, "cloud.server", { titel: "Een server geeft geen antwoord", tekst: "Kijk even." }); assert.deepEqual(titels(sanneId, "cloud.server"), ["Een server geeft geen antwoord"]); assert.deepEqual(titels(timId, "cloud.server"), []);
  assert.equal(db.prepare("SELECT link FROM meldingen WHERE user_id = ? AND soort = 'cloud.server'").pluck().get(sanneId), "instellingen/techniek");
  db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (1, 'info', 'spawn', 'Er kwam een server bij', '{}'), (2, 'info', 'verslag', 'Mail aan rene@tech.test', '{}'), (3, 'warn', 'spawn', 'Fout bij rene@tech.test met token abcdefabcdefabcdefabcdef0123456789abcdef', '{}')").run();
  const g = (await beheer()).gebeurd; assert.equal(g.length, 2); assert.ok(!/rene@|abcdefabcdef/.test(JSON.stringify(g)), JSON.stringify(g));
});

test("een beheerde of losse cloud, en servers die nog worden bijgewerkt", async () => {
  await geef(sanneId); stap(sanneId);
  svc.cfg.providers.proef.api = "https://dienst.example"; try { const b = await beheer(); assert.equal(b.soort, "beheerd"); assert.deepEqual(b.servers[1].kan, {}); await doe({ wat: "herstart", server: "n2" }, 409); ok(await call("GET", "/api/techniek/erbij/data", undefined, sanne), 409); } finally { delete svc.cfg.providers.proef.api; }
  const oud = runtime.featureMissing; runtime.featureMissing = (f: string) => f === "techniek-v1"; try { await doe({ wat: "backup" }, 503); ok(await call("PUT", "/api/techniek/grens", { bedrag: 0 }), 503); assert.match(ok(await call("GET", "/api/techniek")).dicht, /nog bijgewerkt/); } finally { runtime.featureMissing = oud; }
  setClusterService(null as never); const b = await beheer(); assert.deepEqual([b.soort, b.servers, b.backup], ["los", [], null]); await doe({ wat: "herstart", server: "n2" }, 400); await doe({ wat: "herstart-cloud" }, 400);
});

test("een nieuwe eigenaar hoort wie het al deed", async () => {
  await geef(sanneId); setSetting("techniek_wie", JSON.stringify({ van: 999, wie: [sanneId] })); db.exec("DELETE FROM meldingen"); techniekRonde(); assert.deepEqual(titels(1), ["Sanne doet nu het technisch beheer"]);
});
