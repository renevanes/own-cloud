/** Clouds die de aanbieder beheert: de routes voor het beheer. Wat het betekent staat in kern.ts. */
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { getOrder, setSetting } from "../db.js";
import { UserError } from "../fout.js";
import { audit } from "../verslag.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";
import { herstart } from "./herstart.js";
import { beheerAan, zetBeheerd } from "./kern.js";

export function registerBeheerd(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  type Id = { Params: { id: string }; Body: any };
  const order = (id: string) => { const o = getOrder(ctx.db, id); if (!o) throw new UserError(404, "Deze bestelling bestaat niet"); return o; };
  const beeld = () => ({ aan: beheerAan(ctx), clouds: ctx.db.prepare("SELECT COUNT(*) FROM orders WHERE status IN ('ready','payment_problem') AND json_extract(state, '$.beheerd') = 1").pluck().get() as number });
  app.get("/v1/admin/beheerd", admin("offering", async () => beeld()));
  app.put<{ Body: any }>("/v1/admin/beheerd", admin<{ Body: any }>("offering", async (s, req) => {
    const aan = inhoud(req).aan === true;
    setSetting(ctx.db, "beheerd", { aan }); audit(ctx, s, "beheer-aanbod", null, { aan });
    return beeld();
  }));
  app.put<Id>("/v1/admin/orders/:id/beheerd", admin<Id>("customers.act", async (s, req) => {
    const o = order(req.params.id), aan = inhoud(req).beheerd;
    if (zetBeheerd(ctx, o, aan, s.email)) audit(ctx, s, "beheer-klant", o.id, { aan });
    return { beheerd: aan };
  }));
  app.post<Id>("/v1/admin/orders/:id/herstart", admin<Id>("customers.act", async (s, req) => {
    const r = await herstart(ctx, order(req.params.id).id, String(inhoud(req).server ?? ""));
    audit(ctx, s, "server-herstart", req.params.id, r);
    return r;
  }));
}
