/** Hoe de cloud van een klant zijn DNS bijhoudt via de Dienst, met de echte code van de cloud (src/cluster). */
import { DesecDns } from "../../src/cluster/adapters/desec.js";
import type { DnsRegel } from "../../src/cluster/adapters/types.js";
import { DnsGezet } from "../../src/cluster/dnsgezet.js";
import type { Klant } from "./veel-klanten.js";

const regels = (domein: string): DnsRegel[] => [
  ...["cloud", "mail", "autoconfig", "autodiscover"].flatMap((sub): DnsRegel[] => [{ sub, type: "A", values: ["192.0.2.10", "192.0.2.11"], ttl: 300 }, { sub, type: "AAAA", values: ["2001:db8::10", "2001:db8::11"], ttl: 300 }]),
  { sub: "", type: "MX", values: [`10 mail.${domein}.`], ttl: 3600 }, { sub: "", type: "TXT", values: [`"v=spf1 a:mail.${domein} -all"`], ttl: 3600 },
  { sub: "eigen._domainkey", type: "TXT", values: [`"v=DKIM1; k=rsa; p=${"A".repeat(200)}"`], ttl: 3600 }, { sub: "_dmarc", type: "TXT", values: [`"v=DMARC1; p=quarantine; rua=mailto:post@${domein}"`], ttl: 3600 },
];

/** `oud`: een cloud van vóór deze versie, die elke tien minuten elke regel opnieuw stuurt. `fouten` telt wat niet lukte. */
export function cloudDns(dienst: string, k: Klant, oud = false) {
  const dns = new DesecDns("dienst", { token: k.sleutel.slice(6), zone: k.domein, api: `${dienst}/v1/desec` }), gezet = new DnsGezet(), st = { fouten: 0 };
  return { st, async ronde(nu: number) {
    const mis = () => { st.fouten++; };
    if (oud) for (const r of regels(k.domein)) await dns.setRecords(r.sub, r.type, r.values, r.ttl).catch(mis);
    else await gezet.bijAanbieder(dns, "dienst", false, nu).setAll(regels(k.domein)).catch(mis);
  } };
}
