/** Zones bij aanbieders waar je cloud alleen de DNS heeft: deSEC (desec.readthedocs.io) en Openprovider (docs.openprovider.com). */
import { bekend, lijst, teksten, tijdstip, type Haal, type Lees, type RuwOnderdeel } from "../soorten.js";

/** deSEC telt hoe vaak je iets vraagt. Daarom alleen de regels van de eigen zone, en van de rest de naam. */
export function leesDesecDns(haal: Haal, lees: Lees, zone: string) {
  void lees("dns", async () => {
    const l = lijst(await haal("/domains/")), r = zone && l.some((z) => z.name === zone) ? lijst(await haal(`/domains/${encodeURIComponent(zone)}/rrsets/`)) : [];
    return l.map((z): RuwOnderdeel => ({ soort: "dns", nummer: z.name, naam: z.name, stand: "goed", gemaakt: tijdstip(z.created), ruw: z.name === zone ? { ...z, rrsets: r } : z,
      feiten: bekend({ naamservers: ["ns1.desec.io", "ns2.desec.org"], records: z.name === zone ? r.map((x) => `${x.subname || "@"} ${x.type} ${lijst(x.records).join(", ")}`.slice(0, 300)) : [] }) }));
  });
}
export function leesOpenproviderDns(haal: Haal, lees: Lees) {
  void lees("dns", async () => lijst((await haal("/dns/zones?limit=100")).data?.results).map((z): RuwOnderdeel => ({ soort: "dns", nummer: String(z.id ?? z.name), naam: typeof z.name === "string" ? z.name : teksten(z.name?.name, z.name?.extension).join("."), stand: z.active === false ? "uit" : "goed", gemaakt: tijdstip(z.creation_date), ruw: z, feiten: {} })));
}
