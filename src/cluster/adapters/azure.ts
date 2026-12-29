import crypto from "node:crypto";
import type { AccountCosts, CreateSpec, Provider, ProviderAdapter, RegionInfo, ServerInfo, SizeOption } from "./types.js";
import { OPEN_PORTS, getJson, send, sleep } from "./http.js";
import { eindeMaand, telPosten } from "./rekening.js";
import { L, RIGHTS_HIDDEN, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesAzure } from "../onderdelen/bij/groot.js";

/**
 * Microsoft Azure: servers via Azure Resource Manager (learn.microsoft.com/rest/api/resources). Alleen regio's in de EU.
 *
 * Elke server krijgt een eigen resourcegroep "eigen-cloud-<cluster>-<node>" met alles wat erbij hoort (netwerk, firewall, IP-adres,
 * schijf), in één keer gemaakt met een sjabloon. Weghalen is die groep weghalen: er blijft nooit iets achter dat geld kost.
 *
 * Azure heeft geen S3-opslag (Blob Storage praat anders); kies voor opslag een andere aanbieder.
 */
export const azureUrls = () => ({
  login: (process.env.EIGEN_AZURE_LOGIN ?? "https://login.microsoftonline.com").replace(/\/+$/, ""),
  api: (process.env.EIGEN_AZURE_API ?? "https://management.azure.com").replace(/\/+$/, ""),
  prices: (process.env.EIGEN_AZURE_PRICES ?? "https://prices.azure.com/api/retail/prices").replace(/\/+$/, ""),
});
/** Wachttijd tussen het opvragen van een lopende uitrol (tests zetten hem op 0). */
export const azureTiming = { pollMs: 3000, polls: 200 };

export const AZURE_REGIONS: RegionInfo[] = [
  { id: "westeurope", label: "Nederland (West Europe)", country: "NL", city: "Noord-Holland" },
  { id: "belgiumcentral", label: "Brussel", country: "BE", city: "Brussel" },
  { id: "germanywestcentral", label: "Frankfurt", country: "DE", city: "Frankfurt" },
  { id: "francecentral", label: "Parijs", country: "FR", city: "Parijs" },
  { id: "northeurope", label: "Ierland (North Europe)", country: "IE", city: "Dublin" },
  { id: "swedencentral", label: "Gävle", country: "SE", city: "Gävle" },
  { id: "denmarkeast", label: "Kopenhagen", country: "DK", city: "Kopenhagen" },
  { id: "polandcentral", label: "Warschau", country: "PL", city: "Warschau" },
  { id: "austriaeast", label: "Wenen", country: "AT", city: "Wenen" },
  { id: "italynorth", label: "Milaan", country: "IT", city: "Milaan" },
  { id: "spaincentral", label: "Madrid", country: "ES", city: "Madrid" },
];

type AzCfg = { tenantId: string; clientId: string; clientSecret: string; subscriptionId: string; diskGb?: string };

const LOGIN_HELP = "Microsoft weigert deze gegevens. Controleer tenant-ID, client-ID en clientgeheim (de waarde, niet het ID ervan). Een clientgeheim verloopt na hooguit twee jaar; maak dan een nieuw.";
const ACCESS_HELP = "Deze app mag niet bij dit abonnement. Azure-portal → Abonnementen → je abonnement → Toegangsbeheer (IAM) → roltoewijzing toevoegen → rol Inzender (Contributor) voor de app. Controleer ook het abonnements-ID.";

// ───────── Inloggen en verzoeken ─────────

const tokens = new Map<string, { token: string; until: number }>();

/** Toegangstoken voor de app (client credentials; learn.microsoft.com/entra/identity-platform/v2-oauth2-client-creds-grant-flow). */
async function azureToken(f: AzCfg): Promise<string> {
  const url = `${azureUrls().login}/${encodeURIComponent(f.tenantId)}/oauth2/v2.0/token`;
  const key = crypto.createHash("sha256").update([url, f.clientId, f.clientSecret].join("\n")).digest("hex");
  const hit = tokens.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const r = await send(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: f.clientId, client_secret: f.clientSecret, grant_type: "client_credentials", scope: "https://management.azure.com/.default" }).toString() });
  if (!r.ok || !r.json?.access_token) {
    if (r.status >= 400 && r.status < 500) throw new AzureError(LOGIN_HELP, 401, "login");
    throw new AzureError(`Azure: inloggen lukt nu niet (fout ${r.status})`, r.status, "login");
  }
  tokens.set(key, { token: r.json.access_token, until: Date.now() + (Number(r.json.expires_in ?? 3600) - 300) * 1000 });
  return r.json.access_token;
}

export class AzureError extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message); } }

/** De diepste uitleg in een foutantwoord: Azure verpakt de echte oorzaak vaak in details. */
export function azureReason(e: any): { code: string; message: string } {
  for (let i = 0; i < 10 && Array.isArray(e?.details) && e.details.length; i++) e = e.details[0];
  return { code: String(e?.code ?? ""), message: String(e?.message ?? "") };
}

/** Verzoek onder het abonnement; `path` begint met "/". */
async function arm(f: AzCfg, method: string, path: string, body?: unknown, okStatus: number[] = []) {
  const url = `${azureUrls().api}/subscriptions/${encodeURIComponent(f.subscriptionId)}${path}`;
  const r = await send(url, { method, headers: { authorization: `Bearer ${await azureToken(f)}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok && !okStatus.includes(r.status)) {
    const e = azureReason(r.json?.error);
    if (["AuthorizationFailed", "SubscriptionNotFound", "InvalidSubscriptionId"].includes(e.code)) throw new AzureError(`Azure: ${ACCESS_HELP}`, r.status, e.code);
    throw new AzureError(`Azure: ${e.message || `fout ${r.status}`}${e.code ? ` [${e.code}]` : ""}`, r.status, e.code);
  }
  return { status: r.status, json: r.json ?? {} };
}

/** Alle bladzijden van een lijst. De volgende alleen bij Azure zelf ophalen: het token gaat mee. */
async function alles(f: AzCfg, pad: string) {
  const uit: any[] = [], voor = `${azureUrls().api}/subscriptions/${encodeURIComponent(f.subscriptionId)}`;
  for (let path = pad; path;) {
    const { json } = await arm(f, "GET", path), next = String(json.nextLink ?? "");
    uit.push(...(json.value ?? []));
    path = next.toLowerCase().startsWith(`${voor}/`.toLowerCase()) ? next.slice(voor.length) : "";
  }
  return uit;
}

const GROUPS = "2021-04-01", COMPUTE = "2024-07-01", NETWORK = "2024-05-01", SKUS = "2021-07-01";
const PREFIX = "eigen-cloud-";

/** Azure wil een sleutel voor inloggen, ook al staat SSH dicht. De geheime helft gooien we meteen weg: niemand kan ermee inloggen. */
export function throwawaySshKey() {
  const jwk = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" });
  const part = (b: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
  const int = (v: string) => { const b = Buffer.from(v, "base64url"); return b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b; };
  return `ssh-rsa ${Buffer.concat([part(Buffer.from("ssh-rsa")), part(int(jwk.e!)), part(int(jwk.n!))]).toString("base64")} eigen-cloud`;
}

/** Het sjabloon met alles wat bij één server hoort. Het opstartscript gaat als beveiligde parameter mee en staat dus niet in het logboek van Azure. */
export function azureTemplate(s: CreateSpec, sshKey: string, diskGb: number) {
  const tags = { cluster: s.cluster, node: s.nodeId, kind: s.kind };
  const id = (type: string, ...n: string[]) => `[resourceId('${type}', ${n.map((x) => `'${x}'`).join(", ")})]`;
  const net = { apiVersion: NETWORK, location: s.region, tags };
  const rule = (name: string, priority: number, protocol: string, ports: object) => ({ name, properties: { priority, direction: "Inbound", access: "Allow", protocol, sourceAddressPrefix: "*", sourcePortRange: "*", destinationAddressPrefix: "*", ...ports } });
  return {
    $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
    contentVersion: "1.0.0.0",
    parameters: { userData: { type: "securestring" } },
    resources: [
      { type: "Microsoft.Network/networkSecurityGroups", name: "eigen", ...net, properties: { securityRules: [
        rule("eigen-cloud", 100, "Tcp", { destinationPortRanges: OPEN_PORTS.map(String) }), rule("ping", 110, "Icmp", { destinationPortRange: "*" })] } },
      { type: "Microsoft.Network/virtualNetworks", name: "eigen", ...net, properties: { addressSpace: { addressPrefixes: ["10.70.0.0/24"] }, subnets: [{ name: "eigen", properties: { addressPrefix: "10.70.0.0/24" } }] } },
      { type: "Microsoft.Network/publicIPAddresses", name: "eigen", ...net, sku: { name: "Standard" }, properties: { publicIPAllocationMethod: "Static", publicIPAddressVersion: "IPv4" } },
      { type: "Microsoft.Network/networkInterfaces", name: "eigen", ...net,
        dependsOn: [id("Microsoft.Network/networkSecurityGroups", "eigen"), id("Microsoft.Network/virtualNetworks", "eigen"), id("Microsoft.Network/publicIPAddresses", "eigen")],
        properties: { networkSecurityGroup: { id: id("Microsoft.Network/networkSecurityGroups", "eigen") }, ipConfigurations: [{ name: "eigen", properties: {
          primary: true, privateIPAllocationMethod: "Dynamic", subnet: { id: id("Microsoft.Network/virtualNetworks/subnets", "eigen", "eigen") }, publicIPAddress: { id: id("Microsoft.Network/publicIPAddresses", "eigen") } } }] } },
      { type: "Microsoft.Compute/virtualMachines", name: "eigen", apiVersion: COMPUTE, location: s.region, tags, dependsOn: [id("Microsoft.Network/networkInterfaces", "eigen")],
        properties: {
          hardwareProfile: { vmSize: s.size },
          storageProfile: {
            imageReference: { publisher: "Canonical", offer: "ubuntu-24_04-lts", sku: "server", version: "latest" },
            osDisk: { createOption: "FromImage", deleteOption: "Delete", diskSizeGB: diskGb, managedDisk: { storageAccountType: "StandardSSD_LRS" } },
          },
          osProfile: {
            computerName: hostName(s), adminUsername: "eigen", customData: "[parameters('userData')]",
            linuxConfiguration: { disablePasswordAuthentication: true, ssh: { publicKeys: [{ path: "/home/eigen/.ssh/authorized_keys", keyData: sshKey }] } },
          },
          networkProfile: { networkInterfaces: [{ id: id("Microsoft.Network/networkInterfaces", "eigen"), properties: { deleteOption: "Delete" } }] },
        } },
    ],
    outputs: { ipv4: { type: "string", value: "[reference(resourceId('Microsoft.Network/publicIPAddresses', 'eigen')).ipAddress]" } },
  };
}
const hostName = (s: CreateSpec) => `${s.cluster}-${s.nodeId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 63).replace(/-+$/, "");

/**
 * Verbruik van het abonnement in een maand (learn.microsoft.com/rest/api/cost-management/query/usage). Een POST, maar alleen een vraag:
 * er verandert niets. Rekent Azure dit account niet in euro's af, dan laten we het weg.
 */
async function azureAccount(f: Record<string, string>, month: string): Promise<AccountCosts> {
  const vraag = {
    type: "Usage", timeframe: "Custom", timePeriod: { from: `${month}-01T00:00:00Z`, to: `${new Date(Date.parse(eindeMaand(month)) - 1000).toISOString().slice(0, 19)}Z` },
    dataset: { granularity: "None", aggregation: { totalCost: { name: "PreTaxCost", function: "Sum" } }, grouping: [{ type: "Dimension", name: "ServiceName" }] },
  };
  let r: any;
  try { r = (await arm(f as never, "POST", "/providers/Microsoft.CostManagement/query?api-version=2025-03-01", vraag)).json; } catch (e) {
    if (e instanceof AzureError && e.status === 403) return { spent: null, balance: null, uitleg: "De sleutel van je cloud mag je verbruik bij Azure niet lezen. Geef hem daar de rol Lezer van kostenbeheer (Cost Management Reader).", magNiet: true };
    throw e;
  }
  const kolom = (naam: RegExp) => ((r.properties?.columns ?? []) as { name: string }[]).findIndex((k) => naam.test(k.name)), prijs = kolom(/cost/i), dienst = kolom(/^servicename$/i), munt = kolom(/^currency$/i);
  const rijen = (r.properties?.rows ?? []) as (string | number)[][];
  if (rijen.some((x) => munt >= 0 && x[munt] !== "EUR")) return { spent: null, balance: null, uitleg: "Azure rekent dit account niet in euro's af. Daarom staat het verbruik er niet bij." };
  return { ...telPosten(rijen.map((x) => ({ wat: String(x[dienst] ?? ""), bedrag: Number(x[prijs]) || 0 }))), balance: null };
}

// ───────── Servers ─────────

export class AzureProvider implements Provider {
  readonly name = "azure";
  constructor(private cfg: AzCfg) {}
  country(region: string) { return AZURE_REGIONS.find((r) => r.id === region)?.country ?? "NL"; }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const group = `${PREFIX}${hostName(s)}`, path = `/resourcegroups/${group}`;
    await arm(this.cfg, "PUT", `${path}?api-version=${GROUPS}`, { location: s.region, tags: { cluster: s.cluster, node: s.nodeId, kind: s.kind } });
    try {
      const deploy = `${path}/providers/Microsoft.Resources/deployments/eigen?api-version=${GROUPS}`;
      let { json } = await arm(this.cfg, "PUT", deploy, { properties: {
        mode: "Incremental", template: azureTemplate(s, throwawaySshKey(), Math.max(30, Number(this.cfg.diskGb) || 32)),
        parameters: { userData: { value: Buffer.from(s.userData, "utf8").toString("base64") } },
      } });
      for (let i = 0; ; i++) {
        const p = json.properties ?? {};
        if (p.provisioningState === "Succeeded") {
          const ipv4 = p.outputs?.ipv4?.value;
          if (!ipv4) throw new Error("Azure: de server kreeg geen publiek adres");
          return { serverId: group, ipv4, country: this.country(s.region) };
        }
        if (p.provisioningState === "Failed" || p.provisioningState === "Canceled") { const e = azureReason(p.error); throw new AzureError(`Azure: ${e.message || "de server maken mislukte"}${e.code ? ` [${e.code}]` : ""}`, 0, e.code); }
        if (i >= azureTiming.polls) throw new Error("Azure: de server maken duurt te lang");
        await sleep(azureTiming.pollMs);
        json = (await arm(this.cfg, "GET", deploy)).json;
      }
    } catch (e) {
      // Niets half laten staan: het IP-adres en de schijf kosten ook zonder server geld.
      await this.destroy(group).catch(() => {});
      throw e;
    }
  }
  async destroy(serverId: string) {
    if (!serverId.startsWith(PREFIX)) throw new Error("Azure: dit is geen server van Eigen Cloud");
    const path = `/resourcegroups/${encodeURIComponent(serverId)}?api-version=${GROUPS}`;
    const r = await arm(this.cfg, "DELETE", `${path}&forceDeletionTypes=Microsoft.Compute%2FvirtualMachines`, undefined, [404, 409]);
    if (r.status !== 409) return;
    // 409: wordt al weggehaald, of iemand heeft de groep op slot gezet. Dat laatste is wél een fout.
    const g = await arm(this.cfg, "GET", path, undefined, [404]);
    if (g.status !== 404 && g.json.properties?.provisioningState !== "Deleting") throw new Error(`Azure wil ${serverId} niet weghalen: ${azureReason(r.json?.error).message || "staat er een vergrendeling op?"}`);
  }
  async list(cluster: string) {
    const out: { serverId: string; nodeId: string }[] = [];
    let path = `/resourcegroups?api-version=${GROUPS}&$filter=${encodeURIComponent(`tagName eq 'cluster' and tagValue eq '${cluster.replace(/'/g, "''")}'`)}`;
    while (path) {
      const { json } = await arm(this.cfg, "GET", path);
      for (const g of (json.value ?? []) as { name: string; tags?: Record<string, string>; properties?: { provisioningState?: string } }[]) {
        if (g.name.startsWith(PREFIX) && g.tags?.cluster === cluster && g.properties?.provisioningState !== "Deleting") out.push({ serverId: g.name, nodeId: g.tags.node ?? "" });
      }
      // De volgende bladzijde alleen bij Azure zelf ophalen: het token gaat mee.
      const next: string = json.nextLink ?? "", at = next.toLowerCase().indexOf("/resourcegroups?");
      path = at > 0 && next.startsWith(`${azureUrls().api}/`) ? next.slice(at) : "";
    }
    return out;
  }
}

// ───────── Formaten en prijzen ─────────

/** Basv2 (gedeelde processor, voordelig) en Dasv5 (vaste processor), tot en met 8 processors. */
const SIZE = /^Standard_(B[248]a[lt]?s_v2|D[248]as_v5)$/;
const PRODUCTS = ["Virtual Machines Basv2 Series", "Virtual Machines Dasv5 Series"];
/**
 * Wat bij elke server hoort en Azure apart rekent, per maand: een vast IPv4-adres (€ 0,0046 per uur) en een schijf van 32 GB
 * (E4 LRS, € 2,19). Uit dezelfde openbare prijslijst, West Europe, 23-12-2026.
 */
const EXTRA_MONTH = 0.0046 * 730 + 2.19;

/** Openbare prijslijst in euro, zonder sleutel (learn.microsoft.com/rest/api/cost-management/retail-prices). Lukt het niet: leeg, dan is de prijs onbekend. */
async function azurePrices(region: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(PRODUCTS.map(async (product) => {
    const filter = `armRegionName eq '${region}' and productName eq '${product}' and priceType eq 'Consumption'`;
    const j = await getJson(`${azureUrls().prices}?currencyCode=${encodeURIComponent("'EUR'")}&$filter=${encodeURIComponent(filter)}`, {}).catch(() => null);
    for (const i of (j?.Items ?? []) as Record<string, any>[]) {
      if (i.currencyCode !== "EUR" || i.armRegionName !== region || i.productName !== product || i.type !== "Consumption" || i.unitOfMeasure !== "1 Hour" || /Spot|Low Priority/.test(i.skuName)) continue;
      out[i.armSkuName] = Math.round((i.retailPrice * 730 + EXTRA_MONTH) * 100) / 100;
    }
  }));
  return out;
}

/** Formaten die dit abonnement in deze regio mag gebruiken, met prijs (server, schijf en adres samen). */
async function azureSizes(f: AzCfg, region: string): Promise<SizeOption[]> {
  const [{ json }, prices] = await Promise.all([arm(f, "GET", `/providers/Microsoft.Compute/skus?api-version=${SKUS}&$filter=${encodeURIComponent(`location eq '${region}'`)}`), azurePrices(region)]);
  const out = ((json.value ?? []) as { resourceType: string; name: string; capabilities?: { name: string; value: string }[]; restrictions?: { type: string }[] }[])
    .filter((s) => s.resourceType === "virtualMachines" && SIZE.test(s.name) && !(s.restrictions ?? []).some((r) => r.type === "Location"))
    .map((s): SizeOption => {
      const cap = (n: string) => Number(s.capabilities?.find((c) => c.name === n)?.value), cpus = cap("vCPUs"), ramGb = cap("MemoryGB");
      return { size: s.name, label: `${cpus} vCPU, ${ramGb} GB`, ramGb, cpus, monthly: prices[s.name] ?? null };
    })
    .sort((a, b) => a.ramGb - b.ramGb || a.cpus - b.cpus || (a.size < b.size ? -1 : 1));
  if (!out.length) throw new Error("Dit abonnement mag hier (nog) geen geschikte servers maken");
  return out;
}

// ───────── Sleutels controleren (alleen lezen) ─────────

/** Inloggen, GET /resourcegroups, de formaten in de eerste regio en GET …/Microsoft.Authorization/permissions (wat de app mag). */
async function azureCheck(fields: Record<string, string>): Promise<KeyCheck[]> {
  const f = fields as unknown as AzCfg;
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  let token: string;
  try { token = await azureToken(f); } catch (e) { return loginFailed((e as Error).message, rest); }
  const get = (path: string) => look(`${azureUrls().api}/subscriptions/${encodeURIComponent(f.subscriptionId)}${path}`, { authorization: `Bearer ${token}` });
  const s = await get(`/resourcegroups?api-version=${GROUPS}&$top=1`);
  if (!good(s.status)) return [row("login", L.login, true), row("servers", L.servers, false, ACCESS_HELP), ...rest.slice(1).map(([id, label]) => row(id, label, null, "Niet gecontroleerd, want het abonnement is niet te bekijken"))];
  let sizes: KeyCheck;
  try { sizes = row("sizes", L.sizes, true, `${(await azureSizes(f, AZURE_REGIONS[0].id)).length} formaten`); } catch (e) { sizes = row("sizes", L.sizes, false, (e as Error).message); }
  const p = await get("/providers/Microsoft.Authorization/permissions?api-version=2022-04-01");
  const all = ((p.json?.value ?? []) as { actions?: string[] }[]).some((x) => (x.actions ?? []).includes("*"));
  return [row("login", L.login, true), row("servers", L.servers, true), sizes,
    !good(p.status) ? row("rights", L.rights, null, RIGHTS_HIDDEN) : all ? row("rights", L.rights, true, "De app mag servers maken in dit abonnement")
      : row("rights", L.rights, null, "De app heeft een beperkte rol; of dat genoeg is, blijkt bij het starten. De rol Inzender (Contributor) werkt zeker.")];
}

export const azure: ProviderAdapter = {
  id: "azure",
  name: "Microsoft Azure",
  owner: "Microsoft (Verenigde Staten)",
  home: "US",
  signupUrl: "https://azure.microsoft.com/",
  keyHelp: "Azure-portal → Microsoft Entra ID → App-registraties → nieuwe registratie. Daar staan de client-ID en tenant-ID; maak bij Certificaten en geheimen een clientgeheim. Geef de app daarna bij Abonnementen → je abonnement → Toegangsbeheer (IAM) de rol Inzender (Contributor). Opslag heeft Azure niet in een vorm die Eigen Cloud kan gebruiken; kies daarvoor een andere aanbieder.",
  fields: [
    { key: "tenantId", label: "Tenant-ID (map-ID)" },
    { key: "clientId", label: "Client-ID (toepassings-ID)" },
    { key: "clientSecret", label: "Clientgeheim (de waarde)", secret: true, help: "Verloopt na hooguit twee jaar. Zet de datum in je agenda: daarna kan je cloud geen servers meer maken tot je een nieuw geheim invult." },
    { key: "subscriptionId", label: "Abonnements-ID" },
  ],
  servers: {
    regions: AZURE_REGIONS,
    create: (f) => new AzureProvider(f as never),
    opruimen: { plek: WEG.azure, weg: (f, plek) => arm(f as never, "DELETE", plek) },
    onderdelen: (f, lees) => leesAzure((pad) => alles(f as never, pad), lees),
    fetchSizes: (f, region) => azureSizes(f as never, region),
    check: azureCheck,
    account: azureAccount,
  },
};
