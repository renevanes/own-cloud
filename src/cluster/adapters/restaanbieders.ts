/**
 * cloudscale.ch (Zwitserland), en DigitalOcean, Vultr en Akamai (Verenigde Staten, met datacenters in Europa). De gedeelde code staat in rest.ts.
 * Hun prijslijsten zijn in dollars of Zwitserse frank. Die rekenen we niet om, want de koers beweegt; de eigenaar kan zelf een prijs invullen.
 */
import crypto from "node:crypto";
import type { ProviderAdapter, RegionInfo } from "./types.js";
import { naamVan, restServers, type RestWolk, type Vorm } from "./rest.js";
import { metSleutel } from "./slot.js";

const stad = (id: string, city: string, country: string): RegionInfo => ({ id, label: city, city, country });
const vorm = (size: string, cpus: number, ramGb: number, disk: number): Vorm => ({ size, label: `${cpus} vCPU, ${ramGb} GB`, ramGb, cpus, monthly: null, disk });
const DOLLARS = "Deze aanbieder rekent in dollars. Kijk voor je verbruik in je account daar.";
/** Zonder wachtwoord of sleutel maakt de aanbieder geen server. Niemand krijgt dit te zien, en inloggen van buiten staat dicht. */
const wegwerp = () => `Ec1-${crypto.randomBytes(24).toString("base64url")}`;

/** https://www.cloudscale.ch/en/api/v1 (nagekeken 27-12-2026). De schijf kies je zelf; 10 GB zit erbij. */
const cs: RestWolk = {
  id: "cloudscale", naam: "cloudscale.ch", basis: "https://api.cloudscale.ch/v1", pad: "/servers",
  plekken: [stad("rma1", "Zürich", "CH"), stad("lpg1", "Lupfig", "CH")],
  maak: async (s) => ({
    name: naamVan(s), zone: s.region, flavor: s.size, image: "ubuntu-24.04", volume_size_gb: Math.max(10, s.disk ?? 25), use_public_network: true, use_private_network: false, use_ipv6: true,
    password: wegwerp(), user_data: metSleutel(s.userData), tags: { cluster: s.cluster, node: s.nodeId, kind: s.kind },
  }),
  een: (j) => j,
  lees(s) {
    const a = (s.interfaces ?? []).filter((i: any) => i.type === "public").flatMap((i: any) => i.addresses ?? []) as { version: number; address: string }[];
    return { id: s.uuid, klaar: s.status === "running", ipv4: a.find((x) => x.version === 4)?.address, ipv6: a.find((x) => x.version === 6)?.address, labels: Object.entries(s.tags ?? {}).map(([k, v]) => `${k}:${v}`) };
  },
  lijst: (cluster) => `/servers?tag:cluster=${encodeURIComponent(cluster)}`, rijen: (j) => (Array.isArray(j) ? j : []), verder: () => "",
  herstart: () => ({ pad: "/reboot" }),
  formaten: async (vraag, region) => ((await vraag("GET", "/flavors")).json as any[]).filter((t) => !/gpu/i.test(t.slug) && (t.zones ?? []).some((z: { slug: string }) => z.slug === region)).map((t) => vorm(t.slug, t.vcpu_count, t.memory_gb, 0)),
  accountUitleg: "cloudscale.ch rekent in Zwitserse frank. Kijk voor je verbruik in je account daar.",
};

export const cloudscale: ProviderAdapter = {
  id: "cloudscale", name: "cloudscale.ch", owner: "cloudscale.ch AG (Zwitserland)", home: "CH", signupUrl: "https://control.cloudscale.ch",
  keyHelp: "cloudscale.ch Control Panel → API Tokens → nieuw token met schrijfrechten.",
  fields: [{ key: "token", label: "API-token (met schrijfrechten)", secret: true }],
  servers: restServers(cs, { kies: true }),
  storage: {
    name: "cloudscale.ch Object Storage",
    regions: [{ id: "rma", label: "Zürich", country: "CH", endpoint: "https://objects.rma.cloudscale.ch" }, { id: "lpg", label: "Lupfig", country: "CH", endpoint: "https://objects.lpg.cloudscale.ch" }],
    keyHelp: "cloudscale.ch Control Panel → Object Storage → maak een Objects User. Daar staan de toegangssleutel en de geheime sleutel.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://www.cloudscale.ch/en/pricing", note: "De prijslijst is in Zwitserse frank; niet omgerekend" },
  },
};

/** https://docs.digitalocean.com/reference/api/reference/droplets/ (nagekeken 27-12-2026) */
const oceaan: RestWolk = {
  id: "digitalocean", naam: "DigitalOcean", basis: "https://api.digitalocean.com/v2", pad: "/droplets",
  plekken: [stad("ams3", "Amsterdam", "NL"), stad("fra1", "Frankfurt", "DE"), stad("lon1", "Londen", "GB")],
  maak: async (s, tags) => ({ name: naamVan(s), region: s.region, size: s.size, image: "ubuntu-24-04-x64", ipv6: true, monitoring: false, with_droplet_agent: false, tags, user_data: metSleutel(s.userData) }),
  een: (j) => j.droplet,
  lees: (s) => ({ id: String(s.id), klaar: s.status === "active", ipv4: s.networks?.v4?.find((n: any) => n.type === "public")?.ip_address, ipv6: s.networks?.v6?.find((n: any) => n.type === "public")?.ip_address, labels: s.tags ?? [] }),
  lijst: (cluster, na) => `/droplets?tag_name=${encodeURIComponent(`cluster:${cluster}`)}&per_page=200&page=${na || 1}`, rijen: (j) => j.droplets ?? [],
  verder: (j) => /[?&]page=(\d+)/.exec(j.links?.pages?.next ?? "")?.[1] ?? "",
  herstart: (hard) => ({ pad: "/actions", body: { type: hard ? "power_cycle" : "reboot" } }),
  formaten: async (vraag, region) => ((await vraag("GET", "/sizes?per_page=200")).json.sizes as any[]).filter((t) => t.available && t.regions?.includes(region) && !/gpu/i.test(t.slug)).map((t) => vorm(t.slug, t.vcpus, Math.round((t.memory / 1024) * 10) / 10, t.disk)),
  accountUitleg: DOLLARS,
};

export const digitalocean: ProviderAdapter = {
  id: "digitalocean", name: "DigitalOcean", owner: "DigitalOcean Holdings, Inc. (Verenigde Staten)", home: "US", signupUrl: "https://cloud.digitalocean.com",
  keyHelp: "DigitalOcean → API → Tokens → Generate New Token. Kies Full Access en geen einddatum, of zet de einddatum in je agenda.",
  fields: [{ key: "token", label: "API-token", secret: true }],
  servers: restServers(oceaan),
  storage: {
    name: "DigitalOcean Spaces",
    regions: [{ id: "ams3", label: "Amsterdam", country: "NL", endpoint: "https://ams3.digitaloceanspaces.com" }, { id: "fra1", label: "Frankfurt", country: "DE", endpoint: "https://fra1.digitaloceanspaces.com" }, { id: "lon1", label: "Londen", country: "GB", endpoint: "https://lon1.digitaloceanspaces.com" }],
    keyHelp: "DigitalOcean → Spaces Object Storage → Access Keys → Create Access Key, met Full Access.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://docs.digitalocean.com/products/spaces/details/pricing", note: "De prijslijst is in dollars; niet omgerekend" },
  },
};

/** https://www.vultr.com/api/ (nagekeken 27-12-2026). Het opstartscript gaat er als base64 in. */
const gier: RestWolk = {
  id: "vultr", naam: "Vultr", basis: "https://api.vultr.com/v2", pad: "/instances",
  plekken: [stad("ams", "Amsterdam", "NL"), stad("fra", "Frankfurt", "DE"), stad("cdg", "Parijs", "FR"), stad("sto", "Stockholm", "SE"), stad("waw", "Warschau", "PL"), stad("mad", "Madrid", "ES"), stad("lhr", "Londen", "GB")],
  async maak(s, tags, vraag) {
    const os = ((await vraag("GET", "/os?per_page=500")).json.os as { id: number; name: string; arch: string }[]).find((o) => /^Ubuntu 24\.04 LTS x64$/i.test(o.name));
    if (!os) throw new Error("Vultr: Ubuntu 24.04 is er niet");
    return { region: s.region, plan: s.size, os_id: os.id, label: naamVan(s), hostname: naamVan(s), enable_ipv6: true, activation_email: false, backups: "disabled", tags, user_data: Buffer.from(s.userData).toString("base64") };
  },
  een: (j) => j.instance,
  lees: (s) => ({ id: s.id, klaar: s.status === "active", ipv4: s.main_ip && s.main_ip !== "0.0.0.0" ? s.main_ip : undefined, ipv6: s.v6_main_ip || undefined, labels: s.tags ?? [] }),
  lijst: (_c, na) => `/instances?per_page=500${na ? `&cursor=${encodeURIComponent(na)}` : ""}`, rijen: (j) => j.instances ?? [], verder: (j) => j.meta?.links?.next ?? "",
  herstart: () => ({ pad: "/reboot" }),
  formaten: async (vraag, region) => ((await vraag("GET", "/plans?per_page=500")).json.plans as any[]).filter((t) => t.locations?.includes(region) && /^(vc2|vhf|vhp|voc|vdc)/.test(t.id) && !/ipv6-only|-v6/.test(t.id)).map((t) => vorm(t.id, t.vcpu_count, Math.round((t.ram / 1024) * 10) / 10, t.disk)),
  accountUitleg: DOLLARS,
};

export const vultr: ProviderAdapter = {
  id: "vultr", name: "Vultr", owner: "The Constant Company, LLC (Verenigde Staten)", home: "US", signupUrl: "https://my.vultr.com",
  keyHelp: "Vultr → Account → API → Enable API. Zet bij Access Control alle adressen open (Allow All IPv4 en IPv6): je servers werken ook vanaf een nieuw adres.",
  fields: [{ key: "token", label: "API-sleutel", secret: true }],
  servers: restServers(gier),
  storage: {
    name: "Vultr Object Storage",
    regions: [{ id: "ams1", label: "Amsterdam", country: "NL", endpoint: "https://ams1.vultrobjects.com" }, { id: "ams2", label: "Amsterdam 2", country: "NL", endpoint: "https://ams2.vultrobjects.com" }, { id: "lhr1", label: "Londen", country: "GB", endpoint: "https://lhr1.vultrobjects.com" }],
    keyHelp: "Vultr → Cloud Storage → Object Storage → kies je opslag. Onder S3 Credentials staan de toegangssleutel en de geheime sleutel.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://www.vultr.com/products/object-storage/", note: "Vast bedrag per maand in dollars; niet omgerekend" },
  },
};

/** https://techdocs.akamai.com/linode-api/reference/post-linode-instance (nagekeken 27-12-2026) */
const akamaiWolk: RestWolk = {
  id: "akamai", naam: "Akamai (Linode)", basis: "https://api.linode.com/v4", pad: "/linode/instances",
  plekken: [stad("nl-ams", "Amsterdam", "NL"), stad("eu-central", "Frankfurt", "DE"), stad("fr-par", "Parijs", "FR"), stad("se-sto", "Stockholm", "SE"), stad("it-mil", "Milaan", "IT"), stad("es-mad", "Madrid", "ES"), stad("gb-lon", "Londen", "GB")],
  maak: async (s, tags) => ({ region: s.region, type: s.size, image: "linode/ubuntu24.04", label: naamVan(s), root_pass: wegwerp(), booted: true, tags, metadata: { user_data: Buffer.from(s.userData).toString("base64") } }),
  een: (j) => j,
  lees: (s) => ({ id: String(s.id), klaar: ["running", "booting"].includes(s.status), ipv4: s.ipv4?.[0], ipv6: s.ipv6?.split("/")[0]?.toLowerCase(), labels: s.tags ?? [] }),
  lijst: (_c, na) => `/linode/instances?page_size=500&page=${na || 1}`, rijen: (j) => j.data ?? [], verder: (j) => (j.page < j.pages ? String(j.page + 1) : ""),
  herstart: () => ({ pad: "/reboot" }),
  formaten: async (vraag) => ((await vraag("GET", "/linode/types?page_size=500")).json.data as any[]).filter((t) => ["nanode", "standard", "dedicated", "highmem"].includes(t.class)).map((t) => vorm(t.id, t.vcpus, Math.round((t.memory / 1024) * 10) / 10, Math.round(t.disk / 1024))),
  accountUitleg: DOLLARS,
};

export const akamai: ProviderAdapter = {
  id: "akamai", name: "Akamai (Linode)", owner: "Akamai Technologies, Inc. (Verenigde Staten)", home: "US", signupUrl: "https://cloud.linode.com",
  keyHelp: "Akamai Cloud Manager → je profiel → API Tokens → Create A Personal Access Token, met Read/Write bij Linodes. Zet de einddatum in je agenda.",
  fields: [{ key: "token", label: "API-token (Read/Write bij Linodes)", secret: true }],
  servers: restServers(akamaiWolk),
  storage: {
    name: "Akamai Object Storage",
    regions: [{ id: "fr-par-1", label: "Parijs", country: "FR", endpoint: "https://fr-par-1.linodeobjects.com" }, { id: "eu-central-1", label: "Frankfurt", country: "DE", endpoint: "https://eu-central-1.linodeobjects.com" }],
    keyHelp: "Akamai Cloud Manager → Object Storage → Access Keys → Create Access Key.",
    pricePerGbMonth: null, priceInfo: { vat: "excl", checked: "2026-12-27", source: "https://techdocs.akamai.com/cloud-computing/docs/object-storage-pricing.md", note: "De prijslijst is in dollars; niet omgerekend" },
  },
};
