/** De firewall van UpCloud vóór de servers (src/cluster/firewall.ts en adapters/upcloud.ts), tegen een nep-UpCloud. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { firewallRound, firewalls } from "../src/cluster/firewall.js";
import { UpCloudProvider, upcFirewallRules } from "../src/cluster/adapters/upcloud.js";
import { fakeServers } from "./helpers/fake-servers.js";

const maak = { cluster: "c", nodeId: "n-1", kind: "data" as const, region: "nl-ams1", size: "1xCPU-1GB", userData: "#!/bin/bash" };

test("regels: web, mail en cluster open, SSH niet, en als laatste alles dicht", () => {
  const r = upcFirewallRules([443, 80, 80]);
  const tcp = (family: string) => r.filter((x) => x.protocol === "tcp" && x.family === family).map((x) => x.destination_port_start);
  assert.deepEqual([tcp("IPv4"), tcp("IPv6")], [["80", "443"], ["80", "443"]]);
  assert.deepEqual(r.at(-1), { direction: "in", action: "drop", position: String(r.length) });
  assert.deepEqual(r.map((x) => x.position), r.map((_, i) => String(i + 1)));
  // Zonder deze regels vindt de server geen namen meer, of raakt hij zijn adres kwijt.
  for (const [family, van] of [["IPv4", "53"], ["IPv6", "53"], ["IPv4", "123"], ["IPv4", "67"], ["IPv6", "547"]])
    assert.ok(r.some((x) => x.family === family && x.protocol === "udp" && x.source_port_start === van && x.action === "accept"), `${family} udp van ${van}`);
  assert.equal(r.filter((x) => x.protocol === "icmp").length, 2);
});

test("de leider zet de firewall dicht, één keer, en laat hem met rust als hij met opzet open staat", async (t) => {
  const opties = { proefaccount: false };
  const upc = fakeServers("tok", opties);
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  t.after(async () => { await upc.close(); delete process.env.EIGEN_UPCLOUD_API; });
  const p = new UpCloudProvider({ token: "tok" });
  const info = await p.create(maak);
  const server = upc.upc.get(info.serverId);
  assert.equal(server.storage_devices.storage_device[0].encrypted, "yes");

  let opgeslagen = "", schrijft = 0;
  const nodes = [{ id: "n-1", kind: "data", provider: "upcloud", server_id: info.serverId }, { id: "n-2", kind: "data", provider: "manual", server_id: null }];
  const svc = {
    cfg: { clusterPort: 7946, providers: { upcloud: { token: "tok" } } }, nodes: () => nodes, provider: () => p, getSetting: () => opgeslagen, raft: { isLeader: () => true },
    db: { prepare: () => ({ run: (v: string) => { opgeslagen = v; schrijft++; } }) },
  } as any;
  const uur = 3600e3, puts = () => upc.calls.filter((c) => c.method === "PUT" && c.path.includes("firewall_rule")).length - 1; // de geweigerde tijdens de proef telt niet

  opties.proefaccount = true;
  await firewallRound(svc, 0);
  assert.equal(firewalls(svc)["n-1"].state, "proef", "bij een proefaccount zit de firewall op slot");
  opties.proefaccount = false;
  await firewallRound(svc, uur / 2);
  assert.equal(firewalls(svc)["n-1"].state, "proef", "pas na een uur opnieuw");
  await firewallRound(svc, uur);
  assert.equal(firewalls(svc)["n-1"].state, "dicht");
  assert.equal(server.firewall, "on");
  assert.deepEqual(server.regels.filter((r: any) => r.protocol === "tcp" && r.family === "IPv4").map((r: any) => r.destination_port_start), ["25", "80", "443", "465", "993", "7946"]);
  assert.equal(puts(), 1);
  await firewallRound(svc, 2 * uur); await firewallRound(svc, 8 * uur);
  assert.equal(puts(), 1, "zelfde regels: niets te doen");
  assert.equal(schrijft, 2, "en niets op te slaan");

  // Iemand haalt de regels weg: de cloud herstelt ze.
  server.regels = [];
  await firewallRound(svc, 15 * uur);
  assert.equal(puts(), 2);
  assert.deepEqual(await p.firewallState(info.serverId), { on: true, rules: server.regels.length, blocks: true });

  await p.openFirewall(info.serverId, true);
  await firewallRound(svc, 22 * uur);
  assert.deepEqual([firewalls(svc)["n-1"].state, server.firewall], ["open", "off"]);
  await p.openFirewall(info.serverId, false);
  await firewallRound(svc, 29 * uur);
  assert.deepEqual([firewalls(svc)["n-1"].state, server.firewall], ["dicht", "on"]);
  assert.ok(server.labels.label.some((l: any) => l.key === "cluster"), "de andere labels blijven");
  assert.equal(new UpCloudProvider({ token: "x", api: "https://dienst" }).protect, undefined, "niet via de serverproxy van een Dienst");
});
