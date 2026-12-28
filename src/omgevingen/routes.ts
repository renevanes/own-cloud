/** Je omgevingen maken, inrichten en wissen (/api/omgevingen). Alles hier is van jezelf; een ander ziet er niets van. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { mailVoortaan, omgevingNaar } from "../automatisch/regels.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { samen } from "./samen.js";
import { andereAfzender } from "./afzender.js";
import { DINGEN } from "./dingen.js";
import { breng, verplaatst, zetVerplaatstTerug, type Plek } from "./breng.js";
import { HEEL, isHeel, telApart, type Heel } from "./geheel.js";
import { losDicht } from "./gesprek.js";
import { ideeen, laatMaar } from "./ideeen.js";
import { lijstLos, LOS, telLos, type Filter, type Los } from "./kiezen.js";
import { legEersteVast, ruimZaakOp, zaakBlijft, zakenDicht } from "./zaken.js";
import { thuisIn } from "./binnen.js";
import { laatste, telling, verhuis, zetTerug } from "./verhuis.js";
import { SOORTEN, maakOmgeving, metVaste, omgevingen, omgevingenBlocked, plekVan, ruimtePer, werk, zetPlek, type DingSoort, type Omgeving, type Soort, type Uren } from "./index.js";

const MAX = 20, dingSoorten = (Object.keys(DINGEN) as DingSoort[]).filter((s) => s !== "gesprek");
const DEEL: Partial<Record<DingSoort, string>> = { agenda: "calendar", takenlijst: "tasklist", adresboek: "addressbook", bestand: "file" };
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const moment = integer(-2_208_988_800_000, 7_258_118_400_000), nummers = list({ anyOf: [integer(), string(100)] }, 5000);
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
    // `gedeeld`: wat je hierin zet, zien anderen ook. Het scherm zegt dat erbij als je er iets heen verplaatst.
    const deelt = new Set(db.prepare("SELECT DISTINCT kind || ':' || resource_id FROM resource_shares WHERE owner_id = ? AND status = 'accepted'").pluck().all(me) as string[]);
    return { lijst, terug: laatste(me), dingen: Object.fromEntries(dingSoorten.map((s) => [s, DINGEN[s].lijst(me).map((d) => ({ ...d, ...(DEEL[s] && (d.eigenaar !== me || deelt.has(`${DEEL[s]}:${d.id}`)) ? { gedeeld: true } : {}), omgeving: plekVan(me, s, d.id, d.eigenaar)?.id ?? null }))])) };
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
      ruimZaakOp(me, o.id, naar.id); omgevingNaar(me, o.id, naar.id);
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

  // ───────── Losse dingen (kiezen.ts en breng.ts) ─────────

  const filterVelden = { q: string(200), van: moment, tot: moment }, los = { enum: LOS };
  const zeg = (req: FastifyRequest, s: string) => vertaalBericht(taalVan(req), s, { los: true });
  /** "Mijn postvak" en "Mijn taken" noemen we zelf zo; de rest is een naam van iemand. */
  const heet = (req: FastifyRequest, v: { naam: string; aantal: Record<string, number> }) => (Object.keys(v.aantal).some(isHeel) ? zeg(req, v.naam) : v.naam);
  /** Per soort hoeveel er past. Lukt één soort niet, dan staat die er niet bij. */
  app.get<{ Params: { id: string }; Querystring: Filter }>("/api/omgevingen/:id/los/telling", { schema: { querystring: object(filterVelden) } }, async (req) => {
    const me = uid(req), o = zoek(req, req.params.id), uit: Record<string, number> = {};
    for (const soort of LOS) { try { uit[soort] = telLos(me, o.id, soort, req.query); } catch (e) { console.error(`tellen van ${soort}:`, (e as Error).message); } await new Promise<void>((r) => setImmediate(r)); }
    return uit;
  });
  app.get<{ Params: { id: string }; Querystring: Filter & { soort: Los; aantal?: number; vanaf?: number } }>("/api/omgevingen/:id/los", {
    schema: { querystring: object({ ...filterVelden, soort: los, aantal: integer(1, 100), vanaf: integer(0) }, ["soort"]) },
  }, async (req) => { const { soort, aantal = 20, vanaf = 0, ...f } = req.query; return { items: lijstLos(uid(req), zoek(req, req.params.id).id, soort, f, aantal, vanaf) }; });
  /** Hoeveel mailgesprekken je zelf apart ergens neerzette, per omgeving. Die verhuizen niet vanzelf mee met hun postvak. */
  app.get<{ Querystring: { postvakken: string } }>("/api/omgevingen/apart", { schema: { querystring: object({ postvakken: { ...string(1000), pattern: "^\\d+(,\\d+)*$" } }, ["postvakken"]) } }, async (req) => {
    const me = uid(req), van = new Set(mijnPostvakken(me)); return telApart(me, [...new Set(req.query.postvakken.split(",").map(Number))].filter((p) => van.has(p)));
  });
  /**
   * Naar deze omgeving brengen, of er een kopie van maken. `voortaan` is een adres of @bedrijf.nl: nieuwe mail daarvan hoort dan ook hier. `mee`:
   * bij een heel postvak ook de gesprekken die je zelf ergens anders zette.
   */
  app.post<{ Params: { id: string }; Body: { van?: number; mee?: boolean; keuze: { soort: Los | Heel; ids?: (number | string)[]; alles?: boolean; niet?: (number | string)[] }[]; filter?: Filter; plek?: Plek; kopie?: boolean; voortaan?: string } }>("/api/omgevingen/:id/breng", {
    schema: { body: object({
      van: integer(1), filter: object(filterVelden), kopie: { type: "boolean" }, mee: { type: "boolean" }, voortaan: { ...string(320), pattern: "^[^\\s@]*@[^\\s@]+\\.[^\\s@]+$" },
      plek: object({ afspraak: integer(1), taak: integer(0), contact: integer(0), bestand: integer(1) }),
      keuze: { ...list(object({ soort: { enum: [...LOS, ...HEEL] }, ids: nummers, alles: { type: "boolean" }, niet: nummers }, ["soort"]), LOS.length + HEEL.length), minItems: 1 },
    }, ["keuze"]) },
  }, async (req) => {
    const me = uid(req), why = losDicht(); if (why) throw fail(503, why);
    checkRateLimit(`breng:${me}`, 120);
    const naar = zoek(req, req.params.id), { keuze, voortaan, ...rest } = req.body;
    const uit = await breng(me, { ...rest, naar, keuze: keuze.map((k) => (k.alles ? { soort: k.soort as Los, alles: true, niet: k.niet } : { soort: k.soort, ids: k.ids ?? [] })) });
    // Wat verplaatst is blijft verplaatst, ook als de regel er niet meer bij kan.
    let mis: string | undefined; if (voortaan) try { mailVoortaan(me, voortaan, naar); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; mis = zeg(req, (e as Error).message); }
    return { ...stand(me), verplaatst: { ...uit, naam: heet(req, uit), over: uit.over.map((x) => ({ ...x, reden: zeg(req, x.reden) })), ...(mis ? { mis } : {}) } };
  });
  /** Wat je verplaatste en nog terug kan. */
  app.get("/api/omgevingen/verplaatst", async (req) => verplaatst(uid(req)).map((v) => ({ ...v, naam: heet(req, v) })));
  app.post<{ Params: { verhuis: string } }>("/api/omgevingen/verplaatst/:verhuis/terug", async (req) => { const me = uid(req), uit = await zetVerplaatstTerug(me, req.params.verhuis); return { ...stand(me), verplaatst: uit }; });
  /** Mail die waarschijnlijk in een andere omgeving hoort. */
  app.get("/api/omgevingen/ideeen", async (req) => ideeen(uid(req)));
  app.post<{ Body: { zoek: string; naar: number } }>("/api/omgevingen/ideeen/niet", { schema: { body: object({ zoek: string(320), naar: integer(1) }, ["zoek", "naar"]) } }, async (req) => { laatMaar(uid(req), req.body.zoek, req.body.naar); return { ok: true }; });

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
