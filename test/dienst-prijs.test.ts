/** Waar het geld heen gaat, en de jaarlijkse prijsherziening: van voorstel tot het nieuwe bedrag bij Mollie. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { type PaymentRow, getOrder, getSetting } from "../src/broker/db.js";
import { createInvoice, readInvoice, renderInvoiceHtml } from "../src/broker/invoice.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { plusDagen, startPrijs, voerDoor } from "../src/broker/prijs/kern.js";
import { setExtraUsers } from "../src/broker/billing.js";
import { todayNl } from "../src/broker/dag.js";

let d: Awaited<ReturnType<typeof proefDienst>>, eigenaar: string, beheer: string;
let anna: ReturnType<typeof d.klant>, bert: ReturnType<typeof d.klant>, cor: ReturnType<typeof d.klant>;
const abonnementen = new Map<string, any>(), prijs = () => d.ok("GET", "/v1/admin/prijs", undefined, eigenaar);
const som = (v: any) => ["servers", "opslag", "betaling", "vergoeding", "btw"].reduce((n, k) => n + Math.round(Number(v[k]) * 100), 0);
const abo = (k: { order: string; auth: string }) => d.ok("GET", `/v1/orders/${k.order}/billing`, undefined, k.auth);

before(async () => {
  d = await proefDienst({ HETZNER_TOKEN: "t" }); eigenaar = d.medewerker("eigenaar", "Eva").auth; beheer = d.medewerker("beheer", "Bea").auth;
  // Een nagebootst Mollie: alleen wat deze test nodig heeft.
  Object.assign(d.ctx.apis.mollie, {
    getSubscription: async (_c: string, id: string) => abonnementen.get(id), mandates: async () => [],
    updateSubscription: async (_c: string, id: string, b: any) => Object.assign(abonnementen.get(id), b),
  });
  [anna, bert, cor] = ["anna", "bert", "cor"].map((n) => {
    const k = d.klant(n, { bundle: "klein", amount: "17.95" }), sub = `sub_${n}`;
    d.db.prepare("UPDATE orders SET mollie_subscription_id = ?, subscription_start = ? WHERE id = ?").run(sub, todayNl(), k.order);
    d.db.prepare("UPDATE customers SET mollie_customer_id = ? WHERE id = ?").run(`cst_${n}`, k.id);
    abonnementen.set(sub, { id: sub, status: "active", amount: { value: "17.95" }, nextPaymentDate: plusDagen(todayNl(), 10) });
    return k;
  });
});
after(() => d.stop());

test("de verdeling telt op tot de prijs, en is er alleen als de aanbieder dat wil", async () => {
  assert.equal(getSetting(d.db, "prijs_tonen"), true, "een nieuwe Dienst laat hem zien");
  const info = await d.ok("GET", "/v1/info"), klein = info.bundles.find((b: any) => b.id === "klein");
  assert.deepEqual(klein.verdeling, { servers: "5.99", opslag: "3.36", betaling: "1.35", vergoeding: "4.13", btw: "3.12", btwProcent: 21, totaal: "17.95" });
  for (const b of info.bundles) if (b.verdeling) assert.equal(som(b.verdeling), Math.round(Number(b.monthly.value) * 100), b.id);
  assert.equal(som((await abo(anna)).verdeling), 1795);
  await d.ok("PUT", "/v1/admin/prijs", { tonen: false }, beheer);
  assert.equal((await d.ok("GET", "/v1/info")).bundles[0].verdeling, null); assert.equal((await abo(anna)).verdeling, undefined);
  // Een Dienst van voor deze versie die al klanten had, laat zijn vergoeding niet ineens zien.
  d.db.prepare("DELETE FROM settings WHERE key = 'prijs_tonen'").run(); startPrijs(d.ctx); assert.equal(getSetting(d.db, "prijs_tonen"), false);
  await d.ok("PUT", "/v1/admin/prijs", { tonen: true }, beheer);
});

test("kosten hoger dan de prijs, of onbekend: dan geen verdeling", async () => {
  const oud = structuredClone(d.ctx.cfg.costs);
  d.ctx.cfg.costs.customerMonthly = "50.00"; assert.equal((await d.ok("GET", "/v1/info")).bundles.find((b: any) => b.id === "klein").verdeling, null);
  d.ctx.cfg.costs = structuredClone(oud); d.ctx.cfg.costs.servers = {}; assert.ok((await prijs()).bundels[0].onbekend.length);
  assert.equal((await d.ok("GET", "/v1/info")).bundles[0].verdeling, null); d.ctx.cfg.costs = oud;
});

test("de factuur bewaart de verdeling van de dag van betalen, ook over twee maanden", () => {
  const o = getOrder(d.db, anna.order)!, betaal = (id: string, kind: string, amount: string, covers: string[] | null = null, status = "paid") => {
    d.db.prepare("INSERT INTO payments (id, order_id, status, kind, amount, covers, created_at, updated_at, paid_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)").run(id, o.id, status, kind, amount, covers && JSON.stringify(covers), Date.now());
    return d.db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as PaymentRow;
  };
  const een = betaal("tr_1", "recurring", "17.95"), f = readInvoice(d.ctx, createInvoice(d.ctx, o, een)!.row), was = d.ctx.cfg.costs.customerMonthly;
  assert.equal(f.verdeling!.vergoeding, "4.13"); assert.match(renderInvoiceHtml(f), /Waar je geld heen gaat[\s\S]*€ 4,13[\s\S]*schatting/); assert.match(renderInvoiceHtml(f, "en"), /Where your money goes/);
  d.ctx.cfg.costs.customerMonthly = "2.35"; assert.equal(readInvoice(d.ctx, createInvoice(d.ctx, o, een)!.row).verdeling!.vergoeding, "4.13"); d.ctx.cfg.costs.customerMonthly = was;
  betaal("tr_2", "recurring", "17.95", null, "failed"); betaal("tr_3", "recurring", "17.95", null, "failed");
  const alsnog = betaal("tr_4", "settle", "35.90", ["tr_2", "tr_3"]); d.db.prepare("UPDATE payments SET settled_by = 'tr_4' WHERE id IN ('tr_2', 'tr_3')").run();
  const twee = readInvoice(d.ctx, createInvoice(d.ctx, o, alsnog)!.row).verdeling!;
  assert.equal(twee.servers, "11.98"); assert.equal(som(twee), 3590);
});

test("herzien: alleen een eigenaar, na de voorwaarden, 60 dagen vooraf en met precies de lijst die hij zag", async () => {
  assert.deepEqual((await prijs()).voorstel.regels, []);
  // De server wordt € 2,00 duurder. De vergoeding blijft gelijk, dus er komt 2,00 plus 21% btw bij.
  const klein = d.ctx.cfg.bundles.find((b) => b.id === "klein")!, maat = klein.placement[0].size;
  await d.ok("PUT", "/v1/admin/costs", { servers: { [maat]: "7.99" } }, beheer);
  const r = await prijs(), v = r.voorstel, vroeg = plusDagen(todayNl(), 60);
  assert.deepEqual(v.regels.map((x: any) => [x.domein, x.oud, x.nieuw, x.kostenOud, x.kostenNieuw]), ["anna", "bert", "cor"].map((n) => [`${n}.test`, "17.95", "20.37", "10.70", "12.70"]));
  assert.equal(getOrder(d.db, anna.order)!.amount, "17.95", "er wordt niets vanzelf duurder"); assert.equal(r.vroegste, vroeg); assert.equal(r.voorwaarden, "mist");
  const stuur = (b: any, wie = eigenaar) => d.api("POST", "/v1/admin/prijs/herziening", { ingang: vroeg, kenmerk: v.kenmerk, akkoord: true, ...b }, wie);
  assert.equal((await stuur({}, beheer)).status, 403); assert.match((await stuur({})).json.error, /voorwaarden/);
  await d.ok("PUT", "/v1/admin/juridisch/voorwaarden", { body: voorbeeld(d.ctx, "voorwaarden") }, eigenaar);
  assert.equal((await prijs()).voorwaarden, "goed");
  assert.match((await stuur({ ingang: plusDagen(vroeg, -1) })).json.error, /op zijn vroegst/); assert.equal((await stuur({ ingang: "2027-02-31" })).status, 400);
  assert.equal((await stuur({ akkoord: false })).status, 400); assert.equal((await stuur({ kenmerk: "oud" })).status, 409);
  assert.equal(d.mails.filter((m) => /prijs/i.test(m.subject)).length, 0, "nog niemand hoorde iets");

  const na = await stuur({}); assert.equal(na.status, 200, na.text); await d.broker.idle();
  const m = d.mails.filter((x) => /prijs verandert/.test(x.subject)); assert.equal(m.length, 3); assert.match(m[0].text, /€ 20,37[\s\S]*€ 17,95[\s\S]*€ 10,70 naar € 12,70[\s\S]*kosteloos opzeggen/);
  const berichten = (await d.ok("GET", "/v1/announcements", undefined, anna.auth)).announcements; assert.equal(berichten.length, 1, "alleen zijn eigen bericht");
  assert.deepEqual((await abo(anna)).nieuwePrijs, { value: "20.37", vanaf: vroeg }); assert.equal((await abo(anna)).bundle.monthly.value, "17.95");
  assert.equal((await stuur({})).status, 400, "hooguit één keer per jaar"); assert.ok((await prijs()).vroegste > plusDagen(vroeg, 364));
});

test("doorvoeren pas als de volgende betaling na de ingangsdatum valt; wie zelf wijzigde of opzegde blijft buiten schot", async () => {
  const ingang = plusDagen(todayNl(), 60), sub = (n: string) => abonnementen.get(`sub_${n}`);
  const over = async (dagen: number) => { d.db.prepare("UPDATE prijs_wijzigingen SET volgende_at = 0").run(); await voerDoor(d.ctx, plusDagen(todayNl(), dagen)); };
  await over(0); assert.equal(sub("anna").amount.value, "17.95");
  sub("anna").nextPaymentDate = plusDagen(ingang, -1); await over(59); assert.equal(sub("anna").amount.value, "17.95", "deze betaling heeft nog het oude bedrag");
  await setExtraUsers(d.ctx, bert.order, 1); const bedragBert = getOrder(d.db, bert.order)!.amount;
  d.db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(cor.order);
  for (const n of ["anna", "bert", "cor"]) sub(n).nextPaymentDate = plusDagen(ingang, 5);
  await over(59);
  assert.equal(sub("anna").amount.value, "20.37"); assert.equal(getOrder(d.db, anna.order)!.amount, "20.37"); assert.equal((await abo(anna)).nieuwePrijs, undefined);
  assert.equal(sub("bert").amount.value, bedragBert); assert.equal((await d.ok("GET", "/v1/announcements", undefined, bert.auth)).announcements.length, 0);
  assert.equal(sub("cor").amount.value, "17.95");
  assert.deepEqual((await prijs()).voorstel.regels, [], "het verschil telt niet nog een keer");
  const h = (await prijs()).herzieningen[0]; assert.deepEqual([h.klaar, h.vervallen, h.gepland, h.gemaild], [1, 1, 1, 3]);
  assert.equal((await d.api("POST", `/v1/admin/prijs/herziening/${h.id}/intrekken`, {}, eigenaar)).status, 409, "intrekken kan niet meer");
});

test("goedkoper gaat ook door, en intrekken laat alles bij het oude", async () => {
  d.db.prepare("DELETE FROM prijs_wijzigingen").run(); d.db.prepare("DELETE FROM prijs_herzieningen").run();
  const klein = d.ctx.cfg.bundles.find((b) => b.id === "klein")!;
  await d.ok("PUT", "/v1/admin/costs", { servers: { [klein.placement[0].size]: "6.99" } }, beheer);
  const v = (await prijs()).voorstel; assert.equal(v.regels.find((x: any) => x.domein === "anna.test").nieuw, "19.16");
  const r = await d.ok("POST", "/v1/admin/prijs/herziening", { ingang: plusDagen(todayNl(), 60), kenmerk: v.kenmerk, akkoord: true }, eigenaar);
  assert.equal((await d.api("POST", `/v1/admin/prijs/herziening/${r.herzieningen[0].id}/intrekken`, {}, beheer)).status, 403);
  await d.ok("POST", `/v1/admin/prijs/herziening/${r.herzieningen[0].id}/intrekken`, {}, eigenaar); await d.broker.idle();
  assert.equal((await abo(anna)).nieuwePrijs, undefined); assert.match((await d.ok("GET", "/v1/announcements", undefined, anna.auth)).announcements[0].title, /toch niet/);
  abonnementen.get("sub_anna").nextPaymentDate = plusDagen(todayNl(), 70); await voerDoor(d.ctx, plusDagen(todayNl(), 60)); assert.equal(getOrder(d.db, anna.order)!.amount, "20.37");
  assert.equal((await prijs()).vroegste, plusDagen(todayNl(), 60), "een ingetrokken herziening telt niet mee");
});
