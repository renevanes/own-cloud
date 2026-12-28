/**
 * Rollen in een cloud: wat iemand naast zijn eigen mail, agenda en foto's mag. De eigenaar mag alles; verder is iedereen lid,
 * tenzij de eigenaar een rol geeft. Een rol geeft nooit toegang tot wat een ander bewaart.
 *
 *   betaler      ziet alle kosten en stelt het budget en de vaste kosten in
 *   controleur   ziet wie waarbij kan en wat er gebeurde, en wijzigt niets
 *   administratie  ziet goedgekeurde onkosten en houdt bij wat er is uitbetaald (src/onkosten)
 *
 * Een nieuw recht: zet het bij RECHTEN en bescherm de route met requireRecht("…").
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { helptNu } from "../noodhulp/stand.js";
import { OWNER_ID, getUser } from "../users.js";

export const ROLLEN_FEATURE = "rollen-v1";
export type Recht = "kosten" | "logboek" | "onkosten";
const RECHTEN = { lid: [], betaler: ["kosten"], controleur: ["logboek"], administratie: ["onkosten"] } as const satisfies Record<string, readonly Recht[]>;
export type Rol = keyof typeof RECHTEN;
export const ROLLEN = Object.keys(RECHTEN) as Rol[];

/** De rol die nu geldt. Voorbij de einddatum, of een rol uit een nieuwere versie: gewoon lid. */
export function rolVan(userId: number, nu = Date.now()): { rol: Rol; tot: number | null } {
  const r = db.prepare("SELECT rol, tot FROM rollen WHERE user_id = ?").get(userId) as { rol: string; tot: number | null } | undefined;
  return r && Object.hasOwn(RECHTEN, r.rol) && (r.tot === null || r.tot > nu) ? { rol: r.rol as Rol, tot: r.tot } : { rol: "lid", tot: null };
}
export const heeftRecht = (userId: number, recht: Recht) => userId === OWNER_ID || (RECHTEN[rolVan(userId).rol] as readonly Recht[]).includes(recht) || helptNu(userId); // noodhulp leest mee zolang het open staat

export function zetRol(userId: number, rol: Rol, tot: number | null) {
  if (rol === "lid") db.prepare("DELETE FROM rollen WHERE user_id = ?").run(userId);
  else db.prepare("INSERT INTO rollen (user_id, rol, tot, sinds) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET rol=excluded.rol, tot=excluded.tot, sinds=excluded.sinds").run(userId, rol, tot, Date.now());
}

/** Iedereen die dit nu mag: de eigenaar en wie er een rol voor heeft. */
export const metRecht = (recht: Recht) => [OWNER_ID, ...(db.prepare("SELECT user_id FROM rollen ORDER BY user_id").pluck().all() as number[]).filter((id) => getUser(id)?.status === "active" && heeftRecht(id, recht))];

export const rollenDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(ROLLEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Alleen voor de eigenaar en wie dit recht heeft. */
export const requireRecht = (recht: Recht) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (req.userId === undefined) { const r = await requireAuth(req, reply); if (r) return r; }
  if (!heeftRecht(req.userId!, recht)) return reply.code(403).send({ error: "Hier heb je geen toegang toe. De eigenaar van de cloud kan je die geven." });
};
