/**
 * Geen nieuwe server met gegevens bij Vultr, en geen nieuwe server in Frankfurt bij Akamai, zolang de schijf daar geen slot heeft.
 * Wat er al staat blijft; de adapters zelf blijven servers kunnen maken in de tests.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AKAMAI_GEEN_FRANKFURT, VULTR_GEEN_DATA, geenNieuweServer, magNieuweServer, nieuweServers } from "../src/cluster/geenieuwe.js";
import { makeProvider } from "../src/cluster/providers.js";
import { serverOffers } from "../src/console/catalog.js";
import { schijfVan } from "../src/zekerheid/versleuteling.js";

test("Vultr krijgt geen nieuwe server met gegevens; een scheidsrechter mag daar nog", () => {
  assert.equal(geenNieuweServer("vultr", "ams", "data"), VULTR_GEEN_DATA);
  assert.equal(geenNieuweServer("vultr", "fra", "witness"), null);
  assert.equal(magNieuweServer("scaleway", "nl-ams", "data"), true);
});

test("Akamai in Frankfurt krijgt geen nieuwe server; andere steden wel", () => {
  assert.equal(geenNieuweServer("akamai", "eu-central", "data"), AKAMAI_GEEN_FRANKFURT);
  assert.equal(geenNieuweServer("akamai", "eu-central", "witness"), AKAMAI_GEEN_FRANKFURT);
  assert.equal(magNieuweServer("akamai", "nl-ams", "data"), true);
});

test("als alleen Vultr of Frankfurt over is, komt er geen nieuwe server", () => {
  const l = [{ provider: "vultr", region: "ams" }, { provider: "akamai", region: "eu-central" }];
  assert.deepEqual(nieuweServers(l, "data"), []);
  assert.deepEqual(nieuweServers(l, "witness"), [{ provider: "vultr", region: "ams" }]);
});

test("een nieuwe server bij Vultr of in Frankfurt bij Akamai wordt niet gemaakt", async () => {
  const spec = { cluster: "c", nodeId: "n-1", kind: "data" as const, size: "s", userData: "x" };
  await assert.rejects(makeProvider("vultr", { apiKey: "x" }).create({ ...spec, region: "ams" }), /Vultr/);
  await assert.rejects(makeProvider("akamai", { apiKey: "x" }).create({ ...spec, region: "eu-central" }), /Frankfurt/);
});

test("bij het kiezen van een aanbieder of plek staat waarom hier niets nieuws komt", () => {
  const vultr = serverOffers().find((o) => o.id === "vultr")!, akamai = serverOffers().find((o) => o.id === "akamai")!;
  assert.equal(vultr.geenNieuweData, VULTR_GEEN_DATA);
  assert.equal(akamai.regions.find((r) => r.id === "eu-central")?.geenNieuw, AKAMAI_GEEN_FRANKFURT);
  assert.ok(akamai.regions.some((r) => r.id === "nl-ams" && !r.geenNieuw));
  assert.ok(vultr.regions.some((r) => r.id === "ams"), "bestaande servers houden hun pleknaam");
});

test("de schijf bij Vultr blijft zonder slot; Akamai krijgt geen eigen sleutelzoektocht", async () => {
  assert.equal(schijfVan("vultr", 2), "nee");
  assert.equal(schijfVan("akamai", 2), "onbekend");
  const { readFileSync } = await import("node:fs");
  const bron = readFileSync(new URL("../src/cluster/cloudinit.ts", import.meta.url), "utf8");
  assert.match(bron, /SLOT_BRONNEN/);
  assert.doesNotMatch(bron, /akamai|linode/i);
});
