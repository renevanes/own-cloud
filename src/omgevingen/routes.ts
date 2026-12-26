/** Je omgevingen maken, inrichten en wissen (/api/omgevingen). Alles hier is van jezelf; een ander ziet er niets van. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { samen } from "./samen.js";
import { andereAfzender } from "./afzender.js";
import { DINGEN } from "./dingen.js";
import { legEersteVast, meerZaken, ruimZaakOp, zaakBlijft, zakenDicht } from "./zaken.js";
import { thuisIn } from "./binnen.js";
import { laatste, telling, verhuis, zetTerug } from "./verhuis.js";
import { SOORTEN, maakOmgeving, metVaste, omgevingen, omgevingenBlocked, plekVan, ruimtePer, werk, zetPlek, type DingSoort, type Omgeving, type Soort, type Uren } from "./index.js";

const MAX = 20, dingSoorten = Object.keys(DINGEN) as DingSoort[];
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const tijd = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" }, kleur = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" };
const body = { naam: { ...string(40), minLength: 1 }, soort: { enum: SOORTEN }, kleur, uren: object({ aan: { type: "boolean" }, van: tijd, tot: tijd, dagen: list(integer(0, 6), 7) }) };
type Body = { naam?: string; soort?: Soort; kleur?: string; uren?: Partial<Uren> };

export function omgevingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) || req.url.startsWith("/api/omgevingen/afzender") ? null : omgevingenBlocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });

  const stand = (me: number) => {
    const lijst = omgevingen(me);
    return { lijst, terug: laatste(me), dingen: Object.fromEntries(dingSoorten.map((s) => [s, DINGEN[s].lijst(me).map((d) => ({ ...d, omgeving: plekVan(me, s, d.id, d.eigenaar)?.id ?? null }))])) };
  };
  const zoek = (req: FastifyRequest, id: unknown): Omgeving => {
    const o = omgevingen(uid(req)).find((x) => x.id === Number(id)); if (!o) throw fail(404, "Deze omgeving bestaat niet meer"); return o;
  };
  const netteNaam = (me: number, naam: string, zelf?: number) => {
    const n = naam.normalize("NFC").replace(/\s+/g, " ").trim(); if (!n) throw fail(400, "Geef de omgeving een naam");
    if (n.toLowerCase() === "alles" || omgevingen(me).some((o) => o.id !== zelf && o.naam.toLowerCase() === n.toLowerCase())) throw fail(409, `Je hebt al iets dat ${n} heet. Kies een andere naam.`);
    return n;
  };

  /** Komt er een bedrijf bij, dan blijft het bedrijf dat er al was het eerste. */
  const nogEen = (me: number, soort: Soort) => { if (soort !== "bedrijf") return; const why = omgevingen(me).some((o) => o.soort === "bedrijf") ? zakenDicht() : null; if (why) throw fail(503, why); legEersteVast(me); };
  const magWeg = (me: number, id: number) => { const why = zaakBlijft(me, id); if (why) throw fail(409, why); };

  app.get("/api/omgevingen", async (req) => stand(uid(req)));
  /** Schrijf je een zakelijk contact vanuit je privépostvak? */
  app.post<{ Body: { postvak: number; aan: string[] } }>("/api/omgevingen/afzender", { schema: { body: object({ postvak: integer(1), aan: list(string(320), 500) }, ["postvak", "aan"]) } }, async (req) => {
    const me = uid(req); return { anders: mijnPostvakken(me).includes(req.body.postvak) ? andereAfzender(me, req.body.postvak, req.body.aan) : null };
  });
  /** Met wie je hier samenwerkt, en wat je hier met een gast kunt delen. */
  app.get<{ Params: { id: string } }>("/api/omgevingen/:id/samen", async (req) => samen(uid(req), zoek(req, req.params.id).id));
  /** Hoeveel ruimte je eigen bestanden en foto's per omgeving innemen, in bytes. */
  app.get("/api/omgevingen/ruimte", async (req) => ruimtePer(uid(req)));
  /** Beginnen met Privé en Werk, of één omgeving erbij. */
  app.post("/api/omgevingen/begin", async (req) => {
    const me = uid(req); if (!omgevingen(me).length) db.transaction(() => { metVaste(me); maakOmgeving(me, werk(me)); })();
    return stand(me);
  });
  app.post<{ Body: Body & { naam: string; soort: Soort; kleur: string } }>("/api/omgevingen", { schema: { body: object(body, ["naam", "soort", "kleur"]) } }, async (req) => {
    const me = uid(req);
    const id = db.transaction(() => {
      metVaste(me); if (omgevingen(me).length >= MAX) throw fail(400, `Je kunt hooguit ${MAX} omgevingen hebben`);
      nogEen(me, req.body.soort); return maakOmgeving(me, { ...req.body, naam: netteNaam(me, req.body.naam) });
    })();
    return { ...stand(me), id };
  });
  app.patch<{ Params: { id: string }; Body: Body }>("/api/omgevingen/:id", { schema: { body: object(body) } }, async (req) => {
    const me = uid(req), o = zoek(req, req.params.id), b = req.body, naam = b.naam === undefined ? o.naam : netteNaam(me, b.naam, o.id), anders = b.soort !== undefined && b.soort !== o.soort;
    if (anders && o.soort === "bedrijf") magWeg(me, o.id);
    db.transaction(() => {
      if (anders) { if (o.soort === "bedrijf") ruimZaakOp(me, o.id); else nogEen(me, b.soort!); }
      db.prepare("UPDATE omgevingen SET naam = ?, soort = ?, kleur = ?, uren = ? WHERE id = ?").run(naam, b.soort ?? o.soort, b.kleur ?? o.kleur, JSON.stringify({ ...o.uren, ...b.uren }), o.id);
    })();
    return stand(me);
  });
  /** Er gaat niets weg: wat erin zat, hoort daarna bij `naar`. */
  app.delete<{ Params: { id: string }; Body: { naar: number } }>("/api/omgevingen/:id", { schema: { body: object({ naar: integer(1) }, ["naar"]) } }, async (req) => {
    const me = uid(req), o = zoek(req, req.params.id), naar = zoek(req, req.body.naar);
    if (o.id === naar.id) throw fail(400, "Kies een andere omgeving voor wat erin zit"); magWeg(me, o.id);
    db.transaction(() => {
      ruimZaakOp(me, o.id, naar.id);
      db.prepare("UPDATE omgeving_plek SET omgeving_id = ? WHERE user_id = ? AND omgeving_id = ?").run(naar.id, me, o.id);
      if (o.vast) db.prepare("UPDATE omgevingen SET vast = 1 WHERE id = ?").run(naar.id);
      db.prepare("DELETE FROM omgevingen WHERE id = ?").run(o.id);
    })();
    return stand(me);
  });

  /** Dingen in deze omgeving zetten; ze horen daarna nergens anders meer bij. */
  app.put<{ Params: { id: string }; Body: { soort: DingSoort; ids: (number | string)[] } }>("/api/omgevingen/:id/dingen", {
    schema: { body: object({ soort: { enum: dingSoorten }, ids: list({ anyOf: [integer(), string(200)] }, 1000) }, ["soort", "ids"]) },
  }, async (req) => {
    const me = uid(req), o = zoek(req, req.params.id), { soort, ids } = req.body, { lijst, mag, na } = DINGEN[soort], van = mag ? null : new Set(lijst(me).map((d) => d.id));
    if (ids.some((id) => !(mag ? mag(me, id) : van!.has(id)))) throw fail(404, "Dit is er niet meer");
    db.transaction(() => { for (const id of ids) { zetPlek(me, soort, id, o.id); na?.(me, Number(id), o.id); } })();
    return stand(me);
  });
  /** Wat er in deze omgeving zit, per soort geteld. */
  app.get<{ Params: { id: string } }>("/api/omgevingen/:id/telling", async (req) => telling(uid(req), zoek(req, req.params.id).id));
  /** Alles in één keer naar een andere omgeving. Met `later` hoort ook wat er nog bij komt daar. */
  app.post<{ Params: { id: string }; Body: { naar: number; later?: boolean } }>("/api/omgevingen/:id/verhuis", { schema: { body: object({ naar: integer(1), later: { type: "boolean" } }, ["naar"]) } }, async (req) => {
    const me = uid(req), van = zoek(req, req.params.id), naar = zoek(req, req.body.naar); if (van.id === naar.id) throw fail(400, "Kies een andere omgeving");
    const n = await verhuis(me, van.id, naar.id, !!req.body.later); return { ...stand(me), n };
  });
  app.post("/api/omgevingen/terug", async (req) => { const me = uid(req); await zetTerug(me); return stand(me); });
  /** Waar iets nieuws in deze omgeving komt. Is er nog geen eigen agenda of lijst, dan komt die er nu. */
  app.post<{ Params: { id: string }; Body: { soort: DingSoort } }>("/api/omgevingen/:id/thuis", { schema: { body: object({ soort: { enum: dingSoorten.filter((s) => DINGEN[s].maak) } }, ["soort"]) } }, async (req) => {
    const me = uid(req), o = zoek(req, req.params.id);
    return { id: db.transaction(() => thuisIn(me, o, req.body.soort))() };
  });
}
