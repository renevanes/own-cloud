/**
 * De vaste vergoeding per pakket (excl. btw). Worden de kosten lager of hoger, dan blijft die gelijk en zegt het beheer welke prijs daarbij
 * hoort. De prijs van een pakket verandert nooit vanzelf: de eigenaar neemt hem over, voor nieuwe klanten. Wie al klant is gaat mee met de
 * jaarlijkse herziening (kern.ts), die op dezelfde manier rekent.
 */
import type { Bundle } from "../config.js";
import { type Ctx, bundleOf } from "../context.js";
import { getSetting, setSetting } from "../db.js";
import { euro, fromCents, toCents, vatSplit } from "../bedrag.js";
import { putBundle } from "../brand.js";
import { UserError } from "../fout.js";
import { kostenVan } from "./kosten.js";

const lees = (ctx: Ctx) => getSetting<Record<string, number>>(ctx.db, "vaste_vergoeding") ?? {};
/** Wat er nu overblijft, of null als we de kosten niet kennen of er geld bij moet. */
function over(ctx: Ctx, b: Bundle) {
  const kosten = kostenVan(ctx, b), n = kosten === null ? null : vatSplit(toCents(b.monthly.value), ctx.cfg.vatPercent).excl - kosten;
  return n !== null && n >= 0 ? n : null;
}

/** Van elk pakket dat nog geen vergoeding heeft. Draait ook vlak voordat de kosten of een pakket wijzigen, zodat het verschil meetelt. */
export function onthoudVergoeding(ctx: Ctx) {
  const v = lees(ctx), erbij = ctx.cfg.bundles.filter((b) => v[b.id] === undefined && over(ctx, b) !== null);
  if (erbij.length) setSetting(ctx.db, "vaste_vergoeding", { ...v, ...Object.fromEntries(erbij.map((b) => [b.id, over(ctx, b)!])) });
}
/** De eigenaar koos zelf een prijs: de vergoeding die daarbij hoort is vanaf nu de vaste. */
export function zelfGeprijsd(ctx: Ctx, id: string) {
  const { [id]: _oud, ...rest } = lees(ctx);
  setSetting(ctx.db, "vaste_vergoeding", rest); onthoudVergoeding(ctx);
}

/** De prijs (centen, incl. btw) waarbij de vergoeding gelijk blijft, of null als we iets niet weten. */
export function passend(ctx: Ctx, b: Bundle) {
  const vast = lees(ctx)[b.id], kosten = kostenVan(ctx, b);
  if (vast === undefined || kosten === null) return null;
  let p = Math.max(1, Math.floor(((kosten + vast) * (100 + ctx.cfg.vatPercent)) / 100) - 1);
  while (vatSplit(p, ctx.cfg.vatPercent).excl - kosten < vast) p++;
  // Twee prijzen met een cent verschil kunnen zonder btw hetzelfde zijn: dan is er niets veranderd.
  return Math.abs(p - toCents(b.monthly.value)) <= 1 ? toCents(b.monthly.value) : p;
}
export function vastBeeld(ctx: Ctx, b: Bundle) {
  const vast = lees(ctx)[b.id], p = passend(ctx, b);
  return { vergoeding: vast === undefined ? null : fromCents(vast), passend: p === null ? null : fromCents(p) };
}

/** Neemt de passende prijs over. `prijs` is wat de eigenaar zag: is dat intussen anders, dan kijkt hij eerst opnieuw. */
export function neemOver(ctx: Ctx, id: string, prijs: unknown) {
  const b = bundleOf(ctx, id), p = b && ctx.cfg.bundles.includes(b) ? passend(ctx, b) : null;
  if (!b || p === null) throw new UserError(404, "Voor dit pakket is er geen prijs om over te nemen");
  if (String(prijs) !== fromCents(p)) throw new UserError(409, "De kosten zijn intussen veranderd. Kijk de prijs opnieuw na.");
  if (p === toCents(b.monthly.value)) throw new UserError(409, `De prijs van ${b.title} is al ${euro(p)}`);
  const was = b.monthly.value;
  putBundle(ctx, { ...b, monthly: { ...b.monthly, value: fromCents(p) } });
  return { was, wordt: fromCents(p) };
}
