/** Wat er van de huisstijl is bewaard, en wie hem te zien krijgt. Los van de schermen (index.ts), want elke pagina achter een link gebruikt dit. */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { getSetting, setSetting } from "../db.js";

export const SLEUTEL = "huisstijl";
export interface Huisstijl { naam?: string; kleur?: string; /** webp in base64 */ logo?: string; /** Ook zonder inloggen te zien. */ buiten: boolean }

export function lees(): Huisstijl {
  try { return { buiten: true, ...JSON.parse(getSetting(SLEUTEL) || "{}") }; } catch { return { buiten: true }; }
}
export function wijzig(w: { [K in keyof Huisstijl]?: Huisstijl[K] | null }) {
  setSetting(SLEUTEL, JSON.stringify(Object.fromEntries(Object.entries({ ...lees(), ...w }).filter(([, v]) => v !== null && v !== undefined && v !== ""))));
}
/** Voor wie dit vraagt: de huisstijl, of een lege als hij alleen voor binnen is. */
export const voor = (req: FastifyRequest): Huisstijl => { const h = lees(); return h.buiten || tokenUser(tokenFrom(req)) !== null ? h : { buiten: false }; };

/** Het adres van het logo wijzigt mee met de inhoud, zodat niemand een oud logo blijft zien. */
const logoAdres = (h: Huisstijl) => (h.logo || h.naam ? `/huisstijl/logo?v=${crypto.createHash("sha256").update(h.logo ?? `${h.naam} ${h.kleur}`).digest("hex").slice(0, 12)}` : null);
export const kort = (h: Huisstijl) => ({ naam: h.naam ?? null, logo: logoAdres(h) });

/** Voor de pagina's achter een link (src/bestanden/linkslot.ts): het logo, en de naam eronder. */
export function opLinkpagina(req: FastifyRequest) { return kort(voor(req)); }
