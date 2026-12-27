/**
 * De aanbieders die er op 27-12-2026 bij kwamen, elk tegen een nagebootste API die zelf nakijkt wat de aanbieder volgens zijn documentatie eist.
 * Nooit tegen een echt account.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { adapters, getAdapter } from "../src/cluster/adapters.js";
import { ionosTiming } from "../src/cluster/adapters/ionos.js";
import { openstackTiming, vergeetSessies } from "../src/cluster/adapters/openstack.js";
import { restTiming } from "../src/cluster/adapters/rest.js";
import { schijfVan } from "../src/zekerheid/versleuteling.js";
import { CITIES } from "../web/shared/europe.js";
import { nepOpenstack } from "./helpers/nep-openstack.js";

openstackTiming.pollMs = restTiming.pollMs = ionosTiming.pollMs = 0;
const echt = globalThis.fetch;
afterEach(() => { globalThis.fetch = echt; vergeetSessies(); });
const SCRIPT = "#!/bin/bash\n# hé\neigen-slot maak\n";
const spec = (region: string, size: string, nodeId = "n-1", disk?: number) => ({ cluster: "mijn-cloud", nodeId, kind: "data" as const, region, size, disk, userData: SCRIPT });
const servers = (id: string) => getAdapter(id)!.servers!;

// ───────── OpenStack ─────────

const SLEUTEL = { appId: "id-1", appSecret: "geheim" }, metSleutel = (a: any) => a.identity.methods[0] === "application_credential" && a.identity.application_credential.id === "id-1" && a.identity.application_credential.secret === "geheim";
const WACHTWOORD = { project: "PCP-1", username: "PCU-1", password: "goed" };
const metWachtwoord = (domein: string) => (a: any) => { const u = a.identity.password?.user; return u?.name === "PCU-1" && u.password === "goed" && u.domain.name === domein && a.scope.project.name === "PCP-1" && a.scope.project.domain.name === domein; };
/** `net`: het netwerk van de aanbieder; `los`: een server krijgt er een los adres bij in plaats van een plek op dat netwerk. */
const WOLKEN: Record<string, { velden: Record<string, string>; mag: (a: any) => boolean; bij: string; net: string; los?: boolean }> = {
  cyso: { velden: SLEUTEL, mag: metSleutel, bij: "https://core.fuga.cloud:5000", net: "public", los: true },
  leafcloud: { velden: SLEUTEL, mag: metSleutel, bij: "https://create.leaf.cloud:5000", net: "external" },
  syseleven: { velden: { appId: "s11auth:p1", appSecret: "s11_orgsa_x" }, mag: (a) => a.identity.application_credential?.id === "s11auth:p1" && a.identity.application_credential.secret === "s11_orgsa_x", bij: "https://keystone.cloud.syseleven.net:5000", net: "ext-net", los: true },
  infomaniak: { velden: WACHTWOORD, mag: metWachtwoord("Default"), bij: "https://api.pub1.infomaniak.cloud", net: "ext-net1" },
  safespring: { velden: SLEUTEL, mag: metSleutel, bij: "https://v2.dashboard.sto1.safedc.net:5000", net: "public" },
  elastx: { velden: SLEUTEL, mag: metSleutel, bij: "https://ops.elastx.cloud:5000", net: "elx-public1", los: true },
  binero: { velden: WACHTWOORD, mag: metWachtwoord("default"), bij: "https://auth.binero.cloud:5000", net: "europe-se-1-net", los: true },
};

for (const [id, w] of Object.entries(WOLKEN)) test(`${id}: inloggen op het juiste adres, en een server maken, vinden en weghalen`, async () => {
  const a = getAdapter(id)!, region = a.servers!.regions[0].id;
  const nep = nepOpenstack({ regios: a.servers!.regions.map((r) => r.id), netten: [{ name: w.net, extern: true }], rechtstreeks: !w.los, mag: w.mag });
  let ingelogd = "";
  // Het inlogadres is van de aanbieder zelf; de rest van de adressen komt uit zijn lijst.
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    if (!String(u).startsWith("https://nep.test/")) { ingelogd = new URL(u).origin; u = "https://nep.test/v3/auth/tokens"; }
    return nep.alsFetch(u, init);
  }) as typeof fetch;
  assert.deepEqual(a.fields.filter((f) => !f.optional).map((f) => f.key).sort(), Object.keys(w.velden).sort());
  const p = a.servers!.create(w.velden), s = await p.create(spec(region, "Standard 4GB"));
  assert.equal(ingelogd, w.bij);
  assert.equal(s.ipv4, w.los ? "203.0.113.9" : "203.0.113.7"); assert.equal(s.country, a.servers!.regions[0].country);
  assert.match(Buffer.from(nep.regios.get(region)!.servers[0].gevraagd.user_data, "base64").toString(), /\n# eigen-slot [0-9a-f]{64}\n$/);
  assert.deepEqual((await p.list("mijn-cloud")).map((x) => x.nodeId), ["n-1"]); assert.deepEqual(await p.list("iets-anders"), []);
  await p.destroy(s.serverId); await p.destroy(s.serverId);
  assert.deepEqual(await p.list("mijn-cloud"), []);
  assert.deepEqual((await a.servers!.check!(w.velden)).map((x) => [x.id, x.ok]), [["login", true], ["servers", true], ["sizes", true], ["rights", null]]);
  vergeetSessies();
  const mis = await a.servers!.check!({ ...w.velden, appSecret: "fout", password: "fout" });
  assert.equal(mis[0].ok, false); assert.match(mis[0].detail!, /herkent deze gegevens niet/);
});

test("OpenStack met een prijslijst in euro: de prijs staat bij het servertype", async () => {
  const vormen = [["cyso", "s5.medium", 37.5], ["syseleven", "SCS-2V-4-50n", 67.16], ["safespring", "l2.c2r4.100", 42.58], ["safespring", "b2.c2r4", 41.69], ["infomaniak", "a2-ram4-disk50-perf1", null]] as [string, string, number | null][];
  for (const [id, name, prijs] of vormen) {
    const a = getAdapter(id)!, w = WOLKEN[id], nep = nepOpenstack({ regios: a.servers!.regions.map((r) => r.id), netten: [], mag: w.mag, vormen: [{ id: "1", name, ram: 4096, vcpus: 2, disk: 50 }, { id: "2", name: "onbekend", ram: 1024, vcpus: 1, disk: 0 }] });
    globalThis.fetch = ((u: string, i: RequestInit) => nep.alsFetch(u.startsWith("https://nep.test/") ? u : "https://nep.test/v3/auth/tokens", i)) as typeof fetch; vergeetSessies();
    const l = await a.servers!.fetchSizes(w.velden, a.servers!.regions[0].id);
    assert.equal(l.find((x) => x.size === name)!.monthly, prijs, `${id} ${name}`); assert.equal(l.find((x) => x.size === "onbekend")!.monthly, null);
  }
});

test("Infomaniak en Binero: je cloud maakt de sleutel voor de opslag zelf, en maar één keer", async () => {
  for (const id of ["infomaniak", "binero"]) {
    const { velden, mag, bij } = WOLKEN[id], nep = nepOpenstack({ regios: ["x"], netten: [], mag }), heen = new Set<string>();
    globalThis.fetch = ((u: string, i: RequestInit) => { const x = new URL(u); heen.add(x.origin); return nep.alsFetch(`https://nep.test${x.pathname.replace("/identity", "")}`, i); }) as typeof fetch; vergeetSessies();
    nep.stand.sleutels.push({ access: "van-iets-anders", secret: "x", tenant_id: "ander-project", user_id: "gebr" });
    const maak = getAdapter(id)!.storage!.maakSleutel!, een = await maak(velden);
    assert.match(een.toegang, /^toegang-/); assert.equal(een.geheim, "geheim"); assert.deepEqual([...heen], [bij], "alleen naar de aanbieder zelf");
    nep.stand.verlopen = true;
    assert.deepEqual(await maak(velden), een, "ook met een verlopen inlog dezelfde sleutel"); assert.equal(nep.stand.sleutels.length, 2);
    nep.stand.sleutels.length = 0; nep.stand.fout = "sleutel"; await assert.rejects(maak(velden), /not authorized/);
    await assert.rejects(maak({ ...velden, password: "fout" }), /herkent deze gegevens niet/);
  }
  assert.deepEqual(adapters().filter((a) => a.storage?.maakSleutel).map((a) => a.id).sort(), ["binero", "infomaniak"]);
});

test("Cyso: het adres uit het OpenRC-bestand mag, maar alleen als het van Cyso is", async () => {
  let heen = "";
  globalThis.fetch = (async (u: string) => { heen = u; return new Response("{}", { status: 401 }); }) as typeof fetch;
  const kijk = async (authUrl: string) => (await servers("cyso").check!({ ...SLEUTEL, authUrl }))[0];
  await kijk("https://identity.api.ams.fuga.cloud:443/v3"); assert.equal(heen, "https://identity.api.ams.fuga.cloud/v3/auth/tokens");
  heen = "";
  for (const fout of ["https://fuga.cloud.boef.nl/v3", "https://boef.nl/fuga.cloud", "https://nepfuga.cloud", "zomaar"]) { const c = await kijk(fout); assert.equal(c.ok, false); assert.match(c.detail!, /niet van Cyso/); }
  assert.equal((await kijk("http://core.fuga.cloud:5000/v3")).ok, false);
  assert.equal(heen, "", "je sleutel gaat nergens anders heen");
});

// ───────── Aanbieders met een eenvoudige API ─────────

interface Verzoek { method: string; url: URL; json: any }
/** Een nagebootste API: kijkt het token na, en geeft een antwoord van `doe` terug. */
function nepRest(basis: string, doe: (v: Verzoek) => { status?: number; json?: unknown }) {
  const vragen: Verzoek[] = [];
  globalThis.fetch = (async (u: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(u)), kop = new Headers(init.headers);
    assert.ok(url.href.startsWith(basis), url.href); assert.equal(init.redirect, "manual", "het token gaat niet mee naar een ander adres");
    if (kop.get("authorization") !== "Bearer goed") return Response.json({ message: "unauthorized" }, { status: 401 });
    if (init.body) assert.equal(kop.get("content-type"), "application/json");
    const v = { method: init.method ?? "GET", url: new URL(url.href.replace(basis, "https://nep.test")), json: init.body ? JSON.parse(String(init.body)) : null };
    vragen.push(v);
    const a = doe(v), status = a.status ?? 200;
    return status === 204 ? new Response(null, { status }) : Response.json(a.json ?? {}, { status });
  }) as typeof fetch;
  return vragen;
}
const F = { token: "goed" }, b64 = (t: string) => Buffer.from(t, "base64").toString(), weg = { status: 404, json: { message: "not found" } };

/** Wat voor alle vier hetzelfde moet gaan. `lijst`: de servers die de nagebootste aanbieder nu heeft. */
async function rondgang(id: string, region: string, size: string, lijst: { labels?: string[] }[]) {
  const p = servers(id).create(F), s = await p.create(spec(region, size));
  assert.equal(s.ipv4, "203.0.113.7"); assert.equal(s.ipv6, "2001:db8::7"); assert.equal(s.country, servers(id).regions.find((r) => r.id === region)!.country);
  await p.create(spec(region, size, "n-2"));
  assert.deepEqual((await p.list("mijn-cloud")).map((x) => x.nodeId).sort(), ["n-1", "n-2"], "alle bladzijden"); assert.deepEqual(await p.list("mijn"), []);
  await p.restart!(s.serverId); await p.restart!(s.serverId, true);
  await p.destroy(s.serverId); await p.destroy(s.serverId);
  assert.deepEqual((await p.list("mijn-cloud")).map((x) => x.nodeId), ["n-2"]); assert.equal(lijst.length, 1);
  assert.deepEqual((await servers(id).check!(F)).map((x) => [x.id, x.ok]), [["login", true], ["servers", true], ["sizes", true], ["rights", null]]);
  const mis = await servers(id).check!({ token: "fout" });
  assert.equal(mis[0].ok, false); assert.match(mis[0].detail!, /herkent dit token niet/);
}

test("cloudscale.ch", async () => {
  let l: any[] = [], n = 0;
  const vragen = nepRest("https://api.cloudscale.ch/v1", ({ method, url, json }) => {
    if (url.pathname === "/flavors") return { json: [{ slug: "flex-4-2", vcpu_count: 2, memory_gb: 4, zones: [{ slug: "rma1" }, { slug: "lpg1" }] }, { slug: "gpu1-80-20", vcpu_count: 20, memory_gb: 80, zones: [{ slug: "lpg1" }] }, { slug: "plus-8-2", vcpu_count: 2, memory_gb: 8, zones: [{ slug: "lpg1" }] }] };
    if (url.pathname === "/servers" && method === "POST") {
      if (!json.ssh_keys && !json.password) return { status: 400, json: { detail: "either ssh_keys or password" } };
      if (!json.name || !json.flavor || !json.image || json.volume_size_gb < 10) return { status: 400, json: { detail: "ongeldig" } };
      const s = { uuid: `u-${++n}`, status: "changing", tags: json.tags, interfaces: [{ type: "public", addresses: [{ version: 4, address: "203.0.113.7" }, { version: 6, address: "2001:db8::7" }] }], json }; l.push(s); return { status: 201, json: s };
    }
    if (url.pathname === "/servers") return { json: l.filter((s) => !url.searchParams.has("tag:cluster") || s.tags.cluster === url.searchParams.get("tag:cluster")) };
    const [, , id, actie] = url.pathname.split("/"), s = l.find((x) => x.uuid === id); if (!s) return weg;
    if (method === "DELETE") { l.splice(l.indexOf(s), 1); return { status: 204 }; }
    if (actie) { assert.equal(actie, "reboot"); return { status: 204 }; }
    s.status = "running"; return { json: s };
  });
  await rondgang("cloudscale", "rma1", "flex-4-2", l);
  const g = vragen.find((v) => v.method === "POST")!.json;
  assert.deepEqual([g.zone, g.image, g.volume_size_gb, g.tags], ["rma1", "ubuntu-24.04", 25, { cluster: "mijn-cloud", node: "n-1", kind: "data" }]);
  assert.match(g.user_data, /\n# eigen-slot [0-9a-f]{64}\n$/);
  assert.deepEqual((await servers("cloudscale").fetchSizes(F, "lpg1")).map((x) => [x.size, x.ramGb, x.cpus, x.monthly]), [["flex-4-2", 4, 2, null], ["plus-8-2", 8, 2, null]], "zonder videokaarten");
  l = [];
});

test("DigitalOcean", async () => {
  const l: any[] = []; let n = 100;
  const vragen = nepRest("https://api.digitalocean.com/v2", ({ method, url, json }) => {
    if (url.pathname === "/sizes") return { json: { sizes: [{ slug: "s-2vcpu-4gb", vcpus: 2, memory: 4096, disk: 80, available: true, regions: ["ams3", "fra1"] }, { slug: "s-1vcpu-1gb", vcpus: 1, memory: 1024, disk: 25, available: false, regions: ["ams3"] }, { slug: "gpu-h100x1-80gb", vcpus: 20, memory: 245760, disk: 720, available: true, regions: ["ams3"] }] } };
    if (url.pathname === "/droplets" && method === "POST") {
      if (json.tags.some((t: string) => !/^[A-Za-z0-9:_-]{1,255}$/.test(t)) || !/^[a-zA-Z0-9.-]+$/.test(json.name)) return { status: 422, json: { message: "ongeldig" } };
      const d = { id: ++n, status: "new", tags: json.tags, networks: { v4: [], v6: [] } as any }; l.push(d); return { status: 202, json: { droplet: d } };
    }
    if (url.pathname === "/droplets") { const alle = l.filter((d) => d.tags.includes(url.searchParams.get("tag_name"))), p = Number(url.searchParams.get("page") ?? 1); return { json: { droplets: alle.slice(p - 1, p), links: p < alle.length ? { pages: { next: `https://api.digitalocean.com/v2/droplets?page=${p + 1}&per_page=1` } } : {} } }; }
    const [, , id, actie] = url.pathname.split("/"), d = l.find((x) => String(x.id) === id); if (!d) return weg;
    if (method === "DELETE") { l.splice(l.indexOf(d), 1); return { status: 204 }; }
    if (actie) { d.actie = [...(d.actie ?? []), json.type]; return { status: 201, json: { action: {} } }; }
    d.status = "active"; d.networks = { v4: [{ ip_address: "10.0.0.2", type: "private" }, { ip_address: "203.0.113.7", type: "public" }], v6: [{ ip_address: "2001:db8::7", type: "public" }] }; return { json: { droplet: d } };
  });
  await rondgang("digitalocean", "ams3", "s-2vcpu-4gb", l);
  const posts = vragen.filter((v) => v.method === "POST").map((v) => v.json);
  assert.deepEqual([posts[0].image, posts[0].ipv6, posts[0].tags], ["ubuntu-24-04-x64", true, ["cluster:mijn-cloud", "node:n-1", "kind:data"]]);
  assert.match(posts[0].user_data, /# hé/); assert.match(posts[0].user_data, /\n# eigen-slot [0-9a-f]{64}\n$/);
  assert.deepEqual(posts.slice(2).map((x) => x.type), ["reboot", "power_cycle"]);
  assert.deepEqual((await servers("digitalocean").fetchSizes(F, "ams3")).map((x) => [x.size, x.label, x.monthly]), [["s-2vcpu-4gb", "2 vCPU, 4 GB", null]], "alleen wat er nu te krijgen is, zonder videokaarten");
  assert.deepEqual(await servers("digitalocean").schijf!.inbegrepen!(F, "ams3"), { "s-2vcpu-4gb": 80 });
});

test("Vultr", async () => {
  const l: any[] = []; let n = 0;
  const vragen = nepRest("https://api.vultr.com/v2", ({ method, url, json }) => {
    if (url.pathname === "/os") return { json: { os: [{ id: 2284, name: "Ubuntu 24.04 LTS x64", arch: "x64" }, { id: 1, name: "Ubuntu 22.04 LTS x64", arch: "x64" }] } };
    if (url.pathname === "/plans") return { json: { plans: [{ id: "vc2-2c-4gb", vcpu_count: 2, ram: 4096, disk: 80, locations: ["ams", "fra"] }, { id: "vcg-a16-2c-16g-2vram", vcpu_count: 2, ram: 16384, disk: 80, locations: ["ams"] }, { id: "vc2-1c-0.5gb-v6", vcpu_count: 1, ram: 512, disk: 10, locations: ["ams"] }] } };
    if (url.pathname === "/instances" && method === "POST") {
      if (json.os_id !== 2284 || !json.plan || !json.region) return { status: 400, json: { error: "ongeldig" } };
      const s = { id: `v-${++n}`, status: "pending", main_ip: "0.0.0.0", v6_main_ip: "", tags: json.tags }; l.push(s); return { status: 202, json: { instance: s } };
    }
    if (url.pathname === "/instances") { const i = Number(url.searchParams.get("cursor") ?? 0); return { json: { instances: l.slice(i, i + 1), meta: { links: { next: i + 1 < l.length ? String(i + 1) : "", prev: "" } } } }; }
    const [, , id, actie] = url.pathname.split("/"), s = l.find((x) => x.id === id); if (!s) return weg;
    if (method === "DELETE") { l.splice(l.indexOf(s), 1); return { status: 204 }; }
    if (actie) { assert.equal(actie, "reboot"); return { status: 204 }; }
    Object.assign(s, { status: "active", main_ip: "203.0.113.7", v6_main_ip: "2001:db8::7" }); return { json: { instance: s } };
  });
  await rondgang("vultr", "ams", "vc2-2c-4gb", l);
  assert.equal(b64(vragen.find((v) => v.method === "POST")!.json.user_data), SCRIPT);
  assert.deepEqual((await servers("vultr").fetchSizes(F, "ams")).map((x) => x.size), ["vc2-2c-4gb"], "zonder videokaarten en zonder servers die alleen IPv6 hebben");
});

test("Akamai (Linode)", async () => {
  const l: any[] = []; let n = 0;
  const vragen = nepRest("https://api.linode.com/v4", ({ method, url, json }) => {
    if (url.pathname === "/linode/types") return { json: { data: [{ id: "g6-standard-2", class: "standard", vcpus: 2, memory: 4096, disk: 81920 }, { id: "g2-gpu", class: "gpu", vcpus: 4, memory: 16384, disk: 1 }], page: 1, pages: 1 } };
    if (url.pathname === "/linode/instances" && method === "POST") {
      const reden = !json.type || !json.region ? "type en region" : !/^[^\\"'`]{11,128}$/.test(json.root_pass ?? "") ? "root_pass" : !/^[a-zA-Z0-9][\w.-]{1,62}[a-zA-Z0-9]$/.test(json.label) || /--|__|\.\./.test(json.label) ? "label" : json.tags.some((t: string) => t.length < 3 || t.length > 50) ? "tags" : "";
      if (reden) return { status: 400, json: { errors: [{ field: reden, reason: `${reden} is ongeldig` }] } };
      const s = { id: ++n, status: "provisioning", ipv4: ["203.0.113.7"], ipv6: "2001:DB8::7/128", tags: json.tags }; l.push(s); return { json: s };
    }
    if (url.pathname === "/linode/instances") { const p = Number(url.searchParams.get("page")); return { json: { data: l.slice(p - 1, p), page: p, pages: Math.max(1, l.length) } }; }
    const [, , , id, actie] = url.pathname.split("/"), s = l.find((x) => String(x.id) === id); if (!s) return { status: 404, json: { errors: [{ reason: "Not found" }] } };
    if (method === "DELETE") { l.splice(l.indexOf(s), 1); return { json: {} }; }
    if (actie) { assert.equal(actie, "reboot"); return { json: {} }; }
    s.status = "running"; return { json: s };
  });
  await rondgang("akamai", "nl-ams", "g6-standard-2", l);
  const g = vragen.find((v) => v.method === "POST")!.json;
  assert.equal(b64(g.metadata.user_data), SCRIPT); assert.equal(g.image, "linode/ubuntu24.04"); assert.equal(g.label, "mijn-cloud-n-1");
  assert.deepEqual(await servers("akamai").schijf!.inbegrepen!(F, "nl-ams"), { "g6-standard-2": 80 });
});

test("mislukt het starten, dan blijft er niets staan; en de reden is te lezen", async () => {
  let weggehaald = 0;
  nepRest("https://api.digitalocean.com/v2", ({ method, url }) => (method === "DELETE" ? (weggehaald++, { status: 204 }) : url.pathname === "/droplets" ? { status: 202, json: { droplet: { id: 7, status: "new", tags: [] } } } : { status: 500, json: { message: "storing" } }));
  await assert.rejects(servers("digitalocean").create(F).create(spec("ams3", "s")), /DigitalOcean: storing/); assert.equal(weggehaald, 1);
  nepRest("https://api.digitalocean.com/v2", () => ({ status: 422, json: { message: "creating this would exceed your droplet limit" } }));
  await assert.rejects(servers("digitalocean").create(F).create(spec("ams3", "s")), /zit aan zijn grens/);
  await assert.rejects(servers("vultr").create(F).create({ ...spec("ams", "s"), userData: "x".repeat(70_000) }), /te groot/);
});

// ───────── IONOS ─────────

function nepIonos() {
  const st = { dcs: [] as any[], blokken: [] as any[], fout: false }; let n = 0; const nr = () => `id-${++n}`;
  const vragen = nepRest("https://api.ionos.com/cloudapi/v6", ({ method, url, json }) => {
    const [, wat, id, deel, ding, actie] = url.pathname.split("/"), klaar = { state: "AVAILABLE" }, later = (x: any) => { const nu = structuredClone(x); x.metadata = klaar; return nu; };
    if (wat === "images") return { json: { items: [["oud", "2026-01-01"], ["nieuw", "2026-11-01"]].map(([i, createdDate]) => ({ id: i, metadata: { createdDate }, properties: { name: "ubuntu-24.04-server-cloudimg", public: true, location: "de/fra", imageType: "HDD", cloudInit: "V1", imageAliases: ["ubuntu:24.04"] } })).concat([{ id: "cd", metadata: { createdDate: "2026-12-01" }, properties: { name: "ubuntu-24.04.iso", public: true, location: "de/fra", imageType: "CDROM", cloudInit: "NONE", imageAliases: [] } }]) } };
    if (wat === "ipblocks") {
      if (method === "POST") { const b = { id: nr(), properties: { ...json.properties, ips: ["203.0.113.7"] } }; st.blokken.push(b); return { status: 202, json: b }; }
      if (method === "DELETE") { const b = st.blokken.find((x) => x.id === id); if (!b) return weg; if (st.dcs.some((d) => d.servers.some((s: any) => s.nics.some((x: any) => x.ips.includes(b.properties.ips[0]))))) return { status: 422, json: { messages: [{ message: "ip in use" }] } }; st.blokken.splice(st.blokken.indexOf(b), 1); return { status: 202 }; }
      return { json: id ? st.blokken.find((x) => x.id === id) : { items: st.blokken } };
    }
    if (method === "POST" && !id) { const d = { id: nr(), metadata: { state: "BUSY" }, properties: json.properties, lans: [] as any[], servers: [] as any[] }; st.dcs.push(d); return { status: 202, json: later(d) }; }
    if (!id) return { json: { items: st.dcs.slice(Number(url.searchParams.get("offset"))) } };
    const d = st.dcs.find((x) => x.id === id); if (!d) return { status: 404, json: { messages: [{ message: "weg" }] } };
    if (!deel) { if (method === "DELETE") { if (!d.bezig) { d.bezig = true; return { status: 423, json: { messages: [{ message: "locked" }] } }; } st.dcs.splice(st.dcs.indexOf(d), 1); return { status: 202 }; } return { json: d }; }
    if (d.metadata.state !== "AVAILABLE") return { status: 423, json: { messages: [{ message: "nog bezig" }] } };
    if (deel === "lans") { if (method === "POST") { const x = { id: String(d.lans.length + 1), metadata: { state: "BUSY" }, properties: json.properties }; d.lans.push(x); return { status: 202, json: later(x) }; } return { json: d.lans.find((x: any) => x.id === ding) }; }
    if (deel === "servers" && method === "POST" && !ding) {
      const nic = json.entities.nics.items[0].properties, vol = json.entities.volumes.items[0].properties;
      if (!d.lans.some((x: any) => x.id === String(nic.lan) && x.properties.public) || !/^[A-Za-z0-9]{8,50}$/.test(vol.imagePassword) || json.properties.ram % 1024) return { status: 422, json: { messages: [{ message: "ongeldig" }] } };
      const s = { id: nr(), metadata: { state: "BUSY" }, properties: { ...json.properties, vmState: "RUNNING" }, nics: [nic], vol }; d.servers.push(s); return { status: 202, json: st.fout ? Object.assign(structuredClone(s), (s.metadata.state = "FAILED", {})) : later(s) };
    }
    if (deel === "servers" && !ding) return { json: { items: d.servers } };
    const s = d.servers.find((x: any) => x.id === ding); if (actie) { assert.equal(actie, "reboot"); s.herstart = true; return { status: 202 }; }
    return { json: s };
  });
  return { ...st, st, vragen };
}

test("IONOS: een server in een eigen datacenter met een vast adres, en alles gaat weer weg", async () => {
  const { dcs, blokken, vragen } = nepIonos(), p = servers("ionos").create(F), s = await p.create(spec("de-fra", "vcpu-2-4", "n-1", 60));
  assert.deepEqual([s.ipv4, s.country, s.serverId], ["203.0.113.7", "DE", dcs[0].id]);
  const { vol, properties } = dcs[0].servers[0];
  assert.deepEqual([properties.type, properties.cores, properties.ram, vol.size, vol.image, b64(vol.userData)], ["VCPU", 2, 4096, 60, "nieuw", SCRIPT]); assert.equal(dcs[0].properties.location, "de/fra");
  dcs.push({ id: "ander", metadata: { state: "AVAILABLE" }, properties: { name: "winkel", description: "van iets anders" }, lans: [], servers: [] }); blokken.push({ id: "ander-blok", properties: { name: "winkel", ips: ["198.51.100.1"] } });
  assert.deepEqual(await p.list("mijn-cloud"), [{ serverId: s.serverId, nodeId: "n-1" }]); assert.deepEqual(await p.list("mijn"), []);
  await p.restart!(s.serverId); assert.equal(dcs[0].servers[0].herstart, true);
  await p.destroy(s.serverId); await p.destroy(s.serverId);
  assert.deepEqual([dcs.map((d) => d.id), blokken.map((b) => b.id)], [["ander"], ["ander-blok"]], "wat niet van je cloud is blijft staan");
  assert.ok(vragen.length); assert.deepEqual((await servers("ionos").check!(F)).map((x) => x.ok), [true, true, true, null]);
  assert.match((await servers("ionos").check!({ token: "fout" }))[0].detail!, /herkent dit token niet/);
});

test("IONOS: gaat het starten mis, dan verdwijnen ook het datacenter en het adres", async () => {
  const { st, dcs, blokken } = nepIonos(); st.fout = true;
  await assert.rejects(servers("ionos").create(F).create(spec("de-fra", "vcpu-2-4")), /kon niet starten/); assert.deepEqual([dcs.length, blokken.length], [0, 0]);
  await assert.rejects(servers("ionos").create(F).create(spec("de-fra", "zomaar")), /is er niet/); assert.equal(blokken.length, 0);
});

test("IONOS: de prijs volgt uit de prijslijst", async () => {
  const l = await servers("ionos").fetchSizes(F, "de-fra");
  assert.equal(l.find((x) => x.size === "vcpu-2-4")!.monthly, Math.round((2 * 0.012 + 4 * 0.002) * 730 * 100) / 100);
  assert.ok(l.every((x) => /^vcpu-\d+-\d+$/.test(x.size) && x.monthly! > 0)); assert.equal(await servers("ionos").fetchBij!(F, "de-fra"), 6.84);
});

// ───────── Alles samen ─────────

test("elke locatie van een aanbieder staat op de kaart, en elke opslag heeft een prijs of een uitleg", () => {
  for (const a of adapters().filter((x) => !x.testOnly && ["cyso", "leafcloud", "ionos", "syseleven", "infomaniak", "cloudscale", "safespring", "elastx", "binero", "stackit", "tcloud", "impossible", "intercolo", "storadera", "cubbit", "outscale", "clevercloud", "contabo", "digitalocean", "vultr", "akamai", "backblaze", "wasabi"].includes(x.id))) {
    for (const r of [...(a.servers?.regions ?? []), ...(a.storage?.regions ?? [])]) assert.ok(CITIES[`${a.id}/${r.id}` as keyof typeof CITIES], `${a.id}/${r.id}`);
    if (a.servers) assert.match(schijfVan(a.id, null), /^(nee|onbekend)$/, "we beloven geen versleutelde schijf");
    if (!a.storage) continue;
    const i = a.storage.priceInfo!; assert.match(i.source, /^https:\/\//); assert.ok(i.checked <= "2026-12-27");
    if (a.storage.pricePerGbMonth == null) assert.ok(i.note, `${a.id}: waarom er geen prijs is`); else assert.ok(a.storage.pricePerGbMonth > 0.004 && a.storage.pricePerGbMonth < 0.1, a.id);
  }
});
