import dns from "node:dns/promises";
import net from "node:net";
import { privateIp } from "../net.js";

/**
 * De adressen van de mailserver van een ontvanger, IPv4 eerst. De DNS van een ander bepaalt waar die staat, dus een adres in je eigen
 * netwerk telt niet mee: daar hoort nooit mail voor een ander heen te gaan. Een eigen mailserver stel je in als vaste mailserver.
 */
export async function bestemmingen(host: string, zoek: (h: string) => Promise<{ address: string; family: number }[]> = (h) => dns.lookup(h, { all: true })): Promise<string[]> {
  const alle = await zoek(host), goed = alle.filter((a) => !privateIp(a.address)).sort((a, b) => a.family - b.family).map((a) => a.address);
  if (!goed.length) throw Object.assign(new Error("Deze mailserver staat niet op internet"), { notSent: true });
  return goed.slice(0, 4);
}
/** Verbinden met precies dat adres; het certificaat hoort bij de naam. */
export const naarAdres = (host: string, adres: string) => ({ host: adres, port: 25, tls: { rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) } });

/** Waar de mailservers van een domein staan, en hoe we er komen. Te vervangen in tests. */
export const weg = { mx: (domein: string) => dns.resolveMx(domein), bestemmingen: (host: string) => bestemmingen(host), naarAdres };
