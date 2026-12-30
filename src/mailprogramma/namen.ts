/**
 * De namen waaronder een mailprogramma naar de instellingen zoekt: autoconfig.<domein> (Thunderbird) en autodiscover.<domein> (Outlook),
 * voor elk domein van deze cloud. Ze werken zodra ze naar deze cloud wijzen; de webserver haalt pas een certificaat als iemand ernaar vraagt,
 * en vraagt eerst hier of de naam klopt.
 */
import { db, getSetting } from "../db.js";
import { zonderDomein } from "../adres.js";
import { config } from "../config.js";
import { net } from "../health.js";
import { stsNamen } from "../mailklaar/beleid.js";
import { mailDomain } from "../users.js";

export const PROGRAMMAS = { thunderbird: "autoconfig", outlook: "autodiscover" } as const;
export type Programma = keyof typeof PROGRAMMAS;
const UIT = "mailprogramma_uit";
export const zoektZelf = () => getSetting(UIT) !== "1";
export const ZOEKT_ZELF = UIT;

/** Het eerste domein vooraan, dan wat er bewezen bij hoort. */
export function mailDomeinen(): string[] {
  const extra = db.prepare("SELECT domein FROM domeinen WHERE bewezen IS NOT NULL ORDER BY gemaakt, domein").pluck().all() as string[];
  return [...new Set([mailDomain(), ...config.mailDomains, ...extra])].filter((d) => d && !zonderDomein(d));
}
/** Alle namen waar de webserver op let: die voor mailprogramma's, tenzij de eigenaar dat uitzette, en die van het beleid voor veilige mail (src/mailklaar). */
export const mailnamen = () => [...(zoektZelf() ? mailDomeinen().flatMap((d) => Object.values(PROGRAMMAS).map((p) => `${p}.${d}`)) : []), ...stsNamen()];

// ───────── Wijst de naam hierheen? ─────────

const GOED_MS = 10 * 60_000, MIS_MS = 60_000;
const gezien = new Map<string, { op: number; ips: Promise<string[]> }>();
/**
 * De adressen van een naam, als dat (ook) servers van deze cloud zijn; anders leeg. Even onthouden: de webserver vraagt dit tijdens het
 * verbinden, en zonder deze controle kon een vreemde de cloud telkens voor niets om een certificaat laten vragen.
 */
export function wijstHier(naam: string, nu = Date.now()): Promise<string[]> {
  const oud = gezien.get(naam);
  if (oud && nu < oud.op) return oud.ips;
  const ips = Promise.all([naam, config.hostname].map((n) => net.resolver.resolve4(n).catch(() => [] as string[])))
    .then(([a, b]) => { const zelfde = a.filter((ip) => b.includes(ip)); gezien.set(naam, { op: nu + (zelfde.length ? GOED_MS : MIS_MS), ips }); return zelfde; });
  if (gezien.size > 200) gezien.clear();
  gezien.set(naam, { op: nu + MIS_MS, ips });
  return ips;
}
export const vergeet = () => gezien.clear();
