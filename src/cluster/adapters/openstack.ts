/**
 * OpenStack: de open software waar veel Europese aanbieders op draaien. Eén keer gebouwd, gebruikt door TransIP (transip.ts), Leaseweb
 * (leaseweb.ts) en elke aanbieder die de eigenaar zelf toevoegt (aanbiedereigen.ts).
 *
 * Inloggen gaat bij Keystone (v3). Dat geeft een token en een lijst met de adressen van de andere onderdelen per regio: Nova maakt servers,
 * Neutron regelt het netwerk en Glance heeft de systeembestanden. Naslag: https://docs.openstack.org/api-ref/
 *
 * Een plek is "REGIO" of "REGIO@ZONE" (een zone is een datacenter binnen de regio). Het nummer van een server is "REGIO/uuid".
 */
import crypto from "node:crypto";
import type { CreateSpec, Provider, RegionInfo, ServerInfo, ServersCapability, SizeOption } from "./types.js";
import { OPEN_PORTS, sleep } from "./http.js";
import { L, RIGHTS_HIDDEN, loginFailed, row, type KeyCheck } from "./check.js";
import { metSleutel } from "./slot.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesOpenstack } from "../onderdelen/bij/openstack.js";

/** Wachten tot een nieuwe server draait (tests zetten pollMs op 0). */
export const openstackTiming = { pollMs: 5000, polls: 60 };

export interface Reactie { status: number; tekst: string; kop(naam: string): string | null }
export type Haal = (url: string, o: { method: string; headers: Record<string, string>; body?: string }) => Promise<Reactie>;
const gewoon: Haal = async (url, o) => {
  // Nooit doorverwijzen: het wachtwoord of token zou dan bij een ander terechtkomen.
  const r = await fetch(url, { ...o, redirect: "manual", signal: AbortSignal.timeout(60_000) });
  return { status: r.status, tekst: await r.text(), kop: (n) => r.headers.get(n) };
};

/** Een servertype (flavor). `disk` 0: er zit geen schijf bij, die komt er dan los bij. */
export interface Vorm { id: string; name: string; ram: number; vcpus: number; disk: number }

/** Wat per aanbieder verschilt. */
export interface Wolk {
  id: string;
  naam: string;
  /** Het adres van Keystone, met of zonder /v3. */
  adres(f: Record<string, string>): string;
  inlog(f: Record<string, string>): Inlog;
  plekken: RegionInfo[];
  /** Netwerken waar een server rechtstreeks aan hangt; het eerste geeft het IPv4-adres. */
  netwerken?: string[];
  /** Hier kan een server alleen een eigen netwerk krijgen met een los (zwevend) adres ervoor. */
  zwevend?: boolean;
  /** Prijs per maand in euro, of null als die niet bekend is. OpenStack geeft zelf geen prijzen door. */
  prijs?(v: Vorm, plek: string): number | null;
  /** Wat er per server los bij komt (een vast adres, de gewone schijf), in euro per maand. */
  bij?: number;
  /** Verzoeken via een andere weg (aanbiedereigen.ts: nooit naar het eigen netwerk). */
  haal?: Haal;
}

export type Inlog = { appId: string; appSecret: string } | { username: string; password: string; domein: string; /** Naam of nummer. */ project: string; projectDomein?: string };

const isNummer = (p: string) => /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(p);
/** Het verzoek waarmee je bij Keystone een token krijgt. */
function inlogVraag(i: Inlog) {
  if ("appId" in i) return { auth: { identity: { methods: ["application_credential"], application_credential: { id: i.appId, secret: i.appSecret } } } };
  return { auth: {
    identity: { methods: ["password"], password: { user: { name: i.username, domain: { name: i.domein }, password: i.password } } },
    scope: { project: isNummer(i.project) ? { id: i.project } : { name: i.project, domain: { name: i.projectDomein || i.domein } } },
  } };
}

export class OpenStackError extends Error { constructor(message: string, readonly status: number) { super(message); } }

interface Onderdeel { type: string; endpoints: { interface: string; region_id?: string; region?: string; url: string }[] }
interface Sessie { token: string; tot: number; onderdelen: Onderdeel[]; project: string; gebruiker: string; rollen: string[] }
const sessies = new Map<string, Sessie>();
/** Alleen voor tests. */
export const vergeetSessies = () => sessies.clear();

/** Alleen https (bij een eigen `haal` keurt die het adres); het pad zonder schuine streep aan het eind. */
function veilig(url: string, { naam, haal }: Wolk) {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new OpenStackError(`${naam}: het adres om in te loggen klopt niet`, 400); }
  if ((u.protocol !== "https:" && !haal) || u.username || u.password) throw new OpenStackError(`${naam}: het adres moet met https:// beginnen`, 400);
  return u.origin + u.pathname.replace(/\/+$/, "");
}

const json = (t: string): any => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
/** Alle onderdelen van OpenStack geven een fout als { "<soort>": { "message": "…" } }. */
const bericht = (t: string) => String(Object.values(json(t) ?? {}).map((x) => (x as { message?: unknown } | null)?.message).find((m) => typeof m === "string") ?? "").slice(0, 200);

/** De verbinding met één account: inloggen, en vragen stellen aan een onderdeel in een regio. */
/** Schijven (Cinder) heten bij de een "block-storage" en bij de ander "volumev3". */
type Dienst = "compute" | "network" | "image" | "volume";
class Verbinding {
  private haal: Haal;
  constructor(private w: Wolk, private f: Record<string, string>) { this.haal = w.haal ?? gewoon; }
  /** Pas bij het eerste verzoek: een adres dat niet klopt geeft dan een gewone foutmelding. */
  private get sleutel() { return crypto.createHash("sha256").update(JSON.stringify([this.w.id, this.w.adres(this.f), this.w.inlog(this.f)])).digest("hex"); }
  async sessie(): Promise<Sessie> {
    const { sleutel } = this, oud = sessies.get(sleutel);
    if (oud && oud.tot > Date.now()) return oud;
    const { naam } = this.w, basis = veilig(this.w.adres(this.f), this.w), url = `${/\/v3$/.test(basis) ? basis : `${basis}/v3`}/auth/tokens`;
    const r = await this.haal(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(inlogVraag(this.w.inlog(this.f))) });
    if (r.status === 401) throw new OpenStackError(`${naam} herkent deze gegevens niet. Kijk de gebruikersnaam, het wachtwoord en het project na.`, 401);
    const t = json(r.tekst)?.token, token = r.kop("x-subject-token");
    if (r.status !== 201 || !token || !t) throw new OpenStackError(`${naam}: inloggen lukt nu niet (fout ${r.status}${bericht(r.tekst) ? `: ${bericht(r.tekst)}` : ""})`, r.status);
    if (!Array.isArray(t.catalog) || !t.project?.id) throw new OpenStackError(`${naam}: deze gebruiker hoort niet bij dit project`, 403);
    const einde = Date.parse(t.expires_at ?? "") || Date.now() + 3600_000;
    const s: Sessie = { token, tot: einde - 5 * 60_000, onderdelen: t.catalog, project: t.project.id, gebruiker: String(t.user?.id ?? ""), rollen: (t.roles ?? []).map((x: { name?: string }) => String(x.name ?? "").toLowerCase()) };
    sessies.set(sleutel, s);
    return s;
  }
  /** De sleutel voor de opslag (S3) van dit project, op naam van deze gebruiker. Is die er al, dan die: anders komt er bij elke poging een bij. */
  async s3Sleutel() {
    const { naam } = this.w, basis = veilig(this.w.adres(this.f), this.w);
    const vraag = async (method: string, body?: unknown) => {
      for (let keer = 0; ; keer++) {
        const { token, gebruiker } = await this.sessie();
        const r = await this.haal(`${/\/v3$/.test(basis) ? basis : `${basis}/v3`}/users/${encodeURIComponent(gebruiker)}/credentials/OS-EC2`, { method, headers: { "x-auth-token": token, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
        if (r.status !== 401 || keer) return r;
        sessies.delete(this.sleutel);
      }
    };
    const { project } = await this.sessie(), al = await vraag("GET"), lijst = al.status === 200 ? json(al.tekst)?.credentials : null;
    let c = Array.isArray(lijst) ? lijst.find((x) => x?.tenant_id === project && x.access && x.secret) : null;
    if (!c) {
      const r = await vraag("POST", { tenant_id: project }); c = json(r.tekst)?.credential;
      if (r.status !== 201 || !c?.access || !c.secret) throw new OpenStackError(`${naam}: ${bericht(r.tekst) || "een sleutel voor de opslag maken lukt niet"}`, r.status);
    }
    return { toegang: String(c.access), geheim: String(c.secret) };
  }
  /** De regio's waar dit account servers kan maken. */
  async regios() {
    const c = (await this.sessie()).onderdelen.filter((o) => o.type === "compute").flatMap((o) => o.endpoints).filter((e) => e.interface === "public");
    return [...new Set(c.map((e) => e.region_id ?? e.region ?? "").filter(Boolean))];
  }
  private async adres(type: Dienst, regio: string) {
    const c = (await this.sessie()).onderdelen.filter((o) => o.type === type || (type === "volume" && /^(block-storage|volumev3)$/.test(o.type))).flatMap((o) => o.endpoints).filter((e) => e.interface === "public");
    const e = c.find((x) => (x.region_id ?? x.region) === regio);
    if (!e) throw new OpenStackError(`${this.w.naam} kent de locatie ${regio} niet`, 404);
    const u = veilig(e.url, this.w);
    // Nova staat met versie in de lijst; bij Neutron en Glance hangt het van de aanbieder af.
    return type === "network" ? u.replace(/\/v2(\.0)?$/, "") + "/v2.0" : type === "image" ? u.replace(/\/v2(\.\d+)?$/, "") + "/v2" : u;
  }
  async vraag(type: Dienst, regio: string, method: string, pad: string, body?: unknown, ook: number[] = []): Promise<{ status: number; json: any }> {
    for (let keer = 0; ; keer++) {
      const url = (await this.adres(type, regio)) + pad, { token } = await this.sessie();
      const r = await this.haal(url, { method, headers: { "x-auth-token": token, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (r.status === 401 && !keer) { sessies.delete(this.sleutel); continue; }
      if ((r.status >= 200 && r.status < 300) || ook.includes(r.status)) return { status: r.status, json: json(r.tekst) ?? {} };
      throw new OpenStackError(this.uitleg(r.status, bericht(r.tekst)), r.status);
    }
  }
  private uitleg(status: number, m: string) {
    const erbij = m ? ` (${m})` : "";
    if (/quota|exceeded/i.test(m)) return `${this.w.naam}: je account zit aan zijn grens. Vraag daar om meer ruimte${erbij}.`;
    if (status === 403) return `${this.w.naam}: deze gebruiker mag dit niet${erbij}`;
    return `${this.w.naam}: ${m || `fout ${status}`}`;
  }
}

const NAAM = "eigen-cloud";
const plek = (region: string) => { const [regio, zone] = region.split("@"); return { regio, zone }; };
const huis = (ip: string) => /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip);
/** DNS4EU (ongefilterd) en Quad9: allebei Europees, van twee bedrijven. Alleen voor een netwerk dat we zelf maken. */
const NAAMSERVERS = ["86.54.11.100", "9.9.9.9"];

interface Net { id: string; name: string; status?: string; shared?: boolean; "router:external"?: boolean }
interface Beeld { id: string; name: string; status: string; visibility?: string; owner?: string; created_at?: string; min_disk?: number; os_distro?: string; os_version?: string; architecture?: string }
interface NovaServer { id: string; status?: string; metadata?: Record<string, string>; fault?: { message?: string }; addresses?: Record<string, { addr: string; version: number }[]>; "OS-EXT-STS:task_state"?: string | null }

export class OpenStackProvider implements Provider {
  readonly name: string;
  private v: Verbinding;
  constructor(private w: Wolk, private f: Record<string, string>) {
    this.name = w.id;
    this.v = new Verbinding(w, f);
  }
  country(region: string) { return this.w.plekken.find((r) => r.id === region)?.country ?? this.w.plekken[0]?.country ?? ""; }

  async vormen(regio: string): Promise<Vorm[]> {
    const uit: Vorm[] = [];
    for (let na = ""; ;) {
      const { json: j } = await this.v.vraag("compute", regio, "GET", `/flavors/detail?limit=200${na ? `&marker=${encodeURIComponent(na)}` : ""}`);
      const l = (j.flavors ?? []) as (Vorm & { "os-flavor-access:is_public"?: boolean })[];
      uit.push(...l.filter((x) => !/gpu|windows|metal/i.test(x.name)).map((x) => ({ id: String(x.id), name: x.name, ram: x.ram, vcpus: x.vcpus, disk: x.disk ?? 0 })));
      if (!l.length || !(j.flavors_links ?? []).some((x: { rel: string }) => x.rel === "next")) return uit;
      na = String(l[l.length - 1].id);
    }
  }

  /** Ubuntu 24.04 van de aanbieder zelf: het nieuwste, zonder extra's. */
  private async beeld(regio: string): Promise<Beeld> {
    const lijst: Beeld[] = [], wens = this.f.image?.trim();
    for (let pad = "/images?status=active&limit=200"; pad;) {
      const { json: j } = await this.v.vraag("image", regio, "GET", pad);
      lijst.push(...(j.images ?? []));
      const vraag = String(j.next ?? "").split("?")[1];
      pad = vraag && (j.images ?? []).length ? `/images?${vraag}` : "";
    }
    const { project } = await this.v.sessie();
    // Wat een andere klant met iedereen deelt telt niet mee: daar kan van alles in zitten.
    const eigen = lijst.filter((b) => b.visibility === "public" || b.owner === project);
    const goed = wens ? eigen.filter((b) => b.name === wens || b.id === wens)
      : eigen.filter((b) => (/ubuntu([\s._-]*server)?[\s._-]*(noble[\s._-]*)?24[\s._-]?04/i.test(b.name) || (b.os_distro === "ubuntu" && /^24\.04/.test(b.os_version ?? "")))
        && !/arm|aarch64|gpu|nvidia|cuda|docker|plesk|cpanel/i.test(`${b.name} ${b.architecture ?? ""}`));
    goed.sort((a, b) => Number(b.visibility === "public") - Number(a.visibility === "public") || (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    if (!goed[0]) throw new OpenStackError(`${this.w.naam}: ${wens || "Ubuntu 24.04"} is er niet in ${regio}`, 404);
    return goed[0];
  }

  /** De deur: van buiten komen alleen mail, web en het verkeer tussen de servers binnen. Ontbreekt er een regel, dan komt die er alsnog bij. */
  private async deur(regio: string) {
    const vraag = (m: string, p: string, b?: unknown, ook?: number[]) => this.v.vraag("network", regio, m, p, b, ook);
    type Groep = { id: string; name: string; security_group_rules?: { direction: string; ethertype: string; protocol: string | null; port_range_min: number | null }[] };
    const groep: Groep = ((await vraag("GET", `/security-groups?name=${NAAM}`)).json.security_groups as Groep[] ?? []).find((g) => g.name === NAAM)
      ?? (await vraag("POST", "/security-groups", { security_group: { name: NAAM, description: "Eigen Cloud: mail, web en verkeer tussen de servers" } })).json.security_group;
    const er = new Set((groep.security_group_rules ?? []).filter((r) => r.direction === "ingress").map((r) => `${r.ethertype}/${r.protocol}/${r.port_range_min ?? ""}`));
    for (const [ethertype, remote_ip_prefix, icmp] of [["IPv4", "0.0.0.0/0", "icmp"], ["IPv6", "::/0", "ipv6-icmp"]]) {
      for (const port of [...OPEN_PORTS, null]) {
        const protocol = port ? "tcp" : icmp;
        if (er.has(`${ethertype}/${protocol}/${port ?? ""}`)) continue;
        await vraag("POST", "/security-group-rules", { security_group_rule: { security_group_id: groep.id, direction: "ingress", ethertype, protocol, remote_ip_prefix, ...(port ? { port_range_min: port, port_range_max: port } : {}) } }, [409]);
      }
    }
    return NAAM;
  }

  /** Waar de server aan hangt. `buiten`: het netwerk waar zijn losse adres vandaan komt; `proef`: kan ook geweigerd worden, dan volgt `eigenNet`. */
  private async netwerk(regio: string): Promise<{ in: string[]; buiten?: string; proef?: Net }> {
    const alle = ((await this.v.vraag("network", regio, "GET", "/networks")).json.networks ?? []) as Net[];
    const zelf = (this.f.netwerk ?? "").split(",").map((x) => x.trim()).filter(Boolean), wens = zelf.length ? zelf : this.w.netwerken ?? [];
    const gekozen = wens.map((n) => alle.find((x) => x.id === n || x.name === n));
    if (gekozen[0]) return { in: gekozen.flatMap((n) => (n ? [n.id] : [])) };
    if (zelf.length) throw new OpenStackError(`${this.w.naam}: het netwerk ${zelf[0]} bestaat niet in ${regio}`, 404);
    const buiten = alle.filter((n) => n["router:external"] && (n.status ?? "ACTIVE") === "ACTIVE").sort((a, b) => Number(/v6/i.test(a.name)) - Number(/v6/i.test(b.name)));
    if (!buiten.length) throw new OpenStackError(`${this.w.naam}: er is in ${regio} geen netwerk naar internet`, 404);
    const open = this.w.zwevend ? undefined : buiten.find((n) => n.shared);
    return open ? { in: [open.id], proef: open } : this.eigenNet(regio, buiten[0], alle);
  }
  /** Een eigen netwerk met een router ervoor. Alle servers in deze regio delen het. */
  private async eigenNet(regio: string, buiten: Net, alle?: Net[]): Promise<{ in: string[]; buiten: string }> {
    const vraag = async (m: string, p: string, b?: unknown) => (await this.v.vraag("network", regio, m, p, b)).json;
    alle ??= (await vraag("GET", "/networks")).networks as Net[];
    const net: Net = alle.find((n) => n.name === NAAM && !n["router:external"]) ?? (await vraag("POST", "/networks", { network: { name: NAAM } })).network;
    const deel = (await vraag("GET", `/subnets?network_id=${net.id}`)).subnets?.[0]
      ?? (await vraag("POST", "/subnets", { subnet: { name: NAAM, network_id: net.id, ip_version: 4, cidr: "10.77.0.0/24", dns_nameservers: NAAMSERVERS } })).subnet;
    const router = (await vraag("GET", `/routers?name=${NAAM}`)).routers?.find((r: { name: string }) => r.name === NAAM)
      ?? (await vraag("POST", "/routers", { router: { name: NAAM, external_gateway_info: { network_id: buiten.id } } })).router;
    if (!router.external_gateway_info) await vraag("PUT", `/routers/${router.id}`, { router: { external_gateway_info: { network_id: buiten.id } } });
    if (!(await vraag("GET", `/ports?device_id=${router.id}&network_id=${net.id}`)).ports?.length) await vraag("PUT", `/routers/${router.id}/add_router_interface`, { subnet_id: deel.id });
    return { in: [net.id], buiten: router.external_gateway_info?.network_id ?? buiten.id };
  }
  /** Losse adressen van deze server; aan de omschrijving te zien, zodat we nooit een adres van iets anders weghalen. */
  private async losseAdressen(regio: string, id: string) {
    const l = (await this.v.vraag("network", regio, "GET", "/floatingips")).json.floatingips as { id: string; description?: string }[] ?? [];
    return l.filter((x) => x.description === `${NAAM} ${id}`);
  }

  async create(s: CreateSpec): Promise<ServerInfo> {
    const { regio, zone } = plek(s.region), { naam } = this.w;
    // Niet ingepakt: de server leest zijn sleutel na een herstart als tekst terug (slot.ts).
    const user_data = Buffer.from(metSleutel(s.userData)).toString("base64");
    if (user_data.length > 65_535) throw new OpenStackError(`${naam}: het opstartscript is te groot`, 400);
    const vorm = (await this.vormen(regio)).find((x) => x.name === s.size);
    if (!vorm) throw new OpenStackError(`${naam}: ${s.size} is er niet in ${regio}`, 404);
    const beeld = await this.beeld(regio), groep = await this.deur(regio);
    // Zit er geen schijf bij, of te weinig, dan start hij van een losse schijf die met de server mee verdwijnt.
    const gb = vorm.disk >= (s.disk ?? 1) ? 0 : Math.max(s.disk ?? (Number(this.f.diskGb) || 25), beeld.min_disk ?? 0);
    const maak = async (ids: string[]) => (await this.v.vraag("compute", regio, "POST", "/servers", { server: {
      name: `${s.cluster}-${s.nodeId}`, flavorRef: vorm.id,
      ...(gb ? { block_device_mapping_v2: [{ boot_index: 0, uuid: beeld.id, source_type: "image", destination_type: "volume", volume_size: gb, delete_on_termination: true }] } : { imageRef: beeld.id }),
      networks: ids.map((uuid) => ({ uuid })), security_groups: [{ name: groep }], metadata: { cluster: s.cluster, node: s.nodeId, kind: s.kind },
      user_data, config_drive: true, ...(zone ? { availability_zone: zone } : {}),
    } })).json.server.id as string;
    let net = await this.netwerk(regio), id: string;
    try { id = await maak(net.in); } catch (e) {
      // Bij sommige aanbieders mag een server niet rechtstreeks aan het netwerk naar internet.
      if (!net.proef || ![400, 403].includes((e as OpenStackError).status) || !/network/i.test((e as Error).message)) throw e;
      net = await this.eigenNet(regio, net.proef);
      id = await maak(net.in);
    }
    const serverId = `${regio}/${id}`;
    try {
      let server: NovaServer = { id };
      for (let i = 0; server.status !== "ACTIVE"; i++) {
        if (server.status === "ERROR") throw new OpenStackError(`${naam}: de server kon niet starten${server.fault?.message ? ` (${server.fault.message.slice(0, 160)})` : ""}`, 500);
        if (i >= openstackTiming.polls) throw new OpenStackError(`${naam}: het starten van de server duurt te lang`, 504);
        await sleep(openstackTiming.pollMs);
        server = (await this.v.vraag("compute", regio, "GET", `/servers/${id}`)).json.server;
      }
      const adressen = Object.values(server.addresses ?? {}).flat();
      let ipv4 = adressen.find((a) => a.version === 4 && !huis(a.addr))?.addr;
      const ipv6 = adressen.find((a) => a.version === 6 && !/^f[cde]/i.test(a.addr))?.addr;
      if (!ipv4 && net.buiten) {
        const poort = (await this.v.vraag("network", regio, "GET", `/ports?device_id=${id}`)).json.ports?.[0]?.id;
        ipv4 = (await this.v.vraag("network", regio, "POST", "/floatingips", { floatingip: { floating_network_id: net.buiten, port_id: poort, description: `${NAAM} ${id}` } })).json.floatingip.floating_ip_address;
      }
      if (!ipv4) throw new OpenStackError(`${naam}: de server kreeg geen adres op internet`, 500);
      return { serverId, ipv4, ...(ipv6 ? { ipv6 } : {}), country: this.country(s.region) };
    } catch (e) {
      await this.destroy(serverId).catch(() => {});
      throw e;
    }
  }
  async destroy(serverId: string) {
    const [regio, id] = serverId.split("/");
    await this.v.vraag("compute", regio, "DELETE", `/servers/${encodeURIComponent(id)}`, undefined, [404]);
    for (const a of await this.losseAdressen(regio, id)) await this.v.vraag("network", regio, "DELETE", `/floatingips/${a.id}`, undefined, [404]);
  }
  async restart(serverId: string, hard = false) {
    const [regio, id] = serverId.split("/");
    await this.v.vraag("compute", regio, "POST", `/servers/${encodeURIComponent(id)}/action`, { reboot: { type: hard ? "HARD" : "SOFT" } });
  }
  /** Alle regio's van het account, ook een die je uit hebt gezet. Eén regio met een storing breekt de lijst niet. */
  async list(cluster: string) {
    const per = await Promise.allSettled((await this.v.regios()).map((r) => this.inRegio(r, cluster)));
    const mis = per.find((p) => p.status === "rejected");
    if (mis && !per.some((p) => p.status === "fulfilled")) throw mis.reason;
    return per.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  }
  private async inRegio(regio: string, cluster: string) {
    const uit: { serverId: string; nodeId: string }[] = [];
    for (let na = ""; ;) {
      const { json: j } = await this.v.vraag("compute", regio, "GET", `/servers/detail?limit=200${na ? `&marker=${encodeURIComponent(na)}` : ""}`), l = (j.servers ?? []) as NovaServer[];
      for (const s of l) if (s.metadata?.cluster === cluster && !/deleted/i.test(s.status ?? "") && s["OS-EXT-STS:task_state"] !== "deleting") uit.push({ serverId: `${regio}/${s.id}`, nodeId: s.metadata.node ?? "" });
      if (!l.length || !(j.servers_links ?? []).some((x: { rel: string }) => x.rel === "next")) return uit;
      na = l[l.length - 1].id;
    }
  }

  /** Welke plekken dit account heeft: elke regio, en per regio de zones als dat er meer dan één zijn. */
  async plekken(): Promise<string[]> {
    const uit: string[] = [];
    for (const regio of await this.v.regios()) {
      const z = ((await this.v.vraag("compute", regio, "GET", "/os-availability-zone", undefined, [403, 404, 500])).json.availabilityZoneInfo ?? []) as { zoneName: string; zoneState?: { available?: boolean } }[];
      const zones = z.filter((x) => x.zoneState?.available !== false && x.zoneName !== regio).map((x) => x.zoneName);
      uit.push(...(zones.length > 1 ? zones.map((x) => `${regio}@${x}`) : [regio]));
    }
    return uit;
  }
  async rollen() { return (await this.v.sessie()).rollen; }
  async servers(regio: string) { await this.v.vraag("compute", regio, "GET", "/servers?limit=1"); }
}

async function formaten(w: Wolk, f: Record<string, string>, region: string): Promise<SizeOption[]> {
  const l = (await new OpenStackProvider(w, f).vormen(plek(region).regio)).map((v): SizeOption => {
    const ramGb = Math.round((v.ram / 1024) * 10) / 10;
    return { size: v.name, label: `${v.vcpus} vCPU, ${ramGb} GB`, ramGb, cpus: v.vcpus, monthly: w.prijs?.(v, region) ?? null };
  });
  if (!l.length) throw new Error(`${w.naam} geeft hier geen formaten`);
  return l.sort((a, b) => Number(a.monthly === null) - Number(b.monthly === null) || (a.monthly ?? 0) - (b.monthly ?? 0) || a.ramGb - b.ramGb || a.size.localeCompare(b.size));
}

/** Inloggen, servers en formaten bekijken in de eerste locatie, en de rol van de gebruiker. Alleen lezen. */
async function controle(w: Wolk, f: Record<string, string>): Promise<KeyCheck[]> {
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]], mis = (e: unknown) => (e as Error).message.slice(0, 240);
  const p = new OpenStackProvider(w, f);
  let rollen: string[], eerste: string;
  try { rollen = await p.rollen(); eerste = w.plekken[0]?.id ?? (await p.plekken())[0] ?? ""; } catch (e) { return loginFailed(mis(e), rest); }
  const uit = [row("login", L.login, true)];
  try { await p.servers(plek(eerste).regio); uit.push(row("servers", L.servers, true)); } catch (e) { uit.push(row("servers", L.servers, false, mis(e))); }
  try { const n = await formaten(w, f, eerste); uit.push(row("sizes", L.sizes, true, `${n.length} formaten${n.every((x) => x.monthly === null) ? "; prijzen geeft deze aanbieder niet door" : ""}`)); } catch (e) { uit.push(row("sizes", L.sizes, false, mis(e))); }
  uit.push(rollen.length && rollen.every((r) => r === "reader") ? row("rights", L.rights, false, "Deze gebruiker mag alleen kijken. Geef hem de rol member in het project.") : row("rights", L.rights, null, RIGHTS_HIDDEN));
  return uit;
}

/** Voor `StorageCapability.maakSleutel`. Alleen bij inloggen met een wachtwoord: een losse sleutel (application credential) mag geen andere maken. */
export const s3Sleutel = (w: Wolk) => (f: Record<string, string>) => new Verbinding(w, f).s3Sleutel();

/** Wat een aanbieder met OpenStack kan met servers. `kies`: er zit geen schijf bij het servertype, je kiest de grootte zelf. */
export function openstackServers(w: Wolk, schijf?: ServersCapability["schijf"]): ServersCapability {
  return {
    regions: w.plekken,
    create: (f) => new OpenStackProvider(w, f),
    opruimen: { plek: WEG.openstack, weg: (f, plek) => { const [dienst, regio, pad] = plek.split("|"); return new Verbinding(w, f).vraag(dienst as "volume", regio, "DELETE", pad); } },
    onderdelen: async (f, lees) => { const v = new Verbinding(w, f); leesOpenstack(async (dienst, regio, pad) => (await v.vraag(dienst, regio, "GET", pad)).json, lees, await v.regios()); },
    fetchSizes: (f, region) => formaten(w, f, region),
    vindPlekken: (f) => new OpenStackProvider(w, f).plekken(),
    schijf: schijf ?? { inbegrepen: async (f, region) => Object.fromEntries((await new OpenStackProvider(w, f).vormen(plek(region).regio)).filter((v) => v.disk > 0).map((v) => [v.name, v.disk])) },
    check: (f) => controle(w, f),
    ...(w.bij === undefined ? {} : { fetchBij: async () => w.bij! }),
    accountUitleg: `${w.naam} laat je verbruik alleen in het eigen controlepaneel zien, niet aan andere programma's. Je cloud rekent het daarom zelf uit.`,
  };
}
