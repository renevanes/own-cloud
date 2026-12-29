/** Servers voor klanten bij OVHcloud, tegen een nagebootste OVHcloud (test/helpers/nep-ovh.ts): kopen, leveren, uitdelen, wissen en opzeggen. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { normalizeBundle } from "../src/broker/config.js";
import { getOrder } from "../src/broker/db.js";
import { extraStap } from "../src/broker/context.js";
import { cleanupOrder, projectServers } from "../src/broker/ops.js";
import { vergeetKlok } from "../src/broker/ovh/api.js";
import { alle, zet, zetKopen } from "../src/broker/ovh/stand.js";
import { datacenter, leesCatalogus, vergeetCatalogus } from "../src/broker/ovh/winkel.js";
import { geefVrij, ovhRonde, reserveer } from "../src/broker/ovh/werk.js";
import { checkPlacement, fillCosts, placementOptions, placementSizes } from "../src/broker/placement.js";
import { ensureServerToken, proxyUrl } from "../src/broker/servers.js";
import { getAdapter } from "../src/cluster/adapters.js";
import { ovhVpsCheck } from "../src/cluster/adapters/ovh.js";
import { Onderweg, maakServer } from "../src/cluster/voorraad.js";
import { proefDienst } from "./helpers/dienst.js";
import { OVH_SLEUTELS, nepOvh } from "./helpers/nep-ovh.js";

const M1 = "vps-2027-model1", DAG = 86_400_000;
const plek = (region: string, kind = "data") => ({ provider: "ovh", region, size: M1, country: "FR", kind });

async function opzet(t: TestContext) {
  const ovh = nepOvh(), url = await ovh.listening;
  vergeetCatalogus(); vergeetKlok();
  const d = await proefDienst({ ...OVH_SLEUTELS, OVH_API_URL: url, BROKER_LOOP_MS: "3600000", BROKER_ADMIN_EMAIL: "baas@dienst.test" });
  t.after(async () => { await d.stop(); await ovh.close(); });
  d.ctx.cfg.bundles = [normalizeBundle({ id: "compleet", title: "Compleet", monthly: { value: "34.95" }, placement: [plek("GRA11"), plek("SBG5")], storage: [{ region: "nl-ams", purpose: "replica" }] }) as any];
  const ctx = d.ctx, rijen = () => alle(ctx.db);
  /** Een ronde van de Dienst, zonder te wachten op wat hij zelf uitstelde. */
  const ronde = async (n = 1) => { for (let i = 0; i < n; i++) { ctx.db.prepare("UPDATE ovh_servers SET volgende_at = 0").run(); await ovhRonde(ctx); } };
  /** OVHcloud levert alles wat besteld is, en rondt zijn taken af. */
  const lever = async () => { for (const [nr, b] of ovh.bestellingen) if (b.status === "checking") ovh.lever(nr); await ronde(2); };
  /** De cloud van een klant: hij praat met de Dienst via de echte adapter. */
  const cloud = (order: string) => {
    let sleutel = "";
    ensureServerToken(ctx, order, undefined, (x) => (sleutel = x));
    return getAdapter("ovh")!.servers!.create({ token: sleutel, api: proxyUrl(ctx, "ovh") });
  };
  const vraag = (c: ReturnType<typeof cloud>, nodeId: string, region = "GRA11") => maakServer({ provider: "ovh", region }, () => c.create({ cluster: "vanes", nodeId, kind: "data", region, size: M1, userData: `#!/bin/bash\necho ${nodeId}` }));
  /** Alle standen, op volgorde. */
  const standen = () => rijen().map((s) => s.stand).join(" ");
  const order = (naam: string) => getOrder(ctx.db, d.klant(naam).order)!;
  return { d, ctx, ovh, rijen, ronde, lever, cloud, vraag, standen, order, rust: async () => { await new Promise((r) => setTimeout(r, 50)); } };
}

test("de prijslijst: maten, per maand en met een jaar vooruit, en alleen plekken in de EU", async (t) => {
  const { ctx } = await opzet(t);
  const o = (await placementOptions(ctx)).providers.find((p) => p.id === "ovh")!;
  assert.deepEqual([o.ready, o.error, o.regions.map((r) => r.id)], [true, null, ["GRA11", "SBG5", "DE1", "WAW1"]]);
  assert.deepEqual(o.regions[0].sizes!.map((s) => [s.size, s.label, s.monthly]), [[M1, "2 vCPU, 4 GB, 40 GB schijf", 4.49], ["vps-2027-model2", "4 vCPU, 8 GB, 75 GB schijf", 7.99]]);
  const sizes = await placementSizes(ctx), p = checkPlacement([{ provider: "ovh", region: "GRA11", size: M1, kind: "data" }], sizes);
  await fillCosts(ctx, p, sizes);
  assert.deepEqual([ctx.cfg.costs.servers[M1], ctx.cfg.costs.serversJaar![M1]], ["4.49", "3.81"], "voor de prijs per maand en met een jaar vast");
  // Zonder technische gegevens staan de maten in de naam; wat we niet begrijpen bieden we niet aan.
  const maand = [{ mode: "default", interval: 1, intervalUnit: "month", price: 449000000 }];
  assert.deepEqual(leesCatalogus({ plans: [{ planCode: "vps-le-2-2-40", invoiceName: "VPS vps2020-le-2-2-40", pricings: maand }, { planCode: "vps-raar", invoiceName: "Raar", pricings: maand }, { planCode: "vps-x-1-2-20", pricings: [] }] })
    .map((v) => [v.code, v.cpus, v.ramGb, v.schijfGb, v.maand, v.jaar]), [["vps-le-2-2-40", 2, 2, 40, 449, null]]);
});

test("er wordt niets gekocht zolang je het niet aanzet, en nooit te veel of te duur", async (t) => {
  const { d, ctx, ovh, order, rijen, standen } = await opzet(t), o = order("vanes");
  await assert.rejects(reserveer(ctx, o), /Servers kopen bij OVHcloud staat uit/);
  assert.equal(ovh.calls.filter((c) => c.method === "POST").length, 0, "zelfs geen winkelwagen");

  zetKopen(ctx, { aan: true, hoogstens: 1 });
  ctx.cfg.costs.servers[M1] = "3.50";
  await assert.rejects(reserveer(ctx, o), /kost nu .*4,49 per maand, en jij rekent met .*3,50/);
  ctx.cfg.costs.servers[M1] = "4.49";
  ovh.stand.op.add("GRA");
  await assert.rejects(reserveer(ctx, o), /OVHcloud heeft in GRA geen VPS-1 2027 meer over/);
  ovh.stand.op.clear(); ovh.stand.opslag = 1.2; // de prijslijst zegt 4,49, maar bij de kassa is het meer
  await assert.rejects(reserveer(ctx, o), /OVHcloud vraagt .*5,39/);
  assert.equal(ovh.gekocht(), 0); ovh.stand.opslag = 1;
  await assert.rejects(reserveer(ctx, o), /aantal nieuwe servers in dertig dagen is bereikt \(1\)/, "de tweede uit het pakket mag niet meer");
  assert.equal(ovh.gekocht(), 1); assert.equal(standen(), "besteld");
  assert.deepEqual([...ovh.bestellingen.values()][0].item, { planCode: M1, duration: "P1M", pricingMode: "default", quantity: 1, vps_datacenter: "GRA", vps_os: "Ubuntu 24.04", autoPayWithPreferredPaymentMethod: true, waiveRetractationPeriod: true });
  // Nog eens vragen koopt de eerste niet opnieuw.
  await assert.rejects(reserveer(ctx, o), /dertig dagen/);
  assert.equal(ovh.gekocht(), 1); assert.equal(rijen().length, 1); assert.equal(d.mails.length, 0);
});

test("van betaalde bestelling tot draaiende server, en alleen voor deze klant", async (t) => {
  const { ctx, ovh, order, rijen, ronde, lever, cloud, vraag, standen, rust } = await opzet(t), o = order("vanes"), ander = order("ander");
  zetKopen(ctx, { aan: true, hoogstens: 10 });
  assert.equal(await reserveer(ctx, o), false, "besteld, nog niet geleverd");
  const mijn = cloud(o.id), zijn = cloud(ander.id);
  await assert.rejects(vraag(mijn, "n1"), (e: any) => e instanceof Onderweg && /OVHcloud .*wordt nu geleverd/.test(e.message));
  assert.equal(ovh.gekocht(), 2, "vragen zolang hij onderweg is koopt er geen bij");
  await lever();
  assert.equal(standen(), "leeg leeg"); assert.equal(await reserveer(ctx, o), true);

  const s = await vraag(mijn, "n1"); await rust();
  assert.deepEqual([s.ipv4, s.country, s.monthlyCost], ["51.0.0.1", "FR", 4.49]); assert.match(s.ipv6!, /^2001:41d0::1$/);
  await ronde();
  const v = [...ovh.vps.values()][0];
  assert.deepEqual([v.image, v.script], ["img-ubuntu", "#!/bin/bash\necho n1"], "het opstartscript van de cloud staat erop");
  assert.ok(!JSON.stringify(rijen().map((x) => ({ ...x, script: x.script?.toString("latin1") }))).includes("echo n1"), "in de database staat het op slot");
  assert.equal((await vraag(mijn, "n1")).serverId, s.serverId, "opnieuw vragen geeft dezelfde");
  ovh.klaar(v); await ronde();
  assert.equal(standen(), "draait leeg"); assert.equal(rijen()[0].script, null, "het script is daarna weg");
  await vraag(mijn, "n2", "SBG5"); await rust();

  assert.deepEqual((await mijn.list("vanes")).map((x) => x.nodeId), ["n1", "n2"]);
  assert.deepEqual(await zijn.list("vanes"), [], "een ander ziet hem niet");
  await zijn.destroy(s.serverId); assert.equal(rijen()[0].order_id, o.id, "en kan hem niet weghalen");
  await assert.rejects(zijn.restart!(s.serverId), /404/);
  await mijn.setPtr!(s, "mail.vanes.test");
  assert.deepEqual(v.reverse, { "51.0.0.1": "mail.vanes.test.", "2001:41d0::1": "mail.vanes.test." });
  await assert.rejects(mijn.setPtr!(s, "mail.ander.test"), /alleen onder vanes.test/);
  await assert.rejects(vraag(mijn, "n3", "DE1"), /hoort niet bij je bundel/);
  // Eentje extra voor verhuizen, meer niet.
  await assert.rejects(vraag(mijn, "n3"), Onderweg); await lever(); await vraag(mijn, "n3"); await rust();
  await assert.rejects(vraag(mijn, "n4"), /Je hebt al 3 servers bij OVHcloud/);
  assert.equal(ovh.gekocht(), 3);
  assert.deepEqual((await projectServers(ctx, getOrder(ctx.db, o.id)!).catch(() => [])).filter((x) => x.provider === "ovh").length, 3, "het beheer ziet ze ook");
  assert.equal((await fetch(`${proxyUrl(ctx, "ovh")}/servers`)).status, 401);
  assert.ok(!ovh.calls.some((c) => JSON.stringify(c).includes("as-geheim")));
});

test("na een klant wordt de server gewist, opgezegd en aan de volgende gegeven", async (t) => {
  const { ctx, ovh, order, rijen, ronde, lever, cloud, vraag, standen, rust } = await opzet(t), o = order("vanes");
  ctx.cfg.bundles[0].placement.length = 1; zetKopen(ctx, { aan: true, hoogstens: 10 });
  await reserveer(ctx, o); await lever();
  const s = await vraag(cloud(o.id), "n1"); await rust(); await ronde();
  const v = [...ovh.vps.values()][0]; ovh.klaar(v); await ronde();
  assert.equal(v.beleid, "empty", "zolang hij in gebruik is loopt de huur door");

  await cloud(o.id).destroy(s.serverId); await rust(); await ronde();
  assert.equal(standen(), "wissen"); assert.match(v.script!, /dd if=\/dev\/zero/); assert.ok(!v.script!.includes("echo n1"));
  assert.equal(v.beleid, "terminateAtExpirationDate", "zonder klant loopt hij af");
  // Een nieuwe klant krijgt hem niet voordat hij schoon is.
  const twee = order("twee"), c2 = cloud(twee.id);
  assert.equal(await reserveer(ctx, twee), false); await assert.rejects(vraag(c2, "n1"), Onderweg);
  assert.equal(rijen()[0].order_id, twee.id, "wel alvast voor hem gereserveerd"); assert.equal(ovh.gekocht(), 1, "er is geen nieuwe gekocht");
  ovh.klaar(v); await ronde(); assert.equal(standen(), "wissen", "eerst nog de lege ruimte volschrijven");
  assert.ok(rijen()[0].volgende_at > Date.now() + 50 * 60_000);
  await ronde(); assert.equal(standen(), "leeg"); assert.equal(v.beleid, "empty", "hij is weer nodig, dus niet meer opgezegd");
  await vraag(c2, "n1"); await rust(); await ronde(); assert.equal(v.keren, 3);

  // De tweede klant zegt op: de huur stopt pas als zijn gegevens niet meer bewaard hoeven te worden.
  const dag = (n: number) => new Date(Date.now() + n * DAG).toISOString().slice(0, 10), kijk = async () => { zet(ctx.db, rijen()[0].id, { gekeken_at: 0 }); await ronde(); };
  ctx.db.prepare("UPDATE orders SET status = 'cancelled', ends_at = ? WHERE id = ?").run(dag(20), twee.id);
  await kijk(); assert.equal(v.beleid, "empty", "over dertig dagen loopt de betaalde maand af, en nodig is hij nog vijftig dagen");
  v.tot = dag(55); await kijk(); assert.equal(v.beleid, "terminateAtExpirationDate");
  v.vast = dag(300); await kijk(); assert.equal(rijen()[0].vast_tot, dag(300));
  // Bij OVHcloud afgelopen: dan is hij hier ook weg.
  ovh.vps.clear(); await kijk(); assert.equal(rijen().length, 0);
});

test("opruimen na het einde geeft alle servers vrij", async (t) => {
  const { ctx, ovh, order, rijen, lever, cloud, vraag, rust, ronde } = await opzet(t), o = order("vanes");
  zetKopen(ctx, { aan: true, hoogstens: 10 });
  await reserveer(ctx, o); await lever(); await vraag(cloud(o.id), "n1"); await rust();
  ctx.db.prepare("UPDATE orders SET status = 'cancelled', ends_at = '2026-01-01' WHERE id = ?").run(o.id);
  const plan = await cleanupOrder(ctx, o.id, false);
  assert.match(JSON.stringify(plan), /2 servers bij OVHcloud wissen en vrijgeven/); assert.doesNotMatch(JSON.stringify(plan), /OVHcloud-console/);
  await cleanupOrder(ctx, o.id, true); await rust(); await ronde();
  assert.deepEqual(rijen().map((s) => [s.order_id, s.node, s.stand]), [[null, null, "wissen"], [null, null, "leeg"]], "de lege stond nog klaar en hoeft niet gewist");
  assert.equal(ovh.gekocht(), 2);
});

test("weten we niet of er gekocht is, dan kopen we niet nog eens en hoor jij het", async (t) => {
  const { d, ctx, ovh, order, rijen, ronde, lever, standen } = await opzet(t), o = order("vanes"), baas = d.medewerker("eigenaar", "Baas"), hulp = d.medewerker("beheerder", "Hulp");
  ctx.cfg.bundles[0].placement.length = 1; zetKopen(ctx, { aan: true, hoogstens: 10 });
  ovh.stand.checkout = "nee";
  await assert.rejects(reserveer(ctx, o), /No preferred payment method/); assert.equal(rijen().length, 0, "een duidelijk nee: niets gekocht");
  ovh.stand.checkout = "kapot";
  await assert.rejects(reserveer(ctx, o)); assert.equal(standen(), "nakijken");
  assert.deepEqual(d.mails.map((m) => [m.to, m.subject]), [["baas@dienst.test", "Kijk naar een server bij OVHcloud"]]);
  ovh.stand.checkout = "goed";
  const keer = ovh.gekocht();
  assert.equal(await reserveer(ctx, o), false); await ronde(3); assert.equal(ovh.gekocht(), keer);

  const pad = `/v1/admin/ovh/${rijen()[0].id}/nakijken`, nr = [...ovh.bestellingen.keys()].at(-1)!;
  assert.equal((await d.api("POST", pad, { bestelling: nr }, hulp.auth)).status, 403);
  assert.equal((await d.api("POST", pad, { bestelling: "x" }, baas.auth)).status, 400);
  assert.equal((await d.ok("GET", "/v1/admin/ovh", undefined, baas.auth)).servers[0].zonderNummer, true);
  await d.ok("POST", pad, { bestelling: nr }, baas.auth); assert.equal(standen(), "besteld"); await lever(); assert.equal(standen(), "leeg");

  // Viel de Dienst uit tijdens het kopen, dan idem.
  const x = rijen()[0]; zet(ctx.db, x.id, { stand: "kopen", sinds: Date.now() - 10 * 60_000 }); await ronde(); assert.equal(standen(), "nakijken");
  await d.ok("POST", pad, { weg: true }, baas.auth); assert.equal(rijen().length, 0);
});

test("het beheer: kopen aan- en uitzetten, en welke server een jaar vast kan", async (t) => {
  const { d, ctx, order, rijen, lever, ovh } = await opzet(t), baas = d.medewerker("eigenaar", "Baas"), hulp = d.medewerker("beheerder", "Hulp"), o = order("vanes");
  ctx.cfg.bundles[0].placement.length = 1;
  const zie = (auth = baas.auth) => d.ok("GET", "/v1/admin/ovh", undefined, auth);
  assert.deepEqual(await zie(), { gekoppeld: true, eigenaar: true, kopen: { aan: false, hoogstens: 5 }, gekocht: 0, max: 100, servers: [] });
  assert.equal((await d.api("PUT", "/v1/admin/ovh", { aan: true, hoogstens: 3 }, hulp.auth)).status, 403);
  for (const fout of [{ aan: true, hoogstens: 0 }, { aan: true, hoogstens: 101 }, { aan: "ja", hoogstens: 3 }]) assert.equal((await d.api("PUT", "/v1/admin/ovh", fout, baas.auth)).status, 400);
  assert.deepEqual((await d.ok("PUT", "/v1/admin/ovh", { aan: true, hoogstens: 3 }, baas.auth)).kopen, { aan: true, hoogstens: 3 });
  assert.equal(ovh.gekocht(), 0, "aanzetten koopt niets");
  await reserveer(ctx, o); await lever();
  let s = (await zie()).servers[0];
  assert.deepEqual([s.klant.domein, s.formaat, s.plek, s.statusLabel, s.prijs, s.vastleggen], ["vanes.test", "VPS-1 2027", "Gravelines", "Staat klaar", "4.49", null]);
  assert.match(s.betaaldTot, /^\d{4}-\d\d-\d\d$/);
  // Deze klant legde een jaar vast, en zijn bedenktijd is voorbij.
  ctx.db.prepare("INSERT INTO prijs_jaar (order_id, per_maand, cents) VALUES (?, 2447, 29364)").run(o.id);
  assert.equal((await zie()).servers[0].vastleggen, null, "eerst de bedenktijd");
  ctx.db.prepare("UPDATE orders SET paid_at = ? WHERE id = ?").run(Date.now() - 20 * DAG, o.id);
  s = (await zie()).servers[0]; assert.deepEqual(s.vastleggen, { jaar: "3.81", scheelt: "0.68" });
  zet(ctx.db, rijen()[0].id, { vast_tot: "2099-01-01" }); assert.equal((await zie()).servers[0].vastleggen, null, "al gedaan");
  await geefVrij(ctx, rijen()[0].id); assert.equal((await zie()).servers[0].statusLabel, "Vrij voor een volgende klant");
});

test("bij een bestelling: een eigen stap, en wachten telt niet als mislukken", async (t) => {
  const { ctx, order } = await opzet(t), o = order("vanes"), ins = ctx.db.prepare("INSERT INTO steps (order_id, id, pos, label, state, updated_at) VALUES (?, ?, ?, ?, 'wait', 0)");
  ["dns-zone", "dns-token", "ready"].forEach((id, i) => ins.run(o.id, id, i, id));
  for (let i = 0; i < 2; i++) extraStap(ctx.db, o.id, "servers", "Servers klaarzetten", "ready");
  assert.deepEqual((ctx.db.prepare("SELECT id FROM steps WHERE order_id = ? ORDER BY pos").all(o.id) as { id: string }[]).map((x) => x.id), ["dns-zone", "dns-token", "servers", "ready"]);
  await assert.rejects(maakServer({ provider: "ovh", region: "GRA11" }, async () => { throw new Error('POST x → 503 {"error":{"code":"server_onderweg"}}'); }), Onderweg);
});

test("de sleutels nakijken: het zegt welke rechten ontbreken, en bestelt niets", async (t) => {
  const ovh = nepOvh(), was = process.env.EIGEN_OVH_API; process.env.EIGEN_OVH_API = await ovh.listening;
  t.after(async () => { if (was === undefined) delete process.env.EIGEN_OVH_API; else process.env.EIGEN_OVH_API = was; await ovh.close(); });
  const f = { appKey: "ak", appSecret: "as-geheim", consumerKey: "ck" };
  assert.equal((await ovhVpsCheck(f)).ok, true);
  ovh.stand.rechten = [{ method: "GET", path: "/*" }];
  const r = await ovhVpsCheck(f); assert.equal(r.ok, false); assert.match(r.detail, /ontbreken: DELETE \/order\/\*|POST \/order\/\*/);
  assert.equal((await ovhVpsCheck({ ...f, appSecret: "fout" })).ok, false);
  assert.ok(ovh.calls.every((c) => c.method === "GET"));
});

test("een plek die iemand zelf intypt, houdt de Dienst niet op", () => {
  assert.deepEqual(["GRA11", "sbg5", "EU-WEST-PAR", ""].map(datacenter), ["GRA", "SBG", "EU-WEST-PAR", ""]);
  const start = Date.now(); assert.equal(datacenter(`${"0".repeat(200_000)}x`), ""); assert.ok(Date.now() - start < 1000);
});
