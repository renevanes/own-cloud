/**
 * Een aanbieder kan tijdelijk geen servers van een formaat over hebben. Dat is geen fout van jou of van je cloud en gaat vanzelf voorbij, dus zeggen
 * we het in gewone taal en proberen we het later opnieuw, zo nodig op een andere plek uit hetzelfde pakket.
 *
 * Hetzner: `resource_unavailable` en `placement_error` (hcloud-go, hcloud/error.go). Scaleway: `out_of_stock` (scaleway-sdk-go, scw/errors.go).
 */
import { place } from "./places.js";

const CODES = "resource_unavailable|placement_error|out_of_stock";
/** Is dit de code van een aanbieder die even niets over heeft? */
export const isOp = (code: unknown) => typeof code === "string" && new RegExp(`^(?:${CODES})$`).test(code);

export class GeenVoorraad extends Error {
  readonly statusCode = 503;
  constructor(waar: string) { super(`Bij ${waar} zijn nu geen servers van dit formaat over`); }
}

/** De server is besteld en komt eraan. Bij de meeste aanbieders staat hij er meteen; OVHcloud levert hem na een half uur tot een uur. */
export class Onderweg extends Error {
  readonly statusCode = 503;
  constructor(waar: string) { super(`Je server bij ${waar} is besteld en wordt nu geleverd. Dat duurt meestal een half uur tot een uur`); }
}
/** De code waarmee een Dienst dat zegt (src/broker/ovh/proxy.ts). */
export const ONDERWEG = "server_onderweg";

/** Een server laten maken. Is er daar geen over, dan een GeenVoorraad in plaats van het ruwe antwoord van de aanbieder. */
export async function maakServer<T>(plek: { provider: string; region?: string | null }, maak: () => Promise<T>): Promise<T> {
  try { return await maak(); } catch (e) {
    if ((e as Error).message.includes(`"${ONDERWEG}"`)) throw new Onderweg(place(plek));
    throw new RegExp(`"(?:code|type)"\\s*:\\s*"(?:${CODES})"`).test((e as Error).message) ? new GeenVoorraad(place(plek)) : e;
  }
}
