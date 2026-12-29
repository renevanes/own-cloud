/**
 * Wat een onderdeel per maand kost, in euro zonder btw. Zegt de aanbieder het er zelf bij, dan geldt dat; anders de prijslijst (onderdeelprijs.ts).
 * Van een schijf of adres dat aan een server vastzit zeggen we niets: vaak zit het in de prijs van die server.
 */
import { prijsVan } from "../onderdeelprijs.js";
import { prijsBij, serverPrijs } from "../prijzen.js";
import type { ClusterService } from "../service.js";
import { alles, type Bewaard } from "./bewaard.js";

const MET_PRIJS = new Set(["server", "schijf", "kopie", "adres"]);
export function kost(svc: ClusterService, r: Bewaard): number | null {
  if (r.hier && r.soort === "server") { const n = svc.nodes("status IN ('provisioning','syncing','ready')").find((x) => x.id === r.hier!.wie); return n ? serverPrijs(svc, n) ?? r.maand : r.maand; }
  if (r.maand !== null) return r.maand;
  if (!MET_PRIJS.has(r.soort) || !(r.los || r.soort === "kopie" || (r.soort === "server" && r.hoort !== "cloud"))) return null;
  // De prijs in de lijst is die van een gewoon IPv4-adres. Een verplaatsbaar adres kost bij Hetzner meer, en een IPv6-adres meestal niets.
  if (r.soort === "adres" && (r.nummer.includes(":") || r.naam.includes(":") || (r.aanbieder === "hetzner" && r.type === "Floating IP"))) return null;
  return prijsVan(svc, { soort: r.soort, aanbieder: r.aanbieder, regio: r.regio, gb: r.gb, type: r.type });
}
/** Wat een server van je cloud daar nog bovenop kost: zijn vaste adres en schijf. */
export const kostErbij = (svc: ClusterService, r: Bewaard) => {
  const n = r.hier && r.soort === "server" ? svc.nodes("status IN ('provisioning','syncing','ready')").find((x) => x.id === r.hier!.wie) : undefined;
  return n && n.provider !== "manual" ? prijsBij(svc, n.provider, n.region) : 0;
};

/**
 * Voor Kosten: wat van je cloud is geweest en niets meer gebruikt. Wat er verder in het account staat (een webshop, een adres voor iets anders) hoort
 * niet bij wat je cloud kost. null = er is nog nooit gekeken.
 */
export function achtergebleven(svc: ClusterService): { aantal: number; onbekend: number; per: Map<string, number> } | null {
  const l = svc.db ? alles(svc) : []; if (!l.length) return null;
  const uit = { aantal: 0, onbekend: 0, per: new Map<string, number>() };
  for (const r of l) if (r.los && r.hoort === "rest") { const k = kost(svc, r); uit.aantal++; if (k === null) uit.onbekend++; else uit.per.set(r.aanbieder, (uit.per.get(r.aanbieder) ?? 0) + k); }
  return uit;
}
