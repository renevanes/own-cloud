/** Soevereiniteit (web/shared/soevereiniteit.js): elke aanbieder beoordeeld, elk feit met bron en datum, en een vaste regel. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { adapters } from "../src/cluster/adapters.js";
import { storeOfferId } from "../src/cluster/costs.js";
// @ts-expect-error gewone JavaScript voor de browser, zonder types
import * as s from "../web/shared/soevereiniteit.js";

const lijst = Object.entries(s.AANBIEDERS) as [string, any][];

test("elke aanbieder in de registry heeft een beoordeling", () => {
  for (const a of adapters().filter((x) => !x.testOnly)) {
    const b = s.AANBIEDERS[a.id];
    assert.ok(b, `Zet "${a.id}" in web/shared/soevereiniteit.js (zie SOEVEREINITEIT.md)`);
    if (b.eigen) continue;
    assert.equal(b.bedrijf.land, a.home, `${a.id}: land van het bedrijf`);
    for (const r of [...(a.servers?.regions ?? []), ...(a.storage?.regions ?? [])]) assert.ok([...b.europa, ...(b.buiten ?? [])].includes(r.country), `${a.id}: datacenter in ${r.country} staat niet in de beoordeling`);
  }
  assert.ok(["aws", "azure", "google"].every((id) => s.AANBIEDERS[id]));
});

test("elk feit heeft een tekst, een echte datum die niet in de toekomst ligt, en een https-bron", () => {
  const feiten = [...lijst.flatMap(([id, a]) => [...Object.values(a.feiten), ...a.keuren].map((f) => [id, f])), ...s.AFHANKELIJK.map((f: any) => [f.naam, { ...f, tekst: f.doet }]), ...s.MAATSTAVEN.map((f: any) => [f.naam, f]), ...Object.entries(s.WETTEN)] as [string, any][];
  assert.ok(feiten.length > 50);
  for (const [wie, f] of feiten) {
    assert.ok(f.tekst, wie); assert.match(f.datum, /^\d{4}(-\d\d(-\d\d)?)?$/, wie); assert.ok(f.datum <= s.NAGEKEKEN, `${wie}: ${f.datum}`);
    assert.equal(new URL(f.bron).protocol, "https:", wie);
  }
  for (const [id, a] of lijst) if (!a.eigen) assert.deepEqual(Object.keys(a.feiten), ["eigenaar", "recht", "centra"], id);
  for (const [id, a] of lijst) for (const c of a.europa) assert.ok(s.inEuropa(c), `${id}: ${c}`);
});

test("het oordeel volgt uit eigenaar, recht en vestigingen", () => {
  const k = (eigenaar: string | null, bedrijf: string, buiten: string[] | null) => s.klasse({ eigenaar: { land: eigenaar }, bedrijf: { land: bedrijf }, buiten });
  assert.equal(k("FR", "FR", []), "europees");
  assert.equal(k("DE", "DE", ["US"]), "kanttekening");
  assert.equal(k("NL", "NL", null), "kanttekening", "niet bekend is niet hetzelfde als niets");
  assert.equal(k("MX", "CH", []), "deels");
  assert.equal(k("US", "DE", []), "niet", "een Europees dochterbedrijf van een Amerikaanse eigenaar");
  assert.equal(k("CN", "NL", []), "niet");
  assert.equal(k("GB", "GB", []), "niet");
  assert.equal(k(null, "NL", []), "onbekend");
  assert.deepEqual(Object.fromEntries(lijst.map(([id, a]) => [id, s.klasse(a)])), { scaleway: "europees", hetzner: "kanttekening", upcloud: "kanttekening", exoscale: "deels", ovh: "kanttekening", transip: "deels", leaseweb: "kanttekening", aws: "niet", azure: "niet", google: "niet",
    cyso: "europees", leafcloud: "europees", ionos: "kanttekening", syseleven: "europees", infomaniak: "europees", cloudscale: "onbekend", safespring: "europees", elastx: "europees", binero: "europees", stackit: "europees", tcloud: "kanttekening", impossible: "kanttekening", intercolo: "europees",
    storadera: "kanttekening", cubbit: "kanttekening", outscale: "kanttekening", clevercloud: "onbekend", contabo: "niet", digitalocean: "niet", vultr: "niet", akamai: "niet", backblaze: "niet", wasabi: "niet", desec: "kanttekening", openprovider: "kanttekening", custom: "eigen" });
  assert.equal(s.zwakste(["europees", "niet", "kanttekening"]), "niet");
});

test("welke aanbieders een cloud gebruikt, en een onbekende telt mee", () => {
  const g = s.inGebruik({ nodes: [{ provider: "upcloud", status: "ready" }, { provider: "aws", status: "removed" }, { provider: "manual" }], stores: [{ name: "upcloud-europe-1", purpose: "replica" }, { name: "scaleway-nl-ams", purpose: "backup" }, { name: "zelf<b>", purpose: "backup" }], dns: ["desec"] });
  assert.deepEqual([...g.ids], [["upcloud", ["Servers", "Opslag"]], ["scaleway", ["Back-up"]], ["desec", ["Adres (DNS)"]]]);
  assert.deepEqual(g.vreemd, ["zelf<b>"]);
  const html = s.nuHtml(g);
  assert.match(html, /De zwakste schakel telt/); assert.match(html, /Onbekend/); assert.ok(!html.includes("zelf<b>"));
  assert.match(s.nuHtml(s.inGebruik({})), /niet bij een aanbieder die we kennen/);
  const ids = adapters().map((a) => a.id);
  for (const naam of ["upcloud-europe-1", "ovh-gra", "custom-nas", "iets"]) assert.equal(s.bijOpslag(naam), storeOfferId(naam, ids));
});
