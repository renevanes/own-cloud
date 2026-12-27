/** Alleen hulp van een aanbieder: de klant regelt zijn cloud zelf, bestelt vanuit de console en de Dienst krijgt nergens een sleutel van. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { getOrder } from "../src/broker/db.js";
import { handleWebhook } from "../src/broker/payments.js";
import { cancelOrder, suspendOrder } from "../src/broker/ops.js";
import { changeBundle, setExtraUsers } from "../src/broker/billing.js";
import { voorCloud } from "../src/broker/regels/kern.js";
import { voorstel } from "../src/broker/prijs/kern.js";
import { cloudsView } from "../src/broker/werkplek/clouds.js";
import { consoleSettings } from "../src/cluster/admin.js";
import { huurt } from "../src/cluster/huurt.js";
import { hulpBestellen, hulpStand } from "../src/console/hulp.js";
import { dienstBrand, dienstOrderKit } from "../src/console/extras.js";

let d: Awaited<ReturnType<typeof proefDienst>>, eigenaar: string, bea: ReturnType<typeof d.klant>, cloud: any;
const betalingen = new Map<string, any>(), sub = { id: "sub_h", status: "active", amount: { value: "7.50", currency: "EUR" }, nextPaymentDate: "2099-01-01" };
const order = () => getOrder(d.db, cloud.console.dienst.orderId)!;
const melding = () => JSON.parse(consoleSettings(cloud).dienst_report || "null");
const meld = (token: string, id = order().id) => d.api("POST", `/v1/orders/${id}/health`, { healthy: true, storageUsedBytes: 1e9, users: 1, nodes: [] }, `Token ${token}`);

before(async () => {
  d = await proefDienst(); eigenaar = d.medewerker("eigenaar", "Eva").auth;
  Object.assign(d.ctx.apis.mollie, {
    createCustomer: async () => ({ id: "cst_b" }), mandates: async () => [], getSubscription: async () => sub, createSubscription: async () => sub, cancelSubscription: async () => ({}), subscriptions: async () => [],
    createPayment: async (b: any) => { const id = `tr_${betalingen.size + 1}`, p = { ...b, id, status: "open", createdAt: new Date().toISOString(), _links: { checkout: { href: `https://betaal.test/${id}` } } }; betalingen.set(id, p); return p; },
    getPayment: async (id: string) => betalingen.get(id),
  });
  // Iemand die al klant is met een gewone cloud, en daarnaast een eigen cloud heeft.
  bea = d.klant("bea"); d.db.prepare("UPDATE orders SET created_at = 1 WHERE id = ?").run(bea.order);
  cloud = { domain: "zelf-geregeld.nl", dns: [{ type: "transip", name: "zelf", token: "geheim-van-bea" }], console: { done: true, dienst: { url: d.url, email: "bea@klant.test", token: bea.auth.slice(7) } } };
});
after(() => d.stop());

test("bestellen kan pas als de aanbieder het aanzet", async () => {
  assert.equal((await dienstBrand(d.url)).alleenHulp, null);
  await assert.rejects(hulpBestellen(cloud, { acceptTerms: true }), /geeft geen hulp/);
  assert.equal((await d.api("PUT", "/v1/admin/alleen-hulp", { aan: true, prijs: "gratis" }, eigenaar)).status, 400);
  assert.equal((await d.api("PUT", "/v1/admin/alleen-hulp", { aan: true, prijs: "7,50" }, d.medewerker("support", "Hanna").auth)).status, 403);
  await d.ok("PUT", "/v1/admin/alleen-hulp", { aan: true, prijs: "7,50" }, eigenaar);
  const b = await dienstBrand(d.url); assert.equal(b.alleenHulp.monthly.value, "7.50"); assert.ok(!b.bundles.some((x: any) => x.id === "alleen-hulp"));
  await assert.rejects(hulpBestellen(cloud, {}), /voorwaarden/);
  d.ctx.zonderSlot = false; await assert.rejects(hulpBestellen(cloud, { acceptTerms: true })); d.ctx.zonderSlot = true;
  await assert.rejects(hulpBestellen({ ...cloud, console: { ...cloud.console, dienst: { ...cloud.console.dienst, orderId: bea.order, bundle: "compleet", applied: true } } }, { acceptTerms: true }), /al een abonnement/);
});

test("na de betaling meldt de cloud zich, zonder dat er iets wordt aangemaakt", async () => {
  const r = await hulpBestellen(cloud, { acceptTerms: true }), id = r.orderId;
  assert.equal((await hulpBestellen(cloud, { acceptTerms: true })).orderId, id, "dezelfde betaling, niet nog een"); assert.equal(betalingen.size, 1);
  assert.deepEqual(await hulpStand(cloud), { status: "awaiting_payment", gewijzigd: false }); assert.equal(melding(), null);
  betalingen.get("tr_1").status = "paid"; await handleWebhook(d.ctx, "tr_1");
  assert.equal(order().status, "ready"); assert.equal(order().kit_enc, null); assert.equal(order().amount, "7.50");
  assert.deepEqual(await hulpStand(cloud), { status: "ready", gewijzigd: true });
  const m = melding(); assert.equal(m.orderId, id); assert.equal(m.alleenHulp, true); assert.ok(!JSON.stringify(m).includes("geheim-van-bea"));
  assert.equal((await meld(m.token)).status, 200); assert.ok(d.mails.some((x) => /om hulp vragen/.test(x.subject)));
  await assert.rejects(hulpBestellen(cloud, { acceptTerms: true }), /al hulp/);
  assert.equal((d.db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE order_id = ?").get(id) as any).n, 1);
});

test("het blijft de eigen cloud van de klant", async () => {
  assert.equal(huurt(JSON.stringify(melding())), false); assert.equal(huurt('{"url":"x"}'), true); assert.equal(huurt(""), false);
  d.db.prepare("INSERT INTO klantgroepen (id, naam, created_at) VALUES ('g', 'Groep', 1)").run(); d.db.prepare("INSERT INTO klantgroep_clouds (order_id, groep_id) VALUES (?, 'g')").run(order().id);
  assert.deepEqual(voorCloud(d.ctx, order()), { instellingen: {}, onderdelen: {}, stand: "" });
  // Met de code van de cloud is er geen toegang tot DNS bij de Dienst.
  const dns = await d.api("GET", `/dns/api/v1/domains/${cloud.domain}/rrsets/`, undefined, `Token ${melding().token}`); assert.ok(dns.status >= 400, String(dns.status));
  assert.notEqual((await d.api("GET", `/v1/orders/${order().id}/kit`, undefined, bea.auth)).status, 200);
  for (const doe of [() => changeBundle(d.ctx, order().id, "compleet"), () => changeBundle(d.ctx, bea.order, "alleen-hulp"), () => setExtraUsers(d.ctx, order().id, 1), () => suspendOrder(d.ctx, order().id)]) await assert.rejects(async () => doe());
  assert.equal((await d.api("POST", `/v1/orders/${order().id}/dns-vrijgeven`, {}, bea.auth)).status, 409);
  const abo = await d.ok("GET", `/v1/orders/${order().id}/billing`, undefined, bea.auth); assert.equal(abo.alleenHulp, true); assert.deepEqual(abo.bundles, []); assert.equal(abo.users, null); assert.equal(abo.opslag ?? null, null);
  await d.ok("GET", `/v1/admin/orders/${order().id}`, undefined, eigenaar); await d.ok("GET", "/v1/admin/overview", undefined, eigenaar);
  assert.equal(cloudsView(d.ctx, null).clouds.length, 2); assert.ok(!voorstel(d.ctx).regels.some((x) => x.orderId === order().id), "wordt niet vanzelf duurder");
});

test("herstellen neemt de gehuurde cloud, niet het abonnement voor hulp", async () => {
  await assert.rejects(dienstOrderKit(bea.auth.slice(7), d.url)); // de proefklant heeft geen pakket; wel de juiste bestelling
  d.db.prepare("UPDATE orders SET status = 'suspended' WHERE id = ?").run(bea.order);
  await assert.rejects(dienstOrderKit(bea.auth.slice(7), d.url), /Je abonnement is opgeschort/); // het abonnement voor hulp loopt nog, maar telt hier niet
});

test("na opzeggen stopt de hulp en blijft de cloud draaien", async () => {
  const id = order().id, token = melding().token;
  await cancelOrder(d.ctx, id); const m = d.mails.findLast((x) => x.subject === "Je abonnement is opgezegd")!; assert.match(m.text, /blijft gewoon draaien/); assert.doesNotMatch(m.text, /30 dagen/);
  d.db.prepare("UPDATE orders SET ends_at = '2099-01-01' WHERE id = ?").run(id); assert.equal((await meld(token, id)).status, 200);
  assert.deepEqual(await hulpStand(cloud), { status: "cancelled", gewijzigd: false });
  d.db.prepare("UPDATE orders SET ends_at = '2020-01-01' WHERE id = ?").run(id); assert.equal((await meld(token, id)).status, 403);
  assert.deepEqual(await hulpStand(cloud), { status: "geen", gewijzigd: true }); assert.equal(melding(), null); assert.equal(cloud.console.dienst.orderId, undefined);
  assert.equal((await d.api("POST", `/v1/admin/orders/${id}/cleanup`, { sure: true }, eigenaar)).status >= 400, true);
});
