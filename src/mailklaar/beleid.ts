// taal: niet vertalen, want hier staat alleen wat andere mailservers en de DNS lezen.
/**
 * Mail naar jou alleen over een veilige verbinding (MTA-STS, RFC 8461), en verslagen over hoe dat ging (TLS-RPT, RFC 8460).
 *
 * Andere mailservers lezen in je DNS dat er een beleid is, en halen het op bij https://mta-sts.<domein>/.well-known/mta-sts.txt. Daar staat bij
 * welke mailserver ze moeten zijn, en of ze het bericht mogen bezorgen als de verbinding niet veilig is.
 *
 *   proef    ze bezorgen altijd, en melden alleen wat er misging ("testing")
 *   streng   ze bezorgen alleen als het klopt ("enforce"). Geldt per domein pas nadat is nagekeken dat alles goed staat (nakijken.ts); anders
 *            zou een foutje mail tegenhouden. Een domein dat nog niet is nagekeken, blijft op proef.
 *   weg      stond het aan en wil je het niet meer, dan zegt het beleid nog een tijd dat het niet meer geldt. Zomaar weghalen kan niet: andere
 *            servers onthouden het oude nog.
 *
 * Standaard uit. Alleen de eigenaar zet het aan. Je cloud zet de regels alleen zelf in de DNS als hij die helemaal beheert; anders staan ze
 * klaar om over te nemen, en gebeurt er niets tot je dat doet.
 */
import crypto from "node:crypto";
import { domain } from "../adres.js";
import { db, getSetting, setSetting } from "../db.js";
import { gmailMode } from "../gmail/stand.js";

export const STS_FEATURE = "mail-sts-v1", PAD = "/.well-known/mta-sts.txt", VERSLAG_NAAM = "tls-rapporten";
export type Kies = "proef" | "streng" | "weg";
/** Wat er in het beleid staat, zoals de standaard het noemt. */
export type Modus = "testing" | "enforce" | "none";
interface Keuze { kies: Kies; sinds: number; /** Domeinen waar "streng" echt mag. */ streng?: string[]; /** Tot wanneer "weg" nog verteld wordt. */ tot?: number }

const DAG = 86400;
/** Zo lang mogen anderen het beleid onthouden, in seconden. */
const ONTHOUD: Record<Modus, number> = { testing: 7 * DAG, enforce: 14 * DAG, none: DAG };

export function keuze(): Keuze | null {
  try { const k = JSON.parse(getSetting("mail_sts") || "null") as Keuze | null; return k && ["proef", "streng", "weg"].includes(k.kies) ? k : null; } catch { return null; }
}
/** Het eerste domein vooraan, dan de domeinen die er bewezen bij horen. */
export const stsDomeinen = () => [...new Set([domain(), ...db.prepare("SELECT domein FROM domeinen WHERE bewezen IS NOT NULL ORDER BY gemaakt, domein").pluck().all() as string[]])].filter((d): d is string => !!d);

/** Wat er nu voor dit domein geldt. null = er is geen beleid. */
export function modus(domein: string, nu = Date.now()): Modus | null {
  const k = keuze();
  if (!k) return null;
  if (k.kies === "weg") return nu < (k.tot ?? 0) ? "none" : null;
  if (domein === domain() && gmailMode() === "naast") return "none"; // de mail komt nog bij Google binnen
  return k.kies === "streng" && k.streng?.includes(domein) ? "enforce" : "testing";
}

const tekstVoor = (m: Modus) => `version: STSv1\r\nmode: ${m}\r\n${m === "none" ? "" : `mx: mail.${domain()}\r\n`}max_age: ${ONTHOUD[m]}\r\n`;
export const beleidTekst = (domein: string, nu = Date.now()) => { const m = stsDomeinen().includes(domein) ? modus(domein, nu) : null; return m && tekstVoor(m); };
/** Verandert met het beleid mee: zo weten anderen dat ze het opnieuw moeten ophalen. */
export const beleidId = (domein: string, nu = Date.now()) => { const t = beleidTekst(domein, nu); return t && crypto.createHash("sha256").update(t).digest("hex").slice(0, 20); };

/** Waar anderen hun verslagen heen sturen. Ze komen niet in je mail, maar bij "Klaar voor mail naar buiten" (verslagen.ts). */
export const verslagAdres = () => `${VERSLAG_NAAM}@${domain()}`;
/** De namen waarvoor de webserver een certificaat haalt zodra iemand ernaar vraagt. */
export const stsNamen = () => stsDomeinen().filter((d) => modus(d)).map((d) => `mta-sts.${d}`);

export interface Regel { id: "sts" | "tlsrpt" | "sts-web"; type: "TXT" | "CNAME"; naam: string; waarde: string }
/** Wat er in de DNS van dit domein hoort. Leeg als er geen beleid is. */
export function stsRegels(domein: string): Regel[] {
  const m = modus(domein);
  if (!m) return [];
  return [
    { id: "sts-web", type: "CNAME", naam: `mta-sts.${domein}`, waarde: `mail.${domain()}` },
    { id: "sts", type: "TXT", naam: `_mta-sts.${domein}`, waarde: `v=STSv1; id=${beleidId(domein)}` },
    ...(m === "none" ? [] : [{ id: "tlsrpt" as const, type: "TXT" as const, naam: `_smtp._tls.${domein}`, waarde: `v=TLSRPTv1; rua=mailto:${verslagAdres()}` }]),
  ];
}

/** Hetzelfde voor een cloud die zijn DNS zelf beheert (health.ts). Is het beleid uitgewerkt, dan gaan de regels vanzelf weg. */
export function stsRecords(ips: { ips4: string[]; ips6: string[] }) {
  if (!keuze()) return [];
  const d = domain()!, r = stsRegels(d), txt = (id: Regel["id"]) => r.filter((x) => x.id === id).map((x) => `"${x.waarde}"`);
  return [
    { sub: "mta-sts", type: "A" as const, values: r.length ? ips.ips4 : [], ttl: 300 }, { sub: "mta-sts", type: "AAAA" as const, values: r.length ? ips.ips6 : [], ttl: 300 },
    { sub: "_mta-sts", type: "TXT" as const, values: txt("sts"), ttl: 300 }, { sub: "_smtp._tls", type: "TXT" as const, values: txt("tlsrpt"), ttl: 3600 },
  ];
}

/** `streng`: de domeinen waar dat is nagekeken. */
export function kiesSts(kies: Kies, streng: string[] = [], nu = Date.now()) {
  const oud = keuze();
  if (kies === "weg") {
    if (!oud || oud.kies === "weg") return;
    // Wie het strenge beleid kent, mag het nog twee weken gebruiken. Pas daarna kan het echt weg.
    setSetting("mail_sts", JSON.stringify({ kies, sinds: nu, tot: nu + (ONTHOUD[oud.streng?.length ? "enforce" : "testing"] + DAG) * 1000 } satisfies Keuze));
  } else setSetting("mail_sts", JSON.stringify({ kies, sinds: oud?.kies === kies ? oud.sinds : nu, ...(kies === "streng" ? { streng } : {}) } satisfies Keuze));
}
