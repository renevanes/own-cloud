/** Wat er in de DNS van een extra domein hoort, en of het er staat. We zetten er zelf niets in. */
import { getSetting } from "../db.js";
import { dkimPublic, dkimSelector, net } from "../health.js";
import { stsRegels } from "../mailklaar/beleid.js";
import { opnieuw } from "../mailprogramma/kijk.js";
import { PROGRAMMAS, wijstHier } from "../mailprogramma/namen.js";
import { mailDomain } from "../users.js";
import type { Domein } from "./index.js";

const MERK = "eigen-cloud-domein=";

/** Wat er in de DNS van dit domein hoort. `code` is het bewijs; de rest is om mail te ontvangen en te versturen. */
export function regels(d: Domein) {
  const pub = dkimPublic(), hoofd = mailDomain(), extra = (getSetting("spf_extra") ?? "").trim();
  return [
    { id: "code", type: "TXT", naam: d.domein, waarde: MERK + d.code },
    { id: "mx", type: "MX", naam: d.domein, waarde: `10 mail.${hoofd}` },
    { id: "spf", type: "TXT", naam: d.domein, waarde: `v=spf1 a:mail.${hoofd}${extra && ` ${extra}`} -all` },
    ...(pub ? [{ id: "dkim", type: "TXT", naam: `${dkimSelector()}._domainkey.${d.domein}`, waarde: `v=DKIM1; k=rsa; p=${pub}` }] : []),
    { id: "dmarc", type: "TXT", naam: `_dmarc.${d.domein}`, waarde: "v=DMARC1; p=quarantine" },
    // Niet nodig, wel handig: hier zoeken Outlook en Thunderbird hun instellingen (src/mailprogramma).
    ...Object.entries(PROGRAMMAS).map(([id, naam]) => ({ id, type: "CNAME", naam: `${naam}.${d.domein}`, waarde: `mail.${hoofd}`, mag: true })),
    // Alleen als de eigenaar dit aanzette (src/mailklaar).
    ...stsRegels(d.domein).map((r) => ({ ...r, mag: true })),
  ];
}
/** Staat het er al? null = de DNS gaf geen antwoord. */
export async function kijk(d: Domein) {
  opnieuw(); // wie op Controleren tikt, heeft net iets veranderd
  const txt = async (naam: string) => (await net.resolver.resolveTxt(naam)).map((p) => p.join(""));
  const geen = (e: unknown) => (["ENOTFOUND", "ENODATA"].includes((e as { code?: string }).code ?? "") ? [] : null);
  return Promise.all(regels(d).map(async (r) => {
    if (r.type === "CNAME") return { ...r, goed: (await wijstHier(r.naam)).length > 0 }; // een A-regel naar dezelfde server is ook goed
    if (r.type === "MX") { const mx = await net.resolver.resolveMx(d.domein).catch(geen); return { ...r, goed: mx && mx.some((m) => m.exchange.toLowerCase().replace(/\.$/, "") === `mail.${mailDomain()}`) }; }
    const er = await txt(r.naam).catch(geen);
    // SPF en DMARC mogen strenger of ruimer zijn dan wat wij voorstellen, zolang deze cloud erin past.
    const past = (v: string) => (r.id === "spf" ? v.startsWith("v=spf1") && v.includes(`a:mail.${mailDomain()}`) : r.id === "dmarc" ? v.startsWith("v=DMARC1") : v.replace(/\s/g, "") === r.waarde.replace(/\s/g, ""));
    return { ...r, goed: er && er.some(past) };
  }));
}
