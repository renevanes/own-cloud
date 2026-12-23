import type { AccountCosts, CreateSpec, Provider, ProviderAdapter, ServerInfo } from "./types.js";
import { api, getJson } from "./http.js";
import { L, RIGHTS_HIDDEN, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";

// ───────── UpCloud (Finland, met zones in o.a. Amsterdam en Frankfurt) ─────────

/** Basisadres van de UpCloud-API (in tests een nepserver via EIGEN_UPCLOUD_API; in de app Endpoints.UPCLOUD). */
export const upcApi = () => (process.env.EIGEN_UPCLOUD_API ?? "https://api.upcloud.com/1.3").replace(/\/+$/, "");
/** Basisadres voor deze velden: `api` (de serverproxy van een Eigen Cloud Dienst) of de echte API. */
export const upcBase = (f: { api?: string }) => (f.api ? f.api.replace(/\/+$/, "") : upcApi());

export class UpCloudProvider implements Provider {
  readonly name = "upcloud";
  private base: string;
  protect?: Provider["protect"];
  /** `api`: anders dan de echte API, bijv. de serverproxy van een Eigen Cloud Dienst (dan geen eigen SSH-sleutel). `disk`: schijf in GB (standaard 25). */
  constructor(private cfg: { username?: string; password?: string; token?: string; template?: string; sshKey?: string; api?: string; disk?: string }) { this.base = upcBase(cfg);
    // De serverproxy van een Dienst kent de firewall niet.
    if (!cfg.api) this.protect = (id, tcp) => this.setFirewall(id, cfg.sshKey ? [22, ...tcp] : tcp);
  }
  private h() {
    const auth = this.cfg.token ? `Bearer ${this.cfg.token}` : "Basic " + Buffer.from(`${this.cfg.username}:${this.cfg.password}`).toString("base64");
    return { authorization: auth, "content-type": "application/json" };
  }
  country(region: string) {
    return region.slice(0, 2).toUpperCase();
  }
  private async template() {
    const want = this.cfg.template ?? "Ubuntu Server 24.04";
    const { json } = await api(`${this.base}/storage/template`, { headers: this.h() });
    const t = (json.storages?.storage ?? []).find((s: { title: string }) => s.title.includes(want));
    if (!t) throw new Error(`UpCloud: template ${want} niet gevonden`);
    return t.uuid as string;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const body = {
      server: {
        zone: s.region, title: `${s.cluster}-${s.nodeId}`, hostname: `${s.nodeId}.${s.cluster}`, plan: s.size, metadata: "yes", user_data: s.userData,
        labels: { label: [{ key: "cluster", value: s.cluster }, { key: "node", value: s.nodeId }, { key: "kind", value: s.kind }] },
        storage_devices: { storage_device: [{ action: "clone", storage: await this.template(), title: "root", size: Number(this.cfg.disk) || 25, tier: "maxiops", encrypted: "yes" }] },
        networking: { interfaces: { interface: [
          { type: "public", ip_addresses: { ip_address: [{ family: "IPv4" }] } },
          { type: "public", ip_addresses: { ip_address: [{ family: "IPv6" }] } },
          { type: "utility", ip_addresses: { ip_address: [{ family: "IPv4" }] } },
        ] } },
        login_user: { username: "root", create_password: "no", ...(this.cfg.sshKey ? { ssh_keys: { ssh_key: [this.cfg.sshKey] } } : {}) },
      },
    };
    const { json } = await api(`${this.base}/server`, { method: "POST", headers: this.h(), body: JSON.stringify(body) });
    const ips = (json.server.ip_addresses?.ip_address ?? []) as { access: string; family: string; address: string }[];
    return {
      serverId: json.server.uuid,
      ipv4: ips.find((i) => i.access === "public" && i.family === "IPv4")?.address,
      ipv6: ips.find((i) => i.access === "public" && i.family === "IPv6")?.address,
      country: this.country(s.region),
    };
  }
  async destroy(uuid: string) {
    const stop = () => api(`${this.base}/server/${uuid}/stop`, { method: "POST", headers: this.h(), body: JSON.stringify({ stop_server: { stop_type: "hard", timeout: "60" } }), okStatus: [400, 404, 409] });
    if ((await stop()).status === 404) return;
    for (let i = 0; i < 100; i++) {
      const { json, status } = await api(`${this.base}/server/${uuid}`, { headers: this.h(), okStatus: [404] });
      if (status === 404 || json.server?.state === "stopped") break;
      // Een net gemaakte server is eerst nog bezig (maintenance) en weigert dan te stoppen: opnieuw vragen zodra hij draait.
      if (i % 5 === 4 && json.server?.state === "started") await stop();
      await new Promise((res) => setTimeout(res, 3000));
    }
    await api(`${this.base}/server/${uuid}?storages=1&backups=delete`, { method: "DELETE", headers: this.h(), okStatus: [404] });
  }
  /** Uit en weer aan, met dezelfde schijf en hetzelfde IP-adres. Sluit hij niet binnen twee minuten af, dan gaat hij hard uit. */
  async restart(uuid: string) {
    await api(`${this.base}/server/${uuid}/restart`, { method: "POST", headers: this.h(), body: JSON.stringify({ restart_server: { stop_type: "soft", timeout: "120", timeout_action: "destroy" } }) });
  }
  /** developers.upcloud.com/1.3/11-firewall: PUT vervangt alle regels in één keer, dus er is geen moment met halve regels. */
  private async setFirewall(uuid: string, tcp: number[]): Promise<"dicht" | "open" | "proef"> {
    const url = `${this.base}/server/${uuid}`;
    const { json } = await api(url, { headers: this.h() });
    const labels = (json.server?.labels?.label ?? []) as { key: string; value: string }[];
    if (labels.some((l) => l.key === FIREWALL_LABEL && l.value === "open")) return "open";
    const want = upcFirewallRules(tcp);
    const have = async () => ((await api(`${url}/firewall_rule`, { headers: this.h() })).json.firewall_rules?.firewall_rule ?? []) as UpcRule[];
    if (!sameRules(await have(), want)) {
      const r = await api(`${url}/firewall_rule`, { method: "PUT", headers: this.h(), body: JSON.stringify({ firewall_rules: { firewall_rule: want } }), okStatus: [403] });
      if (r.status === 403 && r.json.error?.error_code === "TRIAL_FIREWALL") return "proef";
      if (r.status === 403) throw new Error("De sleutel van UpCloud mag de firewall niet instellen");
      if (!sameRules(await have(), want)) throw new Error("UpCloud nam de firewallregels niet over");
    }
    if (json.server?.firewall !== "on") await api(url, { method: "PUT", headers: this.h(), body: JSON.stringify({ server: { firewall: "on" } }) });
    return "dicht";
  }
  /** Noodknop: alle regels weg en de firewall uit, met een label zodat de cloud hem niet vanzelf weer dichtzet. `false` = weer dicht laten zetten. */
  async openFirewall(uuid: string, open: boolean) {
    const url = `${this.base}/server/${uuid}`;
    const { json } = await api(url, { headers: this.h() });
    const label = ((json.server?.labels?.label ?? []) as { key: string; value: string }[]).filter((l) => l.key !== FIREWALL_LABEL);
    if (open) label.push({ key: FIREWALL_LABEL, value: "open" });
    await api(url, { method: "PUT", headers: this.h(), body: JSON.stringify({ server: { ...(open ? { firewall: "off" } : {}), labels: { label } } }) });
  }
  async firewallState(uuid: string) {
    const url = `${this.base}/server/${uuid}`;
    const { json } = await api(url, { headers: this.h() });
    const rules = ((await api(`${url}/firewall_rule`, { headers: this.h() })).json.firewall_rules?.firewall_rule ?? []) as UpcRule[];
    return { on: json.server?.firewall === "on", rules: rules.length, blocks: rules.some((r) => r.direction === "in" && r.action === "drop" && !r.protocol) };
  }
  async list(cluster: string) {
    const { json } = await api(`${this.base}/server?label=${encodeURIComponent(`cluster=${cluster}`)}`, { headers: this.h() });
    return ((json.servers?.server ?? []) as { uuid: string; labels?: { label: { key: string; value: string }[] } }[]).map((s) => ({
      serverId: s.uuid, nodeId: s.labels?.label.find((l) => l.key === "node")?.value ?? "",
    }));
  }
}

const FIREWALL_LABEL = "eigen-firewall";
type UpcRule = Record<string, string | undefined>;
const RULE_KEYS = ["direction", "action", "family", "protocol", "source_port_start", "source_port_end", "destination_port_start", "destination_port_end"];

/**
 * Wat er van buiten binnen mag. Deze firewall onthoudt geen verbindingen: antwoorden op eigen TCP-verbindingen komen er
 * vanzelf door, maar antwoorden op UDP (DNS, tijd, het eigen IP-adres via DHCP) hebben een regel nodig. ufw op de server,
 * die verbindingen wél onthoudt, laat daarvan alleen door waar de server zelf om vroeg.
 */
export function upcFirewallRules(tcp: number[]): UpcRule[] {
  const accept = (family: string, protocol: string, r: UpcRule = {}): UpcRule => ({ direction: "in", action: "accept", family, protocol, ...r });
  const from = (a: number, b?: number): UpcRule => ({ source_port_start: String(a), source_port_end: String(a), ...(b ? { destination_port_start: String(b), destination_port_end: String(b) } : {}) });
  const rules: UpcRule[] = [];
  for (const family of ["IPv4", "IPv6"]) {
    for (const p of [...new Set(tcp)].sort((a, b) => a - b)) rules.push(accept(family, "tcp", { destination_port_start: String(p), destination_port_end: String(p) }));
    rules.push(accept(family, "icmp"), accept(family, "udp", from(53)), accept(family, "udp", from(123)), accept(family, "udp", family === "IPv4" ? from(67, 68) : from(547, 546)));
  }
  rules.push({ direction: "in", action: "drop" });
  return rules.map((r, i) => ({ ...r, position: String(i + 1) }));
}
const sameRules = (a: UpcRule[], b: UpcRule[]) => {
  const text = (l: UpcRule[]) => [...l].sort((x, y) => Number(x.position) - Number(y.position)).map((r) => RULE_KEYS.map((k) => r[k] ?? "").join("|")).join("\n");
  return text(a) === text(b);
};

/**
 * Maandprijs in euro per formaat in een zone. GET /price geeft centen per uur (developers.upcloud.com/1.3/4-pricing); een
 * server kost per maand hooguit 672 uur (upcloud.com/docs/products/cloud-servers/pricing). Lukt het niet (de serverproxy van
 * een Dienst geeft geen prijzen): leeg, dan is de prijs onbekend.
 */
async function upcloudPrices(f: Record<string, string>, zone: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const j = await getJson(`${upcBase(f)}/price`, { authorization: upcAuth(f) }).catch(() => null);
  const z = ((j?.prices?.zone ?? []) as Record<string, any>[]).find((x) => x.name === zone) ?? {};
  for (const [k, v] of Object.entries(z)) {
    if (k.startsWith("server_plan_") && typeof v?.price === "number") out[k.slice("server_plan_".length)] = Math.round(v.price * 672) / 100;
  }
  return out;
}

/** GET /account: `credits` in centen. GET /account/billing/summary/<maand>: het verbruik in de munt van het account. */
async function upcloudAccount(f: Record<string, string>, month: string): Promise<AccountCosts> {
  if (f.api) return { spent: null, balance: null }; // het account van een Dienst is niet van deze cloud
  const h = { authorization: upcAuth(f) };
  const [a, b] = await Promise.all([look(`${upcBase(f)}/account`, h), look(`${upcBase(f)}/account/billing/summary/${month}`, h)]);
  const credits = a.json?.account?.credits, bill = b.json?.billing ?? b.json;
  return {
    balance: good(a.status) && typeof credits === "number" ? Math.round(credits) / 100 : null,
    spent: good(b.status) && bill?.currency === "EUR" && typeof bill.total_amount === "number" ? Math.round(bill.total_amount * 100) / 100 : null,
  };
}

/** Token (Bearer) of gebruikersnaam en wachtwoord (Basic), zoals UpCloudProvider. */
export const upcAuth = (f: Record<string, string>) => f.token ? `Bearer ${f.token}` : "Basic " + Buffer.from(`${f.username}:${f.password}`).toString("base64");


/**
 * GET /account (inloggen), /server (servers bekijken) en /plan (formaten; de prijzen staan in /price, zie upcloudPrices).
 * UpCloud laat niet zien wat een token mag (developers.upcloud.com/1.3/3-accounts: API-tokens hebben altijd
 * API-toegang); dat blijkt bij het starten.
 */
async function upcloudCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const h = { authorization: upcAuth(f) };
  const base = upcBase(f);
  const a = await look(`${base}/account`, h);
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  if (a.status === 401) return loginFailed("UpCloud herkent deze sleutel niet. Maak een nieuw token: UpCloud Hub → Account → API-tokens.", rest);
  if (a.status === 403) return loginFailed("UpCloud staat API-toegang voor dit account niet toe. Zet bij Account → Permissions 'API-toegang' aan.", rest);
  if (!good(a.status)) return loginFailed(failText(a), rest);
  const s = await look(`${base}/server`, h);
  const p = await look(`${base}/plan`, h);
  return [
    row("login", L.login, true),
    good(s.status) ? row("servers", L.servers, true) : s.status === 403 ? row("servers", L.servers, false, "Dit account mag geen servers bekijken. Geef het toegang: UpCloud Hub → People → Permissions.") : row("servers", L.servers, false, failText(s)),
    good(p.status) ? row("sizes", L.sizes, true, `${(p.json?.plans?.plan ?? []).length} formaten`) : row("sizes", L.sizes, false, failText(p)),
    row("rights", L.rights, null, RIGHTS_HIDDEN),
  ];
}

export const upcloud: ProviderAdapter = {
  id: "upcloud",
  name: "UpCloud",
  owner: "UpCloud Ltd (Finland)",
  home: "FI",
  signupUrl: "https://hub.upcloud.com",
  keyHelp: "UpCloud Hub → Account → API-tokens → token maken. Zet bij Account → Permissions ook 'API-toegang' aan.",
  fields: [{ key: "token", label: "API-token", secret: true }],
  servers: {
    regions: [
      { id: "nl-ams1", label: "Amsterdam", country: "NL", city: "Amsterdam" },
      { id: "de-fra1", label: "Frankfurt", country: "DE", city: "Frankfurt" },
      { id: "fi-hel1", label: "Helsinki", country: "FI", city: "Helsinki" },
      { id: "se-sto1", label: "Stockholm", country: "SE", city: "Stockholm" },
    ],
    create: (f) => new UpCloudProvider(f as never),
    async fetchSizes(cfg, region) {
      const [j, prices] = await Promise.all([getJson(`${upcBase(cfg)}/plan`, { authorization: upcAuth(cfg) }), upcloudPrices(cfg, region)]);
      return (j.plans.plan as any[])
        .filter((p) => /^\d+xCPU-\d+GB$/.test(p.name))
        .map((p) => ({ size: p.name, label: `${p.core_number} vCPU, ${p.memory_amount / 1024} GB`, ramGb: p.memory_amount / 1024, cpus: p.core_number, monthly: prices[p.name] ?? null }))
        .sort((a, b) => a.ramGb - b.ramGb || a.cpus - b.cpus);
    },
    check: upcloudCheck,
    account: upcloudAccount,
  },
  storage: {
    name: "UpCloud Object Storage",
    regions: [{ id: "europe-1", label: "Eigen endpoint (zie UpCloud-console)", country: "FI", endpoint: "" }],
    customEndpoint: true,
    keyHelp: "Maak een Object Storage-instantie; kopieer de endpoint-URL en een toegangssleutel.",
    // Afgerekend per instantie in stappen van 250 GB. We tellen alle opslag bij UpCloud als één instantie.
    pricePerGbMonth: null,
    priceStep: { gb: 250, price: 5 },
    priceInfo: { stepGb: 250, vat: "onbekend", checked: "2026-12-23", source: "https://upcloud.com/pricing/", note: "€ 5 per aangebroken 250 GB" },
  },
  // UpCloud heeft geen DNS-dienst.
};
