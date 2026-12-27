/** Een server van een klant opnieuw starten: de ene handeling bij een storing waar de aanbieder geen sleutel van de cloud voor nodig heeft. Er wordt niets gewist. */
import { type Ctx, withLock } from "../context.js";
import { event, getOrder, orderState, patchState } from "../db.js";
import { UserError } from "../fout.js";
import { nietApart } from "../apart/soort.js";
import { projectServers } from "../ops.js";
import { isProxied, serverApi } from "../servers.js";

/** Zo lang na een herstart blijven de andere servers met rust: zo gaan ze nooit tegelijk uit. */
const RUST = 5 * 60_000;

export const herstart = (ctx: Ctx, orderId: string, serverId: string) => withLock(orderId, async () => {
  const o = getOrder(ctx.db, orderId)!;
  nietApart(o);
  if (!["ready", "payment_problem"].includes(o.status)) throw new UserError(409, "Deze cloud staat nu niet aan");
  const vorige = orderState<{ herstart?: number }>(o).herstart;
  if (vorige && Date.now() - vorige < RUST) throw new UserError(409, "Er start net al een server van deze klant opnieuw. Wacht vijf minuten, zodat ze niet tegelijk uit zijn.");
  const s = (await projectServers(ctx, o)).find((x) => x.id === serverId);
  if (!s) throw new UserError(404, "Deze server bestaat niet meer");
  if (s.state !== "running") throw new UserError(409, "Deze server staat niet aan");
  if (isProxied(s.provider)) await serverApi(ctx, s.provider).restart(s.id);
  else await ctx.apis.scaleway.serverAction(s.zone, s.id, "reboot");
  patchState(ctx.db, o.id, { herstart: Date.now() });
  event(ctx.db, o.id, "server-herstart", { server: s.name || s.id });
  return { server: s.name || s.id };
});
