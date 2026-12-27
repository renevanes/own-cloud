/**
 * Nagebootste mailprogramma's: ze zoeken hun instellingen in dezelfde volgorde als de echte, en lezen het antwoord even streng.
 * - Thunderbird: comm-central, FetchConfig.sys.mjs (volgorde) en readFromXML.sys.mjs (welke velden, welke waarden).
 * - Outlook: POST naar het domein, dan naar autodiscover.<domein> (Autodiscover voor IMAP en SMTP, "POX").
 */
import { XMLParser } from "fast-xml-parser";

export type Vraag = (method: "GET" | "POST", url: string, lichaam?: string) => Promise<{ status: number; type: string; tekst: string }>;
export interface Gevonden { imap: { host: string; poort: number; naam: string }; smtp: { host: string; poort: number; naam: string }; waar: string }
const lees = (tekst: string) => new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false }).parse(tekst);

export async function thunderbird(vraag: Vraag, adres: string): Promise<Gevonden | null> {
  const domein = adres.split("@")[1], q = `?emailaddress=${encodeURIComponent(adres)}`;
  for (const url of [`https://autoconfig.${domein}/mail/config-v1.1.xml${q}`, `https://${domein}/.well-known/autoconfig/mail/config-v1.1.xml`]) {
    const r = await vraag("GET", url);
    if (r.status !== 200) continue;
    const p = lees(r.tekst).clientConfig.emailProvider;
    const deel = (x: Record<string, string>, type: string) => {
      if (x["@_type"] !== type || x.socketType !== "SSL" || x.authentication !== "password-cleartext" || !/^[a-z0-9.-]+$/.test(x.hostname) || !/^\d+$/.test(x.port)) throw new Error(`Thunderbird begrijpt dit niet: ${JSON.stringify(x)}`);
      return { host: x.hostname, poort: Number(x.port), naam: x.username.replace("%EMAILADDRESS%", adres).replace("%EMAILLOCALPART%", adres.split("@")[0]) };
    };
    if (!p["@_id"] || !p.domain || !p.displayName) throw new Error("Thunderbird mist een verplicht veld");
    return { imap: deel(p.incomingServer, "imap"), smtp: deel(p.outgoingServer, "smtp"), waar: url };
  }
  return null;
}

export const outlookVraag = (adres: string, schema = "http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a") =>
  `<?xml version="1.0" encoding="utf-8"?><Autodiscover xmlns="http://schemas.microsoft.com/exchange/autodiscover/outlook/requestschema/2006"><Request><EMailAddress>${adres}</EMailAddress><AcceptableResponseSchema>${schema}</AcceptableResponseSchema></Request></Autodiscover>`;

export async function outlook(vraag: Vraag, adres: string): Promise<Gevonden | null> {
  const domein = adres.split("@")[1];
  for (const url of [`https://${domein}/autodiscover/autodiscover.xml`, `https://autodiscover.${domein}/autodiscover/autodiscover.xml`]) {
    const r = await vraag("POST", url, outlookVraag(adres));
    if (r.status !== 200) continue;
    const top = lees(r.tekst).Autodiscover;
    if (top["@_xmlns"] !== "http://schemas.microsoft.com/exchange/autodiscover/responseschema/2006") throw new Error("Outlook kent deze naamruimte niet");
    const a = top.Response.Account;
    if (!a) return null; // een antwoord met een foutcode
    if (top.Response["@_xmlns"] !== "http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a" || a.AccountType !== "email" || a.Action !== "settings") throw new Error("Outlook begrijpt dit niet");
    const deel = (type: string) => { const p = a.Protocol.find((x: { Type: string }) => x.Type === type); if (p.SSL !== "on" || p.SPA !== "off") throw new Error("Outlook wil hier iets anders"); return { host: p.Server, poort: Number(p.Port), naam: p.LoginName ?? adres.split("@")[0] }; };
    return { imap: deel("IMAP"), smtp: deel("SMTP"), waar: url };
  }
  return null;
}
