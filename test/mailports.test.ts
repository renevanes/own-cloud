/** Poort 993/465 op oudere servers (src/cluster/mailports.ts): proberen, twee keer geen antwoord = dicht. */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { probePort, isPublicIpv4, pollMailPorts, mailPorts, type PortState } from "../src/cluster/mailports.js";

test("mailpoorten: proberen en onthouden", async () => {
  // Echte poging: iets luistert = open; niets luistert (geweigerd) = de firewall laat hem wel door.
  const srv = net.createServer((s) => s.end());
  const port = await new Promise<number>((r) => srv.listen(0, "127.0.0.1", () => r((srv.address() as net.AddressInfo).port)));
  assert.equal(await probePort("127.0.0.1", port), "open");
  await new Promise<void>((r) => srv.close(() => r()));
  assert.equal(await probePort("127.0.0.1", port), "open", "geweigerd telt als open");

  assert.equal(isPublicIpv4("51.15.1.2"), true);
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "100.64.0.1", "", null, "2001:db8::1"]) assert.equal(isPublicIpv4(ip as string), false, String(ip));

  // Een nep-cluster: de leider (n1), twee andere dataservers en een witness.
  const settings = new Map<string, string>();
  const nodes = [
    { id: "n1", kind: "data", status: "ready", ipv4: "51.15.0.1" },
    { id: "n2", kind: "data", status: "ready", ipv4: "51.15.0.2" },
    { id: "n3", kind: "data", status: "ready", ipv4: "51.15.0.3" },
  ];
  const svc: any = {
    self: { id: "n1" },
    nodes: () => nodes,
    getSetting: (k: string) => settings.get(k),
    db: { prepare: () => ({ run: (v: string) => settings.set("mail_ports", v) }) },
  };
  const asked: string[] = [];
  const probe = async (host: string): Promise<PortState> => { asked.push(host); return host.endsWith(".2") ? "dicht" : "open"; };
  let r = await pollMailPorts(svc, probe);
  assert.deepEqual(asked, ["51.15.0.2", "51.15.0.3"], "niet zichzelf");
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.state])), { n2: "twijfel", n3: "open" }, "één keer geen antwoord: nog twijfel");
  r = await pollMailPorts(svc, probe);
  assert.equal(r.n2.state, "dicht");
  assert.equal(mailPorts(svc).n2.state, "dicht", "bewaard voor het beheer");
  // Na een wissel van leider blijft wat de vorige leider zag staan voor zichzelf.
  svc.self = { id: "n2" };
  r = await pollMailPorts(svc, async () => "open");
  assert.equal(r.n2.state, "dicht");
  assert.equal(r.n1.state, "open");
});
