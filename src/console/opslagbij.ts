/** Bij welke aanbieder een opslagplaats staat: aan het adres te zien, en anders aan de naam. */
import { adapters } from "../cluster/adapters.js";
import { storeOfferId } from "../cluster/costs.js";
import { aanbieder } from "../cluster/lagen.js";
import type { StoreConfig } from "../cluster/stores.js";

export function opslagBij(s: StoreConfig): string | null {
  const host = (() => { try { return new URL(s.endpoint ?? "").hostname; } catch { return ""; } })();
  return aanbieder(s) ?? (host.endsWith(".upcloudobjects.com") ? "upcloud" : storeOfferId(s.name, adapters().map((a) => a.id)));
}
