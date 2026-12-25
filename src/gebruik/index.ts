/**
 * Waarvoor iemand zijn cloud gebruikt. Dat zet onderdelen aan of uit, zodat een gezin geen klanten ziet en een zelfstandige geen
 * zakgeld. De eigenaar kan elk onderdeel daarna zelf aan- of uitzetten. Uitzetten verbergt een onderdeel; er gaat niets weg.
 *
 * Een nieuw onderdeel meldt zich in zijn eigen bestand aan met registreerOnderdeel({ … }) en beschermt zijn routes met
 * requireOnderdeel("…"). In het menu: als: ["deel-<id>"]; in de webapp: me().onderdelen.includes("<id>").
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth, requireOwner } from "../auth.js";
import { object } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";

export const GEBRUIK = ["alleen", "gezin", "zelfstandige", "bedrijf"] as const;
export type Gebruik = (typeof GEBRUIK)[number];
export interface Onderdeel { id: string; naam: string; uitleg: string; /** Bij welk gebruik het vanzelf aan staat. */ voor: readonly Gebruik[] }

const onderdelen = new Map<string, Onderdeel>();
export function registreerOnderdeel(o: Onderdeel) {
  if (!/^[a-z][a-z-]{1,29}$/.test(o.id) || onderdelen.has(o.id)) throw new Error(`Onderdeel ${o.id} kan niet of bestaat al`);
  onderdelen.set(o.id, o);
}

/** Wat de aanbieder niet in het pakket heeft, kan de eigenaar niet aanzetten: {"klanten": false}. Gezet door de Dienst. */
const PAKKET = "onderdelen_dienst";

/** null = nog niet gekozen; dan staan alleen de onderdelen aan die iemand zelf aanzette. */
export function gebruik(): Gebruik | null {
  const s = getSetting("soort_gebruik") as Gebruik;
  return GEBRUIK.includes(s) ? s : null;
}
function keuzes(sleutel = "onderdelen"): Record<string, boolean> {
  try { return JSON.parse(getSetting(sleutel) || "{}"); } catch { return {}; }
}
const inPakket = (id: string) => keuzes(PAKKET)[id] !== false;
export function onderdeelAan(id: string): boolean {
  const o = onderdelen.get(id), soort = gebruik();
  return !!o && inPakket(id) && (keuzes()[id] ?? (!!soort && o.voor.includes(soort)));
}
/** Voor een scherm dat zo heet als zijn onderdeel: bestaat het onderdeel, en staat het uit? */
export const staatUit = (id: string) => onderdelen.has(id) && !onderdeelAan(id);
/** Valt er iets te kiezen, en koos de eigenaar nog niet? */
export const gebruikOpen = () => onderdelen.size > 0 && gebruik() === null;
export const onderdelenAan = () => [...onderdelen.keys()].filter(onderdeelAan);

export const requireOnderdeel = (id: string) => async (_req: FastifyRequest, reply: FastifyReply) => {
  if (!onderdeelAan(id)) return reply.code(404).send({ error: "Dit onderdeel staat uit in deze cloud. De eigenaar kan het aanzetten." });
};

export function gebruikRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = () => ({ soort: gebruik(), delen: [...onderdelen.values()].map((o) => ({ ...o, aan: onderdeelAan(o.id), inPakket: inPakket(o.id) })) });
  app.get("/api/gebruik", { preHandler: requireOwner }, async () => stand());
  /** Alleen wat je meestuurt verandert. Een ander soort gebruik laat staan wat je zelf aan- of uitzette. */
  app.put<{ Body: { soort?: Gebruik; onderdelen?: Record<string, boolean> } }>("/api/gebruik", {
    preHandler: requireOwner, schema: { body: object({ soort: { type: "string", enum: GEBRUIK }, onderdelen: { type: "object", maxProperties: 60, additionalProperties: { type: "boolean" } } }) },
  }, async (req, reply) => {
    const { soort, onderdelen: nieuw } = req.body;
    if (nieuw && Object.keys(nieuw).some((k) => !onderdelen.has(k))) return reply.code(400).send({ error: "Dit onderdeel bestaat niet" });
    db.transaction(() => {
      if (soort) setSetting("soort_gebruik", soort);
      if (nieuw) setSetting("onderdelen", JSON.stringify({ ...keuzes(), ...nieuw }));
    })();
    return stand();
  });
}
