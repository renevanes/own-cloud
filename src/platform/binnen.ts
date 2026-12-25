// taal: niet vertalen (geen teksten)
/**
 * Het koppelvlak voor andere programma's (api.ts) haalt alles op bij de gewone routes van de cloud, zodat wie waarbij mag maar op één plek
 * staat. Daarvoor krijgt zo'n verzoek een toegang die alleen in het geheugen bestaat en alleen zolang dat ene verzoek duurt.
 */
import crypto from "node:crypto";

const lopend = new Map<string, number>();
export const BINNEN = "binnen.";
export function openBinnen(userId: number) {
  const token = BINNEN + crypto.randomBytes(32).toString("base64url");
  lopend.set(token, userId);
  return { token, dicht: () => { lopend.delete(token); } };
}
export const binnenVan = (token: string) => lopend.get(token);
