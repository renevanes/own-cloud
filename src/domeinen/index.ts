/**
 * Meer domeinen in één cloud, en meer adressen voor één persoon of postvak. Het eerste domein (dat van de eigenaar) blijft zoals het
 * was: iedereen heeft daar het adres uit `users`. Extra adressen staan voluit in `adressen`. Een extra domein telt pas mee als de
 * eigenaar met een code in de DNS bewees dat het van hem is. Op een extra domein nemen we alleen mail aan voor adressen die bestaan.
 *
 * Hier staat alleen wat de database zegt; users.ts en de mail lezen dit. De routes staan in routes.ts.
 */
import { config } from "../config.js";
import { db } from "../db.js";

export interface Domein { domein: string; code: string; bewezen: number | null; gemaakt: number }
export const DOMEINEN_FEATURE = "domeinen-v1";

export const extraDomein = (domein: string) => !!db.prepare("SELECT 1 FROM domeinen WHERE domein=? AND bewezen IS NOT NULL").get(domein.toLowerCase());
/** Nemen we mail aan voor dit domein? */
export const onsDomein = (domein: string) => config.mailDomains.includes(domein.toLowerCase()) || extraDomein(domein);
/** Van wie dit extra adres is, ook met een +toevoeging. Niet voor een domein dat er (nog) niet bij hoort. */
export function wieHeeft(adres: string): number | undefined {
  const [local, domein] = adres.trim().toLowerCase().split("@");
  if (!local || !domein || !onsDomein(domein)) return undefined;
  return db.prepare("SELECT user_id FROM adressen WHERE adres=?").pluck().get(`${local.replace(/\+.*$/, "")}@${domein}`) as number | undefined;
}
/** Extra adressen van een persoon of postvak die nu werken. */
export const extraAdressen = (id: number) => (db.prepare("SELECT adres FROM adressen WHERE user_id=? ORDER BY gemaakt, adres").pluck().all(id) as string[]).filter((a) => onsDomein(a.split("@")[1]));
