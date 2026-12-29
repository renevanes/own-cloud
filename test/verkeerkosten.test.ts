/** Netwerkverkeer en alles wat er verder bij de kosten hoort: meten per server en opslag, wat gratis is, oude versies, tijdelijke servers en btw. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-verkeer-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { registerAdapter, getAdapter, adapters } = await import("../src/cluster/adapters.js");
const { estimate, metErbij, verkeerKost } = await import("../src/cluster/costs.js");
const { adresVan, kaarten, meterstand, neemTelling, volg } = await import("../src/cluster/verkeermeter.js");
const { bijgekomen, telGelezen, verkeerErbij, verkeerNu, verkeerPerAanbieder, verkeerRonde } = await import("../src/cluster/verkeerstand.js");
const { losPrijs, scalewaySchijf, vastVerkeer } = await import("../src/cluster/tarieven.js");
const { prijsVan } = await import("../src/cluster/onderdeelprijs.js");
const { prijsBij, prijsRonde, verkeerPrijs } = await import("../src/cluster/prijzen.js");
const { noteerTijdelijk, tijdelijkeKosten } = await import("../src/cluster/tijdelijk.js");
const { S3Store } = await import("../src/cluster/stores.js");
const { request, fetch: haal } = await import("../src/verkeer.js");
type Meterstand = ReturnType<typeof meterstand>;
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => db.exec("DELETE FROM netverkeer; DELETE FROM prijslijsten; DELETE FROM prijs_wijzigingen; DELETE FROM meldingen"));

type T = { after: (f: () => void) => void };
const DAG = 864e5, UUR = 36e5, GB = 1e9, NU = Date.UTC(2026, 11, 11), DEC = Date.UTC(2026, 11, 1);
async function nep(t: T, antwoord: (u: URL, req: http.IncomingMessage) => { status?: number; body: string | Buffer }) {
  const srv = http.createServer((req, res) => { req.resume(); req.on("end", () => { const r = antwoord(new URL(req.url!, "http://x"), req); res.writeHead(r.status ?? 200); res.end(r.body); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => void srv.close());
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

test("de meter telt wat er naar je eigen opslag en servers gaat, en onthoudt van andere adressen niets", async (t) => {
  const een = await nep(t, () => ({ body: Buffer.alloc(50_000) })), ander = await nep(t, () => ({ body: "x" }));
  volg([een, null]); neemTelling();
  await (await request(een, { method: "PUT", body: Buffer.alloc(20_000) })).body.dump(); await (await haal(een)).arrayBuffer(); await (await request(ander)).body.dump();
  assert.deepEqual(meterstand().per, { [een]: [20_000, 100_000] });
  assert.deepEqual(neemTelling(), [[een, 20_000, 100_000]]); assert.deepEqual(neemTelling(), [], "een test in een eigen draad geeft elk stukje één keer door");
  assert.deepEqual([adresVan({ type: "s3", endpoint: "https://s3.nl-ams.scw.cloud/", bucket: "b" }), adresVan({ type: "s3", endpoint: "https://s3.eu.test", bucket: "b", pathStyle: false }), adresVan({ type: "fs" })], ["https://s3.nl-ams.scw.cloud", "https://b.s3.eu.test", null]);
});

test("de netwerkkaart: alleen echte kaarten, geen bruggen of tunnels", () => {
  const r = (naam: string, binnen: number, uit: number) => `${naam}: ${binnen} 1 0 0 0 0 0 0 ${uit} 1 0 0 0 0 0 0`;
  assert.deepEqual(kaarten(["Inter-|   Receive", " face |bytes", r("    lo", 9, 9), r("  eth0", 100, 200), r("enp7s0", 10, 20), r("docker0", 5, 5), r("veth1a2b", 5, 5), r("br-12ab", 5, 5), r("wg0", 5, 5)].join("\n")), [220, 110]);
  assert.equal(kaarten(r("lo", 1, 1)), null);
});

const stand = (o: Partial<Meterstand> = {}): Meterstand => ({ aan: "a", aanSinds: 0, kaart: [0, 0], proces: "p", procesSinds: 0, per: {}, ...o });
test("wat erbij kwam, ook na een herstart of een nieuwe maand", () => {
  const per = (n: number) => ({ x: [n, n] as [number, number] }), was = { at: NU - UUR, stand: stand({ kaart: [100, 50], per: per(10) }) };
  assert.deepEqual(bijgekomen(was, stand({ kaart: [130, 60], per: per(15) }), NU, DEC), { kaart: [30, 10], per: { x: [5, 5] }, sinds: NU - UUR, perSinds: NU - UUR });
  assert.deepEqual(bijgekomen(was, stand({ aan: "b", proces: "q", kaart: [7, 8], per: per(2) }), NU, DEC).kaart, [7, 8], "de machine begon opnieuw bij nul");
  assert.deepEqual(bijgekomen(was, stand({ proces: "q", kaart: [130, 60], per: per(2) }), NU, DEC).per, { x: [2, 2] }, "alleen het programma begon opnieuw");
  assert.deepEqual(bijgekomen(undefined, stand({ kaart: [900, 900], per: per(9) }), NU, DEC), { kaart: [0, 0], per: { x: [0, 0] }, sinds: NU, perSinds: NU }, "wat al van een vorige maand kan zijn telt niet mee");
  assert.deepEqual(bijgekomen(undefined, stand({ aanSinds: DEC + DAG, procesSinds: DEC + DAG, kaart: [9, 9], per: per(9) }), NU, DEC), { kaart: [9, 9], per: { x: [9, 9] }, sinds: DEC + DAG, perSinds: DEC + DAG });
  assert.equal(bijgekomen({ at: DEC - UUR, stand: stand() }, stand(), DEC + UUR, DEC).sinds, DEC);
});

test("wat verkeer kost: eerst het gratis deel, per server of samen; onbekend blijft onbekend", () => {
  const t = (o: object) => o as never;
  assert.equal(verkeerKost([{ gb: 500 }, { gb: 100 }], t({ gb: 0 })), 0); assert.equal(verkeerKost([{ gb: 5 }], undefined), null); assert.equal(verkeerKost([{ gb: 0 }], undefined), 0);
  assert.equal(verkeerKost([{ gb: 60 }, { gb: 35 }], t({ gb: 0.01, vrij: 75, per: "opslag" }))!.toFixed(2), "0.20");
  assert.equal(verkeerKost([{ gb: 1500 }, { gb: 100 }], t({ gb: 0.02, vrij: 1000, per: "server" })), 10, "wat de ene server overhoudt is niet voor de andere"); assert.equal(verkeerKost([{ gb: 1500, vrij: 2000 }], t({ gb: 0.02, vrij: 1000, per: "server" })), 0);
  assert.equal(verkeerKost([{ gb: 90 }], t({ gb: null, vrij: 100 })), 0); assert.equal(verkeerKost([{ gb: 190 }], t({ gb: null, vrij: 100 })), null, "een prijs in dollars rekenen we niet om");
  for (const a of adapters()) for (const s of ["servers", "opslag"] as const) { const v = vastVerkeer(s, a.id); if (v) assert.match(v.bron, /^https:\/\//); }
});

function cloud() {
  const inst = new Map<string, string>(), s3 = (name: string, endpoint: string, region: string) => ({ name, type: "s3", purpose: "backup", endpoint, region, bucket: "b" });
  const node = (id: string, provider: string, region: string, size = "s") => ({ id, kind: "data", provider, region, size, status: "ready", cluster_url: `http://${id}:7946`, api_url: `https://${id}`, monthly_cost: 5, created: 1 });
  const nodes = [node("ams", "scaleway", "nl-ams-1"), node("fra", "upcloud", "de-fra1"), node("hel", "hetzner", "hel1", "cx23")];
  inst.set("node_info", JSON.stringify(Object.fromEntries(nodes.map((n) => [n.id, { features: ["netverkeer-v1"] }]))));
  const svc = { db, self: { id: "ams" }, raft: { isLeader: () => true, members: [] }, getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), nodes: () => nodes, opslagMaten: [],
    cfg: { providers: {}, stores: [s3("scaleway-nl-ams", "https://s3.nl-ams.scw.cloud", "nl-ams"), s3("tweede-opslag", "https://s3.fr-par.scw.cloud", "fr-par"), s3("upcloud-europe-1", "https://up.test", "europe-1")] } } as any;
  return { svc, inst, nodes };
}
const AMS = "https://s3.nl-ams.scw.cloud", PAR = "https://s3.fr-par.scw.cloud", UP = "https://up.test";

test("de leider telt elk uur op: per server, per opslag, tussen je clouds, en wat op dezelfde plek gratis is", async () => {
  const { svc, inst } = cloud(), tel = (n: number) => ({
    ams: stand({ kaart: [40 * n, 30 * n], per: { [AMS]: [2 * n, 10 * n], [PAR]: [3 * n, 20 * n], "http://fra:7946": [5 * n, 0] } }),
    fra: stand({ kaart: [4 * n, 9 * n], per: { [PAR]: [0, 5 * n], "http://ams:7946": [n, 7 * n] } }) } as Record<string, Meterstand>), geef = (n: number) => async (x: { id: string }) => tel(n)[x.id] ?? null;
  await verkeerRonde(svc, NU, geef(GB)); await verkeerRonde(svc, NU + UUR, geef(2 * GB)); await verkeerRonde(svc, NU + 2 * UUR, geef(2 * GB));
  const r = Object.fromEntries(verkeerNu(svc, NU + 2 * UUR).map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(r), ["ams", "fra", "s3.nl-ams.scw.cloud", "s3.fr-par.scw.cloud"], "een server die niet antwoordt staat er nog niet bij");
  assert.deepEqual([r.ams.uit, r.ams.binnen, r.ams.naar_opslag, r.ams.naar_servers].map((x) => x / GB), [40, 30, 5, 12], "ook wat de reserve bij de hoofdserver ophaalde");
  assert.deepEqual([r["s3.nl-ams.scw.cloud"].uit, r["s3.nl-ams.scw.cloud"].gratis, r["s3.nl-ams.scw.cloud"].binnen].map((x) => x / GB), [0, 10, 2]);
  assert.deepEqual([r["s3.fr-par.scw.cloud"].uit, r["s3.fr-par.scw.cloud"].naam, r["s3.fr-par.scw.cloud"].kort].map((x) => (typeof x === "number" ? x / GB : x)), [25, "Scaleway, Parijs", true], "van Parijs naar Amsterdam telt, ook binnen één aanbieder");
  // Een maand in dit tempo: na tien dagen 25 GB is 77,5 GB in december, waarvan 75 gratis.
  const later = verkeerNu(svc, NU + 10 * DAG), par = later.find((x) => x.id.includes("par"))!; assert.equal(par.kort, false); assert.equal(par.hele / GB, 77.5);
  assert.equal(verkeerPerAanbieder(later).get("scaleway")!.toFixed(3), "0.025"); assert.equal(verkeerPerAanbieder(later).get("upcloud"), 0);
  // De volgende maand begint niet bij nul: wat we van december weten telt mee tot er genoeg is.
  assert.equal(Math.round(verkeerNu(svc, Date.UTC(2027, 0, 1, 1)).find((x) => x.id === "ams")!.hele / GB), Math.round((40 / (20 + 23 / 24 + 1 / 24 + 1 / 24)) * 31));
  // Een oudere server kent de tabel niet: dan schrijven we niets.
  inst.set("node_info", "{}"); await verkeerRonde(svc, NU + 3 * UUR, geef(9 * GB)); assert.equal(verkeerNu(svc, NU + 3 * UUR).find((x) => x.id === "ams")!.uit, 40 * GB);
});

test("de oefening leest een hele back-up met een server die zelf niet meetelt", () => {
  const { svc } = cloud(); telGelezen(svc, svc.cfg.stores[1], 16 * GB, { provider: "hetzner", region: "hel1" }, NU); telGelezen(svc, svc.cfg.stores[1], GB, { provider: "scaleway", region: "fr-par-1" }, NU);
  const r = verkeerNu(svc, NU)[0]; assert.deepEqual([r.uit / GB, r.gratis / GB], [16, 1]);
});

test("een schatting met verkeer en tijdelijke servers erbij, en onbekend verkeer maakt hem niet compleet", () => {
  const e = estimate([{ provider: "a", monthly: 10 }], [{ name: "a-x", provider: "a", bytes: 100 * GB, pricePerGbMonth: 0.02, oud: { bytes: 50 * GB, kosten: 0.25 } }, { name: "u", provider: "u", bytes: 200 * GB, pricePerGbMonth: null, step: { gb: 250, price: 5 }, oud: { bytes: 60 * GB, kosten: null } }], (x) => x);
  assert.deepEqual(e.providers.map((p) => [p.id, p.storage]), [["a", 2.25], ["u", 10]], "oude versies tellen mee, ook voor het volgende blok van 250 GB");
  const m = metErbij(e, new Map([["a", { verkeer: 0.8, tijdelijk: 0.04 }], ["b", { tijdelijk: 0.1 }]]), (x) => x.toUpperCase());
  assert.deepEqual([m.total, m.complete, m.providers.map((p) => p.total)], [23.19, true, [13.09, 10, 0.1]]); assert.equal(m.providers[2].name, "B");
  assert.equal(metErbij(e, new Map([["u", { verkeer: null }]]), (x) => x).complete, false);
  assert.deepEqual([...verkeerErbij([])], []);
});

test("tijdelijke servers tellen 30 dagen, voor wat ze echt kostten", () => {
  const { svc } = cloud(); noteerTijdelijk(svc, { at: NU - 40 * DAG, aanbieder: "scaleway", wat: "update", bedrag: 1 }); noteerTijdelijk(svc, { at: NU, aanbieder: "scaleway", wat: "oefening", bedrag: 0.04 }); noteerTijdelijk(svc, { at: NU, aanbieder: "scaleway", wat: "oefening", bedrag: 0 });
  assert.deepEqual(tijdelijkeKosten(svc, NU).map((x) => x.bedrag), [0.04]);
});

test("oude versies in een back-up: per klasse, zonder wat nu geldt en zonder merktekens; en niets zonder versiebeheer", async (t) => {
  let aan = true; const v = (size: number, nu: boolean, klasse = "STANDARD") => `<Version><Key>p/a</Key><VersionId>1</VersionId><IsLatest>${nu}</IsLatest><Size>${size}</Size><StorageClass>${klasse}</StorageClass></Version>`;
  const url = await nep(t, (u) => ({ body: u.searchParams.has("versioning") ? (aan ? "<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>" : "<VersioningConfiguration/>")
    : u.searchParams.has("key-marker") ? `<R><IsTruncated>false</IsTruncated>${v(7, false, "GLACIER")}${v(5, false)}</R>` : `<R><IsTruncated>true</IsTruncated><NextKeyMarker>p/a</NextKeyMarker>${v(100, true)}${v(30, false)}<DeleteMarker><Key>p/b</Key><VersionId>2</VersionId><IsLatest>true</IsLatest></DeleteMarker></R>` }));
  const s = new S3Store({ name: "x", type: "s3", purpose: "backup", endpoint: url, bucket: "b", region: "r", accessKey: "k", secretKey: "s", prefix: "p" });
  assert.deepEqual(await s.oudeVersies(), [{ klasse: "STANDARD", size: 35 }, { klasse: "GLACIER", size: 7 }]);
  aan = false; assert.deepEqual(await s.oudeVersies(), []);
});

test("Hetzner: zonder btw, met het verkeer dat bij een formaat hoort, en de overstap van met naar zonder btw is geen andere prijs", async (t) => {
  const p = (net: string, extra = {}) => ({ location: "hel1", price_monthly: { net, gross: String(Number(net) * 1.21) }, ...extra }), TB = 2 ** 40;
  const url = await nep(t, (u) => ({ body: JSON.stringify(u.pathname === "/pricing" ? { pricing: { primary_ips: [{ type: "ipv4", prices: [p("0.5000")] }], server_types: [{ name: "cx23", prices: [p("4.0000", { included_traffic: 20 * TB, price_per_tb_traffic: { net: "1.0000", gross: "1.2100" } })] }] } }
    : { server_types: [{ name: "cx23", cores: 2, memory: 4, disk: 40, architecture: "x86", prices: [p("4.0000")] }] }) }));
  process.env.EIGEN_HETZNER_API = url; t.after(() => { delete process.env.EIGEN_HETZNER_API; });
  const { svc } = cloud(); svc.cfg = { providers: { hetzner: { token: "t" } }, stores: [] };
  db.prepare("INSERT INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES ('hetzner','hel1','servers',1,1,NULL,?)").run(JSON.stringify({ sizes: [{ size: "cx23", monthly: 4.84, cpus: 2, ramGb: 4, label: "" }], schijf: {}, bij: 0.605 }));
  await prijsRonde(svc, NU);
  assert.deepEqual([svc.nodes()[2]].map((n: any) => [prijsVan(svc, { soort: "server", aanbieder: "hetzner", regio: "hel1", gb: null, type: n.size }), prijsBij(svc, "hetzner", "hel1")]), [[4, 0.5]]);
  assert.equal((db.prepare("SELECT count(*) n FROM prijs_wijzigingen").get() as { n: number }).n, 0);
  const v = verkeerPrijs(svc, "servers", "hetzner", "hel1", "cx23")!; assert.equal(Math.round(v.vrij!), 21990); assert.equal(((v.gb! * TB) / 1e9).toFixed(6), "1.000000");
  assert.equal(verkeerPrijs(svc, "servers", "hetzner", "fsn1", "cx23")!.vrij, 20_000, "zonder lijst geldt de vaste prijs");
});

test("losse onderdelen en prijzen die op een datum veranderen", (t) => {
  assert.deepEqual([scalewaySchijf(Date.UTC(2026, 11, 31)), scalewaySchijf(Date.UTC(2027, 0, 1))].map((x) => (x * 25).toFixed(2)), ["2.37", "2.61"]);
  assert.deepEqual([losPrijs("scaleway", "adres", null), losPrijs("upcloud", "schijf", 10, "maxiops"), losPrijs("upcloud", "schijf", 10, "iets nieuws"), losPrijs("hetzner", "kopie", 100), losPrijs("onbekend", "adres", null)], [3.65, 2.2, null, 1.43, null]);
  t.after(registerAdapter({ id: "zelf", name: "Zelf", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: { regions: [], create: () => { throw new Error("nee"); }, fetchSizes: async () => [], schijf: { kies: true, prijsGb: 0.1 } } }));
  const { svc } = cloud(), p = (soort: string, aanbieder: string, gb: number | null) => prijsVan(svc, { soort, aanbieder, regio: null, gb });
  assert.deepEqual([p("schijf", "zelf", 30), p("schijf", "zelf", null), p("opslag", "upcloud", 300), Number(p("opslag", "scaleway", 100)!.toFixed(4)), p("netwerk", "scaleway", null)], [3, null, 10, 1.61, null]);
  assert.equal(getAdapter("hetzner")!.storage!.priceStep!.price, 6.49);
});
