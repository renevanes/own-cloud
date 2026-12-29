/** Opbouw van de prijs en de jaarlijkse herziening: de routes voor het beheer. Wat er gebeurt staat in kosten.ts en kern.ts. */
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import { bevestig, herzieningen, onthoudDomeinen, trekIn, voorstel, voorwaarden, vroegste } from "./kern.js";
import { jaarBeheer, zetJaar } from "./jaar.js";
import { jaarInstelling } from "./jaarstand.js";
import { estimateCost, toont, verdeling, zetTonen } from "./kosten.js";
import { neemOver, onthoudVergoeding, vastBeeld } from "./vast.js";
import { domeinBeheer, zetDomeinApart } from "./domeinnaam.js";
import { UserError } from "../fout.js";
import { type StaffRow, audit } from "../verslag.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";

export function registerPrijs(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const beeld = (s: StaffRow) => ({
    tonen: toont(ctx), eigenaar: s.role === "eigenaar", mail: !!ctx.cfg.smtpUrl, voorwaarden: voorwaarden(ctx), vroegste: vroegste(ctx),
    bundels: ctx.cfg.bundles.map((b) => ({ id: b.id, titel: b.title, prijs: b.monthly.value, verdeling: verdeling(ctx, b.monthly.value, b), onbekend: estimateCost(ctx, b)!.unknownSizes, ...vastBeeld(ctx, b) })),
    jaar: jaarBeheer(ctx), domein: domeinBeheer(ctx),
    voorstel: voorstel(ctx), herzieningen: herzieningen(ctx),
  });
  const alleenEigenaar = (s: StaffRow, wat = "Alleen een eigenaar kan een prijs herzien") => { if (s.role !== "eigenaar") throw new UserError(403, wat); };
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
  // Voor nieuwe klanten; wie al klant is gaat mee met de herziening hierboven.
  app.post<Id>("/v1/admin/prijs/pakket/:id/overnemen", admin<Id>("offering", async (s, req) => {
    alleenEigenaar(s, "Alleen een eigenaar kan een prijs overnemen");
    const r = neemOver(ctx, req.params.id, inhoud(req).prijs);
    audit(ctx, s, "bundle-change", req.params.id, { monthly: r.wordt, was: r.was });
    return beeld(s);
  }));
  app.put<{ Body: any }>("/v1/admin/prijs/jaar", admin<{ Body: any }>("offering", async (s, req) => {
    alleenEigenaar(s, "Alleen een eigenaar kan een jaar vast aanbieden");
    zetJaar(ctx, inhoud(req)); audit(ctx, s, "prijs-jaar", null, jaarInstelling(ctx));
    return beeld(s);
  }));
  app.put<{ Body: any }>("/v1/admin/prijs/domein", admin<{ Body: any }>("offering", async (s, req) => {
    alleenEigenaar(s, "Alleen een eigenaar kan kiezen hoe een domeinnaam telt");
    // Eerst vastleggen wat er nu overblijft en wie zijn domeinnaam al betaalt: anders verandert ongemerkt je vergoeding.
    onthoudVergoeding(ctx); onthoudDomeinen(ctx);
    zetDomeinApart(ctx, inhoud(req)); audit(ctx, s, "prijs-domein", null, inhoud(req));
    return beeld(s);
  }));
  app.post<Id>("/v1/admin/prijs/herziening/:id/intrekken", admin<Id>("offering", async (s, req) => {
    alleenEigenaar(s); trekIn(ctx, s, req.params.id); audit(ctx, s, "prijs-ingetrokken", req.params.id);
    return beeld(s);
  }));
}
