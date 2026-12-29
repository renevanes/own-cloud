/** Waar het geld van een pakket heen gaat: de geschatte kosten, en de verdeling die een klant ziet. */
import type { Bundle } from "../config.js";
import type { Ctx } from "../context.js";
import { getSetting, setSetting } from "../db.js";
import { fromCents, toCents, vatSplit } from "../bedrag.js";
import { domeinApart } from "./domeinnaam.js";
import { perGb } from "./tarief.js";

/** Wat de kosten bepaalt: de servers en de opslag, en of er een domeinnaam bij hoort. */
export type Plek = Pick<Bundle, "placement" | "storage" | "includes" | "domein">;

/** Rekenen we een domeinnaam apart, dan telt hij alleen mee voor wie er een via ons heeft. */
const zonderDomein = (ctx: Ctx, b: Plek) => !b.domein && domeinApart(ctx);
const klantMaand = (ctx: Ctx, b: Plek) => Math.max(0, toCents(ctx.cfg.costs.customerMonthly) - (zonderDomein(ctx, b) ? toCents(ctx.cfg.costs.domeinMonthly ?? "0") : 0));
/** Wat twaalf maanden één klant kosten aan betalingen en een domeinnaam: per maand betaald, of in één keer. In centen. */
const klantJaar = (ctx: Ctx, vast: boolean, b: Plek) => {
  const per = klantMaand(ctx, b);
  return per * 12 - (vast ? Math.min(per, toCents(ctx.cfg.costs.perBetaling ?? "0")) * 11 : 0);
};

/** Geschatte maandkosten bij de aanbieders (excl. btw) volgens de servers en opslag van de bundel. `vast`: als wij en de klant een jaar vooruit betalen. */
export function estimateCost(ctx: Ctx, b: Plek | undefined, vast = false) {
  if (!b) return null;
  const table = vast ? { ...ctx.cfg.costs, servers: { ...ctx.cfg.costs.servers, ...ctx.cfg.costs.serversJaar } } : ctx.cfg.costs;
  const counts = new Map<string, number>();
  for (const p of b.placement) counts.set(p.size, (counts.get(p.size) ?? 0) + 1);
  const lines = [...counts].map(([size, count]) => {
    const each = table.servers[size];
    return { size, count, each: each ?? null, monthly: each ? fromCents(toCents(each) * count) : null };
  });
  const storageCents = Math.round(b.includes.storageGb * perGb(table, b.storage) * 100);
  // Het IP-adres en de schijf bij Scaleway, en wat elke klant kost aan betalingen en een domeinnaam.
  const overig = b.placement.filter((p) => p.provider === "scaleway").length * toCents(table.scalewayServerMonthly) + Math.round(klantJaar(ctx, vast, b) / 12);
  const total = lines.reduce((n, l) => n + (l.monthly ? toCents(l.monthly) : 0), 0) + storageCents + overig;
  return { other: fromCents(overig), lines, storage: { gb: b.includes.storageGb, copies: b.storage.length, monthly: fromCents(storageCents) }, total: fromCents(total), unknownSizes: lines.filter((l) => !l.each).map((l) => l.size) };
}

/** De kosten in centen, of null als we van een server de prijs niet weten. */
export function kostenVan(ctx: Ctx, b: Plek | undefined): number | null {
  const k = estimateCost(ctx, b);
  return k && !k.unknownSizes.length ? toCents(k.total) : null;
}

/** Wat een heel jaar kost als het vooruit is betaald, in centen. Los van estimateCost, zodat er per maand niets wordt weggerond. */
export function kostenJaar(ctx: Ctx, b: Plek | undefined): number | null {
  const k = estimateCost(ctx, b, true);
  if (!b || !k || k.unknownSizes.length) return null;
  return (toCents(k.total) - Math.round(klantJaar(ctx, true, b) / 12)) * 12 + klantJaar(ctx, true, b);
}

/** Bedragen als "12.34", excl. btw behalve `totaal`. De regels tellen precies op tot het totaal. */
export interface Verdeling { servers: string; opslag: string; betaling: string; vergoeding: string; btw: string; btwProcent: number; totaal: string; /** Er zit geen domeinnaam in dit bedrag. */ zonderDomein?: true }

/** De verdeling van een bedrag incl. btw, over een aantal maanden of een vooruitbetaald jaar. Null als de kosten onbekend zijn of er geld bij moet. */
export function verdeling(ctx: Ctx, bedrag: string, b: Plek | undefined, periode: number | "jaar" = 1): Verdeling | null {
  const vast = periode === "jaar", maanden = vast ? 12 : periode, k = estimateCost(ctx, b, vast);
  if (!b || !k || k.unknownSizes.length) return null;
  const totaal = toCents(bedrag), { excl, vat } = vatSplit(totaal, ctx.cfg.vatPercent);
  const kosten = vast ? kostenJaar(ctx, b)! : toCents(k.total) * maanden, opslag = toCents(k.storage.monthly) * maanden;
  const betaling = vast ? klantJaar(ctx, true, b) : klantMaand(ctx, b) * maanden;
  if (excl < kosten) return null;
  return {
    servers: fromCents(kosten - opslag - betaling), opslag: fromCents(opslag), betaling: fromCents(betaling), vergoeding: fromCents(excl - kosten),
    btw: fromCents(vat), btwProcent: ctx.cfg.vatPercent, totaal: fromCents(totaal), ...(zonderDomein(ctx, b) ? { zonderDomein: true as const } : {}),
  };
}

/** Laat deze aanbieder zijn klanten de verdeling zien? */
export const toont = (ctx: Ctx) => getSetting<boolean>(ctx.db, "prijs_tonen") === true;
export const zetTonen = (ctx: Ctx, aan: boolean) => setSetting(ctx.db, "prijs_tonen", aan);
/** Voor een klant: de verdeling, als de aanbieder die laat zien. */
export const getoond = (ctx: Ctx, bedrag: string, b: Plek | undefined, periode: number | "jaar" = 1) => (toont(ctx) ? verdeling(ctx, bedrag, b, periode) : null);
