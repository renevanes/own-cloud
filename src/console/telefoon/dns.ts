/** In plaats van node:dns/promises: opzoeken via DNS-over-HTTPS (doh.ts), want een webweergave kan zelf geen DNS vragen. */
import { dohLookup, type DohType } from "../doh.js";

async function zoek(naam: string, soort: DohType) {
  const r = await dohLookup(naam, soort);
  if (!r?.values.length) throw new Error(`Geen antwoord voor ${naam}`);
  return r.values;
}
export const resolveNs = (naam: string) => zoek(naam, "NS");
export const resolve4 = (naam: string) => zoek(naam, "A");
export class Resolver { resolve4 = resolve4; }
export default { resolveNs, resolve4, Resolver };
