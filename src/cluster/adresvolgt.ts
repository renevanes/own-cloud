/**
 * Het adres volgt vanzelf waar je cloud draait: de cloud zet cloud.<domein> en mail.<domein> bij twee DNS-aanbieders tegelijk op de
 * servers die het doen. Bij `alleenAdressen` blijven alle andere regels (mail, SPF, DKIM) zoals ze zijn. De koppeling komt van
 * "Mijn cloud" (src/console/adresvolgt.ts), ondertekend met de hoofdsleutel.
 */
import { getAdapter } from "./adapters.js";
import type { DnsConfig } from "./config.js";
import type { ClusterService } from "./service.js";

/** Kort, zodat een server die weg is ook snel uit het geheugen van telefoons en providers is. */
const TTL = 60;
/** Zo lang mag een server stil zijn voordat zijn adres uit de DNS gaat; een herstart bij een update past erin. */
export const STIL_MS = 90_000;

export const adresRegels = (ips: { ips4: string[]; ips6: string[] }) => ["cloud", "mail"].flatMap((sub) => [
  { sub, type: "A" as const, values: ips.ips4, ttl: TTL },
  { sub, type: "AAAA" as const, values: ips.ips6, ttl: TTL },
]);

/** Alleen servers die de hoofdcloud net nog sprak. Net begonnen als hoofdcloud, dan weet hij het nog niet en telt iedereen mee. */
export function bereikbaar<T extends { id: string }>(nodes: T[], zelf: string, leiderSinds: number | null, contact: (id: string) => number | undefined, nu = Date.now()): T[] {
  if (!leiderSinds || nu - leiderSinds < STIL_MS) return nodes;
  return nodes.filter((n) => n.id === zelf || nu - (contact(n.id) ?? 0) < STIL_MS);
}

const klopt = (dns: unknown, domein?: string): dns is DnsConfig[] => Array.isArray(dns) && !!domein && dns.length > 0 && dns.length <= 4
  && dns.every((d) => d && typeof d.name === "string" && d.zone === domein && d.alleenAdressen === true && !d.file && !d.api && !!getAdapter(d.type)?.dns);

export async function zetDns(svc: ClusterService, dns: unknown) {
  if (!svc.raft.isLeader() || !svc.db) throw new Error("Even geduld: het cluster wisselt van leider");
  if (!klopt(dns, svc.cfg.domain)) return { ok: false, adressen: [] };
  if (JSON.stringify(dns) !== JSON.stringify(svc.cfg.dns)) {
    await svc.zetBeheer({ dns });
    svc.event("config", "Het adres van je cloud volgt nu vanzelf je servers");
  }
  svc.dnsDirty = true;
  await svc.syncDns();
  return { ok: !svc.dnsDirty, adressen: svc.dnsAdressen().ips4 };
}
