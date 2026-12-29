/** Een server bij Hetzner uit- en aanzetten: netjes afsluiten, en hard als dat niet lukt. */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { fakeServers } from "./helpers/fake-servers.js";

test("Hetzner: uit en weer aan", async (t) => {
  const f = fakeServers("hz-tok"), { HetznerProvider } = await import("../src/cluster/adapters/hetzner.js"); t.after(() => f.close());
  const p = new HetznerProvider({ token: "hz-tok", api: `http://127.0.0.1:${await f.listening}/hz` } as never), { serverId } = await p.create({ cluster: "x", nodeId: "n-1", kind: "data", region: "fsn1", size: "cx23", userData: "#!/bin/bash" });
  // De wachttijd tussen twee keer kijken telt hier niet.
  const wacht = setTimeout; mock.method(globalThis, "setTimeout", ((fn: () => void, ms?: number, ...a: unknown[]) => wacht(fn, ms === 3000 ? 1 : ms, ...a)) as never); t.after(() => mock.restoreAll());
  const s = f.hz.get(serverId) as any, acties = () => f.calls.filter((c) => c.path.includes("/actions/")).map((c) => c.path.split("/").at(-1)); s.status = "running";
  await p.power(serverId, false); assert.equal(s.status, "off"); await p.power(serverId, false); assert.deepEqual(acties(), ["shutdown"], "staat hij al uit, dan gebeurt er niets"); await p.power(serverId, true); assert.equal(s.status, "running"); assert.deepEqual(acties(), ["shutdown", "poweron"]);
  s.hangt = true; await p.power(serverId, false); assert.equal(s.status, "off"); assert.deepEqual(acties().slice(2), ["shutdown", "shutdown", "poweroff"], "reageert hij niet, dan hard");
});
