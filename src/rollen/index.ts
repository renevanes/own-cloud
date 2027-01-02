/**
 * Rollen in een cloud: wat iemand naast zijn eigen mail, agenda en foto's mag. De eigenaar beheert de cloud; verder is iedereen lid,
 * tenzij de eigenaar een rol geeft of iets apart instelt (src/rechten). Een rol geeft nooit toegang tot wat een ander bewaart.
 *
 *   kosten       ziet alle kosten en stelt het budget en de vaste kosten in
 *   logboek      ziet wie waarbij kan en wat er gebeurde, en wijzigt niets
 *   onkosten     ziet goedgekeurde onkosten en houdt bij wat er is uitbetaald (src/onkosten)
 *   tickets      helpt aan elk loket zonder eigen groep (src/tickets)
 *   apparaten    houdt de lijst met apparaten bij (src/apparaten)
 *   techniek     houdt de cloud draaiend: updates, back-ups en servers, en nooit bij wat iemand bewaart (src/techniek)
 *
 * Een nieuw recht: zet het hier bij Recht, met naam en uitleg bij BEHEER in src/rechten/lijst.ts, en bescherm de route met requireRecht("…").
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { inEenKeer } from "../momentopname.js";
import { helptNu } from "../noodhulp/stand.js";
import { rechtVoor } from "../rechten/stand.js";
import { OWNER_ID, listUsers } from "../users.js";

export { rolMet, rolVan, zetRol } from "../rechten/stand.js";
export const ROLLEN_FEATURE = "rollen-v1";
export type Recht = "kosten" | "logboek" | "onkosten" | "tickets" | "apparaten" | "techniek";

export const heeftRecht = (userId: number, recht: Recht) => userId === OWNER_ID || rechtVoor(userId, `recht-${recht}`)?.mag === true || (recht !== "techniek" && helptNu(userId)); // noodhulp leest mee zolang het open staat, en heeft een eigen beheer (src/noodhulp)

/** Iedereen die dit nu mag: de eigenaar, en wie het mag door een rol, een groep of omdat de eigenaar het apart instelde. */
export const metRecht = (recht: Recht) => inEenKeer(() => listUsers().filter((u) => u.owner || (u.status === "active" && rechtVoor(u.id, `recht-${recht}`)?.mag === true)).map((u) => u.id));

export const rollenDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(ROLLEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Alleen voor de eigenaar en wie dit recht heeft. */
export const requireRecht = (recht: Recht) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (req.userId === undefined) { const r = await requireAuth(req, reply); if (r) return r; }
  if (!heeftRecht(req.userId!, recht)) return reply.code(403).send({ error: "Hier heb je geen toegang toe. De eigenaar van de cloud kan je die geven." });
};
