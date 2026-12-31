/** Is een goedkope klasse onder de streep echt goedkoper? Met de prijzen van de aanbieders, en wat je cloud zelf leest. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { zetRitme } from "../src/cluster/backupdoelen.js";
import { alleKlassen } from "../src/cluster/klassen.js";
import { duurRitme, leesKosten, leestVan, maakReken, onderDeStreep } from "../src/cluster/klassekosten.js";
import { STANDAARD, TEMPO, klasse, laagBijSchrijven, per100, teVerplaatsen, type Laag, type Lijsten } from "../src/cluster/lagen.js";
import type { StoreConfig } from "../src/cluster/stores.js";

const DAG = 864e5, MB = 1024 ** 2, GB = 1e9, nu = Date.now(), F = "files/ab/" + "a".repeat(64);
const ovh = (region: string, purpose: "replica" | "backup" = "replica", name = `ovh-${region}`): StoreConfig => ({ name, type: "s3", purpose, region });
const een = ovh("gra"), drie = ovh("eu-west-par"), ams: StoreConfig = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" }, aws: StoreConfig = { name: "aws-eu-central-1", type: "s3", purpose: "replica", region: "eu-central-1" };
const ander: StoreConfig = { name: "upcloud-kopie", type: "s3", purpose: "backup" };
const PRIJS: Record<string, number> = { "ovh-gra": 0.00661, "ovh-eu-west-par": 0.01303, "scaleway-nl-ams": 0.01606, "upcloud-kopie": 0.02 }, prijs = (n: string) => PRIJS[n] ?? null;
/** Het profiel in dagen tussen twee proeven: zuinig 14, gewoon 7, streng 2. */
function cloud(stores: StoreConfig[], drillEveryDays = 7) {
  const s = new Map<string, string>();
  return { stores: stores.map((config) => ({ name: config.name, config })), policy: () => ({ drillEveryDays }), getSetting: (k: string) => s.get(k), setSettingRaw: (k: string, v: string) => { s.set(k, v); }, gewonePrijs: prijs } as any;
}
const loont = (s: StoreConfig, dagen = 7, naast = ander, grootte = GB) => { const c = cloud([s, naast], dagen); return maakReken([s, naast], prijs, leestVan(c)).loont(s, grootte, TEMPO[2]); };

test("elke prijs heeft een bron en een datum, en een klasse is nooit duurder om te bewaren dan gewoon", () => {
  for (const k of alleKlassen()) { assert.match(k.bron, /^https:\/\//); assert.match(k.op, /^\d{4}-\d\d-\d\d$/); assert.ok(k.prijs! < k.gewoon!, `${k.id} ${k.naam}`); }
});

test("goedkoper bewaren kan onder de streep duurder zijn: het hangt af van de plek en van hoe vaak je cloud nakijkt", () => {
  assert.deepEqual([loont(ams), loont(ams, 2), loont(ams, 14)], [true, true, true], "lezen is gratis, dus het scheelt altijd");
  assert.deepEqual([loont(een, 14), loont(een, 7), loont(een, 2)], [true, false, false], "in één gebouw is gewoon al goedkoop: alleen bij weinig nakijken loont het");
  assert.deepEqual([loont(drie, 14), loont(drie, 7), loont(drie, 2)], [true, true, false]);
  const x = onderDeStreep(een, "zuinig", PRIJS["ovh-gra"], GB, leestVan(cloud([een, ander])).naast)!;
  assert.ok(klasse(een, "zuinig")!.prijs! < x.gewoon && x.kost > x.gewoon, "de prijs is lager en de rekening hoger");
});

test("een klein bestand telt bij AWS als 128 KB en kost per stuk, dus dat loont niet", () => {
  assert.equal(loont(aws, 14), true); assert.equal(loont(aws, 14, ander, 40 * 1024), false);
  const c = cloud([aws, ander], 14), r = maakReken([aws, ander], prijs, leestVan(c));
  assert.equal(r.scheelt(aws, "zuinig", GB, TEMPO[2]), null, "een prijs in dollars wordt geen bedrag in euro");
  assert.equal(klasse(aws, "zuinig")!.prijs, null);
});

test("zonder prijs verplaatst er niets", () => {
  const c = cloud([drie, ander]); assert.equal(maakReken([drie, ander], () => null, leestVan(c)).loont(drie, GB, TEMPO[2]), false);
});

test("waar lezen geld kost kijkt je cloud elk half jaar, behalve als de eigenaar zelf een ritme koos", () => {
  const c = cloud([drie, ander]); assert.equal(duurRitme(c), 180);
  const was = leestVan(c); assert.ok(was.naast < was.alleen);
  zetRitme(c, "heel", 14); assert.equal(duurRitme(c), 14); assert.ok(leestVan(c).naast > was.naast);
});

test("is er geen andere plek die het gewone nakijken doet, dan telt dat hier mee", () => {
  const twee = ovh("eu-west-par", "backup", "ovh-tweede"), c = cloud([drie, twee]), r = maakReken([drie, twee], () => PRIJS["ovh-eu-west-par"], leestVan(c));
  assert.deepEqual([r.loont(drie, GB, TEMPO[2]), r.loont(twee, GB, TEMPO[2])], [false, true], "de eerste leest alles in het gewone ritme, dus alleen bij de tweede loont het");
});

test("verplaatsen en schrijven volgen de som, en een afspraak voor die opslag gaat voor", () => {
  const doe = (s: StoreConfig, dagen: number, at: number, t = TEMPO[2]) => {
    const l: Lijsten = new Map([[s.name, new Map([[F, { key: F, size: MB, at }]])], [ander.name, new Map([[F, { key: F, size: MB }]])]]), c = cloud([s, ander], dagen);
    return teVerplaatsen(() => t, s, l, { nu, alle: [s, ander], gebruikt: () => null, goedkoper: true, reken: maakReken([s, ander], prijs, leestVan(c)) }).map((x): Laag => x.naar);
  };
  assert.deepEqual([doe(een, 7, nu - 400 * DAG), doe(een, 14, nu - 400 * DAG), doe(drie, 7, nu - 400 * DAG)], [[], ["zuinig"], ["zuinig"]]);
  assert.deepEqual(doe(drie, 7, nu - 400 * DAG, STANDAARD), [], "de standaard gaat nooit naar een klasse waar lezen geld kost");
  assert.deepEqual(doe(drie, 7, nu - 20 * DAG, { dagen: 1, backup: "zuinig" }), [], "nog geen 30 dagen oud: dan betaal je de minimale tijd dubbel");
  const b = ovh("gra", "backup"), c = cloud([ander, b]), r = maakReken([ander, b], prijs, leestVan(c)), laag = (s: StoreConfig) => laagBijSchrijven(TEMPO[2], s, [ander, s], F, MB, r);
  assert.deepEqual([laag(b), laag({ ...b, zuinig: true })], ["gewoon", "zuinig"]);
  const p = per100(TEMPO[2], [een, ander], prijs, maakReken([een, ander], prijs, leestVan(cloud([een, ander])))); assert.deepEqual([p.lagen, p.scheelt], [["gewoon", "gewoon"], 0]);
});

test("wat nakijken kost hoort bij de kosten, en is niets waar lezen gratis is", () => {
  const c = cloud([drie, ander, ams]); assert.equal(leesKosten(c, ams, 100 * GB), 0); assert.equal(leesKosten(c, drie, 0), 0);
  assert.ok(leesKosten(c, drie, 1000 * GB) > 1 && leesKosten(c, drie, 1000 * GB) < 4);
});
