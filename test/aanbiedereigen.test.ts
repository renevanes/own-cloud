/** Een aanbieder aanpassen, zelf toevoegen (OpenStack en S3) en er opslag koppelen, tegen nagebootste aanbieders. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./helpers/cluster.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { nepOpenstack } from "./helpers/nep-openstack.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aanbiedereigen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "eigen.test", MAIL_FROM: "rene@eigen.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const PW = "vier losse woorden achterelkaar";

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { getAdapter } = await import("../src/cluster/adapters.js");
const { EIGEN_INST, pasToe, plekkenAan } = await import("../src/cluster/aanbiedereigen.js");
const { metEigen, uitDeApp } = await import("../src/cluster/eigenopslag.js");
const { storeOfferId } = await import("../src/cluster/costs.js");
const { opslagIds } = await import("../src/cluster/adapters.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { resetRateLimitsForTests } = await import("../src/security/rateLimit.js");

const nep = nepOpenstack({ regios: ["RegionOne", "RegionTwo"], netten: [{ name: "public", extern: true, gedeeld: true }], rechtstreeks: true,
  vormen: [{ id: "v1", name: "klein", ram: 4096, vcpus: 2, disk: 40 }, { id: "v2", name: "groot", ram: 8192, vcpus: 4, disk: 80 }],
  mag: (a) => { const u = a.identity.password?.user; return u?.name === "cloud" && u.password === "goed" && u.domain.name === "Default" && a.scope.project.name === "mijn-cloud"; } });
const s3 = fakeS3();
let wolk: Awaited<ReturnType<typeof nep.alsServer>>, s3Adres = "", app: Awaited<ReturnType<typeof buildApp>>, token = "";

const inst = new Map<string, string>(), losgemaakt: string[] = [], gebeurd: string[] = []; let leider = "n-1";
const nodes: { id: string; kind: string; provider: string; region: string; size?: string; server_id: string; status: string }[] = [{ id: "n-1", kind: "data", provider: "scaleway", region: "nl-ams-1", size: "DEV1-M", server_id: "s-1", status: "ready" }];
const svc = {
  db, self: { id: "n-1" }, raft: { isLeader: () => true, status: () => ({ leaderId: leider }) }, nodes: () => nodes, policy: () => ({ placement: [] as { provider: string }[] }), event(...a: unknown[]) { gebeurd.push(a.join(" ")); },
  opslagMaten: [{ name: "scaleway-nl-ams", bytes: 12e9 }], recoveryInfo: () => ({ stores: svc.cfg.stores.map((s) => ({ name: s.name, lag: 0 })) }),
  getSetting: (k: string) => inst.get(k) ?? null, setSettingRaw: (k: string, v: string) => void inst.set(k, v),
  async applyAdminConfig() { pasToe(this.getSetting(EIGEN_INST)); },
  cfg: { cluster: "mijn-cloud", masterKey: "ab".repeat(32), domain: "eigen.test", dns: [], providers: {} as Record<string, Record<string, string>>, stores: [{ name: "scaleway-nl-ams", type: "fs", purpose: "replica" }] as { name: string; type: string; purpose: string; region?: string; endpoint?: string; bucket?: string; uitApp?: boolean }[] },
  async zetBeheer(w: object) { Object.assign(this.cfg, w); },
  async linkBackup(s: never) { this.cfg.stores = [...this.cfg.stores.filter((x) => x.name !== (s as { name: string }).name), s]; return { complete: false }; },
  async unlinkStore(naam: string) { losgemaakt.push(naam); this.cfg.stores = this.cfg.stores.filter((s) => s.name !== naam); return { ok: true }; },
};
const vraag = async (method: string, url: string, payload?: unknown, t = token) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: t ? { authorization: `Bearer ${t}` } : {} }); return { code: r.statusCode, tekst: r.body, json: r.json() }; };
const pad = "/api/cluster/clouds", cloud = async (id: string) => (await vraag("GET", pad)).json.clouds.find((c: { id: string }) => c.id === id);
const goed = async (method: string, url: string, body?: unknown) => { const r = await vraag(method, url, body); assert.equal(r.code, 200, `${method} ${url}: ${r.tekst}`); return r.json; };
const mis = async (method: string, url: string, body: unknown, reden: RegExp) => { const r = await vraag(method, url, body); assert.ok(r.code >= 400 && r.code < 500, `${method} ${url}: ${r.code}`); assert.match(r.json.error, reden); return r; };

before(async () => {
  lokaalVoorTests(true); wolk = await nep.alsServer();
  s3Adres = `http://127.0.0.1:${await s3.listening}`;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc as never);
});
after(async () => { pasToe(null); await app.close(); await wolk.dicht(); void s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar, en niet bij een cloud die een aanbieder beheert", async () => {
  assert.equal((await vraag("GET", `${pad}/scaleway/aanpassen`, undefined, "")).code, 401);
  svc.cfg.providers = { scaleway: { api: "https://dienst.test" } };
  await mis("PUT", `${pad}/scaleway/plek`, { soort: "servers", id: "nl-ams-1", aan: false }, /aanbieder regelt dit/);
  assert.equal((await vraag("GET", pad)).json.wijzigen, false);
  svc.cfg.providers = {};
});

test("een locatie uitzetten geldt voor iets nieuws; wat er staat houdt zijn naam", async () => {
  await goed("PUT", `${pad}/scaleway/plek`, { soort: "servers", id: "nl-ams-1", aan: false });
  const r = getAdapter("scaleway")!.servers!.regions.find((x) => x.id === "nl-ams-1")!;
  assert.deepEqual([r.uit, r.city], [true, "Amsterdam"]);
  assert.deepEqual(plekkenAan([{ provider: "scaleway", region: "nl-ams-1" }, { provider: "scaleway", region: "fr-par-1" }]), [{ provider: "scaleway", region: "fr-par-1" }]);
  assert.equal(plekkenAan([{ provider: "scaleway", region: "nl-ams-1" }]).length, 1, "zonder andere plek telt het niet: een cloud zonder reserve is erger");
  const s = await goed("GET", `${pad}/scaleway/aanpassen`), p = s.servers.plekken.find((x: { id: string }) => x.id === "nl-ams-1");
  assert.deepEqual([s.gewijzigd, p.aan, p.gebruikt, p.eigen], [true, false, true, false]);
  assert.equal((await cloud("scaleway")).aangepast, true);
  await goed("PUT", `${pad}/scaleway/plek`, { soort: "servers", id: "nl-ams-1", aan: true });
  assert.equal((await goed("GET", `${pad}/scaleway/aanpassen`)).gewijzigd, false);
  assert.deepEqual(JSON.parse(inst.get(EIGEN_INST)!), { zelf: [], aanpassing: {} }, "terug is echt terug");
});

test("eigen prijzen en een ander opslagadres, en alles in één keer terug", async () => {
  const oud = getAdapter("scaleway")!.storage!;
  await goed("PUT", `${pad}/scaleway/opslagprijs`, { prijs: 0.02 });
  await goed("PUT", `${pad}/scaleway/type`, { size: "DEV1-M", prijs: 21.504 });
  assert.equal(getAdapter("scaleway")!.storage!.pricePerGbMonth, 0.02);
  assert.equal(JSON.parse(inst.get(EIGEN_INST)!).aanpassing.scaleway.prijzen["DEV1-M"], 21.5);
  await goed("PUT", `${pad}/scaleway/plek`, { soort: "opslag", id: "nl-ams", stad: "Amsterdam", land: "NL", adres: `${s3Adres}/` });
  assert.equal(getAdapter("scaleway")!.storage!.regions.find((r) => r.id === "nl-ams")!.endpoint, s3Adres);
  const o = (await goed("GET", `${pad}/scaleway/aanpassen`)).opslag;
  assert.deepEqual([o.prijs, o.eigenPrijs], [oud.pricePerGbMonth, 0.02]);
  await goed("POST", `${pad}/scaleway/standaard`, {});
  assert.deepEqual(getAdapter("scaleway")!.storage, oud);

  await mis("PUT", `${pad}/scaleway/plek`, { soort: "opslag", id: "nieuw", stad: "Ergens", land: "NL", adres: "https://192.168.1.4" }, /niet via internet/);
  await mis("PUT", `${pad}/scaleway/plek`, { soort: "opslag", id: "nieuw", stad: "Ergens", land: "NL", adres: "https://s3.voorbeeld.nl/bucket" }, /alleen het adres/);
  await mis("PUT", `${pad}/scaleway/plek`, { soort: "opslag", id: "a b", stad: "Ergens", land: "NL", adres: s3Adres }, /naam van de locatie/);
  await mis("PUT", `${pad}/scaleway/plek`, { soort: "servers", id: "xx-nieuw", stad: "Ergens", land: "NL" }, /eerst een sleutel/);
  assert.equal((await vraag("PUT", `${pad}/scaleway/type`, { size: "DEV1-M", prijs: -1 })).code, 400);
});

const ID = "zelf-mijnwolk";
test("een eigen aanbieder: toevoegen, sleutel, locaties vinden en types met een eigen prijs", async () => {
  assert.deepEqual(await goed("POST", pad, { naam: "Mijn Wolk", land: "NL", url: "https://wolk.test", inloggen: "wachtwoord", opslag: true }), { id: ID });
  await mis("POST", pad, { naam: "mijn wolk", land: "NL", opslag: true }, /al een aanbieder/);
  await mis("POST", pad, { naam: getAdapter("hetzner")!.name, land: "NL", opslag: true }, /al een aanbieder/);
  await mis("POST", pad, { naam: "<b>x</b>", land: "NL", opslag: true }, /korte naam/);
  await mis("POST", pad, { naam: "Leeg", land: "NL", opslag: false }, /servers of opslag/);
  const c = await cloud(ID);
  assert.deepEqual([c.zelf.naam, c.kanServers, c.opslag, c.servers], ["Mijn Wolk", true, true, []]);
  assert.deepEqual((await vraag("GET", pad)).json.eigen, [{ id: ID, naam: "Mijn Wolk", land: "NL" }]);

  const velden = { authUrl: `${wolk.url}/v3`, project: "mijn-cloud", username: "cloud", password: "goed" };
  const sleutel = (v: object, password = PW) => vraag("PUT", `/api/security/clouds/${ID}`, { velden: { ...velden, ...v }, password });
  assert.equal((await sleutel({}, "fout wachtwoord")).code, 400);
  const nee = await sleutel({ password: "verkeerd-geheim" }); assert.equal(nee.code, 400); assert.doesNotMatch(nee.tekst, /verkeerd-geheim/);
  lokaalVoorTests(false); assert.match((await sleutel({ authUrl: "https://10.0.0.5/v3" })).json.error, /niet via internet/); lokaalVoorTests(true);
  assert.deepEqual(svc.cfg.providers, {});
  const ja = await sleutel({}); assert.equal(ja.code, 200, ja.tekst);
  assert.equal(svc.cfg.providers[ID].uitApp, "1"); assert.doesNotMatch((await vraag("GET", pad)).tekst, /"goed"/);

  assert.deepEqual((await goed("GET", `${pad}/${ID}/vind`)).plekken, ["RegionOne", "RegionTwo"]);
  await mis("PUT", `${pad}/${ID}/plek`, { soort: "servers", id: "Bestaatniet", stad: "Utrecht", land: "NL" }, /kent deze locatie niet/);
  await goed("PUT", `${pad}/${ID}/plek`, { soort: "servers", id: "RegionOne", stad: "Utrecht", land: "NL" });
  assert.deepEqual((await cloud(ID)).servers, ["Utrecht"]);
  assert.deepEqual((await goed("GET", `${pad}/${ID}/vind`)).plekken, ["RegionTwo"]);

  await goed("PUT", `${pad}/${ID}/type`, { size: "klein", prijs: 9.5 }); await goed("PUT", `${pad}/${ID}/type`, { size: "groot", aan: false });
  await goed("PUT", `${pad}/${ID}/type`, { size: "verborgen", ramGb: 2, cpus: 1, prijs: 4 });
  const { types } = await goed("GET", `${pad}/${ID}/types?plek=RegionOne`), van = (n: string) => types.find((t: { size: string }) => t.size === n);
  assert.deepEqual([van("klein").prijs, van("klein").eigenPrijs, van("klein").aan, van("groot").aan, van("verborgen").eigen], [null, 9.5, true, false, true]);
  const live = await getAdapter(ID)!.servers!.fetchSizes(svc.cfg.providers[ID], "RegionOne");
  assert.deepEqual(live.map((t) => [t.size, t.monthly, !!t.uit]).sort(), [["groot", null, true], ["klein", 9.5, false], ["verborgen", 4, false]]);

  const s = await getAdapter(ID)!.servers!.create(svc.cfg.providers[ID]).create({ cluster: "mijn-cloud", nodeId: "n-9", kind: "data", region: "RegionOne", size: "klein", userData: "#!/bin/bash\n" });
  assert.deepEqual([s.country, s.serverId.split("/")[0]], ["NL", "RegionOne"]);
});

test("wat in gebruik is gaat niet weg", async () => {
  nodes.push({ id: "n-9", kind: "data", provider: ID, region: "RegionOne", size: "verborgen", server_id: "RegionOne/x", status: "ready" });
  await mis("DELETE", `${pad}/${ID}/plek?soort=servers&id=RegionOne`, undefined, /gebruikt deze locatie/);
  await mis("DELETE", `${pad}/${ID}/type?size=verborgen`, undefined, /gebruikt dit servertype/);
  await mis("DELETE", `${pad}/${ID}`, undefined, /gebruikt deze aanbieder/);
  nodes.pop();
  await goed("DELETE", `${pad}/${ID}/type?size=verborgen`);
});

test("opslag koppelen: alleen als hij werkt, zichtbaar in de app, en een push van de beheerconsole laat hem staan", async () => {
  await goed("PUT", `${pad}/${ID}/plek`, { soort: "opslag", id: "eu-west-1", stad: "Utrecht", land: "NL", adres: s3Adres });
  const zet = (w: object = {}) => vraag("PUT", `/api/security/clouds/${ID}/opslag`, { plek: "eu-west-1", toegang: "SLEUTEL", geheim: "heel-geheim", password: PW, ...w });
  assert.equal((await zet({ password: "fout wachtwoord" })).code, 400); assert.equal(s3.buckets.size, 0);
  s3.st.ingetrokken.add("KAPOT");
  const kapot = await zet({ toegang: "KAPOT" }); assert.equal(kapot.code, 400); assert.match(kapot.json.error, /Er is niets gekoppeld/); assert.doesNotMatch(kapot.tekst, /heel-geheim|127\.0\.0\.1/);
  assert.equal(svc.cfg.stores.length, 1);

  const ja = await zet(); assert.equal(ja.code, 200, ja.tekst);
  const naam = `${ID}-eu-west-1-backup`, s = svc.cfg.stores[1];
  assert.deepEqual([ja.json, s.name, s.purpose, s.uitApp, s.endpoint], [{ ok: true, naam, beschermd: true }, naam, "backup", true, s3Adres]);
  assert.match(s.bucket!, /^mijn-cloud-backup-[0-9a-f]{6}$/); assert.equal(storeOfferId(naam, opslagIds()), ID);
  const c = await cloud(ID);
  assert.deepEqual([c.opslagen[0].plek, c.opslagen[0].uitApp, c.rollen], ["Utrecht", true, [{ soort: "back-up", plek: "Utrecht" }]]);
  assert.doesNotMatch(JSON.stringify(c), /heel-geheim|SLEUTEL/);
  // Een nieuwe sleutel houdt dezelfde bucket.
  await zet({ toegang: "NIEUW" }); assert.equal(svc.cfg.stores.length, 2); assert.equal(svc.cfg.stores[1].bucket, s.bucket);

  assert.deepEqual((metEigen(svc.cfg.stores as never, [{ name: "ander" }]) as { name: string }[]).map((x) => x.name), ["ander", naam]);
  assert.deepEqual(Object.keys(uitDeApp(svc.cfg.providers, { hetzner: {} }) as object), [ID, "hetzner"]);
  await mis("DELETE", `${pad}/${ID}/plek?soort=opslag&id=eu-west-1`, undefined, /gebruikt deze locatie/);
  await mis("DELETE", `/api/security/clouds/scaleway/opslag/scaleway-pl-waw`, undefined, /is er niet meer/);
  await goed("DELETE", `/api/security/clouds/${ID}/opslag/${naam}`);
  assert.deepEqual(losgemaakt, [naam]); assert.equal(s3.buckets.size, 1, "er wordt niets gewist");

  // Als werkopslag: alleen waar een goedkopere soort is, en zonder slot of versies.
  const geen = await zet({ doel: "werk" }); assert.equal(geen.code, 400); assert.match(geen.json.error, /geen goedkopere soort/);
  assert.deepEqual([(await cloud(ID)).opslagPlekken[0].zuinig, (await cloud("scaleway")).opslagPlekken.find((p: { id: string }) => p.id === "fr-par").zuinig], [false, true]);
  const werk = await vraag("PUT", "/api/security/clouds/scaleway/opslag", { plek: "fr-par", doel: "werk", adres: s3Adres, toegang: "SLEUTEL", geheim: "heel-geheim", password: PW }); assert.equal(werk.code, 200, werk.tekst);
  const w = svc.cfg.stores.find((x) => x.name === "scaleway-fr-par")!; assert.deepEqual([w.purpose, w.uitApp, s3.buckets.get(w.bucket!)!.versioning], ["replica", true, false]); assert.match(w.bucket!, /-werk-/);
  await goed("DELETE", "/api/security/clouds/scaleway/opslag/scaleway-fr-par"); svc.cfg.stores = svc.cfg.stores.filter((x) => x !== w);
});

test("maakt de aanbieder zelf sleutels, dan hoef je bij het koppelen niets in te vullen", async () => {
  const st = getAdapter("infomaniak")!.storage!, echt = st.maakSleutel, met: object[] = [], url = "/api/security/clouds/infomaniak/opslag", b = { plek: st.regions[0].id, adres: s3Adres, password: PW };
  try {
    st.maakSleutel = async (f) => { met.push(f); if (met.length === 1) throw new Error("Infomaniak: dat mag niet"); return { toegang: "VANZELF", geheim: "heel-geheim" }; };
    await mis("PUT", url, b, /Vul de toegangssleutel/); assert.equal((await cloud("infomaniak")).opslagVanzelf, false, "eerst de sleutel voor servers");
    svc.cfg.providers.infomaniak = { project: "p", username: "u", password: "w" }; assert.equal((await cloud("infomaniak")).opslagVanzelf, true);
    assert.equal((await vraag("PUT", url, { ...b, password: "fout wachtwoord" })).code, 400); assert.equal(met.length, 0, "zonder wachtwoord maken we niets");
    await mis("PUT", url, b, /niet zelf maken\. Infomaniak: dat mag niet/); assert.equal(svc.cfg.stores.some((s) => s.name.startsWith("infomaniak")), false);
    const { naam } = await goed("PUT", url, b), s = svc.cfg.stores.find((x) => x.name === naam)! as unknown as Record<string, string>;
    assert.deepEqual([s.accessKey, s.secretKey, s.endpoint, met[1]], ["VANZELF", "heel-geheim", s3Adres, svc.cfg.providers.infomaniak]);
    assert.doesNotMatch(JSON.stringify(await cloud("infomaniak")), /VANZELF|heel-geheim/);
    await goed("DELETE", `${url}/${naam}`);
  } finally { st.maakSleutel = echt; delete svc.cfg.providers.infomaniak; losgemaakt.length = 0; }
});

test("je cloud maakt de opslag zelf: de sterke sleutel wordt nergens bewaard, en wat er loopt of misging staat op het scherm", async () => {
  resetRateLimitsForTests(); const scw = fakeScaleway(); process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`; process.env.CLUSTER_FAST = "1";
  try {
    await goed("PUT", `${pad}/scaleway/plek`, { soort: "opslag", id: "fr-par", stad: "Parijs", land: "FR", adres: s3Adres });
    const url = "/api/security/clouds/scaleway/opslag/maken", b = { plek: "fr-par", doel: "werk", velden: { ...SCW }, password: PW }, maken = async () => (await vraag("GET", pad)).json.maken, klaar = () => waitFor("klaar", async () => { const m = await maken(); return !m || m.fout; }, 20_000, 50);
    const s = (await cloud("scaleway")).opslagMaken; assert.deepEqual([s.velden.map((v: { key: string }) => v.key), s.zonder, s.plekken.length], [["accessKey", "secretKey"], false, 3]);
    assert.equal((await cloud("hetzner")).opslagMaken, null); await mis("POST", "/api/security/clouds/hetzner/opslag/maken", { ...b, velden: {} }, /kan je cloud geen opslag maken/);
    const up = (await cloud("upcloud")).opslagMaken; assert.deepEqual([up.zonder, up.traag, up.plekken.map((p: { naam: string }) => p.naam)], [false, true, ["Frankfurt", "Helsinki", "Stockholm", "Kopenhagen"]]); assert.deepEqual((await cloud("upcloud")).opslagStap, { gb: 250, price: 5 });
    await mis("POST", url, { ...b, password: "fout wachtwoord" }, /wachtwoord/); await mis("POST", url, { ...b, velden: { accessKey: SCW.accessKey } }, /Vul nog in: Geheime sleutel/); await mis("POST", url, { ...b, plek: "ergens" }, /locatie/);
    assert.deepEqual([await maken(), scw.st.projecten.length], [null, 0]);

    // Het gaat mis: er staat waarom, zonder de sleutel, en je kunt het verbergen.
    scw.st.weiger = true; await goed("POST", url, b); await klaar(); let m = await maken(); assert.deepEqual([m.aanbieder, m.plek, m.doel], ["scaleway", "fr-par", "werk"]); assert.match(m.fout, /niet voor een toepassing/); await goed("DELETE", "/api/security/opslag-maken"); assert.equal(await maken(), null); scw.st.weiger = false;

    // Het lukt: gekoppeld met alleen de beperkte sleutel. Zolang het loopt kan er geen tweede bij.
    let door = () => {}; const wacht = new Promise<void>((r) => { door = r; }); s3.st.traag = () => wacht; await goed("POST", url, b); assert.equal((await maken()).fout, undefined); await mis("POST", url, b, /zet al opslag klaar/);
    s3.st.traag = () => null; door(); await klaar(); assert.equal(await maken(), null);
    const w = svc.cfg.stores.find((x) => x.name === "scaleway-fr-par")!; assert.deepEqual([w.purpose, w.uitApp], ["replica", true]); assert.match(w.bucket!, /^eigen-cloud-werk-[0-9a-f]{12}$/);
    const alles = JSON.stringify([[...inst], svc.cfg, gebeurd, (await vraag("GET", pad)).json]); assert.ok(!alles.includes(SCW.secretKey) && !alles.includes(SCW.accessKey), "de sterke sleutel staat nergens");
    await mis("POST", url, b, /al zo'n opslag/);
    // Loskoppelen en later terugkomen: dezelfde bucket, dus wat er nog staat hoeft niet opnieuw.
    await goed("DELETE", "/api/security/clouds/scaleway/opslag/scaleway-fr-par"); await goed("POST", url, b); await klaar(); assert.equal(svc.cfg.stores.find((x) => x.name === "scaleway-fr-par")!.bucket, w.bucket);

    // Viel de server die het deed weg, dan zegt je cloud dat, in plaats van eeuwig te wachten.
    inst.set("opslag_maken", JSON.stringify({ aanbieder: "scaleway", plek: "nl-ams", doel: "werk", sinds: 1, node: "n-1" })); assert.match((await maken()).fout, /begon intussen opnieuw/);
    inst.set("opslag_maken", JSON.stringify({ aanbieder: "scaleway", plek: "nl-ams", doel: "werk", sinds: 1, node: "n-2" })); assert.match((await maken()).fout, /wisselde van server/); leider = "n-2"; assert.equal((await maken()).fout, undefined, "de andere server is bezig"); leider = "n-1"; await goed("DELETE", "/api/security/opslag-maken");
  } finally { s3.st.traag = () => null; svc.cfg.stores = svc.cfg.stores.filter((x) => !x.uitApp); losgemaakt.length = 0; await goed("POST", `${pad}/scaleway/standaard`); delete process.env.EIGEN_SCW_API; delete process.env.CLUSTER_FAST; await scw.close(); }
});

test("opslag die buiten de app is gekoppeld kan ook los, met dezelfde grens", async () => {
  svc.cfg.stores.push({ name: "upcloud-kopie", type: "s3", purpose: "backup" }, { name: "scaleway-fr-par-backup", type: "s3", purpose: "backup" });
  const echt = svc.unlinkStore; svc.unlinkStore = async () => ({ ok: false }); await mis("DELETE", "/api/security/clouds/upcloud/opslag/upcloud-kopie", undefined, /niet alles staat al in je andere back-ups/); svc.unlinkStore = echt;
  await goed("DELETE", "/api/security/clouds/upcloud/opslag/upcloud-kopie"); assert.deepEqual(losgemaakt, ["upcloud-kopie"]); svc.cfg.stores.pop(); losgemaakt.length = 0;
});

test("een eigen aanbieder weghalen neemt sleutel en instellingen mee", async () => {
  await goed("PUT", `${pad}/${ID}`, { naam: "Onze Wolk", land: "BE", url: "" });
  assert.equal(getAdapter(ID)!.name, "Onze Wolk"); assert.equal((await cloud(ID)).sleutel, true);
  await goed("DELETE", `${pad}/${ID}`);
  assert.equal(getAdapter(ID), undefined); assert.deepEqual(svc.cfg.providers, {}); assert.deepEqual(JSON.parse(inst.get(EIGEN_INST)!), { zelf: [], aanpassing: {} });
});
