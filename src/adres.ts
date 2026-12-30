/** Waar deze cloud te vinden is: het domein, en het adres voor een link. */
import type { FastifyRequest } from "fastify";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { kastjeStand, opKastje } from "./kastje/host.js";
import { ownAddress } from "./mail/instellingen.js";

export function domain(): string | null {
  const from = ownAddress();
  const d = from.split("@")[1] ?? config.mailDomains[0];
  return d && !zonderDomein(d) ? d.toLowerCase() : null;
}
/** Bestaat op internet niet: nog niets ingevuld, of een kastje thuis (kastje/config.ts). */
export const zonderDomein = (d: string) => d === "example.nl" || d.toLowerCase().endsWith(".internal");

export function publicBase(req: FastifyRequest) {
  const d = domain();
  if (runtime.enabled && d) return `https://cloud.${d}`;
  // De app komt langs een eigen lijntje bij een kastje thuis; een link voor een ander moet het echte adres hebben.
  const kastje = opKastje() && kastjeStand()?.adressen[0];
  return kastje ? `https://${kastje}` : `${req.protocol}://${req.headers.host}`;
}
