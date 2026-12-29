/**
 * Links in een bericht die ergens anders heen gaan dan je zou denken. De webapp zet ze uit en vraagt eerst of je dat echt wilt. Liever een link te
 * weinig dan te veel: wie elke dag een waarschuwing wegklikt, leest hem niet meer. Zonder database, zodat het los te testen is.
 */
import net from "node:net";
import { privateIp } from "../../net.js";
import { domeinVan, hoofddomein, linksUit, nietTeZien, type Bericht, type Link } from "./kenmerken.js";

const DOMEIN = /(?:^|[\s/(<])((?:[a-z0-9-]+\.)+(?:com|nl|net|org|be|de|eu|uk|fr|info|io|app|shop|bank|co|gov|edu))(?=$|[\s/)>:?,!]|\.(?:\s|$))/i;

/** Een server zonder naam. Je eigen router of schijf thuis heeft er ook geen, en die mailt weleens. */
export function isNummer(host: string): boolean { const ip = host.replace(/^\[|\]$/g, ""); return !!net.isIP(ip) && !privateIp(ip); }
/** Laat deze link een ander adres zien dan waar hij heen gaat? Geeft het adres dat er staat. */
export function andersDan(l: Pick<Link, "host" | "tekst">): string | null {
  const ziet = DOMEIN.exec(l.tekst)?.[1]?.toLowerCase();
  // "mail jan@bedrijf.nl" is geen webadres, en een zin waar toevallig een punt in zit ook niet.
  if (!ziet || l.tekst.includes("@") || l.tekst.length > 120 || nietTeZien(l.host)) return null;
  return hoofddomein(ziet) === hoofddomein(l.host) ? null : ziet;
}

export interface Verdacht {
  host: string;
  /** anders = er staat een ander adres; nummer = een server zonder naam; letters = letters die op andere lijken; gemeld = iemand meldde nepmail met deze link. */
  soort: "anders" | "nummer" | "letters" | "gemeld";
  /** Wat er in het bericht staat, bij `anders`. */
  ziet: string | null;
}
/** `nieuwsbrief`: die telt eerlijk wie een link volgt, dus haar eigen adres mag via een ander gaan. */
export function verdachteLinks(b: Pick<Bericht, "html" | "tekst" | "adres">, o: { nieuwsbrief: boolean; gemeld: (hosts: string[]) => Set<string> }): Verdacht[] {
  const links = linksUit(b), uit = new Map<string, Verdacht>(), van = hoofddomein(domeinVan(b.adres)), gemeld = o.gemeld([...new Set(links.map((l) => l.host))]);
  for (const l of links) {
    const ziet = andersDan(l), soort = gemeld.has(l.host) ? "gemeld" : isNummer(l.host) ? "nummer" : ziet && !(o.nieuwsbrief && hoofddomein(ziet) === van) ? "anders" : /(?:^|\.)xn--/.test(l.host) ? "letters" : null;
    if (soort && !uit.has(l.host)) uit.set(l.host, { host: l.host, soort, ziet: soort === "anders" ? ziet : null });
    if (uit.size >= 20) break;
  }
  return [...uit.values()];
}
