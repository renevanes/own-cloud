/**
 * Regel je de DNS van je domein zelf, dan verhuist je adres niet mee als je cloud op een andere server verdergaat. Beheer weet welke servers er zijn, en zegt dan
 * precies welk adres er bij je domein moet staan en wat er weg moet. Hij kijkt alleen; houdt je cloud de DNS zelf bij, dan is er niets te zeggen.
 */
import { dohLookup } from "./doh.js";
import type { AdminConfig } from "./vault.js";

export interface Adreswijzer { namen: string[]; /** Wat er moet staan. */ moet: string[]; /** Wat er staat en nergens meer bij hoort. */ weg: string[] }
interface Server { kind: string; status?: string; ipv4?: string | null; /** Een oudere cloud noemt dit niet. */ ipv6?: string | null }

/** Een server thuis of in een proef heeft geen adres dat je bij een domein zet. */
const openbaar = (ip: string) => !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip);
const gelijk = (ip: string) => ip.toLowerCase();
/** Staat het goed, dan hoeft hij pas na een kwartier weer te kijken; staat het fout, dan wil je snel zien dat het klopt. */
const GOED = 15 * 60_000, FOUT = 20_000;
let laatst: { vraag: string; tot: number; uit: Adreswijzer | null } | null = null;

export async function adreswijzer(c: Pick<AdminConfig, "domain" | "dns">, servers: Server[] | undefined, nu = Date.now()): Promise<Adreswijzer | null> {
  const data = (servers ?? []).filter((s) => s.kind === "data"), alle = data.flatMap((s) => (s.ipv4 ? [s.ipv4] : [])), moet = data.filter((s) => s.status === "ready" && s.ipv4 && openbaar(s.ipv4)).map((s) => s.ipv4!).sort();
  if (!c.domain || c.dns.length || !moet.length) return null;
  const zes = data.every((s) => s.ipv6 !== undefined) ? data.flatMap((s) => (s.ipv6 ? [gelijk(s.ipv6)] : [])) : null, vraag = JSON.stringify([c.domain, moet, alle, zes]);
  if (laatst?.vraag === vraag && nu < laatst.tot) return laatst.uit;
  const namen = [`cloud.${c.domain}`, `mail.${c.domain}`], [vier, aaaa] = await Promise.all([dohLookup(namen[0], "A"), zes ? dohLookup(namen[0], "AAAA") : null]);
  // Geen internet of geen antwoord: dan zeggen we niets, en kijken we zo weer.
  const weg = [...(vier?.values ?? []).filter((ip) => !alle.includes(ip)), ...(aaaa?.values ?? []).filter((ip) => !zes!.includes(gelijk(ip)))];
  const uit = vier && (weg.length || !vier.values.some((ip) => alle.includes(ip))) ? { namen, moet, weg } : null;
  laatst = { vraag, tot: nu + (vier && !uit ? GOED : FOUT), uit };
  return uit;
}
