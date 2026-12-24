import { userData } from "../src/cluster/cloudinit.js";
import { HetznerProvider } from "../src/cluster/adapters/hetzner.js";
const t0 = Date.now(), log = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${s}`);
const p = new HetznerProvider({ token: process.env.HCLOUD_TOKEN!.trim() }), C = "live-witness";
const weg = async () => { for (const s of await p.list(C)) await p.destroy(s.serverId); };
const c: any = { cluster: C, domain: "example.nl", clusterPort: 7946, image: { ref: "ghcr.io/renevanes/eigen-cloud:latest", caddyRef: "ghcr.io/renevanes/eigen-caddy:latest" } };
let script = userData(c, { nodeId: "n-proef", kind: "witness", bootstrapUrl: "https://example.nl/x", joinToken: "proef" });
script = script.replace("set -euo pipefail\n", `mkdir -p /run/proef; (cd /run/proef && nohup python3 -m http.server 8080 >/dev/null 2>&1 &)
exec > /run/proef/log 2>&1; trap 'echo EXIT=$? regel $LINENO' EXIT
set -xeuo pipefail
`).replace("ufw --force enable", "ufw allow 8080/tcp; ufw --force enable");
try {
  await weg();
  const i = await p.create({ cluster: C, nodeId: "n-proef", kind: "witness", region: "nbg1", size: "cx23", userData: script });
  log("gemaakt");
  let t = "";
  while (Date.now() - t0 < 170_000 && !/EXIT=/.test(t)) {
    await new Promise((r) => setTimeout(r, 5000));
    t = await fetch(`http://${i.ipv4}:8080/log`, { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).catch(() => t);
  }
  log(`logboek ${t.length} tekens`);
  for (const r of t.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "•").split("\n").slice(-45)) console.log(`LOG ${r.slice(0, 220)}`);
} finally { await weg(); log("weg"); }
