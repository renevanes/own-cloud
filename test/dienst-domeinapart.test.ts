/** Goedkoper inkopen: back-ups in goedkope opslag, en een domeinnaam die alleen betaalt wie er een via de aanbieder heeft. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { mollie } from "./helpers/klantreis.js";
import { REGISTRANT, twoDiensten } from "./helpers/two-diensten.js";
import { HETZNER_BUNDLES } from "../src/broker/config.js";
import { toCents, vatSplit } from "../src/broker/bedrag.js";
import { getOrder, setSetting } from "../src/broker/db.js";
import { changeBundle } from "../src/broker/billing.js";
import { voorbeeld } from "../src/broker/juridisch.js";
import { kostenVan, verdeling } from "../src/broker/prijs/kosten.js";
import { type Plek, laagBijSchrijven } from "../src/cluster/lagen.js";

test("back-ups in goedkope opslag: lagere kosten, en de cloud schrijft ze daar", async (t) => {
  const d = await proefDienst({ HETZNER_TOKEN: "t" }), eigenaar = d.medewerker("eigenaar", "Eva").auth, beheer = d.medewerker("beheer", "Bea").auth;
  t.after(() => d.stop());
  const pakket = () => d.ctx.cfg.bundles.find((b) => b.id === "compleet")!, was = kostenVan(d.ctx, pakket())!, { storage, includes } = pakket();
  const stand = async () => (await d.ok("GET", "/v1/admin/prijs", undefined, eigenaar)).bundels.find((b: any) => b.id === "compleet");
  assert.equal((await stand()).passend, "34.95");
  // Alleen een back-up kan goedkoop: de werkkopie moet altijd meteen te lezen zijn.
  await d.ok("PUT", "/v1/admin/bundles/compleet", { storage: storage.map((s) => ({ ...s, zuinig: true })) }, beheer);
  assert.deepEqual(pakket().storage.map((s) => [s.purpose, !!s.zuinig]), [["replica", false], ["backup", true]]);
  const c = d.ctx.cfg.costs, scheelt = Math.round(includes.storageGb * (Number(c.storageGbMonthly) - Number(c.storageZuinigGbMonthly)) * 100);
  assert.ok(scheelt > 0); assert.ok(Math.abs(was - kostenVan(d.ctx, pakket())! - scheelt) <= 1);
  const nu = await stand(); assert.equal(nu.prijs, "34.95", "er verandert niets vanzelf"); assert.ok(toCents(nu.passend) < 3495); assert.equal(nu.vergoeding, "6.20", "de vergoeding blijft gelijk");

  const plek = (name: string, purpose: "replica" | "backup", zuinig?: boolean): Plek => ({ name, purpose, type: "s3", endpoint: "https://s3.nl-ams.scw.cloud", ...(zuinig ? { zuinig } : {}) }) as Plek;
  const kopie = plek("kopie", "replica"), gewoon = plek("back-up", "backup"), goedkoop = plek("back-up", "backup", true);
  assert.equal(laagBijSchrijven(null, goedkoop, [kopie, goedkoop], "files/aa/bb", 5e6), "zuinig"); assert.equal(laagBijSchrijven(null, gewoon, [kopie, gewoon], "files/aa/bb", 5e6), "gewoon");
  assert.equal(laagBijSchrijven(null, goedkoop, [goedkoop], "files/aa/bb", 5e6), "gewoon", "de enige kopie staat nooit in de goedkope soort");
  assert.equal(laagBijSchrijven(null, goedkoop, [kopie, goedkoop], "db/snap", 5e6), "gewoon", "de database ook niet");
});

test("een domeinnaam apart: wie er geen heeft betaalt hem niet, en onze vergoeding blijft gelijk", { timeout: 120_000 }, async (t) => {
  const w = await twoDiensten(), { A, api, login, pay, order, until } = w, { ctx } = A.broker, { db } = ctx, m = mollie(w);
  t.after(() => w.close());
  ctx.cfg.hetzner.token = "t"; ctx.cfg.bundles = HETZNER_BUNDLES.map((b) => structuredClone(b)); db.prepare("DELETE FROM settings WHERE key = 'vaste_vergoeding'").run(); setSetting(db, "prijs_tonen", true);
  db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1), ('b', 'bea@dienst.test', 'Bea', 'beheer', 1)").run();
  const { sha256 } = await import("../src/broker/db.js");
  for (const [id, x] of [["s", "a"], ["b", "b"]]) db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(x.repeat(64)), id, Date.now(), Date.now());
  const staf = (method: string, pad: string, body?: unknown, wie = "a") => fetch(A.PUBLIC + pad, { method, headers: { authorization: `Staff ${wie.repeat(64)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, json: await r.json() as any }));
  const apart = (b: unknown, wie?: string) => staf("PUT", "/v1/admin/prijs/domein", b, wie), info = async () => (await api(A, "GET", "/v1/info")).json;
  const compleet = () => ctx.cfg.bundles.find((b) => b.id === "compleet")!, over = (incl: string, domein?: true) => vatSplit(toCents(incl), 21).excl - kostenVan(ctx, { ...compleet(), domein })!;
  const bestel = async (wie: string, domain: object, extra: object = {}) => { const token = await login(A, `${wie}@elders.test`); return { token, r: await api(A, "POST", "/v1/orders", { bundle: "compleet", domain, registrant: REGISTRANT, acceptTerms: true, ...extra }, token) }; };
  const inJaar = () => staf("GET", "/v1/admin/prijs").then((r) => r.json.voorstel);

  // Een klant van ervoor, met een domeinnaam via ons, en een met een eigen domeinnaam.
  const oud = await bestel("oud", { mode: "register", name: "oud.nl" }); assert.equal(oud.r.status, 200, oud.r.text); assert.equal(getOrder(db, oud.r.json.orderId)!.amount, "34.95");
  const eigen = await bestel("eigen", { mode: "own", name: "eigen.test" });
  for (const x of [oud, eigen]) { await pay(A, x.r.json.orderId); await until("klaar", async () => (await order(A, x.r.json.orderId, x.token)).status === "ready"); }
  assert.ok((await info()).bundles.every((b: any) => !b.metDomein)); assert.equal((await info()).domeinPrijs, null);

  await t.test("alleen de eigenaar kiest het, en nooit onder wat hij ons kost", async () => {
    assert.equal((await apart({ aan: true }, "b")).status, 403); assert.equal((await apart({ aan: "ja" })).status, 400);
    const laag = await apart({ aan: true, prijs: "1,00" }); assert.equal(laag.status, 409); assert.match(laag.json.error, /Lager dan € 1,21/);
    const r = await apart({ aan: true }); assert.equal(r.status, 200); assert.deepEqual(r.json.domein, { aan: true, prijs: null, kostprijs: "1.21", nu: "1.21" });
    const b = r.json.bundels.find((x: any) => x.id === "compleet"); assert.equal(b.prijs, "34.95"); assert.equal(b.passend, "33.73", "de prijs die nu bij dezelfde vergoeding hoort"); assert.equal(b.vergoeding, "6.20");
    assert.equal((await staf("POST", "/v1/admin/prijs/pakket/compleet/overnemen", { prijs: "33.73" })).status, 200);
    assert.equal(over("33.73"), 620); assert.ok(Math.abs(over("34.95", true) - 620) <= 1, "met een domeinnaam houden we hetzelfde over");
  });

  await t.test("een nieuwe klant ziet en betaalt het alleen met een domeinnaam", async () => {
    const i = await info(), b = i.bundles.find((x: any) => x.id === "compleet");
    assert.equal(i.domeinPrijs, "1.21"); assert.equal(b.monthly.value, "33.73"); assert.equal(b.metDomein.monthly.value, "34.94"); assert.equal(b.verdeling.zonderDomein, true); assert.equal(b.metDomein.verdeling.zonderDomein, undefined);
    assert.equal(toCents(b.metDomein.verdeling.betaling) - toCents(b.verdeling.betaling), 100);
    const gratis = await bestel("zonder", { mode: "own", name: "zonder.test" }); assert.equal(gratis.r.status, 200, gratis.r.text); assert.equal(m.laatste(gratis.r.json.orderId).amount.value, "33.73");
    const stil = await bestel("nieuw", { mode: "register", name: "nieuw.nl" }); assert.equal(stil.r.status, 409, "een app die het niet laat zien, bestelt het ook niet"); assert.match(stil.r.json.error, /€ 1,21 per maand extra/);
    const met = await bestel("nieuw", { mode: "register", name: "nieuw.nl" }, { domeinPrijs: "1.21" }); assert.equal(met.r.status, 200, met.r.text); assert.equal(m.laatste(met.r.json.orderId).amount.value, "34.94");
    assert.match(voorbeeld(ctx, "voorwaarden"), /registreren of verhuizen\), voor € 1,21 per maand extra/);
    // Van pakket wisselen houdt de domeinnaam erbij, en het scherm noemt dat bedrag vooraf.
    await pay(A, met.r.json.orderId); await until("klaar", async () => (await order(A, met.r.json.orderId, met.token)).status === "ready");
    const abo = (await api(A, "GET", `/v1/orders/${met.r.json.orderId}/billing`, undefined, met.token)).json, ruim = abo.bundles.find((x: any) => x.id === "ruim").monthly.value;
    assert.equal(ruim, "71.16"); await changeBundle(ctx, met.r.json.orderId, "ruim"); assert.equal(getOrder(db, met.r.json.orderId)!.amount, ruim);
  });

  await t.test("een jaar vast telt de domeinnaam twaalf keer", async () => {
    await staf("PUT", "/v1/admin/prijs/jaar", { aan: true }); db.prepare("INSERT INTO legal_docs (kind, version, body, created_at) VALUES ('voorwaarden', 1, ?, 1)").run(voorbeeld(ctx, "voorwaarden"));
    const b = (await info()).bundles.find((x: any) => x.id === "compleet"); assert.equal(toCents(b.metDomein.jaar.totaal) - toCents(b.jaar.totaal), 12 * 121);
    const r = await bestel("jaar", { mode: "register", name: "jaar.nl" }, { domeinPrijs: "1.21", termijn: "jaar" }); assert.equal(r.r.status, 200, r.r.text); assert.equal(m.laatste(r.r.json.orderId).amount.value, b.metDomein.jaar.totaal);
  });

  await t.test("wie al klant was: met een domeinnaam blijft alles gelijk, zonder gaat hij bij een herziening omlaag", async () => {
    const v = await inJaar(), van = (x: typeof oud) => v.regels.find((y: any) => y.orderId === x.r.json.orderId);
    assert.equal(van(oud), undefined); assert.equal(van(eigen).oud, "34.95"); assert.equal(van(eigen).nieuw, "33.74");
    assert.equal(verdeling(ctx, "34.95", { ...compleet(), domein: true })!.zonderDomein, undefined);
    // Weer uit: dan hoort de oude prijs er weer bij.
    const uit = await apart({ aan: false }); assert.equal(uit.json.bundels.find((x: any) => x.id === "compleet").passend, "34.94"); assert.deepEqual((await inJaar()).regels.filter((y: any) => y.orderId === eigen.r.json.orderId), []);
  });
});
