import type { AccountCosts, CreateSpec, Provider, ProviderAdapter, ServerInfo, SizeOption } from "./types.js";
import { api, getJson } from "./http.js";
import { L, RIGHTS_HIDDEN, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { telPosten } from "./rekening.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesUpcloud } from "../onderdelen/bij/upcloud.js";
import { upcAuth, upcBase } from "./upcloud-api.js";
import { isServerAccount, serverAccount } from "./upcloud-account.js";
import { upcloudMaakt } from "./upcloud-opslag.js";
import { STANDAARD } from "../schijfmaat.js";

export { upcApi, upcAuth, upcBase } from "./upcloud-api.js";

// ───────── UpCloud (Finland, met zones in o.a. Amsterdam en Frankfurt) ─────────

/**
 * De pakketten die we kennen (nagekeken 31-12-2026, upcloud.com/docs/products/cloud-servers/configurations): Starter, Premium, en de oude zonder voorvoegsel.
 * Die oude zijn niet meer te koop voor nieuwe klanten, maar via de API nog wel te maken. Cloud Native heeft geen schijf en geen adres in de prijs, dus die niet.
 */
const PAKKET = /^(?:(STARTER|PREMIUM)-)?\d+xCPU-\d+GB$/, SOORT: Record<string, string> = { STARTER: "Starter", PREMIUM: "Premium" };
/** Hoe Starter en Premium in GET /price heten is niet nagekeken. Tot dat zo is, is hun prijs onbekend: dan geeft je cloud er niets aan uit zonder te vragen. */
const NAGEKEKEN = (size: string) => !PAKKET.exec(size)?.[1];
/** Voor een server die gemaakt wordt zonder de prijs te laten zien. Is de prijslijst even niet te lezen, dan blijven de pakketten over die we al kennen. */
export const zonderVragen = (l: SizeOption[]) => l.filter((x) => x.monthly !== null || NAGEKEKEN(x.size));
/** De schijf die bij het pakket hoort. Met een andere soort telt hij niet als inbegrepen en komt hij er apart bij. */
const schijfsoort = (size: string) => (PAKKET.exec(size)?.[1] === "STARTER" ? "standard" : "maxiops");

/** Rust na het uitzetten; tegen een nagebootste API is dat niet nodig. */
const UPC_REST_MS = () => (process.env.EIGEN_UPCLOUD_API ? 0 : 15_000);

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
        storage_devices: { storage_device: [{ action: "clone", storage: await this.template(), title: "root", size: s.disk || Number(this.cfg.disk) || 25, tier: schijfsoort(s.size), encrypted: "yes" }] },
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
  destroy(uuid: string) { return this.weg(uuid, true); }
  async destroyKeepDisk(uuid: string, naam: string) {
    // Al weg bij een vorige poging: dan heeft de schijf zijn naam al.
    if ((await api(`${this.base}/server/${uuid}`, { headers: this.h(), okStatus: [404] })).status === 404) return;
    await this.renameDisk(await this.rootDisk(uuid), naam);
    await this.weg(uuid, false);
  }
  private async weg(uuid: string, metSchijf: boolean) {
    const stop = () => api(`${this.base}/server/${uuid}/stop`, { method: "POST", headers: this.h(), body: JSON.stringify({ stop_server: { stop_type: "hard", timeout: "60" } }), okStatus: [400, 404, 409] });
    if ((await stop()).status === 404) return;
    for (let i = 0; i < 100; i++) {
      const { json, status } = await api(`${this.base}/server/${uuid}`, { headers: this.h(), okStatus: [404] });
      if (status === 404 || json.server?.state === "stopped") break;
      // Een net gemaakte server is eerst nog bezig (maintenance) en weigert dan te stoppen: opnieuw vragen zodra hij draait.
      if (i % 5 === 4 && json.server?.state === "started") await stop();
      await new Promise((res) => setTimeout(res, 3000));
    }
    await api(`${this.base}/server/${uuid}${metSchijf ? "?storages=1&backups=delete" : ""}`, { method: "DELETE", headers: this.h(), okStatus: [404] });
  }
  /**
   * Dezelfde server en hetzelfde IP-adres, met een nieuwe, versleutelde schijf en een nieuw opstartscript
   * (developers.upcloud.com/1.3/8-servers, "Rebuild server"). De oude schijf blijft los in het account staan, zodat
   * `restoreDisk` hem terug kan zetten. Geeft de id van die oude schijf terug.
   */
  async rebuild(uuid: string, nodeId: string, userData: string): Promise<string> {
    const url = `${this.base}/server/${uuid}`, clone = await this.template();
    const disk = await this.rootDisk(uuid);
    const labels = ((await api(url, { headers: this.h() })).json.server?.labels?.label ?? []) as { key: string; value: string }[];
    try {
      // UpCloud weigert de eerste poging(en) vaak met "in state 'stopped'", terwijl de server juist uit hoort te staan. Waarom is
      // onbekend; dezelfde vraag lukt later wel (live-tests van 23-12-2026). Een geweigerde poging maakt de schijf al los, dus
      // tussendoor gaat die terug en start de server weer.
      for (let poging = 1; ; poging++) {
        await this.power(uuid, false);
        await new Promise((res) => setTimeout(res, UPC_REST_MS()));
        try {
          await api(`${url}/rebuild`, { method: "POST", headers: this.h(), body: JSON.stringify({ server_rebuild: { clone_source: clone, detach_disk: disk, delete_detached_disk: "no", encrypted: "yes", password_delivery: "none", user_data: userData } }) });
          break;
        } catch (e) {
          if (poging >= 5 || !/SERVER_STATE_ILLEGAL/.test((e as Error).message)) throw e;
          await this.restoreDisk(uuid, disk);
          await new Promise((res) => setTimeout(res, 4 * UPC_REST_MS()));
        }
      }
      await this.waitState(uuid, "stopped");
      const nieuw = await this.rootDisk(uuid);
      if (nieuw === disk) throw new Error("UpCloud heeft de schijf niet vervangen");
      await this.evenGroot(nieuw, disk);
      await api(url, { method: "PUT", headers: this.h(), body: JSON.stringify({ server: { labels: { label: [...labels.filter((l) => l.key !== "node"), { key: "node", value: nodeId }] } } }) });
    } catch (e) {
      await this.restoreDisk(uuid, disk).catch((t) => { throw new Error(`${(e as Error).message}. Ook de oude schijf terugzetten lukte niet: ${(t as Error).message}`); });
      throw new Error(`Vervangen lukte niet, de oude schijf zit er weer in: ${(e as Error).message}`);
    }
    await this.power(uuid, true);
    return disk;
  }
  /** De schijf van vóór `rebuild` terugzetten; de nieuwe schijf gaat weg. */
  async restoreDisk(uuid: string, old: string) {
    const url = `${this.base}/server/${uuid}`, now = await this.rootDisk(uuid).catch(() => null);
    await this.power(uuid, false);
    if (now !== old) {
      if (now) await api(`${url}/storage/detach`, { method: "POST", headers: this.h(), body: JSON.stringify({ storage_device: { address: (await this.device(uuid)).address } }) });
      await api(`${url}/storage/attach`, { method: "POST", headers: this.h(), body: JSON.stringify({ storage_device: { type: "disk", address: "virtio:0", storage: old, boot_disk: "1" } }) });
      if (now) await this.deleteDisk(now);
    }
    await this.power(uuid, true);
  }
  /** De losse schijf een herkenbare naam geven, zodat hij in UpCloud Hub en door `looseDisks` te vinden is. */
  renameDisk(disk: string, title: string) { return api(`${this.base}/storage/${disk}`, { method: "PUT", headers: this.h(), body: JSON.stringify({ storage: { title } }) }); }
  /** Schijven met precies deze naam die aan geen enkele server hangen. */
  async looseDisks(title: string): Promise<string[]> {
    const { json } = await api(`${this.base}/storage/private`, { headers: this.h() });
    const uit: string[] = [];
    for (const s of (json.storages?.storage ?? []) as { uuid: string; title: string; type: string }[]) {
      if (s.title !== title || s.type !== "normal") continue;
      const { json: d } = await api(`${this.base}/storage/${s.uuid}`, { headers: this.h() });
      if (!(d.storage?.servers?.server ?? []).length) uit.push(s.uuid);
    }
    return uit;
  }
  deleteDisk(disk: string) { return api(`${this.base}/storage/${disk}?backups=delete`, { method: "DELETE", headers: this.h(), okStatus: [404] }); }
  private async device(uuid: string) {
    const { json } = await api(`${this.base}/server/${uuid}`, { headers: this.h() });
    const d = ((json.server?.storage_devices?.storage_device ?? []) as { address: string; storage: string; type: string }[]).filter((x) => x.type === "disk");
    if (d.length !== 1) throw new Error("De schijf van de server is niet eenduidig te vinden");
    return d[0];
  }
  private async waitState(uuid: string, want: string) {
    for (let i = 0; i < 200; i++) {
      if ((await api(`${this.base}/server/${uuid}`, { headers: this.h() })).json.server?.state === want) return;
      await new Promise((res) => setTimeout(res, 3000));
    }
    throw new Error(`De server bleef te lang bezig (verwacht: ${want})`);
  }
  private async rootDisk(uuid: string) { return (await this.device(uuid)).storage; }
  schijf(uuid: string) { return this.rootDisk(uuid); }
  /** `rebuild` kent geen grootte. Is de nieuwe schijf kleiner dan de oude, dan groeit hij mee; de server moet daarvoor uit staan. */
  private async evenGroot(disk: string, als: string) {
    const maat = async (d: string) => Number((await api(`${this.base}/storage/${d}`, { headers: this.h() })).json.storage?.size) || 0;
    const wil = await maat(als);
    if (await maat(disk) >= wil) return;
    await api(`${this.base}/storage/${disk}`, { method: "PUT", headers: this.h(), body: JSON.stringify({ storage: { size: String(wil) } }) });
    if (await maat(disk) < wil) throw new Error("De nieuwe schijf bleef kleiner dan de oude");
  }
  /** Netjes uit (lukt dat niet binnen ongeveer twee en een halve minuut, dan hard) of weer aan, en wachten tot het zover is. */
  async power(uuid: string, on: boolean) {
    const url = `${this.base}/server/${uuid}`, want = on ? "started" : "stopped";
    for (let i = 0; i < 200; i++) {
      const state = (await api(url, { headers: this.h() })).json.server?.state;
      if (state === want) return;
      if (state === (on ? "stopped" : "started") && i % 10 === 0) await (on
        ? api(`${url}/start`, { method: "POST", headers: this.h(), body: "{}", okStatus: [409] })
        : api(`${url}/stop`, { method: "POST", headers: this.h(), body: JSON.stringify({ stop_server: { stop_type: i < 50 ? "soft" : "hard", timeout: "60" } }), okStatus: [409] }));
      await new Promise((res) => setTimeout(res, 3000));
    }
    throw new Error(`De server ging niet ${on ? "aan" : "uit"}`);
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
export async function upcloudPrices(f: Record<string, string>, zone: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const j = await getJson(`${upcBase(f)}/price`, { authorization: upcAuth(f) }).catch(() => null);
  const z = ((j?.prices?.zone ?? []) as Record<string, any>[]).find((x) => x.name === zone) ?? {};
  for (const [k, v] of Object.entries(z)) {
    if (k.startsWith("server_plan_") && typeof v?.price === "number") out[k.slice("server_plan_".length)] = Math.round(v.price * 672) / 100;
  }
  return out;
}

/** Per server en opslagplek, uit de blokken met `resources` (developers.upcloud.com/1.3/3-accounts). */
function upcloudDelen(x: unknown, uit: { id: string; naam: string; bedrag: number }[] = []): { id: string; naam: string; bedrag: number }[] {
  if (!x || typeof x !== "object") return uit;
  const o = x as { resources?: { resource_id?: string; amount?: number; details?: { plan?: string }[] }[] };
  if (Array.isArray(o.resources)) for (const r of o.resources) if (r.resource_id && typeof r.amount === "number" && r.amount > 0) uit.push({ id: r.resource_id, naam: r.details?.[0]?.plan || r.resource_id, bedrag: Math.round(r.amount * 100) / 100 });
  for (const v of Object.values(x)) upcloudDelen(v, uit);
  return uit;
}

/** GET /account: `credits` in centen. GET /account/billing/summary/<maand>: het verbruik in de munt van het account. */
async function upcloudAccount(f: Record<string, string>, month: string): Promise<AccountCosts> {
  if (f.api) return { spent: null, balance: null }; // het account van een Dienst is niet van deze cloud
  const h = { authorization: upcAuth(f) };
  const [a, b] = await Promise.all([look(`${upcBase(f)}/account`, h), look(`${upcBase(f)}/account/billing/summary/${month}`, h)]);
  if (!good(a.status) && !good(b.status)) throw new Error(failText(a));
  const credits = a.json?.account?.credits, bill = b.json?.billing ?? b.json;
  const euro = good(b.status) && bill?.currency === "EUR" && typeof bill.total_amount === "number";
  // Per soort (servers, opslag, …) een blok met eigen total_amount.
  const delen = euro ? Object.entries(bill as Record<string, { total_amount?: unknown }>).flatMap(([wat, x]) => (typeof x?.total_amount === "number" ? [{ wat, bedrag: x.total_amount }] : [])) : [];
  const stukken = euro ? upcloudDelen(bill) : [];
  return {
    balance: good(a.status) && typeof credits === "number" ? Math.round(credits) / 100 : null,
    spent: euro ? Math.round(bill.total_amount * 100) / 100 : null, posten: telPosten(delen).posten, ...(stukken.length ? { delen: stukken } : {}),
    ...(b.status === 401 || b.status === 403 ? { uitleg: "De sleutel van je cloud mag je verbruik bij UpCloud niet lezen. Maak het token met je hoofdaccount daar, of geef het subaccount toegang tot de facturen.", magNiet: true } : {}),
  };
}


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
    eigenAccount: (f, w) => serverAccount(f, w.cluster, w.wachtMs), isEigenAccount: isServerAccount,
    opruimen: { plek: WEG.upcloud, weg: (f, plek) => api(`${upcBase(f)}${plek}`, { method: "DELETE", headers: { authorization: upcAuth(f) } }) },
    onderdelen: (f, lees) => leesUpcloud((pad) => getJson(`${upcBase(f)}${pad}`, { authorization: upcAuth(f) }), lees),
    async fetchSizes(cfg, region) {
      const [j, prices] = await Promise.all([getJson(`${upcBase(cfg)}/plan`, { authorization: upcAuth(cfg) }), upcloudPrices(cfg, region)]);
      return (j.plans.plan as any[])
        // De kleinste Starters hebben minder schijf dan een server nodig heeft.
        .filter((p) => PAKKET.test(p.name) && (p.storage_size ?? STANDAARD) >= STANDAARD)
        .map((p) => ({ size: p.name, label: [`${p.core_number} vCPU, ${p.memory_amount / 1024} GB`, SOORT[PAKKET.exec(p.name)![1]]].filter(Boolean).join(", "), ramGb: p.memory_amount / 1024, cpus: p.core_number, monthly: NAGEKEKEN(p.name) ? prices[p.name] ?? null : null, ...(schijfsoort(p.name) === "standard" ? { traag: true } : {}) }))
        .sort((a, b) => a.ramGb - b.ramGb || a.cpus - b.cpus);
    },
    // Een plan heeft een schijf inbegrepen. Groter kan ook, maar kost extra; die prijs gebruiken we niet, dus dat bieden we niet aan.
    schijf: { kies: true, inbegrepen: async (cfg) => Object.fromEntries(((await getJson(`${upcBase(cfg)}/plan`, { authorization: upcAuth(cfg) })).plans.plan as { name: string; storage_size: number }[]).map((p) => [p.name, p.storage_size])) },
    check: upcloudCheck,
    account: upcloudAccount,
  },
  storage: {
    name: "UpCloud Object Storage",
    regions: [{ id: "europe-1", label: "Eigen endpoint (zie UpCloud-console)", country: "FI", endpoint: "" }],
    customEndpoint: true,
    keyHelp: "Maak een Object Storage-instantie; kopieer de endpoint-URL en een toegangssleutel.",
    maken: upcloudMaakt,
    // Afgerekend per instantie in stappen van 250 GB. We tellen alle opslag bij UpCloud als één instantie.
    pricePerGbMonth: null,
    priceStep: { gb: 250, price: 5 },
    priceInfo: { stepGb: 250, vat: "onbekend", checked: "2026-12-23", source: "https://upcloud.com/pricing/", note: "€ 5 per aangebroken 250 GB" },
  },
  // UpCloud heeft geen DNS-dienst.
};
