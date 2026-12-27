/**
 * Eén echte server aanmaken en weer weghalen bij een aanbieder — voor beheerders van deze code, niet voor gebruikers.
 * Aanvulling op scripts/live-check.ts (dat alleen leest). Kost een paar cent: het kleinste formaat, een paar minuten.
 *
 *   UPCLOUD_TOKEN=… npm run live-server -- upcloud [regio]
 *   HCLOUD_TOKEN=…  npm run live-server -- hetzner [regio]
 *   (ook elke andere aanbieder met servers; variabelen zoals in scripts/live-check.ts)
 *
 * Stappen: oude testservers (label cluster=live-test) opruimen → kleinste formaat kiezen → server maken met dezelfde
 * code als de console (adapter.create) → wachten tot hij opstart (poort 22; bij AWS, Azure, Google en alles met OpenStack staat die dicht en start
 * het opstartscript een lege webserver op poort 80) → weghalen (adapter.destroy) →
 * controleren dat hij weg is. Weghalen gebeurt altijd, ook als een stap misgaat. Geheimen worden nooit afgedrukt.
 * Draait ook als GitHub Action "Live-test bij een aanbieder" (.github/workflows/live-test.yml).
 */
import net from "node:net";
import { getAdapter } from "../src/cluster/adapters.js";
import { OpenStackProvider } from "../src/cluster/adapters/openstack.js";
import type { Provider } from "../src/cluster/adapters/types.js";
import { uitOmgeving } from "./live-inlog.js";

const env = (k: string) => process.env[k]?.trim() || "";
const fieldsFor: Record<string, () => Record<string, string> | null> = {
  upcloud: () => env("UPCLOUD_TOKEN") ? { token: env("UPCLOUD_TOKEN") } : null,
  hetzner: () => env("HCLOUD_TOKEN") ? { token: env("HCLOUD_TOKEN") } : null,
  transip: () => env("TRANSIP_USERNAME") ? { projectId: env("TRANSIP_PROJECT"), username: env("TRANSIP_USERNAME"), password: env("TRANSIP_PASSWORD") } : null,
  leaseweb: () => env("LEASEWEB_USERNAME") ? { customerId: env("LEASEWEB_CUSTOMER"), projectName: env("LEASEWEB_PROJECT"), username: env("LEASEWEB_USERNAME"), password: env("LEASEWEB_PASSWORD") } : null,
  aws: () => env("AWS_ACCESS_KEY_ID") ? { accessKey: env("AWS_ACCESS_KEY_ID"), secretKey: env("AWS_SECRET_ACCESS_KEY") } : null,
  azure: () => env("AZURE_CLIENT_ID") ? { tenantId: env("AZURE_TENANT_ID"), clientId: env("AZURE_CLIENT_ID"), clientSecret: env("AZURE_CLIENT_SECRET"), subscriptionId: env("AZURE_SUBSCRIPTION_ID") } : null,
  google: () => env("GOOGLE_SERVICE_ACCOUNT") ? { serviceAccount: env("GOOGLE_SERVICE_ACCOUNT") } : null,
};
const CLUSTER = "live-test";
const t0 = Date.now();
const log = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const id = process.argv[2] ?? "upcloud";
const fields = fieldsFor[id] ? fieldsFor[id]() : uitOmgeving(id);
const adapter = getAdapter(id);
if (!adapter?.servers || !fields) {
  console.log(`${id}: onbekend of geen sleutel gezet (zie bovenaan scripts/live-server.ts)`);
  process.exit(2);
}
const region = process.argv[3] || adapter.servers.regions[0].id;

/** Welke poort laat zien dat de server draait. */
const PORT = ["aws", "azure", "google"].includes(id) || adapter.servers.create(fields) instanceof OpenStackProvider ? 80 : 22;
const SCRIPT = PORT === 80 ? "systemd-run --unit=live-test python3 -m http.server 80 --directory /var/empty" : "echo eigen-cloud-live-test";

function reachable(ip: string, ms = 4000): Promise<boolean> {
  return new Promise((res) => {
    const s = net.connect({ host: ip, port: PORT, timeout: ms });
    s.once("connect", () => { s.destroy(); res(true); });
    s.once("timeout", () => { s.destroy(); res(false); });
    s.once("error", () => res(false));
  });
}

async function cleanup(p: Provider) {
  const old = await p.list(CLUSTER);
  for (const s of old) { log(`Oude testserver ${s.nodeId || s.serverId} weghalen`); await p.destroy(s.serverId); }
  return old.length;
}

let ok = true;
const p = adapter.servers.create(fields);
let serverId: string | undefined;
try {
  await cleanup(p);
  const sizes = await adapter.servers.fetchSizes(fields, region);
  if (!sizes.length) throw new Error(`Geen formaten in ${region}`);
  const size = sizes[0].size;
  log(`${adapter.name}: server maken in ${region}, formaat ${size} (${sizes[0].label})`);
  const node = "n" + Date.now().toString(36);
  const info = await p.create({ cluster: CLUSTER, nodeId: node, kind: "witness", region, size, userData: `#cloud-config\nruncmd:\n  - mkdir -p /var/empty\n  - ${SCRIPT}\n` });
  serverId = info.serverId;
  log(`✓ Aangemaakt: IPv4 ${info.ipv4 ?? "nog geen"}, IPv6 ${info.ipv6 ? "ja" : "nee"}, land ${info.country ?? "?"}`);
  if (!info.ipv4) { ok = false; log("✗ Geen publiek IPv4-adres gekregen"); }
  const listed = (await p.list(CLUSTER)).some((s) => s.serverId === serverId && s.nodeId === node);
  log(`${listed ? "✓" : "✗"} Terug te vinden met het label cluster=${CLUSTER}`);
  if (!listed) ok = false;
  if (info.ipv4) {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { up = await reachable(info.ipv4); if (!up) await sleep(5000); }
    log(`${up ? "✓ Opgestart" : "✗ Na 5 minuten nog niet bereikbaar"} (poort ${PORT})`);
    if (!up) ok = false;
  }
} catch (e) {
  ok = false;
  log(`✗ ${(e as Error).message.slice(0, 300)}`);
} finally {
  try {
    if (serverId) { log("Server weghalen"); await p.destroy(serverId); }
    const left = (await p.list(CLUSTER)).length;
    log(left ? `✗ Er staan nog ${left} testservers; haal ze weg in het beheer van ${adapter.name}` : "✓ Weggehaald, er staat niets meer");
    if (left) ok = false;
  } catch (e) {
    ok = false;
    log(`✗ Weghalen lukte niet: ${(e as Error).message.slice(0, 300)}. Kijk in het beheer van ${adapter.name} of er nog een server "${CLUSTER}-…" staat.`);
  }
}
console.log(ok ? "\nAlles in orde." : "\nEr ging iets mis (✗ hierboven).");
process.exit(ok ? 0 : 1);
