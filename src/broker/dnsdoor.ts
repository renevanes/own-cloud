/**
 * De DNS van klanten: hun cloud praat "deSEC" met een eigen token, en de Dienst met het echte token (of dat van het gratis adres). Wat een
 * cloud mag aanraken staat in dnspad.ts. Wat al zo staat gaat niet nog eens naar deSEC (dnsgezien.ts), en één cloud kan de vragen van de
 * andere klanten niet opmaken.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ApiError } from "./aanroep.js";
import { isApart } from "./apart/soort.js";
import { RateLimit } from "./codes.js";
import { type Ctx, DOMAIN, withLock } from "./context.js";
import { type OrderRow, sha256 } from "./db.js";
import { dnsPad } from "./dnspad.js";
import { type Rrset, nieuweRrsets, onthoudDns, vergeetDns } from "./dnsgezien.js";
import { zoneVanAnder } from "./eigendom.js";
import { desecFor } from "./provision.js";

type HttpError = (reply: FastifyReply, status: number, error: string) => unknown;
/** Een cloud vraagt hiermee om alles echt opnieuw te zetten ("DNS-records bijwerken" bij Gezondheid). */
export const VERS = "x-eigen-vers";

/** De lijst records uit een PUT, of null als er iets in staat wat we niet kunnen vergelijken. */
function rrsets(body: unknown): Rrset[] | null {
  if (!Array.isArray(body) || !body.length || body.length > 200) return null;
  return body.every((r) => typeof r?.subname === "string" && typeof r.type === "string" && Number.isInteger(r.ttl) && Array.isArray(r.records) && r.records.every((x: unknown) => typeof x === "string")) ? body as Rrset[] : null;
}

export function registerDnsDoor(app: FastifyInstance, ctx: Ctx, httpError: HttpError) {
  const db = ctx.db, DAG = 86400_000;
  const perDag = new RateLimit(100, DAG), versPerDag = new RateLimit(12, DAG);
  const toegang = (token: string) => {
    const o = db.prepare("SELECT * FROM orders WHERE dns_token_hash = ?").get(sha256(token.toLowerCase())) as OrderRow | undefined;
    return o && !isApart(o) && o.status !== "suspended" && !zoneVanAnder(db, o) ? o : null;
  };
  const mislukt = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ApiError && e.status === 429) { reply.header("retry-after", String(Math.ceil((e.wachtMs ?? 60_000) / 1000))); return httpError(reply, 429, "Te veel vragen aan de DNS-dienst. Probeer het later opnieuw."); }
    return httpError(reply, 502, `DNS-dienst niet bereikbaar: ${(e as Error).message}`);
  };

  const proxy = async (req: FastifyRequest<{ Params: { zone: string; "*"?: string } }>, reply: FastifyReply) => {
    const zone = req.params.zone.toLowerCase(), m = /^Token ([0-9a-f]{64})$/i.exec(req.headers.authorization ?? "");
    if (!m) return httpError(reply, 403, "Geen geldige DNS-toegang");
    const o = toegang(m[1]);
    if (!o || o.domain !== zone) return httpError(reply, 403, "Deze DNS-toegang hoort niet bij dit domein");
    const pad = dnsPad(req.method, req.params["*"] ?? "");
    if (!DOMAIN.test(zone) || pad === null) return httpError(reply, 403, "Dit deel van de DNS-zone is niet toegankelijk");
    const lezen = req.method === "GET" || req.method === "HEAD", q = req.url.indexOf("?"), adres = `/domains/${zone}/${pad}${q >= 0 ? req.url.slice(q) : ""}`;
    const stuur = async (body?: unknown) => {
      if (!perDag.ok(`${o.id} ${lezen}`)) throw new ApiError("deSEC", 429, "te veel vragen van deze cloud", undefined, 3600_000);
      return desecFor(ctx, o).forward(req.method, adres, body === undefined ? undefined : JSON.stringify(body));
    };
    const door = async (r: Response) => {
      const text = await r.text();
      reply.code(r.status);
      return r.status === 204 || !text ? reply.send() : reply.type(r.headers.get("content-type") ?? "application/json").send(text);
    };
    try {
      if (lezen) return await door(await stuur());
      return await withLock(`dnsdoor:${o.id}`, async () => {
        const lijst = req.method === "PUT" && pad === "rrsets/" ? rrsets(req.body) : null;
        if (!lijst) { vergeetDns(db, o.id); return door(await stuur(req.body)); }
        const alles = req.headers[VERS] === "1" && versPerDag.ok(o.id), nieuw = alles ? lijst : nieuweRrsets(db, o.id, lijst);
        // Zonder inhoud: wat een cloud stuurt, gaat nooit terug in een antwoord.
        if (!nieuw.length) return reply.code(204).send();
        // Komt er geen antwoord, dan weten we niet of het gelukt is: dus eerst vergeten.
        vergeetDns(db, o.id, nieuw);
        const r = await stuur(nieuw);
        if (!r.ok) return door(r);
        onthoudDns(db, o.id, nieuw);
        return nieuw.length === lijst.length ? door(r) : reply.code(204).send();
      });
    } catch (e) { return mislukt(reply, e); }
  };
  app.route({ method: ["GET", "PUT", "PATCH", "POST", "DELETE"], url: "/v1/desec/domains/:zone/*", handler: proxy });
  app.get("/v1/desec/domains/:zone/", proxy);

  // acme-dns (voor Caddy's certificaten): alleen het TXT-record _acme.<domein>, de laatste twee waarden.
  app.post<{ Body: { subdomain?: string; txt?: string } }>("/v1/acme-dns/update", async (req, reply) => {
    const user = String(req.headers["x-api-user"] ?? ""), key = String(req.headers["x-api-key"] ?? "").toLowerCase();
    const o = /^[0-9a-f]{64}$/.test(key) ? toegang(key) : null;
    if (!o || o.id !== user) return httpError(reply, 401, "Geen geldige toegang");
    const txt = String(req.body?.txt ?? "");
    if (req.body?.subdomain !== "_acme" || !/^[A-Za-z0-9_-]{43}$/.test(txt)) return httpError(reply, 400, "Ongeldig verzoek");
    try {
      return await withLock(`dnsdoor:${o.id}`, async () => {
        const desec = desecFor(ctx, o), cur = (await desec.getRrset(o.domain, "_acme", "TXT")) as { records?: string[] } | null;
        const keep = (cur?.records ?? []).filter((r) => r !== `"${txt}"`).slice(-1);
        await desec.putRrsets(o.domain, [{ subname: "_acme", type: "TXT", ttl: 3600, records: [...keep, `"${txt}"`] }]);
        vergeetDns(db, o.id, [{ subname: "_acme", type: "TXT" }]);
        return { txt };
      });
    } catch (e) { return mislukt(reply, e); }
  });
}
