/**
 * Het adres van je cloud als de eigenaar zijn DNS zelf bijhoudt (geen DNS-koppeling). Je cloud kan de regels dan niet wijzigen, maar wel
 * lezen: hij zegt welk adres erbij of weg moet en ziet zelf wanneer dat klopt. Profiel gebruikt dit voordat er een server weggaat: wijst er
 * dan nog een regel naar dat adres, dan komen je bezoekers en je mail straks uit bij de volgende huurder van dat adres.
 *
 * Gevraagd wordt bij de nameservers van het domein zelf, want die weten een wijziging meteen. Geven die geen antwoord, dan de gewone weg.
 */
import { Resolver, resolve4, resolveNs } from "node:dns/promises";
import { domain } from "../adres.js";
import { adresNamen } from "./adresvolgt.js";
import type { ClusterService, NodeRow } from "./service.js";

export interface Antwoord { ips: string[]; /** Zo lang mag een ander dit antwoord bewaren, in seconden. */ ttl: number }
export interface AdresStand {
  /** Geen regel wijst nog naar een server die weggaat, en elke naam wijst naar een server die blijft. */
  goed: boolean;
  erbij: string[]; weg: string[]; ttl: number;
}

const STIL = 3000, KORT = 60_000;
const NIETS = new Set(["ENODATA", "ENOTFOUND"]);

async function bij(r: Resolver, naam: string): Promise<Antwoord> {
  const een = (f: Promise<{ address: string; ttl: number }[]>) => f.catch((e: NodeJS.ErrnoException) => { if (NIETS.has(e.code ?? "")) return []; throw e; });
  const alle = (await Promise.all([een(r.resolve4(naam, { ttl: true })), een(r.resolve6(naam, { ttl: true }))])).flat();
  return { ips: alle.map((x) => zoals(x.address)), ttl: Math.max(0, ...alle.map((x) => x.ttl)) };
}
const resolver = (servers?: string[]) => { const r = new Resolver({ timeout: STIL, tries: 1 }); if (servers) r.setServers(servers); return r; };

/** De nameservers van het domein waar deze naam onder valt. */
async function nameservers(naam: string): Promise<string[]> {
  for (let d = naam; d.includes("."); d = d.slice(d.indexOf(".") + 1)) {
    const ns = await resolveNs(d).catch(() => [] as string[]);
    if (ns.length) return (await Promise.all(ns.slice(0, 4).map((n) => resolve4(n).catch(() => [] as string[])))).flatMap((l) => l.slice(0, 1));
  }
  return [];
}

/** Te vervangen in tests. Van elke nameserver die antwoordt één antwoord; geeft er niet één antwoord, dan een fout. */
export const opzoek = {
  async vraag(naam: string): Promise<Antwoord[]> {
    if (process.env.EIGEN_DNS_PROEF) return [await bij(resolver([process.env.EIGEN_DNS_PROEF]), naam)]; // alleen voor proeven
    const eigen = (await Promise.all((await nameservers(naam)).map((ip) => bij(resolver([ip]), naam).catch(() => null)))).filter((x): x is Antwoord => !!x);
    // Een naam die naar een ander domein verwijst kent alleen de gewone weg; die volgt de verwijzing.
    return eigen.length && eigen.every((a) => a.ips.length) ? eigen : [await bij(resolver(), naam)];
  },
};

/** `horen`: de servers die blijven. `oud`: adressen die nergens meer mogen staan. null: de DNS is nu niet te lezen. */
export async function kijkAdres(domein: string, horen: Pick<NodeRow, "ipv4" | "ipv6">[], oud: string[]): Promise<AdresStand | null> {
  const antwoorden: Antwoord[][] = [];
  try { for (const n of adresNamen()) antwoorden.push(await opzoek.vraag(`${n}.${domein}`)); } catch { return null; }
  const v4 = [...new Set(horen.map((n) => n.ipv4).filter((x): x is string => !!x))], hier = new Set(adressen(horen));
  // Een cloud zonder eigen mail heeft geen regel voor mail; dan telt alleen de eerste naam.
  const tellen = antwoorden.filter((a, i) => i === 0 || a.some((x) => x.ips.length)).flat();
  const weg = [...new Set(tellen.flatMap((a) => a.ips))].filter((ip) => oud.includes(ip) && !hier.has(ip)).sort();
  return { weg, erbij: v4.filter((ip) => !tellen.every((a) => a.ips.includes(ip))).sort(),
    goed: !weg.length && tellen.length > 0 && tellen.every((a) => a.ips.some((ip) => hier.has(ip))), ttl: Math.max(0, ...tellen.map((a) => a.ttl)) };
}

export const adresVanzelf = (svc: ClusterService) => svc.cfg.dns.length > 0;
export const adresDomein = (svc: ClusterService) => domain() ?? svc.cfg.domain ?? null;
/** Zoals de DNS het schrijft: een IPv6-adres kan op meer manieren. */
const zoals = (ip: string) => { try { return ip.includes(":") ? new URL(`http://[${ip}]`).hostname.slice(1, -1) : ip; } catch { return ip; } };
const adressen = (l: Pick<NodeRow, "ipv4" | "ipv6">[]) => l.flatMap((n) => [n.ipv4, n.ipv6]).filter((x): x is string => !!x).map(zoals);

const laatst = new WeakMap<object, { at: number; sleutel: string; stand: Promise<AdresStand | null> }>();
/**
 * Hoe staat de DNS ervoor, gegeven welke servers er straks nog zijn? `weg`: de servers die weggaan. Hooguit een minuut oud, tenzij `vers`.
 * null als je cloud zijn DNS zelf bijwerkt, geen domein heeft, of de DNS nu niet te lezen is.
 */
export function adresStand(svc: ClusterService, weg: string[] = [], vers = false): Promise<AdresStand | null> {
  const domein = adresDomein(svc);
  if (adresVanzelf(svc) || !domein) return Promise.resolve(null);
  const nu = svc.nodes("kind = 'data' AND status != 'failed'") as NodeRow[], blijft = nu.filter((n) => n.status === "ready" && !weg.includes(n.id));
  const oud = adressen(nu.filter((n) => ["removing", "removed"].includes(n.status) || weg.includes(n.id))), sleutel = JSON.stringify([domein, adressen(blijft), weg]);
  const l = laatst.get(svc);
  if (!vers && l?.sleutel === sleutel && Date.now() - l.at < (process.env.CLUSTER_FAST === "1" ? 500 : KORT)) return l.stand;
  const stand = kijkAdres(domein, blijft, oud);
  laatst.set(svc, { at: Date.now(), sleutel, stand });
  return stand;
}
/** Wijst de DNS al naar een van deze servers? Is dat niet te lezen, dan null. */
export async function inDns(svc: ClusterService, servers: Pick<NodeRow, "ipv4" | "ipv6">[]): Promise<boolean | null> {
  const domein = adresDomein(svc), ips = adressen(servers);
  if (!ips.length || !domein) return false;
  const s = await kijkAdres(domein, [], ips);
  return s && s.weg.length > 0;
}
