/**
 * Vóór het versturen: schrijf je een zakelijk contact vanuit een privépostvak? Dan vraagt de app eerst of dat klopt. Zakelijk is wie in
 * een adresboek van een bedrijf of samenwerking staat, en wie een klant is.
 */
import { contactAccessSql } from "../contacten/boeken.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { omgevingen, plekVan, type Omgeving } from "./index.js";
import { zaakVan } from "./zaken.js";

function zakelijk(me: number, adres: string, alle: Omgeving[]): Omgeving | undefined {
  const boeken = db.prepare(`SELECT COALESCE(b.boek_id, 0) AS boek, c.user_id AS van FROM contacts c LEFT JOIN contact_boek b ON b.contact_id = c.id WHERE ${contactAccessSql("c")} AND (lower(c.email) = ? OR instr(lower(c.vcard), ?))`)
    .all(me, me, adres, `:${adres}\r`) as { boek: number; van: number }[];
  for (const c of boeken) { const o = plekVan(me, "adresboek", c.boek, c.van); if (o && o.soort !== "prive") return o; }
  if (!onderdeelAan("werk", me)) return undefined;
  const klant = db.prepare("SELECT k.id FROM klanten k, json_each(k.adressen) a WHERE k.user_id = ? AND (lower(a.value) = ? OR lower(a.value) = ?) LIMIT 1").pluck().get(me, adres, `@${adres.split("@")[1]}`) as string | undefined, bij = klant && zaakVan(me, "klant", klant);
  return klant ? alle.find((o) => (bij ? o.id === bij.id : o.soort === "bedrijf")) : undefined;
}

/** Wie van deze ontvangers bij een andere omgeving hoort dan het postvak, of null als het klopt. */
export function andereAfzender(me: number, postvak: number, aan: string[]): { wie: string; omgeving: number } | null {
  const alle = omgevingen(me); if (alle.length < 2 || plekVan(me, "postvak", postvak, postvak)?.soort !== "prive") return null;
  for (const wie of aan) { const o = zakelijk(me, wie.trim().toLowerCase(), alle); if (o) return { wie, omgeving: o.id }; }
  return null;
}
