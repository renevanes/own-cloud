import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { HetznerProvider, ScalewayProvider, UpCloudProvider } from "../src/cluster/providers.js";
import { DesecDns, HetznerDns } from "../src/cluster/dns.js";
import { userData } from "../src/cluster/cloudinit.js";
import { DEFAULT_POLICY, type ClusterConfig } from "../src/cluster/config.js";
import { S3Store } from "../src/cluster/stores.js";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
const realFetch = globalThis.fetch;
let calls: Call[] = [];

function mock(routes: [RegExp, (c: Call) => { status?: number; json?: unknown }][]) {
  calls = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const c: Call = { method: init.method ?? "GET", url: String(url), headers: Object.fromEntries(Object.entries(init.headers ?? {})), body: typeof init.body === "string" ? (init.body.startsWith("{") || init.body.startsWith("[") ? JSON.parse(init.body) : init.body) : undefined };
    calls.push(c);
    const r = routes.find(([re]) => re.test(`${c.method} ${c.url}`));
    if (!r) return new Response("niet gemockt", { status: 500 });
    const out = r[1](c);
    const st = out.status ?? 200;
    return new Response(st === 204 ? null : JSON.stringify(out.json ?? {}), { status: st });
  }) as typeof fetch;
}
afterEach(() => { globalThis.fetch = realFetch; });

test("Hetzner: server met cloud-init, labels, IPv4+IPv6, prijs en PTR", async () => {
  mock([
    [/POST .*\/v1\/servers$/, () => ({ status: 201, json: { server: { id: 42, public_net: { ipv4: { ip: "1.2.3.4" }, ipv6: { ip: "2a01:4f8::/64" } }, server_type: { prices: [{ location: "fsn1", price_monthly: { gross: "4.5100" } }] } } } })],
    [/POST .*change_dns_ptr/, () => ({ status: 201, json: {} })],
    [/DELETE .*\/servers\/42/, () => ({ json: {} })],
    [/GET .*label_selector/, () => ({ json: { servers: [{ id: 42, labels: { node: "n-1" } }], meta: { pagination: { next_page: null } } } })],
  ]);
  const p = new HetznerProvider({ token: "tok" });
  const info = await p.create({ cluster: "eigen", nodeId: "n-1", kind: "data", region: "fsn1", size: "cx23", userData: "#!/bin/bash" });
  assert.deepEqual(info, { serverId: "42", ipv4: "1.2.3.4", ipv6: "2a01:4f8::1", monthlyCost: 4.51, country: "DE" });
  const body = calls[0].body as Record<string, any>;
  assert.equal(calls[0].headers.authorization, "Bearer tok");
  assert.equal(body.location, "fsn1");
  assert.equal(body.user_data, "#!/bin/bash");
  // Een script dat er een slot mee maakt krijgt de sleutel van de schijf mee (adapters/slot.ts).
  await p.create({ cluster: "eigen", nodeId: "n-1", kind: "data", region: "fsn1", size: "cx23", userData: "eigen-slot maak" });
  assert.match((calls.at(-1)!.body as Record<string, string>).user_data, /^eigen-slot maak\n# eigen-slot [0-9a-f]{64}\n$/);
  assert.deepEqual(body.labels, { cluster: "eigen", node: "n-1", kind: "data" });
  await p.setPtr(info, "mail.jouwdomein.nl");
  assert.equal(calls.filter((c) => c.url.includes("change_dns_ptr")).length, 2);
  assert.deepEqual(await p.list("eigen"), [{ serverId: "42", nodeId: "n-1" }]);
  await p.destroy("42");
  assert.equal(p.country("hel1"), "FI");
});

test("Scaleway: IP, image, server, cloud-init, aanzetten; bij fout IP vrijgeven", async () => {
  mock([
    [/POST .*\/ips$/, () => ({ json: { ip: { id: "ip-1", address: "51.15.0.1" } } })],
    [/GET .*local-images/, () => ({ json: { local_images: [{ id: "img-1" }] } })],
    [/POST .*\/servers$/, () => ({ json: { server: { id: "srv-1" } } })],
    [/PATCH .*user_data\/cloud-init/, () => ({ status: 204 })],
    [/PATCH .*user_data\/eigen-slot/, () => ({ status: 204 })],
    [/POST .*\/action$/, () => ({ status: 202, json: {} })],
  ]);
  const p = new ScalewayProvider({ secretKey: "sk", projectId: "proj" });
  const info = await p.create({ cluster: "eigen", nodeId: "n-2", kind: "data", region: "nl-ams-1", size: "DEV1-S", userData: "#!/bin/bash" });
  assert.deepEqual(info, { serverId: "nl-ams-1/srv-1/ip-1", ipv4: "51.15.0.1", country: "NL" });
  const srv = calls.find((c) => c.url.endsWith("/servers"))!.body as Record<string, any>;
  assert.equal(srv.image, "img-1");
  assert.deepEqual(srv.public_ips, ["ip-1"]);
  assert.equal(calls.find((c) => c.url.includes("cloud-init"))!.body, "#!/bin/bash");
  assert.equal(calls.at(-1)!.body && (calls.at(-1)!.body as any).action, "poweron");
  assert.match(String(calls.find((c) => c.url.endsWith("/user_data/eigen-slot"))!.body), /^[0-9a-f]{64}$/, "sleutel voor de versleutelde map");

  mock([
    [/POST .*\/ips$/, () => ({ json: { ip: { id: "ip-9", address: "x" } } })],
    [/GET .*local-images/, () => ({ json: { local_images: [] } })],
    [/DELETE .*\/ips\/ip-9/, () => ({ status: 204 })],
  ]);
  await assert.rejects(p.create({ cluster: "eigen", nodeId: "n-3", kind: "data", region: "nl-ams-1", size: "DEV1-S", userData: "" }), /geen image/);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/ips/ip-9")), "IP wordt opgeruimd");
});

test("UpCloud: template opzoeken, server in Amsterdam met user_data", async () => {
  mock([
    [/GET .*\/storage\/template/, () => ({ json: { storages: { storage: [{ title: "Ubuntu Server 24.04 LTS (Noble Numbat)", uuid: "tpl-1" }] } } })],
    [/POST .*\/1\.3\/server$/, () => ({ status: 202, json: { server: { uuid: "u-1", ip_addresses: { ip_address: [{ access: "public", family: "IPv4", address: "94.237.0.1" }, { access: "utility", family: "IPv4", address: "10.0.0.1" }] } } } })],
  ]);
  const p = new UpCloudProvider({ token: "ut" });
  const info = await p.create({ cluster: "eigen", nodeId: "n-4", kind: "witness", region: "nl-ams1", size: "1xCPU-1GB", userData: "#!/bin/bash" });
  assert.equal(info.serverId, "u-1");
  assert.equal(info.ipv4, "94.237.0.1");
  assert.equal(info.country, "NL");
  const body = calls[1].body as any;
  assert.equal(body.server.zone, "nl-ams1");
  assert.equal(body.server.storage_devices.storage_device[0].storage, "tpl-1");
  assert.equal(body.server.user_data, "#!/bin/bash");
});

test("UpCloud: ook Starter en Premium, elk met zijn eigen soort schijf en prijs, en niets zonder schijf", async () => {
  const { upcloud, zonderVragen } = await import("../src/cluster/adapters/upcloud.js");
  const plan = (name: string, core_number: number, gb: number, storage_size: number, storage_tier: string | null = "maxiops") => ({ name, core_number, memory_amount: gb * 1024, storage_size, storage_tier });
  mock([[/GET .*\/plan$/, () => ({ json: { plans: { plan: [plan("2xCPU-4GB", 2, 4, 80), plan("STARTER-1xCPU-2GB", 1, 2, 20, "standard"), plan("STARTER-2xCPU-4GB", 2, 4, 30, "standard"), plan("PREMIUM-2xCPU-4GB", 2, 4, 50), plan("CLOUDNATIVE-2xCPU-4GB", 2, 4, 0, null), plan("HIMEM-2xCPU-8GB", 2, 8, 100), plan("GPU-8xCPU-64GB-1xL40S", 8, 64, 0, null)] } } })],
    [/GET .*\/price$/, () => ({ json: { prices: { zone: [{ name: "nl-ams1", "server_plan_2xCPU-4GB": { amount: 1, price: 4 }, "server_plan_STARTER-2xCPU-4GB": { amount: 1, price: 1.5 }, "server_plan_PREMIUM-2xCPU-4GB": { amount: 1, price: 3 } }] } } })],
    [/GET .*\/storage\/template/, () => ({ json: { storages: { storage: [{ title: "Ubuntu Server 24.04 LTS (Noble Numbat)", uuid: "tpl-1" }] } } })], [/POST .*\/server$/, () => ({ status: 202, json: { server: { uuid: "u-1" } } })]]);
  const l = await upcloud.servers!.fetchSizes({ token: "t" }, "nl-ams1");
  assert.deepEqual(l.map((x) => [x.size, x.label, x.monthly]), [["2xCPU-4GB", "2 vCPU, 4 GB", 26.88], ["STARTER-2xCPU-4GB", "2 vCPU, 4 GB, Starter", 10.08], ["PREMIUM-2xCPU-4GB", "2 vCPU, 4 GB, Premium", 20.16]], "Starter en Premium heten in de prijslijst server_plan_STARTER-… en server_plan_PREMIUM-…");
  assert.deepEqual(l.map((x) => !!x.traag), [false, true, false]); assert.equal((await import("../src/console/catalog.js")).pickSize(l, "data")!.size, "PREMIUM-2xCPU-4GB", "de goedkoopste met een snelle schijf");
  // Een server die gemaakt wordt zonder te vragen, zoals bij de hersteltest: Starter nooit, ook niet met een bekende prijs. Is de prijslijst even weg, dan blijven de oude pakketten over.
  assert.deepEqual([zonderVragen(l), zonderVragen(l.map((x) => ({ ...x, monthly: null }))), zonderVragen(l.slice(1))].map((x) => x.map((y) => y.size)), [["2xCPU-4GB", "PREMIUM-2xCPU-4GB"], ["2xCPU-4GB"], ["PREMIUM-2xCPU-4GB"]]);
  const inbegrepen = await upcloud.servers!.schijf!.inbegrepen!({ token: "t" }, "nl-ams1"); assert.deepEqual([inbegrepen["STARTER-2xCPU-4GB"], inbegrepen["PREMIUM-2xCPU-4GB"]], [30, 50]);
  for (const { size } of l) await new UpCloudProvider({ token: "ut" }).create({ cluster: "eigen", nodeId: "n", kind: "data", region: "nl-ams1", size, disk: inbegrepen[size], userData: "" });
  assert.deepEqual(calls.filter((c) => c.method === "POST").map((c) => { const s = (c.body as any).server; return [s.plan, s.storage_devices.storage_device[0].tier, s.storage_devices.storage_device[0].size]; }), [["2xCPU-4GB", "maxiops", 80], ["STARTER-2xCPU-4GB", "standard", 30], ["PREMIUM-2xCPU-4GB", "maxiops", 50]]);
});

test("UpCloud: maandprijs uit centen per uur, verbruik en tegoed in euro, en onbekend als het niet te lezen is", async () => {
  const { upcloud } = await import("../src/cluster/adapters/upcloud.js");
  const plan: [RegExp, () => any] = [/GET .*\/plan$/, () => ({ json: { plans: { plan: [{ name: "1xCPU-2GB", core_number: 1, memory_amount: 2048 }] } } })];
  mock([plan, [/GET .*\/price$/, () => ({ json: { prices: { zone: [{ name: "fi-hel1", "server_plan_1xCPU-2GB": { amount: 1, price: 9 } }, { name: "nl-ams1", "server_plan_1xCPU-2GB": { amount: 1, price: 2.2321 } }] } } })],
    [/GET .*\/account$/, () => ({ json: { account: { credits: 1234.5 } } })], [/GET .*\/account\/billing\/summary\/2026-12$/, () => ({ json: { currency: "EUR", total_amount: 3.21987 } })]]);
  assert.equal((await upcloud.servers!.fetchSizes({ token: "t" }, "nl-ams1"))[0].monthly, 15);
  assert.deepEqual(await upcloud.servers!.account!({ token: "t" }, "2026-12"), { spent: 3.22, balance: 12.35, posten: [] });
  assert.ok(calls.every((c) => (c.method ?? "GET") === "GET"), "alleen lezen");
  mock([plan, [/GET .*\/(price|account|summary\/.*)$/, () => ({ status: 403, json: {} })]]);
  assert.equal((await upcloud.servers!.fetchSizes({ token: "t" }, "nl-ams1"))[0].monthly, null);
  mock([[/GET .*\/account$/, () => ({ json: { account: { credits: 100 } } })], [/GET .*\/billing\/summary\/.*$/, () => ({ status: 403, json: {} })]]);
  const mag = await upcloud.servers!.account!({ token: "t" }, "2026-12"); assert.deepEqual([mag.balance, mag.spent, mag.magNiet], [1, null, true]); assert.match(mag.uitleg!, /hoofdaccount/);
  mock([plan, [/GET .*\/(price|account|summary\/.*)$/, () => ({ status: 403, json: {} })]]);
  await assert.rejects(upcloud.servers!.account!({ token: "t" }, "2026-12"), "dan blijft staan wat we al wisten, en over een uur nog eens");
  calls.length = 0;
  assert.deepEqual(await upcloud.servers!.account!({ token: "t", api: "https://dienst.test/upc" }, "2026-12"), { spent: null, balance: null });
  assert.equal(calls.length, 0, "het account van een Dienst wordt niet gevraagd");
});

test("DNS: deSEC (bulk PUT, min. TTL) en Hetzner (set_records, anders aanmaken)", async () => {
  mock([[/PUT .*desec\.io/, () => ({ json: [] })]]);
  await new DesecDns("d", { token: "t", zone: "jouwdomein.nl" }).setRecords("mail", "A", ["1.2.3.4", "5.6.7.8"], 300);
  assert.equal(calls[0].headers.authorization, "Token t");
  assert.deepEqual(calls[0].body, [{ subname: "mail", type: "A", ttl: 3600, records: ["1.2.3.4", "5.6.7.8"] }]);

  mock([
    [/POST .*set_records/, () => ({ status: 404 })],
    [/POST .*\/zones\/jouwdomein\.nl\/rrsets$/, () => ({ status: 201, json: {} })],
  ]);
  await new HetznerDns("h", { token: "t", zone: "jouwdomein.nl" }).setRecords("cloud", "A", ["1.2.3.4"], 300);
  assert.deepEqual(calls[1].body, { name: "cloud", type: "A", ttl: 300, records: [{ value: "1.2.3.4" }] });
});

test("cloud-init bevat geen geheimen", () => {
  const cfg: ClusterConfig = {
    cluster: "eigen", nodeId: "x", kind: "data", masterKey: "a".repeat(64), clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], domain: "jouwdomein.nl",
    stores: [{ name: "s", type: "s3", purpose: "replica", endpoint: "https://s3.nl-ams.scw.cloud", bucket: "b", accessKey: "AKIA-GEHEIM", secretKey: "S3-GEHEIM" }],
    providers: { hetzner: { token: "HETZNER-GEHEIM" } }, dns: [{ type: "desec", name: "d", token: "DNS-GEHEIM", zone: "jouwdomein.nl" }],
    image: { ref: "eigen-cloud:1" }, appEnv: { SMTP_RELAY: "smtps://user:RELAY-GEHEIM@x" }, policy: DEFAULT_POLICY,
  };
  const store = new S3Store(cfg.stores[0]);
  const ud = userData(cfg, { nodeId: "n-9", kind: "data", bootstrapUrl: store.presignGet("bootstrap/n-9.enc", 7200), joinToken: "eenmalig" });
  for (const secret of ["a".repeat(64), "S3-GEHEIM", "HETZNER-GEHEIM", "DNS-GEHEIM", "RELAY-GEHEIM"]) assert.ok(!ud.includes(secret), `lekt ${secret}`);
  assert.match(ud, /X-Amz-Expires=7200/);
  assert.match(ud, /JOIN_TOKEN=eenmalig/);
});
