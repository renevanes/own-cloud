/** Opslag bijkopen, ruimte van de aanbieder zonder kosten, en het bericht als het vol raakt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { getOrder, setSetting } from "../src/broker/db.js";
import { todayNl } from "../src/broker/context.js";
import { setExtraUsers, changeBundle } from "../src/broker/billing.js";
import { voorstel } from "../src/broker/prijs/kern.js";
import { cloudsView } from "../src/broker/werkplek/clouds.js";

let d: Awaited<ReturnType<typeof proefDienst>>, eigenaar: string, hulp: string, anna: ReturnType<typeof d.klant>;
const sub = { id: "sub_a", status: "active", amount: { value: "17.95" }, nextPaymentDate: "2099-01-01" };
const koop = (gb: unknown) => d.api("POST", `/v1/orders/${anna.order}/opslag`, { gb }, anna.auth);
const abo = () => d.ok("GET", `/v1/orders/${anna.order}/billing`, undefined, anna.auth);
const meld = (gb: number) => d.ok("POST", `/v1/orders/${anna.order}/health`, { healthy: true, storageUsedBytes: gb * 1e9, users: 1, nodes: [] }, anna.cloud);
const bedrag = () => getOrder(d.db, anna.order)!.amount;

before(async () => {
  d = await proefDienst({ HETZNER_TOKEN: "t" }); eigenaar = d.medewerker("eigenaar", "Eva").auth; hulp = d.medewerker("support", "Hanna").auth;
  Object.assign(d.ctx.apis.mollie, { getSubscription: async () => sub, mandates: async () => [], updateSubscription: async (_c: string, _id: string, b: any) => Object.assign(sub, b) });
  anna = d.klant("anna", { bundle: "klein", amount: "17.95" });
  d.db.prepare("UPDATE orders SET mollie_subscription_id = 'sub_a', subscription_start = ? WHERE id = ?").run(todayNl(), anna.order); d.db.prepare("UPDATE customers SET mollie_customer_id = 'cst_a'").run();
});
after(() => d.stop());

test("bijkopen kan pas als de aanbieder het aanzet, voor wat het kost", async () => {
  assert.equal((await koop(100)).status, 409); assert.equal((await abo()).opslag.stap, null);
  const r = await d.ok("PUT", "/v1/admin/extra-opslag", { aan: true, prijs: "" }, eigenaar); assert.equal(r.kostprijs[0].prijs, "4.07");
  assert.equal((await koop(150)).status, 400); assert.equal((await koop(-100)).status, 400);
  d.ctx.zonderSlot = false; assert.equal((await koop(100)).status, 409, "bestellen is dicht"); d.ctx.zonderSlot = true;
  assert.equal((await koop(200)).status, 200); assert.equal(sub.amount.value, "26.09"); assert.equal(bedrag(), "26.09");
  const o = (await abo()).opslag; assert.deepEqual([o.gb, o.bundelGb, o.extraGb, o.nu], [300, 100, 200, "8.14"]);
});

test("wie al kocht houdt zijn prijs, ook als hij iets anders wijzigt", async () => {
  await d.ok("PUT", "/v1/admin/extra-opslag", { aan: true, prijs: "6,00" }, eigenaar);
  await setExtraUsers(d.ctx, anna.order, 1); assert.equal(bedrag(), "28.59"); await setExtraUsers(d.ctx, anna.order, 0);
  assert.equal((await koop(300)).status, 200); assert.equal(bedrag(), "32.09");
  assert.equal((await koop(0)).status, 200); assert.equal(bedrag(), "17.95"); assert.equal((await koop(100)).status, 200); assert.equal(bedrag(), "23.95");
  await d.ok("PUT", "/v1/admin/extra-opslag", { aan: false }, eigenaar); assert.equal((await koop(200)).status, 409);
});

test("de jaarlijkse herziening telt de bijgekochte opslag mee, maar niet wat de aanbieder weggeeft", async () => {
  const oud = structuredClone(d.ctx.cfg.costs); assert.equal(voorstel(d.ctx).regels.length, 0);
  assert.equal((await d.api("PUT", `/v1/admin/orders/${anna.order}/ruimte`, { gratisGb: 50 }, hulp)).status, 403);
  await d.ok("PUT", `/v1/admin/orders/${anna.order}/ruimte`, { gratisGb: 50, gratisGebruikers: 1 }, eigenaar);
  assert.equal(voorstel(d.ctx).regels.length, 0, "weggeven maakt niets duurder"); assert.equal(bedrag(), "23.95");
  const a = await abo(); assert.equal(a.opslag.gb, 250); assert.equal(a.opslag.bundelGb, 150); assert.equal(a.users.included, 3);
  const c = cloudsView(d.ctx, null).clouds[0]; assert.equal(c.opslagLimiet, 250e9); assert.equal(c.gebruikersLimiet, 3);
  d.ctx.cfg.costs.storageGbMonthly = "0.0268"; assert.equal(voorstel(d.ctx).regels[0].nieuw, "30.00"); d.ctx.cfg.costs = oud;
});

test("raakt het vol, dan komt er één bericht en blijft alles werken", async () => {
  const berichten = () => (d.db.prepare("SELECT title FROM announcements ORDER BY created_at").all() as { title: string }[]).map((x) => x.title);
  await meld(100); assert.equal(berichten().length, 0);
  await meld(230); await meld(235); assert.deepEqual(berichten(), ["Je opslag raakt vol"]);
  await meld(260); await meld(230); await meld(260); assert.equal(berichten().length, 2);
  assert.equal((await koop(0)).status, 409, "minder opslag dan er staat kan niet");
  await meld(10); await meld(230); assert.equal(berichten().length, 3); assert.equal(getOrder(d.db, anna.order)!.status, "ready"); await meld(10);
});

test("bij een ander pakket gaat de extra opslag mee", async () => {
  setSetting(d.db, "extra_opslag", { aan: true, prijs: null });
  await changeBundle(d.ctx, anna.order, "compleet").catch((e) => assert.match(e.message, /Pakket onvolledig/));
  assert.equal(bedrag(), "40.95"); assert.equal((await abo()).opslag.gb, 250);
});
