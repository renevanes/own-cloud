/** De werkplek van een aanbieder met veel klanten: routes. Wat er gebeurt staat in clouds.ts, hulp.ts en storingspagina.ts. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../context.js";
import { type OrderRow, getOrder, setSetting } from "../db.js";
import { UserError } from "../billing.js";
import { RateLimit } from "../codes.js";
import { type Perm, type StaffRow, audit, can } from "../staff.js";
import type { TicketRow } from "../support.js";
import { taalVan } from "../../taal/index.js";
import { vertaalBericht, vertaalOm } from "../../taal/berichten.js";
import { bewaarGroep, cloudsView, dagen, groei, groepVan, groepen, notitieErbij, notitieWeg, notities, wisGroep, zetGroep } from "./clouds.js";
import { gebruikView } from "./gebruik.js";
import { antwoorden, bewaarAntwoord, helpers, hulpCijfers, oordeelTicket, werkNotitie, werkNotities, werkView, wisAntwoord, zetOordeel, zetWerk } from "./hulp.js";
import { pagina, registerStoringspagina, storingspaginaAan } from "./storingspagina.js";

export type HttpError = (reply: FastifyReply, status: number, error: string) => unknown;
export type AdminHandler = <R extends { Params?: any; Body?: any; Querystring?: any }>(perm: Perm, fn: (s: StaffRow, req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>) =>
  (req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>;
export const inhoud = (req: { body?: unknown }) => (req.body ?? {}) as Record<string, any>;
type Id = { Params: { id: string }; Body: any };

export function registerWerkplek(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, httpError: HttpError, prijs: (o: OrderRow) => { price: { excl: string }; margin: string | null }) {
  const db = ctx.db;
  const order = (id: string) => { const o = getOrder(db, id); if (!o) throw new UserError(404, "Deze bestelling bestaat niet"); return o; };
  const ticket = (id: string) => { const t = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as TicketRow | undefined; if (!t) throw new UserError(404, "Deze hulpvraag bestaat niet"); return t; };

  // ── Alle clouds ──
  app.get("/v1/admin/clouds", admin("health", async (s, req) => ({ ...cloudsView(ctx, can(s.role, "costs") ? prijs : null), ...(can(s.role, "money") ? { groei: groei(ctx) } : {}), gebruik: gebruikView(ctx, (n) => vertaalBericht(taalVan(req), n, { los: true })) })));
  app.get<Id>("/v1/admin/clouds/:id/werk", admin<Id>("customers.read", async (_s, req) => {
    const o = order(req.params.id);
    return { groep: groepVan(ctx, o.id), groepen: groepen(ctx), notities: notities(ctx, o.customer_id), dagen: dagen(ctx, o.id, 30) };
  }));
  app.post<{ Body: any }>("/v1/admin/clouds/groep", admin<{ Body: any }>("customers.act", async (s, req) => {
    const groepId = inhoud(req).groepId ? String(inhoud(req).groepId) : null, n = zetGroep(ctx, inhoud(req).orderIds, groepId);
    audit(ctx, s, "groep-zet", groepId, { clouds: n });
    return { ok: true, clouds: n };
  }));

  // ── Klantgroepen ──
  app.post<{ Body: any }>("/v1/admin/klantgroepen", admin<{ Body: any }>("customers.act", async (s, req) => { const id = bewaarGroep(ctx, inhoud(req).naam); audit(ctx, s, "groep-nieuw", id); return { id, groepen: groepen(ctx) }; }));
  app.put<Id>("/v1/admin/klantgroepen/:id", admin<Id>("customers.act", async (s, req) => { bewaarGroep(ctx, inhoud(req).naam, req.params.id); audit(ctx, s, "groep-naam", req.params.id); return { groepen: groepen(ctx) }; }));
  app.delete<Id>("/v1/admin/klantgroepen/:id", admin<Id>("customers.act", async (s, req) => { wisGroep(ctx, req.params.id); audit(ctx, s, "groep-weg", req.params.id); return { groepen: groepen(ctx) }; }));

  // ── Notities bij een klant ──
  app.post<Id>("/v1/admin/klanten/:id/notities", admin<Id>("tickets", async (s, req) => { notitieErbij(ctx, s, req.params.id, inhoud(req).body); audit(ctx, s, "notitie-nieuw", req.params.id); return { notities: notities(ctx, req.params.id) }; }));
  app.delete<{ Params: { id: string; nr: string } }>("/v1/admin/klanten/:id/notities/:nr", admin<{ Params: { id: string; nr: string } }>("tickets", async (s, req) => {
    notitieWeg(ctx, s, req.params.id, Number(req.params.nr)); audit(ctx, s, "notitie-weg", req.params.id); return { notities: notities(ctx, req.params.id) };
  }));

  // ── Hulpvragen verdelen ──
  app.get("/v1/admin/hulp", admin("tickets", async (s) => ({ ik: s.id, helpers: helpers(ctx), antwoorden: antwoorden(ctx), cijfers: hulpCijfers(ctx) })));
  app.get<Id>("/v1/admin/tickets/:id/werk", admin<Id>("tickets", async (_s, req) => { const t = ticket(req.params.id); return { ...werkView(ctx, t), notities: werkNotities(ctx, t.id) }; }));
  app.put<Id>("/v1/admin/tickets/:id/werk", admin<Id>("tickets", async (s, req) => { const t = ticket(req.params.id); audit(ctx, s, "ticket-werk", t.id, zetWerk(ctx, t, inhoud(req))); return werkView(ctx, t); }));
  app.post<Id>("/v1/admin/tickets/:id/notities", admin<Id>("tickets", async (s, req) => { const t = ticket(req.params.id); werkNotitie(ctx, t, s, inhoud(req).body); audit(ctx, s, "ticket-notitie", t.id); return { notities: werkNotities(ctx, t.id) }; }));
  app.post<{ Body: any }>("/v1/admin/antwoorden", admin<{ Body: any }>("tickets", async (s, req) => { audit(ctx, s, "antwoord-bewaard", bewaarAntwoord(ctx, inhoud(req))); return { antwoorden: antwoorden(ctx) }; }));
  app.put<Id>("/v1/admin/antwoorden/:id", admin<Id>("tickets", async (s, req) => { audit(ctx, s, "antwoord-bewaard", bewaarAntwoord(ctx, inhoud(req), req.params.id)); return { antwoorden: antwoorden(ctx) }; }));
  app.delete<Id>("/v1/admin/antwoorden/:id", admin<Id>("tickets", async (s, req) => { wisAntwoord(ctx, req.params.id); audit(ctx, s, "antwoord-weg", req.params.id); return { antwoorden: antwoorden(ctx) }; }));

  // ── Wat vond de klant ervan (link uit de mail; openbaar, met bewijs in het adres) ──
  // Pas de knop telt, niet het openen: mailprogramma's openen links soms zelf om ze te controleren.
  const limiet = new RateLimit(30, 60_000);
  const oordeel = (req: FastifyRequest, reply: FastifyReply, maak: (t: TicketRow) => { titel: string; tekst: string }) => {
    if (!limiet.ok(req.ip)) return httpError(reply, 429, "Even rustig aan: probeer het over een minuut opnieuw.");
    const p = req.params as { id: string; code: string }, t = oordeelTicket(ctx, p.id, p.code);
    if (!t) return httpError(reply, 404, "Deze link klopt niet");
    return vertaalOm(taalVan(req), () => { const x = maak(t); return pagina(ctx, reply, x.titel, `<h1>${x.titel}</h1>${x.tekst}`); }, { html: true });
  };
  app.get<{ Params: { id: string; code: string } }>("/oordeel/:id/:code", async (req, reply) => oordeel(req, reply, () => ({
    titel: "Ben je goed geholpen?", tekst: `<form method="post"><button class="btn" name="oordeel" value="goed">Ja</button><button class="btn" name="oordeel" value="slecht">Nee</button></form>`,
  })));
  app.post<{ Params: { id: string; code: string }; Body: { oordeel?: string } }>("/oordeel/:id/:code", async (req, reply) => {
    const keus = req.body?.oordeel;
    if (keus !== "goed" && keus !== "slecht") return httpError(reply, 400, "Kies ja of nee");
    return oordeel(req, reply, (t) => {
      zetOordeel(ctx, t, keus);
      return { titel: "Dank je wel", tekst: keus === "goed" ? "<p>Fijn dat het gelukt is.</p>" : "<p>Jammer dat het niet goed ging. Reageer in de app onder Hulp, dan kijken we er opnieuw naar.</p>" };
    });
  });

  // ── Storingspagina ──
  registerStoringspagina(app, ctx, httpError);
  const stand = () => ({ aan: storingspaginaAan(ctx), url: `${ctx.cfg.publicUrl}/storingen`, groepen: groepen(ctx) });
  app.get("/v1/admin/storingspagina", admin("announcements.read", async () => stand()));
  app.put<{ Body: any }>("/v1/admin/storingspagina", admin<{ Body: any }>("announcements", async (s, req) => { setSetting(db, "storingspagina", { aan: inhoud(req).aan === true }); audit(ctx, s, "storingspagina", null, { aan: inhoud(req).aan === true }); return stand(); }));
}
