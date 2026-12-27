/** Inloggen bij Google met de aanmelding van je aanbieder (src/broker/google.ts en src/koppelingen/viadienst.ts), en intrekken bij het ontkoppelen (intrekken.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepDrive } from "./helpers/google-drive.js";
import { proefDienst } from "./helpers/dienst.js";
import { GOOGLE as BIJ_DIENST } from "../src/broker/google.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gknop-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { koppeling } = await import("../src/koppelingen/index.js"), { dicht, veldenVan } = await import("../src/koppelingen/basis.js");
const { onthoudKnop } = await import("../src/koppelingen/viadienst.js");

const PRIVACY = "https://aanbieder.test/privacy", logboek: string[] = [], echt = console.error;
let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, d: Awaited<ReturnType<typeof proefDienst>>, token = "", eva = "", bea: ReturnType<typeof d.klant>, cas: ReturnType<typeof d.klant>;
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.bea.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const zet = (o: object, code = 200) => d.api("PUT", "/v1/admin/google", { stand: "aan", proef: "", id: "client-1", geheim: "", ...o }, eva).then((r) => { assert.equal(r.status, code, r.text); return r.json; });
const melding = async (k: typeof bea) => (await d.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, storageUsedBytes: 1, users: 1, nodes: [] }, k.cloud)).google;
const google = async (id = "google-agenda") => (await doe("GET", "/api/koppelingen")).diensten.find((x: { id: string }) => x.id === id);
const rij = (id: string) => db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(id) as never, velden = (id: string) => veldenVan(rij(id));
/** Iemand geeft bij Google toestemming en komt terug bij de Dienst. */
const bijDienst = async (adres: string, zonder?: RegExp) => { const r = await fetch(d.url + g.log(adres, zonder), { redirect: "manual" }), tekst = await r.text(); return { status: r.status, tekst, kop: r.headers, naar: /class="knop" href="([^"]+)"/.exec(tekst)?.[1].replace(/&#38;/g, "&") ?? "" }; };
const meldAan = async (id: string, zonder?: RegExp) => { const { adres } = await doe("POST", `/api/koppelingen/${id}/aanmelden`), { naar } = await bijDienst(adres, zonder), u = new URL(naar), p = await app.inject({ method: "GET", url: u.pathname + u.search }); assert.equal(p.statusCode, 200, p.body); return doe("POST", `/api/koppelingen/${id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] }); };
const nieuw = () => doe("POST", "/api/koppelingen", { dienst: "google-agenda", velden: {}, zelfde: true });

before(async () => {
  console.error = (...a: unknown[]) => { logboek.push(a.map(String).join(" ")); };
  g = await nepDrive(); Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, intrekken: `${g.basis}/revoke`, basis: g.basis, mensen: g.basis, taken: g.basis }); Object.assign(BIJ_DIENST, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token` });
  g.account.agenda("ik@voorbeeld.test", "Privé", { primary: true }); lokaalVoorTests(true);
  d = await proefDienst({ BROKER_PRIVACY_URL: PRIVACY }); eva = d.medewerker("eigenaar", "Eva").auth; bea = d.klant("bea"); cas = d.klant("cas");
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); setSetting("dienst_report", JSON.stringify({ url: `${d.url}/`, orderId: bea.order, token: bea.cloud.slice(6) }));
});
after(async () => { console.error = echt; lokaalVoorTests(false); await app.close(); await d.stop(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de knop is dicht tot de aanbieder hem openzet, en het geheim komt nooit terug", async () => {
  assert.equal(await melding(bea), null); onthoudKnop({ ok: true }); assert.equal((await google()).knop, null); assert.equal((await google()).zelfde, false);
  assert.match((await zet({ id: "" }, 400)).error, /Client ID/); assert.match((await zet({ stand: "proef", geheim: g.staat.geheim }, 400)).error, /domein/); assert.equal((await zet({ stand: "soms" }, 400)).error, "Kies voor wie de knop is");
  assert.equal((await d.api("PUT", "/v1/admin/google", { stand: "uit" }, d.medewerker("support", "Hanna").auth)).status, 403);
  // Eerst alleen voor één cloud, om te proberen.
  const b = await zet({ stand: "proef", proef: "cloud.Bea.test", geheim: g.staat.geheim }); assert.deepEqual([b.stand, b.proef, b.heeftGeheim, b.terug, b.privacy], ["proef", "bea.test", true, `${d.url}/google/terug`, PRIVACY]); assert.doesNotMatch(JSON.stringify(b), new RegExp(g.staat.geheim));
  assert.doesNotMatch(JSON.stringify(d.db.prepare("SELECT * FROM settings").all()), new RegExp(g.staat.geheim), "versleuteld bewaard");
  assert.equal(await melding(cas), null); assert.deepEqual(await melding(bea), { privacy: PRIVACY }); assert.equal((await d.api("POST", `/v1/orders/${cas.order}/google/begin`, {}, cas.cloud)).status, 404);
  assert.match((await zet({ id: "client-2" }, 400)).error, /Client secret/); assert.equal((await zet({ geheim: "" })).heeftGeheim, true, "leeg laten verandert het niet"); assert.deepEqual(await melding(cas), { privacy: PRIVACY });
});

test("zonder privacyverklaring kan de knop niet open", async () => {
  const p = await proefDienst(); try {
    const auth = p.medewerker("eigenaar", "Eva").auth, body = { stand: "aan", id: "client-1", geheim: "een-geheim" }; assert.match((await p.api("PUT", "/v1/admin/google", body, auth)).json.error, /privacyverklaring/);
    const voorbeeld = async () => (await p.ok("POST", "/v1/admin/juridisch/privacy/voorbeeld", {}, auth).catch(() => p.ok("GET", "/v1/admin/juridisch/privacy/voorbeeld", undefined, auth))).body as string;
    assert.doesNotMatch(await voorbeeld(), /Google/); await p.ok("PUT", "/v1/admin/google", { ...body, stand: "uit" }, auth); assert.match(await voorbeeld(), /## 10\. Je gegevens van Google[\s\S]*Limited Use/);
  } finally { await p.stop(); }
});

let eerste = "";
test("inloggen zonder iets in te vullen: smalle rechten, langs de Dienst, en die laat zien naar welke cloud het gaat", async () => {
  onthoudKnop({ google: await melding(bea) }); assert.equal(getSetting("dienst_google"), PRIVACY);
  const x = await google(); assert.deepEqual([x.knop, x.zelfde], [{ privacy: PRIVACY }, true]); const drive = await google("google-drive"); assert.deepEqual([drive.knop, drive.zelfde], [null, false], "Drive gaat hier nooit mee");
  const k = await nieuw(); eerste = k.id; assert.deepEqual([k.aanmelden, k.zelfIngelogd, k.velden], [true, true, { id: "" }]);
  const { adres, manier } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), q = new URL(adres).searchParams; assert.equal(manier, "terug");
  assert.deepEqual(q.get("scope")!.split(" ").map((s) => s.split("/").pop()), ["openid", "email", "calendar.calendarlist.readonly", "calendar.events.readonly", "contacts.readonly", "tasks.readonly"]);
  assert.deepEqual([q.get("client_id"), q.get("redirect_uri"), q.get("code_challenge_method"), q.get("access_type")], ["client-1", `${d.url}/google/terug`, "S256", "offline"]); assert.ok(!adres.includes(bea.order), "het nummer van de klant staat niet leesbaar in het adres");

  const p = await bijDienst(adres); assert.equal(p.status, 200); assert.match(p.tekst, /<p class="cloud">cloud\.bea\.test<\/p>/); assert.deepEqual([p.kop.get("cache-control"), p.kop.get("referrer-policy")], ["no-store", "no-referrer"]);
  const naar = new URL(p.naar); assert.equal(naar.origin + naar.pathname, "https://cloud.bea.test/api/koppelingen/terug");
  // Een ander met een eigen cloud heeft niets aan een code die hij onderweg ziet.
  const gepakt = new URL((await bijDienst((await doe("POST", `/api/koppelingen/${k.id}/aanmelden`)).adres)).naar).searchParams.get("code")!, poging = await d.ok("POST", `/v1/orders/${cas.order}/google/toegang`, { grant_type: "authorization_code", code: gepakt, code_verifier: "x".repeat(64) }, cas.cloud);
  assert.deepEqual(poging, { status: 400, antwoord: { error: "invalid_grant" } });

  const af = await meldAan(k.id); assert.deepEqual([af.fout, af.naam, af.aanmelden], [null, "Google, ik@voorbeeld.test", false]); const v = velden(k.id); assert.ok(v._vernieuw && v._toegang); assert.equal(v.id, undefined); assert.equal((await google("google-drive")).zelfde, false, "ook niet als je al bent ingelogd");
  assert.doesNotMatch(JSON.stringify(await doe("GET", "/api/koppelingen")), new RegExp(v._vernieuw));
});

test("de Dienst bewaart en logt niets van wat er langskomt", async () => {
  const v = velden(eerste), alles = (d.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]).map((t) => JSON.stringify(d.db.prepare(`SELECT * FROM "${t}"`).all())).join("\n") + logboek.join("\n");
  for (const s of [v._vernieuw, v._toegang, "ik@voorbeeld.test", "4/"]) assert.ok(!alles.includes(`"${s}`) && !logboek.join().includes(s), s);
});

test("op de terugweg: niets doen bij een adres dat niet klopt of zonder toestemming", async () => {
  const terug = async (q: Record<string, string>) => { const r = await fetch(`${d.url}/google/terug?${new URLSearchParams(q)}`), t = await r.text(); assert.equal(r.status, 400); assert.doesNotMatch(t, /href/); return t; };
  assert.match(await terug({ code: "4/x", state: "verzonnen" }), /Dit duurde te lang/); assert.match(await terug({}), /Dit duurde te lang/);
  const { adres } = await doe("POST", `/api/koppelingen/${eerste}/aanmelden`), state = new URL(adres).searchParams.get("state")!; assert.match(await terug({ error: "access_denied", state }), /geen toestemming/);
  const oud = Date.now; Date.now = () => oud() + 11 * 60_000; try { assert.match(await terug({ code: "4/x", state }), /Dit duurde te lang/); } finally { Date.now = oud; }
  const en = await (await fetch(`${d.url}/google/terug?${new URLSearchParams({ code: "4/x", state })}`, { headers: { "accept-language": "en" } })).text(); assert.match(en, /Is this your cloud\?/); assert.match(en, /cloud\.bea\.test/); assert.doesNotMatch(en, /Sluit|gaan naar/);
  const b = (o: object) => d.api("POST", `/v1/orders/${bea.order}/google/toegang`, o, bea.cloud).then((r) => r.status); assert.deepEqual([await b({}), await b({ grant_type: "client_credentials" }), await b({ grant_type: "refresh_token" })], [400, 400, 400]);
  assert.equal((await d.api("POST", `/v1/orders/${bea.order}/google/toegang`, {}, cas.cloud)).status, 403, "alleen met de sleutel van die cloud");
});

/** Vraagt iets aan Google met een toegang die verlopen is. */
const verlopen = async () => { db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(eerste, { ...velden(eerste), _tot: "1" }), eerste); return koppeling(1, eerste).haal(`${g.basis}/calendar/v3/users/me/calendarList`); };
test("vernieuwen gaat ook langs de Dienst, en een storing daar kost je de aanmelding niet", async () => {
  const oud = velden(eerste)._toegang; assert.equal((await verlopen()).status, 200); assert.notEqual(velden(eerste)._toegang, oud);
  const fout = () => db.prepare("SELECT fout FROM koppelingen WHERE id = ?").pluck().get(eerste);
  BIJ_DIENST.token = "http://127.0.0.1:1/token"; await assert.rejects(verlopen(), /kan nu niet via je aanbieder/); assert.equal(fout(), null); BIJ_DIENST.token = `${g.basis}/token`;
  const geheim = g.staat.geheim; g.staat.geheim = "gewijzigd-bij-google"; await assert.rejects(verlopen(), /kan nu niet via je aanbieder/); assert.equal(fout(), null, "een fout van de aanbieder is niet jouw fout"); g.staat.geheim = geheim;
  await zet({ stand: "uit" }); await assert.rejects(verlopen(), /kan nu niet via je aanbieder/); await zet({}); assert.equal((await verlopen()).status, 200);
  setSetting("dienst_report", ""); await assert.rejects(verlopen(), /die heeft deze cloud niet meer/); assert.equal((await google()).knop, null); setSetting("dienst_report", JSON.stringify({ url: d.url, orderId: bea.order, token: bea.cloud.slice(6) }));
});

test("één van de twee vinkjes voor je agenda: dan hoor je dat ze samen horen", async () => {
  const k = await nieuw(), af = await meldAan(k.id, /events/); assert.match(af.fout, /twee vinkjes bij elkaar/); assert.equal((await meldAan(k.id)).fout, null);
  // Wie voor deze wijziging inlogde, houdt het bredere recht.
  db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(k.id, { ...velden(k.id), _mag: "openid https://www.googleapis.com/auth/calendar.readonly" }), k.id); assert.equal((await doe("POST", `/api/koppelingen/${k.id}/test`)).fout, null);
  // Zolang een andere koppeling hetzelfde account gebruikt, blijft de toegang staan.
  assert.deepEqual(await doe("DELETE", `/api/koppelingen/${k.id}`), { ok: true, ingetrokken: true }); assert.equal(g.staat.ingetrokken.length, 0); assert.equal((await verlopen()).status, 200);
});

test("ontkoppelen trekt de toegang bij Google in; lukt dat niet, dan hoor je het", async () => {
  const was = velden(eerste)._vernieuw; assert.deepEqual(await doe("DELETE", `/api/koppelingen/${eerste}`), { ok: true, ingetrokken: true }); assert.deepEqual(g.staat.ingetrokken, [was]); assert.equal(g.staat.vernieuw.size, 0);
  const k = await nieuw(); await meldAan(k.id); g.staat.storing = "druk"; assert.equal((await doe("DELETE", `/api/koppelingen/${k.id}`)).ingetrokken, false); g.staat.storing = "";
  // Trok iemand hem daar zelf al in, dan is het goed.
  const z = await nieuw(); await meldAan(z.id); g.staat.vernieuw.clear(); assert.equal((await doe("DELETE", `/api/koppelingen/${z.id}`)).ingetrokken, true); const n = await nieuw(); assert.equal((await doe("DELETE", `/api/koppelingen/${n.id}`)).ingetrokken, true, "nooit ingelogd"); assert.equal(g.staat.ingetrokken.length, 1);
});

test("met een eigen project kan het ook nog, en gaat iemand weg, dan ook zijn toegang bij Google", async () => {
  const eigen = token, { user } = await doe("POST", "/api/users", { name: "Kim", localpart: "kim", password: "nog-een-lang-wachtwoord", invite: false }); token = (await doe("POST", "/api/login", { user: "kim", password: "nog-een-lang-wachtwoord" })).token;
  const k = await doe("POST", "/api/koppelingen", { dienst: "google-agenda", velden: { id: "client-1", geheim: g.staat.geheim } }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`); assert.equal(new URL(adres).searchParams.get("redirect_uri"), "https://cloud.bea.test/api/koppelingen/terug");
  const p = await app.inject({ method: "GET", url: g.log(adres) }); assert.equal((await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] })).fout, null); const v = velden(k.id)._vernieuw;
  token = eigen; await doe("DELETE", `/api/users/${user.id}`, { confirm: "kim" }); for (let i = 0; i < 50 && g.staat.ingetrokken.at(-1) !== v; i++) await new Promise((r) => setTimeout(r, 20)); assert.equal(g.staat.ingetrokken.at(-1), v);
});
