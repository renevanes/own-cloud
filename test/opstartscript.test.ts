import { test } from "node:test";
import assert from "node:assert/strict";
import { dienstUserData, userData } from "../src/cluster/cloudinit.js";

test("opstartscript: het verlopen root-wachtwoord van Hetzner gaat weg vóórdat apt iets installeert", () => {
  const c = { cluster: "c", domain: "vanes.nl", clusterPort: 7946, image: { ref: "ghcr.io/x/app:1" } } as never;
  const dienst = dienstUserData({ host: "dienst.vanes.nl", email: "a@vanes.nl", appRef: "ghcr.io/x/app:1", caddyRef: "ghcr.io/x/caddy:1", env: [] } as never);
  for (const s of [userData(c, { nodeId: "n-1", kind: "witness", bootstrapUrl: "u", joinToken: "t" }), userData(c, { nodeId: "n-2", kind: "data", bootstrapUrl: "u", joinToken: "t" }), dienst]) {
    const weg = s.indexOf(`chage -d "$(date +%F)" root`);
    assert.ok(weg > 0 && weg < s.indexOf("apt-get install"));
  }
});
