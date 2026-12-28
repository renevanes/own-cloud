/** Clouds die de aanbieder beheert: van de wachtlijst via bestellen en betalen tot draaien, zonder dat de Dienst ooit de herstelsleutel krijgt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { announcementsFor } from "../src/broker/mededeling.js";
import { getOrder, orderState, patchState, sha256 } from "../src/broker/db.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { checkHealth } from "../src/broker/bewaking.js";
import { cloudsView } from "../src/broker/werkplek/clouds.js";
import { proefDienst } from "./helpers/dienst.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const DAG = 86400_000;

test("van de wachtlijst tot een cloud die wij beheren", { timeout: 120_000 }, async (t) => {
  const w = await twoDiensten(), { A } = w, { ctx } = A.broker, { db } = ctx;
  t.after(() => w.close());
  const staff = (role: string) => {
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare("INSERT INTO staff (id, email, role, created_at) VALUES (?, ?, ?, 1)").run(role, `${role}@dienst.test`, role);
    db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(token), role, Date.now(), Date.now());
    return `Staff ${token}`;
  };
  const beheer = staff("beheer"), support = staff("support");
  const adm = async (auth: string, method: "GET" | "PUT" | "POST", pad: string, body?: object) => {
    const r = await A.broker.app.inject({ method, url: `/v1/admin/${pad}`, headers: { authorization: auth }, ...(body ? { payload: body } : {}) });
    return { status: r.statusCode, json: r.json() as any };
  };
  const toegelaten = (naam: string, hoe: string) => db.prepare("INSERT INTO wachtlijst (id, email, naam, hoe, taal, via, stand, created_at, besluit_at) VALUES (?, ?, ?, ?, 'nl', 'web', 'toegelaten', 1, ?)")
    .run(sha256(naam).slice(0, 24), `${naam}@klant.test`, naam, hoe, Date.now());
  const bestel = async (naam: string, extra: object = {}) => {
    const token = await w.login(A, `${naam}@klant.test`);
    const r = await w.api(A, "POST", "/v1/orders", { bundle: "compleet", acceptTerms: true, domain: { mode: "own", name: `${naam}.test` }, ...extra }, token);
    assert.equal(r.status, 200, r.text);
    return { token, id: r.json.orderId as string };
  };
  const beheerd = (id: string) => orderState(getOrder(db, id)!).beheerd === true;
  const onderweg = async (auth = beheer) => (await adm(auth, "GET", "clouds")).json.onderweg.map((r: any) => [r.naam, r.uitleg]);

  toegelaten("anna", "beheerd"); toegelaten("bert", "zelf");
  let anna!: Awaited<ReturnType<typeof bestel>>;

  await t.test("de keuze op de wachtlijst gaat mee naar de bestelling, en in de app kun je iets anders kiezen", async () => {
    assert.equal((await w.api(A, "GET", "/v1/info")).json.beheer, true);
    assert.deepEqual(await onderweg(), [["anna", "Toegelaten, nog niet besteld"]]);
    assert.deepEqual(await onderweg(support), [], "wie de wachtlijst niet mag zien, ziet ook hier niemand ervan");
    assert.equal((await w.api(A, "GET", "/v1/bestellen", undefined, await w.login(A, "anna@klant.test"))).json.hoe, "beheerd");
    anna = await bestel("anna");
    const bert = await bestel("bert"), carla = await bestel("carla", { beheerd: true }), dirk = await bestel("dirk", { beheerd: false }), eva = await bestel("eva");
    assert.deepEqual([anna, bert, carla, dirk, eva].map((x) => beheerd(x.id)), [true, false, true, false, false]);
    assert.deepEqual((await onderweg()).sort(), [["anna.test", "Heeft besteld, nog niet betaald"], ["carla.test", "Heeft besteld, nog niet betaald"]]);
    db.prepare("UPDATE orders SET created_at = ? WHERE id = ?").run(Date.now() - 40 * DAG, carla.id);
    assert.deepEqual(await onderweg(), [["anna.test", "Heeft besteld, nog niet betaald"]], "wie na een maand niet betaalde, is afgehaakt");
  });

  await t.test("betalen, klaarzetten en starten: daarna staat hij bij de clouds die wij beheren", async () => {
    await w.pay(A, anna.id);
    await w.until("klaar", async () => (await w.order(A, anna.id, anna.token)).status === "ready");
    assert.deepEqual(await onderweg(), [["anna.test", "Alles staat klaar, nog niet gestart"]]);
    const kit = (await w.api(A, "GET", `/v1/orders/${anna.id}/kit`, undefined, anna.token)).json;
    const r = await fetch(`${A.PUBLIC}/v1/orders/${anna.id}/health`, { method: "POST", headers: { "content-type": "application/json", authorization: `Token ${kit.dns.token}` }, body: JSON.stringify({ healthy: true, version: "1.240" }) });
    assert.equal(r.status, 200);
    assert.deepEqual(await onderweg(), []);
    const c = (await adm(beheer, "GET", "clouds")).json;
    assert.deepEqual([c.samen.beheerd, c.clouds.find((x: any) => x.id === anna.id).beheerd], [1, true]);
    // De Dienst heeft de sleutels van zijn eigen accounts, en niets waarmee de cloud van de klant open kan.
    assert.doesNotMatch(JSON.stringify(kit), /master|hoofdsleutel|herstel|passphrase|wachtzin/i);
  });

  await t.test("de klant ziet het bij zijn abonnement en kan het wijzigen", async () => {
    const abo = async () => (await w.api(A, "GET", `/v1/orders/${anna.id}/billing`, undefined, anna.token)).json.beheer;
    const kies = (aan: unknown, token = anna.token) => w.api(A, "POST", `/v1/orders/${anna.id}/beheer`, { aan }, token);
    assert.deepEqual(await abo(), { aan: true, kan: true });
    assert.equal((await kies("ja")).status, 400);
    assert.equal((await kies(false, await w.login(A, "bert@klant.test"))).status, 404, "niet bij de cloud van een ander");
    assert.equal((await kies(false)).status, 200); assert.deepEqual(await abo(), { aan: false, kan: true });
    assert.equal((await adm(beheer, "PUT", "beheerd", { aan: false })).json.aan, false);
    assert.equal(await abo(), undefined, "niets te kiezen"); assert.equal((await kies(true)).status, 409);
    assert.equal((await w.api(A, "GET", "/v1/info")).json.beheer, false);
    assert.equal(beheerd((await bestel("frank", { beheerd: true })).id), false);
    // De aanbieder zelf kan het voor één klant altijd aanzetten.
    assert.equal((await adm(support, "PUT", `orders/${anna.id}/beheerd`, { beheerd: true })).status, 403);
    assert.equal((await adm(beheer, "PUT", `orders/${anna.id}/beheerd`, { beheerd: true })).status, 200);
    assert.deepEqual(await abo(), { aan: true, kan: false });
    assert.equal((await adm(beheer, "PUT", "beheerd", { aan: true })).json.clouds, 1);
    assert.equal((await adm(beheer, "GET", `orders/${anna.id}`)).json.order.beheerd, true);
    assert.deepEqual(db.prepare("SELECT kind FROM events WHERE order_id = ? AND kind LIKE 'beheer-%' ORDER BY id").pluck().all(anna.id), ["beheer-uit", "beheer-aan"]);
    assert.equal(db.prepare("SELECT COUNT(*) FROM audit WHERE action = 'beheer-klant'").pluck().get(), 1);
  });

  await t.test("een server opnieuw starten, en nooit twee tegelijk", async () => {
    const project = orderState(getOrder(db, anna.id)!).projectId, server = (id: string, over: object = {}) => ({ id, name: id, zone: "nl-ams-1", project, state: "running", creation_date: "2026-12-01T00:00:00Z", ...over });
    w.up.st.scw.servers.push(server("srv-1"), server("srv-2"), server("srv-uit", { state: "stopped" }), server("srv-ander", { project: "van-een-ander" }));
    const start = (id: string, auth = beheer) => adm(auth, "POST", `orders/${anna.id}/herstart`, { server: id });
    assert.equal((await start("srv-1", support)).status, 403);
    assert.equal((await start("srv-ander")).status, 404); assert.equal((await start("srv-uit")).status, 409);
    assert.equal((await start("srv-1")).status, 200);
    assert.deepEqual(w.up.calls.filter((c) => /\/action$/.test(c.path)).map((c) => [c.path.split("/").at(-2), c.body.action]), [["srv-1", "reboot"]]);
    assert.match((await start("srv-2")).json.error, /Wacht vijf minuten/);
    patchState(db, anna.id, { herstart: Date.now() - 6 * 60_000 });
    assert.equal((await start("srv-2")).status, 200);
  });
});

test("wat er anders is bij een cloud die wij beheren", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  const nu = Date.now(), wij = d.klant("wij", { paidAt: nu - 3 * DAG }), zelf = d.klant("zelf", { paidAt: nu - 3 * DAG }), hulp = d.klant("hulp", { bundle: "alleen-hulp" }), beheer = d.medewerker("beheer", "Bo");
  patchState(d.db, wij.order, { beheerd: true });
  const redenen = (id: string) => cloudsView(d.ctx, null).clouds.find((c) => c.id === id)!.redenen.map((r) => r.id);
  assert.deepEqual([redenen(wij.order), redenen(zelf.order)], [["nooit"], []], "wie wij beheren, helpen we eerder op weg");
  assert.equal((await d.api("PUT", `/v1/admin/orders/${hulp.order}/beheerd`, { beheerd: true }, beheer.auth)).status, 409, "bij alleen hulp staan de servers bij de klant");

  for (const k of [wij, zelf]) await d.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, version: "1.240" }, k.cloud);
  d.db.prepare("UPDATE health SET reported_at = ?").run(nu - DAG);
  await checkHealth(d.ctx);
  const bericht = (k: { id: string }) => announcementsFor(d.ctx, k.id).map((a) => a.body).join();
  assert.match(bericht(wij), /Wij beheren hem voor je/); assert.match(bericht(zelf), /Open de app om te kijken/);

  assert.match(voorbeeld(d.ctx, "voorwaarden"), /ons je cloud laten beheren[^\n]*alleen jij hebt de herstelsleutel/);
  await d.ok("PUT", "/v1/admin/beheerd", { aan: false }, beheer.auth);
  assert.doesNotMatch(voorbeeld(d.ctx, "voorwaarden"), /laten beheren/);
});

test("staat beheer uit, dan vraagt de wachtlijst er niet naar", async (t) => {
  const d = await proefDienst();
  t.after(() => d.stop());
  d.ctx.zonderSlot = false;
  const eigenaar = d.medewerker("eigenaar", "Eva");
  await d.ok("PUT", "/v1/admin/brand", { contact: { email: "hallo@dienst.test" }, privacyUrl: "https://dienst.test/privacy" }, eigenaar.auth);
  await d.ok("PUT", "/v1/admin/wachtlijst/instelling", { open: true }, eigenaar.auth);
  assert.match((await d.api("GET", "/wachtlijst")).text, /Wie beheert je cloud/);
  await d.ok("PUT", "/v1/admin/beheerd", { aan: false }, eigenaar.auth);
  assert.doesNotMatch((await d.api("GET", "/wachtlijst")).text, /Wie beheert je cloud/);
  const l = await d.ok("POST", "/v1/admin/wachtlijst", { naam: "Anna", email: "anna@klant.test" }, eigenaar.auth), { id, hoe } = l.rijen[0];
  assert.equal(hoe, "zelf");
  assert.equal((await d.ok("PUT", `/v1/admin/wachtlijst/${id}/hoe`, { hoe: "beheerd" }, eigenaar.auth)).rij.hoe, "beheerd");
  assert.equal((await d.api("PUT", `/v1/admin/wachtlijst/${id}/hoe`, { hoe: "x" }, eigenaar.auth)).status, 400);
});
