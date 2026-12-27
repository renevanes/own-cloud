/** Een bedrijf overzetten met de aanmelding van je aanbieder (src/broker/microsoft.ts en src/bedrijfover/viadienst.ts): alleen een beheerder, alleen naar zijn eigen cloud, en na afloop kan de aanbieder er ook niet meer bij. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BEHEERDERS, PRIVE, RECHTEN } from "../src/bedrijfover/rechten.js";
import { MICROSOFT_INLOG } from "../src/broker/microsoft.js";
import { APP, GEHEIM, nepBedrijf, TENANT } from "./helpers/bedrijf.js";
import { proefDienst } from "./helpers/dienst.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bedrijfdienst-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "bea.test", MAIL_FROM: "bea@bea.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MICROSOFT } = await import("../src/gdrive/onedrive.js");
const { bedrijfRonde, GEDULD } = await import("../src/bedrijfover/index.js");
const { onthoudMicrosoft } = await import("../src/bedrijfover/viadienst.js");
const { vergeet } = await import("../src/bedrijfover/toegang.js");

const PRIVACY = "https://aanbieder.test/privacy", logboek: string[] = [], echt = console.error, rollen = [BEHEERDERS[0]];
let app: Awaited<ReturnType<typeof buildApp>>, b: Awaited<ReturnType<typeof nepBedrijf>>, d: Awaited<ReturnType<typeof proefDienst>>, token = "", eva = "", bea: ReturnType<typeof d.klant>, cas: ReturnType<typeof d.klant>;
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.bea.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const zet = (o: object, code = 200) => d.api("PUT", "/v1/admin/microsoft", { stand: "aan", proef: "", id: APP, geheim: "", ...o }, eva).then((r) => { assert.equal(r.status, code, r.text); return r.json; });
const melding = async (k: typeof bea) => (await d.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, storageUsedBytes: 1, users: 1, nodes: [] }, k.cloud)).microsoft;
const pagina = async (adres: string, code = 200) => { const r = await fetch(adres, { redirect: "manual" }), tekst = await r.text(); assert.equal(r.status, code, tekst); assert.equal(r.headers.get("cache-control"), "no-store"); return { tekst, naar: /class="knop" href="([^"]+)"/.exec(tekst)?.[1].replace(/&#38;/g, "&") ?? "", code: /class="code">([\d ]+)</.exec(tekst)?.[1] ?? "" }; };
/** De hele weg: beginnen in deze cloud, inloggen, akkoord. Geeft de code op het scherm. */
const loop = async (k = bea) => { const { adres } = await d.ok("POST", `/v1/orders/${k.order}/microsoft/begin`, {}, k.cloud); return (await pagina(b.geefAkkoord((await pagina(b.logIn(adres, { rollen }))).naar))).code; };
const vraag = (k: typeof bea, wat: string, body: object = {}) => d.api("POST", `/v1/orders/${k.order}/microsoft/${wat}`, body, k.cloud);

before(async () => {
  console.error = (...a: unknown[]) => { logboek.push(a.map(String).join(" ")); };
  b = await nepBedrijf(); MICROSOFT.basis = b.basis; MICROSOFT_INLOG.basis = b.basis; lokaalVoorTests(true); GEDULD.ms = 0; (await b.persoon("Jan Smit", "jan@bedrijf.test")).bericht("inbox", "Vraag");
  d = await proefDienst({ BROKER_PRIVACY_URL: PRIVACY }); eva = d.medewerker("eigenaar", "Eva").auth; bea = d.klant("bea"); cas = d.klant("cas");
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); setSetting("dienst_report", JSON.stringify({ url: `${d.url}/`, orderId: bea.order, token: bea.cloud.slice(6) }));
});
after(async () => { console.error = echt; lokaalVoorTests(false); await app.close(); await d.stop(); b.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("dicht tot de aanbieder het openzet, en het geheim komt nooit terug", async () => {
  assert.equal(await melding(bea), null); onthoudMicrosoft({ ok: true }); assert.equal((await doe("GET", "/api/bedrijfover")).via, null); assert.equal((await vraag(bea, "begin")).status, 404);
  assert.match((await zet({ id: "" }, 400)).error, /toepassings-ID/); assert.match((await zet({ id: "app" }, 400)).error, /geen toepassings-ID/); assert.equal((await d.api("PUT", "/v1/admin/microsoft", { stand: "uit" }, d.medewerker("support", "Hanna").auth)).status, 403);
  const z = await zet({ stand: "proef", proef: "cloud.Bea.test", geheim: GEHEIM }); assert.deepEqual([z.stand, z.proef, z.heeftGeheim, z.terug, z.vraagt], ["proef", "bea.test", true, `${d.url}/microsoft/terug`, [...RECHTEN]]); assert.ok(!JSON.stringify([z, d.db.prepare("SELECT * FROM settings").all()]).includes(GEHEIM));
  assert.equal(await melding(cas), null); onthoudMicrosoft({ microsoft: await melding(bea) }); assert.deepEqual((await doe("GET", "/api/bedrijfover")).via, { privacy: PRIVACY }); assert.match((await zet({ id: TENANT }, 400)).error, /clientgeheim/); await zet({});
  assert.ok(RECHTEN.every((r) => /\.Read\.All$|\.Read$/.test(r)), "alleen lezen");
});

test("de privacyverklaring krijgt er een hoofdstuk bij", async () => {
  const v = (await d.ok("POST", "/v1/admin/juridisch/privacy/voorbeeld", {}, eva).catch(() => d.ok("GET", "/v1/admin/juridisch/privacy/voorbeeld", undefined, eva))).body as string; assert.match(v, /## 10\. Je bedrijf overzetten van Microsoft 365[\s\S]*Bedrijfstoepassingen/);
});

test("alleen een beheerder van een bedrijf, en hij ziet naar welke cloud het gaat", async () => {
  const { adres } = await doe("POST", "/api/bedrijfover/aanmelden", {}), q = new URL(adres).searchParams; assert.deepEqual([q.get("scope"), q.get("redirect_uri"), q.get("client_id")], ["openid", `${d.url}/microsoft/terug`, APP]); assert.ok(!adres.includes(bea.order));
  assert.match((await pagina(b.logIn(adres), 403)).tekst, /geen beheerder/); assert.match((await pagina(b.logIn(adres, { rollen: ["fe930be7-5e62-47db-91af-98c3a49a38b1"] }), 403)).tekst, /geen beheerder/); assert.match((await pagina(b.logIn(adres, { rollen, tenant: PRIVE }), 400)).tekst, /privéaccount/);
  for (const extra of [{ nonce: "anders" }, { aud: "andere-app" }, { iss: "https://nep.test/v2.0" }, { exp: 1 }]) assert.match((await pagina(b.logIn(adres, { rollen, extra }), 502)).tekst, /geen goed antwoord/);
  const p = await pagina(b.logIn(adres, { rollen })); assert.match(p.tekst, /<p class="cloud">cloud\.bea\.test<\/p>/); assert.ok(p.naar.startsWith(`${b.basis}/${TENANT}/adminconsent?`));
  assert.match((await pagina(b.geefAkkoord(p.naar, false), 400)).tekst, /geen toestemming/); assert.match((await pagina(b.geefAkkoord(p.naar, true, APP), 400)).tekst, /geen toestemming/, "een ander bedrijf dan waar hij beheerder van is");
  // Zelf een antwoord van Microsoft verzinnen helpt niet: zonder eerst in te loggen is er geen bedrijf.
  assert.equal((await fetch(`${d.url}/microsoft/terug?${new URLSearchParams({ state: q.get("state")!, tenant: TENANT, admin_consent: "True" })}`)).status, 400); assert.match((await pagina(`${d.url}/microsoft/terug?state=x&admin_consent=True&tenant=${TENANT}`, 400)).tekst, /Dit duurde te lang/);
});

test("de code koppelt het bedrijf aan één cloud; raden lukt niet", async () => {
  const code = (await loop()).replace(" ", ""), fout = code === "000000" ? "000001" : "000000"; assert.match(code, /^\d{6}$/);
  assert.equal((await vraag(cas, "afronden", { code })).status, 400, "een andere cloud heeft niets aan deze code"); assert.match((await doe("POST", "/api/bedrijfover/code", { code: "12" }, 400)).error, /zes cijfers/);
  for (let i = 0; i < 5; i++) assert.equal((await vraag(bea, "afronden", { code: fout })).status, 400); assert.match((await doe("POST", "/api/bedrijfover/code", { code }, 400)).error, /klopt niet/, "na vijf keer raden geldt hij niet meer");
  assert.equal((await vraag(bea, "toegang")).status, 404);
  const s = (await doe("POST", "/api/bedrijfover/code", { code: await loop() })).stand; assert.deepEqual([s.stand, s.via], ["lezen", "dienst"]); await bedrijfRonde(); await bedrijfRonde(); const n = (await doe("GET", "/api/bedrijfover")).stand; assert.deepEqual([n.stand, n.naam, n.mensen.alle], ["kiezen", "bedrijf.test", 1]);
  assert.equal((await vraag(cas, "afronden", { code: (await loop(cas)).replace(" ", "") })).status, 409, "een bedrijf hoort bij één cloud"); assert.equal((await vraag(cas, "toegang")).status, 404); assert.equal((await d.api("POST", `/v1/orders/${bea.order}/microsoft/toegang`, {}, cas.cloud)).status, 403);
});

test("een storing of een verlopen geheim bij de aanbieder is niet de schuld van de klant", async () => {
  const id = db.prepare("SELECT id FROM koppelingen").pluck().get() as string, nog = async () => { vergeet(id); db.prepare("UPDATE bedrijf_over SET wacht = 0, gelezen = NULL").run(); await bedrijfRonde(); const s = (await doe("GET", "/api/bedrijfover")).stand; return [s.opnieuw, s.fout]; };
  b.staat.geheim = "gewijzigd"; assert.deepEqual(await nog(), [false, "Je aanbieder is nu niet bereikbaar. We proberen het vanzelf opnieuw."]); b.staat.geheim = GEHEIM; assert.deepEqual(await nog(), [false, null]);
  await zet({ stand: "uit" }); assert.deepEqual(await nog(), [false, null], "wie bezig is mag het afmaken"); await zet({});
  b.staat.akkoord = false; const r = await nog(); assert.equal(r[0], true); assert.match(String(r[1]), /geen akkoord/); b.staat.akkoord = true;
  // Opnieuw akkoord geven gaat verder waar het was.
  const s = (await doe("POST", "/api/bedrijfover/code", { code: await loop() })).stand; assert.deepEqual([s.stand, s.fout], ["kiezen", null]); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 1);
});

test("stoppen: de aanbieder laat het bedrijf ook los, ook als die er net even niet is", async () => {
  const url = d.url, adres = (u: string) => setSetting("dienst_report", JSON.stringify({ url: u, orderId: bea.order, token: bea.cloud.slice(6) })); adres("http://127.0.0.1:1");
  await doe("POST", "/api/bedrijfover/stop", {}); await new Promise((r) => setTimeout(r, 100)); assert.equal(getSetting("bedrijfover_loslaten"), "1"); adres(url); const echteTijd = Date.now; Date.now = () => echteTijd() + 11 * 60_000; try { await bedrijfRonde(); } finally { Date.now = echteTijd; }
  assert.equal(getSetting("bedrijfover_loslaten"), ""); assert.equal((await vraag(bea, "toegang")).status, 404); assert.equal((await vraag(cas, "afronden", { code: (await loop(cas)).replace(" ", "") })).status, 200, "nu kan een andere cloud ermee verder");
  d.db.prepare("UPDATE orders SET dns_token_hash = NULL WHERE id = ?").run(cas.order); assert.equal((await d.ok("GET", "/v1/admin/microsoft", undefined, eva)).bezig, 0, "een klant die weg is houdt niets vast");
});

test("de Dienst bewaart en logt niets van wat er langskomt", () => {
  const alles = (d.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]).map((t) => JSON.stringify(d.db.prepare(`SELECT * FROM "${t}"`).all())).join("\n") + logboek.join("\n");
  for (const t of [...b.staat.toegang, GEHEIM, "jan@bedrijf.test"]) assert.ok(!alles.includes(t), t);
});
