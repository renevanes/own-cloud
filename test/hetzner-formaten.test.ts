import { test } from "node:test";
import assert from "node:assert/strict";
import { hetzner } from "../src/cluster/adapters/hetzner.js";

test("Hetzner: alleen formaten die op deze plek nog te bestellen zijn", async () => {
  const echt = globalThis.fetch;
  const prijs = (location: string, gross: string) => ({ location, price_monthly: { gross } });
  const x86 = { cores: 2, memory: 4, architecture: "x86" };
  globalThis.fetch = (async () => Response.json({ server_types: [
    { ...x86, name: "cpx11", prices: [prijs("nbg1", "4"), prijs("ash", "4")], locations: [{ name: "nbg1", deprecation: { unavailable_after: "2025-12-31T23:59:59Z" } }, { name: "ash", deprecation: null }] },
    { ...x86, name: "cx23", prices: [prijs("nbg1", "5")], locations: [{ name: "nbg1", available: false, deprecation: null }] },
    { ...x86, name: "elders", prices: [prijs("nbg1", "3")], locations: [{ name: "fsn1", deprecation: null }] },
  ] })) as typeof fetch;
  try {
    const namen = async (regio: string) => (await hetzner.servers!.fetchSizes({ token: "t" }, regio)).map((s) => s.size);
    assert.deepEqual(await namen("nbg1"), ["cx23"], "geen voorraad op dit moment sluit niets uit");
    assert.deepEqual(await namen("ash"), ["cpx11"]);
  } finally { globalThis.fetch = echt; }
});
