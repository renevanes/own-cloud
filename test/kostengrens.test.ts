/** De grens per maand (src/kostengrens.ts, src/cluster/dubbel.ts): welke telt, wanneer hij is bevestigd, en wanneer je cloud zelf geld mag uitgeven. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROFIELEN, weeg, type Kandidaat, type Staat } from "../src/cluster/afweging.js";
import { dubbelBetaald, dubbelDagen, dubbelStand, nuDubbel, voorNiets, type Verhuizing } from "../src/cluster/dubbel.js";
import { GEVRAAGD, bovenGrens, kiesGrens, kostenGrens, stelVoor, waaromNietUitgeven } from "../src/kostengrens.js";

const cloud = (o: Record<string, unknown> = {}) => {
  const m = new Map(Object.entries(o).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])), lees = (k: string) => m.get(k);
  return { m, lees, nu: () => kostenGrens(lees), kies: (n: number | null, ja = false) => { for (const [k, v] of Object.entries(kiesGrens(lees, n, ja, 1))) m.set(k, v); return kostenGrens(lees); } };
};
const profiel = (max: number | null, zelf = false) => ({ profiel: "gewoon", max, zelf });

test("een oude grens telt, maar is niet bevestigd; verschillen de twee, dan telt de laagste", () => {
  assert.deepEqual(cloud().nu(), { bedrag: null, bevestigd: false, botst: null });
  assert.deepEqual(cloud({ budget_month: "20" }).nu(), { bedrag: 20, bevestigd: false, botst: null });
  assert.deepEqual(cloud({ cost_budget: "25" }).nu(), { bedrag: 25, bevestigd: false, botst: null });
  assert.deepEqual(cloud({ plaats_voorkeur: profiel(30) }).nu(), { bedrag: 30, bevestigd: false, botst: null });
  assert.deepEqual(cloud({ cost_budget: "25", plaats_voorkeur: profiel(60) }).nu(), { bedrag: 25, bevestigd: false, botst: { kosten: 25, profiel: 60 } });
  assert.deepEqual(cloud({ cost_budget: "60", plaats_voorkeur: profiel(25) }).nu(), { bedrag: 25, bevestigd: false, botst: { kosten: 60, profiel: 25 } });
  assert.equal(cloud({ cost_budget: "", budget_month: "20" }).nu().bedrag, null, "in de app weggehaald");
  assert.equal(cloud({ cost_budget: "25", plaats_voorkeur: "{kapot" }).nu().bedrag, 25);
});

test("bevestigen maakt er één bedrag van, en laat de schakelaar staan", () => {
  const c = cloud({ cost_budget: "25", plaats_voorkeur: profiel(60, true), [GEVRAAGD]: "123" });
  assert.deepEqual(c.kies(60, true), { bedrag: 60, bevestigd: true, botst: null });
  assert.deepEqual(JSON.parse(c.lees("plaats_voorkeur")!), profiel(60, true)); assert.equal(c.lees(GEVRAAGD), "", "raakt hij de bevestiging kwijt, dan vraagt hij het weer");
  assert.equal(c.kies(40).bevestigd, true, "lager mag zonder opnieuw te bevestigen");
  assert.deepEqual(c.kies(41), { bedrag: 41, bevestigd: false, botst: null }, "hoger niet");
  c.kies(50, true); assert.deepEqual(c.kies(null, true), { bedrag: null, bevestigd: false, botst: null }); assert.equal(JSON.parse(c.lees("plaats_voorkeur")!).zelf, false, "zonder grens doet hij niets zelf");
});

test("verandert een oudere server of de beheerconsole iets, dan is de grens niet meer bevestigd", () => {
  const c = cloud({ plaats_voorkeur: profiel(null) }); assert.equal(c.kies(60, true).bevestigd, true);
  c.m.set("plaats_voorkeur", JSON.stringify(profiel(200))); assert.deepEqual(c.nu(), { bedrag: 60, bevestigd: false, botst: { kosten: 60, profiel: 200 } });
  c.kies(60, true); c.m.delete("cost_budget"); c.m.set("budget_month", "90"); assert.deepEqual([c.nu().bedrag, c.nu().bevestigd], [60, false]);
  const zonder = cloud(); assert.equal(zonder.kies(30, true).bevestigd, true, "ook zonder profiel");
});

test("zelf geld uitgeven: alleen met een bevestigde grens, bekende prijzen, en als het eenmalige bedrag er ook in past", () => {
  const ja = { bedrag: 60, bevestigd: true, botst: null };
  assert.match(waaromNietUitgeven({ bedrag: null, bevestigd: false, botst: null }, { straks: 1 })!, /nog geen grens/);
  assert.match(waaromNietUitgeven({ ...ja, bevestigd: false }, { straks: 1 })!, /nog niet bevestigd/);
  assert.match(waaromNietUitgeven({ ...ja, bevestigd: false, botst: { kosten: 60, profiel: 70 } }, { straks: 1 })!, /andere grens/);
  assert.match(waaromNietUitgeven(ja, { straks: null })!, /in euro's bekend/); assert.match(waaromNietUitgeven(ja, { straks: 10, eenmalig: null })!, /in euro's bekend/);
  assert.match(waaromNietUitgeven(ja, { straks: 60.01 })!, /boven je grens per maand/); assert.match(waaromNietUitgeven(ja, { straks: 59, eenmalig: 1.5 })!, /eenmalige kosten/);
  assert.equal(waaromNietUitgeven(ja, { straks: 59, eenmalig: 1 }), null);
  assert.deepEqual([20, 41, 100, 5].map(stelVoor), [30, 60, 130, 20]);
});

test("zelf doorvoeren boven je grens mag: je ziet vooraf de bedragen, en je grens blijft zoals hij was", () => {
  const c = cloud({ cost_budget: "60" }), g = c.nu(); assert.equal(g.bevestigd, false, "ook een grens die nog niet is bevestigd waarschuwt");
  assert.equal(bovenGrens(g, { straks: 59, eenmalig: 1 }), null); assert.equal(bovenGrens(cloud().nu(), { straks: 500 }), null, "zonder grens valt er niets te overschrijden");
  assert.match(bovenGrens(g, { straks: 72.5, eenmalig: 3 })!, /€ 72,50 per maand.*grens van € 60,00/); assert.match(bovenGrens(g, { straks: 55, eenmalig: 8.5 })!, /Deze maand.*€ 63,50.*grens van € 60,00/);
  assert.match(bovenGrens(g, { straks: null })!, /in euro's bekend.*€ 60,00/); assert.match(bovenGrens(g, { straks: 20, eenmalig: null })!, /in euro's bekend/); assert.deepEqual(c.nu(), g);
});

test("het advies telt verkeer, vaste kosten en btw mee voor de grens", () => {
  const plek = (naam: string, bedrag: number): Kandidaat => ({ kind: "data", provider: naam, naam, region: "r", stad: naam, country: "NL", size: "s", bedrag, oordeel: "europees" });
  const v = { profiel: "gewoon", ...PROFIELEN.find((p) => p.aanrader)!.v, uitval: 0, beslist: 0, eisen: {}, max: 30, zelf: false }, nu: Staat[] = [{ ...plek("A", 20), nodeId: "n1", vast: false }];
  const doe = (rest?: { keer: number; erbij: number }) => weeg(v as never, [], nu, 2, undefined, undefined, undefined, rest);
  assert.deepEqual([doe()!.bedrag, doe()!.alles], [22, 22]);
  assert.deepEqual([doe({ keer: 1.21, erbij: 3 })!.bedrag, doe({ keer: 1.21, erbij: 3 })!.alles], [22, 29.62]);
  assert.equal(doe({ keer: 1.21, erbij: 4 }), null, "€ 30,62 past niet in € 30");
});

test("oude en nieuwe servers samen: wat dubbel draait is een eenmalig bedrag", () => {
  const DAG = 864e5, w: Verhuizing = { fase: "kijk", begonnen: 0, spawn: ["j1"], weg: ["oud"], vorige: [{ nodeId: "oud", provider: "a", bedrag: 30 }, { nodeId: "blijft", provider: "a", bedrag: 30 }, { nodeId: "thuis", provider: "manual", bedrag: 0 }], servers: [{ nodeId: null, provider: "b", bedrag: 15 }, { nodeId: "blijft", provider: "a", bedrag: 30 }] };
  assert.deepEqual(dubbelBetaald(w, 2 * DAG), [{ at: 2 * DAG, aanbieder: "a", wat: "verhuizing", bedrag: 2 }]);
  assert.deepEqual(voorNiets(w, 2 * DAG), [{ at: 2 * DAG, aanbieder: "b", wat: "verhuizing", bedrag: 1 }]);
  assert.deepEqual(dubbelBetaald({ ...w, spawn: [] }, DAG), [], "alleen iets weg: niets dubbel");
  assert.deepEqual(dubbelStand(w, 1, 5 * DAG), { dag: 1, tot: 5 }); assert.deepEqual(dubbelStand(w, 1.2, 5 * DAG), { dag: 1.2, tot: 6 }, "met btw"); assert.equal(dubbelStand({ ...w, spawn: [] }, 1, DAG), null);
  assert.equal(dubbelStand({ ...w, vorige: [{ nodeId: "oud", provider: "a", bedrag: null }] }, 1, DAG), null, "prijs onbekend"); assert.equal(dubbelStand({ ...w, weg: ["thuis"] }, 1, DAG), null, "een eigen machine kost niets extra");
  assert.deepEqual([0, 200, 500, 2000].map(dubbelDagen), [2, 2, 3, 9], "een grote cloud doet er langer dan een dag over");
  const svc = (x: Verhuizing | null, state: object) => ({ getSetting: () => JSON.stringify(x), db: { prepare: () => ({ get: () => ({ state: JSON.stringify(state) }) }) } }) as never;
  assert.deepEqual([...nuDubbel(svc(w, { nodeId: "nieuw" }), DAG).weg], ["oud"]);
  assert.deepEqual([...nuDubbel(svc(w, {}), DAG).weg], [], "de nieuwe staat er nog niet");
  assert.deepEqual([...nuDubbel(svc({ ...w, fase: "mislukt" }, { nodeId: "nieuw" }), DAG).weg], []); assert.deepEqual([...nuDubbel(svc(null, {}), DAG).weg], []);
});
