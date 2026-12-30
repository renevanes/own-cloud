/**
 * Pakketten zonder derde server: wanneer het kan, wat het scheelt, en dat er voor wie al klant is niets verandert.
 * Met een draaiende cloud staat het in zonderderde-cloud.test.ts.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { proefDienst } from "./helpers/dienst.js";
import { DEFAULT_BUNDLES, HETZNER_BUNDLES, type BundlePlacement } from "../src/broker/config.js";
import { getOrder, patchState } from "../src/broker/db.js";
import { runGuard } from "../src/broker/guard.js";
import { writeSecrets } from "../src/broker/invoer.js";
import { projectServers } from "../src/broker/ops.js";
import { aantalVan, plaatsenVan } from "../src/broker/plaatsen.js";
import { serversVan, zelfGekozen } from "../src/broker/prijs/kern.js";
import { saveKit } from "../src/broker/provision.js";
import { keurScheids, opslagBeslist, vangtOp } from "../src/broker/scheids.js";
import { consoleSettings } from "../src/cluster/admin.js";
import { applyKit, type Kit } from "../src/console/extras.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";
import { fakeServers } from "./helpers/fake-servers.js";

const plek = (s: string): BundlePlacement => { const [provider, region, kind = "data"] = s.split(" "); return { provider, region, kind, size: "x", country: "" } as BundlePlacement; };
const pakket = (servers: string[], opslag = ["nl-ams", "fr-par"]) => ({ placement: servers.map(plek), storage: opslag.map((region, i) => ({ region, purpose: i ? "backup" as const : "replica" as const })) });
const vangt = (servers: string[], opslag?: string[]) => vangtOp(pakket(servers, opslag));

test("wat er weg mag vallen, met en zonder derde server", () => {
  assert.equal(vangt(["hetzner fsn1"]), 0, "één server: niemand neemt het over");
  assert.equal(vangt(["hetzner fsn1", "hetzner nbg1 witness"]), 0, "een witness heeft geen gegevens");
  // Twee servers en een witness, of de opslag die bij elk pakket hoort.
  assert.equal(vangt(["hetzner fsn1", "hetzner hel1", "hetzner nbg1 witness"]), 2);
  assert.equal(vangt(["hetzner fsn1", "hetzner hel1"]), 2, "net zo goed, met de opslag in Amsterdam of Parijs");
  assert.equal(vangt(["hetzner fsn1", "hetzner fsn1"]), 1, "alles in één stad");
  assert.equal(vangt(["hetzner fsn1", "upcloud fi-hel1"]), 3, "drie aanbieders in drie steden");
  assert.equal(vangt(["hetzner fsn1", "upcloud fi-hel1", "scaleway fr-par-1 witness"]), 3);
  assert.equal(vangt(["hetzner fsn1", "upcloud fi-hel1", "hetzner nbg1 witness"]), 2, "valt Hetzner uit, dan is de meerderheid weg");
  // De opslag staat altijd bij Scaleway: samen met een van de twee servers is dat er een te veel.
  assert.equal(vangt(["scaleway nl-ams-1", "hetzner fsn1"]), 0);
  assert.throws(() => keurScheids(pakket(["scaleway nl-ams-1", "hetzner fsn1"])), /Zet er een witness bij/);
  keurScheids(pakket(["scaleway nl-ams-1", "hetzner fsn1", "hetzner nbg1 witness"])); keurScheids(pakket(["hetzner fsn1"])); keurScheids(pakket(["hetzner fsn1", "hetzner hel1"]));
  // Drie servers met gegevens hebben samen al een meerderheid; een witness erbij maakt het niet beter.
  assert.equal(vangt(["hetzner fsn1", "hetzner nbg1", "hetzner hel1"]), 2); assert.equal(vangt(["hetzner fsn1", "hetzner nbg1", "hetzner hel1", "scaleway fr-par-1 witness"]), 2);
  assert.equal(vangt(["scaleway nl-ams-1", "scaleway nl-ams-2", "scaleway fr-par-1"]), 1); assert.equal(vangt(["scaleway nl-ams-1", "scaleway nl-ams-2", "scaleway fr-par-1", "scaleway pl-waw-1 witness"]), 1, "twee van de vier in Amsterdam");
  assert.deepEqual([...HETZNER_BUNDLES, ...DEFAULT_BUNDLES].map((b) => [vangtOp(b), opslagBeslist(b.placement)]), [[0, false], [2, false], [2, false], [1, false], [1, false]], "de pakketten van nu hebben allemaal hun witness nog");
});

let d: Awaited<ReturnType<typeof proefDienst>>, eva: string, anna: ReturnType<typeof d.klant>;
const fake = fakeServers(), up = fakeUpstream();
const pakketten = async () => (await d.ok("GET", "/v1/admin/bundles", undefined, eva)).bundles as { id: string; opslagBeslist: boolean; zonderDerde: null | { kan: boolean; opslag: boolean; scheelt: string | null; nu: number; straks: number }; placement: BundlePlacement[]; monthly: { value: string } }[];
const kitVan = (order: string) => { writeSecrets(d.ctx, order, { apiKey: { accessKey: "A", secretKey: "g" }, dnsToken: "d".repeat(64) }); patchState(d.db, order, { projectId: `p-${order}` }); return saveKit(d.ctx, order); };
before(async () => {
  d = await proefDienst({ HETZNER_TOKEN: "dienst-token", HETZNER_API_URL: `http://127.0.0.1:${await fake.listening}/hz`, SCW_SECRET_KEY: "scw-org-geheim", SCW_ORGANIZATION_ID: "org-1", SCW_API_URL: `http://127.0.0.1:${await up.listening}/scw` });
  eva = d.medewerker("eigenaar", "Eva").auth; anna = d.klant("anna");
});
after(async () => { await d.stop(); await fake.close(); await up.close(); });

test("het beheer laat zien wat het scheelt, en de eigenaar kiest; de prijs verandert niet vanzelf", async () => {
  const was = await pakketten();
  assert.deepEqual(was.map((b) => [b.id, b.zonderDerde]), [["klein", null], ["compleet", { kan: true, opslag: true, scheelt: "5.99", nu: 2, straks: 2 }], ["ruim", { kan: true, opslag: false, scheelt: "13.05", nu: 2, straks: 2 }]]);
  assert.equal(was.some((b) => b.opslagBeslist), false);
  const voor = d.ctx.cfg.bundles.find((b) => b.id === "compleet")!;
  await d.ok("PUT", "/v1/admin/bundles/compleet", { placement: voor.placement.filter((p) => p.kind === "data") }, eva);
  const nu = (await pakketten()).find((b) => b.id === "compleet")!;
  assert.deepEqual([nu.opslagBeslist, nu.zonderDerde, nu.placement.length, nu.monthly.value], [true, null, 2, "34.95"]);
  assert.deepEqual([d.ctx.cfg.bundles[1].includes.dataServers, d.ctx.cfg.bundles[1].includes.witnesses], [2, 0]);
  // De besparing is ook het hele verschil in de prijs die erbij past: onze vergoeding blijft gelijk.
  const { bundels } = await d.ok("GET", "/v1/admin/prijs", undefined, eva), b = bundels.find((x: { id: string }) => x.id === "compleet");
  assert.equal((34.95 - Number(b.passend)).toFixed(2), (5.99 * 1.21).toFixed(2));
});

test("een plek waar de opslag niet kan meebeslissen gaat er niet door, ook niet door alleen de opslag of servers te wijzigen", async () => {
  const mis = await d.api("PUT", "/v1/admin/bundles/compleet", { placement: [{ provider: "hetzner", region: "fsn1", size: "cx23", kind: "data" }, { provider: "scaleway", region: "fr-par-1", size: "DEV1-M", kind: "data" }] }, eva);
  assert.equal(mis.status, 400, mis.text); assert.match(mis.json.error, /zijn de opslag en een van deze twee servers tegelijk weg/);
  assert.equal(d.ctx.cfg.bundles[1].placement.length, 2, "er is niets veranderd");
});

test("een nieuwe klant krijgt het pakket zonder derde server, en zijn cloud weet dat de opslag meebeslist", async () => {
  const nieuw = d.klant("nina"), kit = kitVan(nieuw.order);
  assert.deepEqual([kit.policy, kit.opslagBeslist, kit.placement.map((p) => p.kind)], [{ minDataNodes: 2, witnesses: 0 }, true, ["data", "data"]]);
  const c = { domain: "nina.test", providers: {}, policy: {}, stores: [], dns: [], console: {} } as unknown as AdminConfig, klaar = async () => ({ ok: true, steps: [], name: "s3" });
  await applyKit(c, kit as unknown as Kit, klaar);
  assert.equal(consoleSettings(c).opslag_scheids, "1"); assert.deepEqual([c.policy.minDataNodes, c.policy.witnesses], [2, 0]);
  // Naar een pakket met derde server: dan stuurt Beheer er niets meer over. Wat je zelf koos blijft staan.
  await applyKit(c, { ...kit, opslagBeslist: undefined, policy: { minDataNodes: 3, witnesses: 1 } } as unknown as Kit, klaar);
  assert.equal("opslag_scheids" in consoleSettings(c), false);
});

test("wie al klant was houdt zijn derde server, en kan hem ook vervangen", async () => {
  const o = () => getOrder(d.db, anna.order)!, plekken = () => plaatsenVan(d.ctx, o(), "hetzner").map((p) => `${p.region} ${p.kind}`);
  assert.equal(o().bundle, "compleet"); assert.ok(plekken().includes("nbg1 witness")); assert.equal(aantalVan(d.ctx, o()), 3); assert.equal(aantalVan(d.ctx, o(), "scaleway"), 0);
  // Ook na een gebruiker erbij: dat verandert zijn prijs, niet zijn servers.
  zelfGekozen(d.ctx, anna.order); assert.deepEqual(serversVan(d.ctx, o()).map((p) => p.region), ["fsn1", "hel1", "nbg1"]); assert.equal(aantalVan(d.ctx, o()), 3);

  const token = kitVan(anna.order).providers[0].fields.token, vraag = (region: string) => fetch(`${d.url}/v1/servers/hetzner/servers`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: `s-${region}`, server_type: "cx23", location: region, image: "ubuntu-24.04", user_data: "#!/bin/bash\n", labels: { cluster: "anna", node: region, kind: "data" } }) });
  for (const r of ["fsn1", "hel1", "nbg1"]) { const a = await vraag(r); assert.equal(a.status < 300, true, `${r}: ${await a.text()}`); }
  assert.equal((await projectServers(d.ctx, o())).length, 3);
  assert.deepEqual(await runGuard(d.ctx), [], "de bewaker vindt drie servers niet te veel");

  // Een nieuwe klant kan er op die plek geen maken: dat hoort niet bij zijn pakket.
  const nieuw = d.klant("noor"), zijn = kitVan(nieuw.order).providers[0].fields.token;
  const nee = await fetch(`${d.url}/v1/servers/hetzner/servers`, { method: "POST", headers: { authorization: `Bearer ${zijn}`, "content-type": "application/json" }, body: JSON.stringify({ name: "x", server_type: "cx23", location: "nbg1", image: "ubuntu-24.04", user_data: "#!/bin/bash\n", labels: {} }) });
  assert.equal(nee.status, 403); assert.match(await nee.text(), /hoort niet bij je bundel/);
});
