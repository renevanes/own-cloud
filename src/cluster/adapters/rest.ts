/**
 * Aanbieders met een eenvoudige API: één token, JSON, en een server is één ding met een adres eraan. Eén keer gebouwd, gebruikt door
 * cloudscale.ch, DigitalOcean, Vultr en Akamai (restaanbieders.ts). Een aanbieder vult alleen in waar hij afwijkt.
 *
 * Elke server krijgt labels ("cluster:…" en "node:…"); alleen wat het label van deze cloud heeft telt mee en gaat ooit weg.
 */
import type { CreateSpec, Provider, RegionInfo, ServerInfo, ServersCapability, SizeOption } from "./types.js";
import { send, sleep } from "./http.js";
import { L, RIGHTS_HIDDEN, loginFailed, row, type KeyCheck } from "./check.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { REST } from "../onderdelen/bij/rest.js";
import type { Lees } from "../onderdelen/soorten.js";

/** Wachten tot een nieuwe server een adres heeft (tests zetten pollMs op 0). */
export const restTiming = { pollMs: 5000, polls: 60 };

export type Vraag = (method: string, pad: string, body?: unknown, ook?: number[]) => Promise<{ status: number; json: any }>;
export interface Stand { id: string; klaar: boolean; ipv4?: string; ipv6?: string; labels: string[] }
export interface Vorm extends SizeOption { disk: number }

export interface RestWolk {
  id: string;
  naam: string;
  basis: string;
  plekken: RegionInfo[];
  /** Waar de servers staan ("/droplets"); één server is "<pad>/<nummer>". */
  pad: string;
  /** Wat er verstuurd wordt om een server te maken. */
  maak(s: CreateSpec, labels: string[], vraag: Vraag): Promise<object>;
  /** De server uit een antwoord halen, en eruit lezen wat we nodig hebben. */
  een(json: any): any;
  lees(server: any): Stand;
  /** Bladzijde `n` van alle servers; `verder` is leeg als dit de laatste was. */
  lijst(cluster: string, na: string): string;
  rijen(json: any): any[];
  verder(json: any): string;
  herstart(hard: boolean): { pad: string; body?: object };
  formaten(vraag: Vraag, region: string): Promise<Vorm[]>;
  accountUitleg: string;
}

export const labelsVan = (s: Pick<CreateSpec, "cluster" | "nodeId" | "kind">) => [`cluster:${s.cluster}`, `node:${s.nodeId}`, `kind:${s.kind}`];
/** Een naam die overal mag: kleine letters, cijfers en losse streepjes. */
export const naamVan = (s: Pick<CreateSpec, "cluster" | "nodeId">) => `${s.cluster}-${s.nodeId}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60).replace(/-$/, "");

export class RestError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** De uitleg uit een foutantwoord; elke aanbieder doet dat net anders. */
function bericht(json: any): string {
  const e = json?.errors?.[0]?.reason ?? json?.message ?? json?.error ?? json?.detail ?? Object.values(json ?? {}).flat().find((x) => typeof x === "string");
  return typeof e === "string" ? e.slice(0, 200) : "";
}

function vrager(w: RestWolk, f: Record<string, string>): Vraag {
  return async (method, pad, body, ook = []) => {
    // Nooit doorverwijzen: het token zou dan bij een ander terechtkomen.
    const r = await send(w.basis + pad, { method, redirect: "manual", headers: { authorization: `Bearer ${f.token ?? ""}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (r.ok || ook.includes(r.status)) return { status: r.status, json: r.json ?? {} };
    const m = bericht(r.json), erbij = m ? ` (${m})` : "";
    if (r.status === 401) throw new RestError(`${w.naam} herkent dit token niet. Maak een nieuw token en vul dat in.`, 401);
    if (/quota|limit/i.test(m)) throw new RestError(`${w.naam}: je account zit aan zijn grens. Vraag daar om meer ruimte${erbij}.`, r.status);
    if (r.status === 403) throw new RestError(`${w.naam}: dit token mag dit niet${erbij}`, 403);
    throw new RestError(`${w.naam}: ${m || `fout ${r.status}`}`, r.status);
  };
}

export class RestProvider implements Provider {
  readonly name: string;
  private vraag: Vraag;
  constructor(private w: RestWolk, f: Record<string, string>) { this.name = w.id; this.vraag = vrager(w, f); }
  country(region: string) { return this.w.plekken.find((r) => r.id === region)?.country ?? this.w.plekken[0].country; }

  async create(s: CreateSpec): Promise<ServerInfo> {
    const { w } = this;
    // Alle aanbieders hier nemen hooguit 64 KB aan.
    if (Buffer.byteLength(s.userData) > 65_000) throw new RestError(`${w.naam}: het opstartscript is te groot`, 400);
    let stand = w.lees(w.een((await this.vraag("POST", w.pad, await w.maak(s, labelsVan(s), this.vraag))).json));
    const { id } = stand;
    try {
      for (let i = 0; !stand.klaar || !stand.ipv4; i++) {
        if (i >= restTiming.polls) throw new RestError(`${w.naam}: het starten van de server duurt te lang`, 504);
        await sleep(restTiming.pollMs);
        stand = w.lees(w.een((await this.vraag("GET", `${w.pad}/${encodeURIComponent(id)}`)).json));
      }
    } catch (e) { await this.destroy(id).catch(() => {}); throw e; }
    return { serverId: id, ipv4: stand.ipv4, ...(stand.ipv6 ? { ipv6: stand.ipv6 } : {}), country: this.country(s.region) };
  }
  async destroy(id: string) { await this.vraag("DELETE", `${this.w.pad}/${encodeURIComponent(id)}`, undefined, [404]); }
  async restart(id: string, hard = false) {
    const h = this.w.herstart(hard);
    await this.vraag("POST", `${this.w.pad}/${encodeURIComponent(id)}${h.pad}`, h.body);
  }
  async list(cluster: string) {
    const uit: { serverId: string; nodeId: string }[] = [], { w } = this;
    for (let na = ""; ;) {
      const { json } = await this.vraag("GET", w.lijst(cluster, na));
      for (const s of w.rijen(json).map(w.lees)) if (s.labels.includes(`cluster:${cluster}`)) uit.push({ serverId: s.id, nodeId: s.labels.find((l) => l.startsWith("node:"))?.slice(5) ?? "" });
      const door = w.verder(json);
      if (!door || door === na) return uit;
      na = door;
    }
  }
  formaten(region: string) { return this.w.formaten(this.vraag, region); }
}

async function controle(w: RestWolk, f: Record<string, string>): Promise<KeyCheck[]> {
  const p = new RestProvider(w, f), mis = (e: unknown) => (e as Error).message.slice(0, 240);
  try { await p.list("-"); } catch (e) { return loginFailed(mis(e), [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]]); }
  const uit = [row("login", L.login, true), row("servers", L.servers, true)];
  try { uit.push(row("sizes", L.sizes, true, `${(await p.formaten(w.plekken[0].id)).length} formaten`)); } catch (e) { uit.push(row("sizes", L.sizes, false, mis(e))); }
  return [...uit, row("rights", L.rights, null, RIGHTS_HIDDEN)];
}

export function restServers(w: RestWolk, schijf?: ServersCapability["schijf"]): ServersCapability {
  return {
    regions: w.plekken,
    create: (f) => new RestProvider(w, f),
    ...(REST[w.id] ? { onderdelen: (f: Record<string, string>, lees: Lees) => { const vraag = vrager(w, f); REST[w.id](async (pad) => (await vraag("GET", pad)).json, lees); } } : {}),
    ...(w.id in WEG ? { opruimen: { plek: WEG[w.id as "vultr"], weg: (f: Record<string, string>, plek: string) => vrager(w, f)("DELETE", plek) } } : {}),
    async fetchSizes(f, region) {
      const l = await new RestProvider(w, f).formaten(region);
      if (!l.length) throw new Error(`${w.naam} geeft hier geen formaten`);
      return l.map(({ disk: _disk, ...x }) => x).sort((a, b) => a.ramGb - b.ramGb || a.cpus - b.cpus || a.size.localeCompare(b.size));
    },
    schijf: schijf ?? { inbegrepen: async (f, region) => Object.fromEntries((await new RestProvider(w, f).formaten(region)).filter((v) => v.disk > 0).map((v) => [v.size, v.disk])) },
    check: (f) => controle(w, f),
    accountUitleg: w.accountUitleg,
  };
}
