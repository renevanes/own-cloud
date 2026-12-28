/**
 * Samen typen (kamer.ts), voor elk onderdeel dat tekst heeft. Aanmelden in je eigen bestand:
 *
 *   registreerSamen("notitie", { velden: { titel: 500, tekst: 200_000 }, mag, lees, schrijf, … });
 *
 * De app (web/features/samen.js) opent een ding, stuurt wat iemand typt als kleine stukjes en hoort de rest over de open lijn (src/lijn), onder de
 * naam `samen`. Zonder open lijn kan iemand wel sturen, maar hoort hij niets. Kan het niet (een oudere server, geen verbinding), dan bewaart de app
 * zoals altijd de hele tekst; vandaar `bewaarNu` vóór zo'n gewone wijziging.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { bijStoppen } from "../afronden.js";
import { object, string } from "../apiContract.js";
import { persoon, requireAuth } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { bijSluiten, lijn } from "../lijn/index.js";
import { bijStand } from "../stand.js";
import { getUser } from "../users.js";
import { Kamer, type Soort } from "./kamer.js";

export type { Soort, Staat, Tekst } from "./kamer.js";
export const SAMEN_FEATURE = "samen-v1";
FEATURES.push(SAMEN_FEATURE);
const fout = (code: number, tekst: string, meer = {}) => Object.assign(new Error(tekst), { statusCode: code, ...meer });
const kanNiet = () => runtime.featuresBlocked() ?? (runtime.featureMissing(SAMEN_FEATURE) ? "Je servers worden nog bijgewerkt. Samen typen kan daarna." : !runtime.isLeader() ? "Even geduld. Probeer het zo opnieuw." : null);

const soorten = new Map<string, Soort>(), kamers = new Map<string, Kamer>(), MEEST = 2_000;
export function registreerSamen(naam: string, s: Soort) { if (soorten.has(naam)) throw new Error(`${naam} is al aangemeld`); soorten.set(naam, s); }
export const openKamers = () => kamers.size;

function kamer(soort: string, id: number, maak = false): Kamer | undefined {
  const sleutel = `${soort}:${id}`, er = kamers.get(sleutel), s = soorten.get(soort); if (er || !maak || !s) return er;
  const tekst = s.lees(id); if (!tekst) return;
  if (kamers.size >= MEEST) throw fout(503, "Er zijn nu te veel mensen tegelijk aan het typen. Je tekst wordt wel gewoon bewaard.");
  const k = new Kamer(s, id, tekst, (weg) => { if (kamers.get(sleutel) === weg) kamers.delete(sleutel); });
  kamers.set(sleutel, k); return k;
}
/** Vóór een wijziging van de hele tekst (of het verplaatsen of weggooien ervan): eerst bewaren wat mensen net typten. */
export function bewaarNu(soort: string, id: number) { kamers.get(`${soort}:${id}`)?.bewaar(); }

bijSluiten((l) => { for (const k of [...kamers.values()]) k.weg(l.id); });
bijStoppen(async () => { const alle = [...kamers.values()]; for (const k of alle) k.bewaar(); await Promise.all(alle.map((k) => k.bevestig())); });
const veranderd = new Set<string>(); let straks: ReturnType<typeof setTimeout> | undefined;
bijStand((onderdeel) => {
  if (!kamers.size) return; veranderd.add(onderdeel);
  straks ??= setTimeout(() => {
    straks = undefined; const nu = new Set(veranderd); veranderd.clear();
    for (const [naam, s] of soorten) if (nu.has(s.onderdeel)) for (const [sleutel, k] of [...kamers]) if (sleutel.startsWith(`${naam}:`)) try { k.kijk(); } catch (e) { console.error("samen:", (e as Error).message); }
  }, 150).unref();
});

const PLEK = { type: ["string", "null"], maxLength: 500 }, STUK = string(4_000_000), LIJN = string(40);
type In = { Params: { soort: string; id: string } };
export function samenTypenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preClose", async () => { clearTimeout(straks); straks = undefined; for (const k of [...kamers.values()]) { k.bewaar(); k.sluit(); } });
  const bytes = (t: string) => new Uint8Array(Buffer.from(t, "base64"));
  /** De kamer, als deze persoon er nu in mag. */
  const hier = (req: FastifyRequest, maak: boolean, schrijven: boolean) => {
    const { soort, id: nr } = req.params as In["Params"], s = soorten.get(soort), id = Number(nr), wie = persoon(req);
    const waarom = kanNiet(); if (waarom) throw fout(503, waarom);
    if (!s || !Number.isSafeInteger(id) || !s.mag(id, wie, false)) throw fout(404, "Dit bestaat niet meer");
    if (schrijven && !s.mag(id, wie, true)) throw fout(403, "Je mag hier alleen kijken");
    return { s, id, wie, k: kamer(soort, id, maak) };
  };

  app.post<In & { Body: { lijn?: string; reeks?: string; kent?: string } }>("/api/samen/:soort/:id/open", { schema: { body: object({ lijn: LIJN, reeks: string(40), kent: string(200_000) }) } }, async (req) => {
    const { s, id, wie, k } = hier(req, true, false), b = req.body; if (!k) throw fout(404, "Dit bestaat niet meer");
    const l = lijn(b.lijn, wie), schrijven = s.mag(id, wie, true), mijn = crypto.randomBytes(5).toString("base64url"), sleutel = `${req.params.soort}:${id}`;
    if (l) k.bij(l.id, { id: mijn, wie, naam: getUser(wie)?.name || "Iemand", schrijven, plek: null, typte: 0, stuur: (o) => l.stuur({ samen: { bij: sleutel, kamer: k.nummer, ...o } }) });
    return { kamer: k.nummer, reeks: k.reeks, ...k.verschil(b.reeks === k.reeks && b.kent ? bytes(b.kent) : undefined), nr: k.nr, bewaard: k.tot, gewijzigd: k.versie, schrijven, ik: { id: l ? mijn : null, wie }, mensen: k.wie() };
  });
  /** `nu` = bewaar het meteen, en antwoord pas als het veilig staat. */
  app.post<In & { Body: { kamer: string; stuk: string; lijn?: string; plek?: string | null; nu?: boolean } }>("/api/samen/:soort/:id/stukje", { bodyLimit: 5_000_000, schema: { body: object({ kamer: string(40), stuk: STUK, lijn: LIJN, plek: PLEK, nu: { type: "boolean" } }, ["kamer", "stuk"]) } }, async (req, reply) => {
    const { k, wie } = hier(req, false, true), b = req.body, l = lijn(b.lijn, wie), m = l && k?.mensen.get(l.id);
    if (!k || k.nummer !== b.kamer) return reply.code(409).send({ error: "Dit is intussen opnieuw geopend", opnieuw: true });
    if (m && b.plek !== undefined) m.plek = b.plek;
    const stuk = bytes(b.stuk), heel = stuk.length <= 2 || k.stukje(stuk, wie, l?.id), nr = k.nr;
    if (b.nu && !(k.bewaar() && await k.bevestig())) return reply.code(503).header("Retry-After", "3").send({ error: "Je wijziging is nog niet veilig bevestigd. Probeer het zo opnieuw." });
    return { nr, bewaard: k.tot, gewijzigd: k.versie, ...(heel ? {} : { mist: k.verschil().kent }) };
  });
  /** Waar iemand staat, zonder te typen. */
  app.post<In & { Body: { lijn: string; plek: string | null } }>("/api/samen/:soort/:id/plek", { schema: { body: object({ lijn: LIJN, plek: PLEK }, ["lijn", "plek"]) } }, async (req) => {
    const { k, wie } = hier(req, false, false), l = lijn(req.body.lijn, wie), m = l && k?.mensen.get(l.id);
    if (m && m.plek !== req.body.plek) { m.plek = req.body.plek; k!.stuur({ van: { id: m.id, plek: m.plek, typte: m.typte } }, l!.id); }
    return { ok: true };
  });
  app.post<In & { Body: { lijn: string } }>("/api/samen/:soort/:id/dicht", { schema: { body: object({ lijn: LIJN }, ["lijn"]) } }, async (req) => {
    const l = lijn(req.body.lijn, persoon(req)); if (l) kamers.get(`${req.params.soort}:${Number(req.params.id)}`)?.weg(l.id);
    return { ok: true };
  });
}
