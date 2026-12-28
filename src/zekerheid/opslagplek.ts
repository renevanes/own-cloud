/** Waar een opslagplaats staat en hoe hij heet, in woorden voor mensen. */
import { adapters, opslagIds } from "../cluster/adapters.js";
import { storeOfferId } from "../cluster/costs.js";
import { eigenPlek } from "../cluster/eigeneisen.js";
import { aanbieder } from "../cluster/lagen.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import type { Plek } from "./plekken.js";

/** UpCloud noemt bij opslag alleen een regio; elke regio staat in één datacenter (upcloud.com/docs/products/managed-object-storage/availability, 26-12-2026). */
const UPCLOUD_OPSLAG: Record<string, [string, string]> = { "europe-1": ["Helsinki", "FI"], "europe-2": ["Frankfurt", "DE"], "europe-3": ["Stockholm", "SE"], "europe-4": ["Kopenhagen", "DK"] };

/** Bij wie een opslag staat; de naam zegt het meestal, anders het adres. */
function opslagBij(s: StoreConfig): string | null {
  const id = storeOfferId(s.name, opslagIds()) ?? aanbieder(s);
  if (id) return id;
  const host = (() => { try { return new URL(s.endpoint ?? "").host; } catch { return ""; } })();
  return host.endsWith(".upcloudobjects.com") ? "upcloud" : host.endsWith(".your-objectstorage.com") ? "hetzner" : null;
}

/** Waar een opslag staat, in woorden voor mensen. */
export function opslagPlek(svc: ClusterService, s: StoreConfig, nodes = svc.nodes("status = 'ready'"), alle = adapters()): Plek {
  const werkt = svc.storeProgress.has(s.name) && !svc.storeFout?.has(s.name);
  if (s.eigen) {
    // Staat hij achter hetzelfde internetadres als een eigen server, dan is het dezelfde plek.
    const ip = (() => { try { return new URL(s.endpoint ?? "").hostname; } catch { return ""; } })(), buur = nodes.find((n) => n.ipv4 === ip && eigenPlek(n, nodes));
    return { soort: "kopie", stad: buur ? eigenPlek(buur, nodes) : s.eigen, land: s.country ?? null, cloud: null, naam: `Eigen machine ${s.eigen}`, werkt };
  }
  const id = opslagBij(s), a = alle.find((x) => x.id === id), regio = a?.storage?.regions.find((r) => r.id === s.region && r.endpoint);
  const upc = id === "upcloud" ? UPCLOUD_OPSLAG[s.region ?? ""] : undefined;
  return { soort: "kopie", stad: upc?.[0] ?? regio?.label ?? null, land: upc?.[1] ?? s.country ?? regio?.country ?? null, cloud: id, naam: a?.name ?? "Eigen opslag", kaart: `${id}/${s.region}`, werkt };
}

export type PlekNaam = (opslag: string) => { naam: string; land: string | null; /** Je cloud gebruikt deze opslag niet meer. */ weg?: boolean };
/** De naam van een opslag zoals mensen hem kennen. Kennen we de aanbieder niet, dan zoals hij in de instellingen heet. */
export function plekNaam(svc: ClusterService): PlekNaam {
  const noem = (s: StoreConfig) => { const p = opslagPlek(svc, s); return { naam: s.eigen ? p.naam : !p.cloud ? s.name : p.stad ? `${p.stad} · ${p.naam}` : p.naam, land: p.land }; };
  const bekend = new Map(svc.cfg.stores.map((s) => [s.name, noem(s)]));
  // Is de opslag er niet meer, dan zegt de naam meestal nog bij wie en waar hij stond: upcloud-europe-2, scaleway-nl-ams-backup.
  return (opslag) => bekend.get(opslag) ?? { ...noem({ name: opslag, type: "s3", purpose: "backup", region: opslag.replace(`${storeOfferId(opslag, opslagIds())}-`, "").replace(/-backup$/, "") }), weg: true };
}
