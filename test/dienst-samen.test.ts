/** Klussen (voorstel, akkoord, tijd, betalen) en het collectief (wensen, stemmen, samen betalen, jaarcijfers). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { type InvoiceRow, getOrder } from "../src/broker/db.js";
import { todayNl } from "../src/broker/context.js";
import { readInvoice, renderInvoiceHtml } from "../src/broker/invoice.js";
import { handleWebhook } from "../src/broker/payments.js";

let d: Awaited<ReturnType<typeof proefDienst>>, eigenaar: string, hulp: string;
let anna: ReturnType<typeof d.klant>, bert: ReturnType<typeof d.klant>;
const betalingen = new Map<string, any>(), terug: { id: string; value: string }[] = [];
type Klant = { order: string; auth: string };
const samen = (k: Klant) => d.ok("GET", `/v1/orders/${k.order}/samen`, undefined, k.auth);
const doe = (k: Klant, b: Record<string, unknown>) => d.ok("POST", `/v1/orders/${k.order}/samen`, b, k.auth);
const fout = async (k: Klant, b: Record<string, unknown>, status: number) => { const r = await d.api("POST", `/v1/orders/${k.order}/samen`, b, k.auth); assert.equal(r.status, status, r.text); return r.json.error as string; };
const beheer = (pad: string, b?: unknown, auth = hulp) => d.ok(b === undefined ? "GET" : "POST", `/v1/admin/klussen${pad}`, b, auth);
const nee = async (pad: string, b: unknown, status: number) => assert.equal((await d.api("POST", `/v1/admin/klussen${pad}`, b, hulp)).status, status);
const eerste = async (k: Klant) => (await samen(k)).klussen.lijst[0];
/** De klant drukt op betalen; geeft het nummer van de betaling bij het nagebootste Mollie. */
const betaal = async (k: Klant, id: string) => { assert.match((await doe(k, { doe: "klus-betaal", id })).checkoutUrl, /^https:/); return [...betalingen.keys()].at(-1)!; };
const isBetaald = (id: string) => { Object.assign(betalingen.get(id), { status: "paid", paidAt: new Date().toISOString() }); return handleWebhook(d.ctx, id); };
/** Van aanvraag tot akkoord. */
async function loopt(k: Klant, voorstel: Record<string, unknown>, meteen = true) {
  await doe(k, { doe: "klus-vraag", soort: "bouwen", titel: "Iets nieuws", tekst: "Graag" });
  const id = (await samen(k)).klussen.lijst.find((x: any) => x.stand === "gevraagd").id, v = await beheer(`/${id}/voorstel`, { voorstel: "Zo doen we het", ...voorstel });
  await doe(k, { doe: "klus-akkoord", id, hooguit: v.hooguit, meteen });
  return id as string;
}

before(async () => {
  d = await proefDienst({ HETZNER_TOKEN: "t" });
  eigenaar = d.medewerker("eigenaar", "Eva").auth; hulp = d.medewerker("support", "Hanna").auth;
  anna = d.klant("anna"); bert = d.klant("bert");
  Object.assign(d.ctx.apis.mollie, {
    createPayment: async (b: any) => { const id = `tr_${betalingen.size + 1}`, p = { ...b, id, status: "open", createdAt: new Date().toISOString(), _links: { checkout: { href: `https://mollie.test/${id}` } } }; betalingen.set(id, p); return p; },
    getPayment: async (id: string) => structuredClone(betalingen.get(id)),
    createRefund: async (id: string, b: any) => { terug.push({ id, value: b.amount.value }); return { id: `re_${terug.length}x`, status: "queued", amount: b.amount }; },
  });
});
after(() => d.stop());

test("staat uit tot de aanbieder het aanzet, en alleen bij de eigen cloud", async () => {
  assert.equal((await d.ok("GET", `/v1/orders/${anna.order}/billing`, undefined, anna.auth)).samen, undefined);
  assert.deepEqual(await samen(anna), { klussen: null, collectief: null });
  await fout(anna, { doe: "klus-vraag", soort: "meedenken", titel: "a", tekst: "b" }, 409); await fout(anna, { doe: "lid" }, 409); await fout(anna, { doe: "constructor" }, 400);
  assert.equal((await d.api("PUT", "/v1/admin/klussen/instelling", { aan: true }, hulp)).status, 403, "een medewerker voor hulp zet dit niet aan");
  await d.ok("PUT", "/v1/admin/klussen/instelling", { aan: true }, eigenaar);
  assert.equal((await d.ok("GET", `/v1/orders/${anna.order}/billing`, undefined, anna.auth)).samen, true);
  assert.equal((await d.api("GET", `/v1/orders/${anna.order}/samen`, undefined, bert.auth)).status, 404);
  const s = (await samen(anna)).klussen; assert.equal(s.perUur, "121.00"); assert.equal(s.perKwartier, "30.25");
});

test("per kwartier: schatting, akkoord, meer tijd vragen, betalen en de factuur", async () => {
  await doe(anna, { doe: "klus-vraag", soort: "meedenken", titel: "Mijn website", tekst: "Welke zal ik kiezen?" });
  let k = await eerste(anna); assert.equal(k.stand, "gevraagd"); assert.ok(k.ticketId, "het gesprek loopt als hulpvraag");
  await nee(`/${k.id}/uren`, { kwartieren: 1, wat: "Te vroeg" }, 409);
  await beheer(`/${k.id}/voorstel`, { voorstel: "Ik zoek drie opties uit", kwartieren: 2 });
  k = await eerste(anna); assert.equal(k.hooguit, "60.50");
  await fout(bert, { doe: "klus-akkoord", id: k.id, hooguit: "60.50" }, 404);
  assert.match(await fout(anna, { doe: "klus-akkoord", id: k.id, hooguit: "30.25" }, 409), /veranderd/);
  await doe(anna, { doe: "klus-akkoord", id: k.id, hooguit: "60.50", meteen: true });
  await beheer(`/${k.id}/uren`, { kwartieren: 2, wat: "Uitgezocht" });
  await nee(`/${k.id}/uren`, { kwartieren: 1, wat: "Meer dan afgesproken" }, 409);
  await beheer(`/${k.id}/meer`, { kwartieren: 3, reden: "Eén optie viel af" });
  assert.equal((await eerste(anna)).meer.hooguit, "90.75");
  await nee(`/${k.id}/uren`, { kwartieren: 1, wat: "Zonder antwoord" }, 409);
  await doe(anna, { doe: "klus-meer", id: k.id }); await beheer(`/${k.id}/uren`, { kwartieren: 1, wat: "Nog één bekeken" });
  await nee(`/${k.id}/klaar`, { bedrag: "100,00" }, 400);
  await beheer(`/${k.id}/klaar`, {}); k = await eerste(anna); assert.equal(k.teBetalen, "90.75"); assert.equal(k.uren.length, 2);

  // Twee keer op betalen gedrukt en allebei betaald: de tweede gaat terug.
  const een = await betaal(anna, k.id), twee = await betaal(anna, k.id);
  await isBetaald(een); assert.equal((await eerste(anna)).stand, "betaald");
  await isBetaald(twee); assert.deepEqual(terug, [{ id: twee, value: "90.75" }]);
  await isBetaald(een); assert.equal(terug.length, 1);
  const o = getOrder(d.db, anna.order)!, f = (d.db.prepare("SELECT * FROM invoices WHERE order_id = ?").all(o.id) as InvoiceRow[]).map((r) => readInvoice(d.ctx, r)).find((x) => /website/.test(JSON.stringify(x)))!;
  assert.ok(f, "er is een factuur"); const html = renderInvoiceHtml(f); assert.match(html, /Meedenken: Mijn website/); assert.match(html, /3 kwartieren/); assert.match(html, /90,75/);
  assert.equal(o.status, "ready", "het abonnement verandert niet");
});

test("bedenktijd: zonder toestemming begint het werk na veertien dagen", async () => {
  const id = await loopt(bert, { kwartieren: 4 }, false), k = await eerste(bert);
  assert.ok(k.vanaf > todayNl()); await nee(`/${id}/uren`, { kwartieren: 1, wat: "Te vroeg" }, 409);
  await doe(bert, { doe: "klus-stop", id }); assert.equal((await eerste(bert)).stand, "vervallen");
  await fout(bert, { doe: "klus-betaal", id }, 409);
});

test("stoppen: per kwartier betaal je wat er gedaan is, bij een vaste prijs naar verhouding", async () => {
  let id = await loopt(bert, { kwartieren: 8 }); await beheer(`/${id}/uren`, { kwartieren: 1, wat: "Begonnen" });
  await doe(bert, { doe: "klus-stop", id }); assert.equal((await beheer(`/${id}`)).teBetalen, "30.25");
  id = await loopt(bert, { reken: "vast", prijs: "500,00" }); await beheer(`/${id}/uren`, { kwartieren: 4, wat: "Ontwerp" });
  await doe(bert, { doe: "klus-stop", id }); await nee(`/${id}/uren`, { kwartieren: 1, wat: "Na het stoppen" }, 409); await nee(`/${id}/klaar`, {}, 400);
  await beheer(`/${id}/klaar`, { bedrag: "100" }); assert.equal((await beheer(`/${id}`)).teBetalen, "100.00");
});

test("zolang bestellen dicht is, kan niemand akkoord geven", async () => {
  await doe(bert, { doe: "klus-vraag", soort: "overzetten", titel: "Foto's", tekst: "Van mijn oude account" });
  const id = (await samen(bert)).klussen.lijst.find((x: any) => x.stand === "gevraagd").id, v = await beheer(`/${id}/voorstel`, { voorstel: "Alles over", reken: "vast", prijs: "50" });
  d.ctx.zonderSlot = false;
  await fout(bert, { doe: "klus-akkoord", id, hooguit: v.hooguit, meteen: true }, 409); d.ctx.zonderSlot = true;
  await beheer(`/${id}/afwijzen`, {}); assert.equal((await beheer(`/${id}`)).stand, "vervallen");
});

test("collectief: lid worden, stemmen en samen een wens betalen", async () => {
  const col = (method: string, pad: string, b?: unknown) => d.ok(method, `/v1/admin/collectief${pad}`, b, eigenaar), wens = async (k: Klant, t: string) => (await samen(k)).collectief.wensen.find((w: any) => w.titel === t);
  await col("PUT", "", { aan: true }); assert.equal((await d.api("GET", "/v1/admin/collectief", undefined, hulp)).status, 403);
  await fout(anna, { doe: "wens", titel: "Kookboek", tekst: "Recepten" }, 403);
  for (const k of [anna, bert]) await doe(k, { doe: "lid" });
  await doe(anna, { doe: "wens", titel: "Kookboek", tekst: "Recepten bewaren" });
  assert.ok(await wens(anna, "Kookboek")); assert.equal(await wens(bert, "Kookboek"), undefined, "eerst bekijkt de aanbieder hem");
  const id = (await wens(anna, "Kookboek")).id; await fout(bert, { doe: "stem", id }, 404); await fout(anna, { doe: "stem", id }, 409);
  await col("PUT", `/wensen/${id}`, { stand: "open", doel: "100,00" });
  for (const k of [anna, bert, bert]) await doe(k, { doe: "stem", id });
  const w = await wens(bert, "Kookboek"); assert.equal(w.stemmen, 2); assert.ok(!JSON.stringify(w).includes("anna"), "zonder naam van wie hem instuurde");
  await fout(anna, { doe: "bijdrage", id, bedrag: "90" }, 400);
  await doe(anna, { doe: "bijdrage", id, bedrag: "90", akkoord: true }); await doe(bert, { doe: "bijdrage", id, bedrag: "60,00", akkoord: true });
  assert.equal((await d.api("PUT", `/v1/admin/collectief/wensen/${id}`, { doel: "500" }, eigenaar)).status, 409, "het bedrag ligt vast na een toezegging");
  await col("PUT", `/wensen/${id}`, { stand: "bezig" });
  // Binnen veertien dagen mag je je altijd bedenken; daarna, als er gebouwd wordt, niet meer.
  assert.equal((await wens(bert, "Kookboek")).mijn.terug, true); d.db.prepare("UPDATE wens_bijdragen SET at = at - ?").run(16 * 864e5); await fout(bert, { doe: "geen-bijdrage", id }, 409);
  await doe(bert, { doe: "geen-lid" });
  await col("PUT", `/wensen/${id}`, { stand: "klaar" });
  const deel = async (k: Klant) => (await samen(k)).klussen.lijst.find((x: any) => x.soort === "wens").teBetalen;
  assert.equal(await deel(anna), "60.00"); assert.equal(await deel(bert), "40.00", "meer toegezegd dan nodig: ieder naar verhouding");
  assert.equal((await d.api("PUT", `/v1/admin/collectief/wensen/${id}`, { stand: "open" }, eigenaar)).status, 409);
});

test("jaarcijfers: alleen een jaar dat voorbij is, met teruggestorte bedragen eraf", async () => {
  const jaar = Number(todayNl().slice(0, 4)) - 1, op = Date.UTC(jaar, 5, 1);
  const zet = (id: string, soort: string, bedrag: string) => d.db.prepare("INSERT INTO payments (id, order_id, status, kind, amount, created_at, updated_at, paid_at) VALUES (?, ?, 'paid', ?, ?, ?, ?, ?)").run(id, anna.order, soort, bedrag, op, op, op);
  zet("tr_oud1", "recurring", "34.95"); zet("tr_oud2", "recurring", "34.95"); zet("tr_oud3", "klus", "121.00");
  d.db.prepare("INSERT INTO refunds (id, payment_id, order_id, amount, status, created_at) VALUES ('re_1', 'tr_oud2', ?, '34.95', 'refunded', ?)").run(anna.order, op);
  const pad = "/v1/admin/collectief/jaren/";
  assert.equal((await d.api("PUT", `${pad}${jaar + 1}`, {}, eigenaar)).status, 400);
  const j = (await d.ok("PUT", pad + jaar, { vast: "120", voordeel: "0", toelichting: "Eerste jaar" }, eigenaar)).jaren[0];
  assert.equal(j.ontvangen, "28.88"); assert.equal(j.klussen, "100.00"); assert.equal(j.klanten, 1); assert.equal(j.vast, "120.00");
  assert.equal(Math.round((Number(j.kosten) + Number(j.vergoeding)) * 100), 2888);
  assert.equal((await samen(anna)).collectief.jaren.length, 1); assert.equal((await samen(bert)).collectief.jaren.length, 0, "alleen leden zien de cijfers");
});
