/**
 * Beheert de cloud zijn DNS helemaal zelf, dan zet hij ook autoconfig en autodiscover erin, zodat mailprogramma's de instellingen vinden.
 * Wijst zo'n naam al ergens anders heen (bijvoorbeeld naar Microsoft), dan blijven we eraf. Volgt de cloud alleen zijn eigen adressen, of
 * zet je de DNS met de hand, dan verandert er niets.
 */
import type { DnsProvider, DnsRegel } from "../cluster/adapters/types.js";
import { getSetting, setSetting } from "../db.js";
import { gmailMode, net } from "../health.js";
import { mailClientsAvailable } from "../mail/certificaat.js";
import { PROGRAMMAS, zoektZelf } from "./namen.js";

const VAN_ONS = "mailprogramma_dns";
const vanOns = () => (getSetting(VAN_ONS) ?? "").split(" ").filter(Boolean);

/** Welke namen wij erin zetten (`erin`) en welke van ons weer weg mogen (`eruit`). */
export async function kiesNamen(domein: string, ips4: string[]): Promise<{ erin: string[]; eruit: string[] }> {
  const eigen = vanOns();
  if (!zoektZelf()) return { erin: [], eruit: eigen };
  // In de proeftijd naast Gmail is de mail nog van Google; en zonder certificaat valt er nog niets in te stellen.
  if (gmailMode() === "naast" || !mailClientsAvailable()) return { erin: eigen, eruit: [] };
  const erin: string[] = [];
  for (const sub of Object.values(PROGRAMMAS)) {
    if (eigen.includes(sub)) { erin.push(sub); continue; }
    const vrij = await net.resolver.resolve4(`${sub}.${domein}`).then((nu) => nu.length > 0 && nu.every((ip) => ips4.includes(ip)), (e) => ["ENOTFOUND", "ENODATA"].includes((e as { code?: string }).code ?? ""));
    if (vrij) erin.push(sub);
  }
  return { erin, eruit: [] };
}

/** Gaat dit mis, dan is dat jammer voor het gemak, maar nooit een reden om de rest van de DNS niet bij te werken. */
export async function zetMailnamen(aanbieders: DnsProvider[], domein: string, ips: { ips4: string[]; ips6: string[] }) {
  if (!aanbieders.length) return;
  const { erin, eruit } = await kiesNamen(domein, ips.ips4);
  let goed = true;
  const regels: DnsRegel[] = [...erin.map((s) => [s, true] as const), ...eruit.map((s) => [s, false] as const)].flatMap(([sub, aan]) => [
    { sub, type: "A", values: aan ? ips.ips4 : [], ttl: 300 }, { sub, type: "AAAA", values: aan ? ips.ips6 : [], ttl: 300 },
  ]);
  if (regels.length) for (const d of aanbieders) {
    try { if (d.setAll) await d.setAll(regels); else for (const r of regels) await d.setRecords(r.sub, r.type, r.values, r.ttl); }
    catch (e) { goed = false; console.error(`DNS voor mailprogramma's bij ${d.name}:`, (e as Error).message); }
  }
  // Weghalen dat mislukte, proberen we de volgende keer opnieuw.
  const nu = goed ? erin : [...new Set([...erin, ...eruit])];
  if (nu.join(" ") !== vanOns().join(" ")) setSetting(VAN_ONS, nu.join(" "));
}
