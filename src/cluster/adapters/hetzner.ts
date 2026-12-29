import type { CreateSpec, DnsProvider, Provider, ProviderAdapter, ServerInfo } from "./types.js";
import { api, getJson } from "./http.js";
import { L, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { grens } from "../../grens.js";
import { metSleutel } from "./slot.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesHetzner, leesHetznerDns } from "../onderdelen/bij/hetzner.js";

// ───────── Hetzner Cloud (Duitsland, Finland) ─────────

/** Basisadres: `api` (de serverproxy van een Eigen Cloud Dienst), EIGEN_HETZNER_API (tests) of de echte API. */
export const hzBase = (f: { api?: string } = {}) => (f.api || process.env.EIGEN_HETZNER_API || "https://api.hetzner.cloud/v1").replace(/\/+$/, "");

type Prijs = { net?: string; gross?: string };
/** Hetzner geeft elke prijs met en zonder btw. Wij rekenen overal zonder. */
const zonderBtw = (p: Prijs | undefined) => Number(p?.net ?? p?.gross);

export class HetznerProvider implements Provider {
  readonly name = "hetzner";
  private base: string;
  constructor(private cfg: { token: string; image?: string; sshKey?: string; api?: string }) { this.base = hzBase(cfg); }
  private h() {
    return { authorization: `Bearer ${this.cfg.token}`, "content-type": "application/json" };
  }
  country(region: string) {
    return region.startsWith("hel") ? "FI" : "DE";
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const body = {
      name: `${s.cluster}-${s.nodeId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 63),
      server_type: s.size,
      image: this.cfg.image ?? "ubuntu-24.04",
      location: s.region,
      user_data: metSleutel(s.userData),
      labels: { cluster: s.cluster, node: s.nodeId, kind: s.kind },
      public_net: { enable_ipv4: true, enable_ipv6: true },
      ...(this.cfg.sshKey ? { ssh_keys: [this.cfg.sshKey] } : {}),
    };
    const { json } = await api(`${this.base}/servers`, { method: "POST", headers: this.h(), body: JSON.stringify(body) });
    const srv = json.server;
    const v6net: string | undefined = srv.public_net?.ipv6?.ip;
    const price = (srv.server_type?.prices as { location: string; price_monthly: Prijs }[] | undefined)?.find((p) => p.location === s.region);
    return {
      serverId: String(srv.id),
      ipv4: srv.public_net?.ipv4?.ip,
      ipv6: v6net ? v6net.replace(/\/\d+$/, "").replace(/::$/, "::1") : undefined,
      monthlyCost: price ? zonderBtw(price.price_monthly) : undefined,
      country: this.country(s.region),
    };
  }
  async destroy(id: string) {
    await api(`${this.base}/servers/${id}`, { method: "DELETE", headers: this.h(), okStatus: [404] });
  }
  /** docs.hetzner.cloud, Server Actions: "reboot" vraagt het systeem zelf, "reset" trekt de stekker er even uit. Via de Dienst kan alleen "reboot". */
  async restart(id: string, hard = false) {
    const doe = (wat: string) => api(`${this.base}/servers/${id}/actions/${wat}`, { method: "POST", headers: this.h() });
    if (hard) await doe("reset").catch(() => doe("reboot")); else await doe("reboot");
  }
  /** Netjes uit (lukt dat niet binnen ongeveer een minuut, dan hard) of weer aan, en wachten tot het zover is. */
  async power(id: string, on: boolean) {
    const want = on ? "running" : "off";
    for (let i = 0; i < 100; i++) {
      const { status } = (await api(`${this.base}/servers/${id}`, { headers: this.h() })).json.server ?? {};
      if (status === want) return;
      // Zolang er nog iets loopt weigert Hetzner een nieuwe opdracht (423); de volgende keer weer.
      if (status === (on ? "off" : "running") && i % 10 === 0) await api(`${this.base}/servers/${id}/actions/${on ? "poweron" : i < 20 ? "shutdown" : "poweroff"}`, { method: "POST", headers: this.h(), okStatus: [409, 423] });
      await new Promise((res) => setTimeout(res, 3000));
    }
    throw new Error(`De server ging niet ${on ? "aan" : "uit"}`);
  }
  async list(cluster: string) {
    const out: { serverId: string; nodeId: string }[] = [];
    for (let page = 1; ; page++) {
      const { json } = await api(`${this.base}/servers?label_selector=${encodeURIComponent(`cluster=${cluster}`)}&per_page=50&page=${page}`, { headers: this.h() });
      for (const s of json.servers ?? []) out.push({ serverId: String(s.id), nodeId: s.labels?.node });
      if (!json.meta?.pagination?.next_page) break;
    }
    return out;
  }
  async setPtr(server: ServerInfo, hostname: string) {
    for (const ip of [server.ipv4, server.ipv6].filter(Boolean)) {
      await api(`${this.base}/servers/${server.serverId}/actions/change_dns_ptr`, { method: "POST", headers: this.h(), body: JSON.stringify({ ip, dns_ptr: hostname }) });
    }
  }
}

/** Hetzner DNS via de Cloud API (zones/rrsets). Controleer of je zone al naar de Cloud Console is gemigreerd. */
export class HetznerDns implements DnsProvider {
  constructor(readonly name: string, private cfg: { token: string; zone: string }) {}
  async setRecords(sub: string, type: string, values: string[], ttl: number) {
    const base = `${hzBase()}/zones/${this.cfg.zone}/rrsets`;
    const h = { authorization: `Bearer ${this.cfg.token}`, "content-type": "application/json" };
    const name = sub || "@";
    if (!values.length) {
      const r = await fetch(`${base}/${name}/${type}`, { signal: grens(), method: "DELETE", headers: h });
      if (!r.ok && r.status !== 404) throw new Error(`Hetzner DNS delete ${name}/${type}: ${r.status}`);
      return;
    }
    const records = values.map((value) => ({ value }));
    let r = await fetch(`${base}/${name}/${type}/actions/set_records`, { signal: grens(), method: "POST", headers: h, body: JSON.stringify({ records }) });
    if (r.status === 404) r = await fetch(base, { signal: grens(), method: "POST", headers: h, body: JSON.stringify({ name, type, ttl, records }) });
    if (!r.ok) throw new Error(`Hetzner DNS ${name}/${type}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
}

/**
 * Sinds september 2025 staat per plek of een formaat nog te bestellen is (docs.hetzner.cloud/changelog); de prijzen noemen ook
 * plekken waar dat niet meer kan. `available` telt niet mee: dat is alleen de voorraad van dit moment.
 */
const teBestellen = (t: { deprecation?: unknown; locations?: { name: string; deprecation?: unknown }[] }, region: string) => {
  if (!t.locations) return !t.deprecation;
  const l = t.locations.find((x) => x.name === region);
  return !!l && !l.deprecation;
};

// ───────── Sleutels controleren (alleen lezen) ─────────

const HZ_KEY = "Hetzner herkent dit token niet. Maak een nieuw token: Hetzner Console → je project → Beveiliging → API-tokens.";
/** Hetzner heeft geen API die laat zien of een token alleen mag lezen (docs.hetzner.com: Read = alleen GET). */
const HZ_RIGHTS = "Kan de aanbieder niet laten zien; blijkt bij het starten. Kies bij het maken van het token 'Lezen en schrijven'.";

/** GET /servers (inloggen en servers bekijken), GET /server_types (formaten en prijzen). */
async function hetznerCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const h = { authorization: `Bearer ${f.token}` };
  const s = await look(`${hzBase(f)}/servers?per_page=1`, h);
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  if (s.status === 401) return loginFailed(HZ_KEY, rest);
  if (!good(s.status)) return loginFailed(failText(s), rest);
  const t = await look(`${hzBase(f)}/server_types?per_page=50`, h);
  return [
    row("login", L.login, true), row("servers", L.servers, true),
    good(t.status) ? row("sizes", L.sizes, true, `${(t.json?.server_types ?? []).length} formaten`) : row("sizes", L.sizes, false, failText(t)),
    row("rights", L.rights, null, HZ_RIGHTS),
  ];
}

/** GET /zones?name=<zone> (Cloud API). */
async function hetznerDnsCheck(f: Record<string, string>, zone: string): Promise<KeyCheck[]> {
  const z = await look(`${hzBase()}/zones?${zone ? `name=${encodeURIComponent(zone)}` : "per_page=1"}`, { authorization: `Bearer ${f.token}` });
  const label = zone ? L.zone : L.zones;
  const rest: [string, string][] = [["zone", label], ["rights", L.dnsRights]];
  if (z.status === 401) return loginFailed(HZ_KEY, rest);
  if (!good(z.status)) return loginFailed(`${failText(z)}. Staat je DNS nog in de oude DNS-console? Verhuis de zone naar de Hetzner Console.`, rest);
  const found = (z.json?.zones ?? []).length > 0;
  return [
    row("login", L.login, true),
    !zone ? row("zone", label, true) : found ? row("zone", label, true, `${zone} gevonden`) : row("zone", label, false, `Maak eerst de zone ${zone} aan in de Hetzner Console → DNS`),
    row("rights", L.dnsRights, null, HZ_RIGHTS),
  ];
}

export const hetzner: ProviderAdapter = {
  id: "hetzner",
  name: "Hetzner Cloud",
  owner: "Hetzner Online GmbH (Duitsland)",
  home: "DE",
  signupUrl: "https://console.hetzner.com",
  keyHelp: "Hetzner Console → je project → Beveiliging → API-tokens → token met lezen en schrijven.",
  fields: [{ key: "token", label: "API-token (lezen en schrijven)", secret: true }],
  servers: {
    regions: [
      { id: "fsn1", label: "Falkenstein", country: "DE", city: "Falkenstein" },
      { id: "nbg1", label: "Neurenberg", country: "DE", city: "Neurenberg" },
      { id: "hel1", label: "Helsinki", country: "FI", city: "Helsinki" },
    ],
    create: (f) => new HetznerProvider(f as never),
    opruimen: { plek: WEG.hetzner, weg: (f, plek) => api(`${hzBase(f)}${plek}`, { method: "DELETE", headers: { authorization: `Bearer ${f.token}` } }) },
    onderdelen: (f, lees) => leesHetzner((pad) => getJson(`${hzBase(f)}${pad}`, { authorization: `Bearer ${f.token}` }), lees),
    async fetchSizes(cfg, region) {
      const j = await getJson(`${hzBase(cfg)}/server_types?per_page=50`, { authorization: `Bearer ${cfg.token}` });
      return (j.server_types as any[])
        .filter((t) => teBestellen(t, region) && t.architecture === "x86" && t.prices?.some((p: any) => p.location === region))
        .map((t) => ({ size: t.name, label: `${t.cores} vCPU, ${t.memory} GB`, ramGb: t.memory, cpus: t.cores, monthly: zonderBtw(t.prices.find((p: any) => p.location === region).price_monthly) }))
        .sort((a, b) => (a.monthly ?? 0) - (b.monthly ?? 0));
    },
    schijf: { inbegrepen: async (cfg) => Object.fromEntries(((await getJson(`${hzBase(cfg)}/server_types?per_page=50`, { authorization: `Bearer ${cfg.token}` })).server_types as { name: string; disk: number }[]).map((t) => [t.name, t.disk])) },
    check: hetznerCheck,
    accountUitleg: "Hetzner laat je verbruik alleen in de eigen console zien, niet aan andere programma's. Je cloud rekent het daarom zelf uit.",
    // Het vaste adres staat apart in de prijslijst (docs.hetzner.cloud, GET /pricing); een IPv6-adres is gratis.
    async fetchBij(cfg, region) {
      const j = await getJson(`${hzBase(cfg)}/pricing`, { authorization: `Bearer ${cfg.token}` });
      const p = zonderBtw((j.pricing?.primary_ips as any[] | undefined)?.find((x) => x.type === "ipv4")?.prices?.find((x: any) => x.location === region)?.price_monthly);
      return p > 0 ? p : null;
    },
    // Elk formaat heeft een eigen hoeveelheid verkeer naar buiten die erbij hoort (`included_traffic`, in bytes); daarboven geldt een prijs per TB van 2^40 bytes.
    async fetchVerkeer(cfg, region) {
      const j = await getJson(`${hzBase(cfg)}/pricing`, { authorization: `Bearer ${cfg.token}` }), vrij: Record<string, number> = {};
      let gb = 0;
      for (const t of (j.pricing?.server_types ?? []) as { name: string; prices?: { location: string; included_traffic?: number; price_per_tb_traffic?: Prijs }[] }[]) {
        const p = t.prices?.find((x) => x.location === region), per = zonderBtw(p?.price_per_tb_traffic);
        if (p?.included_traffic && per > 0) { vrij[t.name] = p.included_traffic / 1e9; gb = Math.max(gb, per / (2 ** 40 / 1e9)); }
      }
      return gb ? { gb, vrij } : null;
    },
  },
  storage: {
    name: "Hetzner Object Storage",
    regions: [
      { id: "fsn1", label: "Falkenstein", country: "DE", endpoint: "https://fsn1.your-objectstorage.com" },
      { id: "nbg1", label: "Neurenberg", country: "DE", endpoint: "https://nbg1.your-objectstorage.com" },
      { id: "hel1", label: "Helsinki", country: "FI", endpoint: "https://hel1.your-objectstorage.com" },
    ],
    keyHelp: "Cloud Console → je project → Object Storage → S3-sleutels aanmaken.",
    // Een vast bedrag per account met 1 TB opslag en 1 TB verkeer. Daarboven rekent Hetzner per TB-uur, iets minder dan nog een heel blok.
    pricePerGbMonth: null,
    priceStep: { gb: 1000, price: 6.49 },
    priceInfo: { stepGb: 1000, vat: "excl", checked: "2026-12-29", source: "https://www.hetzner.com/storage/object-storage/", note: "€ 6,49 per maand met 1 TB opslag en 1 TB verkeer, daarboven per TB-uur" },
  },
  dns: {
    name: "Hetzner DNS",
    keyHelp: "Hetzner Console → je project → Beveiliging → API-tokens. Maak de DNS-zone eerst aan (Console → DNS).",
    async connect(fields, zone) {
      const r = await fetch(`${hzBase()}/zones?name=${zone}`, { signal: grens(), headers: { authorization: `Bearer ${fields.token}` } });
      if (!r.ok) throw new Error("Hetzner accepteert dit token niet (of DNS staat nog in de oude DNS-console)");
      const j = (await r.json()) as { zones?: { authoritative_nameservers?: { assigned?: string[] } }[] };
      if (!j.zones?.length) throw new Error(`Maak eerst de zone ${zone} aan in de Hetzner Console → DNS`);
      return { nameservers: j.zones[0].authoritative_nameservers?.assigned ?? ["hydrogen.ns.hetzner.com", "oxygen.ns.hetzner.com", "helium.ns.hetzner.de"] };
    },
    create: (name, f, zone) => new HetznerDns(name, { token: f.token, zone }),
    onderdelen: (f, lees) => leesHetznerDns((pad) => getJson(`${hzBase()}${pad}`, { authorization: `Bearer ${f.token}` }), lees),
    check: hetznerDnsCheck,
    caddy: (f) => `dns hetzner ${f.token}`,
  },
};
