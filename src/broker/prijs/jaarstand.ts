/**
 * Een jaar vast: wat de aanbieder instelde, en wat er bij een bestelling is afgesproken. De klant betaalt twaalf maanden in één keer en kan
 * niet tussentijds stoppen. Daarna loopt het abonnement per maand door, tegen `orders.amount`. Wat zo'n jaar kost staat in jaar.ts.
 */
import { type Ctx, addMonths, paidThrough } from "../context.js";
import { type OrderRow, type PaymentRow, getSetting, setSetting } from "../db.js";
import { todayNl } from "../dag.js";
import { dateNl, fromCents } from "../bedrag.js";
import { UserError } from "../fout.js";

export const JAAR = 12;

/** `prijzen`: per pakket een zelf gekozen prijs per maand (incl. btw). Zonder keuze is het de laagste prijs die kan. */
export interface JaarInstelling { aan: boolean; prijzen: Record<string, string> }
export const jaarInstelling = (ctx: Ctx): JaarInstelling => ({ aan: false, prijzen: {}, ...(getSetting<Partial<JaarInstelling>>(ctx.db, "jaar_vast") ?? {}) });
export const zetJaarInstelling = (ctx: Ctx, n: JaarInstelling) => setSetting(ctx.db, "jaar_vast", n);

/** Alles in centen, incl. btw: per maand en voor het hele jaar. */
export interface Jaar { per_maand: number; cents: number; herinnerd_at: number | null }
export const jaarVan = (ctx: Ctx, orderId: string) => ctx.db.prepare("SELECT per_maand, cents, herinnerd_at FROM prijs_jaar WHERE order_id = ?").get(orderId) as Jaar | undefined;
export const legJaarVast = (ctx: Ctx, orderId: string, j: { perMaand: number; totaal: number }) =>
  ctx.db.prepare("INSERT INTO prijs_jaar (order_id, per_maand, cents) VALUES (?, ?, ?)").run(orderId, j.perMaand, j.totaal);

type Bestelling = Pick<OrderRow, "id" | "paid_at">;
/** Hoeveel maanden de eerste betaling van deze bestelling dekt. */
export const eersteMaanden = (ctx: Ctx, orderId: string) => (jaarVan(ctx, orderId) ? JAAR : 1);
/** De dag waarop het jaar om is (dan volgt de eerste maandbetaling), of null als er geen betaald jaar is. */
export const jaarTot = (ctx: Ctx, o: Bestelling) => (o.paid_at && jaarVan(ctx, o.id) ? addMonths(todayNl(new Date(o.paid_at)), JAAR) : null);
/** Het jaar dat nu loopt. */
export function lopendJaar(ctx: Ctx, o: Bestelling, vandaag = todayNl()) {
  const j = jaarVan(ctx, o.id), tot = jaarTot(ctx, o);
  return j && tot && tot > vandaag ? { tot, perMaand: fromCents(j.per_maand), totaal: fromCents(j.cents) } : null;
}
/** Tot wanneer er is betaald: het einde van het jaar, of van de maand. */
export const betaaldTot = (ctx: Ctx, o: OrderRow) => lopendJaar(ctx, o)?.tot ?? paidThrough(o.subscription_start);
/** Wat iemand nu per maand betaalt; bij een jaar vast het jaarbedrag gedeeld door twaalf. */
export const maandbedrag = (ctx: Ctx, o: OrderRow) => lopendJaar(ctx, o)?.perMaand ?? o.amount;

/** Het pakket, de gebruikers en de opslag liggen dat jaar vast: het jaar is al betaald, dus een ander bedrag kan pas daarna. */
export function nietInJaar(ctx: Ctx, o: OrderRow) {
  const j = lopendJaar(ctx, o);
  if (j) throw new UserError(409, `Je hebt een jaar vast tot ${dateNl(j.tot)}. Tot die dag blijft je pakket zoals het is. Heb je meer nodig, vraag het dan bij Hulp vragen.`);
}

/** Ging deze betaling over het hele jaar? Dat is de eerste betaling, of het alsnog betalen daarvan. */
export function overJaar(ctx: Ctx, p: Pick<PaymentRow, "order_id" | "kind" | "covers">) {
  if (!jaarVan(ctx, p.order_id)) return false;
  if ((p.kind ?? "first") === "first") return true;
  return (JSON.parse(p.covers ?? "[]") as string[]).some((id) => (ctx.db.prepare("SELECT kind FROM payments WHERE id = ?").get(id) as { kind: string | null } | undefined)?.kind === "first");
}
