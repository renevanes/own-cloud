/** Waar het geld van een pakket heen gaat: de geschatte kosten, en de verdeling die een klant ziet. */
import type { Bundle } from "../config.js";
import type { Ctx } from "../context.js";
import { getSetting, setSetting } from "../db.js";
import { fromCents, toCents, vatSplit } from "../invoice.js";

/** Wat de kosten bepaalt: de servers en de opslag. */
export type Plek = Pick<Bundle, "placement" | "storage" | "includes">;

/** Geschatte maandkosten bij de aanbieders (excl. btw) volgens de servers en opslag van de bundel. */
export function estimateCost(ctx: Ctx, b: Plek | undefined) {
  if (!b) return null;
  const table = ctx.cfg.costs;
  const counts = new Map<string, number>();
  for (const p of b.placement) counts.set(p.size, (counts.get(p.size) ?? 0) + 1);
  const lines = [...counts].map(([size, count]) => {
    const each = table.servers[size];
    return { size, count, each: each ?? null, monthly: each ? fromCents(toCents(each) * count) : null };
  });
  const storageCents = Math.round(b.includes.storageGb * Number(table.storageGbMonthly) * 100 * b.storage.length);
  // Het IP-adres en de schijf bij Scaleway, en wat elke klant kost aan betalingen en een domeinnaam.
  const overig = b.placement.filter((p) => p.provider === "scaleway").length * toCents(table.scalewayServerMonthly) + toCents(table.customerMonthly);
  const total = lines.reduce((n, l) => n + (l.monthly ? toCents(l.monthly) : 0), 0) + storageCents + overig;
  return { other: fromCents(overig), lines, storage: { gb: b.includes.storageGb, copies: b.storage.length, monthly: fromCents(storageCents) }, total: fromCents(total), unknownSizes: lines.filter((l) => !l.each).map((l) => l.size) };
}

/** De kosten in centen, of null als we van een server de prijs niet weten. */
export function kostenVan(ctx: Ctx, b: Plek | undefined): number | null {
  const k = estimateCost(ctx, b);
  return k && !k.unknownSizes.length ? toCents(k.total) : null;
}

/** Bedragen als "12.34", excl. btw behalve `totaal`. De regels tellen precies op tot het totaal. */
export interface Verdeling { servers: string; opslag: string; betaling: string; vergoeding: string; btw: string; btwProcent: number; totaal: string }

/** De verdeling van een bedrag incl. btw, over een aantal maanden. Null als de kosten onbekend zijn of er geld bij moet. */
export function verdeling(ctx: Ctx, bedrag: string, b: Plek | undefined, maanden = 1): Verdeling | null {
  const k = estimateCost(ctx, b);
  if (!k || k.unknownSizes.length) return null;
  const totaal = toCents(bedrag), { excl, vat } = vatSplit(totaal, ctx.cfg.vatPercent);
  const kosten = toCents(k.total) * maanden, opslag = toCents(k.storage.monthly) * maanden, betaling = toCents(ctx.cfg.costs.customerMonthly) * maanden;
  if (excl < kosten) return null;
  return {
    servers: fromCents(kosten - opslag - betaling), opslag: fromCents(opslag), betaling: fromCents(betaling), vergoeding: fromCents(excl - kosten),
    btw: fromCents(vat), btwProcent: ctx.cfg.vatPercent, totaal: fromCents(totaal),
  };
}

/** Laat deze aanbieder zijn klanten de verdeling zien? */
export const toont = (ctx: Ctx) => getSetting<boolean>(ctx.db, "prijs_tonen") === true;
export const zetTonen = (ctx: Ctx, aan: boolean) => setSetting(ctx.db, "prijs_tonen", aan);
/** Voor een klant: de verdeling, als de aanbieder die laat zien. */
export const getoond = (ctx: Ctx, bedrag: string, b: Plek | undefined, maanden = 1) => (toont(ctx) ? verdeling(ctx, bedrag, b, maanden) : null);
