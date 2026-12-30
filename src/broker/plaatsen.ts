/**
 * Waar de servers van een klant mogen staan, en hoeveel. De eigenaar kan een pakket anders samenstellen terwijl er al klanten zijn. Een nieuwe klant
 * krijgt het nieuwe pakket; wie er al was houdt zijn servers, en moet er een kunnen vervangen. Daarom telt allebei: het pakket zoals het nu is, en zoals
 * het was toen deze klant het nam.
 */
import type { BundlePlacement } from "./config.js";
import { type Ctx, bundleOf } from "./context.js";
import type { OrderRow } from "./db.js";
import { serversVan } from "./prijs/kern.js";

const lijsten = (ctx: Ctx, o: OrderRow): BundlePlacement[][] => [bundleOf(ctx, o.bundle)?.placement ?? [], serversVan(ctx, o)];
/** Alle plekken van deze klant, eventueel bij één aanbieder. */
export const plaatsenVan = (ctx: Ctx, o: OrderRow, bij?: string) => lijsten(ctx, o).flat().filter((p) => !bij || p.provider === bij);
/** Hoeveel servers er bij het pakket horen: het meeste van de twee. */
export function aantalVan(ctx: Ctx, o: OrderRow, bij?: string) {
  const n = lijsten(ctx, o).map((l) => l.filter((p) => !bij || p.provider === bij).length), i = bij ? undefined : bundleOf(ctx, o.bundle)?.includes;
  return Math.max(...n, i ? i.dataServers + i.witnesses : 0);
}
