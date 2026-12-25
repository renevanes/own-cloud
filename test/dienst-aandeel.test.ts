/** Het aandeel van een wederverkoper gaat over de vergoeding van de Dienst, vastgelegd op het moment van betalen. */
import test from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { afrekening, csv, regels } from "../src/broker/wederverkoop/afrekening.js";
import { bewaar, kaart, koppel } from "../src/broker/wederverkoop/kern.js";
import { vergoedingVan } from "../src/broker/wederverkoop/vergoeding.js";
import { kostenVan } from "../src/broker/prijs/kosten.js";

const op = (s: string) => Date.parse(`${s}T12:00:00Z`), nu = op("2026-05-10");
async function opzet() {
  const d = await proefDienst({ HETZNER_TOKEN: "t" }), klein = d.ctx.cfg.bundles.find((b) => b.id === "klein")!, maat = klein.placement[0].size;
  const k = d.klant("a", { bundle: "klein", amount: "17.95", paidAt: op("2026-01-01") }), w = bewaar(d.db, { naam: "Noord IT", aandeel: 25 });
  d.db.prepare("UPDATE wederverkoper_aandeel SET vanaf = '2026-01'").run(); koppel(d.db, k.order, w.id, op("2026-01-01"));
  const betaal = (id: string, dag: string, o: { bedrag?: string; status?: string; kind?: string; covers?: string[] } = {}) => d.db.prepare("INSERT INTO payments (id, order_id, status, amount, updated_at, kind, created_at, paid_at, covers) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)")
    .run(id, k.order, o.status ?? "paid", o.bedrag ?? "17.95", o.kind ?? "recurring", op(dag), op(dag), o.covers ? JSON.stringify(o.covers) : null);
  const prijs = (servers: Record<string, string>) => { d.ctx.cfg.costs = { ...d.ctx.cfg.costs, servers }; };
  return { ...d, k, w, maat, klein, betaal, prijs, maand: (m: string) => afrekening(d.ctx, w, nu).maanden.find((x) => x.maand === m)! };
}

test("het aandeel is een deel van de vergoeding en verandert niet als de kosten later stijgen", async (t) => {
  const d = await opzet();
  t.after(() => d.stop());
  // 17,95 is 14,83 excl. btw; daar gaan de geschatte kosten af.
  const ver = 1483 - kostenVan(d.ctx, d.klein)!, deel = (c: number) => (Math.round(c / 4) / 100).toFixed(2);
  assert.ok(ver > 0);
  d.betaal("tr_1", "2026-03-01");
  assert.deepEqual([d.maand("2026-03").excl, d.maand("2026-03").vergoeding, d.maand("2026-03").deel], ["14.83", (ver / 100).toFixed(2), deel(ver)]);
  d.prijs({ [d.maat]: "9.99" });
  assert.equal(d.maand("2026-03").deel, deel(ver), "vastgelegd bij de betaling");

  // Kosten hoger dan de prijs: geen aandeel, en ook geen schuld.
  d.prijs({ [d.maat]: "99.00" }); d.betaal("tr_2", "2026-04-01");
  assert.deepEqual([d.maand("2026-04").vergoeding, d.maand("2026-04").deel], ["0.00", "0.00"]);
});

test("terugbetaald en teruggeboekt halen hetzelfde deel er weer af; een achterstand telt per maand", async (t) => {
  const d = await opzet();
  t.after(() => d.stop());
  d.betaal("tr_1", "2026-03-01"); d.betaal("tr_2", "2026-03-15", { status: "charged_back" });
  d.db.prepare("INSERT INTO refunds (id, payment_id, order_id, amount, status, created_at) VALUES ('re_1', 'tr_1', ?, '17.95', 'refunded', ?)").run(d.k.order, op("2026-04-02"));
  d.db.prepare("INSERT INTO events (order_id, kind, detail, at) VALUES (?, 'chargeback', '{\"id\":\"tr_2\"}', ?)").run(d.k.order, op("2026-04-03"));
  assert.equal(Number(d.maand("2026-04").deel), -Number(d.maand("2026-03").deel));
  assert.equal(afrekening(d.ctx, d.w, nu).open, "0.00");
  // Twee maanden in een keer: ook twee keer de kosten eraf.
  d.betaal("tr_3", "2026-05-02", { bedrag: "35.90", kind: "settle", covers: ["tr_1", "tr_2"] });
  assert.ok(Math.abs(vergoedingVan(d.ctx, "tr_3")! - 2 * vergoedingVan(d.ctx, "tr_1")!) <= 1);
});

test("zonder prijs van een server is de vergoeding onbekend en kun je de maand niet afrekenen", async (t) => {
  const d = await opzet(), eva = d.medewerker("eigenaar", "Eva"), pad = `/v1/admin/wederverkopers/${d.w.id}`;
  t.after(() => d.stop());
  const was = d.ctx.cfg.costs.servers; d.prijs({});
  d.betaal("tr_1", "2026-03-01");
  assert.equal(d.maand("2026-03").onbekend, true);
  assert.match(csv(regels(d.ctx, d.w)), /betaling;14,83;onbekend;25;0,00/);
  assert.equal((await d.api("POST", `${pad}/uitbetaald`, { maand: "2026-03" }, eva.auth)).status, 409);
  d.prijs(was);
  assert.equal((await d.api("POST", `${pad}/uitbetaald`, { maand: "2026-03" }, eva.auth)).status, 200);
});

test("een afspraak over de omzet blijft zo tot de Dienst hem zelf omzet", async (t) => {
  const d = await opzet();
  t.after(() => d.stop());
  assert.equal(kaart(d.db, d.w).over, "vergoeding", "nieuw gaat over de vergoeding");
  d.db.prepare("UPDATE wederverkoper_aandeel SET over = 'omzet', procent = 10").run();
  bewaar(d.db, { telefoon: "0101234567", aandeel: 10, overVergoeding: false }, d.w.id);
  assert.deepEqual([kaart(d.db, d.w).over, kaart(d.db, d.w).overStraks], ["omzet", undefined]);
  bewaar(d.db, { aandeel: 25, overVergoeding: true }, d.w.id);
  const na = kaart(d.db, d.w);
  assert.deepEqual([na.over, na.aandeel, na.overStraks, na.aandeelStraks], ["omzet", 10, "vergoeding", 25]);
});
