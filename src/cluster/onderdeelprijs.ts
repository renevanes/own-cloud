/** Wat één los onderdeel bij een aanbieder per maand kost, in euro zonder btw: uit de eigen prijslijst en tarieven.ts, dus zonder iets te vragen. */
import { getAdapter } from "./adapters.js";
import { opslagPer100, serverPrijs } from "./prijzen.js";
import type { ClusterService } from "./service.js";
import { losPrijs } from "./tarieven.js";

export interface Onderdeel { /** "server", "schijf", "kopie" (van een schijf), "adres" of "opslag". */ soort: string; aanbieder: string; regio: string | null; gb: number | null; /** Het formaat van een server, of hoe de aanbieder de soort schijf noemt. */ type?: string | null }
/** null = onbekend. Een server is zonder zijn adres en schijf: dat zijn eigen onderdelen. */
export function prijsVan(svc: ClusterService, o: Onderdeel): number | null {
  if (o.soort === "server") return serverPrijs(svc, { provider: o.aanbieder, region: o.regio, size: o.type ?? null });
  if (o.soort === "opslag") {
    const stap = getAdapter(o.aanbieder)?.storage?.priceStep, per100 = opslagPer100(svc, o.aanbieder);
    return o.gb === null || per100 === null ? null : stap ? Math.max(1, Math.ceil(o.gb / stap.gb)) * stap.price : (per100 / 100) * o.gb;
  }
  const gb = getAdapter(o.aanbieder)?.servers?.schijf?.prijsGb;
  return losPrijs(o.aanbieder, o.soort, o.gb, o.type ?? "") ?? (o.soort === "schijf" && gb && o.gb !== null ? gb * o.gb : null);
}
