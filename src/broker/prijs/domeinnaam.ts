/**
 * Een domeinnaam apart rekenen. Een domeinnaam kost geld, maar alleen wie er een via ons krijgt maakt die kosten. Staat dit aan, dan zit hij niet
 * meer in de prijs van een pakket: die kan dus omlaag, en alleen wie een domeinnaam via ons neemt of naar ons verhuist betaalt ervoor. Staat uit
 * tot de eigenaar het aanzet.
 */
import type { Ctx } from "../context.js";
import { type DomainMode, getSetting, setSetting } from "../db.js";
import { euro, fromCents, toCents } from "../bedrag.js";
import { UserError } from "../fout.js";

/** `prijs`: per maand, met btw; null = wat hij ons kost, met btw. */
interface Apart { aan: boolean; prijs: string | null }
const lees = (ctx: Ctx): Apart => ({ aan: false, prijs: null, ...getSetting<Partial<Apart>>(ctx.db, "domein_apart") });
export const domeinApart = (ctx: Ctx) => lees(ctx).aan;

/** Regelt deze aanbieder de domeinnaam: nieuw geregistreerd, of naar hem verhuisd? */
export const viaOns = (mode: DomainMode) => mode === "register" || mode === "transfer";
/** Wat hij ons per maand kost, met btw, naar boven afgerond. */
const kostprijs = (ctx: Ctx) => Math.ceil(Number(((toCents(ctx.cfg.costs.domeinMonthly ?? "0") * (100 + ctx.cfg.vatPercent)) / 100).toFixed(6)));
/** Wat een domeinnaam per maand kost (centen, met btw). Nooit minder dan wat wij betalen, ook niet als dat intussen meer werd. */
export function domeinPrijs(ctx: Ctx) { const a = lees(ctx); return Math.max(kostprijs(ctx), a.prijs ? toCents(a.prijs) : 0); }
/** Wat deze klant bovenop zijn pakket betaalt. */
export const domeinCents = (ctx: Ctx, mode: DomainMode) => (domeinApart(ctx) && viaOns(mode) ? domeinPrijs(ctx) : 0);

export const domeinBeheer = (ctx: Ctx) => ({ ...lees(ctx), kostprijs: fromCents(kostprijs(ctx)), nu: fromCents(domeinPrijs(ctx)) });
export function zetDomeinApart(ctx: Ctx, b: { aan?: unknown; prijs?: unknown }) {
  const t = String(b.prijs ?? "").trim().replace(",", ".");
  if (typeof b.aan !== "boolean") throw new UserError(400, "Kies aan of uit");
  if (t && !/^\d{1,3}(\.\d{1,2})?$/.test(t)) throw new UserError(400, "Vul een bedrag in zoals 1,50, of laat het leeg");
  if (t && toCents(t) < kostprijs(ctx)) throw new UserError(409, `Lager dan ${euro(fromCents(kostprijs(ctx)))} kan niet: zoveel kost een domeinnaam ons, met btw`);
  setSetting(ctx.db, "domein_apart", { aan: b.aan, prijs: t ? fromCents(toCents(t)) : null } satisfies Apart);
}
