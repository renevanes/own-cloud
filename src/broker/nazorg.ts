/**
 * Wat na het betalen nog kan misgaan, en wat na het opzeggen nog moet gebeuren:
 * - terugbetalingen volgen: Mollie laat een terugbetaling zonder genoeg saldo stil in de wachtrij staan ("queued", zonder
 *   webhook) en kan hem later alsnog laten mislukken (docs.mollie.com/docs/refunds, nagekeken 24-12-2026);
 * - 30 dagen na het einde: de klant hoort het een week vooraf, de aanbieder krijgt "Op te ruimen". Wissen doet hij zelf, want
 *   dat kan niet terug.
 */
import type { Ctx } from "./context.js";
import { type OrderRow, event, getCustomer, orderState, patchState } from "./db.js";
import { getBrand } from "./brand.js";
import { trySend } from "./mail.js";
import { stuurPost, voorBeheer, voorKlant } from "./post.js";
import { todayNl } from "./dag.js";
import { dateNl, euro } from "./bedrag.js";
import { isApart } from "./apart/soort.js";

export const BEWAREN = 30;
const VOORAF = 7, UUR = 3600_000;
const plus = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// ───────── Opruimen na het einde ─────────

/** Tot en met wanneer de gegevens van een opgezegde klant bewaard blijven, of null als er niets (meer) te bewaren is. */
export const bewaarTot = (o: OrderRow) => (o.status === "cancelled" && !isApart(o) && o.paid_at && o.ends_at && !orderState(o).cleanedAt ? plus(o.ends_at, BEWAREN) : null);
const beeindigd = (ctx: Ctx) => ctx.db.prepare("SELECT * FROM orders WHERE status = 'cancelled' AND paid_at IS NOT NULL AND ends_at IS NOT NULL").all() as OrderRow[];
/** Bestellingen waarvan de bewaartijd voorbij is en die nog niet zijn opgeruimd. */
export const opTeRuimen = (ctx: Ctx, vandaag = todayNl()) => beeindigd(ctx).filter((o) => { const t = bewaarTot(o); return !!t && vandaag > t; });

export async function opruimBerichten(ctx: Ctx, vandaag = todayNl()) {
  for (const o of beeindigd(ctx)) {
    const tot = bewaarTot(o), st = orderState(o);
    if (!tot) continue;
    // Per einddatum: wie de opzegging terugdraait en later weer opzegt, krijgt de berichten opnieuw.
    if (vandaag >= plus(tot, -VOORAF) && vandaag <= tot && st.wisBericht !== tot) {
      patchState(ctx.db, o.id, { wisBericht: tot });
      const brand = getBrand(ctx).name;
      voorKlant(ctx, getCustomer(ctx.db, o.customer_id)!, `Je cloud ${o.domain} wordt binnenkort gewist`,
        (vast) => `Hallo,\n\nJe abonnement voor ${vast(o.domain)} is afgelopen. We bewaren je gegevens nog tot en met ${dateNl(tot)}. Daarna wissen we je cloud en kan niemand hem nog terughalen.\n\nWil je iets houden, download het dan voor die tijd uit je cloud. Wil je toch doorgaan, of overstappen naar een andere aanbieder? Kies dan voor die tijd in de app, onder Abonnement, Toch doorgaan.\n\nGroet,\n${vast(brand)}`);
      event(ctx.db, o.id, "wis-bericht", { tot });
    }
    if (vandaag > tot && st.opruimBericht !== tot) {
      patchState(ctx.db, o.id, { opruimBericht: tot });
      voorBeheer(ctx, "opruimen", `Op te ruimen: ${o.domain}`,
        `De bewaartijd van bestelling ${o.id} (${o.domain}) is voorbij. Ruim hem op in het beheer: ${ctx.cfg.publicUrl}/beheer/#/klant/${o.id}. Zolang de servers draaien, betaal jij ervoor.`, `${o.domain}, bewaard tot en met ${dateNl(tot)}`);
    }
  }
  await stuurPost(ctx);
}

// ───────── Terugbetalingen volgen ─────────

const KLAAR = ["refunded", "failed", "canceled"];
interface RefundRow { id: string; payment_id: string; order_id: string; amount: string; status: string | null; created_at: number; gekeken_at: number | null; gemeld_at: number | null }
/** Mislukt, of langer dan drie dagen in de wachtrij: daar moet iemand iets mee. */
const vast = (r: RefundRow, now = Date.now()) => ["failed", "canceled"].includes(r.status ?? "") || (r.status === "queued" && now - r.created_at > 3 * 24 * UUR);
export const terugbetalingenVast = (ctx: Ctx) => (ctx.db.prepare("SELECT * FROM refunds WHERE status IN ('failed','canceled','queued')").all() as RefundRow[]).filter((r) => vast(r)).length;

export async function volgTerugbetalingen(ctx: Ctx, now = Date.now()) {
  const rows = ctx.db.prepare(`SELECT * FROM refunds WHERE COALESCE(status, '') NOT IN (${KLAAR.map(() => "?").join(",")}) AND id LIKE 're\\_%' ESCAPE '\\' AND id NOT LIKE 're\\_local%' ESCAPE '\\' AND COALESCE(gekeken_at, 0) < ? ORDER BY COALESCE(gekeken_at, 0) LIMIT 20`)
    .all(...KLAAR, now - 6 * UUR) as RefundRow[];
  for (const r of rows) {
    ctx.db.prepare("UPDATE refunds SET gekeken_at = ? WHERE id = ?").run(now, r.id);
    try {
      const status = String((await ctx.apis.mollie.getRefund(r.payment_id, r.id))?.status ?? "") || r.status;
      if (status !== r.status) { ctx.db.prepare("UPDATE refunds SET status = ? WHERE id = ?").run(status, r.id); event(ctx.db, r.order_id, "refund-status", { id: r.id, status }); }
      if (vast({ ...r, status }, now) && !r.gemeld_at) {
        ctx.db.prepare("UPDATE refunds SET gemeld_at = ? WHERE id = ?").run(now, r.id);
        await trySend(ctx.mail, ctx.cfg.adminEmail, `Terugbetaling niet gelukt: ${euro(r.amount)}`,
          `De terugbetaling ${r.id} van ${euro(r.amount)} (bestelling ${r.order_id}) ${status === "queued" ? "wacht op genoeg saldo bij Mollie. Vul je saldo aan, dan gaat hij vanzelf door" : "is mislukt. Maak het bedrag zelf over aan de klant"}. Bij een herroeping moet het geld binnen 14 dagen terug zijn.`);
      }
    } catch (e) { event(ctx.db, r.order_id, "refund-poll-error", (e as Error).message); }
  }
}

export async function nazorg(ctx: Ctx) {
  await opruimBerichten(ctx);
  if (ctx.cfg.mollie.apiKey) await volgTerugbetalingen(ctx);
}
