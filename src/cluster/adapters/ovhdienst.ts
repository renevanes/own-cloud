/**
 * Een VPS bij OVHcloud, via de Dienst waar je je cloud huurt. OVHcloud verkoopt zo'n server per maand via een bestelling; dat doet de Dienst
 * (src/broker/ovh). Je cloud vraagt alleen om een server en krijgt er een zodra hij geleverd is. Tot die tijd antwoordt de Dienst met
 * `server_onderweg` (voorraad.ts), en vraagt de cloud het later opnieuw.
 */
import type { CreateSpec, Provider, ServerInfo, SizeOption } from "./types.js";
import { api, getJson } from "./http.js";
import { L, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";

type Cfg = { token: string; api: string };
/** Zoals de Dienst een server doorgeeft (src/broker/ovh/proxy.ts). */
export interface DienstServer { id: string; node: string | null; region: string; size: string; ipv4: string | null; ipv6: string | null; monthly: number | null }

const kop = (c: Cfg) => ({ authorization: `Bearer ${c.token}`, "content-type": "application/json" });
const basis = (c: Cfg) => c.api.replace(/\/+$/, "");

export class OvhViaDienst implements Provider {
  readonly name = "ovh";
  constructor(private c: Cfg, private land: (region: string) => string) {}
  country(region: string) { return this.land(region); }
  private async doe(method: string, pad: string, body?: unknown, okStatus?: number[]) {
    return (await api(`${basis(this.c)}${pad}`, { method, headers: kop(this.c), body: body === undefined ? undefined : JSON.stringify(body), okStatus })).json;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const { server } = await this.doe("POST", "/servers", { cluster: s.cluster, node: s.nodeId, kind: s.kind, region: s.region, size: s.size, user_data: s.userData }) as { server: DienstServer };
    return { serverId: server.id, ipv4: server.ipv4 ?? undefined, ipv6: server.ipv6 ?? undefined, monthlyCost: server.monthly ?? undefined, country: this.land(s.region) };
  }
  async destroy(id: string) { await this.doe("DELETE", `/servers/${encodeURIComponent(id)}`, undefined, [404]); }
  async restart(id: string) { await this.doe("POST", `/servers/${encodeURIComponent(id)}/restart`, {}); }
  async list(cluster: string) {
    const { servers } = await this.doe("GET", `/servers?cluster=${encodeURIComponent(cluster)}`) as { servers: DienstServer[] };
    return servers.filter((x) => x.node).map((x) => ({ serverId: x.id, nodeId: x.node! }));
  }
  async setPtr(server: ServerInfo, hostname: string) { await this.doe("POST", `/servers/${encodeURIComponent(server.serverId)}/ptr`, { hostname }); }
}

export async function dienstFormaten(c: Cfg, region: string): Promise<SizeOption[]> {
  return (await getJson(`${basis(c)}/formaten?region=${encodeURIComponent(region)}`, kop(c))).formaten as SizeOption[];
}

export async function dienstCheck(c: Cfg): Promise<KeyCheck[]> {
  const s = await look(`${basis(c)}/servers`, kop(c));
  if (!good(s.status)) return loginFailed(s.status === 401 ? "Je aanbieder herkent de toegang van je cloud niet meer." : failText(s), [["servers", L.servers]]);
  return [row("login", L.login, true), row("servers", L.servers, true)];
}
