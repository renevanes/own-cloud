/** Regels en pakketten: de routes voor het beheer. Wat er gebeurt staat in kern.ts. */
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { getOrder } from "../db.js";
import { UserError } from "../billing.js";
import { audit } from "../staff.js";
import { type AdminHandler, inhoud } from "../werkplek/index.js";
import { groepen } from "../werkplek/clouds.js";
import { catalogus, cloudRegels, regelsVan, zetRegel, zetZonder, zonder } from "./kern.js";

export function registerRegels(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const lopend = (bundel: string) => ctx.db.prepare("SELECT COUNT(*) FROM orders WHERE bundle = ? AND status IN ('ready','payment_problem')").pluck().get(bundel) as number;
  const beeld = () => {
    const lijst = groepen(ctx);
    return {
      ...catalogus(ctx), alle: ctx.db.prepare("SELECT COUNT(*) FROM orders WHERE status IN ('ready','payment_problem')").pluck().get() as number,
      groepen: [{ id: "", naam: "", clouds: 0 }, ...lijst].map((g) => ({ ...g, regels: regelsVan(ctx.db, g.id) })),
      bundels: ctx.cfg.bundles.map((b) => ({ id: b.id, titel: b.title, zonder: zonder(ctx.db, b.id), clouds: lopend(b.id) })),
    };
  };
  type Body = { Body: any };
  type Id = { Params: { id: string }; Body: any };
  app.get("/v1/admin/regels", admin("offering", async () => beeld()));
  app.put<Body>("/v1/admin/regels", admin<Body>("offering", async (s, req) => {
    const b = inhoud(req), groep = String(b.groep ?? "");
    zetRegel(ctx, groep, b.id, b.stand, b.waarde);
    audit(ctx, s, "regel", String(b.id), { groep: groep || "alle", stand: b.stand, waarde: b.waarde });
    return beeld();
  }));
  app.put<Id>("/v1/admin/regels/bundels/:id", admin<Id>("offering", async (s, req) => {
    zetZonder(ctx, req.params.id, inhoud(req).zonder);
    audit(ctx, s, "bundel-onderdelen", req.params.id, { zonder: inhoud(req).zonder });
    return beeld();
  }));
  app.get<Id>("/v1/admin/clouds/:id/regels", admin<Id>("customers.read", async (_s, req) => {
    const o = getOrder(ctx.db, req.params.id);
    if (!o) throw new UserError(404, "Deze bestelling bestaat niet");
    return cloudRegels(ctx, o);
  }));
}
