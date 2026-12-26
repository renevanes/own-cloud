/** Waar deze cloud te vinden is: het domein, en het adres voor een link. */
import type { FastifyRequest } from "fastify";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { ownAddress } from "./mail/instellingen.js";

export function domain(): string | null {
  const from = ownAddress();
  const d = from.split("@")[1] ?? config.mailDomains[0];
  return d && d !== "example.nl" ? d.toLowerCase() : null;
}

export function publicBase(req: FastifyRequest) {
  const d = domain();
  if (runtime.enabled && d) return `https://cloud.${d}`;
  const proto = req.protocol;
  return `${proto}://${req.headers.host}`;
}
