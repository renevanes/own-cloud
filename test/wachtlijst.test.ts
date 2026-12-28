/** De wachtlijst: inschrijven, bescherming tegen misbruik, toelaten, en dan bestellen en betalen als gewone klant. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { setSetting, sha256 } from "../src/broker/db.js";
import { PUNTEN } from "../src/broker/gereed.js";
import { lijstView } from "../src/broker/admin.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { wachtlijstTabellen } from "../src/broker/wachtlijst/tabel.js";
import { PER_DAG, mijnLink, wachtlijstBij } from "../src/broker/wachtlijst/kern.js";
import { bezoeker } from "../src/broker/wachtlijst/pagina.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const DAG = 86400_000;

test("een heel IPv6-blok is één bezoeker", () => {
  assert.equal(bezoeker("2001:db8:1:2:aaaa::1"), bezoeker("2001:db8:1:2:bbbb:1:2:3"));
  assert.notEqual(bezoeker("2001:db8:1:2::1"), bezoeker("2001:db8:1:3::1"));
  assert.equal(bezoeker("192.0.2.7"), "192.0.2.7");
  assert.equal(bezoeker("::ffff:192.0.2.7"), "::ffff:192.0.2.7");
});

test("een wachtlijst van een eerdere versie krijgt de keuze erbij", () => {
  const db = new Database(":memory:");
  wachtlijstTabellen(db); db.exec("ALTER TABLE wachtlijst DROP COLUMN hoe; INSERT INTO wachtlijst (id, email, naam, taal, via, created_at) VALUES ('a', 'a@test.nl', 'A', 'nl', 'web', 1)");
  wachtlijstTabellen(db); wachtlijstTabellen(db);
  assert.equal(db.prepare("SELECT hoe FROM wachtlijst").pluck().get(), "zelf");
});

test("de wachtlijst van begin tot eind", { timeout: 120_000 }, async (t) => {
  const w = await twoDiensten(), { A } = w, { ctx } = A.broker, { db } = ctx;
  t.after(() => w.close());
  // Het echte slot, zoals bij een aanbieder: alleen de tests van overstappen gaan eromheen.
  ctx.zonderSlot = false;
  const mails = () => A.smtp.mails.map((m) => ({ aan: m.to[0], tekst: Buffer.from(m.data).toString("utf8").replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_h, x) => String.fromCharCode(parseInt(x, 16))) }));
  const staff = (role: string) => {
    const token = role.padEnd(64, "0").replace(/[^0-9a-f]/g, "c").slice(0, 64);
    db.prepare("INSERT INTO staff (id, email, role, created_at, totp_enc) VALUES (?, ?, ?, 1, ?)").run(role, `${role}@dienst.test`, role, Buffer.from("x"));
    db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(token), role, Date.now(), Date.now());
    return `Staff ${token}`;
  };
  const eigenaar = staff("eigenaar"), beheer = staff("beheer"), support = staff("support");
  const adm = async (auth: string, method: "GET" | "POST" | "PUT" | "DELETE", pad: string, body?: unknown) => {
    const r = await A.broker.app.inject({ method, url: `/v1/admin/${pad}`, headers: { authorization: auth }, ...(body !== undefined ? { payload: body as object } : {}) });
    return { status: r.statusCode, json: r.json() as any };
  };
  let ip = 0;
  const stempel = (oud = 60_000) => { const nu = Date.now() - oud; return `${nu}.${ctx.secrets.hmac(`wachtlijst-form:${nu}`).slice(0, 32)}`; };
  const stuur = async (f: Record<string, string>, van = `10.0.${++ip >> 8}.${ip & 255}`, pad = "/wachtlijst") => {
    const r = await A.broker.app.inject({ method: "POST", url: pad, remoteAddress: van, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(pad === "/wachtlijst" ? { t: stempel(), naam: "Anna Jansen", voor: "gezin", ...f } : f).toString() });
    await A.broker.idle();
    return { status: r.statusCode, html: r.body };
  };
  const lijst = async (stand = "wacht") => (await adm(beheer, "GET", `wachtlijst?stand=${stand}`)).json;
  const rij = (email: string) => db.prepare("SELECT * FROM wachtlijst WHERE email = ?").get(email) as any;

  await t.test("dicht tot de eigenaar hem opent, en dat kan pas met naam, contact en privacyverklaring", async () => {
    assert.match((await A.broker.app.inject("/wachtlijst")).body, /nog niet open/);
    assert.equal((await stuur({ email: "te-vroeg@test.nl" })).status, 403);
    assert.equal((await w.api(A, "GET", "/v1/info")).json.wachtlijst, null);
    assert.equal((await adm(support, "GET", "wachtlijst")).status, 403);
    assert.equal((await adm(beheer, "PUT", "wachtlijst/instelling", { open: true })).status, 403, "alleen de eigenaar");
    assert.equal((await adm(eigenaar, "PUT", "wachtlijst/instelling", { open: true })).status, 409);
    A.cfg.company.name = "Testbedrijf B.V.";
    setSetting(db, "brand", { contact: { email: "hallo@dienst.test" } });
    const publiceer = (versie: number, tekst: string) => db.prepare("INSERT INTO legal_docs (kind, version, body, created_at) VALUES ('privacy', ?, ?, 1)").run(versie, tekst);
    publiceer(1, "Een tekst van vroeger");
    assert.equal((await adm(eigenaar, "PUT", "wachtlijst/instelling", { open: true })).status, 409, "de wachtlijst moet in de privacyverklaring staan");
    publiceer(2, voorbeeld(ctx, "privacy")); assert.match(voorbeeld(ctx, "privacy"), /Wachtlijst[^\n]*hooguit 12 maanden/);
    assert.equal((await adm(eigenaar, "PUT", "wachtlijst/instelling", { open: true, maanden: 99 })).status, 400);
    const r = await adm(eigenaar, "PUT", "wachtlijst/instelling", { open: true });
    assert.equal(r.json.open, true);
    assert.equal(r.json.instelling.mail, false, "mail gaat pas als de eigenaar dat apart aanzet");
    assert.equal((await w.api(A, "GET", "/v1/info")).json.wachtlijst, `${A.PUBLIC}/wachtlijst`);
    assert.equal(((await lijstView(ctx)).entry as any).wachtlijst, true);
  });

  await t.test("inschrijven zonder dat er mail gaat", async () => {
    const pagina = (await A.broker.app.inject("/wachtlijst")).body;
    assert.match(pagina, /Zet jezelf op de wachtlijst/); assert.match(pagina, /hooguit 12 maanden/); assert.match(pagina, new RegExp(`${A.PUBLIC}/privacy`));
    const en = (await A.broker.app.inject("/wachtlijst?taal=en")).body;
    assert.match(en, /<html lang="en"/); assert.match(en, /waiting list/); assert.doesNotMatch(en, /wachtlijst</);
    const r = await stuur({ email: "Anna@Klant.test", bundel: "compleet", tekst: "Ik wil graag <b>over</b>." });
    assert.equal(r.status, 200); assert.match(r.html, /Je staat op de wachtlijst/); assert.match(r.html, /hallo@dienst\.test/);
    const l = await lijst();
    assert.deepEqual(l.rijen.map((x: any) => [x.email, x.naam, x.voor, x.bevestigd, x.klant]), [["anna@klant.test", "Anna Jansen", "gezin", false, false]]);
    assert.equal(l.rijen[0].tekst, "Ik wil graag <b>over</b>."); assert.ok(l.rijen[0].bundel);
    assert.equal(mails().length, 0);
    assert.match(pagina, /value="beheerd" checked/, "beheerd staat voorop en is alvast gekozen"); assert.equal(l.rijen[0].hoe, "zelf");
    const twee = await stuur({ email: "anna@klant.test", naam: "Anna de Boer" });
    assert.equal(twee.html, r.html, "van buiten zie je niet dat een adres er al op staat");
    assert.equal((await lijst()).rijen.length, 1);
    assert.equal((await adm(eigenaar, "GET", "overview")).json.wachtlijst, 1);
  });

  await t.test("programma's en flauwekul komen er niet op", async () => {
    const n = async () => (db.prepare("SELECT COUNT(*) AS n FROM wachtlijst").get() as any).n;
    const voor = await n();
    assert.equal((await stuur({ email: "robot@test.nl", website: "https://spam.test" })).status, 200, "een robot merkt niets");
    assert.equal((await stuur({ email: "a@test.nl", t: "" })).status, 400);
    assert.equal((await stuur({ email: "a@test.nl", t: stempel(2 * DAG) })).status, 400);
    assert.equal((await stuur({ email: "a@test.nl", t: `${Date.now() - 60_000}.${"0".repeat(32)}` })).status, 400);
    const snel = await stuur({ email: "a@test.nl", t: stempel(300) });
    assert.equal(snel.status, 400); assert.match(snel.html, /value="a@test\.nl"/, "wat je invulde blijft staan");
    assert.equal((await stuur({ email: "geen adres" })).status, 400);
    assert.equal((await stuur({ email: "a@test.nl", naam: "x" })).status, 400);
    assert.equal(await n(), voor);
    const gek = await stuur({ email: "geen", naam: `"><script>alert(1)</script>` });
    assert.doesNotMatch(gek.html, /<script>/);
    const status: number[] = [];
    for (let i = 0; i < 7; i++) status.push((await stuur({ email: `zelfde${i}@test.nl` }, "10.9.9.9")).status);
    assert.deepEqual(status, [200, 200, 200, 200, 200, 429, 429], "hooguit vijf per uur vanaf één plek");
    db.prepare("DELETE FROM wachtlijst WHERE email LIKE 'zelfde%'").run();
    const ins = db.prepare("INSERT INTO wachtlijst (id, email, naam, taal, via, created_at) VALUES (?, ?, 'Vol', 'nl', 'web', ?)");
    for (let i = 0; i < PER_DAG; i++) ins.run(`vol${i}`, `vol${i}@test.nl`, Date.now());
    assert.equal((await stuur({ email: "net-te-laat@test.nl" })).status, 429);
    db.prepare("DELETE FROM wachtlijst WHERE id LIKE 'vol%'").run();
    assert.equal(mails().length, 0);
  });

  await t.test("met mail aan: bevestigen, en jezelf er weer afhalen", async () => {
    assert.equal((await adm(eigenaar, "PUT", "wachtlijst/instelling", { mail: true })).json.mailGaat, true);
    assert.match((await stuur({ email: "bert@klant.test", naam: "Bert www.spam.test" })).html, /mail om het te bevestigen/);
    await w.until("de vraag", async () => mails().some((m) => m.aan === "bert@klant.test"));
    const m = mails().filter((x) => x.aan === "bert@klant.test");
    assert.equal(m.length, 1); assert.doesNotMatch(m[0].tekst, /spam/, "wat iemand invult staat niet in deze mail");
    await stuur({ email: "bert@klant.test" });
    await wachtlijstBij(ctx);
    assert.equal(mails().filter((x) => x.aan === "bert@klant.test").length, 1, "niet nog een mail op dezelfde dag");
    assert.ok(!mails().some((x) => x.aan === "robot@test.nl"));
    const link = new URL(mijnLink(ctx, rij("bert@klant.test"))), q = Object.fromEntries(link.searchParams);
    assert.match((await A.broker.app.inject(link.pathname + link.search)).body, /Klopt dit\?/);
    assert.equal(rij("bert@klant.test").bevestigd_at, null, "openen alleen verandert niets");
    assert.equal((await A.broker.app.inject(`/wachtlijst/mijn?i=${q.i}&s=${"0".repeat(64)}`)).statusCode, 404);
    assert.match((await stuur({ ...q, doe: "ja" }, undefined, "/wachtlijst/mijn")).html, /Je staat op de wachtlijst/);
    assert.ok(rij("bert@klant.test").bevestigd_at);
    await stuur({ email: "bert@klant.test", naam: "Iemand anders" });
    assert.notEqual(rij("bert@klant.test").naam, "Iemand anders", "een bevestigde inschrijving verandert een vreemde niet");
    assert.match((await stuur({ ...q, doe: "weg" }, undefined, "/wachtlijst/mijn")).html, /niet meer op de lijst/);
    assert.equal(rij("bert@klant.test"), undefined);
    assert.equal((await stuur({ ...q, doe: "ja" }, undefined, "/wachtlijst/mijn")).status, 404);
  });

  const bestel = (token: string, domein: string) => w.api(A, "POST", "/v1/orders", { bundle: "compleet", acceptTerms: true, domain: { mode: "own", name: domein } }, token);
  let anna = "", carla = "";
  await t.test("in de app: één tik, en bestellen kan nog niet", async () => {
    A.cfg.mollie.apiKey = "live_mollie";
    [anna, carla] = [await w.login(A, "anna@klant.test"), await w.login(A, "carla@klant.test")];
    const s = (await w.api(A, "GET", "/v1/bestellen", undefined, carla)).json;
    assert.deepEqual([s.mag, s.wachtlijst], [false, { open: true, stand: null }]); assert.match(s.reden, /Zet jezelf op de wachtlijst/);
    const na = (await w.api(A, "POST", "/v1/wachtlijst", {}, carla)).json;
    assert.equal(na.wachtlijst.stand, "wacht"); assert.match(na.reden, /Je staat op de wachtlijst/);
    assert.deepEqual([rij("carla@klant.test").naam, !!rij("carla@klant.test").bevestigd_at], ["carla", true]);
    assert.equal((await w.api(A, "POST", "/v1/wachtlijst", {})).status, 401);
    assert.equal((await bestel(anna, "anna.test")).status, 403);
  });

  await t.test("toelaten: bestellen blijft dicht tot de eigenaar het opent, en er gaat nog geen bericht uit", async () => {
    assert.equal((await adm(support, "POST", "wachtlijst/toelaten", { eerste: 1 })).status, 403);
    assert.equal((await adm(beheer, "POST", "wachtlijst/toelaten", { eerste: 0 })).status, 400);
    const r = await adm(beheer, "POST", "wachtlijst/toelaten", { eerste: 1 });
    assert.deepEqual([r.json.aantal, r.json.telling.toegelaten], [1, 1]);
    assert.equal(rij("anna@klant.test").stand, "toegelaten", "wie het langst wacht, is het eerst");
    assert.equal((await bestel(anna, "anna.test")).status, 403);
    assert.match((await w.api(A, "GET", "/v1/bestellen", undefined, anna)).json.reden, /aan de beurt/);
    await A.broker.idle(); await wachtlijstBij(ctx);
    assert.ok(!mails().some((m) => /aan de beurt/.test(m.tekst)));
    const b = (await adm(beheer, "GET", `wachtlijst/${rij("anna@klant.test").id}`)).json.bericht;
    assert.match(b.tekst, /anna@klant\.test/); assert.match(b.tekst, /\/uitnodiging\/[A-Z0-9]{8}/);
    // Ook voor de wachtlijst gelden de acht punten.
    const open = await adm(eigenaar, "POST", "gereed/bestellen", { wie: "wachtlijst", sure: true });
    assert.equal(open.status, 409); assert.match(open.json.error, /Mail komt aan/);
  });

  await t.test("open voor de wachtlijst: Anna krijgt bericht, bestelt en betaalt; Carla nog niet", async () => {
    const echt = PUNTEN.map((p) => p.feiten);
    PUNTEN.forEach((p) => { p.feiten = undefined; });
    t.after(() => PUNTEN.forEach((p, i) => { p.feiten = echt[i]; }));
    setSetting(db, "gereed", Object.fromEntries(PUNTEN.map((p) => [p.id, { by: "x", at: 1, bewijs: "Nagelopen in de test" }])));
    assert.equal((await adm(eigenaar, "POST", "gereed/bestellen", { wie: "wachtlijst" })).status, 400);
    const v = (await adm(eigenaar, "POST", "gereed/bestellen", { wie: "wachtlijst", sure: true })).json;
    assert.deepEqual([v.open, v.wie], [false, "wachtlijst"]);
    const info = (await w.api(A, "GET", "/v1/info")).json;
    assert.deepEqual([info.bestellen, info.wie, !!info.wachtlijst], [false, "wachtlijst", true]);
    await w.until("het bericht", async () => mails().some((m) => m.aan === "anna@klant.test" && /aan de beurt/.test(m.tekst)));
    await wachtlijstBij(ctx); await wachtlijstBij(ctx);
    assert.equal(mails().filter((m) => /aan de beurt/.test(m.tekst)).length, 1, "één bericht, alleen aan Anna");

    assert.equal((await bestel(carla, "carla.test")).status, 403);
    assert.equal((await w.api(A, "GET", "/v1/bestellen", undefined, anna)).json.mag, true);
    const o = await bestel(anna, "anna.test");
    assert.equal(o.status, 200, o.text); assert.match(o.json.checkoutUrl, /mollie\.test\/checkout/);
    await w.pay(A, o.json.orderId);
    await w.until("de cloud is klaar", async () => (await w.order(A, o.json.orderId, anna))?.status === "ready");
    assert.equal(w.up.st.mollie.subscriptions.filter((s: any) => s.status === "active").length, 1, "de maandelijkse incasso staat klaar");
    assert.deepEqual((await lijst("toegelaten")).rijen.map((x: any) => [x.email, x.klant]), [["anna@klant.test", true]]);
    // Een klant blijft klant, ook als zijn inschrijving later is gewist.
    db.prepare("DELETE FROM wachtlijst WHERE email = 'anna@klant.test'").run();
    assert.equal((await w.api(A, "GET", "/v1/bestellen", undefined, anna)).json.mag, true);
    A.cfg.mollie.apiKey = "test_mollie";
    assert.equal((await bestel(anna, "anna2.test")).status, 403, "met een proefsleutel blijft het voor iedereen dicht");
    A.cfg.mollie.apiKey = "live_mollie";
  });

  await t.test("afwijzen, terugzetten, zelf een bericht sturen en wissen", async () => {
    const id = rij("carla@klant.test").id;
    assert.equal((await adm(beheer, "POST", `wachtlijst/${id}/afwijzen`, {})).json.telling.afgewezen, 1);
    assert.equal((await bestel(carla, "carla.test")).status, 403);
    assert.equal((await w.api(A, "POST", "/v1/wachtlijst", {}, carla)).json.wachtlijst.stand, "afgewezen", "opnieuw inschrijven zet een besluit niet terug");
    assert.equal((await adm(beheer, "POST", `wachtlijst/${id}/bericht`, {})).status, 409);
    await adm(beheer, "POST", `wachtlijst/${id}/terug`, {});
    assert.equal(rij("carla@klant.test").stand, "wacht");
    await adm(eigenaar, "PUT", "wachtlijst/instelling", { mail: false });
    await adm(beheer, "POST", "wachtlijst/toelaten", { ids: [id] });
    await A.broker.idle(); await wachtlijstBij(ctx);
    assert.ok(!mails().some((m) => m.aan === "carla@klant.test"), "geen mail zolang dat uit staat");
    assert.equal((await adm(beheer, "POST", `wachtlijst/${id}/bericht`, {})).status, 409);
    assert.ok((await adm(beheer, "POST", `wachtlijst/${id}/bericht`, { zelf: true })).json.rij.berichtAt);
    assert.equal((await adm(beheer, "POST", "wachtlijst", { naam: "Dirk", email: "dirk@klant.test", hoe: "beheerd" })).status, 200);
    const dirk = rij("dirk@klant.test"); assert.equal(dirk.hoe, "beheerd");
    await adm(beheer, "POST", "wachtlijst/toelaten", { ids: [dirk.id] });
    const b = (await adm(beheer, "GET", `wachtlijst/${dirk.id}`)).json.bericht;
    assert.match(b.tekst, /nodigt je uit voor een eigen cloud/); assert.match(b.tekst, /Wij houden hem in de gaten/); assert.match(b.tekst, /Alleen jij hebt hem/); assert.match(b.tekst, /\/uitnodiging\//);
    assert.equal((await adm(beheer, "POST", "wachtlijst", { naam: "Dirk", email: "dirk@klant.test" })).status, 409);
    // In één stap: erbij en meteen aan de beurt. Wie al wachtte, schuift door.
    const eva = await adm(beheer, "POST", "wachtlijst", { naam: "Eva", email: "eva@klant.test", hoe: "beheerd", taal: "en", toelaten: true });
    assert.equal(eva.status, 200); assert.equal(rij("eva@klant.test").stand, "toegelaten"); assert.equal(eva.json.id, rij("eva@klant.test").id);
    const en = (await adm(beheer, "GET", `wachtlijst/${eva.json.id}`)).json.bericht;
    assert.match(en.onderwerp, /^Your invitation/); assert.match(en.tekst, /invites you[^]*Sign in to the app with this email address[^]*Your cloud then starts by itself/); assert.doesNotMatch(en.tekst, /\b(je|jouw|hem)\b/);
    assert.equal((await adm(beheer, "POST", "wachtlijst", { naam: "Fred", email: "fred@klant.test" })).status, 200); assert.equal(rij("fred@klant.test").stand, "wacht");
    assert.equal((await adm(beheer, "POST", "wachtlijst", { naam: "Fred", email: "fred@klant.test", toelaten: true })).json.id, rij("fred@klant.test").id); assert.equal(rij("fred@klant.test").stand, "toegelaten");
    for (const [q, wie] of [["dïrk", ["Dirk"]], ["DIRK@klant", ["Dirk"]], ["%", []]] as const) assert.deepEqual((await adm(beheer, "GET", `wachtlijst?stand=toegelaten&q=${encodeURIComponent(q)}`)).json.rijen.map((r: any) => r.naam), wie, q);
    assert.equal((await adm(beheer, "DELETE", `wachtlijst/${id}`)).status, 200);
    assert.equal((await adm(beheer, "DELETE", `wachtlijst/${id}`)).status, 404);
    assert.ok((db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action LIKE 'wachtlijst-%'").get() as any).n >= 8);
    assert.ok(!(db.prepare("SELECT group_concat(COALESCE(target, '') || COALESCE(detail, '')) AS x FROM audit WHERE action LIKE 'wachtlijst-%'").get() as any).x.includes("carla"), "geen namen in het logboek");
  });

  await t.test("na de bewaartijd is alles weg", async () => {
    db.prepare("DELETE FROM wachtlijst").run();
    const zet = db.prepare("INSERT INTO wachtlijst (id, email, naam, taal, via, stand, created_at, bevestigd_at, besluit_at, mails, mail_at) VALUES (?, ? || '@test.nl', 'Naam', 'nl', 'web', ?, ?, ?, ?, ?, ?)"), nu = Date.now();
    zet.run("oud", "oud", "wacht", nu - 400 * DAG, nu - 399 * DAG, null, 0, null);
    zet.run("jong", "jong", "wacht", nu - 200 * DAG, null, null, 0, null);
    zet.run("nooit", "nooit", "wacht", nu - 40 * DAG, null, null, 1, nu - 40 * DAG);
    zet.run("nee", "nee", "afgewezen", nu - 60 * DAG, null, nu - 31 * DAG, 0, null);
    zet.run("ja", "ja", "toegelaten", nu - 500 * DAG, null, nu - 31 * DAG, 0, null);
    await wachtlijstBij(ctx);
    assert.deepEqual((db.prepare("SELECT id FROM wachtlijst ORDER BY id").all() as any[]).map((r) => r.id), ["ja", "jong"]);
  });
});
