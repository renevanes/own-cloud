/**
 * IONOS Cloud (Duitsland, onderdeel van United Internet). Servers staan hier in een eigen "virtueel datacenter" met een eigen netwerk. Je cloud maakt
 * er per server één, met daarin een netwerk en de server: haal je dat weg, dan is alles weg. Het vaste adres (een IP-blok) staat er los van; dat
 * heeft dezelfde naam. Naslag: https://docs.ionos.com/cloud/api-reference/cloud-api-v6 (nagekeken 27-12-2026)
 */
import crypto from "node:crypto";
import type { CreateSpec, Provider, ProviderAdapter, RegionInfo, ServerInfo, SizeOption } from "./types.js";
import { send, sleep } from "./http.js";
import { L, RIGHTS_HIDDEN, loginFailed, row, type KeyCheck } from "./check.js";
import { naamVan } from "./rest.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesIonos } from "../onderdelen/bij/rest.js";

export const ionosTiming = { pollMs: 5000, polls: 120 };
const BASIS = "https://api.ionos.com/cloudapi/v6";
/** De locatie heet bij IONOS "de/fra"; een schuine streep past niet in onze adressen. */
const locatie = (region: string) => region.replace("-", "/");
const stad = (id: string, city: string, country: string): RegionInfo => ({ id, label: city, city, country });
const PLEKKEN = [stad("de-fra", "Frankfurt", "DE"), stad("de-txl", "Berlijn", "DE"), stad("fr-par", "Parijs", "FR"), stad("es-vit", "Logroño", "ES"), stad("gb-lhr", "Londen", "GB")];

/** Euro per uur zonder btw voor een vCPU-server, en per GB schijf en per vast adres per 30 dagen (prijslijst van 1 december 2026). */
const PRIJS = { cpu: 0.012, ram: 0.002, schijf: 0.07, adres: 5 }, MAAND = 730, DERTIG = MAAND / 720;
export const PRIJSLIJST = "https://docs.ionos.com/cloud/support/general-information/price-list/ionos-cloud-eur-en";
/** Je kiest zelf hoeveel processors en geheugen; dit zijn de maten die een cloud nodig heeft. */
const MATEN = [[1, 2], [2, 4], [2, 8], [4, 8], [4, 16], [6, 16], [8, 16], [8, 32], [12, 48], [16, 64]];
const maat = (size: string) => { const m = /^vcpu-(\d+)-(\d+)$/.exec(size); return m ? { cpus: Number(m[1]), ramGb: Number(m[2]) } : null; };
export const ionosMaten = (): SizeOption[] => MATEN.map(([cpus, ramGb]) => ({ size: `vcpu-${cpus}-${ramGb}`, label: `${cpus} vCPU, ${ramGb} GB`, cpus, ramGb, monthly: Math.round((cpus * PRIJS.cpu + ramGb * PRIJS.ram) * MAAND * 100) / 100 }));

const MERK = "eigen-cloud";
const kenmerk = (s: Pick<CreateSpec, "cluster" | "nodeId" | "kind">) => `${MERK} cluster=${s.cluster} node=${s.nodeId} kind=${s.kind}`;
const leesMerk = (t: unknown) => (typeof t === "string" ? /^eigen-cloud cluster=(\S+) node=(\S+)/.exec(t) : null);

export class IonosError extends Error { constructor(message: string, readonly status: number) { super(message); } }

export class IonosProvider implements Provider {
  readonly name = "ionos";
  constructor(private cfg: Record<string, string>) {}
  country(region: string) { return PLEKKEN.find((r) => r.id === region)?.country ?? "DE"; }
  private async vraag(method: string, pad: string, body?: unknown, ook: number[] = []): Promise<{ status: number; json: any }> {
    const r = await send(BASIS + pad, { method, redirect: "manual", headers: { authorization: `Bearer ${this.cfg.token ?? ""}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (r.ok || ook.includes(r.status)) return { status: r.status, json: r.json ?? {} };
    const m = String(r.json?.messages?.[0]?.message ?? "").slice(0, 200), erbij = m ? ` (${m})` : "";
    if (r.status === 401) throw new IonosError("IONOS herkent dit token niet. Maak een nieuw token en vul dat in.", 401);
    if (/limit|quota|exceed/i.test(m)) throw new IonosError(`IONOS: je account zit aan zijn grens. Vraag daar om meer ruimte${erbij}.`, r.status);
    throw new IonosError(r.status === 403 ? `IONOS: dit token mag dit niet${erbij}` : `IONOS: ${m || `fout ${r.status}`}`, r.status);
  }
  /** Vraag iets op tot het zover is. IONOS doet alles op de achtergrond. */
  private async wacht<T>(kijk: () => Promise<T | null>, wat: string): Promise<T> {
    for (let i = 0; i < ionosTiming.polls; i++) { const r = await kijk(); if (r !== null) return r; await sleep(ionosTiming.pollMs); }
    throw new IonosError(wat, 504);
  }
  /** Ubuntu 24.04 van IONOS zelf, voor deze locatie, dat een opstartscript aanneemt. */
  private async beeld(region: string): Promise<string> {
    const l = ((await this.vraag("GET", "/images?depth=1&limit=1000")).json.items ?? []) as { id: string; metadata?: { createdDate?: string }; properties: Record<string, any> }[];
    const goed = l.filter(({ properties: p }) => p.public && p.location === locatie(region) && p.imageType === "HDD" && p.cloudInit === "V1" && ((p.imageAliases ?? []).includes("ubuntu:24.04") || /ubuntu-24\.04/i.test(p.name ?? "")));
    goed.sort((a, b) => (b.metadata?.createdDate ?? "").localeCompare(a.metadata?.createdDate ?? ""));
    if (!goed[0]) throw new IonosError(`IONOS: Ubuntu 24.04 is er niet in ${region}`, 404);
    return goed[0].id;
  }

  async create(s: CreateSpec): Promise<ServerInfo> {
    const m = maat(s.size), name = naamVan(s);
    if (!m) throw new IonosError(`IONOS: ${s.size} is er niet in ${s.region}`, 404);
    const userData = Buffer.from(s.userData).toString("base64");
    if (userData.length > 65_535) throw new IonosError("IONOS: het opstartscript is te groot", 400);
    const image = await this.beeld(s.region);
    let dc = "", blok = "";
    try {
      const b = (await this.vraag("POST", "/ipblocks", { properties: { name: `${MERK} ${s.cluster} ${s.nodeId}`, location: locatie(s.region), size: 1 } })).json; blok = b.id;
      dc = (await this.vraag("POST", "/datacenters", { properties: { name, description: kenmerk(s), location: locatie(s.region) } })).json.id;
      await this.wacht(async () => ((await this.vraag("GET", `/datacenters/${dc}`)).json.metadata?.state === "AVAILABLE" ? true : null), "IONOS: het starten van de server duurt te lang");
      const lan = Number((await this.vraag("POST", `/datacenters/${dc}/lans`, { properties: { name: "internet", public: true } })).json.id);
      await this.wacht(async () => ((await this.vraag("GET", `/datacenters/${dc}/lans/${lan}`)).json.metadata?.state === "AVAILABLE" ? true : null), "IONOS: het starten van de server duurt te lang");
      const ip = await this.wacht<string>(async () => (b.properties?.ips ?? (await this.vraag("GET", `/ipblocks/${blok}`)).json.properties?.ips)?.[0] ?? null, "IONOS: de server kreeg geen adres op internet");
      const srv = (await this.vraag("POST", `/datacenters/${dc}/servers`, {
        properties: { name, type: "VCPU", cores: m.cpus, ram: m.ramGb * 1024 },
        entities: {
          volumes: { items: [{ properties: { name: "root", type: "BALANCED", size: Math.max(10, s.disk ?? 25), image, imagePassword: crypto.randomBytes(20).toString("hex"), userData } }] },
          nics: { items: [{ properties: { name: "internet", lan, dhcp: true, ips: [ip], firewallActive: false } }] },
        },
      })).json.id;
      await this.wacht(async () => {
        const j = (await this.vraag("GET", `/datacenters/${dc}/servers/${srv}`)).json;
        if (/FAILED/.test(j.metadata?.state ?? "")) throw new IonosError("IONOS: de server kon niet starten", 500);
        return j.metadata?.state === "AVAILABLE" && j.properties?.vmState === "RUNNING" ? true : null;
      }, "IONOS: het starten van de server duurt te lang");
      return { serverId: dc, ipv4: ip, country: this.country(s.region) };
    } catch (e) {
      await this.weg(dc, blok).catch(() => {});
      throw e;
    }
  }
  private async weg(dc: string, blok: string) {
    if (dc) {
      // Loopt er nog iets, dan weigert IONOS (423); even later mag het wel.
      await this.wacht(async () => ([423, 409].includes((await this.vraag("DELETE", `/datacenters/${dc}`, undefined, [404, 409, 423])).status) ? null : true), "IONOS: weghalen duurt te lang");
      if (blok) await this.wacht(async () => ((await this.vraag("GET", `/datacenters/${dc}`, undefined, [404])).status === 404 ? true : null), "IONOS: weghalen duurt te lang");
    }
    if (blok) await this.wacht(async () => ([409, 422, 423].includes((await this.vraag("DELETE", `/ipblocks/${blok}`, undefined, [404, 409, 422, 423])).status) ? null : true), "IONOS: het vaste adres weghalen duurt te lang");
  }
  async destroy(dc: string) {
    const r = await this.vraag("GET", `/datacenters/${encodeURIComponent(dc)}`, undefined, [404]), wie = r.status === 404 ? null : leesMerk(r.json.properties?.description);
    if (r.status === 404) return;
    // Het blok met precies deze naam hoort bij deze server; een blok van iets anders blijft staan.
    const blok = wie ? ((await this.vraag("GET", "/ipblocks?depth=1&limit=1000")).json.items ?? []).find((b: any) => b.properties?.name === `${MERK} ${wie[1]} ${wie[2]}`)?.id ?? "" : "";
    await this.weg(dc, blok);
  }
  async restart(dc: string) {
    for (const s of (await this.vraag("GET", `/datacenters/${encodeURIComponent(dc)}/servers`)).json.items ?? []) await this.vraag("POST", `/datacenters/${encodeURIComponent(dc)}/servers/${s.id}/reboot`);
  }
  /** Alleen lezen, voor "Alle onderdelen". */
  async lees(pad: string) { return (await this.vraag("GET", pad)).json; }
  /** Eén los ding weg, op verzoek van de eigenaar. */
  haalWeg(pad: string) { return this.vraag("DELETE", pad); }
  async list(cluster: string) {
    const uit: { serverId: string; nodeId: string }[] = [];
    for (let vanaf = 0; ; vanaf += 200) {
      const l = ((await this.vraag("GET", `/datacenters?depth=1&limit=200&offset=${vanaf}`)).json.items ?? []) as any[];
      for (const d of l) { const m = leesMerk(d.properties?.description); if (m?.[1] === cluster && !/DESTROY|DELET/.test(d.metadata?.state ?? "")) uit.push({ serverId: d.id, nodeId: m[2] }); }
      if (l.length < 200) return uit;
    }
  }
}

async function controle(f: Record<string, string>): Promise<KeyCheck[]> {
  try { await new IonosProvider(f).list("-"); } catch (e) { return loginFailed((e as Error).message.slice(0, 240), [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]]); }
  return [row("login", L.login, true), row("servers", L.servers, true), row("sizes", L.sizes, true, `${MATEN.length} formaten`), row("rights", L.rights, null, RIGHTS_HIDDEN)];
}

export const ionos: ProviderAdapter = {
  id: "ionos", name: "IONOS Cloud", owner: "IONOS SE, deel van United Internet (Duitsland)", home: "DE", signupUrl: "https://cloud.ionos.com",
  keyHelp: "IONOS Cloud (Data Center Designer) → Management → Token Manager → Generate Token. Maak daarvoor een gebruiker, alleen voor je cloud, die datacenters mag maken en IP-blokken mag reserveren.",
  fields: [{ key: "token", label: "Token", secret: true }],
  servers: {
    regions: PLEKKEN,
    create: (f) => new IonosProvider(f),
    opruimen: { plek: WEG.ionos, weg: (f, plek) => new IonosProvider(f).haalWeg(plek) },
    onderdelen: (f, lees) => { const p = new IonosProvider(f); leesIonos((pad) => p.lees(pad), lees); },
    fetchSizes: async () => ionosMaten(),
    schijf: { kies: true, prijsGb: PRIJS.schijf * DERTIG },
    fetchBij: async () => Math.round((PRIJS.adres + 25 * PRIJS.schijf) * DERTIG * 100) / 100,
    accountUitleg: "IONOS kan verbruik en facturen laten lezen. Of jouw sleutel dat mag, is niet zeker. Je cloud rekent het daarom zelf uit.",
    check: controle,
  },
  storage: {
    name: "IONOS Object Storage",
    regions: [
      { id: "eu-central-3", label: "Berlijn", country: "DE", endpoint: "https://s3.eu-central-3.ionoscloud.com" }, { id: "eu-central-4", label: "Frankfurt", country: "DE", endpoint: "https://s3.eu-central-4.ionoscloud.com" },
      { id: "eu-south-2", label: "Logroño", country: "ES", endpoint: "https://s3.eu-south-2.ionoscloud.com" },
    ],
    keyHelp: "IONOS Cloud → Storage → Object Storage → Key management → Generate a key. Je krijgt een toegangssleutel en een geheime sleutel.",
    pricePerGbMonth: Math.round(0.007 * DERTIG * 1e5) / 1e5, priceInfo: { vat: "excl", checked: "2026-12-27", source: PRIJSLIJST, note: "Verkeer naar buiten kost extra" },
  },
};
