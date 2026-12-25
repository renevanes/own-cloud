/** Klussen en het collectief: één route voor de klant (de console geeft hem door) en de routes voor het beheer. */
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context.js";
import type { OrderRow } from "../db.js";
import { UserError } from "../billing.js";
import { audit } from "../staff.js";
import type { TicketRow } from "../support.js";
import { fromCents, toCents } from "../invoice.js";
import { type AdminHandler, inhoud } from "../werkplek/index.js";
import * as col from "./collectief.js";
import * as kl from "./klussen.js";

/** Heeft deze aanbieder hier iets van? Dan laat de console het zien. */
export const heeftSamen = (ctx: Ctx, orderId: string) => kl.instelling(ctx).aan || col.instelling(ctx).aan || kl.vanOrder(ctx, orderId).length > 0;

function beeld(ctx: Ctx, o: OrderRow) {
  const i = kl.instelling(ctx), t = toCents(i.tarief), klussen = kl.vanOrder(ctx, o.id);
  return {
    klussen: i.aan || klussen.length ? { aan: i.aan, perUur: fromCents(kl.metBtw(ctx, t, 4)), perKwartier: fromCents(kl.metBtw(ctx, t, 1)), lijst: klussen.map((k) => kl.klusView(ctx, k)) } : null,
    collectief: col.instelling(ctx).aan ? col.klantView(ctx, o) : null,
  };
}

export const samenView = async (ctx: Ctx, o: OrderRow) => beeld(ctx, o);
/** `doe` zegt wat; `id` is de klus of de wens. */
export async function samenDoen(ctx: Ctx, o: OrderRow, b: Record<string, unknown>) {
  const mijn = () => { const k = kl.klus(ctx, String(b.id ?? "")); if (!k || k.order_id !== o.id) throw new UserError(404, "Deze klus bestaat niet"); return k; };
  const doen: Record<string, () => unknown> = {
    "klus-vraag": () => kl.vraag(ctx, o, b), "klus-akkoord": () => kl.akkoord(ctx, mijn(), b), "klus-stop": () => kl.stop(ctx, mijn()),
    "klus-meer": () => kl.antwoordMeer(ctx, mijn(), true), "klus-niet-meer": () => kl.antwoordMeer(ctx, mijn(), false),
    "lid": () => col.meedoen(ctx, o), "geen-lid": () => col.weg(ctx, o.customer_id), "wens": () => col.stuurIn(ctx, o, b),
    "stem": () => col.stem(ctx, o, b.id, true), "geen-stem": () => col.stem(ctx, o, b.id, false), "bijdrage": () => col.zegToe(ctx, o, b.id, b), "geen-bijdrage": () => col.neemTerug(ctx, o, b.id),
  };
  if (b.doe === "klus-betaal") return { checkoutUrl: await kl.betaal(ctx, mijn()) };
  const f = Object.hasOwn(doen, String(b.doe)) ? doen[String(b.doe)] : undefined;
  if (!f) throw new UserError(400, "Dit kan je aanbieder nog niet");
  await f();
  return beeld(ctx, o);
}

export function registerSamen(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  type Id = { Params: { id: string }; Body: any };
  const een = (k: kl.Klus) => kl.klusView(ctx, k, true);

  // ── Klussen ──
  app.get("/v1/admin/klussen", admin("tickets", async () => ({ instelling: kl.instelling(ctx), klussen: kl.alle(ctx).map(een) })));
  app.put<{ Body: any }>("/v1/admin/klussen/instelling", admin<{ Body: any }>("offering", async (s, req) => { const i = kl.bewaarInstelling(ctx, inhoud(req)); audit(ctx, s, "klus-instelling", null, { ...i }); return i; }));
  app.post<{ Body: any }>("/v1/admin/klussen", admin<{ Body: any }>("tickets", async (s, req) => {
    const t = ctx.db.prepare("SELECT * FROM tickets WHERE id = ?").get(String(inhoud(req).ticketId ?? "")) as TicketRow | undefined;
    if (!t) throw new UserError(404, "Deze hulpvraag bestaat niet");
    const k = kl.vanHulpvraag(ctx, t, String(inhoud(req).soort) as kl.Soort);
    audit(ctx, s, "klus-nieuw", k.id); return een(k);
  }));
  app.get<Id>("/v1/admin/klussen/:id", admin<Id>("tickets", async (_s, req) => ({ ...een(kl.nodig(ctx, req.params.id)), tarief: kl.instelling(ctx).tarief })));
  const op = (soort: string, fn: (k: kl.Klus, b: Record<string, any>, s: Parameters<Parameters<AdminHandler>[1]>[0]) => kl.Klus | Promise<kl.Klus>) =>
    admin<Id>("tickets", async (s, req) => { const k = await fn(kl.nodig(ctx, req.params.id), inhoud(req), s); audit(ctx, s, soort, k.id); return een(k); });
  app.post<Id>("/v1/admin/klussen/:id/voorstel", op("klus-voorstel", (k, b) => kl.bied(ctx, k, b)));
  app.post<Id>("/v1/admin/klussen/:id/uren", op("klus-uren", (k, b, s) => kl.schrijfUren(ctx, k, s, b)));
  app.post<Id>("/v1/admin/klussen/:id/uren-weg", op("klus-uren-weg", (k, b) => kl.wisUren(ctx, k, Number(b.nr))));
  app.post<Id>("/v1/admin/klussen/:id/meer", op("klus-meer", (k, b) => kl.vraagMeer(ctx, k, b)));
  app.post<Id>("/v1/admin/klussen/:id/klaar", op("klus-klaar", (k, b) => kl.rondAf(ctx, k, b.bedrag)));
  app.post<Id>("/v1/admin/klussen/:id/afwijzen", op("klus-afgewezen", (k) => kl.wijsAf(ctx, k)));

  // ── Collectief ──
  const alles = () => { const v = col.beheerView(ctx); return { ...v, wensen: v.wensen.map((w) => ({ ...w, naar: col.magNaar(w.stand).map((s) => ({ stand: s, statusLabel: col.STANDEN[s] })) })) }; };
  app.get("/v1/admin/collectief", admin("offering", async () => alles()));
  app.put<{ Body: any }>("/v1/admin/collectief", admin<{ Body: any }>("offering", async (s, req) => { const i = col.bewaarInstelling(ctx, inhoud(req)); audit(ctx, s, "collectief-instelling", null, { aan: i.aan }); return alles(); }));
  app.post<{ Body: any }>("/v1/admin/collectief/wensen", admin<{ Body: any }>("offering", async (s, req) => { audit(ctx, s, "wens-nieuw", col.maakWens(ctx, inhoud(req))); return alles(); }));
  app.put<Id>("/v1/admin/collectief/wensen/:id", admin<Id>("offering", async (s, req) => { col.wijzigWens(ctx, req.params.id, inhoud(req)); audit(ctx, s, "wens-gewijzigd", req.params.id, { stand: inhoud(req).stand }); return alles(); }));
  app.put<{ Params: { jaar: string }; Body: any }>("/v1/admin/collectief/jaren/:jaar", admin<{ Params: { jaar: string }; Body: any }>("offering", async (s, req) => { col.publiceerJaar(ctx, Number(req.params.jaar), inhoud(req)); audit(ctx, s, "jaarcijfers", req.params.jaar); return alles(); }));
}
