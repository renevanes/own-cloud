/**
 * Een stukje van een domein dat je al hebt, zoals eigen.esape.nl. Dan verhuist niet het hele domein: bij wie de DNS van esape.nl doet komen er een paar
 * regels bij die alleen dit stukje doorsturen. De website en de mail van het domein zelf blijven waar ze zijn.
 */
import { dohLookup, nsProvider } from "./doh.js";

/** Hieronder kun je zelf een domein kopen: example.co.uk is dus geen stukje van co.uk. */
const TWEEDE = /^(co|com|org|net|gov|ac|edu|or|ne)\.[a-z]{2}$/;
/** Het domein erboven en de naam van het stukje, of null als dit zelf een domein is dat je koopt. */
export function deelVan(zone: string): { van: string; naam: string } | null {
  const [naam, ...rest] = zone.split("."), van = rest.join(".");
  return rest.length < 2 || TWEEDE.test(van) || van === "dedyn.io" ? null : { van, naam };
}

export interface Regel { naam: string; type: "NS" | "DS"; waarde: string }
export interface Deel { van: string; naam: string; bestaat: boolean | null; bij: string | null; regels: Regel[] }
/** Wat er bij het domein erboven moet komen te staan, en waar dat is. */
export async function deelInfo(zone: string, nameservers: string[], ds: string[]): Promise<Deel | null> {
  const d = deelVan(zone); if (!d) return null;
  // Het domein erboven kan zelf ook weer een stukje zijn: zoek tot waar de DNS echt begint.
  let van = d.van, ns = await dohLookup(van, "NS");
  while (ns && !ns.values.length && deelVan(van)) { van = deelVan(van)!.van; ns = await dohLookup(van, "NS"); }
  const naam = zone.slice(0, -(van.length + 1));
  return {
    van, naam, bestaat: ns ? ns.values.length > 0 : null, bij: ns ? nsProvider(ns.values) : null,
    regels: [...nameservers.map((n) => ({ naam, type: "NS" as const, waarde: `${n}.` })), ...ds.map((x) => ({ naam, type: "DS" as const, waarde: x }))],
  };
}
