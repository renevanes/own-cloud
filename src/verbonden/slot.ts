/**
 * De sleutel waarmee een andere cloud bij één gedeelde map of één gedeeld album komt (mappen.ts, fotos.ts).
 *
 * Elke deling heeft een eigen sleutel, die alleen bij dat ene ding past. Hij wordt nergens bewaard maar steeds uitgerekend, en pas afgegeven als de
 * ander ja zei. Bij elk verzoek kijken we opnieuw of het nog mag, dus intrekken werkt meteen, ook midden in een film.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { config } from "../config.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { magMet } from "./regel.js";
import { bijSchaduw, buur, type Mens } from "./schaduw.js";
import { fout } from "./vraag.js";

/** Waar iets staat: mappen over WebDAV, en foto's. */
export const PAD = { file: "/ocm/dav/", album: "/ocm/foto/" } as const;
export type Ter = keyof typeof PAD;
/** Een regel uit `resource_shares`. */
export interface Deel { id: string; kind: string; member_id: number; resource_id: number; role: string; status: string }
/** 64 tekens: het nummer van de deling en een geheim. Langer kan Nextcloud niet onthouden. */
const SLEUTEL = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})([\w-]{32})$/;
const geheim = (deling: string, m: Mens) => crypto.createHmac("sha256", config.sessionSecret).update(`andere-cloud-map:${deling}:${m.id}`).digest().subarray(0, 24).toString("base64url");
/** Waar de andere cloud dit vindt, en waarmee. */
export const toegangTot = (m: Mens, d: { id: string; kind: string }) => ({ pad: `${PAD[d.kind as Ter]}${d.id}/`, sleutel: d.id.replaceAll("-", "") + geheim(d.id, m) });

/** Nextcloud vertelt maar één keer dat iemand ja zei. Kwam dat hier niet aan, dan is het eerste gebruik van de sleutel ook een ja; nextcloud.ts vult dit in. */
export const eersteKeer = { ja: (_m: Mens, _d: Deel): boolean => false };
/** Bij welke deling hoort deze sleutel? `null` = dit is geen sleutel van ons, `undefined` = hij past nergens (meer) op. */
export function bijSleutel(s: unknown, soort: Ter): { m: Mens; d: Deel } | null | undefined {
  const x = typeof s === "string" ? SLEUTEL.exec(s) : null; if (!x) return null;
  const d = db.prepare("SELECT * FROM resource_shares WHERE id = ? AND kind = ?").get(x.slice(1, 6).join("-"), soort) as Deel | undefined, m = d && bijSchaduw(d.member_id);
  return m && crypto.timingSafeEqual(Buffer.from(x[6]), Buffer.from(geheim(d.id, m))) ? { m, d } : undefined;
}
/** Bij welke deling hoort de sleutel in dit verzoek? `null` = er zit geen sleutel in. */
function welke(req: FastifyRequest, soort: Ter): { m: Mens; d: Deel } | null {
  const h = req.headers.authorization ?? "", s = h.length > 300 ? "" : /^Bearer /i.test(h) ? h.slice(7).trim() : /^Basic /i.test(h) ? Buffer.from(h.slice(6), "base64").toString("latin1").split(":")[0] : "";
  const w = bijSleutel(s, soort);
  // Raden heeft geen zin bij zo'n lang geheim. Meestal is het een cloud die nog niet weet dat het delen gestopt is, en die straffen we niet.
  if (w === undefined) { checkRateLimit(`ocm-dav-fout:${visitorKey(req.ip)}`, 120); throw fout(404, "Dit wordt niet meer gedeeld"); }
  return w;
}
/** Komt dit van een cloud met een sleutel die past? Dan mag het vaker dan van een onbekende: een film vraagt om veel kleine stukken. */
export function kentSleutel(req: FastifyRequest) {
  const soort = (Object.keys(PAD) as Ter[]).find((s) => req.url.startsWith(PAD[s])); if (!soort) return false;
  try { return !!welke(req, soort); } catch { return false; }
}
/** Wie er vraagt en waar hij bij mag. `null` = er zit geen sleutel in het verzoek. */
export function binnen(req: FastifyRequest, soort: Ter): { m: Mens; d: Deel } | null {
  const w = welke(req, soort); if (!w) return null;
  checkRateLimit(`ocm-dav:${w.m.id}`, 6000);
  if (w.m.gestopt || !magMet(w.m) || !(w.d.status === "accepted" || (w.d.status === "invited" && buur(w.m.id) && eersteKeer.ja(w.m, w.d)))) throw fout(403, "Dit mag nu niet");
  return w;
}
