/** De cloud stuurt alleen wat er in de DNS verandert, en geeft het niet op als er iets misgaat (src/cluster/dnsgezet.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { config } from "../src/config.js";
import type { DnsProvider, DnsRegel } from "../src/cluster/adapters/types.js";
import { DnsGezet } from "../src/cluster/dnsgezet.js";
import { syncDns } from "../src/cluster/service/dns.js";
import type { ClusterService } from "../src/cluster/service.js";

const DAG = 86400_000, r = (sub: string, waarde: string): DnsRegel => ({ sub, type: "A", values: [waarde], ttl: 60 });
function nep() {
  const st = { lijsten: [] as string[][], fout: null as null | ((l: DnsRegel[]) => unknown) };
  const doe = async (l: DnsRegel[]) => { st.lijsten.push(l.map((x) => `${x.sub}=${x.values}`)); const e = st.fout?.(l); if (e) throw e; };
  return { st, d: { name: "nep", setAll: doe, setRecords: (sub, type, values, ttl) => doe([{ sub, type, values, ttl }]) } as DnsProvider };
}

test("alleen wat anders is gaat weg, en één keer per dag alles", async () => {
  const g = new DnsGezet(), { st, d } = nep(), t0 = 1e12, zet = (l: DnsRegel[], nu: number, alles = false) => g.bijAanbieder(d, "a", alles, nu).setAll(l);
  await zet([r("cloud", "1"), r("mail", "1")], t0); await zet([r("mail", "1"), r("cloud", "1")], t0 + 600_000);
  await zet([r("cloud", "2"), r("mail", "1")], t0 + 2 * 600_000);
  assert.deepEqual(st.lijsten, [["cloud=1", "mail=1"], ["cloud=2"]]);
  await zet([r("cloud", "2"), r("mail", "1")], t0 + DAG); assert.deepEqual(st.lijsten.at(-1), ["mail=1"], "cloud is nog geen dag oud");
  await zet([r("cloud", "2"), r("mail", "1")], t0 + DAG, true); assert.equal(st.lijsten.at(-1)!.length, 2, "op verzoek alles");
  assert.ok(!g.magAllesWeer(t0 + DAG + 3600_000)); assert.ok(g.magAllesWeer(t0 + DAG + 7 * 3600_000));
  await g.bijAanbieder(d, "b", false, t0 + DAG).setAll([r("mail", "1")]); assert.deepEqual(st.lijsten.at(-1), ["mail=1"], "een andere koppeling weet van niets");
  const n = st.lijsten.length; g.leiderSinds(5); await zet([r("cloud", "2")], t0 + DAG); assert.equal(st.lijsten.length, n + 1, "na een wissel van hoofdserver opnieuw");
  g.leiderSinds(5); await zet([r("cloud", "2")], t0 + DAG); assert.equal(st.lijsten.length, n + 1);
});

test("gaat het mis, dan gaat het de volgende keer weer mee; één verkeerde regel houdt de rest niet tegen", async () => {
  const g = new DnsGezet(), { st, d } = nep(), zet = (...l: DnsRegel[]) => g.bijAanbieder(d, "a").setAll(l);
  st.fout = () => new Error("geen antwoord"); await assert.rejects(zet(r("cloud", "1"), r("mail", "1")));
  st.fout = null; await zet(r("cloud", "1"), r("mail", "1")); assert.equal(st.lijsten.length, 2);
  st.lijsten.length = 0; st.fout = (l) => (l.some((x) => x.sub === "fout") ? Object.assign(new Error("ongeldig"), { status: 400 }) : null);
  await assert.rejects(zet(r("cloud", "2"), r("fout", "x"), r("mail", "2")), /ongeldig/);
  assert.deepEqual(st.lijsten.slice(1), [["cloud=2"], ["fout=x"], ["mail=2"]]);
  st.lijsten.length = 0; await assert.rejects(zet(r("cloud", "2"), r("fout", "x"), r("mail", "2"))); assert.deepEqual(st.lijsten, [["fout=x"]]);
});

test("na een fout steeds iets langer wachten, en zo lang als de aanbieder vraagt", () => {
  const g = new DnsGezet(), w = (mis: number, e?: unknown) => { g.mis = mis; return g.wacht(e) / 60_000; };
  assert.deepEqual([w(1), w(2), w(3), w(20)], [1, 2, 4, 32]); assert.equal(w(1, { wachtMs: 3600_000 }), 60); assert.equal(w(1, { wachtMs: 9 * DAG }), 360);
});

test("weigert de ene DNS-aanbieder, dan krijgt de andere een nieuw adres toch meteen", async (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "dnsgezet-")), goed = path.join(map, "goed.json"), was = config.mailFrom;
  config.mailFrom = "ik@vanes.test"; t.after(() => { config.mailFrom = was; fs.rmSync(map, { recursive: true, force: true }); });
  const st = { ips4: ["192.0.2.1"], regels: [] as string[] }, gezien = new Set<string>();
  const cluster = { cfg: { dns: [{ name: "stuk", type: "file", file: path.join(map, "weg", "x.json"), alleenAdressen: true }, { name: "goed", type: "file", file: goed, alleenAdressen: true }] }, dnsAdressen: () => ({ ips4: st.ips4, ips6: [] }), dnsGezet: new DnsGezet(), dnsDirty: true, dnsNa: 0, dnsStand: "",
    raft: { status: () => ({ leaderSince: 1 }) }, due: (k: string) => !gezien.has(k) && !!gezien.add(k), event: (_s: string, m: string) => { st.regels.push(m); } } as unknown as ClusterService;
  const adres = () => JSON.parse(fs.readFileSync(goed, "utf8"))["cloud/A"].values;
  await syncDns(cluster); assert.deepEqual(adres(), ["192.0.2.1"]); assert.ok(cluster.dnsDirty && cluster.dnsNa > Date.now());
  st.ips4 = ["192.0.2.2"]; await syncDns(cluster); assert.deepEqual(adres(), ["192.0.2.2"]);
  assert.equal(st.regels.length, 1, "niet bij elke poging een regel in het logboek");
});

test("twee rondes tegelijk zetten een adres niet dubbel", async (t) => {
  const was = config.mailFrom; config.mailFrom = "ik@voorbeeld.test"; t.after(() => { config.mailFrom = was; });
  // Zoals OVHcloud: eerst kijken wat er staat, dan pas de regel erbij; elk antwoord duurt even.
  const bij: { id: number; subDomain: string; fieldType: string; target: string; ttl: number }[] = [];
  const server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => { raw += d; }); req.on("end", () => setTimeout(() => {
      const u = new URL(req.url!, "http://x"), id = Number(/\/record\/(\d+)$/.exec(u.pathname)?.[1]), uit = (j: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (u.pathname === "/auth/time") return uit(Math.floor(Date.now() / 1000));
      if (id) return uit(bij.find((r) => r.id === id));
      if (u.pathname.endsWith("/refresh")) return uit(null);
      if (req.method === "POST") { const r = { id: bij.length + 1, ...JSON.parse(raw) }; bij.push(r); return uit(r); }
      uit(bij.filter((r) => r.fieldType === u.searchParams.get("fieldType") && r.subDomain === u.searchParams.get("subDomain")).map((r) => r.id));
    }, 10));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const oud = process.env.EIGEN_OVH_API; process.env.EIGEN_OVH_API = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  t.after(() => { server.close(); if (oud === undefined) delete process.env.EIGEN_OVH_API; else process.env.EIGEN_OVH_API = oud; });
  const cluster = { cfg: { dns: [{ name: "ovh", type: "ovh", fields: { appKey: "a", appSecret: "b", consumerKey: "c" }, zone: "voorbeeld.test", alleenAdressen: true }] }, dnsAdressen: () => ({ ips4: ["192.0.2.1"], ips6: [] }), dnsGezet: new DnsGezet(), dnsDirty: true, dnsNa: 0,
    raft: { status: () => ({ leaderSince: 1 }) }, due: () => true, event: () => {} } as unknown as ClusterService;
  await Promise.all([syncDns(cluster), syncDns(cluster, true), syncDns(cluster)]);
  assert.deepEqual(bij.filter((r) => r.fieldType === "A").map((r) => `${r.subDomain}=${r.target}`).sort(), ["cloud=192.0.2.1", "mail=192.0.2.1"]);
  assert.ok(!cluster.dnsDirty);
});
