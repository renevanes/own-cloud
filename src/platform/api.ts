/**
 * Het koppelvlak voor andere programma's: /api/v1. Wat er kan staat in punten.ts; hier staat wie erbij mag en hoe een verzoek loopt.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { strafpunt } from "../security/blokkade.js";
import { alsSleutel } from "../apps/index.js";
import { openBinnen } from "./binnen.js";
import { bladzijde, omschrijving, status } from "./openapi.js";
import { fout, PUNTEN, type Obj } from "./punten.js";
import { magDit, vindSleutel, VOOR, type Sleutel } from "./sleutels.js";
import { naarBinnen, naarBuiten, schema } from "./velden.js";

registreerSoort({ id: "cloud.programma", onderdeel: "cloud", naam: "Een programma met een sleutel meldt iets", uitleg: "Alleen programma's die jij het recht gaf om je een melding te sturen.",
  doen: ["Dit bericht komt niet van je cloud zelf, maar van een programma dat jij toegang gaf. Kijk daar voor meer.", "Wil je deze berichten niet meer? Trek dan de sleutel van dat programma in."], knop: "Naar Sleutels", naar: "instellingen/sleutels" });

// ───────── Uitvoeren ─────────

const PER_MINUUT = 300;
/** Wie is dit, en mag dit? Alles onder /api/v1 gaat hierlangs. */
export type Wie = (req: FastifyRequest) => Sleutel | null;
const wieMetSleutel: Wie = (req) => {
  // Het scherm vraagt iets namens een app die open is: ingelogd als jezelf, maar met alleen de rechten van die app.
  const nr = req.headers["x-app"], me = typeof nr === "string" ? tokenUser(tokenFrom(req)) : null;
  if (typeof nr === "string") return me === null ? null : alsSleutel(me, nr);
  return vindSleutel(req.headers.authorization?.replace(/^Bearer /, ""));
};

export function apiRoutes(app: FastifyInstance) {
  const tijdelijk = async <T>(userId: number, doe: (token: string) => Promise<T>) => { const b = openBinnen(userId); try { return await doe(b.token); } finally { b.dicht(); } };
  const doorgeven = (req: FastifyRequest) => Object.fromEntries(["accept-language", "if-match", "idempotency-key"].flatMap((k) => (typeof req.headers[k] === "string" ? [[k, req.headers[k] as string]] : [])));

  app.setErrorHandler((e, _req, reply) => {
    const code = (e as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500 && code !== 503 && code !== 507) { console.error(e); return reply.code(500).send({ error: "Er ging iets mis aan onze kant. Probeer het later opnieuw." }); }
    if (code === 429 || code === 503) reply.header("Retry-After", "60");
    return reply.code(code).send({ error: (e as Error).message });
  });

  app.get("/api/v1/openapi.json", async (req) => omschrijving(PUNTEN, `${req.protocol}://${req.host}`));
  app.get("/api/v1", async (_req, reply) => reply.type("text/html; charset=utf-8").header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'").send(bladzijde(PUNTEN)));

  for (const p of PUNTEN) {
    const url = `/api/v1${p.pad.replace("{id}", ":id")}`;
    app.route<{ Params: { id: string }; Querystring: Obj; Body: Obj }>({
      method: p.methode, url,
      schema: { ...(p.query ? { querystring: schema(p.query, p.verplicht && !p.body ? p.verplicht : []) } : {}), ...(p.body ? { body: schema(p.body, p.verplicht) } : {}),
        ...(p.pad.includes("{id}") ? { params: { type: "object", properties: { id: { type: "string", pattern: ["Contacts", "Webhooks", "Work"].includes(p.groep) ? "^(?!\\.{1,2}$)[A-Za-z0-9@._:-]{1,200}$" : "^[1-9]\\d{0,14}$" } } } } : {}) },
      // Vóór het lezen van de inhoud: wie geen sleutel heeft, krijgt niets gecontroleerd.
      onRequest: async (req, reply) => {
        const s = wieMetSleutel(req);
        if (!s) {
          const h = req.headers.authorization;
          if (h?.startsWith(`Bearer ${VOOR}`)) strafpunt(req.ip, 1, `sleutel|${h}`);
          return reply.code(401).header("WWW-Authenticate", "Bearer").send({ error: "Deze sleutel werkt niet (meer)" });
        }
        checkRateLimit(`platform:${s.id}`, PER_MINUUT, 60_000);
        if (p.recht && !magDit(s.rechten, p.recht)) return reply.code(403).send({ error: `Deze sleutel mist het recht ${p.recht}` });
        wie.set(req, s);
      },
      handler: async (req, reply) => {
        const s = wie.get(req)!;
        if (p.bestand) return stuurDoor(app, req, reply, s.userId, p.bestand(req.params.id));
        const query = naarBinnen(p.query ?? {}, req.query ?? {});
        const uit = await tijdelijk(s.userId, async (token) => {
          if (p.upload) {
            if (!req.isMultipart()) throw fout(415, "Stuur het bestand als multipart/form-data");
            const r = await app.inject({ method: "POST", url: p.upload.url(query), payload: req.raw, headers: { ...doorgeven(req), "content-type": req.headers["content-type"]!, authorization: `Bearer ${token}` } });
            if (r.statusCode >= 400) throw fout(r.statusCode, r.json().error);
            return { items: p.upload.antwoord(r.json()) };
          }
          let schrijf = 0;
          return p.doe!({ userId: s.userId, sleutel: s, id: req.params.id, query, body: naarBinnen(p.body ?? {}, req.body ?? {}), req,
            async binnen(methode, adres, body) {
              const kop: Obj = { ...doorgeven(req), authorization: `Bearer ${token}` };
              // Hetzelfde verzoeknummer geldt voor één wijziging; het ophalen erna heeft er geen nodig.
              if (methode === "GET" || schrijf++) delete kop["idempotency-key"];
              const r = await app.inject({ method: methode, url: adres, headers: kop, ...(body === undefined ? {} : { payload: body as object }) });
              let j: any; try { j = r.json(); } catch { j = {}; }
              if (r.statusCode >= 400) throw fout(r.statusCode, j.error ?? "Niet gevonden");
              return j;
            } });
        });
        if (!p.uit) return reply.code(204).send();
        const klaar = p.lijst ? { ...(uit as Obj), items: (uit as { items: Obj[] }).items.map((x) => naarBuiten(p.uit!, x)) } : naarBuiten(p.uit, uit as Obj);
        return reply.code(status(p)).send(klaar);
      },
    });
  }
}
const wie = new WeakMap<FastifyRequest, Sleutel>();

/** Bestanden gaan rechtstreeks: de gewone route schrijft zelf naar de verbinding, dus ook een film van gigabytes blijft op schijf. */
function stuurDoor(app: FastifyInstance, req: FastifyRequest, reply: FastifyReply, userId: number, url: string) {
  const b = openBinnen(userId);
  reply.raw.once("close", b.dicht);
  req.raw.url = url;
  req.raw.headers.authorization = `Bearer ${b.token}`;
  delete req.raw.headers.cookie; delete req.raw.headers["x-app"];
  reply.hijack();
  app.routing(req.raw, reply.raw);
  return reply;
}
