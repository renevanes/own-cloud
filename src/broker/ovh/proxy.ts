/**
 * Wat de cloud van een klant over zijn servers bij OVHcloud mag vragen (src/cluster/adapters/ovhdienst.ts praat hiermee). Hij ziet alleen zijn
 * eigen servers en kiest niets: plek en formaat komen uit zijn pakket. Kopen, inrichten en opzeggen doet de Dienst.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ONDERWEG } from "../../cluster/voorraad.js";
import { ApiError } from "../aanroep.js";
import type { Ctx } from "../context.js";
import type { OrderRow } from "../db.js";
import { grensVan, meldGrens } from "../grenzen.js";
import { plaatsenVan } from "../plaatsen.js";
import { type OvhServer, vanOrder } from "./stand.js";
import { formaten, heeftOvh } from "./winkel.js";
import { geefServer, geefVrij, naamTerug, stroom } from "./werk.js";

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string>; Body: any }>;
const BASIS = "/v1/servers/ovh";
const fout = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
const toon = (s: OvhServer) => ({ id: s.id, node: s.node, cluster: s.cluster, region: s.plek, size: s.formaat, ipv4: s.ipv4, ipv6: s.ipv6, monthly: s.prijs / 100, state: s.stand });
const NAAM = /^[A-Za-z0-9._-]{1,63}$/;

export function ovhRoutes(app: FastifyInstance, ctx: Ctx, orderFor: (req: FastifyRequest) => OrderRow | null) {
  /** Een route voor één klant, met de fouten van OVHcloud in de vorm die zijn cloud kent. */
  const klant = (doe: (o: OrderRow, req: Req, reply: FastifyReply) => Promise<unknown>) => async (r: FastifyRequest, reply: FastifyReply) => {
    const req = r as Req;
    if (!heeftOvh(ctx)) return fout(reply, 503, "unavailable", "Deze Dienst biedt geen servers bij OVHcloud aan");
    const o = orderFor(req);
    if (!o) return fout(reply, 401, "unauthorized", "Geen geldige toegang tot servers bij de Dienst");
    try { return await doe(o, req, reply); } catch (e) {
      const grens = grensVan(e);
      if (grens) { ctx.track(meldGrens(ctx, grens)); return fout(reply, 503, "resource_unavailable", "Er is nu geen server over"); }
      if (e instanceof ApiError && e.status === 403) return fout(reply, 403, "forbidden", e.message);
      return fout(reply, 502, "upstream", "OVHcloud antwoordt nu niet zoals het hoort");
    }
  };
  const eigen = (o: OrderRow, id: string) => vanOrder(ctx.db, o.id).find((s) => s.id === id && s.node);
  const metServer = (doe: (s: OvhServer, o: OrderRow, req: Req, reply: FastifyReply) => Promise<unknown>) => klant(async (o, req, reply) => {
    const s = eigen(o, req.params.id);
    return s ? doe(s, o, req, reply) : fout(reply, 404, "not_found", "Server niet gevonden");
  });

  app.get(`${BASIS}/servers`, klant(async (o, req) => ({ servers: vanOrder(ctx.db, o.id).filter((s) => s.node && (!req.query.cluster || s.cluster === req.query.cluster)).map(toon) })));
  app.get(`${BASIS}/servers/:id`, metServer(async (s) => ({ server: toon(s) })));
  app.post(`${BASIS}/servers`, klant(async (o, req, reply) => {
    const b: any = req.body ?? {}, plek = String(b.region ?? ""), formaat = String(b.size ?? "");
    if (!NAAM.test(String(b.cluster ?? "")) || !NAAM.test(String(b.node ?? "")) || !["data", "witness"].includes(b.kind)) return fout(reply, 400, "invalid_input", "Naam of soort klopt niet");
    if (typeof b.user_data !== "string" || !b.user_data.startsWith("#!") || b.user_data.length > 32 * 1024) return fout(reply, 400, "invalid_input", "Opstartscript ontbreekt of is te groot");
    if (!plaatsenVan(ctx, o, "ovh").some((p) => p.region === plek && p.size === formaat)) return fout(reply, 403, "forbidden", `Deze plek hoort niet bij je bundel: ${formaat} in ${plek}`);
    const s = await geefServer(ctx, o, { node: String(b.node), cluster: String(b.cluster), soort: b.kind, plek, formaat, script: b.user_data });
    if (!s) return fout(reply, 503, ONDERWEG, "Je server is besteld en wordt nu geleverd");
    return reply.code(201).send({ server: toon(s) });
  }));
  app.delete(`${BASIS}/servers/:id`, metServer(async (s, _o, _req, reply) => { await geefVrij(ctx, s.id); return reply.code(204).send(); }));
  app.post(`${BASIS}/servers/:id/restart`, metServer(async (s) => { await stroom(ctx, s, "reboot"); return { ok: true }; }));
  app.post(`${BASIS}/servers/:id/ptr`, metServer(async (s, o, req, reply) => {
    const naam = String((req.body as any)?.hostname ?? "").toLowerCase().replace(/\.$/, "");
    if (!/^[a-z0-9.-]{1,253}$/.test(naam) || (naam !== o.domain && !naam.endsWith(`.${o.domain}`))) return fout(reply, 403, "forbidden", `Reverse DNS alleen onder ${o.domain}`);
    await naamTerug(ctx, s, naam);
    return { ok: true };
  }));
  app.get(`${BASIS}/formaten`, klant(async (_o, req) => ({ formaten: await formaten(ctx, String(req.query.region ?? "")) })));
}
