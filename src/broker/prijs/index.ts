/** Opbouw van de prijs en de jaarlijkse herziening: de routes voor het beheer. Wat er gebeurt staat in kosten.ts en kern.ts. */
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { UserError } from "../billing.js";
import { type StaffRow, audit } from "../staff.js";
import { type AdminHandler, inhoud } from "../werkplek/index.js";
import { bevestig, herzieningen, trekIn, voorstel, voorwaarden, vroegste } from "./kern.js";
import { estimateCost, toont, verdeling, zetTonen } from "./kosten.js";

export function registerPrijs(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const beeld = (s: StaffRow) => ({
    tonen: toont(ctx), eigenaar: s.role === "eigenaar", mail: !!ctx.cfg.smtpUrl, voorwaarden: voorwaarden(ctx), vroegste: vroegste(ctx),
    bundels: ctx.cfg.bundles.map((b) => ({ id: b.id, titel: b.title, prijs: b.monthly.value, verdeling: verdeling(ctx, b.monthly.value, b), onbekend: estimateCost(ctx, b)!.unknownSizes })),
    voorstel: voorstel(ctx), herzieningen: herzieningen(ctx),
  });
  const alleenEigenaar = (s: StaffRow) => { if (s.role !== "eigenaar") throw new UserError(403, "Alleen een eigenaar kan een prijs herzien"); };
  type Id = { Params: { id: string }; Body: any };
  app.get("/v1/admin/prijs", admin("offering", async (s) => beeld(s)));
  app.put<{ Body: any }>("/v1/admin/prijs", admin<{ Body: any }>("offering", async (s, req) => {
    const aan = inhoud(req).tonen;
    if (typeof aan !== "boolean") throw new UserError(400, "Kies aan of uit");
    zetTonen(ctx, aan); audit(ctx, s, "prijs-tonen", null, { aan });
    return beeld(s);
  }));
  app.post<{ Body: any }>("/v1/admin/prijs/herziening", admin<{ Body: any }>("offering", async (s, req) => {
    alleenEigenaar(s);
    const b = inhoud(req), r = await bevestig(ctx, s, b);
    audit(ctx, s, "prijs-herzien", r.id, { ingang: b.ingang, klanten: r.klanten });
    return beeld(s);
  }));
  app.post<Id>("/v1/admin/prijs/herziening/:id/intrekken", admin<Id>("offering", async (s, req) => {
    alleenEigenaar(s); trekIn(ctx, s, req.params.id); audit(ctx, s, "prijs-ingetrokken", req.params.id);
    return beeld(s);
  }));
}
