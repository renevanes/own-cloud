/** Het adres volgt vanzelf: een echte cloud (processen) met nagebootste deSEC en OVHcloud, en de vergelijking vóór een verhuizing. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { adresRegels, bereikbaar, STIL_MS } from "../src/cluster/adresvolgt.js";
import { adminProof, BACKUP_ROUTE } from "../src/cluster/admin.js";
import { caddyfile } from "../src/cluster/cloudinit.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";
import { api, killAll, startFirstNode, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "adresvolgt-"));
process.env.DATA_DIR = path.join(base, "console");
process.env.MAIL_DOMAINS = "mijn.voorbeeld.nl"; process.env.MAIL_FROM = "ik@mijn.voorbeeld.nl";
const OVH = { appKey: "a1".repeat(8), appSecret: "b2".repeat(16), consumerKey: "c3".repeat(16) };
const GEPLAKT = `Application Key\n${OVH.appKey}\nApplication Secret\n${OVH.appSecret}\nConsumer Key\n${OVH.consumerKey}`;

/** Alleen het DNS-deel van OVHcloud, met gecontroleerde handtekening. */
function nepOvh(zone: string, tweede = "") {
  let n = 0;
  const st = { records: [{ id: ++n, subDomain: "", fieldType: "NS", target: "dns11.ovh.net.", ttl: 3600 }] as any[], tweede: [] as any[] };
  const server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => { raw += d; }); req.on("end", () => {
      const u = new URL(req.url!, "http://x"), h = req.headers, ander = !!tweede && u.pathname.startsWith(`/domain/zone/${tweede}`), z = `/domain/zone/${ander ? tweede : zone}`, lijst = ander ? st.tweede : st.records;
      const uit = (s: number, j: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (u.pathname === "/auth/time") return uit(200, Math.floor(Date.now() / 1000));
      const goed = "$1$" + crypto.createHash("sha1").update([OVH.appSecret, OVH.consumerKey, req.method, `http://${h.host}${req.url}`, raw, h["x-ovh-timestamp"]].join("+")).digest("hex");
      if (h["x-ovh-signature"] !== goed || h["x-ovh-application"] !== OVH.appKey) return uit(403, {});
      const id = Number(/\/record\/(\d+)$/.exec(u.pathname)?.[1]);
      if (u.pathname === z) return uit(200, { nameServers: ["dns11.ovh.net", "ns11.ovh.net"] });
      if (id) { const r = lijst.find((x) => x.id === id); if (req.method === "DELETE") lijst.splice(lijst.indexOf(r), 1); return uit(r ? 200 : 404, r ?? {}); }
      if (u.pathname === `${z}/record` && req.method === "GET") return uit(200, lijst.filter((r) => r.fieldType === u.searchParams.get("fieldType") && [null, r.subDomain].includes(u.searchParams.get("subDomain"))).map((r) => r.id));
      if (u.pathname === `${z}/record`) { const r = { id: ++n, ...JSON.parse(raw) }; lijst.push(r); return uit(200, r); }
      uit(u.pathname === `${z}/refresh` ? 200 : 404, null);
    });
  });
  const url = new Promise<string>((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(server.address() as { port: number }).port}`)));
  return { st, url, close: () => server.close() };
}

test("wie stil is gaat uit de DNS, behalve vlak na een wissel van hoofdcloud", () => {
  const nu = 1_000_000, nodes = [{ id: "ik" }, { id: "bij" }, { id: "weg" }], contact = (id: string) => (id === "bij" ? nu - 2000 : nu - STIL_MS - 1);
  assert.deepEqual(bereikbaar(nodes, "ik", nu - STIL_MS * 2, contact, nu).map((n) => n.id), ["ik", "bij"]);
  assert.equal(bereikbaar(nodes, "ik", nu - 1000, contact, nu).length, 3);
  assert.deepEqual([...new Set(adresRegels({ ips4: ["1.2.3.4"], ips6: [] }).map((r) => r.type))], ["A", "AAAA"]);
});

test("alleen adressen: geen certificaat via DNS en geen mailregels in Gezondheid", async () => {
  const dns = [{ type: "desec", name: "d", token: "t", zone: "mijn.voorbeeld.nl", alleenAdressen: true }];
  assert.doesNotMatch(caddyfile({ domain: "mijn.voorbeeld.nl", dns } as never)!, /dns desec/);
  const { net, runChecks } = await import("../src/health.js");
  for (const k of ["resolveMx", "resolve4", "resolveTxt", "reverse"]) (net.resolver as any)[k] = async () => [];
  net.tlsDaysLeft = async () => 60;
  const cluster = (dnsMail: boolean) => ({ ips4: ["192.0.2.1"], ips6: [], dnsAutomatic: true, dnsMail, stores: [], unreachable: [], costs: [], firewall: [], snapshotAgeH: 1, snapshotEveryH: 24, drillEveryDays: 30, lastDrill: null, update: {} }) as never;
  const stand = async (dnsMail: boolean) => Object.fromEntries((await runChecks(cluster(dnsMail))).map((c) => [c.id, c]));
  const zonder = await stand(false), met = await stand(true);
  assert.equal(zonder["dns.a.cloud"].fix?.action, "dns:publish", "adressen zet de cloud zelf goed");
  assert.deepEqual([zonder["dns.mx"].status, zonder["dns.dkim"].status], ["skip", "skip"]);
  assert.equal(met["dns.mx"].fix?.action, "dns:publish");
});

test("adres-volgt: de cloud zet zelf zijn adressen bij beide aanbieders, en niets anders", { skip: process.env.SKIP_CLUSTER === "1", timeout: 180_000 }, async (t) => {
  const up = fakeUpstream(), ovh = nepOvh("test.nl", "adressen.nl");
  process.env.EIGEN_DESEC_URL = `http://127.0.0.1:${await up.listening}/desec`; process.env.EIGEN_OVH_API = await ovh.url;
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] });
  t.after(async () => { killAll(h); ovh.close(); await up.close(); delete process.env.EIGEN_DESEC_URL; delete process.env.EIGEN_OVH_API; });
  const { laatAdresVolgen } = await import("../src/console/adresvolgt.js");
  const url = `http://127.0.0.1:${h.first.http}`, masterKey = h.cfg.masterKey!, vraag = (body: unknown) => api(url, BACKUP_ROUTE, { method: "POST", body });
  await waitFor("leider", async () => (await vraag({ hoofd: {}, proof: adminProof(masterKey, { hoofd: {} }) }).catch(() => null))?.status === 200, 60_000);
  const fout = [{ type: "desec", name: "d", token: "x", zone: "ander.nl", alleenAdressen: true }];
  assert.equal((await vraag({ dns: fout, proof: adminProof("00".repeat(32), { dns: fout }) })).status, 403, "alleen met de hoofdsleutel");
  assert.equal((await vraag({ dns: fout, proof: adminProof(masterKey, { dns: fout }) })).json.ok, false, "alleen het domein van de cloud zelf");

  const zone = () => up.st.desec.zones.get("test.nl")!, regels: string[] = [];
  const c = { cluster: "test", domain: "test.nl", masterKey, dns: [], providers: {}, policy: h.cfg.policy, stores: h.cfg.stores } as any;
  const doe = () => laatAdresVolgen({
    c, masterKey, sleutels: { desec: "desec-dienst", ovh: GEPLAKT }, vraag, log: (s) => regels.push(s), wachtMs: 200, maxWachtMs: 20_000,
    dns: async (ns, naam, type) => ns.includes("desec") ? zone().rrsets.get(`${naam.split(".")[0]}/${type}`)?.records ?? [] : ovh.st.records.filter((r) => r.fieldType === type && `${r.subDomain}.test.nl` === naam).map((r) => r.target),
  });
  await doe();
  assert.deepEqual([...zone().rrsets.keys()].sort(), ["/NS", "_dmarc/TXT", "cloud/A", "mail/A"], "geen MX, SPF of DKIM");
  assert.deepEqual(ovh.st.records.map((r) => `${r.subDomain}/${r.fieldType}`).sort(), ["/NS", "/NS", "/NS", "_dmarc/TXT", "cloud/A", "mail/A"]);
  assert.deepEqual(zone().rrsets.get("cloud/A").records, ["127.0.0.1"]);
  const sleutel = up.st.desec.tokens.get(c.dns[0].token)!;
  assert.deepEqual([sleutel.perm_manage_tokens, sleutel.policies.filter((p) => p.perm_write).map((p) => `${p.domain}/${p.subname}/${p.type}`).sort()], [false, ["test.nl/cloud/A", "test.nl/cloud/AAAA", "test.nl/mail/A", "test.nl/mail/AAAA"]]);
  assert.ok(!regels.some((r) => r.includes(c.dns[0].token) || r.includes("127.0.0.1")), "het logboek is openbaar");

  const aantal = up.st.desec.tokens.size;
  await doe();
  assert.equal(up.st.desec.tokens.size, aantal, "nog eens maakt geen nieuwe sleutel");

  // Eén naam in een apart domein: het domein van de cloud verwijst daarheen en wordt zelf niet meer bijgehouden.
  const apart = () => up.st.desec.zones.get("adressen.nl")!, eigen = JSON.stringify([...zone().rrsets]);
  await laatAdresVolgen({
    c, masterKey, adres: "Jansen.adressen.nl", sleutels: { desec: "desec-dienst", ovh: GEPLAKT }, vraag, log: (s) => regels.push(s), wachtMs: 200, maxWachtMs: 20_000,
    dns: async (ns, naam, type) => ns.includes("desec") ? apart().rrsets.get(`${naam.split(".")[0]}/${type}`)?.records ?? [] : ovh.st.tweede.filter((r) => r.fieldType === type && `${r.subDomain}.adressen.nl` === naam).map((r) => r.target),
  });
  assert.deepEqual([...apart().rrsets.keys()].sort(), ["/NS", "_dmarc/TXT", "jansen/A"]);
  assert.deepEqual(ovh.st.tweede.filter((r) => r.fieldType === "A").map((r) => [r.subDomain, r.target]), [["jansen", "127.0.0.1"]]);
  assert.equal(JSON.stringify([...zone().rrsets]), eigen, "het domein van de cloud blijft zoals het was");
  assert.deepEqual(up.st.desec.tokens.get(c.dns[0].token)!.policies.filter((p) => p.perm_write).map((p) => `${p.domain}/${p.subname}/${p.type}`).sort(), ["adressen.nl/jansen/A", "adressen.nl/jansen/AAAA"]);
  assert.ok(!regels.some((r) => /adressen\.nl|jansen/i.test(r)), "het logboek is openbaar");
});

test("dns-vergelijken: pas goed als elke regel overal gelijk is", async (t) => {
  const up = fakeUpstream();
  process.env.EIGEN_DESEC_URL = `http://127.0.0.1:${await up.listening}/desec`;
  t.after(async () => { await up.close(); delete process.env.EIGEN_DESEC_URL; });
  const { ovhSleutels, splitsAdres, vergelijkDns } = await import("../src/console/adresvolgt.js");
  assert.deepEqual(ovhSleutels(GEPLAKT), OVH);
  assert.throws(() => ovhSleutels("alleen dit"), /drie sleutels/);
  assert.deepEqual([splitsAdres(undefined, "mijn.voorbeeld.nl"), splitsAdres("jansen.adressen.nl", "mijn.voorbeeld.nl")], [{ zone: "mijn.voorbeeld.nl" }, { naam: "jansen", zone: "adressen.nl" }]);
  for (const fout of ["adressen", "adressen.nl", "cloud.mijn.voorbeeld.nl", "a b.nl"]) assert.throws(() => splitsAdres(fout, "mijn.voorbeeld.nl"), /ander domein/);

  const NS = ["ns1.desec.io.", "ns2.desec.org.", "dns11.ovh.net."];
  const rr = (subname: string, type: string, ...records: string[]) => [`${subname}/${type}`, { subname, type, ttl: 3600, records }] as const;
  up.st.desec.zones.set("voorbeeld.nl", { name: "voorbeeld.nl", keys: [], rrsets: new Map<string, any>([rr("", "NS", ...NS), rr("mijn", "NS", ...NS), rr("", "MX", "1 mx.elders.nl."), rr("nas", "A", "192.0.2.7"), rr("*", "A", "192.0.2.1")]) });
  const kaal = NS.map((n) => n.slice(0, -1)).sort();
  /** Eén nameserver, met de regels die hij kent. */
  const kent = (extra: Record<string, string[]> = {}): Record<string, string[]> => ({ "voorbeeld.nl/MX": ["1 mx"], "nas.voorbeeld.nl/A": ["192.0.2.7"], "mijn.voorbeeld.nl/NS": kaal, ...extra });
  const doe = async (oud: Record<string, string[]>, nieuw = kent()) => {
    const regels: string[] = [];
    const goed = await vergelijkDns({ domein: "mijn.voorbeeld.nl", sleutels: { desec: "desec-dienst", ovh: "" }, log: (s) => regels.push(s), oudeNs: async () => ["ns.oud.nl"],
      dns: async (ns, naam, type) => { const k = ns === "ns.oud.nl" ? oud : nieuw; return k[`${naam}/${type}`] ?? (type === "A" && !Object.keys(k).some((x) => x.startsWith(`${naam}/`)) ? ["192.0.2.1"] : []); } });
    return { goed, tekst: regels.join("\n") };
  };
  const gelijk = await doe(kent());
  assert.equal(gelijk.goed, true); assert.match(gelijk.tekst, /Alle 3 regels zijn gelijk/);
  const vergeten = await doe(kent({ "_dmarc.voorbeeld.nl/TXT": ["v=DMARC1"] }));
  assert.equal(vergeten.goed, false, "een regel die in de kopie ontbreekt valt op");
  assert.match(vergeten.tekst, /TXT-regel/); assert.doesNotMatch(vergeten.tekst, /voorbeeld\.nl|192\.0/, "geen namen in het openbare logboek");
  assert.equal((await doe(kent(), kent({ "voorbeeld.nl/MX": ["5 mx"] }))).goed, false);
  assert.equal((await doe(kent(), kent({ "mijn.voorbeeld.nl/NS": [] }))).goed, false, "het losse stukje hoort er al te staan");
});
