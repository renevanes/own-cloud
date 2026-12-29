import type { DnsProvider, DnsRecordType, DnsRegel, ProviderAdapter } from "./types.js";
import { L, RIGHTS_HIDDEN, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { grens } from "../../grens.js";
import { leesDesecDns } from "../onderdelen/bij/dns.js";
import { LeesFout } from "../onderdelen/soorten.js";

/** Basisadres van deSEC (in tests een nepserver via EIGEN_DESEC_URL). */
export const desecApi = () => (process.env.EIGEN_DESEC_URL ?? "https://desec.io/api/v1").replace(/\/$/, "");

export class DesecDns implements DnsProvider {
  /** `api`: andere basis-URL, bijv. de DNS-proxy van de Eigen Cloud Dienst. */
  constructor(readonly name: string, private cfg: { token: string; zone: string; api?: string }) {}
  setRecords(sub: string, type: DnsRecordType, values: string[], ttl: number) { return this.setAll([{ sub, type, values, ttl }]); }
  /** deSEC telt vragen, geen records: hooguit 15 per minuut en 300 per dag voor één domein. */
  async setAll(regels: DnsRegel[], vers = false) {
    // deSEC hanteert standaard een minimale TTL van 3600 s; dat is prima omdat failover niet van DNS afhangt.
    const api = (this.cfg.api || desecApi()).replace(/\/+$/, "");
    const r = await fetch(`${api}/domains/${this.cfg.zone}/rrsets/`, { signal: grens(),
      method: "PUT",
      headers: { authorization: `Token ${this.cfg.token}`, "content-type": "application/json", ...(vers && this.cfg.api ? { "x-eigen-vers": "1" } : {}) },
      body: JSON.stringify(regels.map((x) => ({ subname: x.sub, type: x.type, ttl: Math.max(x.ttl, 3600), records: x.values }))),
    });
    if (!r.ok) {
      const wat = regels.length === 1 ? ` ${regels[0].sub}/${regels[0].type}` : "";
      throw Object.assign(new Error(`deSEC${wat}: ${r.status} ${(await r.text()).slice(0, 200)}`), { status: r.status, wachtMs: r.status === 429 ? (Number(r.headers.get("retry-after")) || 60) * 1000 : 0 });
    }
  }
}

/**
 * GET /domains/ (inloggen; elk token mag alles lezen) en GET /domains/<zone>/. Wat een token mag schrijven (policies)
 * kan alleen een token met beheerrechten zien (desec.readthedocs.io/en/latest/auth/tokens.html); dat blijkt dus pas
 * bij het eerste DNS-record.
 */
async function desecCheck(f: Record<string, string>, zone: string): Promise<KeyCheck[]> {
  const base = (f.api || desecApi()).replace(/\/+$/, "");
  const h = { authorization: `Token ${f.token}` };
  const label = zone ? L.zone : L.zones;
  const l = await look(`${base}/domains/`, h);
  const rest: [string, string][] = [["zone", label], ["rights", L.dnsRights]];
  if (l.status === 401 || l.status === 403) return loginFailed("deSEC herkent dit token niet. Maak een nieuw token op desec.io onder Token Management.", rest);
  if (!good(l.status)) return loginFailed(failText(l), rest);
  const out = [row("login", L.login, true)];
  if (!zone) out.push(row("zone", label, true));
  else {
    const d = await look(`${base}/domains/${zone}/`, h);
    out.push(good(d.status) ? row("zone", label, true, `${zone} gevonden`)
      : d.status !== 404 ? row("zone", label, false, failText(d))
      : zone.endsWith(".dedyn.io") ? row("zone", label, false, `${zone} bestaat (nog) niet bij deSEC. Maak het account opnieuw aan met een andere naam.`)
      : row("zone", label, null, `${zone} staat er nog niet; de console voegt het toe bij het koppelen.`));
  }
  out.push(row("rights", L.dnsRights, null, RIGHTS_HIDDEN));
  return out;
}

/** Alleen DNS: gratis, open source, non-profit (Berlijn). De console kan ook zelf een account aanmaken. */
export const desec: ProviderAdapter = {
  id: "desec",
  name: "deSEC",
  owner: "deSEC e.V. (Duitsland, non-profit)",
  home: "DE",
  signupUrl: "https://desec.io",
  keyHelp: 'Al een account op desec.io? Maak een token onder "Token Management" en plak het hier.',
  fields: [{ key: "token", label: "API-token", secret: true }],
  dns: {
    name: "deSEC (gratis, open source, Berlijn)",
    async connect(fields, zone) {
      const base = (fields.api || desecApi()).replace(/\/+$/, "");
      const h = { authorization: `Token ${fields.token}`, "content-type": "application/json" };
      const r = await fetch(`${base}/domains/${zone}/`, { signal: grens(), headers: h });
      if (r.status === 401 || r.status === 403) throw new Error("deSEC accepteert dit token niet");
      if (r.status === 404) {
        if (zone.endsWith(".dedyn.io")) throw new Error(`${zone} bestaat (nog) niet bij deSEC. Maak het account opnieuw aan met een andere naam.`);
        const cr = await fetch(`${base}/domains/`, { signal: grens(), method: "POST", headers: h, body: JSON.stringify({ name: zone }) });
        if (!cr.ok) throw new Error(`Domein toevoegen bij deSEC mislukt: ${(await cr.text()).slice(0, 200)}`);
      }
      return { nameservers: ["ns1.desec.io", "ns2.desec.org"] };
    },
    create: (name, f, zone) => new DesecDns(name, { token: f.token, zone, api: f.api }),
    onderdelen: (f, lees, zone) => leesDesecDns(async (pad) => {
      const l = await look(`${(f.api || desecApi()).replace(/\/+$/, "")}${pad}`, { authorization: `Token ${f.token}` });
      if (!good(l.status)) throw new LeesFout(`deSEC: ${l.status}`, l.status);
      return l.json;
    }, lees, zone),
    check: desecCheck,
    caddy: (f) => `dns desec {\n\t\t\ttoken ${f.token}\n\t\t}`,
  },
};
