/** TransIP en Leaseweb, en de gedeelde OpenStack-code eronder, tegen een nagebootste aanbieder. Nooit tegen een echt account. */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/cluster/adapters.js";
import { openstackTiming, vergeetSessies } from "../src/cluster/adapters/openstack.js";
import { transipPrijs } from "../src/cluster/adapters/transip.js";
import { place } from "../src/cluster/places.js";
import { CITIES } from "../web/shared/europe.js";
import { nepOpenstack } from "./helpers/nep-openstack.js";

openstackTiming.pollMs = 0;
const echt = globalThis.fetch;
afterEach(() => { globalThis.fetch = echt; vergeetSessies(); });
const spec = (region: string, size: string, disk?: number) => ({ cluster: "eigen", nodeId: "n-1", kind: "data" as const, region, size, disk, userData: "#!/bin/bash\n# hé\neigen-slot maak\n" });

const T = { projectId: "0123456789abcdef0123456789abcdef", username: "cloud", password: "goed" };
const transip = (o: object = {}) => nepOpenstack({ regios: ["AMS", "AMS2"], zones: ["AMS2-EQ3", "AMS2-EU4", "AMS2-GS5"], rechtstreeks: true, netten: [{ name: "net-public", extern: true, gedeeld: true }, { name: "net-public-ipv6", extern: true, gedeeld: true, v6: true }],
  mag: (a) => { const u = a.identity.password?.user; return u?.name === "cloud" && u.password === "goed" && u.domain.name === "transip" && a.scope.project.id === T.projectId; }, ...o });
const L = { customerId: "12345", projectName: "mijn-cloud", username: "cloud", password: "goed" };
const leaseweb = (o: object = {}) => nepOpenstack({ regios: ["eu-west-3-az1", "eu-west-3-az2"], netten: [{ name: "public", extern: true, gedeeld: true }], vormen: [{ id: "v1", name: "lsw.c6a.large", ram: 4096, vcpus: 2, disk: 0 }, { id: "v2", name: "lsw.c6a.xlarge", ram: 8192, vcpus: 4, disk: 0 }],
  mag: (a) => { const u = a.identity.password?.user; return u?.password === "goed" && u.domain.name === "12345" && a.scope.project.name === "mijn-cloud" && a.scope.project.domain.name === "12345"; }, ...o });

test("TransIP: server maken in het gekozen datacenter, terugvinden, herstarten en weghalen", async () => {
  const nep = transip(); globalThis.fetch = nep.alsFetch;
  const p = getAdapter("transip")!.servers!.create(T), region = "AMS2@AMS2-EU4";
  const s = await p.create(spec(region, "Standard 4GB")), r = nep.regios.get("AMS2")!, g = r.servers[0].gevraagd;
  assert.deepEqual([s.ipv4, s.ipv6, s.country], ["203.0.113.7", "2001:db8::7", "NL"]);
  assert.equal(s.serverId, `AMS2/${r.servers[0].id}`);
  assert.equal(g.imageRef, "b-nieuw", "het nieuwste van de aanbieder zelf, geen arm en niet dat van een andere klant");
  assert.equal(g.availability_zone, "AMS2-EU4"); assert.equal(g.block_device_mapping_v2, undefined);
  const script = Buffer.from(g.user_data, "base64").toString();
  assert.match(script, /# hé/); assert.match(script, /\n# eigen-slot [0-9a-f]{64}\n$/, "de sleutel van de schijf staat eronder");
  const regels = r.groepen[0].security_group_rules.filter((x: any) => x.direction === "ingress");
  assert.deepEqual([...new Set(regels.map((x: any) => x.port_range_min ?? x.protocol))], [25, 80, 443, 465, 993, 7946, "icmp", "ipv6-icmp"], "geen SSH");
  assert.equal(r.adressen.length, 0);

  // Een tweede server maakt de deur niet nog eens, en alleen onze eigen servers tellen mee.
  await p.create({ ...spec(region, "Standard 4GB"), nodeId: "n-2" });
  assert.equal(r.groepen.length, 1); assert.equal(r.groepen[0].security_group_rules.length, regels.length + 1);
  r.servers.push({ id: "ander", metadata: { cluster: "iets-anders", node: "n-9" }, status: "ACTIVE" }, { id: "zonder", status: "ACTIVE" });
  nep.stand.kapot.add("AMS");
  assert.deepEqual((await p.list("eigen")).map((x) => x.nodeId), ["n-1", "n-2"], "een regio met een storing breekt de lijst niet");
  await p.restart!(s.serverId); assert.deepEqual(r.servers[0].actie, { reboot: { type: "SOFT" } });
  await p.restart!(s.serverId, true); assert.deepEqual(r.servers[0].actie, { reboot: { type: "HARD" } });
  await p.destroy(s.serverId); await p.destroy(s.serverId);
  assert.deepEqual((await p.list("eigen")).map((x) => x.nodeId), ["n-2"]);
  assert.ok(nep.vragen.every((v) => v.url.protocol === "https:"));
});

test("TransIP: formaten met prijs en schijf, en de plekken van het account", async () => {
  const nep = transip(); globalThis.fetch = nep.alsFetch;
  const s = getAdapter("transip")!.servers!, f = await s.fetchSizes(T, "AMS2@AMS2-EQ3");
  assert.deepEqual(f.map((x) => [x.size, x.label, x.monthly]), [["Standard 4GB", "2 vCPU, 4 GB", 41.32], ["Los.large", "2 vCPU, 8 GB", null]], "alle bladzijden, zonder videokaarten");
  assert.deepEqual(await s.schijf!.inbegrepen!(T, "AMS2@AMS2-EQ3"), { "Standard 4GB": 100 });
  assert.equal(transipPrijs({ ram: 1024, disk: 25 }), 12.36); assert.equal(transipPrijs({ ram: 1024, disk: 99 }), null);
  assert.deepEqual(await s.vindPlekken!(T), ["AMS", "AMS2"].flatMap((r) => ["AMS2-EQ3", "AMS2-EU4", "AMS2-GS5"].map((z) => `${r}@${z}`)));
});

test("Leaseweb: eigen netwerk, los adres en losse schijf, en alles gaat weer weg", async () => {
  const nep = leaseweb(); globalThis.fetch = nep.alsFetch;
  const p = getAdapter("leaseweb")!.servers!.create(L), s = await p.create(spec("eu-west-3-az2", "lsw.c6a.large", 60)), r = nep.regios.get("eu-west-3-az2")!;
  assert.equal(s.ipv4, "203.0.113.9"); assert.equal(s.ipv6, undefined);
  const g = r.servers[0].gevraagd;
  assert.equal(g.imageRef, undefined); assert.equal(g.availability_zone, undefined);
  assert.deepEqual(g.block_device_mapping_v2, [{ boot_index: 0, uuid: "b-nieuw", source_type: "image", destination_type: "volume", volume_size: 60, delete_on_termination: true }]);
  assert.deepEqual(r.netten.map((n) => n.name), ["public", "eigen-cloud"]);
  assert.equal(r.routers[0].external_gateway_info.network_id, r.netten[0].id);
  // De tweede server gebruikt hetzelfde netwerk; een adres van iets anders blijft staan.
  await p.create({ ...spec("eu-west-3-az2", "lsw.c6a.large"), nodeId: "n-2" });
  assert.equal(r.servers[1].gevraagd.block_device_mapping_v2[0].volume_size, 25);
  assert.deepEqual([r.netten.length, r.subnetten.length, r.routers.length], [2, 1, 1]);
  r.adressen.push({ id: "van-iets-anders", description: "" });
  await p.destroy(s.serverId);
  assert.deepEqual(r.adressen.map((a) => a.id === "van-iets-anders" ? "ander" : a.description === `eigen-cloud ${r.servers[0].id}`), [true, "ander"]);
  assert.equal(nep.regios.get("eu-west-3-az1")!.servers.length, 0);
});

test("gaat het maken mis, dan blijft er niets staan en zegt de fout wat er is", async () => {
  const nep = leaseweb(); globalThis.fetch = nep.alsFetch;
  const p = getAdapter("leaseweb")!.servers!.create(L), r = nep.regios.get("eu-west-3-az1")!, maak = () => p.create(spec("eu-west-3-az1", "lsw.c6a.large"));
  nep.stand.fout = "adres"; await assert.rejects(maak(), /Leaseweb: je account zit aan zijn grens/); assert.equal(r.servers.length, 0);
  nep.stand.fout = "start"; await assert.rejects(maak(), /kon niet starten \(No valid host was found\.\)/); assert.equal(r.servers.length, 0);
  nep.stand.fout = ""; await assert.rejects(p.create(spec("eu-west-3-az1", "bestaat-niet")), /bestaat-niet is er niet in eu-west-3-az1/);
  await assert.rejects(p.create({ ...spec("eu-west-3-az1", "lsw.c6a.large"), userData: "x".repeat(60_000) }), /opstartscript is te groot/);
  await assert.rejects(p.create(spec("eu-west-9", "lsw.c6a.large")), /kent de locatie eu-west-9 niet/);
  assert.equal(r.servers.length, 0);
});

test("mag een server niet rechtstreeks aan het netwerk naar internet, dan krijgt hij een eigen netwerk", async () => {
  const nep = transip({ rechtstreeks: false, netten: [{ name: "Ext-Net", extern: true, gedeeld: true }] }); globalThis.fetch = nep.alsFetch;
  const s = await getAdapter("transip")!.servers!.create(T).create(spec("AMS2@AMS2-GS5", "Standard 4GB"));
  assert.equal(s.ipv4, "203.0.113.9"); assert.equal(nep.regios.get("AMS2")!.servers.length, 1);
});

test("een verlopen token: één keer opnieuw inloggen, zonder dat er iets dubbel gebeurt", async () => {
  const nep = transip(); globalThis.fetch = nep.alsFetch;
  const p = getAdapter("transip")!.servers!.create(T);
  await p.list("eigen"); nep.stand.verlopen = true;
  assert.deepEqual(await p.list("eigen"), []);
  assert.ok(nep.vragen.filter((v) => v.url.pathname.endsWith("/auth/tokens")).length <= 3);
});

test("sleutels controleren: goed, fout, en alleen kijken", async () => {
  const kijk = (id: string, f: Record<string, string>) => getAdapter(id)!.servers!.check!(f);
  let nep = transip(); globalThis.fetch = nep.alsFetch;
  assert.deepEqual((await kijk("transip", T)).map((x) => [x.id, x.ok]), [["login", true], ["servers", true], ["sizes", true], ["rights", null]]);
  assert.ok(nep.vragen.every((v) => v.method === "GET" || v.url.pathname.endsWith("/auth/tokens")), "alleen lezen en inloggen");
  const fout = await kijk("transip", { ...T, password: "geheim-maar-fout" });
  assert.deepEqual(fout.map((x) => x.ok), [false, null, null, null]); assert.match(fout[0].detail, /herkent deze gegevens niet/); assert.doesNotMatch(JSON.stringify(fout), /geheim-maar-fout/);
  vergeetSessies(); nep = leaseweb({ rol: "reader" }); globalThis.fetch = nep.alsFetch;
  const lees = await kijk("leaseweb", L);
  assert.equal(lees[3].ok, false); assert.match(lees[3].detail, /rol member/);
});

test("elke plek heeft een naam en staat op de kaart", () => {
  for (const id of ["transip", "leaseweb"]) for (const r of [...getAdapter(id)!.servers!.regions, ...getAdapter(id)!.storage!.regions]) assert.ok(CITIES[`${id}/${r.id}` as keyof typeof CITIES], `${id}/${r.id}`);
  assert.equal(place({ provider: "transip", region: "AMS2@AMS2-EQ3" }), "TransIP Amsterdam"); assert.equal(place({ provider: "scaleway", region: "fr-par-1" }), "Scaleway Parijs");
});
