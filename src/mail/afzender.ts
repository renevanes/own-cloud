import dns from "node:dns";
import net from "node:net";
import { authenticate } from "mailauth";
import { config } from "../config.js";
import { getSetting } from "../db.js";

/**
 * Afzendercontrole bij ontvangst (SPF, DKIM, DMARC), zonder extra server. Staat standaard aan; de eigenaar zet hem uit met
 * de instelling sender_check = "off" (oudere servers kennen die instelling niet en negeren hem).
 *
 * Alleen mail die rechtstreeks via SMTP binnenkomt wordt gecontroleerd: zonder IP-adres en envelop-afzender (import,
 * Gmail ophalen, de secundaire MX) valt er niets betrouwbaars te controleren. Een bericht gaat alleen naar Spam als het
 * domein van de afzender dat zelf vraagt (DMARC weigeren of quarantaine), of als het domein geen DMARC heeft en de
 * server volgens SPF beslist niet mocht versturen. Bij twijfel (DNS hapert) blijft mail in de inbox.
 */
export type Uitslag = "pass" | "fail" | "softfail" | "neutral" | "none" | "temperror" | "permerror" | "policy";
export interface SenderCheck {
  status: "off" | "skipped" | "ok" | "unavailable";
  spf: Uitslag | null; dkim: Uitslag | null; dmarc: Uitslag | null; policy: string | null; domain: string | null;
  spam: boolean; reason: string | null;
}

type Resolver = (name: string, rr: string) => Promise<any>;
const timed = (name: string, rr: string): Promise<any> => Promise.race([
  dns.promises.resolve(name, rr as "TXT"),
  new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("DNS te traag"), { code: "ETIMEOUT" })), 5000).unref()),
]);
let resolver: Resolver = timed;
/** Voor tests: een nagebootste DNS. Zonder argument weer de echte. */
export function setSenderResolver(r?: Resolver) { resolver = r ?? timed; }

export const senderCheckEnabled = () => getSetting("sender_check") !== "off";

function privateIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (net.isIPv4(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
  }
  const low = ip.toLowerCase();
  return low === "::1" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80");
}

const empty = (status: SenderCheck["status"]): SenderCheck => ({ status, spf: null, dkim: null, dmarc: null, policy: null, domain: null, spam: false, reason: null });

export async function checkSender(raw: Buffer, connection: { ip?: string; helo?: string; sender?: string }): Promise<SenderCheck> {
  if (!senderCheckEnabled()) return empty("off");
  const ip = connection.ip?.replace(/^::ffff:(?=\d)/i, "");
  if (!ip || !net.isIP(ip) || privateIp(ip)) return empty("skipped");
  try {
    const r = await Promise.race([
      authenticate(raw, { ip, helo: connection.helo || undefined, sender: connection.sender || "", mta: config.hostname, resolver, disableBimi: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Controle duurde te lang")), 20_000).unref()),
    ]) as any;
    const spf: Uitslag | null = r.spf?.status?.result ?? null;
    const dkimRows: any[] = r.dkim?.results ?? [];
    const dkim: Uitslag | null = dkimRows.some((d) => d.status?.result === "pass") ? "pass" : (dkimRows[0]?.status?.result ?? "none");
    const dmarc: Uitslag | null = r.dmarc ? (r.dmarc.status?.result ?? null) : null;
    const policy: string | null = r.dmarc?.policy ?? null;
    const domain: string | null = r.dmarc?.domain ?? r.dkim?.headerFrom?.[0]?.split("@").pop() ?? null;
    const arcPass = r.arc?.status?.result === "pass";
    let reason: string | null = null;
    if (dmarc === "fail" && !arcPass && (policy === "reject" || policy === "quarantine"))
      reason = `${domain ?? "Het domein van de afzender"} heeft dit bericht niet bevestigd en vraagt zulke mail te weigeren`;
    else if ((dmarc === "none" || dmarc === null) && spf === "fail" && dkim !== "pass" && !arcPass)
      reason = "De server die dit bericht stuurde mag volgens het domein van de afzender geen mail versturen";
    return { status: "ok", spf, dkim, dmarc, policy, domain, spam: reason !== null, reason };
  } catch {
    return empty("unavailable");
  }
}

/** Korte regels in gewone taal voor bij het bericht. */
export function senderDetails(c: SenderCheck): string[] {
  if (c.status === "unavailable") return ["Afzender kon niet worden gecontroleerd; bericht wel bewaard"];
  if (c.status !== "ok") return [];
  const out: string[] = [];
  if (c.reason) out.push(`Afzender niet bevestigd: ${c.reason}`);
  else if (c.dmarc === "pass" || c.dkim === "pass" || c.spf === "pass") out.push("Afzender bevestigd");
  else out.push("Afzender niet bevestigd, maar het domein vraagt niet om te weigeren");
  out.push(`Controle: SPF ${c.spf ?? "geen"}, DKIM ${c.dkim ?? "geen"}, DMARC ${c.dmarc ?? "geen"}`);
  return out;
}
